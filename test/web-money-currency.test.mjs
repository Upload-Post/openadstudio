// An ad account in won, in pesos or in yen: 20 a day is nothing there, 2,000 is a coffee, and 10 for a signup is a few
// cents. What the form opens with, what it takes and when an ad is told off, on the real page and to the agent.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { noFfmpeg, openKit } from './fixtures/web-panel/kit.mjs';

const skip = noFfmpeg();
let kit;
let page;

before(async () => {
  if (skip) return;
  kit = await openKit({ scenes: 2 });
  await kit.toVideos();
  kit.it.world.person({ id: 'ana', currency: 'KRW', brings: false });
  page = await kit.open('launch');
});
after(async () => {
  page?.close();
  await kit?.it.close();
});

const budget = () => page.all('input').find((el) => el.attributes['data-key'] === 'l_budget');
const type = async (value) => {
  budget().value = value;
  await budget().fire('input');
  await page.settle();
  return page.words('main');
};

test('the form opens with a day of a test in the currency of the account, and takes what is one there', { skip }, async () => {
  assert.equal(budget().value, '30000');
  assert.match(page.words('main'), /Budget a day, KRW/);
  assert.match(page.words('main'), /Up to ₩210,000/);
  assert.equal(page.find('Set up the ads').disabled, false);
  // Written as it is there.
  assert.match(await type('45,000'), /Up to ₩315,000/);
  assert.match(await type('4000000'), /Maximum 3,000,000 a day\./);
  assert.match(await type(''), /Say how much a day\./);
  await type('30000');
  assert.equal(page.find('Set up the ads').disabled, false);
});

test('an agent that says no budget asks for one that TikTok takes there', { skip }, async () => {
  // Prepared and paused, they cost nothing: nobody is asked for a yes.
  const { status, body } = await kit.ask({ what: 'publish', launch: {} });
  assert.ok(status < 300 && body.run, JSON.stringify(body));
  await kit.it.until(body.run.id);
  const { settings, account, status: stands } = kit.launched();
  assert.deepEqual([settings.daily_budget, account.currency, stands], [30_000, 'KRW', 'paused']);
  assert.equal(kit.tiktok().adgroups[0].budget, 30_000);
});

test('an ad that spent the money of a coffee is given time, and one that spent three signups goes off', { skip }, async () => {
  const { launch } = await kit.it.state();
  assert.equal((await kit.it.page.api('POST', '/api/launch/start', { approved: launch.all.amount })).status, 200);
  await page.look();
  await page.go('improve');
  const past = async (hours) => {
    kit.it.world.pass(hours);
    await page.press('Refresh');
    await page.until(() => !page.state.busy.size, 'the numbers');
    return (await kit.it.state()).results;
  };
  // Two ads share 30,000 won a day: 2,500 each in four hours, under two dollars.
  let { decision, results } = await past(4);
  assert.deepEqual([results.currency, decision.off, Object.values(decision.rows).map((row) => row.say)], ['KRW', [], ['wait', 'wait']]);
  assert.equal(Object.values(decision.rows)[0].until, 45_000, 'three signups at 15,000 won, about ten dollars');
  assert.match(page.words('main'), /No signups yet\. Give them time\./);
  ({ decision } = await past(72));
  assert.equal(decision.off.length, 2);
});

test('the most one may cost is said in that currency too, however many zeros it has', { skip }, async () => {
  const { conversion } = await kit.it.state();
  assert.deepEqual([conversion.most, conversion.most_now], [null, 15_000]);
  const said = await kit.it.page.api('PUT', '/api/conversion', { kind: 'signup', most: 250_000 });
  assert.deepEqual([said.status, said.body.conversion.most], [200, 250_000]);
  assert.equal((await kit.it.state()).conversion.most, 250_000, 'and it is still there when it is read again');
  assert.equal((await kit.it.page.api('PUT', '/api/conversion', { most: 900_000_000 })).status, 400);
});
