import { createHash, randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';

import { countriesOf, moneyOf } from './agent.mjs';
import { cloud, currentWorkspace, ensureDir, readJson, readSettings, updateSettings, writeJson } from './config.mjs';
import { KINDS, countedBy, wordsOf } from './conversions.mjs';
import { kindNow } from './counting.mjs';
import { limitsIn, mostIn } from './currency.mjs';
import { copyKept, kept } from './files.mjs';
import { addDays, addressFor, adText, aheadOf, dayIn, dayNumber, launchState, midnight, notFromHere, ownVideoFile, pageOf, readLaunch, restsUnread, standOf, standingOf, taggedUrl } from './launch.mjs';
import { AD_NETWORKS, adIdOn, isNetwork, networkOfAd, sceneOf } from './networks.mjs';
import { onPinterest } from './pinterest-ads.mjs';
import { RESULTS, assemble, countsOf, decisionOf, readResults } from './results.mjs';
import { creativeState, readPlan, stillFile, videoFile } from './studio.mjs';
import { UploadPostError, undone, withUploadPost } from './uploadpost.mjs';
import { NO_LOGIN, UserError, hasLogin, hostOf, readInputs, safeHttpUrl, withoutLogin, workspaceDir } from './workspace.mjs';
import { onX } from './x-ads.mjs';

/**
 * Ads on the networks besides TikTok (networks.mjs): X and Pinterest. launch.mjs is TikTok's alone and knows nothing of
 * this; what is here never touches its files.
 *
 * One ad is one campaign with one ad group and one film, with a budget and an end of its own, so each is put on, turned
 * off and given more days without touching another. All of a network's ads are in one record, `launch/<network>.json` (its numbers, `launch/<network>-results.json`),
 * written in the shape of launch.json: the sums and the call on each ad are the same functions TikTok's go through.
 *
 * The rules are TikTok's too. Whatever adds money is an offer first, with its amount, and nothing is done unless what was
 * approved is that offer to the letter (`seal`: the account, who it comes out from, the film and its cover where it has
 * one, the words, the page, the countries and the end). Everything is made paused, and written down as it is made: a try that stops halfway goes on
 * where it was, and what was sent and never heard of is looked for before it is sent again. What may be spending never
 * reads as off. Turning off asks nobody and waits for nothing but the change in progress.
 *
 * What each network calls things and how it answers is in its driver (x-ads.mjs, pinterest-ads.mjs): `options` and `lacks`,
 * `connectUrl`, `problems`, `make`, `read`, `guard`, `setEnd`, `on`, `off`, `numbers`, `problem`, `isGone`.
 */
const DRIVERS = { x: onX, pinterest: onPinterest };

/** What an ad starts with and may be: 3 days, 30 at most. A day with less than this left is not counted as one. */
export const THERE = { days: 3, minDays: 1, maxDays: 30, maxCountries: 50 };
const LEAD_MS = 3 * 3_600_000;
/** How long what is known of an ad account is good for. */
const KNOWN_MS = 10 * 60_000;
/** For how long after an ad is turned off its network may still say it is on. */
const SETTLE_MS = 15 * 60_000;
export const MORE_DAYS = 3;
const NAME_MAX = 80;
const SPENDS = new Set(['running', 'scheduled', 'review']);
/** How much of the time a driver asks to wait is waited. The tests wait none. */
export const PACE = { of: Number(process.env.OPENADSTUDIO_PACE ?? 1) };

const money = (value) => Math.round(value * 100) / 100;
const isoOf = (time) => (Number.isNaN(time) ? null : new Date(time).toISOString());
const now = () => new Date().toISOString();
const flat = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const nameOf = (record, id) => `“${record?.ads?.[id]?.label ?? record?.adding?.[id]?.label ?? id}”`;
const network = (id) => AD_NETWORKS[id];

const launchDir = (ws) => join(workspaceDir(ws), 'launch');
const recordFile = (net, ws) => join(launchDir(ws), `${net}.json`);
/** Beside the ads and not in `results/`, which is given to the brain that writes: Pinterest's rules keep its numbers for its own ads. */
const resultsFile = (net, ws) => join(launchDir(ws), `${net}-results.json`);

// ------------------------------------------------------------------ on disk

/** The ads of a network as they are on file, or null while there are none. */
export function readThere(net, ws = currentWorkspace()) {
  const record = isNetwork(net) ? readJson(recordFile(net, ws)) : null;
  return record?.version === 1 && record.network === net && record.ads && /^[\w-]{1,40}$/.test(record.id) ? record : null;
}

function save(record, ws) {
  ensureDir(launchDir(ws));
  writeJson(recordFile(record.network, ws), { ...record, updated_at: now() });
}

/** Changes the record on file with nothing waited for in between, as launch.mjs changeLaunch does. */
function change(net, ws, fn) {
  const record = readThere(net, ws);
  if (record && fn(record) !== false) save(record, ws);
  return record;
}

/** The networks a business has ads on, or had. */
export const recordsThere = (ws = currentWorkspace()) => Object.keys(AD_NETWORKS).map((net) => readThere(net, ws)).filter(Boolean);
/** The record new ads go beside, or null. Ones that came from a computer (launch.mjs notFromHere) are not: a new ad has a record of its own. */
const goneOnWith = (record) => (record?.brought ? null : record);
/** Whether an ad of a record may be spending, or will by itself. */
const isGoing = (record, id) => SPENDS.has(standingOf(record, record.ads[id])) || standingOf(record, record.ads[id]) === 'broke';
export const mayRunThere = (record) => Object.keys(record?.ads ?? {}).some((id) => isGoing(record, id));
/** The scenes that are, or were, an ad on some network: a new scene never takes the name of one. */
export const scenesThere = (ws = currentWorkspace()) => recordsThere(ws).flatMap((record) => [...Object.keys(record.ads), ...Object.keys(record.adding ?? {})].map(sceneOf));

/** The film an ad runs with, and its still: a copy of its own, which nothing is written over. */
export function filmThere(id, ext, ws = currentWorkspace()) {
  if (!networkOfAd(id) || !['mp4', 'jpg'].includes(ext)) return null;
  const file = join(launchDir(ws), 'videos', `${id}.${ext}`);
  return kept(file) ? file : null;
}

// ------------------------------------------------------------- the account

const memory = new Map();
const knownKey = (net) => `${net}_ads`;
/** What was last read of the ad account of a network, or null while nobody asked. A new sign-in at Upload-Post starts it anew. */
export const knownOf = (net) => readSettings().upload_post?.[knownKey(net)] ?? null;

/** What keeps an ad from going there: `{ is, line, connect?, url? }`, or null. `connect` and `label` are the words of its button. */
export function lacksOf(net, known = knownOf(net)) {
  if (!known?.missing) return null;
  const { line = '', connect = null, open = false, url = null, label = null } = DRIVERS[net].lacks[known.missing] ?? {};
  return { is: known.missing, line, ...(connect ? { connect } : {}), ...(open || url ? { url: url ?? network(net).url, label: label ?? `Open ${network(net).manager} ↗` } : {}) };
}

function note(net, known) {
  const read = { ...known, network: net, checked_at: now() };
  memory.set(net, Date.now());
  updateSettings({ upload_post: { ...(readSettings().upload_post ?? {}), [knownKey(net)]: read } });
  return read;
}

/** Asks Upload-Post, in the words of the network when it says no. `what`: what was being done. */
async function onNetwork(net, what, fn, { fetchImpl } = {}) {
  try {
    return await withUploadPost(fn, { fetchImpl });
  } catch (error) {
    if (!(error instanceof UploadPostError)) throw error;
    throw new UserError(`${what}: ${DRIVERS[net].problem(error)}`, { cause: error });
  }
}

/** What an ad account is and what it lacks: `{ known, lacks }`. Kept for ten minutes. An answer that never came changes nothing. */
export async function optionsThere(net, { refresh = false, fetchImpl } = {}) {
  if (!isNetwork(net)) throw new UserError('OpenAdStudio puts ads on TikTok, X and Pinterest.');
  const old = knownOf(net);
  if (!refresh && old && Date.now() - (memory.get(net) ?? 0) < KNOWN_MS) return { known: old, lacks: lacksOf(net, old) };
  const known = note(net, await onNetwork(net, `${network(net).name} did not answer`, (up) => DRIVERS[net].options(up), { fetchImpl }));
  return { known, lacks: lacksOf(net, known) };
}

/** The page where they connect their ad account of a network. */
export async function connectThere(net, { fetchImpl } = {}) {
  if (!isNetwork(net)) throw new UserError('OpenAdStudio puts ads on TikTok, X and Pinterest.');
  const url = await onNetwork(net, `${network(net).name} gave no page to connect from`, (up) => DRIVERS[net].connectUrl(up), { fetchImpl });
  if (!url) throw new UserError(`Upload-Post gave no page to connect ${network(net).name} from. Try again in a while.`);
  memory.delete(net);
  return url;
}

// ---------------------------------------------------------- films and words

/** What tells a film from another one: what is in it where that is known, else how big it is and since when. */
const sealOf = (file) => {
  const { sha256, bytes, stamp } = kept(file);
  return sha256 ?? `${bytes}-${stamp}`;
};

/**
 * The films that can be an ad on a network, the first to put there first: TikTok's best one (`best`), its other ads, then
 * the finished videos of the plan. One that ran on TikTok goes as it ran, from the copy that was kept.
 */
function filmsFor(net, { launch, best = null, ws }) {
  const { plan } = readPlan(ws) ?? {};
  const made = readLaunch(ws);
  const files = (of) => ({ file: of('mp4'), still: of('jpg') });
  const ran = Object.keys(made?.ads ?? {}).filter((scene) => made.ads[scene]?.id && ownVideoFile(scene, 'mp4', ws));
  const films = [...ran].sort((a, b) => (b === best) - (a === best)).map((scene) => {
    const ad = made.ads[scene];
    const own = Boolean(ad.campaign_id);
    return { scene, ...files((ext) => ownVideoFile(scene, ext, ws)), label: ad.label ?? `Version ${made.settings.hooks.indexOf(scene) + 1}`, say: ad.say ?? null, take: ad.take ?? null, text: ad.text ?? made.settings.ad_text ?? null, page: pageOf(ad.url), countries: own && ad.own_video ? null : made.settings.countries };
  });
  for (const [index, video] of (launch.videos ?? []).entries()) {
    if (films.some(({ scene }) => scene === video.hook)) continue;
    const file = videoFile(video.hook, ws);
    if (file) films.push({ scene: video.hook, file, still: stillFile(video.hook, ws), label: video.kind === 'acted' && video.show ? video.show : `Version ${index + 1}`, say: video.say ?? null, take: null, text: null, page: null, countries: null });
  }
  const there = goneOnWith(readThere(net, ws));
  return films
    .filter(({ scene }) => /^[a-z0-9-]{1,40}$/.test(scene) && !there?.ads[adIdOn(net, scene)])
    .map((film) => ({ ...film, title: flat(plan?.hooks?.find((item) => item.id === film.scene)?.end?.title, 100) || null }))
    .sort((a, b) => Boolean(there?.adding?.[adIdOn(net, b.scene)]) - Boolean(there?.adding?.[adIdOn(net, a.scene)]));
}

const codesOf = (value) => [...new Set([value ?? []].flat().map((code) => String(code).trim().toUpperCase()).filter(Boolean))];

/** What an ad says and where it goes: what they said, else what the try that stopped had, else what is known. Throws what is wrong with it. */
function wordsFor(net, { film, given, begun, ws }) {
  const { plan } = readPlan(ws) ?? {};
  const record = readThere(net, ws);
  const made = readLaunch(ws);
  const driver = DRIVERS[net];
  const said = (key, ...rest) => [given[key], begun?.[key], ...rest].find((value) => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && !value.length));
  const page = String(said('page') ?? withoutLogin(said('page', film.page, pageOf(plan?.landing_url), record?.settings.landing_url, pageOf(made?.settings?.landing_url))) ?? '').trim();
  const words = {
    text: String(said('text', film.text, adText(plan?.caption, driver.textMax)) ?? '').replace(/[^\S\n]+/g, ' ').trim(),
    title: flat(said('title', film.title?.slice(0, driver.titleMax), hostOf(page)), 300),
    page,
    ...(driver.button ? { button: driver.button(plan?.call_to_action) } : {}),
    language: /^[a-z]{2}$/.test(plan?.language ?? '') ? plan.language : null,
    countries: codesOf(said('countries', record?.settings.countries, film.countries, made?.settings?.countries, countriesOf(readInputs(ws)?.market))),
  };
  const wrong = [
    ...driver.problems(words),
    !page && 'Say which page the ad opens.',
    hasLogin(page) && NO_LOGIN,
    page && !(safeHttpUrl(page) && new URL(page).protocol === 'https:') && 'The page has to begin with https://.',
    !words.countries.length && 'Name at least one country, as a two-letter code (US, GB, ES).',
    words.countries.some((code) => !/^[A-Z]{2}$/.test(code) || new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' }).of(code) === undefined) && 'Countries go as two-letter codes: US, GB, ES.',
    words.countries.length > THERE.maxCountries && `${THERE.maxCountries} countries at most.`,
  ].filter(Boolean);
  if (wrong.length) throw new UserError(wrong[0]);
  return words;
}

/** The days of a new ad: from now, or from tomorrow when little is left of today, to the midnight after the last one, by the account's clock. */
function daysFrom(zone, days, at) {
  const today = dayIn(zone, at);
  const late = midnight(addDays(today, 1), zone) - at < LEAD_MS;
  const first = late ? addDays(today, 1) : today;
  return { starts_at: isoOf(late ? midnight(first, zone) : at), ends_at: isoOf(midnight(addDays(first, days), zone)) };
}

export function limitsThere(currency) {
  const most = mostIn(currency);
  return { daily: most, minDaily: most ? money(most / 10) : 0.01, maxDaily: limitsIn(currency).maxDaily, days: THERE.days, minDays: THERE.minDays, maxDays: THERE.maxDays };
}

// ------------------------------------------------------------------- offers

/**
 * Putting a film on a network: everything somebody says yes to. `given` are the words they changed. Throws a UserError with
 * the reason when it cannot be done. `launch` is TikTok's state (launchState), which knows the videos that are finished.
 */
function offerPut({ net, scene, days = null, daily = null, given = {}, launch, best = null, films = null, known = knownOf(net), ws = currentWorkspace(), at = Date.now() }) {
  const { name } = network(net);
  if (!known) throw new UserError(`Look at ${name} on Launch first.`);
  const lacks = lacksOf(net, known);
  if (lacks) throw new UserError(lacks.line || `Ads on ${name} are not available in your Upload-Post account.`);
  const id = adIdOn(net, scene);
  const record = readThere(net, ws);
  const same = goneOnWith(record)?.account.id === known.account.id;
  if (record && !same && mayRunThere(record)) throw new UserError(record.brought ? `Turn off the ads on ${name} that came from a computer first. This one goes in a campaign that is made here.` : `Turn off the ads of the other ${name} ad account first.`);
  if (same && record.ads[id]) throw new UserError(`${nameOf(record, id)} is one of these ads already.`);
  const film = (films ?? filmsFor(net, { launch, best, ws })).find((item) => item.scene === scene);
  if (!film) throw new UserError(`${typeof scene === 'string' && scene ? `“${scene}”` : 'That'} is not a finished video that can go on ${name}.`);
  const begun = same ? record.adding?.[id] : null;
  const { currency, timezone } = known.account;
  const limits = limitsThere(currency);
  const each = daily ?? begun?.daily_budget ?? limits.daily;
  const long = days ?? begun?.days ?? THERE.days;
  if (!Number.isInteger(long) || long < THERE.minDays || long > THERE.maxDays) throw new UserError(`Days are a whole number, ${THERE.maxDays} at most.`);
  if (!(typeof each === 'number' && each >= limits.minDaily)) throw new UserError(`${name} takes ${moneyOf(limits.minDaily, currency)} a day or more.`);
  if (limits.maxDaily && each > limits.maxDaily) throw new UserError(`${moneyOf(each, currency)} a day is too much for a test. ${moneyOf(limits.maxDaily, currency)} at most.`);
  const words = wordsFor(net, { film, given, begun, ws });
  const amount = money(money(each) * long);
  const { left } = known.pays ?? {};
  const offer = {
    hook: id, scene, network: net, label: `${film.label} on ${name}`, days: long, daily: money(each), currency, amount, ...daysFrom(timezone, long, at),
    account: known.account, from: known.from, pays: known.pays?.id ?? null, film: sealOf(film.file), ...(cloud() && DRIVERS[net].covers && film.still ? { cover: sealOf(film.still) } : {}), ...words, notice: DRIVERS[net].notice(words.language),
    ...(Number.isFinite(left) && left < amount ? { left } : {}),
  };
  const seal = createHash('sha256').update(JSON.stringify([record && same ? record.id : null, offer.account.id, offer.from.id, offer.film, words, offer.days, offer.daily, offer.ends_at, ...(offer.cover ? [offer.cover] : [])])).digest('hex').slice(0, 24);
  return { offer: { ...offer, seal, ...(begun && !begun.off ? { begun: true, ...(begun.why ? { why: begun.why } : {}) } : {}) }, film };
}

/** An offer for a film as it is now: read from the disk, for an agent's question and for a yes. The ads it would put away are read there first. */
export async function offerThere({ network: net, scene, days, daily, given, ws = currentWorkspace(), launch = null }) {
  if (!isNetwork(net)) throw new UserError('OpenAdStudio puts ads on TikTok, X and Pinterest.');
  if (goneOnWith(readThere(net, ws))?.account.id !== knownOf(net)?.account?.id) await sureThere(net, { ws });
  return offerPut({ net, scene, days, daily, given, launch: launch ?? (await launchState(ws, await creativeState(ws))), ws }).offer;
}

const CHANGED = 'Something changed since you were asked: the film, the words, the account or the day it ends. Look at it again.';
const agree = (yes, { amount, seal }) => {
  if (typeof yes.approved !== 'number' || Math.abs(yes.approved - amount) > 0.005) throw new UserError('The amount changed. Read it again and confirm.');
  if (yes.seal !== seal) throw new UserError(CHANGED);
};
/** Whether a refusal says that what was approved is not what there is, and it has to be asked again. */
export const isChanged = (message) => message === CHANGED || /^The amount changed| ends on another day now/.test(message ?? '');

/**
 * Turning an ad on as it was, or with `days` more: `{ hook, days, daily, currency, amount, ends_at }`. Throws the reason when
 * it cannot be done.
 */
export function offerOnThere({ record, id, days = 0, at = Date.now() }) {
  const ad = record?.ads?.[id];
  const { name } = network(networkOfAd(id));
  if (!ad?.id) throw new UserError('That is not one of these ads.');
  notFromHere(record, network(record.network).manager);
  const stands = standingOf(record, ad, at);
  const zone = record.account.timezone;
  if (!Number.isInteger(days) || days < 0 || days > THERE.maxDays) throw new UserError(`Days are a whole number, ${THERE.maxDays} at most.`);
  if (stands === 'rejected') throw new UserError(`${name} did not approve ${nameOf(record, id)}. ${network(record.network).manager} says why.`);
  if (stands === 'broke') throw new UserError(`${name} cannot charge your card. Look at it in ${network(record.network).manager}.`);
  if (ad.state === 'deleted') throw new UserError(`${nameOf(record, id)} is no longer on ${name}.`);
  const ends = Date.parse(ad.ends_at ?? '');
  // One that was left with no end there would run for ever: nobody can say what it would cost.
  if (Number.isNaN(ends)) throw new UserError(`${name} says ${nameOf(record, id)} has no end, so what it may spend cannot be told. Give it one in ${network(record.network).manager}.`);
  if (stands === 'over' && !days) throw new UserError(`The days of ${nameOf(record, id)} are over. Give it more days to turn it on.`);
  if (SPENDS.has(stands) && !days) throw new UserError(`${nameOf(record, id)} is on already.`);
  const daily = Number(ad.daily_budget) || 0;
  const amountLeft = ends > at ? daily * (dayNumber(zone, ends - 1) - dayNumber(zone, Math.max(at, Date.parse(ad.starts_at ?? '') || 0)) + 1) : 0;
  const last = ends > at ? dayIn(zone, ends - 1) : addDays(dayIn(zone, at), -1);
  return {
    hook: id, days, daily, currency: record.account.currency,
    amount: money((SPENDS.has(stands) ? 0 : amountLeft) + daily * days),
    ends_at: days ? isoOf(midnight(addDays(last, days + 1), zone)) : ad.ends_at,
  };
}

const attempt = (offer) => {
  try {
    return offer();
  } catch (error) {
    if (error instanceof UserError) return null;
    throw error;
  }
};

// ----------------------------------------------------------- one at a time

/** What changes the ads of a network goes one after another, whole. What was turned off meanwhile is seen before each switch. */
const turns = new Map();
function inTurn(key, work) {
  const mine = (turns.get(key) ?? Promise.resolve()).then(work);
  turns.set(key, mine.catch(() => {}));
  return mine;
}
const stops = new Map();
const stop = (ws, id) => stops.set(`${ws}/${id}`, (stops.get(`${ws}/${id}`) ?? 0) + 1);
/** Answers a function that throws once the ad was turned off after this was called. */
function sinceNow(ws, id) {
  const before = stops.get(`${ws}/${id}`);
  return () => {
    if (stops.get(`${ws}/${id}`) !== before) throw new UserError('It was turned off while it was being turned on, so it stays off.');
  };
}
/** The ads being put somewhere now, by their network: `<business>/<network>`. */
const making = new Set();
/** Whether an ad is being made, turned on or off on any network: a process told to leave waits for that. */
export const busyThere = () => making.size > 0;

const waitFor = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error('Stopped.'));
    const timer = setTimeout(resolve, Math.round(ms * PACE.of));
    signal?.addEventListener('abort', () => (clearTimeout(timer), reject(signal.reason ?? new Error('Stopped.'))), { once: true });
  });

