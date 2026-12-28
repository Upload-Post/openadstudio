import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';

import { cloud, home, readJson, writeJson } from './config.mjs';
import { mediaHosts } from './files.mjs';
import { dropWays } from './instance.mjs';

/**
 * The dashboard holds API keys and can start agent runs, so a web page the user
 * happens to visit must not be able to drive it, nor another user of this
 * computer, who reaches the same address. Four checks:
 *
 * - the server listens on loopback only;
 * - the Host header must be the loopback address we bound (blocks DNS rebinding);
 * - every /api call carries a per-start token in a custom header. A cross-site
 *   page cannot read the token (no CORS) and cannot send the header without a
 *   preflight, which is never answered;
 * - the page, which carries that token, is only given to a browser that
 *   `openadstudio` opened (createDoor).
 *
 * The page's own files, the stills of the ads (/posters/…) and the videos
 * OpenAdStudio makes (/creative/…) are plain GETs with no token: they hold no key,
 * and the stills and videos are also refused to any request another site
 * makes (see sameSiteFetch).
 *
 * In the web version (docs/web.md) nobody but the gateway reaches this server:
 * it listens on a socket in the person's own folder, the gateway has checked
 * the session, and every request still carries the token (see passedOn).
 */

export function createToken() {
  return randomBytes(32).toString('hex');
}

/**
 * Who gets the page of the local panel. `openadstudio` opens an address with a code that is good once, and the code becomes
 * a cookie that no page can read. What the cookie holds is kept with the data, for its owner only, so a browser that has it
 * goes on after a restart; its name goes by it, for the panels of two data folders to be open in one browser.
 *
 * Whoever opens a browser there does it through a page in the data folder (instance.mjs openBrowser). The panel takes these
 * away, because it is still there a minute later.
 */
const WAY_MS = 60_000;
export function createDoor(port, { ways = WAY_MS } = {}) {
  const file = join(home(), 'browser.json');
  let key = readJson(file)?.key;
  if (!/^[0-9a-f]{64}$/.test(key ?? '')) writeJson(file, { key: (key = createToken()) });
  // What a panel that was ended in that minute left.
  dropWays();
  const pass = `openadstudio-${createHash('sha256').update(key).digest('hex').slice(0, 8)}=${key}`;
  const codes = new Set();
  return {
    cookie: `${pass}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${400 * 24 * 3600}`,
    /** An address that lets one browser in. Only the last ones given are good: nobody opens twenty. */
    address() {
      const code = randomBytes(16).toString('base64url');
      codes.add(code);
      if (codes.size > 20) codes.delete([...codes][0]);
      setTimeout(() => dropWays(ways / 2), ways).unref();
      return `http://127.0.0.1:${port}/?key=${code}`;
    },
    lets: (req, url) => codes.delete(url.searchParams.get('key')) || String(req.headers.cookie ?? '').split(/; */).some((one) => tokenMatches(one, pass)),
  };
}

export function allowedHosts(port) {
  return new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
}

export function hostAllowed(hostHeader, port) {
  return typeof hostHeader === 'string' && allowedHosts(port).has(hostHeader.toLowerCase());
}

export function originAllowed(originHeader, port) {
  if (originHeader === undefined) return true; // same-origin GETs and non-browser clients send none
  return [...allowedHosts(port)].some((host) => originHeader === `http://${host}`);
}

export function tokenMatches(given, expected) {
  if (typeof given !== 'string') return false;
  // By their bytes: a letter with an accent is one letter and two bytes, and two of different lengths cannot be compared.
  const [one, other] = [Buffer.from(given), Buffer.from(expected)];
  return one.length === other.length && timingSafeEqual(one, other);
}

export function apiAllowed(req, token, port) {
  return originAllowed(req.headers.origin, port) && tokenMatches(req.headers['x-openads-token'], token);
}

/** The same for a request the gateway passed on: there is no host to look at, and a page of any other address is turned away. */
export function passedOn(req, token) {
  const { origin } = req.headers;
  return (origin === undefined || origin === cloud()?.url) && tokenMatches(req.headers['x-openads-token'], token);
}

/**
 * Images and videos cannot carry the token header, so their routes are held to
 * requests the dashboard's own page makes. Browsers say where a request comes
 * from in Sec-Fetch-Site; another site embedding the address is turned away.
 */
export function sameSiteFetch(req) {
  const site = req.headers['sec-fetch-site'];
  return site === undefined || site === 'same-origin' || site === 'none';
}

/** What no page of ours uses. The browser then refuses it to whatever runs there, without asking the person. */
export const UNUSED = ['camera', 'microphone', 'geolocation', 'payment', 'usb', 'display-capture'].map((name) => `${name}=()`).join(', ');

export const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  // Whoever opened this page keeps no hold of its window. The sign-ins leave and come back in the same tab, so none needs one.
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': UNUSED,
  'Cache-Control': 'no-store',
};

/**
 * What a browser is answered that came with a code: it has its cookie, and goes on by itself to the page. It is not sent on
 * with a redirect, because it may come from a file, and a browser that began somewhere else shows no such cookie on the way.
 */
const ON = "location.replace('/' + location.hash)";
export const GOES_ON = {
  headers: { ...SECURITY_HEADERS, 'Content-Security-Policy': `default-src 'none'; script-src 'sha256-${createHash('sha256').update(ON).digest('base64')}'; frame-ancestors 'none'`, 'Content-Type': 'text/html; charset=utf-8' },
  body: `<!doctype html><meta charset="utf-8"><title>OpenAdStudio</title><script>${ON}</script>\n`,
};

/**
 * The same headers for an answer sent now. In the web version pictures and videos may be kept in a bucket, and the page
 * then loads them from there (files.mjs): that one address is allowed for them, and nothing else is.
 */
export function securityHeaders() {
  const hosts = cloud() ? mediaHosts().filter((host) => /^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/i.test(host)) : [];
  if (!hosts.length) return SECURITY_HEADERS;
  const policy = SECURITY_HEADERS['Content-Security-Policy'].replace(/(img-src [^;]+|media-src [^;]+)/g, `$1 ${hosts.join(' ')}`);
  return { ...SECURITY_HEADERS, 'Content-Security-Policy': policy };
}
