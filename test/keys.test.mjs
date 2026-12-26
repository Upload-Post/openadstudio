import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { chosenFromBefore, filmsWhole, lipKey, normalizePlan, pieceKeys, presenterModel, saysClose, spokenLines, takeOf, versionKey } from '../server/creative.mjs';

/**
 * The one name allowed to change (stage I2, code-map 15.1 defect 1): the clip of the closing said to the camera is
 * asked for its whole shot, so it is a new clip under a new name, but only when that asks fal for more than before
 * (filmsWhole; a photo model's 5 s at the least often covers a short close, and then the clip of before is the same
 * clip and keeps its name). Every other line keeps its clip. Answers the clips as they were captured, with the
 * closing's replaced by the name it has now, after checking that name is the old one's input with `whole` added and
 * nothing else.
 */
function withWholeClose(plan, captured, voiceKeys, stillKey) {
  const expected = { ...captured };
  const model = presenterModel(plan);
  const source = plan.presenter?.clip ?? stillKey;
  for (const line of spokenLines(plan)) {
    if (!saysClose(plan, line) || !captured[line.id] || !filmsWhole(plan, line, null, model)) continue;
    const take = takeOf(plan, `clip:${line.id}`);
    assert.equal(lipKey(model, source, voiceKeys[line.id], take), captured[line.id], 'the closing clip was captured under the name of its input');
    expected[line.id] = lipKey(model, source, voiceKeys[line.id], take, { whole: true });
    assert.notEqual(expected[line.id], captured[line.id]);
  }
  return expected;
}

/**
 * Two plans saved before generation v2, each with the footage index it was read with and the name of every piece it
 * needs, captured with the code of a2f3a97 (the still, the voice takes, the takes in the owner's voice, the presenter
 * clips, the music). Those pieces are paid for: a plan saved then must still find every one of them, or the owner
 * pays again. Only the differences named below may ever appear, each asserted on its own.
 */

const here = fileURLToPath(new URL('./fixtures/keys/', import.meta.url));
const load = (name) => {
  const read = (file) => JSON.parse(readFileSync(join(here, name, file), 'utf8'));
  // The index as footage.mjs writes it, in the shape listFootage gives normalizePlan.
  const footage = read('footage.json').files.map((entry) => ({ name: entry.file, kind: entry.kind, bytes: entry.bytes, ready: true, problem: null, seconds: entry.seconds ?? 0, width: entry.width ?? null, height: entry.height ?? null, sound: Boolean(entry.has_sound), screen: null }));
  // Read as studio.mjs reads a plan saved before the owner's window was recorded (chosenFromBefore, review of I11).
  const raw = read('plan.json');
  return { raw: chosenFromBefore(raw) ?? raw, footage, keys: read('keys.json') };
};

for (const name of ['own-clip', 'generated']) {
  test(`a plan saved before v2 (${name}) keeps the name of every piece already paid for`, () => {
    const { raw, footage, keys } = load(name);
    const read = normalizePlan(raw, footage);
    assert.deepEqual(read.problems, [], 'the old plan still loads with nothing that stops it');
    // A clip counts as on disk when it was on disk in the copy the keys came from.
    const have = new Set(keys.have);
    const now = pieceKeys(read.plan, { has: (key) => have.has(key) });
    assert.deepEqual(now.jobs.map((job) => ({ kind: job.kind, id: job.id, key: job.key })), keys.jobs, 'the still, every voice take and the music');
    assert.deepEqual(now.voiceKeys, keys.voiceKeys, 'the take each line is cut with');
    assert.deepEqual(now.ownVoiceKeys, keys.ownVoiceKeys, 'the takes turned into the owner’s voice');
    assert.deepEqual(now.lipsyncKeys, withWholeClose(read.plan, keys.lipsyncKeys, now.voiceKeys, now.stillKey), 'the presenter clip of every line said on camera; the closing’s asked for its whole shot');
    assert.equal(now.stillKey, keys.stillKey, 'the presenter’s photo');
    // Every piece that was on disk is still asked for by the same name, but the closing's clip.
    const asked = new Set([...now.jobs.map((job) => job.key), ...Object.values(now.voiceKeys), ...Object.values(now.lipsyncKeys), now.stillKey].filter(Boolean));
    const close = Object.entries(keys.lipsyncKeys).filter(([id]) => filmsWhole(read.plan, spokenLines(read.plan).find((line) => line.id === id) ?? {}, null)).map(([, key]) => key);
    for (const key of keys.have) if (!close.includes(key)) assert.ok(asked.has(key), `${key} is still one of the plan's pieces`);
    // Every version still has a fingerprint: the videos become due (the look changed), the pieces do not.
    for (const hook of read.plan.hooks) assert.match(versionKey(read.plan, hook.id), /^[a-f0-9]{20}$/);
  });
}

