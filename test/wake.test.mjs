// The alarm clock of an agent (server/wake.mjs): when it is called, for what, at which address and with what words.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';

import { DOORS, STANDING, WAKE, WHY, addressOf, answerTo, callOf, expectedAt, morningAfter, nextCall, pictureOf, signed, whatHappened, wordsFor } from '../server/wake.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const at = (text) => Date.parse(text);
const iso = (ms) => new Date(ms).toISOString();
/** An agent that runs ads since the 20th, was here on the 21st in the morning and said it would look again the next one. */
const ZONE = 'Europe/Madrid';
const VISITED = { runs: at('2026-12-20T10:00:00Z'), last: { began: at('2026-12-21T07:00:00Z'), ended: at('2026-12-21T07:20:00Z'), next: at('2026-12-22T07:00:00Z') }, on: true, zone: ZONE };
const next = (more) => {
  const call = nextCall({ ...VISITED, now: at('2026-12-21T12:00:00Z'), ...more });
  return call && { ...call, at: iso(call.at) };
};

test('with nobody to run the ads and nothing asked for, nobody is called', () => {
  assert.equal(nextCall({ now: at('2026-12-21T12:00:00Z') }), null);
  assert.equal(next({ runs: null }), null, 'a budget that is over');
});

test('it is called when it said it would look again, and with ads on each morning whatever it said', () => {
  assert.deepEqual(next({}), { at: '2026-12-22T07:00:00.000Z', why: ['time', 'morning'], again: false });
  const said = (when) => ({ last: { ...VISITED.last, next: at(when) } });
  assert.deepEqual(next(said('2026-12-21T19:00:00Z')), { at: '2026-12-21T19:00:00.000Z', why: ['time'], again: false }, 'the same evening');
  assert.deepEqual(next(said('2026-12-28T07:00:00Z')), { at: '2026-12-22T07:00:00.000Z', why: ['morning'], again: false }, 'a week is too long with ads on');
  assert.deepEqual(next({ ...said('2026-12-28T07:00:00Z'), on: false }), { at: '2026-12-28T07:00:00.000Z', why: ['time'], again: false }, 'and fine with none on');
});

test('the morning is at eight by the clock of the ad account, and never right after a visit', () => {
  assert.equal(iso(morningAfter(at('2026-12-21T07:20:00Z'), ZONE)), '2026-12-22T07:00:00.000Z');
  assert.equal(iso(morningAfter(at('2026-07-21T07:20:00Z'), ZONE)), '2026-07-22T06:00:00.000Z', 'in summer');
  assert.equal(iso(morningAfter(at('2026-12-21T23:30:00Z'), ZONE)), '2026-12-22T07:00:00.000Z', 'after midnight there it is the same day');
  assert.equal(iso(morningAfter(at('2026-12-22T03:00:00Z'), ZONE)), '2026-12-23T07:00:00.000Z', 'one that was here at four in the morning is not called at eight');
  assert.equal(iso(morningAfter(at('2026-12-21T07:20:00Z'), null)), '2026-12-22T08:00:00.000Z', 'with no zone it is UTC');
});

test('everybody\'s morning is not at the same minute', () => {
  assert.equal(next({ spread: 17 * MINUTE }).at, '2026-12-22T07:17:00.000Z');
  assert.equal(next({ spread: 17 * MINUTE, happened: ['refused'] }).at, '2026-12-21T07:20:00.000Z', 'what happened waits for nothing');
});

test('a budget approved, changed or let go on calls it at once', () => {
  const now = at('2026-12-21T12:00:00Z');
  assert.deepEqual(next({ last: null, runs: now }), { at: iso(now), why: ['budget'], again: false }, 'it has never been here');
  assert.deepEqual(next({ runs: now }), { at: iso(now), why: ['budget'], again: false }, 'since its last visit');
});

test('what happens calls it, all of it in one call', () => {
  const call = next({ happened: ['first', 'refused'] });
  assert.equal(at(call.at) <= at('2026-12-21T12:00:00Z'), true);
  assert.deepEqual(call.why, ['refused', 'first'], 'in the order it matters');
});

