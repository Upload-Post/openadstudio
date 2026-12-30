// Where the big files are: the films, the finished videos, their stills and the sketches. The rest of the code names each
// one by the path it has always had, and asks here whether it is there, for a copy of it, or for an address of it.
//
// In the local panel that path is the file, and nothing of what is below changes that: no note, no hash, no other name.
//
// In the web version (config.mjs `cloud`) the file is on the server's disk at that same path, or in a bucket
// (storage.mjs) under a key of its own. A note beside it, `<path>.kept.json`, says which, with its size and its hash:
//
//   { "key": "people/<person>/<path inside their folder>/<12 characters at random>", "bytes", "type", "sha256", "at" }
//
// `key` is null for a file on the disk. A key is never used twice, so whoever is reading a file goes on reading that one
// while another takes its place. Every path is held to the person's own folder and every key to their own prefix, here and
// nowhere else: a note that names anything else is as if it were not there.
//
// What is drawn on somebody's computer comes through a signed address, straight to the bucket or to the gateway, and waits in
// `uploads/<run>/` until `takeUpload` has looked at it.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, closeSync, createReadStream, createWriteStream, existsSync, lstatSync, openSync, readSync, readdirSync, realpathSync, renameSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import { BlockList, isIP } from 'node:net';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';

import { cloud, ensureDir, home, onServer, readJson, writeJson } from './config.mjs';
import { copyOver, discard, moveFile, removeAll } from './held.mjs';
import { SECURITY_HEADERS } from './security.mjs';
import { StorageError, storage } from './storage.mjs';
import { UserError } from './workspace.mjs';

const PERSON = /^[0-9a-f]{12}$/;

/** Whose this process is, in the web version. */
function person() {
  const who = cloud()?.person;
  if (!PERSON.test(who ?? '')) throw new Error('This process does not know whose it is.');
  return who;
}

// ---------------------------------------------------------------- names, types and places

const TYPES = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const typeOf = (file) => TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
/** What may be sent. */
export const SENT = { types: ['video/mp4', 'image/jpeg', 'image/png', 'image/webp'], most: 200 * 1024 * 1024 };
const HASH = /^[0-9a-f]{64}$/;
const NOTE = '.kept.json';
/** How much of a file is read to know what it is. */
export const FIRST = 256 * 1024;

/** Where a file is inside the person's folder, with "/" between its parts; throws when it is not inside. */
function inside(file) {
  const path = relative(resolve(home()), resolve(home(), String(file)));
  if (!path || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path) || path.includes('\0')) throw new Error(`Not inside the person's folder: ${file}`);
  return path.split(sep).join('/');
}

const statOf = (file) => {
  try {
    return statSync(file);
  } catch {
    return null;
  }
};
const quietly = (work) => {
  try {
    return work();
  } catch {
    return null;
  }
};

/** What a note says, when it is of this very file and of this person. */
function noteOf(file) {
  const note = readJson(`${file}${NOTE}`);
  if (!note || typeof note !== 'object' || !Number.isSafeInteger(note.bytes) || !HASH.test(note.sha256 ?? '')) return null;
  if (note.key === null) return note;
  const own = quietly(() => `people/${person()}/${inside(file)}/`);
  return own && typeof note.key === 'string' && note.key.startsWith(own) && /^[\w-]{12}$/.test(note.key.slice(own.length)) ? note : null;
}

/**
 * Whether a file is there and what is known of it, or null. In the place of `existsSync` for films, videos, stills and
 * sketches. `stamp` changes when the file does. `sha256` is known only in the web version.
 */
export function kept(file) {
  const here = statOf(file);
  const note = cloud() ? noteOf(file) : null;
  if (note?.key) return { where: 'bucket', bytes: note.bytes, type: note.type ?? typeOf(file), at: note.at, stamp: Date.parse(note.at) || 0, sha256: note.sha256 };
  if (!here) return null;
  // A file written over by something else than `keep` is not the one its note speaks of.
  const noted = note?.bytes === here.size && here.mtimeMs <= (Date.parse(note.at) || 0) + 1000;
  return { where: 'disk', bytes: here.size, type: typeOf(file), at: new Date(here.mtimeMs).toISOString(), stamp: Math.round(here.mtimeMs), sha256: noted ? note.sha256 : null };
}

/** Whether what is kept at `file` is, to the byte, the file `from` of this disk. Known only in the web version. */
export async function isKept(file, from) {
  const there = kept(file);
  return Boolean(there?.sha256) && there.bytes === statSync(from).size && there.sha256 === (await hashOf(from));
}

/**
 * The pictures of the business's own (its logo) and the stills of competitors' ads are small and read at every turn: they
 * stay on the disk, wherever the rest is. The bucket has a copy only for whoever is given its address (`lend`).
 */
const staysHere = (path) => /^(?:workspaces\/[^/]+\/footage|cache\/posters)\//.test(path);
/** The stills are kept with a name that does not say what kind of picture each is (posters.mjs). */
const isStill = (path, type) => path.startsWith('cache/posters/') && path.endsWith('.img') && type.startsWith('image/');
const bucketFor = (path) => (staysHere(path) ? null : storage());
/** What the bucket has of a file, by its note: the file, or the copy of one that stays here, named by what is in it. Null for none. */
function inBucket(file, note) {
  if (!note || note.key) return note?.key ?? null;
  const path = inside(file);
  return staysHere(path) ? `people/${person()}/${path}/${note.sha256.slice(0, 12)}` : null;
}

