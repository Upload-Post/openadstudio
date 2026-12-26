import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CANVAS,
  LIPSYNC,
  LOOK,
  SAFE,
  LIPSYNC_USD_PER_SECOND,
  MODELS,
  MUSIC,
  PACE,
  buildAss,
  buildTimeline,
  estimateCost,
  evenWords,
  firstJobs,
  jobKey,
  lipsyncSeconds,
  normalizePlan,
  paced,
  presenterLines,
  resolveModel,
  setLines,
  shotSeconds,
  textWidth,
  wordTimes,
} from '../server/creative.mjs';
import { normalizeAd, normalizeCompetitor, normalizePatterns } from '../server/workspace.mjs';

const footage = [
  { name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true },
  { name: 'logo.png', kind: 'image', seconds: 0, width: 512, height: 512, ready: true },
];

const raw = () => ({
  test: { pattern_id: 'Problem First!', statement: 'Open on the problem', metric: 'Cost per signup' },
  language: 'en',
  voice: { name: 'Liam' },
  presenter: { look: 'A woman in her thirties at a desk.' },
  hooks: [
    { id: 'h1', say: 'Your agent wrote the post. Watch it publish.', show: 'Watch it publish' },
    { id: 'h1', say: 'One prompt. Three networks.', show: 'One prompt' },
  ],
  beats: [
    { say: 'Paste one link.', show: 'Step 1', visual: { kind: 'footage', file: 'demo.mp4', from: 4, to: 99, focus: { x: 0.9, y: -1, w: 0.5, h: 0.05 } } },
    { say: 'Then ask.', visual: { kind: 'image', prompt: 'Hands on a keyboard' } },
    { say: 'Start free.', visual: { kind: 'card', title: 'Acme', line: 'Free plan', url: 'acme.com', logo: 'logo.png' } },
  ],
  caption: 'Try it.',
  landing_url: 'javascript:alert(1)',
  call_to_action: 'DROP TABLE',
});

const takes = (plan) => Object.fromEntries([...plan.hooks, ...plan.beats].map((line) => [line.id, { seconds: 2, words: evenWords(line.say, 2) }]));

test('a plan is coerced to a known shape', () => {
  const { plan, problems } = normalizePlan(raw(), footage);
  assert.deepEqual(problems, []);
  assert.equal(plan.test.pattern_id, 'problem-first');
  assert.deepEqual(plan.hooks.map((hook) => hook.id), ['h1', 'h2-1'], 'two openings never share a name');
  assert.deepEqual(plan.hook_visual, { kind: 'presenter' });
  assert.equal(plan.landing_url, null, 'only a web address is kept');
  assert.equal(plan.call_to_action, 'LEARN_MORE');
  const shot = plan.beats[0].visual;
  assert.equal(shot.to, 30, 'a range ends where the file ends');
  assert.ok(shot.focus.x + shot.focus.w <= 1 && shot.focus.y >= 0 && shot.focus.h >= 0.15, 'the focus stays inside the frame');
  assert.equal(plan.beats[2].visual.logo, 'logo.png');
  assert.equal(plan.words, 8 + 3 + 2 + 2, 'the longest opening plus every shot');
  // The length is what the cut will last: every shot at the pace of the cut, with the pause around it.
  assert.equal(plan.seconds, Math.round(shotSeconds(plan.hooks[0].say, 'presenter') + shotSeconds('Paste one link.') + shotSeconds('Then ask.') + shotSeconds('Start free.', 'card')));
  assert.ok(plan.seconds >= 9 && plan.seconds <= 12);
});

