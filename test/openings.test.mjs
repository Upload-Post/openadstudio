// Stage I2: the openings that are not the person (typed, card, compare) and the one beside them (split), how each
// is told apart by its first frame, what each one asks fal for (nothing for a line the voice says alone), the
// direction of the person (motion, a waist-up photo, the two new lip-sync rows), the close filmed for its whole shot
// and a version added from the panel opening the way the plan usually does.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CANVAS,
  DIRECTED,
  LIPSYNC,
  LOOK,
  PACE,
  PRESENTER_MODELS,
  SAFE,
  buildAss,
  buildTimeline,
  cleanText,
  editPlan,
  estimateCost,
  evenWords,
  filmsWhole,
  faceOf,
  firstJobs,
  layoutOf,
  lineSeconds,
  lipKey,
  lipsyncSeconds,
  normalizePlan,
  openingStyle,
  paced,
  pieceKeys,
  presenterInput,
  presenterLines,
  resolveModel,
  restOfLine,
  saysClose,
  segmentSurface,
  shorten,
  slamTimes,
  splitFrame,
  spokenLines,
  stillInput,
  tailKey,
  textWidth,
  typingOf,
  videoShots,
  versionKey,
  withEvents,
} from '../server/creative.mjs';
import { normalizeCompetitor } from '../server/workspace.mjs';

/** Centiseconds of an ASS time. */
const cs = (time) => {
  const [h, m, rest] = time.split(':');
  return Math.round((Number(h) * 3600 + Number(m) * 60 + Number(rest)) * 100);
};

const footage = [
  { name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true },
  { name: 'logo.png', kind: 'image', seconds: 0, width: 512, height: 512, ready: true },
];

const raw = () => ({
  language: 'en',
  voice: { name: 'Liam' },
  presenter: { look: 'A woman in her thirties at a desk.' },
  hook_visual: { kind: 'presenter' },
  hooks: [
    { id: 'h1', say: 'Ask Claude which of your posts did best.', show: 'Which post did best?' },
    { id: 'h2', say: 'Your best post, found in one question.', show: 'Your best post', lead: 'b1' },
  ],
  beats: [
    { role: 'result', say: 'It had 1,922 views and 41 saves.', show: '1,922 views, 41 saves', visual: { kind: 'footage', file: 'demo.mp4', from: 4, to: 12, focus: { x: 0.1, y: 0.4, w: 0.4, h: 0.2 } } },
    { role: 'how', say: 'Ask it in plain English.', show: 'Plain English', visual: { kind: 'footage', file: 'demo.mp4', from: 14, to: 18, focus: { x: 0.1, y: 0.3, w: 0.4, h: 0.3 } } },
    { role: 'offer', say: 'Start free at acme.com.', visual: { kind: 'card', title: 'Acme', line: 'Start free, no card', url: 'acme.com', logo: 'logo.png' } },
  ],
  caption: 'Try it.',
  landing_url: 'https://acme.com/',
  call_to_action: 'SIGN_UP',
});

const read = (value) => {
  const result = normalizePlan(value, footage);
  assert.deepEqual(result.problems, []);
  return result.plan;
};
const takes = (plan, seconds = 3.4) => Object.fromEntries([...plan.hooks, ...plan.beats].filter((line) => line.say).map((line) => [line.id, { seconds, words: evenWords(line.say, seconds) }]));
/** A plan whose openings are the ones given, on the plan above. */
const withHooks = (hooks, patch = {}) => read({ ...raw(), ...patch, hooks });
/**
 * The same with the result on the second shot: a typed or compare opening raises the result's recording only when it
 * is not the shot that follows it (the cut would replay it).
 */
const resultSecond = (hooks, patch = {}) => {
  const value = { ...raw(), ...patch, hooks };
  value.beats[0].role = 'how';
  value.beats[1].role = 'result';
  return read(value);
};

test('the style of an opening and its fields are kept short, only for that style, and a look that cannot be built falls back', () => {
  const plan = read({
    ...raw(),
    hooks: [
      { id: 'h1', say: 'Ask Claude which post did best.', show: 'Which post did best?', style: 'typed', ask: 'x'.repeat(90), answer: 'y'.repeat(40), kicker: 'Ask Claude:', before: ['not mine'] },
      { id: 'h2', say: 'Stop guessing.', show: 'Is anything working?', style: 'card', kicker: 'k'.repeat(40), ask: 'not mine' },
      { id: 'h3', say: 'Ask one question instead.', show: 'One question', style: 'compare', before: ['Open every post one by one and look', 'Copy the numbers', 'Guess', 'A fourth line'] },
      { id: 'h4', say: 'Ask Claude which post did best.', show: 'Which post?', style: 'split', with: 'b2' },
      { id: 'h5', say: 'Ask Claude.', show: null, style: 'card' },
    ],
  });
  const [typed, card, compare, split, bare] = plan.hooks;
  assert.equal(typed.ask.length, 70);
  assert.equal(typed.answer.length, 28);
  assert.equal(typed.before, undefined, 'a field of another style is not kept');
  assert.equal(card.kicker.length, 28);
  assert.equal(card.ask, undefined);
  // Cut at the end of a word, never inside one.
  assert.deepEqual(compare.before, ['Open every post one by one and…', 'Copy the numbers', 'Guess']);
  assert.ok(compare.before.every((line) => line.length <= 32));
  assert.equal(compare.product, 'Acme', 'WITH and the name on the closing card');
  assert.equal(split.with, 'b2');
  assert.equal(split.band_visual.file, 'demo.mp4');
  // The result shot comes right after the opening here: typed and compare do not raise it (the cut would replay it),
  // the typed answer is still its title. A card shows words alone.
  assert.equal(typed.band_visual, undefined);
  assert.equal(compare.band_visual, undefined);
  assert.equal(typed.band_show, '1,922 views, 41 saves');
  assert.equal(card.band_visual, undefined);
  // With the result later in the ad, its recording rises under them.
  const later = resultSecond([
    { id: 'h1', say: 'Ask Claude which post did best.', show: 'Which post did best?', style: 'typed' },
    { id: 'h2', say: 'Ask one question instead.', show: 'One question', style: 'compare', before: ['Open every post'] },
  ]);
  assert.deepEqual(later.hooks.map((hook) => hook.band_visual?.from), [14, 14]);
  assert.equal(later.hooks[0].band_show, 'Plain English');
  // A card with no words: it opens as the plan does without a style, and the planner is told why.
  assert.equal(bare.style, undefined);
  assert.equal(openingStyle(plan, bare), 'face');
  const { notes } = normalizePlan({ ...raw(), hooks: [{ id: 'h1', say: 'Ask Claude.', style: 'card' }] }, footage);
  assert.ok(notes.some((note) => /card opening needs its words/.test(note)), notes.join(' | '));
  // A split with no presenter cannot be built: back to the plan's own picture.
  const none = read({ ...raw(), presenter: null, hook_visual: { kind: 'footage', file: 'demo.mp4', from: 0, to: 3, focus: { x: 0.1, y: 0.1, w: 0.4, h: 0.4 } }, hooks: [{ id: 'h1', say: 'Ask Claude.', show: 'Ask', style: 'split' }] });
  assert.equal(none.hooks[0].style, undefined);
  assert.equal(openingStyle(none, none.hooks[0]), 'plain');
  // A split naming a shot with no recording shows the result shot.
  const named = read({ ...raw(), hooks: [{ id: 'h1', say: 'Ask Claude.', show: 'Ask', style: 'split', with: 'b3' }] });
  assert.equal(named.hooks[0].with, undefined);
  assert.equal(named.hooks[0].band_visual.from, 4);
});

