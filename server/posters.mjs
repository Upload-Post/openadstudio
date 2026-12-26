import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { findChrome, withPage } from './chrome.mjs';
import { VERSION, ensureDir, home } from './config.mjs';

/**
 * A still of each ad, so the library shows the ads and not only text about them.
 *
 * The link of an ad was written by a model that had just read the open web, so
 * it is never fetched. It is only read: if it is a YouTube video, the video id
 * is taken out of it, checked, and the request is built here against YouTube's
 * thumbnail host. Nothing but that id leaves this computer.
 *
 * An ad library has no such address to build. There the research, when it reads
 * the library in a real browser, notes where the ad's own picture was loaded
 * from (`still_url`). That address is also written by a model, so it is fetched
 * only when it is plain https on one of the image hosts of the ad platforms
 * (STILL_HOSTS): one GET, to a server that serves nothing but media.
 *
 * The research often cannot note that address: the browser extension it reads with
 * keeps signed addresses from it. For an ad of Meta's library the link is then the
 * ad's own public page (libraryTarget): only the ad's number is taken from it, the
 * page is opened in a Chrome of OpenAdStudio's own that is signed in nowhere (chrome.mjs),
 * and the picture it shows is fetched under the same rules, or kept as it is drawn.
 *
 * Redirects are refused, sizes are capped, and what comes back is kept only if
 * its first bytes are a JPEG, PNG or WebP. Stills are cached outside the
 * workspace, where the agent cannot put files of its own. Those addresses are
 * signed and stop working after some days, so the stills are fetched as soon as
 * the research ends (warmStills) and kept.
 *
 * OPENADSTUDIO_POSTERS=off turns the fetching off: only stills already cached are shown.
 */

const YOUTUBE_STILLS = 'https://i.ytimg.com';
/** Where the ad platforms serve the pictures of their ads from. A noted address anywhere else is never asked for. */
export const STILL_HOSTS = ['fbcdn.net', 'cdninstagram.com', 'tiktokcdn.com', 'tiktokcdn-us.com', 'tiktokcdn-eu.com'];

const MAX_IMAGE = 1536 * 1024;
const TIMEOUT_MS = 8000;
const RETRY_AFTER_MS = 6 * 60 * 60 * 1000;
const AT_ONCE = 3;

/** The video an ad link points at, or null when it is anything else. `shape` is the frame to reserve for it. */
export function posterTarget(sourceUrl) {
  let url;
  try {
    url = new URL(sourceUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase().replace(/^(?:www|m)\./, '');

  if (host === 'youtube.com' || host === 'youtu.be') {
    const inPath = url.pathname.match(/^\/(shorts|embed|live)\/([^/]+)\/?$/);
    const id = host === 'youtu.be' ? url.pathname.slice(1).replace(/\/$/, '') : url.pathname === '/watch' ? url.searchParams.get('v') : inPath?.[2];
    if (!/^[A-Za-z0-9_-]{11}$/.test(id ?? '')) return null;
    return { kind: 'youtube', id, shape: inPath?.[1] === 'shorts' ? 'tall' : 'wide' };
  }

  return null;
}

/** The picture the research noted for an ad, if it sits on one of the hosts above; null for anything else. */
export function stillTarget(stillUrl) {
  let url;
  try {
    url = new URL(stillUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (!STILL_HOSTS.some((allowed) => host.endsWith(`.${allowed}`))) return null;
  // The signature in the query changes on every visit; the path names the picture.
  return { kind: 'noted', id: `${host}${url.pathname}`, url: url.href, shape: 'free' };
}

/**
 * The public page of one ad in Meta's Ad Library, or null for any other link. The research cannot hand over the
 * address of the ad's picture (the browser extension it reads with keeps signed addresses from it), so OpenAdStudio reads
 * the picture from this page itself (libraryStill). The page asked for is rebuilt from the ad's number alone.
 */
export function libraryTarget(sourceUrl) {
  let url;
  try {
    url = new URL(sourceUrl);
  } catch {
    return null;
  }
  const id = url.searchParams.get('id') ?? '';
  if (url.protocol !== 'https:' || url.hostname.toLowerCase().replace(/^(?:www|m)\./, '') !== 'facebook.com' || !/^\/ads\/library\/?$/.test(url.pathname) || !/^\d{6,24}$/.test(id)) return null;
  return { kind: 'library', id, url: `https://www.facebook.com/ads/library/?id=${id}`, shape: 'free' };
}

/**
 * What to fetch for an ad: the video's own still when its link is a video, else the picture the research noted, else
 * the ad's own page in Meta's library.
 */
export const adTarget = (ad) => posterTarget(ad?.source_url) ?? stillTarget(ad?.still_url) ?? libraryTarget(ad?.source_url);

/** What kind of image these bytes are, judged by the bytes and never by what the sender claimed. */
export function imageType(bytes) {
  if (!bytes || bytes.length < 16) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** One GET to a fixed address: no redirects, a time limit, and never more than `max` bytes read. */
async function get(address, max, fetchImpl) {
  try {
    const response = await fetchImpl(address, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'user-agent': `OpenAdStudio/${VERSION}`, accept: '*/*' } });
    if (!response.ok || !response.body) return null;
    if (Number(response.headers.get('content-length')) > max) return null;
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > max) return null;
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } catch {
    return null;
  }
}

async function image(address, fetchImpl) {
  const bytes = await get(address, MAX_IMAGE, fetchImpl);
  return imageType(bytes) ? bytes : null;
}

async function youtubeStill(target, fetchImpl) {
  // Shorts have an upright still of their own; every video has the small 16:9 one.
  const names = target.shape === 'tall' ? ['oar2.jpg', 'hq720.jpg', 'mqdefault.jpg'] : ['hq720.jpg', 'mqdefault.jpg'];
  for (const name of names) {
    const bytes = await image(`${YOUTUBE_STILLS}/vi/${target.id}/${name}`, fetchImpl);
    if (bytes) return bytes;
  }
  return null;
}

const LIBRARY_MS = 20_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Run in the library's page: the ad's own picture, as `{ src, clip, video }`, or null while it is not drawn yet. Only
 * the window that names this ad's number is read (the page behind it lists the advertiser's other ads), and in it the
 * largest picture or video: `src` is the picture's address (a video's is its poster) when it sits on one of the ad
 * platforms' hosts, `clip` is where it is drawn.
 */
