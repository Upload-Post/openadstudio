// The Create page of filmed scenes (web/views/films.js) read as the owner reads it: what the box at the top says, what
// its button costs and what pressing it asks for, in the states that once said something else than what they did.
// The page's own modules run here over the least document they need; nothing is asked of a server, and nothing is paid.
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
    Object.assign(this, { tagName: tag.toUpperCase(), childNodes: [], className: '', style: {}, dataset: {}, listeners: {}, disabled: false, checked: false });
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
    this.childNodes.push(...items.map((item) => (item instanceof Leaf ? item : new Leaf(String(item)))));
  }
  get textContent() {
    return this.childNodes.map((child) => child.textContent).join('');
  }
  all(fits) {
    return this.childNodes.flatMap((child) => (child instanceof Element ? [...(fits(child) ? [child] : []), ...child.all(fits)] : []));
  }
  scrollIntoView() {}
}
const nobody = () => null;
Object.assign(globalThis, {
  Node: Leaf,
  document: { createElement: (tag) => new Element(tag), createTextNode: (text) => new Leaf(text), querySelector: nobody, getElementById: nobody, addEventListener() {}, removeEventListener() {}, body: new Element('body'), documentElement: new Element('html') },
  location: { hash: '#create', reload() {} },
  localStorage: { getItem: nobody, setItem() {} },
  window: { addEventListener() {}, scrollTo() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) },
  requestAnimationFrame: (run) => run(),
});
const sent = [];
globalThis.fetch = async (path, { method = 'GET', body } = {}) => {
  if (method !== 'GET') sent.push({ path, body: JSON.parse(body) });
  return { ok: false, status: 503, json: async () => ({ error: 'No server in this test.' }) };
};

const core = await import('../web/core.js');
const { create } = await import('../web/views/create.js');
const { launch } = await import('../web/views/launch.js');
const { state } = core;
core.setRenderer(() => {}, core.VIEWS);

const words = (one) => one.textContent.replace(/\s+/g, ' ').trim();
const having = (page, name) => page.all((one) => one.classList.contains(name));
const buttons = (page) => page.all((one) => ['BUTTON', 'A'].includes(one.tagName));
const named = (page, start) => buttons(page).find((one) => words(one).startsWith(start));
const boxOf = (page) => having(page, 'guide')[0];
const cardOf = (page, name) => having(page, 'vcard').find((one) => words(one).includes(name));

const SCENES = [['quiet-phone', 'The quiet phone', 'My phone has been quiet all day.'], ['garage', 'The garage', 'Who is minding the shop?'], ['bench', 'The bench', 'You are off on a Tuesday?']];
const USD = 2.4;
/** A video of a scene as the server tells of it. */
const video = (hook, change = {}) => ({ kind: 'acted', hook: hook.id, say: hook.say, show: hook.name, seconds: 17, current: true, version_hash: `v-${hook.id}`, plan_hash: 'p', made_at: '2026-12-22T10:00:00Z', shots: [], check: [], ...change });

