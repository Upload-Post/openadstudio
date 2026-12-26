// The make of a filmed scene cut in two (server/studio.mjs): the server films and pays, the person's computer draws and
// cuts, and what it sends is looked at before it is kept. Here one process is each of them in turn. fal, the bucket and the
// gateway are stand-ins on this computer that check what they are given; nothing goes out and nothing is paid.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { filesWorld } from './fixtures/web-files/world.mjs';

const { world, play, homes, needs, studio, files, submissionKey, sketchKey, setSecret, writeJson, probe, UserError, workspaceDir, PERSON, online, helper, sha, scene, file, read, save, hookOf, takeOf, ledger, attempts, jobsOf, asks, video, picture, sketch, send, drawn, filmed, cut, refusal } = await filesWorld();

// ---------------------------------------------------------------- filming, which is all that is paid

test('nothing is asked of fal over what was approved, nor of a scene nobody drew', needs, async () => {
  online();
  save(scene('quiet'), scene('late'));
  const before = asks('submit_jobs');
  await assert.rejects(studio.filmScenes({ cap: 0.5, hooks: ['quiet'] }), refusal(/^This now costs about \$0\.96 to make\. Approve that amount/));
  await assert.rejects(studio.filmScenes({ cap: Number.NaN, hooks: ['quiet'] }), refusal(/Approve that amount/));
  await assert.rejects(studio.filmScenes({ cap: 10 }), refusal(/^Your agent has not drawn “The quiet” and “The late” yet, and fal films from the drawing\. Nothing was asked of fal\.$/));
  assert.equal(asks('submit_jobs'), before);
  assert.equal(asks('upload_file'), 0);
  assert.deepEqual([read('production.json').status, read('production.json').spent_usd, ledger()], ['failed', 0, []]);
  // With one of them drawn that one is filmed, and the other is said.
  await drawn('quiet');
  await assert.rejects(studio.filmScenes({ cap: 10 }), refusal(/“The late” yet, .* The others are filmed\.$/));
  assert.deepEqual([asks('submit_jobs'), jobsOf().length, ledger().map((entry) => [entry.usd, entry.kind, entry.versions])], [before + 1, 1, [[0.96, 'take', ['quiet']]]]);
  assert.deepEqual(studio.toFinish(), ['quiet']);
});

test('a scene is filmed once, under a name that is its person’s, and never again', needs, async () => {
  for (const who of ['ana', 'ben']) {
    online(who);
    save(scene('quiet'));
    const had = jobsOf(who).length;
    assert.deepEqual(await filmed('quiet'), { filmed: ['quiet'], spent_usd: 0.96 });
    const [job] = jobsOf(who).slice(had);
    assert.equal(jobsOf(who).length, had + 1);
    // The very same scene of two people is asked for under two names, for fal refuses one it has seen before.
    assert.notEqual(job.name, submissionKey(takeOf('quiet'), 0));
    assert.match(job.name, /^openads-[0-9a-f]{12}-[0-9a-f]+$/);
    assert.deepEqual([attempts().jobs, attempts().sent, ledger().length, read('production.json').status], [{}, {}, 1, 'done']);
    const take = file('assets', `take-${takeOf('quiet')}.mp4`);
    // The film is whose it is, whole, with a note beside it that says what it is.
    assert.ok(readFileSync(take).subarray(-60).toString('latin1').includes(who));
    assert.equal(files.kept(take).sha256, sha(readFileSync(take)));
    assert.deepEqual([studio.toFinish(), studio.filmedScenes(studio.readPlan().plan)], [['quiet'], ['quiet']]);
    // Asked for again, or twice at once, it costs nothing and fal hears nothing.
    assert.deepEqual(await Promise.all([studio.filmScenes({ cap: 0 }), studio.filmScenes({ cap: 0, hooks: ['quiet'] })]), [{ filmed: [], spent_usd: 0 }, { filmed: [], spent_usd: 0 }]);
    assert.deepEqual([jobsOf(who).length, ledger().length], [had + 1, 1]);
  }
  const names = [...jobsOf('ana'), ...jobsOf('ben')].map((job) => job.name);
  assert.equal(new Set(names).size, names.length);
});

