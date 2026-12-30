// Improve, and what goes with it: what the brain says to do about the ads on TikTok, the one thing each row does, a
// video put beside the ads that run, and the bar with the owner's yes for what an agent asked. The page's own modules
// run over the least document they need. The call on each ad and every amount are given here as the server gives them:
// what is looked at is that the page says them, asks before anything spends, and approves the amount it showed.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

class Leaf {
  constructor(text = '') {
    this.data = text;
  }
  get textContent() {
    return this.data;
  }
}
/** An element as far as the page needs one: its children, its words, its classes and what a click on it does. */
class Element extends Leaf {
  constructor(tag) {
    super();
    Object.assign(this, { tagName: tag.toUpperCase(), childNodes: [], className: '', style: {}, dataset: {}, listeners: {}, disabled: false, isConnected: false });
    const names = () => this.className.split(/\s+/).filter(Boolean);
    this.classList = { contains: (name) => names().includes(name), add: (name) => (this.className += ` ${name}`), remove: (name) => (this.className = names().filter((one) => one !== name).join(' ')) };
  }
  setAttribute(name, value) {
    this[name] = value;
  }
  addEventListener(name, run) {
    this.listeners[name] = run;
  }
  append(...items) {
    this.childNodes.push(...items.map((item) => Object.assign(item instanceof Leaf ? item : new Leaf(String(item)), { inside: this })));
  }
  replaceWith(other) {
    const { childNodes } = this.inside;
    childNodes[childNodes.indexOf(this)] = Object.assign(other, { inside: this.inside });
  }
  get textContent() {
    return this.childNodes.map((child) => child.textContent).join('');
  }
  all(fits) {
    return this.childNodes.flatMap((child) => (child instanceof Element ? [...(fits(child) ? [child] : []), ...child.all(fits)] : []));
  }
  querySelector(selector) {
    return this.all((one) => one.classList.contains(selector.slice(1)))[0] ?? null;
  }
  scrollIntoView() {}
}
const nobody = () => null;
Object.assign(globalThis, {
  Node: Leaf,
  document: { createElement: (tag) => new Element(tag), createTextNode: (text) => new Leaf(text), querySelector: nobody, getElementById: nobody, addEventListener() {}, removeEventListener() {}, body: new Element('body'), documentElement: new Element('html') },
  location: { hash: '#improve', reload() {} },
  history: { pushState() {}, replaceState() {} },
  localStorage: { getItem: nobody, setItem() {} },
  window: { addEventListener() {}, scrollTo() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) },
  requestAnimationFrame: (run) => run(),
});
const sent = [];
/** What the server says next: by the path asked, else that there is no server. */
let answers = {};
globalThis.fetch = async (path, { method = 'GET', body } = {}) => {
  if (method !== 'GET') sent.push({ path, body: body ? JSON.parse(body) : null });
  const answer = answers[path];
  return answer ? { ok: true, status: 200, json: async () => structuredClone(answer) } : { ok: false, status: 503, json: async () => ({ error: 'No server in this test.' }) };
};

const core = await import('../web/core.js');
const { askBar } = await import('../web/parts.js');
const { create } = await import('../web/views/create.js');
const { home } = await import('../web/views/home.js');
const { improve } = await import('../web/views/improve.js');
const { launch } = await import('../web/views/launch.js');
const { state } = core;
let drawn = 0;
core.setRenderer(() => (drawn += 1), core.VIEWS);

const words = (one) => one.textContent.replace(/\s+/g, ' ').trim();
const having = (page, name) => page.all((one) => one.classList.contains(name));
const buttons = (page) => page.all((one) => ['BUTTON', 'A'].includes(one.tagName));
const named = (page, start) => buttons(page).find((one) => words(one).startsWith(start));
const boxOf = (page) => having(page, 'guide')[0];
const headOf = (page) => words(having(page, 'guide-head')[0]);
const rowOf = (page, name) => having(page, 'imp-row').find((one) => words(one).includes(name));
const black = (page) => buttons(page).filter((one) => one.classList.contains('primary')).map(words);

const at = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
const DAY = (hours) => core.fmtEnd(at(hours));
/** One ad: how it stands, what it did, and what the server calls it. */
const ad = (hook, label, standing, [spend, signups], call, more = {}) => ({ hook, label, standing, spend, signups, call, ...more });
const offer = (hook, days, amount, hours) => ({ hook, days, daily: 20, currency: 'EUR', amount, ends_at: at(hours) });
/** Six ads as the owner's: one that sells, one to turn off, one to wait for, one added since the numbers, two that are done. */
const ADS = () => [
  ad('old', 'The old one', 'over', [40, 2], { say: 'over', until: null, brings: 1 }, { on: offer('old', 2, 40, 48) }),
  ad('slow', 'Pick one', 'running', [27.4, 1], { say: 'off', until: null, brings: 0.7 }),
  ad('best', 'Dinner', 'running', [57.29, 15], { say: 'keep', until: null, brings: 5.2 }, { ends_at: at(200), more: offer('best', 3, 60, 272) }),
  ad('late', 'Wait', 'running', [12.1, 1], { say: 'wait', until: 19.62, brings: 1.7 }),
  ad('fresh', 'Mallorca', 'review', [], null),
  ad('shut', 'By hand', 'off', [14.2, 1], { say: 'paused', until: null, brings: 1.4 }, { on: offer('shut', 0, 21.4, 30) }),
];

