// Launching filmed scenes (launch.mjs, results.mjs): TikTok's AI label on both kinds of campaign, the video that runs
// kept with the launch, what the pages are told once the plan is another, and what a review sends to film next.
// Upload-Post is a stand-in; no network, no money, no ffmpeg.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-films-launch-test-'));
process.env.OPENADSTUDIO_HOME = dir;
process.env.OPENADSTUDIO_FFMPEG = join(dir, 'no-ffmpeg');
process.env.OPENADSTUDIO_FFPROBE = join(dir, 'no-ffprobe');
process.env.OPENADSTUDIO_UPLOAD_POST_MCP = 'https://upload-post.test/mcp';
process.env.OPENADSTUDIO_BRAND = 'off';
process.env.UPLOAD_POST_API_KEY = 'test-key';
delete process.env.FAL_KEY;
globalThis.fetch = async () => {
  throw new Error('No network in these tests.');
};
after(() => rmSync(dir, { recursive: true, force: true }));

const { readJson, writeJson } = await import('../server/config.mjs');
const studio = await import('../server/studio.mjs');
const launch = await import('../server/launch.mjs');
const results = await import('../server/results.mjs');
const script = await import('../server/script.mjs');
const { TASKS } = await import('../server/tasks.mjs');
const { workspaceDir } = await import('../server/workspace.mjs');

const PIXEL = '7400000000000000009';
const out = (...name) => join(studio.creativeDir(), 'out', ...name);
const inLaunch = (...name) => join(workspaceDir(), 'launch', ...name);

const scene = (id, name, first) => ({
  id,
  name,
  idea: 'Nobody calls the barber any more, and she likes it.',
  seconds: 6,
  people: [{ id: 'ana', name: 'Ana', who: 'Woman aged 34, short dark hair.', voice: 'a warm alto' }, { id: 'friend', name: 'Her friend', who: 'Man aged 35.', voice: 'a curious tenor', unseen: true }],
  place: 'A small kitchen in the morning.',
  light: 'Soft daylight from a window.',
  lines: [{ who: 'ana', say: first, from: 0, to: 1.7, how: 'pleased' }, { who: 'friend', say: 'So who books people in?', from: 1.8, to: 3 }, { who: 'ana', say: 'They do, on Slotly.', from: 3.1, to: 4.4 }],
  action: [{ from: 4.4, to: 6, what: 'She smiles and looks out of the window.' }],
  stage: {
    set: { kind: 'room', wall: '#DCD3C4', floor: '#6B5646', size: [4, 2.8, 4] },
    people: [{ id: 'ana', at: [0, 0, 0], turn: 0, pose: 'stand', skin: '#DDAE86', hair: 'short', top: '#2F6B4A', bottom: '#2A2D35', moves: [{ from: 0, to: 0, do: 'look', target: 'camera' }] }],
    things: [],
    camera: [{ at: 0, on: 'ana', shot: 'close', angle: 0 }],
  },
  cards: { title: 'Slotly', items: [{ on: 'Slotly', title: 'They book', line: 'From your link' }] },
  end: { title: 'Fewer calls.', second: 'More haircuts.', button: 'Start free', url: 'slotly.example' },
});
const QUIET = scene('quiet', 'The quiet phone', 'My phone has been quiet all day.');
const GARAGE = scene('garage', 'The garage', 'Who is minding the shop?');
const savePlan = (...hooks) => writeJson(join(studio.creativeDir(), 'plan.json'), { kind: 'acted', version: 3, test: { pattern_id: null, statement: 'A phone that never rings', metric: 'Signups' }, modelled_on: null, concept: 'A phone that never rings.', language: 'en', hooks, caption: 'The phone stopped ringing.', landing_url: 'https://slotly.example/', call_to_action: 'SIGN_UP', needs: [], notes: [] });
/** A finished film, as Create leaves it: the video, its still and what is written down about both. */
function film(id, byte = 7) {
  const { plan } = studio.readPlan();
  const hook = plan.hooks.find((item) => item.id === id);
  mkdirSync(out(), { recursive: true });
  writeFileSync(out(`${id}.mp4`), Buffer.alloc(4096, byte));
  writeFileSync(out(`${id}.jpg`), Buffer.alloc(2048, byte));
  writeJson(out(`${id}.json`), { kind: 'acted', hook: id, say: hook.say, show: hook.show, seconds: 6, bytes: 4096, plan_hash: studio.planHash(plan), version_hash: studio.versionHash(plan, id), take: script.takeKey(plan, hook), made_at: new Date().toISOString() });
}

const refuse = (status, body) => Object.assign(new Error('refused'), { refusal: `Upload-Post API POST /uploadposts/ads/tiktok failed (${status}): ${JSON.stringify({ success: false, ...body })}` });

