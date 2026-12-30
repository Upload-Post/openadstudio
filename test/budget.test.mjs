// The budget an owner gives their agent (budget.mjs): what is gone, what may still go, and what does not fit. Plain values.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BUDGET, adKey, chanceOfNone, chanceOfNoneOf, filmed, isOpen, normalizeBudget, refusal, weigh, withChange } from '../server/budget.mjs';

const zone = 'Etc/GMT-1';
const at = (day, hour = 0) => Date.parse(`${day}T00:00:00+01:00`) + hour * 3_600_000;
const iso = (...args) => new Date(at(...args)).toISOString();
const BASE = { id: 'b1', state: 'on', total: 300, day: 40, films: 20, currency: 'EUR', until: '2027-01-27', approved_at: iso('2026-12-28', 9), from: { day: '2026-12-28', spent: {} } };
const budget = normalizeBudget(BASE);
/** An ad with a budget of its own. */
const ad = (hook, more = {}) => ({ launch: 'l1', id: `g-${hook}`, hooks: [hook], daily: 20, on: true, since: at('2026-12-28', 10), off_at: null, last_off_at: null, ends: at('2026-12-31'), ...more });
const row = (hook, day, spend, launch = 'l1') => ({ launch, hook, day, spend });
const weighed = (groups, rows, { now = at('2026-12-28', 12), read = now, of = budget } = {}) => weigh({ budget: of, days: { at: new Date(read).toISOString(), rows }, groups, now, zone });

test('the budget is read whole or not at all, and is never more in a day than in all', () => {
  assert.equal(budget.show_first, true);
  assert.deepEqual([budget.total, budget.day, budget.films, budget.until], [300, 40, 20, '2027-01-27']);
  for (const wrong of [null, {}, { ...BASE, total: 0 }, { ...BASE, day: '40' }, { ...BASE, currency: 'euros' }, { ...BASE, until: 'soon' }, { ...BASE, approved_at: null }]) assert.equal(normalizeBudget(wrong), null);
  assert.equal(normalizeBudget({ ...BASE, day: 500 }).day, 300);
  // A state nobody knows is not a yes.
  assert.equal(normalizeBudget({ ...BASE, state: 'yes' }).state, 'stopped');
  assert.equal(normalizeBudget({ ...BASE, films: undefined }).films, 0);
});

test('an ad that is on has a claim on today whole and on every day until it ends', () => {
  const now = weighed([ad('foils')], [row('foils', '2026-12-28', 6)]);
  // 20 today (6 of them told), and the 29th and the 30th.
  assert.deepEqual([now.spent, now.coming, now.left], [6, 54, 240]);
  assert.deepEqual(now.today, { day: '2026-12-28', spent: 6, may: 20, left: 20 });
  assert.deepEqual(now.each.map(({ day, may }) => [day.slice(8), may]), [['28', 20], ['29', 20], ['30', 20]]);
});

test('a day counts whole until TikTok has had twelve hours to tell it', () => {
  const rows = [row('foils', '2026-12-28', 12), row('foils', '2026-12-29', 3)];
  // At eight in the morning yesterday's 12 may still become 20.
  const early = weighed([ad('foils')], rows, { now: at('2026-12-29', 8) });
  assert.deepEqual([early.spent, early.coming, early.left], [15, 45, 240]);
  // At one in the afternoon it is what it is.
  const later = weighed([ad('foils')], rows, { now: at('2026-12-29', 13) });
  assert.deepEqual([later.spent, later.coming, later.left], [15, 37, 248]);
  // Numbers that nobody could read since hold the same: the days they do not cover count whole.
  const blind = weighed([ad('foils')], [row('foils', '2026-12-28', 12)], { now: at('2026-12-30', 9), read: at('2026-12-28', 20) });
  assert.equal(blind.left, 240);
  const never = weigh({ budget, days: null, groups: [ad('foils')], now: at('2026-12-30', 9), zone });
  assert.equal(never.left, 240);
});

