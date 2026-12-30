// The parts of what draws (server/helper): what it finds and says of a computer, the folder it works in, and the brief it
// gives the agent. The work itself, from the ticket to what is sent, is in test/web-helper-work.test.mjs.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { dir, sweep } from './fixtures/web-helper/sealed.mjs';

const doctor = await import('../server/helper/doctor.mjs');
const mirrors = await import('../server/helper/mirror.mjs');
const { briefText, changed } = await import('../server/helper/brief.mjs');
const { linesAtOnce } = await import('../server/helper/index.mjs');
const { pictureAt, plainText } = await import('../server/helper/steps.mjs');
const { whereWrong } = await import('../server/plain.mjs');
const { renderPrompt } = await import('../server/tasks.mjs');
const { UserError, readWorkspace, workspaceDir } = await import('../server/workspace.mjs');
const { businessIn, planOf, scene } = await import('./fixtures/web-helper/business.mjs');
after(sweep);

let count = 0;
const scratch = (name = 'folder') => {
  const folder = join(realpathSync(dir), `${name}-${(count += 1)}`);
  mkdirSync(folder, { recursive: true });
  return folder;
};
const windows = process.platform === 'win32';

// ---------------------------------------------------------------- the computer

test('ffmpeg is looked for where each system puts it, also where nothing says so', () => {
  const mac = doctor.ffmpegPlaces({ platform: 'darwin', env: { PATH: '/usr/bin:/bin' }, home: '/Users/ana', list: () => [] });
  assert.deepEqual(mac.slice(0, 2), ['/usr/bin', '/bin']);
  // Homebrew never puts ffmpeg-full on the PATH, and its plain one draws no captions.
  assert.ok(mac.indexOf('/opt/homebrew/opt/ffmpeg-full/bin') > 0 && mac.indexOf('/opt/homebrew/opt/ffmpeg-full/bin') < mac.indexOf('/opt/homebrew/bin'));
  assert.ok(mac.includes('/usr/local/opt/ffmpeg-full/bin'));
  assert.ok(mac.includes('/Users/ana/.openads/bin'));
  assert.ok(doctor.ffmpegPlaces({ platform: 'darwin', env: { PATH: '', HOMEBREW_PREFIX: '/Volumes/work/brew' }, home: '/Users/ana', list: () => [] }).includes('/Volumes/work/brew/opt/ffmpeg-full/bin'));

  // Windows: the PATH has another name, another separator and drive letters, and winget unpacks in a folder with its version.
  const packages = 'C:\\Users\\Ana María\\AppData\\Local\\Microsoft\\WinGet\\Packages';
  const list = (folder) => ({ [packages]: ['Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe', 'Git.Git_Microsoft.Winget.Source_8wekyb3d8bbwe'], [`${packages}\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe`]: ['ffmpeg-9.1-full_build', 'readme.txt'] })[folder] ?? [];
  const pc = doctor.ffmpegPlaces({ platform: 'win32', env: { Path: 'C:\\Windows\\system32;D:\\my tools\\bin', LOCALAPPDATA: 'C:\\Users\\Ana María\\AppData\\Local', ProgramFiles: 'C:\\Program Files' }, home: 'C:\\Users\\Ana María', list });
  assert.deepEqual(pc.slice(0, 2), ['C:\\Windows\\system32', 'D:\\my tools\\bin']);
  assert.ok(pc.includes('C:\\Users\\Ana María\\AppData\\Local\\Microsoft\\WinGet\\Links'));
  assert.ok(pc.includes(`${packages}\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-9.1-full_build\\bin`));
  assert.ok(!pc.some((one) => /Git\.Git|readme/.test(one)));

  const linux = doctor.ffmpegPlaces({ platform: 'linux', env: { PATH: '/usr/bin' }, home: '/home/ana', list: () => [] });
  assert.ok(linux.includes('/home/linuxbrew/.linuxbrew/opt/ffmpeg-full/bin') && linux.includes('/usr/bin'));
});

/** What a program that says it is ffmpeg answers, as the real ones do. */
const says = ({ filters = [], encoders = [], version = '9.1' }) => async (_file, args) =>
  args.includes('-version') ? `ffmpeg version ${version} Copyright (c) 2000-2026` : args.includes('-filters') ? `Filters:\n${filters.map((name) => ` .. ${name.padEnd(17)} V->V       Something.`).join('\n')}\n` : `Encoders:\n${encoders.map((name) => ` V....D ${name.padEnd(20)} Something`).join('\n')}\n`;

