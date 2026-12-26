// What TikTok has is what a yes is asked for: ads that are set up again with another budget, another country or other
// words are other ads, and a budget, an end or a switch changed in TikTok Ads Manager is read before anything is agreed.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { noFfmpeg, openKit } from './fixtures/web-panel/kit.mjs';

const skip = noFfmpeg();
let kit;
let page;
let one;
let two;

before(async () => {
  if (skip) return;
  kit = await openKit({ scenes: 2 });
  await kit.toVideos();
  [one, two] = kit.ids;
  page = await kit.open();
});
after(async () => {
  page?.close();
  await kit?.it.close();
});

const api = (...asked) => kit.it.page.api(...asked);
/** What is shown on TikTok now: each ad with the budget and the end of its ad group. */
const shown = () => {
  const { ads, adgroups } = kit.tiktok();
  return ads.filter((ad) => ad.secondary_status === 'AD_STATUS_DELIVERY_OK').map((ad) => {
    const group = adgroups.find((item) => item.adgroup_id === ad.adgroup_id);
    return { ad, group, budget: Number(group.budget), ends: group.schedule_end_time };
  });
};
const again = async () => {
  await api('POST', '/api/launch/pause');
  await api('POST', '/api/launch/reset');
};
const type = async (was, now) => {
  const field = [...page.all('input'), ...page.all('textarea')].find((el) => el.value === was);
  assert.ok(field, `no field with ${was}`);
  field.value = now;
  await field.fire('input');
  await page.settle();
};

test('set up again with another budget, country, text and page, they are other ads: the yes is to what TikTok has', { skip }, async () => {
  // Two tabs. This one has the form open; in the other the same person launches first, and the ad is refused halfway.
  await page.go('launch');
  await page.press('Clicks');
  kit.it.world.fault({ service: 'upload-post', where: 'create_ad', kind: 'refuse', status: 400, message: 'The text of the ad is not allowed.', times: 1 });
  const first = await kit.toAds(await kit.settings({ goal: 'clicks', daily_budget: 50 }));
  assert.match(first.run.error, /The text of the ad is not allowed/);
  kit.it.world.clear();
  const before = kit.launched();
  await type('US', 'GB');
  await type('https://slotly.example/', 'https://slotly.example/uk');
  await type('The phone stopped ringing. The chair is still full. Slotly takes the bookings.', 'Now in the UK.');
  await type('7', '3');
  await page.press('Set up the ads');
  await page.press('Yes, set them up');
  await page.until(() => !page.state.data?.active_run && page.find('Turn the ad'), 'the ads');
  await page.press('Turn the ad');
  assert.match(page.words('main'), /€20 a day/);
  await page.press('Yes, spend up to €60');
  const running = shown();
  assert.deepEqual(running.map(({ budget, group }) => [budget, group.targeting_spec.countries]), [[20, ['GB']], [20, ['GB']]]);
  for (const { ad } of running) assert.match(ad.landing_page_url, /^https:\/\/slotly\.example\/uk\?/);
  // What was made before is on file, apart, and spends nothing.
  const launch = kit.launched();
  assert.notEqual(launch.id, before.id);
  assert.deepEqual([launch.earlier, kit.onDisk(`launch/history/${before.id}.json`).adgroup.id], [[before.id], before.adgroup.id]);
  await again();
});

test('one that stopped goes on with what it was made with, and what TikTok has not made yet can be chosen again', { skip }, async () => {
  const settings = await kit.settings({ daily_budget: 30 });
  const refused = async (where) => {
    kit.it.world.fault({ service: 'upload-post', where, kind: 'refuse', times: 9 });
    const { run } = await kit.toAds(settings);
    assert.equal(run.status, 'failed');
    kit.it.world.clear();
    return kit.launched();
  };
  // The ad group was refused: another budget goes in the same campaign.
  const { id, campaign } = await refused('smart_plus_create_adgroup');
  await kit.toAds({ ...settings, daily_budget: 25 });
  let now = kit.launched();
  assert.deepEqual([now.id, now.campaign.id, now.status, now.settings.daily_budget], [id, campaign.id, 'paused', 25]);
  // As it is, there is nothing left to make.
  const groups = kit.tiktok().adgroups.length;
  await kit.toAds({ ...settings, daily_budget: 25 });
  assert.deepEqual([kit.launched().id, kit.tiktok().adgroups.length], [id, groups]);
  await api('POST', '/api/launch/reset');

  // The ad was refused, for its words say: the way to change them is on the card.
  now = await refused('smart_plus_create_ad');
  await page.look();
  await page.go('launch');
  assert.match(page.words('main'), /Launch stopped halfway/);
  await page.press('Change the settings');
  await page.until(() => page.find('Set up the ads'), 'the form');
  assert.notEqual(kit.launched().id, now.id);
});

test('a budget changed in TikTok Ads Manager is read before a yes, for clicks too', { skip }, async () => {
  await kit.toAds(await kit.settings({ goal: 'clicks' }));
  const { launch } = await kit.it.state();
  assert.equal(launch.all.amount, 60);
  await kit.byHand('manage_tiktok_ads', { action: 'smart_plus_update_adgroup', adgroup_id: kit.launched().adgroup.id, params: { budget: 50 } });
  const said = await api('POST', '/api/launch/start', { approved: 60 });
  assert.deepEqual([said.status, shown().length], [400, 0]);
  assert.match(said.body.error, /The amount changed/);
  const now = (await kit.it.state()).launch;
  assert.deepEqual([now.all.amount, now.all.daily], [150, 50]);
  assert.equal((await api('POST', '/api/launch/start', { approved: 150 })).status, 200);
  assert.deepEqual(shown().map(({ budget }) => budget), [50]);
  await again();
});

test('an ad turned off in TikTok Ads Manager leaves its budget: turning on the one beside it is asked for that', { skip }, async () => {
  await kit.toAds(await kit.settings({ hooks: [one, two] }));
  await api('POST', '/api/launch/start', { approved: 60 });
  await api('POST', '/api/launch/ad/off', { hooks: [two] });
  kit.earlier(3);
  const { ads } = kit.launched();
  await page.look();
  await page.go('improve');
  // Beside one that runs it takes from the same money.
  await page.press('Turn on again');
  assert.match(page.words('main'), /It shares The quiet phone’s €20 a day: nothing more is spent\./);
  await kit.byHand('manage_tiktok_ads', { action: 'smart_plus_pause_ad', ad_id: ads[one].id });
  await page.press('Yes, turn it on');
  const [sent] = page.sent.slice(-1);
  assert.deepEqual([sent.to, sent.status, shown().length], ['POST /api/launch/ad/on', 400, 0], sent.said);
  assert.match(sent.said, /The amount changed\. Read it again and confirm\./);
  assert.equal((await kit.it.state()).launch.ads[two].on.amount, 60);
});
