import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';

import { addDays, dayIn, dayNumber, midnight } from './clock.mjs';
import { cloud, currentWorkspace, ensureDir, readJson, readSettings, updateSettings, writeJson } from './config.mjs';
import { KINDS, countedBy, kindOf, pixelOf, wordsOf } from './conversions.mjs';
import { checkConversion, checkedNow, isHeard, kindNow, readConversion } from './counting.mjs';
import { limitsIn, mostIn } from './currency.mjs';
import { copyKept, dropKept, kept, linkTo, openToAll } from './files.mjs';
import { ffmpeg } from './media.mjs';
import { ACTED, isActed, leftOut } from './script.mjs';
import { siteOf } from './site.mjs';
import { creativeState, madeVideos, stillFile, videoFile } from './studio.mjs';
import { AI_LABEL, PIXEL_ID, TARGET_ID, UploadPostError, identityFields, refused, tiktokCallToAction, undone, unsure, withUploadPost } from './uploadpost.mjs';
import { NO_LOGIN, UserError, hasLogin, hostOf, readInputs, readWorkspace, safeHttpUrl, withoutLogin, workspaceDir } from './workspace.mjs';

/**
 * Step 5: the videos of one test become ads on TikTok.
 *
 * Two ways, the owner's choice (`settings.mode`):
 * - `ad` (the default): each version goes to the ad account's library with a
 *   cover and runs as an ad-only post of the user's TikTok account. Nothing
 *   appears on the profile.
 * - `post`: each version is published as a public post on the user's own
 *   TikTok account (labelled as AI-generated) and the ad is built on that post.
 * Either way the ads sit in one ad group so they share a budget and an audience
 * and differ only in their opening. Everything is created paused. Nothing is
 * spent until `start`, which the user asks for with the amount in front of them.
 *
 * What exists is written to `launch/launch.json` after every step, so a run
 * that stops halfway is picked up where it was: no post is published twice, no
 * video is uploaded twice and no campaign is made twice.
 *
 * Once they run, each ad is its own: `turnOff`, `turnOn` (with more days or
 * without) and `addAd` act on one and leave the rest alone. Whatever adds money
 * is offered first with its amount (`offerOn`, `offerAdd`, `offerAll`) and
 * refused unless that amount is the one approved. What may be spending never
 * reads as off: an ad is written as on before TikTok is asked to turn it on, and
 * as off once TikTok has said so.
 *
 * What runs is kept: the video of each version and its still are copied to
 * `launch/videos/` as they are uploaded, and its name and first line are
 * written on its ad, so a later plan never changes what a running ad shows.
 * That copy is also what lets an ad that ran go into a new campaign, one that
 * looks for something else say, long after its scene left the plan (`ranBefore`).
 */

/** How long a test runs. Its budget a day goes by the currency of the ad account (currency.mjs limitsIn). */
export const LAUNCH = { minDays: 2, maxDays: 30, days: 7, goal: 'traffic' };
/** The languages of the TikTok app an ad group can be kept to: the ones a plan is written in, as TikTok names them. */
export const AD_LANGUAGES = ['en', 'es', 'de', 'fr', 'pt', 'it', 'ko', 'ja'];
/**
 * What TikTok is asked to look for. `clicks` is a plain campaign paid by the click, as every launch was before the
 * choice. `signups` is an Upgraded Smart+ campaign for website conversions: TikTok looks for people its pixel sees do
 * what the business counts (conversions.mjs: a signup, and since 23 Dec 2026 a sale, a lead…; the word on file stays
 * the one it was), finds them itself (automatic targeting) and is paid by the view (`OCPM`). From 1 Jan 2027 Smart+ is
 * the only way TikTok takes a campaign that looks for any of them.
 */
export const GOALS = ['clicks', 'signups'];
const SMART = { objective: 'WEB_CONVERSIONS', age: 'OVER_EIGHTEEN', maxExcluded: 20 };

const launchDir = (ws) => join(workspaceDir(ws), 'launch');
const launchFile = (ws) => join(launchDir(ws), 'launch.json');
const DAY_MS = 86_400_000;
export { addDays, dayIn, dayNumber, midnight };
/** The day it is in the ad account of a launch: what its numbers are asked by. */
export const accountDay = (launch, at = Date.now()) => dayIn(launch?.account?.timezone, at);
const short = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** The ways a version can reach TikTok: an ad-only post, or a public post with the ad on it. */
export const MODES = ['ad', 'post'];
/** The most TikTok takes as the text of an ad that is not built on a public post. */
export const AD_TEXT_MAX = 100;
/** What is said of an ad that ran and is asked for as a public post (`ranBefore`). */
const RAN_AS_POST = 'An ad that ran before can run again only as an ad, not as a post.';
/** TikTok's limit for the name of a pixel. */
export const PIXEL_NAME_MAX = 40;

/**
 * The text of an ad-only post, from the plan's caption: without hashtags, and cut at a sentence or a word so it
 * fits in TikTok's 100 characters. Pure.
 */
export function adText(caption, max = AD_TEXT_MAX) {
  const clean = String(caption ?? '').replace(/(^|\s)#[\p{L}\p{N}_]+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const head = clean.slice(0, max + 1);
  const sentence = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '));
  if (sentence >= max * 0.4) return head.slice(0, sentence + 1).trim();
  const word = head.lastIndexOf(' ');
  return (word > 0 ? head.slice(0, word) : head.slice(0, max)).replace(/[\s,;:–-]+$/, '').trim();
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error('Stopped.'));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error('Stopped.'));
    }, { once: true });
  });
}

export function readLaunch(ws = currentWorkspace()) {
  const launch = readJson(launchFile(ws));
  // Its id names the file it is put away in: one that is no id of ours is of no launch.
  if (!launch || typeof launch !== 'object' || launch.version !== 1 || !/^[\w-]{1,40}$/.test(launch.id)) return null;
  // A launch from before the choice was made the only way there was: public posts.
  if (launch.settings && !MODES.includes(launch.settings.mode)) launch.settings.mode = 'post';
  launch.creatives ??= {};
  return launch;
}

function saveLaunch(launch, ws) {
  ensureDir(launchDir(ws));
  writeJson(launchFile(ws), { ...launch, updated_at: new Date().toISOString() });
}

/**
 * Changes the launch on file: reads it again, applies `fn` and writes it, with nothing waited for in between, so two
 * things that happen at once cannot undo each other. Whatever has to ask the network does it first and then writes
 * through here only what it learnt. `fn` answers false to leave the file as it is. Returns the launch as it is now.
 */
export function changeLaunch(ws, fn) {
  const launch = readLaunch(ws);
  if (launch && fn(launch) !== false) saveLaunch(launch, ws);
  return launch;
}

/** What tells visits apart in any analytics. Nothing else of an address is left out where it is read: it may decide what opens. */
const TAGS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];

/** The page an ad sends people to, without what `taggedUrl` adds to tell its visits apart. */
export function pageOf(url) {
  if (!URL.canParse(url ?? '')) return null;
  const page = new URL(url);
  for (const key of TAGS) page.searchParams.delete(key);
  return page.href;
}

/** The page the ad sends people to, tagged so the user's own analytics can tell the versions apart. */
export function taggedUrl(landing, { pattern, hook, source = 'tiktok' }) {
  const url = new URL(landing);
  const set = (name, value) => {
    if (!url.searchParams.has(name)) url.searchParams.set(name, value);
  };
  set('utm_source', source);
  set('utm_medium', 'paid');
  set('utm_campaign', `openadstudio-${pattern || 'test'}`.slice(0, 80));
  url.searchParams.set('utm_content', hook);
  return url.href;
}

/**
 * What the user chose, coerced, with what stops it from being used.
 * `videos` are the finished versions of the current plan and the ads that ran that it names (`launchable`), `counts` what
 * the business counts.
 */
export function normalizeSettings(raw, { videos = [], plan = null, currency = null, counts = KINDS.signup } = {}) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const problems = [];
  const have = videos.map((video) => video.hook);
  const asked = Array.isArray(input.hooks) ? input.hooks.filter((hook) => have.includes(hook)) : have;
  const hooks = [...new Set(asked)];
  if (!hooks.length) problems.push('Choose at least one version to advertise.');

  const mode = MODES.includes(input.mode) ? input.mode : 'ad';
  // Its video would come out on the profile a second time.
  if (mode === 'post' && videos.some((video) => video.ran && hooks.includes(video.hook))) problems.push(RAN_AS_POST);
  const profile = typeof input.profile === 'string' && /^[\w.@ -]{1,120}$/.test(input.profile.trim()) ? input.profile.trim() : null;
  // The TikTok account an ad account advertises as, named by its own id: an ad-only ad needs no profile then (the ad
  // account may be linked to an account that is no profile of Upload-Post's, as the owner's is).
  const identity = typeof input.identity_id === 'string' && /^[\w-]{4,80}$/.test(input.identity_id) ? input.identity_id : null;
  if (!profile && !(mode === 'ad' && identity)) problems.push(mode === 'post' ? 'Choose the TikTok account to post from.' : 'Choose the TikTok account the ads run as.');

  // Only an ad-only post has a text of its own: a public post's ad shows the post's caption.
  let text = null;
  if (mode === 'ad') {
    const typed = typeof input.ad_text === 'string' ? input.ad_text.replace(/\s+/g, ' ').trim() : '';
    text = typed || adText(plan?.caption);
    if (!text) problems.push('Write the text of the ad.');
    else if ([...text].length > AD_TEXT_MAX) problems.push(`The text of the ad is at most ${AD_TEXT_MAX} characters.`);
  }

  const countries = [...new Set((Array.isArray(input.countries) ? input.countries : String(input.countries ?? '').split(/[\s,;]+/)).map((code) => String(code).trim().toUpperCase()).filter((code) => /^[A-Z]{2}$/.test(code)))].slice(0, 25);
  if (!countries.length) problems.push('Name at least one country, as a two-letter code (US, GB, ES).');

  const daily = Math.round(Number(input.daily_budget) * 100) / 100;
  const { minDaily, maxDaily } = limitsIn(currency);
  if (!Number.isFinite(daily) || daily < minDaily) problems.push(minDaily < 1 ? 'Say how much the ads may spend a day.' : `The daily budget has to be at least ${minDaily}: TikTok refuses less for an ad group.`);
  else if (maxDaily && daily > maxDaily) problems.push(`A test does not need more than ${maxDaily.toLocaleString('en-US')}${currency ? ` ${currency}` : ''} a day. Lower the budget.`);

  const days = Math.round(Number(input.days ?? LAUNCH.days));
  if (!Number.isInteger(days) || days < LAUNCH.minDays || days > LAUNCH.maxDays) problems.push(`A test runs between ${LAUNCH.minDays} and ${LAUNCH.maxDays} days.`);

  const landing = safeHttpUrl(input.landing_url) ?? plan?.landing_url ?? null;
  if (hasLogin(input.landing_url)) problems.push(NO_LOGIN);
  else if (!landing) problems.push('The ad needs a page to send people to.');

  // The pixel that tells TikTok who signed up or bought, when the owner has one: each ad is tied to it, so they are
  // counted per version. A launch without one is a launch as before.
  const pixel = typeof input.pixel_id === 'string' && PIXEL_ID.test(input.pixel_id) ? input.pixel_id : null;

  // What TikTok looks for. Whatever the business counts goes through that pixel, and through an ad that is not a post:
  // TikTok's Smart+ takes a post only with a call to action Upload-Post cannot ask it for.
  const goal = ['signups', 'results'].includes(input.goal) ? 'signups' : 'clicks';
  if (goal === 'signups' && !pixel) problems.push(`Choose the pixel that counts your ${counts.many}: TikTok looks for them through it.`);
  if (goal === 'signups' && mode === 'post') problems.push(`TikTok looks for ${counts.many} only with ads that are not posts.`);

  // Who sees the ads, when the owner narrowed it: audiences of the ad account, TikTok's interests, the language people
  // use TikTok in. Each is written only when chosen: without any, the ads go to every adult of the countries, as before.
  const numbers = (value, max) => [...new Set((Array.isArray(value) ? value : []).filter((item) => typeof item === 'string' && TARGET_ID.test(item)))].slice(0, max);
  const audiences = numbers(input.audience_ids, 10);
  const interests = numbers(input.interest_ids, 20);
  const languages = [...new Set((Array.isArray(input.languages) ? input.languages : []).filter((code) => AD_LANGUAGES.includes(code)))];
  // Audiences of the ad account the ads are never shown to, such as who already signed up or pays.
  const excluded = numbers(input.excluded_ids, SMART.maxExcluded).filter((id) => !audiences.includes(id));

  return {
    settings: {
      mode,
      profile,
      advertiser_id: typeof input.advertiser_id === 'string' && /^\d{5,30}$/.test(input.advertiser_id) ? input.advertiser_id : null,
      identity_id: identity,
      countries,
      daily_budget: Number.isFinite(daily) ? daily : null,
      days: Number.isInteger(days) ? days : LAUNCH.days,
      landing_url: landing,
      hooks,
      ...(mode === 'ad' ? { ad_text: text } : {}),
      ...(pixel ? { pixel_id: pixel } : {}),
      ...(audiences.length ? { audience_ids: audiences } : {}),
      ...(interests.length ? { interest_ids: interests } : {}),
      ...(languages.length ? { languages } : {}),
      ...(goal === 'signups' && excluded.length ? { excluded_ids: excluded } : {}),
      ...(goal === 'signups' ? { goal } : {}),
    },
    problems,
  };
}

/** The most this test can spend, in the currency of the ad account. */
export const ceiling = (settings) => Math.round(settings.daily_budget * settings.days * 100) / 100;

/** The finished videos without the ones of filmed scenes the owner left out: the ones a new launch may take. */
const inTest = (plan, videos) => {
  const out = leftOut(plan);
  return videos.filter((video) => !out.has(video.hook));
};
/**
 * The finished videos a launch may take now. One whose campaign exists on TikTok already goes on with the versions it was
 * made with, a scene left out since included; only a new one leaves it out.
 */
const offered = (plan, videos, launch) => (launch?.campaign?.id && launch.status !== 'live' && !launchStale(launch, videos) ? videos : inTest(plan, videos));

/**
 * What is not any more as it was when the owner said yes to put these videos on TikTok, in words, or null: a video made
 * again (`seen`: the hash of each), the cover of its ad (`covers`: the same; a public post has none) or the text of the
 * posts (`caption`). What is on TikTok already is not touched.
 */
export function otherSince({ plan, videos, settings, seen = {}, covers = {}, caption = null, launch = null, ws = currentWorkspace() }) {
  const posting = settings.mode === 'post';
  const out = (hook) => (posting ? launch?.posts?.[hook]?.item_id : launch?.ads?.[hook]?.id);
  const left = settings.hooks.filter((hook) => !out(hook));
  if (posting && left.length && caption !== null && caption !== String(plan?.caption ?? '')) return 'The text of the post changed since you were asked. Look at it first.';
  const video = (hook) => videos.find((item) => item.hook === hook);
  const label = (hook) => namedIn(video(hook), settings.hooks.indexOf(hook), settings.hooks.length);
  return left.map((hook) => madeAgain(hook, fileOf(video(hook) ?? { hook }, ws), seen, label(hook)) ?? (posting ? null : otherCover(hook, coverIn(video(hook) ?? { hook }, ws), covers, label(hook)))).find(Boolean) ?? null;
}

/** Every launch there was, the one on file first and then the newest. */
export function launches(ws = currentWorkspace()) {
  const dir = join(launchDir(ws), 'history');
  const past = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => readJson(join(dir, name))) : [];
  return [readLaunch(ws), ...past.filter((one) => one?.version === 1).sort((one, other) => String(other.created_at).localeCompare(String(one.created_at)))].filter(Boolean);
}

/**
 * The ads that ran and can go into a new campaign as they ran, although the plan has their video no more: a campaign on
 * TikTok goes on looking for what it was made to look for, so the best ad of one that looked for signups has to be made
 * again to look for sales. `videos` are the finished ones of the plan, which are offered as they are.
 *
 * Each has the shape of one of those, with `ran`, and what it had: its words (`text`), its page, who it was never shown
 * to (`left_out`), and what the ad account `account` has of it (`library`), so that nothing is uploaded again: of one
 * that came from a computer, whose file only says so, the video that is kept here goes up. Not one that TikTok turned down or has no more, nor one whose kept copy is of a later video of the same name, nor an old one
 * that kept neither its name nor its first line: nobody could tell which it is.
 */
export function ranBefore(ws = currentWorkspace(), videos = []) {
  const now = new Set(videos.map((video) => video.hook));
  const copies = new Map();
  const ran = new Map();
  for (const launch of launches(ws)) {
    for (const hook of new Set([...Object.keys(launch.ads ?? {}), ...Object.keys(launch.videos ?? {})])) {
      const ad = launch.ads?.[hook];
      const id = videoOf(launch, hook);
      if (!id) continue;
      // The last launch with that name wrote the copy: an ad before it had another video, unless it is the same one.
      if (!copies.has(hook)) copies.set(hook, id);
      if (now.has(hook) || ran.has(hook) || copies.get(hook) !== id || !launch.live_since || !ad?.id || !(ad.label ?? ad.say) || ['rejected', 'deleted'].includes(ad.state)) continue;
      const file = ownVideoFile(hook, 'mp4', ws);
      if (!file) continue;
      const { video_id, image_id } = launch.creatives?.[hook] ?? {};
      ran.set(hook, {
        hook,
        ran: true,
        // A filmed scene says so on its ad; of one made elsewhere, TikTok says whether it is marked as made with AI.
        ...(ad.take || 'ai_label' in ad ? { kind: ACTED } : {}),
        show: ad.label ?? `Version ${launch.settings.hooks.indexOf(hook) + 1}`,
        say: ad.say ?? null,
        ...(ad.take ? { take: ad.take } : {}),
        text: ad.text ?? launch.settings.ad_text ?? null,
        page: pageOf(ad.url),
        left_out: launch.settings.excluded_ids ?? [],
        version_hash: id,
        ...(hashOf(file) ? { sha256: hashOf(file), cover: hashOf(ownVideoFile(hook, 'jpg', ws)) } : {}),
        pattern_id: launch.pattern_id ?? null,
        account: launch.account?.id ?? null,
        library: video_id && image_id && !launch.brought ? { video_id, image_id } : null,
      });
    }
  }
  return [...ran.values()];
}

/** The videos a launch may take: the finished ones of the plan and, only when it names them, ads that ran. */
export const launchable = ({ videos, ran = [] }, hooks) => [...videos, ...ran.filter((video) => Array.isArray(hooks) && hooks.includes(video.hook))];

/** The file TikTok is given of a version: the finished video of the plan, or of an ad that ran the copy kept of it. */
export function fileToGive(hook, ws = currentWorkspace()) {
  const videos = madeVideos(ws).filter((video) => video.current);
  return fileOf(launchable({ videos, ran: ranBefore(ws, videos) }, [hook]).find((video) => video.hook === hook) ?? { hook }, ws);
}

/** What the Launch page shows without asking the network: the versions that can be advertised and what was already done. */
export async function launchState(ws = currentWorkspace(), creative = null) {
  creative ??= await creativeState(ws);
  const made = creative.videos.filter((video) => video.current);
  const launch = readLaunch(ws);
  const videos = offered(creative.plan, made, launch);
  // `kept`: the video each ad runs with is on disk, whatever was planned or made since.
  const waiting = launchWaiting(launch, inTest(creative.plan, made));
  const shown = launch && { ...launch, ads: Object.fromEntries(Object.entries(launch.ads ?? {}).map(([hook, ad]) => [hook, ownVideoFile(hook, 'mp4', ws) ? { ...ad, kept: true } : ad])) };
  return {
    videos: videos.map((video) => ({ hook: video.hook, say: video.say, show: video.show, seconds: video.seconds, ...(isActed(video) ? { kind: video.kind } : {}), ...(video.cover ? { cover: video.cover } : {}) })),
    // And the ads that ran and can run again: never among those, so nothing takes one that nobody named.
    ran: ranBefore(ws, made).map(({ hook, ran, kind, show, say, text, page, left_out, sha256, cover }) => ({ hook, ran, ...(kind ? { kind } : {}), show, say, text, page, left_out, ...(sha256 ? { sha256, cover } : {}) })),
    plan: creative.plan ? { pattern_id: creative.plan.test.pattern_id, statement: creative.plan.test.statement, caption: creative.plan.caption, ad_text: adText(creative.plan.caption), landing_url: creative.plan.landing_url, call_to_action: creative.plan.call_to_action, language: creative.plan.language ?? null } : null,
    launch: shown,
    // What these ads look for and are judged by, whatever the business counts now.
    ...(launch ? { counts: wordsOf(countedBy(launch)) } : {}),
    // A launch made from other videos than the ones on the page is history, not the state of this test. Ads that are
    // running are never history: they spend, so every page goes on showing them and the way to pause them.
    stale: launch?.status !== 'live' && launchStale(launch, made),
    waiting,
    // How each ad stands and what it takes to change it, with the amounts worked out: neither the page nor an agent does sums.
    ads: Object.fromEntries(Object.entries(launch?.ads ?? {}).filter(([, ad]) => ad?.id).map(([hook]) => [hook, adNow(launch, hook)])),
    all: attempt(() => offerAll(launch)),
    add: Object.fromEntries(waiting.map((hook) => [hook, attempt(() => ({ ...offerAdd({ launch, hook }), ...saysNow(creative.plan, launch.settings) }))]).filter(([, offer]) => offer)),
    // Until there is a launch nobody knows here in what currency they pay: each ad account says its own (launchOptions).
    limits: { ...LAUNCH, ...limitsIn(launch?.account?.currency), languages: AD_LANGUAGES, goals: GOALS },
  };
}

