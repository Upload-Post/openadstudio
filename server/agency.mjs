import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { called, moneyOf, nameOf, readyOf, whereOf } from './agent.mjs';
import { BUDGET, adKey, filmed, isOpen, normalizeBudget, refusal, weigh, withChange } from './budget.mjs';
import { addDays, dayIn, midnight } from './clock.mjs';
import { currentWorkspace, readJson, writeJson } from './config.mjs';
import { countedBy, kindOf, mostFor } from './conversions.mjs';
import { readConversion, setConversion } from './counting.mjs';
import { limitsIn } from './currency.mjs';
import { daysNow, fetchDays, readDays } from './days.mjs';
import { mayRunThere, pauseThere, recordsThere } from './elsewhere.mjs';
import * as ads from './launch.mjs';
import { AD_NETWORKS } from './networks.mjs';
import * as notebook from './notebook.mjs';
import { fetchResults } from './results.mjs';
import { busyRun, cancelRun } from './runs.mjs';
import { filmsAtFal, paidEntries } from './studio.mjs';
import { briefOf, dayName, sumOf } from './visit.mjs';
import { UserError, readWorkspace, workspaceDir } from './workspace.mjs';

export { dayName };

/**
 * An agent that runs the ads of a business by itself, inside the money its owner approved once.
 *
 * The thinking is all the agent's: which ad goes off, which one gets more days, what is written and filmed next, and why.
 * This holds what it cannot be trusted to hold by itself: the money (budget.mjs says what fits, and nothing else is done),
 * and its memory (notebook.mjs). What it did, with its reason and the numbers of that moment, is written down by the server
 * and shown to the owner, who can stop everything with one button.
 *
 * On the disk, in `agency/`: `budget.json`, the owner's yes, which only the owner writes; and `notebook.json`.
 *
 * Ads on X and Pinterest are paid in other accounts and other currencies: they are asked for one by one, as always.
 */

const dir = (ws) => join(workspaceDir(ws), 'agency');
const budgetFile = (ws) => join(dir(ws), 'budget.json');
const bookFile = (ws) => join(dir(ws), 'notebook.json');
const now = () => new Date().toISOString();
const cents = (value) => Math.round(value * 100) / 100;

export const readBudget = (ws = currentWorkspace()) => normalizeBudget(readJson(budgetFile(ws)));
export const readBook = (ws = currentWorkspace()) => notebook.normalizeNotebook(readJson(bookFile(ws)));
/** Changes the notebook on file with nothing waited for in between, and answers what was made. */
function write(ws, fn) {
  const { book, made } = fn(readBook(ws), now());
  writeJson(bookFile(ws), book);
  return made;
}

/** Whether an agent may act by itself on the ads of this business now. */
export function isRunByAgent(ws = currentWorkspace()) {
  const budget = readBudget(ws);
  return isOpen(budget, Date.now(), zoneOf(ws));
}
/** Whether an agent has run the ads of this business, or may: what is done by hand is written down for it too. */
export const isUsed = (ws = currentWorkspace()) => Boolean(readBudget(ws)) || readBook(ws).visits.length > 0;
const zoneOf = (ws) => ads.launches(ws).find((launch) => launch.account)?.account.timezone ?? null;

/** Reads what the ads did: the numbers of the launch, and those of each day once an agent runs them, which is what its budget is counted from. */
export async function readNumbers({ ws = currentWorkspace(), fetchImpl } = {}) {
  await fetchResults({ ws, fetchImpl });
  // Without them the last ones stay, and the page says of when they are.
  if (isUsed(ws)) await fetchDays({ ws, fetchImpl }).catch((error) => { if (!(error instanceof UserError)) throw error; });
}

// ---------------------------------------------------------------- the money

/** Money moves one thing at a time: two that fit alone may not fit together. */
let turn = Promise.resolve();
function inTurn(work) {
  const mine = turn.then(work);
  turn = mine.catch(() => {});
  return mine;
}

/**
 * The camera's part of it: what was paid since the yes, what a filming at work or a film fal still has may charge, and what
 * fal may have charged for one that was stopped or never answered (`maybe`), which it does not say.
 */
