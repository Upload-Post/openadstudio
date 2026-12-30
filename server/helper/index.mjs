import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { VERSION, openWorkspace } from '../config.mjs';
import { filmedScenes, readPlan } from '../studio.mjs';
import { whereWrong } from '../plain.mjs';
import { UserError } from '../workspace.mjs';
import { briefText } from './brief.mjs';
import { bringBusiness } from './bring.mjs';
import { Over, STOPPED, addressOf, createClient, readTicket } from './client.mjs';
import { aboutHere, doctorText, examine } from './doctor.mjs';
import { PICTURES, editText, fromHere, inOnePlace, pictureOf, picturesIn, readText, writeText } from './far.mjs';
import { bringFiles, howTheyWere, markOfTicket, mirrorOf, tidy, withLock, workIn, writtenHere, writtenSince } from './mirror.mjs';
import { STEPS, checkPlan, draftScenes, pictureAt, plainText, sendWork, takeLogo } from './steps.mjs';

/**
 * What draws the scenes and hands them over, for whoever does the work (docs/web.md, "The work in a folder"). It is started
 * in two ways: as the commands of the program that comes with a piece of work, on the computer of the person (line.mjs), and
 * where there is a workshop, as the tools of an agent that has nothing here (workshop/worker.mjs). It holds no sign-in and
 * no key: the ticket of one piece of work opens that work and nothing else, and nothing here can pay, publish or sign in
 * (guard.mjs).
 *
 * A tool never lasts longer than `WAIT_MS`: Codex stops one after 60 seconds. What takes longer goes on by itself as a job,
 * and the agent calls `wait` for it. A command lasts as long as what it does.
 */

const WAIT_MS = 40_000;
/** How often OpenAdStudio hears that a piece of work goes on: while something is drawn or cut here (it answers whether they pressed Stop), and while an agent of the workshop writes. */
const BEAT = { working: 15_000, writing: 4 * 60_000, quiet: 30 * 60_000 };
/** The time between two lines on their page, and the longest that the last one is waited for. */
const SAY_MS = 3000;
/** The longest answer: Codex cuts one of more than ten thousand tokens in the middle. */
const LONGEST = 19_000;
/** The most of a brief an agent is told to read at once, in characters: what its own tool shows of a file is cut at 20,000. */
const PIECE = 17_000;

/** How many lines of `lines` to read at a time, in tens, so that no piece is longer than an agent is shown of it. */
export function linesAtOnce(lines, most = PIECE) {
  const longest = (count) => {
    let max = 0;
    for (let at = 0; at < lines.length; at += count) max = Math.max(max, lines.slice(at, at + count).join('\n').length);
    return max;
  };
  if (longest(lines.length) <= most) return lines.length;
  let count = Math.floor(lines.length / 10) * 10;
  while (count > 10 && longest(count) > most) count -= 10;
  return Math.max(10, count);
}

/** What each thing takes, `[its arguments, the ones it cannot do without]`, for whoever got one wrong. */
const text = (description) => ({ type: 'string', description });
const TICKET = text('The ticket that work of openadstudio-web answered.');
const LINE = { type: 'integer', description: 'The line to start from.' };
const DRAFTED = { type: 'array', items: { type: 'string' }, description: 'The ids of the scenes to draft, such as the ones you changed; all of them when left out.' };
const REPLY = text('What the brief asks you to reply when you end.');
/** The commands of the program in the folder. */
const LINES = {
  begin: [{ ticket: TICKET, business: text('Only to bring a business from the OpenAdStudio of this computer when it has several: the id of the one they want.'), without_films: { type: 'boolean', description: 'Only to bring a business, and only once they said so: without the films that fal has and that could not be brought here first. They would be paid for again.' } }, ['ticket']],
  check: [{ ticket: TICKET }, ['ticket']],
  draft: [{ ticket: TICKET, scenes: DRAFTED }, ['ticket']],
  upload: [{ ticket: TICKET }, ['ticket']],
  logo: [{ ticket: TICKET, path: text('Where the picture is: the whole path.') }, ['ticket', 'path']],
  doctor: [{}, []],
};
/**
 * The actions of the tool `workshop` (mcp.mjs), for an agent that has no disk where this runs (docs/web.md, "The workshop"):
 * the files are here and not where it is, so it asks for them, always with the ticket.
 */