test('an ffmpeg is judged by what it can do, not by being there', async () => {
  const at = { ffmpeg: '/x/ffmpeg', ffprobe: '/x/ffprobe' };
  const full = await doctor.lookAt(at, says({ filters: ['ass', 'drawtext', 'whisper'], encoders: ['libx264', 'aac'] }));
  assert.deepEqual([full.version, full.lacks, full.whisper], ['9.1', [], true]);
  // Homebrew's plain one since 9.1. `aspect` and `libx264rgb` are other things.
  const plain = await doctor.lookAt(at, says({ filters: ['aspect', 'scale'], encoders: ['libx264', 'libx264rgb', 'aac'] }));
  assert.deepEqual([plain.lacks, plain.whisper], [['captions', 'letters on pictures'], false]);
  const fedora = await doctor.lookAt(at, says({ filters: ['ass', 'drawtext'], encoders: ['libx264rgb', 'aac'] }));
  assert.deepEqual(fedora.lacks, ['H.264 video']);
  const alone = await doctor.lookAt(at, async (file, args) => (file.endsWith('ffprobe') ? null : says({ filters: ['ass', 'drawtext'], encoders: ['libx264', 'aac'] })(file, args)));
  assert.deepEqual(alone.lacks, ['ffprobe beside it']);
  assert.equal(await doctor.lookAt(at, async () => null), null);

  assert.equal(doctor.bestOf([plain, fedora, full]), full);
  assert.equal(doctor.bestOf([{ ...full, whisper: false, id: 1 }, { ...full, id: 2 }]).id, 2, 'the one that hears words, when both can draw');
  assert.equal(doctor.bestOf([{ ...full, id: 1 }, { ...full, whisper: false, named: true, id: 2 }]).id, 2, 'the one they named');
  assert.equal(doctor.bestOf([{ ...full, id: 1 }, { ...plain, named: true, id: 2 }]).id, 1, 'unless it cannot do it');
  assert.equal(doctor.bestOf([plain, fedora]), fedora);
  assert.equal(doctor.bestOf([]), null);
});

test('the ffmpeg that can draw is the one used, wherever it is on the list', { skip: windows ? 'a script is no program there' : false }, async () => {
  const make = (folder, filters) => {
    for (const name of ['ffmpeg', 'ffprobe']) {
      const file = join(folder, name);
      writeFileSync(file, `#!/bin/sh\ncase "$*" in *-version*) echo "ffmpeg version 9.1 Copyright" ;; *-filters*) printf '${filters.map((one) => ` .. ${one} V->V x\\n`).join('')}' ;; *-encoders*) printf ' V....D libx264 x\\n A....D aac x\\n' ;; esac\n`);
      chmodSync(file, 0o755);
    }
    return folder;
  };
  const [plain, full] = [make(scratch('plain'), ['scale']), make(scratch('its own folder, not on the path'), ['ass', 'drawtext', 'whisper'])];
  const lacking = await doctor.findTools({ places: [plain], refresh: true });
  assert.deepEqual([lacking.ffmpeg, lacking.lacks], [join(plain, 'ffmpeg'), ['captions', 'letters on pictures']]);
  assert.equal(process.env.OPENADSTUDIO_FFMPEG, undefined, 'one that does not do is not handed to the rest of the code');
  const found = await doctor.findTools({ places: [plain, full], refresh: true });
  assert.deepEqual([found.ffmpeg, found.lacks, found.whisper], [join(full, 'ffmpeg'), [], true]);
  assert.equal(process.env.OPENADSTUDIO_FFMPEG, join(full, 'ffmpeg'));
  assert.equal(process.env.OPENADSTUDIO_FFPROBE, join(full, 'ffprobe'));
  delete process.env.OPENADSTUDIO_FFMPEG;
  delete process.env.OPENADSTUDIO_FFPROBE;
});

