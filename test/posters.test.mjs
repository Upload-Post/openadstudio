import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-posters-test-'));
process.env.OPENADSTUDIO_HOME = dir;
// No test here may reach YouTube or TikTok: the route is exercised with fetching off, the fetcher with a stand-in.
process.env.OPENADSTUDIO_POSTERS = 'off';

const { adTarget, imageType, libraryReader, libraryTarget, poster, posterTarget, stillTarget, warmStills } = await import('../server/posters.mjs');
const { startServer } = await import('../server/index.mjs');

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(64, 1)]);
const HTML = Buffer.from('<!doctype html><script>alert(1)</script>'.padEnd(80, ' '));

/** A stand-in for fetch: answers from a table of address → body and records what was asked. */
function fakeFetch(table) {
  const asked = [];
  const impl = async (address, options) => {
    asked.push({ address: String(address), options });
    const body = typeof table === 'function' ? table(String(address)) : table[String(address)];
    if (body === undefined) return new Response(null, { status: 404 });
    return new Response(body);
  };
  return { impl, asked };
}

const cacheFiles = () => (existsSync(join(dir, 'cache', 'posters')) ? readdirSync(join(dir, 'cache', 'posters')) : []);
const on = { enabled: true };

test('only real YouTube video links are recognised', () => {
  assert.deepEqual(posterTarget('https://www.youtube.com/watch?v=abcDEF_1234&t=10s'), { kind: 'youtube', id: 'abcDEF_1234', shape: 'wide' });
  assert.deepEqual(posterTarget('https://youtu.be/abcDEF_1234'), { kind: 'youtube', id: 'abcDEF_1234', shape: 'wide' });
  assert.deepEqual(posterTarget('https://m.youtube.com/shorts/abcDEF_1234'), { kind: 'youtube', id: 'abcDEF_1234', shape: 'tall' });

  for (const link of [
    'https://youtube.com.evil.example/watch?v=abcDEF_1234',
    'https://youtube.com@evil.example/watch?v=abcDEF_1234',
    'https://evil.example/?u=https://www.youtube.com/watch?v=abcDEF_1234',
    'https://www.youtube.com/watch?v=../../etc/passwd',
    'https://www.youtube.com/watch?v=abcDEF_1234567',
    'https://www.youtube.com/@channel',
    'https://www.youtube.com/shorts/abcDEF_1234/extra',
    'https://www.tiktok.com/@user/video/7412345678901234567',
    'https://www.instagram.com/reel/Cabc123/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'not a link',
    '',
  ]) {
    assert.equal(posterTarget(link), null, link);
  }
});

