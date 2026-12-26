// The look of stage I1a (LOOK.md): the colour, the key words, the proof, the AI line, where every part of a shot
// sits, how a recording fills its band as the camera moves (stage I1b), and the layout test of SPEC 3.1: every word
// the subtitle script draws, measured with the fonts themselves, lands inside the part of the screen the apps leave
// free.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { viewAt } from '../server/camera.mjs';
import {
  CANVAS,
  FIELDS,
  KEY_MAX,
  LOOK,
  PLAYBACK,
  SAFE,
  aiNotice,
  bandRect,
  bandTop,
  buildAss,
  buildTimeline,
  cameraStays,
  cornerPlace,
  driftView,
  editPlan,
  evenWords,
  facePoint,
  fieldOf,
  inSafe,
  keyWords,
  layoutOf,
  noticeParts,
  normalizePlan,
  onBand,
  pieceKeys,
  placeBand,
  playback,
  readableWindow,
  readRows,
  recordedAt,
  reviewPlan,
  shotCamera,
  speedText,
  textWidth,
  versionKey,
} from '../server/creative.mjs';

const FONTS = join(import.meta.dirname, '..', 'assets', 'fonts');
const CLIP = 'clip0123456789abcdef';
const footage = [
  { name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true },
  { name: 'logo.png', kind: 'image', seconds: 0, width: 512, height: 512, ready: true },
];

