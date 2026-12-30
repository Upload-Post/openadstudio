// `openadstudio serve`: the one door of the web version. It says who is asking, by the cookie of a browser, the token of an
// agent or the ticket of a helper, and passes what they ask to that person's own process (people.mjs), which is today's
// panel over that person's folder. It never opens what is in those folders, and it runs no model and no program.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import http from 'node:http';
import { homedir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { gzipSync } from 'node:zlib';

import { ROOT, VERSION, readJson } from '../config.mjs';
import { forgetFiles, sendFile, serveSigned } from '../files.mjs';
import { SECURITY_HEADERS, tokenMatches } from '../security.mjs';
import { proveStorage, storageSettings } from '../storage.mjs';
import { createDoor } from './agent-auth.mjs';
import { serverKeys, serverSecret } from './keys.mjs';
import { addressOf, createLimits } from './limits.mjs';
import { Away, agentsOf, createPeople } from './people.mjs';
import { createWorkshopClient, plainTicket, whoseTicket } from './workshop.mjs';
import { isSiteOfAgents } from './programs.mjs';
import { createSignIn } from './signin.mjs';
import { EDITION, dated } from './pages.mjs';
import { Refused, createTeam, guestHeader, guestMay, refusal, sameGuest } from './team.mjs';
import { claimFolder, isOpen, openStore, plainEmail, writeWhole } from './store.mjs';

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];
/** The most a request may bring: JSON is read whole before anybody is woken for it, a file goes through as it comes. */
const MOST_JSON = 1024 * 1024;
const MOST_FILE = 200 * 1024 * 1024;
/** How long a body may stand still, and how long somebody may leave an answer half read, before the connection is cut. */
const STILL_MS = 60_000;
const HALF_READ_MS = 120_000;
/** The same for a body that goes on to somebody's process as it comes, which is held awake for it: it has to bring this much in this time. One that is slower would not be done in the half hour a request may take. */
const COMING_MS = 20_000;
const COMING_BYTES = 16 * 1024;
/** How long everybody has to finish when the server is told to stop. Whoever runs it gives 30 seconds. */
const CLOSE_MS = 26_000;
/** How long somebody who deletes their account waits for the bucket. It goes on after that, and they are told to come back. */
const FORGET_MS = 45_000;
/** How often what was left half deleted is looked at again. */
const TIDY_MS = 10 * 60_000;
/** How long the bucket is looked at again for the files of somebody who was deleted: an address they had been given goes on taking its file for a while. */
const GONE_MS = 24 * 3_600_000;
/** How long a ticket that is good is known here, which is as long as one lasts (jobs.mjs), and how many are at once. */
const TICKET_MS = 6 * 3600_000;
const TICKETS = 5000;
/** Tickets that are remembered for as long as one lives, by their hash: the last ones that were added. */
function ticketsUntil() {
  const until = new Map();
  return {
    has: (hash) => until.get(hash) > Date.now(),
    add(hash) {
      until.delete(hash);
      until.set(hash, Date.now() + TICKET_MS);
      if (until.size > TICKETS) until.delete(until.keys().next().value);
    },
    delete: (hash) => until.delete(hash),
  };
}

// ---------------------------------------------------------------- the settings

const EMAIL = /^[^\s@<>"“”,;]+@[^\s@<>"“”'’,;]+\.[^\s@<>"“”'’,;]+$/;

/**
 * Who may come in, as OPENADSTUDIO_ALLOW says. One that is written and names nobody would leave the door open to everybody,
 * and a wrong email would keep somebody out without a word, so with either it does not start. The log never has an email:
 * which one is wrong is said by its place.
 */
function allowedIn(said) {
  if (!said) return [];
  const how = 'Write whole emails separated by commas, such as you@example.com,friend@example.com, or leave it out and anybody may come in.';
  if (/^\s*["'“”‘’`]|["'“”‘’`]\s*$/.test(said)) throw new Error(`OPENADSTUDIO_ALLOW has quotes around it, and they would be part of an email. Take them away. ${how}`);
  const list = said.split(',').map((email) => plainEmail(email.trim()));
  const wrong = list.findIndex((email) => email && !EMAIL.test(email));
  if (wrong >= 0) throw new Error(`OPENADSTUDIO_ALLOW has something that is not an email, in place ${wrong + 1} of its list. ${how}`);
  const emails = list.filter(Boolean);
  if (!emails.length) throw new Error(`OPENADSTUDIO_ALLOW is written and has no email in it. ${how}`);
  return emails;
}

/** What the environment says, looked over. Throws in one line when something is missing or cannot be used. */
export function readSettings(env = process.env) {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 13)) throw new Error(`openadstudio serve needs Node 22.13 or newer, and this is ${process.versions.node}.`);
  const said = String(env.OPENADSTUDIO_URL ?? '').trim();
  if (!said) throw new Error('OPENADSTUDIO_URL is not set: the public address of this OpenAdStudio, such as https://openadstudio.example.com');
  let address;
  try {
    address = new URL(said);
  } catch {
    throw new Error('OPENADSTUDIO_URL is not an address. It looks like https://openadstudio.example.com');
  }
  if (address.protocol !== 'https:' && !(address.protocol === 'http:' && LOOPBACK.includes(address.hostname))) throw new Error('OPENADSTUDIO_URL has to begin with https://. Only on this same computer (localhost) can it be http://.');
  if (address.pathname !== '/' || address.search || address.hash || address.username) throw new Error('OPENADSTUDIO_URL has to be the address alone, with nothing after it, such as https://openadstudio.example.com');
  const port = env.OPENADSTUDIO_PORT ? Number(env.OPENADSTUDIO_PORT) : 4520;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('OPENADSTUDIO_PORT is not a port.');
  if (!['', 'disk', 'r2'].includes(env.OPENADSTUDIO_STORAGE ?? '')) throw new Error('OPENADSTUDIO_STORAGE has to be disk or r2.');
  const bucket = storageSettings(env);
  if (bucket?.problem) throw new Error(bucket.problem);
  const workshop = workshopSettings(env);
  if (!['', '0', '1'].includes(env.OPENADSTUDIO_BEHIND_PROXY ?? '')) throw new Error('OPENADSTUDIO_BEHIND_PROXY has to be 1 alone when a proxy of yours is in front, and 0 or nothing when there is none.');
  const seconds = Number(env.OPENADSTUDIO_SLEEP_AFTER);
  const most = Number(env.OPENADSTUDIO_AWAKE);
  return {
    env,
    url: address.origin,
    host: env.OPENADSTUDIO_HOST?.trim() || '127.0.0.1',
    port,
    data: resolve(env.OPENADSTUDIO_DATA?.trim() || join(homedir(), '.openadstudio-server')),
    allow: allowedIn(env.OPENADSTUDIO_ALLOW),
    bucket: bucket?.settings ?? null,
    clientId: env.OPENADSTUDIO_UPLOAD_POST_CLIENT?.trim() || null,
    behindProxy: env.OPENADSTUDIO_BEHIND_PROXY === '1',
    ...(workshop ? { workshop } : {}),
    ...(seconds > 0 ? { sleepAfter: seconds * 1000 } : {}),
    ...(Number.isInteger(most) && most > 0 ? { most } : {}),
  };
}

