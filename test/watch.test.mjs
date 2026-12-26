// The judge that sees and hears: what it is asked, how its answers are read, and how a version is sent to it.
// Nothing here calls fal or needs ffmpeg: fal is a stand-in client and ffmpeg a stand-in script.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-watch-test-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
// Stands in for ffmpeg and ffprobe: answers what videoTools asks, writes down every other call and writes its output.
const fakeTool = join(dir, 'ffmpeg');
writeFileSync(
  fakeTool,
  [
    '#!/bin/sh',
    'case " $* " in',
    '  *" -version "*) echo "ffmpeg version 7.1-test"; exit 0 ;;',
    '  *" -filters "*) echo " .. ass               V->V       Render ASS subtitles onto input video using the libass library."; exit 0 ;;',
    'esac',
    'for arg; do last="$arg"; done',
    'printf \'%s\\n\' "$@" -- >> "$OPENADSTUDIO_TEST_FFMPEG_LOG"',
    'printf \'a smaller video\' > "$last"',
    '',
  ].join('\n'),
  { mode: 0o755 }
);
process.env.OPENADSTUDIO_FFMPEG = fakeTool;
process.env.OPENADSTUDIO_FFPROBE = fakeTool;
process.env.OPENADSTUDIO_TEST_FFMPEG_LOG = join(dir, 'ffmpeg.log');
delete process.env.FAL_KEY;

const { editPlan, normalizePlan, versionKey } = await import('../server/creative.mjs');
const watch = await import('../server/watch.mjs');
const studio = await import('../server/studio.mjs');
const { footageDir } = await import('../server/footage.mjs');
const { readJson, writeJson } = await import('../server/config.mjs');

after(() => rmSync(dir, { recursive: true, force: true }));

const FOOTAGE = [{ name: 'demo.mp4', kind: 'video', seconds: 40, width: 1920, height: 1080, ready: true }];
const unix = process.platform !== 'win32';

/** The ad the watcher was tried on (9 Dec 2026), as far as its plan is known: the person opens and closes, and sits in a corner of the recordings. */
const raw = () => ({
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
});

const read = (value) => {
  const { plan, problems } = normalizePlan(value, FOOTAGE);
  assert.deepEqual(problems, []);
  return plan;
};

/** The record kept beside a finished video (out/<hook>.json): 28 seconds, with the shots where the cut put them. */
const record = (plan, hook = 'h1') => ({
  hook,
  seconds: 28,
  version_hash: versionKey(plan, hook),
  shots: [
    { id: hook, kind: 'presenter', start: 0, seconds: 4.25 },
    { id: 'b1', kind: 'footage', start: 4.25, seconds: 3.75 },
    { id: 'b2', kind: 'footage', start: 8, seconds: 3.5 },
    { id: 'b3', kind: 'footage', start: 11.5, seconds: 8 },
    { id: 'b4', kind: 'proof', start: 19.5, seconds: 4 },
    { id: 'b5', kind: 'card', start: 23.5, seconds: 4.5 },
  ],
});

/** One shot of a timeline written by hand: `face` null, the opening when its id starts with h. */
const shot = (id, kind, start, end, extra = {}) => ({ id, kind, face: null, hook: id.startsWith('h'), start, seconds: end - start, end, say: 'Words.', ...extra });
/** The timed questions a prompt asks, by key. */
const timed = (prompt) => [...prompt.matchAll(/^"((?:window|moves)_[a-z0-9_]+)":/gm)].map((match) => match[1]);

/** What the model answered on 9 Dec 2026 to a first prompt (hear/prompt-proof.txt), copied as it came: a JSON object in a code fence. */
const ANSWER_9_DEC =
  '```json\n{\n  "first_spoken_sentence": "Connect Claude to Upload-Post.",\n  "last_spoken_sentence": "Start free.",\n  "has_music": true,\n  "text_on_screen_at_second_2": "Ask Claude which\\npost did best",\n  "who_speaks": "A bearded man in a grey t-shirt is full-screen from 0:00 to 0:04 and 0:24 to 0:28, and in a circular talking-head overlay from 0:05 to 0:19.",\n  "lips_match_voice": [\n    {\n      "from": 0,\n      "to": 4,\n      "verdict": "out of sync",\n      "why": "The mouth shapes do not match the English voiceover words."\n    },\n    {\n      "from": 5,\n      "to": 19,\n      "verdict": "out of sync",\n      "why": "The talking head movements in the bubble do not align with the narration timing."\n    },\n    {\n      "from": 24,\n      "to": 28,\n      "verdict": "out of sync",\n      "why": "Lip movements start and stop independently of the spoken sentences."\n    }\n  ],\n  "what_moves_between_8_and_16": "A screen recording shows a URL being pasted into a connector modal, followed by prompt text being typed into an input box with a moving cursor.",\n  "still_stretches": [\n    {\n      "from": 20,\n      "to": 23\n    }\n  ],\n  "small_text": [\n    {\n      "at": 6,\n      "what": "Your best Instagram post in the last 30 days was..."\n    },\n    {\n      "at": 9,\n      "what": "Connect Claude to your data and tools. Learn more..."\n    },\n    {\n      "at": 16,\n      "what": "Saves and shares. It got 418 shares..."\n    }\n  ],\n  "second_i_would_scroll": 5,\n  "second_i_would_scroll_why": "The video abruptly cuts from a talking head to a dense, dark screen filled with small, unreadable text."\n}\n```';

/** An answer to every question of the prompt below, in the loose forms a model writes. */
const GOOD = {
  first_spoken_sentence: 'Connect Claude to Upload-Post.',
  last_spoken_sentence: '"Start free."',
  first_second: 'A bearded man at a desk talks to the camera, with large white words under his face.',
  window_b1: { answer: 'Yes', quote: 'Add custom connector', evidence: 'The dialog title is large and clear.' },
  window_b2: { answer: 'no', quote: null, evidence: 'The chat text is tiny and blurred.' },
  window_b3: { answer: 'cannot_tell', quote: null, evidence: 'The frame changes too fast.' },
  moves_b1: { answer: 'yes', evidence: 'A URL is pasted into a field.' },
  moves_b2: 'Yes, text is typed into the box.',
  moves_b3: { answer: true, evidence: 'The answer scrolls up.' },
  moves_b4: { answer: 'no', evidence: 'The figure sits still on a dark screen.' },
  music_over_voice: { answer: 'no', at: null, evidence: 'The voice is clear over a quiet beat.' },
  text_cut: { answer: 'yes', at: '0:16', quote: 'Saves and shares. It got 418 sh', evidence: 'The right edge cuts the line.' },
  second_i_would_scroll: '19',
  second_i_would_scroll_why: 'The figure screen holds with nothing new.',
};

