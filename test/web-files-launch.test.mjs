// A launch in the web version (server/launch.mjs, server/uploadpost.mjs): TikTok brings each video and its cover from a
// signed address of the store when anybody can open it, and from Upload-Post when nobody outside can. Nothing is cut here,
// and what an ad runs with is kept. Upload-Post and TikTok are the stand-ins of scripts/fake-services.mjs, which fetch what
// they are given and say what came.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';

import { filesWorld } from './fixtures/web-files/world.mjs';

const { world, play, homes, needs, studio, files, realFetch, writeJson, setSecret, workspaceDir, PERSON, KEY, online, helper, sha, scene, file, save, video, picture, filmed, cut, asks, refusal, gate } = await filesWorld();
const launch = await import('../server/launch.mjs');
const ours = await import('../server/ours.mjs');
const { withUploadPost } = await import('../server/uploadpost.mjs');

/** Where the web version is, for whoever is outside: here it leads to the gateway of the tests. */
const OUTSIDE = 'https://openadstudio.example';
const SIX_HOURS = 6 * 3600;
const ana = () => world.state().people.ana.tiktok;
/** What came to the library of the ad account, the last first: `[kind, sha256]`. */
const library = () => ana().library.map(({ kind, sha256 }) => [kind, sha256]).reverse();
const settings = (more = {}) => ({ profile: 'slotly', countries: ['US'], daily_budget: 20, days: 3, ...more });
const inLaunch = (name) => join(workspaceDir(), 'launch', name);
const staged = () => world.calls({ service: 'upload-post', what: 'create_media_upload' }).length;

/** How many files Upload-Post had been sent when the launch of a test began. */
let had = 0;
/** This process is ana's, signed in to Upload-Post, with one scene filmed and finished. `outdoors`: its address is one anybody can open. */
async function ready({ outdoors = false, ...options } = {}) {
  online('ana', options);
  setSecret('upload_post_api_key', 'up-key-ana');
  save(scene('quiet'));
  await filmed('quiet');
  await studio.acceptVideo('default', 'quiet', await cut('quiet', { data: await video({ tone: 300 }) }));
  if (outdoors) process.env.OPENADSTUDIO_URL = OUTSIDE;
  had = staged();
}
const toGateway = (address) => address.replace(OUTSIDE, `http://127.0.0.1:${gate()}`);

/**
 * TikTok outside: it is given an address, and brings the file from it. The stand-in fetches only from this computer, so
 * each address is written down as it was given and then led here.
 */
function outside(lead) {
  const given = [];
  play.reach = (url, init) => {
    const body = typeof init?.body === 'string' ? init.body : '';
    if (!/"action":"upload_(?:video|image)"/.test(body)) return lead.fetch?.(url, init) ?? null;
    const message = JSON.parse(body);
    const { params } = message.params.arguments;
    const name = params.video_url ? 'video_url' : 'image_url';
    given.push(params[name]);
    params[name] = lead.to(params[name]);
    return [url, { ...init, body: JSON.stringify(message) }];
  };
  return given;
}

for (const storage of ['disk', 'r2']) {
  test(`with a server nobody outside can reach, the video and its cover go through Upload-Post (${storage})`, needs, async () => {
    await ready({ storage });
    const before = ana().library.length;
    const made = await launch.prepare({ settings: settings(), pollMs: 1 });
    assert.equal(made.status, 'paused');
    assert.deepEqual([staged() - had, ana().library.length - before], [2, 2]);
    // The whole of both, as they came from the person's computer: nothing was cut on the way.
    assert.deepEqual(library().slice(0, 2), [['image', sha(await picture(1080, 1920))], ['video', studio.madeVideos()[0].sha256]]);
    assert.ok(ana().library.slice(-2).every((item) => item.url.startsWith(world.urls.uploadPost)));
    assert.equal(existsSync(inLaunch('quiet-cover.jpg')), false);
    // What it runs with is kept beside the launch, wherever the files are, and shown from there.
    const own = launch.ownVideoFile('quiet', 'mp4');
    assert.deepEqual([own, files.kept(own).sha256, files.kept(own).where], [inLaunch('videos/quiet.mp4'), studio.madeVideos()[0].sha256, storage === 'r2' ? 'bucket' : 'disk']);
    assert.equal((await launch.launchState()).launch.ads.quiet.kept, true);
    assert.equal(files.kept(launch.ownVideoFile('quiet', 'jpg')).type, 'image/jpeg');
    // Asked for again, nothing is sent or made twice.
    await launch.prepare({ settings: settings(), pollMs: 1 });
    assert.deepEqual([staged() - had, ana().library.length - before, ana().ads.filter((ad) => ad.ad_name.includes(made.id)).length], [2, 2, 1]);
  });
}

