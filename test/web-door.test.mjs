// The door of the web version (docs/web.md, "Agents sign in"): how somebody's Claude Code or Codex gets in, and what a
// stranger tries. The server is a real one, on loopback, with the gateway's own store and keys; the browser and the
// person's process are stand-ins.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, beforeEach, mock, test } from 'node:test';

const scratch = mkdtempSync(join(tmpdir(), 'openads-door-'));
Object.assign(process.env, { HOME: scratch, OPENADSTUDIO_HOME: join(scratch, 'home') });
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY']) delete process.env[name];
globalThis.fetch = async (address) => {
  throw new Error(`Nothing goes out from a test: ${address}`);
};

const { createDoor } = await import('../server/cloud/agent-auth.mjs');
const { openStore } = await import('../server/cloud/store.mjs');
const { serverKeys } = await import('../server/cloud/keys.mjs');

const CLAUDE = 'https://claude.ai/oauth/claude-code-client-metadata';
const CODEX = 'https://chatgpt.com/oauth/codex/client.json';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** What the server wrote in its log during the tests: looked over at the end for what must never be in it. */
const written = [];
for (const name of ['log', 'warn', 'error']) mock.method(console, name, (...words) => written.push(words.join(' ')));

let count = 0;
let on;

/** A server with a door, two people on file, and what was asked of their processes. */
async function open({ callPerson, folder = join(scratch, `data-${(count += 1)}`), waitMs = 50, changes } = {}) {
  const server = http.createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}`;
  const store = openStore(folder);
  const keys = serverKeys(Buffer.alloc(32, 7));
  const person = (email) => store.byEmail(email) ?? store.create({ email });
  const [ana, ben] = [person('ana@example.com'), person('ben@example.com')];
  for (const account of [ana, ben]) store.change(account.id, (next) => (next.sessions = [{ hash: `browser of ${account.id}` }]));
  const calls = [];
  const signedIn = [];
  // A browser that is signed in: its cookie says whose it is, and the page's token is worked out from it, as the gateway does.
  const sessionOf = (req) => {
    const who = /openadstudio=(\w+)/.exec(req.headers.cookie ?? '')?.[1];
    const account = who && store.byEmail(`${who}@example.com`);
    return account && !account.blocked ? { person: account.id, email: account.email, token: pageOf(who), hash: `browser of ${account.id}`, on: { person: account.id, email: account.email, guest: null } } : null;
  };
  const door = createDoor({
    url,
    store,
    keys,
    sessionOf,
    signInFirst(_req, res, address) {
      signedIn.push(`${address.pathname}${address.search}`);
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('Sign in first');
    },
    async callPerson(id, method, path, body, options) {
      calls.push({ id, method, path, body, headers: options?.headers });
      return callPerson ? callPerson(id, method, path, body, options) : { status: 200, body: { text: `All is well for ${id}.`, business: 'default' } };
    },
    log: (req, id) => (req.person = id),
    waitMs,
    changes,
  });
  server.on('request', (req, res) => {
    const address = new URL(req.url, url);
    if (door.handles(address.pathname)) return door.handle(req, res, address);
    res.writeHead(404);
    return res.end();
  });
  return { url, server, store, ana, ben, calls, signedIn, folder, close: () => new Promise((done) => server.close(done) && server.closeAllConnections()) };
}
const pageOf = (who) => `page-token-of-${who}`;

beforeEach(async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-23T10:00:00Z') });
  on = await open();
});
afterEach(async () => {
  await on.close();
  mock.timers.reset();
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** One request as it is: `{ status, headers, text, json }`. Redirects are not followed. */
function ask(method, path, { headers = {}, body = null, form = null, json = null } = {}) {
  const sent = form ? String(new URLSearchParams(form)) : json !== null ? JSON.stringify(json) : body;
  const type = form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : json !== null ? { 'Content-Type': 'application/json' } : {};
  return new Promise((resolve, reject) => {
    const req = http.request(`${on.url}${path}`, { method, headers: { ...type, ...(sent === null ? {} : { 'Content-Length': Buffer.byteLength(sent) }), ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString();
        const isJson = /json/.test(res.headers['content-type'] ?? '');
        resolve({ status: res.statusCode, headers: res.headers, text, json: isJson ? JSON.parse(text) : null });
      });
    });
    req.on('error', reject);
    req.end(sent ?? undefined);
  });
}

// ------------------------------------------------------------------- a program that signs in

const challengeOf = (verifier) => createHash('sha256').update(verifier).digest('base64url');
const program = ({ client_id = CLAUDE, redirect_uri = 'http://localhost:52001/callback' } = {}) => ({ client_id, redirect_uri, verifier: randomBytes(32).toString('base64url'), state: randomBytes(16).toString('base64url') });
const askedBy = (one, extra = {}) => ({ response_type: 'code', client_id: one.client_id, redirect_uri: one.redirect_uri, state: one.state, code_challenge: challengeOf(one.verifier), code_challenge_method: 'S256', resource: `${on.url}/mcp`, scope: 'openadstudio offline_access', ...extra });
const authorizePath = (fields) => `/oauth/authorize?${new URLSearchParams(fields)}`;
/** The fields of the form on our page, as a browser sends them. */
const formIn = (page) => Object.fromEntries([...page.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map(([, name, value]) => [name, value.replace(/&#(\d+);/g, (_all, code) => String.fromCharCode(code))]));
const browser = (who) => ({ headers: { Cookie: `openadstudio=${who}`, Origin: on.url } });

/** The browser half: opens the address, reads the page and answers it. Gives the address it is sent back to. */
async function answerPage(one, { who = 'ana', answer = 'yes', extra = {} } = {}) {
  const page = await ask('GET', authorizePath(askedBy(one, extra)), browser(who));
  assert.equal(page.status, 200, page.text);
  const said = await ask('POST', '/oauth/authorize', { ...browser(who), form: { ...formIn(page.text), answer } });
  assert.equal(said.status, 303, said.text);
  return new URL(said.headers.location);
}
const codeFor = async (one, options) => (await answerPage(one, options)).searchParams.get('code');
const exchange = (one, code, extra = {}) => ask('POST', '/oauth/token', { form: { grant_type: 'authorization_code', code, redirect_uri: one.redirect_uri, client_id: one.client_id, code_verifier: one.verifier, resource: `${on.url}/mcp`, ...extra } });
const renew = (refresh, extra = {}) => ask('POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: refresh, client_id: CLAUDE, ...extra } });
/** The whole of it: a program that ends with its tokens. */
async function signIn(options = {}) {
  const one = program(options);
  const { status, json } = await exchange(one, await codeFor(one, options));
  assert.equal(status, 200, JSON.stringify(json));
  return { ...json, one };
}

const say = (token, message, headers = {}) => ask('POST', '/mcp', { json: { jsonrpc: '2.0', id: 1, ...message }, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers } });
const opens = async (token) => (await say(token, { method: 'ping' })).status === 200;
const agentsOf = (who = 'ana') => on.store.byEmail(`${who}@example.com`).agents;

// ------------------------------------------------------------------- what the programs read first

test('with no token, /mcp says where to sign in, and both documents say how', async () => {
  const refused = await say(null, { method: 'initialize' });
  assert.equal(refused.status, 401);
  assert.equal(refused.headers['www-authenticate'], `Bearer resource_metadata="${on.url}/.well-known/oauth-protected-resource/mcp", scope="openadstudio"`);

  for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
    const { status, json } = await ask('GET', path);
    assert.equal(status, 200);
    assert.deepEqual([json.resource, json.authorization_servers, json.scopes_supported], [`${on.url}/mcp`, [on.url], ['openadstudio']]);
  }
  const { json: server } = await ask('GET', '/.well-known/oauth-authorization-server');
  assert.equal(server.issuer, on.url);
  assert.deepEqual(server.code_challenge_methods_supported, ['S256']);
  assert.deepEqual(server.token_endpoint_auth_methods_supported, ['none']);
  assert.deepEqual(server.scopes_supported, ['openadstudio', 'offline_access']);
  assert.equal(server.client_id_metadata_document_supported, true);
  assert.equal(server.authorization_response_iss_parameter_supported, true);
  for (const name of ['authorization_endpoint', 'token_endpoint', 'registration_endpoint', 'revocation_endpoint']) assert.ok(server[name].startsWith(`${on.url}/oauth/`), name);
  // One that is not there is not there: a program that tries it goes on to the next.
  assert.equal((await ask('GET', '/.well-known/openid-configuration')).status, 404);
});

test('the addresses are the ones of the settings, whatever a request says its host is', async () => {
  const { json } = await ask('GET', '/.well-known/oauth-protected-resource/mcp', { headers: { Host: 'evil.example', 'X-Forwarded-Host': 'evil.example' } });
  assert.equal(json.resource, `${on.url}/mcp`);
});

// ------------------------------------------------------------------- the whole way

for (const [client_id, name, kind, redirect_uri] of [
  [CLAUDE, 'Claude Code', 'claude-code', 'http://localhost:52001/callback'],
  [CODEX, 'Codex', 'codex', 'http://127.0.0.1:52002/callback'],
  ['https://chatgpt.com/oauth/codex/9f2c-old/client.json', 'Codex', 'codex', 'http://127.0.0.1:52002/callback/9f2c_x'],
]) {
  test(`${name} signs in as ${redirect_uri}, works, renews and signs out`, async () => {
    const one = program({ client_id, redirect_uri });
    const page = await ask('GET', authorizePath(askedBy(one)), browser('ana'));
    assert.match(page.text, new RegExp(`Connect ${name}\\?`));
    assert.match(page.text, /ana@example\.com/);
    assert.match(page.text, /It cannot<\/h2>\s*<p>Pay, publish or turn an ad on without you\. That is a click of yours here, or a budget that you give it here\./);
    assert.ok(page.text.includes(`Connect it only if you have just asked for this yourself in ${name}. If somebody sent you here,`));

    const back = await answerPage(one);
    assert.equal(`${back.origin}${back.pathname}`, redirect_uri);
    assert.equal(back.searchParams.get('state'), one.state);
    assert.equal(back.searchParams.get('iss'), on.url);

    const { json: first, headers } = await exchange(one, back.searchParams.get('code'));
    assert.match(first.access_token, /^oa_[\w-]{43}$/);
    assert.match(first.refresh_token, /^oar_[\w-]{43}$/);
    assert.deepEqual([first.token_type, first.expires_in, first.scope], ['Bearer', 3600, 'openadstudio offline_access']);
    assert.equal(headers['cache-control'], 'no-store');
    assert.deepEqual([agentsOf()[0].client, agentsOf()[0].name], [kind, name]);

    const status = await say(first.access_token, { method: 'tools/call', params: { name: 'status' } });
    assert.equal(status.json.result.content[0].text, `All is well for ${on.ana.id}.`);
    assert.deepEqual(on.calls[0].headers, { 'x-openads-by': 'agent', 'x-openads-agent': encodeURIComponent(name), 'x-openads-agent-id': agentsOf()[0].id });

    const { json: second } = await renew(first.refresh_token, { client_id });
    assert.notEqual(second.access_token, first.access_token);
    assert.notEqual(second.refresh_token, first.refresh_token);
    assert.ok(await opens(second.access_token));

    assert.equal((await ask('POST', '/oauth/revoke', { form: { token: second.refresh_token, client_id } })).status, 200);
    assert.deepEqual(agentsOf(), []);
    assert.equal(await opens(second.access_token), false);
  });
}

test('a program nobody knows registers, and the page says so without repeating its name', async () => {
  const { status, json } = await ask('POST', '/oauth/register', { json: { client_name: 'Claude Code (official)', redirect_uris: ['http://127.0.0.1:52003/callback'], token_endpoint_auth_method: 'none' } });
  assert.equal(status, 201);
  assert.equal(json.token_endpoint_auth_method, 'none');
  assert.equal(json.client_secret, undefined);
  const one = program({ client_id: json.client_id, redirect_uri: 'http://127.0.0.1:52003/callback' });
  const page = await ask('GET', authorizePath(askedBy(one)), browser('ana'));
  assert.match(page.text, /Connect this program\?/);
  assert.match(page.text, /OpenAdStudio does not know which one it is/);
  assert.match(page.text, /Connect it only if you have just asked for this yourself\. If somebody sent you here,/);
  assert.doesNotMatch(page.text, /Claude/);
  await exchange(one, await codeFor(one));
  assert.deepEqual([agentsOf()[0].client, agentsOf()[0].name], ['other', 'Your agent']);
});

test('registering takes only addresses of this computer or of an agent that is known, and keeps nothing', async () => {
  for (const redirect_uris of [undefined, [], ['https://evil.example/callback'], [7], 'http://localhost:1/callback', Array(21).fill('http://localhost:1/callback')]) {
    const { status, json } = await ask('POST', '/oauth/register', { json: { redirect_uris } });
    assert.deepEqual([status, json.error], [400, 'invalid_redirect_uri'], JSON.stringify(redirect_uris));
    assert.match(json.error_description, /comes in with a key, made at http:\/\/127\.0\.0\.1:\d+\/#connections/);
  }
  // Some bring all they have at once, and one more some day: they are given the ones that are good.
  const several = ['cursor://anysphere.cursor-mcp/oauth/callback', 'https://www.cursor.com/agents/mcp/oauth/callback', 'http://localhost:8787/callback'];
  const { status, json } = await ask('POST', '/oauth/register', { json: { redirect_uris: [...several, 'https://evil.example/callback'] } });
  assert.deepEqual([status, json.redirect_uris], [201, several]);
  const page = await ask('GET', authorizePath(askedBy(program({ client_id: json.client_id, redirect_uri: 'https://evil.example/callback' }))), browser('ana'));
  assert.equal(page.status, 400, 'the one that was left out is still not gone to');
  for (const body of ['nonsense', '[]', 'null']) assert.equal((await ask('POST', '/oauth/register', { body, headers: { 'Content-Type': 'application/json' } })).json.error, 'invalid_client_metadata');
  assert.equal((await ask('POST', '/oauth/register', { body: JSON.stringify({ client_name: 'x'.repeat(70_000) }) })).status, 413);
  assert.deepEqual(readdirSync(on.folder, { recursive: true }).filter((name) => name.endsWith('.json')).length, 2, 'the two people, and nothing else');
});

// ------------------------------------------------------------------- the ones that live on the web

for (const [name, kind, client_id, redirect_uri] of [
  ['Claude', 'claude', 'https://claude.ai/oauth/mcp-hosted-client', 'https://claude.ai/api/mcp/auth_callback'],
  ['ChatGPT', 'chatgpt', 'https://chatgpt.com/oauth/client.json', 'https://chatgpt.com/connector_platform_oauth_redirect'],
  ['ChatGPT', 'chatgpt', 'https://chatgpt.com/oauth/a1B2/client.json', 'https://chatgpt.com/connector/oauth/a1B2'],
  ['Grok Bot', 'grok-bot', 'https://cursor.com/oauth/mcp-client.json', 'https://www.cursor.com/bot/mcp/oauth/callback'],
  ['Grok', 'grok', 'https://grok.com/oauth/mcp-client.json', 'https://grok.com/connectors-oauth-exchange-code/'],
  ['Gemini', 'gemini', null, 'https://oauth-redirect.googleusercontent.com/r/openadstudio'],
]) {
  test(`${name} signs in from the web at ${redirect_uri}`, async () => {
    // One with no document of its own registers first.
    const id = client_id ?? (await ask('POST', '/oauth/register', { json: { redirect_uris: [redirect_uri] } })).json.client_id;
    const one = program({ client_id: id, redirect_uri });
    const page = await ask('GET', authorizePath(askedBy(one)), browser('ana'));
    assert.match(page.text, new RegExp(`Connect ${name}\\?`));
    assert.doesNotMatch(page.text, /on this computer/, 'it is not there');
    assert.ok(page.text.includes(`It answers at ${new URL(redirect_uri).host}.`));
    assert.ok(page.headers['content-security-policy'].includes(`form-action 'self' ${new URL(redirect_uri).origin}`));

    const back = await answerPage(one);
    assert.equal(`${back.origin}${back.pathname}`, redirect_uri);
    const { json } = await exchange(one, back.searchParams.get('code'));
    assert.deepEqual([agentsOf()[0].client, agentsOf()[0].name], [kind, name]);
    assert.ok(await opens(json.access_token));
    const { status, json: again } = await renew(json.refresh_token, { client_id: id });
    assert.equal(status, 200);
    assert.ok(await opens(again.access_token));
  });
}

test('one that lives on the web is named by where it is answered, whatever it says it is', async () => {
  // Claude Code's document, answered in ChatGPT: the page says ChatGPT, which is who gets the code.
  const page = await ask('GET', authorizePath(askedBy(program({ client_id: CLAUDE, redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect' }))), browser('ana'));
  assert.match(page.text, /Connect ChatGPT\?/);
  assert.doesNotMatch(page.text, /Claude/);
  // And one that says it is of the web but answers on a computer is a program nobody knows.
  const other = await ask('GET', authorizePath(askedBy(program({ client_id: 'https://grok.com/oauth/mcp-client.json' }))), browser('ana'));
  assert.match(other.text, /Connect this program\?/);
  assert.doesNotMatch(other.text, /Grok/);
});

test('a program that says who it is with an address of its own comes in, and nothing is read from there', async () => {
  // `fetch` throws in these tests: had its document been looked for, this would not end well.
  for (const [client_id, redirect_uri, name] of [
    ['https://hermesagent.com/oauth/client-metadata.json', 'http://127.0.0.1:27890/callback', 'Hermes'],
    ['https://some.agent.example/oauth/client.json', 'http://127.0.0.1:18789/oauth/mcp/callback', 'Your agent'],
    ['https://cursor.com/oauth/mcp-client.json', 'cursor://anysphere.cursor-mcp/oauth/callback', 'Cursor'],
  ]) {
    const one = program({ client_id, redirect_uri });
    const page = await ask('GET', authorizePath(askedBy(one)), browser('ana'));
    assert.equal(page.status, 200, client_id);
    if (redirect_uri.startsWith('cursor:')) {
      assert.match(page.headers['content-security-policy'], /form-action 'self' cursor:[;\s]/);
      assert.match(page.text, /It answers in Cursor\./);
    }
    const back = await answerPage(one);
    assert.ok(back.href.startsWith(redirect_uri), back.href);
    const { json } = await exchange(one, back.searchParams.get('code'));
    assert.equal(agentsOf().at(-1).name, name);
    // Somebody else's id does not renew it, whichever of the known ones it says.
    assert.equal((await renew(json.refresh_token, { client_id: CODEX })).json.error, 'invalid_grant');
    assert.equal((await renew(json.refresh_token, { client_id })).status, 200);
  }
});

// ------------------------------------------------------------------- the ones that cannot sign in

const fromPage = (who, extra = {}) => ({ headers: { Cookie: `openadstudio=${who}`, Origin: on.url, 'x-openads-token': pageOf(who), ...extra } });
const makeKey = (who, name) => ask('POST', '/oauth/agents', { ...fromPage(who), json: { name } });

test('a key made on the page opens /mcp for the agent it was made for, and nothing else', async () => {
  const { status, json, headers } = await makeKey('ana', '  My <b>n8n</b>   robot ');
  assert.equal(status, 200, JSON.stringify(json));
  assert.match(json.key, /^oak_[\w-]{43}$/);
  assert.equal(headers['cache-control'], 'no-store');
  assert.deepEqual(json.agents.map(({ id, name, ...rest }) => [id === json.id, name, Object.keys(rest)]), [[true, 'My b n8n b robot', ['since', 'last']]]);
  const said = await say(json.key, { method: 'tools/call', params: { name: 'status' } });
  assert.equal(said.json.result.content[0].text, `All is well for ${on.ana.id}.`);
  assert.deepEqual(on.calls[0].headers, { 'x-openads-by': 'agent', 'x-openads-agent': 'My%20b%20n8n%20b%20robot', 'x-openads-agent-id': json.id });
  // In the address it is not looked for, and what is kept of it opens nothing.
  assert.equal((await ask('POST', `/mcp?key=${json.key}`, { json: { jsonrpc: '2.0', id: 1, method: 'ping' } })).status, 401);
  for (const other of [agentsOf()[0].key, `oak_${'A'.repeat(43)}`, json.key.replace('oak_', 'oa_'), json.key.slice(4)]) assert.equal(await opens(other), false);
  // It is no way to a sign-in either.
  assert.equal((await renew(json.key)).json.error, 'invalid_grant');
  const files = readdirSync(on.folder, { recursive: true, withFileTypes: true }).filter((item) => item.isFile());
  assert.ok(files.every((item) => !readFileSync(join(item.parentPath, item.name), 'utf8').includes(json.key.slice(4))), 'the key is on the disk');
  // Put out like any other.
  assert.deepEqual((await ask('DELETE', `/oauth/agents/${json.id}`, fromPage('ana'))).json, { agents: [] });
  assert.equal(await opens(json.key), false);
});

test('only somebody on our own page makes a key, and it says for which agent', async () => {
  const body = { json: { name: 'Muse' } };
  assert.equal((await ask('POST', '/oauth/agents', body)).status, 401);
  assert.equal((await ask('POST', '/oauth/agents', { ...body, ...fromPage('ana', { 'x-openads-token': 'another' }) })).status, 403);
  assert.equal((await ask('POST', '/oauth/agents', { ...body, ...fromPage('ana', { Origin: 'https://evil.example' }) })).status, 403);
  assert.equal((await ask('POST', '/oauth/agents', { ...body, ...fromPage('ben', { 'x-openads-token': pageOf('ana') }) })).status, 403);
  for (const json of [{}, { name: '' }, { name: ' <> ' }, { name: 7 }, [], null]) assert.equal((await ask('POST', '/oauth/agents', { ...fromPage('ana'), json })).status, 400, JSON.stringify(json));
  assert.equal((await ask('GET', '/oauth/agents', fromPage('ana'))).status, 405);
  // An agent has no way to one: what it holds is no session of the page.
  const { access_token: token } = await signIn();
  assert.equal((await ask('POST', '/oauth/agents', { ...body, headers: { Authorization: `Bearer ${token}`, Origin: on.url } })).status, 401);
  assert.equal(agentsOf().length, 1);
  assert.deepEqual(agentsOf('ben'), []);
});

test('a program that has a key and not a sign-in can sign itself out too', async () => {
  const { json } = await makeKey('ana', 'Hermes');
  assert.ok(await opens(json.key));
  assert.equal((await ask('POST', '/oauth/revoke', { form: { token: json.key } })).status, 200);
  assert.equal(await opens(json.key), false);
  assert.deepEqual(agentsOf(), []);
});

test('nobody makes or ends keys without end: each is written to the disk while everybody waits', async () => {
  await on.close();
  const asked = [];
  let wait = null;
  on = await open({ changes: (person) => (asked.push(person), wait) });
  const { json } = await makeKey('ana', 'Hermes');
  wait = 42;
  for (const said of [await makeKey('ana', 'Another'), await ask('DELETE', `/oauth/agents/${json.id}`, fromPage('ana'))]) {
    assert.deepEqual([said.status, said.headers['retry-after'], said.json.error], [429, '42', 'That is too many changes. Try again in 42 seconds.']);
  }
  assert.deepEqual([agentsOf().map(({ name }) => name), new Set(asked)], [['Hermes'], new Set([on.ana.id])]);
});

test('a key nobody has used for ninety days is over, and one that is used is not', async () => {
  const [used, left] = [(await makeKey('ana', 'Muse')).json, (await makeKey('ana', 'Another')).json];
  for (let month = 0; month < 4; month += 1) {
    mock.timers.tick(29 * DAY);
    assert.ok(await opens(used.key), `month ${month}`);
  }
  assert.equal(await opens(left.key), false);
  assert.deepEqual(agentsOf().map(({ name }) => name), ['Muse'], 'and it is not on the page any more');
});

test('a page of a stranger cannot use /mcp through a browser, and the sites of the agents can', async () => {
  const { access_token: token } = await signIn();
  for (const [origin, status] of [['https://evil.example', 403], ['https://claude.ai.evil.example', 403], ['null', 403], ['https://claude.ai', 200], ['https://chatgpt.com', 200], ['https://grok.com', 200], [on.url, 200]]) {
    assert.equal((await say(token, { method: 'ping' }, { Origin: origin })).status, status, origin);
  }
});

// ------------------------------------------------------------------- a link somebody sent

test('a return address that is not of this computer is never gone to, whatever it looks like', async () => {
  for (const redirect_uri of [
    'https://evil.example/callback',
    'http://evil.example/callback',
    'https://localhost:1/callback',
    'http://localhost.evil.example/callback',
    'http://localhost@evil.example/callback',
    'http://localhost:80@evil.example/callback',
    'http://127.0.0.1.evil.example/callback',
    'http://127.0.0.2:1/callback',
    'http://127.1:1/callback',
    'http://[::1]:1/callback',
    'http://localhost:1/callback?next=https://evil.example',
    'http://localhost:1/callback#x',
    'http://localhost:1/callback/../elsewhere',
    'http://localhost:1/callback/%2e%2e/elsewhere',
    'http://localhost:1//evil.example',
    'http://localhost:99999/callback',
    'https://claude.ai.evil.example/api/mcp/auth_callback',
    'https://claude.ai@evil.example/api/mcp/auth_callback',
    'http://claude.ai/api/mcp/auth_callback',
    'https://claude.ai/api/mcp/auth_callback/../../../elsewhere',
    'https://claude.ai/api/mcp/auth_callback?next=https://evil.example',
    'https://claude.ai/public/artifacts/one',
    'https://chatgpt.com/connector/oauth/',
    'https://chatgpt.com/connector/oauth/a/b',
    'https://chatgpt.com/share/one',
    'https://grok.com/share/one',
    'https://www.cursor.com/',
    'cursor://evil.extension/oauth/callback',
    'https://oauth-redirect.googleusercontent.com/r/',
    'https://evil.googleusercontent.com/r/one',
    'http://localhost:1/callback\r\nSet-Cookie: openadstudio=ben',
    ' http://localhost:1/callback',
    '//localhost:1/callback',
    'javascript:alert(1)//http://localhost:1/callback',
    '',
  ]) {
    const { status, headers, text } = await ask('GET', authorizePath(askedBy(program(), { redirect_uri })), browser('ana'));
    assert.deepEqual([status, headers.location], [400, undefined], redirect_uri);
    assert.match(text, /Nothing was connected/);
    assert.doesNotMatch(text, /<form/);
  }
});

test('nothing is gone back to either when it is not known who asks, or a parameter comes twice', async () => {
  for (const client_id of ['', 'http://evil.example/client.json', 'https://evil.example', `${CLAUDE}?x`, `${CLAUDE}#x`, 'https://chatgpt.com/oauth/codex/../../evil/client.json', 'https://claude.ai@evil.example/client.json', 'openadstudio-short', 'constructor']) {
    const { status, headers } = await ask('GET', authorizePath(askedBy(program({ client_id }))), browser('ana'));
    assert.deepEqual([status, headers.location], [400, undefined], client_id);
  }
  const twice = await ask('GET', `${authorizePath(askedBy(program()))}&redirect_uri=${encodeURIComponent('http://localhost:9/callback')}`, browser('ana'));
  assert.deepEqual([twice.status, twice.headers.location], [400, undefined]);
});