/** Every style an opening can have, on plans that share their shots: seven with a presenter, `plain` without. */
function everyStyle() {
  const say = 'Ask Claude which of your posts did best.';
  const one = withHooks([
    { id: 'face', say, show: 'Which post did best?' },
    { id: 'result', say, show: 'Which post did best?', lead: 'b1' },
    { id: 'typed', say, show: 'Which post did best?', style: 'typed', kicker: 'Ask Claude:' },
    { id: 'card', say, show: 'Which post did best?', style: 'card' },
    { id: 'split', say, show: 'Which post did best?', style: 'split' },
  ]);
  const two = withHooks([
    { id: 'compare', say, show: 'Which post did best?', style: 'compare', before: ['Open every post', 'Copy the numbers'] },
    { id: 'screen', say, show: 'Which post did best?', over: 'b2' },
  ]);
  const plain = read({ ...raw(), presenter: null, hook_visual: { kind: 'image', prompt: 'A phone on a desk' }, hooks: [{ id: 'plain', say, show: 'Which post did best?' }] });
  return [one, two, plain].flatMap((plan) => plan.hooks.map((hook) => ({ plan, hook })));
}

/** What the first frame of a version is drawn with: the renderer's branch and what is written on it at 0 s. */
function firstFrame(plan, hook) {
  const timeline = buildTimeline(plan, hook.id, takes(plan));
  const segment = timeline.segments[0];
  const layout = layoutOf(segment, { notice: timeline.notice });
  // The opening on the result starts on its own short shot (the field and the recording rising), then cuts to the face.
  const path = segment.lead && layout.name === 'result' ? 'lead' : `${layout.name}:${segment.visual?.kind ?? 'none'}`;
  const written = buildAss(timeline)
    .split('\n')
    .filter((line) => line.startsWith('Dialogue:') && !line.includes(',Notice,') && !line.includes('\\p1') && line.split(',')[1] === '0:00:00.00')
    .map((line) => line.slice(line.lastIndexOf('}') + 1))
    .join(' ');
  return { path, written };
}

test('openingStyle names every style, and no two styles open on the same picture with the same words', () => {
  const all = everyStyle();
  assert.deepEqual(all.map(({ plan, hook }) => openingStyle(plan, hook)), ['face', 'result', 'typed', 'card', 'split', 'compare', 'screen', 'plain']);
  const frames = all.map(({ plan, hook }) => ({ style: openingStyle(plan, hook), ...firstFrame(plan, hook) }));
  for (const [at, one] of frames.entries()) {
    assert.ok(one.written.trim(), `${one.style}: words on its first frame`);
    for (const other of frames.slice(at + 1)) {
      assert.ok(one.path !== other.path || one.written !== other.written, `${one.style} and ${other.style} open alike (${one.path}, “${one.written}”)`);
    }
  }
  // Each new style is drawn by a branch of its own.
  const paths = new Map(frames.map((frame) => [frame.style, frame.path.split(':')[0]]));
  assert.deepEqual(['typed', 'card', 'split', 'compare'].map((style) => paths.get(style)), ['typed', 'headline', 'split', 'compare']);
});

test('a typed, card or compare opening asks for no clip of the person; a split one does; the estimate, the jobs and the clips agree', () => {
  const plan = withHooks(
    [
      { id: 'h1', say: 'Ask Claude which post did best.', show: 'Which post did best?', style: 'typed' },
      { id: 'h2', say: 'Is anything you post working?', show: 'Is anything working?', style: 'card' },
      { id: 'h3', say: 'Ask one question instead.', show: 'One question', style: 'compare', before: ['Open every post'] },
      { id: 'h4', say: 'Ask Claude which post did best.', show: 'Which post?', style: 'split' },
      { id: 'h5', say: 'Your best post, in one question.', show: 'Your best post' },
    ],
    { presenter: { look: 'A woman in her thirties at a desk.', close: true } }
  );
  for (const id of ['h1', 'h2', 'h3']) {
    assert.equal(faceOf(plan, spokenLines(plan, [id])[0]), null, `${id} is said by the voice alone`);
    assert.deepEqual(presenterLines(plan, [id]).map((line) => line.id), ['b3'], `${id}: only the close is said to the camera`);
  }
  assert.equal(faceOf(plan, spokenLines(plan, ['h4'])[0]), 'split');
  const prices = {};
  for (const only of [['h1'], ['h2'], ['h3'], ['h4'], ['h5'], ['h1', 'h4'], null]) {
    const ids = only ?? plan.hooks.map((hook) => hook.id);
    // What the lip-sync loop of the generation would film (presenterLines less what is on disk), what the estimate
    // bills, and the names the clips are kept under: the same lines, none for a voice-only opening.
    const keys = pieceKeys(plan, { only, has: () => false });
    const filmed = presenterLines(plan, only).map((line) => line.id);
    const estimate = estimateCost(plan, { prices, lipsyncKeys: keys.lipsyncKeys, only });
    const billed = estimate.items.filter((item) => item.kind === 'presenter');
    assert.deepEqual(billed.map((item) => item.hook).filter(Boolean), filmed.filter((id) => ids.includes(id)), `${ids}: clips billed`);
    assert.deepEqual(Object.keys(keys.lipsyncKeys).sort(), filmed.slice().sort(), `${ids}: clips named`);
    for (const id of ['h1', 'h2', 'h3']) assert.ok(!(id in keys.lipsyncKeys), `${id} has no clip`);
    // Every line is still voiced: one take each, in the jobs and in the bill.
    const voices = firstJobs(plan, only).filter((job) => job.kind === 'voice').map((job) => job.id);
    assert.deepEqual(voices, spokenLines(plan, only).map((line) => line.id));
    assert.equal(estimate.items.filter((item) => item.kind === 'voice').length, voices.length);
  }
  // With a clip on disk, nothing more of it is billed.
  const keys = pieceKeys(plan, { only: ['h4'], has: () => false });
  const have = new Set([keys.lipsyncKeys.h4, keys.lipsyncKeys.b3]);
  assert.deepEqual(estimateCost(plan, { lipsyncKeys: keys.lipsyncKeys, have, only: ['h4'] }).items.filter((item) => item.kind === 'presenter'), []);
});

