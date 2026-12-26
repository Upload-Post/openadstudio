import assert from 'node:assert/strict';
import { pbkdf2 } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { after, test } from 'node:test';
import { promisify } from 'node:util';

const dir = mkdtempSync(join(tmpdir(), 'openads-studio-test-'));
process.env.OPENADSTUDIO_HOME = dir;
// No video tools on purpose: these tests are about the logic around them.
process.env.OPENADSTUDIO_FFMPEG = join(dir, 'no-ffmpeg');
process.env.OPENADSTUDIO_FFPROBE = join(dir, 'no-ffprobe');
delete process.env.FAL_KEY;

const creative = await import('../server/creative.mjs');
const { FalError, download, withFal } = await import('../server/fal.mjs');
const footage = await import('../server/footage.mjs');
const studio = await import('../server/studio.mjs');
const { writeJson } = await import('../server/config.mjs');

after(() => rmSync(dir, { recursive: true, force: true }));

test('a footage name is made safe and only known kinds are taken', () => {
  assert.equal(footage.cleanName('My Demo (final) v2.MP4'), 'my-demo-final-v2.mp4');
  assert.equal(footage.cleanName('../../etc/passwd.png'), 'etc-passwd.png');
  assert.equal(footage.cleanName('logo.svg'), null);
  assert.equal(footage.cleanName('run.sh'), null);
  assert.equal(footage.cleanName('.mp4'), null);
  assert.equal(footage.cleanName(null), null);
});

test('footage is saved, listed and removed inside the workspace', async () => {
  const name = await footage.saveFootage('Screen Recording 1.mov', Readable.from([Buffer.from('not really a video')]));
  assert.equal(name, 'screen-recording-1.mov');
  assert.deepEqual(footage.listFootage().map((file) => [file.name, file.kind, file.ready]), [['screen-recording-1.mov', 'video', false]]);
  await assert.rejects(footage.saveFootage('notes.txt', Readable.from([Buffer.from('x')])), /video|image/);
  await assert.rejects(footage.saveFootage('empty.mp4', Readable.from([])), /empty/);
  // Without the video tools a file is listed with the reason it could not be read.
  const [entry] = await footage.indexFootage();
  assert.match(entry.problem, /ffmpeg/);
  assert.match(footage.listFootage()[0].problem, /ffmpeg/);
  footage.removeFootage('screen-recording-1.mov');
  assert.deepEqual(footage.listFootage(), []);
  assert.throws(() => footage.removeFootage('screen-recording-1.mov'), /not in your footage/);
});

test('the page gets the plan, what stops it and what it would cost', async () => {
  let state = await studio.creativeState();
  assert.equal(state.plan, null);
  assert.equal(state.tools.ok, false);
  assert.deepEqual(state.videos, []);
  writeJson(join(studio.creativeDir(), 'plan.json'), {
    presenter: { look: 'A man at a desk.' },
    hooks: [{ id: 'h1', say: 'Watch this.', show: 'Watch' }],
    beats: [{ say: 'It works.', visual: { kind: 'footage', file: 'gone.mp4', from: 0, to: 3 } }, { say: 'Start free.', visual: { kind: 'card', title: 'Acme' } }],
  });
  state = await studio.creativeState();
  assert.equal(state.plan.hooks.length, 1);
  assert.ok(state.problems.some((problem) => problem.includes('gone.mp4')));
  // A presenter not made yet is cast: four photographs, of which one is kept (test/cast.test.mjs).
  assert.deepEqual(state.estimate.lines.map((line) => line.label), ['Presenter photos, one is kept', 'Voice takes', 'Presenter clip', 'Music']);
  assert.ok(state.estimate.usd > 0.5 && state.estimate.usd < 2);
  // Nothing is generated from a plan with problems, whatever was approved.
  await assert.rejects(studio.produce({ cap: 50 }), /cannot be made/);
  assert.equal(studio.videoFile('h1'), null);
  assert.equal(studio.videoFile('../../secrets'), null);
  assert.equal(studio.posterFile('H1'), null);
});

