// The owner's own changes to a plan: which versions are made, what they say, who presents them. A change
// never generates anything; it only decides which videos are still the plan's and what is left to pay for.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-edit-test-'));
process.env.OPENADSTUDIO_HOME = dir;
// No video tools on purpose: nothing here cuts a video.
process.env.OPENADSTUDIO_FFMPEG = join(dir, 'no-ffmpeg');
process.env.OPENADSTUDIO_FFPROBE = join(dir, 'no-ffprobe');
delete process.env.FAL_KEY;

const creative = await import('../server/creative.mjs');
const { MAX_OPENINGS, MUSIC_STYLES, buildTimeline, editPlan, estimateCost, normalizePlan, openings, pieceKeys, versionKey } = creative;
const studio = await import('../server/studio.mjs');
const { launchStale } = await import('../server/launch.mjs');
const { readJson, writeJson } = await import('../server/config.mjs');

after(() => rmSync(dir, { recursive: true, force: true }));

/** A plan as the planner writes it; nothing in it needs footage. */
const raw = () => ({
  test: { pattern_id: 'one-request', statement: 'A recording beats a still.', metric: 'Cost per signup' },
  language: 'en',
  voice: { name: 'Will', why: 'Relaxed.' },
  presenter: { look: 'A man in his thirties at a desk by a window.' },
  music: { prompt: 'Soft lo-fi, 90 BPM.' },
  hooks: [
    { id: 'h1', say: 'Your agent drafted it. Now watch it publish.', show: 'Watch it publish' },
    { id: 'h2', say: 'One request. Three networks.', show: 'One request' },
  ],
  hook_visual: { kind: 'presenter' },
  beats: [
    { say: 'Ask for the post in plain English.', show: 'Step 1', visual: { kind: 'image', prompt: 'Hands on a laptop keyboard' } },
    { say: 'Start free at northwind.studio.', show: null, visual: { kind: 'card', title: 'Northwind', line: 'Free plan, no card', url: 'northwind.studio' } },
  ],
  caption: 'One request, three networks.',
  landing_url: 'https://northwind.studio/',
});

const read = (value) => {
  const { plan, problems } = normalizePlan(value, []);
  assert.deepEqual(problems, []);
  return plan;
};
/** The fingerprint of every version: a video is the plan's own while its fingerprint stands. */
const keys = (value) => {
  const plan = read(value);
  return Object.fromEntries(plan.hooks.map((hook) => [hook.id, versionKey(plan, hook.id)]));
};

test('a change to one version leaves the videos of the others made', () => {
  const first = raw();
  const before = keys(first);
  const edited = editPlan(first, { hook: { id: 'h2', say: '  One request,   and it is live. ', show: 'Live' } });
  assert.equal(read(edited).hooks[1].say, 'One request, and it is live.');
  assert.equal(first.hooks[1].say, 'One request. Three networks.', 'the plan handed in is not touched');
  const after = keys(edited);
  assert.equal(after.h1, before.h1);
  assert.notEqual(after.h2, before.h2);
  // The old words written back make its video the plan's own again.
  assert.deepEqual(keys(editPlan(edited, { hook: { id: 'h2', say: 'One request. Three networks.', show: 'One request' } })), before);

  // Leaving a version out changes no video.
  const without = editPlan(first, { hook: { id: 'h2', off: true } });
  assert.deepEqual(keys(without), before);
  assert.deepEqual(openings(read(without)).map((hook) => hook.id), ['h1']);
  assert.equal(read(without).hooks.length, 2, 'it is left out, not lost');

  // A shot after the opening is in every version: all of them are made again.
  const shot = keys(editPlan(first, { beat: { id: 'b2', say: 'Start free today.', card: { title: 'Northwind', line: 'No card needed', url: 'northwind.studio' } } }));
  assert.notEqual(shot.h1, before.h1);
  assert.notEqual(shot.h2, before.h2);
  assert.equal(read(editPlan(first, { beat: { id: 'b2', say: 'Start free today.', card: { line: 'No card needed' } } })).beats[1].visual.line, 'No card needed');
});

test('versions are left out, brought back, added and taken out', () => {
  let plan = editPlan(raw(), { only: 'h2' });
  assert.deepEqual(read(plan).hooks.map((hook) => Boolean(hook.off)), [true, false]);
  assert.throws(() => editPlan(plan, { hook: { id: 'h2', off: true } }), /at least one/);
  plan = editPlan(plan, { all: true });
  assert.deepEqual(read(plan).hooks.map((hook) => Boolean(hook.off)), [false, false]);

  for (let n = 3; n <= MAX_OPENINGS; n += 1) plan = editPlan(plan, { hook: { say: `Opening number ${n}.`, show: null } });
  assert.deepEqual(read(plan).hooks.map((hook) => hook.id), ['h1', 'h2', 'h3', 'h4', 'h5']);
  assert.throws(() => editPlan(plan, { hook: { say: 'One too many.' } }), /at most 5/);
  assert.throws(() => editPlan(plan, { hook: { say: '   ' } }), /Write what the opening says/);

  const before = keys(plan);
  plan = editPlan(plan, { hook: { id: 'h3', remove: true } });
  assert.deepEqual(read(plan).hooks.map((hook) => hook.id), ['h1', 'h2', 'h4', 'h5'], 'taking one out never renames the others');
  assert.equal(keys(plan).h4, before.h4);
  for (const bad of [{ hook: { id: 'h9', remove: true } }, { hook: { remove: true } }, { hook: { id: 'h9', off: true } }, { only: 'h9' }, { beat: { id: 'b9', say: 'x' } }]) {
    assert.throws(() => editPlan(plan, bad), /not in the plan/, JSON.stringify(bad));
  }
  const one = editPlan(editPlan(editPlan(plan, { hook: { id: 'h1', remove: true } }), { hook: { id: 'h2', remove: true } }), { hook: { id: 'h4', remove: true } });
  assert.throws(() => editPlan(one, { hook: { id: 'h5', remove: true } }), /at least one opening/);
});

