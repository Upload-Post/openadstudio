// What draws, at work (server/helper), from the ticket to what OpenAdStudio keeps: the program that comes in the folder of a piece
// of work, run by its commands as an agent does in its terminal (line.mjs), and the same tools as the workshop has them, for
// what only goes on there. With the real ffmpeg, and a stand-in of the server on this computer.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { after, test } from 'node:test';

import { dir, sweep } from './fixtures/web-helper/sealed.mjs';
import { until } from './fixtures/web-whole/programs.mjs';

const { findTools } = await import('../server/helper/doctor.mjs');
const { toolbox } = await import('../server/helper/index.mjs');
const { mp4Facts, pictureFacts } = await import('../server/media.mjs');
const { canProxy } = await import('../server/helper/proxy.mjs');
const { businessIn, planOf, put, scene } = await import('./fixtures/web-helper/business.mjs');
const { bring, endAll, run } = await import('./fixtures/web-helper/by-line.mjs');
const { standIn } = await import('./fixtures/web-helper/stand-in.mjs');

const tools = await findTools();
const needs = { skip: tools && !tools.lacks.length ? false : 'there is no ffmpeg that can draw captions' };

const closing = [];
after(async () => {
  await endAll();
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
  const root = businessIn(join(scratch('server'), 'workspaces', 'default'), { plan });
  const server = await standIn({ root, ...options });
  closing.push(() => server.close());
  return server;
}

/** An agent that brought the work of `ticket` to `folder`: `call` runs a command there. Every one of them ended well, or said why in words. */
async function agentIn(folder, server, ticket, { env = {}, agent = 'claude-code' } = {}) {
  await bring(folder, { url: server.url, ticket, agent });
  const call = async (name, ...rest) => {
    const ended = await run(folder, [name, ...rest], { env });
    assert.doesNotMatch(ended.told, /\n\s+at /, 'something went wrong in silence');
    assert.equal((server.log ?? []).filter((one) => one.what === 'LEAK').length, 0, 'a ticket went to the address of a file');
    return ended;
  };
  return { folder, root: mirrorIn(folder), call };
}
const mirrorIn = (folder) => join(folder, 'workspaces', 'default');
const asksOf = (server, what) => server.log.filter((one) => one.what === what).length;
/** What a command says are pictures to look at. */
const picturesIn = (text) => [...text.matchAll(/: (\/.+?\.(?:png|jpg)|[A-Z]:\\.+?\.(?:png|jpg))$/gm)].map((found) => found[1]);
const PLANNING = { title: 'Ad plan', options: { from: 'formats' } };
const STOPPED = 'This piece of work was stopped, on the dashboard or by an agent, and it is over. Leave it there and tell them.';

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

test('a plan, by the program that comes with it: begun, checked, drafted, put right and handed over', needs, async () => {
  let refused = 0;
  const server = await world({ check: (plan) => ({ checks: plan.hooks[0].name === 'Too bold' ? [{ id: 'claim', level: 'fail', scene: 'quiet-phone', at: 3.1, what: 'It promises what nobody can prove.', fix: 'Say what it does.' }] : [] }) });
  const { ticket, job } = server.begin('plan-creatives', { ...PLANNING, refuse: (body) => (body.files['creative/plan.json'] && refused++ === 0 ? ['The id of a scene is taken.'] : []) });
  const { folder, root, call } = await agentIn(scratch('My ads, it’s [1] test'), server, ticket);

  // Said without a word, with one that is not there, or before there is anything to draw: what to do, and nothing is asked.
  for (const words of [[], ['send'], ['toString']]) {
    const said = await call(...words);
    assert.ok(said.failed && /^Say what to do:\n  node openadstudio\.mjs begin: /.test(said.text), said.text);
  }
  assert.equal(server.log.length, 0);
  assert.match((await call('check')).text, /^That work was not begun in this folder\. Run begin first/);
  const begun = await call('begin');
  assert.equal(begun.failed, false, begun.text);
  assert.ok(begun.text.includes(join(root, 'brief.md')) && begun.text.includes(`\`node openadstudio.mjs check\`, in ${folder}`), begun.text);
  assert.ok(begun.text.includes(`the tool send of openadstudio-web with {"ticket":"${ticket}","reply":"…"}`), begun.text);
  assert.match(begun.told, /Bringing the files of this work\./);
  const brief = readFileSync(join(root, 'brief.md'), 'utf8');
  assert.ok(/Slotly/.test(brief) && brief.includes(ticket) && brief.includes(folder));
  assert.match((await call('check')).text, /There is no creative\/plan\.json yet/);

  put(root, 'creative/plan.json', '{ "hooks": [ }');
  const broken = await call('check');
  assert.ok(broken.failed && /^creative\/plan\.json is not valid JSON \(.+\)\. Put it right in that file and run the same again\.$/.test(broken.text), broken.text);

  put(root, 'creative/plan.json', planOf(scene('quiet-phone', { name: 'Too bold' })));
  const checked = await call('check');
  assert.match(checked.text, /FAIL · quiet-phone, second 3\.1: It promises what nobody can prove\. Say what it does\./);
  assert.match(checked.text, /about \$0\.96 to film/);
  // What to do next is said as it is done here.
  assert.match(checked.text, /save it and run check again\.$/);
  const [sheet] = picturesIn(checked.text);
  assert.equal(pictureFacts(readFileSync(sheet)).type, 'image/png');

  put(root, 'creative/plan.json', planOf(scene('quiet-phone')));
  assert.match((await call('check')).text, /Nothing is wrong by the checks/);
  const drafted = await call('draft');
  assert.match(drafted.text, /^Round 1 of 3: 1 draft is cut\. Nothing was paid\./);
  assert.match(drafted.text, /When it is right, run upload, and then call send\./);
  assert.ok(pictureFacts(readFileSync(picturesIn(drafted.text)[0])).width > 500);
  assert.match((await call('draft', 'gone')).text, /There is no scene “gone” in the plan\. Its scenes are quiet-phone\./);

  // OpenAdStudio does not take it at first: nothing but the plan has been sent, and the same command takes it when it is right.
  const back = await call('upload');
  assert.ok(back.failed);
  assert.match(back.text, /OpenAdStudio did not take it yet\. .*\n- The id of a scene is taken\.\nPut it right in the same files and run upload, and then call send again\./);
  assert.deepEqual([asksOf(server, 'put'), job.sent.length, job.sent[0].done], [0, 1, false]);
  const sent = await call('upload');
  assert.equal(sent.failed, false, sent.text);
  assert.match(sent.text, /^Handed over: the plan is on OpenAdStudio with its drawings, and nothing of it is on their dashboard yet\.[\s\S]*Now call the tool send of openadstudio-web with the ticket and your reply: it ends the work\.$/);
  // Whoever ends the work is that tool, and not this.
  assert.deepEqual([job.over, job.sent.at(-1).done], [null, false]);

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
  job.over = 'This work is done.';
  const after = await call('begin');
  assert.ok(after.failed && /^This work is done\. Its ticket is not good any more\.$/.test(after.text), after.text);
});

test('the logo they give goes with the work, and a picture that is none is said', needs, async () => {
  const server = await world();
  const { ticket, job } = server.begin('plan-creatives', PLANNING);
  const { folder, root, call } = await agentIn(scratch('folder'), server, ticket);
  await call('begin');
  put(root, 'creative/plan.json', planOf(scene('quiet-phone')));
  // A picture of theirs: 64 by 64.
  const logo = join(folder, 'our logo.png');
  const head = Buffer.alloc(64);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(head);
  head.writeUInt32BE(64, 16);
  head.writeUInt32BE(64, 20);
  writeFileSync(logo, head);
  assert.match((await call('logo')).text, /^Say which picture/);
  assert.ok((await call('logo', 'nothing.png')).failed);
  // As it is written from the folder, with the space a terminal would have split.
  assert.match((await call('logo', 'our', 'logo.png')).text, /^It is their logo now/);
  const sent = await call('upload');
  assert.equal(sent.failed, false, sent.text);
  assert.ok(Object.keys(job.sent.at(-1).files).includes('brand.json'));
  assert.equal(hashOf(join(server.root, 'footage', 'brand-logo.png')), hashOf(logo));
  assert.equal(json(server.root, 'brand.json').logo, 'brand-logo.png');
});

test('scenes that only want their drawing are drawn and handed over by themselves, and a film is never cut here', needs, async () => {
  const plan = planOf(scene('quiet-phone'), scene('late-call', { place: 'A garage at night.' }));
  const server = await world({ plan });
  const { ticket, job } = server.begin('finish-creatives', { title: 'Finish', options: { hooks: [], draw: ['late-call'] } });
  const { root, call } = await agentIn(scratch('Mis anuncios (2) [é]'), server, ticket);
  const said = await call('begin');
  assert.equal(said.failed, false, said.text);
  assert.match(said.text, /^1 scene is drawn\. Nothing was paid\.[\s\S]*Call status of openadstudio-web/);
  assert.deepEqual([job.over, job.sent.at(-1).done], ['This work is done.', true]);
  assert.equal(readdirSync(join(server.root, 'creative', 'sketch')).length, 1);
  assert.ok(existsSync(join(server.root, 'creative', 'draft', 'late-call.mp4')) && !existsSync(join(root, 'creative', 'draft', 'quiet-phone.mp4')));

  const film = server.begin('finish-creatives', { title: 'Finish', options: { hooks: ['quiet-phone'], draw: [] } });
  const other = await agentIn(scratch('folder'), server, film.ticket);
  const no = await other.call('begin');
  assert.ok(no.failed && /^A film is cut in a folder of its own, with your own tools/.test(no.text), no.text);
  assert.equal(film.job.sent.length, 0);
});

test('one that is too old, or is given a name that leads outside, writes nothing', async () => {
  const server = await world();
  const folder = scratch('folder');
  const old = await agentIn(folder, server, server.begin('plan-creatives', { ...PLANNING, helper: '99.0.0' }).ticket);
  assert.match((await old.call('begin')).text, /^What draws here is older than OpenAdStudio\. Call work of openadstudio-web again/);
  const text = '{}';
  const sha256 = createHash('sha256').update(text).digest('hex');
  const before = readdirSync(folder);
  for (const path of ['../../../out.json', '.mcp.json', 'CLAUDE.md']) {
    const { call } = await agentIn(folder, server, server.begin('plan-creatives', { ...PLANNING, extra: [{ path, text, sha256, bytes: 2 }] }).ticket);
    const said = await call('begin');
    assert.ok(said.failed && /a name that has no place here, and nothing was written/.test(said.text), said.text);
  }
  const made = ['state', 'workspaces', 'settings.json'];
  assert.ok(!existsSync(join(folder, '..', 'out.json')) && !existsSync(join(mirrorIn(folder), 'business.json')));
  assert.deepEqual(readdirSync(folder).filter((name) => !made.includes(name)), before.filter((name) => !made.includes(name)));
});

test('it says what is in the way before it does anything: no work in the folder, a path ffmpeg cannot write in', async () => {
  const server = await world();
  const { folder, call } = await agentIn(scratch('folder'), server, server.begin('plan-creatives', PLANNING).ticket);
  const odd = join(scratch('50% off'), 'work');
  cpSync(folder, odd, { recursive: true });
  const away = await run(odd, ['begin']);
  assert.ok(away.failed && away.text.startsWith(`Nothing can be drawn in a folder with a % in its path: ${odd}.`), away.text);
  writeFileSync(join(folder, 'work.json'), '{ "url": ');
  assert.match((await call('begin')).text, /^work\.json cannot be read, so there is no work to do\. Call status of openadstudio-web/);
  rmSync(join(folder, 'work.json'));
  assert.match((await call('begin')).text, /^There is no work\.json here/);
  assert.equal(server.log.length, 0);
});

// ---------------------------------------------------------------- what takes long, and what goes wrong

/** A plan of one scene begun, with its scene written, ready to be drawn. */
async function begunPlan(options = {}, how = {}) {
  const server = await world(options);
  const { ticket, job } = server.begin('plan-creatives', PLANNING);
  const agent = await agentIn(scratch('folder'), server, ticket, how);
  assert.equal((await agent.call('begin')).failed, false);
  put(agent.root, 'creative/plan.json', planOf(scene('quiet-phone')));
  return { server, ticket, job, ...agent };
}

test('a command that is ended in the middle leaves nothing at work, and the next one goes on from there', needs, async () => {
  const { folder, call } = await begunPlan();
  const busy = join(folder, 'busy.json');
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const drafting = run(folder, ['draft']);
    await until(() => existsSync(busy), 'the draft to begin');
    drafting.child.kill(signal);
    assert.equal((await drafting).code, 130);
    assert.ok(!existsSync(busy));
    assert.equal(json(folder, 'state', 'default.json').rounds, 0, 'a draft that was stopped is no round');
  }
  assert.match((await call('check')).text, /Nothing is wrong by the checks/);
  // One that is killed cannot tidy up: its lock is let go by whoever comes next.
  const killed = run(folder, ['draft']);
  await until(() => existsSync(busy), 'the draft to begin');
  killed.child.kill('SIGKILL');
  await killed;
  assert.equal(json(busy).host, hostname());
  assert.match((await call('draft')).text, /^Round 1 of 3: 1 draft is cut/);
  assert.ok(!existsSync(busy));
});

