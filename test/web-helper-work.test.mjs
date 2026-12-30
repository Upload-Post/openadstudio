// The helper at work (server/helper), from the ticket to what OpenAdStudio keeps: started as a program and spoken to over stdin
// and stdout as Codex and Claude Code do, with the real ffmpeg, and a stand-in of the server on this computer.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { dir, envFor, sweep } from './fixtures/web-helper/sealed.mjs';
import { until } from './fixtures/web-whole/programs.mjs';

const { findTools } = await import('../server/helper/doctor.mjs');
const { toolbox } = await import('../server/helper/index.mjs');
const { ffmpeg, mp4Facts, pictureFacts, probe } = await import('../server/media.mjs');
const { openWorkspace } = await import('../server/config.mjs');
const { canProxy } = await import('../server/helper/proxy.mjs');
const studio = await import('../server/studio.mjs');
const { businessIn, cutByHand, filmed, planOf, put, scene } = await import('./fixtures/web-helper/business.mjs');
const { speakTo, standIn } = await import('./fixtures/web-helper/stand-in.mjs');

const tools = await findTools();
const needs = { skip: tools && !tools.lacks.length ? false : 'there is no ffmpeg that can draw captions' };
const BIN = fileURLToPath(new URL('../bin/openadstudio.mjs', import.meta.url));

const closing = [];
after(async () => {
  for (const close of closing.reverse()) await close();
  sweep();
});
let count = 0;
const scratch = (name) => {
  const folder = join(realpathSync(dir), `${name}-${(count += 1)}`);
  mkdirSync(folder, { recursive: true });
  return folder;
};
const hashOf = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const json = (...path) => JSON.parse(readFileSync(join(...path), 'utf8'));

/** OpenAdStudio with one business, in a folder like the one it has on the server. */
async function world({ plan = null, ...options } = {}) {
  const home = scratch('server');
  const root = businessIn(join(home, 'workspaces', 'default'), { plan });
  const server = await standIn({ root, ...options });
  closing.push(() => server.close());
  return Object.assign(server, { home });
}

/** Starts the helper as the settings of an agent do, with the folder it is open in. */
function helper(server, folder, { env = {}, cwd = folder, name = 'codex', title = null } = {}) {
  const child = spawn(process.execPath, [BIN, 'helper'], { cwd, env: envFor({ OPENADSTUDIO_URL: server.url, ...env }), stdio: ['pipe', 'pipe', 'pipe'] });
  let told = '';
  child.stderr.on('data', (chunk) => (told += chunk));
  const agent = speakTo(child);
  let over = false;
  child.once('exit', () => (over = true));
  closing.push(async () => {
    if (!over) await agent.close();
  });
  return Object.assign(agent, { child, told: () => told, hello: () => agent.initialize({ name, ...(title ? { title } : {}), version: '1' }) });
}
/** The end every one of these has: nothing but the protocol was written, nothing went wrong in silence, and no ticket went to a file's address. */
async function wellEnded(agent, server) {
  assert.equal(await agent.close(), 0);
  assert.deepEqual(agent.odd, []);
  assert.equal(agent.told(), '');
  assert.equal(server.log.filter((one) => one.what === 'LEAK').length, 0);
}
const mirrorIn = (folder) => join(folder, 'openadstudio', 'workspaces', 'default');
const asksOf = (server, what) => server.log.filter((one) => one.what === what).length;
/** What a tool says are pictures to look at. */
const picturesIn = (text) => [...text.matchAll(/: (\/.+?\.(?:png|jpg)|[A-Z]:\\.+?\.(?:png|jpg))$/gm)].map((found) => found[1]);

/** The proxy of a network that lets nothing out. Answers what it was asked for. */
async function shutProxy() {
  const asked = [];
  const proxy = createServer((req, res) => {
    asked.push(req.url);
    res.writeHead(403).end();
  }).on('connect', (req, socket) => {
    asked.push(req.url);
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
  });
  await new Promise((done) => proxy.listen(0, '127.0.0.1', done));
  closing.push(() => new Promise((done) => proxy.close(done)));
  return { url: `http://127.0.0.1:${proxy.address().port}`, asked };
}
const throughOne = { skip: canProxy() ? needs.skip : 'this Node cannot go through a proxy' };

