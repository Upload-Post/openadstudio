// What an agent with no computer reads and writes through the workshop (docs/web.md, "The workshop"): its brief, which never
// sends it to a disk it does not have (server/helper/brief.mjs), and the files and pictures of its work, by asking
// (server/helper/far.mjs). The whole of it, with the real programs, is in web-workshop.test.mjs.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'openadstudio-far-')));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY']) delete process.env[name];
globalThis.fetch = async (to) => {
  throw new Error(`Went out: ${to}`);
};
after(() => rmSync(dir, { recursive: true, force: true }));

const { briefText, changed } = await import('../server/helper/brief.mjs');
const { PICTURES, editText, fromHere, inOnePlace, pictureOf, picturesIn, readText, writeText } = await import('../server/helper/far.mjs');
const { ffmpeg } = await import('../server/media.mjs');
const { renderPrompt } = await import('../server/tasks.mjs');
const { UserError, readWorkspace, workspaceDir } = await import('../server/workspace.mjs');
const { businessIn, planOf, scene } = await import('./fixtures/web-helper/business.mjs');
const { noTools } = await import('./fixtures/web-workshop/open.mjs');

const TASKS = ['research-business', 'research-competitors', 'research-ads', 'plan-creatives', 'revise-creatives', 'judge-creatives', 'review-results'];

