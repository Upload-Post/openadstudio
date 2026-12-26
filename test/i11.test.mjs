// Stage I11: what the fifth real run showed (notes I11). The proof card keeps moving to its end, drafts timed at the
// voice's own pace, a setup shot over about 3 s named, the person's window off unless the owner asks and its price
// said, the window inside the safe area, a date never parted in captions, every draft's sheet listed, the scene guide
// whole, the winning post named on the answer and light glass where no figure is lit. No network, no fal, no brain.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-i11-test-'));
process.env.OPENADSTUDIO_HOME = dir;
process.env.OPENADSTUDIO_HYPERFRAMES = join(dir, 'no-hyperframes');
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
const realFetch = globalThis.fetch;
globalThis.fetch = async () => {
  throw new Error('No network in tests.');
};
after(() => {
  globalThis.fetch = realFetch;
  rmSync(dir, { recursive: true, force: true });
});

const studio = await import('../server/studio.mjs');
const { checkPlan, checkLayout, priceFindings, pricedInNotes, PLAN } = await import('../server/check.mjs');
const creative = await import('../server/creative.mjs');
const {
  LOOK,
  SAFE,
  PACE,
  VOICE_PACE,
  bindsNext,
  keepsWith,
  buildAss,
  buildTimeline,
  cornerPlace,
  costLines,
  draftTakes,
  editPlan,
  evenWords,
  guessSeconds,
  keepPaid,
  layoutOf,
  normalizePlan,
  pagesOf,
  postName,
  windowAfter,
  windowEverywhere,
  chosenFromBefore,
  choicesAfter,
  faceOf,
  estimateCost,
  shotSeconds,
  shownTimes,
  tokensOf,
  versionKey,
  voicePace,
} = creative;

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const writeJson = (file, value) => {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
};
const waitFor = async (check, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting.');
};

const footage = [{ name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true }];
const rec = (from, to) => ({ kind: 'footage', file: 'demo.mp4', from, to });
// The fifth run's plan, its lines as they were (S/measure5).
const RESULT = 'Upload-Post connects Claude to your Instagram. Your Oct 8 reel won on saves and shares.';
const base = (extra = {}) => ({
  language: 'en',
  voice: { name: 'Jessica' },
  presenter: { look: 'A woman in her thirties at a desk.', frame: 'waist', close: true },
  hook_visual: { kind: 'presenter' },
  hooks: [
    { id: 'h1', style: 'ask', format: 'ask', say: 'Which of your reels actually won this month?', ask: 'Which reel won this month?', answer: '1,646 reach, 41 saves' },
    { id: 'h2', say: 'One prompt reads your Instagram numbers.', show: 'One prompt' },
  ],
  beats: [
    { role: 'result', say: RESULT, show: '41 saves, 18 shares', key: 'Oct 8 reel', visual: { ...rec(20, 28), focus: { x: 0.1, y: 0.4, w: 0.4, h: 0.2 } } },
    { role: 'setup', say: 'Set it up once: one name, one URL.', visual: rec(2, 7) },
    { role: 'how', say: 'Then ask Claude in plain English.', visual: rec(10, 14) },
    { role: 'proof', say: 'An automation specialist, on hours of manual work.', visual: { kind: 'proof', quote: 'Saved me hours of manual work every week, and it just runs.', by: 'Ana Ruiz', stars: 5 } },
    { role: 'offer', say: 'Start free at acme.com. No card needed.', visual: { kind: 'card', title: 'Acme', line: 'Start free', url: 'acme.com' } },
  ],
  caption: 'Try it.',
  landing_url: 'https://acme.com/',
  call_to_action: 'SIGN_UP',
  ...extra,
});
const planOf = (raw) => {
  const out = normalizePlan(raw, footage);
  assert.deepEqual(out.problems, []);
  return out.plan;
};
const takesOf = (plan, seconds = 3.4) => Object.fromEntries([...plan.hooks, ...plan.beats].filter((line) => line.say).map((line) => [line.id, { seconds, words: evenWords(line.say, seconds) }]));
const sec = (time) => {
  const [h, m, rest] = time.split(':');
  return Number(h) * 3600 + Number(m) * 60 + Number(rest);
};

// ------------------------------------------------------------------ 1: the proof card keeps moving

