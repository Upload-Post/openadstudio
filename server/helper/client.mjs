import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, renameSync, rmSync, statSync, statfsSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { request as overHttp } from 'node:http';
import { request as overHttps } from 'node:https';
import { basename, dirname } from 'node:path';

import { HOSTED, VERSION } from '../config.mjs';
import { UserError } from '../workspace.mjs';
import { openFetch } from './guard.mjs';
import { proxyHere } from './proxy.mjs';

/**
 * What the helper asks of OpenAdStudio on the web (docs/web.md, "Routes for the helper"), always with the ticket of one piece
 * of work, and the two things it does with big files: bringing them and sending them, whole, checked by their hash, and
 * picked up where they were left when the connection drops.
 *
 * The ticket goes to OpenAdStudio and nowhere else: an address that OpenAdStudio gives for a file is signed by itself, and may be
 * of a store that is not ours. No answer is followed to another address.
 */

/**
 * This piece of work is over: it ended, it was stopped, or its six hours are gone. Nothing more is asked with its ticket.
 * `unheard`: what ends it had been sent just before and its answer was lost on the way, so that is what ended it.
 */
export class Over extends UserError {}
/** What an agent is told when they pressed Stop. */
export const STOPPED = 'This piece of work was stopped, on the dashboard or by an agent, and it is over. Leave it there and tell them.';

const LIMITS = {
  /** An answer of OpenAdStudio: all the text of a business. */
  answer: 64 * 1024 * 1024,
  ask: 30_000,
  /** A film that sends nothing for this long is asked for again. */
  quiet: 30_000,
  tries: 5,
  /** The most a request may hold (docs/web.md). */
  body: 1024 * 1024,
  /** The most a file that is brought may have: OpenAdStudio itself takes none of more (files.mjs SENT). */
  file: 200 * 1024 * 1024,
  /** What is left free on the disk of this computer whatever comes. */
  spare: 100 * 1024 * 1024,
};

const loopback = (host) => ['localhost', '127.0.0.1', '[::1]'].includes(host);

/** Where OpenAdStudio is, for this helper: `OPENADSTUDIO_URL`, over https, or http only on this same computer. */
export function addressOf(env = process.env) {
  const said = String(env.OPENADSTUDIO_URL || HOSTED || '').trim();
  if (!said) throw new UserError('OPENADSTUDIO_URL is not set, so this helper does not know whose OpenAdStudio it works for. Tell them to add it again with the line their dashboard gives.');
  let url;
  try {
    url = new URL(said);
  } catch {
    throw new UserError(`OPENADSTUDIO_URL is not an address: “${said.slice(0, 120)}”.`);
  }
  if (!(url.protocol === 'https:' || (url.protocol === 'http:' && loopback(url.hostname))) || url.username || url.password) throw new UserError('OPENADSTUDIO_URL has to start with https://. Plain http is only for this same computer.');
  return url.origin + url.pathname.replace(/\/+$/, '');
}

/** A ticket as it is written, or a sentence: an agent may hand over the id of the run instead. */
export function readTicket(value) {
  const ticket = String(value ?? '').trim();
  if (!/^[0-9a-f]{12}-[0-9a-z]{20}$/i.test(ticket)) throw new UserError('That is not a ticket. It is what the tool work of openadstudio-web answers after “ticket”: twelve characters, a dash and twenty more.');
  return ticket;
}
/** Whose work a ticket is, which it says itself: to keep the files of two people apart. */
export const personOf = (ticket) => ticket.slice(0, 12).toLowerCase();

const sleep = (ms, signal) =>
  new Promise((done, stop) => {
    const end = () => {
      clearTimeout(timer);
      stop(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', end);
      done();
    }, ms);
    signal?.addEventListener('abort', end, { once: true });
  });
/** How long to wait before each new try. */
const pause = (count) => Math.min(15_000, 700 * 2 ** count);

