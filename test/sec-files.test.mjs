// What keeps the disk and the open files of the web version from running out, which everybody on it shares: a file is closed
// with whoever reads it, an address takes one sender at a time, what a person keeps is counted as the disk counts it, and
// what is written of a business that is brought sends this server nowhere.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, afterEach, before, beforeEach, test } from 'node:test';

const scratch = mkdtempSync(join(tmpdir(), 'openadstudio-sec-files-'));
process.env.OPENADSTUDIO_HOME = scratch;
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
globalThis.fetch = (to) => {
  throw new Error(`Went out: ${to}`);
};

const files = await import('../server/files.mjs');
const brought = await import('../server/brought.mjs');
const { putText, textsIn } = await import('../server/cloud/bring.mjs');
const { FILMING } = await import('../server/script.mjs');
const { bringTake, readHeld, takeRecord } = await import('../server/shoot.mjs');
const { withUploadPost } = await import('../server/uploadpost.mjs');
const { film } = await import('./fixtures/web-bring/computer.mjs');

const PERSON = '3f9c1a2b7d10';
const KEY = Buffer.alloc(32, 7).toString('base64url');
const MB = 1024 * 1024;
const sha = (data) => createHash('sha256').update(data).digest('hex');
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(what, why, ms = 5000) {
  for (const end = Date.now() + ms; ; await pause(20)) {
    if (await what()) return;
    if (Date.now() > end) throw new Error(`Never happened: ${why}`);
  }
}

let folder;
let gateway;
before(async () => {
  gateway = createServer((req, res) => files.serveSigned(req, res, req.url.slice('/files/'.length), { keyOf: () => KEY, folderOf: () => folder }));
  await new Promise((done) => gateway.listen(0, '127.0.0.1', done));
});
const CLOUD = ['OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_URL', 'OPENADSTUDIO_PERSON', 'OPENADSTUDIO_FILES_KEY', 'OPENADSTUDIO_QUOTA_GB'];
beforeEach(() => {
  folder = mkdtempSync(join(scratch, 'home-'));
  Object.assign(process.env, { OPENADSTUDIO_HOME: folder, OPENADSTUDIO_CLOUD: '1', OPENADSTUDIO_URL: `http://127.0.0.1:${gateway.address().port}`, OPENADSTUDIO_PERSON: PERSON, OPENADSTUDIO_FILES_KEY: KEY });
});
afterEach(() => {
  for (const name of CLOUD) delete process.env[name];
});
after(async () => {
  gateway.closeAllConnections();
  await new Promise((done) => gateway.close(done));
  rmSync(scratch, { recursive: true, force: true });
});
const put = (path, data) => {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), data);
  return join(folder, path);
};

/** How many files this process has open. */
const openFiles = () => readdirSync('/dev/fd').length;

test('a file is closed when whoever reads it leaves halfway, whole or a piece of it', { skip: !existsSync('/dev/fd') && 'there is no way to count them here' }, async () => {
  const { pathname } = new URL(await files.linkTo(put('creative/out/one.mp4', Buffer.alloc(8 * MB))));
  const leaves = (headers = {}) =>
    new Promise((done, stop) => {
      const asked = request({ host: '127.0.0.1', port: gateway.address().port, path: pathname, headers, agent: false }, (answer) => {
        assert.ok([200, 206].includes(answer.statusCode));
        answer.once('data', () => (answer.destroy(), done()));
        answer.on('error', () => {});
      });
      asked.on('error', stop);
      asked.end();
    });
  await leaves();
  await pause(200);
  const had = openFiles();
  for (let n = 0; n < 12; n += 1) await leaves(n % 2 ? { range: 'bytes=100-' } : {});
  await until(() => openFiles() <= had + 1, 'the files that nobody reads are closed');
});

