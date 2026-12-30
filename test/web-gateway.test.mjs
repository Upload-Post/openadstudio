// The gateway of the web version (docs/web.md): who comes in, what reaches whose process, and what never does. The server
// is the real one, over the stand-ins of scripts/fake-services.mjs; a person's process is scripts/fake-person.mjs, which
// can be told to be busy, slow or to stop halfway. The real one is in web-gateway-real.test.mjs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scratch = mkdtempSync(join(tmpdir(), 'oag-'));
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
const { createGateway, pathForLog, readSettings } = await import('../server/cloud/gateway.mjs');
const { secretBytes, serverKeys, serverSecret } = await import('../server/cloud/keys.mjs');
const { LIMITS, addressOf, createLimits } = await import('../server/cloud/limits.mjs');
const { claimFolder, openStore, plainEmail } = await import('../server/cloud/store.mjs');
const { signFile } = await import('../server/files.mjs');
const { storage } = await import('../server/storage.mjs');

const PERSON = fileURLToPath(new URL('../scripts/fake-person.mjs', import.meta.url));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, ms = 5000) {
  for (const end = Date.now() + ms; ; await pause(20)) {
    const got = await what();
    if (got) return got;
    if (Date.now() > end) throw new Error(`Never happened: ${what}`);
  }
}

/** Whether a process is still there. */
const alive = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

const open = new Set();
/** A server of its own on a free port, over a folder of its own. */
async function gateway({ data = mkdtempSync(join(scratch, 'd-')), env = {}, times = {}, ...more } = {}) {
  const lines = [];
  const place = http.createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => place.once('listening', resolve));
  const { port } = place.address();
  await new Promise((resolve) => place.close(resolve));
  const url = `http://127.0.0.1:${port}`;
  const settings = readSettings({ ...world.env, OPENADSTUDIO_URL: url, OPENADSTUDIO_PORT: String(port), OPENADSTUDIO_DATA: data, ...env });
  const made = createGateway(settings, { print: (line) => lines.push(line), times: { retry: 300, ...times }, program: PERSON, ...more });
  await new Promise((resolve) => made.server.listen(port, '127.0.0.1', resolve));
  const self = { ...made, url, port, data, lines, visitor: () => visitor(url), idOf: (email) => made.store.byEmail(email)?.id, told: (id) => JSON.parse(readFileSync(join(data, 'people', id, 'told.json'), 'utf8')) };
  open.add(self);
  return self;
}
const shut = async (one) => (open.delete(one), one.close());
after(async () => {
  await Promise.all([...open].map(shut));
  await world.close();
  rmSync(scratch, { recursive: true, force: true });
});

/** One request exactly as it is written, for what fetch would tidy up. */
const raw = (port, { method = 'GET', path = '/', headers = {}, body = null }) =>
  new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, method, path, headers, agent: false }, async (answer) => {
      let text = '';
      for await (const chunk of answer.setEncoding('utf8')) text += chunk;
      resolve({ status: answer.statusCode, headers: answer.headers, text });
    });
    request.on('error', reject);
    request.end(body ?? undefined);
  });
const cookieHeader = (who) => [...who.cookies].map(([name, value]) => `${name}=${value}`).join('; ');

// ---------------------------------------------------------------- the small ones

test('keys: a secret is read in hex or base64, made once, and gives a different key for each thing and each person', () => {
  const bytes = Buffer.alloc(32, 7);
  assert.deepEqual(secretBytes(bytes.toString('hex')), bytes);
  assert.deepEqual(secretBytes(bytes.toString('base64')), bytes);
  assert.deepEqual(secretBytes(` ${bytes.toString('base64url')}\n`), bytes);
  for (const bad of ['', 'short', Buffer.alloc(31).toString('hex'), 'not a secret at all, whatever its length is']) assert.equal(secretBytes(bad), null);

  const file = join(scratch, 'made.key');
  const made = serverSecret({ given: '', file });
  assert.equal(made.length, 32);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(serverSecret({ given: undefined, file }), made, 'the same one the next time');
  assert.throws(() => serverSecret({ given: 'too short', file }), /OPENADSTUDIO_SECRET/);
  writeFileSync(file, 'gone');
  assert.throws(() => serverSecret({ given: '', file }), /does not hold/);

  const keys = serverKeys(bytes);
  const all = [keys.person('a'.repeat(12)), keys.person('b'.repeat(12)), keys.files('a'.repeat(12)), keys.files('b'.repeat(12))].map((key) => key.toString('hex'));
  assert.equal(new Set(all).size, 4);
  assert.ok(all.every((key) => key.length === 64));
  assert.notEqual(keys.hash('session', 'x'), keys.hash('agent', 'x'));
  assert.deepEqual(serverKeys(bytes).hash('session', 'x'), keys.hash('session', 'x'));
  assert.notEqual(serverKeys(Buffer.alloc(32, 8)).mark, keys.mark);
});

test('limits: so many in a while, each one apart, and the address of whoever really asks', () => {
  let now = 0;
  const limits = createLimits({ now: () => now, limits: { sign_in: { most: 2, seconds: 10 } } });
  assert.equal(limits.take('sign_in', 'a'), null);
  assert.equal(limits.full('sign_in', 'a'), null);
  assert.equal(limits.take('sign_in', 'a'), null);
  assert.equal(limits.full('sign_in', 'a'), 10);
  now = 4000;
  assert.equal(limits.take('sign_in', 'a'), 6);
  assert.equal(limits.take('sign_in', 'b'), null, 'somebody else is not held');
  now = 10_001;
  assert.equal(limits.take('sign_in', 'a'), null);

  const from = (headers, remoteAddress = '10.0.0.9') => ({ headers, socket: { remoteAddress } });
  assert.equal(addressOf(from({ 'x-forwarded-for': '1.2.3.4' })), '10.0.0.9', 'nobody says where they are by themselves');
  assert.equal(addressOf(from({ 'x-forwarded-for': '6.6.6.6, 1.2.3.4' }), { behindProxy: true }), '1.2.3.4', 'only what our proxy wrote');
  assert.equal(addressOf(from({}, '::ffff:1.2.3.4')), '1.2.3.4');
  // Cloudflare in front of our proxy: everybody would be one of its addresses. Only a request from there is believed.
  const through = (hop, whose) => addressOf(from({ 'x-forwarded-for': hop, 'cf-connecting-ip': whose }), { behindProxy: true });
  assert.equal(through('172.70.1.2', '1.2.3.4'), '1.2.3.4');
  assert.equal(through('2400:cb00:1::1', '2001:db8:1:2::1'), '2001:db8:1:2::/64');
  assert.equal(through('6.6.6.6', '1.2.3.4'), '6.6.6.6', 'whoever comes by another way says what they like');
  assert.equal(through('172.70.1.2', 'nonsense'), '172.70.1.2');
  assert.equal(addressOf(from({ 'cf-connecting-ip': '1.2.3.4' }, '172.70.1.2')), '172.70.1.2', 'not without our proxy');
  assert.equal(addressOf(from({}, '2001:db8:1:2:aaaa::1')), addressOf(from({}, '2001:0db8:0001:0002:ffff:1:2:3')), 'one home, one count');
  assert.notEqual(addressOf(from({}, '2001:db8:1:2::1')), addressOf(from({}, '2001:db8:1:3::1')));
});

test('store: written whole, read back, and one that cannot be read stops the start by its name', () => {
  const data = mkdtempSync(join(scratch, 'store-'));
  const told = [];
  const store = openStore(data, { changed: (account, was) => told.push([was.wake_at, account.wake_at]) });
  const ana = store.create({ email: 'ana@example.com' });
  assert.match(ana.id, /^[0-9a-f]{12}$/);
  const held = store.get(ana.id);
  store.change(ana.id, (account) => {
    account.sessions.push({ hash: 'h1', created_at: 'x', last_at: 'x' });
    account.wake_at = 'soon';
  });
  assert.equal(held.wake_at, 'soon', 'whoever holds it sees it as it is');
  assert.deepEqual(told, [[null, 'soon']]);
  assert.equal(store.bySession('h1').id, ana.id);
  // One that fails halfway changes nothing.
  assert.throws(() => store.change(ana.id, (account) => { account.email = 'x'; throw new Error('halfway'); }), /halfway/);
  assert.equal(store.get(ana.id).email, 'ana@example.com');
  const file = join(data, 'accounts', `${ana.id}.json`);
  assert.equal(statSync(file).mode & 0o777, 0o600);

  writeFileSync(join(data, 'accounts', 'x.json.99.tmp'), 'half');
  const again = openStore(data);
  assert.equal(again.byEmail('ana@example.com').wake_at, 'soon');
  assert.equal(again.bySession('h1').id, ana.id);
  assert.equal(existsSync(join(data, 'accounts', 'x.json.99.tmp')), false);
  again.change(ana.id, (account) => (account.sessions = []));
  assert.equal(again.bySession('h1'), null);
  writeFileSync(file, '{ half');
  assert.throws(() => openStore(data), new RegExp(`${ana.id}\\.json cannot be read`));
});

test('store: a second server on the same folder is refused, and takes it once the first is gone', async () => {
  const data = mkdtempSync(join(scratch, 'claim-'));
  const release = await claimFolder(data);
  await assert.rejects(claimFolder(data, { patience: 0 }), /Another OpenAdStudio server is working/);
  const next = claimFolder(data, { patience: 5000 });
  await pause(100);
  await release();
  await (await next)();
  // One that was ended without a word leaves its socket there, and it stops nobody.
  writeFileSync(join(data, 'server.sock'), '');
  await (await claimFolder(data, { patience: 0 }))();
});