const isHere = (address) => {
  try {
    return loopback(new URL(String(address)).hostname);
  } catch {
    return true;
  }
};
/** Why nothing came back of `address`, in words, from what the system calls it, and what the proxy of this computer has to do with it. */
export function why(error, address = null) {
  const code = String(error?.cause?.code ?? error?.code ?? '');
  const proxy = address && !isHere(address) ? proxyHere() : null;
  if (proxy && !proxy.used) return `this computer goes out through a proxy, said in ${proxy.name}, and ${proxy.why ?? 'this program was not started through it'}`;
  const through = proxy ? `, through the proxy that ${proxy.name} says` : '';
  if (code === 'ERR_PROXY_TUNNEL' || (proxy && /cancelled|tunnel/i.test(String(error?.cause?.message ?? error?.message)))) return `the proxy of this computer, the one ${proxy?.name ?? 'HTTPS_PROXY'} says, did not let it through`;
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)) return `its name was not found${through}: this computer may be offline`;
  if (code === 'ECONNREFUSED') return `nothing answers there${through}`;
  if (error?.name === 'TimeoutError' || /TIMEOUT/.test(code)) return `it took too long${through}`;
  if (/CERT|SSL|TLS/i.test(code)) return `its certificate is not good${through}`;
  return `the connection was lost${through}`;
}

/** The sha256 of a file, in hex. */
export async function hashOf(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** Moves a finished file to its name. On Windows somebody looking at the old one holds it a moment. */
export async function settle(from, to) {
  for (let count = 0; ; count += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code) || count >= 10) throw error;
      await sleep(100 * (count + 1));
    }
  }
}

/** An address OpenAdStudio gave for a file: https, or this same computer when OpenAdStudio itself is on it. */
function fileAddress(value, base) {
  const url = new URL(String(value), `${base}/`);
  if (url.protocol === 'https:' || (url.protocol === 'http:' && loopback(url.hostname) && loopback(new URL(base).hostname))) return url;
  throw new UserError('OpenAdStudio gave an address for a file that is not safe to open. Update the helper, or tell whoever runs OpenAdStudio.');
}

/**
 * One piece of work at OpenAdStudio. `about` is what this computer has (doctor.mjs aboutHere), said with every request.
 * Every call takes `{ signal }`. What goes wrong comes as a UserError an agent can act on, and `Over` when the ticket is.
 */
