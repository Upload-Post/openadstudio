// The brain that writes filmed scenes: its two prompts (plan-films, revise-films) and what they tell it, the ad an idea
// starts from, and whole runs of a scripted stand-in for Claude Code: what the server writes whatever the brain wrote,
// what a change may touch, and the stand-in of the screenshots (scripts/fake-claude.mjs). No network, no fal, no cut.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-films-brain-test-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
process.env.OPENADSTUDIO_HYPERFRAMES = join(dir, 'no-hyperframes');
process.env.OPENADSTUDIO_BRAND = 'off';
process.env.FAKE_ENGINE_STEP_MS = '20';
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
globalThis.fetch = async () => {
  throw new Error('No network in these tests.');
};
after(() => rmSync(dir, { recursive: true, force: true }));

const ws = await import('../server/workspace.mjs');
const tasks = await import('../server/tasks.mjs');
const studio = await import('../server/studio.mjs');
const script = await import('../server/script.mjs');
const stage = await import('../server/stage.mjs');
const chat = await import('../server/chat.mjs');
const ours = await import('../server/ours.mjs');
const { writeJson } = await import('../server/config.mjs');
const { ffmpeg, videoTools } = await import('../server/media.mjs');
const tools = await videoTools({ refresh: true });

const ROOT = join(import.meta.dirname, '..');
const inWorkspace = (...name) => join(ws.workspaceDir(), ...name);
const planFile = join(studio.creativeDir(), 'plan.json');
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));

ws.saveInputs({ url: 'https://slotly.example', market: 'United States', language: 'English' });
writeJson(inWorkspace('business.json'), { name: 'Slotly', one_liner: 'A booking page for barbers.' });

/** An ad of the research, as its file says it. */
const ad = (id, change = {}) => ({ id, advertiser: 'Rival', source: 'meta_ad_library', source_url: `https://www.facebook.com/ads/library/?id=${id}`, media_type: 'video', format: 'screen_recording', hook: { text: 'Their very first line.' }, structure: [{ beat: 'hook', description: 'They ask.' }], ...change });
const tiktok = { source: 'tiktok_top_ads', platforms: ['tiktok'] };

/** A plan of scenes as the brain writes one: small, valid, three seconds of talk in six. */
const scene = (id, change = {}) => ({
  id,
  name: 'The quiet phone',
  idea: 'Nobody calls any more, and she likes it.',
  seconds: 6,
  people: [
    { id: 'ana', name: 'Ana', who: 'Woman aged 34, short dark hair, plain green shirt.', voice: 'a warm alto' },
    { id: 'friend', name: 'Her friend', who: 'Man aged 35.', voice: 'a curious tenor', unseen: true },
  ],
  place: 'A small kitchen in the morning.',
  lines: [{ who: 'ana', say: 'My phone has been quiet all day.', from: 0, to: 1.7, key: 'quiet' }, { who: 'friend', say: 'So who books people in?', from: 1.8, to: 3 }, { who: 'ana', say: 'They do, on Slotly.', from: 3.1, to: 4.4 }],
  stage: { set: { kind: 'room' }, people: [{ id: 'ana', at: [0, 0, 0], pose: 'stand' }], camera: [{ at: 0, on: 'ana', shot: 'close', angle: 0 }] },
  end: { title: 'Fewer calls.', button: 'Start free', url: 'slotly.example' },
  ...change,
});
const planOf = (...hooks) => ({ kind: 'acted', version: 3, test: { pattern_id: null, statement: 'A phone that never rings', metric: 'Signups' }, modelled_on: null, language: 'en', hooks, caption: 'The phone stopped ringing.', landing_url: 'https://slotly.example/', call_to_action: 'SIGN_UP' });
/** Writes down that a scene of the plan on file is filmed and paid for, as a make does. */
const film = (id) => {
  const { plan } = studio.readPlan();
  const key = script.takeKey(plan, plan.hooks.find((hook) => hook.id === id));
  writeJson(join(studio.creativeDir(), 'assets', `take-${key}.json`), { url: 'https://files.test/t.mp4', seconds: 6 });
};
/** A launch whose ads are these versions. */
const launched = (...ids) => writeJson(inWorkspace('launch', 'launch.json'), { version: 1, id: 'launch-1', settings: { hooks: ids }, videos: {}, ads: Object.fromEntries(ids.map((id) => [id, { id: `ad-${id}` }])) });

