import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-check-test-'));
process.env.OPENADSTUDIO_HOME = dir;

const { CHECK, checkVideo, cropGray, cutLines, darkShare, findingsOf, heldStills, levelsOf, quietStretches, readLoudness, readShot, shotAt, shotsOf, stillsOf } = await import(
  '../server/check.mjs'
);
const { videoTools } = await import('../server/media.mjs');

after(() => rmSync(dir, { recursive: true, force: true }));

const near = (actual, expected, within, what = '') => assert.ok(Math.abs(actual - expected) <= within, `${what} ${actual} is not within ${within} of ${expected}`);

// ---------------------------------------------------------------- the sound

test('the level of the sound is the RMS of each step, in dB', () => {
  // 50 ms at 8 kHz is 400 samples a step; the 100 left over are not a step. A steady 0.1 has an RMS of 0.1: -20 dB.
  const steady = levelsOf(new Float32Array(900).fill(0.1), 8000, 0.05);
  assert.equal(steady.length, 2);
  for (const level of steady) near(level, -20, 1e-5);
  near(levelsOf(new Float32Array(400).fill(0.001), 8000, 0.05)[0], -60, 1e-4);
  // A full-scale sine of 100 Hz, five whole periods a step: RMS 1/√2, 10·log10(1/2) = -3.0103 dB.
  const sine = Array.from({ length: 800 }, (_, index) => Math.sin((2 * Math.PI * 100 * index) / 8000));
  for (const level of levelsOf(sine, 8000, 0.05)) near(level, -3.0103, 1e-4);
  // Nothing at all reads -120, not minus infinity.
  assert.deepEqual(levelsOf(new Float32Array(400), 8000, 0.05), [-120]);
  assert.deepEqual(levelsOf(new Float32Array(0), 8000, 0.05), []);
  assert.deepEqual(levelsOf(new Float32Array(10), 8000, 0), []);
});

test('the levels cover the video, so a sound that ends before the picture leaves the rest silent', () => {
  // 0.2 s of sound in a video of 0.5 s: four steps at -20 dB, then six with nothing.
  assert.deepEqual(levelsOf(new Float32Array(1600).fill(0.1), 8000, 0.05, { seconds: 0.5 }).map(Math.round), [-20, -20, -20, -20, -120, -120, -120, -120, -120, -120]);
  // A step the sound stops in is short of samples: 100 of 400 at 0.1 is 10·log10(0.01 / 4) = -26 dB.
  const ending = levelsOf(new Float32Array(500).fill(0.1), 8000, 0.05, { seconds: 0.1 });
  assert.equal(ending.length, 2);
  near(ending[1], -26.02, 0.01);
  // A sound that runs past the picture is cut to it; none at all is silence all along. 24.4 / 0.05 is a hair under
  // 488 in floating point: still 488 steps.
  assert.equal(levelsOf(new Float32Array(16000).fill(0.1), 8000, 0.05, { seconds: 1 }).length, 20);
  assert.deepEqual(levelsOf(new Float32Array(0), 8000, 0.05, { seconds: 2 }), new Array(40).fill(-120));
  assert.equal(levelsOf(null, 8000, 0.05, { seconds: 24.4 }).length, 488);
  // So a video of 10 s with 0.2 s of sound is heard as nothing from 0.2 s on.
  assert.deepEqual(quietStretches(levelsOf(new Float32Array(1600).fill(0.1), 8000, 0.05, { seconds: 10 }), 0.05), [{ from: 0.2, to: 10 }]);
});

test('a gap in the sound is longer than 1.5 s under -50 dB', () => {
  const loud = (count) => new Array(count).fill(-20);
  const hush = (count) => new Array(count).fill(-60);
  assert.deepEqual(CHECK.silence, { level: -50, seconds: 1.5 });
  // 40 steps of 50 ms from step 10: two seconds, from 0.5 s to 2.5 s.
  assert.deepEqual(quietStretches([...loud(10), ...hush(40), ...loud(10)], 0.05), [{ from: 0.5, to: 2.5 }]);
  // 30 steps are 1.5 s, not longer than 1.5 s; 31 are 1.55 s.
  assert.deepEqual(quietStretches([...loud(10), ...hush(30), ...loud(10)], 0.05), []);
  assert.deepEqual(quietStretches([...loud(10), ...hush(31), ...loud(10)], 0.05), [{ from: 0.5, to: 2.05 }]);
  // A quiet end counts up to the end.
  assert.deepEqual(quietStretches([...loud(4), ...hush(40)], 0.05), [{ from: 0.2, to: 2.2 }]);
  // -50 itself is heard: it splits two quiet seconds into two that are too short.
  assert.deepEqual(quietStretches([...hush(20), -50, ...hush(20)], 0.05), []);
  assert.deepEqual(quietStretches([...loud(2), ...hush(6), ...loud(2)], 0.1, { level: -40, seconds: 0.5 }), [{ from: 0.2, to: 0.8 }]);
  assert.deepEqual(quietStretches([], 0.05), []);
});

/** ebur128's metadata as ametadata prints it: a frame line, then one key a line. */
const meter = (frames) =>
  frames
    .map(([time, values], index) => [`frame:${index}    pts:${index * 4800}    pts_time:${time}`, ...Object.entries(values).map(([key, value]) => `lavfi.r128.${key}=${value}`)].join('\n'))
    .join('\n');

test('loudness and true peak are read from what ebur128 prints', () => {
  const text = meter([
    [0, { M: '-inf', S: '-120.691', I: '-70.000', LRA: '0.000', 'LRA.low': '0.000', 'LRA.high': '0.000', true_peaks_ch0: '0.250', true_peaks_ch1: '0.200', true_peak: '0.250' }],
    [0.1, { M: '-15.2', S: '-120.691', I: '-14.212', LRA: '2.731', 'LRA.low': '-22.100', 'LRA.high': '-11.300', true_peaks_ch0: '0.250', true_peaks_ch1: '0.500', true_peak: '0.500' }],
    [0.2, { M: '-14.8', S: '-14.9', I: '-14.049', LRA: '2.712', 'LRA.low': '-22.000', 'LRA.high': '-11.000', true_peaks_ch0: '0.400', true_peaks_ch1: '0.500', true_peak: '0.500' }],
  ]);
  // The last integrated loudness and range (not the range's low or high end); the peak 0.5 is 20·log10(0.5) = -6.02 dB,
  // first reached at 0.1 s.
  assert.deepEqual(readLoudness(text), { loudness: -14, range: 2.7, peak: -6, peak_at: 0.1 });
  // FFmpeg 4.4 prints only each channel's peak: the largest is 0.6, 20·log10(0.6) = -4.44 dB.
  const old = meter([
    [0, { I: '-70.000', LRA: '0.000', true_peaks_ch0: '0.100', true_peaks_ch1: '0.300' }],
    [0.1, { I: '-18.300', LRA: '1.000', true_peaks_ch0: '0.600', true_peaks_ch1: '0.300' }],
  ]);
  assert.deepEqual(readLoudness(old), { loudness: -18.3, range: 1, peak: -4.4, peak_at: 0.1 });
  // Silence: ebur128 floors at -70 and has no peak.
  assert.deepEqual(readLoudness(meter([[0, { I: '-70.000', LRA: '0.000', true_peak: '0.000' }]])), { loudness: -70, range: 0, peak: null, peak_at: null });
  assert.equal(readLoudness(''), null);
  assert.equal(readLoudness('frame:0    pts:0    pts_time:0\nlavfi.r128.M=-20.000'), null);
  assert.equal(readLoudness(null), null);
});

