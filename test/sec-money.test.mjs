// What a yes to a film is worth, in the web version. fal films every second that is in a sketch, and the sketch comes from
// somebody's computer: it is taken, and sent, only when all that it says of its length is the length of its scene. And how
// often somebody may be asked: whose agent it is, and who asks on the page.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { noFfmpeg, openKit } from './fixtures/web-panel/kit.mjs';

const skip = noFfmpeg();
let kit;
let seconds;
before(async () => {
  if (skip) return;
  kit = await openKit({ scenes: 1 });
  seconds = kit.plan.hooks[0].seconds;
  await kit.connectFal();
});
after(() => kit?.it.close());

/** A sketch of `lasts` seconds, as ffmpeg makes it. */
function sketch(lasts, more = []) {
  const file = join(kit.it.scratch, `sketch-${lasts}-${more.length}.mp4`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=gray:s=720x1280:r=2:d=${lasts}`, ...more, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file]);
  return readFileSync(file);
}
/** The same file with another number of ticks in the box `type`, `at` bytes into it. */
function told(data, type, at, change) {
  const from = data.indexOf(type) + 4 + at;
  const copy = Buffer.from(data);
  copy.writeUInt32BE(change(copy.readUInt32BE(from)), from);
  return copy;
}
/** A sketch of 40 seconds whose header says it has those of its scene, and what else of it says so too. */
function short(...also) {
  let data = sketch(40);
  const scale = (value) => Math.round((value * seconds) / 40);
  for (const [type, at] of [['mvhd', 16], ...also]) data = told(data, type, at, scale);
  return data;
}
/** What their agent is told when it sends the scene with this sketch. */
const sent = async (data) => {
  const { sketch: mine } = kit.made;
  kit.made.sketch = data;
  try {
    return (await kit.write()).text;
  } finally {
    kit.made.sketch = mine;
  }
};
const place = () => join(kit.it.ws, 'creative', 'sketch', `${kit.read.sketch(kit.raw(), kit.ids[0])}.mp4`);

test('a sketch is taken only when its track, its frames and its header say the length of its scene', { skip }, async () => {
  const why = new RegExp(`^A drawing was left out: what is in it does not last the ${seconds} s of its scene`);
  for (const [what, data, said = why] of [
    ['longer, and says so', sketch(40), /^A drawing was left out: it lasts 40 s/],
    ['its header says another length', short()],
    ['and its track', short(['mdhd', 16])],
    ['and the order it is played in, but not its frames', short(['mdhd', 16], ['elst', 8])],
    ['frames with no time of their own', short(['mdhd', 16], ['elst', 8], ['stts', 8])],
    ['many more frames than are drawn', sketch(seconds, ['-r', '60'])],
    ['another picture beside it', sketch(seconds, ['-f', 'lavfi', '-i', `color=c=gray:s=720x1280:r=2:d=${seconds}`, '-map', '0:v', '-map', '1:v'])],
    ['something after its end', Buffer.concat([kit.made.sketch, Buffer.alloc(300_000)])],
  ]) {
    assert.match(await sent(data), said, what);
    assert.equal(existsSync(place()), false, what);
  }
  // As the helper draws it: 24 frames a second.
  assert.doesNotMatch(await sent(sketch(seconds, ['-r', '24'])), /left out/);
  assert.equal(existsSync(place()), true);
});

test('one that is there already is looked at again before fal is given it, and drawn again when it is not of its scene', { skip }, async () => {
  const at = place();
  const good = readFileSync(at);
  // As it comes with a business that is brought from another computer.
  writeFileSync(at, short());
  const given = () => kit.it.world.calls({ service: 'fal' }).filter((call) => /upload|submit/.test(call.what)).length;
  const { run } = await kit.filmed();
  assert.equal(run.status, 'failed');
  assert.match(run.error, /^The drawing of “The quiet phone” cannot be filmed from: .* Nothing was paid\. Ask your agent to draw it again\.$/);
  assert.deepEqual(kit.ledger(), []);
  assert.equal(given(), 0, 'fal was given nothing');
  assert.equal(existsSync(at), false, 'it does not stand in the way of the next one');
  writeFileSync(at, good);
  assert.equal((await kit.filmed()).run.status, 'succeeded');
  assert.ok(given() > 0);
});

test('an agent is held back after a no, and told so in words', { skip }, async () => {
  await kit.finish();
  await kit.toAds(await kit.settings());
  const { ask } = (await kit.ask({ what: 'turn_on_all' })).body;
  await kit.it.page.api('POST', `/api/asks/${ask.id}`, { approve: false });
  const again = await kit.ask({ what: 'turn_on_all' });
  assert.equal(again.status, 400);
  assert.match(again.body.error, /They said no to this less than half an hour ago/);
  // Somebody who asks for it on the page is no agent.
  const asked = await kit.it.page.api('POST', '/api/asks', { what: 'turn_on_all' });
  assert.equal(asked.body.ask.amount, ask.amount);
});
