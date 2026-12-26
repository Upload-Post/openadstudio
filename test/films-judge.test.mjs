// The second opinion and the paid look on filmed scenes: what the brain is shown of a video it cannot play, its scores,
// and the questions of the look. And that an ad of the old kind is asked, and answered, exactly as before.
// Nothing here calls fal; the film is one drawn by ffmpeg, finished by the real cut.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-films-judge-test-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
process.env.OPENADSTUDIO_HYPERFRAMES = join(dir, 'no-hyperframes');
process.env.OPENADSTUDIO_BRAND = 'off';
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
let fetches = 0;
globalThis.fetch = async () => {
  fetches += 1;
  throw new Error('No network in these tests.');
};

const { normalizePlan } = await import('../server/creative.mjs');
const { readJson, writeJson } = await import('../server/config.mjs');
const judge = await import('../server/judge.mjs');
const { knownTools, probe, videoTools } = await import('../server/media.mjs');
const { takeKey } = await import('../server/script.mjs');
const studio = await import('../server/studio.mjs');
const tasks = await import('../server/tasks.mjs');
const watch = await import('../server/watch.mjs');
const { readInputs, readWorkspace } = await import('../server/workspace.mjs');

after(() => rmSync(dir, { recursive: true, force: true }));
await videoTools({ refresh: true });
const tools = knownTools();
const creative = (...path) => join(studio.creativeDir(), ...path);

/** Two people at a table, one of them a friend who films and is only heard. */
const filmPlan = () => ({
  kind: 'acted',
  version: 3,
  test: { pattern_id: null, statement: 'A quiet phone', metric: 'Signups' },
  concept: 'A phone that never rings.',
  language: 'en',
  hooks: [
    {
      id: 'quiet-phone',
      name: 'The quiet phone',
      seconds: 8,
      people: [
        { id: 'barber', name: 'The barber', who: 'Woman aged 32, rust-red shirt.', voice: 'a low alto' },
        { id: 'friend', who: 'Man aged 40, filming.', voice: 'a warm baritone', unseen: true },
      ],
      place: 'A small barber shop.',
      lines: [
        { who: 'friend', say: 'Your phone never rings.', from: 0, to: 1.5 },
        { who: 'barber', say: 'They book on Slotly.', from: 1.6, to: 3.2, key: 'Slotly' },
        { who: 'barber', say: 'They pick an hour and I cut.', from: 3.3, to: 5.2 },
      ],
      stage: {
        set: { kind: 'room', size: [4.6, 2.8, 4.4] },
        people: [{ id: 'barber', at: [0, 0, 0], turn: 0, pose: 'stand' }],
        camera: [{ at: 0, on: 'barber', shot: 'close' }],
      },
      cards: { title: 'Slotly', items: [{ on: 'pick an hour', title: 'Pick an hour', line: 'Day or night' }] },
      end: { title: 'Less phone.', second: 'More hair.', button: 'Start free', url: 'slotly.example' },
    },
  ],
  caption: 'Your phone can rest.',
  landing_url: 'https://slotly.example/start',
  call_to_action: 'SIGN_UP',
});
const film = () => {
  const { plan, problems } = normalizePlan(filmPlan(), []);
  assert.deepEqual(problems, []);
  return plan;
};
/** What the record beside a finished film says of its cut (finish.mjs finishFilm). */
const FILM_RECORD = {
  hook: 'quiet-phone',
  seconds: 8.4,
  shots: [
    { id: 'l1', kind: 'scene', who: 'friend', say: 'Your phone never rings.', start: 0, seconds: 1.55 },
    { id: 'l2', kind: 'scene', who: 'barber', say: 'They book on Slotly.', start: 1.55, seconds: 1.75 },
    { id: 'l3', kind: 'scene', who: 'barber', say: 'They pick an hour and I cut.', start: 3.3, seconds: 3.1 },
    { id: 'end', kind: 'closing', say: null, start: 6.4, seconds: 2 },
  ],
};
const oldPlan = (extra = {}) => ({
  language: 'en',
  voice: { name: 'Chris' },
  presenter: { look: 'A man in his early 30s with a trimmed beard and a charcoal t-shirt, at a desk.', corner: true, close: true },
  chosen: { corner: true },
  hooks: [{ id: 'h1', say: 'Connect Claude to Upload-Post. Ask which post did best.', show: 'Ask Claude which post did best' }],
  hook_visual: { kind: 'presenter' },
  beats: [
    { say: 'Add Upload-Post to Claude with one URL.', show: 'One URL', role: 'setup', visual: { kind: 'footage', file: 'demo.mp4', from: 6.5, to: 10 } },
    { say: 'Ask in plain English which post did best.', show: 'Plain English', role: 'how', visual: { kind: 'footage', file: 'demo.mp4', from: 16.5, to: 18.4 } },
    { say: 'Claude answers from your account: views, saves, shares, and why it worked.', show: 'Your real numbers', role: 'result', visual: { kind: 'footage', file: 'demo.mp4', from: 23.6, to: 30 } },
    { say: 'Upload-Post has over 100,000 registered users.', role: 'proof', visual: { kind: 'proof', quote: '100,000+ registered users', by: 'upload-post.com, Dec 2026' } },
    { say: 'Ask Claude about your own posts. Start free.', role: 'offer', visual: { kind: 'card', title: 'Upload-Post', line: 'Start free, no card', url: 'upload-post.com' } },
  ],
  ...extra,
});
const oldRecord = (hook = 'h1') => ({
  hook,
  seconds: 28,
  shots: [[hook, 'presenter', 0, 4.25], ['b1', 'footage', 4.25, 3.75], ['b2', 'footage', 8, 3.5], ['b3', 'footage', 11.5, 8], ['b4', 'proof', 19.5, 4], ['b5', 'card', 23.5, 4.5]].map(([id, kind, start, seconds]) => ({ id, kind, start, seconds })),
});