function cameraOf(ws, budget) {
  const run = busyRun();
  const cap = run?.task === 'make-creatives' && run.workspace === ws ? (run.cap_usd ?? 0) : 0;
  const { held, maybe } = filmsAtFal(ws, { since: budget.approved_at });
  return { ...filmed({ budget, entries: paidEntries(ws), going: Math.max(cap, held) + maybe }), maybe };
}

/** Work that writes the launch, step by step: nothing else touches the ads until it ends. */
export function adsAtWork() {
  if (['launch-ads', 'add-ad', 'put-ad'].includes(busyRun()?.task)) throw new UserError('An ad is being prepared. Wait for it to finish.');
}

/** How long what TikTok said of the ads holds: whoever does three things in a row asks once. */
const SEEN_MS = 60_000;
/** Reads how the ads stand on TikTok: the owner may have turned one on, off, or given it another budget there. When it does not say, what is on file. */
async function lookAgain(ws) {
  const launch = ads.readLaunch(ws);
  if (!launch?.live_since || Date.now() - Date.parse(launch.checked_at ?? '') < SEEN_MS) return;
  await ads.refresh({ ws }).catch((error) => { if (!(error instanceof UserError)) throw error; });
}

/** Every budget a day there is: of the launch on file, and of the ones put away, which were off by then, whatever their file says. In another currency it is another budget. */
function groupsOf(ws, at) {
  const [here, ...before] = ads.launches(ws);
  const same = before.filter((one) => (one.account?.currency ?? null) === (here.account?.currency ?? null));
  return here ? [...ads.budgetsOf(here, at), ...same.flatMap((one) => ads.budgetsOf(one, at).map((group) => ({ ...group, on: false })))] : [];
}

/** What the sums of budget.mjs are made from. `fresh`: the ads and their numbers are read again first, when they are not of just now. */
async function sums(ws, { fresh = false } = {}) {
  if (fresh) await lookAgain(ws);
  const days = fresh && ads.readLaunch(ws)?.live_since ? await daysNow({ ws }).catch((error) => {
    // With no numbers at all every day counts whole, which is never too little.
    if (error instanceof UserError) return { at: null, zone: null, currency: '', told: null, rows: [], late: error.message };
    throw error;
  }) : readDays(ws);
  const at = Date.now();
  return { budget: readBudget(ws), days, groups: groupsOf(ws, at), now: at, zone: zoneOf(ws) };
}

/** Why something does not fit, as the agent is told, with what would. `input` and `change` are the ones refused. */
function sayRefusal(why, input, change) {
  const { budget, zone } = input;
  const money = (value) => moneyOf(value, budget.currency);
  const back = 'Only the owner changes the budget. If they should, say so and why in the line you leave them; with "ask": true this one thing is asked to them.';
  if (why.on === 'closed') return `The budget is ${budget.state === 'stopped' ? 'stopped' : 'over'}, so nothing more can be turned on. ${back}`;
  if (why.on === 'until') return `The budget is good until ${dayName(why.until)}, and nothing may run after that day. Give it fewer days.`;
  if (why.on === 'total') return `It does not fit: it needs ${money(why.needs)}, and ${money(why.left)} of the ${money(budget.total)} are free. What is on its way counts too: an ad you turn off gives back the days it has left. ${back}`;
  const tomorrow = midnight(addDays(dayIn(zone, input.now), 1), zone) + 1;
  const later = why.today && !refusal({ ...input, now: tomorrow }, change);
  return `It does not fit: ${why.today ? 'today' : dayName(why.day)} would come to ${money(why.would)} of the ${money(why.most)} that one day may take. ${later ? 'It fits from tomorrow: what went off today may have spent its whole day already. A new ad can start then by itself, with "start": "tomorrow"; one that is there is turned on tomorrow.' : 'Turn another one off, or give it less a day.'}`;
}

/** The same in one line for the owner, when they are asked for it all the same. */
function sayPast(why, { budget }) {
  const money = (value) => moneyOf(value, budget.currency);
  if (why.on === 'until') return `It goes past the approved budget: that is good until ${dayName(why.until)}, and this runs after it.`;
  if (why.on === 'total') return `It goes past the approved budget: ${money(why.left)} of the ${money(budget.total)} are left, and this needs ${money(why.needs)}.`;
  if (why.on === 'day') return `It goes past the approved budget: ${why.today ? 'today' : dayName(why.day)} would come to ${money(why.would)} of the ${money(why.most)} for one day.`;
  return null;
}
const pastOf = (message, past) => Object.assign(new UserError(message), { past });

