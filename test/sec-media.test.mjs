// What ffmpeg and ffprobe may open: the films, sounds and pictures that are taken here, by what is in the file, and never
// a file that names others. Everything here is made in a folder of its own.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'openads-kinds-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
globalThis.fetch = async (to) => {
  throw new Error(`Went out: ${to}`);
};
const { edgeColor, ffmpeg, heldToKinds, mp4Facts, probe, videoTools } = await import('../server/media.mjs');
const tools = await videoTools();
const skip = tools.ffmpeg && tools.ffprobe ? false : 'there is no ffmpeg';
const at = (name) => join(dir, name);
after(() => rmSync(dir, { recursive: true, force: true }));

test('each file is held to the kinds taken here, and to the one its call names', () => {
  const [, plain] = heldToKinds(['-i', 'a.mp4']);
  assert.deepEqual(plain.split(',').filter((kind) => ['dash', 'hls', 'concat', 'imf', 'lavfi', 'sdp', 'mpegts'].includes(kind)), []);
  assert.deepEqual(heldToKinds(['-y', '-ss', '1', '-i', 'a.mp4', '-f', 'lavfi', '-i', 'sine', '-i', 'b.mp3', '-f', 'null', '-']), ['-y', '-ss', '1', '-format_whitelist', plain, '-i', 'a.mp4', '-f', 'lavfi', '-format_whitelist', `lavfi,${plain}`, '-i', 'sine', '-format_whitelist', plain, '-i', 'b.mp3', '-f', 'null', '-']);
  assert.deepEqual(heldToKinds(['-hide_banner', '-version']), ['-hide_banner', '-version']);
});

test('nothing but media.mjs starts them', () => {
  const root = fileURLToPath(new URL('../server/', import.meta.url));
  const others = readdirSync(root, { recursive: true }).filter((name) => name.endsWith('.mjs') && name !== 'media.mjs' && /\b(?:spawn|spawnSync|execFile|execFileSync)\([^)]*\bff(?:mpeg|probe)\b/.test(readFileSync(join(root, name), 'utf8')));
  assert.deepEqual(others, []);
});

test('an MP4 says which one it is in a few letters', () => {
  const box = (type, size, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(size);
    head.write(type, 4);
    return Buffer.concat([head, data]);
  };
  const brands = Buffer.from('isom....isomiso2');
  assert.deepEqual(mp4Facts(Buffer.concat([box('ftyp', 24, brands), box('mdat', 108, Buffer.alloc(100))]))?.indexed, false);
  assert.equal(mp4Facts(Buffer.concat([Buffer.from('<!--ftyp'), Buffer.alloc(4000, 32)])), null);
  assert.equal(mp4Facts(box('ftyp', 0, Buffer.alloc(4000, 32))), null);
});

describe('with ffmpeg', { skip }, () => {
  before(async () => {
    const seen = ['-f', 'lavfi', '-i', 'testsrc2=s=64x64:r=10:d=1'];
    const heard = ['-f', 'lavfi', '-i', 'sine=440:d=1'];
    await ffmpeg([...seen, ...heard, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', at('a.mp4')]);
    await ffmpeg(['-i', at('a.mp4'), '-c', 'copy', at('a.mov')]);
    await ffmpeg(['-i', at('a.mp4'), '-c', 'copy', at('a.mkv')]);
    await ffmpeg(['-i', at('a.mp4'), '-vn', '-c', 'copy', at('a.m4a')]);
    for (const name of ['a.mp3', 'a.wav', 'a.aac', 'a.flac', 'a.aiff']) await ffmpeg([...heard, at(name)]);
    for (const name of ['a.png', 'a.jpg']) await ffmpeg([...seen, '-frames:v', '1', at(name)]);
    await ffmpeg([...seen, at('a.gif')]);
    // As a file on its way in is called: only what is in it tells its kind.
    for (const name of ['a.mp4', 'a.mp3', 'a.png', 'a.jpg']) writeFileSync(at(`${name}.part`), readFileSync(at(name)));
  });

  for (const name of ['a.mp4', 'a.mov', 'a.mkv', 'a.m4a', 'a.mp3', 'a.wav', 'a.aac', 'a.flac', 'a.aiff', 'a.png', 'a.jpg', 'a.gif', 'a.mp4.part', 'a.mp3.part', 'a.png.part', 'a.jpg.part'])
    test(`${name} opens`, async () => {
      const facts = await probe(at(name));
      assert.equal(facts.picture, !/m4a|mp3|wav|aac|flac|aiff/.test(name));
      await ffmpeg(['-i', at(name), '-f', 'null', '-']);
    });

  // Made by the encoder that not every ffmpeg has.
  for (const [name, codec] of [['a.webp', 'libwebp'], ['b.webp', 'libwebp_anim'], ['a.webm', 'libvpx']])
    test(`${name} opens`, async (t) => {
      const made = await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=64x64:r=10:d=1', ...(name === 'a.webp' ? ['-frames:v', '1'] : []), '-c:v', codec, at(name)]).then(() => true, () => false);
      if (!made) return t.skip(`this ffmpeg has no ${codec}`);
      assert.equal((await probe(at(name))).picture, true);
      await ffmpeg(['-i', at(name), '-f', 'null', '-']);
    });

  test('what the calls name themselves goes on: raw frames, numbered pictures, one held still, and a list written here', async () => {
    writeFileSync(at('a.rgb'), Buffer.alloc(16 * 16 * 3 * 2, 200));
    await ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', '16x16', '-r', '2', '-i', at('a.rgb'), at('raw-%02d.png')]);
    await ffmpeg(['-framerate', '2', '-i', at('raw-%02d.png'), '-loop', '1', '-t', '1', '-i', at('a.png'), '-filter_complex', '[0:v]scale=64:64[a];[a][1:v]hstack', '-frames:v', '1', at('both.png')]);
    writeFileSync(at('list.txt'), "file 'a.mp4'\nfile 'a.mp4'\n");
    await ffmpeg(['-f', 'concat', '-safe', '0', '-i', at('list.txt'), '-c', 'copy', at('twice.mp4')]);
    assert.ok((await probe(at('twice.mp4'))).seconds > 1.8);
  });

  test('a file that names another is not opened, whatever it is called', async () => {
    mkdirSync(at('theirs'), { recursive: true });
    const other = at('a.mp4');
    const lists = {
      dash: `<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT1S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011"><Period><AdaptationSet contentType="video" mimeType="video/mp4"><Representation id="0" bandwidth="1000"><BaseURL>file://${other}</BaseURL></Representation></AdaptationSet></Period></MPD>${' '.repeat(3000)}`,
      hls: `#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\n${other}\n#EXT-X-ENDLIST\n`,
      concat: "ffconcat version 1.0\nfile 'beside.mp4'\n",
    };
    writeFileSync(at('theirs/beside.mp4'), readFileSync(other));
    assert.notEqual(await edgeColor(other), '111111');
    for (const [kind, text] of Object.entries(lists))
      for (const ending of ['mp4', 'mp3', 'png', kind === 'hls' ? 'm3u8' : 'txt']) {
        const file = at(`theirs/${kind}.${ending}`);
        writeFileSync(file, text);
        assert.equal((await probe(file).catch(() => null))?.width || null, null, `${kind}.${ending}`);
        assert.equal(await edgeColor(file), '111111', `and nothing of the other is seen: ${kind}.${ending}`);
      }
  });
});