const raw = () => ({
  language: 'en',
  voice: { name: 'Liam' },
  presenter: { look: 'A woman in her thirties at a desk.' },
  hooks: [
    { id: 'h1', say: 'Your agent got 1,922 views on one post. See how.', show: 'Which post did best?' },
    { id: 'h2', say: 'One prompt. Three networks.', show: 'One prompt' },
  ],
  beats: [
    { role: 'result', say: 'It had 1,922 views and 41 saves, the most of any post.', show: '1,922 views, 41 saves', visual: { kind: 'footage', file: 'demo.mp4', from: 4, to: 12, focus: { x: 0.1, y: 0.4, w: 0.4, h: 0.2 } } },
    { role: 'how', say: 'Then ask it in plain English, the way you would ask a colleague at work.', show: 'Plain English', visual: { kind: 'image', prompt: 'Hands on a keyboard' } },
    { role: 'proof', say: 'One reviewer had it working in five minutes.', visual: { kind: 'proof', quote: 'It was working within 5 minutes.', by: 'Oscar, review on capterra.com, Sep 2026', stars: 5 } },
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
const takes = (plan) => Object.fromEntries([...plan.hooks, ...plan.beats].map((line) => [line.id, { seconds: 3, words: evenWords(line.say, 3) }]));

// ------------------------------------------------------------------ colour

test('the field is one of five colours, yellow unless the plan picks another', () => {
  assert.deepEqual(Object.keys(FIELDS), ['yellow', 'lime', 'aqua', 'orange', 'pink']);
  const plain = read(raw());
  assert.equal(plain.look, undefined, 'the usual colour is not written into the plan');
  assert.equal(fieldOf(plain), '#FFD60A');
  const lime = read({ ...raw(), look: { field: 'lime' } });
  assert.deepEqual(lime.look, { field: 'lime' });
  assert.equal(fieldOf(lime), '#C6F432');
  assert.equal(read({ ...raw(), look: { field: 'purple' } }).look, undefined, 'a colour outside the palette is the usual one');
  // It changes every version, and the owner can change it back.
  assert.notEqual(versionKey(lime, 'h1'), versionKey(plain, 'h1'));
  const edited = editPlan(raw(), { look: { field: 'pink' } }, footage);
  assert.equal(read(edited).look.field, 'pink');
  assert.equal(read(editPlan(edited, { look: { field: 'yellow' } }, footage)).look, undefined);
  assert.throws(() => editPlan(raw(), { look: { field: 'red' } }, footage), /colour is one of yellow, lime, aqua, orange, pink/);
  assert.equal(buildTimeline(lime, 'h1', takes(lime)).field, '#C6F432');
  assert.match(buildAss(buildTimeline(lime, 'h1', takes(lime))), /\\1c&H32F4C6&/, 'the key boxes and labels take the field colour');
});

// --------------------------------------------------------------- key words

test('the key words of a line are found whatever their case and punctuation', () => {
  const said = ['It', 'had', '1,922', 'views,', '1,646', 'reach.'];
  assert.deepEqual(keyWords(said, '1,922 VIEWS'), [2, 3]);
  assert.deepEqual(keyWords(said, 'views 1,646'), [3, 4]);
  assert.deepEqual(keyWords(said, 'saves'), []);
  // With none chosen, the first figure said and the word after it.
  assert.deepEqual(keyWords(said), [2, 3]);
  assert.deepEqual(keyWords('It reached 1,600+ accounts.'), [2, 3]);
  // A figure that ends its phrase stands alone, and a line with no figure has nothing boxed.
  assert.deepEqual(keyWords('Working within 5. Then more.'), [2]);
  assert.deepEqual(keyWords('Ask it in plain English.'), []);
  assert.equal(KEY_MAX, 30);
  // A word with no letter or digit is punctuation: skipped when matching, boxed when it is inside the phrase.
  assert.deepEqual(keyWords('Views & saves in one place', 'Views & saves'), [0, 1, 2]);
  assert.deepEqual(keyWords('Views & saves in one place', 'views saves'), [0, 1, 2]);
  assert.deepEqual(keyWords('Post once - publish everywhere', 'once - publish'), [1, 2, 3]);
  assert.equal(read(editPlan({ ...raw(), hooks: [{ id: 'h1', say: 'Views & saves in one place.', show: 'Hi' }] }, { hook: { id: 'h1', say: 'Views & saves in one place.', show: 'Hi', key: 'Views & saves' } }, footage)).hooks[0].key, 'Views & saves');
});

test('a key phrase not in its line is dropped with a note, and never reaches the voice', () => {
  const value = raw();
  value.hooks[0].key = 'One Post';
  value.beats[1].key = 'plain english';
  value.beats[0].key = 'a phrase that is nowhere';
  value.hooks[1].key = 'x'.repeat(KEY_MAX + 1);
  const result = normalizePlan(value, footage);
  assert.deepEqual(result.problems, []);
  assert.equal(result.plan.hooks[0].key, 'One Post');
  assert.equal(result.plan.beats[1].key, 'plain english');
  assert.equal(result.plan.beats[0].key, undefined);
  assert.equal(result.plan.hooks[1].key, undefined);
  assert.equal(result.notes.length, 2);
  assert.match(result.notes.join(' '), /“a phrase that is nowhere” are not in its line, so none are boxed/);
  assert.match(result.notes.join(' '), /30 characters or fewer/);
  // The boxes change the picture, so the version; the voice takes stay the same pieces.
  const plain = read(raw());
  assert.notEqual(versionKey(result.plan, 'h1'), versionKey(plain, 'h1'));
  assert.deepEqual(pieceKeys(result.plan, { has: () => true }).voiceKeys, pieceKeys(plain, { has: () => true }).voiceKeys);
});

test('the owner sets the key words of a line through editPlan', () => {
  const keyed = editPlan(raw(), { hook: { id: 'h2', say: 'One prompt. Three networks.', show: 'One prompt', key: 'three networks' } }, footage);
  assert.equal(read(keyed).hooks[1].key, 'three networks');
  assert.throws(() => editPlan(raw(), { hook: { id: 'h2', say: 'One prompt. Three networks.', show: 'One prompt', key: 'four networks' } }, footage), /key words have to be words of the line/);
  // A new line drops key words it no longer says; key words it still says stay.
  const reworded = editPlan(keyed, { hook: { id: 'h2', say: 'One prompt, every network.', show: 'One prompt' } }, footage);
  assert.equal(read(reworded).hooks[1].key, undefined);
  const kept = editPlan(keyed, { hook: { id: 'h2', say: 'Three networks, one prompt.', show: 'One prompt' } }, footage);
  assert.equal(read(kept).hooks[1].key, 'three networks');
  const beat = read(raw()).beats[1].id;
  const boxed = editPlan(raw(), { beat: { id: beat, key: 'plain English' } }, footage);
  assert.equal(read(boxed).beats[1].key, 'plain English');
  assert.equal(read(editPlan(boxed, { beat: { id: beat, key: '' } }, footage)).beats[1].key, undefined);
  assert.equal(read(editPlan(boxed, { beat: { id: beat, say: 'Then just ask it.' } }, footage)).beats[1].key, undefined);
  // The boxed words are drawn in field-coloured text on ink boxes that come in whole under them (notes I9 6).
  const plan = read(boxed);
  const ass = buildAss(buildTimeline(plan, 'h2', takes(plan)));
  const english = ass.split('\n').find((line) => /,Caption,.*\}English/.test(line));
  assert.match(english, /\\1c&H0AD6FF&/);
  assert.ok(ass.split('\n').some((line) => /^Dialogue: 5,.*,Shape,/.test(line)), 'a box is drawn under the key word');
  assert.ok(!ass.split('\n').some((line) => /,Shape,.*\\fscx0/.test(line)), 'no box is swiped across its word');
});

// -------------------------------------------------------------------- proof

test('a proof keeps where it was published, its stars, or a figure with what it counts', () => {
  const value = raw();
  value.beats[2].visual = { kind: 'proof', quote: 'q'.repeat(200), by: 'Oscar', source: 's'.repeat(90), stars: 9, figure: null, label: 'not without a figure' };
  const proof = read(value).beats[2].visual;
  assert.equal(proof.quote.length, 160);
  assert.equal(proof.source.length, 70);
  assert.equal(proof.stars, undefined, 'stars go from 1 to 5');
  assert.equal(proof.label, undefined, 'a label only counts a figure');
  value.beats[2].visual = { kind: 'proof', figure: '12,000+', label: 'teams post with it every week', by: 'Usage, Dec 2026', stars: 4 };
  assert.deepEqual(read(value).beats[2].visual, { kind: 'proof', quote: null, by: 'Usage, Dec 2026', stars: 4, figure: '12,000+', label: 'teams post with it every week' });
  value.beats[2].visual = { kind: 'proof', by: 'Nobody' };
  assert.match(normalizePlan(value, footage).problems.join(' '), /proof with no quote/);

  const id = read(raw()).beats[2].id;
  const edited = read(editPlan(raw(), { beat: { id, proof: { source: 'G2, Nov 2026', stars: 4, quote: 'Set up in minutes.' } } }, footage)).beats[2].visual;
  assert.deepEqual([edited.source, edited.stars, edited.quote], ['G2, Nov 2026', 4, 'Set up in minutes.']);
  assert.throws(() => editPlan(raw(), { beat: { id, proof: { stars: 6 } } }, footage), /Stars go from 1 to 5/);
  assert.throws(() => editPlan(raw(), { beat: { id, proof: { quote: '' } } }, footage), /needs a quote or a figure/);
  assert.throws(() => editPlan(raw(), { beat: { id: read(raw()).beats[0].id, proof: { stars: 3 } } }, footage), /not a shot of proof/);
});

test('proof published on the business’s own site is pointed out when a review on another site is on file, without stopping the plan', () => {
  // A named customer's review on the business's own page is proof (notes I9 4); one on a site it does not run is better.
  const g2 = { item: { type: 'review', text: 'Set up in ten minutes.', source_url: 'https://www.g2.com/products/acme' }, quote: 'Set up in ten minutes.', author: 'Tom Lee', date: 'Feb 2026', where: 'independent', rank: 0, cite: 'Tom Lee, on g2.com/products' };
  const outside = raw();
  assert.ok(!reviewPlan(read(outside), { proofs: [g2] }).some((item) => item.id === 'own-proof'));
  const own = raw();
  own.beats[2].visual = { ...own.beats[2].visual, by: 'Oscar, review on acme.com, Sep 2026' };
  assert.ok(!reviewPlan(read(own)).some((item) => item.id === 'own-proof'), 'nothing better on file');
  const advice = reviewPlan(read(own), { proofs: [g2] }).find((item) => item.id === 'own-proof');
  assert.match(advice.text, /your own site, and a review on a site you do not run is on file: “Set up in ten minutes\.” Tom Lee, on g2\.com\/products, Feb 2026/);
  assert.ok(advice.wish);
  const source = raw();
  source.beats[2].visual = { ...source.beats[2].visual, by: 'Oscar', source: 'https://www.acme.com/reviews' };
  assert.ok(reviewPlan(read(source), { proofs: [g2] }).some((item) => item.id === 'own-proof'));
});

// ------------------------------------------------------------------ AI line

test('the AI line says what in the version is made with AI, in the ad’s language', () => {
  const generated = read(raw());
  assert.equal(aiNotice(generated, 'h1'), 'This performance features a synthetic performer.');
  // The owner's clip: moved lips, and the voice his own copied or a generated one. A photo is made into a whole video.
  const clip = { ...raw(), presenter: { clip: CLIP } };
  assert.equal(aiNotice(read(clip), 'h1'), 'Lips moved and voice generated with AI.');
  assert.equal(aiNotice(read({ ...clip, voice: { name: 'Liam', own: true } }), 'h1'), 'Lips and voice changed with AI.');
  assert.equal(aiNotice(read({ ...raw(), presenter: { photo: 'own0123456789abcdef' } }), 'h1'), 'Video and voice generated with AI.');
  assert.equal(aiNotice(read({ ...clip, language: 'es' }), 'h1'), 'Labios movidos y voz generada con IA.');
  assert.equal(aiNotice(read({ ...raw(), presenter: { photo: 'own0123456789abcdef' }, language: 'fr' }), 'h1'), 'Vidéo et voix générées par IA.');
  // A version with nobody on screen names the voice, and the pictures when one was generated.
  const over = (value) => ({ ...value, hooks: [{ id: 'h1', say: 'Watch it work.', show: 'Watch', over: 'b1' }] });
  assert.equal(aiNotice(read(over(raw())), 'h1'), 'Voice and images generated with AI.');
  const noImage = over(raw());
  noImage.beats[1].visual = { kind: 'footage', file: 'demo.mp4', from: 12, to: 16 };
  assert.equal(aiNotice(read(noImage), 'h1'), 'Voice generated with AI.');
  assert.equal(aiNotice(read({ ...noImage, presenter: { clip: CLIP }, voice: { name: 'Liam', own: true } }), 'h1'), 'Voice cloned with AI.');
  assert.equal(aiNotice(read({ ...raw(), language: 'es' }), 'h1'), 'Esta actuación presenta un intérprete sintético.');
  assert.equal(aiNotice(read({ ...noImage, language: 'de' }), 'h1'), 'Stimme mit KI erzeugt.');
  assert.equal(aiNotice(read({ ...raw(), language: 'ja' }), 'h1'), 'This performance features a synthetic performer.');
  // Every version has a made voice today, so the line stays even when the plan asks for none.
  assert.equal(read({ ...raw(), disclose: false }).disclose, false);
  assert.equal(aiNotice(read({ ...noImage, disclose: false }), 'h1'), 'Voice generated with AI.');
  assert.equal(read(editPlan(raw(), { disclose: false }, footage)).disclose, false);
  assert.equal(read(editPlan({ ...raw(), disclose: false }, { disclose: true }, footage)).disclose, undefined);
  // It is drawn from the first frame to the last, and changes the version when it changes.
  const timeline = buildTimeline(generated, 'h1', takes(generated));
  const ass = buildAss(timeline);
  const end = ass.split('\n').filter((line) => line.includes(',Notice,'));
  assert.ok(end.length >= 2 && end.every((line) => line.startsWith('Dialogue: 11,0:00:00.00,')));
  assert.match(ass, /,Notice,.*\}AI$/m);
  assert.notEqual(versionKey(read({ ...clip, voice: { name: 'Liam', own: true } }), 'h1'), versionKey(read(clip), 'h1'));
});

test('the AI line takes one line, or two balanced ones, and pushes what is below down', () => {
  const one = noticeParts('Lips moved with AI.');
  assert.equal(one.lines.length, 1);
  assert.deepEqual([one.badge.x, one.badge.y, one.lines[0].capTop], [LOOK.key.left, 270, 276]);
  assert.ok(inSafe(one.badge));
  const long = noticeParts('Cette performance met en scène un interprète synthétique, et sa voix aussi.');
  assert.equal(long.lines.length, 2);
  assert.ok(Math.abs(long.lines[0].w - long.lines[1].w) < 200, 'balanced');
  for (const line of long.lines) assert.ok(line.x + line.w <= LOOK.text.right);
  assert.equal(noticeParts(''), null);
  const shot = { kind: 'footage', face: null, visual: { kind: 'footage' } };
  assert.deepEqual([layoutOf(shot, { notice: 'Lips moved with AI.' }).label, layoutOf(shot, { notice: 'Lips moved with AI.' }).caption], [322, 410]);
  const pushed = layoutOf(shot, { notice: 'Cette performance met en scène un interprète synthétique, et sa voix aussi.' });
  assert.deepEqual([pushed.label, pushed.caption], [358, 446]);
});

// ------------------------------------------------------------------ layouts

test('each kind of shot has its layout', () => {
  const notice = 'Lips moved with AI.';
  const name = (segment) => layoutOf(segment, { notice }).name;
  assert.equal(name({ kind: 'presenter', face: 'full' }), 'face');
  assert.equal(name({ kind: 'presenter', face: 'full', lead: { frames: 48, visual: {} } }), 'result');
  assert.equal(name({ kind: 'footage', face: null }), 'words');
  assert.equal(name({ kind: 'image', face: 'corner' }), 'words');
  assert.equal(name({ kind: 'proof', face: null }), 'proof');
  assert.equal(name({ kind: 'card', face: null, visual: { title: 'Acme' } }), 'card');
  assert.equal(name({ kind: 'card', face: 'full', visual: { title: 'Acme', url: 'acme.com' }, words: evenWords('Start free.', 1) }), 'close');
  // The closing said to camera fits its name, words and address above the person.
  const close = layoutOf({ kind: 'card', face: 'full', visual: { title: 'Acme', url: 'acme.com', logo: 'logo.png' }, words: evenWords('Ask Claude about your own posts. Start free.', 3) }, { notice });
  assert.ok(close.band >= LOOK.face.close && close.band <= 840);
  assert.ok(close.pill.y + close.pill.h <= close.band);
  assert.equal(close.at - close.band, LOOK.face.at - LOOK.face.band);
  // The person's window goes under the lit lines on the left, or to the words band's right when there is no room.
  // Ring included, inside the safe area (notes I11 4): its ring at x 120 on the left, a smaller window ending at x 960 on the right.
  assert.deepEqual(cornerPlace(700), { side: 'left', x: 126, y: 760, size: 300 });
  assert.deepEqual(cornerPlace(900), { side: 'left', x: 126, y: 948, size: 300 });
  assert.deepEqual(cornerPlace(1000), { side: 'right', x: 714, y: 322, size: 240 });
  assert.deepEqual(cornerPlace(null, 358), { side: 'right', x: 714, y: 358, size: 240 });
  assert.deepEqual(cornerPlace(700, 322, { side: 'right' }), { side: 'right', x: 714, y: 322, size: 240 });
});

// --------------------------------------------------------------- the band

/** Each side of `actual` within a thousandth of a px of `expected`. */
const near = (actual, expected, label = '') => {
  for (const side of Object.keys(expected)) assert.ok(Math.abs(actual[side] - expected[side]) < 1e-3, `${label} ${side}: ${actual[side]} against ${expected[side]}`);
};

const SOURCE = { width: 1920, height: 1080 };
// A close view of a landscape recording: 288, 270, 404 x 280 px (the readable window's shape, 808 x 560), shown
// twice as large.
const TIGHT = { x: 0.15, y: 0.25, w: 404 / 1920, h: 280 / 1080 };
/** The row of the recording (px) at a row of the canvas, with the band showing TIGHT: the same wherever its top is. */
const rowOf = (canvas) => 270 + (canvas - 664) / 2;

test('a view fills the readable window and the band shows the recording around it, at every moment of a move', () => {
  // The readable window: x 136 to 944, where our own text starts and ends, from 24 px under the top the band was
  // framed for down to 1480, where the lead put the footer glass (notes I7 4).
  assert.deepEqual(readableWindow(640), { x: 136, y: 664, w: 808, h: 816 });
  assert.deepEqual(readableWindow(LOOK.result.band), { x: 136, y: 934, w: 808, h: 546 });
  // What a check reads: the same rows across the band's whole width.
  assert.deepEqual(readRows(640), { x: 0, y: 664, w: 1080, h: 816 });
  // What the shot is about: 384, 324, 192 x 54 px of the recording.
  const focus = { x: 0.2, y: 0.3, w: 0.1, h: 0.05 };
  // Wide: 0, 43.2, 1212 x 840 px of the recording (the window's shape), shown at 2/3, then in to TIGHT.
  const wide = { x: 0, y: 0.04, w: 1212 / 1920, h: 840 / 1080 };
  const keys = [
    { at: 0, view: wide },
    { at: 0.8, view: wide, move: 'glide' },
    { at: 1.3, view: TIGHT, move: 'glide' },
  ];
  // By hand: scale = 808 / the view's width in px; on the canvas x = 136 + (384 - the view's x) * scale and
  // y = 664 + (324 - the view's y) * scale.
  // At 0.5 s, wide (scale 2/3): 136 + 384 * 2/3 = 392, 664 + 280.8 * 2/3 = 851.2, 128 x 36.
  near(onBand(focus, viewAt(keys, 0.5), { source: SOURCE }), { x: 392, y: 851.2, w: 128, h: 36 }, 'wide');
  // At 1.05 s, half way through the glide (eased, so on the mean of the edges): the view from 144, 156.6, 808 px wide,
  // scale 1: 136 + 240 = 376, 664 + 167.4 = 831.4, 192 x 54.
  near(onBand(focus, viewAt(keys, 1.05), { source: SOURCE }), { x: 376, y: 831.4, w: 192, h: 54 }, 'half way');
  // At 2 s, close (scale 2): 136 + 96 * 2 = 328, 664 + 54 * 2 = 772, 384 x 108.
  near(onBand(focus, viewAt(keys, 2), { source: SOURCE }), { x: 328, y: 772, w: 384, h: 108 }, 'close');
  // The whole band, 1080 x 1280 px of canvas, is the recording around the view at the view's scale: the 136 px left
  // of the window are 68 px of recording, the 24 px above it 12.
  near(bandRect(TIGHT, { source: SOURCE }), { x: 220, y: 258, w: 540, h: 640, scale: 2 }, 'band');
  // The band of a moment of the move is the band between the keys' bands, so the renderer eases the bands it is given.
  const [one, other, half] = [wide, TIGHT, viewAt(keys, 1.05)].map((view) => bandRect(view, { source: SOURCE }));
  near(half, { x: (one.x + other.x) / 2, y: (one.y + other.y) / 2, w: (one.w + other.w) / 2, h: (one.h + other.h) / 2 }, 'eased');
  // The wide band runs past the recording's bottom: the renderer shows ink there.
  assert.ok(one.y + one.h > SOURCE.height);
  // A band framed for 910 and shown from 640 keeps the view where it was framed, in the window from 934: it only
  // shows more above it. 934 + 54 * 2 = 1042.
  near(onBand(focus, TIGHT, { source: SOURCE, top: 640, framed: 910 }), { x: 328, y: 1042, w: 384, h: 108 }, 'framed for 910');
});

test('the band’s top moves to a gap between lines in every view the camera holds, never through a word', () => {
  // With TIGHT, the band's top at 640 is on row 258 of the recording: a line from 252 to 264 is cut there.
  const line = { y: 252, h: 12 };
  // The nearest top clear of it by 2 px: row 249, at 622 (from 638 to 624 it would still touch the line, and below,
  // the band may only go down to 8 px over the window).
  assert.equal(bandTop({ held: [TIGHT], lines: [line], source: SOURCE }), 622);
  // A line a little higher is passed below: the nearest row, up or down.
  assert.equal(bandTop({ held: [TIGHT], lines: [{ y: 244, h: 12 }], source: SOURCE }), 642);
  // No text near: it stays. Text everywhere: it stays.
  assert.equal(bandTop({ held: [TIGHT], lines: [], source: SOURCE }), 640);
  assert.equal(bandTop({ held: [TIGHT], lines: [{ y: 0, h: 1080 }], source: SOURCE }), 640);
  // Never above `least` (under the words), even when that means staying on the line.
  assert.equal(bandTop({ held: [TIGHT], lines: [line], source: SOURCE, least: 630 }), 640);
  assert.equal(bandTop({ held: [TIGHT], lines: [], source: SOURCE, least: 650 }), 650);
  // Never onto the lit lines: 8 px over them at most.
  assert.equal(bandTop({ held: [TIGHT], lines: [{ y: 244, h: 12 }], source: SOURCE, lit: { y: 650 } }), 642);
  assert.equal(bandTop({ held: [TIGHT], lines: [{ y: 244, h: 12 }], source: SOURCE, lit: { y: 648 } }), 606);
  // A top clear in every view held, and when there is none, the one clear in the views that matter most.
  const lower = { ...TIGHT, y: 0.5 };
  const both = [line, { y: 470, h: 110 }];
  assert.equal(bandTop({ held: [TIGHT, lower], lines: both, source: SOURCE }), 622);
  for (const top of [622, 642, 606]) assert.ok(top >= LOOK.band.least && top <= readableWindow(640).y);
});

test('an upright recording is framed by the same camera, in the same band', () => {
  const file = { name: 'phone.mp4', kind: 'video', seconds: 20, width: 1080, height: 1920, screen: null };
  const source = { width: 1080, height: 1920 };
  const visual = { kind: 'footage', file: 'phone.mp4', from: 0, to: 6, focus: { x: 0.1, y: 0.4, w: 0.8, h: 0.1 } };
  const camera = shotCamera(visual, { file, seconds: 6 });
  const { wide, stays } = cameraStays(camera.keys, 6);
  // The focus (108, 768, 864 x 192 px) in the readable window's shape about its middle: 864 x 872.55 px (816 / 808
  // of its width) from 427.72, shown at 808 / 864.
  const tall = (864 * 816) / 808;
  near(stays[0].view, { x: 0.1, y: (864 - tall / 2) / 1920, w: 0.8, h: tall / 1920 }, 'view');
  const scale = 808 / 864;
  near(bandRect(stays[0].view, { source }), { x: 108 - 136 / scale, y: 864 - tall / 2 - 24 / scale, w: 1080 / scale, h: 1280 / scale, scale }, 'band');
  // It opens wide, on more of the phone's screen, like any recording.
  assert.ok(wide && wide.view.w > stays[0].view.w);
});

test('the band rises no higher than the words band leaves free', () => {
  // A line of the recording from 600 to 700 on the canvas, across the band's top: the nearest clear top is above it.
  const lines = [{ y: rowOf(600), h: rowOf(700) - rowOf(600) }];
  assert.equal(bandTop({ held: [TIGHT], lines, source: SOURCE }), 594);
  assert.equal(bandTop({ held: [TIGHT], lines, source: SOURCE, least: 620 }), 640, 'under a caption pushed down by a second line of the AI line');
});

test('the drift closes in about the band’s top row', () => {
  const view = { x: 100, y: 200, w: 1000, h: 1200 };
  const end = driftView(view, { x: 600, y: 200 }, 0.035);
  assert.equal(end.y, 200);
  assert.ok(Math.abs(end.w - 965) < 1e-9 && Math.abs(end.h - 1158) < 1e-9);
  assert.ok(Math.abs((600 - end.x) / (600 - view.x) - 0.965) < 1e-9, 'the anchor stays put');
});

// ------------------------------------------------------- the layout test

/** The parts of a TrueType font the layout test needs: advances, ink boxes, the map from characters to glyphs. */
function readFont(file) {
  const data = readFileSync(file);
  const tables = {};
  for (let at = 0, count = data.readUInt16BE(4); at < count; at += 1) {
    const record = 12 + at * 16;
    tables[data.toString('latin1', record, record + 4)] = data.readUInt32BE(record + 8);
  }
  const unitsPerEm = data.readUInt16BE(tables.head + 18);
  const longLoca = data.readInt16BE(tables.head + 50) === 1;
  const metrics = data.readUInt16BE(tables.hhea + 34);
  const winAscent = data.readUInt16BE(tables['OS/2'] + 74);
  const winDescent = data.readUInt16BE(tables['OS/2'] + 76);
  const advance = (glyph) => data.readUInt16BE(tables.hmtx + 4 * Math.min(glyph, metrics - 1));
  const box = (glyph) => {
    const from = longLoca ? data.readUInt32BE(tables.loca + 4 * glyph) : 2 * data.readUInt16BE(tables.loca + 2 * glyph);
    const to = longLoca ? data.readUInt32BE(tables.loca + 4 * glyph + 4) : 2 * data.readUInt16BE(tables.loca + 2 * glyph + 2);
    if (to === from) return null;
    const at = tables.glyf + from;
    return { xMin: data.readInt16BE(at + 2), yMin: data.readInt16BE(at + 4), xMax: data.readInt16BE(at + 6), yMax: data.readInt16BE(at + 8) };
  };
  // cmap: the Windows Unicode table, format 4.
  const cmap = tables.cmap;
  let sub = null;
  for (let at = 0, count = data.readUInt16BE(cmap + 2); at < count; at += 1) {
    const record = cmap + 4 + at * 8;
    if (data.readUInt16BE(record) === 3 && data.readUInt16BE(record + 2) === 1) sub = cmap + data.readUInt32BE(record + 4);
  }
  const segments = data.readUInt16BE(sub + 6) / 2;
  const ends = sub + 14;
  const starts = ends + 2 * segments + 2;
  const deltas = starts + 2 * segments;
  const offsets = deltas + 2 * segments;
  const glyphOf = (code) => {
    for (let at = 0; at < segments; at += 1) {
      if (data.readUInt16BE(ends + 2 * at) < code) continue;
      const start = data.readUInt16BE(starts + 2 * at);
      if (start > code) return 0;
      const delta = data.readInt16BE(deltas + 2 * at);
      const offset = data.readUInt16BE(offsets + 2 * at);
      if (!offset) return (code + delta) & 0xffff;
      const glyph = data.readUInt16BE(offsets + 2 * at + offset + 2 * (code - start));
      return glyph ? (glyph + delta) & 0xffff : 0;
    }
    return 0;
  };
  return { unitsPerEm, winAscent, winDescent, advance, box, glyphOf };
}

const FONT_FILES = { 'Montserrat ExtraBold': 'Montserrat-ExtraBold.ttf', 'Montserrat SemiBold': 'Montserrat-SemiBold.ttf' };
const fonts = Object.fromEntries(Object.entries(FONT_FILES).map(([name, file]) => [name, readFont(join(FONTS, file))]));

/** The ink box of one line of an ASS event set with \an7 at (x, y), as libass sets it: px on the canvas. */
function inkBox(text, { font, fs, fsp, x, y }) {
  const face = fonts[font];
  const size = (fs * face.unitsPerEm) / (face.winAscent + face.winDescent);
  const k = size / face.unitsPerEm;
  const base = y + face.winAscent * k;
  let pen = x;
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const char of text) {
    const glyph = face.glyphOf(char.codePointAt(0));
    assert.ok(glyph, `the font draws “${char}”`);
    const ink = face.box(glyph);
    if (ink) {
      left = Math.min(left, pen + ink.xMin * k);
      right = Math.max(right, pen + ink.xMax * k);
      top = Math.min(top, base - ink.yMax * k);
      bottom = Math.max(bottom, base - ink.yMin * k);
    }
    pen += face.advance(glyph) * k + fsp;
  }
  return { x: left, y: top, w: right - left, h: bottom - top, em: size };
}