/** Upload-Post as far as a launch needs it. `seen` gets every call; `over` answers one action in its place. */
function uploadPost(seen = [], over = {}) {
  const ads = [];
  const add = (ad_name, idKey) => (ads.push({ [idKey]: String(900 + ads.length), ad_name, operation_status: 'DISABLE', secondary_status: 'AD_STATUS_AUDIT' }), ads.at(-1)[idKey]);
  const actions = {
    accounts: () => ({ accounts: [{ advertiser_id: '7000000000000000001', name: 'Slotly Ads', currency: 'EUR', default: true, reauth_required: false, profiles: ['slotly'] }], count: 1 }),
    identities: () => ({ identities: [{ identity_id: 'idt-1', identity_type: 'TT_USER', display_name: 'Slotly' }] }),
    locations: () => ({ countries: [{ country: 'US', location_id: '1' }] }),
    pixels: () => ({ pixels: [{ pixel_id: PIXEL, pixel_code: 'C1', name: 'slotly.example' }] }),
    audiences: () => ({ audiences: [] }),
    interests: () => ({ interest_categories: [] }),
    campaigns: () => ({ campaigns: [] }),
    adgroups: () => ({ adgroups: [] }),
    ads: () => ({ ads }),
    smart_plus_list_ads: () => ({ ads }),
    creative_list_cta_recommendations: () => ({ cta_recommendations: [{ asset_content: 'Sign up', asset_ids: ['201902'] }] }),
    creative_create_portfolio: () => ({ creative_portfolio_id: '1850000000000000001' }),
    upload_video: () => ({ video_id: 'v-1' }),
    upload_image: () => ({ image_id: 'cover-1' }),
    create_campaign: () => ({ campaign_id: 'c1' }),
    create_adgroup: () => ({ adgroup_id: 'g1' }),
    create_ad: (args) => ({ ad_id: add(args.params.name, 'ad_id') }),
    api_call: (args) => ({ data: { ad_ids: [add(args.params.creatives[0].ad_name, 'ad_id')] } }),
    smart_plus_list_adgroups: () => ({ adgroups: [] }),
    smart_plus_create_campaign: () => ({ campaign_id: 'c1' }),
    smart_plus_create_adgroup: () => ({ adgroup_id: 'g1' }),
    smart_plus_create_ad: (args) => ({ smart_plus_ad_id: add(args.params.ad_name, 'smart_plus_ad_id') }),
    ...over,
  };
  const tools = {
    get_account_info: () => ({ email: 'owner@slotly.test', plan: 'advanced' }),
    list_users: () => ({ profiles: [{ username: 'slotly', social_accounts: { tiktok: { handle: 'slotly', display_name: 'Slotly', reauth_required: false } } }] }),
    create_media_upload: () => ({ upload_id: 'u1', upload_url: 'https://storage.test/put?sig=1' }),
    complete_media_upload: () => ({ media_url: 'https://media.test/u1.mp4' }),
  };
  return async (url, init = {}) => {
    const reply = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'mcp-session-id': 's1' } });
    if (init.method === 'DELETE') return new Response(null, { status: 204 });
    if (init.method === 'PUT') return new Response('', { status: 200 });
    const message = JSON.parse(init.body);
    if (message.method === 'initialize') return reply({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18' } });
    if (message.method !== 'tools/call') return new Response('', { status: 202 });
    const { name, arguments: args } = message.params;
    seen.push({ tool: name, action: args.action ?? null, args });
    try {
      const answer = tools[name] ? (over[name] ?? tools[name])(args) : actions[args.action](args);
      return reply({ jsonrpc: '2.0', id: message.id, result: { structuredContent: { result: { success: true, ...answer } } } });
    } catch (error) {
      if (!error.refusal) throw error;
      return reply({ jsonrpc: '2.0', id: message.id, result: { isError: true, content: [{ type: 'text', text: error.refusal }] } });
    }
  };
}
const PLAIN = { mode: 'ad', profile: 'slotly', countries: 'us', daily_budget: 25, days: 5 };
const SIGNUPS = { ...PLAIN, goal: 'signups', pixel_id: PIXEL };
const go = (settings, over, seen = []) => launch.prepare({ settings, fetchImpl: uploadPost(seen, over), pollMs: 1 }).then((made) => ({ made, seen, sent: (action) => seen.filter((item) => item.action === action).map((item) => item.args) }));

beforeEach(() => {
  for (const folder of [inLaunch(), out(), join(workspaceDir(), 'results')]) rmSync(folder, { recursive: true, force: true });
  savePlan(QUIET, GARAGE);
  film('quiet');
});

