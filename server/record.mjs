// A recording of the product, made by the brain in the owner's own Chrome (task `record-product`): the one thing a
// round of changes cannot give an ad. The brain looks, it does not act: it opens the product where the owner is
// signed in, shows what the ad promises, and takes sharp pictures of one part of the page while it goes. It writes
// down which pictures, in order, and how long each stays (`creative/record/take.json`); code here checks every one
// of them (only pictures the browser tool itself saved, in the computer's temporary folder), joins them into a video
// with ffmpeg and keeps it with the owner's recordings. Nothing the brain wrote is run, and no file is read from
// anywhere else.

import { createReadStream, existsSync, mkdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';

import { currentWorkspace, readJson } from './config.mjs';
import { footageDir, indexFootage, saveFootage } from './footage.mjs';
import { ffmpeg, probe } from './media.mjs';
import { creativeDir } from './studio.mjs';

/** The limits of a take: how many pictures, how long each may stay, how large one may be, and what the video is. */
export const TAKE = { least: 3, most: 60, shortest: 0.2, longest: 3, leastSeconds: 3, mostSeconds: 40, bytes: 12 * 1024 * 1024, fps: 30, side: 1440, leastSide: 480 };

const recordDir = (ws) => join(creativeDir(ws), 'record');
const takeFile = (ws) => join(recordDir(ws), 'take.json');
const text = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().replace(/\s+/g, ' ').slice(0, max) : null);

/** Emptied before every run, so a take is never the one of an earlier run. */
export function clearTake(ws = currentWorkspace()) {
  rmSync(recordDir(ws), { recursive: true, force: true });
  mkdirSync(recordDir(ws), { recursive: true, mode: 0o700 });
}

/**
 * What the brain wrote, coerced: what the recording shows, and its pictures in order with the seconds each stays.
 * Null when it is not a take.
 */
export function normalizeTake(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.frames)) return null;
  const frames = raw.frames
    .map((frame) => {
      const file = typeof frame?.file === 'string' && frame.file.length < 600 ? frame.file : null;
      const seconds = Number(frame?.seconds);
      return file ? { file, seconds: Number.isFinite(seconds) ? Math.min(TAKE.longest, Math.max(TAKE.shortest, seconds)) : 0.7 } : null;
    })
    .filter(Boolean)
    .slice(0, TAKE.most);
  return { what: text(raw.what, 300), page: text(raw.page, 300), frames };
}

/**
 * Whether a path the brain wrote is a picture the browser tool saved: a png or jpg, of a sane size, directly inside
 * one of the tool's own folders (`claude-chrome-screenshots-…`) in this computer's temporary folder. Links are
 * followed first, so one cannot point anywhere else. The real path, or null.
 */
export function takenPicture(path, { root = tmpdir() } = {}) {
  try {
    if (!['.png', '.jpg', '.jpeg'].includes(extname(path).toLowerCase())) return null;
    const real = realpathSync(path);
    const folder = dirname(real);
    if (dirname(folder) !== realpathSync(root) || !/^claude-chrome-screenshots-[\w-]{1,40}$/.test(basename(folder))) return null;
    const stat = statSync(real);
    return stat.isFile() && stat.size > 0 && stat.size <= TAKE.bytes ? real : null;
  } catch {
    return null;
  }
}

/** The take with only the pictures that may be used, and how long it runs. */
function usable(ws, options) {
  const take = normalizeTake(readJson(takeFile(ws)));
  if (!take) return null;
  const frames = take.frames.map((frame) => ({ ...frame, file: takenPicture(frame.file, options) })).filter((frame) => frame.file);
  return { ...take, frames, seconds: frames.reduce((sum, frame) => sum + frame.seconds, 0) };
}

/**
 * Checked when the run ends: a take with too few pictures to be a recording fails the run, with why. The pictures
 * are the ones the browser tool saved while the brain worked; anything else it listed is left out.
 */
export function checkTake(ws = currentWorkspace(), options = {}) {
  const take = usable(ws, options);
  if (!take) throw new Error('creative/record/take.json is not a recording.');
  if (take.frames.length < TAKE.least) throw new Error(`the recording has ${take.frames.length} usable pictures, and it takes at least ${TAKE.least}.`);
  if (take.seconds < TAKE.leastSeconds) throw new Error('the recording is shorter than three seconds.');
  return take;
}

/** A name for the new recording that no file has yet: `screen-recording.mp4`, then `screen-recording-2.mp4`. */
function freeName(ws) {
  for (let n = 1; n < 100; n += 1) {
    const name = n === 1 ? 'screen-recording.mp4' : `screen-recording-${n}.mp4`;
    if (!existsSync(join(footageDir(ws), name))) return name;
  }
  return `screen-recording-${Date.now().toString(36)}.mp4`;
}

/**
 * Joins the take into a video and keeps it with the owner's recordings, read like any other (letters, still
 * stretches). Every picture is drawn at the size of the first, each for the seconds asked, and the whole is cut at
 * `TAKE.mostSeconds`. Returns the name it is kept under.
 */
export async function keepTake(ws = currentWorkspace(), { signal = null, ...options } = {}) {
  const take = checkTake(ws, options);
  const first = await probe(take.frames[0].file);
  if (!first?.width || !first?.height) throw new Error('The first picture of the recording cannot be read.');
  // A picture the tool saved scaled down is too small to be read on a phone: better no recording than a blurred one.
  if (Math.max(first.width, first.height) < TAKE.leastSide) throw new Error('The pictures of the recording were saved too small to read.');
  // Even sides, never larger than the canvas needs.
  const scale = Math.min(1, TAKE.side / Math.max(first.width, first.height));
  const [width, height] = [first.width, first.height].map((side) => Math.max(2, Math.round((side * scale) / 2) * 2));
  const out = join(recordDir(ws), 'take.mp4');
  const args = [];
  for (const frame of take.frames) args.push('-loop', '1', '-t', frame.seconds.toFixed(3), '-i', frame.file);
  const fit = take.frames.map((_, at) => `[${at}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=${TAKE.fps},format=yuv420p[v${at}]`);
  const joined = `${take.frames.map((_, at) => `[v${at}]`).join('')}concat=n=${take.frames.length}:v=1:a=0[out]`;
  await ffmpeg([...args, '-filter_complex', [...fit, joined].join(';'), '-map', '[out]', '-t', String(TAKE.mostSeconds), '-c:v', 'libx264', '-crf', '14', '-preset', 'medium', '-movflags', '+faststart', out], { signal, timeoutMs: 3 * 60_000 });
  const name = await saveFootage(freeName(ws), createReadStream(out), ws);
  rmSync(out, { force: true });
  await indexFootage(ws);
  return name;
}
