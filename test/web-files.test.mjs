import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { after, afterEach, before, beforeEach, test } from 'node:test';

// Where the big files are (server/files.mjs), as the rest of the code asks: on the disk of the local panel, on the disk of
// the web version, and in a bucket. The bucket and the gateway are stand-ins on this computer; nothing else is reached.
const scratch = mkdtempSync(join(tmpdir(), 'openadstudio-web-files-'));
process.env.OPENADSTUDIO_HOME = scratch;
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;

const { startBucket } = await import('../scripts/fake-bucket.mjs');
const files = await import('../server/files.mjs');
const { readJson, writeJson } = await import('../server/config.mjs');
const { UserError } = await import('../server/workspace.mjs');

const PERSON = '3f9c1a2b7d10';
const OTHER = 'a0b1c2d3e4f5';
const KEY = Buffer.alloc(32, 7).toString('base64url');
const realFetch = globalThis.fetch;
const CLOUD = ['OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_URL', 'OPENADSTUDIO_PERSON', 'OPENADSTUDIO_FILES_KEY', 'OPENADSTUDIO_STORAGE', 'OPENADSTUDIO_QUOTA_GB', 'OPENADSTUDIO_R2_ENDPOINT', 'OPENADSTUDIO_R2_BUCKET', 'OPENADSTUDIO_R2_KEY_ID', 'OPENADSTUDIO_R2_SECRET', 'OPENADSTUDIO_R2_REGION'];
const sha = (data) => createHash('sha256').update(data).digest('hex');
const noted = (file) => readJson(`${file}.kept.json`);

let bucket;
let gateway;
let folder;
const video = randomBytes(300_000);
const at = (...path) => join(folder, 'workspaces', 'default', 'creative', ...path);

before(async () => {
  bucket = await startBucket();
  gateway = createServer((req, res) => {
    const [, text] = /^\/files\/([^?]*)$/.exec(req.url) ?? [];
    files.serveSigned(req, res, text, { keyOf: (person) => (person === PERSON ? KEY : null), folderOf: () => folder }).then((said) => gateway.said.push(said));
  });
  gateway.said = [];
  await new Promise((done) => gateway.listen(0, '127.0.0.1', done));
  // Only what stands in on this computer is reached.
  globalThis.fetch = (url, init) => {
    if (new URL(url).hostname !== '127.0.0.1') throw new Error(`Nothing goes out in a test: ${url}`);
    return realFetch(url, init);
  };
});
beforeEach(() => {
  folder = mkdtempSync(join(scratch, 'home-'));
  process.env.OPENADSTUDIO_HOME = folder;
});
afterEach(() => {
  for (const name of CLOUD) delete process.env[name];
  bucket.clear();
  bucket.objects.clear();
});
after(async () => {
  globalThis.fetch = realFetch;
  await bucket.close();
  await new Promise((done) => gateway.close(done));
  rmSync(scratch, { recursive: true, force: true });
});

const url = () => `http://127.0.0.1:${gateway.address().port}`;
const online = (storage = 'disk', more = {}) => Object.assign(process.env, { OPENADSTUDIO_CLOUD: '1', OPENADSTUDIO_URL: url(), OPENADSTUDIO_PERSON: PERSON, OPENADSTUDIO_FILES_KEY: KEY, OPENADSTUDIO_STORAGE: storage, ...(storage === 'r2' ? bucket.env : {}), ...more });
/** Every file under the folder, by its path. */
const tree = (dir = folder) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath ?? one.path, one.name).slice(folder.length + 1)).sort();
const put = (one, body, headers = {}) => realFetch(one.url, { method: one.method, headers: { 'content-type': one.headers['content-type'], ...headers }, body });
/** An answer of `sendKept`, asked for as a browser does. */
async function answered(file, headers = {}, { type = 'video/mp4', method = 'GET', ...options } = {}) {
  const server = createServer((req, res) => files.sendKept(req, res, file, type, options));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  try {
    return await new Promise((resolve, reject) => {
      request({ port: server.address().port, host: '127.0.0.1', method, headers, agent: false }, async (res) => resolve({ status: res.statusCode, headers: res.headers, body: await buffer(res) })).on('error', reject).end();
    });
  } finally {
    await new Promise((done) => server.close(done));
  }
}