/** The page's data with three scenes written and drawn, none filmed; `change(data)` makes another state of it. */
function open(change = () => {}) {
  const hooks = SCENES.map(([id, name, say]) => ({ id, name, show: name, say, idea: 'Nobody calls any more.', seconds: 15, place: 'A kitchen.', people: [{ id: 'ana', name: 'Ana' }], lines: [{ id: 'l1', who: 'ana', say, from: 0, to: 2 }] }));
  const each = (value) => Object.fromEntries(hooks.map((hook) => [hook.id, value()]));
  const data = {
    serves: 99,
    businesses: [{ id: 'default', name: 'Slotly', open: true }],
    connections: {
      engine: 'claude',
      engines: [{ id: 'claude', name: 'Claude Code', installed: true, connected: true, logged_in: true }],
      fal: { connected: true, method: 'oauth', verified: true, status: 'ready' },
      upload_post: { connected: true, method: 'oauth', plan: 'Advanced', tiktok_ad_accounts: 1 },
    },
    workspace: {
      inputs: { url: 'https://slotly.example/', market: 'United States', language: 'English' },
      business: { name: 'Slotly', one_liner: 'A booking page for barbers.', offer: {}, audience: [], angles: [], proof: [], voice: {}, gaps: [] },
      competitors: [{ id: 'rival', name: 'Rival', url: 'https://rival.example/', status: 'confirmed' }],
      ads: [{ id: 'rival-1', competitor_id: 'rival', advertiser: 'Rival', source: 'tiktok_top_ads', platforms: ['tiktok'], format: 'skit', media_type: 'video', winner_signal: { level: 'strong' }, hook: { text: 'Their first line.' }, structure: [], on_screen_text: [] }],
      patterns: { patterns: [{ id: 'odd-calm', name: 'Odd calm', skeleton: [], seen_in: ['rival-1'], strength: 'strong' }], hypotheses: [{ statement: 'Odd calm makes people ask.', pattern_id: 'odd-calm', priority: 'high' }], coverage: [], gaps: [] },
      tests: [{ statement: 'Odd calm makes people ask.', pattern_id: 'odd-calm', priority: 'high', ad_id: 'rival-1' }],
    },
    creative: {
      tools: { ok: true },
      footage: [],
      plan: { kind: 'acted', version: 3, concept: 'A phone that never rings.', language: 'en', test: { statement: 'A phone that never rings', pattern_id: null }, hooks, beats: [], notes: [], needs: [], caption: 'It stopped ringing.', landing_url: 'https://slotly.example/', presenter: null, music: null },
      problems: [],
      warnings: [],
      checks: [],
      videos: [],
      faces: [],
      cast: null,
      drafts: each(() => ({ current: true, sketch: true, made_at: '2026-12-22T09:00:00Z', silent: [] })),
      films: each(() => ({ filmed: false, usd: USD })),
      film_price: 0.16,
      listener: 'ready',
      estimate: { usd: USD * 3, shared: { usd: 0, lines: [] }, adds: each(() => ({ usd: USD, lines: [{ label: 'Filming the scene', usd: USD, count: 1 }] })), one_usd: each(() => USD), one_pieces: each(() => 1) },
      paid: { total_usd: 0, versions: {} },
      production: null,
      samples: {},
    },
    chat: { messages: [], reactions: [] },
    judge: { scores: [], versions: [], pairs: [], ranking: [], best: null, for_the_planner: [], to_record: [], waiting: 0, last: null },
    launch: { videos: [], plan: null, launch: null, stale: false, waiting: [], limits: { minDaily: 20, maxDaily: 2000, minDays: 2, maxDays: 30, days: 7, goal: 'traffic', languages: [], goals: ['clicks', 'signups'] } },
    results: { results: null, review: null, review_stale: false, limits: { minImpressions: 1000, minClicks: 30, minSignups: 10 } },
    watch: { usd: 0.05, most: {}, versions: [], waiting: 0 },
    formats: [],
    fields: { yellow: '#FFD60A' },
    field: 'yellow',
    runs: [],
    active_run: null,
    panel: { job: null, last: null },
  };
  const at = (id) => hooks.find((hook) => hook.id === id);
  /** Films a scene: its video is there, and there is nothing left of it to pay. `current` false: its finish changed since. */
  const film = (id, current = true) => {
    data.creative.films[id] = { filmed: true, usd: USD };
    data.creative.videos.push(video(at(id), { current }));
    if (current) {
      delete data.creative.estimate.adds[id];
      data.launch.videos.push({ kind: 'acted', hook: id, say: at(id).say, show: at(id).name, seconds: 17 });
    } else data.creative.estimate.adds[id] = { usd: 0, lines: [] };
  };
  change(data, { at, film });
  for (const key of Object.keys(state.forms)) delete state.forms[key];
  // What the page asks for by itself (free sketches, a second opinion) is not what is looked at here.
  Object.assign(state.forms, { drafts_asked: 'x', judge_asked: 'x' });
  state.data = data;
  return create();
}
/** Presses a button and says what it asked the server for. */
async function press(button) {
  sent.length = 0;
  assert.equal(button.disabled, false, words(button));
  await button.listeners.click({ preventDefault() {}, target: button });
  return sent[0]?.body;
}

/** The ads of these versions, on and paid for, as the server tells of them. */
const running = (...ids) => ({ id: 'l1', status: 'live', created_at: '2026-12-22T11:00:00Z', live_since: '2026-12-22T12:00:00Z', settings: { hooks: ids }, videos: {}, ads: Object.fromEntries(ids.map((id) => [id, { id: `ad-${id}`, kept: true }])) });

beforeEach(() => state.busy.clear());

test('the box names the scene to film first, and its button costs what it says and films only that one', async () => {
  const page = open();
  assert.match(words(boxOf(page)), /I wrote 3 little scenes\. I would film “The quiet phone” first\./);
  assert.match(words(boxOf(page)), /never more than \$3\.10/);
  assert.deepEqual(await press(named(boxOf(page), 'Film')), { task: 'make-creatives', cap_usd: 3.1, hooks: ['quiet-phone'] });
  // The owner ticks another: the box says which one it films now, before it is pressed.
  state.forms.film_ticks = ['bench'];
  const other = create();
  assert.match(words(boxOf(other)), /This films “The bench”\./);
  assert.deepEqual((await press(named(boxOf(other), 'Film'))).hooks, ['bench']);
  // With none ticked there is nothing to press.
  state.forms.film_ticks = [];
  assert.equal(named(boxOf(create()), 'Film')?.disabled ?? true, true);
});

