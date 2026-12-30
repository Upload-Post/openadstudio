// What the web version reads from outside besides its own services: the site of a business (server/brand.mjs), the only
// address that is not on a list written in the code. It never leads inside the server's network, however it is written and
// whatever its name answers later. And what of the pictures, the ads and the paid look starts a program on a computer of
// one's own starts none here. Nothing goes out: the sites are on this computer.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, beforeEach, test } from 'node:test';
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib';

const scratch = mkdtempSync(join(tmpdir(), 'openadstudio-web-site-'));
process.env.OPENADSTUDIO_HOME = scratch;
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
delete process.env.OPENADSTUDIO_POSTERS;
const realFetch = globalThis.fetch;
const out = [];
globalThis.fetch = async (url) => {
  out.push(String(url));
  throw new Error(`Nothing goes out in a test: ${url}`);
};

const { openToAll, outdoors, privateIp } = await import('../server/files.mjs');
const { readBrand } = await import('../server/brand.mjs');
const { askThere } = await import('../server/outside.mjs');
const { findChrome } = await import('../server/chrome.mjs');
const { readJson } = await import('../server/config.mjs');
const { footageDir, indexFootage, listFootage } = await import('../server/footage.mjs');
const { poster } = await import('../server/posters.mjs');
const { fetchTheirs, theirState } = await import('../server/theirs.mjs');
const { watchWithFal } = await import('../server/watch.mjs');
const { UserError, saveInputs, workspaceDir } = await import('../server/workspace.mjs');

const ENV = ['OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_URL', 'OPENADSTUDIO_PERSON', 'OPENADSTUDIO_STORAGE'];
let home = 0;
beforeEach(() => {
  process.env.OPENADSTUDIO_HOME = join(scratch, `home-${(home += 1)}`);
  mkdirSync(process.env.OPENADSTUDIO_HOME);
  out.length = 0;
});
afterEach(() => {
  for (const name of ENV) delete process.env[name];
});
after(() => {
  globalThis.fetch = realFetch;
  rmSync(scratch, { recursive: true, force: true });
});
const online = () => Object.assign(process.env, { OPENADSTUDIO_CLOUD: '1', OPENADSTUDIO_URL: 'https://openadstudio.example', OPENADSTUDIO_PERSON: '3f9c1a2b7d10', OPENADSTUDIO_STORAGE: 'disk' });

// ---------------------------------------------------------------- which numbers are of the internet

