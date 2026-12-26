import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DRAFT,
  PACE,
  guessSeconds,
  MUSIC,
  buildAss,
  buildTimeline,
  STAND_IN,
  draftMark,
  draftStandIn,
  draftTakes,
  editPlan,
  estimateCost,
  evenWords,
  firstJobs,
  jobKey,
  normalizePlan,
  pieceKeys,
  reviewPlan,
  soundOf,
  versionKey,
  voicePace,
  words,
} from '../server/creative.mjs';
import { LEVEL, MUSIC_MODELS, mixBounds, nextGain } from '../server/sound.mjs';

// Stage I3: the plan's sound (its music model and its effects), what each bed costs, and the draft's pure parts.

const footage = [{ name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true }];
const raw = (more = {}) => ({
  language: 'en',
  voice: { name: 'Liam' },
  hooks: [
    { id: 'h1', say: 'Your agent wrote the post. Watch it publish.', show: 'Watch it publish' },
    { id: 'h2', say: 'One prompt. Three networks.', show: 'One prompt' },
  ],
  beats: [
    { say: 'Paste one link.', show: 'Step 1', visual: { kind: 'footage', file: 'demo.mp4', from: 4, to: 12 } },
    { say: 'Start free at acme.com.', visual: { kind: 'card', title: 'Acme', line: 'Free plan', url: 'acme.com' } },
  ],
  ...more,
});
const plan = (more) => normalizePlan(raw(more), footage).plan;
const [mureka, eleven] = MUSIC_MODELS;

test('a stored plan version is kept as it is and never raised; none stays none', () => {
  assert.equal(plan().version, undefined, 'the planner writes the version, never the reading of a plan');
  assert.equal(plan({ version: 1 }).version, 1);
  assert.equal(plan({ version: 2 }).version, 2);
  assert.equal(plan({ version: 'two' }).version, undefined);
  assert.equal(plan({ version: '2' }).version, 2, 'a version written as a string of digits is the same version');
  assert.equal(plan({ version: 1.5 }).version, undefined);
  // Read again, a plan says the same.
  assert.equal(normalizePlan(plan({ version: 2 }), footage).plan.version, 2);
});

test('a plan saved before the choice keeps its Eleven Music bed and its key; a new plan asks Mureka', () => {
  const old = plan({ version: 1 });
  const job = firstJobs(old).find((item) => item.kind === 'music');
  assert.equal(job.endpoint, eleven.endpoint);
  assert.equal(job.model, 'elevenlabs');
  // The request of before, byte for byte: the key of a bed already paid for.
  const before = { prompt: `${old.music.prompt} Instrumental only, no vocals.`, music_length_ms: 36_000, force_instrumental: true, output_format: 'mp3_44100_192' };
  assert.equal(job.key, jobKey('elevenlabs/music/v2.5', before));
  // Another take of an old plan was asked with a seed, and keeps that name; a new plan's is asked in words.
  const retake = firstJobs({ ...old, takes: { music: 2 } }).find((item) => item.kind === 'music');
  assert.equal(retake.key, jobKey('elevenlabs/music/v2.5', { ...before, seed: 9002 }));
  // That seeded name is kept only to find a bed already paid for. A take of an old plan not made yet is asked as the
  // card accepts, in words: never paid for with a seed the endpoint ignores.
  const seededKey = jobKey('elevenlabs/music/v2.5', { ...before, seed: 9002 });
  const onDisk = pieceKeys({ ...old, takes: { music: 2 } }, { has: () => false, hasMusic: (key) => key === seededKey }).jobs.find((item) => item.kind === 'music');
  assert.equal(onDisk.key, seededKey);
  assert.equal(onDisk.input.seed, 9002);
  const notYet = pieceKeys({ ...old, takes: { music: 3 } }, { has: () => false, hasMusic: () => false }).jobs.find((item) => item.kind === 'music');
  assert.equal(notYet.input.seed, undefined, 'a new take of an old plan carries no seed');
  assert.equal(notYet.input.prompt, `${old.music.prompt} Instrumental only, no vocals. Take 4.`);
  assert.equal(notYet.input.music_length_ms, 36_000);
  const chosen = { ...plan({ version: 2 }), music: { prompt: old.music.prompt, model: 'elevenlabs' }, takes: { music: 2 } };
  const asked = firstJobs(chosen).find((item) => item.kind === 'music');
  assert.equal(asked.input.seed, undefined, 'never a seed the endpoint ignores');
  assert.match(asked.input.prompt, /Take 3\.$/);

  const fresh = plan({ version: 2 });
  const bed = firstJobs(fresh).find((item) => item.kind === 'music');
  assert.equal(bed.endpoint, mureka.endpoint);
  assert.deepEqual(bed.input, { prompt: fresh.music.prompt });
  assert.equal(bed.key, jobKey(mureka.endpoint, { prompt: fresh.music.prompt }));
});