// ------------------------------------------------- the competitor ad it follows

/** A whole plan as Claude Code writes it, and the footage it was written for. */
const PLAN_FOOTAGE = [
  { name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true },
  { name: 'logo.png', kind: 'image', seconds: 0, width: 512, height: 512, ready: true },
];
const wholePlan = () => ({
  generated_at: '2026-01-31T12:00:00Z',
  test: { pattern_id: 'agent-stops-at-draft', statement: 'A recording beats a still.', metric: 'Cost per signup' },
  concept: 'One request, one result.',
  language: 'en',
  voice: { name: 'Will', why: 'Relaxed.' },
  presenter: { look: 'A man in his thirties at a desk by a window.' },
  music: { prompt: 'Soft lo-fi, 90 BPM.' },
  hooks: [
    { id: 'h1', say: 'Your agent drafted it. Now watch it publish.', show: 'Watch it publish' },
    { id: 'h2', say: 'One request. Three networks.', show: 'One request' },
  ],
  hook_visual: { kind: 'presenter' },
  beats: [
    { say: 'Paste one link into Northwind.', show: 'Step 1', visual: { kind: 'footage', file: 'demo.mp4', from: 4, to: 10.5, focus: { x: 0.2, y: 0.1, w: 0.4, h: 0.4 } } },
    { say: 'Ask for the post in plain English.', show: null, visual: { kind: 'footage', file: 'demo.mp4', from: 11, to: 18 } },
    { say: 'It is live on three networks.', show: 'Published', visual: { kind: 'image', prompt: 'Hands on a laptop keyboard' } },
    { say: 'Start free at northwind.studio.', show: null, visual: { kind: 'card', title: 'Northwind', line: 'Free plan, no card', url: 'northwind.studio', logo: 'logo.png' } },
  ],
  caption: 'One request, three networks. Start free.',
  landing_url: 'https://northwind.studio/',
  call_to_action: 'SIGN_UP',
  needs: ['A recording of the publish step.'],
  notes: ['Check the free plan wording.'],
});
const AD_LINK = 'https://www.facebook.com/ads/library/?id=1705';
const followsAnAd = { ad_id: 'zenpost-meta-05', source_url: AD_LINK, keep: 'The moment the agent stops.', change: 'A recording, not a still.', steps: [{ ours: ['opening'], note: null }, { ours: [1, 2, 3], note: 'Shown on screen' }, { ours: [4], note: null }] };

test('saying which ad a plan follows never makes its videos old', () => {
  const { normalizePlan } = creative;
  const plain = normalizePlan(wholePlan(), PLAN_FOOTAGE);
  const following = normalizePlan({ ...wholePlan(), modelled_on: followsAnAd }, PLAN_FOOTAGE);
  assert.deepEqual(plain.problems, []);
  assert.equal(following.modelled_on.ad_id, 'zenpost-meta-05');
  assert.deepEqual(following.plan, plain.plan);
  assert.equal(studio.planHash(following.plan), studio.planHash(plain.plan));
  // The fingerprint of this plan. It moved once in stage I6: the recording an opening said over it shows is as long as
  // its line is expected to take (guessSeconds, timed with its pauses), and versionKey v 5 made every version due anyway.
  assert.equal(studio.planHash(plain.plan), 'e21629b762e4463fb878');
  assert.notEqual(studio.planHash(normalizePlan({ ...wholePlan(), caption: 'Another caption.' }, PLAN_FOOTAGE).plan), studio.planHash(plain.plan), 'what changes a video still changes it');
});

