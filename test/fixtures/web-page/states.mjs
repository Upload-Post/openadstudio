// What the server of the web version says at each point of the way, and a stand-in that answers the page with it.
//
// The shapes are the ones the real server gave on 23 Dec 2026 (drive.mjs, web-page-real.test.mjs); the people and the
// businesses are made up.
import { notHere } from '../../../server/cloud/routes.mjs';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const ago = (minutes) => new Date(Date.now() - minutes * MINUTE).toISOString();
const ahead = (days) => new Date(Date.now() + days * DAY).toISOString();

export const URL_ONLINE = 'https://openadstudio.example.com';
export const AGENT = { id: 'a1', name: 'Claude Code', since: ago(60), last: ago(3) };
export const HELPER = { seen_at: ago(3), version: '0.3.0', system: 'macOS', ffmpeg: '9.1', whisper: true, chrome: true };
export const SCENES = [
  ['quiet-phone', 'The quiet phone', 'Your phone hasn’t rung once.'],
  ['garage', 'The garage', 'Who is minding the shop?'],
  ['bench', 'The bench', 'You are off on a Tuesday?'],
];
const FIRST = SCENES[0][0];
const USD = 2.4;

/** Something asked for on the page that waits for an agent to begin it. */
export const waits = (task, words = null, minutes = 1) => ({ id: 'e1f2a3b4c5d6', task, title: 'Asked', words, at: ago(minutes) });
/** A run of the agent's, as it is at work. */
export const agentRun = (task, more = {}) => ({ id: 'run-1a2b3c', task, workspace: 'default', title: 'Work', engine: 'claude', agent: 'Claude Code', outside: true, browser: false, status: 'running', started_at: ago(1), finished_at: null, summary: null, error: null, cost_usd: null, duration_ms: null, ...more });
/** A question of the agent's. */
export const question = (more = {}) => ({ id: '514d5d29fd6f', by: 'Claude Code', what: 'film', title: 'Film “The quiet phone”', line: 'It opens with “Your phone hasn’t rung once.”\nAbout $2.40, on your own fal account.', amount: 4, currency: 'USD', yes: 'Yes, spend up to $4', hooks: [FIRST], asked_at: ago(1), expires_at: new Date(Date.now() + 29 * MINUTE).toISOString(), ...more });

/** The video of a scene, as the server tells of it. */
export const video = (id, more = {}) => {
  const [, name, say] = SCENES.find(([one]) => one === id);
  return { hook: id, say, show: name, seconds: 14, bytes: 132561, made_at: ago(20), plan_hash: 'p1', version_hash: `v-${id}`, kind: 'acted', take: `t-${id}`, presenter: false, music: false, shots: [], pieces: [], check: [], sha256: `${id}-`.padEnd(64, '0'), current: true, ...more };
};