test('the style and every field of it are part of the fingerprint of that version only', () => {
  const base = raw();
  const plan = read(base);
  const before = Object.fromEntries(plan.hooks.map((hook) => [hook.id, versionKey(plan, hook.id)]));
  const variants = [
    { style: 'typed' },
    { style: 'typed', ask: 'Which post won?' },
    { style: 'typed', answer: '1,922 views' },
    { style: 'typed', kicker: 'Ask Claude:' },
    { style: 'card' },
    { style: 'card', kicker: 'New' },
    { style: 'split' },
    { style: 'split', with: 'b2' },
    { style: 'compare', before: ['Open every post'] },
    { style: 'compare', before: ['Open every post', 'Copy the numbers'] },
  ];
  const seen = new Set([before.h1]);
  for (const variant of variants) {
    const value = raw();
    value.hooks[0] = { ...value.hooks[0], ...variant };
    const changed = read(value);
    const key = versionKey(changed, 'h1');
    assert.ok(!seen.has(key), `${JSON.stringify(variant)} has a fingerprint of its own`);
    seen.add(key);
    assert.equal(versionKey(changed, 'h2'), before.h2, 'the other version is untouched');
  }
});

test('the panel sets the style of an opening and its fields, and refuses what cannot be built', () => {
  const base = raw();
  const typed = editPlan(base, { hook: { id: 'h2', style: 'typed', ask: 'Which post won?', kicker: 'Ask Claude:' } }, footage);
  const hook = typed.hooks.find((item) => item.id === 'h2');
  assert.equal(hook.style, 'typed');
  assert.equal(hook.lead, undefined, 'a style replaces the start on the result');
  assert.equal(read(typed).hooks[1].ask, 'Which post won?');
  // Another style keeps no field of the one before.
  const card = editPlan(typed, { hook: { id: 'h2', style: 'card' } }, footage);
  assert.equal(card.hooks[1].ask, undefined);
  assert.equal(card.hooks[1].kicker, undefined);
  // Back to the plan's own way of opening.
  const plain = editPlan(card, { hook: { id: 'h2', style: null } }, footage);
  assert.equal(plain.hooks[1].style, undefined);
  assert.throws(() => editPlan(base, { hook: { id: 'h1', style: 'wobble' } }, footage), /style is one of/);
  assert.throws(() => editPlan(base, { hook: { id: 'h1', style: 'card', show: null } }, footage), /card opening shows its words/);
  assert.throws(() => editPlan(base, { hook: { id: 'h1', style: 'compare' } }, footage), /what the viewer does today/);
  assert.throws(() => editPlan(base, { hook: { id: 'h1', style: 'compare', before: ['a', 'b', 'c', 'd'] } }, footage), /three lines/);
  assert.throws(() => editPlan(base, { hook: { id: 'h1', style: 'card', ask: 'Which?' } }, footage), /not part of this opening/);
  assert.throws(() => editPlan({ ...base, presenter: null }, { hook: { id: 'h1', style: 'split' } }, footage), /presenter/);
  const compare = editPlan(base, { hook: { id: 'h1', style: 'compare', before: ['  Open every post  ', 'Copy the numbers'] } }, footage);
  assert.deepEqual(read(compare).hooks[0].before, ['Open every post', 'Copy the numbers']);
  // The direction of the person, on an opening and on the close said to the camera.
  const moved = editPlan(base, { hook: { id: 'h1', motion: "On 'did best', raise the right hand." }, beat: { id: 'b3', motion: "On 'Start free', point down with the right hand." } }, footage);
  assert.equal(read(moved).hooks[0].motion, "On 'did best', raise the right hand.");
  assert.equal(read(moved).beats[2].motion, "On 'Start free', point down with the right hand.");
  assert.throws(() => editPlan(base, { beat: { id: 'b1', motion: 'Wave.' } }, footage), /closing said to the camera/);
});

