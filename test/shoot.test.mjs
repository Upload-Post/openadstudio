import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'openads-shoot-test-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
delete process.env.OPENADSTUDIO_WHISPER_MODEL;
// What each address of fal's storage answers in the test at hand; any other address is the network, and refused.
const stored = new Map();
const fetched = [];
globalThis.fetch = async (url) => {
  const answer = stored.get(String(url));
  if (!answer) throw new Error(`No test may reach the network (${url}).`);
  fetched.push(String(url));
  return typeof answer === 'function' ? answer() : new Response(answer, { status: 200 });
};
after(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => {
  stored.clear();
  fetched.length = 0;
});

const { LISTENER, cutFilm, drawSketch, filmTakes, getListener, guideSound, guideVoicesOf, hearWords, listenerState, logoSize, parseVoices, parseWords, readHeld, sexOf, soundOf, stageSheet, takeKept, takeRecord, takesDue, wordsOfTake, turnsOf } = await import('../server/shoot.mjs');
const { FILMING, filmingInput, normalizeActed, takeKey } = await import('../server/script.mjs');
const { drawStage } = await import('../server/stage.mjs');
const { probe, videoTools } = await import('../server/media.mjs');
const { keepAll } = await import('../server/studio.mjs');
const { writeJson } = await import('../server/config.mjs');

const tools = await videoTools({ refresh: true });
const needsFfmpeg = { skip: tools.ok ? false : 'ffmpeg is not installed' };
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);

let folders = 0;
const folder = (name) => {
  const path = join(dir, `${name}-${(folders += 1)}`);
  mkdirSync(path, { recursive: true });
  return path;
};
const example = () => JSON.parse(/```json\n([\s\S]*?)\n```/.exec(readFileSync(fileURLToPath(new URL('../agent/guides/films.md', import.meta.url)), 'utf8'))[1]);
/** A plan of these films, each `{ id, ...what changes }`, all like the guide's example. */
const planOf = (...films) => {
  const raw = example();
  raw.hooks = films.map((film) => ({ ...structuredClone(raw.hooks[0]), ...film }));
  return normalizeActed(raw).plan;
};
/** Two seconds of picture and sound: what fal's storage gives when a film is fetched. */
let clip = null;
const video = () => {
  if (!clip) {
    const file = join(dir, 'clip.mp4');
    ffmpeg('-f', 'lavfi', '-i', 'color=c=teal:s=72x128:r=24:d=2', '-f', 'lavfi', '-i', 'sine=frequency=300:d=2', '-pix_fmt', 'yuv420p', '-shortest', file);
    clip = readFileSync(file);
  }
  return clip;
};

/**
 * A filming with a stand-in for fal: `answer(request)` is what it gives for each film, `price` what it says one costs.
 * Everything asked, paid and said is written down.
 */
function filming(plan, { answer = null, price = () => 1.2, left = () => 100, signal = null } = {}) {
  const at = folder('assets');
  const log = { asked: [], runs: 0, spent: [], said: [], uploads: 0 };
  const takeFile = (key) => join(at, `take-${key}.mp4`);
  const fal = {
    upload: async (file, type) => {
      assert.equal(type, 'video/mp4');
      log.uploads += 1;
      return `https://files.test/sketch-${file}.mp4`;
    },
    estimate: async (endpoint, input) => price(endpoint, input),
  };
  const run = async (requests) => {
    log.runs += 1;
    log.asked.push(...requests);
    return requests.map((request) => (answer ? answer(request) : { ok: true, result: { video: { url: `https://files.test/${request.store}.mp4` } } }));
  };
  const due = (hooks = plan.hooks) => takesDue(plan, hooks, { takeFile, emit: (text) => log.said.push(text), signal });
  const film = async (hooks) => filmTakes(plan, await due(hooks), { fal, sketchFile: async (hook) => hook.id, run, keepAll: (items, each) => keepAll(items, each, signal), spend: (...paid) => log.spent.push(paid), left, emit: (text) => log.said.push(text), signal });
  return { at, log, takeFile, due, film, file: (hook) => takeFile(takeKey(plan, hook)), halves: () => readdirSync(at).filter((name) => name.endsWith('.part')) };
}
const storeAll = (plan, body = video()) => plan.hooks.forEach((hook) => stored.set(`https://files.test/${takeKey(plan, hook)}.mp4`, body));

