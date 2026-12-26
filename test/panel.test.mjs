// The Create page's own work (stage I4b): the free drafts cut in the background, the watcher asked from the page, and
// the routes that serve them. fal is never reached: any request out of this process
// fails the test that made it, and every cut here is a stand-in passed to the panel.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-panel-test-'));
process.env.OPENADSTUDIO_HOME = dir;
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;

let fetches = 0;
globalThis.fetch = async () => {
  fetches += 1;
  throw new Error('No network in these tests.');
};

const creative = await import('../server/creative.mjs');
const studio = await import('../server/studio.mjs');
const panel = await import('../server/panel.mjs');
const { writeJson } = await import('../server/config.mjs');
const { startServer } = await import('../server/index.mjs');

let app;
before(async () => {
  app = await startServer({ port: 4620 + Math.floor(Math.random() * 300) });
});
after(() => {
  app.close();
  rmSync(dir, { recursive: true, force: true });
});

function request(path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: app.port, path, method, headers: { host: `127.0.0.1:${app.port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          // not JSON
        }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
const authed = (extra = {}) => ({ 'x-openads-token': app.token, 'content-type': 'application/json', ...extra });

/** Waits until the panel's job is over, and answers how it ended. */
async function settled(ws = 'default') {
  for (let tries = 0; tries < 200 && panel.panelState(ws).job; tries += 1) await new Promise((done) => setTimeout(done, 5));
  return panel.panelState(ws).last;
}

const demo = { name: 'demo.mp4', kind: 'video', ready: true, width: 1920, height: 1080, seconds: 30, bytes: 1000 };
const business = { name: 'Acme', proof: [{ type: 'review', text: '"It was working within five minutes, no setup at all." Oscar, Engineer, Sep 2026' }] };
const plan = {
  version: 2,
  language: 'en',
  voice: { name: 'Liam' },
  hook_visual: { kind: 'card', title: 'Acme', line: 'Post everywhere' },
  hooks: [
    { id: 'h1', say: 'One prompt, every network, in one go.', show: 'One prompt', style: 'card', kicker: 'New' },
    { id: 'h2', say: 'Stop posting by hand to every network.', show: 'Stop posting by hand', style: 'card' },
  ],
  beats: [{ say: 'Start free at acme.com today.', show: 'Start free', visual: { kind: 'card', title: 'Acme', line: 'Free plan', url: 'acme.com' } }],
};

// ------------------------------------------------------------ pure

test('a title before a name does not end a line of a credit', () => {
  assert.equal(creative.endsSentence('Sr.'), false);
  assert.equal(creative.endsSentence('Dr.'), false);
  assert.equal(creative.endsSentence('play.'), true);
  assert.equal(creative.endsSentence('minutes!'), true);
  const tokens = 'Sr. Software Engineer, Jul 2025'.split(' ').map((text) => ({ text, key: false }));
  const lines = creative.setLines(tokens, { em: 42, weight: 'medium', perLine: 8 });
  assert.equal(lines[0].length > 1, true, '"Sr." keeps the words after it on its line');
});

test('the letters of a recording, as close as the camera may go', () => {
  assert.equal(creative.closeLetters({ ...demo }), null, 'not read yet');
  assert.equal(creative.closeLetters({ ...demo, kind: 'image', screen: { letters: 12 } }), null);
  const small = creative.closeLetters({ ...demo, screen: { letters: 6 } });
  const large = creative.closeLetters({ ...demo, screen: { letters: 24 } });
  assert.ok(small > 0 && large > small);
  assert.ok(Math.abs(large / small - 4) < 0.05, 'four times the letters, four times as tall on the phone');
});

test('the kind of AI line is the one the notice says', () => {
  const planned = creative.normalizePlan(plan, [demo]).plan;
  for (const hook of planned.hooks) {
    const kind = creative.aiKind(planned, hook.id);
    assert.equal(typeof kind, 'string');
    assert.ok(creative.aiNotice(planned, hook.id));
  }
  // Nobody on camera: a made voice. A generated person: a synthetic performer. The owner's clip with their copied
  // voice: lips and voice. Each kind is the one whose words the notice draws.
  assert.equal(creative.aiKind(planned, 'h1'), 'voice');
  const generated = creative.normalizePlan({ ...plan, presenter: { look: 'A woman at a desk' }, hook_visual: { kind: 'presenter' }, hooks: [{ id: 'h1', say: plan.hooks[0].say, show: plan.hooks[0].show }] }, [demo]).plan;
  assert.equal(creative.aiKind(generated, 'h1'), 'synthetic');
  const clip = creative.normalizePlan({ ...plan, voice: { name: 'Liam', own: true }, presenter: { look: 'Me', clip: 'clip0123456789abcdef' }, hook_visual: { kind: 'presenter' }, hooks: [{ id: 'h1', say: plan.hooks[0].say, show: plan.hooks[0].show }] }, [demo]).plan;
  assert.equal(creative.aiKind(clip, 'h1'), 'lipsVoice');
  for (const [made, kind] of [[planned, 'voice'], [generated, 'synthetic'], [clip, 'lipsVoice']]) assert.match(creative.aiNotice(made, 'h1'), new RegExp(kindWords[kind]));
});
const kindWords = { voice: 'Voice generated', synthetic: 'synthetic performer', lipsVoice: 'Lips and voice' };

// ------------------------------------------------------------ the panel's work

test('drafts are cut in the background; a failed one is not retried by itself until its version changes', async () => {
  assert.throws(() => panel.startDrafts('default', { cut: async () => {} }), /Plan the ad first/);
  writeJson(join(studio.creativeDir(), 'plan.json'), plan);
  assert.deepEqual(panel.draftsDue(), ['h1', 'h2']);
  assert.throws(() => panel.startDrafts('default', { hooks: ['zz'], cut: async () => {} }), /Choose a version/);

  let asked = null;
  let release;
  const held = new Promise((done) => (release = done));
  assert.equal(
    panel.startDrafts('default', {
      cut: async (only) => {
        asked = only;
        await held;
        throw new Error('ffmpeg fell over');
      },
    }),
    true
  );
  assert.deepEqual(asked, ['h1', 'h2']);
  assert.equal(panel.panelState().job.kind, 'drafts');
  assert.equal(panel.panelBusy(), true);
  // One at a time: the page asking again is told no, the owner asking is refused.
  assert.equal(panel.startDrafts('default', { auto: true, cut: async () => {} }), false);
  assert.throws(() => panel.startDrafts('default', { cut: async () => {} }), /being cut/);
  release();
  const last = await settled();
  assert.equal(last.status, 'failed');
  assert.match(last.error, /ffmpeg fell over/);

  // By itself the page does not try the same versions again; the owner can.
  assert.deepEqual(panel.draftsDue('default', { auto: true }), []);
  assert.equal(panel.startDrafts('default', { auto: true, cut: async () => {} }), false);
  assert.equal(panel.startDrafts('default', { hooks: ['h2'], cut: async () => {} }), true);
  assert.equal((await settled()).status, 'done');
  // A version that changed is a new version: due again.
  writeJson(join(studio.creativeDir(), 'plan.json'), { ...plan, hooks: [{ ...plan.hooks[0], say: 'A new opening line, said once.' }, plan.hooks[1]] });
  assert.deepEqual(panel.draftsDue('default', { auto: true }), ['h1']);
});

test('nothing is cut while a run goes on, and a run stops what is being cut', async () => {
  const run = { id: 'run-1', task: 'plan-creatives' };
  assert.equal(panel.startDrafts('default', { auto: true, busy: run, cut: async () => {} }), false);
  assert.throws(() => panel.startDrafts('default', { busy: run, cut: async () => {} }), /run in progress/);

  assert.equal(
    panel.startDrafts('default', {
      hooks: ['h1'],
      cut: (only, signal) => new Promise((done, fail) => signal.addEventListener('abort', () => fail(signal.reason))),
    }),
    true
  );
  panel.stopPanel();
  assert.equal((await settled()).status, 'stopped');
});

test('the watcher is asked with the amount approved, and only for a video of the plan as it is now', async () => {
  await assert.rejects(panel.watchNow('h1', Number.NaN), /Approve the cost/);
  await assert.rejects(panel.watchNow('h1', 900), /Approve the cost/);
  await assert.rejects(panel.watchNow('../x', 0.02), /Choose a version/);
  await assert.rejects(panel.watchNow('h1', 0.02, 'default', { busy: { task: 'make-creatives' } }), /Wait for the videos/);
  let opened = 0;
  await assert.rejects(panel.watchNow('h1', 0.02, 'default', { connect: () => (opened += 1) }), /Make it first/);
  assert.equal(opened, 0);
  assert.equal(fetches, 0);
});

// ------------------------------------------------------------ routes

test('the new routes need the page token, and say no in plain words', async () => {
  for (const path of ['/api/drafts', '/api/watch']) {
    assert.equal((await request(path, { method: 'POST', body: {} })).status, 403, path);
    assert.equal((await request(path, { method: 'POST', headers: { 'x-openads-token': 'wrong', 'content-type': 'application/json' }, body: {} })).status, 403, path);
  }
  const state = await request('/api/state', { headers: authed() });
  assert.equal(state.status, 200);
  assert.deepEqual(Object.keys(state.json.panel).sort(), ['job', 'last']);
  assert.equal(state.json.watch.usd, 0.05);
  assert.equal(typeof state.json.watch.most, 'object', 'with the most a look at each made version can cost');
  assert.equal(typeof state.json.creative.drafts, 'object');

  const wrong = await request('/api/drafts', { method: 'POST', headers: authed(), body: { hooks: ['zz'] } });
  assert.equal(wrong.status, 400);
  assert.match(wrong.json.error, /Choose a version/);

  for (const body of [{ hook: 'h1' }, { hook: 'h1', cap_usd: '0.02' }, { hook: 'h1', cap_usd: -1 }, { hook: 'h1', cap_usd: 10_000 }]) {
    const refused = await request('/api/watch', { method: 'POST', headers: authed(), body });
    assert.equal(refused.status, 400, JSON.stringify(body));
    assert.match(refused.json.error, /Approve the cost/);
  }
  const none = await request('/api/watch', { method: 'POST', headers: authed(), body: { hook: 'h1', cap_usd: 0.1 } });
  assert.equal(none.status, 400);
  assert.match(none.json.error, /Make it first/);
  assert.equal(fetches, 0);
});

test('a draft is served to the dashboard only', async () => {
  const drafts = join(studio.creativeDir(), 'draft');
  mkdirSync(drafts, { recursive: true });
  writeFileSync(join(drafts, 'h1.mp4'), 'd'.repeat(400));
  writeFileSync(join(drafts, 'h1.jpg'), 'j'.repeat(40));

  const draft = await request('/creative/draft/h1.mp4');
  assert.equal(draft.status, 200);
  assert.equal(draft.headers['content-type'], 'video/mp4');
  assert.equal(draft.text.length, 400);
  assert.equal((await request('/creative/draft/h1.mp4', { headers: { range: 'bytes=0-99' } })).status, 206);
  assert.equal((await request('/creative/draft/h1.jpg')).headers['content-type'], 'image/jpeg');
  assert.equal((await request('/creative/draft/h1.mp4', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await request('/creative/draft/h1.jpg', { headers: { host: `evil.example:${app.port}` } })).status, 403);
  assert.equal((await request('/creative/draft/h2.mp4')).status, 404);
  assert.equal((await request('/creative/draft/..%2Fplan.mp4')).status, 404);
  assert.equal((await request('/creative/draft/h1.json')).status, 404);
});

test('a draft is shown for its version while that version is unchanged, with its sealed checks and scenes', () => {
  writeJson(join(studio.creativeDir(), 'plan.json'), plan);
  const planned = studio.readPlan().plan;
  const drafts = join(studio.creativeDir(), 'draft');
  mkdirSync(drafts, { recursive: true });
  const hash = studio.versionHash(planned, 'h1');
  const made_at = '2026-12-10T10:00:00.000Z';
  writeFileSync(join(drafts, 'h1.mp4'), 'd'.repeat(400));
  writeJson(join(drafts, 'h1.json'), { hook: 'h1', version_hash: hash, made_at, seconds: 12.5 });
  writeJson(join(drafts, 'h1.check.json'), { version_hash: hash, made_at, findings: [{ id: 'letters', level: 'warn', at: 1, what: 'Small letters' }] });
  writeJson(join(drafts, 'h1-scenes.json'), { version_hash: hash, scenes: [{ shot: 'h1', used: true }, { shot: 'b1', used: false }], problem: null });

  let shown = studio.draftsOf(planned);
  assert.deepEqual(Object.keys(shown), ['h1'], 'h2 has no draft, and a json without its video is none');
  assert.equal(shown.h1.current, true);
  assert.equal(shown.h1.seconds, 12.5);
  assert.equal(shown.h1.check[0].what, 'Small letters');
  assert.deepEqual([shown.h1.scenes.used, shown.h1.scenes.usual], [1, 1]);
  // A check written for another cut is not this draft's.
  writeJson(join(drafts, 'h1.check.json'), { version_hash: hash, made_at: '2026-12-09T00:00:00.000Z', findings: [] });
  assert.equal(studio.draftsOf(planned).h1.check, null);
  // The opening changed: the draft is still shown, as an older one.
  const changed = studio.readPlan().plan;
  changed.hooks[0].say = 'Something else entirely, said once.';
  shown = studio.draftsOf(changed);
  assert.equal(shown.h1.current, false);
  assert.deepEqual(panel.draftsDue().includes('h1'), false, 'the plan on file still matches the draft');
});

// ------------------------------------------------------------ what the reviewers found (I4b)

test('every version not made has its own price and its count of paid pieces, a version left out of the test too', async () => {
  writeJson(join(studio.creativeDir(), 'plan.json'), { ...plan, hooks: [plan.hooks[0], { ...plan.hooks[1], off: true }] });
  const { estimate } = await studio.creativeState();
  // h2 is out of the test: the page still shows its card, so it needs its own price, never a missing one read as free.
  assert.deepEqual(Object.keys(estimate.one_usd).sort(), ['h1', 'h2']);
  assert.deepEqual(Object.keys(estimate.one_pieces).sort(), ['h1', 'h2']);
  for (const id of ['h1', 'h2']) {
    // Nothing is on disk: each version still has voice takes to pay for, whatever its price rounds to.
    assert.ok(estimate.one_pieces[id] >= 1, id);
    assert.equal(typeof estimate.one_usd[id], 'number');
  }
  // "Make all" still leaves it out.
  assert.equal(estimate.items.some((item) => item.hook === 'h2'), false);
  writeJson(join(studio.creativeDir(), 'plan.json'), plan);
});

test('a draft that fails is remembered alone: the versions after it are cut, and due again by themselves', async () => {
  const more = [
    { id: 'h4', say: 'A fourth opening, said once more.', show: 'A fourth', style: 'card' },
    { id: 'h5', say: 'A fifth opening, said once more.', show: 'A fifth', style: 'card' },
  ];
  writeJson(join(studio.creativeDir(), 'plan.json'), { ...plan, hooks: [plan.hooks[0], ...more] });
  assert.deepEqual(panel.draftsDue('default', { auto: true, hooks: ['h4', 'h5'] }), ['h4', 'h5']);
  assert.equal(
    panel.startDrafts('default', {
      hooks: ['h4', 'h5'],
      cut: async () => {
        throw Object.assign(new Error('h4 would not cut'), { failed: ['h4'] });
      },
    }),
    true
  );
  assert.equal((await settled()).status, 'failed');
  const after = panel.draftsDue('default', { auto: true });
  assert.equal(after.includes('h4'), false, 'the one that failed is not tried again by itself');
  assert.equal(after.includes('h5'), true, 'the one never tried is still due');
  writeJson(join(studio.creativeDir(), 'plan.json'), plan);
});

test('the watcher answers in plain words when fal is not connected or does not answer', async () => {
  writeJson(join(studio.creativeDir(), 'plan.json'), plan);
  const planned = studio.readPlan().plan;
  const out = join(studio.creativeDir(), 'out');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'h1.mp4'), 'v'.repeat(400));
  writeJson(join(out, 'h1.json'), { hook: 'h1', version_hash: studio.versionHash(planned, 'h1'), made_at: '2026-12-10T10:00:00.000Z', seconds: 12 });
  const { FalError } = await import('../server/fal.mjs');
  const { UserError } = await import('../server/workspace.mjs');
  await assert.rejects(
    panel.watchNow('h1', 0.1, 'default', {
      connect: () => {
        throw new FalError('fal is not connected. Connect it in Connections first.', 'not_connected');
      },
    }),
    (error) => error instanceof UserError && /not connected/.test(error.message)
  );
  await assert.rejects(
    panel.watchNow('h1', 0.1, 'default', {
      connect: async () => {
        throw new TypeError('fetch failed');
      },
    }),
    (error) => error instanceof UserError && /did not finish: fetch failed/.test(error.message)
  );
  // Over the route: a refusal (400) in plain words, never "Something went wrong inside OpenAdStudio" (500).
  const routed = await request('/api/watch', { method: 'POST', headers: authed(), body: { hook: 'h1', cap_usd: 0.1 } });
  assert.equal(routed.status, 400);
  assert.match(routed.json.error, /fal is not connected/);
  assert.equal(fetches, 0);
  rmSync(out, { recursive: true, force: true });
});

test('a run started from the page stops the drafts being cut', async () => {
  const { activeRun } = await import('../server/runs.mjs');
  writeJson(join(studio.creativeDir(), 'plan.json'), plan);
  assert.equal(
    panel.startDrafts('default', {
      hooks: ['h1'],
      cut: (only, signal) => new Promise((done, fail) => signal.addEventListener('abort', () => fail(signal.reason))),
    }),
    true
  );
  // Making the videos with nothing approved: the run starts, then stops on the price. Nothing reaches fal.
  const started = await request('/api/runs', { method: 'POST', headers: authed(), body: { task: 'make-creatives', cap_usd: 0 } });
  assert.equal(started.status, 201);
  assert.equal((await settled()).status, 'stopped');
  for (let tries = 0; tries < 400 && activeRun(); tries += 1) await new Promise((done) => setTimeout(done, 10));
  assert.equal(activeRun(), null);
  assert.equal(fetches, 0);
});
