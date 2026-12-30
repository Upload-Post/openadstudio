import { createHash, randomBytes } from 'node:crypto';
import { existsSync, linkSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';

import { readJson, writeJson } from '../config.mjs';
import { UserError, keptByWindows, normalizeInputs } from '../workspace.mjs';
import { hashOf, settle } from './client.mjs';

/**
 * The folder the work is done in: a copy of the business as it is kept on the web, with the names it has always had, so the
 * brief reads as it always did and the code that draws and cuts finds everything where it looks for it (it is its
 * `OPENADSTUDIO_HOME`). On somebody's computer it is the one its agent brought the work to, beside the program that draws
 * (cloud/program.mjs); in the workshop, one of its own.
 *
 *     <the folder>/
 *       workspaces/<business>/   the business's files, and `brief.md`
 *       state/<business>.json    the piece of work that is open there, and what OpenAdStudio has of each file
 *       unsent/<run>/            what a piece of work wrote and never sent, kept when another one begins
 *
 * Only what changed is brought. Nothing outside the folder is written, whatever name a file comes with, and nothing the
 * agent wrote is written over without a copy.
 */

const isFolder = (dir) => {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
};
const look = (file) => {
  try {
    return lstatSync(file);
  } catch {
    return null;
  }
};
/** A ticket as it is written down here: only to know it again. */
export const markOfTicket = (ticket) => createHash('sha256').update(String(ticket).toLowerCase()).digest('hex');

/** The work of a ticket in one folder, as `{ dir, business, state }`, or null when it was not begun in it. */
export function workIn(dir, ticket) {
  const mark = markOfTicket(ticket);
  const states = isFolder(join(dir, 'state')) ? readdirSync(join(dir, 'state')).filter((one) => /^[a-z0-9-]{1,40}\.json$/.test(one)) : [];
  return states.map((one) => ({ dir, business: one.slice(0, -'.json'.length), state: readJson(join(dir, 'state', one)) })).find(({ state }) => state?.ticket === mark) ?? null;
}

// ------------------------------------------------------------------ names that come from outside

const PLAIN = /^[\p{L}\p{N}_][\p{L}\p{N} ._()&+,'’-]{0,119}$/u;
/**
 * What a business's folder holds. Nothing that runs, and nothing an agent takes orders from by its name, which is compared
 * in plain letters: a disk that minds no capitals takes others that look the same for them.
 */
const KIND = /\.(json|md|txt|mp4|jpg|jpeg|png|webp)$/i;
const ORDERS = /^(claude|agents|gemini|copilot-instructions)(\.\w+)*\.md$/i;

/** The place of `path` inside `root`, or a refusal. What comes from the web says it: it is checked as if it came from a stranger. */
export function placeIn(root, path) {
  const parts = typeof path === 'string' && path.length <= 240 ? path.split('/') : [];
  const last = parts.at(-1) ?? '';
  const fine = parts.length > 0 && parts.length <= 6 && parts.every((part) => PLAIN.test(part) && !keptByWindows(part) && !/[. ]$/.test(part)) && KIND.test(last) && !ORDERS.test(last.normalize('NFKC'));
  if (!fine) throw new UserError('OpenAdStudio sent a file with a name that has no place here, and nothing was written. Tell whoever runs OpenAdStudio.');
  let at = root;
  for (const part of parts) {
    at = join(at, part);
    const there = look(at);
    // A link on the way would lead outside.
    if (there && !(at === join(root, ...parts) ? there.isFile() : there.isDirectory())) throw new UserError(`“${path}” cannot be written: something else has that name in ${root}. Move it away and call begin again.`);
  }
  return at;
}

// ------------------------------------------------------------------ one at a time

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};
const LOCK = { file: 'busy.json', stale: 60_000, beat: 10_000, look: 400, shut: 5000 };

/** Takes a lock nobody holds any more away, unless somebody took it in this moment: that one goes back. */
function putAway(file, held) {
  const aside = `${file}.${process.pid}.${randomBytes(3).toString('hex')}`;
  try {
    renameSync(file, aside);
    const moved = readJson(aside);
    if (moved?.id !== held?.id) linkSync(aside, file);
  } catch {
    // Gone already, or taken again: the next look says which.
  }
  rmSync(aside, { force: true });
}

/**
 * Does `work` while nobody else works in `dir`: two at once drawing in the same files would spoil both, and an agent may start
 * two commands, or two agents share a folder. The one that waits says so. One that died leaves its lock behind: it is let go
 * when its process is gone, or nobody has touched it for a minute. `times`: for tests.
 */
export async function withLock(dir, work, { signal = null, emit = () => {}, times = LOCK } = {}) {
  const file = join(dir, LOCK.file);
  const id = randomBytes(8).toString('hex');
  let said = false;
  let shut = 0;
  // How long it has looked abandoned, counted in looks and not by the clock, which goes on while a computer sleeps.
  let quiet = 0;
  for (;;) {
    signal?.throwIfAborted();
    let why;
    try {
      writeFileSync(file, JSON.stringify({ id, pid: process.pid, host: hostname(), at: new Date().toISOString() }), { flag: 'wx', mode: 0o600 });
      break;
    } catch (error) {
      if (!['EEXIST', 'EPERM', 'EBUSY', 'EACCES', 'EROFS'].includes(error.code)) throw error;
      why = error.code;
    }
    const held = readJson(file);
    const there = look(file);
    if (there) {
      // While a computer sleeps nobody touches anything: after it wakes, whoever was at work is given the time to say so.
      const here = held?.host === hostname();
      const old = Date.now() - there.mtimeMs > times.stale;
      quiet = old ? quiet + times.look : 0;
      if (here ? !alive(held.pid) || quiet > times.beat * 1.5 : old) {
        putAway(file, held);
        quiet = 0;
        continue;
      }
      if (!said) emit('Another agent is working in this folder: waiting for it to finish.');
      said = true;
      shut = 0;
    } else {
      // It went in this moment. On Windows one that is being deleted cannot be written yet, for a moment.
      if (why === 'EEXIST') continue;
      shut += times.look;
      if (shut > times.shut) throw new UserError(`OpenAdStudio cannot write in ${dir} (${why}): something closed that folder. Look at who may write in it, or do the work in another one: nothing is lost.`);
    }
    await new Promise((done) => setTimeout(done, times.look));
  }
  const beat = setInterval(() => {
    try {
      utimesSync(file, new Date(), new Date());
    } catch {
      // The folder is gone: the work says so itself.
    }
  }, times.beat);
  beat.unref();
  try {
    return await work();
  } finally {
    clearInterval(beat);
    if (readJson(file)?.id === id) rmSync(file, { force: true });
  }
}

// ------------------------------------------------------------------ the files

/** What an agent writes, whatever the work: what another piece of work left of these never goes with this one. */
const WRITTEN = ['business.json', 'business.md', 'competitors.proposed.json', 'patterns.json', 'patterns.md', 'creative/plan.json', 'creative/judge.json', 'results/review.json'];
/** Whether it is one of those. The other texts here are made by code, and are made again: nobody loses anything with them. */
const isWork = (path) => WRITTEN.includes(path) || /^ads\/[^/]+\.json$/.test(path);
/** A logo they gave and what is known of it. */
const isLogo = (path) => path === 'brand.json' || path === 'footage/index.json' || path.startsWith('footage/brand-logo.');

export const hashText = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const isText = (path) => /\.(json|md|txt)$/i.test(path);

/** One business in the folder. `state` is what is known of it between two commands. */
export function mirrorOf(dir, business) {
  if (!/^[a-z0-9-]{1,40}$/.test(business ?? '')) throw new UserError('OpenAdStudio did not say which business this is for. Tell whoever runs OpenAdStudio.');
  const root = join(dir, 'workspaces', business);
  const kept = join(dir, 'state', `${business}.json`);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  return {
    dir,
    root,
    business,
    state: () => readJson(kept),
    save(state) {
      writeJson(kept, state);
      return state;
    },
    place: (path) => placeIn(root, path),
  };
}

/**
 * Takes away what one that was closed in the middle left: the profile of a browser that is not there any more, and the half
 * of a file nobody asked for again. Only what is old: another one may be using its own.
 */
export function tidy(dir, root) {
  const old = (file, hours) => Date.now() - (look(file)?.mtimeMs ?? Date.now()) > hours * 3_600_000;
  const inside = (folder) => (isFolder(folder) ? readdirSync(folder).map((name) => join(folder, name)) : []);
  try {
    for (const file of inside(join(dir, 'tmp'))) if (old(file, 1)) rmSync(file, { recursive: true, force: true });
    for (const folder of [root, ...['creative', 'creative/assets', 'creative/out', 'launch/videos', 'footage'].map((one) => join(root, ...one.split('/')))]) for (const file of inside(folder)) if (file.endsWith('.part') && old(file, 24)) rmSync(file, { force: true });
  } catch {
    // Something of it is in use: the next time.
  }
}

/** The files of a business an agent writes that are here now, by their path: the fixed names, and one for each ad. */
export function writtenHere(root, names = [...WRITTEN, 'ads/*.json']) {
  return names.flatMap((name) => {
    if (!name.endsWith('/*.json')) return look(join(root, ...name.split('/')))?.isFile() ? [name] : [];
    const folder = name.slice(0, -'/*.json'.length);
    const dir = join(root, folder);
    return (look(dir)?.isDirectory() ? readdirSync(dir) : []).filter((one) => /^[a-z0-9-]{1,80}\.json$/.test(one) && look(join(dir, one))?.isFile()).sort().map((one) => `${folder}/${one}`);
  });
}

/**
 * Brings the files of a piece of work: only what is not here as it is there. `bring(item, file)` downloads one. What the
 * agent wrote in this same work stays (begin may be called again half way); what another one wrote and never sent goes to
 * `unsent/`; a text or a logo OpenAdStudio no longer has is taken away. Videos and pictures stay: they are only copies. A logo
 * they gave with a work that never got to send it (`logo` in its state) stays too, and goes with this one.
 * Answers `{ had, unsent, same }`: the hash OpenAdStudio has of each file, what was moved, and whether this work was begun here
 * before.
 */
export async function bringFiles(mirror, { files, inputs = null, run }, { bring, signal = null, emit = () => {} }) {
  const before = mirror.state();
  const same = before?.run === run;
  const had = { ...(before?.had ?? {}) };
  const theirs = (path) => before?.logo === true && isLogo(path);
  const unsent = [];
  const putBy = async (path) => {
    const to = join(mirror.dir, 'unsent', /^[\w-]{1,64}$/.test(before?.run ?? '') ? before.run : 'before', ...path.split('/'));
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    await settle(join(mirror.root, ...path.split('/')), to);
    unsent.push(to);
  };

  const listed = new Set(files.map((item) => item.path));
  const due = [];
  // Every name is checked before the first byte is written.
  const places = new Map(files.map((item) => [item.path, mirror.place(item.path)]));
  for (const item of files.filter((one) => !theirs(one.path))) {
    const file = places.get(item.path);
    const there = typeof item.text === 'string' ? hashText(item.text) : (item.sha256 ?? null);
    const here = existsSync(file) ? await hashOf(file) : null;
    if (here !== null && here === there) {
      had[item.path] = here;
      continue;
    }
    if (here !== null && here !== had[item.path] && isText(item.path)) {
      if (same) continue;
      if (isWork(item.path)) await putBy(item.path);
    }
    if (typeof item.text === 'string') {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      const part = `${file}.${process.pid}.part`;
      writeFileSync(part, item.text, { mode: 0o600 });
      await settle(part, file);
      had[item.path] = there;
    } else due.push({ item, file });
  }

  for (const path of Object.keys(had)) {
    if (listed.has(path) || theirs(path) || !(isText(path) || path.startsWith('footage/'))) continue;
    const file = join(mirror.root, ...path.split('/'));
    const here = look(file)?.isFile() ? await hashOf(file) : null;
    const other = here !== null && here !== had[path];
    if (other && same) continue;
    if (other && isWork(path)) await putBy(path);
    else rmSync(file, { force: true });
    delete had[path];
  }
  if (!same) for (const path of writtenHere(mirror.root)) if (!listed.has(path)) await putBy(path);
  if (inputs && !listed.has('inputs.json')) writeJson(join(mirror.root, 'inputs.json'), normalizeInputs(inputs));

  if (due.length) {
    const mb = due.reduce((sum, { item }) => sum + (item.bytes ?? 0), 0) / 1e6;
    emit(`Bringing ${due.length === 1 ? due[0].item.path.split('/').at(-1) : `${due.length} files`} (${mb < 1 ? 'under 1' : Math.round(mb)} MB).`);
    let next = 0;
    const lanes = await Promise.allSettled(
      Array.from({ length: Math.min(3, due.length) }, async () => {
        while (next < due.length) {
          signal?.throwIfAborted();
          const { item, file } = due[next];
          next += 1;
          await bring(item, file);
          had[item.path] = item.sha256 ?? (await hashOf(file));
        }
      })
    );
    const broken = lanes.find((lane) => lane.status === 'rejected');
    if (broken) throw broken.reason;
  }
  return { had, unsent, same };
}

/** How the files an agent writes were when the work began: what is not as then, it wrote. */
export const howTheyWere = async (mirror, names) => Object.fromEntries(await Promise.all(writtenHere(mirror.root, names).map(async (path) => {
  const file = join(mirror.root, ...path.split('/'));
  return [path, { sha256: await hashOf(file), at: statSync(file).mtimeMs }];
})));

/** The ones of `names` that were written since `start`, as `[{ path, file }]`. Written again word for word counts as written. */
export function writtenSince(mirror, names, start = {}) {
  return writtenHere(mirror.root, names)
    .map((path) => ({ path, file: join(mirror.root, ...path.split('/')) }))
    .filter(({ path, file }) => !start[path] || statSync(file).mtimeMs !== start[path].at);
}
