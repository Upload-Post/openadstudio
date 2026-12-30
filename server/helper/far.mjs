import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';

import { ffmpeg, pictureFacts } from '../media.mjs';
import { UserError } from '../workspace.mjs';
import { settle } from './client.mjs';
import { placeIn } from './mirror.mjs';

/**
 * For an agent that has no disk in common with whatever draws (docs/web.md, "The workshop"): it lives on the web, or on a
 * computer where nothing of ours is installed. It reads and writes the files of its work by asking, and the pictures come
 * to it in the answer.
 *
 * What it may write is what the brief says it writes, and nothing it names is ever outside the folder of its work.
 */

/** The most of a text an agent is given at once, in characters, and the most a file may have. */
const PIECE = 17_000;
const MOST = 900_000;
/** The pictures of one answer: how many, how wide, and what they may weigh, all of them and one alone. `pixels`: the most one may have to be opened at all, whatever its file weighs: each takes some bytes of memory. */
export const PICTURES = { most: 4, side: 1800, bytes: 700_000, one: 400_000, pixels: 40_000_000 };
/** The most ads that one search writes, some more than OpenAdStudio takes of one (cloud/jobs.mjs). */
const ADS = 100;

const isPicture = (path) => /\.(?:jpe?g|png|webp)$/i.test(path);
const isText = (path) => /\.(?:json|md|txt)$/i.test(path);

/** A path as an agent may write it: from the folder of its work, also when it copied the whole of one it was told. */
const plainPath = (path) => String(path ?? '').trim().replaceAll('\\', '/').replace(/^(?:\.?\/)+/, '');

/** Where a file of the work is, for reading it: never outside its folder. */
function placeOf(root, path) {
  try {
    return placeIn(root, plainPath(path));
  } catch {
    throw new UserError(`“${String(path).slice(0, 120)}” is no file of this work. Say its path as the brief does, like creative/plan.json.`);
  }
}

/** Whether the work writes `path`: one of its names, or one of the ads of `ads/*.json`. */
const writes = (names, path) => names.some((name) => (name.endsWith('/*.json') ? path.startsWith(name.slice(0, -'*.json'.length)) && /^[a-z0-9-]{1,80}\.json$/.test(path.slice(name.length - '*.json'.length)) : name === path));

/** The same, for writing it. */
function placeToWrite({ root, names }, path) {
  const plain = plainPath(path);
  if (!writes(names, plain)) throw new UserError(`This work writes ${names.join(', ') || 'nothing'}, and no other file. Everything else in its folder is only for reading.`);
  const file = placeIn(root, plain);
  if (plain.startsWith('ads/') && !existsSync(file) && existsSync(dirname(file)) && readdirSync(dirname(file)).length >= ADS) throw new UserError(`There are ${ADS} ads in this work already, which is more than are needed. Keep the strongest ones.`);
  return { plain, file };
}

/**
 * A text of the work, or as much of it from line `from` as fits in an answer: `{ text }`. It says which lines they are and
 * how to go on. A line longer than all that fits is given in parts, by its characters.
 */
export function readText(root, path, from = 1, { most = PIECE, how = (line) => `from ${line}` } = {}) {
  const plain = plainPath(path);
  const file = placeOf(root, plain);
  if (!existsSync(file) || !statSync(file).isFile()) throw new UserError(`There is no ${plain} in this work yet.`);
  if (!isText(plain)) throw new UserError(`${plain} is not a text. ${/\.mp4$/i.test(plain) ? 'A video cannot be read here: its frames can, as pictures.' : ''}`.trim());
  const lines = readFileSync(file, 'utf8').split('\n');
  const first = Math.min(Math.max(1, Math.trunc(from) || 1), lines.length);
  let size = 0;
  let last = first - 1;
  while (last < lines.length && (size + lines[last].length + 1 <= most || last === first - 1)) {
    size += lines[last].length + 1;
    last += 1;
  }
  const said = lines.slice(first - 1, last).join('\n');
  const text = said.length > most ? `${said.slice(0, most)}\n(This line is too long to be given whole: it has ${said.length} characters.)` : said;
  const whole = first === 1 && last === lines.length;
  return whole ? text : `${plain}, lines ${first} to ${last} of ${lines.length}.${last < lines.length ? ` There is more: read it again ${how(last + 1)}.` : ' That is the end of it.'}\n\n${text}`;
}