test('one call and the next are half an hour apart, and what they ask for by hand waits two minutes', () => {
  const called = { at: at('2026-12-21T07:50:00Z'), misses: 1 };
  const last = { ...VISITED.last, began: at('2026-12-21T07:51:00Z'), ended: at('2026-12-21T07:55:00Z') };
  assert.equal(next({ last, called, happened: ['refused'], now: at('2026-12-21T08:00:00Z') }).at, '2026-12-21T08:20:00.000Z');
  assert.deepEqual(next({ last, called, asked: at('2026-12-21T07:56:00Z'), now: at('2026-12-21T07:56:00Z') }), { at: '2026-12-21T07:56:00.000Z', why: ['asked'], again: false });
  assert.equal(next({ last, called, asked: at('2026-12-21T07:50:30Z'), now: at('2026-12-21T07:50:30Z') }).at, '2026-12-21T07:52:00.000Z');
});

test('nobody came: it is called again after an hour, four, and then once a day', () => {
  const runs = at('2026-12-21T10:00:00Z');
  const after = (misses, when) => iso(nextCall({ runs, on: true, zone: ZONE, called: { at: at(when), misses }, now: at(when) }).at);
  assert.equal(after(1, '2026-12-21T10:00:00Z'), '2026-12-21T11:00:00.000Z');
  assert.equal(after(2, '2026-12-21T11:00:00Z'), '2026-12-21T15:00:00.000Z');
  assert.equal(after(3, '2026-12-21T15:00:00Z'), '2026-12-22T15:00:00.000Z');
  assert.equal(after(9, '2026-12-28T15:00:00Z'), '2026-12-29T15:00:00.000Z');
  const again = nextCall({ runs, called: { at: runs, misses: 1 }, now: runs });
  assert.equal(again.again, true, 'and it is written down that it is not the first time');
});

test('something new does not wait for the next try of something old', () => {
  const called = { at: at('2026-12-21T12:00:00Z'), misses: 3 };
  const call = nextCall({ ...VISITED, last: { ...VISITED.last, next: at('2026-12-21T12:00:00Z') }, called, asked: at('2026-12-21T12:10:00Z'), now: at('2026-12-21T12:10:00Z') });
  assert.deepEqual([iso(call.at), call.why], ['2026-12-21T12:10:00.000Z', ['asked', 'time']]);
});

test('twelve calls a day at most, but for what they ask for by hand', () => {
  const now = at('2026-12-21T12:00:00Z');
  const calls = Array.from({ length: WAKE.most }, (_, index) => now - (index + 1) * HOUR);
  assert.equal(next({ calls, happened: ['refused'] }).at, iso(now - WAKE.most * HOUR + 24 * HOUR));
  assert.equal(next({ calls, asked: now }).at, iso(now));
});

test('one that is here is not called on top of its work', () => {
  const now = at('2026-12-21T12:00:00Z');
  assert.equal(next({ happened: ['refused'], here: now + 5 * MINUTE }).at, iso(now + 5 * MINUTE));
  assert.equal(next({ happened: ['refused'], visit: now + HOUR }).at, iso(now + HOUR), 'nor while it is on a visit to another business');
  assert.equal(next({ asked: now, visit: now + HOUR }).at, iso(now), 'but for what they ask for by hand');
});

test('a visit that nobody ended is taken up again once it is over', () => {
  const left = { began: at('2026-12-21T11:00:00Z'), until: at('2026-12-21T14:00:00Z') };
  assert.deepEqual(next({ left }), { at: '2026-12-21T14:00:00.000Z', why: ['half'], again: false });
  assert.deepEqual(next({ left, last: null }), { at: '2026-12-21T14:00:00.000Z', why: ['half'], again: false }, 'the first one, too');
});

test('when it should have been here, for whoever looks after the ads meanwhile', () => {
  assert.equal(iso(expectedAt(VISITED)), '2026-12-22T07:00:00.000Z');
  assert.equal(iso(expectedAt({ ...VISITED, last: { ...VISITED.last, next: at('2027-01-05T07:00:00Z') } })), '2026-12-22T07:00:00.000Z', 'with ads on, the next morning');
  assert.equal(iso(expectedAt({ ...VISITED, last: null })), '2026-12-20T10:00:00.000Z', 'one that never came, since it could');
  assert.equal(iso(expectedAt({ ...VISITED, left: { began: 0, until: at('2026-12-21T14:00:00Z') } })), '2026-12-21T14:00:00.000Z');
});

