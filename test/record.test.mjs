// The recording of the product the brain makes in the owner's Chrome (record.mjs, task `record-product`): what it
// wrote is coerced, only pictures the browser tool saved in the temporary folder are used, and they are joined into
// a video kept with the recordings. No browser and no brain here: the pictures are drawn with ffmpeg.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-record-test-'));
process.env.OPENADSTUDIO_HOME = dir;
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
globalThis.fetch = () => {
  throw new Error('No test may reach the network.');
};
// A stand-in for the computer's temporary folder, with one folder named as the browser tool names its own.
const root = mkdtempSync(join(tmpdir(), 'openads-record-tmp-'));
const shots = join(root, 'claude-chrome-screenshots-Ab12Cd');
mkdirSync(shots);
after(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(root, { recursive: true, force: true });
});

const record = await import('../server/record.mjs');
const footage = await import('../server/footage.mjs');
const media = await import('../server/media.mjs');
const studio = await import('../server/studio.mjs');
const tasks = await import('../server/tasks.mjs');
const { runOptions } = await import('../server/index.mjs');
const { BROWSER_TOOLS } = await import('../server/engines/claude.mjs');

const tools = await media.videoTools();
const picture = (name, colour, size = '640x600') => {
  const file = join(shots, name);
  execFileSync(tools.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${colour}:s=${size}`, '-frames:v', '1', file]);
  return file;
};

test('what the brain wrote is coerced: seconds held to sane bounds, at most sixty pictures, no path that is not text', () => {
  assert.equal(record.normalizeTake(null), null);
  assert.equal(record.normalizeTake({ frames: 'none' }), null);
  const take = record.normalizeTake({ what: '  The post   on the calendar ', frames: [{ file: '/a.png', seconds: 99 }, { file: '/b.png', seconds: -1 }, { file: '/c.png' }, { file: 7 }, null] });
  assert.equal(take.what, 'The post on the calendar');
  assert.deepEqual(take.frames, [{ file: '/a.png', seconds: record.TAKE.longest }, { file: '/b.png', seconds: record.TAKE.shortest }, { file: '/c.png', seconds: 0.7 }]);
  assert.equal(record.normalizeTake({ frames: Array.from({ length: 200 }, (_, n) => ({ file: `/${n}.png`, seconds: 1 })) }).frames.length, record.TAKE.most);
});

test('only a picture the browser tool saved is used: its own folder in the temporary folder, and nothing reached through a link', { skip: !tools.ffmpeg }, () => {
  const good = picture('screenshot-1.png', 'navy');
  assert.ok(record.takenPicture(good, { root }));
  // A file of the workspace, a picture in another folder of the temporary folder, a folder inside the tool's, another kind of file.
  const elsewhere = join(root, 'other');
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, 'a.png'), 'x');
  writeFileSync(join(shots, 'notes.txt'), 'x');
  mkdirSync(join(shots, 'deeper'));
  writeFileSync(join(shots, 'deeper', 'a.png'), 'x');
  const secret = join(dir, 'secret.png');
  writeFileSync(secret, 'x');
  symlinkSync(secret, join(shots, 'link.png'));
  for (const path of [join(elsewhere, 'a.png'), join(shots, 'notes.txt'), join(shots, 'deeper', 'a.png'), secret, join(shots, 'link.png'), join(shots, 'missing.png'), '/etc/hosts', `${shots}/../other/a.png`]) {
    assert.equal(record.takenPicture(path, { root }), null, path);
  }
});

test('a take with too few usable pictures fails with why, and a good one becomes a recording kept with the footage', { skip: !tools.ffmpeg }, async () => {
  record.clearTake();
  const take = join(studio.creativeDir(), 'record', 'take.json');
  assert.throws(() => record.checkTake(undefined, { root }), /not a recording/);

  const frames = ['navy', 'teal', 'maroon', 'olive'].map((colour, n) => ({ file: picture(`screenshot-${n + 2}.png`, colour, n === 3 ? '800x600' : '640x600'), seconds: 1 }));
  writeFileSync(take, JSON.stringify({ what: 'Four colours', frames: [frames[0], { file: join(dir, 'secret.png'), seconds: 1 }] }));
  assert.throws(() => record.checkTake(undefined, { root }), /1 usable pictures/);

  writeFileSync(take, JSON.stringify({ what: 'Four colours', frames: [...frames, { file: join(dir, 'secret.png'), seconds: 1 }] }));
  assert.equal(record.checkTake(undefined, { root }).frames.length, 4, 'the picture from elsewhere is left out');

  const name = await record.keepTake(undefined, { root });
  assert.equal(name, 'screen-recording.mp4');
  const kept = await media.probe(join(footage.footageDir(), name));
  assert.equal(kept.width, 640);
  assert.equal(kept.height, 600, 'every picture is drawn at the size of the first');
  assert.ok(Math.abs(kept.seconds - 4) < 0.2, `four pictures of a second each, not ${kept.seconds}`);
  const listed = footage.listFootage().find((file) => file.name === name);
  assert.equal(listed.kind, 'video');
  assert.ok(listed.ready, 'it is read like any recording of the owner');
  assert.ok(listed.modified > 0);

  // Pictures saved scaled down make no recording.
  const small = ['navy', 'teal', 'maroon'].map((colour, n) => ({ file: picture(`screenshot-small-${n}.png`, colour, '336x320'), seconds: 1 }));
  writeFileSync(take, JSON.stringify({ frames: small }));
  await assert.rejects(record.keepTake(undefined, { root }), /too small/);
  writeFileSync(take, JSON.stringify({ what: 'Four colours', frames }));

  // A second take never replaces the first.
  assert.equal(await record.keepTake(undefined, { root }), 'screen-recording-2.mp4');
  assert.ok(existsSync(join(footage.footageDir(), 'screen-recording.mp4')));
});

test('the task: it needs the browser, its prompt carries what to record and the rules, and the page may say what to show', () => {
  assert.equal(tasks.TASKS['record-product'].needsBrowser, true);
  assert.equal(tasks.TASKS['record-product'].offline, undefined);
  assert.ok(BROWSER_TOOLS.includes('computer'), 'the pictures are taken with the browser tool the run is allowed');
  assert.equal(runOptions({ what: `  ${'a'.repeat(3000)}  ` }).what.length, 1500);
  assert.equal(runOptions({ what: 7 }).what, undefined);

  const inputs = { url: 'https://example.com', notes: '', market: 'US', language: 'English', quotes: [] };
  const asked = tasks.renderPrompt('record-product', { inputs, browser: true, options: { what: 'The request typed in the chat,\nthen the post on the calendar.' } });
  assert.match(asked, /> The request typed in the chat,\n> then the post on the calendar\./);
  assert.match(asked, /Never press anything that sends, publishes, schedules/);
  assert.match(asked, /save_to_disk/);
  assert.match(asked, /signed in to their product/);
  assert.doesNotMatch(asked, /\{\{/);
  assert.match(asked, /A recording with a flaw beats none/);
  assert.match(asked, /Never stop because a call was refused/);
  assert.match(asked, /No TikTok mark/);
  assert.match(asked, /Never pass `scale`/);
  // It has no business with the account, and a run that comes back without a take says why in the owner's words.
  assert.equal(tasks.TASKS['record-product'].account, false);
  assert.equal(tasks.noTake('Produced: No recording.\nFinding: The calendar is empty.\nGap: Schedule one post first.'), 'No recording was made. The calendar is empty. Schedule one post first.');
  assert.match(tasks.noTake(null), /ended without taking the pictures/);
  const plain = tasks.renderPrompt('record-product', { inputs, browser: true, options: {} });
  assert.match(plain, /The product doing what the ad promises/);
});
