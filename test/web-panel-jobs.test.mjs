// The work done from outside, by its own functions (server/cloud/jobs.mjs): what the clock ends, what somebody stops while
// it is being read, what is put back, and what each piece of work may write. Over the real process it is in web-panel.test.mjs.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, beforeEach, mock, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openadstudio-web-jobs-'));
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_STORAGE', 'OPENADSTUDIO_HELPER']) delete process.env[name];
Object.assign(process.env, { OPENADSTUDIO_HOME: dir, OPENADSTUDIO_CLOUD: '1', OPENADSTUDIO_URL: 'http://127.0.0.1:1', OPENADSTUDIO_PERSON: '3f9c1a2b7d10', OPENADSTUDIO_KEY: randomBytes(32).toString('base64url'), OPENADSTUDIO_FILES_KEY: randomBytes(32).toString('base64url') });
globalThis.fetch = async (url) => {
  throw new Error(`Went out: ${url}`);
};

const { deleteSecret, readJson, setSecret, writeJson } = await import('../server/config.mjs');
const jobs = await import('../server/cloud/jobs.mjs');
const { atWorkOutside, bringFilms, onItsWay, scrubbed, unseen, wakeAt } = await import('../server/cloud/routes.mjs');
const { activeRun, busyRun, cancelRun, getRun, listRuns } = await import('../server/runs.mjs');
const { readChat } = await import('../server/chat.mjs');
const { readPlan } = await import('../server/studio.mjs');
const { readInputs, saveInputs, workspaceDir } = await import('../server/workspace.mjs');
const { examplePlan, BUSINESS } = await import('./fixtures/web-panel/drive.mjs');

after(() => rmSync(dir, { recursive: true, force: true }));
const MINUTE = 60_000;
const ws = (...path) => join(workspaceDir(), ...path);
const good = { files: { 'business.json': JSON.stringify(BUSINESS), 'business.md': '# Canoe\n' }, uploads: [], reply: 'Read.', done: true };

beforeEach(() => {
  rmSync(ws(), { recursive: true, force: true });
  rmSync(join(dir, 'runs'), { recursive: true, force: true });
  saveInputs({ url: 'https://canoe.example', market: 'United States', language: 'English' });
});
afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
  if (activeRun()) cancelRun(activeRun().id);
});

/** A plan on file whose scenes nobody filmed. */
function planned() {
  mkdirSync(ws('creative'), { recursive: true });
  writeJson(ws('business.json'), { version: 1, ...BUSINESS });
  writeJson(ws('creative', 'plan.json'), { ...examplePlan(), kind: 'acted', version: 3 });
}

test('one nobody hears of for an hour and a half is given up, and what they asked for waits again', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const request = await jobs.askFor('research-business');
  const { run, ticket } = await jobs.beginJob({ asked: true, agent: 'Codex' });
  assert.deepEqual([run.engine, run.agent, jobs.requestsOf()], ['codex', 'Codex', []]);
  // Every call with the ticket is a sign of life.
  for (let turn = 0; turn < 3; turn += 1) {
    mock.timers.tick(80 * MINUTE);
    assert.deepEqual(jobs.sayFor(ticket, `Line ${turn}`), { stop: false });
  }
  assert.ok(Date.parse(wakeAt()) > Date.now() + 90 * MINUTE, 'and somebody looks at it even if this process sleeps');
  mock.timers.tick(91 * MINUTE);
  assert.equal(busyRun(), null);
  const over = getRun(run.id).run;
  assert.deepEqual([over.status, over.error], ['failed', 'Your agent stopped answering.']);
  assert.deepEqual(jobs.requestsOf().map(({ id }) => id), [request.id]);
  assert.throws(() => jobs.sayFor(ticket, 'I am back'), (error) => error instanceof jobs.Over && /Nobody was heard of for an hour and a half/.test(error.message));
  await assert.rejects(jobs.sendFor(ticket, good), jobs.Over);
});

test('six hours is the end of a ticket, however much its agent says', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const { run, ticket } = await jobs.beginJob({ task: 'research-business', agent: 'Claude Code' });
  for (let turn = 0; turn < 17; turn += 1) {
    mock.timers.tick(21 * MINUTE);
    jobs.sayFor(ticket, null);
  }
  mock.timers.tick(5 * MINUTE);
  assert.equal(getRun(run.id).run.error, 'This took longer than six hours and was stopped.');
  assert.throws(() => jobs.jobOf(ticket), /six hours are over/);
  assert.deepEqual(jobs.requestsOf(), [], 'nobody had asked for it on the page');
});

