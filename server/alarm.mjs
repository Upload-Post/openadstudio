// The alarm clock of somebody's agent, in the web version: where it is called, when that was and whether it came, and what
// is looked after when nobody does. When and with what words is wake.mjs's, which has no disk and no network.
//
// On the disk, `alarm.json` beside the settings: one address for all the businesses of a person, because it is one agent
// that comes. The whole address and its key are with the secrets: whoever has them can put somebody's AI to work. And
// `agency/seen.json` in each business: how things stood when its agent last looked.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';

import { VISIT_MS, isRunByAgent, noteDone, readBook, readBudget } from './agency.mjs';
import { called as quoted, nameOf } from './agent.mjs';
import { answeredIn } from './asks.mjs';
import { requestsOf } from './cloud/jobs.mjs';
import { cloud, currentWorkspace, deleteSecret, getSecret, home, readJson, setSecret, writeJson } from './config.mjs';
import { countedBy, mostFor } from './conversions.mjs';
import { readConversion } from './counting.mjs';
import { isRefusedIn, readLaunch, standingOf, turnOff } from './launch.mjs';
import { tellThere } from './outside.mjs';
import { decisionOf, readResults } from './results.mjs';
import { busyRun } from './runs.mjs';
import { videoMarks } from './studio.mjs';
import { dayName } from './visit.mjs';
import { DOORS, STANDING, WAKE, addressOf, amiss, answerTo, callOf, expectedAt, nextCall, pictureOf, signed, subscriptionOf, whatHappened, wordsFor } from './wake.mjs';
import { UserError, listBusinesses, workspaceDir } from './workspace.mjs';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** How far apart the mornings of all the people of one server are. */
const SPREAD = 40 * MINUTE;
/** How often somebody may have an address tried by hand in an hour: this server is nobody's way of knocking on doors. */
const TRIES = 10;
/** How many times it is called for the same thing they asked for by hand. After that they are there to see that nobody came. */
const FOR_ONE = 3;
/**
 * One that asked to be told (MCP Events): how long that `lasts` without asking again, and the `least`; how long an address
 * that answered is believed; and how long it is signed with `both` keys when it changes its own.
 */
const EVENTS = { lasts: 7 * DAY, least: 60 * MINUTE, trusted: DAY, both: 60 * MINUTE };
const SECRET = 'alarm';

const file = () => join(home(), 'alarm.json');
const seenFile = (ws) => join(workspaceDir(ws), 'agency', 'seen.json');
const now = () => new Date().toISOString();
const ms = (iso) => Date.parse(iso ?? '') || 0;
const ids = () => listBusinesses().map(({ id }) => id);
/** How much after the hour this person's agent is called: always the same. */
const spread = () => createHash('sha256').update(cloud()?.person ?? '').digest().readUInt16BE(0) * MINUTE % SPREAD;

function read() {
  const kept = readJson(file());
  return kept?.version === 1 ? kept : { version: 1 };
}
const write = (change) => writeJson(file(), { ...read(), ...change });

/** Where it is called: `{ door, url, key }`, or null with none, when what is kept of it does not open, or when what it asked for is over. */
function address() {
  const { to } = read();
  if (!to) return null;
  try {
    const kept = JSON.parse(getSecret(SECRET)?.value ?? '');
    if (to.door !== 'events') return addressOf(kept);
    if (ms(to.until) <= Date.now()) return null;
    return { door: 'events', url: kept.url, key: kept.key, sub: to.id, old: ms(kept.old?.until) > Date.now() ? kept.old.key : null };
  } catch {
    return null;
  }
}
/** What they call the one that is called there. */
const whoIs = (to) => to.name ?? DOORS[to.door].name;

// ---------------------------------------------------------------- what it is called for

const ON = new Set(['running', 'scheduled', 'review', 'broke']);
const adsIn = (launch) => Object.entries(launch?.ads ?? {}).filter(([, ad]) => ad?.id);

