import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'openads-stage-test-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
after(() => rmSync(dir, { recursive: true, force: true }));

const { JOINTS, MOVES, POSES, SHAPES, SHOT_NAMES, STAGE, THING_KINDS, WORN_ON, cameraWork, chinAt, drawStage, newCanvas, normalizeStage, onCamera, stageFaults, stageMoments, stageNotes } = await import('../server/stage.mjs');

const SECONDS = 6;
/** Somebody alone in a room, looked at from the front; `change` is laid over it. */
const stageOf = (change = {}, seconds = SECONDS) => normalizeStage({ set: { kind: 'room' }, people: [{ id: 'ana', at: [0, 0, 0] }], camera: [{ at: 0, on: 'ana', shot: 'wide' }], handheld: 0, ...change }, { seconds });
/** One moment drawn small: the picture is the same at any size, and a test is not a film. */
const shot = (stage, t = 0, options = {}) => Buffer.from(drawStage(stage, t, { canvas: newCanvas(108, 192), ...options }).rgb);
/** How many points of the picture are not the same in both. */
const apart = (one, other) => {
  let count = 0;
  for (let at = 0; at < one.length; at += 3) if (one[at] !== other[at] || one[at + 1] !== other[at + 1] || one[at + 2] !== other[at + 2]) count += 1;
  return count;
};
const codes = (stage, lines = [], seconds = SECONDS) => stageFaults(stage, lines, seconds).map((fault) => fault.code);
const talks = (who = 'ana', from = 0, to = 3) => ({ who, from, to });
const guide = () => JSON.parse(/```json\n([\s\S]*?)\n```/.exec(readFileSync(fileURLToPath(new URL('../agent/guides/films.md', import.meta.url)), 'utf8'))[1]).hooks[0];

// ---------------------------------------------------------------- everything the guide offers can be drawn

test('every kind of thing the brain may put on the set is seen', () => {
  const look = { people: [], camera: [{ at: 0, eye: [0, 1.6, 4], look: [0, 0.6, 0] }] };
  const bare = shot(stageOf({ ...look, things: [{ kind: 'box', at: [0, 0, 50] }] }));
  const seen = new Set();
  for (const kind of THING_KINDS) {
    const things = [kind === 'rod' ? { kind, from: [-1, 1, 0], to: [1, 1, 0], thick: 0.1 } : { kind, at: [0, 0.4, 0], size: 1.5 }];
    const picture = shot(stageOf({ ...look, things }));
    assert.ok(apart(picture, bare) > 5, kind);
    seen.add(picture.toString('base64'));
  }
  assert.equal(seen.size, THING_KINDS.length, 'and none is drawn as another');
});

test('every pose, hair, garment and extra changes how a person is drawn', () => {
  const looks = [...POSES.slice(1).map((pose) => ({ pose })), ...['curly', 'long', 'bun', 'bald'].map((hair) => ({ hair })), { legs: 'short' }, { legs: 'skirt' }, { legs: 'dress' }, { legs: 'skirt', pose: 'sit' }, { legs: 'dress', pose: 'sit' }, { sleeves: 'long' }, { shoes: 'bare' }, { hat: '#FF0000' }, { beard: true, hair_color: '#FFFFFF' }, { glasses: 'eyes' }, { glasses: 'head' }, { skin: '#111111' }, { top: '#FF0000' }, { bottom: '#FF0000' }, { turn: 90 }, { at: [0.5, 0, 0] }];
  for (const look of looks) {
    const view = { camera: [['glasses', 'beard', 'hair'].some((name) => name in look) ? { at: 0, on: 'ana', shot: 'face' } : { at: 0, eye: [0, 1.2, 2.8], look: [0, 0.9, 0] }] };
    assert.ok(apart(shot(stageOf({ ...view, people: [{ id: 'ana', at: [0, 0, 0], ...look }] })), shot(stageOf(view))) > 3, JSON.stringify(look));
  }
});

test('every move is seen while it is made or after it', () => {
  const extra = {
    look: { target: 'away' }, reach: { hand: 'right', target: 'head' }, take: { thing: 'cup' }, show: { thing: 'cup', target: 'camera' }, put: { target: [0.2, 1, 0.4] }, glasses: { target: 'eyes' }, lean: { amount: 0.3 }, turn: { amount: 90 },
    walk: { target: [1, 0, 0] }, pose: { target: 'sit' }, smile: { amount: 1 }, brows: { amount: 1 }, nod: {}, shake: {},
  };
  assert.deepEqual(Object.keys(extra).sort(), [...MOVES].sort(), 'a new move needs a line here');
  for (const move of MOVES) {
    const close = ['smile', 'brows', 'look', 'nod', 'shake', 'glasses'].includes(move);
    const set = { things: [{ id: 'cup', kind: 'mug', at: [0.2, 1.1, 0.4], size: 2 }], camera: [{ at: 0, eye: close ? [0, 1.6, 0.8] : [0, 1.2, 3], look: close ? [0, 1.6, 0] : [0, 1.1, 0] }] };
    const still = stageOf(set);
    const moving = stageOf({ ...set, people: [{ id: 'ana', at: [0, 0, 0], moves: [{ from: 1, to: 2, do: move, ...extra[move] }] }] });
    assert.equal(apart(shot(still, 0.9), shot(moving, 0.9)), 0, `${move} has not started`);
    assert.ok([1.3, 1.5, 1.7, 2.5].some((t) => apart(shot(still, t), shot(moving, t)) > 2), move);
  }
});

test('the shots go from the closest to the widest: each shows its person smaller than the one before', () => {
  // `insert` is for a thing in somebody's hand: that near a head there is no face to see, and it is a fault.
  assert.equal(SHOT_NAMES[0], 'insert');
  assert.ok(codes(stageOf({ camera: [{ at: 0, on: 'ana', shot: 'insert' }] })).includes('camera-in-head'));
  let before = Infinity;
  for (const name of SHOT_NAMES.slice(1)) {
    // On a field of one pure green, everything else is her.
    const picture = shot(stageOf({ camera: [{ at: 0, on: 'ana', shot: name }], set: { kind: 'outside', sky: '#00FF00', ground: '#00FF00' } }));
    let size = 0;
    for (let at = 0; at < picture.length; at += 3) if (picture[at] || picture[at + 2]) size += 1;
    assert.ok(size > 0 && size < before, `${name}: ${size} after ${before}`);
    before = size;
  }
});

test('the same moment is the same picture, on a new canvas or on one drawn on before', () => {
  const hook = guide();
  const stage = normalizeStage(hook.stage, { seconds: hook.seconds });
  const canvas = newCanvas(108, 192);
  for (const t of [0, 5, 14.5]) drawStage(stage, t, { lines: hook.lines, canvas });
  assert.equal(apart(Buffer.from(drawStage(stage, 9.5, { lines: hook.lines, canvas }).rgb), shot(stage, 9.5, { lines: hook.lines })), 0, 'threads share the frames of a sketch between them');
  const whole = drawStage(stage, 0, { lines: hook.lines });
  assert.equal(whole.rgb.length, STAGE.width * STAGE.height * 3, 'as large as the film model is sent');
});

test('whoever has the word moves their mouth, and nobody else', () => {
  const stage = stageOf({ camera: [{ at: 0, on: 'ana', shot: 'face' }] });
  const quiet = shot(stage, 1);
  assert.ok(apart(shot(stage, 1, { lines: [talks()] }), quiet) > 0);
  assert.equal(apart(shot(stage, 1, { lines: [talks('leo')] }), quiet), 0);
  assert.equal(apart(shot(stage, 1, { lines: [talks('ana', 2, 3)] }), quiet), 0);
});