test('with every scene left out the page says so, and puts one back', async () => {
  const page = open((data) => data.creative.plan.hooks.forEach((hook) => (hook.off = true)));
  assert.match(words(boxOf(page)), /Every scene is left out\.\s*Put one back below/);
  assert.equal(having(page, 'guide-pay').length, 0, 'nothing to pay for');
  assert.ok(named(cardOf(page, 'The garage'), 'Put it back'));
  assert.equal(core.nextAction().title, 'Every scene is left out');
  // The only one that was filmed left out too: it keeps its video, and nothing speaks of launching it.
  const filmed = open((data, { film }) => {
    film('garage');
    data.launch.videos = [];
    data.creative.plan.hooks.forEach((hook) => (hook.off = true));
  });
  assert.deepEqual([core.currentVideos().length, core.videosInTest().length], [1, 0]);
  assert.ok(named(cardOf(filmed, 'The garage'), 'Put it back') && named(cardOf(filmed, 'The garage'), 'Download'));
  assert.doesNotMatch(words(boxOf(filmed)), /ready|launch/i);
});

test('one scene left in the test is ticked, whatever was unticked before', async () => {
  open((data) => data.creative.plan.hooks.slice(0, 2).forEach((hook) => (hook.off = true)));
  state.forms.film_ticks = [];
  const page = create();
  assert.match(words(boxOf(page)), /“The bench”/);
  assert.deepEqual((await press(named(boxOf(page), 'Film'))).hooks, ['bench']);
});

test('news of a change are told only of the scene the box is about', () => {
  const said = (changed) => ({ from: 'claude', text: 'The closing now says Try it free.', at: '2026-12-22T11:00:00Z', ...(changed ? { changed } : {}) });
  const due = (messages) => words(boxOf(open((data, { film }) => {
    film('garage', false);
    data.chat.messages = messages;
  })));
  assert.match(due([said(['garage'])]), /“The garage” is ready to finish again\..*The closing now says Try it free.*nothing.*Finish the video · free/);
  assert.doesNotMatch(due([said(['bench'])]), /Try it free/, 'a change of another scene is not why this one is due');
  assert.doesNotMatch(due([said()]), /Try it free/, 'nor an answer that changed nothing');
});

test('a film fal may still have is said first: what pressing it can cost at most is on the button', async () => {
  const page = open((data) => (data.creative.films.bench.held = true));
  const button = named(boxOf(page), 'Bring the film');
  assert.equal(words(button), 'Bring the film · $3.10 at most');
  assert.match(words(boxOf(page)), /brought and not paid again; if not, it costs \$2\.40/);
  assert.deepEqual(await press(button), { task: 'make-creatives', cap_usd: 3.1, hooks: ['bench'] });
});

test('the box and its button are about the same scene, or the button’s line names the other one', async () => {
  // One changed only in its closing is finished for nothing before anything else is asked for, a film held at fal included.
  const both = (data, { film }) => {
    film('quiet-phone', false);
    data.creative.films.garage.held = true;
  };
  const page = open(both);
  assert.match(words(boxOf(page)), /“The quiet phone” is ready to finish again\./);
  assert.deepEqual(await press(named(boxOf(page), 'Finish')), { task: 'make-creatives', cap_usd: 0, hooks: ['quiet-phone'] });
  state.forms.film_ticks = ['garage'];
  assert.match(words(boxOf(create())), /The last try of “The garage” was cut off/);
  // Held and nothing made: the box is about it, though it is not the first one written.
  assert.match(words(boxOf(open((data) => (data.creative.films.bench.held = true)))), /I would bring “The bench” first\./);
  // Several that only have to be finished are finished in one press.
  const all = open((data, { film }) => ['quiet-phone', 'garage'].forEach((id) => film(id, false)));
  assert.deepEqual((await press(named(boxOf(all), 'Make 2 videos · free'))).hooks, ['quiet-phone', 'garage']);
});