/** One thing of `money` as budget.mjs takes it. */
const changeOf = (money, { hooks, daily, starts_at = null, ends_at, apart = false }) => ({ launch: money.launch, hooks, daily, apart, starts: starts_at ? Date.parse(starts_at) : null, ends: Date.parse(ends_at) });

/**
 * Whether something fits in the budget, beside what waits for the owner's yes already (`waiting`, more of the same).
 * `money` is what it would change: `{ film }`, the dollars it may cost, or `{ launch, currency, budgets: [{ hooks, daily,
 * starts_at, ends_at, apart }] }`, the budgets a day it turns on. Answers null when there is no budget, `true` when it fits, and
 * throws the reason when it does not.
 */
async function room({ money, ws, waiting = [] }) {
  const input = await sums(ws, { fresh: !('film' in money) });
  const { budget } = input;
  if (!isOpen(budget, input.now, input.zone)) return null;
  if ('film' in money) {
    const { left } = cameraOf(ws, budget);
    if (money.film > left + 0.005) throw pastOf(`It does not fit: it may cost ${moneyOf(money.film, 'USD')}, and ${moneyOf(left, 'USD')} of the ${moneyOf(budget.films, 'USD')} for filming are left. Only the owner changes that. With "ask": true it is asked to them, for this once.`, `It goes past the approved budget: ${moneyOf(left, 'USD')} of the ${moneyOf(budget.films, 'USD')} for filming are left.`);
    return true;
  }
  if (money.currency !== budget.currency) throw new UserError(`The budget is in ${budget.currency} and these ads are paid in ${money.currency}. The owner has to approve another one.`);
  let groups = input.groups;
  for (const one of waiting.filter((other) => other.launch)) for (const budgeted of one.budgets) groups = withChange(groups, changeOf(one, budgeted), input.now);
  for (const budgeted of money.budgets) {
    const change = changeOf(money, budgeted);
    const why = refusal({ ...input, groups }, change);
    if (why) throw pastOf(sayRefusal(why, { ...input, groups }, change), sayPast(why, input));
    // The next one has to fit beside this one.
    groups = withChange(groups, change, input.now);
  }
  return true;
}

/** Before the owner's yes to something their agent left waiting is acted on: what they said the ads may spend still holds. */
export async function fitsStill({ money, ws = currentWorkspace() }) {
  if (await room({ money, ws })) return;
  throw new UserError(`The budget is ${readBudget(ws)?.state === 'stopped' ? 'stopped' : 'over'}, so this was not done.`);
}
/** The same, and it is done with nothing else moving money in between: two that they say yes to at once may not fit together. */
export const doneInside = ({ money, act, ws = currentWorkspace() }) =>
  inTurn(async () => {
    if (!('film' in money)) adsAtWork();
    await fitsStill({ money, ws });
    return act();
  });

/**
 * How far past their budget something goes that an agent asks them for all the same, for whoever answers. Null when it fits,
 * and when there is no budget it could be past of.
 */
export async function pastBudget({ money, waiting = [], ws = currentWorkspace() }) {
  if (!money || !isRunByAgent(ws)) return null;
  try {
    await room({ money, ws, waiting });
    return null;
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    return error.past ?? null;
  }
}

/**
 * Runs what an agent asked for when the budget has room for it, and writes down that it was done. Answers null when there
 * is no budget (the owner is asked, as always), and `{ ask: true, why }` when it fits and the owner looks at it first: a
 * video nobody saw or, whatever they said of those, an ad that opens a page that is not surely theirs (`away`, asks.mjs isAway).
 * Throws the reason when it does not fit. `priced` is what asks.mjs made of it, and `act` does it.
 *
 * Every action needs its `why`. Money for something new needs an open test about it: what nobody asked themselves
 * beforehand teaches nothing.
 */