// ---------------------------------------------------------------- the filming, the one thing paid

test('a film is asked of fal once, written down with what it cost, and never asked again', needsFfmpeg, async () => {
  const plan = planOf({ id: 'one' });
  const [hook] = plan.hooks;
  storeAll(plan);
  const set = filming(plan);
  await set.film();
  const input = filmingInput(plan, hook, 'https://files.test/sketch-one.mp4');
  assert.deepEqual(set.log.asked, [{ endpoint: FILMING.endpoint, input, store: takeKey(plan, hook), about: { hook: 'one', seconds: 15, usd: 1.2, make: null, prompt: input.prompt } }]);
  assert.deepEqual(set.log.spent, [[1.2, 'take', 'one']]);
  assert.deepEqual(readFileSync(set.file(hook)), video());
  const { usd, url, seconds, prompt } = takeRecord(set.file(hook));
  assert.deepEqual([usd, url, seconds, prompt], [1.2, `https://files.test/${takeKey(plan, hook)}.mp4`, 15, set.log.asked[0].input.prompt]);
  await set.film();
  assert.deepEqual([set.log.runs, set.log.uploads, fetched.length], [1, 1, 1], 'the second make finds it on disk');
});

test('two versions of the same scene are one film, asked and paid once', needsFfmpeg, async () => {
  // The same people, words and sketch: only the finish is another.
  const plan = planOf({ id: 'one' }, { id: 'two', end: { title: 'Another end.' } }, { id: 'three', place: 'A garage.' });
  storeAll(plan);
  const set = filming(plan);
  await set.film();
  assert.deepEqual(set.log.asked.map((request) => request.store), [takeKey(plan, plan.hooks[0]), takeKey(plan, plan.hooks[2])]);
  assert.equal(set.log.runs, 1, 'both at the same time');
  assert.deepEqual(set.log.spent.map(([, , id]) => id), ['one', 'three']);
  assert.deepEqual(await set.due(), []);
});

test('a film whose file did not arrive is fetched the next time, not paid again', needsFfmpeg, async () => {
  const plan = planOf({ id: 'one' });
  const [hook] = plan.hooks;
  const set = filming(plan);
  storeAll(plan, () => new Response('busy', { status: 503 }));
  await assert.rejects(set.film(), /made and paid for, and could not be downloaded yet.*not paid again/s);
  assert.equal(set.log.spent.length, 1, 'it is on the ledger all the same');
  assert.equal(existsSync(set.file(hook)), false);
  assert.equal(takeKept(set.file(hook)), true, 'so the page does not ask to pay for it');
  await assert.rejects(set.due(), /is paid for and could not be downloaded yet/);
  // What arrives is not a video: a page of fal's storage, half a file.
  storeAll(plan, () => new Response('<html>'));
  await assert.rejects(set.due(), /could not be read/);
  assert.deepEqual(set.halves(), []);
  storeAll(plan);
  assert.deepEqual(await set.due(), []);
  assert.deepEqual(readFileSync(set.file(hook)), video());
  assert.deepEqual([set.log.runs, set.log.spent.length], [1, 1]);
});

test('a film fal does not have any more is forgotten, so its price is shown again before anything is asked', needsFfmpeg, async () => {
  const plan = planOf({ id: 'one' });
  const [hook] = plan.hooks;
  const set = filming(plan);
  storeAll(plan, () => new Response('gone', { status: 404 }));
  await assert.rejects(set.film());
  await assert.rejects(set.due(), /no longer has the film.*look at its price and approve it/s);
  assert.equal(takeKept(set.file(hook)), false);
  assert.ok(takeRecord(set.file(hook)).lost, 'where it was is still written down');
  assert.deepEqual((await set.due()).map((one) => one.hook.id), ['one']);
  assert.equal(set.log.runs, 1);
});