test('Stop on the dashboard ends what is being drawn, and everything after says so', needs, async () => {
  const { folder, call, job } = await begunPlan();
  const drafting = run(folder, ['draft']);
  await until(() => existsSync(join(folder, 'busy.json')), 'the draft to begin');
  job.stop = true;
  const said = await drafting;
  assert.deepEqual([said.failed, said.text], [true, STOPPED]);
  assert.ok(!existsSync(join(folder, 'busy.json')));
  job.over = 'This was stopped on the dashboard.';
  assert.equal((await call('upload')).text, 'This was stopped on the dashboard. Its ticket is not good any more.');
  assert.equal(job.sent.length, 0);
});

test('Stop pressed while something short is done is told with its answer, not once the agent has gone on', async () => {
  // It says a line as it begins, and the next one could only be three seconds later.
  const server = await world();
  const { ticket, job } = server.begin('plan-creatives', PLANNING);
  const { call } = await agentIn(scratch('folder'), server, ticket);
  job.stop = true;
  const said = await call('begin');
  assert.deepEqual([said.failed, said.text], [true, STOPPED]);
  assert.deepEqual(job.said, ['Reading what to do.']);
});

test('OpenAdStudio not answering that line keeps no agent waiting', async () => {
  let answer;
  const silent = new Promise((done) => (answer = done));
  closing.push(() => answer());
  const server = await world({ trouble: (what) => (what === 'POST /helper/say' ? silent : null) });
  const { call } = await agentIn(scratch('folder'), server, server.begin('plan-creatives', PLANNING).ticket);
  const from = Date.now();
  assert.match((await call('begin')).text, /^“Ad plan” is ready for you\./);
  assert.ok(Date.now() - from < 7000, `${Date.now() - from} ms`);
});

