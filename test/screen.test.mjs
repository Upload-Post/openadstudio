import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-screen-test-'));
process.env.OPENADSTUDIO_HOME = dir;

const { READER, activity, backgroundOf, clustersOf, columnsOf, coreOf, describe, figureBox, joinMarks, legibleWidth, letterHeights, median, readFrame, readLines, readScreen, runsOf, snapRect, snapToInk, spaceOf, spread, textLines, trustedHeights } =
  await import('../server/screen.mjs');
const footage = await import('../server/footage.mjs');
const { probe, videoTools } = await import('../server/media.mjs');

after(() => rmSync(dir, { recursive: true, force: true }));

// ---------------------------------------------------------------- drawing

function frame(width, height, background) {
  return { width, height, gray: new Uint8Array(width * height).fill(background) };
}

function box(picture, x, y, w, h, value) {
  for (let row = y; row < y + h; row += 1) picture.gray.fill(value, row * picture.width + x, row * picture.width + x + w);
}

// A tiny font on a grid of cells: three rows above the small letters, five for them, three below.
const GLYPHS = {
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.', '.....', '.....', '.....'],
  o: ['.....', '.....', '.....', '.###.', '#...#', '#...#', '#...#', '.###.', '.....', '.....', '.....'],
  p: ['.....', '.....', '.....', '####.', '#...#', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  l: ['..#..', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..', '.....', '.....', '.....'],
};

/** Writes `text` from its top-left corner, each cell `k` px: letters 5 cells wide and 1 apart, a space 3 more. */
function write(picture, text, x, y, { k = 3, ink = 230 } = {}) {
  let at = x;
  for (const letter of text) {
    if (letter === ' ') {
      at += 3 * k;
      continue;
    }
    GLYPHS[letter].forEach((line, row) => [...line].forEach((cell, column) => cell === '#' && box(picture, at + column * k, y + row * k, k, k, ink)));
    at += 6 * k;
  }
}

// ---------------------------------------------------------------- small pure parts

test('medians, runs and clusters', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([NaN, 5]), 5);
  assert.equal(median([]), null);

  assert.deepEqual(runsOf([0, 3, 4, 0, 0, 5]), [[1, 3], [5, 6]]);
  assert.deepEqual(runsOf([0, 3, 4, 0, 0, 5], 3), [[2, 3], [5, 6]]);
  assert.deepEqual(runsOf([]), []);

  // A gap of two is bridged when gaps under three are; a gap of three is not.
  assert.deepEqual(clustersOf([1, 1, 0, 0, 1, 0, 0, 0, 1], 3), [[0, 5], [8, 9]]);
  assert.deepEqual(clustersOf([0, 0], 3), []);
});

test('the spread of a mass leaves out its thinnest ends', () => {
  // 100 in all. Trimming 2 drops only the empty columns; trimming 10 also drops the two 5s at the start.
  assert.deepEqual(spread([0, 0, 5, 5, 0, 90, 0, 0], 0.02), [2, 6]);
  assert.deepEqual(spread([0, 0, 5, 5, 0, 90, 0, 0], 0.1), [5, 6]);
  assert.deepEqual(spread([0, 0, 5, 5, 0, 90, 0, 0]), [2, 6]);
  assert.equal(spread([0, 0, 0]), null);
});

test('the background is the most common grey, in steps of 4', () => {
  const picture = frame(10, 10, 200);
  box(picture, 0, 0, 10, 3, 20);
  // 70 pixels of 200 (bin 50) against 30 of 20 (bin 5): 50 × 4 + 2.
  assert.equal(backgroundOf(picture.gray, 10, 0, 10, 0, 10, 1), 202);
  assert.equal(backgroundOf(picture.gray, 10, 0, 10, 0, 3, 1), 22);
});

test('the core of a line is the band of its small letters, whatever borders it', () => {
  // The rows of one "Oop" word, in cells: capitals above, small letters in rows 3 to 7, the p below.
  // The 90th percentile is 9, so rows holding 3.15 or more are core.
  assert.deepEqual(coreOf([3, 2, 2, 9, 6, 6, 6, 10, 1, 1, 1]), [3, 8]);
  // The same between the top and bottom of a box: its rows are fuller still, but there are only two of them.
  assert.deepEqual(coreOf([40, 0, 2, 2, 9, 6, 6, 6, 10, 1, 1, 0, 40]), [4, 9]);
  // Faint marks above and below a short line (what is left of a box, an icon): 33 rows of 4 around 7 of text.
  // The 90th percentile is 20, so the bar is 7; at the 75th it would be 4 and the core would take all 40 rows.
  const faint = (rows) => new Array(rows).fill(4);
  assert.deepEqual(coreOf([...faint(16), 9, 20, 20, 20, 20, 20, 9, ...faint(17)]), [16, 23]);
});