/** What went wrong with the bucket, in words for the person who is waiting. */
const told = (error) => {
  if (!(error instanceof StorageError)) throw error;
  throw new UserError(error.message, { cause: error });
};

/** A place for a file that is on its way, inside the person's folder: the only one the process may write to. */
function passing(name = 'file') {
  return join(ensureDir(join(home(), 'tmp', 'files')), `${randomBytes(9).toString('hex')}-${name.replace(/[^\w.-]/g, '')}`);
}

async function hashOf(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** Writes a stream down as it comes, counting and hashing it: `{ bytes, sha256 }`. `most`: more than that stops it. */
export async function writeDown(stream, file, { most = Infinity, tooBig = 'That file is too large.', signal = null } = {}) {
  const hash = createHash('sha256');
  let bytes = 0;
  const counted = async function* (source) {
    for await (const chunk of source) {
      bytes += chunk.length;
      if (bytes > most) throw new UserError(tooBig);
      hash.update(chunk);
      yield chunk;
    }
  };
  const out = createWriteStream(file, { mode: 0o600 });
  try {
    await pipeline(stream, counted, out, ...(signal ? [{ signal }] : []));
  } catch (error) {
    // Refused while the system was still opening it, the file would appear after whoever asked for it took it away.
    if (!out.closed) await new Promise((done) => out.once('close', done).destroy());
    throw error;
  }
  return { bytes, sha256: hash.digest('hex') };
}

// ---------------------------------------------------------------- keeping

/**
 * Puts a file at `file`: from another file, a buffer or a stream. What was there is there until the new one is whole.
 * `move`: the file it comes from is not needed any more. Answers what `kept` would.
 */
export async function keep(file, from, { type = typeOf(file), move = false, signal = null } = {}) {
  const part = `${file}.part`;
  if (!cloud()) {
    ensureDir(dirname(file));
    try {
      if (typeof from === 'string') {
        if (move) moveFile(from, part);
        else copyOver(from, part);
      } else if (Buffer.isBuffer(from) || from instanceof Uint8Array) writeFileSync(part, from, { mode: 0o600 });
      else await pipeline(from, createWriteStream(part, { mode: 0o600 }), ...(signal ? [{ signal }] : []));
      moveFile(part, file);
    } finally {
      discard(part);
    }
    return kept(file);
  }
  const path = inside(file);
  let source = from;
  let known = null;
  let mine = move;
  if (typeof from !== 'string') {
    source = passing();
    mine = true;
    if (Buffer.isBuffer(from) || from instanceof Uint8Array) writeFileSync(source, from, { mode: 0o600 });
    else known = await writeDown(from, source, { signal }).catch((error) => (rmSync(source, { force: true }), Promise.reject(error)));
  }
  try {
    known ??= { bytes: statSync(source).size, sha256: await hashOf(source) };
    const bucket = bucketFor(path);
    if (bucket) {
      const key = newKey(path);
      await bucket.put(key, () => createReadStream(source), { type, ...known, signal }).catch(told);
      await settle(file, { key, ...known, type });
    } else {
      ensureDir(dirname(file));
      if (mine) moveFile(source, part);
      else copyOver(source, part);
      // A copy has the permissions of the file it was made from, and that one may be anybody's to read.
      chmodSync(part, 0o600);
      await settle(file, { key: null, ...known, type }, part);
    }
    return kept(file);
  } finally {
    if (mine) discard(source);
    discard(part);
  }
}

const newKey = (path) => `people/${person()}/${path}/${randomBytes(9).toString('base64url')}`;

/** Points a file at what was just kept for it, and only then lets go of what was there before. `part`: it is on the disk, there. */
async function settle(file, { key, bytes, type, sha256 }, part = null) {
  const before = noteOf(file);
  ensureDir(dirname(file));
  if (part) {
    // Without its note for a moment, never with the note of another file.
    removeAll(`${file}${NOTE}`);
    moveFile(part, file);
  }
  writeJson(`${file}${NOTE}`, { key, bytes, type, sha256, at: new Date().toISOString() });
  if (!part) removeAll(file);
  const old = inBucket(file, before);
  if (old && old !== inBucket(file, { key, sha256 })) await letGo(old);
}

/** One the bucket does not take away now is left there: nobody points at it any more, and it goes with the person's folder. */
const letGo = (key) => Promise.resolve(storage()?.remove(key)).catch(() => {});

/** A copy of a file on this disk, at `to`, for whoever needs one. */
export async function bring(file, to, { signal = null } = {}) {
  const there = kept(file);
  if (!there) throw new UserError('That file is not there any more.');
  if (there.where === 'disk') {
    if (resolve(file) !== resolve(to)) {
      copyOver(file, `${to}.part`);
      moveFile(`${to}.part`, to);
    }
    return to;
  }
  try {
    const { stream } = await theBucket().get(noteOf(file).key, { signal });
    const came = await writeDown(stream, `${to}.part`, { most: there.bytes, signal });
    if (came.bytes !== there.bytes || came.sha256 !== there.sha256) throw new StorageError('A file did not come whole from the store of files. Try again in a minute.', { passing: true });
    moveFile(`${to}.part`, to);
    return to;
  } catch (error) {
    return told(error);
  } finally {
    discard(`${to}.part`);
  }
}

/** The file on this disk for as long as `use(path)` needs it: itself when it is here, a copy that goes away after when it is not. */
export async function borrow(file, use, { signal = null } = {}) {
  if (kept(file)?.where !== 'bucket') return use(file);
  const copy = passing(basename(file));
  try {
    return await use(await bring(file, copy, { signal }));
  } finally {
    discard(copy);
  }
}

const theBucket = () => {
  const bucket = storage();
  if (!bucket) throw new UserError('This file is in a store of files that OpenAdStudio is not told how to reach.');
  return bucket;
};

/** The same file at another path too. Each is a file of its own from then on. */
export async function copyKept(from, to) {
  const there = kept(from);
  if (!there) throw new UserError('That file is not there any more.');
  if (there.where === 'disk') return keep(to, from, { type: there.type });
  const path = inside(to);
  const key = newKey(path);
  await theBucket().copy(noteOf(from).key, key).catch(told);
  await settle(to, { key, bytes: there.bytes, type: there.type, sha256: there.sha256 });
  return kept(to);
}

/** Takes a file away. One that is not there is fine. */
export async function dropKept(file) {
  const note = cloud() ? noteOf(file) : null;
  if (cloud()) removeAll(`${file}${NOTE}`);
  removeAll(file);
  const old = inBucket(file, note);
  if (old) await letGo(old);
}

/** Takes a folder of theirs away with everything in it, also what the bucket keeps of it. */
export async function dropFolder(dir) {
  inside(dir);
  for (const file of filesIn(dir)) if (file.endsWith(NOTE)) await dropKept(file.slice(0, -NOTE.length));
  removeAll(dir);
}

/** The first bytes of a file that is kept, wherever it is, or null when it is not there. */
export async function firstOf(file) {
  const there = kept(file);
  if (!there) return null;
  if (there.where === 'disk') return headOf(file);
  const { stream } = await theBucket().get(noteOf(file).key, { from: 0, to: Math.min(FIRST, there.bytes) - 1 }).catch(told);
  return wholeOf(stream);
}

/** What is kept at `file`, as a stream: `{ stream, bytes }`. For whoever sends it on without keeping it (cloud/folder.mjs). */
export async function streamOf(file, { signal = null } = {}) {
  const there = kept(file);
  if (!there) throw new UserError('That file is not there any more.');
  if (there.where === 'disk') return { stream: createReadStream(file, signal ? { signal } : {}), bytes: there.bytes };
  const { stream } = await theBucket().get(noteOf(file).key, { signal }).catch(told);
  return { stream, bytes: there.bytes };
}

/** The first bytes of a file of this disk, to see what it is. */
export function headOf(file, bytes = FIRST) {
  const buffer = Buffer.alloc(Math.min(bytes, statSync(file).size));
  const handle = openSync(file, 'r');
  try {
    return buffer.subarray(0, readSync(handle, buffer, 0, buffer.length, 0));
  } finally {
    closeSync(handle);
  }
}

// ---------------------------------------------------------------- addresses

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];
/**
 * An address a service gave to send a file to or to bring one from, as a `URL`, or null when it is not to be followed:
 * https and nothing else, but on this computer when the service itself is there (`beside`, its own address: a stand-in in
 * the tests). `hosts`: the only ones it may be at, with everything under them. With none, any that is of the open internet
 * by the way it is written: never one of this computer or of its network.
 */