test('Stop pressed while OpenAdStudio takes what was sent is told as that, not as something to put right', needs, async () => {
  const { call, job } = await begunPlan();
  job.refuse = () => {
    job.stop = true;
    return ['They stopped this on the dashboard, and nothing of it was kept.'];
  };
  const said = await call('upload');
  assert.deepEqual([said.failed, said.text], [true, STOPPED]);
});

test('two works in one folder wait for each other, and what the first one wrote is put by', needs, async () => {
  const { folder, root, call, job, server } = await begunPlan();
  put(root, 'creative/plan.json', planOf(scene('quiet-phone', { name: 'Of the first' })));
  // It draws while another one begins, with a ticket of its own, in the very same folder.
  const drafting = run(folder, ['draft']);
  await until(() => existsSync(join(folder, 'busy.json')), 'the draft to begin');
  job.over = 'This was stopped by an agent of theirs.';
  const second = server.begin('plan-creatives', PLANNING);
  const next = await agentIn(folder, server, second.ticket);
  const begun = await next.call('begin');
  assert.equal(begun.failed, false, begun.text);
  await drafting;
  const kept = /not deleted: (.+plan\.json)/.exec(begun.text)?.[1];
  assert.ok(kept, begun.text);
  assert.equal(json(kept).hooks[0].name, 'Of the first');
  assert.ok(!existsSync(join(root, 'creative', 'plan.json')), 'the second starts from what OpenAdStudio has');
  put(root, 'creative/plan.json', planOf(scene('quiet-phone', { name: 'Of the second' })));
  assert.equal((await call('upload')).failed, false);
  assert.equal(job.sent.length, 0, 'nothing of the second goes with the ticket of the first');
  assert.equal(json(server.root, 'creative', 'plan.json').hooks[0].name, 'Of the second');
  assert.ok(!existsSync(join(folder, 'busy.json')));
});

