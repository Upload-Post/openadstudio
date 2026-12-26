import { randomBytes, timingSafeEqual } from 'node:crypto';

import { cloud } from './config.mjs';
import { mediaHosts } from './files.mjs';

/**
 * The dashboard holds API keys and can start agent runs, so a web page the user
 * happens to visit must not be able to drive it. Three checks:
 *
 * - the server listens on loopback only;
 * - the Host header must be the loopback address we bound (blocks DNS rebinding);
 * - every /api call carries a per-start token in a custom header. A cross-site
 *   page cannot read the token (no CORS) and cannot send the header without a
 *   preflight, which is never answered.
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

export const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'no-store',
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