const ofIts = (map, hook) => (Object.hasOwn(map ?? {}, hook) ? map[hook] : null);
/** What an ad put in now says, and the page it sends people to: its own when it was given some (`ownWords`), the plan's of its video, or else the launch's. */
export const saysNow = (plan, settings, own = null) => ({ text: adText(plan?.caption) || settings.ad_text, page: plan?.landing_url ?? settings.landing_url, ...own });

/**
 * What one ad says, or the page it opens, when it is not what the plan says: another promise needs its own words, and a
 * page that goes on with them. Whoever runs the ads may write them with nobody looking, so an ad only opens a page of the
 * business's own site, whatever was read on the way.
 */
export function ownWords({ text = null, page = null } = {}, ws = currentWorkspace()) {
  const own = {};
  const said = adText(text, Infinity);
  if (said.length > AD_TEXT_MAX) throw new UserError(`The text of an ad on TikTok is ${AD_TEXT_MAX} characters at most, and this one is ${said.length}.`);
  if (said) own.text = said;
  if (page !== null && page !== undefined) {
    if (hasLogin(page)) throw new UserError(NO_LOGIN);
    const address = safeHttpUrl(page);
    if (!address?.startsWith('https://')) throw new UserError('The page of an ad is an address that begins with https://.');
    const launch = readLaunch(ws);
    const plan = readJson(join(workspaceDir(ws), 'creative', 'plan.json'));
    const sites = [...new Set([readInputs(ws)?.url, plan?.landing_url, launch?.settings.landing_url].filter(Boolean).map(siteOf).filter(Boolean))];
    const site = siteOf(address);
    if (!sites.some((one) => site === one || site.endsWith(`.${one}`))) throw new UserError(`An ad only opens a page of their own site: ${sites.join(' or ') || 'none is on file'}.`);
    own.page = address;
  }
  return own;
}

/**
 * What the ad of `video` that a try left made says, and the page it opens, when it is the one that would be turned on: made
 * with this same video, with days still to run and, when words or a page are asked for now (`own`), with those. Else null.
 */
function leftMade(launch, video, own = null) {
  const [was, ad] = [goingOn(launch, video.hook), ofIts(launch.ads, video.hook)];
  if (!was || !ad || isRefused(ad) || was.video !== videoId(video) || Date.parse(was.ends_at ?? '') <= Date.now()) return null;
  const says = { text: ad.text ?? launch.settings.ad_text, page: pageOf(ad.url) ?? launch.settings.landing_url };
  return (own?.text && own.text !== says.text) || (own?.page && pageOf(own.page) !== pageOf(says.page)) ? null : says;
}
/**
 * What the ad of `video` says, and the page it opens, when it is put beside the others of a launch: of one that a try
 * left made, what it was made with, because that one is turned on; of any other its own words or the plan's, because it is made now.
 */
export const saysBeside = (launch, video, plan, own = null) => leftMade(launch, video, own) ?? saysNow(plan, launch.settings, own);
/** The yes to one more ad is to the words and the page it was read with. Without them (null) nobody said any. */
function sameWords({ text = null, page = null }, says, name) {
  if ((text !== null && text !== says.text) || (page !== null && pageOf(page) !== pageOf(says.page))) throw new UserError(`What ${name} says, or the page it opens, changed since you were asked. Look at it first.`);
}

/**
 * The versions of a launch whose post may be public already without anybody having said so: sent, or taken by Upload-Post,
 * which goes on publishing it by itself whatever became of the launch (stopped, cut off by a restart, left without its
 * sign-in).
 */
export const maybePublic = (launch) => Object.entries(launch?.posts ?? {}).filter(([, post]) => ['sent', 'working'].includes(post?.state)).map(([hook]) => hook);

/** When Upload-Post was last asked about the posts nobody waits for any more, by business, and how often it may be. */
const askedOfPosts = new Map();
const ASK_AGAIN_MS = 30_000;
/**
 * Asks how the posts ended that a launch left halfway, and writes it down: then the page says whether a video is public,
 * not that it may be. Whoever asks how things stand calls it and does not wait for it. It publishes nothing, a launch at
 * work asks by itself, and what cannot be asked now is asked the next time.
 */
export function settlePosts({ ws = currentWorkspace(), fetchImpl } = {}) {
  const launch = preparing.has(ws) ? null : readLaunch(ws);
  const asked = maybePublic(launch).map((hook) => [hook, launch.posts[hook].request_id]).filter(([, id]) => id);
  if (!asked.length || Date.now() - (askedOfPosts.get(ws) ?? 0) < ASK_AGAIN_MS) return null;
  askedOfPosts.set(ws, Date.now());
  return withUploadPost(async (up) => {
    for (const [hook, id] of asked) {
      const said = await up.status(id);
      changeLaunch(ws, (now) => {
        const post = now.posts?.[hook];
        if (said.state === 'working' || preparing.has(ws) || post?.request_id !== id || post.state !== 'working') return false;
        Object.assign(post, said, said.state === 'published' ? { published_at: new Date().toISOString() } : {});
      });
    }
  }, { fetchImpl }).catch((error) => {
    if (!(error instanceof UserError || error instanceof UploadPostError)) console.error(error);
  });
}

/** Whether two settings are the same, whatever the order of a list. */
const alike = (one, other) => {
  const [mine, theirs] = [one, other].map((value) => JSON.stringify([value ?? []].flat().map(String).sort()));
  return mine === theirs;
};
/**
 * Whether what a launch has made on TikTok was made with other settings than the ones asked for now. Nothing there is
 * changed from here, so with others it is another launch: taken for the same one, the page would tell of a budget, a
 * country or a text that TikTok does not have. A campaign has its ad account and who the ads run as; an ad group its
 * people, its days and its budget; an ad its words and its page. What TikTok has not made yet can still be chosen
 * again (it may have refused it), unless it may have made it without anybody hearing (`unheard`).
 */
function madeOtherwise(launch, asked, unheard) {
  // One put in beside the others has a budget, days and words of its own, and an ad group may have been given more days.
  const own = asked.hooks.filter((hook) => inOwn(launch.ads[hook])).map((hook) => ({ ...launch.ads[hook], page: asked.landing_url && taggedUrl(asked.landing_url, { pattern: launch.pattern_id, hook }) }));
  const others = {
    daily_budget: [launch.adgroup?.daily_budget, ...own.map((ad) => ad.daily_budget)],
    days: [launch.adgroup?.days, ...own.map((ad) => ad.days)],
    ad_text: own.map((ad) => ad.text),
    landing_url: own.some((ad) => ad.page === ad.url) ? [asked.landing_url] : [],
  };
  const other = (...keys) => keys.some((key) => ![launch.settings[key], ...(others[key] ?? [])].some((made) => alike(asked[key], made)));
  const smart = isSmart(launch);
  if (asked.advertiser_id && launch.account && asked.advertiser_id !== launch.account.id && (launch.campaign?.id || unheard)) return true;
  if (!launch.campaign?.id) return false;
  if (other('profile') || (asked.identity_id && asked.identity_id !== (launch.identity?.id ?? launch.settings.identity_id))) return true;
  if ((launch.adgroup?.id || unheard) && other('countries', 'daily_budget', 'days', 'audience_ids', 'interest_ids', 'languages', 'excluded_ids', ...(smart ? ['pixel_id'] : []))) return true;
  if (!launch.adgroup?.id || !(unheard || Object.values(launch.ads).some((ad) => ad?.id))) return false;
  return other('landing_url', 'ad_text', ...(smart ? [] : ['pixel_id']));
}

/** What names one finished video: the fingerprint of its version, or of its whole plan for a video made before versions had their own. */
const videoId = (video) => video.version_hash ?? video.plan_hash;
/** The same of the video of an ad: what its launch wrote down or, for one that was made elsewhere, the ad itself. */
const videoOf = (launch, hook) => launch.videos?.[hook] ?? (launch.ads?.[hook]?.id ? `ad-${launch.ads[hook].id}` : null);

/**
 * True when a launch was made from other videos than the ones now on the page. `videos` are the finished
 * versions of the current plan. A version made again since it was published makes the launch history; a
 * version added to the plan afterwards does not. An ad that ran and runs again (`again`) was never one of the plan's, so
 * no plan makes it history.
 */
export function launchStale(launch, videos) {
  if (!launch || !videos.length) return false;
  // A launch from before each version had a fingerprint of its own is tied to the whole plan.
  if (!launch.videos) return launch.plan_hash !== videos[0].plan_hash;
  const again = launch.again ?? [];
  const mine = launch.settings.hooks.filter((hook) => !again.includes(hook)).map((hook) => [videos.find((video) => video.hook === hook), launch.videos[hook]]).filter(([video]) => video);
  return (!mine.length && !again.length) || mine.some(([video, id]) => videoId(video) !== id);
}

/**
 * The finished versions (their ids) that came after the ads of a launch and are not among them: what the owner may want
 * to launch next. One that was already made when they launched is not here, however often it was cut again: they left it out.
 */
export function launchWaiting(launch, videos) {
  if (!Object.keys(launch?.ads ?? {}).length) return [];
  const since = Date.parse(launch.created_at);
  return videos.filter((video) => videoId(video) !== (launch.videos ? launch.videos[video.hook] : launch.plan_hash) && Date.parse(video.first_made_at ?? video.made_at) > since).map((video) => video.hook);
}

let optionsCache = { at: 0, value: null };

/**
 * What the user can choose from, read from Upload-Post: the profiles with a
 * TikTok account, the ad accounts, the countries the goal can be delivered to.
 * Asked when the page opens, kept for a minute. Each pixel whose events are known
 * says whether it has `heard` what this business counts, which is worked out every
 * time: they may have just said another thing.
 */
export async function launchOptions({ ws = currentWorkspace(), ...asked } = {}) {
  const options = await readOptions(asked);
  const record = readConversion(ws);
  return {
    ...options,
    accounts: options.accounts.map((account) => ({ ...account, limits: { ...limitsIn(account.currency), most: mostIn(account.currency) } })),
    pixels: options.pixels?.map((pixel) => (pixel.events ? { ...pixel, heard: isHeard(pixel, record) } : pixel)) ?? null,
  };
}

/** What an ad account is billed in, when it was read here already: null before, and then it is looked at once Upload-Post says it. */
export const currencyOf = (advertiser, launch = null) => (advertiser && [...(optionsCache.value?.accounts ?? []), launch?.account].find((account) => account?.id === advertiser)?.currency) || null;
/** What the ads are or would be billed in: as the launch on file says, else as the first ad account was the last time it was read. */
export const billedIn = (launch = null) => launch?.account?.currency || readSettings().upload_post?.tiktok_currency || null;

const firstOf = (accounts) => accounts.find((item) => item.default) ?? accounts[0] ?? null;
/**
 * What Upload-Post says of their account, kept with the settings for whatever is said without asking it again: the plan,
 * how many TikTok accounts and ad accounts there are, and what the ads are billed in. `accounts` is null when it could not
 * say, and then what was known of them stays.
 */
function noteAccount({ plan, profiles, accounts }) {
  updateSettings({
    upload_post: {
      ...(readSettings().upload_post ?? {}),
      plan,
      tiktok_accounts: profiles.filter((profile) => profile.tiktok).length,
      ...(accounts ? { tiktok_ad_accounts: accounts.length, tiktok_currency: firstOf(accounts)?.currency || null } : {}),
    },
  });
}

/** Reads it for somebody who has just signed in, so that what cannot go on TikTok is known before anything is paid. */
export const readAccount = ({ fetchImpl } = {}) =>
  withUploadPost(async (up) => noteAccount({ plan: (await up.account()).plan, profiles: await up.profiles(), accounts: await up.adAccounts().catch(() => null) }), { fetchImpl });

const UPLOAD_POST_APP = 'https://app.upload-post.com';
/**
 * What keeps their Upload-Post from running an ad on TikTok, of what was read of it, the first to put right first:
 * `[{ is, line, url, label }]`, in the words of the page. Their free plan does not publish there. What was never read is not said.
 */
export function barredFromAds(up) {
  const open = { url: UPLOAD_POST_APP, label: 'Open Upload-Post ↗' };
  return [
    String(up?.plan ?? '').toLowerCase() === 'default' && { is: 'plan', line: 'Your Upload-Post plan is the free one. The video will be yours, but it cannot go on TikTok until you change it.', url: `${UPLOAD_POST_APP}/pricing`, label: 'See the plans ↗' },
    up?.tiktok_accounts === 0 && { is: 'account', line: 'There is no TikTok account in your Upload-Post yet. The video will be yours, but it cannot go on TikTok until you connect one.', ...open },
    up?.tiktok_ad_accounts === 0 && { is: 'ads', line: 'There is no TikTok ad account in your Upload-Post yet. The video will be yours, but it cannot be an ad until you connect one.', ...open },
  ].filter(Boolean);
}

/** How old what is known of such an account may be before it is read again: they put it right in another tab, and come back. */
const BARRED_MS = 2 * 60_000;
let accountRead = { at: 0, now: null };
/** Reads the account of somebody who cannot run ads yet again, when that was not done for `least`. Answers once it is read, or after `wait`; what cannot be read stays as it was. */
export async function lookForAccount({ least = BARRED_MS, wait = 10_000 } = {}) {
  if (!barredFromAds(readSettings().upload_post).length) return;
  if (!accountRead.now && Date.now() - accountRead.at >= least) accountRead = { at: Date.now(), now: readAccount().catch(() => null).finally(() => (accountRead.now = null)) };
  if (accountRead.now) await Promise.race([accountRead.now, new Promise((resolve) => setTimeout(resolve, wait).unref())]);
}

async function readOptions({ refresh = false, fetchImpl } = {}) {
  if (!refresh && optionsCache.value && Date.now() - optionsCache.at < 60_000) return optionsCache.value;
  const value = await withUploadPost(
    async (up) => {
      const [account, profiles] = [await up.account(), await up.profiles()];
      let accounts = [];
      let problem = null;
      let known = true;
      try {
        accounts = await up.adAccounts();
      } catch (error) {
        if (!(error instanceof UploadPostError)) throw error;
        problem = adsProblem(error);
        known = false;
      }
      noteAccount({ plan: account.plan, profiles, accounts: known ? accounts : null });
      let countries = [];
      let pixels = null;
      let audiences = null;
      let interests = [];
      const first = firstOf(accounts);
      if (first) countries = await up.countries(first.id, LAUNCH.goal).catch(() => []);
      // What counts the signups, or the sales: the pixels of the same ad account. Null when Upload-Post cannot read them.
      // Who can be shown the ads: the account's audiences (null when it cannot say) and TikTok's broad interests.
      if (first) [pixels, audiences, interests] = await Promise.all([up.pixels(first.id), up.audiences(first.id), up.interests(first.id)]);
      return {
        plan: account.plan,
        // Upload-Post's free plan does not publish to TikTok.
        tiktok_allowed: account.plan.toLowerCase() !== 'default',
        profiles: profiles.filter((profile) => profile.tiktok),
        accounts,
        countries,
        pixels,
        audiences,
        interests,
        problem,
      };
    },
    { fetchImpl }
  ).catch((error) => {
    throw error instanceof UploadPostError ? new UserError(adsProblem(error)) : error;
  });
  optionsCache = { at: Date.now(), value };
  return value;
}

/**
 * Who an ad group is aimed at beyond country and age: what TikTok is asked (`targeting`) and, for the page, the names
 * of what was chosen (`shown`, null when nothing was). The numbers came from the page, so each is looked up in the ad
 * account first: one that is gone, or an audience TikTok cannot use yet, stops the launch before anything is created.
 * An ad put `beside` others goes to their people, and nobody can choose those again: it goes on with what there still
 * is, and `shown.gone` counts the audiences left out that it could not leave out.
 */
async function aimOf(up, advertiser, settings, { beside = false } = {}) {
  const targeting = {};
  const shown = {};
  const known = settings.audience_ids?.length || settings.excluded_ids?.length ? await up.audiences(advertiser) : null;
  if (settings.audience_ids?.length) {
    const mine = settings.audience_ids.map((id) => (known ? known.find((item) => item.id === id) : { id, name: null, ready: true })).filter((item) => !beside || item?.ready);
    if (mine.some((item) => !item)) throw new UserError('An audience you chose is no longer in your ad account. Choose who sees the ads again.');
    const early = mine.find((item) => !item.ready);
    if (early) throw new UserError(`TikTok cannot use the audience “${early.name}” yet: it is new or too small. Choose another, or everyone.`);
    targeting.audience_ids = mine.map((item) => item.id);
    shown.audiences = mine.map((item) => item.name).filter(Boolean);
  }
  if (settings.interest_ids?.length) {
    const known = await up.interests(advertiser);
    const mine = known.length ? settings.interest_ids.filter((id) => known.some((item) => item.id === id)) : settings.interest_ids;
    if (!mine.length && !beside) throw new UserError('TikTok no longer lists the interests you chose. Choose who sees the ads again.');
    targeting.interest_category_ids = mine;
    shown.interests = mine.map((id) => known.find((item) => item.id === id)?.name).filter(Boolean);
  }
  if (settings.languages?.length) {
    targeting.languages = settings.languages;
    shown.languages = settings.languages;
  }
  if (settings.excluded_ids?.length) {
    const left = settings.excluded_ids.map((id) => (known ? known.find((item) => item.id === id) : { id, name: null })).filter(Boolean);
    const gone = settings.excluded_ids.length - left.length;
    if (gone && !beside) throw new UserError('An audience you left out is no longer in your ad account. Choose who sees the ads again.');
    if (gone) shown.gone = gone;
    // An audience TikTok cannot use yet (new, or under its size) stops the ad group when it is left out ("You have not
    // been authorized to use this custom audience", first real launch, 18 Dec 2026): it is not asked for, and it is
    // named apart, never a reason to stop.
    const usable = left.filter((item) => item.ready !== false);
    const early = left.filter((item) => item.ready === false);
    if (usable.length) {
      targeting.excluded_audience_ids = usable.map((item) => item.id);
      shown.left_out = usable.map((item) => item.name).filter(Boolean);
    }
    if (early.length) shown.not_yet = early.map((item) => item.name).filter(Boolean);
  }
  return { targeting, shown: Object.keys(shown).length ? shown : null };
}

/**
 * A new pixel in the ad account, named after the owner's site. It costs nothing and counts nothing until its
 * code is on the site; the page shows that code next.
 */
export async function createPixel({ name, advertiser = null, fetchImpl } = {}) {
  const clean = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, PIXEL_NAME_MAX);
  if (!clean) throw new UserError('Name the pixel after your site.');
  try {
    const made = await withUploadPost((up) => up.createPixel(typeof advertiser === 'string' && /^\d{5,30}$/.test(advertiser) ? advertiser : null, clean), { fetchImpl });
    optionsCache = { at: 0, value: null };
    return made;
  } catch (error) {
    if (error instanceof UploadPostError) throw new UserError(`TikTok did not create the pixel: ${adsProblem(error)}`);
    throw error;
  }
}

