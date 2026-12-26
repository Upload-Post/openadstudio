import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkPlan, ownVoice } from '../server/check.mjs';
import {
  LOOK,
  READING,
  SAFE,
  bandTop,
  cameraInputs,
  cents4,
  evenRow,
  evenWords,
  figuresOfText,
  glassFade,
  ledgerAdd,
  ledgerTotals,
  markOnWords,
  normalizePlan,
  paidVersions,
  readableWindow,
  readingView,
  seededLedger,
  shotCamera,
  strikeTimes,
  versionKey,
} from '../server/creative.mjs';

// What the second real run showed (notes I7), on plain values: the close view framed to be read on a phone from the
// lines of the frame, the window and the safe area down to 1480, the money paid kept, the plan told what failed.

const SOURCE = { width: 1920, height: 1080 };
const WINDOW = readableWindow(LOOK.band.top);

// An answer like the one in the measured recording: lines 1451 px wide from x 189, small letters 19 px tall, each
// word's columns known. The third line holds "41 saves, 18 shares" from 838 to 1166.
const answer = () => {
  const lines = [];
  for (let row = 0; row < 6; row += 1) {
    const y = 380 + row * 44;
    const words = [];
    for (let x = 189; x < 189 + 1451; x += 120) words.push([x, x + 100]);
    lines.push({ x: 189, y, w: 1451, h: 30, xh: 19, words });
  }
  lines[2].words = [[189, 300], [320, 440], [460, 600], [620, 820], [838, 900], [910, 1040], [1056, 1100], [1110, 1166], [1180, 1300]];
  return lines;
};
const smallOf = (view) => (19 * WINDOW.w) / (view.w * SOURCE.width);

test('the close view reads the line it is about at phone size, with its neighbours, from the start of a word', () => {
  const lines = answer();
  const mark = { x: 838 / 1920, y: 468 / 1080, w: 328 / 1920, h: 30 / 1080 };
  const visual = { kind: 'footage', file: 'demo.mp4', focus: { x: 0.08, y: 0.3, w: 0.84, h: 0.3 }, mark };
  const read = readingView(visual, { lines, source: SOURCE, window: WINDOW, language: 'en' });
  // Its small letters at READING.aim when the mark fits from a word start, never under READING.least.
  assert.ok(read.size >= READING.least - 1e-6 && read.size <= READING.aim + 1e-6, `${read.size} px`);
  near(smallOf(read.view), read.size, 0.06);
  // The view starts just before a word of the line, never in one: the line's start or one of its words' starts.
  const left = read.view.x * 1920;
  const starts = [189, ...lines[2].words.map(([start]) => start)];
  assert.ok(starts.some((start) => left <= start && start - left < 8), `starts at ${left}`);
  // The mark is whole in the view, with room after it.
  assert.ok(left <= mark.x * 1920 && (read.view.x + read.view.w) * 1920 >= (mark.x + mark.w) * 1920);
  // Its line about a third down, the line before it above, the lines after below; what is lit is that line.
  const top = read.view.y * 1080;
  const height = read.view.h * 1080;
  assert.ok(lines[1].y > top && lines[3].y + lines[3].h < top + height);
  near((lines[2].y + 15 - top) / height, READING.at, 0.02);
  near(read.spot.y, lines[2].y / 1080, 1e-4);
  // A line without a mark is read from its own start, at the aim.
  const plain = readingView({ ...visual, mark: undefined }, { lines, source: SOURCE, window: WINDOW });
  near(plain.size, READING.aim);
  near(plain.view.x * 1920, 189 - 4 / (READING.aim / 19), 0.5);
  // No line measured: the camera frames as before.
  assert.equal(readingView(visual, { lines: [{ x: 1, y: 2, w: 3, h: 4 }], source: SOURCE, window: WINDOW }), null);
});

test('a frame with lines in another language is framed clear of them when it can, and says so when it cannot', () => {
  const lines = answer().map((line, index) => ({ ...line, lang: index < 2 ? 'es' : 'en' }));
  const visual = { kind: 'footage', file: 'demo.mp4', focus: { x: 0.08, y: 0.4, w: 0.84, h: 0.2 } };
  const read = readingView(visual, { lines, source: SOURCE, window: WINDOW, language: 'en' });
  const top = read.view.y * 1080;
  // The line it reads is the first in English, and the Spanish ones above it are left out of the view.
  assert.equal(read.line.y, lines[2].y);
  assert.ok(lines[1].y + lines[1].h <= top + 1, `the view starts at ${top}`);
  assert.deepEqual(read.notes, []);
  // In Spanish, the same frame is fine as it is.
  assert.deepEqual(readingView(visual, { lines, source: SOURCE, window: WINDOW, language: 'es' }).notes, []);
});

