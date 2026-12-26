/**
 * The stage of an acted ad: a set, a few dolls and a camera, as plain data the brain writes, drawn here in 3D for
 * nothing. The drawing serves twice. It is the free preview the owner judges, and it is the one reference the video
 * model is given: it follows the camera, the places, the poses and the times, and replaces every shape with people and
 * things that look real.
 *
 * Pure: no disk, no network, no ffmpeg. `drawStage` fills a canvas of pixels for one moment and nothing here runs what
 * the brain wrote: a stage is numbers, colours and words from the lists below, coerced by `normalizeStage`.
 *
 * Metres and seconds. x goes right, y up and z towards the viewer. `turn` is in degrees: at 0 a person faces the viewer
 * (+z), at 90 the right of the picture, at -90 its left. A person's own left hand is the one at the right of the
 * picture while they face the camera.
 */

/** The size and pace of the drawing: what the video model gives back, so nothing is resized on the way. */
export const STAGE = { version: 1, width: 720, height: 1280, fps: 24, people: 4, things: 60, moves: 24, shots: 24 };

/** How much of the picture's height a shot shows, in metres, and where it looks. */
const SHOTS = {
  insert: { tall: 0.3, part: 'middle' },
  face: { tall: 0.52, part: 'head' },
  close: { tall: 0.84, part: 'head' },
  medium: { tall: 1.3, part: 'head' },
  knees: { tall: 1.55, part: 'thighs' },
  wide: { tall: 2.7, part: 'body' },
  far: { tall: 6, part: 'body' },
};
export const SHOT_NAMES = Object.keys(SHOTS);
/** The middle of a head sits this far above the middle of the picture, as a share of what it shows: words go below it. */
const HEAD_UP = { face: 0.16, close: 0.12, medium: 0.17 };
/** Under this share of the picture's height the captions and the cards are drawn: a mouth must stay above it. */
export const CAPTION_LINE = 0.6;

export const POSES = ['stand', 'sit', 'recline'];
export const THING_KINDS = [
  'box', 'ball', 'cone', 'rod', 'table', 'counter', 'chair', 'sofa', 'bed', 'window', 'door', 'shelf', 'plant', 'lamp',
  'laptop', 'phone', 'screen', 'mug', 'plate', 'bottle', 'car', 'tree', 'picture',
];
export const MOVES = ['look', 'reach', 'take', 'show', 'put', 'glasses', 'lean', 'turn', 'walk', 'pose', 'smile', 'brows', 'nod', 'shake'];
const HAIR = ['short', 'curly', 'long', 'bun', 'bald'];
const HANDS = ['left', 'right'];

const TAU = Math.PI * 2;
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const number = (value, fallback, low, high) => (finite(value) ? clamp(value, low, high) : fallback);
const ease = (t, from, to) => {
  if (to <= from) return t >= from ? 1 : 0;
  const p = clamp((t - from) / (to - from), 0, 1);
  return p * p * (3 - 2 * p);
};
const mix = (a, b, p) => a + (b - a) * p;
const mix3 = (a, b, p) => [mix(a[0], b[0], p), mix(a[1], b[1], p), mix(a[2], b[2], p)];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const times = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const long = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => {
  const l = long(a);
  return l > 1e-9 ? times(a, 1 / l) : [0, 0, 1];
};

// ---- What the brain wrote, coerced ----

const COLOUR = /^#[0-9a-f]{6}$/i;
const colour = (value, fallback) => (typeof value === 'string' && COLOUR.test(value.trim()) ? value.trim().toUpperCase() : fallback);
const name = (value) => (typeof value === 'string' && /^[a-z][a-z0-9-]{0,23}$/.test(value.trim()) ? value.trim() : null);
const oneOf = (list, value, fallback = null) => (list.includes(value) ? value : fallback);
const spot = (value, reach = 60) => (Array.isArray(value) && value.length === 3 && value.every(finite) ? value.map((n) => clamp(n, -reach, reach)) : null);
const round = (value) => Math.round(value * 1000) / 1000;
const list = (value, most) => (Array.isArray(value) ? value.filter((entry) => entry && typeof entry === 'object').slice(0, most) : []);
/** Only what was given is written down, so a stage reads as the brain wrote it and its name does not change on its own. */
const given = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== null && value !== undefined));

/** From and to in seconds, inside the video; an end before its start is the start. */
function span(raw, seconds) {
  const from = round(number(raw.from, 0, 0, seconds));
  return { from, to: round(Math.max(from, number(raw.to, from + 0.6, 0, seconds))) };
}

function normalizeMove(raw, seconds) {
  const kind = oneOf(MOVES, raw.do);
  if (!kind) return null;
  const target = spot(raw.target) ?? (Array.isArray(raw.target) && raw.target.length === 2 && raw.target.every(finite) ? [raw.target[0], 0, raw.target[1]] : null) ?? name(raw.target);
  return given({
    ...span(raw, seconds),
    do: kind,
    hand: oneOf(HANDS, raw.hand),
    thing: name(raw.thing),
    target,
    amount: finite(raw.amount) ? clamp(raw.amount, -180, 180) : null,
  });
}

function normalizePerson(raw, seconds, taken) {
  const id = name(raw.id);
  if (!id || taken.has(id)) return null;
  taken.add(id);
  return given({
    id,
    at: spot(raw.at) ?? [0, 0, 0],
    turn: number(raw.turn, 0, -360, 360),
    pose: oneOf(POSES, raw.pose, 'stand'),
    seat: number(raw.seat, null, 0.1, 1.2),
    skin: colour(raw.skin, '#D38C60'),
    hair: oneOf(HAIR, raw.hair, 'short'),
    hair_color: colour(raw.hair_color, '#50342E'),
    beard: raw.beard === true || null,
    top: colour(raw.top, '#2F7F86'),
    sleeves: oneOf(['short', 'long'], raw.sleeves, 'short'),
    bottom: colour(raw.bottom, '#27344F'),
    legs: oneOf(['long', 'short', 'skirt', 'dress'], raw.legs, 'long'),
    shoes: raw.shoes === 'bare' ? 'bare' : colour(raw.shoes, '#E9E5DC'),
    hat: colour(raw.hat, null),
    glasses: oneOf(['eyes', 'head'], raw.glasses),
    show: window(raw.show, seconds),
    moves: list(raw.moves, STAGE.moves).map((move) => normalizeMove(move, seconds)).filter(Boolean).sort((a, b) => a.from - b.from),
  });
}

/** The seconds something is on the set, when it is not there all the time. */
const window = (value, seconds) =>
  Array.isArray(value) && value.length === 2 && value.every(finite) && value[1] > value[0] ? [round(clamp(value[0], 0, seconds)), round(clamp(value[1], 0, seconds))] : null;

function normalizeThing(raw, seconds, taken) {
  const kind = oneOf(THING_KINDS, raw.kind);
  if (!kind) return null;
  const id = name(raw.id);
  if (id && taken.has(id)) return null;
  if (id) taken.add(id);
  const from = spot(raw.from);
  const to = spot(raw.to);
  if (kind === 'rod' && !(from && to)) return null;
  const size = finite(raw.size) ? clamp(raw.size, 0.05, 20) : Array.isArray(raw.size) && raw.size.length === 3 && raw.size.every(finite) ? raw.size.map((n) => clamp(Math.abs(n), 0.004, 200)) : null;
  return given({
    id,
    kind,
    at: kind === 'rod' ? null : spot(raw.at, 200) ?? [0, 0, 0],
    from: kind === 'rod' ? from : null,
    to: kind === 'rod' ? to : null,
    thick: kind === 'rod' ? number(raw.thick, 0.04, 0.004, 3) : null,
    size,
    turn: number(raw.turn, null, -360, 360),
    color: colour(raw.color, null),
    screen: colour(raw.screen, null),
    show: window(raw.show, seconds),
    moves: kind === 'rod' ? null : list(raw.moves, 8).map((move) => given({ ...span(move, seconds), at: spot(move.at, 200), turn: number(move.turn, null, -720, 720) })).filter((move) => move.at || move.turn !== undefined).sort((a, b) => a.from - b.from),
  });
}

/**
 * What somebody puts down stays where they put it: written down as a move of the thing itself, so it is not back at its
 * first place the moment the hand opens. A thing with a move of its own from then on goes by that one.
 */
function leavePut(people, things) {
  for (const person of people) {
    const holds = {};
    for (const move of person.moves) {
      const hand = move.hand ?? 'right';
      if ((move.do === 'take' || move.do === 'show') && move.thing) holds[hand] = move.thing;
      if (move.do !== 'put') continue;
      const thing = things.find((entry) => entry.id && entry.id === (holds[hand] ?? move.thing));
      holds[hand] = null;
      if (!thing?.at || !Array.isArray(move.target) || thing.moves.some((own) => own.at && own.to >= move.from)) continue;
      // What is placed by its middle keeps the height it had when it goes back on the same table.
      const at = HUNG.has(thing.kind) && Math.abs(thing.at[1] - move.target[1]) < 0.2 ? [move.target[0], thing.at[1], move.target[2]] : move.target;
      // Put back where it already is: there is nothing to say.
      const there = thing.moves.filter((own) => own.at).at(-1)?.at ?? thing.at;
      if (at.every((n, axis) => Math.abs(n - there[axis]) < 0.005)) continue;
      thing.moves = [...thing.moves, { from: move.to, to: move.to, at }].sort((a, b) => a.from - b.from);
    }
  }
}