test('an ad that goes off gives back the days it had left, and its own day once it is known', () => {
  const off = ad('wait', { on: false, off_at: at('2026-12-29', 8) });
  const rows = [row('wait', '2026-12-28', 20), row('wait', '2026-12-29', 4)];
  const soon = weighed([off], rows, { now: at('2026-12-29', 9) });
  assert.deepEqual([soon.spent, soon.coming, soon.left], [24, 16, 260]);
  const settled = weighed([off], rows, { now: at('2026-12-29', 21) });
  assert.deepEqual([settled.spent, settled.coming, settled.left], [24, 0, 276]);
  // Turned on again later that day, what it did before going off is as late as the rest.
  const again = ad('wait', { since: at('2026-12-30', 9), last_off_at: at('2026-12-29', 23), ends: at('2026-12-31') });
  const back = weighed([again], [row('wait', '2026-12-28', 20), row('wait', '2026-12-29', 9)], { now: at('2026-12-30', 10) });
  assert.deepEqual([back.spent, back.coming, back.left], [29, 31, 240]);
});

test('two ads that share a budget a day have it once', () => {
  const both = { ...ad('a'), hooks: ['a', 'b'] };
  const now = weighed([both], [row('a', '2026-12-28', 5), row('b', '2026-12-28', 4)]);
  assert.deepEqual([now.spent, now.coming, now.today.may], [9, 51, 20]);
});

test('what was spent before the yes is not of the budget, but is of that day', () => {
  const mine = normalizeBudget({ ...BASE, from: { day: '2026-12-28', spent: { [adKey('l1', 'dinner')]: 8.63 } } });
  const dinner = ad('dinner', { since: at('2026-12-20'), ends: at('2026-12-29') });
  const rows = [row('dinner', '2026-12-26', 28), row('dinner', '2026-12-27', 28), row('dinner', '2026-12-28', 10)];
  const now = weighed([dinner], rows, { of: mine });
  assert.deepEqual([now.spent, now.coming], [1.37, 10]);
  assert.deepEqual([now.today.spent, now.today.may], [10, 20]);
});

test('an ad of a launch that was put away spent its money all the same', () => {
  const now = weighed([ad('foils')], [row('foils', '2026-12-28', 6), row('old', '2026-12-28', 11, 'l0'), row('old', '2026-12-20', 50, 'l0')]);
  assert.deepEqual([now.spent, now.left], [17, 229]);
  assert.equal(now.today.may, 31);
});

test('one with no end counts until the last day of the budget', () => {
  const now = weighed([ad('foils', { ends: null })], []);
  // 28 December to 27 January, both of them.
  assert.equal(now.coming, 31 * 20);
  assert.equal(now.left, 300 - 620);
});

const asked = (groups, rows, change, { now = at('2026-12-28', 12), of = budget } = {}) => refusal({ budget: of, days: { at: new Date(now).toISOString(), rows }, groups, now, zone }, { launch: 'l1', daily: 20, ends: at('2026-12-31'), ...change });

test('one more ad fits while the day and the total have room for all of it', () => {
  assert.equal(asked([], [], { hooks: ['foils'] }), null);
  assert.equal(asked([ad('foils')], [], { hooks: ['nephew'] }), null);
  // A third one would make today 60 of the 40 a day may take.
  assert.deepEqual(asked([ad('foils'), ad('nephew')], [], { hooks: ['pumpkin'] }), { on: 'day', day: '2026-12-28', would: 60, most: 40, today: true });
  // Ten days of 20 and ten of another are 400 of 300.
  const long = { ends: at('2027-01-07') };
  assert.deepEqual(asked([ad('foils', long)], [], { hooks: ['nephew'], ...long }), { on: 'total', needs: 200, left: 100 });
});

test('what an ad spent before it went off today is still of today', () => {
  const off = ad('wait', { on: false, off_at: at('2026-12-28', 11) });
  // Nobody knows yet how much of its 20 it used: with another of 20 on, a new one waits for tomorrow.
  assert.equal(asked([off, ad('foils')], [row('wait', '2026-12-28', 5)], { hooks: ['nephew'] }).on, 'day');
  assert.equal(asked([off], [row('wait', '2026-12-28', 5)], { hooks: ['nephew'] }), null);
  assert.equal(asked([off, ad('foils')], [row('wait', '2026-12-28', 5)], { hooks: ['nephew'] }, { now: at('2026-12-29', 0.1) }), null);
});