test('the voice, the music, the presenter and single takes can be changed, and only by what is known', () => {
  const first = raw();
  const before = keys(first);

  const voiced = editPlan(first, { voice: 'Jessica' });
  assert.deepEqual(voiced.voice, { name: 'Jessica', why: 'Relaxed.' });
  assert.notEqual(keys(voiced).h1, before.h1);
  assert.throws(() => editPlan(first, { voice: 'Nobody' }), /voice/);

  const quiet = editPlan(first, { music: { on: false } });
  assert.equal(read(quiet).music, null);
  assert.deepEqual(keys(editPlan(quiet, { music: { on: true } })), before);
  const other = editPlan(quiet, { music: { prompt: MUSIC_STYLES[1].prompt } });
  assert.equal(read(other).music.prompt, MUSIC_STYLES[1].prompt, 'choosing a bed switches the music on');
  assert.equal(other.music.planned, 'Soft lo-fi, 90 BPM.', 'the bed the plan came with stays on offer');
  assert.throws(() => editPlan(first, { music: { prompt: '' } }), /Describe the music/);

  const own = `own${'a1'.repeat(8)}`;
  const mine = editPlan(first, { presenter: { photo: own } });
  assert.equal(read(mine).presenter.photo, own);
  assert.deepEqual(keys(editPlan(mine, { presenter: { photo: null } })), before);
  assert.equal(read(editPlan(mine, { presenter: { look: 'A woman at a kitchen table.' } })).presenter.photo, undefined, 'describing someone goes back to a generated presenter');
  for (const bad of ['../secrets', 'own123', 7, '']) assert.throws(() => editPlan(first, { presenter: { photo: bad } }), /cannot be used/, String(bad));
  assert.throws(() => editPlan(first, { presenter: { look: ' ' } }), /Describe the presenter/);

  // One piece asked for again: only the videos it is in are made again, and asking can be taken back.
  const again = editPlan(first, { retake: 'clip:h1' });
  assert.deepEqual(again.takes, { 'clip:h1': 1 });
  assert.notEqual(keys(again).h1, before.h1);
  assert.equal(keys(again).h2, before.h2);
  assert.deepEqual(keys(editPlan(again, { undo: 'clip:h1' })), before);
  const shared = keys(editPlan(first, { retake: 'voice:b1' }));
  assert.ok(shared.h1 !== before.h1 && shared.h2 !== before.h2);
  assert.ok(Object.values(keys(editPlan(first, { retake: 'still' }))).every((key, index) => key !== Object.values(before)[index]));
  for (const bad of ['clip:h9', 'voice:', 'photo', 'still:h1', 7, null]) assert.throws(() => editPlan(first, { retake: bad }), /not in the plan/, String(bad));
});

test('an edit that changes no word of an opening pays for nothing again', () => {
  // A planner line with a double space: the voice is asked for those exact characters.
  const value = raw();
  value.hooks[0].say = 'Your agent drafted it.  Now watch it publish.';
  const plan = read(value);
  const paid = pieceKeys(plan, { has: () => false });
  const unchanged = (patch, why) => {
    const edited = read(editPlan(value, patch));
    const again = pieceKeys(edited, { has: () => false });
    assert.equal(again.voiceKeys.h1, paid.voiceKeys.h1, why);
    assert.equal(again.lipsyncKeys.h1, paid.lipsyncKeys.h1, why);
    // With every piece already made, the bill for the version is nothing.
    const have = new Set([...paid.jobs.map((job) => job.key), ...Object.values(paid.lipsyncKeys)]);
    assert.equal(estimateCost(edited, { have, lipsyncKeys: again.lipsyncKeys, only: ['h1'] }).usd, 0, why);
    return edited;
  };
  // The panel sends the words back as it shows them, with the spaces run together, and a key word or a new title.
  assert.equal(unchanged({ hook: { id: 'h1', say: 'Your agent drafted it. Now watch it publish.', show: 'Watch it publish', key: 'agent' } }, 'the same words with a key').hooks[0].key, 'agent');
  unchanged({ hook: { id: 'h1', say: 'Your agent drafted it.\nNow watch it publish. ', show: 'Watch it go' } }, 'the same words on another line');
  // Or no words at all: the stored ones stay.
  assert.equal(unchanged({ hook: { id: 'h1', key: 'agent' } }, 'no words sent').hooks[0].say, value.hooks[0].say);
  // A word changed is a new take.
  assert.notEqual(pieceKeys(read(editPlan(value, { hook: { id: 'h1', say: 'Your agent drafted it. Now see it publish.' } })), { has: () => false }).voiceKeys.h1, paid.voiceKeys.h1);
  // Whether a clip is on disk decides which model's clip is kept: the call has to say it.
  assert.throws(() => pieceKeys(plan), /has\(key\)/);
  assert.throws(() => pieceKeys(plan, { only: ['h1'] }), /has\(key\)/);
});

test('the title of an opening said to the camera is not on screen, so changing it makes nothing again', () => {
  const footage = [{ name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true }];
  const value = raw();
  value.beats[0] = { say: 'Ask for the post in plain English.', show: 'Step 1', visual: { kind: 'footage', file: 'demo.mp4', from: 4, to: 14 } };
  const fingerprint = (patch) => versionKey(normalizePlan(editPlan(value, patch, footage), footage).plan, 'h1');
  const before = versionKey(normalizePlan(value, footage).plan, 'h1');
  assert.equal(fingerprint({ hook: { id: 'h1', show: 'Another title' } }), before);
  // Over the result, or over a recording, the title is drawn: a new one makes the version again.
  const lead = { ...value, hooks: value.hooks.map((hook) => ({ ...hook, lead: 'b1' })) };
  const ledKey = (patch) => versionKey(normalizePlan(editPlan(lead, patch, footage), footage).plan, 'h1');
  assert.notEqual(ledKey({ hook: { id: 'h1', show: 'Another title' } }), ledKey({}));
  const over = { ...value, hooks: [{ ...value.hooks[0], over: 'b1' }, value.hooks[1]] };
  const overKey = (patch) => versionKey(normalizePlan(editPlan(over, patch, footage), footage).plan, 'h1');
  assert.notEqual(overKey({ hook: { id: 'h1', show: 'Another title' } }), overKey({}));
});

