// A plan of filmed scenes through the studio (studio.mjs, shoot.mjs): what the page is told of it, its free draft, its
// filming (the one thing paid), what costs nothing after it, and what the chat may not change. fal is a stand-in that
// answers with a small video made here; no network, no money, no brain, no sound out of this computer.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-films-test-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
process.env.OPENADSTUDIO_HYPERFRAMES = join(dir, 'no-hyperframes');
process.env.OPENADSTUDIO_BRAND = 'off';
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
delete process.env.OPENADSTUDIO_WHISPER_MODEL;
// The only address that answers is the stand-in's own storage, and only while it has the file.
let fetches = 0;
let film = null;
globalThis.fetch = async (url) => {
  fetches += 1;
  if (!String(url).startsWith('https://files.test/') || !film) throw new Error('No network in these tests.');
  return new Response(readFileSync(film));
};
after(() => rmSync(dir, { recursive: true, force: true }));

const studio = await import('../server/studio.mjs');
const creative = await import('../server/creative.mjs');
const script = await import('../server/script.mjs');
const { findingsOf } = await import('../server/check.mjs');
const brand = await import('../server/brand.mjs');
const { readJson, writeJson } = await import('../server/config.mjs');
const { footageDir } = await import('../server/footage.mjs');
const { ffmpeg, probe, videoTools } = await import('../server/media.mjs');
const { workspaceDir } = await import('../server/workspace.mjs');
const tools = await videoTools({ refresh: true });
const needs = { skip: tools.ok ? false : 'ffmpeg is not installed' };

const file = (...name) => join(studio.creativeDir(), ...name);
const planFile = file('plan.json');
const read = (...name) => readJson(file(...name));
const refuse = () => {
  throw new Error('fal must not be opened for this.');
};

/** A scene of six seconds, the shortest that can be filmed, for a business that does not exist. */
const scene = (id, change = {}) => ({
  id,
  name: 'The quiet phone',
  idea: 'Nobody calls the barber any more, and she likes it.',
  seconds: 6,
  people: [
    { id: 'ana', name: 'Ana', who: 'Woman aged 34, short dark hair, plain green shirt.', voice: 'a warm alto' },
    { id: 'friend', name: 'Her friend', who: 'Man aged 35.', voice: 'a curious tenor', unseen: true },
  ],
  place: 'A small kitchen in the morning.',
  light: 'Soft daylight from a window.',
  lines: [
    { who: 'ana', say: 'My phone has been quiet all day.', from: 0, to: 1.7, how: 'pleased', key: 'quiet' },
    { who: 'friend', say: 'So who books people in?', from: 1.8, to: 3 },
    { who: 'ana', say: 'They do, on Slotly.', from: 3.1, to: 4.4 },
  ],
  action: [{ from: 4.4, to: 6, what: 'She smiles and looks out of the window.' }],
  stage: {
    set: { kind: 'room', wall: '#DCD3C4', floor: '#6B5646', size: [4, 2.8, 4] },
    people: [{ id: 'ana', at: [0, 0, 0], turn: 0, pose: 'stand', skin: '#DDAE86', hair: 'short', top: '#2F6B4A', bottom: '#2A2D35', moves: [{ from: 0, to: 0, do: 'look', target: 'camera' }] }],
    things: [],
    camera: [{ at: 0, on: 'ana', shot: 'close', angle: 0 }],
  },
  cards: { title: 'Slotly', items: [{ on: 'Slotly', title: 'They book', line: 'From your link' }] },
  end: { title: 'Fewer calls.', second: 'More haircuts.', button: 'Start free', url: 'slotly.example' },
  ...change,
});
const planOf = (...hooks) => ({ kind: 'acted', version: 3, test: { pattern_id: null, statement: 'A phone that never rings', metric: 'Signups' }, modelled_on: null, concept: 'A phone that never rings.', language: 'en', hooks, caption: 'The phone stopped ringing.', landing_url: 'https://slotly.example/', call_to_action: 'SIGN_UP', needs: [], notes: [] });
const save = (...hooks) => writeJson(planFile, planOf(...hooks));
/** The plan on file with one scene changed, as the page's owner or the brain leaves it. */
const change = (id, how) => {
  const raw = read('plan.json');
  how(raw.hooks.find((hook) => hook.id === id), raw);
  writeJson(planFile, raw);
};