function normalizeShot(raw, seconds) {
  const eye = spot(raw.eye);
  const look = spot(raw.look);
  const on = name(raw.on);
  if (!(eye && look) && !on) return null;
  return given({
    at: round(number(raw.at, 0, 0, seconds)),
    over: number(raw.over, null, 0.05, seconds),
    on: eye && look ? null : on,
    shot: eye && look ? null : oneOf(SHOT_NAMES, raw.shot, 'close'),
    angle: eye && look ? null : number(raw.angle, null, -180, 180),
    height: eye && look ? null : number(raw.height, null, -2, 8),
    closer: eye && look ? null : number(raw.closer, null, -1, 0.6),
    aside: eye && look ? null : number(raw.aside, null, -0.4, 0.4),
    eye: eye && look ? eye : null,
    look: eye && look ? look : null,
    lens: number(raw.lens, null, 14, 90),
  });
}

/**
 * A stage as the brain wrote it, made safe to draw: numbers in range, names from the lists, the camera in order and
 * from the first moment. `null` when there is no camera or nobody and nothing to look at: there is nothing to draw.
 */
export function normalizeStage(raw, { seconds = 30 } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const taken = new Set(['camera', 'down', 'away', 'rest', 'face', 'glasses', 'chest', 'hip', 'eyes', 'head', 'off']);
  const people = list(raw.people, STAGE.people).map((person) => normalizePerson(person, seconds, taken)).filter(Boolean);
  const things = list(raw.things, STAGE.things).map((thing) => normalizeThing(thing, seconds, taken)).filter(Boolean);
  leavePut(people, things);
  const known = new Set([...people.map((person) => person.id), ...things.map((thing) => thing.id).filter(Boolean)]);
  const camera = list(raw.camera, STAGE.shots)
    .map((shot) => normalizeShot(shot, seconds))
    .filter((shot) => shot && (!shot.on || known.has(shot.on)))
    .sort((a, b) => a.at - b.at);
  if (!camera.length || !(people.length || things.length)) return null;
  camera[0] = given({ ...camera[0], at: 0, over: null });
  const set = raw.set && typeof raw.set === 'object' ? raw.set : {};
  const kind = oneOf(['room', 'outside'], set.kind, 'room');
  return {
    set: given(
      kind === 'room'
        ? { kind, wall: colour(set.wall, '#E9DCCB'), floor: colour(set.floor, '#A5835F'), size: Array.isArray(set.size) && set.size.length === 3 && set.size.every(finite) ? set.size.map((n, i) => clamp(Math.abs(n), i === 1 ? 2 : 1.5, 40)) : [5, 2.8, 5] }
        : { kind, sky: colour(set.sky, '#8DDAFD'), ground: colour(set.ground, set.water === true ? '#1389B9' : '#9BA58A'), water: set.water === true || null, level: number(set.level, null, -30, 0) },
    ),
    people,
    things,
    camera,
    handheld: number(raw.handheld, 0.5, 0, 1),
  };
}

// ---- The canvas: triangles, nearest first ----

const LIGHT = unit([-0.48, 0.78, 0.39]);
const NEAR = 0.05;

export function newCanvas(width = STAGE.width, height = STAGE.height) {
  return { width, height, rgb: new Uint8Array(width * height * 3), depth: new Float32Array(width * height), eye: [0, 0, 0], F: [0, 0, -1], R: [1, 0, 0], U: [0, 1, 0], lens: height };
}

const paint = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const tint = (rgb, k) => rgb.map((n) => clamp(Math.round(n * k), 0, 255));

/** A point as the camera sees it: right, up and away from the lens. */
function seen(canvas, p) {
  const d = sub(p, canvas.eye);
  return [dot(d, canvas.R), dot(d, canvas.U), dot(d, canvas.F)];
}

/** Fills a triangle given in the camera's own axes. Behind the lens it is cut, never dropped: a floor stays under the actor. */
function triangle(canvas, a, b, c, r, g, bl) {
  const behind = (a[2] < NEAR ? 1 : 0) + (b[2] < NEAR ? 1 : 0) + (c[2] < NEAR ? 1 : 0);
  if (behind === 3) return;
  if (behind) {
    const kept = [];
    const ring = [a, b, c];
    for (let i = 0; i < 3; i++) {
      const p = ring[i];
      const q = ring[(i + 1) % 3];
      if (p[2] >= NEAR) kept.push(p);
      if (p[2] >= NEAR !== q[2] >= NEAR) kept.push(mix3(p, q, (NEAR - p[2]) / (q[2] - p[2])));
    }
    for (let i = 1; i + 1 < kept.length; i++) raster(canvas, kept[0], kept[i], kept[i + 1], r, g, bl);
    return;
  }
  raster(canvas, a, b, c, r, g, bl);
}

function raster(canvas, a, b, c, r, g, bl) {
  const { width: W, height: H, rgb, depth, lens } = canvas;
  const az = 1 / a[2];
  const bz = 1 / b[2];
  const cz = 1 / c[2];
  const ax = W / 2 + lens * a[0] * az;
  const ay = H / 2 - lens * a[1] * az;
  const bx = W / 2 + lens * b[0] * bz - ax;
  const by = H / 2 - lens * b[1] * bz - ay;
  const cx = W / 2 + lens * c[0] * cz - ax;
  const cy = H / 2 - lens * c[1] * cz - ay;
  const det = bx * cy - cx * by;
  if (Math.abs(det) < 1e-9) return;
  const top = Math.max(0, Math.ceil(ay + Math.min(0, by, cy)));
  const low = Math.min(H - 1, Math.floor(ay + Math.max(0, by, cy)));
  const left = Math.max(0, Math.ceil(ax + Math.min(0, bx, cx)));
  const right = Math.min(W - 1, Math.floor(ax + Math.max(0, bx, cx)));
  if (top > low || left > right) return;
  // u and v grow by a fixed step along a row: the part of the row inside the triangle is worked out, not searched.
  const du = cy / det;
  const dv = -by / det;
  for (let y = top; y <= low; y++) {
    const dy = y - ay;
    const u0 = (-ax * cy - dy * cx) / det;
    const v0 = (dy * bx + ax * by) / det;
    let from = left;
    let to = right;
    // u >= 0, v >= 0 and u + v <= 1
    if (du > 1e-12) from = Math.max(from, Math.ceil(-u0 / du - 1e-7));
    else if (du < -1e-12) to = Math.min(to, Math.floor(-u0 / du + 1e-7));
    else if (u0 < 0) continue;
    if (dv > 1e-12) from = Math.max(from, Math.ceil(-v0 / dv - 1e-7));
    else if (dv < -1e-12) to = Math.min(to, Math.floor(-v0 / dv + 1e-7));
    else if (v0 < 0) continue;
    const dw = du + dv;
    const w0 = 1 - u0 - v0;
    if (dw > 1e-12) to = Math.min(to, Math.floor(w0 / dw + 1e-7));
    else if (dw < -1e-12) from = Math.max(from, Math.ceil(w0 / dw - 1e-7));
    else if (w0 < 0) continue;
    if (from > to) continue;
    const step = (bz - az) * du + (cz - az) * dv;
    let z = az + (bz - az) * u0 + (cz - az) * v0 + step * from;
    let at = y * W + from;
    for (let x = from; x <= to; x++, at++, z += step) {
      if (z <= depth[at]) continue;
      depth[at] = z;
      const p = at * 3;
      rgb[p] = r;
      rgb[p + 1] = g;
      rgb[p + 2] = bl;
    }
  }
}

/** A face of a shape: lit from above the left shoulder, the same on both sides. */
function face(canvas, a, b, c, rgb, glow = false) {
  const n = cross(sub(b, a), sub(c, a));
  const size = long(n);
  if (size < 1e-9) return;
  let light = 1;
  if (!glow) {
    const side = dot(n, sub(canvas.eye, a)) < 0 ? -1 : 1;
    light = 0.72 + 0.32 * Math.max(0, (side * dot(n, LIGHT)) / size);
  }
  triangle(canvas, seen(canvas, a), seen(canvas, b), seen(canvas, c), Math.min(255, rgb[0] * light), Math.min(255, rgb[1] * light), Math.min(255, rgb[2] * light));
}

/** Where a shape stands and which way it looks: its middle and its three axes. */
const upright = (at, turn = 0) => {
  const a = (turn * Math.PI) / 180;
  return { at, X: [Math.cos(a), 0, -Math.sin(a)], Y: [0, 1, 0], Z: [Math.sin(a), 0, Math.cos(a)] };
};
const facing = (at, forward) => {
  const Z = unit(forward);
  const X = unit(cross(Math.abs(Z[1]) > 0.98 ? [0, 0, -1] : [0, 1, 0], Z));
  return { at, X, Y: cross(Z, X), Z };
};
const from = (frame, x, y, z) => [
  frame.at[0] + frame.X[0] * x + frame.Y[0] * y + frame.Z[0] * z,
  frame.at[1] + frame.X[1] * x + frame.Y[1] * y + frame.Z[1] * z,
  frame.at[2] + frame.X[2] * x + frame.Y[2] * y + frame.Z[2] * z,
];
const within = (frame, x, y, z) => ({ ...frame, at: from(frame, x, y, z) });

function box(canvas, frame, w, h, d, rgb, glow = false) {
  const p = [];
  for (let i = 0; i < 8; i++) p.push(from(frame, i & 1 ? w / 2 : -w / 2, i & 2 ? h / 2 : -h / 2, i & 4 ? d / 2 : -d / 2));
  for (const j of [1, 2, 4]) {
    const k = j === 4 ? 1 : j * 2;
    const m = k === 4 ? 1 : k * 2;
    for (const i of [0, j]) {
      face(canvas, p[i], p[i + k], p[i + m], rgb, glow);
      face(canvas, p[i + k + m], p[i + k], p[i + m], rgb, glow);
    }
  }
}

