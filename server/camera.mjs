/**
 * The camera of a recording shot: which part of the screen recording fills the window, moment by moment. A shot
 * opens wide, eases in to what has to be read and never stands still, and the text it shows is made large enough
 * to read on a phone. Nothing here touches the disk or ffmpeg: the renderer turns a path into one `perspective`
 * filter, and `viewAt` is the same arithmetic, so the checks and the preview frames see what the video shows.
 *
 * A view is a rectangle of the recording in fractions of its width and height, `{ x, y, w, h }`, so a plan does not
 * depend on the size of the file. Times are seconds from the start of the shot.
 */

/** Letters of the recording on the canvas, in px: under `min` a phone does not show them clearly; `good` is the aim. */
// `good` is also where a view is narrowed to: text between min and good left a band of small text in dim glass, half
// the frame dark and empty (notes I6 9).
export const LEGIBLE = { min: 30, good: 42 };

/**
 * How the camera moves. `wideScale`: how much larger the opening view is than what must be read. `wideHold`: how long
 * it stays wide. A move takes `settle` and starts `ahead` of the word it lands on. `hold`: how long a tight view stays
 * to be read before the camera moves on; the wide hold gives way to it. `drift`: how much closer a view creeps while
 * it holds, so a recording that stops still moves. `minView`: the smallest view, as a share of the recording, before
 * the picture turns soft.
 */
export const CAMERA = { wideScale: 2.0, wideHold: 0.8, settle: 0.5, ahead: 0.3, hold: 2.2, drift: 0.03, minView: 0.15 };

/** Nothing starts this close to the end of a shot, nor to the camera leaving a mark: it would be cut off. */
export const TAIL = 0.6;
/** The least a tight view stays when a second view presses on it: half a hold, time for a figure or a few words. */
const READ = CAMERA.hold / 2;
/** Views whose edges all lie within this share of the view of each other are one view: a move would be a stutter. */
const STEP = 0.1;
/** The share of a view kept free on each side of its mark, so the mark does not touch the window's edge. */
export const ROOM = 0.06;
/** The first moment a mark may land: the eye lands on the view first. */
export const FIRST_MARK = 0.5;

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
// The lower bound wins, so a view never starts before 0 when float error leaves `high` a hair under it.
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const round = (value, places) => Math.round(value * 10 ** places) / 10 ** places;
const easeInOutCubic = (p) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2);

/** The size of the window or of the recording, in px. Without it nothing can be framed: a mistake of the caller. */
function pixels(value, what) {
  const width = value?.width;
  const height = value?.height;
  if (!(finite(width) && finite(height) && width > 0 && height > 0)) throw new Error(`The camera needs the width and height of the ${what}.`);
  return { width, height };
}

/** A rectangle as the plan gives it, or null when it has no size. It may lie off the frame: callers bring it in. */
function rect(value) {
  if (!value || typeof value !== 'object') return null;
  const { x, y, w, h } = value;
  if (!(finite(w) && finite(h) && w > 0 && h > 0)) return null;
  return { x: finite(x) ? x : 0, y: finite(y) ? y : 0, w, h };
}

/** A rectangle cut to the frame and moved into it. */
function inside(box) {
  const w = Math.min(1, box.w);
  const h = Math.min(1, box.h);
  return { x: clamp(box.x, 0, 1 - w), y: clamp(box.y, 0, 1 - h), w, h };
}

// Some edge travels more than STEP of the view: a move the eye sees as one, worth its time and its sound.
const apart = (a, b) =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.x + a.w - b.x - b.w)) > STEP * Math.min(a.w, b.w) ||
  Math.max(Math.abs(a.y - b.y), Math.abs(a.y + a.h - b.y - b.h)) > STEP * Math.min(a.h, b.h);
const holds = (view, x, y) => x >= view.x - 1e-9 && x <= view.x + view.w + 1e-9 && y >= view.y - 1e-9 && y <= view.y + view.h + 1e-9;
const contains = (view, box) => holds(view, box.x, box.y) && holds(view, box.x + box.w, box.y + box.h);
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const around = (a, b) => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};
/** How much of `box` a planned view covers (a share of it), or, when it covers none, minus how far away it lies. */
function cover(plan, box) {
  const across = Math.min(plan.x + plan.w, box.x + box.w) - Math.max(plan.x, box.x);
  const down = Math.min(plan.y + plan.h, box.y + box.h) - Math.max(plan.y, box.y);
  return across > 0 && down > 0 ? (across * down) / (box.w * box.h) : -Math.hypot(Math.max(0, -across), Math.max(0, -down));
}

