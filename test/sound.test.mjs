import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-sound-test-'));
process.env.OPENADSTUDIO_HOME = dir;
// No video tools on purpose: these tests are about the numbers and the text handed to ffmpeg. The last one brings
// a stand-in script, never ffmpeg itself.
process.env.OPENADSTUDIO_FFMPEG = join(dir, 'no-ffmpeg');
process.env.OPENADSTUDIO_FFPROBE = join(dir, 'no-ffprobe');

const sound = await import('../server/sound.mjs');
const creative = await import('../server/creative.mjs');
const { videoTools } = await import('../server/media.mjs');

after(() => rmSync(dir, { recursive: true, force: true }));

/** An ffmpeg expression of `t` as a JavaScript function: the duck uses only what both languages write alike. */
const evaluate = (text) => {
  const run = new Function('t', 'pow', 'max', 'min', 'clip', `return ${text};`);
  return (t) => run(t, Math.pow, Math.max, Math.min, (value, low, high) => Math.min(high, Math.max(low, value)));
};
const near = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message ?? ''} ${actual} is not ${expected}`);

/** Per-second levels of a Mureka V9 track made on 9 Dec 2026 (178 s, a quieter introduction of about 10 s), as readLevels read them. */
const MUREKA = [
  -15.4, -24.9, -20.2, -22.6, -18.4, -17.6, -23.6, -18.8, -20, -18.2, -15.5, -15, -14.1, -17.7, -13.6, -14.4, -16.5, -15.1, -15.3, -13.2, -14.4, -15.6, -15.6, -14.9, -14.7,
  -13.8, -17, -14.5, -15.5, -17.5, -16.6, -13.7, -13.7, -14.3, -15.5, -14.1, -13.9, -14, -14.6, -14.4, -13.2, -13.8, -14.5, -14.7, -15.9, -13.4, -13.2, -15, -14.6, -18.2,
  -20, -13.8, -14, -13.9, -14.1, -14.2, -13.3, -15.7, -13.2, -14.3, -13.7, -13.1, -15, -12.6, -14, -15.1, -14.1, -13.7, -13.5, -15.5, -16.5, -19.9, -16.7, -17.2, -16.7,
  -18.3, -15.9, -16.5, -18, -16.7, -20.1, -21.4, -17.6, -17.4, -17.1, -16.9, -17.1, -16.3, -17.2, -17, -20.4, -20.3, -16.9, -17.9, -15.2, -14.2, -15.9, -13.1, -13.1, -13.1,
  -15.2, -18.2, -17.8, -13.3, -13.4, -13.5, -15.5, -13, -13.1, -15.1, -13.4, -18.5, -16.5, -14.3, -14.1, -14, -13.9, -13.7, -13, -13.7, -14.2, -13.2, -11.8, -12.6, -14.4,
  -13.2, -12.4, -14.1, -13, -16.9, -19, -18.7, -17.1, -13.9, -13.8, -12.6, -13, -13.3, -12.7, -13.9, -12.9, -13, -13.6, -11.9, -13.2, -13.8, -13.4, -12.4, -12.6, -12.5,
  -13.9, -13.4, -14.2, -14.7, -14.3, -14, -12.9, -12.7, -14.8, -13.1, -13.3, -12.8, -13.4, -11.7, -11.5, -15.1, -17, -15.8, -17.6, -14, -14.9, -15.4, -16.3, -14.8, -12.7,
  -13.9, -16,
];

test('the music costs what fal bills: one price a track for Mureka, every started minute for Eleven Music', () => {
  const [mureka, eleven] = sound.MUSIC_MODELS;
  assert.equal(mureka.id, 'mureka', 'Mureka is the usual one');
  assert.equal(sound.musicCostOf(mureka, 36), 0.045);
  assert.equal(sound.musicCostOf('mureka', 178, { [mureka.endpoint]: { price: 0.005, unit: 'units' } }), 0.045, "fal's unit price is not the price of a track");
  assert.equal(sound.musicCostOf('mureka', 36, { [mureka.endpoint]: { price: 0.005, unit: 'units', estimate: 0.05 } }), 0.05, "fal's own estimate of the request counts when it is higher");
  // fal's estimate may work out a unit ($0.005) or a share of a minute (36/60 x $0.60): it never brings the bill under
  // the card, or a cap of $0 would let a paid bed through and the spend record would book less than fal bills.
  assert.equal(sound.musicCostOf('mureka', 36, { [mureka.endpoint]: { price: 0.005, unit: 'units', estimate: 0.005 } }), 0.045);
  assert.equal(sound.musicCostOf('elevenlabs', 36, { [eleven.endpoint]: { price: 0.6, estimate: 0.36 } }), 0.6);
  assert.equal(sound.musicCostOf('elevenlabs', 36, { [eleven.endpoint]: { estimate: 0.9 } }), 0.9);
  // An estimate or a price of nothing, or less, is a mistake in the answer, not a free bed.
  assert.equal(sound.musicCostOf('mureka', 36, { [mureka.endpoint]: { estimate: 0 } }), 0.045);
  assert.equal(sound.musicCostOf('mureka', 36, { [mureka.endpoint]: { estimate: -1 } }), 0.045);
  assert.equal(sound.musicCostOf('elevenlabs', 36, { [eleven.endpoint]: { price: 0 } }), 0.6);
  // The bed used to be shown as 36 s of a minute price ($0.36) and is billed as the whole minute. Eleven Music is
  // always asked for 36 s, so that is the bill however long the ad is: a longer ad loops the bed.
  assert.equal(eleven.input('x').music_length_ms, eleven.seconds * 1000);
  assert.equal(sound.musicCostOf(eleven, 36), 0.6);
  assert.equal(sound.musicCostOf('elevenlabs', 61), 0.6);
  assert.equal(sound.musicCostOf('elevenlabs', undefined), 0.6);
  assert.equal(sound.musicCostOf('elevenlabs', 36, { [eleven.endpoint]: { price: 0.5, unit: 'minute' } }), 0.5, "fal's listed minute price");
  // A minute model asked for the length of the ad pays every minute it starts.
  const toLength = { ...eleven, id: 'to-length', seconds: null };
  assert.equal(sound.musicCostOf(toLength, 60), 0.6);
  assert.equal(sound.musicCostOf(toLength, 61), 1.2);
  assert.equal(sound.musicCostOf(toLength, 150), 1.8);
  assert.equal(sound.musicCostOf(toLength, undefined), 0.6, 'at least one minute');
  assert.throws(() => sound.musicCostOf('suno', 36), /Unknown music model/);
});

test('Eleven Music is asked exactly as before, so a bed already made keeps its key; another take changes the words, not the seed', () => {
  const plan = { music: { prompt: 'Soft lo-fi, 90 BPM.' }, takes: {} };
  const [mureka, eleven] = sound.MUSIC_MODELS;
  assert.deepEqual(eleven.input(plan.music.prompt), creative.musicInput(plan));
  assert.equal(creative.jobKey(eleven.endpoint, eleven.input(plan.music.prompt)), creative.jobKey(creative.MODELS.music, creative.musicInput(plan)));
  const second = eleven.input(plan.music.prompt, 1);
  assert.equal(second.seed, undefined, 'the endpoint takes a seed only with a composition plan');
  assert.equal(second.prompt, 'Soft lo-fi, 90 BPM. Instrumental only, no vocals. Take 2.');
  assert.equal(second.music_length_ms, 36_000);
  assert.notEqual(creative.jobKey(eleven.endpoint, second), creative.jobKey(eleven.endpoint, eleven.input(plan.music.prompt, 2)), 'each take is a piece of its own');
  // Mureka takes the words and nothing else.
  assert.deepEqual(mureka.input(plan.music.prompt), { prompt: 'Soft lo-fi, 90 BPM.' });
  assert.deepEqual(mureka.input(plan.music.prompt, 2), { prompt: 'Soft lo-fi, 90 BPM. Take 3.' });
  assert.equal(mureka.intro, true, 'its track opens on an introduction to skip');
  assert.equal(eleven.intro, false, 'the Eleven Music bed keeps starting at 0');

  // A plan written since the choice exists (version 2) names a model only when it is not the usual one.
  const fresh = { version: sound.MUSIC_CHOICE_VERSION, music: { prompt: 'x' } };
  assert.equal(sound.musicModel(fresh).id, 'mureka');
  assert.equal(sound.musicModel({ ...fresh, music: { prompt: 'x', model: 'elevenlabs' } }).id, 'elevenlabs');
  assert.equal(sound.musicModel({ ...fresh, music: { prompt: 'x', model: 'suno' } }).id, 'mureka');
  assert.equal(sound.usualMusicModel(fresh).id, 'mureka');
});

test('a plan saved before the music model could be chosen keeps its Eleven Music bed, under the key it has', () => {
  // Every plan saved before names no model, and Eleven Music made its bed. Read as Mureka, each would pay for a new
  // bed and sound different; the free recut of the test data would be refused for costing money.
  const saved = { version: 1, generated_at: '2026-12-08T20:30:00Z', language: 'en', voice: { name: 'Liam' }, music: { prompt: 'Mellow lo-fi, 95 BPM.' }, hooks: [{ say: 'Which of your posts did best?' }], beats: [{ say: 'Ask it.', visual: { kind: 'card', show: 'Ask' } }] };
  for (const plan of [saved, { ...saved, version: undefined }, creative.normalizePlan(saved, []).plan]) {
    const model = sound.musicModel(plan);
    assert.equal(model.id, 'elevenlabs');
    assert.equal(sound.usualMusicModel(plan).id, 'elevenlabs');
    assert.equal(creative.jobKey(model.endpoint, model.input(plan.music.prompt)), creative.jobKey(creative.MODELS.music, creative.musicInput(plan)), 'the bed it already has');
  }
  // Its owner can still move it to Mureka by naming it.
  assert.equal(sound.musicModel({ ...saved, music: { prompt: 'x', model: 'mureka' } }).id, 'mureka');
  assert.equal(sound.musicModel(null).id, 'elevenlabs');
});

test('the bed goes 12 dB down under each line and comes back between lines', () => {
  const lines = [
    { from: 1, to: 2 },
    { from: 3, to: 4.5 },
  ];
  const text = sound.duckExpression(lines);
  assert.equal(text, 'pow(10,-12/20*max(clip(min((t-0.880)/0.12,(2.300-t)/0.3),0,1),clip(min((t-2.880)/0.12,(4.800-t)/0.3),0,1)))');
  const gain = evaluate(text);
  // Worked by hand: fully down is 10^(-12/20) = 0.2512; half way along a ramp is -6 dB, 10^(-6/20) = 0.5012.
  near(gain(0.5), 1, 1e-9, 'before the first line');
  near(gain(0.88), 1, 1e-9, 'the ramp starts 0.12 s before the line');
  near(gain(0.94), 0.5012, 1e-3, 'half way down');
  near(gain(1), 0.2512, 1e-3, 'down when the first word starts');
  near(gain(1.7), 0.2512, 1e-3, 'held under the line');
  near(gain(2), 0.2512, 1e-3, 'still down on the last word');
  near(gain(2.15), 0.5012, 1e-3, 'half way back, 0.15 s after it');
  near(gain(2.5), 1, 1e-9, 'up between the lines');
  near(gain(4), 0.2512, 1e-3, 'under the second line');
  near(gain(5), 1, 1e-9, 'after it');
  assert.equal(sound.duckExpression([]), '1', 'no line, no duck');
  assert.equal(sound.duckExpression(null), '1');

  // Lines closer than the ramps share the dip. 0.2 s apart, the way up ((2.3 - t) / 0.3) meets the way down
  // ((t - 2.08) / 0.12) at t = 0.9 / 0.42 = 2.1429 s, 52.4 % of the way down: the bed tops out at -6.29 dB.
  const close = evaluate(sound.duckExpression([{ from: 1, to: 2 }, { from: 2.2, to: 3 }]));
  const crossing = 0.9 / 0.42;
  near(20 * Math.log10(close(crossing)), -6.286, 0.001, 'the top of the shared dip');
  assert.ok(close(crossing - 0.01) < close(crossing) && close(crossing + 0.01) < close(crossing), 'lower on either side of it');
  // A line from the very start, another depth, three lines (a balanced tree of max).
  const early = sound.duckExpression([{ from: 0.05, to: 1 }], { depth: 6 });
  assert.match(early, /\(t\+0\.070\)/);
  near(evaluate(early)(0.5), 0.5012, 1e-3, '6 dB down');
  const three = sound.duckExpression([{ from: 1, to: 2 }, { from: 3, to: 4 }, { from: 5, to: 6 }]);
  assert.equal((three.match(/max\(/g) ?? []).length, 2);
  near(evaluate(three)(5.5), 0.2512, 1e-3);
  near(evaluate(three)(4.6), 1, 1e-9);
});

test('effects come from what the segments ask, plus a whoosh into the first shot; crowded ones and the last second are left out', () => {
  const timeline = {
    seconds: 10,
    segments: [
      { id: 'h1', start: 0, end: 3, events: [{ at: 1, kind: 'key' }, { at: 1.1, kind: 'key' }, { at: 1.35, kind: 'key' }] },
      { id: 'b1', start: 3, end: 6, events: [{ at: 3.1, kind: 'pop' }, { at: 4, kind: 'tick' }, { at: 4.2, kind: 'whoosh' }, { at: 5, kind: 'boom' }, { at: Number.NaN, kind: 'pop' }] },
      { id: 'b2', start: 6, end: 10, events: [{ at: 7.5, kind: 'rise' }, { at: 8.86, kind: 'pop' }, { at: 9.2, kind: 'tick' }] },
    ],
  };
  assert.deepEqual(sound.soundEvents(timeline), [
    { at: 1, kind: 'key' },
    // 1.1 is 0.1 s after the key before it.
    { at: 1.35, kind: 'key' },
    // The cut into the first shot is at 3.0: the whoosh starts 0.2 s before, so it is brightest on the cut.
    { at: 2.8, kind: 'whoosh' },
    { at: 3.1, kind: 'pop' },
    { at: 4, kind: 'tick' },
    // The whoosh at 4.2 is 0.2 s after the tick; 'boom' is no effect; NaN is no time.
    { at: 7.5, kind: 'rise' },
    // The pop lasts 0.14 s: it ends on 9.0, as the last second starts.
    { at: 8.86, kind: 'pop' },
    // 9.2 is in the last second.
  ]);
  // Nothing sounds in the last second: an effect that starts before it but is still going is left out. A rise at 8.6
  // would play its loudest moment at 9.4, a whoosh at 8.95 until 9.41, a pop at 8.9 until 9.04.
  assert.deepEqual(sound.soundEvents({ seconds: 10, segments: [{ start: 0, events: [{ at: 8.6, kind: 'rise' }, { at: 8.95, kind: 'whoosh' }] }] }), []);
  for (const [kind, effect] of Object.entries(sound.EFFECTS)) {
    const at = Math.round((9 - effect.seconds) * 1000) / 1000;
    assert.deepEqual(sound.soundEvents({ seconds: 10, segments: [{ start: 0, events: [{ at, kind }] }] }), [{ at, kind }], `a ${kind} that ends on 9.0`);
    assert.deepEqual(sound.soundEvents({ seconds: 10, segments: [{ start: 0, events: [{ at: at + 0.01, kind }] }] }), [], `a ${kind} that ends at 9.01`);
  }
  // Exactly 0.25 s apart is not too close; one segment has no cut; nothing before the start.
  assert.deepEqual(sound.soundEvents({ seconds: 5, segments: [{ start: 0, events: [{ at: 1, kind: 'pop' }, { at: 1.25, kind: 'tick' }, { at: -0.1, kind: 'pop' }] }] }), [
    { at: 1, kind: 'pop' },
    { at: 1.25, kind: 'tick' },
  ]);
  // The spacing is measured from the effect kept before, not from one left out: 1.3 is 0.1 s after the tick at 1.2,
  // which is too close to the pop and goes, and 0.3 s after the pop.
  assert.deepEqual(sound.soundEvents({ seconds: 5, segments: [{ start: 0, events: [{ at: 1, kind: 'pop' }, { at: 1.2, kind: 'tick' }, { at: 1.3, kind: 'tick' }] }] }), [
    { at: 1, kind: 'pop' },
    { at: 1.3, kind: 'tick' },
  ]);
  // Times come back to the millisecond and the spacing is judged on those: 1.2498 - 0.9996 is 0.2502.
  assert.deepEqual(sound.soundEvents({ seconds: 5, segments: [{ start: 0, events: [{ at: 0.9996, kind: 'pop' }, { at: 1.2498, kind: 'tick' }] }] }), [
    { at: 1, kind: 'pop' },
    { at: 1.25, kind: 'tick' },
  ]);
  // A first shot that starts at once would need the whoosh before the video: it is left out.
  assert.deepEqual(sound.soundEvents({ seconds: 5, segments: [{ start: 0 }, { start: 0.1 }] }), []);
  // Junk in place of a segment, the second one included, is passed over.
  assert.deepEqual(sound.soundEvents({ seconds: 5, segments: [{ start: 0, events: [{ at: 1, kind: 'pop' }] }, null, 7] }), [{ at: 1, kind: 'pop' }]);
  assert.deepEqual(sound.soundEvents(null), []);
});

test('the bed steps aside from the first word of each line to its last', () => {
  const timeline = {
    seconds: 9,
    segments: [
      { id: 'h1', start: 0, voice_at: 0.125, spoken: 2.5, words: [{ text: 'Ask', start: 0.165, end: 0.4 }, { text: 'Claude.', start: 0.5, end: 2.56 }] },
      { id: 'b1', start: 3, voice_at: null, words: [] },
      { id: 'b2', start: 5, voice_at: 5.125, spoken: 1.5, words: [] },
    ],
  };
  assert.deepEqual(sound.speechTimes(timeline), [
    { from: 0.165, to: 2.56 },
    // A take with no word times: from where the voice starts, for as long as it speaks.
    { from: 5.125, to: 6.625 },
  ]);
  // Words without times, all or some of them: the whole take, rather than leaving the bed at full level under it.
  for (const words of [[{ text: 'Hi' }, { text: 'there' }], [{ text: 'Hi', start: null, end: null }], [{ text: 'Hi' }, { text: 'there', start: 5.5, end: 6.5 }], [{ text: 'Hi', start: Number.NaN, end: 5.4 }]]) {
    assert.deepEqual(sound.speechTimes({ segments: [{ voice_at: 5, spoken: 2, words }] }), [{ from: 5, to: 7 }], JSON.stringify(words));
  }
  // No voice, or a voice of no length, is no line.
  assert.deepEqual(sound.speechTimes({ segments: [{ voice_at: 1, words: [] }, { voice_at: 1, spoken: 0, words: [{ text: 'Hi' }] }, null] }), []);
});

test('the mix has every file once, the voice untouched in the middle, the bed ducked and faded, each effect on its sample', () => {
  const effects = { whoosh: '/fx/whoosh.wav', tick: '/fx/tick.wav', pop: '/fx/pop.wav', key: '/fx/key.wav', rise: '/fx/rise.wav' };
  const lines = [
    { from: 1, to: 2 },
    { from: 3, to: 4.5 },
  ];
  const graph = sound.mixGraph({
    voices: [{ file: '/w/voice.wav', lines }],
    music: { file: '/w/music.mp3', gain: -14.5, from: 10 },
    events: [{ at: 2.8, kind: 'whoosh' }, { at: 3.1, kind: 'pop' }, { at: 5.25, kind: 'whoosh' }, { at: 6, kind: 'boom' }],
    seconds: 8,
    effects,
  });
  const files = graph.inputs.filter((_, index) => graph.inputs[index - 1] === '-i');
  assert.deepEqual(files, ['/w/voice.wav', '/w/music.mp3', '/fx/whoosh.wav', '/fx/pop.wav'], 'each file once: the whoosh plays twice from one input');
  assert.equal(graph.inputs.filter((arg) => arg === '-i').length, 4);
  for (const index of files.keys()) assert.equal(graph.filter.split(`[${index}:a]`).length - 1, 1, `input ${index} is read once`);
  assert.deepEqual(graph.inputs.slice(2, 6), ['-stream_loop', '-1', '-i', '/w/music.mp3'], 'the music loops if it runs out');
  assert.equal(graph.out, '[mix]');

  // The voice: centred at 0.7071 a side, neither moved nor scaled.
  assert.ok(graph.filter.includes('[0:a]aresample=48000,aformat=channel_layouts=mono,pan=stereo|c0=0.7071*c0|c1=0.7071*c0[voice0]'));
  // The bed: from second 10 of its track (sample 480000), 8 s long (384000 samples), timed by its samples, at its
  // level, ducked under the two lines, faded in and out.
  assert.ok(graph.filter.includes('aformat=channel_layouts=stereo,atrim=start_sample=480000:end_sample=864000,asetpts=N/SR/TB,volume=-14.50dB,asetnsamples=n=240:p=0'));
  assert.ok(graph.filter.includes(`volume='${sound.duckExpression(lines)}':eval=frame`));
  assert.ok(graph.filter.includes('afade=t=in:st=0:d=0.4,afade=t=out:st=6.800:d=1.2[bed]'));
  // The effects at their level, split once per use and put on their sample: 2.8 s is 134400 at 48 kHz, 3.1 s 148800, 5.25 s 252000.
  assert.ok(graph.filter.includes('[2:a]aresample=48000,aformat=channel_layouts=mono,volume=-12dB,asplit=2[whoosh0][whoosh1]'));
  assert.ok(graph.filter.includes('[whoosh0]adelay=delays=134400S:all=1,pan=stereo|c0=0.7071*c0|c1=0.7071*c0[fx0]'));
  assert.ok(graph.filter.includes('[whoosh1]adelay=delays=252000S:all=1,'));
  assert.ok(graph.filter.includes(`[3:a]aresample=48000,aformat=channel_layouts=mono,volume=${sound.EFFECTS.pop.db}dB,asplit=1[pop0]`));
  assert.ok(graph.filter.includes('[pop0]adelay=delays=148800S:all=1,'));
  assert.doesNotMatch(graph.filter, /boom/);
  // amix times the sum by its first input and ends with it: silence of exactly 8 s and the limiter's look-ahead of
  // 143 samples goes first, never an effect that ends early. The sum is held under the ceiling, and the 143 samples
  // the limiter holds back are cut off its front, so nothing lands late and it is exactly 8 s long.
  assert.ok(graph.filter.startsWith('anullsrc=r=48000:cl=stereo,atrim=end_sample=384143[clock];'));
  assert.ok(graph.filter.endsWith('[clock][voice0][bed][fx0][fx1][fx2]amix=inputs=6:duration=first:normalize=0:dropout_transition=0,alimiter=limit=0.8:attack=3:release=60:level=false,atrim=start_sample=143:end_sample=384143,asetpts=N/SR/TB[mix]'));
  // Lengths and places are counted in samples, never read off timestamps: a sum can lose them, a looped track's jump.
  assert.doesNotMatch(graph.filter, /apad|asetpts=PTS/);
  for (const [, options] of graph.filter.matchAll(/atrim=([^,;[]*)/g)) assert.match(options, /^(start_sample=\d+:)?end_sample=\d+$/, `atrim=${options}`);
});

test('a mix without music has no bed, a voice can start later, and an empty one is silence of the right length', () => {
  const plain = sound.mixGraph({ voices: [{ file: '/w/voice.wav', at: 0.5, lines: [{ from: 1, to: 2 }] }], seconds: 3 });
  assert.deepEqual(plain.inputs, ['-i', '/w/voice.wav']);
  assert.ok(plain.filter.includes('adelay=delays=24000S:all=1,pan=stereo'));
  assert.doesNotMatch(plain.filter, /\[bed\]|stream_loop/);
  assert.ok(plain.filter.includes('[clock][voice0]amix=inputs=2:duration=first:normalize=0'));
  // An effect without a file is left out rather than failing the cut.
  const without = sound.mixGraph({ voices: [{ file: '/w/voice.wav' }], events: [{ at: 1, kind: 'pop' }], seconds: 3, effects: {} });
  assert.deepEqual(without.inputs, ['-i', '/w/voice.wav']);
  const empty = sound.mixGraph({ seconds: 2 });
  assert.deepEqual(empty.inputs, []);
  assert.equal(empty.filter, 'anullsrc=r=48000:cl=stereo,atrim=end_sample=96143[clock];[clock]amix=inputs=1:duration=first:normalize=0:dropout_transition=0,alimiter=limit=0.8:attack=3:release=60:level=false,atrim=start_sample=143:end_sample=96143,asetpts=N/SR/TB[mix]');
  // A length that is not a whole number of samples is rounded to the nearest: 24.41667 s, 586 frames at 24 fps.
  assert.match(sound.mixGraph({ seconds: 586 / 24 }).filter, /atrim=end_sample=1172143\[clock\]/);
  assert.throws(() => sound.mixGraph({ voices: [], seconds: 0 }), /length/);
});

/** The options of each filter the sound uses, as the FFmpeg 4.4 documentation lists them: Ubuntu 22.04 ships 4.4.2. */
const FFMPEG_4_4 = {
  adelay: ['delays', 'all'],
  aevalsrc: ['exprs', 'channel_layout', 'c', 'duration', 'd', 'nb_samples', 'n', 'sample_rate', 's'],
  afade: ['type', 't', 'start_sample', 'ss', 'nb_samples', 'ns', 'start_time', 'st', 'duration', 'd', 'curve'],
  aformat: ['sample_fmts', 'f', 'sample_rates', 'r', 'channel_layouts', 'cl'],
  alimiter: ['level_in', 'level_out', 'limit', 'attack', 'release', 'asc', 'asc_level', 'level'],
  amix: ['inputs', 'duration', 'dropout_transition', 'weights', 'normalize'],
  anoisesrc: ['sample_rate', 'r', 'amplitude', 'a', 'duration', 'd', 'color', 'colour', 'c', 'seed', 's', 'nb_samples', 'n'],
  anullsrc: ['channel_layout', 'cl', 'sample_rate', 'r', 'nb_samples', 'n', 'duration', 'd'],
  apad: ['packet_size', 'pad_len', 'whole_len', 'pad_dur', 'whole_dur'],
  aresample: [],
  asendcmd: ['commands', 'c', 'filename', 'f'],
  asetnsamples: ['nb_out_samples', 'n', 'pad', 'p'],
  asetpts: ['expr'],
  asplit: [],
  atrim: ['start', 'end', 'start_pts', 'end_pts', 'duration', 'start_sample', 'end_sample'],
  bandpass: ['frequency', 'f', 'csg', 'width_type', 't', 'width', 'w', 'mix', 'm', 'channels', 'c'],
  highpass: ['frequency', 'f', 'poles', 'p', 'width_type', 't', 'width', 'w'],
  lowpass: ['frequency', 'f', 'poles', 'p', 'width_type', 't', 'width', 'w'],
  pan: [],
  volume: ['volume', 'precision', 'replaygain', 'replaygain_preamp', 'replaygain_noclip', 'eval'],
};
/** What asendcmd may tell bandpass to change in 4.4. */
const BANDPASS_COMMANDS_4_4 = ['frequency', 'f', 'width_type', 't', 'width', 'w', 'mix', 'm'];

/** A filter graph cut at `marks` (',', ';' or ':') wherever they are not inside single quotes. */
const cut = (text, marks) => {
  const pieces = [''];
  let quoted = false;
  for (const char of text) {
    if (char === "'") quoted = !quoted;
    if (!quoted && marks.includes(char)) pieces.push('');
    else pieces[pieces.length - 1] += char;
  }
  return pieces;
};

test('every filter and option the sound gives ffmpeg is one FFmpeg 4.4 has', () => {
  const effects = Object.fromEntries(Object.keys(sound.EFFECTS).map((kind) => [kind, `/fx/${kind}.wav`]));
  const graph = sound.mixGraph({
    voices: [{ file: '/w/voice.wav', at: 0.2, lines: [{ from: 1, to: 2 }] }],
    music: { file: '/w/music.mp3', gain: -14.5, from: 10 },
    events: Object.keys(sound.EFFECTS).map((kind, index) => ({ at: index, kind })),
    seconds: 8,
    effects,
  });
  const used = [];
  for (const text of [graph.filter, ...Object.values(sound.EFFECTS).map((effect) => effect.make)]) {
    for (const piece of cut(text, ',;')) {
      const filter = piece.replace(/^(\[[^\]]*\])+/, '').replace(/(\[[^\]]*\])+$/, '');
      const [name] = filter.split('=', 1);
      assert.ok(Object.hasOwn(FFMPEG_4_4, name), `${name} is a filter FFmpeg 4.4 has`);
      for (const option of cut(filter.slice(name.length + 1), ':')) {
        const named = /^([a-z_]+)=/.exec(option)?.[1];
        if (named) assert.ok(FFMPEG_4_4[name].includes(named), `${name} has ${named} in FFmpeg 4.4`);
        // asendcmd's commands are "time target command value"; the sweeps move bandpass.
        if (name === 'asendcmd') for (const command of option.slice(named.length + 2, -1).split(';')) assert.ok(BANDPASS_COMMANDS_4_4.includes(command.split(' ')[2]), command);
      }
      used.push(name);
    }
  }
  for (const name of ['anullsrc', 'amix', 'alimiter', 'atrim', 'asetpts', 'adelay', 'afade', 'anoisesrc', 'aevalsrc', 'asendcmd', 'bandpass']) assert.ok(used.includes(name), `${name} was looked at`);
});

test('the bed starts where the music is fully going and stays so', () => {
  // A quiet introduction of five seconds, then steady music: the bed starts at 5.
  assert.equal(sound.bedStart([-24, -21, -23, -20, -22, ...Array(40).fill(-14)], 30), 5);
  // Steady from the first second: 0.
  assert.equal(sound.bedStart(Array(40).fill(-12), 30), 0);
  // A loud second inside the introduction is not where the music is going.
  assert.equal(sound.bedStart([-24, -24, -14, -24, -23, -24, ...Array(40).fill(-14)], 30), 6);
  // One quiet second in the body is a beat of the music, not a reason to start elsewhere.
  assert.equal(sound.bedStart([-24, -24, -24, ...Array(15).fill(-14), -21, ...Array(20).fill(-14)], 30), 3);
  // Too short for the ad: from the start, looped, as before.
  assert.equal(sound.bedStart(Array(20).fill(-14), 30), 0);
  assert.equal(sound.bedStart([], 30), 0);
  assert.equal(sound.bedStart(Array(40).fill(-14), 0), 0);
  // When every stretch long enough dips somewhere (two quiet seconds pull a 3 s stretch to -18.6 dB, under the
  // floor of -17), the start from which the music stays at its level the longest: 9 s from 3, 8 from 4, 2 from 0.
  assert.equal(sound.bedStart([-14, -30, -30, -14, -14, -14, -14, -14, -14, -14, -14, -30, -30, -14], 10), 3);
  // Not the start with the fewest dips after it, which can open on a quieter passage. An introduction, 40 s of body,
  // a break 2.5 dB down from 50 to 69 with two quiet pairs of seconds in it, then a long body with one: a minute from
  // 62, inside the break, has 2 stretches that dip, a minute from 10 has 8, but from 10 it stays at the level 42 s
  // against 39.
  const track = [...Array(10).fill(-24), ...Array(40).fill(-14), ...Array(20).fill(-16.5), ...Array(70).fill(-14)];
  for (const second of [52, 53, 60, 61, 100, 101]) track[second] = -24;
  for (const seconds of [50, 60, 80]) assert.equal(sound.bedStart(track, seconds), 10, `${seconds} s`);
  // The real Mureka track: about 10 s of introduction, whatever the length of the ad. From 62 s on no start stays
  // at the level all the way (it has a quieter break from 70 to 93): it still opens at 10, not inside the break.
  for (const seconds of [20, 24.4, 30, 36, 45, 60, 70, 80, 90, 120]) assert.equal(sound.bedStart(MUREKA, seconds), 10, `${seconds} s`);
});

test('the level of each second is its RMS in dB', () => {
  const rate = 1000;
  const samples = new Float32Array(3 * rate + 500);
  // 50 whole cycles of a sine of 0.5: RMS 0.5/sqrt(2), -9.03 dB. Then a square wave of 0.1: -20 dB. Then silence.
  for (let index = 0; index < rate; index += 1) samples[index] = 0.5 * Math.sin((2 * Math.PI * 50 * index) / rate);
  for (let index = rate; index < 2 * rate; index += 1) samples[index] = index % 2 ? 0.1 : -0.1;
  // The half second at the end is not a whole second.
  assert.deepEqual(sound.secondLevels(samples, rate).map((value) => Math.round(value * 100) / 100), [-9.03, -20, -120]);
  // A rate that is no whole number of samples above 0 has no whole seconds (0 or less used to loop until memory ran out).
  for (const bad of [0, -1, 0.5, 44100.5, Number.NaN, undefined]) assert.deepEqual(sound.secondLevels(samples, bad), [], String(bad));
  assert.deepEqual(sound.secondLevels(null, rate), []);
});

test('the effects are made from nothing by ffmpeg, once, under a name made from their recipe', async () => {
  assert.deepEqual(Object.keys(sound.EFFECTS), ['whoosh', 'tick', 'pop', 'key', 'rise']);
  for (const [kind, effect] of Object.entries(sound.EFFECTS)) {
    assert.match(effect.make, /^(aevalsrc|anoisesrc)=/, `${kind} starts from one of ffmpeg's generators`);
    assert.doesNotMatch(effect.make, /movie|https?:|\.wav|\.mp3/, `${kind} reads no file`);
    assert.equal(Number(/(?:^anoisesrc=|:)d=([\d.]+)/.exec(effect.make)[1]), effect.seconds, `${kind} is as long as it says`);
    assert.ok(effect.db < 0 && effect.db > -30, `${kind} plays under full scale`);
    assert.ok(effect.lead >= 0 && effect.lead <= effect.seconds);
    assert.match(sound.effectFile(kind), new RegExp(`^sfx-${kind}-[0-9a-f]{12}\\.wav$`));
  }
  // The whoosh is brightest 0.2 s in, the moment it marks; the rise ends on its moment.
  assert.equal(sound.EFFECTS.whoosh.lead, 0.2);
  assert.match(sound.EFFECTS.whoosh.make, /'0\.00 bandpass f 500;.*;0\.20 bandpass f 3000;.*;0\.46 bandpass f 500'/);
  assert.equal(sound.EFFECTS.rise.lead, sound.EFFECTS.rise.seconds);
  // A changed recipe is a new file.
  const before = sound.effectFile('tick');
  const recipe = sound.EFFECTS.tick.make;
  sound.EFFECTS.tick.make = recipe.replace('2100', '2200');
  assert.notEqual(sound.effectFile('tick'), before);
  sound.EFFECTS.tick.make = recipe;
  assert.equal(sound.effectFile('tick'), before);
  assert.throws(() => sound.effectFile('boom'), /Unknown sound effect/);

  // Files already made are not made again: here there is no ffmpeg at all, and nothing is asked of it.
  const kept = join(dir, 'kept');
  await assert.rejects(sound.makeEffects(kept), /ffmpeg/);
  assert.deepEqual(readdirSync(kept), [], 'a failed run leaves nothing half made');
  for (const kind of Object.keys(sound.EFFECTS)) writeFileSync(join(kept, sound.effectFile(kind)), 'made before');
  const files = await sound.makeEffects(kept);
  assert.deepEqual(Object.keys(files), Object.keys(sound.EFFECTS));
  for (const [kind, file] of Object.entries(files)) {
    assert.equal(file, join(kept, sound.effectFile(kind)));
    assert.ok(existsSync(file));
  }
});

