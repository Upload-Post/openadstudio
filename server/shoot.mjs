import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Worker } from 'node:worker_threads';

import { cardSounds, cardsScene, drawCards } from './cards.mjs';
import { cloud, helping, home, readJson, writeJson } from './config.mjs';
import { CANVAS, draftMark, TYPE } from './creative.mjs';
import { download } from './fal.mjs';
import { borrow, headOf, keep, kept, needRoom } from './files.mjs';
import { closingGround, filmAss, finishFilm, lettersOf, levelsOfSound, mixFilm, pictureGraph, rulerAss, wavOf } from './finish.mjs';
import { discard, moveFile, removeAll } from './held.mjs';
import { lettersFrom } from './letters.mjs';
import { ffmpeg, ffmpegFrom, mp4Facts, probe, videoTools } from './media.mjs';
import { FILMING, calledOf, filmingCost, filmingInput, takeKey } from './script.mjs';
import { STAGE, chinAt, drawStage, newCanvas, onCamera, stageMoments } from './stage.mjs';
import { EAR, unled, whisperModel } from './theirs.mjs';
import { UserError } from './workspace.mjs';

/**
 * The side of an acted ad that touches the disk, fal and ffmpeg: its sketch as a video, its filming on fal (the one
 * thing paid), what is heard in the take, the guide voices of a free draft, and the finished video.
 *
 * studio.mjs calls it and keeps the money, the records and the folders; what to draw, cut and mix is worked out in
 * stage.mjs, script.mjs and finish.mjs, which touch nothing.
 */