const render = (taskId, options = {}) => tasks.renderPrompt(taskId, { inputs: ws.readInputs(), today: '2026-12-22', workspace: ws.readWorkspace(), options });
const clean = (text, name) => {
  assert.deepEqual(text.match(/\{\{\w+\}\}/g), null, `${name} has a placeholder left`);
  assert.equal(text.includes('—'), false, `${name} has a long dash: ${/.{0,60}—.{0,60}/.exec(text)?.[0]}`);
  for (const nothing of ['undefined', 'NaN', '[object Object]']) assert.equal(text.includes(nothing), false, `${name} says ${nothing}`);
};

test('both prompts of filmed scenes are whole, with the price, the names already taken and nothing of the other kind', () => {
  rmSync(planFile, { force: true });
  const plain = render('plan-creatives', { from: 'formats' });
  clean(plain, 'plan-films');
  assert.ok(plain.includes('# Task: write the ads') && plain.includes('Write 3 short vertical video ads'));
  assert.ok(plain.includes('about $0.16 for each second of film, so a scene of'), 'what filming costs');
  assert.ok(!plain.includes('Never one of these'), 'nothing is said of launched ads with none');
  // The voice prices, the formats and the scenes written in HTML are the other kind's.
  for (const other of ['HyperFrames', 'clip of the person', 'The owner did not pick formats']) assert.ok(!plain.includes(other), other);

  launched('dinner', 'the-boat');
  const named = render('plan-creatives', {});
  clean(named, 'plan-films with launched ads');
  assert.ok(named.includes('Never one of these, which belong to ads and videos there are already: `dinner`, `the-boat`.'));

  writeJson(planFile, planOf(scene('quiet-phone'), scene('late-call', { place: 'A garage at night.' })));
  film('quiet-phone');
  const change = render('revise-creatives', { message: { text: 'Make her laugh at the end.', hook: 'quiet-phone', reaction: null } });
  clean(change, 'revise-films');
  assert.ok(change.includes('# Task: change the ads') && !change.includes('# Task: change the plan'));
  assert.ok(change.includes('It is about version quiet-phone.\n\n> Make her laugh at the end.'));
  assert.ok(change.includes('Never one of these, which belong to ads and videos there are already: `dinner`, `the-boat`.'));
  assert.ok(change.includes('$0.16 for each second of film'));
  // What is paid for, scene by scene.
  const paid = change.split('## What is paid for')[1].split('- **The finish is free.**')[0];
  assert.match(paid, /quiet-phone.*filmed/);
  assert.match(paid, /late-call.*(?:not filmed|\$0\.96)/);
  // A pick of theirs is the start of every scene; an engine that can take a video in is told no less.
  writeJson(inWorkspace('ads', 'rival-01.json'), ad('rival-01'));
  const picked = render('plan-creatives', { from: 'competitor', ad_id: 'rival-01' });
  clean(picked, 'plan-films from an ad');
  assert.ok(picked.includes('The owner picked one ad of a competitor to base these ads on.') && picked.includes('"id": "rival-01"'));
  rmSync(inWorkspace('ads'), { recursive: true });
  rmSync(inWorkspace('launch'), { recursive: true });
});