export function safeAddress(value, { beside = null, hosts = null } = {}) {
  const url = quietly(() => new URL(value));
  if (!url || url.username || url.password) return null;
  const near = LOOPBACK.includes(url.hostname) && LOOPBACK.includes(quietly(() => new URL(beside))?.hostname);
  if (near) return url;
  if (url.protocol !== 'https:') return null;
  if (!hosts) return outdoors(url) ? url : null;
  return url.port === '' && hosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`)) ? url : null;
}

const ranges = (...list) => {
  const found = new BlockList();
  for (const range of list) {
    const [start, bits] = range.split('/');
    found.addSubnet(start, Number(bits), isIP(start) === 6 ? 'ipv6' : 'ipv4');
  }
  return found;
};
/** This computer, the networks of a house, an office or a company of phones, what a machine asks its host, and what goes to many at once. */
const PRIVATE = ranges('0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.168.0.0/16', '224.0.0.0/3');
/**
 * Set aside for tests, for papers and for the insides of networks (the last one is where a machine of Azure asks its host).
 * Only the web version refuses these: a proxy on somebody's own computer may give one of 198.18.0.0/15 for every name.
 */
const SET_ASIDE = ranges('192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '168.63.129.16/32');
/** The part of IPv6 that is reached from anywhere, and what is in it and is not: protocols and tunnels, and the addresses of papers. */
const REACHED = ranges('2000::/3');
const NOT_REACHED = ranges('2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20');

/** The eight numbers of an IPv6 address, however it was written. */
const groupsOf = (ip) => {
  const [head, tail] = new URL(`http://[${ip}]/`).hostname.slice(1, -1).split('::').map((part) => part.split(':').filter(Boolean).map((group) => Number.parseInt(group, 16)));
  return tail ? [...head, ...Array(8 - head.length - tail.length).fill(0), ...tail] : head;
};
/** The IPv4 address an IPv6 one stands for (`::ffff:10.0.0.1`, and `64:ff9b::10.0.0.1` in a network without IPv4), or null. */
function standsFor(groups) {
  const [high, low] = groups.slice(6);
  const [first, second, ...rest] = groups.slice(0, 6);
  const mapped = !first && !second && rest.join() === '0,0,0,65535';
  const translated = first === 0x64 && second === 0xff9b && rest.join() === '0,0,0,0';
  return mapped || translated ? [high >> 8, high & 255, low >> 8, low & 255].join('.') : null;
}