/** How things stand in a business, as wake.mjs compares them. */
function pictureNow(ws) {
  const launch = readLaunch(ws);
  const results = readResults(ws);
  const rows = new Map((launch && results?.launch_id === launch.id ? results.rows : []).map((row) => [row.hook, row]));
  return pictureOf({
    ads: adsIn(launch).map(([id, ad]) => ({ id, launch: launch.id, standing: standingOf(launch, ad), refused: isRefusedIn(launch, id), spend: rows.get(id)?.spend ?? 0, results: rows.get(id)?.signups ?? null })),
    videos: videoMarks(ws).filter(({ hook }) => !launch?.ads?.[hook]?.id).map(({ hook, made_at }) => `${hook}@${made_at}`),
    answered: answeredIn(ws),
  });
}

/**
 * Its agent has just been told how things stand, or, `ended`, has just finished with them. What it did itself is no news
 * to it then; what came from outside meanwhile is, because it read the numbers when it came.
 */
export function tookIn({ ws = currentWorkspace(), ended = false } = {}) {
  const picture = pictureNow(ws);
  const before = ended ? readJson(seenFile(ws)) : null;
  if (before) {
    for (const [key, ad] of Object.entries(picture.ads)) {
      const { refused = false, broke = false, spend = 0, results = null } = before.ads?.[key] ?? {};
      Object.assign(ad, { refused, broke, spend, results });
    }
  }
  writeJson(seenFile(ws), picture);
}

/** What happened in a business since its agent last looked. */
function happenedIn(ws) {
  const before = readJson(seenFile(ws));
  if (!before) return [];
  const launch = readLaunch(ws);
  const counts = countedBy(launch);
  return whatHappened(before, pictureNow(ws), { most: launch ? mostFor(readConversion(ws), counts, launch.account?.currency) : null, sells: counts.money === true });
}

/** Everything of a business that says when its agent should be here. */
function standingIn(ws, { asked } = {}) {
  const launch = readLaunch(ws);
  const { visits } = readBook(ws);
  const ended = visits.findLast((one) => one.ended_at);
  const open = visits.at(-1);
  const budget = isRunByAgent(ws) ? readBudget(ws) : null;
  const [request] = requestsOf(ws);
  return {
    runs: budget ? Math.max(ms(budget.approved_at), ms(budget.changed_at)) : null,
    last: ended ? { began: ms(ended.at), ended: ms(ended.ended_at), next: ms(ended.next) || ms(ended.ended_at) + DAY } : null,
    left: open && !open.ended_at ? { began: ms(open.at), until: ms(open.at) + VISIT_MS } : null,
    on: adsIn(launch).some(([, ad]) => ON.has(standingOf(launch, ad))),
    zone: launch?.account?.timezone ?? null,
    asked: request && !(asked?.id === request.id && asked.calls >= FOR_ONE) ? ms(request.at) : null,
  };
}

/** The next call, whatever business it is for: `{ ws, at, why, again }`, or null: there is nowhere to call, or nothing to call for. */
export function callDue() {
  const { to, came, called = null, calls = [], asked } = read();
  if (!to || !address()) return null;
  const at = Date.now();
  const all = ids().map((ws) => ({ ws, ...standingIn(ws, { asked }) }));
  const here = Math.max(busyRun() ? at + 5 * MINUTE : 0, ms(came) + WAKE.near);
  const visit = Math.max(0, ...all.map(({ left }) => left?.until ?? 0));
  const next = all.flatMap(({ ws, ...one }) => {
    const call = nextCall({ ...one, happened: one.runs && one.last && !one.left ? happenedIn(ws) : [], here, visit, called: called && { at: ms(called.at), misses: called.misses }, calls: calls.map(ms), spread: spread(), now: at });
    return call ? [{ ws, ...call }] : [];
  });
  return next.sort((one, other) => one.at - other.at || Number(other.ws === currentWorkspace()) - Number(one.ws === currentWorkspace()))[0] ?? null;
}