test('a plan, as Codex does it: begun, checked, drafted, put right and sent', needs, async () => {
  let refused = 0;
  const server = await world({ check: (plan) => ({ checks: plan.hooks[0].name === 'Too bold' ? [{ id: 'claim', level: 'fail', scene: 'quiet-phone', at: 3.1, what: 'It promises what nobody can prove.', fix: 'Say what it does.' }] : [] }) });
  const { ticket, job } = server.begin('plan-creatives', { title: 'Ad plan', options: { from: 'formats' }, refuse: (body) => (body.files['creative/plan.json'] && refused++ === 0 ? ['The id of a scene is taken.'] : []) });
  const folder = scratch('My ads, it’s [1] test');
  const codex = helper(server, folder);

  const hello = await codex.hello();
  assert.equal(hello.protocolVersion, '2025-06-18');
  assert.equal(hello.serverInfo.name, 'openadstudio-helper');
  // Claude Code cuts what a server says of itself at 4,096 characters; Codex may show only the first 512.
  assert.ok(hello.instructions.length < 4000);
  for (const word of ['ticket', 'begin', 'send', 'wait']) assert.ok(hello.instructions.slice(0, 512).includes(word), word);
  assert.deepEqual((await codex.tools()).map((tool) => tool.name), ['begin', 'check', 'draft', 'send', 'wait', 'stop', 'add_file', 'doctor']);
  assert.deepEqual((await codex.ask('ping')).result, {});
  assert.equal((await codex.ask('resources/list')).error.code, -32601);

  assert.match((await codex.call('begin', { ticket: 'run-1234' })).text, /That is not a ticket/);
  assert.match((await codex.call('check', { ticket })).text, /does not know that work yet.*Call begin/);
  const begun = await codex.call('begin', { ticket });
  assert.equal(begun.failed, false, begun.text);
  const root = mirrorIn(folder);
  assert.ok(begun.text.includes(join(root, 'brief.md')));
  assert.match(readFileSync(join(root, 'brief.md'), 'utf8'), /Slotly/);
  assert.equal(readFileSync(join(folder, 'openadstudio', '.gitignore'), 'utf8'), '*\n');
  assert.match((await codex.call('check', { ticket })).text, /There is no creative\/plan\.json yet/);

  put(root, 'creative/plan.json', '{ "hooks": [ }');
  const broken = await codex.call('check', { ticket });
  assert.ok(broken.failed && /creative\/plan\.json is not valid JSON \(line 1: /.test(broken.text), broken.text);

  put(root, 'creative/plan.json', planOf(scene('quiet-phone', { name: 'Too bold' })));
  const checked = await codex.call('check', { ticket });
  assert.match(checked.text, /FAIL · quiet-phone, second 3\.1: It promises what nobody can prove\. Say what it does\./);
  assert.match(checked.text, /about \$0\.96 to film/);
  const [sheet] = picturesIn(checked.text);
  assert.equal(pictureFacts(readFileSync(sheet)).type, 'image/png');

  put(root, 'creative/plan.json', planOf(scene('quiet-phone')));
  assert.match((await codex.call('check', { ticket })).text, /Nothing is wrong by the checks/);
  const drafted = await codex.call('draft', { ticket });
  assert.match(drafted.text, /^Round 1 of 3: 1 draft is cut\. Nothing was paid\./);
  assert.ok(pictureFacts(readFileSync(picturesIn(drafted.text)[0])).width > 500);
  assert.match((await codex.call('draft', { ticket, scenes: ['gone'] })).text, /There is no scene “gone” in the plan\. Its scenes are quiet-phone\./);

  // OpenAdStudio does not take it at first: nothing but the plan has been sent, and the same call takes it when it is right.
  const back = await codex.call('send', { ticket, reply: 'One scene.' });
  assert.ok(back.failed);
  assert.match(back.text, /OpenAdStudio did not take it yet\. .*\n- The id of a scene is taken\.\nPut it right in the same files and call send again\./);
  assert.deepEqual([asksOf(server, 'put'), job.sent.length, job.sent[0].done], [0, 1, false]);
  const sent = await codex.call('send', { ticket, reply: 'One scene.' });
  assert.equal(sent.failed, false, sent.text);
  assert.match(sent.text, /^Done: “Ad plan” is on their dashboard\./);
  assert.deepEqual([job.over, job.sent.at(-1).done, job.sent.at(-1).reply], ['This work is done.', true, 'One scene.']);

  // What OpenAdStudio has now: the plan, the sketch the scene is filmed from, and the free draft, each what its record says.
  const names = readdirSync(join(server.root, 'creative', 'sketch'));
  assert.equal(names.length, 1);
  const sketch = mp4Facts(readFileSync(join(server.root, 'creative', 'sketch', names[0])));
  assert.deepEqual([sketch.indexed, sketch.width, sketch.height, sketch.video, sketch.sound, Math.round(sketch.seconds)], [true, 720, 1280, 'h264', null, 6]);
  const draft = join(server.root, 'creative', 'draft', 'quiet-phone');
  const record = json(`${draft}.json`);
  assert.deepEqual([record.draft, record.sketch, record.sha256], [true, true, hashOf(`${draft}.mp4`)]);
  assert.equal(pictureFacts(readFileSync(`${draft}.jpg`)).type, 'image/jpeg');
  // Said of this computer with every request, and never whose it is.
  assert.match(server.log.find((one) => one.what === 'GET /helper/job').headers['x-openads-helper'], /^[\d.]+; [\w ]+; ffmpeg \S+; whisper (yes|no); chrome (yes|no)$/);
  assert.match((await codex.call('begin', { ticket })).text, /is done\. Its ticket is not good any more\./);
  await wellEnded(codex, server);
});

/** A film cut once, by Claude Code and from a bucket, for the tests that look at what came of it. */
let once = null;
const finished = () => (once ??= (async () => {
  const plan = planOf(scene('quiet-phone'), scene('late-call', { place: 'A garage at night.' }));
  const cuts = [40_000];
  const server = await world({ plan, kind: 'bucket', trouble: (what, { path } = {}) => (what === 'get' && path.includes('take-') ? cuts.shift() : null), media: (job) => (job.task === 'judge-creatives' ? ['creative/out/quiet-phone.mp4'] : []) });
  const film = await filmed(server.root, plan, 'quiet-phone', { ffmpeg });
  const { ticket, job } = server.begin('finish-creatives', { title: 'Finish', options: { hooks: ['quiet-phone'], draw: ['late-call'] }, films: [{ id: 'quiet-phone', path: film }] });
  // Claude Code starts it in no folder of its own and says which one is open.
  const folder = scratch('Mis anuncios (2) [é]');
  const claude = helper(server, folder, { cwd: scratch('elsewhere'), env: { CLAUDE_PROJECT_DIR: folder }, name: 'claude-code', title: 'Claude Code' });
  await claude.hello();
  const begun = await claude.call('begin', { ticket });
  const cut = join(mirrorIn(folder), 'creative', 'cut', 'quiet-phone');
  const early = [await claude.call('draft', { ticket }), await claude.call('check', { ticket }), await claude.call('send', { ticket, reply: 'Cut.' })];
  await cutByHand(cut, { ffmpeg });
  early.push(await claude.call('send', { ticket, reply: 'Cut.' }));
  const checked = await claude.call('check', { ticket });
  return { server, film, job, folder, claude, begun, cut, early, checked, brief: readFileSync(join(mirrorIn(folder), 'brief.md'), 'utf8'), done: await claude.call('send', { ticket, reply: 'I cut it to eight seconds.' }) };
})());

test('a film is cut by the agent itself: it comes in pieces, is laid out with its brief, and the video is measured, sent and kept', needs, async () => {
  const { server, film, job, folder, begun, cut, early, checked, brief, done } = await finished();
  assert.equal(begun.failed, false, begun.text);
  assert.ok(begun.text.startsWith('The film of quiet-phone is ready for you to cut.') && begun.text.includes(cut) && begun.text.includes(join(mirrorIn(folder), 'brief.md')), begun.text);
  assert.deepEqual(['film.mp4', 'film-1.jpg', 'said.json', 'fonts'].filter((name) => !existsSync(join(cut, name))), []);
  // What it is told is all in one place, says how this computer is spoken to, and leaves nothing to fill in.
  assert.match(brief, /^# Finish\n[\s\S]*`check` measures the video you made[\s\S]*# Task: cut the video/);
  assert.match(brief, /Nobody could listen to the film on this computer/);
  assert.doesNotMatch(brief, /\{\{|undefined|There is a video of it already/);

  // No draft of a film; nothing to measure or to send before there is a video; and none goes that nobody looked at.
  assert.deepEqual(early.map(({ failed }) => failed), [true, false, true, true]);
  assert.match(early[0].text, /you make the video itself\. Call check/);
  assert.match(early[1].text, /^It cannot be sent as it is:\n- There is no video\.mp4/);
  assert.match(early[2].text, /no video\.mp4/);
  assert.match(early[3].text, /Nobody has looked at this video yet\. Call check/);
  assert.equal(checked.failed, false, checked.text);
  assert.match(checked.text, /^It lasts 8[\d.]* s, 1080x1920, 24 frames a second\. Loudness -\d/);
  assert.match(checked.text, /- 0 s “My phone has been quiet all day\.”: nobody could listen to it/);
  assert.ok(checked.text.includes(join(cut, 'check-1.jpg')) && existsSync(join(cut, 'check-1.jpg')));

  assert.equal(done.failed, false, done.text);
  assert.match(done.text, /^Done: “Finish” is on their dashboard\./);
  assert.ok(existsSync(join(mirrorIn(folder), 'creative', 'out', 'quiet-phone.mp4')));

  // The scene that had no sketch goes first, and the video at the end, with what the agent says of it, which closes the work.
  assert.deepEqual(job.sent.map((body) => body.done), [false, true]);
  assert.equal(job.sent[1].reply, 'I cut it to eight seconds.');
  assert.deepEqual(server.log.filter((one) => one.what === 'get' && one.path === film).map((one) => one.from), [0, 40_000]);
  const out = join(server.root, 'creative', 'out', 'quiet-phone');
  const facts = mp4Facts(readFileSync(`${out}.mp4`).subarray(0, 256 * 1024));
  assert.deepEqual([facts.indexed, facts.width, facts.height, facts.video, facts.sound], [true, 1080, 1920, 'h264', 'aac']);
  const record = json(`${out}.json`);
  assert.ok(Math.abs(facts.seconds - record.seconds) < 0.3 && Math.abs((await probe(`${out}.mp4`)).seconds - record.seconds) < 0.3);
  assert.equal(record.sha256, hashOf(`${out}.mp4`));
  assert.ok(json(`${out}.check.json`).measures, 'it was measured');
  assert.match(record.how, /^Words at y 1400/);
  assert.deepEqual([record.shots.map(({ id }) => id), record.pieces], [['l1', 'l2', 'l3', 'end'], [{ at: 0, from: 0, to: 6 }]]);
  const cover = pictureFacts(readFileSync(`${out}-cover.jpg`));
  assert.deepEqual([cover.type, cover.width, cover.height], ['image/jpeg', 1080, 1920]);
  assert.equal(readdirSync(join(server.root, 'creative', 'sketch')).length, 1);
  assert.ok(existsSync(join(server.root, 'creative', 'draft', 'late-call.mp4')));
  assert.ok(job.said.length > 0 && job.said.every((line) => line.length < 300), 'the page was told how it went');

  // Of the plan as OpenAdStudio has it: the fingerprint worked out here is the one it works out there.
  process.env.OPENADSTUDIO_HOME = server.home;
  openWorkspace('default');
  assert.equal(record.version_hash, studio.versionHash(studio.readPlan('default').plan, 'quiet-phone', { ws: 'default' }));
  assert.equal(studio.madeVideos('default').find((video) => video.hook === 'quiet-phone').current, true);
});

test('a film that is not of the scene as it is now is not cut: it says why, and the work can be begun again', needs, async () => {
  const plan = planOf(scene('quiet-phone'));
  const server = await world({ plan });
  const film = await filmed(server.root, plan, 'quiet-phone', { ffmpeg });
  // The film of another take: not of this scene as it is now.
  const other = film.replace(/take-\w+/, 'take-0123456789abcdef');
  put(server.root, other, readFileSync(join(server.root, film)));
  const { ticket, job } = server.begin('finish-creatives', { options: { hooks: ['quiet-phone'], draw: [] }, films: [{ id: 'quiet-phone', path: other }] });
  const agent = helper(server, scratch('folder'));
  await agent.hello();
  const said = await agent.call('begin', { ticket });
  assert.ok(said.failed);
  assert.match(said.text, /^The film of “The quiet phone” could not be brought: The film that came is not of this scene as it is now\. It is not lost: call begin again/);
  assert.deepEqual([job.sent.length, job.over ?? null], [0, null], 'nothing was said to be over');
  await wellEnded(agent, server);
});

test('a second opinion is given pictures, and the sound too when the agent can listen', needs, async () => {
  const { server, folder, claude } = await finished();
  const pictures = (root) => readdirSync(join(root, 'creative', 'judge'));
  const root = mirrorIn(folder);
  const { ticket, job } = server.begin('judge-creatives', { title: 'Second opinion' });
  const before = asksOf(server, 'get');
  const begun = await claude.call('begin', { ticket });
  assert.match(begun.text, /let a new agent with nothing of it judge them/);
  assert.equal(asksOf(server, 'get'), before, 'the video is here already');
  assert.ok(pictures(root).some((name) => /\.(png|jpg)$/.test(name)) && !pictures(root).some((name) => name.endsWith('.mp3')), pictures(root).join(', '));
  assert.match((await claude.call('send', { ticket, reply: 'It is fine.' })).text, /creative\/judge\.json is not written yet/);
  put(root, 'creative/judge.json', { versions: [] });
  assert.match((await claude.call('send', { ticket, reply: 'It is fine.' })).text, /does not say what the brief asks/);
  put(root, 'creative/judge.json', { versions: [{ hook: 'quiet-phone', scores: { stop: 7, acting: 6, clear: 8, ending: 7 }, why: 'Clear and calm.', must_fix: [], for_the_planner: [] }], best: 'quiet-phone' });
  assert.equal((await claude.call('send', { ticket, reply: 'It is fine.' })).failed, false);
  // The fingerprints of what it looked at go with it: OpenAdStudio takes no opinion on another video.
  assert.equal(JSON.parse(job.sent.at(-1).files['creative/judge/index.json']).versions[0].hook, 'quiet-phone');
  await wellEnded(claude, server);

  // The same work for an agent that can listen, on another computer: it brings the video.
  const other = scratch('folder');
  const codex = helper(server, other);
  await codex.hello();
  assert.equal((await codex.call('begin', { ticket: server.begin('judge-creatives').ticket })).failed, false);
  assert.ok(pictures(mirrorIn(other)).includes('quiet-phone-sound.mp3'), pictures(mirrorIn(other)).join(', '));
  assert.equal(server.log.filter((one) => one.what === 'get').at(-1).path, 'creative/out/quiet-phone.mp4');
  await wellEnded(codex, server);
});

test('research is written and sent, what is missing or misnamed is said, and the logo they name goes with it', async () => {
  const server = await world();
  const folder = scratch('folder');
  const agent = helper(server, folder);
  await agent.hello();
  const root = mirrorIn(folder);
  const ads = server.begin('research-ads', { title: 'Winning ads' });
  assert.equal((await agent.call('begin', { ticket: ads.ticket })).failed, false);
  assert.match((await agent.call('send', { ticket: ads.ticket, reply: '…' })).text, /patterns\.json is not written yet\. Write it in /);
  put(root, 'patterns.json', { patterns: [{ id: 'new-one', statement: 'Short and calm.', evidence: 'Two ads.', seen_in: [] }], tests: [] });
  put(root, 'ads/Meta 1.json', { id: 'meta-1' });
  assert.match((await agent.call('send', { ticket: ads.ticket, reply: '…' })).text, /ads\/Meta 1\.json: a file there is named with lower-case letters/);
  rmSync(join(root, 'ads', 'Meta 1.json'));
  put(root, 'ads/meta-1.json', { id: 'meta-1', advertiser: 'Somebody' });
  // A picture of theirs: 64 by 64.
  const logo = join(folder, 'our logo.png');
  const head = Buffer.alloc(64);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(head);
  head.writeUInt32BE(64, 16);
  head.writeUInt32BE(64, 20);
  writeFileSync(logo, head);
  assert.match((await agent.call('add_file', { path: logo, ticket: ads.ticket })).text, /It is their logo now/);
  const sent = await agent.call('send', { ticket: ads.ticket, reply: 'Three lines.' });
  assert.equal(sent.failed, false, sent.text);
  assert.deepEqual(Object.keys(ads.job.sent.at(-1).files).sort(), ['ads/meta-1.json', 'brand.json', 'patterns.json']);
  assert.equal(hashOf(join(server.root, 'footage', 'brand-logo.png')), hashOf(logo));
  assert.equal(json(server.root, 'brand.json').logo, 'brand-logo.png');

  for (const [task, path, value] of [['research-business', 'business.json', { name: 'Slotly', one_liner: 'Bookings.' }], ['research-competitors', 'competitors.proposed.json', { competitors: [{ name: 'Other' }] }], ['review-results', 'results/review.json', { summary: 'Calm works.' }]]) {
    const { ticket, job } = server.begin(task, { title: task });
    assert.equal((await agent.call('begin', { ticket })).failed, false, task);
    put(root, path, value);
    const said = await agent.call('send', { ticket, reply: 'Done.' });
    assert.equal(said.failed, false, `${task}: ${said.text}`);
    assert.deepEqual(json(server.root, ...path.split('/')), value, task);
    assert.deepEqual(Object.keys(job.sent.at(-1).files).filter((name) => name !== 'brand.json'), [path], 'only what this work wrote');
  }
  await wellEnded(agent, server);
});

test('a helper that is too old, or is given a name that leads outside, writes nothing', async () => {
  const server = await world();
  const folder = scratch('folder');
  const agent = helper(server, folder);
  await agent.hello();
  assert.match((await agent.call('begin', { ticket: server.begin('research-ads', { helper: '99.0.0' }).ticket })).text, /OpenAdStudio needs 99\.0\.0 or newer/);
  const text = '{}';
  const sha256 = createHash('sha256').update(text).digest('hex');
  const before = readdirSync(folder);
  for (const path of ['../../../out.json', '.mcp.json', 'CLAUDE.md']) {
    const said = await agent.call('begin', { ticket: server.begin('research-ads', { extra: [{ path, text, sha256, bytes: 2 }] }).ticket });
    assert.ok(said.failed && /a name that has no place here, and nothing was written/.test(said.text), said.text);
  }
  assert.ok(!existsSync(join(folder, 'out.json')) && !existsSync(join(mirrorIn(folder), 'business.json')));
  assert.deepEqual(readdirSync(folder).filter((name) => name !== 'openadstudio'), before.filter((name) => name !== 'openadstudio'));
  await wellEnded(agent, server);
});

// ---------------------------------------------------------------- what takes long, and what goes wrong

/** The tools without a program around them, that wait less: `box`, and what it was not ready for. */
function quick(server, folder, { waitMs = 200, beat = { working: 100, writing: 100_000, quiet: 60_000 }, name = 'codex' } = {}) {
  process.env.OPENADSTUDIO_URL = server.url;
  process.env.CLAUDE_PROJECT_DIR = folder;
  const odd = [];
  const box = toolbox({ client: { name }, waitMs, beat, trouble: (error) => odd.push(error) });
  closing.push(() => box.close());
  const use = async (tool, args, options) => {
    const { content, isError = false } = await box.use(tool, args, options);
    return { text: content[0].text, failed: isError, job: /\{"job":"(\w+)"\}/.exec(content[0].text)?.[1] ?? null };
  };
  /** The same, waited for until it ends. */
  const whole = async (tool, args) => {
    let said = await use(tool, args);
    while (said.job) said = await use('wait', { job: said.job });
    return said;
  };
  return { box, use, whole, odd };
}
/** A plan of one scene begun, with its scene written, ready to be drawn. */
async function begunPlan(options = {}, how = {}) {
  const server = await world(options);
  const folder = scratch('folder');
  const agent = quick(server, folder, how);
  const { ticket, job } = server.begin('plan-creatives', { title: 'Ad plan', options: { from: 'formats' } });
  assert.equal((await agent.whole('begin', { ticket })).failed, false);
  put(mirrorIn(folder), 'creative/plan.json', planOf(scene('quiet-phone')));
  return { server, folder, agent, ticket, job };
}

test('what takes long goes on by itself: it is waited for, asked for twice it is one, and a call that is cancelled stops nothing', needs, async () => {
  const { folder, agent, ticket, job } = await begunPlan();
  const from = Date.now();
  const first = await agent.use('draft', { ticket });
  assert.ok(Date.now() - from < 1500, 'it answers in its time');
  assert.match(first.text, /^Still at work \(\d+ s\): .+\nIt goes on by itself\. Call wait with \{"job":"\w+"\}/);
  assert.equal((await agent.use('draft', { ticket })).job, first.job, 'the same thing asked twice is one');
  const away = new AbortController();
  setTimeout(() => away.abort(), 20);
  const left = Date.now();
  await agent.use('wait', { job: first.job }, { signal: away.signal });
  assert.ok(Date.now() - left < 150, 'nobody waits for a call that was cancelled');
  let last = await agent.use('wait', { job: first.job });
  while (last.job) last = await agent.use('wait', { job: last.job });
  assert.match(last.text, /^Round 1 of 3: 1 draft is cut/);
  assert.equal((await agent.use('wait', { job: first.job })).text, last.text, 'an answer that was not heard is there to be asked for');
  assert.ok(existsSync(join(mirrorIn(folder), 'creative', 'draft', 'quiet-phone.mp4')));
  // Their page says what is being done and, once it is over, what the agent does with it.
  await until(() => job.said.at(-1) === 'Looking at the free drafts.', 'what the agent does then');
  assert.ok(job.said.some((line) => /Cutting the free draft/.test(line)));
  assert.match((await agent.use('wait', { job: 'gone' })).text, /There is no job gone here/);
  assert.deepEqual(agent.odd, []);
});

test('what is being done can be stopped, and leaves the folder free for what comes next', needs, async () => {
  const { folder, agent, ticket } = await begunPlan();
  const { job } = await agent.use('draft', { ticket });
  assert.match((await agent.use('stop', { job })).text, /^Stopped\. What was sent already stays/);
  assert.match((await agent.use('wait', { job })).text, /^Stopped\.$/);
  assert.equal((await agent.use('stop', { job })).text, 'It had ended already.');
  assert.ok(!existsSync(join(folder, 'openadstudio', 'busy.json')));
  assert.equal(json(folder, 'openadstudio', 'state', 'default.json').rounds, 0, 'a draft that was stopped is no round');
  assert.match((await agent.whole('check', { ticket })).text, /Nothing is wrong by the checks/);
  assert.deepEqual(agent.odd, []);
});

test('Stop on the dashboard ends what is being drawn, and everything after says so', needs, async () => {
  const { server, folder, agent, ticket, job } = await begunPlan();
  const drafting = agent.whole('draft', { ticket });
  setTimeout(() => (job.stop = true), 150);
  const said = await drafting;
  assert.ok(said.failed);
  assert.equal(said.text, 'This piece of work was stopped, on the dashboard or by an agent, and it is over. Leave it there and tell them.');
  assert.ok(!existsSync(join(folder, 'openadstudio', 'busy.json')));
  const asks = server.log.length;
  assert.equal((await agent.use('send', { ticket, reply: 'x' })).text, said.text);
  assert.equal(server.log.length, asks, 'nothing more is asked with that ticket');
  assert.deepEqual(agent.odd, []);
});

test('Stop pressed while something short is done is told with its answer, not once the agent has gone on', async () => {
  // It says a line as it begins, and the next one could only be three seconds later.
  const server = await world();
  const agent = quick(server, scratch('folder'));
  const { ticket, job } = server.begin('research-business');
  job.stop = true;
  const said = await agent.whole('begin', { ticket });
  assert.ok(said.failed, said.text);
  assert.equal(said.text, 'This piece of work was stopped, on the dashboard or by an agent, and it is over. Leave it there and tell them.');
  assert.deepEqual(job.said, ['Reading what to do.']);
  assert.deepEqual(agent.odd, []);
});

test('OpenAdStudio not answering that line keeps no agent waiting', async () => {
  let answer;
  const silent = new Promise((done) => (answer = done));
  closing.push(() => answer());
  const server = await world({ trouble: (what) => (what === 'POST /helper/say' ? silent : null) });
  const agent = quick(server, scratch('folder'));
  const from = Date.now();
  const said = await agent.whole('begin', { ticket: server.begin('research-business').ticket });
  assert.match(said.text, /^“research-business” is ready for you\./);
  assert.ok(Date.now() - from < 6000, `${Date.now() - from} ms`);
});

test('Stop pressed while OpenAdStudio takes what was sent is told as that, not as something to put right', needs, async () => {
  // The plan goes first and alone, and what is drawn of it after: they may press it during either.
  for (const last of [false, true]) {
    const { server, agent, ticket, job } = await begunPlan();
    job.refuse = ({ done }) => {
      if (done !== last) return [];
      job.stop = true;
      return ['They stopped this on the dashboard, and nothing of it was kept.'];
    };
    const said = await agent.whole('send', { ticket, reply: 'One scene.' });
    assert.ok(said.failed);
    assert.equal(said.text, 'This piece of work was stopped, on the dashboard or by an agent, and it is over. Leave it there and tell them.');
    const asks = server.log.length;
    assert.equal((await agent.use('send', { ticket, reply: 'x' })).text, said.text);
    assert.equal(server.log.length, asks, 'nothing more is asked with that ticket');
  }
});

test('two pieces of work asked at once go one after the other, also in two folders', needs, async () => {
  const { folder, agent, ticket, server } = await begunPlan();
  const elsewhere = scratch('another folder');
  const other = server.begin('plan-creatives', { options: { from: 'formats' } });
  const [drafted, begun] = await Promise.all([agent.whole('draft', { ticket }), agent.whole('begin', { ticket: other.ticket, folder: elsewhere })]);
  assert.match(drafted.text, /^Round 1 of 3/);
  assert.equal(begun.failed, false, begun.text);
  assert.ok(existsSync(join(mirrorIn(folder), 'creative', 'draft', 'quiet-phone.mp4')));
  assert.ok(!existsSync(join(mirrorIn(elsewhere), 'creative', 'draft')), 'nothing of one is in the other');
  assert.ok(existsSync(join(mirrorIn(elsewhere), 'brief.md')));
  assert.deepEqual(agent.odd, []);
});

test('two agents on one folder wait for each other, and the work of the one that left is put by', needs, async () => {
  const server = await world();
  const folder = scratch('folder');
  const one = helper(server, folder, { name: 'claude-code' });
  const two = helper(server, folder);
  await Promise.all([one.hello(), two.hello()]);
  const first = server.begin('plan-creatives', { options: { from: 'formats' } });
  assert.equal((await one.call('begin', { ticket: first.ticket })).failed, false);
  const mine = planOf(scene('quiet-phone', { name: 'Of the first' }));
  put(mirrorIn(folder), 'creative/plan.json', mine);
  // It draws while the other begins, with a ticket of its own, in the very same folder.
  const drafting = one.call('draft', { ticket: first.ticket });
  await new Promise((done) => setTimeout(done, 300));
  first.job.over = 'This was stopped by an agent of theirs.';
  const second = server.begin('plan-creatives', { options: { from: 'formats' } });
  const begun = await two.call('begin', { ticket: second.ticket });
  assert.equal(begun.failed, false, begun.text);
  await drafting;
  const kept = /not deleted: (.+plan\.json)/.exec(begun.text)?.[1];
  assert.ok(kept, begun.text);
  assert.deepEqual(JSON.parse(readFileSync(kept, 'utf8')).hooks[0].name, 'Of the first');
  assert.ok(!existsSync(join(mirrorIn(folder), 'creative', 'plan.json')), 'the second starts from what OpenAdStudio has');
  // The first is told, and nothing of the second goes with its ticket.
  put(mirrorIn(folder), 'creative/plan.json', planOf(scene('quiet-phone', { name: 'Of the second' })));
  assert.match((await one.call('send', { ticket: first.ticket, reply: 'x' })).text, /This was stopped by an agent of theirs\. Its ticket is not good any more\./);
  assert.equal(first.job.sent.length, 0);
  assert.equal((await two.call('send', { ticket: second.ticket, reply: 'x' })).failed, false);
  assert.equal(json(server.root, 'creative', 'plan.json').hooks[0].name, 'Of the second');
  assert.ok(!existsSync(join(folder, 'openadstudio', 'busy.json')));
  await wellEnded(one, server);
  await wellEnded(two, server);
});

test('an agent that is closed in the middle leaves nothing at work, and another helper goes on with the same ticket', needs, async () => {
  const server = await world();
  const folder = scratch('folder');
  const { ticket, job } = server.begin('plan-creatives', { options: { from: 'formats' } });
  const agent = helper(server, folder);
  await agent.hello();
  await agent.call('begin', { ticket });
  put(mirrorIn(folder), 'creative/plan.json', planOf(scene('quiet-phone')));
  const cut = agent.call('draft', { ticket }).catch(() => null);
  await new Promise((done) => setTimeout(done, 500));
  await wellEnded(agent, server);
  await cut;
  assert.ok(!existsSync(join(folder, 'openadstudio', 'busy.json')));

  const next = helper(server, folder);
  await next.hello();
  // No begin: what was open is found in the folder.
  assert.match((await next.call('check', { ticket })).text, /Nothing is wrong by the checks/);
  assert.equal((await next.call('send', { ticket, reply: 'One scene.' })).failed, false);
  assert.equal(job.over, 'This work is done.');
  // One that is killed cannot tidy up: its lock is let go by whoever comes next.
  const killed = helper(server, folder);
  await killed.hello();
  writeFileSync(join(folder, 'openadstudio', 'busy.json'), JSON.stringify({ id: 'x', pid: killed.child.pid, host: (await import('node:os')).hostname() }));
  const gone = new Promise((done) => killed.child.once('exit', done));
  killed.child.kill('SIGKILL');
  await gone;
  assert.equal((await next.call('begin', { ticket: server.begin('research-ads').ticket })).failed, false);
  await wellEnded(next, server);
});

/**
 * What is being said on their page when the work ends is answered after that, and what it hears then is that the work is
 * over. `lose`: the answer of the send that ended it never arrives.
 */
function saidTooLate({ lose = false } = {}) {
  let ended;
  const over = new Promise((done) => (ended = done));
  return async (what, { text } = {}) => {
    if (what === 'POST /helper/say') await Promise.race([over, new Promise((done) => setTimeout(done, 4000))]);
    if (what !== 'after POST /helper/send' || !JSON.parse(text).done) return null;
    ended();
    // Time for the other to be heard first.
    await new Promise((done) => setTimeout(done, 150));
    const drops = lose;
    lose = false;
    return drops ? 'drop' : null;
  };
}

test('the word that the work is over never comes before the answer of what ended it', needs, async () => {
  const { agent, ticket, job } = await begunPlan({ trouble: saidTooLate() });
  const said = await agent.whole('send', { ticket, reply: 'One scene.' });
  assert.equal(said.failed, false, said.text);
  assert.match(said.text, /^Done: “Ad plan” is on their dashboard\./);
  assert.equal(job.over, 'This work is done.');

  const plan = planOf(scene('quiet-phone'));
  const server = await world({ plan, trouble: saidTooLate() });
  const film = await filmed(server.root, plan, 'quiet-phone', { ffmpeg });
  const { ticket: other } = server.begin('finish-creatives', { options: { hooks: ['quiet-phone'], draw: [] }, films: [{ id: 'quiet-phone', path: film }] });
  const folder = scratch('folder');
  const editor = quick(server, folder);
  assert.equal((await editor.whole('begin', { ticket: other })).failed, false);
  await cutByHand(join(mirrorIn(folder), 'creative', 'cut', 'quiet-phone'), { ffmpeg });
  assert.equal((await editor.whole('check', { ticket: other })).failed, false);
  const finished = await editor.whole('send', { ticket: other, reply: 'Cut.' });
  assert.equal(finished.failed, false, finished.text);
  assert.match(finished.text, /^Done: “.+” is on their dashboard\./);
  assert.deepEqual(agent.odd, []);
});

test('a send whose answer was lost is told as what it is: sent', needs, async () => {
  const { agent, ticket, job } = await begunPlan({ trouble: saidTooLate({ lose: true }) });
  const said = await agent.whole('send', { ticket, reply: 'One scene.' });
  assert.equal(said.failed, false, said.text);
  assert.match(said.text, /^It was sent, and OpenAdStudio ended the work, but its answer was lost on the way\./);
  assert.equal(job.sent.filter((body) => body.done).length, 1);
  assert.match((await agent.use('check', { ticket })).text, /^That work is done already\./);
  assert.deepEqual(agent.odd, []);
});

test('OpenAdStudio is told that the work goes on while the agent writes, and not for ever', needs, async () => {
  const { agent, job } = await begunPlan({}, { beat: { working: 100, writing: 60, quiet: 400 } });
  await new Promise((done) => setTimeout(done, 300));
  const heard = job.heard;
  assert.ok(heard > 1, `${heard}`);
  await new Promise((done) => setTimeout(done, 500));
  const then = job.heard;
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(job.heard, then, 'an agent that left does not keep it alive');
  assert.deepEqual(agent.odd, []);
});

// ---------------------------------------------------------------- the computers people have

test('a plan saved by an old PowerShell is read as any other, and what is kept of it is plain', needs, async () => {
  const server = await world();
  const folder = scratch('folder');
  const agent = helper(server, folder);
  await agent.hello();
  const text = JSON.stringify(planOf(scene('quiet-phone', { name: 'El teléfono, en silencio' })), null, 2).replaceAll('\n', '\r\n');
  const { ticket, job } = server.begin('plan-creatives', { title: 'Ad plan', options: { from: 'formats' } });
  assert.equal((await agent.call('begin', { ticket })).failed, false);
  const file = join(mirrorIn(folder), 'creative', 'plan.json');
  // One whose letters are gone cannot be guessed.
  writeFileSync(file, Buffer.from(text, 'latin1'));
  const lost = await agent.call('check', { ticket });
  assert.ok(lost.failed && /creative\/plan\.json/.test(lost.text) && /UTF-8/.test(lost.text), lost.text);
  // `Out-File` and `Set-Content` of Windows PowerShell 5.1, and its `-Encoding utf8`.
  for (const bytes of [Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)])]) {
    writeFileSync(file, bytes);
    assert.match((await agent.call('check', { ticket })).text, /Nothing is wrong by the checks/);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).hooks[0].name, 'El teléfono, en silencio', 'and it is plain on this computer from then on');
  }
  writeFileSync(file, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)]));
  const sent = await agent.call('send', { ticket, reply: 'One scene.' });
  assert.equal(sent.failed, false, sent.text);
  assert.equal(JSON.parse(job.sent[0].files['creative/plan.json']).hooks[0].name, 'El teléfono, en silencio');
  await wellEnded(agent, server);
});

