// One ad at a time (launch.mjs): turned off, turned on, given more days or put beside the others, while everything else
// goes on. TikTok is a stand-in that keeps what is on and off, so what a test checks is what would be spending.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-one-ad-test-'));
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
const { TASKS, renderPrompt } = await import('../server/tasks.mjs');
const { UserError, workspaceDir } = await import('../server/workspace.mjs');

const PIXEL = '7700000000000000001';
const ADVERTISER = '7500000000000000001';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const inLaunch = (...name) => join(workspaceDir(), 'launch', ...name);
const out = (...name) => join(studio.creativeDir(), 'out', ...name);
const file = () => readJson(inLaunch('launch.json'));
/** The first minute, an hour ahead of UTC, of the day `days` from today: his ad account's. */
const midnight = (days) => {
  const here = new Date(Date.now() + HOUR);
  return Date.UTC(here.getUTCFullYear(), here.getUTCMonth(), here.getUTCDate() + days) - HOUR;
};
const iso = (at) => new Date(at).toISOString();
const stamp = (at) => iso(at).slice(0, 19).replace('T', ' ');

// ------------------------------------------------------------ the plan: one filmed scene, made after the ads

const GARAGE = {
  id: 'garage',
  name: 'The garage',
  idea: 'Nobody calls the garage any more.',
  seconds: 6,
  people: [{ id: 'ana', name: 'Ana', who: 'Woman aged 34, short dark hair.', voice: 'a warm alto' }],
  place: 'A garage at night.',
  light: 'One lamp.',
  lines: [{ who: 'ana', say: 'Who is minding the shop?', from: 0, to: 1.7, how: 'pleased' }],
  action: [{ from: 4.4, to: 6, what: 'She smiles.' }],
  stage: { set: { kind: 'room', wall: '#DCD3C4', floor: '#6B5646', size: [4, 2.8, 4] }, people: [{ id: 'ana', at: [0, 0, 0], turn: 0, pose: 'stand', skin: '#DDAE86', hair: 'short', top: '#2F6B4A', bottom: '#2A2D35', moves: [] }], things: [], camera: [{ at: 0, on: 'ana', shot: 'close', angle: 0 }] },
  end: { title: 'Fewer calls.', button: 'Start free', url: 'slotly.example' },
};
function film(...scenes) {
  writeJson(join(studio.creativeDir(), 'plan.json'), { kind: 'acted', version: 3, test: { pattern_id: null, statement: 'A phone that never rings', metric: 'Signups' }, concept: 'A phone.', language: 'en', hooks: scenes, caption: 'The phone stopped ringing. #garage', landing_url: 'https://slotly.example/garage/', call_to_action: 'SIGN_UP', needs: [], notes: [] });
  const { plan } = studio.readPlan();
  mkdirSync(out(), { recursive: true });
  for (const hook of plan.hooks) {
    writeFileSync(out(`${hook.id}.mp4`), Buffer.alloc(4096, 7));
    writeFileSync(out(`${hook.id}.jpg`), Buffer.alloc(2048, 7));
    writeJson(out(`${hook.id}.json`), { kind: 'acted', hook: hook.id, say: hook.say, show: hook.show, seconds: 6, bytes: 4096, plan_hash: studio.planHash(plan), version_hash: studio.versionHash(plan, hook.id), take: script.takeKey(plan, hook), made_at: iso(Date.now()) });
  }
}

// ------------------------------------------------------------ the ads that run, shaped as the owner's own launch

const ad = (id, more = {}) => ({ campaign_id: `c-${id}`, adgroup_id: `g-${id}`, daily_budget: 20, days: 4, pixel_id: PIXEL, note: null, id: `a-${id}`, name: `${id} · 78975e`, url: `https://upload-post.com/lp/?utm_content=${id}`, state: 'running', label: id[0].toUpperCase() + id.slice(1), say: 'A line.', own_video: true, starts_at: iso(midnight(-2)), ends_at: iso(midnight(2)), ...more });
function seed(change = {}) {
  const saved = {
    version: 1,
    id: '78975e',
    created_at: iso(Date.now() - 3 * DAY),
    plan_hash: 'an-earlier-plan',
    pattern_id: 'problem-first',
    name: 'My own problem first',
    settings: { mode: 'ad', profile: null, advertiser_id: ADVERTISER, identity_id: 'a0000000-0000-4000-8000-000000000001', countries: ['US'], daily_budget: 20, days: 3, landing_url: 'https://upload-post.com/lp/', hooks: ['h2', 'santa1', 'santa', 'dinner', 'wait', 'pickone'], ad_text: 'Old words.', pixel_id: PIXEL, languages: ['en'], excluded_ids: ['196735706'], goal: 'signups' },
    account: { id: ADVERTISER, name: 'Upload-post0621', currency: 'EUR', timezone: 'Etc/GMT-1' },
    identity: { id: 'a0000000-0000-4000-8000-000000000001', type: 'BC_AUTH_TT', name: 'Upload-Post', bc: '7500000000000000002' },
    posts: {},
    creatives: {},
    campaign: { id: 'c-own', name: 'OpenAdStudio', smart: true },
    adgroup: { id: 'g-own', name: 'US', end_date: '2026-12-22', starts_at: iso(midnight(-3)), ends_at: iso(midnight(-1)) },
    ads: {
      h2: { id: 'a-h2', name: 'h2', url: 'https://upload-post.com/lp/', state: 'paused', note: null, pixel_id: PIXEL },
      // Two cuts of one ad in one campaign, their days over.
      santa1: ad('santa1', { campaign_id: 'c-santa', adgroup_id: 'g-santa', state: 'paused', ends_at: iso(midnight(-1)) }),
      santa: ad('santa', { state: 'paused', ends_at: iso(midnight(-1)) }),
      dinner: ad('dinner', { days: 11, ends_at: iso(midnight(8)) }),
      wait: ad('wait'),
      pickone: ad('pickone'),
    },
    status: 'live',
    step: 'Running',
    error: null,
    live_since: iso(Date.now() - 3 * DAY),
    videos: { h2: 'e827de7b65396763dc77' },
    checked_at: iso(Date.now()),
    buttons: '7700000000000000002',
    ...change,
  };
  writeJson(inLaunch('launch.json'), saved);
  return saved;
}

// ------------------------------------------------------------ TikTok, as far as these calls need it

const refuse = (status, body) => Object.assign(new Error('refused'), { refusal: `Upload-Post API POST /uploadposts/ads/tiktok failed (${status}): ${JSON.stringify({ success: false, ...body })}` });
/** The connection drops: before TikTok hears it, or after it did what was asked. */
const drop = () => {
  throw new TypeError('fetch failed');
};
const unheard = (args, answer) => (answer(args), drop());

/**
 * Upload-Post and TikTok, out of the launch on file: `on` holds the ids that are on, at every level, and `seen` every
 * call. `before(action, args)` runs ahead of a call, and may wait or refuse; `over` answers an action in its place.
 */
function tiktok({ before = null, over = {} } = {}) {
  const saved = file();
  const on = new Set();
  const groups = new Map();
  const ads = [];
  const campaigns = [];
  const live = saved.status === 'live';
  const put = (hook, one, campaign, group) => {
    ads.push({ smart_plus_ad_id: one.id, ad_name: one.name, adgroup_id: group, campaign_id: campaign });
    const from = one.adgroup_id ? one : saved.adgroup;
    groups.set(group, { adgroup_id: group, campaign_id: campaign, adgroup_name: group, budget: one.daily_budget ?? saved.settings.daily_budget, budget_mode: 'BUDGET_MODE_DAY', schedule_type: 'SCHEDULE_START_END', schedule_start_time: stamp(Date.parse(from.starts_at)), schedule_end_time: stamp(Date.parse(from.ends_at)) });
    if (one.state !== 'paused') for (const id of [one.id, group]) on.add(id);
    if (live && one.state !== 'paused') on.add(campaign);
  };
  for (const [hook, one] of Object.entries(saved.ads)) put(hook, one, one.campaign_id ?? saved.campaign.id, one.adgroup_id ?? saved.adgroup.id);
  const runs = (one) => [one.smart_plus_ad_id, one.adgroup_id, one.campaign_id].every((id) => on.has(id));
  const seen = [];
  const switches = (level) => ({
    [`smart_plus_resume_${level}`]: (args) => (assert.equal(args.confirmed, true), on.add(args[`${level}_id`]), {}),
    [`smart_plus_pause_${level}`]: (args) => (on.delete(args[`${level}_id`]), {}),
  });
  const wanted = (args) => args.params.filtering?.adgroup_ids;
  let made = 0;
  const actions = {
    accounts: () => ({ accounts: [{ advertiser_id: ADVERTISER, name: 'Upload-post0621', currency: 'EUR', timezone: 'Etc/GMT-1', default: true }] }),
    audiences: () => ({ audiences: [{ audience_id: '196735706', name: 'Signed up', is_valid: true }] }),
    locations: () => ({ countries: [{ country: 'US', location_id: '6252001' }] }),
    /** Why it turned an ad down, the way its documents write it. */
    reporting_get_reviews: ({ params }) => ({ level: params.level, review_info: { ad_review_map: Object.fromEntries(params.smart_plus_ad_ids.map((id) => [id, { is_approved: false, review_status: 'UNAVAILABLE', reject_info: [{ reasons: ['The words promise something free.', 'The words promise something free'], suggestion: 'Say its limits', content_info: { content_type: 'AD_TEXT' } }] }])) } }),
    upload_video: () => ({ video_id: `v-${(made += 1)}` }),
    upload_image: () => ({ image_id: `cover-${made}` }),
    smart_plus_list_campaigns: () => ({ campaigns }),
    smart_plus_list_adgroups: (args) => ({ adgroups: [...groups.values()].filter((group) => !wanted(args) || wanted(args).includes(group.adgroup_id)) }),
    smart_plus_list_ads: (args) => ({ ads: ads.filter((one) => wanted(args).includes(one.adgroup_id)).map((one) => ({ ...one, secondary_status: runs(one) ? 'AD_STATUS_DELIVERY_OK' : 'AD_STATUS_CAMPAIGN_DISABLE' })) }),
    smart_plus_create_campaign: ({ params }) => (campaigns.push({ campaign_id: `c-new${campaigns.length || ''}`, campaign_name: params.campaign_name }), { campaign_id: campaigns.at(-1).campaign_id }),
    smart_plus_create_adgroup: ({ params }) => {
      const id = `g-new${groups.has('g-new') ? groups.size : ''}`;
      groups.set(id, { ...params, adgroup_id: id });
      return { adgroup_id: id };
    },
    smart_plus_create_ad: ({ params }) => {
      const id = `a-new${ads.some((one) => one.smart_plus_ad_id === 'a-new') ? ads.length : ''}`;
      ads.push({ smart_plus_ad_id: id, ad_name: params.ad_name, adgroup_id: params.adgroup_id, campaign_id: groups.get(params.adgroup_id).campaign_id });
      return { smart_plus_ad_id: id };
    },
    smart_plus_update_adgroup: (args) => (Object.assign(groups.get(args.adgroup_id), args.params), {}),
    ...switches('ad'),
    ...switches('adgroup'),
    ...switches('campaign'),
  };
  const tools = {
    create_media_upload: () => ({ upload_id: 'u1', upload_url: 'https://storage.test/put?sig=1' }),
    complete_media_upload: () => ({ media_url: 'https://media.test/u1.mp4' }),
  };
  const fetchImpl = async (url, init = {}) => {
    const reply = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'mcp-session-id': 's1' } });
    if (init.method === 'DELETE') return new Response(null, { status: 204 });
    if (init.method === 'PUT') return new Response('', { status: 200 });
    const message = JSON.parse(init.body);
    if (message.method === 'initialize') return reply({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18' } });
    if (message.method !== 'tools/call') return new Response('', { status: 202 });
    const { name, arguments: args } = message.params;
    const action = args.action ?? name;
    seen.push({ action, args });
    try {
      // Answered with what is true when it is asked, however long the answer takes to come.
      const answer = tools[name] ? tools[name](args) : over[action] ? over[action](args, actions[action]) : null;
      const early = answer ?? (/_list_/.test(action) ? structuredClone(actions[action](args)) : null);
      await before?.(action, args);
      return reply({ jsonrpc: '2.0', id: message.id, result: { structuredContent: { result: { success: true, ...(early ?? actions[action](args)) } } } });
    } catch (error) {
      if (!error.refusal) throw error;
      return reply({ jsonrpc: '2.0', id: message.id, result: { isError: true, content: [{ type: 'text', text: error.refusal }] } });
    }
  };
  return {
    fetchImpl,
    seen,
    groups,
    /** The ads that would be shown, by their TikTok id. */
    running: () => ads.filter(runs).map((one) => one.smart_plus_ad_id).sort(),
    did: (action) => seen.filter((item) => item.action === action).map((item) => item.args),
    wrote: () => seen.filter((item) => /create|upload|resume|pause|update/.test(item.action)).map((item) => item.action),
  };
}
/** A door for `before`: the first call of `action` (of any, without one) waits at it. `reached` once it is there, `open()` to let it through. */
function door(action) {
  const [arrived, opened] = [Promise.withResolvers?.() ?? later(), Promise.withResolvers?.() ?? later()];
  let used = false;
  return {
    reached: arrived.promise,
    open: opened.resolve,
    before: async (now) => {
      if (used || (action && now !== action)) return;
      used = true;
      arrived.resolve();
      await opened.promise;
    },
  };
}
function later() {
  const one = {};
  one.promise = new Promise((resolve) => {
    one.resolve = resolve;
  });
  return one;
}
/** TikTok, with one ad (all of them, without `hook`) as it says it stands; `null` is one that is not in its list. */
const says = (hook, status) =>
  tiktok({ over: { smart_plus_list_ads: (args, answer) => ({ ads: answer(args).ads.map((one) => (!hook || one.smart_plus_ad_id === `a-${hook}` ? status && { ...one, secondary_status: status } : one)).filter(Boolean) }) } });
