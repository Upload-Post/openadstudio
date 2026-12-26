import { spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { MediaError, ffmpeg, probe, videoTools } from './media.mjs';

/**
 * Reads a screen recording the way the camera and the checks need it: how tall
 * its letters are, when nothing moves, where something happens, and whether
 * the background is light. Only ffmpeg and Node: frames come out as raw grey
 * bytes and are looked at one at a time, so a long recording never sits in
 * memory. Everything that can be tested without ffmpeg is a pure function here.
 */

// Letters are measured on frames no larger than this (long side): enough for text of 6 px and up.
const LETTER_SIDE = 1920;
// One frame a second for letters; past this many, one every few seconds so a long file stays quick.
const LETTER_FRAMES = 180;
// Activity is read on a copy this small (long side), ten frames a second: a character typed still shows.
const MOTION = { side: 192, fps: 10 };
// Which rules made a reading. Raise it whenever a rule changes what a reading says: the footage index then reads its files again.
export const READER = 2;

/** The reading of one file. See the spec, section 4.2, for what each field means. */
export async function readScreen(file, { signal = null } = {}) {
  const info = await probe(file);
  if (!info.picture || !info.width || !info.height) throw new MediaError('It has no picture.');
  const source = { width: info.width, height: info.height };
  const big = fitSide(source, Math.min(LETTER_SIDE, Math.max(source.width, source.height)));
  const scale = source.width / big.width;
  const bytes = big.width * big.height;
  const lettersVf = `scale=${big.width}:${big.height}:flags=area,format=gray`;

  if (info.still) {
    const frames = [];
    await eachFrame(['-i', file, '-frames:v', '1', '-vf', lettersVf, '-f', 'rawvideo', '-'], bytes, (frame) => frames.push(readFrame(frame, big.width, big.height)), { signal, timeoutMs: 60_000 });
    if (!frames.length) throw new MediaError('No picture came out of it.');
    return describe({ frames, step: 1, scale, motion: { change: [0], still: [], busy: [] } });
  }

  // A file written to a pipe (a browser's own recording) may not say how long it is: it is read to its end all the same.
  const seconds = info.seconds > 0 ? info.seconds : null;
  const step = seconds ? Math.max(1, Math.ceil(seconds / LETTER_FRAMES)) : 1;
  const small = fitSide(source, MOTION.side);
  const motion = activity({ ...small, fps: MOTION.fps, step });
  let moments = 0;
  const frames = [];
  // Two passes side by side: decoding a screen recording is cheap, and each pass keeps one frame at a time.
  const timeoutMs = 120_000 + (seconds ?? 2400) * 500;
  const input = ['-i', file, '-map', '0:V:0', '-an', '-sn', '-dn'];
  await Promise.all([
    eachFrame([...input, '-vf', `fps=${MOTION.fps},scale=${small.width}:${small.height}:flags=area,format=gray`, '-f', 'rawvideo', '-'], small.width * small.height, (frame) => {
      moments += 1;
      motion.push(frame);
    }, { signal, timeoutMs }),
    // `eof_action=pass` keeps the last part of a second, which the filter otherwise drops.
    eachFrame([...input, '-vf', `fps=1/${step}:eof_action=pass,${lettersVf}`, '-f', 'rawvideo', '-'], bytes, (frame) => frames.push(readFrame(frame, big.width, big.height)), { signal, timeoutMs }),
  ]);
  if (!frames.length) throw new MediaError('No picture came out of it.');
  return describe({ frames, step, scale, motion: motion.finish(seconds), seconds: seconds ?? moments / MOTION.fps });
}

/**
 * The widest view (a fraction of the recording's width) that still shows its
 * letters at `target` px on the canvas, `window` being where the view is drawn.
 * 1 when there is no text to keep readable. Sizes are `{ width, height }` in px.
 */
export function legibleWidth(letters, { source, window, target = 42 } = {}) {
  const sourceWidth = widthOf(source);
  const windowWidth = widthOf(window);
  if (!(letters > 0) || !(sourceWidth > 0) || !(windowWidth > 0) || !(target > 0)) return 1;
  // On the canvas a letter is letters × windowWidth / (view × sourceWidth) px tall.
  return Math.min(1, (letters * windowWidth) / (target * sourceWidth));
}

/**
 * A rough rectangle of a recording (fractions), tightened to the ink it
 * covers at second `at`: whole words of the text lines it is mostly over.
 * When there is no ink under it, the rectangle comes back as it was.
 * Either way rounded to 4 places.
 */
export async function snapToInk(file, at, rect, { signal = null } = {}) {
  const asked = roundRect(clampRect(rect), 4);
  const info = await probe(file);
  if (!info.picture || !info.width || !info.height) throw new MediaError('It has no picture.');
  const size = fitSide({ width: info.width, height: info.height }, Math.min(LETTER_SIDE, Math.max(info.width, info.height)));
  const vf = `scale=${size.width}:${size.height}:flags=area,format=gray`;
  let picture = null;
  const grab = (args) =>
    eachFrame([...args, '-f', 'rawvideo', '-'], size.width * size.height, (frame) => {
      picture = frame;
    }, { signal, timeoutMs: 60_000 });
  if (info.still) await grab(['-i', file, '-frames:v', '1', '-vf', vf]);
  else {
    const asks = Number(at);
    // The last frame stays on screen until the file ends, so a moment at or past the end means it.
    const moment = Math.max(0, Math.min(Number.isFinite(asks) ? asks : 0, info.seconds > 0 ? info.seconds - 0.001 : Infinity));
    // The frame on screen at that moment, though it began seconds before (a recording may write a frame only when
    // something changes): `noaccurate_seek` keeps the frames before the moment and a 1 ms grid takes the last of them.
    await grab(['-ss', moment.toFixed(3), '-noaccurate_seek', '-i', file, '-map', '0:V:0', '-frames:v', '1', '-vf', `fps=fps=1000:start_time=0:round=up,${vf}`]);
    // A picture that ends before the sound does: its last frame. A file of unknown length is not read to its end for it.
    if (!picture && info.seconds > 0) await grab(['-sseof', '-1', '-i', file, '-map', '0:V:0', '-vf', vf]);
  }
  if (!picture) return asked;
  return snapRect(picture, size.width, size.height, asked);
}

/**
 * What text lines of a frame say, read by ffmpeg's `ocr` filter (Tesseract), one string per line, '' for a line it
 * could not read. Only some builds of ffmpeg have the filter (`videoTools().ocr`): without it, null. The frame is the
 * one on screen at `at` (as snapToInk takes it), read at `size` (the size `lines` were found at); each line is cut
 * with a little room, doubled in size and made dark on light, which is what Tesseract reads best. One run of ffmpeg
 * for all of them, written to `dir`.
 */
export async function readLines(file, at, lines, { size, light = false, dir, signal = null } = {}) {
  const tools = await videoTools();
  if (!tools.ffmpeg || !tools.ocr) return null;
  if (!lines.length) return [];
  const info = await probe(file);
  const crop = (line) => {
    const x = Math.max(0, Math.floor(line.x) - 8);
    const y = Math.max(0, Math.floor(line.y) - 6);
    return `crop=${Math.min(size.width - x, Math.ceil(line.w) + 16)}:${Math.min(size.height - y, Math.ceil(line.h) + 12)}:${x}:${y}`;
  };
  const names = lines.map((_, index) => `ocr-${process.pid}-${Date.now()}-${index}.txt`);
  const parts = lines.map((line, index) => `[l${index}]${crop(line)},scale=iw*2:ih*2:flags=lanczos${light ? '' : ',negate'},ocr,metadata=print:file=${names[index]}[o${index}]`);
  // One frame: the one on screen at `at`, as greyFrame takes it (an exact seek, held off the very end).
  const graph = `[0:v]trim=end_frame=1,scale=${size.width}:${size.height}:flags=area,format=gray,split=${lines.length}${lines.map((_, index) => `[l${index}]`).join('')};${parts.join(';')}`;
  const seek = info.still ? [] : ['-ss', Math.max(0, Math.min(Number(at) || 0, (info.seconds || (Number(at) || 0) + 1) - 0.05)).toFixed(3)];
  try {
    await ffmpeg([...seek, '-i', file, '-filter_complex', graph, ...lines.flatMap((_, index) => ['-map', `[o${index}]`, '-frames:v', '1', '-f', 'null', '-'])], { signal, cwd: dir, timeoutMs: 60_000 });
    return names.map((name) => {
      try {
        return (/lavfi\.ocr\.text=([^\n]*)/.exec(readFileSync(join(dir, name), 'utf8'))?.[1] ?? '').trim();
      } catch {
        return '';
      }
    });
  } finally {
    for (const name of names) rmSync(join(dir, name), { force: true });
  }
}

// ---------------------------------------------------------------------------
// Pure parts: everything below works on arrays of bytes and numbers.

/**
 * The columns of one text line of a grey frame (`line` as textLines gives it), in px, each `[start, end)`: `words`,
 * its inked columns parted where a gap is as wide as a space of its letters (see spaceOf), as snapRect parts them, and
 * `runs`, parted at any gap at all (a letter, or a few that touch; a comma after a word is one of its own).
 */
export function columnsOf(gray, width, height, line, { ink = TEXT.ink } = {}) {
  const x0 = Math.max(0, Math.floor(line.x));
  const x1 = Math.min(width, Math.ceil(line.x + line.w));
  const y0 = Math.max(0, Math.floor(line.y));
  const y1 = Math.min(height, Math.ceil(line.y + line.h));
  const bg = backgroundOf(gray, width, x0, x1, y0, y1, 1);
  const inked = new Uint8Array(width);
  for (let x = x0; x < x1; x += 1) {
    for (let y = y0; y < y1 && !inked[x]; y += 1) {
      const d = gray[y * width + x] - bg;
      inked[x] = d > ink || d < -ink ? 1 : 0;
    }
  }
  const gaps = [];
  let last = -1;
  for (let x = x0; x < x1; x += 1) {
    if (!inked[x]) continue;
    if (last >= 0 && x - last > 1) gaps.push(x - last - 1);
    last = x;
  }
  const high = Number.isFinite(line.base) ? line.base - line.y + 1 : line.h;
  return { words: clustersOf(inked, spaceOf(gaps, high)), runs: clustersOf(inked, 1) };
}

/** The digits of a word ("1,922" and "1.922" are both 1922). */
const digitsOf = (text) => String(text ?? '').replace(/\D+/g, '');
/** A word as two readings of it are compared: no case, no accents, letters and digits only. */
const plainWord = (text) => String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Where a figure is written in text lines that were read (`lines`, each `{ x, y, w, h, words, runs, text }`: its box,
 * its columns from columnsOf, what readLines read in it), as a box in px: the words of the line read that are the
 * figure's digits, and the word after it when that is `unit` ("1,922 views"), without a comma or a full stop after
 * them when the ink shows it apart, with `room`: how far the nearest other ink is on the left and on the right (null
 * when there is none in the line). Only a line read as many words as its ink has is trusted, and only a word whose
 * width fits its letters; among several, the one nearest `near` (a point in px). Null when it is nowhere for sure: a
 * mark is never put on the wrong words.
 */
export function figureBox(lines, figure, { unit = null, near = null } = {}) {
  const wanted = digitsOf(figure);
  if (!wanted) return null;
  const found = [];
  for (const line of Array.isArray(lines) ? lines : []) {
    const read = String(line.text ?? '').split(/\s+/).filter(Boolean);
    const columns = Array.isArray(line.words) ? line.words : [];
    if (!read.length || read.length !== columns.length) continue;
    // The width of a letter in this line, so a word read where another one is written shows up.
    const letters = read.reduce((sum, word) => sum + word.length, 0);
    const inked = columns.reduce((sum, [start, end]) => sum + (end - start), 0);
    const each = inked / Math.max(1, letters);
    const fits = (at) => {
      const width = columns[at][1] - columns[at][0];
      return width >= 0.5 * each * read[at].length && width <= 1.8 * each * read[at].length;
    };
    // Where a word ends without the stop after it: its last run of ink, when that is a narrow one of its own.
    const endOf = (at) => {
      const [start, end] = columns[at];
      if (!/[,.;:!?]$/.test(read[at]) || !Array.isArray(line.runs)) return end;
      const inside = line.runs.filter(([from, to]) => from >= start && to <= end);
      const last = inside[inside.length - 1];
      return inside.length >= 2 && last[1] - last[0] <= 0.25 * line.h ? inside[inside.length - 2][1] : end;
    };
    read.forEach((word, at) => {
      if (digitsOf(word) !== wanted || !/^\D{0,2}\d[\d.,]*\D{0,3}$/.test(word) || !fits(at)) return;
      const next = at + 1 < read.length && unit && plainWord(read[at + 1]) === plainWord(unit) && fits(at + 1) ? at + 1 : at;
      const start = columns[at][0];
      const end = endOf(next);
      // How far the nearest other ink is on each side, so the box drawn around these words stays off it.
      const runs = Array.isArray(line.runs) ? line.runs : [];
      const before = runs.filter(([, to]) => to <= start).at(-1);
      const after = runs.find(([from]) => from >= end);
      found.push({ x: start, y: line.y, w: end - start, h: line.h, room: { left: before ? start - before[1] : null, right: after ? after[0] - end : null } });
    });
  }
  if (!found.length) return null;
  const centre = (box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
  const away = (box) => (near ? Math.hypot(centre(box).x - near.x, centre(box).y - near.y) : 0);
  return found.reduce((best, box) => (away(box) < away(best) ? box : best));
}

/** The middle value; the mean of the two middle ones for an even count. null for none. */
export function median(values) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((one, other) => one - other);
  if (!sorted.length) return null;
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Runs of consecutive entries above `above`, as `[start, end)` pairs. */
export function runsOf(values, above = 0) {
  const runs = [];
  let start = -1;
  for (let index = 0; index < values.length; index += 1) {
    if (values[index] > above) {
      if (start < 0) start = index;
    } else if (start >= 0) {
      runs.push([start, index]);
      start = -1;
    }
  }
  if (start >= 0) runs.push([start, values.length]);
  return runs;
}

/**
 * The span of a distribution of mass (say, how much changed in each column),
 * without the thinnest `trim` of it at each end: a cursor crossing the frame
 * does not stretch the box of where typing happened. `[start, end)` or null.
 */
export function spread(mass, trim = 0) {
  let total = 0;
  for (const value of mass) total += value;
  if (!(total > 0)) return null;
  const cut = total * trim;
  let low = 0;
  let dropped = 0;
  while (low < mass.length - 1 && dropped + mass[low] <= cut) dropped += mass[low++];
  let high = mass.length;
  dropped = 0;
  while (high > low + 1 && dropped + mass[high - 1] <= cut) dropped += mass[--high];
  return [low, high];
}

/** The most common grey of a box of the frame, in steps of 4 levels: the background behind text. */
export function backgroundOf(gray, width, x0, x1, y0, y1, every = 2) {
  const counts = new Uint32Array(64);
  for (let y = y0; y < y1; y += every) {
    const row = y * width;
    for (let x = x0; x < x1; x += every) counts[gray[row + x] >> 2] += 1;
  }
  let best = 0;
  for (let bin = 1; bin < 64; bin += 1) if (counts[bin] > counts[best]) best = bin;
  return best * 4 + 2;
}

export const TEXT = {
  ink: 48, // a pixel this far from its background is ink (the prototype's value, right for interface text)
  strip: 240, // text is looked for in vertical strips about this wide, so side-by-side columns stay apart
  tile: 135, // and the background is taken per piece of a strip this tall, so panels of another colour work
  least: 6, // a line of text is at least this tall, in px of the frame read,
  most: 120, // and at most this tall: anything taller is a picture or a panel
  dense: 0.5, // more ink than this in the box of a run is a filled shape, not letters
  full: 0.8, // a column with ink in this share of a run's rows is a border, a caret or a filled shape,
  boxed: 2.2, // in a run more than this many times as tall as its small letters (a line alone is under 2),
  stem: 0.35, // or side by side over more than this share of the run's height: thicker than any letter's stem
  parts: 3, // a line has at least this many separate marks in it
  wide: 2.5, // and is at least this many times as wide as it is tall: a word of four letters
  flat: 16, // a pixel this close to the background behind a line is background,
  crisp: 0.8, // and type has at most this many pixels between background and ink for each pixel of ink,
  plain: 0.8, // on a background this share plain just above and below it: fabric, hair and shelves fail both
  rise: 1.3, // the full height of type (ascender to descender) for its height above the line, in any common font
};

/**
 * The lines of text in one grey frame, as `{ x, y, w, h, base }` in px (`base`
 * is the row the letters stand on). Found as runs of inked rows inside
 * vertical strips, cut where a gap is wider than the letters are tall, then
 * joined with the piece of the next strip that continues them, so a line runs
 * from its tallest letter to its lowest descender even when one strip of it
 * has neither.
 */
export function textLines(gray, width, height, options = {}) {
  const o = { ...TEXT, ...options };
  const strips = Math.max(1, Math.round(width / o.strip));
  const tiles = Math.max(1, Math.round(height / o.tile));
  const back = new Uint8Array(height);
  const count = new Uint32Array(height);
  const lines = [];
  let open = [];
  for (let strip = 0; strip < strips; strip += 1) {
    const x0 = Math.round((strip * width) / strips);
    const x1 = Math.round(((strip + 1) * width) / strips);
    for (let tile = 0; tile < tiles; tile += 1) {
      const y0 = Math.round((tile * height) / tiles);
      const y1 = Math.round(((tile + 1) * height) / tiles);
      back.fill(backgroundOf(gray, width, x0, x1, y0, y1), y0, y1);
    }
    for (let y = 0; y < height; y += 1) {
      const bg = back[y];
      const row = y * width;
      let n = 0;
      for (let x = x0; x < x1; x += 1) {
        const d = gray[row + x] - bg;
        if (d > o.ink || d < -o.ink) n += 1;
      }
      count[y] = n;
    }
    const pieces = [];
    // A stray dot is not a line: a row needs two ink pixels.
    for (const [top, bottom] of runsOf(count, 1)) pieces.push(...piecesOf(gray, width, back, top, bottom, x0, x1, o));
    const next = [];
    for (const piece of pieces) {
      const tall = piece.bottom - piece.top;
      let best = null;
      let bestOverlap = 0;
      for (const line of open) {
        if (line.strip === strip) continue;
        const lastTall = line.lastBottom - line.lastTop;
        const overlap = Math.min(line.lastBottom, piece.bottom) - Math.max(line.lastTop, piece.top);
        // Same height and no wider gap than a letter is tall: the same line going on.
        if (overlap >= 0.5 * Math.min(lastTall, tall) && piece.left - line.right <= Math.max(lastTall, tall) && overlap > bestOverlap) {
          best = line;
          bestOverlap = overlap;
        }
      }
      if (best) {
        const top = Math.min(best.top, piece.top);
        const profile = new Array(Math.max(best.bottom, piece.bottom) - top).fill(0);
        best.profile.forEach((value, at) => (profile[best.top - top + at] += value));
        piece.profile.forEach((value, at) => (profile[piece.top - top + at] += value));
        Object.assign(best, { top, bottom: top + profile.length, right: piece.right, parts: best.parts + piece.parts, profile, lastTop: piece.top, lastBottom: piece.bottom, strip });
      } else {
        best = { ...piece, lastTop: piece.top, lastBottom: piece.bottom, strip };
        lines.push(best);
      }
      next.push(best);
    }
    open = next;
  }
  const found = [];
  for (const line of lines) {
    // Letters reach a little above and below their core and no further: what is beyond (the
    // border of the box the line sits in, a cursor, an icon) is cut off.
    const [start, end] = coreOf(line.profile);
    const small = end - start;
    let top = Math.max(0, start - Math.ceil(0.8 * small));
    let bottom = Math.min(line.profile.length, end + Math.ceil(0.6 * small));
    while (top < start && !line.profile[top]) top += 1;
    while (bottom > end && !line.profile[bottom - 1]) bottom -= 1;
    const tall = bottom - top;
    // `xh`: the height of the small letters (the core), the size a phone reader goes by (notes I7 4).
    const box = { x: line.left, y: line.top + top, w: line.right - line.left, h: tall, base: line.top + end - 1, xh: small };
    // A line cut by the top or the bottom of the frame has lost part of its height.
    if (box.y <= 0 || box.y + box.h >= height) continue;
    if (tall < o.least || tall > o.most || line.parts < o.parts || box.w < o.wide * tall) continue;
    if (!typeset(gray, width, height, box, o)) continue;
    found.push(box);
  }
  return found;
}

/**
 * Whether a line found by its marks looks typeset: its pixels are background
 * or ink with few in between (letters are drawn crisp on a flat colour), and
 * the rows just above and below it are plain. A shirt, a shelf, hair or an eye
 * make rows of marks too, but on a background of every shade.
 */
function typeset(gray, width, height, box, o) {
  const margin = Math.max(2, Math.round(box.h / 4));
  const y0 = Math.max(0, box.y - margin);
  const y1 = Math.min(height, box.y + box.h + margin);
  const bg = backgroundOf(gray, width, box.x, box.x + box.w, y0, y1, 1);
  let ink = 0;
  let between = 0;
  let edge = 0;
  let plain = 0;
  for (let y = y0; y < y1; y += 1) {
    const inside = y >= box.y && y < box.y + box.h;
    const row = y * width;
    for (let x = box.x; x < box.x + box.w; x += 1) {
      const d = Math.abs(gray[row + x] - bg);
      if (inside) {
        if (d > o.ink) ink += 1;
        else if (d > o.flat) between += 1;
      } else {
        edge += 1;
        if (d <= o.flat) plain += 1;
      }
    }
  }
  return ink > 0 && between <= o.crisp * ink && plain >= o.plain * edge;
}

/**
 * The pieces of text inside one run of inked rows of a strip. When the run is
 * taller than a line of its letters can be, columns inked over most of it (the
 * side of an input box, a caret, a sidebar's edge) are left out, so a box
 * around a line does not make its letters look tall; in a line alone those
 * columns are the stems of H, l or d and stay. Then what is left is cut where
 * a gap is wider than the run is tall, so a sidebar and the text beside it are
 * not taken for one line.
 */
function piecesOf(gray, width, back, top, bottom, x0, x1, o) {
  const tall = bottom - top;
  if (tall < o.least) return [];
  const span = x1 - x0;
  const columns = new Uint32Array(span);
  const profile = new Array(tall).fill(0);
  for (let y = top; y < bottom; y += 1) {
    const bg = back[y];
    const row = y * width;
    for (let x = x0; x < x1; x += 1) {
      const d = gray[row + x] - bg;
      if (d > o.ink || d < -o.ink) {
        columns[x - x0] += 1;
        profile[y - top] += 1;
      }
    }
  }
  const [start, end] = coreOf(profile);
  const boxed = tall > o.boxed * (end - start);
  const keep = new Uint8Array(span);
  for (let index = 0; index < span; index += 1) keep[index] = columns[index] > 0 && columns[index] < o.full * tall ? 1 : 0;
  // A stem is thin: full columns side by side over more than a third of the height are a filled shape and always go.
  for (const [from, to] of clustersOf(keep.map((kept, index) => (columns[index] > 0 && !kept ? 1 : 0)), 1)) {
    if (!boxed && to - from <= Math.ceil(o.stem * tall)) keep.fill(1, from, to);
  }
  const isInk = (x, y) => {
    if (!keep[x - x0]) return false;
    const d = gray[y * width + x] - back[y];
    return d > o.ink || d < -o.ink;
  };
  const found = [];
  const rows = new Uint32Array(tall);
  for (const [c0, c1] of clustersOf(keep, Math.max(o.least, tall))) {
    rows.fill(0);
    for (let y = top; y < bottom; y += 1) for (let x = x0 + c0; x < x0 + c1; x += 1) if (isInk(x, y)) rows[y - top] += 1;
    for (const [start, end] of runsOf(rows, 0)) {
      const high = end - start;
      if (high < o.least || high > o.most) continue;
      let first = Infinity;
      let last = -1;
      let total = 0;
      for (let y = top + start; y < top + end; y += 1) {
        for (let x = x0 + c0; x < x0 + c1; x += 1) {
          if (!isInk(x, y)) continue;
          total += 1;
          if (x < first) first = x;
          if (x > last) last = x;
        }
      }
      // Only a wide piece can be told for a filled shape: a single bold letter cut off by the strip's edge is dense too.
      if (last < 0 || (last - first + 1 > high && total > o.dense * (last - first + 1) * high)) continue;
      let parts = 0;
      let inside = false;
      for (let x = first; x <= last; x += 1) {
        let any = false;
        for (let y = top + start; y < top + end && !any; y += 1) any = isInk(x, y);
        if (any && !inside) parts += 1;
        inside = any;
      }
      found.push({ top: top + start, bottom: top + end, left: first, right: last + 1, parts, profile: Array.from(rows.subarray(start, end)) });
    }
  }
  return found;
}

/** Runs of set entries joined across gaps narrower than `gap`, as `[start, end)` pairs. */
export function clustersOf(flags, gap) {
  const clusters = [];
  let start = -1;
  let last = -1;
  for (let index = 0; index < flags.length; index += 1) {
    if (!flags[index]) continue;
    if (start < 0) start = index;
    else if (index - last - 1 >= gap) {
      clusters.push([start, last + 1]);
      start = index;
    }
    last = index;
  }
  if (start >= 0) clusters.push([start, last + 1]);
  return clusters;
}

/**
 * The core of a line from how much ink each of its rows holds: the longest
 * run of rows with at least a third of what its fullest rows hold (taken
 * near the top, not at it, so an underline or a border row does not set the
 * bar). Its first row is the top of the small letters and its last the row
 * they stand on; above are ascenders and capitals, below descenders. `[start, end)`.
 */
export function coreOf(profile) {
  const sorted = [...profile].sort((one, other) => one - other);
  const level = Math.max(1, 0.35 * (sorted[Math.floor(0.9 * (sorted.length - 1))] ?? 0));
  let best = [0, profile.length];
  let longest = 0;
  for (const [start, end] of runsOf(profile.map((value) => (value >= level ? 1 : 0)), 0)) {
    if (end - start > longest) {
      best = [start, end];
      longest = end - start;
    }
  }
  return best;
}

/**
 * How tall the letters of each line are, from the top of the tallest to the
 * bottom of the lowest: the size a reader means by "small text". Whether a
 * line happens to hold a g, p or y must not change it, so it is worked out
 * from the height above the line the letters stand on, which every line of
 * words has (capitals, ascenders, the dot of an i), times `TEXT.rise`.
 */
export function letterHeights(lines) {
  return lines.map((line) => {
    const high = line.base + 1 - line.y;
    return high >= TEXT.least && high <= line.h ? Math.round(high * TEXT.rise) : line.h;
  });
}

/** What one frame read for letters gives: its lines with their letter height, and its background. */
export function readFrame(gray, width, height) {
  const lines = textLines(gray, width, height);
  const heights = letterHeights(lines);
  return { lines: lines.map(({ x, y, w, h }, at) => ({ x, y, w, h, letters: heights[at] })), background: backgroundOf(gray, width, 0, width, 0, height, 4) };
}

/**
 * The letter heights each frame can be trusted for. Hair, fabric or foliage
 * can pass for a line or two, never for a page: a frame counts when three of
 * its lines agree in size, or for the lines that stay put from the frame
 * before or after it (a sign, a caption, a title card).
 */
export function trustedHeights(frames) {
  const same = (one, other) =>
    Math.abs(one.y - other.y) <= 0.3 * one.h && Math.abs(one.h - other.h) <= 0.2 * one.h && Math.min(one.x + one.w, other.x + other.w) > Math.max(one.x, other.x);
  return frames.map((frame, at) => {
    const heights = frame.lines.map((line) => line.letters);
    const middle = median(heights);
    if (heights.filter((value) => value >= 0.75 * middle && value <= 1.33 * middle).length >= 3) return heights;
    const around = [frames[at - 1], frames[at + 1]].filter(Boolean).flatMap((other) => other.lines);
    return frame.lines.filter((line) => around.some((other) => same(line, other))).map((line) => line.letters);
  });
}

/**
 * Follows the activity of a recording frame by frame (small grey frames at
 * `fps`). A stretch is still while every frame stays within a few pixels of
 * its first one, so a blinking caret or a cursor twitch does not break it but
 * slow typing does. `push(frame)` for each frame, then `finish(seconds)` gives
 * `{ change: [per `step` seconds, 0 to 1], still: [{ from, to }], busy: [{ from, to, box }] }`.
 * Change is measured against the frame a second (and a stretch) began on as
 * well as the frame before, so a fade, too slow to show between two frames, counts.
 */
export function activity({ width, height, fps = 10, step = 1, threshold = 16, quiet = 0.0005, still = 0.7, trim = 0.02 }) {
  const size = width * height;
  const least = Math.max(1, Math.round(quiet * size));
  const seen = new Uint8Array(size);
  const pair = new Float64Array(width + height);
  const away = new Float64Array(width + height);
  const open = new Float64Array(width + height);
  const pending = new Float64Array(width + height);
  const change = [];
  const stills = [];
  const busy = [];
  let seenCount = 0;
  let bucket = 0;
  let index = -1;
  let previous = null;
  let reference = null;
  // The frame on screen when the current second began.
  let opening = null;
  let start = 0;
  let busyFrom = null;
  const time = (frame) => frame / fps;

  const closeBusy = (to) => {
    const box = boxOf(open, width, height, trim);
    if (busyFrom !== null && box && to > busyFrom) busy.push({ from: busyFrom, to, box });
    open.fill(0);
    busyFrom = null;
  };
  const isStill = (from, to) => to - from >= still - 1e-9;

  function push(frame) {
    index += 1;
    if (index === 0) {
      previous = frame;
      reference = frame;
      opening = frame;
      return;
    }
    // The change between two frames counts for the second it mostly happened in.
    const into = Math.floor((index - 0.5) / fps / step);
    for (; bucket < into; bucket += 1) {
      change[bucket] = seenCount / size;
      seen.fill(0);
      seenCount = 0;
      opening = previous;
    }
    pair.fill(0);
    away.fill(0);
    let drift = 0;
    let jump = 0;
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const at = row + x;
        const value = frame[at];
        const moved = value - previous[at];
        const since = value - opening[at];
        if (moved > threshold || moved < -threshold) {
          pair[x] += 1;
          pair[width + y] += 1;
          jump += 1;
        }
        if ((moved > threshold || moved < -threshold || since > threshold || since < -threshold) && !seen[at]) {
          seen[at] = 1;
          seenCount += 1;
        }
        const off = value - reference[at];
        if (off > threshold || off < -threshold) {
          drift += 1;
          away[x] += 1;
          away[width + y] += 1;
        }
      }
    }
    if (drift < least) {
      // Still within a few pixels of where this stretch began: wait to see how long it lasts.
      add(pending, pair);
    } else {
      // A still runs from its first frame to the last one that looks the same; what follows is busy.
      if (isStill(time(start), time(index - 1))) {
        closeBusy(time(start));
        stills.push({ from: time(start), to: time(index - 1) });
        busyFrom = time(index - 1);
      } else {
        if (busyFrom === null) busyFrom = time(index - 1);
        add(open, pending);
      }
      pending.fill(0);
      // What broke it: the jump from the frame before or, when it crept in (a fade), where the picture left the stretch's first frame.
      add(open, jump >= least ? pair : away);
      reference = frame;
      start = index;
    }
    previous = frame;
  }

  function finish(seconds) {
    // Without a length, the last frame stays on screen for one frame.
    const end = Number.isFinite(seconds) && seconds > 0 ? seconds : Math.max(0, time(index + 1));
    const buckets = Math.max(1, Math.ceil(end / step - 1e-9));
    for (; bucket < buckets; bucket += 1) {
      change[bucket] = seenCount / size;
      seen.fill(0);
      seenCount = 0;
    }
    if (index >= 0) {
      // The last frame stays on screen until the file ends.
      if (isStill(time(start), end)) {
        closeBusy(time(start));
        stills.push({ from: time(start), to: end });
      } else {
        add(open, pending);
        closeBusy(end);
      }
    }
    return { change: change.slice(0, buckets), still: stills, busy };
  }

  return { push, finish };
}