/**
 * Where a view of `size` starts on one axis: about `centre`, moved to hold `from..from + length` (a mark) with up to
 * ROOM of the view free on each side, or centred on a mark larger than the view; inside the frame either way.
 */
function place(centre, size, from, length) {
  let start = centre - size / 2;
  if (finite(from)) {
    const room = Math.max(0, Math.min(ROOM * size, (size - length) / 2));
    start = length <= size ? clamp(start, from + length + room - size, from - room) : from + (length - size) / 2;
  }
  return clamp(start, 0, 1 - size);
}

/**
 * A view widened or heightened about its centre to the window's shape, no smaller than `CAMERA.minView`, and moved
 * inside the frame. The shape must be exact: `perspective` stretches whatever it is given to fill the window. A view
 * larger than the frame becomes the largest that fits, because a view that leaves the frame smears its edge.
 */
export function shapeView(view, aspect, source) {
  const { width, height } = pixels(source, 'recording');
  if (!(finite(aspect) && aspect > 0)) throw new Error('The camera needs the shape of the window.');
  // Width over height, in fractions, of a view that has the window's shape in pixels.
  const shape = (aspect * height) / width;
  const box = rect(view) ?? { x: 0, y: 0, w: 1, h: 1 };
  const h = Math.min(Math.max(box.h, box.w / shape, CAMERA.minView, CAMERA.minView / shape), 1, 1 / shape);
  const w = h * shape;
  return { x: clamp(box.x + box.w / 2 - w / 2, 0, 1 - w), y: clamp(box.y + box.h / 2 - h / 2, 0, 1 - h), w, h };
}

/** The view a shot opens on: the tight view enlarged `scale` times about its centre, in shape and inside the frame. */
export function wideView(view, aspect, source, scale = CAMERA.wideScale) {
  const tight = shapeView(view, aspect, source);
  const grow = finite(scale) && scale > 0 ? scale : CAMERA.wideScale;
  const w = tight.w * grow;
  const h = tight.h * grow;
  return shapeView({ x: tight.x + (tight.w - w) / 2, y: tight.y + (tight.h - h) / 2, w, h }, aspect, source);
}

/**
 * A tight view made readable. `letters` is the height of the recording's letters in its own px (from the reading of
 * the footage; null when unknown, and then the size is left alone). A view that shows them under `LEGIBLE.good` on the
 * canvas (`LEGIBLE.min` when it holds a mark) is narrowed about its centre until they reach `LEGIBLE.good`, but never under the smallest view and never so
 * far that `keep` (the mark, with a little room around it) leaves it. All of `keep` is shown, even when that moves or
 * widens the view; a `keep` that does not touch the view, or that no view could hold, is left out.
 * `before` and `after` are the letter heights on the canvas, in px to one decimal; the narrowing is decided on `before`
 * as reported, so a view is narrowed exactly when `before` says it was under that size.
 */
export function tightenView(view, { letters = null, source, window, keep = null } = {}) {
  const screen = pixels(window, 'window');
  const recording = pixels(source, 'recording');
  const aspect = screen.width / screen.height;
  const shape = (aspect * recording.height) / recording.width;
  const shaped = shapeView(view, aspect, recording);
  const known = finite(letters) && letters > 0;
  const onCanvas = (h) => (known ? round((letters * screen.height) / (h * recording.height), 1) : null);
  const before = onCanvas(shaped.h);
  const box = rect(keep) ? inside(rect(keep)) : null;
  // One wider than the widest view could never be shown whole: widening for it would only shrink the text.
  const mark = box && overlaps(shaped, box) && Math.max(box.h, box.w / shape) <= Math.min(1, 1 / shape) ? box : null;
  let h = shaped.h;
  // A view holding a mark was already framed for it (cameraPlan widens it as far as LEGIBLE.min to land the mark clear
  // of the app): narrowing it again would lose where the mark lands.
  if (known && before < (mark ? LEGIBLE.min : LEGIBLE.good)) {
    const room = mark ? Math.max(mark.h, mark.w / shape) / (1 - 2 * ROOM) : 0;
    h = Math.min(shaped.h, Math.max(CAMERA.minView, CAMERA.minView / shape, room, (letters * screen.height) / (LEGIBLE.good * recording.height)));
  }
  if (!mark && h === shaped.h) return { view: shaped, before, after: before };
  // A mark larger than the view widens it, up to the whole frame: a mark cut by the window's edge marks nothing.
  if (mark) h = Math.min(1, 1 / shape, Math.max(h, mark.h, mark.w / shape));
  const w = h * shape;
  const x = place(shaped.x + shaped.w / 2, w, mark?.x, mark?.w);
  const y = place(shaped.y + shaped.h / 2, h, mark?.y, mark?.h);
  return { view: { x, y, w, h }, before, after: onCanvas(h) };
}