// ---------------------------------------------------------------- the picture

test('the dark share counts the pixels under grey 40', () => {
  assert.equal(darkShare(Uint8Array.from([0, 39, 40, 255])), 0.5);
  assert.equal(darkShare(Uint8Array.from([0, 39, 40, 255]), 41), 0.75);
  assert.equal(darkShare(new Uint8Array(0)), 0);
});

test('a rectangle of a grey frame comes out as a frame of its own', () => {
  // 4 x 3, values 0 to 11 row by row: the 2 x 2 at (1, 1) holds 5, 6 and 9, 10.
  const gray = Uint8Array.from({ length: 12 }, (_, index) => index);
  assert.deepEqual([...cropGray(gray, 4, { x: 1, y: 1, w: 2, h: 2 })], [5, 6, 9, 10]);
  assert.deepEqual([...cropGray(gray, 4, { x: 0, y: 2, w: 4, h: 1 })], [8, 9, 10, 11]);
});

test('a line is cut when its ink touches a side of the window', () => {
  const line = (x, w, h = 40) => ({ x, y: 100, w, h, letters: 52 });
  const sides = (lines, width = 1080) => cutLines(lines, width).map((cut) => cut.side);
  assert.equal(CHECK.edge, 0.06);
  // 40 px tall: within 0.06 x 40 = 2.4 px of a side of a window 1080 wide.
  assert.deepEqual(sides([line(40, 1040)]), ['right']);
  assert.deepEqual(sides([line(40, 1038)]), ['right']);
  assert.deepEqual(sides([line(40, 1037)]), []);
  assert.deepEqual(sides([line(2, 500)]), ['left']);
  assert.deepEqual(sides([line(3, 500)]), []);
  assert.deepEqual(sides([line(0, 1080)]), ['both']);
  // 100 px tall: 6 px. Under 34 px tall, never less than 2 px.
  assert.deepEqual(sides([line(40, 1034, 100), line(40, 1033, 100)]), ['right']);
  assert.deepEqual(sides([line(2, 500, 10), line(3, 500, 10)]), ['left']);
  // A line faded out by the look's 72 px ramp stops 23 px short of each side: whole, not cut.
  assert.deepEqual(sides([line(23, 1031, 50)]), []);
  // The line comes back whole, with its side.
  assert.deepEqual(cutLines([line(40, 1040)], 1080), [{ x: 40, y: 100, w: 1040, h: 40, letters: 52, side: 'right' }]);
  assert.deepEqual(cutLines([{ x: 'a', w: 10, h: 10 }, null], 1080), []);
});

const line = (x, y, w, h, letters) => ({ x, y, w, h, letters });

test('a shot is judged at the closest view it holds and for lines cut in two frames', () => {
  // Wide: three lines of 40 to 44 px agree, so the frame counts; their median is 42. One runs past the right side.
  const wide = { at: 0.5, lines: [line(40, 100, 1040, 40, 40), line(40, 160, 600, 40, 42), line(40, 220, 600, 40, 44)] };
  // Tight, twice: four lines of 50 to 56 px, median (52 + 54) / 2 = 53, the closest. Two run past the right side (the
  // second ends at 1079, within 0.06 x 50 = 3 px).
  const tight = (at) => ({ at, lines: [line(60, 100, 1020, 50, 50), line(60, 170, 1019, 50, 52), line(60, 240, 500, 50, 54), line(60, 310, 500, 50, 56)] });
  // A big line alone, in no frame around it, is not trusted however big: it could be a shirt.
  const alone = { at: 2, lines: [line(200, 600, 400, 90, 90)] };
  // Three frames have trusted letters, all of 30 px or more: 1.5 s read readable at two frames a second.
  assert.deepEqual(readShot([wide, tight(1), tight(1.5), alone], 1080), { read: 4, letters: 53, letters_at: 1, small: 0, small_at: null, readable: 1.5, cut: 2, cut_at: 1, sides: ['right'] });
  // A view in one frame alone does not decide, however close: the frame may be caught in a move, or be the next shot's
  // first when the shot list is a little off. The view two frames reach does.
  assert.deepEqual(readShot([wide, tight(1), alone], 1080), { read: 3, letters: 42, letters_at: 0.5, small: 0, small_at: null, readable: 1, cut: 1, cut_at: 0.5, sides: ['right'] });
  // A cut in one frame of three is not counted either. The two lines left in the others stay put, so they are trusted:
  // their median is (42 + 44) / 2 = 43.
  assert.deepEqual(readShot([wide, { at: 1, lines: wide.lines.slice(1) }, { at: 1.5, lines: wide.lines.slice(1) }], 1080), {
    read: 3,
    letters: 43,
    letters_at: 1,
    small: 0,
    small_at: null,
    readable: 1.5,
    cut: 0,
    cut_at: null,
    sides: [],
  });
  // Nor are the lines of a frame caught in a move: one line cut, then twelve, is one line.
  const cutting = (at, count) => ({ at, lines: Array.from({ length: count }, (_, row) => line(60, 100 + 60 * row, 1020, 40, 40)) });
  const moving = readShot([cutting(3, 1), cutting(3.5, 12)], 1080);
  assert.deepEqual([moving.cut, moving.cut_at], [1, 3]);
  // The one frame of a short shot is all there is: it counts.
  assert.deepEqual(readShot([wide], 1080), { read: 1, letters: 42, letters_at: 0.5, small: 0, small_at: null, readable: 0.5, cut: 1, cut_at: 0.5, sides: ['right'] });
  // A line across the whole window is cut at both sides; one line alone is trusted when it stays put.
  const across = [
    { at: 2, lines: [line(0, 100, 1080, 40, 40)] },
    { at: 2.5, lines: [line(1, 100, 500, 40, 40)] },
  ];
  assert.deepEqual(readShot(across, 1080), { read: 2, letters: 40, letters_at: 2, small: 0, small_at: null, readable: 1, cut: 1, cut_at: 2, sides: ['left', 'right'] });
  assert.deepEqual(readShot([], 1080), { read: 0, letters: null, letters_at: null, small: 0, small_at: null, readable: 0, cut: 0, cut_at: null, sides: [] });
  assert.deepEqual(readShot([{ at: 1 }, null], 100), { read: 1, letters: null, letters_at: null, small: 0, small_at: null, readable: 0, cut: 0, cut_at: null, sides: [] });
});