test('a limit of calls and a server that is down are not a lost film: it is brought later and paid once', needs, async () => {
  online();
  for (const [index, fault] of [{ kind: 'refuse', status: 429, message: 'Too many requests. Slow down.' }, { kind: 'down', status: 503 }, { kind: 'drop' }].entries()) {
    save(scene(`one-${index}`));
    await drawn(`one-${index}`);
    const had = [jobsOf().length, ledger().length];
    world.fault({ service: 'fal', where: 'wait_for_jobs', ...fault });
    await assert.rejects(studio.filmScenes({ cap: 10 }), UserError, fault.kind);
    assert.deepEqual([jobsOf().length, ledger().length], [had[0] + 1, had[1]], `${fault.kind}: asked for once, and not written down as paid yet`);
    assert.equal(Object.keys(attempts().jobs).length, 1, `${fault.kind}: what fal is doing is kept`);
    // Asked about again while it goes on being like that, it is still not asked for twice.
    await assert.rejects(studio.filmScenes({ cap: 10 }), UserError);
    assert.deepEqual(await studio.bringTakes(), []);
    assert.equal(jobsOf().length, had[0] + 1);
    assert.equal(Object.keys(attempts().jobs).length, 1);
    world.clear();
    assert.deepEqual(await studio.bringTakes(), [`one-${index}`], fault.kind);
    assert.deepEqual([jobsOf().length, ledger().length, attempts().jobs], [had[0] + 1, had[1] + 1, {}]);
    assert.equal(ledger().at(-1).usd, 0.96);
    assert.deepEqual(await studio.filmScenes({ cap: 0 }), { filmed: [], spent_usd: 0 });
  }
});

test('an answer that is lost on its way is told, and the film is not asked for a second time by itself', needs, async () => {
  online();
  save(scene('deaf'));
  await drawn('deaf');
  const had = jobsOf().length;
  world.fault({ service: 'fal', where: 'submit_jobs', kind: 'deaf', times: 1 });
  await assert.rejects(studio.filmScenes({ cap: 10 }), UserError);
  assert.equal(jobsOf().length, had + 1, 'fal took it');
  await assert.rejects(studio.filmScenes({ cap: 10 }), /may be paid for already\. Nothing was asked this time/);
  assert.equal(jobsOf().length, had + 1);
  assert.deepEqual(ledger(), []);
});

test('fal with no credit films nothing, and takes the same scene once there is some', needs, async () => {
  online();
  save(scene('poor'));
  await drawn('poor');
  const had = jobsOf().length;
  world.person({ id: 'ana', fal: 'blocked' });
  await assert.rejects(studio.filmScenes({ cap: 10 }), /balance|credit/i);
  assert.deepEqual([jobsOf().length, ledger(), attempts().jobs], [had, [], {}]);
  world.person({ id: 'ana', fal: 'ready' });
  assert.deepEqual(await studio.filmScenes({ cap: 10 }), { filmed: ['poor'], spent_usd: 0.96 });
  assert.equal(jobsOf().length, had + 1);
});

test('a film whose file does not arrive is paid once and brought when it can be, also of a scene that left the plan', needs, async () => {
  online();
  save(scene('far'), scene('near'));
  await drawn('far');
  await drawn('near');
  const had = jobsOf().length;
  play.noFilm = 503;
  await assert.rejects(studio.filmScenes({ cap: 10 }));
  assert.deepEqual([jobsOf().length, ledger().length], [had + 2, 2], 'both are paid for');
  assert.equal(studio.creativeDir() && readdirSync(file('assets')).filter((name) => name.endsWith('.mp4')).length, 0);
  // Nobody can take them for not filmed: the page and the chat know they are paid.
  assert.deepEqual(studio.filmedScenes(studio.readPlan().plan), ['far', 'near']);
  assert.deepEqual(studio.toFinish(), [], 'but there is nothing to cut yet');
  const takes = { far: takeOf('far'), near: takeOf('near') };
  save(scene('near'));
  play.noFilm = null;
  assert.deepEqual((await studio.bringTakes()).sort(), ['far', 'near']);
  for (const key of Object.values(takes)) assert.ok(existsSync(file('assets', `take-${key}.mp4`)), key);
  assert.deepEqual([jobsOf().length, ledger().length, studio.toFinish()], [had + 2, 2, ['near']]);
  assert.deepEqual(await studio.bringTakes(), [], 'and that is all there was');
});