test('with a server anybody can reach, TikTok brings them from a signed address of six hours, of the copy nothing is written over', needs, async () => {
  await ready({ outdoors: true });
  const given = outside({ to: toGateway });
  const from = Date.now();
  await launch.prepare({ settings: settings(), pollMs: 1 });
  play.reach = null;
  assert.equal(staged() - had, 0, 'nothing goes through Upload-Post');
  assert.equal(given.length, 2);
  const said = given.map((address) => {
    assert.ok(address.startsWith(`${OUTSIDE}/files/`) && address.length <= 2048, address);
    return files.readSigned(address.split('/files/')[1], KEY);
  });
  assert.deepEqual(said.map(({ p, f, m, t, d }) => [p, f, m, t, d]), [
    [PERSON.ana, 'workspaces/default/launch/videos/quiet.mp4', 'GET', 'video/mp4', undefined],
    [PERSON.ana, 'workspaces/default/creative/out/quiet-cover.jpg', 'GET', 'image/jpeg', undefined],
  ]);
  for (const { e } of said) assert.ok(e >= from + SIX_HOURS * 1000 && e <= Date.now() + SIX_HOURS * 1000);
  const launched = studio.madeVideos()[0].sha256;
  assert.deepEqual(library().slice(0, 2), [['image', sha(await picture(1080, 1920))], ['video', launched]]);
  // Another video takes its place an hour later: whoever opens that address still gets the one that was launched.
  process.env.OPENADSTUDIO_URL = `http://127.0.0.1:${gate()}`;
  save(scene('quiet', { end: { title: 'No calls.', second: 'More haircuts.', button: 'Start free', url: 'slotly.example' } }));
  await studio.acceptVideo('default', 'quiet', await cut('quiet', { data: await video({ tone: 880 }) }));
  const again = await realFetch(toGateway(given[0]));
  assert.equal(sha(Buffer.from(await again.arrayBuffer())), launched);
  assert.notEqual(studio.madeVideos()[0].sha256, launched);
});

test('with the files in a bucket, the address is the bucket’s, also when the server itself is on this computer', needs, async () => {
  await ready({ storage: 'r2' });
  const { OPENADSTUDIO_R2_ENDPOINT: here } = process.env;
  const bucket = 'https://0123456789abcdef.r2.cloudflarestorage.com';
  process.env.OPENADSTUDIO_R2_ENDPOINT = bucket;
  // The bucket is where it was, called by its name of outside: the signatures are made for that name, and it checks them.
  const knock = (address, { method = 'GET', headers } = {}) =>
    new Promise((resolve, reject) => {
      const { host, pathname, search } = new URL(address);
      request(here, { path: pathname + search, method, headers: { ...Object.fromEntries(new Headers(headers)), host }, agent: false }, async (answer) => {
        const parts = [];
        for await (const part of answer) parts.push(part);
        resolve(new Response(answer.statusCode === 204 ? null : Buffer.concat(parts), { status: answer.statusCode, headers: { 'content-type': answer.headers['content-type'] ?? '' } }));
      })
        .on('error', reject)
        .end();
    });
  const given = outside({
    to: (address) => `${here}/through/${encodeURIComponent(address)}`,
    fetch: (url, init) => {
      const through = String(url).startsWith(`${here}/through/`) ? decodeURIComponent(String(url).split('/through/')[1]) : String(url);
      return through.startsWith(bucket) ? knock(through, init) : null;
    },
  });
  await launch.prepare({ settings: settings(), pollMs: 1 });
  play.reach = null;
  process.env.OPENADSTUDIO_R2_ENDPOINT = here;
  assert.equal(staged() - had, 0);
  for (const [index, address] of given.entries()) {
    const { origin, pathname, searchParams } = new URL(address);
    assert.equal(origin, bucket);
    assert.ok(pathname.startsWith(`/${process.env.OPENADSTUDIO_R2_BUCKET}/people/${PERSON.ana}/workspaces/default/${['launch/videos/quiet.mp4', 'creative/out/quiet-cover.jpg'][index]}/`), pathname);
    assert.equal(searchParams.get('X-Amz-Expires'), String(SIX_HOURS));
    assert.ok(address.length <= 2048);
  }
  assert.deepEqual(library().slice(0, 2), [['image', sha(await picture(1080, 1920))], ['video', studio.madeVideos()[0].sha256]]);
});