test('music is on unless the plan or the user says no', () => {
  assert.match(normalizePlan(raw(), footage).plan.music.prompt, /instrumental/i, 'a plan that says nothing gets the usual bed');
  assert.equal(normalizePlan({ ...raw(), music: { prompt: 'Soft house, 118 BPM.' } }, footage).plan.music.prompt, 'Soft house, 118 BPM.');
  assert.equal(normalizePlan({ ...raw(), music: null }, footage).plan.music, null);
  assert.equal(normalizePlan({ ...raw(), music: { prompt: 'Soft house.', off: true } }, footage).plan.music, null, 'switched off by the user, the description kept');
  const silent = normalizePlan({ ...raw(), music: null }, footage).plan;
  assert.ok(!firstJobs(silent).some((job) => job.kind === 'music'));
  const job = firstJobs(normalizePlan(raw(), footage).plan).find((item) => item.kind === 'music');
  assert.equal(job.endpoint, MODELS.music);
  assert.equal(job.input.force_instrumental, true);
  assert.equal(job.input.music_length_ms, MUSIC.seconds * 1000);
});

test('the cut plays a take a little faster than it was recorded', () => {
  const take = { seconds: 2.2, words: [{ text: 'Hi', start: 0.11, end: 0.44 }, { text: 'there.', start: 0.55, end: 1.1 }] };
  const fast = paced(take);
  assert.ok(PACE > 1 && PACE <= 1.2, 'faster, never a different voice');
  assert.equal(fast.seconds, 2.2 / PACE);
  assert.deepEqual(fast.words.map((word) => word.text), ['Hi', 'there.']);
  assert.ok(Math.abs(fast.words[1].end - 1.1 / PACE) < 1e-9);
  assert.equal(take.words[1].end, 1.1, 'the take itself is left as recorded');
});

test('what stops a plan from being made is said in words', () => {
  const broken = raw();
  broken.presenter = null;
  broken.hook_visual = { kind: 'presenter' };
  broken.beats[0].visual.file = 'missing.mp4';
  broken.beats[1] = { visual: { kind: 'image', prompt: 'A desk' } };
  const { problems } = normalizePlan(broken, footage);
  assert.ok(problems.some((problem) => problem.includes('describes none')));
  assert.ok(problems.some((problem) => problem.includes('missing.mp4')));
  assert.ok(problems.some((problem) => problem.includes('nothing to say')));
  assert.equal(normalizePlan(null), null);
  assert.ok(normalizePlan({}, footage).problems.length >= 2);
  const long = raw();
  // One line is cut at a length nobody could say in a shot; a script goes over when several lines are long.
  for (const beat of long.beats) beat.say = Array.from({ length: 50 }, () => 'word').join(' ');
  assert.ok(normalizePlan(long, footage).problems.some((problem) => problem.includes('words')));
});

test('the same input always gets the same key, so nothing is paid for twice', () => {
  assert.equal(jobKey('a', { x: 1, y: [2, { b: 1, a: 2 }] }), jobKey('a', { y: [2, { a: 2, b: 1 }], x: 1 }));
  assert.notEqual(jobKey('a', { x: 1 }), jobKey('a', { x: 2 }));
  assert.notEqual(jobKey('a', { x: 1 }), jobKey('b', { x: 1 }));
  const { plan } = normalizePlan(raw(), footage);
  const jobs = firstJobs(plan);
  assert.deepEqual(jobs.map((job) => job.kind), ['still', 'voice', 'voice', 'voice', 'voice', 'voice', 'image', 'music']);
  assert.equal(new Set(jobs.map((job) => job.key)).size, jobs.length);
  const changed = normalizePlan({ ...raw(), caption: 'Another caption.' }, footage).plan;
  assert.deepEqual(firstJobs(changed).map((job) => job.key), jobs.map((job) => job.key), 'a change that makes no new sound or picture makes no new job');
  assert.deepEqual(presenterLines(plan).map((line) => line.id), ['h1', 'h2-1']);
});