test('text too small even up close is said, and a shot framed for reading lights its line', () => {
  const tiny = answer().map((line) => ({ ...line, xh: 4 }));
  const visual = { kind: 'footage', file: 'demo.mp4', focus: { x: 0.08, y: 0.3, w: 0.84, h: 0.3 } };
  const read = readingView(visual, { lines: tiny, source: SOURCE, window: WINDOW });
  assert.ok(read.size < READING.least);
  assert.match(read.notes[0], /under the 34 px a phone needs/);
  const file = { name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true, screen: { version: 2, letters: 30, per_second: [] } };
  const camera = shotCamera({ ...visual, from: 0, to: 4 }, { file, seconds: 4, lines: answer(), language: 'en' });
  assert.ok(camera.spot && camera.reading.size >= READING.least);
  // It opens wide and pushes in to the reading view.
  assert.ok(camera.keys[0].view.w > camera.keys.at(-1).view.w);
});

test('the readable window and the safe area run down to 1480, and the band starts on an even row', () => {
  assert.equal(SAFE.bottom, 1480);
  assert.equal(LOOK.band.bottom, 1480);
  assert.equal(LOOK.footer.top, 1480);
  assert.equal(readableWindow(640).y + readableWindow(640).h, 1480);
  // An odd row would leave a recording band of odd height, which ffmpeg cannot encode in 4:2:0 (notes I7 2).
  assert.deepEqual([881, 880, 879.4].map(evenRow), [882, 880, 880]);
  const view = { x: 0.15, y: 0.25, w: 404 / 1920, h: 280 / 1080 };
  for (let y = 240; y < 270; y += 1) assert.equal(bandTop({ held: [view], lines: [{ y, h: 11 }], source: SOURCE, framed: 857 }) % 2, 0, `line at ${y}`);
});

test('a compare opening is read unstruck first, and each old way is struck as it is said', () => {
  const before = ['Open each post’s insights', 'Copy views by hand', 'Sort them in a sheet'];
  // Not said: struck one after the other, the first at LOOK.compare.strike.first.
  assert.deepEqual(strikeTimes(before, evenWords('One prompt does all of that.', 3), 3), [0.8, 1.3, 1.8]);
  // Said: as the voice says each one, never before the first moment.
  const said = [
    { text: 'You', start: 0, end: 0.2 },
    { text: 'open', start: 0.2, end: 0.5 },
    { text: 'insights,', start: 0.5, end: 1.1 },
    { text: 'copy', start: 1.2, end: 1.5 },
    { text: 'views,', start: 1.5, end: 1.9 },
    { text: 'sort', start: 2.0, end: 2.3 },
  ];
  assert.deepEqual(strikeTimes(before, said, 4), [0.8, 1.5, 2.3]);
  assert.ok(LOOK.compare.strike.first >= 0.8);
});

test('the money paid is kept entry by entry, never reset, to a ten-thousandth, per version and per make', () => {
  let ledger = ledgerAdd(null, { usd: 0.0042, kind: 'voice', make: 'a', versions: ['h2'] });
  ledger = ledgerAdd(ledger, { usd: 0.42, kind: 'clip', make: 'a', versions: ['h2', 'h4'] });
  ledger = ledgerAdd(ledger, { usd: 0, kind: 'voice', make: 'b', versions: ['h1'] });
  ledger = ledgerAdd(ledger, { usd: 0.05, kind: 'music', make: 'b', versions: ['h1'] });
  assert.equal(ledger.entries.length, 3, 'nothing paid, nothing written');
  assert.deepEqual(ledgerTotals(ledger), { total_usd: 0.4742, versions: { h2: 0.2142, h4: 0.21, h1: 0.05 }, makes: { a: 0.4242, b: 0.05 } });
  assert.deepEqual(ledgerTotals(null), { total_usd: 0, versions: {}, makes: {} });
  assert.equal(cents4(0.00415), 0.0042);
});