test('one film that fails is named, and the ones fal finished are kept and counted', needsFfmpeg, async () => {
  const plan = planOf({ id: 'one' }, { id: 'two', name: 'The garage', place: 'A garage.' }, { id: 'three', place: 'A boat.' });
  storeAll(plan);
  const bad = takeKey(plan, plan.hooks[1]);
  const set = filming(plan, { answer: ({ store }) => (store === bad ? { ok: false, error: 'the scene was refused' } : { ok: true, result: { video: { url: `https://files.test/${store}.mp4` } } }) });
  await assert.rejects(set.film(), /could not film “The garage”: the scene was refused/);
  assert.deepEqual(plan.hooks.map((hook) => existsSync(set.file(hook))), [true, false, true]);
  assert.deepEqual(set.log.spent.map(([, , id]) => id), ['one', 'three']);
  assert.equal(takeRecord(set.file(plan.hooks[1])), null);
  assert.deepEqual((await set.due()).map((one) => one.hook.id), ['two'], 'only that one is asked the next time');
  const empty = filming(plan, { answer: () => ({ ok: true, result: {} }) });
  await assert.rejects(empty.film(), /it gave no video/);
  assert.deepEqual(empty.log.spent, []);
});

test('nothing is sent when it costs more than was approved', async () => {
  const plan = planOf({ id: 'one' }, { id: 'two', place: 'A garage.' });
  const dear = filming(plan, { left: () => 2 });
  await assert.rejects(dear.film(), /Filming now costs \$2\.40, more than what you approved\. Nothing was sent to fal/);
  assert.deepEqual([dear.log.runs, dear.log.spent, readdirSync(dear.at)], [0, [], []]);
  // fal does not say what it costs: the list price stands, never nothing.
  const unknown = filming(plan, { price: () => null, left: () => 4.7 });
  await assert.rejects(unknown.film(), /costs \$4\.80/);
  assert.equal(unknown.log.runs, 0);
});

test('a make stopped while the first film arrives leaves nothing half written and every paid film written down', needsFfmpeg, async () => {
  const plan = planOf({ id: 'one' }, { id: 'two', place: 'A garage.' });
  const stop = new AbortController();
  const set = filming(plan, { signal: stop.signal });
  storeAll(plan, () => {
    stop.abort(new Error('Stopped.'));
    return new Response(video());
  });
  await assert.rejects(set.film(), /Stopped/);
  assert.deepEqual(set.halves(), []);
  assert.deepEqual(set.log.spent.map(([, , id]) => id), ['one', 'two'], 'fal finished both');
  assert.deepEqual(plan.hooks.map((hook) => [existsSync(set.file(hook)), takeKept(set.file(hook))]), [[false, true], [false, true]]);
  storeAll(plan);
  const later = await takesDue(plan, plan.hooks, { takeFile: set.takeFile });
  assert.deepEqual([later, set.log.runs], [[], 1], 'the next make fetches them');
});

test('the films fal had from before are read first: made, still going, unread or lost', async () => {
  const at = folder('held');
  const takeFile = (key) => join(at, `take-${key}.mp4`);
  const about = (hook, more = {}) => ({ hook, seconds: 6, usd: 0.96, make: '2026-12-22T10:00:00.000Z', prompt: 'A scene.', ...more });
  const held = Object.fromEntries(['made', 'going', 'unread', 'lost', 'needed', 'odd', 'known'].map((name) => [name, { request_id: `r-${name}`, endpoint_id: FILMING.endpoint, attempt: 0, about: about(name) }]));
  held.odd.about = { hook: '../../x', usd: 'free', seconds: null, prompt: { a: 1 } };
  writeJson(takeFile('known').replace('.mp4', '.json'), { hook: 'known', url: 'https://files.test/known.mp4' });
  const answers = { 'r-going': { ok: false, running: true }, 'r-unread': { ok: false, unread: true, error: 'later' }, 'r-lost': { ok: false, gone: true, error: 'gone' } };
  const [asked, paid, dropped] = [[], [], []];
  const fal = {
    resume: async (jobs, { wait }) => {
      asked.push([jobs.map((job) => job.request_id), wait]);
      return jobs.map((job) => answers[job.request_id] ?? { ok: true, result: { video: { url: `https://files.test/${job.request_id}.mp4` } } });
    },
  };
  await readHeld(held, { fal, needed: new Set(['needed']), takeFile, paid: (one) => paid.push([one.hook, one.usd, one.make]), drop: (name) => dropped.push(name) });
  assert.deepEqual(asked, [[['r-made', 'r-going', 'r-unread', 'r-lost', 'r-odd', 'r-known'], false], [['r-needed'], true]], 'only the ones a make needs are waited for');
  assert.deepEqual(paid, [['made', 0.96, '2026-12-22T10:00:00.000Z'], [null, 0, null], ['needed', 0.96, '2026-12-22T10:00:00.000Z']], 'one written down before is not paid for again');
  assert.deepEqual(dropped, ['made', 'lost', 'odd', 'known', 'needed'], 'the one still going and the one that could not be read stay');
  assert.deepEqual(['made', 'going', 'unread', 'lost', 'needed'].map((name) => takeKept(takeFile(name))), [true, false, false, false, true]);
  assert.deepEqual([takeRecord(takeFile('made')).usd, takeRecord(takeFile('made')).url], [0.96, 'https://files.test/r-made.mp4']);
});

