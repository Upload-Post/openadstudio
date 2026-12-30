// The web version as the tests of the panel drive it: the real gateway, the real process of one person under Node's
// --permission (person.mjs, beside this file), the stand-ins of scripts/fake-services.mjs in the place of Upload-Post and
// fal, and made-up answers in the place of the person's agent and of its helper.
//
// One a test file, called before anything of server/ is imported: the addresses of the services are read when the modules
// of the server are loaded, and nothing here may ever reach the real ones.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
export const sha = (data) => createHash('sha256').update(data).digest('hex');
export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const noFfmpeg = () => (spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'ffmpeg is not here');
/** What a helper that lacks nothing says of its computer. */
export const HELPER = '0.3.0; macOS; ffmpeg 9.1; whisper yes; chrome yes';

/** Shuts the way out of this computer for this process, and answers the scratch folder it works in. */
export function sealed() {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'oap-')));
  process.env.OPENADSTUDIO_HOME = join(scratch, 'home');
  for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_STORAGE', 'OPENADSTUDIO_HELPER']) delete process.env[name];
  const inside = globalThis.fetch;
  globalThis.fetch = (to, options) => {
    const { hostname } = new URL(to instanceof Request ? to.url : to);
    if (!['127.0.0.1', 'localhost'].includes(hostname)) throw new Error(`Went out: ${hostname}`);
    return inside(to, options);
  };
  return scratch;
}

async function freePort() {
  const place = http.createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => place.once('listening', resolve));
  const { port } = place.address();
  await new Promise((resolve) => place.close(resolve));
  return port;
}

/**
 * Starts all of it and signs somebody in. `r2`: the files go to the made-up bucket. `services`: what the stand-ins are told.
 * `person`: somebody new, as the stand-ins take them (world.person): with nothing more than an email they have just made their account.
 * `look`: how often the clock of the server looks, in milliseconds, for a test that waits for it.
 * `workshop`: `{}` for a server with one (test/fixtures/web-workshop/open.mjs takes what is in it), whose clock looks often.
 * `limits`: how often each one may knock, where it is not what the server comes with (server/cloud/limits.mjs).
 * Every function that asks answers `{ status, body, text }`, and throws when the answer says where something is on the
 * server: no answer may, whoever asks and whatever for.
 */
export async function drive({ r2 = false, who = 'ana', services = {}, person = null, workshop = null, look = null, limits = {} } = {}) {
  const scratch = sealed();
  const { startServices, visitor } = await import('../../../scripts/fake-services.mjs');
  const world = await startServices({ folder: join(scratch, 'services'), ...services });
  Object.assign(process.env, world.env);
  if (person) world.person({ id: who, ...person });
  /** What is open and has to be closed, whether the story is over or could not begin: a test that leaves it open never ends. */
  const opened = [world];
  const close = async () => {
    for (const one of opened.reverse()) await one.close();
    rmSync(scratch, { recursive: true, force: true });
  };
  try {
    return await started({ scratch, world, visitor, opened, close, r2, who, workshop, look, limits });
  } catch (error) {
    await close();
    throw error;
  }
}