test('Launch says what the ads spend now and until when, each in a campaign of its own', () => {
  const at = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const day = (iso) => core.fmtEnd(iso);
  // The first minute of a day of this computer, so many days from today.
  const midnight = (days) => new Date(new Date(new Date().setDate(new Date().getDate() + days)).setHours(0, 0, 0, 0)).toISOString();
  const own = (id, more) => ({ id: `ad-${id}`, kept: true, campaign_id: `c-${id}`, adgroup_id: `g-${id}`, daily_budget: 20, days: 2, label: id, say: `${id} says`, ...more });
  const drawn = (more = {}) => {
    open((data) => {
      data.launch.launch = {
        ...running(), checked_at: at(0), live_since: midnight(-3), account: { id: '7', name: 'Acme Ads', currency: 'EUR' }, campaign: { id: 'c' },
        settings: { hooks: ['h2', 'santa', 'dinner', 'wait', 'beach'], mode: 'ad', daily_budget: 20, days: 3, countries: ['US'], landing_url: 'https://acme.com/' },
        adgroup: { id: 'g', end_date: at(-24).slice(0, 10) },
        ads: {
          h2: { id: 'ad-h2', kept: true, state: 'running' }, santa: own('santa', { state: 'paused', ends_at: at(30) }), dinner: own('dinner', { state: 'running', days: 11, ends_at: midnight(8) }),
          wait: own('wait', { state: 'running', ends_at: at(30) }), beach: own('beach', { state: 'in review', ends_at: at(50) }),
        },
        ...more,
      };
      // Where each one stands is the server's word (launch.mjs launchState): over by its own end, off by itself or with all.
      const { ads, status } = data.launch.launch;
      const standing = (hook, ad) => (hook === 'h2' || Date.parse(ad.ends_at) < Date.now() ? 'over' : status !== 'live' || ad.state === 'paused' ? 'off' : ad.state === 'in review' ? 'review' : 'running');
      data.launch.ads = Object.fromEntries(Object.entries(ads).map(([hook, ad]) => [hook, { standing: standing(hook, ad), ahead: 20, daily: 20, ends_at: ad.ends_at ?? null, on: null, more: null }]));
      const off = status !== 'live' && Object.values(data.launch.ads).some((ad) => ad.standing === 'off');
      data.launch.all = off ? { hook: null, days: null, daily: 60, currency: 'EUR', amount: 123.45, ends_at: at(200) } : null;
    });
    return launch();
  };
  const page = drawn();
  const figures = page.all((el) => el.classList.contains('lc-figures'))[0].textContent;
  // The launch's own ad group is over and one ad was paused by itself: three campaigns spend, not five.
  assert.match(figures, /A day€60/);
  // Turned on three days ago, and the last one runs a week more: an ad that ends at midnight is over with the day before.
  assert.match(figures, new RegExp(`Day4 of 11ends ${core.fmtDay(midnight(7))}`));
  const card = (name) => page.all((el) => el.classList.contains('lc-ad')).find((el) => el.textContent.includes(`${name} says`) || el.textContent.startsWith(name)).textContent;
  assert.match(card('dinner'), new RegExp(`Running€20 a day · ends ${core.fmtDay(midnight(7))}`));
  assert.match(card('beach'), new RegExp(`In review€20 a day · ends ${day(at(50))}`));
  assert.ok(!card('santa').includes('a day'), 'paused by itself');
  assert.match(card('Version 1'), /Ended/, 'its own ad group is over, whatever was last read of it');
  // Paused, the ones with days left can be turned on again, though the first ad group is over.
  const paused = drawn({ status: 'paused' });
  assert.ok(named(paused, 'Turn on again…'));
  // What the yes says and approves is what the server said it may spend, not a sum made here.
  state.forms.launch_confirm = 'start';
  const asked = having(launch(), 'ask')[0];
  assert.match(words(asked), new RegExp(`up to €123\\.45 from Acme Ads: €60 a day until ${day(at(200))}`));
  sent.length = 0;
  named(asked, 'Yes, spend up to €123.45').listeners.click({ preventDefault() {} });
  assert.deepEqual(sent, [{ path: '/api/launch/start', body: { approved: 123.45 } }]);
  // Each turned off by itself: there is nothing to turn on all at once.
  state.busy.clear();
  state.forms.launch_confirm = null;
  state.data.launch.all = null;
  assert.ok(named(launch(), 'Choose which to turn on') && !named(launch(), 'Turn on again…'));
  const over = drawn({ status: 'paused', ads: { dinner: own('dinner', { state: 'paused', ends_at: at(-2) }) }, settings: { hooks: ['dinner'], mode: 'ad', daily_budget: 20, days: 3, countries: ['US'], landing_url: 'https://acme.com/' } });
  assert.match(over.textContent, new RegExp(`This test ended ${day(at(-2))}`));
  assert.ok(named(over, 'Run it again') && !named(over, 'Turn on again…'));
});