/** What fal answers with: a moving picture with somebody "talking" when the script says, small to encode, 720x1280. */
async function filmed() {
  if (film) return film;
  const out = join(dir, 'filmed.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=72x128:r=24:d=6', '-f', 'lavfi', '-i', 'sine=f=220:r=48000:d=6', '-vf', 'scale=720:1280:flags=bilinear', '-af', "volume='if(between(t,0,1.7)+between(t,1.8,3)+between(t,3.1,4.4),1,0.05)':eval=frame", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', out]);
  film = out;
  return film;
}

/** A stand-in for fal's client: `asked` gets each batch it is sent, `uploads` each sketch; `answer(request)` says what comes of one. */
const falFor = ({ asked = [], uploads = [], estimate = async () => null, answer = () => null, ...more } = {}) => ({
  prices: async () => ({}),
  estimate,
  upload: async (path, type) => {
    const info = await probe(path);
    uploads.push({ type, seconds: Math.round(info.seconds), size: `${info.width}x${info.height}`, sound: info.sound });
    return `https://files.test/sketch-${uploads.length}.mp4`;
  },
  run: async (requests) => {
    asked.push(requests);
    return requests.map((request) => answer(request) ?? { ok: true, result: { video: { url: `https://files.test/${request.key}.mp4` } } });
  },
  ...more,
});
const through = (options) => async (fn) => fn(falFor(options));
const ledger = () => read('ledger.json')?.entries ?? [];
const stateOf = async () => studio.creativeState();
const videoIn = (state, id) => state.videos.find((video) => video.hook === id);

mkdirSync(studio.creativeDir(), { recursive: true });
writeJson(join(workspaceDir(), 'business.json'), { name: 'Slotly', one_liner: 'A booking page for barbers.' });

test('a plan of scenes is read, and the page is told what filming each one costs', async () => {
  save(scene('quiet-phone'), scene('late-call', { off: true, seconds: 8, place: 'A garage at night.' }));
  const { plan, problems, warnings } = studio.readPlan();
  assert.deepEqual([problems, warnings], [[], []]);
  assert.deepEqual([plan.kind, plan.version, plan.beats, plan.presenter, plan.music], ['acted', 3, [], null, null]);
  assert.deepEqual(plan.hooks.map((hook) => [hook.id, hook.say, hook.show]), [['quiet-phone', 'My phone has been quiet all day.', 'The quiet phone'], ['late-call', 'My phone has been quiet all day.', 'The quiet phone']]);

  const state = await stateOf();
  assert.deepEqual(state.problems, []);
  // Every second is paid twice: the sketch the model reads and the film it makes.
  assert.equal(state.film_price, 0.16);
  assert.deepEqual(state.films, { 'quiet-phone': { filmed: false, usd: 0.96 }, 'late-call': { filmed: false, usd: 1.28 } });
  assert.equal(state.listener, tools.whisper ? 'missing' : 'none');
  assert.equal(state.estimate.usd, 0.96, 'a version out of the test is not on the bill');
  assert.deepEqual(state.estimate.shared, { usd: 0, lines: [] });
  assert.deepEqual(state.estimate.adds, { 'quiet-phone': { usd: 0.96, lines: [{ label: 'Filming the scene', usd: 0.96, count: 1 }] } });
  assert.deepEqual([state.estimate.one_usd, state.estimate.one_pieces], [{ 'quiet-phone': 0.96, 'late-call': 1.28 }, { 'quiet-phone': 1, 'late-call': 1 }]);
  assert.deepEqual([state.ai, state.faces, state.cast, state.videos, state.drafts], [{ 'quiet-phone': 'scene', 'late-call': 'scene' }, [], null, [], {}]);
  assert.deepEqual(state.pieces, { clip: null, still: null, music: null, voice: null });
  // The price of a second is there with no plan too, for the page to say what a scene costs before there is one.
  rmSync(planFile);
  const none = await stateOf();
  assert.deepEqual([none.plan, none.film_price, 'films' in none], [null, 0.16, false]);
});

test('a plan saved before filmed scenes keeps the fingerprint of every video made from it', () => {
  // Computed with the code of before this kind of plan: one that moves makes a made video due again, and a paid piece with it.
  const pinned = {
    'own-clip': { h1: 'be526eb3f73c9c581698', h2: 'dc4d7db8ac9c4d97ae97', h3: 'b0cb10f5a4b61cbba612', h4: 'e43e90582ae54196a3e3', h5: '96a41a58515a42125788' },
    generated: { h1: '5ed139dcdaf02bde2451', h2: '1cbf7a6ec3d7bf7c36c1', h3: 'a5402e02e8cd3b07652e', h4: '64ba49149b67a77a364b', h5: '6e61e080bfa4747c6b2b' },
  };
  for (const [name, keys] of Object.entries(pinned)) {
    const load = (one) => JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'keys', name, one), 'utf8'));
    const footage = load('footage.json').files.map((entry) => ({ name: entry.file, kind: entry.kind, bytes: entry.bytes, ready: true, problem: null, seconds: entry.seconds ?? 0, width: entry.width ?? null, height: entry.height ?? null, sound: Boolean(entry.has_sound), screen: null }));
    const raw = load('plan.json');
    const { plan } = creative.normalizePlan(creative.chosenFromBefore(raw) ?? raw, footage);
    assert.equal(script.isActed(plan), false);
    assert.deepEqual(Object.fromEntries(plan.hooks.map((hook) => [hook.id, creative.versionKey(plan, hook.id)])), keys, name);
  }
});

test('what a finished scene is told to mend can be done to a scene: no recordings, no music, no shots to add', () => {
  const found = (kind, change) => findingsOf({ width: 1080, height: 1920, seconds: 16, sound: true, loudness: -14, silence: [], stills: [], bytes: 5e6, shots: [{ id: kind === 'scene' ? 'l1' : 'b1', kind, from: 0, to: 16 }], ...change });
  const fixes = (kind) => [{ seconds: 3 }, { seconds: 70 }, { sound: false }, { silence: [{ from: 4, to: 6 }] }].map((change) => found(kind, change)[0]);
  assert.deepEqual(fixes('scene').map((one) => one.id), ['short', 'long', 'no-sound', 'silence']);
  for (const { id, fix } of fixes('scene')) assert.doesNotMatch(fix, /music|recording|shot/i, id);
  assert.match(fixes('footage').at(-1).fix, /let the music run under it/, 'the other kind is told what it always was');
});