test('a film fal has no more is told, and is not looked for again', needs, async () => {
  online();
  save(scene('gone'));
  await drawn('gone');
  play.noFilm = 503;
  await assert.rejects(studio.filmScenes({ cap: 10 }));
  assert.deepEqual(await studio.bringTakes(), [], 'busy is not gone');
  play.noFilm = 404;
  assert.deepEqual(await studio.bringTakes(), []);
  const { films } = await studio.creativeState();
  assert.deepEqual([films.gone.filmed, films.gone.lost, films.gone.sketch], [false, true, true]);
  const asked = world.calls().length;
  assert.deepEqual(await studio.bringTakes(), []);
  assert.equal(world.calls().length, asked);
  assert.equal(ledger().length, 1, 'what it cost stays written down');
});

test('a make that is stopped stops fal too, and a film that was ready by then is written down and brought', needs, async () => {
  online();
  const cancels = asks('cancel_job');
  /** Begins to film a scene and stops it once fal has it; the film is ready before that, or not. */
  async function stopped(id, { ready = false } = {}) {
    save(scene(id));
    await drawn(id);
    play.filming = false;
    const had = jobsOf().length;
    world.fault({ service: 'fal', where: 'wait_for_jobs', kind: 'slow', ms: 200 });
    const stop = new AbortController();
    const make = studio.filmScenes({ cap: 10, signal: stop.signal });
    while (jobsOf().length === had) await new Promise((done) => setTimeout(done, 5));
    await new Promise((done) => setTimeout(done, 40));
    if (ready) world.films();
    stop.abort(new Error('Stopped.'));
    await assert.rejects(make);
    world.clear();
    assert.equal(jobsOf().length, had + 1);
    assert.equal(read('production.json').status, 'cancelled');
  }
  await stopped('lands', { ready: true });
  assert.deepEqual([attempts().jobs, ledger().length, asks('cancel_job')], [{}, 1, cancels]);
  assert.deepEqual(await studio.bringTakes(), ['lands']);
  assert.equal(ledger().length, 1);
});

test('with another account of fal connected, a film the first one has is not asked for again', needs, async () => {
  online();
  save(scene('mine'));
  await drawn('mine');
  world.fault({ service: 'fal', where: 'wait_for_jobs', kind: 'down' });
  await assert.rejects(studio.filmScenes({ cap: 10 }));
  world.clear();
  const had = [jobsOf('ana').length, jobsOf('ben').length];
  setSecret('fal_api_key', 'fal-key-ben');
  await assert.rejects(studio.filmScenes({ cap: 10 }), refusal(/from another account of fal \(ana \(personal\)\), .* connected as ben \(personal\) now: switch it back/));
  // The same when fal will not say whose the one connected is: it is not told that it is another.
  world.fault({ service: 'fal', where: 'check_account_status', kind: 'down' });
  await assert.rejects(studio.filmScenes({ cap: 10 }), refusal(/from the account ana \(personal\) of fal, and fal would not say now which account is connected\. Try again/));
  assert.deepEqual([jobsOf('ana').length, jobsOf('ben').length, ledger().length], [...had, 0]);
  setSecret('fal_api_key', 'fal-key-ana');
  // It goes with the make that asked for it, so this one spent nothing.
  assert.deepEqual(await studio.filmScenes({ cap: 10 }), { filmed: ['mine'], spent_usd: 0 });
  assert.deepEqual([jobsOf('ana').length, ledger().length], [had[0], 1]);
});