export function insideBudget({ priced, why, by, waiting = [], act, ws = currentWorkspace() }) {
  const { money, tested = [] } = priced;
  if (!money || !isRunByAgent(ws)) return null;
  const reason = notebook.reasonOf({ why });
  const book = readBook(ws);
  const loose = tested.filter((id) => !notebook.testOf(book, id));
  if (loose.length) throw new UserError(`No open test is about ${loose.join(' or ')}. Write first what you want to find out with it: agency {"action":"test","question":"…","change":"…","expects":"…","enough":"…","look":"${addDays(dayIn(zoneOf(ws)), 3)}","ads":${JSON.stringify(tested)}}`);
  return inTurn(async () => {
    // Asked again now that it is its turn: what went before may have begun to put an ad in.
    if (!('film' in money)) adsAtWork();
    if (!(await room({ money, ws, waiting }))) return null;
    // Whoever reads what others wrote may be led to a page of somebody else: that is theirs to say yes to, whatever they let it do.
    if (money.away || (money.unseen && readBudget(ws).show_first)) return { ask: true, why: reason, ...(money.away ? { away: true } : {}) };
    const done = await act();
    noteDone({ what: priced.title, kind: priced.what, ad: priced.hooks?.[0] ?? null, ...(priced.hooks?.length > 1 ? { ads: priced.hooks } : {}), why: reason, by, amount: priced.amount, currency: priced.currency }, ws);
    return done;
  });
}

/** Writes down something done to an ad, with its numbers so far: by the agent with its reason, or by the owner's own hand. */
export function noteDone({ ad = null, ...entry }, ws = currentWorkspace()) {
  const launch = ads.readLaunch(ws);
  const rows = ad && launch ? (readDays(ws)?.rows ?? []).filter((row) => row.launch === launch.id && row.hook === ad) : [];
  const { spend, impressions, clicks, signups, results } = sumOf(rows);
  return write(ws, (book, at) => notebook.noteDone(book, { ad, ...entry, numbers: rows.length ? { spend: cents(spend), impressions, clicks, signups, results } : null }, { at }));
}

// ---------------------------------------------------------------- what the owner does

/** What a budget for this business has to be: the currency, the least and the most a day, and what a form opens with. */
export function budgetLimits(ws = currentWorkspace()) {
  const currency = ads.billedIn(ads.readLaunch(ws));
  const { daily, minDaily, maxDaily } = limitsIn(currency);
  return { currency, daily, least: minDaily, most: maxDaily, days: BUDGET.days, max_days: BUDGET.most };
}

/** A budget as somebody asks for it, whole and possible, or the first thing wrong with it. */
export function budgetAsked(given, ws = currentWorkspace()) {
  const { currency, daily, least, most: mostDaily } = budgetLimits(ws);
  if (!currency) throw new UserError('Connect your TikTok ads first: the budget is in the currency of your ad account.');
  const money = (value) => moneyOf(value, currency);
  const number = (value, what, { zero = false } = {}) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (!zero && value === 0) || value > 1e9) throw new UserError(`${what} is an amount.`);
    return cents(value);
  };
  const total = number(given?.total, 'The most in all');
  const day = number(given?.day, 'The most on one day');
  if (day < least) throw new UserError(`TikTok takes no ad with less than ${money(least)} a day.`);
  if (mostDaily && day > mostDaily) throw new UserError(`${money(day)} a day is more than OpenAdStudio lets an agent spend: ${money(mostDaily)} at most.`);
  if (total < day) throw new UserError('The most in all cannot be less than the most on one day.');
  const films = given.films === undefined || given.films === null ? 0 : number(given.films, 'The most for filming', { zero: true });
  if (films > 1000) throw new UserError('$1,000 at most for filming.');
  const days = given.days ?? BUDGET.days;
  if (!Number.isInteger(days) || days < 1 || days > BUDGET.most) throw new UserError(`It is good for ${BUDGET.most} days at most.`);
  const each = given.most === undefined || given.most === null ? null : number(given.most, 'The most for one');
  return { total, day, films, days, most: each, show_first: given.show_first !== false, currency, daily };
}

/** A budget as it would be from today: what was asked for, its last day, and whether it goes on with the one there is (`goes`), of which `spent` is gone. */
export function budgetOffer(given, ws = currentWorkspace()) {
  const asked = budgetAsked(given, ws);
  const zone = zoneOf(ws);
  const today = dayIn(zone);
  const before = readBudget(ws);
  const goes = Boolean(before) && today <= before.until && before.currency === asked.currency;
  const at = Date.now();
  return { asked, until: addDays(today, asked.days), goes, before, spent: goes ? weigh({ budget: before, days: readDays(ws), groups: groupsOf(ws, at), now: at, zone }).spent : 0 };
}