// ------------------------------------------------------- putting an ad there

/** Whether a yes can be done, before the run begins. `yes`: `{ network, hook: the scene, days, daily, given, approved, seal }`. */
export async function checkPut(yes, { ws = currentWorkspace() } = {}) {
  const offer = await offerThere({ ...yes, scene: yes.hook, ws });
  agree(yes, offer);
  return offer;
}

/** Keeps a record that a new one takes the place of. Not among TikTok's earlier launches (launch/history/), which are read as such. */
const putAside = (record, ws) => writeJson(join(launchDir(ws), `${record.network}-${record.id}.json`), record);

/**
 * Reads how the ads of a record stand before it is put away, as launch.mjs sureTheyAreOff does with TikTok's, and refuses
 * while it is not known. What is on there is on in the file after it, with its way to turn it off.
 */
async function sureThere(net, { ws, looked = false, fetchImpl } = {}) {
  const ids = Object.keys(readThere(net, ws)?.ads ?? {});
  if (!cloud() || !ids.length) return;
  const { name, manager } = network(net);
  let why = `${name} does not show these ads in that ad account.`;
  try {
    const answer = await onNetwork(net, `${name} did not say how the ads made before are`, (up) => DRIVERS[net].read(up, readThere(net, ws), ids), { fetchImpl });
    const record = written(net, ws, answer);
    // What a file says of an ad is not known to be so while the network says nothing of it. One turned off from here is.
    if (!record.brought || ids.every((id) => answer[id] || record.ads[id].off_at)) return;
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    why = /[.!?]$/.test(error.message) ? error.message : `${error.message}.`;
  }
  const record = readThere(net, ws);
  if (looked || (!record.brought && !mayRunThere(record) && (!record.live_since || ids.every((id) => standingOf(record, record.ads[id]) === 'over')))) return;
  change(net, ws, (now) => void (now.unread = true));
  throw new UserError(`${why} So it is not known whether they are off, and put away nobody would see them here. Try again in a minute. If it goes on, look at them in ${manager}: Launch, on the dashboard, asks whether they are off there.`);
}