test('what happened is told from two pictures of how things stand', () => {
  const ad = (id, more = {}) => ({ id, launch: 'l1', standing: 'running', spend: 10, results: 0, ...more });
  const picture = (ads, more = {}) => pictureOf({ ads, ...more });
  const before = picture([ad('a'), ad('b')], { videos: ['c@1'], answered: ['q1'] });
  const said = (ads, more, how) => whatHappened(before, picture(ads, { videos: ['c@1'], answered: ['q1'], ...more }), how);
  assert.deepEqual(said([ad('a'), ad('b')]), [], 'nothing');
  assert.deepEqual(whatHappened(null, before), [], 'nor when nobody knows how it was');
  assert.deepEqual(said([ad('a', { refused: true }), ad('b')]), ['refused']);
  assert.deepEqual(said([ad('a', { standing: 'broke' }), ad('b')]), ['broke']);
  assert.deepEqual(said([ad('a', { results: 1 }), ad('b')], {}, { sells: true }), ['first']);
  assert.deepEqual(said([ad('a', { results: 1 }), ad('b')]), [], 'a signup waits until the morning');
  assert.deepEqual(said([ad('a', { spend: 61 }), ad('b')], {}, { most: 60 }), ['spent']);
  assert.deepEqual(said([ad('a', { spend: 61, results: null }), ad('b')], {}, { most: 60 }), [], 'of what nobody counts nothing is said');
  assert.deepEqual(said([ad('a', { spend: 61, standing: 'off' }), ad('b')], {}, { most: 60 }), [], 'nor of one that is off');
  assert.deepEqual(whatHappened(picture([ad('a', { spend: 61 })]), picture([ad('a', { spend: 90 })]), { most: 60 }), [], 'once');
  assert.deepEqual(whatHappened(picture([ad('a', { spend: 61 })]), picture([ad('a', { spend: 121 })]), { most: 60 }), ['spent'], 'and again when it is twice that');
  assert.deepEqual(said([ad('a', { standing: 'over' }), ad('b', { standing: 'off' })]), ['over']);
  assert.deepEqual(said([ad('a'), ad('b')], { videos: ['c@1', 'c@2'] }), ['video']);
  assert.deepEqual(said([ad('a'), ad('b')], { answered: ['q1', 'q2'] }), ['answered']);
  assert.deepEqual(whatHappened(picture([{ ...ad('a'), launch: 'old', refused: true }]), picture([ad('a')])), [], 'an ad of a new launch is another ad');
});

test('what it is told: why, and what to do, in words of ours', () => {
  const text = wordsFor(['morning', 'refused']);
  assert.equal(text, `OpenAdStudio calls you because ${WHY.refused} and ${WHY.morning}. Call status of OpenAdStudio and do what it says comes next. If you run their ads, that is agency {"action":"begin"}, what it tells you to do, and agency {"action":"end"}. Nobody is here to answer you: decide by yourself and ask nothing.`);
  assert.match(wordsFor(['asked'], { business: 'canoe' }), /Open their business first: business \{"action":"open","id":"canoe"\}\. Call status/);
  assert.match(wordsFor(['asked', 'refused', 'time']), /because they asked for something on the dashboard, TikTok turned an ad down and it is when/);
  for (const words of [...Object.values(WHY), STANDING, text]) assert.doesNotMatch(words, /—/);
});

test('the address says who it is of, and anything else is somebody else\'s', () => {
  const door = (url, key = 'k') => addressOf({ url, key }).door;
  assert.equal(door('https://api.anthropic.com/v1/claude_code/routines/trig_01ABCdef/fire'), 'claude');
  assert.equal(door('https://api2.cursor.sh/automations/webhook/abc'), 'cursor');
  assert.equal(door('https://claw.example/hooks/agent'), 'openclaw');
  assert.equal(door('https://hermes.example/webhooks/ads'), 'hermes');
  assert.equal(door('https://hooks.zapier.com/hooks/catch/1/2/'), 'other');
  assert.equal(door('https://api.anthropic.com/v1/messages'), 'other', 'nothing else of theirs is Claude\'s task');
  assert.equal(addressOf({ url: ' https://hooks.example/a?b=c ' }).url, 'https://hooks.example/a?b=c');
});

test('the key is taken however it was copied', () => {
  const key = (text) => addressOf({ url: 'https://hooks.example/a', key: text }).key;
  assert.equal(key(' abc '), 'abc');
  assert.equal(key('Bearer abc'), 'abc');
  assert.equal(key('Authorization: Bearer abc'), 'abc');
  assert.equal(key(''), null);
  assert.throws(() => key('a b'), /Copy it again/);
  assert.throws(() => key('añb'), /Copy it again/);
  assert.throws(() => key('a\nx-evil: 1'), /Copy it again/);
  assert.throws(() => addressOf({ url: 'https://api2.cursor.sh/automations/webhook/abc' }), /Cursor needs its key as well/);
});