/**
 * The owner's yes to a budget, given on the dashboard or in their own terminal and never by an agent. One that is still
 * good is changed: what was spent of it stays spent. Once its days are over, or with none before, it starts from here.
 */
export async function approveBudget(given, { ws = currentWorkspace(), by = 'owner' } = {}) {
  budgetAsked(given, ws);
  // What today's ads spent before the yes is not of it.
  const { days: read, zone } = await sums(ws, { fresh: true });
  const { asked, until, goes, before } = budgetOffer(given, ws);
  const at = now();
  const today = dayIn(zone);
  const spent = Object.fromEntries((read?.rows ?? []).filter((row) => row.day === today && row.spend > 0).map((row) => [adKey(row.launch, row.hook), row.spend]));
  const { total, day, films, show_first, currency } = asked;
  // Before the first ads nobody knows here what day it is in the ad account: it may be yesterday there still.
  const first = zone ? today : addDays(today, -1);
  const { stopped_at: _at, stopped_by: _by, ...kept } = before ?? {};
  writeJson(budgetFile(ws), { ...(goes ? { ...kept, changed_at: at } : { id: randomBytes(4).toString('hex'), approved_at: at, from: { day: first, spent } }), state: 'on', total, day, films, show_first, currency, until, approved_by: by });
  if (asked.most) setConversion({ most: asked.most }, { ws, by: 'owner', currency });
  return readBudget(ws);
}

/**
 * Stops everything: the agent may spend nothing more, and every ad goes off, on every network. The budget goes first, and
 * then whatever is putting an ad in right now. Every campaign is told to stop, also one with nothing on by its file: TikTok
 * may take tomorrow an ad that it turned down today, and the owner may have turned one on there. `hand`: a person did, and
 * not their agent.
 */
export async function stopAll({ ws = currentWorkspace(), by = 'owner', hand = true, fetchImpl } = {}) {
  const budget = readBudget(ws);
  if (budget) writeJson(budgetFile(ws), { ...budget, state: 'stopped', stopped_at: now(), stopped_by: by });
  const failed = [];
  const off = async (name, work) => {
    try {
      await work();
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      failed.push(`${name}: ${error.message}`);
    }
  };
  const run = busyRun();
  if (run?.id && run.workspace === ws && ['add-ad', 'put-ad'].includes(run.task)) cancelRun(run.id, { by: hand ? 'page' : 'agent' });
  const launch = ads.readLaunch(ws);
  if (launch?.campaign?.id && Object.keys(launch.ads ?? {}).length) await off('TikTok', () => ads.pause({ ws, fetchImpl }));
  for (const record of recordsThere(ws)) if (mayRunThere(record) || Object.keys(record.adding ?? {}).length) await off(AD_NETWORKS[record.network].name, () => pauseThere(record.network, { ws, fetchImpl }));
  noteDone({ what: 'Stopped everything', by, ...(hand ? { hand } : {}) }, ws);
  if (failed.length) throw new UserError(`The agent is stopped, but not every ad went off. ${failed.join(' ')} Turn them off on Improve, or in the ads manager of that network.`);
  return readBudget(ws);
}

/** Lets the agent go on with a budget that was stopped. The ads stay as they are: turning them on is the agent's, or the owner's. */
export function goOn({ ws = currentWorkspace() } = {}) {
  const budget = readBudget(ws);
  if (!budget || dayIn(zoneOf(ws)) > budget.until) throw new UserError('That budget is over. Approve a new one.');
  const { stopped_at: _at, stopped_by: _by, ...kept } = budget;
  writeJson(budgetFile(ws), { ...kept, state: 'on', changed_at: now() });
  return readBudget(ws);
}

// ---------------------------------------------------------------- what the agent writes

