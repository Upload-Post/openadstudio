// The pieces of a person's process that hold the rules of the web version, each alone: what a secret is sealed with, what
// the page may load, how a sign-in is renewed, who may say yes to a question, and what an agent is told of all of it.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, beforeEach, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openadstudio-web-units-'));
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_STORAGE', 'OPENADSTUDIO_HELPER', 'OPENADSTUDIO_CLOUD']) delete process.env[name];
Object.assign(process.env, { OPENADSTUDIO_HOME: dir, OPENADSTUDIO_UPLOAD_POST_MCP: 'https://upload-post.test/mcp', OPENADSTUDIO_FAL_MCP: 'https://fal.test/mcp-relay' });
let answers = {};
let calls = [];
/** Upload-Post as far as switching ads goes; anything else is refused. */
globalThis.fetch = async (url, init = {}) => {
  assert.equal(new URL(url).host, 'upload-post.test', `Went out: ${url}`);
  const reply = (body, headers = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } });
  if (init.method === 'DELETE') return new Response(null, { status: 204 });
  const message = JSON.parse(init.body);
  if (message.method === 'initialize') return reply({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18' } }, { 'mcp-session-id': 's' });
  if (message.method !== 'tools/call') return new Response('', { status: 202 });
  const { action = message.params.name, ...args } = message.params.arguments;
  calls.push({ action, ...args });
  return reply({ jsonrpc: '2.0', id: message.id, result: { structuredContent: { result: { success: true, ...answers[action] } } } });
};

const { cloud, deleteSecret, getSecret, helping, readJson, setSecret, writeJson } = await import('../server/config.mjs');
const { SECURITY_HEADERS, passedOn, securityHeaders } = await import('../server/security.mjs');
const { detectEngines } = await import('../server/engines/index.mjs');
const { falOAuth, uploadPostOAuth } = await import('../server/oauth.mjs');
const { uploadPostWho } = await import('../server/connections.mjs');
const { agentLook, agentStatus, nextFor, runEnd } = await import('../server/agent.mjs');
const { answerAsk, askNow, asksState, createAsk, forgetAsks, refusedToday } = await import('../server/asks.mjs');
const { readLaunch } = await import('../server/launch.mjs');
const { workspaceDir } = await import('../server/workspace.mjs');

const { PATH } = process.env;
const WEB = { OPENADSTUDIO_CLOUD: '1', OPENADSTUDIO_URL: 'https://openadstudio.example/', OPENADSTUDIO_PERSON: '3f9c1a2b7d10', OPENADSTUDIO_KEY: randomBytes(32).toString('base64url'), OPENADSTUDIO_FILES_KEY: randomBytes(32).toString('base64url') };
beforeEach(() => {
  Object.assign(process.env, WEB, { PATH });
  calls = [];
  answers = {};
});
afterEach(() => {
  for (const name of [...Object.keys(WEB), 'OPENADSTUDIO_HELPER', 'OPENADSTUDIO_STORAGE', 'OPENADSTUDIO_R2_ENDPOINT', 'OPENADSTUDIO_R2_BUCKET', 'OPENADSTUDIO_R2_KEY_ID', 'OPENADSTUDIO_R2_SECRET', 'UPLOAD_POST_API_KEY']) delete process.env[name];
  rmSync(join(dir, 'secrets.json'), { force: true });
  forgetAsks();
});
after(() => rmSync(dir, { recursive: true, force: true }));

// ------------------------------------------------------------ what it is, and its secrets

test('a process knows whether it is a person’s on the web, the helper, or the panel of always', () => {
  assert.deepEqual(cloud(), { url: 'https://openadstudio.example', person: '3f9c1a2b7d10' });
  assert.equal(helping(), false);
  delete process.env.OPENADSTUDIO_CLOUD;
  assert.equal(cloud(), null);
  process.env.OPENADSTUDIO_HELPER = '1';
  assert.equal(helping(), true);
});

test('a secret is sealed for one person and one name, and what does not open is as if it were not there', () => {
  setSecret('fal_oauth', 'the grant');
  assert.deepEqual(getSecret('fal_oauth'), { value: 'the grant', source: 'stored' });
  const file = join(dir, 'secrets.json');
  const written = readFileSync(file, 'utf8');
  const { fal_oauth: sealed } = JSON.parse(written);
  assert.match(sealed, /^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
  assert.ok(!written.includes('the grant'));
  // The same twice is not written alike, so nobody can tell that two people have the same.
  setSecret('fal_oauth', 'the grant');
  assert.notEqual(readJson(file).fal_oauth, sealed);

  // Moved to another name, another person's, another key, or changed: it does not open, and reading it changes nothing.
  const [version, iv, tag, data] = sealed.split('.');
  for (const [name, value] of [['upload_post_oauth', sealed], ['fal_oauth', [version, iv, tag, `${data.slice(0, -2)}AA`].join('.')], ['fal_oauth', [version, iv, tag.slice(0, 8), data].join('.')], ['fal_oauth', 'in the clear'], ['fal_oauth', 'v1..']]) {
    writeJson(file, { [name]: value });
    assert.equal(getSecret(name), null, `${name} ${value.slice(0, 12)}`);
    assert.deepEqual(readJson(file), { [name]: value });
  }
  writeJson(file, { fal_oauth: sealed });
  process.env.OPENADSTUDIO_PERSON = 'aaaaaaaaaaaa';
  assert.equal(getSecret('fal_oauth'), null);
  process.env.OPENADSTUDIO_PERSON = WEB.OPENADSTUDIO_PERSON;
  process.env.OPENADSTUDIO_KEY = randomBytes(32).toString('base64url');
  assert.equal(getSecret('fal_oauth'), null);
  process.env.OPENADSTUDIO_KEY = 'short';
  assert.throws(() => setSecret('fal_oauth', 'x'), /OPENADSTUDIO_KEY/);
});

test('the environment of the server is nobody’s, nor is the one of whoever runs the helper', () => {
  process.env.UPLOAD_POST_API_KEY = 'of whoever runs the server';
  assert.equal(getSecret('upload_post_api_key'), null);
  delete process.env.OPENADSTUDIO_CLOUD;
  assert.deepEqual(getSecret('upload_post_api_key'), { value: 'of whoever runs the server', source: 'env' }, 'the local panel goes on as before');
  process.env.OPENADSTUDIO_HELPER = '1';
  assert.equal(getSecret('upload_post_api_key'), null);
  assert.throws(() => setSecret('x', 'y'), /helper keeps no key/);
});

test('in the web version no program is looked for, let alone started', async () => {
  process.env.PATH = '';
  assert.deepEqual(await detectEngines({ refresh: true }), []);
});

// ------------------------------------------------------------ the page

test('the page may load pictures and videos from the bucket, and nothing else from anywhere', () => {
  assert.equal(securityHeaders(), SECURITY_HEADERS, 'with the files on the disk, the policy of always');
  Object.assign(process.env, { OPENADSTUDIO_STORAGE: 'r2', OPENADSTUDIO_R2_ENDPOINT: 'https://acc.r2.cloudflarestorage.com', OPENADSTUDIO_R2_BUCKET: 'openads', OPENADSTUDIO_R2_KEY_ID: 'k', OPENADSTUDIO_R2_SECRET: 's' });
  const policy = securityHeaders()['Content-Security-Policy'];
  const parts = Object.fromEntries(policy.split(';').map((part) => part.trim().split(/ (.*)/, 2)));
  for (const [name, value] of Object.entries(parts)) assert.equal(/r2\.cloudflarestorage\.com/.test(value), ['img-src', 'media-src'].includes(name), `${name} ${value}`);
  delete process.env.OPENADSTUDIO_CLOUD;
  assert.equal(securityHeaders(), SECURITY_HEADERS);
});

test('a request the gateway passed on needs the token of this start, and no other page behind it', () => {
  const token = 'a'.repeat(64);
  const from = (headers) => passedOn({ headers: { 'x-openads-token': token, ...headers } }, token);
  assert.equal(from({}), true);
  assert.equal(from({ origin: 'https://openadstudio.example' }), true);
  for (const headers of [{ origin: 'https://evil.example' }, { origin: 'null' }, { origin: 'http://openadstudio.example' }, { 'x-openads-token': 'b'.repeat(64) }, { 'x-openads-token': undefined }]) assert.equal(from(headers), false, JSON.stringify(headers));
});

// ------------------------------------------------------------ sign-ins

const META = { issuer: 'https://fal.test', authorization_endpoint: 'https://fal.test/authorize', token_endpoint: 'https://fal.test/token', registration_endpoint: 'https://fal.test/register', revocation_endpoint: 'https://fal.test/revoke', code_challenge_methods_supported: ['S256'], client_id_metadata_document_supported: true };
/** fal's sign-in. `token(form, turn)` answers a renewal; whatever it throws is a connection that broke. */
function signInServer(token, meta = META) {
  const asked = [];
  const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  const fetchImpl = async (url, init = {}) => {
    const { pathname } = new URL(url);
    const form = typeof init.body === 'string' && !init.body.startsWith('{') ? Object.fromEntries(new URLSearchParams(init.body)) : init.body ? JSON.parse(init.body) : null;
    asked.push({ pathname, form });
    if (pathname.startsWith('/.well-known/oauth-protected-resource')) return json({ resource: 'https://fal.test/mcp-relay', authorization_servers: ['https://fal.test'] });
    if (pathname === '/.well-known/oauth-authorization-server') return json(meta);
    if (pathname === '/register') return json({ client_id: 'registered' }, 201);
    if (pathname === '/revoke') return json({});
    if (pathname === '/token') {
      const [body, status = 200, headers] = await token(form, asked.filter((call) => call.pathname === '/token').length);
      return json(body, status, headers);
    }
    return json({}, 404);
  };
  return { asked, fetchImpl, turns: () => asked.filter((call) => call.pathname === '/token').length, revoked: () => asked.filter((call) => call.pathname === '/revoke').map((call) => call.form.token) };
}
const grant = (more = {}) => ({ access_token: 'access-1', refresh_token: 'refresh-1', expires_at: Date.now() - 1000, issued_at: Date.now() - 300_000, client_id: 'client', token: 'https://fal.test/token', revocation: 'https://fal.test/revoke', ...more });
const held = () => JSON.parse(getSecret('fal_oauth')?.value ?? 'null');

test('a sign-in comes back to the public address, says who it is with its document, and outlives this process', async () => {
  const service = signInServer(() => [{ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 300 }]);
  const url = new URL(await falOAuth.beginSignIn({ port: 80, fetchImpl: service.fetchImpl }));
  assert.equal(url.searchParams.get('redirect_uri'), 'https://openadstudio.example/oauth/fal/callback');
  assert.equal(url.searchParams.get('client_id'), 'https://openadstudio.example/oauth/client.json');
  assert.equal(service.asked.some((call) => call.pathname === '/register'), false);
  assert.equal(falOAuth.busy(), true, 'not the moment to put this process to sleep');
  // The state is written down, sealed: the process that answers the way back may be another.
  const written = readFileSync(join(dir, 'secrets.json'), 'utf8');
  assert.ok(!written.includes(url.searchParams.get('state')));
  assert.ok(getSecret('fal_oauth_begun').value.includes(url.searchParams.get('state')));
  await falOAuth.finishSignIn({ state: url.searchParams.get('state'), code: 'the-code', fetchImpl: service.fetchImpl });
  assert.equal(held().refresh_token, 'refresh-1');
  assert.equal(getSecret('fal_oauth_begun'), null, 'one use');
  await assert.rejects(falOAuth.finishSignIn({ state: url.searchParams.get('state'), code: 'the-code', fetchImpl: service.fetchImpl }), /expired/);

  // On plain http, which only a computer of one's own has, there is no document to show: it is registered.
  process.env.OPENADSTUDIO_URL = 'http://127.0.0.1:47000';
  const plain = signInServer(() => [{}]);
  const at = new URL(await falOAuth.beginSignIn({ port: 80, fetchImpl: plain.fetchImpl }));
  assert.deepEqual([at.searchParams.get('client_id'), at.searchParams.get('redirect_uri')], ['registered', 'http://127.0.0.1:47000/oauth/fal/callback']);
  falOAuth.cancelSignIn(at.searchParams.get('state'));
  assert.equal(falOAuth.busy(), false);
});

test('a renewal is one however many ask, is written before it is used, and is asked again when its answer was lost', async () => {
  setSecret('fal_oauth', JSON.stringify(grant()));
  const service = signInServer(async (form, turn) => {
    if (turn === 1) throw new TypeError('fetch failed');
    await new Promise((resolve) => setTimeout(resolve, 30));
    return [{ access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 300 }];
  });
  const waiting = [1, 2, 3].map(() => falOAuth.accessToken({ fetchImpl: service.fetchImpl }));
  assert.equal(falOAuth.renewing(), true);
  assert.deepEqual(await Promise.all(waiting), ['access-2', 'access-2', 'access-2']);
  assert.equal(held().refresh_token, 'refresh-2');
  assert.deepEqual(service.asked.map((call) => call.form.refresh_token), ['refresh-1', 'refresh-1'], 'the same one, soon: the service has the pair it brought');
  assert.equal(falOAuth.renewing(), false);
});

test('a service that is not well never costs a sign-in; one that says it is over does', async () => {
  for (const [body, status, headers] of [[{ error: 'temporarily_unavailable' }, 503, { 'retry-after': '0' }], [{}, 502], [{ error: 'slow_down' }, 429, { 'retry-after': '0' }], [{ error: 'invalid_request' }, 400], ['', 401]]) {
    setSecret('fal_oauth', JSON.stringify(grant()));
    const service = signInServer(() => [body, status, headers]);
    await assert.rejects(falOAuth.accessToken({ fetchImpl: service.fetchImpl }), /could not renew the connection|Could not reach fal/);
    assert.equal(held().refresh_token, 'refresh-1', `${status}`);
    const how = await falOAuth.health({ fetchImpl: service.fetchImpl, retryMs: 0 });
    assert.deepEqual([how.connected, how.ok], [true, false]);
  }
  const over = signInServer(() => [{ error: 'invalid_grant' }, 400]);
  await assert.rejects(falOAuth.accessToken({ fetchImpl: over.fetchImpl }), /needs to be connected again/);
  assert.equal(held(), null);
  assert.equal(over.turns(), 1);
});

test('signed out or in again while a renewal was on its way: what it brought is let go', async () => {
  setSecret('fal_oauth', JSON.stringify(grant()));
  let answer;
  const service = signInServer(() => new Promise((resolve) => (answer = () => resolve([{ access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 300 }]))));
  const renewing = falOAuth.accessToken({ fetchImpl: service.fetchImpl });
  while (!answer) await new Promise((resolve) => setTimeout(resolve, 5));
  await falOAuth.signOut({ fetchImpl: service.fetchImpl });
  answer();
  await assert.rejects(renewing, /connected again meanwhile/);
  assert.equal(held(), null);
  assert.deepEqual(service.revoked(), ['refresh-1', 'refresh-2']);
});

test('the sign-in the gateway hands over takes the place of the one there was, which ends only then', async () => {
  setSecret('fal_oauth', JSON.stringify(grant()));
  let kept = null;
  const service = signInServer(() => [{}]);
  const watched = async (url, init) => {
    if (new URL(url).pathname === '/revoke') kept = held().refresh_token;
    return service.fetchImpl(url, init);
  };
  await falOAuth.keep(grant({ refresh_token: 'refresh-9' }), { fetchImpl: watched });
  assert.deepEqual([held().refresh_token, kept, service.revoked()], ['refresh-9', 'refresh-9', ['refresh-1']]);
  for (const bad of [null, {}, grant({ refresh_token: '' }), grant({ token: 'http://evil.example/token' }), grant({ expires_at: 'soon' })]) await assert.rejects(falOAuth.keep(bad, { fetchImpl: watched }));
  assert.equal(held().refresh_token, 'refresh-9');
});

test('whose a sign-in is is what Upload-Post says of it, and a token it does not take is not one that did not answer', async () => {
  answers.get_account_info = { email: 'Ana@Example.com', plan: 'professional' };
  assert.deepEqual(await uploadPostWho('token'), { email: 'Ana@Example.com', plan: 'professional' });
  // Upload-Post tells two accounts apart by a space: one with it does not come in as the one without.
  answers.get_account_info = { email: ' Ana@Example.com ', plan: 'professional' };
  await assert.rejects(uploadPostWho('token'), /unexpected/);
  await assert.rejects(uploadPostWho('token', { fetchImpl: async () => new Response('', { status: 401 }) }), (error) => error.status === 401);
  await assert.rejects(uploadPostWho('token', { fetchImpl: async () => new Response('', { status: 503 }) }), (error) => error.status !== 401);
  answers.get_account_info = { plan: 'free' };
  await assert.rejects(uploadPostWho('token'), /unexpected/);
  assert.equal(typeof uploadPostOAuth.begin, 'function');
});

// ------------------------------------------------------------ questions

const HOUR = 3_600_000;
const at = (hours) => new Date(Date.now() + hours * HOUR).toISOString();
const midnight = (days) => new Date(Date.parse(new Date().toISOString().slice(0, 10)) + days * 24 * HOUR).toISOString();
/** Two ads of one ad group that spend from the same budget: one runs, the other is off. And one off with a budget of its own. */
function seedAds() {
  setSecret('upload_post_api_key', 'test-key');
  const ad = (id, label, more) => [id, { id: `9${id.length}`, name: id, label, state: 'running', campaign_id: '7701', adgroup_id: '8801', daily_budget: 20, days: 4, ends_at: midnight(4), ...more }];
  writeJson(join(workspaceDir(), 'launch', 'launch.json'), {
    version: 1, id: 'aaaaaa', created_at: at(-90), plan_hash: 'old', pattern_id: null, name: 'Calm',
    settings: { mode: 'ad', goal: 'signups', profile: null, advertiser_id: '7000001', identity_id: 'acme', countries: ['US'], daily_budget: 20, days: 4, landing_url: 'https://acme.example/', hooks: ['dinner', 'vows', 'chairs'], ad_text: 'Start free.', pixel_id: '60000001', languages: ['en'] },
    account: { id: '7000001', name: 'Acme', currency: 'EUR', timezone: null }, identity: { id: 'acme', type: 'BC_AUTH_TT', name: 'Acme', bc: '1' },
    posts: {}, creatives: {}, campaign: { id: '7701', name: 'c', smart: true }, adgroup: { id: '8801', name: 'g', ends_at: midnight(4) },
    ads: Object.fromEntries([ad('dinner', 'Dinner'), ad('vows', 'Wedding Vows', { state: 'paused', off: true, off_at: at(-40) }), ad('chairs', 'The chair', { state: 'paused', off: true, off_at: at(-40), campaign_id: '7702', adgroup_id: '8802', ends_at: midnight(2) })]),
    status: 'live', step: 'Running', error: null, live_since: at(-80), videos: {}, checked_at: at(0), updated_at: at(0),
  });
}

test('an ad that adds nothing to the budget is asked about too: an agent turns none on by itself', async () => {
  seedAds();
  const { ask, files } = await createAsk({ what: 'turn_on', hook: 'vows' }, { by: 'Claude Code' });
  assert.deepEqual([ask.what, ask.amount, ask.currency, ask.yes, ask.hooks, files], ['turn_on', 0, null, 'Yes, turn it on', ['vows'], []]);
  assert.match(ask.line, /It spends from the budget of the ad beside it: nothing is added\./);
  assert.deepEqual(calls, []);
  answers.smart_plus_list_adgroups = { adgroups: [{ adgroup_id: '8801' }, { adgroup_id: '8802' }] };
  const yes = await answerAsk(ask.id, { approve: true, amount: 0 });
  assert.equal(yes.done, true, JSON.stringify(yes));
  assert.equal(readLaunch().ads.vows.off, undefined);
  assert.equal(askNow(ask.id).answer, 'yes');

  // The local panel turns it on when it is asked to, as before: there the agent is at the computer of who it talks to.
  delete process.env.OPENADSTUDIO_CLOUD;
  process.env.UPLOAD_POST_API_KEY = 'test-key';
  forgetAsks();
  seedAds();
  const now = await createAsk({ what: 'turn_on', hook: 'vows' }, { by: 'Claude Code' });
  assert.equal(now.ask, undefined);
  assert.match(now.text, /“Wedding Vows” is on/);
});

test('a question is there for the process that comes next, with how the others ended and what they said no to', async () => {
  seedAds();
  const first = (await createAsk({ what: 'turn_on', hook: 'chairs' }, { by: 'Codex' })).ask;
  assert.equal(first.amount, 40);
  assert.deepEqual(askNow(first.id), { id: first.id, what: 'turn_on', title: first.title, answer: null, text: null, run: null, next: null });
  // The same thing asked again in other terms takes its place, and whoever asked is told which one it is now.
  const second = (await createAsk({ what: 'turn_on', hook: 'chairs', days: 3 }, { by: 'Codex' })).ask;
  assert.notEqual(second.id, first.id);
  assert.deepEqual([askNow(first.id).answer, askNow(first.id).next], ['gone', second.id]);
  await answerAsk(second.id, { approve: false });
  const third = (await createAsk({ what: 'turn_on_all' }, { by: 'Codex' }).catch((error) => ({ error }))).error;
  assert.match(third.message, /are on already|turned off by itself/);
  const last = (await createAsk({ what: 'turn_on', hook: 'vows' }, { by: 'Codex' })).ask;

  forgetAsks();
  assert.deepEqual(asksState().map(({ id }) => id), [last.id]);
  assert.deepEqual([askNow(second.id).answer, askNow(first.id).next], ['no', second.id]);
  assert.deepEqual(refusedToday().map(({ what, hooks }) => [what, hooks]), [['turn_on', ['chairs']]]);
  await assert.rejects(createAsk({ what: 'turn_on', hook: 'chairs', days: 3 }, { by: 'Codex' }), /said no to this less than half an hour ago/, 'the process that comes next holds it back too');
  assert.throws(() => askNow('0'.repeat(12)), /no question with that id/);
  // In the local panel nothing of this is written: its questions live in memory.
  delete process.env.OPENADSTUDIO_CLOUD;
  rmSync(join(dir, 'asks.json'));
  forgetAsks();
  process.env.UPLOAD_POST_API_KEY = 'test-key';
  await createAsk({ what: 'turn_on', hook: 'chairs' }, { by: 'Codex' });
  assert.equal(readJson(join(dir, 'asks.json')), null);
});

// ------------------------------------------------------------ what an agent is told

const HELPER = { seen_at: at(0), version: '0.1.0', system: 'macOS', ffmpeg: '9.1', whisper: true, chrome: true };
const web = (more = {}) => ({ url: 'https://openadstudio.example', email: 'ana@example.com', storage: 'disk', agents: [], helper: HELPER, least_helper: '0.1.0', ...more });
const KNOWN = { inputs: { url: 'https://acme.example/', market: 'United States', language: 'English' }, business: { name: 'Acme' }, competitors: [{ id: 'rival', name: 'Rival', status: 'confirmed' }], ads: [{ id: 'x' }], patterns: { patterns: [{ id: 'p' }] }, tests: [{ pattern_id: 'p' }] };
const STATE = {
  cloud: web(), requests: [], businesses: [], workspace: KNOWN,
  creative: { plan: null, tools: { ok: false, problem: 'ffmpeg is not here' }, videos: [], to_finish: [] },
  launch: { launch: null, ads: {}, waiting: [], add: {}, videos: [] }, results: { results: null, decision: null, review: null },
  connections: { engine: null, engines: [], fal: { connected: true }, upload_post: { connected: true } }, judge: null, chat: null, runs: [], active_run: null, asks: [],
};
const WRITTEN = { ...STATE.creative, plan: { kind: 'acted', hooks: [{ id: 'boat', name: 'The boat' }] }, problems: [], films: { boat: { filmed: false, usd: 3.04, sketch: true } }, estimate: { adds: { boat: { usd: 3.04 } } } };
const FILMED = { ...WRITTEN, films: { boat: { filmed: true, sketch: true } }, to_finish: ['boat'] };
const failed = (task, error) => ({ id: `r-${task}`, task, title: 'Finish', status: 'failed', outside: true, engine: 'agent', error, started_at: at(-1), finished_at: at(-1) });

test('what comes next on the web, with the exact call', () => {
  const next = (over) => nextFor({ ...STATE, ...over });
  // Neither ffmpeg here nor an engine to choose is in the way of anything.
  assert.equal(next({}).call, 'work {"what":"write_scenes"}');
  // What they asked for on the page goes before everything, a film to finish too.
  const asked = next({ creative: FILMED, requests: [{ id: 'a', task: 'revise-creatives', title: 'Changes', words: 'Make her laugh', at: at(0) }] });
  assert.equal(asked.call, 'work {"what":"change_scenes","asked":true}');
  assert.match(asked.say, /^They asked for this on the dashboard and are waiting for you to do it: Changes, in these words: “Make her laugh”/);
  assert.match(next({ requests: [{ id: 'a', task: 'research-ads', title: 'Winning ads', words: null, at: at(0) }] }).say, /opens the ad libraries in their browser: tell them first/);
  assert.equal(next({ requests: [{ id: 'a', task: 'finish-creatives', title: 'Finish', words: null, at: at(0) }] }).call, 'work {"what":"finish","asked":true}');

  assert.equal(next({ creative: FILMED }).call, 'work {"what":"finish"}');
  assert.match(next({ creative: FILMED, runs: [failed('finish-creatives', 'The words could not be heard')] }).say, /^The last try failed: The words could not be heard\. “The boat” is filmed/);
  assert.match(next({ creative: FILMED, runs: [failed('finish-creatives', 'x'), failed('finish-creatives', 'x')] }).say, /failed twice.*try again once they say so.*not lost/);
  assert.equal(next({ creative: FILMED, cloud: web({ helper: { ...HELPER, ffmpeg: null } }) }).call, 'the tool doctor of openadstudio-helper');

  assert.equal(next({ creative: WRITTEN }).call, 'film {"scenes":["boat"]}');
  assert.match(next({ creative: WRITTEN }).say, /look \{"what":"scene","id":"boat"\} says where they can see it/);
  assert.equal(next({ creative: { ...WRITTEN, films: { boat: { ...WRITTEN.films.boat, sketch: false } } } }).call, 'work {"what":"finish"}', 'nobody pays for what they cannot see');
  assert.equal(next({ creative: { ...WRITTEN, films: { boat: { ...WRITTEN.films.boat, held: true } } } }).call, 'status', 'one fal has comes by itself');
  assert.equal(next({ creative: WRITTEN, connections: { ...STATE.connections, fal: { connected: false } } }).call, 'dashboard {"page":"connections"}');

  const question = { id: '0123456789ab', title: 'Film “The boat”', line: 'About $3.04.', amount: 4, currency: 'USD' };
  const waits = next({ creative: WRITTEN, asks: [question] });
  assert.equal(waits.call, 'wait {"question":"0123456789ab"}');
  assert.match(waits.say, /up to \$4\. Nothing happens until they answer it at https:\/\/openadstudio\.example\/#yes: ask them to open it$/);
  // Its own work is not something to wait for.
  const mine = next({ active_run: { id: 'r-1', title: 'Changes', outside: true, agent: 'Codex', started_at: at(-1) } });
  assert.match(mine.say, /was begun by Codex, 60 minutes ago.*If you have its ticket, go on with it/);
  assert.equal(mine.call, 'stop {"run":"r-1"}');
  assert.equal(next({ active_run: { id: 'r-2', title: 'Videos', task: 'make-creatives', started_at: at(0) } }).call, 'wait {"run":"r-2"}');
});

test('the status says how the helper is, by which clock, and what waits elsewhere', () => {
  const said = (over = {}) => agentStatus({ ...STATE, ...over }, { url: 'https://openadstudio.example' }).text;
  assert.doesNotMatch(said(), /helper/);
  assert.match(said({ cloud: web({ helper: null }) }), /openadstudio-helper.*has not been heard of yet/);
  assert.match(said({ cloud: web({ least_helper: '0.10.0', helper: { ...HELPER, version: '0.9.2' } }) }), /Their openadstudio-helper is 0\.9\.2 and has to be 0\.10\.0 or newer/);
  assert.doesNotMatch(said({ cloud: web({ least_helper: '0.9.2', helper: { ...HELPER, version: '0.10.0' } }) }), /has to be/);
  assert.match(said({ cloud: web({ helper: { ...HELPER, ffmpeg: null } }) }), /no ffmpeg that can draw and cut/);
  assert.match(said({ elsewhere: [{ id: 'b', title: 'Ad plan', business: { id: 'paddle-example', name: 'Paddle' } }] }), /something in another business, “Paddle”: Ad plan\..*business \{"action":"open","id":"paddle-example"\}/);
  assert.match(said({ active_run: { id: 'r-1', title: 'Changes', outside: true, agent: 'Codex', started_at: at(0) } }), /At work: Changes, run r-1, since .* UTC/);
});

test('what they would pay for one is said in the money of their ad account, and with no currency until somebody said which', () => {
  const counts = (connections) => /^What counts: .*$/m.exec(agentStatus({ ...STATE, connections: { ...STATE.connections, ...connections }, conversion: { chosen: true, kind: 'purchase', most: 25 } }).text)[0];
  assert.match(counts({ upload_post: { connected: true } }), /They would pay 25 \(in the currency of their ad account\) for one at most$/);
  assert.match(counts({ upload_post: { connected: true, tiktok_currency: 'MXN' } }), /They would pay (?:MX\$|MXN\s?)25 for one at most$/);
});

test('what a filming cut short by a restart cost is told as it is: it is paid once its film comes', () => {
  const cut = { ...failed('make-creatives', 'OpenAdStudio was restarted while fal was filming.'), title: 'Videos', outside: undefined, engine: 'openads', spend_usd: null };
  const said = (creative) => /The last work failed\. (.*)/.exec(agentStatus({ ...STATE, runs: [cut], creative }).text)[1];
  const make = { started_at: cut.started_at, spent_usd: 0 };
  assert.equal(said({ ...WRITTEN, films: { boat: { ...WRITTEN.films.boat, held: true } }, production: make }), 'Videos failed: OpenAdStudio was restarted while fal was filming. fal may still charge for the film it was making. It comes by itself, and it is not paid twice.');
  assert.equal(said({ ...FILMED, production: { ...make, spent_usd: 3.04 } }), 'Videos failed: OpenAdStudio was restarted while fal was filming. $3.04 was paid to fal, and what was filmed is kept.');
  // What another make paid is not of this one.
  assert.match(said({ ...FILMED, production: { started_at: at(0), spent_usd: 3.04 } }), /Nothing was paid\.$/);
  // In the local panel a run is told by what it wrote down itself.
  assert.match(runEnd(cut, { creative: { ...FILMED, production: { ...make, spent_usd: 3.04 } } }), /Nothing was paid\.$/);
});

test('a scene is looked at by its addresses, never by a path', () => {
  const creative = { ...WRITTEN, out_dir: '/srv/people/x/creative/out', drafts: { boat: { current: true } }, plan: { ...WRITTEN.plan, hooks: [{ id: 'boat', name: 'The boat', lines: [], say: 'Hello' }] } };
  const text = agentLook({ ...STATE, creative }, 'scene', 'boat', { links: { free_sketch: 'https://openadstudio.example/files/abc' } });
  assert.match(text, /can be seen at:\n {2}free sketch: https:\/\/openadstudio\.example\/files\/abc/);
  assert.doesNotMatch(text, /\/srv\/people/);
  assert.match(agentLook(STATE, 'connections'), /helper on their computer:\n {2}version: 0\.1\.0/);
});
