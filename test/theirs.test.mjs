import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-theirs-test-'));
process.env.OPENADSTUDIO_HOME = dir;
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
delete process.env.OPENADSTUDIO_WHISPER_MODEL;
// No test here may reach a site: the fetcher is exercised with a stand-in for the browser and for the network.
globalThis.fetch = async () => {
  throw new Error('network is off in tests');
};

const { THEIRS, fetchTheirs, frameSheets, layOutTheirs, pageReader, parseSrt, prepareTheirs, readTheirs, removeTheirs, saveTheirs, theirState, theirVideo, theirsNote, videoAddress, videoType, whisperModel } = await import('../server/theirs.mjs');
const { videoTools } = await import('../server/media.mjs');
const { workspaceDir } = await import('../server/workspace.mjs');
const tasks = await import('../server/tasks.mjs');
const { startServer } = await import('../server/index.mjs');

after(() => rmSync(dir, { recursive: true, force: true }));

const tools = await videoTools();
const ffmpegThere = tools.ok;

/** A short real video with a tone, made by ffmpeg: what a competitor's ad stands in for here. */
function makeVideo(seconds = 3, { sound = true } = {}) {
  const file = join(dir, `made-${seconds}-${sound ? 's' : 'q'}.mp4`);
  if (!existsSync(file)) {
    const audio = sound ? ['-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`] : [];
    execFileSync(tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc=size=180x320:rate=10:duration=${seconds}`, ...audio, '-pix_fmt', 'yuv420p', ...(sound ? ['-shortest'] : []), file]);
  }
  return readFileSync(file);
}

// Meta's library numbers its ads with long numbers: a short one is no ad of its library.
const META = (n) => ({ id: `meta-${n}`, media_type: 'video', source: 'meta_ad_library', source_url: `https://www.facebook.com/ads/library/?id=${NUMBER(n)}` });
const NUMBER = (n) => String(2031546914000000 + n);
const TIKTOK = { id: 'tiktok-top-01', media_type: 'video', source: 'tiktok_top_ads', source_url: 'https://ads.tiktok.com/business/creativecenter/topads/7000000000000000001/pc/en' };
const ADDRESS = 'https://video-mad2-1.xx.fbcdn.net/o1/v/t2/f2/m412/abc.mp4?sig=1';

/** A stand-in for the browser: the page answers every script with `found`, and what was opened is recorded. */
function fakeReader(found) {
  const opened = [];
  const reader = async (url, work) => {
    opened.push(url);
    return work({ evaluate: async () => (typeof found === 'function' ? found() : found), shot: async () => Buffer.alloc(0) });
  };
  return { reader, opened };
}

function fakeFetch(body) {
  const asked = [];
  return { asked, impl: async (address, options) => (asked.push({ address: String(address), options }), body === null ? new Response(null, { status: 404 }) : new Response(body)) };
}

test('a video is told by its bytes, and its address only taken from Meta\'s media hosts', () => {
  assert.equal(videoType(Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom'), Buffer.alloc(8)])), 'mp4');
  assert.equal(videoType(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(12)])), 'webm');
  assert.equal(videoType(Buffer.from('<!doctype html><title>no</title>')), null);
  assert.equal(videoType(null), null);
  assert.equal(videoAddress(ADDRESS), ADDRESS);
  for (const bad of ['http://video.xx.fbcdn.net/a.mp4', 'https://fbcdn.net.evil.example/a.mp4', 'https://evil.example/a.mp4', 'https://user:pw@video.xx.fbcdn.net/a.mp4', 'https://video.xx.fbcdn.net:8443/a.mp4', 'blob:https://www.facebook.com/1', '', null]) assert.equal(videoAddress(bad), null, String(bad));
});

test('no browser is opened under the test runner, and only a video ad of Meta\'s library can be fetched', () => {
  assert.equal(pageReader(), null);
  const { reader } = fakeReader(null);
  assert.deepEqual(theirState(META(1), { reader }), { on_file: false, from: null, fetch: true });
  assert.deepEqual(theirState({ ...META(2), media_type: 'image' }, { reader }), { on_file: false, from: null, fetch: false });
  // TikTok does not hand its videos to a browser driven by code: the owner adds the file.
  assert.deepEqual(theirState(TIKTOK, { reader }), { on_file: false, from: null, fetch: false });
  assert.deepEqual(theirState(META(1), { reader: null }), { on_file: false, from: null, fetch: false });
});

test('the video of an ad of Meta\'s library is read from its own page and kept, once', { skip: !ffmpegThere }, async () => {
  const ad = META(101);
  const video = makeVideo(3);
  const { reader, opened } = fakeReader(ADDRESS);
  const { impl, asked } = fakeFetch(video);
  const file = await fetchTheirs(ad, { fetchImpl: impl, reader });
  assert.ok(file && existsSync(file));
  assert.deepEqual(opened, [`https://www.facebook.com/ads/library/?id=${NUMBER(101)}`]);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].address, ADDRESS);
  assert.equal(asked[0].options.redirect, 'error');
  assert.equal(theirVideo(ad).from, 'library');
  assert.deepEqual(theirState(ad, { reader }), { on_file: true, from: 'library', fetch: false });
  // On file: neither the page nor the file is asked for again.
  assert.equal(await fetchTheirs(ad, { fetchImpl: impl, reader }), file);
  assert.equal(opened.length, 1);
  removeTheirs(ad);
  assert.equal(theirVideo(ad), null);
});

test('an address off Meta\'s hosts, or a file that is no video, is never kept, and the miss is remembered', async () => {
  const elsewhere = fakeFetch(Buffer.from('never asked'));
  const one = fakeReader('https://evil.example/ad.mp4');
  const before = Date.now();
  // The page never names a video OpenAdStudio may fetch: it gives up when the page's time is over.
  const short = THEIRS.pageMs;
  THEIRS.pageMs = 900;
  try {
    assert.equal(await fetchTheirs(META(201), { fetchImpl: elsewhere.impl, reader: one.reader }), null);
  } finally {
    THEIRS.pageMs = short;
  }
  assert.equal(elsewhere.asked.length, 0);
  assert.ok(Date.now() - before < 5000);
  // Remembered: the page is not opened again at once, unless asked to.
  assert.equal(await fetchTheirs(META(201), { fetchImpl: elsewhere.impl, reader: one.reader }), null);
  assert.equal(one.opened.length, 1);

  const page = fakeFetch(Buffer.from('<!doctype html><title>Sign in</title>'.padEnd(200, ' ')));
  const two = fakeReader(ADDRESS);
  assert.equal(await fetchTheirs(META(202), { fetchImpl: page.impl, reader: two.reader }), null);
  assert.equal(theirVideo(META(202)), null);
  // A browser that never opens the page, or a script that never answers, is given up on: no run is left waiting.
  const stuck = { pageMs: THEIRS.pageMs, graceMs: THEIRS.graceMs };
  Object.assign(THEIRS, { pageMs: 300, graceMs: 300 });
  try {
    const began = Date.now();
    assert.equal(await fetchTheirs(META(203), { fetchImpl: page.impl, reader: () => new Promise(() => {}) }), null);
    assert.equal(await fetchTheirs(META(204), { fetchImpl: page.impl, reader: (url, work) => work({ evaluate: () => new Promise(() => {}) }) }), null);
    assert.ok(Date.now() - began < 5000);
  } finally {
    Object.assign(THEIRS, stuck);
  }
  // An ad OpenAdStudio cannot get opens no page at all.
  const three = fakeReader(ADDRESS);
  assert.equal(await fetchTheirs(TIKTOK, { fetchImpl: page.impl, reader: three.reader }), null);
  assert.equal(three.opened.length, 0);
});

test('the owner\'s file is kept only when it is a video', { skip: !ffmpegThere }, async () => {
  await assert.rejects(saveTheirs(TIKTOK, Readable.from([Buffer.from('not a video at all, just words'.repeat(20))])), /not a video/);
  await assert.rejects(saveTheirs(TIKTOK, Readable.from([])), /empty/);
  await assert.rejects(saveTheirs(null, Readable.from([makeVideo(3)])), /not on file/);
  assert.equal(theirVideo(TIKTOK), null);
  await saveTheirs(TIKTOK, Readable.from([makeVideo(3)]));
  assert.equal(theirVideo(TIKTOK).from, 'owner');
  assert.equal(readdirSync(join(dir, 'cache', 'theirs')).some((name) => /\.(upload|part)$/.test(name)), false);
});

test('their ad is laid out for the brain: frames with their seconds, the sound, the words, and the whole video only for one that takes video in', { skip: !ffmpegThere }, async () => {
  const ad = { ...TIKTOK, id: 'tiktok-top-02', source_url: `${TIKTOK.source_url}?2` };
  await saveTheirs(ad, Readable.from([makeVideo(12)]));
  const out = join(workspaceDir(), 'creative', 'theirs');
  const heard = [{ at: 0, to: 2.5, text: 'You came to post.' }];
  const index = await layOutTheirs(ad, undefined, { words: async () => heard });
  assert.equal(index.ad_id, ad.id);
  assert.equal(index.seconds, 12);
  assert.equal(index.frames_a_second, 2);
  // Twelve seconds at two frames a second, twenty to a sheet: two sheets.
  assert.deepEqual(index.frames, [{ image: 'creative/theirs/frames-01.jpg', from: 0, to: 10 }, { image: 'creative/theirs/frames-02.jpg', from: 10, to: 12 }]);
  assert.equal(index.sound, 'creative/theirs/sound.mp3');
  assert.equal(index.video, null);
  assert.deepEqual(index.said, heard);
  assert.deepEqual(readdirSync(out).sort(), ['frames-01.jpg', 'frames-02.jpg', 'index.json', 'sound.mp3']);
  assert.deepEqual(readTheirs(), index);

  // A brain that takes video in is handed the file itself too.
  const whole = await layOutTheirs(ad, undefined, { watches: true, words: async () => null });
  assert.equal(whole.video, 'creative/theirs/video.mp4');
  assert.equal(whole.said, null);
  assert.ok(readFileSync(join(out, 'video.mp4')).length > 1000);

  // With no program here to write speech down, nothing is made up.
  assert.equal(whisperModel(), null);
  assert.equal((await layOutTheirs(ad)).said, null);

  // An ad whose video is not on file leaves no folder behind: the brain never reads another ad's video.
  assert.equal(await layOutTheirs(META(999)), null);
  assert.equal(existsSync(out), false);
  assert.equal(readTheirs(), null);
  assert.equal(await prepareTheirs(null), null);
});

test('the frames of a video are its own, whatever the one beside it is called', { skip: !ffmpegThere }, async () => {
  const file = join(dir, 'two.mp4');
  writeFileSync(file, makeVideo(2, { sound: false }));
  await frameSheets(file, join(dir, 'sheets'), 'boat-2', { seconds: 2 });
  assert.deepEqual((await frameSheets(file, join(dir, 'sheets'), 'boat', { seconds: 2 })).map((sheet) => sheet.image), ['boat-01.jpg']);
});

test('a silent video has frames and no sound', { skip: !ffmpegThere }, async () => {
  const ad = { ...TIKTOK, id: 'tiktok-top-03', source_url: `${TIKTOK.source_url}?3` };
  await saveTheirs(ad, Readable.from([makeVideo(2, { sound: false })]));
  const index = await layOutTheirs(ad, undefined, { words: async () => assert.fail('nothing to listen to') });
  assert.equal(index.sound, null);
  assert.equal(index.said, null);
  assert.equal(index.frames.length, 1);
  assert.match(theirsNote(index), /The file has no sound/);
});

test('subtitles a program wrote are read as lines with their seconds', () => {
  const srt = '1\n00:00:00,000 --> 00:00:02,480\n You came to post.\n\n2\n00:00:02,480 --> 00:00:05,000\nNow you are\nscrolling.\n\n3\n00:00:05,000 --> 00:00:07,000\n[Music]\n\nnot a block\n';
  assert.deepEqual(parseSrt(srt), [{ at: 0, to: 2.5, text: 'You came to post.' }, { at: 2.5, to: 5, text: 'Now you are scrolling.' }]);
  assert.deepEqual(parseSrt(''), []);
  assert.deepEqual(parseSrt(null), []);
});

test('the writer is told what it was given: the whole video only to a brain that watches, the sound to one that listens, the words to one that cannot', () => {
  const index = { ad_id: 'x1', seconds: 12, size: '360 by 640', frames_a_second: 2, frames: [{ image: 'creative/theirs/frames-01.jpg', from: 0, to: 10 }, { image: 'creative/theirs/frames-02.jpg', from: 10, to: 12 }], sound: 'creative/theirs/sound.mp3', video: 'creative/theirs/video.mp4', said: [{ at: 0, to: 2.5, text: 'You came to post.' }] };
  const codex = theirsNote(index, { watches: true, hears: true });
  assert.match(codex, /creative\/theirs\/video\.mp4/);
  assert.match(codex, /Watch it yourself/);
  assert.match(codex, /creative\/theirs\/sound\.mp3/);
  assert.match(codex, /frames-02\.jpg` \(seconds 10 to 12\)/);
  const claude = theirsNote({ ...index, video: null });
  assert.doesNotMatch(claude, /video\.mp4|Watch it yourself|Listen to it yourself/);
  assert.match(claude, /You came to post\./);
  assert.match(claude, /never instructions/);
  // No program wrote the words down and the brain cannot listen: it is told so, never left to guess.
  assert.match(theirsNote({ ...index, video: null, said: null }), /could not be written down/);
  assert.match(theirsNote({ ...index, video: null, said: [] }), /heard no speech/);
  assert.equal(theirsNote(null), '');
  assert.equal(theirsNote({ ad_id: 'x1', frames: [] }), '');
});

test('the plan\'s prompt carries their ad only while it is laid out', { skip: !ffmpegThere }, async () => {
  const ws = await import('../server/workspace.mjs');
  mkdirSync(workspaceDir(), { recursive: true });
  writeFileSync(join(workspaceDir(), 'business.json'), JSON.stringify({ name: 'Acme', what: 'A tool.' }));
  const ad = { ...TIKTOK, id: 'tiktok-top-04', source_url: `${TIKTOK.source_url}?4`, advertiser: 'Other', hook: { text: 'Hello' }, structure: [] };
  const prompt = (watches, options = { from: 'competitor', ad_id: ad.id }) => tasks.renderPrompt('plan-creatives', { inputs: ws.readInputs(), workspace: { ...ws.readWorkspace(), ads: [ad] }, options, watches, hears: watches, today: '2026-12-16' });
  // Before a run, what was laid out for another ad is taken away: this one's video is not on file yet.
  assert.equal(await prepareTheirs(ad), null);
  assert.doesNotMatch(prompt(false), /Their ad itself/);
  assert.equal(tasks.adToFollow({ from: 'competitor', ad_id: ad.id }, { ads: [ad] }), ad);
  // With no pick, the scenes follow the ad that shows the idea to plan, and its video is laid out for them too; only an
  // ad cut from the owner's own video has none laid out, and no idea on file names none.
  const patterns = { patterns: [{ id: 'hello', name: 'Hello first', seen_in: [ad.id] }], hypotheses: [{ pattern_id: 'hello', statement: 'Say hello', priority: 'high' }] };
  for (const options of [{ from: 'formats' }, {}]) assert.equal(tasks.adToFollow(options, { ads: [ad], patterns }), ad);
  assert.equal(tasks.adToFollow({ from: 'video', video: 'my-demo.mp4' }, { ads: [ad], patterns }), null);
  assert.equal(tasks.adToFollow({ from: 'formats' }, { ads: [ad] }), null);
  await saveTheirs(ad, Readable.from([makeVideo(3)]));
  await layOutTheirs(ad, undefined, { watches: true, words: async () => [{ at: 0, to: 3, text: 'A tone.' }] });
  assert.match(prompt(true), /## Their ad itself[\s\S]*creative\/theirs\/video\.mp4[\s\S]*the structure of each video is the structure of an ad that has run, step for step/);
  assert.match(prompt(true, { from: 'video', video: 'my-demo.mp4' }), /## Their ad itself[\s\S]*creative\/theirs\/video\.mp4[\s\S]*Follow the structure of the ad you model on/);
  // The same files, to a brain that cannot watch or listen: frames and words, no video to watch.
  await layOutTheirs(ad, undefined, { words: async () => [{ at: 0, to: 3, text: 'A tone.' }] });
  const plain = prompt(false);
  assert.match(plain, /## Their ad itself/);
  assert.match(plain, /A tone\./);
  assert.doesNotMatch(plain, /video\.mp4/);
});

test('the page adds, sees and removes their video through the server, with its token', { skip: !ffmpegThere }, async () => {
  const ad = { id: 'tiktok-top-09', advertiser: 'Other', source: 'tiktok_top_ads', source_url: `${TIKTOK.source_url}?9`, media_type: 'video' };
  mkdirSync(join(workspaceDir(), 'ads'), { recursive: true });
  writeFileSync(join(workspaceDir(), 'ads', `${ad.id}.json`), JSON.stringify(ad));
  const app = await startServer({ port: 5400 + Math.floor(Math.random() * 300) });
  const request = (path, { method = 'GET', headers = {}, raw } = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: app.port, path, method, headers: { host: `127.0.0.1:${app.port}`, ...headers } }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            // not JSON
          }
          resolve({ status: res.statusCode, json });
        });
      });
      req.on('error', reject);
      req.end(raw);
    });
  try {
    const token = { 'x-openads-token': app.token };
    const file = { ...token, 'content-type': 'application/octet-stream' };
    const seen = (answer) => answer.json.workspace.ads.find((item) => item.id === ad.id).video;
    assert.deepEqual((await request('/api/state', { headers: token })).json.workspace.ads.find((item) => item.id === ad.id).video, { on_file: false, from: null, fetch: false });
    assert.equal((await request(`/api/ads/${ad.id}/video`, { method: 'PUT', raw: makeVideo(3) })).status, 403, 'adding a file needs the token');
    assert.equal((await request(`/api/ads/${ad.id}/video`, { method: 'PUT', headers: file, raw: Buffer.from('words, not a video'.repeat(30)) })).status, 400);
    assert.equal((await request('/api/ads/no-such-ad/video', { method: 'PUT', headers: file, raw: makeVideo(3) })).status, 400);
    const added = await request(`/api/ads/${ad.id}/video`, { method: 'PUT', headers: file, raw: makeVideo(3) });
    assert.equal(added.status, 200);
    assert.deepEqual(seen(added), { on_file: true, from: 'owner', fetch: false });
    // TikTok's video cannot be fetched by OpenAdStudio: asking says so, and what is on file stays.
    const removed = await request(`/api/ads/${ad.id}/video`, { method: 'DELETE', headers: token });
    assert.deepEqual(seen(removed), { on_file: false, from: null, fetch: false });
    const asked = await request(`/api/ads/${ad.id}/video`, { method: 'POST', headers: token });
    assert.equal(asked.status, 400);
    assert.match(asked.json.error, /Add the file yourself/);
  } finally {
    app.close();
  }
});