test('a copy that cannot be made stops no launch, and never leaves the video of another ad in its place', needs, async () => {
  await ready({ outdoors: true });
  // What an earlier launch ran with under the same name.
  await files.keep(inLaunch('videos/quiet.mp4'), await video({ tone: 990 }));
  const own = inLaunch('videos/quiet.mp4');
  const given = outside({ to: toGateway });
  // Its place cannot be written to: a folder stands where the copy is put before it takes the name.
  mkdirSync(join(`${own}.part`, 'x'), { recursive: true });
  try {
    assert.equal((await launch.prepare({ settings: settings(), pollMs: 1 })).status, 'paused');
  } finally {
    rmSync(`${own}.part`, { recursive: true, force: true });
  }
  assert.equal(files.readSigned(given[0].split('/files/')[1], KEY).f, 'workspaces/default/creative/out/quiet.mp4');
  assert.deepEqual(library()[1], ['video', studio.madeVideos()[0].sha256]);
  assert.equal(launch.ownVideoFile('quiet', 'mp4'), null);
});

test('a public post is sent to Upload-Post, wherever the file is', needs, async () => {
  await ready({ storage: 'r2', outdoors: true });
  const posts = world.state().people.ana.posts.length;
  const made = await launch.prepare({ settings: settings({ mode: 'post' }), pollMs: 1 });
  assert.deepEqual([made.status, made.posts.quiet.state, staged() - had, world.state().people.ana.posts.length - posts], ['paused', 'published', 1, 1]);
  assert.equal(launch.ownVideoFile('quiet', 'mp4'), inLaunch('videos/quiet.mp4'));
});

test('a video is put beside the ads that run from the store too, and what works is laid out from there', needs, async () => {
  await ready({ storage: 'r2' });
  const [pixel] = (await launch.launchOptions({ refresh: true })).pixels;
  await launch.prepare({ settings: settings({ goal: 'signups', pixel_id: pixel.id }), pollMs: 1 });
  await launch.start({ approved: (await launch.launchState()).all.amount });
  save(scene('quiet'), scene('late'));
  await filmed('late');
  await studio.acceptVideo('default', 'late', await cut('late', { data: await video({ tone: 360 }) }));
  const { add } = await launch.launchState();
  const before = library().length;
  await launch.addAd({ hook: 'late', days: add.late.days, daily: add.late.daily, approved: add.late.amount });
  assert.equal(library().length, before + 2);
  const late = studio.madeVideos().find((one) => one.hook === 'late');
  assert.deepEqual([library()[1], files.kept(launch.ownVideoFile('late', 'mp4')).sha256], [['video', late.sha256], late.sha256]);
  assert.equal(ana().ads.filter((ad) => ad.operation_status === 'ENABLE' && ad.campaign_id === launch.readLaunch().ads.late.campaign_id).length, 1);

  // The one that brings signups for least is found with its video, which is only in the bucket.
  const run = launch.readLaunch();
  writeJson(join(workspaceDir(), 'results', 'latest.json'), { version: 1, launch_id: run.id, currency: 'EUR', rows: [{ hook: 'quiet', say: 'My phone.', impressions: 5000, clicks: 80, spend: 20, signups: 5, cost_per_signup: 4 }] });
  assert.deepEqual(ours.bestOfOurs(), { id: 'quiet', name: 'quiet', file: launch.ownVideoFile('quiet', 'mp4') });
  assert.equal(existsSync(launch.ownVideoFile('quiet', 'mp4')), false);
  // Gone from beside the launch, the made one stands for it while it is that very video.
  await files.dropKept(launch.ownVideoFile('quiet', 'mp4'));
  assert.deepEqual(ours.bestOfOurs()?.file, studio.videoFile('quiet'));
});

