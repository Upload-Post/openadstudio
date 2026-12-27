// The people somebody lets into their ads (server/cloud/team.mjs): who gets in, what each may do, and that whoever is taken
// out is out at once. The server is the real one over the stand-ins; the process of each person is scripts/fake-person.mjs.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scratch = mkdtempSync(join(tmpdir(), 'oat-'));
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
world.person({ id: 'eve', email: 'eve@example.com' });
const { createGateway, readSettings } = await import('../server/cloud/gateway.mjs');
const { ROLES, guestHeader, guestIn, guestMay } = await import('../server/cloud/team.mjs');
const PERSON = fileURLToPath(new URL('../scripts/fake-person.mjs', import.meta.url));

const open = new Set();
async function gateway(env = {}) {
  const place = http.createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => place.once('listening', resolve));
  const { port } = place.address();
  await new Promise((resolve) => place.close(resolve));
  const url = `http://127.0.0.1:${port}`;
  const data = mkdtempSync(join(scratch, 'd-'));
  const made = createGateway(readSettings({ ...world.env, OPENADSTUDIO_URL: url, OPENADSTUDIO_PORT: String(port), OPENADSTUDIO_DATA: data, ...env }), { print: () => {}, times: { retry: 300 }, program: PERSON });
  await new Promise((resolve) => made.server.listen(port, '127.0.0.1', resolve));
  open.add(made);
  return { ...made, url, idOf: (email) => made.store.byEmail(email)?.id, told: (id) => JSON.parse(readFileSync(join(data, 'people', id, 'told.json'), 'utf8')), visitor: () => visitor(url) };
}
after(async () => {
  await Promise.all([...open].map((one) => one.close()));
  await world.close();
  rmSync(scratch, { recursive: true, force: true });
});

const tokenOf = async (who, url) => /name="openads-token" content="([^"]+)"/.exec(await (await who.go(`${url}/`)).text())?.[1];
/** Asks as the page that is open now does. */
async function ask(who, server, method, path, body) {
  const token = await tokenOf(who, server.url);
  const answer = await who.ask(method, path, { body, headers: { 'x-openads-token': token ?? '' } });
  const text = await answer.text();
  let said = null;
  try {
    said = JSON.parse(text);
  } catch {
    // a page
  }
  return { status: answer.status, body: said, text };
}
/** Presses the button of a page of ours: a plain form. */
const press = (who, path, fields, headers = {}) => who.ask('POST', path, { body: new URLSearchParams(fields).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers } });
/** Opens the link of an invitation and presses its button. */
async function join_(who, server, link) {
  const page = await (await who.go(link)).text();
  const token = /name="token" value="([^"]+)"/.exec(page)?.[1];
  if (!token) return { status: 0, page };
  const answer = await press(who, link, { token });
  return { status: answer.status, page };
}
const invite = async (who, server, email, role) => {
  const { status, body, text } = await ask(who, server, 'POST', '/auth/people', { email, role });
  assert.ok(body?.made, `${status} ${text.slice(0, 300)}`);
  return body.made.link;
};
async function two(role, env = {}) {
  const server = await gateway(env);
  const [ana, ben] = [server.visitor(), server.visitor()];
  await ana.signIn('ana');
  const link = await invite(ana, server, 'ben@example.com', role);
  await ben.signIn('ben');
  await join_(ben, server, link);
  return { server, ana, ben, link };
}

// ---------------------------------------------------------------- what each may do

