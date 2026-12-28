// What keeps people apart when something changes in the middle: somebody is taken out, signs out or disconnects their agent
// while a request of theirs is still on its way or a piece of work goes on; and what a process, a signal or a folder that is
// imported may not reach. The programs are the real ones, over the stand-ins of scripts/fake-services.mjs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { startServices, visitor } from '../scripts/fake-services.mjs';
import { onTheirComputer } from './fixtures/web-bring/computer.mjs';
import { ROOT, openServer, pause, signInAgent } from './fixtures/web-whole/programs.mjs';

const scratch = mkdtempSync(join(tmpdir(), 'ost-'));
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_STORAGE', 'OPENADSTUDIO_HELPER']) delete process.env[name];
process.env.OPENADSTUDIO_HOME = join(scratch, 'nobody');
const PROGRAM = join(ROOT, 'bin', 'openadstudio.mjs');

let world;
let server;
let ana;
before(async () => {
  world = await startServices({ folder: join(scratch, 'made-up') });
  // A debugger that opened would take any port, and never the one of somebody at work on this computer.
  server = await openServer(world, { data: join(scratch, 'd'), home: join(scratch, 'home'), command: ['--inspect-port=0', PROGRAM, 'serve'] });
  ana = await visitor(server.url).signIn('ana');
  const agent = await signInAgent(server.url, ana);
  await agent.call('business', { action: 'add', site: 'slotly.example' });
});
after(async () => {
  await server?.stop();
  await world?.close();
  rmSync(scratch, { recursive: true, force: true });
});

const state = async () => (await ana.api('GET', '/api/state')).body;
const ticketIn = (words) => /\{"ticket":"([^"]+)"\}/.exec(words)?.[1] ?? null;
/** How a ticket is answered, as the helper asks with it. */
const ticketSays = async (ticket) => (await fetch(`${server.url}/helper/job`, { headers: { 'x-openads-ticket': ticket, 'x-openads-helper': '0.2.0; macOS; ffmpeg 9.1; whisper yes; chrome no' } })).status;
const stopWork = async () => {
  const { active_run: run } = await state();
  if (run) await ana.api('POST', `/api/runs/${run.id}/cancel`, {});
};