test('the estimate says what fal bills for the bed of each model', () => {
  const music = (value, prices = {}) => estimateCost(value, { prices }).items.find((item) => item.kind === 'music').usd;
  assert.equal(music(plan({ version: 1 })), 0.6, 'Eleven Music: every started minute, a 36 s bed is a whole one');
  assert.equal(music(plan({ version: 2 })), 0.045, 'Mureka: one price a track');
  assert.equal(music(plan({ version: 2 }), { [mureka.endpoint]: { price: 0.005, unit: 'units' } }), 0.045, 'its unit price is not a track');
  assert.equal(music(plan({ version: 2 }), { [mureka.endpoint]: { estimate: 0.05 } }), 0.05, "fal's own estimate wins");
  assert.equal(MUSIC.seconds, 36);
});

test('the music model and the effects are written only when they differ from the usual, and change the fingerprint', () => {
  const old = plan({ version: 1 });
  assert.equal(plan({ version: 1, music: { prompt: 'Soft house.', model: 'elevenlabs' } }).music.model, undefined, 'the usual one is not written');
  assert.equal(plan({ version: 1, music: { prompt: 'Soft house.', model: 'mureka' } }).music.model, 'mureka');
  assert.equal(plan({ version: 1, music: { prompt: 'Soft house.', model: 'nobody' } }).music.model, undefined);
  assert.deepEqual(plan({ sound: { effects: false } }).sound, { effects: false });
  assert.equal(plan({ sound: { effects: true } }).sound, undefined);
  assert.deepEqual(soundOf(old), { effects: true, music: 'elevenlabs' });
  assert.deepEqual(soundOf({ ...old, music: null }), { effects: true, music: null });

  const key = versionKey(old, 'h1');
  assert.notEqual(versionKey({ ...old, sound: { effects: false } }, 'h1'), key, 'effects off is another cut');
  assert.notEqual(versionKey({ ...old, music: { ...old.music, model: 'mureka' } }, 'h1'), key, 'another model is another bed');
  assert.equal(versionKey(normalizePlan(old, footage).plan, 'h1'), key);
});

test('the owner switches the effects and picks the music model', () => {
  const stored = raw({ version: 1 });
  const off = editPlan(stored, { sound: { effects: false } }, footage);
  assert.deepEqual(off.sound, { effects: false });
  assert.equal(editPlan(off, { sound: { effects: true } }, footage).sound, undefined);
  const picked = editPlan(stored, { music: { model: 'mureka' } }, footage);
  assert.equal(picked.music.model, 'mureka');
  assert.equal(editPlan(picked, { music: { model: null } }, footage).music.model, undefined, 'back to the usual one, not written');
  assert.equal(editPlan(picked, { music: { model: 'elevenlabs' } }, footage).music.model, undefined, 'the usual one of an old plan');
  assert.throws(() => editPlan(stored, { music: { model: 'suno' } }, footage), /music model is one of mureka, elevenlabs/);
  assert.equal(editPlan(raw({ version: 2 }), { music: { model: 'elevenlabs' } }, footage).music.model, 'elevenlabs');
});

test('the checks before paying reach the page with the plan review, once each', () => {
  const value = plan();
  const checks = [
    { id: 'absolute', level: 'fail', shot: 'h1', what: 'Opening 1 says “best”.', fix: 'Drop “best”.' },
    { id: 'absolute', level: 'fail', shot: 'h1', what: 'Opening 1 says “best”.', fix: 'Drop “best”.' },
    { id: 'long-show', level: 'warn', shot: 'h2', what: 'Too many words on screen.', fix: 'Cut it to 5 words.' },
    { id: 'unchecked', level: 'warn', shot: null, what: 'Said by the review already.', fix: '' },
  ];
  const advice = reviewPlan(value, { checks });
  const added = advice.filter((item) => item.id.startsWith('check-'));
  assert.deepEqual(added, [
    { id: 'check-absolute-h1', text: 'Opening 1 says “best”.', wish: 'Opening 1: drop “best”.', level: 'fail' },
    { id: 'check-long-show-h2', text: 'Too many words on screen.', wish: 'Cut it to 5 words.', level: 'warn' },
  ]);
  assert.ok(advice.some((item) => item.id === 'unchecked'), 'the review says it in its own words');
  assert.deepEqual(reviewPlan(value), reviewPlan(value, { checks: [] }));
});

