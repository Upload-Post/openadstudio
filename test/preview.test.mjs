// Stage I1b: the plan's preview draws every recording shot as its camera will frame it, before anything is paid for,
// and tells the planner and the owner how each plays and what the camera could not do. With ffmpeg, on a recording
// made here.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-preview-test-'));
process.env.OPENADSTUDIO_HOME = dir;
delete process.env.FAL_KEY;

const footage = await import('../server/footage.mjs');
const studio = await import('../server/studio.mjs');
const { probe, videoTools } = await import('../server/media.mjs');
const { writeJson } = await import('../server/config.mjs');

after(() => rmSync(dir, { recursive: true, force: true }));

const tools = await videoTools();

/**
 * 8 s of a dark screen, 1280 x 720, with an answer of five lines of light text in the look's font: small enough that
 * the whole screen does not read on a phone, and its second line says "It had 1,922 views, 41 saves".
 */
async function recording(file) {
  const font = join(import.meta.dirname, '..', 'assets', 'fonts', 'Montserrat-SemiBold.ttf');
  const lines = ['Your best post in the last 30 days was the Oct 8 reel.', 'It had 1,922 views, 41 saves and 18 shares.', 'Second was the Oct 10 reel with 1,352 views.', 'Why it worked: one request you can copy,', 'and a short caption that says what to do.'];
  const text = lines.map((line, index) => `drawtext=fontfile='${font}':text='${line.replace(/:/g, '\\:')}':fontcolor=0xdddddd:fontsize=22:x=120:y=${260 + index * 40}`).join(',');
  await new Promise((resolve, reject) => {
    const child = spawn(tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x1e1e1e:s=1280x720:r=24:d=8', '-vf', text, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg stopped with ${code}`))));
  });
}

const plan = () => ({
  language: 'en',
  voice: { name: 'Liam' },
  presenter: { look: 'A woman in her thirties at a desk.' },
  hooks: [{ id: 'h1', say: 'Ask Claude which of your posts did best.', show: 'Which post did best?', lead: 'b1' }],
  beats: [
    { role: 'result', say: 'It answers with your real numbers, read straight from your own account.', show: '1,922 views, 41 saves', visual: { kind: 'footage', file: 'answer.mp4', from: 2, to: 6, focus: { x: 0.08, y: 0.33, w: 0.5, h: 0.3 } } },
    {
      role: 'how',
      say: 'Ask it why the post worked, in plain English.',
      show: 'Plain English',
      visual: { kind: 'footage', file: 'answer.mp4', from: 0, to: 8, focus: { x: 0.08, y: 0.33, w: 0.5, h: 0.12 }, then: { x: 0.08, y: 0.6, w: 0.5, h: 0.12, on: 'pricing' } },
    },
    { role: 'offer', say: 'Start free at acme.com.', visual: { kind: 'card', title: 'Acme', line: 'Start free', url: 'acme.com' } },
  ],
  caption: 'Try it.',
  landing_url: 'https://acme.com/',
  call_to_action: 'SIGN_UP',
});

test('the preview draws each recording shot as its camera frames it, and says how it plays', { skip: tools.ok ? false : 'needs ffmpeg' }, async () => {
  mkdirSync(footage.footageDir(), { recursive: true });
  await recording(join(footage.footageDir(), 'answer.mp4'));
  await footage.indexFootage();
  const [file] = footage.listFootage();
  assert.ok(file.ready && file.screen?.letters > 0, JSON.stringify(file));
  writeJson(join(studio.creativeDir(), 'plan.json'), plan());

  await studio.previewPlan();
  const preview = join(studio.creativeDir(), 'preview');
  const ready = JSON.parse(readFileSync(join(preview, 'ready.json'), 'utf8'));
  assert.deepEqual(ready.problems, []);
  assert.deepEqual(
    ready.shots.map((shot) => shot.shot),
    ['opening-start', 'shot-1', 'shot-2']
  );
  const [lead, result, how] = ready.shots;

  // Each picture is the band as the phone shows it, a tile per view: the wide one it opens on, then the close one.
  assert.deepEqual(
    result.views.map((view) => view.view),
    ['wide', 'close']
  );
  for (const shot of ready.shots) {
    const image = join(dir, 'workspaces', 'default', shot.image);
    assert.ok(existsSync(image), shot.image);
    const size = await probe(image);
    assert.deepEqual([size.width, size.height], [432 * shot.views.length, 768]);
    // The letters on the screen in each, the close one readable.
    for (const view of shot.views) assert.ok(view.text_px > 0, JSON.stringify(view));
    assert.ok(shot.views.at(-1).text_px >= 30, JSON.stringify(shot.views));
  }
  // The wide view shows the whole answer smaller than it reads; the close one reads.
  assert.ok(result.views[0].text_px < result.views[1].text_px);
  // The opening on the result moves too (LOOK 6): wide, then in to what it is about, in its two seconds.
  assert.equal(lead.opens, undefined);
  assert.deepEqual(
    lead.views.map((view) => view.view),
    ['wide', 'close']
  );
  assert.deepEqual([lead.from, lead.to], [4, 6]);
  assert.equal(lead.plays.speed, 1);

  // How each plays: never slower than recorded. 4 s under a shot of about 4.8 s holds its last frame; 8 s under about
  // 3.5 s plays faster, and says so.
  assert.equal(result.plays.speed, 1);
  assert.equal(result.plays.holds, true);
  assert.match(result.plays.text, /at its own speed, then its last frame holds for [\d.]+ s while the camera goes on moving\.$/);
  assert.ok(how.plays.speed > 1.15 && how.plays.speed <= 2, JSON.stringify(how.plays));
  assert.match(how.plays.text, /times faster than recorded, and the video says "[\d.]+x speed" while it does\./);

  // The figure of the result, where the recording shows it (read with ffmpeg's ocr, when this ffmpeg has it).
  if (tools.ocr) {
    assert.ok(result.figure_found, JSON.stringify(result));
    // On the answer's second line, inside the shot's focus.
    assert.ok(result.figure_found.y > 0.33 && result.figure_found.y < 0.45, JSON.stringify(result.figure_found));
    assert.ok(result.mark_lands_at > 0);
    // Read once: kept beside the pieces for the next preview and the cut.
    const kept = readdirSync(join(studio.creativeDir(), 'assets')).filter((name) => name.startsWith('figure-'));
    assert.ok(kept.length >= 1);
  }

  // What the camera could not do reaches the planner here, and the owner on the page.
  assert.ok(ready.warnings.some((warning) => warning.startsWith('Shot 2: “pricing” is not in its line')), JSON.stringify(ready.warnings));
  // The checks before paying reach the planner with the pictures, so it fixes them before it hands the plan over.
  assert.ok(ready.checks.some((check) => check.id === 'mark-word' && check.shot === 'b2' && check.level === 'warn' && check.fix), JSON.stringify(ready.checks));
  const state = await studio.creativeState();
  const advice = state.advice.filter((item) => item.id.startsWith('camera-'));
  assert.ok(advice.some((item) => item.id.startsWith('camera-b2-') && item.text.startsWith('Shot 2: “pricing”') && item.wish === item.text), JSON.stringify(advice));
});
