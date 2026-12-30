import { execFile } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { cpus, homedir } from 'node:os';
import { dirname, join, posix, win32 } from 'node:path';

import { findChrome } from '../chrome.mjs';
import { VERSION, dataFolder, onServer, readJson, writeJson } from '../config.mjs';
import { videoTools } from '../media.mjs';
import { LISTENER } from '../shoot.mjs';
import { whisperModel } from '../theirs.mjs';
import { UserError } from '../workspace.mjs';
import { canProxy, proxyHere } from './proxy.mjs';

/**
 * What this computer has to draw and cut with, what it lacks, and the exact command for each system. It looks and it
 * says: it installs nothing.
 *
 * Finding ffmpeg is most of the work. An agent starts its programs with a short PATH, and the ffmpeg that is on it may
 * not do: Homebrew's plain one has no captions (no libass) and no letters (no freetype) since 9.1. The one that has them,
 * `ffmpeg-full`, is never put on the PATH, so it is looked for in its own folder. On Windows winget's is not on the PATH
 * of a program that was open when it was installed.
 */

/** A Mac with Apple's processor, also when this Node was built for Intel. */
const machine = () => (process.platform === 'darwin' && /^Apple/.test(cpus()[0]?.model ?? '') ? 'arm64' : process.arch);

const listed = (dir) => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/** The folders an ffmpeg may be in, in the order they are asked: the PATH first. */
export function ffmpegPlaces({ platform = process.platform, env = process.env, home = homedir(), list = listed } = {}) {
  const at = platform === 'win32' ? win32 : posix;
  const path = String(env.PATH ?? env.Path ?? '').split(at.delimiter).filter(Boolean);
  const own = [...['.openadstudio', '.openads'].map((folder) => at.join(home, folder, 'bin')), at.join(home, 'bin')];
  const brew = env.HOMEBREW_PREFIX ? [at.join(env.HOMEBREW_PREFIX, 'opt', 'ffmpeg-full', 'bin')] : [];
  let usual;
  if (platform === 'win32') {
    const programs = env.ProgramFiles ?? env.PROGRAMFILES ?? 'C:\\Program Files';
    const winget = [at.join(env.LOCALAPPDATA ?? at.join(home, 'AppData', 'Local'), 'Microsoft', 'WinGet'), at.join(programs, 'WinGet')];
    // A package of winget is unpacked in a folder that carries its version: `Gyan.FFmpeg_…\ffmpeg-9.1-full_build\bin`.
    const unpacked = winget.flatMap((root) => {
      const packages = at.join(root, 'Packages');
      return list(packages)
        .filter((name) => /ffmpeg/i.test(name))
        .flatMap((name) => list(at.join(packages, name)).filter((inner) => !/\.\w{3}$/.test(inner)).map((inner) => at.join(packages, name, inner, 'bin')));
    });
    usual = [...winget.map((root) => at.join(root, 'Links')), ...unpacked, at.join(env.ProgramData ?? 'C:\\ProgramData', 'chocolatey', 'bin'), at.join(home, 'scoop', 'shims'), at.join(home, 'scoop', 'apps', 'ffmpeg', 'current', 'bin'), 'C:\\ffmpeg\\bin', at.join(programs, 'ffmpeg', 'bin')];
  } else if (platform === 'darwin') usual = [...brew, '/opt/homebrew/opt/ffmpeg-full/bin', '/usr/local/opt/ffmpeg-full/bin', '/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin'];
  else usual = [...brew, '/home/linuxbrew/.linuxbrew/opt/ffmpeg-full/bin', at.join(home, '.linuxbrew', 'opt', 'ffmpeg-full', 'bin'), '/home/linuxbrew/.linuxbrew/bin', '/usr/local/bin', '/usr/bin', '/snap/bin', at.join(home, '.local', 'bin')];
  return [...new Set([...path, ...usual, ...own])];
}