test('a version added from the panel opens the way the plan usually does (code-map 15.1, defect 4)', () => {
  // Every opening starts on the result: the new one does too.
  const leading = raw();
  leading.hooks = leading.hooks.map((hook) => ({ ...hook, lead: 'b1' }));
  const added = editPlan(leading, { hook: { say: 'Claude reads your results now.', show: 'Claude reads your results' } }, footage);
  assert.equal(added.hooks.at(-1).lead, 'b1');
  assert.equal(openingStyle(read(added), read(added).hooks.at(-1)), 'result');
  // Most openings are typed with the same answer: the new one is typed with it, its question its own.
  const typed = raw();
  typed.hooks = [
    { id: 'h1', say: 'Ask Claude which post did best.', show: 'Which post did best?', style: 'typed', ask: 'Which post did best?', answer: '1,922 views' },
    { id: 'h2', say: 'Ask Claude what worked.', show: 'What worked?', style: 'typed', ask: 'What worked?', answer: '1,922 views' },
    { id: 'h3', say: 'Your best post.', show: 'Your best post', lead: 'b1' },
  ];
  const more = editPlan(typed, { hook: { say: 'Ask Claude for your numbers.', show: 'Your numbers' } }, footage);
  const fresh = read(more).hooks.at(-1);
  assert.equal(fresh.style, 'typed');
  assert.equal(fresh.answer, '1,922 views');
  assert.equal(fresh.ask, undefined, 'what is typed is the line’s own');
  // A card needs its words: one added with none opens as the plan does without a style.
  const cards = raw();
  cards.hooks = cards.hooks.map((hook) => ({ ...hook, style: 'card', lead: undefined }));
  const bare = editPlan(cards, { hook: { say: 'Ask Claude.', show: null } }, footage);
  assert.equal(bare.hooks.at(-1).style, undefined);
  // An opening asked for with a look of its own keeps it.
  const own = editPlan(leading, { hook: { say: 'Ask Claude.', show: 'Ask', style: 'split' } }, footage);
  assert.equal(own.hooks.at(-1).style, 'split');
  assert.equal(own.hooks.at(-1).lead, undefined);
});

test('the direction of the person goes to the model that takes it, and into that clip’s name only when there is one', () => {
  const heygen = PRESENTER_MODELS.find((model) => model.id === 'heygen-turbo');
  const sync = PRESENTER_MODELS.find((model) => model.id === 'sync-2');
  const motion = "On 'did best', raise the right index finger.";
  assert.ok(DIRECTED.has('heygen-turbo') && !DIRECTED.has('sync-2') && !DIRECTED.has('h3-max'));
  // No direction: the names of every clip made before stay as they were.
  assert.equal(lipKey(heygen, 'still', 'voice'), lipKey(heygen, 'still', 'voice', 0, { motion: null }));
  assert.notEqual(lipKey(heygen, 'still', 'voice', 0, { motion }), lipKey(heygen, 'still', 'voice'));
  // A model that does not take it films the same clip with or without: same name.
  assert.equal(lipKey(sync, 'clip', 'voice', 0, { motion }), lipKey(sync, 'clip', 'voice'));
  assert.deepEqual(presenterInput(heygen, { still: 'S', audio: 'A', motion }), { image_url: 'S', audio_url: 'A', resolution: '1080p', motion_prompt: motion });
  assert.deepEqual(presenterInput(heygen, { still: 'S', audio: 'A' }), { image_url: 'S', audio_url: 'A', resolution: '1080p' });
  assert.ok(!('motion_prompt' in presenterInput(PRESENTER_MODELS.find((model) => model.id === 'h3-max'), { still: 'S', audio: 'A', motion })));
  // Through the plan: the opening's direction reaches its clip's name, the other lines keep theirs.
  const value = raw();
  value.hooks[0].motion = motion;
  const directed = pieceKeys(read(value), { has: () => false }).lipsyncKeys;
  const plain = pieceKeys(read(raw()), { has: () => false }).lipsyncKeys;
  assert.notEqual(directed.h1, plain.h1);
  assert.equal(directed.h2, plain.h2);
  const line = spokenLines(read(value), ['h1'])[0];
  assert.equal(line.motion, motion);
});

test('a waist-up presenter is asked for in the photo prompt; without it the prompt is the one of before', () => {
  const plan = read(raw());
  // The prompt as it was written before this stage: a plan with a photo keeps its name.
  const before = 'A woman in her thirties at a desk. Vertical 9:16 frame from a phone front camera, as if paused from a video the person is recording. They look straight into the lens with the mouth closed and a relaxed face. Head and shoulders in the upper half of the frame, plain clothing and little else in the lower half. Real phone-camera look: natural skin texture, no retouching, no studio lighting. No text, no logos, no captions and no watermark anywhere in the image.';
  assert.equal(stillInput(plan).prompt, before);
  const waist = read({ ...raw(), presenter: { look: 'A woman in her thirties at a desk.', frame: 'waist' } });
  assert.equal(waist.presenter.frame, 'waist');
  assert.match(stillInput(waist).prompt, /waist up/);
  assert.match(stillInput(waist).prompt, /both hands/);
  assert.equal(read({ ...raw(), presenter: { look: 'A woman.', frame: 'knees' } }).presenter.frame, undefined);
});

test('the presenter models: Sync 2 stays the usual one for a clip, sync-3 and VEED are offered with their own inputs', () => {
  const clips = PRESENTER_MODELS.filter((model) => model.from === 'clip');
  assert.equal(clips[0].id, 'sync-2');
  const sync3 = PRESENTER_MODELS.find((model) => model.id === 'sync-3');
  const veed = PRESENTER_MODELS.find((model) => model.id === 'veed');
  assert.equal(sync3.endpoint, 'fal-ai/sync-lipsync/v3');
  assert.ok(Math.abs(sync3.usd_per_second - 0.1333) < 0.001);
  assert.equal(veed.endpoint, 'veed/lipsync/v2');
  assert.equal(veed.usd_per_second, 0.07);
  assert.deepEqual(presenterInput(sync3, { video: 'V', audio: 'A' }), { video_url: 'V', audio_url: 'A', sync_mode: 'cut_off' });
  assert.deepEqual(presenterInput(veed, { video: 'V', audio: 'A' }), { video_url: 'V', audio_url: 'A' });
  // Their clips are named like every footage model's: the endpoint, the clip and the take.
  assert.notEqual(lipKey(sync3, 'clip', 'voice'), lipKey(clips[0], 'clip', 'voice'));
  // H3 Max is still offered for a photo, but not for an opening.
  assert.match(PRESENTER_MODELS.find((model) => model.id === 'h3-max').about, /Not for openings/);
  // A plan may choose them.
  const plan = read({ ...raw(), presenter: { clip: 'clip0123456789abcdef', model: 'veed' } });
  assert.equal(plan.presenter.model, 'veed');
});