/** Puts the ads of a network away, for whoever could not be told how they stand and looked there (`looked`). The next one has a record of its own. */
export async function putAwayThere(net, { ws = currentWorkspace(), looked = false, fetchImpl } = {}) {
  if (making.has(`${ws}/${net}`)) throw new UserError(`An ad is being put on ${network(net).name}. Wait for it to finish.`);
  await sureThere(net, { ws, looked, fetchImpl });
  const record = readThere(net, ws);
  if (!record) return;
  if (mayRunThere(record) && !(looked && record.unread)) throw new UserError(`Turn off the ads on ${network(net).name} first.`);
  putAside({ ...record, unread: undefined }, ws);
  rmSync(recordFile(net, ws), { force: true });
}

/** The record an ad goes into: the one there is, or a new one, with the one of another ad account, or from a computer, put away. */
function openRecord(offer, ws) {
  const { network: net } = offer;
  const there = readThere(net, ws);
  if (goneOnWith(there)?.account.id === offer.account.id) return change(net, ws, (record) => Object.assign(record, { account: offer.account, from: offer.from }));
  if (there) putAside(there, ws);
  const counts = kindNow(ws).kind;
  save({
    version: 1, network: net, id: randomBytes(3).toString('hex'), name: `On ${network(net).name}`, pattern_id: null, created_at: now(), status: 'draft', live_since: null, checked_at: null,
    account: offer.account, from: offer.from, campaign: null, adgroup: null, ads: {}, adding: {},
    ...(counts === KINDS.signup.kind ? {} : { counts }),
    settings: { mode: 'ad', goal: 'clicks', hooks: [], countries: offer.countries, language: offer.language, landing_url: offer.page, daily_budget: null, days: null },
  }, ws);
  return readThere(net, ws);
}

