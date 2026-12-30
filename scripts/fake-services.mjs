#!/usr/bin/env node
// What OpenAdStudio talks to, made up and on this computer: Upload-Post (sign-in, account, media, TikTok ads), fal (sign-in,
// prices, films, files) and a bucket (S3, with its signatures checked). It reaches nothing outside, costs nothing and
// publishes nothing. The end-to-end tests of the web version run on it, and so can anybody who wants to look at it:
//
//   node scripts/fake-services.mjs [--port 47600] [--folder <folder>] [--auto ana] [--env <file>] [--film <film.mp4>]
//
// --port    three ports in a row from this one: Upload-Post, fal, the bucket. Without it, any that are free.
// --folder  where the films and the files sent to it go. Without it, one of its own that goes away at the end.
// --auto    who says yes by itself on the sign-in pages. Without it, the page asks who you are.
// --env     a file to write what OpenAdStudio has to be told, to load with `source`. It is printed too.
// --film    the film fal gives; or the word sketch, for each scene as it was drawn, with a sound like a voice. Without it,
//           one is made with ffmpeg, once for each length asked.
//
// It stays until Ctrl+C. Then, in another terminal:
//
//   source <file> && OPENADSTUDIO_URL=http://localhost:47700 OPENADSTUDIO_PORT=47700 OPENADSTUDIO_DATA=<folder> node bin/openadstudio.mjs serve
//
// TWO PEOPLE are there from the start, `ana` (ana@example.com) and `ben` (ben@example.com), with nothing in common: every
// name and number of one says whose it is. Both have a profile, a TikTok account and an ad account; the pixel of ana has
// heard signups and the one of ben nothing yet. Anybody added later has just made their account: free plan, nothing connected.
//
// A SITE can run the code of a pixel, as Upload-Post gives it: TikTok's own script is made up too, and what the site sends
// is heard, with its banner of cookies minded. A site's own server sends its events to `/open_api/v1.3/event/track/` at
// Upload-Post's address, with the token `events-token-ana`. What was heard is in what everybody has (`tiktok.pixels`).
//
// A TEST signs in without a browser by adding `&as=ana` to the address of the sign-in page (`&as=nobody` says no), or with
// `visitor()` below, which is a small browser: it keeps cookies and follows the pages.
//
//   import { startServices, visitor } from '../scripts/fake-services.mjs';
//   const world = await startServices({ folder });
//   spawn(process.execPath, ['bin/openadstudio.mjs', 'serve'], { env: { ...world.env, OPENADSTUDIO_URL: url, … } });
//   const ana = await visitor(url).signIn('ana');       // → ana.api('GET', '/api/state'), ana.get('/creative/x.mp4')
//   await ana.connectFal('ana');
//   world.fault({ service: 'fal', where: 'submit_jobs', kind: 'deaf', times: 1 });
//   await world.close();
//
// THE SWITCHES are functions of `world` in a test, and addresses of Upload-Post's port from anywhere else:
//
//   GET    /control                                        what everybody has: ads, films, files, sign-ins, what was asked
//   POST   /control/auto     {"as":"ben"}                  who says yes by itself on the sign-in pages; null asks again
//   POST   /control/fault    {"service":"fal", …}          what goes wrong from now on (below)
//   DELETE /control/fault                                  nothing goes wrong any more
//   POST   /control/person   {"id":"cleo","email":"…"}     adds somebody ("shop":"Bakery" gives them all that ana has), or
//                                                          changes who is there: email (kept in small letters, as there;
//                                                          "raw":true says it as it is given), plan, review, balance, fal
//                                                          ("ready" or "blocked"), pixel (true, false, null: none),
//                                                          currency and timezone of their ad account, and brings (false:
//                                                          nobody comes from their ads)
//                                                          "x":{} and "pinterest":{} give them those ad accounts, or
//                                                          change them (fake-networks.mjs says what)
//   POST   /control/adopt    {"id":"ana","launches":[…],"results":{…}}  takes up the ads of a business that was made elsewhere:
//                                                          its launch.json (and earlier ones) and its results/latest.json
//   POST   /control/pixel    {"id":"ana","event":"Purchase"}  their pixel hears one ("value":49.9, "currency":"EUR", "times":3,
//                                                          "from":"server" for one that their site's server sends)
//   POST   /control/pass     {"hours":30}                  so many hours pass for the ads that are on: money, views, signups
//                                                          and whatever else each looks for, or its pixel ever heard, with
//                                                          what that was worth
//   POST   /control/films                                  the films being made are finished now
//   POST   /control/revoke   {"id":"ana","service":"fal"}  that person's sign-ins there stop working, as if ended by them
//   POST   /control/expire   {"id":"ana","service":"fal"}  their access tokens are over now; the refresh ones still work
//
// A FAULT is { service, where, kind, times, person, ms, status, code, message }. `service`: "upload-post", "fal" or
// "bucket". `where` (every call without it): "metadata", "register", "authorize", "token", "revoke", "mcp", "files",
// or the name of a tool or of an ads action ("get_account_info", "submit_jobs", "create_ad", "smart_plus_resume_ad").
// Of the bucket: "head", "get", "put" or "delete".
// `times`: how many calls it lasts (until cleared, without it). `person`: only theirs. `kind`:
//
//   slow     it answers after `ms` (3000 unless said)
//   down     it answers `status` (503 unless said; 429 is a limit of calls), with Retry-After, and does nothing
//   refuse   it says no as that service does: `invalid_grant`, 403, or the tool's own error with `status`, `code`, `message`
//   drop     the connection closes before anything is done
//   deaf     it does it, and the connection closes before the answer
//
// A SECOND REFRESH with the same token is told as each service does: Upload-Post gives the same new pair for 60 seconds,
// fal refuses it at once and the person has to sign in again. `startServices({ access, grace })` changes both, in seconds:
// `{ access: { 'upload-post': 5 } }` is a token that lasts five seconds.

import { execFile } from 'node:child_process';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { NetworkRefusal, givePinterest, giveX, pinterestAds, xAds } from './fake-networks.mjs';

const HOST = '127.0.0.1';
const HOUR = 3_600_000;
/** The model that films, and what it charges a second of sketch read and of film made (server/script.mjs FILMING). */
const FILMS = { endpoint: 'meta/muse-video-2/video-to-video', usd: 0.08, least: 6, most: 28 };
const BUCKET = { name: 'openads', key: 'made-up-key-id', secret: 'made-up-secret-of-the-bucket', region: 'auto' };

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const token = (prefix, bytes = 24) => `${prefix}${randomBytes(bytes).toString('base64url')}`;
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const isLoopback = (url) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
const list = (value) => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);
const safe = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
/** A number between two, always the same one for the same name: what an ad does does not change from one look to the next. */
const steady = (name, from, to) => from + (parseInt(sha256(name).slice(0, 8), 16) / 0xffffffff) * (to - from);

// ---------------------------------------------------------------- who is there

const COUNTRIES = [['US', '6252001'], ['GB', '2635167'], ['ES', '2510769'], ['DE', '2921044'], ['FR', '3017382'], ['MX', '3996063']];
const INTERESTS = [['Business Services', '10'], ['Beauty & Personal Care', '14'], ['Food & Beverage', '27'], ['Apps', '20'], ['Education', '12']];
const SHOPS = { ana: { shop: 'Slotly', handle: 'slotly.app', currency: 'EUR', timezone: 'Etc/GMT-1', pixel: true }, ben: { shop: 'Potluck', handle: 'potluck.kitchen', currency: 'USD', timezone: 'America/New_York', pixel: false } };

function person(id, index, { email, raw = false, plan = 'Professional', shop = null } = {}) {
  const number = (n) => `7${index}${String(n).padStart(16, '0')}`;
  const has = SHOPS[id] ?? (shop ? { shop, handle: shop.toLowerCase(), currency: 'EUR', timezone: 'Etc/UTC', pixel: true } : null);
  return {
    id,
    number,
    email: raw ? email : (email ?? `${id}@example.com`).toLowerCase(),
    name: id[0].toUpperCase() + id.slice(1),
    plan: has ? plan : 'Default',
    review: false,
    balance: true,
    fal: 'ready',
    shop: has?.shop ?? null,
    profiles: has ? [{ username: has.shop.toLowerCase(), social_accounts: { tiktok: { handle: has.handle, display_name: has.shop, reauth_required: false } } }] : [],
    ads: has ? tiktok({ number, ...has }) : null,
    staged: new Map(),
    published: new Map(),
    spent: 0,
  };
}

// ---------------------------------------------------------------- TikTok, through Upload-Post

class Refusal extends Error {
  constructor(status, code, message) {
    super(message);
    Object.assign(this, { status, code });
  }
}

/** One ad account of TikTok's: what is made in it stays, and an ad only counts while it, its group and its campaign are on. */
function tiktok({ number, shop, handle, currency, timezone, pixel }) {
  let made = 100;
  const next = () => number((made += 1));
  const world = {
    account: { advertiser_id: number(1), name: `${shop} ads`, currency, timezone, default: true, reauth_required: false, profiles: [shop.toLowerCase()] },
    identities: [{ identity_id: `${shop.toLowerCase()}-identity`, identity_type: 'BC_AUTH_TT', display_name: shop, user_name: handle, identity_authorized_bc_id: number(2) }],
    pixels: [{ ...newPixel(number(3), `${shop} site`), pixel_code: `${shop.toUpperCase()}PIXEL` }],
    audiences: [
      { audience_id: number(4), name: `Signed up · ${shop} site`, cover_num: 6750, audience_type: 'PIXEL', is_valid: true, is_expired: false },
      { audience_id: number(5), name: `Paid · ${shop}`, cover_num: 187, audience_type: 'CUSTOMER_FILE', is_valid: false, is_expired: false },
    ],
    posts: [],
    library: new Map(),
    portfolios: new Map(),
    campaigns: new Map(),
    adgroups: new Map(),
    ads: new Map(),
    asked: new Set(),
    next,
  };
  if (pixel) hear(world.pixels[0], { event: 'CompleteRegistration', event_id: 'the first one' });
  return world;
}

/**
 * What a site tells TikTok of, by TikTok's own names, written here again so that a wrong one in OpenAdStudio is caught: what an
 * ad group is asked to look for, and what the report calls how many there were and what they were worth.
 */
const TOLD = {
  CompleteRegistration: ['ON_WEB_REGISTER', 'user_registration', 'total_user_registration_value'],
  Purchase: ['SHOPPING', 'complete_payment', 'total_complete_payment_rate'],
  Lead: ['FORM', 'form', 'total_form_value'],
  Contact: ['CONSULT', 'online_consult', 'total_online_consult_value'],
  Subscribe: ['ON_WEB_SUBSCRIBE', 'on_web_subscribe', 'total_on_web_subscribe_value'],
  Download: ['DOWNLOAD_START', 'download_start', 'total_download_start_value'],
};
/** Two had another name before, and it still works. */
Object.assign(TOLD, { CompletePayment: TOLD.Purchase, SubmitForm: TOLD.Lead });
/** The people a pixel saw, as an audience by rule names what they did. Another name is refused. */
const PEOPLE = ['PAGE BROWSE', 'PRODUCT DETAIL PAGE BROWSE', 'CLICK BUTTON', 'PIXEL SEARCH', 'CONTACT', 'DOWNLOAD', 'PIXEL SUBMIT FORM', 'COMPLETE REGISTRATION', 'PIXEL SUBSCRIBE', 'PIXEL ADD TO WISHLIST', 'PIXEL ADD TO CART', 'INITIATE CHECKOUT', 'PIXEL ADD PAYMENT INFO', 'PLACE AN ORDER', 'COMPLETE PAYMENT'];

const newPixel = (id, name) => ({ pixel_id: id, pixel_code: `C${sha256(id).slice(0, 19).toUpperCase()}`, name, active: false, heard: [] });

/** One event reaches a pixel, from a page or from a server. The same one again from the same side is let go; from the other, it is the same one. */
function hear(pixel, { event, event_id: id = null, from = 'browser', ...more }) {
  pixel.active = true;
  const before = id === null ? null : pixel.heard.find((one) => one.event === event && one.event_id === id);
  if (before) return void (before.from.includes(from) || before.from.push(from));
  pixel.heard.push({ event, event_id: id, from: [from], at: new Date().toISOString(), ...more });
}
/** What a pixel is known by outside: the code a site has to run, from `base`, and every event it ever heard. */
const shownPixel = ({ heard, ...pixel }, base) => ({ ...pixel, script: codeOf(pixel.pixel_code, base), events: [...new Set(heard.map(({ event }) => event))].filter((event) => event !== 'Pageview').map((event) => ({ event_code: event, name: event, event_type: TOLD[event]?.[0] ?? 'CUSTOM', optimization_event: TOLD[event]?.[0] ?? null })) });

/** TikTok's code for the head of a page, as it writes it, but for the address its script comes from. */
const codeOf = (code, base) => `<!-- TikTok Pixel Code Start -->
<script>
!function (w, d, t) {
  w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie","holdConsent","revokeConsent","grantConsent"],ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.instance=function(t){for(
var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e},ttq.load=function(e,n){var r="${base}/i18n/pixel/events.js",o=n&&n.partner;ttq._i=ttq._i||{},ttq._i[e]=[],ttq._i[e]._u=r,ttq._t=ttq._t||{},ttq._t[e]=+new Date,ttq._o=ttq._o||{},ttq._o[e]=n||{};n=document.createElement("script")
;n.type="text/javascript",n.async=!0,n.src=r+"?sdkid="+e+"&lib="+t;e=document.getElementsByTagName("script")[0];e.parentNode.insertBefore(n,e)};

  ttq.load('${code}');
  ttq.page();
}(window, document, 'ttq');
</script>
<!-- TikTok Pixel Code End -->`;