test('in the local panel a file is its path and nothing else', async () => {
  const [film, copy] = [at('out', 'h1.mp4'), at('out', 'h2.mp4')];
  assert.equal(files.kept(film), null);
  const from = join(folder, 'from.bin');
  writeFileSync(from, video);
  await files.keep(film, from);
  await files.copyKept(film, copy);
  await files.keep(at('out', 'h1.jpg'), Buffer.from('a still'));
  await files.keep(at('out', 'h3.mp4'), Readable.from([video.subarray(0, 100), video.subarray(100)]));
  assert.deepEqual(tree(), ['from.bin', ...['h1.jpg', 'h1.mp4', 'h2.mp4', 'h3.mp4'].map((name) => join('workspaces/default/creative/out', name))], 'no note, nothing left half way');
  assert.ok(readFileSync(film).equals(video) && readFileSync(copy).equals(video) && readFileSync(at('out', 'h3.mp4')).equals(video));
  const said = files.kept(film);
  assert.deepEqual([said.where, said.bytes, said.type, said.sha256, said.stamp], ['disk', video.length, 'video/mp4', null, Math.round(statSync(film).mtimeMs)]);
  assert.equal(await files.linkTo(film), null, 'there is no address to give');
  assert.equal(await files.borrow(film, (path) => path), film, 'lent as it is');
  assert.deepEqual(files.mediaHosts(), []);
  await files.keep(film, from, { move: true });
  assert.equal(existsSync(from), false, 'one that was moved is not left where it was');
  await files.dropKept(film);
  await files.dropKept(film);
  assert.equal(files.kept(film), null);
  files.needRoom(1e15);
});