test('ads that run stay the next step when their scene is left out', () => {
  const next = (launch) => {
    open((data, { film }) => {
      film('quiet-phone');
      data.creative.plan.hooks[0].off = true;
      data.launch.videos = [];
      data.launch.launch = launch;
    });
    return core.nextAction().view;
  };
  assert.notEqual(next(running('quiet-phone')), 'create', 'live');
  assert.equal(next({ ...running('quiet-phone'), status: 'paused', live_since: null, campaign: { id: 'c' }, adgroup: { id: 'g' } }), 'launch', 'ready and never turned on');
  assert.equal(next({ ...running(), status: 'failed', error: 'TikTok refused the ad group.', live_since: null, campaign: { id: 'c' } }), 'launch', 'stopped halfway');
  assert.equal(next(null), 'create');
});

test('finishing a filmed scene is free, and is never shown as filming', async () => {
  const change = (data, { film }) => film('garage', false);
  const page = open(change);
  assert.deepEqual(await press(named(boxOf(page), 'Finish')), { task: 'make-creatives', cap_usd: 0, hooks: ['garage'] });
  // From its first second, before the make has said what it is at.
  const working = words(boxOf(open((data, tools) => {
    change(data, tools);
    data.active_run = { id: 'r', task: 'make-creatives', status: 'running', started_at: new Date().toISOString() };
    data.runs = [data.active_run];
    data.creative.production = { status: 'done', hooks: ['quiet-phone'], estimate_usd: 2.4 };
  })));
  assert.match(working, /“The garage” is being finished\..*nothing is paid/);
  assert.doesNotMatch(working, /film(?:ing|s) /i);
});

test('the film there was before is offered only when it is there', () => {
  const again = (more) => {
    open((data, { film }) => {
      film('garage', false);
      data.creative.plan.hooks[1].take = 1;
      data.creative.films.garage = { filmed: false, usd: USD, ...more };
      data.creative.estimate.adds.garage = { usd: USD, lines: [] };
    });
    // Its card's own "Details" opens it in full.
    const page = create();
    named(cardOf(page, 'The garage'), 'Details').listeners.click({ preventDefault() {} });
    return words(create());
  };
  assert.match(again({ earlier: true }), /Keep the one that is filmed/);
  assert.doesNotMatch(again({}), /Keep the one that is filmed/);
});

test('a sketch that could not be drawn is said while it is missing, and no longer', () => {
  const notes = (page) => page.all((one) => one.classList.contains('bad-text')).map(words);
  const failed = { kind: 'drafts', status: 'failed', error: 'No.', hooks: [] };
  assert.deepEqual(notes(open((data) => (data.panel.last = failed))), []);
  assert.match(notes(open((data) => ((data.panel.last = failed), (data.creative.drafts.bench.current = false)))).join(), /could not be drawn/);
});

test('once its videos run, the page offers the next ones and not their launch, whatever kind of ad they are', async () => {
  const page = open((data, { film }) => {
    ['quiet-phone', 'garage', 'bench'].forEach((id) => film(id));
    data.launch.launch = running('quiet-phone', 'garage', 'bench');
  });
  assert.match(words(boxOf(page)), /These are launched\. Shall I write the next ones\?/);
  state.data.launch.launch = running('quiet-phone');
  assert.match(words(boxOf(create())), /Your ads are on TikTok\. Shall I write/, 'the others were not launched, and it is not said that they were');
  assert.equal(named(boxOf(page), 'Go to Launch'), undefined);
  assert.deepEqual(await press(named(boxOf(page), 'Write new scenes · free')), { task: 'plan-creatives', from: 'formats' });
  // Written from the ad the owner picked on Winning ads, when there is one, and it says so.
  state.forms.plan_model = 'rival-1';
  state.forms.plan_test = 'odd-calm';
  const picked = create();
  assert.match(words(boxOf(picked)), /The first one will be built like Rival’s ad\./);
  assert.deepEqual(await press(named(boxOf(picked), 'Write new scenes · free')), { task: 'plan-creatives', from: 'competitor', ad_id: 'rival-1', pattern_id: 'odd-calm' });
  // One made since then waits to be launched, and that comes first.
  const later = open((data, { film }) => {
    ['quiet-phone', 'garage', 'bench'].forEach((id) => film(id));
    Object.assign(data.launch, { launch: running('quiet-phone'), waiting: ['garage'] });
  });
  assert.ok(named(boxOf(later), 'Go to Launch'));
  // A scene still to film is what costs less to think of: its price stays on the box, with the writing beside it.
  const left = open((data, { film }) => {
    film('quiet-phone');
    data.launch.launch = running('quiet-phone');
  });
  assert.match(words(boxOf(left)), /This films “The garage”/);
  assert.deepEqual((await press(named(boxOf(left), 'Film'))).hooks, ['garage']);
  assert.ok(named(boxOf(left), 'Write new scenes · free'));

  // An ad cut from pieces, from before scenes were filmed: the way on is the same button.
  const old = open((data) => {
    const { creative } = data;
    creative.plan = { kind: undefined, version: 2, concept: 'Six apps for one video.', language: 'en', test: { statement: 'Six apps', pattern_id: null }, hooks: [{ id: 'h1', say: 'You came to post.', show: 'You came to post' }], hook_visual: { kind: 'card', title: 'Six apps' }, beats: [{ id: 'b1', say: 'Start free.', visual: { kind: 'card', title: 'Start free' } }], notes: [], needs: [], caption: 'One.', landing_url: 'https://slotly.example/', presenter: null, music: null, voice: { name: 'Chris' } };
    creative.videos = [{ hook: 'h1', say: 'You came to post.', show: 'You came to post', seconds: 21, current: true, version_hash: 'v1', plan_hash: 'p', made_at: '2026-12-22T10:00:00Z', shots: [], check: [] }];
    Object.assign(creative, { drafts: {}, films: undefined, estimate: { usd: 0, shared: { usd: 0, lines: [] }, adds: {}, one_usd: {}, one_pieces: {} } });
    data.launch.launch = running('h1');
  });
  assert.match(words(boxOf(old)), /This one is launched\. Shall I write the next ones\?.*about \$2\.88/);
  assert.ok(named(boxOf(old), 'Open the folder') && named(boxOf(old), 'Cut them again · free'), 'what is made can still be cut again for nothing');
  assert.deepEqual(await press(named(boxOf(old), 'Write new scenes · free')), { task: 'plan-creatives', from: 'formats' });
});

