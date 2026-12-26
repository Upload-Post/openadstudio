// Stage I10: what the fourth real run showed (notes I10). The drafts' file rewritten on a clock and never left saying
// "cutting", the preview's file never missing, fal's sign-in checked on a fake clock, the price of the round window,
// proof on the ad's topic and clean, a how shot about connecting counted as setup, the winning post named, the scene
// box said in numbers, and a run that ends with no answer says why. No network, no fal, no brain.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-i10-test-'));
process.env.OPENADSTUDIO_HOME = dir;
process.env.OPENADSTUDIO_HYPERFRAMES = join(dir, 'no-hyperframes');
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
const realFetch = globalThis.fetch;
globalThis.fetch = async () => {
  throw new Error('No network in tests.');
};
after(() => {
  globalThis.fetch = realFetch;
  rmSync(dir, { recursive: true, force: true });
});

const studio = await import('../server/studio.mjs');
const { checkPlan, isSetup, priceFindings, PRICE } = await import('../server/check.mjs');
const creative = await import('../server/creative.mjs');
const { SAFE_BOX, frameFindings } = await import('../server/scenes.mjs');
const { endedWhy, STOPPED_BY } = await import('../server/runs.mjs');
const chat = await import('../server/chat.mjs');
const { falOAuth } = await import('../server/oauth.mjs');
const { setSecret, deleteSecret, getSecret } = await import('../server/config.mjs');
const { falSignIn } = await import('../server/index.mjs');

const { SAFE, addedWhy, faceOf, keepPaid, normalizePlan, presenterLines, rankProof, roughness, versionKey } = creative;

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const writeJson = (file, value) => {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
};
const waitFor = async (check, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting.');
};

const footage = [{ name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true }];
const rec = (from, to) => ({ kind: 'footage', file: 'demo.mp4', from, to });
const base = (extra = {}) => ({
  language: 'en',
  voice: { name: 'Liam' },
  presenter: { look: 'A woman in her thirties at a desk.', frame: 'waist', close: true },
  hook_visual: { kind: 'presenter' },
  hooks: [{ id: 'h1', say: 'Your top reel, found by Claude in one prompt.', show: 'Your top reel' }],
  beats: [
    { role: 'result', say: 'Claude reads your Instagram numbers: views, saves, shares.', show: 'Views, saves, shares', visual: rec(20, 26) },
    { role: 'how', say: 'Ask Claude in plain English about your reels.', visual: rec(10, 14) },
    { role: 'offer', say: 'Start free at acme.com.', visual: { kind: 'card', title: 'Acme', line: 'Start free', url: 'acme.com' } },
  ],
  caption: 'Try it.',
  landing_url: 'https://acme.com/',
  call_to_action: 'SIGN_UP',
  ...extra,
});
const planOf = (raw) => {
  const out = normalizePlan(raw, footage);
  assert.deepEqual(out.problems, []);
  return out.plan;
};

// ------------------------------------------------------------------ 1, 2: the files the brain waits on

test('the drafts file says idle before an ask, then cutting with seconds_left rewritten on a clock, and stopped when the run ends mid-cut', async () => {
  writeJson(join(studio.creativeDir(), 'plan.json'), base());
  const draft = join(studio.creativeDir(), 'draft');
  let clock = Date.parse('2026-12-10T10:00:00.000Z');
  let open;
  const gate = new Promise((resolve) => (open = resolve));
  const cut = async () => {
    await gate;
  };
  const stop = studio.watchDrafts('default', { cut, now: () => clock, tick: 40 });
  const ready = () => (existsSync(join(draft, 'ready.json')) ? read(join(draft, 'ready.json')) : null);
  try {
    // Before any ask it exists and says what to do (notes I10 2).
    assert.equal(ready().status, 'idle');
    assert.match(ready().wait, /creative\/draft\/ask\.json/);
    writeJson(join(draft, 'ask.json'), { round: 1, hooks: ['h1'] });
    const first = await waitFor(() => ready()?.status === 'cutting' && ready());
    const expected = studio.DRAFT_TIME.perVersion + studio.DRAFT_TIME.extra;
    assert.equal(first.seconds_left, expected);
    assert.equal(first.checked_at, '2026-12-10T10:00:00.000Z');
    // Time passes on the fake clock: the file is written again with what is left, past zero too (notes I10 1).
    clock += (expected + 30) * 1000;
    const later = await waitFor(() => ready()?.seconds_left === -30 && ready());
    assert.equal(later.status, 'cutting');
    assert.equal(later.checked_at, new Date(clock).toISOString());
    assert.match(later.wait, /about 0 s left/);
    assert.match(later.wait, /seconds_left is above -60/);
  } finally {
    stop();
    open();
  }
  // The run ended mid-cut: never left saying "cutting".
  const stopped = ready();
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.round, 1);
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(ready().status, 'stopped', 'the clock is stopped too');
  rmSync(draft, { recursive: true, force: true });
});