test('a save of the plan is drawn back as one sheet a scene, with what is wrong in it', needs, async () => {
  save(scene('quiet-phone', { cards: { title: 'Slotly', items: [{ on: 'words nobody says', title: 'They book' }] } }), scene('late-call', { stage: null }));
  await studio.previewPlan();
  const ready = read('preview', 'ready.json');
  assert.equal(ready.status, 'done');
  assert.deepEqual(ready.films.map((one) => [one.film, one.name, one.seconds, one.image, one.costs_usd]), [['quiet-phone', 'The quiet phone', 6, 'creative/preview/quiet-phone.png', 0.96]]);
  assert.ok(ready.films[0].moments.length >= 3 && ready.films[0].moments[0] < 0.5, JSON.stringify(ready.films[0].moments));
  const sheet = await probe(file('preview', 'quiet-phone.png'));
  assert.ok(sheet.width >= 324 * 3 && sheet.height >= 576);
  // What stops the plan, what could not be used, and the checks before paying.
  assert.deepEqual(ready.problems, ['Video 2 has no sketch that can be drawn: "stage" needs people or things and at least one camera shot.']);
  assert.ok(ready.warnings.some((one) => one.includes('“words nobody says” is not in any line')), JSON.stringify(ready.warnings));
  change('late-call', (hook) => {
    hook.stage = scene('x').stage;
    hook.lines[0].say = 'We are the best booking page in the world.';
  });
  await studio.previewPlan();
  const checked = read('preview', 'ready.json');
  assert.deepEqual(checked.problems, []);
  assert.ok(checked.checks.some((one) => one.id === 'absolute' && one.level === 'fail' && one.film === 'late-call'), JSON.stringify(checked.checks));
  rmSync(file('preview'), { recursive: true, force: true });
});

test('a free draft never opens fal, and the brain that asked for it is told where to look', needs, async () => {
  save(scene('quiet-phone'), scene('late-call', { off: true, place: 'A garage at night.' }));
  const before = fetches;
  const stop = studio.watchDrafts('default', { cut: (hooks, signal) => studio.produce({ draft: true, only: hooks, signal, connect: refuse }) });
  let ready;
  try {
    writeJson(file('draft', 'ask.json'), { round: 1, hooks: ['quiet-phone', 'nobody'] });
    for (const end = Date.now() + 30_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) {
      ready = read('draft', 'ready.json');
      if (ready?.status === 'done') break;
    }
  } finally {
    stop();
  }
  assert.equal(ready?.status, 'done', JSON.stringify(ready));
  assert.deepEqual([ready.round, ready.rounds_left, ready.problems, ready.look_at], [1, 2, [], ['creative/draft/quiet-phone-sheet.png']]);
  assert.equal(ready.drafts.length, 1);
  const [report] = ready.drafts;
  // Six seconds of scene and the closing card; the voices of a draft are the Mac's own, never used under the test runner.
  assert.deepEqual([report.hook, report.made, report.seconds, report.video, report.silent, report.checks], ['quiet-phone', true, 8, 'creative/draft/quiet-phone.mp4', ['l1', 'l2', 'l3'], []]);
  assert.ok(existsSync(file('draft', 'quiet-phone-sheet.png')) && existsSync(file('draft', 'quiet-phone.jpg')));
  const info = await probe(file('draft', 'quiet-phone.mp4'));
  assert.deepEqual([info.width, info.height, info.fps, info.sound], [1080, 1920, 24, true]);

  const state = await stateOf();
  assert.deepEqual(Object.keys(state.drafts), ['quiet-phone']);
  assert.deepEqual([state.drafts['quiet-phone'].current, state.drafts['quiet-phone'].sketch, state.drafts['quiet-phone'].check], [true, true, []]);
  assert.equal(state.films['quiet-phone'].filmed, false);
  assert.deepEqual(state.videos, [], 'a draft is never a video that can be launched');
  assert.deepEqual([fetches - before, ledger()], [0, []], 'nothing asked of anybody, nothing paid');
});

test('a make over what was approved is refused with the amount, before or after fal says its price, and pays nothing', needs, async () => {
  await filmed();
  const asked = [];
  await assert.rejects(studio.produce({ cap: 0.5, connect: through({ asked }) }), /This now costs about \$0\.96 to make\. Approve that amount/);
  // The price fal gives for the exact request is held to the same approval: today's list price may have doubled.
  await assert.rejects(studio.produce({ cap: 1.2, connect: through({ asked, estimate: async () => 1.92 }) }), /Filming now costs \$1\.92, more than what you approved\. Nothing was sent to fal/);
  assert.deepEqual([asked, ledger()], [[], []]);
  assert.deepEqual([(await stateOf()).films['quiet-phone'].filmed, read('production.json').status, read('production.json').spent_usd], [false, 'failed', 0]);
});