/** The page's data with these ads on TikTok; `change(data)` makes another state of it. */
function data({ ads = ADS(), decision = {}, change = () => {} } = {}) {
  const ran = ads.filter((one) => one.call);
  const sum = (key) => ran.reduce((all, one) => all + (one[key] ?? 0), 0);
  const counted = ran.some((one) => one.signups !== null);
  const made = {
    id: 'l1', status: 'live', created_at: at(-98), live_since: at(-96), checked_at: at(0), plan_hash: 'p', account: { id: '7', name: 'Acme Ads', currency: 'EUR' }, campaign: { id: 'c' }, adgroup: { id: 'g', ends_at: at(60) }, videos: {},
    settings: { goal: 'signups', mode: 'ad', hooks: ads.map((one) => one.hook), daily_budget: 20, days: 3, countries: ['US'], landing_url: 'https://acme.example/' },
    ads: Object.fromEntries(ads.map((one) => [one.hook, { id: `ad-${one.hook}`, campaign_id: `c-${one.hook}`, adgroup_id: `g-${one.hook}`, daily_budget: 20, days: 4, ends_at: one.ends_at ?? at(60), label: one.label, own_video: true, state: 'running' }])),
  };
  const video = { kind: 'acted', hook: 'vows', say: 'You said yes to all of it?', show: 'Wedding Vows', name: 'Wedding Vows', seconds: 17, current: true, version_hash: 'v', plan_hash: 'q', made_at: at(-1), shots: [], check: [] };
  const all = {
    serves: 99,
    asks: [],
    businesses: [{ id: 'default', name: 'Acme', open: true }],
    connections: { engine: 'claude', engines: [{ id: 'claude', name: 'Claude Code', installed: true, connected: true, logged_in: true }], fal: { connected: true, method: 'oauth', verified: true, status: 'ready' }, upload_post: { connected: true, method: 'oauth', plan: 'Advanced', tiktok_ad_accounts: 1 } },
    workspace: { inputs: { url: 'https://acme.example/', market: 'United States', language: 'English' }, business: { name: 'Acme', offer: {}, audience: [], angles: [], proof: [], voice: {}, gaps: [] }, competitors: [{ id: 'rival', name: 'Rival', url: 'https://rival.example/', status: 'confirmed' }], ads: [{ id: 'rival-1', competitor_id: 'rival', advertiser: 'Rival', source: 'tiktok_top_ads', platforms: ['tiktok'], format: 'skit', media_type: 'video', winner_signal: { level: 'strong' }, hook: { text: 'Their line.' }, structure: [], on_screen_text: [] }], patterns: { patterns: [{ id: 'calm', name: 'Calm', skeleton: [], seen_in: ['rival-1'] }], hypotheses: [{ statement: 'x', pattern_id: 'calm', priority: 'high' }], coverage: [], gaps: [] }, tests: [{ statement: 'x', pattern_id: 'calm', priority: 'high', ad_id: 'rival-1' }] },
    creative: {
      tools: { ok: true }, footage: [], problems: [], warnings: [], checks: [], faces: [], cast: null, samples: {}, production: null, listener: 'ready', film_price: 0.16,
      plan: { kind: 'acted', version: 3, language: 'en', test: { statement: 'x', pattern_id: null }, beats: [], notes: [], needs: [], caption: '', landing_url: 'https://acme.example/', presenter: null, music: null, hooks: [{ id: 'vows', name: 'Wedding Vows', show: 'Wedding Vows', say: video.say, idea: 'A wedding.', seconds: 15, place: 'A garden.', people: [], lines: [] }] },
      videos: [video], drafts: { vows: { current: true, sketch: true, silent: [] } }, films: { vows: { filmed: true, usd: 2.4 } }, estimate: { usd: 0, shared: { usd: 0, lines: [] }, adds: {}, one_usd: {}, one_pieces: {} }, paid: { total_usd: 0, versions: {} },
    },
    chat: { messages: [], reactions: [] },
    judge: { scores: [], versions: [], pairs: [], ranking: [], best: null, for_the_planner: [], to_record: [], waiting: 0, last: null },
    launch: {
      videos: [], plan: null, launch: made, stale: false, waiting: [], limits: { minDaily: 20, maxDaily: 2000, minDays: 2, maxDays: 30, days: 7, goal: 'traffic', languages: [], goals: ['clicks', 'signups'] },
      ads: Object.fromEntries(ads.map((one) => [one.hook, { standing: one.standing, ahead: 20, daily: 20, ends_at: one.ends_at ?? at(60), on: one.on ?? null, more: one.more ?? null }])), all: null, add: {},
    },
    results: {
      results: {
        launch_id: 'l1', fetched_at: at(0), currency: 'EUR', verdict: { status: 'clear', winner: 'best' },
        rows: ran.map((one) => ({ hook: one.hook, label: one.label, say: `${one.label} says`, state: 'running', spend: one.spend, impressions: one.spend * 100, clicks: 30, hold_2s: 0.219, signups: one.signups, signups_tiktok: one.signups, cost_per_signup: one.signups ? one.spend / one.signups : null })),
        totals: { spend: sum('spend'), impressions: sum('spend') * 100, clicks: 150, signups: counted ? sum('signups') : null, cost_per_signup: sum('signups') ? sum('spend') / sum('signups') : null },
      },
      decision: { best: 'best', each: 3.82, off: ['slow'], saves: 44.6, more: null, rows: Object.fromEntries(ran.map((one) => [one.hook, one.call])), ...decision },
      review: null, review_stale: false, limits: { minImpressions: 1000, minClicks: 30, minSignups: 10 },
    },
    watch: { usd: 0.05, most: {}, versions: [], waiting: 0 }, formats: [], fields: { yellow: '#FFD60A' }, field: 'yellow', runs: [], active_run: null, panel: { job: null, last: null },
  };
  /** The video of Create is no ad yet, and can go beside the others for this. */
  const waiting = (add = offer('vows', 2, 40, 48)) => {
    all.launch.videos.push({ kind: 'acted', hook: 'vows', say: video.say, show: video.show, seconds: 17 });
    all.launch.waiting = ['vows'];
    if (add) all.launch.add = { vows: add };
  };
  change(all, { waiting });
  return all;
}
function open(options) {
  for (const key of Object.keys(state.forms)) delete state.forms[key];
  Object.assign(state.forms, { drafts_asked: 'x', judge_asked: 'x' });
  state.data = data(options);
  return improve();
}
/** Presses a button and says everything it asked the server for. */
async function press(button) {
  sent.length = 0;
  assert.ok(button, 'there is such a button');
  assert.equal(button.disabled, false, words(button));
  await button.listeners.click({ preventDefault() {}, stopPropagation() {}, target: button });
  return sent;
}
/** The ads without the one to turn off, so nothing is to be done about them. */
const settled = () => ADS().filter((one) => one.hook !== 'slow');

beforeEach(() => {
  state.busy.clear();
  answers = {};
  drawn = 0;
});

