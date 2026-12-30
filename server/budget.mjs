// The budget an owner gives their agent, as arithmetic: what of it is gone, what may still go by itself, and whether one
// more thing fits. The owner says yes once, to these amounts, and inside them the agent acts without asking (asks.mjs).
// Nothing it does can take them further, and nobody changes them but the owner (agency.mjs).
//
// Pure: the budget, what the ads spent by day (days.mjs) and what each may spend now (launch.mjs budgetsOf) in, amounts out.

import { addDays, dayIn, midnight } from './clock.mjs';

const HOUR = 3_600_000;

/**
 * `days`: how long a budget is good for, unless the owner says otherwise, and `most` that it can be.
 * `settle`: TikTok's reports come up to eleven hours late. A day, or an ad that went off, is only known whole this long
 * after it; until then it counts as if it had spent its whole budget of that day.
 */
export const BUDGET = { version: 1, days: 30, most: 90, settle: 12 * HOUR };

const cents = (value) => Math.round(value * 100) / 100;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const amount = (value) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? cents(value) : null);
const when = (value) => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null);
const day = (value) => (/^\d{4}-\d\d-\d\d$/.test(value ?? '') && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) ? value : null);

/**
 * The budget as it can be trusted, or null when it is none: `total` and `day` are the most the ads may spend in all and on
 * one day, in `currency`; `films` the most the camera may cost, in dollars; `until` its last day; `show_first` that a video
 * nobody saw yet waits for the owner; `from` what each ad had spent already on the day it was approved, which is not of this
 * budget. What one sale may cost is with what counts (conversions.mjs): it holds without a budget too.
 */
export function normalizeBudget(raw) {
  const given = isObject(raw) ? raw : {};
  const [total, daily, at, until] = [amount(given.total), amount(given.day), when(given.approved_at), day(given.until)];
  const currency = /^[A-Z]{3}$/.test(given.currency ?? '') ? given.currency : null;
  if (!total || !daily || !at || !until || !currency || typeof given.id !== 'string') return null;
  const from = isObject(given.from) && day(given.from.day) ? given.from : { day: at.slice(0, 10), spent: {} };
  return {
    version: BUDGET.version,
    id: given.id,
    state: given.state === 'on' ? 'on' : 'stopped',
    total,
    day: Math.min(daily, total),
    films: amount(given.films) ?? 0,
    currency,
    until,
    show_first: given.show_first !== false,
    approved_at: at,
    approved_by: typeof given.approved_by === 'string' ? given.approved_by : 'owner',
    ...(when(given.changed_at) ? { changed_at: when(given.changed_at) } : {}),
    from: { day: from.day, spent: Object.fromEntries(Object.entries(isObject(from.spent) ? from.spent : {}).filter(([, spent]) => Number.isFinite(spent) && spent > 0)) },
    ...(when(given.stopped_at) ? { stopped_at: when(given.stopped_at), stopped_by: String(given.stopped_by ?? 'owner') } : {}),
  };
}

/** Whose spending a row of numbers is, or an ad of a launch: names are used again from one launch to the next. */
export const adKey = (launch, hook) => `${launch}/${hook}`;

/**
 * The days one budget a day may have spent more than TikTok has told so far: `days.at` is when its numbers were read. An
 * ad that is on, or was until a while before they were read, may have used its whole budget of that day.
 */
function untold(group, { at, now, zone }) {
  const read = Date.parse(at ?? '');
  const told = (Number.isFinite(read) ? read : 0) - BUDGET.settle;
  const open = new Set();
  const during = (from, to) => {
    if (!(to > told) || !(to > from)) return;
    for (let one = dayIn(zone, Math.max(from, told)); one <= dayIn(zone, to - 1); one = addDays(one, 1)) open.add(one);
  };
  // Until when it may have spent. One turned on this very moment has the day of today before it.
  const until = group.on ? now + 1 : (group.off_at ?? (group.ends !== null && group.ends <= now ? group.ends : -Infinity));
  // One that never ran has nothing to tell.
  if (group.since !== null) {
    during(group.since, Math.min(until, group.ends ?? Infinity));
    // Off and on again since: what it did before that is as late as the rest.
    if (group.last_off_at !== null && group.last_off_at !== undefined) during(group.last_off_at - 24 * HOUR, group.last_off_at);
  }
  return open;
}