test('one film made out of two launches by itself, and TikTok is told it is made with AI (signups)', async () => {
  const { made, sent } = await go(SIGNUPS);
  assert.equal(made.status, 'paused');
  assert.deepEqual(made.settings.hooks, ['quiet'], 'the scene that was not filmed is nobody’s business');
  const [ad] = sent('smart_plus_create_ad');
  assert.equal(ad.params.creative_list[0].creative_info.aigc_disclosure_type, 'SELF_DISCLOSURE');
  assert.equal(ad.params.ad_text_list[0].ad_text, 'The phone stopped ringing.');
  assert.deepEqual([made.ads.quiet.ai_label, made.ads.quiet.label, made.ads.quiet.say], [true, 'The quiet phone', QUIET.lines[0].say]);
});

test('a label TikTok refuses does not stop the ad, and is not kept quiet', async () => {
  const no = (args) => {
    if (JSON.stringify(args).includes('SELF_DISCLOSURE')) throw refuse(400, { code: 'tiktok_ads_error', message: 'aigc_disclosure_type is not supported' });
    return { smart_plus_ad_id: '77' };
  };
  const { made, sent } = await go(SIGNUPS, { smart_plus_create_ad: no });
  const asked = sent('smart_plus_create_ad');
  assert.equal(asked.length, 2);
  assert.ok(!JSON.stringify(asked[1]).includes('aigc'));
  assert.notEqual(asked[0].params.idempotency_key, asked[1].params.idempotency_key, 'another body under the same key would be refused');
  assert.deepEqual([made.ads.quiet.id, made.ads.quiet.ai_label], ['77', false]);

  // The owner switched it on in TikTok Ads Manager: read back, the page stops asking.
  const row = { smart_plus_ad_id: '77', operation_status: 'DISABLE', creative_list: [{ creative_info: { aigc_disclosure_type: 'SELF_DISCLOSURE' } }] };
  assert.equal((await launch.refresh({ fetchImpl: uploadPost([], { smart_plus_list_ads: () => ({ ads: [row] }) }) })).ads.quiet.ai_label, true);
  assert.deepEqual([launch.hasAiLabel({}), launch.hasAiLabel({ aigc_disclosure_type: 'NOT_DECLARED' })], [null, false]);
});

test('a limit of calls or a doubt is not a refusal of the label: no second ad is asked for', async () => {
  const seen = [];
  await assert.rejects(go(SIGNUPS, { smart_plus_create_ad: () => { throw refuse(429, { code: 'rate_limited', message: 'Too many calls' }); } }, seen), /Too many calls/);
  assert.equal(seen.filter((item) => item.action === 'smart_plus_create_ad').length, 1);
  rmSync(inLaunch(), { recursive: true, force: true });
  const lost = [];
  await assert.rejects(go(SIGNUPS, { smart_plus_create_ad: () => { throw refuse(502, { code: 'write_outcome_unknown', message: 'No answer' }); } }, lost), /did not confirm/);
  assert.equal(lost.filter((item) => item.action === 'smart_plus_create_ad').length, 1);
});

test('a plain campaign tells TikTok through its own operation, and falls back to the plain ad', async () => {
  const { made, sent } = await go(PLAIN);
  const [call] = sent('api_call');
  assert.deepEqual([call.endpoint, call.method, call.advertiser_id], ['ad/create', 'POST', '7000000000000000001']);
  assert.equal(call.params.adgroup_id, 'g1');
  const [body] = call.params.creatives;
  assert.deepEqual([body.aigc_disclosure_type, body.operation_status, body.ad_format, body.video_id, body.image_ids, body.identity_id, body.call_to_action, body.ad_text], ['SELF_DISCLOSURE', 'DISABLE', 'SINGLE_VIDEO', 'v-1', ['cover-1'], 'idt-1', 'SIGN_UP', 'The phone stopped ringing.']);
  assert.match(body.landing_page_url, /utm_content=quiet/);
  assert.equal(sent('create_ad').length, 0);
  assert.equal(made.ads.quiet.ai_label, true);

  rmSync(inLaunch(), { recursive: true, force: true });
  const closed = await go(PLAIN, { api_call: () => { throw refuse(403, { code: 'forbidden', message: 'Not allowed' }); } });
  assert.equal(closed.sent('create_ad').length, 1);
  assert.equal(closed.made.ads.quiet.ai_label, false);

  // With a pixel the count of signups comes first: the ad is the one Upload-Post makes, and the label is left to the owner.
  rmSync(inLaunch(), { recursive: true, force: true });
  const counted = await go({ ...PLAIN, pixel_id: PIXEL });
  assert.equal(counted.sent('api_call').length, 0);
  assert.equal(counted.sent('create_ad')[0].params.pixel_id, PIXEL);
  assert.equal(counted.made.ads.quiet.ai_label, false);
});