test('it says which ad is the owner’s and what to turn off, and one press does it with no question', async () => {
  const page = open();
  assert.equal(headOf(page), 'Dinner is your ad. I would turn off Pick one.');
  assert.match(words(boxOf(page)), /15 signups at €3\.82 each\. The others pay €18\.74\./);
  assert.match(words(boxOf(page)), /Turn off Pick one\. €27\.40 spent, 1 signup\./);
  assert.match(words(boxOf(page)), /Saves about €45\./);
  assert.deepEqual(black(page), ['Turn off Pick one'], 'one black button on the whole page');
  assert.deepEqual(await press(named(boxOf(page), 'Turn off Pick one')), [{ path: '/api/launch/ad/off', body: { hooks: ['slow'] } }]);
  // Two at once, named in the order the server gave them.
  const two = open({ decision: { off: ['late', 'slow'], saves: 0 } });
  assert.equal(headOf(two), 'Dinner is your ad. I would turn off two.');
  assert.doesNotMatch(words(boxOf(two)), /Saves/, 'nothing is left to save');
  assert.deepEqual((await press(named(boxOf(two), 'Turn off Wait and Pick one')))[0].body, { hooks: ['late', 'slow'] });
});

test('after turning one off the page has what the server answered, without asking for more', async () => {
  const page = open();
  const after = data();
  after.launch.ads.slow.standing = 'off';
  Object.assign(after.results.decision, { off: [], rows: { ...after.results.decision.rows, slow: { say: 'paused', until: null, brings: 0.7 } } });
  answers['/api/launch/ad/off'] = { launch: after.launch, results: after.results };
  await press(named(boxOf(page), 'Turn off'));
  assert.equal(state.toast.text, 'Pick one is off.');
  assert.equal(headOf(improve()), 'Dinner is your ad. Nothing to change now.');
  assert.match(words(rowOf(improve(), 'Pick one')), /Off/);
});

test('a row an ad, the best first, each with one thing to do and what it says of it', () => {
  const page = open();
  assert.deepEqual(having(page, 'imp-row').map((row) => words(having(row, 'imp-name')[0])), ['DinnerKeep', 'WaitWait until €20', 'Pick oneTurn off', 'MallorcaIn review', 'By handOff', 'The old oneEnded']);
  assert.match(words(having(page, 'imp-totals')[0]), /^€150\.99 spent · 150 clicks · 20 signups · €7\.55 each$/);
  assert.match(words(having(page, 'imp-cols')[0]), /A day’s €20 brings\s*Clicks\s*Signups\s*Each\s*Spent/);
  const links = having(page, 'imp-row').map((row) => having(row, 'imp-move')[0].all((one) => one.tagName === 'BUTTON').map(words));
  assert.deepEqual(links, [['More days'], ['Turn off'], ['Turn off'], ['Turn off'], ['Turn on again'], []], 'one that ended had its days: only the best is given more');
  assert.match(words(rowOf(page, 'Dinner')), new RegExp(`until ${DAY(200)} · 5,729 views · 21\\.9 % stayed · 30 clicks`), 'the clicks are said here too, for a page with no room for their column');
  assert.match(words(rowOf(page, 'Mallorca')), /0 clicks0 signups.*€0\.00/, 'added since the numbers: it is there, with nothing spent');
  assert.match(words(rowOf(page, 'Dinner')), /5\.230 clicks15 signups€3\.82 each€57\.29 spent/, 'read out, each number says what it is');
  assert.match(words(rowOf(open({ ads: ADS().map((one) => (one.hook === 'slow' ? { ...one, spend: 0.01 } : one)) }), 'Pick one')), /· 1 view · 21\.9 % stayed · 30 clicks/);
});

test('from a row, turning off acts at once and anything that spends asks first with its amount', async () => {
  const page = open();
  assert.deepEqual(await press(named(rowOf(page, 'Mallorca'), 'Turn off')), [{ path: '/api/launch/ad/off', body: { hooks: ['fresh'] } }]);
  // More days: a question under its row, and no other.
  open();
  assert.deepEqual(await press(named(rowOf(improve(), 'Dinner'), 'More days')), [], 'nothing is asked of the server yet');
  const asked = improve();
  assert.equal(having(asked, 'ask').length, 1);
  assert.match(words(rowOf(asked, 'Dinner')), new RegExp(`Give Dinner 3 more days\\?TikTok can spend up to €60 more from Acme Ads: €20 a day until ${DAY(272)}\\.`));
  assert.deepEqual(await press(named(asked, 'Yes, spend up to €60')), [{ path: '/api/launch/ad/on', body: { hook: 'best', days: 3, approved: 60, ends_at: state.data.launch.ads.best.more.ends_at } }], 'with the day it was said to end: the same yes from another tab buys nothing more');
  assert.equal(having(improve(), 'ask').length, 0, 'answered');
  // On again as it was: the days it had left, at what that comes to.
  open();
  await press(named(rowOf(improve(), 'By hand'), 'Turn on again'));
  assert.deepEqual((await press(named(improve(), 'Yes, spend up to €21.40')))[0].body, { hook: 'shut', days: 0, approved: 21.4, ends_at: state.data.launch.ads.shut.on.ends_at });
  // A no closes it and asks for nothing.
  open();
  await press(named(rowOf(improve(), 'By hand'), 'Turn on again'));
  assert.deepEqual(await press(named(improve(), 'Not now')), []);
  assert.equal(having(improve(), 'ask').length, 0);
});

test('with nothing to change it says when it will know, and writes the next scenes for nothing', async () => {
  const page = open({ ads: settled(), decision: { off: [], saves: 0 } });
  assert.equal(headOf(page), 'Dinner is your ad. Nothing to change now.');
  assert.match(words(boxOf(page)), /Wait: too early, I decide at €20 spent\./);
  assert.deepEqual(black(page), ['Write the next scenes · free']);
  assert.deepEqual((await press(named(boxOf(page), 'Write the next scenes')))[0].body, { task: 'plan-creatives', from: 'formats' });
});