test('the page is told which competitor ad the plan follows, and the planner what does not hold', async () => {
  const { workspaceDir } = await import('../server/workspace.mjs');
  const ws = workspaceDir();
  const ad = (id, more) => ({ id, competitor_id: 'zenpost-example', advertiser: 'Zenpost', source: 'meta_ad_library', source_url: `https://www.facebook.com/ads/library/?id=${id}`, winner_signal: { level: 'medium' }, still_active: true, ...more });
  writeJson(join(ws, 'ads', 'zenpost-meta-05.json'), ad('zenpost-meta-05', { source_url: AD_LINK, days_running: 31, variants: 5, hook: { text: 'Your AI agent can now publish to 15 platforms, not just draft.' }, structure: [{ beat: 'hook', description: 'The agent stops at the draft' }, { beat: 'solution', description: 'One request publishes it' }, { beat: 'cta', description: 'Get your API key' }] }));
  writeJson(join(ws, 'ads', 'brightpost-meta-02.json'), ad('brightpost-meta-02', { days_running: 13, variants: 2 }));
  writeJson(join(ws, 'patterns.json'), { patterns: [{ id: 'agent-stops-at-draft', name: 'The agent did the work', seen_in: ['brightpost-meta-02', 'zenpost-meta-05'] }], hypotheses: [{ statement: 'A recording beats a still.', pattern_id: 'agent-stops-at-draft', priority: 'high' }] });
  writeJson(join(ws, 'competitors.json'), { competitors: [{ name: 'Zenpost', url: 'https://zenpost.example', status: 'confirmed' }] });
  const plan = join(studio.creativeDir(), 'plan.json');
  // The footage of this workspace is empty, so the two footage shots are problems of their own; the reference is read all the same.
  const footageProblems = 2;

  // A plan written before plans named an ad: the strongest ad of its pattern, marked as worked out afterwards.
  writeJson(plan, wholePlan());
  let read = studio.readPlan();
  assert.deepEqual(Object.keys(read), ['plan', 'problems', 'warnings', 'model']);
  assert.equal('modelled_on' in read, false);
  assert.deepEqual(read.model, { source: 'derived', ad_id: 'zenpost-meta-05', keep: null, change: null, steps: null, added: [] });
  assert.equal(read.problems.length, footageProblems);
  assert.match(read.warnings[0], /modelled_on is null/);
  assert.deepEqual((await studio.creativeState()).model, read.model);

  // A plan that names it: their steps with our shots against them.
  writeJson(plan, { ...wholePlan(), modelled_on: followsAnAd });
  read = studio.readPlan();
  assert.equal(read.model.source, 'plan');
  assert.equal(read.model.keep, 'The moment the agent stops.');
  assert.deepEqual(read.model.steps.map((step) => [step.beat, step.ours, step.note]), [['hook', ['opening'], null], ['solution', [1, 2, 3], 'Shown on screen'], ['cta', [4], null]]);
  assert.deepEqual(read.warnings, []);
  const state = await studio.creativeState();
  assert.deepEqual(state.model, read.model);
  assert.equal('modelled_on' in state.plan, false);

  // A copied line stops the plan like any other problem, and a name is only a warning; the planner reads both in ready.json.
  writeJson(plan, { ...wholePlan(), caption: 'Your AI agent can now publish to 15 platforms. Better than Zenpost.', modelled_on: { ...followsAnAd, steps: followsAnAd.steps.slice(0, 2) } });
  read = studio.readPlan();
  assert.equal(read.problems.length, footageProblems + 1);
  assert.match(read.problems.at(-1), /^The caption repeats six words in a row from their ad zenpost-meta-05/);
  assert.equal(read.warnings.length, 2);
  await assert.rejects(studio.produce({ cap: 50 }), /cannot be made/);
  await studio.previewPlan();
  const ready = JSON.parse(readFileSync(join(studio.creativeDir(), 'preview', 'ready.json'), 'utf8'));
  assert.deepEqual(ready.problems, read.problems);
  assert.deepEqual(ready.warnings, read.warnings);
  assert.match(ready.warnings[0], /modelled_on\.steps has 2 entries; zenpost-meta-05 has 3 steps/);
  assert.match(ready.warnings[1], /^Zenpost, a competitor you study, is named in the caption/);

  // The library replaced by a later search: the ad the plan was written from is gone, and the page can say so.
  rmSync(join(ws, 'ads'), { recursive: true });
  writeJson(plan, { ...wholePlan(), modelled_on: followsAnAd });
  assert.deepEqual(studio.readPlan().model, { source: 'plan', gone: true, source_url: AD_LINK });
  writeJson(plan, wholePlan());
  assert.equal(studio.readPlan().model, null, 'and a plan that named none has nothing beside it');
});