test('what runs is kept, and goes on being shown when the plan is another', async () => {
  // A copy left by an earlier launch under the same name is not the one that is about to run.
  mkdirSync(inLaunch('videos'), { recursive: true });
  writeFileSync(inLaunch('videos', 'quiet.mp4'), Buffer.alloc(9, 1));
  await go(SIGNUPS);
  assert.deepEqual(readFileSync(inLaunch('videos', 'quiet.mp4')), readFileSync(out('quiet.mp4')));
  assert.ok(existsSync(inLaunch('videos', 'quiet.jpg')));
  const now = await launch.launchState();
  assert.equal(now.launch.ads.quiet.kept, true);
  assert.deepEqual([now.stale, now.waiting, now.videos[0].kind], [false, [], 'acted']);
  assert.ok(!('kept' in launch.readLaunch().ads.quiet), 'read from the disk each time, never written');

  // The other scene is filmed later: these ads stand, and it waits.
  await new Promise((done) => setTimeout(done, 5));
  film('garage');
  assert.deepEqual([(await launch.launchState()).stale, (await launch.launchState()).waiting], [false, ['garage']]);

  // The ads are on and the plan is a new one: nothing of what runs is hidden.
  writeJson(inLaunch('launch.json'), { ...launch.readLaunch(), status: 'live', live_since: new Date().toISOString() });
  savePlan({ ...GARAGE, id: 'bench', name: 'The bench' });
  rmSync(out(), { recursive: true, force: true });
  film('bench', 3);
  const later = await launch.launchState();
  assert.deepEqual([later.stale, later.waiting, later.launch.ads.quiet.kept], [false, ['bench'], true]);
  const rows = results.buildRows(launch.readLaunch(), { rows: [] }, {}, studio.readPlan().plan);
  assert.deepEqual([rows[0].label, rows[0].say, rows[0].show], ['The quiet phone', QUIET.lines[0].say, null]);

  // Paused, they make way for the new video.
  writeJson(inLaunch('launch.json'), { ...launch.readLaunch(), status: 'paused' });
  assert.equal((await launch.launchState()).stale, true);
});

test('the same video cut again is not a new one, and a scene the owner left out is nobody’s to launch', async () => {
  film('garage');
  await go(SIGNUPS);
  const state = async () => {
    const now = await launch.launchState();
    return { offered: now.videos.map((video) => video.hook), waiting: now.waiting, stale: now.stale };
  };
  assert.deepEqual(await state(), { offered: ['quiet', 'garage'], waiting: [], stale: false });
  // Recut as it was (a fix in how videos are cut): made now, and the very video that runs.
  await new Promise((done) => setTimeout(done, 5));
  const record = readJson(out('quiet.json'));
  writeJson(out('quiet.json'), { ...record, version_hash: 'cut-another-way', made_at: new Date().toISOString(), first_made_at: record.made_at });
  assert.deepEqual((await state()).waiting, []);
  writeJson(out('quiet.json'), record);

  // Left out on Create after the ads were made: they go on as they were, and a new launch is offered only the other one.
  savePlan({ ...QUIET, off: true }, GARAGE);
  assert.deepEqual(await state(), { offered: ['quiet', 'garage'], waiting: [], stale: false });
  rmSync(inLaunch(), { recursive: true, force: true });
  assert.deepEqual((await state()).offered, ['garage']);
  assert.deepEqual((await go(SIGNUPS)).made.settings.hooks, ['garage']);
  // One that stopped halfway has its campaign on TikTok: it goes on with the scene it was made with, left out since or not.
  savePlan(QUIET, GARAGE);
  rmSync(inLaunch(), { recursive: true, force: true });
  const refused = { smart_plus_create_ad: () => { throw refuse(400, { code: 'tiktok_ads_error', message: 'Not today' }); } };
  await assert.rejects(go({ ...SIGNUPS, hooks: ['quiet'] }, refused), /Not today/);
  savePlan({ ...QUIET, off: true }, GARAGE);
  assert.deepEqual((await state()).offered, ['quiet', 'garage']);
  assert.equal(await TASKS['launch-ads'].ready(null, { launch: { ...SIGNUPS, hooks: ['quiet'] } }), null, 'the page may ask for it');
  assert.deepEqual((await go(SIGNUPS)).made.settings.hooks, ['quiet']);
  rmSync(inLaunch(), { recursive: true, force: true });

  savePlan({ ...QUIET, off: true }, { ...GARAGE, off: true });
  const seen = [];
  await assert.rejects(go(SIGNUPS, {}, seen), /Every scene that is filmed is left out\. Put one back on Create first\./);
  assert.deepEqual(seen.filter((item) => /create|upload/.test(`${item.tool} ${item.action}`)), [], 'nothing was made or sent');
});