test('the look at an ad of the old kind is asked in the very words it always was, so none already paid is paid again', () => {
  // The prompt names a look (watch.mjs prompt_key). Taken on 22 Dec 2026 from the code before filmed scenes existed: if
  // one of these fails, put the words back; never write the new value here.
  const footage = [{ name: 'demo.mp4', kind: 'video', seconds: 40, width: 1920, height: 1080, ready: true }];
  const sha = (raw, hook = 'h1') => {
    const { plan } = normalizePlan(raw, footage);
    return createHash('sha256').update(watch.watchPrompt(plan, watch.timelineOf(plan, oldRecord(hook)))).digest('hex').slice(0, 20);
  };
  const [opening] = oldPlan().hooks;
  assert.equal(sha(oldPlan()), 'b60f5d297c2ba4c00769');
  assert.equal(sha(oldPlan({ hooks: [{ ...opening, lead: 'b3' }] })), '662c16f123a35f4aa74d');
  assert.equal(sha(oldPlan({ hooks: [opening, { id: 'h2', say: 'Your best post, with real numbers.', show: 'Your best post', over: 'b3' }] }), 'h2'), '1f2e4dda795c5ead8a56');
});

test('a look at a filmed scene asks what a camera model gets wrong, and never says what is said', () => {
  const plan = film();
  const timeline = watch.timelineOf(plan, FILM_RECORD);
  assert.deepEqual(timeline.segments.map(({ id, kind, hook, start, end }) => [id, kind, hook, start, Math.round(end * 100) / 100]), [['l1', 'scene', true, 0, 1.55], ['l2', 'scene', false, 1.55, 3.3], ['l3', 'scene', false, 3.3, 6.4], ['end', 'closing', false, 6.4, 8.4]]);
  const prompt = watch.watchPrompt(plan, timeline);
  assert.ok(prompt.includes('\n- 0 to 1.6: the opening, somebody in the scene talks, seen or only heard\n- 1.6 to 3.3: line 2, somebody'));
  assert.ok(prompt.includes('\n- 6.4 to 8.4: the end, a closing card\n'));
  assert.deepEqual(
    [...prompt.matchAll(/^"([a-z0-9_]+)":/gm)].map((match) => match[1]),
    ['first_spoken_sentence', 'last_spoken_sentence', 'first_second', 'what_is_offered', 'person_changes', 'body_wrong', 'letters_wrong', 'voice_machine', 'dead_air', 'text_cut', 'second_i_would_scroll', 'second_i_would_scroll_why']
  );
  for (const word of ['Slotly', 'phone', 'hour', 'barber', 'Less', 'Start free']) assert.ok(!prompt.includes(word), word);
  assert.doesNotMatch(prompt, /lip|score|music|\u2014/i);

  const answer = (first, last, extra = {}) => watch.readWatch(JSON.stringify({ first_spoken_sentence: first, last_spoken_sentence: last, ...extra }), { plan, timeline });
  // The last sentence is the last line's, not the first line of the film; the product's name has to come back whole.
  const good = answer('Your phone never rings.', 'They pick an hour and I cut.', { what_is_offered: 'A page where customers book a haircut.', body_wrong: { answer: 'yes', at: 4, evidence: 'Six fingers on the left hand.' } });
  assert.equal(good.said_right, true);
  assert.deepEqual(good.problems, [{ at: 4, shot: 'l3', what: 'Something in the picture could not be real. Six fingers on the left hand.' }]);
  assert.equal(good.answers.find((item) => item.id === 'what_is_offered').evidence, 'A page where customers book a haircut.');
  assert.deepEqual(answer('Your phone never rings.', 'Start free.').problems, [{ at: 3.3, shot: 'l3', what: 'The last words were heard as “Start free”. The script says “They pick an hour and I cut”.' }]);
  const named = { ...timeline, segments: timeline.segments.slice(0, 2) };
  const heard = (last) => watch.readWatch(JSON.stringify({ first_spoken_sentence: 'Your phone never rings.', last_spoken_sentence: last }), { plan, timeline: named }).said_right;
  assert.deepEqual([heard('They book on Slotly.'), heard('They book on Slowly.')], [true, false]);
  // With no record of the cut, the script's own lines.
  assert.equal(watch.readWatch(JSON.stringify({ first_spoken_sentence: 'Your phone never rings.', last_spoken_sentence: 'They pick an hour and I cut.' }), { plan }).said_right, true);
});

