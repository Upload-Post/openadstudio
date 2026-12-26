// The free draft, the check kept beside a cut, and the look asked from the server. fal is never reached: every
// client here throws if it is opened. The draft is cut with the real ffmpeg when this machine has it (and skipped
// when it does not), which is also where the loudness of a finished cut is measured.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-draft-test-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
delete process.env.FAL_KEY;
delete process.env.OPENADSTUDIO_FFMPEG;
delete process.env.OPENADSTUDIO_FFPROBE;

// Any request out of this process fails the test that made it.
let fetches = 0;
globalThis.fetch = async () => {
  fetches += 1;
  throw new Error('No network in these tests.');
};

const creative = await import('../server/creative.mjs');
const studio = await import('../server/studio.mjs');
const watch = await import('../server/watch.mjs');
const { videoTools } = await import('../server/media.mjs');
const { readJson, writeJson } = await import('../server/config.mjs');

after(() => rmSync(dir, { recursive: true, force: true }));

const tools = await videoTools({ refresh: true });
const plan = {
  version: 2,
  language: 'en',
  voice: { name: 'Liam' },
  hook_visual: { kind: 'card', title: 'Acme', line: 'Post everywhere' },
  hooks: [{ id: 'h1', say: 'One prompt, every network, in one go.', show: 'One prompt', style: 'card', kicker: 'New' }],
  beats: [{ say: 'Start free at acme.com today.', show: 'Start free', visual: { kind: 'card', title: 'Acme', line: 'Free plan', url: 'acme.com' } }],
};
const refuse = () => {
  throw new Error('fal must not be opened for a draft.');
};

/** Runs `fn` as on a machine with no ffmpeg, whether or not this one has it. */
async function withoutFfmpeg(fn) {
  process.env.OPENADSTUDIO_FFMPEG = join(dir, 'no-ffmpeg-here');
  try {
    return await fn();
  } finally {
    delete process.env.OPENADSTUDIO_FFMPEG;
    await videoTools({ refresh: true });
  }
}

test('a draft needs ffmpeg and nothing else: without it, it stops before any fal client is opened', async () => {
  writeJson(join(studio.creativeDir(), 'plan.json'), plan);
  let opened = 0;
  await withoutFfmpeg(() => assert.rejects(studio.produce({ draft: true, only: ['h1'], connect: () => (opened += 1) }), /ffmpeg/));
  assert.equal(opened, 0);
  assert.equal(fetches, 0);
});

test('one draft at a time, and a scene renderer cuts drafts only', async () => {
  writeJson(join(studio.creativeDir(), 'plan.json'), plan);
  let opened = 0;
  const connect = () => (opened += 1);
  await withoutFfmpeg(async () => {
    // Two clicks: the second finds the first still cutting, and leaves its work folder alone.
    const first = studio.produce({ draft: true, only: ['h1'], connect });
    await assert.rejects(studio.produce({ draft: true, only: ['h1'], connect }), /A draft is being cut/);
    await assert.rejects(first, /ffmpeg/);
    // Once the first is over, a draft can be cut again (here it stops at ffmpeg, as above).
    await assert.rejects(studio.produce({ draft: true, only: ['h1'], connect }), /ffmpeg/);
    // While the videos are being made, no draft is cut beside them.
    const making = studio.produce({ cap: 0, only: ['h1'], connect });
    await assert.rejects(studio.produce({ draft: true, only: ['h1'], connect }), /The videos are being made/);
    await assert.rejects(making, /ffmpeg/);
  });
  // A kept video draws only the plan's scenes, which its fingerprint holds: a real cut refuses any other renderShot first.
  await assert.rejects(studio.produce({ cap: 1, only: ['h1'], renderShot: async () => null, connect }), /renderShot cuts drafts only/);
  assert.equal(opened, 0);
});