/**
 * The creep of a hold: the view `amount` closer about its centre, still holding `keep` if it held it. Where closer
 * would go under the smallest view or cut `keep`, it creeps back out by as much: either way the picture never freezes.
 */
function creep(view, amount, keep) {
  const held = keep && contains(view, keep) ? keep : null;
  const near = 1 - amount;
  const fits = view.w * near >= CAMERA.minView - 1e-9 && view.h * near >= CAMERA.minView - 1e-9 && (!held || (held.w <= view.w * near && held.h <= view.h * near));
  const scale = fits ? near : Math.min(1 + amount, 1 / view.w, 1 / view.h);
  const w = view.w * scale;
  const h = view.h * scale;
  let x = view.x + (view.w - w) / 2;
  let y = view.y + (view.h - h) / 2;
  if (held) {
    x = clamp(x, held.x + held.w - w, held.x);
    y = clamp(y, held.y + held.h - h, held.y);
  }
  return { x: clamp(x, 0, 1 - w), y: clamp(y, 0, 1 - h), w, h };
}

/** A word as it is matched: no case, accents, spaces or punctuation, so "Saves," is said where the plan wrote "saves". */
const plain = (text) =>
  String(text ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * How the camera plays one recording shot. It opens on the wide view (`visual.wide`, or what must be read enlarged),
 * holds it, eases in to the tight view (`visual.focus`, made readable) and holds; with `then` it travels again,
 * arriving as its word is said; a mark lands as its word is said, or once the camera has settled on it. Every hold
 * of a tight view creeps, so a recording that stops moving never makes a frozen frame. A shot short of time gives up
 * the wide view first; each tight view stays at least READ, even if the second view then misses its word. Every
 * compromise the planner can fix is a note.
 *
 * `words`: the line's words, `{ text, start, end }`, in seconds from the start of the shot. `letters`: the letter
 * height of the recording, in its px. `shot` names it in the notes ("Shot 2"). `hold`: how long the tight view must
 * stay for the wide view to be worth opening on (a glimpse of two seconds only needs time for its mark). `settle`:
 * how long a move takes (CAMERA.settle unless the look asks for another). `asked`: whether `visual.wide` is the
 * plan's own, so a wide view it does not show is told (by default, whether it is given).
 *
 * Keys are the moments the camera is exactly on a view, in time order. `glide`: eased from the key before over the
 * time between them; `cut`: there at once. A key with `drift` is the creep of a hold, not a move (see cameraMoves).
 * `mark` is null when the camera never shows all of it, with a note. `opens`: 'wide' when it opens on the wide view,
 * else why not: 'short' (no time for it) or 'same' (it would show about what the tight view shows).
 */
export function cameraPath(visual, { seconds, words = [], window, source, letters = null, shot = 'This shot', hold: least = CAMERA.hold, settle: move = CAMERA.settle, asked = Boolean(rect(visual?.wide)) } = {}) {
  const screen = pixels(window, 'window');
  const settle = finite(move) && move > 0 ? move : CAMERA.settle;
  const recording = pixels(source, 'recording');
  const aspect = screen.width / screen.height;
  const end = finite(seconds) && seconds > 0 ? seconds : 0;
  const notes = [];
  // Notes give seconds to one decimal and letters in whole px, never "30 px" for text that is under 30.
  const secs = (value) => round(value, 1);
  const px = (value) => (value < LEGIBLE.min ? Math.min(Math.round(value), LEGIBLE.min - 1) : Math.round(value));
  const quote = (on) => `“${String(on).slice(0, 40)}”`;

  // The line in time order; a word with no end ends where it starts.
  const said = (Array.isArray(words) ? words : [])
    .filter((word) => finite(word?.start))
    .map((word) => ({ key: plain(word.text ?? word.word), start: word.start, end: finite(word.end) ? Math.max(word.start, word.end) : word.start }))
    .filter((word) => word.key)
    .sort((a, b) => a.start - b.start);
  const line = said.length ? { from: said[0].start, to: Math.max(...said.map((word) => word.end)) } : { from: 0, to: end };
  // Words said after the shot has ended are on another clock (the video's, not the shot's): every cue would be wrong.
  if (end && said.length && said[said.length - 1].start >= end) notes.push(`${shot}: its words are timed up to ${secs(line.to)} s, but the shot lasts ${secs(end)} s.`);
  /** When `on` is said: one word or a few in a row, joined, so "follow up" is "follow-up". Null with no cue, or a note. */
  const cue = (on, otherwise) => {
    const wanted = on === undefined || on === null ? '' : plain(on);
    if (!wanted) return null;
    for (let first = 0; first < said.length; first += 1) {
      let joined = '';
      for (let next = first; next < said.length && wanted.startsWith(joined + said[next].key); next += 1) {
        joined += said[next].key;
        if (joined === wanted) return said[first].start;
      }
    }
    notes.push(`${shot}: ${quote(on)} is not in its line, so ${otherwise}.`);
    return null;
  };

  const mark = rect(visual?.mark) ? inside(rect(visual.mark)) : null;
  // No focus: the whole recording is what must be read.
  const firstPlan = rect(visual?.focus) ?? { x: 0, y: 0, w: 1, h: 1 };
  const thenPlan = rect(visual?.then);
  // The mark is kept by the view whose plan covers more of it (both on a tie): a mark meant for the second view must
  // not pull the first off what it has to show.
  const best = mark ? Math.max(cover(firstPlan, mark), thenPlan ? cover(thenPlan, mark) : -Infinity) : 0;
  const framed = (plan, who) => {
    const keep = mark && cover(plan, mark) >= best ? mark : null;
    const { view, before, after } = tightenView(plan, { letters, source: recording, window: screen, keep });
    let note = null;
    if (before !== null && after < LEGIBLE.min) {
      note =
        after < before
          ? `${who} has text too small to read once all of its mark is in view: ${px(after)} px (${LEGIBLE.min} is the least). Mark less, or record the screen zoomed in.`
          : `${who} has text too small to read, even framed as tight as it goes: ${px(before)} px before, ${px(after)} px now (${LEGIBLE.min} is the least). Record the screen zoomed in.`;
    } else if (before !== null && before < LEGIBLE.min) note = `${who} was framed tighter so its text can be read: ${px(before)} px before, ${px(after)} px now.`;
    return { view, note };
  };
  const first = framed(firstPlan, shot);
  if (first.note) notes.push(first.note);
  const tight = first.view;

  // The second view, when the shot has time for both: each stays at least READ, so the camera may reach the second a
  // little after or before its word, and the planner is told.
  let then = null;
  let go = null;
  if (thenPlan) {
    const second = framed(thenPlan, `${shot} (second view)`);
    if (!apart(second.view, tight)) notes.push(`${shot}: its second view shows much the same as the first, so the camera stays.`);
    else if (end < 2 * READ + settle) notes.push(`${shot} is too short to move to its second view, so it stays on the first.`);
    else {
      if (second.note) notes.push(second.note);
      then = second.view;
      const heard = cue(visual.then.on, 'the camera moves at 60 % of it');
      const wanted = (heard ?? line.from + 0.6 * (line.to - line.from)) - CAMERA.ahead;
      go = clamp(wanted, READ, end - settle - READ);
      // How far the move is from where its word puts it, which is how much earlier or later the word should be said.
      const off = secs(go - wanted);
      if (heard !== null && off > 0) notes.push(`${shot}: the camera reaches its second view ${off} s late for ${quote(visual.then.on)}, so the first view can be read. Say it later in the line.`);
      if (heard !== null && off < 0) notes.push(`${shot}: the camera reaches its second view ${-off} s early for ${quote(visual.then.on)}, so it can be read before the shot ends. Say it earlier in the line.`);
    }
  }

  // Wide first, as long as the tight view still gets `hold` before the camera moves on: a shot short of time shortens
  // the wide hold, then opens on the tight view. It holds all that must be read, even when the tight view was narrowed.
  const wide = rect(visual?.wide) ? shapeView(rect(visual.wide), aspect, recording) : wideView(around(firstPlan, tight), aspect, recording);
  const leave = Math.min(CAMERA.wideHold, (go ?? end) - settle - (finite(least) && least >= 0 ? least : CAMERA.hold));
  const opens = !apart(wide, tight) ? 'same' : leave < 0 ? 'short' : 'wide';
  // A wide view the plan asked for and that is not shown is told, so the planner does not count on it.
  if (asked && opens === 'short') notes.push(`${shot} is too short to open on its wide view, so it opens on its close view.`);
  if (asked && opens === 'same') notes.push(`${shot}: its wide view shows about what its close view shows, so it opens on its close view.`);
  const keys = [];
  const stays = [];
  const at = (time) => round(time, 3);
  const last = () => keys[keys.length - 1];
  /** Holds the current view until `until`: still, or creeping (a drift). Never a key at the same moment as the last. */
  const hold = (until, drift) => {
    const from = last();
    if (at(until) <= from.at) return;
    const amount = CAMERA.drift * Math.min(1, (until - from.at) / CAMERA.hold);
    keys.push(drift ? { at: at(until), view: creep(from.view, amount, mark), move: 'glide', drift: true } : { at: at(until), view: { ...from.view }, move: 'glide' });
  };
  /** The camera settles on the tight view it reached and creeps until `until`, unless that is too close to start. */
  const stay = (until) => {
    const arrival = last();
    if (until - arrival.at >= TAIL) hold(until, true);
    stays.push({ from: arrival.at, to: at(until), start: arrival.view, end: last().view });
  };
  if (opens === 'wide') {
    keys.push({ at: 0, view: wide, move: 'cut' });
    hold(leave, false);
    keys.push({ at: at(leave + settle), view: tight, move: 'glide' });
  } else {
    keys.push({ at: 0, view: tight, move: 'cut' });
  }
  if (then) {
    stay(go);
    keys.push({ at: at(go + settle), view: then, move: 'glide' });
  }
  stay(end);

  // The mark lands while the camera shows all of it and goes on showing it for TAIL, the time its swipe needs to draw
  // and be seen: on its word when it can, else once the camera has settled on a view that shows it (never in the first
  // half second, so the eye lands first).
  let marked = null;
  if (mark) {
    const windows = stays
      .filter((stay) => contains(stay.start, mark) && contains(stay.end, mark))
      .map((stay) => {
        const to = Math.max(stay.from, stay.to - TAIL);
        return { from: Math.min(Math.max(stay.from, FIRST_MARK), to), to };
      });
    if (!windows.length) notes.push(`${shot} marks something the camera never shows whole, so the mark is left out.`);
    else {
      const heard = cue(visual.mark.on, 'the mark lands once the camera has settled');
      // Between keys every edge moves one way only, so a view that holds the mark at both ends holds it in between.
      const shown = (from, to) => [from, ...keys.map((key) => key.at).filter((t) => t > from && t < to), to].every((t) => contains(viewAt(keys, t), mark));
      let landing = heard;
      if (heard === null || heard < 0 || heard + TAIL > end || !shown(heard, heard + TAIL)) {
        const target = heard ?? windows[0].from;
        landing = windows.map((window) => clamp(target, window.from, window.to)).reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a));
        if (heard !== null && Math.abs(landing - heard) > CAMERA.settle) {
          notes.push(`${shot}: the mark lands ${secs(Math.abs(landing - heard))} s ${landing > heard ? 'after' : 'before'} ${quote(visual.mark.on)} is said, when the camera shows it.`);
        }
      }
      marked = { rect: mark, at: at(landing) };
    }
  }
  return { keys, mark: marked, notes, opens };
}