/** An egg of half sizes w, h and d, or a cone with its point up. Coarser the smaller it is drawn. */
function ball(canvas, frame, w, h, d, rgb, { cone = false, glow = false } = {}) {
  const away = dot(sub(frame.at, canvas.eye), canvas.F);
  if (away < -Math.max(w, h, d)) return;
  const wide = (canvas.lens * Math.max(w, h, d)) / Math.max(0.2, away);
  if (wide < 0.6) return;
  const rows = wide > 90 ? 12 : wide > 25 ? 9 : 6;
  const columns = rows * 2;
  let last = null;
  for (let i = 0; i <= rows; i++) {
    const a = (i * Math.PI) / rows;
    const r = cone ? 1 - i / rows : Math.sin(a);
    const y = cone ? (h * 2 * i) / rows - h : -h * Math.cos(a);
    const ring = [];
    for (let j = 0; j <= columns; j++) ring.push(from(frame, w * r * Math.cos((j * TAU) / columns), y, d * r * Math.sin((j * TAU) / columns)));
    if (last) {
      for (let j = 0; j < columns; j++) {
        face(canvas, last[j], ring[j], last[j + 1], rgb, glow);
        face(canvas, ring[j], last[j + 1], ring[j + 1], rgb, glow);
      }
    }
    last = ring;
  }
}

/** A round bar with round ends: every limb and every rail. */
function rod(canvas, a, b, r, rgb) {
  const d = sub(b, a);
  if (long(d) > 1e-6) {
    const { X, Y } = facing(a, d);
    const sides = 14;
    for (let i = 0; i < sides; i++) {
      const p = (i * TAU) / sides;
      const q = ((i + 1) * TAU) / sides;
      const u = add(times(X, r * Math.cos(p)), times(Y, r * Math.sin(p)));
      const v = add(times(X, r * Math.cos(q)), times(Y, r * Math.sin(q)));
      face(canvas, add(a, u), add(a, v), add(b, v), rgb);
      face(canvas, add(a, u), add(b, u), add(b, v), rgb);
    }
  }
  ball(canvas, upright(a), r, r, r, rgb);
  ball(canvas, upright(b), r, r, r, rgb);
}

// ---- The people: where every joint is at a moment ----

/** A body at rest, in the person's own axes. Only the left side is written: the right one mirrors it. */
function bodyOf(pose, seat) {
  if (pose === 'sit') {
    const s = seat ?? 0.46;
    return { hip: [0, s + 0.11, 0], chest: [0, s + 0.47, -0.02], head: [0, s + 0.79, 0.02], hand: [0.15, s + 0.19, 0.34], knee: [0.12, s + 0.08, 0.46], foot: [0.13, 0.05, 0.5] };
  }
  if (pose === 'recline') {
    const s = seat ?? 0.44;
    return { hip: [0, s + 0.2, 0.31], chest: [0, s + 0.5, -0.16], head: [0, s + 0.8, -0.17], hand: [0.3, s + 0.17, 0.46], knee: [0.12, s + 0.27, 0.8], foot: [0.16, s + 0.12, 1.26] };
  }
  return { hip: [0, 0.95, 0], chest: [0, 1.3, 0], head: [0, 1.61, 0.03], hand: [0.24, 0.755, 0.06], knee: [0.1, 0.5, 0.03], foot: [0.11, 0.05, 0.05] };
}

const mirrored = (p, side) => [p[0] * side, p[1], p[2]];
const sideOf = (hand) => (hand === 'left' ? 1 : -1);

/** The state a kind of move leaves behind: each one starts from where the last one arrived. */
function settled(person, kinds, t, start, blend, pick = () => true) {
  let now = start;
  for (const move of person.moves) {
    if (!kinds.includes(move.do) || !pick(move) || move.from > t) continue;
    now = blend(now, move, ease(t, move.from, move.to));
  }
  return now;
}

const there = (entry, t) => !entry.show || (t >= entry.show[0] && t < entry.show[1]);

/** Where a person stands, which way they are turned and how far they are into a walk. */
function rootOf(person, t) {
  const walk = settled(person, ['walk'], t, { at: person.at, going: 0, way: null }, (now, move, p) => {
    if (!Array.isArray(move.target)) return now;
    const goal = [move.target[0], person.at[1], move.target[2]];
    const way = Math.hypot(goal[0] - now.at[0], goal[2] - now.at[2]) > 0.05 ? (Math.atan2(goal[0] - now.at[0], goal[2] - now.at[2]) * 180) / Math.PI : now.way;
    return { at: mix3(now.at, goal, p), going: p > 0 && p < 1 ? Math.sin(Math.PI * p) : 0, way };
  });
  const turn = settled(person, ['turn', 'walk'], t, person.turn, (now, move, p) => {
    const goal = move.do === 'turn' ? (move.amount ?? now) : walk.way ?? now;
    const by = ((((goal - now) % 360) + 540) % 360) - 180;
    return now + by * (move.do === 'walk' ? Math.min(1, p * 4) : p);
  });
  return { at: walk.at, going: walk.going, turn };
}

/** The joints of everyone at a moment, in the axes of the set. Nobody's hand depends on the camera except to point at it. */
function castAt(stage, t, eye) {
  const cast = new Map();
  for (const person of stage.people) {
    if (!there(person, t)) continue;
    const root = rootOf(person, t);
    const frame = upright(root.at, root.turn);
    let body = bodyOf(person.pose, person.seat);
    body = settled(person, ['pose'], t, body, (now, move, p) => {
      const goal = POSES.includes(move.target) ? bodyOf(move.target, person.seat) : now;
      return Object.fromEntries(Object.keys(now).map((joint) => [joint, mix3(now[joint], goal[joint], p)]));
    });
    const lean = settled(person, ['lean'], t, 0, (now, move, p) => mix(now, clamp(move.amount ?? 0.12, -0.4, 0.5), p));
    const life = 0.006 * Math.sin(t * 1.9 + person.id.length);
    const chest = add(body.chest, [0, life - Math.abs(lean) * 0.12, lean * 0.62]);
    const head = add(body.head, [0.008 * Math.sin(t * 1.3), life * 1.3 - Math.abs(lean) * 0.24, lean]);
    cast.set(person.id, { person, frame, root, body, chest: from(frame, ...chest), head: from(frame, ...head), hip: from(frame, ...body.hip), hands: {}, asked: {}, held: Object.create(null) });
  }
  for (const one of cast.values()) handsOf(stage, cast, one, t, eye);
  for (const one of cast.values()) headOf(stage, cast, one, t, eye);
  return cast;
}

/** A place a move names: a person's head, a thing, the camera or a spot of the set. */
function placeOf(stage, cast, target, t, eye) {
  if (Array.isArray(target)) return target;
  if (target === 'camera') return eye;
  if (cast.has(target)) return cast.get(target).head;
  const thing = stage.things.find((entry) => entry.id === target);
  return thing ? middleOf(thing, t) : null;
}

/** From the shoulder to the hand, in metres: an arm goes no further. */
const ARM = 0.56;

function handsOf(stage, cast, one, t, eye) {
  const { person, frame, body, root } = one;
  for (const hand of HANDS) {
    const side = sideOf(hand);
    const shoulder = add(one.chest, times(frame.X, side * 0.19));
    const swing = root.going * 0.16 * Math.sin(t * 7.2) * side;
    const rest = from(frame, ...add(mirrored(body.hand, side), [0, Math.abs(swing) * 0.2, swing]));
    const spots = {
      rest,
      face: add(from(facing(one.head, frame.Z), side * 0.11, -0.03, 0.13), [0, 0, 0]),
      glasses: from(facing(one.head, frame.Z), side * 0.13, 0.04, 0.1),
      head: from(facing(one.head, frame.Z), side * 0.12, 0.15, 0.03),
      chest: add(one.chest, add(times(frame.X, side * 0.06), times(frame.Z, 0.19))),
      hip: add(one.hip, add(times(frame.X, side * 0.22), times(frame.Z, 0.05))),
    };
    const carried = add(one.chest, add(times(frame.X, side * 0.07), add(times(frame.Z, 0.31), [0, 0.02, 0])));
    let holds = null;
    const at = settled(person, ['reach', 'take', 'show', 'put'], t, rest, (now, move, p) => {
      let goal = rest;
      if (move.do === 'take') {
        goal = carried;
        holds = { thing: move.thing, since: move.from, toward: one.head };
      } else if (move.do === 'show') {
        const place = placeOf(stage, cast, move.target ?? 'camera', t, eye) ?? eye;
        const way = unit(sub(place, shoulder));
        goal = add(shoulder, add(times(way, 0.46), [0, 0.03, 0]));
        holds = { thing: move.thing ?? holds?.thing, since: holds?.since ?? move.from, toward: mix3(holds?.toward ?? one.head, place, p) };
      } else if (move.do === 'put') {
        goal = Array.isArray(move.target) ? move.target : rest;
        if (p >= 1) holds = null;
      } else {
        const place = (Object.hasOwn(spots, move.target) ? spots[move.target] : null) ?? placeOf(stage, cast, move.target, t, eye);
        if (place) goal = place;
      }
      return mix3(now, goal, p);
    }, (move) => (move.hand ?? 'right') === hand);
    // An arm has a length: a hand asked too far stops where the arm ends.
    const way = sub(at, shoulder);
    const reach = Math.min(long(way), ARM);
    one.asked[hand] = long(way);
    one.hands[hand] = add(shoulder, times(unit(way), reach));
    // What is held sits in front of the fingers and stands above them, so a hand never covers the screen it holds.
    if (holds?.thing) one.held[holds.thing] = { at: add(add(one.hands[hand], [0, 0.055, 0]), times(unit(sub(holds.toward, one.hands[hand])), 0.042)), toward: holds.toward };
  }
}