test('settings: one line says what is wrong', () => {
  const good = { OPENADSTUDIO_URL: 'https://openadstudio.example.com', OPENADSTUDIO_DATA: scratch };
  assert.equal(readSettings(good).url, 'https://openadstudio.example.com');
  assert.equal(readSettings({ ...good, OPENADSTUDIO_URL: 'https://OpenAdStudio.example.com/' }).url, 'https://openadstudio.example.com');
  assert.equal(readSettings({ ...good, OPENADSTUDIO_URL: 'http://localhost:4600' }).url, 'http://localhost:4600');
  assert.deepEqual(readSettings({ ...good, OPENADSTUDIO_ALLOW: ' Ana@Example.com, ,b@c.d ' }).allow, ['ana@example.com', 'b@c.d']);
  for (const [env, why] of [
    [{ OPENADSTUDIO_URL: '' }, /OPENADSTUDIO_URL is not set/],
    [{ OPENADSTUDIO_URL: 'openads' }, /not an address/],
    [{ OPENADSTUDIO_URL: 'http://openadstudio.example.com' }, /https/],
    [{ OPENADSTUDIO_URL: 'https://example.com/openads' }, /nothing after it/],
    [{ OPENADSTUDIO_PORT: 'x' }, /OPENADSTUDIO_PORT/],
    [{ OPENADSTUDIO_STORAGE: 'gdrive' }, /disk or r2/],
    [{ OPENADSTUDIO_STORAGE: 'r2' }, /OPENADSTUDIO_R2_ENDPOINT/],
  ]) assert.throws(() => readSettings({ ...good, ...env }), (error) => why.test(error.message) && !error.message.includes('\n'));
});

test('an email is made small from A to Z alone: other letters turn into these, and would be somebody else', () => {
  assert.equal(plainEmail('Kate@Example.COM'), 'kate@example.com');
  assert.equal(plainEmail('\u212Aate@example.com'), '\u212Aate@example.com', 'the Kelvin sign is a k in small letters');
  assert.notEqual(plainEmail('\u212Aate@example.com'), 'kate@example.com');
  assert.deepEqual(readSettings({ OPENADSTUDIO_URL: 'https://openadstudio.example.com', OPENADSTUDIO_ALLOW: '\u212Aate@example.com' }).allow, ['\u212Aate@example.com']);
});

test('what a browser carries for the server opens for it alone, and only as it was given', () => {
  const [keys, other] = [serverKeys(Buffer.alloc(32, 7)), serverKeys(Buffer.alloc(32, 8))];
  const sealed = keys.seal({ state: 'abc', next: '/' });
  assert.match(sealed, /^[\w-]+$/);
  assert.deepEqual(keys.unseal(sealed), { state: 'abc', next: '/' });
  assert.notEqual(keys.seal({ state: 'abc', next: '/' }), sealed);
  assert.equal(other.unseal(sealed), null);
  const bytes = Buffer.from(sealed, 'base64url');
  bytes[bytes.length - 1] ^= 1;
  for (const bad of [bytes.toString('base64url'), sealed.slice(0, 20), '', null, 'not sealed at all, whatever its length is']) assert.equal(keys.unseal(bad), null);
});

test('log: an address is written without what is somebody\'s in it', () => {
  assert.equal(pathForLog('/api/state'), '/api/state');
  assert.equal(pathForLog('/api/launch/ad/off'), '/api/launch/ad/off');
  assert.equal(pathForLog('/views/create.js'), '/views/create.js');
  assert.equal(pathForLog('/creative/my-secret-idea.mp4'), '/creative/….mp4');
  assert.equal(pathForLog('/files/eyJwIjoiM2Y5YyJ9.sig'), '/files/…');
  assert.equal(pathForLog('/api/footage/Ana%20at%20home.mov'), '/api/footage/…');
  assert.equal(pathForLog('/api/runs/ab12cd34ef/cancel'), '/api/runs/…/cancel');
  assert.equal(pathForLog('/oa_sometokenpastedbymistake'), '/…');
});

// ---------------------------------------------------------------- nobody yet

describe('signed out', () => {
  let one;
  before(async () => (one = await gateway()));

  test('the page to sign in is ours alone: strict policy, nothing written inside it that runs, and our own files', async () => {
    const guest = one.visitor();
    const page = await guest.ask('GET', '/');
    assert.equal(page.status, 200);
    const policy = page.headers.get('content-security-policy');
    assert.match(policy, /default-src 'none'/);
    assert.match(policy, /script-src 'self'/);
    assert.match(policy, /frame-ancestors 'none'/);
    assert.doesNotMatch(policy, /unsafe|\*|https?:/);
    const text = await page.text();
    assert.match(text, /Sign in with Upload-Post/);
    assert.doesNotMatch(text, /<style|style="|\son\w+="|<script(?![^>]* src=)/);
    assert.equal(page.headers.getSetCookie().length, 0);
    for (const [, path] of text.matchAll(/(?:href|src)="(\/[^"]+\.(?:css|js|svg))"/g)) {
      const file = await guest.ask('GET', path);
      assert.equal(file.status, 200, path);
      const again = await guest.ask('GET', path, { headers: { 'if-none-match': file.headers.get('etag') } });
      assert.equal(again.status, 304);
    }
    // The scene of the page about how it works goes piece by piece: Safari plays no video that is given whole.
    const piece = await guest.ask('GET', '/img/how.mp4', { headers: { range: 'bytes=0-99' } });
    assert.deepEqual([piece.status, piece.headers.get('content-type'), (await piece.arrayBuffer()).byteLength], [206, 'video/mp4', 100]);
  });

  test('nothing of anybody is given, and nobody is started for it', async () => {
    const guest = one.visitor();
    const state = await guest.api('GET', '/api/state');
    assert.equal(state.status, 401);
    assert.equal(state.body.signed_out, true);
    for (const path of ['/creative/x.mp4', '/launch/video/x.mp4', '/posters/x', '/brand/logo']) assert.equal((await guest.ask('GET', path)).status, 401, path);
    assert.equal((await guest.api('POST', '/api/runs', { task: 'launch-ads' })).status, 401);
    assert.equal((await guest.api('POST', '/auth/sign-out')).status, 401);
    assert.equal((await guest.api('DELETE', '/auth/account')).status, 401);
    assert.equal((await guest.ask('GET', '/%2e%2e/%2e%2e/package.json')).status, 401);
    assert.equal((await guest.ask('GET', '/index.html')).status, 401);
    assert.deepEqual(one.people.awake(), []);
    assert.equal((await guest.ask('GET', '/healthz')).status, 200);
    assert.equal((await raw(one.port, { path: '/healthz', headers: { host: '127.0.0.1:1' } })).status, 200, 'whoever watches the server asks by another name');
  });

  test('an address that cannot be read is answered and ends: left open, each one stays in the memory of everybody', async () => {
    const host = new URL(one.url).host;
    const ask = (path, how = {}) => Promise.race([raw(one.port, { path, headers: { host }, ...how }), pause(3000).then(() => ({ status: 'never' }))]);
    // The last one can be read here and not by the person's process, which would read what is left of it.
    for (const path of ['//', '///', '//[', '/\\[', '//%', '//:80', '*', '/.//[']) assert.equal((await ask(path)).status, 400, path);
    assert.equal((await ask('//', { method: 'POST', body: 'x' })).status, 400);
    await until(() => one.lines.filter((line) => line.includes('GET /… 400')).length === 8);
    assert.doesNotMatch(one.lines.join('\n'), /TypeError/);
  });
});

// ---------------------------------------------------------------- two people