test('an opinion on filmed scenes has scores of its own and never asks for a recording; an old one keeps its shape', () => {
  const written = { versions: [{ hook: 'quiet-phone', scores: { stop: 12, acting: 7, clear: 0, ending: 6, overall: 6, stops_the_scroll: 9 } }], for_the_planner: ['quiet-phone, free: cut second 3.'], to_record: ['The booking page.'] };
  const read = judge.normalizeJudge({ ...written, kind: 'acted' });
  assert.deepEqual(read.versions[0].scores, { stop: 10, acting: 7, clear: 1, ending: 6, overall: 6 });
  assert.deepEqual([read.to_record, read.for_the_planner], [[], ['quiet-phone, free: cut second 3.']]);
  // The same words about an ad of the old kind.
  const old = judge.normalizeJudge(written);
  assert.deepEqual([old.versions[0].scores, old.to_record], [{ stops_the_scroll: 9, overall: 6 }, ['The booking page.']]);
  assert.deepEqual(judge.JUDGE_SCORES.map(([key]) => key), ['stops_the_scroll', 'promise_by_second_8', 'result_shown', 'proof', 'call_to_action', 'presenter', 'lip_sync', 'legibility', 'sound', 'overall']);
});

test('the whole mark is worked out here, and what is wrong is told apart from what is only better', () => {
  const written = { kind: 'acted', versions: [{ hook: 'quiet-phone', scores: { stop: 9, acting: 8, clear: 7, ending: 6, overall: 2 } }, { hook: 'dinner', scores: { stop: 9, acting: 8, clear: 8, ending: 8 } }], best: 'dinner', ranking: ['dinner', 'quiet-phone'], pairs: [{ a: 'dinner', b: 'quiet-phone', keeps: 'dinner', why: 'She answers sooner.' }], ran: { hook: 'dinner', name: 'Dinner' }, must_fix: ['quiet-phone, free: end at 15.8.', 7], for_the_planner: ['quiet-phone, free: a shorter button.'] };
  const read = judge.normalizeJudge(written);
  assert.deepEqual(read.versions.map((version) => version.scores.overall), [7.5, 8.3], 'the average, whatever the judge wrote; none has to be written');
  assert.deepEqual([read.must_fix, read.for_the_planner, read.ran], [['quiet-phone, free: end at 15.8.'], ['quiet-phone, free: a shorter button.'], { hook: 'dinner', name: 'Dinner' }]);
  // An opinion from before there was such a list holds nothing back, and an ad of the old kind has no such fields.
  assert.deepEqual([judge.normalizeJudge({ ...written, must_fix: undefined, ran: undefined }).must_fix, judge.normalizeJudge({ ...written, ran: { hook: 'gone' } }).ran], [[], null]);
  assert.ok(!('must_fix' in judge.normalizeJudge({ ...written, kind: undefined, versions: [{ hook: 'h1', scores: { overall: 4 } }] })));
  assert.deepEqual(judge.heardLines([{ text: 'Then', from: 0, to: 0.2 }, { text: 'who?', from: 0.25, to: 0.5 }, { text: 'Me.', from: 0.6, to: 0.8 }, { text: 'I', from: 1.9, to: 2 }, { text: 'did', from: 2.6, to: 2.8 }]), [{ from: 0, to: 0.5, says: 'Then who?' }, { from: 0.6, to: 0.8, says: 'Me.' }, { from: 1.9, to: 2, says: 'I' }, { from: 2.6, to: 2.8, says: 'did' }]);
  assert.equal(judge.heardLines(null), null);
});

