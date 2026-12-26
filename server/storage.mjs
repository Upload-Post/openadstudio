// The bucket where the web version keeps films, videos, stills and sketches: Cloudflare R2, or any other that speaks S3.
// Requests are signed here (signature version 4) with Node's own crypto, so there is no library to trust with the keys.
// It knows nothing of people or of folders: files.mjs says which key is whose, and nothing else calls it but files.mjs and
// the gateway.
import { createHash, createHmac } from 'node:crypto';
import { Readable } from 'node:stream';
import { setTimeout as pauseFor } from 'node:timers/promises';

const EMPTY = createHash('sha256').update('').digest('hex');
/** What is signed when the body comes as a stream and its hash is not known before it is sent. */
const UNSIGNED = 'UNSIGNED-PAYLOAD';
/** The longest a signed address may last: seven days, in every S3. */
export const LONGEST_LINK = 7 * 24 * 3600;
/** How often a call is made again when nobody answered or the bucket was busy, and how long nothing may move. */
export const PATIENCE = { tries: 4, pause: 400, quiet: 30_000 };

/**
 * What the bucket answered when it did not do what was asked. `message` is in words for whoever is waiting; `code` and
 * `status` are the bucket's own. `passing`: asking again later may work.
 */
export class StorageError extends Error {
  constructor(message, { code = null, status = null, passing = false, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'StorageError';
    Object.assign(this, { code, status, passing });
  }
}

// ---------------------------------------------------------------- signing

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const hmac = (key, value) => createHmac('sha256', key).update(value).digest();
/** As S3 wants it: every byte but letters, digits and "-._~". */
const encode = (text) => encodeURIComponent(text).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
/** "20130524T000000Z". */
const stampOf = (at) => new Date(at).toISOString().replace(/[-:]|\.\d{3}/g, '');
const tidy = (value) => String(value).trim().replace(/\s+/g, ' ');
const byName = ([a, x], [b, y]) => (a === b ? (x < y ? -1 : x > y ? 1 : 0) : a < b ? -1 : 1);

/** The query as it is signed and as it is sent: the same text for both, sorted. */
const queryText = (query) => Object.entries(query).map(([name, value]) => [encode(name), encode(String(value))]).sort(byName).map((pair) => pair.join('=')).join('&');

/** The signature of one request: `path` and `query` already encoded, `headers` the ones that are signed, all in small letters. */
function signatureOf({ method, path, query, headers, payload, secret, region, stamp }) {
  const names = Object.keys(headers).sort();
  const canonical = [method, path, query, ...names.map((name) => `${name}:${tidy(headers[name])}`), '', names.join(';'), payload].join('\n');
  const scope = `${stamp.slice(0, 8)}/${region}/s3/aws4_request`;
  const key = ['s3', 'aws4_request'].reduce(hmac, hmac(hmac(`AWS4${secret}`, stamp.slice(0, 8)), region));
  return { scope, names: names.join(';'), signature: hmac(key, ['AWS4-HMAC-SHA256', stamp, scope, sha256(canonical)].join('\n')).toString('hex') };
}

/** The headers a request goes with, signed: the ones given, the time, the hash of the body and the authorization. */
export function signRequest({ method, host, path, query = {}, headers = {}, payload = EMPTY, keyId, secret, region, at }) {
  const stamp = stampOf(at);
  const sent = { ...Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value])), 'x-amz-content-sha256': payload, 'x-amz-date': stamp };
  const { scope, names, signature } = signatureOf({ method, path, query: queryText(query), headers: { ...sent, host }, payload, secret, region, stamp });
  return { ...sent, authorization: `AWS4-HMAC-SHA256 Credential=${keyId}/${scope},SignedHeaders=${names},Signature=${signature}` };
}