const standings = () => {
  const now = launch.readLaunch();
  return Object.fromEntries(Object.entries(now.ads).map(([hook, one]) => [hook, launch.standingOf(now, one)]));
};

beforeEach(() => {
  for (const folder of [inLaunch(), out(), join(workspaceDir(), 'results')]) rmSync(folder, { recursive: true, force: true });
  seed();
  film(GARAGE);
});

// ------------------------------------------------------------ nothing is lost

test('an ad turned off and another put in while TikTok is being read are both still there when the answer comes', async () => {
  const wait = door('smart_plus_list_ads');
  const world = tiktok({ before: wait.before });
  const { fetchImpl } = world;
  const reading = launch.refresh({ fetchImpl });
  await wait.reached;
  // TikTok has already answered that all of them run. The answer is on its way.
  await launch.turnOff({ hook: 'wait', fetchImpl });
  await launch.addAd({ hook: 'garage', days: 2, approved: 40, fetchImpl });
  wait.open();
  const read = await reading;
  const now = file();
  assert.deepEqual([now.ads.wait.off, now.ads.wait.state, now.ads.garage.id, now.status], [true, 'paused', 'a-new', 'live']);
  assert.ok(now.settings.hooks.includes('garage') && now.videos.garage);
  assert.equal(now.ads.garage.ends_at, iso(midnight(2)));
  assert.deepEqual(read.ads, now.ads);
  assert.deepEqual(world.running(), ['a-dinner', 'a-new', 'a-pickone']);
  // Read again at once, TikTok's lag does not wake it on the page either.
  const lag = tiktok({ over: { smart_plus_list_ads: () => ({ ads: [{ smart_plus_ad_id: 'a-wait', secondary_status: 'AD_STATUS_DELIVERY_OK' }] }) } });
  assert.deepEqual([(await launch.refresh({ fetchImpl: lag.fetchImpl })).ads.wait.off, standings().wait], [true, 'off']);
  // Long after, it is what the owner did in TikTok Ads Manager.
  launch.changeLaunch(undefined, (one) => void (one.ads.wait.off_at = iso(Date.now() - HOUR)));
  assert.equal((await launch.refresh({ fetchImpl: lag.fetchImpl })).ads.wait.off, undefined);
  assert.equal(standings().wait, 'running');
});

test('more days given while TikTok is being read are not undone by the older answer', async () => {
  const wait = door('smart_plus_list_adgroups');
  const { fetchImpl } = tiktok({ before: wait.before });
  const reading = launch.refresh({ fetchImpl });
  await wait.reached;
  await launch.turnOn({ hook: 'dinner', days: 3, approved: 60, fetchImpl });
  wait.open();
  assert.equal((await reading).ads.dinner.ends_at, iso(midnight(11)));
});

test('a launch set aside while TikTok is being read is not written over', async () => {
  launch.changeLaunch(undefined, (one) => void (one.status = 'paused'));
  const wait = door('smart_plus_list_ads');
  const reading = launch.refresh({ fetchImpl: tiktok({ before: wait.before }).fetchImpl });
  await wait.reached;
  const next = launch.startOver();
  wait.open();
  await reading;
  assert.deepEqual([file().id, file().ads], [next.id, {}]);
});

test('nothing is turned on under a launch that is being prepared, and what is turned off then stays off', async () => {
  launch.changeLaunch(undefined, (one) => void Object.assign(one, { status: 'failed', plan_hash: studio.planHash(studio.readPlan().plan), settings: { ...one.settings, hooks: ['garage'] }, videos: { garage: readJson(out('garage.json')).version_hash } }));
  const wait = door();
  const { fetchImpl, did } = tiktok({ before: wait.before });
  const preparing = launch.prepare({ settings: {}, fetchImpl }).catch((error) => error);
  assert.equal(await Promise.race([wait.reached, preparing]), undefined, 'it is waiting for TikTok');
  await assert.rejects(launch.turnOn({ hook: 'dinner', days: 3, approved: 60, fetchImpl }), /being prepared/);
  await assert.rejects(launch.start({ approved: 240, fetchImpl }), /being prepared/);
  await assert.rejects(launch.addAd({ hook: 'garage', approved: 40, fetchImpl }), /being prepared/);
  await launch.turnOff({ hook: 'wait', fetchImpl });
  wait.open();
  await preparing;
  assert.deepEqual([file().id, file().ads.wait.off, did('smart_plus_resume_campaign').length], ['78975e', true, 0]);
  // Once it ended, one can be turned on again.
  await launch.turnOn({ hook: 'wait', approved: 40, fetchImpl });
  assert.equal(did('smart_plus_resume_campaign').length, 1);
});

test('the ads are not prepared again, nor set aside, while one of them is being turned on', async () => {
  launch.changeLaunch(undefined, (one) => void (one.status = 'paused'));
  const wait = door('smart_plus_resume_ad');
  const world = tiktok({ before: wait.before });
  const turning = launch.turnOn({ hook: 'dinner', approved: 160, fetchImpl: world.fetchImpl });
  await wait.reached;
  await assert.rejects(launch.prepare({ settings: {}, fetchImpl: world.fetchImpl }), /An ad is being turned on\. Wait a moment\./);
  assert.throws(() => launch.startOver(), /An ad is being turned on/);
  wait.open();
  await turning;
  assert.deepEqual([file().id, file().status, world.running()], ['78975e', 'live', ['a-dinner']]);
});

test('of two readings that cross, the one asked for last is what stays', async () => {
  const wait = door('smart_plus_list_ads');
  const older = launch.refresh({ fetchImpl: tiktok({ before: wait.before }).fetchImpl });
  await wait.reached;
  await new Promise((done) => setTimeout(done, 5));
  const { fetchImpl } = says('wait', 'AD_STATUS_AUDIT_DENY');
  await launch.refresh({ fetchImpl });
  wait.open();
  await older;
  assert.equal(standings().wait, 'rejected');
  // The clock of the computer put back is no reason to believe nothing from then on.
  launch.changeLaunch(undefined, (one) => void (one.checked_at = iso(Date.now() + DAY)));
  await launch.refresh({ fetchImpl: says('wait', 'AD_STATUS_DELIVERY_OK').fetchImpl });
  assert.equal(standings().wait, 'running');
});

// ------------------------------------------------------------ off

test('an ad is turned off by its own campaign, or alone when it shares one, and with none left the launch is paused', async () => {
  const world = tiktok();
  const { fetchImpl, did } = world;
  await launch.turnOff({ hook: 'wait', fetchImpl });
  assert.deepEqual(did('smart_plus_pause_campaign').map((args) => [args.advertiser_id, args.campaign_id]), [[ADVERTISER, 'c-wait']]);
  assert.deepEqual(world.running(), ['a-dinner', 'a-pickone']);
  await launch.turnOff({ hook: 'santa1', fetchImpl });
  assert.deepEqual(did('smart_plus_pause_ad').map((args) => args.ad_id), ['a-santa1'], 'the other cut is in that campaign too');
  assert.equal(did('smart_plus_pause_campaign').length, 1);
  await launch.turnOff({ hook: 'pickone', fetchImpl });
  assert.equal(file().status, 'live');
  await launch.turnOff({ hook: 'dinner', fetchImpl });
  assert.deepEqual([file().status, world.running()], ['paused', []]);
  await assert.rejects(launch.turnOff({ hook: 'constructor', fetchImpl }), /not one of these/);

  // TikTok not taking it leaves it as it was, and says so.
  seed();
  const no = tiktok({ over: { smart_plus_pause_campaign: () => { throw refuse(429, { code: 'tiktok_ads_rate_limited', message: 'slow down' }); } } });
  await assert.rejects(launch.turnOff({ hook: 'wait', fetchImpl: no.fetchImpl }), /did not turn Wait off: TikTok is asking to slow down.* It may still be spending\.$/);
  assert.equal(file().ads.wait.off, undefined);
});