test('the judge of filmed scenes gets instructions of its own, and the judge of an old plan the ones it had', () => {
  const prompt = (options = {}) => tasks.renderPrompt('judge-creatives', { inputs: readInputs(), workspace: readWorkspace(), today: '2026-12-22', ...options });
  writeJson(creative('plan.json'), filmPlan());
  for (const text of [prompt(), prompt({ hears: true })]) {
    assert.ok(!/\{\{\w+\}\}/.test(text), 'an unfilled placeholder');
    assert.ok(!text.includes('\u2014'), 'a long dash');
    for (const part of ['short scene with people in it', '`acting`: do they look and sound', 'Prefer what is free whenever it would do', 'never ask for a recording', 'for each second of film', '`to_record` is always an empty list', '`must_fix` is for what would waste the money, and it is nearly always empty', 'There is no score for the whole']) assert.ok(text.includes(part), part);
    assert.doesNotMatch(text, /`presenter`|`result_shown`|"h1"/);
  }
  assert.match(prompt({ hears: true }), /counts in `acting`/);
  assert.doesNotMatch(prompt({ hears: true }), /the score `sound`/);
  // Its example is an opinion that can be read, with every score there is.
  const example = JSON.parse(/## Output: `creative\/judge\.json`\n\n```json\n([\s\S]*?)\n```/.exec(prompt())[1]);
  assert.deepEqual(Object.keys(judge.normalizeJudge(example).versions[0].scores), judge.FILM_SCORES.map(([key]) => key));

  writeJson(creative('plan.json'), oldPlan());
  assert.match(prompt(), /`presenter`: does the person read as a real person/);
  assert.match(prompt({ hears: true }), /Give it the score `sound`/);
});

test('a finished film is laid out for a brain that cannot play it: its seconds, the people close up, who says what and when', { skip: tools?.ok ? false : 'ffmpeg is not installed' }, async () => {
  writeJson(creative('plan.json'), filmPlan());
  const { plan } = studio.readPlan();
  // A take as the filming leaves it, already paid for: 8 s with a sound where each line is said, and its words heard.
  const take = creative('assets', `take-${takeKey(plan, plan.hooks[0])}.mp4`);
  mkdirSync(creative('assets'), { recursive: true });
  const spoken = [[0, 1.5], [1.6, 3.2], [3.3, 5.2]];
  const talks = spoken.map(([from, to]) => `between(t,${from},${to})`).join('+');
  execFileSync(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=720x1280:rate=24:duration=8', '-f', 'lavfi', '-i', `aevalsrc='0.4*sin(2*PI*220*t)*(${talks})':s=48000:d=8`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', take]);
  const heard = plan.hooks[0].lines.flatMap((line, at) => {
    const words = line.say.split(' ');
    const [from, to] = spoken[at];
    return words.map((text, index) => ({ text: text.replace('Slotly.', 'slotley'), from: from + ((to - from) * index) / words.length, to: from + ((to - from) * (index + 1)) / words.length }));
  });
  writeJson(take.replace('.mp4', '.json'), { hook: 'quiet-phone', heard });
  const made = await studio.produce({ cap: 0, connect: async () => { throw new Error('fal must not be opened for a film on disk.'); } });
  assert.equal(made.spent_usd, 0);
  const [video] = studio.madeVideos();
  assert.equal(video.current, true);

  writeJson(creative('watch', 'quiet-phone.json'), { readable: true, version_hash: video.version_hash, heard: { first: 'Your phone never rings.', last: null }, said_right: null, problems: [], answers: [{ id: 'what_is_offered', evidence: 'A booking page.' }] });
  assert.equal(await judge.prepareJudging('default', { sound: true }), 1);
  const index = readJson(creative('judge', 'index.json'));
  assert.deepEqual([index.kind, index.given], ['acted', { checks: ['quiet-phone'], watch: ['quiet-phone'], sound: ['quiet-phone'] }]);
  const [shown] = index.versions;
  assert.deepEqual([shown.hook, shown.version_hash, shown.name, shown.seconds], ['quiet-phone', video.version_hash, 'The quiet phone', video.seconds]);
  // Who says each line, whether they are seen, and when, in the finished video's seconds: a silence after the last line is not the line.
  assert.deepEqual(shown.said.map((line) => [line.who, line.on_camera, line.says]), [['Friend', false, 'Your phone never rings.'], ['The barber', true, 'They book on Slotly.'], ['The barber', true, 'They pick an hour and I cut.']]);
  assert.match(shown.said[1].sounds_like, /slotley/);
  const end = video.shots.at(-1);
  assert.ok(shown.said.every((line, at) => line.to > line.from && (!at || line.from >= shown.said[at - 1].to)));
  assert.ok(shown.said[2].to < end.start - 1, `${shown.said[2].to} is where the voice stops, not where the picture does (${end.start})`);
  assert.deepEqual([shown.cards.title, shown.cards.items.length, shown.cards.items[0].title], ['Slotly', 1, 'Pick an hour']);
  assert.ok(shown.cards.items[0].at > shown.said[2].from - 0.1 && shown.cards.items[0].at < shown.said[2].to);
  assert.deepEqual([shown.closing.title, shown.closing.second, shown.closing.button, shown.closing.url, shown.closing.from], ['Less phone.', 'More hair.', 'Start free', 'slotly.example', Math.round(end.start * 10) / 10]);
  assert.equal(shown.heard.offered, 'A booking page.');
  assert.ok(shown.check.measures.seconds > 0);

  // Every picture it names is there and nothing else, and the close ones cover the scene and stop at the closing card.
  const images = [shown.frames, shown.lines, ...shown.close.map((part) => part.image), shown.sound].map((path) => path.replace('creative/judge/', ''));
  assert.deepEqual(readdirSync(creative('judge')).sort(), [...images, 'index.json'].sort());
  assert.deepEqual([shown.close[0].from, shown.close.at(-1).to], [0, Math.round(end.start * 10) / 10]);
  for (let at = 1; at < shown.close.length; at += 1) assert.equal(shown.close[at].from, shown.close[at - 1].to);
  const first = await probe(creative('judge', images[2]));
  assert.deepEqual([first.width, first.height], [1900, 1608], 'five frames across, four rows, each wide enough to see a face');

  const lines = await probe(creative('judge', images[1]));
  assert.deepEqual([lines.width, lines.height], [1410, 836], 'one whole picture for each of the three lines');

  // Without the take there is still something to judge: the times of the cut, and no guess of when the cards come in.
  rmSync(take);
  writeJson(take.replace('.mp4', '.json'), { hook: 'quiet-phone', url: 'https://files.test/take.mp4' });
  await judge.prepareJudging('default');
  const [bare] = readJson(creative('judge', 'index.json')).versions;
  assert.deepEqual([bare.said.length, bare.said[0].sounds_like, bare.cards, bare.sound], [3, undefined, { title: 'Slotly', items: [{ title: 'Pick an hour', line: 'Day or night' }] }, undefined]);

  // The reviser cuts by the film's own seconds, and what it reads of the video is in the video's: it is told which is which.
  const { renderPrompt } = await import('../server/tasks.mjs');
  const told = renderPrompt('revise-creatives', { inputs: {}, workspace: null, options: { message: { text: 'Shorter.', hook: null, reaction: null } } });
  const [opens, closes] = [video.pieces[0], video.pieces.at(-1)];
  assert.ok(told.includes(`Its seconds in the film, for \`cuts\`: ${opens.at} to ${Math.round((opens.at + opens.to - opens.from) * 100) / 100} of the video is ${opens.from} to ${opens.to} of the film`), told.match(/Its seconds.*/)?.[0]);
  assert.ok(closes.at + closes.to - closes.from <= end.start + 0.1, 'and the closing card is no part of the film');

  // What the brain writes is sealed with the video it saw, as an opinion on films whatever it says of itself.
  writeJson(creative('judge.json'), { versions: [{ hook: 'quiet-phone', scores: { overall: 5, stop: 4, proof: 9 }, problems: ['At second 6 nobody talks. Free to fix.'] }], for_the_planner: ['quiet-phone, free: leave out second 6.'], to_record: ['The booking page.'] });
  judge.checkJudge();
  assert.deepEqual([readJson(creative('judge.json')).kind, readJson(creative('judge.json')).to_record], ['acted', []]);
  const state = judge.judgeState();
  assert.deepEqual(state.scores.map((score) => score.key), ['stop', 'acting', 'clear', 'ending', 'overall']);
  assert.deepEqual([state.versions[0].scores, state.for_the_planner, state.to_record, state.waiting], [{ stop: 4, overall: 5 }, ['quiet-phone, free: leave out second 6.'], [], 0]);
  assert.equal(fetches, 0);
});