test('each system is told its own command, and what works without each thing', () => {
  const does = (platform, arch, there = []) => doctor.commandsFor({ platform, arch, exists: (file) => there.includes(file) });
  assert.match(does('darwin', 'arm64').ffmpeg.do, /^`brew install ffmpeg-full`/);
  // Homebrew has none ready made for an Intel Mac. The one there is comes only with what its files are checked against.
  const intel = (sha256) => doctor.commandsFor({ platform: 'darwin', arch: 'x64', intel: { version: '9.1', sha256 } }).ffmpeg;
  const [one, two] = ['a'.repeat(64), 'b'.repeat(64)];
  for (const known of [{ ffmpeg: null, ffprobe: null }, { ffmpeg: one, ffprobe: null }, { ffmpeg: one, ffprobe: 'b' }]) {
    assert.match(intel(known).do, /^`brew install ffmpeg-full`/);
    assert.match(intel(known).note, /about an hour/);
  }
  const { do: brings } = intel({ ffmpeg: one, ffprobe: two });
  assert.match(brings, new RegExp(`ffmpeg-9\\.1\\.zip .*ffprobe-9\\.1\\.zip && printf .* ${one} ffmpeg\\.zip ${two} ffprobe\\.zip \\| shasum -a 256 -c - && unzip`));
  for (const known of Object.values(doctor.INTEL_FFMPEG.sha256)) assert.ok(known === null || /^[0-9a-f]{64}$/.test(known));
  assert.match(does('win32', 'x64').ffmpeg.do, /^`winget install --id Gyan\.FFmpeg --exact`/);
  assert.match(does('linux', 'x64', ['/usr/bin/apt-get']).ffmpeg.do, /^`sudo apt install ffmpeg`/);
  assert.match(does('linux', 'x64', ['/usr/bin/dnf']).ffmpeg.do, /ffmpeg-free ffmpeg --allowerasing/);
  assert.match(does('linux', 'x64', ['/usr/bin/pacman']).ffmpeg.do, /pacman/);
  assert.match(does('linux', 'arm64').ffmpeg.do, /package manager/);

  const here = { version: '0.3.0', platform: 'darwin', system: 'macOS', arch: 'arm64', node: { version: '22.1.0', ok: true }, ffmpeg: { file: '/opt/homebrew/bin/ffmpeg', version: '9.1', ok: false, lacks: ['captions', 'letters on pictures'] }, hears: false, model: false, chrome: null, voices: true };
  const bare = doctor.doctorText(here);
  assert.match(bare, /the one at \/opt\/homebrew\/bin\/ffmpeg has no captions, no letters on pictures/);
  assert.match(bare, /Needed: `brew install ffmpeg-full`/);
  assert.match(bare, /Research, results and approving on the dashboard go on as always/);
  assert.match(bare, /If they want it: `brew install --cask google-chrome`/);
  assert.match(bare, /run a command only once they say yes/);
  const whole = doctor.doctorText({ ...here, ffmpeg: { file: '/x/ffmpeg', version: '9.1', ok: true, lacks: [] }, hears: true, model: true, chrome: '/Applications/Chrome' });
  assert.match(whole, /Nothing is missing\./);
  assert.doesNotMatch(whole, /Missing:|Needed|say yes/);
  // The listener's file did not come: what kept it from coming, and how to put it there by hand.
  const deaf = doctor.doctorText({ ...here, ffmpeg: { file: '/x/ffmpeg', version: '9.1', ok: true, lacks: [] }, hears: true, model: false, tried: { at: '2026-12-23T09:00:00.000Z', why: 'There is no room on this disk.' }, chrome: '/Applications/Chrome' });
  assert.match(deaf, /Missing:\n- The file of the listener \(148 MB, from huggingface\.co\)\. It could not be brought the last time, on 2026-12-23: There is no room on this disk\. Without it nobody writes down what is said in a competitor's video/);
  assert.match(deaf, /If they want it: download https:\/\/huggingface\.co\/\S+ in a browser and put it at \S+\.openadstudio\/whisper\/\S+\.bin\. It is also tried again by itself/);
  assert.doesNotMatch(deaf, /Nothing is missing/);
  // The way out of a company's network: gone through, or why it cannot be.
  const network = (proxy, version = '22.23.5') => doctor.doctorText({ ...here, node: { version, ok: true }, ffmpeg: { file: '/x/ffmpeg', version: '9.1', ok: true, lacks: [] }, hears: true, model: true, chrome: '/Applications/Chrome', proxy });
  assert.match(network({ name: 'HTTPS_PROXY', used: true, why: null }), /Ready:[\s\S]*- The proxy of this network, as HTTPS_PROXY says it: what is asked of OpenAdStudio goes through it\.\n\nNothing is missing/);
  assert.match(network({ name: 'HTTPS_PROXY', used: false, why: 'Node 20.11.0 cannot go through one' }, '20.11.0'), /Missing:\n- The way out through the proxy that HTTPS_PROXY says\. Node 20\.11\.0 cannot go through one\. .+\n  If they want it: `brew install node`/);
  assert.match(network({ name: 'https_proxy', used: false, why: 'Node cannot go through one of that kind' }), /If they want it: write it in https_proxy as http:\/\/<its address>:<its port>\./);
  const pc = doctor.doctorText({ ...here, platform: 'win32', system: 'Windows', arch: 'x64', voices: false, ffmpeg: null });
  assert.match(pc, /winget install --id Gyan\.FFmpeg/);
  assert.match(pc, /have no voices on this system/);
  // What every request says of the computer: nothing of whose it is, nor where things are.
  assert.equal(doctor.aboutHere({ version: '0.3.0', platform: 'darwin', system: 'macOS', arch: 'arm64', ffmpeg: { ok: true, version: '9.1', file: '/Users/ana/ffmpeg' }, hears: true, chrome: '/Users/ana/Chrome' }), '0.3.0; macOS; ffmpeg 9.1; whisper yes; chrome yes');
  assert.equal(doctor.aboutHere({ version: '0.3.0', platform: 'linux', system: 'Linux', arch: 'x64', ffmpeg: { ok: false, version: '9.1' }, hears: false, chrome: null }), '0.3.0; Linux; ffmpeg none; whisper no; chrome no');
  // The page has no command for this one, and says to ask the agent, whose doctor has the right one.
  assert.match(doctor.aboutHere({ version: '0.3.0', platform: 'darwin', system: 'macOS', arch: 'x64', ffmpeg: null, hears: false, chrome: null }), /^0\.3\.0; macOS on Intel; ffmpeg none; /);
});

// ---------------------------------------------------------------- the folder

test('a name that comes from outside never leads out of the folder, nor to something that gives orders or runs', () => {
  const root = scratch('root');
  for (const good of ['business.json', 'creative/plan.json', 'creative/assets/take-0a1b2c.mp4', 'footage/brand-logo.png', 'ads/meta-123.json', 'launch/history/2026-12-23.json', 'footage/Mi vídeo (2).mp4']) assert.equal(mirrors.placeIn(root, good), join(root, ...good.split('/')), good);
  const bad = ['../business.json', 'creative/../../x.json', '/etc/passwd', '/x.json', 'C:\\x.json', 'creative\\plan.json', './x.json', 'a//b.json', '', null, undefined, 7, 'x', 'run.sh', 'x.command', 'x.exe', 'x.json.exe', '.env', '.claude/settings.json', '.mcp.json', 'CLAUDE.md', 'claude.local.md', 'AGENTS.md', 'creative/AGENTS.override.md', 'GEMINI.md', 'AGENT\u017f.md', 'creative/copilot-in\u017ftructions.md', '\uff23LAUDE.md', 'con.json', 'NUL.txt', 'creative/lpt1.json', 'x.json ', 'x.json.', 'creative /x.json', 'a/b/c/d/e/f/g.json', `${'x'.repeat(300)}.json`, 'x\u0000.json', 'x\n.json', '%1.png', 'x:y.json', '~/x.json', '-rf.json'];
  for (const name of bad) assert.throws(() => mirrors.placeIn(root, name), UserError, String(name));
  if (!windows) {
    // A link that was put there leads outside, whoever put it.
    symlinkSync(scratch('outside'), join(root, 'ads'));
    symlinkSync(join(scratch('outside'), 'x.json'), join(root, 'patterns.json'));
    assert.throws(() => mirrors.placeIn(root, 'ads/one.json'), UserError);
    assert.throws(() => mirrors.placeIn(root, 'patterns.json'), UserError);
  }
  assert.throws(() => mirrors.mirrorOf(root, '../other'), UserError);
});

/** A file as OpenAdStudio lists it, with its text. */
const textFile = (path, text) => ({ path, text, sha256: mirrors.hashText(text), bytes: Buffer.byteLength(text) });

test('only what changed is brought, and nothing the agent wrote is lost', async () => {
  const mirror = mirrors.mirrorOf(scratch('mirror'), 'default');
  const read = (path) => readFileSync(join(mirror.root, ...path.split('/')), 'utf8');
  const brought = [];
  const film = { path: 'creative/assets/take-0a.mp4', sha256: mirrors.hashText('the film'), bytes: 8, url: 'https://x/' };
  const bring = async (item, file) => {
    brought.push(item.path);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, 'the film');
  };
  /** One piece of work begins: what came is written down as begin does. */
  const begin = async (run, files) => {
    const came = await mirrors.bringFiles(mirror, { files, run }, { bring });
    mirror.save({ ...(came.same ? mirror.state() : {}), run, had: came.had });
    return came;
  };
  const first = [textFile('business.json', '{"name":"Slotly"}'), textFile('creative/plan.json', '{"v":1}'), textFile('ads/a.json', '{}'), film];
  assert.deepEqual((await begin('run-1', first)).unsent, []);
  assert.deepEqual(brought, [film.path]);
  await begin('run-1', first);
  assert.deepEqual(brought, [film.path], 'a film that is here is not brought again');

  // The agent wrote, and begin is called again half way: its own stays.
  writeFileSync(join(mirror.root, 'creative', 'plan.json'), '{"v":"the agent’s"}');
  assert.equal((await begin('run-1', [...first.slice(0, 1), textFile('creative/plan.json', '{"v":2}'), ...first.slice(2)])).same, true);
  assert.equal(read('creative/plan.json'), '{"v":"the agent’s"}');

  // Another piece of work: what was never sent is put by, not deleted, and the new one starts from what OpenAdStudio has.
  writeFileSync(join(mirror.root, 'patterns.md'), 'notes of the one before');
  const next = await begin('run-2', [textFile('business.json', '{"name":"Slotly"}'), textFile('creative/plan.json', '{"v":2}'), film]);
  assert.equal(read('creative/plan.json'), '{"v":2}');
  assert.deepEqual(next.unsent.map((file) => file.slice(join(mirror.dir, 'unsent', 'run-1').length + 1).replaceAll('\\', '/')).sort(), ['creative/plan.json', 'patterns.md']);
  assert.equal(readFileSync(next.unsent.find((file) => file.endsWith('plan.json')), 'utf8'), '{"v":"the agent’s"}');
  assert.ok(!existsSync(join(mirror.root, 'ads', 'a.json')), 'what OpenAdStudio does not have any more goes');

  // One bad name and nothing of it is written.
  await assert.rejects(begin('run-3', [textFile('business.json', '{"name":"Changed"}'), textFile('../out.json', '{}')]), UserError);
  assert.equal(read('business.json'), '{"name":"Slotly"}');
  assert.ok(!existsSync(join(mirror.root, '..', 'out.json')));
});

