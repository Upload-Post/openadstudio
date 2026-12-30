// Going to an address that somebody else gave: the site of a business (brand.mjs), or where an agent is called (wake.mjs).
// On the server it could be a way into its own network, so every address is looked up here, checked to be of the open
// internet, and gone to by its number and by no other.
import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { pipeline } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

import { onServer } from './config.mjs';
import { outdoors, privateIp } from './files.mjs';

/**
 * Refuses an address that is not a public web page: another scheme, this machine, or a private network. Answers the
 * numbers its name has: whoever goes there goes to one of these. On the web, where the machine and its network are not the
 * owner's, only the usual two ports, and none of the names that stay indoors.
 */
export async function publicAddress(address, lookup = dnsLookup) {
  const url = new URL(address);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('not a web address');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host || /^localhost$|\.local$|\.internal$/i.test(host)) throw new Error('not a public address');
  if (onServer() && (url.port || url.username || url.password || !outdoors(url))) throw new Error('not a public address');
  const found = (isIP(host) ? [{ address: host }] : await lookup(host, { all: true })).map(({ address: number }) => ({ address: number, family: isIP(number) }));
  if (!found.length || found.some((entry) => privateIp(entry.address))) throw new Error('not a public address');
  return found;
}

const UNPACK = { gzip: createGunzip, 'x-gzip': createGunzip, deflate: createInflate, br: createBrotliDecompress };

/**
 * One request to the numbers that were checked (`found`) and to nowhere else. `fetch` would look the name up again for
 * itself, and whoever owns the name may answer another number by then: one of the inside of the server. It follows no
 * redirect. Answers what is read of a `Response`.
 */
export function askThere(address, { method = 'GET', headers = {}, body = null, signal = null } = {}, found) {
  const url = new URL(address);
  return new Promise((resolve, reject) => {
    const asked = (url.protocol === 'https:' ? https : http).request(
      url,
      {
        method,
        // A connection of its own: one kept from before may be to another number.
        agent: false,
        headers: { ...headers, 'accept-encoding': 'gzip, deflate, br', ...(body === null ? {} : { 'content-length': Buffer.byteLength(body) }) },
        ...(signal ? { signal } : {}),
        lookup: (_host, { all }, done) => (all ? done(null, found) : done(null, found[0].address, found[0].family)),
      },
      (answer) => {
        const packed = answer.headers['content-encoding'];
        const unpack = Object.hasOwn(UNPACK, packed ?? '') ? UNPACK[packed]() : null;
        const status = answer.statusCode;
        resolve({
          status,
          ok: status >= 200 && status < 300,
          // The size a packed one says it has is not that of what is in it, which is counted as it is read.
          headers: { get: (name) => (unpack && name === 'content-length' ? null : (answer.headers[name] ?? null)) },
          body: unpack ? pipeline(answer, unpack, () => {}) : answer,
        });
      }
    );
    asked.on('error', reject);
    asked.end(body ?? undefined);
  });
}

/**
 * Says something to an address of theirs, as JSON, and answers `{ status, text }`: what it says back is read as far as it
 * takes to know how it went. Only https, and nothing of the answer is followed.
 */
export async function tellThere(address, { headers = {}, body, ms = 15_000, asker = askThere, lookup = dnsLookup }) {
  if (new URL(address).protocol !== 'https:') throw new Error('not a public address');
  const found = await publicAddress(address, lookup);
  const answer = await asker(address, { method: 'POST', headers: { 'user-agent': 'OpenAdStudio', 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) }, found);
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of answer.body ?? []) {
      chunks.push(chunk);
      size += chunk.length;
      if (size > 16_384) break;
    }
  } finally {
    answer.body?.destroy?.();
  }
  return { status: answer.status, text: Buffer.concat(chunks).toString('utf8') };
}
