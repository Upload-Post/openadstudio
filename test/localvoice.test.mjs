// The owner's voice made on their Mac (server/localvoice.mjs): the plan field, its keys and fingerprints, its $0 lines,
// the sample cut at a pause, the words timed by the aligner or spread evenly, and a make that pays nothing. The engine
// is a stand-in (scripts/voice/stand-in.mjs, run by this Node): no model, no network, no fal.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'openads-localvoice-test-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
mkdirSync(process.env.OPENADSTUDIO_HOME, { recursive: true });
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
delete process.env.OPENADSTUDIO_FFMPEG;
delete process.env.OPENADSTUDIO_FFPROBE;
process.env.HF_HOME = join(dir, 'hf');
const STAND_IN = fileURLToPath(new URL('../scripts/voice/stand-in.mjs', import.meta.url));
const engineByHand = () => {
  process.env.OPENADSTUDIO_VOICE_PYTHON = process.execPath;
  process.env.OPENADSTUDIO_VOICE_HELPER = STAND_IN;
};
engineByHand();

let fetches = 0;
globalThis.fetch = async () => {
  fetches += 1;
  throw new Error('No network in these tests.');
};

const creative = await import('../server/creative.mjs');
const studio = await import('../server/studio.mjs');
const voice = await import('../server/localvoice.mjs');
const { videoTools } = await import('../server/media.mjs');
const { readJson, writeJson } = await import('../server/config.mjs');

after(() => rmSync(dir, { recursive: true, force: true }));