test('two of them in one folder take turns, and what a dead one left locked is let go', async () => {
  const folder = scratch('busy');
  const order = [];
  const said = [];
  const work = (name) => mirrors.withLock(folder, async () => {
    order.push(`${name} in`);
    await new Promise((done) => setTimeout(done, 60));
    order.push(`${name} out`);
    return name;
  }, { emit: (line) => said.push(line) });
  assert.deepEqual(await Promise.all([work('one'), work('two')]), ['one', 'two']);
  assert.deepEqual(order, ['one in', 'one out', 'two in', 'two out']);
  assert.deepEqual(said, ['Another agent is working in this folder: waiting for it to finish.']);
  assert.ok(!existsSync(join(folder, 'busy.json')));

  const lock = (held, ago = 0) => {
    writeFileSync(join(folder, 'busy.json'), JSON.stringify(held));
    const at = new Date(Date.now() - ago);
    utimesSync(join(folder, 'busy.json'), at, at);
  };
  // A process that is not there any more; and one of another computer nobody has heard of for over a minute.
  lock({ id: 'x', pid: 2 ** 22 + 12345, host: hostname() });
  assert.equal(await work('three'), 'three');
  lock({ id: 'x', pid: process.pid, host: 'another-computer' }, 90_000);
  assert.equal(await work('four'), 'four');
  // One that is there is waited for, until it is told to stop.
  lock({ id: 'x', pid: process.pid, host: hostname() });
  const stop = new AbortController();
  setTimeout(() => stop.abort(new UserError('Stopped.')), 50);
  await assert.rejects(mirrors.withLock(folder, async () => assert.fail('it went in'), { signal: stop.signal }), /Stopped\./);
  assert.ok(existsSync(join(folder, 'busy.json')), 'the lock of another one stays');
});