/** Where the workshop is and what it knows this server by, or null: without one, whoever has no helper on their computer cannot draw nor cut. */
function workshopSettings(env) {
  const said = String(env.OPENADSTUDIO_WORKSHOP ?? '').trim();
  if (!said) return null;
  let address = null;
  try {
    address = new URL(said);
  } catch {
    // Said below.
  }
  if (!address || !/^https?:$/.test(address.protocol) || address.pathname !== '/' || address.search || address.username) throw new Error('OPENADSTUDIO_WORKSHOP has to be the address of the workshop alone, such as http://workshop:4530');
  const secret = String(env.OPENADSTUDIO_WORKSHOP_SECRET ?? '').trim();
  if (!/^\S{16,}$/.test(secret)) throw new Error('OPENADSTUDIO_WORKSHOP_SECRET is missing, too short or has spaces: the same one the workshop has, of 16 characters or more. Make it with: openssl rand -base64 32');
  return { address: address.origin, secret };
}

// ---------------------------------------------------------------- small pieces of an answer

const json = (res, status, body, headers = {}) => {
  if (res.headersSent) return res.destroy();
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...headers });
  return res.end(JSON.stringify(body));
};
const words = (res, status, text, headers = {}) => {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  res.end(text);
};
const wantsPage = (req) => /\btext\/html\b/.test(req.headers.accept ?? '');

/** What `work` answers, or an error when it takes longer than `ms`: the work itself goes on. */
function within(work, ms) {
  let timer = null;
  const late = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`it was not done in ${ms / 1000} seconds`)), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

class Refusal extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * The body of a request, whole and as it came: it may be a picture. One that is too large is read to its end, kept nowhere
 * and then answered: whoever is still sending when the answer comes sees the connection break and never reads it.
 */
function bodyOf(req, most = MOST_JSON) {
  return new Promise((resolve, reject) => {
    const late = setTimeout(() => req.destroy(), STILL_MS);
    let chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 32 * most) return req.destroy();
      if (size > most) chunks = [];
      else chunks.push(chunk);
    });
    req.on('end', () => (size > most ? reject(new Refusal(413, 'That is too large.')) : resolve(Buffer.concat(chunks))));
    req.on('close', () => {
      clearTimeout(late);
      reject(new Error('it was cut on its way here'));
    });
  });
}

/**
 * Cuts a body that is passed on as it comes when it stands still. What is here and was not taken yet is ours to wait for,
 * and so is the answer once all of it came. What came is asked of its connection: listening to the body would take it.
 */
function keepsComing(req, ms) {
  let [came, at] = [req.socket.bytesRead, Date.now()];
  const look = setInterval(() => {
    if (req.readableLength || req.socket.bytesRead - came >= COMING_BYTES) [came, at] = [req.socket.bytesRead, Date.now()];
    else if (Date.now() - at >= ms) req.destroy();
  }, ms / 4);
  for (const over of ['end', 'close']) req.once(over, () => clearInterval(look));
}

// ---------------------------------------------------------------- the page's own files

const TYPES = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', jpg: 'image/jpeg', mp4: 'video/mp4' };
/** Read once and packed once, until the file changes. */
const packed = new Map();

/**
 * One of the files of web/: the same for everybody, so nobody is woken for it and somebody who is signed out has the look
 * of the page. Answers false when it is none of them. Only plain names, one folder deep: nothing outside web/ can be named.
 * The pages name them under the edition they are of (pages.mjs). Under another one, which is a page of before or of the
 * server that takes over from this one, they are given all the same and nobody on the way may keep them.
 */
function pageFile(req, res, address) {
  const [, edition = EDITION] = /^\/(v-[0-9a-f]{12})(?=\/)/.exec(address) ?? [];
  const pathname = address.replace(/^\/v-[0-9a-f]{12}(?=\/)/, '');
  const [, name, kind] = /^\/((?:[a-z0-9-]+\/)?[a-z0-9-]+)\.(js|css|svg|jpg|mp4)$/.exec(pathname) ?? [];
  const file = name ? join(ROOT, 'web', `${name}.${kind}`) : null;
  // The addresses of pictures and videos have the same shape as ours: only what is there is ours.
  if (!file || !['GET', 'HEAD'].includes(req.method) || !existsSync(file)) return false;
  // Piece by piece, as a player asks for it, and never kept in memory.
  if (kind === 'mp4') {
    sendFile(req, res, file, TYPES.mp4);
    return true;
  }
  const { size, mtimeMs } = statSync(file);
  const tag = `"${size.toString(36)}-${Math.round(mtimeMs).toString(36)}"`;
  // Asked again at each load, and answered in a word when it is the same: a page is never older than the server.
  const headers = { ...SECURITY_HEADERS, 'Content-Type': TYPES[kind], 'Cache-Control': edition === EDITION ? 'no-cache' : 'no-store', ETag: tag, Vary: 'Accept-Encoding' };
  if (req.headers['if-none-match'] === tag) {
    res.writeHead(304, headers);
    res.end();
    return true;
  }
  let kept = packed.get(file);
  if (kept?.tag !== tag) {
    const plain = readFileSync(file);
    kept = { tag, plain, small: kind === 'jpg' ? null : gzipSync(plain) };
    packed.set(file, kept);
  }
  const small = kept.small && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
  const body = small ? kept.small : kept.plain;
  res.writeHead(200, { ...headers, 'Content-Length': body.length, ...(small ? { 'Content-Encoding': 'gzip' } : {}) });
  res.end(body);
  return true;
}