test('a thing is where the hand that took it is, stays where it is put, and is only there in its seconds', () => {
  const view = { camera: [{ at: 0, eye: [0, 1.2, 3], look: [0, 1.1, 0] }] };
  const cup = { id: 'cup', kind: 'box', at: [0.4, 1, 0.3], size: 0.12, color: '#00FF00' };
  /** Where the green cup is on the picture: the middle of its points. */
  const middle = (stage, t) => {
    const picture = shot(stage, t);
    const found = [];
    for (let at = 0; at < picture.length; at += 3) if (picture[at] === 0 && picture[at + 1] > 100 && picture[at + 2] === 0) found.push([(at / 3) % 108, Math.floor(at / 3 / 108)]);
    return found.length ? [0, 1].map((axis) => found.reduce((sum, point) => sum + point[axis], 0) / found.length) : null;
  };
  const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const moves = [{ from: 1, to: 1.5, do: 'take', hand: 'left', thing: 'cup' }, { from: 3, to: 4, do: 'put', hand: 'left', target: [0.4, 1, 0.3] }];
  const stage = stageOf({ ...view, things: [cup], people: [{ id: 'ana', at: [0, 0, 0], moves }] });
  assert.ok(far(middle(stage, 0.5), middle(stage, 2)) > 4, 'taken');
  assert.ok(far(middle(stage, 0.5), middle(stage, 5)) < 1, 'put back');
  const there = stageOf({ ...view, things: [{ ...cup, show: [2, 3] }] });
  assert.deepEqual([middle(there, 1), middle(there, 3.5)], [null, null]);
  assert.ok(middle(there, 2.5));
  const slides = stageOf({ ...view, things: [{ ...cup, moves: [{ from: 1, to: 2, at: [-0.4, 1, 0.3] }] }] });
  assert.ok(middle(slides, 0)[0] > middle(slides, 1.5)[0] && middle(slides, 1.5)[0] > middle(slides, 3)[0]);
});

// ---------------------------------------------------------------- what the brain draws itself, from the script

const RED = '#FF0000';
/** The points of a picture as red as something made here: how many, their middle and how far they go, in points of a picture of 108 by 192. */
const redOf = (stage, t = 0, options = {}) => {
  const picture = shot(stage, t, options);
  const found = [];
  for (let at = 0; at < picture.length; at += 3) if (picture[at] > 150 && picture[at + 1] < 12 && picture[at + 2] < 12) found.push([(at / 3) % 108, Math.floor(at / 3 / 108)]);
  const of = (axis, pick) => pick(...found.map((point) => point[axis]));
  return found.length ? { size: found.length, x: found.reduce((sum, [x]) => sum + x, 0) / found.length, y: found.reduce((sum, [, y]) => sum + y, 0) / found.length, left: of(0, Math.min), right: of(0, Math.max), top: of(1, Math.min), low: of(1, Math.max), points: found } : { size: 0, points: [] };
};
/** Something made of one part (or of a few), alone in front of a camera that stands still. */
const alone = (parts, more = {}) => stageOf({ people: [], made: { it: [parts].flat().map((part) => ({ color: RED, ...part })) }, things: [{ kind: 'it', at: [0, 1, 0] }], camera: [{ at: 0, eye: [0, 1, 4], look: [0, 1, 0] }], ...more });
const SHAPE = {
  box: { size: [0.8, 0.5, 0.3] }, ball: { size: 0.7 }, cone: { size: [0.7, 0.9, 0.7] }, rod: { from: [-0.4, 0, 0], to: [0.4, 0.4, 0], thick: 0.1 }, tube: { from: [-0.4, 0, 0], to: [0.4, 0.4, 0], thick: 0.1 },
  spun: { outline: [[0, -0.3], [0.4, -0.1], [0.1, 0.3], [0.3, 0.5]] }, sheet: { outline: [[-0.4, -0.4], [0.4, -0.4], [0, 0], [0.4, 0.4], [-0.4, 0.4]] },
};

test('every shape the brain may make a thing of is drawn, and none as another', () => {
  assert.deepEqual(Object.keys(SHAPE), SHAPES, 'a new shape needs a line here');
  const seen = new Set();
  for (const shape of SHAPES) {
    const stage = alone({ shape, ...SHAPE[shape] });
    assert.ok(redOf(stage).size > 60, shape);
    seen.add(shot(stage).toString('base64'));
  }
  assert.equal(seen.size, SHAPES.length);
  // A sheet turns inwards where its outline does: the bite of this one is empty.
  const bite = redOf(alone({ shape: 'sheet', ...SHAPE.sheet }));
  const [middle, right] = [54, Math.round((bite.right + 54) / 2)];
  assert.ok(bite.points.some(([x, y]) => x === middle - 6 && y === 96) && !bite.points.some(([x, y]) => x === right && y === 96), 'the bite of a K');
});

test('a part is turned, repeated, mirrored, left open and lit as it says', () => {
  const box = { shape: 'box', size: [0.1, 0.8, 0.05] };
  const straight = redOf(alone(box));
  const left = redOf(alone({ ...box, turn: [0, 0, 40] }));
  assert.ok(left.right - left.left > straight.right - straight.left + 8, 'leaned');
  const top = (points) => points.points.filter(([, y]) => y === points.top).reduce((sum, [x], _, all) => sum + x / all.length, 0);
  assert.ok(top(left) < left.x - 3, 'its top goes to the left of the picture');
  assert.ok(redOf(alone({ ...box, turn: [70, 0, 0] })).size < straight.size * 0.75, 'leaned to the front it is seen shorter');
  assert.ok(redOf(alone({ ...box, size: [0.8, 0.4, 0.02], turn: 80 })).size < redOf(alone({ ...box, size: [0.8, 0.4, 0.02] })).size / 2, 'one number is round, as everywhere');

  const pair = redOf(alone({ ...box, at: [0.5, 0, 0], turn: [0, 0, 20], mirror: true }));
  assert.ok(Math.abs(pair.x - 53.5) < 1.5, 'the same on both sides of the middle');
  assert.ok(!pair.points.some(([x]) => Math.abs(x - 54) < 5) && pair.size > straight.size * 1.6);

  const row = redOf(alone({ ...box, at: [-0.6, 0, 0], times: 4, step: [0.4, 0, 0] }));
  assert.equal(new Set(row.points.filter(([, y]) => y === 96).map(([x]) => Math.round(x / 6))).size >= 4, true, 'four in a row');
  assert.ok(row.size > straight.size * 3 && row.size < straight.size * 5);

  const ring = (more) => redOf(alone({ shape: 'box', size: [0.12, 0.12, 0.12], at: [0, 0, 0.6], around: 12, ...more }));
  assert.ok(ring().right - ring().left > 30, 'all the way round');
  // Open to the front: what stands in the middle is seen, and with the ring closed the front ones are over it.
  const behind = (more) => redOf(alone([{ shape: 'ball', size: 0.3, color: RED }, { shape: 'box', size: [0.3, 0.5, 0.02], at: [0, 0, 0.6], around: 10, color: '#0000FF', ...more }]));
  assert.ok(behind({}).size < behind({ between: [60, 300] }).size / 3);

  const vase = { shape: 'spun', outline: [[0.4, -0.4], [0.4, 0.4]] };
  const inside = (more) => redOf(alone([{ shape: 'ball', size: 0.4 }, { ...vase, color: '#0000FF', ...more }]));
  assert.equal(inside({}).size, 0, 'closed all round');
  assert.ok(inside({ arc: [70, 290] }).size > 50, 'open at the front');
  assert.ok(redOf(alone({ ...vase, deep: 0.3 }, { camera: [{ at: 0, eye: [4, 1, 0], look: [0, 1, 0] }] })).size < redOf(alone(vase, { camera: [{ at: 0, eye: [4, 1, 0], look: [0, 1, 0] }] })).size * 0.5, 'flatter from front to back');

  const lit = (glow) => shot(alone({ shape: 'box', size: [2, 2, 0.1], color: '#808080', glow }))[(96 * 108 + 54) * 3];
  assert.equal(lit(true), 128);
  assert.ok(lit(false) < 128);
});

