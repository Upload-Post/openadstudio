// What the panel of one person answers besides, in the web version (docs/web.md): the gateway's own calls, the ones of a piece of work,
// what waits for the person's agent, and what is done with nobody there. And what it does not answer: whatever only makes
// sense on somebody's own computer, and, to an agent, whatever is done on the dashboard.
//
// Used by index.mjs and nowhere else. The local panel never gets here.
import { appendFileSync, existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { readNumbers } from '../agency.mjs';
import { callDue, callIfDue, careFor } from '../alarm.mjs';
import { ROOT, cloud, currentWorkspace, home, readJson, readSettings, updateSettings, writeJson } from '../config.mjs';
import { uploadPostWho } from '../connections.mjs';
import { kept, lateAt, linkTo, sweepLate } from '../files.mjs';
import { filmThere, mayRunThere, numbersThere, readThere, recordsThere, refreshThere, resultsThere } from '../elsewhere.mjs';
import { fileToGive, ownVideoFile, readAccount, readLaunch, refresh, restsUnread, standingOf } from '../launch.mjs';
import { OAUTH, falOAuth, uploadPostOAuth } from '../oauth.mjs';
import { readResults } from '../results.mjs';
import { busyRun, listRuns } from '../runs.mjs';
import { tokenMatches } from '../security.mjs';
import { FILMING, isActed, sketchKey } from '../script.mjs';
import { siteOf } from '../site.mjs';
import * as studio from '../studio.mjs';
import { unfinished } from '../tasks.mjs';
import { UserError, listBusinesses, workspaceDir } from '../workspace.mjs';
import { folderOf, handIn, takeFile } from './folder.mjs';
import { guestIn, guestMay, refusal } from './team.mjs';
import { Over, askFor, beginJob, checkFor, describeJob, dropRequest, giveUp, isBySite, jobNow, jobOf, onlyThese, placesFor, requestsOf, sayFor, sendFor, sendingNow, wasGiven } from './jobs.mjs';

const MINUTE = 60_000;
const HOUR = 3_600_000;
const now = () => new Date().toISOString();

// ---------------------------------------------------------------- what is not here

/** What only a computer of one's own does: free drafts cut by the server, their own recordings and voice, folders, a brain to choose, keys to paste. */
const ELSEWHERE = [
  /^(?:POST) \/api\/(?:drafts|watch|brand\/read)$/,
  /^(?:PUT|POST|DELETE) \/api\/ads\/[^/]+\/video$/,
  /^(?:PUT|DELETE) \/api\/footage\//,
  /^[A-Z]+ \/api\/plan\//,
  /^[A-Z]+ \/api\/local-voice$/,
  /^POST \/api\/folders\//,
  /^PUT \/api\/settings\/engine$/,
  /^PUT \/api\/connections\/fal$/,
  /^(?:PUT|DELETE) \/api\/connections\/upload-post$/,
];
export const notHere = (method, pathname) => ELSEWHERE.some((one) => one.test(`${method} ${pathname}`));

/**
 * What an agent may do by itself: nothing here says yes. What pays, publishes or turns an ad on goes through one of them,
 * `/api/asks`, and is a question to the owner unless it fits in a budget they approved (agency.mjs).
 */
const AGENTS = [
  /^GET \/api\//,
  /^POST \/api\/runs(?:\/[a-z0-9-]{6,40}\/cancel)?$/,
  /^POST \/api\/asks$/,
  /^POST \/api\/agent\/agency$/,
  /^POST \/api\/agent\/events$/,
  /^POST \/api\/agent\/(?:say|send)$/,
  /^POST \/api\/launch\/ad\/off$/,
  /^PUT \/api\/results\/signups$/,
  /^(?:PUT \/api\/conversion|POST \/api\/conversion\/(?:installed|check|pixel))$/,
  /^(?:POST \/api\/workspace\/competitors|PATCH \/api\/workspace\/competitors\/[a-z0-9-]{1,60})$/,
  /^POST \/api\/businesses(?:\/open)?$/,
  /^PUT \/api\/workspace\/inputs$/,
];
export const agentMay = (method, pathname) => AGENTS.some((one) => one.test(`${method} ${pathname}`));
export const ON_THE_DASHBOARD = 'That is done on the dashboard, by them.';

/**
 * An answer as text, with no path of this server in it. The folder of the program is taken out only before what is in it:
 * in a container it is "/app", which is also in the address of a site ("https://app.…") and in the pages of many.
 */
export function scrubbed(text, { root = ROOT } = {}) {
  const places = (...paths) => [...new Set(paths.flatMap((path) => [path, real(path)]))].filter((path) => path && path.length > 1).sort((one, other) => other.length - one.length).map((path) => JSON.stringify(path).slice(1, -1));
  const left = places(home()).reduce((all, path) => all.split(path).join(''), text);
  return places(root).reduce((all, path) => all.replace(new RegExp(`(?<=file://|\\\\[nrt]|[^\\w./-]|^)${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[/\\\\]+(?:bin|server|agent|assets|web|node_modules|package\\.json)\\b)`, 'g'), ''), left);
}
const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
};