test('the questions give the seconds of each shot and never the words of the script', () => {
  const plan = read(raw());
  const timeline = watch.timelineOf(plan, record(plan));
  // The cut as it was made: the person on camera for the opening and the close, in a corner of the recordings.
  assert.deepEqual(
    timeline.segments.map((segment) => [segment.id, segment.kind, segment.face, segment.start, segment.end]),
    [['h1', 'presenter', 'full', 0, 4.25], ['b1', 'footage', 'corner', 4.25, 8], ['b2', 'footage', 'corner', 8, 11.5], ['b3', 'footage', 'corner', 11.5, 19.5], ['b4', 'proof', null, 19.5, 23.5], ['b5', 'card', 'full', 23.5, 28]]
  );
  assert.equal(timeline.seconds, 28);

  const prompt = watch.watchPrompt(plan, timeline);
  assert.match(prompt, /^This is a vertical video ad of 28 seconds, spoken in English\./);
  // To a tenth of a second: 4.25 is written 4.3.
  const shots = [
    '0 to 4.3: the opening, a person talking to the camera',
    '4.3 to 8: shot 1, a screen recording with a person in a round window',
    '8 to 11.5: shot 2, a screen recording with a person in a round window',
    '11.5 to 19.5: shot 3, a screen recording with a person in a round window',
    '19.5 to 23.5: shot 4, a review or a figure on a card',
    '23.5 to 28: shot 5, a person talking to the camera',
  ];
  assert.ok(prompt.includes(`\nThe shots, in seconds from the start:\n${shots.map((shot) => `- ${shot}`).join('\n')}\n`));
  assert.deepEqual(
    [...prompt.matchAll(/^"([a-z0-9_]+)":/gm)].map((match) => match[1]),
    ['first_spoken_sentence', 'last_spoken_sentence', 'first_second', 'window_b1', 'window_b2', 'window_b3', 'moves_b1', 'moves_b2', 'moves_b3', 'moves_b4', 'music_over_voice', 'text_cut', 'second_i_would_scroll', 'second_i_would_scroll_why']
  );
  // A recording is read at the whole second nearest the middle of its shot: 4.25 to 8 is 6.1, so 6; 8 to 11.5 is 9.75, so 10; 11.5 to 19.5 is 15.5, so 16.
  assert.match(prompt, /\n"window_b1": can you read the text inside the screen recording at second 6\? An object \{"answer": "yes", "no" or "cannot tell", "quote": /);
  assert.match(prompt, /\n"window_b2": [^\n]* at second 10\?/);
  assert.match(prompt, /\n"window_b3": [^\n]* at second 16\?/);
  // The person in the corner always moves: the question is about the recording behind them.
  assert.match(prompt, /\n"moves_b3": does the screen recording move or change between second 11\.5 and second 19\.5, apart from the captions and the person in the round window\?/);
  assert.match(prompt, /\n"moves_b4": does anything in the picture move or change between second 19\.5 and second 23\.5, apart from the captions\?/);
  assert.match(prompt, /\n"music_over_voice": is the music louder than the voice at any moment\? An object \{[^\n]*"at": the second, or null/);
  assert.match(prompt, /\n"text_cut": is any text cut off by an edge of the picture\?/);
  // Never what is said or written on screen, so it cannot hand the script back; never a score, never the lips.
  for (const line of [...plan.hooks, ...plan.beats]) {
    assert.ok(!prompt.includes(line.say), line.say);
    if (line.show) assert.ok(!prompt.includes(line.show), line.show);
  }
  for (const word of ['Claude', 'Upload', 'free', '100,000']) assert.ok(!prompt.includes(word), word);
  assert.doesNotMatch(prompt, /lip|score|out of 10|wins/i);

  assert.match(watch.watchPrompt(read({ ...raw(), language: 'es' }), timeline), /of 28 seconds, spoken in Spanish\./);
  // A language code with no name is left out, never shown as the code.
  assert.match(watch.watchPrompt({ ...plan, language: 'zz' }, timeline), /^This is a vertical video ad of 28 seconds\. Watch it/);
});

test('an opening on the result, and a version said over the recording, are asked about as they look', () => {
  // The opening starts on the recording of shot 3, its figure large over it, then cuts to the person.
  const led = read({ ...raw(), hooks: [{ ...raw().hooks[0], lead: 'b3' }] });
  const timeline = watch.timelineOf(led, record(led));
  // 4.25 s is 102 frames at 24 a second; the recording gets 48 of them (2 s), never more than half (51).
  assert.deepEqual(timeline.segments[0].lead, { visual: led.hooks[0].lead_visual, frames: 48, show: 'Your real numbers' });
  // A 3 s opening is 72 frames: the recording gets half of them, 36, so the person still says most of the opening.
  const short = { ...record(led), shots: record(led).shots.map((shot) => (shot.id === 'h1' ? { ...shot, seconds: 3 } : shot)) };
  assert.equal(watch.timelineOf(led, short).segments[0].lead.frames, 36);
  const prompt = watch.watchPrompt(led, timeline);
  assert.ok(prompt.includes('\n- 0 to 2: the opening, a screen recording with large words over it\n- 2 to 4.3: the opening goes on, a person talking to the camera\n'));
  assert.match(prompt, /\n"moves_h1_lead": does anything in the picture move or change between second 0 and second 2, apart from the captions\?/);

  // Said over the recording of shot 3: nobody presents that version, in any shot, and its close stays a card.
  const plan = read({ ...raw(), hooks: [...raw().hooks, { id: 'h2', say: 'Your best post, with real numbers.', show: 'Your best post', over: 'b3' }] });
  const shots = record(plan, 'h2').shots.map((shot) => (shot.id === 'h2' ? { id: 'h2', kind: 'footage', start: 0, seconds: 2.25 } : { ...shot, start: shot.start - 2 }));
  const bare = watch.watchPrompt(plan, watch.timelineOf(plan, { hook: 'h2', seconds: 26, shots }));
  const lines = ['0 to 2.3: the opening, a screen recording', '2.3 to 6: shot 1, a screen recording', '6 to 9.5: shot 2, a screen recording', '9.5 to 17.5: shot 3, a screen recording', '17.5 to 21.5: shot 4, a review or a figure on a card', '21.5 to 26: shot 5, a closing card'];
  assert.ok(bare.includes(`\n${lines.map((line) => `- ${line}`).join('\n')}\n`));
  assert.doesNotMatch(bare, /person/);
  // Four recordings to read (0 to 2.25 gives second 1; 2.25 to 6, second 4; 6 to 9.5, second 8; 9.5 to 17.5, second 14) and six stretches that may stand still.
  assert.deepEqual([...bare.matchAll(/^"(window_[a-z0-9]+)": [^\n]* at second (\d+)\?/gm)].map((match) => [match[1], Number(match[2])]), [['window_h2', 1], ['window_b1', 4], ['window_b2', 8], ['window_b3', 14]]);
  assert.deepEqual([...bare.matchAll(/^"(moves_[a-z0-9_]+)":/gm)].map((match) => match[1]), ['moves_h2', 'moves_b1', 'moves_b2', 'moves_b3', 'moves_b4', 'moves_b5']);
  assert.match(bare, /\n"moves_b5": does anything in the picture move or change between second 21\.5 and second 26, apart from the captions\?/);
});

test('when there are more stretches than questions, the proof, the opening and the result are asked about first', () => {
  // An opening on the result, five recordings (the first and the last of them show the result), the proof, the close to camera.
  const plan = { language: 'en', hooks: [{ id: 'h1', say: 'Words.' }], beats: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ id: `b${n}`, say: 'Words.', ...(n === 1 || n === 5 ? { role: 'result' } : {}) })) };
  const recordings = [1, 2, 3, 4, 5].map((n) => shot(`b${n}`, 'footage', 3 * n, 3 * n + 3));
  const segments = [shot('h1', 'presenter', 0, 3, { face: 'full', lead: { frames: 48 } }), ...recordings, shot('b6', 'proof', 18, 21), shot('b7', 'card', 21, 24, { face: 'full' })];
  // Four of the five recordings are read, both results among them; six of the seven stretches are asked about, the
  // proof and the opening's lead among them. Shot 4, neither, is the one left out; the questions keep the order of the cut.
  assert.deepEqual(timed(watch.watchPrompt(plan, { hook: 'h1', fps: 24, seconds: 24, segments })), ['window_b1', 'window_b2', 'window_b3', 'window_b5', 'moves_h1_lead', 'moves_b1', 'moves_b2', 'moves_b3', 'moves_b5', 'moves_b6']);
  // A plan that names no result: its last recording is taken for it (see resultShot), so shot 5 is still read.
  const unnamed = { ...plan, beats: plan.beats.map(({ role, ...beat }, index) => (index < 5 ? { ...beat, visual: { kind: 'footage', file: 'demo.mp4', from: 0, to: 3 } } : beat)) };
  assert.deepEqual(timed(watch.watchPrompt(unnamed, { hook: 'h1', fps: 24, seconds: 24, segments })).filter((key) => key.startsWith('window_')), ['window_b1', 'window_b2', 'window_b3', 'window_b5']);

  // Among stretches alike, the longer one is asked about: a still is worse the longer it holds.
  const photos = [1, 2, 3, 4, 5, 6].map((n) => shot(`b${n}`, 'image', 2 * n, 2 * n + 2));
  const long = { hook: 'h1', fps: 24, seconds: 18, segments: [shot('h1', 'presenter', 0, 2, { face: 'full' }), ...photos, shot('b7', 'image', 14, 18)] };
  assert.deepEqual(timed(watch.watchPrompt({ language: 'en', hooks: [], beats: [] }, long)), ['moves_b1', 'moves_b2', 'moves_b3', 'moves_b4', 'moves_b5', 'moves_b7']);
});

