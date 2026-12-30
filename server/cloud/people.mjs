// One process a person: starting it when somebody asks for something of theirs, putting it to sleep when nobody has for
// a while, waking it when its own clock says so, and carrying requests to it.
//
// They are apart so that nothing of one can reach another: each process can open its own folder and no other, knows only
// its own keys, and if it stops, it stops for one person. The server never opens what is in those folders by itself.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import { tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ROOT } from '../config.mjs';
import { uploadPostWho } from '../connections.mjs';
import { changesHands, isOpen, plainEmail } from './store.mjs';

const PROGRAM = fileURLToPath(new URL('./person.mjs', import.meta.url));
/** What of the server's settings a person's process is told, by name. Everything else, the secret first of all, stays here. */
const TOLD = ['OPENADSTUDIO_STORAGE', 'OPENADSTUDIO_R2_ENDPOINT', 'OPENADSTUDIO_R2_BUCKET', 'OPENADSTUDIO_R2_KEY_ID', 'OPENADSTUDIO_R2_SECRET', 'OPENADSTUDIO_R2_REGION', 'OPENADSTUDIO_QUOTA_GB', 'OPENADSTUDIO_SITE', 'OPENADSTUDIO_BRAND', 'OPENADSTUDIO_UPLOAD_POST_API', 'OPENADSTUDIO_UPLOAD_POST_MCP', 'OPENADSTUDIO_FAL_API', 'OPENADSTUDIO_FAL_MCP'];

/** What says to a process whose it is, where their things are and with what they are sealed: the one of a person, and `openadstudio import`. */
export const personEnv = ({ id, folder, url, keys, env, workshop = false }) => ({
  OPENADSTUDIO_HOME: folder,
  OPENADSTUDIO_CLOUD: '1',
  OPENADSTUDIO_URL: url,
  OPENADSTUDIO_PERSON: id,
  OPENADSTUDIO_KEY: keys.person(id).toString('base64url'),
  OPENADSTUDIO_FILES_KEY: keys.files(id).toString('base64url'),
  TZ: 'UTC',
  // That there is one, and never where it is.
  ...(workshop ? { OPENADSTUDIO_WORKSHOP: 'yes' } : {}),
  ...Object.fromEntries(TOLD.filter((name) => env[name]).map((name) => [name, env[name]])),
});

export const TIMES = {
  /** With no request for this long, and nothing at work, it is put to sleep. */
  sleep: 15 * 60_000,
  /** The same when it was the clock that woke it and nobody is there. */
  clock: 60_000,
  /** How often the ones that are awake are looked at, and the clock of the others. */
  look: 30_000,
  /** How long a start may take, and how long a bad one is not tried again. */
  start: 30_000,
  retry: 5000,
  /** How long one that was told to leave has before it is ended. It takes 20 seconds at most by itself. */
  leave: 24_000,
  /** One that has not answered for this long is ended: it starts again with the next request. */
  deaf: 120_000,
};
/** How long a socket's path may be: macOS takes 103 characters, Linux 107. */
const LONGEST = 100;
/** The most that is kept of what a process printed, for whoever has to look into it. */
const PRINTED = 1024 * 1024;
/** How many are woken by the clock at once. */
const WAKING = 3;

/** Why somebody's process cannot be asked now, in words for that person. `wait`: the seconds after which it is worth trying again. */
export class Away extends Error {
  constructor(message, { status = 503, wait = 5 } = {}) {
    super(message);
    this.name = 'Away';
    Object.assign(this, { status, wait });
  }
}

/** How many can be awake at once with the memory there is: each takes some 60 MB, and the server and the system need theirs. */
export function roomFor({ limit = process.constrainedMemory?.() ?? 0, total = totalmem() } = {}) {
  const mb = (limit > 0 && limit < total ? limit : total) / 1024 / 1024;
  return Math.max(3, Math.floor((mb * 0.8 - 200) / 80));
}

/** How many of them are only for whoever has ads on: two, or a tenth when that is more, and never more than half. */
export const keptFor = (most) => Math.min(Math.floor(most / 2), Math.max(2, Math.ceil(most / 10)));

