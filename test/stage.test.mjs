import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'openads-stage-test-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
after(() => rmSync(dir, { recursive: true, force: true }));

const { MOVES, POSES, SHOT_NAMES, STAGE, THING_KINDS, cameraWork, chinAt, drawStage, newCanvas, normalizeStage, onCamera, stageFaults, stageMoments } = await import('../server/stage.mjs');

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
      set: { kind: index % 2 ? 'room' : 'outside', wall: value, floor: other, sky: value, size: [value, other, value], water: value, level: value },
      handheld: value,
      people: [
        { id: 'ana', at: [value, other, value], turn: value, seat: value, pose: value, skin: value, hair: other, show: [value, other], moves: MOVES.map((move) => ({ from: value, to: other, do: move, hand: value, thing: other, target: value, amount: value })) },
        { id: 'constructor', at: [0, 0, 0], moves: MOVES.map((move) => ({ from: 0, to: 1, do: move, thing: 'constructor', target: 'constructor', amount: 1e9 })) },
        { id: 'leo', at: [0.7, 0, 0], moves: MOVES.map((move) => ({ from: 0, to: 1, do: move, thing: 'box', target: [1e9, -1e9, 1e9], amount: -1e9 })) },
      ],
      things: [...THING_KINDS.map((kind) => ({ kind, at: [value, other, 0], from: [value, 0, 0], to: [0, other, 0], thick: value, size: index % 3 ? [value, other, 1] : value, turn: value, color: value, screen: other, show: [other, value], moves: [{ from: value, at: [value, value, value], turn: value }] })), { id: 'box', kind: 'box', at: [0, 0, 0], size: 1e9 }],
      camera: [{ at: 0, on: 'constructor', shot: value, angle: value, height: value, closer: value, aside: value, lens: value }, { at: value, over: other, on: 'leo', shot: 'close' }, { at: 1, eye: [0, 1, 0], look: [0, 1, 0], lens: value }, { at: 2, eye: [0, 5, 0], look: [0, 0, 0] }, { at: 3, on: 'box' }],
    };
    const stage = normalizeStage(raw, { seconds: SECONDS });
    assert.ok(stage, String(value));
    assert.ok(!/null|NaN|Infinity/.test(JSON.stringify(stage)), JSON.stringify(stage).slice(0, 300));
    for (const t of [0, 1.5, 2.5, 5.9]) shot(stage, t);
    stageFaults(stage, [talks(), talks('constructor')], SECONDS);
    cameraWork(stage, SECONDS);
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
