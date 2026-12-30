// What a press may do on a page that nobody was looking at a moment before, and what the browser is told of every page.
//
// Whoever comes back to the page has not read yet what is on it: for a second nothing they press may pay, publish or turn
// something on. Nobody lists those buttons here: every button of the pages that have one is pressed, and whatever asks
// the server for one of those things is pressed again just after coming back.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const HOME = mkdtempSync(join(tmpdir(), 'openadstudio-sec-page-'));
process.env.OPENADSTUDIO_HOME = HOME;
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY']) delete process.env[name];
globalThis.fetch = async (to) => {
  throw new Error(`Went out: ${to}`);
};

const { openPage, wordsOf } = await import('./fixtures/web-page/page.mjs');
const { agentRun, at, ended, question, runByAgent, standIn, video } = await import('./fixtures/web-page/states.mjs');
const { securityHeaders } = await import('../server/security.mjs');
const { creativeState } = await import('../server/studio.mjs');

let server = standIn(at('arrived'));
const page = await openPage({ serve: (...how) => server.serve(...how) });
const { state } = page;
// What says a voice out loud. Here nothing is heard.
globalThis.Audio = class {
  play() {
    return Promise.resolve();
  }
  pause() {}
  addEventListener() {}
};
/** The clock of the page. It stands still, however busy this computer is, until a test moves it on. */
const real = performance.now;
let now = 100_000;
performance.now = () => now;
after(() => {
  performance.now = real;
  page.close();
  rmSync(HOME, { recursive: true, force: true });
});

// ---------------------------------------------------------------- the pages with something that pays

const FIRST = 'quiet-phone';
const offer = (hook, amount) => ({ hook, days: 3, daily: 20, currency: 'EUR', amount, ends_at: new Date(Date.now() + 7 * 86_400_000).toISOString() });

/** What the panel of one's own computer is told: nobody signed in, and an engine there. */
const onOwnComputer = (step, change = () => {}) => {
  const { cloud: _cloud, requests: _requests, ...data } = at(step, (all) => {
    Object.assign(all.connections, { engine: 'claude', engines: [{ id: 'claude', name: 'Claude Code', installed: true, connected: true, logged_in: true }] });
    all.creative.tools = { ok: true };
    all.judge.asked = true;
    change(all);
  });
  return data;
};
/** The same with a plan of the other kind, as the server tells of it: a presenter to photograph, a voice to hear and a price. */
async function otherKind() {
  const dir = join(HOME, 'workspaces', 'default', 'creative');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'plan.json'), readFileSync(new URL('./fixtures/keys/generated/plan.json', import.meta.url)));
  const creative = await creativeState();
  return onOwnComputer('fal', (data) => (data.creative = { ...creative, tools: { ok: true }, problems: [] }));
}
const local = await otherKind();
const hook = local.creative.plan.hooks[0].id;

/** Another network a video can go on, with what it comes to. */
const THERE = { ...offer(FIRST, 60), scene: FIRST, label: 'The quiet phone on X', text: 'The phone stopped ringing.', page: 'https://canoe.example/', countries: ['US'], account: { name: 'Canoe', timezone: 'Etc/UTC' } };
const NETWORKS = { x: { id: 'x', name: 'X', manager: 'X Ads Manager', url: 'https://ads.x.example', prefix: 'x_', lacks: null, launch: null, limits: { days: 3, daily: 20 }, known: { account: { name: 'Canoe', currency: 'EUR', timezone: 'Etc/UTC' }, from: { handle: 'canoe' } }, add: { [FIRST]: THERE } } };

