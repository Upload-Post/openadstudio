import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

import { ROOT, home, readJson, writeJson } from './config.mjs';
import { words } from './creative.mjs';
import { ffmpeg, probe } from './media.mjs';
import { UserError } from './workspace.mjs';

/**
 * The owner's own voice, made on their Mac: free, and nothing of it leaves the computer. Ming-3.0 TTS tiny (8-bit MLX,
 * MIT licence) copies a few seconds of their speech through mlx-audio, Qwen3-ASR writes down what that sample says
 * (Ming needs its words), and Qwen3-ForcedAligner times every word of a take for the captions. Apple silicon only.
 *
 * Nothing is installed until the owner clicks Install: a Python virtual environment in `<home>/voice/venv` with
 * mlx-audio, and the three models in the Hugging Face cache (shared with any other tool that uses them, so a model
 * already there is not downloaded twice). Every call after that runs offline, through scripts/voice/ming.py.
 *
 * `OPENADSTUDIO_VOICE_PYTHON` (and `OPENADSTUDIO_VOICE_HELPER`) name an engine by hand, taken as installed: the tests run a
 * stand-in with them.
 */

export const VOICE_ENGINE = {
  package: 'mlx-audio==0.6.10',
  python: '3.12',
  models: {
    tts: 'mlx-community/Ming-3.0-tts-tiny-8bit',
    asr: 'mlx-community/Qwen3-ASR-1.7B-8bit',
    aligner: 'mlx-community/Qwen3-ForcedAligner-0.6B-8bit',
  },
  // What each takes on disk, measured on 10 Dec 2026 (the files mlx-audio loads), and the environment with mlx-audio.
  gb: { tts: 20, asr: 4.6, aligner: 2.4, venv: 0.6 },
};

/**
 * How the sample of the owner's speech is picked from a recording: Ming copies a voice from 5 to 9 seconds of it and
 * fails on a long one (an 18 s sample gave a second of sound for a whole line; 7 s cut at a pause worked). Pauses are
 * what ffmpeg's silencedetect calls silence at `noise` for `pause` seconds; the sample starts a little before the speech
 * and ends a little into the pause after it.
 */
export const REFERENCE = { min: 5, max: 9, best: 7, noise: -35, pause: 0.25, before: 0.15, after: 0.2, listen: 60, rate: 44100 };

// ------------------------------------------------------------------ pure

/** The pauses ffmpeg's silencedetect printed, `{ start, end }` in seconds; a pause still open at the end lasts to `duration`. */
export function parseSilences(text, duration = null) {
  const out = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const start = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (start) out.push({ start: Math.max(0, Number(start[1])), end: null });
    const end = /silence_end:\s*(-?[\d.]+)/.exec(line);
    if (end && out.length && out[out.length - 1].end === null) out[out.length - 1].end = Number(end[1]);
  }
  for (const item of out) if (item.end === null) item.end = Number.isFinite(duration) ? duration : item.start;
  return out.filter((item) => Number.isFinite(item.start) && Number.isFinite(item.end) && item.end >= item.start);
}

/**
 * The stretch of a recording to copy the voice from: speech from where it starts (the beginning, or the end of a pause)
 * to the start of a later pause, REFERENCE.min to max seconds of it, the nearest to `best`, the earliest of equals.
 * Answers `{ start, end }` to cut (a little before the speech, a little into the pause), or null when no stretch fits:
 * talking without a pause, or too little.
 */
export function refWindow(silences, duration, options = {}) {
  const { min, max, best, before, after } = { ...REFERENCE, ...options };
  if (!(duration > 0)) return null;
  const pauses = [...(silences ?? [])].filter((item) => item && item.end > item.start).sort((a, b) => a.start - b.start);
  const starts = pauses.some((item) => item.start <= 0.05) ? [] : [0];
  for (const item of pauses) if (item.end < duration - min) starts.push(item.end);
  const ends = pauses.filter((item) => item.start > 0.05).map((item) => item.start);
  let chosen = null;
  for (const start of starts) {
    for (const end of ends) {
      const length = end - start;
      if (length < min || length > max) continue;
      const off = Math.abs(length - best);
      if (!chosen || off < chosen.off - 1e-9) chosen = { start, end, off };
    }
  }
  if (!chosen) return null;
  const pause = pauses.find((item) => Math.abs(item.start - chosen.end) < 1e-9);
  const round = (value) => Math.round(value * 1000) / 1000;
  return { start: round(Math.max(0, chosen.start - before)), end: round(Math.min(duration, pause ? Math.min(pause.end, chosen.end + after) : chosen.end + after)) };
}

