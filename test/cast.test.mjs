// The casting of a generated presenter (creative.mjs castJobs, studio.mjs chooseCast, cast.mjs): several photographs
// are made, the brain keeps the one that looks least generated, and the plan is given that face. fal and the brain
// are stand-ins here; the pictures are drawn with ffmpeg.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-cast-test-'));
process.env.OPENADSTUDIO_HOME = dir;
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
after(() => rmSync(dir, { recursive: true, force: true }));

const creative = await import('../server/creative.mjs');
const cast = await import('../server/cast.mjs');
const media = await import('../server/media.mjs');
const studio = await import('../server/studio.mjs');
const { readJson, writeJson } = await import('../server/config.mjs');

const tools = await media.videoTools();
// The only address a test may fetch: the photographs the stand-in for fal "made". Anything else is refused.
let photo = null;
globalThis.fetch = async (url) => {
  if (new URL(url).host !== 'files.test' || !photo) throw new Error('No test may reach the network.');
  return new Response(photo, { status: 200 });
};

const RAW = {
  voice: { name: 'Sarah' },
  presenter: { look: 'A woman in her thirties at a kitchen table, looking into the camera.' },
  hooks: [{ id: 'h1', say: 'Watch this.', show: 'Watch' }],
  beats: [{ say: 'It works.', visual: { kind: 'card', title: 'It works' } }, { say: 'Start free.', visual: { kind: 'card', title: 'Acme' } }],
};
const planFile = () => join(studio.creativeDir(), 'plan.json');
/** A stand-in for fal that "makes" every photograph asked of it, and remembers what it was asked. */
const falFor = (asked) => ({
  prices: async () => ({}),
  estimate: async () => null,
  run: async (requests) => requests.map((request) => (asked.push(request), { ok: true, result: { images: [{ url: `https://files.test/${request.key}.jpg` }] } })),
});

