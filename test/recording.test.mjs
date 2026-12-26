// Stage I1b, shots that move: the cues a plan gives the camera (wide, then, mark), how a shot's camera frames its
// recording in the band, where its highlighter lands and how the caption lands with it, how fast a recording plays
// and says so, the sounds a shot asks for, and what the owner and the planner are told when the camera cannot do what
// the plan asks.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LEGIBLE, cameraMoves, viewAt } from '../server/camera.mjs';
import {
  CANVAS,
  FIELDS,
  FINDER,
  LEAD_HOLD,
  LOOK,
  SAFE,
  TYPE,
  buildAss,
  buildTimeline,
  cameraInputs,
  cameraNotes,
  cameraPlan,
  cameraStays,
  evenWords,
  figureIn,
  guessedWords,
  heldViews,
  layoutOf,
  leadFrames,
  lettersOf,
  litBottom,
  markAfter,
  markBox,
  normalizePlan,
  onBand,
  placeBand,
  playback,
  previewTimeline,
  readableWindow,
  shotCamera,
  shotEvents,
  shotSeconds,
  shotSpeed,
  snappedMark,
  speedText,
  versionKey,
  videoShots,
  withEvents,
} from '../server/creative.mjs';

const SOURCE = { width: 1920, height: 1080 };
// A screen recording whose letters stand 30 px tall, as the footage index reads them.
const DEMO = { name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true, screen: { version: 2, letters: 30, per_second: [] } };
const footage = [DEMO, { name: 'logo.png', kind: 'image', seconds: 0, width: 512, height: 512, ready: true }];

const raw = () => ({
  language: 'en',
  voice: { name: 'Liam' },
  presenter: { look: 'A woman in her thirties at a desk.' },
  hooks: [{ id: 'h1', say: 'Ask Claude which of your posts did best.', show: 'Which post did best?' }],
  beats: [
    {
      role: 'result',
      say: 'It answers with your real numbers.',
      show: '1,922 views, 41 saves',
      key: 'real numbers',
      visual: { kind: 'footage', file: 'demo.mp4', from: 27, to: 30, focus: { x: 0.088, y: 0.425, w: 0.36, h: 0.533 } },
    },
    { role: 'how', say: 'Add it to Claude with one address, and ask why your best post worked.', show: 'One address', visual: { kind: 'footage', file: 'demo.mp4', from: 6, to: 12, focus: { x: 0.2, y: 0.2, w: 0.4, h: 0.4 } } },
    { role: 'offer', say: 'Start free at acme.com.', visual: { kind: 'card', title: 'Acme', line: 'Start free', url: 'acme.com', logo: 'logo.png' } },
  ],
  caption: 'Try it.',
  landing_url: 'https://acme.com/',
  call_to_action: 'SIGN_UP',
});

const read = (value, files = footage) => {
  const result = normalizePlan(value, files);
  assert.deepEqual(result.problems, []);
  return result.plan;
};
const takes = (plan, seconds = 3) => Object.fromEntries([...plan.hooks, ...plan.beats].map((line) => [line.id, { seconds, words: evenWords(line.say, seconds) }]));
const near = (actual, expected, label = '', within = 1e-6) => {
  for (const side of Object.keys(expected)) assert.ok(Math.abs(actual[side] - expected[side]) < within, `${label} ${side}: ${actual[side]} against ${expected[side]}`);
};

// ------------------------------------------------------------------ the plan

test('a recording shot keeps the views and the mark its plan gives, inside the frame; a plan without them reads as it was', () => {
  const value = raw();
  const before = read(value);
  assert.deepEqual(Object.keys(before.beats[0].visual), ['kind', 'file', 'from', 'to', 'focus'], 'nothing is added to a plan that gives no cues');
  value.beats[0].visual.wide = { x: 0, y: 0, w: 1, h: 1 };
  value.beats[0].visual.then = { x: 0.1, y: 0.6, w: 0.3, h: 0.2, on: 'numbers' };
  value.beats[0].visual.mark = { x: 0.343, y: 0.48, w: 0.087, h: 0.033, on: 'real numbers' };
  const plan = read(value);
  const visual = plan.beats[0].visual;
  assert.deepEqual(visual.wide, { x: 0, y: 0, w: 1, h: 1 });
  assert.deepEqual(visual.then, { x: 0.1, y: 0.6, w: 0.3, h: 0.2, on: 'numbers' });
  assert.deepEqual(visual.mark, { x: 0.343, y: 0.48, w: 0.087, h: 0.033, on: 'real numbers' });
  // Out of the frame, too small, or with no size: brought inside, made large enough, or left out.
  value.beats[0].visual.then = { x: 0.95, y: -1, w: 0.05, h: 0.4 };
  value.beats[0].visual.mark = { x: 2, y: 0.5, w: 0.0001, h: 0.01 };
  value.beats[0].visual.wide = { x: 0.2 };
  const fixed = read(value).beats[0].visual;
  assert.deepEqual(fixed.then, { x: 0.85, y: 0, w: 0.15, h: 0.4 });
  assert.deepEqual(fixed.mark, { x: 0.998, y: 0.5, w: 0.002, h: 0.01 });
  assert.equal(fixed.wide, undefined);
  // A mark is part of what a version shows: adding one makes the versions again; a plan without it keeps its key.
  assert.notEqual(versionKey(plan, 'h1'), versionKey(before, 'h1'));
  assert.equal(versionKey(read(raw()), 'h1'), versionKey(before, 'h1'));
});

