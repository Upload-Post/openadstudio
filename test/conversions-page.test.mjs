// What the page says and asks for when a business wants something else than signups from its ads (docs/conversions.md): the
// question before the first launch, the code of its site, TikTok hearing it, the launch, and what the ads sold. What it is
// answered with is the server's own record (server/counting.mjs), on a folder of this test.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const HOME = mkdtempSync(join(tmpdir(), 'openads-conversions-page-'));
process.env.OPENADSTUDIO_HOME = HOME;
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY']) delete process.env[name];
globalThis.fetch = async (to) => {
  throw new Error(`Went out: ${to}`);
};

const { BROKEN, NOT_HERE, openPage, wordsOf } = await import('./fixtures/web-page/page.mjs');
const { OPTIONS, SCENES, at, standIn, video, waits } = await import('./fixtures/web-page/states.mjs');
const { KINDS, siteCode, wordsOf: wordsFor } = await import('../server/conversions.mjs');
const { checkConversion, conversionState, isHeard, noteInstalled, readConversion, setConversion } = await import('../server/counting.mjs');
const { decide } = await import('../server/decide.mjs');

const FIRST = SCENES[0][0];
const SENTENCE = 'Do what OpenAdStudio is waiting for';
const CODE = 'C4A1B2C3D4E5F6G7H8J9';
/** The pixel of the site, which TikTok has not heard from, and the same one hearing what `events` say. */
const QUIET = { id: '7300000000000000001', code: CODE, name: 'Canoe site', active: false, script: `<script>ttq.load('${CODE}');</script>`, events: [] };
const hearing = (...events) => ({ ...QUIET, active: true, events: events.map((event) => ({ event, look_for: null })) });

let server = standIn(at('arrived'));
const page = await openPage({ serve: (...how) => server.serve(...how) });
const { core, state } = page;
after(() => {
  page.close();
  rmSync(HOME, { recursive: true, force: true });
});

/**
 * A business that has got as far as `step` opens a page. `pixels` is what its ad account has, `said` what it said that it
 * counts, `cta` the main button of its site, and `local` puts it in the panel of its own computer.
 */
async function open(step, view, { pixels = [QUIET], audiences = [], said = null, installed = null, cta = 'Shop now', local = false, change = () => {} } = {}) {
  rmSync(join(HOME, 'workspaces'), { recursive: true, force: true });
  if (said) setConversion(said);
  if (installed) noteInstalled(installed);
  const data = at(step, (data) => {
    if (data.workspace.business) data.workspace.business.offer.main_cta = cta;
    if (local) {
      for (const name of ['cloud', 'requests']) delete data[name];
      Object.assign(data.connections, { engine: 'claude', engines: [{ id: 'claude', name: 'Claude Code', installed: true, connected: true, logged_in: true }] });
      Object.assign(data.creative, { tools: { ok: true } });
      Object.assign(data.judge, { asked: true });
    }
    data.conversion = conversionState('default', data.workspace.business);
    change(data);
  });
  server = Object.assign(standIn(data), { token: server.token, pixels, audiences });
  // As server/index.mjs answers them.
  const tell = () => ({ conversion: (server.state.conversion = conversionState('default', server.state.workspace.business)) });
  Object.assign(server.answers, {
    'GET /api/launch/options': () => ({ options: { ...OPTIONS.options, pixels: server.pixels.map((pixel) => ({ ...pixel, heard: isHeard(pixel, readConversion()) })), audiences: server.audiences } }),
    'PUT /api/conversion': ({ kind, most }) => (setConversion({ kind, most }), tell()),
    'POST /api/conversion/installed': (body) => (noteInstalled(body), tell()),
    'POST /api/conversion/check': async () => (await checkConversion({ pixels: async () => server.pixels, pixelStats: async () => null }, { pick: (all) => all[0] ?? null }), tell()),
    'POST /api/launch/pixel': () => ((server.pixels = [QUIET]), { ...server.answers['GET /api/launch/options'](), pixel: { id: QUIET.id } }),
    'POST /api/requests': ({ task }) => ((server.state.requests = [waits(task, null, 0)]), [202, { request: server.state.requests[0] }]),
  });
  server.tell = tell;
  page.kept.clear();
  await page.reload(view);
}
const asked = () => server.sent.map((one) => one.ask);
const lastSent = () => server.sent.at(-1);
/** The lines of one element, each of them a part of it: a choice and what is said under it, a figure and what it is made of. */
const parts = (el) => el.childNodes.map((child) => child.textContent).filter(Boolean).join(' | ');
/** Which of a few choices is the chosen one, by its words. */
const picked = (label) => page.all('.pick').find((el) => el.attributes['aria-label'] === label)?.querySelectorAll('button').filter((el) => el.attributes['aria-checked'] === 'true').map(parts);
/** Where whoever goes by keyboard is. */
const focused = () => globalThis.document.activeElement.attributes['data-key'] ?? null;
/** What they said they want, in the one line it takes afterwards. */
const line = () => page.one('.wants-line')?.textContent;

// ---------------------------------------------------------------- 1. signups, as always

