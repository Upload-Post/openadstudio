// More than a hundred ads (uploadpost.mjs): TikTok gives them by pages and takes a hundred ids in one asking. One that is
// left out would read as deleted, and nobody would turn it off. Upload-Post is a stand-in.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-many-test-'));
process.env.OPENADSTUDIO_HOME = dir;
process.env.OPENADSTUDIO_UPLOAD_POST_MCP = 'https://upload-post.test/mcp';
process.env.UPLOAD_POST_API_KEY = 'test-key';
delete process.env.FAL_KEY;
globalThis.fetch = async () => {
  throw new Error('No network in these tests.');
};
const { withUploadPost } = await import('../server/uploadpost.mjs');
after(() => rmSync(dir, { recursive: true, force: true }));

let calls = [];
/** How many ads there are, and whether a page can be asked for at all. */
let many = 0;
let pages = true;
const all = () => Array.from({ length: many }, (_, at) => ({ smart_plus_ad_id: `a${at}`, ad_id: `a${at}`, adgroup_id: `g${at}` }));
const page = ({ page: number = 1, page_size: size = 10 }, items) => items.slice((pages ? number - 1 : 0) * size, (pages ? number : 1) * size);
const ANSWERS = {
  ads: ({ params }) => ({ ads: page(params, all()) }),
  smart_plus_list_ads: ({ params }) => {
    const { adgroup_ids: ids } = params.filtering;
    assert.ok(!ids || ids.length <= 100, 'TikTok takes no more than a hundred');
    return { ads: page(params, all().filter((ad) => !ids || ids.includes(ad.adgroup_id))) };
  },
  insights: ({ params, ids = params.ids }) => {
    assert.ok(ids.split(',').length <= 100);
    return { currency: 'EUR', totals: { spend: 1 }, rows: ids.split(',').map((id) => ({ dimensions: { ad_id: id }, metrics: { spend: '1' } })) };
  },
  api_get: ({ params }) => {
    const ids = JSON.parse(params.filtering[0].filter_value);
    const days = params.dimensions.length > 1 ? 30 : 1;
    assert.ok(ids.length <= 100 && ids.length * days <= params.page_size);
    return { data: { list: ids.flatMap((id) => Array.from({ length: days }, (_, at) => ({ dimensions: { ad_id: id.replace('a', '7000'), stat_time_day: `2026-12-${String(at + 1).padStart(2, '0')} 00:00:00` }, metrics: { complete_payment: '1', value: '24' } }))) } };
  },
};
const fetchImpl = async (url, init = {}) => {
  const reply = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'mcp-session-id': 's' } });
  if (init.method === 'DELETE') return new Response(null, { status: 204 });
  const message = JSON.parse(init.body);
  if (message.method === 'initialize') return reply({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18' } });
  if (message.method !== 'tools/call') return new Response('', { status: 202 });
  const { action, ...args } = message.params.arguments;
  calls.push({ action, ...args });
  return reply({ jsonrpc: '2.0', id: message.id, result: { structuredContent: { result: { success: true, ...ANSWERS[action](args) } } } });
};
const up = (fn) => withUploadPost(fn, { fetchImpl });
beforeEach(() => {
  calls = [];
  pages = true;
});

test('a list goes on for as long as its pages come full, and a short one is asked for once', async () => {
  for (const [there, asked] of [[7, 1], [100, 2], [230, 3]]) {
    many = there;
    calls = [];
    const ads = await up((it) => it.smart.list('ads', '7000001'));
    assert.deepEqual([ads.length, new Set(ads.map((ad) => ad.smart_plus_ad_id)).size, calls.length], [there, there, asked]);
    assert.equal((await up((it) => it.list('ads', '7000001', { adgroup_id: 'g' }))).length, there);
  }
  assert.deepEqual(calls.slice(0, 3).map(({ params }) => params.page), [undefined, 2, 3], 'the first asking is as it always was');
});

test('a service that gives the same page again is asked for no more', async () => {
  many = 230;
  pages = false;
  assert.equal((await up((it) => it.smart.list('ads', '7000001'))).length, 100);
  assert.equal(calls.length, 2);
});

test('more than a hundred ad groups, or ads in a report, are asked for by hundreds', async () => {
  many = 230;
  const ids = all().map((ad) => ad.smart_plus_ad_id);
  const ads = await up((it) => it.smart.list('ads', '7000001', { adgroup_ids: all().map((ad) => ad.adgroup_id) }));
  assert.deepEqual(ads.map((ad) => ad.smart_plus_ad_id), ids);
  const span = { ids, start: '2026-12-01', end: '2026-12-30' };
  const said = await up((it) => it.insights('7000001', span));
  assert.deepEqual([said.currency, said.rows.length], ['EUR', 230]);
  const report = { count: 'complete_payment', value: 'value' };
  assert.equal((await up((it) => it.counted('7000001', { ...span, report, daily: true }))).length, 230 * 30);
  assert.equal(Object.keys(await up((it) => it.counted('7000001', { ...span, report }))).length, 230);
});