const RATE = 48_000;
const HOP = 0.01;
const round = (value, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

// ---------------------------------------------------------------- the sketch

/** How many frames may be drawn ahead of the one being written, so a slow encoder does not fill the memory. */
const AHEAD = 24;

/** The frames of a sketch in their order, drawn by several threads at once: raw red, green and blue. */
async function* framesOf({ stage, lines, seconds }, { signal = null, workers = Math.max(1, Math.min(4, availableParallelism() - 2)) } = {}) {
  const count = Math.round(seconds * STAGE.fps);
  const ready = new Map();
  const idle = [];
  const pool = [];
  let given = 0;
  let next = 0;
  let failure = null;
  let wake = null;
  const poke = () => {
    wake?.();
    wake = null;
  };
  const serve = () => {
    while (idle.length && given < count && given < next + AHEAD) {
      idle.pop().postMessage(given);
      given += 1;
    }
  };
  const stop = () => {
    failure ??= signal.reason ?? new Error('Stopped.');
    poke();
  };
  signal?.throwIfAborted();
  signal?.addEventListener('abort', stop, { once: true });
  for (let at = 0; at < workers; at += 1) {
    const worker = new Worker(new URL('./sketch-worker.mjs', import.meta.url), { workerData: { stage, lines, fps: STAGE.fps } });
    worker.on('message', ({ frame, rgb }) => {
      ready.set(frame, rgb);
      idle.push(worker);
      serve();
      poke();
    });
    worker.on('error', (error) => {
      failure ??= error;
      poke();
    });
    pool.push(worker);
    idle.push(worker);
  }
  try {
    serve();
    while (next < count) {
      while (!ready.has(next) && !failure) await new Promise((resolve) => (wake = resolve));
      if (failure) throw failure;
      const rgb = ready.get(next);
      ready.delete(next);
      next += 1;
      serve();
      yield Buffer.from(rgb.buffer, rgb.byteOffset, rgb.byteLength);
    }
  } finally {
    signal?.removeEventListener('abort', stop);
    await Promise.all(pool.map((worker) => worker.terminate()));
  }
}

const RAW = ['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${STAGE.width}x${STAGE.height}`];

/** Draws a film's sketch as a video without sound at `file`: what the video model follows, and the picture of the free draft. */
export async function drawSketch(hook, file, { signal = null, workers } = {}) {
  try {
    await ffmpegFrom(
      framesOf({ stage: hook.stage, lines: hook.lines, seconds: hook.seconds }, { signal, ...(workers ? { workers } : {}) }),
      [...RAW, '-r', String(STAGE.fps), '-i', '-', '-an', '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-c:v', 'libx264', '-preset', 'fast', '-crf', '17', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', '-f', 'mp4', `${file}.part`],
      { signal }
    );
  } catch (error) {
    discard(`${file}.part`);
    throw error;
  }
  moveFile(`${file}.part`, file);
  return file;
}

/**
 * The moments of a sketch that matter (each line, each stop of the camera), as one sheet of pictures with their second
 * and who is talking: what the brain looks at after each save, before anything is filmed. `work` holds `fonts/`.
 */
export async function stageSheet(hook, file, { work, signal = null, most = 12 } = {}) {
  const at = stageMoments(hook.stage, hook.lines, hook.seconds, most);
  const canvas = newCanvas();
  const columns = Math.min(6, at.length);
  const labels = at.map((t, index) => {
    const line = hook.lines.find((one) => t >= one.from && t < one.to);
    const name = `stage-${index}.txt`;
    writeFileSync(join(work, name), `${t.toFixed(1)} s${line ? `  ${calledOf(hook, line.who)}${onCamera(hook.stage, line) ? '' : ' (off)'}` : '  nobody talks'}`);
    return `drawtext=fontfile=fonts/Montserrat-SemiBold.ttf:textfile=${name}:expansion=none:x=10:y=10:fontsize=17:fontcolor=white:box=1:boxcolor=black@0.75:boxborderw=6:enable='eq(n,${index})'`;
  });
  await ffmpegFrom(
    (function* () {
      for (const t of at) yield Buffer.from(drawStage(hook.stage, t, { lines: hook.lines, canvas }).rgb);
    })(),
    [...RAW, '-r', '1', '-i', '-', '-vf', `scale=324:576:flags=area,${labels.join(',')},tile=${columns}x${Math.ceil(at.length / columns)}:padding=4:color=white`, '-frames:v', '1', '-update', '1', file],
    { signal, cwd: work }
  );
  for (const index of at.keys()) discard(join(work, `stage-${index}.txt`));
  return { file, at };
}

// ---------------------------------------------------------------- the sound of a file

/** A file's sound as samples (two channels at 48 kHz), with how loud it is every hundredth of a second. */
export async function soundOf(file, { signal = null } = {}) {
  const info = await probe(file);
  if (!info.sound) return { samples: new Float32Array(Math.round(info.seconds * RATE) * 2), levels: null, seconds: info.seconds, silent: true };
  const { stdout } = await ffmpeg(['-i', file, '-vn', '-ar', String(RATE), '-ac', '2', '-f', 'f32le', '-'], { signal, binary: true, timeoutMs: 2 * 60_000 });
  const samples = new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + (stdout.byteLength - (stdout.byteLength % 8))));
  return { samples, levels: levelsOfSound(oneChannel(samples), RATE, HOP), seconds: info.seconds || samples.length / 2 / RATE, silent: false };
}

/**
 * The seconds a film changes shot, read on a small picture (a third of a second of work); none when it cannot be read.
 * `least`: how much has to change for it. Two shots of one room in the same light differ little (11 where others differ 15
 * to 30), and the cut of the free drafts goes on with the measure it was made with.
 */
export async function turnsOf(file, { least = 12, signal = null } = {}) {
  try {
    const { stderr } = await ffmpeg(['-loglevel', 'info', '-i', file, '-an', '-vf', `scale=180:-2,scdet=threshold=${least}`, '-f', 'null', '-'], { signal, timeoutMs: 60_000 });
    return [...String(stderr).matchAll(/lavfi\.scd\.time:\s*([\d.]+)/g)].map((found) => Number(found[1]));
  } catch {
    signal?.throwIfAborted();
    return [];
  }
}

const oneChannel = (samples) => {
  const mono = new Float32Array(samples.length / 2);
  for (let i = 0; i < mono.length; i += 1) mono[i] = (samples[2 * i] + samples[2 * i + 1]) / 2;
  return mono;
};

// ---------------------------------------------------------------- what is said in a take

/**
 * The free listener: whisper.cpp's base model, read by ffmpeg's own `whisper` filter on this computer. It tells when
 * each word is said, so the captions and the cards land on their words. Downloaded once, checked byte for byte.
 */
export const LISTENER = {
  file: 'ggml-base.bin',
  url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin',
  bytes: 147_951_465,
  sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe',
};

/** Whether words can be heard here: `ready`, `missing` (it can be downloaded) or `none` (this ffmpeg has no whisper). */
export async function listenerState() {
  if (!(await videoTools()).whisper) return 'none';
  return whisperModel() ? 'ready' : 'missing';
}

/**
 * Downloads the listener when it is missing (the owner approved it with the make: the page says so beside the price).
 * Answers whether there is one now. It never stops a make: without it, words are timed by the script and the sound.
 */
export async function getListener({ signal = null, emit = () => {}, fetchImpl = globalThis.fetch, allowed = !process.env.NODE_TEST_CONTEXT } = {}) {
  const state = await listenerState();
  if (state !== 'missing') return state === 'ready';
  if (!allowed) return false;
  const dir = join(home(), 'whisper');
  const file = join(dir, LISTENER.file);
  const part = `${file}.part`;
  emit(`Downloading the listener, once (${Math.round(LISTENER.bytes / 1e6)} MB).`);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const response = await fetchImpl(LISTENER.url, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)]) : AbortSignal.timeout(10 * 60_000) });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    const hash = createHash('sha256');
    const out = await open(part, 'w', 0o600);
    let bytes = 0;
    try {
      for await (const chunk of response.body) {
        bytes += chunk.length;
        if (bytes > LISTENER.bytes) throw new Error('it is larger than it should be');
        hash.update(chunk);
        await out.appendFile(chunk);
      }
    } finally {
      await out.close();
    }
    if (bytes !== LISTENER.bytes || hash.digest('hex') !== LISTENER.sha256) throw new Error('it is not the file it should be');
    moveFile(part, file);
    return true;
  } catch (error) {
    discard(part);
    if (signal?.aborted) throw error;
    emit(`The listener could not be downloaded (${String(error?.message ?? error).split('\n')[0]}). The words are timed by the script instead.`);
    return false;
  }
}