test('the brain is told that it draws the sketch from the script, with every word the drawing knows and what there is room for', () => {
  for (const [task, options] of [['plan-creatives', { from: 'formats' }], ['revise-creatives', { message: { text: 'Another place.', hook: null, reaction: null } }]]) {
    if (task === 'revise-creatives') writeJson(planFile, planOf(scene('quiet-phone')));
    const told = render(task, options);
    clean(told, task);
    assert.ok(told.includes('**You draw it, from the script.**'), task);
    const words = [...stage.SHAPES, ...stage.WORN_ON.map((on) => on.replace(/^(?:left|right)-/, '')), ...stage.JOINTS.map((joint) => joint.replace(/^(?:left|right)_/, '')), ...stage.THING_KINDS, ...stage.SHOT_NAMES, 'made', 'wears', 'poses', 'tall', 'wide', 'light', 'around', 'between', 'mirror', 'times', 'glow', 'arc', 'deep'];
    for (const word of words) assert.ok(new RegExp(`[\`"]${word}[\`"]`).test(told), `${task}: ${word}`);
    assert.ok(told.includes(`at most ${stage.STAGE.made} things of ${stage.STAGE.parts} parts, and ${stage.STAGE.pieces} parts on the set in all`));
    assert.ok(told.includes('`close` 0.84'), 'how much each shot shows');
    assert.ok(told.includes('would a stranger who has not read it call each thing by its name?'), 'and to look for it in the pictures');
  }
  rmSync(planFile, { force: true });
});

test('the owner’s own ads are told to the writer once they ran, and only then', { skip: tools.ok ? false : 'ffmpeg is not installed' }, async () => {
  const row = (hook, change = {}) => ({ hook, label: `Called ${hook}`, say: `First line of ${hook}.`, impressions: 5000, hold_2s: 0.41, hold_6s: 0.12, ctr: 0.011, spend: 12.5, signups: 0, cost_per_signup: null, ...change });
  const ran = (rows, id = 'launch-1') => writeJson(inWorkspace('results', 'latest.json'), { version: 1, launch_id: id, currency: 'EUR', rows });
  assert.deepEqual(ours.ranBefore(), []);
  assert.deepEqual([await ours.layOutOurs(), ours.oursNote([])], [[], '']);
  launched('dinner', 'the-boat', 'the-call');
  // Numbers too small to say anything, or of another launch, are no numbers.
  ran([row('dinner', { impressions: 900, signups: 9, cost_per_signup: 1 })]);
  assert.equal(ours.oursNote([]), '');
  ran([row('dinner', { signups: 9, cost_per_signup: 1 })], 'another-launch');
  assert.equal(ours.oursNote([]), '');
  // They ran and none works yet: what they did is told, and none is held up to be copied.
  ran([row('dinner'), row('the-boat', { hold_6s: 0.3, signups: 2, cost_per_signup: 6 })]);
  assert.deepEqual(ours.ranBefore().map((one) => [one.id, one.works]), [['the-boat', false], ['dinner', false]]);
  const none = ours.oursNote([]);
  assert.ok(none.includes('None of them has brought enough signups') && !none.includes('brings signups for least'));

  // Two work: the cheapest signup first, its video laid out from the copy kept with the launch.
  ran([row('dinner', { signups: 4, cost_per_signup: 3.1 }), row('the-boat', { hold_6s: 0.3 }), row('the-call', { signups: 8, cost_per_signup: 1.56 })]);
  assert.deepEqual(ours.ranBefore().map((one) => one.id), ['the-call', 'dinner', 'the-boat']);
  mkdirSync(inWorkspace('launch', 'videos'), { recursive: true });
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=180x320:r=10:d=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', inWorkspace('launch', 'videos', 'the-call.mp4')]);
  const laid = await ours.layOutOurs();
  assert.deepEqual(laid.map((one) => one.id), ['the-call'], 'one whose video is not on this computer is told by its numbers alone');
  assert.ok(laid[0].frames.length >= 1 && laid[0].frames.every((sheet) => existsSync(inWorkspace(sheet.image))), JSON.stringify(laid));
  const note = ours.oursNote(laid);
  clean(note, 'the note on the owner’s ads');
  assert.ok(note.includes('(money in EUR)') && note.includes('"stayed_6_seconds": "12%"') && note.includes('"cost_per_signup": 1.56'));
  assert.ok(note.includes(`\`${laid[0].frames[0].image}\``));
  assert.match(note, /`the-call` brings signups for least\. .*Write `the-call` in its `follows`\. Another one may be built like `dinner`/s);
  // The owner picked an ad of somebody else: theirs still teach, and none of the videos is ordered to be built like them.
  const picked = ours.oursNote(laid, { picked: true });
  clean(picked, 'the same note beside a pick');
  assert.ok(picked.includes('"cost_per_signup": 1.56') && picked.includes(`\`${laid[0].frames[0].image}\``) && picked.includes('every video follows that one'));
  assert.ok(!picked.includes('`follows`') && !picked.includes('is built like it'));

  // Without a copy kept with the launch, the video on disk is that ad only while it is the one that was launched.
  rmSync(inWorkspace('launch', 'videos', 'the-call.mp4'));
  const made = join(studio.creativeDir(), 'out');
  mkdirSync(made, { recursive: true });
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=180x320:r=10:d=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', join(made, 'the-call.mp4')]);
  writeJson(join(made, 'the-call.json'), { hook: 'the-call', version_hash: 'made-since' });
  writeJson(inWorkspace('launch', 'launch.json'), { ...read(inWorkspace('launch', 'launch.json')), videos: { 'the-call': 'launched' } });
  assert.deepEqual(await ours.layOutOurs(), []);
  writeJson(join(made, 'the-call.json'), { hook: 'the-call', version_hash: 'launched' });
  assert.deepEqual((await ours.layOutOurs()).map((one) => one.id), ['the-call']);
  rmSync(made, { recursive: true });
  // A scene that follows one of them names an ad on file, and no warning says otherwise.
  writeJson(planFile, planOf(scene('one', { follows: 'the-call' }), scene('two', { follows: 'nobody' })));
  assert.deepEqual(studio.readPlan().warnings.filter((one) => /follows/.test(one)), ['two follows “nobody”, which is not an ad on file.']);
  rmSync(inWorkspace('results'), { recursive: true });
  rmSync(inWorkspace('launch'), { recursive: true });
  assert.deepEqual([await ours.layOutOurs(), existsSync(join(studio.creativeDir(), 'ours'))], [[], false], 'and nothing of them is left lying about');
});