test('the best one ending soon, over or off: its days are offered first, with what they cost at most', async () => {
  const soon = open({ ads: settled().map((one) => (one.hook === 'best' ? { ...one, ends_at: at(30) } : one)), decision: { off: [], saves: 0, more: 'best' } });
  assert.equal(headOf(soon), `Dinner is your ad, and it ends ${DAY(30)}.`);
  await press(named(boxOf(soon), 'Give it 3 more days · €60 at most'));
  const asked = boxOf(improve());
  assert.ok(named(asked, 'Yes, spend up to €60') && !named(asked, 'Give it'), 'the question takes the place of the buttons');
  assert.deepEqual((await press(named(asked, 'Yes')))[0].body, { hook: 'best', days: 3, approved: 60, ends_at: state.data.launch.ads.best.more.ends_at });
  const ended = (standing) => open({ ads: ADS().map((one) => (one.hook === 'best' ? { ...one, standing, call: { ...one.call, say: standing === 'over' ? 'over' : 'paused' }, more: null, on: offer('best', 3, 60, 72) } : { ...one, standing: 'over', call: { say: 'over', until: null, brings: 1 } })), decision: { off: [], saves: 0, more: 'best' } });
  assert.equal(headOf(ended('over')), 'Your ads are over. Dinner was the best.');
  assert.ok(named(boxOf(improve()), 'Turn Dinner on again · €60 at most'));
  assert.equal(headOf(ended('off')), 'Your ads are off. Dinner was the best.');
});

test('no signup anywhere, nothing shown yet, no money, and one TikTok refused', () => {
  const none = settled().map((one) => (one.call ? { ...one, signups: 0, call: { say: one.standing === 'running' ? 'wait' : one.call.say, until: 30, brings: 0 } } : one));
  const page = open({ ads: none, decision: { best: null, each: null, off: [], saves: 0 } });
  assert.equal(headOf(page), 'No signups yet. Give them time.');
  assert.match(words(boxOf(page)), /(Dinner|Wait): too early, I decide at €30 spent\./);
  const off = open({ ads: ADS().map((one) => (one.call ? { ...one, signups: 0 } : one)), decision: { best: null, each: null } });
  assert.equal(headOf(off), 'No signups yet. I would turn off Pick one.');
  assert.match(words(boxOf(off)), /€27\.40 spent, no signup\./);
  const unseen = open({ ads: ['a', 'b'].map((id) => ad(id, id.toUpperCase(), 'review', [0, 0], { say: 'new', until: null, brings: null })), decision: { best: null, each: null, off: [], saves: 0 } });
  assert.equal(headOf(unseen), 'Your ads have not been shown yet.');
  const broke = open({ ads: ADS().map((one) => (one.hook === 'best' ? { ...one, standing: 'broke', call: { say: 'problem', until: null, brings: 5 } } : one)) });
  assert.equal(headOf(broke), 'Your ad account has no money.');
  assert.ok(named(boxOf(broke), 'Open TikTok Ads Manager').href.startsWith('https://ads.tiktok.com/'));
  // Where none of them is on, no page says that they run; they can still be paused, for the ones TikTok may start by itself.
  const still = () => assert.ok(!/Live|Running since/.test(words(launch())) && !/Live/.test(words(home())) && named(launch(), 'Pause the ads'));
  open({ ads: ADS().map((one) => ({ ...one, standing: one.standing === 'over' ? 'over' : 'broke', call: { say: 'problem', until: null, brings: 5 } })) });
  still();
  assert.match(words(launch()), /Your ads are not running ?5 ads need a look\./);
  assert.match(words(home()), /€150\.99 spent ?Pause the ads/);
  // Why, as TikTok says it, and where to see it. The only ad there was is not one that brought nothing: it never ran.
  const refused = (ads, note) => open({ ads, decision: { best: null, each: null, off: [], saves: 0 }, change: (all) => (all.launch.launch.ads.fresh.note = note) });
  const no = refused(settled().map((one) => (one.hook === 'fresh' ? { ...one, standing: 'rejected' } : one)), 'The page is not in the language of the ad');
  assert.match(words(boxOf(no)), /TikTok did not accept Mallorca: The page is not in the language of the ad\. See it in TikTok Ads Manager/);
  assert.ok(named(boxOf(no), 'See it in TikTok Ads Manager').href.includes('aadvid=7'));
  const only = refused([ad('fresh', 'Mallorca', 'rejected', [0, 0], { say: 'problem', until: null, brings: null })], 'TikTok rejected this ad. Open it in TikTok Ads Manager to see why.');
  assert.equal(headOf(only), 'Your ad is not running.');
  assert.match(words(boxOf(only)), /TikTok did not accept Mallorca\. See it/, 'without a reason of its own, only that');
  assert.equal(core.nextAction().title, 'TikTok did not accept your ad');
  still();
  assert.match(words(launch()), /Your ad is not running ?1 ad needs a look\./);
});

test('a video that is made joins the ads from Improve, Launch and Create, with the same question', async () => {
  const made = { ads: settled(), decision: { off: [], saves: 0 }, change: (all, { waiting }) => waiting() };
  const run = [{ path: '/api/runs', body: { task: 'add-ad', add: { hook: 'vows', days: 2, daily: 20, approved: 40 } } }];
  for (const [draw, box] of [[improve, (page) => boxOf(page)], [launch, (page) => page], [create, (page) => boxOf(page)]]) {
    open(made);
    assert.deepEqual(await press(named(box(draw()), 'Add Wedding Vows · €40 at most')), []);
    const page = draw();
    assert.match(words(having(page, 'ask')[0]), new RegExp(`Add Wedding Vows to your ads\\?TikTok can spend up to €40 from Acme Ads: €20 a day until ${DAY(48)}\\. Turn it off any time\\.`));
    assert.deepEqual(await press(named(page, 'Yes, spend up to €40')), run);
    state.busy.clear();
  }
  assert.equal(headOf(open(made)), 'Dinner is your ad. Wedding Vows can join it.');
  assert.doesNotMatch(words(boxOf(improve())), /ready/, 'its name is on the button already');
  assert.doesNotMatch(words(launch()), /Next/, 'the one Next is in the menu, on Improve');
  assert.match(words(boxOf(open({ change: made.change }))), /Add Wedding Vows\. It is filmed and ready\. €40 at most for two days\./);
  // While something else runs it cannot go up, and the button says why.
  const busy = open({ ...made, change: (all, tools) => (made.change(all, tools), (all.active_run = { id: 'r', task: 'judge-creatives', status: 'running', started_at: at(0) })) });
  assert.equal(named(boxOf(busy), 'Add Wedding Vows').disabled, true);
  // Of ads that look for clicks there is no such offer: Create leads to Launch, as before.
  open({ ...made, change: (all, { waiting }) => waiting(null) });
  assert.ok(named(boxOf(create()), 'Go to Launch') && !named(launch(), 'Add Wedding Vows'));
  assert.equal(headOf(improve()), 'Dinner is your ad. Nothing to change now.');
});