function headOf(stage, cast, one, t, eye) {
  const { person, frame } = one;
  const others = [...cast.keys()].filter((id) => id !== person.id);
  const first = others.length ? cast.get(others[0]).head : eye;
  const ahead = (target) => {
    if (target === 'down') return add(one.head, add(times(frame.Z, 0.5), [0, -0.42, 0]));
    if (target === 'away') return add(one.head, add(times(frame.Z, 0.6), times(frame.X, 0.7)));
    return placeOf(stage, cast, target, t, eye);
  };
  const looks = settled(person, ['look'], t, first, (now, move, p) => mix3(now, ahead(move.target ?? 'camera') ?? now, p));
  // A neck turns so far and no further: past it the eyes look at the edge of what they can reach.
  const local = sub(looks, one.head);
  const x = dot(local, frame.X);
  const z = dot(local, frame.Z);
  const flat = Math.hypot(x, z);
  let yaw = clamp(Math.atan2(x, z), -1.25, 1.25);
  let pitch = clamp(Math.atan2(local[1], Math.max(0.05, flat)), -0.62, 0.55);
  for (const move of person.moves) {
    if (t < move.from || t > move.to) continue;
    const p = (t - move.from) / Math.max(0.1, move.to - move.from);
    if (move.do === 'nod') pitch -= 0.17 * Math.sin(p * TAU * Math.max(1, Math.round((move.to - move.from) * 2))) * Math.sin(Math.PI * p);
    if (move.do === 'shake') yaw += 0.3 * Math.sin(p * TAU * Math.max(1, Math.round((move.to - move.from) * 2))) * Math.sin(Math.PI * p);
  }
  const forward = add(add(times(frame.X, Math.sin(yaw) * Math.cos(pitch)), times(frame.Z, Math.cos(yaw) * Math.cos(pitch))), [0, Math.sin(pitch), 0]);
  one.face = facing(one.head, forward);
}

// ---- The things on the set ----

const DEFAULT_SIZE = {
  box: [1, 1, 1], ball: [1, 1, 1], cone: [1, 1, 1], table: [1.2, 0.74, 0.7], counter: [1.8, 1, 0.6], chair: [0.45, 0.92, 0.46], sofa: [1.9, 0.82, 0.88],
  bed: [1.5, 0.52, 2], window: [1.2, 1.3, 0.05], door: [0.9, 2.05, 0.06], shelf: [1, 1.8, 0.3], plant: [0.5, 1, 0.5], lamp: [0.36, 1.5, 0.36],
  laptop: [0.34, 0.24, 0.24], phone: [0.078, 0.16, 0.012], screen: [1.1, 0.65, 0.05], mug: [0.085, 0.1, 0.085], plate: [0.26, 0.03, 0.26],
  bottle: [0.08, 0.28, 0.08], car: [1.8, 1.45, 4.3], tree: [2.2, 4, 2.2], picture: [0.6, 0.8, 0.03],
};
const DEFAULT_COLOUR = {
  box: '#8FA1AB', ball: '#8FA1AB', cone: '#8FA1AB', rod: '#AAC2CB', table: '#B07A4C', counter: '#7C5A44', chair: '#8A5A3C', sofa: '#6F7F8C', bed: '#DAD3C6',
  window: '#F3E9D6', door: '#8C6A4B', shelf: '#93704F', plant: '#3F7D5A', lamp: '#F2D7A0', laptop: '#94A2B9', phone: '#14182B', screen: '#1A1E2C', mug: '#E8E2D6',
  plate: '#F4EEE2', bottle: '#3D6B57', car: '#B23A48', tree: '#4E7F52', picture: '#B8643F',
};
/** These hang in the air at their middle; everything else stands on the spot it is given. */
const HUNG = new Set(['box', 'ball', 'cone', 'window', 'phone', 'picture', 'screen']);

const sizeOf = (thing) => (Array.isArray(thing.size) ? thing.size : DEFAULT_SIZE[thing.kind].map((n) => n * (thing.size ?? 1)));

/** Where a thing is and how it is turned at a moment, by its own moves. */
function thingAt(thing, t) {
  let at = thing.at;
  let turn = thing.turn ?? 0;
  for (const move of thing.moves ?? []) {
    if (move.from > t) break;
    const p = ease(t, move.from, move.to);
    if (move.at) at = mix3(at, move.at, p);
    if (move.turn !== undefined) turn = mix(turn, move.turn, p);
  }
  return { at, turn };
}

function middleOf(thing, t) {
  if (thing.kind === 'rod') return mix3(thing.from, thing.to, 0.5);
  const { at } = thingAt(thing, t);
  return HUNG.has(thing.kind) ? at : add(at, [0, sizeOf(thing)[1] / 2, 0]);
}

function drawThing(canvas, thing, t, held) {
  const rgb = paint(thing.color ?? DEFAULT_COLOUR[thing.kind]);
  if (thing.kind === 'rod') {
    rod(canvas, thing.from, thing.to, thing.thick, rgb);
    return;
  }
  const { at, turn } = thingAt(thing, t);
  const f = held ? facing(held.at, sub(held.toward, held.at)) : upright(at, turn);
  const [w, h, d] = sizeOf(thing);
  const lit = paint(thing.screen ?? (thing.kind === 'screen' || thing.kind === 'laptop' ? '#E8ECFF' : '#FFFFFF'));
  const legs = (top, thick, tall) => {
    for (const x of [-1, 1]) for (const z of [-1, 1]) box(canvas, within(f, x * (w / 2 - thick), tall / 2, z * (d / 2 - thick)), thick, tall, thick, tint(rgb, 0.8));
    return top;
  };
  switch (thing.kind) {
    case 'box': return box(canvas, f, w, h, d, rgb);
    case 'ball': return ball(canvas, f, w / 2, h / 2, d / 2, rgb);
    case 'cone': return ball(canvas, f, w / 2, h / 2, d / 2, rgb, { cone: true });
    case 'counter': box(canvas, within(f, 0, h / 2, 0), w, h, d, rgb); return box(canvas, within(f, 0, h, 0), w + 0.06, 0.04, d + 0.06, tint(rgb, 1.35));
    case 'table': legs(h, 0.06, h - 0.02); return box(canvas, within(f, 0, h - 0.02, 0), w, 0.045, d, rgb);
    case 'chair': legs(h, 0.04, h * 0.5); box(canvas, within(f, 0, h * 0.5, 0), w, 0.05, d, rgb); return box(canvas, within(f, 0, h * 0.76, -d / 2 + 0.02), w, h * 0.46, 0.04, rgb);
    case 'sofa':
      box(canvas, within(f, 0, h * 0.26, 0), w, h * 0.5, d, rgb);
      box(canvas, within(f, 0, h * 0.7, -d * 0.38), w, h * 0.6, d * 0.24, tint(rgb, 0.92));
      for (const x of [-1, 1]) box(canvas, within(f, x * (w / 2 - 0.09), h * 0.42, 0), 0.18, h * 0.62, d, tint(rgb, 0.86));
      return undefined;
    case 'bed':
      box(canvas, within(f, 0, h * 0.4, 0), w, h * 0.7, d, rgb);
      box(canvas, within(f, 0, h * 0.95, -d * 0.36), w * 0.8, 0.13, 0.36, tint(rgb, 1.2));
      return box(canvas, within(f, 0, h * 1.05, -d / 2 - 0.03), w, h * 1.3, 0.06, tint(rgb, 0.6));
    case 'window':
      box(canvas, f, w, h, d * 0.5, paint(thing.screen ?? '#FFFFFF'), true);
      for (const x of [-1, 0, 1]) box(canvas, within(f, x * w * 0.5, 0, d * 0.4), 0.06, h + 0.06, d, rgb);
      for (const y of [-1, 1]) box(canvas, within(f, 0, y * h * 0.5, d * 0.4), w + 0.06, 0.06, d, rgb);
      return undefined;
    case 'door': box(canvas, within(f, 0, h / 2, 0), w, h, d, rgb); return ball(canvas, within(f, w * 0.4, h * 0.48, d), 0.03, 0.03, 0.03, paint('#D9B25F'));
    case 'shelf':
      for (let i = 0; i <= 4; i++) box(canvas, within(f, 0, (h * i) / 4, 0), w, 0.03, d, rgb);
      for (const x of [-1, 1]) box(canvas, within(f, (x * w) / 2, h / 2, 0), 0.03, h, d, rgb);
      for (let i = 0; i < 4; i++) for (let j = 0; j < 5; j++) box(canvas, within(f, w * (-0.38 + j * 0.17), (h * i) / 4 + 0.13, 0), 0.07, 0.2 + 0.03 * ((i + j) % 3), d * 0.7, paint(['#A8574A', '#48708A', '#C79A4B', '#5F7F63', '#74607F'][(i * 2 + j) % 5]));
      return undefined;
    case 'plant':
      ball(canvas, within(f, 0, h * 0.14, 0), w * 0.26, h * 0.15, d * 0.26, paint('#B5714B'));
      for (let i = 0; i < 7; i++) ball(canvas, within(f, w * 0.26 * Math.cos(i * 2.4), h * (0.45 + 0.07 * i), d * 0.26 * Math.sin(i * 2.4)), w * 0.24, h * 0.13, d * 0.24, tint(rgb, 0.86 + 0.05 * i));
      return undefined;
    case 'lamp':
      rod(canvas, from(f, 0, 0.02, 0), from(f, 0, h * 0.8, 0), 0.012, paint('#5A4A3C'));
      ball(canvas, within(f, 0, 0.02, 0), w * 0.35, 0.02, d * 0.35, paint('#5A4A3C'));
      return ball(canvas, within(f, 0, h * 0.88, 0), w / 2, h * 0.12, d / 2, rgb, { cone: true, glow: true });
    case 'laptop': {
      box(canvas, within(f, 0, 0.012, 0), w, 0.018, d, rgb);
      const lid = facing(from(f, 0, h * 0.5 + 0.01, -d / 2 - h * 0.13), add(times(f.Z, 1), times(f.Y, 0.28)));
      box(canvas, lid, w, h, 0.012, tint(rgb, 0.9));
      return box(canvas, within(lid, 0, 0, 0.008), w * 0.93, h * 0.89, 0.002, lit, true);
    }
    case 'phone': box(canvas, f, w, h, d, rgb); return box(canvas, within(f, 0, 0, d * 0.55), w * 0.9, h * 0.93, d * 0.1, lit, true);
    case 'screen': box(canvas, f, w, h, d, rgb); return box(canvas, within(f, 0, 0, d * 0.55), w * 0.95, h * 0.92, d * 0.1, lit, true);
    case 'mug': ball(canvas, within(f, 0, h * 0.5, 0), w / 2, h * 0.52, d / 2, rgb); return ball(canvas, within(f, w * 0.55, h * 0.5, 0), w * 0.2, h * 0.28, d * 0.1, rgb);
    case 'plate': ball(canvas, within(f, 0, h * 0.4, 0), w / 2, h / 2, d / 2, rgb); return ball(canvas, within(f, 0, h * 0.9, 0), w * 0.3, h * 0.8, d * 0.3, paint(thing.screen ?? '#D98B3A'));
    case 'bottle': ball(canvas, within(f, 0, h * 0.36, 0), w / 2, h * 0.36, d / 2, rgb); return rod(canvas, from(f, 0, h * 0.6, 0), from(f, 0, h * 0.95, 0), w * 0.18, rgb);
    case 'car':
      box(canvas, within(f, 0, h * 0.42, 0), w, h * 0.45, d, rgb);
      box(canvas, within(f, 0, h * 0.8, -d * 0.04), w * 0.88, h * 0.36, d * 0.5, tint(paint('#9FB6C4'), 0.9));
      for (const x of [-1, 1]) for (const z of [-1, 1]) ball(canvas, within(f, x * w * 0.46, h * 0.22, z * d * 0.31), 0.12, h * 0.22, h * 0.22, paint('#1E2129'));
      return undefined;
    case 'tree':
      rod(canvas, from(f, 0, 0, 0), from(f, 0, h * 0.5, 0), w * 0.06, paint('#7A5A3E'));
      for (let i = 0; i < 5; i++) ball(canvas, within(f, w * 0.22 * Math.cos(i * 1.7), h * (0.55 + 0.09 * i), d * 0.22 * Math.sin(i * 1.7)), w * 0.36, h * 0.17, d * 0.36, tint(rgb, 0.88 + 0.06 * i));
      return undefined;
    case 'picture': box(canvas, f, w, h, d, tint(rgb, 0.7)); return box(canvas, within(f, 0, 0, d * 0.55), w * 0.86, h * 0.88, d * 0.1, rgb);
    default: return undefined;
  }
}

