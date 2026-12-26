// Stage I8: the opening every judge asks for (a question and its answer, both on frame 0), and what it changed in the
// others: a typed question whole in half a second, a compare's line whole from frame 0, no small word alone in a
// caption, a quote's first line on its card's first frame, a wide view never under half the reading size, and the
// planner's checks for it.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkPlan } from '../server/check.mjs';
import {
  FORMATS,
  LOOK,
  READING,
  SAFE,
  TYPE,
  answerCard,
  answerFigure,
  answerOnCard,
  askRows,
  buildAss,
  buildTimeline,
  capWide,
  editPlan,
  evenWords,
  goesOnFrom,
  layoutOf,
  litFromStart,
  normalizePlan,
  openingStyle,
  shotEvents,
  shownTimes,
  tokensOf,
  pagesOf,
  typingOf,
  versionKey,
} from '../server/creative.mjs';

const footage = [
  { name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true },
  { name: 'logo.png', kind: 'image', seconds: 0, width: 512, height: 512, ready: true },
];

const raw = () => ({
  language: 'en',
  voice: { name: 'Liam' },
  presenter: { look: 'A woman in her thirties at a desk.' },
  hook_visual: { kind: 'presenter' },
  hooks: [{ id: 'h1', style: 'ask', format: 'ask', say: 'Your best post, found by one prompt.', ask: 'Which Instagram post did best?', answer: '41 saves, 18 shares' }],
  beats: [
    { role: 'how', say: 'Ask it in plain English.', show: 'Plain English', visual: { kind: 'footage', file: 'demo.mp4', from: 14, to: 18, focus: { x: 0.1, y: 0.3, w: 0.4, h: 0.3 } } },
    { role: 'result', say: 'It had 1,922 views and 41 saves.', show: '41 saves, 18 shares', visual: { kind: 'footage', file: 'demo.mp4', from: 4, to: 12, focus: { x: 0.1, y: 0.4, w: 0.4, h: 0.2 } } },
    { role: 'proof', say: 'One reviewer had it working in five minutes.', visual: { kind: 'proof', quote: 'Built and maintained by our partners at Upload Post and verified by n8n.', by: 'n8n' } },
    { role: 'offer', say: 'Start free at acme.com.', visual: { kind: 'card', title: 'Acme', line: 'Start free, no card', url: 'acme.com', logo: 'logo.png' } },
  ],
  caption: 'Try it.',
  landing_url: 'https://acme.com/',
  call_to_action: 'SIGN_UP',
});