test('the bill says which version each piece is for', () => {
  const plan = read(raw());
  const all = estimateCost(plan);
  assert.deepEqual(all.items.filter((item) => item.hook === 'h1').map((item) => item.kind), ['voice', 'presenter']);
  assert.ok(all.items.some((item) => item.hook === null && item.kind === 'still'), 'the presenter is shared by every version');
  const one = estimateCost(plan, { only: ['h2'] });
  assert.equal(one.items.some((item) => item.hook === 'h1'), false);
  assert.ok(one.usd < all.usd);
  // A version left out is not on the bill either.
  assert.equal(estimateCost(read(editPlan(raw(), { only: 'h2' }))).usd, one.usd);
});

test('the page prices each version and takes the owner\'s changes', async () => {
  const file = join(studio.creativeDir(), 'plan.json');
  assert.throws(() => studio.patchPlan({ voice: 'Liam' }), /no plan/i);
  writeJson(file, raw());

  let state = await studio.creativeState();
  assert.deepEqual(Object.keys(state.estimate.by_version), ['h1', 'h2']);
  assert.ok(state.estimate.by_version.h1 > 0 && state.estimate.by_version.h1 < state.estimate.usd);
  // What keeping the person in a window would add: a clip for the one line said over a picture, not for every second.
  const plan = normalizePlan(raw(), []).plan;
  const windowed = { ...plan, presenter: { ...plan.presenter, corner: true }, chosen: { corner: true } };
  const clips = estimateCost(windowed).items.filter((item) => item.kind === 'presenter' && item.hook === null);
  assert.equal(clips.length, 1);
  assert.equal(state.estimate.corner_usd, Math.round(clips[0].usd * 1000) / 1000);
  assert.ok(state.voices.some((voice) => voice.name === 'Will' && voice.about));
  assert.deepEqual(state.music_styles[0], { id: 'planned', name: 'As planned', prompt: 'Soft lo-fi, 90 BPM.' });
  assert.deepEqual(state.pieces, { clip: null, still: null, music: null, voice: null });
  const whole = state.estimate.usd;

  studio.patchPlan({ only: 'h2' });
  state = await studio.creativeState();
  assert.deepEqual(state.plan.hooks.map((hook) => Boolean(hook.off)), [true, false]);
  assert.ok(state.estimate.usd < whole);
  assert.ok(state.estimate.by_version.h1 > 0, 'a version left out still says what it would add');

  // The plan's own bed stays first on the list after another is chosen.
  studio.patchPlan({ music: { prompt: MUSIC_STYLES[1].prompt } });
  state = await studio.creativeState();
  assert.equal(state.music_styles[0].prompt, 'Soft lo-fi, 90 BPM.');
  assert.equal(state.plan.music.prompt, MUSIC_STYLES[1].prompt);

  // A change that would leave the plan unmakeable is refused and nothing is written.
  const before = readJson(file);
  assert.throws(() => studio.patchPlan({ presenter: { photo: `own${'0'.repeat(16)}` } }), /photo/i);
  assert.throws(() => studio.patchPlan({ voice: 'Nobody' }), /voice/);
  assert.deepEqual(readJson(file), before);

  // Pieces are served by a fixed name or a key, never by a path.
  for (const name of ['still', 'music', `voice-${'0'.repeat(20)}`, '../plan', 'voice-../../plan', 'h1']) assert.equal(studio.pieceFile(name), null, name);
});

test('a launch is history only when one of its own videos was made again', () => {
  const videos = [
    { hook: 'h1', version_hash: 'a', plan_hash: 'p' },
    { hook: 'h2', version_hash: 'b', plan_hash: 'p' },
  ];
  const launch = { plan_hash: 'p0', settings: { hooks: ['h1'] }, videos: { h1: 'a' } };
  assert.equal(launchStale(launch, videos), false, 'another version changed or added later does not touch it');
  assert.equal(launchStale(launch, [{ ...videos[0], version_hash: 'a2' }, videos[1]]), true);
  assert.equal(launchStale(launch, [videos[1]]), true, 'none of what it published is on the page any more');
  assert.equal(launchStale(launch, []), false);
  assert.equal(launchStale(null, videos), false);
  // A launch from before versions had a fingerprint of their own is tied to the whole plan.
  assert.equal(launchStale({ plan_hash: 'p', settings: { hooks: ['h1'] } }, videos), false);
  assert.equal(launchStale({ plan_hash: 'old', settings: { hooks: ['h1'] } }, videos), true);
});

test('an opening can be said over the recording, with nobody on camera', () => {
  const footage = [{ name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true }];
  const filmed = () => {
    const plan = raw();
    plan.beats[0] = { say: 'Ask for the post in plain English.', show: 'Step 1', visual: { kind: 'footage', file: 'demo.mp4', from: 4, to: 14 } };
    return plan;
  };
  const look = (value) => normalizePlan(value, footage).plan;
  const before = look(filmed());
  const key = (plan, id) => versionKey(plan, id);

  // The same words as one more version, over the recording of shot 1.
  const twin = editPlan(filmed(), { hook: { say: before.hooks[0].say, show: before.hooks[0].show, over: 'b1' } }, footage);
  const plan = look(twin);
  assert.deepEqual(plan.hooks.map((hook) => [hook.id, hook.over ?? null]), [['h1', null], ['h2', null], ['h3', 'b1']]);
  assert.equal(plan.hooks[2].visual.kind, 'footage');
  assert.equal(plan.hooks[2].visual.to, 14, 'the end of the shot, where what it shows has arrived');
  assert.ok(plan.hooks[2].visual.from > 4 && plan.hooks[2].visual.from < 13, 'and only as much of it as the line needs');
  assert.equal(key(plan, 'h1'), key(before, 'h1'), 'the versions already made stay made');

  // It needs no clip of the presenter, and its words are the take the first version already has.
  const bill = estimateCost(plan);
  assert.deepEqual(bill.items.filter((item) => item.hook === 'h3').map((item) => item.kind), ['voice']);
  const takes = Object.fromEntries([...plan.hooks, ...plan.beats].map((line) => [line.id, { seconds: 2, words: [] }]));
  assert.equal(buildTimeline(plan, 'h3', takes).segments[0].kind, 'footage');
  assert.equal(buildTimeline(plan, 'h1', takes).segments[0].kind, 'presenter');

  // Another face changes the versions with a presenter and not this one.
  const faced = look(editPlan(twin, { retake: 'still' }, footage));
  assert.notEqual(key(faced, 'h1'), key(plan, 'h1'));
  assert.equal(key(faced, 'h3'), key(plan, 'h3'));

  // It goes back to the presenter, and only a shot with a recording can be named.
  const back = look(editPlan(twin, { hook: { id: 'h3', say: before.hooks[0].say, show: before.hooks[0].show, over: null } }, footage));
  assert.equal(back.hooks[2].visual, undefined);
  for (const bad of ['b2', 'b9', 'h1', 7]) assert.throws(() => editPlan(filmed(), { hook: { id: 'h1', say: 'Watch.', over: bad } }, footage), /no recording/, String(bad));
  // A shot that no longer has a recording leaves the opening as the plan has it.
  assert.equal(normalizePlan(twin, []).plan.hooks[2].over, undefined);
});