test('a name fal has seen, of a job it says nothing of any more, is told and not paid again by itself', async () => {
  const { runAttempts } = await import('../server/fal.mjs');
  const asked = [];
  const fal = {
    run: async (requests) => requests.map(({ key }) => (asked.push(key), { ok: false, seen: true, job: { index: 0, endpoint_id: 'e', request_id: 'r1' } })),
    resume: async (handles) => handles.map(() => ({ ok: false, gone: true, error: 'no such job' })),
  };
  const attempts = {};
  const film = () => runAttempts(fal, [{ endpoint: 'e', input: {}, store: 'x' }], { attempts, careful: true });
  const [answer] = await film();
  assert.deepEqual([answer.unsure, answer.seen, asked], [true, undefined, ['openads-x']]);
  // Their next yes is for another one.
  await film();
  assert.deepEqual(asked, ['openads-x', 'openads-x-a1']);
});

test('with no room for a film it is not asked for, and one that is paid for is brought all the same', needs, async () => {
  online();
  save(scene('full'));
  await drawn('full');
  const had = jobsOf().length;
  process.env.OPENADSTUDIO_QUOTA_GB = '0.03';
  await assert.rejects(studio.filmScenes({ cap: 10 }), refusal(/room|GB/));
  assert.deepEqual([jobsOf().length, ledger()], [had, []]);
  process.env.OPENADSTUDIO_QUOTA_GB = '5';
  play.noFilm = 503;
  await assert.rejects(studio.filmScenes({ cap: 10 }));
  play.noFilm = null;
  process.env.OPENADSTUDIO_QUOTA_GB = '0.000001';
  assert.deepEqual(await studio.bringTakes(), ['full']);
});

test('two films brought and made at the same time are written down once each', needs, async () => {
  online();
  save(scene('both'));
  await drawn('both');
  world.fault({ service: 'fal', where: 'wait_for_jobs', kind: 'down' });
  // No button of the page brings it, so none is named.
  await assert.rejects(studio.filmScenes({ cap: 10 }), refusal(/fal goes on with it: the film comes by itself when it is ready, and is not paid for again\./));
  world.fault({ service: 'fal', kind: 'down' });
  await assert.rejects(studio.filmScenes({ cap: 10 }), refusal(/^fal cannot be reached now, so nothing new was asked for\. The film it was asked for before is not lost: it comes by itself/));
  world.clear();
  const had = jobsOf().length;
  // One that is brought by itself while the person presses the button, and the other way round.
  const bringing = studio.bringTakes('default');
  const making = studio.filmScenes({ cap: 10 });
  const [came, make] = await Promise.all([bringing, making]);
  assert.deepEqual([came, make], [['both'], { filmed: [], spent_usd: 0 }]);
  assert.deepEqual([jobsOf().length, ledger().length], [had, 1]);
  assert.deepEqual(await Promise.all([studio.bringTakes('default'), studio.bringTakes('default')]), [[], []]);
});

// ---------------------------------------------------------------- what comes back from the person's computer