/**
 * The pixel of the ad account with that name, or a new one: an agent that asks again gets the one it made, because
 * TikTok lets nobody delete a pixel. Either way with the code the site needs, which TikTok gives only when it lists them.
 */
export async function pixelNamed({ name, advertiser = null, fetchImpl } = {}) {
  const clean = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, PIXEL_NAME_MAX);
  const account = typeof advertiser === 'string' && /^\d{5,30}$/.test(advertiser) ? advertiser : null;
  const listed = () => withUploadPost((up) => up.pixels(account), { fetchImpl });
  const same = (pixel) => pixel.name.toLowerCase() === clean.toLowerCase();
  try {
    const before = clean ? await listed() : [];
    if (!before) throw new UserError('Upload-Post could not read the pixels of your ad account, and one that is there must not be made twice. Try again in a while.');
    const there = before.find(same);
    if (there) return { ...there, made: false };
    const made = await createPixel({ name: clean, advertiser: account, fetchImpl });
    return { active: false, script: null, ...made, ...((await listed().catch(() => null)) ?? []).find((pixel) => pixel.id === made.id), made: true };
  } catch (error) {
    if (error instanceof UploadPostError) throw new UserError(adsProblem(error));
    throw error;
  }
}

/** Which of the ad account's pixels is the one to speak of for a business: the one on its site when that is known (conversions.mjs pixelOf). */
export function pixelFor(pixels, ws = currentWorkspace()) {
  const record = readConversion(ws);
  return pixelOf(pixels, kindOf(record), { known: [record.pixel, readLaunch(ws)?.settings?.pixel_id, record.checked?.pixel_id], site: hostOf(readInputs(ws)?.url) });
}

/** The pixels of the ad account that pays for this business's ads, as they are now, and the one of its site. `pixels` is null when they cannot be read. */
export async function pixelsNow({ ws = currentWorkspace(), fetchImpl } = {}) {
  const advertiser = readLaunch(ws)?.settings?.advertiser_id ?? null;
  const pixels = await withUploadPost((up) => up.pixels(advertiser), { fetchImpl }).catch((error) => {
    throw error instanceof UploadPostError ? new UserError(adsProblem(error)) : error;
  });
  return { pixels, pixel: pixels ? pixelFor(pixels, ws) : null };
}

/** Asks TikTok whether it hears what the business counts (counting.mjs). Asked again within two minutes, it answers what it said. */
export async function checkPixel({ ws = currentWorkspace(), fetchImpl } = {}) {
  const record = readConversion(ws);
  if (checkedNow(record)) return record;
  const advertiser = readLaunch(ws)?.settings?.advertiser_id ?? null;
  return withUploadPost((up) => checkConversion(up, { ws, advertiser, pick: (pixels) => pixelFor(pixels, ws) }), { fetchImpl }).catch((error) => {
    throw error instanceof UploadPostError ? new UserError(adsProblem(error)) : error;
  });
}

/** TikTok's limit for the name of an audience. */
const AUDIENCE_NAME_MAX = 128;

/**
 * A new audience in the ad account, from what the account already knows. Two kinds, both free:
 * - `signups`: the people the pixel `pixel_id` saw do what the business counts in the last 180 days ("Signed up · My
 *   shop", "Bought · My shop"). TikTok fills it over the next hours.
 * - `alike`: people in `countries` who resemble the ones in the audience `source_id`.
 * One of the same name is never made twice: the one that exists is returned. Returns `{ id, name, made }`.
 */
export async function createAudience({ kind, pixel_id: pixel = null, source_id: source = null, countries = [], advertiser = null, ws = currentWorkspace(), fetchImpl } = {}) {
  const counts = kindNow(ws);
  const account = typeof advertiser === 'string' && /^\d{5,30}$/.test(advertiser) ? advertiser : null;
  const places = [...new Set((Array.isArray(countries) ? countries : []).map((code) => String(code).trim().toUpperCase()).filter((code) => /^[A-Z]{2}$/.test(code)))].slice(0, 25);
  try {
    const made = await withUploadPost(
      async (up) => {
        const known = (await up.audiences(account)) ?? [];
        const once = async (name, make) => {
          const clean = name.replace(/\s+/g, ' ').trim().slice(0, AUDIENCE_NAME_MAX);
          const there = known.find((item) => item.name === clean);
          return there ? { id: there.id, name: clean, made: false } : { id: await make(clean), name: clean, made: true };
        };
        if (kind === 'signups') {
          const mine = typeof pixel === 'string' && PIXEL_ID.test(pixel) ? ((await up.pixels(account)) ?? []).find((item) => item.id === pixel) : null;
          if (!mine) throw new UserError(`Choose the pixel that counts your ${counts.many} first.`);
          return once(`${counts.audience_name} · ${mine.name}`, (name) => up.createEventAudience(account, { name, pixel, event: counts.audience }));
        }
        if (kind === 'alike') {
          const from = typeof source === 'string' ? known.find((item) => item.id === source) : null;
          if (!from) throw new UserError('That audience is no longer in your ad account.');
          if (from.alike) throw new UserError('TikTok makes an audience of people like yours only from an audience of your own.');
          if (!places.length) throw new UserError('Name at least one country, as a two-letter code (US, GB, ES).');
          return once(`People like ${from.name} · ${places.join(' ')}`, (name) => up.createAlikeAudience(account, { name, source, countries: places }));
        }
        throw new UserError('Choose which audience to make.');
      },
      { fetchImpl }
    );
    optionsCache = { at: 0, value: null };
    return made;
  } catch (error) {
    if (error instanceof UploadPostError) throw new UserError(`TikTok did not make the audience: ${adsProblem(error)}`);
    throw error;
  }
}

/** The page of TikTok where an ad account is connected to Upload-Post. */
export async function connectAdsUrl(profile, { fetchImpl } = {}) {
  try {
    const url = await withUploadPost((up) => up.connectUrl(profile ?? null), { fetchImpl });
    if (!url) throw new UserError('Upload-Post gave no page to connect from. Connect the ad account in app.upload-post.com instead.');
    optionsCache = { at: 0, value: null };
    return url;
  } catch (error) {
    if (error instanceof UploadPostError) throw new UserError(adsProblem(error));
    throw error;
  }
}

/** A refusal about the ad account, in words the user can act on. */
export function adsProblem(error) {
  if (error.code === 'tiktok_ads_disabled') return 'TikTok Ads is not switched on for your Upload-Post account yet. Ask Upload-Post to enable it.';
  if (error.code === 'tiktok_ads_reauth_required') return 'Your TikTok ad account has to be connected again in Upload-Post.';
  if (error.code === 'tiktok_ads_permission_denied') return 'TikTok says this ad account may not do that. Check its permissions in TikTok Ads Manager.';
  // Upload-Post's own limit for a day says when it lifts ("It resets at 2026-12-23T00:00:00+00:00.").
  const lifts = new Date(/resets at (\d{4}-[\dT:.+Z-]*[\dZ])/.exec(error.message)?.[1] ?? Number.NaN);
  if (!Number.isNaN(lifts.getTime())) return `Your Upload-Post account has used its TikTok calls for today. They come back at ${lifts.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}; until then, use TikTok Ads Manager.`;
  if (error.code === 'tiktok_ads_rate_limited') return 'TikTok is asking to slow down. Wait a few minutes and try again.';
  return error.message;
}

/** `doubt`: what was asked for may have been made all the same (`create`). */
const fail = (what, error) => Object.assign(new UserError(`${what}: ${error instanceof UploadPostError ? adsProblem(error) : error.message}`), error.doubt ? { doubt: true } : {});

/** The TikTok account the ads run as: the one the user picked, the one that matches the profile, or the only one. */
function pickIdentity(identities, { wanted, tiktok }) {
  const own = identities.filter((item) => ['TT_USER', 'BC_AUTH_TT'].includes(item.type));
  if (wanted) return own.find((item) => item.id === wanted) ?? null;
  const names = [tiktok?.handle, tiktok?.name].filter(Boolean).map((name) => name.replace(/^@/, '').toLowerCase());
  const match = own.find((item) => item.name && names.includes(item.name.replace(/^@/, '').toLowerCase()));
  return match ?? (own.length === 1 ? own[0] : null);
}

/**
 * The cover of an ad-only post: a full-size frame a second in, so it is not the black of the first frame. Without
 * ffmpeg's frame, the small picture the cut left beside the video. In the web version that frame came with the video,
 * cut on the person's own computer: the launch's own copy of it is given, which nothing is written over, and with a yes
 * (`covers`: its hash) it is the one that was looked at, or none. An ad that ran (`ran`) has the still that was kept with
 * it.
 */
