// What nobody can do from outside to the web version (docs/web.md, "The gateway"): make it stand still, end it for
// everybody, take its places from whoever has ads on, or use up what somebody else may ask. The server is the real one, over
// the stand-ins of scripts/fake-services.mjs; a person's process is scripts/fake-person.mjs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const scratch = mkdtempSync(join(tmpdir(), 'oal-'));
process.env.OPENADSTUDIO_HOME = join(scratch, 'home');
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_STORAGE']) delete process.env[name];
// Nothing goes out: only this computer answers.
const realFetch = globalThis.fetch;
globalThis.fetch = (to, options) => {
  if (!['127.0.0.1', 'localhost'].includes(new URL(to).hostname)) throw new Error(`Went out: ${to}`);
  return realFetch(to, options);
};

const { startServices, visitor } = await import('../scripts/fake-services.mjs');
const world = await startServices({ film: join(scratch, 'none.mp4') });
Object.assign(process.env, world.env);
const { createGateway, readSettings } = await import('../server/cloud/gateway.mjs');
const { LIMITS } = await import('../server/cloud/limits.mjs');
const { keptFor } = await import('../server/cloud/people.mjs');
const { toolbox } = await import('../server/mcp.mjs');
const { pageOf, samePlace } = await import('../server/site.mjs');

const ROOT = new URL('../', import.meta.url);
const PERSON = fileURLToPath(new URL('scripts/fake-person.mjs', ROOT));
/** As the server's own user on a server: a folder that nobody may write stops everybody but this one. */
const asRoot = process.getuid?.() === 0 ? 'the owner of the computer writes anywhere' : false;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, ms = 5000) {
  for (const end = Date.now() + ms; ; await pause(20)) {
    const got = await what();
    if (got) return got;
    if (Date.now() > end) throw new Error(`Never happened: ${what}`);
  }
}

const open = new Set();
/** A server of its own on a free port, over a folder of its own. */
async function gateway({ env = {}, times = {}, ...more } = {}) {
  const lines = [];
  const data = mkdtempSync(join(scratch, 'd-'));
  const place = http.createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => place.once('listening', resolve));
  const { port } = place.address();
  await new Promise((resolve) => place.close(resolve));
  const url = `http://127.0.0.1:${port}`;
  const settings = readSettings({ ...world.env, OPENADSTUDIO_URL: url, OPENADSTUDIO_PORT: String(port), OPENADSTUDIO_DATA: data, ...env });
  const made = createGateway(settings, { print: (line) => lines.push(line), times: { retry: 50, ...times }, program: PERSON, ...more });
  await new Promise((resolve) => made.server.listen(port, '127.0.0.1', resolve));
  const self = { ...made, url, port, data, lines, visitor: () => visitor(url), idOf: (who) => made.store.byEmail(`${who}@example.com`)?.id };
  open.add(self);
  return self;
}
const shut = async (one) => (open.delete(one), one.close());
after(async () => {
  await Promise.all([...open].map(shut));
  await world.close();
  rmSync(scratch, { recursive: true, force: true });
});
for (const id of ['eve', 'fay', 'gus']) world.person({ id, email: `${id}@example.com` });

const hostOf = (one) => new URL(one.url).host;
const cookieOf = (who) => [...who.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
/** One request exactly as it is written: `{ status, headers, text }`. */
const raw = (one, path, { method = 'GET', headers = {}, body = null } = {}) =>
  new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port: one.port, method, path, headers: { host: hostOf(one), ...headers }, agent: false }, async (answer) => {
      let text = '';
      for await (const chunk of answer.setEncoding('utf8')) text += chunk;
      resolve({ status: answer.statusCode, headers: answer.headers, text });
    });
    request.on('error', reject);
    request.end(body ?? undefined);
  });