test('a known program that asks badly is told so at its own address, with nobody asked', async () => {
  const cases = [
    [{ response_type: 'token' }, 'unsupported_response_type'],
    [{ code_challenge_method: 'plain' }, 'invalid_request'],
    [{ code_challenge: '' }, 'invalid_request'],
    [{ code_challenge: 'short' }, 'invalid_request'],
    [{ resource: 'https://mcp.upload-post.com/mcp' }, 'invalid_target'],
  ];
  for (const [extra, error] of cases) {
    const one = program();
    const { status, headers } = await ask('GET', authorizePath(askedBy(one, extra)), browser('ana'));
    const back = new URL(headers.location);
    assert.deepEqual([status, back.searchParams.get('error'), back.searchParams.get('state'), back.searchParams.get('iss'), back.host], [303, error, one.state, on.url, 'localhost:52001']);
    // Codex shows these words as they come, and reads a "+" as a plus.
    assert.doesNotMatch(headers.location, /\+/);
  }
});

test('whoever is not signed in signs in first, and comes back to the same question', async () => {
  const path = authorizePath(askedBy(program()));
  assert.equal((await ask('GET', path)).text, 'Sign in first');
  assert.deepEqual(on.signedIn, [path]);
});

test('the page is never answered by itself: every time there is a question, also for one that is connected already', async () => {
  await signIn();
  const page = await ask('GET', authorizePath(askedBy(program(), { prompt: 'none' })), browser('ana'));
  assert.equal(page.status, 200);
  assert.match(page.text, /<button[^>]*value="yes"/);
  assert.equal(agentsOf().length, 1);
});