/** The way of a person, one thing after another. Each says what is so from there on. */
const WAY = {
  arrived: () => {},
  agent(data) {
    Object.assign(data.cloud, { agents: [AGENT], helper: { ...HELPER } });
  },
  business({ workspace }) {
    workspace.inputs = { url: 'https://canoe.example/', notes: '', market: 'United States', language: 'English' };
    workspace.business = { name: 'Canoe', one_liner: 'Answers the phone for small shops.', category: null, generated_at: ago(50), offer: { what: 'Someone answers for you', pricing: null, free_option: 'Free to start', main_cta: 'Start free' }, audience: [], value_props: [], proof: [], objections: [], voice: { tone: null, words_they_use: [], words_to_avoid: [] }, angles: [], own_content_learnings: [], sources: ['https://canoe.example/'], gaps: ['No price on the site.'] };
  },
  competitors({ workspace }) {
    const other = (id, name, status) => ({ id, name, url: `https://${id}.example/`, type: 'direct', why: 'Answers the phone too.', positioning: null, pricing: null, tiktok_handle: null, instagram_handle: null, facebook_page_url: null, runs_ads: 'unknown', runs_ads_evidence: null, source_url: null, status, origin: 'agent' });
    workspace.competitors = [other('kayak', 'Kayak', 'confirmed'), other('raft', 'Raft', 'proposed')];
    workspace.competitors_generated_at = ago(45);
  },
  ads({ workspace }) {
    workspace.ads = [{ id: 'kayak-01', competitor_id: 'kayak', advertiser: 'Kayak', source: 'tiktok_top_ads', source_url: 'https://ads.tiktok.example/x', captured_at: null, platforms: ['tiktok'], format: 'skit', media_type: 'video', first_seen: '2026-10-01', days_running: 60, variants: null, still_active: null, winner_signal: { level: 'strong', evidence: 'Sixty days.' }, hook: { text: 'I stopped answering the phone', visual: 'A woman at a desk' }, script_summary: 'Two people talk.', structure: [], on_screen_text: [], cta: 'Learn more', landing_url: null, angle: null, why_it_works: 'It looks like a video of anybody.', reusable_skeleton: null, poster: null, video: { on_file: false, from: null, fetch: false } }];
    workspace.patterns = { generated_at: ago(40), coverage: [], patterns: [{ id: 'two-talk', name: 'Two people talk', description: null, skeleton: ['One asks', 'The other says how'], seen_in: ['kayak-01'], strength: 'strong', how_to_adapt: 'A shop owner asks a friend', first_test: { format: 'skit', hook_variants: ['Your phone has not rung once.'], notes: null } }], hypotheses: [{ statement: 'Two people talking beat one', pattern_id: 'two-talk', priority: 'high', metric: 'cost per signup' }], gaps: [] };
    workspace.tests = [{ ...workspace.patterns.hypotheses[0], ad_id: 'kayak-01' }];
  },
  scenes({ creative, chat }) {
    const hooks = SCENES.map(([id, name, say]) => ({ id, name, show: name, say, idea: 'Nobody calls any more.', seconds: 15, place: 'A shop.', follows: 'kayak-01', people: [{ id: 'ana', name: 'Ana' }], lines: [{ id: 'l1', who: 'ana', say, from: 0, to: 2 }] }));
    const each = (value) => Object.fromEntries(hooks.map((hook) => [hook.id, value()]));
    creative.plan = { kind: 'acted', version: 3, generated_at: ago(30), test: { pattern_id: 'two-talk', statement: 'A shop whose phone never rings', metric: 'Signups' }, concept: 'A shop whose phone never rings.', language: 'en', voice: { name: null, why: null }, presenter: null, music: null, hooks, hook_visual: null, beats: [], caption: 'The phone stopped ringing.', landing_url: 'https://canoe.example/', call_to_action: 'SIGN_UP', needs: [], notes: [], words: 43, seconds: 15 };
    creative.drafts = each(() => ({ current: true, made_at: ago(29), seconds: 14, stamp: 1, check: null, sketch: true, scenes: {} }));
    creative.films = each(() => ({ filmed: false, usd: USD, sketch: true }));
    creative.estimate = { usd: USD * 3, lines: [], shared: { usd: 0, lines: [] }, adds: each(() => ({ usd: USD, lines: [{ label: 'Filming the scene', usd: USD, count: 1 }] })), one_usd: each(() => USD), one_pieces: each(() => 1) };
    chat.messages = [{ from: 'claude', text: 'Three scenes, the best bet first.', at: ago(29), run: 'run-0' }];
  },
  fal({ connections }) {
    connections.fal = { connected: true, method: 'oauth', verified: true, status: 'ready', reason: null, account: 'ana (personal)', balance: null, currency: null, billing_url: 'https://fal.example/billing', checked_at: ago(0), expires_at: ahead(1) };
  },
  filmed({ creative }) {
    creative.films[FIRST].filmed = true;
    creative.to_finish = [FIRST];
    creative.estimate.adds[FIRST] = { usd: 0, lines: [] };
    creative.paid = { total_usd: USD, versions: { [FIRST]: USD }, makes: {} };
    creative.production = { status: 'done', started_at: ago(26), finished_at: ago(21), error: null, approved_usd: 4, estimate_usd: USD, spent_usd: USD, step: '1 scene filmed.', plan_hash: 'p1', hooks: [FIRST], piece: null, paid: creative.paid };
  },
  made({ creative, launch }) {
    creative.to_finish = [];
    creative.videos = [video(FIRST)];
    delete creative.estimate.adds[FIRST];
    launch.videos = [{ hook: FIRST, say: SCENES[0][2], show: SCENES[0][1], seconds: 14, kind: 'acted' }];
    launch.plan = { pattern_id: null, statement: 'A shop whose phone never rings', caption: 'The phone stopped ringing.', ad_text: 'The phone stopped ringing.', landing_url: 'https://canoe.example/', call_to_action: 'SIGN_UP', language: 'en' };
  },
  judged(data) {
    data.judge = { ...data.judge, scores: ['stop', 'acting', 'clear', 'ending'].map((key) => ({ key, name: key })), generated_at: ago(15), versions: [{ hook: FIRST, version_hash: `v-${FIRST}`, scores: { stop: 8, acting: 8, clear: 8, ending: 7, overall: 7.8 }, keeps_watching: true, understands: null, gives_it_away: null, weakest: null, problems: [], fix: null }], best: FIRST, ran: null, read: { checks: [], watch: [] }, for_the_planner: [`${FIRST}, free: make the closing card shorter`], at: Date.now() - 15 * MINUTE };
  },
  ready({ launch, creative }) {
    launch.launch = { version: 1, id: '0ae216', created_at: ago(12), plan_hash: creative.plan ? 'p1' : null, pattern_id: null, name: 'A shop whose phone never rings', settings: { mode: 'ad', profile: 'canoe', advertiser_id: '71', identity_id: null, countries: ['US'], daily_budget: 20, days: 7, landing_url: 'https://canoe.example/', hooks: [FIRST], ad_text: 'The phone stopped ringing.', pixel_id: '73', languages: ['en'], excluded_ids: [], goal: 'signups' }, account: { id: '71', name: 'Canoe ads', currency: 'EUR', timezone: 'Etc/GMT-1' }, identity: { id: 'canoe', type: 'BC_AUTH_TT', name: 'Canoe', bc: null }, posts: {}, creatives: {}, campaign: { id: '74', name: 'OpenAdStudio', smart: true }, adgroup: { id: '75', name: 'US', end_date: null, starts_at: ago(12), ends_at: ahead(6), shown: { languages: ['en'], left_out: [] } }, ads: { [FIRST]: { id: '77', ai_label: true, name: FIRST, url: 'https://canoe.example/', state: 'off', note: null, pixel_id: '73', label: SCENES[0][1], say: SCENES[0][2], take: `t-${FIRST}`, on_at: null, kept: true } }, status: 'paused', step: 'Ready, paused', error: null, live_since: null, videos: { [FIRST]: `v-${FIRST}` }, buttons: '71', updated_at: ago(12), checked_at: ago(12) };
    launch.ads = { [FIRST]: { standing: 'off', ahead: 0, daily: 20, ends_at: ahead(6), on: null, more: null } };
    launch.all = { days: 7, daily: 20, currency: 'EUR', amount: 140, ends_at: ahead(6) };
  },
  running({ launch, results }) {
    Object.assign(launch.launch, { status: 'live', step: 'Running', live_since: ago(3 * 24 * 60) });
    Object.assign(launch.launch.ads[FIRST], { state: 'running', on_at: ago(3 * 24 * 60) });
    launch.ads = { [FIRST]: { standing: 'running', ahead: 80, daily: 20, ends_at: ahead(4), on: null, more: null } };
    launch.all = null;
    const read = { spend: 60, impressions: 9100, clicks: 143, signups: 6, ctr: 0.0157, cost_per_signup: 10 };
    results.results = { version: 1, launch_id: '0ae216', pattern_id: null, name: 'A shop whose phone never rings', fetched_at: ago(5), start: '2026-12-20', end: '2026-12-23', currency: 'EUR', rows: [{ hook: FIRST, label: SCENES[0][1], say: SCENES[0][2], show: SCENES[0][1], state: 'running', cpc: 0.42, cpm: 6.6, views_2s: 4000, views_6s: 2000, finished: 500, hold_2s: 0.44, hold_6s: 0.22, finish_rate: 0.055, signups_tiktok: 6, signups_by: 'tiktok', ...read }], totals: read, verdict: { state: 'early', by: null, winner: null, caveat: null, text: 'One ad runs.', hook: null } };
    results.decision = { best: FIRST, each: 10, off: [], saves: 0, more: null, rows: { [FIRST]: { until: null, say: 'keep', brings: 2 } } };
  },
};