/** [what it is, its state, the page, what is open on it] */
const PLACES = [
  ['a scene to film', at('fal'), 'create'],
  ['a film still at fal', onOwnComputer('fal', (data) => (data.creative.films[FIRST].held = true)), 'create'],
  ['a film that fal no longer has', at('fal', (data) => (data.creative.films[FIRST].lost = true)), 'create'],
  ['a filming that was stopped', at('fal', (data) => (data.creative.films[FIRST].doubt = 'stopped')), 'create'],
  ['videos to launch', at('made'), 'launch'],
  ['a launch that stopped halfway', at('made', (data) => {
    const [{ launch }] = [at('ready').launch];
    data.launch.launch = { ...launch, status: 'failed', ads: {}, campaign: { id: '91' }, adgroup: null, error: 'TikTok did not answer.' };
    ended('launch-ads', 'failed', { engine: 'openads' })(data);
  }), 'launch'],
  ['ads that are ready', at('ready'), 'launch'],
  ['more days on offer', at('running', (data) => (data.launch.ads[FIRST].more = offer(FIRST, 60))), 'improve'],
  ['an ad to turn on again', at('running', (data) => (data.launch.ads[FIRST] = { standing: 'off', ahead: 0, daily: 20, ends_at: offer(FIRST, 60).ends_at, on: offer(FIRST, 60), more: null })), 'improve'],
  ['a video to add', at('running', (data) => {
    data.creative.videos.push(video('garage'));
    data.launch.videos.push({ hook: 'garage', say: 'Who is minding the shop?', show: 'The garage', seconds: 14, kind: 'acted' });
    Object.assign(data.launch, { waiting: ['garage'], add: { garage: offer('garage', 60) } });
  }), 'launch'],
  ['a video for another network', at('made', (data) => (data.networks = NETWORKS)), 'launch'],
  ['a question on its page', at('fal', (data) => (data.asks = [question()])), 'yes'],
  ['a question on top of the others', at('fal', (data) => (data.asks = [question()])), 'home'],
  ['what the agent may spend', at('running'), 'improve'],
  ['an agent that was stopped', at('running', runByAgent({ state: 'stopped', open: false, stopped_at: new Date().toISOString(), stopped_by: 'owner' })), 'improve'],
  ['a plan of the other kind', local, 'create'],
  ['its voice', local, 'create', { create_panel: 'chose' }],
  ['a look at a video of it', { ...local, creative: { ...local.creative, videos: [{ ...video(FIRST), hook, kind: undefined, current: true }] } }, 'create', { watch_ask: hook }],
];
const OWN = {
  'GET /api/networks': () => ({ networks: NETWORKS, said: {} }),
  'POST /api/networks/offer': () => ({ offer: THERE }),
  'POST /api/watch': () => ({ watch: local.watch, spent_usd: 0.05 }),
  'POST /api/plan/voice-sample': () => ({ key: 'k', creative: local.creative }),
};

/** What of all the page asked for pays, publishes or turns something on. */
const spends = ({ ask, body }) => {
  if (ask === 'POST /api/runs') return body.task === 'make-creatives' ? body.cap_usd > 0 && body.task : ['launch-ads', 'add-ad', 'put-ad'].includes(body.task) && body.task;
  if (ask.startsWith('POST /api/asks/')) return body.approve === true && 'yes';
  return ['/api/agency/budget', '/api/agency/on', '/api/launch/start', '/api/launch/ad/on', '/api/watch', '/api/plan/voice-sample'].find((path) => ask === `POST ${path}`) ?? false;
};
const spent = () => server.sent.map(spends).filter(Boolean);
const label = (el) => wordsOf(el) || el.attributes['aria-label'];
const usable = () => page.pressables().filter((el) => !el.disabled && !el.attributes.href && el.closest('.rail') === null);

async function open([, data, view, forms = {}]) {
  server = Object.assign(standIn(structuredClone(data)), { answers: { ...OWN } });
  await page.show(view);
  Object.assign(state.forms, forms);
  page.core.render();
  await page.settle();
}
const press = async (el, ms = 5000) => {
  await el.fire('click', { timeStamp: performance.now() + ms });
  await page.settle();
};

