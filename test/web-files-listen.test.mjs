// Listening on a computer where no link can be made, as Windows is for nearly everybody: the helper cuts films there. Node
// makes none either for a program it lets write in one folder alone, so the words are asked for in one of those, with a
// stand-in in the place of ffmpeg's ears.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'openadstudio-web-listen-')));
after(() => rmSync(scratch, { recursive: true, force: true }));
const FFMPEG = spawnSync('sh', ['-c', 'command -v ffmpeg'], { encoding: 'utf8' }).stdout.trim();
// The stand-in only takes the place of its ears: ffprobe and the rest of ffmpeg are those of this computer.
const skip = !process.allowedNodeEnvironmentFlags.has('--permission') || process.platform === 'win32' ? 'this Node has no --permission' : FFMPEG ? false : 'ffmpeg is not here';

// What it is given begins with 0.2 s of silence, which is no part of the film: its times come without them.
const HEARD = '{"start":300,"end":600,"text":"Hello"}\n{"start":600,"end":1100,"text":"there."}\n';
const SAID = '1\n00:00:00,700 --> 00:00:02,200\nHello there.\n';

/**
 * Runs `code` in a program that cannot make a link, and answers what it said, where ffmpeg was asked to listen and how.
 * `model`: the listener's file.
 */
function without(model, code) {
  const dir = mkdtempSync(join(scratch, 'one-'));
  const [tool, asked, work] = [join(dir, 'ffmpeg'), join(dir, 'asked.txt'), join(dir, 'work')];
  mkdirSync(work);
  mkdirSync(dirname(join(dir, model)), { recursive: true });
  writeFileSync(join(dir, model), 'a model');
  // Asked to listen, it writes down where and how, and has words only when the model it is told of is there. Anything else is ffmpeg's.
  const script = [
    '#!/bin/sh',
    'case " $* " in',
    '  *" -version "*) echo "ffmpeg version 8-test"; exit 0 ;;',
    '  *" -filters "*) echo " .. ass  V->V  text"; echo " .. whisper  A->A  words"; exit 0 ;;',
    '  *whisper=model=*) ;;',
    `  *) exec "${FFMPEG}" "$@" ;;`,
    'esac',
    `echo "$PWD | $*" >> "${asked}"`,
    'named=$(printf %s "$*" | sed -n "s/.*model=\\([^:]*\\):.*/\\1/p")',
    '[ -f "$named" ] || exit 1',
    'case "$*" in',
    `  *destination=-:*) printf '%s' '${HEARD}' ;;`,
    `  *format=srt*) printf '%s' '${SAID}' > words.srt ;;`,
    `  *) printf '%s' '${HEARD}' > words.json ;;`,
    'esac',
  ];
  writeFileSync(tool, script.join('\n'), { mode: 0o755 });
  const program = `
    import { symlinkSync } from 'node:fs';
    let linked = true;
    try { symlinkSync(${JSON.stringify(join(dir, model))}, ${JSON.stringify(join(dir, 'link'))}); } catch { linked = false; }
    const [dir, work] = ${JSON.stringify([dir, work])};
    const said = await (async () => { ${code} })();
    process.stdout.write(JSON.stringify({ linked, said }));`;
  const answer = execFileSync(process.execPath, ['--permission', '--allow-child-process', '--allow-fs-read=*', `--allow-fs-write=${dir}`, '--input-type=module', '-e', program], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { PATH: process.env.PATH, HOME: dir, OPENADSTUDIO_HOME: join(dir, 'home'), OPENADSTUDIO_FFMPEG: tool, OPENADSTUDIO_WHISPER_MODEL: join(dir, model), NODE_TEST_CONTEXT: 'child' },
  });
  const { linked, said } = JSON.parse(answer);
  assert.equal(linked, false, 'no link can be made there');
  return { said, asked: readFileSync(asked, 'utf8').trim().split('\n'), dir };
}

const HEAR = `const { hearWords } = await import('./server/shoot.mjs'); return hearWords('/a/film.mp4', { language: 'en', work });`;
const WORDS = [{ text: 'Hello', from: 0.1, to: 0.4 }, { text: 'there.', from: 0.4, to: 0.9 }];

test('the words of a film are heard with the listener where it is, and nothing of it is copied', { skip }, () => {
  const { said, asked, dir } = without('a folder/ggml-base.bin', HEAR);
  assert.deepEqual(said, WORDS);
  assert.equal(asked.length, 1);
  assert.ok(asked[0].startsWith(`${dir}/a folder | `), asked[0]);
  assert.match(asked[0], /-i \/a\/film\.mp4 .*whisper=model=ggml-base\.bin:language=en:queue=30:max_len=1:destination=-:format=json/);
  assert.deepEqual(readdirSync(join(dir, 'work')), []);
});

test('one with a name ffmpeg would misread is copied beside the sound, and goes when it has listened', { skip }, () => {
  const { said, asked, dir } = without("my model's:1.bin", HEAR);
  assert.deepEqual(said, WORDS);
  assert.ok(asked[0].startsWith(`${dir}/work | `), asked[0]);
  assert.match(asked[0], /whisper=model=listener\.bin:.*destination=words\.json/);
  assert.deepEqual(readdirSync(join(dir, 'work')), []);
});

test('the words of their ad are written down there too', { skip }, () => {
  const { said, asked, dir } = without(
    'ggml-base.bin',
    `
    const { createReadStream } = await import('node:fs');
    const { ffmpeg } = await import('./server/media.mjs');
    const { layOutTheirs, saveTheirs } = await import('./server/theirs.mjs');
    const ad = { id: 'one', media_type: 'video', source: 'tiktok_top_ads', source_url: 'https://ads.example/1' };
    await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=180x320:rate=5:duration=2', '-f', 'lavfi', '-i', 'sine=duration=2', '-pix_fmt', 'yuv420p', dir + '/theirs.mp4']);
    await saveTheirs(ad, createReadStream(dir + '/theirs.mp4'));
    return (await layOutTheirs(ad))?.said ?? null;`
  );
  assert.deepEqual(said, [{ at: 0.5, to: 2, text: 'Hello there.' }]);
  assert.match(asked[0], /adelay=200:all=1,whisper=model=model\.bin:language=auto/);
  assert.deepEqual(readdirSync(join(dir, 'home', 'workspaces', 'default', 'creative', 'theirs')).sort(), ['frames-01.jpg', 'index.json', 'sound.mp3']);
});