/**
 * Where the videos of a scene or an ad can be seen, by address, for an agent that has no disk in common with this server.
 * Which of them are of the scene as it is now, whoever tells of it knows (agent.mjs lookAt).
 */
export async function linksOf(what, id) {
  if (!id) return {};
  const files = what === 'scene' ? { video: studio.videoFile(id), free_sketch: studio.draftFile(id, 'mp4') ?? drawingOf(id) } : what === 'ad' ? { video: filmThere(id, 'mp4') ?? ownVideoFile(id, 'mp4') ?? studio.videoFile(id) } : {};
  const links = await Promise.all(Object.entries(files).map(async ([key, file]) => [key, file ? await linkTo(file, { steady: 600 }) : null]));
  return Object.fromEntries(links.filter(([, link]) => link));
}

/** The sketch itself of a scene, for one whose draft never came. */
function drawingOf(id) {
  const plan = studio.readPlan()?.plan;
  const hook = isActed(plan) ? plan.hooks.find((one) => one.id === id) : null;
  const file = hook ? join(workspaceDir(), 'creative', 'sketch', `${sketchKey(hook)}.mp4`) : null;
  return file && kept(file) ? file : null;
}

/**
 * What is another video now than the one on the page when the person said yes to put it on TikTok, in words, or null.
 * `seen`: the hash of each one as the page had it, by its scene.
 */
export function unseen(options, seen) {
  if (!seen || typeof seen !== 'object') return null;
  const hooks = options.add ? [options.add.hook] : Array.isArray(options.launch?.hooks) ? options.launch.hooks : [];
  const other = hooks.find((hook) => typeof seen[hook] === 'string' && kept(fileToGive(hook) ?? '')?.sha256 !== seen[hook]);
  return other ? `The video of ${other} was made again since you opened this page. Look at it first.` : null;
}

// ---------------------------------------------------------------- what is known of the outside

/** `cloud.json` in the person's folder: the agents the gateway says are connected, what the program that draws said of its computer, and when what is due was last tried. */
const outsideFile = () => join(home(), 'cloud.json');
const outside = () => readJson(outsideFile(), {}) ?? {};
const learn = (change) => writeJson(outsideFile(), { ...outside(), ...change });

/** For how long a question says that an agent changed the site of a business. */
const SITE_MS = 7 * 24 * HOUR;
/**
 * An agent may put right the site of a business, and it is by that site that a question tells whether an ad leads somewhere
 * else (asks.mjs opens). So which one it was is kept here, where no agent writes: the one before its first change of the
 * week. Changed on the page it is theirs, and nothing is kept.
 */
export function noteSite(was, is, { agent, ws = currentWorkspace() }) {
  if (!was || siteOf(was) === siteOf(is)) return;
  const { [ws]: before, ...others } = outside().sites ?? {};
  learn({ sites: agent ? { ...others, [ws]: { was: siteBefore(ws) ?? was, at: now() } } : others });
}
/** The site a business had before an agent changed it in the last days, or null. */
export function siteBefore(ws = currentWorkspace()) {
  const { was, at } = outside().sites?.[ws] ?? {};
  return was && Date.now() - Date.parse(at) < SITE_MS ? was : null;
}