test('the widest view that keeps the letters readable', () => {
  const source = { width: 1920, height: 1080 };
  const window = { width: 960, height: 540 };
  // 24 px letters drawn 960 px wide reach 42 px when the view is 24 × 960 / (42 × 1920) of the width.
  assert.equal(legibleWidth(24, { source, window }).toFixed(4), '0.2857');
  assert.equal(legibleWidth(24, { source, window, target: 30 }), 0.4);
  assert.equal(legibleWidth(100, { source, window }), 1);
  assert.equal(legibleWidth(null, { source, window }), 1);
  assert.equal(legibleWidth(24, { source: null, window }), 1);
  assert.equal(legibleWidth(30, { source: { w: 1000 }, window: { w: 1000 }, target: 60 }), 0.5);
});

// ---------------------------------------------------------------- letters

test('lines of text are found and measured from their tallest letter to their lowest', () => {
  const picture = frame(480, 270, 30);
  // With 3 px cells a line runs 11 cells (33 px); its small letters end 8 cells (24 px) below its top.
  write(picture, 'Oop Oop Oop', 20, 20);
  // No letter goes below the line here, so it is 24 px tall.
  write(picture, 'Ooo Ooo Ooo', 20, 70);
  // A filled button is not text.
  box(picture, 300, 20, 120, 36, 230);
  // A line inside an input box is measured without the box.
  write(picture, 'Oop Oop', 290, 120);
  box(picture, 285, 115, 124, 1, 230);
  box(picture, 285, 157, 124, 1, 230);
  box(picture, 285, 115, 1, 43, 230);
  box(picture, 408, 115, 1, 43, 230);
  // A line that crosses from one strip to the next is one line.
  write(picture, 'Oop Oop Oop Oop', 150, 200);

  const lines = textLines(picture.gray, picture.width, picture.height);
  assert.deepEqual(lines, [
    { x: 20, y: 20, w: 177, h: 33, base: 43, xh: 15 },
    { x: 20, y: 70, w: 177, h: 24, base: 93, xh: 15 },
    { x: 150, y: 200, w: 240, h: 33, base: 223, xh: 15 },
    { x: 290, y: 120, w: 114, h: 33, base: 143, xh: 15 },
  ]);
  // Their small letters are 15 px tall (`xh`), the size a phone reader goes by (notes I7 4).
  // Every line stands 24 px above the line its letters sit on, so each reads 24 × 1.3, descender or not.
  assert.deepEqual(letterHeights(lines), [31, 31, 31, 31]);
  const read = readFrame(picture.gray, picture.width, picture.height);
  assert.equal(read.background, 30);
  assert.deepEqual(
    read.lines.map((line) => line.letters),
    [31, 31, 31, 31]
  );
});

test('the stems of tall letters are part of their line', () => {
  // In "olo" the l is one stem as tall as the line: a column inked from top to bottom that is no border.
  const picture = frame(480, 160, 30);
  write(picture, 'olo olo olo', 20, 40);
  const lines = textLines(picture.gray, 480, 160);
  assert.deepEqual(lines, [{ x: 20, y: 40, w: 177, h: 24, base: 63, xh: 15 }]);
  assert.deepEqual(letterHeights(lines), [31]);
});

test('marks on a textured background are not a line of text', () => {
  // Fabric, hair or a shelf: words' worth of crisp marks in a row, on a weave of two greys 40 apart.
  const fabric = frame(480, 160, 0);
  for (let y = 0; y < 160; y += 1) for (let x = 0; x < 480; x += 1) fabric.gray[y * 480 + x] = (x + y) % 2 ? 100 : 140;
  write(fabric, 'Oop Oop Oop', 20, 40, { ink: 0 });
  assert.deepEqual(textLines(fabric.gray, 480, 160), []);
  // Still there a moment later, as in a talking head: no letters all the same.
  const read = readFrame(fabric.gray, 480, 160);
  assert.equal(describe({ frames: [read, read], motion: { change: [0, 0], still: [], busy: [] } }).letters, null);
  // The same marks on a plain background are text.
  const plain = frame(480, 160, 120);
  write(plain, 'Oop Oop Oop', 20, 40, { ink: 0 });
  assert.deepEqual(textLines(plain.gray, 480, 160), [{ x: 20, y: 40, w: 177, h: 33, base: 63, xh: 15 }]);
});

test('a line cut by the edge of the frame, or too short to be a line, is left out', () => {
  const top = frame(240, 100, 30);
  write(top, 'Oop Oop Oop', 20, 0);
  assert.deepEqual(textLines(top.gray, 240, 100), []);
  const word = frame(240, 100, 30);
  write(word, 'Oop', 20, 30);
  assert.deepEqual(textLines(word.gray, 240, 100), []);
  const line = frame(240, 100, 30);
  write(line, 'Oop Oop Oop', 20, 30);
  assert.deepEqual(textLines(line.gray, 240, 100), [{ x: 20, y: 30, w: 177, h: 33, base: 53, xh: 15 }]);
});

