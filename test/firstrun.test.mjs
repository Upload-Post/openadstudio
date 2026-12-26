// Stage I6: what the first real paid run of 10 Dec 2026 showed (notes I6). fal's refusals read and asked again under
// a new name, every piece fal finished kept, the watcher's bound, the take timing the draft shares with the cut, the
// opening kept unless asked, the label and quote of the look, and the plan checks of the judge's complaints.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-firstrun-test-'));
process.env.OPENADSTUDIO_HOME = dir;
process.env.OPENADSTUDIO_HYPERFRAMES = join(dir, 'no-hyperframes');
delete process.env.FAL_KEY;
after(() => rmSync(dir, { recursive: true, force: true }));

const { PATIENCE, runAttempts, submissionKey, withFal } = await import('../server/fal.mjs');
const { plainToolError } = await import('../server/mcp-client.mjs');
const { keepAll } = await import('../server/studio.mjs');
const { ASK, WATCH, watchBound } = await import('../server/watch.mjs');
const creative = await import('../server/creative.mjs');
const { checkPlan } = await import('../server/check.mjs');

const { PACE, asksOpening, buildTimeline, draftTakes, evenWords, guessSeconds, keepPaid, normalizePlan, quoteFirstLine, spokenCount, textWidth } = creative;

// ------------------------------------------------------------------- fal

test('a piece is named by its storage key, and from the second attempt on by the attempt too', () => {
  assert.equal(submissionKey('abc'), 'openads-abc');
  assert.equal(submissionKey('abc', 0), 'openads-abc');
  assert.equal(submissionKey('abc', 2), 'openads-abc-a2');
  assert.equal(submissionKey('abc', -1), 'openads-abc');
});

test('a request fal has seen before is asked again under the next attempt, and the attempt is kept', async () => {
  const asked = [];
  const fal = {
    async run(requests) {
      asked.push(requests.map((request) => request.key));
      return requests.map((request) => (request.key === 'openads-v1' ? { ok: false, error: 'seen', seen: true } : { ok: true, result: { key: request.key } }));
    },
  };
  const attempts = { v2: 1 };
  const told = [];
  const out = await runAttempts(fal, [{ endpoint: 'e', input: {}, store: 'v1' }, { endpoint: 'e', input: {}, store: 'v2' }], { attempts, onAttempt: (store, attempt) => told.push([store, attempt]) });
  assert.deepEqual(asked, [['openads-v1', 'openads-v2-a1'], ['openads-v1-a1']]);
  assert.deepEqual(out, [{ ok: true, result: { key: 'openads-v1-a1' } }, { ok: true, result: { key: 'openads-v2-a1' } }]);
  assert.deepEqual(told, [['v1', 1]]);
  assert.deepEqual(attempts, { v1: 1, v2: 1 });

  // A request seen every time is given up after `tries`, with fal's answer.
  const always = { run: async (requests) => requests.map(() => ({ ok: false, error: 'seen', seen: true })) };
  const given = await runAttempts(always, [{ endpoint: 'e', input: {}, store: 'x' }], { tries: 2 });
  assert.deepEqual(given, [{ ok: false, error: 'seen', seen: true }]);
});

test('a piece fal may have taken without a word is not paid again on its own', async () => {
  // The first asking is cut off right as it is sent: fal has it, and nobody heard.
  const taken = new Set();
  const asked = [];
  let line = false;
  const fal = {
    async run(requests, { onSend, onHeard, onAccept }) {
      asked.push(requests.map((request) => request.key));
      requests.forEach((_, index) => onSend(index));
      const seen = requests.map((request) => taken.has(request.key));
      requests.forEach((request) => taken.add(request.key));
      if (!line) throw new Error('fetch failed');
      requests.forEach((request, index) => seen[index] || onAccept(index, { request_id: `r-${request.key}`, endpoint_id: 'e' }));
      requests.forEach((_, index) => onHeard(index));
      return requests.map((request, index) => (seen[index] ? { ok: false, error: 'seen', seen: true } : { ok: true, result: { key: request.key } }));
    },
  };
  const [attempts, jobs, sent] = [{}, {}, {}];
  const make = () => runAttempts(fal, [{ endpoint: 'e', input: {}, store: 'film' }], { attempts, jobs, sent });
  await assert.rejects(make(), /fetch failed/);
  assert.deepEqual([sent, attempts], [{ film: 0 }, {}]);
  line = true;
  const [unsure] = await make();
  assert.equal(unsure.unsure, true);
  assert.match(unsure.error, /may be paid for already\. Nothing was asked this time/);
  assert.deepEqual([asked, sent, attempts], [[['openads-film'], ['openads-film']], {}, { film: 1 }]);
  // Asked once more, the owner knows: it goes under the next name.
  assert.deepEqual(await make(), [{ ok: true, result: { key: 'openads-film-a1' } }]);
  assert.deepEqual([sent, jobs], [{}, {}]);

  // Seen without that mark (a piece lost from this computer) it is asked again as always.
  taken.add('openads-other');
  assert.deepEqual(await runAttempts(fal, [{ endpoint: 'e', input: {}, store: 'other' }], {}), [{ ok: true, result: { key: 'openads-other-a1' } }]);
});