test('whoever is not in any more begins nothing, also when they were put out while it was beginning', async () => {
  const [agents, guests] = [[{ id: 'a'.repeat(12) }, { id: 'b'.repeat(12) }], [{ id: 'c'.repeat(12), role: 'run' }]];
  const all = { agents, guests };
  jobs.onlyThese(all);
  const { id } = await jobs.askFor('research-business');
  const [by, who] = [agents[0].id, guests[0].id];
  for (const [what, left] of [[{ by }, { agents: agents.slice(1), guests }], [{ by, who }, { agents, guests: [] }], [{ by, who }, { agents, guests: [{ id: who, role: 'see' }] }]]) {
    const beginning = jobs.beginJob({ asked: true, agent: 'Codex', ...what });
    jobs.onlyThese(left);
    await assert.rejects(beginning, /not connected any more, so nothing was begun/);
    await assert.rejects(jobs.beginJob({ asked: true, agent: 'Codex', ...what }), /not connected any more, so nothing was begun/);
    assert.deepEqual([busyRun(), jobs.requestsOf().map((one) => one.id)], [null, [id]], 'and what the owner asked for waits on');
    jobs.onlyThese(all);
  }
  const { ticket } = await jobs.beginJob({ asked: true, agent: 'Codex', by });
  jobs.onlyThese({ agents: agents.slice(0, 1), guests: [] });
  assert.deepEqual(jobs.sayFor(ticket, 'Reading.'), { stop: false }, 'nobody else is touched');
  jobs.onlyThese({ agents: [], guests: [] });
  assert.equal(busyRun(), null);
  assert.throws(() => jobs.jobOf(ticket), jobs.Over);
});

test('a request that something else is asked for after it is not put back over that', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  await jobs.askFor('research-business');
  await jobs.beginJob({ asked: true });
  writeJson(ws('business.json'), { version: 1, ...BUSINESS });
  const later = await jobs.askFor('research-competitors');
  mock.timers.tick(31 * MINUTE);
  assert.deepEqual(jobs.requestsOf(), [later]);
});

test('what cannot be done any more is said and does not wait for ever', async () => {
  planned();
  await jobs.askFor('revise-creatives', { message: { text: 'Shorter', ideas: [] } });
  rmSync(ws('creative', 'plan.json'));
  await assert.rejects(jobs.beginJob({ asked: true }), /cannot be done as things are, and does not wait any more/);
  assert.deepEqual([jobs.requestsOf(), busyRun()], [[], null]);
  await assert.rejects(jobs.beginJob({ asked: true }), /Nothing they asked for on the dashboard is waiting/);
  // And what is not online is not there, whoever asks.
  for (const [task, options] of [['record-product', {}], ['make-creatives', {}], ['plan-creatives', { from: 'video' }], ['nothing', {}]]) await assert.rejects(jobs.askFor(task, options), (error) => error.http === 404, task);
});

test('stopped while something of it is being read: that is put in its place first, and then all of it is undone', async () => {
  planned();
  const before = readFileSync(ws('creative', 'plan.json'), 'utf8');
  const { run, ticket } = await jobs.beginJob({ task: 'revise-creatives', options: { message: { text: 'Another first line', ideas: [] } }, agent: 'Claude Code' });
  const changed = examplePlan();
  changed.hooks[0].lines[0].say = 'Nobody has called all day.';
  const sending = jobs.sendFor(ticket, { files: { 'creative/plan.json': JSON.stringify(changed) }, uploads: [], reply: '', done: false });
  assert.equal(jobs.sendingNow(), true);
  cancelRun(run.id);
  assert.equal(activeRun()?.id, run.id, 'not in the middle of it');
  const answer = await sending;
  assert.equal(answer.ok, false);
  assert.match(answer.text, /They stopped this on the dashboard/);
  assert.equal(getRun(run.id).run.status, 'cancelled');
  assert.deepEqual(readPlan().plan.hooks[0].lines[0].say, JSON.parse(before).hooks[0].lines[0].say, 'the plan is the one there was');
  assert.deepEqual(jobs.sayFor(ticket, null), { stop: true });
  // Their words stay in the chat, with why nobody answered them.
  const [said] = readChat().messages.slice(-1);
  assert.deepEqual([said.from, said.text, said.answered], ['owner', 'Another first line', false]);
});