test('the plan is told what the second run showed: the figure first and once, proof from outside that fills its card, no waiting', () => {
  const footage = [
    { name: 'demo.mp4', kind: 'video', seconds: 40, width: 1920, height: 1080, ready: true, screen: {} },
    { name: 'logo.png', kind: 'image', seconds: 0, width: 512, height: 512, ready: true },
  ];
  const raw = {
    language: 'en',
    voice: { name: 'Liam' },
    presenter: { look: 'A woman in her thirties at a desk.' },
    landing_url: 'https://acme.com/',
    hooks: [
      { id: 'h1', format: 'result', say: 'Your best post, found by one prompt.', show: '41 saves, 18 shares', lead: 'b1' },
      { id: 'h2', format: 'card', say: 'Claude cannot see your numbers.', show: 'Claude cannot see your numbers', style: 'card' },
    ],
    beats: [
      { role: 'result', say: 'Acme reads the real numbers.', show: '41 saves', visual: { kind: 'footage', file: 'demo.mp4', from: 20, to: 24 } },
      { role: 'how', say: 'Add Acme to Claude with one address.', show: 'One address', visual: { kind: 'footage', file: 'demo.mp4', from: 4, to: 8 } },
      { role: 'proof', say: 'People trust it.', visual: { kind: 'proof', quote: 'Verified by us.', by: 'Acme' } },
      { role: 'offer', say: 'Start free at acme.com.', visual: { kind: 'card', title: 'Acme', line: 'Start free', url: 'acme.com', logo: 'logo.png' } },
    ],
  };
  const { plan, problems } = normalizePlan(raw, footage);
  assert.deepEqual(problems, []);
  const moments = { 'demo.mp4': [{ at: 4.5, lines: ['Claude wants to use Get profile', 'Allow once', 'Always allow'] }, { at: 6, lines: ['Claude wants to use Get profile', 'Allow once'] }, { at: 7.5, lines: ['Name: Acme'] }] };
  const found = checkPlan(plan, { footage, business: { name: 'Acme' }, moments });
  const ids = found.map((finding) => `${finding.id} ${finding.shot}`);
  // h1's line repeats its giant 41, but the cut leaves that line out (drawResult): only a double it draws is told.
  assert.ok(!ids.includes('figure-twice h1'), ids.join(', '));
  assert.ok(ids.includes('no-figure-first h2'));
  assert.match(found.find((finding) => finding.id === 'no-figure-first').fix, /in its kicker, or as the first words of its `show`/);
  assert.ok(!ids.includes('no-figure-first h1'));
  assert.ok(ids.includes('own-voice b3'));
  assert.ok(ids.includes('short-quote b3'));
  assert.ok(ids.includes('waiting b2'));
  // A shot whose line is about the dialog may show it, in its own words.
  plan.beats[1].say = 'Claude asks before each tool. Acme is in.';
  assert.ok(!checkPlan(plan, { footage, business: { name: 'Acme' }, moments }).some((finding) => finding.id === 'waiting'));
  // A form with Cancel and Continue, or Claude thinking, is no wait (review of I7).
  plan.beats[1].say = 'Add Acme to Claude with one address.';
  const form = { 'demo.mp4': [4.5, 6, 7.5].map((at) => ({ at, lines: ['Add custom connector', 'Cancel Continue', 'Thinking'] })) };
  assert.ok(!checkPlan(plan, { footage, business: { name: 'Acme' }, moments: form }).some((finding) => finding.id === 'waiting'));
  // A double the cut draws: a typed opening whose kicker and answer both say 41.
  const typed = normalizePlan({ ...raw, hooks: [{ id: 'h1', format: 'typed', style: 'typed', say: 'Which post did best? Ask Claude.', show: 'Which post did best?', kicker: '41 saves. Ask Claude:', ask: 'Which post did best?', answer: '41 saves' }] }, footage).plan;
  assert.ok(checkPlan(typed, { footage }).some((finding) => finding.id === 'figure-twice' && finding.shot === 'h1'));
  // A split over the result's recording shows its figure from the first frame.
  const split = normalizePlan({ ...raw, hooks: [{ id: 'h1', format: 'split', style: 'split', say: 'One prompt found the Reel with 41 saves.', with: 'b1' }] }, footage).plan;
  assert.ok(!checkPlan(split, { footage }).some((finding) => finding.id === 'no-figure-first'));
  // A quote too long to read before the cut.
  plan.beats[2].visual = { kind: 'proof', quote: Array.from({ length: 36 }, (_, at) => `word${at}`).join(' '), by: 'Ana, review on g2.com' };
  assert.ok(checkPlan(plan, { footage, moments }).some((finding) => finding.id === 'long-quote' && finding.shot === 'b3'));
  // A quote in another language than the ad's is a fail, like any line.
  plan.beats[2].visual = { kind: 'proof', quote: 'Lo configuré en cinco minutos y ahora publica solo todos los días.', by: 'Ana, review on g2.com' };
  assert.ok(checkPlan(plan, { footage, moments }).some((finding) => finding.id === 'language' && finding.shot === 'b3'));
  assert.deepEqual(figuresOfText('1,922 views, 41 saves. 3.5x'), ['1922', '41', '3.5']);
});