// ---- A person, drawn ----

/** The bend of an arm: the elbow goes down and out, as far as the two bones ask. */
function elbowOf(shoulder, hand, frame, side) {
  const way = sub(hand, shoulder);
  const half = long(way) / 2;
  const bend = Math.sqrt(Math.max(0, 0.285 ** 2 - half ** 2));
  const axis = unit(way);
  let out = add(times(frame.X, side * 0.55), [0, -1, 0]);
  out = unit(sub(out, times(axis, dot(out, axis))));
  return add(mix3(shoulder, hand, 0.5), times(out, bend));
}

/** A head this near the lens is left out: what someone holds in their hands is then seen from their own eyes. */
const IN_HEAD = 0.34;

/** What a head is drawn with that has to fit in the picture: the middle of each ball in the face, and its half sizes. */
const SKULL = [[0, 0, 0], [0.12, 0.158, 0.119]];
const HAIR_ON = [[0, 0.073, -0.04], [0.131, 0.122, 0.128]];
const HAIR_DOWN = [[0, -0.05, -0.075], [0.158, 0.24, 0.11]];
const HAT_ON = [[0, 0.11, -0.01], [0.142, 0.1, 0.142]];

function drawPerson(canvas, one, t, talking) {
  const { person, frame, chest, head, hip, body, root } = one;
  const skin = paint(person.skin);
  const top = paint(person.top);
  const bottom = paint(person.bottom);
  const hair = paint(person.hair_color);
  const shoe = person.shoes === 'bare' ? skin : paint(person.shoes);
  // The trousers reach the waist, so the top ends in a straight edge over them.
  ball(canvas, within({ ...frame, at: hip }, 0, 0.02, 0), 0.158, 0.135, 0.15, bottom);
  rod(canvas, mix3(hip, chest, 0.4), chest, 0.15, top);
  rod(canvas, add(chest, times(frame.X, -0.14)), add(chest, times(frame.X, 0.14)), 0.1, tint(top, 1.12));
  // A skirt ends under the knee and a dress at the ankle; over somebody who sits it lies on the legs and hangs from the knees.
  const cloth = person.legs === 'skirt' || person.legs === 'dress';
  if (cloth) {
    const hem = from(frame, 0, ...mix3(body.knee, body.foot, person.legs === 'dress' ? 0.92 : 0.25).slice(1));
    const seated = body.knee[2] > 0.2;
    const waist = seated ? from(frame, 0, body.knee[1], body.knee[2]) : add(hip, [0, 0.02, 0]);
    if (seated) for (const x of [-0.1, 0, 0.1]) rod(canvas, add(hip, times(frame.X, x)), add(waist, times(frame.X, x * 1.4)), 0.115, bottom);
    for (let x = -3; x <= 3; x++) rod(canvas, add(waist, times(frame.X, x * (seated ? 0.052 : 0.028))), add(hem, add(times(frame.X, x * 0.082), times(frame.Z, 0.04 - 0.004 * x * x))), 0.088, tint(bottom, x % 2 ? 0.96 : 1.03));
  }
  for (const side of [1, -1]) {
    const step = root.going * Math.sin(t * 7.2) * side;
    const thigh = add(hip, times(frame.X, side * 0.092));
    const knee = add(from(frame, ...mirrored(body.knee, side)), add(times(frame.Z, step * 0.2), [0, Math.max(0, step) * 0.06, 0]));
    const foot = add(from(frame, ...mirrored(body.foot, side)), add(times(frame.Z, step * 0.32), [0, Math.max(0, step) * 0.05, 0]));
    rod(canvas, thigh, knee, 0.094, bottom);
    if (person.legs === 'short') rod(canvas, mix3(thigh, knee, 0.86), knee, 0.09, skin);
    rod(canvas, knee, foot, 0.07, person.legs === 'long' ? bottom : skin);
    const flat = Math.abs(foot[1] - knee[1]) < 0.25;
    ball(canvas, { ...frame, at: add(foot, flat ? [0, 0.06, 0] : times(frame.Z, 0.07)) }, 0.05, flat ? 0.11 : 0.045, flat ? 0.05 : 0.12, shoe);
  }
  for (const hand of HANDS) {
    const side = sideOf(hand);
    const shoulder = add(chest, times(frame.X, side * 0.19));
    const elbow = elbowOf(shoulder, one.hands[hand], frame, side);
    const longSleeve = person.sleeves === 'long';
    rod(canvas, shoulder, elbow, longSleeve ? 0.064 : 0.052, longSleeve ? top : skin);
    if (!longSleeve) rod(canvas, shoulder, mix3(shoulder, elbow, 0.45), 0.076, tint(top, 1.05));
    const wrist = mix3(elbow, one.hands[hand], 0.82);
    rod(canvas, elbow, wrist, longSleeve ? 0.05 : 0.042, longSleeve ? top : skin);
    rod(canvas, wrist, one.hands[hand], 0.034, skin);
    ball(canvas, upright(one.hands[hand]), 0.046, 0.056, 0.042, tint(skin, 1.06));
  }
  if (long(sub(canvas.eye, head)) < IN_HEAD) return;
  rod(canvas, add(chest, [0, 0.06, 0]), head, 0.066, skin);
  const f = one.face;
  const smile = settled(person, ['smile'], t, 0.15, (now, move, p) => mix(now, clamp(move.amount ?? 1, 0, 1), p));
  const brows = settled(person, ['brows'], t, 0, (now, move, p) => mix(now, clamp(move.amount ?? 1, -1, 1), p));
  const blink = 1 - 0.95 * Math.max(0, Math.cos(2.3 * t + person.id.charCodeAt(0))) ** 140;
  ball(canvas, f, ...SKULL[1], skin);
  if (person.hair !== 'bald') {
    ball(canvas, within(f, ...HAIR_ON[0]), ...HAIR_ON[1], hair);
    if (person.hair === 'curly') for (let i = -3; i <= 3; i++) ball(canvas, within(f, i * 0.034, 0.142 - 0.005 * i * i, 0.035), 0.046, 0.05, 0.056, tint(hair, 1.05 + 0.02 * i));
    if (person.hair === 'long') {
      ball(canvas, within(f, ...HAIR_DOWN[0]), ...HAIR_DOWN[1], hair);
      for (const x of [-1, 1]) ball(canvas, within(f, x * 0.113, -0.06, 0.015), 0.034, 0.17, 0.05, hair);
    }
    if (person.hair === 'bun') ball(canvas, within(f, 0.03, 0.18, -0.075), 0.078, 0.07, 0.074, tint(hair, 1.1));
  }
  if (person.beard) ball(canvas, within(f, 0, -0.095, 0.036), 0.09, 0.075, 0.086, tint(hair, 1.1));
  if (person.hat) {
    ball(canvas, within(f, ...HAT_ON[0]), ...HAT_ON[1], paint(person.hat));
    ball(canvas, within(f, 0, 0.075, 0.13), 0.1, 0.012, 0.08, tint(paint(person.hat), 0.85));
  }
  for (const x of [-1, 1]) {
    ball(canvas, within(f, x * 0.118, 0, 0), 0.02, 0.036, 0.018, skin);
    rod(canvas, from(f, x * 0.026, 0.052 + 0.014 * brows, 0.111), from(f, x * 0.074, 0.05 + 0.018 * brows, 0.094), 0.0055, hair);
    ball(canvas, within(f, x * 0.047, 0.018, 0.107), 0.022, 0.0135 * blink, 0.009, paint('#FFF6E2'));
    ball(canvas, within(f, x * 0.047, 0.018, 0.114), 0.0085, 0.0105 * blink, 0.005, paint('#142238'));
  }
  ball(canvas, within(f, 0, -0.017, 0.117), 0.017, 0.021, 0.022, tint(skin, 0.86));
  const open = talking ? 0.25 + 0.75 * Math.abs(Math.sin(t * 15.5) * Math.cos(t * 6.1 + 1)) : 0;
  const lips = paint('#7B3338');
  ball(canvas, within(f, 0, -0.068, 0.108), 0.028 + 0.006 * smile, 0.004 + 0.015 * open, 0.009, lips);
  for (const x of [-1, 1]) rod(canvas, from(f, x * 0.022, -0.068, 0.11), from(f, x * 0.043, -0.068 + 0.017 * smile, 0.101), 0.0034, lips);
  const glasses = settled(person, ['glasses'], t, person.glasses === 'eyes' ? 0 : person.glasses === 'head' ? 1 : 2, (now, move, p) => mix(now, { eyes: 0, head: 1, off: 2 }[move.target] ?? now, p));
  if (glasses < 1.5) {
    const up = clamp(glasses, 0, 1);
    for (const x of [-1, 1]) {
      const g = within(f, x * 0.052, 0.02 + 0.115 * up, 0.128 - 0.045 * up);
      ball(canvas, g, 0.047, 0.034, 0.012, paint('#151D31'));
      rod(canvas, from(g, x * 0.042, 0.008, 0), from(f, x * 0.118, 0.022 + 0.05 * up, 0), 0.005, paint('#151D31'));
    }
    rod(canvas, from(f, -0.02, 0.03 + 0.115 * up, 0.13 - 0.045 * up), from(f, 0.02, 0.03 + 0.115 * up, 0.13 - 0.045 * up), 0.006, paint('#151D31'));
  }
}