/** The words of a sound with their times, `[{ text, from, to }]` in seconds, or null when nothing here can hear them. */
export async function hearWords(file, { language = 'en', work, signal = null } = {}) {
  const model = whisperModel();
  if (!model || !(await videoTools()).whisper) return null;
  // The model and the sound under plain names beside each other, so nothing in the filter needs escaping.
  const [bin, words] = [join(work, 'listener.bin'), join(work, 'words.json')];
  // What an earlier sound left would be read as the words of this one.
  removeAll(bin);
  removeAll(words);
  const read = (text) => parseWords(text).map((word) => ({ ...word, from: unled(word.from), to: unled(word.to) }));
  const listen = (name, to, cwd) => ffmpeg(['-i', file, '-vn', '-af', `${EAR.filter},whisper=model=${name}:language=${/^[a-z]{2}$/.test(language) ? language : 'auto'}:queue=30:max_len=1:destination=${to}:format=json`, '-f', 'null', '-'], { signal, cwd, timeoutMs: 5 * 60_000 });
  try {
    try {
      symlinkSync(model, bin);
    } catch {
      // Windows lets few people make one: it is read where it is, and says the words to its own output.
      if (/^[\w.-]+$/.test(basename(model))) return read((await listen(basename(model), '-', dirname(model))).stdout);
      copyFileSync(model, bin);
    }
    await listen('listener.bin', 'words.json', work);
    return read(readFileSync(words, 'utf8'));
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  } finally {
    discard(bin);
    discard(words);
  }
}

/** What ffmpeg's whisper filter writes, one JSON object a line in milliseconds, noises in brackets left out. */
export function parseWords(text) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    if (!line.trim()) continue;
    let one;
    try {
      one = JSON.parse(line);
    } catch {
      continue;
    }
    const word = typeof one?.text === 'string' ? one.text.trim() : '';
    if (!word || /^[[(*].*[\])*]$/.test(word) || !Number.isFinite(one.start) || !Number.isFinite(one.end) || one.end < one.start) continue;
    out.push({ text: word.slice(0, 60), from: round(one.start / 1000, 3), to: round(one.end / 1000, 3) });
  }
  return out.slice(0, 600);
}

// ---------------------------------------------------------------- the guide voices of a draft

const GUIDES = {
  male: ['Reed', 'Eddy', 'Rocko', 'Daniel', 'Jorge', 'Thomas', 'Luca', 'Yannick', 'Otoya', 'Grandpa', 'Fred'],
  female: ['Samantha', 'Shelley', 'Sandy', 'Flo', 'Mónica', 'Paulina', 'Anna', 'Alice', 'Amélie', 'Luciana', 'Kyoko', 'Yuna', 'Tingting', 'Kathy', 'Grandma'],
};
const LOCALES = { en: ['en_US', 'en_GB'], es: ['es_ES', 'es_MX'], pt: ['pt_BR', 'pt_PT'], zh: ['zh_CN', 'zh_TW'], fr: ['fr_FR', 'fr_CA'] };
let guides = null;

/** A line takes the computer about a second to say. Now and then `say` hangs for good: it is stopped then, and asked once more. */
const SAY_MS = 15_000;

/** Runs macOS's own `say`; null when this computer has none, or it does not answer. Never under the test runner: a test makes no sound. */
function say(args, { signal = null, times = 2, ms = SAY_MS, allowed = process.platform === 'darwin' && !process.env.NODE_TEST_CONTEXT } = {}) {
  if (!allowed) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const child = spawn('say', args, { stdio: ['ignore', 'pipe', 'ignore'], signal: signal ?? undefined, timeout: ms, killSignal: 'SIGKILL' });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.on('error', (error) => (signal?.aborted ? reject(signal.reason ?? error) : resolve(null)));
    child.on('close', (code, killed) => resolve(code === 0 ? out : killed && times > 1 && !signal?.aborted ? say(args, { signal, times: times - 1, ms, allowed }) : null));
  });
}