test('whether ffmpeg could read the lines is part of the picture of any version with a recording shot', () => {
  const footage = [{ name: 'demo.mp4', kind: 'video', seconds: 40, width: 1920, height: 1080, ready: true, screen: { version: 2, letters: 30, per_second: [] } }];
  const { plan } = normalizePlan({ language: 'en', voice: { name: 'Liam' }, hooks: [{ id: 'h1', say: 'One prompt finds your best post.', show: 'Your best post' }], beats: [{ say: 'Acme reads the numbers.', visual: { kind: 'footage', file: 'demo.mp4', from: 1, to: 4, focus: { x: 0.1, y: 0.3, w: 0.5, h: 0.2 } } }] }, footage);
  // No figure to find and no mark: the camera still frames away from other languages by ocr (readingView).
  const read = cameraInputs(plan, 'h1', { footage, ocr: true });
  const blind = cameraInputs(plan, 'h1', { footage, ocr: false });
  assert.notDeepEqual(read, blind);
  assert.notEqual(versionKey(plan, 'h1', read), versionKey(plan, 'h1', blind));
});

test('a mark is read on whole words: a box a little long or short of its words never cuts one', () => {
  const lines = answer();
  const words = lines[2].words;
  const focus = { x: 0.08, y: 0.3, w: 0.84, h: 0.3 };
  // The planner's box ends 3 px into the word after "18 shares" (review of I7, ", 41 saves, 18 shares a"): it is left out.
  const long = readingView({ focus, mark: { x: 838 / 1920, y: 468 / 1080, w: (1183 - 838) / 1920, h: 30 / 1080 } }, { lines, source: SOURCE, window: WINDOW });
  near(((long.spot.x + long.spot.w) * 1920), 1166, 0.6);
  // One that starts 3 px left of its first word's ink still starts the read on that word, not the one before.
  const early = readingView({ focus, mark: { x: 835 / 1920, y: 468 / 1080, w: 331 / 1920, h: 30 / 1080 } }, { lines, source: SOURCE, window: WINDOW });
  assert.ok(early.view.x * 1920 > words[3][1], `starts at ${early.view.x * 1920}`);
  // One that stops short of its word's end takes the word whole ('.../m|cp'): the URL ends at 922.
  const url = [{ x: 424, y: 531, w: 498, h: 44, xh: 18, words: [[424, 660], [668, 922]] }];
  const mark = { x: 422 / 1920, y: 531 / 1080, w: 440 / 1920, h: 44 / 1080 };
  const whole = markOnWords(mark, url, SOURCE);
  near((whole.x + whole.w) * 1920, 922, 0.5);
  // A line whose words ran together is not one word: the mark is not stretched over it.
  const merged = markOnWords(mark, [{ ...url[0], w: 1300, words: [[424, 1724]] }], SOURCE);
  near((merged.x + merged.w) * 1920, 862, 0.5);
  // Too long to fit at the reading size, the mark is still framed whole, smaller, and the planner told.
  const framed = readingView({ focus: { x: 0.2, y: 0.4, w: 0.3, h: 0.2 }, mark: whole }, { lines: url, source: SOURCE, window: WINDOW });
  assert.ok(framed.view.x * 1920 <= 424 && (framed.view.x + framed.view.w) * 1920 >= 922, JSON.stringify(framed.view));
  assert.ok(framed.size < READING.least);
  assert.match(framed.notes[0], /to keep what is marked whole/);
  near((framed.spot.x + framed.spot.w) * 1920, 922, 0.5);
});

