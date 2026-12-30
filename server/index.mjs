import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

import { agencyState, approveBudget, goOn, isRunByAgent, isUsed, noteDone, readNumbers, visit, writeDown } from './agency.mjs';
import { alarmState, askedOfEvents, callNow, noteCame, partingWords, removeAlarm, setAlarm, tookIn } from './alarm.mjs';
import { reasonOf } from './notebook.mjs';
import { LOOKS, agentLook, agentStatus, called, fixesOf, nameOf, runEnd, short } from './agent.mjs';
import { answerAsk, askNow, asksState, createAsk, lastAsk, refusedToday, stopEverything, takeBack, whoIs } from './asks.mjs';
import { askFor, beginJob, restJobs, resumeJobs } from './cloud/jobs.mjs';
import { refusal } from './cloud/team.mjs';
import { ON_THE_DASHBOARD, agentMay, anyAdsOn, atWorkOutside, cloudState, codeIsOn, filmsAreIn, finishNow, guestOf, helperRoute, linksOf, lookForFilms, lookNow, noteSite, noteYes, notForGuest, notHere, onItsWay, privateRoute, requestRoute, scrubbed, unseen, waitingElsewhere, wakeAt, workRoute } from './cloud/routes.mjs';
import { ROOT, VERSION, cloud, currentWorkspace, deleteSecret, getSecret, home, keyHint, readSettings, setSecret, site, updateSettings } from './config.mjs';
import { falAccountByKey, falAccountBySignIn, uploadPostAccount, uploadPostAdAccounts, validateFal, validateUploadPost } from './connections.mjs';
import { detectEngines, engineUsable, pickEngine, publicEngine } from './engines/index.mjs';
import { codexModel } from './engines/codex.mjs';
import { brandState, chooseBrandColour, readBrand } from './brand.mjs';
import { sendFile, sendKept } from './files.mjs';
import { cleanName, footageDir, indexFootage, listFootage, removeFootage, saveFootage } from './footage.mjs';
import { conversionText } from './conversion-guide.mjs';
import { announceLeaving } from './instance.mjs';
import { OAUTH, falOAuth, uploadPostAuthorization, uploadPostOAuth } from './oauth.mjs';
import { conversionState, noteInstalled, notePixel, readConversion, setConversion } from './counting.mjs';
import { activeRun, busyRun, cancelRun, getRun, listRuns, settleRuns, startRun, stopActiveRun } from './runs.mjs';
import { adTarget, poster } from './posters.mjs';
import { GOES_ON, SECURITY_HEADERS, apiAllowed, createDoor, createToken, hostAllowed, passedOn, sameSiteFetch, securityHeaders } from './security.mjs';
import { creativeDir, creativeState, cutting, draftFile, faceFile, patchPlan, pieceFile, readPlan, sampleVoice, savePresenterClip, savePresenterPhoto, saveVoiceSample, stillFile, useLocalVoice, videoFile } from './studio.mjs';
import { installLocalVoice, localVoiceStatus } from './localvoice.mjs';
import { panelBusy, panelState, startDrafts, stopPanel, watchNow } from './panel.mjs';
import { watchState } from './watch.mjs';
import { bestHere, busyThere, connectThere, countThere, filmThere, networksState, mayRunThere, numbersThere, offerThere, optionsThere, pauseThere, putAwayThere, readThere, recordsThere, refreshThere, staleThere, turnOffThere, turnOnThere } from './elsewhere.mjs';
import { barredFromAds, billedIn, checkPixel, connectAdsUrl, createAudience, createPixel, launchOptions, launchState, lookForAccount, ownVideoFile, pause, pixelNamed, pixelsNow, readLaunch, refresh, restsUnread, settlePosts, start, startOver, sureTheyAreOff, turnOff, turnOn } from './launch.mjs';
import { AD_NETWORKS, isNetwork, networkOfAd } from './networks.mjs';
import { readResults, readSignups, resultsState, saveSignups } from './results.mjs';
import { judgeState } from './judge.mjs';
import { chatState } from './chat.mjs';
import { FIELDS, FORMATS, LOOK } from './creative.mjs';
import { FILMS } from './script.mjs';
import { NOT_ONLINE, brainOptions, taskOf } from './tasks.mjs';
import { fetchTheirs, removeTheirs, saveTheirs, theirState } from './theirs.mjs';
import { UserError, addBusiness, addCompetitor, listBusinesses, openBusiness, orderTests, readAds, readInputs, readWorkspace, saveInputs, setCompetitorStatus, withoutAds } from './workspace.mjs';

// `jpg` and `mp4`: the photographs of the page about the presenter's casting, and the scene of the one about how it works (web/img/).
const STATIC_TYPES = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', jpg: 'image/jpeg', mp4: 'video/mp4' };

/** The file in web/ a path stands for, or null. Only plain lowercase names, one folder deep at most: nothing outside web/ can be named. */
function staticFile(pathname) {
  if (pathname === '/') return ['index.html', 'text/html; charset=utf-8'];
  const match = pathname.match(/^\/((?:[a-z0-9-]+\/)?[a-z0-9-]+)\.(js|css|svg|jpg|mp4)$/);
  return match ? [`${match[1]}.${match[2]}`, STATIC_TYPES[match[2]]] : null;
}

const MAX_BODY = 64 * 1024;
/** What draws sends what a brain wrote: a plan with its drawings, the ads of several competitors. */
const MAX_SENT = 1024 * 1024;

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { ...securityHeaders(), 'Content-Type': type });
  res.end(body);
}

/** In the web version nothing it says has a path of the server in it, whoever wrote it down. */
const json = (res, status, value) => send(res, status, cloud() ? scrubbed(JSON.stringify(value)) : JSON.stringify(value));

function readBody(req, most = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > most) {
        // Answer now and let the rest of the upload drain, so the caller gets the error instead of a reset.
        chunks = null;
        reject(new UserError('Request too large.'));
        if (size > 64 * most) req.destroy();
        return;
      }
      chunks?.push(chunk);
    });
    req.on('end', () => {
      if (!chunks) return;
      if (!chunks.length) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(new UserError('The request body is not valid JSON.'));
      }
    });
    req.on('error', reject);
  });
}

/** Opens one of OpenAdStudio's own folders in the system's file manager. The path is ours, never the request's. */
function openFolder(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const [bin, args] = process.platform === 'darwin' ? ['open', [dir]] : process.platform === 'win32' ? ['explorer', [dir]] : ['xdg-open', [dir]];
  const child = spawn(bin, args, { stdio: 'ignore', detached: true, windowsHide: true });
  child.on('error', () => {});
  child.unref();
}

/**
 * What the page can count on here, as one number: raised, with NEEDS in web/core.js, when the page needs something this
 * server did not do before. The page's files are read from disk at every load and this code once, so after an update the
 * page can be newer than the server it talks to; it then says to start OpenAdStudio again, instead of half working.
 */
export const SERVES = 6;

const isHook = (value) => typeof value === 'string' && /^[a-z0-9-]{1,48}$/.test(value);
/** An ad by its id: a scene's on TikTok, or one with its network in front (networks.mjs). */
const isAd = (value) => isHook(value) || networkOfAd(value) !== null;
/** An amount in any currency: whether it is too much for that one is said where it is known (currency.mjs). */
const isMoney = (value) => typeof value === 'number' && value > 0 && value <= 1e10;

/** What a run may be told when it starts. Anything else in the request is dropped. */
export function runOptions(body) {
  const options = {};
  if (typeof body.pattern_id === 'string' && /^[a-z0-9-]{1,180}$/.test(body.pattern_id)) options.pattern_id = body.pattern_id;
  // The competitor ad the owner picked to follow. It only counts when that ad shows the chosen pattern (see planReference).
  if (typeof body.ad_id === 'string' && /^[a-z0-9-]{1,180}$/.test(body.ad_id)) options.ad_id = body.ad_id;
  if (typeof body.cap_usd === 'number' && Number.isFinite(body.cap_usd) && body.cap_usd >= 0 && body.cap_usd <= 500) options.cap = body.cap_usd;
  // Which versions to make, and whether to make the presenter's photograph alone. Both are checked against the plan where they are used.
  if (Array.isArray(body.hooks)) options.hooks = body.hooks.filter((hook) => typeof hook === 'string' && /^[a-z0-9-]{1,48}$/.test(hook)).slice(0, FILMS.most);
  if (body.piece === 'still') options.piece = 'still';
  // What the owner wants of the next plan, in their own words.
  // Never cut short where a second opinion's notes fit (notes I4a 2): they are followed to the letter.
  if (typeof body.wishes === 'string' && body.wishes.trim()) options.wishes = body.wishes.trim().slice(0, 4000);
  // What a recording of the product should show (record-product): the second opinion's own words, sent by the page.
  if (typeof body.what === 'string' && body.what.trim()) options.what = body.what.trim().slice(0, 1500);
  // Where the plan starts, the formats picked, the owner's video, and a message for the chat (brainOptions).
  Object.assign(options, brainOptions(body));
  // The launch settings are checked field by field where they are used (normalizeSettings).
  if (body.launch && typeof body.launch === 'object' && !Array.isArray(body.launch)) options.launch = body.launch;
  // A finished video to put beside the ads that run, with the amount the owner read. Whole or not at all: the task works
  // the offer out again and refuses another amount (launch.mjs addAd).
  const add = body.add;
  if (add && typeof add === 'object' && isHook(add.hook) && Number.isInteger(add.days) && add.days >= 1 && add.days <= 30 && isMoney(add.daily) && isMoney(add.approved)) options.add = { hook: add.hook, days: add.days, daily: add.daily, approved: add.approved };
  // A film to put on another network, with the amount they read and the seal of all the rest of it (elsewhere.mjs putThere).
  const put = body.put;
  if (put && typeof put === 'object' && isNetwork(put.network) && isHook(put.hook) && Number.isInteger(put.days) && isMoney(put.daily) && isMoney(put.approved) && /^[0-9a-f]{24}$/.test(put.seal ?? '')) options.put = { network: put.network, hook: put.hook, days: put.days, daily: put.daily, approved: put.approved, seal: put.seal, given: wordsGiven(put.given) };
  return options;
}

