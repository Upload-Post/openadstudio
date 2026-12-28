import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-launch-test-'));
process.env.OPENADSTUDIO_HOME = dir;
process.env.OPENADSTUDIO_FFMPEG = join(dir, 'no-ffmpeg');
process.env.OPENADSTUDIO_FFPROBE = join(dir, 'no-ffprobe');
process.env.OPENADSTUDIO_UPLOAD_POST_MCP = 'https://upload-post.test/mcp';
process.env.UPLOAD_POST_API_KEY = 'test-key';
delete process.env.FAL_KEY;

const { readJson, writeJson } = await import('../server/config.mjs');
const studio = await import('../server/studio.mjs');
const launch = await import('../server/launch.mjs');
const results = await import('../server/results.mjs');
const { readPublished, readRefusal, tiktokCallToAction } = await import('../server/uploadpost.mjs');
const { workspaceDir } = await import('../server/workspace.mjs');

after(() => rmSync(dir, { recursive: true, force: true }));

const CAPTION = 'Connect Claude to Acme with one URL. Start free.';

/** A plan with two finished versions on disk, as the Create step leaves them. */
function seedVideos() {
  writeJson(join(studio.creativeDir(), 'plan.json'), {
    test: { pattern_id: 'agent-does-the-work', statement: 'A recording beats a static image.' },
    presenter: { look: 'A woman at a desk.' },
    music: null,
    hooks: [
      { id: 'h1', say: 'Your agent wrote the post. Watch it publish.', show: 'Watch it publish' },
      { id: 'h2', say: 'One prompt. Three networks.', show: 'One prompt' },
    ],
    beats: [{ say: 'Start free.', visual: { kind: 'card', title: 'Acme', url: 'acme.com' } }],
    caption: CAPTION,
    landing_url: 'https://acme.com/start?ref=home',
    call_to_action: 'DOWNLOAD',
  });
  const { plan } = studio.readPlan();
  const out = join(studio.creativeDir(), 'out');
  mkdirSync(out, { recursive: true });
  for (const hook of plan.hooks) {
    writeFileSync(join(out, `${hook.id}.mp4`), Buffer.alloc(4096));
    writeJson(join(out, `${hook.id}.json`), { hook: hook.id, say: hook.say, show: hook.show, seconds: 24, bytes: 4096, plan_hash: studio.planHash(plan) });
  }
  return plan;
}

const refuse = (status, body) => {
  const error = new Error('refused');
  error.refusal = `Upload-Post API POST /uploadposts/ads/tiktok failed (${status}): ${JSON.stringify({ success: false, ...body })}`;
  return error;
};

/** What Upload-Post answers, doing nothing, to what publishes or can spend when it is asked without `confirmed`. */
const wantsYes = (name, args) => (name === 'upload_video' || /(^|_)(resume|delete)_/.test(args.action ?? '')) && args.confirmed !== true;
const UNCONFIRMED = { success: undefined, status: 'confirmation_required', executed: false, next_step: 'Nothing has been sent yet.' };

/** A stand-in for Upload-Post's MCP server. `tools[name](args)` answers a call, or throws `refuse(...)`. */
function fakeUploadPost(tools, seen = []) {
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
    const { name, arguments: args } = message.params;
    seen.push({ tool: name, action: args.action ?? null, args });
    try {
      const handler = tools[name];
      if (!handler) throw refuse(500, { message: `no stand-in for ${name}` });
      return reply({ jsonrpc: '2.0', id: message.id, result: { structuredContent: { result: { success: true, ...(wantsYes(name, args) ? UNCONFIRMED : handler(args)) } } } });
    } catch (error) {
      if (!error.refusal) throw error;
      return reply({ jsonrpc: '2.0', id: message.id, result: { isError: true, content: [{ type: 'text', text: error.refusal }] } });
    }
  };
}

/** TikTok and Upload-Post as far as a launch needs them. `over` replaces single answers. */
function world(over = {}) {
  const state = { published: [], statusCalls: 0, uploads: 0, ads: 0, made: { campaigns: [], adgroups: [], ads: [] } };
  const read = {
    accounts: () => ({ accounts: [{ advertiser_id: '7000000000000000001', name: 'Acme Ads', currency: 'EUR', default: true, reauth_required: false, profiles: ['acme'] }], count: 1 }),
    identities: () => ({ identities: [{ identity_id: 'idt-1', identity_type: 'TT_USER', display_name: 'Acme' }, { identity_id: 'idt-2', identity_type: 'TT_USER', display_name: 'someone-else' }] }),
    spark_posts: () => ({ posts: [...state.published, { item_id: '7300000000000000000', text: 'An older post', duration: 12 }] }),
    locations: () => ({ goal: 'traffic', countries: [{ country: 'US', location_id: '1' }, { country: 'ES', location_id: '2' }] }),
    campaigns: () => ({ campaigns: state.made.campaigns }),
    adgroups: () => ({ adgroups: state.made.adgroups }),
    ads: () => ({ ads: state.made.ads }),
    insights: () => ({ currency: 'EUR', totals: {}, rows: [] }),
    pixels: () => ({ pixels: [] }),
    audiences: () => ({ audiences: [] }),
    interests: () => ({ interest_categories: [] }),
    ...over.read,
  };
  const write = {
    connect: () => ({ authorize_url: 'https://business-api.tiktok.com/portal/auth?app_id=1', expires_in: 600 }),
    create_campaign: (args) => {
      state.made.campaigns.push({ campaign_id: 'c1', campaign_name: args.params.name });
      return { campaign_id: 'c1' };
    },
    create_adgroup: (args) => {
      state.made.adgroups.push({ adgroup_id: 'g1', adgroup_name: args.params.name });
      return { adgroup_id: 'g1' };
    },
    create_ad: (args) => {
      state.ads += 1;
      state.made.ads.push({ ad_id: `a${state.ads}`, ad_name: args.params.name, secondary_status: 'AD_STATUS_AUDIT', operation_status: 'DISABLE' });
      return { ad_id: `a${state.ads}`, need_audit: true };
    },
    create_pixel: (args) => ({ pixel_id: '7400000000000000010', pixel_code: 'CNEW456', name: args.params.name }),
    resume_ad: () => ({ message: 'Ad resumed.' }),
    resume_adgroup: () => ({ message: 'Adgroup resumed.' }),
    resume_campaign: () => ({ message: 'Campaign resumed.' }),
    pause_campaign: () => ({ message: 'Campaign paused.' }),
    upload_video: (args) => {
      state.library = (state.library ?? 0) + 1;
      return { video_id: `v-${state.library}`, file_name: args.params.file_name };
    },
    upload_image: () => ({ image_id: `ad-site-i18n-sg/cover-${(state.covers = (state.covers ?? 0) + 1)}` }),
    ...over.write,
  };
  const tools = {
    get_account_info: () => ({ email: 'owner@acme.test', plan: 'advanced' }),
    list_users: () => ({ profiles: [{ username: 'acme', social_accounts: { tiktok: { handle: 'acme', display_name: 'Acme', reauth_required: false }, instagram: '' } }, { username: 'no-tiktok', social_accounts: { tiktok: '' } }] }),
    create_media_upload: () => ({ upload_id: `u${(state.uploads += 1)}`, upload_url: 'https://storage.test/put?sig=1' }),
    complete_media_upload: ({ uploadId }) => ({ media_url: `https://media.test/${uploadId}.mp4` }),
    upload_video: () => ({ request_id: `r${state.uploads}` }),
    get_status: ({ requestId }) => {
      state.statusCalls += 1;
      if (state.statusCalls % 2 === 1) return { request_id: requestId, status: 'in_progress', results: [] };
      const postId = `73${requestId.slice(1).padStart(17, '1')}`;
      state.published.unshift({ item_id: postId, text: CAPTION, duration: 24 });
      return { request_id: requestId, status: 'completed', results: [{ platform: 'tiktok', success: true, post_id: postId, url: `https://www.tiktok.com/@acme/video/${postId}` }] };
    },
    tiktok_ads_read: (args) => read[args.action](args),
    manage_tiktok_ads: (args) => write[args.action](args),
    ...over.tools,
  };
  return { tools, state };
}

const SETTINGS = { mode: 'post', profile: 'acme', countries: 'us, es', daily_budget: 25, days: 5 };
const calls = (seen, action) => seen.filter((item) => item.action === action);

test('what publishes goes with the yes Upload-Post wants, and an answer that did nothing is never read as done', async () => {
  const { withUploadPost, UploadPostError, undone } = await import('../server/uploadpost.mjs');
  const { tools } = world();
  const seen = [];
  const ask = (work, over = {}) => withUploadPost(work, { authorization: 'ApiKey test', fetchImpl: fakeUploadPost({ ...tools, ...over }, seen) });
  const film = { profile: 'acme', caption: CAPTION, mediaUrl: 'https://media.test/1.mp4' };
  assert.equal((await ask((up) => up.publish(film))).result, null, 'on its way, with a request to follow');
  assert.equal(seen.find((item) => item.tool === 'upload_video').args.confirmed, true);

  const nothing = { upload_video: () => UNCONFIRMED, manage_tiktok_ads: () => UNCONFIRMED };
  const no = (error) => error instanceof UploadPostError && error.code === 'confirmation_required' && undone(error);
  await assert.rejects(ask((up) => up.publish(film), nothing), no);
  await assert.rejects(ask((up) => up.createCampaign('7000000000000000001', { name: 'x' }), nothing), no, 'the same for any other call');
});

test('launch settings are coerced and say what is wrong with them', () => {
  const videos = [{ hook: 'h1' }, { hook: 'h2' }];
  const plan = { landing_url: 'https://acme.com/' };
  const good = launch.normalizeSettings({ ...SETTINGS, hooks: ['h2', 'nope'], advertiser_id: '7000000000000000001' }, { videos, plan });
  assert.deepEqual(good.problems, []);
  assert.deepEqual(good.settings.countries, ['US', 'ES']);
  assert.deepEqual(good.settings.hooks, ['h2'], 'only versions that exist');
  assert.equal(good.settings.landing_url, 'https://acme.com/');
  assert.equal(launch.ceiling(good.settings), 125);
  assert.deepEqual(launch.normalizeSettings(SETTINGS, { videos, plan }).settings.hooks, ['h1', 'h2'], 'every version unless told otherwise');

  const bad = launch.normalizeSettings({ mode: 'post', profile: '', countries: 'usa', daily_budget: 5, days: 90, landing_url: 'javascript:alert(1)' }, { videos: [], plan: { landing_url: null } });
  assert.equal(bad.problems.length, 6);
  assert.ok(bad.problems.some((problem) => problem.includes('at least 20')));
  // TikTok's floor is known in a few currencies; elsewhere TikTok is the judge.
  assert.deepEqual(launch.normalizeSettings({ ...SETTINGS, daily_budget: 5 }, { videos, plan, currency: 'JPY' }).problems, []);
  assert.equal(launch.normalizeSettings({ ...SETTINGS, daily_budget: 5 }, { videos, plan, currency: 'EUR' }).problems.length, 1);
});

test('each ad links to the page with its version in the address', () => {
  const url = new URL(launch.taggedUrl('https://acme.com/start?ref=home&utm_source=newsletter', { pattern: 'agent-does-the-work', hook: 'h2' }));
  assert.equal(url.searchParams.get('ref'), 'home');
  assert.equal(url.searchParams.get('utm_source'), 'newsletter', 'a tag the user set is theirs');
  assert.equal(url.searchParams.get('utm_campaign'), 'openadstudio-agent-does-the-work');
  assert.equal(url.searchParams.get('utm_content'), 'h2');
});