/** The voices `say` lists, `[{ name, locale }]`. */
export const parseVoices = (text) =>
  String(text ?? '')
    .split('\n')
    .map((line) => /^(.+?)\s+([a-z]{2,3}_[A-Z0-9]{2,3})\s+#/.exec(line))
    .filter(Boolean)
    .map(([, name, locale]) => ({ name: name.trim(), locale }));

/** Whether a person is described as a man or a woman, from the first word that says so; null when none does. */
export function sexOf(person) {
  const text = `${person.who} ${person.voice ?? ''} ${person.name ?? ''}`.toLowerCase();
  const female = text.search(/\b(woman|women|female|girl|lady|she|her|mother|mom|wife|girlfriend|sister|mujer|chica|madre|ella|femme|fille|frau|donna|ragazza|mulher|alto|soprano)\b/);
  const male = text.search(/\b(man|men|male|guy|boy|he|his|him|father|dad|husband|boyfriend|brother|hombre|chico|padre|él|homme|mann|uomo|ragazzo|homem|baritone|tenor|bass)\b/);
  if (female < 0 && male < 0) return null;
  return female < 0 || (male >= 0 && male < female) ? 'male' : 'female';
}

/** A guide voice for each person who talks, each a different one, of the ad's language. */
export function guideVoicesOf(hook, language, voices) {
  const wanted = LOCALES[language] ?? null;
  const mine = voices.filter((voice) => (wanted ? wanted.includes(voice.locale) : voice.locale.startsWith(`${language}_`)));
  const rank = (voice) => (wanted ? wanted.indexOf(voice.locale) : 0);
  const taken = new Set();
  const out = {};
  for (const who of new Set(hook.lines.map((line) => line.who))) {
    const person = hook.people.find((one) => one.id === who);
    const lists = sexOf(person ?? { who: '' }) === 'female' ? [GUIDES.female, GUIDES.male] : [GUIDES.male, GUIDES.female];
    const found = lists
      .flat()
      .map((name) => mine.filter((voice) => voice.name === name || voice.name.startsWith(`${name} (`)).sort((a, b) => rank(a) - rank(b))[0])
      .find((voice) => voice && !taken.has(voice.name));
    if (!found) continue;
    taken.add(found.name);
    out[who] = found.name;
  }
  return out;
}

/**
 * The lines of a film said by the computer's own voices at the times the script gives them, for its free draft: samples
 * as soundOf gives them, or null where there is no such voice (the draft is then silent).
 */
export async function guideSound(plan, hook, { work, signal = null } = {}) {
  guides ??= parseVoices(await say(['-v', '?'], { signal }));
  const voices = guideVoicesOf(hook, plan.language, guides);
  // Every line at once: the voices are the system's own, and each takes about a second to say one.
  const said = await Promise.all(
    hook.lines.map(async (line, index) => {
      if (!voices[line.who]) return null;
      const [text, wav] = [join(work, `guide-${index}.txt`), join(work, `guide-${index}.wav`)];
      // The words go in a file: a line that starts with a dash is still a line.
      writeFileSync(text, line.say);
      if ((await say(['-v', voices[line.who], '-f', text, '-o', wav, '--file-format=WAVE', '--data-format=LEI16@24000'], { signal })) === null || !existsSync(wav)) return null;
      const { seconds } = await probe(wav).catch(() => ({ seconds: 0 }));
      return seconds > 0.05 ? { line, index, seconds } : null;
    })
  );
  const inputs = [];
  const chains = [];
  for (const { line, index, seconds } of said.filter(Boolean)) {
    // Said in the time the script gives the line, as far as a voice can be hurried.
    const pace = Math.max(0.8, Math.min(1.9, seconds / Math.max(0.2, line.to - line.from)));
    chains.push(`[${inputs.length / 2}:a]aresample=${RATE},atempo=${pace.toFixed(3)},adelay=${Math.round(line.from * 1000)}:all=1[g${inputs.length / 2}]`);
    inputs.push('-i', `guide-${index}.wav`);
  }
  if (!chains.length) return null;
  const { stdout } = await ffmpeg([...inputs, '-filter_complex', `${chains.join(';')};${chains.map((_, index) => `[g${index}]`).join('')}amix=inputs=${chains.length}:normalize=0:dropout_transition=0,apad=whole_dur=${hook.seconds},atrim=0:${hook.seconds}[a]`, '-map', '[a]', '-ac', '2', '-ar', String(RATE), '-f', 'f32le', '-'], { signal, cwd: work, binary: true, timeoutMs: 2 * 60_000 });
  const samples = new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + (stdout.byteLength - (stdout.byteLength % 8))));
  return { samples, levels: null, seconds: hook.seconds, silent: false };
}

// ---------------------------------------------------------------- the filming

/**
 * What is written beside a take once fal answered: what was asked, what it cost and where fal keeps it. A take whose
 * file never arrived is downloaded again from there: it is not paid for twice.
 */
export const takeRecord = (file) => readJson(file.replace(/\.mp4$/, '.json'));

/**
 * Whether a film's take is paid for: kept here, or on fal's storage waiting to be downloaded. The helper is given the
 * record of each one, with no address in it: there the record is enough.
 */
export const takeKept = (file) => {
  if (kept(file)) return true;
  const record = takeRecord(file);
  return typeof record?.url === 'string' || Boolean(helping() && record?.made_at && !record.lost);
};

const firstLine = (error) => String(error?.message ?? error).split('\n')[0];
const titled = (hook) => `“${hook.name ?? hook.id}”`;

/** Where fal put the film an answer is about, or null. */
const filmOf = (answer) => {
  const url = answer?.ok ? (answer.result?.video?.url ?? answer.result?.data?.video?.url) : null;
  return typeof url === 'string' ? url : null;
};

/** Writes down a film fal made the moment its answer is here: what was asked, what it cost and where fal keeps it. */
function noteTake(file, { hook, seconds, usd, prompt }, url, { brought = false } = {}) {
  writeJson(file.replace(/\.mp4$/, '.json'), { hook, made_at: new Date().toISOString(), endpoint: FILMING.endpoint, seconds, usd: round(usd, 4), url, prompt, ...(brought ? { brought } : {}) });
}