test('when an ad stopped spending is known as well as it can be, also when it was turned off in TikTok Ads Manager', async () => {
  // Off there: from when it was seen off, and not for ever before.
  await launch.refresh({ fetchImpl: says('wait', 'AD_STATUS_DISABLE').fetchImpl });
  const seen = Date.parse(file().ads.wait.seen_off);
  assert.ok(Date.now() - seen < 60_000);
  const of = (id) => launch.budgetsOf(launch.readLaunch()).find((group) => group.id === id);
  assert.deepEqual([of('g-wait').on, of('g-wait').off_at], [false, seen]);
  await launch.refresh({ fetchImpl: says('wait', 'AD_STATUS_DISABLE').fetchImpl });
  assert.equal(Date.parse(file().ads.wait.seen_off), seen, 'seen off again later, it is still when it was seen first');
  // On there again: it runs, and what it spent until it went off has its moment.
  await launch.refresh({ fetchImpl: says('wait', 'AD_STATUS_DELIVERY_OK').fetchImpl });
  assert.deepEqual([file().ads.wait.seen_off, of('g-wait').on], [undefined, true]);

  // Two that shared a budget: one went off two days ago, and the other ran until the end of its days.
  const pair = { campaign_id: 'c-pair', adgroup_id: 'g-pair', ends_at: iso(midnight(0)) };
  seed({ ads: { wait: ad('wait', { ...pair, state: 'paused', off: true, off_at: iso(Date.now() - 2 * DAY) }), pickone: ad('pickone', { ...pair, state: 'ended' }) } });
  assert.deepEqual([of('g-pair').on, of('g-pair').off_at], [false, midnight(0)]);
});

test('an ad turned off by itself, here or in TikTok, does not wake up with the rest', async () => {
  // His Pick one was turned off from outside: TikTok says so and nothing on file marks it.
  const saved = seed();
  saved.ads.pickone.state = 'paused';
  writeJson(inLaunch('launch.json'), saved);
  assert.equal(standings().pickone, 'off');
  const world = tiktok();
  const { fetchImpl, did } = world;
  await launch.turnOff({ hook: 'wait', fetchImpl });
  await launch.pause({ fetchImpl });
  assert.deepEqual([file().status, world.running(), file().ads.pickone.off], ['paused', [], true]);
  // What is asked for is what is ahead of Dinner alone, today counted whole.
  const offer = launch.offerAll(launch.readLaunch());
  assert.deepEqual(offer, { hooks: ['dinner'], days: 0, daily: 20, currency: 'EUR', amount: 160, ends_at: iso(midnight(8)) });
  await assert.rejects(launch.start({ approved: launch.ceilingOf(launch.readLaunch()), fetchImpl }), /amount changed/);
  await launch.start({ approved: 160, fetchImpl });
  assert.deepEqual(world.running(), ['a-dinner']);
  assert.deepEqual(did('smart_plus_resume_campaign').map((args) => args.campaign_id), ['c-dinner']);
  assert.deepEqual([standings().dinner, standings().wait, standings().pickone, standings().santa], ['running', 'off', 'off', 'over']);
  // TikTok still says paused for a while after it is turned on: that is not an ad somebody turned off.
  launch.changeLaunch(undefined, (one) => void Object.assign(one.ads.dinner, { state: 'paused' }));
  assert.equal(standings().dinner, 'review');
  // With every one off by itself there is no "all" to turn on.
  await launch.turnOff({ hook: 'dinner', fetchImpl });
  assert.throws(() => launch.offerAll(launch.readLaunch()), /No ad is left to turn on with the rest/);
});

test('turning one off, or all, while the rest are being turned on wins', async () => {
  launch.changeLaunch(undefined, (one) => void (one.status = 'paused'));
  const amount = launch.offerAll(launch.readLaunch()).amount;
  assert.equal(amount, 160 + 40 + 40);
  let wait = door('smart_plus_resume_adgroup');
  let world = tiktok({ before: wait.before });
  let starting = launch.start({ approved: amount, fetchImpl: world.fetchImpl });
  await wait.reached;
  const off = launch.turnOff({ hook: 'wait', fetchImpl: world.fetchImpl });
  await new Promise((done) => setTimeout(done, 20));
  wait.open();
  await Promise.all([starting, off]);
  assert.deepEqual([world.running(), file().ads.wait.off, file().status], [['a-dinner', 'a-pickone'], true, 'live']);

  const saved = seed({ status: 'paused' });
  assert.equal(saved.status, 'paused');
  wait = door('smart_plus_resume_campaign');
  world = tiktok({ before: wait.before });
  starting = launch.start({ approved: amount, fetchImpl: world.fetchImpl });
  await wait.reached;
  const all = launch.pause({ fetchImpl: world.fetchImpl });
  await new Promise((done) => setTimeout(done, 20));
  wait.open();
  await assert.rejects(starting, /paused while they were being turned on/);
  await all;
  assert.deepEqual([world.running(), file().status], [[], 'paused']);
});

test('what is on when TikTok stops answering halfway is written as on, and the rest as off', async () => {
  launch.changeLaunch(undefined, (one) => void (one.status = 'paused'));
  const world = tiktok({ over: { smart_plus_resume_campaign: (args, answer) => { if (args.campaign_id === 'c-wait') throw refuse(500, { message: 'Down' }); return answer(args); } } });
  await assert.rejects(launch.start({ approved: 240, fetchImpl: world.fetchImpl }), /did not turn the ads on: Down/);
  assert.deepEqual(world.running(), ['a-dinner']);
  assert.deepEqual([file().status, standings().dinner, standings().wait, standings().pickone], ['live', 'running', 'off', 'off']);
});

test('one campaign TikTok does not pause leaves none of the others spending: that one is named, and reads as on', async () => {
  let down = true;
  const { fetchImpl, running } = tiktok({ over: { smart_plus_pause_campaign: (args, answer) => { if (down && args.campaign_id === 'c-dinner') throw refuse(500, { message: 'Down' }); return answer(args); } } });
  await assert.rejects(launch.pause({ fetchImpl }), /did not pause Dinner: Down\. It may still be spending\.$/);
  assert.deepEqual([running(), file().status], [['a-dinner'], 'live']);
  assert.deepEqual([standings().dinner, standings().wait, standings().pickone], ['running', 'off', 'off']);
  // Paused after all, the three come back together.
  down = false;
  await launch.pause({ fetchImpl });
  assert.deepEqual(launch.offerAll(launch.readLaunch()).hooks, ['dinner', 'wait', 'pickone']);
});

test('with a disk that takes nothing, every campaign is paused all the same', async () => {
  const { fetchImpl, running } = tiktok();
  assert.ok(running().length > 1, 'more than one is spending');
  chmodSync(inLaunch(), 0o555);
  try {
    await assert.rejects(launch.pause({ fetchImpl }));
  } finally {
    chmodSync(inLaunch(), 0o755);
  }
  assert.deepEqual(running(), []);
});

test('an ad turned on in TikTok Ads Manager makes a paused launch live again, and the last one turned off there pauses it', async () => {
  await launch.pause({ fetchImpl: tiktok().fetchImpl });
  // For some minutes TikTok still says what they were before they were paused.
  await launch.refresh({ fetchImpl: says('wait', 'AD_STATUS_DELIVERY_OK').fetchImpl });
  assert.deepEqual([file().status, standings().wait], ['paused', 'off']);
  launch.changeLaunch(undefined, (one) => {
    for (const ad of Object.values(one.ads)) ad.off_at = iso(Date.now() - HOUR);
  });
  // The budget of the day used up does not say that it was turned on.
  await launch.refresh({ fetchImpl: says('wait', 'AD_STATUS_CAMPAIGN_EXCEED').fetchImpl });
  assert.equal(file().status, 'paused');
  await launch.refresh({ fetchImpl: says('wait', 'AD_STATUS_DELIVERY_OK').fetchImpl });
  assert.deepEqual([file().status, standings().wait, standings().dinner], ['live', 'running', 'off']);
  assert.throws(() => launch.startOver(), /Pause the ads first/);

  await launch.refresh({ fetchImpl: says(null, 'AD_STATUS_CAMPAIGN_DISABLE').fetchImpl });
  assert.deepEqual([file().status, standings().wait], ['paused', 'off']);
  assert.notEqual(launch.startOver().id, '78975e');
});

test('a launch whose ads are all over ended by itself: nobody paused it, and another can be started once that was read', async () => {
  seed({ checked_at: iso(Date.now() - 2 * DAY) });
  launch.changeLaunch(undefined, (one) => {
    for (const ad of Object.values(one.ads)) ad.ends_at = iso(midnight(0));
  });
  assert.ok(Object.values(standings()).every((standing) => standing === 'over'));
  // They ran when they were last read, and may have been given more days in TikTok Ads Manager since.
  assert.throws(() => launch.startOver(), /Pause the ads first/);
  const { fetchImpl } = tiktok();
  await assert.rejects(launch.prepare({ settings: { ...file().settings, hooks: ['garage'] }, fetchImpl }), /still running\. Pause them first/);
  await launch.refresh({ fetchImpl });
  assert.equal(file().status, 'live');
  await launch.turnOff({ hook: 'wait', fetchImpl });
  assert.equal(file().status, 'live', 'it was over already');
  assert.equal(launch.offerOn({ launch: launch.readLaunch(), hook: 'dinner', days: 3 }).amount, 60);
  assert.notEqual(launch.startOver().id, '78975e');
});

test('an ad that is no longer on TikTok is over, and pausing it is no failure', async () => {
  const now = await launch.refresh({ fetchImpl: says('wait', null).fetchImpl });
  assert.deepEqual([standings().wait, now.ads.wait.note, now.status], ['over', 'It is no longer on TikTok.', 'live']);
  assert.throws(() => launch.offerOn({ launch: now, hook: 'wait', days: 2 }), /Wait is no longer on TikTok/);
  // Deleted, by its own word; and a word that is not known here is not one of an ad that runs.
  await launch.refresh({ fetchImpl: says('pickone', 'AD_STATUS_ADGROUP_DELETE').fetchImpl });
  assert.equal(standings().pickone, 'over');
  await launch.refresh({ fetchImpl: says('dinner', 'AD_STATUS_LIVE_GMV_MAX').fetchImpl });
  assert.equal(standings().dinner, 'review');
  // A list with nothing in it is no proof that all of them were deleted.
  await launch.refresh({ fetchImpl: says(null, null).fetchImpl });
  assert.equal(file().status, 'live');

  seed();
  const gone = tiktok({ over: { smart_plus_pause_campaign: (args, answer) => { answer(args); if (args.campaign_id === 'c-wait') throw refuse(404, { message: "TikTok Smart+ campaign 'c-wait' not found in this ad account." }); return {}; } } });
  await launch.pause({ fetchImpl: gone.fetchImpl });
  assert.deepEqual([file().status, gone.running(), standings().wait], ['paused', [], 'over']);
  seed();
  await launch.turnOff({ hook: 'wait', fetchImpl: gone.fetchImpl });
  assert.deepEqual([standings().wait, standings().dinner], ['over', 'running']);
});