test('a round cut in time ends on done, and the clock stops with it', async () => {
  writeJson(join(studio.creativeDir(), 'plan.json'), base());
  const draft = join(studio.creativeDir(), 'draft');
  const cut = async (hooks) => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    for (const hook of hooks) writeJson(join(draft, `${hook}.json`), { hook, seconds: 20, version_hash: `v-${hook}` });
  };
  const stop = studio.watchDrafts('default', { cut, tick: 20 });
  const ready = () => (existsSync(join(draft, 'ready.json')) ? read(join(draft, 'ready.json')) : null);
  try {
    writeJson(join(draft, 'ask.json'), { round: 1, hooks: ['h1'] });
    const done = await waitFor(() => ready()?.status === 'done' && ready());
    assert.equal(done.seconds_left, undefined);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(ready().status, 'done', 'not rewritten to cutting after it was done');
  } finally {
    stop();
  }
  assert.equal(ready().status, 'done', 'a run that ends after the round leaves its answer');
  rmSync(draft, { recursive: true, force: true });
});

test('the preview file exists from the start of a run, says drawing while it draws and done after (notes I10 2)', async () => {
  const preview = join(studio.creativeDir(), 'preview', 'ready.json');
  mkdirSync(studio.creativeDir(), { recursive: true });
  writeFileSync(join(studio.creativeDir(), 'plan.json'), '{ "hooks": [');
  const stop = studio.watchPlan('default');
  try {
    assert.equal(read(preview).status, 'idle');
    assert.match(read(preview).wait, /Every time you save creative\/plan\.json/);
    await studio.previewPlan('default');
    const done = read(preview);
    assert.equal(done.status, 'done');
    assert.match(done.problems[0], /not a valid JSON document/);
  } finally {
    stop();
  }
  assert.deepEqual(studio.PREVIEW_DRAWING.status, 'drawing');
  assert.match(studio.PREVIEW_DRAWING.wait, /Read this file again/);
});

// ------------------------------------------------------------------ 3: fal's sign-in on a fake clock

const falToken = (n, seconds = 3600) => ({ access_token: `fal_A${n}`, refresh_token: `fal_R${n}`, token_type: 'Bearer', expires_in: seconds });
const storeFal = (fields) => setSecret('fal_oauth', JSON.stringify({ token: 'https://fal.example/token', client_id: 'c1', ...fields }));
const tokenServer = (answer) => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push(String(url));
    const [status, body] = answer();
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  return { fetchImpl, calls };
};

test('fal’s sign-in is ready only while its token holds: near its end it is renewed at once, and one that cannot be is said', async () => {
  const now = Date.parse('2026-12-10T10:00:00.000Z');
  assert.deepEqual(await falOAuth.health({ now: () => now }), { connected: false });

  // An hour left: ready, and nothing is asked of fal.
  storeFal({ access_token: 'fal_A0', refresh_token: 'fal_R0', expires_at: now + 3600_000, issued_at: now });
  const idle = tokenServer(() => [200, falToken(1)]);
  assert.equal((await falOAuth.health({ now: () => now, fetchImpl: idle.fetchImpl })).ok, true);
  assert.equal(idle.calls.length, 0);

  // Four minutes left: renewed now, before the page says it is ready.
  const renew = tokenServer(() => [200, falToken(1)]);
  const soon = now + 3600_000 - 4 * 60_000;
  const renewed = await falOAuth.health({ now: () => soon, fetchImpl: renew.fetchImpl });
  assert.deepEqual([renewed.ok, renewed.renewed, renew.calls.length], [true, true, 1]);
  assert.equal(JSON.parse(getSecret('fal_oauth').value).access_token, 'fal_A1');
  assert.equal(JSON.parse(getSecret('fal_oauth').value).expires_at, soon + 3600_000);

  // Expired, and fal cannot be reached: not ready, and not asked again for a minute.
  storeFal({ access_token: 'fal_A2', refresh_token: 'fal_R2', expires_at: now - 6 * 60_000, issued_at: now - 66 * 60_000 });
  const down = tokenServer(() => [503, {}]);
  const failed = await falOAuth.health({ now: () => now, fetchImpl: down.fetchImpl });
  assert.deepEqual([failed.connected, failed.ok, failed.expired], [true, false, true]);
  await falOAuth.health({ now: () => now + 30_000, fetchImpl: down.fetchImpl });
  assert.equal(down.calls.length, 1, 'a failed renewal is not asked again at once');
  await falOAuth.health({ now: () => now + 61_000, fetchImpl: down.fetchImpl });
  assert.equal(down.calls.length, 2);

  // fal did not answer the renewal: the sign-in holds, and the page says to try again, not to sign in (review of I10).
  assert.deepEqual(falSignIn(failed), { connected: false, method: 'oauth', expired: true, retry: true, problem: 'fal could not renew the sign-in just now. Try again in a minute.', error: failed.error });
  assert.equal(falSignIn({ connected: true, ok: true, expires_at: now }, { email: 'a@b.c' }).connected, true);
  // A token that still holds works, whatever its renewal said: fal.mjs renews it on every call.
  storeFal({ access_token: 'fal_A3', refresh_token: 'fal_R3', expires_at: now + 2 * 60_000, issued_at: now - 58 * 60_000 });
  const holding = await falOAuth.health({ now: () => now, fetchImpl: tokenServer(() => [500, {}]).fetchImpl });
  assert.deepEqual([holding.connected, holding.ok, holding.expired], [true, false, false]);
  assert.equal(falSignIn(holding).connected, true);

  // A grant fal no longer knows (401): forgotten, and said to be signed out.
  const gone = tokenServer(() => [401, { error: 'invalid_grant' }]);
  storeFal({ access_token: 'fal_A4', refresh_token: 'fal_R4', expires_at: now - 60_000, issued_at: now - 3660_000 });
  const lost = await falOAuth.health({ now: () => now + 200_000, fetchImpl: gone.fetchImpl });
  assert.deepEqual([lost.connected, lost.expired], [false, true]);
  assert.equal(falSignIn(lost).problem, 'Sign in to fal again.');
  assert.equal(falOAuth.connected(), false);
  deleteSecret('fal_oauth');
});

