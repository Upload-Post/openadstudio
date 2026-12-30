import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';

/**
 * A stand-in for the server's half of the helper (docs/web.md, "Routes for the helper"), on loopback: it gives the files
 * of a business that is on this disk, takes what is sent into that same folder, and keeps what it was asked. Big files go
 * by address, of the two kinds there are: `gateway`, on this very server (`/files/<signed>`), and `bucket`, on another
 * port, where the type and the length are part of what is signed.
 */

const PERSON = '3f9c1a2b7d10';
const SAFE = '0123456789abcdefghjkmnpqrstvwxyz';
export const newTicket = (person = PERSON) => `${person}-${[...randomBytes(20)].map((byte) => SAFE[byte % 32]).join('')}`;
const hashOf = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** What may be written by the work of each kind (docs/web.md). */
const BRAND = [/^brand\.json$/, /^footage\/brand-logo\.(png|jpg|webp)$/];
const SCENES = [/^creative\/sketch\/[a-f0-9]+\.mp4$/, /^creative\/draft\/[a-z0-9-]+\.(mp4|jpg|json|check\.json)$/];
const WRITES = {
  'research-business': [/^business\.(json|md)$/],
  'research-competitors': [/^competitors\.proposed\.json$/],
  'research-ads': [/^ads\/[a-z0-9-]+\.json$/, /^patterns\.(json|md)$/],
  'plan-creatives': [/^creative\/plan\.json$/, ...SCENES],
  'revise-creatives': [/^creative\/plan\.json$/, ...SCENES],
  'judge-creatives': [/^creative\/judge\.json$/, /^creative\/judge\/index\.json$/],
  'review-results': [/^results\/review\.json$/],
  'finish-creatives': [/^creative\/out\/[a-z0-9-]+\.(mp4|jpg|json|check\.json)$/, /^creative\/out\/[a-z0-9-]+-cover\.jpg$/, /^creative\/assets\/take-[a-f0-9]+\.json$/, ...SCENES],
};
const TYPES = { mp4: 'video/mp4', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const TEXTS = [/^(business|brand|competitors|competitors\.proposed|patterns)\.json$/, /^(business|patterns)\.md$/, /^ads\/[^/]+\.json$/, /^creative\/(plan|chat|judge)\.json$/, /^creative\/(out|draft)\/[a-z0-9-]+(\.check)?\.json$/, /^creative\/assets\/take-[a-f0-9]+\.json$/, /^launch\/launch\.json$/, /^launch\/history\/[^/]+\.json$/, /^results\/(latest|review)\.json$/];

const allIn = (dir, prefix = '') => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []).flatMap((entry) => (entry.isDirectory() ? allIn(join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`]));
const bodyOf = async (req) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
};
const listen = (server) => new Promise((done, stop) => server.once('error', stop).listen(0, '127.0.0.1', () => done(server.address().port)));

/**
 * `root`: the business's folder this server has. `kind`: which addresses it gives. `check(plan)`: what the arithmetic
 * says. `trouble(what, detail)`: called before each answer; what it answers happens instead (`{ status, body }`, `'drop'`,
 * or a number of bytes to send of a file before the connection drops). It may take its time.
 */
export async function standIn({ root, business = 'default', kind = 'gateway', check = () => ({}), trouble = () => null, media = () => [] }) {
  const key = randomBytes(32);
  const jobs = new Map();
  const uploads = new Map();
  const log = [];
  let base;
  let bucket;

  const sign = (given) => {
    const payload = Buffer.from(JSON.stringify(given)).toString('base64url');
    return `${payload}.${createHmac('sha256', key).update(payload).digest('base64url')}`;
  };
  const opened = (signed) => {
    const [payload, signature] = signed.split('.');
    if (createHmac('sha256', key).update(payload).digest('base64url') !== signature) return null;
    const given = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return given.e > Date.now() ? given : null;
  };
  /** An address for one file: read, or written once with that length and that type. */
  const address = (given) => `${kind === 'bucket' ? `${bucket}/openads/people/${PERSON}` : `${base}/files`}/${sign({ e: Date.now() + 3_600_000, ...given })}`;

  async function giveFile(req, res, given) {
    const file = join(root, ...given.f.split('/'));
    if (!existsSync(file)) return void res.writeHead(404).end();
    const { size } = statSync(file);
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    const from = range ? Number(range[1]) : 0;
    log.push({ what: 'get', path: given.f, from, headers: req.headers });
    if (range && from >= size) return void res.writeHead(416, { 'content-range': `bytes */${size}` }).end();
    res.writeHead(range ? 206 : 200, { 'content-type': TYPES[file.split('.').at(-1)] ?? 'application/octet-stream', 'content-length': size - from, ...(range ? { 'content-range': `bytes ${from}-${size - 1}/${size}` } : {}) });
    const cut = await trouble('get', { path: given.f, from });
    if (typeof cut === 'number') {
      const bytes = readFileSync(file).subarray(from, from + cut);
      res.write(bytes, () => setTimeout(() => req.socket.destroy(), 20));
      return;
    }
    createReadStream(file, { start: from }).pipe(res);
  }

  async function takeFile(req, res, given) {
    const bytes = await bodyOf(req);
    log.push({ what: 'put', path: given.f, bytes: bytes.length, headers: req.headers });
    const right = Number(req.headers['content-length']) === given.b && req.headers['content-type'] === given.t && !req.headers['transfer-encoding'];
    const said = await trouble('put', { path: given.f });
    if (said === 'drop') return void req.socket.destroy();
    if (said) return void res.writeHead(said.status).end(said.body ?? '');
    if (!right || bytes.length !== given.b) return void res.writeHead(403, { 'content-type': 'application/xml' }).end('<Error><Code>SignatureDoesNotMatch</Code><Message>The length or the type is not the one that was signed.</Message></Error>');
    uploads.get(given.u).bytes = bytes;
    res.writeHead(200).end();
  }

  async function files(req, res, url) {
    const given = opened(url.pathname.split('/').at(-1));
    if (!given || given.m !== req.method) return void res.writeHead(403).end();
    // A signed address opens by itself: whoever gets the ticket too is told more than it should know.
    if (req.headers['x-openads-ticket']) log.push({ what: 'LEAK', path: given.f });
    return req.method === 'GET' ? giveFile(req, res, given) : takeFile(req, res, given);
  }

  const answers = {
    'GET /helper/job': (job) => {
      const texts = allIn(root).filter((path) => TEXTS.some((name) => name.test(path)));
      const pictures = [...allIn(join(root, 'footage'), 'footage/').filter((path) => BRAND[1].test(path)), ...media(job)];
      return {
        job: { run: job.run, task: job.task, title: job.title, business, options: job.options, helper: job.helper ?? '0.3.0' },
        files: [
          ...texts.map((path) => {
            const text = readFileSync(join(root, path), 'utf8');
            return { path, sha256: hashOf(text), bytes: Buffer.byteLength(text), text };
          }),
          ...pictures.map((path) => ({ path, sha256: hashOf(readFileSync(join(root, path))), bytes: statSync(join(root, path)).size, url: address({ m: 'GET', f: path }) })),
          ...(job.extra ?? []),
        ],
        prompt: { inputs: JSON.parse(readFileSync(join(root, 'inputs.json'), 'utf8')), options: job.options, today: '2026-12-23', uploadPost: false, taken: job.taken ?? [] },
        films: (job.films ?? []).map(({ id, path }) => ({ id, take: path.split('/').at(-1).replace('.mp4', ''), path, bytes: statSync(join(root, path)).size, sha256: hashOf(readFileSync(join(root, path))), url: address({ m: 'GET', f: path, ...(job.short ? { e: job.short() } : {}) }) })),
      };
    },
    'POST /helper/say': (job, body) => {
      if (body.text) job.said.push(body.text);
      job.heard += 1;
      return { stop: Boolean(job.stop) };
    },
    'POST /helper/check': (job, body) => {
      job.checked.push(body.plan);
      return { problems: [], warnings: [], checks: [], films: (body.plan.hooks ?? []).map((hook) => ({ id: hook.id, usd: hook.seconds * 0.16 })), ...check(body.plan) };
    },
    'POST /helper/uploads': (job, body) => {
      const refused = body.files.find((file) => ![...WRITES[job.task], ...BRAND].some((name) => name.test(file.path)) || TYPES[file.path.split('.').at(-1)] !== file.type);
      if (refused) return { status: 400, error: `This work may not write ${refused.path}.` };
      return {
        puts: body.files
          .filter((file) => !(existsSync(join(root, file.path)) && hashOf(readFileSync(join(root, file.path))) === file.sha256))
          .map((file) => {
            const upload = randomBytes(9).toString('base64url');
            uploads.set(upload, { ...file, run: job.run });
            return { path: file.path, upload, method: 'PUT', url: address({ m: 'PUT', f: file.path, u: upload, b: file.bytes, t: file.type }), headers: { 'content-type': file.type } };
          }),
      };
    },
    'POST /helper/send': (job, body) => {
      const wrong = [];
      for (const { path, upload } of body.uploads) {
        const sent = uploads.get(upload);
        if (!sent?.bytes || sent.path !== path || sent.run !== job.run || hashOf(sent.bytes) !== sent.sha256) wrong.push(`${path} did not arrive.`);
      }
      for (const path of Object.keys(body.files)) if (![...WRITES[job.task], ...BRAND].some((name) => name.test(path))) wrong.push(`This work may not write ${path}.`);
      wrong.push(...(job.refuse?.(body) ?? []));
      job.sent.push(body);
      if (wrong.length) return { ok: false, text: 'It is not taken.', problems: wrong };
      const put = (path, bytes) => {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), bytes);
      };
      for (const { path, upload } of body.uploads) {
        put(path, uploads.get(upload).bytes);
        uploads.delete(upload);
      }
      for (const [path, text] of Object.entries(body.files)) put(path, text);
      if (body.done) job.over = body.failed ? 'It failed.' : 'This work is done.';
      return { ok: true, text: body.done ? 'It is kept.' : '', problems: [] };
    },
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, base);
    if (url.pathname.startsWith('/files/')) return files(req, res, url);
    const reply = (status, body, headers = {}) => res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
    const text = (await bodyOf(req)).toString('utf8');
    const what = `${req.method} ${url.pathname}`;
    log.push({ what, headers: req.headers });
    const said = await trouble(what, { text });
    if (said === 'drop') return void req.socket.destroy();
    if (said) return reply(said.status, said.body ?? {}, said.headers);
    const job = jobs.get(req.headers['x-openads-ticket']);
    if (!job || job.over) return reply(410, { error: job?.over ?? 'There is no such work.' });
    if (!answers[what]) return reply(404, { error: 'Not found.' });
    const answer = answers[what](job, text ? JSON.parse(text) : null);
    // What was asked is done and its answer never arrives.
    if ((await trouble(`after ${what}`, { text })) === 'drop') return void req.socket.destroy();
    return reply(answer.status ?? 200, answer);
  });
  base = `http://127.0.0.1:${await listen(server)}`;
  const other = createServer((req, res) => files(req, res, new URL(req.url, bucket)));
  bucket = `http://127.0.0.1:${await listen(other)}`;

  return {
    url: base,
    bucket,
    root,
    log,
    /** Begins a piece of work, as `work` of the agent's tools does. Answers its ticket and what is known of it. */
    begin(task, { options = {}, title = task, ...rest } = {}) {
      const ticket = newTicket();
      const job = { run: `run-${randomBytes(4).toString('hex')}`, task, title, options, said: [], sent: [], checked: [], heard: 0, over: null, ...rest };
      jobs.set(ticket, job);
      return { ticket, job };
    },
    /** Another ticket for work that was begun, as `work` answers when it is asked for again. */
    again(job) {
      const ticket = newTicket();
      jobs.set(ticket, job);
      return ticket;
    },
    close: () => Promise.all([server, other].map((one) => new Promise((done) => {
      one.closeAllConnections();
      one.close(done);
    }))),
  };
}

/** Speaks MCP to a program it starts: `{ initialize, tools, call, notify, close }`. */
export function speakTo(child) {
  const waiting = new Map();
  const odd = [];
  let count = 0;
  let rest = '';
  // Whoever still waits when it ends is told, or a test would wait for ever.
  child.once('exit', (code) => {
    for (const { stop } of waiting.values()) stop(new Error(`The helper ended (${code}).`));
    waiting.clear();
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const line of lines) {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        // Whatever else is printed there would break the agent.
        odd.push(line);
        continue;
      }
      waiting.get(message.id)?.done(message);
      waiting.delete(message.id);
    }
  });
  const ask = (method, params) => {
    const id = (count += 1);
    const answer = new Promise((done, stop) => waiting.set(id, { done, stop }));
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    return Object.assign(answer, { id });
  };
  return {
    odd,
    ask,
    notify: (method, params) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`),
    async initialize(clientInfo, protocolVersion = '2025-06-18') {
      const { result } = await ask('initialize', { protocolVersion, capabilities: {}, clientInfo });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
      return result;
    },
    tools: async () => (await ask('tools/list', {})).result.tools,
    /** Calls a tool and waits for its job until it ends, as an agent does. `waits` counts the calls it took. */
    async call(name, args = {}, { follow = true } = {}) {
      const started = Date.now();
      let { result } = await ask('tools/call', { name, arguments: args });
      let waits = 0;
      let longest = Date.now() - started;
      for (let job = /Call wait with \{"job":"(\w+)"\}/.exec(result.content[0].text); follow && job; job = /Call wait with \{"job":"(\w+)"\}/.exec(result.content[0].text)) {
        const from = Date.now();
        ({ result } = await ask('tools/call', { name: 'wait', arguments: { job: job[1] } }));
        longest = Math.max(longest, Date.now() - from);
        waits += 1;
      }
      return { text: result.content[0].text, failed: Boolean(result.isError), waits, longest, seconds: (Date.now() - started) / 1000 };
    },
    async close() {
      if (child.exitCode !== null || child.signalCode) return child.exitCode;
      const ended = new Promise((done) => child.once('exit', done));
      child.stdin.end();
      return ended;
    },
  };
}
