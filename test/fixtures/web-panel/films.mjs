// The second half of the work in the web version, over the real gateway and one person's real process: the sketch that
// comes from their computer, the question of the film and its yes, the process put to sleep while fal films, the finish, the
// second opinion, a change by the chat and the ads. What the helper would send is made with ffmpeg out of nothing.
//
// The same story with the files on the disk (web-panel-films.test.mjs) and in a bucket (web-panel-bucket.test.mjs), each in
// a process of its own, as drive.mjs asks.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, afterEach, before, describe, test } from 'node:test';

import { drive, examplePlan, noFfmpeg, pathIn, pause, pictures, research, sha } from './drive.mjs';

const HOUR = 3_600_000;

export const films = ({ r2 = false } = {}) => describe(`from the sketch to the ads, with the files ${r2 ? 'in a bucket' : 'on the disk'}`, { skip: noFfmpeg() }, () => {
  const plan = examplePlan();
  const scene = plan.hooks[0].id;
  let it;
  let made;
  let read;
  before(async () => {
    it = await drive({ r2, services: { filmSeconds: 2 } });
    made = pictures(join(it.scratch, 'made'), plan.hooks[0].seconds);
    const [{ normalizePlan }, script, studio] = await Promise.all([import('../../../server/creative.mjs'), import('../../../server/script.mjs'), import('../../../server/studio.mjs')]);
    const planOf = (raw) => normalizePlan({ ...raw, kind: 'acted', version: 3 }, []).plan;
    read = {
      planOf,
      sketch: (raw) => script.sketchKey(planOf(raw).hooks[0]),
      take: (raw) => script.takeKey(planOf(raw), planOf(raw).hooks[0]),
      /** The fingerprint a cut has to be of, worked out from the files the helper is given. */
      hash(raw) {
        const before = process.env.OPENADSTUDIO_HOME;
        process.env.OPENADSTUDIO_HOME = it.folder;
        try {
          return studio.versionHash(planOf(raw), scene);
        } finally {
          process.env.OPENADSTUDIO_HOME = before;
        }
      },
    };
    await research(it);
  });
  after(() => it?.close());
  // Whatever a chapter did is over with it: a process that stays busy never sleeps, and keeps its place for good.
  afterEach(async () => {
    for (let turn = 0; turn < 40 && (await it.panel()).busy; turn += 1) await pause(50);
    assert.equal((await it.panel()).busy, false);
  });

  /** What the page plays, from wherever it is sent. */
  const played = async (path) => sha(Buffer.from(await (await it.page.go(path)).arrayBuffer()));
  const onDisk = (path) => JSON.parse(readFileSync(join(it.ws, path), 'utf8'));
  /** What the helper writes of a video it cut. */
  const record = (raw, more = {}) => ({ hook: scene, say: 'x', show: 'x', seconds: plan.hooks[0].seconds - 1, bytes: made.cut.length, sha256: sha(made.cut), made_at: new Date().toISOString(), version_hash: read.hash(raw), kind: 'acted', shots: [{ id: 'l1', kind: 'scene', who: 'client', say: 'Hello', start: 0, seconds: 3 }], pieces: [{ at: 0, from: 0, to: plan.hooks[0].seconds - 1 }], ...more });
  const drawn = (raw) => [
    { path: `creative/sketch/${read.sketch(raw)}.mp4`, data: made.sketch, type: 'video/mp4' },
    { path: `creative/draft/${scene}.mp4`, data: made.cut, type: 'video/mp4' },
    { path: `creative/draft/${scene}.jpg`, data: made.still, type: 'image/jpeg' },
  ];
  const cut = () => [
    { path: `creative/out/${scene}.mp4`, data: made.cut, type: 'video/mp4' },
    { path: `creative/out/${scene}.jpg`, data: made.still, type: 'image/jpeg' },
    { path: `creative/out/${scene}-cover.jpg`, data: made.cover, type: 'image/jpeg' },
  ];
  /** A plan with its sketch and its free draft, as the helper sends them. */
  const sendPlan = async (ticket, raw, reply) => it.send(ticket, { 'creative/plan.json': JSON.stringify(raw), [`creative/draft/${scene}.json`]: JSON.stringify(record(raw, { draft: true, sketch: true })) }, { uploads: await it.upload(ticket, drawn(raw)), reply });
  const ask = async (body) => {
    const { status, body: said, text } = await it.agent('POST', '/api/asks', body);
    assert.equal(status, 200, text);
    return said;
  };
  const answer = (question, given = {}) => it.page.api('POST', `/api/asks/${question.id}`, { approve: true, amount: question.amount, ...given });

  test('the drawing and the free draft come with the plan', async () => {
    const { ticket } = await it.begin({ task: 'plan-creatives', from: 'formats' });
    const kept = await sendPlan(ticket, plan, 'One scene.');
    assert.equal(kept.body.ok, true, kept.text);
    assert.doesNotMatch(kept.body.text, /left out/);
    const { creative } = await it.state();
    assert.deepEqual([creative.drafts[scene].current, creative.films[scene].sketch], [true, true]);
    assert.equal(await played(`/creative/draft/${scene}.mp4`), sha(made.cut));
    const { text } = (await it.agent('GET', `/api/agent/look?what=scene&id=${scene}`)).body;
    const [address] = text.match(/http\S+/);
    assert.equal(sha(Buffer.from(await (await fetch(address)).arrayBuffer())), sha(made.cut), 'the agent has where they can see it');
    assert.equal(pathIn(text, it), null);
  });

  test('a question of money waits on the page, through a sleep, and only for the scene it was about', async () => {
    assert.match(await it.next(), /Show the owner its free sketch.*costs about \$[\d.]+ on their own fal account, which is not connected yet.*dashboard \{"page":"connections"\}/);
    await it.page.connectFal('ana');
    assert.match(await it.next(), /film \{"scenes":\["quiet-phone"\]\}/);
    const asked = await ask({ what: 'film', hooks: [scene] });
    assert.ok(asked.ask.amount >= 3, JSON.stringify(asked.ask));
    assert.deepEqual([asked.ask.hooks, asked.files.length], [[scene], 1]);
    assert.equal((await fetch(asked.files[0])).status, 200);
    assert.equal(pathIn(JSON.stringify(asked), it), null);
    const first = asked.ask.id;
    const how = async (id) => (await it.agent('GET', `/api/asks/${id}`)).body.ask;
    assert.deepEqual([(await how(first)).answer, (await how(first)).next], [null, null]);
    assert.match(await it.next(), new RegExp(`/#yes.*wait \\{"question":"${first}"\\}`));

    await it.sleep();
    assert.equal((await how(first)).answer, null);
    assert.deepEqual((await it.state()).asks.map(({ id }) => id), [first]);

    // The scene is another one by the time they answer: the yes is to nothing, and they are asked about the new one.
    const other = structuredClone(plan);
    other.hooks[0].lines[0].say = 'Your phone has been quiet all day.';
    const { ticket } = await it.begin({ task: 'revise-creatives', message: 'Let her say it has been quiet all day' });
    assert.equal((await sendPlan(ticket, other, 'She says it now.')).body.ok, true);
    const moved = await answer(asked.ask);
    assert.equal(moved.body.done, false, moved.text);
    assert.match(moved.body.text, /It changed since you were asked/);
    const next = moved.body.ask;
    assert.notEqual(next.id, first);
    assert.deepEqual([(await how(first)).answer, (await how(first)).next], ['gone', next.id]);
    assert.equal(it.world.calls({ service: 'fal', what: 'submit_jobs' }).length, 0);

    // Another number is no yes, and neither is one an agent gives.
    assert.equal((await it.agent('POST', `/api/asks/${next.id}`, { approve: true, amount: next.amount })).status, 403);
    assert.equal((await answer(next, { amount: 1 })).body.done, false);
    assert.equal((await how(next.id)).answer, 'gone');
    Object.assign(plan, other);
  });

  test('a yes films it once, also when the process is put to sleep while fal is at it', async () => {
    const { ask: question } = await ask({ what: 'film', hooks: [scene] });
    const yes = await answer(question);
    assert.equal(yes.body.done, true, yes.text);
    assert.equal((await answer(question)).status, 400, 'it acts once');
    const how = (await it.agent('GET', `/api/asks/${question.id}`)).body.ask;
    assert.deepEqual([how.answer, how.run], ['yes', yes.body.run.id]);
    const submitted = () => it.world.calls({ service: 'fal', what: 'submit_jobs' }).length;
    for (let turn = 0; !submitted() && turn < 100; turn += 1) await pause(50);
    await pause(250);
    assert.equal((await it.panel()).busy, true);
    const began = Date.now();
    await it.sleep();
    assert.ok(Date.now() - began < 8000);
    assert.ok(Date.parse(it.gate.store.get(it.id).wake_at) > Date.now(), 'and somebody will look for it');

    const cutShort = await it.state();
    assert.match(cutShort.runs[0].error, /The film comes by itself when it is ready, and is not paid for again/);
    assert.equal(cutShort.creative.films[scene].held, true);
    assert.match(await it.next(), /fal still has the film/);
    const held = await it.agent('POST', '/api/asks', { what: 'film', hooks: [scene] });
    assert.equal(held.status, 200, `the held one may be asked for, and is not paid twice: ${held.text}`);
    it.world.films();
    const due = await it.inside('POST', 'due', {});
    assert.deepEqual(due.body, { films: [scene], read: [], ticket: null, called: null });
    assert.equal(JSON.parse(readFileSync(join(it.folder, 'cloud.json'), 'utf8')).tried, undefined, 'with no ad on there is nothing of TikTok to read');
    const now = await it.state();
    assert.deepEqual([now.creative.films[scene].filmed, now.creative.to_finish], [true, [scene]]);
    assert.equal(submitted(), 1);
    assert.equal(it.world.calls({ service: 'fal', what: 'cancel_job' }).length, 0);
    assert.deepEqual(onDisk('creative/ledger.json').entries.map(({ kind, versions }) => [kind, versions]), [['take', [scene]]]);
    assert.equal((await it.panel()).wake_at, null);
    // What waited for a yes has nothing to pay any more.
    const [left] = now.asks;
    assert.equal((await answer(left)).body?.done ?? false, false);
    assert.equal(submitted(), 1);
  });

  test('the finish: the film by its address, the video back, each thing taken once', async () => {
    assert.match(await it.next(), /work \{"what":"finish"\}/);
    const raw = onDisk('creative/plan.json');
    const { run, ticket } = await it.begin({ task: 'finish-creatives' });
    const { body: job, text } = await it.helper(ticket, 'GET', '/helper/job');
    assert.deepEqual(job.job.options, { hooks: [scene], draw: [] });
    const take = read.take(raw);
    assert.deepEqual(job.films.map(({ id, take: key, path }) => [id, key, path]), [[scene, take, `creative/assets/take-${take}.mp4`]]);
    const film = Buffer.from(await (await fetch(job.films[0].url)).arrayBuffer());
    assert.deepEqual([film.length, sha(film)], [job.films[0].bytes, job.films[0].sha256]);
    // Where fal has it is between fal and this server.
    assert.ok(!text.includes(it.world.urls.fal));
    assert.ok(job.files.some((file) => file.path === `creative/assets/take-${take}.json` && !JSON.parse(file.text).url));

    const uploads = await it.upload(ticket, cut());
    const other = await it.send(ticket, { [`creative/out/${scene}.json`]: JSON.stringify({ ...record(raw, { take }), version_hash: 'f'.repeat(20) }) }, { uploads, reply: null, done: false });
    assert.equal(other.body.ok, false, 'a video of another scene');
    const part = [{ [`creative/out/${scene}.json`]: JSON.stringify(record(raw, { take })), [`creative/assets/take-${take}.json`]: JSON.stringify({ heard: [{ text: 'Hello', from: 0, to: 1 }], usd: 0 }) }, { uploads, reply: null, done: false }];
    const sent = await it.send(ticket, ...part);
    assert.equal(sent.body.ok, true, sent.text);
    assert.deepEqual((await it.send(ticket, ...part)).body, sent.body, 'its answer was lost: the same one');
    const over = await it.send(ticket, {}, { reply: 'Cut.' });
    assert.equal(over.body.ok, true, over.text);
    assert.equal(over.body.text, '', 'nothing of it is left to do');
    const { creative } = await it.state();
    assert.deepEqual([creative.videos.map((video) => [video.hook, video.current, video.sha256]), creative.to_finish], [[[scene, true, sha(made.cut)]], []]);
    const kept = onDisk(`creative/assets/take-${take}.json`);
    assert.deepEqual([kept.heard, kept.usd > 0], [[{ text: 'Hello', from: 0, to: 1 }], true], 'the words, and nothing else of it');
    assert.equal((await it.page.api('GET', `/api/runs/${run.id}`)).body.run.status, 'succeeded');
    assert.equal(await played(`/creative/${scene}.mp4`), sha(made.cut));
    assert.equal(await played(`/creative/${scene}.jpg`), sha(made.cover), 'the cover its ad would go with');
    assert.equal(it.world.state().bucket.length > 0, r2);
  });

  test('the second opinion is of the very video it was given', async () => {
    const { ticket } = await it.begin({ task: 'judge-creatives' });
    const { body: job } = await it.helper(ticket, 'GET', '/helper/job');
    assert.ok(job.files.some((file) => file.path === `creative/out/${scene}.mp4` && file.sha256 === sha(made.cut) && file.url));
    const opinion = { verdict: 'It would stop me.', versions: [{ hook: scene, scores: { stop: 8, acting: 8, clear: 8, ending: 8 }, good: ['The face'], bad: [], must_fix: [] }], best: scene, for_the_planner: [], must_fix: [] };
    const index = (hash) => JSON.stringify({ versions: [{ hook: scene, version_hash: hash }] });
    const stale = await it.send(ticket, { 'creative/judge.json': JSON.stringify(opinion), 'creative/judge/index.json': index('0'.repeat(20)) });
    assert.equal(stale.body.ok, false);
    assert.match(stale.body.problems[0], /not the ones you were given any more/);
    const [video] = (await it.state()).creative.videos;
    const kept = await it.send(ticket, { 'creative/judge.json': JSON.stringify(opinion), 'creative/judge/index.json': index(video.version_hash) });
    assert.equal(kept.body.ok, true, kept.text);
    assert.equal((await it.state()).judge.versions.length, 1);
  });

  test('a change by the chat keeps what is filmed, and only its finish is due', async () => {
    const wish = await it.page.api('POST', '/api/runs', { task: 'revise-creatives', message: 'Make the closing card say Free to start' });
    assert.equal(wish.status, 202);
    const { ticket } = await it.begin({ asked: true });
    assert.equal((await it.state()).chat.messages.at(-1).text, 'Make the closing card say Free to start');
    // The film comes with it, so that its new words are seen on the real faces before they are sent.
    const { films: given } = (await it.helper(ticket, 'GET', '/helper/job')).body;
    assert.deepEqual(given.map(({ id, path }) => [id, path]), [[scene, `creative/assets/take-${read.take(onDisk('creative/plan.json'))}.mp4`]]);
    assert.equal(sha(Buffer.from(await (await fetch(given[0].url)).arrayBuffer())), given[0].sha256);
    const next = onDisk('creative/plan.json');
    next.hooks[0].end = { ...next.hooks[0].end, title: 'Free to start' };
    next.hooks[0].lines[0].say = 'Something else altogether.';
    const kept = await it.send(ticket, { 'creative/plan.json': JSON.stringify(next) }, { reply: 'The card says it now.' });
    assert.equal(kept.body.ok, true, kept.text);
    // The agent is told what did not stay, or it would tell them of a change nobody sees.
    assert.match(kept.body.text, /^“.+” is filmed, so its scene stayed as it was, whatever your reply says\. To film it again, the owner has to ask for it\.$/);
    const { creative, chat } = await it.state();
    assert.equal(creative.plan.hooks[0].lines[0].say, plan.hooks[0].lines[0].say, 'what was filmed is as it was');
    assert.equal(creative.plan.hooks[0].end.title, 'Free to start');
    assert.equal(chat.messages.at(-1).text, 'The card says it now.');
    assert.deepEqual(creative.to_finish, [scene]);

    const finish = await it.begin({ task: 'finish-creatives' });
    assert.deepEqual(await it.upload(finish.ticket, cut()), [], 'here to the byte: nothing to send again');
    const raw = onDisk('creative/plan.json');
    const again = await it.send(finish.ticket, { [`creative/out/${scene}.json`]: JSON.stringify(record(raw, { take: read.take(raw) })) });
    assert.equal(again.body.ok, true, again.text);
    assert.deepEqual((await it.state()).creative.to_finish, []);
  });

  test('the yes to put a video on TikTok is to the one on the page', async () => {
    const other = await it.page.api('POST', '/api/runs', { task: 'launch-ads', launch: { hooks: [scene] }, seen: { [scene]: 'e'.repeat(64) } });
    assert.equal(other.status, 400);
    assert.match(other.body.error, /was made again since you opened this page/);
  });

  test('posts for everybody to see are asked for, and a no is a no', async () => {
    const { ask: question, files } = await ask({ what: 'publish', launch: { public_posts: true, daily_budget: 20, days: 3 } });
    assert.deepEqual([question.what, question.amount, question.currency, question.hooks, files.length], ['publish', 1, null, [scene], 1]);
    assert.match(question.title, /^Publish 1 video on @/);
    const no = await it.page.api('POST', `/api/asks/${question.id}`, { approve: false });
    assert.equal(no.body.done, false);
    assert.equal((await it.agent('GET', `/api/asks/${question.id}`)).body.ask.answer, 'no');
    assert.deepEqual(it.world.state().people.ana.posts, []);
  });

  test('the ads: prepared paused by the agent, on with a yes on the page, read by the clock, off by the agent', async () => {
    const asked = await ask({ what: 'publish', launch: { daily_budget: 20, days: 3 } });
    assert.ok(asked.run, JSON.stringify(asked));
    const prepared = await it.until(asked.run.id);
    assert.equal(prepared.run.status, 'succeeded', prepared.run.error);
    // What TikTok has is the finished video and its cover, each once, and nothing is on.
    const { library, ads: there } = it.world.state().people.ana.tiktok;
    assert.deepEqual(library.map((item) => [item.kind, item.sha256]).sort(), [['image', sha(made.cover)], ['video', sha(made.cut)]]);
    assert.deepEqual(there.map((ad) => ad.spend), [0]);
    let now = await it.state();
    assert.equal(now.launch.ads[scene].standing, 'off');

    const { ask: question } = await ask({ what: 'turn_on', hook: scene });
    assert.deepEqual([question.amount, question.hooks], [60, [scene]]);
    const on = await answer(question);
    assert.equal(on.body.done, true, on.text);
    now = await it.state();
    assert.ok(['running', 'scheduled', 'review'].includes(now.launch.ads[scene].standing), JSON.stringify(now.launch.ads));
    const { wake_at: wakes } = await it.panel();
    assert.ok(Date.parse(wakes) > Date.now() + 5 * HOUR && Date.parse(wakes) <= Date.now() + 6 * HOUR + 1000, wakes);
    assert.equal((await it.panel()).ads_on, true, 'so the server keeps a place for them');

    // With nobody there: what the clock woke it for is read, and it asks to be woken again.
    it.world.pass(30);
    await it.agent('GET', '/api/agent/status');
    await it.sleep();
    const file = join(it.ws, 'results', 'latest.json');
    writeFileSync(file, JSON.stringify({ ...onDisk('results/latest.json'), fetched_at: new Date(Date.now() - 7 * HOUR).toISOString() }));
    assert.ok(Date.parse((await it.panel()).wake_at) < Date.now());
    assert.deepEqual((await it.inside('POST', 'due', {})).body, { films: [], read: ['default'], ticket: null, called: null });
    assert.ok(Date.now() - Date.parse(onDisk('results/latest.json').fetched_at) < 60_000);
    const read = await it.panel();
    assert.ok(Date.parse(read.wake_at) > Date.now() + 5 * HOUR);
    assert.equal(read.busy, false, 'and it goes back to sleep');
    const review = await it.begin({ task: 'review-results' });
    const { body: job } = await it.helper(review.ticket, 'GET', '/helper/job');
    assert.ok(job.files.some((file) => file.path === 'results/latest.json'), 'the numbers are read before it is begun');
    const kept = await it.send(review.ticket, { 'results/review.json': JSON.stringify({ headline: 'It brings signups.', ads: [{ hook: scene, verdict: 'keep', why: 'The cheapest.' }], next: { kind: 'more_time', why: 'It is early.' } }) });
    assert.equal(kept.body.ok, true, kept.text);
    assert.equal((await it.state()).review?.headline ?? (await it.state()).results?.review?.headline, 'It brings signups.');

    const off = await it.agent('POST', '/api/launch/ad/off', { hooks: [scene] });
    assert.equal(off.status, 200, off.text);
    assert.equal((await it.state()).launch.ads[scene].standing, 'off');
    const quiet = await it.panel();
    assert.deepEqual([quiet.wake_at, quiet.ads_on], [null, false]);
  });

  test('the logo they give goes with the work that is open, and is there for the next one', async () => {
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(3000, 5)]);
    const logo = { path: 'footage/brand-logo.png', data: png, type: 'image/png' };
    const { ticket } = await it.begin({ task: 'review-results' });
    const uploads = await it.upload(ticket, [logo]);
    const kept = await it.send(ticket, { 'results/review.json': JSON.stringify({ headline: 'As before.', ads: [], next: { kind: 'more_time', why: 'It is early.' } }), 'brand.json': JSON.stringify({ version: 1, site: 'https://canoe.example/', colors: [], fonts: [], logo: 'brand-logo.png' }) }, { uploads });
    assert.equal(kept.body.ok, true, kept.text);
    assert.equal((await it.state()).brand?.logo, 'brand-logo.png');
    assert.equal(await played('/brand/logo'), sha(png));

    const next = await it.begin({ task: 'review-results' });
    const { body: job } = await it.helper(next.ticket, 'GET', '/helper/job');
    const given = job.files.find((file) => file.path === logo.path);
    assert.deepEqual([given?.sha256, given?.bytes], [sha(png), png.length]);
    assert.equal(sha(Buffer.from(await (await fetch(given.url)).arrayBuffer())), sha(png), 'and its address gives it');
    assert.deepEqual(await it.upload(next.ticket, [logo]), [], 'here to the byte: not asked for again');
    await it.agent('POST', `/api/runs/${next.run.id}/cancel`, {});
  });

  test('a service that is down is no lost sign-in, and leaving ends both', async () => {
    it.world.fault({ service: 'upload-post', where: 'token', kind: 'down' });
    it.world.expire('ana', 'upload-post');
    assert.equal((await it.state()).connections.upload_post.connected, true);
    assert.equal((await it.inside('GET', 'who')).status, 503);
    it.world.clear();
    const { email, access } = (await it.inside('GET', 'who')).body;
    assert.deepEqual([email, typeof access], ['ana@example.com', 'string'], 'with the token that says so');
    assert.equal((await it.inside('POST', 'leave', {})).status, 200);
    assert.deepEqual((await it.inside('GET', 'who')).body, { email: null });
    const { connections } = await it.state();
    assert.deepEqual([connections.upload_post.connected, connections.fal.connected], [false, false]);
    assert.deepEqual(it.world.calls({ what: 'revoke' }).map(({ service }) => service).sort(), ['fal', 'upload-post']);
    assert.equal(pathIn(JSON.stringify(await it.state()), it), null);
    assert.equal(it.printed(), '');
  });
});
