// The folder of a piece of work (server/cloud/folder.mjs; docs/web.md, "The work in a folder"): what comes in it, what is
// said of each file that is handed over, and what `send` makes of them. An agent that follows its lines in a terminal, from
// the business to the ads, is in web-panel-helper.test.mjs: here each thing is asked for by itself, the wrong ones too.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { after, before, describe, test } from 'node:test';

import { AD, BUSINESS, PATTERNS, pathIn, sha } from './fixtures/web-panel/drive.mjs';
import { noFfmpeg, openKit } from './fixtures/web-panel/kit.mjs';

describe('the folder of a piece of work', { skip: noFfmpeg() }, () => {
  let kit;
  let it;
  before(async () => {
    kit = await openKit();
    it = kit.it;
  });
  after(() => it?.close());

  const headers = (ticket) => ({ 'x-openads-ticket': ticket });
  const place = () => mkdtempSync(join(it.scratch, 'folder-'));
  const inside = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name).slice(dir.length + 1)).sort();
  /** Brings the folder of a piece of work as its first two lines do. */
  async function bring(ticket) {
    const answer = await fetch(`${it.url}/helper/folder`, { headers: headers(ticket) });
    assert.deepEqual([answer.status, answer.headers.get('content-type')], [200, 'application/x-tar']);
    const data = Buffer.from(await answer.arrayBuffer());
    assert.equal(Number(answer.headers.get('content-length')), data.length, 'whoever brings it can tell that it came whole');
    const dir = place();
    execFileSync('tar', ['-xf', '-'], { cwd: dir, input: data });
    return { dir, files: inside(dir), read: (path) => readFileSync(join(dir, path), 'utf8') };
  }
  /** Hands one file over. `name` goes in the address as it is written. */
  async function put(ticket, name, data) {
    const answer = await fetch(`${it.url}/helper/file/${name}`, { method: 'PUT', headers: headers(ticket), body: data });
    const text = await answer.text();
    assert.equal(pathIn(text, it), null);
    return [answer.status, text.trim()];
  }
  const send = async (ticket, reply = 'Done.') => (await it.agent('POST', '/api/agent/send', { ticket, reply })).body;
  const stop = ({ id }) => it.agent('POST', `/api/runs/${id}/cancel`, {});

  test('it is one tar with everything in it, whatever the names are and however long each file is', async () => {
    const { tarOf } = await import('../server/cloud/folder.mjs');
    const dir = place();
    const film = join(place(), 'film.mp4');
    writeFileSync(film, kit.made.cut);
    const texts = { '.gitignore': '*\n', 'empty.md': '', 'one block.bin': 'x'.repeat(512), [`deep/${'as-long-as-it-gets-'.repeat(8)}/plan.json`]: '{}', 'canción de mañana.md': 'La niña dijo: «¿qué?»', [`deep/${'ñ'.repeat(70)}.md`]: 'both' };
    const { bytes, stream } = tarOf([...Object.entries(texts).map(([path, text]) => ({ path, text })), { path: 'film.mp4', file: film }]);
    const data = await buffer(stream);
    assert.equal(data.length, bytes);
    execFileSync('tar', ['-xf', '-'], { cwd: dir, input: data });
    for (const [path, text] of Object.entries(texts)) assert.equal(readFileSync(join(dir, path), 'utf8'), text, path);
    assert.equal(sha(readFileSync(join(dir, 'film.mp4'))), sha(kit.made.cut));
    assert.equal(inside(dir).length, 7);
    assert.throws(() => tarOf([{ path: 'film.mp4', file: join(dir, 'nowhere.mp4') }]), /film\.mp4 is not there any more\. Call work again\./);
  });

  test('what is only read and written: its brief, what is known of the business, and the very lines that hand it over', async () => {
    const lines = {
      'research-business': ['"{business.json,business.md}" .../file/'],
      'research-competitors': ['"competitors.proposed.json" .../file/'],
      'research-ads': ['"{patterns.json,patterns.md}" .../file/', '"ads/{one,two}.json" .../file/ads/'],
    };
    for (const [task, hands] of Object.entries(lines)) {
      const { run, ticket } = await it.begin({ task });
      const { files, read } = await bring(ticket);
      assert.ok(['.gitignore', 'brief.md', 'business.json'].every((name) => files.includes(name)), `${task}: ${files}`);
      assert.equal(read('.gitignore'), '*\n');
      assert.deepEqual(files.filter((name) => /\.(mjs|js|sh|exe)$/.test(name)), [], 'nothing to run');
      const brief = read('brief.md');
      assert.equal(pathIn(brief, it), null);
      assert.deepEqual(brief.split('\n').map((line) => line.trim()).filter((line) => line.startsWith('curl ')), hands.map((hand) => `curl -sS -H "x-openads-ticket: ${ticket}" -T ${hand.replace('...', `${it.url}/helper`)}`));
      assert.ok(brief.includes(`{"ticket":"${ticket}","reply":"…"}`), task);
      await stop(run);
    }
  });

  test('each file is looked at as it comes, and what is wrong with it is said in words', async () => {
    const { run, ticket } = await it.begin({ task: 'research-business' });
    const was = readFileSync(join(it.ws, 'business.json'), 'utf8');
    const good = JSON.stringify({ ...BUSINESS, one_liner: 'Answers for small shops.' });
    const broken = `${JSON.stringify(BUSINESS, null, 2).replace('"product"', 'product')}`;
    const line = broken.split('\n').findIndex((one) => one.includes('product:')) + 1;
    const [code, why] = await put(ticket, 'business.json', broken);
    assert.equal(code, 422);
    assert.match(why, new RegExp(`^business\\.json: not taken\\. It is not valid JSON \\(line ${line}[:,]`));
    assert.deepEqual(await put(ticket, 'business.json', ' '.repeat(1024 * 1024 + 1)), [422, 'business.json: not taken. It has more than 1024 KB.']);
    // A name that is not one of its files, one that goes up and out of the folder, and one no address has.
    for (const name of ['notes.txt', 'creative/plan.json', '..%2F..%2Fsettings.json', 'ads/Bad%20Name.json', '%E0%A4%A', 'business.json%00.md']) {
      const [status, text] = await put(ticket, name, '{}');
      assert.equal(status, 422, `${name}: ${text}`);
      assert.match(text, /: not taken\. [A-Z].+\.$/, name);
    }
    assert.deepEqual(await put(ticket, 'business.md', '# Canoe, again\n'), [200, 'business.md: taken.']);
    assert.deepEqual((await send(ticket)).text.split('\n'), ['Not kept yet. Put this right, hand that file over again and call send again.', '- business.json was not handed over.']);

    assert.deepEqual(await put(ticket, 'business.json', good), [200, 'business.json: taken.']);
    assert.equal(readFileSync(join(it.ws, 'business.json'), 'utf8'), was, 'nothing of it is in its place until it is sent');
    assert.match((await send(ticket)).text, /^Your business: done, and it is on the dashboard now\. .*Call status: it says what comes next\.$/s);
    assert.equal((await it.state()).workspace.business.one_liner, 'Answers for small shops.');
    assert.equal((await it.page.api('GET', `/api/runs/${run.id}`)).body.run.status, 'succeeded');
    // It is over: its ticket opens nothing more.
    const [gone, said] = await put(ticket, 'business.md', '# Another\n');
    assert.equal(gone, 410, said);
    assert.equal(readFileSync(join(it.ws, 'business.md'), 'utf8'), '# Canoe, again\n');
    assert.notEqual((await fetch(`${it.url}/helper/folder`, { headers: headers('0a725ef1c485-0000000000000000000') })).status, 200, 'nor does one nobody gave');
    assert.equal(existsSync(join(it.folder, 'uploads', run.id)), false, 'and what waited is let go');
  });

  test('the ads go by the names they were given, as many as there are', async () => {
    const { ticket } = await it.begin({ task: 'research-ads' });
    assert.match((await put(ticket, 'ads/kayak-02.json', JSON.stringify({ ...AD, id: 'another' })))[1], /^ads\/kayak-02\.json: (taken|not taken\..*id)/);
    for (const [name, value] of [['ads/kayak-01.json', AD], ['ads/kayak-02.json', { ...AD, id: 'kayak-02' }], ['patterns.json', PATTERNS]]) assert.deepEqual(await put(ticket, name, JSON.stringify(value)), [200, `${name}: taken.`]);
    assert.deepEqual(await put(ticket, 'patterns.md', '# Patterns\n'), [200, 'patterns.md: taken.']);
    assert.match((await send(ticket)).text, /: done, and it is on the dashboard now\./);
    assert.deepEqual((await it.state()).workspace.ads.map(({ id }) => id).sort(), ['kayak-01', 'kayak-02']);
  });

  test('what is drawn brings its program, which is the one that hands it over', async () => {
    const { run, ticket } = await it.begin({ task: 'plan-creatives', from: 'formats' });
    const { files, read } = await bring(ticket);
    assert.ok(files.includes('openadstudio.mjs') && files.includes('program/server/helper/line.mjs') && !files.includes('brief.md'), 'the program writes the brief');
    assert.deepEqual(JSON.parse(read('work.json')), { url: it.url, ticket, agent: 'claude' });
    assert.deepEqual(files.filter((name) => /cloud\/|web\/|test\//.test(name)), [], 'and nothing of the server or of the page is in it');
    assert.deepEqual(await put(ticket, 'creative/plan.json', '{}'), [422, 'creative/plan.json: not taken. This work is handed over by its own program: node openadstudio.mjs upload.']);
    assert.match((await send(ticket)).text, /^Not yet: nothing of it was handed over\. Run `node openadstudio\.mjs upload` in its folder/);
    await stop(run);
  });

  test('a film: each of the three files of its cut is looked at, and nothing is kept until they are all there', async () => {
    await kit.write();
    await kit.connectFal();
    const [scene] = kit.ids;
    assert.equal((await kit.filmed([scene])).run.status, 'succeeded');
    const { ticket } = await it.begin({ task: 'finish-creatives' });
    const { files, read } = await bring(ticket);
    for (const name of ['.gitignore', 'brief.md', 'film.mp4', 'lines.json']) assert.ok(files.includes(name), name);
    assert.ok(files.some((name) => name.startsWith('fonts/')));
    assert.ok(read('brief.md').includes(`curl -sS -H "x-openads-ticket: ${ticket}" -T "{video.mp4,cut.json,cover.jpg}" ${it.url}/helper/file/`));
    const { lines } = JSON.parse(read('lines.json'));

    assert.deepEqual(await put(ticket, 'other.mp4', 'x'), [422, 'other.mp4: not taken. This work hands over video.mp4, cut.json and cover.jpg.']);
    for (const [name, data] of [['video.mp4', 'this is no video'], ['video.mp4', kit.made.sketch], ['video.mp4', kit.made.cut.subarray(0, 4000)], ['cover.jpg', kit.made.still], ['cover.jpg', 'no picture'], ['cut.json', '{'], ['cut.json', '[]'], ['cut.json', JSON.stringify({ pieces: [] })]]) {
      const [status, text] = await put(ticket, name, data);
      assert.equal(status, 422, `${name}: ${text}`);
      assert.match(text, new RegExp(`^${name.replace('.', '\\.')}: not taken\\. [A-Z].+\\.$`));
    }
    assert.deepEqual((await send(ticket)).text.split('\n').slice(1), ['- video.mp4 was not handed over.', '- cut.json was not handed over.', '- cover.jpg was not handed over.']);

    const seconds = kit.plan.hooks[0].seconds - 1;
    assert.deepEqual(await put(ticket, 'video.mp4', kit.made.cut), [200, `video.mp4: taken, ${seconds} s.`]);
    // Handed over again, the last one is the one that counts.
    const better = kit.other('better');
    assert.deepEqual(await put(ticket, 'video.mp4', better), [200, `video.mp4: taken, ${seconds} s.`]);
    assert.deepEqual(await put(ticket, 'cover.jpg', kit.made.cover), [200, 'cover.jpg: taken.']);
    assert.deepEqual((await it.state()).creative.videos, []);
    assert.ok(lines.length);
    const said = { pieces: [{ at: 0, from: 0, to: seconds }], lines: [], how: 'The film as it came, whole and in one piece, with nothing written over it.' };
    assert.deepEqual(await put(ticket, 'cut.json', JSON.stringify(said)), [200, 'cut.json: taken.']);
    assert.match((await send(ticket, 'Cut in one piece.')).text, /: done, and it is on the dashboard now\./);
    const [video] = (await it.state()).creative.videos;
    assert.deepEqual([video.hook, video.sha256, video.current], [scene, sha(better), true]);
    assert.equal(sha((await it.page.get(`/creative/${scene}.mp4`)).body), sha(better));
  });

  test('whoever gives an opinion is given the videos and the lines that take them apart, and not what they cost to write', async () => {
    const { ticket } = await it.begin({ task: 'judge-creatives' });
    const { dir, files, read } = await bring(ticket);
    const [scene] = kit.ids;
    assert.deepEqual(files.filter((name) => !name.startsWith('fonts/')), ['.gitignore', 'brief.md', `creative/judge/index.json`, `creative/out/${scene}.mp4`].sort());
    const brief = read('brief.md');
    const looks = brief.split('\n').map((line) => line.trim()).filter((line) => line.startsWith('ffmpeg '));
    assert.ok(looks.length >= 2, brief);
    mkdirSync(join(dir, 'look'), { recursive: true });
    for (const line of looks) {
      const { status, stderr } = spawnSync('sh', ['-c', line], { cwd: dir, encoding: 'utf8' });
      assert.equal(status, 0, `${line}\n${stderr}`);
    }
    assert.ok(readdirSync(join(dir, 'look')).length >= looks.length);

    const opinion = { verdict: 'It would stop me.', versions: [{ hook: scene, scores: { stop: 8, acting: 8, clear: 8, ending: 7 }, good: ['The face'], bad: ['The end is long.'], must_fix: [] }], best: scene, for_the_planner: [`${scene}, free: make the closing card shorter`], must_fix: [] };
    // The index is the server's: what it was given to look at is not for the judge to say.
    assert.deepEqual(await put(ticket, 'creative/judge/index.json', '{"versions":[]}'), [422, 'creative/judge/index.json: not taken. It is what you were given to look at, and it stays as it is.']);
    assert.deepEqual(await put(ticket, 'creative/judge.json', JSON.stringify(opinion)), [200, 'creative/judge.json: taken.']);
    assert.match((await send(ticket, 'It would stop me.')).text, /: done, and it is on the dashboard now\./);
    const { judge } = await it.state();
    assert.deepEqual([judge.best, judge.versions[0].scores.overall], [scene, 7.8]);
    assert.equal(it.printed(), '');
  });
});