function add(into, from) {
  for (let index = 0; index < into.length; index += 1) into[index] += from[index];
}

/** Where the changes of a stretch were, as a box in fractions of the frame, from columns then rows of `mass`. */
function boxOf(mass, width, height, trim) {
  const across = spread(mass.subarray(0, width), trim);
  const down = spread(mass.subarray(width), trim);
  if (!across || !down) return null;
  return { x: across[0] / width, y: down[0] / height, w: (across[1] - across[0]) / width, h: (down[1] - down[0]) / height };
}

/**
 * Puts the frames read for letters and the activity together into the
 * reading: letters in px of the file (`scale` file px per px read), times in
 * seconds, boxes in fractions, rounded so the index stays short.
 */
export function describe({ frames, step = 1, scale = 1, motion, seconds = null }) {
  const trusted = trustedHeights(frames);
  const letters = (heights) => (heights.length ? Math.round(median(heights) * scale) : null);
  const per_second = frames
    .map((frame, at) => ({ at: at * step, letters: letters(trusted[at]), change: round(motion.change[at] ?? 0, 3) }))
    .filter((entry) => seconds === null || entry.at < seconds);
  const all = trusted.flat();
  return {
    version: READER,
    letters: letters(all),
    per_second,
    still: motion.still.map(({ from, to }) => ({ from: round(from, 1), to: round(to, 1) })),
    busy: motion.busy.map(({ from, to, box }) => ({ from: round(from, 1), to: round(to, 1), box: roundRect(box, 3) })),
    light: median(frames.map((frame) => frame.background)) >= 128,
  };
}