test('a line reads the same size whether or not a letter of it goes below the line', () => {
  // Three lines of one type stand 24 px above their line; two have descenders and one has none: 24 × 1.3 each.
  const lines = [
    { x: 0, y: 10, w: 200, h: 33, base: 33, xh: 15 },
    { x: 0, y: 60, w: 200, h: 33, base: 83, xh: 15 },
    { x: 0, y: 110, w: 200, h: 24, base: 133, xh: 15 },
  ];
  assert.deepEqual(letterHeights(lines), [31, 31, 31]);
  // Nor on which other lines share the frame.
  assert.deepEqual(letterHeights(lines.slice(1)), [31, 31]);
  assert.deepEqual(letterHeights(lines.slice(2)), [31]);
  // A line whose height above its base cannot be told keeps its own height.
  assert.deepEqual(
    letterHeights([
      { y: 0, h: 20, base: 2 },
      { y: 0, h: 20, base: 40 },
    ]),
    [20, 20]
  );
});

test('a frame counts for letters when three lines agree, or for the lines that stay put', () => {
  const line = (y, h) => ({ x: 10, y, w: 100, h, letters: h });
  const frames = [
    // A page: all its lines count, the odd one too.
    { lines: [line(10, 20), line(40, 20), line(70, 22), line(200, 60)] },
    // Two lines: the first is still there a second later, the second is not.
    { lines: [line(300, 14), line(500, 40)] },
    { lines: [line(302, 15), line(800, 9)] },
    // Alone and gone the next moment: hair or fabric, not text.
    { lines: [line(600, 30)] },
  ];
  assert.deepEqual(trustedHeights(frames), [[20, 20, 22, 60], [14], [15], []]);
});

// ---------------------------------------------------------------- activity

/** 5 s at 10 fps of a 192 × 108 screen: a caret blinks, nine letters are typed with a pause of 0.3 s, then nothing moves. */
function typing() {
  const frames = [];
  for (let index = 0; index < 50; index += 1) {
    const picture = frame(192, 108, 40);
    // On for frames 0 to 4 and 10 to 14, off from 15.
    if (index < 20 && Math.floor(index / 5) % 2 === 0) box(picture, 100, 20, 1, 6, 220);
    // A letter a frame from 2.0 s to 2.4 s, then from 2.8 s to 3.1 s.
    const typed = Math.max(0, Math.min(5, index - 19)) + Math.max(0, Math.min(4, index - 27));
    for (let letter = 0; letter < typed; letter += 1) box(picture, 40 + 4 * letter, 50, 3, 6, 220);
    frames.push(picture.gray);
  }
  return frames;
}

test('activity: still while only a caret blinks, busy while typing, short pauses included', () => {
  const motion = activity({ width: 192, height: 108 });
  for (const picture of typing()) motion.push(picture);
  const read = motion.finish(5);
  // 20,736 pixels, so up to 10 may drift from the start of a still stretch (the caret is 6).
  assert.deepEqual(read.still, [
    { from: 0, to: 1.9 },
    { from: 3.1, to: 5 },
  ]);
  assert.equal(read.busy.length, 1);
  assert.equal(read.busy[0].from, 1.9);
  assert.equal(read.busy[0].to, 3.1);
  // Letters in columns 40 to 74 and rows 50 to 55.
  const { x, y, w, h } = read.busy[0].box;
  assert.deepEqual([x * 192, y * 108, w * 192, h * 108].map((value) => Math.round(value * 1e6) / 1e6), [40, 50, 35, 6]);
  // Pixels that changed in each second: the caret (6) twice in the first, then 18 a letter.
  assert.deepEqual(
    read.change,
    [6, 6 + 18, 4 * 18 + 3 * 18, 18, 0].map((pixels) => pixels / 20736)
  );
});

test('activity: a recording that never settles is busy from start to end; seconds can be grouped', () => {
  const moving = activity({ width: 192, height: 108 });
  for (let index = 0; index < 20; index += 1) {
    const picture = frame(192, 108, 40);
    box(picture, 10 + 4 * index, 30, 4, 8, 220);
    moving.push(picture.gray);
  }
  const read = moving.finish(2);
  assert.deepEqual(read.still, []);
  assert.deepEqual(
    read.busy.map(({ from, to }) => [from, to]),
    [[0, 2]]
  );

  const grouped = activity({ width: 192, height: 108, step: 2 });
  for (const picture of typing()) grouped.push(picture);
  // Two seconds a value: caret and the first letter, the next eight letters, nothing.
  assert.deepEqual(grouped.finish(5).change, [6 + 18, 8 * 18, 0].map((pixels) => pixels / 20736));
  assert.deepEqual(activity({ width: 10, height: 10 }).finish(3), { change: [0, 0, 0], still: [], busy: [] });

  // With no length known, the last frame stays on screen for one frame.
  const unknown = activity({ width: 10, height: 10 });
  for (let index = 0; index < 20; index += 1) unknown.push(new Uint8Array(100));
  assert.deepEqual(unknown.finish(null), { change: [0, 0], still: [{ from: 0, to: 2 }], busy: [] });
});