/**
 * TikTok's own script, as far as a site can tell. It runs in the page of the site, once for each pixel: it takes up what
 * the page asked for before it came, keeps everything waiting while nobody said yes, and tells `to` of each event.
 */
function tiktokScript(w, code, to) {
  const { ttq, document: d } = w;
  const page = (ttq.kept ??= { pixels: new Map(), held: false, refused: false, waiting: [], told: [] });
  const cookie = (name) => new RegExp(`(?:^|; )${name}=([^;]*)`).exec(d.cookie)?.[1] ?? null;
  const say = (...words) => cookie('pixel_debug') === 'true' && w.console.log('[TT]', ...words);
  const send = (event) => {
    if (page.refused) return say('not sent, they refused', event.event);
    if (page.held) return say('waiting for a yes', event.event), page.waiting.push(event);
    const click = new URLSearchParams(w.location.search).get('ttclid');
    if (click) d.cookie = `ttclid=${click}; path=/; max-age=2419200`;
    if (!cookie('_ttp')) d.cookie = `_ttp=${Math.random().toString(36).slice(2)}; path=/; max-age=2419200`;
    say('sent', event.event, event.event_id ?? '');
    w.navigator.sendBeacon(to, JSON.stringify({ ...event, ttclid: cookie('ttclid'), ttp: cookie('_ttp') }));
  };
  const events = (codes) => ({
    page: () => codes().forEach((one) => send({ pixel: one, event: 'Pageview', url: w.location.href })),
    track: (event, properties = {}, { event_id: id = null } = {}) => codes().forEach((one) => send({ pixel: one, event, event_id: id, properties, url: w.location.href })),
  });
  const consent = {
    holdConsent: () => (page.held = true),
    grantConsent: () => {
      Object.assign(page, { held: false, refused: false });
      page.waiting.splice(0).forEach(send);
    },
    revokeConsent: () => {
      Object.assign(page, { held: false, refused: true, waiting: [] });
      for (const name of ['ttclid', '_ttp']) d.cookie = `${name}=; path=/; max-age=0`;
    },
  };
  const every = events(() => [...page.pixels.keys()]);
  const mine = { ...events(() => [code]), ...consent };
  page.pixels.set(code, mine);
  // What was asked of all of them before this one came is asked of it too.
  page.told.forEach(([what, ...args]) => mine[what](...args));
  const take = (queue, does) => queue.splice(0).forEach(([what, ...args]) => does[what]?.(...args));
  const all = { ...consent, page: () => (page.told.push(['page']), every.page()), track: (...args) => (page.told.push(['track', ...args]), every.track(...args)) };
  take(ttq, all);
  take(ttq._i[code], mine);
  const later = (queue) => (ttq.methods.forEach((name) => ttq.setAndDefer(queue, name)), queue);
  Object.assign(ttq, all, { instance: (one) => page.pixels.get(one) ?? later(ttq._i[one] ?? []) });
  if (page.pixels.size === 1) {
    // An app of a single page changes its address without loading another.
    const { pushState } = w.history;
    w.history.pushState = function (...args) {
      pushState.apply(this, args);
      every.page();
    };
    w.addEventListener('popstate', every.page);
  }
}

const PARTS = { campaign: 'campaigns', adgroup: 'adgroups', ad: 'ads' };
/** What Upload-Post answers, doing nothing, to what publishes or can spend when it is asked without `confirmed`. */
const UNCONFIRMED = { success: undefined, status: 'confirmation_required', executed: false, next_step: 'Nothing has been sent yet.' };
const stampOf = (value) => new Date(value).toISOString().slice(0, 19).replace('T', ' ');
const timeOf = (value) => Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(String(value)) ? `${value.replace(' ', 'T')}Z` : value);

/** Why an ad is not being shown, as TikTok says it, or that it is. */
function standing(who, ad) {
  const { adgroups, campaigns } = who.ads;
  const group = adgroups.get(ad.adgroup_id);
  if (ad.denied) return 'AD_STATUS_AUDIT_DENY';
  if (!ad.on) return 'AD_STATUS_DISABLE';
  if (!group.on) return 'AD_STATUS_ADGROUP_DISABLE';
  if (!campaigns.get(ad.campaign_id).on) return 'AD_STATUS_CAMPAIGN_DISABLE';
  if (group.ends < Date.now()) return 'AD_STATUS_TIME_DONE';
  if (who.review) return 'AD_STATUS_AUDIT';
  return who.balance ? 'AD_STATUS_DELIVERY_OK' : 'AD_STATUS_BALANCE_EXCEED';
}
const runs = (who, ad) => standing(who, ad) === 'AD_STATUS_DELIVERY_OK';

/** Counts the hours each ad has been shown until now. Asked before anything that turns one on or off, and before its numbers. */
function count(who, hours = 0) {
  if (!who.ads) return;
  const now = Date.now();
  const ran = new Map();
  for (const ad of who.ads.ads.values()) {
    const running = runs(who, ad);
    const group = who.ads.adgroups.get(ad.adgroup_id);
    if (ad.since) {
      ad.hours += Math.max(0, Math.min(now, group.ends) - ad.since) / HOUR;
      ran.set(group, [...(ran.get(group) ?? []), { ad, since: ad.since }]);
    }
    if (running && hours) {
      ad.hours += hours;
      // Hours nobody waited for are all of today.
      const day = dayIn(who.ads.account.timezone, now);
      ad.days.set(day, (ad.days.get(day) ?? 0) + hours);
    }
    ad.since = running ? Math.max(now, group.starts ?? now) : null;
  }
  for (const [group, ads] of ran) byDay(who, group, ads, Math.min(now, group.ends));
}
const dayIn = (zone, at) => new Date(at).toLocaleDateString('en-CA', { timeZone: zone });
/**
 * The hours the ads of an ad group were shown, by the day of the ad account's own clock: TikTok tells its numbers of each
 * one. `shares`: how much of the budget of each day went on each ad. TikTok spends a day's budget in what is left of that
 * day, so an ad turned on at six in the afternoon takes all of it; and the ads that share one share it, most of it for the
 * one that is clicked more.
 */
function byDay(who, group, ads, until) {
  const zone = who.ads.account.timezone;
  const liked = new Map(ads.map(({ ad }) => [ad, who.truth ? who.truth(ad).click ** 2 : 1]));
  group.gone ??= new Map();
  for (let at = Math.min(...ads.map(({ since }) => since)); at < until; ) {
    const next = Math.min(until, (Math.floor(at / HOUR) + 1) * HOUR);
    const day = dayIn(zone, at);
    let left = HOUR - (at % HOUR);
    while (dayIn(zone, at + left) === day) left += HOUR;
    const gone = group.gone.get(day) ?? 0;
    const part = (1 - gone) * ((next - at) / left);
    group.gone.set(day, gone + part);
    const on = ads.filter(({ since }) => since <= at).map(({ ad }) => ad);
    const all = on.reduce((sum, ad) => sum + liked.get(ad), 0);
    for (const ad of on) {
      ad.days.set(day, (ad.days.get(day) ?? 0) + (next - at) / HOUR);
      ad.shares.set(day, (ad.shares.get(day) ?? 0) + (part * liked.get(ad)) / all);
    }
    at = next;
  }
}

/** How many there were when `mean` were to be expected, by a luck that is always the same for the same name and only grows with the mean. */
function some(mean, name) {
  const luck = steady(name, 0, 1);
  if (mean > 40) return Math.max(0, Math.round(mean + Math.sqrt(mean) * Math.log(Math.max(luck, 1e-9) / Math.max(1 - luck, 1e-9)) * 0.55));
  let [many, chance, sum] = [0, Math.exp(-mean), Math.exp(-mean)];
  while (luck > sum && many < 200) sum += (chance *= mean / (many += 1));
  return many;
}
/**
 * What an ad did on some days when somebody has said how good it is (`truth`, for a month that is made up whole:
 * scripts/month.mjs): `truth(ad)` answers what 1,000 views cost, the share that stays, clicks, signs up and buys, and what
 * a sale is worth. TikTok writes a sale on the day of its click, but it only comes when they pay: most the same day, some
 * a week later.
 */
function trueNumbers(who, ad, days) {
  const group = who.ads.adgroups.get(ad.adgroup_id);
  const { cpm, stay, stay6, end, click, signup, buy, worth } = who.truth(ad);
  const today = Date.parse(dayIn(who.ads.account.timezone, Date.now()));
  const all = { spend: 0, impressions: 0, stay: 0, stay6: 0, end: 0, clicks: 0, signups: 0, sales: 0, worth: 0 };
  for (const day of days) {
    const share = ad.shares.get(day) ?? 0;
    const name = `${ad.name} ${day}`;
    const spend = Math.round(group.budget * share * steady(`${name} pace`, 0.93, 1) * 100) / 100;
    const impressions = Math.round((spend / cpm / steady(`${name} cpm`, 0.88, 1.14)) * 1000);
    const clicks = some(impressions * click, `${name} clicks`);
    const signups = some(clicks * signup, `${name} signups`);
    const sales = Array.from({ length: some(signups * buy, `${name} sales`) }, (_, n) => {
      const slow = steady(`${name} sale ${n}`, 0, 1);
      return slow < 0.6 ? 0 : slow < 0.75 ? 1 : slow < 0.9 ? 3 : 6;
    }).filter((after) => Date.parse(day) + after * 24 * HOUR <= today).length;
    for (const [key, value] of Object.entries({ spend, impressions, stay: Math.round(impressions * stay), stay6: Math.round(impressions * stay6), end: Math.round(impressions * end), clicks, signups, sales, worth: sales * worth })) all[key] += value;
  }
  return { ...all, spend: Math.round(all.spend * 100) / 100 };
}

/** The pixel that sees what an ad brings: its group's or, of a plain one, its own. */
const pixelOf = (who, ad) => who.ads.pixels.find((pixel) => pixel.pixel_id === (who.ads.adgroups.get(ad.adgroup_id).pixel_id ?? ad.pixel_id));

/**
 * What an ad has done in the hours it was shown: a day of its budget in a day, and views, clicks and signups at a pace of
 * its own. It brings what its group looks for and, with a pixel, whatever else its site ever told of: `events` are the
 * numbers of the report that were asked for, how many of each and what they were worth.
 */
function numbersOf(who, ad, withEvents, events = [], day = null) {
  const group = who.ads.adgroups.get(ad.adgroup_id);
  const sharing = [...who.ads.ads.values()].filter((other) => other.adgroup_id === ad.adgroup_id && other.hours > 0).length || 1;
  const known = who.truth ? trueNumbers(who, ad, day ? [day] : [...ad.shares.keys()]) : null;
  const spend = known?.spend ?? Math.round(((group.budget * (day ? (ad.days.get(day) ?? 0) : ad.hours)) / 24 / sharing) * 100) / 100;
  const impressions = known?.impressions ?? Math.round((spend / steady(`${ad.ad_id} cpm`, 6, 11)) * 1000);
  const clicks = known?.clicks ?? Math.round(impressions * steady(`${ad.ad_id} ctr`, 0.007, 0.022));
  const signups = known?.signups ?? (who.brings === false ? 0 : Math.round(clicks * steady(`${ad.ad_id} signups`, 0.03, 0.16)));
  const others = known?.sales ?? (who.brings === false ? 0 : Math.round(clicks * steady(`${ad.ad_id} results`, 0.02, 0.08)));
  // One that was made elsewhere (`adopt`) goes on from what it had, of which nobody knows the days.
  const had = (day ? null : ad.had) ?? {};
  const with_ = (name, now) => String(Math.round((Number(had[name] ?? 0) + now) * 100) / 100);
  const brings = (event) => (event === 'CompleteRegistration' ? signups : others) + Number(event === group.event ? (had.results ?? 0) : 0);
  const pixel = pixelOf(who, ad);
  const told = {};
  for (const event of [group.event, ...(pixel ? ['CompleteRegistration', ...pixel.heard.map((one) => one.event)] : [])].filter((one) => TOLD[one])) {
    const [, count, value] = TOLD[event];
    Object.assign(told, { [count]: brings(event), [value]: known && event !== 'CompleteRegistration' ? known.worth : Math.round(brings(event) * steady(`${ad.ad_id} worth`, 35, 80) * 100) / 100 });
  }
  return {
    spend: with_('spend', spend),
    impressions: with_('impressions', impressions),
    clicks: with_('clicks', clicks),
    video_watched_2s: with_('views_2s', known?.stay ?? Math.round(impressions * steady(`${ad.ad_id} 2s`, 0.15, 0.3))),
    video_watched_6s: with_('views_6s', known?.stay6 ?? Math.round(impressions * steady(`${ad.ad_id} 6s`, 0.05, 0.12))),
    video_views_p100: with_('finished', known?.end ?? Math.round(impressions * steady(`${ad.ad_id} end`, 0.01, 0.04))),
    // TikTok's word for whatever the ad group looks for.
    conversion: String(group.event ? brings(group.event) : Number(with_('clicks', clicks))),
    ...(withEvents ? { user_registration: String(brings('CompleteRegistration')) } : {}),
    ...Object.fromEntries(events.map((name) => [name, String(told[name] ?? 0)])),
  };
}