/**
 * What a yes of the page was read with, in the web version: the file of each video by its hash (`seen`), its cover by its
 * own (`covers`), the text of the posts (`caption`), the script of each scene by the key of its film (`scripts`) and, for one more ad, what it says, the
 * page it opens and the launch it goes into. An agent works while the page is open: when one of them is another by now,
 * the work is refused, last of all right before it pays or publishes.
 */
function shownWith(body) {
  const map = (value, fits) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([hook, one]) => isHook(hook) && typeof one === 'string' && fits.test(one)).slice(0, FILMS.most)) : {});
  const words = (from, keys) => Object.fromEntries(keys.filter((key) => typeof from?.[key] === 'string').map((key) => [key, from[key].slice(0, 5000)]));
  return { yes: { seen: map(body.seen, /^[0-9a-f]{64}$/), covers: map(body.covers, /^[0-9a-f]{64}$/), scripts: map(body.scripts, /^[0-9a-f]{8,64}$/), ...words(body, ['caption']) }, add: words(body.add, ['text', 'page', 'launch']) };
}

/** The words of an ad as somebody wrote them, in their one shape. What is wrong with them is said where they are used. */
function wordsGiven(given) {
  const said = given && typeof given === 'object' ? given : {};
  const words = Object.fromEntries(['text', 'title', 'page'].filter((key) => typeof said[key] === 'string').map((key) => [key, said[key].slice(0, 5000)]));
  if (Array.isArray(said.countries)) words.countries = said.countries.filter((code) => typeof code === 'string').slice(0, 60).map((code) => code.slice(0, 40));
  return words;
}

async function connections({ refresh = false } = {}) {
  const settings = readSettings();
  const uploadPost = getSecret('upload_post_api_key');
  const fal = getSecret('fal_api_key');
  // On the web: the first thing that keeps their account from running ads, so that they know it before they pay for a film.
  const barred = cloud() ? barredFromAds(settings.upload_post)[0] : null;
  // A sign-in whose token cannot be renewed is not how fal is reached while a key is stored: the key is (fal.mjs).
  const signIn = falOAuth.connected() ? falSignIn(await falOAuth.health(), settings.fal) : null;
  const engines = await detectEngines({ refresh });
  return {
    // `method` says how: a sign-in (no key stored), a key pasted here, or a key from the environment.
    upload_post: uploadPostOAuth.connected()
      ? { connected: true, method: 'oauth', ...(settings.upload_post ?? {}), ...(barred ? { barred } : {}) }
      : uploadPost
        ? { connected: true, method: uploadPost.source === 'env' ? 'env' : 'api_key', hint: keyHint(uploadPost.value), ...(settings.upload_post ?? {}) }
        : { connected: false },
    fal: signIn && (signIn.connected || !fal)
      ? signIn
      : fal
        ? { connected: true, method: fal.source === 'env' ? 'env' : 'api_key', hint: keyHint(fal.value), ...(settings.fal ?? {}) }
        : { connected: false },
    engines: engines.map(publicEngine),
    engine: pickEngine(engines, settings.engine)?.id ?? null,
  };
}

/**
 * The fal sign-in as the page shows it (notes I10 3): what fal last said of the account while the sign-in holds; once
 * its token has expired and cannot be renewed, not connected, with `expired` and the one thing to do, before a make
 * starts rather than after it fails.
 */
export function falSignIn(health, known = null) {
  const error = health?.error ? { error: String(health.error).slice(0, 200) } : {};
  // A token that still holds works whatever its renewal said (fal.mjs renews it on every call): connected.
  if (health?.connected && (health.ok || !health.expired)) return { connected: true, method: 'oauth', ...(known ?? {}), ...(Number.isFinite(health.expires_at) ? { expires_at: new Date(health.expires_at).toISOString() } : {}) };
  // Expired, and fal did not answer the renewal (a 5xx, no network): the sign-in holds, the next try may work (review of I10).
  if (health?.connected) return { connected: false, method: 'oauth', expired: true, retry: true, problem: 'fal could not renew the sign-in just now. Try again in a minute.', ...error };
  return { connected: false, method: 'oauth', expired: true, problem: 'Sign in to fal again.', ...error };
}

function cleanKey(body) {
  const key = typeof body.api_key === 'string' ? body.api_key.trim() : '';
  if (key.length < 8 || key.length > 4096 || /\s/.test(key)) throw new UserError('Paste the API key exactly as it was given to you.');
  return key;
}

/** What to do once a sign-in is stored: drop the key it replaces (one way of connecting at a time) and describe the connection. */
const SIGNED_IN = {
  'upload-post': async () => {
    const account = await uploadPostAccount((await uploadPostAuthorization()).header);
    deleteSecret('upload_post_api_key');
    updateSettings({
      upload_post: { ...(account.ok ? { email: account.email, plan: account.plan, tiktok_ad_accounts: account.tiktok, ...(account.currency ? { tiktok_currency: account.currency } : {}) } : {}), checked_at: new Date().toISOString() },
    });
  },
  fal: async () => {
    deleteSecret('fal_api_key');
    await describeFal();
  },
};

/** Asks fal how the connected account stands (can it generate, how much credit) and keeps the answer for the dashboard. */
async function describeFal() {
  const token = await falOAuth.accessToken();
  const key = token ? null : getSecret('fal_api_key');
  if (!token && !key) return false;
  const { ok, ...account } = token ? await falAccountBySignIn(`Bearer ${token}`) : await falAccountByKey(key.value);
  // `verified: false` means fal did not answer; what was known before is kept out rather than shown as current.
  updateSettings({ fal: { verified: ok, ...(ok ? account : {}), checked_at: new Date().toISOString() } });
  return true;
}

/** The browser comes back here from the service's consent screen. No API token: the `state` we issued is the proof. */
async function oauthCallback(res, url, oauth) {
  const back = (result) => {
    const to = `/?oauth=${result}&service=${oauth.id}#connections`;
    // Sent on from another site, a browser keeps the cookie of the local page to itself: this page goes there on its own.
    if (!cloud()) return send(res, 200, `<!doctype html><meta http-equiv="refresh" content="0;url=${to.replace('&', '&amp;')}">`, 'text/html; charset=utf-8');
    res.writeHead(302, { ...SECURITY_HEADERS, Location: to });
    res.end();
  };
  if (url.searchParams.get('error')) {
    oauth.cancelSignIn(url.searchParams.get('state'));
    return back('denied');
  }
  try {
    await oauth.finishSignIn({ state: url.searchParams.get('state'), code: url.searchParams.get('code') });
    await SIGNED_IN[oauth.id]();
    return back('connected');
  } catch (error) {
    if (!(error instanceof UserError)) console.error(error);
    return back('failed');
  }
}

/**
 * The workspace as the page gets it: each ad also says whether it can have a still and in which frame, so room is left
 * before the image arrives; and `tests` is the ad ideas in the order they are offered, so the page never sorts them.
 */
function pageWorkspace() {
  const workspace = readWorkspace();
  return {
    ...workspace,
    // The page never needs the address a still comes from: only whether there is one, and its shape.
    // `video`: whether the ad's own video is on this computer for the planner to take in, and whether OpenAdStudio can get it (theirs.mjs).
    ads: workspace.ads.map(({ still_url: _, ...ad }) => ({ ...ad, poster: adTarget({ ...ad, still_url: _ })?.shape ?? null, video: theirState(ad) })),
    tests: orderTests(workspace.patterns, workspace.ads),
    // On the web the agent may have no browser to read their ads with: the scenes are then written without one.
    ...(cloud() ? { without_ads: withoutAds(workspace) } : {}),
  };
}

/** Requests that change something and have not answered yet (this one included). */
let writing = 0;

/**
 * What is at work in the open business, in the words a refusal uses, or null. Another business is opened only when
 * nothing is: a run, a draft being cut or a request half done would otherwise carry on in the other one's folder.
 */