test('a make stopped before fal is asked asks for nothing', async () => {
  const plan = planOf({ id: 'one' });
  const stop = new AbortController();
  stop.abort(new Error('Stopped.'));
  const set = filming(plan, { signal: stop.signal });
  await assert.rejects(set.film(), /Stopped/);
  assert.deepEqual([set.log.runs, set.log.spent], [0, []]);
});

// ---------------------------------------------------------------- the listener

/** A stand-in for ffmpeg with or without its `whisper` filter; asked to listen, it writes `words` beside it. */
async function withListening(whisper, body, words = '') {
  const tool = join(folder('tool'), 'ffmpeg');
  const [log, heard] = [`${tool}.log`, `${tool}.json`];
  writeFileSync(heard, words);
  writeFileSync(tool, ['#!/bin/sh', 'case " $* " in', '  *" -version "*) echo "ffmpeg version 8-test"; exit 0 ;;', `  *" -filters "*) echo " .. ass  V->V  text"; ${whisper ? 'echo " .. whisper  A->A  words";' : ''} exit 0 ;;`, 'esac', `printf '%s\\n' "$*" >> "${log}"`, `cp "${heard}" words.json`, ''].join('\n'), { mode: 0o755 });
  const before = [process.env.OPENADSTUDIO_FFMPEG, process.env.OPENADSTUDIO_FFPROBE];
  process.env.OPENADSTUDIO_FFMPEG = tool;
  process.env.OPENADSTUDIO_FFPROBE = tool;
  try {
    await videoTools({ refresh: true });
    return await body({ calls: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []) });
  } finally {
    for (const [index, name] of ['OPENADSTUDIO_FFMPEG', 'OPENADSTUDIO_FFPROBE'].entries()) {
      if (before[index] === undefined) delete process.env[name];
      else process.env[name] = before[index];
    }
    await videoTools({ refresh: true });
  }
}
const listenerDir = join(process.env.OPENADSTUDIO_HOME, 'whisper');
const listenerFiles = () => (existsSync(listenerDir) ? readdirSync(listenerDir) : []);

test('a listener that is not byte for byte the one expected is thrown away, and the make goes on without it', async () => {
  await withListening(true, async () => {
    assert.equal(await listenerState(), 'missing');
    const answers = [
      ['not the file', async () => new Response('x'.repeat(5000)), /not the file it should be/],
      ['endless', async () => ({ ok: true, body: (function* () { for (;;) yield { length: LISTENER.bytes }; })() }), /larger than it should be|argument/],
      ['refused', async () => new Response('no', { status: 403 }), /HTTP 403/],
      ['no network', async () => { throw new Error('getaddrinfo ENOTFOUND'); }, /ENOTFOUND/],
    ];
    for (const [name, fetchImpl, why] of answers) {
      const said = [];
      let asked = null;
      assert.equal(await getListener({ allowed: true, emit: (text) => said.push(text), fetchImpl: (url) => ((asked = url), fetchImpl()) }), false, name);
      assert.equal(asked, LISTENER.url);
      assert.match(said[0], /148 MB/);
      assert.match(said[1], why, name);
      assert.match(said[1], /timed by the script instead/);
      assert.deepEqual(listenerFiles(), [], name);
    }
  });
});