test('a draft is cut from what is on disk, never opens fal, and is not a made video', { skip: tools.ok ? false : 'ffmpeg is not installed' }, async () => {
  writeJson(join(studio.creativeDir(), 'plan.json'), plan);
  const read = studio.readPlan().plan;
  assert.deepEqual(studio.readPlan().problems, []);
  // The opening's take is on disk (a voice-like stand-in, made here); the closing's is not, so it is silent.
  const key = creative.pieceKeys(read, { has: () => false }).voiceKeys.h1;
  const assets = join(studio.creativeDir(), 'assets');
  mkdirSync(assets, { recursive: true });
  const take = join(assets, `voice-${key}.mp3`);
  const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*180*t)*(0.55+0.45*sin(2*PI*3.5*t))+0.08*sin(2*PI*900*t)':s=44100:d=2.4", '-c:a', 'libmp3lame', '-b:a', '128k', take]);
  assert.equal(made.status, 0, String(made.stderr));
  writeJson(join(assets, `voice-${key}.json`), { text: read.hooks[0].say, seconds: 2.4, words: creative.evenWords(read.hooks[0].say, 2.4) });

  const shots = [];
  const done = await studio.produce({ draft: true, only: ['h1'], connect: refuse, renderShot: async (segment) => (shots.push(segment.id), null) });
  assert.equal(done.spent_usd, 0);
  assert.equal(fetches, 0, 'not even a price was asked');
  assert.deepEqual(shots, ['h1', 'b1'], 'a scene renderer is asked for every shot, in order');
  const draftDir = join(studio.creativeDir(), 'draft');
  const record = readJson(join(draftDir, 'h1.json'));
  assert.equal(record.draft, true);
  assert.deepEqual(record.silent, ['b1']);
  assert.ok(existsSync(join(draftDir, 'h1.mp4')));
  assert.ok(!existsSync(join(studio.creativeDir(), 'out', 'h1.mp4')), 'kept apart from the videos that can be launched');
  assert.deepEqual(studio.madeVideos(), []);
  assert.ok(!existsSync(join(studio.creativeDir(), 'draft-work')), 'its work folder is gone');

  // The check ran on it and is sealed with what it was cut from.
  const check = readJson(join(draftDir, 'h1.check.json'));
  assert.equal(check.version_hash, record.version_hash);
  assert.equal(check.made_at, record.made_at);
  assert.ok(Array.isArray(check.findings));
  // The finished cut, mixed (voice, ducked bed, effects) and levelled once more, measures the target within 0.5 LU.
  assert.ok(Math.abs(check.measures.loudness - -14) <= 0.5, `${check.measures.loudness} LUFS`);
  assert.ok(check.measures.peak <= -1, `peaks at ${check.measures.peak} dB`);
  // The effects are made once, named after their recipe.
  assert.ok(readdirSync(join(studio.creativeDir(), 'sfx')).every((name) => /^sfx-[a-z]+-[a-f0-9]{12}\.wav$/.test(name)));
  assert.equal(record.sound.model, null, 'no bed on disk, none in the draft');
});

test('a check is shown with the very cut it was made for, and is never listed as a video', () => {
  writeJson(join(studio.creativeDir(), 'plan.json'), plan);
  const read = studio.readPlan().plan;
  const out = join(studio.creativeDir(), 'out');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'h1.mp4'), 'not really a video');
  const version_hash = studio.versionHash(read, 'h1');
  const video = { hook: 'h1', made_at: '2026-12-10T10:00:00.000Z', version_hash, plan_hash: 'x', shots: [] };
  writeJson(join(out, 'h1.json'), video);
  const findings = [{ id: 'quiet', level: 'warn', at: 0, shot: null, what: 'Quiet.', fix: 'Louder.' }];
  writeJson(join(out, 'h1.check.json'), { hook: 'h1', version_hash, made_at: video.made_at, findings });
  let made = studio.madeVideos();
  assert.equal(made.length, 1, 'the check file is not a video');
  assert.deepEqual(made[0].check, findings);
  // A check of an earlier cut of the same version, or of another version, is not shown.
  writeJson(join(out, 'h1.check.json'), { hook: 'h1', version_hash, made_at: '2026-12-09T10:00:00.000Z', findings });
  assert.equal(studio.madeVideos()[0].check, undefined);
  writeJson(join(out, 'h1.check.json'), { hook: 'h1', version_hash: 'another', made_at: video.made_at, findings });
  assert.equal(studio.madeVideos()[0].check, undefined);
  writeJson(join(studio.creativeDir(), 'plan.json'), { ...plan, sound: { effects: false } });
  made = studio.madeVideos();
  assert.equal(made[0].current, false, 'the effects switched off: another cut is due');
  assert.equal(made[0].check, undefined);
  rmSync(out, { recursive: true, force: true });
});

test('the checks before paying reach the page, from the plan and the text it draws', async () => {
  writeJson(join(studio.creativeDir(), 'plan.json'), { ...plan, beats: [{ ...plan.beats[0], say: 'The best tool. Swipe up.' }] });
  const findings = studio.planChecks(studio.readPlan().plan);
  assert.deepEqual(findings.map((finding) => finding.id).sort(), ['absolute', 'call'].sort(), 'the show of the close says what to do');
  const state = await studio.creativeState();
  assert.ok(state.advice.some((item) => item.id === 'check-absolute-b1' && item.wish));
});

test('a look from the server opens fal only with an approved amount that covers it', async () => {
  let opened = 0;
  await assert.rejects(watch.watchWithFal('h1', 'default', { cap: 0.01, connect: () => (opened += 1) }), /A look at this video costs up to \$0\.05/);
  await assert.rejects(watch.watchWithFal('h1', 'default', { connect: () => (opened += 1) }), /Approve that amount/);
  assert.equal(opened, 0);
  // With the amount approved it opens fal and looks; here there is no video of the plan to look at.
  const fal = { upload: refuse, run: refuse };
  await assert.rejects(watch.watchWithFal('h1', 'default', { cap: watch.WATCH.usd, connect: (fn) => ((opened += 1), fn(fal)) }), /no video of the plan/);
  assert.equal(opened, 1);
});