test('a paid make with an expired fal sign-in and no key is refused before it starts; a free cut is not', async () => {
  const tasks = await import('../server/tasks.mjs');
  // A plan that needs no footage on disk: a generated picture and the close.
  writeJson(join(studio.creativeDir(), 'plan.json'), { ...base(), beats: [{ role: 'result', say: 'Your numbers, read for you.', visual: { kind: 'image', prompt: 'A person at a desk in a bright room.' } }, base().beats[2]] });
  storeFal({ access_token: 'fal_A9', refresh_token: 'fal_R9', expires_at: Date.now() - 60_000, issued_at: Date.now() - 3660_000 });
  const ready = tasks.TASKS['make-creatives'].ready;
  // fal cannot be reached (no network in tests): try again in a minute, the sign-in is not lost.
  assert.match(await ready({}, { cap: 1.5 }), /could not renew its sign-in just now.*Try again in a minute/);
  assert.notEqual(await ready({}, { cap: 0 }), (await ready({}, { cap: 1.5 })));
  // fal says the grant is gone: sign in again.
  storeFal({ access_token: 'fal_A8', refresh_token: 'fal_R8', expires_at: Date.now() - 120_000, issued_at: Date.now() - 3720_000 });
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 401 });
  try {
    assert.match(await ready({}, { cap: 1.5 }), /^Sign in to fal again/);
  } finally {
    globalThis.fetch = async () => {
      throw new Error('No network in tests.');
    };
  }
  storeFal({ access_token: 'fal_A9', refresh_token: 'fal_R9', expires_at: Date.now() - 60_000, issued_at: Date.now() - 3660_000 });
  // With a key stored, fal is reached with the key (fal.mjs): nothing to refuse.
  setSecret('fal_api_key', 'key-123');
  assert.doesNotMatch(String(await ready({}, { cap: 1.5 })), /Sign in to fal/);
  deleteSecret('fal_api_key');
  deleteSecret('fal_oauth');
});

// ------------------------------------------------------------------ 4: the price of the round window

test('the round window may sit over one shot: one clip, the plan keeps it only with a person and a recording', () => {
  const raw = base();
  raw.beats[0].corner = true;
  raw.beats[2].corner = true; // a card: no window there
  const plan = planOf(raw);
  assert.equal(plan.beats[0].corner, true);
  assert.equal(plan.beats[2].corner, undefined);
  assert.equal(faceOf(plan, plan.beats[0]), 'corner');
  assert.equal(faceOf(plan, plan.beats[1]), null);
  assert.deepEqual(presenterLines(plan).map((line) => line.id), ['h1', plan.beats[0].id, plan.beats[2].id]);
  // With nobody on camera it is dropped.
  assert.equal(planOf({ ...raw, presenter: null, hook_visual: rec(0, 4) }).beats[0].corner, undefined);
  // A plan without it keeps its fingerprint; with it, the version changes.
  const plain = planOf(base());
  assert.equal(versionKey(plain, 'h1'), versionKey(planOf(base()), 'h1'));
  assert.notEqual(versionKey(plan, 'h1'), versionKey(plain, 'h1'));
  // Only where it is seen (review of I10): a version said over the recording, a shot with no line, or a window that is
  // already over every shot keep their fingerprint.
  const two = { ...base(), hooks: [...base().hooks, { id: 'h2', say: 'One prompt reads your reels.', over: 'b1' }] };
  const one = (change) => {
    const raw = structuredClone(two);
    change(raw);
    return planOf(raw);
  };
  const without = one(() => {});
  assert.equal(versionKey(one((raw) => (raw.beats[0].corner = true)), 'h2'), versionKey(without, 'h2'));
  // A shot with no line (the plan as the cut reads it) shows no person.
  const silent = { ...without, beats: without.beats.map((beat, index) => (index === 1 ? { ...beat, say: '' } : beat)) };
  assert.equal(versionKey({ ...silent, beats: silent.beats.map((beat, index) => (index === 1 ? { ...beat, corner: true } : beat)) }, 'h1'), versionKey(silent, 'h1'));
  const everywhere = one((raw) => ((raw.presenter.corner = true), (raw.chosen = { corner: true })));
  assert.equal(versionKey(one((raw) => ((raw.presenter.corner = true), (raw.chosen = { corner: true }), (raw.beats[0].corner = true))), 'h1'), versionKey(everywhere, 'h1'));
  // One the owner did not choose is not drawn (notes I11 4): the version keeps the fingerprint it has without it.
  assert.equal(versionKey(one((raw) => (raw.presenter.corner = true)), 'h1'), versionKey(without, 'h1'));
});