const short = (value, most) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, '').slice(0, most) : null);
const stamp = (value) => (Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null);

/**
 * What the page's state has only in the web version. `guest`: who is looking when it is not the owner. The agents and the
 * computer are of whoever looks: somebody else's do not do what they ask for.
 */
export function cloudState(guest = null) {
  const { agents: all = [], helper: ours = null, helpers = {}, deaf = false } = outside();
  const agents = all.filter((agent) => (agent.who ?? null) === (guest?.id ?? null)).map(({ who: _, ...agent }) => agent);
  const helper = guest ? (helpers[guest.id] ?? null) : ours;
  return { cloud: { ...(guest ? { guest: { role: guest.role, email: guest.email } } : { said_yes: yesOfGuests() }), url: cloud().url, email: readSettings().upload_post?.email ?? null, storage: process.env.OPENADSTUDIO_STORAGE === 'r2' ? 'r2' : 'disk', agents, helper, ...(cloud().workshop ? { workshop: true, ...(deaf ? { deaf } : {}) } : {}) }, requests: requestsOf() };
}

/** `0.3.0; macOS; ffmpeg 9.1; whisper yes; chrome no`, as the program that draws says of its computer with every call. */
function readHelper(header) {
  const [version, system, ...parts] = String(header ?? '').slice(0, 300).split(';').map((part) => part.trim());
  if (!/^\d+\.\d+\.\d+/.test(version ?? '')) return null;
  const has = Object.fromEntries(parts.map((part) => part.split(/\s+/, 2)));
  const ffmpeg = short(has.ffmpeg, 40);
  return { seen_at: now(), version: version.slice(0, 40), system: short(system, 40) || null, ffmpeg: ffmpeg && ffmpeg !== 'none' ? ffmpeg : null, whisper: has.whisper === 'yes', chrome: has.chrome === 'yes' };
}

function noteHelper(header, who = null) {
  // The workshop of this server says so of itself. It is nobody's computer: all there is to know of it is whether it hears words.
  const shop = /^[^;]*;\s*workshop\b(?:;\s*whisper (yes|no)\b)?/.exec(String(header));
  if (shop) {
    const deaf = shop[1] === 'no';
    if (deaf !== Boolean(outside().deaf)) learn({ deaf: deaf || undefined });
    return;
  }
  const helper = readHelper(header);
  const { helper: ours, helpers = {} } = outside();
  const before = who ? helpers[who] : ours;
  if (!helper) return;
  const same = before && ['version', 'system', 'ffmpeg', 'whisper', 'chrome'].every((key) => before[key] === helper[key]);
  if (!same || Date.now() - Date.parse(before.seen_at) > MINUTE) learn(who ? { helpers: { ...helpers, [who]: helper } } : { helper });
}

// ---------------------------------------------------------------- what is done with nobody there

const folders = () => {
  const dir = join(home(), 'workspaces');
  return existsSync(dir) ? readdirSync(dir).filter((name) => /^[a-z0-9-]{1,40}$/.test(name)) : [];
};

/** Whether fal has a film that nobody brought yet: made or being made, or made and written down with its address. */
function filmsOut(ws) {
  const dir = join(workspaceDir(ws), 'creative', 'assets');
  const here = (key) => Boolean(kept(join(dir, `take-${key}.mp4`)));
  const jobs = readJson(join(dir, 'attempts.json'))?.jobs ?? {};
  if (Object.entries(jobs).some(([key, job]) => job?.endpoint_id === FILMING.endpoint && !here(key))) return true;
  return existsSync(dir) && readdirSync(dir).some((name) => /^take-[0-9a-f]+\.json$/.test(name) && typeof readJson(join(dir, name))?.url === 'string' && !here(name.slice('take-'.length, -'.json'.length)));
}

const ON = new Set(['running', 'scheduled', 'review']);
const adsOn = (launch) => Object.values(launch?.ads ?? {}).some((ad) => ad?.id && ON.has(standingOf(launch, ad)));