test('a mark on a button the lines missed is its own line, and a shot with no mark reads the line with its figures', () => {
  // "Allow once" is a filled button: no line was found there, the one beside it is "Always allow".
  const dialog = [
    { x: 177, y: 527, w: 998, h: 33, xh: 18, words: [[177, 280], [290, 420]], text: 'Claude wants to use Get profile analytics' },
    { x: 1118, y: 832, w: 177, h: 31, xh: 17, words: [[1118, 1190], [1200, 1295]], text: 'Always allow' },
  ];
  const second = readingView({ focus: { x: 0.56, y: 0.74, w: 0.36, h: 0.15 }, mark: { x: 0.765, y: 0.765, w: 0.15, h: 0.035 } }, { lines: dialog, source: SOURCE, window: WINDOW });
  assert.ok(second.spot.w > 0.1, JSON.stringify(second.spot));
  near(second.spot.x, 0.765, 0.01);
  // An answer under the tool step: the line with the figures is read, not "Used Upload-Post MCP" above it (b4).
  const answer = [
    { x: 191, y: 391, w: 380, h: 32, xh: 23, words: [[191, 571]], text: 'Used Upload-Post MCP >' },
    { x: 189, y: 474, w: 1451, h: 34, xh: 18, words: [[189, 1640]], text: 'Your best Instagram post in the last 30 days was the Oct 8 reel' },
    { x: 190, y: 518, w: 1466, h: 36, xh: 19, words: [[190, 1656]], text: 'It had 1,922 views, 1,646 reach, 41 saves, 18' },
    { x: 190, y: 565, w: 1375, h: 34, xh: 19, words: [[190, 1565]], text: 'most of any post on every one of those measures.' },
  ];
  const focus = { x: 0.085, y: 0.34, w: 0.42, h: 0.62 };
  const figures = readingView({ focus }, { lines: answer, source: SOURCE, window: WINDOW, language: 'en' });
  assert.equal(figures.line.y, 518);
  // And its figure is in the view, not only the first words of that long line: "1,922 views" from about x 413 to 764.
  assert.ok(figures.view.x * 1920 <= 425 && (figures.view.x + figures.view.w) * 1920 >= 764, JSON.stringify(figures.view));
  // The figure the shot says comes first.
  assert.equal(readingView({ focus }, { lines: answer, source: SOURCE, window: WINDOW, said: 'In the last 30 days' }).line.y, 474);
  // With no text read (no ocr), a sentence-long line, not the short step above it.
  const bare = answer.map(({ text, ...line }) => line);
  assert.equal(readingView({ focus }, { lines: bare, source: SOURCE, window: WINDOW }).line.y, 474);
});

test('the band of an opening starts on the line it reads; any other shot opens no wider than twice its close view', () => {
  const file = { name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true, screen: { version: 2, letters: 30, per_second: [] } };
  const visual = { kind: 'footage', file: 'demo.mp4', from: 0, to: 4, focus: { x: 0.08, y: 0.3, w: 0.84, h: 0.3 }, wide: { x: 0, y: 0, w: 1, h: 1 } };
  const shot = shotCamera(visual, { file, seconds: 4, lines: answer(), language: 'en' });
  const close = shot.keys.at(-1).view;
  assert.ok(shot.keys[0].view.w > close.w * 1.2 && shot.keys[0].view.w <= close.w * READING.wide * 1.05, `${shot.keys[0].view.w} against ${close.w}`);
  const opening = shotCamera(visual, { file, seconds: 4, lines: answer(), language: 'en', tight: true });
  near(opening.keys[0].view.w, opening.keys.at(-1).view.w, opening.keys.at(-1).view.w * 0.06);
  assert.ok(!opening.notes.some((note) => /wide view/.test(note)), opening.notes.join(' '));
  // The glass comes in as the camera starts to move in, whole half way: never after it lands.
  assert.deepEqual(glassFade(1.8), { st: 0.8, d: 0.48 });
  // No fade at all: a fade in is at nothing on its first frame, so even one frame long it left frame 0 sharp (review of I8).
  assert.deepEqual(glassFade(0), { st: 0, d: 0 }, 'there from the first frame');
  assert.deepEqual(glassFade(0.5), { st: 0, d: 0.48 });
});

test('every dollar paid is counted once, to its version, with what was paid before the ledger existed', () => {
  // A take of h2's opening is h2's; a shot every version shows is shared; the presenter's photo alone, nobody's.
  assert.deepEqual(paidVersions('h2', ['h1', 'h2', 'h4']), ['h2']);
  assert.deepEqual(paidVersions('b1', ['h1', 'h2', 'h4']), ['h1', 'h2', 'h4']);
  assert.deepEqual(paidVersions('h2', ['h1', 'h2'], true), []);
  const ledger = seededLedger({
    runs: [
      { task: 'make-creatives', spend_usd: 3.36, started_at: 'a' },
      { task: 'make-creatives', spend_usd: 0.68, started_at: 'b' },
      { task: 'make-creatives', spend_usd: 0, started_at: 'c' },
      { task: 'plan-creatives', spend_usd: 9, started_at: 'd' },
      { task: 'make-creatives', status: 'failed', spend_usd: 0.1, started_at: 'e' },
    ],
    looks: [{ hook: 'h1', usd: 0.0181, watched_at: 'f' }],
  });
  assert.deepEqual(ledgerTotals(ledger), { total_usd: 4.1581, versions: { h1: 0.0181 }, makes: { a: 3.36, b: 0.68, e: 0.1 } });
  assert.deepEqual(seededLedger(), { entries: [] });
});