test('an ad from before its words were kept takes them from the plan, or from the last numbers', () => {
  const old = { settings: { hooks: ['h1'] }, ads: { h1: { id: '1', state: 'running' } } };
  const plan = { hooks: [{ id: 'h1', say: 'The plan says.', show: 'Shown' }] };
  const row = (...given) => (([one]) => [one.say, one.show])(results.buildRows(old, { rows: [] }, {}, ...given));
  assert.deepEqual(row(plan), ['The plan says.', 'Shown']);
  assert.deepEqual(row(null, [{ hook: 'h1', say: 'It said.' }]), ['It said.', null]);
  // A plan written since uses the same name for something else: the ad says what it said when its numbers were first read.
  assert.deepEqual(row(plan, [{ hook: 'h1', say: 'It said.', show: 'As it was' }]), ['It said.', 'As it was']);
  assert.deepEqual(row(plan, [{ hook: 'h1', say: 'The plan says.', show: null }]), ['The plan says.', 'Shown']);
});

test('the plan tells of an ad only while its scene is the one that ran', async () => {
  const { made } = await go(SIGNUPS);
  const { plan } = studio.readPlan();
  assert.equal(made.ads.quiet.take, script.takeKey(plan, plan.hooks[0]));
  const latest = join(workspaceDir(), 'results', 'latest.json');
  const newer = () => {
    results.markNewer();
    return readJson(latest).rows.map((row) => row.plan_is_newer ?? false);
  };
  mkdirSync(join(workspaceDir(), 'results'), { recursive: true });
  writeJson(latest, { version: 1, launch_id: made.id, rows: results.buildRows(made, { rows: [] }), totals: {}, verdict: { state: 'tie', text: 'It ran alone.' } });
  assert.deepEqual(newer(), [false]);
  // Another closing card is the same scene; another place under the same name and the same first line is not.
  savePlan({ ...QUIET, end: { title: 'No calls.', url: 'slotly.example' } });
  assert.deepEqual(newer(), [false]);
  savePlan({ ...QUIET, place: 'A beach at night.' });
  assert.deepEqual(newer(), [true]);
  savePlan(GARAGE);
  assert.deepEqual(newer(), [false], 'a plan without that name says nothing of it, and the mark goes');
  // An ad that kept no film is told by its first line.
  writeJson(inLaunch('launch.json'), { ...launch.readLaunch(), ads: { quiet: { id: '1', say: QUIET.lines[0].say } } });
  savePlan({ ...QUIET, place: 'A beach at night.' });
  assert.deepEqual(newer(), [false]);
  savePlan({ ...QUIET, lines: [{ who: 'ana', say: 'Another first line.', from: 0, to: 1.7 }] });
  assert.deepEqual(newer(), [true]);
});

test('another TikTok account or ad account chosen before there is a campaign is the one used', async () => {
  const A = '7000000000000000001';
  const B = '7000000000000000002';
  const both = {
    accounts: () => ({ accounts: [A, B].map((id, at) => ({ advertiser_id: id, name: `Ads ${at + 1}`, currency: 'EUR', default: !at, reauth_required: false, profiles: ['slotly', 'other'] })) }),
    identities: () => ({ identities: [{ identity_id: 'idt-1', identity_type: 'TT_USER', display_name: 'Slotly', user_name: 'slotly' }, { identity_id: 'idt-2', identity_type: 'TT_USER', display_name: 'Other', user_name: 'other' }] }),
    list_users: () => ({ profiles: ['slotly', 'other'].map((name) => ({ username: name, social_accounts: { tiktok: { handle: name, display_name: name === 'slotly' ? 'Slotly' : 'Other', reauth_required: false } } })) }),
  };
  const stop = { ...both, smart_plus_create_campaign: () => { throw refuse(400, { code: 'tiktok_ads_error', message: 'Not today' }); } };
  await assert.rejects(go({ ...SIGNUPS, advertiser_id: A }, stop), /Not today/);
  const first = launch.readLaunch();
  assert.deepEqual([first.identity.name, first.account.id, first.creatives.quiet.video_id], ['Slotly', A, 'v-1']);

  // The same accounts again: nothing is uploaded twice.
  const again = [];
  await assert.rejects(go({ ...SIGNUPS, advertiser_id: A }, stop, again), /Not today/);
  assert.equal(again.filter((item) => item.action === 'upload_video').length, 0);

  const { made, sent } = await go({ ...SIGNUPS, profile: 'other', advertiser_id: B }, { ...both, upload_video: () => ({ video_id: 'v-2' }) });
  assert.deepEqual([made.identity.name, made.account.id, made.creatives.quiet.video_id], ['Other', B, 'v-2']);
  assert.deepEqual([sent('upload_video').length, sent('creative_create_portfolio').length], [1, 1], 'what one ad account has is not another’s');
  assert.equal(sent('smart_plus_create_ad')[0].params.creative_list[0].creative_info.identity_id, 'idt-2');

  // The public posts of one profile wait aside while another is chosen, and come back with it: none is published twice.
  rmSync(inLaunch(), { recursive: true, force: true });
  const post = { state: 'published', item_id: '55', url: 'https://www.tiktok.com/@slotly/video/55' };
  await assert.rejects(go({ ...SIGNUPS, advertiser_id: A }, stop), /Not today/);
  writeJson(inLaunch('launch.json'), { ...launch.readLaunch(), posts: { quiet: post } });
  await assert.rejects(go({ ...SIGNUPS, profile: 'other', advertiser_id: A }, stop), /Not today/);
  assert.deepEqual(launch.readLaunch().posts, {});
  await assert.rejects(go({ ...SIGNUPS, advertiser_id: A }, stop), /Not today/);
  assert.deepEqual(launch.readLaunch().posts, { quiet: post });
});

