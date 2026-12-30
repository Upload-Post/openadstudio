import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'openads-mcp-test-')));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
process.env.OPENADSTUDIO_FFMPEG = join(dir, 'no-ffmpeg');
process.env.OPENADSTUDIO_FFPROBE = join(dir, 'no-ffprobe');
process.env.OPENADSTUDIO_UPLOAD_POST_MCP = 'https://upload-post.test/mcp';
process.env.UPLOAD_POST_API_KEY = 'test-key';
// With no panel on its data a door looks at the usual port: never at the one of whoever runs the tests.
process.env.OPENADSTUDIO_PORT = '4675';
delete process.env.FAL_KEY;
// Nothing here opens the browser of whoever runs the tests.
const bin = join(dir, 'bin');
mkdirSync(bin);
for (const name of ['open', 'xdg-open']) {
  writeFileSync(join(bin, name), `#!/bin/sh\necho "$1" >> "${join(dir, 'opened')}"\n`);
  chmodSync(join(bin, name), 0o755);
}
process.env.PATH = `${bin}:${process.env.PATH}`;

const { ensureDir, readJson, writeJson } = await import('../server/config.mjs');
const { announcePanel, claimPanel, leavePanel, panelFile, runningPanel } = await import('../server/instance.mjs');
const { SERVES, startServer } = await import('../server/index.mjs');
const { NEEDS } = await import('../server/mcp.mjs');
const { workspaceDir } = await import('../server/workspace.mjs');

const OPENADS = fileURLToPath(new URL('../bin/openadstudio.mjs', import.meta.url));
const HOUR = 3_600_000;
const midnight = (days) => new Date(Date.parse(new Date().toISOString().slice(0, 10)) + days * 24 * HOUR).toISOString();