test('an opening said over a shot, or starting on it, takes its views and mark but not the words they wait for', () => {
  const value = raw();
  value.beats[0].visual.then = { x: 0.1, y: 0.6, w: 0.3, h: 0.2, on: 'numbers' };
  value.beats[0].visual.mark = { x: 0.343, y: 0.48, w: 0.087, h: 0.033, on: 'real numbers' };
  const over = read({ ...value, hooks: [{ id: 'h1', say: 'Claude reads your posts.', show: 'Your posts', over: 'b1' }] }).hooks[0].visual;
  assert.deepEqual(over.then, { x: 0.1, y: 0.6, w: 0.3, h: 0.2 });
  assert.deepEqual(over.mark, { x: 0.343, y: 0.48, w: 0.087, h: 0.033 });
  const lead = read({ ...value, hooks: [{ id: 'h1', say: 'Ask Claude which post did best.', show: 'Which post did best?', lead: 'b1' }] }).hooks[0];
  assert.deepEqual(lead.lead_visual.mark, { x: 0.343, y: 0.48, w: 0.087, h: 0.033 });
  // A glimpse of two seconds has no time to move on to a second view: it keeps the first.
  assert.equal(lead.lead_visual.then, undefined);
  // The opening on the result shows the last two seconds of the shot, at their own speed.
  assert.deepEqual([lead.lead_visual.from, lead.lead_visual.to], [28, 30]);
  // The shot itself keeps its cues.
  assert.equal(read(value).beats[0].visual.mark.on, 'real numbers');
});

// ---------------------------------------------------------------- the camera

/** Where a box of the recording is on the canvas while the band from `framed` shows `view`. */
const canvasOf = (box, view, framed = LOOK.band.top) => onBand(box, view, { source: SOURCE, top: framed, framed });

test('a paragraph too large to read is read from where it starts, not from its middle', () => {
  // An answer that runs out at the right of the recording: 0.6 of its width.
  const visual = { ...read(raw()).beats[0].visual, focus: { x: 0.088, y: 0.425, w: 0.6, h: 0.533 } };
  for (const framed of [LOOK.band.top, LOOK.result.band]) {
    const window = readableWindow(framed);
    const planned = cameraPlan(visual, { letters: 30, source: SOURCE, window });
    const view = planned.focus;
    // At its own size the paragraph's letters would be under 30 px, so the view is the one that shows them at 42 px ...
    near({ px: (30 * window.h) / (view.h * 1080) }, { px: LEGIBLE.good }, `${framed}`);
    // ... in the window's shape, its top on the paragraph's top, and the paragraph's left edge at x 136, where our own
    // text starts, well clear of the band's dark edge (72 px).
    near({ shape: (view.w * 1920) / (view.h * 1080) }, { shape: window.w / window.h }, `${framed}`);
    // Its top on the paragraph's, or, when the view is taller than the paragraph (the window runs to 1480), about it.
    if (view.h <= visual.focus.h) assert.equal(view.y, visual.focus.y);
    else assert.ok(view.y <= visual.focus.y && view.y + view.h >= visual.focus.y + visual.focus.h);
    near({ x: canvasOf({ x: visual.focus.x, y: visual.focus.y, w: 0.01, h: 0.01 }, view, framed).x }, { x: LOOK.text.left }, `${framed}`, 1e-3);
    // The shot still opens wide on the whole paragraph, as wide as the window's shape lets it, and holding the view
    // it closes in on.
    // (The window down to 1480 is about square: across, a wide view holds at most the recording's height in its shape.)
    assert.ok(planned.wide.w >= Math.min(visual.focus.w, ((window.w / window.h) * 1080) / 1920) - 1e-6);
    assert.ok(planned.wide.x <= view.x && planned.wide.y <= view.y && planned.wide.x + planned.wide.w >= view.x + view.w && planned.wide.y + planned.wide.h >= view.y + view.h);
  }
  // A paragraph narrower than the view that reads stays in its middle across.
  const narrow = cameraPlan({ ...visual, focus: { x: 0.088, y: 0.425, w: 0.3, h: 0.533 } }, { letters: 30, source: SOURCE, window: readableWindow(640) }).focus;
  near({ middle: narrow.x + narrow.w / 2 }, { middle: 0.088 + 0.15 });
  // A focus drawn with blank rows above its text is read from its first line, with half a letter above it, so the view
  // does not open on nothing: the line from 560 px down (the focus starts at 459).
  // (A paragraph taller than the view, from 216 px down: the window down to 1480 shows 583 px of it at 42 px.)
  const tall = { ...visual, focus: { x: 0.088, y: 0.2, w: 0.6, h: 0.758 } };
  const lines = [{ x: 180, y: 300, w: 900, h: 30 }, { x: 180, y: 350, w: 700, h: 30 }];
  const first = cameraPlan(tall, { letters: 30, source: SOURCE, window: readableWindow(640), lines }).focus;
  near({ y: first.y * 1080 }, { y: 300 - 15 }, 'first line');
  // Never above the focus, nor so low that the view leaves its bottom out.
  const deep = cameraPlan(tall, { letters: 30, source: SOURCE, window: readableWindow(640), lines: [{ x: 180, y: 1000, w: 900, h: 30 }] }).focus;
  near({ bottom: deep.y + deep.h }, { bottom: visual.focus.y + visual.focus.h });
  // A focus that reads as it is, or a recording whose letters are not known, is left to the camera.
  const readable = { ...visual, focus: { x: 0.3, y: 0.4, w: 0.15, h: 0.15 } };
  assert.equal(cameraPlan(readable, { letters: 30, source: SOURCE, window: readableWindow(640) }), readable);
  assert.equal(cameraPlan(visual, { letters: null, source: SOURCE, window: readableWindow(640) }), visual);
});