describe('two people at once', () => {
  let one;
  let ana;
  let ben;
  before(async () => {
    one = await gateway();
    [ana, ben] = await Promise.all([one.visitor().signIn('ana'), one.visitor().signIn('ben')]);
  });

  test('each has their own process, which keeps their own sign-in, and the server keeps none of it', async () => {
    const [a, b] = await Promise.all([ana.api('GET', '/api/state'), ben.api('GET', '/api/state')]);
    assert.equal(a.body.email, 'ana@example.com');
    assert.equal(b.body.email, 'ben@example.com');
    assert.notEqual(a.body.person, b.body.person);
    assert.notEqual(a.body.pid, b.body.pid);
    for (const name of ['access_token', 'refresh_token', 'client_id', 'token', 'revocation', 'expires_at', 'issued_at']) assert.ok(a.body.grant[name], name);
    const files = readdirSync(join(one.data, 'accounts')).map((name) => readFileSync(join(one.data, 'accounts', name), 'utf8')).join('\n') + readFileSync(join(one.data, 'server.json'), 'utf8');
    for (const secret of [a.body.grant.access_token, a.body.grant.refresh_token, ana.cookies.get('openadstudio'), ana.token]) assert.ok(!files.includes(secret));
  });

  test('the cookie is the browser\'s alone, and the page carries a token of its own', async () => {
    const answer = await ana.ask('GET', '/');
    const cookie = answer.headers.getSetCookie().find((line) => line.startsWith('openadstudio='));
    for (const part of ['Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=7776000']) assert.ok(cookie.includes(part), part);
    assert.equal(answer.headers.getSetCookie().length, 1, 'no cookie of the process goes out');
    const page = await answer.text();
    assert.ok(page.includes(`content="${ana.token}"`));
    const id = one.idOf('ana@example.com');
    const { seen } = one.told(id);
    assert.ok(!page.includes(seen[0].headers['x-openads-token']), 'the token of the process stays here');
    assert.notEqual(ana.token, ben.token);
  });

  test('nothing of one opens anything of the other', async () => {
    // The page of one with the cookie of the other.
    const mixed = await ana.api('GET', '/api/state', null, { 'x-openads-token': ben.token });
    assert.equal(mixed.status, 403);
    assert.equal((await ana.api('POST', '/api/test/echo', {}, { 'x-openads-token': '' })).status, 403);
    const video = await ana.get('/creative/film.mp4');
    assert.match(video.body.toString(), new RegExp(`^video of ${one.idOf('ana@example.com')} `));
    const part = await ben.get('/creative/film.mp4', { range: 'bytes=6-14' });
    assert.equal(part.status, 206);
    assert.equal(part.body.toString(), `of ${one.idOf('ben@example.com').slice(0, 6)}`);
  });

  test('the process of a person is started with nothing that opens files or itself to others', async () => {
    const { flags, has } = (await ana.api('GET', '/api/test/node?has=node:sqlite&has=node:fs')).body;
    assert.deepEqual(has, ['node:fs'], 'what does not heed --permission is not there');
    assert.ok(flags.includes('--permission'), flags.join(' '));
    // A flag that Node does not know ends it as it starts, so only the ones that this one says it knows are given.
    for (const flag of ['--no-experimental-sqlite', '--disable-sigusr1']) assert.equal(flags.includes(flag), process.allowedNodeEnvironmentFlags.has(flag));
  });

  test('a process opens its own folder and this package, and nothing else', async () => {
    const [mine, other] = ['ana@example.com', 'ben@example.com'].map((email) => one.people.folderOf(one.idOf(email)));
    const read = async (path, list = '') => (await ana.api('GET', `/api/test/read?path=${encodeURIComponent(path)}${list}`)).body;
    assert.ok((await read(join(mine, 'told.json'))).text);
    for (const path of [join(other, 'told.json'), join(one.data, 'server.key'), join(one.data, 'server.json'), join(one.data, 'accounts', `${one.idOf('ben@example.com')}.json`), '/etc/hosts', '/proc/self/environ']) assert.equal((await read(path)).code, 'ERR_ACCESS_DENIED', path);
    assert.equal((await read(join(one.data, 'people'), '&list')).code, 'ERR_ACCESS_DENIED');
    assert.equal((await read(join(other, 'panel.sock'))).code, 'ERR_ACCESS_DENIED');
    assert.equal(statSync(mine).mode & 0o077, 0, 'nor does anybody else of the computer');
  });

  test('what comes from outside cannot say it is something else', async () => {
    const id = one.idOf('ana@example.com');
    await ana.api('GET', '/api/state', null, { 'x-openads-private': 'x', 'x-openads-by': 'agent', 'x-openads-agent': 'me', 'x-openads-ticket': 'x', 'x-openads-business': 'default', 'x-forwarded-for': '1.1.1.1', authorization: 'Bearer x' });
    const { headers } = one.told(id).seen.at(-1);
    assert.equal(headers['x-openads-business'], 'default');
    for (const name of ['x-openads-private', 'x-openads-by', 'x-openads-agent', 'x-openads-ticket', 'cookie', 'authorization', 'x-forwarded-for', 'origin']) assert.equal(headers[name], undefined, name);
    assert.notEqual(headers['x-openads-token'], ana.token, 'the token of the page is changed for the one of the process');
  });

  test('the private routes do not exist outside, however they are written', async () => {
    for (const path of ['/api/private/who', '/api/private/grant', '/api/private', '/api/./private/who', '/api/x/../private/who', '//evil/api/private/who', '/api\\private/who', '/api/private/leave?x=1']) {
      for (const method of ['GET', 'PUT', 'POST']) {
        const { status } = await raw(one.port, { method, path, headers: { host: `127.0.0.1:${one.port}`, cookie: cookieHeader(ana), origin: one.url, 'x-openads-token': ana.token, 'x-openads-private': 'x' } });
        assert.ok([400, 404].includes(status), `${method} ${path} ${status}`);
      }
    }
    assert.equal((await raw(one.port, { path: '/api/%70rivate/who', headers: { host: `127.0.0.1:${one.port}`, cookie: cookieHeader(ana), 'x-openads-token': ana.token } })).status, 404);
    assert.equal(one.told(one.idOf('ana@example.com')).left, undefined);
  });

  test('another host, another origin and another way of asking are refused', async () => {
    const headers = { host: `127.0.0.1:${one.port}`, cookie: cookieHeader(ana), 'x-openads-token': ana.token };
    assert.equal((await raw(one.port, { path: '/api/state', headers })).status, 200);
    assert.equal((await raw(one.port, { path: '/api/state', headers: { ...headers, host: 'evil.example' } })).status, 421);
    assert.equal((await raw(one.port, { path: '/', headers: { ...headers, host: `localhost:${one.port}` } })).status, 421);
    for (const origin of ['https://evil.example', 'null', `http://localhost:${one.port}`, `${one.url}.evil.example`]) {
      assert.equal((await raw(one.port, { method: 'POST', path: '/api/test/echo', headers: { ...headers, origin } })).status, 403, origin);
      assert.equal((await raw(one.port, { path: '/api/state', headers: { ...headers, origin } })).status, 403, origin);
      assert.equal((await raw(one.port, { method: 'DELETE', path: '/auth/account', headers: { ...headers, origin } })).status, 403, origin);
    }
    // An agent of the web says the site of its company at /mcp, where its own token is asked for, and nowhere else.
    const agent = { host: headers.host, origin: 'https://chatgpt.com' };
    assert.equal((await raw(one.port, { method: 'POST', path: '/mcp', headers: agent })).status, 401);
    assert.equal((await raw(one.port, { method: 'POST', path: '/mcp', headers: { ...agent, origin: 'https://evil.example' } })).status, 403);
    assert.equal((await raw(one.port, { method: 'POST', path: '/api/test/echo', headers: { ...headers, ...agent } })).status, 403);
    assert.ok([400, 405].includes((await raw(one.port, { method: 'OPTIONS', path: '/api/state', headers })).status));
    assert.ok(one.store.get(one.idOf('ana@example.com')), 'she is still here');
  });

  test('what is sent gets there whole, and what is too large does not', async () => {
    const echo = await ana.api('POST', '/api/test/echo', { text: 'ñandú' });
    assert.equal(echo.body.text, '{"text":"ñandú"}');
    assert.equal((await ana.api('POST', '/api/test/echo', { text: 'x'.repeat(1024 * 1024) })).status, 413);
    // A picture is bytes and not words, however small it is.
    const picture = Buffer.from(Array.from({ length: 70_000 }, (_, at) => (at * 7) % 256));
    const seen = await ana.api('POST', '/api/test/echo', picture, { 'content-type': 'image/png' });
    assert.deepEqual([seen.body.type, seen.body.bytes, seen.body.sha256], ['image/png', picture.length, createHash('sha256').update(picture).digest('hex')], `${seen.status} ${seen.text}`);
    const file = await ana.api('POST', '/api/test/echo', Buffer.alloc(3 * 1024 * 1024, 65), { 'content-type': 'video/mp4' });
    assert.equal(file.body.bytes, 3 * 1024 * 1024, 'a file goes through as it comes');
    // One that says nothing of its size is counted as it comes.
    const answer = await new Promise((resolve, reject) => {
      const request = http.request({ host: '127.0.0.1', port: one.port, method: 'POST', path: '/api/test/echo', agent: false, headers: { cookie: cookieHeader(ana), origin: one.url, 'x-openads-token': ana.token, 'content-type': 'application/json', 'transfer-encoding': 'chunked' } }, (response) => (response.resume(), resolve(response.statusCode)));
      request.on('error', reject);
      for (let i = 0; i < 20; i += 1) request.write('x'.repeat(100_000));
      request.end();
    });
    assert.equal(answer, 413);
    assert.equal((await ana.api('GET', '/api/state')).status, 200);
  });

  test('something long is answered the moment it is there, and no answer is lost on the way', async () => {
    // A plan with twelve scenes drawn in detail has as much. Their process answers at once, and closed the connection while
    // this end had not finished with it: what was done was told as something that had stopped in the middle.
    const id = one.idOf('ana@example.com');
    const body = JSON.stringify({ text: 'x'.repeat(360_000) });
    const answered = async () => {
      const answer = await one.people.send(id, { method: 'POST', path: '/api/test/echo', headers: { 'content-type': 'application/json' }, body });
      let said = '';
      for await (const chunk of answer.setEncoding('utf8')) said += chunk;
      const { bytes, connection } = JSON.parse(said);
      assert.deepEqual([bytes, connection], [body.length, 'keep-alive'], 'it is this end that closes');
    };
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let turn = 0; turn < 60; turn += 1) await answered();
    }));
  });

  test('a request that breaks something of ours gets an answer, and the others go on', async () => {
    // Said in words after its body was read, and written down by where it broke and never by what was being said.
    const id = one.idOf('ana@example.com');
    const { send } = one.people;
    one.people.send = async () => {
      throw new TypeError('something about ana@example.com');
    };
    const broke = await ana.api('POST', '/api/test/echo', { text: 'x' });
    one.people.send = send;
    assert.equal(broke.status, 500);
    assert.match(broke.body.error, /Something went wrong inside OpenAdStudio/);
    assert.match(one.lines.join('\n'), /TypeError at \/api\/…\/…\n\s+at /);
    assert.ok(!one.lines.join('\n').includes('something about'));
    assert.equal((await ana.api('GET', '/api/state')).body.person, id);
  });

  test('the log says what was asked and by whom, and nothing of theirs', async () => {
    await ana.api('GET', '/api/state?words=a-private-thing');
    await pause(30);
    const text = one.lines.join('\n');
    assert.match(text, new RegExp(`GET /api/state 200 \\d+ms ${one.idOf('ana@example.com')}`));
    assert.match(text, /GET \/auth\/upload-post\/callback 302/);
    for (const secret of ['ana@example.com', 'a-private-thing', 'code=', 'state=', ana.token, ana.cookies.get('openadstudio'), 'film']) assert.ok(!text.includes(secret), secret);
  });
});

// ---------------------------------------------------------------- the processes