test('an idea whose ad has people in it comes first for a scene, on the same network, and the ads that ran there are offered', () => {
  const ads = [ad('screen-tt', tiktok), ad('skit-meta', { format: 'skit' }), ad('skit-tt', { ...tiktok, format: 'skit' }), ad('talk-tt', { ...tiktok, format: 'talking_head' }), ad('screen-meta')].map((one) => ws.normalizeAd(one, one.id));
  const pattern = (id, ...seen_in) => ({ id, name: id, seen_in });
  const patterns = ws.normalizePatterns({
    patterns: [pattern('shown', 'screen-tt'), pattern('acted-meta', 'skit-meta'), pattern('acted', 'skit-tt')],
    hypotheses: [{ statement: 'Shown', pattern_id: 'shown', priority: 'high' }, { statement: 'Acted on Meta', pattern_id: 'acted-meta', priority: 'high' }, { statement: 'Acted', pattern_id: 'acted', priority: 'low' }, { statement: 'No ad', pattern_id: 'gone', priority: 'high' }],
  });
  const first = (options, id = null) => tasks.firstTest(patterns, id, ads, options).test.pattern_id;
  assert.equal(first({}), 'shown', 'an ad cut from a recording keeps the order of the page');
  assert.equal(first({ lived: true }), 'acted');
  assert.equal(first({ lived: true }, 'acted-meta'), 'acted-meta', 'the one asked for is the one planned');
  // The network comes before the people: with no scene from TikTok, its recording is told instead of shown.
  const left = ads.filter((one) => one.id !== 'skit-tt');
  assert.equal(tasks.firstTest(patterns, null, left, { lived: true }).test.pattern_id, 'shown');
  assert.equal(tasks.firstTest(patterns, null, [], { lived: true }).test.pattern_id, tasks.firstTest(patterns, null, []).test.pattern_id);

  const listed = (text) => [...text.matchAll(/^ {4}"id": "([^"]+)"/gm)].map((match) => match[1]);
  const chosen = tasks.firstTest(patterns, 'shown', ads);
  // The idea's own ad, then what else ran on TikTok, people first; nothing that only ran elsewhere.
  assert.deepEqual(listed(tasks.filmReference(chosen, null, ads)), ['screen-tt', 'skit-tt', 'talk-tt']);
  assert.ok(tasks.filmReference(chosen, 'screen-tt', ads).includes('The owner picked the first one'));
  assert.ok(!tasks.filmReference(chosen, 'talk-tt', ads).includes('The owner picked the first one'), 'a pick that does not show the idea is no pick');
  assert.match(tasks.filmReference(null, null, []), /^No ad on file shows this pattern\./);
});