/** Every text event of a script with where it starts and where it ends up (a \move has both). */
function textEvents(ass) {
  return ass
    .split('\n')
    .filter((line) => line.startsWith('Dialogue:') && !line.includes('\\p1'))
    .map((line) => {
      const style = line.split(',')[3];
      const body = line.slice(line.indexOf('{'));
      const tags = body.slice(1, body.indexOf('}'));
      const text = body.slice(body.indexOf('}') + 1);
      const number = (name) => Number(new RegExp(`\\\\${name}(-?[\\d.]+)`).exec(tags)?.[1]);
      const font = /\\fn([^\\}]+)/.exec(tags)[1];
      const move = /\\move\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)/.exec(tags);
      const pos = /\\pos\(([-\d.]+),([-\d.]+)\)/.exec(tags);
      const places = move ? [[+move[1], +move[2]], [+move[3], +move[4]]] : [[+pos[1], +pos[2]]];
      return { style, text, font, fs: number('fs'), fsp: number('fsp') || 0, places, line };
    });
}

/** A version of every style: shots on a recording and a picture, the person's window on either side, the proof as a quote and as a figure, the card and the closing said to camera. */
function styles() {
  const many = [];
  const add = (name, value, hook = 'h1', frames = {}) => {
    const plan = read(value);
    const timeline = buildTimeline(plan, hook, takes(plan));
    for (const segment of timeline.segments) if (frames[segment.kind]) segment.frame = frames[segment.kind];
    many.push({ name, timeline });
  };
  add('face, recording, picture, proof, card', raw());
  add('opening on the result', { ...raw(), hooks: [{ id: 'h1', say: 'Ask Claude which of your Instagram posts did best.', show: 'Ask Claude which post did best', lead: 'b1' }] });
  add('opening over a recording', { ...raw(), hooks: [{ id: 'h1', say: 'Give Claude your Instagram numbers with one connector.', show: 'Claude and your Instagram numbers', over: 'b1' }] });
  const corner = { ...raw(), presenter: { clip: CLIP, corner: true, close: true }, voice: { name: 'Liam', own: true } };
  add('window on the left, closing said', corner, 'h1', { footage: { band: 640, corner: { side: 'left', x: 120, y: 800, enters: true } } });
  add('window on the right', corner, 'h1', { footage: { band: 640, corner: { side: 'right', x: 744, y: 322, enters: true } }, image: { band: 640, corner: { side: 'right', x: 744, y: 322 } } });
  const figure = raw();
  figure.beats[2].visual = { kind: 'proof', figure: '12,000+', label: 'teams post with it every single week', by: 'Usage, counted Dec 2026' };
  add('proof as a figure', figure);
  const long = raw();
  long.language = 'fr';
  long.hooks[0] = { id: 'h1', say: 'Votre agent a écrit la publication entière et maintenant vous la regardez partir partout, sur trois réseaux à la fois.', show: 'Regardez-la partir partout sur trois réseaux' };
  long.beats[0].show = 'Une seule demande pour trois réseaux sociaux en même temps';
  long.beats[2].visual = { kind: 'proof', quote: 'I set it up on a Friday afternoon and by Monday every one of our nine accounts was posting on its own, without a single error.', by: 'Margarethe Oppenheimer-Vasquez, Head of Social at a very large agency', stars: 4 };
  long.beats[3].visual = { kind: 'card', title: 'Acme Social Publishing Platform', line: 'Start free today, no card and no sales call', url: 'app.acme-social-publishing.com/start', logo: 'logo.png' };
  add('long words everywhere, two lines of AI line', long);
  // At every limit at once: the longest quote with five stars and long credits, an address said as one word, a
  // question in two sentences over the result, an offer with a long word, a German compound said to the camera.
  const most = raw();
  most.hooks = [
    { id: 'h1', say: 'Stop digging through insights. Ask Claude instead.', show: 'Stop digging through insights. Ask Claude instead.', lead: 'b1' },
    { id: 'h2', say: 'Alle Social-Media-Beiträge an einem Ort, ohne Umwege.', show: 'Alles an einem Ort' },
  ];
  most.beats[0].say = 'Open app.acme-social-publishing.com/settings and connect your accounts.';
  most.beats[2].visual = { kind: 'proof', quote: LONGEST_QUOTE, by: 'Margarethe Oppenheimer-Vasquez, Head of Social', source: 'Review on G2, published 14 November 2026', stars: 5 };
  most.beats[3].visual = { ...most.beats[3].visual, line: 'Post everywhere from one place, free forever' };
  add('every limit at once, on the result', most);
  add('every limit at once, said to the camera', most, 'h2');
  const limit = raw();
  limit.beats[2].visual = { kind: 'proof', figure: '1,234,567,890.12', label: 'teams post with it every single week, all year', by: 'Usage, counted Dec 2026' };
  add('a figure at its limit', limit);
  // The openings of stage I2 at their limits: the longest question with a small line above it and the rest of the line
  // captioned, a card of 64 characters, three lines of the old way, the person beside the recording, and the same in
  // French, where the AI line takes two lines.
  const band = { opening: { recording: {} } };
  const openings = raw();
  openings.hooks = [
    { id: 'h1', say: 'You keep posting and never know what works. Ask Claude which of your posts did best this month.', show: 'Which post did best?', style: 'typed', kicker: 'Ask Claude, in plain words:', ask: 'Which of my Instagram posts did best this month, and why did it work so?', answer: '1,922 views and 41 saves now' },
    { id: 'h2', say: 'Is anything you post working? No idea. You just keep posting and hoping.', show: 'Is anything you post working? No idea. You just keep on posting.', key: 'No idea.', style: 'card', kicker: 'For people who post every day' },
    { id: 'h3', say: 'Stop digging through insights for every single post. Ask Claude instead, in one question.', show: 'Ask Claude instead', style: 'compare', before: ['Open every post one by one, then', 'Copy every number into a sheet', 'Guess which one of them worked'] },
    { id: 'h4', say: 'Ask Claude which of your Instagram posts did best this month, and why it worked.', show: 'Which post did best?', key: 'did best', style: 'split' },
    { id: 'h5', say: 'Ask Claude.', show: 'Ask Claude', style: 'typed', ask: 'Which post did best?' },
  ];
  for (const hook of ['h1', 'h2', 'h3', 'h4']) add(`the ${hook} opening of stage I2`, openings, hook, band);
  const fr = structuredClone(openings);
  fr.language = 'fr';
  for (const hook of ['h1', 'h3', 'h4']) add(`the ${hook} opening of stage I2, AI line on two lines`, fr, hook, band);
  // A typed line too short for a recording to rise: the answer pops large under the question.
  const short = read(openings);
  many.push({ name: 'a short typed opening, its answer large', timeline: buildTimeline(short, 'h5', { ...takes(short), h5: { seconds: 1.4, words: evenWords('Ask Claude.', 1.4) } }) });
  // The longest question in a line too short to type it and still show the recording: the answer large, at the bottom.
  const hurried = buildTimeline(short, 'h1', { ...takes(short), h1: { seconds: 2.4, words: evenWords(short.hooks[0].say, 2.4) } });
  assert.ok(layoutOf(hurried.segments[0], { notice: hurried.notice }).answer, 'the answer pops under the question');
  many.push({ name: 'the longest typed question said fast, its answer large', timeline: hurried });
  // Short sentences said fast: a page for each, one after the other.
  const fast = raw();
  fast.hooks[0] = { id: 'h1', say: 'Stop. Look. Now. It posts for you.', show: 'Look' };
  const plan = read(fast);
  const timeline = buildTimeline(plan, 'h1', { ...takes(plan), h1: { seconds: 1.2, words: evenWords(plan.hooks[0].say, 1.2) } });
  many.push({ name: 'short sentences said fast', timeline });
  return many;
}