/** What an agent writes in its notebook: a test it opens or closes, a fact, the end of its visit. Answers what to tell it. */
export function writeDown(body, ws = currentWorkspace()) {
  const today = dayIn(zoneOf(ws));
  if (body?.action === 'test') {
    const known = new Set([...Object.keys(ads.readLaunch(ws)?.ads ?? {}), ...scenesOf(ws)]);
    const odd = (Array.isArray(body.ads) ? body.ads : []).map(String).filter((id) => !known.has(id));
    if (known.size && odd.length) throw new UserError(`${odd.map((id) => called(id.slice(0, 48))).join(' and ')} ${odd.length === 1 ? 'is no ad or scene' : 'are no ads or scenes'} of theirs. There is: ${[...known].slice(0, 30).join(', ')}.`);
    const made = write(ws, (book, at) => notebook.openTest(book, body, { at, today }));
    return `Test ${made.id} is open, until you close it: agency {"action":"close","test":"${made.id}","result":"…","learned":"…","right":true}.`;
  }
  if (body?.action === 'close') return `Test ${write(ws, (book, at) => notebook.closeTest(book, body, { at })).id} is closed, and what you learnt is kept.`;
  if (body?.action === 'fact') return body.forget ? `${write(ws, (book, at) => notebook.noteFact(book, body, { at })).id} is forgotten.` : `Written down as ${write(ws, (book, at) => notebook.noteFact(book, body, { at })).id}.`;
  if (body?.action === 'end') {
    const visit = write(ws, (book, at) => notebook.endVisit(book, body, { at }));
    return `The visit is over, and the owner has your line. You said you will look again on ${dayName(visit.next.slice(0, 10))} at ${visit.next.slice(11, 16)} UTC.`;
  }
  throw new UserError('An action is one of: begin, test, close, fact, unask, end.');
}
const scenesOf = (ws) => (readJson(join(workspaceDir(ws), 'creative', 'plan.json'))?.hooks ?? []).map((hook) => hook?.id).filter((id) => typeof id === 'string');

// ---------------------------------------------------------------- what the agent is told

/** A visit that nobody ended is over after this long: whoever began it is gone. */
export const VISIT_MS = 3 * 3_600_000;

/** Every ad there was, as briefOf takes them: the launch on file first, and what was put away after it. */
function adsOf(ws, state) {
  const said = new Map((state.results?.results?.rows ?? []).map((row) => [row.hook, row.say]));
  return ads.launches(ws).flatMap((launch, index) =>
    ads.everyAd(launch).map(([id, ad]) => {
      // One that another took the place of is on no page any more: only what it spent is told.
      if (!launch.ads[id]) return { id, launch: launch.id, name: ad.label ?? ad.hook, past: true };
      const { standing, daily, ends_at } = ads.standOf(launch, id);
      const { text, page } = whereOf(launch, id);
      return { id, launch: launch.id, name: index ? (ad.label ?? id) : nameOf(state, id), says: ad.say ?? (index ? null : said.get(id)) ?? null, text, page, standing, daily, ends_at, off_at: ad.off_at ?? null, refused: ad.refused ? (ads.refusalOf(ad) ?? 'it does not say why.') : null, note: ad.note ?? null, past: index > 0 };
    })
  );
}

/**
 * What an agent can call, each as it is called. `ran`: whether a new ad goes beside the ones there are, or in a first
 * launch. `refused`: the ad TikTok turned down, when there is one. The days in them are the likely ones, by the clock of
 * the ad account: a small model sends an example as it is.
 */
const callsOf = ({ ran, refused = null, today, zone }) => [
  `agency {"action":"test","question":"…","change":"…","expects":"…","enough":"…","look":"${addDays(today, 3)}","ads":["…"]}: before money goes to something new. Then close, with "test", "result", "learned" and "right" (true or false).`,
  'turn_off {"ads":["…"],"why":"…"}: off at once.',
  'turn_on {"ad":"…","days":3,"why":"…"}: more days, or on again.',
  'work {"what":"write_scenes","words":"…"}: new scenes; say what they have to test, for whom and what they must say. change_scenes changes one that is written.',
  `film {"scenes":["…"],"why":"…"}: from its sketch. ${ran ? 'add_ad {"scene":"…","days":3,"daily_budget":20,"why":"…"}: puts a finished video on TikTok, and with "start":"tomorrow" at midnight.' : 'launch {"scenes":["…"],"daily_budget":20,"days":3}: makes the finished videos ads on TikTok, paused. Then turn_on {"why":"…"} for all of them.'}`,
  ...(refused && ran ? [`add_ad {"scene":"${refused}","ad_text":"…","days":3,"daily_budget":20,"why":"…"}: ${refused} again, once what TikTok objects to is changed: the words beside the video (ad_text), the page it opens (landing_url), or its finish with change_scenes. All of that is free.`] : []),
  'look {"what":"scene","id":"…"} reads a script; "ads" the ads on file, "business" what they sell, "results" every number.',
  'agency {"action":"fact","text":"…","from":"…"} writes down what holds for this business; with "forget" and its id, takes it back.',
  `agency {"action":"end","line":"…","next":"${new Date(midnight(addDays(today, 1), zone) + 8 * 3_600_000).toISOString()}"}: the last thing you do. "line" is for the owner, 400 characters at most; "next" is when you look again, tomorrow at eight unless you have a reason.`,
];