test('the page says what was paid, a voice sample or a look with no make included', async () => {
  // The panel's module reads the page as it loads: the least of one, enough to load it here.
  globalThis.document ??= { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} } };
  globalThis.window ??= { addEventListener() {}, scrollTo() {}, location: { hash: '' } };
  globalThis.localStorage ??= { getItem: () => null, setItem() {} };
  globalThis.location ??= { hash: '' };
  const { paidText } = await import('../web/core.js');
  assert.equal(paidText(null, { total_usd: 0.0042 }), 'Paid to fal in all: $0.0042.');
  assert.equal(paidText({ spent_usd: 0.25, paid: { total_usd: 1.5 } }), 'Last make: $0.25. Paid to fal in all: $1.50.');
  assert.equal(paidText({ spent_usd: 0.25 }, { total_usd: 0 }), null);
});

test('a competitor ad says where it ran: TikTok first, Instagram of Meta\u2019s places, Meta when its library did not say', async () => {
  globalThis.document ??= { addEventListener() {}, querySelector: () => null };
  globalThis.window ??= { addEventListener() {}, scrollTo() {}, location: { hash: '' } };
  globalThis.localStorage ??= { getItem: () => null, setItem() {} };
  globalThis.location ??= { hash: '' };
  const { adNetwork } = await import('../web/core.js');
  assert.deepEqual(adNetwork({ source: 'tiktok_top_ads', platforms: ['tiktok'] }), { name: 'TikTok', all: 'TikTok' });
  assert.equal(adNetwork({ source: 'tiktok_ad_library', platforms: [] }).name, 'TikTok');
  assert.deepEqual(adNetwork({ source: 'meta_ad_library', platforms: ['facebook', 'instagram', 'audience_network', 'threads'] }), { name: 'Instagram', all: 'Facebook, Instagram, Audience Network, Threads' });
  assert.equal(adNetwork({ source: 'meta_ad_library', platforms: ['Facebook'] }).name, 'Facebook');
  assert.equal(adNetwork({ source: 'meta_ad_library', platforms: [] }).name, 'Meta');
  // Listed on TikTok as well: TikTok is the one named.
  assert.equal(adNetwork({ source: 'meta_ad_library', platforms: ['instagram', 'tiktok'] }).name, 'TikTok');
  assert.equal(adNetwork({ source: 'website', platforms: [] }), null);
  assert.equal(adNetwork(null), null);
});

test('who said a proof is read on whole words of its author', () => {
  assert.equal(ownVoice('Upload Post', ['Upload-Post']), true);
  assert.equal(ownVoice('UploadPost team', ['Upload-Post']), true);
  assert.equal(ownVoice('Kai', ['AI']), false);
  assert.equal(ownVoice('Repost', ['Post']), false);
  assert.equal(ownVoice('OSCAR, review on upload-post.com', ['Upload-Post']), false);
  // Its own product counts as itself.
  assert.equal(ownVoice('Acme Studio', ['Acme Inc', 'Acme Studio']), true);
  // A quote is cut at a word, never inside one.
  const footage = [{ name: 'logo.png', kind: 'image', seconds: 0, width: 512, height: 512, ready: true }];
  const long = 'Everything was set up quickly and the team answered every question we had within the hour, so we were posting across six platforms before lunch on the very first day we tried it.';
  const { plan } = normalizePlan({ language: 'en', voice: { name: 'Liam' }, hooks: [{ id: 'h1', say: 'One.', show: 'One' }], beats: [{ say: 'People like it.', visual: { kind: 'proof', quote: long, by: 'Ana' } }] }, footage);
  const quote = plan.beats[0].visual.quote;
  assert.ok(quote.length <= 160 && quote.endsWith('…'));
  assert.ok(long.startsWith(quote.slice(0, -1)) && long[quote.length - 1] === ' ', quote);
});

function near(actual, expected, tolerance = 0.01) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} against ${expected}`);
}
