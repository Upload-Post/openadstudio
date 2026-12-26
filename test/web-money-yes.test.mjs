// A yes on the page is to what the page shows: the script, the ads and their words. An agent works there while the page is
// open, and may have written another script or prepared other ads, at the same price, before the button is pressed. It is
// then refused, the page shows what there is now, and nothing is paid, published or turned on.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
  [one, two] = kit.ids;
  await kit.write();
  await kit.connectFal();
  page = await kit.open('create');
});
after(async () => {
  page?.close();
  await kit?.it.close();
});

const words = () => page.words('main');
const said = () => page.state.toast?.text ?? '';
const last = () => page.sent.at(-1);
/** The agent changes the plan on their computer, and the page does not know yet. */
async function agentWrites(change, message = 'Change it.') {
  const raw = structuredClone(kit.raw());
  change(raw);
  await kit.write(raw, { task: 'revise-creatives', body: { message }, reply: 'Done.' });
}
/** The agent prepares other ads for the same money: ads that are off need no yes. */
async function agentPrepares(launch) {
  const { body } = await kit.ask({ what: 'publish', launch: { scenes: [one], ...launch } });
  assert.ok(body.run, JSON.stringify(body));
  const { run } = await kit.it.until(body.run.id);
  assert.equal(run.status, 'succeeded', run.error);
}
const on = () => kit.tiktok().ads.filter((ad) => ad.secondary_status === 'AD_STATUS_DELIVERY_OK').map((ad) => ad.ad_name);

test('the button that films pays for the script it was read with, and for no other', { skip }, async () => {
  assert.match(words(), /“My phone|“Your phone hasn't rung once\.”/);
  await agentWrites((raw) => {
    raw.hooks[0].lines[0].say = 'Your boss never paid you.';
  });
  await page.press('Film 1 video');
  assert.deepEqual([last().to, last().status], ['POST /api/runs', 400]);
  assert.equal(said(), 'The script of “The quiet phone” changed since you were asked, so nothing was filmed. Look at it first.');
  assert.match(words(), /Your boss never paid you\./, 'the page shows the one there is');

  // A longer one costs more, and still fits in the limit that was approved for the short one.
  const long = join(kit.it.scratch, 'long.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=720x1280:r=2:d=18', '-t', '18', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', long]);
  const short = kit.made.sketch;
  kit.made.sketch = readFileSync(long);
  await agentWrites((raw) => {
    raw.hooks[0].seconds = 18;
  });
  kit.made.sketch = short;
  await page.press('Film 1 video · $2.40');
  assert.deepEqual([last().status, last().body.cap_usd], [400, 3.1]);
  assert.equal(kit.fal()?.spent ?? 0, 0, 'fal was paid nothing');
  // Read again with its own price, it is filmed.
  await page.press('Film 1 video · $2.88');
  assert.equal(last().status, 201, last().said);
  await page.until(() => !page.state.data.active_run, 'the film', 40_000);
  assert.equal(kit.fal().spent, 2.88);
});

test('the yes that turns ads on is to the ads on the page: with others prepared since, none is turned on', { skip }, async () => {
  await kit.filmed([two]);
  await kit.finish([one]);
  await kit.toAds(await kit.settings());
  const first = kit.launched().id;
  await page.look();
  await page.go('launch');
  await page.press('Turn the ad');
  await agentPrepares({ countries: ['GB'], landing_url: 'https://slotly.example/other', ad_text: 'Another offer.' });
  assert.notEqual(kit.launched().id, first);
  await page.press('Yes, spend up to €60');
  assert.deepEqual([last().to, last().status], ['POST /api/launch/start', 400]);
  assert.equal(said(), 'Other ads were prepared since you were asked. Look at them first.');
  assert.deepEqual(on(), []);
  // The question is over, and the page shows the ones there are.
  assert.equal(page.find('Yes, spend up to'), null);
  assert.match(words(), /Adults in GB/);
  await page.press('Turn the ad');
  await page.press('Yes, spend up to €60');
  assert.equal(last().status, 200, last().said);
  assert.deepEqual(on().map((name) => name.endsWith(kit.launched().id)), [true]);
});

test('and so is the yes to one ad, and to what an agent asked', { skip }, async () => {
  const api = (path, body) => kit.it.page.api('POST', path, body);
  await api('/api/launch/pause');
  await page.look();
  await page.go('improve');
  await page.press('Turn The quiet phone on again');
  const { ask } = (await kit.ask({ what: 'turn_on', hook: one })).body;
  await agentPrepares({ countries: ['FR'] });
  const now = kit.launched().id;
  await page.press('Yes, spend up to');
  assert.deepEqual([last().to, last().status], ['POST /api/launch/ad/on', 400]);
  assert.match(said(), /^Other ads were prepared since you were asked/);
  const answer = (await kit.yes(ask)).body;
  assert.deepEqual([answer.done, answer.ask?.amount, answer.text], [false, ask.amount, 'It changed since you were asked. Nothing was done.']);
  assert.deepEqual(on(), []);
  // Asked again, it is about the ads there are.
  assert.equal((await kit.yes(answer.ask)).body.done, true);
  assert.deepEqual(on().map((name) => name.endsWith(now)), [true]);
});

test('one more ad is put on TikTok with the words and the page that were read', { skip }, async () => {
  const campaigns = kit.tiktok().campaigns.length;
  await kit.finish([two]);
  await page.look();
  await page.go('launch');
  await page.press('Add The late lunch · €40 at most');
  assert.match(words(), /It says “The phone stopped ringing\. .*” and opens slotly\.example\./);
  await agentWrites((raw) => Object.assign(raw, { caption: 'We keep your card on file.', landing_url: 'https://slotly.example/pay' }));
  await page.press('Yes, spend up to €40');
  assert.deepEqual([last().to, last().status], ['POST /api/runs', 400]);
  assert.equal(said(), 'What “The late lunch” says, or the page it opens, changed since you were asked. Look at it first.');
  assert.equal(kit.tiktok().campaigns.length, campaigns, 'nothing was made');
  await page.press('Add The late lunch · €40 at most');
  assert.match(words(), /It says “We keep your card on file\.” and opens slotly\.example\/pay\./);
  await page.press('Yes, spend up to €40');
  await page.until(() => !page.state.data.active_run && kit.launched().ads[two]?.id, 'the ad', 40_000);
  assert.equal(kit.launched().ads[two].text, 'We keep your card on file.');
});

test('a public post says what was read under it', { skip }, async () => {
  await kit.it.page.api('POST', '/api/launch/pause');
  await kit.it.page.api('POST', '/api/launch/reset');
  await page.look();
  await page.go('launch');
  await page.press('ClicksWhoever');
  await page.press('Also a post');
  await page.press('Publish ');
  await agentWrites((raw) => {
    raw.caption = 'Nobody reads the small print.';
  });
  await page.press('Yes, publish ');
  assert.deepEqual([last().status, said()], [400, 'The text of the post changed since you were asked. Look at it first.']);
  assert.deepEqual(kit.posts(), []);
});