test('what Upload-Post says about an upload is read as one of four states', () => {
  assert.deepEqual(readPublished({ status: 'in_progress', results: [] }), { state: 'working' });
  assert.deepEqual(readPublished({ status: 'completed', results: [{ platform: 'tiktok', success: true, post_id: 731, url: 'https://www.tiktok.com/@a/video/731' }] }), { state: 'published', post_id: '731', url: 'https://www.tiktok.com/@a/video/731' });
  assert.equal(readPublished({ status: 'completed', results: [{ platform: 'tiktok', success: true, publish_id: 'p9', url: 'https://evil.test/x' }] }).url, null, 'only an address of TikTok is kept');
  assert.equal(readPublished({ status: 'completed', results: [{ platform: 'tiktok', success: false, error_message: 'Video too short' }] }).error, 'Video too short');
  assert.equal(readPublished({ status: 'completed', results: [{ platform: 'tiktok', success: true, fallback_to_inbox: true }] }).state, 'inbox');
  assert.equal(readPublished({ status: 'failed', message: 'No such profile', results: [] }).error, 'No such profile');
  assert.deepEqual(readRefusal({ detail: 'Upload-Post API POST /x failed (400): {"success":false,"message":"Budget is \\"too low\\"","details":{"code":"tiktok_ads_error"},"code":"tiktok_ads_error"}' }), { status: 400, code: 'tiktok_ads_error', message: 'Budget is "too low"' });
  assert.equal(tiktokCallToAction('DOWNLOAD'), 'DOWNLOAD_NOW');
  assert.equal(tiktokCallToAction('SIGN_UP'), 'SIGN_UP');
});

test('the page learns what can be chosen, and how to connect an ad account', async () => {
  const { tools } = world();
  const options = await launch.launchOptions({ refresh: true, fetchImpl: fakeUploadPost(tools) });
  assert.equal(options.tiktok_allowed, true);
  assert.deepEqual(options.profiles.map((profile) => profile.username), ['acme'], 'only profiles with a TikTok account');
  assert.equal(options.accounts[0].currency, 'EUR');
  assert.deepEqual(options.countries, ['US', 'ES']);

  const none = world({ read: { accounts: () => { throw refuse(404, { message: 'No TikTok ad account connected.' }); } } });
  const empty = await launch.launchOptions({ refresh: true, fetchImpl: fakeUploadPost(none.tools) });
  assert.deepEqual(empty.accounts, []);
  assert.equal(empty.problem, null, 'no ad account yet is not an error');
  const off = world({ read: { accounts: () => { throw refuse(503, { code: 'tiktok_ads_disabled', message: 'TikTok Ads is not available yet.' }); } } });
  assert.match((await launch.launchOptions({ refresh: true, fetchImpl: fakeUploadPost(off.tools) })).problem, /not switched on/);

  assert.equal(await launch.connectAdsUrl('acme', { fetchImpl: fakeUploadPost(tools) }), 'https://business-api.tiktok.com/portal/auth?app_id=1');
  const odd = world({ write: { connect: () => ({ authorize_url: 'https://tiktok.com.evil.test/auth' }) } });
  await assert.rejects(launch.connectAdsUrl(null, { fetchImpl: fakeUploadPost(odd.tools) }), /no page to connect/);
});