test('the estimate counts only what is still to make', () => {
  const { plan } = normalizePlan(raw(), footage);
  const prices = { [MODELS.voice]: { price: 0.1 }, [MODELS.lipsync]: { price: 0.05 } };
  const all = estimateCost(plan, { prices, imageCost: 0.1 });
  const label = (name) => all.lines.find((line) => line.label === name);
  assert.equal(label('Presenter still').usd, 0.1);
  assert.equal(label('Generated image').usd, 0.1);
  assert.equal(label('Voice takes').count, 5);
  // A plan saved before the music model could be chosen keeps Eleven Music, billed by every minute it starts: 36 s is $0.60.
  assert.equal(label('Music').usd, 0.6, 'priced by the started minute when fal has not said');
  // Two clips, each no shorter than five seconds, at the presenter model's own rate per second.
  assert.equal(all.presenter_seconds, 10);
  assert.equal(label('Presenter clips').usd, 10 * LIPSYNC_USD_PER_SECOND);
  assert.equal(all.usd, Math.round(all.lines.reduce((sum, line) => sum + line.usd, 0) * 100) / 100);

  const jobs = firstJobs(plan);
  const have = new Set(jobs.map((job) => job.key));
  const lipsyncKeys = { h1: 'k1', 'h2-1': 'k2' };
  const left = estimateCost(plan, { prices, have: new Set([...have, 'k1']), lipsyncKeys, takeSeconds: { 'h2-1': 6 } });
  assert.deepEqual(left.lines.map((line) => line.label), ['Presenter clip']);
  assert.equal(left.presenter_seconds, lipsyncSeconds(6));
  assert.equal(estimateCost(plan, { prices, have: new Set([...have, 'k1', 'k2']), lipsyncKeys }).usd, 0);
  assert.equal(lipsyncSeconds(1), LIPSYNC.minSeconds);
});

test('word times come from the alignment of the voice model', () => {
  const timed = wordTimes([
    { characters: ['H', 'i', ' ', 'y', 'o'], character_start_times_seconds: [0, 0.1, 0.2, 0.3, 0.4], character_end_times_seconds: [0.1, 0.2, 0.3, 0.4, 0.5] },
    { characters: ['u', '.'], character_start_times_seconds: [0.5, 0.6], character_end_times_seconds: [0.6, 0.7] },
  ]);
  assert.deepEqual(timed.map((word) => word.text), ['Hi', 'you.']);
  assert.equal(timed[1].start, 0.3);
  assert.equal(timed[1].end, 0.7);
  assert.deepEqual(wordTimes(null), []);
  const even = evenWords('one two three', 3);
  assert.equal(even.length, 3);
  assert.ok(even[2].end <= 3 && even[0].start === 0);
});

test('a cut is made of whole frames and every word lands inside its shot', () => {
  const { plan } = normalizePlan(raw(), footage);
  const timeline = buildTimeline(plan, 'h1', takes(plan));
  assert.equal(timeline.segments.length, 4);
  assert.equal(timeline.frames, timeline.segments.reduce((sum, segment) => sum + segment.frames, 0));
  assert.equal(timeline.seconds, timeline.frames / CANVAS.fps);
  for (const segment of timeline.segments) {
    assert.ok(Number.isInteger(segment.frames));
    assert.ok(segment.voice_at >= segment.start);
    for (const word of segment.words) assert.ok(word.start >= segment.start && word.end <= segment.end + 1e-9, `${segment.id} holds its words`);
  }
  const card = timeline.segments.at(-1);
  assert.equal(card.kind, 'card');
  assert.ok(card.frames >= 66, 'the closing card stays long enough to read');
  assert.throws(() => buildTimeline(plan, 'nope', takes(plan)));
  assert.throws(() => buildTimeline(plan, 'h1', {}), /No voice take/);
});