/** A quote at the normaliser's limit of 160 characters. */
const LONGEST_QUOTE = 'I set it up on a Friday afternoon and by Monday every one of our nine client accounts was posting on its own, every single day, without one error or a missed post.'.slice(0, 160);

test('every word drawn lands inside the part of the screen the apps leave free (SPEC 3.1)', () => {
  let checked = 0;
  for (const { name, timeline } of styles()) {
    const ass = buildAss(timeline);
    for (const event of textEvents(ass)) {
      assert.ok(fonts[event.font], `${name}: a font of the look (${event.font})`);
      for (const [x, y] of event.places) {
        const box = inkBox(event.text, { ...event, x, y });
        assert.ok(inSafe(box), `${name}: “${event.text}” (${event.style}) at ${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.w)}x${Math.round(box.h)} is outside the safe area`);
        // Anything that can be said is 60 px or more; the small print of credits and the AI line is 30 or more.
        const least = ['Caption', 'Figure'].includes(event.style) ? 60 : 30;
        assert.ok(box.em >= least - 0.5, `${name}: “${event.text}” (${event.style}) is ${box.em.toFixed(1)} px`);
        checked += 1;
      }
    }
  }
  assert.ok(checked > 400, `${checked} boxes checked`);
});

test('the pills and the boxes behind key words stay inside it too', () => {
  for (const { name, timeline } of styles()) {
    for (const line of buildAss(timeline).split('\n').filter((item) => /^Dialogue: (5|7|10),.*\\p1/.test(item))) {
      // A shape that moves (a card's words sinking) is checked where it starts and where it ends up.
      const pos = /\\pos\(([-\d.]+),([-\d.]+)\)/.exec(line);
      const move = /\\move\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)/.exec(line);
      const places = move ? [[+move[1], +move[2]], [+move[3], +move[4]]] : [[+pos[1], +pos[2]]];
      const path = line.slice(line.indexOf('\\p1}') + 4, line.lastIndexOf('{'));
      const numbers = path.split(' ').filter((part) => /^-?[\d.]+$/.test(part)).map(Number);
      const xs = numbers.filter((_, at) => at % 2 === 0);
      const ys = numbers.filter((_, at) => at % 2 === 1);
      for (const [x, y] of places) {
        const box = { x: x + Math.min(...xs), y: y + Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
        assert.ok(inSafe(box), `${name}: a shape at ${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.w)}x${Math.round(box.h)} is outside the safe area`);
      }
    }
  }
});