test('a media route answers as it always did when the file is on the disk', async () => {
  const film = at('out', 'h1.mp4');
  await files.keep(film, video);
  const base = { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=60' };
  const same = (answer, headers) => {
    for (const [name, value] of Object.entries({ ...base, ...headers })) assert.equal(answer.headers[name], value, name);
  };
  for (const where of ['local', 'online']) {
    if (where === 'online') online();
    const whole = await answered(film);
    assert.equal(whole.status, 200);
    same(whole, { 'content-length': String(video.length) });
    assert.ok(whole.body.equals(video));
    const part = await answered(film, { range: 'bytes=100-199' });
    assert.equal(part.status, 206);
    same(part, { 'content-range': `bytes 100-199/${video.length}`, 'content-length': '100' });
    assert.ok(part.body.equals(video.subarray(100, 200)));
    const last = await answered(film, { range: 'bytes=-500' });
    assert.ok(last.status === 206 && last.body.equals(video.subarray(-500)));
    const rest = await answered(film, { range: `bytes=${video.length - 10}-` });
    assert.ok(rest.status === 206 && rest.body.equals(video.subarray(-10)));
    const past = await answered(film, { range: `bytes=${video.length}-` });
    assert.equal(past.status, 416);
    assert.equal(past.headers['content-range'], `bytes */${video.length}`);
    assert.equal((await answered(film, {}, { downloadAs: 'ad.mp4' })).headers['content-disposition'], 'attachment; filename="ad.mp4"');
  }
});

test('on the disk of the web version each file has a note with its hash, and addresses of the gateway', async () => {
  online();
  const film = at('out', 'h1.mp4');
  await files.keep(film, video);
  assert.deepEqual({ ...noted(film), at: 0 }, { key: null, bytes: video.length, type: 'video/mp4', sha256: sha(video), at: 0 });
  assert.equal(files.kept(film).sha256, sha(video));
  const link = await files.linkTo(film, { seconds: 60 });
  assert.ok(link.startsWith(`${url()}/files/`));
  const whole = await fetch(link);
  assert.equal(whole.headers.get('content-type'), 'video/mp4');
  assert.ok(Buffer.from(await whole.arrayBuffer()).equals(video));
  const part = await fetch(link, { headers: { range: 'bytes=5-9' } });
  assert.equal(part.status, 206);
  assert.ok(Buffer.from(await part.arrayBuffer()).equals(video.subarray(5, 10)));
  assert.equal((await fetch(link, { method: 'HEAD' })).headers.get('content-length'), String(video.length));
  assert.equal((await fetch(await files.linkTo(film, { download: 'ad.mp4' }))).headers.get('content-disposition'), 'attachment; filename="ad.mp4"');
  // Written over by something else than `keep`: the note speaks of another file.
  writeFileSync(film, Buffer.alloc(video.length, 1));
  utimesSync(film, new Date(), new Date(Date.now() + 60_000));
  assert.equal(files.kept(film).sha256, null);
  await files.dropKept(film);
  assert.deepEqual(tree(), []);
  assert.equal((await fetch(link)).status, 404);
  await assert.rejects(files.linkTo(film), UserError);
});

test('a signed address does what it says, for whom it says, until it ends, and nothing else', async () => {
  online();
  const film = at('out', 'h1.mp4');
  await files.keep(film, video);
  const path = 'workspaces/default/creative/out/h1.mp4';
  const payload = { p: PERSON, f: path, m: 'GET', e: Date.now() + 60_000, t: 'video/mp4' };
  const text = files.signFile(payload, KEY);
  assert.deepEqual(files.readSigned(text, KEY), payload);
  assert.deepEqual(files.readSigned(text, (person) => (person === PERSON ? Buffer.from(KEY, 'base64url') : null)), payload, 'the key may be given by the person');
  const refused = {
    'another key': files.readSigned(text, Buffer.alloc(32, 8).toString('base64url')),
    'over': files.readSigned(text, KEY, { now: payload.e }),
    'changed': files.readSigned(`${Buffer.from(JSON.stringify({ ...payload, p: OTHER })).toString('base64url')}.${text.split('.')[1]}`, KEY),
    'no key': files.readSigned(text, () => null),
    'a short key': files.readSigned(text, 'c2hvcnQ'),
    'not one of ours': files.readSigned('hello', KEY),
    'nothing': files.readSigned(undefined, KEY),
  };
  for (const [why, said] of Object.entries(refused)) assert.equal(said, null, why);
  for (const [why, change] of Object.entries({
    'up and out': { f: '../../etc/passwd' },
    'up inside': { f: 'workspaces/../secrets.json' },
    'from the root': { f: '/etc/passwd' },
    'a backslash': { f: 'workspaces\\..\\x' },
    'another verb': { m: 'DELETE' },
    'nobody': { p: 'me' },
    'a file sent anywhere else': { m: 'PUT', b: 5, h: sha('hello') },
    'one with no size': { m: 'PUT', f: 'uploads/run/1', h: sha('hello') },
    'one with no hash': { m: 'PUT', f: 'uploads/run/1', b: 5 },
  })) assert.equal(files.readSigned(files.signFile({ ...payload, ...change }, KEY), KEY), null, why);
  assert.throws(() => files.signFile(payload, 'c2hvcnQ'), /no key/);

  // The same through the gateway: another verb, a link of the disk that leads out, a folder.
  const ask = (change, init) => fetch(`${url()}/files/${files.signFile({ ...payload, ...change }, KEY)}`, init);
  assert.equal((await ask({}, { method: 'PUT', body: 'hello' })).status, 403);
  assert.equal((await ask({ m: 'PUT', f: 'uploads/run/1', b: 5, h: sha('hello') })).status, 403);
  const outside = mkdtempSync(join(scratch, 'outside-'));
  writeFileSync(join(outside, 'secret.txt'), 'not theirs');
  symlinkSync(outside, join(folder, 'way-out'));
  symlinkSync(join(outside, 'secret.txt'), at('out', 'link.mp4'));
  assert.equal((await ask({ f: 'way-out/secret.txt' })).status, 404);
  assert.equal((await ask({ f: 'workspaces/default/creative/out/link.mp4' })).status, 404);
  assert.equal((await ask({ f: 'workspaces/default/creative/out' })).status, 404);
  assert.deepEqual(gateway.said.at(-1), { person: PERSON, status: 404 });
});

for (const where of ['disk', 'r2']) {
  test(`what the helper sends is taken only when it is what was announced (${where})`, async () => {
    online(where);
    const film = at('out', 'h1.mp4');
    const said = { bytes: video.length, type: 'video/mp4', sha256: sha(video), run: 'mfz1k2-a1b2c3' };
    const one = await files.uploadFor(film, said);
    assert.match(one.upload, /^mfz1k2-a1b2c3\.[0-9a-f]{18}$/);
    assert.deepEqual([one.method, one.headers], ['PUT', { 'content-type': 'video/mp4', 'content-length': String(video.length) }]);
    assert.ok(Date.parse(one.ends) > Date.now() + 800_000);
    await assert.rejects(files.takeUpload(one.upload, film), /has not arrived yet/);
    // Another type, another size: the place it is sent to says no by itself.
    assert.ok((await put(one, video, { 'content-type': 'image/png' })).status >= 400);
    assert.ok((await put(one, video.subarray(1))).status >= 400);
    assert.equal(files.kept(film), null);
    assert.equal((await put(one, video)).status, 200);
    assert.equal(files.kept(film), null, 'sent is not taken');
    await assert.rejects(files.takeUpload(one.upload, at('out', 'h2.mp4')), /Nothing was sent for h2\.mp4/, 'it was announced for another file');
    await assert.rejects(files.takeUpload(one.upload, film, { sha256: sha('other') }), /not what was announced/);
    let looked = null;
    const kept = await files.takeUpload(one.upload, film, { bytes: video.length, sha256: sha(video), look: (first, facts) => (looked = [first.length, facts]) });
    assert.deepEqual(looked, [256 * 1024, { bytes: video.length, type: 'video/mp4', sha256: sha(video) }]);
    assert.deepEqual([kept.where, kept.bytes, kept.sha256], [where === 'disk' ? 'disk' : 'bucket', video.length, sha(video)]);
    assert.ok(readFileSync(await files.bring(film, join(folder, 'back.mp4'))).equals(video));
    // Asked again because the answer was lost: it is there. Another one: it is gone.
    assert.equal((await files.takeUpload(one.upload, film, { sha256: sha(video) })).sha256, sha(video));
    await assert.rejects(files.takeUpload(one.upload, film), /taken already/);
    assert.ok((await put(one, video)).status >= 400 || where === 'r2', 'the gateway takes nothing more');
    assert.equal([...bucket.objects.keys()].filter((key) => !key.includes('/uploads/')).length, where === 'r2' ? 1 : 0);

    // Not what it said it was, though as long: refused, and nothing of it left.
    const lie = await files.uploadFor(film, { ...said, sha256: sha('something else') });
    const sent = await put(lie, video);
    if (where === 'r2') {
      assert.equal(sent.status, 200, 'a bucket does not know of hashes');
      await assert.rejects(files.takeUpload(lie.upload, film), /not what was announced/);
    } else assert.equal(sent.status, 400);
    assert.equal(files.kept(film).sha256, sha(video), 'what was there stays');

    // One that `look` refuses is not kept either.
    const bad = await files.uploadFor(film, said);
    await put(bad, video);
    await assert.rejects(files.takeUpload(bad.upload, film, { look: () => { throw new UserError('It is not a video.'); } }), /It is not a video/);

    // Held until everything that came with it has been looked at.
    const next = await files.uploadFor(film, { ...said, bytes: 3000, sha256: sha(video.subarray(0, 3000)) });
    await put(next, video.subarray(0, 3000));
    const held = await files.holdUpload(next.upload, film);
    assert.equal(files.kept(film).bytes, video.length);
    await held.place();
    assert.equal(files.kept(film).bytes, 3000);
    await files.dropUploads('mfz1k2-a1b2c3');
    assert.equal(existsSync(join(folder, 'uploads', 'mfz1k2-a1b2c3')), false);
    assert.equal(bucket.objects.size, where === 'r2' ? 1 : 0, 'only the last one is kept, and nothing of what was sent');
    assert.deepEqual(tree().filter((name) => /part|held|tmp/.test(name)), []);
  });
}

test('what may be announced is said in the contract: a run, a type, a size, a hash and a place of theirs', async () => {
  online();
  const good = { bytes: 10, type: 'image/jpeg', sha256: sha('x'), run: 'run-1' };
  const file = at('out', 'h1.jpg');
  for (const [change, why] of [
    [{ type: 'image/png' }, /cannot be sent as image\/png/],
    [{ type: 'text/html' }, /cannot be sent as text\/html/],
    [{ bytes: 0 }, /how many bytes/],
    [{ bytes: 1.5 }, /how many bytes/],
    [{ bytes: files.SENT.most + 1 }, /up to 200 MB/],
    [{ sha256: 'abc' }, /sha256/],
    [{ run: '../x' }, /for a run/],
    [{ run: undefined }, /for a run/],
  ]) await assert.rejects(files.uploadFor(file, { ...good, ...change }), why);
  await assert.rejects(files.uploadFor(join(folder, '..', 'x.jpg'), good), /Not inside/);
  await assert.rejects(files.uploadFor(at('plan.json'), { ...good, type: 'application/json' }), /cannot be sent/);
  for (const upload of [undefined, '', '../..', 'run-1.zz', `run-1.${'0'.repeat(18)}`, `../../x.${'0'.repeat(18)}`]) await assert.rejects(files.takeUpload(upload, file), /Nothing was sent/);
  // The announcement is gone once its run is over: the address opens nothing any more.
  const one = await files.uploadFor(file, { ...good, sha256: sha('0123456789') });
  await files.dropUploads('run-1');
  assert.equal((await put(one, '0123456789')).status, 403);
  await files.dropUploads('../workspaces');
});

test('in a bucket a file is a key of theirs with a note, and the disk keeps nothing', async () => {
  online('r2');
  const film = at('out', 'h1.mp4');
  await files.keep(film, video);
  const [key] = bucket.objects.keys();
  assert.match(key, new RegExp(`^people/${PERSON}/workspaces/default/creative/out/h1\\.mp4/[\\w-]{12}$`));
  assert.deepEqual({ ...noted(film), at: 0 }, { key, bytes: video.length, type: 'video/mp4', sha256: sha(video), at: 0 });
  assert.deepEqual(tree(), ['workspaces/default/creative/out/h1.mp4.kept.json']);
  assert.deepEqual([files.kept(film).where, files.kept(film).sha256], ['bucket', sha(video)]);

  // Lent, and gone when whoever needed it is done.
  let path = null;
  assert.equal(await files.borrow(film, (lent) => readFileSync((path = lent)).length), video.length);
  assert.ok(path !== film && !existsSync(path));

  // Anybody can open its address until it ends; a media route sends the player there.
  const link = await files.linkTo(film, { seconds: 60 });
  const part = await fetch(link, { headers: { range: 'bytes=10-19' } });
  assert.equal(part.status, 206);
  assert.ok(Buffer.from(await part.arrayBuffer()).equals(video.subarray(10, 20)));
  const [route, again] = [await answered(film), await answered(film)];
  assert.deepEqual([route.status, route.headers['cache-control'], route.body.length], [302, 'private, no-store', 0]);
  assert.equal(route.headers.location, again.headers.location, 'the same address for a while: a browser that has it does not bring it again');
  assert.equal((await fetch(route.headers.location)).headers.get('content-type'), 'video/mp4');
  assert.deepEqual(files.mediaHosts(), [new URL(link).origin]);

  // The same file somewhere else, each on its own from then on; a new one takes the place of the old one, which goes.
  await files.copyKept(film, at('kept', 'h1.mp4'));
  assert.equal(bucket.objects.size, 2);
  await files.keep(film, Buffer.from('another one'));
  assert.equal(bucket.objects.size, 2);
  assert.equal(bucket.objects.has(key), false);
  assert.ok(readFileSync(await files.bring(at('kept', 'h1.mp4'), join(folder, 'back.mp4'))).equals(video));
  await files.dropKept(film);
  await files.dropKept(at('kept', 'h1.mp4'));
  assert.equal(bucket.objects.size, 0);
  assert.equal(files.kept(film), null);
});

test('a file that comes back broken is never taken for the one that was kept', async () => {
  online('r2');
  const film = at('out', 'h1.mp4');
  await files.keep(film, video);
  const [key, object] = [...bucket.objects][0];
  bucket.objects.set(key, { ...object, body: Buffer.concat([video.subarray(0, 299_999), Buffer.from([video.at(-1) ^ 1])]) });
  await assert.rejects(files.bring(film, join(folder, 'back.mp4')), /did not come whole/);
  await assert.rejects(files.borrow(film, () => assert.fail('nobody is given a broken file')), /did not come whole/);
  assert.deepEqual(tree().filter((name) => !name.endsWith('.kept.json')), []);
  // Nor is one the bucket could not take: what was there stays.
  bucket.fail({ method: 'PUT', status: 403, code: 'AccessDenied', times: 1 });
  await assert.rejects(files.keep(film, Buffer.from('new')), UserError);
  assert.equal(files.kept(film).sha256, sha(video));
});

test('a file from before there was a bucket goes there the first time it is asked for, but the logo stays', async () => {
  online();
  const [film, logo] = [at('out', 'h1.mp4'), join(folder, 'workspaces', 'default', 'footage', 'brand-logo.png')];
  await files.keep(film, video);
  online('r2');
  await files.keep(logo, Buffer.from('a logo'));
  assert.deepEqual([files.kept(film).where, files.kept(logo).where, bucket.objects.size], ['disk', 'disk', 0]);
  assert.ok(existsSync(logo));
  const link = await files.linkTo(film);
  assert.ok(Buffer.from(await (await fetch(link)).arrayBuffer()).equals(video));
  assert.deepEqual([files.kept(film).where, existsSync(film)], ['bucket', false]);
});

test('with a bucket the logo is sent to it and lent from it, and is kept on the disk', async () => {
  online('r2');
  const [logo, other] = ['brand-logo.png', 'brand-logo.jpg'].map((name) => join(folder, 'workspaces', 'default', 'footage', name));
  const said = (data, type = 'image/png') => ({ bytes: data.length, type, sha256: sha(data), run: 'run-1' });
  const [first, second] = [Buffer.from('a logo'), Buffer.from('another logo')];
  const here = () => [...bucket.objects.keys()].filter((key) => key.includes('/footage/'));
  const one = await files.uploadFor(logo, said(first));
  assert.equal(new URL(one.url).origin, new URL(bucket.env.OPENADSTUDIO_R2_ENDPOINT).origin, 'the gateway takes nothing when there is a bucket');
  await assert.rejects(files.takeUpload(one.upload, logo), /has not arrived yet/);
  assert.equal((await put(one, first)).status, 200);
  let looked = null;
  const there = await files.takeUpload(one.upload, logo, { look: (head) => (looked = head.toString()) });
  assert.deepEqual([looked, there.where, there.sha256, readFileSync(logo, 'utf8'), bucket.objects.size], ['a logo', 'disk', sha(first), 'a logo', 0]);
  // Its address is of a copy in the bucket, put there once.
  const link = await files.linkTo(logo, { steady: 600 });
  assert.equal(await (await fetch(link)).text(), 'a logo');
  assert.equal(await files.linkTo(logo, { steady: 600 }), link);
  assert.deepEqual(here(), [`people/${PERSON}/workspaces/default/footage/brand-logo.png/${sha(first).slice(0, 12)}`]);
  // Another one takes its place, with the copy; and what is not what was announced never does.
  const two = await files.uploadFor(logo, said(second));
  await put(two, second);
  await files.takeUpload(two.upload, logo);
  assert.deepEqual([readFileSync(logo, 'utf8'), here()], ['another logo', []]);
  assert.equal(await (await fetch(await files.linkTo(logo))).text(), 'another logo');
  const lie = await files.uploadFor(logo, { ...said(first), sha256: sha('something else') });
  await put(lie, first);
  await assert.rejects(files.takeUpload(lie.upload, logo), /not what was announced/);
  const bad = await files.uploadFor(other, said(first, 'image/jpeg'));
  await put(bad, first);
  await assert.rejects(files.takeUpload(bad.upload, other, { look: () => { throw new UserError('It is not a picture.'); } }), /not a picture/);
  assert.deepEqual([readFileSync(logo, 'utf8'), existsSync(other), here().length], ['another logo', false, 1]);
  // The same one again leaves its copy where it is.
  const same = await files.uploadFor(logo, said(second));
  await put(same, second);
  await files.takeUpload(same.upload, logo);
  assert.equal(here().length, 1);
  await files.dropKept(logo);
  assert.deepEqual(here(), []);
  await files.dropUploads('run-1');
  assert.deepEqual([tree(), bucket.objects.size], [[], 0]);
});

test('nothing leaves the folder of a person nor their part of the bucket', async () => {
  online('r2');
  for (const path of [join(folder, '..', 'x.mp4'), join(folder, 'a', '..', '..', 'x.mp4'), '/etc/x.mp4', folder]) {
    await assert.rejects(files.keep(path, Buffer.from('x')), /Not inside/, path);
  }
  // Somebody else's key, or that of another file, written in a note: as if it were not there, and never taken away.
  const film = at('out', 'h1.mp4');
  for (const key of [`people/${OTHER}/workspaces/default/creative/out/h1.mp4/abcdefghijkl`, `people/${PERSON}/workspaces/default/creative/out/h2.mp4/abcdefghijkl`, `people/${PERSON}/workspaces/default/creative/out/h1.mp4/../../../x`, 'server.json']) {
    bucket.objects.set(key, { body: Buffer.from('theirs'), type: 'video/mp4', at: new Date() });
    writeJson(`${film}.kept.json`, { key, bytes: 6, type: 'video/mp4', sha256: sha('theirs'), at: new Date().toISOString() });
    assert.equal(files.kept(film), null, key);
    await assert.rejects(files.linkTo(film), UserError);
    await files.dropKept(film);
    await files.keep(film, Buffer.from('mine'));
    await files.dropKept(film);
    assert.ok(bucket.objects.has(key), key);
    if (key.includes('..')) bucket.objects.delete(key);
  }
  // A person who leaves takes theirs and nobody else's.
  await files.keep(film, Buffer.from('mine'));
  assert.equal(await files.forgetFiles(PERSON), 2);
  assert.deepEqual([...bucket.objects.keys()].sort(), [`people/${OTHER}/workspaces/default/creative/out/h1.mp4/abcdefghijkl`, 'server.json']);
  await assert.rejects(files.forgetFiles(''), /Whose/);
  await assert.rejects(files.forgetFiles('../'), /Whose/);
});

test('how much a person keeps counts what is in the bucket and what is on its way', async () => {
  online('r2', { OPENADSTUDIO_QUOTA_GB: '0.001' });
  const limit = Math.round(0.001 * 1024 ** 3);
  const used = () => files.room().used;
  assert.equal(Math.round(files.room().limit), limit);
  await files.keep(at('out', 'h1.mp4'), video);
  assert.ok(used() >= video.length && used() < video.length + 5000, String(used()));
  const one = await files.uploadFor(at('out', 'h2.mp4'), { bytes: 700_000, type: 'video/mp4', sha256: sha('x'), run: 'run-1' });
  assert.ok(used() >= 1_000_000 && used() < 1_010_000);
  await assert.rejects(files.uploadFor(at('out', 'h3.mp4'), { bytes: 100_000, type: 'video/mp4', sha256: sha('x'), run: 'run-1' }), /There is no room left: OpenAdStudio keeps 0 GB for each person/);
  assert.ok(one.url);
  await files.dropUploads('run-1');
  files.needRoom(100_000);
  // What nobody took is let go of a day later, by itself.
  const old = await files.uploadFor(at('out', 'h2.mp4'), { bytes: 10, type: 'video/mp4', sha256: sha('x'), run: 'run-2' });
  const long = new Date(Date.now() - 25 * 3_600_000);
  const [run, id] = old.upload.split('.');
  utimesSync(join(folder, 'uploads', run, `${id}.json`), long, long);
  await files.uploadFor(at('out', 'h2.mp4'), { bytes: 10, type: 'video/mp4', sha256: sha('x'), run: 'run-3' });
  assert.deepEqual(readdirSync(join(folder, 'uploads')), ['run-3']);
  // So is what the bucket has of a run nobody knows of any more, once a day.
  const theirs = (run, age) => [`people/${PERSON}/uploads/${run}/x/abcdefghijkl`, { body: Buffer.from('x'), type: 'video/mp4', at: new Date(Date.now() - age * 3_600_000) }];
  process.env.OPENADSTUDIO_HOME = folder = mkdtempSync(join(scratch, 'home-'));
  for (const one of [theirs('run-4', 25), theirs('run-5', 1)]) bucket.objects.set(...one);
  await files.uploadFor(at('out', 'h2.mp4'), { bytes: 10, type: 'video/mp4', sha256: sha('x'), run: 'run-3' });
  assert.deepEqual([...bucket.objects.keys()].filter((key) => key.includes('/uploads/')), [theirs('run-5')[0]]);
});

test('an address of the bucket goes on taking its file when the work is over: what it may bring is counted until it ends, and then goes', async (t) => {
  online('r2', { OPENADSTUDIO_QUOTA_GB: '0.001' });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const later = (minutes) => t.mock.timers.setTime(Date.now() + minutes * 60_000);
  const film = at('out', 'h1.mp4');
  const said = { bytes: video.length, type: 'video/mp4', sha256: sha(video) };
  // Begun and stopped, over and over: three times is all that fits, whatever was let go.
  const given = [];
  let refused = null;
  for (let round = 1; round <= 8 && !refused; round += 1) {
    await files.uploadFor(film, { ...said, run: `run-${round}` }).then((one) => given.push(one), (error) => (refused = error));
    await files.dropUploads(`run-${round}`);
  }
  assert.equal(given.length, 3);
  assert.ok(refused instanceof UserError);
  assert.match(refused.message, /no room for this yet[\s\S]*15 minutes\. Try again then/);
  files.needRoom(100_000); // What else they keep is not held back by it.
  for (const one of given) assert.equal((await put(one, video)).status, 200, 'nothing takes the address back');
  assert.equal(bucket.objects.size, 3);
  assert.deepEqual(tree(), []);
  // A quarter of an hour later they take nothing more, and there is room again. What had begun to come has as long to end.
  const end = files.lateAt();
  assert.ok(end > Date.now() + 25 * 60_000 && end <= Date.now() + 31 * 60_000);
  later(16);
  assert.ok((await put(given[0], video)).status >= 400);
  const waited = await files.uploadFor(film, { ...said, run: 'run-9' });
  await put(waited, video);
  later(14.5);
  await files.sweepLate();
  assert.deepEqual([...bucket.objects.keys()].map((key) => key.split('/')[3]), ['run-9'], 'what somebody waits for stays');
  assert.equal((await files.takeUpload(waited.upload, film)).bytes, video.length);
  // One that was taken is the same: its address goes on for the rest of its time. Nobody is woken for it: whoever sends the
  // next file lets it go, though it is another process of theirs.
  assert.equal((await put(waited, video)).status, 200);
  assert.deepEqual([bucket.objects.size, files.lateAt()], [2, null]);
  files.noteOpen();
  const after_ = await import('../server/files.mjs?another');
  later(31);
  await after_.uploadFor(film, { bytes: 10, type: 'video/mp4', sha256: sha('x'), run: 'run-10' });
  assert.equal(bucket.objects.size, 1);
  after_.noteOpen();
  assert.ok(!existsSync(join(folder, 'open-uploads.json')), 'and nothing is left to know of it');
  assert.equal(files.kept(film).bytes, video.length);
});

test('an address a service gives is followed only when it is https, or on this computer beside a stand-in', () => {
  const ok = (value, options) => files.safeAddress(value, options)?.href ?? null;
  assert.equal(ok('https://v3.fal.media/files/a.mp4'), 'https://v3.fal.media/files/a.mp4');
  assert.equal(ok('http://v3.fal.media/files/a.mp4'), null);
  assert.equal(ok('file:///etc/passwd'), null);
  assert.equal(ok('https://me:pw@v3.fal.media/a'), null);
  assert.equal(ok('http://127.0.0.1:47001/a'), null, 'not when the service is out there');
  assert.equal(ok('http://127.0.0.1:47001/a', { beside: 'https://mcp.fal.ai/mcp' }), null);
  assert.equal(ok('http://127.0.0.1:47001/a', { beside: 'http://127.0.0.1:47002/mcp' }), 'http://127.0.0.1:47001/a');
  const hosts = ['fal.media'];
  assert.equal(ok('https://v3b.fal.media/a', { hosts }), 'https://v3b.fal.media/a');
  assert.equal(ok('https://fal.media.evil.example/a', { hosts }), null);
  assert.equal(ok('https://notfal.media/a', { hosts }), null);
  assert.equal(ok('https://v3.fal.media:8443/a', { hosts }), null);
  assert.equal(ok('nonsense'), null);
  // None that is of this computer or of its network, whoever gives it and however it is written.
  for (const inside of ['127.0.0.1', '2130706433', '10.0.0.5', '192.168.1.2', '100.100.1.2', '169.254.169.254', '[::1]', '[::ffff:10.0.0.1]', '[fd00::1]', 'localhost', 'localhost.', 'files.internal', 'printer.local', 'files']) assert.equal(ok(`https://${inside}/a`), null, inside);
  assert.equal(ok('https://up.example.com:8443/a'), 'https://up.example.com:8443/a');
});
