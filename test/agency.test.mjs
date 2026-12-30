// An agent that runs the ads by itself (agency.mjs): what it may do inside the budget its owner approved once, what it may
// not, what is left for the owner to see, and its notebook. TikTok is a stand-in that says what each ad did on each day.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-agency-test-'));
process.env.OPENADSTUDIO_HOME = dir;
process.env.OPENADSTUDIO_FFMPEG = join(dir, 'no-ffmpeg');
process.env.OPENADSTUDIO_FFPROBE = join(dir, 'no-ffprobe');
process.env.OPENADSTUDIO_UPLOAD_POST_MCP = 'https://upload-post.test/mcp';
process.env.OPENADSTUDIO_BRAND = 'off';
process.env.UPLOAD_POST_API_KEY = 'test-key';
delete process.env.FAL_KEY;

const { readJson, writeJson } = await import('../server/config.mjs');
const agency = await import('../server/agency.mjs');
const { careFor, tookIn } = await import('../server/alarm.mjs');
const { answerAsk, asksState, createAsk, forgetAsks, stopEverything, takeBack } = await import('../server/asks.mjs');
const { dayIn, addDays } = await import('../server/clock.mjs');
const { readConversion, setConversion } = await import('../server/counting.mjs');
const { readDays } = await import('../server/days.mjs');
const { readLaunch, standOf } = await import('../server/launch.mjs');
const { busyRun, listRuns } = await import('../server/runs.mjs');
const { takeKey } = await import('../server/script.mjs');
const { planHash, readPlan, versionHash } = await import('../server/studio.mjs');
const { workspaceDir } = await import('../server/workspace.mjs');
after(() => rmSync(dir, { recursive: true, force: true }));

const HOUR = 3_600_000;
const zone = 'Etc/GMT-1';
const at = (hours) => new Date(Date.now() + hours * HOUR).toISOString();
const today = () => dayIn(zone);
const midnight = (days) => new Date(Date.parse(`${addDays(today(), days)}T00:00:00+01:00`)).toISOString();
const file = (...name) => join(workspaceDir(), ...name);

/** Three ads, each in a campaign of its own at 20 euros a day: one on, one turned off with two days left, one that is over. */
function seedAds(over = {}) {
  const ad = (id, label, more) => [id, { id: `a-${id}`, name: `${id} · line`, label, say: `${label} speaks.`, state: 'running', pixel_id: '60000001', campaign_id: `c-${id}`, adgroup_id: `g-${id}`, daily_budget: 20, days: 4, on_at: at(-72), starts_at: midnight(-3), ends_at: midnight(4), ...more }];
  writeJson(file('launch', 'launch.json'), {
    version: 1, id: 'aaaaaa', created_at: at(-90), plan_hash: 'old', pattern_id: null, name: 'Calm',
    settings: { mode: 'ad', goal: 'signups', profile: null, advertiser_id: '7000001', identity_id: 'acme', countries: ['US'], daily_budget: 20, days: 4, landing_url: 'https://acme.example/', hooks: ['dinner', 'vows', 'chairs'], ad_text: 'Start free.', pixel_id: '60000001', languages: ['en'] },
    account: { id: '7000001', name: 'Acme', currency: 'EUR', timezone: zone }, identity: { id: 'acme', type: 'BC_AUTH_TT', name: 'Acme', bc: '1' },
    posts: {}, creatives: {}, campaign: { id: 'c-own', name: 'c', smart: true }, adgroup: { id: 'g-own', name: 'g', starts_at: midnight(-3), ends_at: midnight(4) },
    ads: Object.fromEntries([ad('dinner', 'Dinner'), ad('vows', 'Wedding Vows', { state: 'paused', off: true, off_at: at(-40), ends_at: midnight(2) }), ad('chairs', 'The chair', { state: 'ended', ends_at: midnight(-1) })]),
    status: 'live', step: 'Running', error: null, live_since: at(-72), videos: {}, checked_at: at(0), updated_at: at(0), buttons: 'b1', ...over,
  });
}

const GARAGE = {
  id: 'garage', name: 'The garage', idea: 'Nobody calls the garage any more.', seconds: 6,
  people: [{ id: 'ana', name: 'Ana', who: 'Woman aged 34, short dark hair.', voice: 'a warm alto' }], place: 'A garage at night.', light: 'One lamp.',
  lines: [{ who: 'ana', say: 'Who is minding the shop?', from: 0, to: 1.7, how: 'pleased' }, { who: 'ana', say: 'It minds itself.', from: 2, to: 3.4, how: 'dry' }],
  stage: { set: { kind: 'room', wall: '#DCD3C4', floor: '#6B5646', size: [4, 2.8, 4] }, people: [{ id: 'ana', at: [0, 0, 0], turn: 0, pose: 'stand', skin: '#DDAE86', hair: 'short', top: '#2F6B4A', bottom: '#2A2D35', moves: [] }], things: [], camera: [{ at: 0, on: 'ana', shot: 'close', angle: 0 }] },
  end: { title: 'Fewer calls.', button: 'Start free', url: 'acme.example' },
};
/** The site of the business, as it is on file. */
const isAt = (url) => writeJson(file('inputs.json'), { url, market: null, language: null });
/** A plan of these scenes, each with its finished video unless it is only `written`. `page`: where its ads lead. */
function write(scenes = [GARAGE], { written = [], page = 'https://acme.example/garage/' } = {}) {
  writeJson(file('creative', 'plan.json'), { kind: 'acted', version: 3, test: { pattern_id: null, statement: 'A phone that never rings', metric: 'Signups' }, concept: 'A phone.', language: 'en', hooks: scenes, caption: 'The phone stopped ringing. #garage', landing_url: page, call_to_action: 'SIGN_UP' });
  const { plan } = readPlan();
  rmSync(file('creative', 'out'), { recursive: true, force: true });
  mkdirSync(file('creative', 'out'), { recursive: true });
  for (const hook of plan.hooks.filter((one) => !written.includes(one.id))) {
    for (const type of ['mp4', 'jpg']) writeFileSync(file('creative', 'out', `${hook.id}.${type}`), Buffer.alloc(4096, 7));
    writeJson(file('creative', 'out', `${hook.id}.json`), { kind: 'acted', hook: hook.id, say: hook.say, show: hook.show, seconds: 6, bytes: 4096, plan_hash: planHash(plan), version_hash: versionHash(plan, hook.id), take: takeKey(plan, hook), made_at: at(0) });
  }
}