test('an ad that runs by itself is asked whether it has the label, also when its video was a public post before', async () => {
  const { made } = await go({ ...PLAIN, pixel_id: PIXEL });
  writeJson(inLaunch('launch.json'), { ...made, posts: { quiet: { state: 'published', item_id: '55' } } });
  const row = { ad_id: made.ads.quiet.id, operation_status: 'DISABLE', aigc_disclosure_type: 'SELF_DISCLOSURE' };
  const told = () => launch.refresh({ fetchImpl: uploadPost([], { ads: () => ({ ads: [row] }) }) });
  assert.deepEqual([made.ads.quiet.ai_label, (await told()).ads.quiet.ai_label], [false, true]);
  // The ad of a public post shows the label of its post, and its own answer does not say it.
  writeJson(inLaunch('launch.json'), { ...launch.readLaunch(), settings: { ...made.settings, mode: 'post' }, ads: { quiet: { ...made.ads.quiet, ai_label: true } } });
  row.aigc_disclosure_type = 'NOT_DECLARED';
  assert.equal((await told()).ads.quiet.ai_label, true);
});

test('the verdict names a scene as it is written, and says when an ad ran alone', () => {
  const row = (hook, label, clicks, signups) => ({ hook, label, spend: 20, impressions: 5000, clicks, views_2s: 2000, signups });
  assert.match(results.judge([row('a', 'The boat', 200, null), row('b', 'The barber', 40, null)], 'EUR').text, /^The boat wins: .* for The barber\.$/);
  const alone = results.judge([row('a', 'The boat', 90, 10)], 'EUR');
  assert.deepEqual([alone.state, alone.winner], ['tie', null]);
  assert.equal(alone.text, 'The boat: 10 signups at 2.00 EUR each. It ran alone, so there is nothing to compare it with.');
  assert.match(results.judge([{ ...row('a', 'The boat', 2, null), impressions: 400 }]).text, /this one has 400/);
});

test('a review sends new scenes to film, and the next plan reads them whole', async () => {
  const scenes = [{ situation: 'Two sisters in a parked car.', first_line: 'You posted that from here?' }, { situation: 'No line' }, 'nonsense'];
  const review = { launch_id: 'x', headline: 'It held.', versions: [], learned: ['Two people talking hold.'], next: { kind: 'new_scenes', what: 'Three more.', scenes }, caveats: [] };
  const read = results.normalizeReview(review);
  assert.equal(read.next.kind, 'new_scenes');
  assert.deepEqual(read.next.scenes, [scenes[0]]);
  assert.deepEqual(read.next.openings, ['You posted that from here?']);
  assert.ok(!('scenes' in results.normalizeReview({ ...review, next: { kind: 'new_openings', openings: ['Old way'] } }).next));

  const { made } = await go(SIGNUPS);
  mkdirSync(join(workspaceDir(), 'results'), { recursive: true });
  writeJson(join(workspaceDir(), 'results', 'latest.json'), { version: 1, launch_id: made.id, rows: results.buildRows(made, { rows: [] }), totals: {}, verdict: { state: 'tie', text: 'It ran alone.' } });
  writeJson(join(workspaceDir(), 'results', 'review.json'), { ...review, launch_id: made.id });
  const told = results.learnings();
  assert.match(told, /Two sisters in a parked car\. First line: “You posted that from here\?”/);
  assert.match(told, /Two people talking hold\./);
});

// ---------------------------------------------------------------- an ad that ran, once more