test('while a video is being added, and when that fails, the page says so', () => {
  const adding = open({ change: (all, { waiting }) => (waiting(), (all.active_run = { id: 'r', task: 'add-ad', status: 'running', started_at: at(0) })) });
  assert.match(headOf(adding), /I am putting your new video on TikTok\./);
  assert.equal(core.TASKS['add-ad'].view, 'launch');
  assert.equal(core.adSteps().find((step) => step.running)?.view, 'launch');
  const failed = open({ ads: settled(), decision: { off: [], saves: 0 }, change: (all, { waiting }) => (waiting(), (all.runs = [{ id: 'r', task: 'add-ad', status: 'failed', started_at: at(-1), finished_at: at(0), error: 'TikTok refused the video.' }])) });
  assert.match(words(boxOf(failed)), /The last try did not finish\. TikTok refused the video\. What is already on TikTok is not made twice\./);
  assert.ok(named(boxOf(failed), 'Add Wedding Vows'), 'and it can be tried again from there');
});

test('signups are typed by hand only when TikTok does not count them', async () => {
  assert.equal(open().all((one) => one.tagName === 'INPUT').length, 0);
  const uncounted = (rows) => rows.forEach((row) => (delete row.signups_tiktok, Object.assign(row, { signups: null, cost_per_signup: null })));
  const page = open({ ads: settled(), decision: { best: null, each: null, off: [], saves: 0 }, change: (all) => uncounted(all.results.results.rows) });
  assert.equal(headOf(page), 'Which ad brings signups?');
  const input = rowOf(page, 'Dinner').all((one) => one.tagName === 'INPUT')[0];
  assert.equal(named(boxOf(page), 'Save signups').disabled, true, 'nothing typed yet');
  input.listeners.input({ target: { value: '15x' } });
  const [asked] = await press(named(boxOf(improve()), 'Save signups'));
  assert.equal(asked.path, '/api/results/signups');
  assert.equal(JSON.stringify(asked.body).includes('"best":"15"'), true);
});

test('an ad nobody counts beside others TikTok counts is asked about by its name, there and on the other pages', async () => {
  const one = (all) => all.results.results.rows.filter((row) => row.hook === 'late').forEach((row) => (delete row.signups_tiktok, Object.assign(row, { signups: null, cost_per_signup: null })));
  const page = open({ ads: settled(), decision: { off: [], saves: 0 }, change: one });
  assert.equal(headOf(page), 'How many signups does Wait bring?');
  assert.deepEqual(black(page), ['Save signups']);
  const [field, ...more] = page.all((el) => el.tagName === 'INPUT');
  assert.deepEqual([field['aria-label'], more.length], ['Signups of Wait', 0], 'only where nobody counts');
  assert.equal(core.nextAction().title, 'How many signups does Wait bring?');
  // Off, it spends nothing: there is nothing to know.
  const off = open({ ads: settled().map((ad) => (ad.hook === 'late' ? { ...ad, standing: 'off', call: { ...ad.call, say: 'paused' } } : ad)), decision: { off: [], saves: 0 }, change: one });
  assert.equal(headOf(off), 'Dinner is your ad. Nothing to change now.');
});

test('what the review learned stays under the ads, short, and the next scenes start from the idea it would follow', async () => {
  const review = { generated_at: at(0), headline: 'Dinner wins.', learned: ['One.', 'Two.', 'Three.', 'Four.'], next: { kind: 'new_scenes', what: 'Two more dinners.', pattern_id: 'calm', scenes: [{ situation: 'A wedding.', first_line: 'You said yes?' }], openings: [] } };
  const quietly = { ads: settled(), decision: { off: [], saves: 0 } };
  const page = open({ ...quietly, change: (all) => (all.results.review = review) });
  const notes = having(page, 'imp-note').map(words);
  assert.deepEqual(notes, ['What we learnedOne.Two.Three.', 'What I would film nextA wedding. “You said yes?”']);
  assert.equal(named(boxOf(page), 'Review'), undefined, 'it is of these numbers');
  assert.equal((await press(named(boxOf(page), 'Write the next scenes')))[0].body.pattern_id, 'calm');
  // While the button at the top is about something else, the ideas have a way of their own.
  const waits = open({ ...quietly, change: (all) => ((all.results.review = review), all.creative.plan.hooks.push({ ...all.creative.plan.hooks[0], id: 'beach', name: 'The beach' })) });
  assert.deepEqual(black(waits), ['Choose the next one to film']);
  assert.equal((await press(named(waits, 'Write these · free')))[0].body.pattern_id, 'calm');
  const old = open({ ...quietly, change: (all) => Object.assign(all.results, { review, review_stale: true }) });
  assert.deepEqual((await press(named(boxOf(old), 'Review them again · free')))[0].body, { task: 'review-results' });
  const working = open({ ...quietly, change: (all) => (all.active_run = { id: 'r', task: 'review-results', status: 'running', started_at: at(0) }) });
  assert.match(headOf(working), /I am reading your numbers\./);
});

test('the numbers of the launch before are not those of one that was never turned on', () => {
  const page = open({ change: (all) => Object.assign(all.launch.launch, { id: 'l2', status: 'paused', live_since: null }) });
  assert.equal(headOf(page), 'Your new ads are not on yet.');
  assert.ok(named(boxOf(page), 'Go to Launch') && !named(page, 'Turn off'));
});