test('a shot too short to ask about is not asked about, and a window is read half a second inside its shot', () => {
  const timeline = {
    hook: 'h1',
    fps: 24,
    seconds: 10,
    segments: [
      shot('h1', 'presenter', 0, 2, { face: 'full' }),
      // Under a second: neither question.
      shot('b1', 'footage', 2, 2.75),
      // 1.25 s: read at its middle to a tenth, 3.4, since no whole second is half a second inside it; too short to ask whether it moves.
      shot('b2', 'footage', 2.75, 4),
      // 1.5 s: just long enough to ask whether anything moves.
      shot('b3', 'image', 4, 5.5),
      // 1 s: just long enough to read, at second 6.
      shot('b4', 'footage', 5.5, 6.5),
      shot('b5', 'card', 6.5, 10),
    ],
  };
  const prompt = watch.watchPrompt({ language: 'en', hooks: [], beats: [] }, timeline);
  assert.deepEqual(timed(prompt), ['window_b2', 'window_b4', 'moves_b3', 'moves_b5']);
  assert.match(prompt, /\n"window_b2": [^\n]* at second 3\.4\?/);
  assert.match(prompt, /\n"window_b4": [^\n]* at second 6\?/);
});

test('a good answer is read: what was heard, what is wrong and when', () => {
  const plan = read(raw());
  const timeline = watch.timelineOf(plan, record(plan));
  const answer = watch.readWatch(JSON.stringify(GOOD), { plan, timeline });
  assert.deepEqual(answer.heard, { first: 'Connect Claude to Upload-Post.', last: 'Start free.' });
  assert.equal(answer.said_right, true);
  // In time order, each with the shot it falls in: b2 runs 8 to 11.5, b3 11.5 to 19.5, b4 from 19.5.
  assert.deepEqual(answer.problems, [
    { at: 10, shot: 'b2', what: 'The text in the recording cannot be read at second 10. The chat text is tiny and blurred.' },
    { at: 16, shot: 'b3', what: 'Text is cut off by an edge: “Saves and shares. It got 418 sh”. The right edge cuts the line.' },
    { at: 19, shot: 'b3', what: 'A stranger would scroll away here. The figure screen holds with nothing new.' },
    { at: 19.5, shot: 'b4', what: 'Nothing moves between second 19.5 and 23.5. The figure sits still on a dark screen.' },
  ]);
  const byId = Object.fromEntries(answer.answers.map((item) => [item.id, item]));
  assert.equal(answer.answers.length, 13);
  assert.deepEqual(byId.window_b1, { id: 'window_b1', asked: 'Can the text in the screen recording be read at second 6', answer: 'yes', at: 6, quote: 'Add custom connector', evidence: 'The dialog title is large and clear.' });
  // A quote question says whether a voice was heard; "cannot tell" is not a problem: nobody knows.
  assert.deepEqual([byId.first_spoken_sentence.answer, byId.first_spoken_sentence.quote], ['yes', 'Connect Claude to Upload-Post.']);
  assert.equal(byId.window_b3.answer, 'cannot tell');
  assert.deepEqual([byId.moves_b2.answer, byId.moves_b2.evidence], ['yes', 'Yes, text is typed into the box.']);
  assert.equal(byId.moves_b3.answer, 'yes');
  assert.equal(byId.moves_b1.at, 4.3);
  assert.deepEqual([byId.text_cut.answer, byId.text_cut.at], ['yes', 16]);
  assert.deepEqual([byId.music_over_voice.answer, byId.music_over_voice.at], ['no', null]);
  assert.equal(byId.first_second.evidence, GOOD.first_second);
  assert.deepEqual([byId.second_i_would_scroll.at, byId.second_i_would_scroll.evidence], [19, 'The figure screen holds with nothing new.']);

  // The same answer in a code fence, with words around it, reads the same; even when those words have braces of their own.
  assert.deepEqual(watch.readWatch(`Here is what I saw.\n\`\`\`json\n${JSON.stringify(GOOD, null, 2)}\n\`\`\`\nI hope this helps.`, { plan, timeline }), answer);
  assert.deepEqual(watch.readWatch(`The keys {as asked}:\n\`\`\`json\n${JSON.stringify(GOOD)}\n\`\`\`\nDone {all of them}.`, { plan, timeline }), answer);
  // A moment past the end is the end; watched to the end is not a problem.
  const late = watch.readWatch(JSON.stringify({ ...GOOD, second_i_would_scroll: 40, second_i_would_scroll_why: 'It holds to the end.' }), { plan, timeline });
  assert.equal(late.answers.find((item) => item.id === 'second_i_would_scroll').at, 28);
  assert.ok(!late.problems.some((problem) => problem.what.startsWith('A stranger')));
});

