// Every page of the web version at every point of the way, with nobody choosing what to look at: each word is read and
// each button is pressed. What only the panel of one's own computer has (docs/web.md, "Las cosas que el panel web no
// tiene") must be neither offered nor spoken of, and nothing may be asked of the server that it does not have.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const HOME = mkdtempSync(join(tmpdir(), 'openadstudio-web-sweep-'));
process.env.OPENADSTUDIO_HOME = HOME;
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY']) delete process.env[name];
globalThis.fetch = async (to) => {
  throw new Error(`Went out: ${to}`);
};

const { BROKEN, NOT_HERE, openPage, wordsOf } = await import('./fixtures/web-page/page.mjs');
const { OPTIONS, ago, agentRun, at, ended, question, runByAgent, standIn, video, waits, working } = await import('./fixtures/web-page/states.mjs');

let server = standIn(at('arrived'));
const page = await openPage({ serve: (...how) => server.serve(...how) });
after(() => {
  page.close();
  rmSync(HOME, { recursive: true, force: true });
});

const PAGES = ['home', 'business', 'competitors', 'ads', 'create', 'launch', 'improve', 'connections', 'activity', 'yes', 'how'];
const WAY = ['arrived', 'agent', 'business', 'competitors', 'ads', 'scenes', 'fal', 'filmed', 'made', 'judged', 'ready', 'running'];
const ours = (task) => agentRun(task, { engine: 'openads', agent: undefined });
const nobody = (data) => (data.cloud.agents = []);
const offer = (hook, amount) => ({ hook, days: 3, daily: 20, currency: 'EUR', amount, ends_at: new Date(Date.now() + 7 * 86_400_000).toISOString() });
/** What there is to launch with, other than all of it. */
const choices = (change) => ({ 'GET /api/launch/options': () => ({ options: { ...OPTIONS.options, ...change } }) });

/** [what it is, how far on the way, what else is so, what else is answered]: the way itself, and what can happen on it. */
const STATES = [
  ...WAY.map((step) => [step, step]),
  ...['research-business', 'research-competitors', 'research-ads'].map((task, index) => [`${task} asked`, WAY[index + 1], (data) => (data.requests = [waits(task)])]),
  ...['plan-creatives', 'revise-creatives', 'finish-creatives'].map((task) => [`${task} asked`, 'filmed', (data) => (data.requests = [waits(task, 'Shorter')])]),
  ...['judge-creatives', 'review-results'].map((task) => [`${task} asked`, 'running', (data) => (data.requests = [waits(task)])]),
  ['plan-creatives at work', 'ads', working(agentRun('plan-creatives'))],
  ['revise-creatives at work', 'fal', working(agentRun('revise-creatives'))],
  ['finish-creatives at work', 'filmed', working(agentRun('finish-creatives'))],
  ['make-creatives at work', 'fal', working(ours('make-creatives'))],
  ['launch-ads at work', 'made', working(ours('launch-ads'))],
  ...['research-business', 'plan-creatives', 'make-creatives', 'finish-creatives', 'launch-ads', 'review-results'].map((task, index) => [`${task} failed`, ['agent', 'ads', 'fal', 'filmed', 'made', 'running'][index], ended(task, 'failed', { error: 'It stopped answering.' })]),
  ['a question', 'fal', (data) => (data.asks = [question()])],
  ['a film still at fal', 'fal', (data) => (data.creative.films['quiet-phone'].held = true)],
  ['no sketches', 'scenes', (data) => Object.assign(data.creative, { drafts: {}, films: Object.fromEntries(Object.keys(data.creative.films).map((id) => [id, { filmed: false, usd: 2.4, sketch: false }])) })],
  ['no ffmpeg there', 'filmed', (data) => Object.assign(data.cloud.helper, { ffmpeg: null, chrome: false, whisper: false })],
  ['more days on offer', 'running', (data) => (data.launch.ads['quiet-phone'].more = offer('quiet-phone', 60))],
  ['a video to add', 'running', (data) => {
    data.creative.videos.push(video('garage'));
    data.launch.videos.push({ hook: 'garage', say: 'Who is minding the shop?', show: 'The garage', seconds: 14, kind: 'acted' });
    Object.assign(data.launch, { waiting: ['garage'], add: { garage: offer('garage', 60) } });
  }],
  ['an agent runs the ads', 'running', runByAgent()],
  ['an agent runs the ads, before it came', 'running', (data) => { runByAgent()(data); Object.assign(data.agency, { last: null, visits: 0, did: [], tests: [], facts: [] }); }],
  ['an agent was stopped', 'running', runByAgent({ state: 'stopped', open: false, stopped_at: ago(5), stopped_by: 'owner' })],
  ['a budget that ended', 'running', runByAgent({ open: false, until: ago(1440).slice(0, 10) })],
  ['a video the agent waits to put on', 'running', (data) => { runByAgent()(data); data.asks = [question({ what: 'add_ad', title: 'Add “The garage” to your ads', inside: { why: 'It says the price.' } })]; }],
  ['no profile', 'made', null, choices({ profiles: [], accounts: [], pixels: null, audiences: null })],
  ['no ad account', 'made', null, choices({ accounts: [], pixels: null, audiences: null })],
  ['no pixel', 'made', null, choices({ pixels: [], audiences: [] })],
  ['nobody connected', 'fal', nobody],
  ['nobody connected, ads running', 'running', nobody],
];