test('a plan is sent back three times at most, and what the checks call a fault once', async () => {
  const { ticket } = await jobs.beginJob({ task: 'research-business' });
  assert.throws(() => jobs.checkFor(jobs.jobOf(ticket), examplePlan()), /has no plan to check/);
  cancelRun(activeRun().id);
  writeJson(ws('business.json'), { version: 1, ...BUSINESS });
  writeJson(ws('ads', 'kayak-01.json'), { id: 'kayak-01', advertiser: 'Kayak', source: 'tiktok_top_ads', hook: { text: 'x' } });
  const work = await jobs.beginJob({ task: 'plan-creatives', options: { from: 'formats' } });
  const plan = examplePlan();
  delete plan.hooks[0].stage;
  plan.hooks[0].seconds = 90;
  const send = () => jobs.sendFor(work.ticket, { files: { 'creative/plan.json': JSON.stringify(plan) }, uploads: [], reply: 'Here.', done: true });
  for (let turn = 0; turn < 3; turn += 1) assert.equal((await send()).ok, false, `time ${turn + 1}`);
  const kept = await send();
  assert.equal(kept.ok, true, JSON.stringify(kept));
  assert.ok(readPlan().problems.length > 0, 'the page says what is wrong with it');
});

test('a new process takes the work up, says how the rest ended and forgets what is old', async () => {
  const { run, ticket } = await jobs.beginJob({ task: 'research-business', agent: 'Codex' });
  jobs.sayFor(ticket, 'Reading.');
  jobs.restJobs();
  // As the disk is when a process ends in the middle: one alive, one whose file is lost, one that ended days ago, a line cut short.
  const runs = join(dir, 'runs');
  const [record, held] = [readJson(join(runs, `${run.id}.json`)), readJson(join(runs, `${run.id}.job.json`))];
  assert.ok(!JSON.stringify(held).includes(ticket));
  writeFileSync(join(runs, `${run.id}.jsonl`), `${readFileSync(join(runs, `${run.id}.jsonl`), 'utf8')}{"kind":"te`);
  writeJson(join(runs, 'lost-1.json'), { ...record, id: 'lost-1' });
  writeJson(join(runs, 'old-1.json'), { ...record, id: 'old-1', status: 'succeeded' });
  writeJson(join(runs, 'old-1.job.json'), { run: 'old-1', ticket: 'x', ended: { how: 'done', at: new Date(Date.now() - 72 * 3_600_000).toISOString() } });
  const program = `
    const jobs = await import(${JSON.stringify(new URL('../server/cloud/jobs.mjs', import.meta.url).href)});
    const { activeRun, getRun, listRuns } = await import(${JSON.stringify(new URL('../server/runs.mjs', import.meta.url).href)});
    jobs.resumeJobs();
    const before = { active: activeRun()?.id, events: getRun(${JSON.stringify(run.id)}).events.map((event) => event.text), lost: getRun('lost-1').run };
    const sent = await jobs.sendFor(${JSON.stringify(ticket)}, ${JSON.stringify(good)});
    console.log(JSON.stringify({ ...before, sent, after: listRuns().map(({ id, status }) => [id, status]) }));
  `;
  const { execFileSync } = await import('node:child_process');
  const said = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', program], { encoding: 'utf8', env: process.env }).trim().split('\n').at(-1));
  assert.deepEqual([said.active, said.events], [run.id, ['Started by Codex.', 'Reading.']]);
  assert.deepEqual([said.lost.status, said.lost.error], ['failed', 'OpenAdStudio was restarted and lost this piece of work. Ask for it again.']);
  assert.equal(said.sent.ok, true, JSON.stringify(said.sent));
  assert.deepEqual(Object.fromEntries(said.after), { [run.id]: 'succeeded', 'lost-1': 'failed', 'old-1': 'succeeded' });
  assert.ok(!readdirSync(runs).includes('old-1.job.json'));
  // This process still holds it: what the other one did is there for whoever asks here too.
  assert.equal(readJson(ws('business.json')).name, 'Canoe');
});