test('a scene is filmed and paid once, and the videos there were before it stay', needs, async () => {
  await filmed();
  // A video of a plan of before, made and launched, beside the new plan.
  mkdirSync(file('out'), { recursive: true });
  writeFileSync(file('out', 'h1.mp4'), 'the ad people are shown');
  writeFileSync(file('out', 'h1.jpg'), 'its still');
  writeJson(file('out', 'h1.json'), { hook: 'h1', say: 'An old opening.', show: 'Old', seconds: 21, made_at: '2026-12-15T10:00:00.000Z', plan_hash: 'an-old-plan', version_hash: 'an-old-version', presenter: true, music: true, shots: [{ id: 'h1', kind: 'presenter', start: 0, seconds: 3 }, { id: 'b1', kind: 'footage', start: 3, seconds: 18 }] });
  writeJson(join(workspaceDir(), 'launch', 'launch.json'), { version: 1, id: 'test-launch', settings: { hooks: ['h1'] }, videos: { h1: 'an-old-version' }, ads: { h1: { id: '1' } } });
  const beside = await stateOf();
  assert.deepEqual(beside.videos.map((video) => [video.hook, video.current]), [['h1', false]], 'an old video beside a new plan is an old video, and nothing breaks');
  assert.deepEqual(studio.launchedNames(), ['h1']);
  // The ads of a launch put away are ads that ran too: a new scene takes none of their names.
  writeJson(join(workspaceDir(), 'launch', 'history', 'before.json'), { version: 1, id: 'before', settings: { hooks: ['santa', 'h1'] }, ads: { santa: { id: '7' } } });
  assert.deepEqual(studio.launchedNames(), ['h1', 'santa']);
  rmSync(join(workspaceDir(), 'launch', 'history'), { recursive: true });

  const asked = [];
  const uploads = [];
  const made = await studio.produce({ cap: 1, connect: through({ asked, uploads }) });
  assert.equal(made.spent_usd, 0.96);
  assert.equal(asked.length, 1);
  const [[request]] = asked;
  const { plan } = studio.readPlan();
  const key = script.takeKey(plan, plan.hooks[0]);
  assert.deepEqual([request.endpoint, request.key], [script.FILMING.endpoint, `openads-${key}`]);
  assert.deepEqual({ ...request.input, prompt: null }, { video_urls: ['https://files.test/sketch-1.mp4'], prompt: null, resolution: '720p', aspect_ratio: '9:16', duration: 6 });
  assert.match(request.input.prompt, /"My phone has been quiet all day\."/);
  // What it follows is the clean sketch: no captions, no cards, no DRAFT mark, no sound.
  assert.deepEqual(uploads, [{ type: 'video/mp4', seconds: 6, size: '720x1280', sound: false }]);
  assert.deepEqual(ledger().map(({ usd, kind, versions }) => ({ usd, kind, versions })), [{ usd: 0.96, kind: 'take', versions: ['quiet-phone'] }]);
  assert.ok(existsSync(file('assets', `take-${key}.mp4`)));

  const state = await stateOf();
  assert.deepEqual(state.films['quiet-phone'], { filmed: true, usd: 0.96 });
  assert.deepEqual([state.estimate.usd, state.estimate.one_usd], [0, { 'late-call': 0.96 }]);
  assert.deepEqual([state.paid.total_usd, state.paid.versions, state.production.status, state.production.approved_usd, state.production.spent_usd], [0.96, { 'quiet-phone': 0.96 }, 'done', 1, 0.96]);
  const video = videoIn(state, 'quiet-phone');
  assert.deepEqual([state.videos.length, video.kind, video.current, video.show, video.seconds, video.take], [2, 'acted', true, 'The quiet phone', 8, key]);
  assert.deepEqual(video.shots.map((shot) => [shot.id, shot.kind, shot.who ?? null, shot.say ?? null]), [['l1', 'scene', 'ana', 'My phone has been quiet all day.'], ['l2', 'scene', 'friend', 'So who books people in?'], ['l3', 'scene', 'ana', 'They do, on Slotly.'], ['end', 'closing', null, null]]);
  assert.ok(video.shots.every((shot, index) => Math.abs(shot.start - video.shots.slice(0, index).reduce((sum, one) => sum + one.seconds, 0)) < 0.05), 'its shots follow each other to the end');
  assert.ok(Array.isArray(video.check), 'it is checked');
  assert.ok(existsSync(file('out', 'sheets')) && statSync(file('out', 'quiet-phone.jpg')).size > 1000);

  // The version that is not in the plan any more is an earlier video, and what people are shown is kept beside its launch.
  assert.deepEqual([readFileSync(file('out', 'h1.mp4'), 'utf8'), videoIn(state, 'h1').current], ['the ad people are shown', false]);
  const kept = join(workspaceDir(), 'launch', 'videos');
  assert.deepEqual([readFileSync(join(kept, 'h1.mp4'), 'utf8'), readFileSync(join(kept, 'h1.jpg'), 'utf8')], ['the ad people are shown', 'its still']);
  assert.deepEqual(studio.finishedFilms(), ['quiet-phone'], 'the finished films are told from the videos of other kinds');
});

