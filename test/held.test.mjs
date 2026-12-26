// A file another program looks at cannot be moved nor taken away for a moment on Windows (server/held.mjs), and what was
// made is whole by then. Its errors are made here, on any computer: refused for a while from the first time, or for good.
import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-held-test-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
delete process.env.OPENADSTUDIO_WHISPER_MODEL;
globalThis.fetch = async () => {
  throw new Error('No network in these tests.');
};

const real = { renameSync: fs.renameSync, rmSync: fs.rmSync, copyFileSync: fs.copyFileSync };
/** Whatever `like` names is held from the first time somebody touches it: `ms` later it is let go. Answers how often it was refused. */
function hold(like, { ms = 300, code = 'EBUSY' } = {}) {
  const until = new Map();
  let refused = 0;
  const touch = (path) => {
    if (!like.test(String(path)) || !existsSync(path)) return;
    if (!until.has(path)) until.set(path, Date.now() + ms);
    if (Date.now() >= until.get(path)) return;
    refused += 1;
    throw Object.assign(new Error(`${code}: resource busy or locked, '${path}'`), { code });
  };
  for (const [name, places] of Object.entries({ renameSync: 2, rmSync: 1, copyFileSync: 2 })) {
    fs[name] = (...given) => {
      given.slice(0, places).forEach(touch);
      return real[name](...given);
    };
  }
  syncBuiltinESMExports();
  return () => refused;
}
const letGo = () => {
  Object.assign(fs, real);
  syncBuiltinESMExports();
};
after(() => {
  letGo();
  fs.rmSync(dir, { recursive: true, force: true });
});

const { readJson, writeJson } = await import('../server/config.mjs');
const { copyOver, discard, moveFile, removeAll } = await import('../server/held.mjs');
const { ffmpeg, videoTools } = await import('../server/media.mjs');
const studio = await import('../server/studio.mjs');
const { workspaceDir } = await import('../server/workspace.mjs');
const { businessIn, filmed, planOf, scene } = await import('./fixtures/web-helper/business.mjs');
const tools = await videoTools({ refresh: true });

test('a file held for a moment is asked for again, and one that nobody lets go is said as the system says it', () => {
  const at = (name) => join(dir, name);
  const file = (name, text = name) => (writeFileSync(at(name), text), at(name));
  try {
    for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
      let refused = hold(/kept|gone|over/, { code });
      moveFile(file('one'), file('kept.json'));
      assert.equal(readFileSync(at('kept.json'), 'utf8'), 'one');
      copyOver(file('two'), file('over.mp4'));
      assert.equal(readFileSync(at('over.mp4'), 'utf8'), 'two');
      mkdirSync(at('gone/fonts'), { recursive: true });
      removeAll(at('gone'));
      assert.equal(existsSync(at('gone')), false);
      assert.ok(refused() >= 3, `${code}: ${refused()}`);
      letGo();
    }
    // What the settings, the plan and every record are written with.
    let refused = hold(/plan\.json$/);
    for (const step of [1, 2]) writeJson(at('plan.json'), { step });
    assert.deepEqual([readJson(at('plan.json')), refused() > 0], [{ step: 2 }, true]);
    letGo();

    const started = Date.now();
    assert.throws(() => moveFile(at('nowhere'), at('x')), { code: 'ENOENT' });
    assert.ok(Date.now() - started < 200, 'what is no matter of waiting is not waited for');

    hold(/stuck/, { ms: Infinity });
    file('stuck');
    assert.throws(() => removeAll(at('stuck')), { code: 'EBUSY' });
    discard(at('stuck'));
    assert.ok(Date.now() - started < 8000, 'and nothing is waited for long');
  } finally {
    letGo();
  }
});

test('a video that is cut is not undone by its working folder, which somebody still looks at', { skip: tools.ok ? false : 'ffmpeg is not installed' }, async () => {
  const root = businessIn(workspaceDir(), { plan: planOf(scene('quiet-phone')) });
  await filmed(root, planOf(scene('quiet-phone')), 'quiet-phone', { ffmpeg });
  const work = join(root, 'creative', 'work');
  try {
    hold(/creative.(?:draft-)?work$/, { ms: Infinity });
    const { videos } = await studio.finishScenes({});
    assert.deepEqual(videos.map((video) => video.hook), ['quiet-phone']);
    assert.ok(existsSync(join(root, 'creative', 'out', 'quiet-phone.mp4')));
    assert.equal(readJson(join(root, 'creative', 'out', 'quiet-phone.json')).version_hash, videos[0].version_hash);
    assert.deepEqual(studio.toFinish(), [], 'nothing is asked for again');

    const { drafts } = await studio.produce({ draft: true, only: ['quiet-phone'], connect: () => assert.fail('a draft pays nothing') });
    assert.deepEqual(drafts.map((draft) => draft.hook), ['quiet-phone']);

    // The next one does not cut among what stayed there, and says what is in its way.
    assert.ok(existsSync(work));
    await assert.rejects(studio.finishScenes({ hooks: ['quiet-phone'] }), (error) => error.message === `Another program on this computer is using ${work}. Close it, or wait a moment, and try again.`);
  } finally {
    letGo();
  }
});