test('a line is set flush left, a few words a line, and a new line starts after a sentence', () => {
  const tokens = (text) => text.split(' ').map((word) => ({ text: word, start: null, key: false }));
  const em = LOOK.type.caption.em;
  const said = tokens('Paste one link, then ask. In plain English today.');
  const lines = setLines(said, { em, capTop: 410, pitch: LOOK.type.caption.pitch });
  assert.deepEqual(lines.map((line) => line.map(({ index }) => said[index].text).join(' ')), ['Paste one link,', 'then ask.', 'In plain', 'English today.'], 'a word is never left alone on its line');
  const long = tokens('Claude reads your real Instagram numbers and tells you which post did best of all of them');
  for (const [capTop, right] of [[410, LOOK.text.right], [900, LOOK.text.column]]) {
    const set = setLines(long, { em, capTop, pitch: LOOK.type.caption.pitch, perLine: 5 });
    assert.equal(set.flat().length, long.length);
    for (const line of set) {
      assert.ok(line.length <= 5);
      assert.equal(line[0].x, LOOK.text.left);
      // A line that reaches below the top of the buttons' column stops at the column.
      assert.ok(line.at(-1).x + line.at(-1).w <= right + 0.5);
      for (let at = 1; at < line.length; at += 1) assert.ok(Math.abs(line[at].x - (line[at - 1].x + line[at - 1].w + textWidth(' ', em)) ) < 0.01);
    }
  }
  assert.ok(LOOK.text.column <= SAFE.column.left && LOOK.text.right <= SAFE.right && LOOK.text.left >= SAFE.left);
});

test('everything written on a version is one subtitle script', () => {
  const { plan } = normalizePlan(raw(), footage);
  const timeline = buildTimeline(plan, 'h1', takes(plan));
  const ass = buildAss(timeline);
  assert.match(ass, /PlayResX: 1080\nPlayResY: 1920/);
  const lines = ass.split('\n').filter((line) => line.startsWith('Dialogue:'));
  // Each word said is its own event: it waits, clear, from the start of its page, and comes in when it is said.
  const said = lines.filter((line) => line.includes(',Caption,'));
  const spoken = timeline.segments.filter((segment) => segment.kind !== 'card').flatMap((segment) => segment.words);
  assert.ok(said.length >= spoken.length);
  assert.ok(said.some((line) => /\\alpha&HFF&\\t\(\d+,\d+,\\alpha&H00&\)\}link\.$/.test(line)));
  // A page shows its first word from its first frame, so a page turn never leaves the words blank.
  const pages = new Map();
  for (const line of said) pages.set(line.split(',')[1], [...(pages.get(line.split(',')[1]) ?? []), line]);
  assert.ok(pages.size >= 4);
  for (const page of pages.values()) assert.ok(page.some((line) => !line.includes('\\alpha&HFF&')), page[0]);
  // The opening shows its first word on its first frame.
  assert.match(said.find((line) => line.endsWith('}Your')), /^Dialogue: 6,0:00:00\.00,/);
  assert.doesNotMatch(said.find((line) => line.endsWith('}Your')), /\\alpha&HFF&/);
  assert.ok(lines.some((line) => line.includes(',Label,') && line.endsWith('}STEP 1')), 'a label is in capitals');
  assert.ok(lines.some((line) => line.includes(',CardTitle,') && line.includes('Acme')));
  assert.ok(lines.some((line) => line.includes(',CardUrl,') && line.includes('acme.com')));
  assert.ok(lines.some((line) => line.includes(',Notice,') && line.endsWith('}AI')), 'the AI line');
  // Text from the plan cannot smuggle in drawing commands.
  const sneaky = normalizePlan({ ...raw(), hooks: [{ id: 'h1', say: 'Hi {\\fs300}there.', show: '{\\fs300}Big\\N{\\p1}', over: 'b1' }] }, footage).plan;
  const drawn = buildAss(buildTimeline(sneaky, 'h1', takes(sneaky))).split('\n').filter((line) => line.startsWith('Dialogue:'));
  assert.ok(drawn.some((line) => line.includes(',Label,') && line.endsWith('}FS300BIGNP1')));
  assert.ok(drawn.every((line) => !line.includes('\\fs300')));
  assert.ok(drawn.filter((line) => line.includes('\\p1')).every((line) => line.includes(',Shape,')));
});

// ------------------------------------------------- the competitor ad it follows

const LINK = 'https://www.facebook.com/ads/library/?id=1705';