// ---------------------------------------------------------------- the log

/** The words our addresses are made of. Any other one is somebody's (the name of a file, of a scene, of an ad) and is not written down. */
const ROUTE_WORDS = new Set(
  `api auth join people see upload-post callback new sign-out sign-out-everywhere account oauth fal client.json authorize token register revoke agents mcp helper job say uploads check send files state panel agent status look asks businesses open
  footage ads video brand read color logo drafts watch launch options connect pixel audience pause ad on off start refresh reset results signups plan presenter-photo presenter-clip voice-sample local-voice
  voice-sample-file folders videos connections settings engine workspace inputs competitors runs cancel requests posters creative piece face draft conversion installed healthz .well-known oauth-protected-resource oauth-authorization-server
  private grant who due leave`.split(/\s+/)
);
/** An address as it is written down: without its query, and with "…" for whatever is not a word of ours. */
export function pathForLog(pathname) {
  if (pathname === '/' || /^\/(?:(?:views|img|cloud)\/)?[a-z0-9-]+\.(?:js|css|svg)$/.test(pathname)) return pathname;
  return pathname.split('/').slice(0, 7).map((part) => (!part || ROUTE_WORDS.has(part) ? part : `…${/^\.(?:mp4|jpg|js|css|svg)$/.test(extname(part)) ? extname(part) : ''}`)).join('/');
}

// ---------------------------------------------------------------- the server

/**
 * What address a request is for, or null when it cannot be read as one of ours. What begins with "//" or "/\" is the name of
 * another computer, and a path is read once more by the person's process: it may not turn into that on the way there.
 */
function askedFor(req, url) {
  if (!req.url.startsWith('/') || !URL.canParse(req.url, url)) return null;
  const address = new URL(req.url, url);
  return address.origin === url && !address.pathname.startsWith('//') ? address : null;
}

/** Whether somebody goes there with their browser, and not a page of anybody's with a picture, a frame or a page brought beforehand. A browser that does not say it is believed. */
const goesThere = ({ headers }) => (headers['sec-fetch-dest'] ?? 'document') === 'document' && !/prefetch/.test(headers['sec-purpose'] ?? '');

/** What of a request goes on to the person's process. Cookies, where it comes from, and every x-openads header but the ones named stay here. */
const GOES = ['accept', 'content-type', 'range', 'if-range', 'if-none-match', 'if-modified-since', 'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest', 'user-agent', 'x-openads-business'];
const HELPER_GOES = ['accept', 'content-type', 'user-agent', 'x-openads-ticket', 'x-openads-helper'];
/** What of an answer does not go out: it is about that one connection, or nobody but this server says it. */
const STAYS = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-connection', 'set-cookie', 'te', 'trailer', 'transfer-encoding', 'upgrade']);
const pick = (headers, names) => Object.fromEntries(names.filter((name) => headers[name] !== undefined).map((name) => [name, headers[name]]));

/**
 * The web version, not listening yet: `{ server, people, store, close() }`. `print(line)` is the log. `times`, `limits` and
 * `program` are for tests, which cannot wait fifteen minutes.
 */