const tools = await videoTools({ refresh: true });
const REF = 'ref0123456789abcdef';
const base = {
  version: 2,
  language: 'en',
  voice: { name: 'Liam' },
  music: null,
  hook_visual: { kind: 'card', title: 'Acme', line: 'Post everywhere' },
  hooks: [{ id: 'h1', say: 'One prompt, every network, in one go.', show: 'One prompt', style: 'card', kicker: 'New' }],
  beats: [{ say: 'Start free at acme.com today.', show: 'Start free', visual: { kind: 'card', title: 'Acme', line: 'Free plan', url: 'acme.com' } }],
};
const withLocal = (raw, ref = REF) => ({ ...structuredClone(raw), voice: { ...raw.voice, engine: 'local', ref } });
const read = (raw) => creative.normalizePlan(raw, []);
const calls = () => (existsSync(join(process.env.OPENADSTUDIO_HOME, 'voice-calls.jsonl')) ? readFileSync(join(process.env.OPENADSTUDIO_HOME, 'voice-calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);

// ------------------------------------------------------------------ the plan, its keys and its bill

test('a plan without the local voice keeps its keys and its fingerprint; with it, the takes are named by their own input', () => {
  const before = read(base).plan;
  assert.equal(before.voice.engine, undefined, 'the field is written only when chosen');
  const now = read(withLocal(base)).plan;
  assert.deepEqual(now.voice, { name: 'Liam', why: null, engine: 'local', ref: REF });
  // Every other version's fingerprint stays; this voice is part of the one that has it.
  const plain = creative.versionKey(before, 'h1');
  assert.equal(creative.versionKey(read(structuredClone(base)).plan, 'h1'), plain);
  assert.notEqual(creative.versionKey(now, 'h1'), plain);
  assert.notEqual(creative.versionKey(read(withLocal(base, 'reffedcba9876543210')).plan, 'h1'), creative.versionKey(now, 'h1'), 'another sample is another voice');

  const has = () => false;
  const old = creative.pieceKeys(before, { has });
  const keys = creative.pieceKeys(now, { has });
  const voices = keys.jobs.filter((job) => job.kind === 'voice');
  assert.equal(voices.length, 2);
  for (const job of voices) {
    assert.equal(job.local, true);
    assert.equal(job.endpoint, creative.LOCAL_VOICE.endpoint);
    assert.deepEqual(job.input, { text: job.id === 'h1' ? base.hooks[0].say : base.beats[0].say, ref: REF, lang: 'en', seed: 42 });
    assert.equal(job.key, creative.jobKey('local/ming-3.0-tts-tiny-8bit', job.input));
    assert.equal(keys.voiceKeys[job.id], job.key, 'the cut and the presenter use the take made on this Mac');
    assert.notEqual(job.key, old.voiceKeys[job.id]);
  }
  assert.deepEqual(keys.ownVoiceKeys, {});
  // A new take of a line is another seed, as on fal.
  const again = creative.pieceKeys(read({ ...withLocal(base), takes: { 'voice:h1': 1 } }).plan, { has });
  assert.equal(again.jobs.find((job) => job.id === 'h1').input.seed, 43);
});

test('the local voice is billed at $0 and with a photo presenter only HeyGen is paid', () => {
  const plan = read(withLocal(base)).plan;
  const estimate = creative.estimateCost(plan, {});
  assert.equal(estimate.usd, 0);
  assert.deepEqual(estimate.lines, [{ label: 'Your voice, on this Mac', usd: 0, count: 2, local: true }]);
  assert.ok(estimate.items.every((item) => item.kind === 'localvoice' && item.usd === 0));

  const photo = read({ ...withLocal(base), presenter: { photo: 'own0123456789abcdef' }, hook_visual: { kind: 'presenter' }, hooks: [{ id: 'h1', say: 'One prompt, every network, in one go.' }] }).plan;
  const keys = creative.pieceKeys(photo, { has: () => false });
  const bill = creative.estimateCost(photo, { lipsyncKeys: keys.lipsyncKeys });
  const kinds = new Set(bill.items.map((item) => item.kind));
  assert.deepEqual([...kinds].sort(), ['localvoice', 'presenter']);
  assert.ok(!kinds.has('voice') && !kinds.has('ownvoice'), 'no ElevenLabs take, no Chatterbox');
  const clips = bill.items.filter((item) => item.kind === 'presenter');
  assert.ok(clips.length >= 1);
  assert.equal(bill.usd, Math.round(clips.reduce((sum, item) => sum + item.usd, 0) * 100) / 100);
  // The presenter is filmed from the take in the owner's voice.
  const said = keys.jobs.find((job) => job.id === 'h1');
  assert.equal(keys.lipsyncKeys.h1, creative.lipKey(creative.presenterModel(photo), 'own0123456789abcdef', said.key));
  // The video says the voice is copied, as for the voice copied on fal.
  assert.equal(creative.aiKind(read(withLocal(base)).plan, 'h1'), 'cloned');
});

test('the plan reads the field strictly and the owner turns it on and off', () => {
  // Not a sample's name: no local voice.
  assert.equal(read({ ...base, voice: { name: 'Liam', engine: 'local', ref: '../x' } }).plan.voice.engine, undefined);
  assert.equal(read({ ...base, voice: { name: 'Liam', engine: 'cloud', ref: REF } }).plan.voice.engine, undefined);
  // It says the lines itself: the copy on fal is left out.
  const clipped = { ...withLocal(base), voice: { name: 'Liam', engine: 'local', ref: REF, own: true }, presenter: { clip: 'clip0123456789abcdef' } };
  assert.equal(read(clipped).plan.voice.own, undefined);
  // A language it does not speak stops the plan, rather than paying for another voice in its place.
  const portuguese = read({ ...withLocal(base), language: 'pt' });
  assert.deepEqual(portuguese.problems, ['Your voice on this Mac speaks English, Spanish, German, French, Korean, Japanese and Chinese; this ad is in Portuguese. Choose another voice, or ask for the ad in one of those.']);
  assert.equal(portuguese.plan.voice.engine, 'local', 'the choice stays');

  const on = creative.editPlan(base, { local_voice: { ref: REF } });
  assert.deepEqual({ engine: on.voice.engine, ref: on.voice.ref }, { engine: 'local', ref: REF });
  const off = creative.editPlan(on, { voice: 'Will', local_voice: false });
  assert.deepEqual(off.voice, { name: 'Will' });
  assert.throws(() => creative.editPlan(base, { local_voice: { ref: 'nope' } }), /sample of your voice/);
  assert.throws(() => creative.editPlan({ ...base, language: 'it' }, { local_voice: { ref: REF } }), /this ad is in Italian/);
  // One copy of the owner's voice at a time.
  const withClip = { ...base, presenter: { clip: 'clip0123456789abcdef' }, hook_visual: { kind: 'presenter' } };
  const own = creative.editPlan(creative.editPlan(withClip, { local_voice: { ref: REF } }), { own_voice: true });
  assert.equal(own.voice.engine, undefined);
  assert.equal(own.voice.own, true);
  assert.equal(creative.editPlan(own, { local_voice: { ref: REF } }).voice.own, undefined);
});

test('the chat never turns the local voice on or off', () => {
  const chosen = withLocal(base);
  const dropped = { ...structuredClone(base), voice: { name: 'Will' } };
  for (const owner of [false, true]) {
    const kept = creative.keepPaid(dropped, chosen, { owner });
    assert.equal(kept.voice.engine, 'local');
    assert.equal(kept.voice.ref, REF);
  }
  const invented = creative.keepPaid(withLocal(base, 'reffedcba9876543210'), base, { owner: true });
  assert.equal(invented.voice.engine, undefined, 'one the brain wrote is taken off');
  assert.equal(invented.voice.ref, undefined);
});

test('a take lasts at least 0.18 s a word, and no run-on', () => {
  const bounds = creative.takeBounds('Your October 8th reel won on saves and shares.');
  // Ten words said ("8th" is two), at 0.18 s each: Ming said this one whole in 2.4 s.
  assert.equal(bounds.min_seconds, 1.8);
  assert.ok(bounds.max_seconds > 6 && bounds.max_seconds < 15, String(bounds.max_seconds));
  assert.equal(creative.takeBounds('Hi.').min_seconds, 0.5);
});

test('the aligner’s words become the line’s own words, or nothing when they do not fit', () => {
  const say = 'Upload-Post sends it — to ten networks, free.';
  const spans = [
    { text: 'UploadPost', start: 0, end: 0.56 },
    { text: 'sends', start: 0.56, end: 0.8 },
    { text: 'it', start: 0.8, end: 0.9 },
    { text: 'to', start: 1.0, end: 1.1 },
    { text: 'ten', start: 1.1, end: 1.3 },
    { text: 'networks', start: 1.3, end: 1.7 },
    { text: 'free', start: 1.8, end: 2.1 },
  ];
  const timed = creative.alignedWords(say, spans, 2.4);
  assert.deepEqual(
    timed.map((word) => word.text),
    ['Upload-Post', 'sends', 'it', '—', 'to', 'ten', 'networks,', 'free.']
  );
  assert.deepEqual(timed[3], { text: '—', start: 0.9, end: 0.9 }, 'a mark said as no word sits where the word before ends');
  assert.deepEqual(timed[7], { text: 'free.', start: 1.8, end: 2.1 });
  // Then the take is timed evenly instead.
  assert.equal(creative.alignedWords(say, spans.slice(1), 2.4), null, 'a word missing');
  assert.equal(creative.alignedWords(say, spans.map((span, index) => (index === 2 ? { ...span, text: 'at' } : span)), 2.4), null, 'another word');
  assert.equal(creative.alignedWords(say, spans.map((span, index) => (index === 4 ? { ...span, start: 0.2, end: 0.3 } : span)), 2.4), null, 'backwards');
  assert.equal(creative.alignedWords(say, spans, 1.2), null, 'past the end of the take');
  assert.equal(creative.alignedWords(say, spans.map((span) => ({ ...span, start: 0.5, end: 0.5 })), 2.4), null, 'all in one moment');
  assert.equal(creative.alignedWords(say, [], 2.4), null);
  assert.equal(creative.alignedWords(say, null, 2.4), null);
});

// ------------------------------------------------------------------ the sample

test('the sample is 5 to 9 seconds of speech ending at a pause', () => {
  // The owner's clip of 10 Dec 2026: speech from 0.53 s, pauses at 7.12 to 7.79 and 11.98 to 12.63 s, 18.3 s long.
  const text = [
    '[silencedetect @ 0x1] silence_start: 0',
    '[silencedetect @ 0x1] silence_end: 0.530667 | silence_duration: 0.530667',
    '[silencedetect @ 0x1] silence_start: 7.117312',
    '[silencedetect @ 0x1] silence_end: 7.790771 | silence_duration: 0.673458',
    '[silencedetect @ 0x1] silence_start: 11.977229',
    '[silencedetect @ 0x1] silence_end: 12.631583 | silence_duration: 0.654354',
    '[silencedetect @ 0x1] silence_start: 17.445167',
  ].join('\n');
  const silences = voice.parseSilences(text, 18.3);
  assert.equal(silences.length, 4);
  assert.deepEqual(silences.at(-1), { start: 17.445167, end: 18.3 }, 'a pause still open at the end lasts to the end');
  assert.deepEqual(voice.refWindow(silences, 18.3), { start: 0.381, end: 7.317 });
  // Speech from the first second, no pause before it: from 0.
  assert.deepEqual(voice.refWindow([{ start: 6.8, end: 7.4 }], 12), { start: 0, end: 7 });
  // Talking for 18 s without a pause, or too little: none.
  assert.equal(voice.refWindow([], 18), null);
  assert.equal(voice.refWindow([{ start: 3, end: 3.5 }], 4), null);
  // The nearest to 7 seconds of the stretches that fit.
  assert.deepEqual(voice.refWindow([{ start: 5.5, end: 6 }, { start: 7.2, end: 7.8 }, { start: 8.8, end: 9.4 }], 15), { start: 0, end: 7.4 });
});

test('only a Python that runs mlx-audio is used', () => {
  assert.equal(voice.pythonFits([3, 12]), true);
  assert.equal(voice.pythonFits([3, 10]), true);
  assert.equal(voice.pythonFits([3, 15]), false);
  assert.equal(voice.pythonFits([3, 9]), false);
  assert.equal(voice.pythonFits(null), false);
});

// ------------------------------------------------------------------ the engine on disk

test('without the engine it says what installing takes; installing runs only on the click, then it is ready', { skip: process.platform === 'darwin' && process.arch === 'arm64' ? false : 'a Mac with Apple silicon only' }, async () => {
  delete process.env.OPENADSTUDIO_VOICE_PYTHON;
  try {
    const missing = voice.localVoiceStatus();
    assert.equal(missing.status, 'missing');
    assert.equal(missing.disk_gb, 27.6);
    assert.throws(() => voice.needLocalVoice(), /not installed/);

    const ran = [];
    const run = async (bin, args) => {
      ran.push([bin.split('/').pop(), ...args]);
      // A new environment: its python is this Node, running the stand-in helper.
      const at = args.indexOf('venv');
      if (at >= 0) {
        const venv = args.at(-1);
        mkdirSync(join(venv, 'bin'), { recursive: true });
        symlinkSync(process.execPath, join(venv, 'bin', 'python'));
      }
      return { code: 0, stdout: args[0] === '-c' ? '3 12\n' : '', stderr: '' };
    };
    const started = voice.installLocalVoice({ run });
    assert.equal(started.status, 'installing');
    await voice.installDone();
    assert.equal(voice.localVoiceStatus().status, 'ready', JSON.stringify(readJson(join(process.env.OPENADSTUDIO_HOME, 'voice', 'failed.json'))));
    const flat = ran.map((item) => item.join(' ')).join('\n');
    assert.match(flat, /venv/);
    assert.match(flat, /install .*mlx-audio==0\.6\.10/);
    if (/^uv /m.test(flat)) assert.match(flat, /^uv venv --python 3\.12 /m);
    const asked = calls();
    assert.deepEqual(asked.filter((call) => call.command === 'download').map((call) => [call.offline, call.request.models.length]), [[false, 3]], 'the one call that goes on the network');
    assert.ok(asked.filter((call) => call.command === 'check').every((call) => call.offline));
    assert.equal(readJson(join(process.env.OPENADSTUDIO_HOME, 'voice', 'ready.json')).package, 'mlx-audio==0.6.10');
  } finally {
    engineByHand();
  }
});

test('the sample is cut at a pause, written down, and the plan says its lines in that voice', { skip: tools.ok ? false : 'ffmpeg is not installed' }, async () => {
  writeJson(join(studio.creativeDir(), 'plan.json'), base);
  // Half a second of quiet, 6.5 s of "speech", a pause, 3 s more, a pause.
  const sample = join(dir, 'sample.m4a');
  const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='if(between(t,0.5,7)+between(t,7.6,10.6),0.3*sin(2*PI*220*t),0)':s=44100:d=11.2", '-c:a', 'aac', sample]);
  assert.equal(made.status, 0, String(made.stderr));
  await studio.saveVoiceSample(Readable.from(readFileSync(sample)));
  const plan = studio.readPlan().plan;
  assert.equal(plan.voice.engine, 'local');
  assert.match(plan.voice.ref, creative.REF_KEY);
  const refDir = join(studio.creativeDir(), 'voice');
  const info = readJson(join(refDir, `ref-${plan.voice.ref}.json`));
  assert.deepEqual([info.start, info.end], [0.35, 7.2]);
  assert.equal(info.source, 'Your recording');
  assert.equal(readFileSync(join(refDir, `ref-${plan.voice.ref}.txt`), 'utf8').trim(), 'This is a sample of the owner talking calmly about their work.');
  assert.ok(!existsSync(join(refDir, '.upload.part')), 'the recording sent is not kept');
  const transcribed = calls().filter((call) => call.command === 'transcribe');
  assert.ok(transcribed.length && transcribed.every((call) => call.offline));
  // The choice goes back on a plan the brain writes again, presenter or not.
  assert.deepEqual(studio.ownerChoices(), [{ local_voice: { ref: plan.voice.ref } }]);
});

test('a make with only the local voice opens no fal job, pays nothing, and times the words', { skip: tools.ok ? false : 'ffmpeg is not installed' }, async () => {
  const plan = studio.readPlan().plan;
  assert.equal(plan.voice.engine, 'local', 'the test before chose the voice');
  const state = await studio.creativeState();
  assert.equal(state.local_voice.status, 'ready');
  assert.deepEqual(state.estimate.lines.map((line) => [line.label, line.usd, line.local]), [['Your voice, on this Mac', 0, true]]);
  assert.equal(state.estimate.one_pieces.h1, 0, 'nothing paid: the page offers it for free');

  // "Hear it": the opening's own take, made once and kept for the make.
  const key = await studio.sampleVoice('local');
  assert.equal(key, creative.pieceKeys(plan, { has: () => false }).voiceKeys.h1);
  const assets = join(studio.creativeDir(), 'assets');
  assert.ok(existsSync(join(assets, `voice-${key}.mp3`)));
  const sayings = () => calls().filter((call) => call.command === 'say');
  assert.equal(sayings().length, 1);
  assert.equal(await studio.sampleVoice('local'), key);
  assert.equal(sayings().length, 1, 'not made twice');

  const used = [];
  const fal = new Proxy({ prices: async () => ({}), estimate: async () => null }, {
    get: (target, name) => {
      if (name === 'then') return undefined;
      if (name in target) return target[name];
      used.push(String(name));
      throw new Error(`fal.${String(name)} must not be used`);
    },
  });
  const done = await studio.produce({ cap: 0, only: ['h1'], connect: async (fn) => fn(fal) });
  assert.equal(done.spent_usd, 0);
  assert.deepEqual(used, []);
  assert.equal(fetches, 0);
  assert.equal(studio.spending().total_usd ?? 0, 0, 'nothing on the ledger');
  assert.equal(sayings().length, 2, 'only the line not said yet');
  const last = sayings().at(-1);
  assert.equal(last.offline, true);
  assert.equal(last.request.lang, 'en');
  assert.equal(last.request.items.length, 1);
  assert.equal(last.request.items[0].text, base.beats[0].say);
  for (const id of ['h1', 'b1']) {
    const take = readJson(join(assets, `voice-${creative.pieceKeys(plan, { has: () => false }).voiceKeys[id]}.json`));
    assert.equal(take.local, true);
    assert.equal(take.aligned, true);
    assert.deepEqual(take.words.map((word) => word.text), creative.words(id === 'h1' ? base.hooks[0].say : base.beats[0].say));
  }
  assert.equal(studio.madeVideos().filter((video) => video.current).length, 1);
});

test('a line the local voice cannot say fails with its words, and the others are kept', { skip: tools.ok ? false : 'ffmpeg is not installed' }, async () => {
  const raw = studio.rawPlan();
  writeJson(join(studio.creativeDir(), 'plan.json'), { ...raw, hooks: [{ ...raw.hooks[0], id: 'h2', say: 'MUMBLE of a line that says too much.' }, { ...raw.hooks[0], id: 'h3', say: 'A brand new line for the third one.' }] });
  await assert.rejects(studio.produce({ cap: 0, only: ['h2', 'h3'], connect: async (fn) => fn({ prices: async () => ({}), estimate: async () => null }) }), /could not say “MUMBLE of a line/);
  const plan = studio.readPlan().plan;
  const keys = creative.pieceKeys(plan, { has: () => false }).voiceKeys;
  const assets = join(studio.creativeDir(), 'assets');
  assert.ok(existsSync(join(assets, `voice-${keys.h3}.mp3`)), 'the line that was said is kept');
  assert.ok(!existsSync(join(assets, `voice-${keys.h2}.mp3`)));
  assert.equal(fetches, 0);
});

test('a plan the brain writes keeps the owner’s local voice and never one of its own', () => {
  const raw = studio.rawPlan();
  const ref = raw.voice.ref;
  const choices = studio.ownerChoices();
  // A new plan with no presenter and no word of the voice: the owner's comes back.
  writeJson(join(studio.creativeDir(), 'plan.json'), { ...base, voice: { name: 'Will' } });
  studio.keepChoices(choices);
  assert.deepEqual(studio.rawPlan().voice, { name: 'Will', engine: 'local', ref });
  // One the brain made up is taken off when the owner chose none.
  writeJson(join(studio.creativeDir(), 'plan.json'), withLocal(base, 'reffedcba9876543210'));
  studio.keepChoices([]);
  assert.deepEqual(studio.rawPlan().voice, { name: 'Liam' });
});

/** The sample of the owner's voice cut by the test above, from its file. */
const sampleRef = () => readdirSync(join(studio.creativeDir(), 'voice')).find((name) => /^ref-ref[a-f0-9]{16}\.json$/.test(name)).slice(4, -5);

test('a plan the brain writes in a language the voice does not speak keeps the choice and is not made', async () => {
  const ref = sampleRef();
  const choices = [{ local_voice: { ref } }];
  writeJson(join(studio.creativeDir(), 'plan.json'), { ...base, language: 'pt', voice: { name: 'Will' } });
  studio.keepChoices(choices);
  assert.deepEqual(studio.rawPlan().voice, { name: 'Will', engine: 'local', ref });
  const state = await studio.creativeState();
  assert.match(state.local_voice.problem, /this ad is in Portuguese/);
  assert.equal(state.problems.length, 1);
  let opened = 0;
  await assert.rejects(studio.produce({ cap: 5, only: ['h1'], connect: () => (opened += 1) }), /this ad is in Portuguese/);
  await assert.rejects(studio.produce({ draft: true, only: ['h1'], connect: () => (opened += 1) }), /this ad is in Portuguese/);
  assert.equal(opened, 0, 'no other voice is paid in its place');
  // Back in a language it speaks, the choice is there.
  writeJson(join(studio.creativeDir(), 'plan.json'), { ...studio.rawPlan(), language: 'en' });
  assert.deepEqual(studio.readPlan().problems, []);
});

test('a draft makes the missing takes in the owner’s voice itself, and never opens fal', { skip: tools.ok ? false : 'ffmpeg is not installed' }, async () => {
  const raw = studio.rawPlan();
  writeJson(join(studio.creativeDir(), 'plan.json'), { ...raw, hooks: [{ ...base.hooks[0], id: 'h4', say: 'A line only the draft has asked for.' }] });
  const plan = studio.readPlan().plan;
  const key = creative.pieceKeys(plan, { has: () => false }).voiceKeys.h4;
  const assets = join(studio.creativeDir(), 'assets');
  assert.ok(!existsSync(join(assets, `voice-${key}.mp3`)));
  const before = calls().filter((call) => call.command === 'say').length;
  const refuse = () => {
    throw new Error('fal must not be opened for a draft.');
  };
  const done = await studio.produce({ draft: true, only: ['h4'], connect: refuse });
  assert.equal(done.spent_usd, 0);
  assert.equal(fetches, 0);
  assert.ok(existsSync(join(assets, `voice-${key}.mp3`)), 'the take is made for the draft and kept for the make');
  assert.equal(calls().filter((call) => call.command === 'say').length, before + 1);
  const record = readJson(join(studio.creativeDir(), 'draft', 'h4.json'));
  assert.deepEqual(record.silent, []);
  assert.equal(record.said, undefined);
  assert.equal(studio.spending().total_usd ?? 0, 0);
});

test('without the voice installed, a draft says why its lines are silent and is cut again once it is', { skip: tools.ok ? false : 'ffmpeg is not installed' }, async () => {
  const raw = studio.rawPlan();
  writeJson(join(studio.creativeDir(), 'plan.json'), { ...raw, hooks: [{ ...base.hooks[0], id: 'h5', say: 'Another line nobody has said yet.' }] });
  delete process.env.OPENADSTUDIO_VOICE_PYTHON;
  delete process.env.OPENADSTUDIO_VOICE_HELPER;
  rmSync(join(process.env.OPENADSTUDIO_HOME, 'voice'), { recursive: true, force: true });
  const before = calls().length;
  try {
    assert.notEqual(voice.localVoiceStatus().status, 'ready');
    await studio.produce({ draft: true, only: ['h5'], connect: () => {
      throw new Error('fal must not be opened for a draft.');
    } });
    assert.equal(calls().length, before, 'the engine was not run');
    const record = readJson(join(studio.creativeDir(), 'draft', 'h5.json'));
    // The closing was said by an earlier test: only the new opening is silent.
    assert.deepEqual(record.silent, ['h5']);
    assert.match(record.said, /Your voice is not installed on this Mac, so its lines are silent in this draft/);
    const draft = studio.draftsOf(studio.readPlan().plan).h5;
    assert.equal(draft.current, true);
    assert.match(draft.said, /not installed/);
    assert.match(studio.draftReport('h5').voice_problem, /not installed/);
  } finally {
    engineByHand();
  }
  assert.equal(studio.draftsOf(studio.readPlan().plan).h5.current, false, 'cut again now the voice is there');
});
