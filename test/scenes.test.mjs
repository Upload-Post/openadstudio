// Scenes the planner composes (notes I5): the plan field, what a scene may hold, the checks of its frames, the
// fingerprint of the versions that show one, and the cut with a scene in it. fal is never reached. The cut runs with
// a stand-in for HyperFrames (a small script that draws with ffmpeg), so it needs only ffmpeg; the render with the
// real HyperFrames runs only where it is installed at the pinned version.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir, userInfo } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-scenes-test-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
delete process.env.FAL_KEY;
delete process.env.OPENADSTUDIO_FFMPEG;
delete process.env.OPENADSTUDIO_FFPROBE;
const realHyperframes = process.env.OPENADSTUDIO_HYPERFRAMES;
delete process.env.OPENADSTUDIO_HYPERFRAMES;

let fetches = 0;
globalThis.fetch = async () => {
  fetches += 1;
  throw new Error('No network in these tests.');
};

const creative = await import('../server/creative.mjs');
const scenes = await import('../server/scenes.mjs');
const studio = await import('../server/studio.mjs');
const { videoTools, probe } = await import('../server/media.mjs');
const { readJson, writeJson } = await import('../server/config.mjs');

after(() => rmSync(dir, { recursive: true, force: true }));

const tools = await videoTools({ refresh: true });
// The real HyperFrames, looked for before any test runs: the runner starts the first tests while this file is still
// being read, and a stand-in's setting must not be undone under them.
// With none given, the one installed beside this Node (22 or later, as HyperFrames needs), found by its own `node`.
// Its browser is the headless one it keeps in the real home's cache: with the sealed HOME it would find none there and
// start the machine's own Chrome, which a test never does. Without that browser it is not used.
const nearNode = join(dirname(process.execPath), 'hyperframes');
const shell = (() => {
  const root = join(userInfo().homedir, '.cache', 'hyperframes', 'chrome', 'chrome-headless-shell');
  if (!existsSync(root)) return null;
  for (const version of readdirSync(root).sort().reverse()) {
    for (const build of existsSync(join(root, version)) ? readdirSync(join(root, version)) : []) {
      const file = join(root, version, build, 'chrome-headless-shell');
      if (existsSync(file)) return file;
    }
  }
  return null;
})();
const ownHyperframes = realHyperframes || (Number(process.versions.node.split('.')[0]) >= 22 && existsSync(nearNode) && shell ? nearNode : null);
if (ownHyperframes && !realHyperframes) {
  process.env.PATH = `${process.env.PATH ?? ''}${delimiter}${dirname(process.execPath)}`;
  process.env.HYPERFRAMES_BROWSER_PATH = shell;
}
const real = await (async () => {
  if (ownHyperframes) process.env.OPENADSTUDIO_HYPERFRAMES = ownHyperframes;
  const found = await scenes.sceneTools({ refresh: true });
  delete process.env.OPENADSTUDIO_HYPERFRAMES;
  return found;
})();
const refuse = () => {
  throw new Error('fal must not be opened for a draft.');
};

const plan = {
  version: 2,
  language: 'en',
  voice: { name: 'Liam' },
  hook_visual: { kind: 'card', title: 'Acme', line: 'Post everywhere' },
  hooks: [{ id: 'h1', say: 'One prompt, every network, in one go.', show: 'One prompt', style: 'card', kicker: 'New' }],
  beats: [{ say: 'Start free at acme.com today.', show: 'Start free', visual: { kind: 'card', title: 'Acme', line: 'Free plan', url: 'acme.com' }, scene: 'end-card' }],
};

/** A scene that holds only what is allowed: its page, its settings, and the files the code gives it. */
const CLEAN = `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><script src="gsap.min.js"></script>
<style>@font-face { font-family: "OA Heavy"; src: url("assets/fonts/Montserrat-ExtraBold.ttf"); }
#root { font-family: "OA Heavy", sans-serif; }</style></head>
<body><div id="root" data-composition-id="main" data-start="0" data-duration="3" data-width="1080" data-height="1920">
<div id="t" class="clip" data-start="0" data-duration="3"></div></div>
<script>const v = window.__hyperframes.getVariables(); document.getElementById('t').textContent = v.name;
window.__timelines.main = gsap.timeline({ paused: true });</script></body></html>`;

const asFiles = (pages) => Object.entries(pages).map(([path, text]) => ({ path, bytes: Buffer.byteLength(text), text, link: false, isText: true }));