/** What an ad brought of what its group looks for, and what TikTok says that was worth. Null when it only looks for clicks. */
function broughtBy(who, ad) {
  const { event } = who.ads.adgroups.get(ad.adgroup_id);
  if (!event) return null;
  const [, count, value] = TOLD[event];
  const numbers = numbersOf(who, ad, false, [count, value]);
  return { event, count: Number(numbers[count]), value: Number(numbers[value]) };
}

const shownAd = (who, ad) => ({
  ...(ad.smart ? { smart_plus_ad_id: ad.ad_id, ...(ad.texts?.length ? { ad_text_list: ad.texts.map((text) => ({ ad_text: text })) } : {}), creative_list: ad.creatives.map((creative) => ({ smart_plus_creative_id: creative.id, creative_info: creative.info })) } : { ad_id: ad.ad_id, landing_page_url: ad.url, tracking_pixel_id: ad.pixel_id ?? '0', ...ad.said }),
  ad_name: ad.name,
  adgroup_id: ad.adgroup_id,
  campaign_id: ad.campaign_id,
  operation_status: ad.on ? 'ENABLE' : 'DISABLE',
  secondary_status: standing(who, ad),
});
const shownGroup = (group) => ({ adgroup_id: group.adgroup_id, campaign_id: group.campaign_id, adgroup_name: group.name, operation_status: group.on ? 'ENABLE' : 'DISABLE', budget: group.budget, budget_mode: 'BUDGET_MODE_DAY', schedule_type: 'SCHEDULE_START_END', schedule_start_time: stampOf(group.starts), schedule_end_time: stampOf(group.ends), ...(group.pixel_id ? { pixel_id: group.pixel_id } : {}), ...(group.event ? { optimization_event: TOLD[group.event][0] } : {}), targeting_spec: group.targeting });
const shownCampaign = (campaign) => ({ campaign_id: campaign.campaign_id, campaign_name: campaign.name, operation_status: campaign.on ? 'ENABLE' : 'DISABLE', objective_type: campaign.objective });

/** The actions of `tiktok_ads_read` and `manage_tiktok_ads` that OpenAdStudio uses. `take(url)` fetches a video as TikTok does, and `base` is where a pixel's script comes from. */
function adsActions(who, take, base) {
  const world = who.ads;
  if (!world) return { connect: () => ({ authorize_url: `https://business-api.tiktok.com/portal/auth?app_id=made-up&state=${who.id}` }), accounts: () => { throw new Refusal(404, 'tiktok_ads_not_connected', 'No TikTok ad account is connected.'); } };

  const missing = (what) => new Refusal(404, 'not_found', `The ${what} was not found in this ad account.`);
  const given = (map, id, what) => map.get(String(id)) ?? (() => { throw missing(what); })();
  /** What is written is written once: the same name asked again is a duplicate, as Upload-Post says it. */
  const once = (params) => {
    const key = params.idempotency_key;
    if (!key) return;
    if (world.asked.has(key)) throw new Refusal(409, 'duplicate_request', 'Duplicate request: this was asked a moment ago.');
    world.asked.add(key);
  };
  const usable = (ids) => list(ids).forEach((id) => {
    const audience = world.audiences.find((item) => item.audience_id === String(id));
    if (!audience || !audience.is_valid) throw new Refusal(400, 'tiktok_ads_invalid', 'You have not been authorized to use this custom audience');
  });
  const ownPixel = (id) => {
    if (id !== undefined && !world.pixels.some((pixel) => pixel.pixel_id === String(id))) throw new Refusal(400, 'tiktok_ads_invalid', 'pixel_id: this pixel does not belong to the ad account');
  };
  const inLibrary = (id, kind) => {
    if (world.library.get(String(id))?.kind !== kind) throw new Refusal(400, 'tiktok_ads_invalid', `${kind}_id: it is not in the library of this ad account`);
  };
  const upload = async ({ url, name }, kind) => {
    const file = await take(url, kind);
    const id = kind === 'video' ? `v${world.next()}` : `ad-site-made-up/${world.next()}`;
    world.library.set(id, { kind, name, url, ...file });
    return { [`${kind}_id`]: id };
  };
  const newCampaign = ({ name, smart, objective }) => {
    const id = world.next();
    world.campaigns.set(id, { campaign_id: id, name, smart, objective, on: false });
    return { campaign_id: id };
  };
  const newGroup = ({ campaign_id: campaign, name, smart, budget, starts, ends, targeting, pixel_id, event = null }) => {
    given(world.campaigns, campaign, 'campaign');
    if (!(ends > starts)) throw new Refusal(400, 'tiktok_ads_invalid', 'schedule_end_time must be later than schedule_start_time');
    if (smart && [...world.adgroups.values()].some((group) => group.campaign_id === String(campaign))) throw new Refusal(400, 'tiktok_ads_invalid', 'Your budget mode must match the other ad groups in this campaign');
    const id = world.next();
    world.adgroups.set(id, { adgroup_id: id, campaign_id: String(campaign), name, smart, budget: Number(budget), starts, ends, targeting, pixel_id, event, on: false });
    return { adgroup_id: id };
  };
  const newAd = (ad) => {
    const group = given(world.adgroups, ad.adgroup_id, 'ad group');
    const id = world.next();
    world.ads.set(id, { ad_id: id, campaign_id: group.campaign_id, on: false, hours: 0, since: null, days: new Map(), shares: new Map(), ...ad, adgroup_id: group.adgroup_id });
    return id;
  };
  const wanted = (filter, items) => items.filter((item) => Object.entries(filter).every(([name, ids]) => !ids || list(ids).map(String).includes(String(item[name.replace(/s$/, '').replace(/^smart_plus_/, '')]))));

  /**
   * A row for each of `ids` that was shown, or one for each of its days between two (`span`: { from, to }). TikTok reports a
   * Smart+ ad by its creatives, never by the ad's own number.
   */
  const rowsOf = (ids, metrics, span = null) =>
    [...world.ads.values()]
      .filter((ad) => ad.hours > 0 || ad.had)
      .flatMap((ad) =>
        (ad.smart ? ad.creatives.map((creative) => creative.id) : [ad.ad_id])
          .filter((name) => ids.includes(name))
          .flatMap((name) => (span ? [...ad.days.keys()].filter((day) => day >= span.from && day <= span.to).sort() : [null]).map((day) => ({ dimensions: { ad_id: name, ...(day ? { stat_time_day: `${day} 00:00:00` } : {}) }, metrics: metrics(ad, day) })))
      );
  /** The days between two that a report by the day is of. TikTok gives 30 at most. */
  const spanOf = ({ start_date: from, end_date: to }) => {
    if (!from || !to || Date.parse(to) - Date.parse(from) > 29 * 24 * HOUR) throw new Refusal(400, 'tiktok_ads_invalid', 'start_date, end_date: at most 30 days by day');
    return { from, to };
  };

  const actions = {
    accounts: () => ({ accounts: [world.account] }),
    connect: () => ({ authorize_url: `https://business-api.tiktok.com/portal/auth?app_id=made-up&state=${who.id}` }),
    identities: () => ({ identities: world.identities }),
    pixels: () => ({ pixels: world.pixels.map((pixel) => shownPixel(pixel, base)) }),
    audiences: () => ({ audiences: world.audiences }),
    interests: () => ({ interest_categories: INTERESTS.map(([name, id]) => ({ level: 1, interest_category_id: id, name })) }),
    locations: () => ({ countries: COUNTRIES.map(([country, id]) => ({ country, location_id: id })) }),
    spark_posts: () => ({ posts: [...world.posts].reverse() }),
    create_pixel: ({ params }) => {
      const pixel = newPixel(world.next(), params.name);
      world.pixels.unshift(pixel);
      return { pixel_id: pixel.pixel_id, pixel_code: pixel.pixel_code };
    },
    audiences_create_rule_audience: ({ params }) => {
      const rule = params.rule_spec?.inclusion_rule_set?.rules?.[0];
      ownPixel(rule?.event_source_ids?.[0]);
      if (list(rule?.filter_set?.filters).some((filter) => !PEOPLE.includes(filter.value))) throw new Refusal(400, 'tiktok_ads_invalid', "'value' is invalid");
      const made = { audience_id: world.next(), name: params.custom_audience_name, cover_num: 0, audience_type: 'PIXEL', is_valid: false, is_expired: false };
      world.audiences.push(made);
      return { custom_audience_id: made.audience_id };
    },
    create_lookalike_audience: ({ params }) => {
      usable([params.source_audience_id]);
      const made = { audience_id: world.next(), name: params.name, cover_num: 0, audience_type: 'LOOKALIKE', is_valid: false, is_expired: false };
      world.audiences.push(made);
      return { custom_audience_id: made.audience_id };
    },
    upload_video: ({ params }) => upload({ url: params.video_url, name: params.file_name }, 'video'),
    upload_image: ({ params }) => upload({ url: params.image_url, name: params.file_name }, 'image'),
    creative_list_cta_recommendations: () => ({ cta_recommendations: ['Play game', 'Learn more', 'Sign up', 'Install now', 'Get started', 'Visit store', 'Shop now', 'Contact us', 'Download now'].map((said, index) => ({ asset_content: said, asset_ids: [String(2019000 + index)] })) }),
    creative_create_portfolio: ({ params }) => {
      const id = world.next();
      world.portfolios.set(id, list(params.portfolio_content).map((button) => button.asset_content));
      return { creative_portfolio_id: id };
    },

    create_campaign: ({ params }) => (once(params), newCampaign({ name: params.name, smart: false, objective: String(params.goal).toUpperCase() })),
    create_adgroup: ({ params }) => {
      once(params);
      usable(params.targeting?.audience_ids);
      usable(params.targeting?.excluded_audience_ids);
      return newGroup({ campaign_id: params.campaign_id, name: params.name, smart: false, budget: params.budget?.amount, starts: Date.now(), ends: timeOf(params.schedule?.end_date), targeting: params.targeting });
    },
    create_ad: ({ params }) => {
      once(params);
      ownPixel(params.pixel_id);
      if (params.post_id !== undefined) {
        if (!world.posts.some((post) => post.item_id === String(params.post_id))) throw new Refusal(400, 'tiktok_ads_invalid', 'tiktok_item_id: the post is not available to this ad account');
      } else {
        inLibrary(params.video_id, 'video');
        inLibrary(params.image_id, 'image');
      }
      return { ad_id: newAd({ adgroup_id: params.adgroup_id, name: params.name, smart: false, url: params.landing_page_url, pixel_id: params.pixel_id, video_id: params.video_id ?? null, post_id: params.post_id ?? null, said: {} }) };
    },
    api_call: ({ endpoint, params }) => {
      if (endpoint !== 'ad/create') throw new Refusal(404, 'not_found', 'This operation is not available.');
      once(params);
      const ids = list(params.creatives).map((creative) => {
        inLibrary(creative.video_id, 'video');
        list(creative.image_ids).forEach((id) => inLibrary(id, 'image'));
        return newAd({ adgroup_id: params.adgroup_id, name: creative.ad_name, smart: false, url: creative.landing_page_url, video_id: creative.video_id, said: { aigc_disclosure_type: creative.aigc_disclosure_type } });
      });
      return { data: { ad_ids: ids } };
    },
    campaigns: () => ({ campaigns: [...world.campaigns.values()].filter((item) => !item.smart).map(shownCampaign) }),
    adgroups: (args) => ({ adgroups: wanted({ campaign_id: args.campaign_id }, [...world.adgroups.values()].filter((item) => !item.smart)).map(shownGroup) }),
    ads: (args) => ({ ads: wanted({ campaign_id: args.campaign_id, adgroup_id: args.adgroup_id }, [...world.ads.values()].filter((item) => !item.smart)).map((ad) => shownAd(who, ad)) }),

    smart_plus_create_campaign: ({ params }) => (once(params), newCampaign({ name: params.campaign_name, smart: true, objective: params.objective_type })),
    smart_plus_create_adgroup: ({ params }) => {
      once(params);
      if (params.placement_type !== 'PLACEMENT_TYPE_NORMAL') throw new Refusal(400, 'tiktok_ads_invalid', "The placement_type only supports 'PLACEMENT_TYPE_NORMAL'");
      ownPixel(params.pixel_id ?? null);
      const known = COUNTRIES.map(([, id]) => id);
      if (!list(params.targeting_spec?.location_ids).length || list(params.targeting_spec.location_ids).some((id) => !known.includes(String(id)))) throw new Refusal(400, 'tiktok_ads_invalid', 'location_ids: invalid location');
      usable(params.targeting_spec?.excluded_audience_ids);
      usable(params.targeting_spec?.audience_ids);
      const event = Object.keys(TOLD).find((name) => TOLD[name][0] === params.optimization_event) ?? null;
      if (params.optimization_event !== undefined && !event) throw new Refusal(400, 'tiktok_ads_invalid', 'optimization_event: invalid value');
      return newGroup({ campaign_id: params.campaign_id, name: params.adgroup_name, smart: true, budget: params.budget, starts: timeOf(params.schedule_start_time), ends: timeOf(params.schedule_end_time), targeting: params.targeting_spec, pixel_id: params.pixel_id, event });
    },
    smart_plus_create_ad: ({ params }) => {
      once(params);
      if (!world.portfolios.has(String(params.ad_configuration?.call_to_action_id))) throw new Refusal(400, 'tiktok_ads_invalid', 'call_to_action_id: the portfolio does not exist');
      const creatives = list(params.creative_list).map(({ creative_info: info }) => {
        inLibrary(info?.video_info?.video_id, 'video');
        list(info?.image_info).forEach((image) => inLibrary(image.web_uri, 'image'));
        return { id: world.next(), info };
      });
      return { smart_plus_ad_id: newAd({ adgroup_id: params.adgroup_id, name: params.ad_name, smart: true, url: params.landing_page_url_list?.[0]?.landing_page_url, texts: list(params.ad_text_list).map((item) => item.ad_text), creatives }) };
    },
    smart_plus_list_campaigns: ({ params }) => ({ campaigns: wanted(params.filtering ?? {}, [...world.campaigns.values()].filter((item) => item.smart)).map(shownCampaign) }),
    smart_plus_list_adgroups: ({ params }) => ({ adgroups: wanted(params.filtering ?? {}, [...world.adgroups.values()].filter((item) => item.smart)).map(shownGroup) }),
    smart_plus_list_ads: ({ params }) => ({ ads: wanted(params.filtering ?? {}, [...world.ads.values()].filter((item) => item.smart)).map((ad) => shownAd(who, ad)) }),
    smart_plus_update_adgroup: ({ adgroup_id: id, params }) => {
      const group = given(world.adgroups, id, 'ad group');
      if (params.schedule_end_time) group.ends = timeOf(params.schedule_end_time);
      if (Number(params.budget) > 0) group.budget = Number(params.budget);
      return { adgroup_id: group.adgroup_id };
    },

    /** Why TikTok turned an ad down: a word of its own, or the one a test gave it (`denied`). */
    reporting_get_reviews: ({ params }) => {
      const smart = params.level === 'smart_plus_ad';
      if (!smart && params.level !== 'ad') throw new Refusal(400, 'tiktok_ads_invalid_param', 'level: only ads are here');
      const map = Object.fromEntries(
        list(params[smart ? 'smart_plus_ad_ids' : 'ad_ids']).map((id) => {
          const ad = given(world.ads, id, 'ad');
          const { reasons = ['Ad content is misleading'], suggestion = null } = typeof ad.denied === 'object' && ad.denied ? ad.denied : {};
          return [id, ad.denied ? { is_approved: false, review_status: 'UNAVAILABLE', reject_info: [{ reasons, ...(suggestion ? { suggestion } : {}), content_info: { content_type: 'AD_TEXT' } }] } : { is_approved: true, review_status: 'ALL_AVAILABLE', reject_info: [] }];
        })
      );
      return { level: params.level, review_info: { ad_review_map: map } };
    },
    /** TikTok's own report: only the metrics that were asked for. */
    api_get: ({ endpoint, params }) => {
      if (endpoint !== 'report/integrated/get') throw new Refusal(404, 'not_found', 'This operation is not available.');
      if (params.data_level !== 'AUCTION_AD' || !list(params.dimensions).includes('ad_id')) throw new Refusal(400, 'tiktok_ads_invalid', 'dimensions: only ad_id is here');
      const known = Object.values(TOLD).flatMap(([, ...names]) => names);
      const other = list(params.metrics).find((name) => !known.includes(name));
      if (other || !list(params.metrics).length) throw new Refusal(400, 'tiktok_ads_invalid', `metrics: invalid metric field: ${other}`);
      const ids = JSON.parse(list(params.filtering).find((filter) => filter.field_name === 'ad_ids')?.filter_value ?? '[]');
      count(who);
      const rows = rowsOf(ids, (ad, day) => {
        const metrics = numbersOf(who, ad, false, params.metrics, day);
        return Object.fromEntries(params.metrics.map((name) => [name, metrics[name]]));
      }, list(params.dimensions).includes('stat_time_day') ? spanOf(params) : null);
      return { data: { list: rows, page_info: { page: 1, page_size: params.page_size, total_number: rows.length, total_page: 1 } } };
    },
    /** What a pixel heard between two days, of each event: from the page, from the server, and what an ad brought. */
    measurement_get_pixel_stats: ({ params }) => {
      const pixel = world.pixels.find((one) => one.pixel_id === String(params.pixel_id)) ?? (() => { throw missing('pixel'); })();
      const { start_date: start, end_date: end } = params.date_range ?? {};
      if (!start || !end || Date.parse(end) - Date.parse(start) > 30 * 24 * HOUR) throw new Refusal(400, 'tiktok_ads_invalid', 'date_range: at most 30 days');
      count(who);
      const heard = pixel.heard.filter(({ event, at }) => event !== 'Pageview' && at.slice(0, 10) >= start && at.slice(0, 10) <= end);
      const stats = [...new Set(heard.map(({ event }) => event))].map((event) => {
        const own = heard.filter((one) => one.event === event);
        const [page, server] = ['browser', 'server'].map((side) => own.filter(({ from }) => from.includes(side)).length);
        const [, name] = TOLD[event] ?? [];
        const brought = name ? [...world.ads.values()].filter((ad) => ad.hours > 0 && pixelOf(who, ad) === pixel).reduce((sum, ad) => sum + Number(numbersOf(who, ad, false, [name])[name]), 0) : 0;
        return { event, attributed_count: brought, browser_event_total_count: page + brought, server_event_total_count: server, total_count: page + brought + server };
      });
      return { stats };
    },

    insights: ({ params }) => {
      count(who);
      const rows = rowsOf(String(params.ids ?? '').split(',').filter(Boolean), (ad, day) => numbersOf(who, ad, params.web_events === true, params.web_events === true && day ? Object.values(TOLD).map(([, name]) => name) : [], day), params.breakdown === 'day' ? spanOf(params) : null);
      const sum = (key) => rows.reduce((total, row) => total + Number(row.metrics[key]), 0);
      return { currency: world.account.currency, totals: { spend: String(Math.round(sum('spend') * 100) / 100), impressions: String(sum('impressions')), clicks: String(sum('clicks')) }, rows };
    },
  };
  for (const [part, group] of Object.entries(PARTS)) {
    for (const smart of ['', 'smart_plus_']) {
      const flip = (on) => (args) => {
        const one = given(world[group], args[`${part}_id`], part);
        if (Boolean(one.smart) !== Boolean(smart)) throw missing(part);
        if (on && args.confirmed !== true) return UNCONFIRMED;
        count(who);
        one.on = on;
        count(who);
        return { [`${part}_id`]: args[`${part}_id`] };
      };
      actions[`${smart}resume_${part}`] = flip(true);
      actions[`${smart}pause_${part}`] = flip(false);
    }
  }
  return actions;
}