test('the copy of a launched video is of the one that ran, and is never written over', () => {
  const launch = join(workspaceDir(), 'launch');
  const out = (name, text, hash) => {
    writeFileSync(file('out', `${name}.mp4`), text);
    writeJson(file('out', `${name}.json`), { hook: name, version_hash: hash, plan_hash: 'p' });
  };
  writeJson(join(launch, 'launch.json'), { version: 1, settings: { hooks: ['ran', 'other'] }, videos: { ran: 'v1', other: 'v1' }, ads: { ran: { id: '1' }, other: { id: '2' } } });
  out('ran', 'first', 'v1');
  out('other', 'made again since', 'v2');
  studio.keepLaunched();
  assert.equal(readFileSync(join(launch, 'videos', 'ran.mp4'), 'utf8'), 'first');
  assert.equal(existsSync(join(launch, 'videos', 'other.mp4')), false, 'what is on disk is not what people are shown');
  out('ran', 'second', 'v1');
  studio.keepLaunched();
  assert.equal(readFileSync(join(launch, 'videos', 'ran.mp4'), 'utf8'), 'first');

  // A video that ran in a launch before this one is kept too: the last three ads of a business were only there.
  out('before', 'ran in October', 'v0');
  writeJson(join(launch, 'history', 'october.json'), { version: 1, settings: { hooks: ['before', 'other'] }, videos: { before: 'v0', other: 'v2' }, ads: { before: { id: '8' }, other: { id: '9' } } });
  studio.keepLaunched();
  assert.equal(readFileSync(join(launch, 'videos', 'before.mp4'), 'utf8'), 'ran in October');
  assert.equal(existsSync(join(launch, 'videos', 'other.mp4')), false, 'a name the launch on file has is its own: the page would show the old video as its ad');
  for (const name of ['ran', 'other', 'before']) for (const ext of ['mp4', 'json']) rmSync(file('out', `${name}.${ext}`));
  rmSync(launch, { recursive: true, force: true });
});

test('another finish of a filmed scene costs nothing: its draft shows the film, and its video is cut from the same take', needs, async () => {
  const paid = ledger().length;
  change('quiet-phone', (hook) => {
    hook.lines[0].key = 'all day';
    // Cut down to its first line, so there is little to encode here.
    hook.edit = { cuts: [[1.75, 6]] };
    delete hook.end;
  });
  const due = await stateOf();
  assert.deepEqual([videoIn(due, 'quiet-phone').current, due.films['quiet-phone'].filmed, due.estimate.usd, due.estimate.one_pieces['quiet-phone']], [false, true, 0, 0]);
  await studio.produce({ draft: true, only: ['quiet-phone'], connect: refuse });
  const drafted = (await stateOf()).drafts['quiet-phone'];
  assert.deepEqual([drafted.current, drafted.sketch], [true, false], 'the draft is the film itself with its new finish');
  const asked = [];
  const made = await studio.produce({ cap: 0, connect: through({ asked }) });
  assert.deepEqual([made.spent_usd, asked, ledger().length], [0, [], paid]);
  const video = videoIn(await stateOf(), 'quiet-phone');
  assert.deepEqual([video.current, video.shots.some((shot) => shot.kind === 'closing'), 'first_made_at' in video], [true, false, false]);
  assert.ok(video.seconds < 4, `${video.seconds} s`);
  // Cut once more as it is, it is the same video: when it was first made is kept, for the launch it is already in.
  await studio.produce({ cap: 0, connect: through({ asked }) });
  const again = videoIn(await stateOf(), 'quiet-phone');
  assert.equal(again.first_made_at, video.made_at);
  assert.ok(Date.parse(again.made_at) > Date.parse(video.made_at));
});

test('filming a scene again makes it due at its price, and taking that back finds the film already paid for', async () => {
  const at = async () => {
    const state = await stateOf();
    return [state.films['quiet-phone'].filmed, videoIn(state, 'quiet-phone').current, state.estimate.usd];
  };
  assert.deepEqual(await at(), [true, true, 0]);
  studio.patchPlan({ retake: 'take:quiet-phone' });
  assert.deepEqual(await at(), [false, false, 0.96]);
  assert.equal((await stateOf()).films['quiet-phone'].earlier, true, 'the film there was can be kept instead');
  // Of a scene that is another by now there is no film to go back to.
  const place = studio.rawPlan().hooks[0].place;
  change('quiet-phone', (hook) => (hook.place = 'A lighthouse nobody filmed.'));
  assert.ok(!('earlier' in (await stateOf()).films['quiet-phone']));
  change('quiet-phone', (hook) => (hook.place = place));
  studio.patchPlan({ undo: 'take:quiet-phone' });
  assert.deepEqual(await at(), [true, true, 0]);
  assert.throws(() => studio.patchPlan({ retake: 'still' }), /nothing like that/);
  assert.throws(() => studio.patchPlan({ hook: { id: 'quiet-phone', say: 'Other words.' } }), /Ask for that change in the chat/);
});

test('a head cut by the side of the picture is told while the scene can be drawn again, not once it is filmed', () => {
  const camera = [{ at: 0, eye: [0.4, 1.5, 1.6], look: [0.4, 1.4, 0], lens: 40 }];
  const plan = creative.normalizePlan(planOf(scene('at-the-edge', { stage: { ...scene('x').stage, camera } }))).plan;
  const told = () => studio.planChecks(plan).filter((check) => check.id === 'sketch-head-aside').map((check) => check.shot);
  assert.deepEqual(told(), ['at-the-edge']);
  const take = file('assets', `take-${script.takeKey(plan, plan.hooks[0])}.mp4`);
  mkdirSync(file('assets'), { recursive: true });
  writeFileSync(take, 'a film');
  assert.deepEqual(told(), [], 'nobody pays for it twice because of a lock of hair');
  rmSync(take);
  assert.deepEqual(told(), ['at-the-edge']);
});