/** Writes a text of the work, whole or, with `add`, after what it has already. Answers its lines. */
export async function writeText(work, path, text, { add = false } = {}) {
  const { plain, file } = placeToWrite(work, path);
  if (typeof text !== 'string') throw new UserError('Say text: what the file has to say.');
  const before = add && existsSync(file) ? readFileSync(file, 'utf8') : '';
  await put(file, before + text, plain);
  return { path: plain, lines: (before + text).split('\n').length };
}

/** Changes a part of a text that is there once, word for word. */
export async function editText(work, path, old, now) {
  const { plain, file } = placeToWrite(work, path);
  if (!existsSync(file)) throw new UserError(`There is no ${plain} yet. Write it first.`);
  if (typeof old !== 'string' || !old) throw new UserError('Say old: the part to change, word for word as it is in the file.');
  if (typeof now !== 'string') throw new UserError('Say new: what goes in its place. Leave it empty to take that part away.');
  const text = readFileSync(file, 'utf8');
  const at = text.indexOf(old);
  if (at < 0) throw new UserError(`That is not in ${plain}, word for word. Read it again and copy it as it is, with its spaces.`);
  if (text.indexOf(old, at + 1) >= 0) throw new UserError(`That is in ${plain} more than once. Give a longer part, with what is before or after it, so there is only one.`);
  await put(file, text.slice(0, at) + now + text.slice(at + old.length), plain);
  return { path: plain, line: text.slice(0, at).split('\n').length };
}

async function put(file, text, plain) {
  if (Buffer.byteLength(text) > MOST) throw new UserError(`${plain} would have more than ${Math.round(MOST / 1000)} KB, which is more than it can.`);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const part = `${file}.${process.pid}.part`;
  writeFileSync(part, text, { mode: 0o600 });
  await settle(part, file);
}

/** The last picture that was asked for. They are opened one at a time: a large one takes a hundred MB while it is made small. */
let opened = Promise.resolve();

/** A picture as an agent is given it: a JPG no wider than it can use. Null for one that is not there or cannot be read. */
export async function pictureOf(root, path, { side = PICTURES.side, most = PICTURES.one, signal = null } = {}) {
  const file = placeOf(root, path);
  if (!isPicture(plainPath(path)) || !existsSync(file)) return null;
  const facts = pictureFacts(readFileSync(file));
  if (!facts || facts.width * facts.height > PICTURES.pixels) return null;
  const made = opened.then(() => (signal?.throwIfAborted(), madeSmall(file, { side, most, signal })));
  opened = made.catch(() => {});
  return made;
}

async function madeSmall(file, { side, most, signal }) {
  const to = `${file}.${process.pid}.seen.jpg`;
  // A sheet of many frames weighs more than an answer can: smaller until it fits.
  for (const [width, quality] of [[side, 4], [side, 9], [Math.round(side * 0.7), 9], [Math.round(side * 0.5), 14]]) {
    await ffmpeg(['-i', file, '-vf', `scale='min(${width},iw)':'min(${width},ih)':force_original_aspect_ratio=decrease`, '-frames:v', '1', '-q:v', String(quality), '-update', '1', to], { signal, timeoutMs: 30_000 });
    const bytes = readFileSync(to);
    if (bytes.length <= most) return { type: 'image', data: bytes.toString('base64'), mimeType: 'image/jpeg' };
  }
  return null;
}

/** The whole path of the folder of a work, taken out of what is said of it: the paths that are left are the ones an agent can ask for. */
export function fromHere(text, root) {
  return String(text).replaceAll(`${root}${sep}`, '').replaceAll(`${root}/`, '').replaceAll(root, 'the folder of this work');
}

/** What the steps say (steps.mjs), to an agent whose tools are all in one place: there is no other server to go to. */
export const inOnePlace = (text) => text.replaceAll(' of openadstudio-web', '');

/** The pictures an answer names, in its order, each once: the paths of the work that are there. */
export function picturesIn(text, root) {
  const named = [...String(text).matchAll(/(?<![\w./-])((?:[\w.-]+\/)+[\w.-]+\.(?:jpe?g|png|webp))\b/gi)].map(([, path]) => path);
  return [...new Set(named)].filter((path) => {
    try {
      return existsSync(join(root, ...path.split('/'))) && Boolean(placeIn(root, path));
    } catch {
      return false;
    }
  });
}