test('the close said to the camera is filmed for its whole shot, and only it (code-map 15.1, defect 1)', () => {
  for (const model of PRESENTER_MODELS) {
    const plan = read({ ...raw(), presenter: { clip: 'clip0123456789abcdef', close: true, ...(model.from === 'clip' && model.id !== 'sync-2' ? { model: model.id } : {}) } });
    if (model.from !== 'clip') continue;
    for (const seconds of [1.2, 2.5, 4.1, 7.3]) {
      const take = { seconds: seconds + 0.3, words: evenWords(plan.beats[2].say, seconds) };
      const timeline = buildTimeline(plan, 'h1', { ...Object.fromEntries(Object.entries(takes(plan)).map(([id, one]) => [id, paced(one)])), b3: paced(take) });
      const close = timeline.segments.at(-1);
      assert.equal(close.face, 'full');
      const line = spokenLines(plan).find((item) => item.id === 'b3');
      assert.ok(saysClose(plan, line));
      const asked = lineSeconds(plan, line, take, model);
      // The cut plays the clip PACE times faster from just before the speech: the clip must reach the last frame.
      const from = LIPSYNC.speechAt - (3 / CANVAS.fps) * PACE;
      assert.ok(asked >= from + (PACE * close.frames) / CANVAS.fps, `${model.id}, ${seconds} s: ${asked} s asked, ${(from + (PACE * close.frames) / CANVAS.fps).toFixed(2)} s needed`);
      assert.ok(asked <= lipsyncSeconds(take.seconds, model) + 1.2, 'about half a second more, not a second clip');
      // Every other line is asked for as before.
      const opening = spokenLines(plan).find((item) => item.id === 'h1');
      assert.equal(lineSeconds(plan, opening, take, model), lipsyncSeconds(take.seconds, model));
    }
  }
});

test('the typed question comes letter by letter, its first word on frame 0, at about 18 letters a second', () => {
  const steps = typingOf('Which of my posts did best?', 10);
  assert.deepEqual(steps[0], { at: 0, count: 5 });
  assert.equal(steps.at(-1).count, 'Which of my posts did best?'.length);
  for (const [index, step] of steps.slice(1).entries()) assert.ok(step.at > steps[index].at);
  const letters = steps.at(-1).count - 5;
  const rate = letters / steps.at(-1).at;
  assert.ok(rate > 17 && rate < 26, `${rate.toFixed(1)} letters a second`);
  // Squeezed into the time it has, never past it.
  assert.ok(typingOf('Which of my Instagram posts did best this month and why?', 1.5).at(-1).at <= 1.5 + 1e-9);
});

test('a card’s words slam in as they are said, the first on frame 0, every one a second before the end', () => {
  const said = evenWords('Is anything you post working? No idea.', 3);
  const times = slamTimes('Is anything working? No idea.', said, 3.5);
  assert.equal(times[0].at, 0);
  for (const [index, word] of times.slice(1).entries()) assert.ok(word.at > times[index].at);
  assert.ok(times.every((word) => word.at <= 2.5));
  // A word the voice says lands when it says it.
  const no = said.find((word) => word.text === 'No');
  assert.equal(times.find((word) => word.text === 'No').at, Math.round(no.start * 1000) / 1000);
});

test('a voice that reads out the typed question is not captioned again', () => {
  const said = evenWords('Ask Claude which post did best. It answers with real numbers.', 4);
  assert.deepEqual(restOfLine(said, 'Which post did best?').map((word) => word.text), ['Ask', 'Claude', 'It', 'answers', 'with', 'real', 'numbers.']);
  assert.equal(restOfLine(said, 'Something else entirely').length, said.length);
});

test('every new opening moves and asks for its sounds: keys while typing, a pop as words land, a tick on each strike', () => {
  const plan = resultSecond([
    { id: 'h1', say: 'Ask Claude which post did best.', show: 'Which post did best?', style: 'typed', ask: 'Which post did best?' },
    { id: 'h2', say: 'Is anything you post working?', show: 'Is anything working?', style: 'card' },
    { id: 'h3', say: 'Ask one question instead.', show: 'One question', style: 'compare', before: ['Open every post', 'Copy the numbers'] },
    { id: 'h4', say: 'Ask Claude which post did best.', show: 'Which post?', style: 'split' },
  ]);
  const kinds = {};
  for (const hook of plan.hooks) {
    const timeline = buildTimeline(plan, hook.id, takes(plan));
    const landed = [];
    buildAss(timeline, { landed });
    withEvents(timeline, landed);
    const opening = timeline.segments[0];
    for (const event of opening.events) assert.ok(event.at >= opening.start - 1e-9 && event.at <= opening.end, `${hook.style}: ${event.kind} at ${event.at}`);
    kinds[hook.style] = new Set(opening.events.map((event) => event.kind));
  }
  assert.ok(kinds.typed.has('key'));
  assert.ok(kinds.card.has('pop'));
  assert.ok(kinds.compare.has('tick'));
  // The typed and compare recordings rise once their words are on: the band waits under the canvas until then.
  const typed = buildTimeline(plan, 'h1', takes(plan)).segments[0].open;
  assert.ok(typed.rise > typed.typing.at(-1).at - 1e-9);
  assert.ok(typed.rise + LOOK.typed.rise < buildTimeline(plan, 'h1', takes(plan)).segments[0].seconds - 1);
  const compare = buildTimeline(plan, 'h3', takes(plan)).segments[0].open;
  assert.ok(compare.rise > compare.strikes.at(-1));
  assert.equal(buildTimeline(plan, 'h4', takes(plan)).segments[0].open.rise, 0, 'the split’s recording is there from its first frame');
});