// ---------------------------------------------------------------- the call

/** Says it to one address, and answers how it went: `{ ok, words, link }`. `ways` are the tests' own. */
async function say(to, call, ways) {
  const name = whoIs({ name: read().to?.name, ...to });
  try {
    const answer = await tellThere(to.url, { ...callOf(to, call), ...ways });
    return { ...answerTo(to.door, answer, name), ...(to.door === 'events' && answer.status === 410 ? { gone: true } : {}) };
  } catch {
    // What went wrong on the way is of their server or of the line, and nothing of it helps them.
    return { ok: false, words: `${name === 'your agent' ? 'Your agent' : name} could not be reached at that address.`, link: null };
  }
}

/** Calls their agent for a business, and writes down that it did before it does: a call that is cut halfway is not made twice. */
async function call({ ws, why, again = false }, ways = {}) {
  const to = address();
  if (!to) return null;
  const at = now();
  const id = `wake_${randomBytes(12).toString('hex')}`;
  const { called: before, calls = [], asked } = read();
  const [request] = requestsOf(ws);
  write({
    called: { id, at, why, ws, misses: again ? (before?.misses ?? 0) + 1 : 1, ok: null, words: null, link: null },
    calls: [...calls.filter((one) => ms(one) > Date.now() - DAY), at],
    ...(why.includes('asked') && request ? { asked: { id: request.id, calls: asked?.id === request.id ? asked.calls + 1 : 1 } } : {}),
  });
  const business = ws === currentWorkspace() ? null : ws;
  const { gone = false, ...answer } = await say(to, { text: wordsFor(why, { business }), id, at, why, business }, ways);
  const { called } = read();
  // It says that it wants to hear no more: whoever is told next is somebody else.
  if (gone) nowhere();
  else if (called?.id === id) write({ called: { ...called, ...answer } });
  return { why, ...answer };
}

/** Calls whoever has to be called now, if anybody: `{ why, ok, words }`, or null. */
export async function callIfDue(ways = {}) {
  const due = callDue();
  return due && due.at <= Date.now() ? call(due, ways) : null;
}

/** What an agent that runs the ads is told as it leaves while nothing makes it come back: they never asked for that, and may not know it. */
export const partingWords = () => read().to ? '' : ` If you came because they told you to, nothing makes you come back. If you can schedule work for yourself, offer them to do it every day at 8:00, with these words: “${STANDING}” If you cannot, tell them that Improve has it, under “Have me come by myself”.`;

/** An agent of theirs has just asked for something, wherever it was called from. Written now and then, and always the first time after a call: that is how it is seen to come. */
export function noteCame() {
  const { came, called } = read();
  if (Date.now() - ms(came) > 20_000 || ms(came) < ms(called?.at)) write({ came: now() });
}

// ---------------------------------------------------------------- what the person does

function tried() {
  const { tries = [] } = read();
  const lately = tries.filter((at) => ms(at) > Date.now() - 60 * MINUTE);
  if (lately.length >= TRIES) throw new UserError('That was tried too many times. Wait an hour.');
  write({ tries: [...lately, now()] });
}

/**
 * Keeps where their agent is called, once a call to it was taken: an address that does not work is of no use to anybody.
 * It is a call like the others, so it goes to work at once. `own`: the name of one that has a clock of its own, set in it
 * by them: it is called nowhere, and the page only has to know that it comes.
 */