/**
 * When ads that came from a computer and read as off are looked at with nobody there: as they come, and then once a day
 * until they are put away. Their file says how they stood there, and somebody may turn them on where they are. Null for any other.
 */
const offDue = (record, key) => (record?.brought && restsUnread(record, 0) ? Math.max((Date.parse(record.checked_at ?? '') || 0) + 24 * HOUR, (Date.parse(outside().tried?.[key] ?? '') || 0) + 6 * HOUR) : null);

/** When the ads of a business have to be read again with nobody looking: 6 hours after the last time, and an hour after a try that failed. */
function numbersDue(ws) {
  const launch = readLaunch(ws);
  if (!adsOn(launch)) return offDue(launch, ws);
  const last = readResults(ws);
  const read = Date.parse((last?.launch_id === launch.id ? last.fetched_at : null) ?? launch.live_since ?? '') || Date.now();
  const tried = Date.parse(outside().tried?.[ws] ?? '') || 0;
  return Math.max(read + 6 * HOUR, tried + HOUR);
}

/** The same for its ads on each of the other networks: `[{ network, at }]`. */
const thereDue = (ws) => recordsThere(ws).map((record) => ({
  network: record.network,
  at: !mayRunThere(record) ? offDue(record, `${ws}/${record.network}`) : Math.max((Date.parse(resultsThere(record.network, ws)?.fetched_at ?? record.live_since ?? '') || Date.now()) + 6 * HOUR, (Date.parse(outside().tried?.[`${ws}/${record.network}`] ?? '') || 0) + HOUR),
})).filter(({ at }) => at !== null);

/** Ads that came from a computer, only the ones that the network said it has, read from here: of the others there is nothing but what their file says, whoever wrote it. */
const known = (record) => (record?.brought ? { ...record, ads: Object.fromEntries(Object.entries(record.ads ?? {}).filter(([, ad]) => ad?.said_at)) } : record);

/** Whether this person has ads that run or are about to, on any network: the server keeps a place for them (people.mjs), so nobody gets one by writing that they have (`known`). */
export const anyAdsOn = () =>
  folders().some((ws) => adsOn(known(readLaunch(ws))) || recordsThere(ws).some((record) => mayRunThere(known(record))));

/** When this process wants to be woken if it sleeps, or null. */
export function wakeAt() {
  const times = folders().flatMap((ws) => [numbersDue(ws), ...thereDue(ws).map(({ at }) => at)]).filter(Boolean);
  if (falOAuth.connected() && folders().some(filmsOut)) {
    const { since, tried } = outside().films ?? {};
    // A film takes minutes. One fal has not given in an hour is looked for now and then.
    times.push((Date.parse(tried ?? '') || Date.now()) + (Date.now() - (Date.parse(since ?? '') || Date.now()) < HOUR ? 5 * MINUTE : HOUR));
  }
  const finish = finishDue();
  if (finish !== null) times.push(finish);
  // Their agent is called at the address they gave, and somebody has to be awake to do it.
  const call = callDue();
  if (call) times.push(call.at);
  // Somebody's agent may be at work: whether it went quiet has to be looked at by somebody.
  const job = jobNow();
  if (job) times.push(Date.parse(job.heard_at) + 95 * MINUTE);
  // An address of the bucket goes on working for a while after the work is over: what comes to it then is taken away.
  if (lateAt()) times.push(lateAt());
  return times.length ? new Date(Math.min(...times)).toISOString() : null;
}

/** Tells whoever started this process that something is due now, and not at the next look of its clock (person.mjs). */
let tell = () => {};
export const tellsTheServer = (how) => (tell = how);
export const lookNow = () => tell();

/** How often the same finish is tried by itself, and how long after a try that came to nothing. Past that it waits for somebody. */
const TRIES = { most: 3, after: 10 * MINUTE };

/** What can be cut or drawn now in the business that is open, as one mark: another plan, another film or another finish has another one. Null with nothing to do. */
function leftToFinish() {
  const { hooks, draw } = unfinished();
  // A video that is made and whose film nobody could listen to is cut again only when somebody asks: it is another file.
  if (!draw.length && !studio.toFinish().length) return null;
  const { plan } = studio.readPlan();
  return JSON.stringify([hooks.map((id) => studio.versionHash(plan, id)), draw.map((id) => sketchKey(plan.hooks.find((hook) => hook.id === id)))]);
}