function atWork() {
  if (busyRun()) return 'the run in progress';
  if (panelBusy() || cutting()) return 'the drafts being cut';
  return writing > 1 ? 'what is being saved' : null;
}

/** Opens a business that has just been brought from their computer, unless something of the one that is open is at work. */
function openBrought(id) {
  if (atWork()) return false;
  openBusiness(id);
  return true;
}

/** Everything the page shows, and what an agent is told from. */
async function wholeState({ refreshTools = false, guest = null } = {}) {
  if (cloud()) {
    lookForFilms();
    lookForAccount();
    lookAtBrought();
  }
  settlePosts();
  const creative = await creativeState(currentWorkspace(), { refreshTools });
  const launch = await launchState(currentWorkspace(), creative);
  const workspace = pageWorkspace();
  return {
    version: VERSION,
    serves: SERVES,
    // Where it is told about (config.mjs site), for the link at the foot of the menu.
    site: site(),
    // The businesses on file and the one that is open (workspace.mjs listBusinesses): the rest of this answer is about it.
    businesses: listBusinesses(),
    connections: await connections({ refresh: refreshTools }),
    workspace,
    // What this business counts, the most one may cost, and whether its site tells TikTok (counting.mjs).
    conversion: conversionState(currentWorkspace(), workspace.business, billedIn(readLaunch())),
    // The brand's colours, letters and logo as read from the site (brand.mjs), and the colour the ads are drawn in.
    brand: brandState(),
    creative,
    launch,
    results: resultsState(),
    // Their ads on the other networks, and what it takes to have some there (elsewhere.mjs).
    networks: networksHere(launch),
    judge: judgeState(),
    // What was heard and seen in the made videos (watch.mjs), and the drafts being made (panel.mjs).
    watch: watchState(),
    panel: panelState(),
    // The chat beside the videos and the formats a plan can be asked in (notes I4a 9), for the Create page.
    chat: chatState(),
    formats: FORMATS.map(({ id, name, about, needs }) => ({ id, name, about, needs: needs ?? null })),
    // The colours an ad can be drawn in besides the brand's own (creative.mjs FIELDS), and the usual one.
    fields: FIELDS,
    field: LOOK.field,
    active_run: activeRun(),
    runs: listRuns(15),
    // What an agent asked for that waits for the owner's yes (asks.mjs).
    asks: asksState(),
    // The budget their agent runs the ads in by itself, and what it did and why (agency.mjs).
    agency: await agencyState(),
    // In the web version: who is signed in, their agents, what is known of their computer, and what they asked for that waits for an agent.
    // Where their agent is called when there is something for it, which is nobody's but theirs (alarm.mjs).
    ...(cloud() ? { ...cloudState(guest), last_ask: lastAsk(), alarm: guest ? null : alarmState() } : {}),
  };
}

/** What the page and the agents are told of the other networks. */
const networksHere = (launch) => networksState({ launch, best: bestHere() });
const networksNow = async () => networksHere(await launchState());
/** The network a request is about, or a refusal. */
function netOf(value) {
  if (!isNetwork(value)) throw new UserError('Say which network: x or pinterest.');
  return value;
}

/** What this business counts, as the page's state has it. */
const conversionNow = () => conversionState(currentWorkspace(), readWorkspace().business, billedIn(readLaunch()));

/** Numbers older than this are read again before an agent is told of them, as the Improve page does. */
const STALE_MS = 15 * 60_000;
/** How long an answer waits for TikTok: the reading goes on after it, and the next answer has it. */
const READ_MS = 20_000;
let readingNumbers = null;

/** What `work` gives, or `late` when it takes longer than that. */
async function inTime(work, late) {
  let timer;
  const over = new Promise((resolve) => {
    timer = setTimeout(() => resolve(late), READ_MS);
  });
  return Promise.race([work, over]).finally(() => clearTimeout(timer));
}

/**
 * Whether an agent asks what the ads are for before the first ones are prepared, as Launch does (web/views/launch.js
 * beforeBudget): nobody has said it, and no pixel of the ad account counts signups already. TikTok is asked only then.
 */
async function isUnsaid({ conversion, connections: there, creative, launch }) {
  if (conversion.chosen || launch.launch || !there.upload_post.connected || !creative.videos?.length) return false;
  const options = await inTime(launchOptions().catch(() => null), null);
  return Boolean(options) && !options.pixels?.some((pixel) => pixel.active && pixel.heard !== false);
}

/** Reads how the ads stand and their numbers again when they are on and the last ones are old. Answers what to say when it could not. */
async function freshNumbers() {
  return [...(await freshThere()), ...(await freshHere())];
}

/** The same of the ads on the other networks, each by itself. */
async function freshThere() {
  const ws = currentWorkspace();
  const notes = await Promise.all(staleThere(STALE_MS, ws).map(async (network) => {
    const { name } = AD_NETWORKS[network];
    const key = `${ws}/${network}`;
    if (!readingThere.has(key)) {
      const reading = refreshThere(network, { ws }).then((record) => (mayRunThere(record) ? numbersThere(network, { ws }) : null)).then(() => null, (error) => `The numbers of ${name} could not be read again: ${error instanceof UserError ? error.message : 'something went wrong inside OpenAdStudio.'} The ones below are the last ones.`).finally(() => readingThere.delete(key));
      readingThere.set(key, reading);
    }
    return inTime(readingThere.get(key), `${name} is slow to answer. Its numbers below are the last ones; call status again in a minute.`);
  }));
  return notes.filter(Boolean);
}
const readingThere = new Map();

async function freshHere() {
  const launch = readLaunch();
  const rests = restsUnread(launch, STALE_MS);
  if ((launch?.status !== 'live' && !rests) || adsAtWork()) return [];
  const last = readResults();
  const isNew = (at) => Date.now() - Date.parse(at ?? '') < STALE_MS;
  // How the ads stand too: the page may have read the numbers alone a moment ago, and one that was rejected would read as on its way.
  if (!rests && last?.launch_id === launch.id && isNew(last.fetched_at) && isNew(launch.checked_at)) return [];
  readingNumbers ??= refresh()
    .then((now) => (now.status === 'live' ? readNumbers() : null))
    .then(() => null, (error) => `TikTok's numbers could not be read again: ${error instanceof UserError ? error.message : 'something went wrong inside OpenAdStudio.'} The ones below are the last ones.`)
    .finally(() => {
      readingNumbers = null;
    });
  const note = await inTime(readingNumbers, 'TikTok is slow to answer. The numbers below are the last ones; call status again in a minute.');
  return note ? [note] : [];
}

/**
 * The ads of this business that came from a computer and read as off are asked for while the page loads: what their file
 * says of them is not what the network has. The page has the answer the next time it looks.
 */
function lookAtBrought() {
  const ws = currentWorkspace();
  if (Date.now() - (lookedAtBrought.get(ws) ?? 0) < 60_000 || ![readLaunch(ws), ...recordsThere(ws)].some((record) => record?.brought && restsUnread(record, STALE_MS))) return;
  lookedAtBrought.set(ws, Date.now());
  freshNumbers().catch((error) => console.error(error));
}
const lookedAtBrought = new Map();

/** The launch a yes was read on, by its id (launch.mjs sameLaunch), or null when the page says none. */
const idOf = (value) => (typeof value === 'string' && value ? value : null);

/** Whether ads are being made on TikTok right now: that work writes the launch step by step. */
const adsAtWork = () => ['launch-ads', 'add-ad', 'put-ad'].includes(busyRun()?.task);

/** What the page does by itself when it is open, for an agent with no page: the free sketch of a scene that has none. It never holds an answer up. */
function sketch() {
  if (busyRun() || !readPlan()?.plan) return;
  try {
    startDrafts(currentWorkspace(), { auto: true });
  } catch {
    // The scene is told of without it.
  }
}

/** The name a file an agent adds goes in under: one that is taken gets a number, because nobody was asked whether the other may go. */
function freeName(name) {
  const clean = cleanName(name);
  const taken = new Set(listFootage().map((file) => file.name));
  if (!clean || !taken.has(clean)) return name;
  const [, stem, ext] = /^(.{1,56}).*(\.[a-z0-9]+)$/.exec(clean);
  let number = 2;
  while (taken.has(`${stem}-${number}${ext}`)) number += 1;
  return `${stem}-${number}${ext}`;
}

/** Who does it, by its name: on the web the one they signed in, as it is kept there; on a computer, what the program says of itself. */
const named = (agent, said) => agent?.name ?? whoIs(said);
/** Who asks, in the web version: `{ name, id }` of a person's agent, or null for their page. Its name is in any letters, and a header is not. */
function agentIn(req) {
  if (!cloud() || req.headers['x-openads-by'] !== 'agent') return null;
  const [said, id] = [String(req.headers['x-openads-agent'] ?? ''), short(req.headers['x-openads-agent-id'], 12) || null];
  try {
    return { name: short(decodeURIComponent(said), 80) || null, id };
  } catch {
    return { name: short(said, 80) || null, id };
  }
}