async function started({ scratch, world, visitor, opened, close, r2, who, workshop, look, limits }) {
  const { UPLOAD_POST_MCP } = await import('../../../server/config.mjs');
  if (UPLOAD_POST_MCP !== world.env.OPENADSTUDIO_UPLOAD_POST_MCP) throw new Error('Something of server/ was loaded before drive(), with the addresses of the real services in it. Load it after, with await import().');
  const { createGateway, readSettings } = await import('../../../server/cloud/gateway.mjs');
  const { LIMITS } = await import('../../../server/cloud/limits.mjs');
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const data = join(scratch, 'data');
  mkdirSync(data, { recursive: true, mode: 0o700 });
  const shop = workshop ? await (await import('../web-workshop/open.mjs')).openWorkshop({ url, dir: scratch, ...workshop }) : null;
  if (shop) opened.push(shop);
  const place = shop ? { OPENADSTUDIO_WORKSHOP: shop.address, OPENADSTUDIO_WORKSHOP_SECRET: shop.secret } : {};
  const said = [];
  const gate = createGateway(readSettings({ ...world.env, ...(r2 ? world.r2 : {}), OPENADSTUDIO_URL: url, OPENADSTUDIO_PORT: String(port), OPENADSTUDIO_DATA: data, ...place }), { print: (line) => said.push(line), times: { retry: 300, ...(look ? { look } : {}), ...(shop ? { look: 250, workshop: { pause: 60 } } : {}) }, limits: { ...LIMITS, read: { most: 9999, seconds: 60 }, change: { most: 9999, seconds: 60 }, ...limits }, program: fileURLToPath(new URL('./person.mjs', import.meta.url)) });
  opened.push(gate);
  await new Promise((resolve) => gate.server.listen(port, '127.0.0.1', resolve));
  const page = await visitor(url).signIn(who);
  const { id } = gate.store.all()[0];
  const folder = gate.people.folderOf(id);

  const plain = (answer, asked) => {
    const said = pathIn(answer.text ?? JSON.stringify(answer.body), { scratch });
    if (said) throw new Error(`${asked} says where it is on the server: ${said}`);
    return answer;
  };
  const { api } = page;
  page.api = async (method, path, ...more) => plain(await api(method, path, ...more), `${method} ${path}`);
  /** As the door asks: over the socket of their process, always as the agent. */
  const agent = async (method, path, body = null, { name = 'Claude Code' } = {}) => plain(await gate.people.callPerson(id, method, path, body, { headers: { 'x-openads-by': 'agent', 'x-openads-agent': name } }), `The agent's ${method} ${path}`);
  const helper = async (ticket, method, path, body = null, { says = HELPER } = {}) => {
    const answer = await fetch(`${url}${path}`, { method, headers: { 'x-openads-ticket': ticket, 'x-openads-helper': says, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await answer.text();
    return plain({ status: answer.status, body: text.startsWith('{') ? JSON.parse(text) : null, text }, `The helper's ${method} ${path}`);
  };
  const state = async () => (await page.api('GET', '/api/state')).body;
  const status = async () => (await agent('GET', '/api/agent/status')).body.text;

  return {
    world,
    gate,
    /** The workshop, when there is one, and what the server printed. */
    shop,
    said,
    url,
    scratch,
    page,
    id,
    folder,
    /** The folder of the business that is open first. */
    ws: join(folder, 'workspaces', 'default'),
    agent,
    helper,
    state,
    status,
    /** What comes next, as the agent is told it: the one line. */
    next: async () => /NEXT: (.*)/.exec(await status())?.[1] ?? null,
    /** The private routes, as the gateway calls them. */
    inside: (method, path, body = null) => gate.people.callPerson(id, method, `/api/private/${path}`, body, { secret: true }),
    panel: async () => (await gate.people.callPerson(id, 'GET', '/api/panel')).body,
    /** Begins a piece of work as the agent: `{ run, ticket }`. */
    async begin(body) {
      const begun = await agent('POST', '/api/runs', body);
      if (begun.status !== 201) throw new Error(`Not begun: ${begun.text}`);
      return begun.body;
    },
    /** What the helper sends: texts, and files sent before. */
    send: (ticket, files, more = {}) => helper(ticket, 'POST', '/helper/send', { files, uploads: [], reply: 'Done.', done: true, ...more }),
    /** Sends files `{ path, data, type }` where the server says, as the helper does. Answers what `uploads` takes. */
    async upload(ticket, files) {
      const places = await helper(ticket, 'POST', '/helper/uploads', { files: files.map(({ path, data: bytes, type }) => ({ path, bytes: bytes.length, sha256: sha(bytes), type })) });
      if (places.status !== 200) throw new Error(`No place for them: ${places.text}`);
      for (const one of places.body.puts) {
        const put = await fetch(one.url, { method: one.method, headers: one.headers, body: files.find((file) => file.path === one.path).data });
        if (!put.ok) throw new Error(`Not taken: ${put.status} ${await put.text()}`);
      }
      return places.body.puts.map(({ path, upload }) => ({ path, upload }));
    },
    /** Waits for a run of the server's own to end: `{ run, events }`. */
    async until(run, ms = 25_000) {
      for (const end = Date.now() + ms; Date.now() < end; await pause(80)) {
        const { body } = await page.api('GET', `/api/runs/${run}`);
        if (body.run.status !== 'running') return body;
      }
      throw new Error(`Run ${run} never ended.`);
    },
    /** Their process ends, as when it is put to sleep. The next request starts another. */
    sleep: () => gate.people.stop(id),
    /** What the process printed: only what went wrong is written there. */
    printed: () => (existsSync(join(folder, 'panel.log')) ? readFileSync(join(folder, 'panel.log'), 'utf8') : ''),
    close,
  };
}

/** Whether a text says where something is on this computer. Answers the piece of it that does, or null. */
export const pathIn = (text, { scratch }) => [scratch, scratch.replace(/^\/private/, ''), ROOT.replace(/\/$/, '')].map((place) => (text.includes(place) ? text.slice(Math.max(0, text.indexOf(place) - 60), text.indexOf(place) + 100) : null)).find(Boolean) ?? null;

/** Every file under a folder, as one text: what is written down. */
export const allTexts = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => readFileSync(join(entry.parentPath, entry.name), 'latin1')).join('\n');

// ---------------------------------------------------------------- what the agent would have written

export const SITE = { url: 'https://canoe.example', market: 'United States', language: 'English' };
export const BUSINESS = { name: 'Canoe', one_liner: 'Answers the phone for small shops.', product: 'A tool that answers for you.', audience: 'People who run small shops.', offer: 'Free to start.', benefits: ['The phone stops ringing.'], features: [], proof: [], language: 'English' };
export const AD = { id: 'kayak-01', competitor_id: 'kayak', advertiser: 'Kayak', source: 'tiktok_top_ads', source_url: 'https://ads.tiktok.com/x', platforms: ['tiktok'], media_type: 'video', first_seen: '2026-10-01', days_running: 60, active: true, hook: { text: 'I stopped answering the phone', type: 'claim', visual: 'A woman at a desk' }, structure: [{ from: 0, to: 3, what: 'She says it' }], cta: 'Learn more' };
export const PATTERNS = {
  patterns: [{ id: 'two-people-talk', name: 'Two people talk', hook_type: 'claim', seen_in: ['kayak-01'], evidence: 'Sixty days', why_it_works: 'It looks like a video of anybody.', skeleton: ['One asks', 'The other says how'], how_to_adapt: 'A shop owner asks a friend', strength: 'strong', first_test: { format: 'talking_head', hook_variants: ['Your phone has not rung once.'], notes: 'The same scene.' } }],
  hypotheses: [{ statement: 'Two people talking beat one', pattern_id: 'two-people-talk', priority: 'high', metric: 'cost per signup' }],
};
/** The scene of the guide the brain is given, following the ad above. */
export function examplePlan() {
  const plan = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(readFileSync(join(ROOT, 'agent/guides/films.md'), 'utf8'))[1]);
  plan.hooks[0].follows = AD.id;
  return plan;
}

/** The business and the ads as an agent would have left them, through the same door. */
export async function research(it) {
  await it.page.api('PUT', '/api/workspace/inputs', SITE);
  const sent = [];
  sent.push(await it.send((await it.begin({ task: 'research-business' })).ticket, { 'business.json': JSON.stringify(BUSINESS), 'business.md': '# Canoe\n' }));
  await it.agent('POST', '/api/workspace/competitors', { name: 'Kayak', url: 'https://kayak.example' });
  sent.push(await it.send((await it.begin({ task: 'research-ads', browser: true })).ticket, { 'ads/kayak-01.json': JSON.stringify(AD), 'patterns.json': JSON.stringify(PATTERNS), 'patterns.md': '# Patterns\n' }));
  for (const { body } of sent) if (body?.ok !== true) throw new Error(JSON.stringify(body));
}

/** Little videos made of nothing, as the helper would send them: `{ sketch, cut, still, cover }`. */
export function pictures(dir, seconds) {
  mkdirSync(dir, { recursive: true });
  const make = (name, size, more) => {
    const file = join(dir, name);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=gray:s=${size}:r=2:d=${seconds}`, ...more, file]);
    return readFileSync(file);
  };
  const h264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];
  return {
    sketch: make('sketch.mp4', '720x1280', ['-t', String(seconds), ...h264]),
    cut: make('cut.mp4', '1080x1920', ['-f', 'lavfi', '-i', 'sine=frequency=200:sample_rate=48000', '-t', String(seconds - 1), ...h264, '-c:a', 'aac']),
    still: make('still.jpg', '540x960', ['-frames:v', '1']),
    cover: make('cover.jpg', '1080x1920', ['-frames:v', '1']),
  };
}