// ---------------------------------------------------------------- as the workshop has them

/** The tools as the workshop starts them (workshop/worker.mjs), waiting less: `odd` is what they were not ready for. */
function quick(server, { waitMs = 200, beat = { working: 100, writing: 100_000, quiet: 60_000 } } = {}) {
  process.env.OPENADSTUDIO_URL = server.url;
  const folder = scratch('workshop');
  const odd = [];
  const alone = (does) => does();
  const box = toolbox({ client: { name: 'workshop' }, dir: folder, far: { turn: alone, aside: alone }, waitMs, beat, trouble: (error) => odd.push(error) });
  closing.push(() => box.close());
  const use = async (tool, args, options) => {
    const { content, isError = false } = await box.use(tool, args, options);
    return { text: content[0].text, failed: isError, more: content[0].text.startsWith('Still at work') };
  };
  /** The same, waited for until it ends. */
  const whole = async (tool, args) => {
    let said = await use(tool, args);
    while (said.more) said = await use('wait', { ticket: args.ticket });
    return said;
  };
  return { folder, root: mirrorIn(folder), use, whole, odd };
}
/** A plan of one scene begun there, with its scene written, ready to be drawn. */
async function begunThere(options = {}, how = {}) {
  const server = await world(options);
  const agent = quick(server, how);
  const { ticket, job } = server.begin('plan-creatives', PLANNING);
  assert.equal((await agent.whole('begin', { ticket })).failed, false);
  put(agent.root, 'creative/plan.json', planOf(scene('quiet-phone')));
  return { server, agent, ticket, job };
}