test('roles: each one may do what the one before may and more, and a route nobody wrote down is closed to all of them', () => {
  const may = (method, path) => ROLES.filter((role) => guestMay(role, method, path));
  assert.deepEqual(may('GET', '/api/state'), ROLES);
  assert.deepEqual(may('POST', '/api/results/read'), ROLES);
  for (const [method, path] of [['POST', '/api/launch/ad/off'], ['POST', '/api/launch/pause'], ['POST', '/api/runs'], ['POST', '/api/asks'], ['PATCH', '/api/plan'], ['POST', '/api/businesses/open']]) assert.deepEqual(may(method, path), ['run', 'approve'], path);
  for (const [method, path] of [['POST', '/api/asks/0123456789ab'], ['POST', '/api/launch/start'], ['POST', '/api/launch/ad/on'], ['POST', '/api/launch/reset']]) assert.deepEqual(may(method, path), ['approve'], path);
  // The accounts, the owner's own calls, and whatever comes later.
  for (const [method, path] of [['POST', '/api/connections/fal/oauth'], ['DELETE', '/api/connections/fal'], ['POST', '/api/connections/fal/check'], ['POST', '/api/launch/connect'], ['POST', '/api/networks/connect'], ['GET', '/api/private/who'], ['GET', '/api/private'], ['PUT', '/api/private/grant'], ['PUT', '/api/settings/engine'], ['POST', '/api/new-thing'], ['DELETE', '/api/state'], ['POST', '/api/launch/start/x']]) assert.deepEqual(may(method, path), [], `${method} ${path}`);
  assert.equal(guestMay('owner', 'GET', '/api/state'), false);
  assert.equal(guestMay('constructor', 'GET', '/api/state'), false);
});

test('the header of a guest: read as it was written, and one that says nothing known may only look', () => {
  const guest = { role: 'run', id: 'a'.repeat(12), email: 'josé+x@example.com' };
  assert.deepEqual(guestIn({ headers: guestHeader(guest) }), guest);
  assert.deepEqual(guestHeader(null), {});
  assert.equal(guestIn({ headers: {} }), null);
  for (const odd of ['', 'owner x y', 'approve', '% % %']) assert.ok(['see', 'approve'].includes(guestIn({ headers: { 'x-openads-guest': odd } }).role));
  assert.equal(guestIn({ headers: { 'x-openads-guest': 'owner x y' } }).role, 'see');
});

// ---------------------------------------------------------------- coming in

test('an invitation opens for its own email, once, and for nobody else who has the link', async () => {
  const server = await gateway();
  const [ana, ben, eve] = [server.visitor(), server.visitor(), server.visitor()];
  await ana.signIn('ana');
  const link = await invite(ana, server, ' Ben@Example.com ', 'see');
  assert.match(link, /\/join\/[\w-]{43}$/);
  assert.ok(!JSON.stringify(server.store.all()).includes(link.split('/').at(-1)), 'what is kept of a link does not open it');

  const nobody = await server.visitor().go(link);
  assert.match(await nobody.text(), /Sign in with the email they invited/);
  await eve.signIn('eve');
  const wrong = await join_(eve, server, link);
  assert.match(wrong.page, /for another email/);
  assert.ok(!wrong.page.includes('ben@example.com'), 'whose it is is not told');
  assert.match((await join_(ana, server, link)).page, /your own invitation/);

  await ben.signIn('ben');
  // Another page cannot press the button for them.
  const forged = await press(ben, link, { token: /name="token" value="([^"]+)"/.exec(await (await ben.go(link)).text())[1] }, { origin: 'https://evil.example' });
  assert.equal(forged.status, 403);
  const unsaid = await press(ben, link, { token: 'x'.repeat(64) });
  assert.equal(unsaid.status, 403);
  assert.equal((await ask(ben, server, 'GET', '/api/state')).body.email, 'ben@example.com', 'still on their own');

  const came = await join_(ben, server, link);
  assert.equal(came.status, 303);
  assert.match(came.page, /ana@example\.com/);
  assert.equal((await ask(ben, server, 'GET', '/api/state')).body.email, 'ana@example.com');
  assert.match((await join_(ben, server, link)).page, /invitation is over/, 'it works once');
  const { body } = await ask(ana, server, 'GET', '/auth/people');
  assert.deepEqual(body.people.map(({ email, role, joined }) => ({ email, role, joined })), [{ email: 'ben@example.com', role: 'see', joined: true }]);
});

test('an invitation that was taken back, replaced or is a week old does not open', async () => {
  const server = await gateway();
  const [ana, ben] = [server.visitor(), server.visitor()];
  await ana.signIn('ana');
  await ben.signIn('ben');
  const first = await invite(ana, server, 'ben@example.com', 'approve');
  const second = await invite(ana, server, 'ben@example.com', 'see');
  assert.match((await join_(ben, server, first)).page, /invitation is over/);
  const [{ id }] = (await ask(ana, server, 'GET', '/auth/people')).body.people;
  await ask(ana, server, 'DELETE', `/auth/people/${id}`);
  assert.match((await join_(ben, server, second)).page, /invitation is over/);
  const third = await invite(ana, server, 'ben@example.com', 'see');
  server.store.change(server.idOf('ana@example.com'), (next) => (next.team[0].ends = new Date(Date.now() - 1000).toISOString()));
  assert.match((await join_(ben, server, third)).page, /invitation is over/);
  for (const [email, role] of [['ana@example.com', 'see'], ['no', 'see'], ['ben@example.com', 'owner'], [null, 'see'], ['a"b@example.com', 'see']]) assert.equal((await ask(ana, server, 'POST', '/auth/people', { email, role })).status, 400, String(email));
});