const CLIP = 'clip0123456789abcdef';
const PHOTO = 'own0123456789abcdef';

test('the presenter can be a clip of the owner, filmed by a model of their choice', () => {
  const first = raw();
  const before = keys(first);

  const mine = editPlan(first, { presenter: { clip: CLIP } });
  assert.deepEqual(read(mine).presenter, { look: first.presenter.look, clip: CLIP });
  assert.equal(creative.presenterModel(read(mine)).id, 'sync-2', 'the usual model for a clip');
  assert.notEqual(keys(mine).h1, before.h1, 'another presenter is another video');
  // A clip needs no photograph made, and its lines are priced by the model that moves its lips.
  assert.deepEqual(estimateCost(read(mine)).items.filter((item) => item.kind === 'still'), []);

  const pro = editPlan(mine, { presenter: { model: 'sync-2-pro' } });
  assert.equal(read(pro).presenter.model, 'sync-2-pro');
  assert.notEqual(keys(pro).h1, keys(mine).h1);
  assert.ok(estimateCost(read(pro)).usd > estimateCost(read(mine)).usd);
  // The usual model is not written into the plan, so choosing it back is the plan as it was.
  assert.equal(keys(editPlan(pro, { presenter: { model: 'sync-2' } })).h1, keys(mine).h1);
  // A model films from a photo or from a clip, never both.
  assert.throws(() => editPlan(mine, { presenter: { model: 'heygen-turbo' } }), /cannot film/);
  assert.throws(() => editPlan(first, { presenter: { model: 'kling' } }), /cannot film/);
  assert.throws(() => editPlan(first, { presenter: { clip: '../../etc' } }), /cannot be used/);

  // Kling bills in blocks of five seconds.
  const kling = creative.PRESENTER_MODELS.find((model) => model.id === 'kling');
  assert.equal(creative.clipCost(kling, 5.3).toFixed(3), '0.140');
  assert.equal(creative.clipCost(kling, 4.9).toFixed(3), '0.070');

  // A photo takes the place of the clip, and the generated presenter takes the place of both.
  const photo = editPlan(pro, { presenter: { photo: PHOTO } });
  assert.deepEqual(read(photo).presenter, { look: first.presenter.look, photo: PHOTO }, 'a model for clips does not film a photo');
  assert.deepEqual(keys(editPlan(photo, { presenter: { generated: true } })), before);
  assert.deepEqual(keys(editPlan(mine, { presenter: { generated: true } })), before);
});

test('the owner can have the lines said in their own voice, from their clip', () => {
  const first = raw();
  assert.throws(() => editPlan(first, { own_voice: true }), /clip of you first/);
  const mine = editPlan(first, { presenter: { clip: CLIP } });
  const voiced = editPlan(mine, { own_voice: true });
  assert.equal(read(voiced).voice.own, true);
  assert.notEqual(keys(voiced).h1, keys(mine).h1);
  // Every line is converted once: h1, h2 and the two shots.
  assert.equal(estimateCost(read(voiced)).items.filter((item) => item.kind === 'ownvoice').length, 4);
  assert.ok(estimateCost(read(voiced)).lines.some((line) => line.label === 'Your voice'));
  // Another voice from the list is not the owner's any more, and without the clip there is no voice of theirs.
  assert.equal(keys(editPlan(voiced, { own_voice: false })).h1, keys(mine).h1);
  assert.equal(read(editPlan(voiced, { presenter: { generated: true } })).voice.own, undefined);
});

test('the presenter can stay in a corner and say the closing line', () => {
  const first = raw();
  const before = keys(first);
  const plan = read(first);
  const takes = Object.fromEntries([...plan.hooks, ...plan.beats].map((line) => [line.id, { seconds: 2, words: [{ text: 'Go.', start: 0.1, end: 0.5 }] }]));
  const faces = (value, hook = 'h1') => buildTimeline(read(value), hook, takes).segments.map((segment) => segment.face);
  assert.deepEqual(faces(first), ['full', null, null]);
  assert.deepEqual(estimateCost(plan).items.filter((item) => item.kind === 'presenter').map((item) => item.hook), ['h1', 'h2']);

  const corner = editPlan(first, { presenter: { corner: true } });
  assert.deepEqual(faces(corner), ['full', 'corner', null]);
  const close = editPlan(corner, { presenter: { close: true } });
  assert.deepEqual(faces(close), ['full', 'corner', 'full']);
  assert.notEqual(keys(corner).h1, before.h1);
  assert.notEqual(keys(close).h1, keys(corner).h1);
  // The shots after the opening are filmed once and shared by every version.
  assert.deepEqual(estimateCost(read(close)).items.filter((item) => item.kind === 'presenter').map((item) => item.hook), ['h1', 'h2', null, null]);
  // Said to the camera, the closing shows the name, the words as they are said and the address under them, and not
  // the card's own line. The opening and the shot are said word by word too.
  const ass = creative.buildAss(buildTimeline(read(close), 'h1', takes));
  assert.match(ass, /,CardUrl,.*northwind\.studio/);
  assert.doesNotMatch(ass, /Free plan/);
  assert.equal(ass.split('\n').filter((line) => /,Caption,.*Go\./.test(line)).length, 3, 'the opening, the shot and the closing are captioned');
  assert.match(ass, /,CardTitle,.*Northwind/);
  const card = creative.buildAss(buildTimeline(read(first), 'h1', takes));
  assert.match(card, /,CardTitle,.*Northwind/);
  assert.match(card, /,Caption,.*Free/, 'a card shows its own line');
  // Taking both back is the plan as it was.
  assert.deepEqual(keys(editPlan(close, { presenter: { corner: false, close: false } })), before);
});