test('a highlighter lands clear of the app’s buttons, with the text still readable', () => {
  // "1,922 views" in the recording: 659, 518, 167 x 36 px, inside the answer the shot is about.
  const mark = { x: 659 / 1920, y: 518 / 1080, w: 167 / 1920, h: 36 / 1080 };
  const visual = { ...read(raw()).beats[0].visual, mark };
  for (const [framed, right] of [
    [LOOK.band.top, LOOK.text.right],
    // On the opening on the result the band starts at 910, so the mark is below 840: left of the buttons' column.
    [LOOK.result.band, LOOK.text.column],
  ]) {
    const camera = shotCamera(visual, { file: DEMO, seconds: 3, framed });
    // The only note says the answer was framed tighter (SPEC 2.2): nothing about the mark.
    assert.ok(camera.notes.every((note) => /^This shot was framed tighter so its text can be read: \d+ px before, \d+ px now\.$/.test(note)), JSON.stringify(camera.notes));
    assert.ok(camera.mark, 'the camera shows the mark');
    for (const view of heldViews(camera.keys, 3).slice(0, 2)) {
      const box = canvasOf(mark, view, framed);
      assert.ok(box.x >= LOOK.text.left && box.x + box.w <= right, `${framed}: the mark from ${Math.round(box.x)} to ${Math.round(box.x + box.w)}`);
      // Framed less tight to fit, never so far that the text is under the least that reads.
      assert.ok((30 * 1080) / (view.w * 1920) >= LEGIBLE.min - 1e-6, `${framed}: ${(30 * 1080) / (view.w * 1920)} px`);
    }
  }
});

test('a shot’s path: where it opens, what it settles on, and the views the band’s top must fall between', () => {
  const visual = { ...read(raw()).beats[1].visual, then: { x: 0.1, y: 0.6, w: 0.4, h: 0.3, on: 'why' } };
  const words = evenWords('Add it to Claude with one address, and ask why your best post worked.', 6);
  const camera = shotCamera(visual, { file: DEMO, seconds: 6, words, shot: 'Shot 2' });
  const { wide, stays } = cameraStays(camera.keys, 6);
  // Wide first and held, then the close view, then the second one as "why" is said.
  assert.equal(wide.from, 0);
  assert.ok(wide.to > 0 && wide.view.w > stays[0].view.w);
  assert.equal(stays.length, 2);
  const why = words.find((word) => word.text === 'why').start;
  assert.ok(stays[1].from >= why - 1e-9, 'the second view arrives once its word is said');
  assert.equal(stays[1].to, 6);
  // Each move takes LOOK.move (0.8 s, LOOK 4: faster reads as a snap zoom on text).
  near({ move: stays[0].from - wide.to }, { move: LOOK.move }, 'in', 1e-3);
  near({ move: stays[1].from - stays[0].to }, { move: LOOK.move }, 'across', 1e-3);
  // Each stay creeps (the drift): it arrives on one view and leaves from a slightly closer one.
  for (const stay of stays) assert.ok(stay.end.w < stay.view.w);
  // The band's top falls between lines in the views held, the close ones first and the wide one last.
  assert.deepEqual(heldViews(camera.keys, 6), [stays[0].view, stays[0].end, stays[1].view, stays[1].end, wide.view]);
  // The camera moves are the cut to the close view and the glide to the second; the creep of a hold is not one.
  assert.equal(cameraMoves(camera.keys).length, 2);
  // A shot too short to open wide opens on its close view.
  const short = shotCamera(visual, { file: DEMO, seconds: 1.2, words: evenWords('Add it.', 1.2) });
  assert.equal(cameraStays(short.keys, 1.2).wide, null);
});

test('the size of the text the camera works with is the reading of the shot’s own seconds', () => {
  const file = { ...DEMO, screen: { version: 2, letters: 30, per_second: [{ at: 0, letters: 20 }, { at: 5, letters: 34 }, { at: 6, letters: 36 }, { at: 7, letters: 0 }, { at: 9, letters: 40 }] } };
  // The median of the seconds the range covers that have text: 34, 36 and 40.
  assert.equal(lettersOf(file, { from: 5.5, to: 10 }), 36);
  assert.equal(lettersOf(file, { from: 5, to: 6.5 }), 35);
  // A range with no reading of its own: the whole file's. No reading at all: unknown.
  assert.equal(lettersOf(file, { from: 20, to: 25 }), 30);
  assert.equal(lettersOf({ ...DEMO, screen: null }), null);
  assert.equal(lettersOf({ ...DEMO, screen: { letters: null, per_second: [] } }), null);
});

// ---------------------------------------------------------------- the mark

test('the highlighter’s box has room round the figure, and stops short of the ink beside it', () => {
  // "1,922 views": 658.56 to 825.6 across, 518.4 to 554.04 down, letters 35.64 px tall.
  const ink = { x: 0.343, y: 0.48, w: 0.087, h: 0.033 };
  // Round it: 0.24 of the letters' height on each side (9 px), 0.18 above and below (6 px).
  assert.deepEqual(markBox(ink, SOURCE), { x: 649, y: 512, w: 186, h: 49 });
  // A word 5 px to its left and a comma 3 px to its right: the box stops 2 px short of each.
  assert.deepEqual(markBox(ink, SOURCE, { left: 5, right: 3 }), { x: 655, y: 512, w: 172, h: 49 });
  // Nothing beside it (null): the usual room. And always inside the recording.
  assert.deepEqual(markBox(ink, SOURCE, { left: null, right: null }), markBox(ink, SOURCE));
  const corner = markBox({ x: 0, y: 0, w: 0.05, h: 0.03 }, SOURCE);
  assert.equal(corner.x, 0);
  assert.equal(corner.y, 0);
});