/**
 * When the films that are ready are to be cut in the workshop with nobody there, or null: there is no workshop, nothing
 * waits, somebody is at something else, or it failed too often. One they stopped is not begun again by itself.
 */
function finishDue() {
  if (!cloud()?.workshop || busyRun()) return null;
  const left = leftToFinish();
  if (!left) return null;
  const { of, tries = 0, at } = outside().finish ?? {};
  if (of !== left) return Date.now();
  const last = listRuns().find((run) => run.task === 'finish-creatives');
  if (tries >= TRIES.most || (last?.status === 'cancelled' && last.started_at >= at)) return null;
  return Date.parse(at) + TRIES.after;
}

/** Begins it: its ticket, for the workshop (people.mjs due), or null when it is not the time. */
async function finishByItself() {
  const at = finishDue();
  if (at === null || at > Date.now()) return null;
  const left = leftToFinish();
  const before = outside().finish;
  learn({ finish: { of: left, tries: before?.of === left ? before.tries + 1 : 1, at: now() } });
  try {
    return (await beginJob({ task: 'finish-creatives', alone: true })).ticket ?? null;
  } catch (error) {
    if (!(error instanceof UserError)) console.error(error);
    return null;
  }
}

/** The finish they ask for on the page: it begins now, whatever became of the tries before. */
export function finishNow() {
  learn({ finish: undefined });
  lookNow();
}

let bringing = null;
/** Brings the films fal made and nobody fetched, in every business. It asks fal for nothing new. One at a time, and never beside a filming, which does it itself. */
export function bringFilms() {
  if (busyRun()?.task === 'make-creatives' || !falOAuth.connected()) return Promise.resolve([]);
  // It is over once it says so, and not before it is written down here: with no film out it ends without waiting for anything.
  bringing ??= bringAll().finally(() => (bringing = null));
  return bringing;
}

async function bringAll() {
  const brought = [];
  try {
    const { since } = outside().films ?? {};
    learn({ films: { since: since ?? now(), tried: now() } });
    for (const ws of folders().filter(filmsOut)) brought.push(...((await studio.bringTakes(ws)) ?? []));
  } finally {
    if (!folders().some(filmsOut)) learn({ films: undefined });
  }
  return brought;
}

/** For whoever is about to film: what is being brought is waited for, or its payment would be written down twice. */
export async function filmsAreIn({ ms = 60_000 } = {}) {
  if (!bringing) return;
  let timer;
  const late = new Promise((resolve) => (timer = setTimeout(resolve, ms, true)));
  const slow = await Promise.race([bringing.then(() => false, () => false), late]);
  clearTimeout(timer);
  if (slow) throw new UserError('A film that is paid for is on its way here. Try again in a minute.');
}

/** Somebody opened the page, or their agent asked how things stand: the films that are ready are fetched meanwhile, once a minute at most. */
export function lookForFilms() {
  const { tried } = outside().films ?? {};
  if (bringing || Date.now() - (Date.parse(tried ?? '') || 0) < MINUTE || !falOAuth.connected() || !folders().some(filmsOut)) return;
  bringFilms().catch((error) => error instanceof UserError || console.error(error));
}

/**
 * What `wake_at` was for: the films that are ready, the numbers of the ads that are on, and the agent that has to come.
 * What cannot be done now is tried again later. `ticket`: of what the workshop has to do now.
 */