/** Centiseconds of an ASS time. */
const cs = (time) => {
  const [h, m, rest] = time.split(':');
  return Math.round((Number(h) * 3600 + Number(m) * 60 + Number(rest)) * 100);
};
const timesOf = (line) => {
  const parts = line.split(',');
  return { start: cs(parts[1]), end: cs(parts[2]) };
};
const flat = (text) => String(text).toLowerCase().replace(/[\s.,!?;:“”]+/g, '');

test('every word given to a shot is drawn in it: nothing lost to a page, a size or a line too long', () => {
  for (const { name, timeline } of styles()) {
    const events = textEvents(buildAss(timeline));
    for (const segment of timeline.segments) {
      // What is drawn during the shot, in the order it is drawn: the parts of a word cut in two follow each other.
      const drawn = flat(events.filter(({ line }) => {
        const { start } = timesOf(line);
        return start >= Math.round(segment.start * 100) - 3 && start < Math.round(segment.end * 100) - 1;
      }).map((event) => event.text).join(''));
      const visual = segment.visual ?? {};
      const layout = layoutOf(segment, { notice: timeline.notice }).name;
      // A shot of proof shows its quote and a closing card its own line; every other shot, the words said over it.
      // A typed opening captions only what its bubble does not already show (restOfLine).
      const given = ['proof', 'card', 'headline'].includes(layout) ? [] : (layout === 'typed' ? segment.open.rest : segment.words).map((word) => word.text);
      // A card opening shows its own words, slammed in on the voice; a typed one its question and its answer too.
      if (layout === 'headline') given.push(...String(segment.show ?? '').split(' '), ...String(segment.open.kicker ?? '').split(' '));
      if (layout === 'typed') given.push(...segment.open.ask.split(' '));
      if (layout === 'compare') given.push(...segment.open.before.join(' ').split(' '));
      if (segment.lead) given.push(...String(segment.show ?? '').split(' '));
      if (layout === 'proof') given.push(...[visual.quote ?? `${visual.figure} ${visual.label ?? ''}`, visual.by, visual.source].join(' ').split(' '));
      if (layout === 'card') given.push(...String(visual.line ?? '').split(' '));
      for (const word of given.filter((item) => flat(item))) assert.ok(drawn.includes(flat(word)), `${name}, ${segment.id}: “${word}” is not drawn`);
    }
  }
});