test('an address takes one sender at a time, and the last one is the one that is heard', async () => {
  const video = randomBytes(2 * MB);
  const place = await files.uploadFor(join(folder, 'workspaces/default/creative/out/one.mp4'), { bytes: video.length, type: 'video/mp4', sha256: sha(video), run: 'run-1' });
  const uploads = join(folder, 'uploads', 'run-1');
  const parts = () => readdirSync(uploads).filter((name) => name.endsWith('.part'));
  /** All of it but its last bytes: whoever sends it has not ended. */
  const begin = () => {
    const one = { cut: false, status: null };
    one.request = request(place.url, { method: 'PUT', headers: place.headers, agent: false }, (answer) => {
      one.status = answer.statusCode;
      answer.resume();
    });
    one.request.on('error', () => (one.cut = true));
    one.request.write(video.subarray(0, -10));
    return one;
  };
  const senders = [];
  for (let n = 0; n < 6; n += 1) {
    senders.push(begin());
    await until(() => parts().some((name) => statSync(join(uploads, name)).size > MB), 'what the last one sends arrives');
  }
  const last = senders.pop();
  await until(() => senders.every((one) => one.cut || one.status) && parts().length === 1, 'the ones of before are let go');
  assert.ok(files.room().used < 2 * video.length + 20_000, 'what is on its way is on the disk once');
  last.request.end(video.subarray(-10));
  await until(() => last.status, 'an answer');
  assert.equal(last.status, 200);
  assert.deepEqual(parts(), []);
  assert.equal((await files.takeUpload(place.upload, join(folder, 'workspaces/default/creative/out/one.mp4'))).sha256, sha(video));
});

test('what a person keeps is counted as the disk counts it: a file with next to nothing in it takes its room too', () => {
  process.env.OPENADSTUDIO_QUOTA_GB = '0.001';
  for (let n = 0; n < 250; n += 1) put(`workspaces/default/ads/a${n}.json`, '{}');
  assert.equal(files.room().used, 250 * 4096);
  assert.throws(() => files.needRoom(100_000), /There is no room left/);
  // What is larger counts as it is.
  put('workspaces/default/creative/plan.json', Buffer.alloc(5000));
  assert.equal(files.sizeOf(join(folder, 'workspaces/default/creative')), 5000);
});

/** The disk, as it would say it is: in GB. */
function diskOf(t, { left, whole }) {
  t.mock.method(fs, 'statfsSync', () => ({ bsize: 4096, blocks: (whole * 1024 ** 3) / 4096, bfree: (left * 1024 ** 3) / 4096, bavail: (left * 1024 ** 3) / 4096 }));
  syncBuiltinESMExports();
}
const paid = { hook: 'dinner', made_at: '2026-12-20T10:00:00.000Z', endpoint: FILMING.endpoint, seconds: 6, usd: 0.96, url: 'https://v3.fal.media/files/dinner.mp4', prompt: 'A small kitchen.' };
const bring = (file) => bringTake(file, { get: async (_url, to) => writeFileSync(to, film(3, 30_000)) });

test('nothing new is taken when the disk of the server is nearly full, and what is paid for comes all the same', async (t) => {
  t.after(() => (t.mock.restoreAll(), syncBuiltinESMExports()));
  const place = (n) => files.uploadFor(join(folder, 'workspaces/default/creative/out/one.mp4'), { bytes: 1000, type: 'video/mp4', sha256: sha('x'), run: `run-${n}` });
  for (const [left, whole] of [[1.9, 50], [3, 200], [0, 80]]) {
    diskOf(t, { left, whole });
    assert.throws(() => files.needRoom(1), /almost full, so nothing new can be kept for now\. What you have is safe\. Tell whoever runs it\.$/, `${left} of ${whole}`);
    await assert.rejects(place(1), /almost full/);
    t.mock.restoreAll();
  }
  for (const [left, whole] of [[2.1, 50], [5, 200], [0, 0]]) {
    diskOf(t, { left, whole });
    files.needRoom(1);
    t.mock.restoreAll();
  }
  diskOf(t, { left: 1, whole: 50 });
  const file = put('workspaces/default/creative/assets/take-0a1b2c3d4e.json', JSON.stringify(paid)).replace(/json$/, 'mp4');
  await bring(file);
  assert.equal(files.kept(file).bytes, film(3, 30_000).length);
});

test('the films of a business that is brought come as files: their records keep no address', () => {
  putText('slotly', 'creative/assets/take-0a1b2c3d4e.json', JSON.stringify({ ...paid, heard: [{ text: 'Hello', from: 0, to: 1 }] }));
  const { url: _, ...rest } = paid;
  assert.deepEqual(JSON.parse(readFileSync(join(folder, 'workspaces/slotly/creative/assets/take-0a1b2c3d4e.json'), 'utf8')), { ...rest, heard: [{ text: 'Hello', from: 0, to: 1 }] });
  assert.deepEqual(textsIn('slotly'), ['creative/assets/take-0a1b2c3d4e.json']);
  // Everything else is written as it came.
  assert.equal(brought.asWritten('ads/one.json', '{ "source_url": "https://www.youtube.com/shorts/ad000000001" }'), '{ "source_url": "https://www.youtube.com/shorts/ad000000001" }');
});