test('the answer of 9 December, in its code fence, is read for what this prompt asks', () => {
  const plan = read(raw());
  const timeline = watch.timelineOf(plan, record(plan));
  const answer = watch.readWatch(ANSWER_9_DEC, { plan, timeline });
  assert.deepEqual(answer.heard, { first: 'Connect Claude to Upload-Post.', last: 'Start free.' });
  assert.equal(answer.said_right, true);
  // Second 5 is in shot 1 (4.25 to 8).
  assert.deepEqual(answer.problems, [{ at: 5, shot: 'b1', what: 'A stranger would scroll away here. The video abruptly cuts from a talking head to a dense, dark screen filled with small, unreadable text.' }]);
  // It was not asked the yes or no questions: only the quotes have an answer, and what it said of the lips is not kept.
  assert.deepEqual(answer.answers.filter((item) => item.answer !== null).map((item) => [item.id, item.answer]), [['first_spoken_sentence', 'yes'], ['last_spoken_sentence', 'yes']]);
  assert.doesNotMatch(JSON.stringify(answer), /sync|lips/i);
});

test('an answer in another form is read, and nothing is said that the model did not say', () => {
  const plan = read(raw());
  const timeline = watch.timelineOf(plan, record(plan));
  const reading = (value, cut = timeline, of = plan) => watch.readWatch(JSON.stringify(value), { plan: of, timeline: cut });
  const quotes = { first_spoken_sentence: 'Connect Claude to Upload-Post.', last_spoken_sentence: 'Start free.' };

  // The quotes in the object form of the other answers, and the scroll second as an answer.
  const objects = reading({
    first_spoken_sentence: { answer: 'Connect Claude to Upload-Post.', evidence: 'A clear male voice.' },
    last_spoken_sentence: { quote: 'Start free.' },
    second_i_would_scroll: { answer: 5, evidence: 'A dense, dark screen.' },
  });
  assert.deepEqual([objects.heard, objects.said_right], [{ first: 'Connect Claude to Upload-Post.', last: 'Start free.' }, true]);
  assert.equal(objects.answers[0].evidence, 'A clear male voice.');
  assert.deepEqual(objects.problems, [{ at: 5, shot: 'b1', what: 'A stranger would scroll away here. A dense, dark screen.' }]);

  // A problem the model gave no second for has none: it is never put on the opening, and comes after the timed ones.
  const nowhere = reading({ ...quotes, window_b2: 'No', music_over_voice: { answer: 'yes', at: null, evidence: 'The beat drowns the voice near the end.' }, text_cut: { answer: 'yes', quote: 'Start free.', evidence: 'The right edge cuts it.' } });
  assert.deepEqual(nowhere.problems, [
    { at: 10, shot: 'b2', what: 'The text in the recording cannot be read at second 10.' },
    { at: null, shot: null, what: 'The music is louder than the voice. The beat drowns the voice near the end.' },
    { at: null, shot: null, what: 'Text is cut off by an edge: “Start free”. The right edge cuts it.' },
  ]);

  // A quote that is not there says nothing about the voice, and neither does "cannot tell": not known, nothing wrong.
  const partial = reading({ text_cut: { answer: 'no', evidence: 'Nothing is cut.' } });
  assert.deepEqual([partial.heard, partial.said_right, partial.problems, partial.answers[0].answer], [{ first: null, last: null }, null, [], null]);
  const unsure = reading({ first_spoken_sentence: 'cannot tell', last_spoken_sentence: '[inaudible]' });
  assert.deepEqual([unsure.said_right, unsure.problems, unsure.answers[0].answer, unsure.answers[1].answer], [null, [], 'cannot tell', 'cannot tell']);
  // A bare yes says a voice was heard, not what it said.
  const bare = reading({ first_spoken_sentence: { answer: 'yes', quote: null }, last_spoken_sentence: { answer: 'cannot_tell' } });
  assert.deepEqual([bare.said_right, bare.problems, bare.answers[0].answer, bare.answers[0].quote, bare.answers[1].answer], [null, [], 'yes', null, 'cannot tell']);
  assert.deepEqual([reading({ first_spoken_sentence: quotes.first_spoken_sentence }).said_right, reading({ first_spoken_sentence: quotes.first_spoken_sentence }).problems], [null, []]);
  // Only a null, or words for none, say no voice was heard.
  for (const nothing of [null, 'None.', 'N/A.', '...', '[music]', '(silence)', '(laughs)', 'No voice.', '""', { answer: 'No' }, { answer: 'nope', quote: null }]) {
    const none = reading({ first_spoken_sentence: nothing, last_spoken_sentence: nothing });
    assert.deepEqual([none.heard.first, none.said_right, none.answers[0].answer, none.problems], [null, false, 'no', [{ at: 0, shot: 'h1', what: 'No voice was heard.' }]], JSON.stringify(nothing));
  }

  // Yes, no and cannot tell in the words models use for them; what is neither stays unanswered.
  const words = { 'Not really': 'no', nope: 'no', N: 'no', Y: 'yes', yeah: 'yes', Unsure: 'cannot tell', 'Unable to tell': 'cannot tell', 'N/A': null, 'Not applicable': null, Partially: null };
  for (const [word, meant] of Object.entries(words)) assert.equal(reading({ ...quotes, window_b1: { answer: word } }).answers.find((item) => item.id === 'window_b1').answer, meant, word);

  // What the model wrote reaches the owner and the planner as one clean line.
  assert.equal(reading({ ...quotes, window_b2: { answer: 'no', evidence: 'Tiny\ttext\u0007 on\nthe right.' } }).problems[0].what, 'The text in the recording cannot be read at second 10. Tiny text on the right.');
  // A moment after the last shot ends belongs to the last shot; one before the first starts is second 0.
  assert.deepEqual(reading({ ...quotes, second_i_would_scroll: 28.5 }, { ...timeline, seconds: 30 }).problems, [{ at: 28.5, shot: 'b5', what: 'A stranger would scroll away here.' }]);
  const early = { ...timeline, segments: [{ ...timeline.segments[0], start: -0.5 }, ...timeline.segments.slice(1)] };
  assert.deepEqual(reading({ first_spoken_sentence: null, last_spoken_sentence: null }, early).problems, [{ at: 0, shot: 'h1', what: 'No voice was heard.' }]);
  // With no timeline, the script is the plan's own lines; with no script at all, nothing can be said right or wrong.
  assert.equal(reading(quotes, null).said_right, true);
  assert.equal(reading({ ...quotes, last_spoken_sentence: 'Start three.' }, null).said_right, false);
  for (const bare of [{ hooks: [], beats: [] }, {}]) assert.deepEqual([reading(quotes, null, bare).said_right, reading(quotes, null, bare).problems], [null, []]);
});