export async function setAlarm({ own = null, ...given }, ways = {}) {
  if (own !== null) {
    const name = typeof own === 'string' ? own.replace(/[^\p{L}\p{N} .-]/gu, '').trim().slice(0, 40) : '';
    if (!name) throw new UserError('Say which AI it is.');
    // One that asked to be called while they were at it is called: that is more than coming by its own clock.
    const { to } = read();
    if (to?.door === 'events' && ms(to.until) > Date.now() && to.name === name) return alarmState();
    deleteSecret(SECRET);
    write({ to: { door: 'own', name, at: now() }, called: undefined, asked: undefined, ...letGo() });
    return alarmState();
  }
  const to = addressOf(given);
  tried();
  const at = now();
  const id = `wake_${randomBytes(12).toString('hex')}`;
  const answer = await say(to, { text: wordsFor(['try']), id, at, why: ['try'] }, ways);
  if (!answer.ok) throw new UserError(answer.words);
  setSecret(SECRET, JSON.stringify({ url: to.url, key: to.key }));
  const { calls = [] } = read();
  write({ to: { door: to.door, host: new URL(to.url).host, at }, called: { id, at, why: ['try'], ws: currentWorkspace(), misses: 1, ...answer }, calls: [...calls.filter((one) => ms(one) > Date.now() - DAY), at], asked: undefined, ...letGo() });
  return alarmState();
}

/** Calls it because they press the button. */
export async function callNow(ways = {}) {
  if (!address()) throw new UserError('There is nowhere to call yet.');
  tried();
  await call({ ws: currentWorkspace(), why: ['try'] }, ways);
  return alarmState();
}

/** From now on nobody is called. `more`: what else is written down of it. */
function nowhere(more = {}) {
  deleteSecret(SECRET);
  write({ to: undefined, called: undefined, asked: undefined, ...more });
}

/** They stop it on the page. */
export function removeAlarm() {
  nowhere(letGo());
  return alarmState();
}

// ---------------------------------------------------------------- one that asks for it

/**
 * What they let go of on the page and was an agent's own asking: it asks again by itself before its time is over, and
 * would be back a week after they stopped it. Until that time it is told that it was let go of.
 */
function letGo() {
  const { to } = read();
  return to?.door === 'events' && ms(to.until) > Date.now() ? { gone: { id: to.id, until: to.until } } : {};
}

/** Has an address say the word it was just sent, as only whoever is there and has the key can. */
async function verify({ url, key, id }, ways) {
  const challenge = randomBytes(24).toString('base64url');
  const body = { type: 'verification', challenge };
  let answer;
  try {
    answer = await tellThere(url, { headers: { 'x-mcp-subscription-id': id, ...signed({ key, id: `msg_${randomBytes(12).toString('hex')}`, at: now(), body: JSON.stringify(body) }) }, body, ms: 10_000, ...ways });
  } catch (error) {
    throw amiss(-32015, 'That address could not be reached.', error?.name === 'TimeoutError' ? 'timeout' : 'unreachable');
  }
  const said = (() => {
    try {
      return String(JSON.parse(answer.text)?.challenge ?? '');
    } catch {
      return '';
    }
  })();
  const [one, other] = [said, challenge].map((word) => createHash('sha256').update(word).digest());
  if (answer.status < 200 || answer.status > 299 || !timingSafeEqual(one, other)) throw amiss(-32015, 'That address did not answer the challenge.', 'challenge_failed');
}

/**
 * An agent asks to be told when there is something for it, or asks again before its time is over. `by`: its name. It takes
 * the place of another that asked, and never of the address they put on the page themselves: an agent that was misled
 * would have their own called nowhere.
 */
