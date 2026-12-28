import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { cloud } from './config.mjs';

/**
 * The local video tools. OpenAdStudio generates the pieces of an ad on fal and cuts
 * them together here with ffmpeg, which is free, fast and gives full control
 * of the layout. It is the one program the Create step needs installed.
 *
 * In the web version (docs/web.md) no server runs a program: there are no tools
 * there, nothing is started to find out, and what a file is is read from its
 * own first bytes (mp4Facts, pictureFacts). The helper cuts and measures.
 */

export class MediaError extends Error {}

let found = null;
/**
 * The kinds of file taken here, by ffmpeg's names for them: films, sounds and pictures, each whole in itself. ffmpeg goes
 * by what is in a file and not by its name, and what it takes for a playlist it follows to the files that one names,
 * wherever they are on this computer. No kind that names other files may be in this list.
 */
const KINDS = 'mov,matroska,mp3,wav,aac,ogg,flac,aiff,caf,image2,png_pipe,jpeg_pipe,jpeg_mpf,webp_pipe,webp_anim,gif,gif_pipe';

/**
 * The arguments of ffmpeg or ffprobe with each file they open (`-i`) held to those kinds and to the one the call itself
 * names before it (`-f lavfi`, or `-f concat` for a list written here).
 */
export function heldToKinds(args) {
  let named = '';
  return args.flatMap((arg, at) => {
    if (arg === '-f') named = `${args[at + 1]},`;
    if (arg !== '-i') return [arg];
    const kinds = `${named}${KINDS}`;
    named = '';
    return ['-format_whitelist', kinds, '-i'];
  });
}

/** Starts ffmpeg or ffprobe. Nothing else in OpenAdStudio does, so no call can forget what they may open. */
export const startTool = (bin, args, options = {}) => spawn(bin, heldToKinds(args), { ...options, windowsHide: true });

const NO_TOOLS = Object.freeze({ ok: false, ffmpeg: null, ffprobe: null, version: null, problem: 'Videos are drawn and cut on your own computer, by your agent.', ocr: false, whisper: false });