for (const storage of ['disk', 'r2']) {
  test(`a drawing is kept when it is of a scene and is what fal films from (${storage})`, needs, async () => {
    online('ana', { storage });
    save(scene('quiet'));
    const key = sketchKey(hookOf('quiet'));
    const path = `creative/sketch/${key}.mp4`;
    const wrong = [
      [await video({ width: 1080, height: 1920, sound: false }), /1080x1920, and it has to be 720x1280/],
      [await sketch({ sound: true }), /H\.264 with no sound/],
      [await sketch({ seconds: 8 }), /it lasts 8 s, and it was said to last 6 s/],
      [await sketch({ start: false }), /its index is not at its start/],
      [await sketch({ codec: 'mpeg4' }), /H\.264 with no sound/],
      [randomBytes(5000), /not an MP4/],
      [(await sketch()).subarray(0, 60), /not an MP4|its index is not at its start/],
    ];
    for (const [data, words] of wrong) {
      const upload = await send(path, data);
      await assert.rejects(studio.acceptSketch('default', key, upload), refusal(words));
      assert.equal(studio.sketchOn('default', hookOf('quiet')), false);
    }
    const other = await send(`creative/sketch/${'ab'.repeat(16)}.mp4`, await sketch());
    await assert.rejects(studio.acceptSketch('default', 'ab'.repeat(16), other), refusal(/no scene of the plan/));
    await drawn('quiet');
    assert.equal(studio.sketchOn('default', hookOf('quiet')), true);
    // Sent again because the answer was lost, its upload is gone and that is fine.
    await studio.acceptSketch('default', key, 'run-1.000000000000000000');
    // A change that is taken back within the day finds the drawing it had.
    save(scene('quiet', { stage: { ...scene('quiet').stage, camera: [{ at: 0, on: 'ana', shot: 'medium', angle: 0 }] } }));
    assert.equal(studio.sketchOn('default', hookOf('quiet')), false);
    await drawn('quiet');
    save(scene('quiet'));
    assert.equal(studio.sketchOn('default', hookOf('quiet')), true);
    if (storage === 'r2') assert.equal(existsSync(join(workspaceDir(), path)), false, 'the disk keeps only a note');
  });

  test(`a finished video is kept when it is the scene as it is, cut from its film (${storage})`, needs, async () => {
    online('ana', { storage });
    save(scene('quiet'));
    await assert.rejects(studio.acceptVideo('default', 'quiet', await cut('quiet')), refusal(/not filmed as it is now/));
    await filmed('quiet');
    const refused = [
      [{ record: { version_hash: 'f'.repeat(20) } }, /as it was before its last change: call begin again/],
      [{ record: { draft: true } }, /a free draft, not a finished video/],
      [{ record: { sha256: 'a'.repeat(64) } }, /not the one its record is about/],
      [{ record: { sha256: undefined } }, /does not say how long it is and which file/],
      [{ record: { seconds: 9 } }, /it lasts 6 s, and it was said to last 9 s/],
      [{ record: { seconds: null } }, /does not say how long it is/],
      [{ data: await sketch({ sound: true }) }, /720x1280, and it has to be 1080x1920/],
      [{ data: await video({ sound: false }) }, /H\.264 with AAC sound/],
      [{ data: await video({ start: false }) }, /its index is not at its start/],
      [{ cover: await picture(540, 960) }, /540x960, and it has to be 1080x1920/],
      [{ still: await picture(960, 540) }, /has to be upright/],
      [{ still: await video() }, /cannot be sent|has to be a JPEG/],
      [{ without: ['quiet-cover.jpg'] }, /quiet-cover\.jpg did not come with it/],
      [{ without: ['quiet.mp4'] }, /quiet\.mp4 did not come with it/],
    ];
    for (const [change, words] of refused) {
      await assert.rejects(async () => studio.acceptVideo('default', 'quiet', await cut('quiet', change)), refusal(words), String(words));
      assert.deepEqual([studio.madeVideos(), studio.toFinish(), studio.videoFile('quiet'), studio.coverFile('quiet')], [[], ['quiet'], null, null], `${words}: nothing of it stays`);
    }
    await assert.rejects(studio.acceptVideo('default', 'other', await cut('quiet')), refusal(/no such scene/));

    const sent = await cut('quiet', { record: { made_at: '2199-01-01T00:00:00.000Z', say: 'Buy now', bytes: 7, extra: '<script>', presenter: true, shots: [{ id: 'l1', kind: 'closing', who: 'Ana', say: 'My phone.', start: 0, seconds: 4, evil: 1 }, { id: '../x', start: 0, seconds: 1 }] }, check: { findings: [{ id: 'misheard', level: 'warn', shot: 'l1', at: 1, what: 'Line 1 sounds odd.', fix: 'Listen to it.', evil: 1 }, { level: 'fail' }, 'x'], measures: { width: 9, height: 9, seconds: 1, still: [{ from: 1, to: 5.5, shot: 'l1', shots: ['l1'] }], still_share: 0.75, shots: [{ id: 'l1', kind: 'scene', start: 0, end: 6 }], sound: true, loudness: -30, silence: [], evil: 1 } } });
    await studio.acceptVideo('default', 'quiet', sent);
    const [video1] = studio.madeVideos();
    // What it is told by is this plan's own; of what came, only what was measured.
    assert.deepEqual([video1.hook, video1.say, video1.take, video1.bytes, video1.sha256, video1.presenter, video1.extra, video1.draft], ['quiet', 'My phone has been quiet all day.', takeOf('quiet'), (await video()).length, sha(await video()), false, undefined, undefined]);
    assert.ok(Date.parse(video1.made_at) <= Date.now());
    assert.deepEqual(video1.shots, [{ id: 'l1', kind: 'scene', who: 'Ana', say: 'My phone.', start: 0, seconds: 4 }]);
    const state = await studio.creativeState();
    assert.deepEqual([state.videos.map(({ hook, current }) => [hook, current]), state.to_finish], [[['quiet', true]], []]);
    // The faults this server finds itself in the measures, and what the helper said.
    assert.deepEqual(state.videos[0].check.map((one) => one.id).sort(), ['misheard', 'mostly-still', 'quiet', 'still']);
    assert.deepEqual(Object.keys(state.videos[0].check.find((one) => one.id === 'misheard')).sort(), ['at', 'fix', 'id', 'level', 'shot', 'what']);
    assert.deepEqual([files.kept(studio.videoFile('quiet')).sha256, files.kept(studio.coverFile('quiet')).type], [sha(await video()), 'image/jpeg']);
    if (storage === 'r2') assert.deepEqual(readdirSync(file('out')).sort(), ['quiet-cover.jpg.kept.json', 'quiet.check.json', 'quiet.jpg.kept.json', 'quiet.json', 'quiet.mp4.kept.json']);

    // The very same comes again, because the answer to it was lost: it is there.
    await studio.acceptVideo('default', 'quiet', sent);
    assert.equal(studio.madeVideos().length, 1);
    // Another cut of the same scene: what is there is told by its hash, so a yes to the one before is not one to this.
    const seal = studio.sealOf(studio.madeVideos()[0]);
    await studio.acceptVideo('default', 'quiet', await cut('quiet', { data: await video({ tone: 440 }) }));
    assert.notEqual(studio.sealOf(studio.madeVideos()[0]), seal);
    assert.equal(studio.madeVideos()[0].first_made_at, video1.made_at, 'and it is not news');
  });
}