test('what it made stands, moves, comes and goes as any other thing, and its own name goes before ours', () => {
  const [near, far] = [redOf(alone({ shape: 'ball', size: 0.4 })), redOf(alone({ shape: 'ball', size: 0.4 }, { things: [{ kind: 'it', at: [0.6, 1, 0], size: 2 }] }))];
  assert.ok(far.x > near.x + 15 && far.size > near.size * 3);
  const moving = alone({ shape: 'ball', size: 0.4 }, { things: [{ id: 'one', kind: 'it', at: [-0.6, 1, 0], show: [0, 4], moves: [{ from: 1, to: 2, at: [0.6, 1, 0] }] }], camera: [{ at: 0, eye: [0, 1, 4], look: [0, 1, 0] }, { at: 3, on: 'one', shot: 'close' }] });
  assert.ok(redOf(moving, 0.5).x < 45 && redOf(moving, 2.5).x > 62);
  assert.ok(Math.abs(redOf(moving, 3.5).x - 53.5) < 2, 'and the camera goes to its middle');
  assert.equal(redOf(moving, 4.5).size, 0);
  const chair = stageOf({ people: [], made: { chair: [{ shape: 'ball', size: 0.5, color: RED }] }, things: [{ kind: 'chair', at: [0, 1, 0], color: '#00FF00' }], camera: [{ at: 0, eye: [0, 1, 4], look: [0, 1, 0] }] });
  assert.ok(redOf(chair).size > 100, 'who draws their own chair wants theirs');
  assert.equal(chair.things[0].color, undefined, 'in its own colours');
});

test('somebody wears what was made for them, wherever it is worn, and it goes where they go', () => {
  const face = { camera: [{ at: 0, eye: [0, 1, 4], look: [0, 0.9, 0], lens: 34 }] };
  const wearing = (on, person = {}, made = { shape: 'ball', size: 0.34 }) => stageOf({ ...face, made: { it: [{ color: RED, ...made }] }, people: [{ id: 'ana', at: [0, 0, 0], wears: [{ made: 'it', on }], ...person }] });
  const at = Object.fromEntries(WORN_ON.map((on) => [on, redOf(wearing(on))]));
  for (const [on, points] of Object.entries(at)) assert.ok(points.size > 20, on);
  for (const [above, below] of [['head', 'neck'], ['neck', 'chest'], ['chest', 'hips'], ['hips', 'left-leg'], ['left-leg', 'left-shin'], ['left-arm', 'left-hand']]) assert.ok(at[above].y < at[below].y, `${above} over ${below}`);
  for (const limb of ['arm', 'forearm', 'hand', 'leg', 'shin', 'foot']) assert.ok(at[`left-${limb}`].x > at[`right-${limb}`].x + 3, `their left ${limb} is at the right of the picture`);
  // Along the limb, from its lower end up: a cuff halfway up a forearm is between the hand and the elbow.
  const cuff = redOf(stageOf({ ...face, made: { it: [{ shape: 'ball', size: 0.16, color: RED }] }, people: [{ id: 'ana', at: [0, 0, 0], wears: [{ made: 'it', on: 'left-forearm', at: [0, 0.14, 0] }] }] }));
  assert.ok(cuff.y < at['left-hand'].y - 2 && cuff.y > at['left-arm'].y - 2);

  const goes = (on, move, person) => {
    const stage = wearing(on, { ...person, moves: [{ from: 1, to: 2, ...move }] });
    return [redOf(stage, 0.5), redOf(stage, 3)];
  };
  const [before, after] = goes('head', { do: 'walk', target: [0.5, 0, 0] });
  assert.ok(after.x > before.x + 10, 'with who walks');
  const [low, high] = goes('left-hand', { do: 'reach', hand: 'left', target: [0.35, 1.6, 0.3] });
  assert.ok(high.y < low.y - 20, 'with the hand that goes up');
  const [front, back] = goes('chest', { do: 'turn', amount: 180 }, { wears: [{ made: 'it', on: 'chest', at: [0, 0, 0.2] }] });
  assert.ok(front.size > 60 && back.size < front.size / 3, 'and it is behind them when they turn');
  const while_ = wearing('head', { wears: [{ made: 'it', on: 'head', show: [2, 3] }] });
  assert.deepEqual([redOf(while_, 1).size, redOf(while_, 2.5).size > 20, redOf(while_, 4).size], [0, true, 0]);
  const [one, two] = [1, 2].map((size) => redOf(wearing('head', { wears: [{ made: 'it', on: 'head', size }] })).size);
  assert.ok(two > one * 2.5);
});

test('what it made is taken, held and put down like a cup', () => {
  const stage = stageOf({ camera: [{ at: 0, eye: [0, 1.2, 3], look: [0, 1.1, 0] }], made: { pumpkin: [{ shape: 'ball', size: 0.16, color: RED }] }, things: [{ id: 'p', kind: 'pumpkin', at: [0.4, 1, 0.3] }], people: [{ id: 'ana', at: [0, 0, 0], moves: [{ from: 1, to: 1.5, do: 'take', hand: 'left', thing: 'p' }, { from: 3, to: 4, do: 'put', hand: 'left', target: [0.1, 0.8, 0.4] }] }] });
  const [lies, held, left] = [0.5, 2, 5].map((t) => redOf(stage, t));
  assert.ok(held.y < lies.y - 4 && held.x < lies.x - 4, 'at the chest');
  assert.ok(left.y > held.y + 8, 'and where it was put');
  assert.deepEqual(stage.things[0].moves, [{ from: 4, to: 4, at: [0.1, 0.8, 0.4] }]);
});

test('a pose of its own puts a body where it says, and no bone is longer than it is', () => {
  const view = { camera: [{ at: 0, eye: [0, 1, 4], look: [0, 0.9, 0], lens: 34 }], made: { it: [{ shape: 'ball', size: 0.3, color: RED }] } };
  const poses = { kneel: { hip: [0, 0.5, 0], left_knee: [0.12, 0.06, 0.1], left_foot: [0.12, 0.08, -0.34], right_knee: [-0.12, 0.06, 0.1], right_foot: [-0.12, 0.08, -0.34] }, kick: { left_foot: [0.5, 1.2, 0.5] }, far: { hip: [0, 1, 0], chest: [0, 3, 0], head: [0, 3, 3], left_foot: [3, 0, 0] } };
  const on = (what, person) => redOf(stageOf({ ...view, poses, people: [{ id: 'ana', at: [0, 0, 0], wears: [{ made: 'it', on: what }], ...person }] }), person.t ?? 0);
  assert.ok(on('head', { pose: 'kneel' }).y > on('head', {}).y + 15, 'on their knees the head is lower');
  assert.ok(on('left-foot', { pose: 'kick' }).y < on('left-foot', {}).y - 30, 'and a foot goes up');
  assert.ok(Math.abs(on('right-foot', { pose: 'kick' }).y - on('right-foot', {}).y) < 3, 'the other one stays');
  // What asks for more than a body has: the head stays within a neck of the chest, and the foot within a leg of the hip.
  const [chest, head, foot] = ['chest', 'head', 'left-foot'].map((what) => on(what, { pose: 'far' }));
  assert.ok(chest.y - head.y < 25 && foot.right - 54 < 54, JSON.stringify([chest.y, head.y, foot.right]));
  const gets = { moves: [{ from: 1, to: 2, do: 'pose', target: 'kneel' }] };
  const [stands, between, knelt] = [0.5, 1.5, 3].map((t) => on('head', { ...gets, t }).y);
  assert.ok(stands < between && between < knelt && Math.abs(knelt - on('head', { pose: 'kneel' }).y) < 2, 'little by little');
  assert.equal(stageOf({ people: [{ id: 'ana', pose: 'flying' }] }).people[0].pose, 'stand');
  assert.equal(JOINTS.length, 9);
});