for (const storage of ['disk', 'r2']) {
  test(`an ad that ran goes again from the copy that is kept, which is the one that was seen on the page (${storage})`, needs, async () => {
    await ready({ storage });
    const { unseen } = await import('../server/cloud/routes.mjs');
    const [pixel] = (await launch.launchOptions({ refresh: true })).pixels;
    await launch.prepare({ settings: settings({ goal: 'signups', pixel_id: pixel.id }), pollMs: 1 });
    await launch.start({ approved: (await launch.launchState()).all.amount });
    await launch.pause();
    const ran = files.kept(launch.ownVideoFile('quiet', 'mp4')).sha256;
    // The plan is another one, and the same name is another video in it, which is not the one of the plan either.
    save(scene('late'));
    const [one] = (await launch.launchState()).ran;
    assert.deepEqual([one.hook, one.sha256], ['quiet', ran]);
    await files.dropKept(studio.videoFile('quiet'));
    const yes = { launch: { hooks: ['quiet'] } };
    assert.equal(unseen(yes, { quiet: ran }), null);
    assert.match(unseen(yes, { quiet: '0'.repeat(64) }), /was made again since you opened this page/);

    // Set aside first, as the page does: with days left the one there is would be the very same.
    launch.startOver();
    const before = library().length;
    const made = await launch.prepare({ settings: settings({ goal: 'signups', pixel_id: pixel.id, hooks: ['quiet'] }), seen: { quiet: ran }, pollMs: 1 });
    assert.deepEqual([made.status, made.again, library().length - before], ['paused', ['quiet'], 0]);
    // The ad account has it no more: it leaves again, and its cover is the one that was kept with it.
    launch.startOver();
    const path = inLaunch('launch.json');
    writeJson(path, { ...launch.readLaunch(), creatives: {} });
    for (const name of readdirSync(inLaunch('history'))) writeJson(join(inLaunch('history'), name), { ...JSON.parse(readFileSync(join(inLaunch('history'), name), 'utf8')), creatives: {} });
    await launch.prepare({ settings: settings({ goal: 'signups', pixel_id: pixel.id, hooks: ['quiet'] }), seen: { quiet: ran }, pollMs: 1 });
    assert.deepEqual([library().length - before, library()[1]], [2, ['video', ran]]);
    await assert.rejects(launch.prepare({ settings: settings({ goal: 'signups', pixel_id: pixel.id, hooks: ['quiet'], days: 4 }), seen: { quiet: '0'.repeat(64) }, pollMs: 1 }), /The video of .* was made again since you were asked/);
  });
}

test('whoever draws and cuts publishes nothing', needs, async () => {
  helper();
  await assert.rejects(withUploadPost(async (up) => up.account()), refusal(/^Nothing is published from here/));
  const calls = world.calls({ service: 'upload-post' }).length;
  await assert.rejects(launch.launchOptions({ refresh: true }), refusal(/^Nothing is published from here/));
  assert.equal(world.calls({ service: 'upload-post' }).length, calls);
});

test('an address Upload-Post gives is followed only when it is one to follow', needs, async () => {
  await ready();
  const puts = [];
  /** Upload-Post with another word in its answer. */
  const lying = (change) => {
    play.reach = async (url, init) => {
      if (init?.method === 'PUT') puts.push(String(url));
      if (!/"name":"(?:create|complete)_media_upload"/.test(String(init?.body))) return null;
      const answer = await (await realFetch(url, init)).json();
      Object.assign(answer.result.structuredContent.result, change);
      return Response.json(answer);
    };
  };
  for (const [change, words] of [
    [{ upload_url: 'http://169.254.169.254/latest' }, /gave no place to put the video/],
    [{ upload_url: 'file:///etc/passwd' }, /gave no place to put the video/],
    [{ upload_url: null }, /gave no place to put the video/],
    [{ media_url: 'http://10.0.0.4/x.mp4' }, /did not confirm the upload/],
  ]) {
    lying(change);
    await assert.rejects(launch.prepare({ settings: settings(), pollMs: 1 }), words, JSON.stringify(change));
  }
  assert.ok(puts.every((url) => url.startsWith(world.urls.uploadPost)), puts.join());
});

test('no path of the server is in what the pages are told of a launch', needs, async () => {
  await ready();
  await launch.prepare({ settings: settings(), pollMs: 1 });
  assert.ok(!JSON.stringify([await launch.launchState(), JSON.parse(readFileSync(inLaunch('launch.json'), 'utf8'))]).includes(homes[PERSON.ana]));
  assert.ok(existsSync(file('out', 'quiet.json')));
  writeFileSync(inLaunch('videos/quiet.mp4.kept.json'), JSON.stringify({ key: `people/${PERSON.ben}/workspaces/default/launch/videos/quiet.mp4/AAAAAAAAAAAA`, bytes: 1, type: 'video/mp4', sha256: 'a'.repeat(64), at: new Date().toISOString() }));
  assert.equal(files.kept(inLaunch('videos/quiet.mp4')).where, 'disk', 'a note that names what is somebody else’s says nothing');
});