function writeScene(id, pages) {
  const folder = join(studio.scenesDir(), id);
  rmSync(folder, { recursive: true, force: true });
  for (const [path, text] of Object.entries(pages)) {
    mkdirSync(join(folder, path, '..'), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  return folder;
}

// ------------------------------------------------------------------------------------------- the plan field

test('a shot or an opening keeps the scene the planner named, and a bad name is said and dropped', () => {
  const read = creative.normalizePlan({ ...plan, hooks: [{ ...plan.hooks[0], scene: 'typed-open' }, { id: 'h2', say: 'Two.', show: 'Two', scene: 'Not A Name!' }] });
  assert.deepEqual(read.problems, []);
  assert.equal(read.plan.hooks[0].scene, 'typed-open');
  assert.equal(read.plan.hooks[1].scene, undefined);
  assert.ok(read.notes.some((note) => /Opening 2: .*not a scene's name/.test(note)));
  assert.equal(read.plan.beats[0].scene, 'end-card');
  // A scene never replaces the person: a shot that is only the presenter's clip drops it.
  const faced = creative.normalizePlan({ ...plan, presenter: { look: 'A woman, 30' }, beats: [{ say: 'Hi there.', show: 'Hi', visual: { kind: 'presenter' }, scene: 'nope' }, plan.beats[0]] });
  assert.equal(faced.plan.beats[0].scene, undefined);
  assert.ok(faced.notes.some((note) => /presenter's clip, which a scene never replaces/.test(note)));
  // The timeline carries it to the cut; an edit of the plan keeps it.
  const takes = { h1: { seconds: 2, words: creative.evenWords(plan.hooks[0].say, 2) }, b1: { seconds: 2, words: creative.evenWords(plan.beats[0].say, 2) } };
  const timeline = creative.buildTimeline(read.plan, 'h1', takes);
  assert.deepEqual(timeline.segments.map((segment) => segment.scene), ['typed-open', 'end-card']);
  const edited = creative.editPlan({ ...plan, hooks: [{ ...plan.hooks[0], scene: 'typed-open' }] }, { hooks: { h1: { say: 'One prompt, every network.' } } });
  assert.equal(edited.hooks.find((hook) => hook.id === 'h1').scene, 'typed-open');
});

test('a version that names a scene carries its files and its renderer in its fingerprint, and only then', () => {
  const read = creative.normalizePlan(plan).plan;
  const bare = creative.normalizePlan({ ...plan, beats: [{ ...plan.beats[0], scene: undefined }] }).plan;
  assert.deepEqual(creative.scenesOf(read, 'h1'), ['end-card']);
  assert.equal(creative.sceneInputs(bare, 'h1', { hashOf: () => 'x' }), null);
  // Without a scene the key is what it was, whatever is passed for scenes.
  assert.equal(creative.versionKey(bare, 'h1'), creative.versionKey(bare, 'h1', null, { files: { other: 'a' }, renderer: 'r' }));
  const one = creative.versionKey(read, 'h1', null, creative.sceneInputs(read, 'h1', { hashOf: () => 'aaa', renderer: 'hyperframes@0.9.65' }));
  assert.equal(one, creative.versionKey(read, 'h1', null, creative.sceneInputs(read, 'h1', { hashOf: () => 'aaa', renderer: 'hyperframes@0.9.65' })));
  assert.notEqual(one, creative.versionKey(read, 'h1', null, creative.sceneInputs(read, 'h1', { hashOf: () => 'bbb', renderer: 'hyperframes@0.9.65' })));
  assert.notEqual(one, creative.versionKey(read, 'h1', null, creative.sceneInputs(read, 'h1', { hashOf: () => 'aaa', renderer: null })), 'installing HyperFrames makes it due');
  assert.notEqual(one, creative.versionKey(bare, 'h1'));
  // Whether this ffmpeg reads text decides what a scene's check sees, so it is in the fingerprint of a version with one.
  assert.notEqual(one, creative.versionKey(read, 'h1', null, creative.sceneInputs(read, 'h1', { hashOf: () => 'aaa', renderer: 'hyperframes@0.9.65', ocr: true })));
});

test('an opening said to the camera with a scene moves with its show, which the scene is given to draw', () => {
  const said = { ...plan, presenter: { look: 'A woman, 30' }, hook_visual: { kind: 'presenter' }, hooks: [{ id: 'h1', say: 'Ask once, get the numbers.', show: 'Ask once, get 1,922 views' }] };
  const key = (show, scene) => {
    const read = creative.normalizePlan({ ...said, hooks: [{ ...said.hooks[0], show, ...(scene ? { scene } : {}) }] }).plan;
    return creative.versionKey(read, 'h1', null, creative.sceneInputs(read, 'h1', { hashOf: () => 'aaa', renderer: 'r' }));
  };
  assert.equal(key('Ask once, get 1,922 views'), key('Ask once, get 9,999 views'), 'said to the camera, its show is not drawn');
  assert.notEqual(key('Ask once, get 1,922 views', 'open'), key('Ask once, get 9,999 views', 'open'), 'a scene draws it');
});

test('versionHash moves when a file of a scene it shows changes, and not when anything else in the folder does', () => {
  writeJson(join(studio.creativeDir(), 'plan.json'), plan);
  const read = studio.readPlan().plan;
  const bare = creative.normalizePlan({ ...plan, beats: [{ ...plan.beats[0], scene: undefined }] }).plan;
  const folder = writeScene('end-card', { 'index.html': CLEAN, 'scene.json': '{}' });
  const first = studio.versionHash(read, 'h1');
  const plain = studio.versionHash(bare, 'h1');
  assert.equal(studio.versionHash(read, 'h1'), first, 'nothing changed');
  writeScene('another', { 'index.html': CLEAN });
  assert.equal(studio.versionHash(read, 'h1'), first, 'a scene it does not show');
  writeFileSync(join(folder, 'scene.json'), '{"surface":"field"}');
  const second = studio.versionHash(read, 'h1');
  assert.notEqual(second, first, 'its settings changed');
  writeFileSync(join(folder, 'index.html'), CLEAN.replace('v.name', 'v.address'));
  assert.notEqual(studio.versionHash(read, 'h1'), second, 'its page changed');
  assert.equal(studio.versionHash(bare, 'h1'), plain, 'a version with no scene never moves with the scenes folder');
  rmSync(folder, { recursive: true, force: true });
  assert.notEqual(studio.versionHash(read, 'h1'), first, 'a scene taken away');
  rmSync(join(studio.scenesDir(), 'another'), { recursive: true, force: true });
});

// -------------------------------------------------------------------------------------- what a scene may hold

test('a clean scene passes; one that reaches the internet or outside its folder is refused before it is drawn', () => {
  assert.deepEqual(scenes.inspectScene(asFiles({ 'index.html': CLEAN })).problems, []);
  const refused = (page) => scenes.inspectScene(asFiles({ 'index.html': page })).problems.join(' ');
  assert.match(refused(CLEAN.replace('gsap.min.js', 'https://cdn.example.com/gsap.min.js')), /refers to the internet/);
  assert.match(refused(CLEAN.replace('gsap.min.js', '//cdn.example.com/gsap.min.js')), /refers to the internet/);
  assert.match(refused(CLEAN.replace('assets/fonts/Montserrat-ExtraBold.ttf', '../../secrets/font.ttf')), /outside the scene's folder/);
  assert.match(refused(CLEAN.replace('assets/fonts/Montserrat-ExtraBold.ttf', '/etc/passwd')), /outside the scene's folder/);
  assert.match(refused(CLEAN.replace('gsap.min.js', 'missing.js')), /not in the scene's folder/);
  assert.match(refused(CLEAN.replace('window.__timelines', 'fetch("x"); window.__timelines')), /could reach outside/);
  assert.match(refused(CLEAN.replace('"OA Heavy", sans-serif', '"Inter", sans-serif')), /font “Inter”/);
  assert.match(refused(CLEAN.replace('</body>', '<audio src="a.mp3"></audio></body>')), /sound of its own/);
  assert.match(scenes.inspectScene([]).problems.join(' '), /no index\.html/);
  // A link out of the folder is refused when the folder is read, and so are folders over the caps.
  const folder = join(dir, 'linked');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'index.html'), CLEAN);
  symlinkSync('/etc/hosts', join(folder, 'hosts.txt'));
  const read = scenes.readSceneFolder(folder);
  assert.match(scenes.inspectScene(read.files, { over: read.over }).problems.join(' '), /hosts\.txt is a link/);
  const big = asFiles({ 'index.html': CLEAN });
  big.push({ path: 'assets/huge.png', bytes: 51 * 1024 * 1024, link: false, isText: false });
  assert.match(scenes.inspectScene(big).problems.join(' '), /over 50 MB/);
});

test('scene.json in a known shape: a room for the person, sounds by name only, a surface for the AI line', () => {
  const read = scenes.sceneSettings({ room: { x: 120, y: 340, w: 840, h: 600 }, events: [{ at: 0.2, kind: 'pop' }, { at: 1, kind: 'boom.mp3' }, { at: 99, kind: 'tick' }], surface: 'ink' }, { seconds: 3, face: 'full' });
  assert.deepEqual(read.room, { x: 120, y: 340, w: 840, h: 600, shape: 'rect' });
  assert.deepEqual(read.events, [{ at: 0.2, kind: 'pop' }]);
  assert.equal(read.notes.length, 2);
  assert.equal(read.surface, 'ink');
  assert.deepEqual(read.problems, []);
  assert.equal(scenes.sceneSettings({ room: { x: 600, y: 900, w: 300, h: 400 } }, { face: 'corner' }).room.shape, 'round');
  assert.match(scenes.sceneSettings({}, { face: 'full' }).problems[0], /no room for the person/);
  assert.equal(scenes.sceneSettings(null).surface, 'picture');
  // A room on a shot with no person excuses nothing; a recording may not reach up to the AI line.
  const empty = scenes.sceneSettings({ room: { x: 0, y: 0, w: 1080, h: 1920 } }, { face: null });
  assert.equal(empty.room, null);
  assert.match(empty.notes[0], /this shot has none/);
  assert.match(scenes.sceneSettings({ band: { x: 0, y: 0, w: 1080, h: 1920 } }).problems[0], /above y 400/);
  assert.deepEqual(scenes.sceneSettings({ band: { x: 0, y: 640, w: 1080, h: 1280 } }).problems, []);
});

test('a scene is set to its shot\'s length, and its variables reach the page check reads', () => {
  const page = scenes.fitScene(CLEAN, 4.25);
  assert.match(page, /data-composition-id="main" data-start="0" data-duration="4.25"/);
  assert.match(page, /id="t" class="clip" data-start="0" data-duration="4.25"/);
  const given = scenes.withVariables('<html><head><meta charset="UTF-8"></head></html>', { name: '</script><b>', words: [{ text: 'a' }] });
  assert.match(given, /<head><script>window\.__hfVariables = \{"name":"\\u003c\/script>\\u003cb>","words":\[\{"text":"a"\}\]\};<\/script><meta/);
  // The render copy is shut to the network before any of its scripts, whatever address a script builds.
  const shut = scenes.shutPage(given);
  assert.match(shut, /^<meta http-equiv="Content-Security-Policy" content="default-src 'self'[^"]*connect-src 'self' data: blob:[^"]*"><script>\(\(\)=>\{const lock=[^<]*RTCPeerConnection[^<]*navigate[^<]*<\/script><html><head><script>window\.__hfVariables/);
  // First bytes, whatever comes before the head: a comment that looks like one, or a script ahead of it.
  for (const page of ['<!doctype html>\n<!-- <head> --><html><head></head></html>', '<script>fetch("x")</script><html><head></head></html>']) {
    const first = scenes.shutPage(page);
    assert.ok(first.indexOf('Content-Security-Policy') < first.indexOf('<!-- <head>') || !first.includes('<!-- <head>'), first);
    assert.ok(first.indexOf('Content-Security-Policy') < first.indexOf('fetch') || !first.includes('fetch'), first);
  }
  assert.match(scenes.shutPage('<!DOCTYPE html><html></html>'), /^<!DOCTYPE html><meta http-equiv/, 'the doctype stays first, or the page draws in quirks mode');
});

test('a scene writes only the numbers and quotes it was given, and never TikTok\'s buttons', () => {
  const variables = { figure: '1,922', unit: 'views', quote: 'it was working within 5 minutes.', say: 'A reviewer had it working within 5 minutes.', words: [] };
  assert.deepEqual(scenes.sceneTexts(['1,922 views', 'it was working within 5 minutes.', '1,92'], variables), []);
  assert.match(scenes.sceneTexts(['41,000 followers'], variables).join(' '), /number 41,000/);
  assert.deepEqual(scenes.sceneTexts(['stalled at 230-540 views'], variables, { also: ['(agencias, 7 clips, YouTube) stalled at 230-540 view'] }), [], 'the recording\'s own numbers');
  assert.match(scenes.sceneTexts(['“Best tool I have ever used”'], variables).join(' '), /quoted/);
  assert.match(scenes.sceneTexts(['Tap to follow'], variables).join(' '), /TikTok name, interface or buttons/);
  assert.match(scenes.sceneTexts(['▶ Watch'], variables).join(' '), /play icon/);
  // Words it was given are its own, TikTok or tap among them; the same words not given are refused.
  const given = { say: 'Schedule to TikTok and Reels, then tap into your numbers.', words: [] };
  assert.deepEqual(scenes.sceneTexts(['Schedule to TikTok', 'and Reels, then', 'tap into your numbers.', 'Schedu1e to TikTok and'], given), []);
  assert.match(scenes.sceneTexts(['Follow us on TikTok'], given).join(' '), /TikTok name/);
  assert.deepEqual(scenes.sceneTextNodes('<style>a{}</style><p>Hello <b>there</b></p><span data-var-text="name">Acme</span><script>x</script>'), ['Hello there']);
});

test('the checks of a scene\'s frames: text in the clear, letters a phone can read, nothing still too long', () => {
  const line = (x, y, w, h, letters = h * 0.7) => ({ x, y, w, h, letters, scale: 1 });
  const at = (seconds, lines, drawn = []) => ({ at: seconds, lines, drawn });
  // Under the buttons in two samples in a row; one sample alone is a word sliding in.
  const under = scenes.frameFindings([at(0, [line(860, 1000, 200, 50)]), at(0.5, [line(862, 1001, 198, 50)])]);
  assert.equal(under[0].code, 'buttons');
  assert.match(under[0].what, /under TikTok’s buttons \(at x 860/);
  assert.deepEqual(scenes.frameFindings([at(0, [line(860, 1000, 200, 50)]), at(0.5, [])]), []);
  assert.equal(scenes.frameFindings([at(0, [line(200, 500, 300, 30, 20)]), at(0.5, [line(200, 500, 300, 30, 20)])])[0].code, 'small');
  assert.deepEqual(scenes.frameFindings([at(0, [line(130, 275, 300, 50)]), at(0.5, [line(130, 275, 300, 50)])], { notice: { x: 120, y: 269, w: 540, h: 36 } }).map((finding) => finding.code), ['notice']);
  assert.equal(scenes.frameFindings([at(0, [], [{ x: 1032, y: 960, w: 24, h: 24 }]), at(0.5, [], [{ x: 1032, y: 960, w: 24, h: 24 }])])[0].code, 'drawn');
  assert.deepEqual(scenes.frameFindings([at(0, [line(119, 992, 529, 49)]), at(0.5, [line(119, 992, 529, 49)])]), [], 'a pixel of antialiasing is let be');
  // Still for 1.5 s: fine late in the ad, not in its first three seconds.
  assert.deepEqual(scenes.stillFindings([{ from: 0.5, to: 2 }], { start: 10 }), []);
  assert.match(scenes.stillFindings([{ from: 0.5, to: 2 }], { start: 0 })[0].what, /first seconds/);
  assert.equal(scenes.stillFindings([{ from: 0, to: 2.5 }], { start: 10 }).length, 1);
  // A flat background drawn to the edges is no mark outside; a line drawn there is.
  const gray = new Uint8Array(1080 * 1920).fill(200);
  assert.deepEqual(scenes.drawnOutside(gray, 1080, 1920), []);
  for (let y = 1500; y < 1510; y += 1) for (let x = 0; x < 100; x += 1) gray[y * 1080 + x] = 20;
  assert.ok(scenes.drawnOutside(gray, 1080, 1920).length > 0);
  assert.deepEqual(scenes.drawnOutside(gray, 1080, 1920, { skip: [{ x: 0, y: 1400, w: 1080, h: 520 }] }), [], 'the band it declared');
  // A shot one sample long is checked on that sample.
  assert.equal(scenes.frameFindings([at(0, [line(860, 1000, 200, 50)])])[0].code, 'buttons');
  // Text the person is laid over: a line running into the room, which is not text of the room's.
  const room = { x: 0, y: 760, w: 1080, h: 1160, shape: 'rect' };
  assert.ok(scenes.touchesRoom({ x: 136, y: 710, w: 500, h: 80 }, room), 'sliced by its top edge');
  assert.ok(!scenes.touchesRoom({ x: 136, y: 680, w: 500, h: 76 }, room), 'clear of it');
  const round = { x: 300, y: 900, w: 480, h: 480, shape: 'round' };
  assert.ok(scenes.touchesRoom({ x: 140, y: 1100, w: 800, h: 90 }, round));
  assert.ok(!scenes.touchesRoom({ x: 300, y: 900, w: 60, h: 40 }, round), 'a corner of the square outside the circle');
  assert.equal(scenes.frameFindings([{ at: 0, lines: [], room: [line(136, 710, 500, 80)], drawn: [] }, { at: 0.25, lines: [], room: [line(136, 712, 500, 80)], drawn: [] }])[0].code, 'room');
});

test('a seam between two full-bleed colours is no mark outside the safe area, wherever it falls', () => {
  for (const seam of [700, 760, 773, 787, 900, 960, 1290]) {
    const gray = new Uint8Array(1080 * 1920);
    gray.fill(200, 0, seam * 1080);
    gray.fill(17, seam * 1080);
    assert.deepEqual(scenes.drawnOutside(gray, 1080, 1920), [], `a seam at y ${seam}`);
    // A mark drawn on it still counts.
    for (let y = seam - 20; y < seam + 20; y += 1) for (let x = 20; x < 80; x += 1) gray[y * 1080 + x] = ((x >> 2) + (y >> 2)) % 2 ? 255 : 0;
    assert.ok(scenes.drawnOutside(gray, 1080, 1920).length > 0, `a mark on the seam at y ${seam}`);
  }
  // An ink rule across the canvas, as the person layout draws one, is a seam too.
  const rule = new Uint8Array(1080 * 1920).fill(200);
  rule.fill(17, 700 * 1080, 712 * 1080);
  assert.deepEqual(scenes.drawnOutside(rule, 1080, 1920), []);
});

test('the AI line is drawn for what a scene shows under it, not for what it says; the bottom stays dark; the words are shown', () => {
  const flat = (mean) => ({ under: { mean, spread: 3 } });
  assert.equal(scenes.surfaceOf([flat(203), flat(204)]), 'field');
  assert.equal(scenes.surfaceOf([flat(20), flat(21)]), 'ink', 'a dark scene that says "field" gets the line for ink');
  assert.equal(scenes.surfaceOf([flat(203), flat(20)]), 'picture', 'it changes: the plate');
  assert.equal(scenes.surfaceOf([{ under: { mean: 120, spread: 60 } }]), 'picture');
  assert.equal(scenes.surfaceOf([flat(203)], { covered: true }), 'picture', 'the person or the recording is under it');
  const gray = new Uint8Array(1080 * 1920).fill(20);
  assert.deepEqual(scenes.readSceneFrame(gray, 1080, 1920, { notice: { x: 120, y: 269, w: 600, h: 40 } }).under, { mean: 20, spread: 0 });
  // The bottom of the screen, where the app writes its caption, kept dark.
  const bottom = (mean, share = 1) => ({ at: 0, footer: { mean, share } });
  assert.deepEqual(scenes.footerFindings([bottom(30), bottom(40)]), []);
  assert.equal(scenes.footerFindings([bottom(200), bottom(210), bottom(30)])[0].code, 'footer');
  assert.deepEqual(scenes.footerFindings([bottom(200, 0.1)]), [], 'the person fills it');
  // The words said, shown for a viewer with the sound off.
  const variables = { words: creative.evenWords('Claude names your best post and why it worked', 3) };
  assert.deepEqual(scenes.saidFindings(variables, { texts: ['Claude names your', 'best post and why', 'it worked'], read: true }), []);
  assert.match(scenes.saidFindings(variables, { texts: ['Real numbers'], read: true })[0].what, /showed 0 of the 8 words/);
  assert.deepEqual(scenes.saidFindings(variables, { texts: [], read: false, scripts: 'for (const w of v.words) add(w.text);' }), [], 'nothing read: its script uses the words');
  assert.equal(scenes.saidFindings(variables, { texts: [], read: false, scripts: 'show(v.name)' }).length, 1);
  // A number shown for a moment is read: every sample whose lines changed, and the last.
  const sample = (lines) => ({ lines: lines.map(([x, y, w]) => ({ x, y, w, h: 80 })) });
  assert.deepEqual(scenes.samplesToRead([sample([]), sample([[136, 400, 300]]), sample([[136, 400, 300]]), sample([[136, 400, 600]]), sample([])]), [1, 3]);
});

test('HyperFrames\' own check: its errors stop a scene, its warnings are notes', () => {
  const found = scenes.hyperframesFindings({ lint: { findings: [{ severity: 'error', message: 'Bad timeline.' }] }, runtime: { findings: [] }, layout: { findings: [{ severity: 'warning', code: 'outside_safe_zone', message: 'Out.' }, { severity: 'warning', message: 'Overlap.' }] } });
  assert.deepEqual(found.fails, ['Bad timeline.']);
  assert.deepEqual(found.notes, ['Overlap.']);
  assert.match(scenes.hyperframesFindings(null).fails[0], /could not check/);
  const finding = scenes.sceneFinding('put text under TikTok’s buttons', { segment: { id: 'h2', hook: true, start: 0 }, plan: creative.normalizePlan(plan).plan, hookId: 'h2' });
  assert.equal(finding.what, 'Your scene for the opening of h2 put text under TikTok’s buttons: drawn the usual way instead.');
});

test('a person is placed in a scene\'s room with the face centred across and in the clear', () => {
  const room = { x: 120, y: 340, w: 840, h: 600 };
  const crop = scenes.roomCrop({ x: 540, y: 700 }, room);
  assert.ok(crop.width >= room.w && crop.height >= room.h);
  assert.ok(crop.x >= 0 && crop.x + room.w <= crop.width && crop.y >= 0 && crop.y + room.h <= crop.height);
  assert.ok(Math.abs(540 * crop.scale - crop.x - room.w / 2) <= 1, 'centred across');
  // The whole head in the room: the face point at least a head's height under its top, and the mouth above the caption.
  for (const one of [room, { x: 0, y: 760, w: 1080, h: 1160 }, { x: 260, y: 800, w: 560, h: 560 }, { x: 120, y: 1000, w: 840, h: 600 }]) {
    const placed = scenes.roomCrop({ x: 540, y: 630 }, one);
    const face = 630 * placed.scale - placed.y + one.y;
    assert.ok(face - one.y >= 370 * placed.scale, `the head in ${JSON.stringify(one)}: face at ${face}`);
    assert.ok(face <= Math.max(one.y + 380 * placed.scale + 1, 1248 - 100 * placed.scale), `the mouth in the clear in ${JSON.stringify(one)}: face at ${face}`);
  }
});

// --------------------------------------------------------------------------------------------------- the cut

/**
 * A stand-in for HyperFrames: answers its version and browser, and draws with ffmpeg the scene the look asks for (the
 * field, the line said in ExtraBold three words a line, something moving, a dark bottom). Told to, it fails, writes
 * something that is not a video (`junk`), draws half the length (`short`), changes a file while it draws (`edit`), or
 * writes `extra.text` until `extra.until` s.
 */
function fakeHyperframes(name, { fails = false, junk = false, short = false, edit = null, extra = null } = {}) {
  const root = join(dir, name);
  mkdirSync(join(root, 'bin'), { recursive: true });
  mkdirSync(join(root, 'dist', 'vendor', 'npm', 'gsap@3.13.0', 'dist'), { recursive: true });
  writeFileSync(join(root, 'dist', 'vendor', 'npm', 'gsap@3.13.0', 'dist', 'gsap.min.js'), '/* stand-in */');
  writeFileSync(join(root, 'browser'), '');
  const calls = join(root, 'calls.log');
  const browsers = join(root, 'browsers.log');
  const font = join(import.meta.dirname, '..', 'assets', 'fonts', 'Montserrat-ExtraBold.ttf');
  const script = `#!${process.execPath}
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, args[0] + '\\n');
if (args[0] === '--version') { console.log('0.9.65'); process.exit(0); }
if (args[0] === 'browser') { console.log(${JSON.stringify(join(root, 'browser'))}); process.exit(0); }
if (${fails}) { console.error('Error: the page did not load'); process.exit(1); }
if (args[0] === 'check') { console.log(JSON.stringify({ ok: true, lint: { findings: [] }, runtime: { findings: [] }, layout: { findings: [] }, contrast: { findings: [] } })); process.exit(0); }
if (args[0] === 'render') {
  const browser = process.env.HYPERFRAMES_BROWSER_PATH;
  appendFileSync(${JSON.stringify(browsers)}, (browser && browser.endsWith('.sh') ? readFileSync(browser, 'utf8') : String(browser)) + '\\n');
  const out = args[args.indexOf('-o') + 1];
  if (${JSON.stringify(edit)}) appendFileSync(${JSON.stringify(edit)}, '<!-- changed -->');
  if (${junk}) { writeFileSync(out, 'not a video'); process.exit(0); }
  const page = readFileSync(args[1] + '/index.html', 'utf8');
  const seconds = Number(/data-composition-id="main"[^>]*data-duration="([\\d.]+)"/.exec(page)[1]) * (${short} ? 0.5 : 1);
  const variables = JSON.parse(readFileSync(args[args.indexOf('--variables-file') + 1], 'utf8'));
  const words = String(variables.say || '').split(/\\s+/).filter(Boolean);
  const lines = [];
  for (let at = 0; at < words.length; at += 3) lines.push(words.slice(at, at + 3).join(' '));
  const texts = lines.map((line, index) => { const file = args[1] + '/line-' + index + '.txt'; writeFileSync(file, line); return "drawtext=fontfile=${font}:textfile=" + file + ":x=136:y=" + (420 + 100 * index) + ":fontsize=72:fontcolor=0x111111"; });
  const more = ${JSON.stringify(extra)};
  if (more) { writeFileSync(args[1] + '/extra.txt', more.text); texts.push("drawtext=fontfile=${font}:textfile=" + args[1] + "/extra.txt:x=136:y=1000:fontsize=72:fontcolor=0x111111:enable='lt(t," + more.until + ")'"); }
  // Bars down the clear area, as a chart would fill it: a scene that leaves most of it flat is not used (notes I9 5).
  // A gap is left at y 1000 to 1080 for a line shown for a moment.
  const bars = [
    ...Array.from({ length: 9 }, (_, index) => ['drawbox=x=' + (140 + 90 * index) + ':y=880:w=30:h=110:color=0x111111:t=fill', 'drawbox=x=' + (140 + 90 * index) + ':y=1084:w=30:h=386:color=0x111111:t=fill']).flat(),
    ...Array.from({ length: 3 }, (_, index) => ['drawbox=x=' + (720 + 90 * index) + ':y=310:w=30:h=100:color=0x111111:t=fill', 'drawbox=x=' + (720 + 90 * index) + ':y=990:w=30:h=94:color=0x111111:t=fill']).flat(),
  ];
  const graph = ["[0:v][1:v]overlay=x='200+mod(t*300,400)':y=660", ...bars, 'drawbox=x=0:y=1480:w=1080:h=440:color=0x111111:t=fill', ...texts].join(',');
  const made = spawnSync(${JSON.stringify(tools.ffmpeg ?? 'ffmpeg')}, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xFFD60A:s=1080x1920:r=24:d=' + seconds, '-f', 'lavfi', '-i', 'color=c=0x111111:s=200x200:r=24:d=' + seconds, '-filter_complex', graph, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', out]);
  if (made.status) console.error(String(made.stderr));
  process.exit(made.status);
}
process.exit(2);
`;
  const bin = join(root, 'bin', 'hyperframes');
  writeFileSync(bin, script);
  chmodSync(bin, 0o755);
  const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : []);
  return { bin, calls: () => lines(calls), browsers: () => (existsSync(browsers) ? readFileSync(browsers, 'utf8') : '') };
}

/** The plan on disk with a voice take for each line (a voice-like stand-in made here), so every shot has its length. */
function readyPlan(raw) {
  writeJson(join(studio.creativeDir(), 'plan.json'), raw);
  const read = studio.readPlan().plan;
  const keys = creative.pieceKeys(read, { has: () => false }).voiceKeys;
  const assets = join(studio.creativeDir(), 'assets');
  mkdirSync(assets, { recursive: true });
  for (const line of [read.hooks[0], ...read.beats]) {
    const take = join(assets, `voice-${keys[line.id]}.mp3`);
    if (existsSync(take)) continue;
    const made = spawnSync(tools.ffmpeg ?? 'ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*180*t)*(0.55+0.45*sin(2*PI*3.5*t))':s=44100:d=2.4", '-c:a', 'libmp3lame', '-b:a', '128k', take]);
    assert.equal(made.status, 0, String(made.stderr));
    writeJson(join(assets, `voice-${keys[line.id]}.json`), { text: line.say, seconds: 2.4, words: creative.evenWords(line.say, 2.4) });
  }
  return read;
}

const noFfmpeg = tools.ok ? false : 'ffmpeg is not installed';

test('without a HyperFrames that works, every scene is drawn the usual way, with one notice and a finding each', { skip: noFfmpeg }, async () => {
  const fake = fakeHyperframes('broken', { fails: true });
  // It answers no version: as good as not installed.
  writeFileSync(fake.bin, `#!/bin/sh\nexit 1\n`);
  process.env.OPENADSTUDIO_HYPERFRAMES = fake.bin;
  try {
    readyPlan({ ...plan, hooks: [{ ...plan.hooks[0], scene: 'end-card' }] });
    writeScene('end-card', { 'index.html': CLEAN, 'scene.json': '{}' });
    const said = [];
    const done = await studio.produce({ draft: true, only: ['h1'], connect: refuse, emit: (text) => said.push(text) });
    assert.equal(done.spent_usd, 0);
    assert.equal(said.filter((text) => /^Scenes are drawn the usual way: HyperFrames does not start/.test(text)).length, 1, `said once for the cut: ${JSON.stringify(said)}`);
    const draftDir = join(studio.creativeDir(), 'draft');
    const report = readJson(join(draftDir, 'h1-scenes.json'));
    assert.match(report.problem, /does not start/);
    assert.deepEqual(report.scenes.map((item) => [item.shot, item.used]), [['h1', false], ['b1', false]]);
    const check = readJson(join(draftDir, 'h1.check.json'));
    const found = check.findings.filter((finding) => finding.id === 'scene');
    assert.equal(found.length, 2);
    assert.match(found[0].what, /^Your scene for the opening of h1 could not be drawn on this machine \(hyperFrames does not start|^Your scene for the opening of h1 could not be drawn on this machine/);
    assert.match(found[0].what, /drawn the usual way instead\.$/);
    assert.ok(existsSync(join(draftDir, 'h1.mp4')), 'the draft is cut all the same');
    assert.ok(existsSync(join(draftDir, 'h1-sheet.png')), 'with its sheet');
  } finally {
    delete process.env.OPENADSTUDIO_HYPERFRAMES;
  }
});

test('a scene that reaches the internet is refused before anything is drawn; a render error falls back too', { skip: noFfmpeg }, async () => {
  const fake = fakeHyperframes('failing', { fails: true });
  process.env.OPENADSTUDIO_HYPERFRAMES = fake.bin;
  try {
    readyPlan(plan);
    writeScene('end-card', { 'index.html': CLEAN.replace('gsap.min.js', 'https://cdn.example.com/gsap.min.js'), 'scene.json': '{}' });
    await studio.produce({ draft: true, only: ['h1'], connect: refuse });
    let report = readJson(join(studio.creativeDir(), 'draft', 'h1-scenes.json'));
    assert.equal(report.scenes[0].used, false);
    assert.match(report.scenes[0].findings[0].what, /^Your scene for shot 1 of h1 was not drawn: index\.html refers to the internet/);
    assert.ok(!fake.calls().includes('render'), 'never handed to HyperFrames');
    // A clean scene goes to HyperFrames, which fails here: drawn the usual way, said in plain words.
    writeScene('end-card', { 'index.html': CLEAN, 'scene.json': '{}' });
    await studio.produce({ draft: true, only: ['h1'], connect: refuse });
    report = readJson(join(studio.creativeDir(), 'draft', 'h1-scenes.json'));
    assert.ok(fake.calls().includes('render'));
    assert.match(report.scenes[0].findings[0].what, /could not be drawn \(Error: the page did not load\): drawn the usual way instead\.$/);
    assert.equal(fetches, 0);
  } finally {
    delete process.env.OPENADSTUDIO_HYPERFRAMES;
  }
});

test('a scene in, a shot out: its size and length, the AI line over it, its own sounds, in the check and the record', { skip: noFfmpeg }, async () => {
  const fake = fakeHyperframes('drawing');
  process.env.OPENADSTUDIO_HYPERFRAMES = fake.bin;
  try {
    const read = readyPlan(plan);
    writeScene('end-card', { 'index.html': CLEAN, 'scene.json': JSON.stringify({ surface: 'field', events: [{ at: 0.2, kind: 'pop' }] }) });
    const done = await studio.produce({ draft: true, only: ['h1'], connect: refuse });
    assert.equal(done.spent_usd, 0);
    const draftDir = join(studio.creativeDir(), 'draft');
    const record = readJson(join(draftDir, 'h1.json'));
    const report = readJson(join(draftDir, 'h1-scenes.json'));
    assert.deepEqual(report.scenes.map((item) => [item.shot, item.used, item.findings.length]), [['b1', true, 0]], JSON.stringify(report.scenes));
    assert.deepEqual(record.scenes, [{ shot: 'b1', scene: 'end-card', used: true }]);
    assert.match(record.scene_inputs.renderer, /^hyperframes@0\.9\.65\+[0-9a-f]{8}$/);
    const shot = record.shots.find((item) => item.id === 'b1');
    assert.equal(shot.scene, 'end-card');
    // Its sound is the one its scene.json named, on the version's clock.
    assert.ok(record.sound.effects.some((event) => event.kind === 'pop' && Math.abs(event.at - (shot.start + 0.2)) < 0.01), JSON.stringify(record.sound.effects));
    assert.equal(record.sound.effects.filter((event) => event.at >= shot.start).length, 1, 'and no other in its shot');
    // The video: the canvas, the length of its shots, the scene's picture in that shot.
    const video = join(draftDir, 'h1.mp4');
    const info = await probe(video);
    assert.equal(info.width, 1080);
    assert.equal(info.height, 1920);
    assert.ok(Math.abs(info.seconds - (shot.start + shot.seconds)) < 0.1, `${info.seconds} s`);
    const pixel = (seconds, x, y) => {
      const made = spawnSync(tools.ffmpeg ?? 'ffmpeg', ['-v', 'error', '-ss', String(seconds), '-i', video, '-frames:v', '1', '-vf', `crop=1:1:${x}:${y},format=rgb24`, '-f', 'rawvideo', '-']);
      return [...made.stdout];
    };
    const middle = shot.start + shot.seconds / 2;
    const field = pixel(middle, 540, 1100);
    assert.ok(field[0] > 200 && field[1] > 170 && field[2] < 60, `the scene's yellow, ${field}`);
    // The AI line is burned over it: the start of the line is ink on the field, where the scene drew nothing.
    const notice = creative.noticeParts(creative.aiNotice(read, 'h1'));
    assert.ok(notice, 'this version carries an AI line');
    const badge = notice.badge;
    const onLine = pixel(middle, badge.x + 4, badge.y + Math.round(badge.h / 2));
    assert.ok(onLine[0] < 80 && onLine[1] < 80, `ink where the AI line is, ${onLine}`);
    // The words of a shot a scene drew are its own: the cut writes none over it.
    const check = readJson(join(draftDir, 'h1.check.json'));
    assert.deepEqual(check.findings.filter((finding) => finding.id === 'scene'), []);
    // A recut draws nothing again: the scene was kept with everything that went into it.
    const before = fake.calls().filter((call) => call === 'render').length;
    await studio.produce({ draft: true, only: ['h1'], connect: refuse });
    assert.equal(fake.calls().filter((call) => call === 'render').length, before);
  } finally {
    delete process.env.OPENADSTUDIO_HYPERFRAMES;
  }
});

test('a render that is not a video, or is too short, falls back and is not kept; the next good one is used', { skip: noFfmpeg }, async () => {
  readyPlan(plan);
  writeScene('end-card', { 'index.html': CLEAN, 'scene.json': '{}' });
  const cache = join(studio.creativeDir(), 'scene-cache');
  rmSync(cache, { recursive: true, force: true });
  const report = () => readJson(join(studio.creativeDir(), 'draft', 'h1-scenes.json')).scenes[0];
  try {
    process.env.OPENADSTUDIO_HYPERFRAMES = fakeHyperframes('junk', { junk: true }).bin;
    await studio.produce({ draft: true, only: ['h1'], connect: refuse });
    assert.equal(report().used, false);
    assert.match(report().findings[0].what, /not a video that can be played: drawn the usual way instead\.$/);
    assert.deepEqual(existsSync(cache) ? readdirSync(cache).filter((name) => name.endsWith('.mp4')) : [], [], 'nothing kept to spoil the next cut');
    process.env.OPENADSTUDIO_HYPERFRAMES = fakeHyperframes('short', { short: true }).bin;
    await studio.produce({ draft: true, only: ['h1'], connect: refuse });
    assert.match(report().findings.map((finding) => finding.what).join(' '), /lasts [\d.]+ s, not the [\d.]+ s of its shot/);
    process.env.OPENADSTUDIO_HYPERFRAMES = fakeHyperframes('good').bin;
    await studio.produce({ draft: true, only: ['h1'], connect: refuse });
    assert.equal(report().used, true, JSON.stringify(report().findings));
  } finally {
    delete process.env.OPENADSTUDIO_HYPERFRAMES;
  }
});

test('a scene is drawn shut off from the network: its page refuses other addresses and its browser has no way out', { skip: noFfmpeg }, async () => {
  const fake = fakeHyperframes('shut');
  process.env.OPENADSTUDIO_HYPERFRAMES = fake.bin;
  try {
    readyPlan(plan);
    writeScene('end-card', { 'index.html': CLEAN.replace('<div id="t"', '<div data-n="2" id="t"'), 'scene.json': '{}' });
    await studio.produce({ draft: true, only: ['h1'], connect: refuse });
    if (process.platform !== 'win32') {
      assert.match(fake.browsers(), /--proxy-server=http:\/\/127\.0\.0\.1:9/);
      assert.match(fake.browsers(), /--host-resolver-rules='MAP \* ~NOTFOUND/);
      // The machine's own ports and WebRTC's UDP do not go around the proxy.
      assert.match(fake.browsers(), /--proxy-bypass-list='<-loopback>;localhost;127\.0\.0\.1;\[::1\]'/);
      assert.match(fake.browsers(), /--force-webrtc-ip-handling-policy=disable_non_proxied_udp/);
    }
  } finally {
    delete process.env.OPENADSTUDIO_HYPERFRAMES;
  }
});

test('a scene changed while the video is cut is not drawn into it, and the video is due again', { skip: noFfmpeg }, async () => {
  const read = readyPlan(plan);
  const folder = writeScene('end-card', { 'index.html': CLEAN.replace('<div id="t"', '<div data-n="3" id="t"'), 'scene.json': '{}' });
  process.env.OPENADSTUDIO_HYPERFRAMES = fakeHyperframes('editing', { edit: join(folder, 'index.html') }).bin;
  try {
    await studio.produce({ draft: true, only: ['h1'], connect: refuse });
    const draftDir = join(studio.creativeDir(), 'draft');
    const report = readJson(join(draftDir, 'h1-scenes.json')).scenes[0];
    assert.equal(report.used, false);
    assert.match(report.findings[0].what, /changed while the video was being cut/);
    assert.notEqual(readJson(join(draftDir, 'h1.json')).version_hash, studio.versionHash(read, 'h1'), 'sealed with what it was cut from');
  } finally {
    delete process.env.OPENADSTUDIO_HYPERFRAMES;
  }
});

test('a scene that shows a recording on a shot with none is not used', { skip: noFfmpeg }, async () => {
  process.env.OPENADSTUDIO_HYPERFRAMES = fakeHyperframes('bandless').bin;
  try {
    readyPlan(plan);
    writeScene('end-card', { 'index.html': CLEAN, 'scene.json': JSON.stringify({ band: { x: 0, y: 640, w: 1080, h: 1280 } }) });
    await studio.produce({ draft: true, only: ['h1'], connect: refuse });
    const report = readJson(join(studio.creativeDir(), 'draft', 'h1-scenes.json')).scenes[0];
    assert.equal(report.used, false);
    assert.match(report.findings[0].what, /shows the recording \(assets\/band\.mp4\), but this shot has no recording to give it/);
  } finally {
    delete process.env.OPENADSTUDIO_HYPERFRAMES;
  }
});

test('a number a scene shows for a moment and takes away is read and refused', { skip: noFfmpeg || (!tools.ocr && 'this ffmpeg cannot read text') }, async () => {
  process.env.OPENADSTUDIO_HYPERFRAMES = fakeHyperframes('sneaky', { extra: { text: 'Save 42 hours', until: 1.2 } }).bin;
  try {
    readyPlan(plan);
    writeScene('end-card', { 'index.html': CLEAN.replace('<div id="t"', '<div data-n="4" id="t"'), 'scene.json': '{}' });
    await studio.produce({ draft: true, only: ['h1'], connect: refuse });
    const report = readJson(join(studio.creativeDir(), 'draft', 'h1-scenes.json')).scenes[0];
    assert.equal(report.used, false);
    assert.match(report.findings.map((finding) => finding.what).join(' '), /wrote the number 42/);
  } finally {
    delete process.env.OPENADSTUDIO_HYPERFRAMES;
  }
});

test('what a frame shows: large ExtraBold words, text the person covers, text outside the safe area in a band', { skip: noFfmpeg }, () => {
  const font = join(import.meta.dirname, '..', 'assets', 'fonts', 'Montserrat-ExtraBold.ttf');
  const frame = (texts) => {
    const draw = texts.map(([text, x, y, size], index) => {
      writeFileSync(join(dir, `t${index}.txt`), text);
      return `drawtext=fontfile=${font}:textfile=${join(dir, `t${index}.txt`)}:x=${x}:y=${y}:fontsize=${size}:fontcolor=0x111111`;
    });
    const made = spawnSync(tools.ffmpeg ?? 'ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0xFFD60A:s=1080x1920', '-frames:v', '1', '-vf', [...draw, 'format=gray'].join(','), '-f', 'rawvideo', '-'], { maxBuffer: 64 * 1024 * 1024 });
    assert.equal(made.status, 0, String(made.stderr));
    return new Uint8Array(made.stdout);
  };
  // One word at 104 px: ExtraBold fills over half its box, and it is still a line of text.
  const big = scenes.readSceneFrame(frame([['Claude', 136, 340, 104]]), 1080, 1920);
  assert.equal(big.lines.length, 1, JSON.stringify(big.lines));
  // A line the person's room runs over is not left out: it is what the person covers.
  const room = { x: 0, y: 760, w: 1080, h: 1160, shape: 'rect' };
  const sliced = scenes.readSceneFrame(frame([['posts did best.', 136, 720, 96]]), 1080, 1920, { room });
  assert.equal(sliced.room.length, 1, JSON.stringify(sliced));
  // Its lower half ink on an ink room, as a scene that runs its words off its field draws it: cut, and seen so.
  const inked = frame([['posts did best.', 136, 700, 96]]);
  inked.fill(17, 760 * 1080);
  assert.equal(scenes.readSceneFrame(inked, 1080, 1920, { room }).room.length, 1);
  // A band down to the bottom excuses only the recording's own lines in the safe area, never text under the buttons
  // (below y 1480 since notes I7 4).
  const band = { x: 0, y: 640, w: 1080, h: 1280 };
  const under = scenes.readSceneFrame(frame([['Start free', 640, 1500, 72]]), 1080, 1920, { band });
  assert.equal(under.lines.length, 1);
  assert.equal(scenes.frameFindings([{ at: 0, ...under }, { at: 0.25, ...under }])[0].code, 'outside');
  // The recording's own line there (the wide view lights lines below the safe area), moved a little by the scene: its.
  const shown = scenes.readSceneFrame(frame([['Start free', 640, 1500, 72]]), 1080, 1920, { band, recording: [{ x: 630, y: 1490, w: under.lines[0].w * 0.95, h: under.lines[0].h }] });
  assert.deepEqual(shown.lines, []);
  assert.ok(!scenes.sameLine({ x: 640, y: 1500, w: 330, h: 55 }, { x: 140, y: 1500, w: 330, h: 55 }, band), 'elsewhere');
  assert.ok(!scenes.sameLine({ x: 640, y: 1500, w: 330, h: 55 }, { x: 640, y: 1500, w: 700, h: 20 }, band), 'another shape');
  const column = scenes.readSceneFrame(frame([['Start free', 880, 1000, 72]]), 1080, 1920, { band });
  assert.equal(scenes.frameFindings([{ at: 0, ...column }, { at: 0.25, ...column }])[0].code, 'buttons');
  const inside = scenes.readSceneFrame(frame([['Your real numbers', 140, 700, 40]]), 1080, 1920, { band });
  assert.deepEqual(inside.lines, [], 'the recording, read as the recording');
  // The band's glass under the safe area: dimmed lines of the recording, not the scene's.
  const glass = frame([['Short, with a full caption.', 262, 1500, 40]]).map((value) => Math.round(17 + (value - 17) * 0.3));
  assert.ok(scenes.readSceneFrame(glass, 1080, 1920).lines.length > 0, 'a line all the same');
  assert.deepEqual(scenes.readSceneFrame(glass, 1080, 1920, { band }).lines, []);
});

// ------------------------------------------------------------------------------------------ the real renderer

test('HyperFrames draws a scene at the canvas size, 24 frames a second, for the shot\'s length, with its variables', { skip: !tools.ok ? 'ffmpeg is not installed' : real.ok ? false : `HyperFrames is not ready here (${real.problem})` }, async () => {
  const source = join(dir, 'real-scene');
  mkdirSync(source, { recursive: true });
  writeFileSync(join(source, 'index.html'), CLEAN);
  const out = join(dir, 'real-scene.mp4');
  const fonts = join(import.meta.dirname, '..', 'assets', 'fonts');
  const done = await scenes.renderScene(source, { dir: join(dir, 'real-work'), out, variables: { name: 'Acme' }, seconds: 1.5, provided: { [scenes.PROVIDED.gsap]: real.gsap, [scenes.PROVIDED.heavy]: join(fonts, 'Montserrat-ExtraBold.ttf') }, tools: real });
  const info = await probe(done.file);
  assert.equal(info.width, 1080);
  assert.equal(info.height, 1920);
  assert.equal(Math.round(info.fps), 24);
  assert.ok(Math.abs(info.seconds - 1.5) < 0.1, `${info.seconds} s`);
  assert.deepEqual(scenes.hyperframesFindings(done.report).fails, [], 'its own check passed with the variables in the page');
});

test('the browser a scene is drawn with reaches the page HyperFrames serves at 127.0.0.1, and nothing outside the machine', { skip: !real.ok ? `HyperFrames is not ready here (${real.problem})` : process.platform === 'win32' ? 'no browser script on Windows' : !outsideAddress() ? 'this machine has no address outside itself' : false }, async () => {
  const { createServer } = await import('node:http');
  const { spawn } = await import('node:child_process');
  // Outside: this machine's own address on its network, which a browser reaches like any other host.
  let reached = 0;
  const outside = createServer((req, res) => {
    reached += 1;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.end('OUTSIDE');
  });
  await new Promise((done) => outside.listen(0, '0.0.0.0', done));
  const away = `http://${outsideAddress()}:${outside.address().port}/`;
  const page = `<!doctype html><html><body><div id="r">waiting</div><script>fetch(${JSON.stringify(away)}).then((r) => r.text()).then((t) => { document.getElementById('r').textContent = 'GOT ' + t; }, () => { document.getElementById('r').textContent = 'BLOCKED'; });</script></body></html>`;
  const local = createServer((req, res) => res.end(page));
  await new Promise((done) => local.listen(0, '127.0.0.1', done));
  const script = scenes.blockedBrowser(real.browser, join(dir, 'lock'));
  // A short folder: the browser keeps a socket in its profile, and a long path is refused on macOS.
  const profile = mkdtempSync(join(tmpdir(), 'oal-'));
  try {
    const dom = await new Promise((done, fail) => {
      const child = spawn('/bin/sh', [script, '--headless', `--user-data-dir=${profile}`, '--no-first-run', '--virtual-time-budget=4000', '--dump-dom', `http://127.0.0.1:${local.address().port}/`], { stdio: ['ignore', 'pipe', 'ignore'] });
      let out = '';
      const timer = setTimeout(() => child.kill('SIGKILL'), 30_000);
      child.stdout.on('data', (chunk) => (out += chunk));
      child.on('error', fail);
      child.on('close', () => {
        clearTimeout(timer);
        done(out);
      });
    });
    assert.match(dom, /id="r"/, 'the page at 127.0.0.1 was loaded');
    assert.match(dom, /BLOCKED/, 'its fetch outside the machine failed');
    assert.equal(reached, 0, 'nothing reached the outside address');
  } finally {
    local.close();
    outside.close();
    rmSync(`${join(dir, 'lock')}.browser.sh`, { force: true });
    rmSync(profile, { recursive: true, force: true });
  }
});

/** An IPv4 address of this machine on a network, not the loopback: the stand-in for the outside world. */
function outsideAddress() {
  return Object.values(networkInterfaces()).flat().find((item) => item && !item.internal && item.family === 'IPv4')?.address ?? null;
}

test('a scene\'s own words follow the rules the plan\'s lines follow, and words written by code need a reading', () => {
  const variables = { say: 'Your best post, found in one question.', figure: '1,922', unit: 'views', words: [] };
  assert.deepEqual(scenes.sceneWording(['Your best post, found in one question.', '1,922 views'], variables), [], 'what it was given is the plan\'s, checked there');
  const found = scenes.sceneWording(['The #1 tool. Guaranteed followers.', 'La mejor herramienta', 'Swipe up'], variables).join(' | ');
  assert.match(found, /“#1”/);
  assert.match(found, /promises the viewer a result/);
  assert.match(found, /“La mejor”/);
  assert.match(found, /a call TikTok rejects/);
  const ads = [{ id: 'zenpost-01', hook: { text: 'Stop posting manually to every single platform today' } }];
  assert.match(scenes.sceneWording(['stop posting manually to every single platform'], variables, { ads }).join(' '), /six words in a row from their ad zenpost-01/);
  // What code writes cannot be read back without ffmpeg's ocr.
  for (const code of ['el.textContent = v.figure', "el['inner' + 'HTML'] = x", 'ctx.fillText(a, 0, 0)', '.n::after { content: "50,000" }', 'String.fromCharCode(53)']) assert.equal(scenes.scriptWrites(code), true, code);
  for (const code of ['const tl = gsap.timeline({ paused: true }); tl.fromTo("#t", { y: 40 }, { y: 0 });', 'v.words.forEach((word) => tl.to(`#w${0}`, {}))']) assert.equal(scenes.scriptWrites(code), false, code);
});