test('somebody tall is tall from the floor up, somebody broad is broad, and both still fit what they do', () => {
  const field = { set: { kind: 'outside', sky: '#00FF00', ground: '#00FF00' }, camera: [{ at: 0, eye: [0, 1, 5], look: [0, 1, 0] }] };
  const size = (person) => {
    const picture = shot(stageOf({ ...field, people: [{ id: 'ana', at: [0, 0, 0], ...person }] }));
    const found = [];
    for (let at = 0; at < picture.length; at += 3) if (picture[at] || picture[at + 2]) found.push([(at / 3) % 108, Math.floor(at / 3 / 108)]);
    const [xs, ys] = [0, 1].map((axis) => found.map((point) => point[axis]));
    return { wide: Math.max(...xs) - Math.min(...xs), top: Math.min(...ys), low: Math.max(...ys) };
  };
  const [usual, tall, small, broad] = [{}, { tall: 2.1 }, { tall: 1.2 }, { wide: 1.5 }].map(size);
  assert.ok(tall.top < usual.top - 6 && small.top > usual.top + 12);
  for (const one of [tall, small, broad]) assert.ok(Math.abs(one.low - usual.low) <= 2, 'their feet on the same floor');
  assert.ok(broad.wide > usual.wide * 1.1 && Math.abs(broad.top - usual.top) <= 1);
  assert.deepEqual(size({ tall: 1.77, wide: 1 }), usual, 'as they are when nobody says');
  for (const name of ['face', 'close', 'medium', 'knees']) assert.deepEqual(codes(stageOf({ people: [{ id: 'ana', at: [0, 0, 0], tall: 2.1, wide: 1.4 }], camera: [{ at: 0, on: 'ana', shot: name }] }), [talks()]), [], `${name} of somebody of 2.1 m`);
  const far = stageFaults(stageOf({ people: [{ id: 'ana', at: [0, 0, 0], tall: 2.1, moves: [{ from: 1, to: 2, do: 'reach', target: [-0.3, 1.5, 1.6] }] }] }), [], SECONDS);
  assert.match(far[0].text, /an arm is 0\.66 m/, 'and the arm that is too short is theirs');
});

test('a scene has the light it says: where it comes from, its colour, and the colour of the shade', () => {
  const wall = (light) => shot(stageOf({ set: { kind: 'room', wall: '#808080', light }, people: [], things: [{ kind: 'box', at: [0, 0.2, 0], size: [0.1, 0.1, 0.1] }], camera: [{ at: 0, eye: [0, 1.6, 2], look: [0, 1.6, 0] }] })).subarray((96 * 108 + 54) * 3, (96 * 108 + 54) * 3 + 3);
  const plain = [...wall()];
  assert.ok(plain[0] === plain[1] && plain[1] === plain[2], 'daylight has no colour');
  const [r, , b] = wall({ from: [0, 0.3, 1], color: '#FFB060', shade: '#FFFFFF' });
  assert.ok(r > b, 'a warm lamp');
  const [r2, , b2] = wall({ from: [0, 0.3, -1], color: '#FFB060', shade: '#7080C0' });
  assert.ok(b2 > r2, 'and dusk where it does not reach');
});

test('a step back is a step back: they go there without turning round', () => {
  const step = (back) => stageOf({ people: [{ id: 'ana', at: [0, 0, 0], moves: [{ from: 1, to: 2, do: 'walk', target: [0, 0, -0.5], ...back }] }], camera: [{ at: 0, eye: [0, 1.5, 3], look: [0, 1.4, 0] }] });
  const how = (stage) => codes(stageOf({ ...stage, camera: [{ at: 0, on: 'ana', shot: 'close', angle: 0 }, { at: 3, eye: [0, 1.5, 1], look: [0, 1.5, 0] }] }), [talks('ana', 3, 5)]);
  assert.deepEqual([step({}).people[0].moves[0].back, step({ back: true }).people[0].moves[0].back, step({ back: 'yes' }).people[0].moves[0].back], [undefined, true, undefined]);
  assert.equal(onCamera(step({ back: true }), talks('ana', 3, 5)), true);
  assert.equal(onCamera(step({}), talks('ana', 3, 5)), false, 'who walks away shows their back');
  assert.deepEqual(how(step({ back: true })), []);
  assert.equal(stageOf({ people: [{ id: 'ana', moves: [{ from: 0, to: 1, do: 'turn', amount: 20, back: true }] }] }).people[0].moves[0].back, undefined, 'only a walk has one');
});

test('whoever wrote something that will not be seen is told, each thing in a sentence', () => {
  const raw = {
    set: { kind: 'room' },
    made: { Hat: [{ shape: 'ball' }], belt: [{ shape: 'box' }, { shape: 'blob' }], nothing: [{ shape: 'rod' }], spare: [{ shape: 'box' }], bag: { parts: [{ shape: 'box', size: 0.3 }] } },
    people: [{ id: 'ana', at: [0, 0, 0], pose: 'float', wears: [{ made: 'belt', on: 'waist' }, { made: 'scarf', on: 'neck' }], moves: [{ from: 1, to: 2, do: 'pose', target: 'fly' }] }],
    things: [{ kind: 'pumpkin', at: [0, 0, 1] }, { kind: 'bag', at: [0.4, 0.2, 0.5] }],
    camera: [{ at: 0, on: 'ana', shot: 'wide' }],
  };
  const notes = stageNotes(raw, normalizeStage(raw, { seconds: SECONDS }));
  for (const part of ['“Hat” in "made" cannot be drawn under that name', '“belt” in "made" has 2 parts and 1 are drawn', '“nothing” in "made" has no part that can be drawn', '“pumpkin” is not on the set', '“ana” does not wear “belt”: "on" is one of', '“ana” does not wear “scarf”', '“float” is no pose', '“fly” is no pose', '“spare” is in "made" and nowhere on the stage']) assert.ok(notes.some((note) => note.startsWith(part)), `${part}\n${notes.join('\n')}`);
  assert.equal(notes.length, 10, notes.join('\n'));
  const hook = guide();
  assert.deepEqual(stageNotes(hook.stage, normalizeStage(hook.stage, { seconds: hook.seconds })), [], 'the example the brain copies');
  for (const value of [null, 'x', 5, [], {}, { made: 'x', people: 'x', things: [null] }, { made: [1], people: [null, { wears: 'x', moves: 'x' }] }]) assert.deepEqual(stageNotes(value, null), []);
});