test('the AI line takes the colours of what lies under it: ink on a compare, a plate over the person of a split', () => {
  const plan = withHooks([
    { id: 'h1', say: 'Ask one question instead.', show: 'One question', style: 'compare', before: ['Open every post'] },
    { id: 'h2', say: 'Ask Claude which post did best.', show: 'Which post?', style: 'split' },
  ]);
  for (const [id, under] of [['h1', 'ink'], ['h2', 'picture']]) {
    const timeline = buildTimeline(plan, id, takes(plan));
    assert.equal(segmentSurface(timeline.segments[0]), under);
    assert.equal(segmentSurface(timeline.segments[1]), 'field');
    const notice = buildAss(timeline).split('\n').filter((line) => line.includes(',Notice,') && !line.includes('}AI'));
    // Over the opening the words are white; over every later shot they are ink again.
    const opening = notice.filter((line) => line.split(',')[1] === '0:00:00.00');
    assert.ok(opening.length && opening.every((line) => line.includes('&HFFFFFF&')), opening.join('\n'));
    assert.ok(notice.some((line) => line.split(',')[1] !== '0:00:00.00' && !line.includes('&HFFFFFF&')));
    const plates = buildAss(timeline).split('\n').filter((line) => /^Dialogue: 9,/.test(line));
    assert.equal(plates.length, under === 'picture' ? 1 : 0);
    for (const plate of plates) {
      const [x, y] = /\\pos\(([-\d.]+),([-\d.]+)\)/.exec(plate).slice(1).map(Number);
      assert.ok(x >= SAFE.left && y >= SAFE.top, 'the plate stays inside the safe area');
    }
  }
});

test('the check reads an opening’s recording only once it has risen into its band', () => {
  const plan = resultSecond([
    { id: 'h1', say: 'Ask Claude which post did best.', show: 'Which post did best?', style: 'typed', ask: 'Which post did best?' },
    { id: 'h2', say: 'Ask Claude which post did best.', show: 'Which post?', style: 'split' },
  ]);
  const typed = buildTimeline(plan, 'h1', takes(plan));
  typed.segments[0].frame = { band: 978, recording: { framed: 978, offset: typed.segments[0].open.rise } };
  const [words, recording] = videoShots(typed);
  assert.equal(words.id, 'h1');
  assert.equal(words.window, undefined);
  assert.equal(recording.id, 'h1');
  assert.equal(recording.kind, 'footage');
  assert.ok(Math.abs(recording.start - (typed.segments[0].open.rise + LOOK.typed.rise)) < 0.01);
  assert.ok(recording.window.y > 978);
  // A split shows its recording from the first frame: one part, read in its window.
  const split = buildTimeline(plan, 'h2', takes(plan));
  split.segments[0].frame = { band: 965, recording: { framed: 965, offset: 0 } };
  assert.equal(videoShots(split).filter((shot) => shot.id === 'h2').length, 1);
  assert.ok(videoShots(split)[0].window);
});

// ------------------------------------------------- what the review of stage I2 found

test('the estimate asks the closing clip for the same length the generation does, even when its last word ends after the take', () => {
  // A take turned into the owner's voice keeps the words of the first take: its last word can end after its length.
  for (const id of ['sync-2', 'sync-2-pro', 'sync-3', 'veed']) {
    const plan = read({ ...raw(), presenter: { clip: 'clip0123456789abcdef', close: true, ...(id === 'sync-2' ? {} : { model: id }) } });
    const model = PRESENTER_MODELS.find((item) => item.id === id);
    const line = spokenLines(plan).find((item) => item.id === 'b3');
    const take = { seconds: 3.04, words: evenWords(plan.beats[2].say, 3.2) };
    const keys = pieceKeys(plan, { has: () => false, takes: { b3: take } });
    // What studio's generatePresenter asks fal for, from the take on disk, and what the estimate bills: the same.
    const asked = lineSeconds(plan, line, take, model);
    const billed = estimateCost(plan, { lipsyncKeys: keys.lipsyncKeys, takeSeconds: { b3: take.seconds }, takes: { b3: take } }).items.find((item) => item.kind === 'presenter' && item.hook === null && item.seconds === asked);
    assert.ok(billed, `${id}: the close is billed for the ${asked} s asked`);
    // And it covers the shot the cut times on that last word.
    const timeline = buildTimeline(plan, 'h1', { ...Object.fromEntries(Object.entries(takes(plan)).map(([key, one]) => [key, paced(one)])), b3: paced(take) });
    const from = LIPSYNC.speechAt - (3 / CANVAS.fps) * PACE;
    assert.ok(asked >= from + (PACE * timeline.segments.at(-1).frames) / CANVAS.fps, `${id}: ${asked} s covers the shot`);
  }
});

test('the closing clip keeps its old name when the whole shot asks fal for nothing more', () => {
  const plan = read({ ...raw(), presenter: { look: 'A woman in her thirties at a desk.', close: true } });
  const model = PRESENTER_MODELS.find((item) => item.id === 'heygen-turbo');
  const line = spokenLines(plan).find((item) => item.id === 'b3');
  const still = pieceKeys(plan, { has: () => false }).stillKey;
  for (const [said, whole] of [[2, false], [3.2, false], [4.6, true]]) {
    const take = { seconds: said + 0.2, words: evenWords(plan.beats[2].say, said) };
    assert.equal(filmsWhole(plan, line, take, model), whole, `${said} s`);
    const keys = pieceKeys(plan, { has: () => false, takes: { b3: take } });
    const voice = keys.voiceKeys.b3;
    assert.equal(keys.lipsyncKeys.b3, lipKey(model, still, voice, 0, { whole }), `${said} s: ${whole ? 'a new clip' : 'the same request, the same name'}`);
    if (!whole) assert.equal(lineSeconds(plan, line, take, model), lipsyncSeconds(take.seconds, model));
  }
});

test('a version’s fingerprint holds only what changes its picture: a direction no clip takes, a waist-up photo of the owner', () => {
  const motion = "On 'did best', raise the right hand.";
  const directed = (value) => {
    value.hooks[0].motion = motion;
    value.beats[2].motion = "On 'Start free', point down.";
    return value;
  };
  // The owner's clip (Sync 2 takes no direction), a typed opening (no clip at all), a close not said to the camera.
  const own = { clip: 'clip0123456789abcdef', close: true };
  for (const [what, value] of [
    ['a model that takes no direction', { ...raw(), presenter: own }],
    ['an opening with no clip', { ...raw(), hooks: [{ ...raw().hooks[0], style: 'typed' }, raw().hooks[1]] }],
    ['a close not said to the camera', { ...raw(), presenter: { look: 'A woman.' } }],
  ]) {
    const before = read(structuredClone(value));
    const after = read(directed(structuredClone(value)));
    if (what === 'a close not said to the camera') assert.equal(versionKey(after, 'h2'), versionKey(before, 'h2'), what);
    else assert.equal(versionKey(after, 'h1'), versionKey(before, 'h1'), what);
  }
  // HeyGen, the opening said to the camera: the direction reaches its clip, so the version is due.
  const heygen = { ...raw(), presenter: { look: 'A woman.', close: true } };
  assert.notEqual(versionKey(read(directed(structuredClone(heygen))), 'h1'), versionKey(read(structuredClone(heygen)), 'h1'));
  // A waist-up photo is only a generated presenter's: on the owner's clip it is not kept and changes nothing.
  const waist = read({ ...raw(), presenter: { ...own, frame: 'waist' } });
  assert.equal(waist.presenter.frame, undefined);
  assert.equal(versionKey(waist, 'h1'), versionKey(read({ ...raw(), presenter: own }), 'h1'));
});