async function doWhatIsDue() {
  await sweepLate();
  const films = await bringFilms().catch((error) => (error instanceof UserError || console.error(error), []));
  const read = [];
  for (const ws of folders()) {
    for (const { network } of thereDue(ws).filter(({ at }) => at <= Date.now())) {
      learn({ tried: { ...(outside().tried ?? {}), [`${ws}/${network}`]: now() } });
      try {
        // Of ads that are off, and were, there are no numbers to read.
        const on = mayRunThere(readThere(network, ws));
        if (mayRunThere(await refreshThere(network, { ws })) || on) await numbersThere(network, { ws });
        if (!read.includes(ws)) read.push(ws);
      } catch (error) {
        if (!(error instanceof UserError)) console.error(error);
      }
    }
    const due = numbersDue(ws);
    if (due === null || due > Date.now()) continue;
    learn({ tried: { ...(outside().tried ?? {}), [ws]: now() } });
    try {
      const on = adsOn(readLaunch(ws));
      if (adsOn(await refresh({ ws })) || on) await readNumbers({ ws });
      if (!read.includes(ws)) read.push(ws);
      // These numbers are of just now: with nobody there to read them, what only loses money does not go on.
      await careFor(ws);
    } catch (error) {
      if (!(error instanceof UserError)) console.error(error);
    }
  }
  const ticket = await finishByItself();
  // Last, so that what has just been read is one more reason to call.
  const called = await callIfDue().catch((error) => (console.error(error), null));
  return { films, read, ticket, called: called?.why ?? null };
}

/** Whether something is at work that a sleep would cut, besides what index.mjs counts itself. */
export const atWorkOutside = () => Boolean(busyRun()) || Boolean(bringing) || sendingNow() || Object.values(OAUTH).some((oauth) => oauth.busy());
/** The same for a process that is told to leave: only what is on its way, never what waits for somebody. */
export const onItsWay = () => Boolean(bringing) || sendingNow() || Object.values(OAUTH).some((oauth) => oauth.renewing()) || leavingHalfway();

/**
 * Whether the run in progress has asked something of fal or TikTok whose answer is not written down yet. A film that fal
 * took is found again at the next start, and is no reason to wait.
 */
function leavingHalfway() {
  const run = busyRun();
  if (run?.task === 'make-creatives') return Object.keys(readJson(join(workspaceDir(run.workspace), 'creative', 'assets', 'attempts.json'))?.sent ?? {}).length > 0;
  return ['launch-ads', 'add-ad', 'put-ad'].includes(run?.task) || run?.status === 'starting';
}

// ---------------------------------------------------------------- the gateway's own calls

/** `/api/private/*`: only with the secret of this start, which nothing but the gateway has. `{ status, value }`. */
export async function privateRoute(req, pathname, body) {
  const secret = process.env.OPENADSTUDIO_PRIVATE;
  if (!secret || !tokenMatches(req.headers['x-openads-private'], secret)) return { status: 404, value: { error: 'Not found.' } };
  const route = `${req.method} ${pathname.slice('/api/private/'.length)}`;
  if (route === 'PUT grant') {
    const { email, plan, grant } = body;
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(email)) throw new UserError('Whose sign-in is it?');
    await uploadPostOAuth.keep(grant);
    updateSettings({ upload_post: { ...(readSettings().upload_post ?? {}), email, plan: short(plan, 60), checked_at: now() } });
    // What their account can do on TikTok is read while the page loads: signing in does not wait for it, and they are told before they pay for a film.
    readAccount().catch((error) => console.error(error));
    return { status: 200, value: { ok: true, empty: nothingYet() } };
  }
  if (route === 'GET who') return whoIsIt();
  if (route === 'GET empty') return { status: 200, value: { empty: nothingYet() } };
  if (route === 'PUT agents') {
    const agents = (Array.isArray(body.agents) ? body.agents : []).slice(0, 50).map((agent) => ({ id: short(agent?.id, 60), name: short(agent?.name, 80) || 'An agent', since: stamp(agent?.since), last: stamp(agent?.last), ...(short(agent?.who, 12) ? { who: short(agent.who, 12) } : {}) }));
    // First what ends, and then what the page shows: with the disk full the second is not written.
    onlyThese({ agents: Array.isArray(body.agents) ? body.agents : [], guests: Array.isArray(body.guests) ? body.guests : [] });
    learn({ agents: agents.filter((agent) => agent.id) });
    return { status: 200, value: { ok: true } };
  }
  if (route === 'POST ticket') return { status: 200, value: { given: wasGiven(body.ticket) } };
  if (route === 'POST due') return { status: 200, value: await doWhatIsDue() };
  if (route === 'POST unfinished') return giveUp(), { status: 200, value: { ok: true } };
  if (route === 'POST leave') {
    await Promise.all(Object.values(OAUTH).map((oauth) => oauth.signOut()));
    updateSettings({ upload_post: null, fal: null });
    return { status: 200, value: { ok: true } };
  }
  return { status: 404, value: { error: 'Not found.' } };
}