/** Whether a Python's version (`[major, minor]`) runs mlx-audio: 3.10 to 3.13. */
export const pythonFits = (version) => Array.isArray(version) && version[0] === 3 && version[1] >= 10 && version[1] <= 13;

// ------------------------------------------------------------------ where things are

const voiceDir = () => join(home(), 'voice');
const venvDir = () => join(voiceDir(), 'venv');
const venvPython = () => join(venvDir(), 'bin', 'python');
const readyFile = () => join(voiceDir(), 'ready.json');
const failedFile = () => join(voiceDir(), 'failed.json');
const HELPER = join(ROOT, 'scripts', 'voice', 'ming.py');

/** The Hugging Face cache the models are kept in, as huggingface_hub finds it. */
function hubDir() {
  if (process.env.HF_HUB_CACHE) return process.env.HF_HUB_CACHE;
  return join(process.env.HF_HOME || join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'huggingface'), 'hub');
}
const repoDir = (repo) => join(hubDir(), `models--${repo.replace('/', '--')}`);

/** Whether the files mlx-audio loads a model from are in the cache: its config and its weights, in the snapshot `main` names. */
function modelOnDisk(repo) {
  const commit = (() => {
    try {
      return readFileSync(join(repoDir(repo), 'refs', 'main'), 'utf8').trim();
    } catch {
      return null;
    }
  })();
  if (!commit || !/^[a-f0-9]{6,64}$/.test(commit)) return false;
  const snapshot = join(repoDir(repo), 'snapshots', commit);
  if (!existsSync(join(snapshot, 'config.json'))) return false;
  try {
    return readdirSync(snapshot).some((name) => name.endsWith('.safetensors') && existsSync(join(snapshot, name)));
  } catch {
    return false;
  }
}

/** What a folder holds, in bytes (the blobs of a model being downloaded, partial files too). */
function bytesIn(dir) {
  let total = 0;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) total += bytesIn(path);
      else if (entry.isFile()) total += statSync(path).size;
    }
  } catch {
    // Not there yet.
  }
  return total;
}

const handMade = () => Boolean(process.env.OPENADSTUDIO_VOICE_PYTHON);
/** The Python that runs the helper, and the helper. */
const engine = () => ({ python: process.env.OPENADSTUDIO_VOICE_PYTHON || venvPython(), helper: process.env.OPENADSTUDIO_VOICE_HELPER || HELPER });

/** Whether this computer can run it: a Mac with Apple silicon (or an engine named by hand). */
export const voiceSupported = ({ platform = process.platform, arch = process.arch } = {}) => handMade() || (platform === 'darwin' && arch === 'arm64');

// ------------------------------------------------------------------ status

let installing = null;

