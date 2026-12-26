// The web version as it runs on a server: `openadstudio serve` started as a command, with the real process of each person, over
// the stand-ins of scripts/fake-services.mjs. What a process can be told to do for a test is in web-gateway.test.mjs.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scratch = mkdtempSync(join(tmpdir(), 'oar-'));
process.env.OPENADSTUDIO_HOME = join(scratch, 'home');
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_STORAGE']) delete process.env[name];
const realFetch = globalThis.fetch;
globalThis.fetch = (to, options) => {
  if (new URL(to).hostname !== '127.0.0.1') throw new Error(`Went out: ${to}`);
  return realFetch(to, options);
};

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const { startServices, visitor } = await import('../scripts/fake-services.mjs');
const { normalizePlan } = await import('../server/creative.mjs');
const { sketchKey, takeKey } = await import('../server/script.mjs');
const { STAGE } = await import('../server/stage.mjs');
const skip = spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'ffmpeg is not here';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, ms = 15_000) {
  for (const end = Date.now() + ms; ; await pause(40)) {
    const got = await what();
    if (got) return got;
    if (Date.now() > end) throw new Error(`Never happened: ${what}`);
  }
}
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const alive = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const running = new Set();
const worlds = new Set();
/** The stand-ins, closed at the end also when the test that opened them failed: open, they would keep it from ending. */
async function services(name, options = {}) {
  const world = await startServices({ folder: join(scratch, name), ...options });
  worlds.add(world);
  return world;
}
after(async () => {
  for (const child of running) child.kill('SIGKILL');
  await Promise.all([...worlds].map((world) => world.close()));
  rmSync(scratch, { recursive: true, force: true });
});

/** The four addresses OpenAdStudio calls. A server without one of them would call the real service, so it is never started. */
const CALLS = ['OPENADSTUDIO_UPLOAD_POST_API', 'OPENADSTUDIO_UPLOAD_POST_MCP', 'OPENADSTUDIO_FAL_API', 'OPENADSTUDIO_FAL_MCP'];

/** `openadstudio serve` over the stand-ins, listening. */
async function serve(world, { data = mkdtempSync(join(scratch, 'd-')), env = {} } = {}) {
  for (const name of CALLS) assert.equal(new URL(world.env[name]).hostname, '127.0.0.1', name);
  const place = http.createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => place.once('listening', resolve));
  const { port } = place.address();
  await new Promise((resolve) => place.close(resolve));
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [join(ROOT, 'bin/openadstudio.mjs'), 'serve'], { env: { PATH: process.env.PATH, HOME: scratch, OPENADSTUDIO_URL: url, OPENADSTUDIO_PORT: String(port), OPENADSTUDIO_DATA: data, ...env, ...world.env }, stdio: ['ignore', 'pipe', 'pipe'] });
  running.add(child);
  let log = '';
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => (log += text));
  const gone = new Promise((resolve) => child.once('exit', (code, signal) => (running.delete(child), resolve({ code, signal }))));
  await until(() => log.includes('is open at') || child.exitCode !== null);
  assert.equal(child.exitCode, null, log);
  const accounts = () => readdirSync(join(data, 'accounts')).map((name) => readJson(join(data, 'accounts', name)));
  return {
    url,
    data,
    child,
    gone,
    log: () => log,
    accounts,
    idOf: (who) => accounts().find(({ email }) => email === `${who}@example.com`)?.id,
    /** The processes of the people, by whose they are: each writes its number down in its own folder. */
    pidOf: (id) => readJson(join(data, 'people', id, 'panel.json')).pid,
    stop: () => (child.kill('SIGTERM'), gone),
  };
}