/** Whether there is nothing of theirs here yet: no file with something in it, in any business. Opening the page leaves an empty one or two. */
function nothingYet(dir = join(home(), 'workspaces')) {
  if (!existsSync(dir)) return true;
  return readdirSync(dir, { withFileTypes: true }).every((entry) => (entry.isDirectory() ? nothingYet(join(dir, entry.name)) : statSync(join(dir, entry.name)).size === 0));
}

/** How often Upload-Post is asked whose the sign-in is when nobody signs in. */
const WHOSE_MS = 6 * HOUR;
/**
 * The email they have at Upload-Post now, as whoIsIt answers it, or null when that was asked not long ago or nobody can say.
 * They may change it there at any time, and it is what the server knows them by when they come in from another browser.
 */
export async function emailNow() {
  if (!uploadPostOAuth.connected() || Date.now() - Date.parse(readSettings().upload_post?.checked_at) < WHOSE_MS) return null;
  const { value } = await whoIsIt();
  return value.email ? value : null;
}

/** Whose the sign-in on file is now, as Upload-Post says it, with the token that says so (`access`), for the server to ask by itself: null when it cannot be used any more, and 503 when nobody knows. */
async function whoIsIt() {
  const gone = { status: 200, value: { email: null } };
  const later = { status: 503, value: { error: 'Upload-Post did not answer. Try again in a minute.' } };
  /** `least`: a token that is good for that long; more than any lives asks for a new one, which says whether the sign-in itself holds. */
  const token = (least) => uploadPostOAuth.accessToken({ minValidMs: least });
  try {
    let access = await token(MINUTE);
    if (!access) return gone;
    const { email, plan } = await uploadPostWho(access).catch(async (error) => {
      if (error?.status !== 401) throw error;
      return uploadPostWho((access = await token(400 * 24 * HOUR)));
    });
    updateSettings({ upload_post: { ...(readSettings().upload_post ?? {}), email, plan: short(plan, 60), checked_at: now() } });
    return { status: 200, value: { email, access } };
  } catch (error) {
    return uploadPostOAuth.connected() && error?.status !== 401 ? later : gone;
  }
}

// ---------------------------------------------------------------- the people they let in

/** Who asks when it is not the owner: `{ role, id, email }`, as the gateway says. */
export const guestOf = (req) => (cloud() ? guestIn(req) : null);
/** What a guest may not do, as it is answered, or null. The gateway looked already: this is the second lock of the same door. */
export const notForGuest = (guest, method, pathname) => (guest && !pathname.startsWith('/api/private/') && !guestMay(guest.role, method, pathname) ? { error: refusal(guest), guest: true } : null);

const yesFile = (ws) => join(workspaceDir(ws), 'approvals.jsonl');
/** Writes down what a guest said yes to by themselves on a page: whose money it is has to be able to see it. */
export const noteYes = (guest, what, more = {}, ws = currentWorkspace()) => guest && appendFileSync(yesFile(ws), `${JSON.stringify({ at: now(), who: guest.email, what, ...more, answer: 'yes', via: 'page' })}\n`, { mode: 0o600 });
/** The last times a guest said yes on the business that is open, the newest first: `[{ at, who, what, title, amount, currency }]`. */
function yesOfGuests(ws = currentWorkspace()) {
  const file = yesFile(ws);
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, 'utf8').trim().split('\n').slice(-400).flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
  return lines.filter((one) => one.who && one.answer === 'yes').slice(-5).reverse().map(({ at, who, what, title = null, amount = null, currency = null }) => ({ at, who, what, title, amount, currency }));
}

// ---------------------------------------------------------------- the calls of a piece of work

/** Whose agent has a ticket, by the id of a guest; null for the owner's. */
const whoOf = (ticket) => jobOf(ticket, { again: true }).who ?? null;