test('a draft times a line with no take yet at 2.6 words a second, and keeps the takes it has', () => {
  const value = plan();
  const take = { seconds: 1.5, words: evenWords('Paste one link.', 1.5) };
  const { takes, silent } = draftTakes(value, 'h1', { b1: take });
  assert.deepEqual(silent, ['h1', 'b2']);
  assert.equal(takes.b1, take);
  // At the pace of the voice, as the take it has shows it (notes I11 2).
  assert.ok(Math.abs(takes.h1.seconds - guessSeconds(value.hooks[0].say, voicePace(value, { b1: take })) / PACE) < 1e-9, 'a silent line lasts what its take is expected to');
  assert.equal(takes.h1.silent, true);
  assert.deepEqual(takes.h1.words.map((word) => word.text), words(value.hooks[0].say));
  // The draft's timeline is cut from those takes like any other.
  const timeline = buildTimeline(value, 'h1', takes);
  assert.ok(timeline.seconds > 0);
  assert.throws(() => draftTakes(value, 'h9'), /Unknown opening/);
});

test('the DRAFT mark sits at the top right for the whole cut, above everything', () => {
  const [pill, word] = draftMark(24.4);
  assert.match(pill, /^Dialogue: 30,0:00:00\.00,0:00:24\.4\d,Shape,/);
  assert.match(word, /,Label,,0,0,0,,\{\\an7\\pos\(\d+,\d+\)/);
  assert.ok(word.endsWith('}DRAFT'));
  const x = Number(/\\pos\((\d+),/.exec(pill)[1]);
  assert.ok(x > 700 && x < 1080, 'at the right');
  assert.match(pill, /\\bord3\\3c&HFFFFFF&/, 'outlined in white, so it shows on an ink half');
  // It is added to the script of a version as it is: a valid event line among the others.
  const value = plan();
  const takes = draftTakes(value, 'h1').takes;
  const script = buildAss(buildTimeline(value, 'h1', takes));
  assert.ok(script.includes('[Events]'));
});

test('the gain that brings a sound to its loudness follows what each step really bought', () => {
  assert.equal(nextGain([], -14), null);
  assert.equal(nextGain([{ gain: 0, measured: -14.1 }], -14), null, 'within 0.2 LU is there');
  assert.equal(nextGain([{ gain: 0, measured: -20 }], -14), 6, 'the first step: all of what is missing');
  // A limiter that took back a third of the step: the next one is larger, by the line through both tries.
  assert.equal(nextGain([{ gain: 0, measured: -20 }, { gain: 6, measured: -16 }], -14), 9);
  // Never past the bounds, and never a step a quarter as effective is followed further.
  assert.equal(nextGain([{ gain: 0, measured: -60 }], -14), 24);
  assert.equal(nextGain([{ gain: 0, measured: -20 }, { gain: 6, measured: -19.9 }], -14), 24, 'a quarter at least: 6 + 5.9 x 4, held at 24');
  assert.equal(nextGain([{ gain: 0, measured: -20 }, { gain: 6, measured: -18.5 }], -14), 24);
  assert.equal(nextGain([{ gain: 0, measured: -20 }, { gain: 4, measured: -16 }], -14), 6, 'a step that bought all it asked is followed as it is');
  assert.equal(nextGain([{ gain: 0, measured: -2 }], -14), -12);
});

test('the finished mix is moved a dB or two at most, and not at all when no line is heard', () => {
  // A draft with no take yet: the bed alone (-28.8 LUFS) or the effects alone were pushed up to the voice's -14.
  assert.equal(mixBounds(false), null, 'nothing heard, nothing to level the mix to');
  const bounds = mixBounds(true);
  assert.deepEqual(bounds, { least: -LEVEL.mix, most: LEVEL.mix });
  assert.equal(nextGain([{ gain: 0, measured: -28.8 }], -14, bounds), LEVEL.mix, 'a mix far from the target is not chased');
  assert.equal(nextGain([{ gain: 0, measured: -14.9 }], -14, bounds), 0.9, 'what the bed and the effects add is evened out');
});

test('a draft with no photo of the presenter yet shows a figure that says so, not a blank slab', () => {
  const script = draftStandIn(8);
  assert.ok(script.startsWith('[Script Info]'));
  const events = script.split('\n').filter((line) => line.startsWith('Dialogue:'));
  assert.equal(events.length, 3 + STAND_IN.line.length, 'a head with its name, a body and its words');
  assert.ok(events.some((line) => line.endsWith(`}${STAND_IN.name}`)), 'named on the head, which a split shows alone');
  assert.ok(events.every((line) => /^Dialogue: \d,0:00:00\.00,0:00:07\.9\d,Shape,/.test(line)), 'from the first frame to the last');
  assert.ok(script.includes('The presenter') && script.includes('is filmed when you pay'));
  // The head is where a face is looked for, so the window and the split frame it as they will frame the person.
  const [hx, hy] = /\\pos\((\d+),(\d+)\)/.exec(events[0]).slice(1).map(Number);
  assert.equal(hx + STAND_IN.head / 2, 540);
  assert.equal(hy + STAND_IN.head / 2, 630);
});