/** The state as somebody they let in sees it: what is left in the owner's accounts is of nobody else. */
function forGuest(state, guest) {
  if (!guest) return state;
  const { balance: _balance, account: _account, currency: _currency, billing_url: _billing, ...fal } = state.connections.fal ?? {};
  return { ...state, connections: { ...state.connections, fal } };
}

/** An ad by its name, on whichever network it is, for what is written of it. */
const adCalled = (hook) => called(short(recordsThere().find(({ ads }) => ads[hook])?.ads[hook].label ?? nameOf({ launch: { launch: readLaunch() } }, hook), 60));
/** Something done to the ads by hand, on the page: their agent reads it the next time it comes, or it would not know why an ad is off. */
const byHand = (guest, what, more) => isUsed() && noteDone({ what, by: guest?.email ?? 'owner', hand: true, ...more });

/** What the agent of a guest is told first: whose ads these are, and who says yes to what costs money. */
const whoseAds = ({ role, email }) =>
  `These ads are of ${readSettings().upload_post?.email ?? 'somebody else'}, who let ${email} in, and you work for ${email}. ${role === 'see' ? 'They may only look: tell them how things stand, and begin nothing.' : role === 'run' ? 'What costs money waits for the yes of whoever the ads are of, on their own dashboard, for a day.' : 'They may say yes to what costs money, on their dashboard. It is paid with the accounts of whoever the ads are of.'} Where the accounts are connected is only for whoever the ads are of.`;

/**
 * `POST /api/runs` in the web version. What a brain does is done by the person's agent: asked for on the page it waits for
 * them, and one that asks to begin gets a ticket. What this server does itself, filming and preparing ads, starts here,
 * and only from the page: an agent asks for it (asks.mjs).
 */
async function runOnline(body, agent, guest) {
  const options = runOptions(body);
  if (taskOf(body.task)?.cloud) {
    // With a workshop nobody has to be told of a finish: it is done here.
    if (!agent && cloud().workshop && body.task === 'finish-creatives') return finishNow(), { status: 202, value: { begun: true } };
    if (!agent) {
      const request = await askFor(body.task, options, currentWorkspace(), { who: guest?.id });
      // Their agent is called for it, when there is where.
      if (!guest) lookNow();
      return { status: 202, value: { request, alarm: guest ? null : alarmState() } };
    }
    return { status: 201, value: await beginJob({ task: body.task, options, agent: agent.name, by: agent.id, who: guest?.id ?? null, asked: body.asked === true, onStart: () => stopPanel() }) };
  }
  // An agent takes up what was asked for without saying what it is.
  if (agent && body.asked === true && body.task === undefined) return { status: 201, value: await beginJob({ agent: agent.name, by: agent.id, who: guest?.id ?? null, asked: true, onStart: () => stopPanel() }) };
  if (!taskOf(body.task)?.worker || options.piece) return { status: 404, value: { error: NOT_ONLINE } };
  if (agent) return { status: 403, value: { error: ON_THE_DASHBOARD } };
  // What this server does itself pays or publishes: of the people they let in, only who may say yes begins it.
  if (guest && guest.role !== 'approve') return { status: 403, value: { error: refusal(guest), guest: true } };
  // The yes is to what they were looking at. It is compared again by the work itself: a film on its way is waited for.
  const other = unseen(options, body.seen);
  if (other) throw new UserError(other);
  await filmsAreIn();
  const { yes, add } = shownWith(body);
  if (options.add) Object.assign(options.add, add);
  const run = await startRun({ task: body.task, options: { ...options, yes }, who: guest?.email ?? null, onStart: () => stopPanel() });
  // Finishing what is filmed costs nothing: there was no yes to it.
  if (body.task !== 'make-creatives' || body.cap_usd > 0) noteYes(guest, body.task, { title: taskOf(body.task).title, started: run.id, ...(body.cap_usd > 0 ? { amount: body.cap_usd, currency: 'USD' } : {}) });
  return { status: 201, value: { run } };
}