// Word spaces (see `spaceOf`), in times the height letters stand above their line.
const SPACE = { least: 0.25, most: 1.2, jump: 1.75, otherwise: 0.4 };

/**
 * The pure half of `snapToInk`: the text lines the rectangle is mostly over
 * (found in its own columns, a little above and below it), then the words of
 * those lines it is mostly over. A rectangle with no area, or over no ink,
 * comes back as it was. Either way rounded to 4 places.
 */
export function snapRect(gray, width, height, rect, { ink = TEXT.ink } = {}) {
  const asked = roundRect(clampRect(rect), 4);
  if (!(asked.w > 0) || !(asked.h > 0)) return asked;
  const rx0 = Math.min(width - 1, Math.floor(asked.x * width));
  const rx1 = Math.max(rx0 + 1, Math.min(width, Math.ceil((asked.x + asked.w) * width)));
  const ry0 = Math.min(height - 1, Math.floor(asked.y * height));
  const ry1 = Math.max(ry0 + 1, Math.min(height, Math.ceil((asked.y + asked.h) * height)));
  const reach = Math.max(ry1 - ry0, Math.round(0.05 * height));
  const bg = backgroundOf(gray, width, Math.max(0, rx0 - reach), Math.min(width, rx1 + reach), Math.max(0, ry0 - reach), Math.min(height, ry1 + reach), 1);
  const isInk = (x, y) => {
    const d = gray[y * width + x] - bg;
    return d > ink || d < -ink;
  };

  const sy0 = Math.max(0, ry0 - reach);
  const sy1 = Math.min(height, ry1 + reach);
  const rows = new Uint32Array(sy1 - sy0);
  for (let y = sy0; y < sy1; y += 1) for (let x = rx0; x < rx1; x += 1) if (isInk(x, y)) rows[y - sy0] += 1;
  // A thin run inked across the whole rectangle is a rule or the border of a field around the words, not a line nor a
  // mark of one (an underline, a dot): joined to the line, it would snap the mark to the field's outline.
  const rule = ([start, end]) => end - start <= Math.max(2, 0.1 * (ry1 - ry0)) && Math.max(...rows.subarray(start, end)) >= 0.9 * (rx1 - rx0);
  const lines = joinMarks(runsOf(rows, 0).filter((run) => !rule(run))).map(([start, end]) => [sy0 + start, sy0 + end]);
  const lineOverlap = ([top, bottom]) => Math.max(0, Math.min(bottom, ry1) - Math.max(top, ry0));
  let kept = lines.filter((line) => lineOverlap(line) >= 0.5 * (line[1] - line[0]));
  if (!kept.length) {
    const best = lines.reduce((one, other) => (lineOverlap(other) > (one ? lineOverlap(one) : 0) ? other : one), null);
    if (!best) return asked;
    kept = [best];
  }
  const top = Math.min(...kept.map((line) => line[0]));
  const bottom = Math.max(...kept.map((line) => line[1]));
  const tall = median(kept.map((line) => line[1] - line[0]));

  // Words: columns with ink across those lines, parted where a gap is as wide as a space of these letters. The
  // space is measured near the rectangle, where the line is; a word it touches is followed to its ends however long.
  const inked = new Uint8Array(width);
  for (let x = 0; x < width; x += 1) for (let y = top; y < bottom && !inked[x]; y += 1) inked[x] = isInk(x, y) ? 1 : 0;
  const wx0 = Math.max(0, rx0 - Math.ceil(4 * tall));
  const wx1 = Math.min(width, rx1 + Math.ceil(4 * tall));
  const gaps = [];
  let last = -1;
  for (let x = wx0; x < wx1; x += 1) {
    if (!inked[x]) continue;
    if (last >= 0 && x - last > 1) gaps.push(x - last - 1);
    last = x;
  }
  const high = median(kept.map(([start, end]) => {
    const profile = [];
    for (let y = start; y < end; y += 1) {
      let n = 0;
      for (let x = wx0; x < wx1; x += 1) if (isInk(x, y)) n += 1;
      profile.push(n);
    }
    return coreOf(profile)[1];
  }));
  const words = clustersOf(inked, spaceOf(gaps, high));
  const wordOverlap = ([start, end]) => Math.max(0, Math.min(end, rx1) - Math.max(start, rx0));
  let inside = words.filter((word) => wordOverlap(word) >= 0.5 * (word[1] - word[0]));
  if (!inside.length) {
    const best = words.reduce((one, other) => (wordOverlap(other) > (one ? wordOverlap(one) : 0) ? other : one), null);
    if (!best) return asked;
    inside = [best];
  }
  const x0 = Math.min(...inside.map((word) => word[0]));
  const x1 = Math.max(...inside.map((word) => word[1]));
  return roundRect({ x: x0 / width, y: top / height, w: (x1 - x0) / width, h: (bottom - top) / height }, 4);
}