describe('one process a person', () => {
  test('many requests at once start one, and it sleeps and wakes under an open page', async () => {
    const one = await gateway({ times: { sleep: 400, look: 60 } });
    const ana = await one.visitor().signIn('ana');
    const id = one.idOf('ana@example.com');
    await until(() => !one.people.awake().length);
    const before_ = one.told(id).starts;
    const answers = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 3 ? ana.api('GET', '/api/state') : ana.get('/creative/film.mp4'))));
    assert.ok(answers.every(({ status }) => status === 200));
    assert.equal(one.told(id).starts, before_ + 1, 'one start for all of them');
    const first = one.people.awake()[0].pid;
    await until(() => !one.people.awake().length);
    await until(() => !alive(first));
    assert.equal(one.told(id).left_well, true);
    // The page that was open all along goes on, with the token it had.
    const again = await ana.api('GET', '/api/state');
    assert.equal(again.status, 200);
    assert.equal(again.body.starts, before_ + 2);
    await shut(one);
  });

  test('one that is at work is not put to sleep, and one that is asked for something is not either', async () => {
    const one = await gateway({ times: { sleep: 250, look: 50 } });
    const ana = await one.visitor().signIn('ana');
    await ana.api('PUT', '/api/test/now', { busy: true });
    const [{ pid }] = one.people.awake();
    await pause(700);
    assert.equal(one.people.awake()[0]?.pid, pid);
    await ana.api('PUT', '/api/test/now', { busy: false });
    const slow = ana.api('POST', '/api/test/slow', { ms: 700 });
    assert.equal((await slow).body.pid, pid, 'nobody is put to sleep while an answer is on its way');
    await until(() => !one.people.awake().length);
    await shut(one);
  });

  test('its own clock wakes it, once, with nobody there', async () => {
    const one = await gateway({ times: { sleep: 200, clock: 150, look: 50 } });
    const ana = await one.visitor().signIn('ana');
    const id = one.idOf('ana@example.com');
    const at = new Date(Date.now() + 900).toISOString();
    await ana.api('PUT', '/api/test/now', { wake_at: at });
    await until(() => !one.people.awake().length);
    assert.equal(one.store.get(id).wake_at, at, 'kept in the account');
    assert.equal(one.told(id).due, 0);
    await until(() => one.told(id).due === 1);
    await until(() => !one.people.awake().length && one.store.get(id).wake_at === null);
    await pause(300);
    assert.equal(one.told(id).due, 1);
    await shut(one);
  });

  test('a server that starts again wakes whoever was due meanwhile', async () => {
    const data = mkdtempSync(join(scratch, 'd-'));
    const first = await gateway({ data });
    await first.visitor().signIn('ana');
    const id = first.idOf('ana@example.com');
    writeFileSync(join(data, 'people', id, 'told.json'), JSON.stringify({ ...first.told(id), wake_at: '2020-01-01T00:00:00.000Z' }));
    first.store.change(id, (account) => (account.wake_at = '2020-01-01T00:00:00.000Z'));
    await shut(first);
    const second = await gateway({ data, times: { look: 50 } });
    await until(() => second.told(id).due === 1);
    await shut(second);
  });

  test('a crash is of one person: the others notice nothing, and it starts again', async () => {
    // Long enough for a computer that is busy: what falls has to be noticed within it.
    const retry = 1000;
    const one = await gateway({ times: { retry } });
    const [ana, ben] = await Promise.all([one.visitor().signIn('ana'), one.visitor().signIn('ben')]);
    const bens = (await ben.api('GET', '/api/state')).body.pid;
    const slow = ben.api('POST', '/api/test/slow', { ms: 2600 });
    await pause(retry + 50);
    const crash = await ana.api('POST', '/api/test/crash');
    assert.equal(crash.status, 502);
    assert.match(crash.body.error, /in the middle of that/);
    // It had been running well, so it is back at once.
    assert.equal((await ana.api('GET', '/api/state')).status, 200);
    // One that falls again as soon as it is up is not started over and over: for a moment it says so.
    await ana.api('POST', '/api/test/crash');
    const soon = await ana.api('GET', '/api/state');
    assert.equal(soon.status, 503);
    assert.ok(Number(soon.headers.get('retry-after')) >= 1);
    assert.equal((await slow).body.pid, bens);
    await pause(retry + 50);
    assert.equal((await ana.api('GET', '/api/state')).status, 200);
    assert.equal((await ben.api('GET', '/api/state')).body.pid, bens);
    const id = one.idOf('ana@example.com');
    assert.match(one.lines.join('\n'), new RegExp(`the process of ${id} stopped by itself \\(code 3\\)`));
    await shut(one);
  });

  test('one that cannot start is said in words, to a page and to the page\'s own requests', async () => {
    const one = await gateway();
    const ana = await one.visitor().signIn('ana');
    const id = one.idOf('ana@example.com');
    await one.people.stop(id);
    mkdirSync(join(one.data, 'people', id, 'told.json.x'));
    rmSync(join(one.data, 'people', id, 'told.json'));
    mkdirSync(join(one.data, 'people', id, 'told.json'));
    const state = await ana.api('GET', '/api/state');
    assert.equal(state.status, 503);
    assert.match(state.body.error, /could not start/);
    const page = await ana.ask('GET', '/', { headers: { accept: 'text/html' } });
    assert.equal(page.status, 503);
    assert.match(await page.text(), /<h1>OpenAdStudio is not ready<\/h1>/);
    assert.ok(readFileSync(join(one.data, 'people', id, 'panel.log'), 'utf8').includes('EISDIR'), 'what it printed is in their own folder');
    assert.ok(!one.lines.join('\n').includes('EISDIR'));
    rmSync(join(one.data, 'people', id, 'told.json'), { recursive: true });
    await pause(350);
    assert.equal((await ana.api('GET', '/api/state')).status, 200);
    await shut(one);
  });

  test('with no room for one more, whoever has been still for longest sleeps', async () => {
    const one = await gateway({ env: { OPENADSTUDIO_AWAKE: '1' }, times: { retry: 50 } });
    const ana = await one.visitor().signIn('ana');
    await pause(120);
    const ben = await one.visitor().signIn('ben');
    assert.equal(one.people.awake().length, 1);
    await ben.api('PUT', '/api/test/now', { busy: true });
    await pause(120);
    const full = await ana.api('GET', '/api/state');
    assert.equal(full.status, 503);
    assert.match(full.body.error, /more people at once/);
    await ben.api('PUT', '/api/test/now', { busy: false });
    await pause(120);
    assert.equal((await ana.api('GET', '/api/state')).status, 200);
    await shut(one);
  });

  test('closing lets what is on its way end, takes nothing new, and everybody leaves', async () => {
    const one = await gateway();
    const ana = await one.visitor().signIn('ana');
    const id = one.idOf('ana@example.com');
    const slow = ana.api('POST', '/api/test/slow', { ms: 600 });
    await until(() => one.people.awake()[0].open > 0);
    const [{ pid }] = one.people.awake();
    const closed = shut(one);
    assert.equal((await slow).body.done, true);
    await closed;
    assert.equal(one.told(id).left_well, true);
    assert.equal(alive(pid), false);
    await assert.rejects(ana.api('GET', '/api/state'));
  });
});

// ---------------------------------------------------------------- coming in