// ---------------------------------------------------------------- a sign-in server

/**
 * Signs people in as MCP servers do: a code with PKCE, an access token that lasts `access` seconds, and a refresh token
 * that changes at each use. The one before still gives the same new pair for `grace` seconds, to the same client.
 */
function signInServer({ label, prefix, access, grace, world, documents }) {
  const clients = new Map();
  const codes = new Map();
  const grants = new Set();
  const alive = () => [...grants].filter((grant) => !grant.over);
  const pair = (grant, now) => ({ access_token: grant.access, token_type: 'Bearer', expires_in: Math.max(1, Math.round((grant.access_ends - now) / 1000)), refresh_token: grant.refresh, scope: grant.scope });
  const renewed = (grant, now) => Object.assign(grant, { access: token(`${prefix}at_`), access_ends: now + access * 1000, refresh: token(`${prefix}rt_`) });

  /** The return addresses of a client: what it registered with, or the document it is named by, read as fal does. */
  async function returnsOf(client) {
    if (clients.has(client)) return clients.get(client);
    if (!documents || !/^https?:\/\//.test(client)) return null;
    const address = new URL(client);
    if (!isLoopback(address)) return null; // nothing here leaves this computer
    const answer = await fetch(address, { redirect: 'error', signal: AbortSignal.timeout(5000) }).catch(() => null);
    const said = answer?.status === 200 && /^application\/json/.test(answer.headers.get('content-type') ?? '') ? await answer.json().catch(() => null) : null;
    return said?.client_id === client && Array.isArray(said.redirect_uris) ? said.redirect_uris : null;
  }

  const safeReturn = (value) => {
    try {
      const url = new URL(value);
      return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.hash && value.length <= 2048;
    } catch {
      return false;
    }
  };

  return {
    grants,
    register(body) {
      const returns = list(body?.redirect_uris).filter((value) => typeof value === 'string');
      if (!returns.length || !returns.every(safeReturn)) return [400, { error: 'invalid_redirect_uri' }];
      const id = token(`${prefix}client_`, 12);
      if (documents) clients.set(id, returns);
      return [201, { client_id: id, client_name: body.client_name, redirect_uris: returns, token_endpoint_auth_method: 'none' }];
    },
    /** The sign-in page: who says yes, or nobody. Answers where to send the browser, or the page to show. */
    async authorize(url) {
      const asked = Object.fromEntries(url.searchParams);
      if (asked.response_type !== 'code' || !asked.client_id || !safeReturn(asked.redirect_uri) || asked.code_challenge_method !== 'S256' || !/^[\w-]{43}$/.test(asked.code_challenge ?? '')) return { status: 400, page: `<h1>${label}</h1><p>This sign-in request is not complete.</p>` };
      if (documents) {
        const known = await returnsOf(asked.client_id);
        if (!known?.includes(asked.redirect_uri)) return { status: 400, page: `<h1>${label}</h1><p>This app is not known here, or it returns somewhere else.</p>` };
      }
      const as = asked.as ?? world.auto;
      const back = (params) => {
        const to = new URL(asked.redirect_uri);
        for (const [name, value] of Object.entries({ ...params, ...(asked.state ? { state: asked.state } : {}) })) to.searchParams.set(name, value);
        return { redirect: to.href };
      };
      if (as === 'nobody') return back({ error: 'access_denied' });
      if (as && world.people.has(as)) {
        const code = token(`${prefix}code_`);
        codes.set(code, { who: world.people.get(as), client: asked.client_id, redirect: asked.redirect_uri, challenge: asked.code_challenge, scope: asked.scope ?? '', ends: Date.now() + 10 * 60_000 });
        return back({ code });
      }
      const choice = (id, text) => {
        const to = new URL(url);
        to.searchParams.set('as', id);
        return `<p><a href="${safe(`${to.pathname}${to.search}`)}">${safe(text)}</a></p>`;
      };
      return { status: 200, page: `<h1>${label} (made up)</h1><p>${safe(asked.client_name ?? 'An app')} wants to use your account. It returns to ${safe(new URL(asked.redirect_uri).host)}.</p>${[...world.people.values()].map((one) => choice(one.id, `Allow, as ${one.email}`)).join('')}${choice('nobody', 'Do not allow')}` };
    },
    token(form) {
      const now = Date.now();
      if (form.grant_type === 'authorization_code') {
        const held = codes.get(form.code);
        codes.delete(form.code);
        if (!held || held.ends < now || held.client !== form.client_id || held.redirect !== form.redirect_uri || createHash('sha256').update(form.code_verifier ?? '').digest('base64url') !== held.challenge) return [400, { error: 'invalid_grant' }];
        const grant = renewed({ who: held.who, client: held.client, scope: held.scope, refreshes: 0, over: false }, now);
        grants.add(grant);
        return [200, pair(grant, now)];
      }
      if (form.grant_type === 'refresh_token') {
        const held = alive().find((grant) => grant.refresh === form.refresh_token || (grant.before === form.refresh_token && now < grant.before_ends));
        if (!held || held.client !== form.client_id) return [400, { error: 'invalid_grant' }];
        if (held.refresh === form.refresh_token) {
          Object.assign(held, { before: held.refresh, before_ends: now + grace * 1000, refreshes: held.refreshes + 1 });
          renewed(held, now);
        }
        return [200, pair(held, now)];
      }
      return [400, { error: 'unsupported_grant_type' }];
    },
    revoke(form) {
      for (const grant of alive()) if ([grant.refresh, grant.access].includes(form.token)) grant.over = true;
      return [200, {}];
    },
    who(access) {
      return alive().find((grant) => grant.access === access && grant.access_ends > Date.now())?.who ?? null;
    },
    end(who) {
      for (const grant of alive()) if (grant.who === who) grant.over = true;
    },
    expire(who) {
      for (const grant of alive()) if (grant.who === who) grant.access_ends = 0;
    },
  };
}

// ---------------------------------------------------------------- answering

function reply(res, status, body, headers = {}) {
  const [type, text] = typeof body === 'string' ? ['text/html; charset=utf-8', body] : ['application/json', JSON.stringify(body)];
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...headers });
  res.end(text);
}