test('small letters for most of a shot are measured, in px of the canvas', () => {
  // Three lines of one size that agree, whole (they end at x 460).
  const page = (at, size) => ({ at, lines: [0, 1, 2].map((row) => line(60, 100 + 3 * size * row, 400, size, size)) });
  // Six frames of 21 px, then two of 42: the closest view the shot holds is 42, from 5.5 s; 3 s read are under 30 px.
  const frames = [2.5, 3, 3.5, 4, 4.5, 5].map((at) => page(at, 21)).concat([5.5, 6].map((at) => page(at, 42)));
  assert.deepEqual(readShot(frames, 1080), { read: 8, letters: 42, letters_at: 5.5, small: 3, small_at: 2.5, readable: 1, cut: 0, cut_at: null, sides: [] });
  // Read on a video half the canvas, 21 px of it are 42 px of the canvas, and 15 are 30: not small.
  const half = readShot([page(1, 21), page(1.5, 15)], 540, { scale: 2 });
  assert.deepEqual([half.letters, half.small, half.readable], [30, 0, 1]);
});

// ---------------------------------------------------------------- shots and still parts

test('the shots are put on the video clock', () => {
  assert.deepEqual(shotsOf(null, 20), [{ id: null, kind: null, start: 0, end: 20 }]);
  assert.deepEqual(shotsOf([], 0), [{ id: null, kind: null, start: 0, end: Infinity }]);
  const shots = shotsOf(
    [
      { id: 'b1', kind: 'footage', start: 4, seconds: 6, window: { x: 0, y: 300, width: 1080, height: 900 }, role: 'result' },
      { id: 'h1', kind: 'presenter', start: 0, seconds: 4, face: 'full' },
      { id: 'b6', kind: 'card', start: 18, seconds: 5 },
      { id: 'late', kind: 'card', start: 20, seconds: 2 },
      { id: 'empty', start: 5, seconds: 0 },
      { id: 'before', start: -1, seconds: 2 },
      { id: 'nan', start: Number.NaN, seconds: 2 },
      { id: 7, kind: '', start: 10, seconds: 2, face: 'side', window: { w: 0, h: 10 } },
      null,
    ],
    20
  );
  assert.deepEqual(shots, [
    { id: 'h1', kind: 'presenter', face: 'full', start: 0, end: 4 },
    { id: 'b1', kind: 'footage', window: { x: 0, y: 300, w: 1080, h: 900 }, start: 4, end: 10 },
    { id: null, kind: null, start: 10, end: 12 },
    // Runs past the end of the video: cut to it.
    { id: 'b6', kind: 'card', start: 18, end: 20 },
  ]);
});

test('an opening that starts on a recording is read as that recording, in its own window, then as the rest', () => {
  const window = { x: 0, y: 934, w: 1080, h: 290 };
  const shots = shotsOf([{ id: 'h1', kind: 'presenter', face: 'full', start: 0, seconds: 4, lead: { seconds: 1.6, window } }, { id: 'b1', kind: 'footage', start: 4, seconds: 3 }], 7);
  assert.deepEqual(shots, [
    { id: 'h1', kind: 'footage', glimpse: true, window, start: 0, end: 1.6 },
    { id: 'h1', kind: 'presenter', face: 'full', start: 1.6, end: 4 },
    { id: 'b1', kind: 'footage', start: 4, end: 7 },
  ]);
  // A lead as long as its shot, or with no length, leaves it one shot.
  assert.equal(shotsOf([{ id: 'h1', start: 0, seconds: 2, lead: { seconds: 2, window } }], 2).length, 1);
  assert.equal(shotsOf([{ id: 'h1', start: 0, seconds: 2, lead: { window } }], 2).length, 1);
});

test('a moment falls in the shot that starts there', () => {
  const shots = shotsOf(
    [
      { id: 'h1', start: 0, seconds: 4 },
      { id: 'b1', start: 4, seconds: 4 },
      { id: 'b2', start: 9, seconds: 1 },
    ],
    10
  );
  assert.equal(shotAt(shots, 0).id, 'h1');
  assert.equal(shotAt(shots, 3.99).id, 'h1');
  assert.equal(shotAt(shots, 4).id, 'b1');
  assert.equal(shotAt(shots, 8.5), null);
  // The video's last moment is in its last shot.
  assert.equal(shotAt(shots, 10).id, 'b2');
  assert.equal(shotAt(shots, 10.5), null);
});

test('a still holds until the frame that changes, and is dark when its frames are', () => {
  // The dark share of each frame at ten a second: dark to 1.9 s, light to 2.9 s, dark to the end at 3.9 s.
  const darks = [...new Array(20).fill(0.95), ...new Array(10).fill(0.2), ...new Array(10).fill(0.95)];
  // activity() ends a still on its last frame that looks the same; the picture holds one frame more, but not past the
  // end of the video. Both stills fill three of its four seconds.
  assert.deepEqual(heldStills([{ from: 0, to: 1.9 }, { from: 3, to: 4 }], darks, { fps: 10, seconds: 4 }), {
    still: [
      { from: 0, to: 2, dark: true },
      { from: 3, to: 4, dark: true },
    ],
    share: 0.75,
  });
  // Dark by the mean of its frames, not its first: one that starts on five dark frames and holds ten light ones (a
  // fade too slight to break it) is light.
  assert.deepEqual(heldStills([{ from: 1.5, to: 2.9 }], darks, { fps: 10, seconds: 4 }).still, [{ from: 1.5, to: 3, dark: false }]);
  assert.deepEqual(heldStills([{ from: 0, to: 1 }], [], { fps: 10 }), { still: [{ from: 0, to: 1.1, dark: false }], share: null });
  assert.deepEqual(heldStills([null, { from: 2, to: 1 }], null, { fps: 10, seconds: 4 }), { still: [], share: 0 });
});