/** The query of an address that is signed: whoever has it may do that one thing until it ends, with the `headers` it names. */
export function signLink({ method, host, path, query = {}, headers = {}, seconds, keyId, secret, region, at }) {
  const stamp = stampOf(at);
  const signed = { ...headers, host };
  const all = {
    ...query,
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${keyId}/${stamp.slice(0, 8)}/${region}/s3/aws4_request`,
    'X-Amz-Date': stamp,
    'X-Amz-Expires': seconds,
    'X-Amz-SignedHeaders': Object.keys(signed).sort().join(';'),
  };
  const text = queryText(all);
  return `${text}&X-Amz-Signature=${signatureOf({ method, path, query: text, headers: signed, payload: UNSIGNED, secret, region, stamp }).signature}`;
}

// ---------------------------------------------------------------- settings

const NAMES = { endpoint: 'OPENADSTUDIO_R2_ENDPOINT', bucket: 'OPENADSTUDIO_R2_BUCKET', keyId: 'OPENADSTUDIO_R2_KEY_ID', secret: 'OPENADSTUDIO_R2_SECRET' };
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

/** The bucket this process is told to use, or null: `{ settings }`, or `{ problem }` in one line when it cannot be used. */
export function storageSettings(env = process.env) {
  if (env.OPENADSTUDIO_STORAGE !== 'r2') return null;
  const settings = { ...Object.fromEntries(Object.entries(NAMES).map(([name, variable]) => [name, (env[variable] ?? '').trim()])), region: (env.OPENADSTUDIO_R2_REGION ?? '').trim() || 'auto' };
  const missing = Object.entries(NAMES).filter(([name]) => !settings[name]).map(([, variable]) => variable);
  if (missing.length) return { problem: `OPENADSTUDIO_STORAGE is r2 and ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set.` };
  let url;
  try {
    url = new URL(settings.endpoint);
  } catch {
    return { problem: 'OPENADSTUDIO_R2_ENDPOINT is not an address.' };
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.includes(url.hostname))) return { problem: 'OPENADSTUDIO_R2_ENDPOINT has to be an https address.' };
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,62}$/.test(settings.bucket)) return { problem: 'OPENADSTUDIO_R2_BUCKET is not the name of a bucket.' };
  return { settings };
}

// ---------------------------------------------------------------- the bucket

/** A key that says one thing in every way of reading it: no empty part, no "." or "..", nothing a path or a log would twist. */
function checked(key) {
  const parts = typeof key === 'string' ? key.split('/') : [];
  if (!parts.length || Buffer.byteLength(key) > 1024 || parts.some((part) => !part || part === '.' || part === '..') || /[\u0000-\u001f\u007f\\]/.test(key)) throw new StorageError('That is not the name of a kept file.', { code: 'BadKey' });
  return key;
}

const plain = (text) => text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (all, hex, number, name) => (name ? { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name.toLowerCase()] : String.fromCodePoint(hex ? parseInt(hex, 16) : Number(number))));
/** What one element of the bucket's XML says, or null. */
const tag = (xml, name) => {
  const found = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml);
  return found ? plain(found[1]) : null;
};

/** A refusal in words. The bucket's own code goes with it, for whoever runs the server. */
function refusal(status, xml) {
  const code = tag(xml, 'Code');
  const passing = status >= 500 || status === 429 || ['SlowDown', 'RequestTimeout', 'InternalError', 'ServiceUnavailable'].includes(code);
  const said = code ? ` (${code})` : ` (HTTP ${status})`;
  if (status === 404) return new StorageError(`That file is not in the store of files${said}.`, { code, status });
  if (passing) return new StorageError(`The store of files is busy${said}. Try again in a minute.`, { code, status, passing });
  return new StorageError(`The store of files refused what it was asked${said}.`, { code, status });
}

/** Gives up when nothing has moved for `ms`: `stir()` says something did, `rest()` that there is nothing more to wait for. */
function patience(ms, signal) {
  const control = new AbortController();
  const stop = () => control.abort(signal.reason);
  let timer = null;
  const rest = () => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  };
  const stir = () => {
    clearTimeout(timer);
    timer = setTimeout(() => control.abort(new StorageError('The store of files stopped answering. Try again in a minute.', { passing: true })), ms);
    timer.unref?.();
  };
  if (signal?.aborted) stop();
  else signal?.addEventListener('abort', stop, { once: true });
  stir();
  return { signal: control.signal, stir, rest };
}

/**
 * One bucket. `head`, `put`, `get`, `copy`, `remove` and `list` ask it; `readLink` and `writeLink` only sign, and ask
 * nothing. A call that nobody answered, or that found the bucket busy, is made again a few times: every one of them can
 * be, for nothing here is ever added to.
 */
export function createStorage({ endpoint, bucket, keyId, secret, region = 'auto' }, { fetchImpl = (...args) => globalThis.fetch(...args), now = () => Date.now(), tries = PATIENCE.tries, pause = PATIENCE.pause, quiet = PATIENCE.quiet } = {}) {
  const base = new URL(endpoint);
  // The bucket is a part of the path: R2 has one name for all of an account's buckets, and a stand-in has one address.
  const root = `${base.pathname.replace(/\/+$/, '')}/${encode(bucket)}`;
  const pathOf = (key) => `${root}/${checked(key).split('/').map(encode).join('/')}`;
  const own = { keyId, secret, region, host: base.host };

  /** `body`: null, a buffer, or a function that gives the stream from its start, so that it can be sent again. */
  async function ask(method, path, { query = {}, headers = {}, body = null, payload = EMPTY, signal = null, read = async (answer) => answer } = {}) {
    for (let attempt = 1; ; attempt += 1) {
      const wait = patience(quiet, signal);
      try {
        const sent = typeof body === 'function' ? flowing(body(), wait.stir) : body;
        const answer = await fetchImpl(`${base.origin}${path}${Object.keys(query).length ? `?${queryText(query)}` : ''}`, {
          method,
          // As it is kept, never packed on the way: what is counted and hashed here is the file itself.
          headers: { ...signRequest({ ...own, method, path, query, headers, payload, at: now() }), 'accept-encoding': 'identity' },
          redirect: 'error',
          signal: wait.signal,
          ...(sent === null ? {} : { body: sent, ...(typeof body === 'function' ? { duplex: 'half' } : {}) }),
        });
        wait.stir();
        if (!answer.ok) throw refusal(answer.status, method === 'HEAD' ? '' : await answer.text().catch(() => ''));
        return await read(answer, wait);
      } catch (error) {
        if (signal?.aborted) throw signal.reason ?? error;
        const told = error instanceof StorageError ? error : wait.signal.aborted ? wait.signal.reason : new StorageError('The store of files could not be reached. Try again in a minute.', { passing: true, cause: error });
        if (!told.passing || attempt >= tries) throw told;
        await pauseFor(pause * 2 ** (attempt - 1), null, { signal: signal ?? undefined }).catch(() => {
          throw signal.reason;
        });
      } finally {
        if (!wait.held) wait.rest();
      }
    }
  }

  const words = (answer) => answer.text();
  const sizeOf = (answer) => Number(answer.headers.get('content-length') ?? NaN);

  return {
    /** Where its addresses point: what a page has to be allowed to load from. */
    origin: base.origin,

    /** `{ bytes, type, at }` of a file, or null when it is not there. */
    async head(key, { signal } = {}) {
      try {
        const answer = await ask('HEAD', pathOf(key), { signal });
        return { bytes: sizeOf(answer), type: answer.headers.get('content-type'), at: new Date(answer.headers.get('last-modified') ?? now()).toISOString() };
      } catch (error) {
        if (error.status === 404) return null;
        throw error;
      }
    },

    /**
     * Puts a file there. `body`: a buffer, or a function that gives a stream of exactly `bytes` bytes. `sha256`, when it
     * is known, goes with it and the bucket refuses anything else.
     */
    async put(key, body, { type = 'application/octet-stream', bytes = null, sha256: hash = null, signal } = {}) {
      const whole = typeof body === 'function' ? null : Buffer.from(body);
      const size = whole ? whole.length : bytes;
      if (!Number.isSafeInteger(size) || size < 0) throw new StorageError('The size of a file has to be known before it is sent.', { code: 'NoSize' });
      const payload = whole ? sha256(whole) : /^[0-9a-f]{64}$/.test(hash ?? '') ? hash : UNSIGNED;
      await ask('PUT', pathOf(key), { headers: { 'content-type': type, 'content-length': String(size) }, body: whole ?? body, payload, signal, read: words });
      return { bytes: size, type };
    },

    /** A file, or the bytes `from` to `to` of it (both counted, from 0): `{ stream, bytes, total, type }`. */
    async get(key, { from = null, to = null, signal } = {}) {
      const part = from !== null || to !== null;
      return ask('GET', pathOf(key), {
        headers: part ? { range: `bytes=${from ?? 0}-${to ?? ''}` } : {},
        signal,
        read: async (answer, wait) => {
          if (part && answer.status !== 206) throw new StorageError('The store of files gave the whole of a file when a part was asked for.', { code: 'NoRange' });
          // Whoever reads it goes on being waited for, so a stream that stops halfway ends instead of hanging.
          wait.held = true;
          const stream = Readable.from(flowing(answer.body ?? [], wait.stir)).once('close', wait.rest);
          const total = Number(/\/(\d+)$/.exec(answer.headers.get('content-range') ?? '')?.[1] ?? sizeOf(answer));
          return { stream, bytes: sizeOf(answer), total, type: answer.headers.get('content-type') };
        },
      });
    },

    /** Another copy of a file, made inside the bucket. */
    async copy(from, to, { signal } = {}) {
      // The bucket may begin to answer before it is done, and say what went wrong inside an answer that starts well.
      const read = async (answer) => {
        const said = await answer.text();
        if (/<Error>/.test(said)) throw refusal(500, said);
      };
      await ask('PUT', pathOf(to), { headers: { 'x-amz-copy-source': `/${encode(bucket)}/${checked(from).split('/').map(encode).join('/')}` }, signal, read });
    },

    /** Takes a file away. One that is not there is fine. */
    async remove(key, { signal } = {}) {
      try {
        await ask('DELETE', pathOf(key), { signal, read: words });
      } catch (error) {
        if (error.status !== 404) throw error;
      }
    },

    /** Every file whose key begins so, however many there are: `[{ key, bytes, at }]`. */
    async list(prefix = '', { signal } = {}) {
      const found = [];
      let next = null;
      do {
        const said = await ask('GET', root, { query: { 'list-type': '2', prefix, ...(next ? { 'continuation-token': next } : {}) }, signal, read: words });
        for (const [, one] of said.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) found.push({ key: tag(one, 'Key'), bytes: Number(tag(one, 'Size')), at: tag(one, 'LastModified') });
        next = tag(said, 'IsTruncated') === 'true' ? tag(said, 'NextContinuationToken') : null;
      } while (next);
      return found;
    },

    /**
     * An address that gives the file to whoever has it, for `seconds`. `download`: the name to keep it under. `steady`: the
     * same address is given for that many seconds, and a browser that has the file is told to go on using it.
     */
    readLink(key, { seconds = 3600, download = null, type = null, steady = 0 } = {}) {
      const query = { ...(download ? { 'response-content-disposition': `attachment; filename="${download.replace(/[^\w.() -]/g, '')}"` } : {}), ...(type ? { 'response-content-type': type } : {}), ...(steady ? { 'response-cache-control': 'private, max-age=86400, immutable' } : {}) };
      const path = pathOf(key);
      const at = steady ? Math.floor(now() / (steady * 1000)) * steady * 1000 : now();
      return `${base.origin}${path}?${signLink({ ...own, method: 'GET', path, query, seconds: lasting(seconds + steady), at })}`;
    },

    /** An address that takes one file of that type and exactly that size, for `seconds`. Whoever uses it sends both headers. */
    writeLink(key, { seconds = 900, type, bytes }) {
      if (!type || !Number.isSafeInteger(bytes) || bytes < 1) throw new StorageError('A file has to say its type and its size before it is sent.', { code: 'NoSize' });
      const path = pathOf(key);
      return `${base.origin}${path}?${signLink({ ...own, method: 'PUT', path, headers: { 'content-type': type, 'content-length': String(bytes) }, seconds: lasting(seconds), at: now() })}`;
    },
  };
}

const lasting = (seconds) => Math.max(1, Math.min(LONGEST_LINK, Math.round(seconds)));

/** The same bytes, saying each time some have come. */
async function* flowing(stream, stir) {
  for await (const chunk of stream) {
    stir();
    yield chunk;
  }
}

// ---------------------------------------------------------------- the one of this process

let made = { text: null, storage: null };
/** The bucket this process keeps its files in, or null when they are kept in a folder. Read from the environment on every call. */
export function storage() {
  const read = storageSettings();
  if (!read) return null;
  if (read.problem) throw new StorageError(read.problem, { code: 'NotSet' });
  const text = JSON.stringify(read.settings);
  if (made.text !== text) made = { text, storage: createStorage(read.settings) };
  return made.storage;
}

const the = () => storage() ?? (() => { throw new StorageError('Files are not kept in a bucket here.', { code: 'NotSet' }); })();
export const head = (key, options) => the().head(key, options);
export const put = (key, body, options) => the().put(key, body, options);
export const get = (key, options) => the().get(key, options);
export const copy = (from, to, options) => the().copy(from, to, options);
export const remove = (key, options) => the().remove(key, options);
export const list = (prefix, options) => the().list(prefix, options);
export const readLink = (key, options) => the().readLink(key, options);
export const writeLink = (key, options) => the().writeLink(key, options);

/**
 * Whether the bucket can be used, in one line for whoever starts the server: null when it can. Puts a small file, reads
 * it through a signed address and takes it away again.
 */
export async function proveStorage({ env = process.env, fetchImpl } = {}) {
  const read = storageSettings(env);
  if (!read || read.problem) return read?.problem ?? null;
  const bucket = createStorage(read.settings, fetchImpl ? { fetchImpl, tries: 2 } : { tries: 2 });
  const key = `proof/${createHash('sha256').update(`${process.pid} ${Date.now()} ${Math.random()}`).digest('hex').slice(0, 24)}`;
  try {
    await bucket.put(key, 'OpenAdStudio', { type: 'text/plain' });
    const answer = await (fetchImpl ?? globalThis.fetch)(bucket.readLink(key, { seconds: 60 }), { signal: AbortSignal.timeout(PATIENCE.quiet) });
    if ((await answer.text()) !== 'OpenAdStudio') return `The bucket ${read.settings.bucket} took a file and did not give it back (HTTP ${answer.status}).`;
    return null;
  } catch (error) {
    return `The bucket ${read.settings.bucket} cannot be used: ${error.message}${error.cause?.message ? ` ${error.cause.message}` : ''}`;
  } finally {
    await bucket.remove(key).catch(() => {});
  }
}