test('it only calls addresses of the open internet, with https', () => {
  for (const url of ['', 'hooks.example', 'http://hooks.example/a', 'https://user:pass@hooks.example/a', 'ftp://hooks.example/a', 'javascript:alert(1)']) assert.throws(() => addressOf({ url }), /https:\/\//, url);
  for (const url of ['https://localhost/a', 'https://127.0.0.1/a', 'https://10.0.0.4/a', 'https://[::1]/a', 'https://printer.local/a', 'https://box.tail1.ts.net/a', 'https://hooks.example:8443/a', 'https://169.254.169.254/latest']) assert.throws(() => addressOf({ url }), /on the internet/, url);
  assert.throws(() => addressOf({ url: `https://hooks.example/${'a'.repeat(3000)}` }), /whole address/);
  assert.throws(() => addressOf(), /whole address/);
});

test('each is called as its own pages say', () => {
  const words = { text: 'Come.', id: 'wake_1', at: '2026-12-21T12:00:00.000Z', why: ['time'] };
  const call = (url, key = 'secret') => callOf(addressOf({ url, key }), words);

  const claude = call('https://api.anthropic.com/v1/claude_code/routines/trig_01ABCdef/fire');
  assert.deepEqual(claude.body, { text: 'Come.' });
  assert.equal(claude.headers.authorization, 'Bearer secret');
  assert.equal(claude.headers['anthropic-version'], '2023-06-01');

  assert.deepEqual(call('https://claw.example/hooks/agent').body, { message: 'Come.', name: 'OpenAdStudio' });
  assert.equal(call('https://api2.cursor.sh/automations/webhook/abc').body.context, 'Come.');

  const hermes = call('https://hermes.example/webhooks/ads');
  assert.equal(hermes.headers.authorization, undefined, 'its key signs, and is never sent');
  assert.equal(JSON.stringify(hermes.headers).includes('secret'), false);
  const expected = createHmac('sha256', 'secret').update(`wake_1.${at(words.at) / 1000}.${JSON.stringify(hermes.body)}`).digest('base64');
  assert.equal(hermes.headers['webhook-signature'], `v1,${expected}`);

  const other = call('https://hooks.example/a');
  assert.deepEqual([other.body.text, other.body.message, other.body.context], ['Come.', 'Come.', 'Come.']);
  assert.equal(other.headers.authorization, 'Bearer secret');
  assert.match(other.headers['webhook-signature'], /^v1,/);
  assert.deepEqual(call('https://hooks.example/a', null).headers, {}, 'and with no key there is nothing to sign with');
});

test('a secret of Standard Webhooks signs with what comes after its prefix', () => {
  const raw = Buffer.from('a key of thirty-two bytes, or so');
  const said = signed({ key: `whsec_${raw.toString('base64')}`, id: 'm1', at: '2026-12-21T12:00:00.000Z', body: '{}' });
  assert.equal(said['webhook-signature'], `v1,${createHmac('sha256', raw).update(`m1.${at('2026-12-21T12:00:00.000Z') / 1000}.{}`).digest('base64')}`);
  assert.deepEqual([said['webhook-id'], said['webhook-timestamp']], ['m1', String(at('2026-12-21T12:00:00.000Z') / 1000)]);
});

test('how a call went is said in words, and nothing of the answer is repeated', () => {
  assert.deepEqual(answerTo('other', { status: 202, text: 'anything' }), { ok: true, words: null, link: null });
  const taken = answerTo('claude', { status: 200, text: '{"type":"routine_fire","claude_code_session_url":"https://claude.ai/code/session_01AB-c"}' });
  assert.deepEqual(taken, { ok: true, words: null, link: 'https://claude.ai/code/session_01AB-c' });
  assert.equal(answerTo('claude', { status: 200, text: '{"claude_code_session_url":"https://evil.example/code/x"}' }).link, null);
  assert.equal(answerTo('other', { status: 200, text: '{"claude_code_session_url":"https://claude.ai/code/x"}' }).link, null);
  for (const [status, words] of [[401, /key is not good/], [403, /key is not good/], [404, /nothing at that address/], [410, /nothing at that address/], [429, /too often/], [302, /another one/], [500, /could not take/], [400, /\(400\)/]]) {
    const { ok, words: said } = answerTo('claude', { status, text: '<script>oops</script>' });
    assert.equal(ok, false);
    assert.match(said, words);
    assert.match(said, /Claude|address/);
    assert.doesNotMatch(said, /oops/);
  }
  assert.deepEqual(Object.keys(DOORS), ['claude', 'cursor', 'openclaw', 'hermes', 'events', 'other']);
});