// ------------------------------------------------------------------- fal

/** A stand-in for fal's MCP server: answers the handshake and hands each tool call to `tools`. */
function fakeFal(tools, seen = []) {
  return async (url, init = {}) => {
    const reply = (body, headers = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } });
    if (init.method === 'DELETE') return new Response(null, { status: 204 });
    if (init.method === 'PUT') {
      seen.push({ put: String(url), headers: init.headers, bytes: init.body.length });
      return new Response('', { status: 200 });
    }
    const message = JSON.parse(init.body);
    if (message.method === 'initialize') {
      seen.push({ authorization: init.headers.authorization });
      return reply({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18' } }, { 'mcp-session-id': 's1' });
    }
    if (message.method !== 'tools/call') return new Response('', { status: 202 });
    seen.push({ tool: message.params.name, args: message.params.arguments });
    return reply({ jsonrpc: '2.0', id: message.id, result: { structuredContent: tools[message.params.name](message.params.arguments) } });
  };
}

test('fal runs are submitted once, waited for, and answered in order', async () => {
  const seen = [];
  let waits = 0;
  const fetchImpl = fakeFal(
    {
      get_pricing: () => ({ prices: [{ endpoint_id: 'voice', unit_price: 0.08, unit: '1000 characters' }, { endpoint_id: 'odd', unit_price: 'free' }] }),
      estimate_cost: () => ({ status: 'unavailable' }),
      submit_jobs: ({ requests }) => ({
        jobs: requests.filter((request) => request.input.text !== 'bad').map((request) => ({ index: request.index, endpoint_id: request.endpoint_id, request_id: `r${request.index}`, status_url: 'https://queue/s#mcp_account=secret', response_url: 'https://queue/r', cancel_url: 'https://queue/c' })),
        batch_items: requests.filter((request) => request.input.text === 'bad').map((request) => ({ index: request.index, status: 'failed', errors: [{ loc: ['body', 'text'], msg: 'too short' }] })),
      }),
      wait_for_jobs: ({ jobs }) => {
        waits += 1;
        if (jobs[0].read_mode === 'result') return { jobs: [{ index: 0, terminal: true, status: 'completed', result: { audio: { url: 'https://files/big.mp3' } } }] };
        return {
          jobs: jobs.map((job) =>
            job.request_id === 'r0' ? { index: job.index, terminal: true, status: 'completed', result: { audio: { url: 'https://files/a.mp3' } } } : waits < 2 ? { index: job.index, terminal: false, status: 'in_progress' } : { index: job.index, terminal: true, status: 'completed', has_result: true }
          ),
        };
      },
      upload_file: () => ({ upload_url: 'https://storage/put', file_url: 'https://storage/file.jpg', method: 'PUT', headers: { 'Content-Type': 'image/jpeg' } }),
    },
    seen
  );
  const picture = join(dir, 'still.jpg');
  writeFileSync(picture, Buffer.alloc(2048));
  const out = await withFal(
    async (fal) => ({
      prices: await fal.prices(['voice', 'odd', 'voice']),
      estimate: await fal.estimate('voice', { text: 'hello' }),
      runs: await fal.run([
        { endpoint: 'voice', input: { text: 'one' }, key: 'k-one' },
        { endpoint: 'voice', input: { text: 'bad' }, key: 'k-bad' },
        { endpoint: 'voice', input: { text: 'three' }, key: 'k-three' },
      ]),
      file: await fal.upload(picture, 'image/jpeg'),
    }),
    { fetchImpl, authorization: 'Key test-key', url: 'https://fal.test/mcp' }
  );
  assert.deepEqual(out.prices, { voice: { price: 0.08, unit: '1000 characters' } });
  assert.equal(out.estimate, null);
  assert.deepEqual(out.runs, [
    { ok: true, result: { audio: { url: 'https://files/a.mp3' } } },
    { ok: false, error: 'text: too short' },
    { ok: true, result: { audio: { url: 'https://files/big.mp3' } } },
  ]);
  assert.equal(out.file, 'https://storage/file.jpg');
  assert.equal(seen[0].authorization, 'Key test-key');
  const submit = seen.find((item) => item.tool === 'submit_jobs');
  assert.deepEqual(submit.args.requests.map((request) => request.submission_key), ['k-one', 'k-bad', 'k-three']);
  const put = seen.find((item) => item.put);
  assert.equal(put.bytes, 2048);
  assert.equal(put.headers.authorization, undefined, 'the key never goes to the storage address');

  await assert.rejects(withFal(async () => 1, { fetchImpl }), (error) => error instanceof FalError && error.code === 'not_connected');
});