test('a folder that cannot be written to does not bring the panel down', { skip: process.getuid?.() === 0 ? 'root writes anywhere' : false }, async () => {
  await withListening(true, async () => {
    mkdirSync(listenerDir, { recursive: true });
    chmodSync(listenerDir, 0o500);
    try {
      const said = [];
      assert.equal(await getListener({ allowed: true, emit: (text) => said.push(text), fetchImpl: async () => new Response('x') }), false);
      assert.match(said[1], /could not be downloaded/);
    } finally {
      chmodSync(listenerDir, 0o700);
    }
  });
});

test('the listener is only fetched when it is of use, and stopping the make stops it', async () => {
  const never = () => assert.fail('nothing to download');
  await withListening(false, async () => {
    assert.equal(await listenerState(), 'none');
    assert.equal(await getListener({ allowed: true, fetchImpl: never }), false);
  });
  await withListening(true, async () => {
    assert.equal(await getListener({ fetchImpl: never }), false, 'never under the test runner');
    const stop = new AbortController();
    const body = async function* () {
      yield Buffer.from('half');
      stop.abort(new Error('Stopped.'));
      throw stop.signal.reason;
    };
    await assert.rejects(getListener({ allowed: true, signal: stop.signal, fetchImpl: async () => ({ ok: true, body: body() }) }), /Stopped/);
    assert.deepEqual(listenerFiles(), []);
    process.env.OPENADSTUDIO_WHISPER_MODEL = join(folder('model'), 'ggml-mine.bin');
    writeFileSync(process.env.OPENADSTUDIO_WHISPER_MODEL, 'a model of the owner’s');
    try {
      assert.equal(await listenerState(), 'ready');
      assert.equal(await getListener({ allowed: true, fetchImpl: never }), true);
    } finally {
      delete process.env.OPENADSTUDIO_WHISPER_MODEL;
    }
  });
});

test('what the listener writes is read word by word, its noises and its broken lines left out', () => {
  const text = ['{"start":20,"end":200,"text":" I"}', '{"start":200,"end":620,"text":"deleted "}', '{"start":700,"end":900,"text":"[MUSIC]"}', '{"start":700,"end":900,"text":"(laughs)"}', '{"start":900,"end":800,"text":"backwards"}', '{"start":"x","end":2,"text":"no"}', '{half a line', 'null', '', '{"start":1000,"end":1000,"text":"now"}'].join('\n');
  assert.deepEqual(parseWords(text), [{ text: 'I', from: 0.02, to: 0.2 }, { text: 'deleted', from: 0.2, to: 0.62 }, { text: 'now', from: 1, to: 1 }]);
  assert.deepEqual(parseWords(null), []);
});

test('a take is listened to once, in the language of the ad, and its words are kept beside it', async () => {
  const work = folder('work');
  const file = join(work, 'take-abc.mp4');
  writeFileSync(file.replace('.mp4', '.json'), JSON.stringify({ usd: 1.2, url: 'https://files.test/x.mp4' }));
  process.env.OPENADSTUDIO_WHISPER_MODEL = join(work, 'ggml-mine.bin');
  writeFileSync(process.env.OPENADSTUDIO_WHISPER_MODEL, 'a model');
  try {
    await withListening(true, async ({ calls }) => {
      const heard = [{ text: 'Hola', from: 0, to: 0.4 }];
      assert.deepEqual(await wordsOfTake(file, { language: 'es', work }), heard);
      // With a voice from its first instant, the first line of a film would be lost: it is given a little silence, which is then taken off.
      assert.match(calls()[0], /adelay=200:all=1,whisper=model=listener\.bin:language=es:/);
      assert.deepEqual(await wordsOfTake(file, { language: 'es', work }), heard);
      assert.equal(calls().length, 1);
      assert.deepEqual(takeRecord(file), { usd: 1.2, url: 'https://files.test/x.mp4', heard, ear: 2 }, 'what was paid is still written there');
      assert.deepEqual(readdirSync(work).filter((name) => /listener|words/.test(name)), []);
      await hearWords(file, { language: 'es:destination=/etc/x', work });
      assert.match(calls()[1], /language=auto:/, 'only a language is ever written in the filter');
      // One that was listened to without that silence is listened to once more.
      const { ear: _, ...older } = takeRecord(file);
      writeFileSync(file.replace('.mp4', '.json'), JSON.stringify({ ...older, heard: [{ text: 'Adiós', from: 1, to: 2 }] }));
      assert.deepEqual(await wordsOfTake(file, { language: 'es', work, hear: async () => null }), [{ text: 'Adiós', from: 1, to: 2 }], 'with nothing to hear it with, those words are better than none');
      assert.deepEqual(await wordsOfTake(file, { language: 'es', work }), heard);
      assert.deepEqual([takeRecord(file).ear, calls().length], [2, 3]);
    }, '{"start":200,"end":600,"text":"Hola"}\n');
  } finally {
    delete process.env.OPENADSTUDIO_WHISPER_MODEL;
  }
  assert.equal(await wordsOfTake(join(work, 'take-other.mp4'), { language: 'en', work, hear: async () => null }), null);
  assert.equal(existsSync(join(work, 'take-other.json')), false, 'nothing to hear with today is not “nobody talks” for ever');
});