/** Whether an IP address is of this computer, of a private network or of no place on the internet. What is no address is, too. */
export function privateIp(ip) {
  if (isIP(ip) === 4) return PRIVATE.check(ip) || (onServer() && SET_ASIDE.check(ip));
  // One that belongs to a single network card ("fe80::1%en0") has no numbers to read, and is not of the internet either.
  const groups = isIP(ip) === 6 ? quietly(() => groupsOf(ip)) : null;
  if (!groups) return true;
  const inner = standsFor(groups);
  return inner ? privateIp(inner) : !REACHED.check(ip, 'ipv6') || NOT_REACHED.check(ip, 'ipv6');
}

/** The host of an address, with no brackets and no dot at its end. */
const hostOf = (url) => url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
/** Names that only a computer or its own network knows. */
const INDOORS = /^[^.]*$|(?:^|\.)(?:localhost|local|internal|intranet|lan|home\.arpa|ts\.net)$/;

/** Whether an address is of the open internet by the way it is written: a name or a number that is not of this computer or its own network. */
export function outdoors(address) {
  const url = quietly(() => new URL(address));
  if (!url || !['http:', 'https:'].includes(url.protocol)) return false;
  const host = hostOf(url);
  return isIP(host) ? !privateIp(host) : !INDOORS.test(host);
}
/** Whether TikTok, or anybody, can bring a file from it. */
export const openToAll = (address) => quietly(() => new URL(address))?.protocol === 'https:' && outdoors(address);

/**
 * An address anybody can open until it ends, or null in the local panel, which has none to give. `download`: the name a
 * browser keeps it under. `steady`: the same address for that many seconds, so that a browser that has the file does not
 * bring it again.
 */
export async function linkTo(file, { seconds = 3600, download = null, steady = 0 } = {}) {
  if (!cloud()) return null;
  const there = kept(file);
  if (!there) throw new UserError('That file is not there any more.');
  const path = inside(file);
  // One that was here before the files went to a bucket goes there the first time somebody asks for it.
  if (there.where === 'disk' && bucketFor(path)) await keep(file, file, { type: there.type });
  const key = storage() && staysHere(path) ? await lend(file, there) : noteOf(file)?.key;
  if (key) return theBucket().readLink(key, { seconds, download, type: there.type, steady });
  return signedAddress({ f: path, m: 'GET', e: Date.now() + seconds * 1000, t: there.type, ...(download ? { d: download } : {}) });
}

/** Puts a copy of a file that stays here in the bucket, once for each state of it, and answers its key. */
async function lend(file, { bytes, type, sha256 }) {
  const known = { bytes, sha256: sha256 ?? (await hashOf(file)) };
  const key = inBucket(file, known);
  const bucket = theBucket();
  if ((await bucket.head(key).catch(told))?.bytes !== bytes) await bucket.put(key, () => createReadStream(file), { type, ...known }).catch(told);
  return key;
}

const signedAddress = (payload) => `${cloud().url}/files/${signFile({ p: person(), ...payload }, process.env.OPENADSTUDIO_FILES_KEY)}`;

const bufferOf = (key) => (typeof key === 'string' ? Buffer.from(key, 'base64url') : key);
const signature = (text, key) => createHmac('sha256', key).update(text).digest();

/**
 * What follows `/files/` in an address of the gateway: what may be done, said and signed.
 * `{ p: person, f: path inside their folder, m: 'GET' | 'PUT', e: when it ends, in ms, b: bytes, t: type, h: sha256, d: name to download it by }`
 */