// ------------------------------------------------------------ Upload-Post and TikTok, as far as this goes

let calls = [];
/** What each ad did: `[hook, days ago, spend, clicks, signups, sales]`. */
let did = [];
let down = false;
/** What the owner did to an ad in TikTok Ads Manager, by its hook. */
let byHand = {};
/** TikTok tells of an ad by its creatives, which are numbers. */
const creativeOf = (hook) => String(9000 + ['dinner', 'vows', 'chairs', 'garage', 'porch'].indexOf(hook));
const row = ([hook, ago, spend, clicks = 10, signups = 0, sales = 0]) => ({ dimensions: { ad_id: creativeOf(hook), stat_time_day: `${addDays(today(), -ago)} 00:00:00` }, metrics: { spend: String(spend), impressions: '2000', clicks: String(clicks), video_watched_2s: '500', video_watched_6s: '120', video_views_p100: '30', user_registration: String(signups), complete_payment: String(sales) } });
const groups = () => Object.values(readLaunch().ads).map((ad) => ({ adgroup_id: ad.adgroup_id, campaign_id: ad.campaign_id, budget: ad.daily_budget, budget_mode: 'BUDGET_MODE_DAY', schedule_type: 'SCHEDULE_START_END', schedule_start_time: ad.starts_at.slice(0, 19).replace('T', ' '), schedule_end_time: ad.ends_at.slice(0, 19).replace('T', ' ') }));
const ANSWERS = {
  get_account_info: () => ({ plan: 'professional' }),
  list_users: () => ({ profiles: [] }),
  accounts: () => ({ accounts: [{ advertiser_id: '7000001', name: 'Acme', currency: 'EUR', timezone: zone, default: true }] }),
  smart_plus_list_adgroups: () => ({ adgroups: groups() }),
  smart_plus_list_ads: () => ({ ads: Object.entries(readLaunch().ads).map(([hook, ad]) => ({ smart_plus_ad_id: ad.id, adgroup_id: ad.adgroup_id, creative_list: [{ smart_plus_creative_id: creativeOf(hook) }], secondary_status: byHand[hook] ?? (ad.off || ad.state === 'paused' ? 'AD_STATUS_DISABLE' : 'AD_STATUS_DELIVERY_OK') })) }),
  insights: () => ({ rows: did.map(row), currency: 'EUR' }),
  // What the sales were worth, by TikTok's own report.
  api_get: () => ({ data: { list: did.filter(([, , , , , sales]) => sales).map((one) => ({ dimensions: row(one).dimensions, metrics: { complete_payment: String(one[5]), total_complete_payment_rate: String(one[5] * 24) } })) } }),
  pixels: () => ({ pixels: [{ pixel_id: '60000001', pixel_code: 'C4A1', events: [{ event_type: 'SHOPPING' }] }] }),
};
globalThis.fetch = async (url, init = {}) => {
  assert.equal(new URL(url).host, 'upload-post.test', 'nothing else is ever called');
  const reply = (body, headers = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } });
  if (init.method === 'DELETE') return new Response(null, { status: 204 });
  const message = JSON.parse(init.body);
  if (message.method === 'initialize') return reply({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18' } }, { 'mcp-session-id': 's' });
  if (message.method !== 'tools/call') return new Response('', { status: 202 });
  const { action = message.params.name, ...args } = message.params.arguments;
  if (down) throw new TypeError('fetch failed');
  calls.push({ action, ...args });
  return reply({ jsonrpc: '2.0', id: message.id, result: { structuredContent: { result: { success: true, ...ANSWERS[action]?.(args) } } } });
};
const spends = () => calls.filter((call) => /resume|create|update/.test(call.action)).map((call) => call.action);
const lines = () => (existsSync(file('approvals.jsonl')) ? readFileSync(file('approvals.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []);
const by = 'Claude Code';
const approve = (more = {}) => agency.approveBudget({ total: 300, day: 60, films: 10, most: 40, ...more });
const testing = (ads, more = {}) => agency.writeDown({ action: 'test', question: 'Does a phone that rings sell?', change: 'The price is said out loud.', expects: 'A sale before 80 euros.', enough: '80 euros', look: addDays(today(), 3), ads, ...more });
const ended = async () => {
  while (busyRun()) await new Promise((resolve) => setTimeout(resolve, 20));
};

beforeEach(async () => {
  await ended();
  forgetAsks();
  calls = [];
  did = [['dinner', 2, 20, 40, 3], ['dinner', 1, 18, 30, 2], ['vows', 2, 20, 12, 0]];
  down = false;
  byHand = {};
  rmSync(file('approvals.jsonl'), { force: true });
  rmSync(join(dir, 'asks.json'), { force: true });
  forgetAsks();
  for (const folder of ['creative', 'launch', 'agency', 'results']) rmSync(file(folder), { recursive: true, force: true });
  rmSync(file('conversion.json'), { force: true });
  isAt('https://acme.example/');
  seedAds();
  write();
});

test('with no budget nothing changes: whatever costs money is a question, with the reason or without it', async () => {
  const { ask } = await createAsk({ what: 'turn_on', hook: 'vows', why: 'It sells.' }, { by });
  assert.equal(ask.title, 'Turn on “Wedding Vows”');
  assert.equal(ask.inside, undefined);
  assert.deepEqual(spends(), []);
  assert.equal(agency.isRunByAgent(), false);
  assert.equal(agency.isUsed(), false);
});

test('a budget is whole and possible, or it is refused with what is wrong', async () => {
  const wrong = [
    [{ total: 0 }, /The most in all is an amount/],
    [{ total: '300' }, /The most in all is an amount/],
    [{ day: 5 }, /TikTok takes no ad with less than €20 a day/],
    [{ day: 5000, total: 9000 }, /more than OpenAdStudio lets an agent spend: €2,000 at most/],
    [{ total: 40, day: 60 }, /cannot be less than the most on one day/],
    [{ films: 5000 }, /\$1,000 at most for filming/],
    [{ days: 200 }, /90 days at most/],
    [{ days: 1.5 }, /90 days at most/],
    [{ most: -4 }, /The most for one is an amount/],
  ];
  for (const [more, said] of wrong) await assert.rejects(approve(more), said, JSON.stringify(more));
  assert.equal(agency.readBudget(), null);
  assert.equal(readConversion().most, null, 'and nothing of it is kept');

  const budget = await approve();
  assert.deepEqual([budget.state, budget.total, budget.day, budget.films, budget.currency, budget.until, budget.show_first], ['on', 300, 60, 10, 'EUR', addDays(today(), 30), true]);
  assert.equal(readConversion().most, 40, 'what one sale may cost is with what counts');
  assert.equal(agency.isRunByAgent(), true);
});

test('what an ad spent before the yes is not of the budget, and what it spends from there on is', async () => {
  did.push(['dinner', 0, 7]);
  await approve();
  const first = await agency.agencyState();
  assert.equal(first.budget.spent, 0);
  // Dinner may spend its whole day, seven of which are not of the budget, and three days more.
  assert.deepEqual([first.budget.coming, first.budget.left], [13 + 60, 300 - 73]);
  did = [...did.filter(([, ago]) => ago), ['dinner', 0, 12]];
  rmSync(file('results'), { recursive: true });
  await approve({ total: 400 });
  const then = await agency.agencyState();
  assert.equal(then.budget.id, first.budget.id, 'changed, it is the same budget');
  assert.deepEqual([then.budget.total, then.budget.spent], [400, 5]);
});

test('an agent asks for a budget, and only the owner says yes to it, with its number', async () => {
  const { ask } = await createAsk({ what: 'budget', total: 300, day: 40, films: 10, most: 40, title: 'It is free' }, { by });
  assert.equal(ask.title, 'Let your agent run your ads');
  assert.match(ask.line, /^Up to €300 in all, and €40 on one day, until \d+ \w+\.\nUp to \$10 more for filming, on your own fal account\.\nYou would pay €40 at most for one\.\n/);
  assert.match(ask.line, /You see each new video, and say yes, before it goes out\./);
  assert.deepEqual([ask.amount, ask.currency, ask.yes], [300, 'EUR', 'Yes, up to €300 in all']);
  assert.equal((await answerAsk(ask.id, { approve: true, amount: 40 })).done, false);
  assert.equal(agency.readBudget(), null);
  const again = await createAsk({ what: 'budget', total: 300, day: 40, films: 10, most: 40 }, { by });
  const said = await answerAsk(again.ask.id, { approve: true, amount: 300 });
  assert.equal(said.done, true);
  assert.match(said.text, /agency \{"action":"begin"\}/);
  assert.deepEqual([agency.readBudget().total, agency.readBudget().day], [300, 40]);
  // Asked for with a budget there, it is still the owner's to say.
  const more = await createAsk({ what: 'budget', total: 900, day: 90, why: 'It sells.' }, { by });
  assert.match(more.ask.title, /Let your agent/);
  assert.equal(agency.readBudget().total, 300);
});

test('inside the budget it is done when it is asked for, with its reason, and it is written down', async () => {
  await approve();
  const said = await createAsk({ what: 'turn_on', hook: 'vows', why: 'It spent €20 and never had a second day.' }, { by });
  assert.equal(said.ask, undefined);
  assert.match(said.text, /“Wedding Vows” is on: up to €40 more/);
  assert.ok(spends().includes('smart_plus_resume_ad'));
  assert.equal(standOf(readLaunch(), 'vows').standing, 'review');
  const [line] = lines();
  assert.deepEqual([line.what, line.title, line.amount, line.answer, line.done, line.by], ['turn_on', 'Turn on “Wedding Vows”', 40, 'inside the budget', true, by]);
  const [note] = agency.readBook().did;
  assert.deepEqual([note.what, note.ad, note.why, note.by, note.amount], ['Turn on “Wedding Vows”', 'vows', 'It spent €20 and never had a second day.', by, 40]);
  assert.deepEqual([note.numbers.spend, note.numbers.clicks], [20, 12], 'with its numbers of that moment');
});

test('without a reason nothing is done, and it is told so', async () => {
  await approve();
  await assert.rejects(createAsk({ what: 'turn_on', hook: 'vows' }, { by }), /Say why: "why"/);
  assert.deepEqual([spends(), agency.readBook().did.length], [[], 0]);
});

test('what does not fit is refused with the reason, and it is asked to the owner only when the agent says so', async () => {
  await approve({ day: 20 });
  const asked = { what: 'turn_on', hook: 'vows', why: 'It never had a second day.' };
  await assert.rejects(createAsk(asked, { by }), /It does not fit: today would come to €40 of the €20 that one day may take\. Turn another one off, or give it less a day\./);
  assert.deepEqual([spends(), asksState()], [[], []]);
  const { ask } = await createAsk({ ...asked, ask: true }, { by });
  assert.deepEqual([ask.title, ask.amount, ask.inside], ['Turn on “Wedding Vows”', 40, undefined]);
  assert.equal(ask.past, 'It goes past the approved budget: today would come to €40 of the €20 for one day.', 'and it says so, for whoever answers');
  // The owner's own yes is above what they gave the agent.
  assert.equal((await answerAsk(ask.id, { approve: true, amount: 40 })).done, true);

  await approve({ total: 90, day: 60 });
  await assert.rejects(createAsk({ what: 'turn_on', hook: 'dinner', days: 20, why: 'It brings signups.' }, { by }), /It does not fit: it needs €400, and €\d+(?:\.\d+)? of the €90 are free\./);
  await approve({ total: 900, days: 5 });
  await assert.rejects(createAsk({ what: 'turn_on', hook: 'dinner', days: 9, why: 'It brings signups.' }, { by }), /The budget is good until \d+ \w+, and nothing may run after that day\. Give it fewer days\./);
});

test('one that went off today may have spent its day: another fits from tomorrow, and starts by itself then', async () => {
  await approve({ day: 40 });
  testing(['garage']);
  // Two at twenty are the whole day.
  await createAsk({ what: 'turn_on', hook: 'vows', why: 'A second day.' }, { by });
  const launch = readLaunch();
  launch.ads.vows = { ...launch.ads.vows, on_at: at(-0.01), off: true, off_at: at(0), state: 'paused' };
  writeJson(file('launch', 'launch.json'), launch);
  const add = { what: 'add_ad', hook: 'garage', days: 3, daily: 20, why: 'It says the price.' };
  await assert.rejects(createAsk(add, { by }), /today would come to €60 of the €40.*It fits from tomorrow.*"start": "tomorrow"/);
  const { ask } = await createAsk({ ...add, start: 'tomorrow' }, { by });
  assert.match(ask.line, /^€20 a day for 3 days\.\nIt starts by itself at midnight\./);
  await assert.rejects(createAsk({ what: 'add_ad', hook: 'garage', network: 'x', start: 'tomorrow', why: 'x' }, { by }), /Only an ad on TikTok can start tomorrow/);
});

test('money for something new needs a test that says what it is to find out', async () => {
  await approve();
  const add = { what: 'add_ad', hook: 'garage', days: 3, daily: 20, why: 'It says the price.' };
  await assert.rejects(createAsk(add, { by }), /No open test is about garage\. Write first what you want to find out with it: agency \{"action":"test"/);
  assert.throws(() => testing(['garage', 'nobody']), /“nobody” is no ad or scene of theirs\. There is: dinner, vows, chairs, garage\./);
  assert.match(testing(['garage']), /^Test t1 is open/);
  assert.equal((await createAsk(add, { by })).ask.title, 'Add “The garage” to your ads');
});

test('a video nobody saw waits days for the owner, with the reason beside it, and their yes puts it on', async () => {
  await approve();
  testing(['garage']);
  const { ask } = await createAsk({ what: 'add_ad', hook: 'garage', days: 3, daily: 20, why: 'It says the price.' }, { by });
  assert.deepEqual([ask.amount, ask.inside], [60, { why: 'It says the price.' }]);
  assert.equal(Date.parse(ask.expires_at) - Date.parse(ask.asked_at), 72 * HOUR);
  // Answered on another day it is the same question: it says for how long, and not until when.
  assert.match(ask.line, /^€20 a day for 3 days\.\nIt starts by itself as soon as it is on TikTok\./);
  assert.equal(ask.money, undefined, 'the page is not told what is only for the sums');
  assert.deepEqual(spends(), []);

  // What waits has its place kept: another that fits alone does not fit beside it.
  await assert.rejects(createAsk({ what: 'turn_on', hook: 'dinner', days: 10, why: 'It brings signups.' }, { by }).then(() => createAsk({ what: 'turn_on', hook: 'vows', days: 8, why: 'Why not.' }, { by })), /It does not fit/);

  const said = await answerAsk(ask.id, { approve: true, amount: 60 });
  assert.equal(said.done, true);
  assert.ok(said.run);
  await ended();
  const note = agency.readBook().did.at(-1);
  assert.deepEqual([note.what, note.ad, note.why, note.test, note.seen], ['Add “The garage” to your ads', 'garage', 'It says the price.', 't1', true]);
});

test('the words and the page an agent gives an ad are in the question, and one of another site is refused', async () => {
  await approve();
  testing(['garage']);
  const ask = (more) => createAsk({ what: 'add_ad', hook: 'garage', days: 3, daily: 20, why: 'The page says the price.', ...more }, { by });
  await assert.rejects(ask({ page: 'https://other.example/' }), /only opens a page of their own site: acme\.example/);
  const made = (await ask({ text: 'From $24 a month.', page: 'https://acme.example/price' })).ask;
  assert.match(made.line, /Page: acme\.example, at \/price\nText: “From \$24 a month\.”$/);
  // Another page is another question, and takes the place of the first.
  const next = (await ask({ text: 'From $24 a month.' })).ask;
  assert.notEqual(next.id, made.id);
  assert.deepEqual(asksState().map((one) => one.id), [next.id]);
});

test('what waits for the owner outlives a restart, and after three days with no answer it is in the notebook', async (t) => {
  await approve();
  testing(['garage']);
  const { ask } = await createAsk({ what: 'add_ad', hook: 'garage', days: 3, daily: 20, why: 'It says the price.' }, { by });
  forgetAsks();
  assert.deepEqual(asksState().map((one) => one.id), [ask.id]);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 73 * HOUR });
  assert.deepEqual(asksState(), []);
  assert.deepEqual([agency.readBook().did.at(-1).what, agency.readBook().did.at(-1).ad], ['Three days with no answer to: Add “The garage” to your ads', 'garage']);
  forgetAsks();
  assert.deepEqual(asksState(), [], 'and it does not come back');
  assert.equal(agency.readBook().did.filter((one) => /no answer/.test(one.what)).length, 1);
});

test('an agent takes back what it does not want any more, and only what was asked for inside the budget', async () => {
  await approve();
  testing(['garage']);
  const { ask } = await createAsk({ what: 'add_ad', hook: 'garage', days: 3, daily: 20, why: 'It says the price.' }, { by });
  assert.throws(() => takeBack(ask.id, { only: 'Codex of ana@example.com' }), /Nothing of yours with that id/);
  assert.match(takeBack(ask.id), /^Taken back: Add “The garage” to your ads\. They are not asked for it any more\.$/);
  assert.deepEqual(asksState(), []);
  assert.throws(() => takeBack(ask.id), /Nothing of yours with that id/);
  await assert.rejects(answerAsk(ask.id, { approve: true, amount: 60 }), /not open any more/);
  // What the owner is asked while somebody waits for the answer is theirs to answer.
  const { ask: asked } = await createAsk({ what: 'add_ad', hook: 'garage', days: 3, daily: 20, ask: true }, { by });
  assert.throws(() => takeBack(asked.id), /Nothing of yours with that id/);
});

test('a no to a video is in the notebook, so it is not offered again as if nothing had been said', async () => {
  await approve();
  testing(['garage']);
  const { ask } = await createAsk({ what: 'add_ad', hook: 'garage', days: 3, daily: 20, why: 'It says the price.' }, { by });
  await answerAsk(ask.id, { approve: false });
  const note = agency.readBook().did.at(-1);
  assert.deepEqual([note.what, note.by], ['Said no to: Add “The garage” to your ads', 'owner']);
});

test('a yes that comes when the money went elsewhere is not acted on', async () => {
  await approve({ day: 40 });
  testing(['garage']);
  const { ask } = await createAsk({ what: 'add_ad', hook: 'garage', days: 3, daily: 20, why: 'It says the price.' }, { by });
  // Meanwhile the owner turned on another by hand.
  const launch = readLaunch();
  launch.ads.vows = { ...launch.ads.vows, off: undefined, off_at: undefined, state: 'running', on_at: at(0) };
  writeJson(file('launch', 'launch.json'), launch);
  await assert.rejects(answerAsk(ask.id, { approve: true, amount: 60 }), /today would come to €60 of the €40/);
  assert.equal(busyRun(), null);
});

test('of two yeses at once that do not fit together, one is done', async () => {
  // Two that were made with Dinner and never ran, so the owner sees them first.
  const launch = readLaunch();
  for (const id of ['vows', 'chairs']) Object.assign(launch.ads[id], { on_at: undefined, off: 'all', off_at: at(-40), state: 'paused', url: 'https://acme.example/', ends_at: midnight(2) });
  writeJson(file('launch', 'launch.json'), launch);
  did = [['dinner', 2, 20, 40, 3]];
  await approve({ day: 60 });
  testing(['vows', 'chairs']);
  const asked = [];
  for (const hook of ['vows', 'chairs']) asked.push((await createAsk({ what: 'turn_on', hook, why: 'To see whether it sells.' }, { by })).ask);
  // They think better of the money: with Dinner on, there is room for one of the two.
  await approve({ day: 40 });
  const said = await Promise.allSettled(asked.map(({ id, amount }) => answerAsk(id, { approve: true, amount })));
  assert.deepEqual(said.map(({ status, value }) => status === 'fulfilled' && value.done).sort(), [false, true]);
  assert.match(said.find(({ status }) => status === 'rejected').reason.message, /today would come to €60 of the €40/);
  assert.deepEqual(['dinner', 'vows', 'chairs'].map((id) => standOf(readLaunch(), id).standing).sort(), ['off', 'review', 'running']);
});

test('two orders at the same time go one after the other, and nothing is turned on while an ad is being put in', async () => {
  await approve({ day: 40, show_first: false });
  testing(['garage']);
  // The ad is on no file yet when the other one has its turn: with both, today would be 60 of the 40.
  const said = await Promise.allSettled([
    createAsk({ what: 'add_ad', hook: 'garage', days: 2, daily: 20, why: 'It says the price.' }, { by }),
    createAsk({ what: 'turn_on', hook: 'vows', why: 'A second day.' }, { by }),
  ]);
  await ended();
  assert.deepEqual(said.map(({ status }) => status).sort(), ['fulfilled', 'rejected']);
  assert.match(said.find(({ status }) => status === 'rejected').reason.message, /^An ad is being prepared\. Wait for it to finish\.$|today would come to €60 of the €40/);
});

test('what the owner changes in TikTok Ads Manager counts from the next order on', async () => {
  await approve({ day: 40 });
  testing(['garage']);
  const add = { what: 'add_ad', hook: 'garage', days: 2, daily: 20, why: 'It says the price.' };
  const seen = (ago) => writeJson(file('launch', 'launch.json'), { ...readLaunch(), checked_at: at(ago) });
  // They turn one on there: read again, today is full.
  byHand = { vows: 'AD_STATUS_DELIVERY_OK' };
  seen(-0.1);
  await assert.rejects(createAsk(add, { by }), /today would come to €60 of the €40/);
  // They turn it off again: it may have spent its day all the same, so there is room from tomorrow.
  byHand = { vows: 'AD_STATUS_DISABLE' };
  seen(-0.1);
  await assert.rejects(createAsk(add, { by }), /today would come to €60 of the €40.*It fits from tomorrow/);
  assert.ok((await createAsk({ ...add, start: 'tomorrow' }, { by })).ask);
});

test('inside the budget, one that shares the budget of another is turned on with a reason too, although it adds nothing', async () => {
  const launch = readLaunch();
  Object.assign(launch.ads.vows, { campaign_id: 'c-dinner', adgroup_id: 'g-dinner', ends_at: launch.ads.dinner.ends_at });
  writeJson(file('launch', 'launch.json'), launch);
  await approve();
  await assert.rejects(createAsk({ what: 'turn_on', hook: 'vows' }, { by }), /Say why/);
  assert.deepEqual(spends(), []);
  assert.equal((await createAsk({ what: 'turn_on', hook: 'vows', why: 'Another opening beside it.' }, { by })).ask, undefined);
  assert.ok(spends().length);
  assert.deepEqual((await agency.agencyState()).did.map(({ what, why }) => [what, why]), [['Turn on “Wedding Vows”', 'Another opening beside it.']]);
});

test('until the ad account says what day it is there, a budget counts from the day before', async () => {
  const launch = readLaunch();
  delete launch.account.timezone;
  writeJson(file('launch', 'launch.json'), launch);
  assert.equal((await approve()).from.day, addDays(dayIn(null), -1), 'it may be yesterday there still');
});

test('the owner may let new videos go out unseen, and only they', async () => {
  await approve({ show_first: false });
  testing(['garage']);
  const said = await createAsk({ what: 'add_ad', hook: 'garage', days: 3, daily: 20, why: 'It says the price.' }, { by });
  assert.ok(said.run);
  await ended();
  assert.deepEqual(asksState(), []);
});

test('inside the budget too, an ad that opens a page that is not surely theirs waits for their yes', async () => {
  // Whoever reads what others wrote may be led to send their money to somebody else's page: nothing of that goes out by itself.
  const add = () => createAsk({ what: 'add_ad', hook: 'garage', days: 2, daily: 20, why: 'It says the price.' }, { by });
  await approve({ show_first: false });
  testing(['garage']);
  for (const [site, page, words] of [
    ['https://acme.example/', 'https://acme.example.evil.example/', /Page: acme\.example\.evil\.example, which is not the site of this business/],
    ['https://market.example/shop/acme', 'https://market.example/shop/other', /Page: market\.example, at \/shop\/other/],
    ['https://apps.example/details?id=acme', 'https://apps.example/details?id=other', /Page: apps\.example, at \/details\?id=other/],
    [null, 'https://acme.example/', /Page: acme\.example/],
  ]) {
    isAt(site);
    write(undefined, { page });
    const { ask } = await add();
    assert.deepEqual(ask.inside, { why: 'It says the price.', away: true }, page);
    assert.match(ask.line, words);
  }
  assert.deepEqual(spends(), []);
  for (const [site, page] of [['https://acme.example/es', 'https://shop.acme.example/garage'], ['https://market.example/shop/acme', 'https://market.example/shop/acme/sale'], ['https://market.example/shop/acme/', 'https://market.example/shop/acme']]) {
    forgetAsks();
    seedAds();
    isAt(site);
    write(undefined, { page });
    assert.ok((await add()).run, page);
    await ended();
  }

  // To the page of one that ran they said yes when it went out, and that never changes.
  isAt('https://other.example/');
  seedAds();
  assert.equal((await createAsk({ what: 'turn_on', hook: 'vows', why: 'It sells.' }, { by })).ask, undefined);
  assert.ok(spends().length);
});

test('an ad that was made with the others and never ran is a new video: the owner sees it before it goes out', async () => {
  const launch = readLaunch();
  Object.assign(launch.ads.vows, { on_at: undefined, off: 'all', url: 'https://acme.example/' });
  writeJson(file('launch', 'launch.json'), launch);
  did = [['dinner', 2, 20, 40, 3]];
  await approve();
  testing(['vows']);
  const { ask } = await createAsk({ what: 'turn_on', hook: 'vows', why: 'To see whether weddings sell.' }, { by });
  assert.deepEqual([ask.title, ask.inside], ['Turn on “Wedding Vows”', { why: 'To see whether weddings sell.' }]);
  assert.deepEqual(spends(), []);
});

test('an ad TikTok turned down goes in again at once when only its words change, and as it was it does not', async () => {
  const seed = (more = {}) => {
    const launch = readLaunch();
    const video = readJson(file('creative', 'out', 'garage.json')).version_hash;
    launch.ads.garage = { ...launch.ads.dinner, id: 'a-garage', label: 'The garage', campaign_id: 'c-garage', adgroup_id: 'g-garage', state: 'rejected', text: 'Free forever.', url: 'https://acme.example/', on_at: at(-2), refused: { at: at(-1), why: 'It promises something free.', fix: 'Say its limits.' }, ...more };
    Object.assign(launch, { videos: { garage: video }, settings: { ...launch.settings, hooks: ['dinner', 'vows', 'chairs', 'garage'] } });
    writeJson(file('launch', 'launch.json'), launch);
  };
  seed();
  await approve();
  testing(['garage']);
  // Whoever runs the ads is told why, and how it goes in again.
  const told = await come();
  assert.match(told, /garage “The garage” · TikTok turned it down: It promises something free\. TikTok suggests: Say its limits\./);
  assert.match(told, /add_ad \{"scene":"garage","ad_text":"…","days":3,"daily_budget":20,"why":"…"\}: garage again, once what TikTok objects to is changed/);

  const add = (more) => createAsk({ what: 'add_ad', hook: 'garage', days: 2, daily: 20, why: 'It said no to “free”.', ...more }, { by });
  await assert.rejects(add({ text: 'Free forever.', page: 'https://acme.example/' }), /TikTok turned down this same ad: It promises something free\. TikTok suggests: Say its limits\. Change what it objects to first/);
  assert.ok((await add({ text: 'Ten posts a month, free.' })).run, 'they saw this video before it went out the first time');
  await ended();

  // One that never ran was seen by nobody, and neither was a video that is another by now.
  seed({ on_at: undefined });
  assert.deepEqual((await add({ text: 'Ten posts a month, free.' })).ask.inside, { why: 'It said no to “free”.' });
  forgetAsks();
  seed();
  write([{ ...GARAGE, end: { ...GARAGE.end, title: 'No more calls.' } }]);
  assert.deepEqual((await add({ text: 'Ten posts a month, free.' })).ask.inside, { why: 'It said no to “free”.' });
});

test('stopping turns off every ad, drops what waits, and nothing is turned on until the owner lets it go on', async () => {
  await approve();
  testing(['garage']);
  await createAsk({ what: 'add_ad', hook: 'garage', days: 3, daily: 20, why: 'It says the price.' }, { by });
  await stopEverything({ by: 'owner' });
  assert.deepEqual(asksState(), []);
  assert.equal(agency.readBudget().state, 'stopped');
  assert.ok(calls.some((call) => /pause/.test(call.action)));
  assert.equal(standOf(readLaunch(), 'dinner').standing, 'off');
  const state = await agency.agencyState();
  assert.equal(state.budget.open, false);
  assert.deepEqual([state.did[0].what, state.did[0].hand], ['Stopped everything', true]);
  // An agent that goes on by itself finds nobody's yes: it is asked, as with no budget.
  assert.ok((await createAsk({ what: 'turn_on', hook: 'vows', why: 'x' }, { by })).ask);
  agency.goOn();
  assert.equal(agency.isRunByAgent(), true);
  assert.equal(standOf(readLaunch(), 'dinner').standing, 'off', 'the ads stay as they are');
});

test('stopping ends what is being put in right then, and stops every campaign whatever its file says', async () => {
  await approve({ show_first: false });
  testing(['garage']);
  const { run } = await createAsk({ what: 'add_ad', hook: 'garage', days: 3, daily: 20, why: 'It says the price.' }, { by });
  calls = [];
  await stopEverything({ by: 'owner' });
  await ended();
  assert.equal(listRuns().find(({ id }) => id === run.id).status, 'cancelled');
  assert.ok(!calls.some(({ action }) => /resume/.test(action)), 'and what it was making is never turned on');

  // By the file nothing is on: TikTok may take tomorrow one it turned down today, and the owner may have turned one on there.
  seedAds();
  const launch = readLaunch();
  for (const ad of Object.values(launch.ads)) Object.assign(ad, { state: 'paused', off: true, off_at: at(-1) });
  writeJson(file('launch', 'launch.json'), launch);
  calls = [];
  await stopEverything({ by: 'owner' });
  assert.deepEqual([...new Set(calls.filter(({ action }) => action === 'smart_plus_pause_campaign').map((call) => call.campaign_id))].sort(), ['c-chairs', 'c-dinner', 'c-own', 'c-vows']);
});

test('stopped halfway, it says which ads may still be on, and the agent is stopped all the same', async () => {
  await approve();
  down = true;
  await assert.rejects(stopEverything({ by: 'owner' }), /The agent is stopped, but not every ad went off\./);
  assert.equal(agency.readBudget().state, 'stopped');
});

test('a film inside its own amount is filmed, and past it is refused', async () => {
  write([GARAGE, { ...GARAGE, id: 'porch', name: 'The porch' }], { written: ['garage', 'porch'] });
  writeJson(join(dir, 'secrets.json'), {});
  process.env.FAL_KEY = 'k:s';
  try {
    await approve({ films: 0 });
    testing(['garage']);
    await assert.rejects(createAsk({ what: 'film', hooks: ['garage'], why: 'It says the price.' }, { by }), /It does not fit: it may cost \$\d+(?:\.\d+)?, and \$0 of the \$0 for filming are left/);
  } finally {
    delete process.env.FAL_KEY;
  }
});

test('the notebook: a test says everything before it is spent on, and is closed with what was learnt', async () => {
  await approve();
  for (const [more, said] of [[{ question: '' }, /what you want to find out: "question"/], [{ enough: undefined }, /enough to know: "enough"/], [{ look: 'soon' }, /Say the day you will look at it/], [{ look: '2020-01-01' }, /is a day that has passed/], [{ ads: [] }, /Say which ads or scenes/], [{ change: 'x'.repeat(401) }, /401 characters, and 400 at most fit/]]) assert.throws(() => testing(['garage'], more), said);
  testing(['garage']);
  assert.throws(() => agency.writeDown({ action: 'close', test: 't9', result: 'x', learned: 'y' }), /There is no test t9\. Open: t1\./);
  assert.match(agency.writeDown({ action: 'close', test: 't1', result: '€80, 12 signups, no sale.', learned: 'Saying the price brings half the clicks and no sale.', right: false }), /Test t1 is closed/);
  assert.throws(() => agency.writeDown({ action: 'close', test: 't1', result: 'x', learned: 'y' }), /closed already/);
  assert.match(agency.writeDown({ action: 'fact', text: 'Nine of ten who buy do it within a week.', from: 'their payments' }), /^Written down as f2\.$/);
  assert.match(agency.writeDown({ action: 'fact', forget: 'f2' }), /^f2 is forgotten\.$/);
  assert.throws(() => agency.writeDown({ action: 'end', line: 'x', next: at(24) }), /Begin first/);
  assert.throws(() => agency.writeDown({ action: 'refund' }), /An action is one of/);
});

// ------------------------------------------------------------ what it is told

const seen = { creative: { plan: null, videos: [] }, launch: null, results: null, asks: [], networks: {} };
const come = async (more = {}) => agency.visit({ state: { ...seen, launch: { launch: readLaunch() }, ...more }, by });

test('a visit tells the money, each ad day by day, the notebook and what can be done, and how to work', async () => {
  setConversion({ kind: 'purchase', most: 40 }, { currency: 'EUR' });
  await approve({ day: 40 });
  testing(['dinner'], { question: 'Do they buy after the week?' });
  agency.writeDown({ action: 'fact', text: 'Seven of a hundred signups buy within a week.', from: 'the owner' });
  const text = await come();
  assert.ok(text.length <= 19_000, `${text.length}`);
  for (const said of [/^# How to run these ads/, /What counts is sales\. Their site tells TikTok of each one, wherever it comes from, and that was checked: a zero means that nobody did/, /The owner approved €300 in all until \d+ \w+ \(\d+ days left\), €40 at most on one day\./, /They would pay €40 at most for one\./, /Filming: \$0 spent of \$10, \$10 left\./, /dinner “Dinner” · on, €20 a day until \d+ \w+/, /In all: €38 · shown 4,000 · 25% stay 2 s, 6% 6 s · 70 clicks \(1\.8%\), €0\.54 each · 5 signups, €7\.60 each · 0 sales \(at €40 each, none by now happens 39% of the time\)/, /vows “Wedding Vows” · off since/, /Of those who sign up, 0% buy\./, /t1, since .* on dinner\. Do they buy after the week\?/, /f\d+ Seven of a hundred signups buy within a week\. \(the owner\)/, /turn_off \{"ads"/, /agency \{"action":"end"/]) assert.match(text, said);
  // Each day of an ad has its line, the newest last.
  assert.match(text, new RegExp(`\\d+ \\w+: €20 · 2,000 shown · 25% stay · 40 clicks · 3 signups · 0 sales\\n +\\d+ \\w+: €18 · 2,000 shown · 25% stay · 30 clicks · 2 signups · 0 sales`));
  assert.equal(agency.readBook().visits.length, 1);
  assert.doesNotMatch(text, /undefined|NaN|null/);

  assert.match(agency.writeDown({ action: 'end', line: 'He apagado Boda.', next: at(20) }), /The visit is over/);
  const later = await come();
  assert.match(later, /Your last visit, \d+ \w+ \d\d:\d\d: He apagado Boda\./);
  assert.equal((await agency.agencyState()).last.line, 'He apagado Boda.');
});

test('with TikTok down it is told with the last numbers there are, and that they are', async () => {
  await approve();
  await come();
  const kept = readDays();
  writeJson(file('results', 'days.json'), { ...kept, at: at(-3) });
  down = true;
  const text = await come();
  assert.match(text, /TikTok did not answer just now, so the numbers are the last ones read\./);
  assert.match(text, /dinner “Dinner”/);
});

test('with no budget the visit says that everything is asked, and with nothing run that nothing has', async () => {
  rmSync(file('launch'), { recursive: true, force: true });
  const text = await come({ launch: { launch: null } });
  assert.match(text, /No budget is approved: whatever costs money is asked to the owner/);
  assert.match(text, /Nothing has run yet\./);
  assert.doesNotMatch(text, /undefined|NaN|null/);
});

test('the review and the next scenes are told who decides, and what the notebook taught', async () => {
  const { renderPrompt } = await import('../server/tasks.mjs');
  const inputs = { url: 'https://acme.example/', market: 'United States', language: 'English' };
  writeJson(file('inputs.json'), inputs);
  const { taskOf } = await import('../server/tasks.mjs');
  assert.ok(taskOf('review-results'));
  const asked = () => renderPrompt('review-results', { inputs });
  assert.match(asked(), /You do not decide the winner, nor which ad is turned off/);
  assert.match(asked(), /the page does that, with its amount/);
  await approve();
  assert.match(asked(), /You run these ads by yourself, inside the budget the owner approved/);
  assert.doesNotMatch(asked(), /You do not decide|the page does that/);

  testing(['garage']);
  agency.writeDown({ action: 'close', test: 't1', result: '80 euros and no sale.', learned: 'A phone that rings sells nothing.', right: false });
  const next = renderPrompt('plan-creatives', { inputs, options: {} });
  assert.match(next, /What the tests before this one taught, the newest first:\n- Does a phone that rings sell\? A phone that rings sells nothing\./);
  assert.doesNotMatch(next, /No test has been run and reviewed yet/);
});

// ------------------------------------------------------------ when nobody comes

/** As if the budget had been approved some hours ago, and its agent had been here then, and never since. */
function away(hours, { came = true } = {}) {
  const budget = readJson(file('agency', 'budget.json'));
  writeJson(file('agency', 'budget.json'), { ...budget, approved_at: at(-hours - 1), changed_at: undefined });
  if (came) writeJson(file('agency', 'notebook.json'), { version: 1, next: 2, facts: [], tests: [], did: [], visits: [{ id: 'v1', at: at(-hours), by, ended_at: at(-hours), line: 'All well.', next: at(-hours + 2) }] });
}

test('an agent that is away a day: what only loses money goes off, and nothing else is touched', async () => {
  // Dinner brings signups, and Wedding Vows, on again, has spent what three of them cost and brought none.
  seedAds();
  const launch = readLaunch();
  Object.assign(launch.ads.vows, { state: 'running', off: false, off_at: undefined, ends_at: midnight(3) });
  writeJson(file('launch', 'launch.json'), launch);
  did = [['dinner', 2, 20, 40, 6], ['dinner', 1, 20, 30, 4], ['vows', 2, 40, 12, 0], ['vows', 1, 40, 12, 0]];
  await approve();
  await agency.readNumbers();

  away(20);
  assert.deepEqual(await careFor('default'), [], 'not yet: it may have been late for one day');
  away(30);
  calls = [];
  assert.deepEqual(await careFor('default'), ['vows']);
  assert.ok(calls.some((call) => /^smart_plus_pause/.test(call.action)), calls.map((call) => call.action).join());
  assert.deepEqual(spends(), [], 'nothing is turned on, nor given more');
  assert.deepEqual([standOf(readLaunch(), 'vows').standing, standOf(readLaunch(), 'dinner').standing], ['off', 'running']);
  const note = agency.readBook().did.at(-1);
  assert.deepEqual([note.what, note.by, note.kind, note.ad], ['Turned off “Wedding Vows”', 'OpenAdStudio', 'off', 'vows']);
  assert.match(note.why, /^Nobody has come to run these ads since \d+ \w+, and this one only lost money\.$/);
  assert.deepEqual(await careFor('default'), [], 'once');
});

test('with no budget, or one that was stopped, whoever has to come is the owner: nothing goes off by itself', async () => {
  did = [['dinner', 2, 90, 40, 0]];
  await agency.readNumbers();
  assert.deepEqual(await careFor('default'), []);
  await approve();
  away(60);
  await stopEverything({ by: 'owner' });
  calls = [];
  assert.deepEqual(await careFor('default'), []);
  assert.deepEqual(calls, []);
});

test('one that never came is waited for since the yes', async () => {
  did = [['dinner', 2, 130, 40, 0]];
  await approve();
  await agency.readNumbers();
  away(20, { came: false });
  assert.deepEqual(await careFor('default'), []);
  away(30, { came: false });
  assert.deepEqual(await careFor('default'), ['dinner']);
});

test('what its agent did itself is no news to it, and what came from outside meanwhile is', async () => {
  await approve();
  await agency.readNumbers();
  tookIn();
  const seen = () => readJson(file('agency', 'seen.json')).ads;
  assert.deepEqual([seen()['aaaaaa/dinner'].on, seen()['aaaaaa/dinner'].refused, seen()['aaaaaa/dinner'].spend], [true, false, 38]);
  const launch = readLaunch();
  Object.assign(launch.ads.dinner, { state: 'paused', off: true, off_at: at(0), refused: { at: at(0), why: 'It says free.' } });
  writeJson(file('launch', 'launch.json'), launch);
  tookIn({ ended: true });
  assert.deepEqual([seen()['aaaaaa/dinner'].on, seen()['aaaaaa/dinner'].refused], [false, false], 'it turned it off itself, and nobody told it that TikTok said no');
});