test('no two words are drawn over each other', () => {
  for (const { name, timeline } of styles()) {
    const boxes = textEvents(buildAss(timeline))
      .filter((event) => event.style !== 'Figure')
      .map((event) => ({ ...event, ...timesOf(event.line), box: inkBox(event.text, { ...event, x: event.places.at(-1)[0], y: event.places.at(-1)[1] }) }));
    for (const [at, one] of boxes.entries()) {
      for (const other of boxes.slice(at + 1)) {
        if (one.end <= other.start || other.end <= one.start) continue;
        const w = Math.min(one.box.x + one.box.w, other.box.x + other.box.w) - Math.max(one.box.x, other.box.x);
        const h = Math.min(one.box.y + one.box.h, other.box.y + other.box.h) - Math.max(one.box.y, other.box.y);
        assert.ok(w <= 2 || h <= 2, `${name}: “${one.text}” and “${other.text}” overlap from ${Math.max(one.start, other.start) / 100} s`);
      }
    }
  }
});

test('the words of a shot are on its own frames: never on the first frame of the next one', () => {
  for (const { name, timeline } of styles()) {
    const fps = timeline.fps;
    // ffmpeg hands libass a frame's time in whole milliseconds (time base 1/24000), and libass shows an event while
    // start <= t < end.
    const shown = (frame) => Math.trunc((frame * 1000 * 1000) / (fps * 1000));
    const shotOf = (frame) => timeline.segments.findIndex((segment) => frame >= Math.round(segment.start * fps) && frame < Math.round(segment.start * fps) + segment.frames);
    for (const line of buildAss(timeline).split('\n').filter((item) => item.startsWith('Dialogue:') && !/,Notice,/.test(item) && !/^Dialogue: 1[01],/.test(item))) {
      const { start, end } = timesOf(line);
      const frames = [];
      for (let frame = 0; frame < Math.round(timeline.seconds * fps) + 2; frame += 1) if (shown(frame) >= start * 10 && shown(frame) < end * 10) frames.push(frame);
      assert.ok(frames.length, `${name}: an event that shows on no frame: ${line.slice(0, 60)}`);
      assert.equal(new Set(frames.map(shotOf)).size, 1, `${name}: an event across a cut: ${line.slice(0, 80)}`);
    }
  }
});