test('the effects are written as their name says, and two cuts can make them at once', async (t) => {
  // A stand-in for ffmpeg: answers what videoTools asks, writes down every other call, writes its output and then
  // takes a moment, so two calls overlap. Afterwards there is no ffmpeg again.
  t.after(async () => {
    process.env.OPENADSTUDIO_FFMPEG = join(dir, 'no-ffmpeg');
    process.env.OPENADSTUDIO_FFPROBE = join(dir, 'no-ffprobe');
    await videoTools({ refresh: true });
  });
  const tool = join(dir, 'ffmpeg');
  const log = join(dir, 'ffmpeg.log');
  writeFileSync(
    tool,
    [
      '#!/bin/sh',
      'case " $* " in',
      '  *" -version "*) echo "ffmpeg version 4.4.2-test"; exit 0 ;;',
      '  *" -filters "*) echo " .. ass               V->V       Render ASS subtitles onto input video using the libass library."; exit 0 ;;',
      'esac',
      'for arg; do last="$arg"; done',
      'printf \'%s\\n\' "$@" -- >> "$OPENADSTUDIO_TEST_FFMPEG_LOG"',
      'printf \'RIFF\' > "$last"',
      'sleep 0.05',
      '',
    ].join('\n'),
    { mode: 0o755 }
  );
  process.env.OPENADSTUDIO_FFMPEG = tool;
  process.env.OPENADSTUDIO_FFPROBE = tool;
  process.env.OPENADSTUDIO_TEST_FFMPEG_LOG = log;
  assert.equal((await videoTools({ refresh: true })).ffmpeg, tool);

  // Each file is made from its recipe, mono, at the rate and in the samples its name is made from: a file written
  // otherwise under the same name would be reused as if it were right.
  const one = join(dir, 'one');
  await sound.makeEffects(one);
  const calls = readFileSync(log, 'utf8').split('\n--\n').filter(Boolean).map((call) => call.split('\n'));
  assert.equal(calls.length, Object.keys(sound.EFFECTS).length);
  for (const kind of Object.keys(sound.EFFECTS)) {
    const call = calls.find((args) => args[args.indexOf('-i') + 1] === sound.EFFECTS[kind].make);
    assert.ok(call, `${kind} was made`);
    const value = (flag) => call[call.indexOf(flag) + 1];
    assert.equal(value('-f'), 'lavfi');
    assert.equal(value('-ac'), '1');
    const samples = /^pcm_(\w+)le$/.exec(value('-c:a'))?.[1];
    const named = `sfx-${kind}-${createHash('sha256').update(`${sound.EFFECTS[kind].make}|${value('-ar')}|${samples}`).digest('hex').slice(0, 12)}.wav`;
    assert.equal(named, sound.effectFile(kind), `${kind} is named after how it is written`);
    assert.equal(value('-ar'), String(sound.MIX.rate));
    assert.ok(call.at(-1).startsWith(join(one, `${sound.effectFile(kind)}.`)) && call.at(-1).endsWith('.part'), 'written beside its name, then moved in');
  }

  // Two at once into an empty folder: each writes its own half file, so neither moves the other's away.
  const both = join(dir, 'both');
  const results = await Promise.allSettled([sound.makeEffects(both), sound.makeEffects(both)]);
  assert.deepEqual(results.map((result) => result.reason?.message ?? result.status), ['fulfilled', 'fulfilled']);
  assert.deepEqual(readdirSync(both).sort(), Object.keys(sound.EFFECTS).map((kind) => sound.effectFile(kind)).sort(), 'every effect, no half file left');
});