/** Nobody runs the ads by itself yet, and what a budget for it would start from. */
const AGENCY = { budget: null, ahead: { all: 60, day: 20 }, limits: { currency: 'EUR', daily: 20, least: 20, most: 2000, days: 30, max_days: 90 }, zone: 'Etc/GMT-1', visiting: null, last: null, visits: 0, did: [], tests: [], facts: [] };
/** An agent that runs the ads inside a budget: what it has done, what it wants to find out and what it learnt. */
export const runByAgent = (more = {}) => (data) => {
  data.agency = {
    ...AGENCY,
    budget: { state: 'on', open: true, total: 300, day: 60, films: 10, currency: 'EUR', until: '2031-01-20', show_first: true, spent: 80, coming: 120, left: 100, today: { spent: 12, may: 40, left: 20 }, camera: { paid: 1.52, left: 8.48 }, ...more },
    last: { id: 'v1', by: 'Claude Code', at: ago(180), ended_at: ago(170), line: 'Nobody bought yet, so I turned one off.', next: ago(-1200) },
    visits: 1,
    did: [{ id: 'd2', at: ago(175), what: 'Turned off “Pick one”', by: 'Claude Code', why: 'One signup for €27.40.', amount: null }, { id: 'd1', at: ago(900), what: 'Turned off “By hand”', by: 'owner', hand: true, why: null }],
    tests: [{ id: 't2', state: 'open', question: 'Does the price bring buyers?', expects: 'One sale.', look: '2031-01-04' }, { id: 't1', state: 'closed', question: 'Does a joke sell?', learned: 'It brings people who never pay.' }],
    facts: [{ id: 'f1', text: 'They buy within a week.', from: 'their payments' }],
  };
};