test('a version with no presenter keeps none anywhere', () => {
  const footage = [{ name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true }];
  const filmed = raw();
  filmed.beats[0] = { say: 'Ask for the post in plain English.', show: 'Step 1', visual: { kind: 'footage', file: 'demo.mp4', from: 4, to: 14 } };
  filmed.presenter = { ...filmed.presenter, corner: true, close: true };
  filmed.chosen = { corner: true };
  const twin = editPlan(filmed, { hook: { say: 'Watch it publish.', show: 'Watch', over: 'b1' } }, footage);
  const plan = normalizePlan(twin, footage).plan;
  const takes = Object.fromEntries([...plan.hooks, ...plan.beats].map((line) => [line.id, { seconds: 2, words: [] }]));
  assert.deepEqual(buildTimeline(plan, 'h1', takes).segments.map((segment) => segment.face), ['full', 'corner', 'full']);
  assert.deepEqual(buildTimeline(plan, 'h3', takes).segments.map((segment) => segment.face), [null, null, null]);
  // Made by itself it needs no clip at all; beside the others it shares nothing of theirs.
  assert.deepEqual(estimateCost(plan, { only: ['h3'] }).items.filter((item) => item.kind === 'presenter'), []);
  assert.equal(estimateCost(plan, { only: ['h1', 'h3'] }).items.filter((item) => item.kind === 'presenter').length, 3);
  // Another model films the versions with a presenter and not this one.
  const other = normalizePlan(editPlan(twin, { presenter: { model: 'h3-max' } }, footage), footage).plan;
  assert.notEqual(versionKey(other, 'h1'), versionKey(plan, 'h1'));
  assert.equal(versionKey(other, 'h3'), versionKey(plan, 'h3'));
});

test('a shot of proof is a review from outside, on a card', () => {
  const first = raw();
  first.beats.splice(1, 0, { role: 'proof', say: 'Engineers call it plug and play.', show: null, visual: { kind: 'proof', quote: 'The API is super easy to set up and use, plug and play.', by: 'Rita Soler, Sr. Software Engineer' } });
  const plan = read(first);
  assert.deepEqual(plan.beats[1].visual, { kind: 'proof', quote: 'The API is super easy to set up and use, plug and play.', by: 'Rita Soler, Sr. Software Engineer' });
  assert.equal(plan.beats[1].role, 'proof');
  const takes = Object.fromEntries([...plan.hooks, ...plan.beats].map((line) => [line.id, { seconds: 1, words: [{ text: 'Yes.', start: 0.1, end: 0.4 }] }]));
  const timeline = buildTimeline(plan, 'h1', takes);
  assert.ok(timeline.segments[2].seconds >= 2.5, 'long enough to be read');
  const ass = creative.buildAss(timeline);
  // The quote mark, the quote word by word (read, not said: its own style), who said it and, after the first comma, where.
  assert.match(ass, /,Quote,.*“/);
  assert.match(ass, /,Quote,.*plug/);
  assert.match(ass, /,Credit,.*Rita Soler/);
  assert.match(ass, /,Credit,.*Engineer/);
  // A quote is checked against their ads like any other line of ours, and a shot of proof with no quote is no shot.
  const bare = raw();
  bare.beats[0] = { say: 'People like it.', visual: { kind: 'proof' } };
  assert.match(normalizePlan(bare, []).problems.join(' '), /proof with no quote/);
});

test('the plan is read for what makes an ad sell', () => {
  const ids = (value) => creative.reviewPlan(read(value)).map((item) => item.id);
  // A plan written before shots had roles can only be planned again; what the page can mend, it offers. Its face is
  // on screen for its opening only, just over the 35 % that needs it (its pause after "drafted it." is timed since
  // stage I6): no corner is offered. With a short opening the face is a fifth of the ad, and the corner is offered too.
  assert.deepEqual(ids(raw()), ['unchecked', 'close']);
  const brief = raw();
  brief.hooks[0].say = 'Watch it publish now.';
  assert.deepEqual(ids(brief), ['unchecked', 'face', 'close']);
  const mend = creative.reviewPlan(read(raw())).find((item) => item.id === 'close');
  assert.deepEqual(ids(editPlan(raw(), mend.patch)), ['unchecked']);

  const weak = raw();
  weak.hooks[0].say = 'Your agent drafted the whole post and now you can watch it publish everywhere.';
  weak.beats = [
    { role: 'setup', say: 'Add the connector with one name and one address.', visual: { kind: 'image', prompt: 'A laptop' } },
    { role: 'setup', say: 'Approve the tool the first time it asks you.', visual: { kind: 'image', prompt: 'A laptop' } },
    { role: 'how', say: 'Ask for the post in plain English, the way you would ask a person.', visual: { kind: 'image', prompt: 'A laptop' } },
    { role: 'result', say: 'It is live on three networks.', visual: { kind: 'image', prompt: 'A phone' } },
    { role: 'offer', say: 'Start free at northwind.studio.', visual: { kind: 'card', title: 'Northwind', line: 'Free plan', url: 'northwind.studio' } },
  ];
  assert.deepEqual(ids(weak), ['late-result', 'setup', 'no-proof', 'long-opening', 'face', 'close']);
  const late = creative.reviewPlan(read(weak)).find((item) => item.id === 'late-result');
  assert.match(late.text, /shows at second \d+\./);
  assert.ok(late.wish, 'something for the planner to follow');

  const strong = raw();
  strong.presenter = { ...strong.presenter, corner: true, close: true };
  strong.beats = [
    { role: 'result', say: 'It is live on three networks.', visual: { kind: 'image', prompt: 'A phone' } },
    { role: 'how', say: 'Ask for the post in plain English.', visual: { kind: 'image', prompt: 'A laptop' } },
    { role: 'proof', say: 'Engineers call it plug and play.', visual: { kind: 'proof', quote: 'Plug and play.', by: 'Rita Soler' } },
    { role: 'offer', say: 'Start free at northwind.studio.', visual: { kind: 'card', title: 'Northwind', line: 'Free plan', url: 'northwind.studio' } },
  ];
  assert.deepEqual(ids(strong), []);
});

