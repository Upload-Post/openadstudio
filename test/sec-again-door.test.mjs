// Who gets in, looked at once more: a record with no email takes nothing, nobody stays in an account that changed hands,
// only ads made here keep a place, a disk that is full leaves nobody outside, and the panel of one's own computer opens in
// the browser of its owner without its address being seen by the other users of that computer.
//
// The server is the real one, over the made-up services of scripts/fake-services.mjs.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'oad-')));
process.env.OPENADSTUDIO_HOME = join(scratch, 'home');
process.env.OPENADSTUDIO_BRAND = 'off';
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY']) delete process.env[name];
const inside = globalThis.fetch;
globalThis.fetch = (url, options) => {
  if (!['127.0.0.1', 'localhost'].includes(new URL(url instanceof Request ? url.url : url).hostname)) throw new Error(`Went out: ${new URL(url).hostname}`);
  return inside(url, options);
};
const { startServices, visitor } = await import('../scripts/fake-services.mjs');
const world = await startServices({ film: join(scratch, 'none.mp4') });
Object.assign(process.env, world.env);
const { createGateway, readSettings } = await import('../server/cloud/gateway.mjs');
const { createPeople } = await import('../server/cloud/people.mjs');
const { openStore } = await import('../server/cloud/store.mjs');
const { serverKeys } = await import('../server/cloud/keys.mjs');
const PERSON = fileURLToPath(new URL('../scripts/fake-person.mjs', import.meta.url));

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, ms = 5000) {
  for (const end = Date.now() + ms; ; await pause(20)) {
    const got = await what();
    if (got) return got;
    if (Date.now() > end) throw new Error(`Never happened: ${what}`);
  }
}
const freePort = async () => {
  const place = http.createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => place.once('listening', resolve));
  const { port } = place.address();
  await new Promise((resolve) => place.close(resolve));
  return port;
};

const open = new Set();
/** The server. `real`: with the real process of each person, and not the made-up one. */
async function gateway({ real = false, env = {}, times = {} } = {}) {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const data = mkdtempSync(join(scratch, 'd-'));
  const lines = [];
  const made = createGateway(readSettings({ ...world.env, OPENADSTUDIO_URL: url, OPENADSTUDIO_PORT: String(port), OPENADSTUDIO_DATA: data, ...env }), { print: (line) => lines.push(line), times: { retry: 300, ...times }, ...(real ? {} : { program: PERSON }) });
  await new Promise((resolve) => made.server.listen(port, '127.0.0.1', resolve));
  open.add(made);
  return {
    ...made, url, data, lines,
    visitor: () => visitor(url),
    idOf: (email) => made.store.byEmail(email)?.id,
    whoIs: (who) => made.store.bySession(made.keys.hash('session', who.cookies.get('openadstudio') ?? '')),
    tell: (id, more) => {
      const file = join(data, 'people', id, 'told.json');
      writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ...more }));
    },
  };
}
after(async () => {
  await Promise.all([...open].map((one) => one.close()));
  await world.close();
  rmSync(scratch, { recursive: true, force: true });
});

const FORM = { 'content-type': 'application/x-www-form-urlencoded' };
const press = (who, path, fields) => who.ask('POST', path, { body: String(new URLSearchParams(fields)), headers: FORM });
const tokenOf = (page) => /name="token" value="([^"]+)"/.exec(page)[1];
const statusOf = async (who) => (await who.api('GET', '/api/state')).status;
const people = async (who) => (await who.api('GET', '/auth/people')).body.people.map(({ email }) => email);