test('the fingerprint of a video moves with its finish and the brand, never with what nobody sees', () => {
  const hash = () => studio.versionHash(studio.readPlan().plan, 'quiet-phone');
  const first = hash();
  const moved = (how) => {
    const before = readFileSync(planFile, 'utf8');
    change('quiet-phone', how);
    const now = hash();
    writeFileSync(planFile, before);
    return now !== first;
  };
  // The name, the idea, the ad it follows and what the planner would do next.
  assert.equal(moved((hook, raw) => Object.assign(hook, { name: 'Another name', idea: 'Another idea.', follows: 'some-ad' }) && Object.assign(raw, { proposals: ['Film it at night.'], concept: 'Another.' })), false);
  for (const [what, how] of Object.entries({
    captions: (hook) => (hook.lines[0].key = 'quiet'),
    cards: (hook) => (hook.cards.items[0].title = 'You book'),
    closing: (hook) => (hook.end = { title: 'Fewer calls.', url: 'slotly.example' }),
    pace: (hook) => (hook.edit.pause = 0.2),
    colour: (hook, raw) => (raw.look = { field: 'lime' }),
    'the AI line': (hook, raw) => (raw.disclose = true),
    scene: (hook) => (hook.place = 'A beach at noon.'),
  })) assert.equal(moved(how), true, what);

  // From outside the plan: whose ad it is, its colour, and its logo by what is in the file.
  brand.chooseBrandColour('#2563EB');
  const blue = hash();
  assert.notEqual(blue, first);
  const kept = readJson(join(workspaceDir(), 'brand.json'));
  mkdirSync(footageDir(), { recursive: true });
  const logo = join(footageDir(), 'brand-logo.png');
  writeFileSync(logo, 'one');
  writeJson(join(workspaceDir(), 'brand.json'), { ...kept, logo: 'brand-logo.png' });
  const marked = hash();
  assert.notEqual(marked, blue);
  writeFileSync(logo, 'another');
  assert.notEqual(hash(), marked, 'a new logo under the same name');
  rmSync(logo);
  rmSync(join(workspaceDir(), 'brand.json'));
  writeJson(join(workspaceDir(), 'business.json'), { name: 'Slotly Pro', one_liner: 'A booking page for barbers.' });
  assert.notEqual(hash(), first);
  writeJson(join(workspaceDir(), 'business.json'), { name: 'Slotly', one_liner: 'A booking page for barbers.' });
  assert.equal(hash(), first, 'and back to the video on disk');
});

test('what the chat changes in a filmed scene is put back without the owner’s words, and kept with them', () => {
  const before = studio.rawPlan();
  const text = readFileSync(planFile, 'utf8');
  const chat = (options) => {
    writeFileSync(planFile, text);
    change('quiet-phone', (hook, raw) => {
      hook.place = 'A beach at noon.';
      hook.lines[0].say = 'My phone has been dead all day.';
      hook.lines[2].key = 'Slotly';
      hook.stage.set.wall = '#112233';
      hook.take = 4;
      hook.end = { title: 'No calls.', url: 'slotly.example' };
      raw.version = 7;
      delete raw.kind;
      // One that is not filmed yet, and a new one.
      raw.hooks[1].place = 'A garage at noon.';
      raw.hooks.push(scene('new-one'));
    });
    stayed = studio.holdPaid(before, options);
    return studio.rawPlan();
  };
  let stayed = null;
  const held = chat({ owner: true });
  assert.deepEqual(stayed, ['quiet-phone'], 'the chat is told which scene stayed as it was');
  const [film, other, added] = held.hooks;
  const was = before.hooks[0];
  assert.deepEqual([held.kind, held.version], ['acted', 3]);
  assert.deepEqual([film.place, film.lines[0].say, film.stage, film.take], [was.place, was.lines[0].say, was.stage, undefined]);
  // Its captions, cards and closing are the cut's: free, so the change stands.
  assert.deepEqual([film.lines[2].key, film.end.title], ['Slotly', 'No calls.']);
  assert.deepEqual([other.place, added.id], ['A garage at noon.', 'new-one'], 'a scene nobody has paid for is free to change');
  assert.equal(script.takeKey(studio.readPlan().plan, studio.readPlan().plan.hooks[0]), script.takeKey(creative.normalizePlan(before).plan, creative.normalizePlan(before).plan.hooks[0]), 'the film paid for is still its own');
  assert.equal(studio.dueItems().some((item) => item.hook === 'quiet-phone'), false);

  const asked = chat({ owner: true, reshoot: true });
  assert.deepEqual([asked.kind, asked.hooks[0].place, asked.hooks[0].lines[0].say, asked.hooks[0].take], ['acted', 'A beach at noon.', 'My phone has been dead all day.', 4]);
  assert.deepEqual(studio.dueItems().filter((item) => item.hook === 'quiet-phone').map(({ kind, usd }) => ({ kind, usd })), [{ kind: 'take', usd: 0.96 }]);
  assert.deepEqual(stayed, []);

  // Left out of the plan it is still paid for: it goes back, out of the test, whatever the words were. One not filmed is gone.
  for (const reshoot of [false, true]) {
    writeJson(planFile, planOf(scene('new-one', { place: 'A bakery at dawn.' })));
    studio.holdPaid(before, { owner: true, reshoot });
    const { plan } = studio.readPlan();
    assert.deepEqual(plan.hooks.map((hook) => [hook.id, hook.off === true]), [['new-one', false], ['quiet-phone', true]]);
    assert.equal(script.takeKey(plan, plan.hooks[1]), script.takeKey(creative.normalizePlan(before).plan, creative.normalizePlan(before).plan.hooks[0]));
  }
  writeFileSync(planFile, text);
});