/**
 * Runs of inked rows (`[start, end)` pairs, top to bottom) taken as lines: a
 * run under half as tall as the run beside it and nearer to it than half that
 * run's height (the dots of i and j, an accent, an underline) is part of that
 * run's line, not a line of its own.
 */
export function joinMarks(runs) {
  const tall = ([start, end]) => end - start;
  const owner = runs.map((run, at) => {
    let best = -1;
    let bestGap = Infinity;
    for (const other of [at - 1, at + 1]) {
      const near = runs[other];
      if (!near || tall(run) >= 0.5 * tall(near)) continue;
      const gap = other < at ? run[0] - near[1] : near[0] - run[1];
      if (gap <= 0.5 * tall(near) && gap < bestGap) {
        best = other;
        bestGap = gap;
      }
    }
    return best;
  });
  // Each step goes to a run more than twice as tall, so this ends.
  const head = (at) => (owner[at] < 0 ? at : head(owner[at]));
  const lines = new Map();
  runs.forEach((run, at) => {
    const line = lines.get(head(at));
    if (line) {
      line[0] = Math.min(line[0], run[0]);
      line[1] = Math.max(line[1], run[1]);
    } else lines.set(head(at), [run[0], run[1]]);
  });
  return [...lines.values()].sort((one, other) => one[0] - other[0]);
}