// ---- The camera ----

/** Degrees off a face the camera stands when a shot gives no angle: three quarters of it, from the viewer's side. */
const QUARTER = 38;
const yaw = (way) => (Math.atan2(way[0], way[2]) * 180) / Math.PI;

/**
 * Where the camera stands around whoever a shot is on, in degrees of the set (0: the viewer's side). With an `angle`, that
 * many from their chest. Without one, where three quarters of their face is seen from the viewer's side, wherever they
 * look while the shot lasts: two people who face each other would otherwise talk with the back of the head to the camera.
 * That one is worked out once for a shot and stays: a camera does not swing about because a head turns.
 */
const SIDES = new WeakMap();
function sideFor(stage, shot, one) {
  if (Number.isFinite(shot.angle)) return yaw(one.frame.Z) + shot.angle;
  if (!SIDES.has(stage)) SIDES.set(stage, new Map());
  const known = SIDES.get(stage);
  if (!known.has(shot)) {
    const starts = shot.at + (shot.over ?? 0);
    const ends = Math.max(starts + 0.5, stage.camera[stage.camera.indexOf(shot) + 1]?.at ?? starts + 2);
    const faces = [0.1, 0.3, 0.5, 0.7, 0.9].map((p) => castAt(stage, mix(starts, ends, p), [0, 1.4, 3]).get(shot.on)).filter(Boolean).map((seen) => yaw(seen.face.Z));
    const [low, high] = [Math.min(0, ...faces), Math.max(0, ...faces)];
    // Looks to one side: three quarters of the farthest one. To both sides: halfway, so neither turns into the back of a head.
    const side = low < -QUARTER && high > QUARTER ? (low + high) / 2 : high > -low ? Math.max(0, high - QUARTER) : Math.min(0, low + QUARTER);
    known.set(shot, clamp(side, -75, 75));
  }
  return known.get(shot);
}

/** What a shot frames at a moment: where the lens is, where it points and how long it is. */
function framing(stage, shot, t, cast) {
  const lens = shot.lens ?? 32;
  if (shot.eye) return { eye: shot.eye, look: shot.look, lens };
  const kind = SHOTS[shot.shot];
  const tall = kind.tall * (1 - (shot.closer ?? 0));
  const away = (tall * lens) / 36;
  const one = cast.get(shot.on);
  let middle;
  let forward;
  let up = 0;
  if (one) {
    forward = one.frame.Z;
    if (kind.part === 'body') {
      middle = mix3(one.head, from(one.frame, 0, one.body.foot[1], one.body.foot[2]), 0.5);
    } else if (kind.part === 'thighs') {
      middle = mix3(one.head, from(one.frame, 0, one.body.knee[1], one.body.knee[2]), 0.45);
    } else {
      middle = one.head;
      up = (HEAD_UP[shot.shot] ?? 0) * tall;
    }
  } else {
    const thing = stage.things.find((entry) => entry.id === shot.on);
    let held = null;
    for (const person of cast.values()) if (thing?.id && person.held[thing.id]) held = person.held[thing.id];
    middle = held ? held.at : thing ? middleOf(thing, t) : [0, 1.2, 0];
    forward = held ? unit(sub(held.toward, held.at)) : thing && thing.kind !== 'rod' ? upright([0, 0, 0], thingAt(thing, t).turn).Z : [0, 0, 1];
  }
  const a = ((one ? sideFor(stage, shot, one) : yaw(forward) + (shot.angle ?? 0)) * Math.PI) / 180;
  const way = [Math.sin(a), one ? 0 : clamp(forward[1], -0.8, 0.8), Math.cos(a)];
  const right = [Math.cos(a), 0, -Math.sin(a)];
  const look = add(middle, add([0, -up, 0], times(right, (shot.aside ?? 0) * tall * (9 / 16))));
  return { eye: add(look, add(times(unit(way), away), [0, shot.height ?? (one ? 0.06 : 0.02), 0])), look, lens };
}

/** The camera at a moment: a shot without `over` is a cut, one with it is a move that starts there and lasts that long. */
function cameraAt(stage, t) {
  const shots = stage.camera.filter((shot) => shot.at <= t + 1e-6);
  // A hand or a look may follow the camera, and the camera may follow a hand: the first shot's place stands in.
  let cast = castAt(stage, t, [0, 1.4, 3]);
  let view = framing(stage, shots[0], t, cast);
  for (const shot of shots.slice(1)) {
    const next = framing(stage, shot, t, cast);
    const p = shot.over ? ease(t, shot.at, shot.at + shot.over) : 1;
    view = { eye: mix3(view.eye, next.eye, p), look: mix3(view.look, next.look, p), lens: mix(view.lens, next.lens, p) };
  }
  cast = castAt(stage, t, view.eye);
  const k = stage.handheld;
  const near = clamp(long(sub(view.look, view.eye)) / 1.2, 0.35, 1.6) * k;
  const eye = add(view.eye, [0.013 * near * (Math.sin(1.7 * t) + 0.5 * Math.sin(3.1 * t + 1)), 0.012 * near * Math.sin(0.9 * t + 0.6), 0.02 * near * Math.sin(0.71 * t)]);
  const look = add(view.look, [0.009 * near * Math.sin(2 * t), 0.008 * near * Math.sin(1.5 * t), 0]);
  const F = unit(sub(look, eye));
  let R = unit(cross(F, [0, 1, 0]));
  let U = cross(R, F);
  const roll = 0.016 * k * Math.sin(1.45 * t);
  const old = R;
  R = add(times(R, Math.cos(roll)), times(U, Math.sin(roll)));
  U = sub(times(U, Math.cos(roll)), times(old, Math.sin(roll)));
  return { eye, F, R, U, lens: view.lens, cast };
}

/** What is behind everything: the sky and the ground or the water, or nothing when a room has walls. */
function backdrop(canvas, stage, t) {
  const { width: W, height: H, rgb, F, R, U, lens } = canvas;
  canvas.depth.fill(0);
  if (stage.set.kind === 'room') {
    const wall = tint(paint(stage.set.wall), 0.9);
    for (let i = 0; i < rgb.length; i += 3) {
      rgb[i] = wall[0];
      rgb[i + 1] = wall[1];
      rgb[i + 2] = wall[2];
    }
    return;
  }
  const sky = paint(stage.set.sky);
  const ground = paint(stage.set.ground);
  const shine = tint(ground, 1.6).map((n) => Math.min(255, n + 40));
  for (let y = 0; y < H; y++) {
    const v = (H / 2 - y) / lens;
    for (let x = 0; x < W; x++) {
      const u = (x - W / 2) / lens;
      const h = F[1] + U[1] * v + R[1] * u;
      const at = (y * W + x) * 3;
      let c = ground;
      let k = 1;
      if (h > 0) {
        c = sky;
        k = 1 + 0.12 * Math.max(0, 1 - h * 3);
      } else if (stage.set.water) {
        k = 1 + 0.18 * Math.min(1, -h * 4);
        if (Math.sin(700 * h + Math.sin(x * 0.07 + t * 3) + 0.7 * Math.sin(x * 0.13)) > 0.84 && Math.sin(x * 0.041 + y * 0.08 + t) > 0.15) c = shine;
      } else k = 0.9 + 0.2 * Math.min(1, -h * 2);
      rgb[at] = Math.min(255, c[0] * k);
      rgb[at + 1] = Math.min(255, c[1] * k);
      rgb[at + 2] = Math.min(255, c[2] * k);
    }
  }
}

