// The video that goes to TikTok is the one that was looked at. The person's computer may send another cut of the same scene
// at any moment: while the server waits for a film or for Upload-Post, or after a launch that stopped with the first one
// uploaded. Its bytes tell them apart; its fingerprint does not, because both are cut from the same film and plan.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { sha } from './fixtures/web-panel/drive.mjs';
import { noFfmpeg, openKit, pause } from './fixtures/web-panel/kit.mjs';

const skip = noFfmpeg();
let kit;
let one;
let two;

before(async () => {
  if (skip) return;
  kit = await openKit({ scenes: 2 });
  [one, two] = kit.ids;
  await kit.write();
  await kit.connectFal();
  await kit.filmed([one]);
  await kit.finish([one]);
});
after(() => kit?.it.close());

const world = () => kit.it.world;
const hashOf = async (hook) => (await kit.seen([hook]))[hook];
/** The hash of the video that an ad on TikTok shows. */
const shownBy = (ad) => {
  const id = /"video_id":"?([^",}]+)/.exec(JSON.stringify(ad))?.[1];
  return kit.tiktok().library.find((file) => String(file.id) === id)?.sha256;
};
/** What was sent to Upload-Post to be published. */
const sent = () => readdirSync(join(kit.it.scratch, 'services', 'files')).map((name) => sha(readFileSync(join(kit.it.scratch, 'services', 'files', name))));
/** Their computer has another cut of a scene ready to send: `land()` sends it. */
async function another(hook, mark) {
  const data = kit.other(mark);
  const { ticket } = await kit.it.begin({ task: 'finish-creatives', hooks: [hook] });
  const uploads = await kit.it.upload(ticket, kit.cutOf(hook, data));
  const raw = kit.raw();
  return {
    hash: sha(data),
    async land() {
      const { body } = await kit.it.send(ticket, { [`creative/out/${hook}.json`]: JSON.stringify(kit.record(raw, hook, data, { take: kit.read.take(raw, hook) })) }, { uploads, reply: 'Cut.' });
      assert.equal(body.ok, true, JSON.stringify(body));
      assert.equal(await hashOf(hook), this.hash);
    },
  };
}

test('a cut that lands while the server waits for a film is not put on TikTok with the yes to the one before', { skip }, async () => {
  const settings = await kit.settings({ hooks: [one] });
  const seen = await kit.seen([one]);
  // Their process ends while fal films the second scene. That film comes by itself later, slowly, and a launch waits for it.
  const asked = () => world().calls({ service: 'fal' }).filter((call) => call.what === 'wait_for_jobs').length;
  const before = asked();
  await kit.film([two]);
  // It asks fal for a film once its number is written down: ended a moment before, nothing would come by itself.
  await kit.when(() => asked() > before, 'fal has it, and its number is kept');
  await kit.kill();
  await kit.back();
  const newer = await another(one, 'cut again');
  world().fault({ service: 'fal', where: 'wait_for_jobs', kind: 'slow', ms: 2500, times: 3 });
  const looking = kit.it.inside('POST', 'due', {});
  await pause(300);
  const launching = kit.it.page.api('POST', '/api/runs', { task: 'launch-ads', launch: settings, seen });
  await pause(500);
  await newer.land();
  const { status, body } = await launching;
  assert.deepEqual([status, body.error], [400, 'The video of “The quiet phone” was made again since you were asked. Look at it first.']);
  assert.deepEqual(kit.tiktok().library, [], 'nothing was uploaded');
  await looking;
  world().clear();
  // Looked at again, it is the one that goes.
  const { run } = await kit.toAds(settings);
  assert.equal(run.status, 'succeeded', run.error);
  assert.equal(shownBy(kit.tiktok().ads[0]), newer.hash);
  assert.equal(kit.launched().creatives[one].sha256, newer.hash);
});

test('a launch that stopped once its video was uploaded takes the newer one, and so does one more ad', { skip }, async () => {
  const again = async () => kit.it.page.api('POST', '/api/launch/reset');
  await again();
  const settings = await kit.settings({ hooks: [one] });
  world().fault({ service: 'upload-post', where: 'smart_plus_create_campaign', kind: 'refuse', times: 1 });
  assert.equal((await kit.toAds(settings)).run.status, 'failed');
  const older = kit.launched().creatives[one];
  assert.ok(older.video_id, 'it was uploaded');
  world().clear();
  const newer = await another(one, 'and once more');
  await newer.land();
  assert.equal((await kit.toAds(settings)).run.status, 'succeeded');
  assert.equal(shownBy(kit.tiktok().ads.at(-1)), newer.hash);
  assert.notEqual(kit.launched().creatives[one].video_id, older.video_id);

  // The same for the ad that goes beside them, which starts to spend by itself.
  await kit.it.page.api('POST', '/api/launch/start', { approved: 60 });
  await kit.finish([two]);
  const add = async () => {
    const { launch } = await kit.it.state();
    const offer = launch.add[two];
    const { status, body } = await kit.it.page.api('POST', '/api/runs', { task: 'add-ad', add: { hook: two, days: offer.days, daily: offer.daily, approved: offer.amount }, seen: await kit.seen([two]) });
    assert.equal(status, 201, JSON.stringify(body));
    return (await kit.it.until(body.run.id)).run;
  };
  world().fault({ service: 'upload-post', where: 'smart_plus_create_campaign', kind: 'refuse', times: 1 });
  assert.equal((await add()).status, 'failed');
  world().clear();
  const second = await another(two, 'the late one again');
  await second.land();
  const { status, error } = await add();
  assert.equal(status, 'succeeded', error);
  assert.equal(shownBy(kit.tiktok().ads.at(-1)), second.hash);
  assert.equal(sha(readFileSync(join(kit.it.ws, 'launch/videos', `${two}.mp4`))), second.hash, 'and it is the one that Launch shows for it');
});

test('what is published is the video of the question, though another lands while Upload-Post is asked for the accounts', { skip }, async () => {
  await kit.it.page.api('POST', '/api/launch/pause');
  await kit.it.page.api('POST', '/api/launch/reset');
  const { ask } = (await kit.ask({ what: 'publish', launch: { public_posts: true, goal: 'clicks', countries: ['US'], scenes: [one] } })).body;
  // What it knew of the accounts is not kept when it sleeps.
  await kit.it.sleep();
  await kit.it.state();
  world().fault({ service: 'upload-post', where: 'accounts', kind: 'slow', ms: 2500, times: 1 });
  const yes = kit.yes(ask);
  await pause(300);
  const newer = await another(one, 'a third');
  await newer.land();
  const { body } = await yes;
  assert.deepEqual([body.done, body.text], [false, 'It changed since you were asked. Nothing was done.'], JSON.stringify(body));
  assert.deepEqual(kit.posts(), []);
  assert.equal(sent().includes(newer.hash), false, 'nothing left for TikTok');
  // Asked again, the yes is to that one.
  const { body: done } = await kit.yes(body.ask);
  assert.equal(done.done, true, JSON.stringify(done));
  await kit.when(() => sent().includes(newer.hash), 'it is sent');
  await kit.it.page.api('POST', `/api/runs/${done.run.id}/cancel`, {});
});