function run(bin, args, { signal = null, timeoutMs = 15 * 60_000, binary = false, cwd = undefined } = {}) {
  return new Promise((resolve, reject) => {
    if (cloud()) return void reject(new MediaError(NO_TOOLS.problem));
    let child;
    try {
      child = startTool(bin, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      reject(new MediaError(`Could not start ${bin}: ${error.message}`));
      return;
    }
    const out = [];
    let err = '';
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => {
      err = (err + chunk).slice(-6000);
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    const abort = () => child.kill('SIGKILL');
    signal?.addEventListener('abort', abort, { once: true });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(new MediaError(`Could not start ${bin}: ${error.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) reject(signal.reason ?? new MediaError('Stopped.'));
      else if (code !== 0) reject(new MediaError(lastLines(err) || `${bin} stopped with code ${code}.`));
      else resolve({ stdout: binary ? Buffer.concat(out) : Buffer.concat(out).toString('utf8'), stderr: err });
    });
  });
}

/** The end of what the tool printed: that is where it says what went wrong. */
function lastLines(text, count = 3) {
  return text.trim().split(/\r?\n/).filter(Boolean).slice(-count).join(' ').slice(0, 500);
}

/**
 * Looks for ffmpeg and ffprobe (on the PATH, or where OPENADSTUDIO_FFMPEG and
 * OPENADSTUDIO_FFPROBE point) and checks ffmpeg can burn text, which the captions
 * need. Asked once; `refresh` asks again after the user installed something.
 */
export async function videoTools({ refresh = false } = {}) {
  if (cloud()) return NO_TOOLS;
  if (found && !refresh) return found;
  const ffmpeg = process.env.OPENADSTUDIO_FFMPEG || 'ffmpeg';
  const ffprobe = process.env.OPENADSTUDIO_FFPROBE || 'ffprobe';
  // `ocr`: whether this ffmpeg can read text (its `ocr` filter, built with Tesseract): the highlighter finds a figure with it.
  // `whisper`: whether it can write speech down (its `whisper` filter, built with whisper.cpp): a competitor's ad is read with it (theirs.mjs).
  const result = { ok: false, ffmpeg: null, ffprobe: null, version: null, problem: null, ocr: false, whisper: false };
  try {
    const { stdout } = await run(ffmpeg, ['-hide_banner', '-version'], { timeoutMs: 8000 });
    result.ffmpeg = ffmpeg;
    result.version = stdout.match(/ffmpeg version (\S+)/)?.[1] ?? null;
    await run(ffprobe, ['-hide_banner', '-version'], { timeoutMs: 8000 });
    result.ffprobe = ffprobe;
    const filters = (await run(ffmpeg, ['-hide_banner', '-filters'], { timeoutMs: 8000 })).stdout;
    result.ocr = /^\s*\S+\s+ocr\s/m.test(filters);
    result.whisper = /^\s*\S+\s+whisper\s/m.test(filters);
    if (!/^\s*\S+\s+ass\s/m.test(filters)) result.problem = 'This ffmpeg cannot draw text (it was built without libass). Install a full build.';
    else result.ok = true;
  } catch {
    result.problem = result.ffmpeg ? 'ffprobe was not found next to ffmpeg.' : 'ffmpeg is not installed.';
  }
  found = result;
  return result;
}

/** What videoTools found the last time it looked, without looking again: null until it has looked in this run. */
export const knownTools = () => (cloud() ? NO_TOOLS : found);

/**
 * Runs ffmpeg. With `cwd`, file names inside filters can be plain relative
 * names, which spares them the escaping a full path would need.
 */
export async function ffmpeg(args, options) {
  const tools = await videoTools();
  if (!tools.ffmpeg) throw new MediaError('ffmpeg is not installed.');
  return run(tools.ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...args], options);
}

/**
 * Runs ffmpeg on pictures made here: `source` (anything that can be looped over with `for await`) gives buffers of raw
 * frames, written in their order to its `-i -`. ffmpeg sets the pace: a frame is only asked for once the last one went.
 */
export async function ffmpegFrom(source, args, { signal = null, timeoutMs = 15 * 60_000, cwd = undefined } = {}) {
  const tools = await videoTools();
  if (!tools.ffmpeg) throw new MediaError('ffmpeg is not installed.');
  signal?.throwIfAborted();
  const child = startTool(tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd, stdio: ['pipe', 'ignore', 'pipe'] });
  let err = '';
  let ended = false;
  child.stderr.on('data', (chunk) => {
    err = (err + chunk).slice(-6000);
  });
  const closed = new Promise((resolve, reject) => {
    child.on('error', (error) => {
      ended = true;
      reject(new MediaError(`Could not start ffmpeg: ${error.message}`));
    });
    child.on('close', (code) => {
      ended = true;
      if (signal?.aborted) reject(signal.reason ?? new MediaError('Stopped.'));
      else if (code !== 0) reject(new MediaError(lastLines(err) || `ffmpeg stopped with code ${code}.`));
      else resolve();
    });
  });
  // Read below, in either case: a program that stops on its own must not end the panel with an error nobody awaited.
  closed.catch(() => {});
  // A program that stopped reading ends the pipe: `closed` says why.
  child.stdin.on('error', () => {});
  const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
  const abort = () => child.kill('SIGKILL');
  signal?.addEventListener('abort', abort, { once: true });
  try {
    for await (const frame of source) {
      if (ended) break;
      if (!child.stdin.write(frame)) await Promise.race([new Promise((resolve) => child.stdin.once('drain', resolve)), closed.catch(() => {})]);
    }
    child.stdin.end();
    await closed;
  } catch (error) {
    child.kill('SIGKILL');
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

const ratio = (text) => {
  const [a, b] = String(text ?? '').split('/').map(Number);
  return Number.isFinite(a) && Number.isFinite(b) && b ? a / b : Number.isFinite(a) ? a : null;
};

/** What a media file is: seconds, size on screen (rotation applied), frame rate, and whether it has picture and sound. */
export async function probe(file) {
  const tools = await videoTools();
  if (!tools.ffprobe) throw new MediaError('ffprobe is not installed.');
  const { stdout } = await run(tools.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-i', file], { timeoutMs: 60_000 });
  let data;
  try {
    data = JSON.parse(stdout);
  } catch {
    throw new MediaError('The file could not be read as media.');
  }
  const video = (data.streams ?? []).find((stream) => stream.codec_type === 'video' && stream.disposition?.attached_pic !== 1);
  const audio = (data.streams ?? []).find((stream) => stream.codec_type === 'audio');
  const seconds = Number(data.format?.duration ?? video?.duration ?? audio?.duration);
  let width = video?.width ?? null;
  let height = video?.height ?? null;
  const rotation = Number((video?.side_data_list ?? []).find((side) => side.rotation !== undefined)?.rotation ?? video?.tags?.rotate ?? 0);
  if (width && height && Math.abs(rotation) % 180 === 90) [width, height] = [height, width];
  const frames = Number(video?.nb_frames);
  // A still image is one frame of "video" with no real length.
  const still = Boolean(video) && !audio && (/_pipe$|^image2$|^png|^jpeg|^webp/.test(data.format?.format_name ?? '') || frames === 1);
  return {
    seconds: still || !Number.isFinite(seconds) ? 0 : seconds,
    width,
    height,
    fps: video ? ratio(video.avg_frame_rate) || ratio(video.r_frame_rate) : null,
    picture: Boolean(video),
    sound: Boolean(audio),
    still,
  };
}

/** `m:ss.s`, the way a time is written on a contact sheet. */
export function clock(seconds) {
  const whole = Math.floor(seconds / 60);
  return `${whole}:${(seconds - whole * 60).toFixed(1).padStart(4, '0')}`;
}

/**
 * Contact sheets of a video: frames at exact times, each stamped with its
 * time, tiled into images a model can read. Returns
 * `[{ file, tiles: [seconds…] }]`. A stamp needs a font ffmpeg can find; if
 * it finds none the tiles are left bare and the times are still returned.
 */
export async function contactSheets(source, outDir, name, { seconds, maxTiles = 36, columns = 3, rows = 4, tileWidth = 512, signal = null } = {}) {
  mkdirSync(outDir, { recursive: true });
  for (const file of readdirSync(outDir)) if (file.startsWith(`${name}-`) || file.startsWith(`.${name}-tile-`)) rmSync(join(outDir, file), { force: true });
  const step = Math.max(1, Math.ceil((seconds / maxTiles) * 2) / 2);
  const times = [];
  for (let at = 0; at < seconds - 0.05 && times.length < maxTiles; at += step) times.push(Math.round(at * 10) / 10);
  if (!times.length) times.push(0);

  const per = columns * rows;
  const tile = (index) => join(outDir, `.${name}-tile-${Math.floor(index / per) + 1}-${String(index % per).padStart(3, '0')}.jpg`);
  const scale = `scale=${tileWidth}:-2`;
  const stamp = (at) => `drawtext=text='${clock(at).replace(':', '\\:')}':x=8:y=8:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.75:boxborderw=6`;
  let stamped = true;
  for (const [index, at] of times.entries()) {
    const base = ['-ss', String(at), '-i', source, '-frames:v', '1', '-q:v', '3'];
    try {
      if (!stamped) throw new MediaError('bare');
      await ffmpeg([...base, '-vf', `${scale},${stamp(at)}`, tile(index)], { signal, timeoutMs: 60_000 });
    } catch (error) {
      if (signal?.aborted) throw error;
      stamped = false;
      await ffmpeg([...base, '-vf', scale, tile(index)], { signal, timeoutMs: 60_000 });
    }
  }

  const sheets = [];
  for (let start = 0; start < times.length; start += per) {
    const count = Math.min(per, times.length - start);
    const number = sheets.length + 1;
    const file = join(outDir, `${name}-${number}.jpg`);
    const pattern = join(outDir, `.${name}-tile-${number}-%03d.jpg`);
    await ffmpeg(['-i', pattern, '-vf', `tile=${Math.min(columns, count)}x${Math.ceil(count / columns)}`, '-frames:v', '1', '-q:v', '3', file], { signal, timeoutMs: 120_000 });
    sheets.push({ file, tiles: times.slice(start, start + count), stamped });
  }
  for (const index of times.keys()) rmSync(tile(index), { force: true });
  return sheets;
}

/**
 * The most common colour of one frame (or of the part of it in `crop`), as
 * `rrggbb`: the canvas a clip of that footage sits on, so a screen recording
 * seems to continue into the space around it.
 */
export async function edgeColor(source, at = 0, { signal = null, crop = null } = {}) {
  const area = crop ? `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},` : '';
  try {
    // Read as RGB, a grid of single pixels: the background of an interface is whichever colour most of them share.
    const { stdout } = await ffmpeg(['-ss', String(at), '-i', source, '-frames:v', '1', '-vf', `format=rgb24,${area}scale=48:48:flags=neighbor`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { signal, timeoutMs: 60_000, binary: true });
    const buckets = new Map();
    for (let index = 0; index + 2 < stdout.length; index += 3) {
      const key = ((stdout[index] >> 3) << 10) | ((stdout[index + 1] >> 3) << 5) | (stdout[index + 2] >> 3);
      const bucket = buckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
      bucket.count += 1;
      bucket.r += stdout[index];
      bucket.g += stdout[index + 1];
      bucket.b += stdout[index + 2];
      buckets.set(key, bucket);
    }
    const top = [...buckets.values()].sort((one, other) => other.count - one.count)[0];
    if (top) return [top.r, top.g, top.b].map((sum) => Math.round(sum / top.count).toString(16).padStart(2, '0')).join('');
  } catch (error) {
    if (signal?.aborted) throw error;
  }
  return '111111';
}

// ---------------------------------------------------------------- read with no program

/** The boxes of an MP4 inside `bytes`, from `from` to `to`: `[{ type, from, to, whole }]`, each one's content. */
function boxesIn(bytes, from = 0, to = bytes.length) {
  const boxes = [];
  for (let at = from; at + 8 <= Math.min(to, bytes.length); ) {
    let size = bytes.readUInt32BE(at);
    let head = 8;
    if (size === 1 && at + 16 <= bytes.length) [size, head] = [Number(bytes.readBigUInt64BE(at + 8)), 16];
    else if (size === 0) size = to - at;
    if (size < head) break;
    boxes.push({ type: bytes.toString('latin1', at + 4, at + 8), from: at + head, to: at + size, whole: at + size <= bytes.length });
    at += size;
  }
  return boxes;
}

/** What kind of sound an `mp4a` track holds, from its descriptors: 0x40 (and the older 0x66 to 0x68) is AAC. */
function isAac(bytes, { from, to }) {
  const esds = boxesIn(bytes, from + 28, to).find((box) => box.type === 'esds');
  if (!esds) return false;
  // Each descriptor is a tag, a length of one to four bytes, and what it holds.
  let at = esds.from + 4;
  const open = (tag) => {
    if (bytes[at] !== tag) return false;
    at += 1;
    for (let i = 0; i < 4 && bytes[at] & 0x80; i += 1) at += 1;
    at += 1;
    return true;
  };
  if (!open(0x03)) return false;
  const flags = bytes[at + 2];
  at += 3 + (flags & 0x80 ? 2 : 0) + (flags & 0x40 ? 1 + bytes[at + 3] : 0) + (flags & 0x20 ? 2 : 0);
  return open(0x04) && [0x40, 0x66, 0x67, 0x68].includes(bytes[at]);
}

/**
 * What an MP4 says of itself in its first bytes: `{ indexed, seconds, width, height, video, sound, frames, lengths, alone,
 * bytes }`. `video` is `'h264'` and `sound` `'aac'`, or the four letters it gives for anything else, or null without one.
 * `seconds` is what its header says, and nothing makes that true: `lengths` are the seconds its picture has by its own
 * track, by its frames one after another and by the order they are played in, and `alone` says there is nothing beside
 * that picture (another track, another index, pieces that come later). `bytes`: how long the file has to be by what it
 * says, for whoever has only its beginning. Null when it is not an MP4; `indexed: false`, and nothing else known, when its
 * index is not among those bytes (it comes first in what OpenAdStudio cuts and draws).
 */
export function mp4Facts(bytes) {
  try {
    const top = boxesIn(bytes);
    // The first box only says which MP4 it is, in a few letters: one that says it is longer is another kind of file.
    if (top[0]?.type !== 'ftyp' || top[0].to > 1024) return null;
    const moov = top.find((box) => box.type === 'moov');
    if (!moov?.whole) return { indexed: false, seconds: null, width: null, height: null, video: null, sound: null, frames: null, lengths: [], alone: false, bytes: null };
    const inside = boxesIn(bytes, moov.from, moov.to);
    const long = (box) => bytes[box.from] === 1;
    const number = (at, wide) => (wide ? Number(bytes.readBigUInt64BE(at)) : bytes.readUInt32BE(at));
    // The header of the file and the one of a track are written alike: how many ticks a second has, and how many it lasts.
    const clockOf = (box) => ({ scale: bytes.readUInt32BE(box.from + (long(box) ? 20 : 12)), lasts: number(box.from + (long(box) ? 24 : 16), long(box)) });
    const { scale, lasts } = clockOf(inside.find((box) => box.type === 'mvhd'));
    const traks = inside.filter((box) => box.type === 'trak');
    const alone = traks.length === 1 && !inside.some((box) => box.type === 'mvex') && top.filter((box) => ['moov', 'moof'].includes(box.type)).length === 1;
    const facts = { indexed: true, seconds: scale ? lasts / scale : 0, width: null, height: null, video: null, sound: null, frames: null, lengths: [], alone, bytes: Math.max(...top.map((box) => box.to)) };
    /** The rows of a table of numbers, `wide` bytes each, as many as it says it has and are there. */
    const rows = (box, wide) => Array.from({ length: Math.min(bytes.readUInt32BE(box.from + 4), Math.floor((box.to - box.from - 8) / wide)) }, (_, index) => box.from + 8 + index * wide);
    const sum = (list) => list.reduce((all, one) => all + one, 0);
    for (const trak of traks) {
      const parts = boxesIn(bytes, trak.from, trak.to);
      const find = (...path) => path.reduce((box, type) => box && boxesIn(bytes, box.from, box.to).find((one) => one.type === type), parts.find((box) => box.type === 'mdia'));
      const kind = find('hdlr');
      const table = find('minf', 'stbl');
      const said = table && boxesIn(bytes, table.from, table.to).find((box) => box.type === 'stsd');
      const [entry] = said ? boxesIn(bytes, said.from + 8, said.to) : [];
      if (!kind || !entry) continue;
      const handler = bytes.toString('latin1', kind.from + 8, kind.from + 12);
      if (handler === 'vide' && !facts.video) {
        const sizes = boxesIn(bytes, table.from, table.to).find((box) => box.type === 'stsz');
        facts.video = ['avc1', 'avc3'].includes(entry.type) ? 'h264' : entry.type;
        [facts.width, facts.height] = [bytes.readUInt16BE(entry.from + 24), bytes.readUInt16BE(entry.from + 26)];
        facts.frames = sizes ? bytes.readUInt32BE(sizes.from + 8) : null;
        const [header, stts] = [find('mdhd'), boxesIn(bytes, table.from, table.to).find((box) => box.type === 'stts')];
        if (!header || !stts) continue;
        const own = clockOf(header);
        const times = rows(stts, 8).map((at) => [bytes.readUInt32BE(at), bytes.readUInt32BE(at + 4)]);
        const timed = sum(times.map(([count, ticks]) => count * ticks)) / own.scale;
        const edits = parts.filter((box) => box.type === 'edts').flatMap((box) => boxesIn(bytes, box.from, box.to)).find((box) => box.type === 'elst');
        // Frames with no time of their own say nothing of how long it is.
        facts.lengths = [own.lasts / own.scale, sum(times.map(([count]) => count)) === facts.frames ? timed : Number.NaN, ...(edits ? [sum(rows(edits, long(edits) ? 20 : 12).map((at) => number(at, long(edits)))) / scale] : [])];
      } else if (handler === 'soun' && !facts.sound) facts.sound = entry.type === 'mp4a' && isAac(bytes, entry) ? 'aac' : entry.type;
    }
    return facts;
  } catch {
    // Cut short or made up: it says nothing of itself.
    return null;
  }
}

/** What a picture is, from its first bytes: `{ type, width, height }`, or null when it is not a JPEG, a PNG or a WebP. */
export function pictureFacts(bytes) {
  try {
    if (bytes.readUInt32BE(0) === 0x89504e47 && bytes.toString('latin1', 12, 16) === 'IHDR') return { type: 'image/png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
    if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') {
      const kind = bytes.toString('latin1', 12, 16);
      if (kind === 'VP8X') return { type: 'image/webp', width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3) };
      if (kind === 'VP8L') return { type: 'image/webp', width: 1 + (bytes.readUInt32LE(21) & 0x3fff), height: 1 + ((bytes.readUInt32LE(21) >> 14) & 0x3fff) };
      return kind === 'VP8 ' ? { type: 'image/webp', width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff } : null;
    }
    if (bytes.readUInt16BE(0) !== 0xffd8) return null;
    // A JPEG is a row of marked pieces, each with its length: the one that starts the picture says its size.
    for (let at = 2; at + 9 < bytes.length; ) {
      if (bytes[at] !== 0xff) return null;
      const mark = bytes[at + 1];
      if (mark === 0xff) {
        at += 1;
        continue;
      }
      if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return { type: 'image/jpeg', width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
      at += 2 + (mark >= 0xd0 && mark <= 0xd9 ? 0 : bytes.readUInt16BE(at + 2));
    }
    return null;
  } catch {
    return null;
  }
}