test('no photo of the presenter is made when no clip is filmed from it', () => {
  const said = withHooks([
    { id: 'h1', say: 'Ask Claude which post did best.', show: 'Which post did best?', style: 'typed' },
    { id: 'h2', say: 'Your best post.', show: 'Your best post' },
  ]);
  assert.deepEqual(presenterLines(said, ['h1']), []);
  assert.ok(!firstJobs(said, ['h1']).some((job) => job.kind === 'still'));
  assert.ok(!estimateCost(said, { only: ['h1'] }).items.some((item) => item.kind === 'still'));
  // The face version needs it, and so does a close said to the camera after a typed opening.
  assert.ok(firstJobs(said, ['h2']).some((job) => job.kind === 'still'));
  const closing = withHooks([{ id: 'h1', say: 'Ask Claude which post did best.', show: 'Which post did best?', style: 'typed' }], { presenter: { look: 'A woman.', close: true } });
  assert.ok(firstJobs(closing, ['h1']).some((job) => job.kind === 'still'));
});

test('a card that says other words than the voice still slams them in one by one, never all at the end', () => {
  const said = evenWords('Ask Claude which of your Instagram posts did best.', 3.2);
  const times = slamTimes('Your best post, in one question', said, 3.58);
  assert.equal(times[0].at, 0);
  for (const [index, word] of times.slice(1).entries()) {
    assert.ok(word.at - times[index].at >= 0.06, `${word.text} lands after ${times[index].text}`);
    assert.ok(word.at - times[index].at <= 1, `${word.text} waits ${(word.at - times[index].at).toFixed(2)} s`);
  }
  assert.equal(new Set(times.map((word) => word.at)).size, times.length, 'no two land at once');
  // And its words sink slowly once in, so the card never sits still: every word moves.
  const plan = withHooks([{ id: 'h1', say: 'Ask Claude which of your Instagram posts did best.', show: 'Your best post, in one question', style: 'card' }]);
  const timeline = buildTimeline(plan, 'h1', takes(plan, 3.2));
  const card = buildAss(timeline).split('\n').filter((line) => line.includes(',Headline,') && line.split(',')[1].startsWith('0:00:0') && cs(line.split(',')[2]) <= timeline.segments[0].end * 100 + 2);
  assert.ok(card.length >= 6 && card.every((line) => line.includes('\\move(')), card.join('\n'));
});

test('a card never cuts a word in two, and boxes its answer even when the plan named none', () => {
  const plan = withHooks([{ id: 'h1', say: 'Is anything you post working? No idea.', show: 'Is anything you post working? No idea.', style: 'card' }]);
  const timeline = buildTimeline(plan, 'h1', takes(plan, 3.4));
  const drawn = buildAss(timeline)
    .split('\n')
    .filter((line) => line.includes(',Headline,'))
    .map((line) => line.slice(line.lastIndexOf('}') + 1));
  for (const word of 'Is anything you post working? No idea.'.split(' ')) assert.ok(drawn.includes(word), `“${word}” is drawn whole (${drawn.join(' | ')})`);
  const layout = layoutOf(timeline.segments[0], { notice: timeline.notice });
  assert.deepEqual(layout.headline.tokens.filter((token) => token.key).map((token) => token.text), ['No', 'idea.']);
  assert.equal(tailKey('Your best post, in one question'), 'one question');
  // A key the plan names for a card is looked for in the words it shows, not in the line said.
  const keyed = withHooks([{ id: 'h1', say: 'Ask Claude which of your posts did best.', show: 'Your best post, in one question', key: 'one question', style: 'card' }]);
  assert.equal(keyed.hooks[0].key, 'one question');
  assert.equal(read(editPlan({ ...raw(), hooks: [{ id: 'h1', say: 'Ask Claude.', show: 'Your best post, in one question', style: 'card' }] }, { hook: { id: 'h1', key: 'best post' } }, footage)).hooks[0].key, 'best post');
});