test('a new plan keeps the presenter the owner chose', async () => {
  const file = join(studio.creativeDir(), 'plan.json');
  const assets = join(studio.creativeDir(), 'assets');
  mkdirSync(assets, { recursive: true });
  // The clip and its voice sample are on the computer, as an upload leaves them.
  for (const ext of ['mp4', 'jpg', 'wav']) writeFileSync(join(assets, `base-${CLIP}.${ext}`), 'x');
  let mine = editPlan(raw(), { presenter: { clip: CLIP } });
  for (const change of [{ presenter: { model: 'kling' } }, { presenter: { corner: true } }, { own_voice: true }]) mine = editPlan(mine, change);
  writeJson(file, mine);
  const choices = studio.ownerChoices();
  assert.deepEqual(choices, [{ presenter: { clip: CLIP } }, { presenter: { model: 'kling' } }, { presenter: { corner: true } }, { own_voice: true }]);

  // The brain writes a plan of its own, with a described presenter and nothing of the owner's.
  writeJson(file, raw());
  studio.keepChoices(choices);
  const plan = studio.readPlan().plan;
  assert.deepEqual(plan.presenter, { look: raw().presenter.look, clip: CLIP, model: 'kling', corner: true });
  assert.equal(plan.voice.own, true);
  assert.deepEqual(studio.readPlan().problems, []);
  const state = await studio.creativeState();
  assert.equal(state.presenter_model, 'kling');
  assert.deepEqual(state.pieces.clip.voice, true);
  assert.ok(state.presenter_models.some((model) => model.id === 'sync-2' && model.from === 'clip'));

  // A plan with no presenter at all is left as the brain wrote it.
  const bare = raw();
  delete bare.presenter;
  bare.hook_visual = { kind: 'image', prompt: 'A laptop on a desk' };
  writeJson(file, bare);
  studio.keepChoices(choices);
  assert.equal(studio.readPlan().plan.presenter, null);
  writeJson(file, raw());
  assert.deepEqual(studio.ownerChoices(), []);
});

test('an opening can start on the result and cut to the presenter', () => {
  const footage = [{ name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true }];
  const filmed = raw();
  filmed.beats[0] = { role: 'result', say: 'It is live on three networks.', show: null, visual: { kind: 'footage', file: 'demo.mp4', from: 4, to: 14 } };
  const before = normalizePlan(filmed, footage).plan;
  assert.deepEqual(creative.reviewPlan(before).map((item) => item.id), ['no-proof', 'face-first', 'close']);
  const mend = creative.reviewPlan(before).find((item) => item.id === 'face-first');
  assert.deepEqual(mend.patch, { lead: 'b1' });

  const led = editPlan(filmed, mend.patch, footage);
  const plan = normalizePlan(led, footage).plan;
  // The last two seconds of that shot's recording, on every opening the presenter says.
  assert.deepEqual(plan.hooks.map((hook) => hook.lead_visual), [
    { kind: 'footage', file: 'demo.mp4', from: 12, to: 14, focus: null },
    { kind: 'footage', file: 'demo.mp4', from: 12, to: 14, focus: null },
  ]);
  assert.ok(!creative.reviewPlan(plan).some((item) => item.id === 'face-first'));
  assert.notEqual(versionKey(plan, 'h1'), versionKey(before, 'h1'));
  // The presenter still says the whole line: the same clips are paid for, and nothing more.
  assert.equal(estimateCost(plan).usd, estimateCost(before).usd);

  const takes = Object.fromEntries([...plan.hooks, ...plan.beats].map((line) => [line.id, { seconds: 4, words: [{ text: 'Go.', start: 0.1, end: 3.9 }] }]));
  const timeline = buildTimeline(plan, 'h1', takes);
  assert.deepEqual(timeline.segments[0].lead, { visual: plan.hooks[0].lead_visual, frames: 48 });
  assert.equal(timeline.segments[0].face, 'full');
  assert.equal(timeline.segments[1].lead, undefined);
  // The opening's own words stand over the recording until the cut; then the line is said over the presenter. The cut
  // is frame 48 (2 s): an event ends and the next starts half a frame before it, on the boundary between two frames.
  const events = creative.buildAss(timeline).split('\n');
  const over = events.filter((line) => /,Caption,.*(Watch|publish)/.test(line));
  assert.ok(over.length >= 2 && over.every((line) => /0:00:00\.00,0:00:01\.98/.test(line)));
  assert.ok(events.some((line) => /0:00:01\.98,.*,Caption,.*Go\./.test(line)));
  // A short line gives the recording half of it at most.
  const quick = buildTimeline(plan, 'h1', { ...takes, h1: { seconds: 1, words: [{ text: 'Go.', start: 0.1, end: 0.9 }] } });
  assert.ok(quick.segments[0].lead.frames <= quick.segments[0].frames / 2);

  // One opening can go back to the presenter alone, or be said with nobody on camera; never both pictures.
  const one = editPlan(led, { hook: { id: 'h2', say: plan.hooks[1].say, show: plan.hooks[1].show, lead: null } }, footage);
  assert.deepEqual(normalizePlan(one, footage).plan.hooks.map((hook) => hook.lead ?? null), ['b1', null]);
  const bare = editPlan(led, { hook: { id: 'h2', say: plan.hooks[1].say, show: plan.hooks[1].show, over: 'b1' } }, footage);
  const twin = normalizePlan(bare, footage).plan.hooks[1];
  assert.equal(twin.over, 'b1');
  assert.equal(twin.lead, undefined);
  assert.deepEqual(normalizePlan(editPlan(bare, { lead: null }, footage), footage).plan.hooks.map((hook) => [hook.lead ?? null, hook.over ?? null]), [[null, null], [null, 'b1']]);
  assert.throws(() => editPlan(filmed, { lead: 'b2' }, footage), /no recording/);
});