test('there is room for so many shapes, copies counted: what is worn goes first, and what is left out is told', () => {
  const heavy = [{ shape: 'box', size: 0.1, around: 40, times: 5, step: [0, 0.1, 0] }];
  const raw = { set: { kind: 'room' }, made: { heavy, light: [{ shape: 'box', size: 0.4 }] }, people: [{ id: 'ana', at: [0, 0, 0], wears: [{ made: 'heavy', on: 'chest' }] }], things: [{ kind: 'heavy', at: [1, 0, 0] }, { kind: 'heavy', at: [-1, 0, 0] }, { kind: 'heavy', at: [0, 0, -1] }, { kind: 'light', at: [0, 2, 0] }], camera: [{ at: 0, on: 'ana', shot: 'wide' }] };
  assert.equal(STAGE.pieces, 600);
  const stage = normalizeStage(raw, { seconds: SECONDS });
  assert.deepEqual([stage.people[0].wears.length, stage.things.map((thing) => thing.kind)], [1, ['heavy', 'heavy']], 'and nothing goes in after there is no more room');
  assert.match(stageNotes(raw, stage).join(), /comes to 801 shapes on the set, copies and all, and there is room for 600/);
  const corners = Array.from({ length: 32 }, (_, i) => [0.1 + 0.01 * i, 0.01 * i]);
  const spun = normalizeStage({ ...raw, made: { heavy: [{ shape: 'spun', outline: corners, around: 48, times: 4 }], light: raw.made.light }, people: [], camera: [{ at: 0, eye: [0, 1, 4], look: [0, 1, 0] }] }, { seconds: SECONDS });
  assert.deepEqual(spun.things.map((thing) => thing.kind), ['light'], 'many corners take as long as many shapes');
});