async function subscribe(params, { by, ways }) {
  const { id, url, key, ttl } = subscriptionOf(params, { person: cloud()?.person });
  const { to, gone } = read();
  if (to && !['events', 'own'].includes(to.door)) throw amiss(-32015, `They already gave an address on the dashboard that is called when there is something to do${DOORS[to.door].fits(new URL('https://none.example/')) ? '' : `, in ${whoIs(to)}`}. If they want you to be told instead, they press “Stop it coming by itself” there first.`, 'chosen');
  if (gone?.id === id && ms(gone.until) > Date.now()) throw amiss(-32015, `They let go of this on the dashboard. It can be asked for again on ${dayName(gone.until.slice(0, 10))}.`, 'let_go');
  const mine = to?.door === 'events' && to.id === id ? to : null;
  const before = mine && address();
  let checked = mine?.checked;
  if (!(ms(checked) > Date.now() - EVENTS.trusted)) {
    try {
      tried();
    } catch (error) {
      throw amiss(-32015, error.message, 'too_many');
    }
    await verify({ url, key, id }, ways);
    checked = now();
  }
  const until = new Date(Date.now() + Math.min(Math.max(ttl ?? EVENTS.lasts, EVENTS.least), EVENTS.lasts)).toISOString();
  const old = before && before.key !== key ? { key: before.key, until: new Date(Date.now() + EVENTS.both).toISOString() } : null;
  setSecret(SECRET, JSON.stringify({ url, key, ...(old ? { old } : {}) }));
  write({ to: { door: 'events', name: by, host: new URL(url).host, at: mine?.at ?? now(), id, until, checked }, gone: undefined, ...(mine ? {} : { called: undefined, asked: undefined }) });
  return { id, refreshBefore: until, cursor: null, truncated: Boolean(params.cursor) };
}

/** What an agent asks of the events: `{ result }`, or `{ error }` as the protocol says it. */
export async function askedOfEvents(what, params, { by = 'your agent', ways = {} } = {}) {
  try {
    if (what === 'subscribe') return { result: await subscribe(params, { by, ways }) };
    const { id } = subscriptionOf(params, { person: cloud()?.person, going: true });
    const { to } = read();
    if (to?.door === 'events' && to.id === id) nowhere({ gone: undefined });
    return { result: {} };
  } catch (error) {
    if (!error.said) throw error;
    return { error: error.said };
  }
}

/**
 * What the page shows of it: `to` is where it is called, without what lets anybody call; `next`, when it will be, and
 * `last`, how the last time went: `came` when it did, and `late` once it should have and did not. `words` is what they
 * save in their AI for it.
 */
export function alarmState() {
  const { to = null, called = null, came } = read();
  if (to?.door === 'own') return { to: { door: 'own', name: to.name, host: null, at: to.at }, next: null, last: null, words: STANDING };
  const good = to && address();
  const due = good ? callDue() : null;
  const arrived = called && ms(came) >= ms(called.at) ? came : null;
  return {
    to: good ? { door: to.door, name: whoIs(to), host: to.host, at: to.at } : null,
    next: due ? new Date(Math.max(due.at, Date.now())).toISOString() : null,
    last: good && called ? { at: called.at, why: called.why, ok: called.ok, problem: called.words, link: called.link, came: arrived, late: !arrived && called.ok !== false && Date.now() - ms(called.at) > WAKE.come } : null,
    words: STANDING,
  };
}

// ---------------------------------------------------------------- when nobody comes

/**
 * An agent was to run these ads and has been away for more than a day after it should have come: what only loses money
 * goes off, by the same sums the page has always had (decide.mjs), and nothing else is done. The rest goes on inside what
 * the owner approved, which ends by itself. Answers the ads that went off.
 */
export async function careFor(ws, { fetchImpl } = {}) {
  const { runs, last, left, on, zone } = standingIn(ws);
  if (!runs || !on) return [];
  const due = expectedAt({ runs, last, left, on, zone });
  if (Date.now() < due + WAKE.absent) return [];
  const launch = readLaunch(ws);
  const off = [];
  for (const hook of decisionOf(launch, readResults(ws), ws)?.off ?? []) {
    try {
      await turnOff({ hook, ws, fetchImpl });
      noteDone({ what: `Turned off ${quoted(nameOf({ launch: { launch } }, hook))}`, kind: 'off', ad: hook, by: 'OpenAdStudio', why: `Nobody has come to run these ads since ${dayName(new Date(last?.ended ?? runs).toISOString().slice(0, 10))}, and this one only lost money.` }, ws);
      off.push(hook);
    } catch (error) {
      // TikTok did not take it: it is tried again the next time the numbers are read.
      if (!(error instanceof UserError)) throw error;
    }
  }
  return off;
}