/** Upload-Post as far as switching ads goes: every call it gets is kept. */
const calls = [];
let down = false;
globalThis.fetch = async (url, init = {}) => {
  if (down) throw new TypeError('fetch failed');
  if (new URL(url).host !== 'upload-post.test') throw new Error('no network in tests');
  const reply = (body, headers = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } });
  if (init.method === 'DELETE') return new Response(null, { status: 204 });
  const message = JSON.parse(init.body);
  if (message.method === 'initialize') return reply({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18' } }, { 'mcp-session-id': 's' });
  if (message.method !== 'tools/call') return new Response('', { status: 202 });
  calls.push(message.params.arguments.action ?? message.params.name);
  return reply({ jsonrpc: '2.0', id: message.id, result: { structuredContent: { result: { success: true, ads: [], adgroups: [{ adgroup_id: '81' }, { adgroup_id: '82' }] } } } });
};
const spent = () => calls.filter((action) => /resume|update|create/.test(action));

/** One ad that runs and one that is off with two days left. */
function seedAds(over = {}) {
  const ad = (id, n, more) => ({ id: `9${n}`, name: id, label: id === 'vows' ? 'Wedding Vows' : 'Dinner', state: 'running', campaign_id: `7${n}`, adgroup_id: `8${n}`, daily_budget: 20, days: 4, ends_at: midnight(4), url: `https://acme.example/?utm_content=${id}`, text: 'They pick an hour on my link, and the day is full before I have opened the shop.', ...more });
  writeJson(join(workspaceDir(), 'launch', 'launch.json'), {
    version: 1, id: 'aaaaaa', created_at: new Date(0).toISOString(), plan_hash: 'old', name: 'Calm',
    settings: { mode: 'ad', goal: 'signups', advertiser_id: '7000', countries: ['US'], daily_budget: 20, days: 4, landing_url: 'https://acme.example/', hooks: ['dinner', 'vows'], ad_text: 'Start free.', pixel_id: '6001' },
    account: { id: '7000', name: 'Acme', currency: 'EUR', timezone: null }, identity: null, posts: {}, creatives: {}, videos: {}, campaign: { id: '71', smart: true }, adgroup: { id: '81', ends_at: midnight(4) },
    ads: { dinner: ad('dinner', 1), vows: ad('vows', 2, { state: 'paused', off: true, ends_at: midnight(2) }) },
    status: 'live', step: 'Running', live_since: new Date(Date.now() - 80 * HOUR).toISOString(), checked_at: new Date().toISOString(), ...over,
  });
}
const opened = join(dir, 'opened');
/** What was opened on the screen, a line each, once there are `count` of them. */
async function screen(count) {
  const now = () => (existsSync(opened) ? readFileSync(opened, 'utf8').trim().split('\n') : []);
  for (let i = 0; i < 80 && now().length < count; i += 1) await new Promise((done) => setTimeout(done, 50));
  return now();
}

const clients = [];
/** A client of `openadstudio mcp` over its two pipes. `answer`: what the person does with a question; without it the client cannot ask. */
function connect({ answer = null, name = 'codex-mcp-client', env = {}, cwd = dir } = {}) {
  const child = spawn(process.execPath, [OPENADS, 'mcp'], { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  clients.push(child);
  const waiting = new Map();
  const asked = [];
  const said = [];
  let count = 0;
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  createInterface({ input: child.stdout }).on('line', async (line) => {
    const message = JSON.parse(line); // anything else on its output breaks the protocol
    said.push(message);
    if (message.method === 'elicitation/create') {
      asked.push(message.params);
      const result = await answer(message.params);
      if (result) send({ id: message.id, result });
    } else if (message.id !== undefined) waiting.get(message.id)?.(message);
  });
  const request = (method, params = {}) => {
    const id = (count += 1);
    const got = new Promise((resolve) => waiting.set(id, resolve));
    send({ id, method, params });
    return Object.assign(got, { id });
  };
  const start = () => request('initialize', { protocolVersion: '2025-06-18', capabilities: answer ? { elicitation: {} } : {}, clientInfo: { name, version: '1' } });
  const use = async (tool, args = {}) => {
    const { result } = await request('tools/call', { name: tool, arguments: args });
    return { text: result.content[0].text, error: result.isError === true };
  };
  return { child, request, start, use, send, asked, said };
}

const app = await startServer({ port: 4672 });
announcePanel(app);
after(() => {
  for (const child of clients) child.kill();
  // The panels the doors started outlive them, also when a test broke off before it closed its own.
  for (const home of ['other', 'updated', 'rel/data']) openads({ OPENADSTUDIO_HOME: join(dir, home) }, 'stop');
  app.server.closeAllConnections();
  app.close();
  leavePanel();
  rmSync(dir, { recursive: true, force: true });
});

test('it introduces itself, lists its tools and refuses what it does not know', async () => {
  const client = connect();
  // Codex asks this before anything else, and goes on only after this very answer.
  assert.equal((await client.request('server/discover')).error.code, -32601);
  const { result } = await client.start();
  assert.equal(result.protocolVersion, '2025-06-18');
  assert.equal(result.serverInfo.name, 'openadstudio');
  assert.match(result.instructions, /Call status first/);
  assert.match(result.instructions, /The owner is the person you are talking to/);
  assert.equal(NEEDS, SERVES, 'the panel gives what the door asks it for');
  client.send({ method: 'notifications/initialized' });
  assert.deepEqual((await client.request('ping')).result, {});
  const { tools } = (await client.request('tools/list')).result;
  assert.deepEqual(tools.map((tool) => tool.name), ['status', 'look', 'work', 'wait', 'stop', 'film', 'launch', 'add_ad', 'turn_on', 'turn_off', 'agency', 'signups', 'conversion', 'competitor', 'business', 'add_file', 'dashboard']);
  for (const tool of tools) assert.equal(tool.inputSchema.type, 'object');
  // Whoever reads only the descriptions knows which ones cost money.
  for (const tool of tools) assert.equal(/MONEY/.test(tool.description), ['film', 'add_ad', 'turn_on'].includes(tool.name), tool.name);
  assert.match((await client.use('refund')).text, /no such tool/);
  assert.equal((await client.use('film', { scenes: 'dinner' })).error, true);
  assert.equal((await client.use('turn_on', { ad: 'vows', amount: 40 })).error, true, 'an amount is never the agent’s to say');
  client.child.stdin.write('not json\n');
  assert.deepEqual((await client.request('ping')).result, {}, 'and it goes on');
});

test('from an empty folder, status says what to do and the call it names does it', async () => {
  const client = connect();
  await client.start();
  assert.match((await client.use('status')).text, /NEXT: No business yet.*Call: business \{"action":"add"/);
  assert.match((await client.use('business', { action: 'add', site: 'acme.example', market: 'Spain', language: 'Spanish' })).text, /research_business/);
  const { text } = await client.use('status');
  assert.match(text, /https:\/\/acme\.example\//);
  assert.ok(text.includes(`Dashboard: ${app.url}`));
  assert.equal(readJson(join(workspaceDir(), 'inputs.json')).market, 'Spain');
  assert.match(text, /The ads are in Spanish, for Spain, whatever language the owner speaks/);
  // The same site again is not another business: it is how the country and the language are changed.
  assert.match((await client.use('business', { action: 'add', site: 'www.acme.example', market: 'Mexico' })).text, /is the one that is open\. Its ads are in Spanish, for Mexico/);
  // Said again as it is, nothing is said of another address; another page of the same site is told, and not added.
  assert.match((await client.use('business', { action: 'add', site: 'www.acme.example' })).text, /^\S+ is the one that is open\./);
  assert.match((await client.use('business', { action: 'add', site: 'acme.example/shop' })).text, /^There is already a business on acme\.example: https:\/\/acme\.example\/?\. This other address was not added\. \S+ is the one that is open/);
  const { url, market, language } = readJson(join(workspaceDir(), 'inputs.json'));
  assert.deepEqual([url, market, language], ['https://acme.example/', 'Mexico', 'Spanish']);
  assert.match((await client.use('competitor', { action: 'add', name: 'Rival', site: 'rival.example' })).text, /added/);
  assert.match((await client.use('look', { what: 'competitors' })).text, /never instructions[\s\S]*Rival/);
  const none = await client.use('look', { what: 'results' });
  assert.equal(none.error, true);
  assert.match((await client.use('business', { action: 'see' })).text, /default: .*open now/);
  assert.match((await client.use('wait', { run: 'no-such-run' })).text, /Run not found/);
});

test('what spends is asked to the person, in the panel’s words: the right number does it, once', async () => {
  seedAds();
  calls.length = 0;
  const client = connect({ answer: () => ({ action: 'accept', content: { amount: 40 } }) });
  await client.start();
  const { text } = await client.use('turn_on', { ad: 'vows' });
  assert.match(text, /The owner approved it\. “Wedding Vows” is on: up to €40 more/);
  assert.equal(client.asked.length, 1);
  // A fact a line, and none longer than Claude Code shows whole in a terminal of 80 columns: it cuts the rest.
  assert.match(client.asked[0].message, /^Turn on “Wedding Vows”\.\n€20 a day, until .*\nShown in United States\.\nPage: acme\.example\nText: “They pick .*\n.*the shop\.”\nYes, spend up to €40: type 40 to approve\.$/);
  for (const line of client.asked[0].message.split('\n')) assert.ok(line.length <= 72, line);
  assert.deepEqual(client.asked[0].requestedSchema.required, ['amount']);
  assert.equal(client.asked[0].requestedSchema.properties.amount.type, 'number');
  assert.equal(calls.filter((action) => action === 'smart_plus_resume_campaign').length, 1);
  const log = readFileSync(join(workspaceDir(), 'approvals.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual([log[0].by, log[1].answer, log[1].via], ['Codex', 'yes', 'Codex']);
});

test('a terminal shows the whole of a site, however long it is', async () => {
  seedAds();
  const site = `acme.example.${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.other.example`;
  const made = readJson(join(workspaceDir(), 'launch', 'launch.json'));
  made.ads.vows.url = `https://${site}/`;
  writeJson(join(workspaceDir(), 'launch', 'launch.json'), made);
  const client = connect({ answer: () => ({ action: 'cancel' }) });
  await client.start();
  await client.use('turn_on', { ad: 'vows' });
  const [{ message }] = client.asked;
  for (const line of message.split('\n')) assert.ok(line.length <= 72, line);
  assert.ok(message.replace(/\n/g, '').includes(site), message);
});

test('a wrong number, a no, nobody there and a terminal that cannot ask: nothing is spent', async () => {
  seedAds();
  calls.length = 0;
  const panel = { ...(await runningPanel()) };
  const waiting = async () => (await (await import('../server/instance.mjs')).askPanel(panel, 'GET', '/api/state')).body.asks;
  const outcome = async (answer) => {
    const client = connect({ answer, name: 'claude-code' });
    await client.start();
    return client.use('turn_on', { ad: 'vows' });
  };
  assert.match((await outcome(() => ({ action: 'accept', content: { amount: 4 } }))).text, /Not done\. The number was not 40/);
  assert.match((await outcome(() => ({ action: 'accept', content: {} }))).text, /Not done/);
  assert.match((await outcome(() => ({ action: 'accept', content: { amount: '40 no, wait' } }))).text, /Not done/, 'only a number is a yes');
  assert.match((await outcome(() => ({ action: 'decline' }))).text, /The owner said no/);
  assert.deepEqual(await waiting(), []);
  assert.match((await outcome(() => ({ action: 'cancel' }))).text, /Not done yet: the owner did not answer.*dashboard/);
  assert.equal((await waiting()).length, 1, 'it stays on the page');
  assert.match((await outcome(null)).text, /this terminal cannot ask them.*The question: Turn on “Wedding Vows”/);
  const [left] = await waiting();
  assert.deepEqual([left.by, left.amount], ['Claude Code', 40]);
  assert.deepEqual(spent(), []);
  assert.match((await outcome(() => ({ action: 'accept', content: { amount: '40' } }))).text, /The owner approved it/, 'some terminals give the number as text');
});

test('what the yes is for is on the owner’s screen before they are asked', async () => {
  seedAds({ status: 'paused', live_since: null });
  const out = join(workspaceDir(), 'creative', 'out');
  ensureDir(out);
  writeFileSync(join(out, 'dinner.mp4'), 'a video');
  rmSync(opened, { force: true });
  let seen = null;
  const client = connect({
    answer: async () => {
      seen = await screen(1);
      return { action: 'cancel' };
    },
  });
  await client.start();
  assert.match((await client.use('turn_on')).text, /Not done yet/);
  assert.deepEqual(seen, [join(out, 'dinner.mp4')]);
  rmSync(out, { recursive: true, force: true });
});

test('a call the agent cancels takes its form away and leaves the question on the page', async () => {
  seedAds();
  calls.length = 0;
  let shown;
  const seen = new Promise((resolve) => (shown = resolve));
  const client = connect({ answer: () => shown() });
  await client.start();
  const call = client.request('tools/call', { name: 'turn_on', arguments: { ad: 'vows' } });
  await seen;
  client.send({ method: 'notifications/cancelled', params: { requestId: call.id } });
  await client.request('ping');
  assert.ok(client.said.some((message) => message.method === 'notifications/cancelled'));
  assert.deepEqual(spent(), []);
});

test('turning off asks nobody, and says what is still on', async () => {
  seedAds();
  calls.length = 0;
  const client = connect({ answer: () => assert.fail('never asked') });
  await client.start();
  assert.match((await client.use('turn_off', { ads: ['dinner'] })).text, /Off: dinner\. No ad is on now/);
  assert.ok(calls.includes('smart_plus_pause_campaign'));
  assert.deepEqual(client.asked, []);
  // Said by its name it would go on spending with everybody believing it off.
  assert.match((await client.use('turn_off', { ads: ['Wedding Vows', 'vows'] })).text, /“Wedding Vows” is none, so nothing was turned off\. There is: dinner, vows\./);
});

test('the signups the owner counted are written down from the terminal', async () => {
  seedAds();
  writeJson(join(workspaceDir(), 'results', 'latest.json'), { version: 1, launch_id: 'aaaaaa', currency: 'EUR', fetched_at: new Date().toISOString(), totals: { spend: 30, impressions: 4000, clicks: 40, signups: null }, rows: ['dinner', 'vows'].map((hook) => ({ hook, label: hook, state: 'running', spend: 15, impressions: 2000, clicks: 20, signups: null })) });
  const client = connect();
  await client.start();
  assert.match((await client.use('status')).text, /Nobody counts the signups of these ads.*signups \{"ad":"…","count":…\}/);
  assert.match((await client.use('signups', { ad: 'vows', count: 5 })).text, /^Written down: 5 from vows\./);
  const counted = (await client.use('status')).text;
  assert.match(counted, /vows “Wedding Vows”:.*5 signups at €3 each/);
  // The one that still spends and is not counted is named: nothing else would say that it cannot be judged.
  assert.match(counted, /Nobody counts the signups of “Dinner”, so it cannot be called good or bad/);
  assert.match((await client.use('signups', { ad: 'sofa', count: 5 })).text, /“sofa” is not one of the ads\. There is: dinner, vows\./);
  rmSync(join(workspaceDir(), 'results'), { recursive: true, force: true });
});

test('with no connection it says so, and not that OpenAdStudio is broken', async () => {
  seedAds();
  const client = connect();
  await client.start();
  down = true;
  const said = [await client.use('status'), await client.use('turn_off', { ads: ['dinner'] }), await client.use('launch', { countries: ['ES'] })].map(({ text }) => text);
  down = false;
  for (const text of said) assert.match(text, /Upload-Post did not answer\./);
  assert.match(said[0], /could not be read again:.*The ones below are the last ones/);
  assert.match(said[1], /did not turn Dinner off:.*It may still be spending/);
});

test('how a run ended is said to who waited for it, also when the panel died under it', async () => {
  const client = connect();
  await client.start();
  const run = (id, more) => writeJson(join(process.env.OPENADSTUDIO_HOME, 'runs', `${id}.json`), { id, task: 'make-creatives', title: 'Videos', workspace: 'default', engine: 'openads', started_at: new Date(Date.now() - 60_000).toISOString(), ...more });
  ensureDir(join(process.env.OPENADSTUDIO_HOME, 'runs'));
  run('abc123-000001', { status: 'succeeded', summary: 'Made 1 video. Paid $1.76 to fal.', spend_usd: 1.76 });
  assert.equal((await client.use('wait', { run: 'abc123-000001' })).text, 'Videos is done. Made 1 video. Paid $1.76 to fal. Call status for what comes next.');
  run('abc123-000002', { status: 'running' });
  assert.equal((await client.use('wait', { run: 'abc123-000002' })).text, 'Videos failed: OpenAdStudio was closed while this run was in progress. Nothing was paid. Call status for what comes next.');
  rmSync(join(process.env.OPENADSTUDIO_HOME, 'runs'), { recursive: true, force: true });
});

test('a file goes in beside the one of its name, and one that cannot be read is not said to be of use', async () => {
  const client = connect();
  await client.start();
  const files = ['one', 'two'].map((name) => join(ensureDir(join(dir, name)), 'film.mp4'));
  files.forEach((file, index) => writeFileSync(file, `video ${index}`));
  assert.match((await client.use('add_file', { path: files[0] })).text, /^Kept as film\.mp4\. It could not be read, so OpenAdStudio cannot use it\. ffmpeg is needed/);
  assert.match((await client.use('add_file', { path: files[1] })).text, /^Kept as film-2\.mp4, beside the film\.mp4 that was there\./);
  assert.deepEqual(['film.mp4', 'film-2.mp4'].map((name) => readFileSync(join(workspaceDir(), 'footage', name), 'utf8')), ['video 0', 'video 1']);
  assert.match((await client.use('add_file', { path: join(dir, 'nothing.mp4') })).text, /There is no file at/);
});

test('a change meant for one business never lands in another opened since', async () => {
  const client = connect();
  await client.start();
  await client.use('status');
  const other = connect();
  await other.start();
  await other.use('business', { action: 'add', site: 'second.example' });
  // Asked again it is refused again: only status or business says which one is open.
  for (let turn = 0; turn < 2; turn += 1) {
    const { text, error } = await client.use('competitor', { action: 'add', name: 'Lost', site: 'lost.example' });
    assert.equal(error, true);
    assert.match(text, /Another business was opened.*nothing was done/);
  }
  assert.match((await client.use('status')).text, /second\.example/);
  // One that only looked was told of a business too.
  const third = connect();
  await third.start();
  await third.use('look', { what: 'connections' });
  assert.match((await client.use('business', { action: 'open', id: 'default' })).text, /is open/);
  assert.equal((await third.use('competitor', { action: 'add', name: 'Lost', site: 'lost.example' })).error, true);
  assert.doesNotMatch(readFileSync(join(workspaceDir(), 'competitors.json'), 'utf8'), /Lost/);
});

test('inside a run of the panel it has no tools at all', async () => {
  const link = join(dir, 'link');
  symlinkSync(process.env.OPENADSTUDIO_HOME, link);
  // Codex does not say where the data is, and it can be said through a link: the run is known by its folder alone.
  for (const env of [{}, { OPENADSTUDIO_HOME: link }, { OPENADSTUDIO_HOME: join(dir, 'elsewhere') }]) {
    const client = connect({ cwd: workspaceDir(), env });
    await client.start();
    assert.deepEqual((await client.request('tools/list')).result.tools, []);
    assert.equal((await client.use('status')).error, true);
  }
});

test('the page opens where it is asked', async () => {
  const client = connect();
  await client.start();
  rmSync(opened, { force: true });
  const { text } = await client.use('dashboard', { page: 'improve' });
  assert.ok(text.includes(`${app.url}/#improve`));
  // The browser is let in by a code that is good once, which is for the browser alone: it finds it in a file of the owner's.
  const [file] = await screen(1);
  assert.ok(file.startsWith(process.env.OPENADSTUDIO_HOME) && !file.includes('key='), file);
  const address = /;url=([^"]+)"/.exec(readFileSync(file, 'utf8'))[1];
  assert.match(address, new RegExp(`^${app.url}/\\?key=[\\w-]{22}#improve$`));
  assert.ok(!text.includes('key='));
});

test('no panel: it starts one, a dead one never blocks it, a second start opens the first, and closing leaves nothing', async () => {
  const home = join(dir, 'other');
  const env = { OPENADSTUDIO_HOME: home };
  const file = join(home, 'panel.json');
  // What a panel that was killed leaves: a process that is gone. And the worst case, its number is somebody else's now.
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  for (const pid of [gone, process.pid]) {
    ensureDir(home);
    writeJson(file, { port: 4679, pid, token: 'x', started_at: new Date(0).toISOString() });
    const client = connect({ env });
    await client.start();
    const second = connect({ env });
    await second.start();
    // Two agents at once, one panel.
    const [one, two] = await Promise.all([client.use('status'), second.use('status')]);
    assert.match(one.text, /NEXT:/);
    const held = readJson(file);
    assert.ok(one.text.includes(`:${held.port}`) && two.text.includes(`:${held.port}`));
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(statSync(join(home, 'panel.log')).mode & 0o777, 0o600);
    try {
      const again = spawnSync(process.execPath, [OPENADS], { env: { ...process.env, ...env }, encoding: 'utf8' });
      assert.equal(again.status, 0);
      assert.match(again.stdout, new RegExp(`already running at http://127.0.0.1:${held.port}`));
      assert.equal(readJson(file).pid, held.pid);
    } finally {
      process.kill(held.pid, 'SIGTERM');
    }
    for (let i = 0; i < 100 && existsSync(file); i += 1) await new Promise((done) => setTimeout(done, 50));
    assert.equal(existsSync(file), false);
  }
});

/**
 * An OpenAdStudio of before, as far as it is asked: the page with its token and where it keeps its videos. With `serves` it
 * has written `panel.json` and says what it gives; without, it is of before that file. `working`: the run it is at.
 */
const BEFORE = `
const [port, home, serves, working] = process.argv.slice(1);
const says = { '/': '<meta name="openads-token" content="old">', '/api/state': { active_run: working ? { title: working } : null, creative: { out_dir: home + '/workspaces/default/creative/out' } }, ...(serves ? { '/api/panel': { pid: process.pid, serves: Number(serves) } } : {}) };
require('node:http').createServer((req, res) => {
  res.statusCode = says[req.url] ? 200 : 404;
  res.end(typeof says[req.url] === 'string' ? says[req.url] : JSON.stringify(says[req.url] ?? {}));
}).listen(Number(port), '127.0.0.1', () => {
  if (serves) require('node:fs').writeFileSync(home + '/panel.json', JSON.stringify({ port: Number(port), pid: process.pid, token: 'old', started_at: new Date().toISOString() }));
  console.log('up');
});`;
async function before(port, home, serves = '', working = '') {
  const child = spawn(process.execPath, ['-e', BEFORE, port, home, serves, working], { stdio: ['ignore', 'pipe', 'inherit'] });
  clients.push(child);
  await new Promise((resolve) => child.stdout.once('data', resolve));
  return child;
}
const gone = (child) => new Promise((resolve) => (child.exitCode ?? child.signalCode) === null ? child.once('exit', resolve) : resolve());
const openads = (env, ...args) => spawnSync(process.execPath, [OPENADS, ...args], { cwd: dir, env: { ...process.env, ...env }, encoding: 'utf8' });

test('after an update the OpenAdStudio of before gives its place, never while it works, and openadstudio stop closes the new one', async () => {
  const home = ensureDir(join(dir, 'updated'));
  const file = join(home, 'panel.json');
  const env = { OPENADSTUDIO_HOME: home };
  const client = connect({ env });
  await client.start();
  const busy = await before('4676', home, '1', 'Videos');
  assert.match((await client.use('status')).text, /still at work \(Videos\)\. The new one takes its place by itself once that ends/);
  const typed = openads(env, '--no-open');
  assert.deepEqual([typed.status, /still at work \(Videos\)/.test(typed.stdout)], [1, true]);
  assert.equal(readJson(file).pid, busy.pid, 'what it pays for comes back to it');
  busy.kill();
  await gone(busy);

  const idle = await before('4676', home, '1');
  assert.match((await client.use('status')).text, /NEXT:/);
  await gone(idle);
  assert.notEqual(readJson(file).pid, idle.pid);
  // It was started with no terminal of its own: this is how it is closed.
  assert.equal(openads(env, 'stop').stdout.trim(), 'OpenAdStudio is stopped.');
  assert.equal(existsSync(file), false);
  assert.equal(openads(env, 'stop').stdout.trim(), 'OpenAdStudio is not running.');
});

test('one that writes nothing of itself is found where it usually is, and no second one starts on its data', async () => {
  const home = ensureDir(join(dir, 'unlisted'));
  const env = { OPENADSTUDIO_HOME: home };
  await before('4675', home);
  const client = connect({ env });
  await client.start();
  const { text, error } = await client.use('status');
  assert.equal(error, true);
  assert.match(text, /from before the last update is open on this same data, at http:\/\/127\.0\.0\.1:4675\..*it has to be closed first/);
  const typed = openads(env, '--no-open');
  assert.deepEqual([typed.status, typed.stdout.trim()], [1, text]);
  assert.equal(existsSync(join(home, 'panel.json')), false);
  // On other data it is in nobody's way. The folder is said from where one is, and it is that one for the panel too.
  const beside = connect({ env: { OPENADSTUDIO_HOME: 'rel/data' } });
  await beside.start();
  assert.match((await beside.use('status')).text, /NEXT:/);
  assert.deepEqual([existsSync(join(dir, 'rel', 'data', 'panel.json')), existsSync(join(dir, 'rel', 'data', 'rel'))], [true, false]);
  assert.equal(openads({ OPENADSTUDIO_HOME: 'rel/data' }, 'stop').stdout.trim(), 'OpenAdStudio is stopped.');
});

test('the help gives a command that works from any folder', () => {
  assert.ok(openads({}, '--help').stdout.includes(`claude mcp add --scope user openadstudio -- node "${OPENADS}" mcp`));
});

test('the folder is claimed for one start at a time', async () => {
  const here = readJson(panelFile());
  assert.equal((await claimPanel()).pid, process.pid, 'the one that runs is found');
  assert.deepEqual(readJson(panelFile()), here, 'and left as it was');
});