test('no brief sends it to a computer: every piece of work is said with what it can do, and nothing of it is lost', () => {
  const ws = 'default';
  const root = businessIn(workspaceDir(ws), { plan: planOf(scene('quiet-phone')) });
  for (const task of TASKS) {
    const options = task === 'plan-creatives' ? { from: 'formats' } : task === 'revise-creatives' ? { message: { text: 'Make the ending funnier.', at: '2026-12-23T10:00:00Z' } } : {};
    const workspace = readWorkspace(ws);
    const now = renderPrompt(task, { inputs: workspace.inputs, workspace, options, today: '2026-12-23' });
    // One after the other, as they are changed: each is still there when its turn comes.
    let text = now;
    for (const [said, here] of changed(task, { far: true })) {
      assert.ok(typeof said === 'string' ? text.includes(said) : said.test(text), `${task}: “${String(said).slice(0, 90)}” is not in the text any more`);
      text = text.replace(said, () => here);
    }
    const brief = briefText({ task, title: 'A title', root, ws, options, prompt: { today: '2026-12-23' }, far: true });
    assert.ok(brief.startsWith('# A title\n') && brief.endsWith(text), task);
    assert.ok(!brief.includes(root) && !brief.includes(dir), `${task} says where the folder is`);
    assert.doesNotMatch(brief, /openadstudio-(?:helper|web)|this computer|their computer|in a terminal|folder this file is in|Git leaves|open each file|non-interactively|Grep, Glob|\{\{|undefined/, task);
    for (const tool of ['`workshop`', '`workshop_write`', '`read`', '`write`', '`edit`', '`send`', ...(/^(?:plan|revise)/.test(task) ? ['`check`', '`draft`', '`wait`'] : [])]) assert.ok(brief.includes(tool), `${task}: ${tool}`);
    assert.ok(text.length > now.length * 0.93, `${task}: ${text.length} of ${now.length}`);
  }
});

const root = join(dir, 'work');
mkdirSync(join(root, 'creative'), { recursive: true });
const put = (path, text) => writeFileSync(join(root, path), text);

test('a long file comes in parts that say how to go on, and no line of it is lost or said twice', () => {
  const lines = Array.from({ length: 900 }, (_, at) => `${at + 1} ${'word '.repeat(at % 40)}`.trim());
  put('long.md', lines.join('\n'));
  const got = [];
  let parts = 0;
  for (let from = 1; from; parts += 1) {
    const said = readText(root, 'long.md', from, { how: (line) => `from ${line}` });
    assert.ok(said.length < 17_500, `${said.length}`);
    const [head, , ...rest] = said.split('\n');
    const [, first, last, of] = /^long\.md, lines (\d+) to (\d+) of (\d+)\./.exec(head).map(Number);
    assert.deepEqual([first, of, rest.length], [from, 900, last - first + 1]);
    got.push(...rest);
    from = Number(/There is more: read it again from (\d+)\./.exec(head)?.[1]) || null;
    assert.equal(head.endsWith('That is the end of it.'), from === null);
  }
  assert.deepEqual(got, lines);
  assert.ok(parts > 2 && parts < 9, `${parts} parts`);
  put('short.json', '{"a":1}\n');
  assert.equal(readText(root, './short.json'), '{"a":1}\n', 'one that fits is given as it is');
  assert.equal(readText(root, 'long.md', 5000).split('\n').at(-1), lines.at(-1), 'past its end is its last line');
  put('line.txt', 'x'.repeat(40_000));
  assert.match(readText(root, 'line.txt'), /x\n\(This line is too long to be given whole: it has 40000 characters\.\)$/);
});

test('nothing outside its work is read or written, whatever way it is named', async () => {
  writeFileSync(join(dir, 'secret.json'), '{"of":"somebody else"}');
  const work = { root, names: ['creative/plan.json', 'ads/*.json'] };
  for (const path of ['../secret.json', 'creative/../../secret.json', join(dir, 'secret.json'), '..\\secret.json', '%2e%2e/secret.json', '', null, 'C:\\secret.json']) {
    assert.throws(() => readText(root, path), (error) => (error instanceof UserError && !error.message.includes(dir)) || assert.fail(`${path}: ${error.stack}`));
    await assert.rejects(writeText(work, path, 'x'), /This work writes creative\/plan\.json, ads\/\*\.json, and no other file\./, String(path));
  }
  for (const path of ['business.json', 'ads/one.json.txt', 'ads/../business.json', 'ads/deep/one.json', 'ads/.json', 'creative/plan.json/x']) await assert.rejects(writeText(work, path, '{}'), /no other file/, path);
  assert.deepEqual(await writeText(work, 'ads/kayak-01.json', '{}\n'), { path: 'ads/kayak-01.json', lines: 2 });
  assert.equal(readFileSync(join(root, 'ads/kayak-01.json'), 'utf8'), '{}\n');
  assert.equal(readFileSync(join(dir, 'secret.json'), 'utf8'), '{"of":"somebody else"}');
});

test('what it writes is changed a part at a time, and it is told what is wrong with what it asks', async () => {
  const work = { root, names: ['creative/plan.json'] };
  const text = () => readFileSync(join(root, 'creative/plan.json'), 'utf8');
  await assert.rejects(editText(work, 'creative/plan.json', 'a', 'b'), /There is no creative\/plan\.json yet\. Write it first\./);
  await writeText(work, 'creative/plan.json', '{"say":"Hi",\n');
  assert.deepEqual(await writeText(work, './creative/plan.json', '"to":"Hi"}\n', { add: true }), { path: 'creative/plan.json', lines: 3 });
  assert.equal(text(), '{"say":"Hi",\n"to":"Hi"}\n');
  assert.deepEqual(await editText(work, 'creative/plan.json', '"to":"Hi"', '"to":"$& you"'), { path: 'creative/plan.json', line: 2 });
  assert.equal(text(), '{"say":"Hi",\n"to":"$& you"}\n', 'what it writes is taken as it is');
  await assert.rejects(editText(work, 'creative/plan.json', '"', "'"), /more than once\. Give a longer part/);
  await assert.rejects(editText(work, 'creative/plan.json', 'Bye', 'x'), /That is not in creative\/plan\.json, word for word/);
  await assert.rejects(editText(work, 'creative/plan.json', '', 'x'), /Say old/);
  await assert.rejects(writeText(work, 'creative/plan.json', { a: 1 }), /Say text/);
  await assert.rejects(writeText(work, 'creative/plan.json', 'x'.repeat(900_001)), /more than 900 KB/);
  assert.equal(text(), '{"say":"Hi",\n"to":"$& you"}\n', 'nothing that was refused is left half done');
  assert.throws(() => readText(root, 'creative/none.json'), /There is no creative\/none\.json in this work yet\./);
  put('creative/film.mp4', 'x');
  assert.throws(() => readText(root, 'creative/film.mp4'), /A video cannot be read here: its frames can, as pictures\./);
});

test('a picture comes small enough for an answer, and only the ones that are there', async (t) => {
  assert.deepEqual(picturesIn('See creative/b.png, then creative/a.jpg. Again: creative/b.png. Not creative/none.png nor ../secret.png.', root), []);
  if (await noTools()) return t.skip('there is no ffmpeg here');
  // The worst there is to make small: every point of it by chance.
  await ffmpeg(['-f', 'lavfi', '-i', 'nullsrc=s=2600x2600,geq=random(1)*255:128:128', '-frames:v', '1', join(root, 'creative/b.png')]);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=red:s=300x200', '-frames:v', '1', join(root, 'creative/a.jpg')]);
  assert.deepEqual(picturesIn('See creative/b.png, then creative/a.jpg. Again: creative/b.png. Not creative/none.png nor ../secret.png.', root), ['creative/b.png', 'creative/a.jpg']);
  const small = await pictureOf(root, 'creative/a.jpg');
  assert.deepEqual([small.type, small.mimeType], ['image', 'image/jpeg']);
  const big = await pictureOf(root, 'creative/b.png');
  assert.ok(big === null || Buffer.from(big.data, 'base64').length <= PICTURES.one);
  for (const path of ['creative/none.png', 'creative/plan.json']) assert.equal(await pictureOf(root, path), null, path);
  await assert.rejects(pictureOf(root, '../secret.png'), /is no file of this work/);
});

test('a picture is not opened when it would take all the memory, however little its file weighs', async () => {
  const head = Buffer.alloc(33);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(head);
  for (const [side, at] of [[60_000, 16], [60_000, 20]]) head.writeUInt32BE(side, at);
  head.set([8, 6, 0, 0, 0], 24);
  put('creative/huge.png', head);
  assert.equal(await pictureOf(root, 'creative/huge.png'), null);
  put('creative/none-at-all.png', 'not a picture');
  assert.equal(await pictureOf(root, 'creative/none-at-all.png'), null);
});

test('one search writes a hundred ads at most, and the ones there are can still be put right', async () => {
  const work = { root, names: ['ads/*.json'] };
  for (let at = 0; at < 120; at += 1) put(`ads/many-${at}.json`, '{}');
  await assert.rejects(writeText(work, 'ads/one-more.json', '{}\n'), /There are 100 ads in this work already/);
  assert.equal((await writeText(work, 'ads/many-3.json', '{"a":1}\n')).path, 'ads/many-3.json');
});

test('what is said of its work has the paths it can ask for, and one place to go', () => {
  assert.equal(fromHere(`Drawn: ${root}/creative/preview/a.png, in ${root}.`, root), 'Drawn: creative/preview/a.png, in the folder of this work.');
  assert.equal(inOnePlace('Then call status of openadstudio-web: it says what comes next.'), 'Then call status: it says what comes next.');
});