test('only what an agent wrote is said to have been left behind, and a logo nobody sent goes with the next work', async () => {
  const mirror = mirrors.mirrorOf(scratch('left'), 'default');
  const write = (path, text) => {
    const file = join(mirror.root, ...path.split('/'));
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, text);
  };
  const there = (path) => (existsSync(join(mirror.root, ...path.split('/'))) ? readFileSync(join(mirror.root, ...path.split('/')), 'utf8') : null);
  const logo = { path: 'footage/brand-logo.png', sha256: mirrors.hashText('their old logo'), bytes: 14, url: 'https://x/' };
  const bring = async (item) => write(item.path, 'their old logo');
  const begin = async (run, files, more = {}) => {
    const came = await mirrors.bringFiles(mirror, { files, run }, { bring });
    mirror.save({ ...(came.same ? mirror.state() : { logo: mirror.state()?.logo === true }), run, had: came.had, ...more });
    return came;
  };
  const theirs = [textFile('business.json', '{}'), textFile('brand.json', '{"logo":"brand-logo.png"}'), textFile('footage/index.json', '[]'), logo];
  await begin('run-1', theirs);
  // The list of the pictures and the drafts are written by the helper itself, each time it needs them.
  write('footage/index.json', '["made here"]');
  write('creative/draft/a.json', '{"made":"here"}');
  assert.deepEqual((await begin('run-2', [...theirs, textFile('creative/draft/a.json', '{}')])).unsent, []);
  assert.equal(there('footage/index.json'), '[]');

  // They gave a logo and the work it was given with was never sent: begun again, and in the next one, it is the one here.
  write('footage/brand-logo.png', 'the logo they gave');
  write('brand.json', '{"logo":"brand-logo.png","mine":true}');
  mirror.save({ ...mirror.state(), logo: true });
  for (const run of ['run-2', 'run-3']) {
    assert.deepEqual((await begin(run, theirs)).unsent, []);
    assert.deepEqual([there('footage/brand-logo.png'), there('brand.json')], ['the logo they gave', '{"logo":"brand-logo.png","mine":true}'], run);
    assert.equal(mirror.state().logo, true);
  }
});