const read = (value) => {
  const result = normalizePlan(value, footage);
  assert.deepEqual(result.problems, []);
  return result.plan;
};
const takes = (plan, seconds = 3.4) => Object.fromEntries([...plan.hooks, ...plan.beats].filter((line) => line.say).map((line) => [line.id, { seconds, words: evenWords(line.say, seconds) }]));
/** Seconds of an ASS time. */
const sec = (time) => {
  const [h, m, rest] = time.split(':');
  return Number(h) * 3600 + Number(m) * 60 + Number(rest);
};
/** The text of every event of a script that is on screen at `at` seconds (drawings and the AI notice left out). */
const onScreen = (script, at) =>
  script
    .split('\n')
    .filter((line) => line.startsWith('Dialogue:') && !line.includes(',Notice,') && !line.includes('\\p1'))
    .filter((line) => {
      const [, from, to] = line.split(',');
      // A word held hidden until it is said fades in later inside its event (\\alpha&HFF&\\t(ms,...)).
      const held = /\\alpha&HFF&\\t\((\d+),/.exec(line);
      return sec(from) + (held ? Number(held[1]) / 1000 : 0) <= at + 1e-6 && sec(to) > at;
    })
    .map((line) => line.slice(line.lastIndexOf('}') + 1).trim())
    .join(' ');

test('a question and its answer: kept short, its own style and format, and its recording shown even when the result comes next', () => {
  const plan = read({ ...raw(), hooks: [{ ...raw().hooks[0], ask: 'x '.repeat(50), answer: 'y'.repeat(40), kicker: 'k'.repeat(40), before: ['not mine'] }] });
  const [hook] = plan.hooks;
  assert.equal(openingStyle(plan, hook), 'ask');
  assert.ok(hook.ask.length <= LOOK.ask.max);
  assert.equal(hook.answer.length, 28);
  assert.equal(hook.kicker.length, 28);
  assert.equal(hook.before, undefined, 'a field of another style is not kept');
  // The result shot is the opening's answer: its recording is shown even when that shot comes right after.
  const next = read({ ...raw(), beats: [raw().beats[1], raw().beats[0], ...raw().beats.slice(2)] });
  assert.equal(next.hooks[0].band_visual.file, 'demo.mp4');
  assert.equal(next.hooks[0].band_show, '41 saves, 18 shares');
  // With no recording to show and no answer written, there is nothing to answer with: it opens another way.
  const bare = raw();
  bare.beats = bare.beats.filter((beat) => beat.visual.kind !== 'footage');
  delete bare.hooks[0].answer;
  const { plan: fallen, notes } = normalizePlan(bare, footage);
  assert.notEqual(fallen.hooks[0].style, 'ask');
  assert.ok(notes.some((note) => /question-and-answer opening needs its answer/.test(note)), notes.join(' | '));
  assert.ok(FORMATS[0].id === 'ask' && FORMATS[0].opens.includes('ask'));
});

test('a question and its answer are both on frame 0, inside the safe area, the recording fixed in its band', () => {
  const plan = read(raw());
  const timeline = buildTimeline(plan, 'h1', takes(plan));
  const segment = timeline.segments[0];
  assert.equal(segment.open.style, 'ask');
  assert.equal(segment.open.rise, 0, 'the band does not rise');
  const layout = layoutOf(segment, { notice: timeline.notice });
  assert.equal(layout.name, 'ask');
  assert.ok(layout.band > layout.caption, 'the answer under the question and the line said');
  assert.equal(layout.card, null, 'a recording answers: no card');
  const { bubble } = layout;
  assert.ok(bubble.x >= SAFE.left && bubble.x + bubble.w <= SAFE.right && bubble.y >= SAFE.top, JSON.stringify(bubble));
  // The question is whole on the first frame (never typed), and the line said starts under it.
  const first = onScreen(buildAss(timeline), 0);
  for (const word of ['Which', 'Instagram', 'post', 'did', 'best?']) assert.ok(first.includes(word), `${word} on frame 0: ${first}`);
  assert.ok(first.includes('Your'), first);
});

test('with no recording line to light, the answer is drawn on its card with its figure large, from frame 0', () => {
  const plan = read(raw());
  const timeline = buildTimeline(plan, 'h1', takes(plan));
  const segment = timeline.segments[0];
  // As studio.mjs says when it finds no figure on the recording.
  segment.frame = { card: true };
  const layout = layoutOf(segment, { notice: timeline.notice });
  assert.equal(layout.band, null);
  assert.ok(layout.card, 'the answer card');
  assert.equal(layout.card.figure.text, '41');
  assert.ok(layout.card.figure.em >= LOOK.ask.card.least);
  assert.ok(layout.card.y + layout.card.h <= SAFE.bottom, JSON.stringify(layout.card));
  const first = onScreen(buildAss(timeline), 0);
  assert.ok(first.includes('41') && first.includes('saves'), first);
  assert.equal(timeline.segments[0].frame.card, true);
});

test('an answer card sets its first figure large and the rest of the answer under it, inside the safe width', () => {
  const card = answerCard('41 saves, 18 shares', 800);
  assert.equal(card.figure.text, '41');
  assert.ok(card.figure.em <= LOOK.ask.card.figure && card.figure.em >= LOOK.ask.card.least);
  assert.deepEqual(card.rest.tokens.map((token) => token.text), ['saves,', '18', 'shares']);
  assert.ok(card.x >= SAFE.left && card.x + card.w <= SAFE.right);
  // An answer with no count is all words: a day beside its month is a date, not a figure (review of I8).
  const words = answerCard('Your reel from Oct 8', 800);
  assert.equal(words.figure, null);
  assert.deepEqual(words.rest.tokens.map((token) => token.text), ['Your', 'reel', 'from', 'Oct', '8']);
});

test('a question and its answer: the plan checks want a short question and its figure on frame 0', () => {
  const plan = read(raw());
  assert.ok(!checkPlan(plan, { footage }).some((finding) => ['no-figure-first', 'ask-question', 'figure-twice'].includes(finding.id)), JSON.stringify(checkPlan(plan, { footage })));
  const long = read({ ...raw(), hooks: [{ ...raw().hooks[0], ask: 'Which one of all my Instagram posts did best this month?' }] });
  assert.ok(checkPlan(long, { footage }).some((finding) => finding.id === 'ask-question'));
  // No figure in its answer, none in the recording's line: no-figure-first says where to put one.
  const value = raw();
  value.hooks[0].answer = 'Your reel';
  value.beats[1].show = '41 saves, 18 shares';
  const plain = read(value);
  delete plain.hooks[0].band_visual;
  const found = checkPlan(plain, { footage }).find((finding) => finding.id === 'no-figure-first');
  assert.ok(found, 'no figure on frame 0');
  assert.match(found.fix, /`answer` with the figure/);
});

test('setup is waiting: more than six seconds of it in an ad is told', () => {
  const value = raw();
  value.beats.splice(0, 0, { role: 'setup', say: 'Connect it once in the settings of Claude, then add the address and allow it.', visual: { kind: 'footage', file: 'demo.mp4', from: 0, to: 4 } }, { role: 'setup', say: 'Sign in with your account and pick the profile you post from every day.', visual: { kind: 'footage', file: 'demo.mp4', from: 20, to: 24 } });
  const plan = read(value);
  const found = checkPlan(plan, { footage }).filter((finding) => finding.id === 'setup-long');
  assert.equal(found.length, 1, JSON.stringify(checkPlan(plan, { footage }).map((one) => one.id)));
  assert.ok(!checkPlan(read(raw()), { footage }).some((finding) => finding.id === 'setup-long'));
});

test('a question and its answer differs from a typed question in its version key and is edited with its answer', () => {
  const plan = read(raw());
  const typed = read({ ...raw(), hooks: [{ ...raw().hooks[0], style: 'typed', format: 'typed' }] });
  assert.notEqual(versionKey(plan, 'h1'), versionKey(typed, 'h1'));
  const asked = read(editPlan(raw(), { hook: { id: 'h1', ask: 'Which post won?' } }, footage));
  assert.equal(asked.hooks[0].ask, 'Which post won?');
  assert.notEqual(versionKey(asked, 'h1'), versionKey(plan, 'h1'));
  // With no result shot and no answer, the edit is refused in plain words.
  const value = raw();
  value.beats = value.beats.filter((beat) => beat.role !== 'result' && beat.visual.kind !== 'footage');
  assert.throws(() => editPlan(value, { hook: { id: 'h1', answer: '' } }, footage), /needs the answer/);
});

test('a typed question is whole within the quick time, so the first second reads (notes I8 2)', () => {
  const steps = typingOf('Which of my Instagram posts did best in the last 30 days?', LOOK.typed.quick);
  assert.ok(LOOK.typed.quick <= 0.6);
  assert.ok(steps.at(-1).at <= LOOK.typed.quick + 1e-6, JSON.stringify(steps.at(-1)));
  const plan = read({ ...raw(), hooks: [{ id: 'h1', style: 'typed', format: 'typed', say: 'Which post did best? Ask Claude.', ask: 'Which of my Instagram posts did best in the last 30 days?', answer: '41 saves' }] });
  const timeline = buildTimeline(plan, 'h1', takes(plan));
  assert.ok(timeline.segments[0].open.typing.at(-1).at <= LOOK.typed.quick + 1e-6);
});

test("a compare's line is whole on its first frame, beside the old way (notes I8 2)", () => {
  const plan = read({ ...raw(), hooks: [{ id: 'h1', style: 'compare', format: 'compare', say: 'One prompt to Claude does all of that.', before: ['Open each post', 'Copy the numbers'] }] });
  const timeline = buildTimeline(plan, 'h1', takes(plan));
  const first = onScreen(buildAss(timeline), 0);
  for (const word of ['One', 'prompt', 'Claude', 'does', 'all', 'that.']) assert.ok(first.includes(word), `${word} on frame 0: ${first}`);
});

test('a small word in a caption comes up with the word after it, never alone (notes I8 3)', () => {
  const tokens = tokensOf('Upload-Post connects Claude to your Instagram and reads the real numbers.').map((token, index) => ({ ...token, start: index * 0.3 }));
  const pages = pagesOf(tokens, { em: LOOK.type.caption.em, pitch: LOOK.type.caption.pitch, capTop: 300, perLine: 5, left: LOOK.text.left, right: LOOK.text.right, column: LOOK.text.right }, 2);
  const text = (index) => tokens[index].text;
  // The pages this test reads (asserted, so a change of setting cannot skip the checks below).
  assert.deepEqual(pages.map((page) => page.map((line) => line.map(({ index }) => text(index)).join(' '))), [['Upload-Post', 'connects Claude'], ['to your Instagram'], ['and reads the', 'real numbers.']]);
  const times = shownTimes(tokens, pages);
  const at = (word) => tokens.findIndex((token) => token.text === word);
  // "to" waits for "your", which waits for "Instagram": the chain carries. "and" waits for "reads".
  assert.equal(times[at('to')], tokens[at('Instagram')].start);
  assert.equal(times[at('your')], tokens[at('Instagram')].start);
  assert.equal(times[at('and')], tokens[at('reads')].start);
  // At the end of a line with words before it, a small word is not alone: it keeps its time.
  assert.equal(times[at('the')], tokens[at('the')].start);
  // A word that is not small keeps its own time.
  assert.equal(times[at('Claude')], tokens[at('Claude')].start);
  // A figure is never held back.
  const figures = tokensOf('It had 41 saves.').map((token, index) => ({ ...token, start: index * 0.3 }));
  const held = shownTimes(figures, pagesOf(figures, { em: 78, pitch: 96, capTop: 300, perLine: 4, left: 120, right: 960, column: 960 }, 1));
  assert.equal(held[2], figures[2].start);
});

test("a quote's first line is on its card from the card's first frame (notes I8 4)", () => {
  const plan = read(raw());
  const timeline = buildTimeline(plan, 'h1', takes(plan));
  const proof = timeline.segments.find((segment) => segment.visual?.kind === 'proof');
  const shown = onScreen(buildAss(timeline), proof.start + 0.01).split(' ');
  assert.ok(shown.includes('Built') && shown.includes('and'), shown.join(' '));
});

test('a wide view never leaves its letters under half the reading size, and still pushes in (notes I8 5)', () => {
  const close = { x: 0.3, y: 0.4, w: 0.25, h: 0.25 };
  const wide = { x: 0, y: 0, w: 1, h: 1 };
  // A close view at the reading size may open twice as wide.
  assert.ok(Math.abs(capWide(wide, close, READING.aim).w - READING.wide * close.w) < 1e-9);
  // One held to 27 px by a long mark opens only as wide as keeps 22 px, at least 1.15 times wider.
  const held = capWide(wide, close, 27);
  assert.ok(held.w < 1.3 * close.w && held.w >= 1.15 * close.w - 1e-9, JSON.stringify(held));
  assert.ok((27 * close.w) / held.w >= READING.aim / READING.wide - 1, 'about 22 px');
  // A wide view already narrow enough is kept.
  assert.deepEqual(capWide({ x: 0.28, y: 0.38, w: 0.28, h: 0.28 }, close, 27), { x: 0.28, y: 0.38, w: 0.28, h: 0.28 });
});

// ---------------------------------------------------------------- review of I8

test('the figure of an answer card is a count, never a date, a rank or a name, and the answer reads in its order', () => {
  assert.equal(answerFigure('Your Oct 8 reel'), null);
  assert.equal(answerFigure('Reel from Oct 8 won'), null);
  assert.equal(answerFigure('n8n workflow ran'), null);
  assert.equal(answerFigure('Your 3rd reel'), null);
  assert.equal(answerFigure('Best of 2026'), null);
  assert.deepEqual(answerFigure('The Oct 8 reel, 41 saves'), { index: 4, text: '41' });
  assert.deepEqual(answerFigure('8 de octubre, 41 guardados'), { index: 3, text: '41' });
  assert.deepEqual(answerFigure('1,922 views and 41 saves'), { index: 0, text: '1,922' });
  assert.deepEqual(answerFigure('+38% reach'), { index: 0, text: '+38%' });
  // The words before the figure stay before it, above it: "The Oct 8 reel," / 41 / "saves", never "The Oct reel".
  const card = answerCard('The Oct 8 reel, 41 saves', 800);
  assert.deepEqual(card.lead.tokens.map((token) => token.text), ['The', 'Oct', '8', 'reel,']);
  assert.ok(!card.lead.tokens.some((token) => token.key), 'a date is not boxed as a figure');
  assert.equal(card.figure.text, '41');
  assert.deepEqual(card.rest.tokens.map((token) => token.text), ['saves']);
  assert.ok(card.lead.capTop < card.figure.capTop && card.figure.capTop < card.rest.capTop);
  const ranked = answerCard('Reel #3: 41 saves', 800);
  assert.equal(ranked.figure.text, '41');
  assert.deepEqual(ranked.lead.tokens.map((token) => token.text), ['Reel', '#3:']);
  // Lead, figure and rest together still end inside the safe area.
  const tall = answerCard('Your best reel this month, 1,922 views and 41 saves', 900);
  assert.ok(tall.y + tall.h <= SAFE.bottom, JSON.stringify({ y: tall.y, h: tall.h, figure: tall.figure }));
});

test("the line under an answer's figure keeps clear of the tail of its comma", () => {
  const card = answerCard('1,922 views and 41 saves', 760);
  const baseline = card.figure.capTop + TYPE.cap * card.figure.em;
  // A comma hangs about a fifth of the figure's size under its baseline; the rest's capitals start below that.
  assert.ok(card.rest.capTop - baseline >= LOOK.ask.card.descent * card.figure.em + LOOK.ask.card.gap - 1, JSON.stringify(card));
  const plain = answerCard('41 saves', 760);
  assert.equal(Math.round(plain.rest.capTop - (plain.figure.capTop + TYPE.cap * plain.figure.em)), LOOK.ask.card.gap);
  assert.ok(card.y + card.h <= SAFE.bottom);
});

test('a question shows a recording only when it answers with a figure, else its written answer, else it opens another way', () => {
  // The result is a picture: the last recording is a "how" shot, which answers nothing.
  const value = raw();
  value.beats[1] = { role: 'result', say: 'It had 41 saves.', show: '41 saves', visual: { kind: 'image', prompt: 'A phone showing a post with 41 saves.' } };
  delete value.hooks[0].answer;
  const { plan: fallen, notes } = normalizePlan(value, footage);
  assert.notEqual(fallen.hooks[0].style, 'ask', 'no answer to show: it opens another way');
  assert.ok(notes.some((note) => /needs its answer/.test(note)), notes.join(' | '));
  // With an answer written, it is drawn on its card, never over the "how" recording.
  const written = read({ ...value, hooks: [{ ...value.hooks[0], answer: '41 saves' }] });
  assert.equal(written.hooks[0].style, 'ask');
  assert.equal(written.hooks[0].band_visual, undefined);
  const timeline = buildTimeline(written, 'h1', takes(written));
  const layout = layoutOf(timeline.segments[0], { notice: timeline.notice });
  assert.equal(layout.band, null);
  assert.equal(layout.card.figure.text, '41');
  // A result shot whose show has no figure answers nothing either, and the edit asks for the answer.
  const vague = raw();
  vague.beats[1].show = 'Your best post';
  delete vague.hooks[0].answer;
  assert.notEqual(normalizePlan(vague, footage).plan.hooks[0].style, 'ask');
  assert.throws(() => editPlan(vague, { hook: { id: 'h1', style: 'ask', ask: 'Which post did best?' } }, footage), /needs the answer/);
  // And the plan checks tell an answer without a figure.
  const plain = read({ ...vague, hooks: [{ ...vague.hooks[0], answer: 'Your Oct 8 reel' }] });
  assert.ok(checkPlan(plain, { footage }).some((finding) => finding.id === 'no-figure-first'));
});

test('a question that takes three lines in its bubble is told, and none can take more', () => {
  assert.equal(askRows('Which Instagram post did best?'), 2);
  assert.ok(askRows('Which Instagram post did best this month, and why?') > LOOK.ask.lines);
  const long = read({ ...raw(), hooks: [{ ...raw().hooks[0], ask: 'Which Instagram post did best this month, and why?' }] });
  const found = checkPlan(long, { footage }).filter((finding) => finding.id === 'ask-question');
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.match(found[0].what, /3 lines/);
  // The longest question a plan keeps (LOOK.ask.max letters, wide ones) takes three lines at most.
  assert.ok(askRows('W'.repeat(6) + ' ' + 'Which Instagram reels did best, and why?'.slice(0, LOOK.ask.max - 7)) <= 3);
  assert.ok(read({ ...raw(), hooks: [{ ...raw().hooks[0], ask: 'x '.repeat(40) }] }).hooks[0].ask.length <= LOOK.ask.max);
});

test("an answer the recording does not show is told: the recording's lit figure is what is drawn", () => {
  const plan = read({ ...raw(), hooks: [{ ...raw().hooks[0], answer: '1,922 views' }] });
  assert.ok(plan.hooks[0].band_visual);
  const found = checkPlan(plan, { footage }).find((finding) => finding.id === 'ask-answer');
  assert.ok(found, 'told');
  assert.match(found.fix, /41/);
  assert.ok(!checkPlan(read(raw()), { footage }).some((finding) => finding.id === 'ask-answer'), 'the same figure is fine');
});

test('the recording of a question is lit from frame 0, and the shot after it goes on from it, lit, with no second tick', () => {
  const recording = { camera: { keys: [], mark: { box: { x: 1, y: 2, w: 3, h: 4 }, at: 1.4, on: '41' } }, offset: 0 };
  const lit = litFromStart(recording);
  assert.deepEqual(lit.camera.mark, { box: { x: 1, y: 2, w: 3, h: 4 }, at: 0, lit: true });
  assert.equal(recording.camera.mark.at, 1.4, 'the band itself is not changed');
  assert.equal(litFromStart({ camera: { keys: [], mark: null } }).camera.mark, null);
  // The card only when no figure was found to light, and the plan has an answer to write.
  assert.equal(answerOnCard({ style: 'ask', answer: '41 saves' }, null), true);
  assert.equal(answerOnCard({ style: 'ask', answer: '41 saves' }, recording.camera.mark), false);
  assert.equal(answerOnCard({ style: 'ask', answer: null }, null), false);
  assert.equal(answerOnCard({ style: 'typed', answer: '41 saves' }, null), false);
  // The next shot goes on from it only when it plays the recording the answer showed.
  assert.equal(goesOnFrom({ asked: 'demo.mp4' }, { kind: 'footage', file: 'demo.mp4' }), true);
  assert.equal(goesOnFrom({ asked: 'demo.mp4' }, { kind: 'footage', file: 'other.mp4' }), false);
  assert.equal(goesOnFrom({ card: true }, { kind: 'footage', file: 'demo.mp4' }), false);
  assert.equal(goesOnFrom(null, { kind: 'footage', file: 'demo.mp4' }), false);
  // A highlighter already drawn lands no tick; one that lands later does.
  const events = (mark) => shotEvents({ start: 4, frame: { recording: { camera: { keys: [], mark }, offset: 0 } } }).filter((event) => event.kind === 'tick');
  assert.deepEqual(events(lit.camera.mark), []);
  assert.equal(events(recording.camera.mark).length, 1);
});

test("a question's recording stands under a tab that names it the answer, in the ad's language, from frame 0", () => {
  const plan = read(raw());
  const timeline = buildTimeline(plan, 'h1', takes(plan));
  const segment = timeline.segments[0];
  const layout = layoutOf(segment, { notice: timeline.notice });
  segment.frame = { band: layout.band, recording: { camera: { keys: [], mark: null } } };
  const first = onScreen(buildAss(timeline), 0);
  assert.ok(first.includes('THE ANSWER'), first);
  // The band leaves the tab its room under the line said.
  assert.ok(layout.band - layout.caption >= 150, JSON.stringify(layout));
  const es = read({ ...raw(), language: 'es', hooks: [{ ...raw().hooks[0], say: 'Tu mejor post, con un solo prompt.', ask: '¿Qué post funcionó mejor?' }] });
  const spanish = buildTimeline(es, 'h1', takes(es));
  spanish.segments[0].frame = { band: layoutOf(spanish.segments[0], { notice: spanish.notice }).band, recording: { camera: { keys: [], mark: null } } };
  assert.ok(onScreen(buildAss(spanish), 0).includes('LA RESPUESTA'));
});

test("a card's words slam in on their own pops, and a page turns on its first word as it is said", () => {
  // A card opening: each word appears when its pop sounds, small ones too ("to").
  const plan = read({ ...raw(), hooks: [{ id: 'h1', style: 'card', format: 'card', say: 'Five hours to post, every week.', show: 'Five hours to post' }] });
  const timeline = buildTimeline(plan, 'h1', takes(plan));
  const { landed } = { landed: [] };
  const script = buildAss(timeline, { landed });
  const to = timeline.segments[0].words.find((word) => word.text === 'to');
  const atTo = onScreen(script, to.start + 0.08).split(' ');
  assert.ok(atTo.includes('to'), atTo.join(' '));
  // A caption page that starts on a small word turns as it is said, the word after it with it.
  const value = raw();
  value.beats[0].say = 'AI writes it. I post it. OK?';
  const caption = read(value);
  const cut = buildTimeline(caption, 'h1', takes(caption));
  const shot = cut.segments.find((segment) => segment.id === 'b1');
  const i = shot.words.find((word) => word.text === 'I');
  const shown = onScreen(buildAss(cut), i.start + 0.08).split(' ');
  assert.ok(shown.includes('I') && shown.includes('post'), shown.join(' '));
});