test('a result’s figure is the number in its title', () => {
  assert.equal(figureIn('1,922 views, 41 saves').word, '1,922');
  assert.equal(figureIn('Saved 3h a week.').word, '3h');
  assert.equal(figureIn('Plain English'), null);
  assert.equal(figureIn(null), null);
});

/** The moments the key-word boxes of a shot come in (whole, notes I9 6), from the subtitle script. */
const swipes = (ass, shot) =>
  ass
    .split('\n')
    .filter((line) => line.startsWith('Dialogue: 5,') && /,Shape,/.test(line))
    .map((line) => {
      const start = line.split(',')[1].split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
      const hidden = /\\alpha&HFF&\\t\((\d+),/.exec(line);
      return start + (hidden ? Number(hidden[1]) / 1000 : 0);
    })
    .filter((at) => at >= shot.start - 0.05 && at < shot.end);

test('the key word the highlighter marks lands with it, on the same frame, and is written plain until then', () => {
  const field = FIELDS.yellow;
  const turns = new RegExp(`\\\\t\\(\\d+,\\d+,\\\\1c&H${field.slice(5, 7)}${field.slice(3, 5)}${field.slice(1, 3)}&\\)`);
  for (const key of ['numbers', 'real numbers']) {
    const plan = read({ ...raw(), beats: raw().beats.map((beat, index) => (index ? beat : { ...beat, key })) });
    const timeline = buildTimeline(plan, 'h1', takes(plan));
    const shot = timeline.segments.find((segment) => segment.id === 'b1');
    // The camera's highlighter on "numbers" lands 3 s into the shot, after the word is said.
    const at = 3;
    assert.ok(shot.words.find((word) => word.text === 'numbers.').start < shot.start + at);
    shot.frame = { band: 640, recording: { framed: 640, camera: { keys: [{ at: 0, view: { x: 0, y: 0, w: 1, h: 1 } }], mark: { at, on: 'numbers' } } } };
    const landed = [];
    const ass = buildAss(timeline, { landed });
    // The box of "numbers" swipes in LOOK.key.early before the highlighter lands, as the highlighter's own swipe does.
    const moments = swipes(ass, shot);
    // (Each line of the script starts on a frame, so a moment in it is good to a frame.)
    assert.ok(moments.some((moment) => Math.abs(moment - (shot.start + at - LOOK.key.early)) < 1 / CANVAS.fps), `${key}: ${moments}`);
    // "real", said before it and not marked, lands as it is said.
    if (key === 'real numbers') assert.ok(moments.some((moment) => moment < shot.start + at - 0.3), `${key}: ${moments}`);
    // The sounds hear a box land where its phrase starts: with the highlighter when the phrase is the marked word.
    const box = landed.find((item) => item.id === 'b1');
    if (key === 'numbers') near(box, { at: shot.start + at - LOOK.key.early }, key, 1e-6);
    // Until it lands, "numbers" is written in the caption's colour; then it turns the field's colour with its box.
    const line = ass.split('\n').find((item) => /,Caption,/.test(item) && item.endsWith('}numbers.'));
    assert.match(line, /\\1c&H111111&\\/);
    assert.match(line, turns);
    // With no highlighter, the box lands as its word is said, before.
    delete shot.frame.recording.camera.mark;
    assert.ok(Math.min(...swipes(buildAss(timeline), shot)) < shot.start + at - 0.3);
  }
});

// ---------------------------------------------------------------- the speed

/** The speed pill drawn from `start` to `end` in a subtitle script, as a box on the canvas: the shape there right of the label's. */
const pillOf = (lines, start, end) => {
  const boxes = lines
    .filter((item) => item.startsWith('Dialogue: 7,') && item.includes(`${start},${end}`) && /\\p1\}/.test(item))
    .map((line) => {
      const [, x, y] = /\\pos\(([\d.]+),([\d.]+)\)/.exec(line).map(Number);
      const path = line.slice(line.indexOf('\\p1}') + 4).split(' ').filter((part) => /^[\d.]+$/.test(part)).map(Number);
      return { x, y, w: Math.max(...path.filter((_, index) => index % 2 === 0)), h: Math.max(...path.filter((_, index) => index % 2 === 1)) };
    });
  return boxes.reduce((one, other) => (other.x > one.x ? other : one));
};