test('a still is placed in the shots it shows in, and kept whole', () => {
  const shots = shotsOf(
    [
      { id: 'b4', start: 12, seconds: 6 },
      { id: 'b5', start: 18, seconds: 3 },
      { id: 'b6', start: 21, seconds: 3 },
    ],
    24
  );
  assert.deepEqual(stillsOf([{ from: 18.4, to: 20.6, dark: true }], shots), [{ from: 18.4, to: 20.6, shot: 'b5', shots: ['b5'], dark: true }]);
  // A real cut changes the picture, which ends a still: one that runs on past a listed cut is a cut nobody sees (the
  // same picture on both sides, or shot times that are off). It is kept whole, as the viewer sees it.
  assert.deepEqual(stillsOf([{ from: 17, to: 22 }], shots), [{ from: 17, to: 22, shot: 'b4', shots: ['b4', 'b5', 'b6'], dark: false }]);
  // A still's ends are known to a tenth of a second: 0.05 s past a cut is not in the next shot, a tenth is.
  assert.deepEqual(stillsOf([{ from: 19, to: 21.05 }], shots), [{ from: 19, to: 21.05, shot: 'b5', shots: ['b5'], dark: false }]);
  assert.deepEqual(stillsOf([{ from: 19, to: 21.1 }], shots)[0].shots, ['b5', 'b6']);
  assert.deepEqual(stillsOf([{ from: 17.95, to: 20 }], shots)[0].shots, ['b5']);
  assert.deepEqual(stillsOf([{ from: 12.34567, to: 13 }], shots), [{ from: 12.35, to: 13, shot: 'b4', shots: ['b4'], dark: false }]);
  // Between shots, a still is in none.
  const gap = shotsOf([{ id: 'h1', start: 0, seconds: 4 }, { id: 'b1', start: 6, seconds: 2 }], 8);
  assert.deepEqual(stillsOf([{ from: 4.5, to: 5.5 }], gap), [{ from: 4.5, to: 5.5, shot: null, shots: [], dark: false }]);
  assert.deepEqual(stillsOf([{ from: 3, to: 3 }, { from: Number.NaN, to: 4 }, null], shots), []);
});

// ---------------------------------------------------------------- the rules

const SHOTS = shotsOf(
  [
    { id: 'h1', kind: 'presenter', start: 0, seconds: 4 },
    { id: 'b1', kind: 'footage', start: 4, seconds: 6 },
    { id: 'b2', kind: 'footage', start: 10, seconds: 8 },
    { id: 'b5', kind: 'proof', start: 18, seconds: 3 },
    { id: 'b6', kind: 'card', start: 21, seconds: 3 },
  ],
  24
);
/** A finished ad with nothing wrong in it. */
const fine = (change = {}) => ({
  width: 1080,
  height: 1920,
  fps: 24,
  seconds: 24,
  still: [],
  still_share: 0,
  shots: SHOTS.map((shot) => ({ ...shot })),
  sound: true,
  loudness: -14,
  range: 3,
  peak: -3,
  peak_at: 5,
  silence: [],
  ...change,
});
const brief = (findings) => findings.map(({ id, level, at, shot }) => `${level} ${id} ${at} ${shot}`);
const withShot = (id, reading) => SHOTS.map((shot) => (shot.id === id ? { ...shot, ...reading } : { ...shot }));

test('an ad with nothing wrong has no findings', () => {
  assert.deepEqual(findingsOf(fine()), []);
  // Read at its closest, its recording has letters of 30 px and no line cut.
  assert.deepEqual(findingsOf(fine({ shots: withShot('b1', { read: 8, letters: 30, letters_at: 6, cut: 0, cut_at: null, sides: [] }) })), []);
});

test('the size: 9:16 at 1080x1920', () => {
  assert.deepEqual(findingsOf(fine({ width: 720, height: 1280 })), [
    { id: 'size', level: 'warn', at: 0, shot: null, what: 'The video is 720x1280; it should be 1080x1920.', fix: 'Cut it again at 1080x1920.' },
  ]);
  // Lying down, or square-ish, is refused.
  assert.deepEqual(findingsOf(fine({ width: 1920, height: 1080 })).map((one) => [one.level, one.what]), [['fail', 'The video is 1920x1080: an ad here is upright, 9:16.']]);
  assert.deepEqual(brief(findingsOf(fine({ width: 1080, height: 1350 }))), ['fail size 0 null']);
  // 500/888 is 9:16 within 1 %, but under 540x960.
  assert.deepEqual(brief(findingsOf(fine({ width: 500, height: 888 }))), ['fail size 0 null']);
  // 1088/1920 is 9:16 within 1 % (0.567 against 0.5625).
  assert.deepEqual(brief(findingsOf(fine({ width: 1088, height: 1920 }))), ['warn size 0 null']);
});

test('the length: 5 to 60 s, better under 34', () => {
  assert.deepEqual(findingsOf(fine({ seconds: 4.9 })).map((one) => [one.level, one.what]), [['fail', 'The video lasts 4.9 s; under 5 s TikTok may reject it or deliver it less.']]);
  assert.deepEqual(findingsOf(fine({ seconds: 5 })), []);
  assert.deepEqual(findingsOf(fine({ seconds: 34 })), []);
  assert.deepEqual(findingsOf(fine({ seconds: 40 })).map((one) => [one.level, one.what]), [['warn', 'The video lasts 40 s; most viewers are gone by 34 s.']]);
  assert.deepEqual(brief(findingsOf(fine({ seconds: 60 }))), ['warn long 0 null']);
  assert.deepEqual(findingsOf(fine({ seconds: 61 })).map((one) => [one.level, one.what]), [['fail', 'The video lasts 61 s; over 60 s TikTok may reject it or deliver it less.']]);
  // Near a limit the length is said to the hundredth, so the reason reads true.
  assert.deepEqual(findingsOf(fine({ seconds: 60.04 })).map((one) => one.what), ['The video lasts 60.04 s; over 60 s TikTok may reject it or deliver it less.']);
  assert.deepEqual(findingsOf(fine({ seconds: 4.96 })).map((one) => one.what), ['The video lasts 4.96 s; under 5 s TikTok may reject it or deliver it less.']);
});