test('a second opinion is kept only for the videos it was given', async () => {
  const judge = await import('../server/judge.mjs');
  const { versionKey } = creative;
  const file = join(studio.creativeDir(), 'plan.json');
  writeJson(file, raw());
  const plan = studio.readPlan().plan;
  const out = join(studio.creativeDir(), 'out');
  mkdirSync(out, { recursive: true });
  for (const hook of ['h1', 'h2']) {
    writeFileSync(join(out, `${hook}.mp4`), 'x');
    writeJson(join(out, `${hook}.json`), { hook, seconds: 20, version_hash: versionKey(plan, hook), shots: [] });
  }
  assert.equal(judge.judgeState().waiting, 2, 'nothing judged yet');

  // What the brain writes is coerced: marks from 1 to 10, only the marks something backs besides the overall one every
  // version gets (an entry without it is dropped), pairs and the order only of versions judged.
  const scores = { stops_the_scroll: 14, promise_by_second_8: 7, result_shown: 0, proof: 2, call_to_action: 8, presenter: 8, lip_sync: 6, legibility: 5, overall: 5 };
  const long = `Open on the number, not the name. ${'Say what it found. '.repeat(40)}`.trim();
  const written = {
    generated_at: '2026-12-08T12:00:00Z',
    versions: [
      { hook: 'h1', scores, keeps_watching: false, understands: 'A tool.', gives_it_away: null, weakest: { at: 4.04, what: 'A still screen.' }, problems: ['At second 1 the text is small.', '', 7], fix: 'Open on the number.' },
      { hook: 'h2', scores: { proof: 3, overall: 4 } },
      { hook: 'h3', scores: { proof: 3 } },
      { hook: 'h9', scores },
    ],
    pairs: [{ a: 'h1', b: 'h2', keeps: 'h1', why: 'The number shows.' }, { a: 'h1', b: 'h3', keeps: 'h1' }, { a: 'h2', b: 'h2', keeps: 'h2' }],
    ranking: ['h1', 'h3', 'h2', 'h9'],
    read: { checks: ['h1', 'h2', 'h7'], watch: ['h1'] },
    best: 'h1',
    for_the_planner: [long, 'Two', 'Three', 'Four'],
    to_record: ['The request typed in the chat, then the post on the calendar.', '', 'A second one.', 'A third, dropped.'],
  };
  const read = judge.normalizeJudge(written);
  assert.deepEqual(read.to_record, ['The request typed in the chat, then the post on the calendar.', 'A second one.'], 'what must be recorded, at most two');
  assert.deepEqual(judge.normalizeJudge({ ...written, to_record: undefined }).to_record, [], 'an opinion written before it could ask asks for none');
  assert.deepEqual(read.versions.map((version) => version.hook), ['h1', 'h2', 'h9']);
  assert.equal(read.versions[0].scores.stops_the_scroll, 10);
  assert.equal(read.versions[0].scores.result_shown, 1);
  assert.deepEqual(read.versions[1].scores, { proof: 3, overall: 4 }, 'no mark is made up where none was given');
  assert.deepEqual(read.versions[0].weakest, { at: 4, what: 'A still screen.' });
  assert.deepEqual(read.versions[0].problems, ['At second 1 the text is small.']);
  assert.deepEqual(read.pairs.map((pair) => pair.keeps + pair.b), ['h1h2']);
  assert.deepEqual(read.ranking, ['h1', 'h2', 'h9']);
  assert.deepEqual(read.read, { checks: ['h1', 'h2'], watch: ['h1'] });
  assert.equal(read.for_the_planner.length, 4);
  assert.equal(read.for_the_planner[0], long, 'a note for the planner is not cut');
  assert.equal(judge.normalizeJudge({ versions: [] }), null);

  // Checked against what it was shown: each opinion takes the fingerprint of that video, whatever the brain wrote.
  // It says it read a check it was never given: what it used is cut down to what it had.
  writeJson(join(studio.creativeDir(), 'judge', 'index.json'), { given: { checks: ['h1'], watch: [] }, versions: [{ hook: 'h1', version_hash: versionKey(plan, 'h1') }] });
  writeJson(join(studio.creativeDir(), 'judge.json'), { ...written, versions: written.versions.map((version) => ({ ...version, version_hash: 'made-up' })) });
  judge.checkJudge();
  const kept = JSON.parse(readFileSync(join(studio.creativeDir(), 'judge.json'), 'utf8'));
  assert.deepEqual(kept.read, { checks: ['h1'], watch: [] });
  assert.deepEqual(kept.given, { checks: ['h1'], watch: [] });
  let state = judge.judgeState();
  assert.deepEqual(state.versions.map((version) => version.hook), ['h1'], 'a video it was not shown has no opinion');
  assert.equal(state.best, 'h1');
  assert.equal(state.last, null, 'while the opinion shown is of the videos on file, there is no earlier one to tell');
  assert.equal(state.to_record.length, 2, 'the page is told what to record');
  assert.ok(state.at > 0, 'and when the opinion was written, so a recording added since is known to answer it');
  assert.deepEqual(state.pairs, [], 'a pair is shown only while both videos are the ones judged');
  assert.deepEqual(state.ranking, ['h1']);
  assert.equal(state.waiting, 1);
  assert.equal(state.scores.at(-1).key, 'overall');
  // The planner gets the notes whole; the reviser only while the videos they are about are the ones on file.
  assert.equal(judge.judgeNotes().for_the_planner[0], long);
  assert.deepEqual(judge.judgeNotes('default', { current: true }).versions.map((version) => version.hook), ['h1']);

  // The opening changes: that video is another one, and the opinion of the old one is not shown for it.
  writeJson(file, editPlan(raw(), { hook: { id: 'h1', say: 'Something else entirely, said another way.' } }));
  state = judge.judgeState();
  assert.equal(state.versions.length, 0);
  assert.deepEqual(state.for_the_planner, []);
  // Where the last videos stood is still told: the page says what the next round starts from.
  assert.equal(state.last.hook, written.best ?? state.last.hook);
  assert.ok(state.last.score >= 1 && state.last.score <= 10);
  assert.equal(state.last.shown, 1, 'and how well it showed the result, so the page can say a recording is what it lacks');
  assert.equal(state.last.to_record.length, 2, 'what it asked to be recorded outlives the plan moving on');
  assert.deepEqual(state.to_record, []);
  assert.equal(judge.judgeNotes('default', { current: true }), null);
  assert.ok(judge.judgeNotes(), 'what it said of the last videos still reaches the next plan');

  writeJson(join(studio.creativeDir(), 'judge.json'), { versions: 'none' });
  assert.throws(() => judge.checkJudge(), /second opinion/);
  rmSync(out, { recursive: true, force: true });
  rmSync(join(studio.creativeDir(), 'judge'), { recursive: true, force: true });
  rmSync(join(studio.creativeDir(), 'judge.json'), { force: true });
  writeJson(file, raw());
});