async function api(req, res, url, port) {
  const { pathname } = url;
  const method = req.method;
  let match;

  const agent = agentIn(req);
  // Somebody the owner let in, on the owner's ads (cloud/team.mjs).
  const guest = guestOf(req);
  if (cloud()) {
    if (pathname.startsWith('/api/private/')) {
      const { status, value } = await privateRoute(req, pathname, method === 'GET' ? {} : await readBody(req));
      return json(res, status, value);
    }
    if (notHere(method, pathname)) return json(res, 404, { error: NOT_ONLINE });
    if (agent && !agentMay(method, pathname)) return json(res, 403, { error: ON_THE_DASHBOARD });
    const no = notForGuest(guest, method, pathname);
    if (no) return json(res, 403, no);
    // Asking to be told is no visit: the program of an agent does it by itself, with nobody at work.
    if (agent && !guest && pathname !== '/api/agent/events') noteCame();
  }

  // A page drawn for one business never changes another: it says which one it shows, and is told to reload when
  // another was opened since (in another tab, say). Reading is let through; the page reloads by itself on what it reads.
  const shown = req.headers['x-openads-business'];
  if (method !== 'GET' && typeof shown === 'string' && shown && shown !== currentWorkspace()) {
    return json(res, 409, { error: 'Another business is open now. Reload the page.', reload: true });
  }

  // ---- the businesses: one is open at a time, and everything else on the page is about that one.
  if (method === 'POST' && pathname === '/api/businesses') {
    const body = await readBody(req);
    addBusiness({ url: typeof body.url === 'string' ? body.url.slice(0, 300) : '' }, { busy: atWork() });
    return json(res, 201, { businesses: listBusinesses() });
  }
  if (method === 'POST' && pathname === '/api/businesses/open') {
    const body = await readBody(req);
    openBusiness(body.id, { busy: atWork() });
    return json(res, 200, { businesses: listBusinesses() });
  }

  if (method === 'GET' && pathname === '/api/state') return json(res, 200, forGuest(await wholeState({ refreshTools: url.searchParams.get('refresh') === '1', guest }), guest));

  // ---- for an agent in a terminal (mcp.mjs): which panel this is, where everything stands, one thing in full.
  if (method === 'GET' && pathname === '/api/panel') return json(res, 200, { version: VERSION, serves: SERVES, pid: process.pid, ...(cloud() ? { busy: writing > 0 || Boolean(readingNumbers) || atWorkOutside(), wake_at: wakeAt(), ads_on: anyAdsOn() } : {}) });
  if (method === 'GET' && pathname === '/api/agent/status') {
    const notes = await freshNumbers();
    // They may have put it right a moment ago, and have asked their agent to go on.
    if (cloud()) await lookForAccount({ least: 15_000 });
    sketch();
    // What the owner said no to today, and whether nothing can be read of the ads until they sign in again.
    const state = { ...(await wholeState({ guest })), refused: refusedToday(), signed_out: notes.some((note) => /connect(ed)?\b.* again\b.*Connections/i.test(note)) };
    state.unsaid = await isUnsaid(state);
    const { text } = agentStatus(cloud() ? { ...state, elsewhere: waitingElsewhere() } : state, { url: cloud()?.url ?? `http://127.0.0.1:${port}`, notes });
    const { inputs, business } = state.workspace;
    return json(res, 200, { text: guest ? `${whoseAds(guest)}\n\n${text}` : text, business: currentWorkspace(), businesses: state.businesses, empty: !inputs?.url && !business, fixes: fixesOf(state)?.message ?? null });
  }
  if (method === 'GET' && pathname === '/api/agent/look') {
    const what = url.searchParams.get('what') ?? '';
    if (!LOOKS.includes(what)) throw new UserError(`Look at one of: ${LOOKS.join(', ')}.`);
    if (what === 'scene') sketch();
    const id = url.searchParams.get('id');
    return json(res, 200, { text: agentLook(forGuest(await wholeState({ guest }), guest), what, id, { links: cloud() ? await linksOf(what, id) : null }), business: currentWorkspace() });
  }
  // The agent that runs the ads inside a budget: it comes in, writes in its notebook, asks for a budget, or stops (agency.mjs).
  if (method === 'POST' && pathname === '/api/agent/agency') {
    const body = await readBody(req);
    const by = named(agent, body.by);
    if (body.action === 'stop') {
      await stopEverything({ by, hand: false });
      return json(res, 200, { text: 'Every ad is off and the budget is stopped: nothing more is spent. Only they start it again, on the dashboard.', business: currentWorkspace() });
    }
    if (body.action === 'unask') return json(res, 200, { text: takeBack(body.ask, { only: guest ? `${by} of ${guest.email}` : null }), business: currentWorkspace() });
    // A visit says that these ads are looked after, and until when (alarm.mjs). That is only of who may say yes to money here.
    const looksAfter = !guest || guest.role === 'approve';
    if (body.action === 'end' && !looksAfter) return json(res, 200, { text: 'You came to look, so there is no visit of yours to end, and your line was not kept. What you found out stays with the action fact.', business: currentWorkspace() });
    if (body.action !== 'begin') {
      const text = writeDown(body);
      if (!cloud() || body.action !== 'end') return json(res, 200, { text, business: currentWorkspace() });
      tookIn({ ended: true });
      return json(res, 200, { text: `${text}${guest ? '' : partingWords()}`, business: currentWorkspace() });
    }
    const notes = await freshNumbers();
    if (cloud()) await lookForAccount({ least: 15_000 });
    sketch();
    const text = await visit({ state: await wholeState({ guest }), by, notes, refused: refusedToday(), counts: looksAfter });
    if (cloud() && looksAfter) tookIn();
    return json(res, 200, { text: guest ? `${whoseAds(guest)}\n\n${text}` : text, business: currentWorkspace() });
  }
  // An agent asks to be told when there is something for it, or lets go of that (alarm.mjs). Only theirs: it is them it works for.
  if (cloud() && method === 'POST' && pathname === '/api/agent/events') {
    const { what, params } = await readBody(req);
    return json(res, 200, guest ? { error: { code: -32602, message: 'Only whoever these ads are of can have an agent called for them.' } } : await askedOfEvents(what, params, { by: named(agent) }));
  }
  // What counts for them and how to put it on their site: the code comes from TikTok each time, for nothing.
  if (method === 'GET' && pathname === '/api/agent/conversion') {
    const state = await wholeState();
    const asked = state.connections.upload_post.connected ? await pixelsNow().catch((error) => ({ problem: error instanceof UserError ? error.message : 'Something went wrong inside OpenAdStudio.' })) : {};
    return json(res, 200, { text: conversionText(state, { record: readConversion(), ...asked }), business: currentWorkspace() });
  }

  // ---- what an agent wants that pays or publishes: a question for the owner, and their answer (asks.mjs).
  if (method === 'POST' && pathname === '/api/asks') {
    const body = await readBody(req);
    // Inside the budget only the agent of who may say yes acts by itself: what somebody else asks for is a question.
    return json(res, 200, await createAsk(body, { by: guest ? (agent ? `${named(agent)} of ${guest.email}` : guest.email) : named(agent, body.by), day: Boolean(guest), page: Boolean(cloud()) && !agent, self: guest ? Boolean(agent) && guest.role === 'approve' : !cloud() || Boolean(agent) }));
  }
  if ((match = pathname.match(/^\/api\/asks\/([a-f0-9]{12})$/))) {
    // How a question went, for the agent that asked it: in the web version only the page answers.
    if (cloud() && method === 'GET') return json(res, 200, { ask: askNow(match[1]) });
    if (method === 'POST') {
      const { approve, amount, via } = await readBody(req);
      const answer = await answerAsk(match[1], { approve: approve === true, amount, via: cloud() || via === 'page' || via === undefined ? 'page' : whoIs(via), who: guest?.email ?? null });
      if (cloud()) lookNow();
      return json(res, 200, answer);
    }
  }

  // ---- what an agent says of its work, and that all of it was handed over (web version).
  const work = cloud() ? await workRoute(method, pathname, () => readBody(req), { open: openBrought }) : null;
  if (work) return json(res, work.status, work.value);

  // ---- what they asked for on the page that waits for their agent (web version).
  const asked = cloud() ? await requestRoute(method, pathname, () => readBody(req)) : null;
  if (asked && method === 'POST' && !guest) lookNow();
  if (asked) return json(res, asked.status, asked.value);

  if ((match = pathname.match(/^\/api\/footage\/([^/]{1,300})$/))) {
    let name;
    try {
      name = decodeURIComponent(match[1]);
    } catch {
      throw new UserError('That file name cannot be used.');
    }
    if (busyRun()) throw new UserError('Wait for the run in progress to finish before changing the footage.');
    if (method === 'PUT') {
      // The name it is kept under (cleaned), so the page can pick the file it just added. The page's own takes the place of
      // the one of that name; an agent's (`beside`) goes in beside it, and it is told so.
      const free = url.searchParams.get('beside') === '1' ? freeName(name) : name;
      const saved = await saveFootage(free, req);
      await indexFootage();
      return json(res, 200, { creative: await creativeState(), saved, beside: free === name ? null : cleanName(name) });
    }
    if (method === 'DELETE') {
      removeFootage(name);
      return json(res, 200, { creative: await creativeState() });
    }
  }

  // ---- a competitor's ad itself: its video, which the planner takes in before it writes an ad that follows it (theirs.mjs).
  // PUT keeps the file the owner added; POST gets it from the ad's own page in Meta's library; DELETE takes it off this computer.
  if ((match = pathname.match(/^\/api\/ads\/([a-z0-9-]{1,48})\/video$/)) && ['PUT', 'POST', 'DELETE'].includes(method)) {
    const ad = readAds().find((item) => item.id === match[1]);
    if (!ad) throw new UserError('That ad is not on file.');
    if (busyRun()) throw new UserError('Wait for the run in progress to finish.');
    if (method === 'PUT') await saveTheirs(ad, req);
    else if (method === 'DELETE') removeTheirs(ad);
    else if (!(await fetchTheirs(ad, { again: true }))) throw new UserError(theirState(ad).fetch ? 'Their page did not show the video this time. Try again, or add the file yourself.' : 'OpenAdStudio cannot get this video by itself. Add the file yourself.');
    return json(res, 200, { workspace: pageWorkspace() });
  }

  // ---- the brand: read again from the site (free, code only), or the owner's own colour for it.
  if (method === 'POST' && pathname === '/api/brand/read') {
    if (busyRun()) throw new UserError('Wait for the run in progress to finish.');
    const brand = await readBrand();
    return json(res, 200, { brand, creative: await creativeState() });
  }
  if (method === 'PUT' && pathname === '/api/brand/color') {
    const body = await readBody(req);
    return json(res, 200, { brand: chooseBrandColour(body.color === null ? null : String(body.color ?? '').slice(0, 40)) });
  }

  // ---- the Create page's own work: free drafts, made in the background; a look at a made video, paid.
  if (method === 'POST' && pathname === '/api/drafts') {
    const body = await readBody(req);
    const hooks = Array.isArray(body.hooks) ? body.hooks.filter((hook) => typeof hook === 'string' && /^[a-z0-9-]{1,48}$/.test(hook)).slice(0, FILMS.most) : null;
    const started = startDrafts(currentWorkspace(), { hooks, auto: body.auto === true, busy: busyRun() });
    return json(res, 200, { started, panel: panelState() });
  }
  if (method === 'POST' && pathname === '/api/watch') {
    const body = await readBody(req);
    const cap = typeof body.cap_usd === 'number' ? body.cap_usd : Number.NaN;
    const look = await watchNow(body.hook, cap, currentWorkspace(), { busy: busyRun() });
    return json(res, 200, { spent_usd: look.spent_usd ?? 0, watch: watchState() });
  }

  // ---- step 5: the ads on TikTok. Preparing them is a run; these are the short calls around it.
  if (method === 'GET' && pathname === '/api/launch/options') {
    return json(res, 200, { options: await launchOptions({ refresh: url.searchParams.get('refresh') === '1' }) });
  }
  if (method === 'POST' && pathname === '/api/launch/connect') {
    const { profile } = await readBody(req);
    return json(res, 200, { url: await connectAdsUrl(typeof profile === 'string' ? profile.slice(0, 120) : null) });
  }
  if (method === 'POST' && pathname === '/api/launch/pixel') {
    const { name, advertiser_id: advertiser } = await readBody(req);
    const pixel = await createPixel({ name, advertiser });
    return json(res, 200, { pixel, options: await launchOptions({ refresh: true }) });
  }
  if (method === 'POST' && pathname === '/api/launch/audience') {
    const { kind, pixel_id, source_id, countries, advertiser_id: advertiser } = await readBody(req);
    const audience = await createAudience({ kind, pixel_id, source_id, countries, advertiser });
    return json(res, 200, { audience, options: await launchOptions({ refresh: true }) });
  }
  // ---- the other networks: what their ad account there has, where it is connected, and what putting a film there comes to.
  if (method === 'GET' && pathname === '/api/networks') {
    const asked = url.searchParams.get('network');
    // Each by itself: one that does not answer never hides the other.
    const nets = asked ? [netOf(asked)] : Object.keys(AD_NETWORKS);
    const said = {};
    await Promise.all(nets.map((network) => optionsThere(network, { refresh: url.searchParams.get('refresh') === '1' }).catch((error) => {
      if (!(error instanceof UserError)) throw error;
      said[network] = error.message;
    })));
    return json(res, 200, { networks: await networksNow(), said });
  }
  if (method === 'POST' && pathname === '/api/networks/connect') return json(res, 200, { url: await connectThere(netOf((await readBody(req)).network)) });
  if (method === 'POST' && pathname === '/api/networks/offer') {
    const { network, hook, days, daily, given } = await readBody(req);
    return json(res, 200, { offer: await offerThere({ network: netOf(network), scene: isHook(hook) ? hook : null, days, daily, given: wordsGiven(given) }) });
  }
  // ---- what this business counts: what the owner says, where the code of its site is, and whether TikTok hears it.
  if (method === 'PUT' && pathname === '/api/conversion') {
    const { kind, most, by } = await readBody(req);
    // The ads being prepared look for what counted when they began.
    if (adsAtWork()) throw new UserError('An ad is being prepared on TikTok. Wait for it to finish.');
    setConversion({ kind, most }, { by: agent || by === 'agent' ? 'agent' : 'owner', currency: billedIn(readLaunch()) });
    return json(res, 200, { conversion: conversionNow() });
  }
  if (method === 'POST' && (match = pathname.match(/^\/api\/conversion\/(installed|check|pixel)$/))) {
    if (match[1] === 'pixel') {
      const pixel = await pixelNamed({ name: (await readBody(req)).name, advertiser: readLaunch()?.settings?.advertiser_id ?? null });
      if (pixel.code) notePixel(pixel.code);
      return json(res, 200, { pixel });
    }
    if (match[1] === 'check') await checkPixel();
    else {
      const { where, how, server, pixel } = await readBody(req);
      noteInstalled({ where, how, server, pixel: pixel ?? null });
      if (cloud()) codeIsOn();
    }
    return json(res, 200, { conversion: conversionNow() });
  }

  // ---- the budget their agent runs the ads in by itself (agency.mjs): theirs to give, to stop and to let go on.
  if (method === 'POST' && (match = pathname.match(/^\/api\/agency\/(budget|stop|on)$/))) {
    const by = guest?.email ?? 'owner';
    if (match[1] === 'budget') {
      const { total, day, films, most, days, show_first } = await readBody(req);
      await approveBudget({ total, day, films, most, days, show_first }, { by });
      noteYes(guest, 'budget', { title: 'Let your agent run your ads', amount: total, currency: billedIn(readLaunch()) });
    } else if (match[1] === 'stop') await stopEverything({ by });
    else goOn();
    // Whoever may run them now is told at once, when there is where.
    if (cloud()) lookNow();
    const launch = await launchState();
    return json(res, 200, { agency: await agencyState(), launch, asks: asksState(), networks: networksHere(launch), conversion: conversionNow() });
  }

  // Where their agent is called: theirs alone to say, on this page. Neither an agent nor somebody they let in may.
  if (cloud() && pathname.startsWith('/api/agency/alarm')) {
    if (method === 'PUT' && pathname === '/api/agency/alarm') {
      const { url: to, key, own } = await readBody(req);
      return json(res, 200, { alarm: await setAlarm(own === undefined ? { url: to, key } : { own }) });
    }
    if (method === 'DELETE' && pathname === '/api/agency/alarm') return json(res, 200, { alarm: removeAlarm() });
    if (method === 'POST' && pathname === '/api/agency/alarm/now') return json(res, 200, { alarm: await callNow() });
  }

  if (method === 'POST' && pathname === '/api/launch/pause') {
    // Stopping the spending never waits for anything else.
    const { network = null } = await readBody(req);
    if (network) await pauseThere(netOf(network));
    else await pause();
    byHand(guest, network ? `Turned off the ads on ${AD_NETWORKS[network].name}` : 'Turned off every ad on TikTok', { kind: 'off' });
    const launch = await launchState();
    return json(res, 200, { launch, networks: networksHere(launch) });
  }
  // One ad at a time. Turning off only saves money, so nothing is asked first and no run holds it back.
  if (method === 'POST' && pathname === '/api/launch/ad/off') {
    const { hooks, why = null, by = null } = await readBody(req);
    // An agent says who it is, and the page does not. One that runs the ads by itself gives its reason with everything.
    const mine = agent || by ? named(agent, by) : null;
    const reason = mine && isRunByAgent() ? reasonOf({ why }) : typeof why === 'string' ? why : null;
    const asked = Array.isArray(hooks) ? [...new Set(hooks)].slice(0, 50) : [];
    if (!asked.length) throw new UserError('Say which ads to turn off.');
    // Said and wrong is refused before any is turned off: left out, it would go on spending with everybody believing it off.
    const there = [...Object.keys(readLaunch()?.ads ?? {}), ...recordsThere().flatMap(({ ads, adding = {} }) => Object.keys({ ...ads, ...adding }))];
    const odd = asked.find((hook) => !isAd(hook) || (there.length && !there.includes(hook)));
    if (odd !== undefined) throw new UserError(`Say which ads to turn off by their ids: ${called(short(odd, 60))} is none, so nothing was turned off.${there.length ? ` There is: ${there.join(', ')}.` : ''}`);
    // One that cannot be turned off never leaves the others on.
    const failed = [];
    for (const hook of asked) {
      try {
        await (networkOfAd(hook) ? turnOffThere : turnOff)({ hook });
        const what = `Turned off ${adCalled(hook)}`;
        if (mine) noteDone({ what, kind: 'off', ad: hook, why: reason, by: mine });
        else byHand(guest, what, { kind: 'off', ad: hook });
      } catch (error) {
        failed.push(error);
      }
    }
    if (failed.length) throw failed.find((error) => !(error instanceof UserError)) ?? (failed.length === 1 ? failed[0] : new UserError(failed.map((error) => error.message).join(' ')));
    const launch = await launchState();
    return json(res, 200, { launch, results: resultsState(), networks: networksHere(launch) });
  }
  if (method === 'POST' && pathname === '/api/launch/ad/on') {
    const { hook, days, approved, ends_at, launch } = await readBody(req);
    if (!isAd(hook)) throw new UserError('Say which ad to turn on.');
    if (networkOfAd(hook)) {
      await turnOnThere({ hook, days: Number.isInteger(days) && days > 0 ? days : 0, approved: Number(approved), ends_at: typeof ends_at === 'string' ? ends_at : null, shown: idOf(launch) });
      noteYes(guest, 'turn_on', { title: `Turn on ${hook}`, amount: Number(approved) || null });
      byHand(guest, `Turned on ${adCalled(hook)}`, { kind: 'on', ad: hook });
      return json(res, 200, { networks: await networksNow() });
    }
    if (adsAtWork()) throw new UserError('An ad is being prepared on TikTok. Wait for it to finish.');
    await turnOn({ hook, days: Number.isInteger(days) && days > 0 ? days : 0, approved: Number(approved), ends_at: typeof ends_at === 'string' ? ends_at : null, shown: idOf(launch) });
    noteYes(guest, 'turn_on', { title: `Turn on ${hook}`, amount: Number(approved) || null, currency: billedIn(readLaunch()) });
    byHand(guest, Number.isInteger(days) && days > 0 ? `Gave ${adCalled(hook)} ${days} more ${days === 1 ? 'day' : 'days'}` : `Turned on ${adCalled(hook)}`, { kind: 'on', ad: hook, amount: Number(approved) || null, currency: billedIn(readLaunch()) });
    return json(res, 200, { launch: await launchState(), results: resultsState() });
  }
  if (method === 'POST' && pathname === '/api/networks/refresh') {
    const network = netOf((await readBody(req)).network);
    await refreshThere(network);
    // Their numbers go with how they stand: one press reads both.
    if (readThere(network)?.live_since) await numbersThere(network);
    return json(res, 200, { networks: await networksNow() });
  }
  if (method === 'POST' && (match = pathname.match(/^\/api\/launch\/(start|refresh|reset)$/))) {
    if (busyRun() && match[1] !== 'refresh') throw new UserError('Wait for the run in progress to finish.');
    if (match[1] === 'start') {
      const { approved, launch } = await readBody(req);
      await start({ approved: Number(approved), shown: idOf(launch) });
      byHand(guest, 'Turned on every ad that was ready', { kind: 'on', amount: Number(approved) || null, currency: billedIn(readLaunch()) });
      noteYes(guest, 'turn_on_all', { title: 'Turn on the ads', amount: Number(approved) || null, currency: billedIn(readLaunch()) });
    }
    else if (match[1] === 'refresh') await refresh();
    else {
      // `looked`: the network could not say how they stand, and they answer that they are off, having looked there.
      const { looked, network } = cloud() ? await readBody(req) : {};
      if (network) {
        await putAwayThere(netOf(network), { looked: looked === true });
        return json(res, 200, { networks: await networksNow() });
      }
      startOver({ looked: await sureTheyAreOff({ looked: looked === true }) });
    }
    return json(res, 200, { launch: await launchState() });
  }

  // ---- step 6: what the ads did
  if (method === 'POST' && pathname === '/api/results/read') {
    await readNumbers();
    return json(res, 200, { results: resultsState(), agency: await agencyState() });
  }
  if (method === 'PUT' && pathname === '/api/results/signups') {
    const { signups, hook, count, value } = await readBody(req);
    const launch = readLaunch();
    const network = networkOfAd(hook);
    if (network) {
      const record = readThere(network);
      if (!record?.ads[hook]) throw new UserError(`${called(short(hook, 60))} is not one of the ads.`);
      countThere(network, { ...readSignups()[record.id], [hook]: count }, value === undefined ? {} : { [hook]: value });
      return json(res, 200, { networks: await networksNow() });
    }
    // The count of one ad, said in a terminal: what is on file of the others stays.
    if (hook !== undefined && !launch?.settings.hooks.includes(hook)) throw new UserError(`${called(short(hook, 60))} is not one of the ads.${launch ? ` There is: ${launch.settings.hooks.join(', ')}.` : ''}`);
    saveSignups(hook === undefined ? signups : { ...readSignups()[launch.id], [hook]: count }, currentWorkspace(), hook === undefined || value === undefined ? {} : { [hook]: value });
    return json(res, 200, { results: resultsState() });
  }

  // ---- the owner's own changes to the plan. None of them generates anything: they make pieces due, and the page says the cost.
  if (pathname === '/api/plan' || pathname.startsWith('/api/plan/')) {
    if (busyRun()) throw new UserError('Wait for the run in progress to finish before changing the plan.');
    if (method === 'PATCH' && pathname === '/api/plan') {
      patchPlan(await readBody(req));
      return json(res, 200, { creative: await creativeState() });
    }
    if (method === 'PUT' && pathname === '/api/plan/presenter-photo') {
      await savePresenterPhoto(req);
      return json(res, 200, { creative: await creativeState() });
    }
    // A clip of the owner talking to the camera: every line is then filmed by moving its lips.
    if (method === 'PUT' && pathname === '/api/plan/presenter-clip') {
      await savePresenterClip(req);
      return json(res, 200, { creative: await creativeState() });
    }
    // A few words in another voice, to hear it before choosing: under a cent on fal, and kept if that voice is chosen.
    if (method === 'POST' && pathname === '/api/plan/voice-sample') {
      const key = await sampleVoice((await readBody(req)).voice);
      return json(res, 200, { key, creative: await creativeState() });
    }
    // The owner's voice made on this Mac, copied from a few seconds of their clip or of a recording of theirs. Free.
    if (method === 'POST' && pathname === '/api/plan/local-voice') {
      const body = await readBody(req);
      await useLocalVoice(body.from === 'footage' ? { from: 'footage', name: typeof body.name === 'string' ? body.name.slice(0, 120) : null } : { from: body.from });
      return json(res, 200, { creative: await creativeState() });
    }
    // A recording of the owner's voice sent from the page, for the same: kept apart from the footage of the ad.
    if (method === 'PUT' && pathname === '/api/plan/voice-sample-file') {
      await saveVoiceSample(req);
      return json(res, 200, { creative: await creativeState() });
    }
  }

  // Installs the owner's voice on this Mac (mlx-audio and its models, several GB): only ever on their click.
  if (pathname === '/api/local-voice') {
    if (method === 'GET') return json(res, 200, localVoiceStatus());
    if (method === 'POST') return json(res, 200, installLocalVoice());
  }

  if (method === 'POST' && (match = pathname.match(/^\/api\/folders\/(footage|videos)$/))) {
    openFolder(match[1] === 'footage' ? footageDir() : `${creativeDir()}/out`);
    return json(res, 200, { ok: true });
  }

  if (method === 'POST' && (match = pathname.match(/^\/api\/connections\/([a-z-]{1,20})\/oauth$/)) && Object.hasOwn(OAUTH, match[1])) {
    // In the web version signing in to Upload-Post is signing in to OpenAdStudio, which the server does for everybody.
    if (cloud() && match[1] === 'upload-post') return json(res, 200, { url: `${cloud().url}/auth/upload-post?again=1` });
    return json(res, 200, { url: await OAUTH[match[1]].beginSignIn({ port }) });
  }

  if (pathname === '/api/connections/upload-post') {
    if (method === 'PUT') {
      const key = cleanKey(await readBody(req));
      const check = await validateUploadPost(key);
      if (!check.ok) throw new UserError(check.error);
      const accounts = await uploadPostAdAccounts(key);
      await uploadPostOAuth.signOut(); // one way of connecting at a time
      setSecret('upload_post_api_key', key);
      updateSettings({ upload_post: { email: check.email, plan: check.plan, tiktok_ad_accounts: accounts.tiktok, ...(accounts.currency ? { tiktok_currency: accounts.currency } : {}), checked_at: new Date().toISOString() } });
      return json(res, 200, await connections());
    }
    if (method === 'DELETE') {
      await uploadPostOAuth.signOut();
      deleteSecret('upload_post_api_key');
      updateSettings({ upload_post: null });
      return json(res, 200, await connections());
    }
  }

  if (method === 'POST' && pathname === '/api/connections/fal/check' && (await describeFal())) {
    return json(res, 200, await connections());
  }

  if (pathname === '/api/connections/fal') {
    if (method === 'PUT') {
      const key = cleanKey(await readBody(req));
      const check = await validateFal(key);
      if (!check.ok) throw new UserError(check.error);
      await falOAuth.signOut(); // one way of connecting at a time
      setSecret('fal_api_key', key);
      await describeFal();
      return json(res, 200, await connections());
    }
    if (method === 'DELETE') {
      await falOAuth.signOut();
      deleteSecret('fal_api_key');
      updateSettings({ fal: null });
      return json(res, 200, await connections());
    }
  }

  if (method === 'PUT' && pathname === '/api/settings/engine') {
    const { engine, model } = await readBody(req);
    const found = (await detectEngines()).find((item) => item.id === engine);
    if (!found || !engineUsable(found)) throw new UserError(`${found?.name ?? 'That one'} is not installed and signed in on this computer.`);
    // Codex may be asked for one of its models by name; sent as null it goes back to Codex's own.
    if (model !== undefined && model !== null && !codexModel(model)) throw new UserError('That is not a model name.');
    updateSettings({ engine: found.id, ...(model !== undefined && found.id === 'codex' ? { codex_model: codexModel(model) } : {}) });
    return json(res, 200, await connections());
  }

  if (method === 'PUT' && pathname === '/api/workspace/inputs') {
    const body = await readBody(req);
    const was = readInputs()?.url;
    const { url: is } = saveInputs(body);
    if (cloud()) noteSite(was, is, { agent: Boolean(agent) });
    return json(res, 200, pageWorkspace());
  }

  if (method === 'POST' && pathname === '/api/workspace/competitors') {
    addCompetitor(await readBody(req));
    return json(res, 200, pageWorkspace());
  }

  if (method === 'PATCH' && (match = pathname.match(/^\/api\/workspace\/competitors\/([a-z0-9-]{1,60})$/))) {
    setCompetitorStatus(match[1], (await readBody(req)).status);
    return json(res, 200, pageWorkspace());
  }

  if (method === 'POST' && pathname === '/api/runs') {
    const body = await readBody(req);
    if (cloud()) {
      const { status, value } = await runOnline(body, agent, guest);
      return json(res, status, value);
    }
    // A draft being made gives way before the run prepares anything: the run may make its own, and it is free to make
    // again afterwards.
    const run = await startRun({ task: body.task, browser: body.browser === true, options: runOptions(body), onStart: () => stopPanel() });
    return json(res, 201, { run });
  }

  if (method === 'GET' && (match = pathname.match(/^\/api\/runs\/([a-z0-9-]{6,40})$/))) {
    const after = Math.max(0, Number.parseInt(url.searchParams.get('after') ?? '0', 10) || 0);
    const found = getRun(match[1], after);
    if (!found) return json(res, 404, { error: 'Run not found.' });
    // How it ended, in words, for an agent that waited for it. The page draws its own.
    const said = found.run.status === 'running' ? null : runEnd(found.run, { creative: await creativeState(), chat: chatState(), launch: readLaunch(), online: cloud() });
    return json(res, 200, { ...found, said });
  }

  if (method === 'POST' && (match = pathname.match(/^\/api\/runs\/([a-z0-9-]{6,40})\/cancel$/))) {
    const { by } = await readBody(req);
    return json(res, 200, { run: cancelRun(match[1], { by: agent || (!cloud() && by === 'agent') ? 'agent' : 'page' }) });
  }

  return json(res, 404, { error: 'Not found.' });
}