const named = (name) => usable().find((el) => label(el) === name);
/** Opens a place and presses what leads to the last of `path`, which is given back and not pressed. */
async function goTo(place, path) {
  await open(place);
  for (const name of path.slice(0, -1)) await press(named(name));
  return named(path.at(-1));
}
/** Every way to spend from a place: the button, or what opens it and then the button. */
async function waysOf(place) {
  const ways = [];
  await open(place);
  const all = [...new Set(usable().map(label))];
  for (const first of all) {
    const button = await goTo(place, [first]);
    if (!button) continue;
    await press(button);
    if (spent().length) {
      ways.push([first]);
      continue;
    }
    if (state.view !== place[2]) continue;
    for (const next of new Set(usable().map(label).filter((name) => !all.includes(name)))) {
      const inside = await goTo(place, [first, next]);
      if (inside) await press(inside);
      if (spent().length) ways.push([first, next]);
    }
  }
  return ways;
}

test('just back at the page, no press pays, publishes or turns anything on; a second later every one does', async (t) => {
  const kinds = new Set();
  const wrong = [];
  let ways = 0;
  for (const place of PLACES) {
    const found = await waysOf(place);
    assert.ok(found.length, `Nothing spends in ${place[0]}: ${page.words()}`);
    for (const path of found) {
      const name = path.at(-1);
      ways += 1;
      for (const how of ['focus', 'visibilitychange']) {
        const el = await goTo(place, path);
        // It has been there for a while, behind another window.
        now += 10_000;
        await page.comeBack(how);
        await press(el, 900);
        if (spent().length) wrong.push(`${place[0]} > ${name}: ${spent()}, just back (${how})`);
        else if (!page.words('.toast').startsWith('You had just come back')) wrong.push(`${place[0]} > ${name}: nothing says why it did nothing`);
        else {
          now += 1100;
          await press(named(name), 0);
          if (!spent().length) wrong.push(`${place[0]} > ${name}: still nothing a second later`);
        }
        for (const kind of spent()) kinds.add(kind);
      }
    }
  }
  assert.deepEqual(wrong, []);
  assert.deepEqual([...kinds].sort(), ['/api/agency/budget', '/api/agency/on', '/api/launch/ad/on', '/api/launch/start', '/api/plan/voice-sample', '/api/watch', 'add-ad', 'launch-ads', 'make-creatives', 'put-ad', 'yes']);
  t.diagnostic(`${ways} ways to spend`);
});

test('a double press on what pays pays nothing, whoever has just come or not', async () => {
  const el = await goTo(PLACES[0], ['Film 1 video · $2.40']);
  now += 10_000;
  await el.fire('click', { timeStamp: performance.now(), detail: 2 });
  await page.settle();
  assert.deepEqual(spent(), []);
  // Another price is another button: it is not taken before it has been there to be read.
  state.data.creative.films[FIRST].usd = 9;
  state.data.creative.estimate.adds[FIRST].usd = 9;
  page.core.render();
  const dearer = usable().find((one) => label(one).startsWith('Film 1 video · $9'));
  await press(dearer, 100);
  assert.deepEqual(spent(), []);
  await press(dearer, 600);
  assert.deepEqual(spent(), ['make-creatives']);
});

// ---------------------------------------------------------------- what an address can make the page say

test('an address that says something was connected is only believed when it is', async () => {
  const says = async (step, search) => {
    server = standIn(at(step));
    page.kept.clear();
    await page.reload(null, { search });
    return page.words('.toast');
  };
  assert.equal(await says('scenes', '?oauth=connected&service=fal'), '', 'fal is not');
  assert.equal(await says('fal', '?oauth=connected&service=fal'), 'fal is connected.');
  assert.equal(await says('scenes', '?oauth=connected&service=upload-post'), 'Upload-Post is connected.');
  assert.match(await says('scenes', '?oauth=denied&service=fal'), /^fal was not connected/);
  assert.equal(location.hash, '#connections');
});

// ---------------------------------------------------------------- what the browser is told

test('every page lets go of whoever opened it, and closes what it does not use', () => {
  const headers = securityHeaders();
  assert.equal(headers['Cross-Origin-Opener-Policy'], 'same-origin');
  for (const name of ['camera', 'microphone', 'geolocation', 'payment']) assert.match(headers['Permissions-Policy'], new RegExp(`(^|, )${name}=\\(\\)(,|$)`));
});