test('starting again says which scenes are replaced, and that the filmed ones that are no ad yet stay', () => {
  const said = (change) => {
    open(change);
    state.forms.create_panel = 'again';
    return words(having(create(), 'create-start-note')[0]);
  };
  assert.equal(said(() => {}), 'It replaces the 3 scenes you have now.');
  assert.equal(said((data, { film }) => film('garage')), 'It replaces the 2 scenes you have now. The garage is filmed, and stays beside the new ones.');
  const ran = (data, { film }) => (['quiet-phone', 'garage'].forEach((id) => film(id)), (data.launch.launch = running('quiet-phone')));
  assert.equal(said(ran), 'It replaces the 2 scenes you have now. The garage is filmed, and stays beside the new ones. Your videos stay, under “Earlier videos”.');
  assert.equal(said((data, { film }) => SCENES.forEach(([id]) => film(id))), 'The quiet phone, The garage and The bench are filmed, and stay beside the new ones.');
});

/** One scene filmed and looked at: the marks it got, what it asks for, and the messages of the chat. */
const looked = (page, { scores = { stop: 9, acting: 8, clear: 6, ending: 7, overall: 7.5 }, must_fix = [], for_the_planner = [], ran = null, said = [] } = {}) =>
  open((data, { film }) => {
    film('quiet-phone');
    Object.assign(data.judge, { versions: [{ hook: 'quiet-phone', version_hash: 'v-quiet-phone', scores, keeps_watching: true, understands: 'Bookings.', problems: [], weakest: null, fix: null, gives_it_away: null }], ranking: ['quiet-phone'], best: 'quiet-phone', ran, must_fix, for_the_planner, scores: [['stop', 'Stops the scroll'], ['acting', 'Looks and sounds real'], ['clear', 'Clear what it is'], ['ending', 'The ending'], ['overall', 'Overall']].map(([key, name]) => ({ key, name })) });
    data.chat = { messages: said, rounds_left: 2, opinion_rounds: { total: said.length, by: said.length ? { 'quiet-phone': said.length } : {} } };
    page?.(data);
  });

