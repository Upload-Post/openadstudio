// The bucket (server/storage.mjs): its signatures against the examples AWS publishes, and everything it does against a
// bucket on this computer that checks them for real (scripts/fake-bucket.mjs). Nothing goes out to the internet.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buffer as readAll } from 'node:stream/consumers';
import { after, before, test } from 'node:test';
import { startBucket } from '../scripts/fake-bucket.mjs';

const realFetch = globalThis.fetch;
/** Only this computer answers. */
globalThis.fetch = (url, options) => (new URL(url).hostname === '127.0.0.1' ? realFetch(url, options) : Promise.reject(new Error('No network in these tests.')));

const { StorageError, createStorage, proveStorage, signLink, signRequest, storage, storageSettings } = await import('../server/storage.mjs');

let bucket;
let store;
before(async () => {
  bucket = await startBucket({ page: 3 });
  store = createStorage(bucket.settings, { pause: 1 });
});
after(async () => {
  globalThis.fetch = realFetch;
  await bucket.close();
});

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const fails = (promise) => promise.then(() => assert.fail('it went well'), (error) => error);

// "Signature Calculations for the Authorization Header" and "Authenticating Requests: Using Query Parameters" (AWS, Amazon
// S3 API reference): the same key, secret, day and answers as printed there.
const AWS = { keyId: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1', host: 'examplebucket.s3.amazonaws.com', at: Date.UTC(2013, 4, 24) };
const signatureOf = (headers) => /Signature=([0-9a-f]{64})$/.exec(headers.authorization)[1];

test('a request is signed as in the examples AWS publishes', () => {
  const get = signRequest({ ...AWS, method: 'GET', path: '/test.txt', headers: { Range: 'bytes=0-9' } });
  assert.equal(get.authorization, 'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  assert.deepEqual([get['x-amz-date'], get['x-amz-content-sha256'], get.range], ['20130524T000000Z', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'bytes=0-9']);

  const body = 'Welcome to Amazon S3.';
  const put = signRequest({ ...AWS, method: 'PUT', path: '/test%24file.text', headers: { Date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' }, payload: sha256(body) });
  assert.equal(sha256(body), '44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072');
  assert.equal(signatureOf(put), '98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd');

  assert.equal(signatureOf(signRequest({ ...AWS, method: 'GET', path: '/', query: { lifecycle: '' } })), 'fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543');
  assert.equal(signatureOf(signRequest({ ...AWS, method: 'GET', path: '/', query: { prefix: 'J', 'max-keys': 2 } })), '34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7');
});

test('an address is signed as in the example AWS publishes', () => {
  const query = signLink({ ...AWS, method: 'GET', path: '/test.txt', seconds: 86_400 });
  assert.equal(
    query,
    'X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404'
  );
});

test('a file is put, looked at, read whole and in parts, copied, listed and taken away', async () => {
  const body = Buffer.from(Array.from({ length: 5000 }, (_, at) => at % 251));
  const key = "people/3f9c1a2b7d10/a folder/it's (one) film, año+1 & more$~!*.mp4/aB3_-xyz0189";
  assert.equal(await store.head(key), null);
  assert.deepEqual(await store.put(key, body, { type: 'video/mp4' }), { bytes: 5000, type: 'video/mp4' });
  const seen = await store.head(key);
  assert.deepEqual([seen.bytes, seen.type, Number.isNaN(Date.parse(seen.at))], [5000, 'video/mp4', false]);

  const whole = await store.get(key);
  assert.deepEqual([whole.bytes, whole.total, whole.type], [5000, 5000, 'video/mp4']);
  assert.ok((await readAll(whole.stream)).equals(body));
  const part = await store.get(key, { from: 10, to: 19 });
  assert.deepEqual([part.bytes, part.total, [...(await readAll(part.stream))]], [10, 5000, [...body.subarray(10, 20)]]);
  const end = await store.get(key, { from: 4990 });
  assert.equal((await readAll(end.stream)).length, 10);

  await store.copy(key, 'people/3f9c1a2b7d10/copy/1');
  assert.ok(bucket.objects.get('people/3f9c1a2b7d10/copy/1').body.equals(body));
  for (let at = 0; at < 6; at += 1) await store.put(`people/3f9c1a2b7d10/many/${at}`, 'x');
  await store.put('people/other/many/9', 'x');
  const listed = await store.list('people/3f9c1a2b7d10/');
  assert.equal(listed.length, 8, 'every page of the list, and nobody else’s');
  assert.deepEqual(listed.find((one) => one.key === key), { key, bytes: 5000, at: bucket.objects.get(key).at.toISOString() });

  await store.remove(key);
  await store.remove(key);
  assert.equal(await store.head(key), null);
  const gone = await fails(store.get(key));
  assert.ok(gone instanceof StorageError);
  assert.deepEqual([gone.status, gone.code, gone.passing, gone.message], [404, 'NoSuchKey', false, 'That file is not in the store of files (NoSuchKey).']);
});

test('a file is sent as it is read, never held whole, and the bucket refuses one that is not what was said', async () => {
  const chunk = Buffer.alloc(64 * 1024, 7);
  const bytes = chunk.length * 80;
  let [out, most] = [0, 0];
  const whole = createHash('sha256');
  for (let at = 0; at < 80; at += 1) whole.update(chunk);
  const body = async function* () {
    for (let at = 0; at < 80; at += 1) {
      out += 1;
      most = Math.max(most, out);
      yield chunk;
      out -= 1;
    }
  };
  const hash = whole.digest('hex');
  await store.put('big/1', body, { type: 'video/mp4', bytes, sha256: hash });
  assert.deepEqual([sha256(bucket.objects.get('big/1').body), most], [hash, 1]);
  const wrong = await fails(store.put('big/2', body, { type: 'video/mp4', bytes, sha256: sha256('another') }));
  assert.equal(wrong.code, 'XAmzContentSHA256Mismatch');
  assert.equal(bucket.objects.has('big/2'), false);
  // Without a hash it is said that the body is not signed; without a size nothing is sent.
  await store.put('big/3', body, { type: 'video/mp4', bytes });
  assert.equal(bucket.objects.get('big/3').body.length, bytes);
  assert.equal((await fails(store.put('big/4', body, { type: 'video/mp4' }))).code, 'NoSize');
});

test('an address to read gives that file until it ends, and nothing else', async () => {
  await store.put('people/a/film.mp4/1', 'the film', { type: 'video/mp4' });
  const link = store.readLink('people/a/film.mp4/1', { seconds: 60, download: 'ad-"dinner"\r\n.mp4', type: 'video/mp4' });
  assert.ok(link.startsWith(`${bucket.url}/openads-test/people/a/film.mp4/1?`) && link.length < 2048);
  const answer = await fetch(link, { headers: { range: 'bytes=4-7' } });
  assert.deepEqual([answer.status, await answer.text(), answer.headers.get('content-disposition'), answer.headers.get('content-range')], [206, 'film', 'attachment; filename="ad-dinner.mp4"', 'bytes 4-7/8']);

  const status = async (url, options) => (await fetch(url, options)).status;
  assert.equal(await status(link.replace('film.mp4/1', 'film.mp4/2')), 403, 'another file');
  assert.equal(await status(link.replace('X-Amz-Expires=60', 'X-Amz-Expires=6000')), 403, 'longer than was given');
  assert.equal(await status(link, { method: 'PUT', body: 'mine', headers: { 'content-type': 'video/mp4' } }), 403, 'only to read');
  assert.equal(await status(link, { method: 'DELETE' }), 403);
  assert.equal(await status(link.split('?')[0]), 403, 'never without its signature');
  const old = createStorage(bucket.settings, { now: () => Date.now() - 61_000 }).readLink('people/a/film.mp4/1', { seconds: 60 });
  const over = await fetch(old);
  assert.deepEqual([over.status, /Request has expired/.test(await over.text())], [403, true]);
  const stranger = createStorage({ ...bucket.settings, secret: 'another-secret' });
  assert.equal(await status(stranger.readLink('people/a/film.mp4/1')), 403);
  // Never longer than any S3 allows, never none at all.
  assert.match(store.readLink('a/b', { seconds: 1e9 }), /X-Amz-Expires=604800&/);
  assert.match(store.readLink('a/b', { seconds: 0 }), /X-Amz-Expires=1&/);
});

test('an address to write takes one file of the type and the length it was signed for', async () => {
  const body = Buffer.from('a finished video');
  const link = store.writeLink('people/a/uploads/r1/x', { seconds: 60, type: 'video/mp4', bytes: body.length });
  const send = async (url, sent, type, headers = {}) => (await fetch(url, { method: 'PUT', body: sent, headers: { ...(type ? { 'content-type': type } : {}), ...headers } })).status;
  assert.equal(await send(link, Buffer.concat([body, body]), 'video/mp4'), 403, 'a longer one');
  assert.equal(await send(link, body.subarray(1), 'video/mp4'), 403, 'a shorter one');
  assert.equal(await send(link, body, 'text/html'), 403, 'another type');
  assert.equal(await send(link, body, null), 403, 'no type');
  assert.equal(await send(link.replace('/r1/x', '/r2/x'), body, 'video/mp4'), 403, 'another place');
  assert.equal(bucket.objects.has('people/a/uploads/r1/x'), false);
  assert.equal(await send(link, body, 'video/mp4'), 200);
  assert.ok(bucket.objects.get('people/a/uploads/r1/x').body.equals(body));
  // With the length said too, as a file sent as a stream has to.
  const streamed = async function* () {
    yield body.subarray(0, 5);
    yield body.subarray(5);
  };
  assert.equal((await fetch(link, { method: 'PUT', body: streamed(), duplex: 'half', headers: { 'content-type': 'video/mp4', 'content-length': String(body.length) } })).status, 200);
  assert.equal(await send(link, body, 'video/mp4', { 'content-length': String(body.length) }), 200);
  const old = createStorage(bucket.settings, { now: () => Date.now() - 61_000 }).writeLink('people/a/uploads/r1/y', { seconds: 60, type: 'video/mp4', bytes: body.length });
  assert.equal(await send(old, body, 'video/mp4'), 403);
  assert.equal(await (await fetch(link)).status, 403, 'it only writes');
  for (const wrong of [{ type: 'video/mp4' }, { type: 'video/mp4', bytes: 0 }, { type: 'video/mp4', bytes: 1.5 }, { bytes: 4 }]) assert.throws(() => store.writeLink('a/b', wrong), /its type and its size/);
});

test('a key says one thing in every way of reading it', async () => {
  for (const key of ['', 'a//b', '/a', 'a/', '../a', 'a/../b', 'a/./b', 'a\\b', 'a\nb', 'a\u0000b', null, 'x'.repeat(1025)]) {
    assert.equal((await fails(store.put(key, 'x'))).code, 'BadKey', JSON.stringify(key));
    assert.throws(() => store.readLink(key), /not the name of a kept file/);
  }
  // What only looks like one is a name like any other.
  await store.put('a/%2e%2e/b', 'x');
  assert.ok(bucket.objects.has('a/%2e%2e/b'));
});

test('a bucket that is busy, that hangs up or that says nothing is asked again; one that says no is not', async () => {
  await store.put('try/1', 'one');
  const count = (method) => bucket.asked.filter((one) => one.method === method).length;
  let start = count('PUT');
  bucket.fail({ method: 'PUT', status: 503, code: 'SlowDown', times: 2 });
  await store.put('try/2', 'two');
  assert.deepEqual([count('PUT') - start, bucket.objects.get('try/2').body.toString()], [3, 'two']);
  // It took the file and hung up before saying so: sent again, there once.
  bucket.fail({ method: 'PUT', deaf: true });
  await store.put('try/3', async function* () { yield Buffer.from('three'); }, { bytes: 5 });
  assert.equal(bucket.objects.get('try/3').body.toString(), 'three');
  bucket.fail({ method: 'GET', drop: true });
  assert.equal((await readAll((await store.get('try/1')).stream)).toString(), 'one');
  // A copy that fails after it began to answer well.
  bucket.fail({ method: 'PUT', inside: true });
  await store.copy('try/1', 'try/4');
  assert.equal(bucket.objects.get('try/4').body.toString(), 'one');
  bucket.fail({ method: 'PUT', inside: true, times: 9 });
  const never = await fails(store.copy('try/1', 'try/5'));
  assert.deepEqual([never.passing, never.message], [true, 'The store of files is busy (InternalError). Try again in a minute.']);
  bucket.clear();

  start = count('GET');
  const stranger = createStorage({ ...bucket.settings, keyId: 'nobody' }, { pause: 1 });
  const no = await fails(stranger.get('try/1'));
  assert.deepEqual([no.status, no.code, no.passing, count('GET') - start], [403, 'InvalidAccessKeyId', false, 1]);
  assert.equal(no.message, 'The store of files refused what it was asked (InvalidAccessKeyId).');

  // Nothing moves: it gives up by itself, and at once when whoever asked is not waiting any more.
  const hasty = createStorage(bucket.settings, { pause: 1, tries: 2, quiet: 60 });
  bucket.fail({ method: 'GET', hang: true, times: 2 });
  const silent = await fails(hasty.get('try/1'));
  assert.deepEqual([silent.passing, silent.message], [true, 'The store of files stopped answering. Try again in a minute.']);
  bucket.fail({ method: 'GET', hang: true });
  const stop = new AbortController();
  setTimeout(() => stop.abort(new Error('Stopped.')), 20);
  assert.equal((await fails(store.get('try/1', { signal: stop.signal }))).message, 'Stopped.');
  bucket.clear();

  // Cut off in the middle of a file: whoever reads it is told, and never gets half of it as if it were whole.
  await store.put('try/6', Buffer.alloc(200_000, 1));
  bucket.fail({ method: 'GET', half: true });
  const half = await store.get('try/6');
  await assert.rejects(readAll(half.stream));

  // Nobody there at all.
  const nobody = createStorage({ ...bucket.settings, endpoint: 'http://127.0.0.1:9' }, { pause: 1, tries: 2 });
  assert.equal((await fails(nobody.head('a/b'))).message, 'The store of files could not be reached. Try again in a minute.');
});

test('the bucket is read from the environment, and what is missing is said by its name', async () => {
  assert.equal(storageSettings({}), null);
  assert.equal(storageSettings({ OPENADSTUDIO_STORAGE: 'disk' }), null);
  assert.equal(storageSettings({ OPENADSTUDIO_STORAGE: 'r2', OPENADSTUDIO_R2_ENDPOINT: 'https://x.example', OPENADSTUDIO_R2_BUCKET: 'openads' }).problem, 'OPENADSTUDIO_STORAGE is r2 and OPENADSTUDIO_R2_KEY_ID, OPENADSTUDIO_R2_SECRET are not set.');
  assert.match(storageSettings({ ...bucket.env, OPENADSTUDIO_R2_ENDPOINT: 'http://files.example' }).problem, /has to be an https address/);
  assert.match(storageSettings({ ...bucket.env, OPENADSTUDIO_R2_ENDPOINT: 'files' }).problem, /is not an address/);
  assert.match(storageSettings({ ...bucket.env, OPENADSTUDIO_R2_BUCKET: 'a/b' }).problem, /not the name of a bucket/);
  assert.equal(storageSettings({ ...bucket.env, OPENADSTUDIO_R2_REGION: '' }).settings.region, 'auto');

  assert.equal(storage(), null);
  Object.assign(process.env, bucket.env);
  try {
    assert.equal(storage().origin, bucket.url);
    assert.equal(storage(), storage());
    assert.equal(await proveStorage(), null);
    assert.equal([...bucket.objects.keys()].some((key) => key.startsWith('proof/')), false, 'it leaves nothing behind');
    assert.equal(await proveStorage({ env: { ...bucket.env, OPENADSTUDIO_R2_SECRET: 'wrong' } }), 'The bucket openads-test cannot be used: The store of files refused what it was asked (SignatureDoesNotMatch).');
    delete process.env.OPENADSTUDIO_R2_SECRET;
    assert.throws(() => storage(), /OPENADSTUDIO_R2_SECRET is not set/);
  } finally {
    for (const name of Object.keys(bucket.env)) delete process.env[name];
  }
});