describe('signing in', () => {
  let one;
  // All of these come from one place, and more often than anybody does.
  before(async () => (one = await gateway({ limits: { ...LIMITS, sign_in: { most: 60, seconds: 600 } } })));

  /** To Upload-Post and back as somebody, without coming in: the address it sends the browser to. */
  async function comeBack(guest, as, path = '/auth/upload-post?again=1', url = one.url) {
    const begin = await guest.ask('GET', path);
    assert.equal(new URL(new URL(begin.headers.get('location')).searchParams.get('redirect_uri')).origin, url);
    const consent = new URL(begin.headers.get('location'));
    consent.searchParams.set('as', as);
    const answer = await guest.ask('GET', consent.href);
    return answer.headers.get('location');
  }

  test('one client is asked for once at Upload-Post, and is kept', async () => {
    const guest = one.visitor();
    const [first, second] = [await guest.ask('GET', '/auth/upload-post'), await one.visitor().ask('GET', '/auth/upload-post')].map((answer) => new URL(answer.headers.get('location')).searchParams);
    assert.equal(first.get('client_id'), second.get('client_id'));
    assert.equal(first.get('redirect_uri'), `${one.url}/auth/upload-post/callback`);
    assert.equal(first.get('code_challenge_method'), 'S256');
    assert.notEqual(first.get('state'), second.get('state'));
    assert.equal(JSON.parse(readFileSync(join(one.data, 'server.json'), 'utf8')).upload_post.client_id, first.get('client_id'));
  });

  test('the same person is the same one, from every browser', async () => {
    const [phone, laptop] = await Promise.all([one.visitor().signIn('ana'), one.visitor().signIn('ana')]);
    const [a, b] = [await phone.api('GET', '/api/state'), await laptop.api('GET', '/api/state')];
    assert.equal(a.body.person, b.body.person);
    assert.equal(one.store.all().filter((account) => account.email === 'ana@example.com').length, 1);
    assert.notEqual(phone.token, laptop.token);
    // Going out of one leaves the other in.
    assert.equal((await phone.api('POST', '/auth/sign-out')).status, 200);
    assert.equal(phone.cookies.size, 0);
    assert.equal((await phone.api('GET', '/api/state')).status, 401);
    assert.equal((await laptop.api('GET', '/api/state')).status, 200);
  });

  test('nobody else can push out a sign-in that is halfway, nor can a restart: the browser carries it, sealed', async () => {
    const guest = one.visitor();
    const back = await comeBack(guest, 'ana');
    const carried = [...guest.cookies].filter(([name]) => name.startsWith('openadstudio-in-'));
    assert.equal(carried.length, 1);
    const state = new URL(back).searchParams.get('state');
    assert.ok(!Buffer.from(carried[0][1], 'base64url').includes(state) && carried[0][1].length < 3500);
    // Many more than any list of them would hold, from as many places as it takes.
    const many = await gateway({ data: one.data, env: { OPENADSTUDIO_BEHIND_PROXY: '1' }, times: { tidy: 3_600_000 } });
    const from = (place) => raw(many.port, { path: '/auth/upload-post', headers: { host: new URL(many.url).host, 'x-forwarded-for': `2001:db8:1:${place.toString(16)}::1` } });
    for (let place = 0; place < 2100; place += 100) assert.ok((await Promise.all(Array.from({ length: 100 }, (_, more) => from(place + more)))).every(({ status }) => status === 302));
    await shut(many);
    const home = await guest.ask('GET', back);
    assert.deepEqual([home.status, home.headers.get('location')], [302, '/']);
    assert.ok(guest.cookies.has('openadstudio') && guest.cookies.size === 1, 'and what it carried is gone');
  });

  test('three tabs can each finish, and a fourth takes the place of the first', async () => {
    const guest = one.visitor();
    const tabs = [];
    for (let tab = 0; tab < 4; tab += 1) tabs.push(await comeBack(guest, 'ana')), await pause(2);
    assert.equal(guest.cookies.size, 3);
    const first = await guest.ask('GET', tabs[0]);
    assert.equal(first.status, 400);
    assert.match(await first.text(), /You started in another browser/);
    for (const tab of tabs.slice(1)) assert.equal((await guest.ask('GET', tab)).status, 302);
    assert.equal(guest.cookies.size, 1);
  });

  test('a page of somebody else that asks for it as a picture begins nothing, and uses up nobody\'s sign-ins', async () => {
    const small = await gateway({ limits: { sign_in: { most: 1, seconds: 600 }, refused: { most: 3, seconds: 300 }, read: { most: 5, seconds: 60 }, change: { most: 2, seconds: 60 }, media: { most: 5, seconds: 60 } } });
    const ask = (headers) => raw(small.port, { path: '/auth/upload-post', headers: { host: new URL(small.url).host, ...headers } });
    for (const headers of [{ 'sec-fetch-dest': 'image', 'sec-fetch-mode': 'no-cors' }, { 'sec-fetch-dest': 'iframe', 'sec-fetch-mode': 'navigate' }, { 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors' }, { 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate', 'sec-purpose': 'prefetch;prerender' }]) assert.equal((await ask(headers)).status, 403);
    assert.equal((await ask({ 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'cross-site' })).status, 302, 'and whoever goes there does');
    assert.equal((await ask({})).status, 429, 'also with a browser that does not say it');
    await shut(small);
  });

  test('an address that comes back is good once, in the browser that began, and with its own code', async () => {
    const guest = one.visitor();
    const back = await comeBack(guest, 'ben');
    // Somebody else's browser is sent the address: the code is not used, and it is told what to do.
    const other = await one.visitor().ask('GET', back);
    assert.equal(other.status, 400);
    const text = await other.text();
    assert.match(text, /You started in another browser/);
    assert.match(text, /href="\/auth\/upload-post\?again=1"/);
    assert.equal(one.idOf('ben@example.com'), undefined);
    // It was used up there, so whoever began has to begin again.
    const used = await guest.ask('GET', back);
    assert.equal(used.status, 400);
    assert.match(await used.text(), /This sign-in is over/);
    assert.equal(one.idOf('ben@example.com'), undefined);
    const mine = await comeBack(guest, 'ben');
    assert.equal((await guest.ask('GET', mine)).status, 302);
    assert.ok(one.idOf('ben@example.com'));
    // Loaded again, it goes to the dashboard for whoever is in, and says it is over to anybody else.
    assert.equal((await guest.ask('GET', mine)).headers.get('location'), '/');
    const late = await one.visitor().ask('GET', mine);
    assert.equal(late.status, 400);
    assert.match(await late.text(), /This sign-in is over/);
    assert.equal((await one.visitor().ask('GET', '/auth/upload-post/callback?state=made-up&code=made-up')).status, 400);
  });

  test('saying no there comes back to the page, with a line about it', async () => {
    const guest = one.visitor();
    const answer = await guest.ask('GET', await comeBack(guest, 'nobody'));
    assert.equal(answer.status, 200);
    assert.match(await answer.text(), /You did not let OpenAdStudio use your Upload-Post account/);
    assert.equal(guest.cookies.size, 0);
  });

  test('Upload-Post not answering is said, and nothing is left behind', async () => {
    const count = one.store.all().length;
    world.fault({ service: 'upload-post', where: 'metadata', kind: 'down' });
    const down = await one.visitor().ask('GET', '/auth/upload-post');
    world.clear();
    assert.equal(down.status, 503);
    assert.match(await down.text(), /Upload-Post does not answer/);
    for (const where of ['token', 'get_account_info']) {
      const guest = one.visitor();
      const back = await comeBack(guest, 'ana');
      world.fault({ service: 'upload-post', where, kind: 'down' });
      const answer = await guest.ask('GET', back);
      world.clear();
      assert.equal(answer.status, 503, where);
      assert.match(await answer.text(), /You are not signed in yet/);
      assert.equal(guest.cookies.has('openadstudio'), false);
    }
    assert.equal(one.store.all().length, count);
  });

  test('where to go after is one of our own two places', async () => {
    for (const [next, to] of [['/oauth/authorize?client_id=x&state=a%26b', '/oauth/authorize?client_id=x&state=a%26b'], ['//evil.example/oauth/authorize?x', '/'], ['https://evil.example', '/'], ['/api/state', '/'], ['/oauth/authorize?x\\@evil', '/oauth/authorize?x\\@evil']]) {
      const guest = one.visitor();
      const answer = await guest.ask('GET', await comeBack(guest, 'ana', `/auth/upload-post?next=${encodeURIComponent(next)}`));
      assert.equal(answer.headers.get('location'), to, next);
    }
  });

  test('somebody who is not on the list is told, nothing of theirs is kept, and their sign-in is let go', async () => {
    const small = await gateway({ env: { OPENADSTUDIO_ALLOW: 'ANA@example.com' } });
    await small.visitor().signIn('ana');
    const guest = small.visitor();
    const revoked = world.calls({ what: 'revoke' }).length;
    const answer = await guest.go('/auth/upload-post', { as: 'ben' });
    assert.equal(answer.status, 403);
    assert.match(await answer.text(), /not open to everybody yet[\s\S]*ben@example\.com/);
    assert.equal(guest.cookies.size, 0);
    assert.equal(small.store.all().length, 1);
    assert.equal(world.calls({ what: 'revoke' }).length, revoked + 1);
    await shut(small);
  });

  test('an email that changed hands does not open what was of somebody else', async () => {
    world.person({ id: 'cleo', email: 'cleo@example.com' });
    const small = await gateway();
    const cleo = await small.visitor().signIn('cleo');
    const id = small.idOf('cleo@example.com');
    // Cleo changed hers at Upload-Post, and Dan has the old one now.
    await cleo.api('PUT', '/api/test/now', { who: 'cleo.new@example.com' });
    world.person({ id: 'cleo', email: 'cleo.new@example.com' });
    world.person({ id: 'dan', email: 'cleo@example.com' });
    const dan = await small.visitor().signIn('dan');
    assert.notEqual((await dan.api('GET', '/api/state')).body.person, id);
    assert.equal(small.store.get(id).email, 'cleo.new@example.com', 'her record follows her');
    assert.equal((await cleo.api('GET', '/api/state')).status, 401, 'and she signs in again');
    const back = await small.visitor().signIn('cleo');
    assert.equal((await back.api('GET', '/api/state')).body.person, id);
    await shut(small);
  });

  test('nobody comes into what is of another because the process of that one says it is theirs', async () => {
    world.person({ id: 'kim', email: 'kim@example.com' });
    const small = await gateway();
    const kim = await small.visitor().signIn('kim');
    const id = small.idOf('kim@example.com');
    await kim.api('PUT', '/api/test/now', { who: 'lea@example.com' });
    await small.visitor().signIn('kim');
    assert.equal(small.store.get(id).email, 'kim@example.com');
    world.person({ id: 'lea', email: 'lea@example.com' });
    // Not in another browser, nor in the one where the other was.
    for (const browser of [small.visitor(), kim]) {
      const lea = await browser.signIn('lea');
      const { person, email } = (await lea.api('GET', '/api/state')).body;
      assert.notEqual(person, id);
      assert.equal(email, 'lea@example.com');
    }
    await shut(small);
  });

  test('somebody who changed their email and signs in again from the same browser is the same person', async () => {
    world.person({ id: 'eva', email: 'eva@example.com' });
    const small = await gateway();
    const eva = await small.visitor().signIn('eva');
    const id = small.idOf('eva@example.com');
    world.person({ id: 'eva', email: 'eva.new@example.com' });
    await eva.api('PUT', '/api/test/now', { who: 'eva.new@example.com' });
    await eva.signIn('eva');
    assert.equal((await eva.api('GET', '/api/state')).body.person, id);
    assert.equal(small.store.get(id).email, 'eva.new@example.com');
    assert.equal(small.store.all().length, 1);
    await shut(small);
  });

  test('when nobody can say whether they are the one of this browser, they wait: they would come in to nothing of theirs', async () => {
    world.person({ id: 'fay', email: 'fay@example.com' });
    const small = await gateway();
    const fay = await small.visitor().signIn('fay');
    const id = small.idOf('fay@example.com');
    world.person({ id: 'fay', email: 'fay.new@example.com' });
    await fay.api('PUT', '/api/test/now', { who: 'fay.new@example.com', down: true });
    const answer = await fay.go('/auth/upload-post?again=1', { as: 'fay' });
    assert.equal(answer.status, 503);
    assert.match(await answer.text(), /You are not signed in yet/);
    assert.equal(small.store.all().length, 1, 'nobody new was made');
    await fay.api('PUT', '/api/test/now', { down: false });
    await fay.signIn('fay');
    assert.equal((await fay.api('GET', '/api/state')).body.person, id);
    assert.equal(small.store.get(id).email, 'fay.new@example.com');
    await shut(small);
  });

  test('their record follows them as soon as their own process hears of another email, and takes nobody else\'s', async () => {
    world.person({ id: 'gus', email: 'gus@example.com' });
    const small = await gateway({ env: { OPENADSTUDIO_ALLOW: 'gus@example.com, gus.new@example.com, ben@example.com, no@example.com' } });
    const [gus] = [await small.visitor().signIn('gus'), await small.visitor().signIn('ben')];
    const id = small.idOf('gus@example.com');
    // As it does once at each start: what the process says of itself, and what Upload-Post says.
    const says = async (said, email = said, browser = gus) => {
      world.person({ id: 'gus', email });
      await small.people.stop(id);
      await browser.api('PUT', '/api/test/now', { email_now: said });
      await pause(150);
    };
    await says('gus.new@example.com', 'gus@example.com');
    assert.equal(small.store.get(id).email, 'gus@example.com', 'a process is not believed by its word: only Upload-Post says it');
    await gus.api('PUT', '/api/test/now', { who: 'gus.new@example.com' });
    await says('Gus.New@example.com');
    await until(() => small.store.get(id).email === 'gus.new@example.com');
    world.person({ id: 'gus', email: 'gus.new@example.com' });
    // From any browser now, with nothing asked.
    const other = await small.visitor().signIn('gus');
    assert.equal((await other.api('GET', '/api/state')).body.person, id);
    await says('ben@example.com', 'ben@example.com', other);
    await says('nobody.on.the.list@example.com', 'nobody.on.the.list@example.com', other);
    assert.equal(small.store.get(id).email, 'gus.new@example.com');
    await shut(small);
  });

  test('somebody who comes in and has nothing here goes straight on, and gets back what they had under another email when they ask', async () => {
    world.person({ id: 'hal', email: 'hal@example.com' });
    world.person({ id: 'ivy', email: 'ivy@example.com' });
    const small = await gateway({ times: { email: 300 } });
    const [hal] = [await small.visitor().signIn('hal'), await small.visitor().signIn('ivy')];
    const [id, ivys] = [small.idOf('hal@example.com'), small.idOf('ivy@example.com')];
    // The usual way there: out, another email at Upload-Post, and in again.
    await hal.api('POST', '/auth/sign-out');
    world.person({ id: 'hal', email: 'hal.new@example.com' });
    small.store.change(id, (account) => account.agents.push({ id: 'a'.repeat(12), client: 'codex', name: 'Codex', access: 'x', access_ends: '2999-01-01', refresh: 'x', refresh_ends: '2999-01-01', before: null, since: '2026-12-01', last_at: '2026-12-01' }));
    writeFileSync(join(small.data, 'people', id, 'told.json'), JSON.stringify({ ...small.told(id), who: 'hal.new@example.com' }));
    const next = '/oauth/authorize?client_id=x';
    const back = await hal.ask('GET', await comeBack(hal, 'hal', `/auth/upload-post?next=${encodeURIComponent(next)}`, small.url));
    assert.equal(back.headers.get('location'), next, 'nothing is asked of whoever is new');
    const fresh = small.idOf('hal.new@example.com');
    await until(() => small.told(fresh).grants === 1);
    writeFileSync(join(small.data, 'people', fresh, 'told.json'), JSON.stringify({ ...small.told(fresh), empty: true }));
    const page = await hal.ask('GET', `/auth/new?next=${encodeURIComponent(next)}`);
    const text = await page.text();
    assert.equal(page.status, 200);
    assert.match(text, /hal\.new@example\.com/);
    assert.match(text, /href="\/oauth\/authorize\?client_id=x">Go back/);
    assert.equal(page.headers.get('referrer-policy'), 'same-origin', 'or its form would say it comes from nowhere');
    const token = /name="token" value="([^"]+)"/.exec(text)[1];
    const send = async (before, more = {}) => {
      const answer = await hal.ask('POST', '/auth/new', { body: String(new URLSearchParams({ before, token, ...more })), headers: { 'content-type': 'application/x-www-form-urlencoded' } });
      return { status: answer.status, to: answer.headers.get('location'), note: /door-note"[^>]*>([^<]*)/.exec(await answer.text())?.[1] ?? null };
    };
    // Nobody's, and somebody else's: the same words, and nothing moves.
    const [none, hers] = [await send('nobody@example.com'), await send('ivy@example.com')];
    assert.deepEqual([none.status, hers.status], [404, 404]);
    assert.match(none.note, /Nothing of yours was found under that email/);
    assert.equal(hers.note, none.note);
    assert.equal((await send('hal@example.com', { token: 'x'.repeat(token.length) })).status, 403);
    assert.equal((await hal.ask('POST', '/auth/new', { body: 'x', headers: { origin: 'https://evil.example' } })).status, 403);
    // Something of theirs is under the new one: nothing is thrown away by itself.
    await hal.open();
    await hal.api('PUT', '/api/test/now', { empty: false });
    const kept = await send('hal@example.com');
    assert.equal(kept.status, 409);
    assert.match(kept.note, /something under hal\.new@example\.com already/);
    assert.equal(small.store.all().length, 3);
    await hal.api('PUT', '/api/test/now', { empty: true });

    const got = await send(' Hal@example.com ');
    assert.deepEqual([got.status, got.to], [302, '/']);
    await hal.open();
    assert.equal((await hal.api('GET', '/api/state')).body.person, id, 'what they had');
    assert.deepEqual([small.store.get(id).email, small.store.get(id).agents.length], ['hal.new@example.com', 0]);
    assert.equal(small.store.get(fresh), null);
    assert.equal(existsSync(join(small.data, 'people', fresh)), false);
    assert.equal(small.store.get(ivys).email, 'ivy@example.com');
    await shut(small);
  });

  test('two emails of one person are one again in the browser where they still are the other', async () => {
    world.person({ id: 'joe', email: 'joe@example.com' });
    const small = await gateway();
    const joe = await small.visitor().signIn('joe');
    const id = small.idOf('joe@example.com');
    world.person({ id: 'joe', email: 'joe.new@example.com' });
    await joe.api('PUT', '/api/test/now', { who: 'joe.new@example.com' });
    const phone = await small.visitor().signIn('joe');
    assert.notEqual((await phone.api('GET', '/api/state')).body.person, id);
    await phone.api('PUT', '/api/test/now', { empty: true });
    await joe.signIn('joe');
    assert.equal((await joe.api('GET', '/api/state')).body.person, id);
    assert.deepEqual(small.store.all().map(({ email }) => email), ['joe.new@example.com']);
    await shut(small);
  });

  test('when nobody can say whose the one on file is, nobody comes in as them', async () => {
    const small = await gateway();
    const ana = await small.visitor().signIn('ana');
    await ana.api('PUT', '/api/test/now', { down: true });
    const guest = small.visitor();
    const answer = await guest.go('/auth/upload-post', { as: 'ana' });
    assert.equal(answer.status, 503);
    assert.equal(guest.cookies.has('openadstudio'), false);
    // One whose sign-in does not work any more is theirs all the same.
    await ana.api('PUT', '/api/test/now', { down: false, who: null });
    await guest.signIn('ana');
    assert.equal((await guest.api('GET', '/api/state')).body.person, small.idOf('ana@example.com'));
    await shut(small);
  });

  test('too many sign-ins from one place wait', async () => {
    const small = await gateway({ limits: { sign_in: { most: 3, seconds: 600 }, refused: { most: 3, seconds: 300 }, read: { most: 5, seconds: 60 }, change: { most: 2, seconds: 60 }, media: { most: 5, seconds: 60 } } });
    const guest = small.visitor();
    for (let i = 0; i < 3; i += 1) assert.equal((await guest.ask('GET', '/auth/upload-post')).status, 302);
    const over = await guest.ask('GET', '/auth/upload-post');
    assert.equal(over.status, 429);
    assert.ok(Number(over.headers.get('retry-after')) > 500);
    await shut(small);
  });
});