test('a low mark never asks for another round: the box says to launch, beside what the best ad of the owner gets', async () => {
  const ran = { hook: 'dinner', name: 'Dinner', scores: { stop: 9, acting: 8, clear: 8, ending: 8, overall: 8.3 }, why: [{ hook: 'quiet-phone', ahead: false, why: 'His answer lands sooner.' }] };
  const low = { stop: 6, acting: 6, clear: 6, ending: 5, overall: 5.8 };
  const polish = ['quiet-phone, free: leave out second 6 to 7.', 'quiet-phone, film it again: open on her face.'];
  const page = looked(null, { scores: low, for_the_planner: polish, ran });
  assert.match(words(boxOf(page)), /5\.8\/10.*I would launch it\..*Dinner, the ad that brings you signups for least, gets 8\.3 from me: it is better at stopping people, the acting and 2 more|I would launch it\..*Dinner/);
  assert.ok(having(page, 'guide-score')[0].classList.contains('is-good'), 'nothing holds it back, so the mark is not shown as a warning');
  assert.ok(named(boxOf(page), 'Go to Launch').classList.contains('primary'));
  assert.equal(core.roundFirst(), null);
  assert.equal(core.nextAction().title, 'Your video is ready');
  // What would only make it better is offered once, small, and goes as the opinion's own changes: the free ones alone.
  assert.deepEqual(await press(named(boxOf(page), 'Polish it · free')), { task: 'revise-creatives', message: polish[0], opinion: true });
  const after = looked(null, { scores: low, for_the_planner: polish, ran, said: [{ from: 'owner', text: polish[0], opinion: true, at: '2026-12-22T11:00:00Z' }] });
  assert.equal(named(boxOf(after), 'Polish it'), undefined, 'a second round is not offered in the box');
  assert.match(words(boxOf(after)), /I would launch it\./);
  state.forms.create_panel = 'judge';
  const whole = create();
  assert.match(words(whole), /What would make it better.*Leave out second 6 to 7\. Free\..*Open on her face\. Needs filming again\./);
  assert.match(words(whole), /Dinner · 8\.3 of 10 · your ad that brings signups for least.*His answer lands sooner\./);
  assert.ok(named(whole, 'Make the free changes'), 'and stays there for whoever wants it');
  assert.match(words(whole), /Make the changes you suggest\./, 'the chat says what was agreed to, not the opinion word by word as if the owner had written it');
});

test('only what is plainly wrong comes before the launch, and only once', async () => {
  const hand = 'quiet-phone, film it again: keep her left hand under the table.';
  const noise = 'quiet-phone, free: end the film at 15.8.';
  const first = looked(null, { must_fix: [noise], for_the_planner: ['quiet-phone, free: a shorter button.'] });
  assert.match(words(boxOf(first)), /One thing to put right first\..*End the film at 15\.8\./);
  assert.doesNotMatch(words(boxOf(first)), /shorter button/, 'what is a matter of polish is not mixed with it');
  assert.ok(having(first, 'guide-score')[0].classList.contains('is-low'));
  assert.equal(core.nextAction().title, 'Put one thing right first');
  assert.ok(named(boxOf(first), 'Launch it as it is'));
  assert.deepEqual(await press(named(boxOf(first), 'Put it right · free')), { task: 'revise-creatives', message: noise, opinion: true });
  const paid = looked(null, { must_fix: [hand] });
  assert.match(words(boxOf(paid)), /Rewriting the scene is free\. Filming it again costs about \$2\.40, and you approve it first\./);
  assert.ok(named(boxOf(paid), 'Rewrite the scene').classList.contains('primary'));
  // One round was made and it is still there: it is said, with its price, and the launch is the button.
  const done = looked(null, { must_fix: [hand], said: [{ from: 'owner', text: noise, opinion: true, at: '2026-12-22T11:00:00Z' }] });
  assert.match(words(boxOf(done)), /I would launch it as it is\..*One thing is left that only filming it again would change:.*Keep her left hand under the table\./);
  assert.ok(named(boxOf(done), 'Go to Launch').classList.contains('primary'));
  assert.equal(core.nextAction().title, 'Your video is ready');
});