/** The stretches of [from, to] in which some event of `script` moves, fades or changes (its \move, \t and \fad). */
function moving(script, from, to) {
  const spans = [];
  for (const line of script.split('\n').filter((one) => one.startsWith('Dialogue:'))) {
    const [, a, b] = line.split(',');
    const start = sec(a);
    const end = sec(b);
    if (end <= from || start >= to) continue;
    spans.push([start, start + 0.05], [end - 0.05, end]);
    for (const [, t1, t2] of line.matchAll(/\\move\([^,]+,[^,]+,[^,]+,[^,]+,(\d+),(\d+)\)/g)) spans.push([start + Number(t1) / 1000, start + Number(t2) / 1000]);
    for (const [, t1, t2] of line.matchAll(/\\t\((\d+),(\d+),/g)) spans.push([start + Number(t1) / 1000, start + Number(t2) / 1000]);
    for (const [, fin] of line.matchAll(/\\fad\((\d+),\d+\)/g)) spans.push([start, start + Number(fin) / 1000]);
  }
  return spans;
}
/** The longest stretch of [from, to] in which nothing moves. */
function longestStill(spans, from, to) {
  let longest = 0;
  let still = from;
  for (let at = from; at <= to; at += 0.02) {
    if (spans.some(([a, b]) => a <= at + 1e-9 && b >= at - 1e-9 && b - a > 0.001)) still = at;
    longest = Math.max(longest, at - still);
  }
  return longest;
}

test('the proof card goes on moving to its last frame, however long it lasts (notes I11 1)', () => {
  assert.deepEqual([LOOK.proof.rate, LOOK.proof.drift], [10, 40]);
  for (const seconds of [3.2, 4.2, 6, 9]) {
    const plan = planOf(base({ hooks: [base().hooks[1]] }));
    const timeline = buildTimeline(plan, 'h2', takesOf(plan, seconds));
    const proof = timeline.segments.find((segment) => segment.visual?.kind === 'proof');
    const script = buildAss(timeline);
    const end = proof.start + proof.seconds;
    const still = longestStill(moving(script, proof.start, end), proof.start, end - 0.05);
    // The made card held 3.1 s still: now no stretch of 1.5 s or more, nor of 1 s.
    assert.ok(still < 1, `${seconds} s: ${still.toFixed(2)} s still`);
    // The card's own shape sinks until the shot ends, inside the safe area.
    const card = script.split('\n').filter((line) => line.includes(',Shape,') && line.includes('\\move(120,') && sec(line.split(',')[1]) >= proof.start - 0.05);
    const last = card.at(-1);
    assert.ok(Math.abs(sec(last.split(',')[2]) - end) < 0.05, last);
    const [, x1, y1, x2, y2] = /\\move\(([\d.]+),([\d.]+),([\d.]+),([\d.]+)/.exec(last).map(Number);
    assert.equal(x1, x2);
    assert.ok(y2 > y1 && y2 - y1 <= LOOK.proof.drift, `${y1} to ${y2}`);
  }
});

// ------------------------------------------------------------------ 2: drafts at the voice's pace

test('a line with no take yet is timed at its voice’s pace, moved toward the takes it has (notes I11 2)', () => {
  assert.deepEqual(VOICE_PACE, { Jessica: 1.05 });
  const plan = planOf(base());
  assert.equal(voicePace(plan), 1.05);
  assert.equal(voicePace(planOf(base({ voice: { name: 'Chris' } }))), 1);
  // "Then ask Claude in plain English." was 3.2 s made: at 1.05 its guess comes closer.
  const how = plan.beats.find((beat) => beat.role === 'how');
  assert.ok(shotSeconds(how.say, 'footage', plan) > shotSeconds(how.say, 'footage'));
  assert.ok(Math.abs(guessSeconds(how.say, 1.05) - guessSeconds(how.say) * 1.05) < 1e-9);
  // Takes on disk 20 % longer than counted pull the pace up, weighed against the four lines the table stands for.
  const long = Object.fromEntries(plan.beats.slice(0, 4).map((beat) => [beat.id, { seconds: (guessSeconds(beat.say) / PACE) * 1.2, words: [] }]));
  assert.equal(voicePace(plan, long), Math.round(((1.05 * 4 + 1.2 * 4) / 8) * 1000) / 1000);
  // A silent stand-in measures nothing; a take far off is held to 1.4.
  const silent = Object.fromEntries(Object.entries(long).map(([id, take]) => [id, { ...take, silent: true }]));
  assert.equal(voicePace(plan, silent), 1.05);
  assert.equal(voicePace(plan, { [plan.beats[0].id]: { seconds: 99, words: [] } }), Math.round(((1.05 * 4 + 1.4) / 5) * 1000) / 1000);
  // A draft's silent line lasts what that pace says.
  const { takes } = draftTakes(plan, 'h2', {});
  assert.ok(Math.abs(takes.h2.seconds - guessSeconds(plan.hooks[1].say, 1.05) / PACE) < 1e-9);
});

// ------------------------------------------------------------------ 3: one shot of setup, about 3 s

test('a setup shot over about 3 s is named, the ask shot is not setup (notes I11 3)', () => {
  assert.equal(PLAN.setupShot, 3);
  const plan = planOf(base());
  const found = checkPlan(plan, { footage });
  const long = found.filter((one) => one.id === 'setup-long');
  // The fifth run's "Set it up once: one name, one URL." lasted 4.2 s made and 6.6 s with the how shot: it went unnamed.
  assert.equal(long.length, 1);
  assert.equal(long[0].shot, plan.beats[1].id);
  assert.match(long[0].what, /sets things up for about 4\.\d s; one shot of setup is about 3 s at most/);
  // A shorter one passes, and the question asked is never counted as setup.
  const short = planOf(base({ beats: base().beats.map((beat) => (beat.role === 'setup' ? { ...beat, say: 'One URL connects it.' } : beat)) }));
  assert.deepEqual(checkPlan(short, { footage }).filter((one) => one.id === 'setup-long'), []);
  // Timed from the made video when there is one: 3.1 s is under the limit.
  const timeline = buildTimeline(plan, 'h2', { ...takesOf(plan, 2.2) });
  assert.deepEqual(checkPlan(plan, { footage, timelines: { h2: timeline } }).filter((one) => one.id === 'setup-long'), []);
  const planning = readFileSync(new URL('../agent/tasks/plan-creatives.md', import.meta.url), 'utf8');
  assert.match(planning, /one connect shot is about 3 seconds at most/);
  assert.match(planning, /Asking the product the question .* is not setup: it is the product used, and it belongs with the result/);
});

// ------------------------------------------------------------------ 4: the person's window

test('the round window is off unless the owner chose it, on one short shot, with its price in the notes (notes I11 4)', () => {
  const everywhere = planOf(base({ presenter: { ...base().presenter, corner: true } }));
  assert.equal(everywhere.chosen, undefined, 'the brain cannot say the owner chose it');
  const ids = (plan) => checkPlan(plan, { footage }).filter((one) => /^corner/.test(one.id)).map((one) => `${one.level} ${one.id}`);
  assert.ok(ids(everywhere).includes('warn corner'));
  // The page's tick is the owner's choice: it is kept, and the brain's change cannot take it off.
  const ticked = editPlan(planOf(base()), { presenter: { corner: true } });
  assert.deepEqual(ticked.chosen, { corner: true });
  assert.ok(!checkPlan(ticked, { footage }).some((one) => one.id === 'corner' && /did not ask/.test(one.what)));
  assert.equal(editPlan(ticked, { presenter: { corner: false } }).chosen, undefined);
  // One short shot, its price in the notes: nothing to say. Two, or one long, or no price: named.
  const one = (beats, notes = ['The window on the result shot adds one clip, about $0.27.']) => planOf(base({ beats, notes }));
  const marked = base().beats.map((beat) => (beat.role === 'how' ? { ...beat, corner: true } : beat));
  assert.deepEqual(ids(one(marked)), []);
  assert.deepEqual(ids(one(marked, [])), ['warn corner-price']);
  assert.ok(ids(one(base().beats.map((beat) => (['how', 'setup'].includes(beat.role) ? { ...beat, corner: true } : beat)))).includes('warn corner'));
  assert.ok(ids(one(base().beats.map((beat) => (beat.role === 'result' ? { ...beat, corner: true } : beat)))).includes('warn corner'), 'a 6 s shot is too long for it');
  // keepPaid: a window taken away stays away unless the owner chose it.
  const off = structuredClone(everywhere);
  off.presenter.corner = false;
  assert.equal(keepPaid(off, everywhere).presenter.corner, false);
  assert.equal(keepPaid({ ...off, chosen: undefined }, { ...everywhere, chosen: { corner: true } }).presenter.corner, true);
});

test('a version over $1 is the planner’s to fix or to justify in notes (notes I11 4)', () => {
  const plan = planOf(base());
  const clip = (face, usd) => ({ kind: 'presenter', face, usd });
  const priced = { h1: { usd: 1.13, items: [clip('corner', 0.3), clip('corner', 0.3), clip('corner', 0.3), clip('full', 0.2)] }, h2: { usd: 0.9, items: [clip('full', 0.8)] } };
  const found = priceFindings(plan, priced);
  assert.deepEqual(found.map((one) => `${one.level} ${one.shot}`), ['fail h1']);
  assert.match(found[0].fix, /Or, if it is worth it, say in notes what this version costs and why\./);
  const told = { ...plan, notes: ['Version 1 costs $1.13 with the person in the window on 3 shots; the owner wants the face.'] };
  assert.equal(pricedInNotes(told), true);
  assert.equal(pricedInNotes({ ...plan, notes: ['Check the $ sign.'] }), false);
  // The product's own price is not the version's (review of I11).
  for (const note of ['The free plan costs $0; paid plans from $24/mo, the landing page shows the price.', 'Pro is $16 per month: the voice says the price.', 'Upload-Post costs $16 a month, so the close says Start free.']) assert.equal(pricedInNotes({ ...plan, notes: [note] }), false, note);
  assert.equal(pricedInNotes({ ...plan, notes: ['The window on the result shot adds one clip, about $0.27.'] }), true);
  assert.equal(priceFindings(told, priced)[0].level, 'warn');
});

test('the bill gives the window’s clips a line of their own (notes I11 4)', () => {
  const { lines, usd } = costLines([
    { kind: 'presenter', face: 'full', usd: 0.29, seconds: 3 },
    { kind: 'presenter', face: 'corner', usd: 0.27, seconds: 3 },
    { kind: 'presenter', face: 'corner', usd: 0.26, seconds: 3 },
    { kind: 'voice', usd: 0.13 },
  ]);
  const window = lines.find((line) => line.window);
  assert.deepEqual(window, { label: 'Presenter clips in the round window', usd: 0.53, count: 2, window: true });
  assert.ok(lines.some((line) => !line.window && /presenter/i.test(line.label) && line.count === 1 && line.usd === 0.29));
  assert.equal(usd, 0.95);
});

test('the window with its ring is inside the safe area on either side, and a check says so when it is not (notes I11 4)', () => {
  const { ring } = LOOK.corner;
  for (const place of [cornerPlace(700), cornerPlace(1000), cornerPlace(null, 358), cornerPlace(700, undefined, { side: 'right' })]) {
    assert.ok(place.x - ring >= SAFE.left, JSON.stringify(place));
    assert.ok(place.x + place.size + ring <= SAFE.right, JSON.stringify(place));
    assert.ok(place.y - ring >= SAFE.top, JSON.stringify(place));
  }
  assert.ok(LOOK.corner.right.wrap <= LOOK.corner.right.x - 24, 'the caption wraps before the window');
  const plan = planOf(base());
  const timeline = buildTimeline(plan, 'h2', takesOf(plan));
  const shot = timeline.segments.findIndex((segment) => segment.kind === 'footage');
  const framed = (corner) => ({ ...timeline, segments: timeline.segments.map((segment, index) => (index === shot ? { ...segment, frame: { corner, recording: { lit: null } } } : segment)) });
  const ids = (corner) => checkLayout(plan, framed(corner)).filter((one) => one.id === 'window-outside').map((one) => `${one.level} ${one.shot}`);
  assert.deepEqual(ids({ x: 744, y: 322 }), [`fail ${timeline.segments[shot].id}`], 'where it was in I10: past the right edge');
  assert.deepEqual(ids({ x: 714, y: 322, size: 240 }), []);
});

test('a window that goes on from the shot before does not fade in again, nor jump (notes I11 4, review)', () => {
  const left = (y) => ({ side: 'left', x: LOOK.corner.x, y, size: LOOK.corner.size });
  const right = { side: 'right', x: LOOK.corner.right.x, y: 318, size: LOOK.corner.right.size };
  // New to the shot: it enters, as the camera lands when the shot opens wide.
  assert.deepEqual(windowAfter(left(800), null, { wide: true, arrives: 0.9 }), { ...left(800), enters: true, at: 0.9 });
  // In the same place: simply there.
  assert.deepEqual(windowAfter(left(800), left(800), { wide: true, arrives: 0.9 }), { ...left(800), enters: false, at: 0 });
  assert.deepEqual(windowAfter(right, right), { ...right, enters: false, at: 0 });
  // Lower before: it stays there, clear of this shot's lit lines too.
  assert.deepEqual(windowAfter(left(780), left(900)), { ...left(900), enters: false, at: 0 });
  // Higher before: it glides down from there.
  assert.deepEqual(windowAfter(left(900), left(780)), { ...left(900), enters: false, at: 0, from: 780 });
  // To the other side (a wide view keeps it in the words band): it comes in there at once, never slides across.
  assert.deepEqual(windowAfter(right, left(800), { wide: true, arrives: 0.9 }), { ...right, enters: true, at: 0 });
  assert.equal(windowAfter(null, left(800)), null);
});

test('only the owner chooses the window over every shot: a planner’s is neither drawn nor paid (review of I11)', () => {
  const plan = planOf(base({ presenter: { ...base().presenter, corner: true } }));
  const recording = plan.beats.find((beat) => beat.role === 'setup');
  assert.equal(windowEverywhere(plan), false);
  assert.equal(faceOf(plan, recording), null);
  assert.equal(estimateCost(plan).items.filter((item) => item.kind === 'presenter' && item.face === 'corner').length, 0);
  assert.equal(versionKey(plan, 'h1'), versionKey(planOf(base()), 'h1'), 'and the version is the one without it');
  const chosen = { ...plan, chosen: { corner: true } };
  assert.equal(faceOf(chosen, recording), 'corner');
  assert.ok(estimateCost(chosen).items.some((item) => item.kind === 'presenter' && item.face === 'corner'));
  // A plan saved before the choice was recorded: its window was the tick's, read once as the owner's.
  assert.deepEqual(chosenFromBefore({ presenter: { corner: true } }), { presenter: { corner: true }, chosen: { corner: true } });
  assert.equal(chosenFromBefore({ presenter: { corner: true }, chosen: {} }), null);
  assert.equal(chosenFromBefore({ presenter: {} }), null);
  // The owner's window makes a dear version their choice: a warning, not a problem for the planner.
  const clip = (face, usd) => ({ kind: 'presenter', face, usd });
  const priced = { h1: { usd: 1.4, items: [clip('corner', 0.4), clip('corner', 0.4), clip('full', 0.3)] }, h2: { usd: 1.2, items: [clip('full', 0.8)] } };
  assert.ok(priceFindings(plan, priced).some((one) => one.level === 'fail'));
  assert.ok(priceFindings(chosen, priced).every((one) => one.level === 'warn'));
  // The plan check says the planner's window is left out.
  assert.match(checkPlan(plan, { footage }).find((one) => one.id === 'corner').what, /left out of the cut/);
});

test('the owner’s words in the chat decide the window, either way (review of I11)', () => {
  const kept = [{ presenter: { clip: 'me.mp4' } }, { presenter: { corner: true } }];
  const off = { presenter: { look: 'x' } };
  const on = { presenter: { look: 'x', corner: true } };
  assert.deepEqual(choicesAfter(kept, 'Remove the round window.', off), [{ presenter: { clip: 'me.mp4' } }]);
  assert.deepEqual(choicesAfter(kept, 'Make the hook punchier.', off), kept, 'words about something else keep it');
  assert.deepEqual(choicesAfter(kept, null, off), kept, 'the second opinion keeps it');
  assert.deepEqual(choicesAfter([], 'Keep me on screen the whole time.', on), [{ presenter: { corner: true } }]);
  assert.deepEqual(choicesAfter([], 'Keep me on screen the whole time.', off), []);
  // keepPaid with the owner's words: their window taken off takes the choice with it.
  const before = planOf(base({ presenter: { ...base().presenter, corner: true }, chosen: { corner: true } }));
  const after = structuredClone(before);
  delete after.presenter.corner;
  assert.equal(keepPaid(after, before, { owner: true }).chosen, undefined);
  assert.deepEqual(keepPaid(after, before).chosen, { corner: true });
});

// ------------------------------------------------------------------ 5: captions keep a phrase whole

const OPTIONS = (right) => ({ em: LOOK.type.caption.em, pitch: LOOK.type.caption.pitch, capTop: 300, perLine: 5, left: LOOK.text.left, right, column: right });

test('a date stays whole in captions, and no page ends on a word that needs the next (notes I11 5)', () => {
  const texts = tokensOf(RESULT).map((token) => token.text);
  const at = (word) => texts.indexOf(word);
  assert.equal(bindsNext(texts, at('Oct')), true);
  assert.equal(bindsNext(texts, at('8')), true);
  assert.equal(bindsNext(texts, at('reel')), false);
  assert.equal(bindsNext(['Oct,', '8'], 0), false);
  assert.equal(bindsNext(['8', 'de', 'octubre'], 0), true);
  assert.equal(bindsNext(['8', 'de', 'octubre'], 1), true, 'the de with its month');
  assert.equal(bindsNext(['lo', 'de', 'octubre'], 1), false);
  assert.equal(bindsNext(['41', 'saves'], 0), false, 'a figure that counts still comes as it is said');
  assert.equal(keepsWith(['41', 'saves'], 0), true, 'but shares its line');
  assert.equal(keepsWith(['41', 'and'], 0), false);
  for (const right of [LOOK.text.right, LOOK.corner.right.wrap, 624]) {
    const tokens = tokensOf(RESULT).map((token, index) => ({ ...token, start: index * 0.3, ...(['Oct', '8', 'reel'].includes(token.text) ? { key: true } : {}) }));
    const pages = pagesOf(tokens, OPTIONS(right), 2);
    const lines = pages.flatMap((page) => page.map((line) => line.map(({ index }) => tokens[index].text)));
    const where = (word) => lines.findIndex((line) => line.includes(word));
    // "Oct 8 reel" on one line, never "Your Oct" / "8 reel".
    assert.equal(where('Oct'), where('8'), `${right}: ${JSON.stringify(lines)}`);
    assert.equal(where('8'), where('reel'), `${right}: ${JSON.stringify(lines)}`);
    for (const page of pages) {
      const last = page.at(-1).at(-1).index;
      if (last === tokens.length - 1) continue;
      assert.ok(!['Oct', '8', 'on', 'Your', 'your', 'to'].includes(tokens[last].text), `${right}: a page ends on "${tokens[last].text}"`);
    }
    // Never "won" alone on screen: it comes up with the words after it, or after other words of its page.
    const times = shownTimes(tokens, pages);
    const page = pages.find((one) => one.flat().some(({ index }) => tokens[index].text === 'won'));
    const words = page.flat().map(({ index }) => index);
    const won = at('won');
    assert.ok(words[0] !== won || words.slice(1).some((index) => times[index] <= times[won] + 1e-9), `${right}: "won" alone`);
    // "Your" never shows before "Oct", nor "Oct" before "8 reel".
    assert.ok(times[at('Your')] >= times[at('Oct')] - 1e-9 || times[at('Your')] === times[at('reel')]);
    assert.equal(times[at('Oct')], times[at('reel')]);
  }
});

test('a Spanish date is never parted across pages, at any width (review of I11)', () => {
  for (const line of ['Tu reel del 8 de octubre ganó por guardados.', 'Claude encontró tu reel del 8 de octubre en segundos.', 'Mira tu reel del 18 de septiembre ahora.']) {
    for (const right of [LOOK.text.right, LOOK.corner.right.wrap, 624]) {
      const tokens = tokensOf(line).map((token, index) => ({ ...token, start: index * 0.3 }));
      const pages = pagesOf(tokens, OPTIONS(right), 2);
      const pageOf = (word) => pages.findIndex((page) => page.flat().some(({ index }) => tokens[index].text === word));
      const day = tokens.find((token) => /^\d+$/.test(token.text)).text;
      const month = tokens.find((token) => /bre$/.test(token.text)).text;
      assert.equal(pageOf(day), pageOf(month), `${right}: ${JSON.stringify(pages.map((page) => page.map((one) => one.map(({ index }) => tokens[index].text).join(' '))))}`);
    }
  }
});

test('a small word is never alone on a page of the close (review of I11: "Start free" / "at" / "upload-post.com.")', () => {
  for (const [line, em] of [['Start free at upload-post.com.', 88], ['Try it free at upload-post.com today.', 88], ['Start free at upload-post.com.', 78]]) {
    const tokens = tokensOf(line).map((token, index) => ({ ...token, start: index * 0.3, end: index * 0.3 + 0.28 }));
    const pages = pagesOf(tokens, { em, pitch: Math.round(em * 1.17), capTop: 404, perLine: 5, left: 136, right: 944, column: null }, 1);
    const texts = pages.map((page) => page.flat().map(({ index }) => tokens[index].text).join(' '));
    for (const text of texts) assert.ok(!['at', 'it', 'to', 'the'].includes(text), `${line}: ${JSON.stringify(texts)}`);
  }
});

test('in the cut, "Oct 8 reel" is on screen whole and boxed as it is said (notes I11 5)', () => {
  const plan = planOf(base());
  const timeline = buildTimeline(plan, 'h2', takesOf(plan, 5));
  const script = buildAss(timeline);
  const result = timeline.segments.find((segment) => segment.say === RESULT || segment.id === plan.beats[0].id);
  const words = script.split('\n').filter((line) => line.startsWith('Dialogue:') && /,Caption,|,Key,/.test(line) && sec(line.split(',')[1]) >= result.start - 0.01 && sec(line.split(',')[1]) < result.start + result.seconds);
  const shownAt = (word) => {
    const line = words.find((one) => one.endsWith(`}${word}`));
    assert.ok(line, `${word} in the cut`);
    const held = /\\alpha&HFF&\\t\((\d+),/.exec(line);
    return sec(line.split(',')[1]) + (held ? Number(held[1]) / 1000 : 0);
  };
  assert.ok(Math.abs(shownAt('Oct') - shownAt('8')) < 0.01 && Math.abs(shownAt('8') - shownAt('reel')) < 0.01);
});

// ------------------------------------------------------------------ 6, 7: what the brain is told and shown

test('the scene guide holds what the variables are, and the prompts say where search works (notes I11 6)', () => {
  const scenes = readFileSync(new URL('../agent/guides/scenes.md', import.meta.url), 'utf8');
  assert.match(scenes, /no `data-composition-variables`/);
  assert.match(scenes, /that note does not apply here/);
  assert.match(scenes, /do not look for it/);
  for (const task of ['plan-creatives', 'revise-creatives']) {
    assert.match(readFileSync(new URL(`../agent/tasks/${task}.md`, import.meta.url), 'utf8'), /search \(Grep, Glob\) and write only inside this workspace/);
  }
});

test('a round of drafts lists every sheet the brain must open, and the guide says to open them all (notes I11 7)', async () => {
  writeJson(join(studio.creativeDir(), 'plan.json'), base());
  const draft = join(studio.creativeDir(), 'draft');
  const cut = async (hooks) => {
    for (const hook of hooks) {
      writeJson(join(draft, `${hook}.json`), { hook, seconds: 20, version_hash: `v-${hook}` });
      writeFileSync(join(draft, `${hook}-sheet.png`), 'png');
    }
  };
  const stop = studio.watchDrafts('default', { cut, tick: 20 });
  const ready = () => (existsSync(join(draft, 'ready.json')) ? read(join(draft, 'ready.json')) : null);
  try {
    writeJson(join(draft, 'ask.json'), { round: 1, hooks: ['h1', 'h2'] });
    const done = await waitFor(() => ready()?.status === 'done' && ready());
    assert.deepEqual(done.look_at, ['creative/draft/h1-sheet.png', 'creative/draft/h2-sheet.png']);
    assert.match(done.look, /^Open all 2 sheets in look_at before you change the plan, ask again or finish: h1-sheet\.png, h2-sheet\.png\./);
  } finally {
    stop();
  }
  rmSync(draft, { recursive: true, force: true });
  const checking = readFileSync(new URL('../agent/guides/checking.md', import.meta.url), 'utf8');
  assert.match(checking, /`look_at` lists every sheet of the round/);
  assert.match(checking, /Say a draft was checked only when you opened its sheet/);
});

// ------------------------------------------------------------------ 8: the post named, light glass

test('the answer’s tab names the post the plan names, else says the answer (notes I11 8)', () => {
  const plan = planOf(base());
  assert.equal(postName(plan, plan.hooks[0]), 'Oct 8 reel');
  assert.equal(postName(planOf(base({ beats: base().beats.map((beat) => (beat.role === 'result' ? { ...beat, key: undefined, show: '41 saves', say: 'Your reel from Oct. 8 won on saves.' } : beat)) }))), 'Oct. 8');
  assert.equal(postName({ beats: [{ role: 'result', say: 'Tu reel del 8 de octubre ganó.' }], hooks: [] }), '8 de octubre');
  assert.equal(postName({ beats: [{ role: 'result', say: 'It found your best post.' }], hooks: [] }), null);
  // Words that look like a month are not a post's name (review of I11), nor a date another shot says.
  const said = (say, extra = []) => postName({ language: 'en', hooks: [], beats: [...extra.map((one) => ({ say: one })), { role: 'result', say }] });
  for (const say of ['Find out 3 posts that won.', 'Posted two weeks ago 1,646 reach.', 'You may 2x your reach.', 'May 2x your reach.', 'Gen 2 reels are here.']) assert.equal(said(say), null, say);
  assert.equal(said('It found your best post.', ['Since May 3 it posted daily.']), null);
  assert.equal(said('Your Mar 3 post won.'), 'Mar 3 post');
  const tab = (value) => {
    const timeline = buildTimeline(value, 'h1', takesOf(value));
    const segment = timeline.segments[0];
    segment.frame = { band: layoutOf(segment, { notice: timeline.notice }).band, recording: { camera: { keys: [], mark: null } } };
    return buildAss(timeline)
      .split('\n')
      .filter((line) => line.startsWith('Dialogue:') && !line.includes('\\p1') && sec(line.split(',')[1]) < 0.01)
      .map((line) => line.slice(line.lastIndexOf('}') + 1))
      .join(' ');
  };
  assert.match(tab(plan), /OCT 8 REEL/);
  const unnamed = planOf(base({ beats: base().beats.map((beat) => (beat.role === 'result' ? { ...beat, key: undefined, show: '41 saves', say: 'It won on saves and shares.' } : beat)) }));
  assert.match(tab(unnamed), /THE ANSWER/);
  // With no figure found on the recording the answer is on its card: the card names the post first.
  const timeline = buildTimeline(plan, 'h1', takesOf(plan));
  timeline.segments[0].frame = { card: true };
  const card = buildAss(timeline).split('\n').filter((line) => line.startsWith('Dialogue:') && !line.includes('\\p1') && sec(line.split(',')[1]) < 0.01).map((line) => line.slice(line.lastIndexOf('}') + 1)).join(' ');
  assert.match(card, /Oct 8 reel, .*41/);
});

test('the glass is light where no figure is lit, dark only around one (notes I11 8)', () => {
  const { screen } = LOOK.glass;
  // Lighter, and blurred enough that its other lines stay texture (review of I11: at 1.5 they read cut mid-word).
  assert.ok(screen.dim > LOOK.glass.dim * 2 && screen.blur >= 3 && screen.share >= 0.25, JSON.stringify(LOOK.glass));
  // A shot whose words name a figure keeps the dark glass around its highlighter; a setup or the prompt lit does not.
  assert.equal(studio.litFigure('41 saves, 18 shares'), true);
  assert.equal(studio.litFigure('1,922 views'), true);
  for (const show of ['One URL', 'One question', 'Plain English', null]) assert.equal(studio.litFigure(show), false, show);
  // A shot is about a figure when it is the result or any of its words name one (review of I11: "Your real numbers"
  // over a lit "1,922 views" got the light glass).
  const plan = planOf(base());
  const shot = (role) => ({ id: plan.beats.find((beat) => beat.role === role).id, show: plan.beats.find((beat) => beat.role === role).show });
  assert.equal(studio.figureShot({ ...shot('result'), show: 'Your real numbers', say: 'Claude names your best post.' }, plan), true);
  assert.equal(studio.figureShot({ ...shot('setup'), say: 'It had 1,922 views.' }, plan), true);
  assert.equal(studio.figureShot({ ...shot('setup'), say: 'Set it up once: one name, one URL.' }, plan), false);
  assert.equal(studio.figureShot({ ...shot('how'), say: 'Then ask Claude in plain English.' }, plan), false);
});

test('the glass the band is cut with: dark around a figure, highlighter or not; light on a screen shot', async () => {
  const keys = [{ at: 0, view: { x: 100, y: 100, w: 800, h: 500 } }];
  const lights = [{ from: 0, to: 4 }];
  const filter = (figure, mark = null) => studio.bandFilter({ source: { width: 1920, height: 1080 }, top: 640, keys, lights, masks: ['2:v'], mark, figure, hl: mark ? '3:v' : null, letters: 20, field: '#FFD60A' });
  const glassOf = async (figure, mark) => (await filter(figure, mark)).chain.find((part) => part.includes('[glass]'));
  const mark = { box: { x: 200, y: 200, w: 120, h: 30 }, at: 1 };
  for (const withMark of [null, mark]) {
    assert.match(await glassOf(true, withMark), new RegExp(`colorchannelmixer=rr=${LOOK.glass.dim}:`), 'dark around a figure');
    assert.match(await glassOf(false, withMark), new RegExp(`colorchannelmixer=rr=${LOOK.glass.screen.dim}:`), 'light on a screen');
  }
  // Blurred as much as the dark glass at that size: never the half-readable 1.5.
  const sigma = async (figure) => Number((await glassOf(figure, null)).match(/gblur=sigma=([\d.]+)/)[1]);
  assert.ok((await sigma(false)) >= 0.8 * (await sigma(true)));
});

test('the cut is drawn anew: versionKey 9 makes every made version due, for free', () => {
  const plan = planOf(base());
  const source = readFileSync(new URL('../server/creative.mjs', import.meta.url), 'utf8');
  assert.match(source, /jobKey\('version', \{ v: 9,/);
  assert.match(versionKey(plan, 'h1'), /^[0-9a-f]+$/);
});