/** A flag of Node, if this one has it: an older one does not start with a flag it does not know (--disable-sigusr1 came with 22.14). */
const known = (flag) => (process.allowedNodeEnvironmentFlags.has(flag) ? [flag] : []);

const NOT_OPEN = 'OpenAdStudio is not open for this account.';
const token = () => randomBytes(32).toString('hex');
/** What the page and the person see of the agents that are connected: never what lets them in. */
export const agentsOf = (account) => (account.agents ?? []).map(({ id, name, since, last_at }) => ({ id, name, since, last: last_at ?? null }));

/** `open(account)`: whether that person may still come in. `say(line)`: the server's log. `told(account)`: what their process is told of who works there. `program`: what runs for each, for tests. `workshop`: whether there is one, and `finish(ticket)`, what has it do a piece of work by itself. */
export function createPeople({ data, url, keys, store, limits, env = process.env, times = {}, most = roomFor(), program = PROGRAM, say = () => {}, open = isOpen, told = (account) => ({ agents: agentsOf(account) }), workshop = false, finish = null }) {
  const wait = { ...TIMES, ...times };
  mkdirSync(join(data, 'people'), { recursive: true, mode: 0o700 });
  const people = realpathSync(join(data, 'people'));
  const folderOf = (id) => join(people, id);
  /** The processes there are, by person: starting, awake or leaving. */
  const here = new Map();
  /** The last bad start of each, or its end soon after one, `{ at, words }`, so that what cannot run is not started over and over. */
  const bad = new Map();
  let closing = false;
  /** Folders for the sockets whose own path would be too long. */
  let short = null;

  function socketOf(id) {
    const own = join(folderOf(id), 'panel.sock');
    if (Buffer.byteLength(own) <= LONGEST) return { path: own, apart: null };
    short ??= join(realpathSync(tmpdir()), `openads-${randomBytes(4).toString('hex')}`);
    const apart = join(short, id);
    mkdirSync(apart, { recursive: true, mode: 0o700 });
    return { path: join(apart, 'panel.sock'), apart };
  }

  /** Where what it prints goes: a file of their own folder, never the server's log, because it may speak of their business. */
  function printed(id) {
    const file = join(folderOf(id), 'panel.log');
    if (existsSync(file) && statSync(file).size > PRINTED) renameSync(file, `${file}.old`);
    return openSync(file, 'a', 0o600);
  }

  function run(one) {
    const { id } = one;
    const folder = folderOf(id);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const { path, apart } = socketOf(id);
    Object.assign(one, { socket: path, token: token(), secret: token() });
    const package_ = realpathSync(ROOT);
    // Each folder twice: itself, and all that is in it.
    const both = (flag, dir) => [`${flag}=${dir}`, `${flag}=${join(dir, '*')}`];
    const flags = [
      '--permission',
      ...both('--allow-fs-read', package_),
      ...[folder, ...(apart ? [apart] : [])].flatMap((dir) => [...both('--allow-fs-read', dir), ...both('--allow-fs-write', dir)]),
      // From Node 25 on, --permission closes the network too, and this process speaks to Upload-Post, fal and the bucket.
      ...(Number(process.versions.node.split('.')[0]) >= 25 ? ['--allow-net'] : []),
      // Little memory while it does little, and an end to it: one that goes on growing stops by itself, for one person.
      '--max-semi-space-size=1',
      '--max-old-space-size=384',
      '--no-warnings',
      // It would open files anywhere, --permission or not, and nothing here uses it.
      ...known('--no-experimental-sqlite'),
      // Nobody opens a debugger in it by a signal.
      ...known('--disable-sigusr1'),
    ];
    const log = printed(id);
    try {
      one.child = spawn(process.execPath, [...flags, program], {
        cwd: folder,
        stdio: ['ignore', log, log, 'ipc'],
        env: { ...personEnv({ id, folder, url, keys, env, workshop }), OPENADSTUDIO_TOKEN: one.token, OPENADSTUDIO_PRIVATE: one.secret, ...(apart ? { OPENADSTUDIO_SOCKET: path } : {}) },
      });
    } finally {
      closeSync(log);
    }
    return new Promise((resolve, reject) => {
      const late = setTimeout(() => (one.child.kill('SIGKILL'), reject(new Error('it took too long to start'))), wait.start);
      one.child.on('message', (message) => {
        if (message?.ready) clearTimeout(late), resolve();
        // The last thing it says: what it was doing may have changed since it was last looked at. One that is not leaving has something to do now.
        if (message && 'wake_at' in message) {
          const at = saysOfItself(id, message);
          if (at && !one.leaving && one.awake && Date.parse(at) <= Date.now()) void due(id);
        }
        if (typeof message?.email === 'string' && !one.said) (one.said = true), isNow(id, message);
        // Its folder is held for something else: it leaves by itself, and that is told instead of a start that went wrong.
        if (typeof message?.away === 'string') {
          clearTimeout(late);
          one.leaving = true;
          bad.set(id, { at: Date.now(), words: message.away });
          reject(new Away(message.away, { wait: 30 }));
        }
      });
      one.child.once('error', (error) => (clearTimeout(late), over(one, error.message), reject(error)));
      one.child.once('exit', async (code, signal) => {
        clearTimeout(late);
        // Its last words may still be on their way when it is gone.
        if (one.child.connected) await Promise.race([new Promise((done) => one.child.once('disconnect', done)), pause(500)]);
        over(one, signal ?? `code ${code}`);
        reject(new Error('it stopped while it was starting'));
      });
    });
  }

  /**
   * Writes in somebody's record on the server's own account, with no request to answer. When it cannot (the disk is full)
   * that is said and everything goes on: it is looked at again soon, and an error here would end the server for everybody.
   */
  function note(id, edit) {
    try {
      store.change(id, edit);
    } catch (error) {
      say(`the record of ${id} could not be written: ${error.code ?? error.message}`);
    }
  }

  /** Writes down when somebody wants to be woken, and whether they have ads on. */
  function saysOfItself(id, { wake_at: at, ads_on = null }) {
    const when = Number.isFinite(Date.parse(at)) ? new Date(at).toISOString() : null;
    const account = store.get(id);
    const now = { wake_at: when, ...(typeof ads_on === 'boolean' ? { ads_on } : {}) };
    if (account && Object.entries(now).some(([name, value]) => account[name] !== value)) note(id, (next) => Object.assign(next, now));
    return when;
  }

  /** Whether somebody has ads on, as their process said the last time. In a record from before that was kept, whoever asked to be woken may have. */
  const hasAds = (id) => {
    const { ads_on, wake_at } = store.get(id) ?? {};
    return ads_on ?? Boolean(wake_at);
  };

  /**
   * Upload-Post gives somebody another email than the one on file: they changed it there, and their record follows, so that
   * they find what is theirs from any browser. Not when somebody else here has that one, or when it may not come in. What
   * their process says is only why it is looked at: with the token it gives, Upload-Post says which one it is.
   * Whoever was in signs in again, and the people they let in are invited again: an account goes to other hands by its
   * email being changed.
   */
  async function isNow(id, { email: said, access }) {
    if (store.get(id)?.email === plainEmail(said)) return;
    const email = await uploadPostWho(access).then((who) => plainEmail(who.email), () => null);
    const account = store.get(id);
    if (!email || !account || account.email === email || store.byEmail(email) || !open({ ...account, email })) return;
    note(id, (next) => changesHands(next, email));
    if (store.get(id).email === email) say(`${id} has another email at Upload-Post now, and is known by it here`);
  }

  /** It is gone. One that nobody told to leave is written down, and if it had just started it waits a little before it is started again. */
  function over(one, how) {
    if (one.over) return;
    one.over = true;
    here.delete(one.id);
    if (!one.leaving) {
      if (Date.now() - one.since < wait.retry) bad.set(one.id, { at: Date.now() });
      say(`the process of ${one.id} stopped by itself (${how}). What it printed is in people/${one.id}/panel.log`);
    }
    one.went();
  }

  /**
   * Makes room for one more when there are as many awake as the memory takes: whoever has been still for longest sleeps
   * first. The last places are kept for whoever has ads on, who has money going out and must always get in to stop it.
   */
  async function makeRoom(id) {
    for (;;) {
      const all = [...here.values()];
      const others = all.filter((one) => !hasAds(one.id));
      const among = !hasAds(id) && others.length > most - keptFor(most) ? others : all.length > most ? all : null;
      if (!among) return;
      const leaving = among.find((one) => one.leaving);
      if (leaving) {
        await leaving.gone;
        continue;
      }
      const still = among.filter((one) => one.awake && !one.open && Date.now() - one.last > wait.retry).sort((a, b) => a.last - b.last);
      let slept = false;
      for (const one of still) if ((slept = await sleepIfStill(one, wait.retry))) break;
      if (!slept) throw new Away('OpenAdStudio has more people at once than it can hold. Try again in a minute.', { wait: 60 });
    }
  }

  function start(id) {
    const one = { id, child: null, awake: false, leaving: false, over: false, open: 0, last: Date.now(), since: Date.now(), byClock: false, deaf: null, said: false, other: false };
    one.gone = new Promise((resolve) => (one.went = resolve));
    here.set(id, one);
    one.ready = (async () => {
      try {
        await makeRoom(id);
        await run(one);
        // So that the first page it answers already says which agents there are.
        do {
          one.other = false;
          await tellAgents(one);
        } while (one.other);
        Object.assign(one, { awake: true, since: Date.now() });
        bad.delete(id);
        return one;
      } catch (error) {
        if (!one.child) here.delete(id), one.went();
        if (error instanceof Away) throw error;
        bad.set(id, { at: Date.now() });
        say(`the process of ${id} did not start: ${error.message}. What it printed is in people/${id}/panel.log`);
        throw new Away('Your OpenAdStudio could not start. Try again in a few seconds.', { wait: Math.ceil(wait.retry / 1000) });
      }
    })();
    // Whoever asked hears of it; a start nobody waits for any more must not end the server.
    one.ready.catch(() => {});
    return one.ready;
  }

  /** Their process, awake: started when it is not, once however many ask at the same time, and never for somebody who is gone. */
  async function awake(id) {
    for (;;) {
      if (!open(store.get(id))) throw new Away(NOT_OPEN, { status: 403 });
      if (closing) throw new Away('OpenAdStudio is starting again. Try again in a minute.', { wait: 30 });
      const one = here.get(id);
      if (!one) break;
      if (!one.leaving) return one.ready;
      await one.gone;
    }
    const { at = 0, words: why = null } = bad.get(id) ?? {};
    const left = wait.retry - (Date.now() - at);
    if (left > 0) throw new Away(why ?? 'Your OpenAdStudio stopped and is starting again. Try again in a few seconds.', { wait: why ? 30 : Math.ceil(left / 1000) });
    return start(id);
  }

  /** One request to a process that is awake. Answers what it begins to answer, and counts it as open until it is all said. */
  function reach(one, { method = 'GET', path, headers = {}, body = null, signal = null, secret = false }) {
    one.open += 1;
    const done = () => {
      one.open -= 1;
      one.last = Date.now();
    };
    return new Promise((resolve, reject) => {
      const stream = typeof body?.pipe === 'function';
      const request = http.request({
        socketPath: one.socket,
        // A connection each: one kept from before would be the first to break when the process is another.
        agent: false,
        method,
        path,
        signal: signal ?? undefined,
        // It is closed here, once the answer is read. Closed there as soon as it is said, what node still writes after something
        // long (nothing, zero bytes of it) breaks on a closed socket, and the answer to what was done already is lost with it.
        headers: { ...headers, host: 'localhost:80', connection: 'keep-alive', 'x-openads-token': one.token, ...(secret ? { 'x-openads-private': one.secret } : {}), ...(body !== null && !stream ? { 'content-length': Buffer.byteLength(body) } : {}) },
      });
      request.on('response', (answer) => (answer.once('close', done), resolve(answer)));
      request.once('error', (error) => (request.res ? null : done(), reject(error)));
      if (stream) {
        body.once('error', (error) => request.destroy(error));
        body.pipe(request);
      } else request.end(body ?? undefined);
    });
  }

  /**
   * One request to a person's process, started if it sleeps. One that stopped before it answered is started again and
   * asked once more, when asking twice does nothing twice: a GET. `still()`: whether whoever asks may still, looked at last.
   */
  async function send(id, ask) {
    for (let again = false; ; again = true) {
      const one = await awake(id);
      // Waking takes a while, and whoever asks may have been taken out meanwhile.
      if (ask.still && !ask.still()) throw new Away('This is not open for you any more. Load the page again.', { status: 403 });
      one.byClock = ask.byClock === true && one.byClock;
      try {
        return await reach(one, ask);
      } catch (error) {
        if (ask.signal?.aborted) throw error;
        if (!again && (ask.method ?? 'GET') === 'GET') {
          // Its end is told a moment after its socket breaks.
          await Promise.race([one.gone, pause(500)]);
          bad.delete(id);
          continue;
        }
        // Its path may say a name of theirs: only what broke is written down.
        say(`the process of ${id} broke off a ${ask.method}: ${error.code ?? error.message}${one.child ? '' : ', it had ended'}`);
        throw new Away('OpenAdStudio stopped in the middle of that. Look at how things stand before you do it again.', { status: 502 });
      }
    }
  }

  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref());

  /** The whole of an answer: `{ status, body, text }`, `body` what its JSON says or null. */
  async function whole(answer) {
    const chunks = [];
    for await (const chunk of answer) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString('utf8');
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      // Not everything it answers is JSON: the status says the rest.
    }
    return { status: answer.statusCode, body, text };
  }

  const asked = (method, path, body, { headers = {}, ...more } = {}) => ({ method, path, body: body === null ? null : JSON.stringify(body), headers: { ...(body === null ? {} : { 'content-type': 'application/json' }), ...headers }, ...more });
  const within = (signal, timeout) => (signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout));
  /** The server's own errands to a process that is awake. They are nobody's request, so they do not keep it from sleeping. */
  async function errand(one, method, path, body = null, { timeout = 10_000 } = {}) {
    const last = one.last;
    try {
      return await whole(await reach(one, asked(method, path, body, { secret: true, signal: AbortSignal.timeout(timeout) })));
    } finally {
      one.last = last;
    }
  }

  const words = (status, error, seconds) => ({ status, body: { error, ...(seconds ? { wait: seconds } : {}) }, text: JSON.stringify({ error }) });

  /**
   * What the rest of the server asks a person's process for: `{ status, body, text }`. Never throws for what a person can
   * be told: too many requests, somebody who may not come in or a process that does not start are answers too.
   */
  async function callPerson(id, method, path, body = null, { headers = {}, signal = null, still = null, timeout = 120_000, secret = false } = {}) {
    if (!open(store.get(id))) return words(403, NOT_OPEN);
    // Their agents wait when the page has used up what there is, and never the other way round: one that asks the same over
    // and over would leave whoever is looking at the page without a way to turn an ad off.
    const kind = method === 'GET' ? 'read' : 'change';
    const over = secret ? null : (limits.full(kind, id) ?? limits.take(kind, `${id} agent`));
    if (over) return words(429, `That is too many requests in a minute. Try again in ${over} seconds.`, over);
    try {
      return await whole(await send(id, asked(method, path, body, { headers, secret, still, signal: within(signal, timeout) })));
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error instanceof Away) return words(error.status, error.message, error.wait);
      return words(504, 'OpenAdStudio took too long to answer. Try again in a minute.', 30);
    }
  }

  // ---------------------------------------------------------------- sleeping and waking

  /** Tells it to leave and waits until it has. */
  function leave(one) {
    if (!one.leaving) {
      one.leaving = true;
      one.child?.kill('SIGTERM');
      const late = setTimeout(() => one.child?.kill('SIGKILL'), wait.leave);
      one.gone.then(() => clearTimeout(late));
    }
    return one.gone;
  }

  const still = (one, ms) => one.awake && !one.leaving && !one.open && Date.now() - one.last >= ms;

  /** What it says of itself: whether it is at work, and when it wants to be woken, which is written down. */
  async function look(one) {
    const { status, body } = await errand(one, 'GET', '/api/panel');
    if (status !== 200) return { busy: false };
    return { busy: body.busy === true, wake_at: saysOfItself(one.id, body) };
  }

  /** Puts it to sleep if nobody has asked for anything in that time and it is doing nothing. Answers whether it sleeps. */
  async function sleepIfStill(one, ms) {
    if (!still(one, ms)) return false;
    const { busy } = await look(one).catch(() => ({ busy: true }));
    if (busy || !still(one, ms)) return false;
    await leave(one);
    return true;
  }

  /** Has the workshop do the piece of work of a ticket. When it cannot, their process hears of it: nothing would wait for it but time. */
  async function finishFor(one, ticket) {
    if (await finish(ticket)) return;
    say(`what ${one.id} had to be cut could not be`);
    if (one.awake && !one.leaving) await errand(one, 'POST', '/api/private/unfinished', {}).catch(() => null);
  }

  const waking = new Set();
  /** Does what somebody's clock asked for. One that could not be done waits a while instead of being tried at every look. */
  async function due(id) {
    if (waking.has(id) || waking.size >= WAKING) return;
    waking.add(id);
    const later = () => note(id, (next) => (next.wake_at = new Date(Date.now() + 10 * 60_000).toISOString()));
    const before = store.get(id).wake_at;
    try {
      const slept = !here.has(id);
      const one = await awake(id);
      if (slept) one.byClock = true;
      const { status, body } = await errand(one, 'POST', '/api/private/due', {}, { timeout: 10 * 60_000 });
      // A film that is ready is cut with nobody there. It takes minutes, and holds up nothing else of the clock.
      if (finish && typeof body?.ticket === 'string') void finishFor(one, body.ticket);
      const { wake_at } = await look(one);
      if (status >= 400 || (wake_at && wake_at === before)) later();
    } catch (error) {
      say(`what was due for ${id} was not done: ${error.message}`);
      if (store.get(id)?.wake_at === before) later();
    } finally {
      waking.delete(id);
    }
  }

  /** The server's clock: looks at everybody that is awake, and wakes whoever asked for it. */
  async function tick() {
    if (closing) return;
    await Promise.all(
      [...here.values()].filter((one) => one.awake && !one.leaving).map(async (one) => {
        try {
          if (!(await sleepIfStill(one, one.byClock ? Math.min(wait.clock, wait.sleep) : wait.sleep))) await look(one);
          one.deaf = null;
        } catch {
          one.deaf ??= Date.now();
          if (Date.now() - one.deaf < wait.deaf || one.over) return;
          say(`the process of ${one.id} does not answer and was ended`);
          one.child.kill('SIGKILL');
        }
      })
    );
    for (const account of store.all()) if (open(account) && Date.parse(account.wake_at) <= Date.now()) due(account.id);
  }
  let ticking = false;
  const clock = setInterval(async () => {
    if (ticking) return;
    ticking = true;
    await tick().catch((error) => say(`the clock failed: ${error.message}`));
    ticking = false;
  }, wait.look);
  clock.unref();

  const tellAgents = (one) => errand(one, 'PUT', '/api/private/agents', told(store.get(one.id) ?? {})).catch(() => null);

  return {
    folderOf,
    send,
    callPerson,
    tick,
    /** Tells somebody's process, when it is awake, which agents they have now. One that wakes is told by itself. */
    agentsChanged(id) {
      const one = here.get(id);
      if (one?.awake && !one.leaving) tellAgents(one);
      // On its way up it is told again before anybody is let in: what it heard may be from before this.
      else if (one) one.other = true;
    },
    /** The same, waited for: whoever was taken out has nothing going on there when this answers. A process that does not say so is ended, and hears it when it starts. */
    async tellNow(id) {
      const one = here.get(id);
      if (!one || one.leaving) return;
      await one.ready.catch(() => {});
      if (one.over || one.leaving) return;
      if ((await tellAgents(one))?.status !== 200) await leave(one);
    },
    /** Who is awake, for whoever runs the server and for the tests. */
    awake: () => [...here.values()].filter((one) => one.awake && !one.leaving).map(({ id, child, open, last, socket }) => ({ id, pid: child.pid, open, last, socket })),
    /** Ends somebody's process and waits until it is gone. */
    async stop(id) {
      const one = here.get(id);
      if (!one) return;
      await one.ready.catch(() => {});
      await leave(one);
    },
    /** Everybody leaves: nobody is started any more, and each has its time to finish what is on its way. */
    async close() {
      closing = true;
      clearInterval(clock);
      await Promise.all([...here.values()].map((one) => (one.child ? leave(one) : one.gone)));
      if (short) rmSync(short, { recursive: true, force: true });
    },
  };
}
