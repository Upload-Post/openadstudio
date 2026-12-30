// What the person's agent and its helper may leave on the server with the ticket of a piece of work (server/cloud/jobs.mjs):
// how much of it, of which scenes, and what is said of it when the work ends some other way than handed over.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { AD, PATTERNS } from './fixtures/web-panel/drive.mjs';
import { noFfmpeg, openKit } from './fixtures/web-panel/kit.mjs';

const skip = noFfmpeg();

describe('what a piece of work may leave', { skip }, () => {
  let kit;
  let it;
  before(async () => {
    kit = await openKit({ scenes: 2 });
    it = kit.it;
  });
  after(() => it?.close());
  const stop = (run) => it.page.api('POST', `/api/runs/${run.id}/cancel`, {});
  /** A piece of work begun for a test, and stopped with it. */
  async function doing(body, use) {
    const begun = await it.begin(body);
    try {
      await use(begun);
    } finally {
      await stop(begun.run);
    }
  }

  test('an ad is a few letters long and a search leaves so many: a full disk is of everybody', async () => {
    const ad = (id, more = {}) => JSON.stringify({ ...AD, id, ...more });
    const some = (from, count) => Object.fromEntries(Array.from({ length: count }, (_, at) => [`ads/more-${from + at}.json`, ad(`more-${from + at}`)]));
    await doing({ task: 'research-ads' }, async ({ ticket }) => {
      const send = (files) => it.send(ticket, files, { done: false });
      const long = await send({ 'ads/junk.json': ad('junk', { words: 'x'.repeat(900_000) }) });
      assert.equal(long.body.ok, false);
      assert.match(long.body.problems[0], /ads\/junk\.json has 8\d\d KB, and 40 KB is the most it may have/);
      assert.equal((await send(some(0, 40))).body.ok, true);
      const over = await send(some(40, 21));
      assert.match(over.body.problems[0], /up to 60 ads, and with these it would be 61\. Send the strongest ones/);
      assert.equal((await send(some(20, 40))).body.ok, true, 'one that is sent again is the same one');
      assert.equal(readdirSync(join(it.ws, 'ads')).filter((name) => name.startsWith('more-')).length, 60);
    });
  });

  test('with no room left what is written is refused in words, and what was there stays', async () => {
    // A file that says it has the 5 GB each may keep, and takes none of this disk.
    const large = join(it.folder, 'large');
    writeFileSync(large, '');
    truncateSync(large, 5 * 1024 ** 3);
    try {
      await doing({ task: 'research-business' }, async ({ ticket }) => {
        const was = readFileSync(join(it.ws, 'business.md'), 'utf8');
        const sent = await it.send(ticket, { 'business.md': `# Canoe\n${'More of it. '.repeat(300)}` }, { done: false });
        assert.equal(sent.body.ok, false);
        assert.match(sent.body.problems[0], /There is no room left: OpenAdStudio keeps/);
        assert.equal(readFileSync(join(it.ws, 'business.md'), 'utf8'), was);
        assert.equal((await it.send(ticket, { 'business.md': was }, { done: false })).body.ok, true, 'one that takes no more than what was there is kept');
      });
    } finally {
      rmSync(large);
    }
  });

  test('a text whose letters were lost on the way is sent back, and not kept with holes in it', async () => {
    await doing({ task: 'plan-creatives', from: 'formats' }, async ({ ticket }) => {
      const sent = await it.send(ticket, { 'creative/plan.json': JSON.stringify(kit.plan).replace('phone', 'tel\ufffdfono') }, { done: false });
      assert.equal(sent.body.ok, false, JSON.stringify(sent));
      assert.match(sent.body.problems[0], /Some letters of creative\/plan\.json were lost: they read as “\ufffd”\. Write them again, save it as UTF-8 and send it again/);
      assert.equal(kit.raw(), null);
    });
  });

  test('the lines on the page are so many, whatever an agent says', async () => {
    await doing({ task: 'research-competitors' }, async ({ run, ticket }) => {
      for (let turn = 0; turn < 520; turn += 40) await Promise.all(Array.from({ length: 40 }, (_, at) => it.helper(ticket, 'POST', '/helper/say', { text: `line ${turn + at}` })));
      const { events } = (await it.page.api('GET', `/api/runs/${run.id}`)).body;
      assert.equal(events.filter((event) => event.text?.startsWith('line ')).length, 500);
    });
  });

  test('a scene may be called as something of JavaScript\'s, and all of it goes on', async () => {
    const plan = structuredClone(kit.plan);
    plan.hooks = [{ ...plan.hooks[0], id: 'constructor' }];
    await kit.write(plan);
    const { creative } = await it.state();
    assert.deepEqual(creative.plan.hooks.map(({ id }) => id), ['constructor']);
    assert.equal(creative.drafts.constructor.current, true, 'its free draft is there');
    assert.equal(it.printed().includes('TypeError'), false);
  });

  test('a finish brings the videos of its own scenes, whole and as long as they are', async () => {
    await kit.write();
    await kit.connectFal();
    const [one, two] = kit.ids;
    const { run: filmed } = await kit.filmed([one, two]);
    assert.equal(filmed.status, 'succeeded', filmed.error);
    const cut = kit.made.cut;
    const onPage = async () => Object.fromEntries((await it.state()).creative.videos.map((video) => [video.hook, video.sha256]));
    const sendOf = async (ticket, id, data, more = {}, { done = false } = {}) => {
      const raw = kit.raw();
      const uploads = await it.upload(ticket, [
        { path: `creative/out/${id}.mp4`, data, type: 'video/mp4' },
        { path: `creative/out/${id}.jpg`, data: kit.made.still, type: 'image/jpeg' },
        { path: `creative/out/${id}-cover.jpg`, data: kit.made.cover, type: 'image/jpeg' },
      ]);
      return it.send(ticket, { [`creative/out/${id}.json`]: JSON.stringify(kit.record(raw, id, data, { take: kit.read.take(raw, id), ...more })) }, { uploads, done });
    };
    // Only for the second one.
    const { run, ticket } = await it.begin({ task: 'finish-creatives', hooks: [two] });
    const other = await sendOf(ticket, one, cut);
    assert.equal(other.body.ok, false);
    assert.match(other.body.problems[0], new RegExp(`${one}: this work is not for that scene, it is for ${two}\\.`));
    // Half of a file says at its start that it is whole.
    const half = await sendOf(ticket, two, cut.subarray(0, Math.floor(cut.length / 2)));
    assert.match(half.body.problems[0], /it did not come whole/);
    // Another film, of over a minute, said to be so.
    const long = join(it.scratch, 'long.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=1080x1920:r=2:d=70', '-f', 'lavfi', '-i', 'sine=frequency=200:sample_rate=48000', '-t', '70', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', long]);
    const far = await sendOf(ticket, two, readFileSync(long), { seconds: 70, pieces: [{ at: 0, from: 0, to: 70 }] });
    assert.match(far.body.problems[0], /it lasts 70 s, and that scene and its closing are \d+(\.\d)? s/);
    assert.deepEqual(await onPage(), {}, 'and nothing of any of them was kept');
    // The right one, and then somebody stops it: what came stays, and it is said.
    const good = await sendOf(ticket, two, cut);
    assert.equal(good.body.ok, true, JSON.stringify(good.body));
    await stop(run);
    const after_ = await it.helper(ticket, 'GET', '/helper/job');
    assert.equal(after_.status, 410);
    assert.equal(after_.body.error, `They stopped this on the dashboard. What had come by then was kept: the video of ${two}.`);
    assert.deepEqual(Object.keys(await onPage()), [two]);
  });

  test('a session that is not there any more leaves its work to the one that comes after', async () => {
    // Begun, and the terminal is closed: nobody has its ticket.
    const { run, ticket } = await it.begin({ task: 'research-competitors' });
    try {
      const status = await it.next();
      assert.match(status, /^Competitors was begun by Claude Code, 0 minutes ago.*If you do not, and nobody else is on it, ask for it again: you get a ticket of it, and what was written is still there\. Call: work \{"what":"research_competitors","asked":true\}$/);
      for (const body of [{ task: 'research-competitors', asked: true }, { task: 'research-competitors' }]) {
        const { status: code, body: again } = await it.agent('POST', '/api/runs', body);
        assert.deepEqual([code, again.run.id, again.again], [201, run.id, true], JSON.stringify(again));
        assert.notEqual(again.ticket, ticket);
        for (const one of [ticket, again.ticket]) assert.equal((await it.helper(one, 'GET', '/helper/job')).body.job.run, run.id, 'each of them opens it');
      }
      // Another program may be another person of theirs, or the one that is at it: it is told whose it is and how to end it.
      for (const body of [{ task: 'research-competitors' }, { task: 'research-competitors', asked: true }, { task: 'research-business' }]) {
        const other = await it.agent('POST', '/api/runs', body, { name: 'Codex' });
        assert.equal(other.status, 400, JSON.stringify(body));
        assert.match(other.body.error, new RegExp(`^“Competitors” is not handed over yet: Claude Code began it a moment ago\\. One piece of work goes at a time\\. If nobody is on it any more, end it first: stop \\{"run":"${run.id}"\\}$`));
      }
      const page = await it.page.api('GET', '/api/state');
      assert.equal(page.body.active_run.id, run.id);
    } finally {
      await stop(run);
    }
    // Over for good: what is told is where what was written is.
    const { run: next, ticket: lost } = await it.begin({ task: 'research-competitors' });
    await it.page.api('POST', `/api/runs/${next.id}/cancel`, {});
    assert.equal((await it.helper(lost, 'GET', '/helper/job')).status, 410);
  });

  test('nothing came of a finish that was stopped: that is said as it is', async () => {
    const { run, ticket } = await it.begin({ task: 'finish-creatives' });
    await stop(run);
    assert.equal((await it.helper(ticket, 'GET', '/helper/job')).body.error, 'They stopped this on the dashboard, and nothing of it was kept.');
  });

  test('a video whose words nobody could listen to is finished again when they can be heard, and then no more', async () => {
    const [one, two] = kit.ids;
    const note = async () => /Note: (The captions of .+)/.exec(await it.status())?.[1] ?? null;
    /** What the helper leaves of a finish, with the words it heard in each film, or none on a computer that hears nothing. */
    const cut = async (hooks, words) => {
      const { ticket } = await it.begin({ task: 'finish-creatives' });
      const { job, films } = (await it.helper(ticket, 'GET', '/helper/job')).body;
      assert.deepEqual([job.options.hooks, films.map((film) => film.id)], [hooks, hooks]);
      const raw = kit.raw();
      const texts = {};
      if (words) for (const id of hooks) texts[`creative/assets/take-${kit.read.take(raw, id)}.json`] = JSON.stringify({ heard: words });
      // The words are part of what a finished video is told by: they come with it.
      const sent = await it.send(ticket, texts, { done: false });
      assert.equal(sent.body.ok, true, sent.text);
      const uploads = await it.upload(ticket, hooks.flatMap((id) => kit.cutOf(id, kit.other(`${id}${words ? ' heard' : ''}`))));
      const records = Object.fromEntries(hooks.map((id) => [`creative/out/${id}.json`, JSON.stringify(kit.record(raw, id, kit.other(`${id}${words ? ' heard' : ''}`), { take: kit.read.take(raw, id) }))]));
      const over = await it.send(ticket, records, { uploads });
      assert.equal(over.body.ok, true, over.text);
    };
    await cut([one], null);
    const { creative } = await it.state();
    assert.deepEqual([creative.to_finish, creative.unheard], [[], [one, two]]);
    // The helper says its ffmpeg hears words: whatever kept it from listening may be over.
    assert.match(await note(), /^The captions of “.+” and “.+” follow the script, because their computer could not listen to the film: the tool doctor of openadstudio-helper says why\. When it can, they go on the words, for nothing: work \{"what":"finish"\}/);
    // One film at a time.
    await cut([one], [{ text: 'Hello', from: 0.2, to: 0.6 }]);
    await cut([two], [{ text: 'Hello', from: 0.2, to: 0.6 }]);
    assert.deepEqual((await it.state()).creative.unheard, []);
    assert.equal(await note(), null);
    const again = await it.agent('POST', '/api/runs', { task: 'finish-creatives' });
    assert.deepEqual([again.status, again.body.error], [400, 'Nothing is waiting to be finished.']);
  });
});
