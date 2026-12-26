import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CAMERA, LEGIBLE, cameraMoves, cameraPath, perspectiveFilter, shapeView, tightenView, viewAt, wideView } from '../server/camera.mjs';

// A 1920x1080 recording in a 960x640 window: a view with the window's shape is 0.84375 times as wide as it is tall,
// in fractions (1.5 * 1080 / 1920). Every expected number below was worked out by hand from that.
const SRC = { width: 1920, height: 1080 };
const WIN = { width: 960, height: 640 };
const WHOLE = { x: 0.078125, y: 0, w: 0.84375, h: 1 }; // 1620x1080 px from x 150: the widest view of that shape
const FOCUS = { x: 0.5, y: 0.5, w: 0.2109375, h: 0.25 }; // exactly the window's shape: shaping leaves it alone
const THEN = { x: 0.1, y: 0.1, w: 0.2109375, h: 0.25 };

const near = (actual, expected, message, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message ?? ''} ${actual} is not ${expected}`);
const sameView = (actual, expected, message, tolerance = 1e-6) => {
  for (const side of ['x', 'y', 'w', 'h']) near(actual[side], expected[side], `${message ?? ''} ${side}:`, tolerance);
};
const inFrame = (view, message) => {
  assert.ok(view.w > 0 && view.h > 0, `${message}: no size ${JSON.stringify(view)}`);
  assert.ok(view.x >= 0 && view.y >= 0 && view.x + view.w <= 1 + 1e-9 && view.y + view.h <= 1 + 1e-9, `${message}: leaves the frame ${JSON.stringify(view)}`);
};
/** All of `box` is in the view. */
const shows = (view, box) => view.x <= box.x + 1e-9 && view.y <= box.y + 1e-9 && view.x + view.w >= box.x + box.w - 1e-9 && view.y + view.h >= box.y + box.h - 1e-9;
/** A line as the voice says it: [text, start, end], in seconds from the start of the shot. */
const line = (...words) => words.map(([text, start, end]) => ({ text, start, end }));
const times = (path) => path.keys.map((key) => key.at);

/** The value of one of the filter's expressions at an output frame, read the way ffmpeg reads it. */
function ffmpegValue(expression, on) {
  const js = expression.replace(/\bif\(/g, 'pick(');
  return new Function('on', 'pick', 'lt', 'gte', 'clip', 'pow', `return ${js};`)(
    on,
    (test, yes, no) => (test ? yes : no),
    (a, b) => (a < b ? 1 : 0),
    (a, b) => (a >= b ? 1 : 0),
    (value, low, high) => Math.min(high, Math.max(low, value)),
    Math.pow
  );
}
const corners = (filter) => Object.fromEntries([...filter.matchAll(/\b([xy][0-3])='([^']*)'/g)].map((match) => [match[1], match[2]]));

test('a view takes the shape of the window about its centre and stays in the frame', () => {
  // The whole recording keeps its full height and loses 150 px on each side.
  sameView(shapeView({ x: 0, y: 0, w: 1, h: 1 }, 1.5, SRC), WHOLE);
  sameView(shapeView(null, 1.5, SRC), WHOLE, 'no view is the whole recording');
  // A wide strip of text grows in height: 0.766 / 0.84375 = 0.907852, about its centre (0.5135).
  sameView(shapeView({ x: 0.1, y: 0.43, w: 0.766, h: 0.167 }, 1.5, SRC), { x: 0.1, y: 0.5135 - 0.907852 / 2, w: 0.766, h: 0.907852 });
  // A tall box at the right edge grows in width (0.5 * 0.84375) and is moved back inside the frame.
  sameView(shapeView({ x: 0.9, y: 0, w: 0.05, h: 0.5 }, 1.5, SRC), { x: 0.578125, y: 0, w: 0.421875, h: 0.5 });
  // A speck becomes the smallest view: 15 % of the width (288 px), so 192 px tall (0.177778).
  sameView(shapeView({ x: 0.5, y: 0.5, w: 0.01, h: 0.01 }, 1.5, SRC), { x: 0.43, y: 0.505 - 0.177778 / 2, w: 0.15, h: 0.177778 });
  // An upright recording in a landscape window: a 1080x720 band across its middle.
  sameView(shapeView(null, 1.5, { width: 1080, height: 1920 }), { x: 0, y: 0.3125, w: 1, h: 0.375 });
});

test('the wide view is the tight one enlarged about its centre, inside the frame', () => {
  const tight = { x: 0.3, y: 0.3, w: 0.2109375, h: 0.25 };
  sameView(wideView(tight, 1.5, SRC), { x: 0.19453125, y: 0.175, w: 0.421875, h: 0.5 });
  assert.equal(CAMERA.wideScale, 2);
  // Near the bottom right corner it is pushed back in rather than leaving the frame.
  sameView(wideView({ x: 0.75, y: 0.7, w: 0.2109375, h: 0.25 }, 1.5, SRC), { x: 0.578125, y: 0.5, w: 0.421875, h: 0.5 });
  // Three times a half-height view is more than the frame: it becomes the widest view, against the left edge.
  sameView(wideView({ x: 0.1, y: 0.25, w: 0.421875, h: 0.5 }, 1.5, SRC, 3), { x: 0, y: 0, w: 0.84375, h: 1 });
});

test('small text is framed tighter until it reads, within the limits', () => {
  // 30 px letters over the whole recording come out 30 * 640 / 1080 = 17.8 px. For 42 px the view is 30 * 640 / 42 =
  // 457.1 px tall (0.423280) and 685.7 px wide (5/14 of the width), about the centre of the frame.
  const plain = tightenView(null, { letters: 30, source: SRC, window: WIN });
  assert.equal(plain.before, 17.8);
  assert.equal(plain.after, 42);
  sameView(plain.view, { x: 0.5 - 5 / 28, y: 0.5 - 0.423280 / 2, w: 5 / 14, h: 0.423280 });

  // 8 px letters would need a view under the smallest one: it stops at 288x192 px, 8 * 640 / 192 = 26.7 px.
  const tiny = tightenView(null, { letters: 8, source: SRC, window: WIN });
  assert.deepEqual([tiny.before, tiny.after], [4.7, 26.7]);
  sameView(tiny.view, { x: 0.425, y: 0.5 - 0.177778 / 2, w: 0.15, h: 0.177778 });

  // Readable but small (60 * 640 / 1080 = 35.6 px): narrowed to 42 all the same, so the text fills the band instead of
  // sitting small in dim glass (notes I6 9). 75 px (44.4) is left alone. Unknown letters: nothing changes either.
  const small = tightenView(null, { letters: 60, source: SRC, window: WIN });
  assert.deepEqual([small.before, small.after], [35.6, 42]);
  const fine = tightenView(null, { letters: 75, source: SRC, window: WIN });
  assert.deepEqual([fine.before, fine.after], [44.4, 44.4]);
  sameView(fine.view, WHOLE);
  assert.deepEqual(tightenView(null, { letters: null, source: SRC, window: WIN }), { view: shapeView(null, 1.5, SRC), before: null, after: null });
  assert.equal(LEGIBLE.min, 30);

  // The decision is taken on the number reported. 70.9 px letters come out 42.01 px, reported as 42.0: left alone,
  // so no view shrinks while its report says the text was at the size that reads. 50.5 px come out 29.9: narrowed.
  const edge = tightenView(null, { letters: 70.9, source: SRC, window: WIN });
  assert.deepEqual([edge.before, edge.after], [42, 42]);
  sameView(edge.view, WHOLE);
  // A view that holds a mark is narrowed only under 30 px: cameraPlan framed it to land the mark.
  const marked = tightenView(null, { letters: 60, source: SRC, window: WIN, keep: { x: 0.1, y: 0.4, w: 0.8, h: 0.05 } });
  assert.deepEqual([marked.before, marked.after], [35.6, 35.6]);
  const under = tightenView(null, { letters: 50.5, source: SRC, window: WIN });
  assert.deepEqual([under.before, under.after], [29.9, 42]);
});

test('a mark stays whole in its view, across and up and down; a mark elsewhere moves nothing', () => {
  // A mark 633.6 px wide keeps 6 % of the view free on each side: the view is 720x480 px, so the letters stop at
  // 30 * 960 / 720 = 40 px, and it is moved right until the mark fits (x = 0.6 + 0.33 - 0.94 * 0.375).
  const kept = tightenView(null, { letters: 30, source: SRC, window: WIN, keep: { x: 0.6, y: 0.45, w: 0.33, h: 0.04 } });
  assert.equal(kept.after, 40);
  sameView(kept.view, { x: 0.5775, y: 0.5 - 0.444444 / 2, w: 0.375, h: 0.444444 });

  // Near the bottom of the frame it is moved down instead, until 6 % of the view is free under the mark.
  const h = (30 * 640) / (42 * 1080);
  const low = tightenView(null, { letters: 30, source: SRC, window: WIN, keep: { x: 0.45, y: 0.9, w: 0.1, h: 0.05 } });
  sameView(low.view, { x: 0.5 - 5 / 28, y: 0.95 + 0.06 * h - h, w: 5 / 14, h });

  // A mark half out of a view that needs no narrowing still moves it, so the window does not cut the mark.
  const partly = tightenView(FOCUS, { source: SRC, window: WIN, keep: { x: 0.6, y: 0.55, w: 0.15, h: 0.03 } });
  sameView(partly.view, { x: 0.75 + 0.06 * 0.2109375 - 0.2109375, y: 0.5, w: 0.2109375, h: 0.25 });
  assert.deepEqual([partly.before, partly.after], [null, null]);

  // A mark larger than the view widens it until all of it is in (0.4 wide, so 0.474074 tall), still about the view's
  // centre (0.45) where the mark leaves it free to.
  const larger = tightenView({ x: 0.4, y: 0.4, w: 0.1, h: 0.1 }, { source: SRC, window: WIN, keep: { x: 0.3, y: 0.45, w: 0.4, h: 0.05 } });
  sameView(larger.view, { x: 0.3, y: 0.45 - 0.474074 / 2, w: 0.4, h: 0.474074 });

  // A mark that does not touch the view, or wider than any view can be (0.95 of the width, the widest is 0.84375),
  // is left out: the view is framed as if there were none.
  const view = { x: 0, y: 0, w: 0.4, h: 0.4 };
  const alone = tightenView(view, { letters: 20, source: SRC, window: WIN });
  assert.deepEqual(tightenView(view, { letters: 20, source: SRC, window: WIN, keep: { x: 0.9, y: 0.9, w: 0.05, h: 0.05 } }), alone);
  const box = { x: 0.3, y: 0.3, w: 0.3, h: 0.3 };
  assert.deepEqual(tightenView(box, { letters: 20, source: SRC, window: WIN, keep: { x: 0, y: 0.4, w: 0.95, h: 0.05 } }), tightenView(box, { letters: 20, source: SRC, window: WIN }));
});

test('viewAt is on each key at its moment and eases between them', () => {
  const B = { x: 0.5, y: 0.5, w: 0.2109375, h: 0.25 };
  const keys = [
    { at: 0, view: WHOLE, move: 'cut' },
    { at: 1, view: WHOLE, move: 'glide' },
    { at: 1.5, view: B, move: 'glide' },
  ];
  sameView(viewAt(keys, -2), WHOLE);
  sameView(viewAt(keys, 0), WHOLE);
  sameView(viewAt(keys, 1), WHOLE, 'still wide at the end of the hold');
  sameView(viewAt(keys, 1.5), B);
  sameView(viewAt(keys, 9), B, 'stays on the last view');
  // easeInOutCubic: a quarter of the way in time is 4 * 0.25^3 = 0.0625 of the way, half is half, three quarters 0.9375.
  near(viewAt(keys, 1.125).x, 0.078125 + 0.0625 * 0.421875);
  sameView(viewAt(keys, 1.25), { x: 0.2890625, y: 0.25, w: 0.52734375, h: 0.625 });
  near(viewAt(keys, 1.375).x, 0.078125 + 0.9375 * 0.421875);
  // A cut changes at its moment and not before.
  const cut = [
    { at: 0, view: WHOLE, move: 'cut' },
    { at: 2, view: B, move: 'cut' },
  ];
  sameView(viewAt(cut, 1.99), WHOLE);
  sameView(viewAt(cut, 2), B);
  assert.equal(viewAt([], 1), null);
});

test('the filter text of a two-key and a three-key path', () => {
  // WHOLE is 150,0 to 1770,1080 px; B is 960,540 to 1365,810 px.
  const B = { x: 0.5, y: 0.5, w: 0.2109375, h: 0.25 };
  const ease = (p) => `if(lt(${p},0.5),4*pow(${p},3),1-pow(-2*${p}+2,3)/2)`;
  const E = ease('clip(((on-1)/24-0)/0.5,0,1)');
  const two = perspectiveFilter([{ at: 0, view: WHOLE, move: 'cut' }, { at: 0.5, view: B, move: 'glide' }], { fps: 24, source: SRC, window: WIN });
  // `setsar=1`: without it a 1920x1080 recording scaled to 960x640 is tagged 32:27, and a concat with square pixels fails.
  assert.equal(
    two,
    `perspective=x0='150+810*${E}':y0='0+540*${E}':x1='1770-405*${E}':y1='0+540*${E}':x2='150+810*${E}':y2='1080-270*${E}':x3='1770-405*${E}':y3='1080-270*${E}':sense=source:eval=frame:interpolation=cubic,scale=960:640,setsar=1`
  );
  // A hold adds nothing: the move starts at 0.8 s.
  const held = perspectiveFilter(
    [
      { at: 0, view: WHOLE, move: 'cut' },
      { at: 0.8, view: WHOLE, move: 'glide' },
      { at: 1.3, view: B, move: 'glide' },
    ],
    { fps: 24, source: SRC, window: WIN }
  );
  assert.equal(corners(held).x0, `150+810*${ease('clip(((on-1)/24-0.8)/0.5,0,1)')}`);
  assert.ok(held.endsWith(',scale=960:640,setsar=1'));
  // Two moves, the second a cut to 480,270 to 1290,810 px: the bottom edge does not change, so it has no second step.
  const C = { x: 0.25, y: 0.25, w: 0.421875, h: 0.5 };
  const three = corners(
    perspectiveFilter(
      [
        { at: 0, view: WHOLE, move: 'cut' },
        { at: 1, view: B, move: 'glide' },
        { at: 2, view: C, move: 'cut' },
      ],
      { fps: 24, source: SRC, window: WIN }
    )
  );
  const E1 = ease('clip(((on-1)/24-0)/1,0,1)');
  const G = 'gte((on-1)/24,2)';
  assert.deepEqual(three, {
    x0: `150+810*${E1}-480*${G}`,
    y0: `0+540*${E1}-270*${G}`,
    x1: `1770-405*${E1}-75*${G}`,
    y1: `0+540*${E1}-270*${G}`,
    x2: `150+810*${E1}-480*${G}`,
    y2: `1080-270*${E1}`,
    x3: `1770-405*${E1}-75*${G}`,
    y3: `1080-270*${E1}`,
  });
  assert.throws(() => perspectiveFilter([{ at: 0, view: WHOLE, move: 'cut' }], { source: SRC, window: WIN }), /frame rate/);
});

test('ffmpeg, reading the filter, puts the view where viewAt says, frame by frame', () => {
  const words = ['Claude', 'names', 'your', 'best', 'post:', 'views,', 'saves,', 'shares.'].map((text, index) => ({ text, start: 0.2 + index * 0.5, end: 0.6 + index * 0.5 }));
  const visual = { kind: 'footage', focus: { x: 0.3, y: 0.42, w: 0.4, h: 0.1 }, then: { x: 0.1, y: 0.6, w: 0.2, h: 0.1, on: 'saves' }, mark: { x: 0.34, y: 0.47, w: 0.25, h: 0.04 } };
  const { keys } = cameraPath(visual, { seconds: 6, words, window: WIN, source: SRC, letters: 26 });
  // Wide, its hold, tight, its creep, the second view as "saves" is said (3.2 s), its creep.
  assert.deepEqual(keys.map((key) => key.at), [0, 0.2, 0.7, 2.9, 3.4, 6]);
  // Every one of the eight corner expressions, at every output frame (and a cut, which only the three-key text has).
  const cut = [...keys, { at: 6.5, view: WHOLE, move: 'cut' }];
  for (const path of [keys, cut]) {
    const at = corners(perspectiveFilter(path, { fps: 24, source: SRC, window: WIN }));
    for (let frame = 0; frame < 7 * 24; frame += 1) {
      const view = viewAt(path, frame / 24);
      const [left, top, right, bottom] = [view.x * 1920, view.y * 1080, (view.x + view.w) * 1920, (view.y + view.h) * 1080];
      const expected = { x0: left, y0: top, x1: right, y1: top, x2: left, y2: bottom, x3: right, y3: bottom };
      for (const [corner, value] of Object.entries(expected)) near(ffmpegValue(at[corner], frame + 1), value, `frame ${frame} ${corner}`, 0.01);
    }
  }
});

test('views stay inside the frame for any input', () => {
  const views = [null, {}, { x: -3, y: 9, w: 50, h: 1e-6 }, { x: Number.NaN, y: undefined, w: Infinity, h: -1 }, { x: 0.99, y: 0.99, w: 0.001, h: 0.001 }, { x: 1e9, y: -1e9, w: 1e9, h: 2 }, { x: 0.2, y: 0.2, w: 0.0001, h: 3 }];
  const shapes = [0.01, 9 / 16, 1.5, 100];
  const sources = [SRC, { width: 1080, height: 1920 }, { width: 100, height: 5000 }, { width: 5000, height: 100 }];
  for (const source of sources) {
    for (const aspect of shapes) {
      for (const view of views) {
        const shaped = shapeView(view, aspect, source);
        inFrame(shaped, `shape ${JSON.stringify(view)} ${aspect}`);
        near((shaped.w * source.width) / (shaped.h * source.height), aspect, 'the shape of the window', aspect * 1e-9);
        inFrame(wideView(view, aspect, source, 7), 'wide');
        const window = { width: 100 * aspect, height: 100 };
        inFrame(tightenView(view, { letters: 3, source, window, keep: views[2] }).view, 'tightened');
      }
    }
  }
  for (const seconds of [0, 0.3, 1, 2.69, 2.7, 3, 7, 60, Number.NaN]) {
    for (const letters of [null, 1, 8, 30, 500]) {
      for (const mark of [{ x: -1, y: 2, w: 0.3, h: 0.3, on: 'go' }, { x: 0.45, y: 0.45, w: 0.05, h: 0.02 }]) {
        const visual = { focus: views[seconds > 3 ? 2 : 4], wide: views[5], then: { ...views[6], on: 'go' }, mark };
        const path = cameraPath(visual, { seconds, words: [{ text: 'go', start: seconds - 0.1, end: seconds }], window: WIN, source: SRC, letters });
        const end = Number.isFinite(seconds) ? seconds : 0;
        path.keys.forEach((key, index) => {
          inFrame(key.view, `key ${index} of a ${seconds} s shot`);
          // Never under the smallest view, the creep of a hold included (this frame and window allow it).
          assert.ok(key.view.w >= CAMERA.minView - 1e-9 && key.view.h >= CAMERA.minView - 1e-9, `key ${index} is under the smallest view: ${JSON.stringify(key.view)}`);
          if (index) assert.ok(key.at > path.keys[index - 1].at, 'keys move forward in time');
          // Nothing starts in the last 0.6 s: neither a move nor a creep.
          if (index) assert.ok(path.keys[index - 1].at <= Math.max(0, end - 0.6) + 1e-9, `a step starts at ${path.keys[index - 1].at} of ${end}`);
        });
        for (let t = 0; t <= end; t += 0.05) inFrame(viewAt(path.keys, t), `at ${t} of ${seconds}`);
        for (const move of cameraMoves(path.keys)) assert.ok(move.from <= end - 0.6 + 1e-9, `a move starts at ${move.from} of ${seconds}`);
        if (path.mark) {
          inFrame(path.mark.rect, 'the mark');
          // It lands on screen, whole, and stays so long enough to draw, and never in the last 0.6 s.
          assert.ok(path.mark.at <= Math.max(0, end - 0.6) + 1e-9, `the mark lands at ${path.mark.at} of ${end}`);
          for (const t of [path.mark.at, Math.min(end, path.mark.at + 0.6)]) assert.ok(shows(viewAt(path.keys, t), path.mark.rect), `the mark is off screen at ${t} of ${end}`);
        }
      }
    }
  }
});

test('a shot with one view drifts closer, slowly, so it is never a frozen frame', () => {
  const { keys, notes } = cameraPath({ kind: 'footage', file: 'demo.mp4', focus: null }, { seconds: 4, window: WIN, source: SRC });
  assert.deepEqual(notes, []);
  assert.equal(keys.length, 2);
  sameView(keys[0].view, WHOLE);
  // 3 % closer by the end, about the centre: 0.84375 * 0.97 wide, 0.97 tall.
  assert.deepEqual([keys[1].at, keys[1].move, keys[1].drift], [4, 'glide', true]);
  sameView(keys[1].view, { x: 0.09078125, y: 0.015, w: 0.8184375, h: 0.97 });
  const widths = [0, 1, 2, 3, 4].map((t) => viewAt(keys, t).w);
  widths.slice(1).forEach((w, index) => assert.ok(w < widths[index], `still moving at ${index + 1} s`));
  assert.deepEqual(cameraMoves(keys), [], 'a drift is not a move: no whoosh for it');
  // A short shot drifts less, at the same slow pace: 1.5 s of a 2.2 s hold is 0.03 * 1.5 / 2.2.
  const short = cameraPath({ kind: 'footage', focus: null }, { seconds: 1.5, window: WIN, source: SRC });
  near(short.keys[1].view.h, 1 - (0.03 * 1.5) / 2.2);
  // A view already at the smallest (8 px letters want more than it gives) would go under it by creeping closer: it
  // creeps out by as much instead, 0.15 * 1.03 of the width.
  const smallest = cameraPath({ focus: null }, { seconds: 6, window: WIN, source: SRC, letters: 8 });
  const [settled, drift] = smallest.keys.slice(-2);
  near(settled.view.w, CAMERA.minView);
  assert.equal(drift.drift, true);
  near(drift.view.w, CAMERA.minView * 1.03);
  near(drift.view.x + drift.view.w / 2, settled.view.x + settled.view.w / 2, 'about its centre');
});

test('a recording shot opens wide, holds, eases in and holds; a short one shortens the hold, then drops it', () => {
  const focus = FOCUS;
  const wide = { x: 0.39453125, y: 0.375, w: 0.421875, h: 0.5 };
  const path = cameraPath({ kind: 'footage', focus }, { seconds: 5, window: WIN, source: SRC });
  assert.deepEqual(path.keys.map((key) => [key.at, key.move]), [[0, 'cut'], [0.8, 'glide'], [1.3, 'glide'], [5, 'glide']]);
  sameView(path.keys[0].view, wide);
  sameView(path.keys[1].view, wide);
  sameView(path.keys[2].view, focus);
  sameView(path.keys[3].view, { x: 0.5031640625, y: 0.50375, w: 0.204609375, h: 0.2425 }, 'then creeps 3 % closer');
  assert.deepEqual(cameraMoves(path.keys), [{ from: 0.8, to: 1.3, move: 'glide' }]);
  // 3 s: the tight view still gets its 2.2 s, so the wide view is held 0.3 s.
  assert.deepEqual(times(cameraPath({ focus }, { seconds: 3, window: WIN, source: SRC })), [0, 0.3, 0.8, 3]);
  // 2.7004 s: the wide hold would last 0.4 ms, which rounds to no time: no key lands on the moment of the one before.
  assert.deepEqual(times(cameraPath({ focus }, { seconds: 2.7004, window: WIN, source: SRC })), [0, 0.5, 2.7]);
  // 2.5 s: no time to read after a move, so it opens on the tight view.
  const short = cameraPath({ focus }, { seconds: 2.5, window: WIN, source: SRC });
  assert.deepEqual(times(short), [0, 2.5]);
  sameView(short.keys[0].view, focus);
  // A wide view the plan gives is the one it opens on, in shape.
  const given = cameraPath({ focus, wide: { x: 0, y: 0, w: 0.5, h: 0.5 } }, { seconds: 5, window: WIN, source: SRC });
  sameView(given.keys[0].view, { x: 0, y: 0, w: 0.5, h: 0.592593 });
  // A focus nearly the whole recording: its wide view would be a 0.5 % zoom, smaller than the drift, a move nobody
  // sees but that would get a whoosh. The shot opens on the focus and drifts.
  const nearly = cameraPath({ focus: { x: 0.08, y: 0.0025, w: 0.8, h: 0.995 } }, { seconds: 5, window: WIN, source: SRC });
  assert.equal(nearly.keys.length, 2);
  assert.deepEqual(cameraMoves(nearly.keys), []);
  // The same rule for any keys: a step of 1 % is not a move.
  assert.deepEqual(cameraMoves([{ at: 0, view: WHOLE, move: 'cut' }, { at: 1, view: { ...WHOLE, y: 0.01, h: 0.99 }, move: 'glide' }]), []);
});

const SAID = line(['Claude', 0.2, 0.6], ['names', 0.65, 1.0], ['your', 1.05, 1.2], ['best', 1.25, 1.5], ['post:', 1.55, 1.9], ['views,', 2.3, 2.7], ['saves,', 2.9, 3.3], ['shares.', 3.5, 4.0]);

test('the second view arrives as its word is said, or at 60 % of the line', () => {
  const options = { seconds: 5, words: SAID, window: WIN, source: SRC, shot: 'Shot 3' };

  // "saves" is said at 2.9 s: the move starts 0.3 s before and settles at 3.1 s. The first view gets its 2.2 s hold
  // only if the shot opens on it (2.6 s, creeping), so the wide view gives way.
  const named = cameraPath({ focus: FOCUS, then: { ...THEN, on: 'Saves' } }, options);
  assert.deepEqual(times(named), [0, 2.6, 3.1, 5]);
  assert.equal(named.keys[1].drift, true);
  near(named.keys[1].view.h, 0.25 * 0.97);
  sameView(viewAt(named.keys, 3.1), THEN);
  assert.deepEqual(cameraMoves(named.keys), [{ from: 2.6, to: 3.1, move: 'glide' }]);
  assert.deepEqual(named.notes, []);

  // In 6.5 s, "shares" (3.5 s) leaves time to open wide: held 0.5 s, so the first view still gets its 2.2 s.
  const longer = cameraPath({ focus: FOCUS, then: { ...THEN, on: 'shares' } }, { ...options, seconds: 6.5 });
  assert.deepEqual(times(longer), [0, 0.5, 1, 3.2, 3.7, 6.5]);
  assert.deepEqual(cameraMoves(longer.keys).map((move) => [move.from, move.to]), [[0.5, 1], [3.2, 3.7]]);
  assert.deepEqual(longer.notes, []);

  // No word: 60 % of the line (0.2 to 4.0 s) is 2.48 s, so it leaves at 2.18 s.
  assert.deepEqual(times(cameraPath({ focus: FOCUS, then: THEN }, options)), [0, 2.18, 2.68, 5]);
  // A word that is not said: the same, and the planner is told.
  const missing = cameraPath({ focus: FOCUS, then: { ...THEN, on: 'likes' } }, options);
  assert.deepEqual(times(missing), [0, 2.18, 2.68, 5]);
  assert.deepEqual(missing.notes, ['Shot 3: “likes” is not in its line, so the camera moves at 60 % of it.']);
});

test('both views of a shot keep time to be read, and the planner hears when a word cannot be met', () => {
  const options = { seconds: 5, words: SAID, window: WIN, source: SRC, shot: 'Shot 3' };
  // "Claude" is said at 0.2 s, so the move would start at -0.1 s and show the first view for no time at all. It stays
  // 1.1 s (half a hold) and the move starts at 1.1 s: 1.2 s late for its word, which is what the note says.
  const early = cameraPath({ focus: FOCUS, then: { ...THEN, on: 'Claude' } }, options);
  assert.deepEqual(times(early), [0, 1.1, 1.6, 5]);
  assert.deepEqual(early.notes, ['Shot 3: the camera reaches its second view 1.2 s late for “Claude”, so the first view can be read. Say it later in the line.']);
  // "shares" at 3.5 s of a 3.6 s shot: the move would start at 3.2 s and show the second view 0.1 s. It gets 1.1 s:
  // the move starts at 2.0 s, 1.2 s early.
  const late = cameraPath({ focus: FOCUS, then: { ...THEN, on: 'shares' } }, { ...options, seconds: 3.6 });
  assert.deepEqual(times(late), [0, 2, 2.5, 3.6]);
  assert.deepEqual(late.notes, ['Shot 3: the camera reaches its second view 1.2 s early for “shares”, so it can be read before the shot ends. Say it earlier in the line.']);
  // Said that much later, the same word needs no note: "Claude" at 1.4 s.
  const moved = line(['Claude', 1.4, 1.8], ['names', 1.9, 2.3], ['your', 2.4, 2.6], ['best', 2.7, 3.0], ['post', 3.1, 3.5]);
  const fixed = cameraPath({ focus: FOCUS, then: { ...THEN, on: 'Claude' } }, { ...options, words: moved });
  assert.deepEqual([times(fixed), fixed.notes], [[0, 1.1, 1.6, 5], []]);
  // Two views need 1.1 + 0.5 + 1.1 = 2.7 s. Under that it stays on the first, and says only that, even with a word
  // that is not in the line.
  const words = line(['go', 0.3, 0.6], ['on', 1.2, 1.5]);
  assert.deepEqual(times(cameraPath({ focus: FOCUS, then: THEN }, { ...options, words, seconds: 2.7 })), [0, 1.1, 1.6, 2.7]);
  const tooShort = cameraPath({ focus: FOCUS, then: { ...THEN, on: 'likes' } }, { ...options, words, seconds: 2.69 });
  assert.deepEqual(times(tooShort), [0, 2.69]);
  assert.deepEqual(tooShort.notes, ['Shot 3 is too short to move to its second view, so it stays on the first.']);
  const none = cameraPath({ focus: FOCUS, then: THEN }, { ...options, words, seconds: 0.5 });
  assert.equal(none.keys.length, 1);
  // A second view that shows much the same as the first (1 % to the side) is no move at all.
  const twin = cameraPath({ focus: FOCUS, then: { ...FOCUS, x: 0.51, on: 'saves' } }, options);
  assert.deepEqual(times(twin), [0, 0.8, 1.3, 5]);
  assert.deepEqual(cameraMoves(twin.keys).length, 1);
  assert.deepEqual(twin.notes, ['Shot 3: its second view shows much the same as the first, so the camera stays.']);
});

test('a mark lands as its word is said, or once the camera has settled on it', () => {
  const words = line(['It', 0.1, 0.2], ['had', 0.25, 0.5], ['1,922', 0.6, 1.2], ['views.', 2.3, 2.7]);
  const mark = { x: 0.52, y: 0.6, w: 0.1, h: 0.04 };
  const options = { seconds: 5, words, window: WIN, source: SRC, shot: 'Shot 2' };
  assert.deepEqual(cameraPath({ focus: FOCUS, mark }, options).mark, { rect: mark, at: 1.3 }, 'when the camera settles on the tight view');
  assert.equal(cameraPath({ focus: FOCUS, mark: { ...mark, on: 'views' } }, options).mark.at, 2.3);
  // Said while the camera is still wide: the wide view and the move in both show all of it, so it lands on its word.
  assert.equal(cameraPath({ focus: FOCUS, mark: { ...mark, on: '1922' } }, options).mark.at, 0.6, 'figures match without their commas');
  const unsaid = cameraPath({ focus: FOCUS, mark: { ...mark, on: 'likes' } }, options);
  assert.equal(unsaid.mark.at, 1.3);
  assert.deepEqual(unsaid.notes, ['Shot 2: “likes” is not in its line, so the mark lands once the camera has settled.']);
  // On the second view: when the camera gets there (60 % of 0.1 to 2.7 s is 1.66 s; it leaves at 1.36, settles at 1.86).
  const second = cameraPath({ focus: FOCUS, then: THEN, mark: { x: 0.15, y: 0.2, w: 0.05, h: 0.03 } }, options);
  assert.deepEqual(times(second), [0, 1.36, 1.86, 5]);
  assert.equal(second.mark.at, 1.86);
  // A shot with one view: half a second in, so the eye lands first.
  assert.equal(cameraPath({ focus: null, mark }, { ...options, seconds: 2 }).mark.at, 0.5);
  // A mark the camera never shows is reported and left out: there is nothing on screen to draw it on.
  const lost = cameraPath({ focus: FOCUS, mark: { x: 0.95, y: -0.1, w: 0.2, h: 0.05 } }, options);
  assert.equal(lost.mark, null);
  assert.deepEqual(lost.notes, ['Shot 2 marks something the camera never shows whole, so the mark is left out.']);
});

test('a mark lands only while the camera shows all of it, long enough for its swipe', () => {
  const words = line(['It', 0.1, 0.2], ['had', 0.25, 0.5], ['1,922', 0.6, 1.2], ['views.', 2.3, 2.7]);
  const mark = { x: 0.52, y: 0.6, w: 0.1, h: 0.04 };
  const options = { seconds: 5, words, window: WIN, source: SRC, shot: 'Shot 2' };
  // The camera leaves the first view at 1.1 s for a second view said early: its mark lands at 0.5 s and is still
  // whole on screen when the move starts.
  const first = cameraPath({ focus: FOCUS, then: { ...THEN, on: 'It' }, mark }, options);
  assert.deepEqual(times(first), [0, 1.1, 1.6, 5]);
  assert.equal(first.mark.at, 0.5);
  assert.ok(shows(viewAt(first.keys, 0.5), mark) && shows(viewAt(first.keys, 1.1), mark));
  // Its word said once the camera has left it: it lands while it is shown, and the planner hears how far off.
  const left = cameraPath({ focus: FOCUS, then: { ...THEN, on: 'It' }, mark: { ...mark, on: 'views' } }, options);
  assert.equal(left.mark.at, 0.5);
  assert.deepEqual(left.notes, [
    'Shot 2: the camera reaches its second view 1.3 s late for “It”, so the first view can be read. Say it later in the line.',
    'Shot 2: the mark lands 1.8 s before “views” is said, when the camera shows it.',
  ]);
  // On a second view said late (3.7 s of 4), it lands when the camera gets there, 1.1 s before the end.
  const late = line(['look', 0.1, 0.5], ['saves', 0.6, 1.0], ['here', 3.7, 3.95]);
  const second = cameraPath({ focus: FOCUS, then: { ...THEN, on: 'here' }, mark: { x: 0.15, y: 0.2, w: 0.05, h: 0.03 } }, { ...options, seconds: 4, words: late });
  assert.deepEqual([second.keys[2].at, second.mark.at], [2.9, 2.9]);
  assert.ok(shows(viewAt(second.keys, 2.9), second.mark.rect) && shows(viewAt(second.keys, 3.5), second.mark.rect));
  // Its word in the last 0.6 s: it lands at 4.4 s of 5, 0.3 s before the word, near enough to need no note.
  const end = cameraPath({ focus: FOCUS, mark: { ...mark, on: 'end' } }, { ...options, words: [...words, { text: 'end', start: 4.7, end: 4.9 }] });
  assert.equal(end.mark.at, 4.4);
  assert.deepEqual(end.notes, []);
  // The creep keeps it: a view against the left edge of the frame creeps closer without cutting the mark there.
  const edge = cameraPath({ focus: { x: 0, y: 0.5, w: 0.2109375, h: 0.25 }, mark: { x: 0, y: 0.6, w: 0.05, h: 0.03 } }, { seconds: 5, window: WIN, source: SRC });
  const drift = edge.keys[edge.keys.length - 1];
  assert.equal(drift.drift, true);
  assert.ok(drift.view.w < 0.2109375);
  assert.ok(shows(drift.view, edge.mark.rect));
});

test('a mark is kept by the view it is in, and does not pull the other off its focus', () => {
  const px = (x, y, w, h) => ({ x: x / 1920, y: y / 1080, w: w / 1920, h: h / 1080 });
  // The question at the top first, then the figures line lower down; the mark is on the figures line.
  const visual = { focus: px(300, 150, 900, 200), then: { ...px(660, 500, 640, 70), on: 'saves' } };
  const words = 'Ask which post did best and see the views and saves'.split(' ').map((text, index) => ({ text, start: 0.2 + index * 0.4, end: 0.55 + index * 0.4 }));
  const options = { seconds: 6, words, window: WIN, source: SRC, letters: 22, shot: 'Shot 2' };
  const without = cameraPath(visual, options);
  const marked = cameraPath({ ...visual, mark: px(660, 512, 600, 44) }, options);
  // The first view is framed as if there were no mark: centred on its focus (x 750 px), letters at 42 px.
  sameView(marked.keys[2].view, without.keys[2].view);
  near((marked.keys[2].view.x + marked.keys[2].view.w / 2) * 1920, 750, 'centre of the first view');
  assert.deepEqual(marked.notes, ['Shot 2 was framed tighter so its text can be read: 24 px before, 42 px now.']);
  // The second view holds all of it, and it lands as the camera gets there ("saves" at 4.2 s, settled at 4.4 s).
  assert.ok(shows(marked.keys[4].view, marked.mark.rect));
  assert.equal(marked.mark.at, 4.4);

  // A mark in neither plan goes to the nearer one: just above the second view (0.02 away), not 0.65 below the strip
  // the first view reads, although the first view, in the window's shape, reaches down to it.
  const strip = { focus: { x: 0.1, y: 0.1, w: 0.7, h: 0.05 }, then: { x: 0.6, y: 0.85, w: 0.2, h: 0.1 } };
  const bare = cameraPath(strip, { seconds: 6, window: WIN, source: SRC });
  const nearer = cameraPath({ ...strip, mark: { x: 0.62, y: 0.8, w: 0.1, h: 0.03 } }, { seconds: 6, window: WIN, source: SRC });
  sameView(nearer.keys[2].view, bare.keys[2].view);
  assert.ok(shows(nearer.keys[4].view, nearer.mark.rect));
  assert.equal(nearer.mark.at, 3.8);
});

test('a shot whose letters are too small is framed tighter, and says so', () => {
  const path = cameraPath({ kind: 'footage', focus: null }, { seconds: 5, window: WIN, source: SRC, letters: 30, shot: 'Shot 2' });
  assert.deepEqual(path.notes, ['Shot 2 was framed tighter so its text can be read: 18 px before, 42 px now.']);
  // It opens on all that must be read (no focus: the whole recording), then eases in to the narrowed view.
  const tight = { x: 0.5 - 5 / 28, y: 0.5 - 0.423280 / 2, w: 5 / 14, h: 0.423280 };
  sameView(path.keys[0].view, WHOLE);
  sameView(path.keys[2].view, tight);
  // A focus as wide as a paragraph is narrowed for its letters, but the opening view still shows all of it.
  const paragraph = { x: 0.0984375, y: 0.4305556, w: 0.7661458, h: 0.1666667 };
  const opening = cameraPath({ focus: paragraph }, { seconds: 5, window: WIN, source: SRC, letters: 30 }).keys[0].view;
  assert.ok(shows(opening, paragraph), `the opening view ${JSON.stringify(opening)} cuts the focus`);
  const hopeless = cameraPath({ kind: 'footage', focus: null }, { seconds: 5, window: WIN, source: SRC, letters: 8, shot: 'Shot 2' });
  assert.deepEqual(hopeless.notes, ['Shot 2 has text too small to read, even framed as tight as it goes: 5 px before, 27 px now (30 is the least). Record the screen zoomed in.']);
  assert.deepEqual(cameraPath({ focus: null }, { seconds: 5, window: WIN, source: SRC, letters: 75 }).notes, [], 'text at the size that reads is left alone');
  // Readable but small text is narrowed to 42 px and needs no note: it could be read before.
  const small = cameraPath({ focus: null }, { seconds: 5, window: WIN, source: SRC, letters: 60 });
  near(small.keys[0].view.h, (60 * 640) / (42 * 1080));
  assert.deepEqual(small.notes, []);
  // At 29.9 px it is narrowed and the note never says "30 px before"; at 29.956 px (reported 30.0) nothing happens.
  assert.deepEqual(cameraPath({ focus: null }, { seconds: 5, window: WIN, source: SRC, letters: 50.5, shot: 'Shot 2' }).notes, ['Shot 2 was framed tighter so its text can be read: 29 px before, 42 px now.']);
  const edge = cameraPath({ focus: null }, { seconds: 5, window: WIN, source: SRC, letters: 70.9 });
  assert.deepEqual([edge.keys.length, edge.notes], [2, []]);
  // The second view is made readable too: a strip 0.6 wide is 0.711 tall in shape, 20 px letters come out 16.7 px.
  const second = cameraPath({ focus: FOCUS, then: { x: 0, y: 0, w: 0.6, h: 0.1 } }, { seconds: 6, window: WIN, source: SRC, letters: 20, shot: 'Shot 4' });
  near(second.keys[4].view.h, (20 * 640) / (42 * 1080));
  assert.deepEqual(second.notes, ['Shot 4 (second view) was framed tighter so its text can be read: 17 px before, 42 px now.']);
  // A mark larger than its view widens it to 0.8 of the width, and the letters pay for it: the planner hears so.
  const wide = cameraPath({ focus: { x: 0.45, y: 0.45, w: 0.05, h: 0.05 }, mark: { x: 0.1, y: 0.47, w: 0.8, h: 0.03 } }, { seconds: 5, window: WIN, source: SRC, letters: 20 });
  assert.ok(shows(wide.keys[0].view, wide.mark.rect));
  assert.deepEqual(wide.notes, ['This shot has text too small to read once all of its mark is in view: 13 px (30 is the least). Mark less, or record the screen zoomed in.']);
});

test('words are matched without case, accents, spaces or punctuation, in the order they are said', () => {
  const said = (text) => text.split(' ').map((word, index) => ({ text: word, start: 0.2 + index * 0.5, end: 0.6 + index * 0.5 }));
  // One view showing the whole recording: the mark lands exactly on its word.
  const landing = (on, words) => cameraPath({ focus: null, mark: { x: 0.4, y: 0.4, w: 0.1, h: 0.05, on } }, { seconds: 6, words, window: WIN, source: SRC });
  assert.equal(landing('exito', said('el ¡Éxito! llega')).mark.at, 0.7);
  assert.equal(landing('STRASSE', said('die Straße hier')).mark.at, 0.7);
  // Several words in a row: the second "41", the one followed by "saves".
  assert.equal(landing('41 saves', said('41 likes and 41 saves')).mark.at, 1.7);
  // Joined, so a hyphen in either the plan or the transcript does not matter.
  assert.equal(landing('follow up', said('a quick follow-up today')).mark.at, 1.2);
  assert.equal(landing('follow-up', said('a quick follow up today')).mark.at, 1.2);
  // Only spaces is no word at all: no note, and the mark lands once the camera has settled.
  const blank = landing('   ', said('a b c'));
  assert.deepEqual([blank.mark.at, blank.notes], [0.5, []]);
  // Words out of order are put in order, and a word with no end ends where it starts: 60 % of 0.2 to 4.5 s is 2.78 s.
  const leaves = (words) => times(cameraPath({ focus: FOCUS, then: THEN }, { seconds: 6, words, window: WIN, source: SRC }));
  assert.deepEqual(leaves([{ text: 'late', start: 4, end: 4.5 }, { text: 'early', start: 0.2, end: 0.5 }]), [0, 2.48, 2.98, 6]);
  assert.deepEqual(leaves([{ text: 'early', start: 0.2 }, { text: 'late', start: 4.5 }]), [0, 2.48, 2.98, 6]);
  // The line ends when its last sound ends, even when a long word started before the last one.
  assert.deepEqual(leaves([{ text: 'sooo', start: 0.2, end: 4.5 }, { text: 'good', start: 1, end: 1.4 }]), [0, 2.48, 2.98, 6]);
});

test('words timed on the clock of the video, not of the shot, are reported', () => {
  // A shot that starts at 23.7 s of the video, its words passed on without taking that off.
  const words = 'Claude names your best post views saves shares'.split(' ').map((text, index) => ({ text, start: 23.7 + index * 0.5, end: 24.1 + index * 0.5 }));
  const path = cameraPath({ focus: FOCUS, then: { ...THEN, on: 'saves' } }, { seconds: 5, words, window: WIN, source: SRC, shot: 'Shot 3' });
  assert.equal(path.notes[0], 'Shot 3: its words are timed up to 27.6 s, but the shot lasts 5 s.');
  // The second view still gets its time on screen: it arrives 1.1 s before the end, not in the last tenth.
  assert.deepEqual(times(path), [0, 0.7, 1.2, 3.4, 3.9, 5]);
});