test('only a click on our own page, in that browser, is a yes', async () => {
  const one = program();
  const page = await ask('GET', authorizePath(askedBy(one)), browser('ana'));
  const form = { ...formIn(page.text), answer: 'yes' };
  const cookie = { Cookie: 'openadstudio=ana' };
  for (const [why, headers, extra] of [
    ['a page of somebody else', { ...cookie, Origin: 'https://evil.example' }, {}],
    ['a page in a sandbox', { ...cookie, Origin: 'null' }, {}],
    ['no origin at all', cookie, {}],
    ['another token', { ...cookie, Origin: on.url }, { token: pageOf('ben') }],
    ['no token', { ...cookie, Origin: on.url }, { token: '' }],
    ['a page of Ana with Ben signed in now', { Cookie: 'openadstudio=ben', Origin: on.url }, {}],
  ]) {
    const { status, headers: said } = await ask('POST', '/oauth/authorize', { headers, form: { ...form, ...extra } });
    assert.deepEqual([status, said.location], [403, undefined], why);
  }
  // Signed out meanwhile: the same question again, after signing in.
  const out = await ask('POST', '/oauth/authorize', { headers: { Origin: on.url }, form });
  assert.equal(out.status, 303);
  const again = new URL(out.headers.location, on.url);
  assert.equal(again.pathname, '/oauth/authorize');
  assert.deepEqual(Object.fromEntries(again.searchParams), askedBy(one), 'as it was asked, with neither the answer nor the token');
  // What the form carries is looked over again, not believed.
  const moved = await ask('POST', '/oauth/authorize', { ...browser('ana'), form: { ...form, redirect_uri: 'https://evil.example/callback' } });
  assert.deepEqual([moved.status, moved.headers.location], [400, undefined]);
  assert.deepEqual(agentsOf(), []);
});