test('a business whose pixel hears its signups is asked nothing, and every page says what it said before there was a choice', async () => {
  const heard = [hearing('CompleteRegistration')];
  for (const [step, view] of [['made', 'home'], ['made', 'launch'], ['ready', 'launch'], ['running', 'launch'], ['running', 'improve'], ['running', 'home']]) {
    for (const local of [false, true]) {
      await open(step, view, { pixels: heard, local });
      const now = page.words();
      // A server from before says nothing of what counts, and of its pixels only whether they are in use.
      await open(step, view, { pixels: heard, local, change: (data) => delete data.conversion });
      server.answers['GET /api/launch/options'] = () => ({ options: { ...OPTIONS.options, pixels: [{ ...OPTIONS.options.pixels[0], script: QUIET.script }], audiences: [] } });
      await page.reload(view);
      assert.equal(now, page.words(), `${view} at ${step}, ${local ? 'on this computer' : 'on the web'}`);
      assert.doesNotMatch(now, /\bsales?\b|What do you want from these ads/i);
    }
  }
});

test('a pixel in use of which nobody can say what it hears is as good for signups as it was', async () => {
  await open('made', 'launch', { change: () => {} });
  server.answers['GET /api/launch/options'] = () => ({ options: { ...OPTIONS.options, audiences: [] } });
  await page.reload('launch');
  assert.match(page.words('.next-card'), /Set the budget/);
  assert.deepEqual(picked('What TikTok looks for'), ['Signups | Who signs up on your site']);
});

// ---------------------------------------------------------------- 2. the question

test('before the first launch a business says what it wants: large choices, the one its site suggests first, and the most for one', async () => {
  await open('made', 'launch');
  assert.equal(wordsOf(page.one('.next-card').querySelector('h2')), 'What do you want from these ads?');
  assert.deepEqual(page.all('.wants button').map(parts), [
    'Sales | When a payment goes through | Your site says “Shop now”',
    'Signups | When somebody makes an account',
    'Leads | When somebody sends your form',
    'Contacts | When somebody calls or writes to you',
    'Subscriptions | When somebody starts to pay every month',
    'Downloads | When somebody downloads it from your site',
  ]);
  assert.deepEqual(page.all('.wants button').map((el) => el.attributes['aria-checked']), ['true', 'false', 'false', 'false', 'false', 'false']);
  assert.match(page.words('.wants-most'), /^How much would you pay for one sale, at most\?.*EUR$/);
  assert.equal(page.one('[data-key="w_most"]').value, '10');
  // One question, and one button: the budget comes after it.
  assert.equal(page.all('.next-card .btn').length, 1);
  assert.doesNotMatch(page.words('main'), /budget/i);
  assert.deepEqual(asked(), []);

  await page.press('Leads');
  assert.match(page.words('.wants-most'), /for one lead, at most\?/);
  assert.ok(page.find('I want leads'));
  await page.press('Sales');
  await page.type('[data-key="w_most"]', '');
  assert.equal(page.find('I want sales').disabled, true, 'an amount is missing');
  await page.type('[data-key="w_most"]', '24,50');
  await page.press('I want sales');
  assert.deepEqual(lastSent(), { ask: 'PUT /api/conversion', body: { kind: 'purchase', most: 24.5 }, business: 'default' });
  // From here on it is one line, and what comes next is under it.
  assert.equal(line(), 'You want sales, for €24.50 each at most. Change');
  assert.equal(page.all('.wants').length, 0);
});

test('a site that suggests nothing marks nothing, and the words of its button are not repeated when they are long', async () => {
  await open('made', 'launch', { cta: null });
  assert.equal(parts(page.one('.wants button')), 'Signups | When somebody makes an account');
  assert.equal(page.all('.wants .tag').length, 0);
  await open('made', 'launch', { cta: 'Book your free first visit with our team today' });
  assert.equal(parts(page.one('.wants button')), 'Leads | When somebody sends your form | Your site suggests this');
});

test('what was said can be changed, and the most for one thing is not taken for another', async () => {
  await open('made', 'launch', { said: { kind: 'purchase', most: 60 } });
  await page.press('Change');
  assert.deepEqual([page.one('[data-key="w_most"]').value, focused()], ['60', 'want-purchase']);
  await page.press('Leads');
  assert.equal(page.one('[data-key="w_most"]').value, '', '60 for a sale says nothing of a lead');
  assert.equal(page.find('I want leads').disabled, true);
  await page.press('Leave it as it is');
  assert.deepEqual([line(), focused()], ['You want sales, for €60 each at most. Change', 'wants']);
  assert.deepEqual(asked(), []);
  await page.press('Change');
  await page.press('Leads');
  await page.type('[data-key="w_most"]', '8');
  await page.press('I want leads');
  assert.equal(line(), 'You want leads, for €8 each at most. Change');
  assert.match(page.words('.next-card'), /TikTok cannot hear your leads yet.*Your site has to tell it when somebody sends your form\. Then TikTok looks for whoever leaves their details\./);
});

// ---------------------------------------------------------------- 3. the code, by their agent