test('a recording played faster than 1.15 times says so at the band’s top right, while it plays', () => {
  const value = raw();
  // 6 s of recording under a shot of about 3 s: twice as fast.
  value.beats[1].visual = { ...value.beats[1].visual, from: 6, to: 12 };
  const plan = read(value);
  const timeline = buildTimeline(plan, 'h1', takes(plan));
  const shot = timeline.segments.find((segment) => segment.id === 'b2');
  shot.frame = { band: 620 };
  const ass = buildAss(timeline).split('\n');
  const said = ass.filter((line) => /,Speed,/.test(line));
  assert.equal(said.length, 1);
  // About 6 s in 3.3 s: 1.8 times faster, said to a tenth.
  const speed = playback(shot.visual, shot.seconds).speed;
  assert.ok(speed > 1.75 && speed < 1.85, String(speed));
  assert.ok(said[0].endsWith(`}${speedText(speed)}`), said[0]);
  // From the shot's first frame to its last.
  const time = (text) => text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  const [, start, end] = said[0].split(',');
  near({ start: time(start), end: time(end) }, { start: shot.start, end: shot.end }, 'the pill', 0.03);
  // Its pill ends at x 944 and stands on the band's top edge, over the words band: never over the recording's text.
  const pill = pillOf(ass, start, end);
  near({ right: pill.x + pill.w, bottom: pill.y + pill.h }, { right: LOOK.text.right, bottom: 620 }, 'the pill', 0.5);
  assert.ok(pill.x >= SAFE.left);
  // Left of the person's window when that sits on the right of the words band.
  shot.face = 'corner';
  shot.frame = { band: 660, corner: { side: 'right', x: LOOK.corner.right.x, y: 322 } };
  const beside = buildAss(timeline).split('\n');
  const [, from, to] = beside.find((line) => /,Speed,/.test(line)).split(',');
  near({ right: pillOf(beside, from, to).x + pillOf(beside, from, to).w }, { right: LOOK.corner.right.x - 16 }, 'beside the window', 0.5);
  // The band stays low enough for the pill to clear a caption of two lines: 410 + 96 + its last line's descent.
  const words = layoutOf({ kind: 'footage', face: null, frame: {} });
  const { em, pitch } = LOOK.type.caption;
  const clear = words.caption + pitch + (TYPE.descent - TYPE.capTop) * em;
  const placed = placeBand(words, { camera: { held: [], source: SOURCE, framed: 640 }, pill: true });
  assert.ok(placed.band - pill.h >= clear, `${placed.band}`);
  assert.ok(placeBand(words, { camera: { held: [], source: SOURCE, framed: 640 } }).band <= placed.band);
  // At its own speed, or nearly (up to 1.15 times), nothing is said.
  value.beats[1].visual = { ...value.beats[1].visual, from: 9, to: 12.4 };
  const slow = read(value);
  assert.ok(!buildAss(buildTimeline(slow, 'h1', takes(slow))).includes(',Speed,'));
});

// ---------------------------------------------------------------- the sounds

test('a shot asks for a whoosh before each move, a tick as each mark lands and a pop as the result’s figure appears', () => {
  const wide = { x: 0, y: 0, w: 1, h: 1 };
  const close = { x: 0.1, y: 0.4, w: 0.5, h: 0.3 };
  const keys = [
    { at: 0, view: wide },
    { at: 0.8, view: wide, move: 'glide' },
    { at: 1.3, view: close, move: 'glide' },
    { at: 3, view: { x: 0.11, y: 0.405, w: 0.485, h: 0.291 }, move: 'glide', drift: true },
  ];
  const segment = { id: 'b1', start: 10, frame: { recording: { camera: { keys, mark: { at: 1.8 } } } } };
  // The glide in starts at 0.8 s: its whoosh 0.2 s before, at 10.6. The creep of the hold makes no sound. The
  // highlighter lands at 11.8: its tick at 11.76, with its swipe. The key-word box that lands on the same frame is the
  // same tick; one that lands later is its own.
  assert.deepEqual(shotEvents(segment, { boxes: [11.76, 12.5] }), [
    { at: 10.6, kind: 'whoosh' },
    { at: 11.76, kind: 'tick' },
    { at: 12.5, kind: 'tick' },
  ]);
  // The opening on the result: the camera of its first seconds, and a pop as its figure appears, on the video's clock.
  const opening = { id: 'h1', start: 0, lead: { show: '1,922 views, 41 saves' }, frame: { lead: { camera: { keys: [{ at: 0, view: close }], mark: { at: 1.05 } } } } };
  assert.deepEqual(shotEvents(opening), [
    { at: 0, kind: 'pop' },
    { at: 1.05, kind: 'tick' },
  ]);
  // A title with no figure has no pop; a shot with no camera and no boxes, no sound.
  assert.deepEqual(shotEvents({ ...opening, lead: { show: 'Your best post' }, frame: {} }), []);
  // withEvents gives every shot its own, with the boxes buildAss landed in it.
  const timeline = { fps: CANVAS.fps, segments: [segment, { id: 'b2', start: 14, frame: {} }] };
  withEvents(timeline, [{ id: 'b2', at: 14.5 }, { id: 'b1', at: 11.76 }]);
  assert.equal(timeline.segments[0].events.length, 2);
  assert.deepEqual(timeline.segments[1].events, [{ at: 14.5, kind: 'tick' }]);
});

test('a made cut tells the sound stage when each shot’s sounds are, on the video’s clock', () => {
  const plan = read(raw());
  const timeline = buildTimeline(plan, 'h1', takes(plan));
  const shot = timeline.segments.find((segment) => segment.id === 'b1');
  const camera = shotCamera(shot.visual, { file: DEMO, seconds: shot.seconds, words: shot.words.map((word) => ({ ...word, start: word.start - shot.start, end: word.end - shot.start })) });
  shot.frame = { band: 640, recording: { framed: 640, camera } };
  const landed = [];
  buildAss(timeline, { landed });
  withEvents(timeline, landed);
  for (const segment of timeline.segments) {
    for (const event of segment.events) assert.ok(event.at >= segment.start - 0.2 - 1e-9 && event.at <= segment.end, `${segment.id}: ${event.kind} at ${event.at}`);
  }
  const moves = cameraMoves(camera.keys);
  assert.ok(moves.length >= 1);
  assert.deepEqual(
    shot.events.filter((event) => event.kind === 'whoosh').map((event) => event.at),
    moves.map((move) => Math.round((shot.start + move.from - 0.2) * 1000) / 1000)
  );
  // The key phrase "real numbers" lands with a tick.
  assert.ok(shot.events.some((event) => event.kind === 'tick'));
});

// ---------------------------------------------------------------- the notes