test('what takes long goes on by itself: it is waited for, asked for twice it is one, and a call that is cancelled stops nothing', needs, async () => {
  const { agent, ticket, job } = await begunThere();
  const from = Date.now();
  const first = await agent.use('draft', { ticket });
  assert.ok(Date.now() - from < 1500, 'it answers in its time');
  assert.match(first.text, /^Still at work \(\d+ s\): .+\nIt goes on by itself\. Call workshop with \{"action":"wait","ticket":"\S+"\}, again and again/);
  assert.ok((await agent.use('draft', { ticket })).more);
  const away = new AbortController();
  setTimeout(() => away.abort(), 20);
  const left = Date.now();
  await agent.use('wait', { ticket }, { signal: away.signal });
  assert.ok(Date.now() - left < 150, 'nobody waits for a call that was cancelled');
  let last = await agent.use('wait', { ticket });
  while (last.more) last = await agent.use('wait', { ticket });
  // Of two that were asked for, one was done.
  assert.match(last.text, /^Round 1 of 3: 1 draft is cut/);
  assert.equal((await agent.use('wait', { ticket })).text, last.text, 'an answer that was not heard is there to be asked for');
  assert.ok(existsSync(join(agent.root, 'creative', 'draft', 'quiet-phone.mp4')));
  // Their page says what is being done and, once it is over, what the agent does with it.
  await until(() => job.said.at(-1) === 'Looking at the free drafts.', 'what the agent does then');
  assert.ok(job.said.some((line) => /Cutting the free draft/.test(line)));
  assert.deepEqual(agent.odd, []);
});

test('two things asked at once go one after the other', needs, async () => {
  const { agent, ticket } = await begunThere({}, { waitMs: 60_000 });
  const [drafted, checked] = await Promise.all([agent.use('draft', { ticket }), agent.use('check', { ticket })]);
  assert.match(drafted.text, /^Round 1 of 3/);
  assert.match(checked.text, /Nothing is wrong by the checks/);
  assert.deepEqual(agent.odd, []);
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
  const { agent, ticket, job } = await begunThere({ trouble: saidTooLate() });
  const said = await agent.whole('send', { ticket, reply: 'One scene.' });
  assert.equal(said.failed, false, said.text);
  assert.match(said.text, /^Done: “Ad plan” is on their dashboard\./);
  assert.deepEqual([job.over, job.sent.at(-1).reply], ['This work is done.', 'One scene.']);
  assert.deepEqual(agent.odd, []);
});

test('a send whose answer was lost is told as what it is: sent', needs, async () => {
  const { agent, ticket, job } = await begunThere({ trouble: saidTooLate({ lose: true }) });
  const said = await agent.whole('send', { ticket, reply: 'One scene.' });
  assert.equal(said.failed, false, said.text);
  assert.match(said.text, /^It was sent, and OpenAdStudio ended the work, but its answer was lost on the way\./);
  assert.equal(job.sent.filter((body) => body.done).length, 1);
  assert.match((await agent.use('check', { ticket })).text, /^That work is done already\./);
  assert.deepEqual(agent.odd, []);
});