const SIGNED_UP = '710000000000000077';
const people = { audiences: () => ({ audiences: [{ audience_id: SIGNED_UP, name: 'Signed up · slotly.example', cover_num: 5000, is_valid: true, is_expired: false }] }) };
const past = () => new Date(Date.now() - 3_600_000).toISOString();
/** The quiet phone ran, never shown to who had signed up, and its days are over. The plan is another one since. */
async function ranAndOver(more = {}) {
  await go({ ...SIGNUPS, excluded_ids: [SIGNED_UP] }, people);
  const made = launch.readLaunch();
  writeJson(inLaunch('launch.json'), { ...made, status: 'live', live_since: past(), adgroup: { ...made.adgroup, ends_at: past() }, ads: { quiet: { ...made.ads.quiet, state: 'ended', ends_at: past(), ...more } } });
  rmSync(out(), { recursive: true, force: true });
  savePlan(GARAGE);
  film('garage', 3);
  return made;
}
const again = async () => (await launch.launchState()).ran;

test('an ad that ran is offered apart from the videos of the plan, with its words, its page and who never saw it', async () => {
  await ranAndOver({ text: 'What it said there.' });
  const now = await launch.launchState();
  assert.deepEqual(now.videos.map((video) => video.hook), ['garage']);
  assert.deepEqual(now.ran, [{ hook: 'quiet', ran: true, kind: 'acted', show: 'The quiet phone', say: QUIET.lines[0].say, text: 'What it said there.', page: 'https://slotly.example/', left_out: [SIGNED_UP] }]);
  // Nobody named it: a launch of the plan's videos is one of the plan's videos.
  const { made } = await go(SIGNUPS);
  assert.deepEqual([made.settings.hooks, made.again], [['garage'], undefined]);
  assert.deepEqual((await again()).map((video) => video.hook), ['quiet'], 'put away with its launch, it can still run');
});

test('it goes into a campaign of its own exactly as it ran: nothing is uploaded, and TikTok is told again it is made with AI', async () => {
  const before = await ranAndOver();
  const { made, sent } = await go({ ...SIGNUPS, hooks: ['quiet'], excluded_ids: [SIGNED_UP], ad_text: 'The phone stopped ringing.' }, { ...people, upload_video: () => ({ video_id: 'v-2' }) });
  assert.notEqual(made.id, before.id);
  assert.deepEqual([made.status, made.settings.hooks, made.again, Object.keys(made.ads)], ['paused', ['quiet'], ['quiet'], ['quiet']]);
  assert.deepEqual([sent('upload_video').length, sent('upload_image').length], [0, 0]);
  const [ad] = sent('smart_plus_create_ad');
  const { video_info: shown, image_info: cover, aigc_disclosure_type: label } = ad.params.creative_list[0].creative_info;
  assert.deepEqual([shown.video_id, cover[0].web_uri, label, ad.params.ad_text_list[0].ad_text], ['v-1', 'cover-1', 'SELF_DISCLOSURE', 'The phone stopped ringing.']);
  assert.deepEqual(sent('smart_plus_create_adgroup')[0].params.targeting_spec.excluded_audience_ids, [SIGNED_UP]);
  // The campaign has the name of the ad, not of what is being planned now.
  assert.equal(sent('smart_plus_create_campaign')[0].params.campaign_name, `OpenAdStudio · The quiet phone · ${made.id}`);
  assert.deepEqual([made.ads.quiet.label, made.ads.quiet.say], ['The quiet phone', QUIET.lines[0].say]);
  assert.deepEqual(readFileSync(inLaunch('videos', 'quiet.mp4')), Buffer.alloc(4096, 7), 'the copy it ran with is still the one there is');
  assert.equal(readJson(inLaunch('history', `${before.id}.json`)).ads.quiet.id, before.ads.quiet.id);

  // It is not history for having no video of the plan, and the video of the plan can go beside it.
  const now = await launch.launchState();
  assert.deepEqual([now.stale, now.videos.map((video) => video.hook)], [false, ['garage']]);
  assert.equal(await TASKS['launch-ads'].ready(null, { launch: { ...SIGNUPS, hooks: ['quiet'] } }), null);
});

test('in another ad account it is uploaded there, from the copy that was kept', async () => {
  await ranAndOver();
  const B = '7000000000000000002';
  const other = { accounts: () => ({ accounts: ['7000000000000000001', B].map((id, at) => ({ advertiser_id: id, name: `Ads ${at + 1}`, currency: 'EUR', default: !at, reauth_required: false, profiles: ['slotly'] })) }), upload_video: () => ({ video_id: 'v-2' }), upload_image: () => ({ image_id: 'cover-2' }) };
  const { made, sent } = await go({ ...SIGNUPS, hooks: ['quiet'], advertiser_id: B }, other);
  assert.deepEqual([made.account.id, sent('upload_video').length, sent('upload_image').length], [B, 1, 1]);
  assert.equal(sent('smart_plus_create_ad')[0].params.creative_list[0].creative_info.video_info.video_id, 'v-2');
});