test('what cannot be reached is said in words, with what it leaves spending', async () => {
  const down = tiktok({ over: { smart_plus_list_ads: drop, smart_plus_pause_campaign: drop } });
  const told = (pattern) => (error) => error instanceof UserError && pattern.test(error.message);
  await assert.rejects(launch.refresh({ fetchImpl: down.fetchImpl }), told(/^The ads could not be read: Upload-Post did not answer\.$/));
  await assert.rejects(launch.turnOff({ hook: 'wait', fetchImpl: down.fetchImpl }), told(/^TikTok did not turn Wait off: Upload-Post did not answer\. It may still be spending\.$/));
  await assert.rejects(launch.pause({ fetchImpl: down.fetchImpl }), told(/^TikTok did not pause Dinner, Wait and Pickone: Upload-Post did not answer\. They may still be spending\.$/));
  const nobody = async () => new Response('<html>Bad gateway</html>', { status: 502 });
  await assert.rejects(launch.pause({ fetchImpl: nobody }), told(/Upload-Post did not answer\. They may still be spending\.$/));
  const signedOut = async () => new Response('', { status: 401 });
  await assert.rejects(launch.pause({ fetchImpl: signedOut }), told(/Connect Upload-Post again, in Connections\. They may still be spending\.$/));
  assert.deepEqual([standings().wait, standings().dinner, file().status], ['running', 'running', 'live']);
});

// ------------------------------------------------------------ on, and more days

test('an offer says the most it adds, to the midnight of the ad account', () => {
  const now = launch.readLaunch();
  const offer = (hook, days, at) => launch.offerOn({ launch: now, hook, days, now: at });
  // One that runs: only the days added, from its end.
  assert.deepEqual(offer('dinner', 3), { hook: 'dinner', days: 3, daily: 20, currency: 'EUR', amount: 60, ends_at: iso(midnight(11)) });
  assert.throws(() => offer('dinner', 0), /Dinner is on already/);
  assert.throws(() => offer('dinner', 1.5), /between 1 and 30 days/);
  assert.throws(() => offer('nobody', 0), /not one of these/);
  // One that is off: the days it has left, today whole, and any more after its end.
  now.ads.wait.off = true;
  assert.deepEqual([offer('wait').amount, offer('wait').ends_at], [40, iso(midnight(2))]);
  assert.deepEqual([offer('wait', 3).amount, offer('wait', 3).ends_at, offer('wait', 3).days], [100, iso(midnight(5)), 3]);
  // One whose days are over: from today. `days: 0` has nothing to give it.
  now.ads.pickone.ends_at = iso(midnight(-1));
  assert.throws(() => offer('pickone', 0), /days of Pickone are over/);
  assert.deepEqual([offer('pickone', 2).amount, offer('pickone', 2).ends_at], [40, iso(midnight(2))]);
  // Two in one ad group have one budget and the same days: with the other one on, both would get them.
  assert.equal(offer('santa', 2).amount, 40, 'the other one is over as well');
  for (const hook of ['santa', 'santa1']) Object.assign(now.ads[hook], { campaign_id: 'c-santa', adgroup_id: 'g-santa', state: 'running', ends_at: iso(midnight(2)) });
  assert.throws(() => offer('santa', 2), /Santa shares its budget and its days with .+\. Turn that one off first, and it can have more days\.$/);
  now.ads.santa1.off = true;
  assert.deepEqual([offer('santa', 2).amount, offer('santa', 2).ends_at], [40, iso(midnight(4))]);
  // An end an hour into a day is another day of budget: his ads made to end at 00:00 UTC.
  now.ads.wait.ends_at = iso(midnight(2) + HOUR);
  assert.equal(offer('wait').amount, 60);
  // One that has not started is counted from its first day.
  Object.assign(now.ads.wait, { starts_at: iso(midnight(1)), ends_at: iso(midnight(3)) });
  assert.equal(offer('wait').amount, 40);
  // Without an end there is no most it can spend.
  now.ads.wait.ends_at = null;
  assert.throws(() => offer('wait'), /has no end on TikTok/);
  assert.equal(offer('wait', 2).ends_at, iso(midnight(2)), 'given days, it has one');
  now.ads.wait.state = 'rejected';
  assert.throws(() => offer('wait'), /TikTok rejected Wait/);
  assert.throws(() => launch.offerOn({ launch: { ...now, settings: { ...now.settings, goal: 'clicks' } }, hook: 'dinner', days: 3 }), /only to ads that look for signups/);
});

// Two in one ad group with days left, for the tests of sharing.
const sharing = () => {
  launch.changeLaunch(undefined, (one) => {
    for (const hook of ['santa', 'santa1']) Object.assign(one.ads[hook], { campaign_id: 'c-santa', adgroup_id: 'g-santa', state: 'running', ends_at: iso(midnight(2)) });
  });
};

test('what stops being spent when one is turned off: nothing while another uses the same budget', () => {
  sharing();
  const now = launch.readLaunch();
  const ahead = (hook) => launch.aheadOf(now, hook);
  assert.deepEqual(['dinner', 'wait', 'santa', 'h2'].map(ahead), [160, 40, 0, 0]);
  assert.equal(launch.aheadOf(now, ['santa', 'santa1', 'wait']), 80, 'their budget, once, when both go');
  // Turned off late, most of today is spent already, and an ad that has not started spends nothing before it does.
  assert.equal(launch.savedBy(now, ['santa', 'santa1'], midnight(2) - 6 * HOUR), 5, 'a quarter of the last day');
  assert.equal(launch.savedBy({ ...now, ads: { ...now.ads, wait: { ...now.ads.wait, starts_at: iso(midnight(1)), ends_at: iso(midnight(2)) } } }, 'wait', midnight(1) - 9 * HOUR), 20, 'its one day');
  now.ads.santa1.off = true;
  assert.equal(ahead('santa'), 40);
  now.ads.wait.off = true;
  assert.equal(ahead('wait'), 0);
});

test('more days for one that runs only move its end; one that was off gets its end first and then runs', async () => {
  const world = tiktok();
  const { fetchImpl, did } = world;
  await assert.rejects(launch.turnOn({ hook: 'dinner', days: 3, approved: 59, fetchImpl }), /amount changed/);
  await assert.rejects(launch.turnOn({ hook: 'dinner', days: 3, fetchImpl }), /amount changed/);
  assert.equal(world.seen.length, 0, 'a wrong amount reaches nobody');
  await launch.turnOn({ hook: 'dinner', days: 3, approved: 60, fetchImpl });
  // As it was asked for real on 22 Dec 2026.
  assert.deepEqual(did('smart_plus_update_adgroup'), [{ action: 'smart_plus_update_adgroup', advertiser_id: ADVERTISER, adgroup_id: 'g-dinner', params: { schedule_type: 'SCHEDULE_START_END', schedule_end_time: stamp(midnight(11)) } }]);
  assert.deepEqual(world.wrote(), ['smart_plus_update_adgroup']);
  assert.deepEqual([file().ads.dinner.ends_at, file().ads.dinner.days, file().ads.dinner.state], [iso(midnight(11)), 13, 'running']);

  await launch.turnOff({ hook: 'wait', fetchImpl });
  world.seen.length = 0;
  await launch.turnOn({ hook: 'wait', days: 1, approved: 60, fetchImpl });
  assert.deepEqual(world.wrote(), ['smart_plus_update_adgroup', 'smart_plus_resume_ad', 'smart_plus_resume_adgroup', 'smart_plus_resume_campaign']);
  assert.deepEqual([file().ads.wait.off, file().ads.wait.state, standings().wait], [undefined, 'in review', 'review']);
  assert.deepEqual(world.running(), ['a-dinner', 'a-pickone', 'a-wait']);
});

test('of two that share a budget, the one that sells goes on alone once the other is off, also when their days are over', async () => {
  sharing();
  const world = tiktok();
  const { fetchImpl } = world;
  await assert.rejects(launch.turnOn({ hook: 'santa', days: 2, approved: 40, fetchImpl }), /Turn that one off first/);
  await launch.turnOff({ hook: 'santa1', fetchImpl });
  world.seen.length = 0;
  await launch.turnOn({ hook: 'santa', days: 2, approved: 40, fetchImpl });
  assert.deepEqual(world.wrote(), ['smart_plus_update_adgroup']);
  assert.deepEqual([standings().santa, standings().santa1], ['running', 'off']);
  const budgetOf = (hook) => launch.budgetsOf(launch.readLaunch()).find((group) => group.hooks.includes(hook));
  assert.deepEqual([budgetOf('santa').hooks.sort(), budgetOf('santa').ends, budgetOf('santa').on], [['santa', 'santa1'], midnight(4), true]);

  // Both over: with more days for their budget the other one would wake up with it.
  launch.changeLaunch(undefined, (one) => {
    for (const hook of ['santa', 'santa1']) {
      Object.assign(one.ads[hook], { state: 'ended', ends_at: iso(midnight(0)) });
      delete one.ads[hook].off;
    }
  });
  const later = tiktok();
  assert.ok(later.running().includes('a-santa1'), 'its own switch is on');
  await launch.turnOn({ hook: 'santa', days: 1, approved: 20, fetchImpl: later.fetchImpl });
  assert.deepEqual([standings().santa, standings().santa1, file().ads.santa1.off], ['review', 'off', true]);
  assert.ok(later.running().includes('a-santa') && !later.running().includes('a-santa1'));
  assert.equal(budgetOf('santa').ends, midnight(1));
});

test('a budget or an end changed in TikTok Ads Manager is another amount: nothing is turned on for the one that was approved', async () => {
  await launch.turnOff({ hook: 'wait', fetchImpl: tiktok().fetchImpl });
  const world = tiktok();
  world.groups.get('g-wait').budget = 50;
  await assert.rejects(launch.turnOn({ hook: 'wait', approved: 40, fetchImpl: world.fetchImpl }), /amount changed/);
  assert.deepEqual(world.wrote(), []);
  // What was read is on file, so the next offer says it.
  assert.equal(launch.offerOn({ launch: launch.readLaunch(), hook: 'wait' }).amount, 100);
  await launch.turnOn({ hook: 'wait', approved: 100, fetchImpl: world.fetchImpl });
  assert.ok(world.running().includes('a-wait'));

  // The same for all of them, the launch's own ad group too: its settings keep what was approved for the test.
  seed({ status: 'paused', adgroup: { id: 'g-own', name: 'US', starts_at: iso(midnight(-1)), ends_at: iso(midnight(2)) } });
  const all = tiktok();
  all.groups.get('g-own').budget = 30;
  const { amount } = launch.offerAll(launch.readLaunch());
  await assert.rejects(launch.start({ approved: amount, fetchImpl: all.fetchImpl }), /amount changed/);
  assert.deepEqual([all.wrote(), launch.offerAll(launch.readLaunch()).amount, file().settings.daily_budget], [[], amount + 20, 20]);
});

test('one ad of a paused launch is turned on alone: the others stay off, also the one in its campaign', async () => {
  sharing();
  const live = tiktok();
  await launch.pause({ fetchImpl: live.fetchImpl });
  live.seen.length = 0;
  const { fetchImpl } = live;
  assert.equal(launch.offerOn({ launch: launch.readLaunch(), hook: 'santa' }).amount, 40);
  await launch.turnOn({ hook: 'santa', approved: 40, fetchImpl });
  assert.deepEqual(live.running(), ['a-santa']);
  assert.deepEqual(live.did('smart_plus_pause_ad').map((args) => args.ad_id), ['a-santa1']);
  assert.deepEqual([file().status, standings().santa1, standings().dinner], ['live', 'off', 'off']);
  // The other one takes from the same budget: it adds nothing.
  assert.equal(launch.offerOn({ launch: launch.readLaunch(), hook: 'santa1' }).amount, 0);
});