async function readAll(req, max = 4 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new Error('The body is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
const readForm = async (req) => Object.fromEntries(new URLSearchParams((await readAll(req)).toString('utf8')));
async function readData(req) {
  try {
    return JSON.parse((await readAll(req)).toString('utf8') || '{}');
  } catch {
    return null;
  }
}

/** Gives a file of this disk, or the part of it that was asked for. */
function giveFile(req, res, file, type, headers = {}) {
  const { size } = statSync(file);
  const asked = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  let [from, to] = [0, size - 1];
  if (asked && (asked[1] || asked[2])) {
    from = asked[1] ? Number(asked[1]) : Math.max(0, size - Number(asked[2]));
    to = asked[1] && asked[2] ? Math.min(Number(asked[2]), size - 1) : size - 1;
    if (from >= size || from > to) return reply(res, 416, {}, { 'content-range': `bytes */${size}` });
  }
  res.writeHead(asked ? 206 : 200, { 'content-type': type, 'content-length': size ? to - from + 1 : 0, 'accept-ranges': 'bytes', etag: `"${size}"`, ...(asked ? { 'content-range': `bytes ${from}-${to}/${size}` } : {}), ...headers });
  if (req.method === 'HEAD' || !size) return res.end();
  createReadStream(file, { start: from, end: to }).pipe(res);
}

// ---------------------------------------------------------------- the whole of it

export async function startServices({ port = 0, folder = null, auto = null, film = null, filmSeconds = 2, access = {}, grace = {} } = {}) {
  const mine = folder === null;
  const root = mine ? mkdtempSync(join(tmpdir(), 'openads-services-')) : resolve(folder);
  for (const name of ['films', 'files', 'bucket']) mkdirSync(join(root, name), { recursive: true, mode: 0o700 });
  const world = { auto, people: new Map(), calls: [], faults: [], jobs: new Map(), names: new Map(), files: new Map(), objects: new Map() };
  const add = (id, more) => world.people.set(id, person(id, world.people.size + 1, more));
  add('ana');
  add('ben');
  const signIns = {
    'upload-post': signInServer({ label: 'Upload-Post', prefix: 'up_oauth_', access: access['upload-post'] ?? 3600, grace: grace['upload-post'] ?? 60, world, documents: false }),
    fal: signInServer({ label: 'fal', prefix: 'fal_', access: access.fal ?? 300, grace: grace.fal ?? 0, world, documents: true }),
  };
  const urls = {};

  const note = (service, what, who, more = {}) => {
    world.calls.push({ at: new Date().toISOString(), service, what, person: who?.id ?? null, ...more });
    if (world.calls.length > 5000) world.calls.splice(0, 1000);
  };

  /** The fault that holds for a call, taking one of its turns; or null. */
  function trouble(service, places, who) {
    const at = world.faults.findIndex((fault) => fault.service === service && (!fault.where || places.includes(fault.where)) && (!fault.person || fault.person === who?.id));
    if (at < 0) return null;
    const fault = world.faults[at];
    if (Number.isInteger(fault.times) && (fault.times -= 1) <= 0) world.faults.splice(at, 1);
    return fault;
  }

  /**
   * One call, with whatever goes wrong with it. `work()` does it and answers `(res) => …`, how to say it; `refused(fault)`
   * says no as this service does.
   */
  async function handle(req, res, { service, places, who = null, work, refused }) {
    const fault = trouble(service, places, who);
    if (fault?.kind === 'slow') await sleep(fault.ms ?? 3000);
    if (fault?.kind === 'drop') return req.socket.destroy();
    if (fault?.kind === 'down') return reply(res, fault.status ?? 503, { error: 'temporarily_unavailable', error_description: 'Try again in a moment. What you have is still valid.' }, { 'retry-after': '5' });
    if (fault?.kind === 'refuse') return refused ? refused(fault, res) : reply(res, fault.status ?? 403, { error: fault.code ?? 'access_denied', message: fault.message ?? 'Refused.' });
    const answer = await work();
    if (fault?.kind === 'deaf') return req.socket.destroy();
    return answer(res);
  }

  // ------------------------------------------------------------ sign-in, the same for both services

  function signInRoutes(service, { base, paths, resource, scopes, metadata = {} }) {
    const server = signIns[service];
    const say = ([status, body]) => (res) => reply(res, status, body);
    const document = { issuer: base(), authorization_endpoint: `${base()}${paths.authorize}`, token_endpoint: `${base()}${paths.token}`, registration_endpoint: `${base()}${paths.register}`, revocation_endpoint: `${base()}${paths.revoke}`, response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'], scopes_supported: scopes, ...metadata };
    return async (req, res, url) => {
      const at = `${req.method} ${url.pathname}`;
      const go = async (where, work, more = {}) => {
        await handle(req, res, { service, places: [where], work, ...more });
        return true;
      };
      if (at === `GET /.well-known/oauth-protected-resource${new URL(resource()).pathname}`) return go('metadata', async () => say([200, { resource: resource(), authorization_servers: [base()], scopes_supported: scopes, bearer_methods_supported: ['header'] }]));
      if (at === 'GET /.well-known/oauth-authorization-server') return go('metadata', async () => say([200, document]));
      if (at === `POST ${paths.register}`) {
        const body = await readData(req);
        note(service, 'register', null, { name: body?.client_name });
        return go('register', async () => say(server.register(body)));
      }
      if (at === `GET ${paths.authorize}`) {
        note(service, 'authorize', null);
        return go('authorize', async () => {
          const { redirect, page, status } = await server.authorize(url);
          return (out) => (redirect ? out.writeHead(302, { location: redirect, 'cache-control': 'no-store' }).end() : reply(out, status, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${service}</title>${page}`));
        });
      }
      const form = [`POST ${paths.token}`, `POST ${paths.revoke}`].includes(at) ? await readForm(req) : null;
      if (!form) return false;
      const holder = [...server.grants].find((grant) => [grant.refresh, grant.before, grant.access].includes(form.refresh_token ?? form.token))?.who ?? null;
      if (at === `POST ${paths.revoke}`) {
        note(service, 'revoke', holder);
        return go('revoke', async () => say(server.revoke(form)), { who: holder });
      }
      note(service, 'token', holder, { grant: form.grant_type });
      return go('token', async () => say(server.token(form)), { who: holder, refused: (fault, out) => reply(out, 400, { error: fault.code ?? 'invalid_grant' }) });
    };
  }

  // ------------------------------------------------------------ an MCP server

  const refusedLately = [];
  /** `tools(who)` → `{ name: async (args) => what it answers }`. A `Refusal` is said as `sayNo(error)` words it. */
  function mcpServer(service, { resource, tools, keys, sayNo }) {
    return async (req, res) => {
      const given = req.headers.authorization ?? '';
      const who = given.startsWith('Bearer ') ? signIns[service].who(given.slice(7)) : ([...world.people.values()].find((one) => keys(one) === given) ?? null);
      if (req.headers.origin && !isLoopback(new URL(req.headers.origin))) return reply(res, 403, { error: 'origin_not_allowed' });
      if (!who) {
        await readAll(req).catch(() => {});
        // Upload-Post slows down an address that sends dead tokens: it counts here too, so whoever does it is seen.
        if (service === 'upload-post' && given) {
          const now = Date.now();
          while (refusedLately.length && refusedLately[0] < now - 5 * 60_000) refusedLately.shift();
          refusedLately.push(now);
          note(service, 'refused', null);
          if (refusedLately.length > 20) return reply(res, 429, { error: 'too_many_failures' }, { 'retry-after': '30' });
        }
        return reply(res, 401, { error: 'invalid_token' }, { 'www-authenticate': `Bearer resource_metadata="${new URL(resource()).origin}/.well-known/oauth-protected-resource${new URL(resource()).pathname}"` });
      }
      if (req.method === 'DELETE') return res.writeHead(204).end();
      if (req.method !== 'POST') return reply(res, 405, { error: 'method_not_allowed' }, { allow: 'POST, DELETE' });
      const message = await readData(req);
      if (!message?.method) return reply(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      if (message.id === undefined) return res.writeHead(202).end();
      const say = (result) => (out) => reply(out, 200, { jsonrpc: '2.0', id: message.id, result }, message.method === 'initialize' ? { 'mcp-session-id': token('s_', 9) } : {});
      const table = tools(who);
      if (message.method === 'initialize') return handle(req, res, { service, places: ['mcp', 'initialize'], who, work: async () => say({ protocolVersion: message.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: `${service} (made up)`, version: '0' } }) });
      if (message.method === 'tools/list') return say({ tools: Object.keys(table).map((name) => ({ name, inputSchema: { type: 'object' } })) })(res);
      if (message.method !== 'tools/call') return reply(res, 200, { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } });
      const { name, arguments: args = {} } = message.params ?? {};
      note(service, name, who, args.action ? { action: args.action } : {});
      const failed = (error) => say({ isError: true, content: [{ type: 'text', text: sayNo(error) }] });
      const work = async () => {
        if (!table[name]) return failed(new Refusal(404, 'unknown_tool', `Unknown tool: ${name}`));
        try {
          return say({ structuredContent: await table[name](args), content: [] });
        } catch (error) {
          if (error instanceof Refusal || error instanceof NetworkRefusal) return failed(error);
          throw error;
        }
      };
      return handle(req, res, { service, places: ['mcp', name, args.action].filter(Boolean), who, work, refused: (fault, out) => failed(new Refusal(fault.status ?? 403, fault.code ?? 'forbidden', fault.message ?? 'Refused.'))(out) });
    };
  }

  // ------------------------------------------------------------ Upload-Post

  /** A video or a picture fetched as TikTok would: only from this computer, and it has to be what it says. */
  async function take(address, kind) {
    const url = new URL(address);
    if (!isLoopback(url)) throw new Refusal(400, 'tiktok_ads_invalid', `${kind}_url: only an address of this computer is fetched here`);
    const answer = await fetch(url, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
    const body = answer?.ok ? Buffer.from(await answer.arrayBuffer()) : null;
    if (!body?.length || !(answer.headers.get('content-type') ?? '').startsWith(`${kind}/`)) throw new Refusal(400, 'tiktok_ads_invalid', `${kind}_url: the file could not be fetched${answer ? ` (HTTP ${answer.status})` : ''}`);
    return { bytes: body.length, sha256: sha256(body) };
  }

  const uploadPostTools = (who) => {
    const actions = adsActions(who, take, urls['upload-post']);
    const said = (value) => ({ result: { success: true, ...value } });
    const ads = async ({ action, ...args }) => {
      if (args.advertiser_id && args.advertiser_id !== who.ads?.account.advertiser_id) throw new Refusal(404, 'tiktok_ads_account_not_found', 'That ad account is not connected to this account.');
      if (!actions[action]) throw new Refusal(400, 'unknown_action', `Unknown action: ${action}`);
      return said(structuredClone(await actions[action]({ params: {}, ...args })));
    };
    const x = xAds(who, { take });
    const { upload: pin, status: pinned, ...pinterest } = pinterestAds(who, { take, publish: () => token('req_', 9) });
    const given = (table) => Object.fromEntries(Object.entries(table).map(([name, call]) => [name, async (args) => {
      const answer = await call(args);
      return answer.executed === false ? { result: answer } : said(answer);
    }]));
    return {
      ...given(x),
      ...given(pinterest),
      get_account_info: async () => said({ email: who.email, plan: who.plan, ...(who.account_id ? { account_id: who.account_id } : {}), preferences: {}, usage: { count: 0, limit: 1000 } }),
      list_users: async () => said({ profiles: who.profiles }),
      tiktok_ads_read: ads,
      manage_tiktok_ads: ads,
      create_media_upload: async ({ filename, contentType, contentLength }) => {
        const id = token('up_', 12);
        who.staged.set(id, { name: filename, type: contentType, bytes: contentLength, file: join(root, 'files', sha256(id).slice(0, 24)), there: false });
        world.files.set(id, who.staged.get(id));
        return said({ upload_id: id, upload_url: `${urls['upload-post']}/staged/${id}`, headers: { 'Content-Type': contentType } });
      },
      complete_media_upload: async ({ uploadId }) => {
        if (!who.staged.get(uploadId)?.there) throw new Refusal(409, 'upload_not_finished', 'Nothing was uploaded there.');
        return said({ media_url: `${urls['upload-post']}/media/${uploadId}` });
      },
      upload_video: async ({ user, platforms, title, videoPathOrUrl, confirmed, ...more }) => {
        const asPin = await pin?.({ platforms, videoPathOrUrl, confirmed, ...more });
        if (asPin) return asPin.executed === false ? { result: asPin } : said(asPin);
        if (confirmed !== true) return said(UNCONFIRMED);
        if (!who.profiles.some((profile) => profile.username === user)) throw new Refusal(404, 'profile_not_found', `Profile ${user} not found.`);
        if (who.plan === 'Default' && list(platforms).includes('tiktok')) throw new Refusal(403, 'plan_limit', 'The free plan does not publish to TikTok.');
        const file = await take(videoPathOrUrl, 'video');
        const id = token('req_', 9);
        who.published.set(id, { title, looks: 0, item: who.ads?.next() ?? who.number(999), ...file });
        return said({ request_id: id });
      },
      get_status: async ({ requestId }) => {
        const asPin = await pinned?.({ requestId });
        if (asPin) return asPin;
        const post = who.published.get(requestId);
        if (!post) throw new Refusal(404, 'not_found', 'Request not found.');
        if ((post.looks += 1) < 2) return said({ status: 'in_progress', results: [] });
        const handle = who.profiles[0].social_accounts.tiktok.handle;
        if (post.looks === 2) who.ads?.posts.push({ item_id: post.item, text: post.title, duration: 12 });
        return said({ status: 'completed', results: [{ platform: 'tiktok', success: true, post_id: post.item, url: `https://www.tiktok.com/@${handle}/video/${post.item}` }] });
      },
    };
  };
  const uploadPostMcp = mcpServer('upload-post', { resource: () => `${urls['upload-post']}/mcp`, tools: uploadPostTools, keys: (one) => `ApiKey up-key-${one.id}`, sayNo: (error) => error.said ?? `Upload-Post API POST /uploadposts failed (${error.status}): ${JSON.stringify({ success: false, message: error.message, code: error.code })}` });

  // ------------------------------------------------------------ fal

  /** The film of so many seconds: made once with ffmpeg, a moving picture and a sound like a voice. */
  const making = new Map();
  const voice = (seconds) => `aevalsrc='0.3*sin(2*PI*170*t)*(0.5+0.5*sin(2*PI*3.7*t))':s=48000:d=${seconds}`;
  function filmOf(seconds) {
    if (film && film !== 'sketch') return Promise.resolve(film);
    const file = join(root, 'films', `film-${seconds}.mp4`);
    if (existsSync(file)) return Promise.resolve(file);
    if (!making.has(seconds)) {
      const part = join(root, 'films', `making-${seconds}.mp4`);
      const args = ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=size=720x1280:rate=24:duration=${seconds}`, '-f', 'lavfi', '-i', voice(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '34', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', '-shortest', '-movflags', '+faststart', part];
      const done = promisify(execFile)(process.env.OPENADSTUDIO_FFMPEG || 'ffmpeg', args, { timeout: 60_000 }).then(
        () => (renameSync(part, file), file),
        (error) => {
          making.delete(seconds);
          throw new Error(`The film could not be made: ${error.message.split('\n')[0]}. ffmpeg is needed for this once, or give one with --film.`);
        }
      );
      making.set(seconds, done);
    }
    return making.get(seconds);
  }
  /** The film of a job that is its own sketch, for whoever wants to look at it: made once. */
  function drawnFilm(job) {
    if (!making.has(job.id)) {
      const sketch = [...world.files].find(([id]) => job.input.video_urls[0] === `${urls.fal}/files/${id}`)[1];
      const [part, file] = ['making', 'film'].map((name) => join(root, 'films', `${name}-${job.id}.mp4`));
      const args = ['-y', '-loglevel', 'error', '-i', sketch.file, '-f', 'lavfi', '-i', voice(job.seconds), '-map', '0:v', '-map', '1:a', '-vf', 'scale=720:1280', '-r', '24', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-t', String(job.seconds), part];
      making.set(job.id, promisify(execFile)(process.env.OPENADSTUDIO_FFMPEG || 'ffmpeg', args, { timeout: 60_000 }).then(() => (renameSync(part, file), file)));
    }
    return making.get(job.id);
  }
  const filmed = (job) => (film === 'sketch' ? drawnFilm(job) : filmOf(job.seconds));
  /** The film of one job: the same picture for all, and bytes of its own (a `free` box at the end, which every player skips), so whose it is can be told. */
  async function filmFor(job) {
    const mark = Buffer.from(`${job.who.id} ${job.id}`);
    const box = Buffer.alloc(8);
    box.writeUInt32BE(8 + mark.length);
    box.write('free', 4);
    return Buffer.concat([readFileSync(await filmed(job)), box, mark]);
  }

  const jobShown = (job, index) => {
    const url = `${urls.fal}/queue/${job.id}`;
    return { index, endpoint_id: job.endpoint, request_id: job.id, status_url: `${url}/status`, response_url: url, cancel_url: `${url}/cancel` };
  };
  async function settleJob(job) {
    if (job.status !== 'in_progress' || Date.now() < job.ends) return job;
    const id = `${job.id}/film.mp4`;
    const file = join(root, 'files', sha256(id).slice(0, 24));
    const body = await filmFor(job);
    if (job.status !== 'in_progress') return job;
    writeFileSync(file, body);
    world.files.set(id, { name: 'film.mp4', type: 'video/mp4', file, bytes: body.length, there: true, who: job.who.id });
    Object.assign(job, { status: 'completed', result: { video: { url: `${urls.fal}/files/${id}`, content_type: 'video/mp4', file_name: 'film.mp4', file_size: body.length } } });
    return job;
  }
  const cost = (endpoint, input) => (endpoint === FILMS.endpoint && Number.isFinite(input?.duration) ? Math.round(input.duration * 2 * FILMS.usd * 10_000) / 10_000 : null);
  const own = (who, id) => {
    const job = world.jobs.get(id);
    if (!job || job.who !== who) throw new Refusal(404, 'request_not_found', 'Request not found.');
    return job;
  };

  const falTools = (who) => ({
    check_account_status: async () => ({ status: who.fal, reason: who.fal === 'blocked' ? 'balance_exhausted' : null, account: { id: `acct_${who.id}`, name: `${who.id} (personal)` }, recovery: { billing_url: 'https://fal.ai/dashboard/billing' } }),
    get_pricing: async ({ endpoint_ids: ids }) => ({ prices: list(ids).includes(FILMS.endpoint) ? [{ endpoint_id: FILMS.endpoint, unit_price: FILMS.usd, unit: 'seconds' }] : [] }),
    estimate_cost: async ({ endpoint_id: endpoint, input }) => {
      const usd = cost(endpoint, input);
      return usd === null ? { status: 'unavailable' } : { status: 'estimated', estimated_cost_usd: usd };
    },
    upload_file: async ({ file_name: name, file_size: bytes }) => {
      const id = `${token('in_', 12)}/${encodeURIComponent(String(name ?? 'file'))}`;
      world.files.set(id, { name, type: null, bytes, file: join(root, 'files', sha256(id).slice(0, 24)), there: false, who: who.id });
      return { upload_url: `${urls.fal}/put/${id}`, file_url: `${urls.fal}/files/${id}`, method: 'PUT', headers: {} };
    },
    submit_jobs: async ({ requests }) => {
      const asked = list(requests);
      // A name it has seen before is refused, and the whole batch with it, whoever used the name and whatever came of it.
      const wrong = asked.map((request) => {
        const seen = request.submission_key && world.names.get(`${who.id} ${request.submission_key}`);
        if (seen) return { index: request.index, http_status: 409, status: 'duplicate_submission', message: 'This submission key was used before.' };
        const { duration, prompt, video_urls: videos } = request.input ?? {};
        const errors = [];
        if (request.endpoint_id !== FILMS.endpoint) return { index: request.index, http_status: 404, message: `Unknown endpoint: ${request.endpoint_id}` };
        if (!Number.isInteger(duration) || duration < FILMS.least || duration > FILMS.most) errors.push({ loc: ['body', 'duration'], msg: `must be a whole number between ${FILMS.least} and ${FILMS.most}` });
        if (typeof prompt !== 'string' || !prompt.trim()) errors.push({ loc: ['body', 'prompt'], msg: 'field required' });
        const sketch = [...world.files].find(([id]) => videos?.[0] === `${urls.fal}/files/${id}`)?.[1];
        if (!sketch?.there) errors.push({ loc: ['body', 'video_urls', 0], msg: 'the file could not be downloaded' });
        if (errors.length) return { index: request.index, http_status: 422, errors };
        return who.fal === 'blocked' ? { index: request.index, http_status: 403, message: 'Exhausted balance. Top up at fal.ai/dashboard/billing.' } : null;
      });
      if (wrong.some(Boolean)) throw Object.assign(new Refusal(409, 'batch_refused', 'refused'), { batch: { batch_status: 'rejected', batch_items: wrong.map((item, index) => item ?? { index, http_status: 424, message: 'Another request of the batch was refused.' }) } });
      const jobs = asked.map((request) => {
        const usd = cost(request.endpoint_id, request.input);
        const job = { id: token('job_', 12), who, endpoint: request.endpoint_id, input: request.input, name: request.submission_key ?? null, seconds: request.input.duration, usd, status: 'in_progress', at: new Date().toISOString(), ends: Date.now() + filmSeconds * 1000 };
        world.jobs.set(job.id, job);
        if (job.name) world.names.set(`${who.id} ${job.name}`, job.id);
        who.spent = Math.round((who.spent + usd) * 10_000) / 10_000;
        filmed(job).catch(() => {});
        return jobShown(job, request.index);
      });
      return { batch_status: 'accepted', jobs };
    },
    wait_for_jobs: async ({ jobs, timeout_seconds: patience = 0 }) => {
      const asked = list(jobs).map((job) => ({ index: job.index, job: own(who, job.request_id) }));
      const until = Date.now() + Math.min(25, Number(patience) || 0) * 1000;
      for (;;) {
        await Promise.all(asked.map(({ job }) => settleJob(job)));
        if (asked.every(({ job }) => job.status !== 'in_progress') || Date.now() >= until) break;
        await sleep(100);
      }
      return { jobs: asked.map(({ index, job }) => ({ index, endpoint_id: job.endpoint, request_id: job.id, status: job.status, terminal: job.status !== 'in_progress', ...(job.result ? { result: job.result } : {}), ...(job.status === 'cancelled' ? { message: 'The request was cancelled.' } : {}) })) };
    },
    cancel_job: async ({ request_id: id }) => {
      const job = own(who, id);
      if (job.status === 'in_progress') job.status = 'cancelled';
      return { status: job.status };
    },
  });
  const falMcp = mcpServer('fal', { resource: () => `${urls.fal}/mcp-relay`, tools: falTools, keys: (one) => `Key fal-key-${one.id}`, sayNo: (error) => JSON.stringify(error.batch ?? { status: 'error', error: { code: error.code, message: error.message } }) });

  // ------------------------------------------------------------ files sent to a signed place, and given back

  const no = (status, body) => (res) => reply(res, status, body);
  /** Whoever has the address may put the file there once, as big as was announced, and read it after. */
  async function putFile(req, id) {
    const held = world.files.get(id);
    if (!held || held.there || (held.type && req.headers['content-type'] !== held.type)) return no(403, { error: 'SignatureDoesNotMatch' });
    await pipeline(req, createWriteStream(held.file));
    const { size } = statSync(held.file);
    if (Number.isFinite(held.bytes) && held.bytes !== size) return no(400, { error: 'IncompleteBody', announced: held.bytes, sent: size });
    Object.assign(held, { there: true, bytes: size, type: held.type ?? req.headers['content-type'] ?? 'application/octet-stream', sha256: sha256(readFileSync(held.file)) });
    return no(200, {});
  }
  /** `/<put>/<id>` takes a file and any other address gives it. */
  const fileRoute = (service, put) => (req, res, [, where, id]) =>
    handle(req, res, { service, places: ['files'], work: async () => (where === put ? (req.method === 'PUT' ? putFile(req, id) : no(405, { error: 'MethodNotAllowed' })) : world.files.get(id)?.there ? (out) => giveFile(req, out, world.files.get(id).file, world.files.get(id).type) : no(404, { error: 'NoSuchKey' })) });
  const [stagedFile, falFile] = [fileRoute('upload-post', 'staged'), fileRoute('fal', 'put')];

  // ------------------------------------------------------------ the bucket

  const encode = (value) => encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  const hmac = (key, value) => createHmac('sha256', key).update(value).digest();
  const xml = (res, status, code, message) => reply(res, status, `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${safe(message)}</Message></Error>`, { 'content-type': 'application/xml' });

  /** Whether a request is signed as S3 asks (signature version 4), in its headers or in its address: null, or why not. */
  function signedWrong(req, url) {
    const query = [...url.searchParams];
    const inQuery = url.searchParams.has('X-Amz-Signature');
    const parsed = inQuery
      ? { credential: url.searchParams.get('X-Amz-Credential'), names: url.searchParams.get('X-Amz-SignedHeaders'), signature: url.searchParams.get('X-Amz-Signature'), date: url.searchParams.get('X-Amz-Date') }
      : { ...(/^AWS4-HMAC-SHA256 Credential=(?<credential>[^,\s]+),\s*SignedHeaders=(?<names>[^,\s]+),\s*Signature=(?<signature>[0-9a-f]{64})$/.exec(req.headers.authorization ?? '')?.groups ?? {}), date: req.headers['x-amz-date'] };
    if (!parsed.credential || !parsed.names || !parsed.signature || !/^\d{8}T\d{6}Z$/.test(parsed.date ?? '')) return ['AccessDenied', 'The request is not signed.'];
    const [key, day, region, service, end] = parsed.credential.split('/');
    if (key !== BUCKET.key) return ['InvalidAccessKeyId', 'The key is not known.'];
    if (region !== BUCKET.region || service !== 's3' || end !== 'aws4_request' || day !== parsed.date.slice(0, 8)) return ['AuthorizationQueryParametersError', 'The credential is not for this bucket.'];
    const at = Date.parse(parsed.date.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z'));
    if (inQuery ? Date.now() > at + Number(url.searchParams.get('X-Amz-Expires')) * 1000 : Math.abs(Date.now() - at) > 15 * 60_000) return ['AccessDenied', 'Request has expired'];
    const names = parsed.names.split(';');
    if (!names.includes('host')) return ['SignatureDoesNotMatch', 'The host has to be signed.'];
    const unsigned = Object.keys(req.headers).filter((name) => name.startsWith('x-amz-') && !names.includes(name));
    if (!inQuery && unsigned.length) return ['AccessDenied', `There were headers present in the request which were not signed: ${unsigned.join(', ')}`];
    const canonical = [
      req.method,
      url.pathname.split('/').map((part) => encode(decodeURIComponent(part))).join('/'),
      query.filter(([name]) => name !== 'X-Amz-Signature').map((pair) => pair.map(encode)).sort(([a, x], [b, y]) => (a < b || (a === b && x < y) ? -1 : 1)).map((pair) => pair.join('=')).join('&'),
      ...names.map((name) => `${name}:${String(req.headers[name] ?? '').trim().replace(/ +/g, ' ')}`),
      '',
      parsed.names,
      inQuery ? 'UNSIGNED-PAYLOAD' : (req.headers['x-amz-content-sha256'] ?? 'UNSIGNED-PAYLOAD'),
    ].join('\n');
    const text = ['AWS4-HMAC-SHA256', parsed.date, `${day}/${region}/s3/aws4_request`, sha256(canonical)].join('\n');
    const right = hmac(hmac(hmac(hmac(hmac(`AWS4${BUCKET.secret}`, day), region), 's3'), 'aws4_request'), text);
    const got = Buffer.from(parsed.signature, 'hex');
    return got.length === right.length && timingSafeEqual(got, right) ? null : ['SignatureDoesNotMatch', 'The signature does not match.'];
  }

  async function bucketRoute(req, res, url) {
    const wrong = signedWrong(req, url);
    const [, bucket, ...rest] = url.pathname.split('/');
    const key = rest.map(decodeURIComponent).join('/');
    note('bucket', `${req.method}${wrong ? ' refused' : ''}`, null, { key });
    if (wrong) return xml(res, 403, ...wrong);
    if (bucket !== BUCKET.name) return xml(res, 404, 'NoSuchBucket', 'The bucket does not exist.');
    const refused = (fault, out) => xml(out, fault.status ?? 403, fault.code ?? 'AccessDenied', fault.message ?? 'Access Denied');
    return handle(req, res, { service: 'bucket', places: [req.method.toLowerCase(), 'files'], refused, work: () => bucketWork(req, url, key) });
  }

  async function bucketWork(req, url, key) {
    if (!key) {
      const prefix = url.searchParams.get('prefix') ?? '';
      const found = [...world.objects].filter(([name]) => name.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1));
      const from = Number(url.searchParams.get('continuation-token') ?? 0);
      const most = Math.min(1000, Number(url.searchParams.get('max-keys') ?? 1000));
      const page = found.slice(from, from + most);
      const more = from + most < found.length;
      return (res) => reply(res, 200, `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${BUCKET.name}</Name><Prefix>${safe(prefix)}</Prefix><KeyCount>${page.length}</KeyCount><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${from + most}</NextContinuationToken>` : ''}${page.map(([name, object]) => `<Contents><Key>${safe(name)}</Key><Size>${object.bytes}</Size><ETag>&quot;${object.md5}&quot;</ETag><LastModified>${object.at}</LastModified></Contents>`).join('')}</ListBucketResult>`, { 'content-type': 'application/xml' });
    }
    const object = world.objects.get(key);
    if (req.method === 'PUT') {
      const file = join(root, 'bucket', token('', 12));
      const source = req.headers['x-amz-copy-source'];
      if (source) {
        const from = world.objects.get(decodeURIComponent(source).replace(/^\//, '').replace(`${BUCKET.name}/`, ''));
        if (!from) return (res) => xml(res, 404, 'NoSuchKey', 'The specified key does not exist.');
        writeFileSync(file, readFileSync(from.file));
        world.objects.set(key, { ...from, file, at: new Date().toISOString() });
        return (res) => reply(res, 200, `<?xml version="1.0" encoding="UTF-8"?><CopyObjectResult><ETag>&quot;${from.md5}&quot;</ETag></CopyObjectResult>`, { 'content-type': 'application/xml' });
      }
      if (req.headers['content-length'] === undefined) return (res) => xml(res, 411, 'MissingContentLength', 'You must provide the Content-Length HTTP header.');
      await pipeline(req, createWriteStream(file));
      const body = readFileSync(file);
      const said = req.headers['x-amz-content-sha256'];
      if (/^[0-9a-f]{64}$/.test(said ?? '') && said !== sha256(body)) return (res) => (rmSync(file, { force: true }), xml(res, 400, 'XAmzContentSHA256Mismatch', 'The hash of the body is another one.'));
      const md5 = createHash('md5').update(body).digest('hex');
      if (object) rmSync(object.file, { force: true });
      world.objects.set(key, { file, bytes: body.length, type: req.headers['content-type'] ?? 'application/octet-stream', md5, sha256: sha256(body), at: new Date().toISOString() });
      return (res) => reply(res, 200, '', { etag: `"${md5}"` });
    }
    if (req.method === 'DELETE') {
      if (object) rmSync(object.file, { force: true });
      world.objects.delete(key);
      return (res) => res.writeHead(204).end();
    }
    if (!object) return (res) => xml(res, 404, 'NoSuchKey', 'The specified key does not exist.');
    const shown = url.searchParams.get('response-content-disposition');
    return (res) => giveFile(req, res, object.file, url.searchParams.get('response-content-type') ?? object.type, { etag: `"${object.md5}"`, 'last-modified': new Date(object.at).toUTCString(), ...(shown ? { 'content-disposition': shown } : {}) });
  }

  // ------------------------------------------------------------ the switches

  const api = {
    /** What goes wrong from now on (the top of this file). */
    fault(fault) {
      if (!['upload-post', 'fal', 'bucket'].includes(fault?.service) || !['slow', 'down', 'refuse', 'drop', 'deaf'].includes(fault.kind)) throw new Error('A fault needs a service (upload-post, fal, bucket) and a kind (slow, down, refuse, drop, deaf).');
      world.faults.push({ ...fault });
    },
    clear: () => void (world.faults.length = 0),
    auto: (as) => void (world.auto = as ?? null),
    person({ id, ...change }) {
      if (!/^[a-z]{2,20}$/.test(id ?? '')) throw new Error('A person needs an id of small letters.');
      if (!world.people.has(id)) add(id, change);
      const who = world.people.get(id);
      count(who);
      for (const key of ['plan', 'review', 'balance', 'fal', 'brings', 'account_id']) if (key in change) who[key] = change[key];
      for (const key of ['currency', 'timezone']) if (key in change && who.ads) who.ads.account[key] = change[key];
      const shop = who.ads?.account.name.replace(/ ads$/, '') ?? who.id;
      if (change.x) giveX(who, shop, change.x);
      if (change.pinterest) givePinterest(who, shop, change.pinterest);
      if (change.email) who.email = change.raw ? String(change.email) : String(change.email).toLowerCase();
      if ('pixel' in change && who.ads) {
        if (change.pixel === null) who.ads.pixels = [];
        else who.ads.pixels.forEach((pixel) => (change.pixel === true ? hear(pixel, { event: 'CompleteRegistration', event_id: 'the first one' }) : Object.assign(pixel, { active: false, heard: [] })));
      }
      count(who);
      return who.id;
    },
    /**
     * Takes up the ads of a launch that was made elsewhere, so that somebody's own folder can be looked at with its ads and
     * its numbers. `launches`: the launch.json of a business and the earlier ones; `results`: its results/latest.json. The ad
     * account, the campaigns and the ads have the numbers they had there, and what each brought by then goes on from there.
     */
    adopt({ id, launches = [], results = null }) {
      const who = world.people.get(id);
      const own = launches.filter((launch) => launch?.account?.id && launch.campaign?.id);
      if (!who?.ads || !own.length) return;
      const { ads } = who;
      const [last] = own;
      Object.assign(ads.account, { advertiser_id: String(last.account.id), name: last.account.name, currency: last.account.currency ?? ads.account.currency, timezone: last.account.timezone ?? ads.account.timezone });
      const profile = last.settings?.profile;
      if (profile && !who.profiles.some((one) => one.username === profile)) who.profiles.unshift({ username: profile, social_accounts: { tiktok: { handle: profile, display_name: last.identity?.name ?? profile, reauth_required: false } } });
      if (profile) ads.account.profiles = [profile, ...ads.account.profiles.filter((name) => name !== profile)];
      if (last.identity?.id && !ads.identities.some((one) => one.identity_id === last.identity.id)) ads.identities.unshift({ identity_id: last.identity.id, identity_type: last.identity.type ?? 'BC_AUTH_TT', display_name: last.identity.name ?? profile, user_name: profile ?? 'theirs', identity_authorized_bc_id: last.identity.bc ?? null });
      const pixel = own.flatMap((launch) => [launch.settings?.pixel_id, ...Object.values(launch.ads ?? {}).map((ad) => ad?.pixel_id)]).find(Boolean);
      if (pixel) Object.assign(ads.pixels[0], { pixel_id: String(pixel) });
      if (pixel && !ads.pixels[0].heard.length) hear(ads.pixels[0], { event: 'CompleteRegistration', event_id: 'the first one' });
      for (const launch of own) {
        const smart = launch.settings?.goal === 'signups';
        const event = smart ? (Object.keys(TOLD).find((name) => TOLD[name][0] === launch.conversion?.optimization_event) ?? 'CompleteRegistration') : null;
        for (const [hook, ad] of Object.entries(launch.ads ?? {})) {
          if (!ad?.id) continue;
          const [campaign, group] = [String(ad.campaign_id ?? launch.campaign.id), String(ad.adgroup_id ?? launch.adgroup?.id)];
          const on = launch.status === 'live' && ['running', 'scheduled', 'in review'].includes(ad.state) && !ad.off;
          const ends = Date.parse(ad.ends_at ?? launch.adgroup?.ends_at ?? '') || Date.parse(launch.created_at) + 7 * 24 * HOUR;
          if (!ads.campaigns.has(campaign)) ads.campaigns.set(campaign, { campaign_id: campaign, name: launch.campaign.name, smart, objective: smart ? 'WEB_CONVERSIONS' : 'TRAFFIC', on });
          if (!ads.adgroups.has(group)) ads.adgroups.set(group, { adgroup_id: group, campaign_id: campaign, name: launch.adgroup?.name ?? 'Theirs', smart, budget: Number(ad.daily_budget ?? launch.settings?.daily_budget ?? 20), starts: Date.parse(ad.starts_at ?? launch.adgroup?.starts_at ?? launch.live_since ?? launch.created_at), ends, targeting: {}, pixel_id: pixel ? String(pixel) : undefined, event, on });
          if (on) for (const one of [ads.campaigns.get(campaign), ads.adgroups.get(group)]) one.on = true;
          const row = results?.launch_id === launch.id ? (results.rows ?? []).find((one) => one.hook === hook) : null;
          const had = row ? { ...row, results: row.signups_tiktok ?? row.signups ?? 0 } : null;
          // Its video and its cover are in the library of their ad account, as far as the launch says which they are.
          const { video_id: film, image_id: cover } = launch.creatives?.[hook] ?? {};
          for (const [id, kind] of [[film, 'video'], [cover, 'image']]) if (id) ads.library.set(id, { kind, name: hook });
          const info = film && cover ? { video_info: { video_id: film }, image_info: [{ web_uri: cover }], ...(ad.ai_label ? { aigc_disclosure_type: 'SELF_DISCLOSURE' } : {}) } : {};
          ads.ads.set(String(ad.id), { ad_id: String(ad.id), campaign_id: campaign, adgroup_id: group, name: ad.name ?? hook, smart, url: ad.url, on, hours: 0, since: null, days: new Map(), shares: new Map(), had, denied: ad.state === 'rejected', said: {}, texts: smart && (ad.text ?? launch.settings.ad_text) ? [ad.text ?? launch.settings.ad_text] : [], creatives: [{ id: ads.next(), info }] });
        }
      }
      count(who);
    },
    /** The pixel of their site hears `times` of an event, from the page or from the site's server. */
    pixel({ id, event, times = 1, ...more }) {
      const who = world.people.get(id);
      if (!who?.ads?.pixels.length || typeof event !== 'string') throw new Error('A pixel needs somebody that has one, and an event.');
      for (let one = 0; one < times; one += 1) hear(who.ads.pixels[0], { event, event_id: token('e_', 6), ...more });
    },
    pass: (hours) => world.people.forEach((who) => [() => count(who, hours), () => who.x?.count(hours), () => who.pinterest?.count(hours)].forEach((of) => of())),
    /** Somebody as they are kept here, with what is inside their accounts: for a test that looks at what was really made. */
    who: (id) => world.people.get(id),
    films: () => world.jobs.forEach((job) => job.status === 'in_progress' && (job.ends = 0)),
    revoke: (id, service) => signIns[service].end(world.people.get(id)),
    expire: (id, service) => signIns[service].expire(world.people.get(id)),
    /** What was asked, narrowed by any of its fields: `world.calls({ service: 'fal', what: 'submit_jobs', person: 'ana' })`. */
    calls: (like = {}) => world.calls.filter((call) => Object.entries(like).every(([key, value]) => call[key] === value)),
    /** Every token it gave, with whose it is: for a test that looks for them where they must not be. */
    tokens: () => Object.entries(signIns).flatMap(([service, { grants }]) => [...grants].flatMap((grant) => [grant.access, grant.refresh, grant.before].filter(Boolean).map((token) => ({ service, person: grant.who.id, token })))),
    /** Everything it holds, with no token in it. */
    state: () => ({
      auto: world.auto,
      faults: world.faults,
      people: Object.fromEntries(
        [...world.people.values()].map((who) => {
          count(who);
          return [
            who.id,
            {
              email: who.email,
              plan: who.plan,
              shop: who.shop,
              signed_in: Object.fromEntries(Object.entries(signIns).map(([service, { grants }]) => [service, [...grants].filter((grant) => grant.who === who && !grant.over).map(({ client, refreshes }) => ({ client, refreshes }))])),
              fal: { status: who.fal, spent: who.spent, jobs: [...world.jobs.values()].filter((job) => job.who === who).map(({ id, name, seconds, usd, status }) => ({ id, name, seconds, usd, status })) },
              tiktok: who.ads && {
                advertiser_id: who.ads.account.advertiser_id,
                pixels: who.ads.pixels.map(({ pixel_id: id, pixel_code: code, ...pixel }) => ({ id, code, ...pixel })),
                buttons: [...who.ads.portfolios.values()],
                library: [...who.ads.library].map(([id, item]) => ({ id, ...item })),
                campaigns: [...who.ads.campaigns.values()].map(shownCampaign),
                adgroups: [...who.ads.adgroups.values()].map(shownGroup),
                ads: [...who.ads.ads.values()].map((ad) => ({ ...shownAd(who, ad), hours: Math.round(ad.hours * 100) / 100, spend: Number(numbersOf(who, ad).spend), brought: broughtBy(who, ad) })),
              },
              posts: who.ads?.posts ?? [],
            },
          ];
        })
      ),
      bucket: [...world.objects].map(([key, { bytes, type, sha256: hash }]) => ({ key, bytes, type, sha256: hash })),
      calls: world.calls.slice(-200),
    }),
  };

  async function control(req, res, url) {
    const at = `${req.method} ${url.pathname.slice('/control'.length)}`;
    if (at === 'GET ') return reply(res, 200, api.state());
    if (at === 'DELETE /fault') return api.clear(), reply(res, 200, { ok: true });
    const body = await readData(req);
    const act = { 'POST /auto': () => api.auto(body.as), 'POST /fault': () => api.fault(body), 'POST /person': () => api.person(body), 'POST /adopt': () => api.adopt(body), 'POST /pixel': () => api.pixel(body), 'POST /pass': () => api.pass(Number(body.hours)), 'POST /films': () => api.films(), 'POST /revoke': () => api.revoke(body.id, body.service), 'POST /expire': () => api.expire(body.id, body.service) }[at];
    if (!act) return reply(res, 404, { error: 'There is no such switch. They are at the top of scripts/fake-services.mjs.' });
    try {
      act();
      reply(res, 200, { ok: true });
    } catch (error) {
      reply(res, 400, { error: error.message });
    }
  }

  // ------------------------------------------------------------ what a site and its server tell TikTok

  const pixelNamed = (code) => [...world.people.values()].flatMap((who) => (who.ads?.pixels ?? []).map((pixel) => ({ who, pixel }))).find(({ pixel }) => pixel.pixel_code === code) ?? null;
  /** TikTok's script, and what it sends from the page. */
  async function siteRoute(req, res, url) {
    if (url.pathname.endsWith('.js')) {
      const code = url.searchParams.get('sdkid') ?? '';
      const text = pixelNamed(code) ? `(${tiktokScript})(window, ${JSON.stringify(code)}, ${JSON.stringify(`${urls['upload-post']}/i18n/pixel/track`)});` : '';
      return res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }).end(text);
    }
    const { pixel: code, properties = {}, ...event } = (await readData(req)) ?? {};
    const { who, pixel } = pixelNamed(code) ?? {};
    note('tiktok', 'page', who, { code, ...event, ...properties });
    if (pixel) hear(pixel, { event: event.event, event_id: event.event_id ?? null, ...properties, page: event.url });
    return res.writeHead(204, { 'access-control-allow-origin': '*' }).end();
  }
  /** What a site's own server sends. TikTok answers 200 also when it says no: its `code` tells. */
  async function serverRoute(req, res) {
    const body = await readData(req);
    const say = (code, message) => reply(res, 200, { code, message, request_id: token('', 9), data: {} });
    const who = [...world.people.values()].find((one) => req.headers['access-token'] === `events-token-${one.id}`) ?? null;
    note('tiktok', 'server', who, { code: body?.event_source_id, events: body?.data });
    if (!who) return say(40105, 'Access token is incorrect or has been revoked.');
    const { pixel } = pixelNamed(body?.event_source_id) ?? {};
    if (!who.ads?.pixels.includes(pixel)) return say(40002, 'No permission to operate pixel code.');
    if (body.event_source !== 'web') return say(40002, 'event_source: Invalid value');
    for (const one of list(body.data)) {
      if (typeof one.event !== 'string' || !one.event) return say(40002, 'data.event: Missing data for required field.');
      if (!Number.isInteger(one.event_time) || Math.abs(Date.now() / 1000 - one.event_time) > 7 * 86_400) return say(40002, 'data.event_time: Invalid timestamp');
      if (!/^https?:\/\//.test(one.page?.url ?? '')) return say(40002, 'data.page.url: Missing data for required field.');
      if (one.event_id !== undefined && typeof one.event_id !== 'string') return say(40002, 'data.event_id: Not a valid string.');
    }
    if (!list(body.data).length) return say(40002, 'data: Missing data for required field.');
    for (const one of body.data) hear(pixel, { event: one.event, event_id: one.event_id ?? null, from: 'server', value: one.properties?.value, currency: one.properties?.currency, page: one.page.url });
    return say(0, 'OK');
  }

  // ------------------------------------------------------------ the three servers

  const base = (service) => () => urls[service];
  const routes = {
    'upload-post': (() => {
      let signIn = null;
      return async (req, res, url) => {
        if (url.pathname === '/control' || url.pathname.startsWith('/control/')) return control(req, res, url);
        if (url.pathname === '/mcp') return uploadPostMcp(req, res);
        if (url.pathname.startsWith('/i18n/pixel/')) return siteRoute(req, res, url);
        if (`${req.method} ${url.pathname}` === 'POST /open_api/v1.3/event/track/') return serverRoute(req, res);
        const file = /^\/(staged|media)\/([\w-]+)$/.exec(url.pathname);
        if (file) return stagedFile(req, res, file);
        const me = /^\/api\/uploadposts\/(me|ads\/tiktok\/accounts)$/.exec(url.pathname);
        if (me) {
          const who = [...world.people.values()].find((one) => (req.headers.authorization ?? '').toLowerCase() === `apikey up-key-${one.id}`);
          return who ? reply(res, 200, me[1] === 'me' ? { success: true, email: who.email, plan: who.plan } : { success: true, accounts: who.ads ? [who.ads.account] : [] }) : reply(res, 401, { success: false, message: 'Invalid or expired token' });
        }
        signIn ??= signInRoutes('upload-post', { base: base('upload-post'), paths: { authorize: '/oauth/authorize', token: '/token', register: '/register', revoke: '/revoke' }, resource: () => `${urls['upload-post']}/mcp`, scopes: ['mcp.full'] });
        return (await signIn(req, res, url)) || reply(res, 404, { error: 'not_found' });
      };
    })(),
    fal: (() => {
      let signIn = null;
      return async (req, res, url) => {
        if (url.pathname === '/mcp-relay') return falMcp(req, res);
        const file = /^\/(put|files)\/(.+)$/.exec(url.pathname);
        if (file) return falFile(req, res, file);
        if (url.pathname.startsWith('/v1/')) {
          const who = [...world.people.values()].find((one) => req.headers.authorization === `Key fal-key-${one.id}`);
          if (!who) return reply(res, 401, { error: 'Invalid key' });
          return url.pathname === '/v1/account/billing' ? reply(res, 200, { username: who.id, credits: { current_balance: who.fal === 'blocked' ? 0 : 24.5, currency: 'USD' } }) : reply(res, 200, { prices: [] });
        }
        signIn ??= signInRoutes('fal', { base: base('fal'), paths: { authorize: '/oauth2/authorize', token: '/oauth2/token', register: '/oauth2/register', revoke: '/oauth2/revoke' }, resource: () => `${urls.fal}/mcp-relay`, scopes: ['openid', 'profile', 'email', 'offline_access'], metadata: { client_id_metadata_document_supported: true } });
        return (await signIn(req, res, url)) || reply(res, 404, { error: 'not_found' });
      };
    })(),
    bucket: bucketRoute,
  };

  const servers = [];
  for (const [index, service] of Object.keys(routes).entries()) {
    const server = http.createServer((req, res) => {
      routes[service](req, res, new URL(req.url, urls[service])).catch((error) => {
        note(service, 'broke', null, { error: error.message });
        console.error(`fake-services, ${service}: ${error.message}`);
        if (res.headersSent) res.destroy();
        else reply(res, 500, { error: error.message });
      });
    });
    await new Promise((done, fail) => server.once('error', fail).listen(port ? port + index : 0, HOST, done));
    urls[service] = `http://${HOST}:${server.address().port}`;
    servers.push(server);
  }

  return {
    ...api,
    folder: root,
    urls: { uploadPost: urls['upload-post'], fal: urls.fal, bucket: urls.bucket, control: `${urls['upload-post']}/control` },
    /** What OpenAdStudio is told, to talk to these and to nobody else. */
    env: { OPENADSTUDIO_UPLOAD_POST_API: `${urls['upload-post']}/api`, OPENADSTUDIO_UPLOAD_POST_MCP: `${urls['upload-post']}/mcp`, OPENADSTUDIO_FAL_API: `${urls.fal}/v1`, OPENADSTUDIO_FAL_MCP: `${urls.fal}/mcp-relay` },
    /** What to add for the bucket to keep the files, instead of a folder. */
    r2: { OPENADSTUDIO_STORAGE: 'r2', OPENADSTUDIO_R2_ENDPOINT: urls.bucket, OPENADSTUDIO_R2_BUCKET: BUCKET.name, OPENADSTUDIO_R2_KEY_ID: BUCKET.key, OPENADSTUDIO_R2_SECRET: BUCKET.secret, OPENADSTUDIO_R2_REGION: BUCKET.region },
    async close() {
      for (const server of servers) server.closeAllConnections();
      await Promise.all(servers.map((server) => new Promise((done) => server.close(done))));
      if (mine) rmSync(root, { recursive: true, force: true });
    },
  };
}

// ---------------------------------------------------------------- a small browser

/**
 * Somebody with a browser of their own at the web version (`url` is its address): cookies are kept, pages are followed
 * where they send, and what the page asks goes with its token as the page sends it.
 */
export function visitor(url) {
  const jar = new Map();
  const base = new URL(url);
  const self = {
    token: null,
    cookies: jar,
    /** One request with this browser's cookies, as it is answered: a page that sends elsewhere is not followed. */
    async ask(method, path, { body = null, headers = {} } = {}) {
      const to = new URL(path, base);
      const own = to.host === base.host;
      const answer = await fetch(to, {
        method,
        redirect: 'manual',
        headers: { ...(own && jar.size ? { cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; ') } : {}), ...(method !== 'GET' && own ? { origin: base.origin } : {}), ...(body && !Buffer.isBuffer(body) && typeof body === 'object' ? { 'content-type': 'application/json' } : {}), ...headers },
        body: body && !Buffer.isBuffer(body) && typeof body === 'object' ? JSON.stringify(body) : (body ?? undefined),
      });
      if (own) {
        for (const line of answer.headers.getSetCookie()) {
          const [, name, value] = /^([^=]+)=([^;]*)/.exec(line);
          if (!value || /max-age=0\b/i.test(line)) jar.delete(name);
          else jar.set(name, value);
        }
      }
      return answer;
    },
    /** Goes to a page and on to wherever it sends, `as` somebody at the sign-in pages. */
    async go(path, { as = null, most = 10 } = {}) {
      let to = new URL(path, base);
      for (let step = 0; step < most; step += 1) {
        if (as && /\/oauth2?\/authorize$/.test(to.pathname) && to.host !== base.host) to.searchParams.set('as', as);
        const answer = await self.ask('GET', to.href);
        const next = answer.headers.get('location');
        if (!next) return Object.assign(answer, { at: to.href });
        await answer.arrayBuffer().catch(() => {});
        to = new URL(next, to);
      }
      throw new Error(`It went round and round: ${to.href}`);
    },
    /** Opens the dashboard and keeps the page's token. */
    async open() {
      const page = await (await self.go('/')).text();
      self.token = /<meta name="openads-token" content="([^"]+)"/.exec(page)?.[1] ?? null;
      return page;
    },
    /** Signs in with Upload-Post as `who` and opens the dashboard. Throws with what the page says when that did not go well. */
    async signIn(who) {
      const last = await (await self.go('/auth/upload-post?again=1', { as: who })).text();
      await self.open();
      if (!self.token) throw new Error(`${who} is not signed in. The page says: ${/<h1>([^<]*)/.exec(last)?.[1] ?? last.slice(0, 300)} ${/door-(?:note|line)"[^>]*>([^<]+)/.exec(last)?.[1] ?? ''}`);
      return self;
    },
    /** Connects fal from the page, as `who` there. Answers the address the browser ends at. */
    async connectFal(who) {
      const { status, body, text } = await self.api('POST', '/api/connections/fal/oauth', {});
      if (status !== 200) throw new Error(`fal could not be connected: ${text.slice(0, 300)}`);
      const last = await self.go(body.url, { as: who });
      await last.arrayBuffer();
      return last.at;
    },
    /** What the page asks of its server: `{ status, body }`. */
    async api(method, path, body = null, headers = {}) {
      const answer = await self.ask(method, path, { body, headers: { ...(self.token ? { 'x-openads-token': self.token } : {}), ...headers } });
      const text = await answer.text();
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        // not JSON: the status says the rest
      }
      return { status: answer.status, body: parsed, text, headers: answer.headers };
    },
    async get(path, headers = {}) {
      const answer = await self.ask('GET', path, { headers });
      return { status: answer.status, headers: answer.headers, body: Buffer.from(await answer.arrayBuffer()) };
    },
  };
  return self;
}

// ---------------------------------------------------------------- as a command

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  if (args.includes('--help')) {
    console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1).filter((line, index, all) => all.slice(0, index + 1).every((one) => one.startsWith('//'))).map((line) => line.slice(3)).join('\n'));
    process.exit(0);
  }
  const world = await startServices({ port: Number(flag('--port')) || 0, folder: flag('--folder'), auto: flag('--auto'), film: flag('--film') });
  const lines = Object.entries(world.env).map(([name, value]) => `export ${name}=${value}`);
  const bucket = Object.entries(world.r2).map(([name, value]) => `# export ${name}=${value}`);
  const text = [...lines, '# To keep the files in the bucket instead of a folder:', ...bucket, ''].join('\n');
  if (flag('--env')) writeFileSync(flag('--env'), text, { mode: 0o600 });
  console.log(`${text}\nThe switches: ${world.urls.control}\nCtrl+C ends it.`);
  for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => world.close().then(() => process.exit(0)));
}