test('what the camera cannot do reaches the owner and the planner, plainly and naming the shot', () => {
  // Letters of 3 px: unreadable even framed as tight as the camera goes.
  const tiny = { ...DEMO, screen: { version: 2, letters: 3, per_second: [] } };
  const value = raw();
  value.beats[1].visual.then = { x: 0.1, y: 0.6, w: 0.4, h: 0.3, on: 'pricing' };
  const plan = read(value, [tiny, footage[1]]);
  const notes = cameraNotes(plan, [tiny, footage[1]]);
  assert.deepEqual(notes.find((note) => note.shot === 'b1'), { shot: 'b1', text: 'Shot 1: the text in your recording is too small to read even up close. Record that part again with larger text, or zoom the app in.' });
  assert.ok(notes.some((note) => note.shot === 'b2' && note.text.startsWith('Shot 2: “pricing” is not in its line')), JSON.stringify(notes));
  // Said once per sentence.
  assert.equal(new Set(notes.map((note) => note.text)).size, notes.length);
  // Cues that are said: only what the camera did on its own to make the text readable (SPEC 2.2), with the sizes.
  // An answer too wide to read whole in the window down to 1480: 960 px of recording across 808 px of canvas.
  const fine = raw();
  fine.beats[0].visual.focus = { ...fine.beats[0].visual.focus, w: 0.5 };
  fine.beats[1].visual.then = { x: 0.1, y: 0.6, w: 0.4, h: 0.3, on: 'why' };
  assert.deepEqual(cameraNotes(read(fine), footage), [{ shot: 'b1', text: 'Shot 1 was framed tighter so its text can be read: 25 px before, 42 px now.' }]);
  // The openings name themselves; the one that starts on the result is named by its shot.
  const opened = read({ ...raw(), hooks: [{ id: 'h1', say: 'Ask Claude which post did best.', show: 'Which post?', lead: 'b1' }] }, [tiny, footage[1]]);
  assert.ok(cameraNotes(opened, [tiny, footage[1]]).some((note) => note.text.startsWith('Shot 1, where the openings start: ')));
  // A result shot with a second view does not make every opening on it warn that its glimpse has no time for it.
  const both = raw();
  both.beats[0].visual.then = { x: 0.1, y: 0.6, w: 0.3, h: 0.2 };
  const glimpsed = read({ ...both, hooks: [{ id: 'h1', say: 'Ask Claude which post did best.', show: 'Which post?', lead: 'b1' }] });
  assert.ok(cameraNotes(glimpsed, footage).every((note) => !/where the openings start.*second view/.test(note.text)), JSON.stringify(cameraNotes(glimpsed, footage)));
});

test('a line is timed by a guess before its take exists, from the shot’s first frames', () => {
  const words = guessedWords('It answers with your real numbers.');
  assert.equal(words.length, 6);
  assert.ok(words[0].start > 0 && words[0].start < 0.2);
  // Evenly, in order, within the guess of the shot's length.
  for (const [index, word] of words.entries()) if (index) assert.ok(word.start > words[index - 1].start);
  assert.ok(words.at(-1).end <= shotSeconds('It answers with your real numbers.', 'footage') + 1e-9);
});

// ---------------------------------------------------------------- the cut

test('a cut lists where each recording is read on the canvas, for the checks', () => {
  const plan = read(raw());
  const timeline = buildTimeline(plan, 'h1', takes(plan));
  timeline.segments.find((segment) => segment.id === 'b1').frame = { band: 600, recording: { framed: 640 } };
  const shots = videoShots(timeline);
  assert.deepEqual(shots.map((shot) => shot.id), timeline.segments.map((segment) => segment.id));
  // The readable window the camera framed for: inside the band, whatever its top did, and never over the words.
  assert.deepEqual(shots.find((shot) => shot.id === 'b1').window, { x: 0, y: 664, w: 1080, h: 816 });
  for (const shot of shots.filter((item) => item.id !== 'b1')) assert.equal(shot.window, undefined);
  for (const shot of shots) assert.ok(Number.isFinite(shot.start) && shot.seconds > 0 && shot.kind);
});

test('views are on the shot’s own clock: words timed on the video’s are told', () => {
  const visual = { ...read(raw()).beats[1].visual, then: { x: 0.1, y: 0.6, w: 0.4, h: 0.3, on: 'why' } };
  const words = evenWords('Add it to Claude with one address, and ask why your best post worked.', 5).map((word) => ({ ...word, start: word.start + 30, end: word.end + 30 }));
  const camera = shotCamera(visual, { file: DEMO, seconds: 5, words, shot: 'Shot 2' });
  assert.ok(camera.notes.some((note) => /^Shot 2: its words are timed up to/.test(note)));
  // On the shot's clock the view at its end is the second one.
  const right = shotCamera(visual, { file: DEMO, seconds: 5, words: evenWords('Add it to Claude with one address, and ask why your best post worked.', 5), shot: 'Shot 2' });
  const end = viewAt(right.keys, 5);
  assert.ok(Math.abs(end.y + end.h / 2 - 0.75) < 0.1, JSON.stringify(end));
});

// ---------------------------------------------------------------- the review's findings

/** Whether a box on the canvas is inside LOOK 4's limits: x 136 to 944, and left of 764 below y 840. */
const inLimits = (box) => box.x >= LOOK.text.left - 1 && box.x + box.w <= (box.y + box.h > SAFE.column.top ? LOOK.text.column : LOOK.text.right) + 1;

/** The views a mark is seen in from where it lands: the stay it lands in, as it lands and as it leaves. */
const markViews = (camera) => {
  const { stays } = cameraStays(camera.keys, camera.seconds);
  const stay = stays.find((one) => camera.mark.at >= one.from - 1e-6 && camera.mark.at <= one.to + 1e-6);
  assert.ok(stay, `the mark lands at ${camera.mark.at}, in no view the camera holds`);
  return [viewAt(camera.keys, camera.mark.at), stay.end];
};