const inLibrary = (id) => `(() => {
  const dialog = [...document.querySelectorAll('[role="dialog"]')].find((el) => el.innerText.includes(${JSON.stringify(id)}));
  if (!dialog) return null;
  const hosts = ${JSON.stringify(STILL_HOSTS)};
  const allowed = (src) => { try { const u = new URL(src); return u.protocol === 'https:' && hosts.some((h) => u.hostname.endsWith('.' + h)); } catch { return false; } };
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: Math.max(0, r.x + scrollX), y: Math.max(0, r.y + scrollY), width: r.width, height: r.height }; };
  const found = [];
  for (const img of dialog.querySelectorAll('img')) {
    const clip = box(img); const src = img.currentSrc || img.src;
    if (clip.width >= 80 && clip.height >= 80 && img.complete && img.naturalWidth >= 200 && allowed(src)) found.push({ src, clip, area: clip.width * clip.height, video: false });
  }
  for (const video of dialog.querySelectorAll('video')) {
    const clip = box(video);
    if (clip.width >= 80 && clip.height >= 80) found.push({ src: allowed(video.poster) ? video.poster : null, clip, area: clip.width * clip.height, video: true });
  }
  found.sort((a, b) => b.area - a.area);
  return found[0] ?? null;
})()`;

/**
 * The picture of an ad read from its own page in Meta's library, in a Chrome of OpenAdStudio's own that is signed in nowhere
 * (chrome.mjs): the picture's file when the page names one, else what the page draws there (a video with no poster).
 * `open` is withPage, or a stand-in. Null when the page never shows the ad (removed, or a wall in front of it).
 */
async function libraryStill(target, fetchImpl, open) {
  try {
    return await open(target.url, async (page) => {
      const until = Date.now() + LIBRARY_MS;
      for (let round = 0; Date.now() < until; round += 1) {
        const found = await page.evaluate(inLibrary(target.id));
        const noted = found?.src ? stillTarget(found.src) : null;
        const bytes = noted ? await image(noted.url, fetchImpl) : null;
        if (bytes) return bytes;
        // A video with no poster, or a picture whose file would not come: what is drawn there, once it had time to load.
        if (found?.clip && (!found.video || round >= 6)) {
          const drawn = await page.shot(found.clip);
          if (imageType(drawn) && drawn.length <= MAX_IMAGE) return drawn;
        }
        await sleep(600);
      }
      return null;
    });
  } catch {
    return null;
  }
}