/** A business with a plan of filmed scenes and the first one drawn, put where that person's process looks for them. */
function aPlan(home) {
  const ws = join(home, 'workspaces/default');
  const put = (name, text) => (mkdirSync(join(ws, name, '..'), { recursive: true }), writeFileSync(join(ws, name), text));
  const at = new Date().toISOString();
  put('inputs.json', JSON.stringify({ url: 'https://slotly.example/', market: 'United States', language: 'English' }));
  put('business.json', JSON.stringify({ version: 1, generated_at: at, name: 'Slotly', one_liner: 'A booking page for barbers.', category: 'Booking software', offer: { what: 'A page where clients pick an hour.', pricing: 'Free for one chair', free_option: 'Free for one chair', main_cta: 'Start free' }, angles: [] }));
  const raw = JSON.parse(readFileSync(join(ROOT, 'agent/guides/films.md'), 'utf8').split('```json')[1].split('```')[0].replace('{{today}}', at.slice(0, 10)));
  put('creative/plan.json', JSON.stringify(raw));
  const { plan } = normalizePlan(raw);
  const [scene] = plan.hooks;
  put('creative/sketch/x', '');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=gray:s=${STAGE.width}x${STAGE.height}:r=5:d=${scene.seconds}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', join(ws, 'creative/sketch', `${sketchKey(scene)}.mp4`)]);
  return { ws, plan, scene };
}

describe('two people on the real server', { skip }, () => {
  let world;
  let server;
  let ana;
  let ben;
  let ids;
  before(async () => {
    world = await services('one');
    server = await serve(world);
    [ana, ben] = await Promise.all([visitor(server.url).signIn('ana'), visitor(server.url).signIn('ben')]);
    await Promise.all([ana.connectFal('ana'), ben.connectFal('ben')]);
    ids = { ana: server.idOf('ana'), ben: server.idOf('ben') };
  });
  after(() => server.stop());

  test('each page has its own account and nothing of the other, nor of the server', async () => {
    const [a, b] = await Promise.all([ana.api('GET', '/api/state?refresh=1'), ben.api('GET', '/api/state?refresh=1')]);
    assert.deepEqual([a.status, b.status], [200, 200]);
    assert.equal(a.body.connections.upload_post.email, 'ana@example.com');
    assert.equal(b.body.connections.upload_post.email, 'ben@example.com');
    assert.equal(a.body.connections.fal.connected, true);
    assert.equal(a.body.cloud.email, 'ana@example.com');
    assert.doesNotMatch(a.text, /\bben\b|ben@/i);
    assert.doesNotMatch(b.text, /\bana\b|ana@/i);
    for (const { text } of [a, b]) for (const place of [server.data, ROOT, scratch]) assert.ok(!text.includes(place), place);
    // What each asked of the services was asked as that person.
    const [ads, others] = await Promise.all([ana.api('GET', '/api/launch/options'), ben.api('GET', '/api/launch/options')]);
    assert.equal(ads.status, 200, ads.text.slice(0, 300));
    assert.notEqual(ads.text, others.text);
    assert.doesNotMatch(ads.text, /\bben\b/i);
    assert.doesNotMatch(others.text, /\bana\b/i);
  });

  test('the video of one is not there for the other, whatever they ask with', async () => {
    const out = join(server.data, 'people', ids.ana, 'workspaces/default/creative/out');
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'dinner.mp4'), Buffer.alloc(300_000, 'ana '), { mode: 0o600 });
    const [mine, part] = [await ana.get('/creative/dinner.mp4'), await ana.get('/creative/dinner.mp4', { range: 'bytes=4-7' })];
    assert.deepEqual([mine.status, mine.body.length], [200, 300_000]);
    assert.deepEqual([part.status, part.body.toString()], [206, 'ana ']);
    assert.equal((await ben.get('/creative/dinner.mp4')).status, 404);
    for (const path of [`/creative/../../../../${ids.ana}/workspaces/default/creative/out/dinner.mp4`, `/creative/${encodeURIComponent(`../../../${ids.ana}/dinner`)}.mp4`]) assert.ok([400, 404].includes((await ben.get(path)).status), path);
    assert.equal((await ben.api('GET', '/api/state', null, { 'x-openads-token': ana.token })).status, 403);
  });

  test('what is kept is closed to everybody else of the computer, and no sign-in is written as it is', () => {
    const files = readdirSync(server.data, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
    assert.ok(files.length > 10);
    for (const file of files) assert.equal(statSync(file).mode & 0o077, 0, file);
    const text = files.map((file) => readFileSync(file, 'latin1')).join('\n');
    for (const who of [ana, ben]) for (const secret of [who.token, who.cookies.get('openadstudio')]) assert.ok(!text.includes(secret));
    for (const { person, token } of world.tokens()) assert.ok(!text.includes(token), `a token of ${person}`);
    // The one of a person's page is not the one of their process, and that one is of no use from outside.
    const inside = readJson(join(server.data, 'people', ids.ana, 'panel.json'));
    assert.notEqual(inside.token, ana.token);
    assert.equal(inside.port, undefined);
  });

  test('one that is ended by force starts again, and the other does not notice', async () => {
    const [first, bens] = [server.pidOf(ids.ana), server.pidOf(ids.ben)];
    process.kill(first, 'SIGKILL');
    await until(() => !alive(first));
    assert.equal((await ben.api('GET', '/api/state')).status, 200);
    // One that falls soon after it started waits a few seconds, and says so. The page of always goes on after it.
    await until(async () => (await ana.api('GET', '/api/state')).status === 200);
    assert.notEqual(server.pidOf(ids.ana), first);
    assert.equal(server.pidOf(ids.ben), bens);
    assert.match(server.log(), new RegExp(`the process of ${ids.ana} stopped by itself \\(SIGKILL\\)`));
  });

  test('the log has nobody in it', () => {
    for (const word of ['ana@', 'ben@', 'dinner', 'code=', 'state=', ana.token, ana.cookies.get('openadstudio')]) assert.ok(!server.log().includes(word), word);
  });
});