test('the same yes gives the days once: sent twice, sent again, or given in TikTok Ads Manager meanwhile', async () => {
  const world = tiktok();
  const { fetchImpl, did } = world;
  const yes = launch.offerOn({ launch: launch.readLaunch(), hook: 'dinner', days: 3 });
  const send = (more = {}) => launch.turnOn({ hook: 'dinner', days: 3, approved: 60, fetchImpl, ...more });
  await Promise.all([send(), send()]);
  await send({ ends_at: yes.ends_at });
  assert.deepEqual([did('smart_plus_update_adgroup').length, file().ads.dinner.ends_at], [1, iso(midnight(11))]);
  // Three more after those are another yes, to another end.
  await send({ ends_at: launch.offerOn({ launch: launch.readLaunch(), hook: 'dinner', days: 3 }).ends_at });
  assert.equal(file().ads.dinner.ends_at, iso(midnight(14)));
  // Its end moved there to the day that was asked for: nothing is left to buy. To another day: it is not what was approved.
  world.groups.get('g-dinner').schedule_end_time = stamp(midnight(17));
  await send();
  assert.deepEqual([did('smart_plus_update_adgroup').length, file().ads.dinner.ends_at], [2, iso(midnight(17))]);
  world.groups.get('g-dinner').schedule_end_time = stamp(midnight(18));
  await assert.rejects(send(), /Dinner ends on another day now\. Read it again and confirm\./);
  assert.equal(did('smart_plus_update_adgroup').length, 2);

  // The same for one that is off: turned on once, for the days it was given once.
  await launch.turnOff({ hook: 'wait', fetchImpl });
  const on = () => launch.turnOn({ hook: 'wait', days: 1, approved: 60, fetchImpl });
  await Promise.all([on(), on()]);
  assert.deepEqual([did('smart_plus_resume_campaign').length, file().ads.wait.ends_at], [1, iso(midnight(3))]);
});

test('days nobody answered for are looked up, and never bought twice', async () => {
  const world = tiktok({ over: { smart_plus_update_adgroup: unheard } });
  await launch.turnOn({ hook: 'dinner', days: 3, approved: 60, fetchImpl: world.fetchImpl });
  assert.equal(file().ads.dinner.ends_at, iso(midnight(11)));

  // Nor can it be looked up: it says that they may be there, and the same yes again finds them.
  seed();
  let down = false;
  const cut = tiktok({ over: { smart_plus_update_adgroup: (args, answer) => { down = true; return unheard(args, answer); }, smart_plus_list_adgroups: (args, answer) => (down ? drop() : answer(args)) } });
  const yes = () => launch.turnOn({ hook: 'dinner', days: 3, approved: 60, ends_at: iso(midnight(11)), fetchImpl: cut.fetchImpl });
  await assert.rejects(yes(), /TikTok did not answer, so Dinner may have the new days\. Read the ads again before giving it more\.$/);
  assert.equal(file().ads.dinner.ends_at, iso(midnight(11)), 'it may have them, so they are counted');
  down = false;
  await yes();
  assert.deepEqual([cut.did('smart_plus_update_adgroup').length, file().ads.dinner.ends_at], [1, iso(midnight(11))]);

  // TikTok never heard of it: nothing was given.
  seed();
  const deaf = tiktok({ over: { smart_plus_update_adgroup: drop } });
  await assert.rejects(launch.turnOn({ hook: 'dinner', days: 3, approved: 60, fetchImpl: deaf.fetchImpl }), /did not give Dinner more days: Upload-Post did not answer/);
  assert.equal(file().ads.dinner.ends_at, iso(midnight(8)));
});

test('one nobody says whether it was turned on is turned off again, and never reads as off while it may spend', async () => {
  launch.changeLaunch(undefined, (one) => void (one.status = 'paused'));
  const cut = tiktok({ over: { smart_plus_resume_campaign: unheard } });
  await assert.rejects(launch.turnOn({ hook: 'dinner', approved: 160, fetchImpl: cut.fetchImpl }), /did not turn Dinner on: Upload-Post did not answer/);
  assert.deepEqual([cut.running(), file().status, standings().dinner], [[], 'paused', 'off']);
  assert.deepEqual(launch.offerAll(launch.readLaunch()).hooks, ['dinner', 'wait', 'pickone'], 'the launch is as it was');
  await assert.rejects(launch.start({ approved: 240, fetchImpl: cut.fetchImpl }), /did not turn the ads on: Upload-Post did not answer/);
  assert.deepEqual([cut.running(), file().status], [[], 'paused']);

  // It cannot be turned off either.
  const gone = tiktok({ over: { smart_plus_resume_campaign: unheard, smart_plus_pause_campaign: drop } });
  await assert.rejects(launch.turnOn({ hook: 'dinner', approved: 160, fetchImpl: gone.fetchImpl }), /Dinner may be on and spending\. Turn it off, or read the ads again\.$/);
  assert.deepEqual([gone.running(), file().status, standings().dinner, standings().wait], [['a-dinner'], 'live', 'running', 'off']);
  assert.throws(() => launch.startOver(), /Pause the ads first/);
});

test('one whose days were over runs as soon as it has another end: it is written as on before, and turned off if the rest fails', async () => {
  launch.changeLaunch(undefined, (one) => void Object.assign(one.ads.pickone, { ends_at: iso(midnight(-1)), state: 'ended' }));
  const seenOn = [];
  const world = tiktok({ over: {
    smart_plus_update_adgroup: (args, answer) => (seenOn.push(standings().pickone), answer(args)),
    smart_plus_resume_adgroup: () => { throw refuse(500, { message: 'Down' }); },
  } });
  await assert.rejects(launch.turnOn({ hook: 'pickone', days: 2, approved: 40, fetchImpl: world.fetchImpl }), /did not turn Pickone on: Down/);
  assert.deepEqual(seenOn, ['review']);
  assert.ok(!world.running().includes('a-pickone'), 'its campaign was never off');
  assert.deepEqual([standings().pickone, file().ads.pickone.ends_at], ['off', iso(midnight(2))]);
  // With the others over too nothing is on: the launch is paused with it, and it comes back with the launch.
  seed();
  launch.changeLaunch(undefined, (one) => {
    for (const ad of Object.values(one.ads)) Object.assign(ad, { ends_at: iso(midnight(-1)), state: 'ended' });
  });
  await assert.rejects(launch.turnOn({ hook: 'dinner', days: 3, approved: 60, fetchImpl: tiktok({ over: { smart_plus_resume_adgroup: () => { throw refuse(500, { message: 'Down' }); } } }).fetchImpl }), /did not turn Dinner on: Down/);
  assert.deepEqual([file().status, standings().dinner, launch.offerAll(launch.readLaunch()).hooks], ['paused', 'off', ['dinner']]);
});

test('one TikTok gives no more days once its own are over says so, and is not offered twice', async () => {
  launch.changeLaunch(undefined, (one) => void Object.assign(one.ads.pickone, { ends_at: iso(midnight(-1)), state: 'ended' }));
  const { fetchImpl, wrote } = tiktok({ over: { smart_plus_update_adgroup: () => { throw refuse(400, { message: 'The ad group has ended' }); } } });
  await assert.rejects(launch.turnOn({ hook: 'pickone', days: 2, approved: 40, fetchImpl }), /TikTok gave Pickone no more days now that its own are over: The ad group has ended\. Nothing was turned on or spent\.$/);
  assert.deepEqual(wrote(), ['smart_plus_update_adgroup']);
  const { ads } = await launch.launchState();
  assert.deepEqual([ads.pickone.standing, ads.pickone.on, file().ads.pickone.ends_at], ['over', null, iso(midnight(-1))]);
  assert.throws(() => launch.offerOn({ launch: launch.readLaunch(), hook: 'pickone', days: 2 }), /TikTok gave Pickone no more days/);
});

test('days given to the ad of the launch’s own campaign are in the most the launch can spend', async () => {
  const { fetchImpl } = tiktok();
  const before = launch.ceilingOf(await launch.refresh({ fetchImpl }));
  await launch.turnOn({ hook: 'h2', days: 3, approved: 60, fetchImpl });
  const now = launch.readLaunch();
  assert.deepEqual([now.adgroup.ends_at, now.adgroup.days, now.settings.days], [iso(midnight(3)), 6, 3]);
  assert.equal(launch.ceilingOf(now), before + 60);
});

// ------------------------------------------------------------ one more

const nameOfAd = 'garage · The garage · 78975e';
const MADE = ['create_media_upload', 'complete_media_upload', 'upload_video', 'create_media_upload', 'complete_media_upload', 'upload_image', 'smart_plus_create_campaign', 'smart_plus_create_adgroup', 'smart_plus_create_ad', 'smart_plus_resume_ad', 'smart_plus_resume_adgroup', 'smart_plus_resume_campaign'];