const many = async (times, ask) => {
  const said = [];
  for (let n = 0; n < times; n += 1) said.push((await ask(n)).status);
  return said;
};
const count = (list, status) => list.filter((one) => one === status).length;
const PICTURE = { 'sec-fetch-dest': 'image', 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': 'cross-site' };
const THERE = { 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate', accept: 'text/html' };

// ---------------------------------------------------------------- a long text

describe('a long text takes no longer than it is long', () => {
  /** How long it takes, the best of three: this computer may be at something else. */
  const time = (work) => Math.min(...[1, 2, 3].map(() => {
    const began = performance.now();
    work();
    return performance.now() - began;
  }));

  test('an address of nothing but slashes is read at once', () => {
    const long = `https://canoe.example/a${'/'.repeat(60_000)}b`;
    assert.ok(time(() => pageOf(long)) < 100);
    assert.ok(time(() => samePlace(long, 'https://canoe.example/shop')) < 100);
    assert.equal(pageOf('https://canoe.example/es/shop///'), '/shop');
    assert.equal(pageOf('https://canoe.example//a//b//'), '//a//b');
    assert.equal(pageOf('https://canoe.example/en/'), null);
  });

  test('a site that is no address is refused in words, before anybody is asked', async () => {
    const asked = [];
    const tools = toolbox({ web: { url: 'https://app.example' }, client: { name: 'Codex', kind: 'codex' }, ask: async (...said) => (asked.push(said), { businesses: [], business: 'default' }) });
    for (const [name, more] of [['business', {}], ['competitor', { name: 'Boats' }]]) {
      const { content, isError } = await tools.use(name, { action: 'add', site: `https://canoe.example/${'a'.repeat(2000)}`, ...more });
      assert.equal(isError, true);
      assert.equal(content[0].text, 'That site is too long: 2,000 characters at most.');
    }
    assert.deepEqual(asked, []);
  });

  test('so is the question that waits for their yes', async () => {
    const question = { id: 'q1', title: 'Film it', line: `${'.'.repeat(60_000)}!`, note: null, yes: 'Yes, $3' };
    const tools = toolbox({ web: { url: 'https://app.example' }, client: { name: 'Codex', kind: 'codex' }, ask: async () => ({ ask: question }) });
    const began = performance.now();
    await tools.use('film', { scenes: ['dinner'] });
    assert.ok(performance.now() - began < 500);
  });
});

// ---------------------------------------------------------------- a full disk

describe('a disk that takes no more', () => {
  test('a record is written whole or not at all, and the one before stays', () => {
    const data = mkdtempSync(join(scratch, 'full-'));
    // The shell lets nothing it starts make a file of more than a few KB: what a full disk does, for one program alone.
    const code = `
      const { openStore } = await import('${pathToFileURL(fileURLToPath(new URL('server/cloud/store.mjs', ROOT)))}');
      const store = openStore(${JSON.stringify(data)});
      const { id } = store.create({ email: 'ana@example.com' });
      let said = null;
      try {
        store.change(id, (account) => (account.sessions = Array.from({ length: 200 }, (_, n) => ({ hash: String(n).padStart(64, '0') }))));
      } catch (error) {
        said = error.code;
      }
      console.log(JSON.stringify({ id, said, sessions: store.get(id).sessions.length }));
    `;
    const told = JSON.parse(execFileSync('/bin/sh', ['-c', 'ulimit -f 8; exec "$0" --input-type=module -e "$1"', process.execPath, code], { encoding: 'utf8', timeout: 20_000 }));
    assert.equal(told.said, 'EFBIG');
    assert.equal(told.sessions, 0, 'nobody sees what is not on the disk');
    const dir = join(data, 'accounts');
    assert.deepEqual(readdirSync(dir), [`${told.id}.json`], 'and the half that was written is not left there');
    assert.equal(JSON.parse(readFileSync(join(dir, `${told.id}.json`), 'utf8')).email, 'ana@example.com');
  });

  test('what a process says of itself and cannot be written ends neither the server nor that process', { skip: asRoot }, async () => {
    const one = await gateway({ times: { look: 60, deaf: 200 } });
    const ana = await one.visitor().signIn('ana');
    const id = one.idOf('ana');
    const [{ pid }] = one.people.awake();
    const accounts = join(one.data, 'accounts');
    chmodSync(accounts, 0o500);
    try {
      const soon = new Date(Date.now() + 3_600_000).toISOString();
      await ana.api('PUT', '/api/test/now', { wake_at: soon, email_now: 'ana.new@example.com' });
      await until(() => one.lines.some((line) => line.includes('could not be written: EACCES')));
      await pause(600);
      assert.equal(one.people.awake()[0]?.pid, pid, 'it answers, so it is not taken for one that does not');
      assert.equal(one.store.get(id).email, 'ana@example.com');
      // Its last words, as it leaves.
      await one.people.stop(id);
      assert.equal((await raw(one, '/healthz')).status, 200);
      assert.equal((await ana.api('GET', '/api/state')).status, 200, 'and it wakes again');
    } finally {
      chmodSync(accounts, 0o700);
    }
    await until(() => one.store.get(id).wake_at);
    await shut(one);
  });
});

// ---------------------------------------------------------------- the places there are

describe('the places there are', () => {
  /** Begins to send a file of that size and stops after its first piece. */
  function stalled(one, who, { length = 2_000_000 } = {}) {
    const request = http.request({ host: '127.0.0.1', port: one.port, method: 'PUT', path: '/api/test/echo', agent: false, headers: { host: hostOf(one), origin: one.url, cookie: cookieOf(who), 'x-openads-token': who.token, 'content-type': 'video/mp4', 'content-length': length } });
    request.on('error', () => {});
    request.write('x');
    return request;
  }

  test('a body that stands still is cut, and whoever it kept awake makes room', async () => {
    const one = await gateway({ env: { OPENADSTUDIO_AWAKE: '1' }, times: { coming: 400 } });
    const ana = await one.visitor().signIn('ana');
    const request = stalled(one, ana);
    let cut = false;
    request.on('close', () => (cut = true));
    await until(() => one.people.awake()[0]?.open === 1);
    await until(() => cut, 3000);
    await until(() => one.people.awake()[0]?.open === 0);
    await pause(80);
    assert.ok((await one.visitor().signIn('ben')).token);
    await shut(one);
  });

  test('one that goes on coming gets there whole, however long it takes, and so does its answer', async () => {
    const one = await gateway({ times: { coming: 300 } });
    const ana = await one.visitor().signIn('ana');
    const piece = randomBytes(150_000);
    const send = (path) =>
      new Promise((resolve, reject) => {
        const headers = { host: hostOf(one), origin: one.url, cookie: cookieOf(ana), 'x-openads-token': ana.token, 'content-type': 'video/mp4', 'content-length': piece.length * 8 };
        const request = http.request({ host: '127.0.0.1', port: one.port, method: 'POST', path, agent: false, headers }, async (answer) => {
          let text = '';
          for await (const chunk of answer) text += chunk;
          resolve({ status: answer.statusCode, body: JSON.parse(text) });
        });
        request.on('error', reject);
        (async () => {
          for (let n = 0; n < 8; n += 1) request.write(piece), await pause(100);
          request.end();
        })();
      });
    const whole = await send('/api/test/echo');
    assert.equal(whole.body.sha256, createHash('sha256').update(Buffer.concat(Array(8).fill(piece))).digest('hex'));
    assert.equal((await send('/api/test/slow?ms=900')).status, 200, 'what is done with it is not its body');
    await shut(one);
  });

  test('an answer that nobody reads to its end is cut', async () => {
    const one = await gateway({ times: { half: 300 } });
    const ana = await one.visitor().signIn('ana');
    const request = http.request({ host: '127.0.0.1', port: one.port, path: '/api/test/much?kb=20000', agent: false, headers: { host: hostOf(one), cookie: cookieOf(ana), 'x-openads-token': ana.token } });
    request.on('error', () => {});
    request.on('response', (answer) => (answer.on('error', () => {}), answer.pause()));
    request.end();
    await until(() => one.people.awake()[0]?.open === 1);
    await until(() => one.people.awake()[0]?.open === 0, 4000);
    request.destroy();
    await shut(one);
  });

  test('how many are only for whoever has ads on: two, or a tenth of them, and never more than half', () => {
    assert.deepEqual([1, 2, 3, 4, 10, 20, 38].map((most) => keptFor(most)), [0, 1, 1, 2, 2, 2, 4]);
  });

  test('whoever has ads on gets in when everybody else has taken theirs', async () => {
    const one = await gateway({ env: { OPENADSTUDIO_AWAKE: '4' } });
    const ana = await one.visitor().signIn('ana');
    await ana.api('PUT', '/api/test/now', { ads_on: true });
    await one.people.stop(one.idOf('ana'));
    assert.equal(one.store.get(one.idOf('ana')).ads_on, true, 'it says so as it leaves');
    // As many people at work as may be there without ads.
    for (const who of ['eve', 'fay']) await (await one.visitor().signIn(who)).api('PUT', '/api/test/now', { busy: true });
    await pause(80);
    await assert.rejects(one.visitor().signIn('gus'), /more people at once/);
    assert.equal((await ana.api('GET', '/api/state')).status, 200, 'and there is a place for her');
    // Once her ads are off she is one more.
    await ana.api('PUT', '/api/test/now', { ads_on: false });
    await one.people.stop(one.idOf('ana'));
    assert.equal((await ana.api('GET', '/api/state')).status, 503);
    // Of a record from before this was known, whoever asked to be woken may have ads on.
    one.store.change(one.idOf('ana'), (account) => {
      delete account.ads_on;
      account.wake_at = new Date(Date.now() + 3_600_000).toISOString();
    });
    assert.equal((await ana.api('GET', '/api/state')).status, 200);
    await shut(one);
  });
});

// ---------------------------------------------------------------- what is counted, and whose it is

describe('what is counted is what somebody asked for', () => {
  test('a page of anybody\'s with pictures of an invitation, a ticket or the door uses up nothing of whoever looks at it', async () => {
    const one = await gateway({ limits: { ...LIMITS, sign_in: { most: 3, seconds: 600 }, refused: { most: 3, seconds: 300 }, door: { most: 5, seconds: 60 } } });
    const ana = await one.visitor().signIn('ana');
    assert.deepEqual(await many(5, (n) => raw(one, `/join/x${n}`, { headers: PICTURE })), Array(5).fill(403));
    assert.deepEqual(await many(5, () => raw(one, '/helper/job', { headers: PICTURE })), Array(5).fill(410));
    for (const path of ['/mcp', '/oauth/authorize', '/.well-known/oauth-authorization-server']) assert.deepEqual(await many(5, () => raw(one, path, { headers: PICTURE })), Array(5).fill(403));

    // One was hers, to come in.
    assert.equal((await raw(one, '/auth/upload-post', { headers: THERE })).status, 302);
    assert.equal((await raw(one, '/join/x', { headers: { ...THERE, cookie: cookieOf(ana) } })).status, 404);
    assert.equal((await raw(one, '/join/x', { headers: THERE })).status, 429, 'what is opened is counted');
    const ticket = `${one.idOf('ana')}-0123456789abcdefghjk`;
    await ana.api('PUT', '/api/test/now', { tickets: [ticket] });
    assert.equal((await raw(one, '/helper/job', { headers: { 'x-openads-ticket': ticket } })).status, 404, 'the process took it for what it is');
    assert.equal((await raw(one, '/.well-known/oauth-authorization-server')).status, 200);
    await shut(one);
  });

  /** Signs an agent in from end to end, as Claude Code does: `{ access_token, refresh_token }`. */
  async function agentOf(one, who) {
    const verifier = randomBytes(32).toString('base64url');
    const client = { client_id: 'https://claude.ai/oauth/claude-code-client-metadata', redirect_uri: 'http://localhost:52001/callback' };
    const asked = { response_type: 'code', ...client, state: 'one', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource: `${one.url}/mcp`, scope: 'openadstudio' };
    const form = { 'content-type': 'application/x-www-form-urlencoded' };
    const page = await raw(one, `/oauth/authorize?${new URLSearchParams(asked)}`, { headers: { ...THERE, cookie: cookieOf(who) } });
    const token = /name="token" value="([^"]+)"/.exec(page.text)[1];
    const said = await raw(one, '/oauth/authorize', { method: 'POST', headers: { ...form, origin: one.url, cookie: cookieOf(who) }, body: String(new URLSearchParams({ ...asked, token, answer: 'yes' })) });
    const code = new URL(said.headers.location).searchParams.get('code');
    const given = await raw(one, '/oauth/token', { method: 'POST', headers: form, body: String(new URLSearchParams({ grant_type: 'authorization_code', code, ...client, code_verifier: verifier })) });
    assert.equal(given.status, 200, given.text);
    return JSON.parse(given.text);
  }

  test('the door is counted by address for whoever has no token, and by agent for one that has', async () => {
    const one = await gateway({ limits: { ...LIMITS, door: { most: 12, seconds: 60 }, agent: { most: 8, seconds: 60 }, renewal: { most: 3, seconds: 600 } } });
    const [ana, ben] = [await one.visitor().signIn('ana'), await one.visitor().signIn('ben')];
    let hers = await agentOf(one, ana);
    const his = await agentOf(one, ben);
    const ping = ({ access_token: token }) => raw(one, '/mcp', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' });
    const renew = async (agent) => {
      const answer = await raw(one, '/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: String(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: agent.refresh_token })) });
      return { ...answer, body: JSON.parse(answer.text) };
    };

    // Each renewal is written to the disk, so there is an end to them; and one that is held back keeps what it has.
    for (let n = 0; n < 3; n += 1) {
      const { status, body } = await renew(hers);
      assert.equal(status, 200);
      hers = body;
    }
    const file = join(one.data, 'accounts', `${one.idOf('ana')}.json`);
    const before = readFileSync(file, 'utf8');
    const held = await renew(hers);
    assert.deepEqual([held.status, held.body.error], [429, 'temporarily_unavailable']);
    assert.ok(Number(held.headers['retry-after']) > 1);
    assert.equal(readFileSync(file, 'utf8'), before);
    assert.equal((await renew(his)).status, 200, 'another agent has its own');

    const pings = await many(11, () => ping(hers));
    assert.deepEqual([count(pings, 200), count(pings, 429)], [8, 3]);

    // Whoever says nothing of who they are is counted by where they come from, also with a word in the place of a token.
    const register = (headers = {}) => raw(one, '/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ client_name: 'Codex', redirect_uris: ['http://localhost:52001/callback'] }) });
    const joined = [...(await many(8, () => register())), ...(await many(8, () => register({ authorization: 'x' })))];
    assert.ok(count(joined, 201) <= 12 && count(joined, 429) >= 4, String(joined));
    assert.equal((await raw(one, '/.well-known/oauth-authorization-server')).status, 429);
    assert.equal((await ping(his)).status, 200, 'and an agent at that same address goes on');
    await shut(one);
  });
});

// ---------------------------------------------------------------- the settings

describe('a setting that is not what it looks like', () => {
  const good = { OPENADSTUDIO_URL: 'https://openadstudio.example.com', OPENADSTUDIO_DATA: scratch };
  const settings = (env) => readSettings({ ...good, ...env });

  test('a list of who may come in that names nobody, or names somebody wrong, starts nothing', () => {
    for (const said of [undefined, '']) assert.deepEqual(settings({ OPENADSTUDIO_ALLOW: said }).allow, []);
    assert.deepEqual(settings({ OPENADSTUDIO_ALLOW: 'Ana@example.com' }).allow, ['ana@example.com']);
    assert.deepEqual(settings({ OPENADSTUDIO_ALLOW: " ana@example.com, ,o'neill@example.com," }).allow, ['ana@example.com', "o'neill@example.com"]);
    for (const [said, why] of [
      [' ', /has no email in it/],
      [',', /has no email in it/],
      [' , ,', /has no email in it/],
      ['\u00a0', /has no email in it/],
      ['"ana@example.com"', /quotes around it/],
      ["'ana@example.com,ben@example.com'", /quotes around it/],
      ['“ana@example.com”', /quotes around it/],
      ['ana@example.com,ana.example.com', /not an email, in place 2/],
      ['@example.com', /not an email, in place 1/],
      ['*', /not an email, in place 1/],
      ['ana@example.com;ben@example.com', /not an email, in place 1/],
      ['ana@example.com ben@example.com', /not an email, in place 1/],
      ['Ana <ana@example.com>', /not an email, in place 1/],
    ]) {
      assert.throws(() => settings({ OPENADSTUDIO_ALLOW: said }), ({ message }) => why.test(message) && !/\n/.test(message) && !/ana|ben/i.test(message), JSON.stringify(said));
    }
  });

  test('whether a proxy is in front is said with 1 or 0, and with nothing else', () => {
    for (const [said, is] of [[undefined, false], ['', false], ['0', false], ['1', true]]) assert.equal(settings({ OPENADSTUDIO_BEHIND_PROXY: said }).behindProxy, is);
    for (const said of ['true', 'yes', ' 1', '1 ', '"1"', '2', 'false']) assert.throws(() => settings({ OPENADSTUDIO_BEHIND_PROXY: said }), /OPENADSTUDIO_BEHIND_PROXY has to be 1 alone/);
  });
});
