// Who is in, and until when (server/cloud/signin.mjs): that somebody can put out every browser and agent of theirs, and that
// an email that goes to other hands takes nobody of before along, nor gives what was theirs alone. The server is the real
// one over the stand-ins; the process of each person is the real one where what it keeps matters, and scripts/fake-person.mjs elsewhere.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scratch = mkdtempSync(join(tmpdir(), 'oas-'));
process.env.OPENADSTUDIO_HOME = join(scratch, 'home');
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_STORAGE']) delete process.env[name];
const realFetch = globalThis.fetch;
globalThis.fetch = (to, options) => {
  if (!['127.0.0.1', 'localhost'].includes(new URL(to).hostname)) throw new Error(`Went out: ${to}`);
  return realFetch(to, options);
};
const { startServices, visitor } = await import('../scripts/fake-services.mjs');
const world = await startServices({ film: join(scratch, 'none.mp4') });
Object.assign(process.env, world.env);
const { createGateway, readSettings } = await import('../server/cloud/gateway.mjs');
const PERSON = fileURLToPath(new URL('../scripts/fake-person.mjs', import.meta.url));
const DAY = 24 * 3600_000;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, ms = 5000) {
  for (const end = Date.now() + ms; ; await pause(20)) {
    const got = await what();
    if (got) return got;
    if (Date.now() > end) throw new Error(`Never happened: ${what}`);
  }
}

const open = new Set();
async function gateway({ real = false, data = mkdtempSync(join(scratch, 'd-')), port: at = 0, env = {}, times = {} } = {}) {
  const place = http.createServer().listen(at, '127.0.0.1');
  await new Promise((resolve) => place.once('listening', resolve));
  const { port } = place.address();
  await new Promise((resolve) => place.close(resolve));
  const url = `http://127.0.0.1:${port}`;
  const lines = [];
  const made = createGateway(readSettings({ ...world.env, OPENADSTUDIO_URL: url, OPENADSTUDIO_PORT: String(port), OPENADSTUDIO_DATA: data, ...env }), { print: (line) => lines.push(line), times: { retry: 300, ...times }, ...(real ? {} : { program: PERSON }) });
  await new Promise((resolve) => made.server.listen(port, '127.0.0.1', resolve));
  const self = {
    ...made, url, port, data, lines,
    visitor: () => visitor(url),
    idOf: (email) => made.store.byEmail(email)?.id,
    /** Whose a browser is, by its cookie. */
    whoIs: (who) => made.store.bySession(made.keys.hash('session', who.cookies.get('openadstudio') ?? '')),
    told: (id) => JSON.parse(readFileSync(join(data, 'people', id, 'told.json'), 'utf8')),
    tell: (id, more) => writeFileSync(join(data, 'people', id, 'told.json'), JSON.stringify({ ...self.told(id), ...more })),
    shut: () => (open.delete(self), made.close()),
  };
  open.add(self);
  return self;
}
after(async () => {
  await Promise.all([...open].map((one) => one.shut()));
  await world.close();
  rmSync(scratch, { recursive: true, force: true });
});