test('a new ad goes in a campaign of its own, asked for as the ones that TikTok took, and then runs', async () => {
  const world = tiktok();
  const { fetchImpl, did } = world;
  const offer = launch.offerAdd({ launch: launch.readLaunch(), hook: 'garage' });
  assert.deepEqual(offer, { hook: 'garage', days: 2, daily: 20, currency: 'EUR', amount: 40, ends_at: iso(midnight(2)) });
  await assert.rejects(launch.addAd({ hook: 'garage', days: 3, approved: 40, fetchImpl }), /amount changed/);
  assert.equal(world.seen.length, 0);
  const said = [];
  await launch.addAd({ hook: 'garage', days: 2, daily: 20, approved: 40, emit: (text) => said.push(text), fetchImpl });
  assert.deepEqual(world.wrote(), MADE);
  assert.ok(said.length >= 5 && said.at(-1) === 'Turning it on.');

  // The parameters TikTok took by hand on 22 Dec 2026.
  assert.deepEqual(did('smart_plus_create_campaign')[0].params, { campaign_name: 'OpenAdStudio · The garage · garage · 78975e', objective_type: 'WEB_CONVERSIONS', sales_destination: 'WEBSITE', budget_optimize_on: false, idempotency_key: 'openads-78975e-garage-campaign', operation_status: 'DISABLE' });
  const { schedule_start_time: starts, ...group } = did('smart_plus_create_adgroup')[0].params;
  assert.ok(Math.abs(Date.parse(`${starts.replace(' ', 'T')}Z`) - Date.now()) < 60_000);
  assert.deepEqual(group, {
    campaign_id: 'c-new', adgroup_name: 'US · 18+ · signups · 20 EUR a day · garage · 78975e',
    promotion_type: 'WEBSITE', placement_type: 'PLACEMENT_TYPE_NORMAL', placements: ['PLACEMENT_TIKTOK'],
    optimization_goal: 'CONVERT', pixel_id: PIXEL, optimization_event: 'ON_WEB_REGISTER',
    bid_type: 'BID_TYPE_NO_BID', billing_event: 'OCPM', budget_mode: 'BUDGET_MODE_DAY', budget: 20,
    targeting_optimization_mode: 'AUTOMATIC',
    targeting_spec: { location_ids: ['6252001'], spc_audience_age: 'OVER_EIGHTEEN', languages: ['en'], excluded_audience_ids: ['196735706'] },
    schedule_type: 'SCHEDULE_START_END', schedule_end_time: stamp(midnight(2)),
    idempotency_key: 'openads-78975e-garage-adgroup', operation_status: 'DISABLE',
  });
  const url = 'https://slotly.example/garage/?utm_source=tiktok&utm_medium=paid&utm_campaign=openadstudio-problem-first&utm_content=garage';
  assert.deepEqual(did('smart_plus_create_ad')[0].params, {
    adgroup_id: 'g-new', ad_name: nameOfAd,
    creative_list: [{ creative_info: { ad_format: 'SINGLE_VIDEO', video_info: { video_id: 'v-1' }, image_info: [{ web_uri: 'cover-1' }], identity_id: 'a0000000-0000-4000-8000-000000000001', identity_type: 'BC_AUTH_TT', identity_authorized_bc_id: '7500000000000000002', aigc_disclosure_type: 'SELF_DISCLOSURE' } }],
    ad_text_list: [{ ad_text: 'The phone stopped ringing.' }], landing_page_url_list: [{ landing_page_url: url }],
    ad_configuration: { call_to_action_id: '7700000000000000002' }, idempotency_key: 'openads-78975e-ad-garage-ai', operation_status: 'DISABLE',
  });

  const now = file();
  const { starts_at, on_at, ...made } = now.ads.garage;
  assert.ok(starts_at && on_at);
  assert.deepEqual(made, { campaign_id: 'c-new', adgroup_id: 'g-new', daily_budget: 20, days: 2, ends_at: iso(midnight(2)), shown: { languages: ['en'], left_out: ['Signed up'] }, text: 'The phone stopped ringing.', id: 'a-new', ai_label: true, name: nameOfAd, url, state: 'in review', note: null, pixel_id: PIXEL, label: 'The garage', say: 'Who is minding the shop?', take: script.takeKey(studio.readPlan().plan, studio.readPlan().plan.hooks[0]) });
  assert.deepEqual([now.settings.hooks.at(-1), now.creatives.garage.video_id, now.creatives.garage.video === now.videos.garage], ['garage', 'v-1', true]);
  assert.ok(existsSync(inLaunch('videos', 'garage.mp4')) && existsSync(inLaunch('videos', 'garage.jpg')));
  assert.equal(world.running().length, 4);
  assert.deepEqual((await launch.launchState()).waiting, []);
  await assert.rejects(launch.addAd({ hook: 'garage', approved: 40, fetchImpl }), /The garage is one of these ads already/);
});

test('a yes to a new ad says until when, and past midnight it is asked for again', async () => {
  const world = tiktok();
  // Asked for two days yesterday: today the same two would end a day later than the owner was told.
  await assert.rejects(launch.addAd({ hook: 'garage', days: 2, approved: 40, ends_at: iso(midnight(1)), fetchImpl: world.fetchImpl }), /“The garage” ends on another day now\. Read it again and confirm\./);
  assert.deepEqual(world.wrote(), []);
  await launch.addAd({ hook: 'garage', days: 2, approved: 40, ends_at: iso(midnight(2)), fetchImpl: world.fetchImpl });
  assert.equal(file().ads.garage.ends_at, iso(midnight(2)));
});

test('a new ad may say other words and open another page of their site, and never a page of anybody else', async () => {
  const { did, fetchImpl } = tiktok();
  const own = { text: 'From $24 a month, TikTok included.', page: 'https://www.upload-post.com/lp/price/' };
  await launch.addAd({ hook: 'garage', approved: 40, own, fetchImpl });
  const [{ params }] = did('smart_plus_create_ad');
  assert.deepEqual(params.ad_text_list, [{ ad_text: own.text }]);
  const sent = new URL(params.landing_page_url_list[0].landing_page_url);
  assert.deepEqual([sent.origin + sent.pathname, sent.searchParams.get('utm_content')], ['https://www.upload-post.com/lp/price/', 'garage']);
  assert.equal(launch.readLaunch().ads.garage.text, own.text);

  assert.throws(() => launch.ownWords({ text: 'x'.repeat(101) }), /100 characters at most, and this one is 101/);
  for (const page of ['https://upload-post.com.evil.example/', 'https://notupload-post.com/', 'https://evil.example/?to=upload-post.com']) assert.throws(() => launch.ownWords({ page }), /only opens a page of their own site: .*upload-post\.com/, page);
  assert.throws(() => launch.ownWords({ page: 'javascript:alert(1)' }), /begins with https/);
  assert.deepEqual(launch.ownWords({ page: 'https://app.upload-post.com/pricing' }), { page: 'https://app.upload-post.com/pricing' });
  assert.deepEqual(launch.ownWords({ text: '  ' }), {});
});

test('why TikTok turned an ad down is read once, and the ad goes in again only when something of it changed', async () => {
  const denied = (world) => { world.denied = new Set(['a-garage']); return world; };
  // The garage ran, spent something, and TikTok thought better of it.
  const made = { text: 'Free forever.', url: 'https://slotly.example/garage/?utm_source=tiktok&utm_content=garage', on_at: iso(Date.now() - DAY) };
  const video = readJson(out('garage.json')).version_hash;
  seed({ ads: { dinner: ad('dinner', { ends_at: iso(midnight(8)) }), garage: ad('garage', { ...made, label: 'The garage', ends_at: iso(midnight(2)) }) }, videos: { garage: video }, creatives: { garage: { video, video_id: 'v-0', image_id: 'cover-0' } } });
  launch.changeLaunch(undefined, (one) => void (one.settings.hooks = ['dinner', 'garage']));
  const status = { garage: 'AD_STATUS_AUDIT_DENY' };
  const world = denied(tiktok({ over: { smart_plus_list_ads: (args, answer) => ({ ads: answer(args).ads.map((one) => (one.smart_plus_ad_id === 'a-garage' ? { ...one, secondary_status: status.garage } : one)) }) } }));
  const { fetchImpl, did } = world;

  await launch.refresh({ fetchImpl });
  await launch.refresh({ fetchImpl });
  assert.deepEqual(did('reporting_get_reviews').map(({ params }) => params), [{ level: 'smart_plus_ad', smart_plus_ad_ids: ['a-garage'], lang: 'en' }], 'known once, it is not asked again');
  const { refused, note, state } = file().ads.garage;
  assert.deepEqual([refused.why, refused.fix, note, state], ['The words promise something free.', 'Say its limits.', 'The words promise something free.', 'rejected']);
  assert.throws(() => launch.offerOn({ launch: launch.readLaunch(), hook: 'garage', days: 2 }), /TikTok rejected The garage: The words promise something free\. TikTok suggests: Say its limits\./);

  // As it was, it is turned down again: nothing is made. Off, or in a paused campaign, it is still one TikTok did not take.
  const add = (own) => launch.addAd({ hook: 'garage', approved: 40, ...(own ? { own } : {}), fetchImpl });
  await launch.turnOff({ hook: 'garage', fetchImpl });
  status.garage = 'AD_STATUS_CAMPAIGN_DISABLE';
  await launch.refresh({ fetchImpl });
  assert.equal(standings().garage, 'off');
  assert.throws(() => launch.offerOn({ launch: launch.readLaunch(), hook: 'garage', days: 0 }), /TikTok rejected The garage/);
  await assert.rejects(add({ text: 'Free forever.', page: 'https://slotly.example/garage/' }), /TikTok turned down this same ad: The words promise something free\. TikTok suggests: Say its limits\. Change what it objects to first/);
  assert.equal(did('smart_plus_create_campaign').length, 0);

  // With other words it goes in as another ad, in a campaign of its own, and the video goes up once.
  await add({ text: 'Free for ten posts a month.' });
  const now = file();
  assert.deepEqual([now.ads.garage.id, now.ads.garage.text, now.ads.garage.round, now.ads.garage.refused, now.adding.garage], ['a-new', 'Free for ten posts a month.', 2, undefined, undefined]);
  assert.deepEqual(did('smart_plus_create_ad')[0].params.ad_name, nameOfAd.replace('garage', 'garage_2'));
  assert.equal(did('upload_video').length, 0);
  assert.deepEqual([now.replaced.map((one) => [one.hook, one.id, one.off, one.text]), world.running()], [[['garage', 'a-garage', true, 'Free forever.']], ['a-dinner', 'a-new']]);

  // What the first one spent is still counted: with the days, by its own name, and in the numbers of its version.
  assert.deepEqual(launch.everyAd(now).map(([name, { id }]) => [name, id]), [['dinner', 'a-dinner'], ['garage', 'a-new'], ['garage_1', 'a-garage']]);
  const groups = Object.fromEntries(launch.budgetsOf(now).map((group) => [group.id, group]));
  assert.deepEqual([groups['g-garage'].hooks, groups['g-garage'].on, Boolean(groups['g-garage'].off_at), groups['g-new'].hooks, groups['g-new'].on], [['garage_1'], false, true, ['garage'], true]);
  assert.ok(launch.adgroupIds(now).includes('g-garage'));

  // Turned down again, the next one is a third. TikTok taking it is what forgets the reason.
  status.garage = 'AD_STATUS_DELIVERY_OK';
  await launch.refresh({ fetchImpl: tiktok({ over: { smart_plus_list_ads: () => ({ ads: [{ smart_plus_ad_id: 'a-new', secondary_status: 'AD_STATUS_AUDIT_DENY' }] }) } }).fetchImpl });
  assert.equal(file().ads.garage.refused.why, 'The words promise something free.');
  await launch.refresh({ fetchImpl: tiktok({ over: { smart_plus_list_ads: () => ({ ads: [{ smart_plus_ad_id: 'a-new', secondary_status: 'AD_STATUS_REAUDIT' }] }) } }).fetchImpl });
  assert.equal(file().ads.garage.refused, undefined);
});

test('one that takes the place of a rejected ad and stops halfway goes on from there; the rejected one stays until it is made', async () => {
  const video = readJson(out('garage.json')).version_hash;
  for (const step of ['smart_plus_create_campaign', 'smart_plus_create_adgroup', 'smart_plus_create_ad', 'smart_plus_resume_ad']) {
    seed({ ads: { dinner: ad('dinner', { ends_at: iso(midnight(8)) }), garage: ad('garage', { state: 'rejected', refused: { at: iso(Date.now()), why: 'No.', fix: null }, text: 'Free forever.', ends_at: iso(midnight(2)) }) }, videos: { garage: video } });
    let failed = false;
    const world = tiktok({ over: { [step]: (args, answer) => { if (failed) return answer(args); failed = true; throw refuse(500, { message: 'Down' }); } } });
    const add = () => launch.addAd({ hook: 'garage', approved: 40, own: { text: 'Ten posts a month.' }, fetchImpl: world.fetchImpl });
    await assert.rejects(add(), /Down/, step);
    const half = file();
    assert.deepEqual([half.ads.garage.id, (half.replaced ?? []).length], step === 'smart_plus_resume_ad' ? ['a-new', 1] : ['a-garage', 0], step);
    await add();
    for (const level of ['campaign', 'adgroup', 'ad']) assert.equal(world.did(`smart_plus_create_${level}`).length, step === `smart_plus_create_${level}` ? 2 : 1, `${level} after ${step}`);
    assert.deepEqual([file().ads.garage.id, file().replaced.length, file().adding.garage, world.running()], ['a-new', 1, undefined, ['a-dinner', 'a-new']], step);
  }
});