test('a computer that slept lets go of nothing that is at work', async () => {
  const folder = scratch('slept');
  const times = { file: 'busy.json', stale: 60_000, beat: 60, look: 10, shut: 100 };
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  let working = 0;
  let most = 0;
  const work = (ms) => mirrors.withLock(folder, async () => {
    most = Math.max(most, (working += 1));
    await wait(ms);
    working -= 1;
  }, { times });
  const first = work(500);
  await wait(20);
  const second = work(10);
  await wait(50);
  // What the disk says after the lid was closed for two minutes: nobody has touched it since.
  const past = new Date(Date.now() - 120_000);
  utimesSync(join(folder, 'busy.json'), past, past);
  await Promise.all([first, second]);
  assert.equal(most, 1, 'two worked at once');

  // One left by a helper that is gone, whose number another program has now, says nothing for longer than that.
  writeFileSync(join(folder, 'busy.json'), JSON.stringify({ id: 'x', pid: process.pid, host: hostname() }));
  utimesSync(join(folder, 'busy.json'), past, past);
  assert.equal(await mirrors.withLock(folder, async () => 'in', { times }), 'in');
});

test('a folder that is closed is said, and not waited for as if somebody worked in it', { skip: windows || process.getuid?.() === 0 ? 'nothing is closed to this one' : false }, async () => {
  const folder = scratch('closed');
  chmodSync(folder, 0o500);
  const said = [];
  try {
    await assert.rejects(mirrors.withLock(folder, async () => assert.fail('it went in'), { emit: (line) => said.push(line), times: { file: 'busy.json', stale: 60_000, beat: 60, look: 10, shut: 50 } }), (error) => {
      assert.ok(error instanceof UserError);
      assert.match(error.message, /^OpenAdStudio cannot write in .+ \(EACCES\): something closed that folder\. Look at who may write in it, or do the work in another one: nothing is lost\.$/);
      return true;
    });
  } finally {
    chmodSync(folder, 0o700);
  }
  assert.deepEqual(said, []);
});

test('the work of a ticket is found again by the next command, and the ticket itself is never written down', () => {
  const folder = scratch('scenes');
  const ticket = 'aaaaaaaaaaaa-0123456789abcdefghjk';
  assert.equal(mirrors.workIn(folder, ticket), null, 'nothing was begun there yet');
  mirrors.mirrorOf(folder, 'slotly').save({ run: 'run-1', ticket: mirrors.markOfTicket(ticket), task: 'plan-creatives' });
  mirrors.mirrorOf(folder, 'other-shop').save({ run: 'run-0', ticket: mirrors.markOfTicket('aaaaaaaaaaaa-zzzzzzzzzzzzzzzzzzzz'), task: 'plan-creatives' });
  assert.doesNotMatch(readFileSync(join(folder, 'state', 'slotly.json'), 'utf8'), /0123456789abcdefghjk/);
  const found = mirrors.workIn(folder, ticket.toUpperCase());
  assert.deepEqual([found.dir, found.business, found.state.run], [folder, 'slotly', 'run-1']);
  assert.equal(mirrors.workIn(folder, 'aaaaaaaaaaaa-yyyyyyyyyyyyyyyyyyyy'), null);
});

// ---------------------------------------------------------------- the brief

const TASKS = ['research-business', 'research-competitors', 'research-ads', 'plan-creatives', 'revise-creatives', 'judge-creatives', 'review-results'];