test('the free finish after a round of the second opinion starts by itself, once; after the owner’s own words it waits', async () => {
  const round = { id: 'r1', task: 'revise-creatives', status: 'succeeded', started_at: '2026-12-22T11:00:00Z', finished_at: '2026-12-22T11:02:00Z' };
  const free = { task: 'make-creatives', cap_usd: 0, hooks: ['garage'] };
  /** What the page asks for by itself, however many times it is drawn, once the captions of the garage were changed. */
  const byItself = async (opinion, change = () => {}) => {
    sent.length = 0;
    open((data, tools) => {
      tools.film('garage', false);
      data.chat.messages = [{ from: 'owner', text: 'garage, free: shorter captions.', at: '2026-12-22T11:00:00Z', ...(opinion ? { opinion } : {}) }, { from: 'claude', text: 'The captions are shorter.', at: '2026-12-22T11:02:00Z', changed: ['garage'] }];
      data.runs = [round];
      change(data, tools);
    });
    for (let i = 0; i < 3; i += 1) {
      await new Promise((done) => setTimeout(done));
      create();
    }
    return sent.map((one) => one.body);
  };
  // The scenes nobody filmed yet do not hold it back.
  assert.deepEqual(await byItself(true), [free]);
  // The owner's own words: the button is there, and it is theirs.
  assert.deepEqual(await byItself(false), []);
  assert.deepEqual(await press(named(boxOf(create()), 'Finish the video · free')), free);
  const not = {
    'the change failed': (data) => (data.runs = [{ ...round, status: 'failed' }]),
    'its make failed already': (data) => data.runs.unshift({ id: 'r2', task: 'make-creatives', status: 'failed' }),
    'something runs': (data) => (data.active_run = { id: 'r3', task: 'research-ads', status: 'running', started_at: '2026-12-22T11:03:00Z' }),
    'it has to be filmed again': (data) => Object.assign(data.creative, { films: { ...data.creative.films, garage: { filmed: false, usd: USD } }, estimate: { ...data.creative.estimate, adds: { garage: { usd: USD, lines: [] } } } }),
    'another one has to be, and its film may be at fal': (data, { film }) => (film('bench', false), (data.creative.films.bench = { filmed: false, usd: USD, held: true })),
  };
  for (const [why, change] of Object.entries(not)) assert.deepEqual(await byItself(true, change), [], why);
  // Finished, the second opinion is what the page asks for, as after any make.
  const made = (data, { film }) => {
    data.creative.videos = [];
    film('garage');
    data.judge.waiting = 1;
    data.runs.unshift({ id: 'r2', task: 'make-creatives', status: 'succeeded' });
  };
  assert.deepEqual(await byItself(true, made), [{ task: 'judge-creatives' }]);
});

test('an amount of the ad account is written the same way on every page', () => {
  const alike = (page, start) => {
    assert.ok(words(page).includes(start), `${start}: ${words(page).slice(0, 400)}`);
    assert.doesNotMatch(words(page), /\d EUR/);
  };
  // The form of a new launch.
  open((data, { film }) => {
    film('quiet-phone');
    data.launch.plan = { ad_text: 'It stopped ringing.', landing_url: 'https://slotly.example/' };
  });
  state.launch.options = { problem: null, tiktok_allowed: true, plan: 'Advanced', countries: [], profiles: [{ username: 'slotly', tiktok: { username: 'slotly', reconnect: false } }], accounts: [{ id: '7', name: 'Acme Ads', currency: 'EUR', profiles: ['slotly'], default: true }], pixels: null, audiences: null, interests: [] };
  alike(launch(), 'Up to €140€20 a day · 7 days');
  state.launch.options = null;
  // Its ads made and never turned on, then on: Home and the line across the pages.
  const ready = (more) => open((data, { film }) => {
    film('quiet-phone');
    data.launch.launch = { ...running('quiet-phone'), account: { id: '7', name: 'Acme Ads', currency: 'EUR' }, campaign: { id: 'c' }, adgroup: { id: 'g' }, settings: { hooks: ['quiet-phone'], mode: 'ad', daily_budget: 20, days: 7, countries: ['US'], landing_url: 'https://slotly.example/' }, ...more };
  });
  ready({ status: 'paused', live_since: null });
  assert.equal(core.nextAction().line, '1 ad, paused. Up to €140.');
  alike(launch(), '€140');
  ready({});
  assert.match(core.nextAction().line, /^1 ad · up to €140/);
  alike(launch(), '€140');
});

test('a page newer than the panel that is running says to start it again', () => {
  open((data) => (data.serves = undefined));
  assert.equal(core.tooNew(), true);
  open();
  assert.equal(core.tooNew(), false);
});

test('Launch shows the video that runs, says when a scene has a newer one, and names a new scene', () => {
  const page = (change) => {
    open((data, tools) => {
      tools.film('quiet-phone');
      const [scene] = data.creative.plan.hooks;
      const ad = { id: '1', name: 'a', label: scene.name, say: scene.say, kept: true, status: 'ENABLE' };
      data.launch.launch = { id: 'l1', status: 'live', live_since: '2026-12-22T10:00:00Z', created_at: '2026-12-22T09:00:00Z', settings: { hooks: [scene.id], mode: 'ad', daily_budget: 20, days: 5, countries: ['US'] }, videos: { [scene.id]: 'v-quiet-phone' }, ads: { [scene.id]: ad }, account: { id: '7', currency: 'EUR' }, campaign: { id: 'c' }, adgroup: { id: 'g' } };
      change(data, tools);
    });
    return words(launch());
  };
  assert.doesNotMatch(page(() => {}), /newer video|not launched yet/);
  const recut = page((data) => ((data.creative.videos[0].version_hash = 'v-new'), (data.launch.waiting = ['quiet-phone'])));
  assert.match(recut, /“The quiet phone” has a newer video/);
  assert.match(page((data, { film }) => (film('garage'), (data.launch.waiting = ['garage']))), /“The garage” is not launched yet/);
});