test('turning an ad off and on the same day does not make it cost twice', () => {
  const off = ad('foils', { on: false, off_at: at('2026-12-28', 11) });
  const rows = [row('foils', '2026-12-28', 5)];
  assert.equal(asked([off, ad('nephew')], rows, { hooks: ['foils'] }), null);
  const tight = normalizeBudget({ ...BASE, total: 60, day: 20 });
  assert.equal(asked([off], rows, { hooks: ['foils'] }, { of: tight }), null);
  assert.deepEqual(asked([off], rows, { hooks: ['foils'], ends: at('2027-01-01') }, { of: tight }), { on: 'total', needs: 60, left: 40 });
});

test('one that TikTok turned down and goes in again is another budget: the day of the first one still counts', () => {
  const down = ad('garage', { on: false, off_at: at('2026-12-28', 11) });
  const rows = [row('garage', '2026-12-28', 5)];
  assert.equal(asked([down, ad('foils')], rows, { hooks: ['garage'] }), null, 'the same ad on again has the budget it had');
  assert.deepEqual(asked([down, ad('foils')], rows, { hooks: ['garage'], apart: true }), { on: 'day', day: '2026-12-28', would: 60, most: 40, today: true });
});

test('what each launch did counts from when that launch was read, not from the last reading of all', () => {
  // The launch before was read at nine in the evening, when a part of its day was still to be told; the one on file, a day later.
  const before = ad('old', { launch: 'l0', id: 'g-old', on: false, off_at: at('2026-12-28', 23) });
  const days = { at: iso('2026-12-30', 14), read: { l0: iso('2026-12-28', 21), l1: iso('2026-12-30', 14) }, rows: [row('old', '2026-12-28', 9, 'l0')] };
  const input = { budget, days, groups: [before], now: at('2026-12-30', 14), zone };
  assert.deepEqual([weigh(input).spent, weigh(input).left], [9, 280]);
  assert.equal(weigh({ ...input, days: { ...days, read: { ...days.read, l0: iso('2026-12-29', 12) } } }).left, 291);
});

test('an ad whose days ended is turned on again, and what it spent until then still counts', () => {
  // It ended at midnight, and at four TikTok has told half of its last day.
  const over = ad('foils', { on: false, since: at('2026-12-28', 10), ends: at('2026-12-30') });
  const rows = [row('foils', '2026-12-28', 20), row('foils', '2026-12-29', 10)];
  const now = at('2026-12-30', 4);
  const small = normalizeBudget({ ...BASE, total: 59, day: 20 });
  assert.equal(weighed([over], rows, { now, of: small }).left, 19);
  assert.deepEqual(asked([over], rows, { hooks: ['foils'], ends: at('2026-12-31') }, { now, of: small }), { on: 'total', needs: 20, left: 19 });
  assert.equal(asked([over], rows, { hooks: ['foils'], ends: at('2026-12-31') }, { now: at('2026-12-30', 13), of: small }), null);
});

test('more days for one that runs only cost the days that are added', () => {
  const small = normalizeBudget({ ...BASE, total: 100, day: 20 });
  assert.equal(asked([ad('foils')], [], { hooks: ['foils'], ends: at('2027-01-02') }, { of: small }), null);
  assert.deepEqual(asked([ad('foils')], [], { hooks: ['foils'], ends: at('2027-01-03') }, { of: small }), { on: 'total', needs: 60, left: 40 });
  // Beside another that goes on, each of the added days would be over the most of one.
  const beside = asked([ad('foils', { ends: at('2026-12-29') }), ad('dinner', { ends: at('2027-01-05') })], [], { hooks: ['foils'], ends: at('2026-12-31') }, { of: normalizeBudget({ ...BASE, day: 20 }) });
  assert.deepEqual(beside, { on: 'day', day: '2026-12-29', would: 40, most: 20, today: false });
});