// ---------------------------------------------------------------- the rest of the doors

describe('limits, agents, the helper and the files', () => {
  test('a person\'s reads and changes are counted apart, and 429 says how long to wait', async () => {
    const one = await gateway({ limits: { sign_in: { most: 20, seconds: 600 }, refused: { most: 3, seconds: 300 }, read: { most: 6, seconds: 60 }, change: { most: 2, seconds: 60 }, media: { most: 3, seconds: 60 } } });
    const [ana, ben] = [await one.visitor().signIn('ana'), await one.visitor().signIn('ben')];
    const many = async (who, times, ask) => (await Promise.all(Array.from({ length: times }, ask))).map(({ status }) => status);
    assert.deepEqual(await many(ana, 2, () => ana.api('POST', '/api/test/echo', {})), [200, 200]);
    const over = await ana.api('POST', '/api/test/echo', {});
    assert.equal(over.status, 429);
    assert.ok(Number(over.headers.get('retry-after')) >= 1);
    assert.equal((await ana.api('GET', '/api/state')).status, 200, 'reading is another count');
    assert.equal((await ben.api('POST', '/api/test/echo', {})).status, 200, 'and so is somebody else');
    assert.ok((await many(ana, 8, () => ana.api('GET', '/api/state'))).includes(429));
    assert.deepEqual((await many(ana, 4, () => ana.get('/creative/film.mp4'))).sort(), [200, 200, 200, 429]);
    // An agent is counted with whoever it works for, and hears it in words.
    const { status, body } = await one.people.callPerson(one.idOf('ana@example.com'), 'POST', '/api/test/echo', {});
    assert.equal(status, 429);
    assert.match(body.error, /too many requests/i);
    // Whoever makes up the rest of a ticket of his spends none of his own requests.
    const id = one.idOf('ben@example.com');
    const tried = await many(ben, 9, () => raw(one.port, { path: '/helper/job', headers: { host: new URL(one.url).host, 'x-openads-ticket': `${id}-0123456789abcdefghjk` } }));
    assert.ok(tried.includes(429));
    assert.equal((await ben.api('GET', '/api/state')).status, 200);
    await shut(one);
  });

  test('an agent that asks over and over holds itself back, and never whoever is at the page', async () => {
    const one = await gateway({ limits: { sign_in: { most: 20, seconds: 600 }, refused: { most: 3, seconds: 300 }, read: { most: 4, seconds: 60 }, change: { most: 3, seconds: 60 }, media: { most: 3, seconds: 60 } } });
    const ana = await one.visitor().signIn('ana');
    const id = one.idOf('ana@example.com');
    const asks = async (method, path) => {
      const said = [];
      for (let more = 0; more < 6; more += 1) said.push((await one.people.callPerson(id, method, path, method === 'GET' ? null : {}, { headers: { 'x-openads-by': 'agent' } })).status);
      return said;
    };
    assert.deepEqual(await asks('POST', '/api/test/echo'), [200, 200, 200, 429, 429, 429]);
    assert.deepEqual(await asks('GET', '/api/state'), [200, 200, 200, 200, 429, 429]);
    // Turning an ad off, looking at how it stands and going out are the page's, and it has asked for nothing yet.
    assert.equal((await ana.api('POST', '/api/test/echo', {})).status, 200);
    assert.equal((await ana.api('GET', '/api/state')).status, 200);
    assert.equal((await ana.api('POST', '/auth/sign-out')).status, 200);
    await shut(one);
  });

  test('whoever makes up tickets of somebody holds back themselves, and not that person\'s helper', async () => {
    const one = await gateway({ env: { OPENADSTUDIO_BEHIND_PROXY: '1' }, limits: { sign_in: { most: 20, seconds: 600 }, refused: { most: 4, seconds: 300 }, read: { most: 6, seconds: 60 }, change: { most: 6, seconds: 60 }, media: { most: 60, seconds: 60 } } });
    const ana = await one.visitor().signIn('ana');
    const id = one.idOf('ana@example.com');
    const [hers, next] = [`${id}-0123456789abcdefghjk`, `${id}-0123456789abcdefghjm`];
    await ana.api('PUT', '/api/test/now', { tickets: [hers, next] });
    const ask = async (from, ticket, { method = 'GET', path = '/helper/job' } = {}) => (await raw(one.port, { method, path, headers: { host: new URL(one.url).host, 'x-forwarded-for': from, 'x-openads-ticket': ticket } })).status;
    assert.equal(await ask('203.0.113.1', hers), 404, 'the process took it for what it is');
    const made = (n) => `${id}-${String(n).padStart(20, '0')}`;
    const said = [];
    for (let n = 0; n < 30; n += 1) said.push(await ask('198.51.100.7', made(n)));
    assert.deepEqual([said.filter((status) => status === 410).length, said.filter((status) => status === 429).length], [4, 26]);
    assert.equal(await ask('203.0.113.1', hers), 404, 'hers goes on');
    assert.equal(await ask('198.51.100.7', hers), 404, 'also from that same place');
    assert.equal(await ask('203.0.113.1', next), 404, 'and so does her next one');
    assert.equal(await ask('198.51.100.7', `${one.idOf('ana@example.com').replace(/^./, 'f')}-${'0'.repeat(20)}`), 429);
    // One that asks and goes away before the answer has said nothing of its ticket.
    await new Promise((resolve) => {
      const request = http.request({ host: '127.0.0.1', port: one.port, path: '/helper/job', agent: false, headers: { host: new URL(one.url).host, 'x-forwarded-for': '198.51.100.8', 'x-openads-ticket': made(99) } });
      request.on('error', () => {}).on('close', resolve).end();
      request.on('socket', (socket) => socket.once('connect', () => setTimeout(() => request.destroy(), 1)));
    });
    await pause(50);
    const after = [];
    for (let n = 0; n < 6; n += 1) after.push(await ask('198.51.100.8', made(99)));
    assert.ok(!after.includes(404) && after.includes(429), String(after));
    // One ticket has its own count, and it is not her page's.
    const many = [];
    for (let n = 0; n < 8; n += 1) many.push(await ask('203.0.113.1', next));
    assert.ok(many.includes(429));
    assert.equal(await ask('203.0.113.1', hers), 404);
    assert.equal((await ana.api('GET', '/api/state')).status, 200);
    await shut(one);
  });

  test('the door of the agents is there, and tokens that are nobody\'s are held back without holding the good ones', async () => {
    const one = await gateway({ limits: { sign_in: { most: 20, seconds: 600 }, refused: { most: 3, seconds: 300 }, read: { most: 60, seconds: 60 }, change: { most: 60, seconds: 60 }, media: { most: 60, seconds: 60 } } });
    const guest = one.visitor();
    const resource = await guest.api('GET', '/.well-known/oauth-protected-resource/mcp');
    assert.equal(resource.body.resource, `${one.url}/mcp`);
    const ask = (token) => raw(one.port, { method: 'POST', path: '/mcp', headers: { host: `127.0.0.1:${one.port}`, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' });
    assert.equal((await ask(null)).status, 401);
    await one.visitor().signIn('ana');
    const id = one.idOf('ana@example.com');
    const good = `oa_${'g'.repeat(43)}`;
    const at = (ms) => new Date(Date.now() + ms).toISOString();
    one.store.change(id, (account) => account.agents.push({ id: 'a'.repeat(12), client: 'codex', name: 'Codex', access: one.keys.hash('agent', good), access_ends: at(3_600_000), refresh: 'x', refresh_ends: at(3_600_000), before: null, before_ends: null, since: at(0), last_at: at(0) }));
    await until(() => one.told(id).agents.length === 1);
    assert.deepEqual(Object.keys(one.told(id).agents[0]).sort(), ['id', 'last', 'name', 'since'], 'the process hears who they are, and not what lets them in');
    for (let i = 0; i < 3; i += 1) assert.equal((await ask(`oa_${'b'.repeat(43)}`)).status, 401);
    const held = await ask(`oa_${'b'.repeat(43)}`);
    assert.equal(held.status, 429);
    assert.ok(Number(held.headers['retry-after']) > 1);
    assert.equal((await ask(good)).status, 200);
    // What an agent does goes to that person's process as an agent, and only this server can say so.
    await one.people.callPerson(id, 'GET', '/api/state', null, { headers: { 'x-openads-by': 'agent', 'x-openads-agent': 'Codex' } });
    assert.equal(one.told(id).seen.at(-1).headers['x-openads-by'], 'agent');
    await shut(one);
  });

  test('a helper comes in by its ticket, to the person the ticket says, and no further', async () => {
    const one = await gateway({ limits: { sign_in: { most: 20, seconds: 600 }, refused: { most: 3, seconds: 300 }, read: { most: 60, seconds: 60 }, change: { most: 60, seconds: 60 }, media: { most: 60, seconds: 60 } } });
    await one.visitor().signIn('ana');
    const id = one.idOf('ana@example.com');
    const ask = (ticket, path = '/helper/job', headers = {}) => raw(one.port, { path, headers: { host: `127.0.0.1:${one.port}`, ...(ticket ? { 'x-openads-ticket': ticket } : {}), ...headers } });
    const ticket = `${id}-0123456789abcdefghjk`;
    await ask(ticket, '/helper/job', { 'x-openads-helper': '0.3.0; macOS', cookie: 'openadstudio=x', 'x-openads-private': 'x' });
    const { url, headers } = one.told(id).seen.at(-1);
    assert.equal(url, '/helper/job');
    assert.equal(headers['x-openads-ticket'], ticket);
    assert.equal(headers['x-openads-helper'], '0.3.0; macOS');
    for (const name of ['cookie', 'x-openads-private']) assert.equal(headers[name], undefined);
    assert.equal((await ask(ticket, '/helper/../api/private/who')).status, 404);
    assert.equal((await ask(ticket, '/api/state')).status, 401, 'a ticket opens the helper\'s routes alone');
    const made = `${'0'.repeat(12)}-0123456789abcdefghjk`;
    for (const bad of [null, 'x', made, made, made]) {
      const answer = await ask(bad);
      assert.equal(answer.status, 410);
      assert.match(JSON.parse(answer.text).error, /ticket is over/);
    }
    assert.equal((await ask(made)).status, 429);
    assert.equal((await ask(null)).status, 410, 'with no ticket nothing was tried, so nothing is counted');
    assert.equal((await ask(ticket)).status, 404, 'a good one is not held back for the others');
    await shut(one);
  });

  test('files on the disk are given and taken by a signed address, and nobody is woken for it', async () => {
    const one = await gateway();
    await one.visitor().signIn('ana');
    await one.visitor().signIn('ben');
    const [id, other] = [one.idOf('ana@example.com'), one.idOf('ben@example.com')];
    await one.people.stop(id);
    const folder = one.people.folderOf(id);
    mkdirSync(join(folder, 'workspaces/default/creative/out'), { recursive: true });
    writeFileSync(join(folder, 'workspaces/default/creative/out/dinner.mp4'), 'a video of ana');
    const sign = (payload, key = one.keys.files(id)) => `/files/${signFile({ p: id, m: 'GET', e: Date.now() + 60_000, t: 'video/mp4', f: 'workspaces/default/creative/out/dinner.mp4', ...payload }, key)}`;
    const ask = (path, options = {}) => raw(one.port, { path, ...options, headers: { host: `127.0.0.1:${one.port}`, ...options.headers } });
    const whole = await ask(sign({}));
    assert.equal(whole.text, 'a video of ana');
    assert.equal(whole.headers['content-type'], 'video/mp4');
    const part = await ask(sign({}), { headers: { range: 'bytes=2-6' } });
    assert.deepEqual([part.status, part.text], [206, 'video']);
    // Signed by another, over, changed, or for something that is not theirs.
    assert.equal((await ask(sign({}, one.keys.files(other)))).status, 403);
    assert.equal((await ask(sign({ p: other }))).status, 403);
    assert.equal((await ask(sign({ e: Date.now() - 1 }))).status, 403);
    assert.equal((await ask(`${sign({})}x`)).status, 403);
    assert.equal((await ask(sign({ f: '../../server.key' }))).status, 403);
    assert.equal((await ask(sign({}), { method: 'PUT', body: 'x' })).status, 403);

    const film = 'what the helper cut';
    const announced = { m: 'PUT', f: 'uploads/run-1/abc', b: film.length, h: createHash('sha256').update(film).digest('hex') };
    const headers = { 'content-type': 'video/mp4', 'content-length': String(film.length) };
    assert.equal((await ask(sign(announced), { method: 'PUT', body: film, headers })).status, 403, 'only what was announced');
    mkdirSync(join(folder, 'uploads/run-1'), { recursive: true });
    writeFileSync(join(folder, 'uploads/run-1/abc.json'), '{}');
    assert.equal((await ask(sign(announced), { method: 'PUT', body: `${film.slice(0, -1)}X`, headers })).status, 400);
    assert.equal((await ask(sign(announced), { method: 'PUT', body: film, headers })).status, 200);
    assert.equal(readFileSync(join(folder, 'uploads/run-1/abc'), 'utf8'), film);
    assert.deepEqual(one.people.awake().map((person) => person.id), [other], 'she went on sleeping');
    // Somebody who may not come in any more has no files to give either.
    one.store.change(id, (account) => (account.blocked = true));
    assert.equal((await ask(sign({}))).status, 403);
    await shut(one);
  });

  test('whoever stops reading a file halfway is cut, and nobody has to be woken for it', async () => {
    const one = await gateway({ times: { half: 200 } });
    await one.visitor().signIn('ana');
    const id = one.idOf('ana@example.com');
    const folder = one.people.folderOf(id);
    mkdirSync(join(folder, 'workspaces/default/creative/out'), { recursive: true });
    writeFileSync(join(folder, 'workspaces/default/creative/out/dinner.mp4'), Buffer.alloc(24 * 1024 * 1024));
    const path = `/files/${signFile({ p: id, m: 'GET', e: Date.now() + 60_000, t: 'video/mp4', f: 'workspaces/default/creative/out/dinner.mp4' }, one.keys.files(id))}`;
    // It asks for the video and never reads a byte of it.
    const reader = http.get({ host: '127.0.0.1', port: one.port, path, agent: false });
    reader.on('error', () => {});
    reader.on('response', (answer) => answer.on('error', () => {}));
    await until(() => one.lines.some((line) => / GET \/files\/… 200 cut /.test(line)));
    reader.destroy();
    // Whoever reads it slowly, but reads it, has it whole.
    const slow = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: one.port, path, agent: false }, async (answer) => {
        let bytes = 0;
        for await (const chunk of answer) {
          if (bytes % (4 * 1024 * 1024) < chunk.length) await pause(60);
          bytes += chunk.length;
        }
        resolve(bytes);
      }).on('error', reject);
    });
    assert.equal(slow, 24 * 1024 * 1024);
    await shut(one);
  });

  test('somebody who takes their data away leaves nothing, and may come back as somebody new', async () => {
    const one = await gateway();
    const [ana, ben] = [await one.visitor().signIn('ana'), await one.visitor().signIn('ben')];
    const id = one.idOf('ana@example.com');
    const [{ pid }] = one.people.awake().filter((person) => person.id === id);
    assert.equal((await ana.api('DELETE', '/auth/account', null, { 'x-openads-token': ben.token })).status, 403);
    const gone = await ana.api('DELETE', '/auth/account');
    assert.deepEqual([gone.status, gone.body], [200, { ok: true }]);
    assert.equal(ana.cookies.size, 0);
    assert.equal(alive(pid), false);
    assert.equal(existsSync(one.people.folderOf(id)), false);
    assert.equal(existsSync(join(one.data, 'accounts', `${id}.json`)), false);
    assert.equal((await ben.api('GET', '/api/state')).status, 200);
    await ana.signIn('ana');
    const now = (await ana.api('GET', '/api/state')).body;
    assert.notEqual(now.person, id);
    assert.equal(now.starts, 1);
    await shut(one);
  });

  test('what was on its way when somebody was deleted starts nothing for nobody', async () => {
    const one = await gateway();
    const ana = await one.visitor().signIn('ana');
    const id = one.idOf('ana@example.com');
    const body = JSON.stringify({ text: 'half of it, and then the rest' });
    const late = http.request({ host: '127.0.0.1', port: one.port, method: 'POST', path: '/api/test/echo', agent: false, headers: { host: new URL(one.url).host, cookie: cookieHeader(ana), 'x-openads-token': ana.token, 'content-type': 'application/json', 'content-length': body.length } });
    const answered = new Promise((resolve, reject) => late.on('response', (answer) => (answer.resume(), resolve(answer.statusCode))).on('error', reject));
    late.write(body.slice(0, 8));
    await pause(80);
    assert.equal((await ana.api('DELETE', '/auth/account')).status, 200);
    late.end(body.slice(8));
    assert.equal(await answered, 401);
    assert.equal((await one.people.callPerson(id, 'GET', '/api/state')).status, 403);
    await assert.rejects(one.people.send(id, { method: 'GET', path: '/api/state' }), /not open for this account/);
    assert.equal(existsSync(one.people.folderOf(id)), false, 'and her folder does not come back');
    assert.deepEqual(one.people.awake(), []);
    await shut(one);
  });

  test('a server that is closed waits for whoever is being deleted, and one that is cut goes on with it when it starts again', async () => {
    Object.assign(process.env, world.r2);
    try {
      const data = mkdtempSync(join(scratch, 'd-'));
      const put = (id) => storage().put(`people/${id}/a.mp4/${'a'.repeat(12)}`, Buffer.from('hers'), { type: 'video/mp4' });
      const one = await gateway({ data, env: world.r2 });
      const ana = await one.visitor().signIn('ana');
      const id = one.idOf('ana@example.com');
      await put(id);
      world.fault({ service: 'bucket', where: 'delete', kind: 'slow', ms: 500 });
      const said = ana.api('DELETE', '/auth/account');
      await until(() => one.store.get(id).deleting);
      assert.equal((await ana.api('GET', '/api/state')).status, 401, 'nobody is let in meanwhile');
      await shut(one);
      assert.equal((await said).status, 200, 'and she hears that it is done');
      world.clear();
      assert.deepEqual([one.store.all().length, readdirSync(join(data, 'people')), world.state().bucket.length], [0, [], 0]);

      // Cut by force: the record says so, and everything else is still there.
      const two = await gateway({ data, env: world.r2 });
      await two.visitor().signIn('ana');
      await two.visitor().signIn('ben');
      const [again, his] = [two.idOf('ana@example.com'), two.idOf('ben@example.com')];
      await put(again);
      await shut(two);
      const file = join(data, 'accounts', `${again}.json`);
      writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), deleting: new Date().toISOString() }));
      // The bucket does not answer when it starts: it is tried again by itself.
      world.fault({ service: 'bucket', kind: 'refuse', status: 403, code: 'AccessDenied' });
      const three = await gateway({ data, env: world.r2, times: { tidy: 150 } });
      await until(() => three.lines.some((line) => line.includes(`what is kept of ${again} could not be deleted yet`)));
      assert.ok(three.store.get(again).deleting);
      const guest = three.visitor();
      const wait = await guest.go('/auth/upload-post', { as: 'ana' });
      assert.equal(wait.status, 503);
      assert.match(await wait.text(), /still being deleted/);
      world.clear();
      await until(() => !three.store.get(again));
      assert.deepEqual([readdirSync(join(data, 'people')), world.state().bucket.length], [[his], 0]);
      await guest.signIn('ana');
      assert.notEqual(three.idOf('ana@example.com'), again, 'and she may come back as somebody new');
      await shut(three);
    } finally {
      world.clear();
      for (const name of Object.keys(world.r2)) delete process.env[name];
    }
  });

  test('what comes to the bucket for somebody after they were deleted goes too, also when the server started again meanwhile', async () => {
    Object.assign(process.env, world.r2);
    try {
      const data = mkdtempSync(join(scratch, 'd-'));
      const late = (id) => storage().put(`people/${id}/uploads/run-1/${'0'.repeat(18)}/${'a'.repeat(12)}`, Buffer.from('hers'), { type: 'video/mp4' });
      const one = await gateway({ data, env: world.r2, times: { tidy: 150, gone: 1500 } });
      const [ana] = [await one.visitor().signIn('ana'), await one.visitor().signIn('ben')];
      const [id, his] = [one.idOf('ana@example.com'), one.idOf('ben@example.com')];
      await storage().put(`people/${his}/a.mp4/${'a'.repeat(12)}`, Buffer.from('his'), { type: 'video/mp4' });
      assert.equal((await ana.api('DELETE', '/auth/account')).status, 200);
      const left = () => world.state().bucket.map(({ key }) => key.split('/')[1]);
      assert.deepEqual(left(), [his]);
      await late(id);
      await until(() => left().length === 1);
      assert.equal(readFileSync(join(data, 'gone', `${id}.json`), 'utf8').includes('@'), false, 'who it was is not kept');
      await shut(one);
      await late(id);
      const two = await gateway({ data, env: world.r2, times: { tidy: 150 } });
      await until(() => left().length === 1);
      assert.deepEqual(left(), [his]);
      await until(() => !readdirSync(join(data, 'gone')).length);
      await shut(two);
      const three = await gateway({ data, env: world.r2, times: { tidy: 150 } });
      await pause(200);
      assert.deepEqual(left(), [his]);
      await shut(three);
    } finally {
      await storage().list('people/').then((all) => Promise.all(all.map(({ key }) => storage().remove(key))));
      for (const name of Object.keys(world.r2)) delete process.env[name];
    }
  });

  test('somebody whose deletion was cut and signs in finds it done, and one whose folder does not go is told', async () => {
    const one = await gateway();
    const ana = await one.visitor().signIn('ana');
    const id = one.idOf('ana@example.com');
    one.store.change(id, (account) => (account.deleting = new Date().toISOString()));
    assert.equal((await ana.api('GET', '/api/state')).status, 401);
    await ana.signIn('ana');
    const now = one.idOf('ana@example.com');
    assert.notEqual(now, id);
    assert.equal(existsSync(one.people.folderOf(id)), false);
    // A folder that cannot be deleted: she is told, and is let in to ask for it again.
    const place = one.people.folderOf(now);
    mkdirSync(join(place, 'shut/inside'), { recursive: true });
    chmodSync(join(place, 'shut'), 0o500);
    const said = await ana.api('DELETE', '/auth/account');
    chmodSync(join(place, 'shut'), 0o700);
    if (process.getuid?.() !== 0) {
      assert.equal(said.status, 503);
      assert.match(said.body.error, /your account is still here until it is/);
      assert.equal((await ana.api('GET', '/api/state')).status, 200);
      assert.equal((await ana.api('DELETE', '/auth/account')).status, 200);
    }
    assert.equal(existsSync(place), false);
    await shut(one);
  });

  test('with a bucket that takes its time nobody waits for ever: they are told so, and it goes on by itself', async () => {
    Object.assign(process.env, world.r2);
    try {
      const one = await gateway({ env: world.r2, times: { forget: 200 } });
      const ana = await one.visitor().signIn('ana');
      const id = one.idOf('ana@example.com');
      await storage().put(`people/${id}/a.mp4/${'a'.repeat(12)}`, Buffer.from('hers'), { type: 'video/mp4' });
      world.fault({ service: 'bucket', where: 'delete', kind: 'slow', ms: 700 });
      const said = await ana.api('DELETE', '/auth/account');
      assert.equal(said.status, 503);
      assert.match(said.body.error, /Try again in a few minutes/);
      assert.equal((await ana.api('GET', '/api/state')).status, 200, 'they are still here');
      await until(() => world.state().bucket.length === 0);
      world.clear();
      assert.equal((await ana.api('DELETE', '/auth/account')).status, 200);
      assert.equal(one.idOf('ana@example.com'), undefined);
      await shut(one);
    } finally {
      world.clear();
      for (const name of Object.keys(world.r2)) delete process.env[name];
    }
  });

  test('another secret is refused: nothing that was kept would open with it', async () => {
    const one = await gateway();
    await shut(one);
    await assert.rejects(gateway({ data: one.data, env: { OPENADSTUDIO_SECRET: Buffer.alloc(32, 1).toString('hex') } }), /not the secret/);
  });
});