export function signFile(payload, key) {
  const secret = bufferOf(key);
  if (!secret || secret.length < 32) throw new Error('There is no key to sign the addresses of files with.');
  const text = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${text}.${signature(text, secret).toString('base64url')}`;
}

/**
 * What a signed address says, or null when it is not one of ours, was changed or is over. `key`: that person's, or a
 * function that gives it from the person's id.
 */
export function readSigned(text, key, { now = Date.now() } = {}) {
  const [, said, sign] = /^([\w-]{16,3000})\.([\w-]{43})$/.exec(text ?? '') ?? [];
  if (!said) return null;
  const payload = quietly(() => JSON.parse(Buffer.from(said, 'base64url').toString('utf8')));
  if (!payload || typeof payload !== 'object' || !PERSON.test(payload.p ?? '')) return null;
  const secret = bufferOf(typeof key === 'function' ? key(payload.p) : key);
  if (!secret || secret.length < 32) return null;
  const [given, right] = [Buffer.from(sign, 'base64url'), signature(said, secret)];
  if (given.length !== right.length || !timingSafeEqual(given, right)) return null;
  const { f, m, e, b, t, h } = payload;
  const parts = typeof f === 'string' ? f.split('/') : [];
  if (!parts.length || parts.some((part) => !part || part === '.' || part === '..' || /[\\\0]/.test(part))) return null;
  if (!['GET', 'PUT'].includes(m) || typeof t !== 'string' || !Number.isFinite(e) || e <= now) return null;
  if (m === 'PUT' && (!f.startsWith('uploads/') || !Number.isSafeInteger(b) || b < 1 || !HASH.test(h ?? ''))) return null;
  return payload;
}

/** A path inside a person's folder on this disk, or null when following it (a link of the disk) would leave that folder. */
function placeOf(folder, path) {
  const [root, file] = [quietly(() => realpathSync(folder)), join(folder, ...path.split('/'))];
  const parent = quietly(() => realpathSync(dirname(file)));
  if (!root || !parent || (parent !== root && !parent.startsWith(root + sep))) return null;
  const there = quietly(() => lstatSync(file));
  return there && !there.isFile() ? null : { file, there };
}

/** Who is sending to each place right now: `{ req, gone }`, with `gone` for when nothing of it is on its way any more. */
const sending = new Map();

/**
 * The gateway's answer to `/files/<signed>`, for files that are kept on the disk: gives one, whole or a part of it, or
 * takes one that was announced, from one sender at a time: who sends it again has lost the line of before, so the last
 * one is the one that is heard, and begins when nothing of the other is left. `text` is what follows `/files/`;
 * `keyOf(person)` the key of their addresses; `folderOf(person)` their folder. It wakes nobody, and answers
 * `{ person, status }` for the log.
 */
export async function serveSigned(req, res, text, { keyOf, folderOf }) {
  const said = readSigned(text, keyOf);
  const answer = (status, error = null) => {
    if (!res.headersSent) res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...(error ? { Connection: 'close' } : {}) }).end(JSON.stringify(error ? { error } : { ok: true }));
    return { person: said?.p ?? null, status };
  };
  const over = () => answer(403, 'This address does not work any more.');
  if (!said || said.m !== (req.method === 'HEAD' ? 'GET' : req.method)) return over();
  const place = placeOf(folderOf(said.p), said.f);
  if (said.m === 'GET') {
    if (!place?.there) return answer(404, 'That file is not there any more.');
    sendFile(req, res, place.file, said.t, { downloadAs: said.d ?? null });
    return { person: said.p, status: res.statusCode };
  }
  // Only while whoever asked for it is waiting for it: the note goes when it is taken, and with it the way in.
  if (!place || !existsSync(`${place.file}${ANNOUNCED}`)) return over();
  if (Number(req.headers['content-length']) !== said.b || req.headers['content-type'] !== said.t) return answer(400, `This address takes ${said.b} bytes of ${said.t}.`);
  const part = `${place.file}.${randomBytes(6).toString('hex')}.part`;
  const before = sending.get(place.file);
  let ended;
  const mine = { req, gone: new Promise((done) => (ended = done)) };
  sending.set(place.file, mine);
  try {
    before?.req.destroy();
    await before?.gone;
    const came = await writeDown(req, part, { most: said.b });
    if (came.bytes !== said.b || came.sha256 !== said.h) return answer(400, 'What came is not what was announced.');
    renameSync(part, place.file);
    return answer(200);
  } catch {
    return answer(400, 'It did not come whole.');
  } finally {
    rmSync(part, { force: true });
    if (sending.get(place.file) === mine) sending.delete(place.file);
    ended();
  }
}

// ---------------------------------------------------------------- what is sent from somebody's computer

const ANNOUNCED = '.json';
/**
 * How long somebody has to begin sending a file once it was announced (whoever is late asks for another address), and how
 * long one that nobody took is left there.
 */
export const UPLOAD_SECONDS = 900;
const LEFT_HOURS = 24;
const uploadsDir = () => join(home(), 'uploads');
const RUN = /^[A-Za-z0-9][\w-]{0,79}$/;

/**
 * The addresses of the bucket that go on working though nobody waits any more for what they take: a bucket takes none back.
 * Until each ends, what it may bring has its place kept, or work begun and stopped over and over would fill the bucket past
 * what a person may keep; a while after, what came to it goes (`sweepLate`). By key: `{ home, bytes, ends, taken }`, with
 * `taken` for the ones that brought what they were for.
 */
const open = new Map();
const openFile = () => join(home(), 'open-uploads.json');
let known = null;
function stillOpen() {
  // The ones that the process before this one left written down.
  if (known !== home()) for (const [key, one] of Object.entries(readJson(openFile()) ?? {})) open.set(key, { ...one, home: home() });
  known = home();
  return [...open].filter(([, one]) => one.home === home());
}
/** Writes them down for the process that comes after this one, when this one leaves (cloud/person.mjs). */
export function noteOpen() {
  const left = stillOpen().map(([key, { bytes, ends, taken }]) => [key, { bytes, ends, taken }]);
  if (left.length) writeJson(openFile(), Object.fromEntries(left));
  else rmSync(openFile(), { force: true });
}
/** How long what began to come at the last moment may take to be there. */
const LATE_MS = 15 * 60_000;
function leftOpen({ key, bytes, ends } = {}, { taken = false } = {}) {
  if (key) open.set(key, { home: home(), bytes, ends: Date.parse(ends) || Date.now(), taken });
}
const openBytes = () => stillOpen().reduce((sum, [, { bytes, ends }]) => sum + (ends > Date.now() ? bytes : 0), 0);
/**
 * When somebody has to be woken to look for what came to them after all, in ms, or null. Nobody is for the ones that were
 * taken: it takes somebody who sends the same file twice, and it goes when the next one is sent.
 */
export const lateAt = () => Math.max(...stillOpen().map(([, { ends, taken }]) => (taken ? 0 : ends + LATE_MS)), 0) || null;

/** Every file that somebody waits for: `{ run, id, said }`. */
const announced = () =>
  (quietly(() => readdirSync(uploadsDir())) ?? []).flatMap((run) =>
    (quietly(() => readdirSync(join(uploadsDir(), run))) ?? []).filter((name) => name.endsWith(ANNOUNCED)).map((name) => ({ run, id: name.slice(0, -ANNOUNCED.length), said: readJson(join(uploadsDir(), run, name)) ?? {} })),
  );

/**
 * Where to send a file that will take the place of `file`: `{ upload, method, url, headers, ends }`.
 * Whoever has the address can send that one, of that size and type, and no other.
 */
export async function uploadFor(file, { bytes, type, sha256, run }) {
  const path = inside(file);
  if (!RUN.test(run ?? '')) throw new Error('A file is sent for a run.');
  if (!SENT.types.includes(type) || (typeOf(path) !== type && !isStill(path, type))) throw new UserError(`${path.split('/').at(-1)} cannot be sent as ${String(type).slice(0, 60)}.`);
  if (!Number.isSafeInteger(bytes) || bytes < 1) throw new UserError('Say how many bytes the file has.');
  if (bytes > SENT.most) throw new UserError(`A file of up to ${Math.round(SENT.most / 1024 / 1024)} MB can be sent.`);
  if (!HASH.test(sha256 ?? '')) throw new UserError('Say the sha256 of the file.');
  await sweepUploads();
  needRoom(bytes, { open: openBytes() });
  const id = randomBytes(9).toString('hex');
  const place = `uploads/${run}/${id}`;
  const ends = Date.now() + UPLOAD_SECONDS * 1000;
  const bucket = storage();
  const key = bucket ? newKey(place) : null;
  writeJson(join(home(), `${place}${ANNOUNCED}`), { file: path, bytes, type, sha256, key, ends: new Date(ends).toISOString() });
  const url = bucket ? bucket.writeLink(key, { seconds: UPLOAD_SECONDS, type, bytes }) : signedAddress({ f: place, m: 'PUT', e: ends, b: bytes, t: type, h: sha256 });
  return { upload: `${run}.${id}`, method: 'PUT', url, headers: { 'content-type': type, 'content-length': String(bytes) }, ends: new Date(ends).toISOString() };
}

/**
 * Takes a file that comes in the body of a request, for `file`, as if it had been announced and sent to its address: whoever
 * sends it with one plain line says neither its size nor its hash. Answers what `uploadFor` calls `upload`, for `holdUpload`.
 * `look(first, { bytes })` throws when it is not what it has to be: nothing of it is left then.
 */
export async function uploadHere(file, stream, { type = typeOf(file), run, look = null, most = SENT.most, signal = null } = {}) {
  const part = passing(basename(file));
  try {
    const { bytes, sha256 } = await writeDown(stream, part, { most, tooBig: `A file of up to ${Math.round(most / 1024 / 1024)} MB can be sent.`, signal });
    if (!bytes) throw new UserError(`${basename(file)} came empty.`);
    await look?.(headOf(part, FIRST), { bytes, type, sha256 });
    const { upload } = await uploadFor(file, { bytes, type, sha256, run });
    const place = join(home(), 'uploads', ...upload.split('.'));
    const { key } = readJson(`${place}${ANNOUNCED}`);
    if (key) await theBucket().put(key, () => createReadStream(part), { type, bytes, sha256, signal }).catch(told);
    else moveFile(part, place);
    return { upload, bytes, sha256 };
  } finally {
    discard(part);
  }
}

const NOT_IT = 'What arrived is not what was announced. Send it again.';
async function wholeOf(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** What was sent to the bucket and is kept on this disk, brought here. */
async function bringSent(said, to, notYet) {
  const bucket = theBucket();
  if (!(await bucket.head(said.key).catch(told))) throw notYet();
  const { stream } = await bucket.get(said.key).catch(told);
  await writeDown(stream, to, { most: said.bytes, tooBig: NOT_IT });
}

/**
 * Looks at what was uploaded for `file` and holds it, out of reach of whoever sent it: `{ place(), drop() }`. Throws when
 * it is not what was announced. `look(first, { bytes })`: given its first 256 KB, throws when it is not what it has to be.
 */
export async function holdUpload(upload, file, { bytes = null, sha256 = null, look = null } = {}) {
  const [, run, id] = /^([A-Za-z0-9][\w-]{0,79})\.([0-9a-f]{18})$/.exec(upload ?? '') ?? [];
  const path = inside(file);
  const waiting = run ? join(home(), 'uploads', run, id) : null;
  const said = waiting ? readJson(`${waiting}${ANNOUNCED}`) : null;
  if (!said || said.file !== path) throw new UserError(`Nothing was sent for ${path.split('/').at(-1)}, or it was taken already. Send it again.`);
  if ((bytes !== null && bytes !== said.bytes) || (sha256 !== null && sha256 !== said.sha256)) throw new UserError(NOT_IT);
  const facts = { bytes: said.bytes, type: said.type, sha256: said.sha256 };
  const notYet = () => new UserError(`${path.split('/').at(-1)} has not arrived yet. Send it, then say it was sent.`);
  // From here on its address takes nothing more, and what is looked at is what will be kept.
  const over = () => {
    rmSync(`${waiting}${ANNOUNCED}`, { force: true });
    leftOpen(said, { taken: true });
  };
  if (!said.key || staysHere(path)) {
    const held = `${waiting}.held`;
    const drop = async () => rmSync(held, { force: true });
    try {
      if (said.key) await bringSent(said, held, notYet);
      else if (!existsSync(waiting)) throw notYet();
      else renameSync(waiting, held);
      over();
      if (statSync(held).size !== said.bytes || (await hashOf(held)) !== said.sha256) throw new UserError(NOT_IT);
      await look?.(headOf(held, FIRST), facts);
    } catch (error) {
      await drop();
      throw error;
    }
    if (said.key) await letGo(said.key);
    return { ...facts, drop, place: () => settle(file, { key: null, ...facts }, held).then(() => kept(file)) };
  }
  const bucket = theBucket();
  const key = newKey(path);
  try {
    const there = await bucket.head(said.key);
    if (!there) throw notYet();
    if (there.bytes !== said.bytes) throw new UserError(NOT_IT);
    await bucket.copy(said.key, key);
    const { stream } = await bucket.get(key);
    const hash = createHash('sha256');
    for await (const chunk of stream) hash.update(chunk);
    if (hash.digest('hex') !== said.sha256) throw new UserError(NOT_IT);
    if (look) await look(await wholeOf((await bucket.get(key, { from: 0, to: FIRST - 1 })).stream), facts);
  } catch (error) {
    await letGo(key);
    return told(error);
  }
  over();
  await letGo(said.key);
  return { ...facts, drop: () => letGo(key), place: () => settle(file, { key, ...facts }).then(() => kept(file)) };
}

/**
 * Puts what was uploaded in its place, once it is known to be what was announced. The same file sent and taken before (an
 * answer that was lost on its way) is fine: it is there already.
 */
export async function takeUpload(upload, file, { bytes = null, sha256 = null, look = null } = {}) {
  const there = kept(file);
  if (sha256 && there?.sha256 === sha256 && !toTake(upload)) return there;
  return (await holdUpload(upload, file, { bytes, sha256, look })).place();
}

/** Whether what was announced under that name is still to be taken: not taken yet, nor let go. */
export function toTake(upload) {
  const [run, id] = String(upload ?? '').split('.');
  return RUN.test(run) && /^[0-9a-f]{18}$/.test(id ?? '') && existsSync(join(home(), 'uploads', run, `${id}${ANNOUNCED}`));
}

/** Lets go of what was sent for a run and not taken. */
export async function dropUploads(run) {
  if (!RUN.test(run ?? '')) return;
  for (const one of announced()) if (one.run === run) leftOpen(one.said);
  rmSync(join(uploadsDir(), run), { recursive: true, force: true });
  await dropSent(`${run}/`);
}

/** Lets go of what the bucket has under `uploads/<under>`, or of the part of it that `which` says. */
async function dropSent(under, which = () => true) {
  const bucket = cloud() ? quietly(storage) : null;
  const sent = bucket ? await bucket.list(`people/${person()}/uploads/${under}`).catch(() => []) : [];
  for (const one of sent) if (which(one)) await letGo(one.key);
}

/** What came to an address after nobody waited for it any more goes, once nothing else can come: at `lateAt`, or when the next file is sent. */
export async function sweepLate() {
  for (const [key, { ends }] of stillOpen()) {
    if (ends + LATE_MS > Date.now()) continue;
    await letGo(key);
    open.delete(key);
  }
}

let swept = { home: null, at: 0 };
/** What nobody took a day after it could still be sent goes away by itself. */
async function sweepUploads() {
  await sweepLate();
  const old = Date.now() - LEFT_HOURS * 3_600_000;
  for (const run of quietly(() => readdirSync(uploadsDir())) ?? []) {
    const dir = join(uploadsDir(), run);
    const last = Math.max(0, ...(quietly(() => readdirSync(dir)) ?? []).map((name) => statOf(join(dir, name))?.mtimeMs ?? 0));
    if (last < old) await dropUploads(run);
  }
  if (swept.home === home() && swept.at > old) return;
  swept = { home: home(), at: Date.now() };
  await dropSent('', ({ at }) => Date.parse(at) < old);
}

// ---------------------------------------------------------------- how much each person may keep

const GB = 1024 ** 3;
const limitOf = () => {
  const said = Number(process.env.OPENADSTUDIO_QUOTA_GB);
  return (Number.isFinite(said) && said > 0 ? said : 5) * GB;
};

/** Every file under a folder, by its whole path. One that is not there has none. */
const filesIn = (dir) =>
  (quietly(() => readdirSync(dir, { withFileTypes: true })) ?? []).flatMap((entry) => (entry.isDirectory() ? filesIn(join(dir, entry.name)) : entry.isFile() ? [join(dir, entry.name)] : []));

/** What a file takes of the disk, however little is in it. */
const LEAST = 4096;
export const takes = (bytes) => Math.max(bytes, LEAST);

/** How much a folder of theirs holds, on the disk and in the bucket, in bytes. */
export function sizeOf(folder) {
  let used = 0;
  for (const path of filesIn(folder)) {
    used += takes(statOf(path)?.size ?? 0);
    // What is in the bucket is known by its note, and what was announced has its place kept until it comes.
    const coming = dirname(dirname(path)) === uploadsDir() && path.endsWith(ANNOUNCED) && !existsSync(path.slice(0, -ANNOUNCED.length));
    const note = coming || path.endsWith(NOTE) ? readJson(path) : null;
    if ((coming || note?.key) && Number.isSafeInteger(note?.bytes) && note.bytes > 0) used += note.bytes;
  }
  return used;
}

/** How much a person keeps, on the disk and in the bucket, and how much they may: `{ used, limit }` in bytes. */
export const room = () => ({ used: sizeOf(home()), limit: limitOf() });

const inWords = (bytes) => `${Number((bytes / GB).toFixed(1))} GB`;
/** What is always left free of the disk everybody shares: with none, nobody's ads could be written down, nor paused. */
const SPARE = { bytes: 2 * GB, part: 0.02 };
function diskIsFull() {
  const disk = quietly(() => statfsSync(home()));
  // One that does not say how large it is does not say what is left of it either.
  return disk?.blocks > 0 && (disk.bavail * disk.bsize < SPARE.bytes || disk.bavail < disk.blocks * SPARE.part);
}
/** Refuses, in words, what would not fit. Never asked before bringing what was paid for from here. `open`: what may still come though nobody waits for it. */
export function needRoom(bytes, { open = 0 } = {}) {
  if (!cloud()) return;
  if (diskIsFull()) throw new UserError('The disk of this OpenAdStudio is almost full, so nothing new can be kept for now. What you have is safe. Tell whoever runs it.');
  const { used, limit } = room();
  if (used + bytes > limit) throw new UserError(`There is no room left: OpenAdStudio keeps ${inWords(limit)} for each person, and ${inWords(used)} are used. Ask whoever runs it for more.`);
  if (used + open + bytes > limit) throw new UserError(`There is no room for this yet: the place of what was announced before is kept for ${UPLOAD_SECONDS / 60} minutes. Try again then.`);
}

/** Deletes every file of a person that is in the bucket. For somebody who takes their data away; their folder goes apart. */
export async function forgetFiles(who) {
  if (!PERSON.test(who ?? '')) throw new Error('Whose files?');
  const bucket = storage();
  if (!bucket) return 0;
  const all = await bucket.list(`people/${who}/`);
  // Every one is tried: one that stays is said, and does not keep the others.
  let first = null;
  for (const { key } of all) await bucket.remove(key).catch((error) => (first ??= error));
  if (first) throw first;
  return all.length;
}

// ---------------------------------------------------------------- answering a media route

/** Gives a file to whoever asked for it. When they leave halfway the file is closed with them, and when it cannot be read they are cut. */
const giving = (file, res) => pipeline(file, res).catch(() => res.destroy());

/**
 * Sends a file, or the piece of it a video player asks for: without ranges a
 * browser cannot seek in a video, and Safari does not play it at all.
 */
/** A file from the disk: whole, or the piece of it that is asked for. */
export function sendFile(req, res, file, type, { downloadAs = null } = {}) {
  const { size } = statSync(file);
  const headers = { ...SECURITY_HEADERS, 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=60' };
  if (downloadAs) headers['Content-Disposition'] = `attachment; filename="${downloadAs}"`;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (range && (range[1] || range[2])) {
    // "bytes=-500" is the last 500 bytes; "bytes=500-" is from 500 to the end.
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    return void giving(createReadStream(file, { start, end }), res);
  }
  res.writeHead(200, { ...headers, 'Content-Length': size });
  return void giving(createReadStream(file), res);
}

/**
 * The answer of a media route: the file itself from the disk, or where it is when it is in the bucket. A player goes there
 * for every piece it asks for, so the bucket sends the video and this process does not.
 */
export async function sendKept(req, res, file, type, { downloadAs = null } = {}) {
  if (kept(file)?.where !== 'bucket') return sendFile(req, res, file, type, { downloadAs });
  res.writeHead(302, { ...SECURITY_HEADERS, Location: await linkTo(file, { seconds: 3600, download: downloadAs, steady: 600 }), 'Cache-Control': 'private, no-store' });
  return res.end();
}

/** Where a page has to be allowed to load pictures and videos from, besides its own address. */
export function mediaHosts() {
  const bucket = cloud() ? quietly(storage) : null;
  return bucket ? [bucket.origin] : [];
}