test('a launch publishes each version and builds the ads around the posts, all paused', async () => {
  seedVideos();
  const seen = [];
  const { tools } = world();
  const made = await launch.prepare({ settings: SETTINGS, fetchImpl: fakeUploadPost(tools, seen), pollMs: 1 });

  assert.equal(seen[0].authorization, 'ApiKey test-key');
  assert.equal(made.status, 'paused');
  assert.equal(made.account.currency, 'EUR');
  assert.equal(made.identity.id, 'idt-1', 'the TikTok account of the profile, not the other one linked to the ad account');
  assert.deepEqual(Object.keys(made.posts), ['h1', 'h2']);
  assert.notEqual(made.posts.h1.item_id, made.posts.h2.item_id);
  assert.match(made.posts.h1.url, /^https:\/\/www\.tiktok\.com\/@acme\/video\//);

  // Each video goes up once, to a signed address that takes no credentials, and is published labelled as AI-made.
  const puts = seen.filter((item) => item.put);
  assert.equal(puts.length, 2);
  assert.ok(!Object.keys(puts[0].headers).some((name) => name.toLowerCase() === 'authorization'));
  const published = seen.filter((item) => item.tool === 'upload_video');
  assert.equal(published.length, 2);
  assert.deepEqual(published[0].args.platforms, ['tiktok']);
  assert.equal(published[0].args.user, 'acme');
  assert.equal(published[0].args.title, CAPTION);
  assert.equal(published[0].args.platformOptions.tiktokIsAiGenerated, true);

  // One campaign, one ad group with the budget and the audience, one ad per version.
  assert.equal(calls(seen, 'create_campaign').length, 1);
  const group = calls(seen, 'create_adgroup')[0].args;
  assert.equal(group.advertiser_id, '7000000000000000001');
  assert.deepEqual(group.params.budget, { amount: 25, type: 'daily' });
  assert.deepEqual(group.params.targeting, { countries: ['US', 'ES'], age_min: 18 });
  // With its time: a date alone runs to the last second of that day, a day more than was approved.
  assert.equal(group.params.schedule.end_date, `${made.adgroup.end_date}T00:00:00.000Z`);
  assert.equal(made.adgroup.ends_at, group.params.schedule.end_date);
  const ads = calls(seen, 'create_ad').map((item) => item.args.params);
  assert.equal(ads.length, 2);
  assert.equal(ads[0].identity_id, 'idt-1');
  assert.equal(ads[0].post_id, made.posts.h1.item_id);
  assert.equal(new URL(ads[1].landing_page_url).searchParams.get('utm_content'), 'h2');
  assert.equal(ads[0].call_to_action, 'DOWNLOAD_NOW');

  // Nothing is created running, and nothing is switched on.
  for (const item of seen.filter((entry) => String(entry.action).startsWith('create_'))) assert.equal(item.args.params.status, 'paused', item.action);
  assert.ok(!seen.some((item) => String(item.action).startsWith('resume_')));
  assert.equal(launch.readLaunch().ads.h2.id, 'a2');

  // Asked again, there is nothing left to do: no second post, no second campaign.
  const again = [];
  await launch.prepare({ settings: SETTINGS, fetchImpl: fakeUploadPost(tools, again), pollMs: 1 });
  assert.ok(!again.some((item) => item.tool === 'upload_video' || String(item.action).startsWith('create_')));
});

test('the page of an ad is said with all that may decide what opens, and one with a user name in it is refused', () => {
  assert.equal(launch.pageOf('https://acme.com/a?utm_source=x&utm_medium=x&utm_campaign=x&utm_term=x&utm_content=x&ref=1&utm_id=7'), 'https://acme.com/a?ref=1&utm_id=7');
  const given = (landing_url) => launch.normalizeSettings({ ...SETTINGS, landing_url }, { videos: [{ hook: 'h1' }], plan: { landing_url: 'https://acme.com/', caption: 'Hello' } });
  assert.deepEqual(given('https://acme.com@other.example/').problems, ['The address of the page has a user name or a password in it. Take that out and say it again.']);
  assert.deepEqual([given('https://acme.com/start').problems, given('https://acme.com/start').settings.landing_url], [[], 'https://acme.com/start']);
  assert.equal(given(undefined).settings.landing_url, 'https://acme.com/');
});

test('turning the ads on needs the amount the user saw, and goes from the inside out', async () => {
  const seen = [];
  const { tools } = world({ read: { adgroups: () => ({ adgroups: [{ adgroup_id: 'g1' }] }), ads: () => ({ ads: [{ ad_id: 'a1', secondary_status: 'AD_STATUS_AUDIT', operation_status: 'ENABLE' }, { ad_id: 'a2', secondary_status: 'AD_STATUS_DELIVERY_OK', operation_status: 'ENABLE' }] }) } });
  const fetchImpl = fakeUploadPost(tools, seen);
  await assert.rejects(launch.start({ approved: 100, fetchImpl }), /amount changed/);
  await assert.rejects(launch.start({ fetchImpl }), /amount changed/);
  assert.equal(seen.length, 0, 'a wrong amount reaches nobody');

  const live = await launch.start({ approved: 125, fetchImpl });
  assert.equal(live.status, 'live');
  assert.ok(live.live_since);
  const resumed = seen.filter((item) => String(item.action).startsWith('resume_'));
  assert.deepEqual(resumed.map((item) => item.action), ['resume_ad', 'resume_ad', 'resume_adgroup', 'resume_campaign']);
  assert.ok(resumed.every((item) => item.args.confirmed === true));
  assert.equal(resumed[3].args.campaign_id, 'c1');
  await assert.rejects(launch.prepare({ settings: SETTINGS, fetchImpl, pollMs: 1 }), /already running/);
  assert.throws(() => launch.startOver(), /Pause the ads first/);

  const checked = await launch.refresh({ fetchImpl });
  assert.equal(checked.ads.h1.state, 'in review');
  assert.equal(checked.ads.h2.state, 'running');
  assert.equal(launch.adState({ secondary_status: 'AD_STATUS_AUDIT_DENY' }).state, 'rejected');
  assert.equal(launch.adState({ secondary_status: 'AD_STATUS_DELIVERY_OK', operation_status: 'ENABLE' }).state, 'running');
  assert.equal(launch.adState({ secondary_status: 'AD_STATUS_CAMPAIGN_DISABLE' }).state, 'paused');
  // The budget of the day used up, as every evening: it goes on tomorrow by itself. Only an empty account needs the owner.
  for (const status of ['AD_STATUS_CAMPAIGN_EXCEED', 'AD_STATUS_ADGROUP_EXCEED', 'AD_STATUS_BUDGET_EXCEED']) assert.deepEqual(launch.adState({ secondary_status: status, operation_status: 'ENABLE' }), { state: 'running', note: null });
  assert.equal(launch.adState({ secondary_status: 'AD_STATUS_BALANCE_EXCEED', operation_status: 'ENABLE' }).state, 'out of budget');
  // Deleted there, or with the ad account suspended, it does not run, whatever its own switch says.
  for (const status of ['AD_STATUS_DELETE', 'AD_STATUS_CAMPAIGN_DELETE']) assert.equal(launch.adState({ secondary_status: status, operation_status: 'ENABLE' }).state, 'deleted');
  assert.equal(launch.adState({ secondary_status: 'AD_STATUS_ADVERTISER_ACCOUNT_PUNISH', operation_status: 'ENABLE' }).state, 'rejected');

  const paused = await launch.pause({ fetchImpl });
  assert.equal(paused.status, 'paused');
  assert.equal(calls(seen, 'pause_campaign')[0].args.campaign_id, 'c1');
});

test('the numbers of the ads become one row per version and a verdict', async () => {
  const rows = [
    { dimensions: { ad_id: 'a1' }, metrics: { spend: '30.5', impressions: 4000, clicks: 80, video_watched_2s: 1800, video_watched_6s: 700, video_views_p100: 200 } },
    { dimensions: { ad_id: 'a2' }, metrics: { spend: 29.5, impressions: 4100, clicks: 41, video_watched_2s: 1200, video_watched_6s: 500, video_views_p100: 150 } },
  ];
  const { tools } = world({ read: { insights: () => ({ currency: 'EUR', totals: { spend: 60 }, rows }) } });
  const seen = [];
  const read = await results.fetchResults({ fetchImpl: fakeUploadPost(tools, seen) });
  const asked = calls(seen, 'insights')[0].args.params;
  assert.equal(asked.level, 'ad');
  assert.equal(asked.ids, 'a1,a2');
  assert.equal(read.rows[0].label, 'Version 1');
  assert.equal(read.rows[0].say, 'Your agent wrote the post. Watch it publish.');
  assert.equal(read.rows[0].spend, 30.5);
  assert.equal(read.rows[0].ctr, 0.02);
  assert.equal(read.rows[0].hold_2s, 0.45);
  assert.equal(read.rows[0].signups, null, 'not given is not zero');
  assert.equal(read.totals.spend, 60);
  assert.equal(read.verdict.state, 'clear');
  assert.equal(read.verdict.by, 'clicks');
  assert.equal(read.verdict.winner, 'h1');
  assert.equal(read.verdict.text, 'Version 1 wins: 2.00 % clicked, 1.00 % for version 2.');
  assert.equal(read.verdict.caveat, 'Based on clicks. Add signups to be sure.');
  assert.equal(read.verdict.hook.hook, 'h1');

  // The user's own count of signups changes the verdict without asking TikTok again.
  const before = seen.length;
  const counted = results.saveSignups({ h1: 3, h2: 14 });
  assert.equal(seen.length, before);
  assert.equal(counted.rows[1].cost_per_signup, 2.11);
  assert.equal(counted.totals.signups, 17);
  assert.equal(counted.verdict.by, 'signups');
  assert.equal(counted.verdict.winner, 'h2');
  assert.equal(counted.verdict.text, 'Version 2 wins: 14 signups at 2.11 EUR, 3 at 10.17 EUR for version 1.');
  assert.equal(counted.verdict.caveat, null);
  assert.throws(() => results.saveSignups({ h1: 2.5 }), /whole numbers/);
  assert.equal(results.resultsState().results.verdict.winner, 'h2');
});

test('a verdict is only as strong as the numbers', () => {
  const row = (hook, impressions, clicks, more = {}) => ({ hook, label: `Version ${hook.slice(1)}`, impressions, clicks, spend: 10, views_2s: Math.round(impressions * 0.3), signups: null, ...more });
  const none = results.judge([row('h1', 0, 0), row('h2', 0, 0)]);
  assert.equal(none.state, 'none');
  assert.equal(none.text, 'No ad has been shown yet. TikTok usually starts within a day.');
  const early = results.judge([row('h1', 5000, 90), row('h2', 310, 2)]);
  assert.equal(early.state, 'early');
  assert.equal(early.text, 'Too early: each version needs about 1,000 views; the lowest has 310.');
  // One that ended early, or was just added, is no reason to wait: the two people were shown are compared.
  const settled = [row('h1', 5000, 90, { state: 'running' }), row('h2', 5000, 45, { state: 'paused' })];
  const rest = [row('h3', 33, 0, { state: 'paused' }), row('h4', 0, 0, { state: 'in review' }), row('h5', 500, 9, { state: 'running' })];
  assert.equal(results.judge([...settled, ...rest]).text, 'Version 1 wins: 1.80 % clicked, 0.90 % for version 2.');
  assert.equal(results.judge([row('h1', 5000, 90, { state: 'running' }), rest[0], rest[1]]).text, 'Version 1: 1.80 % clicked. No other has been seen enough to compare it with.');
  assert.match(results.judge([row('h1', 5000, 90, { state: 'running' }), ...rest]).text, /the lowest has 500/);
  const fewClicks = results.judge([row('h1', 2000, 8), row('h2', 2000, 5)]);
  assert.equal(fewClicks.state, 'early', 'enough views, too few clicks');
  assert.equal(fewClicks.text, 'Too early: the versions need about 30 clicks between them; they have 13.');
  const tie = results.judge([row('h1', 5000, 50), row('h2', 5000, 48)]);
  assert.equal(tie.state, 'tie');
  assert.equal(tie.text, 'No version is ahead yet.');
  assert.equal(tie.caveat, 'Based on clicks. Add signups to be sure.');
  const leading = results.judge([row('h1', 5000, 62), row('h3', 5000, 45)]);
  assert.equal(leading.state, 'leading');
  assert.equal(leading.text, 'Version 1 is ahead: 1.24 % clicked, 0.90 % for version 3.');
  assert.equal(leading.caveat, 'Based on clicks. Add signups to be sure.');
  const clear = results.judge([row('h1', 5000, 90), row('h2', 5000, 45)]);
  assert.equal(clear.state, 'clear');
  assert.equal(clear.winner, 'h1');
  assert.equal(clear.text, 'Version 1 wins: 1.80 % clicked, 0.90 % for version 2.');
  assert.equal(clear.hook, null, 'the same share stayed past two seconds: no opening is named');
  assert.ok(results.zScore(90, 5000, 45, 5000) > 1.96);
  assert.equal(results.zScore(1, 0, 1, 10), 0);

  // With enough signups the verdict rests on them, and says what each one cost.
  const paid = (hook, signups, spend) => row(hook, 5000, 60, { signups, spend });
  const won = results.judge([paid('h1', 14, 31.36), paid('h3', 5, 30.95)], 'EUR');
  assert.deepEqual([won.state, won.by, won.winner], ['clear', 'signups', 'h1']);
  assert.equal(won.text, 'Version 1 wins: 14 signups at 2.24 EUR, 5 at 6.19 EUR for version 3.');
  assert.equal(won.caveat, null);
  const ahead = results.judge([paid('h1', 12, 30), paid('h2', 5, 30)], 'EUR');
  assert.equal(ahead.state, 'leading');
  assert.equal(ahead.text, 'Version 1 is ahead: 12 signups at 2.50 EUR, 5 at 6.00 EUR for version 2.');
  assert.equal(ahead.caveat, 'A few more days would settle it.');
  assert.equal(results.judge([paid('h1', 11, 30), paid('h2', 0, 30)], 'EUR').text, 'Version 1 wins: 11 signups at 2.73 EUR, none for version 2.');
  const even = results.judge([paid('h1', 6, 30), paid('h2', 6, 30)], 'EUR');
  assert.deepEqual([even.state, even.text, even.caveat], ['tie', 'No version is ahead yet.', null]);
  // Every sentence fits one line of the page, and every caveat is nine words or fewer.
  for (const verdict of [none, early, fewClicks, tie, leading, clear, won, ahead, even]) {
    assert.ok(verdict.text.split(/\s+/).length <= 16, verdict.text);
    assert.ok(!verdict.caveat || verdict.caveat.split(/\s+/).length <= 9, verdict.caveat ?? '');
  }
});

test('a review is coerced, and what it taught reaches the next plan', async () => {
  assert.match(results.learnings(), /first/);
  assert.equal(results.normalizeReview({ versions: [] }), null, 'a review that says nothing is not one');
  const { launch_id: id } = results.readResults();
  writeJson(join(workspaceDir(), 'results', 'review.json'), {
    generated_at: '2099-01-01T12:00:00Z',
    launch_id: id,
    headline: 'Version 2 brought 14 of the 17 signups.',
    versions: [{ hook: 'h2', verdict: 'winner', why: '14 signups at 2.11 each.' }, { hook: 'H1!', verdict: 'drop' }, { hook: 'h1', verdict: 'banana' }],
    learned: ['Naming the number of networks works.'],
    next: { kind: 'new_openings', pattern_id: 'Agent does the work', what: 'Three openings that lead with the count.', openings: ['Three networks from one sentence.'] },
  });
  const review = results.checkReview();
  assert.deepEqual(review.versions.map((item) => [item.hook, item.verdict]), [['h2', 'winner'], ['h1', 'unclear']]);
  assert.equal(review.next.pattern_id, 'agent-does-the-work');
  assert.equal(results.resultsState().review.headline, 'Version 2 brought 14 of the 17 signups.');
  const taught = results.learnings();
  assert.match(taught, /14 of the 17/);
  assert.match(taught, /Three networks from one sentence/);
  const { renderPrompt } = await import('../server/tasks.mjs');
  const { readWorkspace } = await import('../server/workspace.mjs');
  writeJson(join(workspaceDir(), 'patterns.json'), { patterns: [{ id: 'agent-does-the-work', name: 'The agent did the work' }], hypotheses: [{ statement: 'A recording beats a static image.', pattern_id: 'agent-does-the-work', priority: 'high' }] });
  assert.match(renderPrompt('plan-creatives', { inputs: null, workspace: readWorkspace() }), /14 of the 17 signups/);
});

test('a launch that stops halfway goes on from where it was', async () => {
  // A new test: the launch of the last one is set aside, its posts kept.
  await launch.pause({ fetchImpl: fakeUploadPost(world().tools) });
  const kept = launch.startOver();
  assert.equal(kept.status, 'draft');
  assert.deepEqual(Object.keys(kept.posts), ['h1', 'h2']);
  assert.equal(kept.campaign, null);
  assert.ok(readJson(join(workspaceDir(), 'launch', 'history', `${kept.earlier[0]}.json`)).campaign.id);

  let groups = 0;
  const seen = [];
  const { tools } = world({
    write: {
      create_campaign: () => { throw refuse(502, { code: 'write_outcome_unknown', message: 'TikTok did not answer in time.' }); },
      create_adgroup: () => {
        groups += 1;
        if (groups === 1) throw refuse(400, { code: 'tiktok_ads_error', message: 'Budget must be at least 20.00 EUR' });
        return { adgroup_id: 'g2' };
      },
    },
    // The campaign TikTok made after all, found by its name.
    read: { campaigns: () => ({ campaigns: [{ campaign_id: 'c9', campaign_name: `OpenAdStudio · A recording beats a static image. · ${launch.readLaunch().id}` }] }) },
  });
  const fetchImpl = fakeUploadPost(tools, seen);
  await assert.rejects(launch.prepare({ settings: SETTINGS, fetchImpl, pollMs: 1 }), /TikTok refused the ad group: Budget must be at least 20.00 EUR/);
  let now = launch.readLaunch();
  assert.equal(now.status, 'failed');
  assert.equal(now.campaign.id, 'c9', 'a write TikTok did not confirm is looked up, not made twice');
  assert.ok(!seen.some((item) => item.tool === 'upload_video'), 'the posts of the versions already exist');

  seen.length = 0;
  now = await launch.prepare({ settings: SETTINGS, fetchImpl, pollMs: 1 });
  assert.equal(now.status, 'paused');
  assert.equal(now.adgroup.id, 'g2');
  assert.equal(calls(seen, 'create_campaign').length, 0);
  assert.equal(calls(seen, 'create_ad').length, 2);
});

test('a post that is slow to reach the ad account is waited for, not published again', async () => {
  launch.startOver();
  const file = join(workspaceDir(), 'launch', 'launch.json');
  const saved = readJson(file);
  writeJson(file, { ...saved, posts: {}, settings: { ...saved.settings, hooks: ['h1'] } });
  let listed = false;
  const seen = [];
  const { tools } = world({
    tools: { upload_video: () => ({ results: [{ platform: 'tiktok', success: true, publish_id: 'p-77' }] }) },
    read: { spark_posts: () => ({ posts: listed ? [{ item_id: '7399', text: CAPTION, duration: 24 }] : [] }) },
  });
  const fetchImpl = fakeUploadPost(tools, seen);
  await assert.rejects(launch.prepare({ settings: { ...SETTINGS, hooks: ['h1'] }, fetchImpl, pollMs: 1 }), /not made it available to the ad account yet/);
  assert.equal(launch.readLaunch().posts.h1.state, 'published');
  assert.equal(launch.readLaunch().posts.h1.item_id, null);

  listed = true;
  seen.length = 0;
  const made = await launch.prepare({ settings: { ...SETTINGS, hooks: ['h1'] }, fetchImpl, pollMs: 1 });
  assert.ok(!seen.some((item) => item.tool === 'upload_video'), 'the video is already on TikTok');
  assert.equal(made.posts.h1.item_id, '7399');
  assert.equal(calls(seen, 'create_ad')[0].args.params.post_id, '7399');
  assert.deepEqual(Object.keys(made.ads), ['h1']);
});

test('a launch says in words what stands in its way', async () => {
  launch.startOver();
  const run = (over, settings = SETTINGS) => launch.prepare({ settings, fetchImpl: fakeUploadPost(world(over).tools), pollMs: 1 });
  await assert.rejects(run({ tools: { get_account_info: () => ({ plan: 'Default' }) } }), /free plan does not publish to TikTok/);
  await assert.rejects(run({}, { ...SETTINGS, profile: 'no-tiktok' }), /no TikTok account connected/);
  await assert.rejects(run({ read: { accounts: () => ({ accounts: [] }) } }), /Connect a TikTok ad account first/);
  await assert.rejects(run({ read: { identities: () => ({ identities: [{ identity_id: 'x1', identity_type: 'TT_USER', display_name: 'other' }, { identity_id: 'x2', identity_type: 'TT_USER', display_name: 'another' }] }) } }), /cannot advertise as @acme yet/);
  await assert.rejects(run({}, { ...SETTINGS, daily_budget: 3 }), /at least 20/);
  assert.equal(launch.readLaunch().status, 'failed');
});

test('an ad-only post: the text fits TikTok, and the default is to stay off the profile', () => {
  assert.equal(launch.adText('Connect Claude to Upload-Post with one URL and ask about your Instagram in plain English. Start free, no card. #ClaudeAI #MCP #automation'), 'Connect Claude to Upload-Post with one URL and ask about your Instagram in plain English.');
  assert.equal(launch.adText('Short and sweet #tag'), 'Short and sweet');
  const long = launch.adText('word '.repeat(40));
  assert.ok(long.length <= 100 && !long.endsWith(' '), 'cut at a word');
  assert.equal(launch.adText(''), '');

  const videos = [{ hook: 'h1' }];
  const plan = { landing_url: 'https://acme.com/', caption: CAPTION };
  const plain = launch.normalizeSettings({ profile: 'acme', countries: 'US', daily_budget: 25, days: 5 }, { videos, plan });
  assert.deepEqual(plain.problems, []);
  assert.equal(plain.settings.mode, 'ad', 'nothing is published unless the owner asks');
  assert.equal(plain.settings.ad_text, launch.adText(CAPTION));
  assert.equal(launch.normalizeSettings({ ...SETTINGS, mode: 'post', ad_text: 'x' }, { videos, plan }).settings.ad_text, undefined, 'a public post has no text of its own');
  const typed = launch.normalizeSettings({ ...SETTINGS, mode: 'ad', ad_text: '  Try   it free.  ' }, { videos, plan });
  assert.equal(typed.settings.ad_text, 'Try it free.', 'the owner’s words win');
  assert.match(launch.normalizeSettings({ ...SETTINGS, mode: 'ad', ad_text: 'x'.repeat(101) }, { videos, plan }).problems[0], /at most 100/);
  assert.match(launch.normalizeSettings({ ...SETTINGS, mode: 'ad' }, { videos, plan: { landing_url: 'https://acme.com/' } }).problems[0], /text of the ad/);
});

test('an ad-only launch puts each version and its cover in the ad account, publishes nothing, and builds the ads paused', async () => {
  rmSync(join(workspaceDir('default'), 'launch'), { recursive: true, force: true });
  seedVideos();
  const out = join(studio.creativeDir(), 'out');
  for (const hook of ['h1', 'h2']) writeFileSync(join(out, `${hook}.jpg`), Buffer.alloc(2048));
  const seen = [];
  const { tools, state } = world();
  const settings = { ...SETTINGS, mode: 'ad' };
  const made = await launch.prepare({ settings, fetchImpl: fakeUploadPost(tools, seen), pollMs: 1 });

  assert.equal(made.status, 'paused');
  assert.equal(made.settings.mode, 'ad');
  assert.ok(!seen.some((item) => item.tool === 'upload_video'), 'no post is published');
  assert.ok(!seen.some((item) => item.tool === 'get_status'));
  assert.deepEqual(made.posts, {});
  // Each video and each cover go up once: staged, then taken into the ad account's library.
  assert.equal(calls(seen, 'upload_video').length, 2);
  assert.equal(calls(seen, 'upload_image').length, 2);
  assert.equal(calls(seen, 'upload_video')[0].args.advertiser_id, '7000000000000000001');
  assert.match(calls(seen, 'upload_video')[0].args.params.video_url, /^https:\/\/media\.test\//);
  const staged = seen.filter((item) => item.tool === 'create_media_upload').map((item) => item.args);
  assert.deepEqual(staged.map((item) => item.mediaType), ['video', 'image', 'video', 'image']);
  assert.equal(staged[1].contentType, 'image/jpeg');
  assert.equal(made.creatives.h1.video_id, 'v-1');
  assert.match(made.creatives.h2.image_id, /^ad-site-i18n-sg\/cover-/);

  const ads = calls(seen, 'create_ad').map((item) => item.args.params);
  assert.equal(ads.length, 2);
  assert.equal(ads[0].identity_id, 'idt-1');
  assert.equal(ads[0].video_id, 'v-1');
  assert.equal(ads[0].image_id, made.creatives.h1.image_id);
  assert.equal(ads[0].ad_text, launch.adText(CAPTION));
  assert.equal(ads[0].post_id, undefined);
  for (const item of seen.filter((entry) => String(entry.action).startsWith('create_'))) assert.equal(item.args.params.status, 'paused', item.action);
  assert.ok(!seen.some((item) => String(item.action).startsWith('resume_')));

  // Asked again, nothing is uploaded or made twice.
  const again = [];
  await launch.prepare({ settings, fetchImpl: fakeUploadPost(tools, again), pollMs: 1 });
  assert.ok(!again.some((item) => ['upload_video', 'upload_image'].includes(item.action) || String(item.action).startsWith('create_')));
  assert.equal(state.library, 2);

  // Once the campaign exists its way is fixed: asking for public posts now does not publish anything.
  const late = [];
  await launch.prepare({ settings: { ...settings, mode: 'post' }, fetchImpl: fakeUploadPost(tools, late), pollMs: 1 });
  assert.ok(!late.some((item) => item.tool === 'upload_video'));
  assert.equal(launch.readLaunch().settings.mode, 'ad');

  // Starting over keeps the uploaded videos, so a new campaign does not upload them again.
  const next = launch.startOver();
  assert.equal(next.creatives.h1.video_id, 'v-1');
});

test('a launch saved before the choice existed reads as public posts', () => {
  const file = join(workspaceDir('default'), 'launch', 'launch.json');
  const saved = readJson(file);
  delete saved.settings.mode;
  delete saved.creatives;
  writeJson(file, saved);
  const read = launch.readLaunch();
  assert.equal(read.settings.mode, 'post');
  assert.deepEqual(read.creatives, {});
});

test('an ad-only launch that names the ad account\'s own TikTok identity needs no profile', () => {
  const videos = [{ hook: 'h1' }];
  const plan = { caption: 'One post, every network.', landing_url: 'https://example.com/' };
  const base = { countries: ['US'], daily_budget: 20, days: 3 };
  const named = launch.normalizeSettings({ ...base, mode: 'ad', identity_id: 'a0000000-0000-4000-8000-000000000001' }, { videos, plan });
  assert.deepEqual(named.problems, []);
  assert.equal(named.settings.profile, null);
  assert.equal(named.settings.identity_id, 'a0000000-0000-4000-8000-000000000001');
  // Without the identity an ad still says which TikTok account it runs as, and a public post always needs its profile.
  assert.deepEqual(launch.normalizeSettings({ ...base, mode: 'ad' }, { videos, plan }).problems, ['Choose the TikTok account the ads run as.']);
  assert.deepEqual(launch.normalizeSettings({ ...base, mode: 'post', identity_id: 'a0000000-0000-4000-8000-000000000001' }, { videos, plan }).problems, ['Choose the TikTok account to post from.']);
});

test('a staged file is sent with one content type, whatever case Upload-Post names it in', async () => {
  const { stageHeaders } = await import('../server/uploadpost.mjs');
  assert.deepEqual(stageHeaders('video/mp4', { 'Content-Type': 'video/mp4' }), { 'content-type': 'video/mp4' });
  assert.deepEqual(stageHeaders('video/mp4', { 'Content-Type': 'video/mp4', 'x-amz-meta-source': 'openads' }), { 'content-type': 'video/mp4', 'x-amz-meta-source': 'openads' });
  assert.deepEqual(stageHeaders('image/jpeg', null), { 'content-type': 'image/jpeg' });
  assert.deepEqual(stageHeaders('video/mp4', { 'bad name': 'x', length: 5 }), { 'content-type': 'video/mp4' });
});

test('an identity lent by a business center is named with that center', async () => {
  const { identityFields } = await import('../server/uploadpost.mjs');
  assert.deepEqual(identityFields({ id: 'abc-1', type: 'TT_USER', name: 'x' }), { identity_id: 'abc-1', identity_type: 'TT_USER' });
  assert.deepEqual(identityFields({ id: 'abc-1', type: 'BC_AUTH_TT', name: 'x', bc: '7500000000000000002' }), { identity_id: 'abc-1', identity_type: 'BC_AUTH_TT', identity_authorized_bc_id: '7500000000000000002' });
});

test('a pixel is read, made and tied to each ad, and what it counted is read with the numbers', async () => {
  rmSync(join(workspaceDir('default'), 'launch'), { recursive: true, force: true });
  rmSync(join(workspaceDir('default'), 'results'), { recursive: true, force: true });
  seedVideos();
  const out = join(studio.creativeDir(), 'out');
  for (const hook of ['h1', 'h2']) writeFileSync(join(out, `${hook}.jpg`), Buffer.alloc(2048));
  const PIXEL = '7400000000000000009';
  const script = '<script>ttq.load("CABC123");ttq.page();</script>';

  // What the page offers: the pixels of the ad account, by TikTok's number; one it cannot name is left out.
  const known = world({ read: { pixels: () => ({ pixels: [{ pixel_id: PIXEL, pixel_code: 'CABC123', name: 'acme.com', active: true, script }, { pixel_id: 'CABC999', name: 'no number' }] }) } });
  assert.deepEqual((await launch.launchOptions({ refresh: true, fetchImpl: fakeUploadPost(known.tools) })).pixels, [{ id: PIXEL, code: 'CABC123', name: 'acme.com', active: true, script }]);
  assert.deepEqual((await launch.launchOptions({ refresh: true, fetchImpl: fakeUploadPost(world().tools) })).pixels, [], 'an ad account without one');
  const older = world({ read: { pixels: () => { throw refuse(400, { message: 'Invalid enum value' }); } } });
  assert.equal((await launch.launchOptions({ refresh: true, fetchImpl: fakeUploadPost(older.tools) })).pixels, null, 'an Upload-Post that cannot read pixels is not "no pixel"');

  // Making one: named after the site, in the ad account that pays.
  const asked = [];
  assert.deepEqual(await launch.createPixel({ name: '  acme.com ', advertiser: '7000000000000000001', fetchImpl: fakeUploadPost(world().tools, asked) }), { id: '7400000000000000010', code: 'CNEW456', name: 'acme.com' });
  assert.deepEqual(calls(asked, 'create_pixel')[0].args.params, { name: 'acme.com' });
  assert.equal(calls(asked, 'create_pixel')[0].args.advertiser_id, '7000000000000000001');
  await assert.rejects(launch.createPixel({ name: '  ', fetchImpl: fakeUploadPost(world().tools, asked) }), /Name the pixel/);
  assert.equal(calls(asked, 'create_pixel').length, 1);
  const refused = world({ write: { create_pixel: () => { throw refuse(403, { code: 'tiktok_ads_permission_denied', message: 'no' }); } } });
  await assert.rejects(launch.createPixel({ name: 'acme.com', fetchImpl: fakeUploadPost(refused.tools) }), /did not create the pixel: TikTok says this ad account may not/);

  // The choice is part of the launch only when it names a pixel: a launch without one is a launch as before.
  const videos = [{ hook: 'h1' }, { hook: 'h2' }];
  const plan = { landing_url: 'https://acme.com/', caption: 'Hello' };
  assert.equal(launch.normalizeSettings({ ...SETTINGS, mode: 'ad', pixel_id: PIXEL }, { videos, plan }).settings.pixel_id, PIXEL);
  for (const not of ['CABC123', 7400, null, '']) assert.ok(!('pixel_id' in launch.normalizeSettings({ ...SETTINGS, mode: 'ad', pixel_id: not }, { videos, plan }).settings));

  // Each ad is created with it.
  const seen = [];
  const { tools } = world();
  const made = await launch.prepare({ settings: { ...SETTINGS, mode: 'ad', pixel_id: PIXEL }, fetchImpl: fakeUploadPost(tools, seen), pollMs: 1 });
  assert.equal(made.status, 'paused');
  assert.deepEqual(calls(seen, 'create_ad').map((call) => call.args.params.pixel_id), [PIXEL, PIXEL]);
  assert.equal(made.ads.h1.pixel_id, PIXEL);
  await launch.start({ approved: launch.ceiling(made.settings), fetchImpl: fakeUploadPost(tools) });

  // The numbers are asked with what the pixel reported, and that is the count of signups until the owner gives theirs.
  const rows = [
    { dimensions: { ad_id: 'a1' }, metrics: { spend: 30, impressions: 4000, clicks: 80, user_registration: 2, complete_payment: 0 } },
    { dimensions: { ad_id: 'a2' }, metrics: { spend: 30, impressions: 4000, clicks: 60, user_registration: 12, complete_payment: 1 } },
  ];
  const numbers = [];
  const counted = world({ read: { insights: () => ({ currency: 'EUR', totals: {}, rows }) } });
  const read = await results.fetchResults({ fetchImpl: fakeUploadPost(counted.tools, numbers) });
  assert.equal(calls(numbers, 'insights').length, 1);
  assert.equal(calls(numbers, 'insights')[0].args.params.web_events, true);
  assert.deepEqual(read.rows.map((row) => [row.signups, row.signups_tiktok, row.signups_by, row.cost_per_signup]), [[2, 2, 'tiktok', 15], [12, 12, 'tiktok', 2.5]]);
  assert.equal(read.totals.signups, 14);
  assert.equal(read.verdict.by, 'signups');
  assert.equal(read.verdict.winner, 'h2');

  // The owner's own count stands over TikTok's; taken away, TikTok's is back.
  const mine = results.saveSignups({ h1: 9 });
  assert.deepEqual(mine.rows.map((row) => [row.signups, row.signups_by]), [[9, 'you'], [12, 'tiktok']]);
  assert.deepEqual(results.saveSignups({}).rows.map((row) => [row.signups, row.signups_by]), [[2, 'tiktok'], [12, 'tiktok']]);

  // One bad moment of TikTok's is not a refusal: the signups counted so far stay.
  const down = world({ read: { insights: (args) => { if (args.params.web_events) throw refuse(502, { message: 'Internal service error' }); return { currency: 'EUR', totals: {}, rows }; } } });
  await assert.rejects(results.fetchResults({ fetchImpl: fakeUploadPost(down.tools) }), /TikTok did not give the numbers: Internal service error/);
  assert.equal(results.readResults().totals.signups, 14);

  // An Upload-Post that does not give web events yet still gives the rest.
  const again = [];
  const plain = world({ read: { insights: (args) => { if (args.params.web_events) throw refuse(400, { message: 'Unknown parameter' }); return { currency: 'EUR', totals: {}, rows: rows.map((row) => ({ ...row, metrics: { spend: 30, impressions: 4000, clicks: 80 } })) }; } } });
  const bare = await results.fetchResults({ fetchImpl: fakeUploadPost(plain.tools, again) });
  assert.equal(calls(again, 'insights').length, 2);
  assert.equal(bare.rows[0].signups, null);
  assert.ok(!('signups_tiktok' in bare.rows[0]));
});

test('a pixel put on the ads in TikTok Ads Manager is noticed, and what it counted is read', async () => {
  assert.equal(launch.hasPixel({ ad_id: 'a1' }), null, 'an answer that does not say');
  for (const [value, has] of [[7584000000000000000, true], ['7584000000000000001', true], [0, false], ['0', false], [null, false], ['', false]]) assert.equal(launch.hasPixel({ tracking_pixel_id: value }), has);

  rmSync(join(workspaceDir('default'), 'launch'), { recursive: true, force: true });
  rmSync(join(workspaceDir('default'), 'results'), { recursive: true, force: true });
  seedVideos();
  for (const hook of ['h1', 'h2']) writeFileSync(join(studio.creativeDir(), 'out', `${hook}.jpg`), Buffer.alloc(2048));
  const { tools } = world();
  const made = await launch.prepare({ settings: { ...SETTINGS, mode: 'ad' }, fetchImpl: fakeUploadPost(tools), pollMs: 1 });
  assert.ok(!('pixel_id' in made.ads.h1));
  await launch.start({ approved: launch.ceiling(made.settings), fetchImpl: fakeUploadPost(tools) });

  // Without a pixel anywhere the numbers are asked as before.
  const rows = [
    { dimensions: { ad_id: 'a1' }, metrics: { spend: 30, impressions: 4000, clicks: 80, user_registration: 3 } },
    { dimensions: { ad_id: 'a2' }, metrics: { spend: 30, impressions: 4000, clicks: 60, user_registration: 6 } },
  ];
  const numbers = world({ read: { insights: () => ({ currency: 'EUR', totals: {}, rows }) } });
  const before = [];
  await results.fetchResults({ fetchImpl: fakeUploadPost(numbers.tools, before) });
  assert.ok(!('web_events' in calls(before, 'insights')[0].args.params));

  // TikTok says one ad has a pixel: that is kept as a yes, never as an id, and the numbers come with its count.
  const ads = (first, second) => world({ read: { ads: () => ({ ads: [{ ad_id: 'a1', secondary_status: 'AD_STATUS_DELIVERY_OK', ...first }, { ad_id: 'a2', secondary_status: 'AD_STATUS_DELIVERY_OK', ...second }] }) } });
  const seen = await launch.refresh({ fetchImpl: fakeUploadPost(ads({ tracking_pixel_id: 7584000000000000000 }, { tracking_pixel_id: 0 }).tools) });
  assert.equal(seen.ads.h1.tracked, true);
  assert.ok(!('tracked' in seen.ads.h2) && !('pixel_id' in seen.ads.h1));
  const after = [];
  const read = await results.fetchResults({ fetchImpl: fakeUploadPost(numbers.tools, after) });
  assert.equal(calls(after, 'insights')[0].args.params.web_events, true);
  assert.deepEqual(read.rows.map((row) => [row.signups, row.signups_by]), [[3, 'tiktok'], [6, 'tiktok']]);

  // An answer that does not name the pixel changes nothing; one that says it is gone takes the yes away.
  assert.equal((await launch.refresh({ fetchImpl: fakeUploadPost(ads({}, {}).tools) })).ads.h1.tracked, true);
  assert.ok(!('tracked' in (await launch.refresh({ fetchImpl: fakeUploadPost(ads({ tracking_pixel_id: 0 }, {}).tools) })).ads.h1));
});

test('who sees the ads: an audience, interests and the language are offered, checked and asked of TikTok only when chosen', async () => {
  rmSync(join(workspaceDir('default'), 'launch'), { recursive: true, force: true });
  rmSync(join(workspaceDir('default'), 'results'), { recursive: true, force: true });
  seedVideos();
  for (const hook of ['h1', 'h2']) writeFileSync(join(studio.creativeDir(), 'out', `${hook}.jpg`), Buffer.alloc(2048));
  const AUDIENCE = '280000001';
  const audiences = [
    { audience_id: AUDIENCE, name: 'People like my customers', audience_type: 'Lookalike Audience', cover_num: 1234567.4, is_valid: true, is_expired: false },
    { audience_id: '280000002', name: 'Signed up', cover_num: 300, is_valid: false },
    { audience_id: 28000000300000000000, name: 'a number too long to be exact' },
    { audience_id: 'x1', name: 'no number' },
  ];
  const interest_categories = [
    { interest_category_id: '15', name: 'Business Services', level: 1 },
    { interest_category_id: 26, name: 'Tech & Electronics', level: 1 },
    { interest_category_id: '1501', name: 'Marketing', level: 2 },
    { interest_category_id: '99', level: 1 },
  ];
  const known = (over = {}) => world({ read: { audiences: () => ({ audiences }), interests: () => ({ interest_categories }), ...over } });

  // What the page offers: the audiences with whether TikTok can use them, and the broad interests only.
  const options = await launch.launchOptions({ refresh: true, fetchImpl: fakeUploadPost(known().tools) });
  assert.deepEqual(options.audiences, [
    { id: AUDIENCE, name: 'People like my customers', size: 1234567, alike: true, ready: true },
    { id: '280000002', name: 'Signed up', size: 300, alike: false, ready: false },
  ]);
  assert.deepEqual(options.interests, [{ id: '15', name: 'Business Services' }, { id: '26', name: 'Tech & Electronics' }]);
  const older = world({ read: { audiences: () => { throw refuse(400, { message: 'Invalid enum value' }); }, interests: () => { throw refuse(400, { message: 'Invalid enum value' }); } } });
  const blind = await launch.launchOptions({ refresh: true, fetchImpl: fakeUploadPost(older.tools) });
  assert.equal(blind.audiences, null, 'an Upload-Post that cannot read audiences is not "no audience"');
  assert.deepEqual(blind.interests, []);

  // The choice is part of the launch only when something was chosen: a launch without it is a launch as before.
  const videos = [{ hook: 'h1' }, { hook: 'h2' }];
  const plan = { landing_url: 'https://acme.com/', caption: 'Hello' };
  const plain = launch.normalizeSettings({ ...SETTINGS, mode: 'ad', audience_ids: [], interest_ids: null, languages: ['xx'] }, { videos, plan }).settings;
  for (const key of ['audience_ids', 'interest_ids', 'languages']) assert.ok(!(key in plain), key);
  const chosen = launch.normalizeSettings({ ...SETTINGS, mode: 'ad', audience_ids: [AUDIENCE, AUDIENCE, 'x1', 5], interest_ids: ['15', '26'], languages: ['en', 'en', 'tlh'] }, { videos, plan }).settings;
  assert.deepEqual([chosen.audience_ids, chosen.interest_ids, chosen.languages], [[AUDIENCE], ['15', '26'], ['en']]);

  // An audience that is gone, or one TikTok cannot use yet, stops the launch before anything is uploaded or created.
  const seen = [];
  const aimed = { ...SETTINGS, mode: 'ad', audience_ids: [AUDIENCE], interest_ids: ['15', '7777'], languages: ['en'] };
  await assert.rejects(launch.prepare({ settings: { ...aimed, audience_ids: ['280000009'] }, fetchImpl: fakeUploadPost(known().tools, seen), pollMs: 1 }), /no longer in your ad account/);
  await assert.rejects(launch.prepare({ settings: { ...aimed, audience_ids: ['280000002'] }, fetchImpl: fakeUploadPost(known().tools, seen), pollMs: 1 }), /cannot use the audience “Signed up” yet/);
  for (const action of ['upload_video', 'create_campaign', 'create_adgroup']) assert.equal(calls(seen, action).length, 0, action);

  // The ad group is asked with them (an interest TikTok no longer lists is left out), and the launch keeps their names.
  const { tools } = known();
  const made = await launch.prepare({ settings: aimed, fetchImpl: fakeUploadPost(tools, seen), pollMs: 1 });
  assert.equal(made.status, 'paused');
  assert.deepEqual(calls(seen, 'create_adgroup')[0].args.params.targeting, { countries: ['US', 'ES'], age_min: 18, audience_ids: [AUDIENCE], interest_category_ids: ['15'], languages: ['en'] });
  assert.deepEqual(made.adgroup.shown, { audiences: ['People like my customers'], interests: ['Business Services'], languages: ['en'] });
});

test('an audience is made from what the ad account knows: who the pixel saw sign up, then people like them', async () => {
  const PIXEL = '7400000000000000009';
  const ACCOUNT = '7000000000000000001';
  const audiences = [];
  const made = () =>
    world({
      read: { pixels: () => ({ pixels: [{ pixel_id: PIXEL, pixel_code: 'CABC123', name: 'acme.com', active: true }] }), audiences: () => ({ audiences }) },
      write: {
        audiences_create_rule_audience: (args) => {
          audiences.push({ audience_id: '280000010', name: args.params.custom_audience_name, audience_type: 'Website Traffic', is_valid: false });
          return { custom_audience_id: '280000010', audience: { custom_audience_id: '280000010' } };
        },
        create_lookalike_audience: (args) => {
          audiences.push({ audience_id: '280000011', name: args.params.name, audience_type: 'Lookalike Audience', is_valid: false });
          return { custom_audience_id: '280000011' };
        },
      },
    });
  const seen = [];
  const ask = (settings) => launch.createAudience({ ...settings, advertiser: ACCOUNT, fetchImpl: fakeUploadPost(made().tools, seen) });

  // Who signed up: TikTok's audience by rule, on the pixel's signup event, as far back as it looks.
  await assert.rejects(ask({ kind: 'signups', pixel_id: '7400000000000000001' }), /Choose the pixel/);
  assert.deepEqual(await ask({ kind: 'signups', pixel_id: PIXEL }), { id: '280000010', name: 'Signed up · acme.com', made: true });
  const rule = calls(seen, 'audiences_create_rule_audience')[0].args;
  assert.equal(rule.advertiser_id, ACCOUNT);
  assert.deepEqual(rule.params, {
    custom_audience_name: 'Signed up · acme.com',
    audience_type: 'PIXEL',
    rule_spec: { inclusion_rule_set: { operator: 'OR', rules: [{ event_source_ids: [PIXEL], retention_days: 180, filter_set: { operator: 'OR', filters: [{ field: 'EVENT', operator: 'EQ', value: 'COMPLETE REGISTRATION' }] } }] } },
  });
  // Asked again, the one that exists is given back: nothing is made twice.
  assert.deepEqual(await ask({ kind: 'signups', pixel_id: PIXEL }), { id: '280000010', name: 'Signed up · acme.com', made: false });
  assert.equal(calls(seen, 'audiences_create_rule_audience').length, 1);

  // People like them, in the countries of the test; never from an audience that is itself a likeness.
  await assert.rejects(ask({ kind: 'alike', source_id: '280000099', countries: ['US'] }), /no longer in your ad account/);
  await assert.rejects(ask({ kind: 'alike', source_id: '280000010', countries: ['usa'] }), /at least one country/);
  assert.deepEqual(await ask({ kind: 'alike', source_id: '280000010', countries: ['us', 'GB', 'us'] }), { id: '280000011', name: 'People like Signed up · acme.com · US GB', made: true });
  assert.deepEqual(calls(seen, 'create_lookalike_audience')[0].args.params, { name: 'People like Signed up · acme.com · US GB', source_audience_id: '280000010', countries: ['US', 'GB'], audience_size: 'BALANCED' });
  await assert.rejects(ask({ kind: 'alike', source_id: '280000011', countries: ['US'] }), /only from an audience of your own/);
  await assert.rejects(ask({ kind: 'other' }), /Choose which audience/);

  // What TikTok refuses is said in the owner's words.
  const refused = world({ read: { pixels: () => ({ pixels: [{ pixel_id: PIXEL, name: 'acme.com', active: true }] }) }, write: { audiences_create_rule_audience: () => { throw refuse(403, { code: 'tiktok_ads_permission_denied', message: 'no' }); } } });
  await assert.rejects(launch.createAudience({ kind: 'signups', pixel_id: PIXEL, fetchImpl: fakeUploadPost(refused.tools) }), /did not make the audience: TikTok says this ad account may not/);
});

test('a launch that looks for signups is a Smart+ campaign through the pixel, never shown to who signed up or pays', async () => {
  rmSync(join(workspaceDir('default'), 'launch'), { recursive: true, force: true });
  seedVideos();
  const out = join(studio.creativeDir(), 'out');
  for (const hook of ['h1', 'h2']) writeFileSync(join(out, `${hook}.jpg`), Buffer.alloc(2048));
  const PIXEL = '7400000000000000009';
  const videos = [{ hook: 'h1' }, { hook: 'h2' }];
  const plan = { landing_url: 'https://acme.com/', caption: 'Hello' };

  // Signups need the pixel and an ad that is not a post; who is left out is kept only for them.
  assert.match(launch.normalizeSettings({ ...SETTINGS, mode: 'ad', goal: 'signups' }, { videos, plan }).problems[0], /pixel/);
  assert.match(launch.normalizeSettings({ ...SETTINGS, mode: 'post', goal: 'signups', pixel_id: PIXEL }, { videos, plan }).problems[0], /not posts/);
  const clicks = launch.normalizeSettings({ ...SETTINGS, mode: 'ad', excluded_ids: ['196735706'] }, { videos, plan }).settings;
  assert.ok(!('goal' in clicks) && !('excluded_ids' in clicks), 'a launch for clicks is a launch as before');
  const settings = { ...SETTINGS, mode: 'ad', goal: 'signups', pixel_id: PIXEL, excluded_ids: ['196735706', '196742518', 'nope'], languages: ['en'] };
  assert.deepEqual(launch.normalizeSettings(settings, { videos, plan }).settings.excluded_ids, ['196735706', '196742518']);

  const audiences = [
    { audience_id: '196735706', name: 'Signed up · acme.com', cover_num: 6752, is_valid: true },
    { audience_id: '196742518', name: 'Paid · acme.com', cover_num: 0, is_valid: false },
  ];
  const cta = [];
  const made = { campaigns: [], adgroups: [], ads: [] };
  const smart = {
    read: {
      audiences: () => ({ audiences }),
      creative_list_cta_recommendations: (args) => (cta.push(args.params), { cta_recommendations: [{ asset_content: 'Play game', asset_ids: ['202005'] }, { asset_content: 'Learn more ', asset_ids: ['201781'] }, { asset_content: 'Sign up', asset_ids: ['201902', 201404] }, { asset_content: '', asset_ids: ['1'] }] }),
      smart_plus_list_ads: () => ({ ads: made.ads }),
      // As TikTok answers (22 Dec 2026): the times in UTC, without saying so.
      smart_plus_list_adgroups: (args) => ({ adgroups: (made.groups ?? [{ adgroup_id: 'sg1' }, { adgroup_id: 'sg2' }]).filter((group) => args.params.filtering.adgroup_ids.includes(group.adgroup_id)) }),
    },
    write: {
      creative_create_portfolio: () => ({ creative_portfolio_id: '1850000000000000001' }),
      smart_plus_create_campaign: (args) => (made.campaigns.push(args.params), { campaign_id: 'sc1' }),
      smart_plus_create_adgroup: (args) => (made.adgroups.push(args.params), { adgroup_id: 'sg1' }),
      smart_plus_create_ad: (args) => (made.ads.push({ smart_plus_ad_id: `sa${made.ads.length + 1}`, ad_name: args.params.ad_name, creative_list: [{ smart_plus_creative_id: `90${made.ads.length + 1}` }], secondary_status: 'AD_STATUS_AUDIT', operation_status: 'DISABLE' }), { smart_plus_ad_id: `sa${made.ads.length}` }),
      smart_plus_resume_ad: () => ({}),
      smart_plus_resume_adgroup: () => ({}),
      smart_plus_resume_campaign: () => ({}),
      smart_plus_pause_campaign: () => ({}),
    },
  };
  const seen = [];
  const { tools } = world(smart);
  const done = await launch.prepare({ settings, fetchImpl: fakeUploadPost(tools, seen), pollMs: 1 });
  assert.equal(done.status, 'paused');
  assert.ok(!seen.some((item) => ['create_campaign', 'create_adgroup', 'create_ad'].includes(item.action)), 'nothing on the plain routes');
  for (const item of seen.filter((entry) => String(entry.action).startsWith('smart_plus_create_'))) assert.equal(item.args.params.operation_status, 'DISABLE', item.action);
  assert.ok(!seen.some((item) => String(item.action).includes('resume')));

  // The buttons are asked first, in the language and countries of the test, and made into one set.
  const order = seen.map((item) => item.action).filter(Boolean);
  assert.ok(order.indexOf('creative_create_portfolio') < order.indexOf('upload_video'), 'before anything is uploaded');
  assert.equal(cta[0].objective_type, 'WEB_CONVERSIONS');
  assert.deepEqual(cta[0].region_codes, ['US', 'ES']);
  assert.deepEqual(calls(seen, 'creative_create_portfolio')[0].args.params, { creative_portfolio_type: 'CTA', portfolio_content: [{ asset_content: 'Sign up', asset_ids: ['201902', '201404'] }, { asset_content: 'Learn more', asset_ids: ['201781'] }] }, 'only buttons that fit a signup, best first');

  const [campaign] = made.campaigns;
  assert.equal(campaign.objective_type, 'WEB_CONVERSIONS');
  assert.equal(campaign.sales_destination, 'WEBSITE');
  const [group] = made.adgroups;
  assert.equal(group.campaign_id, 'sc1');
  assert.equal(group.optimization_goal, 'CONVERT');
  // TikTok refuses the ad group without the placement said ("only supports 'PLACEMENT_TYPE_NORMAL'").
  assert.deepEqual([group.placement_type, group.placements], ['PLACEMENT_TYPE_NORMAL', ['PLACEMENT_TIKTOK']]);
  assert.equal(group.pixel_id, PIXEL);
  assert.equal(group.optimization_event, 'ON_WEB_REGISTER');
  assert.equal(group.billing_event, 'OCPM');
  assert.deepEqual([group.budget_mode, group.budget], ['BUDGET_MODE_DAY', 25]);
  assert.deepEqual(group.targeting_spec, { location_ids: ['1', '2'], spc_audience_age: 'OVER_EIGHTEEN', languages: ['en'], excluded_audience_ids: ['196735706'] });
  assert.equal(group.targeting_optimization_mode, 'AUTOMATIC');
  assert.match(group.schedule_start_time, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  assert.equal(group.schedule_end_time, `${done.adgroup.end_date} 00:00:00`);
  // "Paid" is not ready: TikTok refuses an ad group that leaves it out, so it is not asked for, and it is named apart.
  assert.deepEqual(done.adgroup.shown.left_out, ['Signed up · acme.com']);
  assert.deepEqual(done.adgroup.shown.not_yet, ['Paid · acme.com']);

  const ads = calls(seen, 'smart_plus_create_ad').map((item) => item.args.params);
  assert.equal(ads.length, 2);
  const info = ads[0].creative_list[0].creative_info;
  assert.deepEqual(info.video_info, { video_id: done.creatives.h1.video_id });
  assert.deepEqual(info.image_info, [{ web_uri: done.creatives.h1.image_id }]);
  assert.equal(info.identity_id, 'idt-1', 'run as the TikTok account');
  assert.deepEqual(ads[0].ad_configuration, { call_to_action_id: '1850000000000000001' });
  assert.match(ads[1].landing_page_url_list[0].landing_page_url, /utm_content=h2/);
  assert.deepEqual(Object.values(done.ads).map((ad) => ad.id), ['sa1', 'sa2']);

  // Once the campaign exists its goal is fixed: asked for clicks now, nothing is made on the plain routes.
  const late = [];
  await launch.prepare({ settings: { ...settings, goal: 'clicks' }, fetchImpl: fakeUploadPost(tools, late), pollMs: 1 });
  assert.equal(launch.readLaunch().settings.goal, 'signups');
  assert.ok(!late.some((item) => String(item.action).includes('create')));

  // Turned on and off on Smart+'s own routes, from the inside out; read back by Smart+ ad id.
  const on = [];
  await launch.start({ approved: launch.ceiling(done.settings), fetchImpl: fakeUploadPost(tools, on) });
  assert.deepEqual(on.map((item) => item.action).filter((action) => String(action).includes('resume')), ['smart_plus_resume_ad', 'smart_plus_resume_ad', 'smart_plus_resume_adgroup', 'smart_plus_resume_campaign']);
  assert.equal((await launch.refresh({ fetchImpl: fakeUploadPost(tools) })).ads.h1.state, 'in review');
  // The numbers are asked by the ads' creatives, the only ids TikTok reports a Smart+ ad by, and each row is the ad's.
  const numbers = [];
  const report = world({ read: { smart_plus_list_ads: () => ({ ads: made.ads }), insights: (args) => ({ currency: 'EUR', totals: {}, rows: [{ dimensions: { ad_id: '902' }, metrics: { spend: 24.83, impressions: 1129, clicks: 33, user_registration: 1 } }, { dimensions: { ad_id: '901' }, metrics: { spend: 7.07, impressions: 399, clicks: 7, user_registration: 0 } }].filter((row) => args.params.ids.split(',').includes(row.dimensions.ad_id)) }) } });
  const read = await results.fetchResults({ fetchImpl: fakeUploadPost(report.tools, numbers) });
  assert.equal(calls(numbers, 'insights')[0].args.params.ids, '901,902');
  assert.equal(calls(numbers, 'insights')[0].args.params.web_events, true);
  assert.deepEqual(read.rows.map((row) => [row.hook, row.spend, row.clicks, row.signups]), [['h1', 7.07, 7, 0], ['h2', 24.83, 33, 1]]);
  assert.deepEqual(results.smartReportIds([{ smart_plus_ad_id: 'sa1', creative_list: [{ smart_plus_creative_id: '901' }, { smart_plus_creative_id: 'x;1' }] }, { smart_plus_ad_id: 'other', creative_list: [{ smart_plus_creative_id: '999' }] }], ['sa1']), { 901: 'sa1' });
  const off = [];
  await launch.pause({ fetchImpl: fakeUploadPost(tools, off) });
  assert.equal(calls(off, 'smart_plus_pause_campaign')[0].args.campaign_id, 'sc1');

  // A version run in a campaign of its own (TikTok gives a second ad group no budget of its own) is read, turned on
  // and off and counted with the rest, under its own name.
  const file = join(workspaceDir('default'), 'launch', 'launch.json');
  const record = JSON.parse(readFileSync(file, 'utf8'));
  record.ads.santa = { id: 'sa9', name: 'santa', url: 'https://acme.com/lp/santa/', state: 'paused', note: null, campaign_id: 'sc2', adgroup_id: 'sg2', daily_budget: 20, days: 2, label: 'Santa', say: 'We haven’t posted anything!' };
  // An earlier cut in the same ad group shares its budget: counted once.
  record.ads.santa1 = { ...record.ads.santa, id: 'sa8', label: 'Santa, first cut', state: 'paused' };
  record.settings.hooks.push('santa1', 'santa');
  writeFileSync(file, JSON.stringify(record));
  made.ads.push({ smart_plus_ad_id: 'sa9', ad_name: 'santa', creative_list: [{ smart_plus_creative_id: '909' }], secondary_status: 'AD_STATUS_DELIVERY_OK', operation_status: 'ENABLE' }, { smart_plus_ad_id: 'sa8', ad_name: 'santa1', secondary_status: 'AD_STATUS_AD_DISABLE', operation_status: 'DISABLE' });
  const both = launch.readLaunch();
  assert.deepEqual([launch.adgroupIds(both), launch.campaignIds(both)], [['sg1', 'sg2'], ['sc1', 'sc2']]);
  assert.equal(launch.ceilingOf(both), launch.ceiling(both.settings) + 40);
  const listed = [];
  const owned = world({ read: { smart_plus_list_ads: () => ({ ads: made.ads }), insights: (args) => ({ currency: 'EUR', totals: {}, rows: [{ dimensions: { ad_id: '909' }, metrics: { spend: 12.5, impressions: 900, clicks: 20, user_registration: 2 } }].filter((row) => args.params.ids.split(',').includes(row.dimensions.ad_id)) }) } });
  const all = await results.fetchResults({ fetchImpl: fakeUploadPost(owned.tools, listed) });
  assert.deepEqual(calls(listed, 'smart_plus_list_ads')[0].args.params.filtering.adgroup_ids, ['sg1', 'sg2']);
  assert.equal(calls(listed, 'insights')[0].args.params.ids, '901,902,909');
  assert.deepEqual(all.rows.map((row) => [row.hook, row.label, row.say, row.spend, row.signups]).at(-1), ['santa', 'Santa', 'We haven’t posted anything!', 12.5, 2]);
  assert.equal((await launch.refresh({ fetchImpl: fakeUploadPost(tools) })).ads.santa.state, 'running');
  const both_off = [];
  await launch.pause({ fetchImpl: fakeUploadPost(tools, both_off) });
  assert.deepEqual(calls(both_off, 'smart_plus_pause_campaign').map((item) => item.args.campaign_id), ['sc1', 'sc2']);
  const both_on = [];
  await launch.start({ approved: launch.ceilingOf(both), fetchImpl: fakeUploadPost(tools, both_on) });
  assert.deepEqual(calls(both_on, 'smart_plus_resume_campaign').map((item) => item.args.campaign_id), ['sc1', 'sc2']);
  assert.deepEqual(calls(both_on, 'smart_plus_resume_adgroup').map((item) => item.args.adgroup_id), ['sg1', 'sg2']);

  // Until when each one runs, for how many days and with what budget is what TikTok says: the owner may give one more
  // days there. The launch's own ad group keeps what was approved here.
  const at = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString().replace('T', ' ').slice(0, 19);
  const timed = (id, start, end, budget, more) => ({ adgroup_id: id, schedule_type: 'SCHEDULE_START_END', schedule_start_time: at(start), schedule_end_time: at(end), budget_mode: 'BUDGET_MODE_DAY', budget, ...more });
  made.groups = [timed('sg1', -96, -1, 99), timed('sg2', -58, 180, 30)];
  const dated = await launch.refresh({ fetchImpl: fakeUploadPost(tools) });
  assert.deepEqual([dated.ads.santa.days, dated.ads.santa.daily_budget, dated.ads.santa1.days], [10, 30, 10]);
  assert.equal(Date.parse(dated.ads.santa.ends_at), Date.parse(`${made.groups[1].schedule_end_time.replace(' ', 'T')}Z`));
  assert.equal(dated.settings.daily_budget, both.settings.daily_budget);
  assert.equal(launch.ceilingOf(dated), launch.ceiling(both.settings) + 300);
  await launch.pause({ fetchImpl: fakeUploadPost(tools) });
  // Turned on again, only what has days left runs: the ad group whose time is over is not touched, nor its ads.
  // What is asked for is what is still ahead of that one, not the whole of the test again.
  const rest = [];
  const ahead = launch.offerAll(launch.readLaunch());
  assert.deepEqual([ahead.hooks, ahead.daily, ahead.amount % 30], [['santa', 'santa1'], 30, 0]);
  assert.ok(ahead.amount >= 240 && ahead.amount <= 270, String(ahead.amount));
  await assert.rejects(launch.start({ approved: launch.ceilingOf(dated), fetchImpl: fakeUploadPost(tools, rest) }), /amount changed/);
  assert.equal(rest.length, 0);
  await launch.start({ approved: ahead.amount, fetchImpl: fakeUploadPost(tools, rest) });
  assert.deepEqual(['ad', 'adgroup', 'campaign'].map((level) => calls(rest, `smart_plus_resume_${level}`).map((item) => item.args[`${level}_id`])), [['sa9', 'sa8'], ['sg2'], ['sc2']]);
  await launch.pause({ fetchImpl: fakeUploadPost(tools) });
  // TikTok not telling the dates leaves the ones on file; one that runs until it is stopped has none.
  made.groups = [];
  assert.equal((await launch.refresh({ fetchImpl: fakeUploadPost(tools) })).ads.santa.ends_at, dated.ads.santa.ends_at);
  made.groups = [timed('sg2', -58, 90_000, 30, { schedule_type: 'SCHEDULE_FROM_NOW' })];
  assert.equal((await launch.refresh({ fetchImpl: fakeUploadPost(tools) })).ads.santa.ends_at, null);
  // With no day left in any of them there is nothing to turn on.
  made.groups = [timed('sg1', -96, -30, 99), timed('sg2', -58, -1, 30)];
  await launch.refresh({ fetchImpl: fakeUploadPost(tools) });
  const none = [];
  await assert.rejects(launch.start({ approved: launch.ceilingOf(launch.readLaunch()), fetchImpl: fakeUploadPost(tools, none) }), /These ads were set to end on \d{4}-\d{2}-\d{2}\. Prepare the ads again/);
  assert.equal(none.length, 0);
  // Its video, made outside OpenAdStudio, is kept with the launch and found only by a plain name.
  mkdirSync(join(workspaceDir('default'), 'launch', 'videos'), { recursive: true });
  writeFileSync(join(workspaceDir('default'), 'launch', 'videos', 'santa.jpg'), Buffer.alloc(16));
  assert.ok(launch.ownVideoFile('santa', 'jpg')?.endsWith(join('launch', 'videos', 'santa.jpg')));
  assert.equal(launch.ownVideoFile('santa', 'mp4'), null);
  assert.equal(launch.ownVideoFile('../launch', 'jpg'), null);
  assert.equal(launch.ownVideoFile('santa', 'json'), null);

  // Every ad of it over, preparing the ads again makes a new campaign, and the one that ran stays on record. Ended by
  // itself, nobody paused it: it still says that it is live.
  launch.changeLaunch(undefined, (one) => void (one.status = 'live'));
  const again = [];
  const next = await launch.prepare({ settings, fetchImpl: fakeUploadPost(tools, again), pollMs: 1 });
  assert.deepEqual(['campaign', 'adgroup', 'ad'].map((level) => calls(again, `smart_plus_create_${level}`).length), [1, 1, 2]);
  assert.deepEqual([next.status, next.live_since, Object.keys(next.ads), next.earlier], ['paused', null, ['h1', 'h2'], [done.id]]);
  assert.equal(readJson(join(workspaceDir('default'), 'launch', 'history', `${done.id}.json`)).ads.santa.id, 'sa9');
  launch.startOver();
});

test('a launch for signups that TikTok will not give buttons stops before anything is uploaded or created', async () => {
  rmSync(join(workspaceDir('default'), 'launch'), { recursive: true, force: true });
  seedVideos();
  const seen = [];
  const { tools } = world({ read: { creative_list_cta_recommendations: () => { throw refuse(403, { code: 'tiktok_ads_permission_denied', message: 'advertiser does not grant you /creative/cta/recommend/:GET permission' }); } } });
  await assert.rejects(launch.prepare({ settings: { ...SETTINGS, mode: 'ad', goal: 'signups', pixel_id: '7400000000000000009' }, fetchImpl: fakeUploadPost(tools, seen), pollMs: 1 }), (error) => error.message === launch.BUTTONS_REFUSED);
  assert.ok(!seen.some((item) => item.tool === 'create_media_upload' || /create|upload/.test(String(item.action))), 'nothing staged, uploaded or created');
  assert.equal(launch.readLaunch().status, 'failed');
});

/** A new launch of the two versions, with nothing of an earlier one. */
function anew() {
  rmSync(join(workspaceDir('default'), 'launch'), { recursive: true, force: true });
  seedVideos();
  for (const hook of ['h1', 'h2']) writeFileSync(join(studio.creativeDir(), 'out', `${hook}.jpg`), Buffer.alloc(2048));
}
/** The connection dropped: whether it was done, nobody says. */
const dropped = () => new TypeError('fetch failed');

test('a launch for clicks runs the days that were approved, by the clock of its ad account', async () => {
  anew();
  const { tools } = world({ read: { accounts: () => ({ accounts: [{ advertiser_id: '7000000000000000001', name: 'Acme Ads', currency: 'EUR', timezone: 'Etc/GMT-1', default: true }] }) } });
  const seen = [];
  await launch.prepare({ settings: { ...SETTINGS, mode: 'ad', days: 2 }, fetchImpl: fakeUploadPost(tools, seen), pollMs: 1 });
  const here = new Date(Date.now() + 3_600_000);
  const ends = new Date(Date.UTC(here.getUTCFullYear(), here.getUTCMonth(), here.getUTCDate() + 2) - 3_600_000).toISOString();
  assert.equal(calls(seen, 'create_adgroup')[0].args.params.schedule.end_date, ends);
  const { amount, ends_at } = launch.offerAll(launch.readLaunch());
  assert.deepEqual([amount, ends_at], [50, ends]);
});

test('what TikTok made while nobody could hear it is found on the next try, not made again', async () => {
  anew();
  let down = true;
  const lost = (level) => (args) => {
    const id = `${level[0]}${state.made[`${level}s`].length + 1}`;
    state.made[`${level}s`].push({ [`${level}_id`]: id, [`${level}_name`]: args.params.name });
    if (down) throw dropped();
    return { [`${level}_id`]: id };
  };
  const list = (level) => () => { if (down) throw dropped(); return { [`${level}s`]: state.made[`${level}s`] }; };
  const { tools, state } = world({
    read: { campaigns: list('campaign'), adgroups: list('adgroup'), ads: list('ad') },
    write: { create_campaign: lost('campaign'), create_adgroup: lost('adgroup'), create_ad: lost('ad') },
  });
  const run = () => launch.prepare({ settings: { ...SETTINGS, mode: 'ad' }, fetchImpl: fakeUploadPost(tools), pollMs: 1 });
  await assert.rejects(run(), /TikTok refused the campaign: TikTok did not confirm it\. Look for “OpenAdStudio/);
  // Even when nobody finds out what went wrong in between.
  const file = join(workspaceDir('default'), 'launch', 'launch.json');
  await assert.rejects(run(), /did not answer/);
  down = false;
  assert.equal((await run()).campaign.id, 'c1');
  assert.deepEqual([state.made.campaigns.length, launch.readLaunch().doubt], [1, undefined]);

  // OpenAdStudio closed right after TikTok made it: nothing was written of it.
  const saved = readJson(file);
  writeJson(file, { ...saved, status: 'preparing', campaign: null, adgroup: null, ads: {} });
  const made = await run();
  assert.deepEqual([made.campaign.id, made.adgroup.id, Object.values(made.ads).map((ad) => ad.id)], ['c1', 'a1', ['a1', 'a2']]);
  assert.deepEqual(Object.values(state.made).map((list) => list.length), [1, 1, 2]);
});

test('a public post nobody heard back from is looked for, not published again', async () => {
  anew();
  const settings = { ...SETTINGS, hooks: ['h1'] };
  const file = join(workspaceDir('default'), 'launch', 'launch.json');
  let published = 0;
  let listed = false;
  let answer = () => { throw dropped(); };
  const { tools } = world({
    tools: { upload_video: () => { published += 1; return answer(); } },
    read: { spark_posts: () => ({ posts: listed ? [{ item_id: '7399', text: CAPTION, duration: 24 }] : [] }) },
  });
  const run = () => launch.prepare({ settings, fetchImpl: fakeUploadPost(tools), pollMs: 1 });
  // Refused, it was not published: the next try publishes it.
  answer = () => { throw refuse(400, { message: 'Title too long' }); };
  await assert.rejects(run(), /Title too long/);
  assert.deepEqual([published, readJson(file).posts], [1, {}]);
  answer = () => { throw dropped(); };
  await assert.rejects(run(), /Upload-Post did not answer/);
  await assert.rejects(run(), /Version 1 of 1 was sent to TikTok and nobody said whether it was published/);
  assert.equal(published, 2);
  listed = true;
  const made = await run();
  assert.deepEqual([published, made.posts.h1.state, made.posts.h1.item_id, made.status], [2, 'published', '7399', 'paused']);

  // An hour without a sign of it is long enough to believe it was never published.
  listed = false;
  launch.startOver();
  const saved = readJson(file);
  writeJson(file, { ...saved, posts: { h1: { ...made.posts.h1, state: 'sent', item_id: null, sent_at: new Date(Date.now() - 2 * 3_600_000).toISOString() } } });
  answer = () => { listed = true; return { results: [{ platform: 'tiktok', success: true, publish_id: 'p-77' }] }; };
  assert.equal((await run()).posts.h1.item_id, '7399');
  assert.equal(published, 3);
});

test('what stands between OpenAdStudio and TikTok is said in words the owner can use', async () => {
  const { UserError } = await import('../server/workspace.mjs');
  const read = (fetchImpl) => launch.launchOptions({ refresh: true, fetchImpl });
  const told = (pattern) => (error) => error instanceof UserError && pattern.test(error.message);
  await assert.rejects(read(async () => { throw dropped(); }), told(/^Upload-Post did not answer\.$/));
  await assert.rejects(read(async () => new Response('Bad gateway', { status: 502 })), told(/^Upload-Post did not answer\.$/));
  await assert.rejects(read(async () => new Response('', { status: 401 })), told(/^Connect Upload-Post again, in Connections\.$/));
  // Upload-Post's own limit of calls a day, as it says it: waiting some minutes is of no use.
  const spent = launch.adsProblem({ code: 'tiktok_ads_rate_limited', message: 'Daily TikTok Ads request limit reached for your account. It resets at 2026-12-23T00:00:00+00:00.' });
  assert.match(spent, /has used its TikTok calls for today\. They come back at \d\d:\d\d; until then, use TikTok Ads Manager\.$/);
  assert.match(launch.adsProblem({ code: 'tiktok_ads_rate_limited', message: 'slow down' }), /Wait a few minutes/);
});

test('an ad is built on our own post, never on another one of theirs that came meanwhile', async () => {
  const settings = { ...SETTINGS, hooks: ['h1'] };
  const ours = { item_id: '7399000000000000111', text: `${CAPTION.replace(' to ', '  to\n')} #start`, duration: 24 };
  const theirs = { item_id: '7000000000000009999', text: 'Behind the scenes at the shop #monday', duration: 31 };
  // What Upload-Post says of the post: its number, only its address, or only its own name for the upload.
  const said = [{ post_id: ours.item_id }, { post_id: 'v_pub_file~v2-1.77', url: `https://www.tiktok.com/@acme/video/${ours.item_id}` }, { publish_id: 'v_pub_file~v2-1.77' }];
  for (const result of said) {
    anew();
    let listed = [];
    const { tools } = world({
      tools: { upload_video: () => { listed = [theirs]; return { results: [{ platform: 'tiktok', success: true, ...result }] }; } },
      read: { spark_posts: () => ({ posts: listed }) },
    });
    const run = () => launch.prepare({ settings, fetchImpl: fakeUploadPost(tools), pollMs: 1 });
    await assert.rejects(run(), /is published, but TikTok has not made it available to the ad account yet/, JSON.stringify(result));
    assert.equal(launch.readLaunch().posts.h1.item_id, null, 'their own video is left alone');
    listed = [theirs, ours];
    const made = await run();
    assert.deepEqual([made.posts.h1.item_id, made.status], [ours.item_id, 'paused'], JSON.stringify(result));
  }
});

test('how a post ended that a launch left halfway is asked and written down', async () => {
  anew();
  const file = join(workspaceDir('default'), 'launch', 'launch.json');
  const post = { state: 'working', sent_at: new Date().toISOString(), request_id: 'r1', post_id: null, item_id: null, url: null, error: null, before: [], published_at: null };
  const leave = (posts) => writeJson(file, { version: 1, id: 'abc123', created_at: new Date().toISOString(), settings: { ...SETTINGS, hooks: Object.keys(posts), countries: ['US'] }, posts, creatives: {}, ads: {}, campaign: null, adgroup: null, status: 'failed', step: 'Publishing', error: 'Stopped.' });
  leave({ h1: post, h2: { ...post, request_id: 'r2' }, h3: { ...post, state: 'sent', request_id: null } });
  assert.deepEqual(launch.maybePublic(launch.readLaunch()), ['h1', 'h2', 'h3']);

  const asked = [];
  const { tools } = world({ tools: { get_status: ({ requestId }) => { asked.push(requestId); return requestId === 'r1' ? { status: 'completed', results: [{ platform: 'tiktok', success: true, post_id: '7399000000000000111' }] } : { status: 'completed', results: [{ platform: 'tiktok', success: false, error_message: 'Too short.' }] }; } } });
  const fetchImpl = fakeUploadPost(tools);
  await launch.settlePosts({ fetchImpl });
  const { posts } = launch.readLaunch();
  assert.deepEqual([posts.h1.state, posts.h1.post_id, posts.h2.state, posts.h2.error, posts.h3.state], ['published', '7399000000000000111', 'failed', 'Too short.', 'sent']);
  assert.ok(posts.h1.published_at);
  // Everybody who looks calls it: the service is not asked each time, nor about what is known.
  assert.equal(launch.settlePosts({ fetchImpl }), null);
  assert.deepEqual(asked, ['r1', 'r2']);

  // One on its way is not forgotten by a new campaign, which would publish it a second time.
  leave({ h1: post });
  assert.deepEqual(Object.keys(launch.startOver().posts), ['h1']);
});

test('a launch that made its ads and is prepared again with another budget is another one, with the budget that was asked for', async () => {
  anew();
  const seen = [];
  const settings = { ...SETTINGS, mode: 'ad', goal: 'clicks', hooks: ['h1', 'h2'], ad_text: 'Try it today.' };
  // The first ad is made and TikTok refuses the second, so the launch is on file as one that stopped halfway.
  let asked = 0;
  const halfway = world({ write: { create_ad: () => { if ((asked += 1) === 2) throw refuse(400, { code: 'tiktok_ads_error', message: 'This text is not allowed.' }); return { ad_id: 'a1' }; } } });
  await assert.rejects(launch.prepare({ settings, fetchImpl: fakeUploadPost(halfway.tools), pollMs: 1 }), /This text is not allowed/);
  const first = launch.readLaunch();
  assert.deepEqual([first.campaign.id, first.settings.daily_budget, first.ads.h1.id], ['c1', 25, 'a1']);

  // As it was asked for, it goes on: nothing is made twice.
  const goingOn = world({ read: { campaigns: () => ({ campaigns: [{ campaign_id: 'c1', campaign_name: first.campaign.name }] }) } });
  const same = await launch.prepare({ settings, fetchImpl: fakeUploadPost(goingOn.tools, seen), pollMs: 1 });
  assert.deepEqual([same.id, same.status, same.ads.h1.id], [first.id, 'paused', 'a1']);
  assert.deepEqual([calls(seen, 'create_campaign').length, calls(seen, 'create_adgroup').length, calls(seen, 'create_ad').length], [0, 0, 1]);

  // Prepared again with another budget: OpenAdStudio changes nothing of what is on TikTok, so those ads would never spend it.
  seen.length = 0;
  const other = world();
  const now = await launch.prepare({ settings: { ...settings, daily_budget: 40 }, fetchImpl: fakeUploadPost(other.tools, seen), pollMs: 1 });
  assert.notEqual(now.id, first.id);
  assert.equal(now.settings.daily_budget, 40);
  assert.deepEqual(calls(seen, 'create_adgroup').map((item) => item.args.params.budget), [{ amount: 40, type: 'daily' }]);
  assert.deepEqual([calls(seen, 'create_campaign').length, calls(seen, 'create_ad').length], [1, 2]);
  assert.equal(readJson(join(workspaceDir('default'), 'launch', 'history', `${first.id}.json`)).settings.daily_budget, 25, 'the one there was is kept');
});