test('activity: a slow fade is change and is busy, though no two frames differ much', () => {
  const motion = activity({ width: 192, height: 108 });
  for (let index = 0; index < 40; index += 1) {
    const picture = frame(192, 108, 40);
    // From 1 s to 2.5 s a panel brightens 12 levels a frame, under the 16 that count between two frames.
    box(picture, 60, 30, 40, 30, 40 + 12 * Math.max(0, Math.min(15, index - 10)));
    motion.push(picture.gray);
  }
  const read = motion.finish(4);
  // The panel's 1,200 pixels moved away from where each of those seconds began.
  assert.deepEqual(read.change, [0, 1200 / 20736, 1200 / 20736, 0]);
  assert.deepEqual(read.still, [
    { from: 0, to: 1.1 },
    { from: 2.4, to: 4 },
  ]);
  assert.equal(read.busy.length, 1);
  assert.deepEqual([read.busy[0].from, read.busy[0].to], [1.1, 2.4]);
  const { x, y, w, h } = read.busy[0].box;
  // Where the panel is: columns 60 to 99, rows 30 to 59.
  assert.deepEqual([x * 192, y * 108, w * 192, h * 108].map((value) => Math.round(value * 1e6) / 1e6), [60, 30, 40, 30]);
});

test('the reading puts letters in file pixels, trusts only real text and rounds what it keeps', () => {
  const line = (y, h) => ({ x: 0, y, w: 100, h, letters: h });
  const reading = describe({
    frames: [
      { lines: [line(10, 20), line(40, 20), line(70, 22)], background: 30 },
      { lines: [line(300, 60)], background: 30 },
      { lines: [line(10, 30), line(50, 30), line(90, 30)], background: 240 },
    ],
    step: 2,
    scale: 2,
    motion: { change: [0.01234, 0, 0.5], still: [{ from: 0.12, to: 2.04 }], busy: [{ from: 2.04, to: 4.96, box: { x: 0.12345, y: 0.5, w: 0.2, h: 0.1 } }] },
    seconds: 5,
  });
  assert.deepEqual(reading, {
    version: READER,
    // The median of 20, 20, 22, 30, 30 and 30 is 26, read at half size.
    letters: 52,
    per_second: [
      { at: 0, letters: 40, change: 0.012 },
      { at: 2, letters: null, change: 0 },
      { at: 4, letters: 60, change: 0.5 },
    ],
    still: [{ from: 0.1, to: 2 }],
    busy: [{ from: 2, to: 5, box: { x: 0.123, y: 0.5, w: 0.2, h: 0.1 } }],
    light: false,
  });
  // A picture with no text.
  assert.deepEqual(describe({ frames: [{ lines: [], background: 250 }], motion: { change: [0], still: [], busy: [] } }), {
    version: READER,
    letters: null,
    per_second: [{ at: 0, letters: null, change: 0 }],
    still: [],
    busy: [],
    light: true,
  });
});

test('a rough rectangle snaps to the whole words it is mostly over', () => {
  const picture = frame(200, 100, 255);
  // One line 16 px tall: letters 6 px wide and 2 px apart; words at 20 to 58, 70 to 116 and 130 to 168.
  for (const [from, letters] of [
    [20, 5],
    [70, 6],
    [130, 5],
  ])
    for (let at = 0; at < letters; at += 1) box(picture, from + 8 * at, 40, 6, 16, 0);
  // Most of the second word and a corner of the third.
  assert.deepEqual(snapRect(picture.gray, 200, 100, { x: 0.375, y: 0.38, w: 0.3, h: 0.2 }), { x: 0.35, y: 0.4, w: 0.23, h: 0.16 });
  // Only grazing the line still finds it.
  assert.deepEqual(snapRect(picture.gray, 200, 100, { x: 0.375, y: 0.5, w: 0.3, h: 0.1 }), { x: 0.35, y: 0.4, w: 0.23, h: 0.16 });
  // Nothing under it: the rectangle comes back as it was, kept inside the frame and rounded like any other.
  assert.deepEqual(snapRect(picture.gray, 200, 100, { x: 0.5, y: 0.8, w: 0.9, h: 0.1 }), { x: 0.5, y: 0.8, w: 0.5, h: 0.1 });
  assert.deepEqual(snapRect(picture.gray, 200, 100, { x: 0.123456, y: 0.8, w: 0.2, h: 0.1 }), { x: 0.1235, y: 0.8, w: 0.2, h: 0.1 });
  // A rectangle with no area covers no ink, even over a word.
  assert.deepEqual(snapRect(picture.gray, 200, 100, { x: 0.45, y: 0.4, w: 0, h: 0.16 }), { x: 0.45, y: 0.4, w: 0, h: 0.16 });
  assert.deepEqual(snapRect(picture.gray, 200, 100, { x: 0.45, y: 0.45, w: 0.1, h: 0 }), { x: 0.45, y: 0.45, w: 0.1, h: 0 });
});

