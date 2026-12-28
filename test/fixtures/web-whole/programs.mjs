// The programs of the web version as they run, for test/web-whole.test.mjs: `openadstudio serve` started as a command, `openads
// helper` started as Claude Code starts it, and in the place of Claude Code itself whoever calls `signInAgent`, which comes
// in by the door as it does. Nothing of server/ is loaded here: each program is told where its services are when it starts,
// and a program that is not told of all of them is not started, because it would call the real ones.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { speakTo } from '../web-helper/stand-in.mjs';

export const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const PROGRAM = join(ROOT, 'bin', 'openadstudio.mjs');
export const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const pause = (ms) => new Promise((done) => setTimeout(done, ms));
/** What `there()` answers once it is something. */
export async function until(there, what, ms = 30_000) {
  for (const end = Date.now() + ms; ; await pause(40)) {
    const got = await there();
    if (got) return got;
    if (Date.now() > end) throw new Error(`It never came: ${what}`);
  }
}

/** Why nothing can be drawn here, or false. Asked in a program of its own: what the server is told of its services has to be there before its modules are. */
export function lacking() {
  const { status } = spawnSync(process.execPath, ['--input-type=module', '-e', `const { findTools } = await import(${JSON.stringify(new URL('../../../server/helper/doctor.mjs', import.meta.url).href)}); const tools = await findTools(); process.exit(tools && !tools.lacks.length ? 0 : 1);`]);
  return status === 0 ? false : 'there is no ffmpeg that can draw captions';
}

/** A port of this computer that nobody uses. */
export async function freePort() {
  const place = http.createServer().listen(0, '127.0.0.1');
  await new Promise((done) => place.once('listening', done));
  const { port } = place.address();
  await new Promise((done) => place.close(done));
  return port;
}

const CALLS = ['OPENADSTUDIO_UPLOAD_POST_API', 'OPENADSTUDIO_UPLOAD_POST_MCP', 'OPENADSTUDIO_FAL_API', 'OPENADSTUDIO_FAL_MCP'];

/**
 * `openadstudio serve` over the stand-ins of `world`, with everything it keeps in `data`. It is stopped and started again on the
 * same folder and at the same address, as when a new version of it is put on its server. `command`, in the folder `cwd`: what
 * is started, when it is not the one of this repository.
 */
export async function openServer(world, { data, home, port = null, env = {}, command = [PROGRAM, 'serve'], cwd = ROOT }) {
  for (const name of CALLS) if (new URL(world.env[name]).hostname !== '127.0.0.1') throw new Error(`${name} is not a stand-in.`);
  const place = port ?? (await freePort());
  const url = `http://127.0.0.1:${place}`;
  let child = null;
  let log = '';
  const accounts = () => readdirSync(join(data, 'accounts')).map((name) => JSON.parse(readFileSync(join(data, 'accounts', name), 'utf8')));
  const server = {
    url,
    data,
    /** Everything it ever printed. */
    log: () => log,
    async start() {
      const from = log.length;
      child = spawn(process.execPath, command, { cwd, env: { PATH: process.env.PATH, HOME: home, OPENADSTUDIO_URL: url, OPENADSTUDIO_PORT: String(place), OPENADSTUDIO_DATA: data, ...env, ...world.env }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
      // It ends with whoever started it, also when a test is cut: nothing is left running on the computer.
      child.channel.unref();
      for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => (log += text));
      await until(() => log.slice(from).includes('is open at') || child.exitCode !== null, 'the server');
      if (child.exitCode !== null) throw new Error(`openadstudio serve ended (${child.exitCode}): ${log.slice(from)}`);
      return server;
    },
    /** Told to leave, as whoever runs it does. Answers how it ended, `{ code, signal }`. */
    async stop() {
      if (!child || child.exitCode !== null || child.signalCode) return null;
      const gone = new Promise((done) => child.once('exit', (code, signal) => done({ code, signal })));
      child.kill('SIGTERM');
      return gone;
    },
    kill: () => child?.kill('SIGKILL'),
    pid: () => child?.pid,
    idOf: (who) => accounts().find(({ email }) => email === `${who}@example.com`)?.id,
    folderOf: (who) => join(data, 'people', server.idOf(who)),
  };
  return server.start();
}

/**
 * `openadstudio helper` in the folder `folder`, as an agent starts it there. In a test it brings nothing from the internet and
 * opens no browser of its own (NODE_TEST_CONTEXT); `env` changes that. `printed()` is what it said besides its protocol.
 */
export async function openHelper({ url, folder, home, env = {}, client = { name: 'claude-code', title: 'Claude Code', version: '2.1.0' } }) {
  for (const dir of [folder, home]) mkdirSync(dir, { recursive: true });
  let printed = '';
  const child = spawn(process.execPath, [PROGRAM, 'helper'], { cwd: folder, stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TMPDIR: process.env.TMPDIR ?? '/tmp', NODE_TEST_CONTEXT: 'child', OPENADSTUDIO_BRAND: 'off', OPENADSTUDIO_CARDS: 'plain', OPENADSTUDIO_URL: url, ...env } });
  child.stderr.setEncoding('utf8').on('data', (text) => (printed += text));
  const helper = speakTo(child);
  await helper.initialize(client);
  return Object.assign(helper, { child, printed: () => printed, folder });
}