const WORDS = ['text', 'title', 'page', 'button', 'countries', 'language'];
/** Whether what a try left can be gone on with: the same film, words, budget and card, and its days not over. */
const goesOn = (begun, offer) => Boolean(begun) && !begun.off && begun.film === offer.film && (begun.cover ?? offer.cover) === offer.cover && WORDS.every((key) => JSON.stringify(begun[key]) === JSON.stringify(offer[key])) && (begun.daily_budget ?? offer.daily) === offer.daily && !(Date.parse(begun.ends_at) <= Date.now());

/**
 * Puts a film on a network as an ad and turns it on: the yes was for that. `yes` as in checkPut. Answers the record. Whatever
 * stops it, nothing is on and what was made is written down, so the next yes goes on from there.
 */
export async function putThere(yes, { ws = currentWorkspace(), signal = null, emit = () => {}, fetchImpl } = {}) {
  const net = yes.network;
  const busy = `${ws}/${net}`;
  if (making.has(busy)) throw new UserError(`An ad is being put on ${network(net)?.name} already. Wait for it to finish.`);
  await checkPut(yes, { ws });
  const id = adIdOn(net, yes.hook);
  const driver = DRIVERS[net];
  const { name } = network(net);
  const still = sinceNow(ws, id);
  making.add(busy);
  const step = (text) => emit({ type: 'status', text });
  try {
    return await onNetwork(net, `${name} did not take the ad`, async (up) => {
      note(net, await driver.options(up));
      const launch = await launchState(ws, await creativeState(ws));
      const { offer, film } = offerPut({ net, scene: yes.hook, days: yes.days, daily: yes.daily, given: yes.given, launch, ws });
      agree(yes, offer);
      openRecord(offer, ws);
      const begun = change(net, ws, (record) => {
        const before = record.adding[id];
        if (goesOn(before, offer)) return void delete before.why;
        // The ones of another round stay there, paused, and spend nothing.
        const round = (before?.round ?? 0) + 1;
        // Another try with the same film and words keeps what the network has of them, and makes the rest anew.
        const same = before && before.film === offer.film && (before.cover ?? offer.cover) === offer.cover && ['text', 'title', 'page', 'button', 'language'].every((key) => before[key] === offer[key]);
        const held = same ? Object.fromEntries(driver.keeps.filter((key) => before[key] !== undefined).map((key) => [key, before[key]])) : {};
        record.adding[id] = { round, film: offer.film, ...(offer.cover ? { cover: offer.cover } : {}), days: offer.days, label: offer.label, say: film.say, take: film.take, ...Object.fromEntries(WORDS.map((key) => [key, offer[key]])), daily_budget: offer.daily, sent: {}, ...held };
      }).adding[id];
      const keep = (patch) => {
        Object.assign(begun, patch);
        change(net, ws, (record) => void Object.assign((record.adding[id] ??= {}), patch));
      };
      const { id: record } = readThere(net, ws);
      const tag = `${id}${begun.round > 1 ? `_${begun.round}` : ''}`;
      const dressed = `OpenAdStudio · ${offer.label.slice(0, NAME_MAX - 32 - tag.length)} · ${tag} · ${record}`;
      // The film that leaves is a copy of its own, the one that was looked at.
      const own = (ext) => join(launchDir(ws), 'videos', `${id}.${ext}`);
      ensureDir(join(launchDir(ws), 'videos'));
      if (sealOf(film.file) !== offer.film) throw new UserError(CHANGED);
      await copyKept(film.file, own('mp4'));
      if (film.still) await copyKept(film.still, own('jpg'));
      if (offer.cover && sealOf(own('jpg')) !== offer.cover) throw new UserError(CHANGED);

      const once = async (what, { find, make }) => {
        const sent = begun.sent?.[what] ?? 0;
        if (sent) {
          const there = await find();
          if (there) return there;
        }
        signal?.throwIfAborted();
        still();
        keep({ sent: { ...begun.sent, [what]: sent + 1 } });
        let said = null;
        try {
          const made = await make(`openads-${record}-${tag}-${what}${sent ? `-${sent + 1}` : ''}`);
          if (made) return made;
        } catch (error) {
          if (!(error instanceof UploadPostError) || undone(error)) throw error;
          said = error;
        }
        const found = await find().catch((error) => {
          if (error instanceof UploadPostError) return null;
          throw error;
        });
        if (found) return found;
        throw new UserError(`${name} did not say whether it was made${said ? ` (${said.message.replace(/\.$/, '')})` : ''}. Nothing is on. Go on in a minute: it is looked for before it is made again.`);
      };

      const made = await driver.make(up, {
        offer, name: dressed, begun, keep, once, step, signal, film,
        file: own('mp4'), still: film.still ? own('jpg') : null,
        addressOf: (file, as) => addressFor(up, file, as),
        url: taggedUrl(offer.page, { pattern: yes.hook, hook: id, source: network(net).source }),
        wait: (ms) => waitFor(ms, signal),
      });
      // It is an ad from here on, and off: what is left is turned on like any other that is off.
      const { sent: _, round: __, off: ___, why: ____, pays: _____, ...fields } = made;
      change(net, ws, (now) => {
        now.ads[id] = { scene: yes.hook, ...fields, url: taggedUrl(offer.page, { pattern: yes.hook, hook: id, source: network(net).source }), name: dressed, daily_budget: offer.daily, state: 'paused', note: null, off: true, shown: { countries: offer.countries, language: offer.language } };
        if (!now.settings.hooks.includes(id)) now.settings.hooks.push(id);
        Object.assign(now.settings, { countries: offer.countries, landing_url: offer.page, daily_budget: offer.daily, days: offer.days });
        delete now.adding[id];
      });
      signal?.throwIfAborted();
      step('Turning it on.');
      return switchOn({ up, net, id, ws, still, offer: { ...offer, cap: offer.amount } });
    }, { fetchImpl });
  } catch (error) {
    const why = signal?.aborted ? 'You stopped it.' : error instanceof UserError ? error.message : 'Something went wrong inside OpenAdStudio.';
    change(net, ws, (record) => (record.adding[id] ? void Object.assign(record.adding[id], { why }) : false));
    // Only making something there tells that the account may not advertise.
    if (error.missing) note(net, { ...knownOf(net), missing: error.missing });
    throw error;
  } finally {
    making.delete(busy);
  }
}