export function createClient({ base = addressOf(), ticket, about = '', fetchImpl = openFetch, wait = sleep }) {
  const headers = { 'x-openads-ticket': ticket, 'x-openads-helper': about, 'user-agent': `openadstudio-helper/${VERSION}`, accept: 'application/json' };

  /** Asks, and asks again when it is not known whether it was heard: every call here may be repeated. `last`: this is what ends the work. */
  async function ask(method, path, body = null, { signal = null, timeout = LIMITS.ask, tries = 4, last = false } = {}) {
    const sent = body === null ? null : Buffer.from(JSON.stringify(body));
    if (sent && sent.length > LIMITS.body) throw new UserError('That is more than OpenAdStudio takes at once (1 MB of text). Make the longest file shorter.');
    let unheard = false;
    for (let count = 0; ; count += 1) {
      signal?.throwIfAborted();
      let response;
      let text;
      try {
        const limit = AbortSignal.timeout(timeout);
        response = await fetchImpl(`${base}${path}`, { method, redirect: 'manual', headers: { ...headers, ...(sent ? { 'content-type': 'application/json' } : {}) }, body: sent ?? undefined, signal: signal ? AbortSignal.any([signal, limit]) : limit });
        text = await read(response, LIMITS.answer);
      } catch (error) {
        signal?.throwIfAborted();
        if (error instanceof UserError) throw error;
        unheard = true;
        if (count + 1 >= tries) throw new UserError(`OpenAdStudio does not answer at ${base} (${why(error, base)}). Look at the connection and call the same tool again: nothing is lost.`);
        await wait(pause(count), signal);
        continue;
      }
      let answer = null;
      try {
        answer = JSON.parse(text);
      } catch {
        // Not JSON: said below, by its status.
      }
      const said = typeof answer?.error === 'string' ? answer.error : null;
      if (response.status === 200 && answer && typeof answer === 'object') return answer;
      if (response.status === 410) throw Object.assign(new Over(`${said ?? 'This work is over.'} Its ticket is not good any more.`), { unheard: unheard && last });
      // Busy or starting: it says when to come back, or is asked a little later.
      if ((response.status === 429 || response.status >= 500) && count + 1 < tries) {
        const after = Number(response.headers.get('retry-after'));
        await wait(after > 0 ? Math.min(after, 60) * 1000 : pause(count), signal);
        continue;
      }
      if (response.status === 429) throw new UserError('OpenAdStudio has been asked too much in a short time. Wait a minute and call the same tool again.');
      if (response.status === 413) throw new UserError('That is more than OpenAdStudio takes at once. Make the longest file shorter.');
      if (response.status >= 500) throw new UserError(`${said ?? `OpenAdStudio is not working right now (${response.status}).`} Wait a minute and call the same tool again: nothing is lost.`);
      if (said) throw new UserError(said);
      if (response.status === 401 || response.status === 403) throw new UserError('OpenAdStudio does not know this ticket. Ask for another one with the tool work of openadstudio-web.');
      throw new UserError(`What answers at ${base} is not OpenAdStudio. Look at OPENADSTUDIO_URL in the settings of openadstudio-helper.`);
    }
  }

  /**
   * Whether what ends the work is on its way, or was taken. OpenAdStudio says of a line of the page that comes after it that the
   * work is over: that is its own doing, and its own answer, still to come, is the one that counts.
   */
  let ending = false;

  return {
    base,
    /** The work and its files. Asked again when an address of a file has ended. */
    job: (options) => ask('GET', '/helper/job', null, options),
    /** A line on the page, or none: only that the work goes on. Answers whether the person pressed Stop. */
    async say(text = null, options) {
      if (ending) return false;
      try {
        const { stop } = await ask('POST', '/helper/say', text ? { text: String(text).slice(0, 300) } : {}, { tries: 1, timeout: 10_000, ...options });
        return stop === true && !ending;
      } catch (error) {
        if (ending && error instanceof Over) return false;
        throw error;
      }
    },
    check: (plan, options) => ask('POST', '/helper/check', { plan }, options),
    /** The server's half of what comes after runs before it answers: it may read pictures from other sites. */
    async send(body, options) {
      const last = body.done === true;
      ending = last;
      try {
        const answer = await ask('POST', '/helper/send', body, { timeout: 180_000, last, ...options });
        // Not taken: there is something to put right, and the work goes on.
        if (answer.ok === false) ending = false;
        return answer;
      } catch (error) {
        if (!(error instanceof Over)) ending = false;
        throw error;
      }
    },
    /** Where to put each file. One the store has already is not in the answer. */
    async places(files, options) {
      const { puts } = await ask('POST', '/helper/uploads', { files }, options);
      const known = new Set(files.map((file) => file.path));
      const out = new Map();
      for (const put of Array.isArray(puts) ? puts : []) if (known.has(put?.path) && typeof put.upload === 'string') out.set(put.path, put);
      return out;
    },
    bring: async (file, to, options = {}) => bringFile({ ...file, url: file.url ? fileAddress(file.url, base) : null }, to, { fetchImpl, wait, ...options, fresh: options.fresh ? async () => fileAddress(await options.fresh(), base) : null }),
    put: async (place, file, options) => putFile({ ...place, url: fileAddress(place.url, base) }, file, options),
  };
}