test('an ad that stopped at any step goes on from there, and nothing is made twice', async () => {
  for (const step of ['upload_video', 'upload_image', 'smart_plus_create_campaign', 'smart_plus_create_adgroup', 'smart_plus_create_ad', 'smart_plus_resume_ad', 'smart_plus_resume_campaign']) {
    seed();
    let failed = false;
    const world = tiktok({ over: { [step]: (args, answer) => { if (failed) return answer(args); failed = true; throw refuse(500, { message: 'Down' }); } } });
    await assert.rejects(launch.addAd({ hook: 'garage', approved: 40, fetchImpl: world.fetchImpl }), /Down/, step);
    assert.ok(!world.running().includes('a-new'), step);
    await launch.addAd({ hook: 'garage', approved: 40, fetchImpl: world.fetchImpl });
    for (const action of new Set(MADE.filter((one) => /^(upload|smart_plus_create)/.test(one)))) assert.equal(world.did(action).length, action === step ? 2 : 1, `${action} after ${step}`);
    assert.ok(world.running().includes('a-new'), step);
    assert.equal(file().adding?.garage, undefined);
    assert.equal(standings().garage, 'review');
  }
});

test('one TikTok made without saying so is found by its name, not made again', async () => {
  const lost = (args, answer) => {
    answer(args);
    throw refuse(502, { code: 'write_outcome_unknown', message: 'No answer' });
  };
  const world = tiktok({ over: { smart_plus_create_campaign: lost, smart_plus_create_adgroup: lost, smart_plus_create_ad: lost } });
  await launch.addAd({ hook: 'garage', approved: 40, fetchImpl: world.fetchImpl });
  for (const level of ['campaign', 'adgroup', 'ad']) assert.equal(world.did(`smart_plus_create_${level}`).length, 1, level);
  assert.deepEqual([file().ads.garage.campaign_id, file().ads.garage.adgroup_id, file().ads.garage.id], ['c-new', 'g-new', 'a-new']);
});

test('what TikTok made while nobody could hear it is found on the next try, also for another budget', async () => {
  for (const level of ['campaign', 'adgroup', 'ad']) {
    seed();
    let [once, down] = [true, false];
    const world = tiktok({ over: {
      [`smart_plus_create_${level}`]: (args, answer) => { if (!once) return answer(args); once = false; down = true; return unheard(args, answer); },
      [`smart_plus_list_${level}s`]: (args, answer) => (down ? drop() : answer(args)),
    } });
    await assert.rejects(launch.addAd({ hook: 'garage', approved: 40, fetchImpl: world.fetchImpl }), /did not confirm it\. Look for “/, level);
    down = false;
    // Its ad group, once it has one, keeps the budget it was made with: it is ready, and off.
    const next = launch.addAd({ hook: 'garage', daily: 30, approved: level === 'ad' ? 40 : 60, fetchImpl: world.fetchImpl });
    if (level === 'adgroup') await assert.rejects(next, /TikTok has another budget for this ad: 20 EUR a day\. It is ready and off\./);
    else await next;
    for (const one of ['campaign', 'adgroup', 'ad']) assert.equal(world.did(`smart_plus_create_${one}`).length, 1, `${one} after ${level}`);
    assert.equal(world.running().includes('a-new'), level !== 'adgroup', level);
  }
});

test('an ad begun before is turned on only when TikTok says what its ad group may spend now', async () => {
  const cut = tiktok({ over: { smart_plus_create_ad: () => { throw new Error('refused'); } } });
  await assert.rejects(launch.addAd({ hook: 'garage', approved: 40, fetchImpl: cut.fetchImpl }));
  assert.ok(file().adding.garage.adgroup_id);
  let asked = 0;
  const silent = tiktok({ over: { smart_plus_list_campaigns: (args) => ({ campaigns: [{ campaign_id: file().adding.garage.campaign_id }] }), smart_plus_list_adgroups: () => ({ adgroups: (asked += 1) === 1 ? [{ adgroup_id: file().adding.garage.adgroup_id }] : [] }), smart_plus_create_ad: () => ({ smart_plus_ad_id: 'a-new' }) } });
  await assert.rejects(launch.addAd({ hook: 'garage', approved: 40, fetchImpl: silent.fetchImpl }), /TikTok did not say what “?The garage”? may spend now/);
  assert.ok(asked > 1);
  assert.ok(!silent.running().includes('a-new'));
});

test('one begun another day is given the days that were approved, and never another budget', async () => {
  let down = true;
  const world = tiktok({ over: { smart_plus_create_ad: (args, answer) => { if (down) throw refuse(500, { message: 'Down' }); return answer(args); } } });
  await assert.rejects(launch.addAd({ hook: 'garage', approved: 40, fetchImpl: world.fetchImpl }), /Down/);
  down = false;
  // As if that had been yesterday.
  world.groups.get('g-new').schedule_end_time = stamp(midnight(1));
  launch.changeLaunch(undefined, (one) => void (one.adding.garage.ends_at = iso(midnight(1))));
  assert.equal(launch.offerAdd({ launch: launch.readLaunch(), hook: 'garage', daily: 90 }).daily, 20, 'its ad group has its budget');
  await launch.addAd({ hook: 'garage', approved: 40, fetchImpl: world.fetchImpl });
  assert.deepEqual([world.did('smart_plus_update_adgroup').at(-1).params.schedule_end_time, file().ads.garage.ends_at], [stamp(midnight(2)), iso(midnight(2))]);

  seed();
  const other = tiktok({ over: { smart_plus_list_adgroups: (args, answer) => ({ adgroups: answer(args).adgroups.map((group) => ({ ...group, budget: 500 })) }) } });
  await assert.rejects(launch.addAd({ hook: 'garage', approved: 40, fetchImpl: other.fetchImpl }), /TikTok has another budget for this ad: 500 EUR a day/);
  assert.ok(!other.running().includes('a-new'));
});

test('everything paused while an ad is being put in: it is made, and stays off', async () => {
  const wait = door('smart_plus_create_ad');
  const world = tiktok({ before: wait.before });
  const adding = launch.addAd({ hook: 'garage', approved: 40, fetchImpl: world.fetchImpl });
  await wait.reached;
  await launch.pause({ fetchImpl: world.fetchImpl });
  wait.open();
  await assert.rejects(adding, /stays off/);
  assert.deepEqual([world.running(), file().status, standings().garage, file().ads.garage.off], [[], 'paused', 'off', true]);
  // Turned on afterwards by itself, there is nothing left to add.
  await launch.turnOn({ hook: 'garage', approved: 40, fetchImpl: world.fetchImpl });
  assert.deepEqual([world.running(), file().adding?.garage], [['a-new'], undefined]);
});

test('preparing the ads again after one was put in takes nothing out of the launch, and makes nothing', async () => {
  const world = tiktok();
  const { fetchImpl } = world;
  await launch.addAd({ hook: 'garage', approved: 40, fetchImpl });
  await launch.pause({ fetchImpl });
  const before = file();
  world.seen.length = 0;
  await launch.prepare({ settings: { ...before.settings, hooks: ['garage'], days: 2 }, fetchImpl, pollMs: 1 });
  assert.deepEqual([file(), world.wrote()], [before, []]);
});

test('stopping it while the new ad is being turned on turns it off', async () => {
  const wait = door('smart_plus_resume_adgroup');
  const world = tiktok({ before: wait.before });
  const stopping = new AbortController();
  const adding = launch.addAd({ hook: 'garage', approved: 40, signal: stopping.signal, fetchImpl: world.fetchImpl });
  await wait.reached;
  stopping.abort();
  wait.open();
  await assert.rejects(adding, /stays off/);
  assert.ok(!world.running().includes('a-new'));
  assert.deepEqual([standings().garage, standings().dinner], ['off', 'running']);
});

test('a video made again since its ad was begun runs as it is now, in a campaign of its own', async () => {
  let down = true;
  const world = tiktok({ over: { smart_plus_resume_ad: (args, answer) => { if (down) throw refuse(500, { message: 'Down' }); return answer(args); } } });
  const add = () => launch.addAd({ hook: 'garage', approved: 40, fetchImpl: world.fetchImpl });
  await assert.rejects(add(), /Down/);
  assert.equal(file().ads.garage.say, 'Who is minding the shop?');
  film({ ...GARAGE, lines: [{ ...GARAGE.lines[0], say: 'Nobody calls me now.' }] });
  down = false;
  await add();
  const [first, second] = world.did('smart_plus_create_ad').map(({ params }) => params);
  assert.deepEqual([first.ad_name, second.ad_name], [nameOfAd, nameOfAd.replace('garage', 'garage_2')]);
  assert.notEqual(second.idempotency_key, first.idempotency_key);
  assert.equal(second.creative_list[0].creative_info.video_info.video_id, 'v-2');
  const { garage } = file().ads;
  assert.deepEqual([garage.say, garage.campaign_id, file().videos.garage], ['Nobody calls me now.', 'c-new1', readJson(out('garage.json')).version_hash]);
  assert.deepEqual(world.running().filter((id) => id.startsWith('a-new')), [garage.id]);
  assert.deepEqual([(await launch.launchState()).waiting, file().adding?.garage], [[], undefined]);
});

test('one half made whose campaign was deleted on TikTok, or whose days went by, is made again', async () => {
  for (const past of [false, true]) {
    seed();
    let down = true;
    const world = tiktok({ over: { smart_plus_create_ad: (args, answer) => { if (down) throw refuse(400, { message: 'No' }); return answer(args); }, smart_plus_list_campaigns: (args, answer) => ({ campaigns: answer(args).campaigns.filter((one) => past || one.campaign_id !== 'c-new') }) } });
    const add = () => launch.addAd({ hook: 'garage', approved: 40, fetchImpl: world.fetchImpl });
    await assert.rejects(add(), /TikTok refused the ad of “The garage”: No/);
    down = false;
    if (past) launch.changeLaunch(undefined, (one) => void (one.adding.garage.ends_at = iso(midnight(-1))));
    await add();
    assert.deepEqual(['campaign', 'adgroup'].map((level) => world.did(`smart_plus_create_${level}`).length), [2, 2]);
    assert.deepEqual([file().ads.garage.campaign_id, file().ads.garage.ends_at, standings().garage], ['c-new1', iso(midnight(2)), 'review']);
    // Its video was there already: it is not uploaded again.
    assert.equal(world.did('upload_video').length, 1);
  }
});

test('an ad added before the clock of the ad account was known ends at its midnight, not at another', async () => {
  const saved = seed();
  delete saved.account.timezone;
  writeJson(inLaunch('launch.json'), saved);
  const { fetchImpl, did } = tiktok();
  await launch.addAd({ hook: 'garage', approved: 40, fetchImpl });
  assert.deepEqual([did('smart_plus_create_adgroup')[0].params.schedule_end_time, file().ads.garage.ends_at, file().account.timezone], [stamp(midnight(2)), iso(midnight(2)), 'Etc/GMT-1']);
});