test('OpenAdStudio is told that the work goes on while the agent writes, and not for ever', needs, async () => {
  const { agent, job } = await begunThere({}, { beat: { working: 100, writing: 60, quiet: 400 } });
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
  const { root, call, job } = await begunPlan();
  const text = JSON.stringify(planOf(scene('quiet-phone', { name: 'El teléfono, en silencio' })), null, 2).replaceAll('\n', '\r\n');
  const file = join(root, 'creative', 'plan.json');
  // One whose letters are gone cannot be guessed.
  writeFileSync(file, Buffer.from(text, 'latin1'));
  const lost = await call('check');
  assert.ok(lost.failed && /creative\/plan\.json/.test(lost.text) && /UTF-8/.test(lost.text), lost.text);
  // `Out-File` and `Set-Content` of Windows PowerShell 5.1, and its `-Encoding utf8`.
  for (const bytes of [Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)])]) {
    writeFileSync(file, bytes);
    assert.match((await call('check')).text, /Nothing is wrong by the checks/);
    assert.equal(json(file).hooks[0].name, 'El teléfono, en silencio', 'and it is plain on this computer from then on');
  }
  writeFileSync(file, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)]));
  const sent = await call('upload');
  assert.equal(sent.failed, false, sent.text);
  assert.equal(JSON.parse(job.sent[0].files['creative/plan.json']).hooks[0].name, 'El teléfono, en silencio');
});

test('a session that was closed before handing over is gone on with by the next one, from what was written', needs, async () => {
  const { server, folder, root, job } = await begunPlan();
  const file = join(root, 'creative', 'plan.json');
  put(root, 'creative/plan.json', planOf(scene('quiet-phone', { name: 'Eight minutes of work' })));

  // The new one never saw that ticket: `work` gives it another of the same run, and it brings the folder over the one there is.
  const next = await agentIn(folder, server, server.again(job));
  const begun = await next.call('begin');
  assert.equal(begun.failed, false, begun.text);
  assert.match(begun.text, /It was begun before, and what was written then is still there: \S+plan\.json\. Look at it and go on from it\./);
  assert.equal(json(file).hooks[0].name, 'Eight minutes of work');
  assert.equal((await next.call('upload')).failed, false);
  assert.equal(json(server.root, 'creative', 'plan.json').hooks[0].name, 'Eight minutes of work');

  // Given up in the meantime, it is another run: what was written waits beside it, and it is said where.
  put(root, 'creative/plan.json', planOf(scene('quiet-phone', { name: 'An hour and a half of silence' })));
  job.over = 'Nobody was heard of for an hour and a half, so this was given up.';
  const third = await (await agentIn(folder, server, server.begin('plan-creatives', PLANNING).ticket)).call('begin');
  const kept = /not deleted: (\S+plan\.json)\. If it is for what they ask now, copy it back to its place here and go on from it\./.exec(third.text)?.[1];
  assert.ok(kept, third.text);
  assert.equal(json(kept).hooks[0].name, 'An hour and a half of silence');
});

test('behind the proxy of a network it goes out through it, and one that lets nothing out is named', throughOne, async () => {
  const proxy = await shutProxy();
  // Written as many write it, with no `http://`.
  const away = await agentIn(scratch('folder'), { url: 'https://openadstudio.example.com' }, '3f9c1a2b7d10-0123456789abcdefghjk', { env: { HTTPS_PROXY: proxy.url.replace('http://', '') } });
  const begun = await away.call('begin');
  assert.ok(begun.failed && begun.text.includes('HTTPS_PROXY'), begun.text);
  assert.ok(!begun.text.includes(proxy.url.replace('http://', '')), 'its address may hold a password');
  assert.deepEqual([...new Set(proxy.asked.splice(0))], ['openadstudio.example.com:443']);
  assert.match((await away.call('doctor')).text, /The proxy of this network, as HTTPS_PROXY says it/);
  // What is on this same computer is never asked through it.
  const server = await world();
  const agent = await agentIn(scratch('folder'), server, server.begin('plan-creatives', PLANNING).ticket, { env: { HTTPS_PROXY: proxy.url, HTTP_PROXY: proxy.url } });
  assert.equal((await agent.call('begin')).failed, false);
  assert.deepEqual(proxy.asked, []);
});
