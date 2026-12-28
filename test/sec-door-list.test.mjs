// A server that lets in only the emails of its list (OPENADSTUDIO_ALLOW): whoever is taken off it is out with their agent
// too, though they are still a guest in the ads of somebody who is on it.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scratch = mkdtempSync(join(tmpdir(), 'oal-'));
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

const place = http.createServer().listen(0, '127.0.0.1');
await new Promise((resolve) => place.once('listening', resolve));
const { port } = place.address();
await new Promise((resolve) => place.close(resolve));
const url = `http://127.0.0.1:${port}`;
const data = mkdtempSync(join(scratch, 'd-'));
let gate = null;
async function begin(allow) {
  await gate?.close();
  gate = createGateway(readSettings({ ...world.env, OPENADSTUDIO_URL: url, OPENADSTUDIO_PORT: String(port), OPENADSTUDIO_DATA: data, OPENADSTUDIO_ALLOW: allow }), { print: () => {}, times: { retry: 300 }, program: PERSON });
  await new Promise((resolve) => gate.server.listen(port, '127.0.0.1', resolve));
}
after(async () => {
  await gate?.close();
  await world.close();
  rmSync(scratch, { recursive: true, force: true });
});

// A line that is kept open would be to the server from before.
const form = (fields) => ({ body: new URLSearchParams(fields).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded', connection: 'close' } });
const token = async (fields) => {
  const answer = await fetch(`${url}/oauth/token`, { method: 'POST', ...form({ client_id: CLAUDE, ...fields }) });
  return { status: answer.status, ...(await answer.json()) };
};
const CLAUDE = 'https://claude.ai/oauth/claude-code-client-metadata';
const BACK = 'http://127.0.0.1:41999/callback';
/** Signs their agent in on the ads that are open, up to the code it is given. */
async function code(who) {
  const verifier = randomBytes(32).toString('base64url');
  const asked = { response_type: 'code', client_id: CLAUDE, redirect_uri: BACK, state: 's', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' };
  const page = await (await who.go(`${url}/oauth/authorize?${new URLSearchParams(asked)}`)).text();
  const answer = await who.ask('POST', '/oauth/authorize', form({ ...asked, token: /name="token" value="([^"]+)"/.exec(page)[1], answer: 'yes' }));
  return { grant_type: 'authorization_code', code: new URL(answer.headers.get('location')).searchParams.get('code'), redirect_uri: BACK, code_verifier: verifier };
}
const status = async (access) => (await fetch(`${url}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'status', arguments: {} } }) })).status;

test('the agent of somebody who is not on the list any more opens nothing of theirs, nor renews its sign-in', async () => {
  await begin('ana@example.com,ben@example.com');
  const [ana, ben] = [visitor(url), visitor(url)];
  await ana.signIn('ana');
  await ben.signIn('ben');
  const given = await token(await code(ben));
  assert.equal(await status(given.access_token), 200);
  const id = gate.store.byEmail('ben@example.com').id;
  const owner = gate.store.byEmail('ana@example.com').id;
  gate.store.change(owner, (next) => (next.team = [{ id: 'c'.repeat(12), person: id, email: 'ben@example.com', role: 'see', since: new Date().toISOString() }]));

  await begin('ana@example.com');
  rmSync(join(data, 'people', id, 'told.json'), { force: true });
  assert.equal(await status(given.access_token), 401);
  const again = await token({ grant_type: 'refresh_token', refresh_token: given.refresh_token });
  assert.deepEqual([again.status, again.error, again.access_token], [400, 'invalid_grant', undefined]);
  assert.equal(existsSync(join(data, 'people', id, 'told.json')), false, 'their own process was not begun');

  // Back on it, the same sign-in goes on.
  await begin('ana@example.com,ben@example.com');
  assert.equal(await status(given.access_token), 200);
  assert.equal((await token({ grant_type: 'refresh_token', refresh_token: given.refresh_token })).status, 200);
});