/** The walls and the floor of a room, each drawn only from the side it is seen from. */
function room(canvas, set) {
  const [w, h, d] = set.size;
  const wall = paint(set.wall);
  const floor = paint(set.floor);
  const sheet = (a, b, c, e, normal, rgb) => {
    if (dot(sub(canvas.eye, a), normal) <= 0) return;
    face(canvas, a, b, c, rgb);
    face(canvas, a, c, e, rgb);
  };
  const [x, z] = [w / 2, d / 2];
  sheet([-x, 0, -z], [x, 0, -z], [x, 0, z], [-x, 0, z], [0, 1, 0], floor);
  sheet([-x, h, -z], [x, h, -z], [x, h, z], [-x, h, z], [0, -1, 0], tint(wall, 1.06));
  sheet([-x, 0, -z], [x, 0, -z], [x, h, -z], [-x, h, -z], [0, 0, 1], wall);
  sheet([-x, 0, z], [x, 0, z], [x, h, z], [-x, h, z], [0, 0, -1], tint(wall, 0.97));
  sheet([-x, 0, -z], [-x, 0, z], [-x, h, z], [-x, h, -z], [1, 0, 0], tint(wall, 0.93));
  sheet([x, 0, -z], [x, 0, z], [x, h, z], [x, h, -z], [-1, 0, 0], tint(wall, 0.93));
}

const speaking = (lines, id, t) => lines.some((line) => line.who === id && t >= line.from && t < line.to);

/**
 * One moment of the stage, on a canvas. `lines` are the script's (`{ who, from, to }`): whoever has the word moves
 * their mouth. Returns the canvas, its pixels as red, green and blue bytes in `rgb`.
 */
export function drawStage(stage, t, { lines = [], canvas = newCanvas() } = {}) {
  const view = cameraAt(stage, t);
  Object.assign(canvas, { eye: view.eye, F: view.F, R: view.R, U: view.U, lens: (canvas.height * view.lens) / 36 });
  backdrop(canvas, stage, t);
  if (stage.set.kind === 'room') room(canvas, stage.set);
  const held = new Map();
  for (const one of view.cast.values()) for (const [id, place] of Object.entries(one.held)) held.set(id, place);
  for (const thing of stage.things) if (there(thing, t)) drawThing(canvas, thing, t, thing.id ? held.get(thing.id) : null);
  for (const one of view.cast.values()) drawPerson(canvas, one, t, speaking(lines, one.person.id, t));
  return canvas;
}

/** Where a point of the set falls on the picture, as shares of its width and height, or null behind the lens. */
function onPicture(view, p, width = STAGE.width, height = STAGE.height) {
  const lens = (height * view.lens) / 36;
  const d = sub(p, view.eye);
  const away = dot(d, view.F);
  if (away < NEAR) return null;
  return { x: 0.5 + (lens * dot(d, view.R)) / away / width, y: 0.5 - (lens * dot(d, view.U)) / away / height, away };
}

/** The shot on screen at a moment: the last one that has started. */
const shotAt = (stage, t) => stage.camera.findLast((shot) => shot.at <= t + 1e-6) ?? stage.camera[0];

/** How far somebody's face is turned to the camera: 1 straight at it, 0 in profile, less than 0 away from it. */
const facingIt = (view, one) => dot(one.face.Z, unit(sub(view.eye, one.head)));

/** How a person is seen at a moment: `face` (their lips can be read), `side` (an ear and half a mouth), `back`, or `out` of the picture; with where their mouth and their forehead fall. */
function seenAt(stage, id, t) {
  const view = cameraAt(stage, t);
  const one = view.cast.get(id);
  if (!one) return { how: 'out', mouth: null, brow: null };
  const head = onPicture(view, one.head);
  if (!head || head.x < 0.04 || head.x > 0.96 || head.y < 0.02 || head.y > 0.98) return { how: 'out', mouth: null, brow: null };
  const mouth = onPicture(view, add(one.head, add(times(one.face.Y, -0.068), times(one.face.Z, 0.1))));
  const brow = onPicture(view, add(one.head, times(one.face.Y, 0.09)));
  const facing = facingIt(view, one);
  return { how: facing < 0.1 ? 'back' : facing < 0.36 ? 'side' : 'face', mouth, brow };
}

/** The share of a head past the side of the picture from which it is a head cut in two, and not a lock of hair out of it; and the one from which it is not in the picture. */
const HEAD_CUT = 0.1;
const HEAD_OUT = 0.95;

/**
 * How much of a head is past the sides of the picture at a moment (0 to 1 of its width, hair and hat included), and how
 * many metres further back the camera would have it whole.
 */
function headPast(view, { person, face: f }) {
  const balls = [SKULL, ...(person.hair === 'bald' ? [] : [HAIR_ON]), ...(person.hair === 'long' ? [HAIR_DOWN] : []), ...(person.hat ? [HAT_ON] : [])];
  // Metres to the right of what the camera points at, and how far away: the middle of each ball and half of what it takes.
  const sides = balls.map(([at, [w, h, d]]) => {
    const p = sub(from(f, ...at), view.eye);
    const half = Math.hypot(w * dot(f.X, view.R), h * dot(f.Y, view.R), d * dot(f.Z, view.R));
    return { from: dot(p, view.R) - half, to: dot(p, view.R) + half, away: dot(p, view.F) };
  });
  // Half of what the picture shows across, for each metre away.
  const half = (STAGE.width / STAGE.height) * (18 / view.lens);
  const [left, right] = [Math.min(...sides.map((one) => one.from / one.away)), Math.max(...sides.map((one) => one.to / one.away))];
  const past = Math.max(0, -half - left) + Math.max(0, right - half);
  return { share: past / (right - left), back: Math.max(...sides.map((one) => Math.max(-one.from, one.to) / half - one.away)) };
}

/**
 * The shots whose picture cuts the head of somebody it shows at a side, from its start to its end: who only walks in or
 * out of it is whole in some moment. In a shot on somebody that is them alone, since who stands beside them may well be
 * half out; in one placed by hand it is everybody seen from the front or the side. `{ at, shot, ids, back }`.
 */
function cutHeads(stage, seconds) {
  return stage.camera.flatMap((shot, index) => {
    const starts = Math.min(shot.at + (shot.over ?? 0), seconds);
    const ends = stage.camera[index + 1]?.at ?? seconds;
    if (ends - starts < 0.2) return [];
    const views = [0.1, 0.5, 0.9].map((p) => cameraAt(stage, mix(starts, ends, p)));
    const cut = stage.people.map(({ id }) => id).filter((id) => (shot.eye || shot.on === id) && views.every((view) => {
      const one = view.cast.get(id);
      const head = one && onPicture(view, one.head);
      if (!head || head.y < 0 || head.y > 1 || facingIt(view, one) < 0.1) return false;
      const { share } = headPast(view, one);
      return share > HEAD_CUT && share < HEAD_OUT;
    }));
    return cut.length ? [{ at: starts, shot, ids: cut, back: Math.max(...views.flatMap((view) => cut.map((id) => headPast(view, view.cast.get(id)).back))) }] : [];
  });
}

/** How low the lowest chin falls in the picture at a moment (0 to 1), of whoever is seen from the front or the side; 0 with nobody. */
export function chinAt(stage, t) {
  const view = cameraAt(stage, t);
  return Math.max(0, ...[...view.cast].filter(([id]) => ['face', 'side'].includes(seenAt(stage, id, t).how)).map(([, one]) => onPicture(view, add(one.head, times(one.face.Y, -0.158)))?.y ?? 0));
}

/** Whether a person's lips are in the picture while they say a line: at its start, its middle or its end. */
export const onCamera = (stage, line) => [line.from + 0.05, (line.from + line.to) / 2, line.to - 0.05].some((t) => ['face', 'side'].includes(seenAt(stage, line.who, Math.max(0, t)).how));

/**
 * The camera as the video model is told it, in order: `{ at, to, cut, on, shot, seen, whole }`. A shot with no `over` is a cut (the
 * first one opens the video); one with `over` is a move from the shot before it. The size of a shot given by hand (`eye`
 * and `look`) is worked out from how much of a person it shows.
 */
export function cameraWork(stage, seconds) {
  return stage.camera.map((shot, index) => {
    const view = cameraAt({ ...stage, handheld: 0 }, Math.min(seconds, shot.at + (shot.over ?? 0) + 0.001));
    let size = shot.shot ?? null;
    let on = shot.on ?? null;
    if (!size) {
      // By hand: the person or thing nearest to where it looks, and the size of shot that shows as much of the set.
      const near = [...view.cast.values()].map((one) => ({ id: one.person.id, off: long(sub(one.head, shot.look)) })).sort((a, b) => a.off - b.off)[0];
      on = near && near.off < 1.6 ? near.id : null;
      const tall = (long(sub(shot.look, shot.eye)) * 36) / view.lens;
      size = SHOT_NAMES.reduce((best, name) => (Math.abs(Math.log(SHOTS[name].tall / tall)) < Math.abs(Math.log(SHOTS[best].tall / tall)) ? name : best), 'medium');
    }
    // Everybody whose head is in the picture once the camera is there: a shot of two is told as a shot of two.
    const at = Math.min(seconds - 0.02, shot.at + (shot.over ?? 0) + 0.02);
    const seen = stage.people.map((entry) => entry.id).filter((id) => seenAt(stage, id, at).how !== 'out');
    // Whether they are seen down to their feet: two people behind a counter are a wide shot too, and never whole.
    const there = cameraAt({ ...stage, handheld: 0 }, at);
    const whole = seen.every((id) => {
      const one = there.cast.get(id);
      const foot = one && onPicture(there, from(one.frame, 0, one.body.foot[1], one.body.foot[2]));
      return Boolean(foot) && foot.y < 1;
    });
    return { at: shot.at, to: round(shot.at + (shot.over ?? 0)), cut: index > 0 && !shot.over, on, shot: size, seen, whole };
  });
}

