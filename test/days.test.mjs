// What each ad did on each day, as TikTok tells it: what is added up, what is kept when it can no longer be asked for, and
// that a number nobody gave is never a zero. Upload-Post is a stand-in.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-days-test-'));
process.env.OPENADSTUDIO_HOME = dir;
process.env.OPENADSTUDIO_UPLOAD_POST_MCP = 'https://upload-post.test/mcp';
process.env.UPLOAD_POST_API_KEY = 'test-key';
delete process.env.FAL_KEY;

const { writeJson } = await import('../server/config.mjs');
const { addDays, dayIn } = await import('../server/clock.mjs');
const days = await import('../server/days.mjs');
const { setConversion } = await import('../server/counting.mjs');
const { workspaceDir } = await import('../server/workspace.mjs');
after(() => rmSync(dir, { recursive: true, force: true }));

const zone = 'America/New_York';
const today = () => dayIn(zone);
const at = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
const file = (...name) => join(workspaceDir(), ...name);
const launchOf = (id, more = {}) => ({
  version: 1, id, created_at: at(-200), plan_hash: 'p', name: 'Calm', posts: {}, creatives: {}, status: 'live', step: 'Running', error: null, videos: {}, live_since: at(-72),
  settings: { mode: 'ad', goal: 'signups', advertiser_id: '7000001', countries: ['US'], daily_budget: 20, days: 4, landing_url: 'https://acme.example/', hooks: ['dinner'] },
  account: { id: '7000001', name: 'Acme', currency: 'USD', timezone: zone }, campaign: { id: 'c1', name: 'c', smart: true }, adgroup: { id: 'g1', name: 'g', starts_at: at(-72), ends_at: at(24) },
  ads: { dinner: { id: 'a-dinner', name: 'dinner', label: 'Dinner', state: 'running', pixel_id: '60000001' } }, ...more,
});