// ------------------------------------------------------------- whole runs, with a stand-in for Claude Code

const bin = join(dir, 'bin');
mkdirSync(bin, { recursive: true });
/** Its `claude`: writes what `next.json` says, or, with `demo`, hands over to the stand-in of the screenshots. */
writeFileSync(
  join(bin, 'claude'),
  `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const next = fs.existsSync(${JSON.stringify(join(bin, 'next.json'))}) ? JSON.parse(fs.readFileSync(${JSON.stringify(join(bin, 'next.json'))}, 'utf8')) : {};
if (next.demo) import(${JSON.stringify(join(ROOT, 'scripts', 'fake-claude.mjs'))});
else if (args[0] === '--version') console.log('2.1.341 (Claude Code)');
else if (args[0] === '--help') console.log('Usage: claude -p --output-format --verbose --permission-mode --strict-mcp-config --mcp-config --allowedTools --disallowedTools --tools --disable-slash-commands --resume --session-id');
else if (args[0] === 'auth') console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }));
else {
  process.stdin.resume();
  process.stdin.on('end', () => {
    console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-films-0001', model: 'fake', mcp_servers: [] }));
    if (next.plan) fs.writeFileSync('creative/plan.json', JSON.stringify(next.plan));
    console.log(JSON.stringify({ type: 'result', subtype: next.fail ? 'error_during_execution' : 'success', is_error: Boolean(next.fail), result: next.reply ?? 'Done.', total_cost_usd: 0, num_turns: 1 }));
  });
}
`
);
chmodSync(join(bin, 'claude'), 0o755);
process.env.PATH = `${bin}:${process.env.PATH ?? ''}`;

const runs = await import('../server/runs.mjs');
/** One whole run of a task, with what the brain does in it; answers the run as the page reads it. */
async function run(task, options, next) {
  writeJson(join(bin, 'next.json'), next);
  const { id } = await runs.startRun({ task, options });
  for (const end = Date.now() + 20_000; runs.activeRun(); await new Promise((resolve) => setTimeout(resolve, 25))) if (Date.now() > end) throw new Error('The run did not end.');
  return runs.getRun(id).run;
}
const plan = (next, options = { from: 'formats' }) => run('plan-creatives', options, next);
const say = (text, next) => run('revise-creatives', { message: { text, hook: null, reaction: null } }, next);
const ids = () => studio.readPlan().plan.hooks.map((hook) => hook.id);

test('a plan of scenes is one whatever the brain wrote in it, and takes no name of an ad that is running', async () => {
  rmSync(planFile, { force: true });
  launched('dinner', 'the-boat', 'dinner-2');
  const wrote = planOf(scene('Dinner'), scene('the-boat', { place: 'A pier.' }), scene(undefined, { name: 'Dinner', place: 'A bar.' }), scene('quiet-phone', { place: 'A bus.' }));
  delete wrote.kind;
  wrote.version = 1;
  const done = await plan({ plan: wrote, reply: 'Produced: 4 scenes\nFinding: Four people who stopped answering the phone.' });
  assert.equal(done.status, 'succeeded', done.error ?? '');
  const raw = read(planFile);
  assert.deepEqual([raw.kind, raw.version], ['acted', 3]);
  // "Dinner" and a scene with no id read as the ad "dinner" all the same, and "dinner-2" is an ad too.
  assert.deepEqual(ids(), ['dinner-4', 'the-boat-2', 'dinner-3', 'quiet-phone']);
  assert.deepEqual(raw.hooks.map((hook) => hook.place), wrote.hooks.map((hook) => hook.place), 'nothing else of a scene is touched');
  // Its chat starts from what it found.
  assert.deepEqual(chat.chatState().messages.map((one) => one.text), ['Four people who stopped answering the phone.']);
});