test('an answer that is not an answer to these questions is null', () => {
  const plan = read(raw());
  const timeline = watch.timelineOf(plan, record(plan));
  for (const output of [
    'I am sorry, but I cannot watch videos.',
    // Cut off by the token limit.
    '```json\n{\n  "first_spoken_sentence": "Connect Claude',
    '{}',
    '[]',
    'null',
    '',
    // A score is not what was asked.
    '{"overall": 7, "verdict": "A strong ad."}',
    '{"versions": [{"hook": "h1", "score": 7}]}',
    42,
    null,
    undefined,
  ]) {
    assert.equal(watch.readWatch(output, { plan, timeline }), null, String(output));
  }
  // One more wrapper around the answers is still an answer.
  assert.equal(watch.readWatch(JSON.stringify({ answers: GOOD }), { plan, timeline }).said_right, true);
});

test('what was heard is matched with the script loosely, but a name or a figure has to come back as it is', () => {
  const plan = read(raw());
  const timeline = watch.timelineOf(plan, record(plan));
  const heard = (first, last = 'Start free.', cut = timeline) => watch.readWatch(JSON.stringify({ first_spoken_sentence: first, last_spoken_sentence: last }), { plan, timeline: cut });

  // Case, punctuation, a hyphen or a space inside a name, and the rest of the line after the sentence do not count.
  for (const first of ['connect claude to upload post', 'Connect Claude to UploadPost.', 'Connect Claude to Upload-Post. Ask which post did best.']) assert.equal(heard(first).said_right, true, first);
  // Every word of "Start free." comes back in order in "Start for free."; "Start tree." is 8 of its 9 letters (0.89).
  assert.equal(heard('Connect Claude to Upload-Post.', 'Start for free.').said_right, true);
  assert.equal(heard('Connect Claude to Upload-Post.', 'Start tree.').said_right, true);
  // "Stark fee." is 7 of the 9 letters of "startfree" (0.78) and none of its 2 words: under 0.8 both ways.
  const fee = heard('Connect Claude to Upload-Post.', 'Stark fee.');
  assert.equal(fee.said_right, false);
  assert.deepEqual(fee.problems, [{ at: 23.5, shot: 'b5', what: 'The last words were heard as “Stark fee”. The script says “Start free”.' }]);
  // A number said in words is a number: "Start three." is "start 3", which is not the line.
  assert.equal(heard('Connect Claude to Upload-Post.', 'Start three.').said_right, false);
  // "Connect Cloud to Upload-Post." keeps 23 of 25 letters (0.92), but the name in it is wrong: the mistake that costs.
  const cloud = heard('Connect Cloud to Upload-Post.');
  assert.equal(cloud.said_right, false);
  assert.deepEqual(cloud.problems, [{ at: 0, shot: 'h1', what: 'The first words were heard as “Connect Cloud to Upload-Post”. The script says “Connect Claude to Upload-Post”.' }]);
  // A name comes back as whole words: a longer word that holds it is another word.
  for (const wrong of ['Connect Claude to Upload Toast.', 'Connect Claude to Upload Posts.', 'Connect Claudette to Upload-Post.']) assert.equal(heard(wrong).said_right, false, wrong);
  assert.equal(heard("Connect Claude's agent to Upload-Post.").said_right, true);

  // A cut that ends on the proof: its figure said in words is the figure; a tenth of it is not, though it is one letter off.
  const proof = { ...timeline, segments: timeline.segments.slice(0, 5) };
  assert.equal(heard('Connect Claude to Upload-Post.', 'Upload-Post has over one hundred thousand registered users.', proof).said_right, true);
  assert.equal(heard('Connect Claude to Upload-Post.', 'Upload-Post has over 100000 registered users.', proof).said_right, true);
  assert.equal(heard('Connect Claude to Upload-Post.', 'Upload-Post has over ten thousand registered users.', proof).said_right, false);

  // Both ends heard wrong is two problems, never "no voice".
  assert.deepEqual(heard('Connect Cloud to Upload-Post.', 'Stark fee.').problems.map((problem) => [problem.at, problem.what.split(' were heard as ')[0]]), [[0, 'The first words'], [23.5, 'The last words']]);

  // Nothing heard.
  const silent = heard(null, null);
  assert.equal(silent.said_right, false);
  assert.deepEqual(silent.problems, [{ at: 0, shot: 'h1', what: 'No voice was heard.' }]);
  for (const nothing of ['(no speech)', 'null', 'None']) assert.deepEqual(heard(nothing).problems.map((problem) => problem.what), ['No voice was heard at the start.'], nothing);
});