test('one that never got to their computer is said, because it cannot come', () => {
  const root = join(folder, 'computer/workspaces/default');
  put('computer/workspaces/default/inputs.json', '{"url":"https://slotly.example/"}');
  put('computer/workspaces/default/creative/assets/take-0a1b2c3d4e.json', JSON.stringify(paid));
  put('computer/workspaces/default/creative/assets/take-1a1b2c3d4e.json', JSON.stringify({ ...paid, hook: 'lunch' }));
  put('computer/workspaces/default/creative/assets/take-1a1b2c3d4e.mp4', film(1));
  const { left } = brought.partsOf({ home: join(folder, 'computer'), dir: root, inputs: { url: 'https://slotly.example/' } });
  assert.equal(left.length, 1);
  assert.match(left[0], /^The film of “dinner” is paid for and never got to that computer.*filmed again\.$/);
});

test('a job that fal still holds comes with a business only when it is in fal’s own queue, and its film when there is room for it', async () => {
  const at = (host) => ({ index: 0, endpoint_id: FILMING.endpoint, request_id: 'r-1', attempt: 0, status_url: `${host}/requests/r-1/status`, response_url: `${host}/requests/r-1`, about: { hook: 'dinner', seconds: 6, usd: 0.96, make: 'm-1', prompt: 'A small kitchen.' } });
  const jobs = { aaaaaaaaaa: at('https://queue.fal.run/meta/muse-video-2'), bbbbbbbbbb: at('https://queue.example/a'), cccccccccc: at('https://127.0.0.1/a'), dddddddddd: { ...at('https://queue.fal.run/a'), response_url: 'https://queue.fal.run.example/a' } };
  putText('slotly', 'creative/assets/attempts.json', JSON.stringify({ attempts: { eeeeeeeeee: 2 }, jobs, sent: {} }));
  const kept = JSON.parse(readFileSync(join(folder, 'workspaces/slotly/creative/assets/attempts.json'), 'utf8'));
  assert.deepEqual(kept, { attempts: { eeeeeeeeee: 2 }, jobs: { aaaaaaaaaa: { ...jobs.aaaaaaaaaa, brought: true } }, sent: {} });

  // It is read from fal and written down as paid; its file waits for the room it takes.
  const takeFile = (key) => join(folder, 'workspaces/slotly/creative/assets', `take-${key}.mp4`);
  const fal = { resume: async (handles) => handles.map(() => ({ ok: true, result: { video: { url: paid.url } } })) };
  const lines = [];
  await readHeld(kept.jobs, { fal, takeFile, paid: (about) => lines.push(about.usd), drop: () => {} });
  assert.deepEqual(lines, [0.96]);
  process.env.OPENADSTUDIO_QUOTA_GB = '0.01';
  await assert.rejects(bring(takeFile('aaaaaaaaaa')), /There is no room left/);
  assert.equal(takeRecord(takeFile('aaaaaaaaaa')).url, paid.url, 'it is not lost');
  delete process.env.OPENADSTUDIO_QUOTA_GB;
  await bring(takeFile('aaaaaaaaaa'));
  assert.ok(files.kept(takeFile('aaaaaaaaaa')));
});

test('a video that could not be sent to Upload-Post is not left open', async () => {
  const file = put('creative/out/two.mp4', Buffer.alloc(MB));
  let body = null;
  const fetchImpl = async (url, { method, body: sent } = {}) => {
    if (method === 'DELETE') return new Response(null, { status: 204 });
    if (method === 'PUT') {
      body = sent;
      await new Promise((done) => sent.once('open', done));
      throw new TypeError('fetch failed');
    }
    const { id, method: asked } = JSON.parse(sent);
    const result = asked === 'initialize' ? { protocolVersion: '2025-06-18' } : { structuredContent: { result: { success: true, upload_id: 'u1', upload_url: 'https://storage.test/put?sig=1' } } };
    return new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), { headers: { 'content-type': 'application/json', 'mcp-session-id': 's1' } });
  };
  await assert.rejects(withUploadPost((up) => up.stage(file), { authorization: 'ApiKey made-up', fetchImpl }));
  assert.ok(body, 'it was being sent');
  assert.equal(body.destroyed, true);
});