/** What is kept with a film's job, in a known shape: it is what its record and its line in the ledger are written from. */
const aboutOf = (about) => ({
  hook: typeof about?.hook === 'string' && /^[a-z0-9-]{1,40}$/.test(about.hook) ? about.hook : null,
  seconds: Number.isFinite(about?.seconds) ? about.seconds : null,
  usd: Number.isFinite(about?.usd) && about.usd > 0 ? about.usd : 0,
  make: typeof about?.make === 'string' ? about.make : null,
  prompt: typeof about?.prompt === 'string' ? about.prompt : null,
});

/**
 * Reads the films fal took whose answer never came back (the connection dropped, the run was stopped, the panel closed)
 * before anything new is asked: `held` is each one's job by the name of its take, with what it was asked for (`about`).
 * Those in `needed` are waited for. Any other is only looked at, so a film that is not in the plan any more is written
 * down as paid too. `paid(about)` puts one in the ledger, once; `drop(name, answer)` lets its job go, made or lost.
 *
 * Answers the ones of `needed` that are still held and why, by name: fal has them, or may have them, and would not give
 * them now. Nobody asks for one of those again: it would be paid twice.
 */
export async function readHeld(held, { fal, needed = new Set(), takeFile, paid, drop, emit = () => {}, signal = null }) {
  const names = Object.keys(held);
  const still = {};
  const read = async (some, wait) => {
    if (!some.length) return;
    const answers = await fal.resume(some.map((name) => held[name]), { signal, wait });
    for (const [index, name] of some.entries()) {
      const answer = answers[index];
      if (!answer || answer.running || answer.unread || answer.refused) {
        if (needed.has(name)) still[name] = answer?.error ?? 'fal did not say how it is going. Try again in a few minutes.';
        continue;
      }
      const url = filmOf(answer);
      const about = aboutOf(held[name].about);
      if (url && !takeKept(takeFile(name))) {
        paid(about);
        noteTake(takeFile(name), about, url, { brought: held[name].brought === true });
      }
      drop(name, answer);
    }
  };
  await read(names.filter((name) => !needed.has(name)), false);
  const mine = names.filter((name) => needed.has(name));
  if (mine.length) emit(mine.length === 1 ? 'fal had this film from before: waiting for it, not paying it again.' : 'fal had these films from before: waiting for them, not paying them again.');
  await read(mine, true);
  return still;
}

/** No film of a scene is as small as this, and none is larger: an answer cut short, or a page in its place. */
const FILM_BYTES = { least: 20_000, most: 200 * 1024 * 1024 };
/** The room a film has to have before it is asked for, on the server: none has come larger. */
export const FILM_ROOM = 40 * 1024 * 1024;

/** Whether a file is a film, by its size and what it says of itself in its first bytes: the server has no program to open it with. */
function isFilm(file) {
  const facts = statSync(file).size >= FILM_BYTES.least ? mp4Facts(headOf(file)) : null;
  return Boolean(facts) && (!facts.indexed || (facts.video !== null && facts.seconds > 1));
}

/** Whether fal has a film no more. It keeps each one a week at least: refused before that, a door was closed for a moment. */
const WEEK = 7 * 24 * 3_600_000;
const isGone = (error, record) => /HTTP (?:404|410)\b/.test(firstLine(error)) || (/HTTP 403\b/.test(firstLine(error)) && Date.now() - Date.parse(record.made_at) > WEEK);

/**
 * Brings a film that is paid for and is not here from where fal keeps it, asking fal for nothing. One fal has no more is
 * forgotten, with where it was written down, so its price is shown again; the error says it is `gone`. One whose job came
 * with a business was not paid for from this server (brought.mjs asWritten), and waits until there is room for it.
 */
export async function bringTake(file, { signal = null, get } = {}) {
  const record = takeRecord(file);
  if (record.brought) needRoom(FILM_ROOM);
  try {
    await fetchTake(record.url, file, { signal, get });
  } catch (error) {
    if (signal?.aborted || !isGone(error, record)) throw error;
    const { url, ...rest } = record;
    writeJson(file.replace(/\.mp4$/, '.json'), { ...rest, lost: url });
    throw Object.assign(error, { gone: true });
  }
}

async function fetchTake(url, file, { signal, get = download }) {
  if (cloud()) {
    // Written down as it comes and put where the films are kept, never held whole in memory.
    try {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      await get(url, `${file}.part`, { signal, maxBytes: FILM_BYTES.most });
      signal?.throwIfAborted();
      if (!isFilm(`${file}.part`)) throw new Error('the file could not be read.');
      await keep(file, `${file}.part`, { type: 'video/mp4', move: true });
    } finally {
      discard(`${file}.part`);
    }
    return;
  }
  try {
    await get(url, `${file}.part`);
    signal?.throwIfAborted();
    const info = await probe(`${file}.part`).catch(() => null);
    if (!info?.picture || !(info.seconds > 1)) throw new Error('the file could not be read.');
    moveFile(`${file}.part`, file);
  } catch (error) {
    discard(`${file}.part`);
    throw error;
  }
}