test('a job whose answer could not be read keeps its place, and one fal names is read instead of paid', async () => {
  const kept = { request_id: 'r-1', endpoint_id: 'e', attempt: 0 };
  const seen = { run: async (requests) => requests.map(() => ({ ok: false, error: 'seen', seen: true })) };
  const ask = (fal, jobs) => runAttempts(fal, [{ endpoint: 'e', input: {}, store: 'x' }], { jobs });
  // Done, and its result did not come: it is there to be read the next time.
  let jobs = { x: kept };
  const [unread] = await ask({ ...seen, resume: async () => [{ ok: false, unread: true, error: 'later' }] }, jobs);
  assert.deepEqual([unread.unread, jobs], [true, { x: kept }]);
  // fal cannot be reached: the same.
  await assert.rejects(ask({ ...seen, resume: async () => Promise.reject(new Error('fetch failed')) }, jobs), /fetch failed/);
  assert.deepEqual(jobs, { x: kept });
  // The first asking itself may end so.
  jobs = {};
  const straight = { run: async (requests, { onAccept }) => (onAccept(0, { request_id: 'r-2', endpoint_id: 'e' }), [{ ok: false, unread: true, error: 'later' }]) };
  const [late] = await runAttempts(straight, [{ endpoint: 'e', input: {}, store: 'x', about: { hook: 'boat' } }], { jobs });
  assert.deepEqual([late.unread, jobs], [true, { x: { request_id: 'r-2', endpoint_id: 'e', attempt: 0, about: { hook: 'boat' } } }], 'with what it was asked for');
  // A refusal that says which job it was: no handle was kept here, and none is needed.
  const read = [];
  const named = { run: async () => [{ ok: false, error: 'seen', seen: true, job: { request_id: 'r-3', endpoint_id: 'e' } }], resume: async (handles) => (read.push(handles[0].request_id), [{ ok: true, result: 'the first one' }]) };
  assert.deepEqual([await ask(named, {}), read], [[{ ok: true, result: 'the first one' }], ['r-3']]);
});

/** A stand-in for fal's MCP server: `answers[tool](args, time)` gives each call's content, or throws to be cut off. */
function talkingFal(answers, seen = []) {
  const times = {};
  return async (url, init = {}) => {
    const reply = (body, headers = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } });
    if (init.method === 'DELETE') return new Response(null, { status: 204 });
    const message = JSON.parse(init.body);
    if (message.method === 'initialize') return reply({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18' } }, { 'mcp-session-id': 's1' });
    if (message.method !== 'tools/call') return new Response('', { status: 202 });
    const { name, arguments: args } = message.params;
    seen.push(name);
    times[name] = (times[name] ?? 0) + 1;
    const answer = answers[name](args, times[name]);
    if (answer instanceof Response) return answer;
    return reply({ jsonrpc: '2.0', id: message.id, result: answer.refused ? { isError: true, content: [{ type: 'text', text: answer.refused }] } : { structuredContent: answer } });
  };
}
const session = (fetchImpl) => ({ fetchImpl, authorization: 'Key test', url: 'https://fal.test/mcp' });