test('a picture that stops: 3 s fails, a dark one past 2 s fails, past 2 s or past 1 s in the opening is weak', () => {
  const found = findingsOf(
    fine({
      still: [
        { from: 0.5, to: 1.9, shot: 'h1', dark: false },
        // Mostly after the first 3 seconds: 0.5 s of it is in them.
        { from: 2.5, to: 4, shot: 'h1', dark: false },
        { from: 4, to: 6.5, shot: 'b1', dark: false },
        { from: 6.6, to: 7.5, shot: 'b1', dark: false },
        { from: 10, to: 12, shot: 'b2', dark: false },
        { from: 12, to: 14, shot: 'b2', dark: true },
        { from: 18, to: 20.6, shot: 'b5', dark: true },
        { from: 21, to: 24, shot: 'b6', dark: false },
      ],
      still_share: 0.4,
    })
  );
  assert.deepEqual(found, [
    {
      id: 'still',
      level: 'fail',
      at: 18,
      shot: 'b5',
      what: 'In shot 5, from 18 s to 20.6 s, the picture is dark and does not move (2.6 s): on a feed that looks like the video has ended.',
      fix: 'Let the proof move on a light background: the stars or the figure pop, the quote appears as it is said, and it ends a beat after its line.',
    },
    {
      id: 'still',
      level: 'fail',
      at: 21,
      shot: 'b6',
      what: 'In shot 6, from 21 s to 24 s, the picture does not move (3 s).',
      fix: 'Let the words come in as they are said, and end the card a beat after its line.',
    },
    {
      id: 'still',
      level: 'warn',
      at: 0.5,
      shot: 'h1',
      what: 'In the opening, from 0.5 s to 1.9 s, the picture does not move (1.4 s): the first 3 seconds decide whether a viewer stays.',
      fix: 'The clip of the person stops before the line does: make the clip as long as what is said.',
    },
    {
      id: 'still',
      level: 'warn',
      at: 4,
      shot: 'b1',
      what: 'In shot 1, from 4 s to 6.5 s, the picture does not move (2.5 s): more than 2 s still loses viewers.',
      fix: 'Let the camera move over the recording, or use a part of it where something happens.',
    },
  ]);
  // With no shots, a still is placed by its seconds alone.
  assert.deepEqual(findingsOf(fine({ shots: undefined, still: [{ from: 18, to: 20.6, shot: null, dark: true }] })), [
    {
      id: 'still',
      level: 'fail',
      at: 18,
      shot: null,
      what: 'From 18 s to 20.6 s, the picture is dark and does not move (2.6 s): on a feed that looks like the video has ended.',
      fix: 'Keep something moving on a light background: a camera move, words that appear as they are said, the person talking.',
    },
  ]);
  // In the opening, a still of 1 s is let pass; one a tenth longer is not.
  assert.deepEqual(findingsOf(fine({ still: [{ from: 0.5, to: 1.5, shot: 'h1', dark: false }] })), []);
  assert.deepEqual(brief(findingsOf(fine({ still: [{ from: 0.5, to: 1.6, shot: 'h1', dark: false }] }))), ['warn still 0.5 h1']);
  // What to do depends on what the shot shows: the person on camera, a picture.
  const fixIn = (change) => findingsOf(fine({ shots: withShot('b1', change), still: [{ from: 5, to: 8.5, shot: 'b1', dark: false }] }))[0].fix;
  assert.equal(fixIn({ face: 'full' }), 'The clip of the person stops before the line does: make the clip as long as what is said.');
  assert.equal(fixIn({ kind: 'image' }), 'Let the picture move: a slow push in.');
});

test('a freeze that runs past a cut nobody sees is judged whole, in the shots it shows in', () => {
  // 2 s in shot 1 and 2 s in shot 2 are one freeze of 4 s to the viewer.
  const across = stillsOf([{ from: 8, to: 12, dark: false }], SHOTS);
  assert.deepEqual(findingsOf(fine({ still: across, still_share: 4 / 24 })), [
    {
      id: 'still',
      level: 'fail',
      at: 8,
      shot: 'b1',
      what: 'In shot 1 and shot 2, from 8 s to 12 s, the picture does not move (4 s).',
      fix: 'Let the camera move over the recording, or use a part of it where something happens.',
    },
  ]);
  assert.equal(findingsOf(fine({ still: stillsOf([{ from: 2, to: 11, dark: false }], SHOTS), still_share: 9 / 24 }))[0].what, 'In the opening, shot 1 and shot 2, from 2 s to 11 s, the picture does not move (9 s).');
});

test('a video that is mostly still pictures fails, and one close to it is warned', () => {
  const found = findingsOf(fine({ seconds: 20, still_share: 0.6, still: [{ from: 1.2, to: 1.8, shot: 'h1', dark: false }] }));
  assert.deepEqual(found, [
    {
      id: 'mostly-still',
      level: 'fail',
      at: 1.2,
      shot: null,
      what: 'The picture stands still for 12 of its 20 s; mostly still pictures, TikTok may reject it or deliver it less.',
      fix: 'Make every shot move: camera moves over the recordings, words that appear as they are said.',
    },
  ]);
  // TikTok's line is half the video; from 40 % it is said, as what may happen, never as what will.
  assert.deepEqual(findingsOf(fine({ seconds: 20, still_share: 0.45 })).map((one) => [one.id, one.level, one.what]), [
    ['mostly-still', 'warn', 'The picture stands still for 9 of its 20 s, close to half; past half TikTok may reject it or deliver it less.'],
  ]);
  assert.deepEqual(findingsOf(fine({ seconds: 20, still_share: 0.4 })), []);
  for (const finding of [...found, ...findingsOf(fine({ seconds: 3 }))]) assert.doesNotMatch(finding.what, /will be rejected|refuses/);
});

test('a recording with small letters or lines cut at an edge fails, at the moment it shows', () => {
  const small = findingsOf(fine({ shots: withShot('b2', { read: 12, letters: 24, letters_at: 12.5, cut: 0, cut_at: null, sides: [] }) }));
  assert.deepEqual(small, [
    {
      id: 'small-letters',
      level: 'fail',
      at: 12.5,
      shot: 'b2',
      what: 'In shot 2 the letters of the recording are at most 24 px tall; on a phone, text under 30 px is hard to read.',
      fix: 'Frame the shot tighter on what must be read, or record the screen zoomed in (150 % or more).',
    },
  ]);
  assert.match(findingsOf(fine({ shots: withShot('b2', { letters: 29.6, letters_at: 11 }) }))[0].what, /at most 29\.6 px tall/);
  const cut = findingsOf(fine({ shots: withShot('b1', { read: 8, letters: 53, letters_at: 6, cut: 10, cut_at: 5, sides: ['right'] }) }));
  assert.deepEqual(cut, [
    {
      id: 'cut-lines',
      level: 'fail',
      at: 5,
      shot: 'b1',
      what: 'In shot 1, at 5 s, 10 lines of the recording run past the right edge of the window and are cut off.',
      fix: 'Record the screen in a narrower window so its lines wrap, or frame the shot so it holds whole lines.',
    },
  ]);
  assert.equal(
    findingsOf(fine({ shots: withShot('h1', { cut: 1, cut_at: 1.5, sides: ['left', 'right'] }) }))[0].what,
    'In the opening, at 1.5 s, a line of the recording runs past both edges of the window and is cut off.'
  );
  assert.equal(
    findingsOf(fine({ shots: [{ id: null, kind: null, start: 0, end: 24, cut: 2, cut_at: 3, sides: ['left'] }] }))[0].what,
    'In the recording, at 3 s, 2 lines of the recording run past the left edge of the window and are cut off.'
  );
});

test('a recording that can be read only for a moment of its shot is weak', () => {
  // Small for 3.5 s and readable for 2: more than an opening wide.
  const reading = { read: 12, letters: 42, letters_at: 15, small: 3.5, small_at: 10.5, readable: 2, cut: 0, cut_at: null, sides: [] };
  assert.deepEqual(findingsOf(fine({ shots: withShot('b2', reading) })), [
    {
      id: 'small-letters',
      level: 'warn',
      at: 10.5,
      shot: 'b2',
      what: 'In shot 2 the letters of the recording are under 30 px for 3.5 s, most of the shot; only the close view at 15 s can be read.',
      fix: 'Get close sooner: stay wide for a moment only, or start the shot where it is close.',
    },
  ]);
  assert.equal(CHECK.wide, 2);
  // A wide opening of 1.5 s, or small letters for less time than readable ones, is the camera doing its job.
  assert.deepEqual(findingsOf(fine({ shots: withShot('b2', { ...reading, small: 1.5, readable: 1 }) })), []);
  assert.deepEqual(findingsOf(fine({ shots: withShot('b2', { ...reading, small: 2.5, readable: 3 }) })), []);
  // Small at the closest view is the fail, not this.
  assert.deepEqual(brief(findingsOf(fine({ shots: withShot('b2', { ...reading, letters: 24, letters_at: 12 }) }))), ['fail small-letters 12 b2']);
});

