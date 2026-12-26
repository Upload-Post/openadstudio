// The pieces of the other kind of plan (photographs, voices, clips), which only the local panel makes: what fal made and
// did not arrive is read from its job by the next make, not asked for and paid again. fal is a stand-in that charges for
// whatever it takes and, as the real one, never starts a name twice.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openadstudio-web-files-pieces-'));
process.env.OPENADSTUDIO_HOME = dir;
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_HELPER']) delete process.env[name];
after(() => rmSync(dir, { recursive: true, force: true }));

const studio = await import('../server/studio.mjs');
const { readJson, writeJson } = await import('../server/config.mjs');
const { videoTools } = await import('../server/media.mjs');
// A make asks for ffmpeg before it asks fal for anything.
const needs = { skip: (await videoTools()).ok ? false : 'there is no ffmpeg' };

/** What fal's storage answers for each file, by its name; anything else a test reaches for is refused. */
let storage = () => new Response('a photograph');
globalThis.fetch = async (url) => {
  if (new URL(url).host !== 'files.test') throw new Error('No test may reach the network.');
  return storage(new URL(url).pathname.slice(1));
};

const taken = new Map();
const asked = [];
const answer = (name) => (taken.get(name).empty ? { ok: true, result: {} } : { ok: true, result: { images: [{ url: `https://files.test/${name}` }] } });
const fal = {
  empty: false,
  prices: async () => ({}),
  estimate: async () => null,
  run: async (requests, { onAccept }) => {
    const answers = requests.map(({ key }, index) => {
      asked.push(key);
      if (taken.has(key)) return { ok: false, seen: true, error: 'used before' };
      taken.set(key, { empty: fal.empty });
      onAccept(index, { index: 0, endpoint_id: 'e', request_id: key });
      return null;
    });
    return answers.map((one, index) => one ?? answer(requests[index].key));
  },
  resume: async (handles) => handles.map(({ request_id: name }) => answer(name)),
};
const make = (signal = null) => studio.produce({ piece: 'still', cap: 1, signal, connect: async (work) => work(fal), ask: async () => false });
const file = (...name) => join(studio.creativeDir(), ...name);
const ledger = () => readJson(file('ledger.json'))?.entries ?? [];
const held = () => Object.keys(readJson(file('assets', 'attempts.json'))?.jobs ?? {});
const plan = (look) =>
  writeJson(file('plan.json'), {
    voice: { name: 'Sarah' },
    presenter: { look },
    hooks: [{ id: 'h1', say: 'Watch this.', show: 'Watch' }],
    beats: [{ say: 'It works.', visual: { kind: 'card', title: 'It works' } }, { say: 'Start free.', visual: { kind: 'card', title: 'Acme' } }],
  });

test('a photograph that is paid for and does not arrive is brought by the next make, and paid once', needs, async () => {
  plan('A woman in her thirties at a kitchen table, looking into the camera.');
  // The plan's own does not arrive; the other three of its casting do.
  let own = null;
  storage = (name) => ((own ??= name) === name ? new Response('', { status: 503 }) : new Response('a photograph'));
  await assert.rejects(make());
  assert.deepEqual([taken.size, ledger().length, held().length], [4, 3, 1]);
  assert.equal(`openads-${held()[0]}`, own);

  storage = () => new Response('a photograph');
  await make();
  assert.deepEqual(asked.slice(4), [own], 'only that one is asked about');
  assert.deepEqual([taken.size, ledger().length, held()], [4, 4, []], 'fal took nothing more, and all four are in the ledger');
  assert.equal((await make()).spent_usd, 0);
  assert.equal(asked.length, 5);
});

test('one with nothing to bring any more is asked for again: fal finished it empty, or has its file no more', needs, async () => {
  const [before, paid] = [taken.size, ledger().length];
  plan('A barista in their twenties behind a counter.');
  fal.empty = true;
  await assert.rejects(make(), /fal finished the presenter without a file/);
  assert.deepEqual([taken.size - before, ledger().length - paid, held()], [4, 0, []]);
  fal.empty = false;
  storage = () => new Response('', { status: 404 });
  await assert.rejects(make(), /HTTP 404/);
  assert.deepEqual([taken.size - before, ledger().length - paid, held()], [8, 0, []]);
  storage = () => new Response('a photograph');
  await make();
  assert.deepEqual([taken.size - before, ledger().length - paid, held()], [12, 4, []]);
});

test('a make that is stopped while the pieces come leaves them to be brought, paid once', needs, async () => {
  const [before, paid] = [taken.size, ledger().length];
  plan('A baker in their forties beside an oven.');
  const stop = new AbortController();
  let came = 0;
  storage = () => {
    came += 1;
    if (came < 2) return new Response('a photograph');
    stop.abort();
    throw new TypeError('terminated');
  };
  await assert.rejects(make(stop.signal));
  assert.deepEqual([taken.size - before, ledger().length - paid, held().length], [4, 1, 3]);
  storage = () => new Response('a photograph');
  await make();
  // The plan's own is here, so nobody is cast again: what was left of the others is not looked for.
  assert.equal(taken.size - before, 4);
});