/** The agent of somebody, on the ads they are on: `{ use(name, args) }`, which answers `{ status, text }`. */
async function agentOf(who, server) {
  const back = 'http://localhost:4000/callback';
  const verifier = randomBytes(32).toString('base64url');
  const asked = { response_type: 'code', client_id: 'https://claude.ai/oauth/claude-code-client-metadata', redirect_uri: back, state: 'x', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' };
  const page = await (await who.go(`/oauth/authorize?${new URLSearchParams(asked)}`)).text();
  const yes = await press(who, '/oauth/authorize', { ...asked, token: tokenOf(page), answer: 'yes' });
  const code = new URL(yes.headers.get('location')).searchParams.get('code');
  const { access_token: token } = await (await fetch(`${server.url}/oauth/token`, { method: 'POST', headers: FORM, body: String(new URLSearchParams({ grant_type: 'authorization_code', code, client_id: asked.client_id, redirect_uri: back, code_verifier: verifier })) })).json();
  assert.ok(token);
  return {
    async use(name, args = {}) {
      const answer = await fetch(`${server.url}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
      return { status: answer.status, text: (await answer.json()).result?.content?.[0]?.text ?? '' };
    },
  };
}
/** The ticket of a piece of work that agent begins, on the ads of `who`. */
async function ticketOf(agent, who) {
  assert.equal((await who.api('PUT', '/api/workspace/inputs', { url: 'https://canoe.example/', market: 'United States', language: 'English' })).status, 200);
  const { text } = await agent.use('work', { what: 'research_business' });
  return JSON.parse((/\{"ticket":"[^"]+"\}/.exec(text) ?? [assert.fail(text)])[0]).ticket;
}
const ticketSays = async (server, ticket) => (await fetch(`${server.url}/helper/job`, { headers: { 'x-openads-ticket': ticket, 'x-openads-helper': '0.1.0; macOS; ffmpeg 9.1; whisper yes; chrome yes' } })).status;

const invite = async (owner, email, role = 'approve') => new URL((await owner.api('POST', '/auth/people', { email, role })).body.made.link).pathname;
/** `owner` lets `guest` in, who takes it up and is on those ads from then on. */
async function letIn(owner, guest, email, role) {
  const link = await invite(owner, email, role);
  assert.equal((await press(guest, link, { token: tokenOf(await (await guest.ask('GET', link)).text()) })).status, 303);
  await guest.open();
}

// ---------------------------------------------------------------- a record with no email

/** Somebody whose record has no email any more: the one they have at Upload-Post now is another's here, and theirs is of somebody new. */
async function without(server, name) {
  world.person({ id: name, email: `${name}@example.com` });
  const who = await server.visitor().signIn(name);
  const id = server.idOf(`${name}@example.com`);
  world.person({ id: `${name}b`, email: `${name}.new@example.com` });
  await server.visitor().signIn(`${name}b`);
  world.person({ id: `${name}b`, email: `${name}.old@example.com` });
  world.person({ id: name, email: `${name}.new@example.com` });
  world.person({ id: `${name}c`, email: `${name}@example.com` });
  server.tell?.(id, { who: `${name}.new@example.com` });
  await server.visitor().signIn(`${name}c`);
  assert.equal(server.store.get(id).email, null);
  return { who, id };
}

test('whoever is in without an email takes nothing of anybody, whether the sign-in of these is over or nobody can say', async () => {
  const server = await gateway({ times: { email: 300 } });
  const ana = await server.visitor().signIn('ana');
  const id = server.idOf('ana@example.com');
  const { who, id: his } = await without(server, 'ray');
  server.tell(his, { empty: true });
  const token = tokenOf(await (await who.ask('GET', '/auth/new')).text());
  const ask = async (before) => (await press(who, '/auth/new', { before, token })).status;
  const stands = () => [server.whoIs(who).id, server.store.get(id).email, server.whoIs(ana)?.id];

  // Her sign-in at Upload-Post is over.
  server.tell(id, { who: null });
  assert.equal(await ask('ana@example.com'), 404);
  assert.deepEqual(stands(), [his, 'ana@example.com', id]);
  // Her process does not answer.
  server.tell(id, { who: 'ana@example.com', down: true });
  assert.equal(await ask('ana@example.com'), 404);
  assert.deepEqual(stands(), [his, 'ana@example.com', id]);
  // Nor one that nobody has here.
  assert.equal(await ask('nobody@example.com'), 404);
  assert.ok(server.store.get(his), 'and what they are in stays');
});

test('whoever is in without an email lets nobody in, and is not let in by the invitation of another', async () => {
  const server = await gateway();
  const { who, id } = await without(server, 'rob');
  const { status, body } = await who.api('POST', '/auth/people', { email: 'eve@example.com', role: 'see' });
  assert.deepEqual([status, body.error], [400, 'OpenAdStudio does not know your email any more. Sign in again, and then invite them.']);
  const ana = await server.visitor().signIn('ana');
  const page = await who.ask('GET', await invite(ana, 'eve@example.com'));
  assert.equal(page.status, 403);
  assert.doesNotMatch(await page.text(), /null/);
  assert.equal(server.store.byEmail(null), null);
  assert.deepEqual(server.store.get(id).team, []);
});

test('on a server with a list, one that has no email is not somebody else that has none', async () => {
  const server = await gateway({ env: { OPENADSTUDIO_ALLOW: 'ana@example.com' } });
  const ana = await server.visitor().signIn('ana');
  const ben = server.visitor();
  const link = await invite(ana, 'ben@example.com', 'see');
  await (await ben.go('/auth/upload-post', { as: 'ben' })).arrayBuffer();
  await press(ben, link, { token: tokenOf(await (await ben.ask('GET', link)).text()) });
  await ben.open();
  const stranger = server.store.create({ email: null });
  server.store.change(server.idOf('ben@example.com'), (account) => (account.email = null));
  assert.equal((await server.people.callPerson(stranger.id, 'GET', '/api/state')).status, 403);
  assert.equal(await statusOf(ben), 200, 'whoever was let in still is');
});

// ---------------------------------------------------------------- an account that is given to somebody

test('when the email of an account changes, the people it let in are out, with their agents, and so are its invitations', async () => {
  /** Somebody with a guest who has an agent there, one more invited, and another email at Upload-Post by now. */
  async function given(name) {
    const server = await gateway({ times: { email: 300 } });
    world.person({ id: name, email: `${name}@example.com` });
    const [owner, guest] = [await server.visitor().signIn(name), await server.visitor().signIn('ben')];
    const id = server.idOf(`${name}@example.com`);
    await letIn(owner, guest, 'ben@example.com', 'approve');
    const agent = await agentOf(guest, server);
    const link = await invite(owner, 'late@example.com');
    assert.deepEqual([(await agent.use('status')).status, server.whoIs(guest).sessions.at(-1).at], [200, id]);
    world.person({ id: name, email: `${name}.new@example.com` });
    server.tell(id, { who: `${name}.new@example.com` });
    const out = async () => {
      const ben = server.whoIs(guest);
      assert.deepEqual([server.store.get(id).email, server.store.get(id).team], [`${name}.new@example.com`, []]);
      assert.deepEqual([(await agent.use('status')).status, ben.agents.some(({ at }) => at === id), ben.sessions.some(({ at }) => at === id)], [401, false, false]);
      assert.equal((await guest.ask('GET', link)).status, 404);
      await guest.open();
      assert.equal(await statusOf(guest), 200, 'and is on their own ads');
    };
    return { server, owner, id, out };
  }

  // Whoever has it now signs in in a browser that was theirs.
  const kim = await given('kim');
  await kim.owner.signIn('kim');
  await kim.out();
  // Somebody else comes with the email it had.
  const lou = await given('lou');
  world.person({ id: 'max', email: 'lou@example.com' });
  await lou.server.visitor().signIn('max');
  await lou.out();
  // Its process hears of it.
  const ned = await given('ned');
  await ned.owner.api('PUT', '/api/test/now', { email_now: 'ned.new@example.com' });
  await until(() => ned.server.store.get(ned.id).email === 'ned.new@example.com');
  await ned.out();
  // They come in as somebody new, and ask for what they had.
  const pam = await given('pam');
  const fresh = await pam.server.visitor().signIn('pam');
  pam.server.tell(pam.server.idOf('pam.new@example.com'), { empty: true });
  assert.equal((await press(fresh, '/auth/new', { before: 'pam@example.com', token: tokenOf(await (await fresh.ask('GET', '/auth/new')).text()) })).status, 302);
  await pam.out();
});

test('what the agent of a guest had begun ends when the account changes hands, and not when its owner signs out everywhere', async () => {
  const server = await gateway({ real: true });
  world.person({ id: 'uma', email: 'uma@example.com' });
  const [uma, ben] = [await server.visitor().signIn('uma'), await server.visitor().signIn('ben')];
  const id = server.idOf('uma@example.com');
  await letIn(uma, ben, 'ben@example.com', 'approve');
  const agent = await agentOf(ben, server);
  const ticket = await ticketOf(agent, uma);
  assert.equal(await ticketSays(server, ticket), 200);

  await uma.api('POST', '/auth/sign-out-everywhere');
  assert.equal(await statusOf(uma), 401);
  assert.deepEqual([(await agent.use('status')).status, await ticketSays(server, ticket)], [200, 200]);
  await uma.signIn('uma');
  assert.deepEqual(await people(uma), ['ben@example.com']);

  world.person({ id: 'uma', email: 'uma.new@example.com' });
  await uma.signIn('uma');
  assert.equal(server.whoIs(uma).id, id);
  assert.deepEqual(await people(uma), []);
  assert.equal((await agent.use('status')).status, 401);
  await until(async () => (await ticketSays(server, ticket)) === 410);
});

test('a ticket is over for whoever was taken out also when nothing can be written there', { skip: process.getuid?.() === 0 && 'it runs as root, who writes anywhere' }, async () => {
  const server = await gateway({ real: true });
  const ana = await server.visitor().signIn('ana');
  const folder = join(server.data, 'people', server.idOf('ana@example.com'));
  const agent = await agentOf(ana, server);
  const ticket = await ticketOf(agent, ana);
  assert.equal(await ticketSays(server, ticket), 200);
  chmodSync(folder, 0o500);
  try {
    await ana.api('POST', '/auth/sign-out-everywhere');
    await until(async () => (await ticketSays(server, ticket)) === 410);
  } finally {
    chmodSync(folder, 0o700);
  }
});

test('whoever is taken out while a process is on its way up is out when it answers', async () => {
  const data = mkdtempSync(join(scratch, 'p-'));
  const store = openStore(data);
  const { id } = store.create({ email: 'ana@example.com' });
  store.change(id, (account) => account.agents.push({ id: 'a'.repeat(12), name: 'Codex' }));
  // It takes a while to hear who is in, and writes down each time it does.
  const program = join(data, 'people', id, 'program.mjs');
  mkdirSync(join(data, 'people', id), { recursive: true });
  writeFileSync(program, `
    import { appendFileSync } from 'node:fs';
    import http from 'node:http';
    const server = http.createServer(async (req, res) => {
      let text = '';
      for await (const chunk of req) text += chunk;
      if (req.url === '/api/private/agents') {
        appendFileSync('heard', JSON.parse(text).agents.length + ' ');
        await new Promise((done) => setTimeout(done, 200));
      }
      res.setHeader('content-type', 'application/json');
      res.end('{}');
    });
    server.listen(process.env.OPENADSTUDIO_SOCKET ?? 'panel.sock', () => process.send({ ready: true }));
    process.on('disconnect', () => process.exit(0));
  `);
  const all = createPeople({ data, url: 'http://127.0.0.1:1', keys: serverKeys(randomBytes(32)), store, limits: { full: () => null, take: () => null }, program });
  try {
    const answer = all.callPerson(id, 'GET', '/api/state');
    const heard = () => (existsSync(join(data, 'people', id, 'heard')) ? readFileSync(join(data, 'people', id, 'heard'), 'utf8') : '');
    await until(() => heard() === '1 ');
    store.change(id, (account) => (account.agents = []));
    all.agentsChanged(id);
    assert.equal((await answer).status, 200);
    assert.equal(heard(), '1 0 ');
  } finally {
    await all.close();
  }
});

// ---------------------------------------------------------------- connecting again

test('whoever connects again in the browser they are in keeps what they had, and nobody else does', async () => {
  const server = await gateway({ real: true });
  world.person({ id: 'nia', email: 'nia@example.com' });
  const [nia, ben] = [await server.visitor().signIn('nia'), await server.visitor().signIn('ben')];
  const id = server.idOf('nia@example.com');
  await nia.connectFal('nia');
  await letIn(nia, ben, 'ben@example.com', 'see');
  const agent = await agentOf(nia, server);
  const has = async (who) => [server.whoIs(who)?.id === id, (await who.api('GET', '/api/state')).body.connections?.fal?.connected, (await agent.use('status')).status, await people(who)];

  world.revoke('nia', 'upload-post');
  await nia.signIn('nia');
  assert.deepEqual(await has(nia), [true, true, 200, ['ben@example.com']]);

  // From a browser that is on her ads as a guest of hers, it is somebody else until Upload-Post says who.
  world.revoke('nia', 'upload-post');
  await ben.signIn('nia');
  assert.deepEqual(await has(ben), [true, false, 401, []]);
  assert.equal(await statusOf(nia), 401);
});

test('a browser that was signed out while Upload-Post was asked is not theirs any more', async () => {
  const server = await gateway();
  world.person({ id: 'ona', email: 'ona@example.com' });
  const [phone, laptop] = [await server.visitor().signIn('ona'), await server.visitor().signIn('ona')];
  const id = server.idOf('ona@example.com');
  server.tell(id, { who: null });
  // They sign out everywhere while her process is still being asked whose sign-in it has.
  const { callPerson } = server.people;
  server.people.callPerson = async (...asked) => {
    const answer = await callPerson(...asked);
    if (asked[2] === '/api/private/who') await laptop.api('POST', '/auth/sign-out-everywhere');
    return answer;
  };
  await phone.signIn('ona');
  assert.equal(JSON.parse(readFileSync(join(server.data, 'people', id, 'told.json'), 'utf8')).left, true, 'what it had ended first');
});

test('another account at Upload-Post is another one in any browser', async () => {
  const server = await gateway();
  world.person({ id: 'yan', email: 'yan@example.com', account_id: 'account-1' });
  const yan = await server.visitor().signIn('yan');
  const id = server.idOf('yan@example.com');
  server.tell(id, { who: null });
  world.person({ id: 'yan', email: 'yan@example.com', account_id: 'account-2' });
  await yan.signIn('yan');
  assert.equal(JSON.parse(readFileSync(join(server.data, 'people', id, 'told.json'), 'utf8')).left, true);
});

// ---------------------------------------------------------------- the places there are, and a disk that is full

test('ads keep a place when they were made here, and not when a file that was brought says so', async () => {
  const server = await gateway({ real: true });
  await server.visitor().signIn('ana');
  const id = server.idOf('ana@example.com');
  const folder = join(server.data, 'people', id, 'workspaces', 'default', 'launch');
  mkdirSync(folder, { recursive: true });
  const ends_at = '2099-01-01T00:00:00.000Z';
  const ad = { id: '77', campaign_id: '7', adgroup_id: '8', daily_budget: 10, days: 9, starts_at: '2026-12-01T10:00:00.000Z', ends_at, state: 'running', label: 'One', text: 'One.', url: 'https://canoe.example/' };
  const settings = { mode: 'ad', goal: 'clicks', countries: ['US'], landing_url: 'https://canoe.example/', daily_budget: 10, days: 9 };
  const more = { status: 'live', live_since: '2026-12-01T10:00:00.000Z', created_at: '2026-12-01T10:00:00.000Z', account: { id: 'x1', name: 'Canoe', currency: 'EUR', timezone: 'UTC' }, adgroup: null, campaign: null };
  const files = {
    'launch.json': { ...more, version: 1, id: '0a1b2c', campaign: { id: '7', name: 'Canoe' }, adgroup: { id: '8', ends_at }, settings: { ...settings, hooks: ['one'] }, creatives: {}, ads: { one: ad } },
    'x.json': { ...more, version: 1, network: 'x', id: '3d4e5f', name: 'On X', from: { handle: 'canoe' }, adding: {}, settings: { ...settings, hooks: ['x_one'] }, ads: { x_one: { ...ad, scene: 'one' } } },
  };
  for (const [name, said] of Object.entries(files)) {
    for (const [brought, on] of [[true, false], [false, true]]) {
      writeFileSync(join(folder, name), JSON.stringify({ ...said, brought }));
      assert.equal((await server.people.callPerson(id, 'GET', '/api/panel')).body.ads_on, on, `${name}, brought: ${brought}`);
    }
    rmSync(join(folder, name));
  }
});

test('with nowhere to write when they were last here, whoever is signed in comes in, and whoever is not is told to sign in', { skip: process.getuid?.() === 0 && 'it runs as root, who writes anywhere' }, async () => {
  const server = await gateway();
  const ana = await server.visitor().signIn('ana');
  const age = (days) => server.store.change(server.idOf('ana@example.com'), (account) => Object.assign(account.sessions[0], { created_at: new Date(Date.now() - days * 24 * 3600_000).toISOString(), last_at: new Date(Date.now() - days * 24 * 3600_000).toISOString() }));
  const accounts = join(server.data, 'accounts');
  const full = async (work) => {
    chmodSync(accounts, 0o500);
    try {
      return await work();
    } finally {
      chmodSync(accounts, 0o700);
    }
  };
  age(1);
  assert.deepEqual(await full(async () => [await statusOf(ana), (await ana.api('POST', '/api/test/echo', { off: true })).status]), [200, 200]);
  assert.ok(server.lines.some((line) => /was last here could not be written: EACCES/.test(line)));
  age(181);
  assert.equal(await full(() => statusOf(ana)), 401);
});

// ---------------------------------------------------------------- the way back from Upload-Post

test('whoever comes back from Upload-Post gets in, whatever their browser says of how, and a picture counts for nobody', async () => {
  const server = await gateway();
  const NAVIGATES = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-user': '?1' };
  for (const headers of [NAVIGATES, {}]) {
    const who = server.visitor();
    const consent = new URL((await who.ask('GET', '/auth/upload-post', { headers })).headers.get('location'));
    consent.searchParams.set('as', 'ben');
    const back = (await who.ask('GET', consent.href)).headers.get('location');
    // A page of anybody's shows it as a picture first, or brings it beforehand: nothing of it is used.
    for (const other of [{ ...NAVIGATES, 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' }, { ...NAVIGATES, 'sec-fetch-dest': 'iframe' }, { ...NAVIGATES, 'sec-purpose': 'prefetch' }]) assert.equal((await who.ask('GET', back, { headers: other })).status, 403);
    const answer = await who.ask('GET', back, { headers });
    assert.deepEqual([answer.status, answer.headers.get('location'), server.whoIs(who)?.email], [302, '/', 'ben@example.com']);
  }
  const who = server.visitor();
  for (let i = 0; i < 25; i += 1) await who.ask('GET', `/auth/upload-post/callback?state=${randomBytes(24).toString('base64url')}&code=x`, { headers: { 'sec-fetch-dest': 'image', 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': 'cross-site' } });
  assert.equal((await who.ask('GET', '/auth/upload-post')).status, 302);
});

// ---------------------------------------------------------------- the panel of one's own computer

test('the panel opens through a file of its owner alone, and nothing that is started is told the address', async () => {
  const bin = join(scratch, 'bin');
  mkdirSync(bin);
  // In the place of what opens the browser: it writes down what it is started with.
  const said = join(scratch, 'said');
  for (const name of ['open', 'xdg-open']) writeFileSync(join(bin, name), `#!/bin/sh\nprintf '%s' "$*" > "${said}.tmp" && mv "${said}.tmp" "${said}"\n`, { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  const { startServer } = await import('../server/index.mjs');
  const { openBrowser } = await import('../server/instance.mjs');
  const { createDoor } = await import('../server/security.mjs');
  const app = await startServer({ port: await freePort() });
  const home = process.env.OPENADSTUDIO_HOME;
  const ways = () => readdirSync(home).filter((name) => name.endsWith('.html'));
  const opened = async (address) => {
    rmSync(said, { force: true });
    openBrowser(address);
    await until(() => existsSync(said));
    return readFileSync(said, 'utf8');
  };
  try {
    const address = `${app.address()}#launch`;
    const file = await opened(address);
    assert.deepEqual([file.startsWith(home), /key=/.test(file), statSync(file).mode & 0o777], [true, false, 0o600]);
    assert.equal(/;url=([^"]+)"/.exec(readFileSync(file, 'utf8'))[1], address);

    // A browser that comes from a file shows no cookie on a redirect, so it is answered a page that goes on by itself.
    const first = await fetch(address.split('#')[0], { redirect: 'manual' });
    const text = await first.text();
    assert.equal(first.status, 200);
    const script = /<script>(.+)<\/script>/.exec(text)[1];
    assert.match(script, /^location\.replace\('\/' \+ location\.hash\)$/);
    assert.ok(first.headers.get('content-security-policy').includes(`'sha256-${createHash('sha256').update(script).digest('base64')}'`));
    assert.ok(!text.includes(app.token));
    const cookie = first.headers.get('set-cookie').split(';')[0];
    assert.ok((await (await fetch(`${app.url}/`, { headers: { cookie } })).text()).includes(app.token));
    assert.equal((await fetch(address.split('#')[0])).status, 403, 'it was good once');

    // Any other address and any file are opened as they are.
    assert.equal(await opened(`${app.url}/#yes`), `${app.url}/#yes`);
    assert.equal(ways().length, 1);

    // The panel takes them away a while after, and the ones of a panel that was ended when it starts.
    const door = createDoor(app.port, { ways: 200 });
    assert.deepEqual(ways(), []);
    await opened(door.address());
    assert.equal(ways().length, 1);
    await until(() => !ways().length);
  } finally {
    process.env.PATH = path;
    app.close();
  }
});