test('measures with holes in them do not break the rules', () => {
  assert.deepEqual(findingsOf({ seconds: 10, still: [null], silence: [null, { from: 'a' }], sound: true, shots: [null] }), []);
  assert.deepEqual(findingsOf(null), []);
});

test('the sound: there, about -14 LUFS, peaks under -1 dB, no gap', () => {
  assert.deepEqual(findingsOf(fine({ sound: false, loudness: undefined, peak: undefined, silence: undefined })), [
    { id: 'no-sound', level: 'fail', at: 0, shot: null, what: 'The video has no sound; without one TikTok may reject it or deliver it less.', fix: 'Cut it again with its voice and music.' },
  ]);
  // A sound track that cannot be heard is no sound to TikTok: silence measures nothing, a whisper under -45 LUFS.
  assert.deepEqual(brief(findingsOf(fine({ loudness: null, silence: [] }))), ['fail no-sound 0 null']);
  assert.match(findingsOf(fine({ loudness: -52, silence: [] }))[0].what, /^The sound cannot be heard \(-52 LUFS\); without a sound that can be heard TikTok may reject it or deliver it less\.$/);
  assert.deepEqual(brief(findingsOf(fine({ loudness: -44, silence: [] }))).filter((one) => one.includes('no-sound')), []);
  // Not measured is not missing.
  assert.deepEqual(findingsOf(fine({ sound: undefined })), []);
  assert.deepEqual(findingsOf(fine({ loudness: -17 })).map((one) => [one.level, one.what]), [
    ['warn', 'The sound measures -17 LUFS; ads play at about -14, so this one sounds weaker than the ads around it.'],
  ]);
  assert.deepEqual(findingsOf(fine({ loudness: -16 })), []);
  assert.deepEqual(findingsOf(fine({ loudness: -12 })), []);
  assert.deepEqual(findingsOf(fine({ loudness: -11.5 })).map((one) => [one.level, one.what]), [
    ['warn', 'The sound measures -11.5 LUFS; ads play at about -14, so the app turns it down or it sounds harsh.'],
  ]);
  assert.deepEqual(findingsOf(fine({ peak: -0.5, peak_at: 12.6 })), [
    {
      id: 'peak',
      level: 'warn',
      at: 12.6,
      shot: 'b2',
      what: "At 12.6 s the sound peaks at -0.5 dB; over -1 dB an app's own encoding can make it crackle.",
      fix: 'Hold the peaks under -1 dB and cut it again.',
    },
  ]);
  assert.deepEqual(findingsOf(fine({ peak: -1 })), []);
  assert.deepEqual(findingsOf(fine({ silence: [{ from: 7, to: 9 }] })), [
    {
      id: 'silence',
      level: 'fail',
      at: 7,
      shot: 'b1',
      what: 'Nothing is heard from 7 s to 9 s, in shot 1.',
      fix: 'Fill the gap: end the shot closer to its line, or let the music run under it.',
    },
  ]);
});

test('findings come fails first, then by time', () => {
  const found = findingsOf(
    fine({
      width: 720,
      height: 1280,
      loudness: -17,
      peak: -0.5,
      peak_at: 12.6,
      silence: [{ from: 7, to: 9 }],
      still: [{ from: 18, to: 20.6, shot: 'b5', dark: true }],
      shots: withShot('b2', { letters: 24, letters_at: 12.5 }),
    })
  );
  assert.deepEqual(brief(found), ['fail silence 7 b1', 'fail small-letters 12.5 b2', 'fail still 18 b5', 'warn size 0 null', 'warn quiet 0 null', 'warn peak 12.6 b2']);
});

test('a window in the wrong units or off the canvas is a mistake, not a clean result', async () => {
  // Thrown before the file is looked at, so no ffmpeg is needed.
  const file = join(dir, 'never-read.mkv');
  // In fractions, as views are given: read as px it would be one pixel of the canvas.
  await assert.rejects(checkVideo(file, { window: { x: 0, y: 0.15, w: 1, h: 0.47 } }), {
    message: 'The window is {"x":0,"y":0.15,"w":1,"h":0.47}: give it as { x, y, w, h } in px of the 1080x1920 canvas, over the picture.',
  });
  await assert.rejects(checkVideo(file, { window: { x: 0, y: 300, w: -1080, h: 900 } }), /^Error: The window is /);
  const off = [{ id: 'b1', kind: 'footage', start: 0, seconds: 2, window: { x: 2000, y: 3000, w: 500, h: 500 } }];
  await assert.rejects(checkVideo(file, { shots: off }), /^Error: The window of shot b1 is /);
});

// ---------------------------------------------------------------- with ffmpeg, when it is installed

const tools = await videoTools();
const noTools = tools.ffmpeg && tools.ffprobe ? false : 'needs ffmpeg';

function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(tools.ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (chunk) => (err += chunk));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err))));
  });
}

// A tiny font on a grid of cells: three rows above the small letters, five for them, three below.
const GLYPHS = {
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.', '.....', '.....', '.....'],
  o: ['.....', '.....', '.....', '.###.', '#...#', '#...#', '#...#', '.###.', '.....', '.....', '.....'],
  p: ['.....', '.....', '.....', '####.', '#...#', '#...#', '#...#', '####.', '#....', '#....', '#....'],
};

/** A grey picture 540 x 960 on grey 30 with `rows` of text in cells of `size` px from x 20, cut by the picture's right side. */
function page(rows, size = 2) {
  const width = 540;
  const gray = new Uint8Array(width * 960).fill(30);
  for (const [text, y] of rows) {
    let at = 20;
    for (const letter of text) {
      if (letter !== ' ')
        GLYPHS[letter].forEach((cells, row) =>
          [...cells].forEach((cell, column) => {
            if (cell !== '#') return;
            for (let dy = 0; dy < size; dy += 1) for (let dx = 0; dx < size; dx += 1) if (at + size * column + dx < width) gray[(y + size * row + dy) * width + at + size * column + dx] = 230;
          })
        );
      at += (letter === ' ' ? 3 : 6) * size;
    }
  }
  return Buffer.concat([Buffer.from(`P5\n${width} 960\n255\n`), gray]);
}

/**
 * A made-up ad of 8 s at 540 x 960, half the canvas: 2 s of moving test picture (the opening), 3 s of a card in grey 20
 * with a white box over 4.6 % of it (shot 1), 3 s of a page of text with a square moving below it (shot 2). A tone at
 * 0.1 for the first 6 s.
 */
