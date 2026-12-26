// A shop on the page of the web version, over the real gateway and its real process (fixtures/web-panel/drive.mjs): what it
// wants from its ads, the code its agent puts on its site, TikTok hearing a sale, the ads that look for more of them, and
// what they brought back. The shapes the page is given here are the server's own; conversions-page.test.mjs has every word.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, afterEach, before, describe, test } from 'node:test';

import { BROKEN, NOT_HERE, openPage } from './fixtures/web-page/page.mjs';
import { AD, BUSINESS, PATTERNS, SITE, drive, examplePlan, noFfmpeg, pathIn, pause, pictures, sha } from './fixtures/web-panel/drive.mjs';

const SENTENCE = 'Do what OpenAdStudio is waiting for';

describe('a shop, on the page', { skip: noFfmpeg() }, () => {
  const plan = examplePlan();
  const scene = plan.hooks[0].id;
  let it;
  let page;
  /** What the page asked for and was not given. */
  const refused = [];

  const idle = () => !page.state.data?.active_run;
  const onDisk = (path) => JSON.parse(readFileSync(join(it.ws, path), 'utf8'));
  /** The words of a figure or a choice, its parts told apart. */
  const parts = (el) => el.childNodes.map((child) => child.textContent).filter(Boolean).join(' | ').replaceAll('\u00a0', ' ');
  const theirs = () => it.world.state().people.ana.tiktok;

  /** A video that is made, with its scene filmed: as the agent, its helper and fal would leave it. */
  async function madeOne() {
    const made = pictures(join(it.scratch, 'made'), plan.hooks[0].seconds);
    const [{ normalizePlan }, script, studio] = await Promise.all([import('../server/creative.mjs'), import('../server/script.mjs'), import('../server/studio.mjs')]);
    const planOf = (raw) => normalizePlan({ ...raw, kind: 'acted', version: 3 }, []).plan;
    const hash = (raw) => {
      const before = process.env.OPENADSTUDIO_HOME;
      process.env.OPENADSTUDIO_HOME = it.folder;
      try {
        return studio.versionHash(planOf(raw), scene);
      } finally {
        process.env.OPENADSTUDIO_HOME = before;
      }
    };
    const record = (raw, more = {}) => ({ hook: scene, say: 'x', show: 'x', seconds: plan.hooks[0].seconds - 1, bytes: made.cut.length, sha256: sha(made.cut), made_at: new Date().toISOString(), version_hash: hash(raw), kind: 'acted', shots: [{ id: 'l1', kind: 'scene', who: 'client', say: 'Hello', start: 0, seconds: 3 }], pieces: [{ at: 0, from: 0, to: plan.hooks[0].seconds - 1 }], ...more });
    const send = async (ticket, files, more) => {
      const { body, text } = await it.send(ticket, files, more);
      assert.equal(body?.ok, true, text);
    };
    await it.page.api('PUT', '/api/workspace/inputs', SITE);
    await send((await it.begin({ task: 'research-business' })).ticket, { 'business.json': JSON.stringify({ ...BUSINESS, offer: { what: 'Boats made by hand', main_cta: 'Shop now' } }), 'business.md': '# Canoe\n' });
    await it.agent('POST', '/api/workspace/competitors', { name: 'Kayak', url: 'https://kayak.example' });
    await send((await it.begin({ task: 'research-ads', browser: true })).ticket, { 'ads/kayak-01.json': JSON.stringify(AD), 'patterns.json': JSON.stringify(PATTERNS), 'patterns.md': '# Patterns\n' });

    const writing = (await it.begin({ task: 'plan-creatives', from: 'formats' })).ticket;
    const drawn = await it.upload(writing, [
      { path: `creative/sketch/${script.sketchKey(planOf(plan).hooks[0])}.mp4`, data: made.sketch, type: 'video/mp4' },
      { path: `creative/draft/${scene}.mp4`, data: made.cut, type: 'video/mp4' },
      { path: `creative/draft/${scene}.jpg`, data: made.still, type: 'image/jpeg' },
    ]);
    await send(writing, { 'creative/plan.json': JSON.stringify(plan), [`creative/draft/${scene}.json`]: JSON.stringify(record(plan, { draft: true, sketch: true })) }, { uploads: drawn, reply: 'One scene.' });
    await it.page.connectFal('ana');
    const { body } = await it.agent('POST', '/api/asks', { what: 'film', hooks: [scene] });
    await it.page.api('POST', `/api/asks/${body.ask.id}`, { approve: true, amount: body.ask.amount });
    for (let turn = 0; turn < 200 && !it.world.calls({ service: 'fal', what: 'submit_jobs' }).length; turn += 1) await pause(50);
    // The film is on file a moment before the work that asked for it is over, and nothing else begins until then.
    const filmed = ({ creative, active_run: active }) => creative.films[scene].filmed && !active;
    for (let turn = 0; turn < 200 && !filmed(await it.state()); turn += 1) {
      it.world.films();
      await pause(100);
    }
    const raw = onDisk('creative/plan.json');
    const take = script.takeKey(planOf(raw), planOf(raw).hooks[0]);
    const finish = (await it.begin({ task: 'finish-creatives' })).ticket;
    const cut = await it.upload(finish, [
      { path: `creative/out/${scene}.mp4`, data: made.cut, type: 'video/mp4' },
      { path: `creative/out/${scene}.jpg`, data: made.still, type: 'image/jpeg' },
      { path: `creative/out/${scene}-cover.jpg`, data: made.cover, type: 'image/jpeg' },
    ]);
    await send(finish, { [`creative/out/${scene}.json`]: JSON.stringify(record(raw, { take })), [`creative/assets/take-${take}.json`]: JSON.stringify({ heard: [{ text: 'Hello', from: 0, to: 1 }] }) }, { uploads: cut, reply: 'Cut.' });
  }

  before(async () => {
    it = await drive({ services: { filmSeconds: 1 } });
    // Their ad account has a pixel, and their site has never run it.
    it.world.person({ id: 'ana', pixel: false });
    // The agent that signed in, as the gateway tells their process of it.
    await it.inside('PUT', 'agents', { agents: [{ id: 'a1', name: 'Claude Code', since: new Date().toISOString(), last: new Date().toISOString() }] });
    await madeOne();
    page = await openPage({
      token: it.page.token,
      host: '127.0.0.1',
      hurry: 12,
      async serve(to, { method = 'GET', headers = {}, body } = {}) {
        const answer = await it.page.ask(method, to, { headers, body });
        const text = await answer.text();
        if (answer.status >= 400) refused.push(`${method} ${to}: ${answer.status} ${text.slice(0, 200)}`);
        return new Response(text, { status: answer.status });
      },
    });
  });
  after(async () => {
    page?.close();
    await it?.close();
  });
  afterEach(() => {
    assert.deepEqual(refused.splice(0), []);
    for (const word of [...NOT_HERE, ...BROKEN]) assert.doesNotMatch(page.words(), word);
    assert.equal(pathIn(page.words(), it), null);
  });

  test('it says what it wants, the way its own site says it, and what one is worth to it', async () => {
    await page.go('launch');
    await page.until(() => page.one('.wants'), 'the question');
    assert.equal(parts(page.one('.wants button')), 'Sales | When a payment goes through | Your site says “Shop now”');
    assert.equal(page.all('.wants button').length, 6);
    await page.type('[data-key="w_most"]', '25');
    await page.press('I want sales');
    const { kind, most, set_by: by } = onDisk('conversion.json');
    assert.deepEqual([kind, most, by], ['purchase', 25, 'owner']);
    assert.equal(page.one('.wants-line').textContent, 'You want sales, for €25 each at most. Change');
    assert.match(page.words('.next-card'), /TikTok cannot hear your sales yet/);
  });

  test('its agent is told to put the code on its site, and the page goes on when it says that it did', async () => {
    await page.press('Ask your agent to put it on your site');
    assert.ok(page.words('.tell').includes(SENTENCE));
    assert.match(page.words('.guide'), /put the code that counts your sales on your site, and show it to you before you publish it\./);
    assert.match(await it.next(), /conversion \{"action":"see"\}/);
    // It asks for the code, puts it there and says so.
    const { text } = (await it.agent('GET', '/api/agent/conversion')).body;
    assert.match(text, /ttq\.load/);
    assert.equal((await it.agent('POST', '/api/conversion/installed', { where: 'src/checkout/done.tsx', how: 'code', server: false })).status, 200);
    await page.until(() => page.words('.next-card').includes('Waiting for TikTok to hear a sale'), 'the wait');
    assert.match(page.words('.next-card'), /On your site since .*: src\/checkout\/done\.tsx\./);
    assert.deepEqual((await it.state()).requests, []);
    await page.go('home');
    assert.match(page.words('main'), /Waiting for TikTok to hear a sale/);
  });

  test('once TikTok hears a sale the ads look for more of them, and it says once that nobody has tried it here', async () => {
    it.world.pixel({ id: 'ana', event: 'Purchase', value: 49.9, currency: 'EUR' });
    await page.go('launch');
    await page.press('Check now');
    assert.match(page.words(), /TikTok heard a sale\./);
    assert.match(page.words('.next-card'), /Set the budget/);
    assert.equal(onDisk('conversion.json').checked.heard, true);
    const goal = page.all('.pick').find((el) => el.attributes['aria-label'] === 'What TikTok looks for');
    assert.deepEqual(goal.querySelectorAll('button').map((el) => [parts(el), el.attributes['aria-checked']]), [['Sales | Who buys on your site', 'true'], ['Clicks | Whoever taps the most', 'false']]);
    // Who bought is gathered from what the pixel heard, and left out.
    await page.press('Make an audience of who bought');
    assert.match(page.words(), /“Bought · .+” (?:is made|is already)|Never shown to \| .*Bought · /);

    await page.press('Set up the ads');
    assert.match(page.words('.ask'), /OpenAdStudio has not launched for sales before/);
    await page.press('Yes, set it up');
    await page.until(() => idle() && page.find('Turn the ad'), 'the ads', 60_000);
    const { launch } = await it.state();
    assert.deepEqual([launch.launch.counts, launch.counts.many, launch.launch.status], ['purchase', 'sales', 'paused']);
    assert.deepEqual(theirs().adgroups.map((group) => group.optimization_event), ['SHOPPING']);
    assert.equal(theirs().ads.length, 1);
    assert.match(page.words('main'), /Looking for sales/);
  });

  test('what they brought back is beside what was spent, on Improve and on Home', async () => {
    await page.press('Turn the ad');
    await page.press('Yes, spend up to');
    await page.until(() => idle() && page.state.data.launch.launch.status === 'live', 'the ads on');
    it.world.pass(60);
    await page.go('improve');
    await page.press('Refresh');
    const [row] = page.state.data.results.results.rows;
    assert.ok(row.signups > 0 && row.value > 0, JSON.stringify(row));
    const [spent, back] = page.all('.imp-figures p').map(parts);
    assert.match(spent, new RegExp(`^Spent \\| €[\\d.,]+ \\| [\\d,]+ clicks · ${row.signups} sales? · €[\\d.,]+ each$`));
    assert.match(back, /^Brought back \| €[\d.,]+ \| [\d.,]+ times what was spent$/);
    assert.ok(page.all('.imp-cols span').some((el) => el.textContent === 'Sales'));
    assert.match(page.words('.guide'), new RegExp(`${row.signups} sales? at €[\\d.,]+ each\\. (?:They|It) brought back €`));
    assert.doesNotMatch(page.words('main'), /signup/i);
    // What one is worth to them is said under the ads, and can be another while they run.
    assert.equal(page.one('.imp-most').textContent, 'You would pay €25 at most for one sale. Change');
    await page.press('Change');
    await page.type('[data-key="w_most"]', '40');
    await page.press('Save');
    assert.equal(page.one('.imp-most').textContent, 'You would pay €40 at most for one sale. Change');
    const { kind, most, checked } = onDisk('conversion.json');
    assert.deepEqual([kind, most, checked.heard], ['purchase', 40, true]);
    await page.go('home');
    assert.match(page.words('main'), /brought back €/);
    assert.doesNotMatch(page.words('main'), /signup/i);
  });
});