test('a server that is told to leave while a film is being asked for: it is asked and paid once, and comes by itself', { skip }, async () => {
  const world = await services('two', { filmSeconds: 600 });
  // Put to sleep after less than a second, and looked at five times in each, instead of after fifteen minutes.
  const quick = { OPENADSTUDIO_SLEEP_AFTER: '0.8' };
  const first = await serve(world, { env: quick });
  const ana = await visitor(first.url).signIn('ana');
  await ana.connectFal('ana');
  const id = first.idOf('ana');
  const { ws, plan: read, scene } = aPlan(join(first.data, 'people', id));

  // fal takes a second and a half to say that it has it, and the server is told to leave before that.
  world.fault({ service: 'fal', where: 'submit_jobs', kind: 'slow', ms: 1500 });
  const run = await ana.api('POST', '/api/runs', { task: 'make-creatives', cap_usd: 6, hooks: [scene.id] });
  assert.equal(run.status, 201, run.text.slice(0, 400));
  const asked = () => world.calls({ service: 'fal', what: 'submit_jobs' }).length;
  await until(() => asked() === 1);
  const began = Date.now();
  assert.deepEqual(await first.stop(), { code: 0, signal: null });
  assert.ok(Date.now() - began < 10_000);
  world.clear();
  const jobs = Object.values(readJson(join(ws, 'creative/assets/attempts.json')).jobs);
  assert.equal(jobs.length, 1, 'what fal answered was heard and written down');
  const [account] = first.accounts();
  assert.ok(Date.parse(account.wake_at) > Date.now(), 'and somebody will look for it');

  // fal goes on by itself. Some minutes later there is a server again, and nobody at the page.
  world.films();
  writeFileSync(join(first.data, 'accounts', `${id}.json`), JSON.stringify({ ...account, wake_at: new Date(Date.now() - 1000).toISOString() }));
  const second = await serve(world, { data: first.data, env: quick });
  const film = join(ws, 'creative/assets', `take-${takeKey(read, scene)}.mp4`);
  await until(() => statSync(film, { throwIfNoEntry: false })?.size > 20_000);
  await until(() => second.accounts()[0].wake_at === null);
  assert.equal(asked(), 1);
  assert.deepEqual(readJson(join(ws, 'creative/ledger.json')).entries.map(({ kind }) => kind), ['take']);
  // It went back to sleep by itself, and the page of whoever comes back shows it.
  const back = await visitor(second.url).signIn('ana');
  const { body } = await back.api('GET', '/api/state');
  assert.deepEqual(body.creative.to_finish, [scene.id]);
  assert.match(body.runs[0].error, /The film comes by itself/);
  assert.deepEqual(await second.stop(), { code: 0, signal: null });
});