test('an image is told by its first bytes', () => {
  assert.equal(imageType(JPEG), 'image/jpeg');
  assert.equal(imageType(PNG), 'image/png');
  assert.equal(imageType(WEBP), 'image/webp');
  assert.equal(imageType(HTML), null);
  assert.equal(imageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(imageType(Buffer.alloc(0)), null);
});

test('a YouTube still comes from the fixed address, is cached, and is not asked for twice', async () => {
  const { impl, asked } = fakeFetch({ 'https://i.ytimg.com/vi/aaaaaaaaaa1/mqdefault.jpg': JPEG });
  const first = await poster('https://www.youtube.com/watch?v=aaaaaaaaaa1', { ...on, fetchImpl: impl });
  assert.equal(first.type, 'image/jpeg');
  assert.deepEqual(asked.map((item) => item.address), ['https://i.ytimg.com/vi/aaaaaaaaaa1/hq720.jpg', 'https://i.ytimg.com/vi/aaaaaaaaaa1/mqdefault.jpg']);
  assert.ok(asked.every((item) => item.options.redirect === 'error'));

  const again = fakeFetch({});
  const second = await poster('https://youtu.be/aaaaaaaaaa1', { ...on, fetchImpl: again.impl });
  assert.equal(second.type, 'image/jpeg');
  assert.equal(again.asked.length, 0);
});

test('what is not an image is never kept, and the miss is remembered', async () => {
  const { impl, asked } = fakeFetch(() => HTML);
  assert.equal(await poster('https://www.youtube.com/watch?v=bbbbbbbbbb2', { ...on, fetchImpl: impl }), null);
  assert.ok(asked.length > 0);
  assert.ok(!cacheFiles().some((name) => name.endsWith('.tmp')));

  const again = fakeFetch(() => JPEG);
  assert.equal(await poster('https://www.youtube.com/watch?v=bbbbbbbbbb2', { ...on, fetchImpl: again.impl }), null);
  assert.equal(again.asked.length, 0);
});

test('an oversized answer is dropped', async () => {
  const { impl } = fakeFetch(() => Buffer.concat([JPEG, Buffer.alloc(2 * 1024 * 1024, 1)]));
  assert.equal(await poster('https://www.youtube.com/watch?v=cccccccccc3', { ...on, fetchImpl: impl }), null);
});

test('requests only ever go to the thumbnail host, whatever the link says', async () => {
  const { impl, asked } = fakeFetch(() => JPEG);
  await poster('https://www.youtube.com/shorts/ffffffffff6?feature=share&next=https://evil.example/', { ...on, fetchImpl: impl });
  assert.deepEqual(asked.map((item) => item.address), ['https://i.ytimg.com/vi/ffffffffff6/oar2.jpg']);
});

test('with fetching off, nothing is asked for', async () => {
  const { impl, asked } = fakeFetch(() => JPEG);
  assert.equal(await poster('https://www.youtube.com/watch?v=dddddddddd4', { enabled: false, fetchImpl: impl }), null);
  assert.equal(asked.length, 0);
});

test('a link that is not a video never leads to a request', async () => {
  const { impl, asked } = fakeFetch(() => JPEG);
  assert.equal(await poster('https://169.254.169.254/latest/meta-data/', { ...on, fetchImpl: impl }), null);
  assert.equal(await poster('https://creatordb.app/instagram/someone/', { ...on, fetchImpl: impl }), null);
  assert.equal(asked.length, 0);
});

// ------------------------------------------------- pictures the research noted

const NOTED = 'https://scontent-mad1-1.xx.fbcdn.net/v/t39.35426-6/123_456_n.jpg?stp=dst-jpg_s600x600&_nc_ht=scontent&oh=00_Abc&oe=6756B1A0';

test('a noted picture is fetched only from the image hosts of the ad platforms', () => {
  assert.deepEqual(stillTarget(NOTED), { kind: 'noted', id: 'scontent-mad1-1.xx.fbcdn.net/v/t39.35426-6/123_456_n.jpg', url: NOTED, shape: 'free' });
  assert.equal(stillTarget('https://p16-sign-va.tiktokcdn.com/obj/tos-maliva-p-0068/abc.jpeg?x-expires=1')?.kind, 'noted');
  for (const link of [
    null,
    '',
    'not a link',
    'http://scontent.xx.fbcdn.net/a.jpg', // not https
    'https://fbcdn.net/a.jpg', // the bare domain is not an image host
    'https://scontent.xx.fbcdn.net:8443/a.jpg',
    'https://user:pass@scontent.xx.fbcdn.net/a.jpg',
    'https://scontent.xx.fbcdn.net.evil.example/a.jpg',
    'https://evilfbcdn.net/a.jpg',
    'https://www.facebook.com/ads/library/?id=1',
    'https://127.0.0.1/a.jpg',
    'https://169.254.169.254/latest/meta-data/',
    'file:///etc/passwd',
  ]) {
    assert.equal(stillTarget(link), null, String(link));
  }
});

test('an ad shows the still of its video when its link is one, else the picture the research noted', () => {
  assert.equal(adTarget({ source_url: 'https://www.youtube.com/watch?v=abcDEF_1234', still_url: NOTED }).kind, 'youtube');
  assert.equal(adTarget({ source_url: 'https://www.facebook.com/ads/library/?id=1', still_url: NOTED }).kind, 'noted');
  assert.equal(adTarget({ source_url: 'https://www.facebook.com/ads/library/?id=1', still_url: null }), null);
  assert.equal(adTarget({ source_url: 'https://www.facebook.com/ads/library/?id=1', still_url: 'https://evil.example/a.jpg' }), null);
});

test('a noted picture is asked for once, as it was written, and kept after its address changes', async () => {
  const { impl, asked } = fakeFetch(() => JPEG);
  const ad = { source_url: 'https://www.facebook.com/ads/library/?id=77', still_url: NOTED };
  const first = await poster(ad, { ...on, fetchImpl: impl });
  assert.equal(first.type, 'image/jpeg');
  assert.deepEqual(asked.map((item) => item.address), [NOTED]);
  assert.equal(asked[0].options.redirect, 'error');
  // The same picture under a new signature comes from the cache: nothing is asked for again.
  const again = fakeFetch(() => null);
  const second = await poster({ ...ad, still_url: NOTED.replace('oh=00_Abc', 'oh=00_Xyz') }, { ...on, fetchImpl: again.impl });
  assert.ok(second.bytes.equals(JPEG));
  assert.equal(again.asked.length, 0);
});

test('what a noted address returns is kept only if it is an image', async () => {
  const { impl } = fakeFetch(() => Buffer.from('<html>sign in</html>'.padEnd(64, ' ')));
  assert.equal(await poster({ source_url: 'https://www.facebook.com/ads/library/?id=78', still_url: NOTED.replace('123_456', '999_000') }, { ...on, fetchImpl: impl }), null);
});

test('after a research run the noted pictures are fetched at once, and a failure stops nothing', async () => {
  const { impl, asked } = fakeFetch((address) => (address.includes('good') ? JPEG : null));
  const ads = [
    { id: 'a', source_url: 'https://www.facebook.com/ads/library/?id=1', still_url: 'https://scontent.xx.fbcdn.net/v/good_1.jpg?oe=1' },
    { id: 'b', source_url: 'https://www.facebook.com/ads/library/?id=2', still_url: 'https://scontent.xx.fbcdn.net/v/gone_2.jpg?oe=1' },
    { id: 'c', source_url: 'https://www.facebook.com/ads/library/?id=3', still_url: null },
    { id: 'd', source_url: 'https://www.facebook.com/ads/library/?id=4', still_url: 'https://evil.example/x.jpg' },
  ];
  assert.equal(await warmStills(ads, { ...on, fetchImpl: impl }), 1);
  assert.equal(asked.length, 2, 'only the two addresses on an image host are asked for');
  assert.equal(await warmStills(ads, { enabled: false, fetchImpl: impl }), 1, 'with fetching off the cached one still counts');
});

// ---------------------------------------------- the ad's own page in a library

const ENTRY = 'https://www.facebook.com/ads/library/?id=1837325760742911';

/** A stand-in for OpenAdStudio's own Chrome: `pages` says what each look at the page finds, in turn; `drawn` is what a shot gives. */
function fakeChrome(pages, drawn = JPEG) {
  const opened = [];
  const shots = [];
  const open = async (url, work) => {
    opened.push(url);
    let look = 0;
    return work({
      evaluate: async () => pages[Math.min(look++, pages.length - 1)],
      shot: async (clip) => {
        shots.push(clip);
        return drawn;
      },
    });
  };
  return { open, opened, shots };
}

test('an ad of Meta’s library with no noted picture is read from its own page, rebuilt from its number alone', () => {
  assert.deepEqual(libraryTarget('https://www.facebook.com/ads/library/?active_status=all&id=1837325760742911&next=https://evil.example/'), { kind: 'library', id: '1837325760742911', url: ENTRY, shape: 'free' });
  assert.equal(libraryTarget('https://m.facebook.com/ads/library?id=1837325760742911').url, ENTRY);
  for (const link of [
    'https://www.facebook.com/ads/library/?id=12',
    'https://www.facebook.com/ads/library/?id=1837325760742911abc',
    'https://www.facebook.com/ads/library/?q=buffer',
    'https://www.facebook.com/somepage/?id=1837325760742911',
    'https://facebook.com.evil.example/ads/library/?id=1837325760742911',
    'http://www.facebook.com/ads/library/?id=1837325760742911',
    'https://ads.tiktok.com/business/creativecenter/topads/7269690685035806',
    'not a link',
  ]) {
    assert.equal(libraryTarget(link), null, link);
  }
  assert.equal(adTarget({ source_url: ENTRY, still_url: null }).kind, 'library');
  assert.equal(adTarget({ source_url: ENTRY, still_url: NOTED }).kind, 'noted', 'a noted picture comes first: it needs no browser');
  assert.equal(libraryReader(), null, 'under the test runner no browser is started');
});

test('the picture the library page shows is fetched under the same rules, once', async () => {
  const shown = 'https://scontent-mad1-1.xx.fbcdn.net/v/t39.35426-6/843840790_n.jpg?stp=dst-jpg_s600x600&oh=00_A&oe=1';
  // Not drawn on the first look; then the ad's picture.
  const chrome = fakeChrome([null, { src: shown, clip: { x: 500, y: 600, width: 140, height: 175 }, video: false }]);
  const { impl, asked } = fakeFetch((address) => (address === shown ? JPEG : undefined));
  const ad = { source_url: `${ENTRY}&utm=1`, still_url: null };
  const first = await poster(ad, { ...on, fetchImpl: impl, library: chrome.open });
  assert.equal(first.type, 'image/jpeg');
  assert.deepEqual(chrome.opened, [ENTRY], 'the page opened is built here, never the link as written');
  assert.deepEqual(asked.map((item) => item.address), [shown]);
  assert.equal(chrome.shots.length, 0);
  // Kept: the next look opens nothing.
  const again = fakeChrome([null]);
  assert.ok((await poster(ad, { ...on, fetchImpl: fakeFetch(() => undefined).impl, library: again.open })).bytes.equals(JPEG));
  assert.equal(again.opened.length, 0);
});

test('a picture on another host is never fetched: what the page draws there is kept instead', async () => {
  const chrome = fakeChrome([{ src: 'https://evil.example/pixel.jpg', clip: { x: 10, y: 20, width: 300, height: 400 }, video: false }], PNG);
  const { impl, asked } = fakeFetch(() => JPEG);
  const found = await poster({ source_url: 'https://www.facebook.com/ads/library/?id=2857717144600354' }, { ...on, fetchImpl: impl, library: chrome.open });
  assert.equal(found.type, 'image/png');
  assert.equal(asked.length, 0);
  assert.deepEqual(chrome.shots, [{ x: 10, y: 20, width: 300, height: 400 }]);
});

test('with no Chrome to open the library nothing is asked and no miss is remembered', async () => {
  const ad = { source_url: 'https://www.facebook.com/ads/library/?id=1093509823682779' };
  const before = cacheFiles().length;
  assert.equal(await poster(ad, { ...on, fetchImpl: fakeFetch(() => JPEG).impl, library: null }), null);
  assert.equal(cacheFiles().length, before);
  // Once there is one, it is read.
  const chrome = fakeChrome([{ src: 'https://scontent.xx.fbcdn.net/v/later.jpg?oe=1', clip: { x: 0, y: 0, width: 200, height: 200 }, video: false }]);
  assert.ok(await poster(ad, { ...on, fetchImpl: fakeFetch(() => JPEG).impl, library: chrome.open }));
});

test('a browser that fails stops nothing: the ad has no picture and it is not asked again for a while', async () => {
  const ad = { source_url: 'https://www.facebook.com/ads/library/?id=1442766697260277' };
  const broken = async () => {
    throw new Error('Chrome did not start.');
  };
  assert.equal(await poster(ad, { ...on, fetchImpl: fakeFetch(() => JPEG).impl, library: broken }), null);
  const chrome = fakeChrome([null]);
  assert.equal(await poster(ad, { ...on, fetchImpl: fakeFetch(() => JPEG).impl, library: chrome.open }), null);
  assert.equal(chrome.opened.length, 0);
});

// ------------------------------------------------------------------ route

let app;
before(async () => {
  const ads = join(dir, 'workspaces', 'default', 'ads');
  mkdirSync(ads, { recursive: true });
  const ad = (source_url) => JSON.stringify({ advertiser: 'Someone', source_url, hook: { text: 'x' } });
  writeFileSync(join(ads, 'cached.json'), ad('https://www.youtube.com/watch?v=aaaaaaaaaa1'));
  writeFileSync(join(ads, 'never-fetched.json'), ad('https://www.youtube.com/watch?v=eeeeeeeeee5'));
  writeFileSync(join(ads, 'write-up.json'), ad('https://creatordb.app/instagram/someone/'));
  app = await startServer({ port: 5020 + Math.floor(Math.random() * 300) });
});
after(() => {
  app.close();
  rmSync(dir, { recursive: true, force: true });
});

function request(path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: app.port, path, method: 'GET', headers: { host: `127.0.0.1:${app.port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('the page can load the still of an ad it knows, and only as an image', async () => {
  const still = await request('/posters/cached', { 'sec-fetch-site': 'same-origin' });
  assert.equal(still.status, 200);
  assert.equal(still.headers['content-type'], 'image/jpeg');
  assert.equal(still.headers['x-content-type-options'], 'nosniff');
  assert.equal(still.headers['cross-origin-resource-policy'], 'same-origin');
  assert.ok(still.body.equals(JPEG));
});

test('no still: unknown ads, ads without a video link, anything not yet cached while fetching is off', async () => {
  for (const path of ['/posters/nothing', '/posters/write-up', '/posters/never-fetched', '/posters/..%2Fsecrets', '/posters/cached.img', '/posters/Cached', '/posters/']) {
    assert.equal((await request(path)).status, 404, path);
  }
});

test('another site cannot make the dashboard fetch or show a still', async () => {
  assert.equal((await request('/posters/cached', { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await request('/posters/cached', { 'sec-fetch-site': 'same-site' })).status, 403);
  assert.equal((await request('/posters/cached', { host: 'evil.example' })).status, 403);
});

test('the page is told which ads can have a still, and in which frame', async () => {
  const state = await request('/api/state', { 'x-openads-token': app.token });
  const ads = JSON.parse(state.body.toString('utf8')).workspace.ads;
  assert.deepEqual(Object.fromEntries(ads.map((ad) => [ad.id, ad.poster])), { cached: 'wide', 'never-fetched': 'wide', 'write-up': null });
});
