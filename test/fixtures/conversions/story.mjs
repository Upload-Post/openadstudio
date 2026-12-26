// A shop, from its first question to an ad told by what its sales cost and what they brought back, as its agent goes
// through it: it knows nothing but what the tools of OpenAdStudio say, and does what NEXT of `status` names, with that very
// call. The site is a small one of its own (site.mjs) that runs what the guide gives, and TikTok is made up.
//
// The same story in the local panel (conversions-panel.test.mjs) and in the web version (web-conversions.test.mjs).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { OPENED, YES, once, pieces, somebody } from './site.mjs';

const SITE = 'https://potluck.kitchen';
const ORDER = { id: '1043', total: 49.9, currency: 'USD' };

/**
 * `open()` answers how to go about it there: `world`, the stand-ins; `use(name, args)`, a tool of the agent, which answers
 * `{ text, failed }`; `approved(name, args)`, one that asks for a yes, given; `api(method, path, body)`, the page;
 * `folder`, the business's own; `asked`, whether the owner asks for the code on the page; and `close()`. The shop is ben's.
 */
export const shop = (where, open) => describe(`a shop that sells, ${where}`, () => {
  let it;
  before(async () => {
    it = await open();
  });
  after(() => it?.close());

  const tell = async (name, args = {}) => {
    const { text, failed } = await it.use(name, args);
    assert.equal(failed, false, `${name}: ${text}`);
    return text;
  };
  const refused = async (name, args = {}) => {
    const { text, failed } = await it.use(name, args);
    assert.equal(failed, true, `${name}: ${text}`);
    return text;
  };
  /** What comes next, as whoever reads `status` has it: the words and the call. */
  async function next() {
    const said = await tell('status');
    const [, say, name, args = '{}'] = /^NEXT: (.*)\. Call: ([a-z_]+)(?: (\{.*\}))?$/m.exec(said) ?? assert.fail(said);
    return { say, name, args: JSON.parse(args), said };
  }
  /** The same, when it has to be this very call. */
  async function nextIs(name, args) {
    const step = await next();
    assert.deepEqual([step.name, step.args], [name, args], step.said);
    return step;
  }
  const onDisk = (path) => JSON.parse(readFileSync(join(it.folder, path), 'utf8'));
  const theirs = () => it.world.state().people.ben.tiktok;
  /** Each ad as TikTok has it, by its name on file: what the panel says has to be this. */
  const atTikTok = () => Object.fromEntries(Object.entries(onDisk('launch/launch.json').ads).map(([hook, ad]) => [hook, theirs().ads.find((one) => one.smart_plus_ad_id === ad.id)]));

  test('before its first ad it is asked what it wants from them, and its site suggests sales', async () => {
    const step = await nextIs('conversion', { action: 'set', kind: 'purchase' });
    assert.match(step.say, /^Before the ads are prepared, ask the owner what they want from them: signups, sales, leads, contacts, subscriptions or downloads\. From their site it looks like sales\. Ask too how much they would pay for one at most/);
    assert.doesNotMatch(await tell('conversion', { action: 'see' }), /ttq\.load\('/, 'there is nothing to put on a site yet');

    assert.match(await tell('conversion', { action: 'set', kind: 'purchase', most: 25 }), /^Written down: a sale counts, when a payment goes through, and they would pay 25 for one at most\./);
    const { v, kind, most, set_by: by } = onDisk('conversion.json');
    assert.deepEqual([v, kind, most, by], [1, 'purchase', 25, 'agent']);
    // Its ad account is in dollars, and Upload-Post said so when it was connected.
    assert.match((await next()).said, /^What counts: a sale, when a payment goes through\. They would pay \$25 for one at most$/m);
  });

  test('TikTok never heard a sale, so it cannot look for them: its agent puts the code on the site', async () => {
    let step = await nextIs('conversion', { action: 'check' });
    assert.match(await tell('conversion', step.args), /^(TikTok has not heard a sale yet\.|The ad account has no pixel, so TikTok hears nothing\.)/);
    step = await nextIs('conversion', { action: 'see' });
    assert.match(step.say, /TikTok hears no sale from their site, so it cannot look for sales yet\..*they publish it\..*launch \{"goal":"clicks"\}/);

    // Asked for all the same, nothing is made: TikTok would have nobody to learn from.
    assert.match(await refused('launch', { goal: 'results' }), /cannot look for sales|looks for sales through a pixel/);
    assert.deepEqual([theirs().campaigns, theirs().library], [[], []]);

    if (it.asked) {
      // The page has one button for it, and the agent finds it waiting.
      await it.asked();
      const waiting = await nextIs('conversion', { action: 'see' });
      assert.match(waiting.say, /^They asked for this on the dashboard and are waiting for you to do it: put on their site the code that tells TikTok of each sale/);
    }

    let text = await tell('conversion', { action: 'see' });
    if (!theirs().pixels.length) {
      assert.match(text, /ad account has none/);
      const make = JSON.parse(/conversion (\{"action":"create_pixel"[^}]*\})/.exec(text)[1]);
      assert.deepEqual(make, { action: 'create_pixel', name: 'potluck.kitchen' });
      assert.match(await tell('conversion', make), /^Made: potluck\.kitchen, code C\w{19}\./);
      assert.match(await tell('conversion', make), /^It is there already, so none was made: potluck\.kitchen/, 'nobody can delete one: it is never made twice');
      assert.equal(theirs().pixels.length, 1);
      text = await tell('conversion', { action: 'see' });
    }

    // It does what the guide says, and somebody buys.
    const [pixel] = theirs().pixels;
    const { head, line, post, body } = pieces(text);
    assert.equal(body.event_source_id, pixel.code);
    const buyer = somebody(SITE);
    const door = await buyer.open('/?utm_content=cracked-bowl&ttclid=E.C.P.click', head, OPENED);
    assert.deepEqual(theirs().pixels[0].heard, [], 'nothing before they say yes');
    await door.run(YES);
    const thanks = [head, OPENED, `const order = ${JSON.stringify(ORDER)};`, once(line)];
    for (let turn = 0; turn < 2; turn += 1) await buyer.open('/thanks', ...thanks);
    // Their server tells of the same one.
    Object.assign(body.data[0], { event_time: Math.floor(Date.now() / 1000), event_id: ORDER.id, page: { url: `${SITE}/thanks` }, user: { ttclid: buyer.jar.get('ttclid') }, properties: { value: ORDER.total, currency: ORDER.currency, order_id: ORDER.id } });
    const sent = await fetch(new URL(new URL(post).pathname, it.world.env.OPENADSTUDIO_UPLOAD_POST_API), { method: 'POST', headers: { 'content-type': 'application/json', 'access-token': 'events-token-ben' }, body: JSON.stringify(body) });
    assert.equal((await sent.json()).code, 0);
    const heard = theirs().pixels[0].heard.filter(({ event }) => event !== 'Pageview');
    assert.deepEqual(heard.map(({ event, event_id: id, from, value, currency }) => [event, id, from, value, currency]), [['Purchase', '1043', ['browser', 'server'], 49.9, 'USD']]);
  });

  test('once its code is on the site and TikTok hears it, the ads look for sales', async () => {
    assert.match(await tell('conversion', { action: 'installed', where: 'src/checkout/done.tsx', server: true }), /^Written down: the code is on their site, at src\/checkout\/done\.tsx\. TikTok shows what it heard 2 to 4 hours later\./);
    if (it.asked) assert.deepEqual((await it.api('GET', '/api/state')).requests, [], 'what they asked for is done');
    let step = await nextIs('conversion', { action: 'check' });
    assert.match(await tell('conversion', step.args), /^TikTok hears each sale: 1 from the page and 1 from their server in 30 days, none of them from an ad\./);

    step = await nextIs('launch', { goal: 'results' });
    assert.match(step.say, /prepare the ads on TikTok, looking for sales\. They are made paused/);
    const said = await tell('launch', step.args);
    assert.match(said, /looking for sales, to https:\/\/potluck\.kitchen\//);
    assert.match(said, /OpenAdStudio has not made ads that look for sales before, so TikTok has the last word/);
    assert.match(await it.through(said), /is done\./);

    const { campaigns, adgroups, ads, buttons, pixels } = theirs();
    assert.deepEqual(campaigns.map(({ objective_type: what, operation_status: on }) => [what, on]), [['WEB_CONVERSIONS', 'DISABLE']]);
    assert.deepEqual(adgroups.map(({ optimization_event: event, pixel_id: pixel }) => [event, pixel]), [['SHOPPING', pixels[0].id]]);
    assert.equal(ads.length, 2);
    assert.deepEqual(buttons, [['Shop now', 'Learn more', 'Visit store']].map((names) => buttons[0].filter((one) => names.includes(one))), 'a shop has the buttons of a shop');
    assert.equal(buttons[0][0], 'Shop now');
    const { counts, settings } = onDisk('launch/launch.json');
    assert.deepEqual([counts, settings.goal], ['purchase', 'signups'], 'the word on file stays the one there was');

    step = await next();
    assert.equal(step.name, 'turn_on');
    await it.approved('turn_on', step.args);
    assert.ok(theirs().adgroups.every((group) => group.operation_status === 'ENABLE'));
  });

  test('each ad is told by what its sales cost and what they brought back', async () => {
    it.world.pass(90);
    const { said } = await next();
    const { results, decision } = (await it.api('GET', '/api/state')).results;
    const there = atTikTok();
    assert.equal(results.counts, 'purchase');
    let all = 0;
    for (const row of results.rows) {
      const { spend, brought: { event, count: sales, value: worth } } = there[row.hook];
      assert.ok(event === 'Purchase' && sales > 0, `${row.hook} sold something`);
      all += worth;
      assert.deepEqual([row.signups, row.value, row.spend], [sales, worth, spend], row.hook);
      assert.equal(row.returned, Math.round((worth / spend) * 100) / 100);
      assert.equal(row.cost_per_signup, Math.round((spend / sales) * 100) / 100);
      const line = said.split('\n').find((one) => one.startsWith(`- ${row.hook} `));
      assert.match(line, new RegExp(`spent \\$[\\d.]+ · ${sales} sales? at \\$[\\d.]+ each · worth \\$[\\d.]+, ${String(row.returned).replace('.', '\\.')} times what it spent`));
    }
    assert.equal(results.totals.value, Math.round(all * 100) / 100);
    assert.match(said, /^Ads on TikTok \(all together: \$[\d.]+ spent, \d+ sales worth \$[\d.]+, [\d.]+ times what was spent\):$/m);
    assert.doesNotMatch(said, /signup/i, 'nothing speaks of signups to a shop');
    // The best is the one whose sales cost least, whatever they were worth.
    const cheapest = [...results.rows].sort((one, other) => one.cost_per_signup - other.cost_per_signup)[0].hook;
    assert.equal(decision.best, cheapest);

    const look = await tell('look', { what: 'results' });
    assert.ok(look.includes(`cost per sale: ${results.totals.cost_per_signup}`) && look.includes(`back for each 1 spent: ${results.totals.returned}`), look);
    assert.doesNotMatch(look, /signup/i);
    assert.match(await tell('look', { what: 'ad', id: cheapest }), /sales a day its budget buys: /);
  });

  test('what the owner counted by themselves stands, with what it was worth, and TikTok’s count waits behind it', async () => {
    const [{ hook, spend, value }] = (await it.api('GET', '/api/state')).results.results.rows;
    assert.match(await tell('conversion', { action: 'count', ad: hook, count: 2, value: 180 }), new RegExp(`^Written down: 2 from ${hook}, worth 180\\.`));
    const row = async () => (await it.api('GET', '/api/state')).results.results.rows[0];
    const mine = await row();
    assert.deepEqual([mine.signups, mine.signups_by, mine.value, mine.returned, mine.value_tiktok], [2, 'you', 180, Math.round((180 / spend) * 100) / 100, value]);
    // Taken back on the page, what TikTok counted is there again.
    const other = (await it.api('GET', '/api/state')).results.results.rows[1].hook;
    await it.api('PUT', '/api/results/signups', { signups: { [other]: null } });
    assert.deepEqual([(await row()).signups_by, (await row()).value], ['tiktok', value]);
  });
});