test('a plan stopped half way leaves the one there was, and the first of all is kept under names of its own', async () => {
  writeJson(planFile, planOf(scene('quiet-phone')));
  film('quiet-phone');
  mkdirSync(join(studio.creativeDir(), 'scenes', 'one'), { recursive: true });
  writeFileSync(join(studio.creativeDir(), 'scenes', 'one', 'index.html'), 'as it was');
  const before = readFileSync(planFile, 'utf8');
  const half = await plan({ plan: planOf(scene('half', { place: 'A pier.' })), fail: true });
  assert.equal(half.status, 'failed');
  assert.equal(readFileSync(planFile, 'utf8'), before);
  assert.equal(readFileSync(join(studio.creativeDir(), 'scenes', 'one', 'index.html'), 'utf8'), 'as it was');
  assert.equal(existsSync(join(studio.creativeDir(), '.scenes-before')), false, 'and no copy is left behind');
  rmSync(join(studio.creativeDir(), 'scenes'), { recursive: true });

  // With none before it, what was written stays: a plan of scenes, and never under the name of an ad.
  rmSync(planFile);
  launched('dinner');
  const wrote = planOf(scene('dinner'));
  delete wrote.kind;
  assert.equal((await plan({ plan: wrote, fail: true })).status, 'failed');
  assert.deepEqual([read(planFile).kind, ids()], ['acted', ['dinner-2']]);
  rmSync(inWorkspace('launch'), { recursive: true });
});

test('a new scene never takes the name of a finished film, unless it is that very film', async () => {
  const out = join(studio.creativeDir(), 'out');
  mkdirSync(out, { recursive: true });
  for (const id of ['boat', 'gym']) {
    writeFileSync(join(out, `${id}.mp4`), id);
    writeJson(join(out, `${id}.json`), { kind: 'acted', hook: id });
  }
  writeJson(planFile, planOf(scene('boat'), scene('gym', { place: 'A gym.' })));
  film('gym');
  assert.ok(render('plan-creatives', { from: 'formats' }).includes('Never one of these, which belong to ads and videos there are already: `boat`, `gym`.'));
  const done = await plan({ plan: planOf(scene('boat', { place: 'A canal.' }), scene('gym', { place: 'A gym.', end: { title: 'Another end.' } })) });
  assert.equal(done.status, 'succeeded', done.error ?? '');
  assert.deepEqual(ids(), ['boat-2', 'gym', 'boat'], 'the scene carried over as it was filmed is the same video, and the other one stays');
  rmSync(out, { recursive: true });
});

test('new scenes are written beside the ones that are paid for and were never an ad', async () => {
  const garage = { place: 'A garage at dusk.' };
  writeJson(planFile, planOf(scene('ran', { place: 'A roof.' }), scene('garage', garage), scene('sketch', { place: 'A lift.' })));
  launched('ran');
  film('ran');
  film('garage');
  const wrote = () => planOf(scene('pier', { place: 'A pier at noon.' }));
  assert.equal((await plan({ plan: wrote() })).status, 'succeeded');
  assert.deepEqual(ids(), ['pier', 'garage'], 'the ad has its own copy, and the one not filmed is replaced');
  assert.deepEqual(read(planFile).hooks[1], scene('garage', garage), 'just as it was filmed');
  // In another language its film would be asked for again: it stays with its old plan.
  assert.equal((await plan({ plan: { ...wrote(), language: 'es' } })).status, 'succeeded');
  assert.deepEqual(ids(), ['pier']);
  rmSync(inWorkspace('launch'), { recursive: true });
});