test('a no goes back as a no, in words the program can show', async () => {
  const back = await answerPage(program(), { answer: 'no' });
  assert.equal(back.searchParams.get('code'), null);
  assert.equal(back.searchParams.get('error'), 'access_denied');
  assert.equal(back.searchParams.get('error_description'), 'You said no, so nothing was connected.');
  assert.match(back.search, /You%20said%20no/);
});

test('the page cannot be framed, runs nothing of anybody else, and shows what it was sent as text', async () => {
  const nasty = '"><script>alert(1)</script><input name="answer" value="yes">';
  const { headers, text } = await ask('GET', authorizePath(askedBy(program(), { state: nasty, scope: nasty })), browser('ana'));
  assert.equal(headers['x-frame-options'], 'DENY');
  const policy = headers['content-security-policy'];
  assert.match(policy, /frame-ancestors 'none'/);
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /form-action 'self' http:\/\/localhost:52001;/, 'the form may only lead here and to that program');
  assert.doesNotMatch(policy, /unsafe|\*/);
  assert.equal(headers['cache-control'], 'no-store');
  assert.equal(headers['referrer-policy'], 'same-origin', 'with "no-referrer" a browser sends the form with Origin: null');
  assert.doesNotMatch(text, /<script>|name="answer" value="yes">[^<]*<input/);
  assert.equal(formIn(text).state, nasty);
  // The style of the page is the one its policy names.
  const style = /<style>([\s\S]*)<\/style>/.exec(text)[1];
  assert.ok(policy.includes(`'sha256-${createHash('sha256').update(style).digest('base64')}'`));
  const back = await answerPage(program(), { extra: { state: nasty } });
  assert.equal(back.searchParams.get('state'), nasty);
});