/** The library a plan is checked against: two ads of the plan's pattern, one of another, and who the owner studies. */
function library() {
  const ad = (id, more) => normalizeAd({ id, advertiser: 'Rival', source: 'meta_ad_library', source_url: `https://www.facebook.com/ads/library/?id=${id}`, winner_signal: { level: 'medium' }, still_active: true, ...more }, id);
  return {
    ads: [
      ad('rival-02', { days_running: 13, hook: { text: 'Stop copying your drafts by hand.' }, structure: [{ beat: 'hook', description: 'A complaint' }] }),
      ad('rival-05', {
        source_url: LINK,
        days_running: 31,
        variants: 5,
        hook: { text: 'Your AI agent can now publish to 15 platforms, not just draft.' },
        on_screen_text: ['Stop copy-pasting drafts into every app, every single day.', 'Get your API key'],
        structure: [
          { beat: 'hook', description: 'Names the moment the agent stops' },
          { beat: 'problem', description: 'The draft still has to be posted by hand' },
          { beat: 'solution', description: 'One request publishes it' },
          { beat: 'cta', description: 'Start free' },
        ],
      }),
      ad('other-01', { days_running: 60, hook: { text: 'Skip the approvals.' } }),
    ],
    patterns: normalizePatterns({
      patterns: [
        { id: 'problem-first', name: 'Problem first', seen_in: ['rival-02', 'rival-05'] },
        { id: 'skip-the-approvals', name: 'Skip the approvals', seen_in: ['other-01'] },
        { id: 'seen-nowhere', name: 'Seen nowhere', seen_in: [] },
      ],
      hypotheses: [],
    }),
    competitors: [normalizeCompetitor({ name: 'Rival', url: 'https://rival.example', status: 'confirmed' }), normalizeCompetitor({ name: 'Watch', url: 'https://watch.example', status: 'proposed' })],
  };
}

const reference = (more = {}) => ({
  ad_id: 'rival-05',
  source_url: LINK,
  keep: 'The moment the agent stops, then one request that finishes the job.',
  change: 'A recording of the real product instead of a still image.',
  steps: [{ ours: ['opening'], note: null }, { ours: [1], note: 'Shown, not told' }, { ours: [1, 2] }, { ours: [3], note: null }],
  ...more,
});

test('which ad a plan follows is kept beside the plan, in a known shape', () => {
  const read = normalizePlan(
    {
      ...raw(),
      modelled_on: {
        ad_id: 'Rival Meta 05!',
        source_url: 'https://example.com/ad?id=5',
        keep: 'k'.repeat(900),
        change: 'c'.repeat(900),
        steps: [{ ours: ['Opening', 'opening', 1, '2', 2, 9, 0, 1.5, 'hook', null, {}], note: 'n'.repeat(900) }, { ours: 'opening' }, null, ...Array.from({ length: 20 }, () => ({ ours: [3] }))],
        anything_else: 'dropped',
      },
    },
    footage
  );
  assert.deepEqual(Object.keys(read), ['plan', 'problems', 'notes', 'modelled_on']);
  assert.equal('modelled_on' in read.plan, false, 'never inside the plan: the videos are tied to a fingerprint of it');
  const on = read.modelled_on;
  assert.deepEqual(Object.keys(on), ['ad_id', 'source_url', 'keep', 'change', 'steps', 'not_in_plan']);
  assert.equal(on.ad_id, 'rival-meta-05');
  assert.equal(on.source_url, 'https://example.com/ad?id=5');
  assert.deepEqual([on.keep.length, on.change.length, on.steps[0].note.length], [240, 240, 140]);
  assert.equal(on.steps.length, 10, 'no more steps than an ad can have');
  assert.deepEqual(on.steps[0].ours, ['opening', 1, 2], 'only the opening or a shot the plan has, each once');
  assert.deepEqual(on.not_in_plan, ['9', '0', '1.5', 'hook', 'a value that is not text or a number', 'a value that is not text or a number']);
  assert.deepEqual(on.steps[1], { ours: [], note: null });
  assert.deepEqual(on.steps[2], { ours: [], note: null });
  assert.deepEqual(on.steps[3], { ours: [3], note: null });

  assert.equal(normalizePlan(raw(), footage).modelled_on, null);
  for (const nothing of [null, 'rival-05', ['rival-05'], {}, { ad_id: '   ' }, { source_url: LINK }]) assert.equal(normalizePlan({ ...raw(), modelled_on: nothing }, footage).modelled_on, null);
  assert.equal(normalizePlan({ ...raw(), modelled_on: { ad_id: 'rival-05', source_url: 'javascript:alert(1)' } }, footage).modelled_on.source_url, null, 'only a web address is kept');
  assert.deepEqual(normalizePlan({ ...raw(), modelled_on: { ad_id: 'rival-05' } }, footage).modelled_on, { ad_id: 'rival-05', source_url: null, keep: null, change: null, steps: [], not_in_plan: [] });
});