const FAR = {
  begin: [{ ticket: TICKET }, ['ticket']],
  read: [{ ticket: TICKET, path: text('Which file.'), from: LINE }, ['ticket', 'path']],
  write: [{ ticket: TICKET, path: text('Which file.'), text: text('What it has to say, whole.'), add: { type: 'boolean', description: 'true: after what it has already.' } }, ['ticket', 'path', 'text']],
  edit: [{ ticket: TICKET, path: text('Which file.'), old: text('The part to change, word for word.'), new: text('What goes in its place.') }, ['ticket', 'path', 'old', 'new']],
  check: [{ ticket: TICKET }, ['ticket']],
  draft: [{ ticket: TICKET, scenes: DRAFTED }, ['ticket']],
  send: [{ ticket: TICKET, reply: REPLY }, ['ticket', 'reply']],
  wait: [{ ticket: TICKET }, ['ticket']],
};

/** What is wrong with the arguments of a call, or null. */
function wrong([properties, required], args) {
  const names = Object.keys(properties);
  const strange = Object.keys(args).find((name) => !names.includes(name));
  if (strange) return `There is no “${strange}” here. It takes: ${names.join(', ') || 'nothing'}.`;
  const missing = required.find((name) => args[name] === undefined || args[name] === null || (args[name] === '' && name !== 'new'));
  if (missing) return `“${missing}” is missing: ${properties[missing].description}`;
  for (const [name, value] of Object.entries(args)) {
    if (value === null || value === undefined) continue;
    if (properties[name].type === 'integer') {
      if (!Number.isInteger(value)) return `“${name}” has to be a whole number.`;
      continue;
    }
    if (properties[name].type === 'array' ? !(Array.isArray(value) && value.length <= 50 && value.every((one) => typeof one === 'string')) : typeof value !== properties[name].type) return `“${name}” has to be ${properties[name].type === 'array' ? 'a list of texts' : 'a text'}.`;
  }
  return null;
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms).unref());
/** Waits for `what`, or until it is stopped. */
const orStopped = (what, signal) => {
  signal.throwIfAborted();
  let end;
  return Promise.race([what, new Promise((_, stop) => signal.addEventListener('abort', (end = () => stop(signal.reason)), { once: true }))]).finally(() => signal.removeEventListener('abort', end));
};
const clock = (ms) => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);
/** Whether `have` is an older version than `least`. */
const older = (have, least) => {
  const [one, other] = [have, least].map((version) => String(version ?? '').split('.').map((part) => Number.parseInt(part, 10) || 0));
  const at = [0, 1, 2].find((index) => (one[index] ?? 0) !== (other[index] ?? 0));
  return at !== undefined && (one[at] ?? 0) < (other[at] ?? 0);
};

const DONE = 'That work is done already. Call status of openadstudio-web: it says what comes next.';

/**
 * It for one agent: what it can do, the work that is open and the jobs that go on. `dir`: the folder the work is done in
 * (mirror.mjs). `told`: hears each line of how it goes. `far`, `{ turn, aside }`: for the workshop, where what draws and the
 * agent have no disk in common; `turn(does, job)` does `does` when it is this work's turn, as there are others. Without it,
 * it is a command, which does one thing and ends. `waitMs`, `beat`: for tests.
 */