/** The servers that are leaving: they take nothing new. */
const leaving = new WeakSet();

/**
 * The dashboard's server, not listening yet. `socket`: the web version's, one person's process that only the gateway
 * reaches, over a socket in their own folder (cloud/person.mjs): there is no host to check, and what their agent was
 * doing when the process before this one ended is taken up. `door`: who gets the page of the local one (createDoor).
 */
export function createApp({ port, token, socket = false, door = null }) {
  if (socket && cloud()) {
    resumeJobs();
    settleRuns();
  }
  const server = http.createServer(async (req, res) => {
    try {
      if (leaving.has(server)) {
        res.setHeader('Retry-After', 5);
        return json(res, 503, { error: 'OpenAdStudio is starting again. Try again in a few seconds.' });
      }
      if (!socket && !hostAllowed(req.headers.host, port)) return send(res, 403, 'Forbidden', 'text/plain');
      const url = new URL(req.url, socket ? 'http://localhost' : `http://${req.headers.host}`);

      const helping = socket && url.pathname.startsWith('/helper/');
      if (helping || url.pathname.startsWith('/api/')) {
        if (socket ? !passedOn(req, token) : !apiAllowed(req, token, port)) return json(res, 403, { error: 'Forbidden.' });
        if (door && req.method === 'POST' && url.pathname === '/api/panel/open') return json(res, 200, { url: door.address() });
        const changing = req.method !== 'GET';
        if (changing) writing += 1;
        try {
          if (!helping) return await api(req, res, url, port);
          const { status, value, text, type, bytes, stream } = await helperRoute(req, url.pathname, () => readBody(req, MAX_SENT), { open: openBrought });
          if (stream) {
            res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, 'Content-Length': bytes, 'Cache-Control': 'no-store' });
            return await pipeline(stream, res).catch(() => {});
          }
          // For whoever sent it with one plain line and reads the answer in a terminal.
          if (text) return send(res, status, text, 'text/plain; charset=utf-8');
          // Said as it is: whoever is given a text checks it against its hash.
          return send(res, status, JSON.stringify(value));
        } finally {
          if (changing) writing -= 1;
        }
      }

      const oauth = req.method === 'GET' ? Object.values(OAUTH).find((item) => item.callbackPath === url.pathname) : null;
      if (oauth) return await oauthCallback(res, url, oauth);

      // A still of an ad, by the ad's id: the address it is fetched from is worked out here, never taken from the request.
      const still = req.method === 'GET' ? url.pathname.match(/^\/posters\/([a-z0-9-]{1,48})$/) : null;
      if (still) {
        if (!sameSiteFetch(req)) return send(res, 403, 'Forbidden', 'text/plain');
        const ad = readAds().find((item) => item.id === still[1]);
        const found = ad ? await poster(ad) : null;
        if (!found) return send(res, 404, 'Not found', 'text/plain');
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': found.type, 'Cache-Control': 'private, max-age=3600' });
        return res.end(found.bytes);
      }

      // The brand's logo as read from the site, kept with the footage (brand.mjs).
      if (req.method === 'GET' && url.pathname === '/brand/logo') {
        if (!sameSiteFetch(req)) return send(res, 403, 'Forbidden', 'text/plain');
        const logo = brandState()?.logo;
        if (!logo) return send(res, 404, 'Not found', 'text/plain');
        return await sendKept(req, res, join(footageDir(), logo), logo.endsWith('.png') ? 'image/png' : logo.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
      }

      // A generated piece of the plan on file: the presenter's photograph, the music, a voice take.
      const piece = req.method === 'GET' && !cloud() ? url.pathname.match(/^\/creative\/piece\/(still|music|clip|clip-still|voice-sample|voice-[a-f0-9]{20})$/) : null;
      if (piece) {
        if (!sameSiteFetch(req)) return send(res, 403, 'Forbidden', 'text/plain');
        const found = pieceFile(piece[1]);
        if (!found) return send(res, 404, 'Not found', 'text/plain');
        return await sendKept(req, res, found.file, found.type);
      }

      // The photograph of a presenter made before, by the name it is kept under.
      const face = req.method === 'GET' && !cloud() ? url.pathname.match(/^\/creative\/face\/([a-f0-9]{20})$/) : null;
      if (face) {
        if (!sameSiteFetch(req)) return send(res, 403, 'Forbidden', 'text/plain');
        const found = faceFile(face[1]);
        if (!found) return send(res, 404, 'Not found', 'text/plain');
        return await sendKept(req, res, found.file, found.type);
      }

      // A free draft of a version, by name: never a video that can be launched.
      const rough = req.method === 'GET' ? url.pathname.match(/^\/creative\/draft\/([a-z0-9-]{1,40})\.(mp4|jpg)$/) : null;
      if (rough) {
        if (!sameSiteFetch(req)) return send(res, 403, 'Forbidden', 'text/plain');
        const file = draftFile(rough[1], rough[2]);
        if (!file) return send(res, 404, 'Not found', 'text/plain');
        return await sendKept(req, res, file, rough[2] === 'mp4' ? 'video/mp4' : 'image/jpeg');
      }

      // The video a launched version runs with, kept with the launch, or its still.
      const outside = req.method === 'GET' ? url.pathname.match(/^\/launch\/video\/([a-z0-9_-]{1,44})\.(mp4|jpg)$/) : null;
      if (outside) {
        if (!sameSiteFetch(req)) return send(res, 403, 'Forbidden', 'text/plain');
        const file = filmThere(outside[1], outside[2]) ?? ownVideoFile(outside[1], outside[2]);
        if (!file) return send(res, 404, 'Not found', 'text/plain');
        return await sendKept(req, res, file, outside[2] === 'mp4' ? 'video/mp4' : 'image/jpeg');
      }

      // A finished video or its still, by the name of its opening.
      const media = req.method === 'GET' ? url.pathname.match(/^\/creative\/([a-z0-9-]{1,40})\.(mp4|jpg)$/) : null;
      if (media) {
        if (!sameSiteFetch(req)) return send(res, 403, 'Forbidden', 'text/plain');
        const file = media[2] === 'mp4' ? videoFile(media[1]) : stillFile(media[1]);
        if (!file) return send(res, 404, 'Not found', 'text/plain');
        return await sendKept(req, res, file, media[2] === 'mp4' ? 'video/mp4' : 'image/jpeg', { downloadAs: url.searchParams.has('download') ? `ad-${media[1]}.mp4` : null });
      }

      const entry = req.method === 'GET' ? staticFile(url.pathname) : null;
      if (!entry || !existsSync(join(ROOT, 'web', entry[0]))) return send(res, 404, 'Not found', 'text/plain');
      // A player asks for a video piece by piece, and Safari plays none that is given whole.
      if (entry[1] === STATIC_TYPES.mp4) return sendFile(req, res, join(ROOT, 'web', entry[0]), entry[1]);
      if (door && entry[0] === 'index.html') {
        if (!door.lets(req, url)) return send(res, 403, 'Run openadstudio again, or ask your agent to open the dashboard, and it opens here.', 'text/plain; charset=utf-8');
        res.setHeader('Set-Cookie', door.cookie);
        if (url.searchParams.has('key')) return res.writeHead(200, GOES_ON.headers).end(GOES_ON.body);
      }
      let body = readFileSync(join(ROOT, 'web', entry[0]));
      // The page gets the API token in a <meta>; other origins cannot read our HTML, and who may was just asked.
      if (entry[0] === 'index.html') body = body.toString('utf8').replace('__OPENADS_TOKEN__', token);
      return send(res, 200, body, entry[1]);
    } catch (error) {
      if (error instanceof UserError) return json(res, error.http ?? 400, { error: error.message });
      console.error(error);
      if (cloud()) return json(res, 500, { error: 'Something went wrong inside OpenAdStudio. Try again in a minute.' });
      return json(res, 500, { error: `Something went wrong inside OpenAdStudio. Its terminal has the details, or ${join(home(), 'panel.log')} when an agent started it.` });
    }
  });
  return server;
}