test('a film cut off while fal makes it is brought by the next make, paid once, and nothing changes it meanwhile', needs, async () => {
  await filmed();
  const start = ledger().length;
  save(scene('quiet-phone'), scene('on-the-roof', { place: 'A flat roof at sunset.' }));
  const before = studio.rawPlan();
  const { plan } = studio.readPlan();
  const key = script.takeKey(plan, plan.hooks[1]);
  const asked = [];
  const only = ['on-the-roof'];
  const job = { index: 0, endpoint_id: script.FILMING.endpoint, request_id: 'r-roof', status_url: 'https://q.test/s', response_url: 'https://q.test/r' };
  // fal takes the job, and then nothing answers any more.
  const cutOff = through({ asked, run: async (requests, { onAccept }) => (asked.push(requests), onAccept(0, job), Promise.reject(new Error('fetch failed'))) });
  await assert.rejects(studio.produce({ cap: 1.3, only, connect: cutOff }), /The connection to fal was lost while it was filming.*the film is brought, not paid again/);
  const first = read('production.json').started_at;
  assert.deepEqual([asked.length, ledger().length - start], [1, 0]);
  const waiting = await stateOf();
  assert.deepEqual([waiting.films['on-the-roof'], waiting.estimate.adds['on-the-roof'].usd], [{ filmed: false, usd: 0.96, held: true }, 0.96], 'the price stays, for when fal does not have it');
  assert.match(studio.paidText(), /`on-the-roof`: sent to be filmed already.*filming it again/);

  // Meanwhile another scene is finished for nothing, with fal down: the film held there is not its business.
  change('quiet-phone', (hook) => (hook.edit = { cuts: [[1.75, 6]] }));
  const down = through({ asked, resume: () => Promise.reject(new Error('fetch failed')) });
  await studio.produce({ cap: 0, only: ['quiet-phone'], connect: down });
  const finished = await stateOf();
  assert.deepEqual([videoIn(finished, 'quiet-phone').current, finished.films['on-the-roof'].held, asked.length, ledger().length - start], [true, true, 1, 0]);

  // The chat may not change it as if nobody had filmed it.
  change('on-the-roof', (hook) => (hook.place = 'A cellar.'));
  assert.deepEqual([studio.holdPaid(before, { owner: true }), studio.rawPlan().hooks[1].place], [['on-the-roof'], 'A flat roof at sunset.']);

  // The owner asks for another take meanwhile: the first film is brought all the same, as paid when it was asked, and the new one is filmed.
  studio.patchPlan({ retake: 'take:on-the-roof' });
  const looks = [];
  const resume = async (handles, { wait }) => (looks.push([handles.map((one) => one.request_id), wait]), handles.map(() => ({ ok: true, result: { video: { url: `https://files.test/${key}.mp4` } } })));
  await studio.produce({ cap: 1.3, only, connect: through({ asked, resume }) });
  assert.deepEqual([looks, asked.length], [[[['r-roof'], false]], 2], 'one nobody needs now is only looked at');
  assert.deepEqual(ledger().slice(start).map(({ usd, versions, make }) => [usd, versions, make === first]), [[0.96, only, true], [0.96, only, false]]);
  studio.patchPlan({ undo: 'take:on-the-roof' });
  assert.deepEqual([(await stateOf()).films['on-the-roof'], read('assets', 'attempts.json').jobs], [{ filmed: true, usd: 0.96 }, {}]);

  // One fal does not know any more is asked for, and paid, like any other.
  change('on-the-roof', (hook) => (hook.place = 'A harbour in the rain.'));
  await assert.rejects(studio.produce({ cap: 1.3, only, connect: cutOff }), /connection to fal was lost/);
  await studio.produce({ cap: 1.3, only, connect: through({ asked, resume: async (handles) => handles.map(() => ({ ok: false, gone: true, error: 'gone' })) }) });
  assert.deepEqual([asked.length, ledger().length - start], [4, 3]);
});