test('a long proof keeps its quote above who said it, and all of it on screen a second before the shot ends', () => {
  const value = raw();
  value.beats[2].visual = { kind: 'proof', quote: LONGEST_QUOTE, by: 'Margarethe Oppenheimer-Vasquez, Head of Social', source: 'Review on G2, published 14 November 2026', stars: 5 };
  const plan = read(value);
  for (const seconds of [3, 4.5]) {
    const timeline = buildTimeline(plan, 'h1', { ...takes(plan), b3: { seconds, words: evenWords(plan.beats[2].say, seconds) } });
    const proof = timeline.segments.find((segment) => segment.kind === 'proof');
    const events = textEvents(buildAss(timeline)).map((event) => ({ ...event, ...timesOf(event.line), box: inkBox(event.text, { ...event, x: event.places.at(-1)[0], y: event.places.at(-1)[1] }) }));
    const quote = events.filter((event) => event.style === 'Quote' && event.text !== '“');
    const credits = events.filter((event) => event.style === 'Credit');
    assert.equal(quote.length, LONGEST_QUOTE.split(' ').length, 'every word of the quote');
    const lowest = Math.max(...quote.map((event) => event.box.y + event.box.h));
    const highest = Math.min(...credits.map((event) => event.box.y));
    assert.ok(lowest + 20 <= highest, `the quote ends at ${Math.round(lowest)}, the credits start at ${Math.round(highest)}`);
    // Each word fades in from the moment it is said: the last one comes a second before the end.
    const last = Math.max(...quote.map((event) => Number(/\\t\((\d+),/.exec(event.line)?.[1] ?? 0) / 10 + event.start));
    assert.ok(last <= Math.round(proof.end * 100) - 95, `the last word comes at ${last / 100} s, the shot ends at ${proof.end} s`);
  }
});

test('a line said over a recording turns its page at the end of a phrase, never inside one', () => {
  const joiners = new Set(['and', 'but', 'or', 'so', 'then', 'because', 'with', 'which', 'that', 'when', 'where', 'if']);
  // Words a phrase never ends on: a page that stops there reads as cut off (“and why” | “it worked.”).
  const hanging = new Set(['a', 'an', 'the', 'your', 'my', 'our', 'their', 'its', 'to', 'of', 'in', 'on', 'at', 'for', 'from', 'and', 'or', 'but', 'why', 'how', 'what', 'which', 'that', 'with']);
  // With punctuation or a joiner to turn at, a page turns there; a phrase too long for a page is cut in even parts.
  for (const [say, phrased] of [
    ['Claude names your best post: views, saves, shares, and why it worked. Then check your numbers.', true],
    ['It answers from your real data: views, reach, saves, shares, and why it worked.', true],
    ['Add Upload-Post to Claude as a connector with one name and one URL, and it is ready.', false],
  ]) {
    const value = raw();
    value.beats[0].say = say;
    const plan = read(value);
    const timeline = buildTimeline(plan, 'h1', { ...takes(plan), b1: { seconds: 5, words: evenWords(say, 5) } });
    const shot = timeline.segments.find((segment) => segment.id === 'b1');
    // An event starts half a frame before its first frame.
    const inShot = (start) => start >= Math.round(shot.start * 100) - 3 && start < Math.round(shot.end * 100) - 3;
    const words = textEvents(buildAss(timeline)).filter((event) => event.style === 'Caption' && inShot(timesOf(event.line).start));
    const pages = [...new Set(words.map((event) => timesOf(event.line).start))].map((start) => words.filter((event) => timesOf(event.line).start === start).map((event) => event.text));
    assert.ok(pages.length >= 2, say);
    assert.equal(pages.flat().join(' '), say, 'every word, in order');
    for (const [at, page] of pages.slice(0, -1).entries()) {
      const turn = `“${page.join(' ')}” | “${pages[at + 1].join(' ')}”`;
      assert.ok(!hanging.has(page.at(-1).toLowerCase()), turn);
      if (phrased) assert.ok(/[.!?…,;:]$/.test(page.at(-1)) || joiners.has(pages[at + 1][0].toLowerCase()), turn);
    }
  }
});

test('a question over the result is read whole before the cut, and a closing offer is one page', () => {
  for (const show of ['Ask Claude which post did best', 'Stop digging through insights. Ask Claude instead.', 'Your best Instagram post this month, found in one question']) {
    const plan = read({ ...raw(), hooks: [{ id: 'h1', say: 'Ask Claude which of your Instagram posts did best.', show, lead: 'b1' }] });
    const timeline = buildTimeline(plan, 'h1', takes(plan));
    const cut = timeline.segments[0].lead.frames / timeline.fps;
    const before = textEvents(buildAss(timeline)).filter((event) => timesOf(event.line).start === 0 && event.style === 'Caption');
    // Beside it, the result's second figure in its key-word box (LOOK 6), now that no buttons' column pushes it out.
    assert.equal(flat(before.map((event) => event.text).join('')).replace(/41saves$/, ''), flat(show), show);
    for (const event of before) assert.ok(timesOf(event.line).end >= Math.round(cut * 100) - 3, `“${event.text}” stays until the cut`);
  }
  for (const line of ['Start free, no card', 'Post everywhere from one place, free forever', 'Try it free for fourteen days, no card required']) {
    const value = raw();
    value.beats[3].visual = { ...value.beats[3].visual, line };
    const plan = read(value);
    const ass = buildAss(buildTimeline(plan, 'h1', takes(plan)));
    const card = textEvents(ass).filter((event) => event.style === 'Caption' && line.includes(event.text.replace(/[,.]$/, '')) && timesOf(event.line).end === Math.max(...textEvents(ass).map((item) => timesOf(item.line).end)));
    assert.equal(flat(card.map((event) => event.text).join('')), flat(line), `${line}: one page to the end`);
    // The address sits under the last line shown, never an empty line lower.
    const lowest = Math.max(...card.map((event) => inkBox(event.text, { ...event, x: event.places[0][0], y: event.places[0][1] })).map((box) => box.y + box.h));
    const pill = Math.max(...[...ass.matchAll(/^Dialogue: 7,.*\\pos\([\d.]+,([\d.]+)\)/gm)].map((match) => Number(match[1])));
    assert.ok(pill - lowest > 30 && pill - lowest < 110, `${line}: the address is ${Math.round(pill - lowest)} px under the offer`);
    // And it keeps moving to the end: its edge swells and settles about once a second.
    const swell = [...ass.matchAll(/\\t\((\d+),(\d+),\\bord7\)/g)].map((match) => Number(match[1]) / 1000);
    assert.ok(swell.length >= 2, `${line}: the address does not move`);
    for (const [at, start] of swell.entries()) if (at) assert.ok(start - swell[at - 1] <= 2, `${line}: still for ${start - swell[at - 1]} s`);
  }
});

test('a recording never plays slower than it was recorded, nor more than twice as fast, and ends on the result', () => {
  for (const [from, to, seconds] of [[28, 30, 2.5], [6.5, 10, 3.2], [16.5, 18.4, 2.1], [19, 23.6, 4.4], [24, 28.8, 3], [2, 3, 4], [0, 10, 3]]) {
    const play = playback({ from, to }, seconds);
    const label = `${from}-${to} in ${seconds} s`;
    assert.ok(play.speed >= 1 && play.speed <= PLAYBACK.fastest, `${label}: ${play.speed}`);
    // What it shows ends where the range ends, where the result is.
    assert.ok(Math.abs(play.start + play.span - to) < 1e-9, label);
    const shown = play.span / play.speed;
    assert.ok(shown <= seconds + 1e-9, label);
    // Faster than recorded only to end on the shot's last frame.
    if (play.speed > 1) assert.ok(Math.abs(shown - seconds) < 1e-9, label);
    // The picture never runs out: its last frame is held to the end, with half a second to spare.
    assert.ok(Math.abs(shown + play.hold - (seconds + 0.5)) < 1e-9, label);
    assert.equal(play.holds, seconds - shown >= 1 / CANVAS.fps, label);
    // The moment of the file a moment of the shot shows, never past the range.
    assert.equal(recordedAt(play, 0), play.start);
    assert.ok(Math.abs(recordedAt(play, seconds + 5) - to) < 1e-9, label);
  }
  // 1.9 s under 2.1 s: at its own speed, its last frame held for 0.2 s.
  near(playback({ from: 16.5, to: 18.4 }, 2.1), { start: 16.5, span: 1.9, speed: 1, hold: 0.7 });
  // 10 s under 3 s: twice as fast, from 4 s, so its last 6 s show.
  near(playback({ from: 0, to: 10 }, 3), { start: 4, span: 6, speed: 2, hold: 0.5 });
  near({ at: recordedAt(playback({ from: 0, to: 10 }, 3), 1.5) }, { at: 7 });
  // Past 1.15 times its speed, the band says how fast, to a tenth.
  assert.equal(speedText(playback({ from: 24, to: 28.8 }, 3).speed), '1.6x speed');
  assert.equal(speedText(playback({ from: 6.5, to: 10 }, 3.2).speed), null);
  assert.equal(speedText(1.15), null);
  assert.equal(speedText(1.16), '1.2x speed');
  assert.equal(speedText(2), '2x speed');
});

test('the face of a clip is where it moves most', () => {
  const width = 108;
  const height = 192;
  // A still grey picture with a talking patch (a mouth, eyes) at 54, 84 and a shirt that barely moves lower down.
  const frames = Array.from({ length: 24 }, (_, at) => {
    const frame = new Uint8Array(width * height).fill(90);
    for (let y = 70; y < 98; y += 1) for (let x = 44; x < 64; x += 1) frame[y * width + x] = at % 2 ? 170 : 60;
    for (let y = 140; y < 190; y += 1) for (let x = 20; x < 88; x += 1) frame[y * width + x] = 90 + (at % 3);
    return frame;
  });
  const point = facePoint(frames, width, height);
  assert.ok(Math.abs(point.x - 540) <= 12 && Math.abs(point.y - 840) <= 12, JSON.stringify(point));
  // Nothing moves: no face can be told, and the look's own point is used.
  assert.equal(facePoint(Array.from({ length: 24 }, () => new Uint8Array(width * height).fill(90)), width, height), null);
  assert.equal(facePoint(frames.slice(0, 2), width, height), null);
});

test('the person’s window and the band make room for each other and for the AI line', () => {
  const { size, ring } = LOOK.corner;
  for (const notice of ['Lips moved and voice generated with AI.', 'Cette performance met en scène un interprète synthétique, et sa voix aussi.']) {
    const parts = noticeParts(notice);
    const value = { ...raw(), presenter: { clip: CLIP, corner: true } };
    const plan = read(value);
    const timeline = buildTimeline(plan, 'h1', takes(plan));
    const layout = layoutOf(timeline.segments.find((segment) => segment.kind === 'footage'), { notice });
    // A recording with text from the band's top down: the band would rise above it.
    const lines = [{ y: rowOf(LOOK.band.top), h: rowOf(1200) - rowOf(LOOK.band.top) }];
    for (const spotBottom of [700, 1100, null]) {
      const { band, corner } = placeBand(layout, { corner: true, spotBottom, camera: { held: [TIGHT], source: SOURCE, framed: LOOK.band.top }, lines });
      // Whatever the band does, it stays under the caption's last line.
      assert.ok(band >= LOOK.band.least + (layout.caption - LOOK.words.caption), `${notice}: band at ${band}`);
      if (corner.side !== 'right') continue;
      // On the right, the window sits under the AI line, inside the safe area, and the band starts under it.
      const ringTop = corner.y - ring;
      assert.ok(ringTop >= SAFE.top, `the window's top at ${ringTop}`);
      assert.ok(ringTop >= parts.lines.at(-1).capTop + Math.round(LOOK.type.notice.em * 0.75), `${notice}: the window covers the AI line`);
      assert.ok(band >= corner.y + (corner.size ?? size) + ring + 8, `${notice}: the band at ${band} runs into the window`);
    }
  }
});

test('the widths the layout is set with are the fonts’ own', () => {
  const sample = ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]^_`abcdefghijklmnopqrstuvwxyz|~“”’–…€×';
  for (const [weight, font] of [['heavy', 'Montserrat ExtraBold'], ['medium', 'Montserrat SemiBold']]) {
    const face = fonts[font];
    for (const char of sample) {
      const truth = (face.advance(face.glyphOf(char.codePointAt(0))) / face.unitsPerEm) * 100;
      assert.ok(Math.abs(textWidth(char, 100, { weight, track: 0 }) - truth) < 0.6, `${weight} “${char}”: ${textWidth(char, 100, { weight, track: 0 })} against ${truth}`);
    }
  }
  // \fs is the em over 0.639, as the fonts' vertical metrics make it.
  for (const face of Object.values(fonts)) assert.ok(Math.abs(face.unitsPerEm / (face.winAscent + face.winDescent) - LOOK.fs) < 0.002);
});

test('the safe area', () => {
  // The lead's decision of notes I7 4: words and figures down to y 1480 and never right of x 960, at any height.
  assert.deepEqual(SAFE, { left: 120, right: 960, top: 269, bottom: 1480, column: { left: 960, top: 840 } });
  assert.ok(inSafe({ x: 120, y: 269, w: 840, h: 1211 }));
  assert.ok(!inSafe({ x: 119, y: 300, w: 10, h: 10 }));
  assert.ok(!inSafe({ x: 900, y: 300, w: 70, h: 10 }));
  assert.ok(inSafe({ x: 200, y: 1200, w: 10, h: 60 }));
  assert.ok(!inSafe({ x: 200, y: 1450, w: 10, h: 40 }));
  assert.ok(inSafe({ x: 136, y: 900, w: 824, h: 100 }));
  assert.ok(!inSafe({ x: 136, y: 1300, w: 830, h: 20 }));
  assert.ok(!inSafe(null) && !inSafe({ x: 1, y: 2, w: NaN, h: 3 }));
});

test('what the cut writes itself is in the ad\'s language: the AI badge, the compare labels, the speed pill', async () => {
  const { labelsOf, speedText } = await import('../server/creative.mjs');
  assert.deepEqual(['en', 'es', 'fr', 'de', 'pt', 'it', 'ja'].map((language) => labelsOf(language).badge), ['AI', 'IA', 'IA', 'KI', 'IA', 'IA', 'AI']);
  assert.equal(speedText(1.6, 'es'), 'Velocidad x1,6');
  assert.equal(speedText(1.6), '1.6x speed');
  // The badge keeps the width of "AI", so the words wrap the same in every language.
  assert.deepEqual(noticeParts('Voz generada con IA.', 'IA').badge.w, noticeParts('Voz generada con IA.').badge.w);
  assert.equal(noticeParts('Stimme mit KI erzeugt.', 'KI').badge.text, 'KI');
  assert.equal(labelsOf('es').with('Upload-Post'), 'Con Upload-Post');
});