test('a video that is put half way is not taken for a finished one', needs, async () => {
  online('ana', { storage: 'r2' });
  save(scene('quiet'));
  await filmed('quiet');
  await studio.acceptVideo('default', 'quiet', await cut('quiet'));
  // Its cards change, for nothing: it is due again, and the video that was made is the one of before.
  save(scene('quiet', { end: { title: 'No calls.', second: 'More haircuts.', button: 'Start free', url: 'slotly.example' } }));
  assert.deepEqual([studio.toFinish(), studio.madeVideos()[0].hook], [['quiet'], 'quiet']);
  const next = await cut('quiet', { data: await video({ tone: 440 }) });
  // The pictures are put and the note of the video, and then the process is gone before it writes what it is of.
  const record = file('out', 'quiet.json');
  const old = readFileSync(record);
  await studio.acceptVideo('default', 'quiet', next);
  writeFileSync(record, old);
  assert.deepEqual([studio.madeVideos(), studio.toFinish()], [[], ['quiet']], 'a record that is of another file says nothing of this one');
  await studio.acceptVideo('default', 'quiet', next);
  assert.deepEqual([studio.madeVideos().length, studio.toFinish()], [1, []]);
});

for (const storage of ['disk', 'r2']) {
  test(`the video an ad runs with is kept apart before another takes its place (${storage})`, needs, async () => {
    online('ana', { storage });
    save(scene('quiet'));
    await filmed('quiet');
    await studio.acceptVideo('default', 'quiet', await cut('quiet'));
    const launched = studio.madeVideos()[0];
    writeJson(join(workspaceDir(), 'launch', 'launch.json'), { settings: { hooks: ['quiet'] }, videos: { quiet: launched.version_hash }, ads: { quiet: { ad_id: '1' } } });
    save(scene('quiet', { end: { title: 'No calls.', second: 'More haircuts.', button: 'Start free', url: 'slotly.example' } }));
    await studio.acceptVideo('default', 'quiet', await cut('quiet', { data: await video({ tone: 440 }) }));
    const kept = join(workspaceDir(), 'launch', 'videos', 'quiet.mp4');
    assert.equal(files.kept(kept).sha256, launched.sha256);
    assert.notEqual(files.kept(studio.videoFile('quiet')).sha256, launched.sha256);
    assert.equal(await files.borrow(kept, async (path) => sha(readFileSync(path))), launched.sha256, 'whole, wherever it is');
  });
}