test('what cannot be added says why, and leaves nothing behind', async () => {
  const no = (change, hook = 'garage') => () => launch.offerAdd({ launch: { ...launch.readLaunch(), ...change }, hook });
  assert.throws(no({ live_since: null }), /No ad has run yet/);
  assert.throws(no({ settings: { ...file().settings, goal: undefined } }), /only when they look for signups/);
  assert.throws(no({}, 'dinner'), /Dinner is one of these ads already/);
  assert.throws(no({}, '../x'), /Choose which video/);
  assert.throws(() => launch.offerAdd({ launch: launch.readLaunch(), hook: 'garage', daily: 5 }), /at least 20/);
  assert.throws(() => launch.offerAdd({ launch: launch.readLaunch(), hook: 'garage', days: 90 }), /between 2 and 30 days/);
  const world = tiktok();
  await assert.rejects(launch.addAd({ hook: 'nobody', approved: 40, fetchImpl: world.fetchImpl }), /Make this video first/);
  assert.equal(world.seen.length, 0);
  // A name every object has here is a builder in Spanish: without its video it is no ad begun, and with it one like any other.
  await assert.rejects(launch.addAd({ hook: 'constructor', approved: 40, fetchImpl: world.fetchImpl }), /Make this video first/);
  assert.deepEqual(world.wrote(), []);
  film({ ...GARAGE, id: 'constructor', name: 'El constructor' });
  await launch.addAd({ hook: 'constructor', approved: 40, fetchImpl: world.fetchImpl });
  assert.deepEqual([file().ads.constructor.campaign_id, standings().constructor, world.wrote()], ['c-new', 'review', MADE]);
});

test('a new ad leaves out the audiences there still are, and says which it could not', async () => {
  const saved = seed();
  saved.settings.excluded_ids = ['196735706', '196742518', '1'];
  writeJson(inLaunch('launch.json'), saved);
  const world = tiktok({ over: { audiences: () => ({ audiences: [{ audience_id: '196735706', name: 'Signed up', is_valid: true }, { audience_id: '196742518', name: 'Paid', is_valid: false }] }) } });
  const real = globalThis.fetch;
  globalThis.fetch = world.fetchImpl;
  try {
    const { summary } = await TASKS['add-ad'].worker({ options: { add: { hook: 'garage', days: 2, daily: 20, approved: 40 } }, signal: null, emit: () => {} });
    assert.match(summary, /It could not leave out “Paid” or an audience that is no longer in your ad account\.$/);
  } finally {
    globalThis.fetch = real;
  }
  assert.deepEqual(world.did('smart_plus_create_adgroup')[0].params.targeting_spec.excluded_audience_ids, ['196735706']);
  assert.deepEqual(file().ads.garage.shown, { languages: ['en'], gone: 1, left_out: ['Signed up'], not_yet: ['Paid'] });
});

// ------------------------------------------------------------ what the page, the agents and the tasks are told

test('the state says how each ad stands and what each change costs', async () => {
  const state = await launch.launchState();
  assert.deepEqual(Object.fromEntries(Object.entries(state.ads).map(([hook, one]) => [hook, one.standing])), { h2: 'over', santa1: 'over', santa: 'over', dinner: 'running', wait: 'running', pickone: 'running' });
  const { dinner, santa, h2 } = state.ads;
  assert.deepEqual([dinner.ahead, dinner.daily, dinner.ends_at, dinner.on, dinner.more.amount, dinner.more.days], [160, 20, iso(midnight(8)), null, 60, 3]);
  assert.deepEqual([h2.ahead, h2.more, h2.on.days, h2.on.amount], [0, null, 3, 60], 'its days are over: three more');
  assert.deepEqual([santa.standing, santa.on.amount], ['over', 60], 'the other cut of its budget is over too, and stays off');
  assert.equal(state.all, null, 'they are on');
  assert.deepEqual(state.waiting, ['garage']);
  assert.deepEqual(state.add.garage, { hook: 'garage', days: 2, daily: 20, currency: 'EUR', amount: 40, ends_at: iso(midnight(2)), text: 'The phone stopped ringing.', page: 'https://slotly.example/garage/' });
  assert.equal('ads' in state && state.launch.ads.dinner.standing, undefined, 'worked out, never written on the launch');
  await launch.pause({ fetchImpl: tiktok().fetchImpl });
  const paused = await launch.launchState();
  assert.deepEqual([paused.all.amount, paused.ads.wait.on.amount, paused.ads.wait.standing, paused.ads.wait.more], [240, 40, 'off', null]);
  rmSync(inLaunch(), { recursive: true });
  const none = await launch.launchState();
  assert.deepEqual([none.ads, none.all, none.add], [{}, null, {}]);
});

const numbers = () => {
  const row = (hook, spend, signups) => ({ hook, label: launch.readLaunch().ads[hook].label ?? 'Version 1', say: 'A line.', spend, impressions: 3000, clicks: 50, signups, state: 'running' });
  writeJson(join(workspaceDir(), 'results', 'latest.json'), { version: 1, launch_id: '78975e', currency: 'EUR', fetched_at: iso(Date.now()), rows: [row('h2', 37.66, 0), row('santa', 40.13, 2), row('dinner', 58.72, 16), row('wait', 40, 3), row('pickone', 15.88, 0)], totals: { spend: 192.39, signups: 21 }, verdict: { state: 'clear', text: 'Dinner wins.' } });
};

test('the call on each ad comes with the numbers, by how the ads stand now', async () => {
  assert.equal(results.resultsState().decision, null);
  numbers();
  const { decision } = results.resultsState();
  assert.deepEqual([decision.best, decision.each, decision.off, decision.more], ['dinner', 3.67, ['pickone', 'wait'], null]);
  assert.ok(decision.saves > 40 && decision.saves < 80, 'what is left of today and of tomorrow, not two whole days');
  assert.deepEqual([decision.rows.santa.say, decision.rows.dinner.brings, decision.rows.santa1.say], ['over', 5.4, 'over'], 'also one the numbers do not have yet');
  await launch.turnOff({ hook: 'pickone', fetchImpl: tiktok().fetchImpl });
  assert.deepEqual(results.resultsState().decision.off, ['wait'], 'without reading the numbers again');
  launch.changeLaunch(undefined, (one) => void (one.id = 'another'));
  assert.equal(results.resultsState().decision, null);
  // Two in one ad group, both told off: what both spend together is saved, once.
  seed();
  sharing();
  const { rows, ...rest } = results.readResults();
  writeJson(join(workspaceDir(), 'results', 'latest.json'), { ...rest, rows: [rows.find((row) => row.hook === 'dinner'), ...['santa', 'santa1'].map((hook) => ({ hook, label: hook, say: 'A line.', spend: 30, impressions: 3000, clicks: 50, signups: 0, state: 'running' }))] });
  const both = results.resultsState().decision;
  assert.deepEqual(both.off, ['santa', 'santa1']);
  assert.ok(both.saves > 20 && both.saves < 40, 'their budget once');
});

test('what an ad spent and brought stays when its campaign is no longer on TikTok', async () => {
  numbers();
  const { fetchImpl } = tiktok({ over: { insights: () => ({ currency: 'EUR', rows: [] }) } });
  const read = await results.fetchResults({ fetchImpl });
  const santa = read.rows.find((row) => row.hook === 'santa');
  assert.deepEqual([santa.spend, santa.signups, santa.state, read.totals.spend, read.totals.signups], [40.13, 2, 'paused', 192.39, 21]);
});

test('the numbers are asked for by the days of the ad account, and an ad put in meanwhile has its row', async () => {
  const wait = door('insights');
  const world = tiktok({ before: wait.before, over: { insights: () => ({ currency: 'EUR', rows: [] }) } });
  const reading = results.fetchResults({ fetchImpl: world.fetchImpl });
  await wait.reached;
  await launch.addAd({ hook: 'garage', approved: 40, fetchImpl: world.fetchImpl });
  wait.open();
  assert.ok((await reading).rows.some((row) => row.hook === 'garage' && row.label === 'The garage'));
  assert.equal(world.did('insights')[0].params.end_date, iso(Date.now() + HOUR).slice(0, 10));
  assert.equal(launch.accountDay({ account: { timezone: 'Etc/GMT-1' } }, Date.parse('2026-12-23T23:30:00Z')), '2026-12-24');
  assert.equal(launch.accountDay({ account: { timezone: 'Nowhere/Land' } }, Date.parse('2026-12-23T23:30:00Z')), '2026-12-23');
});

test('the days of a launch are the ad account’s, read once for a launch from before they were kept', async () => {
  const saved = seed();
  delete saved.account.timezone;
  writeJson(inLaunch('launch.json'), saved);
  const world = tiktok();
  assert.equal((await launch.refresh({ fetchImpl: world.fetchImpl })).account.timezone, 'Etc/GMT-1');
  await launch.refresh({ fetchImpl: world.fetchImpl });
  assert.equal(world.did('accounts').length, 1);
});

test('the task that adds an ad starts only for the amount of its offer, and says what it did', async () => {
  const task = TASKS['add-ad'];
  assert.equal(task.title, 'New ad');
  const ready = (add) => task.ready(null, { add });
  assert.equal(await ready({ hook: 'garage', days: 2, daily: 20, approved: 40 }), null);
  assert.match(await ready({ hook: 'garage', days: 2, daily: 20, approved: 30 }), /amount changed/);
  assert.match(await ready({ hook: 'garage', days: 2, daily: 20 }), /amount changed/);
  assert.match(await ready({ hook: 'dinner', days: 2, approved: 40 }), /already/);
  assert.match(await ready({ hook: 'nobody', days: 2, daily: 20, approved: 40 }), /Make this video first/);
  assert.match(await ready(undefined), /Choose which video|amount changed/);
  const real = globalThis.fetch;
  globalThis.fetch = tiktok().fetchImpl;
  try {
    assert.match((await task.worker({ options: { add: { hook: 'garage', days: 2, daily: 20, approved: 40 } }, signal: null, emit: () => {} })).summary, /^The garage is on\. It can spend 40 EUR at most\./);
  } finally {
    globalThis.fetch = real;
  }
});

test('the review only reads files, and is told the call instead of making it', () => {
  assert.equal(TASKS['review-results'].offline, true);
  numbers();
  const prompt = renderPrompt('review-results', { inputs: null });
  assert.ok(!/\{\{|undefined/.test(prompt));
  assert.ok(prompt.includes('The best ad is Dinner (`dinner`): 3.67 EUR for each signup.'));
  assert.ok(prompt.includes('- Pickone (`pickone`): turn it off. Its `verdict` is `drop`.'));
  assert.ok(prompt.includes('- Dinner (`dinner`): keep it. Its `verdict` is `winner`.'));
  assert.ok(prompt.includes('Never propose turning an ad on or off'));
  rmSync(join(workspaceDir(), 'results'), { recursive: true });
  assert.ok(renderPrompt('review-results', { inputs: null }).includes('There is no call on the ads yet.'));
});