test('a session that was closed before handing over is gone on with by the next one, from what was written', needs, async () => {
  const server = await world();
  const folder = scratch('folder');
  const { ticket, job } = server.begin('plan-creatives', { title: 'Ad plan', options: { from: 'formats' } });
  const first = helper(server, folder);
  await first.hello();
  await first.call('begin', { ticket });
  const file = join(mirrorIn(folder), 'creative', 'plan.json');
  put(mirrorIn(folder), 'creative/plan.json', planOf(scene('quiet-phone', { name: 'Eight minutes of work' })));
  await wellEnded(first, server);

  // The new one never saw that ticket: `work` gives it another of the same run.
  const next = helper(server, folder);
  await next.hello();
  const other = server.again(job);
  const begun = await next.call('begin', { ticket: other });
  assert.equal(begun.failed, false, begun.text);
  assert.match(begun.text, /It was begun before, and what was written then is still there: \S+plan\.json\. Look at it and go on from it\./);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).hooks[0].name, 'Eight minutes of work');
  assert.equal((await next.call('send', { ticket: other, reply: 'One scene.' })).failed, false);
  assert.equal(json(server.root, 'creative', 'plan.json').hooks[0].name, 'Eight minutes of work');

  // Given up in the meantime, it is another run: what was written waits beside it, and it is said where.
  const second = server.begin('plan-creatives', { title: 'Ad plan', options: { from: 'formats' } });
  await next.call('begin', { ticket: second.ticket });
  put(mirrorIn(folder), 'creative/plan.json', planOf(scene('quiet-phone', { name: 'Half an hour of silence' })));
  second.job.over = 'Nobody was heard of for half an hour, so this was given up.';
  const third = await next.call('begin', { ticket: server.begin('plan-creatives', { title: 'Ad plan', options: { from: 'formats' } }).ticket });
  const kept = /not deleted: (\S+plan\.json)\. If it is for what they ask now, copy it back to its place here and go on from it\./.exec(third.text)?.[1];
  assert.ok(kept, third.text);
  assert.equal(JSON.parse(readFileSync(kept, 'utf8')).hooks[0].name, 'Half an hour of silence');
  await wellEnded(next, server);
});