test('with no video of the plan at all it still goes, when it is named', async () => {
  await ranAndOver();
  rmSync(out(), { recursive: true, force: true });
  await assert.rejects(go(SIGNUPS), /Make the videos first\./);
  assert.equal(await TASKS['launch-ads'].ready(null, { launch: SIGNUPS }), 'Make the videos first.');
  assert.deepEqual((await go({ ...SIGNUPS, hooks: ['quiet'] }, people)).made.settings.hooks, ['quiet']);
});

test('one that stopped halfway goes on with it, without naming it again', async () => {
  await ranAndOver();
  const refused = { smart_plus_create_ad: () => { throw refuse(400, { code: 'tiktok_ads_error', message: 'Not today' }); } };
  await assert.rejects(go({ ...SIGNUPS, hooks: ['quiet'] }, refused), /Not today/);
  const { id, campaign } = launch.readLaunch();
  const { made, sent } = await go(SIGNUPS);
  assert.deepEqual([made.id, made.campaign.id, made.settings.hooks, made.again], [id, campaign.id, ['quiet'], ['quiet']]);
  assert.equal(sent('smart_plus_create_campaign').length, 0);
});

test('one TikTok turned down, one with another video since, and one nobody can tell are not offered', async () => {
  await ranAndOver({ state: 'rejected' });
  assert.deepEqual(await again(), []);
  await assert.rejects(go({ ...SIGNUPS, hooks: ['quiet'] }), /Choose at least one version to advertise\./);

  rmSync(inLaunch(), { recursive: true, force: true });
  savePlan(QUIET);
  film('quiet');
  await ranAndOver({ label: null, say: null });
  assert.deepEqual(await again(), []);

  // The same name ran twice, with another video each time: there is one copy, the last one's.
  rmSync(inLaunch(), { recursive: true, force: true });
  savePlan(QUIET);
  film('quiet');
  await ranAndOver();
  savePlan({ ...QUIET, place: 'A beach at night.' }, GARAGE);
  film('quiet', 9);
  const { made } = await go({ ...SIGNUPS, hooks: ['quiet'] });
  assert.deepEqual([made.again, made.videos.quiet], [undefined, studio.madeVideos().find((video) => video.hook === 'quiet').version_hash]);
  rmSync(out('quiet.mp4'));
  rmSync(out('quiet.json'));
  savePlan(GARAGE);
  assert.deepEqual(await again(), [], 'the copy is of the one that never ran');
});

test('it never becomes a public post', async () => {
  await ranAndOver();
  const seen = [];
  await assert.rejects(go({ ...PLAIN, mode: 'post', hooks: ['quiet'] }, {}, seen), /An ad that ran before can run again only as an ad, not as a post\./);
  assert.deepEqual(seen.filter((item) => /create|upload/.test(`${item.tool} ${item.action}`)), []);
});

test('of an ad made in TikTok Ads Manager, what it runs with is written down when it is read, and nothing of one made here', async () => {
  const { made } = await go(SIGNUPS);
  const answer = (row) => ({ smart_plus_list_ads: () => ({ ads: [{ smart_plus_ad_id: made.ads.quiet.id, operation_status: 'ENABLE', secondary_status: 'AD_STATUS_DELIVERY_OK', ...row }] }) });
  const read = (row) => launch.refresh({ fetchImpl: uploadPost([], answer(row)) });
  const creative = (video_id, web_uri) => ({ creative_info: { aigc_disclosure_type: 'SELF_DISCLOSURE', video_info: { video_id }, image_info: [{ web_uri }] } });
  let now = await read({ ad_text_list: [{ ad_text: 'The phone stopped ringing.' }], creative_list: [creative('v-9', 'cover-9')] });
  assert.deepEqual(['text' in now.ads.quiet, now.creatives.quiet.video_id], [false, 'v-1']);

  // Put there by hand, OpenAdStudio knew only its name and its page.
  const { ai_label: _, ...bare } = now.ads.quiet;
  writeJson(inLaunch('launch.json'), { ...now, creatives: {}, videos: {}, ads: { quiet: { ...bare, own_video: true } } });
  now = await read({ ad_text_list: [{ ad_text: 'Its own words.' }], creative_list: [creative('v-9', 'cover-9')] });
  assert.deepEqual([now.ads.quiet.text, now.ads.quiet.ai_label, now.creatives.quiet], ['Its own words.', true, { video: `ad-${now.ads.quiet.id}`, video_id: 'v-9', image_id: 'cover-9' }]);
  // With several of a thing TikTok does not say which one it shows, and neither is one taken for it.
  writeJson(inLaunch('launch.json'), { ...now, creatives: {}, ads: { quiet: { ...bare, own_video: true } } });
  now = await read({ ad_text_list: [{ ad_text: 'One.' }, { ad_text: 'Two.' }], creative_list: [creative('v-9', 'cover-9'), creative('v-8', 'cover-8')] });
  assert.deepEqual(['text' in now.ads.quiet, now.creatives.quiet], [false, undefined]);
});