const answerOf = (file, args) => new Promise((done) => execFile(file, args, { timeout: 15_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => done(error ? null : String(stdout))));

/** What an ffmpeg can do, from what it says of itself. `lacks` holds what it cannot, in the words of the doctor. */
export async function lookAt({ ffmpeg, ffprobe }, ask = answerOf) {
  const [version, filters, encoders, probe] = await Promise.all([ask(ffmpeg, ['-hide_banner', '-version']), ask(ffmpeg, ['-hide_banner', '-filters']), ask(ffmpeg, ['-hide_banner', '-encoders']), ask(ffprobe, ['-hide_banner', '-version'])]);
  if (version === null) return null;
  const has = (list, name) => new RegExp(`^\\s*\\S+\\s+${name}\\s`, 'm').test(list ?? '');
  const lacks = [
    has(filters, 'ass') ? null : 'captions',
    has(filters, 'drawtext') ? null : 'letters on pictures',
    has(encoders, 'libx264') ? null : 'H.264 video',
    has(encoders, 'aac') ? null : 'AAC sound',
    probe === null ? 'ffprobe beside it' : null,
  ].filter(Boolean);
  return { ffmpeg, ffprobe, version: version.match(/ffmpeg version (\S+)/)?.[1] ?? null, lacks, whisper: has(filters, 'whisper') };
}

/**
 * The one to use of those that were found: the one the person named when it does, else the first that has everything and
 * hears words, else the first that has everything, else the one that lacks the least (which is what the doctor speaks of).
 */
export function bestOf(found) {
  const good = found.filter((one) => !one.lacks.length);
  return good.find((one) => one.named) ?? good.find((one) => one.whisper) ?? good[0] ?? [...found].sort((one, other) => one.lacks.length - other.lacks.length)[0] ?? null;
}

let named = null;
let tools = null;

/**
 * Finds the ffmpeg to use and leaves it said where the rest of the code asks (`OPENADSTUDIO_FFMPEG`, media.mjs). Asked again
 * each time while there is none that does: somebody may be installing it.
 */
export async function findTools({ refresh = false, places = null } = {}) {
  if (tools && !tools.lacks.length && !refresh) return tools;
  // What the person said, before this wrote its own choice in the same place.
  named ??= { ffmpeg: process.env.OPENADSTUDIO_FFMPEG || null, ffprobe: process.env.OPENADSTUDIO_FFPROBE || null };
  const exe = process.platform === 'win32' ? '.exe' : '';
  const pairs = (places ?? ffmpegPlaces()).map((dir) => ({ ffmpeg: join(dir, `ffmpeg${exe}`), ffprobe: join(dir, `ffprobe${exe}`) })).filter((one) => existsSync(one.ffmpeg));
  const beside = named.ffmpeg && join(dirname(named.ffmpeg), `ffprobe${exe}`);
  const mine = named.ffmpeg ? [{ ffmpeg: named.ffmpeg, ffprobe: named.ffprobe ?? (existsSync(beside) ? beside : 'ffprobe'), named: true }] : [];
  const found = (await Promise.all([...mine, ...pairs].map(async (one) => ({ ...(await lookAt(one)), named: Boolean(one.named) })))).filter((one) => one.ffmpeg);
  const best = bestOf(found);
  tools = best;
  if (best && !best.lacks.length) {
    process.env.OPENADSTUDIO_FFMPEG = best.ffmpeg;
    process.env.OPENADSTUDIO_FFPROBE = best.ffprobe;
  }
  await videoTools({ refresh: true });
  return best;
}

/** The ffmpeg to draw with, or the words that say what to install. */
export async function needTools() {
  const found = await findTools();
  if (found && !found.lacks.length) return found;
  if (onServer()) throw new UserError('What draws and cuts the videos is not ready on the server of OpenAdStudio. Tell them, and try again later: nothing you wrote is lost.');
  const { ffmpeg } = commandsFor();
  throw new UserError(`${found ? `The ffmpeg of this computer (${found.ffmpeg}) cannot do it: it has no ${found.lacks.join(', no ')}.` : 'This computer has no ffmpeg, the free program the videos are drawn and cut with.'} Tell them, and once they say yes: ${ffmpeg.do} Then call the same tool again: nothing is lost.`);
}

/** Where the listener's model is kept, shared by every folder of this computer: it is 148 MB. */
export const listenerDir = (home = homedir()) => join(dataFolder(home), 'whisper');

/** What the listener's file is, in words, and where it comes from. */
export const LISTENER_FILE = `${Math.round(LISTENER.bytes / 1e6)} MB, from ${new URL(LISTENER.url).hostname}`;
/** Beside where the listener's file goes: when it was last tried to be brought and why it did not come. */
const triedFile = () => join(listenerDir(), 'last-try.json');
/** Writes down why the listener's file did not come, for the doctor; or, without `why`, that it did. */
export function noteListener(why = null) {
  try {
    if (why) writeJson(triedFile(), { at: new Date().toISOString(), why });
    else rmSync(triedFile(), { force: true });
  } catch {
    // The folder cannot be written, which is why it did not come: whoever asked was told.
  }
}

/** Says to the rest of the code where the listener's model is, when it is here (theirs.mjs whisperModel). */
export function pointToListener() {
  const file = join(listenerDir(), LISTENER.file);
  if (!process.env.OPENADSTUDIO_WHISPER_MODEL && existsSync(file)) process.env.OPENADSTUDIO_WHISPER_MODEL = file;
  return whisperModel();
}

/**
 * The ready-made ffmpeg for Macs with an Intel processor, and the SHA-256 of the two files it comes in. A computer runs what
 * they hold, so nobody is told to bring them without both: a file that is not the one looked at is not even unpacked.
 */
export const INTEL_FFMPEG = { version: '9.1', sha256: { ffmpeg: null, ffprobe: null } };

/** The command that brings it, or null while its files are not known. */
function intelCommand({ version, sha256 }) {
  const both = ['ffmpeg', 'ffprobe'];
  if (!both.every((name) => /^[0-9a-f]{64}$/.test(sha256[name] ?? ''))) return null;
  const brings = both.map((name) => `curl -fL -o ${name}.zip https://evermeet.cx/ffmpeg/${name}-${version}.zip`);
  return ['mkdir -p ~/.openadstudio/bin', 'cd ~/.openadstudio/bin', ...brings, `printf '%s  %s\\n' ${both.map((name) => `${sha256[name]} ${name}.zip`).join(' ')} | shasum -a 256 -c -`, ...both.map((name) => `unzip -o ${name}.zip`), 'rm ffmpeg.zip ffprobe.zip'].join(' && ');
}

/**
 * What to do for each thing that is missing, by system. Every command was looked up on 23 Dec 2026: Homebrew has
 * `ffmpeg-full` ready made for Apple's processor and for Linux, and none for Intel Macs, which would build it for an hour.
 */
export function commandsFor({ platform = process.platform, arch = machine(), exists = existsSync, intel = INTEL_FFMPEG } = {}) {
  if (platform === 'darwin') {
    const brew = 'Homebrew itself comes from https://brew.sh.';
    const full = { do: '`brew install ffmpeg-full` (not plain `ffmpeg`: Homebrew makes that one without captions).', note: `OpenAdStudio finds it in its own folder: nothing else has to be set. ${brew}` };
    const quick = intelCommand(intel);
    const loose = quick
      ? { do: `\`${quick}\``, note: 'It is the ready-made ffmpeg for Macs with an Intel processor (https://evermeet.cx/ffmpeg/), checked before it is unpacked. It does not hear words.' }
      : { do: full.do, note: `On a Mac with an Intel processor Homebrew builds it there, which takes about an hour. ${full.note}` };
    return {
      ffmpeg: arch === 'arm64' ? full : loose,
      listener: arch === 'arm64' ? full : { do: 'Nothing: no ready-made ffmpeg for Intel Macs hears words.', note: null },
      chrome: { do: '`brew install --cask google-chrome`, or https://www.google.com/chrome/.', note: null },
      node: { do: '`brew install node`, or https://nodejs.org/en/download.', note: null },
    };
  }
  if (platform === 'win32') {
    const winget = { do: '`winget install --id Gyan.FFmpeg --exact`.', note: 'It has everything, captions and words included.' };
    return { ffmpeg: winget, listener: winget, chrome: { do: '`winget install --id Google.Chrome --exact`.', note: null }, node: { do: '`winget install --id OpenJS.NodeJS.LTS --exact`.', note: null } };
  }
  const by = [
    ['/usr/bin/apt-get', { do: '`sudo apt install ffmpeg`.', note: null }],
    ['/usr/bin/dnf', { do: '`sudo dnf swap ffmpeg-free ffmpeg --allowerasing`, with RPM Fusion turned on first (https://rpmfusion.org/Configuration).', note: 'The one Fedora brings cannot write H.264.' }],
    ['/usr/bin/pacman', { do: '`sudo pacman -S ffmpeg`.', note: null }],
  ].find(([file]) => exists(file))?.[1] ?? { do: 'Install ffmpeg with the package manager of this system.', note: null };
  return {
    ffmpeg: by,
    listener: { do: '`brew install ffmpeg-full`, with Homebrew for Linux (https://brew.sh).', note: 'The ffmpeg of Linux distributions draws captions and does not hear words.' },
    chrome: { do: 'https://www.google.com/chrome/, or the `chromium` of this system.', note: null },
    node: { do: 'https://nodejs.org/en/download.', note: null },
  };
}

const SYSTEMS = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' };

/** What there is, in a known shape. */
export async function examine({ refresh = false } = {}) {
  const found = await findTools({ refresh });
  const ready = Boolean(found) && !found.lacks.length;
  const proxy = proxyHere();
  return {
    version: VERSION,
    platform: process.platform,
    system: SYSTEMS[process.platform] ?? process.platform,
    arch: machine(),
    node: { version: process.versions.node, ok: Number(process.versions.node.split('.')[0]) >= 20 },
    ffmpeg: found ? { file: found.ffmpeg, version: found.version, ok: ready, lacks: found.lacks } : null,
    hears: ready && found.whisper,
    model: Boolean(pointToListener()),
    tried: readJson(triedFile()),
    chrome: findChrome(),
    voices: process.platform === 'darwin',
    proxy: proxy ? { name: proxy.name, used: proxy.used, why: proxy.why } : null,
  };
}

/**
 * What every request to OpenAdStudio says of this computer, for the page: no path, no name of anybody. A Mac with an Intel
 * processor is said apart: the page has a command for each system it knows, and Homebrew's would build there for an hour.
 */
export function aboutHere({ version, platform, system, arch, ffmpeg, hears, chrome }) {
  const plain = (text) => String(text).replace(/[^\w.+ -]/g, '').slice(0, 40);
  return `${plain(version)}; ${plain(system)}${platform === 'darwin' && arch !== 'arm64' ? ' on Intel' : ''}; ffmpeg ${ffmpeg?.ok ? plain(ffmpeg.version ?? 'unknown') : 'none'}; whisper ${hears ? 'yes' : 'no'}; chrome ${chrome ? 'yes' : 'no'}`;
}

/** What the doctor tells the agent: what is ready, and for what is missing, what it is for, what works without it and the command. */
export function doctorText(here, commands = commandsFor({ platform: here.platform, arch: here.arch })) {
  const ready = [];
  const missing = [];
  const lack = (name, without, { do: command, note }, must = false) => missing.push(`- ${name}. ${without}\n  ${must ? 'Needed' : 'If they want it'}: ${command}${note ? ` ${note}` : ''}`);

  if (here.node.ok) ready.push(`- Node ${here.node.version}.`);
  else lack(`Node 20 or newer (this is ${here.node.version})`, 'Without it nothing here works.', commands.node, true);

  const without = 'Without it no scene can be drawn, drafted or finished on this computer. Research, results and approving on the dashboard go on as always.';
  if (here.ffmpeg?.ok) ready.push(`- ffmpeg ${here.ffmpeg.version ?? ''} at ${here.ffmpeg.file}: it draws, writes captions and cuts.`);
  else if (here.ffmpeg) lack(`An ffmpeg that can do it: the one at ${here.ffmpeg.file} has no ${here.ffmpeg.lacks.join(', no ')}`, without, commands.ffmpeg, true);
  else lack('ffmpeg', without, commands.ffmpeg, true);

  const unheard = 'Without it captions follow the times of the script and the sound of the film, and may come a little before or after the word.';
  if (here.hears && here.model) ready.push('- The listener: captions come on the word that is said.');
  else if (here.hears && here.tried?.why) lack(`The file of the listener (${LISTENER_FILE}). It could not be brought the last time, on ${String(here.tried.at).slice(0, 10)}: ${String(here.tried.why).replace(/\.$/, '')}`, unheard, { do: `download ${LISTENER.url} in a browser and put it at ${join(listenerDir(), LISTENER.file)}.`, note: 'It is also tried again by itself, the next time there is something to hear.' });
  else if (here.hears) ready.push(`- The listener: this ffmpeg hears words. Its file (${LISTENER_FILE}) is downloaded by itself, once, the first time there is something to hear.`);
  else if (here.ffmpeg?.ok) lack('The listener (an ffmpeg that hears words)', unheard, commands.listener);

  if (here.chrome) ready.push(`- A browser for the product's cards, at ${here.chrome}.`);
  else lack('Google Chrome', "Without it the product's cards come plain, with no animation, and a competitor's video is not brought by itself.", commands.chrome);

  if (here.voices) ready.push("- Voices for the free drafts: this Mac's own.");
  if (here.proxy?.used) ready.push(`- The proxy of this network, as ${here.proxy.name} says it: what is asked of OpenAdStudio goes through it.`);
  else if (here.proxy?.why) lack(`The way out through the proxy that ${here.proxy.name} says. ${here.proxy.why}`, 'Where a network is only left through its proxy, nothing here reaches OpenAdStudio without it.', canProxy(here.node.version) ? { do: `write it in ${here.proxy.name} as http://<its address>:<its port>.`, note: null } : commands.node);
  const said = here.voices ? '' : '\n\nThe free drafts have no voices on this system. The real videos have theirs: they come with the film.';

  const must = missing.some((line) => line.includes('\n  Needed'));
  return [
    `OpenAdStudio' helper ${here.version} on ${here.system} (${here.arch === 'arm64' ? 'ARM' : here.arch}).`,
    ready.length ? `\nReady:\n${ready.join('\n')}` : '',
    missing.length ? `\nMissing:\n${missing.join('\n')}` : '\nNothing is missing.',
    said,
    missing.length ? `\n${must ? 'Tell them what is needed and what for' : 'Everything needed is here. Tell them what they could add and what for'}, and run a command only once they say yes. Then call doctor again.` : '',
  ].filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n');
}
