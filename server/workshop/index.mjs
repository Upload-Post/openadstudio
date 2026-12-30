// `openadstudio workshop`: what draws, cuts and keeps the files for agents that have no computer of their own to do it on
// (docs/web.md, "The workshop"): ChatGPT, Claude or Grok on the web, or one of a computer with nothing of ours installed.
//
// It is another program than the one that keeps everybody's sign-ins (`openadstudio serve`), and meant to be in another
// container: this one runs ffmpeg and a browser over what agents write, and holds nothing of anybody. It has no key, asks
// no model, and pays and publishes nothing. All it is given is the ticket of one piece of work, and with it it does what
// the helper on somebody's computer does, with that helper's own code, asking OpenAdStudio by its public address.
//
// Each piece of work has a program (worker.mjs) and a folder of its own, which are gone some minutes after it is handed
// over. Started as root, each program is another user of the system, so what goes wrong in one reaches no other. Only
// whoever knows OPENADSTUDIO_WORKSHOP_SECRET is listened to: the server.
import { spawn } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import { chmodSync, chownSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync, statfsSync, utimesSync } from 'node:fs';
import { createServer } from 'node:http';
import { cpus, setPriority, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { VERSION } from '../config.mjs';
import { addressOf } from '../helper/client.mjs';
import { examine, findTools } from '../helper/doctor.mjs';

const WORKER = fileURLToPath(new URL('./worker.mjs', import.meta.url));

export const TIMES = {
  /** A program whose work nobody asks for anything of in this long is closed. What was written stays, and the next call goes on with it. */
  idle: 35 * 60_000,
  /** How long the folder stays once the work is handed over: what came of it can still be looked at. */
  done: 20 * 60_000,
  /** How long it stays when nobody comes back. A ticket is good for six hours. */
  kept: 7 * 3_600_000,
  /** The most that one thing may take once it is its turn. */
  turn: 25 * 60_000,
  /** The most a program may take to answer. It says in some forty seconds that it goes on: one that does not is stuck, and ended. */
  answer: 4 * 60_000,
  /** How long a program has to start, and to leave when it is told to. */
  start: 20_000,
  leave: 6000,
  look: 30_000,
};
/** The most a message may be: a whole file that an agent writes. */
const MOST = 1024 * 1024;
/** The least that has to be free where the work is done for another one to begin. */
const SPARE = 1.5 * 1024 ** 3;
/**
 * What one person may have here at once: programs that are open, and folders, of those and of the work that was left. One
 * piece of work goes on at a time for each, in some windows of their agents. And one of them draws or cuts, so nobody
 * keeps the others waiting.
 */
const EACH = { open: 3, folders: 8 };
/** The users of the system the programs run as, when whoever starts them is root. */
const USERS = { from: 20_000, many: 10_000 };
/** No signal opens Node's debugger, which listens to everybody of this machine, in a program that runs over what an agent wrote. An older Node does not know the flag. */
const NO_DEBUGGER = process.allowedNodeEnvironmentFlags.has('--disable-sigusr1') ? ['--disable-sigusr1'] : [];
/** What of its own settings each program is told. */
const TOLD = ['PATH', 'OPENADSTUDIO_FFMPEG', 'OPENADSTUDIO_FFPROBE', 'OPENADSTUDIO_CHROME', 'OPENADSTUDIO_CHROME_SANDBOX', 'OPENADSTUDIO_WHISPER_MODEL', 'OPENADSTUDIO_CARDS', 'OPENADSTUDIO_WORKSHOP_WAIT', 'NODE_TEST_CONTEXT'];

/** The settings, from the environment, or an Error in one line that says what to put right. */
export function readSettings(env = process.env) {
  const secret = String(env.OPENADSTUDIO_WORKSHOP_SECRET ?? '').trim();
  if (!/^\S{16,}$/.test(secret)) throw new Error('OPENADSTUDIO_WORKSHOP_SECRET is missing, too short or has spaces: the same one the server has, of 16 characters or more. Make it with: openssl rand -base64 32');
  let url;
  try {
    url = addressOf(env);
  } catch (error) {
    throw new Error(`OPENADSTUDIO_URL has to be the public address of OpenAdStudio, the one people open. ${error.message}`);
  }
  const whole = (name, otherwise, least = 1) => {
    if (!env[name]) return otherwise;
    const said = Number(env[name]);
    if (!Number.isInteger(said) || said < least) throw new Error(`${name} has to be a whole number, ${least} or more.`);
    return said;
  };
  const atOnce = whole('OPENADSTUDIO_WORKSHOP_AT_ONCE', Math.max(1, Math.floor(cpus().length / 4)));
  return {
    env,
    url,
    secret,
    host: env.OPENADSTUDIO_HOST?.trim() || '127.0.0.1',
    port: whole('OPENADSTUDIO_PORT', 4530, 0),
    dir: resolve(env.OPENADSTUDIO_WORKSHOP_DIR?.trim() || join(tmpdir(), 'openadstudio-workshop')),
    /** How many things are drawn or cut at the same time, and how many pieces of work are open. */
    atOnce,
    open: whole('OPENADSTUDIO_WORKSHOP_OPEN', Math.max(12, atOnce * 4)),
  };
}

/** What keeps the other users of this system from a path that they need (`r`, to read it; `x`, to run it or to go in): the first place that is closed to them, or null. */
function closedTo(path, needs) {
  const end = realpathSync(path);
  for (let at = end; ; at = dirname(at)) {
    const asks = at === end ? needs : 'x';
    if (!(statSync(at).mode & (asks === 'r' ? 4 : 1))) return { at, needs: asks };
    if (at === dirname(at)) return null;
  }
}

/** What an agent is told when nothing came of a call for a reason that is ours. */
const sorry = (said) => ({ content: [{ type: 'text', text: said }], isError: true });
const STOPPED = 'What was making this stopped in the middle. What you wrote is still there: call the same again.';
class Busy extends Error {}

/** The workshop, not listening yet: `{ server, works(), close() }`. `times` and `program` are for tests. */
export function createWorkshop(settings, { print = console.log, times = {}, program = WORKER } = {}) {
  const { env, url, secret, atOnce } = settings;
  const wait = { ...TIMES, ...times };
  const root = process.getuid?.() === 0;
  const place = join(settings.dir, 'work');
  mkdirSync(place, { recursive: true, mode: 0o711 });
  // Each program has to get to its own folder, and to see no other's.
  if (root) {
    for (const dir of [settings.dir, place]) chmodSync(dir, 0o711);
    const { OPENADSTUDIO_FFMPEG: ffmpeg, OPENADSTUDIO_FFPROBE: ffprobe, OPENADSTUDIO_CHROME: chrome, OPENADSTUDIO_WHISPER_MODEL: model } = env;
    for (const [path, needs] of [[settings.dir, 'x'], [program, 'r'], [ffmpeg, 'x'], [ffprobe, 'x'], [chrome, 'x'], [model, 'r']]) {
      const closed = path && isAbsolute(path) && existsSync(path) ? closedTo(path, needs) : null;
      if (closed) throw new Error(`Each piece of work is done by a user of its own, who cannot get to ${path}: ${closed.at} is closed to the others. Open it with: chmod o+${closed.needs} ${closed.at}`);
    }
  }
  const say = (text) => print(`${new Date().toISOString()} ${text}`);

  /** The programs there are, by the name of their folder, which says nothing of the ticket. */
  const works = new Map();
  /** The works that were handed over, and when. */
  const over = new Map();
  /** The programs that are being started, by the same name. */
  const starting = new Map();
  let closing = false;
  /** The name of a work: whose it is and which, and neither can be told from it (cloud/jobs.mjs newTicket). */
  const nameOf = (ticket) => [String(ticket).split('-')[0], `work ${ticket}`].map((part, at) => createHash('sha256').update(part.toLowerCase()).digest('hex').slice(0, at ? 32 : 12)).join('-');
  const whoseIs = (name) => name.split('-')[0];
  const folderOf = (name) => join(place, name);

  // ---------------------------------------------------------------- turns

  const queue = [];
  const busy = new Set();
  function next() {
    while (busy.size < atOnce) {
      const turn = queue.find(({ one }) => ![...busy].some((other) => whoseIs(other.one.name) === whoseIs(one.name)));
      if (!turn) return;
      queue.splice(queue.indexOf(turn), 1);
      busy.add(turn);
      turn.late = setTimeout(() => {
        say(`a piece of work took more than ${Math.round(wait.turn / 60_000)} minutes and was ended`);
        end(turn.one);
      }, wait.turn);
      turn.one.child.send({ go: turn.id });
    }
  }
  function free(gone) {
    for (const turn of [...busy, ...queue].filter(gone)) {
      clearTimeout(turn.late);
      busy.delete(turn);
      if (queue.includes(turn)) queue.splice(queue.indexOf(turn), 1);
    }
    next();
  }

  // ---------------------------------------------------------------- the programs

  /** Takes away the folder of a work that has no program, with all that was written in it. */
  function takeAway(name) {
    rmSync(folderOf(name), { recursive: true, force: true, maxRetries: 5 });
    over.delete(name);
  }

  /** Ends a program by force, with everything it started: ffmpeg and the browser are of its group. */
  function end(one) {
    try {
      process.kill(-one.child.pid, 'SIGKILL');
    } catch {
      one.child.kill('SIGKILL');
    }
  }

  /** The folder of a work: made for a user of its own when this can, and only that one looks in it. The oldest that person left makes room for it. */
  function folder(name) {
    const dir = folderOf(name);
    if (!existsSync(dir)) {
      const own = readdirSync(place).filter((other) => whoseIs(other) === whoseIs(name));
      const left = own.filter((other) => !works.has(other) && !starting.has(other)).map((other) => ({ other, at: statSync(folderOf(other)).mtimeMs }));
      const room = Math.max(0, EACH.folders - 1 - (own.length - left.length));
      for (const { other } of left.sort((one, two) => two.at - one.at).slice(room)) takeAway(other);
      const { bavail, bsize } = statfsSync(place);
      if (bavail * bsize < SPARE) throw new Busy('What draws the videos has no room left just now. Tell them, and try again later: nothing you wrote is lost.');
      mkdirSync(join(dir, 'tmp'), { recursive: true, mode: 0o700 });
      if (root) {
        const taken = new Set(readdirSync(place).map((other) => statSync(folderOf(other)).uid));
        let uid = USERS.from;
        while (taken.has(uid)) uid += 1;
        if (uid >= USERS.from + USERS.many) throw new Busy('What draws the videos is full just now. Try again in some minutes.');
        for (const at of [join(dir, 'tmp'), dir]) chownSync(at, uid, uid);
      }
    }
    return dir;
  }

  /** Whether nothing is being done in a program: it can be closed, and what was written in it stays in its folder. */
  const isStill = (one) => one.ready && !one.calls.size && !one.leaving && !one.aside && ![...busy, ...queue].some((turn) => turn.one === one);

  async function start(name) {
    // The one that is only being looked at goes first: one of their own when they have as many as one person may.
    for (;;) {
      const all = [...works.values()];
      const own = all.filter((one) => whoseIs(one.name) === whoseIs(name));
      const full = own.length >= EACH.open ? own : all.length >= settings.open ? all : null;
      if (!full) break;
      const still = full.filter(isStill).sort((a, b) => a.last - b.last)[0];
      if (!still) throw new Busy(full === own ? 'Other work of theirs is being done here just now. Let it end, or stop it, and try again: nothing you wrote is lost.' : 'Many videos are being made just now. Try again in a minute: nothing you wrote is lost.');
      await leave(still);
    }
    const dir = folder(name);
    const { uid, gid } = statSync(dir);
    const child = spawn(process.execPath, ['--max-old-space-size=512', '--no-warnings', ...NO_DEBUGGER, program], {
      cwd: dir,
      // On its own, with all it starts, so that all of it can be ended at once.
      detached: true,
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      env: {
        ...Object.fromEntries(TOLD.filter((key) => env[key]).map((key) => [key, env[key]])),
        HOME: dir,
        TMPDIR: join(dir, 'tmp'),
        LANG: 'C.UTF-8',
        TZ: 'UTC',
        OPENADSTUDIO_URL: url,
        OPENADSTUDIO_HOME: join(dir, 'home'),
        // The pages of an ad library are read from somebody's own computer, or not at all.
        OPENADSTUDIO_POSTERS: 'off',
      },
      ...(root ? { uid, gid } : {}),
    });
    const one = { name, dir, child, ready: false, leaving: false, aside: false, last: Date.now(), calls: new Map(), said: '' };
    works.set(name, one);
    // Whoever keeps the page answering is on this machine too: it goes before the drawing.
    try {
      setPriority(child.pid, 10);
    } catch {
      // Not every system lets it.
    }
    child.stderr.setEncoding('utf8').on('data', (text) => (one.said = (one.said + text).slice(-4000)));
    one.gone = new Promise((done) => {
      const went = (how) => {
        if (one.over) return;
        one.over = true;
        works.delete(name);
        end(one);
        free((turn) => turn.one === one);
        // Its code is ours and what it was reading is not: only where it stopped is written down.
        if (!one.leaving) say(`the program of a piece of work stopped by itself (${how})\n${one.said.split('\n').filter((line) => /^\s+at /.test(line)).slice(0, 8).join('\n')}`);
        for (const answer of one.calls.values()) answer(sorry(STOPPED));
        done();
      };
      child.once('error', (error) => went(error.code ?? error.name));
      child.once('exit', (code, signal) => went(signal ?? `code ${code}`));
    });
    child.on('message', (message) => {
      if (message.turn) queue.push({ id: message.turn, one, late: null }), next();
      else if (message.free) free((turn) => turn.one === one && turn.id === message.free);
      else if (typeof message.aside === 'boolean') one.aside = message.aside;
      else if (message.trouble) say(message.trouble);
      else if (message.id) {
        if (message.over) over.set(name, over.get(name) ?? Date.now());
        else over.delete(name);
        one.calls.get(message.id)?.(message.result);
      }
    });
    await new Promise((done, stop) => {
      const late = setTimeout(() => (end(one), stop(new Error('it took too long to start'))), wait.start);
      child.once('message', () => (clearTimeout(late), done()));
      one.gone.then(() => (clearTimeout(late), stop(new Error('it did not start'))));
    });
    one.ready = true;
    return one;
  }

  /** Tells a program to leave, and waits until it has. */
  async function leave(one) {
    if (!one.leaving) {
      one.leaving = true;
      if (one.child.connected) one.child.send({ leave: true });
      const late = setTimeout(() => end(one), wait.leave);
      void one.gone.then(() => clearTimeout(late));
    }
    await one.gone;
  }

  /** The program of a work, started when there is none: once, however many ask at the same time. */
  async function programOf(name) {
    const one = works.get(name);
    if (one?.leaving) await one.gone;
    else if (one?.ready) return one;
    if (!starting.has(name)) starting.set(name, start(name).finally(() => starting.delete(name)));
    return starting.get(name);
  }

  let count = 0;
  /** One call of an agent: the answer, as MCP says it, and whether the work is `over`. */
  async function use({ ticket, name, args = {} }, signal) {
    if (closing) return sorry('What draws the videos is starting again. Try again in a minute: nothing you wrote is lost.');
    const work = nameOf(ticket);
    let one;
    try {
      one = await programOf(work);
    } catch (error) {
      if (error instanceof Busy) return sorry(error.message);
      say(`a piece of work could not begin: ${error.message}`);
      return sorry('What draws the videos could not start. Try again in a minute: nothing you wrote is lost.');
    }
    one.last = Date.now();
    utimesSync(one.dir, new Date(), new Date());
    const id = (count += 1);
    const stop = () => one.child.connected && one.child.send({ stop: id });
    signal.addEventListener('abort', stop, { once: true });
    const late = setTimeout(() => {
      say(`the program of a piece of work did not answer in ${Math.round(wait.answer / 1000)} s and was ended`);
      end(one);
    }, wait.answer);
    try {
      const said = await new Promise((done) => {
        one.calls.set(id, done);
        one.child.send({ use: { id, name, args: { ...args, ticket } } }, (error) => error && done(sorry(STOPPED)));
      });
      // Whoever has it done with nobody there waits for this.
      return { ...said, over: over.has(work) };
    } finally {
      clearTimeout(late);
      signal.removeEventListener('abort', stop);
      one.calls.delete(id);
      one.last = Date.now();
    }
  }

  /** Closes what nobody uses, and takes away the folders of what is over or was left. */
  async function look() {
    const now = Date.now();
    for (const one of [...works.values()]) if (isStill(one) && now - one.last > (over.has(one.name) ? wait.done : wait.idle)) await leave(one);
    for (const name of readdirSync(place)) {
      if (works.has(name) || starting.has(name)) continue;
      const since = now - statSync(folderOf(name)).mtimeMs;
      if (since > (over.has(name) ? wait.done : wait.kept)) takeAway(name);
    }
  }
  let looking = null;
  const clock = setInterval(() => (looking ??= look().catch((error) => say(`the workshop could not tidy up: ${error.code ?? error.name}`)).finally(() => (looking = null))), wait.look);
  clock.unref();

  // ---------------------------------------------------------------- the door

  const known = (header) => {
    const [said, right] = [/^Bearer +(\S+)$/i.exec(header ?? '')?.[1] ?? '', secret].map((value) => createHash('sha256').update(value).digest());
    return timingSafeEqual(said, right);
  };
  const answer = (res, status, body) => {
    if (res.destroyed || res.headersSent) return;
    const text = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store' });
    res.end(text);
  };
  async function bodyOf(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MOST * 1.5) throw new RangeError('too large');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }

  const server = createServer({ requestTimeout: 60_000, headersTimeout: 10_000 }, async (req, res) => {
    if (req.method === 'GET' && req.url === '/healthz') {
      res.writeHead(closing ? 503 : 200, { 'Content-Type': 'text/plain' });
      return res.end(closing ? 'closing' : 'ok');
    }
    if (!known(req.headers.authorization)) return answer(res, 401, { error: 'Not from there.' });
    if (req.method !== 'POST' || req.url !== '/use') return answer(res, 404, { error: 'Not here.' });
    let said;
    try {
      said = await bodyOf(req);
    } catch (error) {
      return answer(res, error instanceof RangeError ? 413 : 400, { error: 'That cannot be read.' });
    }
    if (typeof said?.ticket !== 'string' || typeof said.name !== 'string') return answer(res, 400, { error: 'That says no ticket.' });
    // Nobody is left to hear it: what is being made goes on, and only the waiting ends.
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    return answer(res, 200, await use(said, gone.signal).catch((error) => (say(`a call broke: ${error?.name}`), sorry(STOPPED))));
  });

  return {
    server,
    look,
    /** What is open, for whoever runs it and for the tests. */
    works: () => [...works.values()].map(({ name, dir, child, calls }) => ({ name, dir, pid: child.pid, calls: calls.size, over: over.has(name) })),
    turns: () => ({ busy: busy.size, waiting: queue.length }),
    async close() {
      closing = true;
      clearInterval(clock);
      const closed = new Promise((done) => server.close(done));
      await Promise.all([...works.values()].map(leave));
      server.closeAllConnections();
      await closed;
    },
  };
}