/** Writes down what the network said of some ads. */
function written(net, ws, answer) {
  return change(net, ws, (record) => {
    delete record.unread;
    for (const [id, said] of Object.entries(answer)) {
      const ad = record.ads[id];
      if (!ad) continue;
      Object.assign(ad, { state: said.state, note: said.note, starts_at: said.starts_at ?? ad.starts_at, ends_at: said.ends_at });
      // As launch.mjs writeRead does.
      if (record.brought) ad.said_at = now();
      if (said.daily > 0) ad.daily_budget = said.daily;
      if (said.cap !== undefined) ad.cap = said.cap;
      const [from, to] = [Date.parse(ad.starts_at ?? ''), Date.parse(ad.ends_at ?? '')];
      if (to > from) ad.days = Math.max(1, dayNumber(record.account.timezone, to - 1) - dayNumber(record.account.timezone, from) + 1);
      // Turned on there by somebody, well after it was turned off here: it spends, and it is never said to be off.
      if (ad.off && said.on && !(Date.now() - Date.parse(ad.off_at ?? '') < SETTLE_MS) && said.state !== 'ended') {
        delete ad.off;
        ad.on_at = now();
        Object.assign(record, { status: 'live', live_since: record.live_since ?? now() });
      }
    }
    record.checked_at = now();
  });
}