/** The days after today that a budget a day is still to spend. One with no end goes on until the budget's last day; one that starts later has none before that. */
function* daysAhead(group, { today, until, zone }) {
  if (!group.on) return;
  const last = group.ends === null ? until : dayIn(zone, group.ends - 1);
  const first = group.since === null ? today : dayIn(zone, group.since);
  for (let one = first > today ? first : addDays(today, 1); one <= last; one = addDays(one, 1)) yield one;
}

/**
 * What of a budget is gone and what may still go, with the ads as they are (`groups`) and their numbers by day (`days`:
 * `{ at, read, rows: [{ launch, hook, day, spend }] }`, with when each launch was read):
 *
 * - `spent`: what TikTok says the ads spent since the yes.
 * - `coming`: what they may spend on top if nobody touches anything: what TikTok has not told yet, and the days they have left.
 * - `left`: what nothing has a claim on. Below zero when the owner turned on more than the budget by hand.
 * - `today`: `{ spent, may, left }`, of the most one day may take.
 * - `each`: the most each day from today on may come to.
 */
export function weigh({ budget, days, groups, now, zone }) {
  const today = dayIn(zone, now);
  const [rows, first] = [days?.rows ?? [], budget.from.day];
  const claimed = new Set();
  const each = new Map([[today, 0]]);
  const add = (one, value) => each.set(one, (each.get(one) ?? 0) + value);
  let [spent, may, todaySpent] = [0, 0, 0];
  for (const group of groups) {
    const told = new Map();
    for (const hook of group.hooks) claimed.add(adKey(group.launch, hook));
    for (const row of rows) if (row.launch === group.launch && group.hooks.includes(row.hook)) told.set(row.day, (told.get(row.day) ?? 0) + row.spend);
    // One put away may have been read hours before the rest, or not since.
    const open = untold(group, { at: days?.read?.[group.launch] ?? days?.at, now, zone });
    const before = group.hooks.reduce((sum, hook) => sum + (budget.from.spent[adKey(group.launch, hook)] ?? 0), 0);
    for (const one of new Set([...told.keys(), ...open])) {
      const known = told.get(one) ?? 0;
      const most = open.has(one) ? Math.max(known, group.daily) : known;
      if (one === today) {
        add(today, most);
        todaySpent += known;
      }
      if (one < first) continue;
      const mine = one === first ? before : 0;
      spent += Math.max(0, known - mine);
      may += Math.max(0, most - mine);
    }
    for (const one of daysAhead(group, { today, until: budget.until, zone })) {
      add(one, group.daily);
      may += group.daily;
    }
  }
  // An ad of a launch that is no longer on file spent its money all the same.
  for (const row of rows) {
    if (claimed.has(adKey(row.launch, row.hook)) || row.day < first) continue;
    const mine = row.day === first ? (budget.from.spent[adKey(row.launch, row.hook)] ?? 0) : 0;
    spent += Math.max(0, row.spend - mine);
    may += Math.max(0, row.spend - mine);
    if (row.day === today) add(today, row.spend);
  }
  return {
    spent: cents(spent),
    coming: cents(may - spent),
    left: cents(budget.total - may),
    today: { day: today, spent: cents(todaySpent), may: cents(each.get(today)), left: cents(budget.day - each.get(today)) },
    each: [...each].sort(([one], [other]) => one.localeCompare(other)).map(([one, value]) => ({ day: one, may: cents(value) })),
  };
}