test('figures said as a voice says them, other languages, the names on the card and a "not" are heard for what they are', () => {
  /** A two-line ad whose opening says `first` and whose close says `last`; gives back whether a reading of it is said right. */
  const ad = (first, { last = 'Start free.', language = 'en', card = {} } = {}) => {
    const plan = read({ ...raw(), language, hooks: [{ id: 'h1', say: first, show: 'Open' }], beats: [raw().beats[0], { ...raw().beats[4], say: last, visual: { ...raw().beats[4].visual, ...card } }] });
    const segments = [shot('h1', 'presenter', 0, 4, { face: 'full', say: first }), shot('b1', 'footage', 4, 8, { face: 'corner', say: plan.beats[0].say }), shot('b2', 'card', 8, 12, { face: 'full', say: last })];
    return (heardFirst, heardLast = last) => watch.readWatch(JSON.stringify({ first_spoken_sentence: heardFirst, last_spoken_sentence: heardLast }), { plan, timeline: { hook: 'h1', fps: 24, seconds: 12, segments } }).said_right;
  };

  // A price, around the clock, a decimal, "and", a year, cents: each written in digits and said in words.
  for (const [script, voice] of [
    ['Only $19.99 a month.', 'Only nineteen ninety-nine a month.'],
    ['Support that answers 24/7.', 'Support that answers twenty-four seven.'],
    ['Trusted by 1.5 million sellers.', 'Trusted by one point five million sellers.'],
    ['Trusted by 250 shops.', 'Trusted by two hundred and fifty shops.'],
    ['Get it in 2026.', 'Get it in twenty twenty-six.'],
    ['Only $1.50 a day.', 'Only one fifty a day.'],
  ]) {
    assert.equal(ad(script)(voice), true, voice);
    assert.equal(ad(script)(script), true, script);
  }
  for (const [script, voice] of [['Save 3 hours a week.', 'Save 30 hours a week.'], ['Only $19.99 a month.', 'Only nineteen ninety a month.'], ['Trusted by 1.5 million sellers.', 'Trusted by fifteen million sellers.']]) assert.equal(ad(script)(voice), false, voice);
  // Thousands written with their separators, more than one of them.
  assert.equal(ad('Over 1,000,000 downloads.')('Over one million downloads.'), true);
  assert.equal(ad('Over 1,000,000 downloads.')('Over 1000000 downloads.'), true);
  assert.equal(ad('Over 1,000,000 downloads.')('Over one thousand downloads.'), false);
  // In Spanish, figures in Spanish words; in Japanese, a sentence ends at its full stop with no space after it.
  const spanish = ad('Más de 100.000 usuarios. Pruébalo 31 días.', { language: 'es', last: 'Empieza gratis.' });
  assert.equal(spanish('Más de cien mil usuarios.'), true);
  assert.equal(spanish('Más de diez mil usuarios.'), false);
  assert.equal(ad('Pruébalo 31 días.', { language: 'es', last: 'Empieza gratis.' })('Pruébalo treinta y un días.'), true);
  assert.equal(ad('今すぐ無料で始めよう。毎日使える。', { language: 'ja' })('今すぐ無料で始めよう。'), true);

  // A name mid-sentence, and the business on the card even where a line only says it first: its one-word title, the
  // name in its address. The first word of a sentence always has a capital, so on its own it is not taken for a name.
  assert.equal(ad('Try Canva today.')('Try canvas today.'), false);
  assert.equal(ad('Notion makes notes easy.')('Motion makes notes easy.'), true);
  assert.equal(ad('Notion makes notes easy.', { card: { title: 'Notion' } })('Motion makes notes easy.'), false);
  assert.equal(ad('Notion makes notes easy.', { card: { title: 'Notes that work', url: 'https://www.notion.so/start' } })('Motion makes notes easy.'), false);
  assert.equal(ad('Notion makes notes easy.', { card: { title: 'Notion', url: 'notion.so' } })('Notion makes notes easy.'), true);
  // An address said aloud: its "dot" is not a word, its name is.
  const address = ad('Connect Claude to Upload-Post.', { last: 'Start free at upload-post.com.' });
  assert.equal(address('Connect Claude to Upload-Post.', 'Start free at upload post dot com.'), true);
  assert.equal(address('Connect Claude to Upload-Post.', 'Start free at upload post dot net.'), false);
  // A script that spells the address out for the voice still has to come back with the card's address.
  const spelled = ad('Connect Claude to Upload-Post.', { last: 'Start free at upload post dot com.' });
  assert.equal(spelled('Connect Claude to Upload-Post.', 'Start free at upload-post.com.'), true);
  assert.equal(spelled('Connect Claude to Upload-Post.', 'Start free at upload post dot net.'), false);

  // A "not" on one side only is the opposite line, however few letters it takes; one after the sentence is not counted.
  assert.equal(ad('You can cancel anytime.')("You can't cancel anytime."), false);
  assert.equal(ad('You can cancel anytime.')('You cannot cancel anytime.'), false);
  assert.equal(ad('Start now.')("Don't start now."), false);
  assert.equal(ad('Stop guessing.')("Stop guessing. Don't post blind."), true);
  assert.equal(ad('No card needed.')('No card needed.'), true);
  // A whole sentence under "answer" is the quote, even one that starts with "No".
  assert.equal(ad('No card needed.')({ answer: 'No card needed.', evidence: 'Said first.' }), true);
});

/** The footage, the plan and the finished h1 of the ad above, as indexFootage and the cut leave them. */
function lay() {
  mkdirSync(footageDir(), { recursive: true });
  const clip = join(footageDir(), 'demo.mp4');
  writeFileSync(clip, 'not really a recording');
  const stat = statSync(clip);
  writeJson(join(footageDir(), 'index.json'), { files: [{ file: 'demo.mp4', bytes: stat.size, modified: Math.round(stat.mtimeMs), seconds: 40, width: 1920, height: 1080 }] });
  writeJson(join(studio.creativeDir(), 'plan.json'), raw());
  assert.deepEqual(studio.readPlan().problems, []);
  const plan = studio.readPlan().plan;
  const out = join(studio.creativeDir(), 'out');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'h1.mp4'), 'the finished video');
  writeJson(join(out, 'h1.json'), record(plan));
  return { plan, source: join(out, 'h1.mp4') };
}

