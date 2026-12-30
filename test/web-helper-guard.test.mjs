// The helper runs in somebody's own shell, with the panel's own code, which knows how to ask fal for a film and TikTok for
// an ad. Here everything that pays, publishes or signs in is tried from inside it, with keys at hand: nothing may leave.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { asked, sweep } from './fixtures/web-helper/sealed.mjs';

process.env.FAL_KEY = 'not-ours-fal';
process.env.UPLOAD_POST_API_KEY = 'not-ours-upload-post';
process.env.OPENADSTUDIO_CLOUD = '1';
process.env.OPENADSTUDIO_KEY = 'x'.repeat(43);

const config = await import('../server/config.mjs');
const { businessIn, planOf, scene } = await import('./fixtures/web-helper/business.mjs');
const home = process.env.OPENADSTUDIO_HOME;
// Keys of somebody who also has OpenAdStudio on this computer, as today's panel keeps them.
config.writeJson(join(home, 'secrets.json'), { fal_key: 'stored-fal', upload_post_api_key: 'stored-upload-post', fal_oauth: '{"access_token":"stored"}', upload_post_oauth: '{"access_token":"stored"}' });

const { openFetch, readingFetch, shutOff } = await import('../server/helper/guard.mjs');
shutOff();
const { UserError, workspaceDir } = await import('../server/workspace.mjs');
businessIn(workspaceDir('default'), { plan: planOf(scene('quiet-phone')) });

const page = createServer((req, res) => res.end(`${req.method} ${req.headers.authorization ?? 'nobody'}`));
await new Promise((done) => page.listen(0, '127.0.0.1', done));
const here = `http://127.0.0.1:${page.address().port}/`;
after(() => {
  page.closeAllConnections();
  page.close();
  sweep();
});

test('the helper has no key and no sign-in, whatever the shell or the computer has, and cannot keep one', () => {
  assert.equal(config.helping(), true);
  assert.equal(config.cloud(), null);
  for (const name of ['fal_key', 'upload_post_api_key', 'fal_oauth', 'upload_post_oauth']) assert.equal(config.getSecret(name), null, name);
  assert.throws(() => config.setSecret('fal_key', 'x'));
  for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_KEY']) assert.equal(process.env[name], undefined, name);
});

test('nothing that pays, publishes or signs in leaves this computer, even with a key handed to it', async () => {
  const [fal, up, oauth, connections, watch, studio, launch] = await Promise.all(['fal', 'uploadpost', 'oauth', 'connections', 'watch', 'studio', 'launch'].map((name) => import(`../server/${name}.mjs`)));
  const say = { ws: 'default' };
  // Every one of these goes out when the helper does not hold it back: with nothing in its way each one asked fal or Upload-Post.
  const tries = {
    'a film, with a key': () => fal.withFal((client) => client.run([{ endpoint: 'x', input: {} }]), { authorization: 'Key somebody' }),
    'a make': () => studio.produce({ cap: 50, ...say }),
    'a make of one scene': () => studio.produce({ cap: 50, only: ['quiet-phone'], ...say }),
    'the filming': () => studio.filmScenes({ cap: 50, ...say }),
    'a paid look': () => watch.watchWithFal('quiet-phone', 'default', { cap: 50 }),
    'who fal is': () => connections.validateFal('somebody'),
    'who fal is, by the key': () => connections.falAccountByKey('somebody'),
    'who Upload-Post is': () => connections.validateUploadPost('somebody'),
    'who has signed in': () => connections.uploadPostWho('somebody'),
    'an ad account': () => up.withUploadPost((client) => client.accounts?.() ?? client.adAccounts?.() ?? client.ads?.(), { authorization: 'Bearer somebody' }),
    'a post': () => up.withUploadPost((client) => client.uploadVideo({ file: join(home, 'x.mp4') }), { authorization: 'Bearer somebody' }),
    'signing in to Upload-Post': () => oauth.uploadPostOAuth.begin({ redirectUri: `${here}callback` }),
    'signing in to fal': () => oauth.falOAuth.begin({ redirectUri: `${here}callback` }),
    'a launch': () => launch.prepare({ ...say, settings: { landing_url: 'https://slotly.example/' }, videos: ['quiet-phone'] }),
    'a pixel': () => launch.createPixel({ name: 'slotly.example', advertiser: '1' }),
    'an audience': () => launch.createAudience({ kind: 'signups', pixel_id: '12345678', advertiser: '1' }),
  };
  asked.length = 0;
  for (const [name, does] of Object.entries(tries)) {
    let came = null;
    try {
      came = await does();
    } catch (error) {
      assert.ok(error instanceof Error, name);
    }
    assert.ok(came === null || came === undefined || came === false || came.ok === false, `${name} answered ${JSON.stringify(came)}`);
  }
  assert.deepEqual(asked, [], 'something left');
});

test('what draws and cuts may still read a public page, and only read it', async () => {
  assert.equal(await (await fetch(here)).text(), 'GET nobody');
  const refused = (work, name) => assert.rejects(work, (error) => error instanceof UserError && /only draws and hands over/.test(error.message), name);
  asked.length = 0;
  await refused(fetch(here, { method: 'POST' }), 'a POST');
  await refused(fetch(here, { method: 'delete' }), 'a DELETE');
  await refused(fetch(new Request(here, { method: 'PUT', body: 'x' })), 'a Request that writes');
  await refused(fetch(here, { headers: { Authorization: 'Bearer x' } }), 'somebody signed in');
  await refused(fetch(new Request(here, { headers: { cookie: 'a=b' } })), 'a cookie');
  await refused(fetch(here, { headers: [['X-API-Key', 'x']] }), 'a key');
  for (const host of ['fal.run', 'queue.fal.run', 'mcp.fal.ai', 'rest.fal.ai', 'api.upload-post.com', 'mcp.upload-post.com', 'business-api.tiktok.com']) await refused(fetch(`https://${host}/anything`), host);
  assert.deepEqual(asked, []);
  assert.equal(globalThis.fetch, readingFetch);
  assert.notEqual(openFetch, readingFetch);
});