export function toolbox({ client: who = { name: '' }, dir, told = () => {}, far = null, waitMs = WAIT_MS, beat = BEAT, trouble = (error) => console.error(error) }) {
  const does = far ? FAR : LINES;
  /** One of these calls, as the agent is told it. */
  const callOf = (name, args) => (!far ? `run ${name}` : `call ${['write', 'edit', 'send'].includes(name) ? 'workshop_write' : 'workshop'} with ${JSON.stringify({ action: name, ...args })}`);
  /** The work that is open, by its ticket. */
  const open = new Map();
  const jobs = new Map();

  /** Whether the agent takes pictures and sound in, as today's engines say of themselves (engines/index.mjs). */
  const senses = () => (!far && /codex/i.test(who.name) ? { hears: true, watches: true } : { hears: false, watches: false });
  const seen = (work) => Object.assign(work, { seen: Date.now() });

  // ---------------------------------------------------------------- the work

  const aboutUs = (here) => (far ? `${VERSION}; workshop; whisper ${here.hears && here.model ? 'yes' : 'no'}` : aboutHere(here));
  const clientFor = async (ticket) => createClient({ base: addressOf(), ticket, about: aboutUs(await examine()) });

  /** A piece of work as the steps are given it, inside the job that does it. */
  const forSteps = (work, { signal, emit }) => ({
    ...work,
    signal,
    emit,
    far: Boolean(far),
    /** Does what mostly waits for somebody else. Whoever draws for others lets them go on meanwhile. */
    aside: (does) => (far ? far.aside(does, { signal, emit }) : does()),
    save(change) {
      Object.assign(work.state, change);
      work.mirror.save(work.state);
    },
  });

  /**
   * Does something in the folder of a business with nobody else in it, and the rest of the code looking there. That code
   * finds its folder in one variable of the whole program, so what is done here goes one at a time, also when two
   * pieces of work are in two folders.
   */
  let last = Promise.resolve();
  const inside = (mirror, { signal, emit }, does) => {
    const before = last;
    const turn = (async () => {
      let free = false;
      void before.then(() => (free = true));
      await Promise.resolve();
      if (!free) emit('Waiting for what was asked before this to end.');
      await orStopped(before, signal);
      return withLock(mirror.dir, async () => {
        process.env.OPENADSTUDIO_HOME = mirror.dir;
        openWorkspace(mirror.business);
        return far ? far.turn(does, { signal, emit }) : does();
      }, { signal, emit });
    })();
    last = Promise.allSettled([before, turn]);
    return turn;
  };

  /** The work of a ticket: the one that is open, or one that a command that is over began in this folder. */
  async function workOf(ticket) {
    const known = open.get(ticket);
    if (known?.over) throw new Over(known.over);
    if (!known && far && !rootOf(ticket)) throw new UserError(`That work is not here. To begin it, or to go on from where it was, ${callOf('begin', { ticket })}.`);
    if (known) return seen(known);
    const client = await clientFor(ticket);
    // The command that began it is over since.
    const found = workIn(dir, ticket);
    if (!found) throw new UserError('That work was not begun in this folder. Run begin first: nothing you wrote here is lost.');
    if (found.state.done) throw new Over(DONE);
    const mirror = mirrorOf(dir, found.business);
    const { task, title, options, prompt, run } = found.state;
    const work = { ticket, client, mirror, root: mirror.root, ws: found.business, run, task, title, options, prompt, films: [], sent: new Map(), state: found.state, ...senses(), seen: Date.now() };
    open.set(ticket, work);
    return work;
  }

  /** The folder of the work of a ticket, also of one that is done; null when it was not begun here. */
  function rootOf(ticket) {
    if (open.get(ticket)?.root) return open.get(ticket).root;
    const found = workIn(dir, ticket);
    return found ? mirrorOf(dir, found.business).root : null;
  }

  /** Brings the work and lays it out: the first half of `begin`. */
  async function beginWork(ticket, { business, withoutFilms }, job) {
    const client = await clientFor(ticket);
    const { job: item, files, prompt = {}, films = [] } = await client.job({ signal: job.signal });
    const step = STEPS[item?.task];
    if (far && (step?.brings || (item?.helper && older(VERSION, item.helper)))) throw new UserError(step?.brings ? 'What is on their computer is only brought from there: they ask for it in an agent on that computer.' : 'What draws the videos is being brought up to date. Try again in some minutes: nothing is lost.');
    if (!step || !Array.isArray(files) || (item?.helper && older(VERSION, item.helper))) throw new UserError('What draws here is older than OpenAdStudio. Call work of openadstudio-web again and do what it says: the new one comes with it, and nothing you wrote is lost.');
    if (item.task === 'finish-creatives' && item.options?.hooks?.length && !far) throw new UserError('A film is cut in a folder of its own, with your own tools and nothing of this. Call work {"what":"finish"} of openadstudio-web, and do what it says.');

    if (step.brings) {
      open.set(ticket, { ticket, client, task: item.task, seen: Date.now() });
      const said = await bringBusiness({ client, emit: job.emit, signal: job.signal }, { business, withoutFilms });
      open.delete(ticket);
      return said;
    }

    const mirror = mirrorOf(dir, item.business);
    const work = { ticket, client, mirror, root: mirror.root, ws: item.business, run: item.run, task: item.task, title: item.title ?? item.task, options: item.options ?? {}, prompt, films, sent: new Map(), state: null, ...senses(), seen: Date.now() };
    const { signal } = job;
    return inside(mirror, job, async () => {
      const before = mirror.state();
      tidy(mirror.dir, mirror.root);
      job.emit('Bringing the files of this work.');
      const { had, unsent, same } = await bringFiles(mirror, { files, inputs: prompt.inputs, run: item.run }, { signal, emit: job.emit, bring: (one, file) => client.bring(one, file, { signal, fresh: () => freshFile(client, one, signal) }) });
      const mine = { run: item.run, ticket: markOfTicket(ticket), task: item.task, title: work.title, options: work.options, prompt, had };
      work.state = same
        ? { ...before, ...mine }
        : { ...mine, began_at: new Date().toISOString(), start: await howTheyWere(mirror, step.writes), rounds: 0, logo: before?.logo === true, scenes: item.task === 'revise-creatives' ? (readPlan(mirror.business)?.plan?.hooks ?? []).map((hook) => hook.id) : [] };
      delete work.state.done;
      mirror.save(work.state);
      open.set(ticket, work);
      const at = forSteps(work, { signal, emit: job.emit });
      const alone = step.alone?.(at);
      if (alone) {
        const said = await alone(at);
        open.delete(ticket);
        return said;
      }
      const written = same ? writtenSince(mirror, step.writes, work.state.start) : [];
      for (const { path, file } of written) {
        try {
          plainText(file, path);
        } catch {
          // Whoever goes on with it is told when it is checked or sent.
        }
      }
      const laid = (await step.before?.(at)) ?? {};
      const file = join(work.root, 'brief.md');
      const brief = briefText({ ...at, ...laid, far: Boolean(far), line: far ? null : { dir } });
      writeFileSync(file, brief, { mode: 0o600 });
      return beginning(work, { file, brief, unsent, written: written.map(({ path }) => path) });
    });
  }

  async function freshFile(client, file, signal) {
    const again = (await client.job({ signal })).files?.find((one) => one.path === file.path);
    if (!again?.url) throw new UserError(`OpenAdStudio does not have ${file.path} any more. Call begin again.`);
    return again.url;
  }

  /** What `begin` answers for work the agent has to do. */
  function beginning(work, { file, brief, unsent, written }) {
    const rows = brief.split('\n');
    const lines = rows.length;
    // Said in lines, which is how they read.
    const parts = linesAtOnce(rows);
    const writes = STEPS[work.task].writes;
    const ticket = JSON.stringify(work.ticket);
    const film = STEPS[work.task].draws ? filmedScenes(readPlan(work.ws)?.plan ?? { hooks: [] }, work.ws) : [];
    if (far) {
      return [
        `“${work.title}” is ready for you.`,
        `First read the whole brief, before you write anything: ${callOf('read', { ticket: work.ticket, path: 'brief.md' })}. It has ${lines} lines and comes in parts: each says how to go on. It says what to do, what to read and what is good enough.`,
        `You write ${writes.join(', ')}, with write and edit. Every path is as the brief says it.`,
        written.length ? `It was begun before, and what was written then is still there: ${written.slice(0, 5).join(', ')}${written.length > 5 ? ` and ${written.length - 5} more` : ''}. Look at it and go on from it.` : '',
        STEPS[work.task].draws
          ? `Each time you change the plan, call check: its pictures come with the answer, and you look at them. When they are right, call draft. When it is finished, ${callOf('send', { ticket: work.ticket, reply: '…' })}.${film.length ? ` Filmed already: ${film.join(', ')}. Their films are here, and a draft shows them with their captions as they will be.` : ''}`
          : `When it is written, ${callOf('send', { ticket: work.ticket, reply: '…' })}.`,
      ].filter(Boolean).join('\n\n');
    }
    return [
      `“${work.title}” is ready for you.`,
      `First read the whole brief, before you write anything: ${file}\nIt has ${lines} lines${parts < lines ? `: read them all, about ${parts} at a time` : ''}. It says what to do, what to read and what is good enough.`,
      `Write in ${work.root}: ${writes.join(', ')}.`,
      written.length ? `It was begun before, and what was written then is still there: ${written.slice(0, 5).join(', ')}${written.length > 5 ? ` and ${written.length - 5} more` : ''}. Look at it and go on from it.` : '',
      unsent.length ? `What was written before and never sent was moved out of the way, not deleted: ${unsent.slice(0, 5).join(', ')}${unsent.length > 5 ? ` and ${unsent.length - 5} more` : ''}. If it is for what they ask now, copy it back to its place here and go on from it. If not, leave it.` : '',
      `Each time you save the plan: \`node openadstudio.mjs check\`, in ${dir}, and look at its pictures. When they are right: \`node openadstudio.mjs draft\`. When it is finished: \`node openadstudio.mjs upload\`, and then the tool send of openadstudio-web with {"ticket":${ticket},"reply":"…"}.${film.length ? ` Filmed already: ${film.join(', ')}.` : ''}`,
    ].filter(Boolean).join('\n\n');
  }

  // ---------------------------------------------------------------- the tools

  const DO = {
    begin: ({ ticket, business, without_films: withoutFilms }) => start({ key: `begin ${ticket}`, ticket, then: 'Reading what to do.', does: (job) => beginWork(ticket, { business, withoutFilms: withoutFilms === true }, job) }),

    check: async ({ ticket }) => {
      const work = await workOf(ticket);
      return start({ ticket, then: 'Looking at the sketches.', does: (job) => inside(work.mirror, job, () => checkPlan(forSteps(work, job))) });
    },

    draft: async ({ ticket, scenes }) => {
      const work = await workOf(ticket);
      return start({ key: `draft ${ticket} ${JSON.stringify(scenes ?? null)}`, ticket, then: 'Looking at the free drafts.', does: (job) => inside(work.mirror, job, () => draftScenes(forSteps(work, job), { scenes: scenes ?? null })) });
    },

    send: async ({ ticket, reply }) => {
      const work = await workOf(ticket);
      return start({
        key: `send ${ticket}`,
        ticket,
        does: async (job) => {
          const said = await inside(work.mirror, job, () => sendWork(forSteps(work, job), { reply })).catch((error) => {
            if (!(error instanceof Over && error.unheard)) throw error;
            // It was sent, the answer was lost, and the work is over since: it is what ended it.
            return 'It was sent, and OpenAdStudio ended the work, but its answer was lost on the way. Call status of openadstudio-web to see it there.';
          });
          work.over = DONE;
          return said;
        },
      });
    },

    // All of it, and the work is ended by the tool send of openadstudio-web, with what is said to them.
    upload: async ({ ticket }) => {
      const work = await workOf(ticket);
      return start({ ticket, does: (job) => inside(work.mirror, job, () => sendWork(forSteps(work, job), { done: false })) });
    },

    read: async ({ ticket, path, from }) => {
      const root = rootOf(ticket);
      if (!root) throw new UserError(`That work is not here. To begin it, or to go on from where it was, ${callOf('begin', { ticket })}.`);
      if (open.has(ticket)) seen(open.get(ticket));
      if (!/\.(?:jpe?g|png|webp)$/i.test(path)) return { said: readText(root, fromHere(path, root), from, { how: (next) => `with ${JSON.stringify({ action: 'read', ticket, path, from: next })}` }) };
      const picture = await pictureOf(root, fromHere(path, root));
      if (!picture) throw new UserError(`There is no picture ${path} in this work.`);
      return { said: `${path}:`, pictures: [picture] };
    },

    write: async ({ ticket, path, text: said, add }) => {
      const work = await workOf(ticket);
      const { path: name, lines } = await writeText({ root: work.root, names: STEPS[work.task].writes }, fromHere(path, work.root), said, { add });
      return { said: `Written: ${name}, ${lines} lines in all.${wrongIn(work, name)}` };
    },

    edit: async ({ ticket, path, old, new: now }) => {
      const work = await workOf(ticket);
      const { path: name, line: at } = await editText({ root: work.root, names: STEPS[work.task].writes }, fromHere(path, work.root), old, now);
      return { said: `Changed: ${name}, from line ${at}.${wrongIn(work, name)}` };
    },

    wait: async ({ ticket }) => [...jobs.values()].filter((job) => job.ticket === ticket).at(-1) ?? { said: 'Nothing is being done for that ticket now. Call again what you had called: what you wrote is still there.', isError: true },

    logo: async ({ ticket, path }) => {
      pictureAt(path);
      const work = await workOf(ticket);
      return start({ ticket, does: (job) => inside(work.mirror, job, async () => `It is their logo now (${await takeLogo(forSteps(work, job), path)}). It goes with this work when it is handed over.`) });
    },

    doctor: () => start({ does: async () => doctorText(await examine({ refresh: true })) }),
  };

  /** What keeps a file that was just written from being read, for whoever goes on writing it: it is said when it is sent, and here first. */
  function wrongIn({ root }, name) {
    if (!name.endsWith('.json')) return '';
    const said = readFileSync(join(root, ...name.split('/')), 'utf8');
    try {
      JSON.parse(said);
      return '';
    } catch (error) {
      return ` It is not valid JSON as it is now (${whereWrong(said, error)}).`;
    }
  }

  // ---------------------------------------------------------------- jobs

  /** Whether something of a piece of work is being done here now. */
  const working = (ticket) => [...jobs.values()].some((job) => job.ticket === ticket && !job.over);

  /**
   * Starts something that may take long. The same thing asked again while it goes on is that one (`key`). `then`: what the
   * agent does once it has the answer, for their page, which would go on saying what is over.
   */
  function start({ key = null, ticket = null, then = null, does }) {
    const going = key && [...jobs.values()].find((job) => job.key === key && !job.over);
    if (going) return going;
    const stop = new AbortController();
    const job = { id: randomBytes(4).toString('hex'), key, ticket, stop, signal: stop.signal, at: Date.now(), line: 'Starting.', over: false, answer: null };
    const tell = teller(job);
    job.emit = (said) => {
      job.line = said;
      tell(said);
      told(said);
    };
    jobs.set(job.id, job);
    // The last ones are kept: their answer may not have been heard.
    for (const old of [...jobs.values()].filter((one) => one.over).slice(0, -20)) jobs.delete(old.id);
    job.ended = (async () => {
      try {
        const said = await does(job);
        if (then) {
          await tell.last(then);
          stop.signal.throwIfAborted();
        }
        job.answer = { said };
      } catch (error) {
        const why = stop.signal.aborted ? stop.signal.reason : error;
        if (why instanceof Over && open.has(ticket)) open.get(ticket).over ??= why.message;
        if (!(why instanceof UserError)) trouble(why);
        job.answer = { said: why instanceof UserError ? why.message : `This did not work: ${String(why?.message ?? why).split('\n')[0].slice(0, 400)}. Call the same tool again: nothing you wrote is lost.`, isError: true };
      }
      job.over = true;
      if (ticket && open.has(ticket)) seen(open.get(ticket));
    })();
    return job;
  }

  /**
   * Says on their page what is being done here, the last line only, and hears whether they pressed Stop. Never a reason
   * for the work to fail: OpenAdStudio may not answer for a while.
   */
  function teller(job) {
    let next;
    let going = false;
    let ended = false;
    let last = Date.now();
    const stopped = (reason) => job.stop.abort(reason);
    const go = async () => {
      if (going) return;
      going = true;
      while (next !== undefined && !ended && !job.over) {
        const line = next;
        next = undefined;
        last = Date.now();
        const work = open.get(job.ticket);
        if (work) await say(work, line, stopped);
        // OpenAdStudio takes sixty changes a minute from one person, and they are pressing buttons too.
        await sleep(SAY_MS);
      }
      going = false;
    };
    const timer = setInterval(() => {
      if (job.over) return clearInterval(timer);
      if (Date.now() - last >= beat.working) {
        next ??= null;
        void go();
      }
    }, Math.min(1000, beat.working));
    timer.unref();
    const tell = (line) => {
      next = line;
      void go();
    };
    /**
     * What the agent does with it now that it is over, said before the agent has it. What takes less than the time between
     * two lines says one, as it begins: a Stop pressed after that is heard here, or they would go on with work that is over.
     */
    tell.last = async (line) => {
      ended = true;
      const work = open.get(job.ticket);
      // With something else of that work going on here, it is for that to say.
      if (!work || work.over || [...jobs.values()].some((one) => one !== job && one.ticket === job.ticket && !one.over)) return;
      await Promise.race([say(work, line, stopped), sleep(SAY_MS)]);
    };
    return tell;
  }

  async function say(work, line, ended = () => {}) {
    try {
      if (!(await work.client.say(line))) return;
      work.over = STOPPED;
    } catch (error) {
      if (!(error instanceof Over)) return;
      work.over ??= error.message;
    }
    ended(new Over(work.over));
  }

  /** When something of a work was last written, by the agent. Whatever is taken away while this looks is not a reason to end the program. */
  const touched = (work) => {
    try {
      return Math.max(0, ...writtenHere(work.root, STEPS[work.task].writes).map((path) => statSync(join(work.root, ...path.split('/')), { throwIfNoEntry: false })?.mtimeMs ?? 0));
    } catch {
      return 0;
    }
  };
  // While the agent thinks and writes nothing is drawn here, and OpenAdStudio ends a piece of work nobody has heard of in an
  // hour and a half. A command is over by then: whoever runs it says how it goes with the tool say.
  const breathing = far && setInterval(() => {
    for (const work of open.values()) {
      if (work.over || working(work.ticket)) continue;
      if (Date.now() - Math.max(work.seen, touched(work)) < beat.quiet) void say(work, null);
    }
  }, beat.writing);
  breathing?.unref();

  /** The answer of a tool: what came of its job, or that it goes on and how to wait for it. A call that is cancelled only stops waiting. */
  async function answerOf(job, signal) {
    if (job.said !== undefined) return job;
    if (!far) {
      await job.ended;
      return job.answer;
    }
    let away;
    const gone = new Promise((done) => signal?.addEventListener('abort', (away = done), { once: true }));
    await Promise.race([job.ended, sleep(waitMs), gone]);
    signal?.removeEventListener('abort', away);
    if (job.over) return job.answer;
    const wait = callOf('wait', { ticket: job.ticket });
    return { said: `Still at work (${clock(Date.now() - job.at)}): ${job.line}\nIt goes on by itself. ${wait[0].toUpperCase()}${wait.slice(1)}, again and again, until it ends.` };
  }

  /** What an agent that is not here is told: the paths as it can ask for them, and the pictures that are named, to look at. */
  async function shown(ticket, { said, isError, pictures = null }, name) {
    const root = ticket ? rootOf(ticket) : null;
    // What a file says is given as it is.
    const words = name === 'read' && !isError ? String(said) : inOnePlace(root ? fromHere(said, root) : String(said));
    const named = root && !pictures && !isError && ['begin', 'check', 'draft', 'wait'].includes(name) ? picturesIn(words, root) : [];
    const some = pictures ?? [];
    const came = [];
    for (const path of named.slice(0, PICTURES.most)) {
      const picture = await pictureOf(root, path, { most: Math.floor(PICTURES.bytes / Math.min(named.length, PICTURES.most)) }).catch(() => null);
      if (picture) some.push(picture), came.push(path);
    }
    const left = named.filter((path) => !came.includes(path));
    const tail = came.length ? `\n\nWith this come, in this order: ${came.join(', ')}. ${left.length ? `Read the others by their path: ${left.slice(0, 12).join(', ')}.` : 'If you cannot see one, read it by its path.'}` : '';
    const { content, ...rest } = answered(words, isError);
    return { content: [...content.map((item) => ({ ...item, text: item.text + tail })), ...some], ...rest };
  }

  return {
    /** Whether the work of a ticket is handed over, or was stopped: there is nothing left to do in it. */
    isOver(ticket) {
      const work = open.get(ticket);
      return work ? Boolean(work.over) : Boolean(workIn(dir, ticket)?.state.done);
    },
    async use(name, args, { signal = null } = {}) {
      if (!Object.hasOwn(does, name ?? '')) return answered(`There is no ${String(name).slice(0, 60)} here.`, true);
      const given = args ?? {};
      const fault = typeof given === 'object' && !Array.isArray(given) ? wrong(does[name], given) : 'The arguments have to be an object.';
      if (fault) return answered(fault, true);
      try {
        const ticket = given.ticket ? readTicket(given.ticket) : null;
        const came = await answerOf(await DO[name]({ ...given, ...(ticket ? { ticket } : {}) }), signal);
        return far ? await shown(ticket, came, name) : answered(came.said, came.isError);
      } catch (error) {
        if (!(error instanceof UserError)) trouble(error);
        const why = error instanceof UserError ? error.message : `This did not work: ${String(error?.message ?? error).split('\n')[0].slice(0, 400)}`;
        return answered(far ? inOnePlace(why) : why, true);
      }
    },
    /**
     * Ends what is being done, and waits a moment for it to leave things tidy. What is left by one that is ended by force is
     * let go by whoever works here next (mirror.mjs withLock, tidy).
     */
    async close() {
      clearInterval(breathing);
      const going = [...jobs.values()].filter((job) => !job.over);
      for (const job of going) job.stop.abort(new UserError('The agent was closed.'));
      let enough;
      await Promise.race([Promise.allSettled(going.map((job) => job.ended)), new Promise((done) => (enough = setTimeout(done, 5000)))]);
      clearTimeout(enough);
    },
  };
}

const answered = (said, isError = false) => {
  const whole = String(said);
  return { content: [{ type: 'text', text: whole.length > LONGEST ? `${whole.slice(0, LONGEST)}\n(It was longer than an answer can be: the rest is left out.)` : whole }], ...(isError ? { isError: true } : {}) };
};