/** A stand-in for the client withFal hands over: every upload gets an address of its own; `answer(n)` is the reply to the nth run. */
function standIn(answer, { gate = null } = {}) {
  const calls = { upload: [], run: [] };
  const fal = {
    async upload(path, type) {
      calls.upload.push({ path, type, there: existsSync(path) });
      await gate;
      return `https://v3b.fal.media/files/test/${calls.upload.length}/h1-720.mp4`;
    },
    async run(requests) {
      calls.run.push(requests);
      return [answer(calls.run.length)];
    },
  };
  return { fal, calls };
}

const watchDir = () => join(studio.creativeDir(), 'watch');
const keptFile = () => join(watchDir(), 'h1.json');
const ffmpegCalls = () => (existsSync(process.env.OPENADSTUDIO_TEST_FFMPEG_LOG) ? readFileSync(process.env.OPENADSTUDIO_TEST_FFMPEG_LOG, 'utf8').split('--\n').filter(Boolean).map((chunk) => chunk.trimEnd().split('\n')) : []);
const COPY_PATH = /\/creative\/watch\/\.h1\.[^/]+\/h1-720\.mp4$/;
const fake = { skip: !unix && 'the stand-in ffmpeg is a shell script' };

test('a version is watched once: a 720 by 1280 copy goes to fal and the answer is kept sealed with the fingerprint of that video', fake, async () => {
  const { plan, source } = lay();
  const { fal, calls } = standIn(() => ({ ok: true, result: { output: ANSWER_9_DEC, usage: { prompt_tokens: 2917, completion_tokens: 1826, cost: 0.0180705 } } }));

  const first = await watch.watchVersion('h1', 'default', { fal });
  // ffmpeg made the copy from the finished video: 720 by 1280, square pixels, h264 that any player reads, stereo AAC, ready to stream.
  const [args] = ffmpegCalls();
  const copy = args.at(-1);
  assert.match(copy, COPY_PATH);
  assert.deepEqual(args.slice(args.indexOf('-i')), ['-i', source, '-vf', 'scale=720:1280:flags=lanczos,setsar=1', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-movflags', '+faststart', copy]);
  // The copy was there while it was sent, in a folder of its own that is gone after; only the answer is kept, in a private folder.
  assert.deepEqual(calls.upload, [{ path: copy, type: 'video/mp4', there: true }]);
  assert.equal(existsSync(dirname(copy)), false);
  assert.deepEqual(readdirSync(watchDir()), ['h1.json']);
  if (unix) assert.deepEqual([statSync(watchDir()).mode & 0o777, statSync(keptFile()).mode & 0o777], [0o700, 0o600]);
  // One request, to the router, with the model that hears, the questions for this cut and the address of the copy.
  assert.equal(calls.run.length, 1);
  const [request] = calls.run[0];
  assert.equal(request.endpoint, 'openrouter/router/video');
  assert.deepEqual(
    { model: request.input.model, reasoning: request.input.reasoning, temperature: request.input.temperature, max_tokens: request.input.max_tokens, video_urls: request.input.video_urls },
    { model: 'google/gemini-3.8-flash', reasoning: true, temperature: 0, max_tokens: 6000, video_urls: ['https://v3b.fal.media/files/test/1/h1-720.mp4'] }
  );
  assert.match(request.input.system_prompt, /^You review short vertical video ads\. You answer only with what you can actually see and hear/);
  assert.match(request.input.prompt, /^This is a vertical video ad of 28 seconds, spoken in English\./);
  assert.ok(request.input.prompt.includes('\n- 19.5 to 23.5: shot 4, a review or a figure on a card\n'));
  assert.ok(request.input.prompt.includes('\n"moves_b4": does anything in the picture move or change between second 19.5 and second 23.5'));
  assert.match(request.key, /^watch-[a-f0-9]{20}$/);

  // What fal reported, to a hundredth of a cent: 0.0180705 is 0.0181.
  assert.deepEqual([first.spent_usd, first.usd, first.readable, first.said_right, first.attempt], [0.0181, 0.0181, true, true, 1]);
  // And it is in the ledger the page adds up, once (notes I7 8: a look was paid and the total never showed it).
  assert.deepEqual(readJson(join(process.env.OPENADSTUDIO_HOME, 'workspaces', 'default', 'creative', 'ledger.json')).entries.map((entry) => [entry.kind, entry.usd, entry.versions]), [['look', 0.0181, ['h1']]]);
  assert.equal(studio.spending('default').total_usd, 0.0181);
  assert.deepEqual(first.problems.map((problem) => [problem.at, problem.shot]), [[5, 'b1']]);
  const file = readJson(keptFile());
  assert.equal(file.version_hash, versionKey(plan, 'h1'));
  assert.equal(file.output, ANSWER_9_DEC);
  let state = watch.watchState();
  assert.deepEqual(state.versions.map((version) => [version.hook, version.said_right, version.output, version.prompt_key, version.attempt]), [['h1', true, undefined, undefined, undefined]]);
  assert.equal(state.waiting, 0);
  assert.equal(state.usd, 0.05);

  // Asked again about the same video: what was kept, for nothing.
  const again = await watch.watchVersion('h1', 'default', { fal });
  assert.equal(again.spent_usd, 0);
  assert.deepEqual(again.heard, first.heard);
  assert.equal(calls.run.length, 1);
  assert.equal(calls.upload.length, 1);

  // The opening changes: that video is not the plan's any more, and neither is what was said about it.
  const planFile = join(studio.creativeDir(), 'plan.json');
  writeJson(planFile, editPlan(raw(), { hook: { id: 'h1', say: 'Something else entirely, said another way.' } }, FOOTAGE));
  state = watch.watchState();
  assert.deepEqual([state.versions.length, state.waiting], [0, 0]);
  await assert.rejects(watch.watchVersion('h1', 'default', { fal }), /Make it first/);
  // Back as it was: the same video, and what was heard in it, are the plan's again.
  writeJson(planFile, raw());
  assert.equal(watch.watchState().versions.length, 1);

  await assert.rejects(watch.watchVersion('../h1', 'default', { fal }), /Make it first/);
  await assert.rejects(watch.watchVersion('h1', 'default', {}), /fal client/);
});

test('a look is named at fal by what is asked: found again when it is lost, asked anew when its answer could not be read', fake, async () => {
  lay();
  rmSync(keptFile(), { force: true });
  let reply = { ok: true, result: { output: ANSWER_9_DEC, usage: { cost: 0.0187 } } };
  const { fal, calls } = standIn(() => reply);
  const keys = () => calls.run.map(([request]) => request.key);

  await watch.watchVersion('h1', 'default', { fal });
  // The answer is lost after fal took the job (the process died): the next look, with another upload, is the same job.
  rmSync(keptFile());
  await watch.watchVersion('h1', 'default', { fal });
  assert.notEqual(calls.run[0][0].input.video_urls[0], calls.run[1][0].input.video_urls[0]);
  assert.equal(keys()[1], keys()[0]);

  // An answer kept for other questions is not this look's: it is asked, as the same job as the first.
  writeJson(keptFile(), { ...readJson(keptFile()), prompt_key: 'questions asked before' });
  await watch.watchVersion('h1', 'default', { fal });
  assert.deepEqual([calls.run.length, keys()[2]], [3, keys()[0]]);

  // An answer that cannot be read is kept for whoever wants to see it, counted as spent, and asked again next time as a new job.
  rmSync(keptFile());
  reply = { ok: true, result: { output: 'I am unable to watch this video.', usage: { cost: 0.002 } } };
  const unread = await watch.watchVersion('h1', 'default', { fal });
  assert.deepEqual([unread.readable, unread.spent_usd, unread.output, unread.said_right, unread.attempt], [false, 0.002, 'I am unable to watch this video.', null, 1]);
  assert.equal(watch.watchState().waiting, 1);
  reply = { ok: true, result: { output: JSON.stringify({ ...GOOD, first_second: `A man talks. ${'And on. '.repeat(4000)}` }) } };
  const retried = await watch.watchVersion('h1', 'default', { fal });
  assert.equal(calls.run.length, 5);
  assert.equal(keys()[3], keys()[0]);
  assert.notEqual(keys()[4], keys()[0]);
  // No cost reported: the usual price is counted. What the model wrote is kept up to 20,000 characters.
  assert.deepEqual([retried.readable, retried.spent_usd, retried.attempt, retried.said_right], [true, 0.05, 2, true]);
  assert.equal(readJson(keptFile()).output.length, 20_000);
});

test('a look can be stopped, and a refused or stopped one leaves nothing behind', fake, async () => {
  lay();
  rmSync(keptFile(), { force: true });
  const { fal, calls } = standIn(() => ({ ok: false, error: 'video_urls: the file could not be read' }));

  // Stopped before it began: nothing is made, sent or kept.
  const made = ffmpegCalls().length;
  await assert.rejects(watch.watchVersion('h1', 'default', { fal, signal: AbortSignal.abort(new Error('stopped before it began')) }), /stopped before it began/);
  assert.deepEqual([ffmpegCalls().length, calls.upload.length, existsSync(keptFile())], [made, 0, false]);

  // Stopped while the copy was being sent: fal is never asked.
  const stop = new AbortController();
  const stopping = {
    ...fal,
    async upload(path, type) {
      stop.abort(new Error('stopped by the owner'));
      return fal.upload(path, type);
    },
  };
  await assert.rejects(watch.watchVersion('h1', 'default', { fal: stopping, signal: stop.signal }), /stopped by the owner/);
  assert.deepEqual([calls.upload.length, calls.run.length], [1, 0]);

  // A refusal is an error.
  await assert.rejects(watch.watchVersion('h1', 'default', { fal }), /fal could not watch the video: video_urls: the file could not be read/);
  assert.equal(calls.run.length, 1);
  assert.deepEqual(readdirSync(watchDir()), []);
});

test('two looks at one version at once pay once; one that waits can be stopped, and one after a failure asks on its own', fake, async () => {
  lay();
  rmSync(keptFile(), { force: true });
  let open;
  const gate = new Promise((resolve) => {
    open = resolve;
  });
  const { fal, calls } = standIn(() => ({ ok: true, result: { output: ANSWER_9_DEC, usage: { cost: 0.0187 } } }), { gate });
  const first = watch.watchVersion('h1', 'default', { fal });
  const second = watch.watchVersion('h1', 'default', { fal });
  const stop = new AbortController();
  const third = watch.watchVersion('h1', 'default', { fal, signal: stop.signal });
  stop.abort(new Error('stopped while waiting'));
  // It stops at once, while the first is still sending its copy.
  await assert.rejects(Promise.race([third, new Promise((_, reject) => setTimeout(() => reject(new Error('it kept waiting')), 2000))]), /stopped while waiting/);
  while (!calls.upload.length) await new Promise((resolve) => setTimeout(resolve, 5));
  open();
  const [one, two] = await Promise.all([first, second]);
  assert.deepEqual([one.spent_usd, two.spent_usd, calls.upload.length, calls.run.length], [0.0187, 0, 1, 1]);
  assert.deepEqual(two.heard, one.heard);

  // The first is refused: the second does not take the refusal for an answer.
  rmSync(keptFile());
  const { fal: flaky, calls: tries } = standIn((count) => (count === 1 ? { ok: false, error: 'the queue is full' } : { ok: true, result: { output: ANSWER_9_DEC } }));
  const [failed, after] = await Promise.allSettled([watch.watchVersion('h1', 'default', { fal: flaky }), watch.watchVersion('h1', 'default', { fal: flaky })]);
  assert.match(failed.reason.message, /the queue is full/);
  assert.deepEqual([after.value.spent_usd, tries.run.length], [0.05, 2]);
});

test('a copy left by a look that was killed is cleared by the next look; a copy still in use is not', fake, async () => {
  lay();
  rmSync(keptFile(), { force: true });
  mkdirSync(watchDir(), { recursive: true });
  const old = new Date(Date.now() - 2 * 3600_000);
  const killed = join(watchDir(), '.h1.killed');
  const other = join(watchDir(), '.h2.killed');
  const live = join(watchDir(), '.h1.inuse');
  for (const folder of [killed, other, live]) {
    mkdirSync(folder);
    writeFileSync(join(folder, 'h1-720.mp4'), 'a copy');
  }
  utimesSync(killed, old, old);
  utimesSync(other, old, old);
  const { fal } = standIn(() => ({ ok: true, result: { output: ANSWER_9_DEC } }));
  await watch.watchVersion('h1', 'default', { fal });
  assert.deepEqual([existsSync(killed), existsSync(other), existsSync(live)], [false, true, true]);
});