test('what the owner put past a cap by hand stays theirs, and nothing is added on top', () => {
  const three = [ad('a'), ad('b'), ad('c')];
  assert.equal(asked(three, [], { hooks: ['a'], ends: at('2027-01-01') }), null);
  assert.equal(asked(three, [], { hooks: ['d'] }).on, 'day');
  const poor = normalizeBudget({ ...BASE, total: 50 });
  assert.equal(weighed(three, [], { of: poor }).left, -130);
  assert.deepEqual(asked([ad('a', { ends: at('2027-01-01') })], [], { hooks: ['b'] }, { of: poor }), { on: 'total', needs: 60, left: 0 });
});

test('stopped, or past its last day, nothing fits, and nothing may run past that day', () => {
  assert.deepEqual(asked([], [], { hooks: ['foils'] }, { of: { ...budget, state: 'stopped' } }), { on: 'closed' });
  assert.deepEqual(asked([], [], { hooks: ['foils'], ends: at('2027-01-31') }, { now: at('2027-01-28', 1) }), { on: 'closed' });
  assert.deepEqual(asked([], [], { hooks: ['foils'], ends: at('2027-01-29') }), { on: 'until', until: '2027-01-27' });
  // Its last day is one of its days: an ad may end with it, at midnight.
  assert.equal(asked([], [], { hooks: ['foils'], ends: at('2027-01-28') }, { now: at('2027-01-26', 9) }), null);
  assert.equal(isOpen(budget, at('2027-01-27', 23.9), zone), true);
  assert.equal(isOpen(budget, at('2027-01-28', 0.1), zone), false);
  assert.equal(isOpen(null, at('2027-01-27'), zone), false);
});

test('whatever is done with it, a budget is never passed', () => {
  // A month of an agent that asks for everything, all day long: ads on, off, more days. TikTok spends all it may, and tells
  // of it up to eleven hours late.
  let seed = 7;
  const random = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
  const HOUR = 3_600_000;
  let [closest, asked] = [Infinity, 0];
  for (let round = 0; round < 60; round += 1) {
    const mine = normalizeBudget({ ...BASE, total: 60 + Math.round(random() * 400), day: 20 + Math.round(random() * 3) * 20 });
    const groups = [];
    const paid = [];
    const on = (hook, day) => paid.filter((one) => one.hook === hook && one.day === day).reduce((sum, one) => sum + one.spend, 0);
    for (let hour = 12; hour < 24 * 31; hour += 1) {
      const now = at('2026-12-28', hour);
      // The hour that just went by, and the day it was of.
      const then = new Date(now + HOUR - 1).toISOString().slice(0, 10);
      for (const group of groups) {
        // It can spend a whole day's budget in the hours that are left of it.
        const spend = group.on ? Math.min(20 - on(group.hooks[0], then), 20 / 6) : 0;
        if (spend > 0) paid.push({ hook: group.hooks[0], day: then, spend, at: now });
        if (group.on && group.ends <= now) group.on = false;
      }
      const rows = new Map();
      for (const one of paid) {
        const key = `${one.hook} ${one.day}`;
        const known = one.at <= now - 11 * HOUR || random() < 0.4;
        rows.set(key, { launch: 'l1', hook: one.hook, day: one.day, spend: (rows.get(key)?.spend ?? 0) + (known ? one.spend : 0) });
      }
      const input = { budget: mine, days: { at: new Date(now).toISOString(), rows: [...rows.values()] }, groups, now, zone };
      const pick = groups[Math.floor(random() * groups.length)];
      const what = random();
      const tonight = at('2026-12-28', 24 * Math.floor(hour / 24));
      if (what < 0.15) {
        const hook = `ad${groups.length}`;
        const ends = tonight + 24 * HOUR * (1 + Math.floor(random() * 6));
        asked += 1;
        if (!refusal(input, { launch: 'l1', hooks: [hook], daily: 20, ends })) groups.push(ad(hook, { since: now, ends }));
      } else if (what < 0.25 && pick?.on) Object.assign(pick, { on: false, off_at: now });
      else if (what < 0.45 && pick) {
        const ends = Math.max(pick.ends, tonight) + 24 * HOUR * (1 + Math.floor(random() * 3));
        asked += 1;
        if (!refusal(input, { launch: 'l1', hooks: pick.hooks, daily: 20, ends })) Object.assign(pick, pick.on ? { ends } : { on: true, last_off_at: pick.off_at ?? pick.ends, off_at: null, since: now, ends });
      }
      const byDay = {};
      for (const one of paid) byDay[one.day] = (byDay[one.day] ?? 0) + one.spend;
      const all = Object.values(byDay).reduce((sum, value) => sum + value, 0);
      assert.ok(all <= mine.total + 0.01, `round ${round}: ${all} of ${mine.total}`);
      for (const [day, value] of Object.entries(byDay)) assert.ok(value <= mine.day + 0.01, `round ${round}, ${day}: ${value} of ${mine.day}`);
      closest = Math.min(closest, mine.total - all);
    }
  }
  // It was asked for far more than there was, and nearly all of it could be spent.
  assert.ok(asked > 5000 && closest < 20, `${asked} ${closest}`);
});