/** Whether a budget lets anything be done now: it is on, and its last day is not over. */
export const isOpen = (budget, now, zone) => budget?.state === 'on' && dayIn(zone, now) <= budget.until;

/**
 * Whether one more thing fits: `change` is what a budget a day would be once it is done, `{ launch, hooks, daily, ends,
 * starts, apart }`, of an ad that is there or of a new one. Answers null when it fits, or what it runs into:
 *
 * - `{ on: 'closed' }`: the budget was stopped, or its days are over.
 * - `{ on: 'until', until }`: it would run past the last day of the budget.
 * - `{ on: 'day', day, would, most }`: that day would come to more than one day may.
 * - `{ on: 'total', needs, left }`: there is not that much left.
 *
 * What the owner's own ads take past a cap is theirs: only what makes it worse is refused.
 */
export function refusal(input, change) {
  const { budget, groups, now, zone } = input;
  if (!isOpen(budget, now, zone)) return { on: 'closed' };
  if (!(change.ends > now) || dayIn(zone, change.ends - 1) > budget.until) return { on: 'until', until: budget.until };
  const [before, after] = [groups, withChange(groups, change, now)].map((all) => weigh({ ...input, groups: all }));
  const was = new Map(before.each.map((one) => [one.day, one.may]));
  const over = after.each.find((one) => one.may > budget.day + 0.005 && one.may > (was.get(one.day) ?? 0) + 0.005);
  if (over) return { on: 'day', day: over.day, would: over.may, most: budget.day, today: over.day === after.today.day };
  if (after.left < -0.005 && after.left < before.left - 0.005) return { on: 'total', needs: cents(before.left - after.left), left: Math.max(0, before.left) };
  return null;
}

/**
 * The budgets a day as they are once `change` is done: the next thing asked for has to fit beside it. `starts`: when it
 * begins, when that is later than now. `apart`: it is a budget of its own beside the one its ad has: an ad that TikTok turned
 * down goes in again in a campaign of its own, and the ones that shared the first go on spending it.
 */
export function withChange(groups, { launch, hooks, daily, ends, starts = null, apart = false }, now) {
  const isIt = (group) => !apart && group.launch === launch && group.hooks.some((hook) => hooks.includes(hook));
  const there = groups.find(isIt);
  // One that is off, or whose days are over, ran until then: that stays, however soon it goes on again.
  const ran = there && !there.on ? { since: now, last_off_at: there.off_at ?? (there.ends !== null && there.ends <= now ? there.ends : there.last_off_at) } : {};
  const next = there ? { ...there, ...ran, on: true, ends, daily } : { launch, hooks, daily, ends, on: true, since: starts ?? now, off_at: null, last_off_at: null };
  return [...groups.filter((group) => !isIt(group)), next];
}

/**
 * What the camera cost since the yes, out of the ledger (`entries`), with what a filming that has not ended may still
 * charge (`going`): `{ paid, left }`, in dollars. Films paid for a moment before the yes are not of this budget.
 */
export function filmed({ budget, entries = [], going = 0 }) {
  const paid = entries.filter((entry) => Date.parse(entry.at ?? '') >= Date.parse(budget.approved_at) && Number.isFinite(entry.usd)).reduce((sum, entry) => sum + entry.usd, 0);
  return { paid: cents(paid), left: Math.max(0, cents(budget.films - paid - going)) };
}

// ---------------------------------------------------------------- what the numbers can say

/**
 * How likely it is that an ad which sells one for every `most` it spends has sold none by now, by luck alone. It is what
 * tells "too soon" from "it does not sell": at three times the price of one it is one in twenty.
 */
export const chanceOfNone = (spent, most) => (most > 0 && spent >= 0 ? Math.exp(-spent / most) : null);

/** The same when `rate` of the people who came are expected to do it: how likely it is that none of `people` has. */
export const chanceOfNoneOf = (people, rate) => (rate > 0 && rate < 1 && people >= 0 ? (1 - rate) ** people : null);