/** The plan of this file, written for the pattern the library knows, with the reference it names. */
const planned = (modelledOn, over = {}) => {
  const read = normalizePlan({ ...raw(), ...over, test: { pattern_id: 'problem-first' }, modelled_on: modelledOn }, footage);
  return [read.plan, read.modelled_on];
};

test('a plan that names an ad on file follows it, step against step', () => {
  const { model, warnings, problems } = resolveModel(...planned(reference()), library());
  assert.deepEqual(problems, []);
  assert.deepEqual(warnings, []);
  assert.deepEqual(model, {
    source: 'plan',
    ad_id: 'rival-05',
    keep: 'The moment the agent stops, then one request that finishes the job.',
    change: 'A recording of the real product instead of a still image.',
    steps: [
      { beat: 'hook', description: 'Names the moment the agent stops', ours: ['opening'], note: null },
      { beat: 'problem', description: 'The draft still has to be posted by hand', ours: [1], note: 'Shown, not told' },
      { beat: 'solution', description: 'One request publishes it', ours: [1, 2], note: null },
      { beat: 'cta', description: 'Start free', ours: [3], note: null },
    ],
    added: [],
  });
  // A shot of ours that no step of theirs is given is said to be added; a step with nothing against it is left out.
  const loose = resolveModel(...planned(reference({ steps: [{ ours: ['opening'] }, { ours: [] }, { ours: [2] }, { ours: [] }] })), library());
  assert.deepEqual(loose.model.steps.map((step) => step.ours), [['opening'], [], [2], []]);
  assert.deepEqual(loose.model.added, [1, 3]);
  assert.deepEqual(loose.warnings, []);
});