/** How long what is on its way out is waited for when a person's process leaves; whoever started it ends it after 20 seconds. */
const LEAVE_MS = 15_000;

/**
 * Lets a person's process go (cloud/person.mjs): nothing new is taken, nothing is stopped at fal and no job is given up.
 * What is being answered, a film that is being asked for and a step of a launch are let finish, for as long as there is.
 * Resolved when the process may exit.
 */
export async function leave(server) {
  leaving.add(server);
  announceLeaving();
  restJobs();
  const closed = new Promise((resolve) => server.close(resolve));
  server.closeIdleConnections();
  const until = Date.now() + LEAVE_MS;
  while (Date.now() < until && (writing > 0 || readingNumbers || onItsWay())) await new Promise((resolve) => setTimeout(resolve, 100));
  // Whoever is still listening to an answer has a moment to hear the end of it.
  await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, Math.max(500, until - Date.now())).unref())]);
}

/** Starts the dashboard on loopback. If the port is taken, tries the next few. `address()`: one that opens its page in a browser. */
export async function startServer({ port = Number(process.env.OPENADSTUDIO_PORT) || 4520 } = {}) {
  const token = createToken();
  // Per-run files that carry a key are deleted when the run ends; this covers a previous crash.
  rmSync(join(home(), 'tmp'), { recursive: true, force: true });
  for (let candidate = port; candidate < port + 10; candidate += 1) {
    const door = createDoor(candidate);
    const server = createApp({ port: candidate, token, door });
    const listening = await new Promise((resolve, reject) => {
      server.once('error', (error) => (error.code === 'EADDRINUSE' ? resolve(false) : reject(error)));
      server.listen(candidate, '127.0.0.1', () => resolve(true));
    });
    if (listening) {
      const close = () => {
        stopActiveRun();
        server.close();
      };
      return { server, port: candidate, token, url: `http://127.0.0.1:${candidate}`, address: door.address, close };
    }
  }
  throw new Error(`No free port between ${port} and ${port + 9}. Set OPENADSTUDIO_PORT to choose another.`);
}