/** The text of an answer, up to `max` bytes. */
async function read(response, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > max) throw new UserError('OpenAdStudio answered with more than the helper takes.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const sizeOf = (file) => (existsSync(file) ? statSync(file).size : 0);
const inMb = (bytes) => `${(Math.max(1, Math.round(bytes / 1e6))).toLocaleString('en-US')} MB`;
/** The bytes that are free where `dir` is, or null when this system does not say. */
function freeIn(dir) {
  try {
    const { bavail, bsize } = statfsSync(dir);
    return bavail * bsize;
  } catch {
    return null;
  }
}

/**
 * Brings `url` to `to`: into a file beside it that carries the hash in its name, so what came before is only gone on with
 * when it is of the same file, and moved to its name once every byte is there and the hash is right. `fresh` answers
 * another address when this one has ended. With no `sha256` the length is all there is to check. Never more than a file of
 * OpenAdStudio has (`most`), whatever is said of it or comes, nor more than there is room for here (`free`, for tests).
 */
export async function bringFile({ url, bytes = null, sha256 = null }, to, { signal = null, fresh = null, fetchImpl = openFetch, wait = sleep, redirect = 'error', quiet = LIMITS.quiet, tries = LIMITS.tries, most = LIMITS.file, free = freeIn } = {}) {
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
  const part = `${to}.${sha256 ? sha256.slice(0, 12) : 'new'}.part`;
  if (!sha256) rmSync(part, { force: true });
  const name = basename(to);
  const tooLong = (said) => new UserError(`${name} ${said} ${inMb(most)}, the most a file of OpenAdStudio has, so it was not brought. Tell whoever runs OpenAdStudio.`);
  if (bytes !== null && !(bytes >= 0 && bytes <= most)) throw tooLong(`is said to have ${inMb(bytes)}, more than`);
  const room = free(dirname(to));
  if (room !== null && room - LIMITS.spare < (bytes ?? 0) - sizeOf(part)) throw new UserError(`There is no room on this computer for ${name}${bytes === null ? '' : `, which has ${inMb(bytes)}`}: ${inMb(room)} are free. Make room and call the same tool again.`);
  let address = url;
  let damaged = 0;
  let tooMuch = false;
  for (let failed = 0; ; ) {
    signal?.throwIfAborted();
    const have = sizeOf(part);
    if (bytes !== null && have > bytes) rmSync(part, { force: true });
    if (bytes === null || sizeOf(part) !== bytes || bytes === 0) {
      const from = sizeOf(part);
      let size = from;
      const limit = new AbortController();
      let timer = null;
      const alive = () => {
        clearTimeout(timer);
        timer = setTimeout(() => limit.abort(Object.assign(new Error('quiet'), { name: 'TimeoutError' })), quiet);
      };
      try {
        alive();
        const response = await fetchImpl(address, { headers: from ? { range: `bytes=${from}-` } : {}, redirect, signal: signal ? AbortSignal.any([signal, limit.signal]) : limit.signal });
        if ([401, 403, 404, 410].includes(response.status) && fresh && failed + 1 < tries) {
          // Signed addresses end after a while: the work is asked for another one.
          await response.body?.cancel().catch(() => {});
          failed += 1;
          address = await fresh();
          continue;
        }
        const goesOn = response.status === 206 && new RegExp(`^bytes ${from}-`).test(response.headers.get('content-range') ?? '');
        if (response.status === 416) {
          // More was asked than there is: what was here is not of this file.
          rmSync(part, { force: true });
          throw new Error('it is not as long as it should be');
        }
        if (!(response.status === 200 || goesOn) || !response.body) throw Object.assign(new Error(`it answered ${response.status}`), { status: response.status });
        const out = await open(part, goesOn ? 'a' : 'w', 0o600);
        size = goesOn ? from : 0;
        try {
          for await (const chunk of response.body) {
            alive();
            if (bytes !== null && size + chunk.length > bytes) throw new Error('it is longer than it should be');
            if (size + chunk.length > most) {
              tooMuch = true;
              throw tooLong('goes on for more than');
            }
            // A disk that is full is not a connection that drops: trying again would not help.
            await out.appendFile(chunk).catch((error) => {
              throw new UserError(`${name} could not be written on this computer (${error.code ?? error.message}). ${error.code === 'ENOSPC' ? 'The disk is full: make room and call the same tool again.' : 'Look at the folder and call the same tool again.'}`);
            });
            size += chunk.length;
          }
        } finally {
          await out.close();
        }
        if (bytes !== null && size < bytes) throw new Error('it was cut short');
      } catch (error) {
        if (tooMuch) rmSync(part, { force: true });
        signal?.throwIfAborted();
        if (error instanceof UserError) throw error;
        // A long file over a bad line drops many times: only the tries that brought nothing count.
        failed = size > from ? 1 : failed + 1;
        const reason = error?.status ? error.message : why(error, address);
        if (failed >= tries) throw Object.assign(new UserError(`${name} could not be brought (${reason}). Call the same tool again: what came already is kept.`), { reason });
        await wait(pause(failed - 1), signal);
        continue;
      } finally {
        clearTimeout(timer);
      }
    }
    if (sha256 && (await hashOf(part)) !== sha256) {
      rmSync(part, { force: true });
      damaged += 1;
      if (damaged > 1) throw new UserError(`${name} arrived damaged twice. Call the same tool again in a while.`);
      continue;
    }
    await settle(part, to);
    return to;
  }
}

/**
 * Sends a file to where OpenAdStudio said, with the headers it said. Not with fetch: a store that signed the length refuses a
 * body whose length is not said first. Answers when it is taken; throws with `ended: true` when the address is over.
 */
export function putFile({ url, method = 'PUT', headers = {} }, file, { signal = null, quiet = 60_000 } = {}) {
  const bytes = statSync(file).size;
  return new Promise((done, stop) => {
    const body = createReadStream(file);
    let settled = false;
    const end = (error, value) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', gone);
      body.destroy();
      if (error) {
        ask.destroy();
        stop(error);
      } else done(value);
    };
    const gone = () => end(signal.reason ?? new Error('Stopped.'));
    const ask = (url.protocol === 'https:' ? overHttps : overHttp)(url, { method, headers: { ...headers, 'content-length': String(bytes) } }, (response) => {
      let said = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => (said = (said + chunk).slice(0, 2000)));
      response.on('end', () => {
        if (response.statusCode >= 200 && response.statusCode < 300) return end(null, { status: response.statusCode });
        const words = /<Message>([^<]{1,200})/.exec(said)?.[1] ?? null;
        end(Object.assign(new Error(words ?? `it answered ${response.statusCode}`), { status: response.statusCode, ended: [401, 403, 404, 410].includes(response.statusCode) }));
      });
      response.on('error', (error) => end(error));
    });
    ask.setTimeout(quiet, () => end(Object.assign(new Error('quiet'), { name: 'TimeoutError' })));
    // An answer that came while the file was still on its way out (a refusal) is the one that counts.
    ask.on('error', (error) => setTimeout(() => end(error), 200));
    body.on('error', (error) => end(error));
    if (signal?.aborted) return gone();
    signal?.addEventListener('abort', gone, { once: true });
    body.pipe(ask);
  });
}