test('every other page has the same next step as the box, and money is asked for on Improve', () => {
  const next = (options) => {
    open(options);
    const { title, line, view, button } = core.nextAction();
    return [title, line, view, button.label];
  };
  assert.deepEqual(next(), ['Turn off Pick one', 'It costs too much for what it brings. Saves about €45.', 'improve', 'See why']);
  // Nothing waits for a review or a second opinion: one that failed does not hide what the ads need. With nothing to do about them it is said.
  const failed = { id: 'r', task: 'review-results', status: 'failed', started_at: at(-1), finished_at: at(0), error: 'The run finished but did not write results/review.json.' };
  for (const task of ['review-results', 'judge-creatives']) assert.equal(next({ change: (all) => (all.runs = [{ ...failed, task }]) })[0], 'Turn off Pick one', task);
  assert.equal(next({ change: (all) => (all.runs = [{ ...failed, task: 'add-ad' }]) })[0], 'The ad was not added', 'what may have left something on TikTok comes first');
  // Money going out badly comes before a scene to film: the rail and the box say the same.
  const toFilm = (all) => (all.creative.videos = []);
  assert.equal(next({ change: toFilm })[0], 'Turn off Pick one');
  const quietly = { ads: settled(), decision: { off: [], saves: 0 } };
  assert.equal(next({ ...quietly, change: toFilm })[2], 'create');
  assert.equal(next({ ...quietly, change: (all) => (all.runs = [failed]) })[0], 'Review did not finish');
  assert.match(words(boxOf(improve())), /I could not review them\. Claude Code ended without an answer\. Try again, it is free\./);
  assert.deepEqual(next(quietly).slice(0, 2), ['Dinner is your best ad', 'Wait: too early, I decide at €20 spent.']);
  assert.deepEqual(next({ ...quietly, decision: { off: [], saves: 0, more: 'best' } })[0], 'Give Dinner more days');
  assert.deepEqual(next({ ...quietly, change: (all, { waiting }) => waiting() }).slice(0, 2), ['Wedding Vows is ready', 'Add it to your ads: €40 at most.']);
});

test('with every ad paused its page, Home and Launch go on from the best one, and a new video goes beside them', () => {
  // A new video, or none: the launch is of other videos than the ones on the page (server/launch.mjs launchStale).
  const paused = (tools = () => {}) => ({
    ads: ADS().map((one) => (one.standing === 'running' ? { ...one, standing: 'off', more: null, on: offer(one.hook, 0, 60, 60) } : one)),
    decision: { off: [], saves: 0, more: 'best' },
    change: (all, more) => {
      Object.assign(all.launch.launch, { status: 'paused' });
      Object.assign(all.launch, { stale: true, all: { hooks: ['best', 'slow'], days: 0, daily: 40, currency: 'EUR', amount: 120, ends_at: at(60) } });
      tools(all, more);
    },
  });
  for (const state_ of [paused((all, { waiting }) => waiting()), paused()]) {
    open(state_);
    const next = core.nextAction();
    assert.deepEqual([next.title, next.line, next.view], ['Turn Dinner on again', 'It is your best ad. 15 signups at €3.82 each.', 'improve']);
    const page = launch();
    assert.match(words(page), /6 ads ready, paused/);
    assert.ok(named(page, 'Turn on again…') && !/Set the budget|Make the videos first/.test(words(page)));
    assert.match(words(home()), /Launch6 ads€150\.99 spent/, 'what was spent, for nothing more is');
  }
  open(paused((all, { waiting }) => waiting()));
  assert.ok(named(launch(), 'Add Wedding Vows · €40 at most') && named(boxOf(create()), 'Add Wedding Vows · €40 at most'));
  // Of ads that look for clicks a new video starts a campaign of its own, as before, with the paused ones under its form.
  open(paused((all, { waiting }) => waiting(null)));
  assert.match(words(launch()), /Your earlier ads/);
});

test('with every ad over nothing is live, whatever the launch still says', () => {
  open({ ads: ADS().map((one) => ({ ...one, standing: 'over', ends_at: at(-2), more: null, on: null, call: one.call && { ...one.call, say: 'over' } })), decision: { off: [], saves: 0 }, change: (all) => (all.launch.launch.adgroup.ends_at = at(-3)) });
  const page = launch();
  assert.match(words(page), new RegExp(`Ended ?This test ended ${DAY(-2)}`));
  assert.ok(named(page, 'Run it again') && !named(page, 'Pause the ads'));
  assert.doesNotMatch(words(page), /Live|A day€/);
  assert.equal(core.stepStatus(core.adSteps().find((step) => step.view === 'launch')).word, 'Ended');
  assert.doesNotMatch(words(home()), /Pause the ads|Live/);
});

test('a scene that is filmed and only lacks its finish is said to be, and that it is free', async () => {
  const cut = (all) => (all.creative.videos = []);
  const page = open({ ads: settled(), decision: { off: [], saves: 0 }, change: cut });
  assert.equal(headOf(page), 'Dinner is your ad. Wedding Vows is filmed, and finishing it is free.');
  assert.deepEqual(black(page), ['Finish Wedding Vows…']);
  assert.deepEqual(await press(named(page, 'Finish Wedding Vows…')), [], 'it leads to Create, where it is seen first');
  assert.deepEqual([core.nextAction().title, core.nextAction().view], ['Wedding Vows is filmed', 'create']);
  assert.match(words(launch()), /NextCreateWedding Vows is filmed\. Finishing it is free\.Finish the video…/, 'the strip has no title: its line says which one');
  // With another video of the plan made, and an ad already, it is the same.
  state.data.creative.plan.hooks.push({ ...state.data.creative.plan.hooks[0], id: 'best', name: 'Dinner' });
  state.data.creative.videos = [{ kind: 'acted', hook: 'best', say: 'You deleted TikTok?', seconds: 17, current: true, version_hash: 'd', plan_hash: 'p', made_at: at(-99), shots: [], check: [] }];
  assert.deepEqual([core.nextAction().title, core.nextAction().line, core.nextAction().view], ['Wedding Vows is filmed', 'Finishing it is free.', 'create']);
  // With something more pressing it is the second thing.
  const two = open({ change: cut });
  assert.match(words(boxOf(two)), /Turn off Pick one\..*Finish Wedding Vows\. It is filmed, and finishing it is free\./);
  assert.deepEqual([black(two), Boolean(named(boxOf(two), 'Finish Wedding Vows…'))], [['Turn off Pick one'], true]);
});