/** Turns one ad on, in its turn. `offer`: the end it was approved with, its budget a day and the most it may spend in all. */
const switchOn = ({ up, net, id, ws, still, offer }) =>
  inTurn(`${ws}/${net}`, async () => {
    const driver = DRIVERS[net];
    const { name, manager } = network(net);
    still();
    const answer = await driver.read(up, readThere(net, ws), [id]);
    if (!answer[id]) throw new UserError(`${name} does not show this ad yet. Go on in a minute. Nothing is on.`);
    let record = written(net, ws, answer);
    const ad = record.ads[id];
    if (['deleted', 'rejected'].includes(ad.state)) throw new UserError(ad.note ?? `${name} did not approve it.`);
    if (Math.abs((ad.daily_budget ?? 0) - offer.daily) > 0.005) throw new UserError('The amount changed. Read it again and confirm.');
    if (Date.parse(ad.ends_at ?? '') !== Date.parse(offer.ends_at) || (ad.cap && Math.abs(ad.cap - offer.cap) > 0.005)) {
      await driver.setEnd(up, record, id, { ends_at: offer.ends_at, cap: ad.cap ? offer.cap : null });
      // Read back: an end that was not taken would be other days than the ones approved.
      record = written(net, ws, await driver.read(up, record, [id]));
      if (Date.parse(record.ads[id].ends_at ?? '') !== Date.parse(offer.ends_at)) throw new UserError(`${name} did not take its new end. Look at it in ${manager}.`);
    }
    await driver.guard(up, record, id, { ends_at: offer.ends_at, daily: offer.daily });
    still();
    const before = { off: ad.off, off_at: ad.off_at };
    // Written as on before it is asked for: what may be spending never reads as off.
    record = change(net, ws, (now) => {
      const mine = now.ads[id];
      delete mine.off;
      Object.assign(mine, { state: 'in review', note: null, on_at: new Date().toISOString() });
      Object.assign(now, { status: 'live', live_since: now.live_since ?? mine.on_at });
    });
    try {
      await driver.on(up, record, id, still);
    } catch (error) {
      const off = await driver.off(up, record, record.ads[id]).then(() => true, () => false);
      if (!off) throw new UserError(`${name} did not answer. ${nameOf(record, id)} may be on and spending: look at it in ${manager}, or turn it off here.`);
      change(net, ws, (now) => void Object.assign(now.ads[id], { ...before, off: true, state: 'paused' }));
      throw error;
    }
    const after = await driver.read(up, record, [id]).catch(() => ({}));
    if (after[id] && after[id].state !== 'paused') written(net, ws, after);
    return readThere(net, ws);
  });