/** How the key before reaches this one: eased over the time between them, or at once. Shared, so both maths agree. */
function timing(prev, key) {
  const from = round(prev.at, 3);
  const span = round(key.at - prev.at, 3);
  return { glide: key.move === 'glide' && span > 0, from, span, at: round(key.at, 3) };
}

function progress(prev, key, seconds) {
  const { glide, from, span, at } = timing(prev, key);
  return glide ? easeInOutCubic(clamp((seconds - from) / span, 0, 1)) : seconds >= at ? 1 : 0;
}

/**
 * The view at a moment of the shot, for the checks and the preview frames. Each edge is its first value plus one
 * eased step per move: the same sum `perspectiveFilter` writes for ffmpeg.
 */
export function viewAt(keys, seconds) {
  if (!Array.isArray(keys) || !keys.length) return null;
  const t = finite(seconds) ? seconds : 0;
  const [left, top, right, bottom] = [(v) => v.x, (v) => v.y, (v) => v.x + v.w, (v) => v.y + v.h].map((pick) =>
    keys.reduce((value, key, index) => (index ? value + (pick(key.view) - pick(keys[index - 1].view)) * progress(keys[index - 1], key, t) : pick(key.view)), 0)
  );
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** When the camera really moves, for the sounds that go with a move. The creep of a hold and a stutter are left out. */
export function cameraMoves(keys) {
  const moves = [];
  (Array.isArray(keys) ? keys : []).forEach((key, index) => {
    const prev = keys[index - 1];
    if (!prev || key.drift || !apart(prev.view, key.view)) return;
    const { glide, from, at } = timing(prev, key);
    moves.push({ from: glide ? from : at, to: at, move: glide ? 'glide' : 'cut' });
  });
  return moves;
}

const number = (value) => {
  const rounded = round(value, 3);
  return String(Object.is(rounded, -0) ? 0 : rounded);
};

/**
 * The ffmpeg filter that plays a path: `perspective` takes the view out of every frame with sub-pixel precision
 * (`zoompan` snaps to whole pixels and shimmers) and `scale` brings it to the window. It must receive the recording
 * at its own size (`source`), at `fps`, from the first frame of the shot: `perspective` has no clock, only a frame
 * counter, `on`, which starts at 1. `setsar=1`: `scale` would carry the recording's pixel shape into the window
 * (32:27 for 1920x1080 into 960x640), and a concat with square pixels then fails.
 */
export function perspectiveFilter(keys, { fps, source, window } = {}) {
  const recording = pixels(source, 'recording');
  const screen = pixels(window, 'window');
  if (!(finite(fps) && fps > 0)) throw new Error('The camera needs the frame rate of the shot.');
  if (!Array.isArray(keys) || !keys.length) throw new Error('The camera has no path to play.');
  const time = `(on-1)/${fps}`;
  const ease = (p) => `if(lt(${p},0.5),4*pow(${p},3),1-pow(-2*${p}+2,3)/2)`;
  // Each edge in source px: its first value plus one step per move. Holds add nothing and are left out.
  const edge = (pick) => {
    const values = keys.map((key) => round(pick(key.view), 3));
    let text = number(values[0]);
    for (let index = 1; index < keys.length; index += 1) {
      const delta = round(values[index] - values[index - 1], 3);
      if (!delta) continue;
      const { glide, from, span, at } = timing(keys[index - 1], keys[index]);
      const step = glide ? ease(`clip((${time}-${number(from)})/${number(span)},0,1)`) : `gte(${time},${number(at)})`;
      text += `${delta < 0 ? '-' : '+'}${number(Math.abs(delta))}*${step}`;
    }
    return text;
  };
  const { width: W, height: H } = recording;
  const left = edge((v) => v.x * W);
  const top = edge((v) => v.y * H);
  const right = edge((v) => (v.x + v.w) * W);
  const bottom = edge((v) => (v.y + v.h) * H);
  return `perspective=x0='${left}':y0='${top}':x1='${right}':y1='${top}':x2='${left}':y2='${bottom}':x3='${right}':y3='${bottom}':sense=source:eval=frame:interpolation=cubic,scale=${screen.width}:${screen.height},setsar=1`;
}