test('a scene whose film fal still has stays beside the new ones, and keeps its name', async () => {
  writeJson(planFile, planOf(scene('garage'), scene('sketch', { place: 'A lift.' })));
  const { plan: was } = studio.readPlan();
  const attempts = join(studio.creativeDir(), 'assets', 'attempts.json');
  writeJson(attempts, { attempts: {}, jobs: { [script.takeKey(was, was.hooks[0])]: { endpoint_id: script.FILMING.endpoint, request_id: 'r-1', attempt: 0 } }, sent: {} });
  assert.ok(render('plan-creatives', { from: 'formats' }).includes('Never one of these, which belong to ads and videos there are already: `garage`.'));
  assert.equal((await plan({ plan: planOf(scene('garage', { place: 'A pier at noon.' })) })).status, 'succeeded');
  assert.deepEqual(ids(), ['garage-2', 'garage'], 'its film comes to it, and not to the new one');
  assert.deepEqual(read(planFile).hooks[1], scene('garage'));
  rmSync(attempts);
});

test('two runs asked for at once are one run', async () => {
  let started = 0;
  let open = null;
  tasks.TASKS['test-slow'] = { title: 'Slow', worker: async () => ({ summary: String((started += 1)) }), ready: () => new Promise((done) => (open = () => done(null))) };
  const first = runs.startRun({ task: 'test-slow' });
  await assert.rejects(runs.startRun({ task: 'test-slow' }), /already in progress/);
  open();
  await first;
  for (const end = Date.now() + 5000; runs.activeRun() && Date.now() < end; ) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(started, 1);
  // One that cannot start leaves the way clear for the next.
  tasks.TASKS['test-slow'].ready = async () => 'Not yet.';
  await assert.rejects(runs.startRun({ task: 'test-slow' }), /Not yet/);
  assert.equal(runs.busyRun(), null);
  delete tasks.TASKS['test-slow'];
});

test('the ad the owner picked is written on the plan by the server', async () => {
  writeJson(inWorkspace('ads', 'rival-01.json'), ad('rival-01'));
  const done = await plan({ plan: planOf(scene('one', { follows: 'rival-01' })) }, { from: 'competitor', ad_id: 'rival-01' });
  assert.equal(done.status, 'succeeded', done.error ?? '');
  assert.deepEqual([read(planFile).modelled_on.ad_id, read(planFile).modelled_on.source_url], ['rival-01', 'https://www.facebook.com/ads/library/?id=rival-01']);
  assert.deepEqual(studio.readPlan().problems, []);
  rmSync(inWorkspace('ads'), { recursive: true });
});

test('a run that wrote no scenes fails, and what was there is still there', async () => {
  writeJson(planFile, planOf(scene('quiet-phone')));
  const before = readFileSync(planFile, 'utf8');
  const none = await plan({ reply: 'I could not.' });
  assert.equal(none.status, 'failed');
  assert.match(none.error, /did not write creative\/plan\.json/);
  assert.equal(readFileSync(planFile, 'utf8'), before);
  const silent = await say('Shorter.', { reply: 'Done.' });
  assert.equal(silent.status, 'failed');
  assert.equal(readFileSync(planFile, 'utf8'), before);
  // A plan of the other kind under this one's name has nothing to film: it does not pass for one.
  const other = await plan({ plan: { version: 2, hooks: [{ id: 'h1', say: 'Hello.' }], beats: [{ id: 'b1', say: 'There.' }] } });
  assert.equal(other.status, 'failed');
  assert.match(other.error, /nobody in "people"/);
  assert.equal(readFileSync(planFile, 'utf8'), before);
});