test('with the videos in a bucket: they go there, only their own person sees them, and they go with the account', { skip }, async () => {
  const world = await services('four', { filmSeconds: 0.2 });
  const server = await serve(world, { env: world.r2 });
  await until(() => server.log().includes('Videos: '));
  assert.match(server.log(), /Videos: the bucket openads/);
  const inside = () => world.state().bucket;
  assert.deepEqual(inside(), [], 'what it was tried with is gone');
  const [ana, ben] = await Promise.all([visitor(server.url).signIn('ana'), visitor(server.url).signIn('ben')]);
  await ana.connectFal('ana');
  const [id, other] = [server.idOf('ana'), server.idOf('ben')];
  const { ws, plan, scene } = aPlan(join(server.data, 'people', id));
  const run = await ana.api('POST', '/api/runs', { task: 'make-creatives', cap_usd: 6, hooks: [scene.id] });
  assert.equal(run.status, 201, run.text.slice(0, 400));
  const film = join(ws, 'creative/assets', `take-${takeKey(plan, scene)}.mp4`);
  await until(() => statSync(`${film}.kept.json`, { throwIfNoEntry: false }));
  assert.equal(statSync(film, { throwIfNoEntry: false }), undefined, 'nothing of it stays on the server');
  const { key, bytes } = readJson(`${film}.kept.json`);
  assert.ok(key.startsWith(`people/${id}/`));
  assert.equal(inside().find((item) => item.key === key)?.bytes, bytes);

  // A finished video, as the helper leaves it: the page is sent to where it is, for a while, and may show it from there.
  const out = join(ws, 'creative/out/dinner.mp4');
  mkdirSync(join(out, '..'), { recursive: true });
  const { createStorage } = await import('../server/storage.mjs');
  const bucket = createStorage({ endpoint: world.r2.OPENADSTUDIO_R2_ENDPOINT, bucket: world.r2.OPENADSTUDIO_R2_BUCKET, keyId: world.r2.OPENADSTUDIO_R2_KEY_ID, secret: world.r2.OPENADSTUDIO_R2_SECRET });
  const video = Buffer.alloc(50_000, 'ana ');
  const place = `people/${id}/workspaces/default/creative/out/dinner.mp4/${'a'.repeat(12)}`;
  await bucket.put(place, video, { type: 'video/mp4' });
  writeFileSync(`${out}.kept.json`, JSON.stringify({ key: place, bytes: video.length, type: 'video/mp4', sha256: createHash('sha256').update(video).digest('hex'), at: new Date().toISOString() }));
  const sent = await ana.get('/creative/dinner.mp4');
  assert.equal(sent.status, 302);
  assert.match(sent.headers.get('cache-control'), /private|no-store/);
  const address = sent.headers.get('location');
  assert.ok(address.startsWith(world.r2.OPENADSTUDIO_R2_ENDPOINT));
  assert.ok(Buffer.from(await (await fetch(address)).arrayBuffer()).equals(video));
  assert.equal((await fetch(address, { headers: { range: 'bytes=4-7' } })).status, 206);
  const policy = (await ana.get('/')).headers.get('content-security-policy');
  for (const what of ['img-src', 'media-src']) assert.ok(policy.split(';').find((part) => part.trim().startsWith(what)).includes(new URL(world.r2.OPENADSTUDIO_R2_ENDPOINT).origin), policy);
  assert.doesNotMatch(policy.split(';').find((part) => part.trim().startsWith('script-src')), /http/);
  // The same note in somebody else's folder opens nothing: the key says whose it is.
  assert.equal((await ben.get('/creative/dinner.mp4')).status, 404);
  const his = join(server.data, 'people', other, 'workspaces/default/creative/out/dinner.mp4.kept.json');
  mkdirSync(join(his, '..'), { recursive: true });
  writeFileSync(his, readFileSync(`${out}.kept.json`));
  assert.equal((await ben.get('/creative/dinner.mp4')).status, 404);
  const secret = world.r2.OPENADSTUDIO_R2_SECRET;
  assert.ok(!server.log().includes(secret));
  assert.ok(!(await ana.api('GET', '/api/state')).text.includes(secret));

  // One that cannot be deleted now keeps the account, and says so. Then everything goes, and only hers.
  await bucket.put(`people/${other}/workspaces/default/x/${'b'.repeat(12)}`, Buffer.from('his'), { type: 'text/plain' });
  world.fault({ service: 'bucket', where: 'delete', kind: 'down' });
  const refused = await ana.api('DELETE', '/auth/account');
  assert.equal(refused.status, 503);
  assert.match(refused.body.error, /Try again/);
  assert.equal(server.idOf('ana'), id);
  world.clear();
  assert.equal((await ana.api('DELETE', '/auth/account')).status, 200);
  assert.deepEqual(inside().map((item) => item.key.split('/')[1]), [other]);
  assert.equal(statSync(join(server.data, 'people', id), { throwIfNoEntry: false }), undefined);
  assert.equal(server.idOf('ana'), undefined);
  assert.equal((await ana.api('GET', '/api/state')).status, 401);
  assert.equal((await ben.api('GET', '/api/state')).status, 200);
  // Her sign-ins ended where they were made too, and only hers.
  const works = async ({ service, token }) => (await fetch(service === 'fal' ? world.env.OPENADSTUDIO_FAL_MCP : world.env.OPENADSTUDIO_UPLOAD_POST_MCP, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) })).status !== 401;
  const given = (who) => Promise.all(world.tokens().filter(({ person }) => person === who).map(works));
  const [hers, his_] = [await given('ana'), await given('ben')];
  assert.ok(hers.length >= 4 && !hers.includes(true), 'at Upload-Post and at fal');
  assert.ok(his_.includes(true));

  // A bucket that stops working does not keep the server from starting again: it did work before.
  assert.deepEqual(await server.stop(), { code: 0, signal: null });
  world.fault({ service: 'bucket', kind: 'down' });
  const again = await serve(world, { data: server.data, env: world.r2 });
  assert.match(again.log(), /It worked before, so OpenAdStudio starts without it/);
  await again.stop();
});