/** The manual of whoever runs the ads, read from the disk each time, as the rest of what an agent is told (agent/). */
const manual = () => readFileSync(new URL('../agent/guides/agency.md', import.meta.url), 'utf8').trim();

/**
 * An agent comes to run the ads: its visit is written down, and it gets how to work and how everything stands. `state` is
 * what the page gets (index.mjs wholeState), read after the numbers were (`notes` say what could not be).
 */
export async function visit({ state, by, notes = [], refused = [], counts: looksAfter = true, ws = currentWorkspace() }) {
  const input = await sums(ws, { fresh: true });
  if (looksAfter) write(ws, (book, at) => notebook.beginVisit(book, { by }, { at }));
  const { budget, days, zone } = input;
  const record = readConversion(ws);
  const launch = ads.readLaunch(ws);
  const counts = record.chosen ? kindOf(record) : countedBy(launch);
  const currency = days?.currency || ads.billedIn(launch) || budget?.currency || 'USD';
  const open = isOpen(budget, input.now, zone);
  const there = Object.values(state.networks ?? {}).filter((net) => Object.keys(net.ads ?? {}).length).map((net) => net.name);
  const mine = adsOf(ws, state);
  const text = briefOf({
    now: input.now,
    zone,
    currency,
    business: readWorkspace(ws).business?.name ?? 'this business',
    counts,
    most: mostFor(record, counts, currency),
    told: days?.told ?? record.checked?.heard === true,
    budget: open ? { record: budget, state: weigh(input), camera: cameraOf(ws, budget) } : null,
    ads: mine,
    days,
    notebook: readBook(ws),
    ready: readyOf(state),
    asks: state.asks ?? [],
    refused: refused.map((one) => `${one.what.replaceAll('_', ' ')} ${one.hooks.filter(Boolean).join(', ')}`),
    notes: [
      ...notes,
      ...(days?.late ? [`${days.at ? 'TikTok did not answer just now, so the numbers are the last ones read' : 'The numbers could not be read'}. ${days.late}`] : []),
      ...(budget && !open ? [budget.state === 'stopped' ? 'The owner stopped the budget: nothing may be turned on, and nothing is asked of them either.' : 'The budget is over. Tell the owner what it brought, and what you would do with another.'] : []),
      ...(there.length ? [`There are ads on ${there.join(' and ')} too, which this does not count: status has them, and whatever costs money there is asked to the owner.`] : []),
    ],
    calls: callsOf({ ran: Boolean(launch?.live_since) && ads.isSmart(launch), refused: mine.find((ad) => !ad.past && ad.refused)?.id, today: dayIn(zone, input.now), zone }),
  });
  return `${manual()}\n\n---\n\n${text}`;
}

// ---------------------------------------------------------------- what the page shows

/** The budget and the notebook as the dashboard shows them, from the disk alone. */
export async function agencyState(ws = currentWorkspace()) {
  const input = await sums(ws);
  const { budget, zone } = input;
  const book = readBook(ws);
  const last = book.visits.findLast((one) => one.ended_at) ?? null;
  const today = dayIn(zone, input.now);
  // What the ads that are on would take of a budget approved now: whoever types one has to know it.
  const { coming, today: { may } } = weigh({ ...input, budget: { total: 0, day: 0, until: addDays(today, BUDGET.days), from: { day: today, spent: {} } } });
  return {
    budget: budget && { ...budget, open: isOpen(budget, input.now, zone), ...weigh(input), camera: cameraOf(ws, budget) },
    ahead: { all: coming, day: may },
    limits: budgetLimits(ws),
    zone,
    visiting: Date.now() - Date.parse(notebook.visiting(book)?.at ?? '') < VISIT_MS ? notebook.visiting(book) : null,
    last,
    visits: book.visits.length,
    did: book.did.slice(-60).reverse(),
    tests: book.tests.slice(-40).reverse(),
    facts: book.facts,
  };
}