test('a server with a list: somebody invited comes in to those ads alone, and has none of their own', async () => {
  const server = await gateway({ OPENADSTUDIO_ALLOW: 'ana@example.com' });
  const [ana, ben] = [server.visitor(), server.visitor()];
  await ana.signIn('ana');
  await ben.signIn('ben').catch(() => null);
  assert.equal(server.idOf('ben@example.com'), undefined, 'nobody invited them yet');
  const link = await invite(ana, server, 'ben@example.com', 'run');
  await ben.signIn('ben').catch(() => null);
  assert.match(await (await ben.go(`${server.url}/`)).text(), /Open the link of your invitation/, 'nothing opens before they take it up');
  await join_(ben, server, link);
  assert.equal((await ask(ben, server, 'GET', '/api/state')).body.email, 'ana@example.com');
  assert.equal((await ask(ben, server, 'POST', '/auth/see', { id: null })).status, 404, 'there is nothing of theirs to go to');
  assert.equal((await ask(ben, server, 'POST', '/auth/people', { email: 'eve@example.com', role: 'see' })).status, 403, 'and they let nobody in');
  const [{ id }] = (await ask(ana, server, 'GET', '/auth/people')).body.people;
  await ask(ana, server, 'DELETE', `/auth/people/${id}`);
  const after_ = await (await ben.go(`${server.url}/`)).text();
  assert.ok(!after_.includes('openads-token'), 'out, they have nothing here');
});

// ---------------------------------------------------------------- working there

test('a guest works on the process of the owner, as who they are, and what they may not do never gets there', async () => {
  const { server, ben } = await two('run');
  const id = server.idOf('ana@example.com');
  const token = await tokenOf(ben, server.url);
  const go = (method, path, headers = {}) => ben.ask(method, path, { headers: { 'x-openads-token': token, ...headers }, ...(method === 'GET' ? {} : { body: {} }) });
  await go('POST', '/api/launch/pause', { 'x-openads-guest': 'approve x y', 'x-openads-by': 'agent' });
  const seen = server.told(id).seen.at(-1);
  assert.equal(seen.url, '/api/launch/pause');
  assert.equal(seen.headers['x-openads-guest'], `run ${server.idOf('ben@example.com')} ben%40example.com`, 'what a browser says of itself is not believed');
  assert.equal(seen.headers['x-openads-by'], undefined);
  const before = server.told(id).seen.length;
  for (const path of ['/api/launch/start', '/api/launch/ad/on', '/api/asks/0123456789ab', '/api/connections/fal/oauth', '/api/test/echo']) {
    const answer = await go('POST', path);
    assert.equal(answer.status, 403, path);
    assert.equal((await answer.json()).guest, true);
  }
  assert.equal((await go('GET', '/api/private/who')).status, 404);
  assert.equal((await go('GET', '/oauth/fal/callback?code=x&state=y')).status, 403);
  assert.equal((await go('DELETE', '/auth/account')).status, 409, 'nobody deletes their own from there');
  assert.equal(server.told(id).seen.length, before, 'none of it reached the process');
});