test('on the web their agent puts the code on their site, and the page goes on by itself at each step', async () => {
  await open('made', 'launch', { said: { kind: 'purchase', most: 25 } });
  assert.match(page.words('.next-card'), /TikTok cannot hear your sales yet \| Your site has to tell it when a payment goes through\. Then TikTok looks for whoever buys\. \| Ask your agent to put it on your site \| Launch for clicks meanwhile/);
  // Nothing to copy: the agent has the site at hand, and this page does not.
  assert.equal(page.all('.code-bit').length, 0);
  await page.press('Ask your agent to put it on your site');
  assert.deepEqual([asked().at(-1), lastSent().body], ['POST /api/requests', { task: 'count-results' }]);
  assert.match(page.words('.guide'), /put the code that counts your sales on your site, and show it to you before you publish it\..*This page goes on by itself when it is there\./);
  assert.ok(page.words('.tell').includes(SENTENCE));
  assert.equal(page.all('.tell').length, 1);
  // Wherever they are, what waits is the same.
  await page.go('home');
  assert.match(page.words('main'), new RegExp(`${SENTENCE}.*put the code that counts your sales on your site`));
  await page.go('launch');
  await page.press('Take it back');
  assert.match(asked().at(-1), /^DELETE \/api\/requests\//);
  assert.ok(page.find('Ask your agent to put it on your site'));

  // The agent says that it is there.
  await page.press('Ask your agent to put it on your site');
  noteInstalled({ where: 'src/checkout/done.tsx', how: 'code', pixel: CODE });
  server.tell();
  server.state.requests = [];
  await page.look();
  assert.match(page.words('.next-card'), /Waiting for TikTok to hear a sale.*The first one on your site is enough, and one of your own counts\..*Check now.*On your site since .*: src\/checkout\/done\.tsx\./);
  await page.go('home');
  assert.match(page.words('main'), /Waiting for TikTok to hear a sale/);
  await page.go('launch');
  await page.press('Check now');
  assert.match(page.words(), /Nothing yet\./);
  assert.match(page.words('.next-card'), /Checked/);
  // It does not hear any: the agent has another look, in other words.
  await page.press('Ask your agent to look at it');
  assert.match(page.words('.guide'), /find out why TikTok does not hear your sales\..*This page goes on by itself when TikTok hears one\./);
  server.state.requests = [];
  await page.look();
});

test('a pixel their agent made, heard before this page had read of it, is found by reading them again', async () => {
  await open('made', 'launch', { said: { kind: 'purchase', most: 25 }, pixels: [], installed: { where: 'the theme of the shop', how: 'app' } });
  assert.match(page.words('.next-card'), /Waiting for TikTok to hear a sale/);
  const before = server.asked;
  // Meanwhile, in the terminal: a new pixel, and TikTok hears a sale through it.
  server.pixels = [{ ...hearing('Purchase'), id: '7300000000000000002', name: 'canoe.example' }];
  server.audiences = [{ id: '80', name: 'Bought · canoe.example', people: 1200, alike: false, ready: true }, { id: '81', name: 'Signed up · canoe.example', people: 1200, alike: false, ready: true }];
  await server.answers['POST /api/conversion/check']();
  await page.look();
  assert.ok(server.asked > before, 'the pixels were read again');
  assert.match(page.words('.next-card'), /Set the budget/);
  assert.deepEqual(picked('What TikTok looks for'), ['Sales | Who buys on your site']);
  assert.deepEqual(picked('Who counts the sales'), ['canoe.example | TikTok hears your sales']);
  await page.press('Set up the ads');
  await page.press('Yes, set it up');
  const { launch } = lastSent().body;
  assert.deepEqual([launch.goal, launch.pixel_id, launch.excluded_ids], ['signups', '7300000000000000002', ['80']], 'who bought is left out, and nobody else');
});

test('another thing said in the terminal is what the page asks TikTok’s pixels about', async () => {
  await open('made', 'launch', { pixels: [hearing('CompleteRegistration')] });
  assert.match(page.words('.next-card'), /Set the budget/);
  setConversion({ kind: 'purchase', most: 30 }, { by: 'agent' });
  server.tell();
  await page.look();
  assert.equal(line(), 'You want sales, for €30 each at most. Change');
  assert.match(page.words('.next-card'), /TikTok cannot hear your sales yet/);
});

// ---------------------------------------------------------------- 4. the code, by hand

test('on one’s own computer the two things to copy are there, and saying that they are on the site makes the page wait for TikTok', async () => {
  await open('made', 'launch', { said: { kind: 'purchase', most: 25 }, local: true });
  assert.deepEqual(page.all('.code-bit').map((el) => [parts(el.childNodes[0]), parts(el.childNodes[1])].join(' | ')), ['On every page, in its head | The code of “Canoe site” | Copy', `When a payment goes through | ${siteCode(KINDS.purchase)} | Here “order” is yours: what was paid, in which currency, and its number, so that it counts once. | Copy`]);
  assert.doesNotMatch(page.words('main'), /your agent/i);
  await page.press('Copy the code of the pixel');
  assert.equal(page.copied, QUIET.script);
  await page.press('Copy the code for when a payment goes through');
  assert.equal(page.copied, siteCode(KINDS.purchase));
  await page.press('It is on my site');
  assert.deepEqual(lastSent(), { ask: 'POST /api/conversion/installed', body: { where: 'https://canoe.example/', how: 'code', server: false, pixel: CODE }, business: 'default' });
  assert.deepEqual([readConversion().installed.where, readConversion().pixel], ['https://canoe.example/', CODE]);
  assert.match(page.words('.next-card'), /Waiting for TikTok to hear a sale.*Check now.*Launch for clicks meanwhile.*See the code again/);
  await page.press('See the code again');
  assert.equal(page.all('.code-bit').length, 2);
  await page.press('It is on my site');

  server.pixels = [hearing('CompletePayment')];
  server.audiences = [{ id: '80', name: 'Bought · Canoe site', people: 300, alike: false, ready: false }];
  await page.press('Check now');
  assert.match(page.words(), /TikTok heard a sale\./);
  assert.match(page.words('.next-card'), /Set the budget/);
  assert.deepEqual(picked('What TikTok looks for'), ['Sales | Who buys on your site']);
  assert.match(page.words('.launch-aim'), /Never shown to \| Bought · Canoe site · not ready yet/);
  await page.press('Set up the ads');
  // It is said before it is asked of TikTok, once.
  assert.match(page.words('.ask'), /OpenAdStudio has not launched for sales before: if TikTok says no, you read why, and nothing is spent\./);
  await page.press('Yes, set it up');
  assert.deepEqual([lastSent().body.launch.goal, lastSent().body.launch.excluded_ids], ['signups', []]);
});

test('the code says whose words it uses, whatever is counted', async () => {
  for (const [kind, own, worth] of [['purchase', 'order', true], ['lead', 'lead'], ['contact', 'message'], ['subscription', 'subscription', true], ['download', 'download']]) {
    await open('made', 'launch', { said: { kind, most: 25 }, local: true });
    const [, line] = page.all('.code-bit');
    assert.ok(line.querySelector('code').textContent.includes(`event_id: ${own}.id`), kind);
    assert.equal(line.querySelector('span').textContent, `Here “${own}” is yours: ${worth ? 'what was paid, in which currency, and its number' : 'its number'}, so that it counts once.`);
  }
});

test('without a pixel the first thing is to make one, for nothing', async () => {
  await open('made', 'launch', { said: { kind: 'purchase', most: 25 }, local: true, pixels: [] });
  assert.match(page.words('.next-card'), /TikTok cannot hear your sales yet \| It hears a site through a pixel, and your ad account has none\. One is free\. \| Create a pixel \| Launch for clicks meanwhile/);
  await page.press('Create a pixel');
  assert.deepEqual([asked().at(-1), lastSent().body.name], ['POST /api/launch/pixel', 'canoe.example']);
  assert.equal(page.all('.code-bit').length, 2);
});

// ---------------------------------------------------------------- 5. without waiting

test('nobody has to wait for TikTok: the ads can look for clicks meanwhile, and the way back is there', async () => {
  for (const local of [false, true]) {
    await open('made', 'launch', { said: { kind: 'purchase', most: 25 }, local });
    await page.press('Launch for clicks meanwhile');
    assert.match(page.words('.next-card'), /Set the budget/);
    assert.equal(page.one('.launch-until').textContent, 'TikTok looks for clicks until it hears a sale from your site. See what is missing');
    assert.equal(picked('What TikTok looks for'), undefined, 'there is nothing to choose yet');
    // What is missing is said once.
    assert.doesNotMatch(page.words('.launch-pixel'), /Put its code|Ask your agent/);
    await page.press('Set up the ads');
    assert.doesNotMatch(page.words('.ask'), /has not launched for/);
    await page.press('Yes, set it up');
    assert.equal(lastSent().body.launch.goal, 'clicks');
    await open('made', 'launch', { said: { kind: 'purchase', most: 25 }, local });
    await page.press('Launch for clicks meanwhile');
    await page.press('See what is missing');
    assert.match(page.words('.next-card'), /TikTok cannot hear your sales yet/);
  }
});

// ---------------------------------------------------------------- 6. what the ads sold

/** The ads of a launch that counts `kind`: what each brought and what it was worth, as TikTok says or, with `hand`, as nobody has said yet. */
const sold = (kind, count, value, { hand = false, most = 25 } = {}) => (data) => {
  const { results } = data.results;
  data.launch.counts = wordsFor(KINDS[kind]);
  const round = (number) => Math.round(number * 100) / 100;
  const brought = { signups: hand ? null : count, cost_per_signup: !hand && count ? round(60 / count) : null, ...(KINDS[kind].money ? { value: hand ? null : value, returned: hand || !value ? null : round(value / 60) } : {}) };
  Object.assign(results.rows[0], brought);
  if (hand) for (const key of ['signups_tiktok', 'signups_by']) delete results.rows[0][key];
  else Object.assign(results.rows[0], { signups_tiktok: count });
  results.totals = { ...results.totals, ...brought };
  data.results.decision = decide(results.rows, { standing: { [FIRST]: data.launch.ads[FIRST].standing }, daily: { [FIRST]: 20 }, ends: { [FIRST]: data.launch.ads[FIRST].ends_at }, most });
};

/** The two large figures over the table. The spaces that hold a line together are told as any other. */
const figures = () => page.all('.imp-figures p').map((el) => parts(el).replaceAll('\u00a0', ' '));

test('for sales, what they brought back is in view beside what was spent, in all of the page', async () => {
  await open('running', 'improve', { said: { kind: 'purchase', most: 25 }, change: sold('purchase', 4, 199.6) });
  assert.match(page.words('.guide'), /The quiet phone is your ad\. Nothing to change now\. \| 4 sales at €15\.00 each\. They brought back €199\.60\./);
  assert.deepEqual(figures(), ['Spent | €60.00 | 143 clicks · 4 sales · €15.00 each', 'Brought back | €199.60 | 3.3 times what was spent']);
  assert.deepEqual(page.all('.imp-cols span').map((el) => el.textContent).filter(Boolean), ['A day’s €20 brings', 'Clicks', 'Sales', 'Each', 'Spent', 'Brought back']);
  assert.match(page.words('.imp-row'), /€199\.60.*3\.3 times/);
  assert.doesNotMatch(page.words('main'), /signup/i);
  await page.go('home');
  assert.match(page.words('main'), /The quiet phone is your best ad.*4 sales at €15\.00 each\. They brought back €199\.60\./);
  await page.go('launch');
  assert.match(page.words('main'), /Looking for sales/);
  assert.doesNotMatch(page.words('main'), /signup/i);
});

test('with none sold the page says so, and how much more an ad may spend goes by what they would pay for one', async () => {
  await open('running', 'improve', { said: { kind: 'purchase', most: 25 }, change: sold('purchase', 0, 0) });
  assert.match(page.words('.guide'), /No sales yet\. Give them time\. \| The quiet phone: too early, I decide at €75 spent\./);
  assert.deepEqual(figures(), ['Spent | €60.00 | 143 clicks · 0 sales', 'Brought back | €0.00']);
  assert.match(page.words('.imp-row'), /Wait until €75/);
  await open('running', 'improve', { said: { kind: 'purchase', most: 15 }, change: sold('purchase', 0, 0, { most: 15 }) });
  assert.match(page.words('.guide'), /No sales yet\. I would turn off The quiet phone\. \| Turn off The quiet phone\. €60 spent, no sale\./);
});

test('what they would pay for one is in view under the ads that run, and another amount is another call on them at once', async () => {
  await open('running', 'improve', { said: { kind: 'purchase', most: 25 }, change: sold('purchase', 0, 0) });
  assert.equal(page.one('.imp-most').textContent, 'You would pay €25 at most for one sale. Change');
  await page.press('Change');
  assert.match(page.words('.imp-most'), /How much would you pay for one sale, at most\?.*EUR.*Save.*Leave it as it is/);
  assert.equal(page.one('[data-key="w_most"]').value, '25');
  assert.equal(focused(), 'w_most');
  await page.type('[data-key="w_most"]', '');
  assert.equal(page.find('Save').disabled, true);
  await page.press('Leave it as it is');
  assert.deepEqual([page.one('.imp-most').textContent, server.sent.length, focused()], ['You would pay €25 at most for one sale. Change', 0, 'most']);

  // The server works the call on each ad out again with what they said last.
  server.answers['PUT /api/conversion'] = (body) => {
    setConversion(body);
    sold('purchase', 0, 0, { most: 15 })(server.state);
    return server.tell();
  };
  await page.press('Change');
  await page.type('[data-key="w_most"]', '15');
  await page.press('Save');
  assert.deepEqual([lastSent().ask, lastSent().body], ['PUT /api/conversion', { most: 15 }]);
  assert.deepEqual([page.one('.imp-most').textContent, focused()], ['You would pay €15 at most for one sale. Change', 'most']);
  assert.match(page.words('.guide'), /I would turn off The quiet phone\./);
  assert.deepEqual([readConversion().kind, readConversion().most], ['purchase', 15]);
});

test('a best ad that costs more than they would pay says so: it stays on until they turn it off, and no more days are offered', async () => {
  // Two sales for €60, and TikTok would take more days, or the ad on again.
  const dear = (most) => (data) => {
    const offer = { hook: FIRST, days: 3, daily: 20, currency: 'EUR', amount: 60, ends_at: data.launch.ads[FIRST].ends_at };
    Object.assign(data.launch.ads[FIRST], isRunning(data) ? { more: offer, on: null } : { more: null, on: offer });
    sold('purchase', 2, 90, { most })(data);
  };
  const isRunning = (data) => data.launch.ads[FIRST].standing === 'running';
  for (const local of [false, true]) {
    await open('running', 'improve', { said: { kind: 'purchase', most: 25 }, change: dear(25), local });
    assert.match(page.words('.guide'), /Each sale costs €30\.00\. You would pay €25 at most\. \| The quiet phone is your best ad: 2 sales\. They brought back €90\. It stays on until you turn it off\. \|.* Turn off The quiet phone/);
    assert.match(page.words('.imp-row'), /More than €25.*Turn off/);
    assert.doesNotMatch(page.words('main'), /Nothing to change|More days|Keep/);
    // Whichever page they are on, it is said once.
    await page.go('home');
    assert.match(page.words('.next-card'), /Each sale costs €30\.00 \| You would pay €25 at most\. The quiet phone is your best ad\./);
    await page.go('ads');
    assert.match(page.words('.next-card'), /Each sale costs €30\.00\. You would pay €25 at most\./);

    await page.go('improve');
    server.answers['POST /api/launch/ad/off'] = () => {
      server.state.launch.ads[FIRST].standing = 'off';
      dear(25)(server.state);
      return { launch: server.state.launch, results: server.state.results };
    };
    await page.press('Turn off The quiet phone');
    assert.deepEqual([lastSent().ask, lastSent().body], ['POST /api/launch/ad/off', { hooks: [FIRST] }]);
    assert.match(page.words('.guide'), /Your ads are off\. \| The quiet phone was the best: 2 sales at €30\.00 each, more than the €25 you would pay\. They brought back €90\./);
    // Turned off by mistake, it is put back from its row. Nobody proposes it.
    assert.match(page.words('.imp-row'), /Turn on again/);
    assert.doesNotMatch(page.words('.guide'), /Turn on|on again/);
  }

  // The same numbers, for whoever would pay more.
  await open('running', 'improve', { said: { kind: 'purchase', most: 35 }, change: dear(35) });
  assert.match(page.words('.guide'), /The quiet phone is your ad\. Nothing to change now\. \| 2 sales at €30\.00 each\. They brought back €90\./);
  assert.match(page.words('.imp-row'), /Keep.*More days/);
  // One alone is no price yet: it is told as what it is.
  await open('running', 'improve', { said: { kind: 'purchase', most: 25 }, change: sold('purchase', 1, 49.9) });
  assert.match(page.words('.guide'), /One sale so far, for €60\.00\. You would pay €25 at most\. \| The quiet phone is your best ad: 1 sale\. It brought back €49\.90\./);
});

test('another ad that is worth keeping and costs more than they would pay says so in its row, and is given no more days', async () => {
  const beside = (most) => (data) => {
    const { results } = data.results;
    const { launch } = data.launch;
    sold('purchase', 3, 150)(data);
    launch.ads.second = { ...launch.ads[FIRST], label: 'The second' };
    data.launch.ads.second = { ...data.launch.ads[FIRST], more: { hook: 'second', days: 3, daily: 20, currency: 'EUR', amount: 60, ends_at: data.launch.ads[FIRST].ends_at } };
    results.rows.push({ ...results.rows[0], hook: 'second', label: 'The second', spend: 87, signups: 3, cost_per_signup: 29 });
    data.results.decision = decide(results.rows, { standing: { [FIRST]: 'running', second: 'running' }, daily: { [FIRST]: 20, second: 20 }, most });
  };
  await open('running', 'improve', { said: { kind: 'purchase', most: 25 }, change: beside(25) });
  assert.match(page.words('.imp-rows'), /Keep.*The secondMore than €25/);
  assert.doesNotMatch(page.words('.imp-rows'), /More days/);
  await open('running', 'improve', { said: { kind: 'purchase', most: 30 }, change: beside(30) });
  assert.match(page.words('.imp-rows'), /The secondKeep.*More days/);
});

test('said in a terminal without an amount, the pages say which one goes, and ask for theirs', async () => {
  await open('running', 'improve', { said: { kind: 'purchase' }, change: sold('purchase', 0, 0, { most: 10 }) });
  assert.equal(page.one('.imp-most').textContent, 'You have not said what you would pay for one sale: OpenAdStudio counts on €10. Say it');
  await open('made', 'launch', { said: { kind: 'purchase' } });
  assert.equal(line(), 'You want sales. You have not said what you would pay for one. Say it');
  await page.press('Say it');
  assert.equal(page.one('[data-key="w_most"]').value, '10');
  assert.equal(page.find('I want sales').disabled, false);
});

test('nothing is said of an amount that decides nothing: with nobody asked, of ads made for something else, or with none on', async () => {
  await open('running', 'improve');
  assert.equal(page.one('.imp-most'), null);
  await open('running', 'improve', { said: { kind: 'purchase', most: 25 } });
  assert.equal(page.one('.imp-most'), null);
  await open('running', 'improve', {
    said: { kind: 'purchase', most: 25 },
    change(data) {
      sold('purchase', 1, 49.9)(data);
      data.launch.ads[FIRST].standing = 'off';
    },
  });
  assert.equal(page.one('.imp-most'), null);
});

test('what is not money has no such column, and each thing has its own words', async () => {
  for (const [kind, one, many] of [['lead', 'lead', 'Leads'], ['contact', 'contact', 'Contacts'], ['download', 'download', 'Downloads']]) {
    await open('running', 'improve', { said: { kind, most: 75 }, change: sold(kind, 1, null, { most: 75 }) });
    assert.match(page.words('.guide'), new RegExp(`\\| 1 ${one} at €60\\.00 each\\. \\|`));
    assert.equal(page.words('.imp-totals'), `€60.00 spent · 143 clicks · 1 ${one} · €60.00 each`);
    assert.ok(page.all('.imp-cols span').some((el) => el.textContent === many));
    assert.doesNotMatch(page.words('main'), /signup|Brought back/i);
  }
  await open('running', 'improve', { said: { kind: 'subscription', most: 75 }, change: sold('subscription', 1, 12, { most: 75 }) });
  assert.match(page.words('.guide'), /1 subscription at €60\.00 each\. It brought back €12\./);
});

test('sales nobody counts are typed with what they brought back', async () => {
  await open('running', 'improve', { said: { kind: 'purchase', most: 25 }, change: sold('purchase', null, null, { hand: true }) });
  assert.match(page.words('.guide'), /Which ad brings sales\?.*Type yours below, and I say which to keep\./);
  assert.equal(page.find('Save sales').disabled, true);
  // What they were worth says nothing without how many there were.
  await page.type(`[data-key="va_${FIRST}"]`, '120,5');
  assert.equal(page.find('Save sales').disabled, true);
  await page.type(`[data-key="su_${FIRST}"]`, '3');
  server.answers['PUT /api/results/signups'] = (body) => {
    const [row] = server.state.results.results.rows;
    if (body.hook) Object.assign(row, { signups: body.count, value: body.value, returned: 2.01 });
    else Object.assign(row, { signups: Number(body.signups[FIRST]) });
    return { results: server.state.results };
  };
  await page.press('Save sales');
  assert.deepEqual(server.sent.map((one) => one.body), [{ signups: { [FIRST]: '3' } }, { hook: FIRST, count: 3, value: 120.5 }]);
  assert.match(page.words(), /Sales saved\./);
  assert.deepEqual([page.one(`[data-key="su_${FIRST}"]`).value, page.one(`[data-key="va_${FIRST}"]`).value], ['3', '120.5']);
  assert.equal(page.find('Save sales')?.disabled ?? true, true, 'there is nothing left to save');
});

test('ads that run go on counting what they were made for, whatever the business wants now', async () => {
  await open('running', 'improve', { said: { kind: 'purchase', most: 25 } });
  assert.match(page.words('.guide'), /6 signups at €10\.00 each\./);
  assert.doesNotMatch(page.words('main'), /\bsales?\b/i);
  await page.go('launch');
  assert.match(page.words('main'), /Looking for signups/);
});

// ---------------------------------------------------------------- 7. all of it

// ---------------------------------------------------------------- an ad that ran, once more

const past = () => new Date(Date.now() - 3_600_000).toISOString();
const BOTH = [hearing('CompleteRegistration', 'Purchase')];
const PEOPLE = [['80', 'Paid · canoe.example'], ['81', 'Signed up · canoe.example'], ['82', 'People like them']].map(([id, name]) => ({ id, name, people: 1200, alike: id === '82', ready: true }));
/** Its ad of signups is over, and the plan is of another scene since: the server says how it ran, apart from the videos. */
function itRan({ launch, creative, results }) {
  launch.videos = [{ hook: 'garage', say: SCENES[1][2], show: SCENES[1][1], seconds: 14, kind: 'acted' }];
  creative.videos = [{ ...video('garage'), sha256: 'b'.repeat(64) }, { ...video(FIRST), current: false, sha256: 'c'.repeat(64) }];
  launch.ran = [{ hook: FIRST, ran: true, kind: 'acted', show: SCENES[0][1], say: SCENES[0][2], text: 'What it said there.', page: 'https://canoe.example/calls/', left_out: ['81'], sha256: 'a'.repeat(64) }];
  launch.launch.adgroup.ends_at = past();
  launch.ads[FIRST] = { standing: 'over', ahead: 0, daily: 20, ends_at: past(), on: { hook: FIRST, days: 3, daily: 20, currency: 'EUR', amount: 60, ends_at: past() }, more: null };
  results.decision.more = FIRST;
}
async function openRan(view, how = {}) {
  await open('running', view, { pixels: BOTH, audiences: PEOPLE, change: itRan, ...how });
  // Put away, there is nothing on TikTok any more for this page: what is left is what it was made with.
  server.answers['POST /api/launch/reset'] = () => {
    const { state: all } = server;
    Object.assign(all.launch, { launch: { ...all.launch.launch, id: '0ae217', status: 'draft', ads: {}, campaign: null, adgroup: null, live_since: null }, ads: {}, stale: true });
    all.results = { ...all.results, results: null, decision: null };
    return { launch: all.launch };
  };
}
const value = (key) => page.one(`[data-key="${key}"]`).value;

test('an ad that ran goes again alone: what it looks for is asked, and the rest is as it was', async () => {
  await openRan('launch');
  assert.match(page.words('main'), /This test ended/);
  await page.press('Run it again');
  // It is read once more before it is put away.
  assert.deepEqual(asked(), ['POST /api/launch/refresh', 'POST /api/launch/reset']);
  assert.match(page.words('.next-card'), /What do you want from these ads\?/);
  await page.press('Sales');
  await page.type('[data-key="w_most"]', '60');
  await page.press('I want sales');
  assert.equal(line(), 'You want sales, for €60 each at most. Change');
  assert.deepEqual(picked('What TikTok looks for'), ['Sales | Who buys on your site']);
  assert.deepEqual([value('l_text'), value('l_url')], ['What it said there.', 'https://canoe.example/calls/']);
  await page.press('Set up the ads');
  assert.match(page.words('main'), /Set up the ad, paused\?.*nothing is spent yet.*TikTok is told it is made with AI/);
  await page.press('Yes, set it up');
  const { body } = lastSent();
  assert.deepEqual([body.task, body.launch.hooks, body.launch.goal, body.launch.ad_text, body.launch.landing_url], ['launch-ads', [FIRST], 'signups', 'What it said there.', 'https://canoe.example/calls/']);
  assert.deepEqual(body.launch.excluded_ids, ['80', '81'], 'who paid, and who it was never shown to');
  assert.deepEqual(body.seen, { [FIRST]: 'a'.repeat(64) }, 'the one that ran, not what was made of that scene since');
});

test('with another beside it the words are the ones of the plan, and nobody is left out for it', async () => {
  await openRan('launch', { said: { kind: 'purchase', most: 60 } });
  await page.press('Run it again');
  assert.equal(page.all('.wants').length, 0, 'said once, it is not asked again');
  await page.press('Choose videos');
  assert.deepEqual(page.all('.launch-versions label').map((el) => [parts(el), el.querySelector('input').checked]), [[`The garage | “${SCENES[1][2]}”`, false], [`The quiet phone | “${SCENES[0][2]}”`, true]]);
  assert.match(page.words('main'), /They ran before, and can run again/);
  const tick = async (hook, on) => {
    const box = page.one(`[data-key="l_hook_${hook}"]`);
    box.checked = on;
    await box.fire('change');
  };
  await tick('garage', true);
  assert.deepEqual([value('l_text'), value('l_url')], ['The phone stopped ringing.', 'https://canoe.example/']);
  await page.press('Set up the ads');
  await page.press('Yes, set them up');
  const { launch } = lastSent().body;
  assert.deepEqual([launch.hooks, launch.excluded_ids], [['garage', FIRST], ['80']]);
});

test('with no video made there is still what ran before, and what was on its way goes on', async () => {
  const bare = ({ launch, creative }) => {
    creative.videos = [];
    launch.videos = [];
    creative.films[FIRST].filmed = false;
  };
  await openRan('launch', { said: { kind: 'purchase', most: 60 }, change: (data) => {
    itRan(data);
    bare(data);
    // Put away before, and the page opened again since: nothing of the form is left.
    Object.assign(data.launch, { launch: { ...data.launch.launch, id: '0ae217', status: 'draft', ads: {}, campaign: null, adgroup: null, live_since: null }, ads: {} });
    Object.assign(data.results, { results: null, decision: null });
  } });
  assert.match(page.words('main'), /Make the videos first\..*They ran before, and can run again \| The quiet phone/);
  await page.press('Run it again…');
  assert.deepEqual(asked(), [], 'there is nothing on TikTok to read or to put away');
  assert.deepEqual([value('l_text'), value('l_url')], ['What it said there.', 'https://canoe.example/calls/']);

  // It stopped halfway, and then it is ready: neither waits for a scene of the plan.
  const halfway = (status, ads) => (data) => {
    itRan(data);
    bare(data);
    Object.assign(data.launch.launch, { status, again: [FIRST], live_since: null, ads: ads ? data.launch.launch.ads : {} });
    if (!ads) data.launch.ads = {};
    else data.launch.ads[FIRST] = { standing: 'off', ahead: 0, daily: 40, ends_at: null, on: null, more: null };
    Object.assign(data.results, { results: null, decision: null });
  };
  await openRan('home', { said: { kind: 'purchase', most: 60 }, change: halfway('failed', false) });
  assert.match(page.words('.next-card'), /The launch stopped halfway\..*Continue the launch/);
  await page.go('launch');
  assert.match(page.words('main'), /Launch stopped halfway/);
  assert.doesNotMatch(page.words('main'), /Make the videos first/);
  await openRan('home', { said: { kind: 'purchase', most: 60 }, change: halfway('paused', true) });
  assert.match(page.words('.next-card'), /Your ads are ready.*Turn the ads on/);
});

test('one the plan still has goes again the same way: who paid is left out too, and what was chosen for signups is not taken for it', async () => {
  const still = (data) => {
    itRan(data);
    data.creative.videos = [video('garage'), video(FIRST)];
    data.launch.videos = [{ hook: FIRST, say: SCENES[0][2], show: SCENES[0][1], seconds: 14, kind: 'acted' }, ...data.launch.videos];
    data.launch.ran = [];
    data.launch.launch.settings.excluded_ids = ['81'];
  };
  const kept = () => {
    const { state: all } = server;
    server.answers['POST /api/launch/reset'] = () => {
      Object.assign(all.launch, { launch: { ...all.launch.launch, id: '0ae217', status: 'draft', ads: {}, campaign: null, adgroup: null, live_since: null }, ads: {} });
      all.results = { ...all.results, results: null, decision: null };
      return { launch: all.launch };
    };
  };
  await openRan('launch', { said: { kind: 'purchase', most: 60 }, change: still });
  kept();
  await page.press('Run it again');
  await page.press('Set up the ads');
  await page.press('Yes, set it up');
  assert.deepEqual([lastSent().body.launch.hooks, lastSent().body.launch.excluded_ids], [[FIRST], ['80', '81']]);

  // Both of the plan, looking for sales now: who signed up is just who may buy.
  await openRan('launch', { said: { kind: 'purchase', most: 60 }, change: still });
  kept();
  await server.answers['POST /api/launch/reset']();
  await page.reload('launch');
  await page.press('1 of 2 videos');
  const box = page.one('[data-key="l_hook_garage"]');
  box.checked = true;
  await box.fire('change');
  await page.press('Set up the ads');
  await page.press('Yes, set them up');
  assert.deepEqual([lastSent().body.launch.hooks.length, lastSent().body.launch.excluded_ids], [2, ['80']]);
});

test('once TikTok hears sales, the best ad of a campaign of signups is offered for them, and not more of the same', async () => {
  await openRan('improve', { said: { kind: 'purchase', most: 60 } });
  // Nobody knows yet whether TikTok hears one: the ad goes on being what it was.
  assert.ok(page.find('Turn The quiet phone on again'));
  await server.answers['POST /api/conversion/check']();
  await page.look();
  assert.match(page.words('.guide'), /Your ads are over\..*These ads look for signups, and you want sales now\. A new campaign looks for them with the same video\. Nothing is spent until you turn it on\./);
  await page.go('home');
  assert.match(page.words('.next-card'), /Run The quiet phone again, for sales/);
  await page.go('improve');
  await page.press('Run The quiet phone again for sales…');
  assert.deepEqual([value('l_text'), value('l_url'), page.all('.wants').length], ['What it said there.', 'https://canoe.example/calls/', 0]);
  assert.deepEqual(picked('What TikTok looks for'), ['Sales | Who buys on your site']);
});

test('no page of it says what is missing, nor anything of one’s own computer', async () => {
  const seen = [];
  const read = (what, web) => {
    const said = [page.words(), ...page.labels()].join(' | ');
    seen.push(what);
    for (const wrong of [...BROKEN, ...(web ? NOT_HERE : [])]) assert.doesNotMatch(said, wrong, what);
  };
  const { chosen: _, ...kinds } = { chosen: null, ...KINDS };
  for (const kind of Object.keys(kinds)) {
    for (const local of [false, true]) {
      const said = { kind, most: 25 };
      const where = `${kind} ${local ? 'here' : 'on the web'}`;
      const pages = {
        'the question': [{ said: null }],
        'the code': [{ said }],
        'no pixel': [{ said, pixels: [] }],
        'the wait': [{ said, installed: { where: 'src/done.tsx' } }],
        'the budget': [{ said, pixels: [hearing(KINDS[kind].event)] }],
      };
      for (const [what, [how]] of Object.entries(pages)) {
        for (const view of ['launch', 'home']) {
          await open('made', view, { local, ...how });
          read(`${what}, ${where}, ${view}`, !local);
        }
      }
      // Two of them cost more than what they would pay for one.
      for (const [count, value, hand] of [[4, 199.6, false], [2, 90, false], [0, 0, false], [null, null, true]]) {
        await open('running', 'improve', { local, said, change: sold(kind, count, value, { hand }) });
        read(`${count} of them, ${where}`, !local);
        for (const view of ['launch', 'home']) {
          await page.go(view);
          read(`${count} of them, ${where}, ${view}`, !local);
        }
      }
    }
  }
  assert.equal(seen.length, 6 * 2 * (5 * 2 + 4 * 3));
  assert.deepEqual(server.wrong, []);
});