/**
 * Brings the films already paid for whose file never arrived, without asking fal for anything new, and answers the
 * films of `hooks` still to be filmed, once each: `[{ hook, key, file }]`. One fal no longer has is forgotten, so the
 * page shows its price again.
 */
export async function takesDue(plan, hooks, { takeFile, emit = () => {}, signal = null, get }) {
  const due = [];
  for (const hook of hooks) {
    const key = takeKey(plan, hook);
    const file = takeFile(key);
    if (kept(file) || due.some((one) => one.key === key)) continue;
    if (typeof takeRecord(file)?.url !== 'string') {
      due.push({ hook, key, file });
      continue;
    }
    emit('Fetching a film already paid for.');
    try {
      await bringTake(file, { signal, get });
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error.gone) throw new UserError(`fal no longer has the film of ${titled(hook)} it made. It has to be filmed again: look at its price and approve it.`);
      throw new UserError(`The film of ${titled(hook)} is paid for and could not be downloaded yet: ${firstLine(error)} Try again in a moment: it is not paid again.`);
    }
  }
  return due;
}

/**
 * Films `due` (takesDue) on fal, all at the same time. `sketchFile(hook)` gives the sketch each one follows (its path, or
 * where it is kept) and `look(hook, path)` refuses one that is not of its scene, `run(requests)` asks fal for each under its
 * attempt, `spend(usd, kind, line)` writes a payment down, `drop(key)` lets the job of one go and `left()` is what is still
 * approved.
 *
 * The price is asked of fal for the exact requests before they are sent, and nothing is sent when they cost more than
 * was approved. Each film is paid once: fal's answer is written down the moment it comes, before its file is fetched.
 * `make` is the make that asks for them: a film whose answer is read later (readHeld) is written down as paid in it.
 *
 * The payment is written first, then the film, and only then is its job let go: closed at any moment in between, the job
 * is still there to be read, and what is written already is not written twice.
 */
export async function filmTakes(plan, due, { fal, sketchFile, look = () => {}, run, keepAll, spend, drop = () => {}, prices = {}, left = () => Infinity, make = null, emit = () => {}, signal = null, get }) {
  if (!due.length) return;
  emit(cloud() ? 'Giving fal the drawing the camera follows.' : due.length === 1 ? 'Drawing the scene for the camera.' : 'Drawing the scenes for the camera.');
  const asked = [];
  for (const one of due) {
    const url = await borrow(await sketchFile(one.hook), async (path) => {
      await look(one.hook, path);
      return fal.upload(path, 'video/mp4');
    }, { signal });
    signal?.throwIfAborted();
    const input = filmingInput(plan, one.hook, url);
    asked.push({ ...one, input, usd: (await fal.estimate(FILMING.endpoint, input)) ?? filmingCost(one.hook, prices) });
  }
  const total = asked.reduce((sum, one) => sum + one.usd, 0);
  if (total > left() + 0.01) throw new UserError(`Filming now costs $${total.toFixed(2)}, more than what you approved. Nothing was sent to fal. Look at the new price and approve it to go on.`);
  emit(asked.length === 1 ? 'Filming the scene. It takes about 3 minutes.' : `Filming ${asked.length} scenes at once. It takes about 4 minutes.`);
  const about = asked.map(({ hook, input, usd }) => ({ hook: hook.id, seconds: hook.seconds, usd: round(usd, 4), make, prompt: input.prompt }));
  const answers = await run(asked.map(({ key, input }, index) => ({ endpoint: FILMING.endpoint, input, store: key, about: about[index] })));
  // Every film fal made is written down before the first file is fetched: one stopped there would leave the others paid and unknown.
  const urls = asked.map(({ hook, key, file, usd }, index) => {
    const url = filmOf(answers[index]);
    if (url) {
      spend(usd, 'take', hook.id);
      noteTake(file, about[index], url);
    }
    if (answers[index]?.ok) drop(key);
    return url;
  });
  await keepAll(asked, async ({ hook, file }, index) => {
    const url = urls[index];
    if (!url) throw new UserError(`fal could not film ${titled(hook)}: ${answers[index]?.error ?? 'it gave no video.'}`);
    try {
      await fetchTake(url, file, { signal, get });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new UserError(`The film of ${titled(hook)} is made and paid for, and could not be downloaded yet: ${firstLine(error)} Make it again: it is fetched, not paid again.`);
    }
  });
}

/** The words of a take, heard once and kept in its record. Ones that were heard before a sound was given its silence (theirs.mjs EAR) are heard once more. */
export async function wordsOfTake(file, { language, work, signal = null, hear = hearWords } = {}) {
  const record = takeRecord(file) ?? {};
  const before = Array.isArray(record.heard) ? record.heard : null;
  if (before && record.ear === EAR.v) return before;
  const heard = await hear(file, { language, work, signal });
  if (heard) writeJson(file.replace(/\.mp4$/, '.json'), { ...record, heard, ear: EAR.v });
  return heard ?? before;
}

// ---------------------------------------------------------------- the finished video