// ------------------------------------------------------------ once they run

const ours = (id, ws) => {
  const net = networkOfAd(id);
  const record = net ? readThere(net, ws) : null;
  if (!record?.ads[id] && !record?.adding?.[id]) throw new UserError(`“${flat(id, 60)}” is not one of these ads.`);
  return { net, record };
};

/** Turns an ad on, or gives it more days. `approved`, `ends_at` and `shown` (the id of the record) are what the yes was read with. */
export async function turnOnThere({ hook: id, days = 0, approved, ends_at = null, shown = null, ws = currentWorkspace(), fetchImpl } = {}) {
  const { net, record } = ours(id, ws);
  if (shown && shown !== record.id) throw new UserError(CHANGED);
  if (making.has(`${ws}/${net}`)) throw new UserError(`An ad is being put on ${network(net).name}. Wait for it to finish.`);
  const still = sinceNow(ws, id);
  const check = () => {
    const offer = offerOnThere({ record: readThere(net, ws), id, days });
    if (typeof approved !== 'number' || Math.abs(approved - offer.amount) > 0.005) throw new UserError('The amount changed. Read it again and confirm.');
    if (ends_at && Date.parse(ends_at) !== Date.parse(offer.ends_at)) throw new UserError(`${nameOf(record, id)} ends on another day now. Read it again and confirm.`);
    return offer;
  };
  check();
  const what = days ? `${network(net).name} did not give ${nameOf(record, id)} more days` : `${network(net).name} did not turn ${nameOf(record, id)} on`;
  return onNetwork(net, what, async (up) => {
    // Its days or its budget may have been changed there since.
    written(net, ws, await DRIVERS[net].read(up, record, [id]));
    const offer = check();
    const ad = readThere(net, ws).ads[id];
    const cap = ad.cap ? money(ad.cap + offer.daily * days) : null;
    if (days && SPENDS.has(standingOf(readThere(net, ws), ad))) {
      return inTurn(`${ws}/${net}`, async () => {
        still();
        const now = readThere(net, ws);
        await DRIVERS[net].setEnd(up, now, id, { ends_at: offer.ends_at, cap });
        const after = written(net, ws, await DRIVERS[net].read(up, now, [id]));
        if (Date.parse(after.ads[id].ends_at ?? '') !== Date.parse(offer.ends_at)) throw new UserError(`${network(net).name} did not take its new end. Look at it in ${network(net).manager}.`);
        return after;
      });
    }
    return switchOn({ up, net, id, ws, still, offer: { ...offer, cap } });
  }, { fetchImpl });
}

/** Turns an ad off, also one that is on its way there. It asks nothing first: it only saves money. */
export async function turnOffThere({ hook: id, ws = currentWorkspace(), fetchImpl } = {}) {
  const { net } = ours(id, ws);
  stop(ws, id);
  const { name, manager } = network(net);
  return onNetwork(net, `${name} did not turn it off. Do it in ${manager}`, (up) =>
    inTurn(`${ws}/${net}`, async () => {
      const record = readThere(net, ws);
      const ad = record.ads[id] ?? record.adding[id];
      try {
        if (ad.campaign_id) await DRIVERS[net].off(up, record, ad);
      } catch (error) {
        // What is not there spends nothing.
        if (!DRIVERS[net].isGone(error)) throw error;
      }
      return change(net, ws, (now) => {
        if (now.ads[id]) Object.assign(now.ads[id], { off: true, off_at: new Date().toISOString(), state: now.ads[id].state === 'ended' ? 'ended' : 'paused' });
      });
    }), { fetchImpl });
}

/** Turns off every ad of a network that may be on, each whatever becomes of the others, and says which could not be. */
export async function pauseThere(net, { ws = currentWorkspace(), fetchImpl } = {}) {
  const record = readThere(net, ws);
  const on = Object.keys(record?.ads ?? {}).filter((id) => isGoing(record, id) || !record.ads[id].off || record.brought);
  const failed = [];
  for (const id of [...new Set([...on, ...Object.keys(record?.adding ?? {})])]) await turnOffThere({ hook: id, ws, fetchImpl }).catch((error) => failed.push(error));
  if (failed.length) throw failed.find((error) => !(error instanceof UserError)) ?? new UserError(failed.map(({ message }) => message).join(' '));
  return readThere(net, ws);
}

/** Reads how the ads of a network stand. */
export async function refreshThere(net, { ws = currentWorkspace(), fetchImpl } = {}) {
  const record = readThere(net, ws);
  const ids = Object.keys(record?.ads ?? {});
  if (!ids.length) return record;
  const answer = await onNetwork(net, `${network(net).name} did not say how the ads are`, (up) => DRIVERS[net].read(up, record, ids), { fetchImpl });
  return written(net, ws, answer);
}