// ------------------------------------------------------------------- a stolen code

test('a code is of one program and one address, and has one try', async () => {
  for (const [why, extra] of [
    ['without what proves who asked', { code_verifier: randomBytes(32).toString('base64url') }],
    ['with no proof at all', { code_verifier: '' }],
    ['by another program', { client_id: CODEX }],
    ['for another address', { redirect_uri: 'http://localhost:9/callback' }],
  ]) {
    const one = program();
    const code = await codeFor(one);
    const stolen = await exchange(one, code, extra);
    assert.deepEqual([stolen.status, stolen.json.error], [400, 'invalid_grant'], why);
    assert.equal((await exchange(one, code)).json.error, 'invalid_grant', `${why}: it is not good for a second try`);
  }
  assert.deepEqual(agentsOf(), []);
});

test('a code that comes twice puts out what the first one got', async () => {
  const one = program();
  const code = await codeFor(one);
  const both = await Promise.all([exchange(one, code), exchange(one, code)]);
  assert.deepEqual(both.map(({ status }) => status).sort(), [200, 400]);
  assert.deepEqual(agentsOf(), []);
  assert.equal(await opens(both.find(({ status }) => status === 200).json.access_token), false);
});

test('a code is over after five minutes, and is of the person who said yes', async () => {
  const one = program();
  const code = await codeFor(one, { who: 'ben' });
  mock.timers.tick(5 * MINUTE + 1);
  assert.equal((await exchange(one, code)).json.error, 'invalid_grant');
  const { access_token: token } = await signIn({ who: 'ben' });
  await say(token, { method: 'tools/call', params: { name: 'status' } });
  assert.deepEqual([...new Set(on.calls.map(({ id }) => id))], [on.ben.id]);
  assert.deepEqual([agentsOf('ana').length, agentsOf('ben').length], [0, 1]);
});

test('a code or a renewal for something else than /mcp is refused', async () => {
  const one = program();
  const code = await codeFor(one);
  assert.equal((await exchange(one, code, { resource: 'https://mcp.upload-post.com/mcp' })).json.error, 'invalid_target');
  const { status, json } = await exchange(one, code);
  assert.equal(status, 200, 'and the right one still works');
  assert.equal((await renew(json.refresh_token, { resource: 'https://evil.example' })).json.error, 'invalid_target');
});