test('a reference that does not hold is said to the planner and never trusted', () => {
  const told = (modelledOn, lib = library()) => resolveModel(...planned(modelledOn), lib);
  const derived = { source: 'derived', ad_id: 'rival-05', keep: null, change: null, steps: null, added: [] };

  // No field: the strongest ad of the pattern, marked as worked out afterwards.
  const none = told(undefined);
  assert.deepEqual(none.model, derived);
  assert.deepEqual(none.warnings, ['This pattern has 2 ads on file and modelled_on is null. Follow one of them, the first if the footage can fill it: rival-05, rival-02.']);
  assert.deepEqual(none.problems, []);

  // An ad of another pattern: dropped, with the ids that would do.
  const other = told(reference({ ad_id: 'other-01', source_url: 'https://www.facebook.com/ads/library/?id=other-01' }));
  assert.deepEqual(other.model, derived);
  assert.match(other.warnings[0], /other-01, an ad that does not show the pattern problem-first\. The ads that show this pattern: rival-05, rival-02\./);

  // An id that is not on file, with a link nobody has: the ad it was written from is gone.
  const gone = told(reference({ ad_id: 'rival-99', source_url: 'https://www.facebook.com/ads/library/?id=99' }));
  assert.deepEqual(gone.model, { source: 'plan', gone: true, source_url: 'https://www.facebook.com/ads/library/?id=99' });
  assert.match(gone.warnings[0], /“rival-99” is not an ad on file\. The ads that show this pattern: rival-05, rival-02\./);
  // The same id typed wrong, with the link of an ad that is on file: nothing is gone, the planner is pointed at it.
  const typo = told(reference({ ad_id: 'rival-5' }));
  assert.deepEqual(typo.model, derived);
  assert.match(typo.warnings[0], /“rival-5” is not an ad on file\. Its link is the link of rival-05\./);
  // No link at all: nothing to show in its place.
  assert.deepEqual(told(reference({ ad_id: 'rival-99', source_url: null })).model, derived);

  // The right id with another link: a later search can give an old id to a new ad, so the pair has to match.
  const moved = told(reference({ source_url: 'https://www.facebook.com/ads/library/?id=1' }));
  assert.deepEqual(moved.model, { source: 'plan', gone: true, source_url: 'https://www.facebook.com/ads/library/?id=1' });
  assert.match(moved.warnings[0], /source_url is not the link of rival-05 on file/);

  // The right ad, described wrong: it is still followed, and the planner is told what to correct.
  const short = told(reference({ steps: [{ ours: ['opening'] }, { ours: [1, 2, 3, 7, 'intro'] }] }));
  assert.equal(short.model.source, 'plan');
  assert.deepEqual(short.model.steps.map((step) => step.ours), [['opening'], [1, 2, 3], [], []]);
  assert.deepEqual(short.warnings, [
    'modelled_on.steps names “7”, “intro”, which is not a shot of this plan. Use "opening" or a number from 1 to 3.',
    'modelled_on.steps has 2 entries; rival-05 has 4 steps. Give one entry for each step of theirs, in their order.',
  ]);

  // A pattern nobody was seen using, or one that is not on file: nothing to put beside ours, and nothing to warn about.
  const lonely = resolveModel(normalizePlan({ ...raw(), test: { pattern_id: 'seen-nowhere' } }, footage).plan, null, library());
  assert.deepEqual(lonely, { model: null, warnings: [], problems: [] });
  assert.deepEqual(resolveModel(normalizePlan({ ...raw(), test: { pattern_id: 'not-on-file' } }, footage).plan, null, library()), { model: null, warnings: [], problems: [] });
  assert.deepEqual(resolveModel(normalizePlan(raw(), footage).plan, null), { model: null, warnings: [], problems: [] }, 'with no research at all');
});

test('six of their words in a row stop the plan; a competitor\'s name only warns', () => {
  const lib = library();
  // Their line, with other capitals and punctuation, as one of our openings, a title and the caption.
  const copied = resolveModel(
    ...planned(reference(), {
      hooks: [{ id: 'h1', say: 'Your AI agent can now publish, to 15 platforms!', show: 'STOP copy pasting drafts into every app' }],
      caption: 'Stop copying your drafts — by hand. Try it.',
    }),
    lib
  );
  assert.deepEqual(copied.problems, [
    'Opening 1 repeats six words in a row from their ad rival-05: “your ai agent can now publish”. Say it in your own words.',
    'The headline of opening 1 repeats six words in a row from their ad rival-05: “stop copy pasting drafts into every”. Say it in your own words.',
    'The caption repeats six words in a row from their ad rival-02: “stop copying your drafts by hand”. Say it in your own words.',
  ]);
  assert.equal(copied.model.source, 'plan', 'the tile is still drawn: the plan is refused, not the reference');

  // Five words in a row are a phrase anyone could say; and an ad of another pattern is not what this plan follows.
  const five = resolveModel(...planned(reference(), { caption: 'Your AI agent can now post. Skip the approvals.' }), lib);
  assert.deepEqual(five.problems, []);

  // The check does not wait for a reference: a plan that names no ad is compared with every ad of its pattern.
  assert.equal(resolveModel(...planned(null, { caption: 'Your AI agent can now publish to 15 platforms.' }), lib).problems.length, 1);

  // A competitor the owner studies, named in a line of ours: a warning, never a problem. One only proposed is nobody yet.
  const named = resolveModel(...planned(reference(), { caption: 'Better than rival. Watch it publish.' }), lib);
  assert.deepEqual(named.problems, []);
  assert.deepEqual(named.warnings, ['Rival, a competitor you study, is named in the caption. Say it without their name.']);
  assert.deepEqual(resolveModel(...planned(reference(), { caption: 'No rivalry here.' }), lib).warnings, [], 'a word that only contains the name is not the name');
});