test('the owner’s best ad is laid out beside the new ones without a word on how it did, and is never one to change', { skip: tools?.ok ? false : 'ffmpeg is not installed' }, async () => {
  const [video] = studio.madeVideos();
  // An ad made outside OpenAdStudio, of another size, that ran and brings signups for least.
  const launch = join(studio.creativeDir(), '..', 'launch');
  mkdirSync(join(launch, 'videos'), { recursive: true });
  execFileSync(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=720x1280:rate=24:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=200:sample_rate=48000:duration=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(launch, 'videos', 'dinner.mp4')]);
  writeFileSync(join(launch, 'videos', 'dinner.jpg'), 'a picture');
  writeJson(join(launch, 'launch.json'), { version: 1, id: 'abc123', status: 'live', settings: { hooks: ['dinner'], daily_budget: 20, days: 2 }, videos: { dinner: 'own:1' }, ads: { dinner: { id: 'ad-1', name: 'Dinner', label: 'Dinner', kept: true, own_video: true } }, posts: {} });
  writeJson(join(launch, '..', 'results', 'latest.json'), { version: 1, launch_id: 'abc123', fetched_at: '2026-12-22T10:00:00Z', currency: 'EUR', rows: [{ hook: 'dinner', label: 'Dinner', say: 'Then who?', impressions: 5000, clicks: 90, spend: 40, signups: 12, signups_tiktok: 12, signups_by: 'tiktok', cost_per_signup: 3.33, ctr: 0.018, hold_2s: 0.2, hold_6s: 0.1 }], totals: {}, verdict: { state: 'early' } });
  assert.equal(await judge.prepareJudging('default', { sound: true }), 1, 'one video to judge, whatever is laid out beside it');
  const index = readJson(creative('judge', 'index.json'));
  assert.deepEqual(index.versions.map((version) => [version.hook, version.changes]), [['dinner', false], ['quiet-phone', undefined]]);
  const [beside] = index.versions;
  assert.doesNotMatch(JSON.stringify(index), /signup|3\.33|works|best/i, 'nothing says which of them is known to work');
  for (const image of [beside.frames, ...beside.close.map((part) => part.image), beside.sound]) assert.ok(existsSync(join(studio.creativeDir(), '..', image)), image);
  const close = await probe(join(studio.creativeDir(), '..', beside.close[0].image));
  assert.deepEqual([close.width, close.height], [1900, 1608], 'the same pictures as of the new one, though its video is smaller');

  const scores = { stop: 9, acting: 8, clear: 8, ending: 8 };
  writeJson(creative('judge.json'), { versions: [{ hook: 'dinner', scores }, { hook: 'quiet-phone', scores: { ...scores, ending: 6 } }], ranking: ['dinner', 'quiet-phone'], best: 'dinner', pairs: [{ a: 'dinner', b: 'quiet-phone', keeps: 'dinner', why: 'Its last line turns.' }], must_fix: ['quiet-phone, free: end at 5.'], for_the_planner: [] });
  judge.checkJudge();
  const state = judge.judgeState();
  assert.deepEqual([state.versions.map((version) => version.hook), state.best, state.waiting], [['quiet-phone'], 'quiet-phone', 0], 'the page is told of the video that can be launched');
  assert.deepEqual(state.ran, { hook: 'dinner', name: 'Dinner', scores: { ...scores, overall: 8.3 }, why: [{ hook: 'quiet-phone', ahead: false, why: 'Its last line turns.' }] });
  assert.deepEqual([state.must_fix, state.pairs, state.last], [['quiet-phone, free: end at 5.'], [], null]);
  assert.deepEqual(judge.judgeNotes().versions.map((version) => version.hook), ['quiet-phone'], 'the planner is not asked to change an ad that runs');
  // Once the video changed, the last word is about it and never about the ad beside it.
  const raw = readJson(creative('plan.json'));
  raw.hooks[0].end = { title: 'Another end.' };
  writeJson(creative('plan.json'), raw);
  assert.deepEqual([judge.judgeState().last.hook, judge.judgeState().ran, judge.judgeState().must_fix], ['quiet-phone', null, []]);
  writeJson(creative('plan.json'), filmPlan());
  for (const name of ['launch', 'results']) rmSync(join(studio.creativeDir(), '..', name), { recursive: true, force: true });
  rmSync(creative('judge.json'));
  assert.ok(video && !fetches);
});