test('an opening that starts on the result plays its recording at its own speed, however short the opening', () => {
  const plan = read({ ...raw(), hooks: [{ ...raw().hooks[0], lead: 'b1' }] });
  for (const seconds of [3.21, 6]) {
    const timeline = buildTimeline(plan, 'h1', { ...takes(plan), h1: { seconds, words: evenWords(plan.hooks[0].say, seconds) } });
    const opening = timeline.segments.find((segment) => segment.id === 'h1');
    const frames = Math.round(opening.seconds * CANVAS.fps);
    assert.equal(opening.lead.frames, leadFrames(frames));
    assert.ok(opening.lead.frames <= frames / 2 && opening.lead.frames <= 2 * CANVAS.fps);
    // The end of b1's range, where the result is, as long as the glimpse: played at 1x, with no second view.
    assert.equal(opening.lead.visual.to, 30);
    assert.ok(Math.abs(playback(opening.lead.visual, opening.lead.frames / CANVAS.fps).speed - 1) < 1e-9);
    assert.equal(opening.lead.visual.then, undefined);
  }
  // An opening said over a recording, with a take shorter than its line was guessed at: its own speed too.
  const over = read({ ...raw(), hooks: [{ ...raw().hooks[0], over: 'b2' }] });
  const timeline = buildTimeline(over, 'h1', { ...takes(over), h1: { seconds: 1.4, words: evenWords(over.hooks[0].say, 1.4) } });
  const opening = timeline.segments.find((segment) => segment.id === 'h1');
  assert.equal(opening.visual.kind, 'footage');
  assert.equal(shotSpeed(opening), null);
});

test('the glimpse an opening starts on goes wide to tight, and its highlighter waits for the band', () => {
  const plan = read({ ...raw(), hooks: [{ ...raw().hooks[0], lead: 'b1' }] });
  const visual = { ...plan.hooks[0].lead_visual, mark: { x: 659 / 1920, y: 518 / 1080, w: 167 / 1920, h: 36 / 1080 } };
  const seconds = 1.83;
  const camera = shotCamera(visual, { file: DEMO, seconds, framed: LOOK.result.band, hold: LEAD_HOLD, shot: 'The start of the opening' });
  const { wide, stays } = cameraStays(camera.keys, seconds);
  assert.ok(wide && stays.length, JSON.stringify(camera.keys));
  assert.equal(camera.opens, 'wide');
  assert.ok(stays[0].view.w < wide.view.w);
  // The band rises until 0.95 s: a mark due before it lands as it is up, or not at all when too little is left.
  const after = LOOK.result.rise[1] + 0.1;
  assert.deepEqual(markAfter({ rect: visual.mark, at: 0.5 }, after, seconds), { rect: visual.mark, at: after });
  assert.equal(markAfter({ rect: visual.mark, at: 0.5 }, after, 1.5), null);
  assert.deepEqual(markAfter({ rect: visual.mark, at: 1.2 }, after, seconds), { rect: visual.mark, at: 1.2 });
  assert.equal(markAfter(null, after, seconds), null);
});

test('a mark outside the view the plan frames, or in a column at the right, lands inside the limits', () => {
  const words = evenWords('It answers with your real numbers.', 3);
  // "41 saves", right of the answer the focus frames (it ends at x 0.448).
  const outside = { ...read(raw()).beats[0].visual, mark: { x: 0.531, y: 0.474, w: 0.07, h: 0.04, on: 'numbers' } };
  // A figure in a column at the right: the camera cannot take it left of the buttons, so it lifts it above them.
  const column = { ...read(raw()).beats[0].visual, focus: { x: 0.6, y: 0.55, w: 0.39, h: 0.3 }, mark: { x: 0.86, y: 0.62, w: 0.12, h: 0.04, on: 'real' } };
  for (const [visual, tops] of [
    [outside, [LOOK.band.top, LOOK.result.band]],
    [column, [LOOK.band.top]],
  ]) {
    for (const framed of tops) {
      const camera = shotCamera(visual, { file: DEMO, seconds: 3, words, framed, shot: 'Shot 1' });
      assert.ok(camera.mark, `${framed}: ${JSON.stringify(camera.notes)}`);
      assert.ok(!camera.notes.some((note) => /too near the side/.test(note)), JSON.stringify(camera.notes));
      for (const view of markViews(camera)) {
        const box = canvasOf(camera.mark.rect, view, framed);
        assert.ok(inLimits(box), `${framed}: the mark at x ${Math.round(box.x)} to ${Math.round(box.x + box.w)}, y ${Math.round(box.y)} to ${Math.round(box.y + box.h)}`);
      }
    }
  }
  // Since notes I7 4 the window runs down to 1480 and the right limit is x 960 at every height, so even a mark in the
  // recording's bottom right corner, or the column's under a band all below y 840, lands inside the limits.
  for (const [visual, framed] of [
    [{ ...column, mark: { x: 0.85, y: 0.85, w: 0.14, h: 0.04 } }, LOOK.band.top],
    [column, LOOK.result.band],
  ]) {
    const camera = shotCamera(visual, { file: DEMO, seconds: 5, framed, shot: 'Shot 1' });
    assert.ok(camera.mark && !camera.notes.some((note) => /too near the side/.test(note)), JSON.stringify(camera.notes));
    for (const view of markViews(camera)) assert.ok(inLimits(canvasOf(camera.mark.rect, view, framed)));
  }
});

test('a mark landing before its word does not pull the word’s box ahead of it', () => {
  const plan = read({ ...raw(), beats: raw().beats.map((beat, index) => (index ? beat : { ...beat, key: 'numbers' })) });
  const timeline = buildTimeline(plan, 'h1', takes(plan));
  const shot = timeline.segments.find((segment) => segment.id === 'b1');
  shot.frame = { band: 640, recording: { framed: 640, camera: { keys: [{ at: 0, view: { x: 0, y: 0, w: 1, h: 1 } }] } } };
  const plain = swipes(buildAss(timeline), shot);
  shot.frame.recording.camera.mark = { at: 0.2, on: 'numbers' };
  assert.deepEqual(swipes(buildAss(timeline), shot), plain);
});