// ---------------------------------------------------------------- the voices of a draft

test('each person of a draft has a voice of their own, of their sex and of the language of the ad', () => {
  const voices = parseVoices(['Samantha            en_US    # Hello!', 'Reed (English (US)) en_US    # Hello!', 'Eddy (English (US)) en_US    # Hello!', 'Daniel              en_GB    # Hello!', 'Mónica              es_ES    # ¡Hola!', 'Jorge               es_ES    # ¡Hola!', 'not a voice', ''].join('\n'));
  assert.equal(voices.length, 6);
  assert.deepEqual(voices[1], { name: 'Reed (English (US))', locale: 'en_US' });
  const people = [{ id: 'a', who: 'American man aged 33, with his sister beside him.' }, { id: 'b', who: 'Woman aged 32, a short beard drawn on by her son.' }, { id: 'c', who: 'Somebody.', voice: 'a low baritone' }];
  assert.deepEqual(people.map(sexOf), ['male', 'female', 'male']);
  assert.equal(sexOf({ who: 'Somebody aged 30.' }), null);
  const hook = { people, lines: ['a', 'b', 'c', 'a'].map((who) => ({ who })) };
  assert.deepEqual(guideVoicesOf(hook, 'en', voices), { a: 'Reed (English (US))', b: 'Samantha', c: 'Eddy (English (US))' });
  assert.deepEqual(guideVoicesOf(hook, 'es', voices), { a: 'Jorge', b: 'Mónica' }, 'with no third voice the third is silent, not another language');
  assert.deepEqual(guideVoicesOf(hook, 'ko', voices), {});
});

test('no test makes the computer talk', async () => {
  const plan = planOf({ id: 'one' });
  assert.equal(await guideSound(plan, plan.hooks[0], { work: folder('voices') }), null);
});

// ---------------------------------------------------------------- the pictures

/** Six seconds, two lines, a cut in the middle: as short as a film gets. */
const short = () => {
  const [{ stage, lines }] = example().hooks;
  return planOf({
    id: 'short', seconds: 6, lines: [{ ...lines[0], from: 0, to: 1.6 }, { ...lines[1], from: 3.4, to: 4.6 }], action: [], cards: { title: 'Slotly', items: [{ on: 'anymore', title: 'It is quiet' }] },
    stage: { ...stage, camera: [stage.camera[0], { ...stage.camera[1], at: 3 }] },
  });
};