test('a free draft is kept as a draft, of the scene as it is, and never as a video', needs, async () => {
  online();
  save(scene('quiet'));
  await assert.rejects(studio.acceptDraft('default', 'quiet', await cut('quiet', { folder: 'draft', record: { version_hash: '0'.repeat(20), draft: true } })), refusal(/before its last change/));
  const sent = await cut('quiet', { folder: 'draft', record: { draft: true, sketch: true, silent: ['l2', '../x'] }, check: { measures: null, findings: [{ id: 'cut-text', level: 'warn', shot: 'l1', at: 0, what: 'It is cut short.', fix: 'Shorten it.' }] } });
  await studio.acceptDraft('default', 'quiet', sent);
  await studio.acceptDraft('default', 'quiet', sent);
  const { drafts, videos } = await studio.creativeState();
  assert.deepEqual(videos, []);
  assert.deepEqual([drafts.quiet.current, drafts.quiet.sketch, drafts.quiet.check.map((one) => one.id)], [true, true, ['cut-text']]);
  assert.deepEqual([read('draft', 'quiet.json').draft, read('draft', 'quiet.json').silent, read('draft', 'quiet.json').take], [true, ['l2'], undefined]);
  assert.ok(studio.draftFile('quiet', 'mp4') && studio.draftFile('quiet', 'jpg'));
  // It cannot be sent as a finished video, not even one that says it is not a draft.
  await assert.rejects(studio.acceptVideo('default', 'quiet', { ...sent, record: { ...sent.record, draft: undefined } }), refusal(/not filmed/));
  await filmed('quiet');
  await assert.rejects(studio.acceptVideo('default', 'quiet', { ...sent, record: { ...sent.record, draft: undefined } }), refusal(/did not come with it/));
});

// ---------------------------------------------------------------- what the page is told, and the whole of it once

test('the page is told what is drawn, filmed and still to be finished, and nothing of the server', needs, async () => {
  online();
  save(scene('quiet'), scene('late', { off: true }));
  const programs = [];
  const first = await studio.creativeState();
  assert.deepEqual([first.to_finish, first.films.quiet.sketch, first.films.late.sketch, first.footage_dir, first.out_dir, first.tools.ok, first.local_voice.status], [[], false, false, null, null, false, 'unsupported']);
  assert.doesNotMatch(JSON.stringify(first), new RegExp(homes[PERSON.ana]), 'no path of the server');
  await filmed('quiet');
  const then = await studio.creativeState();
  assert.deepEqual([then.to_finish, then.films.quiet.sketch, then.films.quiet.filmed, then.production.status], [['quiet'], true, true, 'done']);
  // Written as going by a process that is not there any more.
  writeJson(file('production.json'), { ...read('production.json'), status: 'running' });
  assert.equal((await studio.creativeState()).production.status, 'cancelled');
  assert.deepEqual(programs, []);
  await assert.rejects(studio.produce({ cap: 10 }), UserError);
  await assert.rejects(studio.produce({ draft: true }), UserError);
});