test('a page left open on some ads never changes others', async () => {
  const { server, ana, ben } = await two('approve');
  const theirs = await tokenOf(ben, server.url);
  assert.equal((await ask(ben, server, 'POST', '/auth/see', { id: null })).status, 200);
  const old = await ben.ask('POST', '/api/launch/pause', { body: {}, headers: { 'x-openads-token': theirs } });
  assert.equal(old.status, 403);
  assert.equal((await ask(ben, server, 'GET', '/api/state')).body.email, 'ben@example.com');
  const { body } = await ask(ben, server, 'GET', '/auth/people');
  assert.deepEqual(body.places, [{ id: server.idOf('ana@example.com'), email: 'ana@example.com', role: 'approve' }]);
  assert.equal(body.on, null);
  assert.equal((await ask(ben, server, 'POST', '/auth/see', { id: body.places[0].id })).status, 200);
  // Nobody goes where they were not let in.
  assert.equal((await ask(ana, server, 'POST', '/auth/see', { id: server.idOf('ben@example.com') })).status, 404);
  assert.equal((await ask(ben, server, 'DELETE', `/auth/people/${'0'.repeat(12)}`)).status, 403, 'a guest takes nobody out');
});

test('what somebody may do changes at once, and whoever is taken out is out at once', async () => {
  const { server, ana, ben } = await two('approve');
  const [{ id }] = (await ask(ana, server, 'GET', '/auth/people')).body.people;
  assert.notEqual((await ask(ben, server, 'POST', '/api/launch/start', {})).status, 403);
  await ask(ana, server, 'PATCH', `/auth/people/${id}`, { role: 'see' });
  assert.equal((await ask(ben, server, 'POST', '/api/launch/start', {})).status, 403);
  assert.equal((await ask(ben, server, 'POST', '/api/launch/pause', {})).status, 403);
  const token = await tokenOf(ben, server.url);
  await ask(ana, server, 'DELETE', `/auth/people/${id}`);
  assert.equal((await ben.ask('GET', '/api/state', { headers: { 'x-openads-token': token } })).status, 403);
  assert.equal((await ask(ben, server, 'GET', '/api/state')).body.email, 'ben@example.com', 'they are back on their own');
  assert.deepEqual(server.told(server.idOf('ana@example.com')).guests ?? [], []);
});

test('somebody who leaves, or deletes their account, is in nobody’s ads any more', async () => {
  const { server, ana, ben } = await two('run');
  const owner = server.idOf('ana@example.com');
  assert.equal((await ask(ben, server, 'DELETE', `/auth/see/${owner}`)).status, 200);
  assert.deepEqual((await ask(ana, server, 'GET', '/auth/people')).body.people, []);
  await join_(ben, server, await invite(ana, server, 'ben@example.com', 'run'));
  await ask(ben, server, 'POST', '/auth/see', { id: null });
  assert.equal((await ask(ben, server, 'DELETE', '/auth/account')).status, 200);
  assert.deepEqual((await ask(ana, server, 'GET', '/auth/people')).body.people, []);
});

// ---------------------------------------------------------------- their agents

test('the agent of a guest works on the ads it was connected to, as the guest, and ends with them', async () => {
  const { server, ana, ben } = await two('run');
  const verifier = randomBytes(32).toString('base64url');
  const back = 'http://127.0.0.1:41999/callback';
  const asked = { response_type: 'code', client_id: 'https://claude.ai/oauth/claude-code-client-metadata', redirect_uri: back, state: 's', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' };
  const page = await (await ben.go(`${server.url}/oauth/authorize?${new URLSearchParams(asked)}`)).text();
  assert.match(page, /ana@example\.com/, 'whose ads it is for is said');
  const token = /name="token" value="([^"]+)"/.exec(page)[1];
  const yes = await press(ben, '/oauth/authorize', { ...asked, token, answer: 'yes' });
  const code = new URL(yes.headers.get('location')).searchParams.get('code');
  const given = await (await fetch(`${server.url}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: asked.client_id, redirect_uri: back, code_verifier: verifier }).toString() })).json();
  const call = () => fetch(`${server.url}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${given.access_token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'status', arguments: {} } }) });
  assert.equal((await call()).status, 200);
  const owner = server.idOf('ana@example.com');
  const seen = server.told(owner).seen.at(-1).headers;
  assert.equal(seen['x-openads-by'], 'agent');
  assert.match(seen['x-openads-guest'], /^run [0-9a-f]{12} ben%40example\.com$/);
  const [{ id, agents }] = (await ask(ana, server, 'GET', '/auth/people')).body.people;
  assert.equal(agents, 1);
  await ask(ana, server, 'DELETE', `/auth/people/${id}`);
  assert.equal((await call()).status, 401, 'its token opens nothing any more');
  assert.equal(server.store.byEmail('ben@example.com').agents.length, 0);
});