test('a sketch is drawn whole, its frames in their order, at the size and pace the film model is sent', needsFfmpeg, async () => {
  const [hook] = short().hooks;
  const file = join(folder('sketch'), 'sketch.mp4');
  await drawSketch(hook, file, { workers: 3 });
  const info = await probe(file);
  assert.deepEqual([info.width, info.height, info.fps, info.sound, Math.round(info.seconds * 24)], [720, 1280, 24, false, 144]);
  // Three moments of the file against the drawing of the same moments: each is nearest to its own.
  const at = [10, 71, 130];
  const drawn = at.map((frame) => Buffer.from(drawStage(hook.stage, frame / 24, { lines: hook.lines }).rgb));
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `select='${at.map((frame) => `eq(n,${frame})`).join('+')}'`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 64e6 });
  const off = (one, other) => {
    let sum = 0;
    for (let i = 0; i < one.length; i += 97) sum += Math.abs(one[i] - other[i]);
    return sum / (one.length / 97);
  };
  at.forEach((_, index) => {
    const frame = raw.subarray(index * 720 * 1280 * 3, (index + 1) * 720 * 1280 * 3);
    const distances = drawn.map((picture) => off(frame, picture));
    assert.equal(distances.indexOf(Math.min(...distances)), index);
    assert.ok(distances[index] < 4, `the colours are the drawing’s (${distances[index].toFixed(1)})`);
  });
});

test('a sketch stopped or impossible to draw ends at once and leaves no file', needsFfmpeg, async () => {
  const [hook] = short().hooks;
  const at = folder('sketch');
  const stop = new AbortController();
  setTimeout(() => stop.abort(new Error('Stopped.')), 60);
  await assert.rejects(drawSketch({ ...hook, seconds: 28 }, join(at, 'sketch.mp4'), { signal: stop.signal, workers: 1 }), /Stopped/);
  await assert.rejects(drawSketch({ ...hook, stage: { ...hook.stage, camera: [] } }, join(at, 'sketch.mp4'), { workers: 1 }));
  assert.deepEqual(readdirSync(at), []);
});

const fontsIn = (work) => {
  mkdirSync(join(work, 'fonts'));
  const from = fileURLToPath(new URL('../assets/fonts/', import.meta.url));
  for (const name of readdirSync(from).filter((one) => one.endsWith('.ttf'))) copyFileSync(join(from, name), join(work, 'fonts', name));
  return work;
};

test('the brain is given one sheet of the moments that matter', needsFfmpeg, async () => {
  const [hook] = short().hooks;
  const work = fontsIn(folder('sheet'));
  const { at } = await stageSheet(hook, join(work, 'short.png'), { work });
  assert.ok(at.length >= 4);
  const { width, height } = await probe(join(work, 'short.png'));
  assert.deepEqual([width, height], [Math.min(6, at.length) * 324 + (Math.min(6, at.length) - 1) * 4, 576]);
});

test('the seconds a film changes shot are read from its picture; none when it cannot be read', needsFfmpeg, async () => {
  const work = folder('turns');
  const film = join(work, 'turns.mp4');
  ffmpeg('-f', 'lavfi', '-i', 'color=c=0x2F7F86:s=360x640:r=24:d=1.5', '-f', 'lavfi', '-i', 'color=c=0xD9B98C:s=360x640:r=24:d=1', '-filter_complex', 'concat=n=2:v=1:a=0', '-pix_fmt', 'yuv420p', film);
  assert.deepEqual(await turnsOf(film), [1.5]);
  assert.deepEqual(await turnsOf(join(work, 'nothing.mp4')), []);
});