test('the start of a line of text is never left of x 136 as the camera lands, nor under the dark edge as it creeps', () => {
  const cases = [
    { file: { name: 'p.mp4', kind: 'video', seconds: 8, width: 1080, height: 1920, screen: { version: 2, letters: 52, per_second: [] } }, focus: { x: 0.04, y: 0.2, w: 0.9, h: 0.13 }, text: 60 / 1080 },
    { file: { name: 'd.mp4', kind: 'video', seconds: 8, width: 1920, height: 1080, screen: { version: 2, letters: 45, per_second: [] } }, focus: { x: 0.08, y: 0.3, w: 0.4, h: 0.3 }, text: 0.09 },
  ];
  for (const one of cases) {
    const visual = { kind: 'footage', file: one.file.name, from: 1, to: 5, focus: one.focus };
    const camera = shotCamera(visual, { file: one.file, seconds: 3.9, words: evenWords('Add Upload-Post to Claude with one URL.', 3.5) });
    const { stays } = cameraStays(camera.keys, 3.9);
    const start = (view) => onBand({ x: one.text, y: one.focus.y, w: 0.01, h: 0.01 }, view, { source: one.file }).x;
    assert.ok(start(stays[0].view) >= LOOK.text.left - 1, `${one.file.name}: ${start(stays[0].view)}`);
    assert.ok(start(stays[0].end) >= SAFE.left, `${one.file.name}: ${start(stays[0].end)}`);
  }
});

test('the person’s window stays under the lowest lit line of every view, the second one too', () => {
  const spot = { x: 0.1, y: 0.5, w: 0.3, h: 0.05 };
  const views = [
    { x: 0, y: 0.3, w: 0.5, h: 0.4 },
    { x: 0, y: 0.2, w: 0.5, h: 0.4 },
  ];
  const lowest = Math.max(...views.map((view) => Math.round(canvasOf(spot, view).y + canvasOf(spot, view).h)));
  assert.equal(litBottom([{ spot, views }], { source: SOURCE }), lowest);
  assert.equal(litBottom([], { source: SOURCE }), null);
});

test('a planned mark keeps the snap to its words, but not one grown to the field or panel round them', () => {
  const source = { width: 1920, height: 1080 };
  const asked = { x: 0.47, y: 0.42, w: 0.05, h: 0.03 };
  // Snapped to the words under it, a little wider: kept.
  const words = { x: 0.465, y: 0.418, w: 0.07, h: 0.028 };
  assert.deepEqual(snappedMark(asked, words, source), words);
  // Grown to a field 1074 px wide: the planner's box.
  assert.deepEqual(snappedMark(asked, { x: 0.2, y: 0.4, w: 1074 / 1920, h: 63 / 1080 }, source), asked);
  // Off the box, or no snap at all: the planner's box.
  assert.deepEqual(snappedMark(asked, { x: 0.8, y: 0.8, w: 0.05, h: 0.03 }, source), asked);
  assert.deepEqual(snappedMark(asked, null, source), asked);
});

test('the preview times a line by its take once it exists, as the cut does', () => {
  const plan = read(raw());
  const take = { seconds: 4.4, words: evenWords(plan.beats[0].say, 4.4) };
  const shot = (timeline) => timeline.segments.find((segment) => segment.id === 'b1');
  const cut = buildTimeline(plan, 'h1', { ...takes(plan), b1: take });
  assert.equal(shot(previewTimeline(plan, 'h1', { b1: take })).seconds, shot(cut).seconds);
  assert.notEqual(shot(previewTimeline(plan, 'h1')).seconds, shot(cut).seconds);
});

test('what the camera reads in the footage, and whether it can find a figure, is part of a version’s fingerprint', () => {
  const plan = read(raw());
  const seen = cameraInputs(plan, 'h1', { footage, ocr: false });
  // The result's title has a figure and its plan marks none: the rules that find it and whether this ffmpeg reads text.
  assert.deepEqual(seen, { read: [{ file: 'demo.mp4', letters: lettersOf(DEMO, plan.beats[0].visual), light: false }, { file: 'demo.mp4', letters: lettersOf(DEMO, plan.beats[1].visual), light: false }], finder: FINDER, ocr: false });
  const key = versionKey(plan, 'h1', seen);
  assert.notEqual(versionKey(plan, 'h1', cameraInputs(plan, 'h1', { footage, ocr: true })), key);
  const larger = [{ ...DEMO, screen: { ...DEMO.screen, letters: 40 } }, footage[1]];
  assert.notEqual(versionKey(plan, 'h1', cameraInputs(plan, 'h1', { footage: larger })), key);
  const light = [{ ...DEMO, screen: { ...DEMO.screen, light: true } }, footage[1]];
  assert.notEqual(versionKey(plan, 'h1', cameraInputs(plan, 'h1', { footage: light })), key);
  // With nothing read, nothing to find and no mark, the plan's fingerprint alone, as before.
  const unread = [{ ...DEMO, screen: null }, footage[1]];
  const plain = read({ ...raw(), beats: raw().beats.map((beat) => ({ ...beat, show: beat.role === 'result' ? 'Your best post' : beat.show })) }, unread);
  assert.equal(cameraInputs(plain, 'h1', { footage: unread }), null);
  assert.equal(versionKey(plain, 'h1', null), versionKey(plain, 'h1'));
});