let calls = [];
let rows = [];
let refuse = null;
const row = (id, ago, metrics) => ({ dimensions: { ad_id: id, stat_time_day: `${addDays(today(), -ago)} 00:00:00` }, metrics });
const ANSWERS = {
  smart_plus_list_ads: () => ({ ads: [{ smart_plus_ad_id: 'a-dinner', creative_list: [{ smart_plus_creative_id: '9001' }, { smart_plus_creative_id: '9002' }] }] }),
  insights: (args) => ({ rows: rows.filter(({ dimensions }) => dimensions.stat_time_day.slice(0, 10) >= (args.params?.start ?? args.start_date ?? args.start ?? '')), currency: 'USD' }),
  api_get: () => ({ data: { list: [{ dimensions: { ad_id: '9001', stat_time_day: `${addDays(today(), -1)} 00:00:00` }, metrics: { complete_payment: '1', total_complete_payment_rate: '24' } }] } }),
  pixels: () => ({ pixels: [] }),
};
globalThis.fetch = async (url, init = {}) => {
  assert.equal(new URL(url).host, 'upload-post.test');
  const reply = (body, headers = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } });
  if (init.method === 'DELETE') return new Response(null, { status: 204 });
  const message = JSON.parse(init.body);
  if (message.method === 'initialize') return reply({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18' } }, { 'mcp-session-id': 's' });
  if (message.method !== 'tools/call') return new Response('', { status: 202 });
  const { action = message.params.name, ...args } = message.params.arguments;
  calls.push({ action, ...args });
  const no = refuse?.(action, args);
  if (no) return reply({ jsonrpc: '2.0', id: message.id, result: { isError: true, structuredContent: { result: { success: false, status: 400, message: no } }, content: [{ type: 'text', text: JSON.stringify({ success: false, status: 400, message: no }) }] } });
  return reply({ jsonrpc: '2.0', id: message.id, result: { structuredContent: { result: { success: true, ...ANSWERS[action]?.(args) } } } });
};

beforeEach(() => {
  calls = [];
  refuse = null;
  rows = [
    row('9001', 1, { spend: '12.10', impressions: '900', clicks: '10', video_watched_2s: '200', video_watched_6s: '60', video_views_p100: '9', user_registration: '2', complete_payment: '1' }),
    row('9002', 1, { spend: '7.90', impressions: '100', clicks: '5', video_watched_2s: '20', video_watched_6s: '10', video_views_p100: '1', user_registration: '1', complete_payment: '0' }),
    row('9001', 0, { spend: '3', impressions: '80', clicks: '1' }),
    row('4004', 0, { spend: '99' }),
  ];
  for (const folder of ['launch', 'results']) rmSync(file(folder), { recursive: true, force: true });
  rmSync(file('conversion.json'), { force: true });
  writeJson(file('launch', 'launch.json'), launchOf('now'));
});

test('an ad is the sum of its creatives, by day, and what TikTok did not say is not a zero', async () => {
  const read = await days.fetchDays();
  assert.deepEqual(read.rows.map(({ hook, day, spend, impressions, clicks, signups, sales, results }) => [hook, day, spend, impressions, clicks, signups, sales, results]), [
    ['dinner', addDays(today(), -1), 20, 1000, 15, 3, 1, 3],
    ['dinner', today(), 3, 80, 1, null, null, null],
  ], 'and an ad that is not theirs is left out');
  assert.deepEqual([read.currency, read.kind, read.told, read.zone], ['USD', 'signup', true, zone]);
  assert.deepEqual(days.readDays(), read);
});

test('when they sell, what counts is the sales, with what they were worth, and without that report the sales are still there', async () => {
  setConversion({ kind: 'purchase', most: 40 }, { currency: 'USD' });
  const [first] = (await days.fetchDays()).rows;
  assert.deepEqual([first.signups, first.results, first.value], [3, 1, 24]);
  rmSync(file('results'), { recursive: true, force: true });
  refuse = (action) => (action === 'api_get' ? 'No permission for this report.' : null);
  const [again] = (await days.fetchDays()).rows;
  assert.deepEqual([again.results, again.value], [1, null]);
});

test('days that TikTok can no longer give stay as they were, and the ones it gives again are the new ones', async () => {
  const long = addDays(today(), -40);
  const old = { launch: 'now', hook: 'dinner', day: long, spend: 11, impressions: 5, views_2s: 0, views_6s: 0, finished: 0, clicks: 0, signups: 1, sales: 0, results: 1, value: null };
  writeJson(file('launch', 'launch.json'), launchOf('now', { live_since: at(-24 * 41) }));
  writeJson(file('results', 'days.json'), { version: 1, at: at(-3), rows: [old, { ...old, day: addDays(today(), -1), spend: 1 }, { ...old, launch: 'away', day: addDays(today(), -9), spend: 7 }] });
  const { rows: kept } = await days.fetchDays();
  assert.deepEqual(kept.map(({ launch, day, spend }) => [launch, day, spend]), [['now', long, 11], ['away', addDays(today(), -9), 7], ['now', addDays(today(), -1), 20], ['now', today(), 3]]);
});

test('what an ad had spent stays when TikTok says nothing of it any more', async () => {
  await days.fetchDays();
  // Deleted there, its days are in no report.
  rows = [];
  const { rows: kept } = await days.fetchDays();
  assert.deepEqual(kept.map(({ hook, day, spend }) => [hook, day, spend]), [['dinner', addDays(today(), -1), 20], ['dinner', today(), 3]]);
});

test('a launch that was put away is read until all it spent is known, of any ad account in the same money, and one that cannot be read stops nothing', async () => {
  const away = (id, more = {}) => writeJson(file('launch', 'history', `${id}.json`), launchOf(id, { created_at: at(-60), live_since: at(-50), account: { id: '7000009', name: 'Other', currency: 'USD', timezone: zone }, adgroup: { id: `g-${id}`, name: 'g', starts_at: at(-50), ends_at: at(48) }, ads: { vows: { id: `a-${id}`, name: 'vows', label: 'Vows', state: 'paused', off_at: at(-10) } }, ...more }));
  writeJson(file('launch', 'launch.json'), launchOf('now', { created_at: at(-9.6), live_since: at(-9.5) }));
  away('before');
  away('euros', { account: { id: '7000008', name: 'Euros', currency: 'EUR', timezone: zone } });
  const asked = () => [...new Set(calls.filter(({ action }) => action === 'insights').map((call) => call.advertiser_id))];
  const dayOf = (hours) => ({ version: 1, at: at(-1), read: { before: at(hours), now: at(-1) }, rows: [] });

  // Read an hour after its last ad went off: TikTok had not told all of it. Eleven hours more, and it had.
  writeJson(file('results', 'days.json'), dayOf(-9));
  await days.fetchDays();
  assert.deepEqual(asked().sort(), ['7000001', '7000009'], 'what is billed in other money is another budget');

  // Its account is not connected any more: it counts as not read, and the rest is there.
  calls = [];
  writeJson(file('results', 'days.json'), dayOf(-9));
  refuse = (action, args) => (args.advertiser_id === '7000009' ? 'No permission.' : null);
  const { rows: kept, read } = await days.fetchDays();
  assert.deepEqual([kept.length, read.before === dayOf(-9).read.before || Date.parse(read.before) < Date.now() - 8 * 3_600_000], [2, true]);
});

test('with TikTok not answering the last ones are given, saying so, and with none before it is said', async () => {
  const read = await days.fetchDays();
  refuse = () => 'Down.';
  const late = await days.daysNow({ least: 0 });
  assert.deepEqual(late.rows, read.rows);
  assert.match(late.late, /did not give the numbers of each day/);
  // Read a moment ago, nobody is asked again.
  calls = [];
  assert.equal((await days.daysNow()).late, undefined);
  assert.deepEqual(calls, []);
  rmSync(file('results'), { recursive: true, force: true });
  await assert.rejects(days.daysNow(), /did not give the numbers of each day/);
  rmSync(file('launch'), { recursive: true, force: true });
  await assert.rejects(days.daysNow(), /Turn the ads on first/);
});