/** The free space where the models go, in GB, or null when it cannot be read. */
function freeGb(dir) {
  for (let at = dir; at; at = at === join(at, '..') ? null : join(at, '..')) {
    if (!existsSync(at)) continue;
    try {
      const { bavail, bsize } = statfsSync(at);
      return Math.round(((bavail * bsize) / 1e9) * 10) / 10;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Where the local voice stands, for the page: `unsupported` (not a Mac with Apple silicon), `installing` (with the
 * step and how much is downloaded), `ready`, or `missing` (with what installing would take on disk, the space free,
 * and why the last install failed, if it did). Cheap: it only looks at files.
 */
export function localVoiceStatus() {
  if (!voiceSupported()) return { status: 'unsupported', why: 'Your voice on this Mac needs a Mac with Apple silicon (M1 or newer).' };
  if (installing) return { status: 'installing', step: installing.step, ...(installing.total_gb ? { done_gb: Math.min(installing.total_gb, Math.round((bytesInAll(installing.repos) / 1e9 - installing.had_gb) * 10) / 10), total_gb: installing.total_gb } : {}) };
  if (handMade()) return { status: 'ready', models: VOICE_ENGINE.models };
  const missing = Object.entries(VOICE_ENGINE.models).filter(([, repo]) => !modelOnDisk(repo));
  const ready = readJson(readyFile());
  if (ready?.package === VOICE_ENGINE.package && existsSync(venvPython()) && !missing.length) return { status: 'ready', models: VOICE_ENGINE.models };
  const need = missing.reduce((sum, [kind]) => sum + VOICE_ENGINE.gb[kind], 0) + (existsSync(venvPython()) && ready ? 0 : VOICE_ENGINE.gb.venv);
  const failed = readJson(failedFile());
  return { status: 'missing', disk_gb: Math.round(need * 10) / 10, free_gb: freeGb(hubDir()), ...(failed?.error ? { error: String(failed.error).slice(0, 400) } : {}) };
}

const bytesInAll = (repos) => repos.reduce((sum, repo) => sum + bytesIn(join(repoDir(repo), 'blobs')), 0);

// ------------------------------------------------------------------ running the helper

let queue = Promise.resolve();

/**
 * Runs one command of the helper (scripts/voice/ming.py) with `request` on its stdin, one at a time (each loads models
 * of several GB). Answers the last JSON line it printed; `onLine` sees every one before. Offline unless `offline` is
 * false (only the download goes on the network).
 */
export function runVoice(command, request = {}, { signal = null, timeoutMs = 15 * 60_000, offline = true, onLine = null } = {}) {
  const run = queue.then(() => spawnHelper(command, request, { signal, timeoutMs, offline, onLine }));
  queue = run.catch(() => {});
  return run;
}

function spawnHelper(command, request, { signal, timeoutMs, offline, onLine }) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted?.();
    const { python, helper } = engine();
    // A Python script is run isolated (-I): no user site packages, nothing from the current folder.
    const args = helper.endsWith('.py') ? ['-I', helper, command] : [helper, command];
    const env = { ...process.env, HF_HUB_DISABLE_TELEMETRY: '1', TOKENIZERS_PARALLELISM: 'false', PYTHONUNBUFFERED: '1' };
    if (offline) Object.assign(env, { HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1' });
    let child;
    try {
      child = spawn(python, args, { stdio: ['pipe', 'pipe', 'pipe'], env, windowsHide: true });
    } catch (error) {
      reject(new UserError(`Your voice on this Mac could not start: ${error.message}`));
      return;
    }
    let buffer = '';
    let last = null;
    let err = '';
    const take = (line) => {
      if (!line.trim()) return;
      try {
        last = JSON.parse(line);
      } catch {
        return;
      }
      onLine?.(last);
    };
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) take(line);
    });
    child.stderr.on('data', (chunk) => {
      err = (err + chunk).slice(-4000);
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    const abort = () => child.kill('SIGKILL');
    signal?.addEventListener('abort', abort, { once: true });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(new UserError(`Your voice on this Mac could not start: ${error.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      take(buffer);
      if (signal?.aborted) return reject(signal.reason ?? new Error('Stopped.'));
      if (last?.ok === true && code === 0) return resolve(last);
      const said = last?.error ?? err.trim().split('\n').filter(Boolean).slice(-2).join(' ');
      reject(new UserError(`Your voice on this Mac stopped: ${String(said || `code ${code}`).slice(0, 400)}`));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(request));
  });
}

// ------------------------------------------------------------------ installing

/** A program on the PATH (and where uv and Homebrew put theirs), or null. */
function which(name) {
  const dirs = [...String(process.env.PATH ?? '').split(delimiter), join(homedir(), '.local', 'bin'), join(homedir(), '.cargo', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  for (const dir of dirs.filter(Boolean)) {
    const path = join(dir, name);
    try {
      if (statSync(path).isFile()) return path;
    } catch {
      // Not here.
    }
  }
  return null;
}

/** Runs a program to its end: `{ code, stdout, stderr }` (the end of each). */
function exec(bin, args, { timeoutMs = 30 * 60_000, signal = null } = {}) {
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    let child;
    try {
      child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, HF_HUB_DISABLE_TELEMETRY: '1' }, windowsHide: true });
    } catch (error) {
      resolve({ code: -1, stdout: '', stderr: error.message });
      return;
    }
    child.stdout.on('data', (chunk) => (out = (out + chunk).slice(-4000)));
    child.stderr.on('data', (chunk) => (err = (err + chunk).slice(-4000)));
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    signal?.addEventListener('abort', () => child.kill('SIGKILL'), { once: true });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout: out, stderr: error.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: out, stderr: err });
    });
  });
}

const tail = (result) => String(result.stderr || result.stdout || '').trim().split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300);

/** A Python that runs mlx-audio (3.10 to 3.13), 3.12 first, or null. */
async function findPython(run) {
  for (const name of ['python3.12', 'python3.13', 'python3.11', 'python3.10', 'python3']) {
    const path = which(name);
    if (!path) continue;
    const result = await run(path, ['-c', 'import sys; print(sys.version_info[0], sys.version_info[1])'], { timeoutMs: 20_000 });
    const version = result.stdout.trim().split(/\s+/).map(Number);
    if (result.code === 0 && pythonFits(version)) return path;
  }
  return null;
}

/**
 * Installs the local voice, on the owner's click only, in the background (localVoiceStatus follows it): a Python
 * 3.12 environment in `<home>/voice/venv` (with uv when it is there, else a Python 3.10 to 3.13 on the computer),
 * mlx-audio pinned, then the three models, then a check that every one loads from disk alone. `run` stands in for
 * running a program (tests).
 */
export function installLocalVoice({ run = exec } = {}) {
  if (!voiceSupported()) throw new UserError('Your voice on this Mac needs a Mac with Apple silicon (M1 or newer).');
  if (installing) return localVoiceStatus();
  if (handMade()) return localVoiceStatus();
  installing = { step: 'Getting ready', repos: [], had_gb: 0, total_gb: 0 };
  const step = (text) => {
    if (installing) installing.step = text;
  };
  const done = (async () => {
    mkdirSync(voiceDir(), { recursive: true, mode: 0o700 });
    rmSync(failedFile(), { force: true });
    const uv = which('uv');
    step('Making a Python environment for it');
    rmSync(venvDir(), { recursive: true, force: true });
    if (uv) {
      const made = await run(uv, ['venv', '--python', VOICE_ENGINE.python, venvDir()]);
      if (made.code !== 0) throw new UserError(`uv could not make the environment: ${tail(made)}`);
      step('Installing mlx-audio');
      const installed = await run(uv, ['pip', 'install', '--python', venvPython(), VOICE_ENGINE.package]);
      if (installed.code !== 0) throw new UserError(`mlx-audio could not be installed: ${tail(installed)}`);
    } else {
      const python = await findPython(run);
      if (!python) throw new UserError('It needs uv or Python 3.10 to 3.13. Install uv (brew install uv) and try again.');
      const made = await run(python, ['-m', 'venv', venvDir()]);
      if (made.code !== 0) throw new UserError(`Python could not make the environment: ${tail(made)}`);
      step('Installing mlx-audio');
      const installed = await run(venvPython(), ['-m', 'pip', 'install', '--disable-pip-version-check', VOICE_ENGINE.package]);
      if (installed.code !== 0) throw new UserError(`mlx-audio could not be installed: ${tail(installed)}`);
    }
    const repos = Object.values(VOICE_ENGINE.models);
    const missing = Object.entries(VOICE_ENGINE.models).filter(([, repo]) => !modelOnDisk(repo));
    if (missing.length) {
      Object.assign(installing, { repos: missing.map(([, repo]) => repo), total_gb: Math.round(missing.reduce((sum, [kind]) => sum + VOICE_ENGINE.gb[kind], 0) * 10) / 10 });
      installing.had_gb = bytesInAll(installing.repos) / 1e9;
      step('Downloading the voice models');
      await runVoice('download', { models: missing.map(([, repo]) => repo) }, { offline: false, timeoutMs: 6 * 3600_000, onLine: (line) => line.downloading && step(`Downloading ${line.downloading.split('/')[1]}`) });
    }
    step('Checking it works');
    const check = await runVoice('check', { models: repos }, { timeoutMs: 5 * 60_000 });
    const absent = repos.filter((repo) => !check.models?.[repo]);
    if (absent.length) throw new UserError(`These models are not complete: ${absent.join(', ')}. Try again.`);
    writeJson(readyFile(), { package: VOICE_ENGINE.package, mlx_audio: check.mlx_audio ?? null, models: VOICE_ENGINE.models, installed_at: new Date().toISOString() });
  })();
  // Waited for by installDone (tests): over once the status says so.
  installing.done = done
    .catch((error) => {
      try {
        writeJson(failedFile(), { error: String(error?.message ?? error).slice(0, 600), at: new Date().toISOString() });
      } catch {
        // The data folder could not be written: the page still shows it as not installed.
      }
    })
    .finally(() => {
      installing = null;
    });
  return localVoiceStatus();
}

/** The install in progress, to wait for it (tests), or null. */
export const installDone = () => installing?.done ?? null;

/** Throws what to do when the local voice cannot be used now. */
export function needLocalVoice() {
  const status = localVoiceStatus();
  if (status.status === 'ready') return;
  if (status.status === 'unsupported') throw new UserError(status.why);
  if (status.status === 'installing') throw new UserError('Your voice on this Mac is still being installed. Wait for it to finish.');
  throw new UserError('Your voice on this Mac is not installed. Install it under Connections, or choose one of the other voices.');
}

// ------------------------------------------------------------------ the sample and the takes

/**
 * The sample the owner's voice is copied from, cut from `source` (their clip's sound, or a recording of theirs with
 * speech) and kept in `dir` as `ref-<key>.wav` (44.1 kHz mono), `.txt` (what it says, as Qwen3-ASR heard it) and
 * `.json`. The key is made from the sound and the words, so the same sample is the same key. `label` says where it came
 * from, for the page. Answers `{ key, text, start, end }`.
 */
export async function makeReference(source, dir, { label = null, signal = null } = {}) {
  needLocalVoice();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const whole = join(dir, '.listen.wav');
  const cut = join(dir, '.ref.wav');
  try {
    try {
      await ffmpeg(['-i', source, '-t', String(REFERENCE.listen), '-vn', '-ac', '1', '-ar', String(REFERENCE.rate), '-c:a', 'pcm_s16le', whole], { signal, timeoutMs: 2 * 60_000 });
    } catch {
      throw new UserError('No sound could be read from that file.');
    }
    const { seconds } = await probe(whole);
    const { stderr } = await ffmpeg(['-loglevel', 'info', '-i', whole, '-af', `silencedetect=noise=${REFERENCE.noise}dB:d=${REFERENCE.pause}`, '-f', 'null', '-'], { signal, timeoutMs: 2 * 60_000 });
    const window = refWindow(parseSilences(stderr, seconds), seconds);
    if (!window) throw new UserError(`No part of it is ${REFERENCE.min} to ${REFERENCE.max} seconds of you talking followed by a short pause. Pick a recording where you talk calmly and pause between sentences.`);
    await ffmpeg(['-ss', window.start.toFixed(3), '-to', window.end.toFixed(3), '-i', whole, '-ac', '1', '-ar', String(REFERENCE.rate), '-c:a', 'pcm_s16le', cut], { signal, timeoutMs: 60_000 });
    const heard = await runVoice('transcribe', { asr: VOICE_ENGINE.models.asr, audio: cut }, { signal, timeoutMs: 5 * 60_000 });
    const text = String(heard.text ?? '').replace(/\s+/g, ' ').trim();
    if (words(text).length < 4) throw new UserError('Too few words could be heard in it. Pick a recording where you talk clearly.');
    const key = `ref${createHash('sha256').update(readFileSync(cut)).update('\n').update(text).digest('hex').slice(0, 16)}`;
    renameSync(cut, join(dir, `ref-${key}.wav`));
    writeFileSync(join(dir, `ref-${key}.txt`), `${text}\n`, { mode: 0o600 });
    writeJson(join(dir, `ref-${key}.json`), { key, source: label, start: window.start, end: window.end, seconds: Math.round((window.end - window.start) * 1000) / 1000, text, language: Array.isArray(heard.language) ? (heard.language[0] ?? null) : (heard.language ?? null), made_at: new Date().toISOString() });
    return { key, text, ...window };
  } finally {
    rmSync(whole, { force: true });
    rmSync(cut, { force: true });
  }
}

/**
 * Says `items` (`{ text, seed, out, min_seconds, max_seconds }`, `out` a WAV to write) in the voice of the reference
 * (`ref`, its `.wav` and `.txt` paths), in `lang`, with every word timed. Answers the helper's items, in order: `{ ok,
 * seconds, seed, words }` or `{ ok: false, error }`.
 */
export async function sayLocally(items, { ref, lang, signal = null }) {
  needLocalVoice();
  const refText = readFileSync(ref.text, 'utf8').trim();
  const answer = await runVoice('say', { model: VOICE_ENGINE.models.tts, aligner: VOICE_ENGINE.models.aligner, ref_audio: ref.audio, ref_text: refText, lang, items }, { signal, timeoutMs: Math.max(5 * 60_000, items.length * 60_000) });
  return Array.isArray(answer.items) ? answer.items : [];
}