test('drawn and cut on one computer, filmed and kept on the other: the whole way of a scene', needs, async () => {
  online();
  save(scene('quiet'));
  // Their computer has the plan, draws it, and the drawing goes to the server.
  helper();
  save(scene('quiet'));
  const { drafts } = await studio.produce({ draft: true });
  assert.deepEqual([drafts[0].draft, drafts[0].sketch, drafts[0].sha256], [true, true, sha(readFileSync(file('draft', 'quiet.mp4')))]);
  const key = sketchKey(hookOf('quiet'));
  const [drawing, draft, still, draftRecord, draftCheck] = [readFileSync(file('sketch', `${key}.mp4`)), readFileSync(file('draft', 'quiet.mp4')), readFileSync(file('draft', 'quiet.jpg')), read('draft', 'quiet.json'), read('draft', 'quiet.check.json')];
  await assert.rejects(studio.finishScenes({ hooks: ['quiet'] }), refusal(/not filmed yet/));
  await assert.rejects(studio.filmScenes({ cap: 10 }), refusal(/^Nothing is paid from here/));

  online();
  await drawn('quiet', drawing);
  await studio.acceptDraft('default', 'quiet', { uploads: { 'creative/draft/quiet.mp4': await send('creative/draft/quiet.mp4', draft), 'creative/draft/quiet.jpg': await send('creative/draft/quiet.jpg', still) }, record: draftRecord, check: draftCheck });
  assert.equal((await studio.creativeState()).drafts.quiet.current, true);
  assert.deepEqual(await studio.filmScenes({ cap: 0.96 }), { filmed: ['quiet'], spent_usd: 0.96 });
  const take = takeOf('quiet');
  const [film, record] = [readFileSync(file('assets', `take-${take}.mp4`)), read('assets', `take-${take}.json`)];

  // The film goes to their computer with its record, without the address fal gave it, and is cut there.
  helper();
  mkdirSync(file('assets'), { recursive: true });
  writeFileSync(file('assets', `take-${take}.mp4`), film);
  const { url: _, ...told } = record;
  writeJson(file('assets', `take-${take}.json`), told);
  assert.deepEqual(studio.toFinish(), ['quiet']);
  const { videos } = await studio.finishScenes();
  assert.deepEqual([videos.map((one) => one.hook), existsSync(file('ledger.json')), existsSync(file('production.json'))], [['quiet'], false, false]);
  const cover = await probe(file('out', 'quiet-cover.jpg'));
  assert.deepEqual([cover.width, cover.height], [1080, 1920]);
  const back = Object.fromEntries(['quiet.mp4', 'quiet.jpg', 'quiet-cover.jpg'].map((name) => [name, readFileSync(file('out', name))]));
  const [madeRecord, madeCheck] = [read('out', 'quiet.json'), read('out', 'quiet.check.json')];

  online();
  const uploads = {};
  for (const [name, data] of Object.entries(back)) uploads[`creative/out/${name}`] = await send(`creative/out/${name}`, data);
  await studio.acceptVideo('default', 'quiet', { uploads, record: madeRecord, check: madeCheck });
  const state = await studio.creativeState();
  assert.deepEqual([state.videos.map(({ hook, current, take: from }) => [hook, current, from]), state.to_finish], [[['quiet', true, take]], []]);
  // What is written down on the server is what the local panel would have written, and which file it is.
  const { sha256: mine, ...kept } = read('out', 'quiet.json');
  const { sha256: theirs, ...cutThere } = madeRecord;
  assert.deepEqual([kept, mine], [cutThere, theirs]);
  assert.deepEqual(read('out', 'quiet.check.json').findings.map((one) => one.id).sort(), madeCheck.findings.map((one) => one.id).sort());
  const { ms: _ms, ...measured } = madeCheck.measures;
  assert.deepEqual(read('out', 'quiet.check.json').measures, measured);
});