test('the casting is the plan\'s own photograph and three other people: two with each model, men and women', () => {
  const { plan } = creative.normalizePlan(RAW, []);
  const V = creative.CAST_VARIANTS;
  const look = plan.presenter.look;
  const man = creative.otherSex(look);
  assert.equal(man, 'A man in his thirties at a kitchen table, looking into the camera.');
  const jobs = creative.castJobs(plan);
  assert.equal(jobs.length, creative.CASTING.count);
  const own = creative.firstJobs(plan).find((job) => job.kind === 'still');
  assert.equal(jobs[0].key, own.key, 'the first candidate is the photograph the plan already asks for');
  assert.deepEqual(jobs[0].input, own.input);
  // The same words asked again give the same person: every candidate is asked with a description of its own. The
  // others are a man with the other model, a man with the plan's, and a woman with the other model.
  const [nano, seedream] = creative.STILL_MODELS;
  assert.deepEqual(jobs.map((job) => [job.face.look, job.face.still ?? nano.id, job.endpoint]), [[look, nano.id, nano.endpoint], [`${man}${V[0]}`, seedream.id, seedream.endpoint], [`${man}${V[1]}`, nano.id, nano.endpoint], [`${look}${V[2]}`, seedream.id, seedream.endpoint]]);
  assert.ok(jobs.every((job) => job.input.prompt.startsWith(job.face.look)));
  assert.deepEqual(jobs.map((job) => job.key), jobs.map((job) => creative.faceKey(job.face)), 'a candidate chosen later is the plan\'s own photograph');
  assert.equal(new Set(jobs.map((job) => job.key)).size, 4);
  // The other model is asked in its own words, and the usual one exactly as before.
  assert.deepEqual(Object.keys(jobs[1].input), ['prompt', 'image_size', 'output_format', 'num_images']);
  assert.deepEqual(Object.keys(jobs[2].input), ['prompt', 'aspect_ratio', 'resolution', 'output_format', 'num_images']);
  // The sentences are part of the name of a paid photograph: they never change.
  assert.equal(creative.jobKey('variants', V), '0358892c082b178c6e31');
  // A plan that kept one of the others is cast from the bare description again: the sentence is never added twice.
  const second = `${look}${V[1]}`;
  assert.equal(creative.bareLook(second), look);
  assert.equal(creative.bareLook(look), look);
  assert.deepEqual(creative.castJobs({ ...plan, presenter: { ...plan.presenter, look: second }, takes: { still: 5 } }).map((job) => [job.face.look, job.face.take]), [[second, 5], [`${man}${V[8]}`, 5], [`${man}${V[9]}`, 5], [`${look}${V[10]}`, 5]]);
  // Each asking has four people of its own, so "Other faces" brings people not seen before: twelve over three askings.
  const seen = [0, 1, 2].flatMap((take) => creative.castJobs({ ...plan, presenter: { ...plan.presenter, look: creative.castLook(look, take) }, takes: take ? { still: take } : {} }).map((job) => job.face.look));
  assert.equal(new Set(seen).size, 12);
  assert.equal(creative.castLook(second, 1), `${look}${V[4]}`, 'a new casting starts from another person, never from the one being left');
  // A plan whose photograph was made with the other model: the others are two with the usual one and one with its own.
  const kept = creative.normalizePlan({ ...RAW, presenter: { look, still: seedream.id } }, []).plan;
  assert.equal(kept.presenter.still, seedream.id);
  assert.deepEqual(creative.castJobs(kept).map((job) => job.face.still ?? nano.id), [seedream.id, nano.id, seedream.id, nano.id]);
  assert.equal(creative.normalizePlan({ ...RAW, presenter: { look, still: 'no-such-model' } }, []).plan.presenter.still, undefined);
  assert.equal(creative.normalizePlan(RAW, []).plan.presenter.still, undefined, 'a plan that names no model keeps its fingerprint');

  // Men and women only when the description can be told of the other sex and the voice can follow.
  const sexes = (value) => creative.castJobs(value).map((job) => creative.sexOf(job.face.look));
  assert.deepEqual(sexes(plan), ['woman', 'man', 'man', 'woman']);
  assert.deepEqual(sexes({ ...plan, voice: { ...plan.voice, own: true } }), ['woman', 'woman', 'woman', 'woman'], 'the owner\'s own voice is not changed for anyone');
  assert.deepEqual(sexes({ ...plan, presenter: { ...plan.presenter, look: 'A pregnant woman on a sofa.' } }), ['woman', 'woman', 'woman', 'woman']);
  assert.deepEqual(sexes({ ...plan, presenter: { ...plan.presenter, look: 'A barista in their twenties behind a counter.' } }), [null, null, null, null]);
  // No casting of the owner's own photo, nor when nobody is described.
  assert.deepEqual(creative.castJobs({ ...plan, presenter: { ...plan.presenter, photo: 'a'.repeat(20) } }), []);
  assert.deepEqual(creative.castJobs({ ...plan, presenter: null }), []);
  // A description too long to take the sentence is cast with fewer people, never with a cut one.
  assert.equal(creative.castJobs({ ...plan, presenter: { ...plan.presenter, look: 'Someone tall. '.repeat(125).trim() } }).length, 1);

  // The bill counts the other photographs only while the plan's own is not made, each at its model's price.
  const others = jobs.slice(1).map((job) => ({ key: job.key, endpoint: job.endpoint }));
  const stills = (estimate) => estimate.items.filter((item) => item.kind === 'still');
  assert.deepEqual(stills(creative.estimateCost(plan, { cast: others })).map((item) => item.usd), [0.07, 0.03, 0.07, 0.03]);
  assert.deepEqual(stills(creative.estimateCost(plan, { cast: others, prices: { [seedream.endpoint]: { price: 0.04 } }, imageCost: 0.066 })).map((item) => item.usd), [0.066, 0.04, 0.066, 0.04]);
  assert.equal(stills(creative.estimateCost(plan)).length, 1, 'without a casting the estimate is as before');
  assert.equal(stills(creative.estimateCost(plan, { cast: others, have: new Set([own.key]) })).length, 0, 'a face on disk is not cast again');
  assert.equal(creative.estimateCost(plan, { cast: others }).lines.find((line) => line.count === 4).label, 'Presenter photos, one is kept');
});