test('a take is finished: its dead air out, words and closing card on, sound and picture as long as each other', needsFfmpeg, async () => {
  const plan = short();
  const [hook] = plan.hooks;
  const work = fontsIn(folder('cut'));
  const [take, logo] = [join(work, 'take.mp4'), join(work, 'logo.png')];
  // The second line starts at 3.4 s as written, after 1.8 s of quiet nobody wrote: the script's gap is over 0.5 s, so it stays; said a second later, that second goes.
  ffmpeg('-f', 'lavfi', '-i', 'color=c=0x2F7F86:s=360x640:r=24:d=7', '-f', 'lavfi', '-i', 'sine=frequency=220:d=7,volume=\'if(between(t,0,1.6)+between(t,4.9,6.1),1,0.002)\':eval=frame', '-pix_fmt', 'yuv420p', '-shortest', take);
  ffmpeg('-f', 'lavfi', '-i', 'color=c=red:s=100x40:d=1', '-frames:v', '1', logo);
  const sound = await soundOf(take);
  assert.equal(sound.silent, false);
  const heard = [['Your', 0, 0.4], ['phone', 0.4, 0.8], ['hasn’t', 0.8, 1.1], ['rung', 1.1, 1.3], ['once', 1.3, 1.6], ['It', 4.9, 5], ['doesn’t', 5, 5.3], ['need', 5.3, 5.5], ['to', 5.5, 5.6], ['anymore', 5.6, 6.1]].map(([text, from, to]) => ({ text, from, to }));
  const { film, ass, bytes } = await cutFilm(plan, hook, { source: take, sound, heard, brand: { name: 'Slotly', color: '#A8492F', logo: { width: 100, height: 40 } }, logo, work, level: async (from, to) => copyFileSync(join(work, from), join(work, to)) });
  const out = join(work, 'short.out.mp4');
  const info = await probe(out);
  assert.deepEqual([info.width, info.height, info.fps, info.sound], [1080, 1920, 24, true]);
  assert.ok(Math.abs(info.seconds - film.seconds) < 0.06, `${info.seconds} against ${film.seconds}`);
  assert.equal(film.pieces.length, 2);
  assert.ok(film.seconds < 7 + 2 - 0.5, 'shorter than the take and its card');
  assert.ok(ass.includes('Slotly') && bytes > 10_000);
  // One dot of each part of the picture: the take, then the dark card with the logo on it.
  const dot = (second, x, y) => [...execFileSync('ffmpeg', ['-v', 'error', '-ss', String(second), '-i', out, '-frames:v', '1', '-vf', `crop=2:2:${x}:${y},scale=1:1`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])];
  const [, green, blue] = dot(0.5, 540, 300);
  assert.ok(Math.abs(green - 0x7f) < 8 && Math.abs(blue - 0x86) < 8, 'the take, in its colours');
  const card = film.filmed / 24 + 1;
  assert.ok(Math.max(...dot(card, 540, 1450)) < 140, 'the ground of the card');
  const { x, y, w, h } = (await import('../server/finish.mjs')).filmAss(film).logos.at(-1);
  const mark = dot(card, Math.round(x + w / 2), Math.round(y + h / 2));
  assert.ok(mark[0] > 200 && mark[1] < 60, `the logo (${mark})`);
  assert.deepEqual(readdirSync(work).filter((name) => /\.(wav|rgb)$/.test(name)), [], 'what it worked with is gone');
  // The logo is there to the last frame, also when the film's length has no more than three decimals (every third frame does).
  const even = { ...hook, edit: { ...hook.edit, end: (film.closing + ((3 - (film.frames % 3)) % 3)) / 24 } };
  const { film: exact } = await cutFilm({ ...plan, hooks: [even] }, even, { source: take, sound, heard, brand: { name: 'Slotly', color: '#A8492F', logo: { width: 100, height: 40 } }, logo, work, level: async (from, to) => copyFileSync(join(work, from), join(work, to)) });
  assert.equal(exact.frames % 3, 0);
  const last = [...execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', `select=eq(n\\,${exact.frames - 1}),crop=2:2:${Math.round(x + w / 2)}:${Math.round(y + h / 2)},scale=1:1`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])];
  assert.ok(last[0] > 200 && last[1] < 60, `the logo on the last frame (${last})`);
});

test('a logo is measured, and what cannot be drawn as one is left out', needsFfmpeg, async () => {
  const work = folder('logo');
  const png = (size) => (ffmpeg('-f', 'lavfi', '-i', `color=c=red:s=${size}:d=1`, '-frames:v', '1', join(work, `${size}.png`)), join(work, `${size}.png`));
  assert.deepEqual(await logoSize(png('300x80')), { width: 300, height: 80 });
  assert.equal(await logoSize(png('900x9')), null);
  writeFileSync(join(work, 'not.png'), 'not a picture');
  for (const file of [join(work, 'not.png'), join(work, 'gone.png'), null]) assert.equal(await logoSize(file), null);
});

test('a file with no sound is as long as its picture and silent', needsFfmpeg, async () => {
  const file = join(folder('mute'), 'mute.mp4');
  ffmpeg('-f', 'lavfi', '-i', 'color=s=72x128:r=24:d=1', '-pix_fmt', 'yuv420p', file);
  const sound = await soundOf(file);
  assert.deepEqual([sound.silent, sound.levels, sound.samples.length], [true, null, 96_000]);
});