test('a change without the owner’s words may take a window away, never add one', () => {
  const before = planOf(base());
  const added = structuredClone(before);
  added.beats[1].corner = true;
  assert.equal(keepPaid(added, before).beats[1].corner, undefined);
  assert.equal(keepPaid(added, before, { owner: true }).beats[1].corner, true);
  const had = structuredClone(before);
  had.beats[0].corner = true;
  const removed = structuredClone(before);
  assert.equal(keepPaid(removed, had).beats[0].corner, undefined);
  // The window over every shot moved to one shot only takes windows away: it stays (review of I10).
  const all = planOf({ ...base(), presenter: { ...base().presenter, corner: true } });
  // The owner's window (chosen on the page, notes I11 4): only a window drawn over every shot covers each shot.
  const narrowed = structuredClone({ ...all, chosen: { corner: true } });
  narrowed.presenter.corner = false;
  narrowed.beats[1].corner = true;
  const kept = keepPaid(narrowed, { ...all, chosen: { corner: true } });
  assert.deepEqual([kept.presenter.corner, kept.beats[1].corner], [false, true]);
  // Turned off with no window left, the window over every shot stays off (notes I11 4: off unless asked), unless the
  // owner chose it on the page: then it is put back.
  const off = structuredClone(all);
  off.presenter.corner = false;
  assert.equal(keepPaid(off, all).presenter.corner, false);
  const chosen = { ...structuredClone(all), chosen: { corner: true } };
  assert.equal(keepPaid({ ...off, chosen: undefined }, chosen).presenter.corner, true);
  assert.deepEqual(keepPaid({ ...off, chosen: undefined }, chosen).chosen, { corner: true });
});