/** A request whose body is still on its way: `rest()` sends what is left of it and answers `{ status, text }`. */
async function halfSent(method, path, body, headers) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const req = http.request(`${server.url}${path}`, { method, headers: { 'content-type': 'application/json', ...headers, 'content-length': Buffer.byteLength(text) } });
  const answer = new Promise((done, failed) => {
    req.once('error', failed);
    req.once('response', async (res) => {
      let said = '';
      for await (const chunk of res.setEncoding('utf8')) said += chunk;
      done({ status: res.statusCode, text: said });
    });
  });
  req.write(text.slice(0, 1));
  await pause(200);
  return { rest: () => (req.end(text.slice(1)), answer) };
}
const toolCall = (agent, name, args) => halfSent('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { authorization: `Bearer ${agent.access}` });
const asPage = (who) => ({ cookie: [...who.cookies].map((one) => one.join('=')).join('; '), origin: server.url, 'x-openads-token': who.token });

/** Ben, in the ads of ana, with his agent on them. */
async function benComesIn(role) {
  const { body } = await ana.api('POST', '/auth/people', { email: 'ben@example.com', role });
  const ben = await visitor(server.url).signIn('ben');
  const { pathname } = new URL(body.made.link);
  const token = /name="token" value="([^"]+)"/.exec(await (await ben.go(pathname)).text())[1];
  await ben.ask('POST', pathname, { body: new URLSearchParams({ token }).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  await ben.open();
  const [{ id }] = (await ana.api('GET', '/auth/people')).body.people;
  return { ben, id, agent: await signInAgent(server.url, ben) };
}

test('what the agent of a guest had begun to send is not done once they were taken out, or may only look', async () => {
  const { ben, id, agent } = await benComesIn('run');
  const [work, look, page] = [await toolCall(agent, 'work', { what: 'research_business' }), await toolCall(agent, 'status', {}), await halfSent('POST', '/api/requests', { task: 'count-results' }, asPage(ben))];
  assert.equal((await ana.api('PATCH', `/auth/people/${id}`, { role: 'see' })).status, 200);
  const lowered = await work.rest();
  assert.equal(ticketIn(lowered.text.replaceAll('\\"', '"')), null, lowered.text);
  assert.match(lowered.text, /You can look at these ads, and not change them/);

  const late = await toolCall(agent, 'work', { what: 'research_business' });
  assert.equal((await ana.api('DELETE', `/auth/people/${id}`)).status, 200);
  for (const one of [late, look]) {
    const { status, text } = await one.rest();
    assert.equal(status, 401, text);
    assert.match(text, /This sign-in is over/);
  }
  assert.equal((await page.rest()).status, 403);
  const { active_run: run, requests } = await state();
  assert.deepEqual([run, requests], [null, []]);
});

test('disconnecting an agent ends what it had begun, with its ticket, before the page is answered', async () => {
  const agent = await signInAgent(server.url, ana);
  const ticket = ticketIn(await agent.call('work', { what: 'research_business' }));
  assert.equal(await ticketSays(ticket), 200);
  const { cloud } = await state();
  // The last one that was connected is the first that was seen now.
  const { id } = cloud.agents.toSorted((one, other) => Date.parse(other.since) - Date.parse(one.since))[0];
  assert.equal((await ana.api('DELETE', `/oauth/agents/${id}`)).status, 200);
  assert.equal(await ticketSays(ticket), 410);
  assert.equal((await state()).active_run, null);
  assert.equal((await agent.use('status')).status, 401);
});

test('work that two agents have a ticket of goes on with the one that is left', async () => {
  const known = new Set((await state()).cloud.agents.map(({ id }) => id));
  const first = await signInAgent(server.url, ana);
  const { id } = (await state()).cloud.agents.find((one) => !known.has(one.id));
  const second = await signInAgent(server.url, ana);
  const [one, other] = [ticketIn(await first.call('work', { what: 'research_business' })), ticketIn(await second.call('work', { what: 'research_business' }))];
  assert.deepEqual([await ticketSays(one), await ticketSays(other)], [200, 200]);
  await ana.api('DELETE', `/oauth/agents/${id}`);
  assert.deepEqual([await ticketSays(one), await ticketSays(other)], [410, 200]);
  assert.equal((await state()).active_run?.status, 'running');
  await stopWork();
  assert.equal(await ticketSays(other), 410);
});

test('what a page had begun to send is not done once they signed out there', async () => {
  const phone = await visitor(server.url).signIn('ana');
  const [invites, asks] = [await halfSent('POST', '/auth/people', { email: 'eve@example.com', role: 'approve' }, asPage(phone)), await halfSent('POST', '/api/requests', { task: 'count-results' }, asPage(phone))];
  assert.equal((await phone.api('POST', '/auth/sign-out')).status, 200);
  for (const one of [invites, asks]) assert.equal((await one.rest()).status, 401);
  assert.deepEqual((await ana.api('GET', '/auth/people')).body.people, []);
  assert.deepEqual((await state()).requests, []);
});

test('no signal opens a debugger in the server, nor in the process of a person', async () => {
  const { body } = await ana.api('GET', '/api/panel');
  process.kill(server.pid(), 'SIGUSR1');
  process.kill(body.pid, 'SIGUSR1');
  await pause(600);
  assert.doesNotMatch(server.log(), /Debugger/);
  assert.doesNotMatch(readFileSync(join(server.folderOf('ana'), 'panel.log'), 'utf8'), /Debugger/);
  assert.equal((await ana.api('GET', '/api/panel')).body.pid, body.pid, 'and both go on');
});

test('an import takes nothing from outside the folder it is given, whatever is linked in it', async () => {
  // It is refused while she is in hers, whatever the folder has.
  await server.stop();
  const run = async (home) => {
    const child = spawn(process.execPath, [PROGRAM, 'import', home, '--email', 'ana@example.com'], { env: { PATH: process.env.PATH, HOME: join(scratch, 'home'), OPENADSTUDIO_DATA: server.data, ...world.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => (said += text));
    const code = await new Promise((done) => child.once('close', done));
    return { code, said };
  };
  const outside = join(scratch, 'outside');
  mkdirSync(outside);
  let count = 0;
  /** The folder of a computer where one of its parts was put somewhere else, with a link in its place. */
  const linked = async (path) => {
    const { home, root } = await onTheirComputer(join(scratch, `computer-${(count += 1)}`), { id: 'potluck', site: 'https://potluck.example/', called: 'Potluck', others: 1 });
    const place = path.startsWith('cache') ? join(home, path) : join(root, path);
    renameSync(place, join(outside, `part-${count}`));
    symlinkSync(join(outside, `part-${count}`), place);
    return home;
  };
  const there = () => readdirSync(join(server.folderOf('ana'), 'workspaces'));
  const had = there();
  for (const path of ['', 'ads', 'creative', 'creative/assets', 'creative/plan.json', 'inputs.json', 'cache/posters']) {
    const { code, said } = await run(await linked(path));
    assert.equal(code, 1, `${path}: ${said}`);
    assert.match(said, /is a link that leads out of .*, so nothing was brought\./, path);
  }
  assert.deepEqual(there(), had);
});