/** The size of a logo as ffmpeg reads it, or null when it cannot be drawn. */
export async function logoSize(file) {
  if (!file || !existsSync(file)) return null;
  const info = await probe(file).catch(() => null);
  const [short, long] = [info?.width ?? 0, info?.height ?? 0].sort((one, other) => one - other);
  // A line is no logo: at the size of the cards nothing of it would be left.
  return short > 0 && long / short <= 24 ? { width: info.width, height: info.height } : null;
}

/** A logo as the page of the cards takes it in: a small PNG written inside the page itself. Null when it cannot be read. */
async function logoInPage(logo, { work, name, signal }) {
  if (!logo) return null;
  const file = join(work, `${name}-mark.png`);
  try {
    await ffmpeg(['-i', logo, '-vf', "scale='min(512,iw)':'min(512,ih)':force_original_aspect_ratio=decrease:flags=lanczos", '-frames:v', '1', file], { signal, timeoutMs: 30_000 });
    return `data:image/png;base64,${readFileSync(file).toString('base64')}`;
  } catch {
    signal?.throwIfAborted();
    return null;
  }
}

/** The frame a word is drawn on to be measured (px), and where on it: at the size of a caption, with room for the tallest letters. */
const RULER = { width: 1600, height: 240, x: 24, y: 70, em: 66 };

/**
 * How much room each of these words takes on this computer (`units`, finish.mjs lettersOf), read off a drawing of them:
 * they are in an alphabet our font does not have, and which font has it is not the same on two computers. Answers what
 * finishFilm takes as `letters`, null when there is nothing to measure. Refuses, before anything is cut, when no font of
 * this computer has some of the letters: the video would show empty boxes.
 */
export async function lettersHere(units, { work, signal = null }) {
  if (!units.length) return null;
  const { width, height, x, y, em } = RULER;
  const picture = join(work, 'letters.gray');
  writeFileSync(join(work, 'letters.ass'), rulerAss(units, RULER));
  const { stderr } = await ffmpeg(['-loglevel', 'warning', '-f', 'lavfi', '-i', `color=black:s=${width}x${height}:r=1:d=${units.length + 1}`, '-vf', 'ass=letters.ass:fontsdir=fonts,format=gray', '-f', 'rawvideo', 'letters.gray'], { signal, cwd: work, timeoutMs: 60_000 });
  const none = [...new Set([...stderr.matchAll(/find any fallback with glyph 0x([0-9a-f]+)/gi)].map(([, code]) => String.fromCodePoint(parseInt(code, 16))))].filter((letter) => units.some((unit) => unit.includes(letter)));
  if (none.length) {
    throw new UserError(`No font on this computer has the letters “${none.slice(0, 6).join(' ')}”, so its words cannot be written on the video. Install one that has them, for example from the Noto fonts (https://fonts.google.com/noto), and ask again. Nothing is paid again.`);
  }
  const all = readFileSync(picture);
  for (const name of ['letters.ass', 'letters.gray']) discard(join(work, name));
  /** The ink of one frame between two columns: its first and last column and row, or null with none. */
  const inkOf = (frame, from = 0, to = width) => {
    const box = { left: to, right: -1, top: height, bottom: -1 };
    for (let row = 0; row < height; row += 1) {
      for (let column = from; column < to; column += 1) {
        if (all[(frame * height + row) * width + column] < 90) continue;
        box.left = Math.min(box.left, column);
        box.right = Math.max(box.right, column);
        box.top = Math.min(box.top, row);
        box.bottom = row;
      }
    }
    return box.right < 0 ? null : box;
  };
  // The two bars alone say how much of every other frame is theirs, and where they stand is where our font stands.
  const bars = inkOf(0);
  const bar = Math.ceil((bars.right - bars.left + 1) / 2);
  return lettersFrom(
    units.flatMap((text, index) => {
      const both = inkOf(index + 1);
      if (!both || both.right >= width - 1) return []; // wider than the frame: it is measured by its letters
      const base = TYPE.base * em + (inkOf(index + 1, both.left, both.left + 3).bottom - bars.bottom);
      const ink = inkOf(index + 1, both.left + bar, both.right - bar + 1);
      return [{ text, wide: (both.right - both.left - (bars.right - bars.left)) / em, above: ink ? (y + base - ink.top) / em : 0, below: ink ? Math.max(0, ink.bottom + 1 - y - base) / em : 0, base: base / em }];
    })
  );
}

/** Where the chin is while the cards are up, by the sketch, in px: the middle one of its heights, since the film is not the sketch to the pixel. */
export function chinWhile(hook, film) {
  if (!hook.stage || !film.cards) return 0;
  const takes = film.pieces.flatMap(({ from, to, zoom = 1 }) => Array.from({ length: to - from }, (_, i) => ({ t: (from + i) / film.fps, zoom }))).slice(Math.floor(film.cards.from * film.fps), Math.ceil(film.cards.to * film.fps));
  const chins = takes.filter((_, i) => i % 3 === 0).map(({ t, zoom }) => (chinAt(hook.stage, t) - 0.35 * (1 - 1 / zoom)) * zoom).sort((a, b) => a - b);
  return Math.max(0, Math.round((chins[chins.length >> 1] ?? 0) * CANVAS.height));
}