/** What they save in their AI so that it comes by itself (server/wake.mjs STANDING, whose test holds it). */
export const WORDS = 'You run my ads with the tools of OpenAdStudio. Call its tool status first.';
/** What makes their agent come by itself: Claude, called an hour ago for its morning, which came. */
export const called = ({ to = { door: 'claude', name: 'Claude', host: 'api.anthropic.com', at: ago(3000) }, last = {}, next = ago(-900) } = {}) => (data) =>
  (data.alarm = to.door === 'own' ? { to, next: null, last: null, words: WORDS } : { to, next, last: { at: ago(60), why: ['morning'], ok: true, problem: null, link: null, came: ago(58), late: false, ...last }, words: WORDS });
/** OpenAdStudio draws and cuts the videos itself: any AI will do, with nothing on their computer. */
export const itself = (data) => {
  data.cloud.workshop = true;
  data.cloud.helper = null;
};

/** The state of somebody who has got as far as `step`; `change(data)` makes another one of it. */
export function at(step, change = () => {}) {
  const data = {
    version: '0.3.0',
    serves: 6,
    businesses: [{ id: 'default', name: 'Your business', site: null, current: true }],
    connections: { upload_post: { connected: true, method: 'oauth', email: 'ana@example.com', plan: 'Professional', checked_at: ago(1), tiktok_ad_accounts: 1 }, fal: { connected: false }, engines: [], engine: null },
    workspace: { inputs: null, business: null, competitors: [], competitors_gaps: [], competitors_generated_at: null, ads: [], patterns: null, tests: [] },
    brand: null,
    creative: { tools: { ok: false, problem: 'Videos are drawn and cut on your own computer, by your agent', version: null, ocr: false }, scenes: null, footage: [], reading: false, footage_dir: null, plan: null, problems: [], warnings: [], checks: [], model: null, estimate: null, faces: [], cast: null, advice: [], drafts: {}, films: {}, listener: 'none', to_finish: [], film_price: 0.16, production: null, paid: { total_usd: 0, versions: {}, makes: {} }, videos: [], out_dir: null, samples: {} },
    launch: { videos: [], plan: null, launch: null, stale: false, waiting: [], ads: {}, all: null, add: {}, limits: { minDaily: 20, maxDaily: 2000, minDays: 2, maxDays: 30, days: 7, goal: 'traffic', languages: ['en', 'es'], goals: ['clicks', 'signups'] } },
    results: { results: null, decision: null, review: null, review_stale: false, limits: { minImpressions: 1000, minClicks: 30, minSignups: 10 } },
    judge: { scores: [], generated_at: null, versions: [], pairs: [], ranking: [], best: null, ran: null, read: null, must_fix: [], for_the_planner: [], to_record: [], at: null, last: null, waiting: 0 },
    watch: { usd: 0.05, most: {}, versions: [], waiting: 0 },
    panel: { job: null, last: null },
    chat: { messages: [], rounds_left: 2, opinion_rounds: { total: 0, by: {} }, resumes: false },
    agency: { ...AGENCY },
    formats: [],
    fields: { yellow: '#FFD60A', lime: '#C6F432' },
    field: 'yellow',
    active_run: null,
    runs: [],
    asks: [],
    alarm: { to: null, next: null, last: null, words: WORDS },
    cloud: { url: URL_ONLINE, email: 'ana@example.com', storage: 'r2', agents: [], helper: null, least_helper: '0.3.0' },
    requests: [],
  };
  const names = Object.keys(WAY);
  if (!names.includes(step)) throw new Error(`There is no ${step} on the way: ${names.join(', ')}`);
  for (const name of names.slice(0, names.indexOf(step) + 1)) WAY[name](data);
  if (data.workspace.business) data.businesses[0] = { id: 'default', name: 'Canoe', site: 'https://canoe.example/', current: true };
  change(data);
  return data;
}