test('a description is told of the other sex, and the voice follows the face', () => {
  const man = 'A man in his early thirties with short dark hair and light stubble, wearing a plain sweatshirt. Behind him a shelf, daylight from a window on his left. Nothing in his hands. He looks calm.';
  const woman = 'A woman in her early thirties with short dark hair, wearing a plain sweatshirt. Behind her a shelf, daylight from a window on her left. Nothing in her hands. She looks calm.';
  assert.equal(creative.otherSex(man), woman);
  assert.equal(creative.otherSex(woman), man.replace(' and light stubble', ''));
  assert.equal(creative.otherSex('A woman in her forties with red hair, small earrings and light makeup, at her desk. A plant beside her.'), 'A man in his forties with red hair, at his desk. A plant beside him.');
  assert.equal(creative.otherSex('A guy with a thick beard, in a hoodie.'), 'A woman, in a hoodie.');
  for (const fixed of ['A pregnant woman on a sofa.', 'A bald man in a shirt.', 'A woman in a summer dress.', 'A dad in his kitchen.', 'A barista in their twenties.', 'A man and a woman at a table.', '']) assert.equal(creative.otherSex(fixed), null, fixed);
  assert.deepEqual(['A man.', 'A woman at her desk.', 'A person.', 'A human being.', 'Someone female.'].map(creative.sexOf), ['man', 'woman', null, null, 'woman']);

  assert.equal(creative.voiceFor({ name: 'Will' }, woman), 'Sarah');
  assert.equal(creative.voiceFor({ name: 'Sarah' }, man), 'Will');
  assert.equal(creative.voiceFor({ name: 'Will' }, man), null, 'a voice that fits stays');
  assert.equal(creative.voiceFor({ name: 'River' }, woman), null, 'River suits both');
  assert.equal(creative.voiceFor({ name: 'Will', own: true }, woman), null, 'the owner\'s own voice is never changed');
  assert.equal(creative.voiceFor({ name: 'Will', engine: 'local', ref: 'x' }, woman), null);
  assert.equal(creative.voiceFor({ name: 'Will' }, 'A barista in their twenties.'), null);
  // Every voice of a man or a woman has one of the other sex to change to, and that one is in the list.
  for (const name of creative.VOICES.filter((voice) => voice !== 'River')) {
    const other = creative.voiceFor({ name }, creative.voiceFor({ name }, man) ? man : woman);
    assert.ok(creative.VOICES.includes(other), name);
  }
});