test('a call lost while fal works is made again, and never taken for a lost job', async () => {
  PATIENCE.ms = 1;
  const seen = [];
  const done = ({ jobs }) => ({ jobs: jobs.map((job) => ({ index: job.index, terminal: true, status: 'completed', result: { video: 'here' } })) });
  const cut = () => {
    throw new Error('fetch failed');
  };
  const patient = talkingFal({ submit_jobs: () => ({ jobs: [{ index: 0, request_id: 'r', endpoint_id: 'e' }] }), wait_for_jobs: (args, time) => (time === 1 ? cut() : time === 2 ? new Response('busy', { status: 502 }) : done(args)) }, seen);
  assert.deepEqual(await withFal((fal) => fal.run([{ endpoint: 'e', input: {}, key: 'k' }]), session(patient)), [{ ok: true, result: { video: 'here' } }]);
  assert.deepEqual(seen, ['submit_jobs', 'wait_for_jobs', 'wait_for_jobs', 'wait_for_jobs']);

  // Nobody there for good: it says so, and does not answer that the job is gone.
  const jobs = [{ request_id: 'r-a', endpoint_id: 'e' }, { request_id: 'r-b', endpoint_id: 'e' }];
  await assert.rejects(withFal((fal) => fal.resume(jobs), session(talkingFal({ wait_for_jobs: cut }))), /fetch failed/);
  // A sign-in that is not taken any more is not asked again and again.
  const out = [];
  await assert.rejects(withFal((fal) => fal.resume(jobs), session(talkingFal({ wait_for_jobs: () => new Response('no', { status: 401 }) }, out))), /HTTP 401/);
  assert.equal(out.length, 1);

  // fal turns the call down for one job it does not know: the other is still read, and only that one is gone.
  const picky = talkingFal({ wait_for_jobs: (args) => (args.jobs.some((job) => job.request_id === 'r-a') ? { refused: 'Unknown request r-a.' } : done(args)) });
  const answers = await withFal((fal) => fal.resume(jobs), session(picky));
  assert.deepEqual(answers.map((answer) => [answer.ok, Boolean(answer.gone)]), [[false, true], [true, false]]);

  // Only looked at: what fal is still at is said to be so, and nobody waits for it.
  const looks = [];
  const busy = talkingFal({ wait_for_jobs: ({ jobs: some, timeout_seconds: seconds }) => (looks.push(seconds), { jobs: some.map((job) => (job.request_id === 'r-a' ? { index: job.index, terminal: false, status: 'in_progress' } : { index: job.index, terminal: true, status: 'failed', error: { message: 'It failed.' } })) }) });
  const now = await withFal((fal) => fal.resume(jobs, { wait: false }), session(busy));
  assert.deepEqual([looks, now[0].running, now[1].ended, now[1].error], [[0], true, true, 'It failed.']);

  // Done, and its result is not in the answer either time.
  const empty = talkingFal({ wait_for_jobs: ({ jobs: some }) => ({ jobs: some.map((job) => ({ index: job.index, terminal: true, status: 'completed' })) }) });
  assert.equal((await withFal((fal) => fal.resume(jobs.slice(0, 1)), session(empty)))[0].unread, true);
});

test('what was sent and not heard is told apart from what was refused', async () => {
  const told = [];
  const marks = { onSend: (index) => told.push(`sent ${index}`), onHeard: (index) => told.push(`heard ${index}`), onAccept: (index) => told.push(`taken ${index}`) };
  const run = async (answer) => {
    told.length = 0;
    await withFal((fal) => fal.run([{ endpoint: 'e', input: {}, key: 'k' }], marks), session(talkingFal({ submit_jobs: answer, wait_for_jobs: ({ jobs }) => ({ jobs: jobs.map((job) => ({ index: job.index, terminal: true, status: 'completed', result: 1 })) }) }))).catch(() => told.push('failed'));
    return [...told];
  };
  assert.deepEqual(await run(() => ({ jobs: [{ index: 0, request_id: 'r', endpoint_id: 'e' }] })), ['sent 0', 'taken 0', 'heard 0'], 'its job is written down before the mark goes');
  assert.deepEqual(await run(() => ({ refused: 'No credit left.' })), ['sent 0', 'heard 0', 'failed'], 'turned down: nothing was taken');
  assert.deepEqual(await run(() => new Response('no', { status: 403 })), ['sent 0', 'heard 0', 'failed']);
  assert.deepEqual(await run(() => new Response('late', { status: 504 })), ['sent 0', 'failed'], 'nobody knows');
});

/** fal's MCP server, whose submit_jobs refuses the whole batch as an error result (as it did on 10 Dec). */
function refusingFal(seen) {
  return async (url, init = {}) => {
    const reply = (body, headers = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } });
    if (init.method === 'DELETE') return new Response(null, { status: 204 });
    const message = JSON.parse(init.body);
    if (message.method === 'initialize') return reply({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18' } }, { 'mcp-session-id': 's1' });
    if (message.method !== 'tools/call') return new Response('', { status: 202 });
    seen.push(message.params.arguments);
    const items = message.params.arguments.requests.map((request) => ({ index: request.index, status: 'failed', http_status: 409, error: { code: 'not_started', message: 'Submission key already used' } }));
    return reply({ jsonrpc: '2.0', id: message.id, result: { isError: true, content: [{ type: 'text', text: JSON.stringify({ batch_status: 'failed', batch_items: items }) }] } });
  };
}