/** The moments worth a picture: the start, the middle of each line and the end of each camera move. */
export function stageMoments(stage, lines, seconds, most = 12) {
  const at = new Set([0]);
  for (const line of lines) at.add(round((line.from + line.to) / 2));
  for (const shot of stage.camera) at.add(round(Math.min(seconds - 0.05, shot.at + (shot.over ?? 0.05))));
  at.add(round(Math.max(0, seconds - 0.3)));
  const sorted = [...at].sort((a, b) => a - b).filter((t, i, all) => !i || t - all[i - 1] > 0.35);
  if (sorted.length <= most) return sorted;
  return Array.from({ length: most }, (_, i) => sorted[Math.round((i * (sorted.length - 1)) / (most - 1))]);
}

/** How far past the end of an arm a place may be and still look touched: a hand has a size, and so has what it takes. */
const NEAR_ENOUGH = 0.15;
/** Two chests nearer than this are one inside the other. */
const APART = 0.3;

/** Whether a moment shows something besides the walls or the sky: drawn small twice, with and without what is on the set. */
function empty(stage, t) {
  const small = () => newCanvas(90, 160);
  const [whole, bare] = [drawStage(stage, t, { canvas: small() }), drawStage({ ...stage, people: [], things: [], camera: [cameraNow(stage, t)] }, t, { canvas: small() })];
  return whole.rgb.every((value, at) => value === bare.rgb[at]);
}

/** The camera at a moment as a shot placed by hand, before the hand that holds it shakes. */
const cameraNow = (stage, t) => {
  const view = cameraAt({ ...stage, handheld: 0 }, t);
  return { at: 0, eye: view.eye, look: add(view.eye, view.F), lens: view.lens };
};

/** Hands sent where their arm does not reach: `{ at, id, hand, far }`, `far` the metres from the shoulder. */
function farHands(stage, seconds) {
  const out = [];
  for (const person of stage.people) {
    for (const move of person.moves) {
      const thing = move.do === 'take' ? stage.things.find((entry) => entry.id && entry.id === move.thing) : null;
      if (!thing && !((move.do === 'reach' || move.do === 'put') && move.target && move.target !== 'camera')) continue;
      const at = clamp(move.to, 0, Math.max(0, seconds - 0.05));
      const { cast } = cameraAt(stage, at);
      const one = cast.get(person.id);
      if (!one) continue;
      const hand = move.hand ?? 'right';
      const shoulder = add(one.chest, times(one.frame.X, sideOf(hand) * 0.19));
      // What is taken is measured from where it lies, or from the hand of whoever has it, just before.
      const before = thing ? cameraAt(stage, Math.max(0, move.from - 0.01)).cast : null;
      const place = thing ? ([...before.values()].map((other) => other.held[thing.id]?.at).find(Boolean) ?? middleOf(thing, move.from)) : null;
      const far = place ? long(sub(place, shoulder)) : one.asked[hand];
      if (far > ARM + NEAR_ENOUGH) out.push({ at, id: person.id, hand, far });
    }
  }
  return out;
}

/**
 * What the drawing shows wrong, measured on it: someone the camera is on who talks out of the picture, from behind, with
 * their forehead cut or their mouth under the captions, a head cut by a side of the picture for a whole shot, a hand sent
 * further than its arm, two people one inside the other, a camera inside a head, a shot with nobody and nothing in it. A
 * line said over a picture of somebody or something else is heard off camera on purpose, and is no fault.
 * `{ code, at, id, text }`.
 *
 * Kept for the last sketches looked at: measuring one takes tens of milliseconds, and the page asks for all of them again
 * every time it is read.
 */
export function stageFaults(stage, lines, seconds) {
  const key = JSON.stringify([stage, lines.map(({ who, from, to }) => [who, from, to]), seconds]);
  const known = measured.get(key) ?? measureFaults(stage, lines, seconds);
  measured.delete(key);
  measured.set(key, known);
  if (measured.size > 40) measured.delete(measured.keys().next().value);
  return known;
}

const measured = new Map();

function measureFaults(stage, lines, seconds) {
  const found = [];
  const say = (code, at, id, text, more = {}) => found.push({ code, at: round(at), id, text, ...more });
  for (const line of lines) {
    if (!stage.people.some((entry) => entry.id === line.who)) continue;
    const told = new Set();
    for (const t of [line.from + 0.05, (line.from + line.to) / 2, line.to - 0.05]) {
      if (t < 0 || t >= seconds) continue;
      const shot = shotAt(stage, t);
      const theirs = shot.on === line.who;
      const { how, mouth, brow } = seenAt(stage, line.who, t);
      const shown = how === 'face' || how === 'side';
      const once = (code, text, more) => {
        if (told.has(code)) return;
        told.add(code);
        say(code, t, line.who, text, more);
      };
      if (how === 'out' && (theirs || (shot.eye && !onCamera(stage, line)))) once('speaker-out', `${line.who} talks at ${t.toFixed(1)} s and their face is out of the picture. Frame them, or put the camera on whoever listens.`);
      if (how === 'back' && theirs) once('speaker-behind', `${line.who} talks at ${t.toFixed(1)} s with their back to the camera: the lips cannot be seen. Turn them, or change the "angle" of that shot.`);
      // Two people who face each other are seen from the side in a shot of both, and that is fine; a shot of the one who talks is for their face.
      if (how === 'side' && theirs) once('speaker-side', `${line.who} talks at ${t.toFixed(1)} s and is seen from the side: the lips hardly show. ${Number.isFinite(shot.angle) ? 'Leave "angle" out of that shot: the camera then takes three quarters of the face.' : 'They look away while they say it: have them look at someone, or at a point nearer to the camera.'}`, { soft: true });
      if (shown && (theirs || shot.eye) && (!brow || brow.y < 0 || brow.x < 0 || brow.x > 1)) once('head-cut', `At ${t.toFixed(1)} s the picture cuts ${line.who}'s head above the eyes: use a wider shot, or point the camera higher.`);
      if (shown && mouth && mouth.y > CAPTION_LINE - 0.02 && (theirs || shot.eye)) once('mouth-under-captions', `At ${t.toFixed(1)} s the captions would cover ${line.who}'s mouth: raise their face in the picture (a wider shot, or point the camera lower).`);
    }
  }
  for (const { at, shot, ids, back } of cutHeads(stage, seconds)) {
    const whose = ids.length === 1 ? `${ids[0]}'s head` : `the heads of ${ids.slice(0, -1).join(', ')} and ${ids.at(-1)}`;
    const far = Math.ceil((long(sub(shot.look ?? [0, 0, 0], shot.eye ?? [0, 0, 0])) + back) * 10 + 0.5) / 10;
    say('head-aside', at, ids[0], `At ${at.toFixed(1)} s the side of the picture cuts ${whose}. ${shot.eye ? `Place the camera further back, with "eye" ${far} m from "look", or bring them nearer to the middle.` : 'Use less "aside" in that shot, or a wider one.'}`);
  }
  for (const { at, id, hand, far } of farHands(stage, seconds)) say('hand-short', at, id, `${id}'s ${hand} hand cannot get there at ${at.toFixed(1)} s: it is ${far.toFixed(2)} m from the shoulder and an arm is ${ARM} m. Bring them nearer.`);
  for (const [index, shot] of stage.camera.entries()) {
    const at = Math.min(shot.at + (shot.over ?? 0) + 0.02, (stage.camera[index + 1]?.at ?? seconds) - 0.02);
    if (at >= shot.at && at < seconds && empty(stage, at)) say('empty-shot', at, null, `The shot that starts at ${shot.at.toFixed(1)} s shows nobody and nothing. Point the camera at someone.`);
  }
  const inside = new Set();
  const together = new Set();
  for (let t = 0; t < seconds; t += 0.5) {
    const shot = shotAt(stage, t);
    const view = cameraAt(stage, t);
    const all = [...view.cast.values()];
    for (const [index, one] of all.entries()) {
      for (const other of all.slice(index + 1)) {
        const pair = `${one.person.id} ${other.person.id}`;
        if (together.has(pair) || long(sub(one.chest, other.chest)) >= APART) continue;
        together.add(pair);
        say('people-overlap', t, one.person.id, `At ${t.toFixed(1)} s ${one.person.id} and ${other.person.id} are one inside the other. Put them at least 0.55 m apart.`);
      }
    }
    for (const one of view.cast.values()) {
      const held = shot.on && one.held[shot.on];
      if (held || inside.has(one.person.id) || long(sub(view.eye, one.head)) >= IN_HEAD) continue;
      inside.add(one.person.id);
      say('camera-in-head', t, one.person.id, `At ${t.toFixed(1)} s the camera is inside ${one.person.id}'s head, so there is no face to see. Move it away, or use a wider shot.`);
    }
  }
  return found.sort((a, b) => a.at - b.at);
}