test('what it may come to is said as it is: ads that end on different days, a shared budget, one turned off', async () => {
  const off = (all) => Object.assign(all.launch.launch, { status: 'paused' });
  const ask = () => having(launch(), 'ask')[0];
  open({ change: (all) => (off(all), (all.launch.ads.late.ends_at = at(-1)), (all.launch.all = { hooks: ['best', 'slow'], days: 0, daily: 40, currency: 'EUR', amount: 220, ends_at: at(200) })) });
  state.forms.launch_confirm = 'start';
  assert.match(words(ask()), new RegExp(`up to €220 from Acme Ads in all; the last one ends ${DAY(200)}\\. Pause any time`), 'no amount a day until the last day: the others end before');
  // Beside another ad of its group nothing is added, and nothing is asked as if it were.
  open({ change: (all) => {
    all.launch.launch.ads.shut.adgroup_id = 'g-best';
    all.launch.ads.shut.on = { ...offer('shut', 0, 0, 200) };
  } });
  await press(named(rowOf(improve(), 'By hand'), 'Turn on again'));
  assert.match(words(rowOf(improve(), 'By hand')), /Turn By hand on again\?It shares Dinner’s €20 a day: nothing more is spent\.Yes, turn it on/);
  assert.deepEqual((await press(named(improve(), 'Yes, turn it on')))[0].body, { hook: 'shut', days: 0, approved: 0, ends_at: state.data.launch.ads.shut.on.ends_at });
  // Six budgets were set, and four ads are on: what is spent and what those four have left.
  open();
  assert.match(words(having(launch(), 'lc-figures')[0]), /Spent€150\.99of €230\.99/);
  // Two that share a budget have it once, for the days it has left.
  state.data.launch.launch.ads.late.adgroup_id = 'g-slow';
  Object.assign(state.data.launch.ads.late, { ahead: 0 });
  Object.assign(state.data.launch.ads.slow, { ahead: 0 });
  assert.match(words(having(launch(), 'lc-figures')[0]), /of €250\.99/);
});

test('when an ad starts is said by its hour, and by its day when that is further', () => {
  const midnight = new Date();
  midnight.setHours(24, 0, 0, 0);
  const starts = (when) => words(rowOf(open({ ads: ADS().map((one) => (one.hook === 'fresh' ? { ...one, standing: 'scheduled' } : one)), change: (all) => (all.launch.launch.ads.fresh.starts_at = when) }), 'Mallorca'));
  assert.match(starts(midnight.toISOString()), /Starts at midnight/);
  assert.match(starts(at(60)), new RegExp(`Starts ${DAY(60)}`));
  assert.match(starts(undefined), /Starts soon/);
});

const ASK = { id: 'k1', what: 'turn_on', by: 'Codex', title: 'Turn on Dinner', line: '€20 a day for 3 days, until 27 Dec.', amount: 60, currency: 'EUR', yes: 'Yes, spend up to €60', asked_at: at(0), expires_at: at(0.5) };

test('what an agent asked for waits on top with its amount, and the answer carries the one that was read', async () => {
  open();
  assert.equal(askBar(), null);
  state.data.asks = [ASK, { ...ASK, id: 'k2', title: 'Film The bench' }, { ...ASK, id: 'k3' }];
  const bar = askBar();
  assert.match(words(bar), /^Codex asksTurn on Dinner\?€20 a day for 3 days, until 27 Dec\.Yes, spend up to €60No/);
  assert.equal(having(bar, 'askbar-in').length, 2, 'the third one comes when one of these is answered');
  answers = { '/api/asks/k1': { done: true, text: 'Dinner is on.' }, '/api/state': data() };
  assert.deepEqual(await press(named(bar, 'Yes, spend up to €60')), [{ path: '/api/asks/k1', body: { approve: true, amount: 60, via: 'page' } }]);
  assert.equal(askBar(), null, 'answered: the page shows what there is now');
  assert.equal(state.toast.text, 'Dinner is on.');
  // Its price moved meanwhile: nothing was done, and the new question takes its place.
  state.data.asks = [ASK];
  answers = { '/api/asks/k1': { done: false, text: 'The amount changed since: it is €80 now. Nothing was done.' }, '/api/state': { ...data(), asks: [{ ...ASK, id: 'k4', amount: 80, yes: 'Yes, spend up to €80' }] } };
  await press(named(askBar(), 'Yes'));
  assert.ok(state.toast.bad && named(askBar(), 'Yes, spend up to €80'));
  assert.deepEqual(await press(named(askBar(), 'No')), [{ path: '/api/asks/k4', body: { approve: false } }]);
});

test('a question takes no press before it could be read, nor the second half of a double click', () => {
  const click = (button, how) => {
    sent.length = 0;
    state.busy.clear();
    button.listeners.click({ preventDefault() {}, ...how });
    return sent.length;
  };
  const after = (ms) => ({ timeStamp: performance.now() + ms });
  open();
  state.data.asks = [ASK, { ...ASK, id: 'k2', title: 'Film The bench' }];
  const answer = (word) => named(askBar(), word);
  assert.deepEqual([click(answer('Yes'), after(0)), click(answer('No'), after(0)), click(answer('Yes'), { ...after(1000), detail: 2 })], [0, 0, 0]);
  assert.equal(click(answer('Yes'), { ...after(1000), detail: 1 }), 1);
  // Answered, the next one moves up to where the finger was: its own second starts then.
  state.data.asks = state.data.asks.slice(1);
  assert.deepEqual([click(answer('Yes'), after(0)), click(answer('Yes'), after(1000))], [0, 1]);
  // The one that opens where its button was, the same.
  named(rowOf(improve(), 'Dinner'), 'More days').listeners.click({ preventDefault() {} });
  const yes = named(improve(), 'Yes, spend up to €60');
  assert.deepEqual([click(yes, after(0)), click(yes, { ...after(500), detail: 2 }), click(yes, after(500))], [0, 0, 1]);
});

test('Escape closes a question, and one that is open is not closed by what was asked before it', async () => {
  open();
  const more = () => named(rowOf(improve(), 'Dinner'), 'More days');
  await press(more());
  having(improve(), 'ask')[0].listeners.keydown({ key: 'Escape' });
  assert.equal(having(improve(), 'ask').length, 0);
  // Opened while two others are being turned off: it is still there when that is done.
  const { launch: now, results } = state.data;
  answers['/api/launch/ad/off'] = { launch: now, results };
  const turning = core.turnOffAds(['slow', 'late']);
  await press(more());
  await turning;
  assert.equal(having(improve(), 'ask').length, 1);
  await core.turnOffAds(['best']);
  assert.equal(having(improve(), 'ask').length, 0, 'about the ad it asked for, it has nothing left to ask');
});