async function madeUpAd() {
  const work = join(dir, 'files');
  mkdirSync(work, { recursive: true });
  const long = Array(14).fill('Oop').join(' ');
  // Three lines of 14 words (548 px from x 20) run past the side; three of 3 words end at x 138.
  writeFileSync(join(work, 'page.pgm'), page([180, 230, 280, 330, 380, 430].map((y, index) => [index % 2 ? 'Oop Oop Oop' : long, y])));
  const file = join(work, 'ad.mkv');
  await run([
    ...['-f', 'lavfi', '-i', 'testsrc2=s=540x960:r=24:d=2'],
    ...['-f', 'lavfi', '-i', 'color=c=0x141414:s=540x960:r=24:d=3'],
    ...['-loop', '1', '-framerate', '24', '-t', '3', '-i', join(work, 'page.pgm')],
    ...['-f', 'lavfi', '-i', 'color=c=white:s=40x40:r=24:d=3'],
    ...['-f', 'lavfi', '-i', "aevalsrc='0.1*sin(2*PI*440*t)*lt(t,6)':s=48000:d=8"],
    '-filter_complex',
    [
      '[0:v]format=gray,setsar=1[a]',
      '[1:v]drawbox=x=170:y=400:w=200:h=120:color=white:t=fill,format=gray,setsar=1[c]',
      '[2:v]format=gray,setsar=1[p]',
      '[3:v]format=gray[q]',
      "[p][q]overlay=x='mod(t*300,500)':y=700:shortest=1,format=gray,setsar=1[b]",
      '[a][c][b]concat=n=3:v=1:a=0[v]',
    ].join(';'),
    ...['-map', '[v]', '-map', '4:a', '-c:v', 'ffv1', '-c:a', 'pcm_s16le', file],
  ]);
  return file;
}

const AD_SHOTS = [
  { id: 'h1', kind: 'presenter', start: 0, seconds: 2 },
  { id: 'b1', kind: 'card', start: 2, seconds: 3 },
  { id: 'b2', kind: 'footage', start: 5, seconds: 3 },
];

test('a made-up ad is checked through ffmpeg', { skip: noTools }, async () => {
  const file = await madeUpAd();
  // The window of the canvas (y 300, 900 tall) is y 150, 450 tall on a video half its size.
  const { findings, measures } = await checkVideo(file, { shots: AD_SHOTS, window: { x: 0, y: 300, w: 1080, h: 900 } });
  assert.deepEqual(brief(findings), ['fail still 2 b1', 'fail cut-lines 5.5 b2', 'fail silence 6 b2', 'warn size 0 null', 'warn quiet 0 null']);
  assert.equal(findings[0].what, 'In shot 1, from 2 s to 5 s, the picture is dark and does not move (3 s): on a feed that looks like the video has ended.');
  assert.equal(findings[1].what, 'In shot 2, at 5.5 s, 3 lines of the recording run past the right edge of the window and are cut off.');
  assert.equal(findings[2].what, 'Nothing is heard from 6 s to 8 s, in shot 2.');
  assert.deepEqual([measures.width, measures.height, measures.fps, measures.seconds], [540, 960, 24, 8]);
  // The card holds from its first frame to the page's: its last frame read at ten a second is at 4.9 s, and it shows
  // until 5 s. 95 % of it is under grey 40: dark.
  assert.deepEqual(measures.still, [{ from: 2, to: 5, shot: 'b1', shots: ['b1'], dark: true }]);
  assert.equal(measures.still_share, 0.375);
  // Change by second: the test picture moves; the card does not (the cut into it counts for second 1, the cut out of
  // it for second 4); the square moves under the page.
  assert.equal(measures.change.length, 8);
  assert.deepEqual(measures.change.slice(2, 4), [0, 0]);
  assert.ok(measures.change[0] > 0.1 && measures.change.slice(4).every((value) => value > 0), `change ${measures.change}`);
  // Read twice a second from 0.2 s into the shot to 0.2 s before its end: 5.5, 6, 6.5, 7 and 7.5 s. Letters of 8 cells
  // of 2 px stand 16 px above their line, 16 x 1.3 = 21 px of the video: 42 px of the canvas.
  const { read, letters, letters_at, small, readable, cut, cut_at, sides } = measures.shots[2];
  assert.deepEqual({ read, letters, letters_at, small, readable, cut, cut_at, sides }, { read: 5, letters: 42, letters_at: 5.5, small: 0, readable: 2.5, cut: 3, cut_at: 5.5, sides: ['right'] });
  // The opening and the card are not recordings: not read.
  assert.equal(measures.shots[0].read, undefined);
  assert.equal(measures.shots[1].read, undefined);
  assert.deepEqual(measures.silence, [{ from: 6, to: 8 }]);
  // A sine at 0.1 holds 10·log10(0.1² / 2) = -23 dB; BS.1770 takes 0.691 off and K-weighting adds a little at 440 Hz:
  // about -23.5 LUFS. Its true peak is the 0.1: -20 dB.
  assert.ok(measures.loudness <= -23 && measures.loudness >= -24.5, `loudness ${measures.loudness}`);
  near(measures.peak, -20, 0.2, 'peak');
  assert.ok(measures.ms < 10_000);
});

test('without shots only the whole video is checked; without sound that is a finding', { skip: noTools }, async () => {
  const file = join(dir, 'files', 'ad.mkv');
  const { findings, measures } = await checkVideo(file);
  assert.deepEqual(brief(findings), ['fail still 2 null', 'fail silence 6 null', 'warn size 0 null', 'warn quiet 0 null']);
  assert.equal(findings[1].what, 'Nothing is heard from 6 s to 8 s.');
  assert.deepEqual(measures.shots, [{ id: null, kind: null, start: 0, end: 8 }]);
  const mute = join(dir, 'files', 'mute.mkv');
  await run(['-i', file, '-an', '-c', 'copy', mute]);
  // With no window given, a recording is read over the whole picture: the same three lines run past its side.
  const quiet = await checkVideo(mute, { shots: AD_SHOTS });
  assert.equal(quiet.measures.sound, false);
  assert.equal('loudness' in quiet.measures, false);
  assert.deepEqual(brief(quiet.findings), ['fail no-sound 0 null', 'fail still 2 b1', 'fail cut-lines 5.5 b2', 'warn size 0 null']);
  await assert.rejects(checkVideo(join(dir, 'files', 'missing.mkv')));
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(checkVideo(file, { signal: stop.signal }));
});