/**
 * The narrowest gap that parts two words of a line, from the widths of the
 * gaps between its inked columns and how tall its letters stand above the
 * line (`high`, px). It is the first gap size well apart from the next
 * smaller one, looked for from a quarter of `high` (letters of proportional
 * type stand closer) to 1.2 times it (a space of monospaced type): the wider
 * gap between two columns of a page does not get in the way. Measured on 13
 * fonts from 11 to 34 px; with no clear step, 0.4 times `high`.
 */
export function spaceOf(gaps, high) {
  const size = high > 0 ? high : 1;
  const least = Math.max(3, Math.ceil(SPACE.least * size));
  const most = Math.max(least, Math.ceil(SPACE.most * size));
  const sizes = [...new Set(gaps)].sort((one, other) => one - other);
  for (let at = 1; at < sizes.length; at += 1) {
    if (sizes[at] >= least && sizes[at] <= most && sizes[at] >= SPACE.jump * sizes[at - 1]) return sizes[at];
  }
  return Math.max(least, Math.ceil(SPACE.otherwise * size));
}

// ---------------------------------------------------------------------------

/** `{ width, height }` scaled so the long side is `side`, whole pixels, never under 1. */
function fitSide({ width, height }, side) {
  const factor = side / Math.max(width, height);
  return { width: Math.max(1, Math.round(width * factor)), height: Math.max(1, Math.round(height * factor)) };
}