test('behind the proxy of a network it goes out through it, and one that lets nothing out is named', throughOne, async () => {
  const proxy = await shutProxy();
  // Written as many write it, with no `http://`.
  const away = helper({ url: 'https://openadstudio.example.com' }, scratch('folder'), { env: { HTTPS_PROXY: proxy.url.replace('http://', '') } });
  await away.hello();
  const begun = await away.call('begin', { ticket: '3f9c1a2b7d10-0123456789abcdefghjk' });
  assert.ok(begun.failed && begun.text.includes('HTTPS_PROXY'), begun.text);
  assert.ok(!begun.text.includes(proxy.url.replace('http://', '')), 'its address may hold a password');
  assert.deepEqual([...new Set(proxy.asked.splice(0))], ['openadstudio.example.com:443']);
  assert.match((await away.call('doctor')).text, /The proxy of this network, as HTTPS_PROXY says it/);
  assert.equal(await away.close(), 0);
  assert.deepEqual([away.odd, away.told()], [[], '']);
  // What is on this same computer is never asked through it.
  const server = await world();
  const agent = helper(server, scratch('folder'), { env: { HTTPS_PROXY: proxy.url, HTTP_PROXY: proxy.url } });
  await agent.hello();
  assert.equal((await agent.call('begin', { ticket: server.begin('research-business').ticket })).failed, false);
  assert.deepEqual(proxy.asked, []);
  await wellEnded(agent, server);
});