test('a version far dearer than the others, or over $1, is named with what makes it dear', () => {
  const plan = planOf({ ...base(), hooks: [{ id: 'h1', say: 'Your top reel, found by Claude.', show: 'Your top reel' }, { id: 'h2', say: 'One prompt reads your reels.', show: 'One prompt', style: 'card' }] });
  const clip = (face, usd) => ({ kind: 'presenter', face, usd });
  const priced = {
    h1: { usd: 1.22, items: [clip('full', 0.29), clip('corner', 0.27), clip('corner', 0.27), clip('corner', 0.26), { kind: 'voice', usd: 0.13 }] },
    h2: { usd: 0.42, items: [clip('full', 0.29), { kind: 'voice', usd: 0.13 }] },
  };
  const found = priceFindings(plan, priced);
  assert.equal(found.length, 1);
  // Over $1 with no word in the notes it is the planner's to fix (notes I11 4); far dearer alone is a warning.
  assert.deepEqual([found[0].id, found[0].level, found[0].shot], ['price', 'fail', 'h1']);
  assert.match(found[0].what, /Version 1 costs about \$1\.22 to make from nothing, the music aside, more than 2 times the \$0\.42 of the cheapest version with the person: 3 clips of the person in the round window \(\$0\.80\) and 1 clip of the person on camera \(\$0\.29\)/);
  assert.match(found[0].fix, /"corner": true` on those shots/);
  assert.match(found[0].fix, /say in notes what this version costs and why/);
  const told = { ...plan, notes: ['Version 1 costs about $1.22: the person in the round window on three shots, which the owner wants.'] };
  assert.equal(priceFindings(told, priced)[0].level, 'warn');
  // Close to each other and under $1: nothing to say.
  assert.deepEqual(priceFindings(plan, { h1: { usd: 0.6, items: [] }, h2: { usd: 0.42, items: [] } }), []);
  // Alone over $1.
  assert.match(priceFindings(plan, { h1: { usd: 1.1, items: [clip('full', 1)] }, h2: { usd: 0.9, items: [clip('full', 0.8)] } })[0].what, /over \$1\.00: 1 clip of the person on camera/);
  assert.deepEqual(PRICE, { ratio: 2, most: 1, step: 0.25 });
});

test('the price check leaves out the music, what is paid, a version with nobody in it and the usual faces (review of I10)', () => {
  const plan = planOf({ ...base(), hooks: [{ id: 'h1', say: 'Your top reel, found by Claude.', show: 'Your top reel' }, { id: 'h2', say: 'One prompt reads your reels.', over: 'b1' }] });
  const line = (id, usd, face = 'full') => ({ kind: 'presenter', line: id, face, usd });
  const close = plan.beats.at(-1).id;
  // The owner's plan: every version paid for. Nothing to say, however dear it was.
  assert.deepEqual(priceFindings(plan, { h1: { usd: 1.3, due: 0, items: [line('h1', 0.6), line(close, 0.7)] }, h2: { usd: 0.02, due: 0, items: [] } }), []);
  // A version said over the recording with nobody in it does not make the one with the person look dear.
  assert.deepEqual(priceFindings(plan, { h1: { usd: 0.6, due: 0.6, items: [line('h1', 0.3), line(close, 0.3)] }, h2: { usd: 0.02, due: 0.02, items: [{ kind: 'voice', usd: 0.02 }] } }), []);
  // Over $1 on its opening and close alone: never told to take them off camera, and what is left to pay is said.
  const [dear] = priceFindings(plan, { h1: { usd: 1.2, due: 0.6, items: [line('h1', 0.6), line(close, 0.6)] }, h2: { usd: 0.02, items: [] } });
  assert.match(dear.what, /to make from nothing, the music aside \(\$0\.60 of it still to pay\), over \$1\.00: 2 clips of the person on camera \(\$1\.20\)/);
  assert.doesNotMatch(dear.fix, /over the recording/);
  assert.match(dear.fix, /short/);
  // A face in the middle of the ad is what the fix points at.
  const [middle] = priceFindings(plan, { h1: { usd: 1.2, items: [line('h1', 0.3), line(plan.beats[0].id, 0.6), line(close, 0.3)] }, h2: { usd: 0.02, items: [] } });
  assert.match(middle.fix, /lines in the middle of the ad over the recording/);
  // The music is not in a version's price: one track serves every version.
  writeJson(join(studio.creativeDir(), 'plan.json'), { ...base(), music: { prompt: 'Warm lo-fi beat.' } });
  const priced = studio.versionPrices(studio.readPlan().plan);
  assert.ok(Object.values(priced).every((one) => one.items.every((item) => item.kind !== 'music') && one.due === one.usd), JSON.stringify(priced));
});

test('the chat says what a change adds, piece by piece, the dearest first', () => {
  const before = [{ key: 'v1', kind: 'voice', usd: 0.02 }];
  const after = [...before, { key: 'p1', kind: 'presenter', usd: 0.3 }, { key: 'p2', kind: 'presenter', usd: 0.3 }, { key: 'v2', kind: 'voice', usd: 0.02 }];
  assert.equal(addedWhy(before, after), '2 more clips of the person and 1 more voice take');
  assert.equal(addedWhy(after, after), null);
  // Net of what the change made unneeded, as addedCost counts the money (review of I10).
  const was = [1, 2, 3].map((n) => ({ key: `p${n}`, kind: 'presenter', hook: 'h2', usd: 0.25 }));
  const now = [0.25, 0.25, 0.3].map((usd, n) => ({ key: `q${n}`, kind: 'presenter', hook: 'h2', usd }));
  assert.equal(creative.addedCost(was, now), 0.05);
  assert.equal(addedWhy(was, now), 'longer clips of the person');
  assert.equal(addedWhy([{ key: 'a', kind: 'presenter', usd: 0.24 }, { key: 'v', kind: 'voice', usd: 0.005 }], [{ key: 'b', kind: 'presenter', usd: 0.25 }, { key: 'w', kind: 'voice', usd: 0.006 }]), 'a longer clip of the person');
  chat.startChat('default', { text: 'Here is the plan.' });
  chat.addOwner('default', { text: 'Put me in the corner.' });
  chat.addReply('default', { text: 'Done.', due_usd: 0.6, due_why: addedWhy(before, after), owner: true });
  assert.equal(chat.readChat().messages.at(-1).due_why, '2 more clips of the person and 1 more voice take');
});

// ------------------------------------------------------------------ 5: proof about what the ad shows

const SITE = { landing_url: 'https://acme.com/' };
const review = (text, author, url) => ({ type: 'review', text, author, source_url: url });

test('within a rank the quote about what the ad shows comes first, then the clean one; one about something else is marked', () => {
  const plan = planOf(base());
  const names = ['Acme'];
  const topic = creative.adTopic(plan, names);
  assert.deepEqual(creative.adTopicWords(plan, names), ['top', 'reel', 'claude', 'prompt']);
  assert.ok(topic.has('instagram') && topic.has('reel'), [...topic].join(' '));
  const tiktok = review('I recommend use acme.com for upload to tiktok it’s so easy', 'Anime_Lovers', 'https://community.make.com/t/1');
  const reels = review('Claude finally reads my Instagram numbers for me.', 'Rosa Diaz', 'https://community.make.com/t/2');
  const ranked = rankProof([tiktok, reels], { ...SITE, sites: ['https://acme.com/'], names, topic });
  assert.deepEqual(ranked.map((entry) => entry.author), ['Rosa Diaz', 'Anime_Lovers']);
  assert.deepEqual(ranked.map((entry) => entry.off_topic), [false, true]);
  // Two of one rank and topic: the one without slips first.
  const rough = review('i love it it posts my reels', 'Sam Roe', 'https://community.make.com/t/3');
  const clean = review('It posts my reels on time, every time.', 'Ana Ruiz', 'https://community.make.com/t/4');
  assert.deepEqual(rankProof([rough, clean], { sites: ['https://acme.com/'], names, topic }).map((entry) => entry.author), ['Ana Ruiz', 'Sam Roe']);
  assert.equal(roughness('It posts my reels on time, every time.'), 0);
  assert.ok(roughness('I recommend use acme.com for upload to tiktok it’s so easy') >= 3);
  // An ad of a few words is not judged: no topic, no off_topic.
  assert.equal(rankProof([tiktok], { names, topic: new Set(['reel']) })[0].off_topic, undefined);
});

test('a short quote of common words is not off the topic, word forms meet, and the fit to the card comes before slips (review of I10)', () => {
  const plan = planOf({ ...base(), hooks: [{ id: 'h1', say: 'Schedule your Instagram reels and see the saves they get.', show: 'Your saves' }] });
  const names = ['Acme'];
  const topic = creative.adTopic(plan, names);
  assert.equal(creative.offTopic('it was working within 5 minutes.', topic, names), false, 'too little of its own to judge');
  assert.equal(creative.offTopic('Scheduling everything took me minutes, a real lifesaver.', topic, names), false, 'scheduling meets schedule');
  assert.deepEqual(creative.sharedTerms('It saved my posts.', creative.topicTerms('saves'), names).length, 1);
  assert.equal(creative.offTopic('I recommend use acme.com for upload to tiktok it’s so easy', topic, names), true, 'names a platform the ad does not');
  assert.equal(creative.offTopic('Great invoicing, payroll and bookkeeping in one place.', topic, names), true, 'three terms of its own, none of the ad’s');
  assert.ok(!creative.topicTerms('Ask Claude what did best.').has('did') && !creative.topicTerms('Ask Claude what did best.').has('ask'));
  // Equally on the topic: the one that fits a card (6 to 24 words) before a cleaner one that does not.
  const shortOne = review('Love it', 'Bo Li', 'https://community.make.com/t/5');
  const fits = review('it was working within 5 minutes and posting my reels', 'Oscar', 'https://community.make.com/t/6');
  assert.deepEqual(rankProof([shortOne, fits], { sites: ['https://acme.com/'], names, topic }).map((entry) => entry.author), ['Oscar', 'Bo Li']);
  // Slips: "i.e." and a handle are not slips.
  assert.equal(roughness('Works great for small teams, i.e. ours.'), 0);
  assert.equal(roughness('Great for @instagram posts.'), 0);
});

test('a proof shot quoting a review of another feature is flagged, and the closer one named', () => {
  const tiktok = review('I recommend use acme.com for upload to tiktok it’s so easy', 'Anime_Lovers', 'https://community.make.com/t/1');
  const reels = review('Claude finally reads my Instagram numbers for me.', 'Rosa Diaz', 'https://community.make.com/t/2');
  const raw = base();
  raw.beats.splice(2, 0, { role: 'proof', say: 'People love it.', visual: { kind: 'proof', quote: 'I recommend use acme.com for upload to tiktok it’s so easy', by: 'Anime_Lovers', source: 'community.make.com, Jan 2025' } });
  const plan = { ...planOf(raw), ...SITE };
  const business = { name: 'Acme', proof: [tiktok, reels] };
  const off = checkPlan(plan, { footage, business }).find((finding) => finding.id === 'proof-off-topic');
  assert.ok(off);
  assert.match(off.what, /says nothing about what the ad shows/);
  assert.match(off.fix, /Quote “Claude finally reads my Instagram numbers for me\.” by Rosa Diaz instead/);
  // With only the off-topic review on file: leave it out, prove with the recording.
  const alone = checkPlan(plan, { footage, business: { name: 'Acme', proof: [tiktok] } }).find((finding) => finding.id === 'proof-off-topic');
  assert.match(alone.fix, /recording’s own figure/);
  // And an ad with no proof shot is never told to quote it.
  const bare = { ...planOf(base()), ...SITE };
  assert.equal(checkPlan(bare, { footage, business: { name: 'Acme', proof: [tiktok] } }).find((finding) => finding.id === 'no-proof'), undefined);
  assert.match(checkPlan(bare, { footage, business }).find((finding) => finding.id === 'no-proof').what, /Rosa Diaz/);
});

// ------------------------------------------------------------------ 6: a how shot about connecting is setup

test('a how shot is setup when its words or its screen are about connecting, an address, approving or permissions', () => {
  assert.equal(isSetup({ role: 'how', say: 'Claude gets its tools: profile analytics and audience insights.' }), true);
  assert.equal(isSetup({ role: 'how', say: 'Paste the server URL and approve it.' }), true);
  assert.equal(isSetup({ role: 'how', say: 'Ask Claude about your reels in plain English.' }), false);
  // The words say nothing, the screen does (notes I10 6: the tool permissions screen of the fourth run).
  const shot = { role: 'how', say: 'Profile analytics and audience insights.', visual: rec(11, 14.7) };
  const moments = { 'demo.mp4': [{ at: 12, lines: ['Sign in to Upload-Post once and Claude gets its tools', 'Tool permissions'] }] };
  assert.equal(isSetup(shot, moments), true);
  assert.equal(isSetup({ ...shot, role: 'result' }, moments), false, 'a result never is');
  assert.equal(isSetup(shot, { 'demo.mp4': [{ at: 12, lines: ['Your best post had 41 saves'] }] }), false);
});

// ------------------------------------------------------------------ 7: name the winning post

test('an ad that promises which post did best names it, as the recording does', async () => {
  const plan = planOf(base());
  const readings = { 'demo.mp4': ['Your best Instagram post in the last 30 days was the Oct 8 reel', 'It had 1,922 views'] };
  const unnamed = checkPlan(plan, { footage, readings }).find((finding) => finding.id === 'post-unnamed');
  assert.ok(unnamed);
  assert.equal(unnamed.shot, 'h1');
  assert.match(unnamed.what, /promises which post did best \(“Your top reel, found by Claude in one prompt\.”\)/);
  assert.doesNotMatch(unnamed.what, /your top reel/, 'never words the plan does not say (review of I10)');
  assert.match(unnamed.fix, /“your Oct 8 reel”/);
  // Named by its date in a later line: nothing to say.
  const named = structuredClone(plan);
  named.beats[0].say = 'Your Oct 8 reel won: 41 saves.';
  assert.equal(checkPlan(named, { footage, readings }).find((finding) => finding.id === 'post-unnamed'), undefined);
  // Spanish dates count too, and an ad about something else is let be.
  const es = structuredClone(plan);
  es.beats[0].say = 'Tu reel del 8 de octubre ganó.';
  assert.equal(checkPlan(es, { footage }).find((finding) => finding.id === 'post-unnamed'), undefined);
  const other = planOf({ ...base(), hooks: [{ id: 'h1', say: 'Claude reads your Instagram numbers.', show: 'Your numbers' }] });
  assert.equal(checkPlan(other, { footage }).find((finding) => finding.id === 'post-unnamed'), undefined);
  // Openings about posting or scheduling the best videos are not about which post did best (review of I10).
  const { WHICH_POST } = await import('../server/check.mjs');
  for (const line of ['Post your best videos to ten platforms at once.', 'Schedule your top TikToks in one click.', 'Turn your best reels into shorts.', 'Qué publicaciones programar esta semana', 'Mejor vídeo, más alcance']) assert.equal(WHICH_POST.test(line), false, line);
  for (const line of ['Ask Claude which of your Instagram posts did best.', 'Your best Instagram post, found by Claude in one question.', 'Qué vídeo funcionó mejor este mes', 'Tu mejor reel, encontrado por Claude', 'Which reel got the most saves?']) assert.equal(WHICH_POST.test(line), true, line);
  // Without a reading, the fix says how to name it.
  assert.match(checkPlan(plan, { footage }).find((finding) => finding.id === 'post-unnamed').fix, /by its date or its title/);
});

// ------------------------------------------------------------------ 8: the scene box in numbers

test('a scene line outside the clear area is told the box, and by how much it is out', () => {
  assert.equal(SAFE_BOX, `x ${SAFE.left} to ${SAFE.right}, y ${SAFE.top} to ${SAFE.bottom}`);
  const [finding] = frameFindings([{ at: 0, lines: [{ x: 90, y: 409, w: 698, h: 45, letters: 40 }], room: [], drawn: [] }]);
  assert.equal(finding.code, 'outside');
  assert.match(finding.what, /every line must sit inside x 120 to 960, y 269 to 1480: it starts 30 px left of x 120$/);
  const guide = readFileSync(new URL('../agent/guides/scenes.md', import.meta.url), 'utf8');
  assert.match(guide, /left: 136px; top: 360px; width: 808px; height: 1120px/);
  // The example box keeps to the look's margin and clears the AI line (review of I10: it started on it).
  assert.ok(136 >= SAFE.left && 136 + 808 <= SAFE.right && 360 + 1120 <= SAFE.bottom && 360 > creative.LOOK.notice.capTop + 2 * creative.LOOK.type.notice.pitch);
});

// ------------------------------------------------------------------ 9: a run with no answer says why

test('a brain run that ends with no answer says why: stopped and by whom, the session gone, or an error with no words', () => {
  const run = { task: 'revise-creatives', started_at: new Date(Date.now() - 3000).toISOString() };
  const engine = { name: 'Claude Code' };
  assert.equal(endedWhy({ cancelled: true, stoppedBy: 'page' }, run, engine), 'You stopped it before Claude answered.');
  assert.equal(endedWhy({ cancelled: true, stoppedBy: 'server' }, run, engine), 'OpenAdStudio was closed before Claude answered.');
  assert.match(endedWhy({ stderr: 'Error: No conversation found with session ID: abc' }, run, engine), /could not be resumed/);
  assert.match(endedWhy({ result: { ok: false, text: '' } }, run, engine), /^Claude Code ended with an error and no words, after 3 s\.$/);
  assert.equal(endedWhy({ result: { ok: false, text: 'Credit balance is too low' } }, run, engine), 'Claude Code said: Credit balance is too low');
  assert.equal(endedWhy({ result: { ok: true, text: 'Done.' } }, run, engine), null);
  assert.deepEqual(Object.keys(STOPPED_BY), ['page', 'agent', 'server']);

  // The chat keeps why beside the unanswered message, and the page shows it.
  chat.startChat('default', { text: 'Here is the plan.' });
  chat.addOwner('default', { text: 'Shorter, please.' });
  chat.markUnanswered('default', { why: 'Claude Code ended with an error and no words, after 3 s.' });
  const last = chat.readChat().messages.at(-1);
  assert.deepEqual([last.answered, last.why], [false, 'Claude Code ended with an error and no words, after 3 s.']);
  assert.equal(chat.normalizeChat({ messages: [{ from: 'owner', text: 'Hi', why: 'stray' }] }).messages[0].why, undefined, 'only on an unanswered message');
  const page = readFileSync(new URL('../web/views/create.js', import.meta.url), 'utf8');
  assert.match(page, /No answer came\.\$\{message\.why/);
});

test('a make stopped because OpenAdStudio closed says so, not the Stop button (review of I10)', async () => {
  const runs = await import('../server/runs.mjs');
  const { TASKS } = await import('../server/tasks.mjs');
  TASKS['test-worker'] = {
    title: 'Test',
    ready: () => null,
    worker: ({ signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('Stopped.')))),
  };
  try {
    const run = await runs.startRun({ task: 'test-worker' });
    runs.stopActiveRun();
    const ended = await waitFor(() => {
      const got = runs.getRun(run.id);
      return got && got.run.status !== 'running' ? got : null;
    });
    assert.deepEqual([ended.run.status, ended.run.stopped_by], ['cancelled', 'server']);
    assert.equal(ended.events.findLast((event) => event.kind === 'end').stopped_by, 'server');
  } finally {
    delete TASKS['test-worker'];
  }
});

test('the planner is told the price of the owner’s own presenter model (review of I10)', async () => {
  const tasks = await import('../server/tasks.mjs');
  writeJson(join(studio.creativeDir(), 'plan.json'), { ...base(), presenter: { ...base().presenter, model: 'h3-max' } });
  const chosen = creative.PRESENTER_MODELS.find((model) => model.id === 'h3-max');
  assert.notEqual(chosen.usd_per_second, creative.presenterModel({ presenter: { look: 'new' } }).usd_per_second);
  // The one plan that may have a presenter is the one built on the owner's own video.
  const prompt = tasks.renderPrompt('plan-creatives', { workspace: { business: { name: 'Acme' } }, options: { from: 'video', video: 'my-demo.mp4' } });
  assert.ok(prompt.includes(`a clip of the person costs about $${Math.round(chosen.usd_per_second * 1000) / 1000} a second`), prompt.match(/clip of the person costs.{0,40}/)?.[0]);
});

test('the prompts teach the clock, the corner price, the post name and the proof topic', async () => {
  const checking = readFileSync(new URL('../agent/guides/checking.md', import.meta.url), 'utf8');
  assert.match(checking, /Keep reading while `seconds_left` is above -60/);
  assert.match(checking, /`"idle"` before your first save, `"drawing"`/);
  assert.doesNotMatch(checking, /expected_by/);
  const planning = readFileSync(new URL('../agent/tasks/plan-creatives.md', import.meta.url), 'utf8');
  assert.match(planning, /\{\{clip_price\}\}/);
  // I11 4: one short shot at most, its price in the notes.
  assert.match(planning, /you may put `"corner": true` on that one shot, at most 3\.5 s long, and say in `notes` what it costs/);
  assert.match(planning, /"your Oct 8 reel"/);
  assert.match(planning, /The closest to the promise/);
  const revising = readFileSync(new URL('../agent/tasks/revise-creatives.md', import.meta.url), 'utf8');
  assert.match(revising, /The person's window costs a clip a line/);
  const tasks = await import('../server/tasks.mjs');
  mkdirSync(studio.creativeDir(), { recursive: true });
  const prompt = tasks.renderPrompt('plan-creatives', { workspace: { business: { name: 'Acme' } }, options: { from: 'video', video: 'my-demo.mp4' } });
  assert.match(prompt, /The person's clips are the dearest piece of the ad: a clip of the person costs about \$/);
  assert.doesNotMatch(prompt, /\{\{/);
  // The writer of filmed scenes is taught the same clock, and the price of what its plan pays for.
  const filming = tasks.renderPrompt('plan-creatives', { workspace: { business: { name: 'Acme' } } });
  assert.match(filming, /Keep reading while `seconds_left` is above -60/);
  assert.match(filming, /`"idle"` before your first save, `"drawing"`/);
  assert.match(filming, /Only the filming is paid, and every second is paid twice[^\n]*about \$0\.16 for each second of film/);
  assert.doesNotMatch(filming, /\{\{/);
});