test('a rectangle over the words in a field snaps to the words, not to the field round them', () => {
  // A field with a 1 px outline from 10,34 to 190,64, and one word 14 px tall in it, at 40 to 94.
  const picture = frame(200, 100, 255);
  box(picture, 10, 34, 180, 1, 120);
  box(picture, 10, 64, 180, 1, 120);
  box(picture, 10, 34, 1, 31, 120);
  box(picture, 189, 34, 1, 31, 120);
  for (let at = 0; at < 7; at += 1) box(picture, 40 + 8 * at, 43, 6, 14, 0);
  // The planner's box round the word, a little loose: the word, as tall as its letters.
  assert.deepEqual(snapRect(picture.gray, 200, 100, { x: 0.18, y: 0.38, w: 0.32, h: 0.22 }), { x: 0.2, y: 0.43, w: 0.27, h: 0.14 });
});

test('a rectangle over part of a word takes all of it, however far apart its letters stand', () => {
  // A line of blocks 14 px tall and 5 wide: letters 1 to 5 px apart, words 9 and 10 apart, the dot of an i 2 px above one.
  const picture = frame(300, 80, 255);
  const words = [
    [20, [1, 3, 5, 2]],
    [65, [2, 4]],
    [96, [3, 1]],
  ];
  for (const [from, gaps] of words) {
    let at = from;
    for (const gap of [...gaps, null]) {
      box(picture, at, 30, 5, 14, 0);
      if (gap !== null) at += 5 + gap;
    }
  }
  box(picture, 72, 26, 5, 2, 0);
  const px = (x0, y0, x1, y1) => ({ x: Math.round((x0 / 300) * 1e4) / 1e4, y: Math.round((y0 / 80) * 1e4) / 1e4, w: Math.round(((x1 - x0) / 300) * 1e4) / 1e4, h: Math.round(((y1 - y0) / 80) * 1e4) / 1e4 });
  // Over the end of the first word, past its widest gap: all of the word, 20 to 56.
  assert.deepEqual(snapRect(picture.gray, 300, 80, px(43, 28, 58, 46)), px(20, 30, 56, 44));
  // Over the last two letters of the second: all of it, 65 to 86, and the dot above it.
  assert.deepEqual(snapRect(picture.gray, 300, 80, px(71, 28, 88, 46)), px(65, 26, 86, 44));
});

test('the dots of i, accents and underlines belong to the line beside them', () => {
  // A dot 2 rows tall 2 rows above its letters, a line on its own, then letters with an underline.
  assert.deepEqual(joinMarks([[10, 12], [14, 24], [40, 50], [70, 80], [82, 83]]), [[10, 24], [40, 50], [70, 83]]);
  // A dot between two lines goes with the nearer.
  assert.deepEqual(joinMarks([[0, 10], [17, 19], [21, 31]]), [[0, 10], [17, 31]]);
  // Two lines of one size stay two, however close.
  assert.deepEqual(joinMarks([[0, 10], [11, 21]]), [[0, 10], [11, 21]]);
  assert.deepEqual(joinMarks([]), []);
});

test('a space is the first gap size well apart from the gaps between letters', () => {
  // Proportional type standing 20 px above its line: letters 1 to 4 px apart, words 7 to 9.
  assert.equal(spaceOf([1, 2, 3, 4, 2, 7, 1, 3, 8, 9, 2], 20), 7);
  // Monospaced: letters up to 6 px apart, words 18.
  assert.equal(spaceOf([3, 4, 5, 6, 18, 4, 19], 20), 18);
  // The wider gap before another column of the page is not the space.
  assert.equal(spaceOf([1, 2, 3, 4, 7, 8, 20], 20), 7);
  // No clear step: 0.4 times the height.
  assert.equal(spaceOf([2, 3, 4, 5], 20), 8);
  assert.equal(spaceOf([], 0), 3);
});

// ---------------------------------------------------------------- a figure in a line

test('the columns of a line: its words, and each run of ink in it', () => {
  const picture = frame(200, 40, 30);
  // Cells of 2 px: letters 10 px wide, 2 px apart, and 8 px between the words.
  write(picture, 'Oop Oop', 10, 5, { k: 2 });
  const [line] = textLines(picture.gray, 200, 40);
  const { words, runs } = columnsOf(picture.gray, 200, 40, line);
  assert.deepEqual(words, [[10, 44], [52, 86]]);
  assert.deepEqual(runs, [[10, 20], [22, 32], [34, 44], [52, 62], [64, 74], [76, 86]]);
});