/** `openadstudio workshop`: starts, and goes on until it is told to stop. */
export async function serve(env = process.env) {
  // Heard, and nothing done, as in the server (gateway.mjs serve): this one knows the secret and every ticket at work.
  process.on('SIGUSR1', () => {});
  const settings = readSettings(env);
  const found = await findTools();
  if (!found || found.lacks.length) throw new Error(`The workshop draws and cuts with ffmpeg, and ${found ? `the one at ${found.ffmpeg} has no ${found.lacks.join(', no ')}` : 'there is none here'}.`);
  const here = await examine();
  // What was found here is what the programs use: they are started in another home.
  Object.assign(settings.env, { OPENADSTUDIO_FFMPEG: found.ffmpeg, OPENADSTUDIO_FFPROBE: found.ffprobe, ...(here.chrome ? { OPENADSTUDIO_CHROME: here.chrome } : {}) });
  const workshop = createWorkshop(settings);
  await new Promise((done, stop) => workshop.server.once('error', stop).listen(settings.port, settings.host, done)).catch((error) => {
    throw new Error(error.code === 'EADDRINUSE' ? `Port ${settings.port} is taken by another program. OPENADSTUDIO_PORT says which one to use.` : `The workshop cannot listen on ${settings.host}:${settings.port}: ${error.message}`);
  });
  console.log(`The workshop of OpenAdStudio ${VERSION} listens on ${settings.host}:${workshop.server.address().port}, for ${settings.url}`);
  console.log(`ffmpeg ${found.version ?? ''}. ${here.hears && here.model ? 'It hears the words of the films' : 'It does not hear the words of the films, so their captions follow the script'}. ${here.chrome ? 'It draws the cards with a browser' : 'With no browser, the cards are plain'}. ${settings.atOnce} at once.${process.getuid?.() === 0 ? '' : ' It was not started by root, so all the pieces of work are of one user of this machine.'}`);
  let stopping = false;
  const stop = async () => {
    if (stopping) process.exit(1);
    stopping = true;
    await workshop.close();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  if (process.connected) process.once('disconnect', stop);
  return workshop;
}