/**
 * Variants of the two saved plans, for what they do not contain: the person's window (a clip for every line said
 * over a recording or a picture), a picture shot, retakes of the photo, a voice, a clip and the music, the owner's
 * photo, and every presenter model, with a clip made by H3 Max before HeyGen was the default. Each is the saved plan
 * with a few fields set (`set`, a path and its value), and its keys were captured with the code of bdec98f, the
 * commit before generation v2 (scratchpad probe capture-variants.mjs, with `inventory` exported).
 */
const variants = JSON.parse(readFileSync(join(here, 'variants.json'), 'utf8'));
const apply = (raw, set) => {
  for (const [path, value] of Object.entries(set)) {
    const parts = path.split('.');
    let at = raw;
    for (const part of parts.slice(0, -1)) at = at[part];
    at[parts.at(-1)] = structuredClone(value);
  }
  return raw;
};

for (const variant of variants.variants) {
  test(`a variant saved before v2 keeps the name of every piece: ${variant.name}`, () => {
    const { raw, footage } = load(variant.from);
    const set = apply(structuredClone(raw), variant.set);
    const read = normalizePlan(chosenFromBefore(set) ?? set, footage);
    assert.deepEqual(read.problems, []);
    const have = new Set(variant.have);
    const now = pieceKeys(read.plan, { has: (key) => have.has(key) });
    assert.deepEqual(now.jobs.map((job) => ({ kind: job.kind, id: job.id, key: job.key })), variant.keys.jobs, 'the still, every voice take, the pictures and the music');
    assert.deepEqual(now.voiceKeys, variant.keys.voiceKeys);
    assert.deepEqual(now.ownVoiceKeys, variant.keys.ownVoiceKeys);
    assert.deepEqual(now.lipsyncKeys, withWholeClose(read.plan, variant.keys.lipsyncKeys, now.voiceKeys, now.stillKey), 'the presenter clip of every line, in the window too; the closing’s asked for its whole shot');
    assert.equal(now.stillKey ?? null, variant.keys.stillKey);
  });
}

test('the variants exercise what they were chosen for', () => {
  const kinds = variants.variants.flatMap((variant) => variant.keys.jobs.map((job) => job.kind));
  assert.ok(kinds.includes('image') && kinds.includes('still') && kinds.includes('music'));
  const windowed = variants.variants.filter((variant) => variant.set['presenter.corner'] || variant.set.presenter?.corner);
  // A picture shot with the window on has a clip of its own.
  assert.ok(windowed.some((variant) => variant.keys.jobs.some((job) => job.kind === 'image' && variant.keys.lipsyncKeys[job.id])));
  const takes = variants.variants.flatMap((variant) => Object.entries(variant.set.takes ?? {}));
  for (const piece of ['still', 'voice:h1', 'clip:b2', 'music']) assert.ok(takes.some(([name, take]) => name === piece && take >= 1), piece);
  const models = variants.variants.map((variant) => variant.set['presenter.model'] ?? variant.set.presenter?.model);
  for (const model of ['kling', 'sync-2-pro', 'h3-max']) assert.ok(models.includes(model), model);
  assert.ok(variants.variants.some((variant) => variant.set.presenter?.photo));
  assert.ok(variants.variants.some((variant) => variant.have.length), 'a clip made by H3 Max is on disk');
});

test('the saved plans exercise what they were chosen for', () => {
  const own = normalizePlan(load('own-clip').raw, load('own-clip').footage).plan;
  assert.ok(own.presenter.clip && own.voice.own && own.presenter.close, 'the owner’s clip, their voice, the close said to camera');
  assert.ok(own.hooks.every((hook) => hook.lead === 'b1' && hook.lead_visual), 'every opening starts on the result');
  const generated = normalizePlan(load('generated').raw, load('generated').footage).plan;
  assert.ok(generated.presenter.look && !generated.presenter.clip && !generated.presenter.photo, 'a generated presenter');
  assert.equal(generated.hooks.filter((hook) => hook.over).length, 1, 'one opening said over the recording');
});