test('a batch fal refuses as an error is read request by request, each refused as seen before', async () => {
  const seen = [];
  const out = await withFal((fal) => fal.run([{ endpoint: 'voice', input: { text: 'one' }, key: 'openads-k1' }, { endpoint: 'voice', input: { text: 'two' }, key: 'openads-k2' }]), { fetchImpl: refusingFal(seen), authorization: 'Key test', url: 'https://fal.test/mcp' });
  assert.equal(out.length, 2);
  for (const answer of out) {
    assert.equal(answer.ok, false);
    assert.equal(answer.seen, true);
    assert.match(answer.error, /already been asked for this under the same name/);
    assert.doesNotMatch(answer.error, /[{}"]/, 'plain words, never the JSON');
  }
});

test('an error a tool returns as JSON is told in plain words', () => {
  const batch = JSON.stringify({ batch_status: 'failed', batch_items: [{ index: 0, http_status: 409 }, { index: 1, http_status: 409 }] });
  assert.equal(plainToolError(batch), 'fal turned down all 2 requests (HTTP 409). It had already been asked for them under the same names.');
  assert.equal(plainToolError(JSON.stringify({ batch_items: [{ index: 0, http_status: 422 }] })), 'fal turned down the request (HTTP 422).');
  assert.equal(plainToolError(JSON.stringify({ message: 'Out of credit.' })), 'Out of credit.');
  assert.equal(plainToolError(JSON.stringify({ error: { message: 'Bad input.' } })), 'Bad input.');
  assert.equal(plainToolError(JSON.stringify({ batch_items: [{ index: 0, http_status: 409 }] })), 'fal turned down the request (HTTP 409). It had already been asked for it under the same name.');
  // Text that only starts like JSON is said as it is: ffmpeg's own lines start with "[out#0/mp4 @ ...]".
  assert.equal(plainToolError('{not json'), '{not json');
  const ffmpegLine = '[out#0/mp4 @ 0x1234] Error opening output file x.mp4. Error opening output files: Invalid argument';
  assert.equal(plainToolError(ffmpegLine), ffmpegLine);
  assert.equal(plainToolError('x'.repeat(600), 500).length, 500);
  assert.equal(plainToolError('Something broke.'), 'Something broke.');
  assert.equal(plainToolError(''), 'The tool reported an error.');
  assert.equal(plainToolError('x'.repeat(400)).length, 300);
});

test('every piece is tried, and the first failure is told with how many more failed', async () => {
  const done = [];
  await keepAll([1, 2, 3], async (item) => done.push(item));
  assert.deepEqual(done, [1, 2, 3]);
  const tried = [];
  await assert.rejects(
    keepAll(['a', 'b', 'c'], async (item) => {
      tried.push(item);
      if (item !== 'b') throw new Error(`no ${item}\nmore`);
    }),
    (error) => error.message === 'no a 1 more piece could not be made either. Everything else fal finished is kept and counted.'
  );
  assert.deepEqual(tried, ['a', 'b', 'c'], 'a failure does not stop the pieces after it');
  await assert.rejects(keepAll(['a'], async () => Promise.reject(new Error('only one'))), /^Error: only one$|only one/);
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(keepAll(['a', 'b'], async () => Promise.reject(new Error('Stopped.')), stop.signal), /Stopped/);
});

// ------------------------------------------------------------------- the watcher's price

test('the most a look costs covers what fal billed, and a 28 s ad stays within the price shown', () => {
  // 10 Dec: one look at a 28 s version billed $0.0433 (reasoning counted as output).
  assert.ok(watchBound(28, 4000) >= 0.0433);
  // The cap leaves room for the thinking measured (up to 4,400 tokens) and the answer (about 600): a look cut short
  // is paid and cannot be read. The bound pays for all of it, and a 28 s ad stays under 8 cents.
  assert.ok(ASK.max_tokens >= 5000);
  assert.ok(watchBound(28, 0) >= ASK.max_tokens * WATCH.price.output);
  assert.ok(watchBound(28, 4000) <= 0.08);
  assert.ok(WATCH.usd <= watchBound(28, 4000), 'the usual price is never more than the most');
  assert.ok(watchBound(60, 4000) >= watchBound(12, 4000));
  // Rounded up to the cent.
  assert.equal(Math.round(watchBound(12) * 100), watchBound(12) * 100);
});

// ------------------------------------------------------------------- timing

test('a line is counted as it is said: figures in words, addresses and mixed names by their parts', () => {
  assert.equal(spokenCount('1,922'), 6);
  assert.equal(spokenCount('upload-post.com'), 4);
  assert.equal(spokenCount('n8n'), 3);
  assert.equal(spokenCount('30%'), 2);
  assert.equal(spokenCount('4.5'), 3);
  assert.equal(spokenCount('Ask it in plain English.'), 5);
  assert.equal(spokenCount('Add it with one URL.'), 7, 'a short name in capitals is said letter by letter');
  assert.equal(spokenCount('AI agents'), 3);
  // 0.38 s a word, 0.23 s at a comma and 0.47 s at a stop inside the line (not the one that ends it, nor 1,922's
  // comma), 0.2 s more for an address said aloud: the voice draws out the word before each (notes I9 8).
  assert.ok(Math.abs(guessSeconds('It had 1,922 views.') - spokenCount('It had 1,922 views.') * 0.38) < 1e-9);
  assert.ok(Math.abs(guessSeconds('Views, saves, shares.') - (3 * 0.38 + 2 * 0.23)) < 1e-9);
  assert.ok(Math.abs(guessSeconds('It ran. It worked.') - (4 * 0.38 + 0.47)) < 1e-9);
  assert.ok(Math.abs(guessSeconds('Start at acme.com') - (spokenCount('Start at acme.com') * 0.38 + 0.2)) < 1e-9);
  // The third real run (notes I9 8): the permission line took 4.5 s and was guessed 3.5 s. It is still guessed short
  // (3.7 s): the voice slows down on it more than on any other line measured.
  assert.ok(guessSeconds('Claude asks first. You allow once, or always.') > 3.7);
  // Measured 10 Dec on real takes: within a fifth of each, where 0.43 s a word was 30 % off on short lines.
  for (const [line, seconds] of [['A reviewer had it working within 5 minutes.', 2.64], ['It answers with your real numbers.', 2.08], ['Add Upload-Post to Claude with one URL.', 3.866], ['Claude names your best post: views, saves, shares, and why it worked.', 5.564]]) {
    assert.ok(Math.abs(guessSeconds(line) - seconds) / seconds < 0.22, `${line} ${guessSeconds(line)} against ${seconds}`);
  }
});

test('a free draft times each silent line as its take is expected to be once paced', () => {
  const plan = normalizePlan(
    {
      language: 'en',
      voice: { name: 'Liam' },
      presenter: null,
      hook_visual: { kind: 'footage', file: 'demo.mp4', from: 0, to: 4 },
      hooks: [{ id: 'h1', say: 'Your posts, with 1,922 views.', show: 'Posts' }],
      beats: [{ say: 'Start free at acme.com.', visual: { kind: 'card', title: 'Acme', line: 'Free', url: 'acme.com' } }],
    },
    [{ name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true }]
  ).plan;
  const { takes, silent } = draftTakes(plan, 'h1');
  assert.ok(silent.includes('h1'));
  assert.equal(takes.h1.seconds, Math.max(0.6, guessSeconds(plan.hooks[0].say) / PACE));
});

// ------------------------------------------------------------------- the opening

const footage = [
  { name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true },
  { name: 'logo.png', kind: 'image', seconds: 0, width: 512, height: 512, ready: true },
];
const raw = () => ({
  language: 'en',
  voice: { name: 'Liam' },
  presenter: { look: 'A woman in her thirties at a desk.' },
  hook_visual: { kind: 'presenter' },
  hooks: [
    { id: 'h1', say: 'Ask Claude which of your posts did best.', show: 'Which post did best?' },
    { id: 'h2', say: 'Your best post, found in one question by Claude today.', show: 'Your best post', lead: 'b1' },
  ],
  beats: [
    { role: 'result', say: 'It had 1,922 views and 41 saves.', show: '1,922 views, 41 saves', visual: { kind: 'footage', file: 'demo.mp4', from: 4, to: 12, focus: { x: 0.1, y: 0.4, w: 0.4, h: 0.2 } } },
    { role: 'how', say: 'Ask it in plain English.', show: 'Plain English', visual: { kind: 'footage', file: 'demo.mp4', from: 14, to: 18, focus: { x: 0.1, y: 0.3, w: 0.4, h: 0.3 } } },
    { role: 'offer', say: 'Start free at acme.com.', visual: { kind: 'card', title: 'Acme', line: 'Start free, no card', url: 'acme.com', logo: 'logo.png' } },
  ],
  caption: 'Try it.',
  landing_url: 'https://acme.com/',
  call_to_action: 'SIGN_UP',
});
const read = (value) => {
  const result = normalizePlan(value, footage);
  assert.deepEqual(result.problems, []);
  return result;
};

test('a split says its show is not drawn', () => {
  const { notes } = read({ ...raw(), hooks: [{ id: 'h1', say: 'Ask Claude which post did best.', show: '1,922 views, 41 saves', style: 'split', with: 'b1' }] });
  assert.ok(notes.some((note) => /^Opening 1 is a split: its show \(“1,922 views, 41 saves”\) is not drawn\./.test(note)), notes.join(' | '));
});

test('a change the owner did not ask to open differently keeps how every version opens', () => {
  for (const text of ['Make h5 open with a split', 'Use the typed format', 'Start with the result', 'Que empiece con la cara', 'Otro formato']) assert.equal(asksOpening(text), true, text);
  for (const text of ['Shorter please', 'Say the price', 'Change the music', '', null]) assert.equal(asksOpening(text), false, String(text));
  const before = { hooks: [{ id: 'h1', say: 'Old line.', format: 'face' }, { id: 'h2', say: 'Two.', format: 'typed', style: 'typed', ask: 'Which post?' }] };
  const next = { hooks: [{ id: 'h1', say: 'New line.', format: 'split', style: 'split', with: 'b1' }, { id: 'h2', say: 'Two.', format: 'card', style: 'card' }, { id: 'h3', say: 'New.', format: 'card', style: 'card' }] };
  const kept = keepPaid(next, before, { opens: false });
  assert.deepEqual(kept.hooks, [{ id: 'h1', say: 'New line.', format: 'face' }, { id: 'h2', say: 'Two.', format: 'typed', style: 'typed', ask: 'Which post?' }, { id: 'h3', say: 'New.', format: 'card', style: 'card' }]);
  // Asked for: the change stands.
  assert.deepEqual(keepPaid(next, before, { opens: true }).hooks, next.hooks);
});

// ------------------------------------------------------------------- the look

test('the shot an opening led with does not draw its label again; nor does a result whose figure is lit', () => {
  const { plan } = read(raw());
  const takes = Object.fromEntries([...plan.hooks, ...plan.beats].map((line) => [line.id, { seconds: 3, words: evenWords(line.say, 3) }]));
  const led = buildTimeline(plan, 'h2', takes);
  assert.equal(led.segments[0].lead?.show, '1,922 views, 41 saves');
  assert.equal(led.segments[1].label, false);
  assert.equal(led.segments[1].show, '1,922 views, 41 saves', 'kept: the recording still marks its figure');
  assert.equal(led.segments[2].label, undefined);
  // Without the lead, the result shot's figure is still lit on its recording by the highlighter: a pill saying it again
  // above it is the same number twice at once (notes I7 4), so it is not drawn either.
  assert.equal(buildTimeline(plan, 'h1', takes).segments[1].label, false);
  const pill = (timeline) => creative.buildAss(timeline).includes('1,922 VIEWS, 41 SAVES');
  assert.equal(pill(led), false);
  assert.equal(pill(buildTimeline(plan, 'h1', takes)), false);
  // A shot that is not the result keeps its label.
  assert.ok(creative.buildAss(buildTimeline(plan, 'h1', takes)).includes(String(plan.beats[1].show).toUpperCase()) || !plan.beats[1].show);
});

test('a quote shows its first line at once', () => {
  const words = ['Set', 'up', 'in', 'five', 'minutes', 'and', 'it', 'just', 'works'];
  const width = textWidth('Set up in five', 84) + 1;
  assert.equal(quoteFirstLine(words, 84, width), 4);
  assert.equal(quoteFirstLine(words, 84, 10), 1);
  assert.equal(quoteFirstLine(['One'], 84, 2000), 1);
  assert.equal(quoteFirstLine(words, 84, 5000), 5, 'never more than five');
});

// ------------------------------------------------------------------- the plan checks

const ids = (findings) => findings.map((finding) => `${finding.id} ${finding.shot ?? ''}`.trim());

test('the judge’s complaints a plan check can see: a pronoun first, a figure twice, a face too short', () => {
  const value = raw();
  value.hooks = [
    { id: 'h1', say: 'They never show you this.', show: '1,922 views' },
    { id: 'h2', say: 'Your best post, found in one question by Claude today.', show: 'Your best post', lead: 'b1' },
  ];
  value.beats[0].say = 'It answers with your real numbers.';
  const { plan } = read(value);
  const takes = Object.fromEntries([...plan.hooks, ...plan.beats].map((line) => [line.id, { seconds: 3, words: evenWords(line.say, 3) }]));
  const timelines = Object.fromEntries(plan.hooks.map((hook) => [hook.id, buildTimeline(plan, hook.id, takes)]));
  const found = checkPlan(plan, { footage, timelines });
  const got = ids(found);
  assert.ok(got.includes('pronoun-opening h1'), got.join(', '));
  assert.ok(got.includes('repeat-line h1'), 'h1 shows 1,922 and the shot after shows it again');
  assert.ok(!got.includes('repeat-line h2'), 'the shot h2 led with does not draw its label again, and its line is not the figure shown');
  // An opening on the result gives its first two seconds to the recording by OpenAdStudio's own choice: not a short face.
  assert.ok(!got.includes('short-face h2'), 'the lead is ours, and its words are held to the opening budget');
  assert.ok(!got.includes('short-face h1'));
  assert.match(found.find((finding) => finding.id === 'pronoun-opening').what, /says “They”/);
  // The caption typing the figure the lead set large is the same figure twice.
  plan.beats[0].say = 'It had 1,922 views and 41 saves.';
  assert.ok(ids(checkPlan(plan, { footage })).includes('repeat-line h2'));
  // "This" before its noun is not pointing back.
  plan.hooks[0].say = 'This tool reads your numbers.';
  assert.ok(!ids(checkPlan(plan, { footage })).includes('pronoun-opening h1'));
});

test('what the recording says in the seconds a shot shows: its own speed label, and another language', () => {
  const { plan } = read(raw());
  const moments = {
    'demo.mp4': [
      { at: 1.5, lines: ['Inicio'] },
      { at: 6, lines: ['El mejor post de los últimos 30 días es el de la semana pasada', '10x speed'] },
      { at: 15, lines: ['Ask in plain English and get the answer'] },
    ],
  };
  const got = ids(checkPlan(plan, { footage, moments }));
  assert.ok(got.includes('speed-tag b1'), got.join(', '));
  assert.ok(got.includes('recording-language b1'), got.join(', '));
  assert.ok(!got.includes('speed-tag b2') && !got.includes('recording-language b2'));
  // Not read yet: nothing is said.
  assert.ok(!ids(checkPlan(plan, { footage, moments: { 'demo.mp4': null } })).some((one) => /speed-tag|recording-language/.test(one)));
});

// ------------------------------------------------------------------- the review of I6

test('the same piece asked twice in one batch is asked of fal once, and both get its answer', async () => {
  // A fal that refuses a name it has seen (10 Dec) and bills every job it starts.
  const started = [];
  const fal = {
    async run(requests) {
      return requests.map((request) => {
        if (started.includes(request.key)) return { ok: false, error: 'seen', seen: true };
        started.push(request.key);
        return { ok: true, result: { key: request.key } };
      });
    },
  };
  const out = await runAttempts(fal, [{ endpoint: 'e', input: { text: 'Same words.' }, store: 'v1' }, { endpoint: 'e', input: {}, store: 'v2' }, { endpoint: 'e', input: { text: 'Same words.' }, store: 'v1' }], {});
  assert.deepEqual(started, ['openads-v1', 'openads-v2'], 'billed once');
  assert.deepEqual(out.map((answer) => answer.result.key), ['openads-v1', 'openads-v2', 'openads-v1']);
});

test('a piece fal took and whose answer was never read is read from its job, not paid again', async () => {
  const runs = [];
  const resumed = [];
  const fal = {
    async run(requests, { onAccept }) {
      runs.push(requests.map((request) => request.key));
      return requests.map((request, index) => {
        if (request.key === 'openads-lost') return { ok: false, error: 'seen', seen: true };
        onAccept?.(index, { index, endpoint_id: 'e', request_id: `r-${request.key}` });
        return { ok: true, result: { key: request.key } };
      });
    },
    async resume(handles) {
      resumed.push(...handles.map((job) => job.request_id));
      return handles.map((job) => (job.request_id === 'r-kept' ? { ok: true, result: { from: 'job' } } : { ok: false, error: 'gone' }));
    },
  };
  const jobs = { lost: { index: 0, endpoint_id: 'e', request_id: 'r-kept', attempt: 0 } };
  const attempts = {};
  const told = [];
  const out = await runAttempts(fal, [{ endpoint: 'e', input: {}, store: 'lost' }, { endpoint: 'e', input: {}, store: 'fresh' }], { attempts, jobs, onJob: (store, job) => told.push([store, job?.request_id ?? null]) });
  assert.deepEqual(out, [{ ok: true, result: { from: 'job' } }, { ok: true, result: { key: 'openads-fresh' } }]);
  assert.deepEqual(runs, [['openads-lost', 'openads-fresh']], 'nothing asked again');
  assert.deepEqual(resumed, ['r-kept']);
  assert.deepEqual(attempts, {});
  // Each job is kept as fal takes it and let go once its answer is in.
  assert.deepEqual(told, [['fresh', 'r-openads-fresh'], ['lost', null], ['fresh', null]]);
  assert.deepEqual(jobs, {});

  // A job fal no longer has: asked again under the next attempt, which is paid.
  const gone = { lost: { index: 0, endpoint_id: 'e', request_id: 'r-other', attempt: 0 } };
  const again = await runAttempts(fal, [{ endpoint: 'e', input: {}, store: 'lost' }], { attempts: {}, jobs: gone });
  assert.deepEqual(again, [{ ok: true, result: { key: 'openads-lost-a1' } }]);
});

test('a change that does not ask for another opening keeps its format, and takes the new words of that opening', () => {
  for (const text of ['h2 should type Which Reel got the most saves?', '¿Puedes empezar h3 con la cifra?', 'Il faut que ça commence par le chiffre', 'Make the presenter talking first', 'Change the hook']) assert.equal(asksOpening(text), true, text);
  for (const text of ['Use OpenAI in the line', 'It is open source', 'Make the question about saves']) assert.equal(asksOpening(text), false, text);
  const before = { hooks: [{ id: 'h2', style: 'typed', format: 'typed', ask: 'Which post did best?', answer: '1,922' }, { id: 'h4', style: 'card', kicker: 'Said by Bo' }] };
  const next = { hooks: [{ id: 'h2', style: 'typed', format: 'typed', ask: 'Which Reel got the most saves?', answer: '41 saves' }, { id: 'h4', style: 'card', kicker: 'Said by Ana' }] };
  assert.deepEqual(keepPaid(next, before, { owner: true, opens: false }).hooks, next.hooks, 'the words asked for stand');
  // A style put back takes its own words back with it.
  const restyled = { hooks: [{ id: 'h2', style: 'face', format: 'face' }, next.hooks[1]] };
  assert.deepEqual(keepPaid(restyled, before, { owner: true, opens: false }).hooks[0], before.hooks[0]);
});

test('a twin with the same words is billed once in the total, and still listed under each version', () => {
  const { plan } = read({ ...raw(), hooks: [{ id: 'h1', say: 'Ask Claude which post did best.', show: 'Which post?' }, { id: 'h2', say: 'Ask Claude which post did best.', show: 'Which post?', over: 'b1' }] });
  const bill = creative.estimateCost(plan);
  const voices = bill.items.filter((item) => item.kind === 'voice');
  assert.equal(voices.filter((item) => item.hook).length, 2, 'listed under h1 and h2');
  const once = new Map(voices.map((item) => [item.key, item.usd]));
  assert.equal(bill.lines.find((line) => /voice/i.test(line.label)).count, once.size);
});

test('a pronoun later in an opening with its noun before it is fine; one with nothing before it is not', async () => {
  const { pointsBack } = await import('../server/check.mjs');
  assert.equal(pointsBack('Claude drafts your posts. Now it sees how they did.'), null);
  assert.equal(pointsBack('Claude reads them through Upload-Post instead.'), 'them');
  assert.equal(pointsBack('It works.'), 'It');
  assert.equal(pointsBack('Your best post, in one question.'), null);
});

test('a figure is the same figure only with the same word after it; a face under 2.5 s said to camera is short', () => {
  const value = raw();
  value.hooks = [{ id: 'h1', say: 'Your Reel got 41 saves.', show: '41 saves' }];
  Object.assign(value.beats[0], { say: 'It had 1,922 views.', show: '1,922 views' });
  value.beats[1].say = 'Ask it in 41 seconds, in plain English.';
  const { plan } = read(value);
  assert.ok(!ids(checkPlan(plan, { footage })).includes('repeat-line h1'), '41 saves and 41 seconds are two figures');
  plan.beats[1].say = 'That is 41 saves from one post.';
  assert.ok(ids(checkPlan(plan, { footage })).includes('repeat-line h1'));
  // To camera for 1.2 s (no lead): a flicker.
  const takes = Object.fromEntries([...plan.hooks, ...plan.beats].map((line) => [line.id, { seconds: line.id === 'h1' ? 1.2 : 3, words: evenWords(line.say, line.id === 'h1' ? 1.2 : 3) }]));
  const timelines = { h1: buildTimeline(plan, 'h1', takes) };
  assert.ok(ids(checkPlan(plan, { footage, timelines })).includes('short-face h1'));
});

test('a shot that plays again the seconds an opening on the result showed is said, once, and not the shot it led with', () => {
  const value = raw();
  value.beats.splice(2, 0, { role: 'result', say: 'Claude names your best post.', show: 'Your best post', visual: { kind: 'footage', file: 'demo.mp4', from: 6, to: 12 } });
  const { plan } = read(value);
  const got = ids(checkPlan(plan, { footage }));
  assert.equal(got.filter((one) => one.startsWith('repeat-picture')).length, 1, got.join(', '));
  assert.ok(got.includes(`repeat-picture ${plan.beats[2].id}`));
});

test('a quote card starts with its whole first line, and its words come in order while its key phrase waits for the voice', () => {
  const value = raw();
  value.beats.splice(2, 0, { role: 'proof', say: 'A reviewer had it working within 5 minutes.', visual: { kind: 'proof', quote: 'Setup was easy and it was working within 5 minutes, posting to all my accounts from one place.', by: 'Oscar, review on g2.com' } });
  const { plan } = read(value);
  const takes = Object.fromEntries([...plan.hooks, ...plan.beats].map((line) => [line.id, { seconds: 3, words: evenWords(line.say, 3) }]));
  const ass = creative.buildAss(buildTimeline(plan, 'h1', takes));
  const words = ass
    .split('\n')
    .filter((line) => /,Quote,/.test(line) && !/}“$/.test(line))
    .map((line) => ({ start: line.split(',')[1], word: line.slice(line.lastIndexOf('}') + 1), fade: Number(/\\alpha&HFF&\\t\((\d+),/.exec(line)?.[1] ?? 0), turn: /\\t\(\d+,\d+,\\1c/.test(line) }));
  assert.equal(words.map((item) => item.word).join(' '), 'Setup was easy and it was working within 5 minutes, posting to all my accounts from one place.');
  assert.equal(new Set(words.map((item) => item.start)).size, 1, 'one page, from the first line on');
  const firstLine = words.filter((item) => !item.fade);
  assert.ok(firstLine.length >= 3, 'the first line is there at once, not one word alone');
  for (let at = 1; at < words.length; at += 1) assert.ok(words[at].fade >= words[at - 1].fade, `${words[at].word} comes after ${words[at - 1].word}`);
  assert.deepEqual(words.filter((item) => item.turn).map((item) => item.word), ['5', 'minutes,'], 'the key phrase turns when it is said');
});

test('an opening on the result shows the figure and its word from the first frame', () => {
  const { plan } = read(raw());
  const takes = Object.fromEntries([...plan.hooks, ...plan.beats].map((line) => [line.id, { seconds: 3, words: evenWords(line.say, 3) }]));
  const ass = creative.buildAss(buildTimeline(plan, 'h2', takes)).split('\n').filter((line) => /,Figure,/.test(line));
  const first = (text) => ass.find((line) => line.endsWith(`}${text}`))?.split(',')[1];
  assert.equal(first('1,922'), '0:00:00.00');
  assert.equal(first('views'), '0:00:00.00');
});