test('the page looks again by itself, and is drawn again only when something changed', async () => {
  open();
  answers['/api/state'] = structuredClone(state.data);
  await core.lookAgain({ now: true });
  assert.equal(drawn, 0, 'nothing is new');
  answers['/api/state'] = { ...state.data, asks: [ASK] };
  await core.lookAgain();
  assert.equal(drawn, 0, 'asked a moment ago, and nothing waits for the owner');
  await core.lookAgain({ now: true });
  assert.deepEqual([drawn, askBar() !== null], [1, true]);
  // With a question open it looks each time, so an answer given in the terminal takes it away.
  answers['/api/state'] = { ...state.data, asks: [] };
  await core.lookAgain();
  assert.deepEqual([drawn, askBar()], [2, null]);
  // Never under the owner's own click.
  state.busy.add('x');
  answers['/api/state'] = { ...state.data, asks: [ASK] };
  await core.lookAgain({ now: true });
  assert.equal(askBar(), null);
});

// ------------------------------------------------- the agent runs the ads by itself (web/views/agency.js)

const BUDGET = (more = {}) => ({ state: 'on', open: true, total: 300, day: 60, films: 10, currency: 'EUR', until: '2030-01-20', show_first: true, spent: 80, coming: 120, left: 100, today: { spent: 12, may: 40, left: 20 }, camera: { paid: 1.52, left: 8.48 }, ...more });
const LAST = { id: 'v1', by: 'Claude Code', at: at(-3), ended_at: at(-2.9), line: 'Nobody bought yet, so I turned off “Pick one”.', next: at(21) };
const run = (more = {}) => (page) => {
  page.agency = { budget: BUDGET(), ahead: { all: 120, day: 40 }, limits: { currency: 'EUR', daily: 20, least: 20, most: 2000, days: 30, max_days: 90 }, zone: null, visiting: null, last: LAST, visits: 1, did: [], tests: [], facts: [], ...more };
};
const type = (page, key, value) => page.all((one) => one['data-key'] === key)[0].listeners.input({ target: { value } });

test('the owner lets the agent run the ads with one yes to the amounts, and sees them before', async () => {
  open({ change: run({ budget: null, last: null, visits: 0 }) });
  assert.ok(named(improve(), 'Let me run them by myself'));
  await press(named(improve(), 'Let me run them by myself'));
  // The amounts take the place of what the box said: it is one thing to decide.
  assert.equal(headOf(improve()), 'Say yes once, and I run your ads.');
  assert.deepEqual(black(improve()), ['Yes, up to €400 in all']);
  assert.match(words(boxOf(improve())), /The ads that are on now may spend €120 of it\./);
  type(improve(), 'ag_total', '30');
  assert.equal(named(improve(), 'Yes').disabled, true);
  assert.match(words(boxOf(improve())), /cannot be less than the most on one day/);
  type(improve(), 'ag_day', '12');
  assert.match(words(boxOf(improve())), /TikTok takes no ad with less than €20 a day/);
  for (const [key, value] of [['ag_total', '300'], ['ag_day', '60,5'], ['ag_most', '40'], ['ag_films', '0']]) type(improve(), key, value);
  improve().all((one) => one['data-key'] === 'ag_show')[0].listeners.change({ target: { checked: false } });
  answers = { '/api/agency/budget': { agency: { ...core.state.data.agency, budget: BUDGET() } } };
  await press(named(improve(), 'Yes, up to €300 in all'));
  assert.deepEqual(sent.at(-1), { path: '/api/agency/budget', body: { total: 300, day: 60.5, films: 0, show_first: false, most: 40 } });
  assert.equal(headOf(improve()), 'I can run your ads now.');
});

test('while it runs them the page says how it goes in its own words, and decides nothing by itself', async () => {
  const did = [{ id: 'd2', at: at(-3), what: 'Turned off “Pick one”', by: 'Claude Code', why: 'One signup for €27.40.', amount: null }, { id: 'd1', at: at(-20), what: 'Turned off “By hand”', by: 'owner', hand: true, why: null }];
  const tests = [{ id: 't2', state: 'open', question: 'Does the price bring buyers?', expects: 'One sale.', look: '2030-01-04' }, { id: 't1', state: 'closed', question: 'Old?', learned: 'A free start brings people who never pay.' }];
  open({ change: run({ did, tests, facts: [{ id: 'f1', text: 'They buy within a week.' }] }) });
  const page = improve();
  assert.equal(headOf(page), 'I run your ads.');
  const box = words(boxOf(page));
  assert.match(box, /€80 of €300 spent ?€120 on its way · €100 free · today €40 of €60 at most · filming \$1\.52 of \$10\.00/);
  assert.match(box, /“Nobody bought yet, so I turned off “Pick one”\.”/);
  // The arithmetic of the page has no say in it: no ad is told to go, and none is offered more money.
  assert.deepEqual(black(page), []);
  assert.doesNotMatch(words(page), /Turn off Pick one|More days|Keep|Wait until/);
  assert.match(words(rowOf(page, 'Dinner')), /Running.*Turn off$/);
  assert.match(words(page), /What I am finding out ?Does the price bring buyers\? I expect: One sale\. I look on 4 Jan\./);
  assert.match(words(page), /What I have learnt ?A free start brings people who never pay\. ?They buy within a week\./);
  assert.match(words(page), /Claude Code ?Turned off “Pick one” ?“One signup for €27\.40\.”/);
  assert.match(words(page), /You ?Turned off “By hand”/);
  assert.match(words(home()), /Claude runs your ads/);

  answers = { '/api/agency/stop': { agency: { ...core.state.data.agency, budget: BUDGET({ state: 'stopped', open: false, stopped_at: at(0), stopped_by: 'owner' }) } } };
  await press(named(improve(), 'Stop everything'));
  assert.deepEqual(sent.at(-1).path, '/api/agency/stop');
  assert.equal(headOf(improve()), 'You stopped everything.');
  answers = { '/api/agency/on': { agency: { ...core.state.data.agency, budget: BUDGET() } } };
  await press(named(improve(), 'Let it go on'));
  assert.deepEqual([sent.at(-1).path, headOf(improve())], ['/api/agency/on', 'I run your ads.']);
});

test('before it ever came the page says what to tell it, and a budget that ended days ago leaves the page as it was', () => {
  open({ change: run({ last: null, visits: 0 }) });
  assert.equal(headOf(improve()), 'I can run your ads now.');
  assert.match(words(boxOf(improve())), /Run my ads/);
  assert.match(words(home()), /can run your ads now/);
  open({ change: run({ budget: BUDGET({ open: false, until: '2026-01-02' }) }) });
  assert.match(headOf(improve()), /Dinner is your ad/);
});