/**
 * What opens a library page: OpenAdStudio's own Chrome, or null when there is none to use (not installed, pictures turned
 * off, or under the test runner, which never starts a browser or reaches a site).
 */
export const libraryReader = () => (process.env.NODE_TEST_CONTEXT || process.env.OPENADSTUDIO_POSTERS === 'off' || !findChrome() ? null : withPage);

const cacheDir = () => ensureDir(join(home(), 'cache', 'posters'));
// Hashed, so two ids that differ only in case never share a file on a case-insensitive disk.
const cacheKey = (target) => createHash('sha256').update(`${target.kind}:${target.id}`).digest('hex').slice(0, 32);
/** The name of the file its still is kept in, or null for an ad that has none to ask for. */
export const stillName = (ad) => (adTarget(ad) ? `${cacheKey(adTarget(ad))}.img` : null);

function cached(key) {
  const file = join(cacheDir(), `${key}.img`);
  if (!existsSync(file) || statSync(file).size > MAX_IMAGE) return null;
  const bytes = readFileSync(file);
  const type = imageType(bytes);
  return type ? { bytes, type } : null;
}

const pending = new Map();
let running = 0;
const queue = [];

/** At most a few requests leave at once, however many cards ask together. */
function slot() {
  if (running < AT_ONCE) {
    running += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => queue.push(resolve));
}

function release() {
  const next = queue.shift();
  if (next) next();
  else running -= 1;
}

async function fetchStill(target, key, fetchImpl, library) {
  await slot();
  try {
    const bytes = target.kind === 'youtube' ? await youtubeStill(target, fetchImpl) : target.kind === 'library' ? await libraryStill(target, fetchImpl, library) : await image(target.url, fetchImpl);
    const dir = cacheDir();
    if (!bytes) {
      // Remember the miss for a while, so a video without a still is not asked for on every page view.
      writeFileSync(join(dir, `${key}.none`), '', { mode: 0o600 });
      return null;
    }
    const tmp = join(dir, `${key}.${process.pid}.tmp`);
    writeFileSync(tmp, bytes, { mode: 0o600 });
    renameSync(tmp, join(dir, `${key}.img`));
    return { bytes, type: imageType(bytes) };
  } finally {
    release();
  }
}

/**
 * The still for an ad (or for a bare video link): `{ bytes, type }`, or null when there is none.
 * Served from the cache when it is there; fetched once otherwise.
 */
export async function poster(ad, { fetchImpl = globalThis.fetch, enabled = process.env.OPENADSTUDIO_POSTERS !== 'off', library = libraryReader() } = {}) {
  const target = typeof ad === 'string' ? posterTarget(ad) : adTarget(ad);
  if (!target) return null;
  const key = cacheKey(target);
  const hit = cached(key);
  if (hit) return hit;
  if (!enabled) return null;
  // With no Chrome to open the library with, nothing is asked and no miss is written: it is tried once there is one.
  if (target.kind === 'library' && !library) return null;

  const miss = join(cacheDir(), `${key}.none`);
  if (existsSync(miss) && Date.now() - statSync(miss).mtimeMs < RETRY_AFTER_MS) return null;

  if (!pending.has(key)) pending.set(key, fetchStill(target, key, fetchImpl, library).finally(() => pending.delete(key)));
  return pending.get(key);
}

/**
 * Fetch, now, the stills the research has just noted: their addresses are signed
 * and expire. Never throws and never takes long; what is missed is tried again
 * when the page asks. Returns how many ads have a still afterwards.
 */
export async function warmStills(ads, { fetchImpl = globalThis.fetch, enabled = process.env.OPENADSTUDIO_POSTERS !== 'off', library = libraryReader(), budgetMs = null } = {}) {
  const wanted = ads.filter((ad) => adTarget(ad));
  if (!wanted.length) return 0;
  let timer;
  // A picture read from a library page takes a browser and a few seconds each: more time when there are some.
  budgetMs ??= library && wanted.some((ad) => adTarget(ad).kind === 'library') ? 120_000 : 45_000;
  const all = Promise.all(wanted.map((ad) => poster(ad, { fetchImpl, enabled, library }).catch(() => null)));
  const done = await Promise.race([all, new Promise((resolve) => (timer = setTimeout(() => resolve(null), budgetMs)))]);
  clearTimeout(timer);
  return (done ?? []).filter(Boolean).length;
}