test("a shot's own window is read in place of the one for all", { skip: noTools }, async () => {
  const file = join(dir, 'files', 'ad.mkv');
  // Shot 2's own window is the band below its text (canvas y 1300 to 1900, video 650 to 950), where only the square
  // moves: nothing to read and nothing cut, where the window for all finds three lines cut. The card has a window of
  // its own as well, so it is read though it is no recording: its white box is a shape, not letters.
  const shots = [AD_SHOTS[0], { ...AD_SHOTS[1], window: { x: 200, y: 700, w: 640, h: 400 } }, { ...AD_SHOTS[2], window: { x: 0, y: 1300, w: 1080, h: 600 } }];
  const { findings, measures } = await checkVideo(file, { shots, window: { x: 0, y: 300, w: 1080, h: 900 } });
  assert.deepEqual(brief(findings), ['fail still 2 b1', 'fail silence 6 b2', 'warn size 0 null', 'warn quiet 0 null']);
  const readings = measures.shots.map(({ id, read, letters, cut }) => ({ id, read, letters, cut }));
  assert.deepEqual(readings, [
    { id: 'h1', read: undefined, letters: undefined, cut: undefined },
    { id: 'b1', read: 5, letters: null, cut: 0 },
    { id: 'b2', read: 5, letters: null, cut: 0 },
  ]);
  assert.deepEqual(measures.shots[2].window, { x: 0, y: 1300, w: 1080, h: 600 });
});

/**
 * A made-up ad of 8 s at 540 x 960 whose clocks matter. The picture: 2 s of moving test picture (the opening), then a
 * page of small letters (cells of 1 px: 10 px tall, 20 px of the canvas) and from frame 135 (5.625 s) a page of large
 * ones (42 px of the canvas), both with a square moving below them. The sound is a stream of its own that starts at
 * 2 s and stops at 5 s: raw samples of it carry no times.
 */
async function clockAd() {
  const work = join(dir, 'files');
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, 'small.pgm'), page([180, 200, 220, 240, 260, 280, 300].map((y) => ['Oop Oop Oop Oop', y]), 1));
  writeFileSync(join(work, 'large.pgm'), page([180, 230, 280, 330].map((y) => ['Oop Oop Oop', y])));
  const file = join(work, 'clocks.mkv');
  await run([
    ...['-f', 'lavfi', '-i', 'testsrc2=s=540x960:r=24:d=2'],
    ...['-loop', '1', '-framerate', '24', '-i', join(work, 'small.pgm')],
    ...['-loop', '1', '-framerate', '24', '-i', join(work, 'large.pgm')],
    ...['-f', 'lavfi', '-i', 'color=c=white:s=40x40:r=24'],
    ...['-f', 'lavfi', '-i', 'color=c=white:s=40x40:r=24'],
    ...['-itsoffset', '2', '-f', 'lavfi', '-i', 'sine=f=440:sample_rate=48000:d=3'],
    '-filter_complex',
    [
      '[0:v]format=gray,setsar=1[a]',
      "[1:v][3:v]overlay=x='mod(n*12,500)':y=700,trim=end_frame=87,setpts=PTS-STARTPTS,format=gray,setsar=1[s]",
      "[2:v][4:v]overlay=x='mod(n*12,500)':y=700,trim=end_frame=57,setpts=PTS-STARTPTS,format=gray,setsar=1[l]",
      '[a][s][l]concat=n=3:v=1:a=0[v]',
    ].join(';'),
    ...['-map', '[v]', '-map', '5:a', '-c:v', 'ffv1', '-c:a', 'pcm_s16le', file],
  ]);
  return file;
}

test('the sound and the frames read are on the video clock', { skip: noTools }, async () => {
  const file = await clockAd();
  const shots = [
    { id: 'h1', kind: 'presenter', start: 0, seconds: 2 },
    { id: 'b1', kind: 'footage', start: 2, seconds: 5.75 },
    { id: 'b2', kind: 'card', start: 7.75, seconds: 0.25 },
  ];
  const { findings, measures } = await checkVideo(file, { shots, window: { x: 0, y: 300, w: 1080, h: 900 } });
  // Nothing is heard before the sound starts nor after it stops, each in the shot it falls in; the loudest moment is
  // on the same clock, while the sound plays.
  assert.deepEqual(measures.silence, [
    { from: 0, to: 2 },
    { from: 5, to: 8 },
  ]);
  assert.ok(measures.peak_at >= 2 && measures.peak_at < 5, `peak at ${measures.peak_at}`);
  assert.deepEqual(brief(findings), ['fail silence 0 h1', 'fail silence 5 b1', 'warn size 0 null', 'warn quiet 0 null', 'warn small-letters 2.5 b1']);
  // Read from 0.2 s into the shot to 0.2 s before its end, each frame the picture at its own second: 2.5 to 5.5 s show
  // the small page and 6 to 7.5 s the large one. Small for 3.5 s, readable for 2: most of the shot is not read.
  const { read, letters, letters_at, small, small_at, readable } = measures.shots[1];
  assert.deepEqual({ read, letters, letters_at, small, small_at, readable }, { read: 11, letters: 42, letters_at: 6, small: 3.5, small_at: 2.5, readable: 2 });
});

test("a draft's lines with no take are silent on purpose: no gap in them, and no loudness, is reported", () => {
  const quiet = [{ from: 0, to: 4.3 }, { from: 10, to: 12 }];
  // The draft of before: a fail for the opening it left silent on purpose, and the whole called too quiet.
  assert.deepEqual(brief(findingsOf(fine({ loudness: -22, silence: [{ from: 0, to: 4.3 }, { from: 10.2, to: 11.8 }] }))), ['fail silence 0 h1', 'fail silence 10.2 b2', 'warn quiet 0 null']);
  assert.deepEqual(findingsOf(fine({ loudness: -22, silence: [{ from: 0, to: 4.3 }, { from: 10.2, to: 11.8 }], quiet })), []);
  // Nothing heard at all is no fault of a draft before any take; a gap outside its silent lines still is.
  assert.deepEqual(findingsOf(fine({ loudness: null, silence: [], quiet })), []);
  assert.deepEqual(brief(findingsOf(fine({ silence: [{ from: 15, to: 17 }], quiet }))), ['fail silence 15 b2']);
  // What the silent lines cannot explain is still said.
  assert.deepEqual(brief(findingsOf(fine({ peak: -0.4, quiet }))), ['warn peak 5 b1']);
  assert.deepEqual(brief(findingsOf(fine({ sound: false, quiet }))), ['fail no-sound 0 null']);
});

test('the glimpse of the result an opening starts on is not held to reading size: its figure is read above it', () => {
  const shots = [{ id: 'h1', kind: 'footage', glimpse: true, window: { x: 0, y: 934, w: 1080, h: 290 }, start: 0, end: 2, read: 3, letters: 20, letters_at: 1, small: 0.5, small_at: 1, readable: 0.5, cut: 0 }];
  assert.ok(!findingsOf(fine({ shots })).some((finding) => finding.id === 'small-letters'));
  assert.ok(findingsOf(fine({ shots: [{ ...shots[0], glimpse: undefined }] })).some((finding) => finding.id === 'small-letters'), 'any other shot is');
});