/** A run at work in a state, its lines read by the page as it follows it. */
export const working = (run) => (data) => {
  data.active_run = run;
  data.runs = [run, ...data.runs];
};
/** A run that ended, the last there was. */
export const ended = (task, status, more = {}) => (data) => {
  data.runs = [agentRun(task, { status, finished_at: ago(0), duration_ms: 1000, ...more }), ...data.runs];
};

// ---------------------------------------------------------------- who answers the page

/** What the person's own agent does, so that asking for it on the page leaves a request. */
const ITS_WORK = ['research-business', 'research-competitors', 'research-ads', 'plan-creatives', 'revise-creatives', 'judge-creatives', 'review-results', 'finish-creatives'];

/** What there is to launch with: a profile, its ad account, a pixel that counts and an audience to leave out. */
export const OPTIONS = {
  options: {
    plan: 'Professional',
    tiktok_allowed: true,
    profiles: [{ username: 'canoe', tiktok: { handle: 'canoe.app', name: 'Canoe', reconnect: false } }],
    accounts: [{ id: '71', name: 'Canoe ads', currency: 'EUR', timezone: 'Etc/GMT-1', default: true, reconnect: false, profiles: ['canoe'] }],
    countries: ['US', 'ES'],
    pixels: [{ id: '73', code: 'C0DE', name: 'Canoe site', active: true, script: null }],
    audiences: [{ id: '74', name: 'Signed up · Canoe site', people: 1800, alike: false, ready: true }],
    interests: [{ id: '81', name: 'Small business' }],
    problem: null,
  },
};

/**
 * A server that knows one person. `state` is what it says; `sent` everything the page asked to change, `asked` how often
 * it asked for anything but the state, and `wrong` what it asked for and the web version does not have. `answers['POST /api/runs']` puts another answer in the place of its own.
 */