export function createGateway(settings, { print = console.log, times = {}, limits: ownLimits, program } = {}) {
  const { env, url, data, allow, behindProxy } = settings;
  const own = own_(data);
  const say = (text) => print(`${new Date().toISOString()} ${text}`);
  const secret = serverSecret({ given: env.OPENADSTUDIO_SECRET, file: join(data, 'server.key') });
  const keys = serverKeys(secret);
  // With another secret nothing that was kept opens, and every sign-in would be written over by the next one.
  const mark = own.read().key;
  if (mark && mark !== keys.mark) throw new Error(`This is not the secret ${data} was kept with. Put the old one back (OPENADSTUDIO_SECRET, or server.key in that folder). To go on with this one, take "key" out of server.json: everybody has to sign in again.`);
  own.write({ key: keys.mark, started_at: own.read().started_at ?? new Date().toISOString() });

  const store = openStore(data, { changed: tellWhoWorks });
  const limits = createLimits(ownLimits ? { limits: ownLimits } : {});
  const allowed = (email) => !allow.length || allow.includes(email);
  const team = createTeam({ url, store, keys, allowed, isOpen, say });
  /** Whether a person may still come in: whoever runs the server can take somebody off the list, or block them. Off the list, somebody invited comes in to the ads they were invited to. */
  const open = (account) => isOpen(account) && (allowed(account.email) || team.isGuest(account));
  /** What somebody's process knows of who works there: their own agents, the ones of the people they let in, and who these are. */
  const told = (account) => {
    const guests = account.id ? team.guestsOf(account) : [];
    const mine = (of, who) => agentsOf({ agents: (store.get(of)?.agents ?? []).filter((agent) => (agent.at ?? of) === account.id) }).map((agent) => (who ? { ...agent, who } : agent));
    return { agents: [...mine(account.id, null), ...guests.flatMap(({ id }) => mine(id, id))], guests };
  };
  /** Somebody's record changed: whoever has their agents at work, or lets them in, hears of it. */
  function tellWhoWorks(account, before) {
    // It is of another email from now on: whoever it let in is out (store.mjs changesHands), and what they had there ends.
    if (account.email !== before.email) team.empty(account.id);
    const of = (one) => JSON.stringify([agentsOf(one), team.guestsOf(one)]);
    if (of(account) === of(before)) return;
    const places = [...account.agents, ...before.agents].map((agent) => agent.at).filter(Boolean);
    for (const id of new Set([account.id, ...places])) people.agentsChanged(id);
  }
  /** What draws and cuts for whoever has no computer for it, or null. */
  const workshop = createWorkshopClient({ ...settings.workshop, say, times: times.workshop });
  const people = createPeople({ data, url, keys, store, limits, env, say, open, told, ...(workshop ? { workshop: true, finish: (ticket) => (inShop.add(keys.hash('ticket', ticket)), workshop.finish(ticket)) } : {}), ...(program ? { program } : {}), ...(settings.most ? { most: settings.most } : {}), times: { ...(settings.sleepAfter ? { sleep: settings.sleepAfter, look: Math.min(30_000, Math.max(200, settings.sleepAfter / 4)) } : {}), ...times } });
  const signIn = createSignIn({ url, own, clientId: settings.clientId, workshop: Boolean(settings.workshop), store, people, keys, allowed: (email) => allowed(email) || team.isGuest({ email }), open, seen: team.seen, alone: team.forget, erase, say, look: times.email });
  const { sessionOf } = signIn;
  const log = (req, person) => (req.person = person);

  const refusedThere = (text) => ({ content: [{ type: 'text', text }], isError: true });
  /**
   * One call of an agent to the workshop. Their own process is asked about the ticket first, so one that nobody gave opens
   * nothing there: what comes to the server from the workshop has one address, whoever's it is, and there is room in it for
   * some twenty pieces of work.
   */
  const inWorkshop = async (caller, said, signal) => {
    const wait = limits.take('workshop', caller.person);
    if (wait) return refusedThere(`That is too many calls at once. Try again in ${wait} seconds: nothing you wrote is lost.`);
    const ticket = plainTicket(said.ticket);
    const { status, body } = whoseTicket(ticket) === caller.person ? await people.callPerson(caller.person, 'POST', '/api/private/ticket', { ticket }, { secret: true, signal }) : { status: 200, body: {} };
    if (status !== 200) return refusedThere(`${body?.error ?? 'OpenAdStudio could not look at that ticket.'} Nothing you wrote is lost.`);
    if (body?.given !== true) return refusedThere('That is no ticket of theirs, or it was over long ago. Call work for one: it answers with the ticket, and it is good for that work alone.');
    inShop.add(keys.hash('ticket', ticket));
    return workshop.use({ ...said, ticket }, { signal });
  };
  /** Where the agents come in: their sign-in and `/mcp`. */
  const door = createDoor({ url, store, keys, sessionOf, on: team.on, signInFirst: signIn.signInFirst, callPerson: people.callPerson, tellNow: people.tellNow, log, renews: (agent) => limits.take('renewal', agent), changes: (person) => limits.take('change', person), workshop: workshop ? inWorkshop : null });

  const host = new URL(url).host;
  const forever = url.startsWith('https:') ? { 'strict-transport-security': 'max-age=31536000' } : {};
  let closing = false;

  // ---- passing on to a person's process

  const signedOut = (res) => json(res, 401, { error: 'Sign in to OpenAdStudio again.', signed_out: true });
  const ticketOver = (res) => json(res, 410, { error: 'That ticket is over. Call work of openadstudio-web for a new one.' });
  const tooMany = (res, seconds) => json(res, 429, { error: `That is too many requests. Try again in ${seconds} seconds.` }, { 'Retry-After': seconds });
  const awayAnswer = (req, res, { status, message, wait }) =>
    wantsPage(req) && req.method === 'GET'
      ? signIn.problem(res, status, 'OpenAdStudio is not ready', message, { label: 'Try again', href: '/', headers: { 'Retry-After': wait } })
      : json(res, status, { error: message }, { 'Retry-After': wait });

  /** Whoever stops reading an answer halfway is cut in a while, whoever it is given by: a file, a connection or somebody's process stays held for each. */
  const notForever = (res) => res.setTimeout(times.half ?? HALF_READ_MS, () => res.destroy());

  /** Passes a request on and its answer back. `token`: the page's own, put in the page in place of the process's. */
  async function pass(req, res, person, address, { goes = GOES, token = null, guest = null } = {}) {
    const headers = { ...pick(req.headers, goes), ...guestHeader(guest) };
    /** Whether it is still of who asked: what they send takes its time to get here, and so does waking a process. A ticket is looked at there. */
    const still = () => goes === HELPER_GOES || sameGuest(sessionOf(req)?.on, { person, guest });
    let body = null;
    if (!['GET', 'HEAD'].includes(req.method)) {
      const length = Number(req.headers['content-length']);
      if (length > MOST_JSON && !/^application\/json\b/i.test(headers['content-type'] ?? '')) {
        // Too much of it to let it through to nowhere: this one is cut.
        if (length > MOST_FILE) return json(res, 413, { error: 'That is too large.' }, { Connection: 'close' });
        headers['content-length'] = length;
        keepsComing(req, times.coming ?? COMING_MS);
        body = req;
      } else body = await bodyOf(req);
      // It may have taken its time to get here, and whoever sent it may be gone since: nothing is started for nobody.
      if (!open(store.get(person))) return goes === HELPER_GOES ? ticketOver(res) : signedOut(res);
      // The same for whoever signed out, and for a guest who was taken out, or may do less, since.
      if (!still()) return sessionOf(req) ? notOfThis(res) : signedOut(res);
    }
    // Nobody is left to hear the answer, so it stops being waited for. What was being changed goes on by itself.
    const gone = new AbortController();
    res.on('close', () => res.writableFinished || gone.abort());
    let answer;
    try {
      answer = await people.send(person, { method: req.method === 'HEAD' ? 'GET' : req.method, path: `${address.pathname}${address.search}`, headers, body, still, signal: gone.signal });
    } catch (error) {
      if (gone.signal.aborted) return;
      if (error instanceof Away) return awayAnswer(req, res, error);
      throw error;
    }
    const said = Object.fromEntries(Object.entries(answer.headers).filter(([name]) => !STAYS.has(name)));
    if (token && /^text\/html\b/.test(said['content-type'] ?? '')) {
      let page = '';
      for await (const chunk of answer.setEncoding('utf8')) page += chunk;
      delete said['content-length'];
      res.writeHead(answer.statusCode, { ...said, ...forever, 'set-cookie': signIn.renewed(req) });
      return res.end(dated(page).replace(/(<meta name="openads-token" content=")[^"]*/, `$1${token}`));
    }
    // Whoever stops reading halfway would hold their process awake for as long as they like.
    notForever(res);
    res.writeHead(answer.statusCode, { ...said, ...forever });
    // One of both ends left halfway: the other one is closed with it, and there is nobody to tell.
    await pipeline(answer, res).catch(() => {});
  }

  const notOfThis = (res) => json(res, 403, { error: 'This page is not of the account that is signed in now. Load it again.' });

  /** What only somebody signed in may ask, with the page's token. Answers the session, or null when it has said no. */
  function ofThePage(req, res) {
    const session = sessionOf(req);
    if (!session) return signedOut(res), null;
    log(req, session.person);
    if (!tokenMatches(req.headers['x-openads-token'], session.token)) return notOfThis(res), null;
    const wait = limits.take(req.method === 'GET' ? 'read' : 'change', session.person);
    return wait ? (tooMany(res, wait), null) : session;
  }

  /** The agent an agent's token is of, or null when it is nobody's: a good one is never held back for what others send from the same address. */
  function knownAgent(req) {
    const token = /^Bearer +(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const hash = token ? keys.hash('agent', token) : null;
    if (!hash) return null;
    for (const { agents } of store.all()) {
      const agent = agents.find(({ access, access_before, key }) => access === hash || access_before === hash || key === hash);
      if (agent) return agent.id;
    }
    return null;
  }

  /** The tickets that are known to be good: their person's process took one of them for what it is. */
  const good = ticketsUntil();
  /** The ones whose work is done in the workshop, also once they are over: it goes on asking a moment with a ticket that was stopped, and that is nobody trying. */
  const inShop = ticketsUntil();

  // ---- deleting somebody

  /** The deletions on their way, by person: one of each, whoever asks for it. */
  const erasing = new Map();
  /** Whose files are still looked for in the bucket after they were deleted: their id, which says nothing of who they were. */
  const goneIn = join(data, 'gone');
  const goneFile = (id) => join(goneIn, `${id}.json`);

  /**
   * Deletes all that is kept of somebody, and their record last. Until then it says `deleting`, so nobody is let in as them,
   * and one that is cut (the server was closed, or ended by force) is gone on with when it starts again.
   */
  function erase(id) {
    const work = async () => {
      store.change(id, (next) => (next.deleting ??= new Date().toISOString()));
      await people.stop(id);
      await within(forgetFiles(id), times.forget ?? FORGET_MS);
      await rm(people.folderOf(id), { recursive: true, force: true, maxRetries: 5 });
      if (settings.bucket) {
        mkdirSync(goneIn, { recursive: true, mode: 0o700 });
        writeWhole(goneFile(id), { until: new Date(Date.now() + (times.gone ?? GONE_MS)).toISOString() });
      }
      store.remove(id);
      team.forget(id);
    };
    if (!erasing.has(id)) erasing.set(id, work().finally(() => erasing.delete(id)));
    return erasing.get(id);
  }

  /** Deletes everything of whoever is at the page. When it does not go, they are let in again to ask for it again. */
  async function forget(req, res, { person }) {
    // Their sign-ins at Upload-Post and fal end first: only their own process can open them.
    await people.callPerson(person, 'POST', '/api/private/leave', {}, { secret: true, timeout: 60_000 });
    if (closing) return awayAnswer(req, res, new Away('OpenAdStudio is starting again. Try again in a minute.', { wait: 10 }));
    try {
      await erase(person);
    } catch (error) {
      say(`what is kept of ${person} could not be deleted: ${error.message}`);
      store.change(person, (next) => (next.deleting = null));
      return json(res, 503, { error: 'Not all of it could be deleted just now. Try again in a few minutes: your account is still here until it is.' });
    }
    return json(res, 200, { ok: true }, { 'Set-Cookie': signIn.signOut(req) });
  }

  /** Goes on with what was cut, and takes away what came to the bucket for somebody after they were deleted. */
  async function tidyUp() {
    const notYet = (id) => (error) => say(`what is kept of ${id} could not be deleted yet: ${error.message}`);
    for (const { id, deleting } of store.all()) if (deleting && !closing) await erase(id).catch(notYet(id));
    for (const name of settings.bucket && existsSync(goneIn) ? readdirSync(goneIn) : []) {
      const id = /^([0-9a-f]{12})\.json$/.exec(name)?.[1];
      if (!id || closing) continue;
      const over = !(Date.parse(readJson(goneFile(id))?.until) > Date.now());
      await within(forgetFiles(id), times.forget ?? FORGET_MS).then(() => over && rmSync(goneFile(id), { force: true }), notYet(id));
    }
  }
  let round = null;
  const tidy = () => (round ??= tidyUp().catch((error) => say(`the server could not tidy up: ${error.message}`)).finally(() => (round = null)));
  const tidying = setInterval(tidy, times.tidy ?? TIDY_MS);
  tidying.unref();
  tidy();

  /**
   * `GET /auth/people`: who is in, and whose ads this browser may be on. `POST` invites, `PATCH /auth/people/<id>` changes
   * what somebody may do and `DELETE` takes them out: only on one's own ads. `POST /auth/see` goes to the ads of another, or
   * back, and `DELETE /auth/see/<id>` leaves them.
   */
  async function whoIsIn(req, res, { token }, pathname) {
    const { method } = req;
    const id = /^\/auth\/(?:people|see)\/([0-9a-f]{12})$/.exec(pathname)?.[1] ?? null;
    let body = {};
    try {
      const text = method === 'GET' ? '' : String(await bodyOf(req));
      body = (text ? JSON.parse(text) : null) ?? {};
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return json(res, 400, { error: 'That is not JSON.' });
    }
    // Looked at only now: what they send takes its time to get here, and they may have signed out since.
    const session = sessionOf(req);
    if (session?.token !== token) return session ? notOfThis(res) : signedOut(res);
    const me = store.get(session.person);
    const mine = !session.on?.guest && team.isOwner(me);
    const answer = (more = {}) => json(res, 200, { me: me.email, own: team.isOwner(me), on: session.on?.guest ? session.on.person : null, places: team.placesOf(me.id), people: mine ? team.listed(me) : [], ...more });
    if (method === 'GET' && pathname === '/auth/people') return answer();
    try {
      if (method === 'POST' && pathname === '/auth/see') {
        const at = body.id === null ? null : String(body.id ?? '');
        if (!team.on(me, at)) throw new Refused(at ? 'You are not in those ads any more.' : 'You have no ads of your own here.', 404);
        signIn.move(req, at);
        return json(res, 200, { ok: true });
      }
      if (method === 'DELETE' && id && pathname.startsWith('/auth/see/')) {
        if (team.takeOut(id, (one) => one.person === me.id)) await people.tellNow(id);
        return json(res, 200, { ok: true });
      }
      if (!mine) return json(res, 403, { error: 'Only whoever these ads are of invites people.', guest: true });
      if (method === 'POST' && pathname === '/auth/people') return answer({ made: team.invite(me, body) });
      if (method === 'PATCH' && id && pathname.startsWith('/auth/people/')) {
        team.setRole(me, id, body.role);
        await people.tellNow(me.id);
        return answer();
      }
      if (method === 'DELETE' && id && pathname.startsWith('/auth/people/')) {
        if (team.takeOut(me.id, (one) => one.id === id)) await people.tellNow(me.id);
        return answer();
      }
    } catch (error) {
      if (error instanceof Refused) return json(res, error.status, { error: error.message });
      throw error;
    }
    return json(res, 404, { error: 'Not found.' });
  }

  let health = { at: 0, good: false };
  /** Whether this server can do its work: its folder can be written. Looked at every ten seconds at most. */
  function healthy() {
    if (Date.now() - health.at > 10_000) {
      health = { at: Date.now(), good: true };
      try {
        writeFileSync(join(data, 'health'), `${new Date().toISOString()}\n`, { mode: 0o600 });
      } catch {
        health.good = false;
      }
    }
    return health.good && !closing;
  }

  // ---- the routes

  async function route(req, res, address) {
    // Whoever watches the server asks by its own address, so this one is answered before looking at which was asked.
    if (req.url === '/healthz') return healthy() ? words(res, 200, 'ok') : words(res, 503, 'not ready');
    if (closing) return awayAnswer(req, res, new Away('OpenAdStudio is starting again. Try again in a minute.', { wait: 10 }));
    if (String(req.headers.host ?? '').toLowerCase() !== host) return words(res, 421, 'This is not the address of this OpenAdStudio.');
    if (!address) return words(res, 400, 'That is not an address of OpenAdStudio.');
    const { pathname } = address;
    const { method } = req;
    const reading = ['GET', 'HEAD'].includes(method);
    if (!reading && !['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return words(res, 405, 'Not allowed.');
    // A page of somebody else's cannot change anything here, whatever its browser sends along with it.
    const { origin } = req.headers;
    // An agent of the web may say the site of its company, and has its own token: no page of anybody is let in by that (mcp-http.mjs).
    if (origin !== undefined && origin !== url && (!reading || pathname.startsWith('/api/')) && !(pathname === '/mcp' && isSiteOfAgents(origin))) return json(res, 403, { error: 'Not from there.' });

    // ---- what needs nobody
    if (pageFile(req, res, pathname)) return void notForever(res);
    if (pathname.startsWith('/files/') && !settings.bucket) {
      if (reading) notForever(res);
      else req.setTimeout(STILL_MS, () => req.destroy());
      const { person } = await serveSigned(req, res, pathname.slice('/files/'.length), { keyOf: (id) => (open(store.get(id)) ? keys.files(id) : null), folderOf: people.folderOf });
      return log(req, person);
    }
    if (method === 'GET' && pathname === '/oauth/client.json' && url.startsWith('https:'))
      return json(res, 200, { client_id: `${url}/oauth/client.json`, client_name: 'OpenAdStudio', client_uri: url, redirect_uris: [`${url}/oauth/fal/callback`], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }, { 'Cache-Control': 'public, max-age=3600' });

    // ---- coming in and going out
    const from = addressOf(req, { behindProxy });
    if (method === 'GET' && pathname === '/auth/upload-post') {
      // Another page may ask for this one as a picture, and would use up the sign-ins of whoever looks at it.
      if (!goesThere(req)) return words(res, 403, 'Not from there.');
      if (signIn.straightIn(req, res, address.searchParams)) return undefined;
      const wait = limits.take('sign_in', from);
      if (wait) return signIn.problem(res, 429, 'Too many sign-ins', `Too many were started from your connection. Try again in ${Math.ceil(wait / 60)} minutes.`, { label: 'Back', href: '/', headers: { 'Retry-After': wait } });
      return signIn.begin(req, res, address.searchParams);
    }
    if (method === 'GET' && pathname === '/auth/upload-post/callback') {
      if (!goesThere(req)) return words(res, 403, 'Not from there.');
      return signIn.finish(req, res, address.searchParams, { mayAsk: () => !limits.take('sign_in', from) });
    }
    if (method === 'GET' && pathname === '/auth/new') return signIn.first(req, res, address.searchParams);
    if (method === 'POST' && pathname === '/auth/new') {
      const wait = limits.take('sign_in', from);
      if (wait) return signIn.problem(res, 429, 'Too many tries', `Try again in ${Math.ceil(wait / 60)} minutes.`, { label: 'Go on without it', href: '/', headers: { 'Retry-After': wait } });
      const said = new URLSearchParams(String(await bodyOf(req)));
      return signIn.first(req, res, new URLSearchParams({ next: address.searchParams.get('next') ?? '', before: said.get('before') ?? '', token: said.get('token') ?? '' }));
    }
    if (method === 'POST' && pathname === '/auth/sign-out') return ofThePage(req, res) && json(res, 200, { ok: true }, { 'Set-Cookie': signIn.signOut(req) });
    // Always of whoever is signed in, also on the ads of somebody else: these are never signed out by a guest.
    if (method === 'POST' && pathname === '/auth/sign-out-everywhere') return ofThePage(req, res) && json(res, 200, { ok: true }, { 'Set-Cookie': signIn.signOutEverywhere(req) });
    if (method === 'DELETE' && pathname === '/auth/account') {
      const session = ofThePage(req, res);
      // From the ads of somebody else nobody deletes their own by mistake.
      if (session?.on?.guest) return json(res, 409, { error: 'Go back to your own ads first.' });
      return session && forget(req, res, session);
    }

    // ---- the people somebody lets into their ads, and whose ads a browser is on
    const token = /^\/join\/([\w-]{1,100})$/.exec(pathname)?.[1];
    if (token && ['GET', 'POST'].includes(method)) {
      // As with the sign-in: only what somebody opens is counted.
      if (method === 'GET' && !goesThere(req)) return words(res, 403, 'Not from there.');
      const wait = limits.take('sign_in', from);
      if (wait) return signIn.problem(res, 429, 'Too many tries', `Try again in ${Math.ceil(wait / 60)} minutes.`, { label: 'Back', href: '/', headers: { 'Retry-After': wait } });
      const session = sessionOf(req);
      if (!session) return signIn.signInFirst(req, res, address);
      log(req, session.person);
      const posted = method === 'POST' ? new URLSearchParams(String(await bodyOf(req))) : null;
      if (posted && (origin !== url || sessionOf(req)?.token !== session.token || !tokenMatches(posted.get('token'), session.token))) return signIn.problem(res, 403, 'This page is not good any more', 'Open the link of the invitation again.', { label: 'Open it again', href: pathname });
      return team.joinPage(req, res, token, { session, posted, move: (at) => signIn.move(req, at) });
    }
    if (pathname === '/auth/people' || pathname.startsWith('/auth/people/') || pathname === '/auth/see' || pathname.startsWith('/auth/see/')) {
      const session = ofThePage(req, res);
      return session && whoIsIn(req, res, session, pathname);
    }

    // ---- the agents, by their token
    if (door.handles(pathname)) {
      // A program asks for these, or somebody opens them: never a picture in a page of anybody's, which would use up the count of whoever looks at it.
      if (reading && !goesThere(req)) return words(res, 403, 'Not from there.');
      const token = req.headers.authorization !== undefined;
      const agent = knownAgent(req);
      const wait = agent ? limits.take('agent', agent) : ((token ? limits.full('refused', from) : null) ?? limits.take('door', from));
      if (wait) return tooMany(res, wait);
      await door.handle(req, res, address);
      if (token && res.statusCode === 401) limits.take('refused', from);
      // Whose sign-in is renewed is only known now, and it is counted by agent (agent-auth.mjs).
      if (!agent && pathname === '/oauth/token' && res.statusCode === 200) limits.giveBack('door', from);
      return undefined;
    }

    // ---- the helper, by its ticket
    if (pathname.startsWith('/helper/')) {
      const ticket = String(req.headers['x-openads-ticket'] ?? '').toLowerCase();
      const person = whoseTicket(ticket);
      // With nothing that looks like a ticket it is no helper, and nothing was tried.
      if (!person) return ticketOver(res);
      const hash = keys.hash('ticket', ticket);
      const known = good.has(hash) || inShop.has(hash);
      // Only their process knows whether the rest of the ticket is right. Until it has said so it counts as a wrong one of
      // whoever sends it: somebody who knows whose it is and makes the rest up holds nobody back but themselves.
      if (!known) {
        const wait = limits.full('refused', from);
        if (wait) return tooMany(res, wait);
        limits.take('refused', from);
      }
      if (!open(store.get(person))) return ticketOver(res);
      log(req, person);
      const over = limits.take(reading ? 'read' : 'change', `helper ${hash}`);
      if (over) return tooMany(res, over);
      await pass(req, res, person, address, { goes: HELPER_GOES });
      const said = res.headersSent ? res.statusCode : null;
      if (said === 410) good.delete(hash);
      if (known || said === null) return undefined;
      // It looks at the ticket before anything else, so whoever is told that there is no such thing has a good one.
      if (said < 300 || said === 404) good.add(hash);
      if (good.has(hash) || said >= 500) limits.giveBack('refused', from);
      return undefined;
    }

    // ---- the page and what it asks for, by its cookie
    if (pathname.startsWith('/api/')) {
      if (pathname === '/api/private' || pathname.startsWith('/api/private/')) return json(res, 404, { error: 'Not found.' });
      const session = ofThePage(req, res);
      if (!session) return undefined;
      const { on } = session;
      if (!on) return signedOut(res);
      if (on.guest && !guestMay(on.guest.role, method, pathname)) return json(res, 403, { error: refusal(on.guest), guest: true });
      return pass(req, res, on.person, address, { guest: on.guest });
    }
    if (!reading) return json(res, 404, { error: 'Not found.' });
    const session = sessionOf(req);
    if (!session) return pathname === '/' ? signIn.signInPage(res) : pathname === '/oauth/fal/callback' ? signIn.signInPage(res, { note: 'Sign in, and then connect fal again.' }) : words(res, 401, 'Sign in to OpenAdStudio first.');
    log(req, session.person);
    const wait = limits.take(pathname === '/' ? 'read' : 'media', session.person);
    if (wait) return tooMany(res, wait);
    const { on } = session;
    // Whoever was only invited has nothing here until they open their link, and nothing any more once they were taken out.
    if (!on) return pathname === '/' ? signIn.problem(res, 403, 'Nothing is open for you yet', `You are in as ${session.email}. Open the link of your invitation. If it does not work any more, ask for another one.`, { label: 'Sign in with another account' }) : words(res, 403, 'OpenAdStudio is not open for this account.');
    // Where fal is connected is of whoever pays it.
    if (on.guest && pathname.startsWith('/oauth/')) return words(res, 403, refusal(on.guest));
    return pass(req, res, on.person, address, { token: session.token, guest: on.guest });
  }

  /** Answers a request that something went wrong with. */
  function broke(res, error, path) {
    // Whoever asked is gone, or has half an answer already: there is nothing to say to them. (A request that was read to
    // its end counts as destroyed, so that says nothing here.)
    if (res.destroyed) return undefined;
    if (res.headersSent) return res.destroy();
    if (error instanceof Refusal) return json(res, error.status, { error: error.message });
    // Where it broke, and never what was being said: the words of an error may be somebody's.
    say(`${error?.name ?? 'Error'} at ${path}\n${String(error?.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line)).slice(0, 8).join('\n')}`);
    return json(res, 500, { error: 'Something went wrong inside OpenAdStudio. Try again in a minute.' });
  }

  const server = http.createServer(
    // A video of 200 MB over a slow line takes its time; what stands still is cut by STILL_MS. A proxy keeps its connections
    // for a minute and a half, and one that this side closed first would break its next request.
    { requestTimeout: 30 * 60_000, headersTimeout: 20_000, keepAliveTimeout: 120_000 },
    async (req, res) => {
      const began = performance.now();
      const address = askedFor(req, url);
      const path = address ? pathForLog(address.pathname) : '/…';
      res.on('close', () => path !== '/healthz' && say(`${req.method} ${path} ${res.statusCode}${res.writableFinished ? '' : ' cut'} ${Math.round(performance.now() - began)}ms ${req.person ?? '-'}`));
      for (const [name, value] of Object.entries(forever)) res.setHeader(name, value);
      if (closing) res.setHeader('Connection', 'close');
      try {
        await route(req, res, address).catch((error) => broke(res, error, path));
      } catch {
        // Whatever goes wrong with one request, it ends: one that is left open is memory that never comes back.
        res.destroy();
      }
    }
  );

  return {
    server,
    people,
    store,
    keys,
    /** Stops taking requests, lets everybody finish what is on its way, and ends. */
    async close() {
      if (closing) return;
      closing = true;
      clearInterval(tidying);
      const stopped = new Promise((resolve) => server.close(resolve));
      server.closeIdleConnections();
      // Whoever is being deleted is deleted first, when there is time for it. If not, the next start goes on with it.
      await Promise.all([people.close(), within(Promise.allSettled(erasing.values()), CLOSE_MS - 2000).catch(() => {})]);
      server.closeAllConnections();
      await stopped;
    },
  };
}

/** What the server keeps for itself, in server.json. */
function own_(data) {
  const file = join(data, 'server.json');
  const read = () => readJson(file, {}) ?? {};
  return { read, write: (patch) => writeWhole(file, { ...read(), ...patch }) };
}

// ---------------------------------------------------------------- the command

/** The folder of the data, made and tried: `Error` in one line when it cannot be written. */
function dataFolder(data) {
  try {
    mkdirSync(data, { recursive: true, mode: 0o700 });
    writeFileSync(join(data, 'health'), `${new Date().toISOString()}\n`, { mode: 0o600 });
  } catch (error) {
    throw new Error(`The folder ${data} cannot be written (${error.code ?? error.message}). OPENADSTUDIO_DATA says which one to use.`);
  }
}

/** Whether the bucket works, before anybody's video depends on it. One that did before is only not well now: that is said, and OpenAdStudio starts. */
async function tryBucket({ env, bucket, data }, say) {
  if (!bucket) return;
  const own = own_(data);
  const which = `${bucket.endpoint}/${bucket.bucket}`;
  const problem = await proveStorage({ env });
  if (!problem) return own.write({ bucket: which });
  if (own.read().bucket !== which) throw new Error(problem);
  say(`${problem} It worked before, so OpenAdStudio starts without it.`);
}

/** `openadstudio serve`: starts, and goes on until it is told to stop. Answers what a test needs of it. */
export async function serve(env = process.env) {
  // Heard, and nothing done: Node would open its debugger, to any program of this user, over everything that is kept here.
  process.on('SIGUSR1', () => {});
  const print = (line) => console.log(line);
  const settings = readSettings(env);
  dataFolder(settings.data);
  const release = await claimFolder(settings.data);
  await tryBucket(settings, print);
  const gateway = createGateway(settings, { print });
  const { server } = gateway;
  await new Promise((resolve, reject) => server.once('error', reject).listen(settings.port, settings.host, resolve)).catch((error) => {
    throw new Error(error.code === 'EADDRINUSE' ? `Port ${settings.port} is taken by another program. OPENADSTUDIO_PORT says which one to use.` : `OpenAdStudio cannot listen on ${settings.host}:${settings.port}: ${error.message}`);
  });
  print(`OpenAdStudio ${VERSION} is open at ${settings.url}, listening on ${settings.host}:${server.address().port}`);
  print(`Data folder: ${settings.data}. Videos: ${settings.bucket ? `the bucket ${settings.bucket.bucket}` : 'the same folder'}. ${settings.allow.length ? `Open to ${settings.allow.length} ${settings.allow.length === 1 ? 'person' : 'people'}.` : 'Open to everybody.'}`);

  // What one request left halfway is written down, and the others go on: here a mistake would be everybody's.
  process.on('unhandledRejection', (error) => print(`${new Date().toISOString()} something was left halfway: ${error?.name ?? 'Error'}\n${String(error?.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line)).slice(0, 8).join('\n')}`));

  let stopping = false;
  const stop = async () => {
    // Asked twice, it does not wait for anybody.
    if (stopping) process.exit(1);
    stopping = true;
    print('OpenAdStudio is closing: everybody finishes what is on its way.');
    setTimeout(() => process.exit(1), CLOSE_MS).unref();
    await gateway.close();
    await release();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  // Started by another program (scripts/try-web.mjs, a test), it ends when that one is gone, however it went.
  if (process.connected) process.once('disconnect', stop);
  return gateway;
}
