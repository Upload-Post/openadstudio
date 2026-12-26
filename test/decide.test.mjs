// The call on each ad (decide.mjs): plain values in, words out. The rows are the owner's own of 22 Dec 2026.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { RULE, decide, fairPrices } from '../server/decide.mjs';

const row = (hook, spend, signups, state = 'running') => ({ hook, spend, signups, state });
/** His ten ads as TikTok counted them at 20:44 UTC. */
const REAL = [
  row('h2', 37.66, 0, 'paused'),
  row('santa', 40.13, 2, 'paused'),
  row('santa1', 0.74, 0, 'paused'),
  row('dinner', 58.72, 16),
  row('wait', 40, 3),
  row('pickone', 15.88, 0),
  row('byhand', 17.06, 1),
  row('monstersa', 0, 0, 'in review'),
  row('monstersb', 0, 0, 'in review'),
  row('mallorca', 0, 0, 'in review'),
];
const NOW = Date.parse('2026-12-22T21:00:00Z');
const STANDS = {
  standing: { h2: 'over', santa: 'over', santa1: 'over', dinner: 'running', wait: 'running', pickone: 'running', byhand: 'running', monstersa: 'scheduled', monstersb: 'scheduled', mallorca: 'scheduled' },
  ahead: { dinner: 180, wait: 40, pickone: 40, byhand: 40, monstersa: 40, monstersb: 40, mallorca: 40 },
  daily: Object.fromEntries(REAL.map(({ hook }) => [hook, 20])),
  ends: { dinner: '2026-12-30T23:00:00.000Z', wait: '2026-12-24T00:00:00.000Z', pickone: '2026-12-24T00:00:00.000Z' },
  now: NOW,
};
const says = (decision) => Object.fromEntries(Object.entries(decision.rows).map(([hook, { say }]) => [hook, say]));

test('his real rows: Dinner is the best, Pick one and Wait go off, and what ended or was just added holds nothing back', () => {
  const call = decide(REAL, STANDS);
  assert.deepEqual([call.best, call.each, call.off, call.saves, call.more], ['dinner', 3.67, ['pickone', 'wait'], 80, null]);
  assert.deepEqual(says(call), { h2: 'over', santa: 'over', santa1: 'over', dinner: 'keep', wait: 'off', pickone: 'off', byhand: 'wait', monstersa: 'new', monstersb: 'new', mallorca: 'new' });
  // By hand has one signup: it may spend what five cost in Dinner, evened out.
  assert.equal(call.rows.byhand.until, 20.08);
  assert.deepEqual([call.rows.dinner.brings, call.rows.wait.brings, call.rows.pickone.brings, call.rows.mallorca.brings], [5.4, 1.5, 0, null]);
  assert.equal(call.rows.dinner.until, null);

  // Without the ones that ended or were added, the same: they only move the average.
  const running = REAL.filter((one) => ['dinner', 'wait', 'pickone', 'byhand'].includes(one.hook));
  assert.deepEqual(decide(running, STANDS).off, ['pickone', 'wait']);
  // Turned off, they are not asked for again.
  const done = decide(REAL, { ...STANDS, standing: { ...STANDS.standing, wait: 'off', pickone: 'off' } });
  assert.deepEqual([done.off, done.saves, done.rows.wait.say, done.rows.pickone.say], [[], 0, 'paused', 'paused']);
});

test('an hour before, Pick one had not spent what its first signup may cost: it waits, and says until when', () => {
  const before = [row('h2', 37.66, 0, 'paused'), row('santa', 40.13, 2, 'paused'), row('santa1', 0.74, 0, 'paused'), row('dinner', 57.29, 15), row('wait', 39.64, 3), row('pickone', 10.42, 0, 'in review'), row('byhand', 14.06, 1, 'in review')];
  const call = decide(before, { now: NOW });
  assert.deepEqual([call.best, call.off], ['dinner', ['wait']]);
  // TikTok's last word was "in review", and it has spent since: it is read as one that runs.
  assert.deepEqual([call.rows.pickone.say, call.rows.byhand.say], ['wait', 'wait']);
  assert.ok(call.rows.pickone.until > 12 && call.rows.pickone.until < 13, String(call.rows.pickone.until));
});

