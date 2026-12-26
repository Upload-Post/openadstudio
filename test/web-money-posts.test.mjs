// A public video cannot be taken back with a click: what is said of one that is on its way, when the launch that sent it
// ends before anybody heard how it went. Upload-Post has it and goes on by itself.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { noFfmpeg, openKit } from './fixtures/web-panel/kit.mjs';

const skip = noFfmpeg();
let kit;
let page;
let settings;

before(async () => {
  if (skip) return;
  kit = await openKit();
  await kit.toVideos();
  settings = await kit.settings({ mode: 'post', goal: 'clicks', pixel_id: null });
  page = await kit.open('launch');
});
after(async () => {
  page?.close();
  await kit?.it.close();
});

const [one] = ['quiet-phone'];
const taken = () => kit.launched()?.posts?.[one]?.request_id;
/** Upload-Post goes on by itself: the stand-in does it when it is asked how it goes, so it is asked by hand. */
const goOn = async (id) => {
  for (let look = 0; look < 2; look += 1) await kit.byHand('get_status', { requestId: id });
};
const words = () => page.words('main');

test('stopped while it is published, the page never says that nothing was published', { skip }, async () => {
  const { body } = await kit.launch(settings);
  await kit.when(taken, 'Upload-Post has the video');
  await page.look();
  await page.press('Stop');
  await kit.it.until(body.run.id);
  await page.until(() => !page.state.data.active_run, 'the end of it');
  // Asked for the first time, Upload-Post is still at it: nobody knows.
  assert.match(words(), /You stopped the launch \| Your video may be public already: look at your TikTok profile first\./);
  assert.doesNotMatch(words(), /Nothing was published/);
  assert.match(await kit.it.next(), /^The launch stopped halfway\. The video may be public already: ask the owner to look at their TikTok profile first\./);
  const { said } = (await kit.it.agent('GET', `/api/runs/${body.run.id}`)).body;
  assert.match(said, /The video may be on the profile all the same/);
  assert.equal(kit.posts().length, 0);
});

test('cut off by a restart it says the same, and once Upload-Post knows, so does the page', { skip }, async () => {
  // It goes on with the post there is, so nothing is published twice.
  const { body } = await kit.launch(settings);
  await kit.when(() => kit.launched().status === 'preparing' && taken(), 'it goes on');
  await kit.kill();
  await goOn(taken());
  assert.equal(kit.posts().length, 1, 'it is public');
  await kit.back();
  await page.until(() => !page.state.data.active_run && /Launch stopped halfway/.test(words()), 'the page after the restart');
  assert.doesNotMatch(words(), /Nothing was published/);
  // The page asked while it was drawn: Upload-Post says that it is out, and it is written down.
  await kit.when(() => kit.launched().posts[one].state === 'published', 'how it ended is known');
  await page.look();
  assert.match(words(), /1 video is already on TikTok; it is not posted again\./);
  assert.equal(taken(), kit.launched().posts[one].request_id);
  assert.equal((await kit.it.state()).runs.find((run) => run.id === body.run.id).status, 'failed');
});

test('a video made again since goes up beside the old one, and whoever says yes is told', { skip }, async () => {
  const raw = structuredClone(kit.raw());
  raw.hooks[0].edit = { ...raw.hooks[0].edit, tail: 0.9, end: 3.5 };
  await kit.write(raw, { task: 'revise-creatives', body: { message: 'Make the end a little longer.' }, reply: 'Done.' });
  await kit.finish([one], { [one]: kit.other('with another end') });
  await page.look();
  await page.go('launch');
  await page.press('ClicksWhoever');
  await page.press('Also a post');
  await page.press('Publish 1 video…');
  assert.match(words(), /Publish 1 video on @slotly\.app\? .*The video you published before stays on your profile\. If you do not want both, delete it in the TikTok app\./);
  const { ask } = (await kit.ask({ what: 'publish', launch: { public_posts: true, goal: 'clicks', countries: ['US'] } })).body;
  assert.match(ask.line, /The video published before stays on the profile\. If they do not want both, they delete it in the TikTok app\./);
});