test('every face made is kept, and one made before is chosen again for nothing', async () => {
  const { castFace, faceKey, firstJobs } = creative;
  const file = join(studio.creativeDir(), 'plan.json');
  const assets = join(studio.creativeDir(), 'assets');
  mkdirSync(assets, { recursive: true });
  writeJson(file, raw());
  const stillOf = (value) => firstJobs(read(value)).find((job) => job.kind === 'still').key;
  const photo = (key) => writeFileSync(join(assets, `still-${key}.jpg`), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));

  // The name of a face is the name the plan's own photograph is kept under, asking after asking.
  const man = raw();
  assert.equal(faceKey(castFace(read(man))), stillOf(man));
  const again = editPlan(man, { retake: 'still' });
  assert.equal(faceKey(castFace(read(again))), stillOf(again));
  assert.notEqual(stillOf(again), stillOf(man));
  assert.equal(castFace({ presenter: { look: 'A man.', photo: 'a'.repeat(20) } }), null, 'the owner\'s own photo is not a generated face');

  // Nothing made yet: no face to show.
  assert.deepEqual(studio.facesOf(read(man)), []);
  // The first face is made, then asked again: both are kept, the newer first, the one in use marked.
  photo(stillOf(man));
  assert.deepEqual(studio.facesOf(read(man)).map((item) => item.current), [true]);
  // Asked again from the page, it is the next asking of another person (the casting, test/cast.test.mjs).
  studio.patchPlan({ retake: 'still' });
  const other = readJson(file);
  assert.equal(other.takes.still, 1);
  assert.equal(other.presenter.look, creative.castLook(man.presenter.look, 1));
  photo(stillOf(other));
  let faces = studio.facesOf(studio.readPlan().plan);
  assert.equal(faces.length, 2);
  assert.deepEqual(faces.find((item) => item.current).key, stillOf(other));

  // Someone else is described and made: the two earlier faces are still there.
  studio.patchPlan({ presenter: { look: 'A woman in her late twenties in a bright kitchen.' } });
  const woman = readJson(file);
  assert.equal(studio.facesOf(studio.readPlan().plan).filter((item) => item.current).length, 0, 'her photo is not made yet');
  photo(stillOf(woman));
  faces = studio.facesOf(studio.readPlan().plan);
  assert.equal(faces.length, 3);
  assert.equal(faces.find((item) => item.current).look, 'A woman in her late twenties in a bright kitchen.');

  // The first man is chosen again by the name of his photo: the plan asks for exactly that photo, so nothing is paid.
  studio.patchPlan({ face: stillOf(man) });
  const back = studio.readPlan().plan;
  assert.equal(back.presenter.look, raw().presenter.look);
  assert.equal(firstJobs(back).find((job) => job.kind === 'still').key, stillOf(man));
  assert.equal(studio.facesOf(back).find((item) => item.current).key, stillOf(man));
  // And the second asking of him as well.
  studio.patchPlan({ face: stillOf(other) });
  assert.equal(firstJobs(studio.readPlan().plan).find((job) => job.kind === 'still').key, stillOf(other));
  assert.ok(studio.faceFile(stillOf(woman)));

  // A name that was never a face, the owner's own photo, or a face whose photo is gone: refused, the plan untouched.
  const now = readFileSync(file, 'utf8');
  assert.throws(() => studio.patchPlan({ face: 'f'.repeat(20) }), /not on this computer/);
  assert.throws(() => studio.patchPlan({ face: '../../plan' }), /not on this computer/);
  rmSync(join(assets, `still-${stillOf(woman)}.jpg`));
  assert.throws(() => studio.patchPlan({ face: stillOf(woman) }), /not on this computer/);
  assert.equal(studio.faceFile(stillOf(woman)), null);
  assert.equal(studio.faceFile('f'.repeat(20)), null);
  assert.equal(readFileSync(file, 'utf8'), now);
  assert.equal(studio.facesOf(studio.readPlan().plan).length, 2, 'a face whose photo is gone is not offered');

  // The page is told the faces.
  assert.equal((await studio.creativeState()).faces.length, 2);
  rmSync(assets, { recursive: true, force: true });
  rmSync(join(studio.creativeDir(), 'faces.json'), { force: true });
  writeJson(file, raw());
});

test('a score for the sound stands only where the sound was given and listened to', async () => {
  const { normalizeJudge, JUDGE_SCORES } = await import('../server/judge.mjs');
  assert.ok(JUDGE_SCORES.some(([key]) => key === 'sound'));
  const heard = normalizeJudge({ read: { sound: ['h1', 'nope'] }, versions: [{ hook: 'h1', scores: { overall: 6, sound: 12 } }, { hook: 'h2', scores: { overall: 5 } }] });
  assert.deepEqual(heard.read, { checks: [], watch: [], sound: ['h1'] });
  assert.equal(heard.versions[0].scores.sound, 10);
  // From the pictures alone the opinion keeps the shape it always had.
  assert.deepEqual(normalizeJudge({ versions: [{ hook: 'h1', scores: { overall: 6 } }] }).read, { checks: [], watch: [] });
});