test('the best is worth more days when it is over, off, or about to end', () => {
  const at = (standing, ends) => decide(REAL, { ...STANDS, standing: { ...STANDS.standing, dinner: standing }, ends: { dinner: ends } }).more;
  assert.equal(at('over', '2026-12-21T23:00:00Z'), 'dinner');
  assert.equal(at('off', '2026-12-30T23:00:00Z'), 'dinner');
  assert.equal(at('running', '2026-12-24T20:00:00Z'), 'dinner');
  assert.equal(at('running', '2026-12-25T23:00:00Z'), null);
  assert.equal(at('running', null), null, 'one without an end');
  assert.equal(at('rejected', '2026-12-24T20:00:00Z'), null, 'days are no use to one TikTok does not run');
  // Ended, it is still the best, and the others are held to it.
  assert.deepEqual(decide(REAL, { ...STANDS, standing: { ...STANDS.standing, dinner: 'over' } }).off, ['pickone', 'wait']);
});

test('one lucky signup is not the best ad, and three near the best are enough to stay', () => {
  const lucky = decide([row('a', 60, 15), row('b', 2, 1), row('c', 100, 3)]);
  assert.deepEqual([lucky.best, lucky.rows.b.say], ['a', 'wait']);
  const near = decide([row('a', 60, 15), row('b', 15, 3)]);
  assert.equal(near.rows.b.say, 'keep');
  const [first, second] = fairPrices([row('a', 60, 15), row('b', 15, 3)]);
  assert.deepEqual([first.row.hook, second.price <= RULE.near * first.price], ['a', true]);
});

test('one signup in the best ad is enough to hold the others to what it cost', () => {
  // What the others spend for nothing makes the average dearer: held to that, none would ever have spent enough.
  const call = decide([row('a', 20, 1), row('b', 100, 0), row('c', 45, 0)]);
  assert.deepEqual([call.best, call.each, call.off, call.rows.c], ['a', 20, ['b'], { until: 60, say: 'wait', brings: null }]);
  // A signup in two euros is luck, not the price of one: the others are held to the most one may cost.
  assert.deepEqual([decide([row('a', 2, 1), row('b', 29, 0)]).off, decide([row('a', 2, 1), row('b', 31, 0), row('c', 80, 0)]).off], [[], ['c', 'b']]);
});

test('without a signup anywhere the most a signup may cost decides; without anybody counting, nothing does', () => {
  const none = decide([row('a', 31, 0), row('b', 5, 0)]);
  assert.deepEqual([none.best, none.each, none.off, none.rows.b.until, none.more], [null, null, ['a'], 30, null]);
  assert.deepEqual(decide([row('a', 31, 0)], { most: 20 }).off, []);
  const blind = decide([row('a', 500, null), row('b', 5, null)]);
  assert.deepEqual([blind.off, blind.rows.a], [[], { until: null, say: 'wait', brings: null }]);
  // Only one of them was counted. What the other brought nobody knows, so it is not told off for it.
  const half = decide([row('a', 500, null), row('b', 20, 4), row('c', 80, 0)]);
  assert.deepEqual([half.best, half.off, half.rows.a], ['b', ['c'], { until: null, say: 'wait', brings: null }]);
  assert.deepEqual(decide([]), { best: null, each: null, off: [], saves: 0, more: null, rows: {} });
});

test('one that TikTok does not run is a problem, and one ad alone is kept', () => {
  assert.deepEqual(says(decide([row('a', 60, 5), row('b', 90, 0, 'rejected'), row('c', 90, 0, 'out of budget'), row('d', 0, 0), row('e', 90, 0, 'deleted')])), { a: 'keep', b: 'problem', c: 'problem', d: 'new', e: 'over' });
  assert.equal(decide([row('a', 100, 1)]).rows.a.say, 'keep');
});