// ------------------------------------------------------------------ numbers

export function resultsThere(net, ws = currentWorkspace()) {
  const results = readJson(resultsFile(net, ws));
  return results?.version === 1 && Array.isArray(results.rows) ? results : null;
}

/** In the words of the network: judge (results.mjs) speaks of TikTok. And what a network does not count is no number. */
function told(results, net) {
  const verdict = results.verdict && { ...results.verdict, text: results.verdict.text?.replaceAll('TikTok', network(net).name) };
  const rows = DRIVERS[net].uncounted ? results.rows.map((row) => ({ ...row, ...DRIVERS[net].uncounted })) : results.rows;
  return { ...results, network: net, verdict, rows };
}

/** Reads the numbers of the ads of a network and writes them down. */
export async function numbersThere(net, { ws = currentWorkspace(), fetchImpl } = {}) {
  const record = readThere(net, ws);
  const ids = Object.keys(record?.ads ?? {}).filter((id) => record.ads[id].id && record.ads[id].on_at);
  if (!ids.length || !record.live_since) throw new UserError('Turn the ads on first.');
  const driver = DRIVERS[net];
  const zone = record.account.timezone;
  const end = dayIn(zone);
  const first = [dayIn(zone, Date.parse(record.live_since)), ...(driver.most.back ? [addDays(end, -driver.most.back)] : [])].sort().at(-1);
  const rows = await onNetwork(net, `${network(net).name} did not give the numbers`, async (up) => {
    const read = [];
    // In as many askings as the network needs: so many ads and so many days in each.
    for (let from = first; from <= end; from = addDays(from, driver.most.days)) {
      const to = [addDays(from, driver.most.days - 1), end].sort()[0];
      for (let at = 0; at < ids.length; at += driver.most.ids) read.push(...(await driver.numbers(up, record, ids.slice(at, at + driver.most.ids), { start: from, end: to })));
    }
    return read;
  }, { fetchImpl });
  const latest = readThere(net, ws);
  const results = told(assemble(latest, { rows, currency: record.account.currency, fetched_at: now(), start: first, end }, ws, { before: resultsThere(net, ws), plan: null }), net);
  writeJson(resultsFile(net, ws), results);
  return results;
}

/** What the user counted for each ad of a network, and what it was worth: nobody else counts them there. */
export function countThere(net, raw, worth = {}, ws = currentWorkspace()) {
  const [record, results] = [readThere(net, ws), resultsThere(net, ws)];
  if (!record || results?.launch_id !== record.id) throw new UserError('Read the results first.');
  const next = told(countsOf(record, results, raw, worth, ws), net);
  writeJson(resultsFile(net, ws), next);
  return next;
}

// -------------------------------------------------------------------- state

/** Everything the page and an agent are told of the other networks, from the disk alone. `launch` is TikTok's state, `best` its best ad. */
export function networksState({ launch, best = null, ws = currentWorkspace() }) {
  return Object.fromEntries(
    Object.values(AD_NETWORKS).map(({ id: net, name, manager, url, prefix }) => {
      const known = knownOf(net);
      const record = readThere(net, ws);
      const lacks = lacksOf(net, known);
      const base = { name, manager, url, prefix, known, lacks: lacks?.is === 'absent' ? null : lacks, absent: known?.missing === 'absent' };
      if (!record && (!known || lacks?.is === 'absent')) return [net, base];
      const results = resultsThere(net, ws);
      const mine = results && record && results.launch_id === record.id ? results : null;
      const films = known && !lacks ? filmsFor(net, { launch, best, ws }) : [];
      const add = Object.fromEntries(films.map(({ scene, label }) => {
        const id = adIdOn(net, scene);
        try {
          return [id, offerPut({ net, scene, films, known, ws }).offer];
        } catch (error) {
          if (!(error instanceof UserError)) throw error;
          // What is missing, said where it is written.
          return [id, { hook: id, scene, network: net, label: `${label} on ${name}`, why_not: error.message }];
        }
      }));
      const seen = record && {
        ...record,
        ads: Object.fromEntries(Object.entries(record.ads).map(([id, ad]) => [id, { ...ad, kept: Boolean(filmThere(id, 'mp4', ws)) }])),
      };
      return [net, {
        ...base,
        launch: seen,
        counts: wordsOf(countedBy(record ?? { counts: kindNow(ws).kind })),
        ads: Object.fromEntries(Object.keys(record?.ads ?? {}).map((id) => [id, adThere(record, id)])),
        waiting: Object.keys(add),
        add,
        limits: limitsThere(known?.account?.currency ?? record?.account.currency),
        results: mine,
        decision: mine ? decisionOf(record, mine, ws) : null,
        rules: RESULTS,
      }];
    })
  );
}

/** One ad: how it stands, what may still be spent, and what it takes to turn it on or give it more days. */
function adThere(record, id) {
  const { standing, daily, ends_at } = standOf(record, id);
  return {
    standing, daily, ends_at, ahead: aheadOf(record, id),
    on: SPENDS.has(standing) || standing === 'broke' ? null : attempt(() => offerOnThere({ record, id, days: standing === 'over' ? MORE_DAYS : 0 })),
    more: SPENDS.has(standing) ? attempt(() => offerOnThere({ record, id, days: MORE_DAYS })) : null,
  };
}

/** Which networks have ads that are on, whose numbers are older than `ms` or of nothing, or that read as off and nobody has asked for as long. */
export const staleThere = (ms, ws = currentWorkspace()) => recordsThere(ws).filter((record) => restsUnread(record, ms) || mayRunThere(record) && Date.now() - (Date.parse(resultsThere(record.network, ws)?.fetched_at ?? '') || 0) >= ms).map(({ network: net }) => net);
/** Whether the best ad of TikTok is known: its numbers are on file. */
export const bestHere = (ws = currentWorkspace()) => decisionOf(readLaunch(ws), readResults(ws), ws)?.best ?? null;