test('a change keeps every name, and a scene paid for is planned again only when the owner’s words are about it', async () => {
  launched('dinner');
  writeJson(planFile, planOf(scene('dinner'), scene('late-call', { place: 'A garage at night.' })));
  film('dinner');
  const now = () => read(planFile);
  /** The plan with the scene paid for moved to a beach and another closing on it, and a new scene under the ad's name. */
  const changed = () => {
    const next = now();
    Object.assign(next.hooks[0], { place: 'A beach at noon.', end: { title: 'No calls.', url: 'slotly.example' } });
    return next;
  };
  const free = await say('Change the closing card, please.', { plan: changed(), reply: 'The card is new.' });
  assert.equal(free.status, 'succeeded', free.error ?? '');
  assert.deepEqual(ids(), ['dinner', 'late-call'], 'the ad that is running keeps its name in its own plan');
  assert.deepEqual([now().hooks[0].place, now().hooks[0].end.title], ['A small kitchen in the morning.', 'No calls.']);
  assert.ok(!chat.chatState().messages.at(-1).due_usd, 'nothing more to pay');
  assert.deepEqual(chat.chatState().messages.at(-1).changed, ['dinner'], 'the reply says which scenes it touched');

  const again = await say('Film the dinner one on a beach.', { plan: changed(), reply: 'It is on a beach now, and is filmed again.' });
  assert.equal(again.status, 'succeeded', again.error ?? '');
  assert.equal(now().hooks[0].place, 'A beach at noon.');
  assert.equal(chat.chatState().messages.at(-1).due_usd, 0.96, 'and the chat says what that adds to pay');

  // Left out by the brain, a scene paid for stays in the plan, out of the test, and the owner is told what it is.
  const without = now();
  without.hooks = without.hooks.filter((hook) => hook.id !== 'dinner');
  film('dinner');
  const dropped = await say('Add one about the weekend instead.', { plan: { ...without, hooks: [...without.hooks, scene('weekend', { place: 'A park.' })] }, reply: 'Added.' });
  assert.equal(dropped.status, 'succeeded', dropped.error ?? '');
  assert.deepEqual(studio.readPlan().plan.hooks.map((hook) => [hook.id, hook.off === true]), [['late-call', false], ['weekend', false], ['dinner', true]]);
  assert.ok(chat.chatState().messages.at(-1).changed.includes('weekend') && !chat.chatState().messages.at(-1).changed.includes('late-call'));

  // An answer that changed nothing in the plan is about no scene.
  const said = await say('Why the weekend?', { plan: now(), reply: 'Because they work on Saturdays.' });
  assert.equal(said.status, 'succeeded', said.error ?? '');
  assert.ok(!('changed' in chat.chatState().messages.at(-1)));

  // A scene written in the change under the name of an ad would be shown that ad's numbers.
  writeJson(planFile, planOf(scene('late-call')));
  const added = await say('Add one at dinner.', { plan: planOf(scene('late-call'), scene('dinner', { place: 'A dining room.' })), reply: 'Added.' });
  assert.equal(added.status, 'succeeded', added.error ?? '');
  assert.deepEqual(ids(), ['late-call', 'dinner-2']);
  rmSync(inWorkspace('launch'), { recursive: true });
});

test('the stand-in brain of the screenshots writes three scenes that can be made, and changes one for nothing', async () => {
  rmSync(planFile);
  const done = await plan({ demo: true });
  assert.equal(done.status, 'succeeded', done.error ?? '');
  const { plan: made, problems, warnings } = studio.readPlan();
  assert.deepEqual([problems, warnings, studio.planChecks(made)], [[], [], []]);
  assert.deepEqual(made.hooks.map((hook) => [hook.id, hook.seconds]), [['day-at-the-sea', 11], ['salt-please', 10], ['nine-in-the-morning', 9]]);
  assert.equal(chat.chatState().messages.at(-1).text, 'Three little scenes, each ending on time won back.');
  for (const hook of made.hooks) film(hook.id);
  const next = await say('Close the first one on something else.', { demo: true });
  assert.equal(next.status, 'succeeded', next.error ?? '');
  assert.deepEqual([studio.readPlan().plan.hooks[0].end.title, studio.dueItems()], ['Quiet phone.', []]);
  assert.match(chat.chatState().messages.at(-1).text, /^The first video now closes on/);
});