const CLIENT = 'https://claude.ai/oauth/claude-code-client-metadata';
const FORM = { 'content-type': 'application/x-www-form-urlencoded' };
const plain = (text) => text.replace(/&#(\d+);/g, (_all, code) => String.fromCharCode(code));

/**
 * An agent that comes in as Claude Code does, knowing nothing but `<url>/mcp`: it is told to sign in, reads where, and opens
 * the browser of the person (`browser`, the small one of scripts/fake-services.mjs), who says yes on the page. Answers its
 * tools: `call(name, args)` with the words, and `next()` with the step that `status` names.
 */
export async function signInAgent(url, browser, { say = (page) => page } = {}) {
  let access = null;
  let session = null;
  let count = 0;
  /** Everything its tools ever said. */
  const heard = [];
  const post = (body) => fetch(`${url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', ...(access ? { authorization: `Bearer ${access}` } : {}), ...(session ? { 'mcp-session-id': session } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', ...body }) });
  const json = async (to) => (await fetch(to)).json();

  const closed = await post({ id: 0, method: 'initialize', params: {} });
  if (closed.status !== 401) throw new Error(`The door is open to anybody: ${closed.status}`);
  const about = await json(/resource_metadata="([^"]+)"/.exec(closed.headers.get('www-authenticate'))[1]);
  const issuer = await json(`${about.authorization_servers[0]}/.well-known/oauth-authorization-server`);
  if (!issuer.client_id_metadata_document_supported) throw new Error('Claude Code would have to register itself.');
  const verifier = randomBytes(32).toString('base64url');
  const [state, redirect_uri] = [randomBytes(16).toString('base64url'), `http://localhost:${await freePort()}/callback`];
  const asked = { response_type: 'code', client_id: CLIENT, redirect_uri, state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource: about.resource, scope: issuer.scopes_supported.join(' ') };
  const page = say(await (await browser.go(`${issuer.authorization_endpoint}?${new URLSearchParams(asked)}`)).text());
  const hidden = Object.fromEntries([...page.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map(([, name, value]) => [name, plain(value)]));
  const said = await browser.ask('POST', '/oauth/authorize', { headers: FORM, body: new URLSearchParams({ ...hidden, answer: 'yes' }).toString() });
  const back = new URL(said.headers.get('location') ?? `${url}/?said=${said.status}`);
  if (!back.href.startsWith(redirect_uri) || back.searchParams.get('state') !== state || back.searchParams.get('iss') !== issuer.issuer) throw new Error(`It was not let in: ${back.href}`);
  const given = await (await fetch(issuer.token_endpoint, { method: 'POST', headers: FORM, body: new URLSearchParams({ grant_type: 'authorization_code', code: back.searchParams.get('code'), redirect_uri, client_id: CLIENT, code_verifier: verifier, resource: about.resource }) })).json();
  access = given.access_token;

  const hello = await post({ id: (count += 1), method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: { elicitation: {} }, clientInfo: { name: 'claude-code', title: 'Claude Code', version: '2.1.0' } } });
  session = hello.headers.get('mcp-session-id');
  const { result } = await hello.json();
  await post({ method: 'notifications/initialized' });

  const agent = {
    heard,
    access,
    instructions: result.instructions,
    tools: async () => (await (await post({ id: (count += 1), method: 'tools/list' })).json()).result.tools,
    /** One of its tools. `{ text, failed, status }`: `status` is the server's, 401 once it is disconnected. */
    async use(name, args = {}) {
      const answer = await post({ id: (count += 1), method: 'tools/call', params: { name, arguments: args } });
      if (!answer.ok) return { status: answer.status, text: '', failed: true };
      const { result: got } = await answer.json();
      const text = got.content.map((item) => item.text).join('\n');
      heard.push(text);
      return { status: 200, text, failed: Boolean(got.isError) };
    },
    /** The same for one that has to go well: its words. */
    async call(name, args = {}) {
      const { text, failed, status } = await agent.use(name, args);
      if (failed) throw new Error(`${name} ${JSON.stringify(args)}: ${status} ${text}`);
      return text;
    },
    /** What comes next, as whoever reads `status` has it: the words and the call. */
    async next() {
      const words = await agent.call('status');
      const [, line, name, args = '{}'] = /^NEXT: (.*)\. Call: ([a-z_]+)(?: (\{.*\}))?$/m.exec(words) ?? [];
      if (!line) throw new Error(`Nothing comes next: ${words}`);
      return { say: line, name, args: JSON.parse(args), words };
    },
  };
  return agent;
}
