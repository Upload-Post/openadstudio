import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';

import { cloud, currentWorkspace, readJson, writeJson } from './config.mjs';
import { headOf } from './files.mjs';
import { contactSheets, ffmpeg, pictureFacts, probe, videoTools } from './media.mjs';
import { READER, readScreen } from './screen.mjs';
import { UserError, workspaceDir } from './workspace.mjs';

/**
 * The user's own material: screen recordings, product shots, a logo. It
 * lives in the workspace's `footage/` folder, where the user can also drop
 * files by hand. For the brain, every file gets an entry in
 * `footage/index.json` and, for a video, contact sheets it can look at.
 */

const VIDEO = ['.mp4', '.mov', '.m4v', '.webm'];
const IMAGE = ['.png', '.jpg', '.jpeg', '.webp'];
export const MAX_FOOTAGE_BYTES = 800 * 1024 * 1024;
const MAX_FILES = 24;

export const footageDir = (ws = currentWorkspace()) => join(workspaceDir(ws), 'footage');
const sheetsDir = (ws) => join(footageDir(ws), 'sheets');
const indexFile = (ws) => join(footageDir(ws), 'index.json');

/** A file name that is safe on disk and in a URL, with its extension kept. */
export function cleanName(name) {
  const ext = extname(String(name ?? '')).toLowerCase();
  if (![...VIDEO, ...IMAGE].includes(ext)) return null;
  const base = String(name)
    .slice(0, -ext.length)
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 60);
  return base ? `${base}${ext}` : null;
}

const kindOf = (name) => (VIDEO.includes(extname(name).toLowerCase()) ? 'video' : 'image');

function files(ws) {
  const dir = footageDir(ws);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => cleanName(name) === name)
    .sort()
    .slice(0, MAX_FILES);
}

/** The footage as the dashboard and the plan see it. `ready` is false until a file has been looked at. */
export function listFootage(ws = currentWorkspace()) {
  const known = new Map((readJson(indexFile(ws), {})?.files ?? []).map((entry) => [entry.file, entry]));
  return files(ws).map((name) => {
    const stat = statSync(join(footageDir(ws), name));
    const entry = known.get(name);
    const fresh = entry && entry.bytes === stat.size && entry.modified === Math.round(stat.mtimeMs);
    return {
      name,
      kind: kindOf(name),
      bytes: stat.size,
      // When it was added or last changed: one newer than the second opinion is a recording it has not seen.
      modified: Math.round(stat.mtimeMs),
      ready: Boolean(fresh && !entry.problem),
      problem: fresh ? (entry.problem ?? null) : null,
      seconds: fresh ? (entry.seconds ?? 0) : 0,
      width: fresh ? (entry.width ?? null) : null,
      height: fresh ? (entry.height ?? null) : null,
      sound: fresh ? Boolean(entry.has_sound) : false,
      // How tall its letters are, when it is still and where it is busy (screen.mjs); null until read by the current rules.
      screen: fresh && entry.screen?.version === READER ? entry.screen : null,
    };
  });
}

/** Receives one file from the browser. The name is cleaned; an existing file of that name is replaced. */
export async function saveFootage(rawName, stream, ws = currentWorkspace()) {
  const name = cleanName(rawName);
  if (!name) throw new UserError('Use a video (mp4, mov, webm) or an image (png, jpg, webp).');
  const dir = footageDir(ws);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!files(ws).includes(name) && files(ws).length >= MAX_FILES) throw new UserError(`Keep it to ${MAX_FILES} files: remove one first.`);
  const partial = join(dir, `.${name}.part`);
  let size = 0;
  try {
    await pipeline(
      stream,
      async function* limit(source) {
        for await (const chunk of source) {
          size += chunk.length;
          if (size > MAX_FOOTAGE_BYTES) throw new UserError('That file is larger than 800 MB. Trim it or export it smaller.');
          yield chunk;
        }
      },
      createWriteStream(partial, { mode: 0o600 })
    );
    if (!size) throw new UserError('That file is empty.');
    renameSync(partial, join(dir, name));
  } finally {
    rmSync(partial, { force: true });
  }
  return name;
}

export function removeFootage(rawName, ws = currentWorkspace()) {
  const name = cleanName(rawName);
  if (!name || !files(ws).includes(name)) throw new UserError('That file is not in your footage.');
  rmSync(join(footageDir(ws), name), { force: true });
  const stem = name.replace(/\.[^.]+$/, '');
  if (existsSync(sheetsDir(ws))) for (const file of readdirSync(sheetsDir(ws))) if (file.startsWith(`${stem}-`)) rmSync(join(sheetsDir(ws), file), { force: true });
  const index = readJson(indexFile(ws), {}) ?? {};
  writeJson(indexFile(ws), { ...index, files: (index.files ?? []).filter((entry) => entry.file !== name) });
}