test('what nobody can see is told of, and what covers the face of who talks is a fault', () => {
  const dressed = (made, worn, more = {}) => stageOf({ made: { it: made }, people: [{ id: 'ana', at: [0, 0, 0], wears: [{ made: 'it', on: 'head', ...worn }] }], camera: [{ at: 0, on: 'ana', shot: 'close' }], ...more });
  const hidden = stageFaults(dressed([{ shape: 'ball', size: 0.05 }], {}), [talks()], SECONDS);
  assert.deepEqual(hidden.map(({ code, soft }) => [code, soft]), [['made-unseen', true]], 'inside the head');
  const mask = [{ shape: 'box', size: [0.3, 0.3, 0.02], at: [0, 0, 0.18] }];
  const [covered, ...more] = stageFaults(dressed([...mask], {}, { made: { it: mask, pin: [{ shape: 'ball', size: 0.04, at: [0, 0.1, 0.2] }] }, people: [{ id: 'ana', at: [0, 0, 0], wears: [{ made: 'pin', on: 'head' }, { made: 'it', on: 'head' }] }] }), [talks()], SECONDS);
  assert.deepEqual([covered.code, more], ['face-covered', []]);
  assert.match(covered.text, /“it” covers ana's face/, 'and it says which');
  assert.deepEqual(codes(dressed(mask, {}), []), [], 'nobody talks behind it');
  assert.deepEqual(codes(dressed(mask, { show: [4, 6] }), [talks()]), [], 'nor while it is there');
  const fringe = (between) => [{ shape: 'box', size: [0.09, 0.3, 0.01], at: [0, 0, 0.17], around: 12, ...(between ? { between } : {}) }];
  assert.deepEqual(codes(dressed(fringe(), {}, { camera: [{ at: 0, on: 'ana', shot: 'close', angle: 0 }] }), [talks()]), ['face-covered']);
  assert.deepEqual(codes(dressed(fringe([70, 290]), {}, { camera: [{ at: 0, on: 'ana', shot: 'close', angle: 0 }] }), [talks()]), []);
});

test('what the checks look at is what is shown, though they work out only what the camera has in front', () => {
  const { stage: raw, seconds } = guide();
  const more = { people: [{ id: 'ana', at: [0, 0, 0], tall: 2.1, wide: 1.5, wears: [{ made: 'all', on: 'head', size: 2 }, { made: 'all', on: 'left-hand', turn: [40, 20, 70] }] }], made: { all: SHAPES.map((shape, i) => ({ shape, at: [i / 5 - 0.6, 0.2, 0], ...(['rod', 'tube'].includes(shape) ? { from: [i / 5 - 0.6, 0, 0], to: [i / 5 - 0.6, 0.4, 0.2], thick: 0.04 } : ['spun', 'sheet'].includes(shape) ? { outline: [[0.05, 0], [0.2, 0.1], [0.05, 0.3]], deep: 1.6 } : { size: [0.1, 0.4, 0.2] }), turn: [20, 50, 30], mirror: true })) } };
  const near = [['face', 0], ['close', 70], ['close', -70], ['medium', 180], ['wide', 30]].map(([size, angle], at) => ({ at, on: 'ana', shot: size, angle }));
  for (const [stage, moments] of [[normalizeStage(raw, { seconds }), Array.from({ length: 12 }, (_, i) => (i * seconds) / 12)], [stageOf({ ...more, camera: near }), [0.5, 1.5, 2.5, 3.5, 4.5]]]) {
    for (const t of moments) {
      const looked = Object.assign(newCanvas(108, 192), { marks: new Uint8Array(108 * 192), names: [], mark: 0 });
      assert.equal(apart(Buffer.from(drawStage(stage, t, { canvas: looked }).rgb), shot(stage, t)), 0, `at ${t} s`);
    }
  }
});

test('a light from behind leaves the face of who talks in the dark, which is told of once', () => {
  const lit = (light) => stageOf({ set: { kind: 'room', light }, camera: [{ at: 0, on: 'ana', shot: 'close' }] });
  const faults = (light, lines = [talks(), talks('ana', 3, 5)]) => stageFaults(lit(light), lines, SECONDS).map(({ code, soft }) => [code, soft]);
  assert.deepEqual(faults({ from: [0.8, 2.2, -2], shade: '#A8998A' }), [['face-dark', true]]);
  assert.deepEqual(faults({ from: [0, 1, 2], shade: '#404040' }), [], 'from the front it is enough, however dark the rest is');
  assert.deepEqual(faults({ from: [-0.5, 0.35, 0.8], color: '#FFD9A6', shade: '#8E95C4' }), [], 'dusk with a lamp, as the guide says it');
  assert.deepEqual(faults({ from: [0.8, 2.2, -2], shade: '#A8998A' }, []), [], 'nobody talks');
  assert.deepEqual(faults(undefined), []);
});

// ---------------------------------------------------------------- the camera

test('a shot is a cut unless it says how long the camera takes to get there', () => {
  const stage = stageOf({ camera: [{ at: 0, on: 'ana', shot: 'wide', over: 3 }, { at: 2, on: 'ana', shot: 'face' }, { at: 3, on: 'ana', shot: 'medium', over: 1 }] });
  assert.deepEqual(cameraWork(stage, SECONDS).map(({ at, to, cut, on, shot: size }) => [at, to, cut, on, size]), [[0, 0, false, 'ana', 'wide'], [2, 2, true, 'ana', 'face'], [3, 4, false, 'ana', 'medium']]);
  const jump = apart(shot(stage, 1.98), shot(stage, 2.02));
  const glide = apart(shot(stage, 3.02), shot(stage, 3.06));
  assert.ok(jump > glide * 3, `a cut changes the picture at once (${jump}), a move little by little (${glide})`);
  assert.equal(apart(shot(stage, 4.1), shot(stageOf({ camera: [{ at: 0, on: 'ana', shot: 'medium' }] }), 4.1)), 0, 'a move ends on its shot');
});

test('a shot placed by hand is told by its size and by everybody in it', () => {
  const people = [{ id: 'ana', at: [-0.4, 0, 0] }, { id: 'leo', at: [0.4, 0, 0] }];
  const [both, one] = cameraWork(stageOf({ people, camera: [{ at: 0, eye: [0, 1.3, 2.2], look: [0, 1.1, 0], lens: 40 }, { at: 2, eye: [0.4, 1.6, 0.9], look: [0.4, 1.55, 0], lens: 40 }] }), SECONDS);
  assert.deepEqual([both.seen, one.seen], [['ana', 'leo'], ['leo']]);
  assert.deepEqual([both.shot, one.shot, one.on], ['knees', 'close', 'leo']);
});

test('a tripod stands still and a hand does not', () => {
  const people = [{ id: 'ana', at: [0, 0, 30] }];
  const camera = [{ at: 0, eye: [0, 1.4, 2], look: [0, 1.4, 0] }];
  const things = [{ kind: 'picture', at: [0, 1.4, 0] }];
  assert.equal(apart(shot(stageOf({ people, camera, things }), 0), shot(stageOf({ people, camera, things }), 1)), 0);
  assert.ok(apart(shot(stageOf({ people, camera, things, handheld: 1 }), 0), shot(stageOf({ people, camera, things, handheld: 1 }), 1)) > 20);
});

test('whether somebody is seen talking is read from the picture', () => {
  const stage = stageOf({ people: [{ id: 'ana', at: [0, 0, 0] }, { id: 'leo', at: [0, 0, 3], turn: 180 }], camera: [{ at: 0, on: 'ana', shot: 'close' }] });
  assert.equal(onCamera(stage, talks('ana')), true);
  assert.equal(onCamera(stage, talks('leo')), false);
  assert.equal(onCamera(stage, talks('nobody')), false);
});

test('the moments worth a picture are in order, inside the film, and never more than asked for', () => {
  const hook = guide();
  const stage = normalizeStage(hook.stage, { seconds: hook.seconds });
  for (const most of [4, 12]) {
    const at = stageMoments(stage, hook.lines, hook.seconds, most);
    assert.ok(at.length <= most && at[0] === 0 && at.at(-1) < hook.seconds);
    assert.deepEqual(at, [...at].sort((a, b) => a - b));
  }
});

// ---------------------------------------------------------------- what is wrong in a sketch

test('the example the brain copies has no fault', () => {
  const hook = guide();
  assert.deepEqual(stageFaults(normalizeStage(hook.stage, { seconds: hook.seconds }), hook.lines, hook.seconds), []);
});

test('somebody talking who cannot be seen talking is a fault, and heard over another picture is not', () => {
  const people = [{ id: 'ana', at: [0, 0, 0] }, { id: 'leo', at: [2, 0, 0] }];
  assert.deepEqual(codes(stageOf({ people, camera: [{ at: 0, eye: [0, 1.5, 2], look: [0, 1.5, 0] }] }), [talks('leo')]), ['speaker-out']);
  assert.deepEqual(codes(stageOf({ people, camera: [{ at: 0, on: 'leo', shot: 'close', angle: 180 }] }), [talks('leo')]), ['speaker-behind']);
  assert.deepEqual(codes(stageOf({ people, camera: [{ at: 0, on: 'ana', shot: 'close' }] }), [talks('leo')]), [], 'the face of who listens, on purpose');
  assert.deepEqual(codes(stageOf({ people, camera: [{ at: 0, on: 'ana', shot: 'close' }] }), [talks('voice')]), [], 'somebody behind the camera');
});

test('a shot with no angle sees three quarters of the face of whoever it is on, wherever they look', () => {
  const two = (camera, moves = []) => stageOf({ people: [{ id: 'ana', at: [-0.4, 0, 0], turn: 15, moves }, { id: 'leo', at: [0.4, 0, 0], turn: -15 }], camera });
  const both = [talks('ana', 0, 2.8), talks('leo', 3, 5.8)];
  assert.deepEqual(codes(two([{ at: 0, on: 'ana', shot: 'close' }, { at: 3, on: 'leo', shot: 'close' }]), both), [], 'two people who look at each other');
  const front = stageFaults(two([{ at: 0, on: 'ana', shot: 'close', angle: 0 }, { at: 3, on: 'leo', shot: 'close', angle: 0 }]), both, SECONDS);
  assert.deepEqual(front.map((fault) => [fault.code, fault.id, fault.soft]), [['speaker-side', 'ana', true], ['speaker-side', 'leo', true]], 'the same shots from in front of their chests');
  assert.match(front[0].text, /Leave "angle" out/);
  assert.deepEqual(codes(two([{ at: 0, eye: [0, 1.5, 2.4], look: [0, 1.3, 0], lens: 40 }]), both), [], 'in a shot of both they are seen from the side, and that is fine');
  const away = stageFaults(two([{ at: 0, on: 'ana', shot: 'close' }], [{ from: 0.2, to: 0.3, do: 'look', target: [3, 1.6, -0.4] }, { from: 1.4, to: 1.6, do: 'look', target: [-3, 1.6, -0.4] }]), [talks('ana', 0, 2.8)], SECONDS);
  assert.ok(away.length && away.every((fault) => !/Leave "angle" out/.test(fault.text)), 'the angle is not there to be left out');
});

test('a camera with no angle stays where it is when a head or a body turns', () => {
  const stage = stageOf({ camera: [{ at: 0, on: 'ana', shot: 'close' }], people: [{ id: 'ana', at: [0, 0, 0], moves: [{ from: 2, to: 2.5, do: 'turn', amount: 60 }] }], things: [{ kind: 'box', at: [0, 1.6, -1.5], size: [6, 0.1, 0.1], color: '#FF0000' }] });
  const red = (t) => {
    const picture = shot(stage, t);
    const row = [];
    for (let at = 0; at < picture.length; at += 3) if (picture[at] > 150 && picture[at + 1] < 60 && picture[at + 2] < 60) row.push(at);
    return row.length;
  };
  assert.ok(red(0) > 50);
  assert.ok(Math.abs(red(0) - red(5)) < red(0) * 0.25, 'the bar behind is as wide as before');
});

test('a wide shot is of whole people only when their feet are in it', () => {
  const whole = (camera) => cameraWork(stageOf({ camera: [{ at: 0, ...camera }] }), SECONDS).map(({ shot: size, whole: all }) => [size, all])[0];
  assert.deepEqual(whole({ on: 'ana', shot: 'wide' }), ['wide', true]);
  assert.deepEqual(whole({ eye: [0, 1.6, 2.45], look: [0, 1.32, 0], lens: 40 }), ['wide', false], 'as two people behind a counter are');
  assert.deepEqual(whole({ on: 'ana', shot: 'close' }), ['close', false]);
});

test('a head cut by the picture and a mouth where the captions go are faults', () => {
  const by = (y) => stageOf({ camera: [{ at: 0, eye: [0, y, 1], look: [0, y, 0], lens: 40 }] });
  assert.deepEqual(codes(by(1.2), [talks()]), ['head-cut']);
  assert.deepEqual(codes(by(1.75), [talks()]), ['mouth-under-captions']);
  assert.deepEqual(codes(by(1.5), [talks()]), []);
  for (const name of ['face', 'close', 'medium', 'knees']) assert.deepEqual(codes(stageOf({ camera: [{ at: 0, on: 'ana', shot: name }] }), [talks()]), [], `${name} leaves room for both`);
});

test('a head cut in two by the side of the picture is a fault, and it is whole from where the fault says and from where the guide does', () => {
  const pair = (x, eye, { look = [0, 1, 0], lens = 40, camera = [{ at: 0, eye, look, lens }], ...more } = {}) =>
    stageOf({ camera, people: [{ id: 'ana', at: [-x, 0, 0], turn: 90, pose: 'sit', ...more }, { id: 'leo', at: [x, 0, 0], turn: -90, pose: 'sit', ...more }] });
  const told = (stage) => stageFaults(stage, [], SECONDS).filter((fault) => fault.code === 'head-aside').map((fault) => fault.text);
  assert.deepEqual(told(pair(0.62, [0, 1.3, 2.8])), ['At 0.0 s the side of the picture cuts the heads of ana and leo. Place the camera further back, with "eye" 3.2 m from "look", or bring them nearer to the middle.']);
  assert.match(told(pair(0.62, [0.1, 1.3, 2.8], { look: [0.1, 1, 0] }))[0], /cuts ana's head/, 'more than half of it out');
  assert.deepEqual(told(pair(0.62, [0.6, 1.3, 1.6], { look: [0.6, 1, 0] })), [], 'and nothing of somebody who is not in the picture');

  // The two distances the guide gives, and its own two at a table, with every hair.
  const said = readFileSync(fileURLToPath(new URL('../agent/guides/films.md', import.meta.url)), 'utf8');
  const [, near, close, far, wide] = /"lens": 40`; with that lens, ([\d.]+) m away holds two people at most ([\d.]+) m apart, and ([\d.]+) m two people ([\d.]+) m apart/.exec(said).map(Number);
  const [, x] = /\*\*Two at a table\*\*: `\[-([\d.]+), 0, 0\]`/.exec(said).map(Number);
  const [eye, look] = /one shot of both in the middle, from [\d.]+ m away \(`"eye": (\[.*?\])`, `"look": (\[.*?\])`/.exec(said).slice(1).map((text) => JSON.parse(text));
  for (const hair of ['short', 'curly', 'long', 'bun', 'bald']) {
    assert.deepEqual(told(pair(close / 2, [0, 1.3, near], { hair })), [], `${hair}, ${close} m apart`);
    assert.deepEqual(told(pair(wide / 2, [0, 1.3, far], { hair })), [], `${hair}, ${wide} m apart`);
    assert.deepEqual(told(pair(x, eye, { look, hair, hat: '#224466' })), [], `${hair}, at a table`);
  }

  // The distance it says is enough, wherever the camera stands.
  for (const [from, more] of [[[0, 1.3, 2]], [[0.7, 1.8, 1.9], { look: [0.1, 1.1, 0] }], [[0, 1.3, 1.6], { lens: 28, hair: 'long' }], [[0.2, 1.2, 3.4], { lens: 60 }]]) {
    const [text] = told(pair(0.6, from, more));
    const metres = Number(/"eye" ([\d.]+) m from "look"/.exec(text)[1]);
    const at = more?.look ?? [0, 1, 0];
    const was = Math.hypot(...from.map((n, axis) => n - at[axis]));
    assert.ok(metres > was, text);
    assert.deepEqual(told(pair(0.6, from.map((n, axis) => at[axis] + ((n - at[axis]) * metres) / was), more)), [], text);
  }

  // On purpose: who walks into the picture, who is seen from behind at its edge, and who stands beside the one it is on.
  const walks = [{ id: 'ana', at: [0, 0, 0] }, { id: 'leo', at: [0.62, 0, 0], moves: [{ from: 0, to: 3, do: 'walk', target: [0.35, 0, 0] }] }];
  assert.deepEqual(told(stageOf({ people: walks, camera: [{ at: 0, eye: [0, 1.4, 2.4], look: [0, 1.2, 0], lens: 40 }] })), []);
  assert.equal(told(stageOf({ people: [walks[0], { id: 'leo', at: [0.62, 0, 0] }], camera: [{ at: 0, eye: [0, 1.4, 2.4], look: [0, 1.2, 0], lens: 40 }] })).length, 1, 'who stays there is cut');
  assert.deepEqual(told(stageOf({ people: [{ id: 'ana', at: [0, 0, 0] }, { id: 'leo', at: [0.5, 0, 1], turn: 180 }], camera: [{ at: 0, eye: [0, 1.6, 2.2], look: [0, 1.4, 0], lens: 40 }] })), []);
  assert.deepEqual(told(pair(0.3, null, { camera: [{ at: 0, on: 'ana', shot: 'close' }] })), []);
  assert.match(told(pair(0.3, null, { camera: [{ at: 0, on: 'ana', shot: 'close', aside: -0.4 }] }))[0], /cuts ana's head\. Use less "aside" in that shot, or a wider one\./);
});

test('a hand sent further than its arm is a fault: it would close on nothing', () => {
  const doing = (move, things = []) => codes(stageOf({ things, people: [{ id: 'ana', at: [0, 0, 0], moves: [{ from: 1, to: 2, ...move }] }] }));
  assert.deepEqual(doing({ do: 'reach', hand: 'right', target: [-0.3, 1.2, 0.4] }), []);
  assert.deepEqual(doing({ do: 'reach', hand: 'right', target: [-0.3, 1.2, 1.4] }), ['hand-short']);
  assert.deepEqual(doing({ do: 'put', hand: 'left', target: [1.5, 1, 0] }), ['hand-short']);
  assert.deepEqual(doing({ do: 'take', thing: 'cup' }, [{ id: 'cup', kind: 'mug', at: [-0.3, 1.1, 0.4] }]), []);
  assert.deepEqual(doing({ do: 'take', thing: 'cup' }, [{ id: 'cup', kind: 'mug', at: [-0.3, 1.1, 2] }]), ['hand-short'], 'or it would fly to them');
  for (const target of ['face', 'glasses', 'head', 'chest', 'hip', 'rest', 'camera']) assert.deepEqual(doing({ do: 'reach', target }), [], target);
});

test('two people one inside the other, a camera in a head and a shot of nothing are faults', () => {
  const near = (x) => stageOf({ people: [{ id: 'ana', at: [0, 0, 0] }, { id: 'leo', at: [x, 0, 0] }], camera: [{ at: 0, eye: [0, 1.3, 3], look: [0, 1.1, 0] }] });
  assert.deepEqual(codes(near(0.15)), ['people-overlap']);
  assert.deepEqual(codes(near(0.55)), []);
  assert.ok(codes(stageOf({ camera: [{ at: 0, eye: [0, 1.6, 0.1], look: [0, 1.6, -2] }] })).includes('camera-in-head'));
  const away = stageOf({ camera: [{ at: 0, on: 'ana', shot: 'close' }, { at: 2, eye: [0, 1.5, 1], look: [0, 1.5, 9] }, { at: 4, on: 'ana', shot: 'close' }] });
  const [fault, ...more] = stageFaults(away, [], SECONDS);
  assert.deepEqual([fault.code, more.length], ['empty-shot', 0]);
  assert.ok(fault.at >= 2 && fault.at < 4);
  // The wall is what is seen of somebody on its other side.
  const behind = (z) => stageOf({ people: [{ id: 'ana', at: [0, 0, z] }], camera: [{ at: 0, eye: [0, 1.5, 1.5], look: [0, 1.5, -20] }] });
  assert.deepEqual([codes(behind(-1)), codes(behind(-12))], [[], ['empty-shot']]);
});

// ---------------------------------------------------------------- what the brain wrote, however it wrote it

test('how low the chin falls is read from the camera: lower the closer the shot, and nowhere with no face to see', () => {
  const at = (camera, people = [{ id: 'ana', at: [0, 0, 0] }]) => chinAt(stageOf({ people, camera: [{ at: 0, ...camera }] }), 0);
  const [face, close, medium, wide] = ['face', 'close', 'medium', 'wide'].map((size) => at({ on: 'ana', shot: size, angle: 0 }));
  assert.ok(face > close && close > medium && medium > wide && wide > 0 && face < 1, `${face} ${close} ${medium} ${wide}`);
  assert.equal(at({ eye: [0, 1.6, -2], look: [0, 1.6, 0] }), 0, 'from behind there is no chin to cover');
  assert.equal(chinAt(stageOf({ people: [], things: [{ kind: 'box', at: [0, 0, 0] }], camera: [{ at: 0, eye: [0, 1.6, 4], look: [0, 0.6, 0] }] }), 0), 0, 'nor with nobody there');
});

test('nothing to look at or no camera is nothing to draw', () => {
  const people = [{ id: 'ana', at: [0, 0, 0] }];
  for (const raw of [null, 'x', 5, [], {}, { people }, { people, camera: [] }, { people, camera: [{ at: 0, on: 'nobody' }] }, { people: [], things: [], camera: [{ at: 0, eye: [0, 1, 1], look: [0, 1, 0] }] }, { people: [{ id: 'Ana Maria' }], camera: [{ at: 0, on: 'ana' }] }]) assert.equal(normalizeStage(raw), null, JSON.stringify(raw));
});

test('hostile numbers and names are drawn all the same, in a moment', () => {
  const started = performance.now();
  const wild = [NaN, Infinity, -Infinity, 1e308, -1e308, 0, -0.0001, '7', null, {}, [], 'constructor', '__proto__', true];
  wild.forEach((value, index) => {
    const other = wild[(index + 5) % wild.length];
    const raw = {
      set: { kind: index % 2 ? 'room' : 'outside', wall: value, floor: other, sky: value, size: [value, other, value], water: value, level: value, light: index % 3 ? { from: [value, other, 1], color: value, shade: other } : value },
      handheld: value,
      made: { it: [...SHAPES.map((shape) => ({ shape, at: [value, other, value], size: index % 2 ? [value, other, 1] : value, from: [value, 0, other], to: [0, other, value], thick: value, outline: [[value, other], [other, value], [1, 1], [0.2, 0.4], [0.3, 0.1]], deep: value, arc: [value, other], turn: index % 3 ? [value, other, value] : value, color: value, glow: value, mirror: true, around: index % 2 ? value : 3, between: [value, other], times: index % 2 ? 2 : value, step: [value, other, value] })), value], constructor: [{ shape: 'box' }], [String(value)]: value },
      poses: { odd: Object.fromEntries(JOINTS.map((joint) => [joint, [value, other, value]])), flat: Object.fromEntries(JOINTS.map((joint) => [joint, [0, 0, 0]])), constructor: { hip: [0, 1, 0] }, [String(other)]: value },
      people: [
        { id: 'ana', at: [value, other, value], turn: value, seat: value, pose: value, skin: value, hair: other, show: [value, other], moves: MOVES.map((move) => ({ from: value, to: other, do: move, hand: value, thing: other, target: value, amount: value })) },
        { id: 'constructor', at: [0, 0, 0], moves: MOVES.map((move) => ({ from: 0, to: 1, do: move, thing: 'constructor', target: 'constructor', amount: 1e9 })) },
        { id: 'leo', at: [0.7, 0, 0], moves: MOVES.map((move) => ({ from: 0, to: 1, do: move, thing: 'box', target: [1e9, -1e9, 1e9], amount: -1e9 })) },
        { id: 'kim', at: [-0.7, 0, 0], tall: value, wide: other, pose: index % 2 ? 'odd' : 'flat', wears: WORN_ON.map((on) => ({ made: index % 2 ? 'it' : 'constructor', on, at: [value, other, value], turn: value, size: other, show: [value, other] })), moves: [{ from: 0, to: 1, do: 'pose', target: 'flat' }, { from: 2, to: 3, do: 'pose', target: 'constructor' }, { from: 3, to: 4, do: 'walk', target: [value, 0, other], back: true }] },
      ],
      things: [{ id: 'mine', kind: 'it', at: [value, 1, other], size: value, turn: other }, { kind: 'constructor', at: [0, 1, 0] }, ...THING_KINDS.map((kind) => ({ kind, at: [value, other, 0], from: [value, 0, 0], to: [0, other, 0], thick: value, size: index % 3 ? [value, other, 1] : value, turn: value, color: value, screen: other, show: [other, value], moves: [{ from: value, at: [value, value, value], turn: value }] })), { id: 'box', kind: 'box', at: [0, 0, 0], size: 1e9 }],
      camera: [{ at: 0, on: 'constructor', shot: value, angle: value, height: value, closer: value, aside: value, lens: value }, { at: value, over: other, on: 'leo', shot: 'close' }, { at: 1, eye: [0, 1, 0], look: [0, 1, 0], lens: value }, { at: 2, eye: [0, 5, 0], look: [0, 0, 0] }, { at: 3, on: 'box' }],
    };
    const stage = normalizeStage(raw, { seconds: SECONDS });
    assert.ok(stage, String(value));
    assert.ok(!/null|NaN|Infinity/.test(JSON.stringify(stage)), JSON.stringify(stage).slice(0, 300));
    for (const t of [0, 1.5, 2.5, 5.9]) shot(stage, t);
    stageFaults(stage, [talks(), talks('constructor')], SECONDS);
    cameraWork(stage, SECONDS);
    stageNotes(raw, stage);
    const drawn = ({ set, made, poses, people, things }) => [set, made, poses, people.map(({ moves, ...person }) => person), things.map(({ moves, ...thing }) => thing)];
    assert.deepEqual(drawn(normalizeStage(JSON.parse(JSON.stringify(stage)), { seconds: SECONDS })), drawn(stage), 'read again as it was written down it is the same');
  });
  assert.ok(performance.now() - started < 10_000);
});

test('a stage holds no more than can be drawn', () => {
  const many = (count, make) => Array.from({ length: count }, (_, index) => make(index));
  const stage = stageOf({
    people: many(30, (index) => ({ id: `p${index}`, moves: many(90, () => ({ from: 0, to: 1, do: 'nod' })) })),
    things: many(500, () => ({ kind: 'box' })),
    camera: many(90, (index) => ({ at: index / 20, on: 'p1' })),
  });
  assert.deepEqual([stage.people.length, stage.people[0].moves.length, stage.things.length, stage.camera.length], [STAGE.people, STAGE.moves, STAGE.things, STAGE.shots]);
});

test('what is put down stays where it was put, written down once', () => {
  const cup = { id: 'cup', kind: 'box', at: [0.4, 1, 0.3], size: 0.12 };
  const put = (target, thing = {}, hand = 'left') => stageOf({ things: [{ ...cup, ...thing }], people: [{ id: 'ana', at: [0, 0, 0], moves: [{ from: 1, to: 1.5, do: 'take', hand, thing: 'cup' }, { from: 3, to: 4, do: 'put', hand, target }] }] });
  assert.deepEqual(put([-0.4, 1, 0.3]).things[0].moves, [{ from: 4, to: 4, at: [-0.4, 1, 0.3] }]);
  assert.deepEqual(put([0.4, 1, 0.3]).things[0].moves, [], 'back where it was, there is nothing to say');
  const own = { moves: [{ from: 3.5, to: 5, at: [0, 1, 0.5] }] };
  assert.deepEqual(put([-0.4, 1, 0.3], own).things[0].moves, [{ from: 3.5, to: 5, at: [0, 1, 0.5] }], 'a move of its own from then on is the one that counts');
  // Read again as it was written down, it is the same stage: a film paid for keeps its name.
  const once = put([-0.4, 1, 0.3]);
  assert.deepEqual(normalizeStage(JSON.parse(JSON.stringify(once)), { seconds: SECONDS }), once);
});

test('names are one of each, and never a word the moves already use', () => {
  const stage = stageOf({ people: [{ id: 'ana' }, { id: 'ana' }, { id: 'camera' }, { id: 'face' }], things: [{ id: 'ana', kind: 'box' }, { id: 'down', kind: 'box' }, { kind: 'spaceship' }] });
  assert.deepEqual(stage.people.map((person) => person.id), ['ana']);
  assert.deepEqual(stage.things, []);
});