test('a run that is stopped tells fal to stop its jobs', async () => {
  const seen = [];
  const controller = new AbortController();
  const fetchImpl = fakeFal(
    {
      submit_jobs: ({ requests }) => ({ jobs: requests.map((request) => ({ index: request.index, endpoint_id: request.endpoint_id, request_id: 'r0', status_url: 'https://q/s', response_url: 'https://q/r', cancel_url: 'https://q/c' })) }),
      wait_for_jobs: ({ jobs }) => {
        controller.abort(new Error('Stopped.'));
        return { jobs: jobs.map((job) => ({ index: job.index, terminal: false, status: 'in_progress' })) };
      },
      cancel_job: () => ({ ok: true }),
    },
    seen
  );
  await assert.rejects(withFal((fal) => fal.run([{ endpoint: 'video', input: {}, key: 'k' }], { signal: controller.signal }), { fetchImpl, authorization: 'Key k', url: 'https://fal.test/mcp' }), /Stopped/);
  assert.deepEqual(seen.find((item) => item.tool === 'cancel_job').args, { endpoint_id: 'video', request_id: 'r0', cancel_url: 'https://q/c' });
});

test('a generated file is only fetched over https', async () => {
  const target = join(dir, 'out.bin');
  const fetchImpl = async () => new Response(Buffer.from('abc'), { status: 200 });
  assert.equal(await download('https://files.example/a.mp3', target, { fetchImpl }), 3);
  assert.equal(readFileSync(target, 'utf8'), 'abc');
  await assert.rejects(download('http://files.example/a.mp3', target, { fetchImpl }), /https/);
  await assert.rejects(download('file:///etc/passwd', target, { fetchImpl }), /https/);
  await assert.rejects(download('nonsense', target, { fetchImpl }), /not a link/);
  await assert.rejects(download('https://files.example/a.mp3', target, { fetchImpl, maxBytes: 2 }), /larger/);
  await assert.rejects(download('https://files.example/a.mp3', target, { fetchImpl: async () => new Response('', { status: 404 }) }), /404/);
});

test('one that is refused while the system still opens its file does not appear once it was taken away', async () => {
  const target = join(dir, 'late.bin');
  // Files are opened behind whatever else the system was asked for: here, keys that take a while to make.
  const slow = Array.from({ length: 8 }, () => promisify(pbkdf2)('a', 'b', 200_000, 64, 'sha512'));
  await assert.rejects(download('https://files.example/a.mp3', target, { fetchImpl: async () => new Response(Buffer.from('abc'), { status: 200 }), maxBytes: 2 }), /larger/);
  await Promise.all(slow);
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(existsSync(target), false);
});