test('a typed question stays inside its bubble: a long address is cut, an emoji is typed whole, a script with no spaces is typed', () => {
  for (const ask of ['Open app.upload-post.com/analytics-dashboard and ask', 'Which post did best? 🚀🚀', '哪个帖子的表现最好，为什么？请告诉我']) {
    const plan = withHooks([{ id: 'h1', say: 'Ask Claude.', show: 'Ask', style: 'typed', ask }]);
    const timeline = buildTimeline(plan, 'h1', takes(plan, 3.4));
    const segment = timeline.segments[0];
    const layout = layoutOf(segment, { notice: timeline.notice });
    const lines = buildAss(timeline).split('\n').filter((line) => line.startsWith('Dialogue: 5,') && line.includes(',Headline,'));
    for (const line of lines) {
      const x = Number(/\\pos\(([-\d.]+),/.exec(line)[1]);
      const body = line.slice(line.lastIndexOf('}') + 1);
      assert.ok(x + textWidth(body, layout.ask.em) <= layout.bubble.x + layout.bubble.w - LOOK.typed.bubble.padX + 1, `“${body}” runs past the bubble`);
      assert.ok(!/[\uD800-\uDBFF]$/.test(body), `“${body}” ends in half a character`);
    }
    // The last step shows the whole question, line after line.
    const end = cs(lines.map((line) => line.split(',')[2]).sort().at(-1));
    const last = lines.filter((line) => cs(line.split(',')[2]) === end).map((line) => line.slice(line.lastIndexOf('}') + 1));
    assert.equal(last.join('').replace(/\s/g, ''), cleanText(ask).replace(/\s/g, ''), ask);
    assert.ok(segment.open.typing.length > 4, `${ask}: typed letter by letter`);
  }
  // With no question of its own, the headline or the line is typed, cut like one.
  const long = withHooks([{ id: 'h1', say: 'You keep posting every single day and never really know which of your posts did best or why it worked.', style: 'typed' }]);
  const open = buildTimeline(long, 'h1', takes(long, 5)).segments[0].open;
  assert.ok(open.ask.length <= 70 && open.ask.endsWith('…') && !/\s…$/.test(open.ask), open.ask);
  assert.equal(shorten('Scrolling through insights screens for an hour', 32), 'Scrolling through insights…');
});

test('under a typed question only the words it does not say are captioned, each when it is said', () => {
  const said = evenWords('Ask Claude which of your Instagram posts did best this month.', 4);
  assert.deepEqual(restOfLine(said, 'Which of my Instagram posts did best this month?').map((word) => word.text), ['Ask', 'Claude']);
  assert.deepEqual(restOfLine(evenWords('Let it tell you which post did best.', 3), 'Which post did best?').map((word) => word.text), ['Let', 'it', 'tell', 'you']);
  // The line says the question first: its other words are not under the bubble from frame 0.
  const plan = resultSecond([{ id: 'h1', say: 'Which post did best? Let Claude tell you.', show: 'Ask', style: 'typed', ask: 'Which post did best?' }]);
  const timeline = buildTimeline(plan, 'h1', takes(plan, 3.4));
  const segment = timeline.segments[0];
  const first = segment.open.rest[0];
  assert.equal(first.text, 'Let');
  const captions = buildAss(timeline).split('\n').filter((line) => line.includes(',Caption,') && cs(line.split(',')[1]) < segment.end * 100);
  assert.ok(captions.length);
  for (const line of captions) assert.ok(cs(line.split(',')[1]) >= Math.floor((first.start - 0.06) * 100), `${line} starts before “Let” is said`);
});

test('the text drawn for a style is cut on a word and read by the competitor checks', () => {
  const plan = withHooks([{ id: 'h1', say: 'Ask one question instead.', show: 'One question', style: 'compare', before: ['Paying Rival for reports', 'Cross-referencing engagement data'] }]);
  assert.deepEqual(plan.hooks[0].before, ['Paying Rival for reports', 'Cross-referencing engagement…']);
  const { warnings } = resolveModel(plan, null, { competitors: [normalizeCompetitor({ name: 'Rival', url: 'https://rival.example', status: 'confirmed' })] });
  assert.ok(warnings.some((warning) => /Rival.*old way of opening 1/.test(warning)), warnings.join(' | '));
});

test('a style that cannot be built falls back to the lead or over the plan gave beside it', () => {
  const plan = withHooks([
    { id: 'h1', say: 'Ask Claude.', style: 'card', lead: 'b1' },
    { id: 'h2', say: 'Ask Claude.', style: 'compare', over: 'b2' },
    { id: 'h3', say: 'Ask Claude.', show: 'Ask', style: 'card', lead: 'b1' },
  ]);
  assert.deepEqual(plan.hooks.map((hook) => openingStyle(plan, hook)), ['result', 'screen', 'card']);
  assert.equal(plan.hooks[2].lead, undefined, 'a style that is built is the opening’s one look');
  // Clearing a style from the panel with every field sent empty.
  const typed = { ...raw(), hooks: [{ id: 'h1', say: 'Ask Claude.', show: 'Ask', style: 'typed', ask: 'Which post?' }] };
  const cleared = editPlan(typed, { hook: { id: 'h1', style: null, ask: null, answer: null, kicker: null, with: null, before: null } }, footage);
  assert.equal(cleared.hooks[0].style, undefined);
  assert.equal(cleared.hooks[0].ask, undefined);
});

test('a split frames the measured face where the look puts it, enlarging a face that sits high', () => {
  // A face lower than the point: the clip is cut higher, at its own size.
  const low = splitFrame({ x: 540, y: 700 });
  assert.deepEqual([low.scale, low.x, low.y], [1, 0, 700 - LOOK.split.face]);
  // A waist-up presenter, the face high: enlarged about the face, which lands at the point and in the middle.
  const high = splitFrame({ x: 500, y: 420 });
  assert.ok(high.scale > 1);
  assert.ok(Math.abs(420 * (high.w / CANVAS.width) - high.y - LOOK.split.face) <= 1);
  assert.ok(Math.abs(500 * (high.w / CANVAS.width) - high.x - CANVAS.width / 2) <= 1);
  assert.ok(high.x >= 0 && high.x + CANVAS.width <= high.w && high.y + LOOK.split.person <= high.h);
  // Not trusted, far from any face: the look's own point.
  assert.deepEqual(splitFrame({ x: 40, y: 1800 }), splitFrame(null));
});

test('an opening does not raise the recording of the shot that follows it, and a raised band keeps room to be read', () => {
  const next = withHooks([{ id: 'h1', say: 'Ask Claude which post did best.', show: 'Which post?', style: 'typed' }]);
  const timeline = buildTimeline(next, 'h1', takes(next));
  assert.equal(timeline.segments[0].open.band, undefined);
  assert.ok(layoutOf(timeline.segments[0], { notice: timeline.notice }).answer, 'the answer pops instead');
  const later = resultSecond([
    { id: 'h1', say: 'Ask one question instead.', show: 'One question', style: 'compare', before: ['Open every post', 'Copy the numbers', 'Guess which one worked'] },
    { id: 'h2', say: 'Ask Claude which of your posts did best this month.', show: 'Which post?', style: 'split' },
  ]);
  for (const id of ['h1', 'h2']) {
    const one = buildTimeline(later, id, takes(later));
    const layout = layoutOf(one.segments[0], { notice: one.notice });
    assert.ok(layout.band !== null && LOOK.band.bottom - (layout.band + LOOK.band.window) >= 200, `${id}: a window of ${LOOK.band.bottom - (layout.band + LOOK.band.window)} px`);
  }
});