test('a listener that cannot be brought is said with its reason, to whoever cuts the film and by the doctor', throughOne, async (t) => {
  if (!tools.whisper) return t.skip('this ffmpeg hears no words');
  const plan = planOf(scene('quiet-phone'));
  const server = await world({ plan });
  const film = await filmed(server.root, plan, 'quiet-phone', { ffmpeg });
  const { ticket } = server.begin('finish-creatives', { options: { hooks: ['quiet-phone'], draw: [] }, films: [{ id: 'quiet-phone', path: film }] });
  const proxy = await shutProxy();
  // Not as in a test, so it is really asked for; and nothing of this gets out of this computer.
  const agent = helper(server, scratch('folder'), { env: { NODE_TEST_CONTEXT: '', HTTPS_PROXY: proxy.url } });
  await agent.hello();
  const done = await agent.call('begin', { ticket });
  assert.equal(done.failed, false, done.text);
  assert.ok(proxy.asked.length > 0 && proxy.asked.every((one) => one === 'huggingface.co:443'), proxy.asked.join(', '));
  assert.match(done.text, /This computer could not listen to the film, so the brief gives the times of the script\. The listener \(148 MB, from huggingface\.co\) could not be brought: \S.+HTTPS_PROXY.+The film can be cut all the same/);
  const doctor = (await agent.call('doctor')).text;
  assert.match(doctor, /Missing:[\s\S]*- The file of the listener \(148 MB, from huggingface\.co\)\. It could not be brought the last time, on \d{4}-\d\d-\d\d: \S.+HTTPS_PROXY/);
  await wellEnded(agent, server);
});