test('a film that fal may have charged for and nobody has is counted, once, until it is known', needs, async () => {
  await filmed();
  save(scene('quiet-phone'), scene('in-the-fog', { place: 'A pier in the fog.' }));
  const only = ['in-the-fog'];
  const make = (options, more = {}) => studio.produce({ cap: 1.3, only, connect: through(options), ...more });
  const gone = Promise.reject.bind(Promise, new Error('fetch failed'));
  const paid = () => ledger().filter(({ versions }) => versions?.includes('in-the-fog')).length;
  assert.deepEqual([studio.filmsAtFal(), 'maybe' in read('assets', 'attempts.json')], [{ held: 0, maybe: 0 }, false]);

  // Sent, and what fal said to it never came: it may be making it.
  await assert.rejects(make({ run: async (requests, { onSend }) => (onSend(0), gone()) }));
  assert.deepEqual([studio.filmsAtFal(), paid()], [{ held: 0, maybe: 0.96 }, 0]);
  assert.equal(studio.filmsAtFal(undefined, { since: new Date(Date.now() + 1000).toISOString() }).maybe, 0, 'what was before a budget is not of it');

  // Asked again under the same name, fal has it: it is read and on the ledger, so nothing is in doubt.
  const job = (id) => ({ index: 0, endpoint_id: script.FILMING.endpoint, request_id: id, status_url: 'https://q.test/s', response_url: 'https://q.test/r' });
  const there = async (handles) => handles.map((one) => ({ ok: true, result: { video: { url: `https://files.test/${one.request_id}.mp4` } } }));
  await make({ run: async (requests) => requests.map(() => ({ ok: false, seen: true, job: job('r-fog') })), resume: there });
  assert.deepEqual([studio.filmsAtFal(), paid(), 'maybe' in read('assets', 'attempts.json')], [{ held: 0, maybe: 0 }, 1, false]);

  // Stopped when fal had it, it is held. Later fal has it no more, and does not say whether it was made: the next one is paid, and this one is still in doubt.
  change('in-the-fog', (hook) => (hook.place = 'A pier in the rain.'));
  const stop = new AbortController();
  await assert.rejects(make({ run: async (requests, { onAccept }) => (onAccept(0, job('r-rain')), stop.abort(new Error('Stopped.')), gone()) }, { signal: stop.signal }));
  assert.deepEqual([studio.filmsAtFal(), paid()], [{ held: 0.96, maybe: 0 }, 1], 'counted once');
  await make({ resume: async (handles) => handles.map(() => ({ ok: false, gone: true, error: 'gone' })) });
  assert.deepEqual([studio.filmsAtFal(), paid()], [{ held: 0, maybe: 0.96 }, 2]);
});

test('a plan put away keeps a copy when its films are paid for, and the owner’s choices for a presenter wait for one', () => {
  const plans = () => (existsSync(file('plans')) ? readdirSync(file('plans')) : []);
  save(scene('nobody-paid-this', { place: 'A place nobody filmed.' }));
  studio.keepPlan();
  assert.deepEqual(plans(), []);
  save(scene('quiet-phone'));
  studio.keepPlan();
  assert.equal(plans().length, 1);
  assert.deepEqual(readJson(file('plans', plans()[0])), studio.rawPlan());

  // A scene has no presenter: the clip and the voice chosen for one are put aside, and answered while scenes are on file.
  const choices = [{ local_voice: { ref: 'abc123' } }, { presenter: { clip: 'my-clip' } }, { presenter: { model: 'infinitalk' } }, { presenter: { corner: true } }, { own_voice: true }];
  studio.keepChoices(choices);
  assert.deepEqual(studio.ownerChoices(), choices);
  studio.keepChoices([]);
  assert.deepEqual(studio.ownerChoices(), choices, 'a plan with nothing chosen forgets nothing');
  // Whatever else was written there is let go.
  writeJson(file('choices.json'), [{ presenter: { clip: { a: 1 } } }, { own_voice: 'yes' }, null, 'x', { presenter: { photo: 'p'.repeat(900) } }, { presenter: { model: 'veo' }, only: 'x' }]);
  assert.deepEqual(studio.ownerChoices(), [{ presenter: { model: 'veo' } }]);
  rmSync(file('choices.json'));
  assert.deepEqual(studio.ownerChoices(), []);
});

test('two scenes are asked at once, one that fails keeps the other, and a film that did not arrive is not paid again', needs, async () => {
  const start = ledger().length;
  save(scene('quiet-phone'), scene('at-the-beach', { place: 'A beach at noon.' }), scene('in-the-car', { place: 'A parked car at night.' }));
  const { plan } = studio.readPlan();
  const [, beach, car] = plan.hooks.map((hook) => script.takeKey(plan, hook));
  const asked = [];
  const make = (options = {}) => studio.produce({ cap: 2, only: ['at-the-beach', 'in-the-car'], connect: through({ asked, ...options }) });
  await assert.rejects(make({ answer: (request) => (request.key === `openads-${car}` ? { ok: false, error: 'the model refused it.' } : null) }), /fal could not film “The quiet phone”: the model refused it\./);
  assert.deepEqual(asked.map((batch) => batch.map((request) => request.key)), [[`openads-${beach}`, `openads-${car}`]], 'both in one asking');
  assert.deepEqual(ledger().slice(start).map(({ usd, kind, versions }) => ({ usd, kind, versions })), [{ usd: 0.96, kind: 'take', versions: ['at-the-beach'] }]);
  const state = await stateOf();
  assert.deepEqual([state.films['at-the-beach'].filmed, state.films['in-the-car'].filmed], [true, false]);
  assert.deepEqual([state.production.status, state.production.spent_usd], ['failed', 0.96]);

  // The one left is filmed and paid, and its file does not come: it is written down as paid, and looked for again for nothing.
  const video = film;
  film = null;
  await assert.rejects(make(), /The film of “The quiet phone” is made and paid for, and could not be downloaded yet/);
  assert.deepEqual([asked.length, asked[1].map((request) => request.key), ledger().length - start], [2, [`openads-${car}`], 2]);
  const waiting = await stateOf();
  assert.deepEqual([waiting.films['in-the-car'].filmed, waiting.estimate.adds['in-the-car'].usd], [true, 0]);
  await assert.rejects(studio.produce({ cap: 0, only: ['in-the-car'], connect: through({ asked }) }), /paid for and could not be downloaded yet.*it is not paid again/);
  film = video;
  assert.deepEqual([asked.length, ledger().length - start], [2, 2]);
});