test('the brief is today’s, with every sentence that is only true of a run nobody watches said as it is here', () => {
  const ws = 'default';
  const root = businessIn(workspaceDir(ws), { plan: planOf(scene('quiet-phone')) });
  const ticket = 'aaaaaaaaaaaa-0123456789abcdefghjk';
  const optionsOf = (task) => (task === 'plan-creatives' ? { from: 'formats' } : task === 'revise-creatives' ? { message: { text: 'Make the ending funnier.', at: '2026-12-23T10:00:00Z' } } : {});
  // What is drawn is done with the commands of the program that came with it; what is only read and written, with a folder and lines.
  const at = { line: { dir: '/work/scenes' }, here: { hand: { lines: ['curl -T one', 'curl -T two'], note: 'Name them all.' }, looks: ['ffmpeg -i one'] } };
  const how = (task) => (['plan-creatives', 'revise-creatives'].includes(task) ? { line: at.line } : { here: task === 'judge-creatives' ? at.here : { ...at.here, looks: null } });
  for (const task of TASKS) {
    const options = optionsOf(task);
    const workspace = readWorkspace(ws);
    // One of these that was written again in agent/ or in tasks.mjs has to be looked at in brief.mjs: here it would still say the old thing.
    for (const hears of [false, true]) {
      const now = renderPrompt(task, { inputs: workspace.inputs, workspace, options, hears, today: '2026-12-23' });
      const { looks = null } = how(task).here ?? {};
      let said = now;
      const lost = changed(task, { looks }).filter(([words, there]) => {
        const found = typeof words === 'string' ? said.includes(words) : words.test(said);
        said = said.replace(words, () => there);
        return !found;
      });
      // Of the two that say whether it can hear, there is one in each.
      assert.deepEqual(lost.map(([words]) => String(words).slice(0, 60)).filter((words) => !/^You cannot play a video/.test(words)), [], task);
      assert.equal(lost.length, task === 'judge-creatives' ? 1 : 0, task);
    }
    const now = renderPrompt(task, { inputs: workspace.inputs, workspace, options, today: '2026-12-23' });
    const text = briefText({ task, title: 'A title', ticket, root, ws, options, prompt: { today: '2026-12-23' }, ...how(task) });
    assert.doesNotMatch(text, /non-interactively|ready\.json|ask\.json|minutes in all|Grep, Glob|\{\{|undefined|openadstudio-helper/, task);
    assert.ok(text.startsWith('# A title\n'), task);
    assert.match(text, /`send`/, task);
    // Its ticket is in the calls it has to make, so nobody has to look for it.
    assert.ok(text.includes(JSON.stringify({ ticket, text: '…' })) && text.includes(JSON.stringify({ ticket, reply: '…' })), task);
    // The folder is left out of git, and with it of what an agent searches: it would think there is nothing there.
    assert.match(text, /a search over it may find nothing/, task);
    // What it has to do is still all there: nothing but those sentences is another.
    assert.ok(text.length > now.length * 0.93, `${task}: ${text.length} of ${now.length}`);
    if (how(task).line) {
      assert.ok(text.includes(root) && text.includes('run in `/work/scenes`'), task);
      for (const command of ['check', 'draft', 'draft <scene> <scene>', 'upload']) assert.ok(text.includes(`\`node openadstudio.mjs ${command}\``), command);
      // Nothing here goes on by itself: a command lasts as long as what it does.
      assert.doesNotMatch(text, /`wait`/);
    } else {
      assert.ok(text.includes('```\n  curl -T one\n  curl -T two\n  ```\n\n  Name them all. It answers for each file'), task);
      assert.doesNotMatch(text, /openadstudio\.mjs|run `check`|`draft`|`wait`/, task);
    }
  }
  const judged = briefText({ task: 'judge-creatives', title: 'Second opinion', ticket, root, ws, here: at.here });
  assert.match(judged, /You have to be a stranger to these ads/);
  // Its pictures are its own to take: the lines are there, and nothing is said of any that OpenAdStudio would have laid out.
  assert.ok(judged.includes('```\nmkdir -p look\nffmpeg -i one\n```'));
  assert.doesNotMatch(judged, /laid out for you|- `(?:frames|lines|close)`:|sound\.mp3/);
  const heard = briefText({ task: 'judge-creatives', title: 'Second opinion', ticket, root, ws, hears: true, here: at.here });
  assert.match(heard, /`look\/<hook>-sound\.mp3` is everything the viewer hears/);
  // Of the numbers of their own ads and posts it is told one thing, and not another one further down.
  const research = briefText({ task: 'research-business', title: 'Research', ticket, root, ws, here: { ...at.here, looks: null } });
  assert.match(research, /leave that out of `gaps`: OpenAdStudio reads those numbers itself/);
  assert.doesNotMatch(research, /skip this step and say so in `gaps`|read analytics for recent posts/);
});

test('an agent of the workshop reads of its two tools and of no command', () => {
  const ws = 'default';
  const root = businessIn(workspaceDir(ws), { plan: planOf(scene('quiet-phone')) });
  for (const task of TASKS) {
    const options = task === 'plan-creatives' ? { from: 'formats' } : task === 'revise-creatives' ? { message: { text: 'Make the ending funnier.', at: '2026-12-23T10:00:00Z' } } : {};
    const workspace = readWorkspace(ws);
    let said = renderPrompt(task, { inputs: workspace.inputs, workspace, options, today: '2026-12-23' });
    // What is said again of what is said here already is looked for in that.
    for (const [words, there] of changed(task, { far: true })) {
      assert.ok(typeof words === 'string' ? said.includes(words) : words.test(said), `${task}: “${String(words).slice(0, 90)}” is not in the text any more`);
      said = said.replace(words, () => there);
    }
    const text = briefText({ task, title: 'A title', root, ws, options, prompt: { today: '2026-12-23' }, far: true });
    assert.ok(!text.includes(root), task);
    assert.doesNotMatch(text, /non-interactively|ready\.json|ask\.json|\{\{|undefined|openadstudio-helper|openadstudio\.mjs|openadstudio-web|\bcurl /, task);
    assert.match(text, /`write`, `edit`, `send` of `workshop_write`/, task);
  }
});

test('a brief is read in pieces that are shown whole', () => {
  // As the one of the scenes is: a few lines of a thousand letters each at its end, after hundreds of short ones.
  const rows = [...Array.from({ length: 300 }, () => 'short '.repeat(8)), ...Array.from({ length: 140 }, () => 'much longer '.repeat(17))];
  const count = linesAtOnce(rows);
  const pieces = Array.from({ length: Math.ceil(rows.length / count) }, (_, at) => rows.slice(at * count, (at + 1) * count).join('\n').length);
  assert.ok(Math.max(...pieces) <= 17_000, `${count} lines make ${Math.max(...pieces)} letters`);
  assert.equal(count % 10, 0);
  assert.ok(pieces.length <= 6, `${pieces.length} pieces`);
  assert.equal(linesAtOnce(['one', 'two']), 2, 'a short one is read at once');
  assert.equal(linesAtOnce(['x'.repeat(30_000), 'y']), 10, 'and one line that is too long is not an end of the world');
});

// ---------------------------------------------------------------- what the agent wrote

test('what Windows writes is read as it was meant and left as everything else reads it, and what was lost is not kept', () => {
  const file = join(scratch('windows'), 'plan.json');
  const text = `${JSON.stringify({ say: '¿Mañana? El teléfono no ha sonado.' }, null, 2).replaceAll('\n', '\r\n')}\r\n`;
  const marked = {
    'UTF-8 with its mark': Buffer.from(`\ufeff${text}`),
    'UTF-16': Buffer.from(`\ufeff${text}`, 'utf16le'),
    'UTF-16, the other way round': Buffer.from(`\ufeff${text}`, 'utf16le').swap16(),
  };
  for (const [name, bytes] of Object.entries(marked)) {
    writeFileSync(file, bytes);
    assert.equal(plainText(file, 'creative/plan.json'), text, name);
    assert.equal(readFileSync(file, 'utf8'), text, `${name}: every other reader finds it so`);
  }
  // As its older PowerShell writes, in the letters of that computer; and in UTF-16 with nothing that says it.
  for (const bytes of [Buffer.from(text, 'latin1'), Buffer.from('{"say":"no accents"}', 'utf16le')]) {
    writeFileSync(file, bytes);
    assert.throws(() => plainText(file, 'creative/plan.json'), /creative\/plan\.json is not saved as UTF-8.*Save it as UTF-8 and do the same again\./);
    assert.deepEqual(readFileSync(file), bytes, 'and it stays as they wrote it');
  }
  // Read and written again by something that did not know: the letter is gone already. In the ad of somebody else it may be theirs.
  writeFileSync(file, text.replaceAll('ñ', '\ufffd'));
  assert.throws(() => plainText(file, 'business.json'), /Some letters of business\.json were lost: they read as “\ufffd”\. Write them again/);
  assert.equal(plainText(file, 'ads/meta-1.json'), text.replaceAll('ñ', '\ufffd'));
});

test('a mistake in a JSON file is said with its line', () => {
  const long = JSON.stringify({ hooks: [1, 2, 3, 4].map((n) => ({ id: `scene-${n}`, say: `Line number ${n}` })) }, null, 2);
  const line = (text) => {
    try {
      JSON.parse(text);
    } catch (error) {
      return whereWrong(text, error);
    }
    return assert.fail('there was nothing wrong');
  };
  assert.match(line('{\n  "a": 1,\n}'), /^line 3: .+, near "/);
  assert.match(line('{\n  "a": 1'), /^line 2: /);
  assert.match(line(long.replace('"scene-3"', 'scene-3')), /^line 12: /);
  assert.match(line(long.replace('"scene-3",', '"scene-3"')), /^line 1[23]: /);
});

test('a logo is told by what is in it, and refused in words when no video can use it', () => {
  const folder = scratch('pictures');
  const picture = join(folder, 'logo.jpg');
  // A PNG by another name: 64 by 64.
  const head = Buffer.alloc(33);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(head);
  head.writeUInt32BE(64, 16);
  head.writeUInt32BE(64, 20);
  writeFileSync(picture, head);
  assert.equal(pictureAt(picture).type, 'image/png');
  head.writeUInt32BE(16, 16);
  writeFileSync(join(folder, 'small.png'), head);
  assert.throws(() => pictureAt(join(folder, 'small.png')), /too small for a video: 16 by 64/);
  // Little to send, and hundreds of MB to open.
  head.writeUInt32BE(12_000, 16);
  writeFileSync(join(folder, 'wide.png'), head);
  assert.throws(() => pictureAt(join(folder, 'wide.png')), /too large to be a logo: 12000 by 64\. Save it with 5000 pixels a side at most/);
  writeFileSync(join(folder, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  assert.throws(() => pictureAt(join(folder, 'logo.svg')), /An SVG has to be saved as a PNG first/);
  writeFileSync(join(folder, 'big.png'), Buffer.concat([readFileSync(picture), Buffer.alloc(4 * 1024 * 1024)]));
  assert.throws(() => pictureAt(join(folder, 'big.png')), /at most 4 MB/);
  assert.throws(() => pictureAt('logo.png'), /whole path/);
  assert.throws(() => pictureAt(join(folder, 'gone.png')), /There is no file at/);
  assert.throws(() => pictureAt(folder), /There is no file at/);
});