/**
 * Looks at every file that is new or changed: its length and size, and for a
 * video its contact sheets. Writes `footage/index.json`, which is what the
 * brain reads. Needs ffmpeg; without it the files are listed as not ready.
 */
export function indexFootage(ws = currentWorkspace(), options = {}) {
  // One at a time: two uploads finishing together must not write the same index.
  const next = indexing.then(() => readFootage(ws, options));
  indexing = next.catch(() => {});
  return next;
}

let indexing = Promise.resolve();

async function readFootage(ws, { signal = null, read = readScreen } = {}) {
  const names = files(ws);
  const previous = new Map((readJson(indexFile(ws), {})?.files ?? []).map((entry) => [entry.file, entry]));
  if (!names.length) {
    if (existsSync(indexFile(ws))) writeJson(indexFile(ws), { files: [] });
    return [];
  }
  const tools = await videoTools();
  const entries = [];
  // The reading of each picture is slow (screen.mjs): it is done once every file is probed and the index written, so
  // a recording is ready (its length, its size, its sheets) for the samples and the plan within seconds (notes I6 7).
  const unread = [];
  for (const name of names) {
    const path = join(footageDir(ws), name);
    const stat = statSync(path);
    const before = previous.get(name);
    if (before && before.bytes === stat.size && before.modified === Math.round(stat.mtimeMs) && !before.problem) {
      // Indexed before its picture was read, read by older rules, or the reading failed then: read it now and keep the rest.
      if (before.screen?.version === READER) entries.push(before);
      else if (tools.ok) {
        const entry = { ...before };
        delete entry.screen;
        entries.push(entry);
        unread.push([entry, path]);
      } else {
        // Without ffmpeg an old reading is dropped, not kept: it may say what the current rules would not.
        const kept = { ...before };
        delete kept.screen;
        entries.push(kept);
      }
      continue;
    }
    const entry = { file: name, kind: kindOf(name), bytes: stat.size, modified: Math.round(stat.mtimeMs) };
    if (!tools.ok) {
      // On the web no program is started, and all there is of theirs is a logo: a picture says by itself how large it is.
      const facts = cloud() && entry.kind === 'image' ? pictureFacts(headOf(path)) : null;
      entries.push(facts ? { ...entry, width: facts.width, height: facts.height } : { ...entry, problem: cloud() ? 'This file could not be read.' : 'ffmpeg is needed to read this file.' });
      continue;
    }
    try {
      const info = await probe(path);
      if (!info.picture) throw new Error('It has no picture.');
      const stem = name.replace(/\.[^.]+$/, '');
      Object.assign(entry, { width: info.width, height: info.height });
      if (entry.kind === 'video') {
        if (info.seconds < 0.5) throw new Error('It is shorter than half a second.');
        const sheets = await contactSheets(path, sheetsDir(ws), stem, { seconds: info.seconds, signal });
        Object.assign(entry, {
          seconds: Math.round(info.seconds * 10) / 10,
          has_sound: info.sound,
          sheets: sheets.map((sheet) => ({ image: `footage/sheets/${sheet.file.split(/[\\/]/).pop()}`, frames_at_seconds: sheet.tiles })),
        });
      } else {
        // A copy small enough to look at: a full-size screenshot can be many megabytes.
        mkdirSync(sheetsDir(ws), { recursive: true });
        await ffmpeg(['-i', path, '-vf', "scale='min(1280,iw)':-2", '-frames:v', '1', '-q:v', '3', join(sheetsDir(ws), `${stem}-1.jpg`)], { signal, timeoutMs: 60_000 });
        entry.sheets = [{ image: `footage/sheets/${stem}-1.jpg`, frames_at_seconds: [] }];
      }
      unread.push([entry, path]);
    } catch (error) {
      if (signal?.aborted) throw error;
      entry.problem = String(error.message ?? 'It could not be read.').slice(0, 200);
    }
    entries.push(entry);
  }
  const write = () =>
    writeJson(indexFile(ws), {
      note:
        'Your own footage. Each video has contact sheets: images of its frames, each stamped with its time, read left to right and top to bottom. ' +
        '`screen` is a reading of the picture: `letters` is how tall its text is, in pixels of the file (null: no text); `still` and `busy` are stretches in seconds where nothing moves and where something does (`box` is where, in fractions of the frame); `light` is true on a light background.',
      files: entries,
    });
  write();
  if (!unread.length) return entries;
  for (const [entry, path] of unread) await withReading(entry, path, { signal, read });
  write();
  return entries;
}

/**
 * Adds the reading of the picture (screen.mjs) to an index entry, for the
 * planner and the checks. A reading that fails leaves the entry without it
 * and never makes the file fail; only a stop is passed on.
 */
export async function withReading(entry, path, { signal = null, read = readScreen } = {}) {
  try {
    entry.screen = await read(path, { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    delete entry.screen;
  }
  return entry;
}