const INSIDE = {
  'this computer': ['127.0.0.1', '127.8.9.10', '0.0.0.0', '0.1.2.3', '::1', '::', '0:0:0:0:0:0:0:1'],
  'a private network': ['10.0.0.7', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1', '100.127.255.254', 'fc00::1', 'fdab:cdef::9', 'fec0::1'],
  'what a machine asks its host': ['169.254.169.254', '169.254.0.1', 'fe80::1', 'fd00:ec2::254', '100.100.100.200'],
  'many at once': ['224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.255', 'ff02::1'],
  'one of these inside an IPv6 one': ['::ffff:127.0.0.1', '::ffff:7f00:1', '0:0:0:0:0:ffff:7f00:0001', '::FFFF:169.254.169.254', '::ffff:a9fe:a9fe', '::ffff:10.0.0.7', '64:ff9b::127.0.0.1', '64:ff9b::a9fe:a9fe', '64:ff9b::a00:7', '::127.0.0.1', '::7f00:1', '::ffff:0:127.0.0.1', '64:ff9b:1::a00:7', '2002:7f00:1::', '2002:a00:7::1', '2001:0:7f00:1::', '100::1', '5f00::1', '2001:db8::1', '3fff::1'],
  'one of a single network card, or none at all': ['fe80::1%en0', '::1%lo0', 'example.com', '', null, undefined, '1.2.3', '1.2.3.4.5', '0x7f.0.0.1'],
};
const SET_ASIDE = ['192.0.0.192', '192.0.2.1', '192.88.99.1', '198.18.0.4', '198.19.255.1', '198.51.100.7', '203.0.113.9', '168.63.129.16', '::ffff:198.18.0.4'];
const OPEN = ['93.184.216.34', '1.1.1.1', '8.8.8.8', '100.63.255.255', '100.128.0.1', '172.15.0.1', '172.32.0.1', '192.167.1.1', '169.253.1.1', '223.255.255.1', '2606:4700:4700::1111', '2a00:1450:4003:80e::200e', '2001:4860:4860::8888', '::ffff:93.184.216.34', '::ffff:5db8:d822', '64:ff9b::93.184.216.34', '2600:1f18::1'];

test('a number that is not of the internet is known in every way of writing it', () => {
  for (const cloudy of [false, true]) {
    if (cloudy) online();
    for (const [what, numbers] of Object.entries(INSIDE)) for (const ip of numbers) assert.equal(privateIp(ip), true, `${what}: ${ip}`);
    for (const ip of OPEN) assert.equal(privateIp(ip), false, ip);
    // On somebody's own computer a proxy may give one of these for every name, and their sites have always been read.
    for (const ip of SET_ASIDE) assert.equal(privateIp(ip), cloudy, ip);
  }
});

test('an address TikTok can open is told from one that only this computer or its network can', () => {
  online();
  for (const address of ['https://openadstudio.example.com/files/x.y', 'https://acc.r2.cloudflarestorage.com/b/k?X-Amz-Expires=21600', 'https://93.184.216.34/x', 'https://openadstudio.example:8443/files/x', 'https://[2606:4700::1111]/x']) assert.equal(openToAll(address), true, address);
  for (const address of ['http://openadstudio.example.com/files/x', 'https://localhost/x', 'https://localhost./x', 'https://LOCALHOST:47700/x', 'https://a.localhost/x', 'https://127.0.0.1/x', 'https://127.1/x', 'https://2130706433/x', 'https://0x7f.0.0.1/x', 'https://0177.0.0.1/x', 'https://１２７.０.０.１/x', 'https://[::1]/x', 'https://[::ffff:7f00:1]/x', 'https://10.0.0.4/x', 'https://192.168.1.20:4520/x', 'https://openads/x', 'https://openads.local/x', 'https://openads.internal/x', 'https://openads.lan/x', 'https://openads.home.arpa/x', 'https://box.tail1234.ts.net/x', 'ftp://openadstudio.example/x', 'not an address', '', null]) assert.equal(openToAll(address), false, String(address));
  assert.equal(outdoors('http://acme.example/'), true);
  assert.equal(outdoors('file:///etc/passwd'), false);
});

// ---------------------------------------------------------------- the site of a business

const PAGE = '<html><head><link rel="stylesheet" href="/site.css"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><style>.a{color:#2563eb;font-family:Inter}.b{background:#2563eb}.c{border-color:#2563eb}</style></head><body><a class="btn" style="background:#2563eb">Go</a></body></html>';
const CSS = ':root{--primary:#2563eb}.button{background:#2563eb;color:#fff}.link{color:#2563eb}h1{font-family:"DM Sans",sans-serif}';
/** A PNG of 180 by 180, as far as its first bytes say. */
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452000000b4000000b40802000000', 'hex'), Buffer.alloc(400, 1)]);
const site = (url) => saveInputs({ url, notes: '', market: 'US', language: 'en' });
const outsideNumber = async () => [{ address: '93.184.216.34', family: 4 }];
const colours = async () => [];

test('a site that is not one of the internet is never asked, however it is written', async () => {
  online();
  const asked = [];
  const fetcher = async (address) => (asked.push(address), Response.json({}));
  const looked = [];
  const lookup = async (host) => (looked.push(host), [{ address: '93.184.216.34' }]);
  for (const address of ['http://127.0.0.1/', 'http://127.1/', 'http://2130706433/', 'http://0x7f000001/', 'http://017700000001/', 'http://①②⑦.0.0.1/', 'http://0/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:a9fe:a9fe]/latest/meta-data/', 'http://[64:ff9b::a9fe:a9fe]/', 'http://169.254.169.254/latest/meta-data/', 'http://10.0.0.7/', 'http://localhost/', 'http://localhost./', 'http://admin.localhost/', 'http://coolify.internal/', 'http://printer.local/', 'http://redis/', 'https://acme.example:8443/', 'http://acme.example:6379/', 'http://198.18.0.4/']) {
    site(address);
    await assert.rejects(readBrand('default', { fetcher, lookup, colours }), (error) => error instanceof UserError && /^Your site could not be read \(not a public address\)/.test(error.message), address);
  }
  assert.deepEqual([asked, looked], [[], []]);
  // A user name and a password are not kept with the site, so they are sent to nobody.
  assert.equal(site('https://user:pass@acme.example/').url, 'https://acme.example/');
  // A name that answers one of them, alone or beside a good one.
  site('https://acme.example/');
  for (const numbers of [['10.0.0.7'], ['93.184.216.34', '10.0.0.7'], ['93.184.216.34', '::ffff:7f00:1'], ['64:ff9b::a00:7'], ['fe80::1%en0'], []]) {
    await assert.rejects(readBrand('default', { fetcher, lookup: async () => numbers.map((address) => ({ address })), colours }), /not a public address/, numbers.join());
  }
  assert.deepEqual(asked, []);
});

test('it goes to the numbers that were checked, though the name answers others by then', async () => {
  online();
  site('https://acme.example/');
  const answers = [];
  // The first time a good one; from then on, one of the inside.
  const lookup = async (host) => {
    answers.push(host);
    return [{ address: answers.filter((one) => one === host).length === 1 ? '93.184.216.34' : '169.254.169.254' }];
  };
  const went = [];
  const pages = { 'https://acme.example/': [PAGE.replaceAll('/site.css', 'https://cdn.example/site.css').replaceAll('/apple-touch-icon.png', 'https://img.example/logo.png'), 'text/html'], 'https://cdn.example/site.css': [CSS, 'text/css'], 'https://img.example/logo.png': [PNG, 'image/png'] };
  const fetcher = async (address, options, found) => {
    went.push([address, found]);
    assert.equal(options.redirect, 'manual');
    const [body, type] = pages[address];
    return new Response(body, { headers: { 'content-type': type } });
  };
  const read = await readBrand('default', { fetcher, lookup, colours });
  assert.equal(read.logo, 'brand-logo.png');
  assert.deepEqual(answers.sort(), ['acme.example', 'cdn.example', 'img.example'], 'each name is looked up once');
  assert.deepEqual(went.map(([address, found]) => [address, found]), Object.keys(pages).map((address) => [address, [{ address: '93.184.216.34', family: 4 }]]));
  // A second page of the same name is looked up and checked again.
  await assert.rejects(readBrand('default', { fetcher, lookup, colours }), /not a public address/);
});

/** A site on this computer, with what it was asked and how many connections are still open to it. */
async function served(answer) {
  const asked = [];
  const server = createServer((req, res) => {
    asked.push({ url: req.url, host: req.headers.host, headers: req.headers });
    answer(req, res);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  /** What stands in for the way out: the number it is led to is this computer's, everything else is the real thing. */
  const fetcher = (address, options) => {
    const url = new URL(address);
    return askThere(`http://${url.hostname}:${port}${url.pathname}`, options, [{ address: '127.0.0.1', family: 4 }]);
  };
  const open = () => new Promise((done) => server.getConnections((_error, count) => done(count)));
  const quiet = async () => {
    for (let round = 0; round < 100 && (await open()); round += 1) await new Promise((done) => setTimeout(done, 10));
    return open();
  };
  return { asked, fetcher, port, quiet, close: () => new Promise((done) => (server.closeAllConnections(), server.close(done))) };
}

test('a site is read over connections of its own, packed or not, and each is closed', async () => {
  online();
  const packers = { gzip: gzipSync, br: brotliCompressSync, deflate: deflateSync, none: null };
  for (const [name, pack] of Object.entries(packers)) {
    const pages = { '/': [PAGE, 'text/html; charset=utf-8'], '/site.css': [CSS, 'text/css'], '/apple-touch-icon.png': [PNG, 'image/png'] };
    const { asked, fetcher, port, quiet, close } = await served((req, res) => {
      const [body, type] = pages[req.url] ?? [];
      if (!body) return res.writeHead(404, { 'content-type': 'text/html' }).end('x'.repeat(100_000));
      const packed = pack ? pack(Buffer.from(body)) : Buffer.from(body);
      res.writeHead(200, { 'content-type': type, 'content-length': packed.length, ...(pack ? { 'content-encoding': name } : {}) }).end(packed);
    });
    site('http://acme.example/');
    const read = await readBrand('default', { fetcher, lookup: outsideNumber, colours });
    assert.deepEqual([read.colors[0].hex, read.fonts.map((font) => font.family), read.logo], ['#2563EB', ['DM Sans', 'Inter'], 'brand-logo.png'], name);
    assert.ok(readFileSync(join(footageDir(), 'brand-logo.png')).equals(PNG), name);
    // It says the name it was asked for, and nothing of whose business it is.
    assert.ok(asked.length >= 3 && asked.every((one) => one.host === `acme.example:${port}`));
    assert.deepEqual(Object.keys(asked[0].headers).sort(), ['accept', 'accept-encoding', 'connection', 'host', 'user-agent']);
    assert.equal(await quiet(), 0, 'no connection stays open');
    await close();
  }
});

test('what a site sends has its limits, also when it is packed small, and one that says nothing is not waited for', async () => {
  online();
  const bomb = gzipSync(Buffer.alloc(20_000_000));
  const kinds = {
    'a page packed small that is huge': [(res) => res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip', 'content-length': bomb.length }).end(bomb), /too large/],
    'one that says it is huge': [(res) => (res.writeHead(200, { 'content-type': 'text/html', 'content-length': 50_000_000 }), res.write('x')), /too large/],
    'one that never ends': [
      (res) => {
        res.writeHead(200, { 'content-type': 'text/html' });
        const more = () => res.destroyed || res.write('x'.repeat(65_536), more);
        more();
      },
      /too large/,
    ],
    'one that is broken off': [(res) => (res.writeHead(200, { 'content-type': 'text/html', 'content-length': 500 }), res.write('x'), setTimeout(() => res.destroy(), 5)), /could not be read/],
    'one packed wrongly': [(res) => res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }).end('not packed'), /could not be read/],
    'one that is not there': [(res) => res.writeHead(500).end('x'), /answered 500/],
    'one that leads round and round': [(res) => res.writeHead(302, { location: '/again' }).end('x'.repeat(200_000)), /too many redirects/],
    'one that leads inside': [(res) => res.writeHead(302, { location: 'http://[::ffff:a9fe:a9fe]/latest/meta-data/' }).end(), /not a public address/],
    'one that leads nowhere': [(res) => res.writeHead(302, { location: 'http://[' }).end(), /could not be read/],
    'one that leads to a file': [(res) => res.writeHead(302, { location: 'file:///etc/passwd' }).end(), /not a web address/],
  };
  for (const [what, [answer, words]] of Object.entries(kinds)) {
    const { fetcher, quiet, close } = await served((_req, res) => answer(res));
    site('http://acme.example/');
    await assert.rejects(readBrand('default', { fetcher, lookup: outsideNumber, colours }), (error) => error instanceof UserError && words.test(error.message), what);
    assert.equal(await quiet(), 0, `${what}: no connection stays open`);
    await close();
  }
  // Stopped while it waits, it ends at once and what was known stays.
  const { fetcher, quiet, close } = await served(() => {});
  const stop = new AbortController();
  const reading = readBrand('default', { fetcher, lookup: outsideNumber, colours, signal: stop.signal });
  setTimeout(() => stop.abort(new Error('Stopped.')), 30);
  const from = Date.now();
  await assert.rejects(reading);
  assert.ok(Date.now() - from < 2000);
  assert.equal(await quiet(), 0);
  await close();
});

test('on somebody’s own computer a site is read as it always was, and never one of the inside', async () => {
  const went = [];
  globalThis.fetch = async (...args) => {
    went.push(args.length);
    return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
  };
  try {
    site('https://acme.example:8443/');
    assert.equal((await readBrand('default', { lookup: async () => [{ address: '198.18.0.4' }], colours })).colors[0].hex, '#2563EB');
    assert.ok(went.length && went.every((count) => count === 2), 'through fetch, with what it was always asked with');
    went.length = 0;
    for (const address of ['http://[::ffff:7f00:1]:4520/', 'http://127.1:4520/', 'http://[::1]/']) {
      site(address);
      await assert.rejects(readBrand('default', { lookup: outsideNumber, colours }), /not a public address/, address);
    }
    assert.deepEqual(went, []);
  } finally {
    globalThis.fetch = async (url) => {
      out.push(String(url));
      throw new Error(`Nothing goes out in a test: ${url}`);
    };
  }
});

// ---------------------------------------------------------------- what starts no program

test('a logo is known by its first bytes, with no program', async () => {
  online();
  mkdirSync(footageDir(), { recursive: true });
  writeFileSync(join(footageDir(), 'brand-logo.png'), PNG);
  writeFileSync(join(footageDir(), 'broken.png'), 'not a picture');
  await indexFootage();
  const [logo, broken] = listFootage();
  assert.deepEqual([logo.name, logo.ready, logo.width, logo.height, logo.problem], ['brand-logo.png', true, 180, 180, null]);
  assert.deepEqual([broken.ready, broken.problem], [false, 'This file could not be read.']);
  // Read again, nothing changes.
  const index = readFileSync(join(footageDir(), 'index.json'), 'utf8');
  await indexFootage();
  assert.equal(readFileSync(join(footageDir(), 'index.json'), 'utf8'), index);
  assert.equal(existsSync(join(footageDir(), 'sheets')), false);
});

test('ads of others are shown from the fixed hosts only, and no browser is opened for the rest', async () => {
  online();
  assert.equal(findChrome(), null);
  const asked = [];
  const fetchImpl = async (address) => {
    asked.push(new URL(address).host);
    return new Response(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(60)]));
  };
  const library = { id: 'theirs', source_url: 'https://www.facebook.com/ads/library/?id=123456789012', media_type: 'video' };
  assert.equal(await poster(library, { fetchImpl }), null);
  assert.equal(await fetchTheirs(library, { fetchImpl }), null);
  assert.deepEqual(theirState(library), { on_file: false, from: null, fetch: false });
  assert.equal(await poster({ id: 'odd', source_url: 'https://intranet.example/x', still_url: 'https://intranet.example/x.jpg' }, { fetchImpl }), null);
  assert.equal(await poster({ id: 'near', still_url: 'https://fbcdn.net.intranet.example/x.jpg' }, { fetchImpl }), null);
  assert.deepEqual(asked, []);
  assert.equal((await poster({ id: 'noted', still_url: 'https://scontent.fbcdn.net/x.jpg' }, { fetchImpl })).type, 'image/jpeg');
  assert.equal((await poster({ id: 'tube', source_url: 'https://www.youtube.com/watch?v=abcdefghijk' }, { fetchImpl })).type, 'image/jpeg');
  assert.deepEqual(asked, ['scontent.fbcdn.net', 'i.ytimg.com']);
});

test('the paid look is not asked for on the web', async () => {
  online();
  let opened = 0;
  await assert.rejects(watchWithFal('quiet', 'default', { cap: 5, connect: async () => (opened += 1) }), (error) => error instanceof UserError && /only in OpenAdStudio on a computer of your own/.test(error.message));
  assert.equal(opened, 0);
  assert.equal(readJson(join(workspaceDir(), 'creative', 'ledger.json')), null);
});