export function standIn(state) {
  const server = { state, sent: [], asked: 0, wrong: [], answers: {}, out: false, token: 'page-token' };
  const pieces = {
    'PUT /api/workspace/inputs': () => server.state.workspace,
    'POST /api/workspace/competitors': () => server.state.workspace,
    'PATCH /api/workspace/competitors/*': () => server.state.workspace,
    'PATCH /api/plan': () => ({ creative: server.state.creative }),
    'PUT /api/brand/color': () => ({ brand: server.state.brand }),
    'GET /api/launch/options': () => OPTIONS,
    'POST /api/launch/connect': () => ({ url: 'https://ads.tiktok.example/connect' }),
    'POST /api/launch/pixel': () => ({ ...OPTIONS, pixel: { id: '73' } }),
    'POST /api/launch/audience': () => ({ ...OPTIONS, audience: { id: '74', name: 'Signed up', made: true } }),
    'POST /api/launch/start': () => ({ launch: server.state.launch }),
    'POST /api/launch/pause': () => ({ launch: server.state.launch }),
    'POST /api/launch/refresh': () => ({ launch: server.state.launch }),
    'POST /api/launch/reset': () => ({ launch: server.state.launch }),
    'POST /api/launch/ad/on': () => ({ launch: server.state.launch, results: server.state.results }),
    'POST /api/launch/ad/off': () => ({ launch: server.state.launch, results: server.state.results }),
    'POST /api/results/read': () => ({ results: server.state.results, agency: server.state.agency }),
    'POST /api/agency/budget': ({ body }) => {
      runByAgent({ total: body.total, day: body.day, films: body.films, show_first: body.show_first })(server.state);
      return { agency: server.state.agency };
    },
    'POST /api/agency/stop': () => {
      Object.assign(server.state.agency.budget, { state: 'stopped', open: false, stopped_at: ago(0), stopped_by: 'owner' });
      return { agency: server.state.agency };
    },
    'POST /api/agency/on': () => {
      Object.assign(server.state.agency.budget, { state: 'on', open: true });
      return { agency: server.state.agency };
    },
    'PUT /api/results/signups': () => ({ results: server.state.results }),
    'POST /api/connections/fal/oauth': () => ({ url: 'https://fal.example/authorize' }),
    'POST /api/connections/fal/check': () => server.state.connections,
    'DELETE /api/connections/fal': () => ({ ...server.state.connections, fal: { connected: false } }),
    'POST /api/businesses': () => ({ ok: true }),
    'POST /api/businesses/open': () => ({ ok: true }),
    'POST /auth/sign-out': () => ({ ok: true }),
    'POST /auth/sign-out-everywhere': () => ({ ok: true }),
    'DELETE /auth/account': () => ({ ok: true }),
    'DELETE /oauth/agents/*': ({ last }) => ({ agents: server.state.cloud.agents.filter((agent) => agent.id !== last) }),
    'POST /oauth/agents': ({ body }) => {
      server.state.cloud.agents.push({ id: 'k1', name: body.name, since: ago(0), last: null });
      return { key: 'oas_made-up-for-a-test', id: 'k1', agents: server.state.cloud.agents };
    },
    'PUT /api/agency/alarm': ({ body }) => {
      server.state.alarm = called({ to: body.own ? { door: 'own', name: body.own, host: null, at: ago(0) } : undefined })(server.state);
      return { alarm: server.state.alarm };
    },
    'DELETE /api/agency/alarm': () => {
      server.state.alarm = { to: null, next: null, last: null, words: WORDS };
      return { alarm: server.state.alarm };
    },
    'DELETE /api/requests/*': () => {
      server.state.requests = [];
      return { ok: true };
    },
    'POST /api/asks/*': ({ last }) => {
      server.state.asks = server.state.asks.filter((ask) => ask.id !== last);
      return { done: true, text: 'Done.' };
    },
    'POST /api/runs/*/cancel': () => ({ run: { ...server.state.active_run, status: 'cancelled' } }),
    'GET /api/runs/*': ({ last }) => ({ run: server.state.runs.find((run) => run.id === last) ?? agentRun('plan-creatives', { id: last }), events: [] }),
    'POST /api/runs': ({ body }) => {
      if (ITS_WORK.includes(body.task)) {
        server.state.requests = [{ ...waits(body.task, body.message ?? body.wishes ?? null, 0) }];
        return [202, { request: server.state.requests[0] }];
      }
      const run = agentRun(body.task, { engine: 'openads', agent: undefined });
      working(run)(server.state);
      return [201, { run }];
    },
  };

  const answer = (value) => {
    const [status, body] = Array.isArray(value) ? value : [200, value];
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  server.serve = async (to, { method = 'GET', headers = {}, body } = {}) => {
    const { pathname } = new URL(to, URL_ONLINE);
    if (pathname === '/') return answer([200, `<meta name="openads-token" content="${server.token}">`]);
    const said = typeof body === 'string' ? JSON.parse(body) : (body ?? null);
    if (method !== 'GET') server.sent.push({ ask: `${method} ${pathname}`, body: said, business: headers['x-openads-business'] ?? null });
    if (headers['x-openads-token'] !== server.token) return answer([403, { error: 'Forbidden.' }]);
    if (server.out) return answer([401, { error: 'Sign in again.', signed_out: true }]);
    if (pathname === '/api/state') return answer(server.state);
    server.asked += 1;
    const own = server.answers[`${method} ${pathname}`];
    if (own) return answer(await own(said));
    const parts = pathname.split('/');
    const known = notHere(method, pathname) ? null : Object.keys(pieces).find((name) => {
      const [verb, path] = name.split(' ');
      const wanted = path.split('/');
      return verb === method && wanted.length === parts.length && wanted.every((part, index) => part === '*' || part === parts[index]);
    });
    if (!known) {
      server.wrong.push(`${method} ${pathname}`);
      return answer([404, { error: 'This is not in the web version.' }]);
    }
    return answer(pieces[known]({ body: said, last: decodeURIComponent(parts.at(-1)) }));
  };
  return server;
}