/** A line as readLines and columnsOf give it: "It had 1,922 views, 1,646 reach", 30 px tall from y 100. */
const answer = () => ({
  x: 0,
  y: 100,
  w: 400,
  h: 30,
  text: 'It had 1,922 views, 1,646 reach',
  words: [[0, 20], [30, 66], [78, 148], [158, 238], [250, 320], [330, 400]],
  // The comma after "views" is a narrow run of its own, 6 px after the word.
  runs: [[0, 20], [30, 66], [78, 90], [93, 97], [100, 148], [158, 226], [232, 238], [250, 320], [330, 400]],
});

test('a figure is found in the line that reads it, with the word after it and without the comma', () => {
  // From the "1" to the end of "views", 12 px of room on its left (to "had") and 6 on its right (to the comma).
  assert.deepEqual(figureBox([answer()], '1,922', { unit: 'views' }), { x: 78, y: 100, w: 148, h: 30, room: { left: 12, right: 6 } });
  // Without a word to take along: the figure alone, its comma inside it kept.
  assert.deepEqual(figureBox([answer()], '1922'), { x: 78, y: 100, w: 70, h: 30, room: { left: 12, right: 10 } });
  // A word after it that does not read as the unit is left out.
  assert.equal(figureBox([{ ...answer(), text: 'It had 1,922 v, 1,646 reach' }], '1,922', { unit: 'views' }).w, 70);
  // Nowhere for sure: a figure it does not read, a line read as more words than its ink has, a figure read where ink
  // too narrow for it is written. Never a box on the wrong words.
  assert.equal(figureBox([answer()], '41'), null);
  assert.equal(figureBox([{ ...answer(), text: 'It had 1,922 views, 1,646 reach today' }], '1,922'), null);
  assert.equal(figureBox([{ ...answer(), words: [[0, 20], [30, 66], [78, 82], [158, 238], [250, 320], [330, 400]] }], '1,922'), null);
  // In two lines, the one nearest what the shot is about.
  const lower = { ...answer(), y: 300 };
  assert.equal(figureBox([answer(), lower], '1,922', { near: { x: 100, y: 320 } }).y, 300);
  assert.equal(figureBox([answer(), lower], '1,922', { near: { x: 100, y: 90 } }).y, 100);
});

test('a reading that fails leaves the footage entry without it; a stop is passed on', async () => {
  const entry = { file: 'demo.mp4', screen: { letters: 1 } };
  assert.equal(await footage.withReading(entry, '/nowhere/demo.mp4', { read: async () => Promise.reject(new Error('broken')) }), entry);
  assert.equal('screen' in entry, false);
  const read = await footage.withReading({ file: 'demo.mp4' }, '/somewhere/demo.mp4', { read: async (path) => ({ letters: 30, path }) });
  assert.deepEqual(read.screen, { letters: 30, path: '/somewhere/demo.mp4' });
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(footage.withReading({}, '/x.mp4', { signal: stop.signal, read: async () => Promise.reject(new Error('Stopped.')) }), /Stopped/);
});

// ---------------------------------------------------------------- with ffmpeg, when it is installed

const tools = await videoTools();
const noTools = tools.ffmpeg && tools.ffprobe ? false : 'needs ffmpeg';

/** 4 s at 10 fps, 384 × 216: four lines of text and, from 2 s, a bar that grows for half a second. */
function recording() {
  const frames = [];
  for (let index = 0; index < 40; index += 1) {
    const picture = frame(384, 216, 30);
    for (const [text, y] of [
      ['Oop Oop Oop', 20],
      ['Oop Oop Oop', 50],
      ['Ooo Ooo Ooo', 80],
      ['Oop Oop Oop', 110],
    ])
      write(picture, text, 20, y, { k: 2 });
    if (index >= 20) box(picture, 100, 180, Math.min(50, 10 * (index - 19)), 10, 255);
    frames.push(picture.gray);
  }
  return frames;
}

/** Feeds grey frames of 384 × 216 to ffmpeg, `rate` a second, with `output` (its options and file); resolves with what it wrote to a pipe. */
function feed(frames, output, { rate = 10 } = {}) {
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', '384x216', '-r', String(rate), '-i', '-', ...output];
  return new Promise((resolve, reject) => {
    const child = spawn(tools.ffmpeg, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [];
    let err = '';
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => (err += chunk));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(err))));
    child.stdin.end(Buffer.concat(frames.map((picture) => Buffer.from(picture.buffer, picture.byteOffset, picture.byteLength))));
  });
}

/** Grey frames into a lossless file (PNG frames, in a MOV for a video), so what is read back is what was drawn. */
const encode = (frames, file) => feed(frames, [...(frames.length > 1 ? ['-c:v', 'png'] : ['-frames:v', '1']), file]);