test('somebody who changed their email at Upload-Post gets back their business, fal and agents, and what was made for the new one goes', async () => {
  const world = await services('five');
  const server = await serve(world);
  const ana = await visitor(server.url).signIn('ana');
  const id = server.idOf('ana');
  // Whoever comes in for the first time is on the page at once: nothing is asked of them on the way.
  const first = await visitor(server.url).go('/auth/upload-post', { as: 'ben' });
  assert.doesNotMatch(await first.text(), /name="before"/);
  await ana.connectFal('ana');
  await ana.api('POST', '/api/businesses', { url: 'https://slotly.example' });
  const names = async (who) => (await who.api('GET', '/api/state')).body;
  assert.equal((await names(ana)).businesses[0].site, 'https://slotly.example/');
  const file = join(server.data, 'accounts', `${id}.json`);

  await ana.api('POST', '/auth/sign-out');
  world.person({ id: 'ana', email: 'ana.new@example.com' });
  const back = await ana.go('/auth/upload-post', { as: 'ana' });
  assert.doesNotMatch(await back.text(), /name="before"/);
  const page = await (await ana.ask('GET', '/auth/new')).text();
  assert.match(page, /ana\.new@example\.com/);
  assert.equal(server.accounts().length, 3);
  const said = await ana.ask('POST', '/auth/new', { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: String(new URLSearchParams({ before: 'ana@example.com', token: /name="token" value="([^"]+)"/.exec(page)[1] })) });
  assert.equal(said.status, 302, await said.text());
  await ana.open();
  const now = await names(ana);
  assert.deepEqual([now.businesses[0].site, now.connections.fal.connected, now.cloud.email], ['https://slotly.example/', true, 'ana.new@example.com']);
  assert.equal(readJson(file).email, 'ana.new@example.com');
  assert.deepEqual(readdirSync(join(server.data, 'people')).sort(), [id, server.idOf('ben')].sort());

  // From then on it is any browser's, and coming in there asks nothing.
  const other = await visitor(server.url).go('/auth/upload-post', { as: 'ana' });
  assert.doesNotMatch(await other.text(), /nothing here yet|name=\"before\"/);

  // Changed once more, and this time nobody signs in: their own process hears of it when it starts, and the record follows.
  await server.stop();
  world.person({ id: 'ana', email: 'ana.third@example.com' });
  const settings = join(server.data, 'people', id, 'settings.json');
  const kept = readJson(settings);
  writeFileSync(settings, JSON.stringify({ ...kept, upload_post: { ...kept.upload_post, checked_at: '2026-01-01T00:00:00.000Z' } }));
  const again = await serve(world, { data: server.data });
  const later = visitor(again.url);
  for (const [name, value] of ana.cookies) later.cookies.set(name, value);
  await later.open();
  await until(() => readJson(file).email === 'ana.third@example.com');
  assert.equal((await names(await visitor(again.url).signIn('ana'))).businesses[0].site, 'https://slotly.example/');
  await again.stop();
});

test('a server that is ended by force leaves nobody working behind it', { skip }, async () => {
  const world = await services('three');
  const server = await serve(world);
  await visitor(server.url).signIn('ana');
  const pid = server.pidOf(server.idOf('ana'));
  assert.ok(alive(pid));
  server.child.kill('SIGKILL');
  await server.gone;
  await until(() => !alive(pid));
  // And the next one starts on the same folder without anybody's help.
  const next = await serve(world, { data: server.data });
  const ana = await visitor(next.url).signIn('ana');
  assert.equal((await ana.api('GET', '/api/state')).status, 200);
  await next.stop();
});

test('what is missing is said in one line, and it does not start', () => {
  const run = (env) => spawnSync(process.execPath, [join(ROOT, 'bin/openadstudio.mjs'), 'serve'], { env: { PATH: process.env.PATH, HOME: scratch, OPENADSTUDIO_DATA: join(scratch, 'none'), ...env }, encoding: 'utf8', timeout: 10_000 });
  for (const [env, why] of [
    [{}, /OPENADSTUDIO_URL/],
    [{ OPENADSTUDIO_URL: 'http://openadstudio.example.com' }, /https/],
    [{ OPENADSTUDIO_URL: 'http://127.0.0.1:1', OPENADSTUDIO_SECRET: 'short' }, /OPENADSTUDIO_SECRET/],
    [{ OPENADSTUDIO_URL: 'http://127.0.0.1:1', OPENADSTUDIO_STORAGE: 'r2' }, /OPENADSTUDIO_R2_/],
    [{ OPENADSTUDIO_URL: 'http://127.0.0.1:1', OPENADSTUDIO_DATA: '/dev/null/x' }, /cannot be written/],
  ]) {
    const { status, stderr, stdout } = run(env);
    assert.equal(status, 1, JSON.stringify(env));
    assert.match(stderr, why);
    assert.equal(`${stdout}${stderr}`.trim().split('\n').length, 1, stderr);
  }
});
