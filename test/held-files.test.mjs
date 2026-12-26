// A file somebody looks at is held for a moment on Windows (server/held.mjs), also where files are kept (files.mjs) and
// where a competitor's ad is laid out (theirs.mjs). Its error is made here, on any computer.
import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-held-files-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
globalThis.fetch = async () => {
  throw new Error('No network in these tests.');
};

const { bring, dropKept, keep } = await import('../server/files.mjs');
const { frameSheets, prepareTheirs } = await import('../server/theirs.mjs');
const { ffmpeg, videoTools } = await import('../server/media.mjs');
const { workspaceDir } = await import('../server/workspace.mjs');
const tools = await videoTools({ refresh: true });

const real = { renameSync: fs.renameSync, rmSync: fs.rmSync, copyFileSync: fs.copyFileSync };
/** Whatever is called like that cannot be moved nor taken away until `ms` after the first try. */
function hold(like, { ms = 250 } = {}) {
  let until = null;
  const look = (path) => {
    if (!like.test(String(path)) || !existsSync(path)) return;
    until ??= Date.now() + ms;
    if (Date.now() < until) throw Object.assign(new Error(`EBUSY: resource busy or locked, '${path}'`), { code: 'EBUSY' });
  };
  for (const [name, places] of Object.entries({ renameSync: 2, rmSync: 1, copyFileSync: 2 })) {
    fs[name] = (...given) => {
      given.slice(0, places).forEach(look);
      return real[name](...given);
    };
  }
  syncBuiltinESMExports();
}
const letGo = () => {
  Object.assign(fs, real);
  syncBuiltinESMExports();
};
afterEach(letGo);
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('a video that is being watched is replaced, copied and taken away all the same', async () => {
  const [film, copy] = ['film.mp4', 'copy.mp4'].map((name) => join(dir, name));
  writeFileSync(film, 'the one before');
  hold(/film\.mp4$/);
  await keep(film, Buffer.from('the new one'));
  assert.equal(readFileSync(film, 'utf8'), 'the new one');
  hold(/copy\.mp4$/);
  writeFileSync(copy, 'another');
  await bring(film, copy);
  assert.equal(readFileSync(copy, 'utf8'), 'the new one');
  hold(/film\.mp4$/);
  await dropKept(film);
  assert.deepEqual(readdirSync(dir).filter((name) => name.includes('.mp4')), ['copy.mp4'], 'and nothing half written is left');
});

test('the folder of the ad before, looked at in this moment, does not stop a plan', async () => {
  const theirs = join(workspaceDir(), 'creative', 'theirs');
  mkdirSync(theirs, { recursive: true });
  writeFileSync(join(theirs, 'index.json'), '{"ad_id":"kayak-1"}');
  hold(/creative.theirs$/);
  assert.equal(await prepareTheirs(null), null);
  assert.equal(existsSync(theirs), false, 'the brain never reads an ad that is not the one it follows');

  mkdirSync(theirs, { recursive: true });
  hold(/creative.theirs$/, { ms: Infinity });
  assert.equal(await prepareTheirs(null), null, 'and one that nobody lets go is no reason to stop it either');
});

test('the frames of an ad are not lost with the folder of their letters', { skip: tools.ok ? false : 'ffmpeg is not installed' }, async () => {
  const at = join(dir, 'frames');
  mkdirSync(at);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=red:s=108x192:r=10:d=2', '-pix_fmt', 'yuv420p', join(at, 'ad.mp4')]);
  hold(/frames.fonts$/, { ms: Infinity });
  assert.deepEqual(await frameSheets(join(at, 'ad.mp4'), at, 'frames', { seconds: 2 }), [{ image: 'frames-01.jpg', from: 0, to: 2 }]);
});