const FORM = { 'content-type': 'application/x-www-form-urlencoded' };
const press = (who, path, fields) => who.ask('POST', path, { body: String(new URLSearchParams(fields)), headers: FORM });
const statusOf = async (who, path = '/api/state') => (await who.api('GET', path)).status;
/** To Upload-Post and back as somebody, without coming in: the address it sends the browser to. */
async function comeBack(guest, as) {
  const consent = new URL((await guest.ask('GET', '/auth/upload-post?again=1')).headers.get('location'));
  consent.searchParams.set('as', as);
  return (await guest.ask('GET', consent.href)).headers.get('location');
}
/** Says yes to an agent on the page: how to ask for its tokens with the code that gave. */
async function sayYes(who, server) {
  const verifier = randomBytes(32).toString('base64url');
  const back = 'http://127.0.0.1:41999/callback';
  const asked = { response_type: 'code', client_id: 'https://claude.ai/oauth/claude-code-client-metadata', redirect_uri: back, state: 's', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' };
  const page = await (await who.go(`/oauth/authorize?${new URLSearchParams(asked)}`)).text();
  const yes = await press(who, '/oauth/authorize', { ...asked, token: /name="token" value="([^"]+)"/.exec(page)[1], answer: 'yes' });
  const code = new URL(yes.headers.get('location')).searchParams.get('code');
  return async () => (await fetch(`${server.url}/oauth/token`, { method: 'POST', headers: FORM, body: String(new URLSearchParams({ grant_type: 'authorization_code', code, client_id: asked.client_id, redirect_uri: back, code_verifier: verifier })) })).json();
}
const connectAgent = async (who, server) => (await (await sayYes(who, server))()).access_token;
const calls = async (server, token) => (await fetch(`${server.url}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'status', arguments: {} } }) })).status;
/** `owner` lets `guest` in, who takes it up and is on those ads from then on. */
async function letIn(owner, guest, email, role) {
  const { body } = await owner.api('POST', '/auth/people', { email, role });
  const link = new URL(body.made.link).pathname;
  const page = await (await guest.ask('GET', link)).text();
  assert.equal((await press(guest, link, { token: /name="token" value="([^"]+)"/.exec(page)[1] })).status, 303);
  await guest.open();
}

// ---------------------------------------------------------------- out of everywhere

test('somebody signs out everywhere: every browser and agent of theirs is out, and nobody else', async () => {
  const server = await gateway();
  const [phone, laptop, ben] = [await server.visitor().signIn('ana'), await server.visitor().signIn('ana'), await server.visitor().signIn('ben')];
  const agent = await connectAgent(phone, server);
  const late = await sayYes(laptop, server);
  assert.equal(await calls(server, agent), 200);
  // Like any other change: only from the page of that very browser.
  assert.equal((await phone.ask('POST', '/auth/sign-out-everywhere')).status, 403);
  assert.equal((await phone.api('POST', '/auth/sign-out-everywhere', null, { origin: 'https://other.example' })).status, 403);
  assert.equal((await server.visitor().api('POST', '/auth/sign-out-everywhere')).status, 401);
  assert.equal(await statusOf(laptop), 200);

  const out = await phone.api('POST', '/auth/sign-out-everywhere');
  assert.deepEqual([out.status, out.body, phone.cookies.size], [200, { ok: true }, 0]);
  assert.deepEqual([await statusOf(phone), await statusOf(laptop), await calls(server, agent), await statusOf(ben)], [401, 401, 401, 200]);
  const { sessions, agents } = server.store.byEmail('ana@example.com');
  assert.deepEqual([sessions, agents], [[], []]);
  assert.equal((await late()).error, 'invalid_grant', 'nor is an agent let in with the yes of a browser that is out');
  await until(() => server.told(server.idOf('ana@example.com')).agents.length === 0);
  assert.ok(server.lines.some((line) => /POST \/auth\/sign-out-everywhere 200/.test(line)));
  // And they come in again as they did.
  assert.equal(await statusOf(await phone.signIn('ana')), 200);
});

test('on the ads of somebody else it is the guest who goes out, with the agents they have there', async () => {
  const server = await gateway();
  const [ana, ben] = [await server.visitor().signIn('ana'), await server.visitor().signIn('ben')];
  await letIn(ana, ben, 'ben@example.com', 'approve');
  const [hers, his] = [await connectAgent(ana, server), await connectAgent(ben, server)];
  assert.equal((await ben.api('POST', '/auth/sign-out-everywhere')).status, 200);
  assert.deepEqual([await statusOf(ben), await calls(server, his)], [401, 401]);
  assert.deepEqual([await statusOf(ana), await calls(server, hers)], [200, 200]);
});

test('what a browser was still sending when it was signed out does nothing', async () => {
  const server = await gateway();
  const [phone, laptop] = [await server.visitor().signIn('ana'), await server.visitor().signIn('ana')];
  /** One request whose body is halfway: `end()` sends the rest and answers its status. */
  const halfway = (path, body) => {
    const request = http.request({ host: '127.0.0.1', port: server.port, method: 'POST', path, headers: { host: new URL(server.url).host, origin: server.url, cookie: `openadstudio=${laptop.cookies.get('openadstudio')}`, 'x-openads-token': laptop.token, 'content-type': 'application/json', 'content-length': body.length } });
    const answer = new Promise((resolve, reject) => request.on('error', reject).on('response', (res) => (res.resume(), resolve(res.statusCode))));
    request.write(body.slice(0, 2));
    return () => (request.end(body.slice(2)), answer);
  };
  const [change, invitation] = [halfway('/api/test/echo', '{"a":"b"}'), halfway('/auth/people', '{"email":"eve@example.com","role":"approve"}')];
  await pause(100);
  await phone.api('POST', '/auth/sign-out-everywhere');
  assert.deepEqual([await change(), await invitation()], [401, 401]);
  const ana = server.store.byEmail('ana@example.com');
  assert.ok(!server.told(ana.id).seen.some(({ url }) => url === '/api/test/echo'));
  assert.deepEqual(ana.team ?? [], []);
});

test('a browser that is used every day is signed out all the same after 180 days', async () => {
  const server = await gateway();
  const ana = await server.visitor().signIn('ana');
  const age = (days) => server.store.change(server.idOf('ana@example.com'), (account) => (account.sessions[0].created_at = new Date(Date.now() - days * DAY).toISOString()));
  age(179);
  assert.equal(await statusOf(ana), 200);
  age(181);
  assert.equal(await statusOf(ana), 401);
  assert.deepEqual(server.store.byEmail('ana@example.com').sessions, []);
});

// ---------------------------------------------------------------- another email

const AGENT = { id: 'a'.repeat(12), client: 'codex', name: 'Codex', access: 'x', access_ends: '2999-01-01', refresh: 'x', refresh_ends: '2999-01-01', before: null, since: '2026-12-01', last_at: '2026-12-01' };
/** Somebody in two browsers and with an agent, whose email at Upload-Post is another one now. */
async function moved(server, name) {
  world.person({ id: name, email: `${name}@example.com` });
  const [one, other] = [await server.visitor().signIn(name), await server.visitor().signIn(name)];
  const id = server.idOf(`${name}@example.com`);
  server.store.change(id, (account) => account.agents.push({ ...AGENT }));
  world.person({ id: name, email: `${name}.new@example.com` });
  await one.api('PUT', '/api/test/now', { who: `${name}.new@example.com` });
  return { one, other, id, left: () => [server.store.get(id).email, server.store.get(id).sessions.length, server.store.get(id).agents.length] };
}

test('when the email of somebody changes, whoever was in is out: only the browser that brought it stays', async () => {
  const server = await gateway({ times: { email: 300 } });

  // They sign in again in one of their browsers.
  const kim = await moved(server, 'kim');
  await kim.one.signIn('kim');
  assert.deepEqual(kim.left(), ['kim.new@example.com', 1, 0]);
  assert.deepEqual([server.whoIs(kim.one).id, await statusOf(kim.other)], [kim.id, 401]);

  // Somebody else comes with the one they had.
  const lou = await moved(server, 'lou');
  world.person({ id: 'max', email: 'lou@example.com' });
  const max = await server.visitor().signIn('max');
  assert.deepEqual(lou.left(), ['lou.new@example.com', 0, 0]);
  assert.notEqual(server.whoIs(max).id, lou.id);

  // Their own process hears of it.
  const ned = await moved(server, 'ned');
  await ned.one.api('PUT', '/api/test/now', { email_now: 'ned.new@example.com' });
  await until(() => server.store.get(ned.id).email === 'ned.new@example.com');
  assert.deepEqual(ned.left(), ['ned.new@example.com', 0, 0]);

  // They come in as somebody new, and ask for what they had.
  const pam = await moved(server, 'pam');
  const fresh = await server.visitor().signIn('pam');
  server.tell(server.idOf('pam.new@example.com'), { empty: true });
  const token = /name="token" value="([^"]+)"/.exec(await (await fresh.ask('GET', '/auth/new')).text())[1];
  assert.equal((await press(fresh, '/auth/new', { before: 'pam@example.com', token })).status, 302);
  assert.deepEqual(pam.left(), ['pam.new@example.com', 1, 0]);
  assert.deepEqual([server.whoIs(fresh).id, await statusOf(pam.one)], [pam.id, 401]);
});

test('one that ends up with no email keeps its browsers: nobody else comes in there, and they are the way back', async () => {
  const server = await gateway();
  const ray = await moved(server, 'ray');
  await server.visitor().signIn('ray');
  world.person({ id: 'sam', email: 'ray@example.com' });
  await server.visitor().signIn('sam');
  assert.deepEqual(ray.left(), [null, 2, 1]);
  assert.equal(await statusOf(ray.one), 200);
});

// ---------------------------------------------------------------- an email whose sign-in here is over

test('an email with nobody behind its sign-in: whoever has it now gets the business, and nothing that lets in or pays, on either side', async () => {
  const server = await gateway({ real: true });
  for (const [id, email, shop] of [['uma', 'desk@example.com', 'Uma'], ['vic', 'vic@example.com', 'Vic'], ['wes', 'wes@example.com', 'Wes']]) world.person({ id, email, shop });
  const [uma, vic, wes] = [await server.visitor().signIn('uma'), await server.visitor().signIn('vic'), await server.visitor().signIn('wes')];
  const id = server.idOf('desk@example.com');
  await uma.connectFal('uma');
  // Uma lets Vic in, and is in the ads of Wes, where she may say yes.
  await letIn(uma, vic, 'vic@example.com', 'approve');
  await letIn(wes, uma, 'desk@example.com', 'approve');
  await uma.api('POST', '/auth/see', { id: null });
  await uma.open();
  assert.equal((await uma.api('GET', '/api/state')).body.connections.fal.connected, true);
  const agent = await connectAgent(uma, server);
  // One more sign-in to fal that she began and did not finish.
  const { body: begun } = await uma.api('POST', '/api/connections/fal/oauth', {});
  const consent = new URL(begun.url);
  consent.searchParams.set('as', 'uma');
  const halfway = (await uma.ask('GET', consent.href)).headers.get('location');
  const folder = join(server.data, 'people', id, 'workspaces/default');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'inputs.json'), JSON.stringify({ url: 'https://slotly.example/', market: 'United States', language: 'English' }));

  // Her account at Upload-Post is gone, and somebody else has that address now.
  world.revoke('uma', 'upload-post');
  world.person({ id: 'uma', email: 'uma@example.com' });
  world.person({ id: 'xan', email: 'desk@example.com', shop: 'Xan' });
  const xan = await server.visitor().signIn('xan');
  assert.equal(server.whoIs(xan).id, id);
  const { body: state } = await xan.api('GET', '/api/state');
  assert.equal(state.workspace.inputs.url, 'https://slotly.example/', 'the business is of that email');
  assert.equal(state.connections.fal.connected, false);
  assert.deepEqual(state.cloud.agents, []);
  const { body: people } = await xan.api('GET', '/auth/people');
  assert.deepEqual([people.places, people.people], [[], []]);
  assert.equal(server.store.byEmail('wes@example.com').team.length, 0);
  // Nobody of before is in what this one brings.
  assert.deepEqual([await statusOf(uma), await calls(server, agent)], [401, 401]);
  assert.equal(server.whoIs(vic).email, 'vic@example.com');
  await vic.open();
  assert.equal((await vic.api('GET', '/api/state')).body.cloud.email, 'vic@example.com', 'back on their own');
  // Nor does what she left halfway end up here.
  await (await xan.go(halfway)).arrayBuffer();
  assert.equal((await xan.api('GET', '/api/state')).body.connections.fal.connected, false);
});

test('with a process that cannot end what there was nobody comes in, and the next try does it', async () => {
  const server = await gateway();
  const ana = await server.visitor().signIn('ana');
  const id = server.idOf('ana@example.com');
  await ana.api('PUT', '/api/test/now', { who: null, stays: true });
  const guest = server.visitor();
  assert.equal((await guest.go('/auth/upload-post', { as: 'ana' })).status, 503);
  assert.deepEqual([guest.cookies.has('openadstudio'), await statusOf(ana), server.told(id).grants], [false, 401, 1]);
  server.tell(id, { stays: false });
  await guest.signIn('ana');
  assert.deepEqual([server.whoIs(guest).id, server.told(id).grants, server.told(id).left], [id, 2, true]);
});

test('somebody who was only invited, and whose sign-in was over, is told to ask for another invitation', async () => {
  const server = await gateway({ env: { OPENADSTUDIO_ALLOW: 'ana@example.com' } });
  const ana = await server.visitor().signIn('ana');
  const { body } = await ana.api('POST', '/auth/people', { email: 'ben@example.com', role: 'see' });
  const link = new URL(body.made.link).pathname;
  const ben = server.visitor();
  await (await ben.go('/auth/upload-post', { as: 'ben' })).arrayBuffer();
  const page = await (await ben.ask('GET', link)).text();
  await press(ben, link, { token: /name="token" value="([^"]+)"/.exec(page)[1] });
  server.tell(server.idOf('ben@example.com'), { who: null });
  const answer = await server.visitor().go('/auth/upload-post', { as: 'ben' });
  assert.equal(answer.status, 403);
  assert.match(await answer.text(), /the invitation you came in with ended with it\. Ask for another one/);
});

test('when Upload-Post says which account it is, the same one keeps everything, and another does not', async () => {
  const server = await gateway();
  world.person({ id: 'yan', email: 'yan@example.com', account_id: 'account-1' });
  const yan = await server.visitor().signIn('yan');
  const id = server.idOf('yan@example.com');
  assert.equal(server.store.get(id).account_id, 'account-1');
  server.store.change(id, (account) => account.agents.push({ ...AGENT }));
  await yan.api('PUT', '/api/test/now', { who: null });
  await server.visitor().signIn('yan');
  assert.deepEqual([server.store.get(id).sessions.length, server.store.get(id).agents.length, server.told(id).left], [2, 1, undefined]);
  world.person({ id: 'yan', email: 'yan@example.com', account_id: 'account-2' });
  await server.visitor().signIn('yan');
  assert.deepEqual([server.store.get(id).sessions.length, server.store.get(id).agents.length, server.told(id).left, server.store.get(id).account_id], [1, 0, true, 'account-2']);
});

// ---------------------------------------------------------------- the sign-in itself

test('a code that comes to a browser that did not ask for it is used up, here and at Upload-Post', async () => {
  const server = await gateway();
  const began = server.visitor();
  const back = await comeBack(began, 'ben');
  const asked = () => world.calls({ service: 'upload-post', what: 'token' }).length;
  const before = asked();
  const seen = await server.visitor().ask('GET', back);
  assert.equal(seen.status, 400);
  assert.match(await seen.text(), /You started in another browser/);
  const over = await began.ask('GET', back);
  assert.equal(over.status, 400);
  assert.match(await over.text(), /This sign-in is over/);
  await until(() => asked() === before + 1);
  assert.deepEqual([began.cookies.has('openadstudio'), server.store.all().length], [false, 0]);
  // A server that starts again remembers nothing of it, and it opens nothing all the same.
  await server.shut();
  const again = await gateway({ data: server.data, port: server.port });
  assert.equal((await began.ask('GET', back)).status, 503);
  assert.deepEqual([began.cookies.has('openadstudio'), again.store.all().length], [false, 0]);

  // Also when that browser is in already, and goes on to its page without seeing anything.
  const ana = await again.visitor().signIn('ana');
  const next = await comeBack(began, 'ben');
  const to = await ana.ask('GET', next);
  assert.deepEqual([to.status, to.headers.get('location'), again.whoIs(ana).email], [302, '/', 'ana@example.com']);
  assert.equal((await began.ask('GET', next)).status, 400);
  // What anybody makes up is not brought there for ever.
  const many = asked();
  for (let i = 0; i < 40; i += 1) await again.visitor().ask('GET', `/auth/upload-post/callback?state=${randomBytes(24).toString('base64url')}&code=made-up`);
  await pause(300);
  assert.ok(asked() - many < 20, String(asked() - many));
});

test('whether an email is here is not told by how long it takes to say that nothing was found', async () => {
  const TIME = 700;
  const server = await gateway({ real: true, times: { email: TIME } });
  world.person({ id: 'zoe', email: 'zoe@example.com' });
  await server.visitor().signIn('ben');
  const zoe = await server.visitor().signIn('zoe');
  const token = /name="token" value="([^"]+)"/.exec(await (await zoe.ask('GET', '/auth/new')).text())[1];
  const ask = async (before) => {
    const began = performance.now();
    const answer = await press(zoe, '/auth/new', { before, token });
    const note = /door-note"[^>]*>([^<]*)/.exec(await answer.text())?.[1];
    return { status: answer.status, note, ms: performance.now() - began };
  };
  await server.people.stop(server.idOf('ben@example.com'));
  const [asleep, awake, nobody] = [await ask('ben@example.com'), await ask('ben@example.com'), await ask('nobody@example.com')];
  world.fault({ service: 'upload-post', where: 'get_account_info', kind: 'down' });
  const down = await ask('ben@example.com');
  world.clear();
  for (const said of [asleep, awake, nobody, down]) {
    assert.deepEqual([said.status, said.note], [404, nobody.note]);
    assert.ok(said.ms >= TIME - 5 && said.ms < TIME + 500, `${said.ms}`);
  }
  assert.ok(existsSync(join(server.data, 'people', server.idOf('ben@example.com'))));
});

// ---------------------------------------------------------------- signed in already

test('whoever is in is not sent to sign in again, and nobody else gets in by it', async () => {
  const server = await gateway();
  const ana = await server.visitor().signIn('ana');
  const id = server.idOf('ana@example.com');
  const goes = async (who, path = '/auth/upload-post', headers = {}) => {
    const answer = await who.ask('GET', path, { headers });
    return { status: answer.status, to: answer.headers.get('location'), cookies: answer.headers.getSetCookie() };
  };
  const outside = ({ status, to }) => status === 302 && new URL(to, server.url).origin !== server.url;

  // More often than anybody may start one: none is started, and nothing is made nor changed.
  const before = JSON.stringify(server.store.get(id).sessions);
  for (let i = 0; i < 25; i += 1) assert.deepEqual(await goes(ana), { status: 302, to: '/', cookies: [] });
  assert.equal(JSON.stringify(server.store.get(id).sessions), before);

  // Where they were going is one of our own places.
  const join = `/join/${'a'.repeat(43)}`;
  for (const [next, to] of [[join, join], ['/oauth/authorize?client_id=x', '/oauth/authorize?client_id=x'], ['https://evil.example/', '/'], ['//evil.example', '/'], ['/\\evil.example', '/'], ['/api/state', '/'], ['/oauth/authorize\r\nx: y', '/']]) {
    assert.equal((await goes(ana, `/auth/upload-post?next=${encodeURIComponent(next)}`)).to, to, next);
  }

  // An agent gets nothing by it: the question is there, and it waits for their yes.
  const asked = new URLSearchParams({ response_type: 'code', client_id: 'https://claude.ai/oauth/claude-code-client-metadata', redirect_uri: 'http://127.0.0.1:41999/callback', state: 's', code_challenge: 'a'.repeat(43), code_challenge_method: 'S256' });
  const page = await ana.go(`/auth/upload-post?next=${encodeURIComponent(`/oauth/authorize?${asked}`)}`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /name="token" value="/);

  // To connect Upload-Post again, or to come in as somebody else, it goes there; and a picture goes nowhere.
  assert.ok(outside(await goes(ana, '/auth/upload-post?again=1')));
  assert.ok(outside(await goes(ana, `/auth/upload-post?next=${encodeURIComponent(join)}&again=1`)));
  assert.equal((await goes(ana, '/auth/upload-post', { 'sec-fetch-dest': 'image' })).status, 403);

  // With no cookie, or with one that is nobody's.
  assert.ok(outside(await goes(server.visitor())));
  const stranger = server.visitor();
  stranger.cookies.set('openadstudio', randomBytes(32).toString('base64url'));
  assert.ok(outside(await goes(stranger)));
  assert.equal(server.store.all().length, 1);
});

test('a session that is over is not a way in: too old, not used, signed out, blocked or being deleted', async () => {
  const DAY = 24 * 3600_000;
  const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
  const server = await gateway();
  const ways = {
    'not used for 91 days': (account) => account.sessions.forEach((one) => (one.last_at = ago(91))),
    'made 181 days ago': (account) => account.sessions.forEach((one) => Object.assign(one, { created_at: ago(181), last_at: ago(0) })),
    'signed out': (account) => (account.sessions = []),
    blocked: (account) => (account.blocked = true),
    'being deleted': (account) => (account.deleting = ago(0)),
  };
  for (const [why, change] of Object.entries(ways)) {
    const who = await server.visitor().signIn('ana');
    const id = server.idOf('ana@example.com');
    assert.equal((await who.ask('GET', '/auth/upload-post')).headers.get('location'), '/', why);
    const kept = structuredClone(server.store.get(id));
    server.store.change(id, change);
    const answer = await who.ask('GET', '/auth/upload-post');
    assert.ok(answer.status === 302 && new URL(answer.headers.get('location'), server.url).origin !== server.url, why);
    server.store.change(id, (account) => Object.assign(account, { blocked: kept.blocked, deleting: kept.deleting, sessions: [] }));
  }
  // Used now and then it lasts: 80 days without coming, and 170 since it was made.
  const who = await server.visitor().signIn('ana');
  server.store.change(server.idOf('ana@example.com'), (account) => account.sessions.forEach((one) => Object.assign(one, { created_at: ago(170), last_at: ago(80) })));
  assert.equal((await who.ask('GET', '/auth/upload-post')).headers.get('location'), '/');
  assert.equal(await statusOf(who), 200);
});