/**
 * Finishes a film: `source` (its take, or its sketch for a draft) cut, captioned, carded, closed and mixed into
 * `<id>.out.mp4` inside `work`, which holds `fonts/`. `sound` is what soundOf read of it (null: silent), `heard` its
 * words; `sketch` says it is not filmed yet, so the script's own times stand. `level(from, to)` brings a sound to the
 * loudness ads play at. `brand.networks`: the ones the business posts to, for the cards. Answers what was cut
 * (finish.mjs finishFilm) and `ass`, the script with the cards in it, for the checks.
 */
export async function cutFilm(plan, hook, { source, sound = null, heard = null, draft = false, sketch = false, brand = null, logo = null, notice = null, work, level, tags = '', signal = null, draw = drawCards }) {
  // Where the shot changes: the cards leave with it, and a caption waits for whoever says it.
  const letters = await lettersHere(lettersOf(hook, { brand, notice }), { work, signal });
  const turns = hook.cards || new Set(hook.lines.map((line) => line.who)).size > 1 ? await turnsOf(source, { signal }) : [];
  const film = finishFilm(plan, hook, { take: { seconds: sound?.seconds ?? hook.seconds, heard, levels: sketch ? null : (sound?.levels ?? null), hop: HOP, turns }, brand, notice, letters });
  const name = (ext) => `${hook.id}.${ext}`;
  const { ass: whole } = filmAss(film);
  const scene = film.cards ? cardsScene(film, { colour: film.tones.base, logo: await logoInPage(logo, { work, name: hook.id, signal }), networks: brand?.networks, chin: chinWhile(hook, film) }) : null;
  const drawn = scene && (await draw(scene, { work, name: hook.id, fps: film.fps, signal }));
  const { ass, logos } = filmAss(film, { cards: !drawn });
  writeFileSync(join(work, name('ass')), draft ? `${ass}${draftMark(film.seconds, film.fps).join('\n')}\n` : ass);

  const samples = sound?.samples ?? new Float32Array(Math.round((sound?.seconds ?? hook.seconds) * RATE) * 2);
  writeFileSync(join(work, name('take.wav')), wavOf(mixFilm(film, samples, RATE, { levels: sound?.levels ?? null, hop: HOP, pops: Boolean(sound), sounds: drawn ? cardSounds(scene) : null }), RATE));
  // Even first (a line whispered next to one said out loud), then as loud as the ads around it.
  await ffmpeg(['-i', name('take.wav'), '-af', 'highpass=f=60,acompressor=threshold=-21dB:ratio=2.6:attack=4:release=110:knee=4', '-ar', String(RATE), '-c:a', 'pcm_s16le', name('even.wav')], { signal, cwd: work, timeoutMs: 2 * 60_000 });
  await level(name('even.wav'), name('sound.wav'));

  const inputs = ['-i', source, '-i', name('sound.wav')];
  let ground = null;
  if (film.closing) {
    writeFileSync(join(work, name('ground.rgb')), closingGround(film.tones.hue, { width: 270, height: 480, count: film.closing }));
    inputs.push('-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', '270x480', '-r', String(CANVAS.fps), '-i', name('ground.rgb'));
    ground = 2;
  }
  let next = ground === null ? 2 : 3;
  let cards = null;
  if (drawn) {
    cards = { ...drawn, picture: next, glass: next + 1 };
    next += 2;
    for (const kind of ['cards', 'glass']) inputs.push('-framerate', String(CANVAS.fps), '-i', `${hook.id}-${kind}-%04d.png`);
  }
  let mark = null;
  if (logo && brand?.logo && logos.length) {
    mark = next;
    // A second longer than the film: as long as it, a film whose frames end on the thousandth lost it on its last one.
    inputs.push('-loop', '1', '-framerate', String(CANVAS.fps), '-t', (film.seconds + 1).toFixed(3), '-i', logo);
  }
  await ffmpeg(
    [
      ...inputs,
      '-filter_complex', pictureGraph(film, { ground, cards, logo: mark, logos, ass: name('ass'), tags }),
      '-map', '[v]', '-map', '1:a',
      '-c:v', 'libx264', '-preset', draft ? 'veryfast' : 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-r', String(CANVAS.fps),
      '-c:a', 'aac', '-b:a', '192k', '-ar', String(RATE), '-ac', '2', '-movflags', '+faststart', '-t', film.seconds.toFixed(3), name('out.mp4'),
    ],
    { signal, cwd: work, timeoutMs: 15 * 60_000 }
  );
  for (const ext of ['take.wav', 'even.wav', 'sound.wav', 'ground.rgb']) discard(join(work, name(ext)));
  for (let at = 0; at < (drawn?.count ?? 0); at += 1) for (const kind of ['cards', 'glass']) discard(join(work, `${hook.id}-${kind}-${String(at).padStart(4, '0')}.png`));
  return { film, ass: whole, drawn: Boolean(drawn), bytes: statSync(join(work, name('out.mp4'))).size };
}