async function coverOf(hook, file, ws, signal, { ran = false, covers = {}, label = hook } = {}) {
  if (!cloud()) {
    ensureDir(launchDir(ws));
    const cover = join(launchDir(ws), `${hook}-cover.jpg`);
    try {
      await ffmpeg(['-ss', '1', '-i', file, '-frames:v', '1', '-q:v', '2', '-pix_fmt', 'yuvj420p', cover], { signal, timeoutMs: 60_000 });
      if (existsSync(cover)) return cover;
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  const made = coverIn({ hook, ran }, ws);
  const own = cloud() ? ownVideoFile(hook, 'jpg', ws) : null;
  const poster = hashOf(own) && hashOf(own) === (seenAs(covers, hook) ?? hashOf(made)) ? own : made;
  refuse(otherCover(hook, poster, covers, label));
  if (poster) return poster;
  throw new UserError(`No cover could be made for ${hook}. Make the videos again.`);
}

/**
 * Keeps the video a version is launched with, and its still, beside the launch, over any copy an earlier launch left
 * under the same name (studio.mjs keepLaunched does it, before a make, for the launches from before this). A copy that
 * cannot be written is no reason to stop a launch: the pages then show the made video while it is the same one.
 */
async function keepVideo(hook, ws) {
  const dir = join(launchDir(ws), 'videos');
  try {
    ensureDir(dir);
    for (const [ext, file] of [['jpg', stillFile(hook, ws)], ['mp4', videoFile(hook, ws)]]) {
      if (!file) continue;
      if (cloud()) {
        // One that could not be copied leaves none: what another ad ran with is not this video.
        await copyKept(file, join(dir, `${hook}.${ext}`)).catch(() => dropKept(join(dir, `${hook}.${ext}`)));
        continue;
      }
      // Whole or not at all: a page may be playing the file that was there.
      copyFileSync(file, join(dir, `.${hook}.${ext}`));
      renameSync(join(dir, `.${hook}.${ext}`), join(dir, `${hook}.${ext}`));
    }
  } catch {
    // shown from creative/out/ instead
  }
}

/** How long TikTok has to bring a file from the address it is given. */
const LINK_SECONDS = 6 * 3600;

/**
 * Where TikTok brings a file of a launch from: a place at Upload-Post it is sent to or, in the web version, the file's own
 * address, signed and good for a few hours, when it is one that anybody on the internet can open.
 */
export async function addressFor(up, file, as) {
  const link = await linkTo(file, { seconds: LINK_SECONDS });
  return link && openToAll(link) ? link : up.stage(file, as);
}

/** The video itself: the one that was made or, of an ad that ran, the copy that was kept. */
const fileOf = (video, ws) => (video.ran ? ownVideoFile(video.hook, 'mp4', ws) : videoFile(video.hook, ws));
/** And its still, which is the cover of its ad. */
const coverIn = (video, ws) => (video.ran ? ownVideoFile(video.hook, 'jpg', ws) : stillFile(video.hook, ws));

/** What is in a file, by its hash: known only in the web version, and of what was kept there with one. */
const hashOf = (file) => (file && cloud() ? (kept(file)?.sha256 ?? null) : null);

/**
 * A yes to put a video on TikTok is to the very file that was looked at: `seen` has its hash, by its version. Another one
 * of the same scene may come from the person's computer after it, so it is compared again as the video leaves. In words
 * when `file` is not that one, or null.
 */
const seenAs = (seen, hook) => (Object.hasOwn(seen ?? {}, hook) ? seen[hook] : null);
const madeAgain = (hook, file, seen, label) => (seenAs(seen, hook) && hashOf(file) !== seenAs(seen, hook) ? `The video of ${label} was made again since you were asked. Look at it first.` : null);
/** The same of the cover of its ad, which can be sent again without the video. */
const otherCover = (hook, file, covers, label) => (seenAs(covers, hook) && hashOf(file) !== seenAs(covers, hook) ? `The cover of ${label} is another one since you were asked. Look at it first.` : null);
const refuse = (why) => {
  if (why) throw new UserError(why);
};

/**
 * The video TikTok is given: the launch's own copy, which nothing is written over, when it is that very video. With a yes
 * (`seen`) it is the one that was looked at, or none.
 */
function videoToGive(hook, file, ws, { seen = {}, label = hook } = {}) {
  const own = cloud() ? ownVideoFile(hook, 'mp4', ws) : null;
  const hash = hashOf(own);
  const given = hash && hash === (seenAs(seen, hook) ?? hashOf(file)) ? own : file;
  refuse(madeAgain(hook, given, seen, label));
  return given;
}

/**
 * What is known of a version's upload to the ad account's library, or an empty one to fill in. A version made again since
 * is another video, and so is one cut again as it was, on another computer say, where its hash tells: it goes up again.
 * So does a cover that is another one now.
 * An ad that ran is in the library of the account it ran in.
 */
function uploadOf(launch, hook, video, file, ws) {
  const [was, hash] = [launch.creatives[hook], hashOf(file)];
  const same = was?.video === videoId(video) && (!was.sha256 || !hash || was.sha256 === hash);
  const cover = hashOf(coverIn(video, ws));
  return same ? { ...was, ...(was.cover && cover && was.cover !== cover ? { image_id: null } : {}) } : { video: videoId(video), video_id: null, image_id: null, ...(video.ran && video.account === launch.account?.id ? video.library : {}) };
}

/**
 * Puts a version's video and its cover in the ad account's library, each once: `made` is what is known of them
 * (`video_id`, `image_id`), filled in and saved as each one is taken.
 */
async function inLibrary({ up, advertiser, launchId, hook, file, made, seen, covers, label, ran = false, ws, signal, step, save }) {
  if (!made.video_id) {
    step(`Uploading ${label} to the ad account.`);
    const given = videoToGive(hook, file, ws, { seen, label });
    const [url, hash] = [await addressFor(up, given), hashOf(given)];
    signal?.throwIfAborted();
    if (hash) made.sha256 = hash;
    made.video_id = await up.uploadVideo(advertiser, url, `openadstudio-${launchId}-${hook}.mp4`).catch((error) => {
      throw fail(`TikTok did not take ${label}`, error);
    });
    save();
  }
  if (!made.image_id) {
    step(`Uploading the cover of ${label}.`);
    const cover = await coverOf(hook, file, ws, signal, { ran, covers, label });
    const [url, hash] = [await addressFor(up, cover, { contentType: 'image/jpeg', mediaType: 'image' }), hashOf(cover)];
    signal?.throwIfAborted();
    if (hash) made.cover = hash;
    made.image_id = await up.uploadImage(advertiser, url, `openadstudio-${launchId}-${hook}-cover.jpg`).catch((error) => {
      throw fail(`TikTok did not take the cover of ${label}`, error);
    });
    save();
  }
}

/** The number TikTok gives a post, once Upload-Post has said it, by itself or in its address. What it calls the upload (`v_pub_…`) is none. */
const numberOf = (post) => [post.post_id, /\/(?:video|photo)\/(\d+)/.exec(post.url ?? '')?.[1]].find((one) => /^\d{10,30}$/.test(one ?? '')) ?? null;
/** How a text begins, however it is spaced and written: what tells our own post among the ones TikTok lists. */
const begins = (text, most = 40) => short(text, most).toLowerCase();

/** Whether a video has a name of its own: a filmed scene, or an ad that ran. Any other goes by its place among the versions. */
const hasName = (video) => Boolean((isActed(video) || video?.ran) && video.show);
/** How a video is named in what a launch reports. */
const namedIn = (video, index, count = 0) => (hasName(video) ? `“${short(video.show, 40)}”` : `version ${index + 1}${count ? ` of ${count}` : ''}`);

/**
 * What an ad says of itself on the pages from now on: its first line and, for a filmed scene, the name it was given and the
 * film it is made of (`take`), which tells whether the scene of that name in a later plan is still this one.
 */
const shownAs = (video) => ({ ...(hasName(video) ? { label: video.show } : {}), ...(video?.say ? { say: video.say } : {}), ...(isActed(video) && video.take ? { take: video.take } : {}) });

/**
 * The object with that name, when TikTok has it. `lister` reads one level (`up.list`, or `up.smart.list` with TikTok's
 * `filtering`); a Smart+ ad is numbered `smart_plus_ad_id`. The ad group of a campaign is the one in it, whatever its
 * name: a name carries the budget, and another may have been asked for since.
 */
async function findByName(lister, level, advertiser, name, filter) {
  const key = { campaigns: 'campaign', adgroups: 'adgroup', ads: 'ad' }[level];
  const campaign = filter.campaign_id ?? filter.campaign_ids?.[0];
  const items = await lister(level, advertiser, filter);
  // One that was asked for before the change of name is called as it was then.
  const names = [name, name.replace(/^OpenAdStudio · /, 'OpenAds · ')];
  const found = items.find((item) => names.includes(item?.[`${key}_name`]) || (campaign && String(item?.campaign_id) === String(campaign)));
  const number = found?.[`smart_plus_${key}_id`] ?? found?.[`${key}_id`];
  return number ? String(number) : null;
}

/**
 * Makes one object, once. An answer that leaves it in doubt is settled by looking for it, now and, when it is not there
 * yet, before the next try (`again`; the error says `doubt`).
 */
async function create(up, level, advertiser, name, filter, make, { lister = (...args) => up.list(...args), again = false } = {}) {
  const find = () => findByName(lister, level, advertiser, name, filter);
  const there = again ? await find() : null;
  if (there) return there;
  let said = null;
  try {
    const made = await make();
    if (made) return made;
  } catch (error) {
    if (!(error instanceof UploadPostError) || undone(error)) throw error;
    if (!unsure(error)) said = error;
  }
  const found = await find().catch((error) => {
    if (error instanceof UploadPostError) return null;
    throw error;
  });
  if (found) return found;
  throw Object.assign(said ?? new UploadPostError(`TikTok did not confirm it. Look for “${name}” in TikTok Ads Manager before trying again.`), { doubt: true });
}

/**
 * The ad of a version, telling TikTok that its video is made with AI when it is a filmed scene. `make(label)` creates
 * the ad with the label or without it. A label that is refused never stops the ad: it is made without one, and
 * `ai_label: false` stays on it so the page tells the owner to switch it on; the same when this way of making it cannot
 * carry one (`able`). Any other video is asked for exactly as before, and says nothing of a label.
 */
async function labelledAd(video, make, able = true) {
  if (!isActed(video)) return { id: await make(false) };
  if (able) {
    try {
      return { id: await make(true), ai_label: true };
    } catch (error) {
      if (!(error instanceof UploadPostError) || !refused(error)) throw error;
    }
  }
  return { id: await make(false), ai_label: false };
}

/**
 * TikTok refused Upload-Post the buttons an ad that looks for signups, or for sales, needs (its creative permission:
 * an ad account may answer "does not grant you /creative/cta/recommend/"). They are asked for before
 * anything is uploaded or created, so a refusal leaves nothing behind.
 */
const buttonsRefused = ({ many }) => `TikTok does not let Upload-Post choose the buttons of ads that look for ${many} in this ad account. Connect the ad account again in Upload-Post, then launch again. Until then, launch for clicks. Nothing was uploaded or created.`;
export const BUTTONS_REFUSED = buttonsRefused(KINDS.signup);
/** Whether that is why a launch stopped, whatever its ads look for. */
export const isButtonsRefused = (error) => Object.values(KINDS).some((counts) => buttonsRefused(counts) === error);

/** TikTok has never heard what these ads would look for, so there is nothing for it to learn from. */
const notHeard = ({ one, many }) => `TikTok has not heard a ${one} from your site yet, so it cannot look for ${many}. The code goes on the site first. Until then, launch for clicks. Nothing was uploaded or created.`;
export const isNotHeard = (error) => Object.values(KINDS).some((counts) => notHeard(counts) === error);
/**
 * Stops a launch that would look for what its pixel never heard. A signup is let through as it always was: it is the
 * one TikTok is known to take, and a pixel may be in use without Upload-Post saying what it hears.
 */
async function mustBeHeard(up, advertiser, settings, counts, ws) {
  if (counts.kind === 'signup') return;
  const pixels = await up.pixels(advertiser);
  if (!pixels) throw new UserError(`Upload-Post could not say whether TikTok hears your ${counts.many}. Try again in a while, or launch for clicks. Nothing was uploaded or created.`);
  const pixel = pixels.find((item) => item.id === settings.pixel_id);
  if (!pixel) throw new UserError(`The pixel you chose is no longer in your ad account. Choose the one that counts your ${counts.many} again.`);
  if (!isHeard(pixel, readConversion(ws), counts)) throw new UserError(notHeard(counts));
}

/** A time as TikTok's Smart+ takes it: `YYYY-MM-DD HH:MM:SS`, in UTC. */
const utcStamp = (date) => date.toISOString().slice(0, 19).replace('T', ' ');

/** The buttons TikTok may put on an ad that looks for what the business counts (`up.smart.buttons`), one set per launch. */
const buttonsFor = (up, advertiser, asked) =>
  up.smart.buttons(advertiser, asked).catch((error) => {
    if (error instanceof UploadPostError && error.code === 'tiktok_ads_permission_denied') throw new UserError(buttonsRefused(asked.kind));
    throw fail('TikTok gave no buttons for the ads', error);
  });

/**
 * One level of a campaign that looks for what the business counts, each made paused and looked up by its name when TikTok does not
 * confirm it. The campaign of a launch and that of an ad added later (`addAd`) are made by these same three, so what
 * was learnt from TikTok's refusals holds for both. `key` tells one try from another object, never from a second try;
 * `again` says that there may have been a first one.
 */
const smartList = (up) => (level, account, filtering) => up.smart.list(level, account, filtering);
const smartCampaign = (up, advertiser, { name, key, again }) =>
  create(up, 'campaigns', advertiser, name, {}, () =>
    up.smart.createCampaign(advertiser, {
      campaign_name: name,
      objective_type: SMART.objective,
      sales_destination: 'WEBSITE',
      // The budget is the ad group's, where TikTok takes 20 a day; a campaign's own starts higher.
      budget_optimize_on: false,
      idempotency_key: key,
    }), { lister: smartList(up), again }
  ).catch((error) => {
    throw fail('TikTok refused the campaign', error);
  });

async function smartAdgroup(up, advertiser, { campaign, name, key, again, settings, counts, daily, aim, starts, ends }) {
  const locations = await up.locationIds(advertiser, settings.countries);
  if (locations.length !== settings.countries.length) throw new UserError('TikTok does not list every country you chose for this ad account. Check the country codes.');
  const { audience_ids: audiences, interest_category_ids: interests, languages, excluded_audience_ids: excluded } = aim.targeting;
  const suggested = Boolean(audiences?.length || interests?.length);
  return create(up, 'adgroups', advertiser, name, { campaign_ids: [campaign] }, () =>
    up.smart.createAdgroup(advertiser, {
      campaign_id: campaign,
      adgroup_name: name,
      promotion_type: 'WEBSITE',
      // Said in so many words: without it TikTok takes another placement type and refuses the ad group ("The
      // placement_type only supports 'PLACEMENT_TYPE_NORMAL'", first real launch, 18 Dec 2026).
      placement_type: 'PLACEMENT_TYPE_NORMAL',
      placements: ['PLACEMENT_TIKTOK'],
      optimization_goal: 'CONVERT',
      pixel_id: settings.pixel_id,
      optimization_event: counts.look_for,
      bid_type: 'BID_TYPE_NO_BID',
      billing_event: 'OCPM',
      budget_mode: 'BUDGET_MODE_DAY',
      budget: daily,
      targeting_optimization_mode: 'AUTOMATIC',
      ...(suggested ? { suggestion_audience_enabled: true } : {}),
      targeting_spec: {
        location_ids: locations,
        spc_audience_age: SMART.age,
        ...(languages?.length ? { languages } : {}),
        ...(excluded?.length ? { excluded_audience_ids: excluded } : {}),
        ...(audiences?.length ? { audience_ids: audiences } : {}),
        ...(interests?.length ? { interest_category_ids: interests } : {}),
      },
      schedule_type: 'SCHEDULE_START_END',
      schedule_start_time: utcStamp(starts),
      schedule_end_time: utcStamp(ends),
      idempotency_key: key,
    }), { lister: smartList(up), again }
  ).catch((error) => {
    throw fail('TikTok refused the ad group', error);
  });
}

/**
 * The ad itself, as the launch keeps it: made paused, with TikTok's AI label for a filmed scene. `slug` is what tells it
 * from another ad of the same version (`addAd`).
 */
async function smartAd(up, advertiser, { launch, adgroup, hook, slug = hook, video, made, landing, text, buttons, called, again }) {
  const name = `${slug} · ${short(video?.show ?? video?.say ?? 'version', 60)} · ${launch.id}`;
  const url = taggedUrl(landing, { pattern: launch.pattern_id, hook });
  const ad = await labelledAd(video, (label) => create(up, 'ads', advertiser, name, { adgroup_ids: [adgroup] }, () =>
    up.smart.createAd(advertiser, {
      adgroup_id: adgroup,
      ad_name: name,
      // Upload-Post passes what is inside `creative_info` on to TikTok as it is, the AI label with it.
      creative_list: [{ creative_info: { ad_format: 'SINGLE_VIDEO', video_info: { video_id: made.video_id }, image_info: [{ web_uri: made.image_id }], ...identityFields(launch.identity), ...(label ? AI_LABEL : {}) } }],
      ad_text_list: [{ ad_text: text }],
      landing_page_url_list: [{ landing_page_url: url }],
      ad_configuration: { call_to_action_id: buttons },
      idempotency_key: `openads-${launch.id}-ad-${slug}${label ? '-ai' : ''}`,
    }), { lister: smartList(up), again }
  )).catch((error) => {
    throw fail(`TikTok refused the ad of ${called}`, error);
  });
  return { ...ad, name, url, state: 'paused', note: null, pixel_id: launch.settings.pixel_id, ...shownAs(video) };
}

/**
 * The campaign that looks for what the business counts: an Upgraded Smart+ campaign for website conversions, its one ad
 * group aimed by TikTok itself (adults of the countries, in the language of the ad when chosen, never the audiences left out; an
 * audience or interests chosen are only suggestions there), with the daily budget on the ad group, and one ad per
 * version, each its uploaded video with the cover, the text and the tagged page, run as the TikTok account (TikTok
 * takes no other ad there) with the set of buttons TikTok recommends (`up.smart.buttons`, made once per launch). All
 * paused. Each step is written down as it is made, so a run that stops goes on from there.
 */
async function buildSmart({ up, launch, settings, advertiser, names, aim, videos, again, step, save, signal }) {
  if (!launch.campaign?.id) {
    step('Creating the campaign, paused.');
    launch.campaign = { id: await smartCampaign(up, advertiser, { name: names.campaign, key: `openads-${launch.id}-campaign`, again }), name: names.campaign, smart: true };
    save();
  }
  if (!launch.adgroup?.id) {
    step('Creating the ad group, paused.');
    const zone = launch.account.timezone;
    const end = addDays(dayIn(zone), settings.days);
    const starts = new Date();
    const ends = new Date(midnight(end, zone));
    const id = await smartAdgroup(up, advertiser, { campaign: launch.campaign.id, name: names.adgroup, key: `openads-${launch.id}-adgroup`, again, settings, counts: countedBy(launch), daily: settings.daily_budget, aim, starts, ends });
    launch.adgroup = { id, name: names.adgroup, end_date: end, starts_at: starts.toISOString(), ends_at: ends.toISOString(), ...(aim.shown ? { shown: aim.shown } : {}) };
    save();
  }
  for (const [index, hook] of settings.hooks.entries()) {
    signal?.throwIfAborted();
    if (launch.ads[hook]?.id) continue;
    step(`Creating ad ${index + 1} of ${settings.hooks.length}, paused.`);
    const video = videos.find((item) => item.hook === hook);
    launch.ads[hook] = await smartAd(up, advertiser, { launch, adgroup: launch.adgroup.id, hook, video, made: launch.creatives[hook], landing: settings.landing_url, text: settings.ad_text, buttons: launch.buttons, called: namedIn(video, index), again });
    save();
  }
}

/** The workspaces whose launch is being prepared: `prepare` holds the whole of it until it ends, so nothing is turned on under it. */
const preparing = new Set();
function free(ws) {
  if (preparing.has(ws)) throw new UserError('The ads are being prepared. Wait for it to finish.');
}
/** And how many changes are turning ads on in each: preparing or starting over then would write over ads that spend. */
const turning = new Map();
async function turningOn(ws, change) {
  free(ws);
  turning.set(ws, (turning.get(ws) ?? 0) + 1);
  try {
    return await change();
  } finally {
    turning.set(ws, turning.get(ws) - 1);
  }
}
function settled(ws) {
  free(ws);
  if (turning.get(ws)) throw new UserError('An ad is being turned on. Wait a moment.');
}

/**
 * Publishes the chosen versions and builds the campaign around them, paused.
 * Picks up a launch that stopped halfway. `emit(text)` reports progress. `seen`, `covers` and `caption` are what the yes
 * was read with: the video of each version and its cover, by their hashes, and the text of a public post. Another one is
 * not put on TikTok.
 */
export async function prepare({ ws = currentWorkspace(), ...asked }) {
  settled(ws);
  preparing.add(ws);
  try {
    return await build({ ws, ...asked });
  } finally {
    preparing.delete(ws);
  }
}

async function build({ settings: rawSettings, seen = {}, covers = {}, caption = null, ws, signal = null, emit = () => {}, fetchImpl, pollMs = 10_000 }) {
  const creative = await creativeState(ws);
  const made = creative.videos.filter((video) => video.current);
  let launch = readLaunch(ws);
  // An ad that ran goes in only by its name, or because the launch that goes on was made with it.
  const ranToo = launchable({ videos: [], ran: ranBefore(ws, made) }, rawSettings?.hooks ?? launch?.again);
  const all = [...made, ...ranToo];
  if (!creative.plan || !all.length) throw new UserError('Make the videos first.');
  const { plan } = creative;
  const planHash = made[0]?.plan_hash ?? null;

  if (launch?.status === 'live' && !mayRun(launch)) launch.status = 'paused';
  // Nor is one that came from a computer gone on with: what its file says was made is not known to be what TikTok has.
  const same = Boolean(launch) && !launch.brought && !launchStale(launch, made);
  // The last try may have made something nobody heard of: OpenAdStudio was closed halfway, or TikTok did not answer.
  const unheard = (one) => one.status === 'preparing' || Boolean(one.doubt);
  // What is on TikTok stays as it was made: asked for other videos or with other settings, this is another launch.
  let aside = null;
  if (same && launch.status !== 'live') {
    const ran = launch.status === 'paused' && launch.live_since;
    const { mode, goal } = launch.settings;
    const { settings: wanted } = normalizeSettings({ ...launch.settings, ...rawSettings, mode, goal }, { videos: [...(ran ? inTest(plan, made) : offered(plan, made, launch)), ...ranToo], plan });
    const { hooks } = wanted;
    // One whose ads ran is made already: those asked for are in it and have days left.
    const there = (hook) => launch.ads[hook]?.id && videoOf(launch, hook) === videoId(all.find((video) => video.hook === hook));
    const itsOwn = ran
      ? hooks.length && hooks.every(there) && hooks.some((hook) => standingOf(launch, launch.ads[hook]) !== 'over')
      : !launch.campaign?.id || alike(hooks, launch.settings.hooks.filter((hook) => all.some((video) => video.hook === hook)));
    // An ad shows the video it was made with: with another one looked at since, it is another ad.
    const other = (hook, was, now) => Boolean(was && seenAs(now, hook) && was !== seenAs(now, hook));
    const recut = hooks.some((hook) => launch.ads[hook]?.id && (other(hook, launch.creatives[hook]?.sha256, seen) || other(hook, launch.creatives[hook]?.cover, covers)));
    if (itsOwn && !recut && !madeOtherwise(launch, wanted, unheard(launch))) {
      if (ran) return launch;
    } else {
      aside = launch;
      launch = afresh(launch);
    }
  }
  // Going on with a launch means going on with its choices: only a new launch reads new ones.
  const resuming = Boolean(same && launch.status !== 'live');
  const retry = Boolean(resuming && unheard(launch));
  // Once the campaign exists its versions, mode and goal are fixed; before that, a new try may choose again.
  const videos = [...offered(plan, made, launch), ...ranToo];
  if (!videos.length) throw new UserError('Every scene that is filmed is left out. Put one back on Create first.');
  // And so is what its ads count. Until then it is what the business counts now, which may be another thing than when it
  // was tried before.
  const counts = resuming && launch.campaign?.id ? countedBy(launch) : kindNow(ws);
  const asked = resuming ? { ...launch.settings, ...rawSettings, ...(launch.campaign?.id ? { hooks: launch.settings.hooks, mode: launch.settings.mode, goal: launch.settings.goal } : {}) } : rawSettings;
  const { settings, problems } = normalizeSettings(asked, { videos, plan, counts, currency: currencyOf(asked?.advertiser_id, launch) });
  if (problems.length) throw new UserError(problems[0]);
  if (launch?.status === 'live') throw new UserError(same ? 'These ads are already running. Pause them before changing anything.' : 'The ads made from your earlier videos are still running. Pause them first.');
  refuse(otherSince({ plan, videos, settings, seen, covers, caption, launch: resuming ? launch : null, ws }));

  // What was launched before, these videos or others, stays on record, apart, once it is known that none of its ads is on.
  const old = aside ?? (resuming ? null : launch);
  if (old) {
    await sureTheyAreOff({ ws, fetchImpl });
    const now = readLaunch(ws);
    if (mayRun(now)) throw new UserError(ON_THERE);
    archive({ ...now, status: old.status }, ws);
  }
  if (aside?.campaign?.id) emit('What was made before stays on TikTok as it is, off. This is a new campaign.');
  // Ads that ran, alone, are not a test of the plan there is now: the campaign has their names, and the idea is theirs.
  const again = ranToo.filter((video) => settings.hooks.includes(video.hook));
  const alone = again.length === settings.hooks.length;
  const pattern = alone ? null : readWorkspace(ws).patterns?.patterns?.find((item) => item.id === plan.test.pattern_id);
  const about = { pattern_id: alone ? again[0].pattern_id : plan.test.pattern_id, name: short(alone ? listed(again.map((video) => video.show)) : (pattern?.name ?? plan.test.statement ?? 'Test'), 60) };
  if (!resuming) {
    launch = {
      version: 1,
      id: randomBytes(3).toString('hex'),
      created_at: new Date().toISOString(),
      plan_hash: planHash,
      ...about,
      settings,
      account: null,
      identity: null,
      posts: {},
      creatives: {},
      campaign: null,
      adgroup: null,
      ads: {},
      status: 'preparing',
      step: 'Starting',
      error: null,
      live_since: null,
    };
  }
  // Another TikTok account was chosen before there was a campaign: who the ads run as is found again, and the posts of the
  // other account wait aside, so choosing it again does not publish them twice.
  if (!launch.campaign?.id && launch.settings.profile !== settings.profile) {
    const { [settings.profile]: theirs, ...others } = launch.other_posts ?? {};
    launch.other_posts = { ...others, [launch.settings.profile]: launch.posts };
    launch.posts = theirs ?? {};
    launch.identity = null;
  }
  launch.settings = settings;
  if (countedBy(launch) !== counts) {
    // The buttons were the ones for what these ads were to bring before.
    launch.buttons = null;
    launch.counts = counts.kind === 'signup' ? undefined : counts.kind;
  }
  // Which video of each version this launch publishes: a version made again later is another video.
  launch.videos = Object.fromEntries(settings.hooks.map((hook) => [hook, videoId(videos.find((video) => video.hook === hook))]));
  // One set aside for these, or for others, had the name of what it was about.
  if (!launch.campaign?.id && (alone || launch.again)) Object.assign(launch, about);
  launch.again = again.length ? again.map((video) => video.hook) : undefined;
  launch.status = 'preparing';
  launch.error = null;
  // This holds the launch while it works. An ad turned off meanwhile is the one thing that must not be written over.
  const save = () => {
    const now = readLaunch(ws);
    for (const [hook, ad] of Object.entries((now?.id === launch.id && now.ads) || {})) {
      if (ad.off && launch.ads[hook]) Object.assign(launch.ads[hook], { off: ad.off, off_at: ad.off_at, state: ad.state });
    }
    saveLaunch(launch, ws);
  };
  const step = (text) => {
    launch.step = text;
    save();
    emit(text);
  };
  save();

  try {
    await withUploadPost(
      async (up) => {
        // ---- who publishes and who pays
        step('Checking your TikTok accounts.');
        const [account, profiles, accounts] = [await up.account(), await up.profiles(), await up.adAccounts()];
        const posting = settings.mode === 'post';
        if (posting && account.plan.toLowerCase() === 'default') throw new UserError('Upload-Post’s free plan does not publish to TikTok. Upgrade the plan in app.upload-post.com, then launch.');
        const profile = profiles.find((item) => item.username === settings.profile);
        // An ad-only post is made by the ad account: the profile only says which TikTok account it runs as.
        if (posting && !profile?.tiktok) throw new UserError(`The profile “${settings.profile}” has no TikTok account connected in Upload-Post.`);
        if (posting && profile.tiktok.reconnect) throw new UserError(`The TikTok account of “${settings.profile}” has to be connected again in Upload-Post.`);
        if (!accounts.length) throw new UserError('Connect a TikTok ad account first.');
        const adAccount = settings.advertiser_id ? accounts.find((item) => item.id === settings.advertiser_id) : accounts.find((item) => item.default) ?? (accounts.length === 1 ? accounts[0] : null);
        if (!adAccount) throw new UserError('Choose which TikTok ad account pays for the ads.');
        if (adAccount.reconnect) throw new UserError('Your TikTok ad account has to be connected again in Upload-Post.');
        const checked = normalizeSettings(settings, { videos, plan, currency: adAccount.currency, counts });
        if (checked.problems.length) throw new UserError(checked.problems[0]);
        // What was uploaded, the buttons and the TikTok account it runs as belong to one ad account: another one has none of them.
        if (!launch.campaign?.id && launch.account && launch.account.id !== adAccount.id) Object.assign(launch, { identity: null, buttons: null, creatives: {} });
        launch.account = { id: adAccount.id, name: adAccount.name, currency: adAccount.currency, timezone: adAccount.timezone ?? null };
        const advertiser = adAccount.id;

        const smart = settings.goal === 'signups';
        const identity = pickIdentity(await up.identities(advertiser), { wanted: settings.identity_id ?? launch.identity?.id, tiktok: profile?.tiktok });
        if (!identity) throw new UserError(`The ad account “${adAccount.name}” cannot advertise as ${profile?.tiktok?.handle ? `@${profile.tiktok.handle.replace(/^@/, '')}` : 'that TikTok account'} yet. Link the TikTok account to the ad account in TikTok Ads Manager (Assets, then TikTok accounts), then launch again.`);
        launch.identity = identity;
        save();
        // What TikTok would refuse, or never find, stops here, before anything is uploaded or created: what it is to look
        // for, who sees the ads, and the buttons of the ads that look for something.
        if (smart && !launch.adgroup?.id) await mustBeHeard(up, advertiser, settings, counts, ws);
        const aim = launch.adgroup?.id ? null : await aimOf(up, advertiser, settings);
        if (smart && !launch.buttons) {
          step('Asking TikTok for the buttons of the ads.');
          launch.buttons = await buttonsFor(up, advertiser, { language: plan.language, countries: settings.countries, url: settings.landing_url, kind: counts });
          save();
        }

        // What people are going to see is kept as it is now: TikTok gives no copy back. Of an ad that ran, that copy is all there is.
        for (const hook of settings.hooks) if (!launch.ads[hook]?.id && !launch.again?.includes(hook)) await keepVideo(hook, ws);

        // ---- ad-only: each version and its cover in the ad account's library, nothing on the profile
        for (const [index, hook] of posting ? [] : settings.hooks.entries()) {
          signal?.throwIfAborted();
          // An ad that exists shows what it was made with.
          if (launch.ads[hook]?.id) continue;
          const video = videos.find((item) => item.hook === hook);
          const label = namedIn(video, index, settings.hooks.length);
          const file = fileOf(video, ws);
          if (!file) throw new UserError(`The video of ${label} is missing. Make the videos again.`);
          const upload = uploadOf(launch, hook, video, file, ws);
          launch.creatives[hook] = upload;
          await inLibrary({ up, advertiser, launchId: launch.id, hook, file, made: upload, seen, covers, label, ran: video.ran, ws, signal, step, save });
        }

        // ---- public posts: one per version
        for (const [index, hook] of posting ? settings.hooks.entries() : []) {
          signal?.throwIfAborted();
          const label = namedIn(videos.find((item) => item.hook === hook), index, settings.hooks.length);
          let post = launch.posts[hook] ?? null;
          // `item_id` is the post as the ad account sees it: once it is known, this version is done.
          if (post?.item_id) continue;
          const file = videoFile(hook, ws);
          if (!file) throw new UserError(`The video of ${label} is missing. Make the videos again.`);

          // Published and waiting to show up in the ad account is not a reason to publish again. Neither is one nobody
          // heard back from (`sent`), for an hour: it is looked for first.
          const lost = post?.state === 'sent' && !(Date.now() - Date.parse(post.sent_at) < 3_600_000);
          if (!post || lost || post.state === 'failed' || post.state === 'inbox' || (post.state === 'working' && !post.request_id)) {
            const before = (await up.posts(advertiser, identity)).map((item) => item.id);
            step(`Uploading ${label}.`);
            const mediaUrl = await up.stage(videoToGive(hook, file, ws, { seen, label }));
            signal?.throwIfAborted();
            step(`Publishing ${label} on TikTok.`);
            post = { state: 'sent', sent_at: new Date().toISOString(), request_id: null, post_id: null, item_id: null, url: null, error: null, before, published_at: null };
            launch.posts[hook] = post;
            save();
            const sent = await up.publish({ profile: settings.profile, caption: plan.caption ?? '', mediaUrl }).catch((error) => {
              if (error instanceof UploadPostError && undone(error)) delete launch.posts[hook];
              throw error;
            });
            Object.assign(post, { state: 'working', request_id: sent.request_id }, sent.result);
            save();
          }

          // TikTok takes the video in, processes it and then lists it: up to a quarter of an hour.
          for (let waited = 0; post.state === 'working' && post.request_id && waited < 90; waited += 1) {
            await sleep(pollMs, signal);
            Object.assign(post, await up.status(post.request_id));
            save();
          }
          if (post.state === 'working') throw new UserError(`TikTok is still processing ${label}. Launch again in a few minutes: it goes on from here.`);
          if (!['published', 'sent'].includes(post.state)) throw new UserError(`TikTok did not publish ${label}: ${post.error ?? 'no reason given'}`);
          post.published_at ??= new Date().toISOString();

          // The ad points at the post as the ad account sees it: wait until it shows up there. With its number known, for
          // that one alone; without it, for a new one that says what ours says. A new one that says something else is a
          // video of theirs that nobody chose, however alone it is.
          const [number, caption] = [numberOf(post), begins(plan.caption)];
          const ours = (item) => (number ? item.id === number : !(post.before ?? []).includes(item.id) && !Object.values(launch.posts).some((other) => other !== post && other.item_id === item.id) && (caption ? begins(item.text, 2200).startsWith(caption) : !item.text.trim()));
          let itemId = null;
          for (let tries = 0; !itemId && tries < 18; tries += 1) {
            itemId = (await up.posts(advertiser, identity)).find(ours)?.id ?? null;
            if (!itemId) await sleep(pollMs, signal);
          }
          const what = `${label[0].toUpperCase()}${label.slice(1)}`;
          if (!itemId && post.state === 'sent') throw new UserError(`${what} was sent to TikTok and nobody said whether it was published. Look at your TikTok account, then launch again in a few minutes.`);
          if (!itemId) throw new UserError(`${what} is published, but TikTok has not made it available to the ad account yet. Launch again in a few minutes: it goes on from here.`);
          Object.assign(post, { state: 'published', item_id: itemId });
          delete post.before;
          save();
        }

        // ---- the campaign, its one ad group, one ad per version: all paused
        const names = {
          campaign: `OpenAdStudio · ${launch.name} · ${launch.id}`,
          adgroup: `${settings.countries.join(' ')} · 18+ · ${smart ? `${counts.many} · ` : ''}${settings.daily_budget} ${adAccount.currency} a day · ${launch.id}`,
        };
        if (smart) {
          await buildSmart({ up, launch, settings, advertiser, names, aim, videos, again: retry, step, save, signal });
          return;
        }
        if (!launch.campaign?.id) {
          step('Creating the campaign, paused.');
          const id = await create(up, 'campaigns', advertiser, names.campaign, {}, () => up.createCampaign(advertiser, { name: names.campaign, goal: LAUNCH.goal, status: 'paused', idempotency_key: `openads-${launch.id}-campaign` }), { again: retry }).catch((error) => {
            throw fail('TikTok refused the campaign', error);
          });
          launch.campaign = { id, name: names.campaign };
          save();
        }
        if (!launch.adgroup?.id) {
          step('Creating the ad group, paused.');
          const end = addDays(accountDay(launch), settings.days);
          const starts = new Date();
          const ends = new Date(midnight(end, launch.account.timezone));
          const id = await create(up, 'adgroups', advertiser, names.adgroup, { campaign_id: launch.campaign.id }, () =>
            up.createAdgroup(advertiser, {
              campaign_id: launch.campaign.id,
              name: names.adgroup,
              goal: LAUNCH.goal,
              status: 'paused',
              budget: { amount: settings.daily_budget, type: 'daily' },
              targeting: { countries: settings.countries, age_min: 18, ...aim.targeting },
              // With its time: a date alone runs to the last second of that day, by UTC, a day more than was approved.
              schedule: { end_date: ends.toISOString() },
              idempotency_key: `openads-${launch.id}-adgroup`,
            }), { again: retry }
          ).catch((error) => {
            throw fail('TikTok refused the ad group', error);
          });
          launch.adgroup = { id, name: names.adgroup, end_date: end, starts_at: starts.toISOString(), ends_at: ends.toISOString(), ...(aim.shown ? { shown: aim.shown } : {}) };
          save();
        }
        for (const [index, hook] of settings.hooks.entries()) {
          signal?.throwIfAborted();
          if (launch.ads[hook]?.id) continue;
          step(`Creating ad ${index + 1} of ${settings.hooks.length}, paused.`);
          const video = videos.find((item) => item.hook === hook);
          const name = `${hook} · ${short(video?.show ?? video?.say ?? 'version', 60)} · ${launch.id}`;
          const url = taggedUrl(settings.landing_url, { pattern: launch.pattern_id, hook });
          // An ad-only post is the uploaded video, its cover and its own text; a public post's ad points at the post.
          const what = posting ? { post_id: launch.posts[hook].item_id } : { video_id: launch.creatives[hook].video_id, image_id: launch.creatives[hook].image_id, ad_text: settings.ad_text };
          // With a pixel the ad is tied to it: TikTok then counts what this version brings to the site.
          const tracked = settings.pixel_id ? { pixel_id: settings.pixel_id } : {};
          const make = (callToAction, label, suffix = '') => () =>
            up[label ? 'createLabelledAd' : 'createAd'](advertiser, { adgroup_id: launch.adgroup.id, name, goal: LAUNCH.goal, status: 'paused', ...identityFields(identity), ...what, ...tracked, landing_page_url: url, call_to_action: callToAction, idempotency_key: `openads-${launch.id}-ad-${hook}${label ? '-ai' : ''}${suffix}` });
          const filter = { adgroup_id: launch.adgroup.id };
          const asked = tiktokCallToAction(plan.call_to_action);
          const build = (label) =>
            create(up, 'ads', advertiser, name, filter, make(asked, label), { again: retry }).catch((error) => {
              // A button TikTok does not offer for this goal is no reason to stop: the plain one always exists.
              if (error instanceof UploadPostError && error.code === 'tiktok_ads_cta_unavailable' && asked !== 'LEARN_MORE') return create(up, 'ads', advertiser, name, filter, make('LEARN_MORE', label, '-b'));
              throw error;
            });
          // An ad with a pixel cannot be sent with the label (createLabelledAd): counting what it brings comes first.
          const ad = await labelledAd(video, build, !posting && !settings.pixel_id).catch((error) => {
            throw fail(`TikTok refused the ad of ${namedIn(video, index)}`, error);
          });
          // A public post was published with its label, and its ad shows that post.
          if (posting && isActed(video)) ad.ai_label = true;
          launch.ads[hook] = { ...ad, name, url, state: 'paused', note: null, ...tracked, ...shownAs(video) };
          save();
        }
      },
      { fetchImpl }
    );
  } catch (error) {
    if (retry || error.doubt) launch.doubt = true;
    launch.status = 'failed';
    launch.error = signal?.aborted ? 'Stopped.' : error instanceof UserError ? error.message : error instanceof UploadPostError ? adsProblem(error) : `It stopped with an error: ${short(error.message, 300)}`;
    save();
    if (error instanceof UploadPostError) throw new UserError(launch.error);
    throw error;
  }

  launch.status = 'paused';
  launch.step = 'Ready to turn on';
  delete launch.doubt;
  save();
  return launch;
}

const DELETED = 'It is no longer on TikTok.';

const statusOf = (ad) => `${ad?.secondary_status ?? ''} ${ad?.operation_status ?? ''}`.toUpperCase();
/** Whether it is this ad that TikTok turned down, and not the whole account. */
const isTurnedDown = (ad) => adState(ad).state === 'rejected' && !/PUNISH/.test(statusOf(ad));

/** How TikTok reports an ad, in one word and a note when something needs the user. */
export function adState(ad) {
  const status = statusOf(ad);
  if (/DELETE/.test(status)) return { state: 'deleted', note: DELETED };
  if (/PUNISH/.test(status)) return { state: 'rejected', note: 'TikTok has suspended the ad account. Open TikTok Ads Manager to see why.' };
  if (/AUDIT_DENY|REJECT/.test(status)) return { state: 'rejected', note: short(ad?.reject_reason ?? 'TikTok rejected this ad. Open it in TikTok Ads Manager to see why.', 300) };
  if (/AUDIT/.test(status)) return { state: 'in review', note: null };
  if (/BALANCE/.test(status)) return { state: 'out of budget', note: 'The ad account has no balance left.' };
  // A budget used up (AD_STATUS_CAMPAIGN_EXCEED, _ADGROUP_EXCEED, _BUDGET_EXCEED) is a day's here: the ad is on, and is
  // shown again tomorrow by itself. As every evening, it needs nobody.
  if (/DELIVERY_OK|EXCEED/.test(status)) return { state: 'running', note: null };
  if (/DONE|NOT_START/.test(status)) return { state: /NOT_START/.test(status) ? 'scheduled' : 'ended', note: null };
  if (/DISABLE|FROZEN/.test(status)) return { state: 'paused', note: null };
  return { state: short(String(ad?.secondary_status ?? 'unknown').replace(/^AD_STATUS_/, '').replace(/_/g, ' ').toLowerCase(), 40), note: null };
}

/**
 * Whether TikTok has a pixel on an ad: true, false, or null when its answer does not say. Only that much is kept:
 * TikTok writes the pixel as a number too long to survive being read here, so it is never used as an id.
 */
export function hasPixel(ad) {
  if (!ad || !('tracking_pixel_id' in ad)) return null;
  const value = ad.tracking_pixel_id;
  return typeof value === 'number' ? value > 0 : typeof value === 'string' && /^\d+$/.test(value) && !/^0+$/.test(value);
}

/**
 * What TikTok shows with an ad: its words and, by their ids in the ad account's library, its video and its cover. A Smart+
 * ad has them in lists; with more than one of a thing it does not say which, and neither does this.
 */
function runsWith(ad) {
  const one = (list) => (Array.isArray(list) && list.length === 1 ? list[0] : null);
  const film = ad?.creative_list ? one(ad.creative_list)?.creative_info : ad;
  const words = ad?.ad_text_list ? one(ad.ad_text_list)?.ad_text : ad?.ad_text;
  const id = (value) => (typeof value === 'string' && value ? value : null);
  return { text: typeof words === 'string' ? short(words, AD_TEXT_MAX) || null : null, video_id: id(film?.video_info?.video_id ?? film?.video_id), image_id: id(one(film?.image_info)?.web_uri ?? one(film?.image_ids)) };
}

/**
 * Whether TikTok marks an ad as made with AI: true, false, or null when its answer does not say. A Smart+ ad says it
 * inside its creatives.
 */
export function hasAiLabel(ad) {
  const [field, told] = Object.entries(AI_LABEL)[0];
  const said = [ad, ...(Array.isArray(ad?.creative_list) ? ad.creative_list.map((item) => item?.creative_info) : [])].map((item) => item?.[field]).filter(Boolean);
  return said.length ? said.every((value) => value === told) : null;
}

/**
 * The video a launched version runs with, kept with the launch as `launch/videos/<hook>.mp4` and its still as `.jpg`:
 * the copy made when it was launched, or the one put there by hand for a version OpenAdStudio did not make (its ad has
 * `own_video`). Null when it is not there.
 */
export function ownVideoFile(hook, ext, ws = currentWorkspace()) {
  if (!/^[a-z0-9-]{1,40}$/.test(hook) || !['mp4', 'jpg'].includes(ext)) return null;
  const file = join(launchDir(ws), 'videos', `${hook}.${ext}`);
  return kept(file) ? file : null;
}

/** Whether a launch is a Smart+ campaign, which looks for what the business counted when it was made. */
export const isSmart = (launch) => launch?.settings?.goal === 'signups';

/**
 * A version can run in a campaign of its own, with a budget of its own: TikTok will not take a second ad group with
 * its own budget in a Smart+ campaign ("Your budget mode must match the other ad groups in this campaign", 20 Dec
 * 2026). Such an ad carries `campaign_id`, `adgroup_id`, `daily_budget` and `days`; every other ad is in the
 * launch's own ad group. A launch without one reads as before.
 */
const inOwn = (ad) => Boolean(ad?.adgroup_id && ad?.campaign_id);
/**
 * The ads that another took the place of, because TikTok turned them down (`addAd`), each by a name no version has. They
 * are off for good, and what they had spent by then was spent.
 */
const replacedIn = (launch) => (launch?.replaced ?? []).map((ad) => [`${ad.hook}_${ad.round ?? 1}`, ad]);
/** Every ad TikTok has of a launch, those among them: `[name, ad]`. */
export const everyAd = (launch) => [...Object.entries(launch?.ads ?? {}), ...replacedIn(launch)].filter(([, ad]) => ad?.id);
// One ad per ad group of its own: two ads in it share its budget.
const ownCampaign = (launch) => [...new Map(Object.values(launch?.ads ?? {}).filter(inOwn).map((ad) => [String(ad.adgroup_id), ad])).values()];
const distinct = (ids) => [...new Set(ids.filter(Boolean).map(String))];
/**
 * When an ad group ends, in milliseconds: what TikTok last said (`ends_at`, on the ad of a version in a campaign of its
 * own), else the first minute, in the ad account, of the day it was made to end on (`end_date`). NaN when nobody knows,
 * or when it runs until it is stopped (`ends_at: null`).
 */
const endOf = (group, zone) => (group?.ends_at !== undefined ? Date.parse(group.ends_at ?? '') : group?.end_date ? midnight(group.end_date, zone) : Number.NaN);
const zoneOf = (launch) => launch?.account?.timezone;
/**
 * The ad group kept on `at` (an ad in a campaign of its own, or the launch's own `adgroup`): its campaign, its budget a
 * day, its days, and when it starts and ends. `endless`: TikTok says it runs until it is stopped.
 */
const groupAt = (launch, at, { id, campaign, daily, days }) => ({ id, campaign, daily: Number(daily) || 0, days: Number(days) || 0, starts: Date.parse(at?.starts_at ?? ''), ends: endOf(at, zoneOf(launch)), endless: at?.ends_at === null });
const ownGroup = (launch) => groupAt(launch, launch?.adgroup, { id: launch?.adgroup?.id, campaign: launch?.campaign?.id, daily: launch?.settings?.daily_budget, days: launch?.adgroup?.days ?? launch?.settings?.days });
/** The ad group one ad runs in. The launch's own has the budget TikTok says it has now, when it is another. */
const groupOf = (launch, ad) => (inOwn(ad) ? groupAt(launch, ad, { id: ad.adgroup_id, campaign: ad.campaign_id, daily: ad.daily_budget, days: ad.days }) : { ...ownGroup(launch), ...(launch?.adgroup?.daily_budget > 0 ? { daily: launch.adgroup.daily_budget } : {}) });
/** The ad groups of a launch, its own first. */
const groupsOf = (launch) => [ownGroup(launch), ...ownCampaign(launch).map((ad) => groupOf(launch, ad))];
/** Every ad group of a launch, its own first. */
export const adgroupIds = (launch) => distinct([...groupsOf(launch).map((group) => group.id), ...replacedIn(launch).map(([, ad]) => ad.adgroup_id)]);
/** Every campaign of a launch, its own first. */
export const campaignIds = (launch) => distinct(groupsOf(launch).map((group) => group.campaign));
const money = (value) => Math.round(value * 100) / 100;
/** The most a launch may spend: each of its ad groups for its days. */
export const ceilingOf = (launch) => money(groupsOf(launch).reduce((sum, group) => sum + group.daily * group.days, 0));

/**
 * What TikTok says of an ad group, written on the launch: when it runs and, for a version in a campaign of its own, its
 * budget a day and its days. The owner may change them in TikTok Ads Manager, and the page adds them up.
 */
function readGroup(launch, group) {
  const id = String(group?.adgroup_id ?? '');
  // TikTok writes the time in UTC, as '2026-12-24 00:00:00'; one that runs until it is stopped carries a date far away.
  const time = (value) => Date.parse(`${String(value ?? '').replace(' ', 'T')}Z`);
  const start = time(group?.schedule_start_time);
  const endless = group?.schedule_type === 'SCHEDULE_FROM_NOW';
  const end = endless ? Number.NaN : time(group?.schedule_end_time);
  const budget = group?.budget_mode === 'BUDGET_MODE_DAY' && Number(group.budget) > 0 ? Number(group.budget) : null;
  const dated = (at) => {
    if (!Number.isNaN(start)) at.starts_at = new Date(start).toISOString();
    // An answer that does not say leaves the end on file.
    if (endless || !Number.isNaN(end)) at.ends_at = endless ? null : new Date(end).toISOString();
  };
  if (id && id === String(launch.adgroup?.id)) {
    dated(launch.adgroup);
    // What was approved for the test stays in its settings; what it can spend from now on is what TikTok says.
    if (budget && budget !== launch.settings.daily_budget) launch.adgroup.daily_budget = budget;
    else if (budget) delete launch.adgroup.daily_budget;
  }
  for (const ad of Object.values(launch.ads).filter((item) => item?.campaign_id && String(item.adgroup_id) === id)) {
    dated(ad);
    if (end > start) ad.days = Math.ceil((end - start) / DAY_MS);
    if (budget) ad.daily_budget = budget;
  }
}

// ---------------------------------------------------------- one ad at a time

/** For how long after an ad is turned on or off TikTok may still say what it was before. */
const SETTLE_MS = 15 * 60_000;
/** How many days "more days" gives when nobody says how many. */
const MORE_DAYS = 3;
/** The standings of an ad that spends, or will by itself; and of one that is on, with or without money to spend. */
const SPENDS = new Set(['running', 'scheduled', 'review']);
const isOn = (standing) => SPENDS.has(standing) || standing === 'broke';

/**
 * How one ad stands now: `running`, `scheduled`, `review` (TikTok looks at it, or has not said yet that it was turned
 * on), `off`, `over` (its days have passed, whatever was last read, or TikTok no longer has it), `rejected` or `broke`
 * (no money to spend).
 */
export function standingOf(launch, ad, now = Date.now()) {
  const { ends } = groupOf(launch, ad);
  const said = ad?.state ?? 'paused';
  if (ends <= now || said === 'deleted' || (said === 'ended' && !(ends > now))) return 'over';
  if (said === 'rejected') return 'rejected';
  if (launch.status !== 'live' || ad?.off) return 'off';
  if (said === 'paused' || said === 'ended') {
    // Just turned on or given days, TikTok can still say what it was for a while; read again well after that, somebody
    // paused it there.
    const read = Date.parse(launch.checked_at ?? '') - Date.parse(ad?.on_at ?? launch.live_since ?? '');
    return read > SETTLE_MS ? 'off' : 'review';
  }
  if (said === 'out of budget') return 'broke';
  // A word of TikTok's that is not known here may be of an ad that is on, but it is not "running".
  return ['running', 'scheduled'].includes(said) ? said : 'review';
}

/**
 * Whether the ads of a launch, or of the record of another network, read as off and nobody has asked for `ms` whether
 * they are: somebody may have turned one on in the network's own pages, and of ones that came from a computer nothing is
 * known until it is asked from here. Only in the web version. Once their days are over there is nothing to ask.
 */
export function restsUnread(record, ms) {
  const ads = Object.values(record?.ads ?? {}).filter((ad) => ad?.id);
  const asked = Date.parse(record?.checked_at ?? '');
  if (!cloud() || !ads.length || ads.some((ad) => isOn(standingOf(record, ad)))) return false;
  if (ads.every((ad) => standingOf(record, ad) === 'over') && !(record.brought && Number.isNaN(asked))) return false;
  return !(Date.now() - asked < ms);
}

/** Whether nothing of a launch is on, nor will be by itself. An ad TikTok rejected may still pass, until it is turned off. */
const quiet = (launch, now = Date.now()) => Object.values(launch.ads).every((ad) => ad.off || ['off', 'over'].includes(standingOf(launch, ad, now)));
/**
 * Whether the ads of a launch may be on. One whose ads were all over when they were last read ended by itself, whatever
 * its status; over since then, they may have been given more days in TikTok Ads Manager.
 */
const mayRun = (launch) => launch.status === 'live' && !quiet(launch, Date.parse(launch.checked_at ?? ''));

/** The ads of a launch that `same` says go with one of them, without it. */
const others = (launch, hook, same) => Object.keys(launch.ads).filter((other) => other !== hook && launch.ads[other]?.id && same(groupOf(launch, launch.ads[other]), groupOf(launch, launch.ads[hook])));
const inGroup = (launch, hook) => others(launch, hook, (one, other) => String(one.id) === String(other.id));
const inCampaign = (launch, hook) => others(launch, hook, (one, other) => String(one.campaign) === String(other.campaign));

/** The days of the ad account from now until an ad group ends, today counted whole. Null when it has no end. */
function daysLeft(launch, group, now) {
  if (group.endless) return null;
  // TikTok was never asked: the days it was made for.
  if (Number.isNaN(group.ends)) return group.days;
  const from = Math.max(now, group.starts || 0);
  return group.ends <= from ? 0 : dayNumber(zoneOf(launch), group.ends - 1) - dayNumber(zoneOf(launch), from) + 1;
}

/**
 * The budgets nothing would use any more if an ad is turned off, or several (`hooks`): none for one that is not on, or
 * while another that stays on uses the same one. A budget two of them share is there once.
 */
function freedBy(launch, hooks, now) {
  const off = [hooks].flat();
  const spends = (hook) => Boolean(launch.ads[hook]?.id) && SPENDS.has(standingOf(launch, launch.ads[hook], now));
  const freed = off.filter((hook) => spends(hook) && !inGroup(launch, hook).some((other) => !off.includes(other) && spends(other)));
  return [...new Map(freed.map((hook) => groupOf(launch, launch.ads[hook])).map((group) => [String(group.id), group])).values()];
}
/** The most that may still be spent on an ad, or on several: today, its last day and every day between them, each whole. */
export const aheadOf = (launch, hooks, now = Date.now()) => money(freedBy(launch, hooks, now).reduce((sum, group) => sum + group.daily * (daysLeft(launch, group, now) ?? group.days), 0));
/**
 * About what turning them off saves. Not the most they may spend: at half past nine at night most of today's budget is
 * gone, and the last day may be an hour long, so it goes by the hours that are left.
 */
export const savedBy = (launch, hooks, now = Date.now()) =>
  money(freedBy(launch, hooks, now).reduce((sum, group) => sum + group.daily * (group.endless || Number.isNaN(group.ends) ? group.days : (group.ends - Math.max(now, group.starts || 0)) / DAY_MS), 0));

/**
 * Every budget a day of a launch, for whoever adds up what they come to (budget.mjs): `{ launch, id, hooks, daily, on,
 * since, off_at, last_off_at, ends }`. The ads that share one have it once. Times are milliseconds, null when they are not
 * known; one that is on with no `ends` runs until somebody stops it. An ad with no money to spend counts as on: it goes on
 * by itself when there is some. One that TikTok turned down ran until then at the latest, also when another took its place;
 * one turned off there, until it was seen to be off; and one that nobody turned off, until its days were over.
 */
export function budgetsOf(launch, now = Date.now()) {
  const groups = new Map();
  const at = (value) => (Number.isFinite(Date.parse(value ?? '')) ? Date.parse(value) : null);
  const least = (...times) => times.filter((time) => time !== null).sort((a, b) => a - b)[0] ?? null;
  const most = (...times) => times.filter((time) => time !== null).sort((a, b) => b - a)[0] ?? null;
  for (const [hook, ad] of everyAd(launch)) {
    const group = groupOf(launch, ad);
    const id = String(group.id);
    const one = groups.get(id) ?? { launch: launch.id, id, hooks: [], daily: group.daily, on: false, since: null, off_at: null, last_off_at: null, ends: Number.isNaN(group.ends) ? null : group.ends };
    groups.set(id, one);
    one.hooks.push(hook);
    // Of two that share it, the one read last may be the only one that knows of its new days.
    one.ends = one.ends === null || Number.isNaN(group.ends) ? null : Math.max(one.ends, group.ends);
    const on = isOn(standingOf(launch, ad, now));
    // One made to start at midnight is on before that, and spends nothing.
    const began = most(group.starts || null, at(ad.on_at) ?? at(launch.live_since));
    one.since = least(one.since, began);
    one.off_at = most(one.off_at, on ? null : (least(at(ad.off_at), at(ad.seen_off), at(ad.refused?.at)) ?? (group.ends <= now ? group.ends : null)));
    one.last_off_at = most(one.last_off_at, at(ad.last_off_at));
    one.on ||= on;
  }
  return [...groups.values()];
}

/** Whether TikTok turned an ad down and has not taken it since. Off, or with its days over, it still is. */
const isRefused = (ad) => Boolean(ad?.id && ad.refused);
export const isRefusedIn = (launch, hook) => Object.hasOwn(launch?.ads ?? {}, hook) && isRefused(launch.ads[hook]);
/** Why TikTok turned an ad down and what it suggests, in its own words. Null when it said neither. */
export const refusalOf = (ad) => [ad?.refused?.why, ad?.refused?.fix && `TikTok suggests: ${ad.refused.fix}`].filter(Boolean).join(' ') || null;
/** The end of a sentence that says TikTok turned an ad down. */
const refusedFor = (ad) => (refusalOf(ad) ? `: ${refusalOf(ad)}` : '. Open it in TikTok Ads Manager to see why.');

/** Whether an ad went in with this very finished video. On the web it is known by what is in its file, too. */
export const isSameVideo = (launch, hook, video) => Boolean(video) && videoId(video) === videoOf(launch, hook) && (!cloud() || (Boolean(video.sha256) && launch.creatives?.[hook]?.sha256 === video.sha256));

/**
 * Stops an ad that TikTok turned down from going in again as it was: it would say the same. `video` is the finished one
 * there is now of that version, `text` and `page` what it would say and open.
 */
export function changedSince({ launch, hook, video, text, page }) {
  if (!isRefusedIn(launch, hook)) return;
  const ad = launch.ads[hook];
  if (!isSameVideo(launch, hook, video) || text !== (ad.text ?? launch.settings.ad_text) || (ad.url && pageOf(page) !== pageOf(ad.url))) return;
  throw new UserError(`TikTok turned down this same ad${refusedFor(ad)} Change what it objects to first: the words beside the video, the page it opens and the finish of a film cost nothing.`);
}

/** An ad by the name the pages give it. */
const nameOf = (launch, hook) => launch.ads[hook]?.label || `Version ${launch.settings.hooks.indexOf(hook) + 1}`;
const isoOf = (at) => (Number.isNaN(at) ? null : new Date(at).toISOString());
const NO_END = 'has no end on TikTok. Give it one in TikTok Ads Manager, then read the ads again.';

/**
 * Refuses to put money on ads that came with a business from a computer (`brought`, cloud/bring.mjs asBrought): the page,
 * the words and the currency they would be asked with are what a file says, and TikTok may have others. They are read and
 * turned off like any other, and their videos go into a new campaign, which is made here.
 */
export function notFromHere(launch, manager = 'TikTok Ads Manager') {
  if (launch?.brought) throw new UserError(`These ads came from a computer, so they cannot be turned on or given money from here. Do it in ${manager}, or run them again from here, in a new campaign.`);
}

/**
 * Turning on one ad that is off, or more days for one that runs: `{ hook, days, daily, currency, amount, ends_at }`.
 * `days: 0` is the days it has left; more than that are given from today, or from its end when that is later. `days`
 * comes back as it was asked, so an offer can be asked for again as it is. `amount` is the most it adds from now.
 * Throws a UserError that says why when it cannot be done.
 */
export function offerOn({ launch, hook, days = 0, now = Date.now() }) {
  const ad = Object.hasOwn(launch?.ads ?? {}, hook) ? launch.ads[hook] : null;
  if (!ad?.id) throw new UserError('That ad is not one of these.');
  notFromHere(launch);
  if (!Number.isInteger(days) || days < 0 || days > LAUNCH.maxDays) throw new UserError(`Give it between 1 and ${LAUNCH.maxDays} days.`);
  const name = nameOf(launch, hook);
  const standing = standingOf(launch, ad, now);
  if (standing === 'rejected' || isRefused(ad)) throw new UserError(`TikTok rejected ${name}${refusedFor(ad)}`);
  if (standing === 'broke') throw new UserError(`${name} has no money to spend: the ad account is empty. Look at it in TikTok Ads Manager first.`);
  if (ad.state === 'deleted') throw new UserError(`${name} is no longer on TikTok.`);
  if (standing === 'over' && ad.closed) throw new UserError(`TikTok gave ${name} no more days once its own were over.`);
  const group = groupOf(launch, ad);
  if (!(group.daily > 0)) throw new UserError(`OpenAdStudio does not know what ${name} spends a day. Read the ads again first.`);
  const zone = zoneOf(launch);
  const on = SPENDS.has(standing);
  const left = daysLeft(launch, group, now);
  const offer = (amount, ends) => ({ hook, days, daily: group.daily, currency: launch.account?.currency ?? '', amount: money(amount), ends_at: isoOf(ends) });
  if (!days) {
    if (on) throw new UserError(`${name} is on already.`);
    if (standing === 'over') throw new UserError(`The days of ${name} are over. Say how many more to give it.`);
    if (left === null) throw new UserError(`${name} ${NO_END}`);
    // Beside another that runs it takes from the same budget: nothing is added.
    const shared = inGroup(launch, hook).some((other) => SPENDS.has(standingOf(launch, launch.ads[other], now)));
    return offer(shared ? 0 : group.daily * left, group.ends);
  }
  if (!isSmart(launch)) throw new UserError(`OpenAdStudio gives more days only to ads that look for ${countedBy(launch).many}. Do it in TikTok Ads Manager.`);
  // The days are the ad group's: all of its ads that are on would get them, so it has to be the only one.
  const beside = inGroup(launch, hook).filter((other) => isOn(standingOf(launch, launch.ads[other], now)));
  if (beside.length) throw new UserError(`${name} shares its budget and its days with ${beside.map((other) => nameOf(launch, other)).join(' and ')}. Turn ${beside.length > 1 ? 'those' : 'that one'} off first, and it can have more days.`);
  if (on && Number.isNaN(group.ends)) throw new UserError(`${name} ${NO_END}`);
  const from = group.ends > now ? group.ends : now;
  const ends = midnight(addDays(dayIn(zone, from), days), zone);
  // One that runs has its other days approved already.
  return offer(group.daily * (on ? days : daysLeft(launch, { ...group, endless: false, ends }, now)), ends);
}

/**
 * Turning on every ad that is ready or was paused with the rest: `{ hooks, days: 0, daily, currency, amount, ends_at }`.
 * One turned off by itself stays off, and so does one whose days are over. Throws a UserError when none is left.
 */
export function offerAll(launch, now = Date.now()) {
  if (!Object.keys(launch?.ads ?? {}).length) throw new UserError('Prepare the ads first.');
  notFromHere(launch);
  if (launch.status === 'live' && !quiet(launch)) throw new UserError('The ads are on already.');
  const hooks = Object.keys(launch.ads).filter((hook) => launch.ads[hook]?.id && launch.ads[hook].off !== true && !isRefused(launch.ads[hook]) && standingOf(launch, launch.ads[hook], now) === 'off');
  const all = groupsOf(launch);
  if (!hooks.length) {
    if (!all.every((group) => group.ends <= now)) throw new UserError('No ad is left to turn on with the rest: each was turned off by itself, is over or was rejected. Turn on the one you want.');
    const last = dayIn(zoneOf(launch), Math.max(...all.map((group) => group.ends)));
    throw new UserError(`${all.length > 1 ? 'These ads were' : 'This ad group was'} set to end on ${last}. Prepare the ads again to give the test its full run.`);
  }
  const groups = [...new Map(hooks.map((hook) => groupOf(launch, launch.ads[hook])).map((group) => [String(group.id), group])).values()];
  if (groups.some((group) => group.endless)) throw new UserError(`${nameOf(launch, hooks.find((hook) => groupOf(launch, launch.ads[hook]).endless))} ${NO_END}`);
  const sum = (of) => money(groups.reduce((total, group) => total + of(group), 0));
  return { hooks, days: 0, daily: sum((group) => group.daily), currency: launch.account?.currency ?? '', amount: sum((group) => group.daily * daysLeft(launch, group, now)), ends_at: isoOf(Math.max(...groups.map((group) => group.ends))) };
}

/** What was begun of an ad that `addAd` puts in, and not ended: of the one there is or, once TikTok turned that one down, of the one that takes its place. */
function goingOn(launch, hook) {
  const [ad, begun] = [launch.ads, launch.adding].map((map) => (Object.hasOwn(map ?? {}, hook) ? map[hook] : null));
  return begun && (begun.instead_of ?? null) === (isRefused(ad) ? ad.id : null) ? begun : null;
}

/**
 * Putting one more video beside the ads of a launch that runs, or ran, in a campaign of its own for `days` whole days
 * from today, or from the next midnight of the ad account (`later`, with `starts_at`): `{ hook, days, daily, currency,
 * amount, ends_at }`. Throws a UserError when it cannot be done.
 */
export function offerAdd({ launch, hook, days = 2, daily = null, later = false, now = Date.now() }) {
  if (!launch?.live_since || !launch.adgroup?.id || !Object.keys(launch.ads ?? {}).length) throw new UserError('No ad has run yet. Prepare the ads with this one among them.');
  notFromHere(launch);
  if (!isSmart(launch)) throw new UserError(`These ads look for clicks. OpenAdStudio adds one beside others only when they look for ${countedBy(launch).many}.`);
  if (typeof hook !== 'string' || !/^[a-z0-9-]{1,40}$/.test(hook)) throw new UserError('Choose which video to add.');
  // One that stopped halfway goes on, with the budget its ad group was made with.
  const ad = ofIts(launch.ads, hook);
  const begun = goingOn(launch, hook);
  // One that TikTok turned down goes in again, changed, as a new ad (`changedSince`).
  if (ad && !isRefused(ad) && (!begun || isOn(standingOf(launch, ad, now)))) throw new UserError(`${nameOf(launch, hook)} is one of these ads already.`);
  const { settings, problems } = normalizeSettings({ ...launch.settings, landing_url: withoutLogin(launch.settings.landing_url), days, daily_budget: begun?.daily_budget ?? daily ?? launch.settings.daily_budget, hooks: [hook], ad_text: 'x' }, { videos: [{ hook }], currency: launch.account?.currency });
  if (problems.length) throw new UserError(problems[0]);
  const zone = zoneOf(launch);
  const from = addDays(dayIn(zone, now), later ? 1 : 0);
  return { hook, days: settings.days, daily: settings.daily_budget, currency: launch.account?.currency ?? '', amount: ceiling(settings), ...(later ? { starts_at: isoOf(midnight(from, zone)) } : {}), ends_at: isoOf(midnight(addDays(from, settings.days), zone)) };
}

/** An offer, or null when it cannot be made: the page draws nothing for it. */
function attempt(offer) {
  try {
    return offer();
  } catch (error) {
    if (error instanceof UserError) return null;
    throw error;
  }
}

/** How one ad stands, what it may spend a day and when it ends. */
export function standOf(launch, hook, now = Date.now()) {
  const group = groupOf(launch, launch.ads[hook]);
  return { standing: standingOf(launch, launch.ads[hook], now), daily: group.daily, ends_at: isoOf(group.ends) };
}

/** One ad for the page and the agents: how it stands, what is ahead of it, and what it takes to turn it on or give it more days. */
function adNow(launch, hook) {
  const { standing, daily, ends_at } = standOf(launch, hook);
  return {
    standing,
    ahead: aheadOf(launch, hook),
    daily,
    ends_at,
    on: isOn(standing) ? null : attempt(() => offerOn({ launch, hook, days: standing === 'over' ? MORE_DAYS : 0 })),
    more: SPENDS.has(standing) ? attempt(() => offerOn({ launch, hook, days: MORE_DAYS })) : null,
  };
}

/** The calls that switch a launch's objects on and off: Smart+ has its own. */
const levels = (up, launch) => (isSmart(launch) ? up.smart : up);

function prepared(ws) {
  const launch = readLaunch(ws);
  if (!launch?.campaign?.id || !launch.adgroup?.id || !Object.keys(launch.ads).length) throw new UserError('Prepare the ads first.');
  return launch;
}

/** Asks TikTok, through Upload-Post. What it did not do is said in words, and then what that leaves the owner with (`after`). */
async function onAds(what, fn, fetchImpl, after = '') {
  try {
    return await withUploadPost(fn, { fetchImpl });
  } catch (error) {
    if (error instanceof UploadPostError) throw new UserError(`${what}: ${after ? `${sentence(adsProblem(error))} ${after}` : adsProblem(error)}`);
    throw error;
  }
}
const sentence = (text) => (/[.!?]$/.test(text) ? text : `${text}.`);
const listed = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);

/** Nothing is spent on another amount than the one the user said yes to. */
function agree(approved, amount) {
  if (!Number.isFinite(approved) || Math.abs(approved - amount) > 0.005) throw new UserError('The amount changed. Read it again and confirm.');
}

/**
 * Turning on and turning off, one at a time and whole, from what is read to what is written: sent together, they would
 * reach TikTok in either order. Whoever is turning on sees a "turn off" that waits before each step (`sinceNow`) and
 * leaves that ad alone.
 */
let turn = Promise.resolve();
function inTurn(change) {
  const mine = turn.then(change);
  turn = mine.catch(() => {});
  return mine;
}

/**
 * What was turned off, counted as it is asked: whoever is turning ads on looks before each step whether that ad (or all
 * of them, `*`) was turned off since it began, and leaves it alone.
 */
const stops = new Map();
const stop = (ws, hook = '*') => stops.set(`${ws}/${hook}`, (stops.get(`${ws}/${hook}`) ?? 0) + 1);
function sinceNow(ws) {
  const before = new Map(stops);
  return (hook) => ['*', hook].some((one) => stops.get(`${ws}/${one}`) !== before.get(`${ws}/${one}`));
}

const STOPPED = 'It was turned off while it was being turned on, so it stays off.';
const GONE = 'The launch changed meanwhile. Read the ads again.';

/**
 * A yes is to the launch it was read on: `shown` is its id, which stands for its videos, words, page and countries, since
 * none of them changes on TikTok for one id. An agent may prepare another without a yes, and at the same price.
 */
const OTHERS = 'Other ads were prepared since you were asked. Look at them first.';
export const isAnother = (error) => error === OTHERS;
function sameLaunch(launch, shown) {
  if (shown && launch?.id !== shown) throw new UserError(OTHERS);
}

/**
 * Writes on the launch that an ad is off: by itself (`true`), so turning on the rest leaves it alone, or with the rest
 * (`'all'`), so it comes back with them as it was.
 */
const markOff = (ad, how = true) => Object.assign(ad, { off: how, off_at: new Date().toISOString(), ...(how === 'all' || ad.state === 'rejected' ? {} : { state: 'paused' }) });
/** Writes on the launch that an ad was turned on. TikTok looks at it again before it says it runs. */
function markOn(launch, hook) {
  const ad = launch.ads[hook];
  // Until when it ran before: what it spent that day may not be in TikTok's numbers yet (budget.mjs). One just made never ran.
  const { ends } = groupOf(launch, ad);
  const until = [ad.off_at, ad.seen_off].filter(Boolean).sort()[0] ?? (ends <= Date.now() ? isoOf(ends) : null);
  if (until && (ad.on_at || !launch.adding?.[hook])) ad.last_off_at = until;
  delete ad.off;
  delete ad.off_at;
  delete ad.seen_off;
  ad.on_at = new Date().toISOString();
  if (['paused', 'ended'].includes(ad.state ?? 'paused')) ad.state = 'in review';
}
/** The launch has these ads on. The rest of one that was paused stay off, as the rest they are. */
function markLive(launch, hooks) {
  if (launch.status !== 'live') for (const [hook, ad] of Object.entries(launch.ads)) if (!ad.off && !hooks.includes(hook)) markOff(ad, 'all');
  Object.assign(launch, { status: 'live', live_since: launch.live_since ?? new Date().toISOString(), step: 'Running', error: null });
}
/** With the last of its ads off a launch is paused. With every one of them over nobody paused it: it ended. */
function markPaused(launch) {
  const ended = Object.values(launch.ads).every((ad) => standingOf(launch, ad) === 'over');
  if (launch.status === 'live' && quiet(launch) && !ended) Object.assign(launch, { status: 'paused', step: 'Paused' });
}

/** What another change may have done to an ad while TikTok was being asked about it. */
const touched = (ad) => JSON.stringify([ad?.id, ad?.off, ad?.off_at, ad?.on_at, ad?.ends_at]);

/** Writes what TikTok said of the ad groups, except for one whose days were changed since it was asked (`before`). */
function writeGroups(launch, before, groups) {
  const ends = (one, id) => (String(one.adgroup?.id) === id ? one.adgroup.ends_at : Object.values(one.ads).find((ad) => String(ad.adgroup_id) === id)?.ends_at);
  for (const group of groups) {
    const id = String(group?.adgroup_id ?? '');
    if (ends(launch, id) === ends(before, id)) readGroup(launch, group);
  }
}

/** The days of the ad account of a launch from before they were asked for, or nothing when they are known or it cannot say. */
async function readZone(up, launch) {
  if (launch.account && 'timezone' in launch.account) return {};
  const accounts = await up.adAccounts().catch((error) => {
    if (error instanceof UploadPostError) return [];
    throw error;
  });
  const mine = accounts.find((item) => item.id === launch.account?.id);
  return mine ? { timezone: mine.timezone ?? null } : {};
}

/** The ads of a launch as TikTok has them. */
async function listAds(up, launch) {
  const account = launch.account.id;
  if (isSmart(launch)) return up.smart.list('ads', account, { adgroup_ids: adgroupIds(launch) });
  const all = [];
  for (const id of adgroupIds(launch)) all.push(...(await up.list('ads', account, { adgroup_id: id })));
  return all;
}
/** How often TikTok is asked again why it turned an ad down, while it does not say. */
const WHY_MS = 60 * 60_000;
/**
 * The same, and why TikTok turned down the ones it did (`told`, by the id of the ad): whoever runs the ads can put most of
 * it right without waiting for the owner to look for it in TikTok Ads Manager. Known once, it is not asked again.
 */
async function adsAndWhy(up, launch) {
  const ads = await listAds(up, launch);
  const told = {};
  for (const { id, refused } of Object.values(launch.ads)) {
    if (!id || refused?.why || Date.now() - Date.parse(refused?.asked_at ?? '') < WHY_MS || Object.keys(told).length > 4) continue;
    const found = ads.find((item) => String(item?.smart_plus_ad_id ?? item?.ad_id) === id);
    if (!found || !isTurnedDown(found)) continue;
    told[id] = await up.whyRefused(launch.account.id, { id, smart: isSmart(launch) }).catch((error) => {
      // That it was turned down is worth knowing without the reason.
      if (error instanceof UploadPostError) return {};
      throw error;
    });
  }
  return { ads, told };
}
/** Its ad groups, with the dates and the budgets they have now. */
async function listGroups(up, launch) {
  const account = launch.account.id;
  if (isSmart(launch)) return up.smart.list('adgroups', account, { adgroup_ids: adgroupIds(launch) });
  const all = [];
  for (const id of campaignIds(launch)) all.push(...(await up.list('adgroups', account, { campaign_id: id })));
  return all;
}

/**
 * The launch with the dates, the budgets and the ads TikTok has now. Read just before money is agreed: the owner may have
 * changed them in TikTok Ads Manager, and what was approved here would then buy something else. An ad turned off there
 * leaves its budget to the ones that share it. `about(launch)` are the ads the money is for: when TikTok says nothing of
 * the ad group of one, what is on file may be old, and no money goes by it.
 */
async function reread(up, launch, ws, about) {
  const before = readLaunch(ws);
  if (before?.id !== launch.id) throw new UserError(GONE);
  const asked = new Date().toISOString();
  const [zone, groups] = [await readZone(up, before), await listGroups(up, before)];
  // With none of them on here there is nobody to share a budget with.
  const ads = before.status === 'live' ? await listAds(up, before) : null;
  const read = changeLaunch(ws, (now) => {
    if (now.id !== before.id) throw new UserError(GONE);
    if (ads) return void writeRead(now, before, { asked, zone, ads, groups });
    writeGroups(now, before, groups);
    Object.assign(now.account, zone);
  });
  const unsaid = about(read).filter((hook) => !groups.some((group) => String(group?.adgroup_id) === String(groupOf(read, read.ads[hook]).id)));
  if (unsaid.length) throw new UserError(`TikTok did not say what ${listed(unsaid.map((hook) => nameOf(read, hook)))} may spend now, so nothing was turned on and no days were added. Try again in a minute.`);
  return read;
}

/** Where the dates of an ad are kept: on itself in a campaign of its own, else on the launch's ad group. */
const datesOf = (launch, hook) => (inOwn(launch.ads[hook]) ? launch.ads[hook] : launch.adgroup);

/** Every place where the dates of an ad's budget are kept: the ones that share it have them too. */
const allDatesOf = (launch, hook) => [hook, ...inGroup(launch, hook)].map((one) => [one, datesOf(launch, one)]);

/** Writes on the launch the end an ad was given, and the days that makes. */
function writeEnd(launch, hook, ends_at) {
  for (const [, at] of allDatesOf(launch, hook)) {
    const [start, end] = [Date.parse(at.starts_at), Date.parse(ends_at)];
    Object.assign(at, { ends_at }, start < end ? { days: Math.ceil((end - start) / DAY_MS) } : {});
  }
}

/**
 * Gives the ad group of an ad another end on TikTok. An answer that leaves it in doubt is settled by reading it: taken for
 * a no, the same days would be bought again. When that has no answer either, the error says so (`maybe`).
 */
async function setEnd(up, launch, hook, ends_at) {
  const { id } = groupOf(launch, launch.ads[hook]);
  const end = utcStamp(new Date(ends_at));
  try {
    await up.smart.updateAdgroup(launch.account.id, id, { schedule_type: 'SCHEDULE_START_END', schedule_end_time: end });
  } catch (error) {
    if (!(error instanceof UploadPostError) || undone(error)) throw error;
    const [group] = await up.smart.list('adgroups', launch.account.id, { adgroup_ids: [id] }).catch((again) => {
      if (again instanceof UploadPostError) return [];
      throw again;
    });
    if (!group) throw Object.assign(new UserError(`TikTok did not answer, so ${nameOf(launch, hook)} may have the new days. Read the ads again before giving it more.`), { maybe: true });
    if (group.schedule_end_time !== end) throw error;
  }
}

/** What turns one ad off and leaves the others alone: its campaign when it has it for itself, the ad when it does not. */
const switchOf = (launch, hook) => (inCampaign(launch, hook).length ? ['ad', launch.ads[hook].id] : ['campaign', groupOf(launch, launch.ads[hook]).campaign]);

/**
 * Pauses one object of a launch, and answers what that makes of its ads. One that is no longer on TikTok spends nothing:
 * it is as good as paused.
 */
const rest = (up, launch, level, id) =>
  levels(up, launch).pause(level, id, launch.account.id).then(() => ({}), (error) => {
    if (error instanceof UploadPostError && error.status === 404 && /not found in this ad account/.test(error.message)) return { state: 'deleted', note: DELETED };
    throw error;
  });

/**
 * Turns on ads of one campaign, from the inside out, so nothing runs half set up; with `ends_at`, the only one there is
 * gets that end first. The others in that campaign that are not on are paused by themselves before: the campaign would
 * wake them too. `all`: they are being turned on with the rest of the launch.
 *
 * They are written as on before TikTok is asked, and as off again only once TikTok says they are: with an answer that
 * never comes, or OpenAdStudio closed halfway, an ad that spends never reads as off. Called inside a turn.
 */
async function switchOn(up, launch, hooks, stopped, ws, { ends_at = null, all = false } = {}) {
  if (hooks.every(stopped)) throw new UserError(STOPPED);
  // With every ad over nothing was on, as in a launch that is paused.
  const live = launch.status === 'live' && !quiet(launch);
  const write = (fn) =>
    changeLaunch(ws, (now) => {
      if (now.id !== launch.id || !hooks.every((hook) => now.ads[hook])) throw new UserError(GONE);
      fn(now);
    });
  const asleep = inCampaign(launch, hooks[0]).filter((other) => !hooks.includes(other) && ['off', 'over'].includes(standingOf(launch, launch.ads[other])));
  for (const other of asleep) await rest(up, launch, 'ad', launch.ads[other].id);
  // With more days for the budget they share, one whose days were over would read as on.
  const over = ends_at ? asleep.filter((other) => !launch.ads[other].off && launch.ads[other].state !== 'deleted') : [];
  write((now) => {
    for (const other of over) if (now.ads[other]) markOff(now.ads[other]);
    for (const hook of hooks) markOn(now, hook);
    if (ends_at) writeEnd(now, hooks[0], ends_at);
    markLive(now, hooks);
  });
  let dated = !ends_at;
  try {
    if (ends_at) await setEnd(up, launch, hooks[0], ends_at);
    dated = true;
    const group = (hook) => groupOf(launch, launch.ads[hook]);
    for (const [level, idOf] of [['ad', (hook) => launch.ads[hook].id], ['adgroup', (hook) => group(hook).id], ['campaign', (hook) => group(hook).campaign]]) {
      // One turned off meanwhile is left alone.
      for (const id of distinct(hooks.filter((hook) => !stopped(hook)).map(idOf))) await levels(up, launch).resume(level, id, launch.account.id);
    }
    if (hooks.every(stopped)) throw new UserError(STOPPED);
  } catch (error) {
    // Refused its days, it is as it was. After anything else it may be on by now, so it is turned off again.
    const untouched = !dated && undone(error);
    try {
      for (const hook of untouched ? [] : hooks) await rest(up, launch, ...switchOf(launch, hook));
    } catch (again) {
      if (!(again instanceof UploadPostError)) throw again;
      const names = listed(hooks.map((hook) => nameOf(launch, hook)));
      throw new UserError(`TikTok did not answer, so ${names} may be on and spending. Turn ${hooks.length > 1 ? 'them' : 'it'} off, or read the ads again.`);
    }
    // TikTok may not let an ad run again once its days are over: it is not offered twice.
    const closed = untouched && error.status === 400 && standingOf(launch, launch.ads[hooks[0]]) === 'over';
    write((now) => {
      for (const hook of hooks) markOff(now.ads[hook], launch.ads[hook].off ?? (live ? true : 'all'));
      if (!dated) for (const [one, at] of allDatesOf(now, hooks[0])) Object.assign(at, { ends_at: datesOf(launch, one).ends_at, days: datesOf(launch, one).days });
      if (closed) now.ads[hooks[0]].closed = true;
      if (!live && quiet(now)) Object.assign(now, { status: launch.status, step: launch.step, error: launch.error, live_since: launch.live_since });
      markPaused(now);
    });
    if (closed) throw new UserError(`TikTok gave ${nameOf(launch, hooks[0])} no more days now that its own are over: ${sentence(adsProblem(error))} Nothing was turned on or spent.`);
    throw error;
  }
  write((now) => {
    // Turned on alone in a launch that was paused, it leaves the rest off, each by itself from now on.
    if (!live && !all) for (const ad of Object.values(now.ads)) if (ad.off) ad.off = true;
    // One put in by `addAd` is in now, whoever turned it on.
    for (const hook of hooks) delete now.adding?.[hook];
  });
}

/**
 * Lets the prepared ads run: every one but those turned off by themselves and those whose time is over. This spends the
 * user's money: the caller passes the amount the user saw, and it has to be what is still ahead of them (`offerAll`), and
 * the id of the launch they saw it on (`shown`).
 */
export async function start({ approved, shown = null, ws = currentWorkspace(), fetchImpl } = {}) {
  const launch = prepared(ws);
  sameLaunch(launch, shown);
  if (launch.status === 'live' && !quiet(launch)) return launch;
  free(ws);
  agree(approved, offerAll(launch).amount);
  const stopped = sinceNow(ws);
  await turningOn(ws, () => onAds('TikTok did not turn the ads on', (up) => inTurn(async () => {
    const now = await reread(up, launch, ws, (read) => offerAll(read).hooks);
    const { hooks, amount } = offerAll(now);
    agree(approved, amount);
    const campaignOf = (hook) => String(groupOf(now, now.ads[hook]).campaign);
    for (const id of distinct(hooks.map(campaignOf))) {
      await switchOn(up, now, hooks.filter((hook) => campaignOf(hook) === id), stopped, ws, { all: true }).catch((error) => {
        // One turned off meanwhile stays off, and the rest go on.
        if (error.message !== STOPPED) throw error;
      });
    }
    if (hooks.every(stopped)) throw new UserError('The ads were paused while they were being turned on, so they stay off.');
  }), fetchImpl));
  return readLaunch(ws);
}

/**
 * Stops the spending: each campaign is paused, which holds everything under it. Each is written as TikTok takes it, and
 * one it does not take is no reason to leave the others spending: it says which ads still may.
 */
export async function pause({ ws = currentWorkspace(), fetchImpl } = {}) {
  const launch = prepared(ws);
  stop(ws);
  await onAds('TikTok did not pause the ads', (up) => inTurn(async () => {
    // With the disk full nothing is written, and every campaign is paused all the same. That is said once all of them are.
    let unwritten = null;
    const write = (change) => {
      try {
        return changeLaunch(ws, change);
      } catch (error) {
        unwritten ??= error;
        return null;
      }
    };
    // One that was off before the rest stays off when the rest are turned on again.
    const now = write((one) => {
      if (one.id !== launch.id || one.status !== 'live') return false;
      for (const ad of Object.values(one.ads)) if (!ad.off && standingOf(one, ad) === 'off') markOff(ad);
    });
    const mine = now?.id === launch.id ? now : launch;
    const inThis = (one, id) => Object.keys(one.ads).filter((hook) => !one.ads[hook].off && String(groupOf(one, one.ads[hook]).campaign) === id);
    const failed = [];
    let why = null;
    for (const id of campaignIds(mine)) {
      try {
        const left = await rest(up, launch, 'campaign', id);
        write((one) => {
          // One that never ran is as it was: ready, and off.
          if (one.id !== launch.id || !one.live_since) return false;
          for (const hook of inThis(one, id)) Object.assign(markOff(one.ads[hook], 'all'), left);
        });
      } catch (error) {
        if (!(error instanceof UploadPostError)) throw error;
        why ??= error;
        failed.push(...inThis(mine, id).filter((hook) => standingOf(mine, mine.ads[hook]) !== 'over'));
      }
    }
    if (failed.length) throw new UserError(`TikTok did not pause ${listed(failed.map((hook) => nameOf(mine, hook)))}: ${sentence(adsProblem(why))} ${failed.length > 1 ? 'They' : 'It'} may still be spending.`);
    write((one) => {
      if (one.id !== launch.id || !one.live_since) return false;
      Object.assign(one, { status: 'paused', step: 'Paused' });
    });
    if (unwritten) throw unwritten;
  }), fetchImpl, 'They may still be spending.');
  return readLaunch(ws);
}

/**
 * Turns one ad off and leaves the others alone: its campaign when it has it for itself, the ad when it does not. It
 * needs no amount: stopping the spending is always allowed. With none left on, the launch is paused.
 */
export async function turnOff({ hook, ws = currentWorkspace(), fetchImpl } = {}) {
  const launch = prepared(ws);
  const ad = Object.hasOwn(launch.ads, hook) ? launch.ads[hook] : null;
  if (!ad?.id) throw new UserError('That ad is not one of these.');
  stop(ws, hook);
  await onAds(`TikTok did not turn ${nameOf(launch, hook)} off`, (up) => inTurn(async () => {
    const left = await rest(up, launch, ...switchOf(launch, hook));
    changeLaunch(ws, (now) => {
      if (now.id !== launch.id || !now.ads[hook]) return false;
      Object.assign(markOff(now.ads[hook]), left);
      markPaused(now);
    });
  }), fetchImpl, 'It may still be spending.');
  return readLaunch(ws);
}

/**
 * Turns one ad on, or gives one that runs more days. This spends the user's money: `approved` has to be the amount of
 * the offer (`offerOn`), worked out again with what TikTok says of its dates and budget now, and `ends_at` its end as
 * the user saw it: days it was given already are not bought again. `shown`: the id of the launch they saw it on.
 */
export async function turnOn({ hook, days = 0, approved, ends_at = null, shown = null, ws = currentWorkspace(), fetchImpl } = {}) {
  const launch = prepared(ws);
  sameLaunch(launch, shown);
  free(ws);
  const asked = offerOn({ launch, hook, days });
  agree(approved, asked.amount);
  const until = days ? accountDay(launch, Date.parse(ends_at ?? '') || Date.parse(asked.ends_at)) : null;
  const stopped = sinceNow(ws);
  const name = nameOf(launch, hook);
  const runs = SPENDS.has(standingOf(launch, launch.ads[hook]));
  await turningOn(ws, () => onAds(runs ? `TikTok did not give ${name} more days` : `TikTok did not turn ${name} on`, (up) => inTurn(async () => {
    const now = await reread(up, launch, ws, () => [hook]);
    const on = SPENDS.has(standingOf(now, now.ads[hook]));
    const { ends } = groupOf(now, now.ads[hook]);
    // The same yes sent twice, or its answer lost the first time: TikTok has that end by now.
    const given = days > 0 && ends > Date.now() && accountDay(now, ends) === until;
    if (given && on) return;
    const offer = offerOn({ launch: now, hook, days: given ? 0 : days });
    agree(approved, offer.amount);
    if (days && accountDay(now, Date.parse(offer.ends_at)) !== until) throw new UserError(`${name} ends on another day now. Read it again and confirm.`);
    const end = days && !given ? offer.ends_at : null;
    if (!on) return switchOn(up, now, [hook], stopped, ws, { ends_at: end });
    const write = () =>
      changeLaunch(ws, (one) => {
        if (one.id !== launch.id || !one.ads[hook]) return false;
        writeEnd(one, hook, end);
      });
    try {
      await setEnd(up, now, hook, end);
    } catch (error) {
      // It may run until then: until TikTok says when it ends, what those days cost is spoken for.
      if (error.maybe) write();
      throw error;
    }
    write();
  }), fetchImpl));
  return readLaunch(ws);
}

/** Refuses a new ad whose last day is not the one it was offered with (`ends_at`, when whoever asks says it). */
function sameEnd(launch, offer, ends_at, called) {
  const said = Date.parse(ends_at ?? '');
  if (Number.isFinite(said) && accountDay(launch, said) !== accountDay(launch, Date.parse(offer.ends_at))) throw new UserError(`${called} ends on another day now. Read it again and confirm.`);
}

/**
 * What putting a video beside the ads needs before TikTok is asked anything: the amount approved, the video made, and that
 * all of it is what the yes was read with: the launch (`shown`), the words and the page of the ad, the video (`seen`) and
 * its cover (`covers`). `ends_at`: when it would end as it was offered. Asked just before midnight and done just after, the
 * same days end a day later, which may be past what they said the ads may spend.
 */
export async function checkAdd({ hook, days = 2, daily = null, later = false, approved, ends_at = null, shown = null, text = null, page = null, own: given = null, seen = {}, covers = {}, ws = currentWorkspace() } = {}) {
  const launch = prepared(ws);
  sameLaunch(launch, shown);
  free(ws);
  const offer = offerAdd({ launch, hook, days, daily, later });
  agree(approved, offer.amount);
  const { plan, videos } = await creativeState(ws);
  const video = inTest(plan, videos.filter((item) => item.current)).find((item) => item.hook === hook);
  const file = videoFile(hook, ws);
  if (!video || !file) throw new UserError('Make this video first.');
  const called = namedIn(video, launch.settings.hooks.length);
  sameEnd(launch, offer, ends_at, called);
  const own = given && ownWords(given, ws);
  const says = saysBeside(launch, video, plan, own);
  sameWords({ text, page }, says, called);
  refuse(madeAgain(hook, file, seen, called) ?? otherCover(hook, coverIn(video, ws), covers, called));
  changedSince({ launch, hook, video, ...says });
  return { launch, plan, video, file, own };
}

/**
 * Puts a made video beside the ads that run, or ran, in a campaign of its own (TikTok takes no second budget in one):
 * the same people, pixel and countries as theirs, and the words and the page of the plan the video is in, or its `own`. All of it is
 * made paused; then it is turned on, because `approved` (the amount of `offerAdd`) was for that. What is made is written
 * down as it is made (`launch.adding`), so a run that stops halfway goes on from there and makes nothing twice.
 */
export async function addAd({ hook, days = 2, daily = null, later = false, approved, ends_at = null, shown = null, text: said = null, page: opens = null, own: given = null, seen = {}, covers = {}, ws = currentWorkspace(), signal = null, emit = () => {}, fetchImpl } = {}) {
  const since = sinceNow(ws);
  // Stopping the run that puts it in turns it off too.
  const stopped = (one) => Boolean(signal?.aborted) || since(one);
  const { launch, plan, video, file, own: words } = await checkAdd({ hook, days, daily, later, approved, ends_at, shown, text: said, page: opens, own: given, seen, covers, ws });
  const { settings, account } = launch;
  const counts = countedBy(launch);
  const into = (fn) =>
    changeLaunch(ws, (now) => {
      if (now.id !== launch.id) throw new UserError(GONE);
      fn(now);
    });
  await turningOn(ws, () => onAds('TikTok did not take the new ad', async (up) => {
    // Its days end at midnight in the ad account: by another clock it would run into one more than was approved.
    const zone = await readZone(up, launch);
    const offer = offerAdd({ launch: into((now) => Object.assign(now.account, zone)), hook, days, daily, later });
    agree(approved, offer.amount);
    sameEnd(launch, offer, ends_at, namedIn(video, settings.hooks.length));

    const own = (map) => ofIts(map, hook);
    // One that TikTok turned down stays on the launch, as it is, until the one that takes its place is made.
    const refused = isRefusedIn(launch, hook) ? launch.ads[hook] : null;
    const was = goingOn(launch, hook);
    const there = async (level, id) => !id || (await up.smart.list(`${level}s`, account.id, { [`${level}_ids`]: [id] })).some((item) => String(item?.[`${level}_id`]) === id);
    // What was begun for a video made again since, or its days are over, or it is no longer on TikTok, stays there, off. So does an ad that says something else than what is asked for now.
    const old = own(launch.ads) && !refused ? !leftMade(launch, video, words) : was?.video !== videoId(video) || Date.parse(was.ends_at ?? '') <= Date.now();
    const stale = Boolean(was) && (old || !(await there('campaign', was.campaign_id)) || !(await there('adgroup', was.adgroup_id)));
    const anew = stale || (Boolean(refused) && !was);
    const round = Math.max(...[was, own(launch.adding), own(launch.ads)].map((one) => one?.round ?? 1)) + 1;
    const begun = anew ? { round, ...(refused ? { instead_of: refused.id } : {}) } : { ...was };
    // TikTok may still change its mind about the one it turned down: off, it spends nothing beside the one that takes its place.
    if (refused) await inTurn(() => rest(up, launch, ...switchOf(launch, hook)));
    const keep = (more) => {
      Object.assign(begun, more);
      into((now) => {
        now.adding = { ...now.adding, [hook]: { ...begun } };
      });
    };
    if (anew && !refused) into((now) => {
      delete now.ads[hook];
      delete now.videos?.[hook];
      now.settings.hooks = now.settings.hooks.filter((one) => one !== hook);
    });
    // Once more with what is made or turned on here: what a try left may not be on TikTok any more, and then it is made anew.
    sameWords({ text: said, page: opens }, anew ? saysNow(plan, settings, words) : saysBeside(launch, video, plan, words), namedIn(video, settings.hooks.length));
    if (anew || refused || !own(launch.ads)) {
      keep({ video: videoId(video) });
      const again = Boolean(was) && !anew;
      // No id of a version has a `_`: the second try of one is never taken for another version.
      const slug = begun.round ? `${hook}_${begun.round}` : hook;
      const called = namedIn(video, settings.hooks.length);
      const { text, page } = saysNow(plan, settings, words);
      // What can be refused is asked before anything is uploaded or made.
      emit('Checking who will see it.');
      const aim = begun.adgroup_id ? null : await aimOf(up, account.id, settings, { beside: true });
      const buttons = launch.buttons ?? (await buttonsFor(up, account.id, { language: plan.language, countries: settings.countries, url: page, kind: counts }));
      if (!launch.buttons) into((now) => { now.buttons = buttons; });
      await keepVideo(hook, ws);
      const made = uploadOf(launch, hook, video, file, ws);
      await inLibrary({ up, advertiser: account.id, launchId: launch.id, hook, file, made, seen, covers, label: called, ws, signal, step: emit, save: () => into((now) => { now.creatives[hook] = { ...made }; }) });

      const title = short(video.show ?? video.say ?? hook, 60);
      if (!begun.campaign_id) {
        signal?.throwIfAborted();
        emit('Creating its campaign, paused.');
        keep({ campaign_id: await smartCampaign(up, account.id, { name: `OpenAdStudio · ${title} · ${slug} · ${launch.id}`, key: `openads-${launch.id}-${slug}-campaign`, again }) });
      }
      if (!begun.adgroup_id) {
        signal?.throwIfAborted();
        emit('Creating its ad group, paused.');
        const starts = new Date(offer.starts_at ?? Date.now());
        const adgroup_id = await smartAdgroup(up, account.id, { campaign: begun.campaign_id, name: `${settings.countries.join(' ')} · 18+ · ${counts.many} · ${offer.daily} ${account.currency} a day · ${slug} · ${launch.id}`, key: `openads-${launch.id}-${slug}-adgroup`, again, settings, counts, daily: offer.daily, aim, starts, ends: new Date(offer.ends_at) });
        keep({ adgroup_id, daily_budget: offer.daily, days: offer.days, starts_at: starts.toISOString(), ends_at: offer.ends_at, ...(aim.shown ? { shown: aim.shown } : {}) });
      }
      signal?.throwIfAborted();
      emit('Creating the ad, paused.');
      const ad = await smartAd(up, account.id, { launch, adgroup: begun.adgroup_id, hook, slug, video, made, landing: page, text, buttons, called, again });
      into((now) => {
        if (refused && now.ads[hook]?.id === refused.id) now.replaced = [...(now.replaced ?? []), { ...markOff(now.ads[hook]), hook }];
        // From here on it is this one that goes on, if it stops before it runs.
        begun.instead_of = undefined;
        now.adding[hook] = { ...begun };
        // Off by itself until it is turned on: a run that stops here leaves nothing the others could wake.
        now.ads[hook] = markOff({ ...begun, video: undefined, ...ad, text });
        now.settings.hooks = [...new Set([...now.settings.hooks, hook])];
        now.videos = { ...now.videos, [hook]: videoId(video) };
      });
    }
    signal?.throwIfAborted();
    emit('Turning it on.');
    await inTurn(async () => {
      // An ad group made in this very run has the budget it was made with, and TikTok may take a moment to list it.
      const now = await reread(up, readLaunch(ws), ws, () => (anew || !was?.adgroup_id ? [] : [hook]));
      const group = groupOf(now, now.ads[hook]);
      // What was approved is this budget for these days. Made on another day, its end is another.
      if (Math.abs(group.daily - offer.daily) > 0.005) {
        into((one) => { delete one.adding[hook]; });
        throw new UserError(`TikTok has another budget for this ad: ${group.daily} ${account.currency} a day. It is ready and off.`);
      }
      await switchOn(up, now, [hook], stopped, ws, { ends_at: group.ends === Date.parse(offer.ends_at) ? null : offer.ends_at });
    });
  }, fetchImpl));
  return readLaunch(ws);
}

/**
 * Reads from TikTok how each ad stands (in review, running, rejected), until when it runs and what it may spend a day. An
 * ad turned on there counts as on here, whatever was turned off, and with the last one turned off there the launch is
 * paused.
 */
export async function refresh({ ws = currentWorkspace(), fetchImpl } = {}) {
  return (await look({ ws, fetchImpl })).launch;
}

/** What `refresh` does, with the ads as TikTok gave them. */
async function look({ ws, fetchImpl }) {
  const before = prepared(ws);
  const asked = new Date().toISOString();
  const read = await onAds('The ads could not be read', async (up) => {
    const zone = await readZone(up, before);
    const { ads, told } = await adsAndWhy(up, before);
    // How each ad stands is what was asked for: without the dates the ones on file stay.
    const groups = await listGroups(up, before).catch((error) => {
      if (error instanceof UploadPostError) return [];
      throw error;
    });
    return { zone, ads, told, groups, awake: await awakeThere(up, before, ads, groups) };
  }, fetchImpl);
  return { ads: read.ads, launch: changeLaunch(ws, (launch) => (launch.id === before.id ? writeRead(launch, before, { asked, ...read }) : false)) };
}

/** What TikTok says of an ad it is looking at, or that has no money, whether it is on or off: its switches say which. */
const UNSAID = new Set(['in review', 'out of budget', 'rejected']);
/**
 * Of the ads that are off on file, the ones (their ids) that will spend by themselves as soon as TikTok lets them: they,
 * their ad group and their campaign are on there. The campaigns are asked for only when there may be one.
 */
async function awakeThere(up, launch, ads, groups) {
  if (!cloud()) return [];
  const on = (item) => item?.operation_status === 'ENABLE';
  const off = new Map(Object.values(launch.ads).filter((ad) => ad.id && (ad.off || launch.status !== 'live')).map((ad) => [ad.id, groupOf(launch, ad)]));
  const maybe = ads.filter((item) => on(item) && UNSAID.has(adState(item).state)).map((item) => String(item.smart_plus_ad_id ?? item.ad_id)).filter((id) => {
    const group = groups.find((item) => String(item?.adgroup_id) === String(off.get(id)?.id));
    return off.has(id) && (!group || on(group));
  });
  if (!maybe.length) return [];
  const account = launch.account.id;
  const campaigns = isSmart(launch) ? await up.smart.list('campaigns', account, { campaign_ids: campaignIds(launch) }) : await up.list('campaigns', account);
  return maybe.filter((id) => on(campaigns.find((item) => String(item?.campaign_id) === String(off.get(id).campaign))));
}

/**
 * Reads how the ads of a launch stand before it is put away, in the web version: from then on nobody sees them here, nor
 * turns them off. What is on file may be wrong of them, because somebody turned one on in TikTok Ads Manager or because
 * the file came from a computer. Whoever calls it looks at the launch again after it: what is on there is on in the file
 * too, with its way to turn it off.
 *
 * Null when TikTok said how they stand, or there is nothing to ask. Else `{ why, go }`: why it is not known, with what to
 * do, and whether it can be put away all the same: made here, and never turned on or with its days over.
 */
export async function lookBefore({ ws = currentWorkspace(), fetchImpl } = {}) {
  const before = readLaunch(ws);
  if (!cloud() || !Object.keys(before?.ads ?? {}).length) return null;
  let why;
  try {
    const { ads, launch } = await look({ ws, fetchImpl });
    // What a file says of an ad is not known to be so while TikTok says nothing of it. One turned off from here is.
    if (!launch.brought || Object.values(launch.ads).every((ad) => ad.off_at || (ads.length && ad.state === 'deleted') || ads.some((item) => String(item?.smart_plus_ad_id ?? item?.ad_id) === ad.id))) return null;
    why = 'TikTok does not show these ads in that ad account.';
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    why = sentence(error.message);
  }
  const launch = readLaunch(ws);
  const go = !launch.brought && launch.status !== 'live' && (!launch.live_since || Object.values(launch.ads).every((ad) => standingOf(launch, ad) === 'over'));
  if (!go) changeLaunch(ws, (now) => (now.id === launch.id ? void (now.unread = true) : false));
  return { go, why: `${why} So it is not known whether they are off, and put away nobody would see them here. Try again in a minute. If it goes on, look at them in TikTok Ads Manager: Launch, on the dashboard, asks whether they are off there.` };
}

/** Refuses to put a launch away while it is not known whether its ads are off. `looked`: they say that they are, having looked there. Answers whether it goes by their word. */
export async function sureTheyAreOff({ ws = currentWorkspace(), looked = false, fetchImpl } = {}) {
  const unread = await lookBefore({ ws, fetchImpl });
  if (unread && !unread.go && !looked) throw new UserError(unread.why);
  return Boolean(unread && looked);
}

/**
 * Writes on the launch what TikTok said of its ads and ad groups, asked at `asked` when the launch was `before`. What was
 * changed here while it answered stays. Answers false when nothing is to be written.
 */
function writeRead(launch, before, { asked, zone, ads, groups, told = {}, awake = [] }) {
  // Two readings can cross: what was written meanwhile may have been asked for after this.
  if (launch.checked_at !== before.checked_at && launch.checked_at > asked) return false;
  delete launch.unread;
  // TikTok goes on saying for some minutes what an ad was before it was made, turned on or turned off.
  const recent = (at) => Date.now() - Date.parse(at ?? '') <= SETTLE_MS;
  // An ad turned on, off or given days while TikTok answered is newer than the answer.
  const same = new Set(Object.keys(launch.ads).filter((hook) => touched(launch.ads[hook]) === touched(before.ads[hook])));
  writeGroups(launch, before, groups);
  Object.assign(launch.account, zone);
  const woken = [];
  const ran = [];
  for (const [hook, ad] of Object.entries(launch.ads)) {
    if (!ad.id || !same.has(hook)) continue;
    if (isOn(standingOf(launch, ad))) ran.push(hook);
    // TikTok leaves out of its list what was deleted there.
    const missing = ads.length > 0 && launch.live_since && !recent(ad.on_at) && !recent(ad.off_at) ? { secondary_status: 'AD_STATUS_DELETE' } : null;
    const found = ads.find((item) => String(item?.smart_plus_ad_id ?? item?.ad_id) === ad.id) ?? missing;
    if (!found) continue;
    const said = adState(found);
    // Of one that came from a computer, its file is not enough to go by: that TikTok has it is written apart (cloud/routes.mjs known).
    if (launch.brought && found !== missing) ad.said_at = asked;
    if (isTurnedDown(found)) {
      ad.refused = { at: asked, why: null, fix: null, ...ad.refused, ...(told[ad.id] ? { ...told[ad.id], asked_at: asked } : {}) };
      said.note = ad.refused.why ?? said.note;
      // Off, or with its days over, TikTok says that of it and not whether it would take it now.
    } else if (['running', 'scheduled', 'in review', 'out of budget'].includes(said.state)) delete ad.refused;
    // One whose days are over does not run, whatever its own switch says.
    if (['running', 'scheduled'].includes(said.state) && groupOf(launch, ad).ends <= Date.now()) said.state = 'ended';
    if ((ad.off || launch.status !== 'live') && ['running', 'scheduled'].includes(said.state)) {
      // Turned off here a while ago and still on there: it was turned on there. A budget used up does not say it is on.
      if (recent(ad.off_at) || /EXCEED/.test(found.secondary_status)) said.state = 'paused';
      else woken.push(hook);
    } else if (awake.includes(ad.id) && !recent(ad.off_at)) woken.push(hook);
    Object.assign(ad, said);
    // One put in by `addAd` is in once it runs, whatever OpenAdStudio heard of it then.
    if (['running', 'scheduled'].includes(ad.state)) delete launch.adding?.[hook];
    // The ad of a public post carries the words and the label of its post, which the ad does not say.
    if (launch.settings.mode !== 'post') {
      // The owner may have switched the AI label on in TikTok Ads Manager: what TikTok says is what the page says.
      const labelled = hasAiLabel(found);
      if ('ai_label' in ad || labelled) ad.ai_label = labelled ?? ad.ai_label;
      // Of an ad made elsewhere, or changed there, this is all that says how it runs, and what it takes to run it again.
      const { text, ...library } = runsWith(found);
      if (text && text !== (ad.text ?? launch.settings.ad_text)) ad.text = text;
      if (library.video_id && library.image_id && !launch.creatives[hook]?.video_id) launch.creatives[hook] = { video: videoOf(launch, hook), ...library };
    }
    // A Smart+ ad has its pixel on the ad group, where OpenAdStudio set it.
    if (isSmart(launch)) continue;
    // A pixel put on the ad in TikTok Ads Manager counts like one OpenAdStudio set: its numbers are asked the same way.
    const tracked = hasPixel(found);
    if (tracked) ad.tracked = true;
    else if (tracked === false) delete ad.tracked;
  }
  launch.checked_at = asked;
  for (const hook of woken) {
    delete launch.ads[hook].off;
    delete launch.ads[hook].off_at;
  }
  if (woken.length) markLive(launch, woken);
  else markPaused(launch);
  // One that was on and is not, with nobody here having turned it off: it was done there, some time before this.
  for (const [hook, ad] of Object.entries(launch.ads)) {
    if (isOn(standingOf(launch, ad))) delete ad.seen_off;
    else if (ran.includes(hook) && !ad.off_at && !ad.seen_off) ad.seen_off = asked;
  }
  return true;
}

const ON_THERE = 'These ads are on, TikTok says. Pause them first.';

/** Keeps a launch that is being replaced, when it left anything on TikTok. */
function archive(launch, ws) {
  if (!launch.campaign?.id && !Object.keys(launch.posts ?? {}).length && !Object.keys(launch.creatives ?? {}).length) return;
  ensureDir(join(launchDir(ws), 'history'));
  writeJson(join(launchDir(ws), 'history', `${launch.id}.json`), launch);
}

/**
 * Sets the launch aside so a new one can be prepared. The posts stay (they are
 * public and can carry new ads), and so do the videos in the ad account's
 * library; what is in TikTok Ads Manager stays there too. Whoever calls it has just read how its ads stand
 * (`lookBefore`). `looked`: TikTok could not say, and they looked there themselves.
 */
export function startOver({ ws = currentWorkspace(), looked = false } = {}) {
  settled(ws);
  const launch = readLaunch(ws);
  if (!launch) return null;
  if (mayRun(launch) && !looked) throw new UserError('Pause the ads first.');
  archive(launch, ws);
  const next = afresh(launch);
  saveLaunch(next, ws);
  return next;
}
/** What a new launch starts from when an earlier one is set aside. Of one that came from a computer, only the choices: whoever makes the new one sees them, and all the rest is made and asked for here. */
function afresh(was) {
  const launch = was.brought ? { ...was, brought: undefined, account: null, identity: null, buttons: undefined, posts: {}, other_posts: undefined, creatives: {} } : was;
  // One on its way counts as there: left out, the next launch would publish it a second time.
  const maybe = maybePublic(launch);
  const posts = Object.fromEntries(Object.entries(launch.posts).filter(([hook, post]) => post.item_id || maybe.includes(hook)));
  const creatives = Object.fromEntries(Object.entries(launch.creatives ?? {}).filter(([, made]) => made.video_id && made.image_id));
  return { ...launch, id: randomBytes(3).toString('hex'), created_at: new Date().toISOString(), posts, creatives, campaign: null, adgroup: null, ads: {}, adding: undefined, replaced: undefined, again: undefined, doubt: undefined, unread: undefined, status: 'draft', step: 'Ready to prepare', error: null, live_since: null, earlier: [...(launch.earlier ?? []), launch.id].slice(-10) };
}