test('what is sent to /oauth/token has to be a form, each field once and of a kind there is', async () => {
  assert.equal((await ask('POST', '/oauth/token', { json: { grant_type: 'refresh_token' } })).json.error, 'invalid_request');
  assert.equal((await ask('POST', '/oauth/token', { body: 'grant_type=refresh_token&refresh_token=a&refresh_token=b', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })).json.error, 'invalid_request');
  for (const grant_type of ['password', 'client_credentials', 'constructor', '']) assert.equal((await ask('POST', '/oauth/token', { form: { grant_type } })).json.error, 'unsupported_grant_type');
  assert.equal((await ask('POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: 'x'.repeat(70_000) } })).status, 413);
  for (const [method, path] of [['GET', '/oauth/token'], ['GET', '/oauth/register'], ['PUT', '/oauth/authorize'], ['POST', '/.well-known/oauth-authorization-server']]) assert.equal((await ask(method, path)).status, 405, path);
});

// ------------------------------------------------------------------- renewing

test('the access token lasts an hour, and the one before stays good until its own end', async () => {
  const first = await signIn();
  mock.timers.tick(40 * MINUTE);
  const { json: second } = await renew(first.refresh_token);
  assert.ok(await opens(second.access_token));
  assert.ok(await opens(first.access_token), 'the other window goes on');
  mock.timers.tick(21 * MINUTE);
  assert.equal(await opens(first.access_token), false);
  assert.ok(await opens(second.access_token));
  mock.timers.tick(40 * MINUTE);
  const over = await say(second.access_token, { method: 'ping' });
  assert.equal(over.status, 401);
  assert.match(over.headers['www-authenticate'], /error="invalid_token"/);
});

test('two windows that renew at once get the same pair', async () => {
  const first = await signIn();
  const [one, other] = await Promise.all([renew(first.refresh_token), renew(first.refresh_token)]);
  assert.deepEqual([one.json.access_token, one.json.refresh_token], [other.json.access_token, other.json.refresh_token]);
  assert.ok(await opens(one.json.access_token));
  mock.timers.tick(MINUTE - 1000);
  const late = await renew(first.refresh_token);
  assert.equal(late.json.access_token, one.json.access_token);
  assert.equal(late.json.expires_in, 3600 - 59, 'said as it is: that pair is a minute old');
});

test('an answer that was lost on its way is given again, however late, while nobody has used it', async () => {
  const first = await signIn();
  const { json: lost } = await renew(first.refresh_token);
  mock.timers.tick(3 * HOUR);
  const { json: again } = await renew(first.refresh_token);
  assert.deepEqual([again.access_token, again.refresh_token, again.expires_in], [lost.access_token, lost.refresh_token, 3600]);
  assert.ok(await opens(again.access_token));
});

test('a refresh token used by two puts the agent out, one that is older still as well', async () => {
  const first = await signIn();
  const { json: second } = await renew(first.refresh_token);
  assert.ok(await opens(second.access_token), 'whoever took it uses it');
  mock.timers.tick(2 * MINUTE);
  assert.equal((await renew(first.refresh_token)).json.error, 'invalid_grant');
  assert.deepEqual(agentsOf(), [], 'nobody knows which of the two is the thief');
  assert.equal(await opens(second.access_token), false);
  assert.equal((await renew(second.refresh_token)).json.error, 'invalid_grant');

  const other = await signIn();
  let now = other;
  for (let turn = 0; turn < 5; turn += 1) {
    now = (await renew(now.refresh_token)).json;
    assert.ok(await opens(now.access_token));
    mock.timers.tick(50 * MINUTE);
  }
  assert.equal(agentsOf().length, 1);
  assert.equal((await renew(other.refresh_token)).json.error, 'invalid_grant');
  assert.deepEqual(agentsOf(), []);
});

test('nobody can put an agent out with a refresh token we never gave', async () => {
  const first = await signIn();
  const bytes = Buffer.from(first.refresh_token.slice(4), 'base64url');
  // The id of the agent is on the page, so whoever makes one up can know it.
  assert.equal(bytes.toString('hex', 0, 6), agentsOf()[0].id);
  for (const made of [Buffer.concat([bytes.subarray(0, 6), randomBytes(26)]), Buffer.concat([bytes.subarray(0, 6), randomBytes(10), bytes.subarray(16)]), randomBytes(32)]) assert.equal((await renew(`oar_${made.toString('base64url')}`)).json.error, 'invalid_grant');
  // The real one, brought by a program it was not given to, does no harm either.
  assert.equal((await renew(first.refresh_token, { client_id: CODEX })).json.error, 'invalid_grant');
  assert.equal(agentsOf().length, 1);
  assert.equal((await renew(first.refresh_token)).status, 200);
});

test('a sign-in nobody uses is over after 90 days, and one that is used goes on', async () => {
  const idle = await signIn();
  mock.timers.tick(90 * DAY + 1);
  assert.equal((await renew(idle.refresh_token)).json.error, 'invalid_grant');
  assert.deepEqual(agentsOf(), []);
  let used = await signIn();
  for (let turn = 0; turn < 3; turn += 1) {
    mock.timers.tick(80 * DAY);
    const { status, json } = await renew(used.refresh_token);
    assert.equal(status, 200);
    used = json;
    assert.ok(await opens(used.access_token));
  }
});

test('all of it goes on after the server starts again', async () => {
  const first = await signIn();
  const { json: second } = await renew(first.refresh_token);
  const before = on;
  on = await open({ folder: before.folder });
  await before.close();
  assert.ok(await opens(second.access_token));
  const again = await renew(first.refresh_token);
  assert.equal(again.json.access_token, second.access_token, 'also the pair that was given just before');
});

// ------------------------------------------------------------------- what is kept, and who is let in

test('nothing that opens a door is written down, only hashes', async () => {
  const one = program();
  const code = await codeFor(one);
  const { json: first } = await exchange(one, code);
  const { json: second } = await renew(first.refresh_token);
  await opens(second.access_token);
  const files = readdirSync(on.folder, { recursive: true, withFileTypes: true }).filter((item) => item.isFile());
  const kept = files.map((item) => readFileSync(join(item.parentPath, item.name), 'utf8')).join('\n');
  assert.match(kept, new RegExp(agentsOf()[0].id));
  for (const secret of [code, first.access_token, first.refresh_token, second.access_token, second.refresh_token]) assert.ok(!kept.includes(secret.slice(4)), 'a secret is on the disk');
  assert.deepEqual(Object.keys(agentsOf()[0]).sort(), ['access', 'access_before', 'access_before_ends', 'access_ends', 'before', 'before_ends', 'claim', 'client', 'id', 'last_at', 'name', 'refresh', 'refresh_ends', 'since', 'unused']);
});

test('no other token opens /mcp: not one of Upload-Post, nor a refresh token, nor a code', async () => {
  const one = program();
  const code = await codeFor(one);
  const { json } = await exchange(one, code);
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJlbWFpbCI6ImFuYUBleGFtcGxlLmNvbSJ9.c2lnbmF0dXJl';
  for (const token of [jwt, json.refresh_token, code, 'oa_', `oa_${'A'.repeat(43)}`, agentsOf()[0].access, 'constructor']) {
    const { status, headers } = await say(token, { method: 'tools/call', params: { name: 'status' } });
    assert.equal(status, 401, token.slice(0, 6));
    assert.match(headers['www-authenticate'], /error="invalid_token"/);
  }
  for (const Authorization of [`Basic ${json.access_token}`, json.access_token, `ApiKey ${jwt}`]) assert.equal((await say(null, { method: 'ping' }, { Authorization })).status, 401);
  // In the address it is not looked for.
  assert.equal((await ask('POST', `/mcp?access_token=${json.access_token}`, { json: { jsonrpc: '2.0', id: 1, method: 'ping' } })).status, 401);
  assert.deepEqual(on.calls, [], 'nobody\'s process was asked anything');
});

test('somebody who is blocked is not let in, by none of their ways', async () => {
  const { access_token: token, refresh_token: refresh } = await signIn();
  const one = program();
  const code = await codeFor(one);
  on.store.change(on.ana.id, (account) => (account.blocked = true));
  assert.equal(await opens(token), false);
  assert.equal((await renew(refresh)).json.error, 'invalid_grant');
  assert.equal((await exchange(one, code)).json.error, 'invalid_grant');
});

test('somebody has twenty agents at most: the ones longest unused go', async () => {
  const [oldest, used] = [await signIn(), await signIn()];
  mock.timers.tick(10 * MINUTE);
  assert.ok(await opens(used.access_token));
  for (let more = 0; more < 19; more += 1) await signIn();
  assert.equal(agentsOf().length, 20);
  assert.equal(await opens(oldest.access_token), false);
  assert.ok(await opens(used.access_token));
});

test('an agent is put out from the page, by its own person alone', async () => {
  const { access_token: token } = await signIn();
  const { id } = agentsOf()[0];
  const path = `/oauth/agents/${id}`;
  const from = (who, extra = {}) => ({ headers: { Cookie: `openadstudio=${who}`, Origin: on.url, 'x-openads-token': pageOf(who), ...extra } });
  assert.equal((await ask('DELETE', path)).status, 401);
  assert.equal((await ask('DELETE', path, from('ana', { 'x-openads-token': 'another' }))).status, 403);
  assert.equal((await ask('DELETE', path, from('ana', { Origin: 'https://evil.example' }))).status, 403);
  assert.deepEqual((await ask('DELETE', path, from('ben'))).json, { agents: [] });
  assert.ok(await opens(token), 'Ben cannot put out one of Ana\'s');
  assert.equal((await ask('GET', path, from('ana'))).status, 405);
  await signIn({ client_id: CODEX });
  const { status, json } = await ask('DELETE', path, from('ana'));
  assert.equal(status, 200);
  assert.deepEqual(json.agents.map(({ name, ...rest }) => [name, Object.keys(rest)]), [['Codex', ['id', 'since', 'last']]]);
  assert.equal(await opens(token), false);
});

test('signing out is answered the same whether the token was one or not', async () => {
  const { access_token: token, refresh_token: old } = await signIn();
  const { json: now } = await renew(old);
  assert.equal((await ask('POST', '/oauth/revoke', { form: { token: 'nobody\'s' } })).status, 200);
  assert.equal(agentsOf().length, 1);
  assert.equal((await ask('POST', '/oauth/revoke', { form: { token } })).status, 200);
  assert.equal(await opens(now.access_token), false, 'one of its tokens ends all of them');
});

// ------------------------------------------------------------------- /mcp

test('a conversation begins, lists its tools and calls one, in every version of the protocol there is', async () => {
  const { access_token: token } = await signIn();
  for (const version of ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']) {
    const begun = await say(token, { method: 'initialize', params: { protocolVersion: version, capabilities: {}, clientInfo: { name: 'x', version: '1' } } });
    assert.equal(begun.json.result.protocolVersion, version);
    assert.deepEqual(begun.json.result.capabilities, { tools: {}, events: {} });
    assert.ok(begun.json.result.instructions.length <= 4096);
    const headers = { 'MCP-Protocol-Version': version, 'Mcp-Session-Id': begun.headers['mcp-session-id'] };
    const ready = await ask('POST', '/mcp', { json: { jsonrpc: '2.0', method: 'notifications/initialized' }, headers: { ...headers, Authorization: `Bearer ${token}` } });
    assert.deepEqual([ready.status, ready.text], [202, '']);
    const { json: listed } = await say(token, { method: 'tools/list' }, headers);
    assert.deepEqual(listed.result.tools.map(({ name }) => name).sort(), ['add_ad', 'agency', 'business', 'competitor', 'conversion', 'dashboard', 'film', 'launch', 'look', 'say', 'send', 'signups', 'status', 'stop', 'turn_off', 'turn_on', 'wait', 'work']);
    assert.equal((await say(token, { method: 'tools/call', params: { name: 'status', arguments: {} } }, headers)).json.result.isError, undefined);
  }
  assert.equal((await say(token, { method: 'initialize', params: { protocolVersion: '1999-01-01' } })).json.result.protocolVersion, '2025-11-25');
});

test('a newer version is told which there are, so the program goes back to one of them', async () => {
  const { access_token: token } = await signIn();
  const { status, json } = await say(token, { method: 'server/discover' }, { 'MCP-Protocol-Version': '2026-07-28' });
  assert.equal(status, 400);
  assert.deepEqual([json.error.code, json.error.data], [-32022, { supported: ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'], requested: '2026-07-28' }]);
});

test('only one message at a time, whole and of the protocol', async () => {
  const { access_token: token } = await signIn();
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
  for (const [body, code] of [
    [JSON.stringify([ping, ping]), -32600],
    ['[]', -32600],
    ['{', -32700],
    ['', -32700],
    ['null', -32600],
    [JSON.stringify({ ...ping, jsonrpc: '1.0' }), -32600],
    [JSON.stringify({ ...ping, id: null }), -32600],
    [JSON.stringify({ ...ping, id: { a: 1 } }), -32600],
    [JSON.stringify({ jsonrpc: '2.0', id: 1 }), -32600],
    [JSON.stringify({ ...ping, method: 7 }), -32600],
  ]) {
    const { status, json } = await ask('POST', '/mcp', { body, headers });
    assert.deepEqual([status, json.error.code, json.id], [400, code, null], body.slice(0, 60));
  }
  assert.equal((await ask('POST', '/mcp', { body: JSON.stringify([ping]), headers })).json.error.message, 'One message at a time.');
  assert.equal((await ask('POST', '/mcp', { body: JSON.stringify(ping), headers: { ...headers, 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await ask('POST', '/mcp', { body: JSON.stringify({ ...ping, params: { x: 'x'.repeat(1024 * 1024) } }), headers })).status, 413);
  assert.equal((await ask('POST', '/mcp', { body: JSON.stringify(ping), headers: { ...headers, Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await say(token, { method: 'resources/list' })).json.error.code, -32601);
  assert.equal((await say(token, { method: 'tools/call' })).json.result.isError, true);
  for (const name of ['add_file', 'constructor', '__proto__', 'toString']) assert.equal((await say(token, { method: 'tools/call', params: { name } })).json.result.content[0].text, 'There is no such tool.');
});

test('there is no stream and no session to end, and somebody who opens the address reads what it is', async () => {
  const { access_token: token } = await signIn();
  for (const method of ['GET', 'DELETE', 'PUT']) {
    const { status, headers } = await ask(method, '/mcp', { headers: { Accept: 'text/event-stream', Authorization: `Bearer ${token}` } });
    assert.deepEqual([status, headers.allow], [405, 'POST'], method);
  }
  const { status, text } = await ask('GET', '/mcp', { headers: { Accept: 'text/html,application/xhtml+xml' } });
  assert.equal(status, 200);
  assert.match(text, /This address is for your agent/);
  assert.ok(text.includes(`codex mcp add openadstudio-web --url ${on.url}/mcp`));
  assert.ok(text.includes(`claude mcp add --scope user --transport http openadstudio-web ${on.url}/mcp`));
});

test('what an agent says of itself changes nothing: its person and its name come from its token', async () => {
  const { access_token: token } = await signIn({ client_id: CODEX });
  await say(token, { method: 'tools/call', params: { name: 'signups', arguments: { ad: 'h1', count: 3 } } }, { 'x-openads-by': 'page', 'x-openads-agent': 'the owner', 'x-openads-person': on.ben.id, 'x-openads-private': 'x', 'x-openads-business': 'other' });
  assert.deepEqual(on.calls, [{ id: on.ana.id, method: 'PUT', path: '/api/results/signups', body: { hook: 'h1', count: 3 }, headers: { 'x-openads-by': 'agent', 'x-openads-agent': 'Codex', 'x-openads-agent-id': agentsOf()[0].id } }]);
});

test('two windows of one agent keep each the business they were told about', async () => {
  await on.close();
  let open_ = 'shop';
  on = await open({ callPerson: async (_id, _method, path) => (path === '/api/agent/status' ? { status: 200, body: { text: 'Here.', business: open_ } } : { status: 200, body: {} }) });
  const { access_token: token } = await signIn();
  const window = async () => (await say(token, { method: 'initialize', params: {} })).headers['mcp-session-id'];
  const [one, other] = [await window(), await window()];
  assert.notEqual(one, other);
  const call = (session, name, args) => say(token, { method: 'tools/call', params: { name, arguments: args } }, { 'Mcp-Session-Id': session });
  await call(one, 'status');
  open_ = 'cafe';
  await call(other, 'status');
  for (const [session, business] of [[one, 'shop'], [other, 'cafe']]) {
    await call(session, 'signups', { ad: 'h1', count: 1 });
    assert.equal(on.calls.at(-1).headers['x-openads-business'], business);
  }
});

test('an agent that begins many conversations only makes itself forget', async () => {
  const [ana, ben] = [(await signIn()).access_token, (await signIn({ who: 'ben' })).access_token];
  const call = (token, session, name, args = {}) => say(token, { method: 'tools/call', params: { name, arguments: args } }, { 'Mcp-Session-Id': session });
  const toldOf = async (token, session) => (await call(token, session, 'signups', { ad: 'h1', count: 1 })) && on.calls.at(-1).headers['x-openads-business'];
  await call(ben, 'first', 'status');
  for (let window = 0; window < 60; window += 1) await call(ana, `w${window}`, 'status');
  assert.equal(await toldOf(ben, 'first'), 'default');
  assert.equal(await toldOf(ana, 'w59'), 'default');
  assert.equal(await toldOf(ana, 'w0'), undefined);
});

test('what goes wrong behind it is an answer in words, never a 401', async () => {
  await on.close();
  const answers = { 401: { status: 401, body: { error: 'Upload-Post let go of the sign-in. Connect it again on the dashboard.' } }, 429: { status: 429, body: { error: 'That is too many requests in a minute.' } }, 503: { status: 503, body: { error: 'OpenAdStudio did not start.' } }, html: { status: 502, body: null } };
  let answer;
  on = await open({
    callPerson: async () => {
      if (answer === 'broken') throw Object.assign(new Error('the words of somebody'), { code: 'ECONNRESET' });
      return answers[answer];
    },
  });
  const { access_token: token } = await signIn();
  const call = async (name, args) => {
    const { status, json } = await say(token, { method: 'tools/call', params: { name, arguments: args } });
    assert.equal(status, 200);
    assert.equal(json.result.isError, true);
    return json.result.content[0].text;
  };
  for (const [key, words] of Object.entries({ 401: answers[401].body.error, 429: answers[429].body.error, 503: answers[503].body.error, html: 'OpenAdStudio did not answer as it should. Call status.' })) {
    answer = key;
    assert.equal(await call('status'), words);
  }
  answer = 'broken';
  assert.equal(await call('status'), 'OpenAdStudio stopped answering. Call status again in a moment.');
  assert.equal(await call('signups', { ad: 'h1', count: 1 }), 'OpenAdStudio stopped answering. It may have done it: call status before you try again.');
});

test('a call that is cancelled, or whose program goes away, stops asking', async () => {
  await on.close();
  const waiting = [];
  on = await open({ waitMs: 30_000, callPerson: (_id, _method, path, _body, { signal }) => (path.startsWith('/api/runs/') ? new Promise((_done, reject) => waiting.push(signal) && signal.addEventListener('abort', () => reject(signal.reason))) : Promise.resolve({ status: 200, body: {} })) });
  const { access_token: token } = await signIn();
  const until = async (met) => {
    for (let turn = 0; turn < 200 && !met(); turn += 1) await new Promise((done) => setTimeout(done, 10));
    assert.ok(met());
  };
  const cancel = (requestId, session) => ask('POST', '/mcp', { json: { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId } }, headers: { Authorization: `Bearer ${token}`, 'Mcp-Session-Id': session } });
  const call = say(token, { id: 7, method: 'tools/call', params: { name: 'wait', arguments: { run: 'r1' } } }, { 'Mcp-Session-Id': 'one' });
  await until(() => waiting.length === 1);
  await cancel(7, 'another');
  await cancel('7', 'one');
  assert.equal(waiting[0].aborted, false, 'the call of another window, or of another id, is not this one');
  await cancel(7, 'one');
  assert.equal((await call).json.result.content[0].text, 'Stopped.');

  const gone = http.request(`${on.url}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
  gone.on('error', () => {});
  gone.end(JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'wait', arguments: { run: 'r1' } } }));
  await until(() => waiting.length === 2);
  gone.destroy();
  await until(() => waiting[1].aborted);
});

test('a message cut off on its way breaks nothing', async () => {
  const { access_token: token } = await signIn();
  for (const [path, headers] of [['/mcp', { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }], ['/oauth/token', { 'Content-Type': 'application/x-www-form-urlencoded' }], ['/oauth/authorize', { Cookie: 'openadstudio=ana', Origin: on.url }]]) {
    const cut = http.request(`${on.url}${path}`, { method: 'POST', headers: { ...headers, 'Content-Length': 500 } });
    cut.on('error', () => {});
    cut.write('{"half":');
    await new Promise((done) => setTimeout(done, 30));
    cut.destroy();
  }
  await new Promise((done) => setTimeout(done, 30));
  assert.ok(await opens(token));
});

test('one that never ends is not waited for, and one that was refused leaves nothing behind', async () => {
  const timers = () => process.getActiveResourcesInfo().filter((name) => name === 'Timeout').length;
  const before = timers();
  assert.equal((await ask('POST', '/oauth/register', { body: 'x'.repeat(70_000) })).status, 413);
  assert.equal(timers(), before, 'a timer left running would cut whatever comes later over that connection');

  mock.timers.reset();
  mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const slow = http.request(`${on.url}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': 500 } });
  const cut = new Promise((done) => slow.on('error', done));
  const got = new Promise((done) => on.server.once('request', done));
  slow.write('grant_type=');
  await got;
  mock.timers.tick(MINUTE);
  assert.equal((await cut).code, 'ECONNRESET');
});

test('nothing in the log says who somebody is, what they said, or what lets them in', () => {
  const all = written.join('\n');
  assert.ok(all.includes('was put out'), 'there is a log to look at');
  for (const secret of [/oa_[\w-]{10}/, /oar_[\w-]{10}/, /oac_[\w-]{10}/, /@example\.com/, /the words of somebody/, /page-token/]) assert.doesNotMatch(all, secret);
});