// Lines of 22 px (11 cells of 2 px) whose letters stand 16 px above their line: 16 × 1.3 = 21. The bar fills
// columns 50 to 74 and rows 90 to 94 of the 192 × 108 copy.
const RECORDING = {
  version: READER,
  letters: 21,
  per_second: [
    { at: 0, letters: 21, change: 0 },
    { at: 1, letters: 21, change: 0.001 },
    { at: 2, letters: 21, change: 0.005 },
    { at: 3, letters: 21, change: 0 },
  ],
  still: [
    { from: 0, to: 1.9 },
    { from: 2.4, to: 4 },
  ],
  busy: [{ from: 1.9, to: 2.4, box: { x: 0.26, y: 0.833, w: 0.13, h: 0.046 } }],
  light: false,
};
const PICTURE = { version: READER, letters: 21, per_second: [{ at: 0, letters: 21, change: 0 }], still: [], busy: [], light: false };

test('a recording and a picture are read through ffmpeg', { skip: noTools }, async () => {
  const work = join(dir, 'files');
  mkdirSync(work, { recursive: true });
  const frames = recording();
  await encode(frames, join(work, 'demo.mov'));
  await encode(frames.slice(0, 1), join(work, 'shot.png'));
  assert.deepEqual(await readScreen(join(work, 'demo.mov')), RECORDING);
  assert.deepEqual(await readScreen(join(work, 'shot.png')), PICTURE);
  await assert.rejects(readScreen(join(work, 'missing.mov')));
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(readScreen(join(work, 'demo.mov'), { signal: stop.signal }));
});

test('a recording that does not say how long it is is read to its end', { skip: noTools }, async () => {
  // Written to a pipe, as a browser writes its own recording: no length in it, and still a video.
  const work = join(dir, 'files');
  mkdirSync(work, { recursive: true });
  const file = join(work, 'piped.mkv');
  writeFileSync(file, await feed(recording(), ['-c:v', 'ffv1', '-f', 'matroska', 'pipe:1']));
  assert.equal((await probe(file)).seconds, 0);
  assert.deepEqual(await readScreen(file), RECORDING);
});

test('the last part of a second is read too', { skip: noTools }, async () => {
  // 4.2 s: a fifth reading, from 4 s on, though less than half of that second is there.
  const work = join(dir, 'files');
  mkdirSync(work, { recursive: true });
  const frames = recording();
  await encode([...frames, ...frames.slice(-2)], join(work, 'longer.mov'));
  const read = await readScreen(join(work, 'longer.mov'));
  assert.deepEqual(
    read.per_second.map((entry) => [entry.at, entry.letters]),
    [0, 1, 2, 3, 4].map((at) => [at, 21])
  );
});

test('a rectangle snaps on the frame on screen at that moment, up to the end', { skip: noTools }, async () => {
  const work = join(dir, 'files');
  mkdirSync(work, { recursive: true });
  // A recording that writes a frame only when something changes: its text moves down at 3 s, its last frame comes at 4 s, it ends at 5 s.
  const top = frame(384, 216, 30);
  write(top, 'Oop Oop Oop', 20, 20);
  const low = frame(384, 216, 30);
  write(low, 'Oop Oop Oop', 20, 120);
  const file = join(work, 'changes.mov');
  await feed([top.gray, low.gray, low.gray], ['-vf', "settb=1/1000,setpts='if(eq(N,0),0,(N+2)*1000)'", '-fps_mode', 'passthrough', '-c:v', 'png', file], { rate: 1 });
  const overTop = { x: 0.06, y: 0.08, w: 0.1, h: 0.2 };
  const overLow = { x: 0.06, y: 0.54, w: 0.1, h: 0.2 };
  // At 2.9 s the text is still at the top, though the next frame is a tenth of a second away.
  const early = await snapToInk(file, 2.9, overTop);
  assert.deepEqual(early, snapRect(top.gray, 384, 216, overTop));
  assert.notDeepEqual(early, overTop);
  // At the end and past it, the last frame is on screen.
  for (const at of [5, 60]) assert.deepEqual(await snapToInk(file, at, overLow), snapRect(low.gray, 384, 216, overLow));
  // So it is in the last tenth of a second of a recording at 10 frames a second.
  const frames = recording();
  await encode(frames, join(work, 'ten.mov'));
  const overWord = { x: 0.06, y: 0.08, w: 0.08, h: 0.12 };
  const late = await snapToInk(join(work, 'ten.mov'), 3.98, overWord);
  assert.deepEqual(late, snapRect(frames[39], 384, 216, overWord));
  assert.notDeepEqual(late, overWord);
  // Past the end of a file that does not say how long it is, there is no frame to look at: the rectangle comes back, rounded.
  const piped = join(work, 'piped-late.mkv');
  writeFileSync(piped, await feed(frames, ['-c:v', 'ffv1', '-f', 'matroska', 'pipe:1']));
  assert.deepEqual(await snapToInk(piped, 60, { x: 0.123456, y: 0.08, w: 0.08, h: 0.12 }), { x: 0.1235, y: 0.08, w: 0.08, h: 0.12 });
  await assert.rejects(snapToInk(join(work, 'missing.mov'), 1, overWord));
});