const widthOf = (size) => Number(size?.width ?? size?.w);

const round = (value, places) => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

function roundRect(box, places) {
  return { x: round(box.x, places), y: round(box.y, places), w: round(box.w, places), h: round(box.h, places) };
}

function clampRect(rect) {
  const part = (value, fallback) => (Number.isFinite(Number(value)) ? Math.min(1, Math.max(0, Number(value))) : fallback);
  const x = part(rect?.x, 0);
  const y = part(rect?.y, 0);
  return { x, y, w: Math.min(1 - x, part(rect?.w, 1)), h: Math.min(1 - y, part(rect?.h, 1)) };
}

/**
 * Runs ffmpeg and hands each raw frame of `bytes` bytes to `each` as it
 * arrives, so nothing but the frame in hand is kept. Every frame is a fresh
 * buffer: `each` may hold on to it.
 */
async function eachFrame(args, bytes, each, { signal = null, timeoutMs = 120_000 } = {}) {
  const tools = await videoTools();
  if (!tools.ffmpeg) throw new MediaError('ffmpeg is not installed.');
  if (signal?.aborted) throw signal.reason ?? new MediaError('Stopped.');
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(tools.ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      reject(new MediaError(`Could not start ffmpeg: ${error.message}`));
      return;
    }
    let frame = Buffer.allocUnsafe(bytes);
    let filled = 0;
    let failure = null;
    let err = '';
    child.stdout.on('data', (chunk) => {
      let offset = 0;
      while (offset < chunk.length && !failure) {
        const take = Math.min(bytes - filled, chunk.length - offset);
        chunk.copy(frame, filled, offset, offset + take);
        filled += take;
        offset += take;
        if (filled === bytes) {
          const done = frame;
          frame = Buffer.allocUnsafe(bytes);
          filled = 0;
          try {
            each(done);
          } catch (error) {
            failure = error;
            child.kill('SIGKILL');
          }
        }
      }
    });
    child.stderr.on('data', (chunk) => {
      err = (err + chunk).slice(-2000);
    });
    const timer = setTimeout(() => {
      failure = failure ?? new MediaError('Reading the picture took too long.');
      child.kill('SIGKILL');
    }, timeoutMs);
    const abort = () => child.kill('SIGKILL');
    signal?.addEventListener('abort', abort, { once: true });
    child.on('error', (error) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      reject(new MediaError(`Could not start ffmpeg: ${error.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) reject(signal.reason ?? new MediaError('Stopped.'));
      else if (failure) reject(failure);
      else if (code !== 0) reject(new MediaError(err.trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' ').slice(0, 300) || `ffmpeg stopped with code ${code}.`));
      else resolve();
    });
  });
}