test('each piece of work writes its own files, and nothing else of the folder', () => {
  const may = (task, path) => jobs.WRITES[task].some((one) => one.test(path));
  for (const [task, path] of [['research-business', 'business.json'], ['research-ads', 'ads/tiktok-1.json'], ['plan-creatives', 'creative/plan.json'], ['plan-creatives', 'creative/draft/quiet-phone.check.json'], ['revise-creatives', `creative/sketch/${'a'.repeat(20)}.mp4`], ['judge-creatives', 'creative/judge/index.json'], ['finish-creatives', 'creative/out/quiet-phone-cover.jpg'], ['finish-creatives', `creative/assets/take-${'0'.repeat(20)}.json`], ['review-results', 'results/review.json']]) assert.ok(may(task, path), `${task} ${path}`);
  const never = ['settings.json', '../secrets.json', 'secrets.json', 'launch/launch.json', 'creative/ledger.json', 'creative/assets/attempts.json', 'creative/chat.json', 'creative/plan.json.part', 'ads/../../../secrets.json', 'ads/x.json/y', 'approvals.jsonl', 'request.json', `creative/assets/take-${'0'.repeat(20)}.mp4`, 'results/latest.json', 'creative/out/../plan.json', '/etc/passwd', 'creative/out/.kept.json'];
  for (const task of Object.keys(jobs.WRITES)) for (const path of never) assert.ok(!may(task, path), `${task} ${path}`);
  assert.deepEqual(Object.keys(jobs.WRITES).filter((task) => may(task, 'creative/plan.json')), ['plan-creatives', 'revise-creatives']);
  assert.deepEqual(Object.keys(jobs.WRITES).filter((task) => may(task, 'creative/out/quiet-phone.mp4')), ['finish-creatives']);
  // A scene may be called by up to 40 letters, and the cover of its ad is called after it: all of them can be sent.
  const long = 'a'.repeat(40);
  for (const name of [`${long}.mp4`, `${long}.jpg`, `${long}.json`, `${long}.check.json`, `${long}-cover.jpg`]) assert.ok(may('finish-creatives', `creative/out/${name}`), name);
  for (const name of [`${long}a.mp4`, `${long}a-cover.jpg`, `${long}-cover.mp4`]) assert.ok(!may('finish-creatives', `creative/out/${name}`), name);
});

test('no scene is called what the cover of another one is', async () => {
  planned();
  const { ticket } = await jobs.beginJob({ task: 'revise-creatives', options: { message: { text: 'Another scene', ideas: [] } } });
  const plan = examplePlan();
  const id = plan.hooks[0].id;
  const problems = (name) => jobs.checkFor(jobs.jobOf(ticket), { ...plan, hooks: [plan.hooks[0], { ...structuredClone(plan.hooks[0]), id: name }] }).problems.filter((one) => one.includes(name));
  assert.deepEqual(problems(`${id}-cover`), [`The id \`${id}-cover\` is too close to the one of another scene. Give that scene another one.`]);
  assert.deepEqual(problems('take-cover'), []);
});

test('no path of the server leaves it, whoever wrote it down', () => {
  const text = JSON.stringify({ error: `ENOENT: ${dir}/workspaces/default/x`, at: `${ws('creative')}`, fine: '/creative/x.mp4' });
  assert.deepEqual(JSON.parse(scrubbed(text)), { error: 'ENOENT: /workspaces/default/x', at: '/workspaces/default/creative', fine: '/creative/x.mp4' });
  assert.equal(readInputs().url, 'https://canoe.example/');
});

test('where the program is does not take a piece out of an address, nor of what somebody wrote', () => {
  const keeps = { lines: 'claude mcp add openadstudio-web https://app.openadstudio.example/mcp', up: 'https://app.openadstudio.example/files/x', page: 'https://slotly.example/app/pay', at: 'Page: slotly.example, at /app/pay', store: 'https://apps.apple.example/app', said: 'It opens /app and /application.' };
  assert.deepEqual(JSON.parse(scrubbed(JSON.stringify(keeps), { root: '/app' })), keeps);
  const says = { stack: 'at it (file:///app/server/index.mjs:1:2)\n/app/web/core.js', file: '/app/assets/cards.html' };
  assert.deepEqual(JSON.parse(scrubbed(JSON.stringify(says), { root: '/app' })), { stack: 'at it (file:///server/index.mjs:1:2)\n/web/core.js', file: '/assets/cards.html' });
});

test('a yes to put a video on TikTok says which video it saw', () => {
  assert.equal(unseen({ launch: { hooks: ['a'] } }, undefined), null, 'a page that does not say it is as before');
  assert.match(unseen({ launch: { hooks: ['a'] } }, { a: '0'.repeat(64) }), /The video of a was made again since you opened this page/);
  assert.match(unseen({ add: { hook: 'a' } }, { a: '0'.repeat(64) }), /was made again/);
});

test('with nothing connected and nothing on, nobody has to be woken', async () => {
  assert.equal(wakeAt(), null);
  assert.deepEqual(await bringFilms(), []);
  assert.ok(!existsSync(join(dir, 'cloud.json')) || !readJson(join(dir, 'cloud.json')).films);
  assert.deepEqual(listRuns(), []);
});

test('looking for films when there is none is over at once: it may sleep, and looks again the next time', async () => {
  setSecret('fal_oauth', JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_at: Date.now() + 3_600_000, client_id: 'c', token: 'https://fal.test/token' }));
  try {
    const first = bringFilms();
    assert.equal(bringFilms(), first, 'one at a time');
    assert.deepEqual(await first, []);
    assert.deepEqual([atWorkOutside(), onItsWay(), wakeAt()], [false, false, null]);
    assert.notEqual(bringFilms(), first);
    await bringFilms();
  } finally {
    deleteSecret('fal_oauth');
  }
});