test('the words of a line are read through ffmpeg’s ocr, and a figure is found in them', { skip: tools.ocr ? false : 'needs an ffmpeg with ocr' }, async () => {
  const work = join(dir, 'ocr');
  mkdirSync(work, { recursive: true });
  // A dark screen with a line of light text, written with the look's own font.
  const font = join(import.meta.dirname, '..', 'assets', 'fonts', 'Montserrat-SemiBold.ttf').replace(/\\/g, '/');
  const file = join(work, 'answer.png');
  await new Promise((resolve, reject) => {
    const child = spawn(tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x1e1e1e:s=960x200,drawtext=fontfile='${font}':text='It had 1,922 views, 1,646 reach':fontcolor=0xdddddd:fontsize=40:x=40:y=70`, '-frames:v', '1', file]);
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`))));
  });
  const gray = await feedBack(file, 960, 200);
  const lines = textLines(gray, 960, 200);
  assert.equal(lines.length, 1);
  const texts = await readLines(file, 0, lines, { size: { width: 960, height: 200 }, dir: work });
  assert.equal(texts.length, 1);
  assert.match(texts[0], /1,922 views/);
  const found = figureBox(lines.map((line, index) => ({ ...line, ...columnsOf(gray, 960, 200, line), text: texts[index] })), '1,922', { unit: 'views' });
  // From the "1" to the "s" of views: inside the line, short of its end, never its first word.
  assert.ok(found && found.x > 150 && found.x + found.w < 600, JSON.stringify(found));
  assert.ok(found.room.right > 0 && found.room.left > 0);
  // Its files are gone, and no lines means nothing to run.
  assert.deepEqual(await readLines(file, 0, [], { size: { width: 960, height: 200 }, dir: work }), []);
  assert.deepEqual(readdirSync(work), ['answer.png']);
});

/** A picture's grey pixels, as ffmpeg decodes it at its own size. */
function feedBack(file, width, height) {
  return new Promise((resolve, reject) => {
    const child = spawn(tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', file, '-frames:v', '1', '-vf', `scale=${width}:${height},format=gray`, '-f', 'rawvideo', '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(new Uint8Array(Buffer.concat(out))) : reject(new Error(`ffmpeg ${code}`))));
  });
}

test('the footage index keeps the reading of each file and reads the ones indexed without it', { skip: tools.ok ? false : 'needs ffmpeg' }, async () => {
  mkdirSync(footage.footageDir(), { recursive: true });
  const frames = recording();
  await encode(frames, join(footage.footageDir(), 'demo.mov'));
  await encode(frames.slice(0, 1), join(footage.footageDir(), 'shot.png'));
  const entries = await footage.indexFootage();
  assert.deepEqual(
    entries.map((entry) => [entry.file, entry.problem, entry.screen]),
    [
      ['demo.mov', undefined, RECORDING],
      ['shot.png', undefined, PICTURE],
    ]
  );
  assert.deepEqual(
    footage.listFootage().map((file) => file.screen),
    [RECORDING, PICTURE]
  );

  // An entry written before readings existed is read again, and nothing else about it changes.
  const indexFile = join(footage.footageDir(), 'index.json');
  const index = JSON.parse(readFileSync(indexFile, 'utf8'));
  assert.match(index.note, /`screen`/);
  delete index.files[0].screen;
  index.files[0].mark = 'kept';
  writeFileSync(indexFile, JSON.stringify(index));
  const [again] = await footage.indexFootage();
  assert.equal(again.mark, 'kept');
  assert.deepEqual(again.screen, RECORDING);

  // A reading made by older rules is not shown, and is made again.
  const stale = JSON.parse(readFileSync(indexFile, 'utf8'));
  stale.files[0].screen = { ...stale.files[0].screen, version: READER - 1, letters: 99 };
  writeFileSync(indexFile, JSON.stringify(stale));
  assert.equal(footage.listFootage()[0].screen, null);
  const [redone] = await footage.indexFootage();
  assert.equal(redone.mark, 'kept');
  assert.deepEqual(redone.screen, RECORDING);
  assert.deepEqual(footage.listFootage()[0].screen, RECORDING);
  // A file is ready (length, size, sheets) before its picture is read: the samples and the plan need no reading to start.
  rmSync(indexFile);
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const reading = footage.indexFootage('default', { read: async () => (await held, { version: READER, letters: 20 }) });
  const deadline = Date.now() + 20_000;
  while (!footage.listFootage()[0].ready && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  const early = footage.listFootage()[0];
  assert.deepEqual([early.ready, early.seconds > 0, early.screen], [true, true, null]);
  release();
  await reading;
  assert.equal(footage.listFootage()[0].screen.letters, 20);
});