const open = async ([, step, change, answers], view) => {
  server = standIn(at(step, change ?? undefined));
  Object.assign(server.answers, answers);
  await page.show(view);
};
const each = async (run) => {
  for (const state of STATES) for (const view of PAGES) await run(state, view, `${state[0]}, ${view}`);
};

test('no page speaks of what only one’s own computer has, nor of nothing at all', async () => {
  const found = new Set();
  await each(async (state, view, where) => {
    await open(state, view);
    // The lines to paste are the only thing that is about a terminal (views/agent.js).
    const terminal = page.one('.link-card') ? [] : [/\bterminal\b/i];
    for (const said of [page.words(), ...page.labels(), document.title]) {
      for (const word of [...NOT_HERE, ...BROKEN, ...terminal]) if (word.test(said)) found.add(`${where}: ${word} in “${said.slice(Math.max(0, said.search(word) - 60), said.search(word) + 60)}”`);
    }
    for (const box of page.all('.page')) for (const part of box.childNodes) if (part.tagName && !wordsOf(part) && !part.querySelector('img, video, progress')) found.add(`${where}: an empty ${part.className || part.tagName}`);
  });
  assert.deepEqual([...found], []);
});

/** Everything a press may change: what is read, what is ticked or chosen, where the page and the cursor are, and what left it. */
const everything = () =>
  JSON.stringify([page.words(), page.root.below.map((el) => [el.className, el.disabled, el.checked, el.value, el.attributes]), location.hash, server.asked, page.gone, page.copied, page.kept.size, document.activeElement.dataset.key]);
/** What is chosen already, and what leads out of the page, change nothing here. */
const chosen = (el) => ['aria-selected', 'aria-pressed', 'aria-checked', 'aria-current'].some((name) => ['true', 'page'].includes(el.attributes[name])) || Boolean(el.attributes.href);

test('every button does something the web version has, and so does what it opens', async (t) => {
  const wrong = new Set();
  let pressed = 0;
  const label = (el) => wordsOf(el) || el.attributes['aria-label'] || el.className;
  /** Presses one of them and says which ones there are after. Ones that lead out of the page are only read. */
  const press = async (el, where) => {
    pressed += 1;
    const before = everything();
    try {
      await el.fire('click');
      await page.settle();
    } catch (error) {
      wrong.add(`${where} > ${label(el)}: ${error.message}`);
    }
    for (const ask of server.wrong.splice(0)) wrong.add(`${where} > ${label(el)}: ${ask}`);
    if (page.state.problem) wrong.add(`${where} > ${label(el)}: ${page.state.problem}`);
    if (everything() === before && !chosen(el)) wrong.add(`${where} > ${label(el)}: nothing`);
  };
  const usable = () => page.pressables().filter((el) => !el.disabled && el.closest('.rail') === null);
  /** Writes something in every field that is empty: a button is pressed with what it sends. */
  const write = async () => {
    for (const { dataset } of page.all('input, textarea').filter((el) => el.attributes.type !== 'checkbox' && !el.value)) {
      const field = page.all('input, textarea').find((el) => el.dataset.key === dataset.key);
      field.value = 'canoe.example';
      await field.fire('input');
    }
  };
  await each(async (state, view, where) => {
    await open(state, view);
    const first = usable().length;
    for (let index = 0; index < first; index += 1) {
      await open(state, view);
      await write();
      const before = new Set(usable().map(label));
      const el = usable()[index];
      const name = `${where} > ${label(el)}`;
      await press(el, where);
      // What a press opened is pressed too; another page is looked at on its own.
      if (page.state.view !== view) continue;
      const opened = usable().map((one, place) => [label(one), place]).filter(([said]) => !before.has(said));
      for (const [said] of opened) {
        await open(state, view);
        await write();
        const again = usable()[index];
        if (!again) break;
        await press(again, where);
        await write();
        const next = usable().find((one) => label(one) === said);
        if (next) await press(next, name);
      }
    }
  });
  assert.deepEqual([...wrong], []);
  assert.ok(pressed > 1000, `Only ${pressed} were pressed.`);
  t.diagnostic(`${pressed} presses`);
});