/**
 * Sends the files a task leaves: `files` as `[{ path, file, type }]`. Asks where each goes, sends the ones the store does
 * not have, three at a time, and tries again what the connection dropped, with a new address when the old one ended.
 * Answers `[{ path, upload }]`, what `send` names them by. `sent` keeps what is there already (`<path>:<hash>` → upload),
 * so a send that is put right does not send a video twice.
 */
export async function sendFiles(client, files, { signal = null, emit = () => {}, sent = new Map(), wait = sleep, tries = LIMITS.tries } = {}) {
  const all = await Promise.all(files.map(async ({ path, file, type }) => ({ path, file, type, bytes: statSync(file).size, sha256: await hashOf(file) })));
  const mark = ({ path, sha256 }) => `${path}:${sha256}`;
  const due = all.filter((one) => !sent.has(mark(one)));
  const ask = (some) => client.places(some.map(({ path, bytes, sha256, type }) => ({ path, bytes, sha256, type })), { signal });
  if (due.length) {
    const places = await ask(due);
    const queue = due.filter((one) => {
      if (places.has(one.path)) return true;
      // The store has this very file at this very path.
      sent.set(mark(one), null);
      return false;
    });
    const mb = queue.reduce((sum, one) => sum + one.bytes, 0) / 1e6;
    if (queue.length) emit(`Sending ${queue.length === 1 ? basename(queue[0].file) : `${queue.length} files`} (${mb < 1 ? 'under 1' : Math.round(mb)} MB).`);
    let next = 0;
    let broken = null;
    const one = async () => {
      while (next < queue.length && !broken) {
        const item = queue[next];
        next += 1;
        for (let count = 0; ; count += 1) {
          signal?.throwIfAborted();
          const place = places.get(item.path);
          try {
            await client.put(place, item.file, { signal });
            sent.set(mark(item), place.upload);
            break;
          } catch (error) {
            signal?.throwIfAborted();
            if (error instanceof UserError) throw error;
            if (count + 1 >= tries) throw new UserError(`${basename(item.file)} could not be sent (${error.status ? error.message : why(error, /^https?:/.test(place.url) ? place.url : client.base)}). Call the same tool again: what was sent already is kept.`);
            await wait(pause(count), signal);
            const again = await ask([item]);
            if (!again.has(item.path)) {
              // It did arrive: only its answer was lost.
              sent.set(mark(item), null);
              break;
            }
            places.set(item.path, again.get(item.path));
          }
        }
      }
    };
    const lanes = await Promise.allSettled(Array.from({ length: Math.min(3, queue.length) }, () => one().catch((error) => {
      broken ??= error;
      throw error;
    })));
    if (lanes.some((lane) => lane.status === 'rejected')) throw broken;
  }
  return all.filter((one) => sent.get(mark(one))).map((one) => ({ path: one.path, upload: sent.get(mark(one)) }));
}