/**
 * `POST /api/agent/say` and `/api/agent/send`: what an agent with nothing of ours on its computer says of its work, and that
 * what it handed over (folder.mjs) is to be kept. `{ status, value: { text } }`, or null when it is none of them.
 */
export async function workRoute(method, pathname, readBody, { open } = {}) {
  const what = method === 'POST' ? /^\/api\/agent\/(say|send)$/.exec(pathname)?.[1] : null;
  if (!what) return null;
  const { ticket, text, reply } = await readBody();
  try {
    if (what === 'send') return { status: 200, value: { text: (await handIn(ticket, { reply }, { open })).text } };
    return { status: 200, value: { text: sayFor(ticket, text).stop ? 'They stopped this on the dashboard. Leave it there, and tell them.' : 'Said. Go on.' } };
  } catch (error) {
    if (error instanceof Over) return { status: 410, value: { error: error.message } };
    throw error;
  }
}

/** The name of a file as whoever sends it wrote it, from an address. */
const asWritten = (name) => {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};

/** `/helper/*`, with the ticket of one piece of work: `{ status, value }`, or `{ status, text }` or `{ status, type, bytes, stream }` for what is no JSON. `open(id)` opens a business that was brought, if nothing of another one is being done. */
export async function helperRoute(req, pathname, readBody, { open } = {}) {
  const ticket = req.headers['x-openads-ticket'];
  const route = `${req.method} ${pathname}`;
  try {
    if (route === 'POST /helper/say') {
      const { text } = await readBody();
      const said = sayFor(ticket, text);
      noteHelper(req.headers['x-openads-helper'], whoOf(ticket));
      return { status: 200, value: said };
    }
    if (route === 'POST /helper/send') {
      const body = await readBody();
      const sent = await sendFor(ticket, body, { open });
      noteHelper(req.headers['x-openads-helper'], whoOf(ticket));
      return { status: 200, value: sent };
    }
    const job = jobOf(ticket);
    noteHelper(req.headers['x-openads-helper'], job.who ?? null);
    if (route === 'GET /helper/folder') return { status: 200, type: 'application/x-tar', ...(await folderOf(job, String(ticket))) };
    const handed = /^PUT \/helper\/file\/(.{1,600})$/.exec(route)?.[1];
    if (handed) return await takeFile(job, asWritten(handed), req);
    if (route === 'GET /helper/job') return { status: 200, value: await describeJob(job) };
    if (route === 'POST /helper/uploads') return { status: 200, value: await placesFor(job, (await readBody()).files) };
    if (route === 'POST /helper/check') return { status: 200, value: checkFor(job, (await readBody()).plan) };
    return { status: 404, value: { error: 'Not found.' } };
  } catch (error) {
    if (error instanceof Over) return { status: 410, value: { error: error.message } };
    throw error;
  }
}

/**
 * `POST /api/requests`: what they ask for that is no piece of work with a brief, but something their agent does on their
 * site with a tool. `DELETE /api/requests/<id>`: what they asked for is let go.
 */
export async function requestRoute(method, pathname, readBody) {
  if (method === 'POST' && pathname === '/api/requests') {
    const { task } = await readBody();
    if (!isBySite(task)) throw new UserError('That cannot be asked for.');
    return { status: 202, value: { request: await askFor(task) } };
  }
  const id = /^\/api\/requests\/([0-9a-f]{12})$/.exec(pathname)?.[1];
  if (method !== 'DELETE' || !id) return null;
  dropRequest(id);
  return { status: 200, value: { requests: requestsOf() } };
}

/** Their agent says the code is on their site: what they had asked for is done. */
export function codeIsOn() {
  const done = requestsOf().find((request) => isBySite(request.task));
  if (done) dropRequest(done.id);
}

/** The businesses where something the person asked for waits, besides the one that is open: their agent does what waits here first. */
export const waitingElsewhere = () => listBusinesses().filter((business) => !business.current).flatMap((business) => requestsOf(business.id).map((request) => ({ ...request, business: { id: business.id, name: business.name ?? business.site ?? business.id } })));