test('the last opinion of an old ad asks nothing of a new plan of films', () => {
  rmSync(creative('out'), { recursive: true, force: true });
  writeJson(creative('plan.json'), filmPlan());
  writeJson(creative('judge.json'), { versions: [{ hook: 'h1', version_hash: 'gone', scores: { overall: 4, result_shown: 2 } }], to_record: ['The product at work.'], for_the_planner: ['Open on the number.'] });
  assert.deepEqual(judge.judgeState().last, { hook: 'h1', score: 4, shown: null, to_record: [] });
  assert.equal(judge.judgeNotes().to_record.length, 1, 'the planner still reads that opinion as it was written');
  writeJson(creative('plan.json'), oldPlan());
  assert.deepEqual(judge.judgeState().last, { hook: 'h1', score: 4, shown: 2, to_record: ['The product at work.'] });
  assert.ok(!existsSync(creative('out')));
});

test('a scene the owner left out is not judged, waited for or asked about', async () => {
  const raw = filmPlan();
  const [scene] = raw.hooks;
  raw.hooks = [scene, { ...scene, id: 'garage', name: 'The garage' }];
  writeJson(creative('plan.json'), raw);
  mkdirSync(creative('out'), { recursive: true });
  const { plan } = studio.readPlan();
  for (const hook of plan.hooks) {
    writeFileSync(creative('out', `${hook.id}.mp4`), 'a film');
    writeJson(creative('out', `${hook.id}.json`), { kind: 'acted', hook: hook.id, say: hook.say, show: hook.show, seconds: 8, plan_hash: studio.planHash(plan), version_hash: studio.versionHash(plan, hook.id), take: takeKey(plan, hook), made_at: '2026-12-22T10:00:00.000Z' });
  }
  const versions = plan.hooks.map((hook) => ({ hook: hook.id, version_hash: studio.versionHash(plan, hook.id), scores: { overall: hook.id === 'garage' ? 9 : 5 } }));
  writeJson(creative('judge.json'), { kind: 'acted', generated_at: '2026-12-22T11:00:00.000Z', versions, best: 'garage', ranking: ['garage', 'quiet-phone'], pairs: [], for_the_planner: ['quiet-phone, free: cut second 3.', '`garage`, film it again: she looks away.', 'Keep both cards longer.'] });
  const all = judge.judgeState();
  assert.deepEqual([all.versions.map((one) => one.hook), all.best, all.waiting, all.for_the_planner.length], [['quiet-phone', 'garage'], 'garage', 0, 3]);
  raw.hooks[1].off = true;
  writeJson(creative('plan.json'), raw);
  const now = judge.judgeState();
  assert.deepEqual([now.versions.map((one) => one.hook), now.best, now.ranking, now.waiting], [['quiet-phone'], null, ['quiet-phone'], 0]);
  assert.deepEqual(now.for_the_planner, ['quiet-phone, free: cut second 3.', 'Keep both cards longer.'], 'what it asks of the one left out is nobody’s to do');
  // Its score is not said of the one that stays, once that one changed and waits to be judged again.
  raw.hooks[0].end = { title: 'Another end.' };
  writeJson(creative('plan.json'), raw);
  assert.deepEqual(judge.judgeState().last, { hook: 'quiet-phone', score: 5, shown: null, to_record: [] });
  // With every filmed scene out there is nothing to judge, and it is said so before a brain is started.
  raw.hooks[0].off = true;
  writeJson(creative('plan.json'), raw);
  await assert.rejects(judge.prepareJudging(), /no videos of this plan to judge/);
  for (const name of ['out', 'judge.json', 'plan.json']) rmSync(creative(name), { recursive: true, force: true });
});

test('the page tells what is free from what needs filming again, and names the scene each is about', async () => {
  // The panel's module reads the page as it loads: the least of one, enough to load it here.
  globalThis.document ??= { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} } };
  globalThis.window ??= { addEventListener() {}, scrollTo() {}, location: { hash: '' } };
  globalThis.localStorage ??= { getItem: () => null, setItem() {} };
  globalThis.location ??= { hash: '' };
  const { asksOf } = await import('../web/core.js');
  const asked = asksOf(['quiet-phone, free: leave out second 6.2 to 7.1, where nobody talks.', '`dinner`, film it again: open on her line, with her face up.', 'Keep the last card longer.']);
  assert.deepEqual(asked.map(({ hook, paid, what }) => [hook, paid, what]), [
    ['quiet-phone', false, 'Leave out second 6.2 to 7.1, where nobody talks.'],
    ['dinner', true, 'Open on her line, with her face up.'],
    [null, false, 'Keep the last card longer.'],
  ]);
  assert.equal(asked[1].raw, '`dinner`, film it again: open on her line, with her face up.', 'sent to the chat as it was written');
  assert.deepEqual(asksOf(undefined), []);
});