test('the camera has a limit of its own, in dollars', () => {
  const entries = [{ at: iso('2026-12-28', 8), usd: 1.52 }, { at: iso('2026-12-28', 10), usd: 1.52 }, { at: iso('2026-12-29', 10), usd: 3.1 }];
  assert.deepEqual(filmed({ budget, entries }), { paid: 4.62, left: 15.38 });
  // One that is being filmed may still charge its limit.
  assert.deepEqual(filmed({ budget, entries, going: 4 }), { paid: 4.62, left: 11.38 });
  assert.deepEqual(filmed({ budget: { ...budget, films: 0 } }), { paid: 0, left: 0 });
});

test('how likely it is to have sold nothing by luck alone', () => {
  assert.equal(chanceOfNone(0, 40), 1);
  assert.ok(Math.abs(chanceOfNone(120, 40) - 0.05) < 0.001);
  assert.equal(chanceOfNone(100, 0), null);
  // His 42 signups by the 23rd, when seven in a hundred buy.
  assert.ok(Math.abs(chanceOfNoneOf(42, 0.07) - 0.047) < 0.001);
  assert.equal(BUDGET.settle, 12 * 3_600_000);
});

test('an ad that starts tomorrow takes nothing of today, and all of each day after it', () => {
  const now = Date.parse('2026-12-28T09:00:00Z');
  const budget = normalizeBudget({ ...BASE, total: 300, day: 40 });
  // One went off this morning: it may have spent its whole day already.
  const groups = [
    { launch: 'l', hooks: ['a'], daily: 20, on: false, since: Date.parse('2026-12-26T08:00:00Z'), off_at: now - 3_600_000, last_off_at: null, ends: null },
    { launch: 'l', hooks: ['b'], daily: 20, on: true, since: Date.parse('2026-12-26T08:00:00Z'), off_at: null, last_off_at: null, ends: Date.parse('2026-12-31T23:00:00Z') },
  ];
  const input = { budget, days: { at: new Date(now).toISOString(), rows: [] }, groups, now, zone: 'Europe/Madrid' };
  const [starts, ends] = [Date.parse('2026-12-28T23:00:00Z'), Date.parse('2026-12-31T23:00:00Z')];
  const today = refusal(input, { launch: 'l', hooks: ['c'], daily: 20, ends });
  assert.deepEqual([today.on, today.today, today.would], ['day', true, 60]);
  assert.equal(refusal(input, { launch: 'l', hooks: ['c'], daily: 20, starts, ends }), null);
  const then = weigh({ ...input, groups: withChange(groups, { launch: 'l', hooks: ['c'], daily: 20, starts, ends }, now) });
  assert.deepEqual(then.each.map((one) => [one.day, one.may]), [['2026-12-28', 40], ['2026-12-29', 40], ['2026-12-30', 40], ['2026-12-31', 40]]);
});