test('what the brain wrote is a choice only among the candidates', () => {
  const file = join(studio.creativeDir(), 'cast', 'pick.json');
  writeJson(file, { pick: ' C ', why: '  Pores and a crease  in the shirt. ', order: ['c', 'a', 'z', 'a', 'b'] });
  assert.deepEqual(cast.readPick(undefined, ['a', 'b', 'c']), { pick: 'c', why: 'Pores and a crease in the shirt.', order: ['c', 'a', 'b'] });
  assert.equal(cast.readPick(undefined, ['a', 'b']), null, 'a letter that is no candidate is no choice');
  writeJson(file, { pick: 3 });
  assert.equal(cast.readPick(undefined, ['a', 'b', 'c']), null);
  const prompt = cast.pickPrompt(['a', 'b'], 'A woman at a table.');
  assert.match(prompt, /creative\/cast\/b-face\.jpg/);
  assert.match(prompt, /> A woman at a table\./);
  assert.doesNotMatch(prompt, /\{\{/);
});

test('seeing the presenter makes four photographs, the brain keeps one, and the plan is given that face and its voice', { skip: !tools.ffmpeg }, async () => {
  const jpg = join(dir, 'face.jpg');
  execFileSync(tools.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=540x960', '-frames:v', '1', jpg]);
  photo = readFileSync(jpg);
  writeJson(planFile(), RAW);
  const V = creative.CAST_VARIANTS;
  const [nano, seedream] = creative.STILL_MODELS;
  const man = creative.otherSex(RAW.presenter.look);

  let state = await studio.creativeState();
  assert.equal(state.estimate.cast_count, 4);
  assert.equal(state.estimate.cast_sexes, true);
  assert.equal(state.estimate.cast_usd, 0.2, 'two photographs with each model');
  assert.equal(state.estimate.still_usd, 0.2, 'the presenter alone is priced as the four photographs');
  assert.equal(state.estimate.lines.find((line) => line.label === 'Presenter photos, one is kept').count, 4);
  assert.equal(state.cast, null);

  const asked = [];
  const prompts = [];
  const done = await studio.produce({
    piece: 'still',
    cap: 0.22,
    connect: async (fn) => fn(falFor(asked)),
    // The stand-in for the brain: it is shown the candidates and keeps the third, a man.
    ask: async (prompt) => {
      prompts.push(prompt);
      for (const letter of ['a', 'b', 'c', 'd']) assert.ok(existsSync(join(studio.creativeDir(), 'cast', `${letter}-face.jpg`)), `candidate ${letter} is laid out`);
      writeJson(join(studio.creativeDir(), 'cast', 'pick.json'), { pick: 'c', why: 'Uneven light and pores.', order: ['c', 'a', 'b', 'd'] });
    },
  });
  assert.equal(asked.length, 4, 'four photographs asked of fal, once each');
  assert.deepEqual(asked.map((request) => request.endpoint).sort(), [seedream.endpoint, seedream.endpoint, nano.endpoint, nano.endpoint].sort());
  assert.equal(new Set(asked.map((request) => request.input.prompt)).size, 4, 'four different people');
  assert.equal(asked.filter((request) => request.input.prompt.startsWith('A man')).length, 2, 'two men and two women');
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /- Watch this\./, 'the brain is told what the presenter says');
  assert.equal(done.spent_usd, 0.2);

  let plan = studio.readPlan().plan;
  assert.equal(plan.presenter.look, `${man}${V[1]}`, 'the plan has the face the brain kept, with the description that asked for it');
  assert.equal(plan.presenter.still, undefined);
  assert.equal(plan.voice.name, 'Will', 'a man was kept: the voice went with him');
  state = await studio.creativeState();
  assert.deepEqual(state.cast, { count: 4, by: 'brain', why: 'Uneven light and pores.', voice: 'Will' });
  assert.equal(state.faces.length, 4, 'the others stay with the faces kept, free to choose');
  assert.equal(state.faces.filter((face) => face.current).length, 1);
  // The one the brain kept is marked as its recommendation, with its reason.
  assert.deepEqual(state.faces.filter((face) => face.pick).map((face) => [face.current, face.why]), [[true, 'Uneven light and pores.']]);
  assert.equal(state.estimate.still_usd, 0, 'nothing left to pay for the presenter');
  assert.ok(state.pieces.still, 'the photograph kept is the plan\'s own');

  // Asked again, nothing is made or paid, and the brain is not asked.
  const again = await studio.produce({ piece: 'still', cap: 0, connect: async (fn) => fn(falFor(asked)), ask: async () => assert.fail('no casting, no choice') });
  assert.equal(again.spent_usd, 0);
  assert.equal(asked.length, 4);

  // Choosing another of the four by hand costs nothing: the woman made with the other model, and her voice with her.
  const other = state.faces.find((face) => face.look === `${RAW.presenter.look}${V[2]}`);
  studio.patchPlan({ face: other.key });
  plan = studio.readPlan().plan;
  assert.equal(plan.presenter.still, seedream.id, 'the plan names the model her photograph was made with');
  assert.equal(plan.voice.name, 'Sarah');
  state = await studio.creativeState();
  assert.equal(state.estimate.still_usd, 0);
  assert.equal(state.faces.find((face) => face.current).key, other.key);
  assert.deepEqual(state.faces.filter((face) => face.pick).map((face) => face.current), [false], 'the brain\'s recommendation stays marked after the owner chooses another');
  assert.equal(state.cast, null);

  // Other faces is a new casting: the next asking, starting from a person not seen yet, with the usual model.
  studio.patchPlan({ retake: 'still' });
  plan = studio.readPlan().plan;
  assert.equal(plan.takes.still, 1);
  assert.equal(plan.presenter.look, `${RAW.presenter.look}${V[4]}`);
  assert.equal(plan.presenter.still, undefined);
  state = await studio.creativeState();
  assert.equal(state.estimate.still_usd, 0.2);

  // A brain that cannot be asked, or that answers nothing, never stops the make: the first photograph stays.
  const more = await studio.produce({ piece: 'still', cap: 0.22, connect: async (fn) => fn(falFor(asked)), ask: async () => false });
  assert.equal(more.spent_usd, 0.2);
  assert.equal(asked.length, 8);
  assert.equal(studio.readPlan().plan.takes.still, 1);
  state = await studio.creativeState();
  assert.equal(state.cast.by, 'first');
  assert.equal(state.faces.length, 8, 'every face made is kept');
  assert.equal(new Set(state.faces.map((face) => face.look)).size, 8, 'eight different people');
  assert.equal(readJson(join(studio.creativeDir(), 'ledger.json')).entries?.length ?? 8, 8, 'every photograph is on the ledger');
});
