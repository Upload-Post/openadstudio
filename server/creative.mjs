import { createHash } from 'node:crypto';

import { CAMERA, FIRST_MARK, LEGIBLE, ROOM, TAIL, cameraMoves, cameraPath, shapeView, viewAt, wideView } from './camera.mjs';
import { editFilms, filmKey, filmWords, filmingItems, isActed, normalizeActed } from './script.mjs';
import { MUSIC_CHOICE_VERSION, MUSIC_MODELS, musicCostOf, musicModel, usualMusicModel } from './sound.mjs';
import { PROOF_WHERE, UserError, list, oneOf, referenceAds, safeHttpUrl, slugify, str, withoutLogin } from './workspace.mjs';

/**
 * The plan of an ad, and the arithmetic that turns it into a cut: which
 * pieces to generate, how long each shot lasts, where every word of the
 * captions lands. Nothing here touches the disk, fal or ffmpeg, so all of it
 * can be tested with plain values.
 *
 * The plan is written by the brain, a model that has just read the open web:
 * it is coerced to a known shape before anything is generated from it.
 */

export const CANVAS = { width: 1080, height: 1920, fps: 24 };

/**
 * What a viewer can read with the app's own interface on top: x 120 to 960, y 269 to 1480 (TikTok's caption and buttons
 * sit below about 1500 and in the right 120 px; the lead's decision of notes I7 4, which took the old limits of 1248
 * and of x 780 below y 840 away). `column` is kept for the layouts that read it; it no longer narrows anything. The
 * picture may fill the canvas; text and anything that must be read stays inside.
 */
export const SAFE = { left: 120, right: 960, top: 269, bottom: 1480, column: { left: 960, top: 840 } };

/** Whether a box `{ x, y, w, h }` of the canvas lies inside the safe area. Half a pixel of rounding is allowed. */
export function inSafe(rect) {
  const { x, y, w, h } = rect ?? {};
  if (![x, y, w, h].every((value) => typeof value === 'number' && Number.isFinite(value))) return false;
  const e = 0.5;
  if (x < SAFE.left - e || x + w > SAFE.right + e || y < SAFE.top - e || y + h > SAFE.bottom + e) return false;
  return y + h <= SAFE.column.top + e || x + w <= SAFE.column.left + e;
}

/** The colours a plan may pick for its field, all at 8.8:1 or more against the ink. */
export const FIELDS = { yellow: '#FFD60A', lime: '#C6F432', aqua: '#5CE1E6', orange: '#FF9F1C', pink: '#FF8FB1' };

/**
 * The look (the design round of 9 Dec 2026, "words first"): big ink type on one bright field carries the ad, and the
 * recording shows below it in a band. Sizes are the em in canvas px; libass is given `\fs` = em / `fs`.
 */
export const LOOK = {
  ink: '#111111',
  white: '#FFFFFF',
  field: 'yellow',
  fs: 0.639,
  tracking: -0.02,
  // Where text starts, and how far right it may go (`column` below SAFE.column.top).
  text: { left: 136, right: 944, column: 944 },
  type: {
    figure: { em: 330, track: -8 },
    card: { em: 140, pitch: 168 },
    face: { em: 124, pitch: 130, small: { em: 96, pitch: 112 }, lines: 3 },
    caption: { em: 78, pitch: 96, lines: 2, words: 5 },
    quote: { em: 92, pitch: 106 },
    close: { em: 96, pitch: 112, said: 88 },
    name: { em: 64, proof: 54 },
    unit: { em: 116 },
    kicker: { em: 62, pitch: 74 },
    address: { em: 60 },
    label: { em: 42, track: 3 },
    credit: { em: 42 },
    notice: { em: 30, pitch: 36, alpha: 0.8 },
  },
  // The AI line: an "AI" badge, then the words, at the top of the safe area; a second line pushes what is below down.
  notice: { capTop: 276, padX: 12, padY: 6, gap: 10 },
  // The words band under a one-line AI line: the label pill's top, the caption's capitals.
  words: { label: 322, caption: 410 },
  label: { padX: 0.55, padY: 0.42 },
  // A box comes in whole as its word is said (`early` 0): started 40 ms before it, a frame showed the box and half a word
  // the voice had not said yet ("whic", notes I6 8); swiped across its word, it cut the letters it had not reached
  // ("view|s", notes I9 6). A key phrase grows a word at a time.
  key: { padX: 0.16, padTop: 0.17, padBottom: 0.24, radius: 0.12, early: 0, left: 124 },
  fade: 0.07,
  // The recording band: its top, how far it may move to fall in a gap, the readable window inside it, the dark edges.
  // The readable window runs to y 1480 (notes I7 4): the recording, read large, takes the height the app leaves free.
  band: { top: 640, reach: 60, least: 584, window: 24, bottom: 1480, ramp: 72, fade: { from: 1500, length: 260, amount: 0.9 } },
  // Dimmed and softened, never so blurred that it reads as hidden (TikTok rejects pictures that look covered up).
  // `share`: the blur grows with the letters on the canvas (a share of their height), so lines read large stay texture.
  // `screen`: the glass of a shot with no figure lit, whose point is the screen itself (notes I11 8): lighter, so the
  // setup and the prompt read as a lit screen, and blurred near as much, so the lines around stay texture (review of
  // I11: at 1.5 they read cut mid-word, a placeholder address under the lit line taken for the real one).
  glass: { dim: 0.3, blur: 3, share: 0.34, screen: { dim: 0.62, blur: 3, share: 0.3 } },
  spot: { radius: 14, fade: 0.3 },
  // How long the camera takes to move (LOOK 4: wide to tight in 0.8 to 1.0 s; faster reads as a snap zoom on text).
  move: 0.8,
  drift: 0.035,
  push: 0.07,
  // `open`: where it starts under a typed or compare opening with no recording to rise (their words end near y 1000).
  footer: { top: 1480, open: 1290, tint: 0.5, drift: 0.03 },
  face: { band: 700, rule: 12, at: 1000, source: { x: 540, y: 630 }, close: 760 },
  // The figure of an opening on the result is its true value from frame 0 and settles from 88 % of its size: a count
  // from 80 % put a wrong figure (1,711 for 1,922) on the first frame, the one a viewer and a thumbnail see (notes I6 8).
  result: { band: 910, rise: [0.5, 0.95], count: 0.45, from: 1, size: 0.88 },
  // `rate`, `drift`: once risen the card sinks `rate` px a second, `drift` px at most, to its shot's end (notes I11 1).
  proof: { x: 120, y: 300, w: 840, h: 860, radius: 40, outline: 6, shadow: 16, rise: 36, pad: 44, rate: 10, drift: 40 },
  tile: { x: 120, y: 300, size: 136, radius: 30, outline: 5, shadow: 10, logo: 104 },
  // The person's window, ring included, inside the safe area (notes I11 4: on the right it ran 96 px past x 960): lower
  // left with its ring at x 120, or smaller on the words band's right, where the caption wraps 24 px before its ring.
  corner: { size: 300, ring: 6, x: 126, below: 48, top: 760, bottom: 1000, right: { x: 714, y: 318, wrap: 684, size: 240 }, fade: 0.22, rise: 36, enter: 0.3 },
  // The openings of stage I2 (LOOK 6, d3's frames 03 to 06). `band`: the least top of the recording band that rises
  // under them; it goes lower when their words need the room.
  // `quick`: the longest the question takes to type (notes I8 2: a half-typed question in the first second says nothing).
  typed: { bubble: { x: 120, y: 372, w: 840, radius: 44, outline: 6, shadow: 14, padX: 44, padY: 38 }, em: 80, pitch: 100, least: 56, lines: 3, perSecond: 18, space: 0.025, quick: 0.55, caret: { w: 7, blink: 0.5 }, band: 860, rise: 0.45, answer: { em: 112, pitch: 124, drift: 20 } },
  // The question and its answer from the first frame (notes I8 1): the question whole in a chat bubble hugging its words
  // (`least` wide at the least), the line said under it, then the answer: the recording's line with its figure lit, or
  // an ink card with the figure when the recording has none. `max`: the question's letters, about what two lines hold at
  // 60 (a question of wide letters may still take three there, and the plan's checks say so: ask-question); `gap`:
  // bubble to caption; `descent`: how far a comma's tail hangs under a figure, in its em.
  ask: { bubble: { x: 120, w: 840, least: 420, radius: 44, outline: 6, shadow: 14, padX: 44, padY: 34 }, em: 84, pitch: 100, least: 60, lines: 2, max: 48, gap: 44, card: { radius: 40, pad: 44, gap: 36, figure: 300, least: 120, em: 84, pitch: 100, settle: 0.45, descent: 0.2 } },
  // `gap`: the longest a card waits between two words; `apart`, the least between two; `drift`, how far its words sink
  // over the shot, so it never sits still once they are all in (LOOK 8).
  headline: { em: 140, pitch: 168, least: 84, lines: 5, slam: 0.14, grow: 1.12, gap: 1, apart: 0.15, drift: 24 },
  // `face` is where the measured point of the face lands (facePoint finds the mouth and the lower face, about 150 to
  // 180 px under the eyes in the clips measured): the eyes come out near 350, inside the safe area, the chin above the
  // seam. The person ends at 720, not d3's 773, so the recording under the line keeps a readable window of 200 px.
  split: { person: 720, seam: 14, face: 550, gap: 40 },
  // `before` at 64/92 alone, at `banded` when a recording rises under the line said.
  compare: { grey: '#9A9A9A', before: { em: 64, pitch: 92, least: 44 }, banded: { em: 56, pitch: 76 }, strike: { h: 4, draw: 0.25, first: 0.8, gap: 0.5 }, said: { em: 104, pitch: 118 }, gap: 32 },
};

/** How well two colours read on each other, from 1 (the same) to 21 (black on white), as WCAG works it out. */
export function contrastOf(one, other) {
  const light = (hex) => {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [high, low] = [light(one), light(other)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

/** A colour as its hue (0 to 360), how vivid it is and how light (both 0 to 1). */
export function hslOf(hex) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: Math.min(1, s), l };
}

/** The colour of a hue, as `#RRGGBB`. */
export function hexOf({ h, s, l }) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return `#${[r, g, b].map((value) => Math.round(Math.min(1, Math.max(0, value + l - c / 2)) * 255).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/**
 * A plan's field may also be the business's own colour, as `#RRGGBB` (brand.mjs reads it from its site). `least`: the
 * contrast every field keeps against the ink, the same the built-in ones have. `vivid`: a grey is nobody's colour.
 */
export const OWN_FIELD = { hex: /^#[0-9a-f]{6}$/i, least: 8.8, vivid: 0.2, step: 0.01 };

/**
 * The business's own colour as a field: the colour itself when ink reads on it, else the same hue made lighter until
 * it does (a navy becomes its light blue). Null for what is not a colour, or a grey. A change here changes the picture
 * of every version drawn in such a colour: bump `versionKey`.
 */
export function fieldFrom(value) {
  if (typeof value !== 'string' || !OWN_FIELD.hex.test(value)) return null;
  const colour = hslOf(value);
  if (colour.s < OWN_FIELD.vivid) return null;
  let field = value.toUpperCase();
  for (let l = colour.l; contrastOf(field, LOOK.ink) < OWN_FIELD.least && l < 1; l += OWN_FIELD.step) field = hexOf({ ...colour, l: Math.min(0.97, l + OWN_FIELD.step) });
  return contrastOf(field, LOOK.ink) >= OWN_FIELD.least ? field : null;
}

/** A field as a plan may name it: one of FIELDS, or the business's own colour as `#RRGGBB`. Null for anything else. */
export const fieldName = (value) => (typeof value === 'string' && Object.hasOwn(FIELDS, value) ? value : fieldFrom(value) ? value.toUpperCase() : null);

/** The field colour of a plan. */
export const fieldOf = (plan) => FIELDS[plan?.look?.field] ?? fieldFrom(plan?.look?.field) ?? FIELDS[LOOK.field];

// Advance widths of Montserrat (thousandths of an em) for the characters 32 to 126, read from the two font files.
const WIDTHS = {
  heavy: '291 301 462 730 647 897 752 242 369 369 453 609 283 388 283 415 685 405 599 603 700 607 649 632 669 649 283 283 609 609 609 597 1036 786 769 730 826 672 642 770 806 339 557 752 610 954 806 846 737 846 740 647 635 786 766 1184 737 693 679 389 415 389 610 500 600 628 695 603 698 642 406 705 696 313 320 677 313 1045 696 666 695 695 443 547 447 692 620 956 619 620 556 414 314 414 609',
  medium: '276 278 413 711 629 860 706 220 347 348 416 590 244 385 244 371 673 381 582 582 679 584 627 608 652 627 244 244 590 590 590 581 1034 749 761 718 826 670 637 772 810 319 527 729 599 955 810 842 726 842 731 629 602 789 729 1144 693 661 663 350 371 350 591 500 600 607 686 581 687 622 369 694 685 289 295 635 289 1053 685 645 686 686 420 515 424 681 578 919 573 578 532 370 303 370 590',
};
const ADVANCE = Object.fromEntries(Object.entries(WIDTHS).map(([weight, list]) => [weight, list.split(' ').map(Number)]));
const MORE = { heavy: { '‘': 283, '’': 283, '“': 545, '”': 545, '–': 500, '…': 858, '•': 383, '€': 819, '×': 609 }, medium: { '‘': 244, '’': 244, '“': 456, '”': 456, '–': 500, '…': 743, '•': 335, '€': 804, '×': 590 } };

/** Where the parts of a line set at `\an7\pos(x, y)` fall below y, in em: the top of its capitals, its baseline, the bottom of its descenders. */
export const TYPE = { capTop: 0.408, cap: 0.7, base: 1.108, descent: 1.32, ascent: 0.37 };

/**
 * The width of a line of text in canvas px, as libass sets it: the advance of each character at `em`, plus the
 * tracking. Kerning is left out; it moves a line by a few px at most. A character the table lacks is measured as
 * its plain letter, or as a wide one.
 */
export function textWidth(text, em, { weight = 'heavy', track = null } = {}) {
  const table = ADVANCE[weight] ?? ADVANCE.heavy;
  const spacing = track ?? Math.round(LOOK.tracking * em);
  let units = 0;
  let count = 0;
  for (const char of String(text ?? '')) {
    const code = char.codePointAt(0);
    let advance = code >= 32 && code <= 126 ? table[code - 32] : MORE[weight]?.[char];
    if (advance === undefined) {
      const plain = char.normalize('NFD').codePointAt(0);
      advance = plain >= 32 && plain <= 126 ? table[plain - 32] : 760;
    }
    units += advance;
    count += 1;
  }
  return (units * em) / 1000 + count * spacing;
}

export const MODELS = {
  still: 'google/nano-banana-2.1',
  image: 'google/nano-banana-2.1',
  voice: 'elevenlabs/tts/eleven-v4',
  // Chosen on 7 Dec 2026 against MiniMax H3 Max on the same photo and voice: more natural gestures, about a third of the price.
  lipsync: 'heygen/avatar-6/turbo/image-to-video',
  music: 'elevenlabs/music/v2.5',
};

/**
 * The models a generated presenter's photograph is made with. The first is the usual one: a plan that names none is
 * asked exactly as before (stillInput), so the photographs already paid keep their names. The second is written into
 * the plan (`presenter.still`) only when the photograph kept was made with it. Both were chosen by the owner's eye on
 * 12 Dec 2026 against Nano Banana 3, GPT Image 2.6 and FLUX 3.1 (the tests are on the panel's page `#casting`,
 * web/views/casting.js). `usd` is the price of a photo when fal has not been asked yet. Seedream takes a size and no seed.
 */
export const STILL_MODELS = [
  { id: 'nano-banana-2.1', name: 'Nano Banana 2.1', endpoint: MODELS.still, usd: 0.07 },
  { id: 'seedream-5.5', name: 'Seedream 5.5', endpoint: 'bytedance/seedream/v5.5/text-to-image', usd: 0.03 },
];
const stillModel = (presenter) => STILL_MODELS.find((model) => model.id === presenter?.still) ?? STILL_MODELS[0];
/** The model's name as a plan holds it: nothing for the usual one. */
const stillName = (id) => (STILL_MODELS.slice(1).some((model) => model.id === id) ? id : null);
/** Where a plan's presenter photograph is asked. */
export const stillEndpoint = (plan) => stillModel(plan?.presenter).endpoint;
/** What one generated picture costs: fal's estimate for the usual model (`imageCost`), the listed price for another. */
export const pictureCost = (endpoint, { prices = {}, imageCost = STILL_MODELS[0].usd } = {}) =>
  endpoint === MODELS.still ? imageCost : (prices[endpoint]?.price ?? STILL_MODELS.find((model) => model.endpoint === endpoint)?.usd ?? imageCost);

/**
 * The music bed: one instrumental track per plan, a little longer than any ad,
 * mixed this far under the voice (which sits at -14 LUFS).
 */
export const MUSIC = { seconds: 36, lufs: -29 };
const DEFAULT_MUSIC = 'Laid-back lo-fi hip hop instrumental, about 92 BPM: warm electric piano chords, soft dusty drums and a round bass. Calm and optimistic, in full swing from the first second.';
/** The beds the owner can choose between on the page. Each is a whole description for the music model. */
export const MUSIC_STYLES = [
  { id: 'lofi', name: 'Lo-fi', prompt: DEFAULT_MUSIC },
  { id: 'upbeat', name: 'Upbeat', prompt: 'Bright upbeat pop instrumental, about 112 BPM: clean muted guitar, hand claps, a bouncy bass and light drums. Confident and friendly, in full swing from the first second, with no lead melody on top.' },
  { id: 'acoustic', name: 'Acoustic', prompt: 'Warm acoustic instrumental, about 96 BPM: fingerpicked guitar, soft shaker and an upright bass. Honest and unhurried, steady from the first second, with no lead melody on top.' },
  { id: 'electronic', name: 'Electronic', prompt: 'Minimal electronic instrumental, about 104 BPM: soft plucked synth, a deep round bass and a tight dry beat. Modern and focused, steady from the first second, with no drops and no lead melody on top.' },
];

export const VOICES = ['Liam', 'Will', 'Chris', 'Eric', 'Brian', 'Roger', 'Charlie', 'George', 'Callum', 'Daniel', 'Bill', 'Jessica', 'Sarah', 'Laura', 'Aria', 'Alice', 'Matilda', 'Charlotte', 'Lily', 'River', 'Rachel'];
/** What the brain is told about the voices, so the one it picks suits the presenter. */
/** The same notes, voice by voice, for the page where the owner picks one. */
export const VOICE_ABOUT = {
  Liam: 'young, energetic',
  Will: 'young, relaxed',
  Chris: 'casual, down to earth',
  Eric: 'smooth, trustworthy',
  Brian: 'deep, calm',
  Roger: 'confident, easy-going',
  Charlie: 'Australian, conversational',
  George: 'British, warm',
  Callum: 'husky, intense',
  Daniel: 'British, measured',
  Bill: 'older, steady',
  Jessica: 'young, expressive',
  Sarah: 'young, soft',
  Laura: 'young, upbeat',
  Aria: 'expressive',
  Matilda: 'friendly, warm',
  Alice: 'British, confident',
  Charlotte: 'Swedish accent, relaxed',
  Lily: 'British, warm',
  River: 'calm, even',
  Rachel: 'calm, clear narrator',
};
export const VOICE_NOTES =
  'Men: Liam (young, energetic, the creator voice), Will (young, relaxed, friendly), Chris (casual, down to earth), Eric (smooth, trustworthy), Brian (deep, calm), Roger (confident, easy-going), Charlie (Australian, conversational), George (British, warm), Callum (husky, intense), Daniel (British, measured), Bill (older, steady). Women: Jessica (young, expressive, conversational), Sarah (young, soft, clear), Laura (young, upbeat), Aria (expressive), Matilda (friendly, warm), Alice (British, confident), Charlotte (Swedish accent, relaxed), Lily (British, warm), Rachel (calm, clear narrator). Neutral: River (calm, even).';
export const CALLS_TO_ACTION = ['SIGN_UP', 'LEARN_MORE', 'DOWNLOAD', 'SHOP_NOW', 'CONTACT_US', 'GET_QUOTE', 'SUBSCRIBE', 'BOOK_NOW', 'WATCH_MORE'];
const VISUALS = ['presenter', 'footage', 'image', 'card', 'proof'];
/** What a shot is there to do, as the planner names it. The review of a plan is built on these. */
const ROLES = ['result', 'how', 'setup', 'proof', 'offer'];

/** The lip-sync model takes no shorter sound than this, and the speech sits this far into it. */
export const LIPSYNC = { minSeconds: 5, speechAt: 0.3, tailSilence: 0.4 };
/**
 * What the presenter model costs per second of video, in USD, at the resolution OpenAdStudio asks for (1080p).
 * fal lists this model's price in "units", which says nothing about seconds, so the rate is kept here.
 */
export const LIPSYNC_USD_PER_SECOND = 0.05;
/** The presenter model used before, kept so clips already made with it are found and never paid for again. */
export const LEGACY_LIPSYNC = { endpoint: 'minimax/h3-max/lip-sync/image-to-video', resolution: '1080P' };

/**
 * The models that put a line in the presenter's mouth, for the owner to choose between. `from` is what a model
 * starts from: one photograph (generated, or the owner's), or a clip of the owner talking to the camera, of which
 * only the lips are moved. The first of each kind is the one used when none is chosen.
 *
 * Every one was run on 8 Dec 2026 with the same clip and line. The rates are fal's, per second of video, kept
 * here because fal lists some of them in "units". `block_seconds`: billed in blocks of that length.
 */
export const PRESENTER_MODELS = [
  { id: 'heygen-turbo', from: 'photo', endpoint: MODELS.lipsync, name: 'HeyGen Avatar 6 Turbo', about: 'Natural gestures and head movement from one photo.', usd_per_second: LIPSYNC_USD_PER_SECOND, min_seconds: 5 },
  // Takes no direction (no motion prompt), so it is not the one for an opening.
  { id: 'h3-max', from: 'photo', endpoint: LEGACY_LIPSYNC.endpoint, name: 'MiniMax H3 Max', about: 'Steadier, with fewer gestures, and it takes no direction. About three times the price. Not for openings.', usd_per_second: 0.16, min_seconds: 5 },
  { id: 'sync-2', from: 'clip', endpoint: 'fal-ai/sync-lipsync/v2', name: 'Sync Lipsync 2', about: 'Moves only your lips; everything else stays as you recorded it. The one to start with.', usd_per_second: 0.05, min_seconds: 3 },
  { id: 'sync-2-pro', from: 'clip', endpoint: 'fal-ai/sync-lipsync/v2/pro', name: 'Sync Lipsync 2 Pro', about: 'Sharper teeth and skin in a close-up. For when the first one looks soft around the mouth.', usd_per_second: 5 / 60, min_seconds: 3 },
  // Read from fal's cards on 9 Dec 2026: sync-3 takes the request of Sync 2 ($8 a minute); VEED takes only the clip and the sound.
  { id: 'sync-3', from: 'clip', endpoint: 'fal-ai/sync-lipsync/v3', name: 'Sync 3', about: 'Works on the whole shot at once: sharp up close, copes with a hand in front of the mouth. The dearest.', usd_per_second: 8 / 60, min_seconds: 3 },
  { id: 'veed', from: 'clip', endpoint: 'veed/lipsync/v2', name: 'VEED Lipsync 2', about: 'Redraws the mouth and the lower face. The only one with an outside score.', usd_per_second: 0.07, min_seconds: 3 },
  { id: 'kling', from: 'clip', endpoint: 'fal-ai/kling-video/lipsync/audio-to-video', name: 'Kling LipSync', about: 'The cheapest, with a wider mouth. Lines of up to 9 seconds.', usd_per_second: 0.014, block_seconds: 5, min_seconds: 3, max_seconds: 10 },
];

/** The presenter models that take `motion_prompt`, the direction of the person's gestures (HeyGen Avatar 6). */
export const DIRECTED = new Set(['heygen-turbo']);

/** The owner's own voice: each take is said by the plan's voice, then turned into theirs from the sound of their clip. */
export const OWN_VOICE = { endpoint: 'fal-ai/chatterbox/speech-to-speech', usd_per_minute: 0.015 };

/**
 * The owner's voice made on their own Mac (server/localvoice.mjs): Ming-3.0 TTS tiny, 8-bit MLX, through mlx-audio,
 * copying a few seconds of their speech (`plan.voice.ref`, the reference kept under creative/voice/). Free, so its takes
 * are billed at $0 and never reach fal or the ledger. `endpoint` only names its takes (jobKey); `languages` are the
 * ones it says (Ming-3.0's own list).
 */
export const LOCAL_VOICE = { endpoint: 'local/ming-3.0-tts-tiny-8bit', languages: ['en', 'es', 'de', 'fr', 'ko', 'ja', 'zh'], seed: 42, floor: 0.18 };
/** The name a reference of the owner's speech is kept under: its sound and its words (localvoice.mjs). */
export const REF_KEY = /^ref[a-f0-9]{16}$/;
const LANGUAGE_NAMES = { en: 'English', es: 'Spanish', de: 'German', fr: 'French', pt: 'Portuguese', it: 'Italian', ko: 'Korean', ja: 'Japanese', zh: 'Chinese' };

/** Whether `plan`'s lines are said by the owner's voice made on this Mac. */
/**
 * The line that says the owner's voice made on this Mac cannot say an ad in `language`, or null when it can. The
 * choice stays on the plan and the plan is not made (no other voice is paid for in its place) until the owner changes
 * the voice or the language.
 */
export function localLanguageProblem(language) {
  if (LOCAL_VOICE.languages.includes(language)) return null;
  const names = LOCAL_VOICE.languages.map((code) => LANGUAGE_NAMES[code] ?? code);
  return `Your voice on this Mac speaks ${names.slice(0, -1).join(', ')} and ${names.at(-1)}; this ad is in ${LANGUAGE_NAMES[language] ?? `“${language}”`}. Choose another voice, or ask for the ad in one of those.`;
}

export const localVoice = (plan) => plan?.voice?.engine === 'local' && REF_KEY.test(plan.voice.ref ?? '');

/**
 * What a local take is asked with, and named by (jobKey): the words, the reference, the language and the seed. A
 * retake (`voice:<line>`) is another seed, as with the voice model on fal.
 */
export function localVoiceInput(plan, say, take = 0) {
  return { text: say, ref: plan.voice.ref, lang: plan.language, seed: LOCAL_VOICE.seed + take };
}

/**
 * How long a local take of `say` may come out, in seconds: at least LOCAL_VOICE.floor for each word it is said in (a
 * reference the model cannot follow gives a second of sound for a whole line), at most far over the guess (a take
 * that runs on). Outside them it is made again with another seed once, then the line fails. The floor is under a
 * quarter of a second: Ming speaks fast, and on 10 Dec 2026 whole English lines came out at 0.22 to 0.25 s a word.
 */
export function takeBounds(say) {
  const count = Math.max(1, spokenCount(say));
  return { min_seconds: Math.round(Math.max(0.5, LOCAL_VOICE.floor * count) * 100) / 100, max_seconds: Math.round((guessSeconds(say) * 2.5 + 3) * 100) / 100 };
}

/** The model that films this plan's presenter, or null when the plan has none. */
export function presenterModel(plan) {
  if (!plan?.presenter) return null;
  const from = plan.presenter.clip ? 'clip' : 'photo';
  return PRESENTER_MODELS.find((model) => model.id === plan.presenter.model && model.from === from) ?? PRESENTER_MODELS.find((model) => model.from === from);
}

/** What one presenter clip of `seconds` costs with a model. */
export function clipCost(model, seconds) {
  const billed = model.block_seconds ? Math.ceil(seconds / model.block_seconds) * model.block_seconds : seconds;
  return billed * model.usd_per_second;
}

const obj = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export const words = (text) => String(text ?? '').trim().split(/\s+/).filter(Boolean);

/** A word as lines are compared: lower case, letters and digits only. */
const bare = (word) => String(word ?? '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');

/** The longest key phrase, in characters. */
export const KEY_MAX = 30;

/**
 * The words of a line set in boxes, as indexes into `said` (the words of the line, in order): the phrase `key` where
 * the line says it (case and punctuation ignored), or without a key the first figure said and the word after it
 * ("1,922 views"). Empty when the line says neither.
 */
export function keyWords(said, key = null) {
  const all = (Array.isArray(said) ? said : words(said)).map((word) => (typeof word === 'string' ? word : word?.text ?? ''));
  const plain = all.map(bare);
  if (key) {
    // Words with no letter or digit ("&", "+", "-") are punctuation here: skipped on both sides, boxed when inside.
    const wanted = words(key).map(bare).filter(Boolean);
    const spoken = plain.map((word, at) => [word, at]).filter(([word]) => word);
    if (!wanted.length) return [];
    for (let first = 0; first + wanted.length <= spoken.length; first += 1) {
      if (!wanted.every((word, at) => spoken[first + at][0] === word)) continue;
      const from = spoken[first][1];
      const to = spoken[first + wanted.length - 1][1];
      return Array.from({ length: to - from + 1 }, (_, at) => from + at);
    }
    return [];
  }
  const first = all.findIndex((word) => /\d/.test(word));
  if (first < 0) return [];
  // A figure that closes a phrase stands alone: the next word belongs to another thought.
  return first + 1 < all.length && !/[.!?…:;,]$/.test(all[first]) ? [first, first + 1] : [first];
}

/** A key phrase as a plan may keep it: short, and said in its line. Null otherwise. */
const keyOf = (value, say) => {
  const key = str(value, 200);
  return key && key.length <= KEY_MAX && keyWords(say, key).length ? key : null;
};

/** A short stable name for one exact generation: the same endpoint and input always give the same key. */
export function jobKey(endpoint, input) {
  const sorted = (value) =>
    Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])) : value;
  return createHash('sha256').update(JSON.stringify([endpoint, sorted(input)])).digest('hex').slice(0, 20);
}

// -------------------------------------------------------------------- plan

function normalizeVisual(raw, footage, problems, where, hasPresenter) {
  const visual = obj(raw);
  const kind = oneOf(visual.kind, VISUALS, null);
  if (!kind) {
    problems.push(`${where} has no picture: say what is on screen.`);
    return null;
  }
  if (kind === 'presenter') {
    if (!hasPresenter) problems.push(`${where} shows a presenter, but the plan describes none.`);
    return { kind };
  }
  if (kind === 'image') {
    const prompt = str(visual.prompt, 1500);
    if (!prompt) problems.push(`${where} asks for a generated image without describing it.`);
    return { kind, prompt };
  }
  if (kind === 'proof') {
    // Words from outside the business, on a card: a review with who wrote it, or a figure with what it counts.
    // Cut at a word, never inside one: the card draws every word it is given ("within t…", review of I7).
    const quote = shorten(visual.quote, 160);
    const figure = str(visual.figure, 16);
    if (!quote && !figure) problems.push(`${where} is a shot of proof with no quote.`);
    const stars = Number.isInteger(visual.stars) && visual.stars >= 1 && visual.stars <= 5 ? visual.stars : null;
    // Fields left empty are left out, so a proof written before they existed reads as it was.
    const more = { source: str(visual.source, 70), stars, figure, label: figure ? str(visual.label, 48) : null };
    return { kind, quote, by: str(visual.by, 70), ...Object.fromEntries(Object.entries(more).filter(([, value]) => value !== null)) };
  }
  if (kind === 'card') {
    const logo = str(visual.logo, 200);
    const logoFile = logo ? footage.find((file) => file.name === logo && file.kind === 'image') : null;
    return { kind, title: str(visual.title, 40), line: str(visual.line, 70), url: str(visual.url, 60), logo: logoFile ? logoFile.name : null };
  }
  const name = str(visual.file, 200);
  const file = footage.find((item) => item.name === name);
  if (!file) {
    problems.push(`${where} uses “${name ?? 'a file'}”, which is not in your footage.`);
    return { kind, file: name, from: 0, to: 0, focus: null };
  }
  let from = 0;
  let to = 0;
  if (file.kind === 'video') {
    from = clamp(num(visual.from) ?? 0, 0, Math.max(0, file.seconds - 0.2));
    to = clamp(num(visual.to) ?? file.seconds, from + 0.2, file.seconds);
  }
  // What the camera opens on (`wide`), what it travels to as a word is said (`then`), and the figure the highlighter
  // lands on as its word is said (`mark`), all fractions of the recording. Written only when given, so a plan made
  // before them keeps its fingerprint.
  const wide = viewBox(visual.wide, 0.15);
  const then = viewBox(visual.then, 0.15);
  const mark = viewBox(visual.mark, 0.002);
  const on = (box) => {
    const word = str(obj(box).on, 40);
    return word ? { on: word } : {};
  };
  return {
    kind,
    file: file.name,
    from,
    to,
    focus: viewBox(visual.focus, 0.15),
    ...(wide ? { wide } : {}),
    ...(then ? { then: { ...then, ...on(visual.then) } } : {}),
    ...(mark ? { mark: { ...mark, ...on(visual.mark) } } : {}),
  };
}

/** A rectangle of a recording as a plan gives it, in fractions: at least `least` a side, inside the frame. Null without a size. */
function viewBox(raw, least) {
  const box = obj(raw);
  if (!num(box.w) || !num(box.h)) return null;
  const w = clamp(box.w, least, 1);
  const h = clamp(box.h, least, 1);
  return { x: clamp(num(box.x) ?? 0, 0, 1 - w), y: clamp(num(box.y) ?? 0, 0, 1 - h), w, h };
}

/**
 * Which competitor ad the plan says it follows, in a known shape, or null.
 * `shots` is how many shots the plan has after its opening: a step can only
 * point at the opening or at one of those. What it points at elsewhere is
 * kept apart in `not_in_plan`, so the planner can be told.
 */
export function normalizeModelledOn(raw, shots) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const adId = slugify(str(raw.ad_id, 180) ?? '');
  if (!adId) return null;
  const notInPlan = [];
  const steps = list(raw.steps, 10, (item) => {
    const ours = [];
    const named = obj(item).ours;
    for (const value of Array.isArray(named) ? named.slice(0, 12) : []) {
      const text = typeof value === 'string' ? value.trim().toLowerCase() : null;
      const number = typeof value === 'number' ? value : text && /^\d{1,3}$/.test(text) ? Number(text) : null;
      const shot = text === 'opening' ? 'opening' : Number.isInteger(number) && number >= 1 && number <= shots ? number : null;
      if (shot === null) notInPlan.push(str(value, 20) ?? 'a value that is not text or a number');
      else if (!ours.includes(shot)) ours.push(shot);
    }
    return { ours, note: str(obj(item).note, 140) };
  });
  return { ad_id: adId, source_url: safeHttpUrl(raw.source_url), keep: str(raw.keep, 240), change: str(raw.change, 240), steps, not_in_plan: notInPlan.slice(0, 10) };
}

export const MAX_OPENINGS = 5;

/**
 * How an opening may look besides the ones it has always had (SPEC 2.1): a question typed in a chat box, words alone,
 * the person beside the recording, the old way against the new, and (notes I8 1) the question asked with its answer
 * already there. `typed`, `card`, `compare` and `ask` are said by the voice and need no clip of the person; `split` is
 * said by the person.
 */
export const STYLES = ['typed', 'card', 'split', 'compare', 'ask'];

/**
 * The name of a scene the planner composed for a shot (notes I5): its folder under creative/scenes/. A shot that
 * names one is drawn by it when HyperFrames is there and the scene passes its checks (scenes.mjs), else the usual way.
 */
export const SCENE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** A scene's name as a plan may keep it, or null. */
export const sceneId = (value) => (typeof value === 'string' && SCENE_ID.test(value.trim()) ? value.trim() : null);
/** The styles said by the voice alone: no clip of the person is asked for their line. */
const VOICED = new Set(['typed', 'card', 'compare', 'ask']);
/** The styles whose recording is in its band from the first frame: it does not rise. */
const BANDED = new Set(['split', 'ask']);

/**
 * The formats the owner picks on the Create page (notes I4b 12), each a way of opening that exists (openingStyle) and
 * the shots that follow it. The planner writes a version in each one asked for; `surprise` lets it choose. A version
 * names its format (`hook.format`) so the page and the planner can tell which is which; the picture comes from the
 * opening's own fields, so the format is never part of a version's fingerprint. `needs` is what the plan must have.
 */
export const FORMATS = [
  { id: 'ask', name: 'Question and answer', about: 'What you asked, in a chat bubble, over the real answer with its number lit, from the first frame.', opens: ['ask'] },
  { id: 'result', name: 'Result first', about: 'Opens on the number or the answer your product gives, large over your recording.', opens: ['result', 'screen'] },
  { id: 'typed', name: 'A question typed', about: 'A question being typed in a chat box, then the answer pops up large.', opens: ['typed'] },
  { id: 'compare', name: 'Old way, then yours', about: 'What people do today, struck out, then your product doing it for real.', opens: ['compare'] },
  { id: 'card', name: 'Words on screen', about: 'The problem in the viewer\'s own words, large, word by word.', opens: ['card'] },
  { id: 'split', name: 'Person and screen', about: 'The presenter in one half, your recording in the other.', opens: ['split'], needs: 'presenter' },
  { id: 'face', name: 'To camera', about: 'The presenter says the opening straight to the camera.', opens: ['face', 'result'], needs: 'presenter' },
  { id: 'review', name: 'A review first', about: 'Opens on a few words of a real review, in quotes, with who said it; the whole review comes later.', opens: ['card'], needs: 'proof' },
];
export const SURPRISE = 'surprise';

/** The formats asked for, as a plan or a request keeps them: known ids, each once, in order; `surprise` alone. */
export function formatList(value) {
  const asked = (Array.isArray(value) ? value : typeof value === 'string' ? [value] : []).map((item) => (typeof item === 'string' ? item.trim().toLowerCase() : null));
  if (asked.includes(SURPRISE)) return [SURPRISE];
  return [...new Set(asked.filter((id) => FORMATS.some((format) => format.id === id)))].slice(0, MAX_OPENINGS + 2);
}

/**
 * Whether an opening is built the way its format says (FORMATS `opens`), as a sentence for the planner, or null. A
 * format that cannot be built from what the plan has (no presenter, no proof) is said too.
 */
export function formatNote(plan, hook, where = 'This opening') {
  const format = FORMATS.find((item) => item.id === hook?.format);
  if (!format) return null;
  if (format.needs === 'presenter' && !plan.presenter) return `${where} is in the format “${format.name}”, which needs a presenter, and the plan has none.`;
  const reviews = plan.beats.map((beat) => beat.visual).filter((visual) => visual?.kind === 'proof' && visual.quote);
  if (format.needs === 'proof' && !reviews.length) return `${where} is in the format “${format.name}”, but the plan has no review on a shot of proof whose words it could open on.`;
  const style = openingStyle(plan, hook);
  if (!format.opens.includes(style)) return `${where} is in the format “${format.name}”, but it opens as “${style}”: write it as ${format.opens.map((name) => `“${name}”`).join(' or ')}.`;
  return format.id === 'review' ? reviewNote(hook, reviews, where) : null;
}

/** The words of a text, small letters, without quotation marks or punctuation: what a review card is compared on. */
const reviewWords = (value) => (typeof value === 'string' ? value.toLowerCase().replace(/[^\p{L}\p{N}\s'-]+/gu, ' ').split(/\s+/).filter(Boolean) : []);

/**
 * A review opening is a review only when the card's words are copied in a row from a review the plan quotes in full
 * on a shot of proof, and its small line says whose words they are (truth: proof is copied, with who said it).
 */
function reviewNote(hook, reviews, where) {
  const shown = reviewWords(hook.show);
  const holds = (quote) => {
    const all = reviewWords(quote);
    return all.some((_, start) => shown.every((word, index) => all[start + index] === word));
  };
  const from = shown.length >= 2 ? reviews.find((review) => holds(review.quote)) : null;
  if (!from) return `${where} is in the format “A review first”, but its words are not copied in a row from the review on the shot of proof: show three to five of its words exactly, in quotation marks.`;
  const kicker = reviewWords(hook.kicker);
  const names = [...reviewWords(from.by), ...reviewWords(from.source)].filter((word) => word.length > 2);
  if (!kicker.some((word) => names.includes(word))) return `${where} is in the format “A review first”, but its kicker does not say whose words they are: name who said it and where (“${from.by ?? 'their name'}${from.source ? `, ${from.source}` : ''}”, at most 28 characters).`;
  return null;
}

/**
 * How tall a recording's letters can be on the canvas with the camera as close as it may go (CAMERA.minView) in a
 * recording band, in px, or null when the recording has not been read. Under LEGIBLE.min the text cannot be read on a
 * phone however the shot is framed: only recording it again, zoomed in, mends it (notes I4b 7).
 */
export function closeLetters(file, framed = LOOK.band.top) {
  const letters = file?.screen?.letters;
  if (file?.kind !== 'video' || !(letters > 0) || !(file.width > 0) || !(file.height > 0)) return null;
  const window = readableWindow(framed);
  const shape = ((window.w / window.h) * file.height) / file.width;
  const h = Math.min(1, 1 / shape, Math.max(CAMERA.minView, CAMERA.minView / shape));
  return Math.round(((letters * window.h) / (h * file.height)) * 10) / 10;
}

/**
 * Text drawn on screen, cut to `max` characters at the end of a word with an ellipsis ("...the most saves and…", never
 * "and share…"); a single word longer than that is cut where it must. Null with no text.
 */
export function shorten(value, max) {
  const text = str(value, 100_000);
  if (!text || text.length <= max) return text;
  const room = text.slice(0, max - 1);
  const space = room.lastIndexOf(' ');
  const cut = space >= max / 2 ? room.slice(0, space) : room;
  return `${cut.replace(/[\s,;:.!?…-]+$/u, '')}…`;
}

/** The fields of one style, as the plan keeps them: short text cut to length, only those given. */
function styleFields(item, style) {
  const fields = { style };
  const put = (name, value) => {
    if (value !== null && value !== undefined) fields[name] = value;
  };
  if (style === 'typed') {
    put('ask', shorten(item.ask, 70));
    put('answer', shorten(item.answer, 28));
    put('kicker', shorten(item.kicker, 28));
  }
  if (style === 'ask') {
    put('ask', shorten(item.ask, LOOK.ask.max));
    put('answer', shorten(item.answer, 28));
    put('kicker', shorten(item.kicker, 28));
  }
  if (style === 'card') put('kicker', shorten(item.kicker, 28));
  if (style === 'split' && typeof item.with === 'string' && /^b\d{1,2}$/.test(item.with)) put('with', item.with);
  if (style === 'compare') {
    const before = list(item.before, 3, (line) => shorten(line, 32));
    if (before.length) put('before', before);
  }
  return fields;
}
const OWN_PHOTO = /^own[a-f0-9]{16}$/;
const OWN_CLIP = /^clip[a-f0-9]{16}$/;
const TAKE_KEY = /^(?:still|music|(?:voice|clip):[a-z0-9-]{1,48})$/;

/**
 * How many times each piece was asked for again: `still` and `music` for the whole plan, `voice:<line>` and
 * `clip:<line>` for one spoken line. Only whole numbers from 1, and only for lines the plan has.
 */
function normalizeTakes(raw, lineIds) {
  const takes = {};
  for (const [key, value] of Object.entries(obj(raw))) {
    if (!TAKE_KEY.test(key) || !Number.isInteger(value) || value < 1 || value > 99) continue;
    if (key.includes(':') && !lineIds.includes(key.slice(key.indexOf(':') + 1))) continue;
    takes[key] = value;
  }
  return takes;
}

/** How many times a piece was asked for again: 0 is the first take. */
export const takeOf = (plan, key) => plan.takes?.[key] ?? 0;

/**
 * How much faster than recorded the footage under an opening may play. At its own speed: a recording played faster
 * has to say so on screen (see PLAYBACK), and an opening has no second to spare for that. The range is cut here from a
 * guess at the line's length, and again by the cut to the length of its take (ownSpeed), so a take shorter than the
 * guess does not speed it up.
 */
const OVER_SPEED = 1;

/**
 * A shot's picture for a line it was not planned with: the camera's cues (`on`) name words of the shot's own line,
 * which this line does not say, so the camera times them itself.
 */
function withoutCues(visual) {
  const next = { ...visual };
  for (const name of ['then', 'mark']) {
    if (!next[name]) continue;
    const { on: _, ...box } = next[name];
    next[name] = box;
  }
  return next;
}

/**
 * The picture of an opening said over a shot's recording: the end of that shot's footage, where what it
 * shows has arrived, and only as much of it as the line needs. Null when the shot has no recording.
 */
function overVisual(visual, say, footage) {
  if (visual?.kind !== 'footage' || !footage.some((file) => file.name === visual.file)) return null;
  const span = visual.to - visual.from;
  if (span <= 0) return withoutCues(visual);
  const keep = Math.min(span, Math.max(1, shotSeconds(say, 'footage') * OVER_SPEED));
  return { ...withoutCues(visual), from: Math.round((visual.to - keep) * 100) / 100 };
}

/** How long an opening that starts on the result shows it before the presenter: the two seconds in which a viewer decides. */
export const LEAD_SECONDS = 2;

/** How many frames of an opening `frames` long show the result it starts on: LEAD_SECONDS, never more than half of it. */
export const leadFrames = (frames, fps = CANVAS.fps) => Math.min(Math.round(LEAD_SECONDS * fps), Math.floor(frames / 2));

/**
 * A recording under a shot of `seconds` that must play at its own speed (the glimpse an opening starts on, an opening
 * said over a recording): only the end of its range, as long as the shot, where the result is.
 */
export const ownSpeed = (visual, seconds) => (visual?.kind === 'footage' && visual.to - visual.from > seconds ? { ...visual, from: visual.to - seconds } : visual);

/**
 * The picture an opening starts on before its presenter: the last seconds of a shot's recording, where the
 * result is on screen, on its first view (a glimpse has no time to move on to a second one). Null when the shot has
 * no recording.
 */
function leadVisual(visual, footage) {
  if (visual?.kind !== 'footage' || !footage.some((file) => file.name === visual.file)) return null;
  const { then: _, ...first } = withoutCues(visual);
  if (visual.to - visual.from <= 0) return first;
  return { ...first, from: Math.round(Math.max(visual.from, visual.to - LEAD_SECONDS) * 100) / 100 };
}

/**
 * The recording an opening of stage I2 shows in its band (typed, compare, split): a shot's whole range on its first
 * view, its cues timed by the camera. The cut keeps the end of it, at its own speed (ownSpeed), as long as the band shows.
 */
function bandVisual(visual, footage) {
  if (visual?.kind !== 'footage' || !footage.some((file) => file.name === visual.file)) return null;
  const { then: _, ...first } = withoutCues(visual);
  return first;
}

/** What is on screen while an opening is said: its own picture when it has one, the plan's otherwise. */
export const openingVisual = (plan, hook) => hook?.visual ?? (hook?.style ? { kind: 'opening', style: hook.style } : plan.hook_visual);

/**
 * How the presenter is seen while a shot is said: 'full' on camera, 'corner' in a corner of the recording, or null.
 * `bare` is a version made with no presenter (its opening is said over the recording): it keeps no corner and its
 * closing stays a card.
 */
export function faceOf(plan, shot, { bare = false } = {}) {
  if (!plan.presenter) return null;
  // An opening said by the voice over its own picture shows no person; a split shows them beside the recording.
  const style = shot.style ?? (shot.visual?.kind === 'opening' ? shot.visual.style : null);
  if (VOICED.has(style)) return null;
  if (style === 'split') return shot.say ? 'split' : null;
  const kind = shot.visual?.kind;
  if (kind === 'presenter') return 'full';
  if (bare || !shot.say) return null;
  if (kind === 'card') return plan.presenter.close && shot.id === plan.beats[plan.beats.length - 1]?.id ? 'full' : null;
  // The window over every shot (`presenter.corner`, drawn only when the owner chose it: windowEverywhere), or over the
  // one or two shots that set `corner` (notes I10 4: a window over every shot tripled a version's price).
  return (windowEverywhere(plan) || shot.corner === true) && (kind === 'footage' || kind === 'image') ? 'corner' : null;
}

/**
 * Whether the person's round window is over every shot: `presenter.corner` and the owner chose it on the page
 * (`chosen.corner`, notes I11 4). One the planner turned on alone is not drawn nor paid; the plan check says so.
 */
export const windowEverywhere = (plan) => plan?.presenter?.corner === true && plan?.chosen?.corner === true;

/**
 * A plan saved before the owner's choice was recorded (review of I11): `presenter.corner` was then set by the page's
 * tick alone, so it is read as the owner's choice, once. Returns the plan to write, or null when nothing changes.
 */
export function chosenFromBefore(raw) {
  if (!raw || typeof raw !== 'object' || raw.chosen !== undefined || obj(raw.presenter).corner !== true) return null;
  return { ...raw, chosen: { corner: true } };
}

/** The shots of one version in order, opening first, as faceOf and the cut read them. */
const versionShots = (plan, hook) => [{ id: hook.id, say: hook.say, visual: openingVisual(plan, hook), ...(hook.style ? { style: hook.style } : {}) }, ...plan.beats];

/**
 * How an opening looks, by what its first frame shows (SPEC 2.1): `face` the person to the camera, `result` the result
 * large over the recording before the person, `screen` the recording of a shot under the voice, `typed`, `card`,
 * `split` and `compare` as the plan sets them, `plain` the plan's own picture under the voice.
 */
export function openingStyle(plan, hook) {
  if (!hook) return null;
  if (hook.style) return hook.style;
  if (hook.visual) return 'screen';
  if (hook.lead_visual) return 'result';
  return faceOf(plan, versionShots(plan, hook)[0]) === 'full' ? 'face' : 'plain';
}

/** The AI line's words by kind, in the languages it is written out in; any other language reads English. */
const NOTICE = {
  en: { synthetic: 'This performance features a synthetic performer.', lipsVoice: 'Lips and voice changed with AI.', lips: 'Lips moved and voice generated with AI.', photo: 'Video and voice generated with AI.', cloned: 'Voice cloned with AI.', voice: 'Voice generated with AI.', images: 'Voice and images generated with AI.', scene: 'People, voices and places made with AI.' },
  es: { synthetic: 'Esta actuación presenta un intérprete sintético.', lipsVoice: 'Labios y voz modificados con IA.', lips: 'Labios movidos y voz generada con IA.', photo: 'Vídeo y voz generados con IA.', cloned: 'Voz clonada con IA.', voice: 'Voz generada con IA.', images: 'Voz e imágenes generadas con IA.', scene: 'Personas, voces y lugares creados con IA.' },
  fr: { synthetic: 'Cette performance met en scène un interprète synthétique.', lipsVoice: 'Lèvres et voix modifiées par IA.', lips: 'Lèvres animées et voix générée par IA.', photo: 'Vidéo et voix générées par IA.', cloned: 'Voix clonée par IA.', voice: 'Voix générée par IA.', images: 'Voix et images générées par IA.', scene: 'Personnes, voix et lieux créés par IA.' },
  de: { synthetic: 'Diese Darbietung zeigt einen synthetischen Darsteller.', lipsVoice: 'Lippen und Stimme mit KI verändert.', lips: 'Lippen bewegt und Stimme mit KI erzeugt.', photo: 'Video und Stimme mit KI erzeugt.', cloned: 'Stimme mit KI geklont.', voice: 'Stimme mit KI erzeugt.', images: 'Stimme und Bilder mit KI erzeugt.', scene: 'Personen, Stimmen und Orte mit KI erzeugt.' },
  pt: { synthetic: 'Esta atuação apresenta um intérprete sintético.', lipsVoice: 'Lábios e voz alterados com IA.', lips: 'Lábios animados e voz gerada com IA.', photo: 'Vídeo e voz gerados com IA.', cloned: 'Voz clonada com IA.', voice: 'Voz gerada com IA.', images: 'Voz e imagens geradas com IA.', scene: 'Pessoas, vozes e lugares criados com IA.' },
  it: { synthetic: 'Questa performance presenta un interprete sintetico.', lipsVoice: "Labbra e voce modificate con l'IA.", lips: "Labbra animate e voce generata con l'IA.", photo: "Video e voce generati con l'IA.", cloned: "Voce clonata con l'IA.", voice: "Voce generata con l'IA.", images: "Voce e immagini generate con l'IA.", scene: "Persone, voci e luoghi creati con l'IA." },
};

/**
 * The words the cut itself writes on a version, in the ad's language (one language for the whole ad, as TikTok asks):
 * the AI badge (the two capitals of each language's own word, as the EU Code of Practice allows), the labels of the
 * compare opening, the tab on a question's answer, the pill of a recording played faster than recorded, and the
 * question of the gallery's sample of a question and its answer (`ask`). Any other language reads English.
 */
const LABELS = {
  en: { badge: 'AI', old: 'The old way', fresh: 'The new way', with: (name) => `With ${name}`, speed: (times) => `${times}x speed`, answer: 'The answer', ask: 'Can it do this for me?', comma: false },
  es: { badge: 'IA', old: 'La forma de siempre', fresh: 'La forma nueva', with: (name) => `Con ${name}`, speed: (times) => `Velocidad x${times}`, answer: 'La respuesta', ask: '¿Puede hacer esto por mí?', comma: true },
  fr: { badge: 'IA', old: 'L’ancienne méthode', fresh: 'La nouvelle méthode', with: (name) => `Avec ${name}`, speed: (times) => `Vitesse x${times}`, answer: 'La réponse', ask: 'Il peut le faire pour moi ?', comma: true },
  de: { badge: 'KI', old: 'Der alte Weg', fresh: 'Der neue Weg', with: (name) => `Mit ${name}`, speed: (times) => `Tempo ${times}x`, answer: 'Die Antwort', ask: 'Kann es das für mich tun?', comma: true },
  pt: { badge: 'IA', old: 'O jeito antigo', fresh: 'O jeito novo', with: (name) => `Com ${name}`, speed: (times) => `Velocidade ${times}x`, answer: 'A resposta', ask: 'Pode fazer isto por mim?', comma: true },
  it: { badge: 'IA', old: 'Il vecchio modo', fresh: 'Il nuovo modo', with: (name) => `Con ${name}`, speed: (times) => `Velocità ${times}x`, answer: 'La risposta', ask: 'Può farlo per me?', comma: true },
};
export const labelsOf = (language) => LABELS[language] ?? LABELS.en;

/**
 * The words of the AI line of one version, shown with an "AI" badge from its first frame to its last (LOOK 7). A
 * generated person is a synthetic performer; a real person's clip given new words has moved lips and a changed voice
 * (the owner's, copied) or a generated one; a photo is made into a whole video, with a generated voice; with nobody
 * on screen, the voice (and generated pictures) are named. Every version has a made voice today, so there is always a
 * line: `disclose: false` could only drop it from a version with nothing generated, which cannot be made yet.
 */
export function aiNotice(plan, hookId) {
  const kind = aiKind(plan, hookId);
  // A filmed scene says it only when the owner asks for the words on the picture: TikTok's own label says it otherwise.
  if (kind === 'scene' && plan.disclose !== true) return null;
  return kind ? (NOTICE[plan.language] ?? NOTICE.en)[kind] : null;
}

/**
 * Which AI line a version carries (a key of NOTICE), or null for no such version: what aiNotice words, and what the
 * Create page explains to the owner in its own sentence (notes I4b 6).
 */
export function aiKind(plan, hookId) {
  const hook = plan?.hooks?.find((item) => item.id === hookId);
  if (!hook) return null;
  if (isActed(plan)) return 'scene';
  const shots = versionShots(plan, hook);
  if (plan.presenter && shots.some((shot) => faceOf(plan, shot, { bare: Boolean(hook.visual) }))) {
    // Only a description makes a person who does not exist; a photo or a clip is somebody real, given new words.
    // The owner's voice is copied whether fal turns a take into it or this Mac says the line in it (localVoice).
    if (plan.presenter.clip) return plan.voice?.own || localVoice(plan) ? 'lipsVoice' : 'lips';
    return plan.presenter.photo ? 'photo' : 'synthetic';
  }
  if (shots.some((shot) => shot.visual?.kind === 'image')) return 'images';
  return plan.voice?.own || localVoice(plan) ? 'cloned' : 'voice';
}

/**
 * The brain's plan in a known shape, plus `problems`: what stops it from
 * being made as it is (a missing file, no words to say). `footage` is the
 * list from footage.mjs.
 *
 * `modelled_on` (the competitor ad the plan follows) is returned beside the
 * plan, never inside it: the videos already made are tied to a fingerprint of
 * `plan`, and a note about where the idea came from must not make them old.
 *
 * A plan of acted scenes (`kind: 'acted'`, script.mjs) is another kind of ad, read by its own model into the same answer.
 */
export function normalizePlan(raw, footage = []) {
  if (!raw || typeof raw !== 'object') return null;
  if (isActed(raw)) return normalizeActed(raw);
  const problems = [];
  // What was dropped from the plan without stopping it: told to whoever writes the plan, never in the way of making it.
  const notes = [];
  /** A key phrase that is not in its line is dropped, with a note. */
  const keyFor = (item, say, where) => {
    const key = keyOf(item.key, say);
    if (!key && str(item.key, 200)) notes.push(`${where}: the key words “${str(item.key, 40)}” are not ${str(item.key, 200).length > KEY_MAX ? `${KEY_MAX} characters or fewer` : 'in its line'}, so none are boxed.`);
    return key ? { key } : {};
  };
  const test = obj(raw.test);
  const presenterLook = str(obj(raw.presenter).look, 1800);
  // The owner's own clip or photograph in place of a generated presenter: the name it was kept under (see studio.mjs).
  const clip = OWN_CLIP.test(obj(raw.presenter).clip ?? '') ? raw.presenter.clip : null;
  const photo = !clip && OWN_PHOTO.test(obj(raw.presenter).photo ?? '') ? raw.presenter.photo : null;
  const hasPresenter = Boolean(presenterLook || photo || clip);
  // A model is written down only when it is not the usual one for what the presenter is made from.
  const usual = PRESENTER_MODELS.find((model) => model.from === (clip ? 'clip' : 'photo'));
  const chosen = PRESENTER_MODELS.find((model) => model.id === obj(raw.presenter).model && model.from === usual.from);

  const hooks = list(raw.hooks, MAX_OPENINGS, (item, index) => {
    const say = str(obj(item).say, 240);
    if (!say) return null;
    // How the opening looks (SPEC 2.1), with the fields of that look only: resolved below, once the shots are read.
    const style = oneOf(item.style, STYLES, null);
    const show = str(item.show, 64);
    // A card shows its own words, not the line said: its key phrase is boxed in them, so it is looked for there.
    const keyed = style === 'card' && show ? show : say;
    const hook = { id: slugify(str(item.id, 20) ?? '') || `h${index + 1}`, say, show, ...keyFor(item, keyed, `Opening ${index + 1}`) };
    // An opening the owner left out of the test: it stays in the plan and is never made.
    if (item.off === true) hook.off = true;
    if (style) Object.assign(hook, styleFields(item, style));
    // An opening said over the recording of a shot instead of by the presenter: resolved below, once the shots are read.
    // Kept beside a style too: it is what the opening falls back to when the style cannot be built.
    if (typeof item.over === 'string' && /^b\d{1,2}$/.test(item.over)) hook.over = item.over;
    // An opening that starts on the result: the recording of a shot for its first seconds, then the presenter saying the rest.
    else if (typeof item.lead === 'string' && /^b\d{1,2}$/.test(item.lead)) hook.lead = item.lead;
    // How the person moves while saying it (SPEC 2.4), for the models that take it.
    const motion = str(item.motion, 400);
    if (motion) hook.motion = motion;
    // A scene the planner composed for the opening (notes I5): written only when given, so an old plan keeps its fingerprint.
    const scene = sceneId(item.scene);
    if (scene) hook.scene = scene;
    else if (item.scene !== undefined && item.scene !== null) notes.push(`Opening ${index + 1}: “${str(String(item.scene), 40)}” is not a scene's name (small letters, digits and dashes), so it is drawn the usual way.`);
    // The format the owner asked for that this version is in (FORMATS): a label, never part of its picture.
    const format = formatList(item.format)[0];
    if (format && format !== SURPRISE) hook.format = format;
    return hook;
  });
  const seen = new Set();
  for (const [index, hook] of hooks.entries()) {
    if (seen.has(hook.id)) hook.id = `h${index + 1}-${index}`;
    seen.add(hook.id);
  }
  if (!hooks.length) problems.push('The plan has no opening line.');

  const hookVisual = normalizeVisual(raw.hook_visual ?? (hasPresenter ? { kind: 'presenter' } : null), footage, problems, 'The opening', hasPresenter);

  const beats = list(raw.beats, 10, (item, index) => {
    const beat = obj(item);
    const say = str(beat.say, 320);
    const visual = normalizeVisual(beat.visual, footage, problems, `Shot ${index + 1}`, hasPresenter);
    if (!say && visual?.kind !== 'card') {
      problems.push(`Shot ${index + 1} has nothing to say.`);
      return null;
    }
    const role = oneOf(beat.role, ROLES, null);
    // The direction of the person (SPEC 2.4) is for a closing card said to the camera: kept on a card only, and on
    // the last shot only (below).
    const motion = visual?.kind === 'card' && say ? str(beat.motion, 400) : null;
    // A scene draws graphics: never a shot that is the presenter's clip and nothing else (notes I5 1).
    let scene = sceneId(beat.scene);
    if (beat.scene !== undefined && beat.scene !== null && !scene) notes.push(`Shot ${index + 1}: “${str(String(beat.scene), 40)}” is not a scene's name (small letters, digits and dashes), so it is drawn the usual way.`);
    if (scene && visual?.kind === 'presenter') {
      notes.push(`Shot ${index + 1}: it is the presenter's clip, which a scene never replaces, so its scene is left out.`);
      scene = null;
    }
    // The person's window over this shot alone (notes I10 4): only where a window can be (a recording or a picture),
    // and written only when set, so a plan without it keeps every fingerprint.
    const corner = beat.corner === true && hasPresenter && ['footage', 'image'].includes(visual?.kind);
    return { id: `b${index + 1}`, say, show: str(beat.show, 48), visual, ...(role ? { role } : {}), ...(say ? keyFor(beat, say, `Shot ${index + 1}`) : {}), ...(motion ? { motion } : {}), ...(scene ? { scene } : {}), ...(corner ? { corner: true } : {}) };
  });
  if (!beats.length) problems.push('The plan has no shots after the opening.');
  for (const beat of beats.slice(0, -1)) delete beat.motion;

  const closing = beats.findLast((beat) => beat.visual?.kind === 'card' && beat.visual.title)?.visual.title ?? null;
  for (const [index, hook] of hooks.entries()) {
    if (!hook.style) continue;
    const where = `Opening ${index + 1}`;
    // The shot whose recording the opening shows: the one a split names, else the result shot (resultShot).
    const named = hook.with ? beats.find((beat) => beat.id === hook.with && beat.visual?.kind === 'footage') : null;
    if (hook.with && !named) notes.push(`${where}: shot ${hook.with.slice(1)} has no recording to show beside the person, so the result shot is shown.`);
    const shown = named ?? resultShotOf(beats);
    // A card opening is words alone: it shows no recording. A question's answer is a recording only when its shot says
    // what it shows with a figure: a "how" recording standing in for a result that is a picture answers nothing.
    const answers = hook.style !== 'ask' || Boolean(answerFigure(shown?.show));
    const visual = shown && hook.style !== 'card' && answers ? bandVisual(shown.visual, footage) : null;
    // A look that cannot be built falls back to what the plan does without it (SPEC 2.1), and says so to the planner.
    let drop = null;
    if (hook.style === 'card' && !hook.show) drop = 'a card opening needs its words (show)';
    if (hook.style === 'compare' && !hook.before?.length) drop = 'a compare opening needs what the viewer does today (before)';
    if (hook.style === 'split' && !hasPresenter) drop = 'a split opening needs a presenter';
    if (hook.style === 'split' && hasPresenter && !visual) drop = 'a split opening needs a shot with a recording';
    if (hook.style === 'ask' && !visual && !hook.answer) drop = 'a question-and-answer opening needs its answer: a result shot whose recording shows a figure (its show), or answer';
    if (drop) {
      notes.push(`${where}: ${drop}, so it opens as the plan does without it.`);
      for (const name of ['style', 'ask', 'answer', 'kicker', 'with', 'before']) delete hook[name];
      continue;
    }
    if (hook.with && named) hook.with = named.id;
    else delete hook.with;
    // A split has no room for words of its own: the person, the line said and the recording fill it (notes I6 6). Its
    // `show` is kept (an edit of the format may need it) but the planner is told it is not drawn.
    if (hook.style === 'split' && hook.show) notes.push(`${where} is a split: its show (“${hook.show}”) is not drawn. The line said is the caption and the recording's figure is marked on it. To put words on screen, open another way.`);
    // The style is the opening's one look: a lead or an over given beside it was only its fallback.
    delete hook.over;
    delete hook.lead;
    // A typed or compare opening does not raise the recording of the shot that comes right after it: the cut would play
    // the same recording, tab and highlighter again within a second. Its answer then pops large (typed) instead. A
    // question-and-answer opening shows its answer on the recording all the same: that answer is the opening, and the
    // shot after it goes on from it (studio.mjs frameOf: on its close view, its figure still lit).
    const next = !BANDED.has(hook.style) && shown?.id === beats[0]?.id;
    if (visual && !next) hook.band_visual = visual;
    if (visual && shown.show) hook.band_show = shown.show;
    // A compare opening says WITH and the product's name over its second half: the name on the closing card.
    if (hook.style === 'compare' && closing) hook.product = closing;
  }

  for (const hook of hooks) {
    if (!hook.over) continue;
    const visual = overVisual(beats.find((beat) => beat.id === hook.over)?.visual, hook.say, footage);
    // A shot that is gone, or has no recording, leaves the opening as the plan has it.
    if (visual) hook.visual = visual;
    else delete hook.over;
  }
  for (const hook of hooks) {
    if (!hook.lead) continue;
    const shown = beats.find((beat) => beat.id === hook.lead);
    const visual = hookVisual?.kind === 'presenter' ? leadVisual(shown?.visual, footage) : null;
    // Only an opening the presenter says has a face to cut to.
    if (visual) {
      hook.lead_visual = visual;
      // The title of that shot (the result, with its number) is set large over the recording: a screen recording is not read in two seconds, a number is.
      if (shown.show) hook.lead_show = shown.show;
    } else delete hook.lead;
  }
  const spoken = [...hooks.map((hook) => hook.say), ...beats.map((beat) => beat.say ?? '')];
  const made = hooks.some((hook) => !hook.off) ? hooks.filter((hook) => !hook.off) : hooks;
  const longest = made.reduce((max, hook) => Math.max(max, words(hook.say).length), 0) + beats.reduce((sum, beat) => sum + words(beat.say).length, 0);
  const takes = normalizeTakes(raw.takes, [...hooks.map((hook) => hook.id), ...beats.map((beat) => beat.id)]);
  if (longest > 95) problems.push(`The script is ${longest} words: about 40 seconds of speech. Ads this long lose the viewer.`);

  // The build of the planner that wrote the plan, as stored and never raised here: a plan saved before the music model
  // could be chosen keeps the bed it already has (sound.mjs usualMusicModel). Only the planner writes a new one.
  const stored = typeof raw.version === 'string' && /^\d+$/.test(raw.version.trim()) ? Number(raw.version) : raw.version;
  const version = Number.isInteger(stored) && stored > 0 ? stored : null;
  // A music model is written down only when it is not the usual one for this plan, so a plan that never chose keeps its fingerprint.
  const musicPicked = MUSIC_MODELS.find((model) => model.id === obj(raw.music).model);
  const musicOwn = musicPicked && musicPicked.id !== usualMusicModel({ version }).id ? { model: musicPicked.id } : {};
  // The formats the owner asked the planner for (FORMATS), kept so a plan says what it was asked; written only when given.
  const formats = formatList(raw.formats);
  // The owner's voice made on this Mac (LOCAL_VOICE), from the reference they picked: written only when chosen, so a
  // plan without it keeps every key and fingerprint. It says the lines itself, so the copy on fal (`own`) is not used.
  const local = obj(raw.voice).engine === 'local' && REF_KEY.test(obj(raw.voice).ref ?? '') ? { engine: 'local', ref: raw.voice.ref } : null;
  const plan = {
    ...(version ? { version } : {}),
    ...(formats.length ? { formats } : {}),
    generated_at: str(raw.generated_at, 120),
    test: { pattern_id: slugify(str(test.pattern_id, 180) ?? '') || null, statement: str(test.statement, 900), metric: str(test.metric, 400) },
    concept: str(raw.concept, 900),
    language: /^[a-z]{2}$/.test(raw.language ?? '') ? raw.language : 'en',
    // `own`: every take is turned into the owner's voice, from the sound of their clip.
    voice: { name: oneOf(obj(raw.voice).name, VOICES, 'Liam'), why: str(obj(raw.voice).why, 400), ...(clip && obj(raw.voice).own === true && !local ? { own: true } : {}), ...(local ?? {}) },
    // `corner` keeps the presenter in a corner of the recording after the opening; `close` has them say the closing line.
    presenter: hasPresenter
      ? {
          look: presenterLook,
          ...(clip ? { clip } : photo ? { photo } : {}),
          ...(chosen && chosen !== usual ? { model: chosen.id } : {}),
          ...(obj(raw.presenter).corner === true ? { corner: true } : {}),
          ...(obj(raw.presenter).close === true ? { close: true } : {}),
          // A generated presenter photographed from the waist up, hands in frame (SPEC 2.4). Absent: the photo of before.
          // Only for a photo that is generated: the owner's photo or clip is not asked for, so it would change nothing.
          ...(obj(raw.presenter).frame === 'waist' && !clip && !photo ? { frame: 'waist' } : {}),
          // The model the photograph kept by a casting was made with, when it is not the usual one (STILL_MODELS).
          ...(stillName(obj(raw.presenter).still) && !clip && !photo ? { still: raw.presenter.still } : {}),
        }
      : null,
    // The one colour of the ad (see LOOK), and the line that says what is made with AI, which only a plan with nothing generated may drop.
    // Written only when it is not the usual colour, so a plan that never chose one keeps its fingerprint.
    ...((fieldName(obj(raw.look).field) ?? LOOK.field) !== LOOK.field ? { look: { field: fieldName(raw.look.field) } } : {}),
    ...(raw.disclose === false ? { disclose: false } : {}),
    // No word about music means the usual bed; `null`, or the user switching it off, means none.
    music: raw.music === null || raw.music === false || obj(raw.music).off === true ? null : { prompt: str(obj(raw.music).prompt, 400) ?? DEFAULT_MUSIC, ...musicOwn },
    // The sound effects are on unless the plan switches them off (SPEC 2.5); written only when off.
    ...(obj(raw.sound).effects === false ? { sound: { effects: false } } : {}),
    // What the owner chose on the page, not the planner: the round window over every shot (notes I11 4: off unless
    // asked). Kept apart so a window the planner turned on is never taken for the owner's wish in the next run.
    ...(hasPresenter && obj(raw.chosen).corner === true ? { chosen: { corner: true } } : {}),
    hooks,
    hook_visual: hookVisual,
    beats,
    caption: str(raw.caption, 2000),
    landing_url: safeHttpUrl(withoutLogin(raw.landing_url)),
    call_to_action: oneOf(raw.call_to_action, CALLS_TO_ACTION, 'LEARN_MORE'),
    needs: list(raw.needs, 8, (item) => str(item, 600)),
    notes: list(raw.notes, 8, (item) => str(item, 600)),
    // What the planner would change next if the owner agreed, each as the owner would ask for it: the page offers them
    // with one click. Written only when there are some, so a plan without them reads as before.
    ...(list(raw.proposals, 3, (item) => str(item, 240)).length ? { proposals: list(raw.proposals, 3, (item) => str(item, 240)) } : {}),
    words: longest,
    seconds: aboutSeconds(made, beats, hookVisual?.kind ?? 'presenter'),
    spoken_characters: spoken.reduce((sum, text) => sum + text.length, 0),
    // Which pieces the owner asked to have made again, and how many times. Absent until one is.
    ...(Object.keys(takes).length ? { takes } : {}),
  };
  if (local && localLanguageProblem(plan.language)) problems.push(localLanguageProblem(plan.language));
  // An opening written in another way than its format says is told to the planner; it is made as it is written.
  for (const [index, hook] of hooks.entries()) {
    const note = formatNote(plan, hook, `Opening ${index + 1}`);
    if (note) notes.push(note);
  }
  // A format the owner asked for that no version on is in: the owner would look for it and not find it.
  const on = new Set(hooks.filter((hook) => !hook.off).map((hook) => hook.format));
  for (const id of formats.filter((item) => item !== SURPRISE && !on.has(item))) notes.push(`The owner asked for the format “${FORMATS.find((item) => item.id === id).name}” and no version is in it.`);
  return {
    plan,
    problems,
    notes,
    modelled_on: normalizeModelledOn(raw.modelled_on, beats.length),
  };
}

// --------------------------------------------------------- the ad it follows

/** How many of their words in a row make a line of ours a copy. */
const COPIED_RUN = 6;

/** Words as they are compared between their ad and ours: lower case, no punctuation. */
const plainWords = (text) =>
  String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['’‘`´]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Every run of `COPIED_RUN` words in a text, each as one string. */
function runsOf(text) {
  const all = plainWords(text);
  const runs = [];
  for (let at = 0; at + COPIED_RUN <= all.length; at += 1) runs.push(all.slice(at, at + COPIED_RUN).join(' '));
  return runs;
}

/**
 * The first run of six words in a row of `text` that one of `ads` says or shows (its opening or its words on screen):
 * `{ run, ad }`, or null. What resolveModel holds the plan to, for any other text of ours (a scene's own words).
 */
export function copiedRun(text, ads = []) {
  const ours = new Set(runsOf(text));
  if (!ours.size) return null;
  for (const ad of Array.isArray(ads) ? ads : []) {
    for (const theirs of [ad?.hook?.text, ...(Array.isArray(ad?.on_screen_text) ? ad.on_screen_text : [])]) {
      const run = runsOf(theirs).find((item) => ours.has(item));
      if (run) return { run, ad: ad.id ?? null };
    }
  }
  return null;
}

/** Everything of ours a viewer hears or reads, with the name the plan's problems give it. */
function ourLines(plan) {
  if (isActed(plan)) return filmWords(plan);
  const lines = [];
  const add = (where, text) => {
    if (text) lines.push({ where, text });
  };
  const card = (where, visual) => {
    if (visual?.kind === 'proof') add(where, visual.quote);
    if (visual?.kind !== 'card') return;
    add(where, visual.title);
    add(where, visual.line);
  };
  plan.hooks.forEach((hook, index) => {
    add(`Opening ${index + 1}`, hook.say);
    add(`The headline of opening ${index + 1}`, hook.show);
    // The words of its style are on screen too: the question typed, the answer, the small line, the old way.
    add(`The question of opening ${index + 1}`, hook.ask);
    add(`The answer of opening ${index + 1}`, hook.answer);
    add(`The small line of opening ${index + 1}`, hook.kicker);
    for (const line of hook.before ?? []) add(`The old way of opening ${index + 1}`, line);
  });
  card('The card of the opening', plan.hook_visual);
  plan.beats.forEach((beat, index) => {
    add(`Shot ${index + 1}`, beat.say);
    add(`The title of shot ${index + 1}`, beat.show);
    card(`The card of shot ${index + 1}`, beat.visual);
  });
  add('The caption', plan.caption);
  return lines;
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Which competitor ad a plan follows, for the page to put beside ours.
 *
 * `modelledOn` is what the plan itself says (normalizePlan). It is believed
 * only when an ad on file has that id and exactly that link, and shows the
 * plan's pattern: a later ad search replaces the library and can give an old
 * id to another ad. A plan that names none, or names one that does not hold,
 * gets the strongest ad of its pattern instead, marked `derived`, so the page
 * can say it was worked out afterwards.
 *
 * `warnings` are for whoever is writing the plan and never stop it.
 * `problems` do: a line of ours that repeats six of their words in a row is
 * their ad, not one that follows it.
 */
export function resolveModel(plan, modelledOn, { ads = [], patterns = null, competitors = [], ran = [] } = {}) {
  const warnings = [];
  const problems = [];
  const pattern = (patterns?.patterns ?? []).find((item) => item.id === plan.test.pattern_id) ?? null;
  const ranked = pattern ? referenceAds(pattern, ads) : [];
  const ids = ranked.map((ad) => ad.id).join(', ');
  // What `steps` count: the shots after the opening, or in filmed scenes the lines of the first one that follows that ad.
  const film = isActed(plan) ? (plan.hooks.find((hook) => modelledOn?.ad_id && hook.follows === modelledOn.ad_id) ?? plan.hooks[0] ?? null) : null;
  const parts = isActed(plan) ? (film?.lines ?? []) : plan.beats;
  const shots = parts.length;
  const part = isActed(plan) ? 'line' : 'shot';

  let followed = null;
  let gone = false;
  if (modelledOn) {
    const ad = ads.find((item) => item.id === modelledOn.ad_id) ?? null;
    const sameLink = modelledOn.source_url ? ads.find((item) => item.source_url === modelledOn.source_url) : null;
    const choose = ranked.length ? ` The ads that show this pattern: ${ids}.` : '';
    if (!ad) warnings.push(`modelled_on.ad_id “${modelledOn.ad_id}” is not an ad on file.${sameLink ? ` Its link is the link of ${sameLink.id}.` : ''}${choose}`);
    else if (ad.source_url !== modelledOn.source_url) warnings.push(`modelled_on.source_url is not the link of ${ad.id} on file. Copy source_url exactly from that ad's file.`);
    // A filmed scene takes the ad whose steps its people can live best, one that shows the idea or not (tasks.mjs filmReference).
    else if (pattern && !ranked.includes(ad) && !isActed(plan)) warnings.push(`modelled_on names ${ad.id}, an ad that does not show the pattern ${pattern.id}.${choose}`);
    else if (!pattern && plan.test.pattern_id) warnings.push(`modelled_on names ${ad.id}, but test.pattern_id is not a pattern in patterns.json, so the ad cannot be checked against it.`);
    // A test of no pattern follows the one ad the owner picked (notes I4b 12): there is no pattern to hold it to.
    else followed = ad;
    // The plan kept the link of an ad that is not in the library any more: say that, instead of showing another ad as the one it follows.
    gone = !followed && Boolean(modelledOn.source_url) && !sameLink;
    if (modelledOn.not_in_plan.length) warnings.push(`modelled_on.steps names ${modelledOn.not_in_plan.map((value) => `“${value}”`).join(', ')}, which is not a ${part} of this plan. Use "opening" or a number from 1 to ${shots}.`);
  } else if (ranked.length) {
    warnings.push(`This pattern has ${ranked.length} ${ranked.length === 1 ? 'ad' : 'ads'} on file and modelled_on is null. Follow one of them, the first if the footage can fill it: ${ids}.`);
  }

  // Every filmed scene names the ad it is built like: one on file, or one of the owner's own that ran (`ran`).
  for (const hook of isActed(plan) ? plan.hooks : []) {
    if (hook.follows && !ads.some((ad) => ad.id === hook.follows) && !ran.includes(hook.follows)) warnings.push(`${hook.id} follows “${hook.follows}”, which is not an ad on file.`);
    else if (!hook.follows && (ads.length || ran.length)) warnings.push(`${hook.id} follows no ad. Give it the structure of one that already works and write that ad's id in follows.`);
  }

  let model = null;
  if (followed) {
    const theirs = followed.structure;
    if (modelledOn.steps.length !== theirs.length) {
      warnings.push(`modelled_on.steps has ${modelledOn.steps.length} ${modelledOn.steps.length === 1 ? 'entry' : 'entries'}; ${followed.id} has ${theirs.length} ${theirs.length === 1 ? 'step' : 'steps'}. Give one entry for each step of theirs, in their order.`);
    }
    // One row per step of theirs. An entry of ours past their last step has nothing to stand against, so its shots count as added.
    const steps = theirs.map((step, index) => ({ beat: step.beat, description: step.description, ours: modelledOn.steps[index]?.ours ?? [], note: modelledOn.steps[index]?.note ?? null }));
    const paired = new Set(steps.flatMap((step) => step.ours));
    const added = parts.map((_, index) => index + 1).filter((shot) => !paired.has(shot));
    model = { source: 'plan', ad_id: followed.id, keep: modelledOn.keep, change: modelledOn.change, steps, added, ...(film ? { film: film.id } : {}) };
  } else if (gone) {
    model = { source: 'plan', gone: true, source_url: modelledOn.source_url };
  } else if (ranked.length) {
    model = { source: 'derived', ad_id: ranked[0].id, keep: null, change: null, steps: null, added: [] };
  }

  const ours = ourLines(plan);

  // Their own words, from every ad of the pattern: what a viewer of their ad heard first and read on screen.
  const theirRuns = new Map();
  // The ad followed counts too when it shows no pattern (one the owner picked): its words are no more ours. So does every
  // ad a filmed scene says it is built like.
  const built = isActed(plan) ? ads.filter((ad) => plan.hooks.some((hook) => hook.follows === ad.id)) : [];
  const theirs = [...new Set([...ranked, ...(followed ? [followed] : []), ...built])];
  for (const ad of theirs) for (const text of [ad.hook?.text, ...(ad.on_screen_text ?? [])]) for (const run of runsOf(text)) if (!theirRuns.has(run)) theirRuns.set(run, ad.id);
  for (const line of ours) {
    const run = runsOf(line.text).find((item) => theirRuns.has(item));
    if (run) problems.push(`${line.where} repeats six words in a row from their ad ${theirRuns.get(run)}: “${run}”. Say it in your own words.`);
  }

  // Only the competitors the owner chose to study, and only as a warning: a rival can be called Make or n8n, and an honest line can say those words.
  const named = [];
  for (const competitor of competitors) {
    if (competitor?.status !== 'confirmed' || typeof competitor.name !== 'string' || competitor.name.trim().length < 2) continue;
    const name = competitor.name.trim();
    const mention = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(name)}(?![\\p{L}\\p{N}])`, 'iu');
    const where = [...new Set(ours.filter((line) => mention.test(line.text)).map((line) => `${line.where[0].toLowerCase()}${line.where.slice(1)}`))];
    if (where.length) named.push(`${name}, a competitor you study, is named in ${where.join(', ')}. Say it without their name.`);
  }
  warnings.push(...named.slice(0, 6));

  return { model, warnings, problems };
}

// -------------------------------------------------------------------- jobs

const STILL_STYLE =
  ' Vertical 9:16 frame from a phone front camera, as if paused from a video the person is recording. They look straight into the lens with the mouth closed and a relaxed face. Head and shoulders in the upper half of the frame, plain clothing and little else in the lower half. Real phone-camera look: natural skin texture, no retouching, no studio lighting. No text, no logos, no captions and no watermark anywhere in the image.';
const WAIST_STYLE =
  ' Vertical 9:16 frame from a phone front camera, as if paused from a video the person is recording. They look straight into the lens with the mouth closed and an open, engaged expression, about to say something they are glad to share. Framed from the waist up, the head in the upper third, both hands relaxed and fully in frame in front of them. Plain clothing. Real phone-camera look: natural skin texture, no retouching, no studio lighting. No text, no logos, no captions and no watermark anywhere in the image.';
const IMAGE_STYLE = ' Vertical 9:16 photograph, natural light, real-camera look. No text, no logos, no captions and no watermark anywhere in the image.';

/**
 * The openings to make. `only` names them; without it they are the ones the owner has not left out.
 * Every function below that takes `only` reads it this way.
 */
export function openings(plan, only = null) {
  return plan.hooks.filter((hook) => (only ? only.includes(hook.id) : !hook.off));
}

/** Every spoken line of the plan with the id its voice take is stored under. In a filmed scene there are none: its people talk in the film. */
export function spokenLines(plan, only = null) {
  if (isActed(plan)) return [];
  return [
    ...openings(plan, only).map((hook) => ({ id: hook.id, say: hook.say, visual: openingVisual(plan, hook), opening: true, bare: Boolean(hook.visual), ...(hook.style ? { style: hook.style } : {}), ...(hook.motion ? { motion: hook.motion } : {}) })),
    ...plan.beats.filter((beat) => beat.say).map((beat) => ({ id: beat.id, say: beat.say, visual: beat.visual, opening: false, ...(beat.motion ? { motion: beat.motion } : {}), ...(beat.corner ? { corner: true } : {}) })),
  ];
}

/**
 * What the plan's music model is sent (sound.mjs): its first take exactly as before, another take in the way its card
 * accepts (Eleven Music takes a seed only with a composition plan, so another take changes the words). A plan saved
 * before the model could be chosen asked Eleven Music's other takes with a seed: that request is kept only to name a bed
 * already paid for (`hasMusic(key)`, whether it is on disk), so it is never bought again; a take not made yet is never
 * sent with a seed the endpoint ignores.
 */
export function musicInput(plan, { hasMusic = () => true } = {}) {
  const model = musicModel(plan);
  const take = takeOf(plan, 'music');
  if (take && model.id === 'elevenlabs' && !(Number(plan.version) >= MUSIC_CHOICE_VERSION)) {
    const seeded = { ...model.input(plan.music.prompt, 0), seed: 9000 + take };
    if (hasMusic(jobKey(model.endpoint, seeded))) return seeded;
  }
  return model.input(plan.music.prompt, take);
}

export function voiceInput(plan, say, take = 0) {
  return { text: say, voice: plan.voice.name, stability: 0.5, similarity_boost: 0.95, language_code: plan.language, timestamps: true, seed: 101 + take, output_format: 'mp3_44100_192' };
}

export function stillInput(plan) {
  const take = takeOf(plan, 'still');
  // Waist up with the hands in frame for a presenter who is directed (SPEC 2.4); else exactly the photo asked before.
  const style = plan.presenter.frame === 'waist' ? WAIST_STYLE : STILL_STYLE;
  // Another model is asked in its own words; the usual one exactly as before, key order included.
  if (stillModel(plan.presenter).id === 'seedream-5.5') return { prompt: `${plan.presenter.look}${style}`, image_size: { width: 1152, height: 2048 }, output_format: 'jpeg', num_images: 1 };
  return { prompt: `${plan.presenter.look}${style}`, aspect_ratio: '9:16', resolution: '2K', output_format: 'jpeg', num_images: 1, ...(take ? { seed: 7000 + take } : {}) };
}

/**
 * The generated face of a plan, as what asks for it again: its description, how it is framed and which asking it is.
 * Null with the owner's own photo or clip, and with no one described.
 */
export function castFace(plan) {
  const presenter = plan?.presenter;
  if (!presenter?.look || presenter.photo || presenter.clip) return null;
  return { look: presenter.look, ...(presenter.frame === 'waist' ? { frame: 'waist' } : {}), take: takeOf(plan, 'still'), ...(stillName(presenter.still) ? { still: presenter.still } : {}) };
}

/** A plan-like object that asks for exactly this face (stillInput, stillEndpoint). */
const planOfFace = (face, plan = {}) => ({
  ...plan,
  presenter: { ...Object.fromEntries(Object.entries(plan.presenter ?? {}).filter(([key]) => !['look', 'frame', 'still'].includes(key))), look: face.look, ...(face.frame === 'waist' ? { frame: 'waist' } : {}), ...(stillName(face.still) ? { still: face.still } : {}) },
  takes: face.take ? { ...(plan.takes ?? {}), still: face.take } : Object.fromEntries(Object.entries(plan.takes ?? {}).filter(([key]) => key !== 'still')),
});

/**
 * How many photographs of a generated presenter are made for one to be chosen from (the casting). A photograph is the
 * cheapest piece of an ad and the one a viewer judges first, so several are made and the one that looks least
 * generated is kept (studio.mjs `chooseCast`).
 */
export const CASTING = { count: 4, look: 1800 };

/**
 * What tells one candidate of a casting from the next. The same description asked again gives nearly the same person
 * (only the seed changes: the owner got one man four times), so each candidate is asked with a face, a build and skin
 * of its own, in words that fit anyone and contradict no description (nothing about sex, age, hair colour, clothes or
 * the room). Four to a casting, by the asking (castLook), so "Other faces" brings four people not seen before, three
 * times over. Never change a sentence here: it is part of the description a paid photograph is named by, and of the
 * description written into the plan when that candidate is kept. Add new ones at the end.
 */
const CAST_LEAD = ' A different person from the one this description usually gives: ';
export const CAST_VARIANTS = [
  'a long, narrow face with a prominent nose, thin lips, deep-set eyes and uneven eyebrows, a small mole on one cheek, a slim build. Skin with visible pores and a little redness.',
  'a round, full face with a wide nose, soft cheeks, heavy eyelids and faint dark circles under the eyes, a heavier build, a few hairs out of place. Skin with freckles and real texture.',
  'a square face with a strong jaw, wide-set eyes, a slightly crooked nose and an asymmetric mouth, faint lines on the forehead, a small scar through one eyebrow, broad shoulders. Skin a little shiny, unretouched.',
  'an oval face with high cheekbones, olive skin, a straight nose, full lips, dark eyebrows and close-set eyes, a lean build. A few small blemishes on the forehead.',
  'a heart-shaped face with a wide forehead and a pointed chin, pale skin with freckles across the nose, light eyebrows, small eyes, narrow shoulders. Slightly flushed cheeks.',
  'a broad face with dark brown skin, a wide nose, full lips, a strong brow and round eyes, a solid build. Natural skin with a slight shine on the forehead.',
  'an angular face with hollow cheeks, a hooked nose, thin eyebrows, tired eyes with faint lines at their corners, ears that stick out a little, a wiry build. Uneven skin tone.',
  'a soft, wide face with a small upturned nose, rosy cheeks, dimples, a short neck and a fuller chin, a stocky build. Skin with a few small marks.',
  'East Asian features, a broad face with a low nose bridge, light tan skin, straight eyebrows and a calm look, a medium build. Skin with visible pores.',
  'South Asian features, a long face with thick eyebrows, a prominent nose, warm brown skin and dark eyes, a slim build. A faint shadow under the eyes.',
  'a tanned face with faint smile lines, a large nose, small eyes, a thick neck and a sturdy build. Slightly sunburnt skin on the nose.',
  'a delicate face with a narrow jaw, light skin with a few acne marks, large eyes, a thin nose and a slight build. Hair a little untidy.',
].map((traits) => `${CAST_LEAD}${traits}`);

/** A presenter's description without the sentence a casting added to it (CAST_VARIANTS). */
export function bareLook(look) {
  const text = String(look ?? '');
  const variant = CAST_VARIANTS.find((item) => text.endsWith(item));
  return variant ? text.slice(0, -variant.length) : text;
}

/** The variants of one asking, in order: four to a casting, going round the list. */
const castOrder = (take) => CAST_VARIANTS.map((_, index) => CAST_VARIANTS[(take * CASTING.count + index) % CAST_VARIANTS.length]);

/**
 * The description a new casting starts from ("Other faces"): the bare description as the first person of that asking,
 * so the face being left is not paid for once more with another seed. The description itself when it is too long to
 * take the sentence.
 */
export function castLook(look, take) {
  const next = `${bareLook(look)}${castOrder(take)[0]}`;
  return next.length <= CASTING.look ? next : String(look ?? '');
}

/** Whether a description is of a man or of a woman, by its own words; null when it says neither, or both. */
export function sexOf(look) {
  const text = String(look ?? '');
  const man = /\b(man|male|guy|gentleman|boy|he|his|him|himself)\b/i.test(text);
  const woman = /\b(woman|female|lady|girl|she|her|hers|herself)\b/i.test(text);
  return man === woman ? null : man ? 'man' : 'woman';
}

/** Words that tie a description to one sex (a role, a body, clothes): such a person is cast as described only. */
const ONE_SEX = /\b(pregnan\w*|bald\w*|receding|father|dad|mother|mom|mum|husband|wife|grand(?:father|mother|pa|ma)|dress|skirt|blouse|heels|bra|headscarf|hijab|turban|necktie)\b/i;
const HIS = /\b(his|him|her)\b([.,;:!?]|\s+\w+)?/gi;
const SEX_WORDS = { man: 'woman', men: 'women', male: 'female', guy: 'woman', gentleman: 'lady', boy: 'girl', he: 'she', himself: 'herself', woman: 'man', women: 'men', female: 'male', lady: 'man', girl: 'boy', she: 'he', herself: 'himself', hers: 'his' };
const cased = (from, to) => (/^[A-Z]/.test(from) ? `${to[0].toUpperCase()}${to.slice(1)}` : to);
/** What only one sex wears on the face, with the word that joins it: left out of the other's description. */
const ONLY_HIS = /(?:,?\s+(?:and|with)\s+|,\s*)(?:(?:a|an|some)\s+)?(?:[\w'-]+\s+){0,3}(?:stubble|beard|moustache|mustache|goatee|sideburns|five o'clock shadow)\b/gi;
const ONLY_HERS = /(?:,?\s+(?:and|with)\s+|,\s*)(?:(?:a|an|some|no)\s+)?(?:[\w'-]+\s+){0,3}(?:makeup|make-up|lipstick|mascara|eyeliner|earrings?|nail polish)\b/gi;

/**
 * The same description of a person of the other sex (a man's as a woman's, a woman's as a man's): the same age,
 * clothes and room, so a casting can show both. Null when the description says neither sex, or ties the person to one
 * (ONE_SEX). Code, not the brain: the words are few, and a description is asked of fal the moment it is priced.
 */
export function otherSex(look) {
  const text = String(look ?? '');
  const from = sexOf(text);
  if (!from || ONE_SEX.test(text)) return null;
  const bare = text.replace(from === 'man' ? ONLY_HIS : ONLY_HERS, '');
  const swapped = bare
    .replace(HIS, (all, word, after = '') => {
      const lower = word.toLowerCase();
      if (lower !== 'her') return `${cased(word, 'her')}${after}`;
      // "her" before a thing is "his"; alone, or before "a", "the" and the like, it is "him".
      const next = after.trim().toLowerCase();
      const object = !next || /^[.,;:!?]$/.test(next) || ['a', 'an', 'the', 'is', 'are', 'was', 'and', 'or', 'with', 'in', 'on', 'at', 'to', 'by', 'from'].includes(next);
      return `${cased(word, object ? 'him' : 'his')}${after}`;
    })
    .replace(/\b(man|men|male|guy|gentleman|boy|he|himself|woman|women|female|lady|girl|she|herself|hers)\b/gi, (word) => cased(word, SEX_WORDS[word.toLowerCase()]));
  return swapped.replace(/\s+([.,;:!?])/g, '$1').replace(/ {2,}/g, ' ');
}

/** The voices by who they sound like, and the voice of the other sex closest in character (VOICE_ABOUT). River suits both. */
const VOICE_MEN = ['Liam', 'Will', 'Chris', 'Eric', 'Brian', 'Roger', 'Charlie', 'George', 'Callum', 'Daniel', 'Bill'];
const VOICE_WOMEN = ['Jessica', 'Sarah', 'Laura', 'Aria', 'Alice', 'Matilda', 'Charlotte', 'Lily', 'Rachel'];
const VOICE_PAIR = {
  Liam: 'Laura', Will: 'Sarah', Chris: 'Matilda', Eric: 'Rachel', Brian: 'Rachel', Roger: 'Aria', Charlie: 'Charlotte', George: 'Lily', Callum: 'Jessica', Daniel: 'Alice', Bill: 'Rachel',
  Jessica: 'Liam', Sarah: 'Will', Laura: 'Liam', Aria: 'Roger', Alice: 'Daniel', Matilda: 'Chris', Charlotte: 'Charlie', Lily: 'George', Rachel: 'Eric',
};
const voiceSex = (name) => (VOICE_MEN.includes(name) ? 'man' : VOICE_WOMEN.includes(name) ? 'woman' : null);
/** Whether the voice is one the plan may change: not the owner's own, copied on fal or made on their Mac. */
const voiceIsOurs = (voice) => Boolean(voice) && voice.own !== true && !voice.engine;

/**
 * The voice a presenter of this description needs when the plan's voice is of the other sex: the one closest in
 * character. Null when the voice already fits, suits both, is the owner's own, or the description says no sex.
 */
export function voiceFor(voice, look) {
  if (!voiceIsOurs(voice)) return null;
  const sex = sexOf(look);
  const now = voiceSex(voice.name);
  return sex && now && sex !== now ? VOICE_PAIR[voice.name] : null;
}

/**
 * The casting of a plan's generated presenter: its own photograph first, then three other people, each as the piece it
 * is (`{ kind, id, endpoint, input, key, face }`). The owner's rule (12 Dec 2026): two photographs with each model
 * (STILL_MODELS), men and women, all different. So the others are a person of the other sex with the other model, one
 * of the other sex with the plan's model, and one of the plan's sex with the other model, each with the next sentence
 * of CAST_VARIANTS for that asking. Both sexes only when the description says one and can be told of the other
 * (otherSex) and the voice can follow (not the owner's own); else four people as described. `face` is what asks for a
 * candidate (castFace), so one kept later is written into the plan as a face made before is (`editPlan`
 * `presenter.face`), its photograph is the plan's own and nothing is paid again. Empty with the owner's own photo or
 * clip, with no one described, and when no version shows the person.
 */
export function castJobs(plan, only = null) {
  const own = castFace(plan);
  if (!own || !presenterLines(plan, only).length) return [];
  const bare = bareLook(own.look);
  const other = voiceIsOurs(plan.voice) ? (otherSex(bare) ?? bare) : bare;
  const variants = castOrder(own.take).filter((variant) => `${bare}${variant}` !== own.look);
  const usual = STILL_MODELS[0].id;
  const mine = stillName(own.still) ?? usual;
  const theirs = mine === usual ? STILL_MODELS[1].id : usual;
  const others = [[other, theirs], [other, mine], [bare, theirs]].map(([look, still], index) => {
    const { still: _, ...rest } = own;
    return { ...rest, look: `${look}${variants[index] ?? ''}`, ...(still === usual ? {} : { still }) };
  });
  const faces = [own, ...others.filter((face) => face.look.length <= CASTING.look && face.look !== own.look)].slice(0, CASTING.count);
  return faces.map((face) => {
    const asked = planOfFace(face, plan);
    const input = stillInput(asked);
    return { kind: 'still', id: 'still', endpoint: stillEndpoint(asked), input, key: jobKey(stillEndpoint(asked), input), face };
  });
}

/** The name the photograph of a face is kept under: the one firstJobs gives the plan that has that face. */
export const faceKey = (face) => jobKey(stillEndpoint(planOfFace(face)), stillInput(planOfFace(face)));

export function imageInput(prompt) {
  return { prompt: `${prompt}${IMAGE_STYLE}`, aspect_ratio: '9:16', resolution: '2K', output_format: 'jpeg', num_images: 1 };
}

/**
 * The generations a plan needs that depend on nothing else: the presenter
 * still, one voice take per line, one image per generated shot. The lip-sync
 * clips come after, from the still and the takes.
 */
export function firstJobs(plan, only = null, { hasMusic } = {}) {
  const jobs = [];
  // The owner's own photograph or clip needs no generating, and no photo is made that no clip is filmed from (versions
  // whose openings are all said by the voice, with no corner and no close).
  if (plan.presenter?.look && !plan.presenter.photo && !plan.presenter.clip && presenterLines(plan, only).length) {
    const input = stillInput(plan);
    jobs.push({ kind: 'still', id: 'still', endpoint: stillEndpoint(plan), input, key: jobKey(stillEndpoint(plan), input) });
  }
  // A take in the owner's voice made on this Mac (`local`) is kept like any take, under the name of its own input; it
  // is made by localvoice.mjs, never sent to fal.
  const local = localVoice(plan);
  for (const line of spokenLines(plan, only)) {
    const take = takeOf(plan, `voice:${line.id}`);
    const input = local ? localVoiceInput(plan, line.say, take) : voiceInput(plan, line.say, take);
    const endpoint = local ? LOCAL_VOICE.endpoint : MODELS.voice;
    jobs.push({ kind: 'voice', id: line.id, endpoint, input, key: jobKey(endpoint, input), ...(local ? { local: true } : {}) });
  }
  for (const beat of [{ id: 'hook', visual: plan.hook_visual }, ...plan.beats]) {
    if (beat.visual?.kind !== 'image' || !beat.visual.prompt) continue;
    const input = imageInput(beat.visual.prompt);
    jobs.push({ kind: 'image', id: beat.id, endpoint: MODELS.image, input, key: jobKey(MODELS.image, input) });
  }
  if (plan.music) {
    const model = musicModel(plan);
    const input = musicInput(plan, hasMusic ? { hasMusic } : {});
    jobs.push({ kind: 'music', id: 'music', endpoint: model.endpoint, model: model.id, input, key: jobKey(model.endpoint, input) });
  }
  return jobs;
}

/** The lines the presenter is seen saying, on camera or in a corner: each needs a lip-sync clip. */
export function presenterLines(plan, only = null) {
  // The shots after the opening are shared: they carry the presenter when any version being made has one.
  const faced = openings(plan, only).some((hook) => !hook.visual);
  return spokenLines(plan, only).filter((line) => faceOf(plan, line, { bare: line.opening ? line.bare : !faced }));
}

/** The resolution a presenter is filmed at from a photo: part of the name of every such clip already made. */
const LIPSYNC_RESOLUTION = '1080P';

/** The name a presenter clip is kept under: the model, what it was filmed from (a photo or the owner's clip) and the voice take. */
export function lipKey(model, sourceKey, voiceKey, take = 0, { motion = null, whole = false } = {}) {
  // Written only when present, so every clip made before them keeps its name: the direction the model was given
  // (only a model that takes it), and a closing clip asked for its whole shot (lineSeconds).
  const again = { ...(take ? { take } : {}), ...(motion && DIRECTED.has(model.id) ? { motion } : {}), ...(whole ? { whole: true } : {}) };
  if (model.id === 'heygen-turbo') return jobKey(MODELS.lipsync, { still: sourceKey, voice: voiceKey, resolution: LIPSYNC_RESOLUTION, ...again });
  if (model.id === 'h3-max') return jobKey(LEGACY_LIPSYNC.endpoint, { still: sourceKey, voice: voiceKey, resolution: LEGACY_LIPSYNC.resolution, ...again });
  return jobKey(model.endpoint, { base: sourceKey, voice: voiceKey, ...again });
}

/**
 * What fal is sent to film one line with a model (read from each model's card): from the owner's clip (`video`), the
 * clip and the sound, with `sync_mode: 'cut_off'` for the Sync models (Kling and VEED take nothing else); from the
 * photo (`still`), the photo and the sound, with the direction of the person (`motion_prompt`) for the model that
 * takes it, only when there is one.
 */
export function presenterInput(model, { video = null, still = null, audio, motion = null }) {
  if (model.from === 'clip') return model.id === 'kling' || model.id === 'veed' ? { video_url: video, audio_url: audio } : { video_url: video, audio_url: audio, sync_mode: 'cut_off' };
  if (model.id === 'h3-max') return { image_url: still, audio_url: audio, resolution: LEGACY_LIPSYNC.resolution, enable_transcription: true, seed: 7 };
  return { image_url: still, audio_url: audio, resolution: '1080p', ...(motion && DIRECTED.has(model.id) ? { motion_prompt: motion } : {}) };
}

/** Whether a spoken line is the closing said to the camera: its clip has to last its whole shot (code-map 15.1, defect 1). */
export const saysClose = (plan, line) => Boolean(plan.presenter?.close && line.say) && !line.opening && line.visual?.kind === 'card' && line.id === plan.beats[plan.beats.length - 1]?.id;

/** The name a take is kept under once it is turned into the owner's voice. */
export const ownVoiceKey = (clip, voiceKey) => jobKey(OWN_VOICE.endpoint, { source: voiceKey, target: clip });

/**
 * The name of every piece a plan needs, worked out from the plan alone: the first jobs, the take each line is cut
 * with, the takes turned into the owner's voice, the photo and the presenter clip of each line seen said. `has(key)`
 * says whether a presenter clip is on disk: with the usual photo model a clip made by the model used before counts
 * too, so an old clip is never paid for again. `takes` are the voice takes already made, by line (`{ seconds, words }`):
 * the closing's clip is named for its whole shot only when that asks for more than before (filmsWhole). The caller
 * looks at the disk; nothing here does.
 */
export function pieceKeys(plan, { only = null, has, hasMusic, takes = {} } = {}) {
  // Required: without it an older clip on disk would be taken for missing, and paid for again.
  if (typeof has !== 'function') throw new TypeError('pieceKeys needs has(key), whether a clip is on disk.');
  // `hasMusic(key)`: whether a bed is on disk, so an old plan's seeded retake is asked only to name one already paid.
  const jobs = firstJobs(plan, only, { hasMusic });
  // `voiceKeys` is the take the cut and the presenter use for each line; `ownVoiceKeys` the ones turned into the owner's voice.
  const voiceKeys = {};
  const ownVoiceKeys = {};
  const lipsyncKeys = {};
  const clip = plan.presenter?.clip ?? null;
  for (const job of jobs) if (job.kind === 'voice') voiceKeys[job.id] = job.key;
  if (clip && plan.voice.own) {
    for (const job of jobs.filter((item) => item.kind === 'voice')) {
      ownVoiceKeys[job.id] = ownVoiceKey(clip, job.key);
      voiceKeys[job.id] = ownVoiceKeys[job.id];
    }
  }
  // The owner's own photograph, or the generated one. A presenter filmed from the owner's clip has none.
  const stillKey = clip ? null : (plan.presenter?.photo ?? jobs.find((job) => job.kind === 'still')?.key);
  const sourceKey = clip ?? stillKey;
  const model = presenterModel(plan);
  for (const line of presenterLines(plan, only)) {
    const voiceKey = voiceKeys[line.id];
    if (!sourceKey || !voiceKey) continue;
    const take = takeOf(plan, `clip:${line.id}`);
    const extra = { motion: line.motion ?? null, whole: filmsWhole(plan, line, takes[line.id] ?? null, model) };
    const key = lipKey(model, sourceKey, voiceKey, take, extra);
    const plain = !(extra.motion && DIRECTED.has(model.id)) && !extra.whole;
    const old = model.id === 'heygen-turbo' && !take && plain && !has(key) ? lipKey(PRESENTER_MODELS.find((item) => item.id === 'h3-max'), sourceKey, voiceKey) : null;
    lipsyncKeys[line.id] = old && has(old) ? old : key;
  }
  return { jobs, voiceKeys, ownVoiceKeys, lipsyncKeys, stillKey };
}

/** How long the sound handed to the lip-sync model is, for a take of `seconds`. */
export function lipsyncSeconds(seconds, model = PRESENTER_MODELS[0]) {
  return Math.max(model.min_seconds, Math.ceil((LIPSYNC.speechAt + seconds + LIPSYNC.tailSilence) * 10) / 10);
}

/**
 * How long the clip of one line is asked for, from its take as recorded (`{ seconds, words }`): lipsyncSeconds, and
 * for the closing said to the camera as long as its shot plays it, a little more than half a second past the 0.4 s of
 * silence after the last word. The cut plays a clip PACE times faster, from just before the speech (studio filmed()),
 * and a clip that ran out held its last frame: the close froze for up to 0.43 s (code-map 15.1, defect 1).
 */
export function lineSeconds(plan, line, take, model = presenterModel(plan) ?? PRESENTER_MODELS[0]) {
  const seconds = num(take?.seconds) ?? guessSeconds(line.say);
  const asked = lipsyncSeconds(seconds, model);
  if (!saysClose(plan, line)) return asked;
  const { fps } = CANVAS;
  // The cut times the shot on the end of the last word, which can fall after the take's own length (a take turned
  // into the owner's voice keeps the words of the first one): the later of the two, so no clip runs short.
  const said = Array.isArray(take?.words) && take.words.length ? num(take.words[take.words.length - 1].end) : null;
  const last = Math.max(seconds, said ?? 0);
  const spoken = Math.max(0.2, last / PACE + 0.06);
  const frames = FRAMES.lead + Math.ceil(spoken * fps) + FRAMES.closeTail;
  const from = LIPSYNC.speechAt - (FRAMES.lead / fps) * PACE;
  return Math.max(asked, Math.ceil((from + (PACE * frames) / fps + 0.1) * 10) / 10);
}

/**
 * Whether the clip of a line is asked longer than it was before stage I2: only the closing said to the camera, and only
 * when its whole shot outlasts the clip of before (a photo model's 5 s at the least often covers a short close). Then
 * the request differs, so its name does (lipKey `whole`); otherwise the clip of before is the same clip.
 */
export function filmsWhole(plan, line, take, model = presenterModel(plan) ?? PRESENTER_MODELS[0]) {
  if (!saysClose(plan, line)) return false;
  const seconds = num(take?.seconds) ?? guessSeconds(line.say);
  return lineSeconds(plan, line, take, model) > lipsyncSeconds(seconds, model) + 1e-9;
}

/**
 * What a word takes to say, counted as spokenCount counts them, and the pause inside a line: a stop (".", "?", "!")
 * and a comma (",", ";", ":") are not the same pause, and the word before each is drawn out (notes I9 8: "Claude asks
 * first. You allow once, or always." took 4.5 s where one pause of 0.15 s gave 3.5). On the 48 different lines with a
 * real take in the test copies (10 Dec 2026) it is right on the whole (0.2 % short over all of them) but 7 % off a line
 * on average, and lines of short phrases are still the furthest under ("allow once, or always": 17 to 22 %): the voice
 * draws out a phrase's last word, which no count of words or pauses foresaw. An address is said part by part: `address`.
 */
const SECONDS_PER_WORD = 0.38;
const PAUSE = { stop: 0.47, comma: 0.23, address: 0.2 };

/** The words a whole number under a thousand is said in: "922" is "nine hundred twenty two", four. */
const saidBelow1000 = (n) => (n >= 100 ? 2 + saidBelow1000(n % 100) : n === 0 ? 0 : n < 20 || n % 10 === 0 ? 1 : 2);

/** The words a figure written in digits is said in: "1,922" is six, "4.5" three, "30%" two. */
function saidNumber(text) {
  const [whole, decimals = ''] = text.replace(/%$/, '').split('.');
  let n = Number(whole.replace(/,/g, ''));
  if (!Number.isFinite(n)) return 1;
  let count = n === 0 ? 1 : 0;
  for (const scale of [1e9, 1e6, 1e3]) {
    if (n >= scale) {
      count += saidBelow1000(Math.floor(n / scale) % 1000) + 1;
      n %= scale;
    }
  }
  count += saidBelow1000(n);
  if (decimals) count += 1 + decimals.length;
  return count + (text.endsWith('%') ? 1 : 0);
}

/**
 * How many words a line takes to say, which is not how many it is written in: a figure is said in words, an address
 * and a name joined by dashes by their parts ("upload-post.com" is "upload post dot com"), a name mixing letters and
 * digits by its runs ("n8n" is three).
 */
export function spokenCount(say) {
  let count = 0;
  for (const word of words(say)) {
    const bare = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}%]+$/gu, '');
    if (!bare) continue;
    if (/^\d[\d,]*(\.\d+)?%?$/.test(bare)) {
      count += saidNumber(bare);
      continue;
    }
    // A short name in capitals is said letter by letter: "URL" is three, "AI" two.
    if (/^[A-Z]{2,3}s?$/.test(bare)) {
      count += bare.replace(/s$/, '').length;
      continue;
    }
    const parts = bare.split(/[-/@_]+|\.(?=\p{L})/u).filter(Boolean);
    const dots = (bare.match(/\.(?=\p{L})/gu) ?? []).length;
    count += parts.reduce((sum, part) => sum + (/\p{L}/u.test(part) && /\d/.test(part) ? part.match(/\p{L}+|\d+/gu).length : 1), 0) + dots;
  }
  return count;
}
/**
 * The cut plays the voice and the presenter a little faster than they were
 * recorded, the way short ads are edited: it closes the pauses without
 * sounding rushed.
 */
export const PACE = 1.1;

/** A guess at how long a line takes to say as recorded, before its take exists; `rate` is the voice's (voicePace). */
export function guessSeconds(say, rate = 1) {
  const text = String(say ?? '').trim();
  const stops = (text.match(/[.!?…](?=\s)/gu) ?? []).length;
  const commas = (text.match(/[,;:](?=\s)/gu) ?? []).length;
  const addresses = (text.match(/[\p{L}\p{N}-]\.(?:com|net|org|io|ai|app|co|dev|es|de|fr|it|pt)\b/giu) ?? []).length;
  return (spokenCount(say) * SECONDS_PER_WORD + stops * PAUSE.stop + commas * PAUSE.comma + addresses * PAUSE.address) * (rate > 0 ? rate : 1);
}

/**
 * How much longer a voice takes than guessSeconds counts (notes I11 2: drafts 1.2 to 1.5 s shorter than the made
 * videos). Measured on the real takes of the test copies on 10 Dec 2026: Chris on 86 lines within 0.3 %, Jessica on 8
 * lines 5 % slower ("Then ask Claude in plain English." 3.08 s for a guess of 2.28; the short lines of a slow voice
 * are the furthest off, the kind of line was not: Chris's short lines are as often over as under). A voice not
 * measured is taken as counted.
 */
export const VOICE_PACE = { Jessica: 1.05 };
/** How many lines of a voice's own takes weigh as much as VOICE_PACE in voicePace. */
const PACE_PRIOR_LINES = 4;

/**
 * The rate of `plan`'s voice for the lines with no take yet: VOICE_PACE, moved toward what its takes already on disk
 * (`takes`, `{ [lineId]: take }` as the cut plays them, at PACE) measured against the guess, the more takes the more.
 * Silent stand-ins (a draft's) and takes of lines no longer in the plan are left out.
 */
export function voicePace(plan, takes = {}) {
  const prior = VOICE_PACE[plan?.voice?.name] ?? 1;
  const lines = [...(plan?.hooks ?? []), ...(plan?.beats ?? [])].filter((line) => line?.say);
  let real = 0;
  let guessed = 0;
  let count = 0;
  for (const line of lines) {
    const take = takes?.[line.id];
    if (!take || take.silent || !(num(take.seconds) > 0)) continue;
    real += take.seconds;
    guessed += guessSeconds(line.say) / PACE;
    count += 1;
  }
  if (!count || !(guessed > 0)) return prior;
  const measured = clamp(real / guessed, 0.7, 1.4);
  return Math.round(((prior * PACE_PRIOR_LINES + measured * count) / (PACE_PRIOR_LINES + count)) * 1000) / 1000;
}

/** A voice take as the cut plays it. */
export const paced = (take, pace = PACE) => ({
  ...take,
  seconds: take.seconds / pace,
  words: (take.words ?? []).map((word) => ({ ...word, start: word.start / pace, end: word.end / pace })),
});

/** About how long a shot lasts in the cut, before its take exists (at the pace of `plan`'s voice, VOICE_PACE, when given). */
export function shotSeconds(say, kind = 'footage', plan = null) {
  const { fps } = CANVAS;
  const speech = say ? Math.ceil((guessSeconds(say, plan ? voicePace(plan) : 1) / PACE) * fps) : 0;
  if (kind === 'card') return Math.max(FRAMES.cardMin, FRAMES.lead + speech + FRAMES.cardAfterSpeech) / fps;
  return (FRAMES.lead + speech + (kind === 'presenter' ? FRAMES.tailPresenter : FRAMES.tailShot)) / fps;
}

/** About how long the ad is, with its longest opening. */
export function aboutSeconds(hooks, beats, hookKind = 'presenter') {
  const opening = hooks.reduce((longest, hook) => (words(hook.say).length > words(longest).length ? hook.say : longest), '');
  return Math.round(shotSeconds(opening, hookKind) + beats.reduce((sum, beat) => sum + shotSeconds(beat.say, beat.visual?.kind ?? 'card'), 0));
}

/**
 * What the plan's music bed is billed (sound.mjs musicCostOf): Mureka by the track, Eleven Music by every minute it
 * starts (its 36 s bed is a whole minute, $0.60, not 36 s of the minute price). `prices` is what fal.prices() answers,
 * with fal's own estimate of the request where it was asked for.
 */
export const musicCost = (plan, prices = {}) => musicCostOf(musicModel(plan), plan?.seconds, prices);

/**
 * What the plan costs to make, in USD, from fal's own prices. `have` says
 * which generations already exist (their key), so making it again after a
 * change only counts what changed. `takeSeconds` gives the real length of the
 * takes that exist, `takes` those takes as made (`{ seconds, words }`), which
 * the clips are asked from. `only` names the openings to count (see openings()).
 * An estimate, labelled as one: fal bills what it bills.
 *
 * `items` is every piece still to make, one by one; `hook` says which opening
 * a piece belongs to, or null when every version shares it.
 */
export function estimateCost(plan, { prices = {}, imageCost = 0.07, have = new Set(), takeSeconds = {}, takes = {}, lipsyncKeys = {}, ownVoiceKeys = {}, only = null, cast = [] } = {}) {
  if (isActed(plan)) {
    const films = filmingItems(plan, { prices, have, only });
    return { ...costLines(films), items: films };
  }
  const hookIds = new Set(plan.hooks.map((hook) => hook.id));
  const voicePrice = prices[MODELS.voice]?.price ?? 0.08;
  const items = [];
  for (const job of firstJobs(plan, only)) {
    if (have.has(job.key)) continue;
    // Made on this Mac: a line of the bill at $0, so the owner sees it will be made, and never a reason to open fal.
    if (job.local) items.push({ kind: 'localvoice', hook: hookIds.has(job.id) ? job.id : null, usd: 0, key: job.key });
    else if (job.kind === 'voice') items.push({ kind: 'voice', hook: hookIds.has(job.id) ? job.id : null, usd: (job.input.text.length / 1000) * voicePrice, key: job.key });
    else if (job.kind === 'music') items.push({ kind: 'music', hook: null, usd: musicCost(plan, prices), key: job.key });
    else items.push({ kind: job.kind, hook: null, usd: pictureCost(job.endpoint, { prices, imageCost }), key: job.key });
  }
  // The other photographs of the casting, made with the plan's own when it is not made yet (`cast`: their names and
  // models, from the disk: studio.mjs castDue).
  if (items.some((item) => item.kind === 'still')) for (const other of cast) items.push({ kind: 'still', hook: null, usd: pictureCost(other.endpoint, { prices, imageCost }), key: other.key });
  // `key` names each piece as it would be stored (a stand-in made of its words when the name is not known yet), so
  // what a change adds can be told from what was already due (addedCost).
  if (plan.voice.own) {
    for (const line of spokenLines(plan, only)) {
      if (have.has(ownVoiceKeys[line.id])) continue;
      items.push({ kind: 'ownvoice', hook: hookIds.has(line.id) ? line.id : null, usd: ((takeSeconds[line.id] ?? guessSeconds(line.say)) / 60) * OWN_VOICE.usd_per_minute, key: ownVoiceKeys[line.id] ?? `ownvoice:${line.id}:${line.say}` });
    }
  }
  const model = presenterModel(plan);
  for (const line of presenterLines(plan, only)) {
    if (have.has(lipsyncKeys[line.id])) continue;
    // The take as the clip is asked from it (its words too): the same length the generation asks fal for.
    const seconds = lineSeconds(plan, line, takes[line.id] ?? { seconds: takeSeconds[line.id] ?? guessSeconds(line.say) }, model);
    // Which line the clip is for and how the person is seen in it (on camera, in the window): what a version's price is
    // made of, as the checks name it (check.mjs priceFindings).
    items.push({ kind: 'presenter', hook: hookIds.has(line.id) ? line.id : null, usd: clipCost(model, seconds), seconds, key: lipsyncKeys[line.id] ?? `presenter:${model.id}:${line.id}:${line.say}`, line: line.id, face: faceOf(plan, line, { bare: line.opening ? line.bare : false }) });
  }
  // Two lines with the same words are one piece, made and paid once (studio.mjs asks fal for each piece once): the
  // total counts it once. `items` keep it under each version that needs it, for what each adds by itself.
  const once = items.filter((item, index) => items.findIndex((other) => other.kind === item.kind && other.key === item.key) === index);
  return { ...costLines(once), items };
}

/**
 * A plan the brain changed (task revise-creatives), with what it may not change put back from the plan before it
 * (`before`, both as written on disk). `version` and `takes` are never asked for in a chat and each changes what gets
 * paid (the music model, the takes the owner chose), and `formats` and `modelled_on` record how the plan was started:
 * all four always come back. So do the presenter's model and the owner's own voice: they are chosen in the Presenter
 * fold with their price, and a new model or voice makes every clip or take already paid due again. The presenter's
 * look and frame, whether it sits in the corner or says the close, the voice and the music come back too unless the
 * owner wrote something (`owner`): a change from the second opinion (or a quick reaction) never asks to pay for a new
 * face, voice, clip or bed.
 */
export function keepPaid(next, before, { owner = false, opens = true, model = false } = {}) {
  if (!next || typeof next !== 'object' || !before || typeof before !== 'object') return next;
  const kept = { ...next };
  // A message that does not ask to change how a version opens keeps the way each one opens (notes I6 6: a chat
  // changed h5 from face to split unasked). Its words (the typed question, the small line) are the style's own and
  // stay as the change wrote them, unless the style is put back, when they go back with it. A version added opens as written.
  if (!opens && Array.isArray(kept.hooks) && Array.isArray(before.hooks)) {
    kept.hooks = kept.hooks.map((hook) => {
      const was = before.hooks.find((item) => obj(item).id === obj(hook).id);
      if (!was || !hook || typeof hook !== 'object') return hook;
      const same = { ...hook };
      const restyled = ['format', 'style'].some((name) => JSON.stringify(was[name]) !== JSON.stringify(hook[name]));
      for (const name of restyled ? [...OPENING_LOOK, ...OPENING_WORDS] : OPENING_LOOK) {
        if (was[name] === undefined) delete same[name];
        else same[name] = was[name];
      }
      return same;
    });
  }
  const put = (target, source, name) => {
    if (source[name] === undefined) delete target[name];
    else target[name] = source[name];
  };
  const presenter = (names) => {
    if (!before.presenter || typeof before.presenter !== 'object' || !kept.presenter || typeof kept.presenter !== 'object') return;
    kept.presenter = { ...kept.presenter };
    for (const name of names) put(kept.presenter, before.presenter, name);
  };
  for (const name of ['version', 'takes', 'formats', 'chosen']) put(kept, before, name);
  // The ad the plan follows changes only on the owner's own words asking for another one (asksModel), and only for
  // another ad: a change that drops it, or leaves it without the ad's name, keeps the one before.
  const named = (plan) => str(obj(obj(plan).modelled_on).ad_id, 180);
  if (!model || !named(kept)) put(kept, before, 'modelled_on');
  presenter(['model']);
  if (before.voice && typeof before.voice === 'object' && kept.voice && typeof kept.voice === 'object') {
    kept.voice = { ...kept.voice };
    // The owner's voice, copied on fal or made on this Mac from the sample they picked: theirs to choose, never the chat's.
    for (const name of ['own', 'engine', 'ref']) put(kept.voice, before.voice, name);
  }
  if (!owner) {
    // The window over every shot moved to one or two of them (what the price check asks, notes I10 4) only takes
    // windows away: it stays (review of I10: it was put back over every shot). Turned off with none left, it is put back.
    // Taken off altogether it stays off too (notes I11 4: off unless the owner asks), unless the owner chose it.
    const everywhere = obj(before.presenter).corner === true;
    const narrowed = everywhere && obj(kept.presenter).corner !== true && (!obj(before.chosen).corner || (Array.isArray(kept.beats) && kept.beats.some((beat) => obj(beat).corner === true)));
    presenter(['look', 'frame', 'still', ...(narrowed ? [] : ['corner']), 'close']);
    // Nor a window over a shot that had none (notes I10 4): each is a clip of the person to pay. A shot is the one
    // before it that said the same words (every shot had one under the window over all); taking a window away costs
    // nothing and stays.
    if (Array.isArray(kept.beats)) {
      // Over every shot counts only where it was drawn, the owner's choice (windowEverywhere).
      const drawn = everywhere && obj(before.chosen).corner === true;
      const windowed = new Set((Array.isArray(before.beats) ? before.beats : []).filter((beat) => drawn || obj(beat).corner === true).map((beat) => obj(beat).say));
      kept.beats = kept.beats.map((beat) => {
        if (!beat || typeof beat !== 'object' || beat.corner !== true || windowed.has(beat.say)) return beat;
        const { corner: _, ...rest } = beat;
        return rest;
      });
    }
    if (obj(before.voice).name !== undefined && kept.voice && typeof kept.voice === 'object') kept.voice = { ...kept.voice, name: before.voice.name };
    put(kept, before, 'music');
  } else if (obj(kept.chosen).corner === true && obj(kept.presenter).corner !== true) {
    // The owner's own words took the window off (review of I11): the choice goes with it (tasks.mjs puts it back only
    // when their message was not about the window).
    const { corner: _, ...rest } = kept.chosen;
    if (Object.keys(rest).length) kept.chosen = rest;
    else delete kept.chosen;
  }
  return kept;
}

/** The fields that say how a version opens: its format, its style, what it starts on and what it shows beside the person. */
export const OPENING_LOOK = ['format', 'style', 'with', 'product', 'lead', 'over'];
/** The words a style draws (keepPaid): changed freely, and put back only with the style they belong to. */
export const OPENING_WORDS = ['ask', 'answer', 'kicker', 'before'];

/**
 * Whether the owner's words ask to change how a version opens (its format, its first picture), in the languages the
 * chat is written in: otherwise a change keeps the way every version opens (keepPaid `opens`).
 */
/** Whether the owner's words ask for the ad to follow another ad: its structure, its steps (in the chat's languages). */
export function asksModel(text) {
  const said = String(text ?? '').toLowerCase();
  if (!said.trim()) return false;
  return /\b(follow\w*|structure\w*|model+ed on|step for step|steps of|copy\w*|like (the|that|their) [^.]{0,40}\bad|sigue\w*|seguir|estructura\w*|copia\w*|pasos de|suis|suivre|kopier\w*|folge\w*|struktur\w*|segui\w*|struttura\w*|estrutura\w*)\b/u.test(said);
}

export function asksOpening(text) {
  const said = String(text ?? '').toLowerCase();
  if (!said.trim()) return false;
  return /\b(open(s|ing|ings|er|ers|ed)?(?! source)|format\w*|first (frame|picture|second|shot)|start\w* (on|with)|begin\w*|type[ds]?|typing|card|split|compare|to camera|on camera|face|faceless|talking|presenter|hook\w*|result first|screen first|review first|style|abr\w*|empie\w*|empez\w*|comien\w*|formato\w*|tarjeta|cara|ouvert\w*|commenc\w*|début|anfang|beginn\w*|apertura|inizi\w*)\b/u.test(said);
}

/** Whether the owner's words are about the person's round window (in the chat's languages). */
export function asksWindow(text) {
  return /\b(window|corner|circle|bubble|round|face|presenter|person|on screen|ventana|esquina|c[íi]rculo|burbuja|cara|presentador\w*|persona|fen[êe]tre|coin|visage|fenster|ecke|gesicht|finestra|angolo|volto|janela|canto|rosto)\b/iu.test(String(text ?? ''));
}

/**
 * The owner's choices to put back after a chat change (`choices`, ownerChoices from before it): all of them, but when
 * the owner's own words were about the window, the window over every shot as the change left it (review of I11: taken
 * off at their word, it came back; asked for, it is their choice like the tick). `message` is the owner's (null for a second opinion), `plan` the raw plan after.
 */
export function choicesAfter(choices, message, plan) {
  if (!message || !asksWindow(message)) return choices ?? [];
  // Their words about the window decide it, either way: asked for over every shot, it is theirs (notes I11 4).
  const rest = (choices ?? []).filter((choice) => obj(obj(choice).presenter).corner !== true);
  return obj(obj(plan).presenter).corner === true ? [...rest, { presenter: { corner: true } }] : rest;
}

/**
 * What a change of the plan adds to pay, in USD, version by version (`hook`; the pieces every version shares count as
 * one more): the pieces due afterwards (`after`, estimateCost items) that were not due before (`before`), less the ones
 * due before that the change made unneeded in that same version (a version not made yet, reworded, needs its new pieces
 * instead of its old ones). Never the difference of the two totals: a version turned off would hide the price of a
 * line reworded elsewhere, and a version never pays back less than nothing.
 */
export function addedCost(before = [], after = []) {
  const due = new Set(before.map((item) => item.key));
  const still = new Set(after.map((item) => item.key));
  const groups = new Map();
  const bump = (item, usd) => groups.set(item.hook ?? '', (groups.get(item.hook ?? '') ?? 0) + usd);
  for (const item of after) if (!due.has(item.key)) bump(item, item.usd);
  for (const item of before) if (!still.has(item.key)) bump(item, -item.usd);
  return Math.round([...groups.values()].reduce((sum, usd) => sum + Math.max(0, usd), 0) * 100) / 100;
}

/**
 * What a change adds to pay, piece by piece, in words (notes I10 4): "2 more clips of the person and 1 more voice take",
 * the dearest kind first; null when it adds nothing. Counted as addedCost counts the money, net of the pieces the change
 * made unneeded (review of I10: three clips reworded a little longer read "3 clips of the person" beside $0.05): a kind
 * that only got dearer is "longer", one that got no dearer is not named.
 */
export function addedWhy(before = [], after = []) {
  const due = new Set(before.map((item) => item.key));
  const still = new Set(after.map((item) => item.key));
  const kinds = new Map();
  const bump = (item, count, usd) => {
    const kind = kinds.get(item.kind) ?? { added: 0, count: 0, usd: 0 };
    kinds.set(item.kind, { added: kind.added + Math.max(0, count), count: kind.count + count, usd: kind.usd + usd });
  };
  const seen = new Set();
  for (const item of after) {
    if (due.has(item.key) || seen.has(item.key)) continue;
    seen.add(item.key);
    bump(item, 1, item.usd);
  }
  const gone = new Set();
  for (const item of before) {
    if (still.has(item.key) || gone.has(item.key)) continue;
    gone.add(item.key);
    bump(item, -1, -item.usd);
  }
  const word = (kind, count) => (count === 1 ? PIECE_WORDS[kind]?.[0] : PIECE_WORDS[kind]?.[1]) ?? kind;
  const parts = [...kinds.entries()]
    .filter(([, { usd }]) => usd >= 0.005)
    .sort((one, other) => other[1].usd - one[1].usd)
    .map(([kind, { added, count }]) => (count > 0 ? `${count} more ${word(kind, count)}` : `${added === 1 ? 'a longer' : 'longer'} ${word(kind, added)}`));
  return parts.length ? (parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`) : null;
}

/** Each kind of paid piece as the chat and the checks say it, one and many. */
export const PIECE_WORDS = { still: ['photo of the presenter', 'photos of the presenter'], image: ['generated picture', 'generated pictures'], voice: ['voice take', 'voice takes'], ownvoice: ['take in your voice', 'takes in your voice'], localvoice: ['take in your voice, made on this Mac', 'takes in your voice, made on this Mac'], presenter: ['clip of the person', 'clips of the person'], music: ['music track', 'music tracks'], take: ['scene to film', 'scenes to film'] };

const WINDOW_LABELS = ['Presenter clip in the round window', 'Presenter clips in the round window'];
const COST_LABELS = { still: ['Presenter still', 'Presenter photos, one is kept'], image: ['Generated image', 'Generated images'], voice: ['Voice take', 'Voice takes'], ownvoice: ['Your voice', 'Your voice'], localvoice: ['Your voice, on this Mac', 'Your voice, on this Mac'], presenter: ['Presenter clip', 'Presenter clips'], music: ['Music', 'Music'], take: ['Filming the scene', 'Filming the scenes'] };

/** The pieces to make as the lines of a bill, with their total. */
export function costLines(items) {
  const lines = [];
  // The person's clips in the round window are a line of their own (notes I11 4: $1.13 of one version, unseen in
  // "Presenter clips"): `window` says so to the page.
  const windowed = (item) => item.kind === 'presenter' && item.face === 'corner';
  const push = (mine, [one, many], extra = {}) => {
    if (mine.length) lines.push({ label: mine.length === 1 ? one : many, usd: Math.round(mine.reduce((sum, item) => sum + item.usd, 0) * 1000) / 1000, count: mine.length, ...extra });
  };
  for (const [kind, labels] of Object.entries(COST_LABELS)) {
    // `local`: made on this Mac for nothing, so a make with only these lines opens no fal client (studio.mjs).
    push(items.filter((item) => item.kind === kind && !windowed(item)), labels, kind === 'localvoice' ? { local: true } : {});
    if (kind === 'presenter') push(items.filter(windowed), WINDOW_LABELS, { window: true });
  }
  const seconds = items.reduce((sum, item) => sum + (item.seconds ?? 0), 0);
  return { usd: Math.round(lines.reduce((sum, line) => sum + line.usd, 0) * 100) / 100, lines, presenter_seconds: Math.round(seconds * 10) / 10 };
}

/** The presenter as a version's fingerprint holds it: a window over every shot only when it is drawn (windowEverywhere). */
function shownPresenter(plan) {
  if (!plan.presenter || plan.presenter.corner !== true || windowEverywhere(plan)) return plan.presenter;
  const { corner: _, ...rest } = plan.presenter;
  return rest;
}

/**
 * A fingerprint of one version: everything that changes its video and nothing
 * else. Changing the words of another opening, or leaving one out, does not
 * change it, so the videos already made stay made. `seen` is what its camera
 * read outside the plan (cameraInputs): a cut made before the recordings were
 * read, or with another ffmpeg, is due again once they are.
 */
export function versionKey(plan, hookId, seen = null, scenes = null) {
  const hook = plan.hooks.find((item) => item.id === hookId);
  if (!hook) return null;
  // A filmed scene has a fingerprint of its own (script.mjs): `seen` is then what its cut takes from outside the plan.
  if (isActed(plan)) return filmKey(plan, hookId, seen);
  const lines = new Set([hook.id, ...plan.beats.map((beat) => beat.id)]);
  // A version nobody presents does not change with the presenter.
  const faced = versionShots(plan, hook).some((shot) => faceOf(plan, shot, { bare: Boolean(hook.visual) }));
  const takes = Object.fromEntries(Object.entries(plan.takes ?? {}).filter(([key]) => (key.includes(':') ? lines.has(key.slice(key.indexOf(':') + 1)) : faced || key !== 'still')));
  // An opening said to the camera shows its words as they are said, never its `show`: that is not in its picture.
  const toCamera = !hook.visual && !hook.lead_visual && faceOf(plan, versionShots(plan, hook)[0]) === 'full';
  // An opening's look and its fields, the recording it shows and the direction of its person (stage I2): written only
  // when present, so a version made before them keeps its fingerprint.
  // The direction of the person counts only where it reaches a clip: a model that takes it, on a line the person says.
  const directed = faced && DIRECTED.has(presenterModel(plan)?.id);
  const filmed = directed ? new Set(presenterLines(plan, [hook.id]).map((line) => line.id)) : new Set();
  const styled = Object.fromEntries(['style', 'ask', 'answer', 'kicker', 'with', 'before', 'product', 'band_visual', 'band_show', 'scene', ...(filmed.has(hook.id) ? ['motion'] : [])].filter((name) => hook[name] !== undefined).map((name) => [name, hook[name]]));
  // A shot's own window counts only where this version shows it and the presenter's window over every shot does not
  // already (review of I10: a version said over the recording, or a shot with no line, changed with it all the same).
  const bare = Boolean(hook.visual);
  const beats = plan.beats.map((beat) => {
    const moved = beat.motion && !filmed.has(beat.id);
    const windowed = beat.corner && (!faced || windowEverywhere(plan) || faceOf(plan, beat, { bare }) !== 'corner');
    if (!moved && !windowed) return beat;
    const { motion, corner, ...rest } = beat;
    return { ...rest, ...(moved ? {} : motion !== undefined ? { motion } : {}), ...(windowed ? {} : corner !== undefined ? { corner } : {}) };
  });
  // A scene is given the opening's `show` (and the figure in it) to draw, even when it is said to the camera.
  // A typed opening whose answer sinks once it pops (stage I4a): another picture than the one cut before it.
  const written = { say: hook.say, ...(toCamera && !hook.scene ? {} : { show: hook.show }), ...(hook.key ? { key: hook.key } : {}), ...styled, ...(hook.style === 'typed' ? { answer_moves: 1 } : {}) };
  const own = hook.visual
    ? { hook: { ...written, visual: hook.visual }, hook_visual: null }
    : { hook: { ...written, ...(hook.lead_visual ? { lead: hook.lead_visual, ...(hook.lead_show ? { lead_show: hook.lead_show } : {}) } : {}) }, hook_visual: plan.hook_visual };
  // v 2: the look of 9 Dec 2026. The field colour and the AI line are drawn on every frame. v 3: the camera moves
  // through every recording, with its highlighter, and a recording never plays slower than it was recorded.
  // A closing said to the camera is filmed for its whole shot since stage I2 (lineSeconds): another clip, another picture.
  const close = faced && plan.presenter?.close && plan.beats.some((beat) => saysClose(plan, beat)) ? { close_clip: 'whole' } : {};
  // v 4: the sound of stage I3, one mix every time (the bed ducked under the lines, effects at the cuts and marks), with
  // the bed of the plan's music model and the effects switch. v 5: the look of stage I6 (a box lands with its word, the
  // result's figure is true from frame 0, a quote's first line is there at once, the shot an opening led with does not
  // draw its label again, small text is framed to LEGIBLE.good). v 6: the look of stage I7 (the readable window and
  // the safe area down to y 1480, the close view framed on the line it reads at READING size, the glass blurred with
  // the letters, a compare struck on its words). v 7: stage I8 (a typed question whole in half a second, a compare's
  // line whole from frame 0, a small word never alone in a caption, a quote's first line on its card's first frame, a
  // wide view no smaller than half the reading size). v 8: stage I9 (a key word's box comes in whole with its word, the
  // shot right after an opening opens near its close view, glass from its first frame). v 9: stage I11 (the proof card
  // sinks to its end, a date kept whole in captions, the person's window inside the safe area and steady between two
  // shots, the post named on a question's answer, light glass where no figure is lit).
  // The scenes it shows (notes I5 3): what their folders hold and what draws them (sceneInputs), only when it names one,
  // so a version with no scene keeps its fingerprint whatever is in the scenes folder.
  const drawn = scenesOf(plan, hook.id).length ? { scenes: scenes ?? { files: null, renderer: null } } : {};
  // The owner's voice made on this Mac, from the sample it copies: only when chosen, so every other version keeps its fingerprint.
  const local = localVoice(plan) ? { local_voice: plan.voice.ref } : {};
  return jobKey('version', { v: 9, sound: soundOf(plan), ...close, ...own, beats, voice: plan.voice.name, ...(plan.voice.own ? { own_voice: plan.presenter?.clip ?? null } : {}), ...local, language: plan.language, ...(labelsOf(plan.language) !== LABELS.en ? { labels: 2 } : {}), presenter: faced ? shownPresenter(plan) : null, music: plan.music, takes, look: plan.look ?? null, notice: aiNotice(plan, hook.id), ...(seen ? { seen } : {}), ...drawn });
}

/**
 * The money fal was paid, as it was paid (notes I7 8): a list that only grows, so a new make, a failed one or a new
 * plan never makes it disappear. Each entry is one piece paid for: `usd` (kept to a ten-thousandth of a dollar: a voice
 * take is under a cent), `kind`, `make` (when the make it was paid in started) and `versions` (the ones that make was
 * for, sharing it). `ledgerAdd` answers a new ledger with the entry added; `ledgerTotals`, what it adds up to in all,
 * per version and per make.
 */
export function ledgerAdd(ledger, { usd, kind = null, make = null, versions = [], at = null } = {}) {
  const entries = Array.isArray(ledger?.entries) ? ledger.entries : [];
  if (!Number.isFinite(usd) || usd <= 0) return { entries };
  return { entries: [...entries, { at, make, kind, usd: cents4(usd), versions: [...new Set(versions)] }] };
}

export function ledgerTotals(ledger) {
  const entries = Array.isArray(ledger?.entries) ? ledger.entries.filter((entry) => Number.isFinite(entry?.usd)) : [];
  const versions = {};
  const makes = {};
  let total = 0;
  for (const entry of entries) {
    total += entry.usd;
    if (entry.make) makes[entry.make] = (makes[entry.make] ?? 0) + entry.usd;
    const shared = Array.isArray(entry.versions) && entry.versions.length ? entry.versions : null;
    for (const id of shared ?? []) versions[id] = (versions[id] ?? 0) + entry.usd / shared.length;
  }
  const tidy = (record) => Object.fromEntries(Object.entries(record).map(([key, value]) => [key, cents4(value)]));
  return { total_usd: cents4(total), versions: tidy(versions), makes: tidy(makes) };
}

/**
 * The ledger of a workspace paid in before the ledger existed: each make's spend from its run (`runs`, the records of
 * runs.mjs; a make that paid nothing adds nothing) and each look kept (`looks`, watch.mjs records). Shared by no version:
 * a run does not say which versions it made.
 */
export function seededLedger({ runs = [], looks = [] } = {}) {
  let ledger = { entries: [] };
  for (const run of runs) {
    if (run?.task !== 'make-creatives') continue;
    ledger = ledgerAdd(ledger, { usd: run.spend_usd, kind: 'make, before the ledger', make: run.started_at ?? null, at: run.finished_at ?? run.started_at ?? null });
  }
  for (const look of looks) ledger = ledgerAdd(ledger, { usd: look?.usd, kind: 'look', at: look?.watched_at ?? null, versions: look?.hook ? [look.hook] : [] });
  return ledger;
}

/**
 * The versions a piece paid in a make is charged to: the one whose line it says (`line`, an opening's take or clip) when
 * that version is made, else every version made (a shared shot, the music); none for the presenter's photo alone.
 */
export const paidVersions = (line, only, piece = false) => (piece ? [] : only.includes(line) ? [line] : [...only]);

/** Dollars to a ten-thousandth: what fal charges for a short take does not round to nothing. */
export const cents4 = (usd) => Math.round(usd * 1e4) / 1e4;

/** The scenes a version names, in the order its shots show them, each once (notes I5). */
export function scenesOf(plan, hookId) {
  const hook = plan?.hooks?.find((item) => item.id === hookId);
  if (!hook) return [];
  return [...new Set([hook.scene, ...plan.beats.map((beat) => beat.scene)].filter(Boolean))];
}

/**
 * What a version's scenes are drawn from, as versionKey takes it: the fingerprint of each scene's folder by name
 * (`hashOf(id)`, scenes.mjs sceneHash) and the renderer that draws them (`renderer`, null when there is none: then
 * every scene shot is drawn the usual way, and installing it makes the version due). `ocr`: whether this ffmpeg reads
 * text, since what a scene's frames are read to say decides whether it is used. Null for a version with none.
 */
export function sceneInputs(plan, hookId, { hashOf, renderer = null, ocr = false }) {
  const ids = scenesOf(plan, hookId);
  if (!ids.length) return null;
  return { files: Object.fromEntries(ids.map((id) => [id, hashOf(id)])), renderer: renderer ?? null, ocr: Boolean(ocr) };
}

/** What a version's sound is made of besides its lines: whether its effects play, and which model made its bed. */
export const soundOf = (plan) => ({ effects: plan?.sound?.effects !== false, music: plan?.music ? musicModel(plan).id : null });

/**
 * The rules that find marks in a recording (a planned mark snapped to its ink, a result's figure read): what they
 * found is kept beside the pieces under this number, and a version that showed one is cut again when it changes.
 */
export const FINDER = 1;

/**
 * What the camera of a version reads outside its plan (HOUSE: all that changes the picture is in the fingerprint): for
 * each recording it shows, the reading of the footage (the letters of its range, which frame it; light or dark, which
 * draws the highlighter), and whether this ffmpeg reads text, where the version looks for a result's figure. With the
 * rules that find marks, when it has one to find. Null when it reads nothing: a version with no recording, or whose
 * recordings have no reading and no mark, keeps the plan's fingerprint alone.
 */
export function cameraInputs(plan, hookId, { footage = [], ocr = false } = {}) {
  const hook = plan?.hooks?.find((item) => item.id === hookId);
  if (!hook) return null;
  const result = resultShot(plan);
  const shown = [
    ...(hook.visual ? [{ visual: hook.visual }] : []),
    ...(hook.lead_visual ? [{ visual: hook.lead_visual, show: hook.lead_show ?? null }] : []),
    ...(hook.band_visual ? [{ visual: hook.band_visual, show: hook.band_show ?? null }] : []),
    ...plan.beats.map((beat) => ({ visual: beat.visual, show: beat.role === 'result' || result?.id === beat.id ? beat.show : null })),
  ].filter(({ visual }) => visual?.kind === 'footage' && footage.some((file) => file.name === visual.file));
  const read = [];
  let finds = false;
  let marks = false;
  for (const { visual, show } of shown) {
    const file = footage.find((item) => item.name === visual.file);
    if (file.screen) read.push({ file: file.name, letters: file.kind === 'video' ? lettersOf(file, visual) : lettersOf(file), light: Boolean(file.screen.light) });
    if (visual.mark) marks = true;
    else if (figureIn(show)) finds = true;
  }
  if (!read.length && !finds && !marks) return null;
  // ffmpeg's ocr reads the language of every line a recording shot frames (readingView keeps other languages out), so
  // whether it was there is part of the picture of any version with a recording shot (notes I7 5).
  const framed = shown.some(({ visual }) => footage.find((item) => item.name === visual.file)?.kind === 'video');
  return { read, ...(finds || marks ? { finder: FINDER } : {}), ...(finds || framed ? { ocr: Boolean(ocr) } : {}) };
}

// ------------------------------------------------------------- the review

/**
 * What would make the planned ad sell better, for the owner to read before paying. It never stops a plan.
 * Each entry says what is weak and why it matters (`text`), and gives one way out: `wish`, a sentence for
 * the planner when the plan has to be written again, or `patch`, a change the page makes by itself
 * (`action` is the name of that button).
 *
 * `checks` are the findings of the checks before paying (check.mjs checkPlan and checkLayout), each listed with its
 * one-line fix for the planner; one this review already makes in its own words is not listed twice. `proofs`: the proof
 * on file a stranger would believe, best first (rankProof), or null when there are no business facts yet.
 */
export function reviewPlan(plan, { checks = [], proofs = null } = {}) {
  const advice = reviewed(plan, { proofs });
  const said = new Set(advice.map((item) => item.id));
  for (const finding of Array.isArray(checks) ? checks : []) {
    if (!finding?.what || said.has(finding.id)) continue;
    const id = `check-${finding.id}${finding.shot ? `-${finding.shot}` : ''}`;
    if (advice.some((item) => item.id === id && item.text === finding.what)) continue;
    // What to do, said with where (the finding's opening words: "Opening 2", "Shot 3", "The caption"), so a list of
    // them sent to Claude in one message still says which line each is about.
    const film = isActed(plan) && plan.hooks.length > 1 ? plan.hooks.find((hook) => hook.id === finding.shot) : null;
    const where = film ? `In “${film.name ?? film.id}”` : /^(?:(?:Openings?|Versions?) [\d, and]+|Shot \d+(?: \(second view\))?|The caption)(?=\s|,|:)/.exec(finding.what ?? '')?.[0];
    const wish = finding.fix ? (where ? `${where}: ${finding.fix.charAt(0).toLowerCase()}${finding.fix.slice(1)}` : finding.fix) : '';
    advice.push({ id: advice.some((item) => item.id === id) ? `${id}-${advice.length}` : id, text: finding.what, wish, level: finding.level === 'fail' ? 'fail' : 'warn' });
  }
  return advice;
}

function reviewed(plan, { proofs = null } = {}) {
  const advice = [];
  const made = openings(plan);
  const versions = made.length ? made : plan.hooks;
  if (!versions.length || !plan.beats.length) return advice;
  const first = versions.reduce((longest, hook) => (words(hook.say).length > words(longest.say).length ? hook : longest), versions[0]);
  const opening = shotSeconds(first.say, plan.hook_visual?.kind ?? 'presenter');
  let at = opening;
  const starts = plan.beats.map((beat) => {
    const start = at;
    at += shotSeconds(beat.say, beat.visual?.kind ?? 'card');
    return start;
  });
  const total = at;

  if (!plan.beats.some((beat) => beat.role)) {
    advice.push({ id: 'unchecked', text: 'This plan was written before OpenAdStudio planned for what makes an ad sell: the result in the first seconds, one promise, and proof from outside your business. Plan it again to get that.', wish: '' });
  } else {
    const result = plan.beats.findIndex((beat) => beat.role === 'result');
    if (result < 0) advice.push({ id: 'no-result', text: 'No shot shows the result the opening promises. The viewer hears a claim and never sees it.', wish: 'Show the result on screen, right after the opening.' });
    else if (starts[result] > 8.5) advice.push({ id: 'late-result', text: `The result first shows at second ${Math.round(starts[result])}. Most viewers decide in the first 8: show it right after the opening.`, wish: 'Show the result right after the opening, inside the first 8 seconds.' });
    const setup = plan.beats.filter((beat) => beat.role === 'setup').length;
    if (setup > 1) advice.push({ id: 'setup', text: `${setup} shots only set things up. A viewer who has not decided yet does not care how it is installed.`, wish: 'Keep at most one short shot of setting up, and never right after the opening.' });
    else if (plan.beats[0].role === 'setup') advice.push({ id: 'setup', text: 'The first shot after the opening sets things up. That is where the viewer decides to stay: show what they get.', wish: 'Never put a shot of setting up right after the opening.' });
    // Proof (notes I9 4): `proofs`, the entries a stranger would believe, best first (rankProof), or null with no business
    // facts. With one on file, an ad without a proof shot is told which to quote; with none, the owner where to add one.
    const quoted = plan.beats.filter((beat) => beat.visual?.kind === 'proof');
    const proved = plan.beats.some((beat) => beat.role === 'proof' || beat.visual?.kind === 'proof');
    // Only a quote about what the ad shows proves it (notes I10 5): one about another feature is never suggested.
    const best = Array.isArray(proofs) ? proofs.find((entry) => !entry.off_topic && !quoted.some((beat) => quotesEntry(beat.visual, entry))) : null;
    const offTopic = Array.isArray(proofs) && proofs.length > 0 && proofs.every((entry) => entry.off_topic);
    const said = (entry) => `“${entry.quote}” ${entry.cite}${entry.date ? `, ${entry.date}` : ''}`;
    if (Array.isArray(proofs) && !proofs.length) {
      // What the ads prove with instead, as the plan has it: never a sentence the plan does not bear out.
      const instead = quoted.length ? 'Their quote is not one a stranger would believe as it stands.' : proved ? 'Their proof is a real figure instead.' : 'Nothing in these ads comes from outside your business.';
      advice.push({ id: 'no-proof', text: `No review by a named customer is on file. ${instead} A real review, with who wrote it and where, would make them stronger: add it on the Business page, under Quotes from customers, then plan again.`, wish: '', action: 'Add a quote', go: 'business', open: 'biz-quotes' });
    } else if (!proved && offTopic) {
      advice.push({ id: 'no-proof', text: 'Nothing in the ad comes from outside your business, and no review on file is about what it shows. A review of another feature proves nothing the viewer just saw: the real figure on the recording is the proof.', wish: 'Prove it with the figure the recording shows, and say in needs what review to collect about this.' });
    } else if (!proved) {
      advice.push(best
        ? { id: 'no-proof', text: `Nothing in the ad comes from outside your business, though a review is on file: ${said(best)}. One short shot of it makes the rest believable.`, wish: `Add one short shot of proof quoting “${best.quote}” word for word, by ${best.author}${proofPlace(best.item.source_url) ? `, with where it was published (${proofPlace(best.item.source_url)})` : ''}.` }
        : { id: 'no-proof', text: 'Nothing in the ad comes from outside your business. One real review, or a number of users, makes the rest believable.', wish: 'Add one shot of proof: a real review or a figure from the business facts, with its source.' });
    } else if (best && best.rank === 0 && quoted.some((beat) => ownSite(plan, beat.visual))) {
      // A named review on the business's own page is proof; one on a site it does not run is believed more.
      advice.push({ id: 'own-proof', text: `The proof was published on your own site, and a review on a site you do not run is on file: ${said(best)}. A stranger believes that one more.`, wish: `Quote “${best.quote}” by ${best.author} instead, with where it was published (${proofPlace(best.item.source_url)}).` });
    }
  }
  const wordy = versions.filter((hook) => words(hook.say).length > 10).length;
  if (wordy) advice.push({ id: 'long-opening', text: `${wordy === 1 ? 'One opening is' : `${wordy} openings are`} longer than 10 words. An opening has about three seconds.`, wish: 'Keep every opening to 10 words or fewer.' });

  // A face saying a name nobody knows is what a stranger scrolls past; the result is what stops them.
  const shown = resultShot(plan);
  if (plan.presenter && plan.hook_visual?.kind === 'presenter' && shown && versions.some((hook) => !hook.visual && !hook.lead && !hook.style)) {
    advice.push({ id: 'face-first', text: 'The ad opens on a face. A stranger gives it two seconds, and what stops them is the result: show your recording first, then the presenter.', patch: { lead: shown.id }, action: 'Open on the result' });
  }

  if (plan.presenter) {
    const shots = [{ id: first.id, say: first.say, visual: plan.hook_visual, seconds: opening }, ...plan.beats.map((beat, index) => ({ ...beat, seconds: shotSeconds(beat.say, beat.visual?.kind ?? 'card') }))];
    const faced = shots.filter((shot) => faceOf(plan, shot)).reduce((sum, shot) => sum + shot.seconds, 0);
    if (!windowEverywhere(plan) && faced / total < 0.35) {
      // The window over every shot pays a clip a line (notes I11 4: $1.13 for one version): one short shot is asked for.
      advice.push({ id: 'face', text: `The presenter is on screen for ${Math.round(faced)} of ${Math.round(total)} seconds. After that the ad is a voice over a screen, and it reads as a tutorial.`, wish: 'Put the presenter in the round window on the one short shot where a face adds something, the result, and say what it costs.' });
    }
    const last = plan.beats[plan.beats.length - 1];
    if (!plan.presenter.close && last.visual?.kind === 'card' && last.say) {
      advice.push({ id: 'close', text: 'The offer is read over a still card. Said to the camera, it is a person asking.', patch: { presenter: { close: true } }, action: 'Have the presenter say it' });
    }
  }
  return advice;
}

/** The host of an address or of a name like `example.com`, without `www.`, or null. */
const hostOf = (text) => {
  const found = /(?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,})/i.exec(String(text ?? ''));
  return found ? found[1].toLowerCase().replace(/^www\./, '') : null;
};

// A quotation in a proof's text: straight, curly or angled marks around it.
const QUOTED = /"([^"]+)"|“([^”]+)”|«([^»]+)»/u;
// A month and year, or a year, as a page publishes the date of a review ("Sep 2026", "March 2025").
const DATED = /\b(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(?:\d{1,2},\s+)?\d{4}|\d{4}-\d{2}(?:-\d{2})?)\b/i;
// Words that describe a source instead of naming a person or a company: "A competitor's founder wrote", "n8n community
// answer", "a user". A proof by one of them is unnamed. Read on the name alone, before its title ("Jane Doe, Founder at
// Acme" is named; review of I9), and an article only before a lower-case word ("The Content Lab", "A. Smith" are names).
const UNNAMED_LEAD = /^(?:(?:a|an|the|one|some|this|that|our|their|its)\s+\p{Ll}|(?:users?|customers?|someone|anonymous|verified)\b)/iu;
const UNNAMED_WORD = /\b(?:wrote|writes|says|said|concedes?|answer\w*|comment\w*|reply|community|thread|founder|vendor|competitor|review(?:er|s)?)\b/i;
const nameOf = (author) => String(author).split(/,|\s\(|\s+at\s+|\s[—–-]\s/u)[0].trim();
const unnamed = (author) => {
  const name = nameOf(author);
  // The lead's article is read as written ("The Content Lab"), the rest of the test without case.
  const lead = /^(?:a|an|the|one|some|this|that|our|their|its)\s/i.test(name) ? /^\S+\s+\p{Ll}/u.test(name) : UNNAMED_LEAD.test(name);
  return !name || lead || UNNAMED_WORD.test(name);
};

/**
 * The parts of a proof entry (notes I9 4 and 10): `quote`, the words in quotation marks; `author` as published; `date`.
 * An entry written before I9 holds all three in `text` ("\"it was working within 5 minutes.\" OSCAR, Sep 2026"): the
 * author is read after the quote, or before it ("Kit Rivers, creator-developer: \"...\""), up to a comma or a colon.
 * `named` is false for an author that only describes a source ("A competitor's founder (Brightpost) wrote").
 */
export function proofParts(item) {
  const text = String(item?.text ?? '').trim();
  const found = QUOTED.exec(text);
  const quote = (item?.author ? (found ? found.slice(1).find(Boolean) : text.replace(/^["“«]|["”»]$/gu, '')) : found?.slice(1).find(Boolean))?.trim() || null;
  let author = String(item?.author ?? '').trim() || null;
  if (!author && found) {
    const after = text.slice(found.index + found[0].length).replace(/^[\s,.;:—–-]+/u, '');
    const before = text.slice(0, found.index).trim();
    const pick = (part) => part.split(/[,:(]|\s[—–-]\s/u)[0].trim();
    // A review starts on its quote and names its author after it; a case study names its customer first.
    author = (before ? pick(before) : '') || (after && !/^(?:and|or|who|which|on|in|at|from|via)\b/i.test(after) ? pick(after) : '') || null;
  }
  const date = String(item?.date ?? '').trim() || DATED.exec(found ? text.slice(found.index + found[0].length) : text)?.[0] || null;
  // A quote that speaks of its customer in the third person ("He built the clipping tool") is the business's own words.
  const narrated = /^(?:he|she|they|his|her|their)\b/i.test(quote ?? '');
  const named = Boolean(author) && /\p{L}/u.test(author) && nameOf(author).split(/\s+/).length <= 6 && !unnamed(author) && !narrated;
  return { quote, author, date, named, narrated };
}

const onHost = (host, site) => host === site || host.endsWith(`.${site}`) || site.endsWith(`.${host}`);

/**
 * Where a proof was published: its own `where` when it is one of PROOF_WHERE, else read from its address against the
 * business's (`sites`) and its competitors' (`rivals`, addresses). An entry of business.json written before I9 has no
 * `where`. A link to the business's own site is its own, whatever the entry says; one with no link is the owner's word
 * (`owner`, a quote they gave: they vouch it was published elsewhere) or unknown, taken as the business's own.
 */
export function proofWhere(item, { sites = [], rivals = [] } = {}) {
  const host = hostOf(item?.source_url);
  const own = sites.map(hostOf).filter(Boolean);
  const theirs = rivals.map(hostOf).filter(Boolean);
  if (host && own.some((site) => onHost(host, site))) return 'business-site';
  if (host && theirs.some((site) => onHost(host, site))) return 'competitor';
  if (PROOF_WHERE.includes(item?.where)) return item.where;
  // A partner's page about the integration says nothing a customer said (review of I9: "n8n.io/integrations").
  if (host && /^https?:\/\/[^/]+\/(?:[^?#]*\/)?(?:integrations?|partners?|apps|marketplace)(?:\/|$)/i.test(String(item.source_url))) return 'partner';
  if (!host) return item?.owner ? 'independent' : 'business-site';
  return 'independent';
}

// A quote that boasts reach (views, impressions, followers) says the product brings them: truth.md forbids it for a
// product about social media, and TikTok rejects it (review of I9: "8.5 million impressions a month" came second).
const REACH = /(?<![\p{L}\p{N}])(?:views?|impressions?|followers?|reach|likes|subscribers?|viral|went\s+viral|vistas|visualizaciones|impresiones|seguidores|alcance|suscriptores|vues|abonn[ée]s|aufrufe|impressionen|follower|abonnenten|visualiza[çc][õo]es|seguidores|visualizzazioni|follower)(?![\p{L}\p{N}])/iu;

/** Whether a quote boasts reach: views, impressions, followers, likes, in the languages of the ads. */
export const claimsReach = (text) => REACH.test(String(text ?? ''));

// A brand's name as its competitors list writes it, as a whole word: "Later" the brand, not "we post later" (a name
// written all in lower case, "n8n", is matched in any case).
const mentions = (text, name) => {
  const plainName = String(name).trim();
  const flags = plainName === plainName.toLowerCase() ? 'iu' : 'u';
  return new RegExp(`(^|[^\\p{L}\\p{N}])${plainName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, flags).test(String(text ?? ''));
};

/**
 * Why an entry of business.json is no proof a stranger would believe, in a few words for a finding, or null when it is
 * (notes I9 4; the one place rankProof and the check's `not-proof` read it from, so their reasons agree).
 */
export function proofRefusal(item, { sites = [], rivals = [], rivalNames = [], names = [] } = {}) {
  const where = proofWhere(item, { sites, rivals });
  if (item?.type === 'logo' || where === 'partner') return 'it is a partner’s page about the integration';
  if (where === 'competitor') return 'it is a competitor’s page';
  if (!['review', 'case'].includes(item?.type)) return `it is ${item?.type === 'award' ? 'an award' : item?.type === 'number' ? 'a figure' : 'an entry'}, not a customer’s words`;
  const { quote, author, named, narrated } = proofParts(item);
  if (!quote) return 'it holds no quotation, word for word';
  if (narrated) return 'it tells of the customer in the business’s words';
  if (!named) return 'it names nobody who said it';
  const own = names.some((name) => {
    const joined = String(name ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
    return joined.length >= 2 && String(author).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') === joined;
  });
  if (own) return `${author} is the business itself`;
  if (rivalNames.some((name) => String(name ?? '').trim().length >= 3 && mentions(item.text, name))) return 'it names another product, so the ad would be about that one';
  if (claimsReach(quote)) return 'it boasts views or reach, which an ad for this product may not promise';
  return null;
}

/**
 * The proof a stranger would believe, best first (notes I9 4): a quote by a named person or company, in this order:
 * on a site the business does not run (a review site, an app store, a forum), a named customer's case study, a named
 * review on the business's own page. Not proof (proofRefusal): an unnamed quote, the business's own words (`names`), a
 * partner's page about the integration, a competitor's page, a quote that names a competitor (`rivalNames`: the ad
 * would be about them), and one that boasts reach. Each answers `{ item, quote, author, date, where, rank, cite }`,
 * `cite` who and where as a card says it ("OSCAR, on upload-post.com/reviews"; the name alone for a quote the owner
 * gave with no page). Within a rank, a quote that fills a card (6 to 24 words) comes first.
 */
export function rankProof(proof, options = {}) {
  const ranked = [];
  // What the ad is about (adTopic), when it is known: within a rank, the quote that shares most of its words comes first
  // (notes I10 5: a quote about uploading to TikTok proved an ad about reading Instagram numbers).
  const topic = options.topic instanceof Set && options.topic.size >= PROOF_TOPIC ? options.topic : null;
  (Array.isArray(proof) ? proof : []).forEach((item, index) => {
    if (proofRefusal(item, options)) return;
    const { quote, author, date } = proofParts(item);
    const where = proofWhere(item, options);
    const rank = where === 'independent' ? 0 : item.type === 'case' ? 1 : 2;
    const fits = words(quote).length >= 6 && words(quote).length <= 24 ? 0 : 1;
    const place = proofPlace(item.source_url);
    const about = topic ? sharedTerms(quote, topic, options.names).length : null;
    // A quote is shown as published, so between two of a rank the one without slips reads better (notes I10 5).
    const rough = roughness(quote);
    ranked.push({ item, quote, author, date, where, rank, fits, index, rough, cite: place ? `${author}, on ${place}` : author, ...(topic ? { about, off_topic: offTopic(quote, topic, options.names) } : {}) });
  });
  // Within a rank: one about something else last, then as before the one that fits a card, then the clean one, then
  // the one that shares most of the ad's words (review of I10: topic and slips had come before the fit to the card).
  const off = (entry) => (entry.off_topic ? 1 : 0);
  return ranked.sort((a, b) => a.rank - b.rank || off(a) - off(b) || a.fits - b.fits || a.rough - b.rough || (b.about ?? 0) - (a.about ?? 0) || a.index - b.index).map(({ fits, index, rough, ...rest }) => rest);
}

/** How many terms an ad needs before a quote is judged against them: a few words say too little of what it is about. */
export const PROOF_TOPIC = 6;

// Names people write with a capital, and slips a reader sees at once, to tell a clean quote from a rough one.
const BRANDS = /(?<![\p{L}\p{N}.\/@#-])(?:tiktok|instagram|youtube|facebook|linkedin|google|twitter|pinterest|reddit|threads|claude|chatgpt)(?![\p{L}\p{N}.\/-])/u;
const SLIPS = /(?<![\p{L}])(?:alot|recieve\w*|definately|seperat\w*|wich|thier|untill|realy|verry|teh|dont|doesnt|cant|wont|isnt|its so|recommend (?:use|using|to use)|so much easy|more easy|very easy to used)(?![\p{L}])/iu;

/**
 * The slips in a quote a stranger would notice (notes I10 5: "I recommend use upload-post.com for upload to tiktok it's
 * so easy"): a sentence started in lower case, a brand in lower case, a lone "i", a word said twice, a known misspelling,
 * no closing stop. 0 is clean. The quote is never corrected (it is real): this only orders entries of one rank.
 */
export function roughness(quote) {
  const text = String(quote ?? '').trim();
  if (!text) return 0;
  return [
    /^\p{Ll}/u.test(text),
    BRANDS.test(text),
    // A lone "i", not "i.e." nor a handle.
    /(?<![\p{L}@.])i(?![\p{L}'’.])/u.test(text),
    /(?<![\p{L}])(\p{L}{2,})\s+\1(?![\p{L}])/iu.test(text),
    SLIPS.test(text),
    !/[.!?…”"')]$/.test(text),
  ].filter(Boolean).length;
}

// Words too common to say what a quote or an ad is about (notes I10 5), in the languages of the ads.
const COMMON_WORDS = new Set(
  ('the and for you your yours with that this these those from are was were its has have had can could will would all one two any our their them they '
    + 'just now get got gets use used uses using make made makes very really easy easier simple great good best better love like likes work works worked '
    + 'recommend highly also more most than then there here what which when how who why not but out into about need needs every each time way thing things '
    + 'lot lots much many some well still even only own new first last day days week weeks month months year years com www http https net org app '
    + 'tool tools service product platform people someone everything nothing something right know want wants see sees seen look help helps found find '
    + 'did does doing done ask asks asked within minute minutes second seconds hour hours thank thanks took take takes went goes '
    + 'el la los las una uno con para por que del como más muy pero sus tus mis est des les une avec pour pas sur der die das und mit ist ein eine '
    + 'non per che il lo gli de en es se al le un').split(/\s+/)
);

/**
 * A word cut to its stem, so "reels" and "reel", "reads" and "read", "publishing" and "publish" are one term; a final
 * "e" goes too, so "save", "saves" and "saved", "schedule" and "scheduling" meet (review of I10).
 */
function stemOf(word) {
  const cut = suffixOf(word);
  return cut.length > 3 && cut.endsWith('e') && !cut.endsWith('ee') ? cut.slice(0, -1) : cut;
}

function suffixOf(word) {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2);
  if (word.length > 4 && /(?:ch|sh|x|ss|z)es$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

/**
 * The terms that say what a text is about (notes I10 5): its words of three letters or more, lower case and stemmed,
 * without the common ones and the words of `names` (the business's own name is in every quote about it).
 */
export function topicTerms(text, names = []) {
  const split = (value) => String(value ?? '').toLowerCase().replace(/['’]s\b/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const own = new Set((Array.isArray(names) ? names : [names]).flatMap(split).map(stemOf));
  return new Set(split(text).filter((word) => word.length >= 3 && !/^\d+$/.test(word) && !COMMON_WORDS.has(word)).map(stemOf).filter((word) => !own.has(word) && !COMMON_STEMS.has(word)));
}

const COMMON_STEMS = new Set([...COMMON_WORDS].flatMap((word) => [word, stemOf(word)]));

// Platforms and products a quote may name: one the ad never names says the quote is about another use.
const PLATFORM_TERMS = new Set(['tiktok', 'instagram', 'youtube', 'facebook', 'linkedin', 'pinterest', 'reddit', 'thread', 'twitter', 'bluesky', 'snapchat', 'whatsapp', 'telegram', 'discord', 'shopify', 'wordpress', 'notion', 'zapier', 'airtable', 'canva', 'capcut']);

/**
 * Whether a quote is about something else than the ad (notes I10 5): it shares no term with what the ad is about, and
 * says enough of its own to tell: it names a platform the ad never names, or three terms of its own. A short quote of
 * common words ("it was working within 5 minutes.") says too little to be called off the topic (review of I10).
 */
export function offTopic(quote, topic, names = []) {
  const terms = topicTerms(quote, names);
  if ([...terms].some((term) => topic.has(term))) return false;
  return [...terms].some((term) => PLATFORM_TERMS.has(term)) || terms.size >= 3;
}

/** The terms of `text` that are in `topic` (a set from topicTerms or adTopic). */
export function sharedTerms(text, topic, names = []) {
  return [...topicTerms(text, names)].filter((term) => topic.has(term));
}

/**
 * What an ad is about (notes I10 5): the terms of what its openings promise and of the shots that show the product
 * (every shot but the proof and the close), without the business's name and the product the close names.
 */
export function adTopic(plan, names = []) {
  return topicTerms(adText(plan), names);
}

function adText(plan) {
  if (isActed(plan)) return filmWords({ ...plan, hooks: plan.hooks.filter((hook) => !hook.off), caption: null }).filter((one) => one.kind !== 'end').map((one) => one.text).join(' ');
  const hooks = (plan?.hooks ?? []).filter((hook) => hook && !hook.off);
  const shots = (plan?.beats ?? []).filter((beat) => beat && !['proof', 'offer'].includes(beat.role) && !['proof', 'card'].includes(beat.visual?.kind));
  return [...hooks.flatMap((hook) => [hook.say, hook.show, hook.ask, hook.answer, hook.kicker]), ...shots.flatMap((beat) => [beat.say, beat.show, beat.key])].filter((part) => typeof part === 'string').join(' ');
}

/** The ad's terms (adTopic) as its own words say them, for a finding: "claude", never the stem "claud". */
export function adTopicWords(plan, names = [], most = 4) {
  const topic = adTopic(plan, names);
  const shown = new Map();
  for (const word of adText(plan).toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    const stem = word ? stemOf(word) : '';
    if (topic.has(stem) && !shown.has(stem)) shown.set(stem, word);
  }
  return [...shown.values()].slice(0, most);
}

/**
 * The competitors a proof may not come from or name (notes I9 4): the direct and indirect ones the owner has not
 * discarded. An aspirational one ("n8n", "Make") is a platform the product works with, named in real reviews.
 */
export function proofRivals(competitors = []) {
  const kept = (Array.isArray(competitors) ? competitors : []).filter((item) => item && typeof item === 'object' && item.status !== 'discarded' && item.type !== 'aspirational');
  return { rivals: kept.map((item) => item.url).filter(Boolean), rivalNames: kept.map((item) => item.name).filter(Boolean) };
}

/** The proof of `business` a stranger would believe for `plan`, best first (rankProof), read as checkPlan and the page read it. */
export function believableProof(plan, business, competitors = [], { sites = [] } = {}) {
  if (!business) return null;
  return rankProof(business.proof, proofOptions(plan, business, competitors, { sites }));
}

/** What rankProof and proofRefusal read for `plan`: the business's sites and names, its competitors and what the ad is about. */
export function proofOptions(plan, business, competitors = [], { sites = [] } = {}) {
  const names = [business?.name, ...(plan?.beats ?? []).map((beat) => (beat.visual?.kind === 'card' ? beat.visual.title : null))].filter(Boolean);
  // What the ad is about, so the quote closest to it comes first in its rank (notes I10 5).
  return { sites: [plan?.landing_url, ...sites].filter(Boolean), ...proofRivals(competitors), names, topic: adTopic(plan, names) };
}

/** A page's address as a card names it: its host and its first folder ("upload-post.com/reviews"), or null. */
export function proofPlace(url) {
  const host = hostOf(url);
  if (!host) return null;
  const folder = /^https?:\/\/[^/]+\/([^/?#]+)/i.exec(String(url))?.[1];
  return folder ? `${host}/${folder}` : host;
}

/** Whether a shot of proof quotes this entry: the words of one are in the other, as copied. */
export function quotesEntry(visual, entry) {
  const flat = (text) => String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const shown = flat(visual?.quote);
  const theirs = flat(entry?.quote ?? entry?.item?.text);
  return Boolean(shown) && Boolean(theirs) && (theirs.includes(shown) || shown.includes(theirs));
}

/** Whether a proof says it was published on the business's own site (the address the ad sends people to). */
export function ownSite(plan, proof) {
  const own = hostOf(plan.landing_url);
  if (!own) return false;
  return [proof.source, proof.by].some((text) => {
    const host = hostOf(text);
    return Boolean(host) && (host === own || host.endsWith(`.${own}`) || own.endsWith(`.${host}`));
  });
}

/** The shot whose recording shows the result: the first one the plan calls a result, or the last recording before the closing. */
export const resultShot = (plan) => resultShotOf(plan.beats);

function resultShotOf(beats) {
  const recorded = beats.filter((beat) => beat.visual?.kind === 'footage');
  return recorded.find((beat) => beat.role === 'result') ?? recorded[recorded.length - 1] ?? null;
}

// ------------------------------------------------------- the owner's changes

/** The fields of an opening's style as the plan file keeps them, and the direction of its person. */
const STYLE_FIELDS = ['style', 'ask', 'answer', 'kicker', 'with', 'before'];
const OPENING_FIELDS = [...STYLE_FIELDS, 'motion', 'scene', 'format'];
const pick = (item, names) => Object.fromEntries(names.filter((name) => item[name] !== undefined).map((name) => [name, structuredClone(item[name])]));

/**
 * How a new opening starts, copied from the plan's own openings: the choice most of them share (on the result, or a
 * style with the fields that do not depend on the line: the answer, the small line, the shot beside the person, the old
 * way), the first opening's on a tie. A line of its own (what is typed, the direction of the person) is not copied.
 */
function usualOpening(hooks) {
  const choices = hooks.map((hook) => (hook.style ? { style: hook.style, ...pick(hook, ['answer', 'kicker', 'with', 'before']) } : hook.lead ? { lead: hook.lead } : {}));
  const counted = new Map();
  for (const choice of choices) {
    const name = JSON.stringify(choice);
    counted.set(name, (counted.get(name) ?? 0) + 1);
  }
  let best = null;
  for (const [name, count] of counted) if (!best || count > best.count) best = { name, count };
  return best ? JSON.parse(best.name) : {};
}

const text = (value, max, what) => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') throw new UserError(`${what} has to be text.`);
  const clean = value.replace(/\s+/g, ' ').trim();
  if (clean.length > max) throw new UserError(`${what} is too long: keep it under ${max} characters.`);
  return clean || null;
};

/**
 * The owner's change to a plan, applied to the plan as it is on file; returns
 * the new file. One change at a time, each named by its key:
 *
 *   hook      { id, say, show, key } changes an opening; without `id` it adds one; { id, remove: true } takes it out;
 *             { id, off: true | false } leaves it out of the test or brings it back;
 *             `over: 'b3'` has it said over the recording of that shot, with no presenter; `over: null` undoes that
 *   only      'h2' leaves out every opening but that one; `all: true` brings them all back
 *   beat      { id: 'b2', say, show, key, card: { title, line, url }, proof: { quote, by, source, stars, figure, label } }
 *             changes a shot after the opening; `key` is the phrase of its line set in boxes (null: the first figure)
 *   look      { field: 'lime' | '#2563EB' } the colour of the ad: one of FIELDS, or the business's own
 *   disclose  false drops the line that says what is made with AI, where nothing generated is shown; true puts it back
 *   voice     'Liam'; `own_voice: true | false` turns every take into the owner's voice, from their clip;
 *             `local_voice: { ref: 'ref…' } | false` has every line said by the owner's voice made on this Mac, copied
 *             from that sample of their speech (localvoice.mjs), in place of the voice model and of `own_voice`
 *   music     { on: false } | { on: true } | { prompt: '…' } | { model: 'mureka' | 'elevenlabs' | null } (null: the usual one)
 *   sound     { effects: false | true } switches the sound effects off or back on
 *   presenter { look: '…' } | { photo: 'own…' } | { clip: 'clip…' } | { generated: true } goes back to the described one;
 *             { model: 'sync-2-pro' } | { corner: true | false } | { close: true | false }
 *   retake    'still' | 'music' | 'voice:h1' | 'clip:h1' asks for that piece again; `undo` takes one asking back
 *
 * Nothing is generated here: a change only makes pieces due, and the page says what they cost.
 */
export function editPlan(raw, patch, footage = []) {
  const read = normalizePlan(raw, footage);
  if (!read || !patch || typeof patch !== 'object') throw new UserError('There is no plan to change.');
  const { plan } = read;
  if (isActed(plan)) return editFilms(raw, patch);
  const next = structuredClone(raw);
  // The openings get their names written down, so taking one out never renames the others.
  next.hooks = plan.hooks.map((hook) => ({ id: hook.id, say: hook.say, show: hook.show, ...(hook.key ? { key: hook.key } : {}), ...(hook.off ? { off: true } : {}), ...(hook.over ? { over: hook.over } : {}), ...(hook.lead ? { lead: hook.lead } : {}), ...pick(hook, OPENING_FIELDS) }));
  const styleOf = (value) => {
    if (value === null) return null;
    if (!STYLES.includes(value)) throw new UserError(`The style is one of ${STYLES.join(', ')}.`);
    return value;
  };
  /** The fields of an opening's style the patch sends, checked and cut as the panel says; only those of its style. */
  const fieldsOf = (opening, sent) => {
    // A question shown whole from the first frame is shorter than one typed (LOOK.ask.max).
    const fields = { ask: [opening.style === 'ask' ? LOOK.ask.max : 70, 'The question'], answer: [28, 'The answer'], kicker: [28, 'The small line above'] };
    const mine = { typed: ['ask', 'answer', 'kicker'], ask: ['ask', 'answer', 'kicker'], card: ['kicker'], split: ['with'], compare: ['before'] }[opening.style] ?? [];
    // A field sent empty is taken out whatever the style: a panel that clears a look sends all of them as null.
    for (const name of [...Object.keys(fields), 'with', 'before']) {
      if (name in sent && sent[name] === null && !mine.includes(name)) delete opening[name];
    }
    for (const name of Object.keys(fields)) {
      if (!(name in sent) || (sent[name] === null && !mine.includes(name))) continue;
      if (!mine.includes(name)) throw new UserError('That field is not part of this opening’s style.');
      const value = text(sent[name], ...fields[name]);
      if (value) opening[name] = value;
      else delete opening[name];
    }
    if ('with' in sent && !(sent.with === null && !mine.includes('with'))) {
      if (!mine.includes('with')) throw new UserError('That field is not part of this opening’s style.');
      const shot = overOf(sent.with);
      if (shot) opening.with = shot;
      else delete opening.with;
    }
    if ('before' in sent && !(sent.before === null && !mine.includes('before'))) {
      if (!mine.includes('before')) throw new UserError('That field is not part of this opening’s style.');
      if (sent.before !== null && !Array.isArray(sent.before)) throw new UserError('What the viewer does today is a list of lines.');
      const lines = (sent.before ?? []).map((line) => text(line, 32, 'A line of the old way')).filter(Boolean);
      if (lines.length > 3) throw new UserError('Keep the old way to three lines.');
      if (lines.length) opening.before = lines;
      else delete opening.before;
    }
  };
  /** The key phrase the owner typed for a line: it must be in the line. */
  const keyText = (value, say) => {
    const key = text(value, KEY_MAX, 'The key words');
    if (key && !keyWords(say, key).length) throw new UserError('The key words have to be words of the line, in its order.');
    return key;
  };
  // `over` names the shot whose recording an opening is said over; null gives the opening back to the plan's own picture.
  const overOf = (value) => {
    if (value === null) return null;
    if (plan.beats.find((beat) => beat.id === value)?.visual?.kind !== 'footage') throw new UserError('That shot has no recording to show.');
    return value;
  };
  const left = () => next.hooks.filter((hook) => !hook.off).length;
  // Words sent back unchanged keep their stored spelling, spaces and all: a voice take is keyed on them as written.
  const same = (sent, stored) => typeof stored === 'string' && String(sent ?? '').replace(/\s+/g, ' ').trim() === stored.replace(/\s+/g, ' ').trim();

  if (patch.hook && typeof patch.hook === 'object') {
    const { id = null, remove = false, off } = patch.hook;
    const index = id ? next.hooks.findIndex((hook) => hook.id === id) : -1;
    if (index < 0 && (id || remove || typeof off === 'boolean')) throw new UserError('That version is not in the plan any more.');
    if (remove) {
      next.hooks.splice(index, 1);
      if (!left()) throw new UserError('An ad needs at least one opening.');
    } else if (typeof off === 'boolean') {
      if (off) next.hooks[index].off = true;
      else delete next.hooks[index].off;
      if (!left()) throw new UserError('Keep at least one version.');
    } else {
      // An opening that is there already keeps what the patch leaves out.
      const stored = index >= 0 ? next.hooks[index] : null;
      const sent = stored && !('say' in patch.hook) ? stored.say : text(patch.hook.say, 240, 'The opening');
      const say = stored && same(sent, stored.say) ? stored.say : sent;
      if (!say) throw new UserError('Write what the opening says.');
      const show = stored && !('show' in patch.hook) ? stored.show : text(patch.hook.show, 64, 'The headline');
      const over = 'over' in patch.hook ? overOf(patch.hook.over) : undefined;
      // `lead` names the shot whose recording the opening starts on, before the presenter; an opening has one or the other.
      const lead = 'lead' in patch.hook ? overOf(patch.hook.lead) : undefined;
      if (over && lead) throw new UserError('An opening starts on the recording or is said over it, not both.');
      // How it looks (SPEC 2.1) and the fields of that look; null gives it back to the plan's own way of opening.
      const style = 'style' in patch.hook ? styleOf(patch.hook.style) : undefined;
      if (style && (over || lead)) throw new UserError('An opening has one look: choose the style, or the recording it starts on.');
      const target = index >= 0 ? next.hooks[index] : null;
      // A new version opens the way the plan usually does (code-map 15.1, defect 4): on the result, or in its style.
      const opening = target ?? { ...usualOpening(next.hooks), id: null };
      Object.assign(opening, { say, show });
      if (over) {
        opening.over = over;
        delete opening.lead;
      } else if (over === null) delete opening.over;
      if (lead) {
        opening.lead = lead;
        delete opening.over;
      } else if (lead === null) delete opening.lead;
      if (over || lead || style === null) for (const name of STYLE_FIELDS) delete opening[name];
      if (style) {
        // Another look keeps no field of the one before.
        if (opening.style !== style) for (const name of STYLE_FIELDS) delete opening[name];
        opening.style = style;
        delete opening.over;
        delete opening.lead;
      }
      fieldsOf(opening, patch.hook);
      // A new version given no style of its own takes the usual one only when it can be built from its own words: a
      // card needs a headline to show. Otherwise it opens as the plan does without a style.
      if (!target && style === undefined && opening.style === 'card' && !opening.show) for (const name of STYLE_FIELDS) delete opening[name];
      if (opening.style === 'card' && !opening.show) throw new UserError('A card opening shows its words: write them first.');
      if (opening.style === 'compare' && !opening.before?.length) throw new UserError('Write what the viewer does today, a line or three.');
      if (opening.style === 'split' && !plan.presenter) throw new UserError('A split opening shows the presenter: add one first.');
      if (opening.style === 'split' && !resultShot(plan) && !opening.with) throw new UserError('A split opening shows a recording beside the presenter, and no shot has one.');
      if (opening.style === 'ask' && !answerFigure(resultShot(plan)?.show) && !opening.answer) throw new UserError('A question and its answer needs the answer: write it, or add a shot of the result with its figure.');
      // A key the owner did not touch stays while the new words still say it; a card's is in the words it shows.
      const keyed = opening.style === 'card' && opening.show ? opening.show : say;
      const key = 'key' in patch.hook ? keyText(patch.hook.key, keyed) : keyOf(target?.key, keyed);
      if (key) opening.key = key;
      else delete opening.key;
      if ('motion' in patch.hook) {
        const motion = text(patch.hook.motion, 400, 'The direction of the presenter');
        if (motion) opening.motion = motion;
        else delete opening.motion;
      }
      if (!target) {
        if (next.hooks.length >= MAX_OPENINGS) throw new UserError(`An ad has at most ${MAX_OPENINGS} versions. Take one out first.`);
        let number = 1;
        while (next.hooks.some((hook) => hook.id === `h${number}`)) number += 1;
        opening.id = `h${number}`;
        next.hooks.push(opening);
      }
    }
  }
  if (typeof patch.only === 'string') {
    if (!next.hooks.some((hook) => hook.id === patch.only)) throw new UserError('That version is not in the plan any more.');
    for (const hook of next.hooks) {
      if (hook.id === patch.only) delete hook.off;
      else hook.off = true;
    }
  }
  if (patch.all === true) for (const hook of next.hooks) delete hook.off;
  // Every opening the presenter says starts on the result (or on the presenter again, with null).
  if ('lead' in patch) {
    const lead = overOf(patch.lead);
    for (const hook of next.hooks) {
      if (hook.over || hook.style) continue;
      if (lead) hook.lead = lead;
      else delete hook.lead;
    }
  }

  if (patch.beat && typeof patch.beat === 'object') {
    const index = /^b\d{1,2}$/.test(patch.beat.id ?? '') ? Number(patch.beat.id.slice(1)) - 1 : -1;
    const beat = Array.isArray(next.beats) ? next.beats[index] : null;
    if (!beat || typeof beat !== 'object' || !plan.beats.some((item) => item.id === patch.beat.id)) throw new UserError('That shot is not in the plan any more.');
    const card = beat.visual?.kind === 'card';
    if ('say' in patch.beat) {
      const sent = text(patch.beat.say, 320, 'The line');
      const say = same(sent, beat.say) ? beat.say : sent;
      if (!say && !card) throw new UserError('Write what is said over this shot.');
      beat.say = say;
    }
    if ('show' in patch.beat) beat.show = text(patch.beat.show, 48, 'The title');
    if ('motion' in patch.beat) {
      // The direction of the person saying the close (SPEC 2.4): only the last shot, a card, is said to the camera.
      if (!card || index !== next.beats.length - 1) throw new UserError('Only the closing said to the camera takes a direction for the presenter.');
      const motion = text(patch.beat.motion, 400, 'The direction of the presenter');
      if (motion) beat.motion = motion;
      else delete beat.motion;
    }
    if ('key' in patch.beat) {
      const key = keyText(patch.beat.key, beat.say);
      if (key) beat.key = key;
      else delete beat.key;
    } else if ('say' in patch.beat && !keyOf(beat.key, beat.say)) delete beat.key;
    if (card && patch.beat.card && typeof patch.beat.card === 'object') {
      beat.visual = { ...beat.visual, title: text(patch.beat.card.title, 40, 'The name on the card'), line: text(patch.beat.card.line, 70, 'The line on the card'), url: text(patch.beat.card.url, 60, 'The address on the card') };
    }
    if (patch.beat.proof && typeof patch.beat.proof === 'object') {
      if (beat.visual?.kind !== 'proof') throw new UserError('That shot is not a shot of proof.');
      const proof = { ...beat.visual };
      const fields = { quote: [160, 'The quote'], by: [70, 'Who said it'], source: [70, 'Where it was published'], figure: [16, 'The figure'], label: [48, 'What the figure counts'] };
      for (const [key, [max, what]] of Object.entries(fields)) {
        if (!(key in patch.beat.proof)) continue;
        const value = text(patch.beat.proof[key], max, what);
        if (value) proof[key] = value;
        else delete proof[key];
      }
      if ('stars' in patch.beat.proof) {
        const stars = patch.beat.proof.stars;
        if (stars === null) delete proof.stars;
        else if (Number.isInteger(stars) && stars >= 1 && stars <= 5) proof.stars = stars;
        else throw new UserError('Stars go from 1 to 5.');
      }
      if (!proof.quote && !proof.figure) throw new UserError('A proof needs a quote or a figure.');
      beat.visual = proof;
    }
  }
  if (patch.look && typeof patch.look === 'object' && 'field' in patch.look) {
    const field = fieldName(patch.look.field);
    if (!field) throw new UserError(`The colour is one of ${Object.keys(FIELDS).join(', ')}, or your own as #RRGGBB (a grey cannot be it).`);
    if (field === LOOK.field) delete next.look;
    else next.look = { ...obj(next.look), field };
  }
  if (typeof patch.disclose === 'boolean') {
    if (patch.disclose) delete next.disclose;
    else next.disclose = false;
  }

  if ('voice' in patch) {
    if (!VOICES.includes(patch.voice)) throw new UserError('That voice is not one OpenAdStudio has.');
    next.voice = { ...obj(next.voice), name: patch.voice };
  }
  if (patch.music && typeof patch.music === 'object') {
    const music = next.music && typeof next.music === 'object' ? { ...next.music } : {};
    if (typeof patch.music.on === 'boolean') {
      if (patch.music.on) delete music.off;
      else music.off = true;
    }
    if ('prompt' in patch.music) {
      const prompt = text(patch.music.prompt, 400, 'The description of the music');
      if (!prompt) throw new UserError('Describe the music, or switch it off.');
      // The bed the plan came with stays on offer after another one is chosen.
      if (typeof music.prompt === 'string' && music.planned === undefined) music.planned = music.prompt;
      music.prompt = prompt;
      delete music.off;
    }
    if ('model' in patch.music) {
      // The usual model for this plan is not written down (normalizePlan): a plan back on it keeps its fingerprint.
      const usual = usualMusicModel(plan);
      const model = patch.music.model === null ? usual : MUSIC_MODELS.find((item) => item.id === patch.music.model);
      if (!model) throw new UserError(`The music model is one of ${MUSIC_MODELS.map((item) => item.id).join(', ')}.`);
      if (model.id === usual.id) delete music.model;
      else music.model = model.id;
    }
    next.music = music;
  }
  if (patch.sound && typeof patch.sound === 'object' && typeof patch.sound.effects === 'boolean') {
    if (patch.sound.effects) delete next.sound;
    else next.sound = { effects: false };
  }
  if (patch.presenter && typeof patch.presenter === 'object') {
    const presenter = { ...obj(next.presenter) };
    if ('look' in patch.presenter) {
      const look = text(patch.presenter.look, 1800, 'The description of the presenter');
      if (!look) throw new UserError('Describe the presenter.');
      presenter.look = look;
      delete presenter.photo;
    }
    if ('photo' in patch.presenter) {
      if (patch.presenter.photo === null) {
        if (!presenter.look) throw new UserError('This plan has no description of a presenter to go back to. Describe one first.');
        delete presenter.photo;
      } else if (OWN_PHOTO.test(patch.presenter.photo ?? '')) {
        presenter.photo = patch.presenter.photo;
        delete presenter.clip;
      } else throw new UserError('That photo cannot be used.');
    }
    if ('clip' in patch.presenter) {
      if (!OWN_CLIP.test(patch.presenter.clip ?? '')) throw new UserError('That clip cannot be used.');
      presenter.clip = patch.presenter.clip;
      delete presenter.photo;
    }
    if (patch.presenter.generated === true) {
      if (!presenter.look) throw new UserError('This plan has no description of a presenter to go back to. Describe one first.');
      delete presenter.photo;
      delete presenter.clip;
    }
    // A face made before, chosen again (studio.mjs facesOf): its description, its framing and which asking it was, so
    // its photograph on disk is the one the plan names and nothing is paid for it.
    if (patch.presenter.face && typeof patch.presenter.face === 'object') {
      const face = patch.presenter.face;
      const look = text(face.look, 1800, 'The description of the presenter');
      if (!look) throw new UserError('That face cannot be used.');
      presenter.look = look;
      if (face.frame === 'waist') presenter.frame = 'waist';
      else delete presenter.frame;
      if (stillName(face.still)) presenter.still = face.still;
      else delete presenter.still;
      delete presenter.photo;
      delete presenter.clip;
      const takes = { ...obj(next.takes) };
      if (Number.isInteger(face.take) && face.take > 0 && face.take <= 99) takes.still = face.take;
      else delete takes.still;
      next.takes = takes;
      // A woman is not given a man's voice, nor a man a woman's: the voice follows the face (voiceFor).
      const voice = voiceFor(next.voice, look);
      if (voice) next.voice = { ...obj(next.voice), name: voice, why: 'It fits the presenter that was kept.' };
    }
    if ('model' in patch.presenter) {
      const from = presenter.clip ? 'clip' : 'photo';
      if (!PRESENTER_MODELS.some((model) => model.id === patch.presenter.model && model.from === from)) throw new UserError('That model cannot film this presenter.');
      presenter.model = patch.presenter.model;
    }
    for (const key of ['corner', 'close']) {
      if (typeof patch.presenter[key] !== 'boolean') continue;
      if (patch.presenter[key]) presenter[key] = true;
      else delete presenter[key];
    }
    // The window over every shot is the owner's choice only when they make it here (normalizePlan `chosen`).
    if (typeof patch.presenter.corner === 'boolean') {
      const { corner: _, ...rest } = obj(next.chosen);
      next.chosen = patch.presenter.corner ? { ...rest, corner: true } : rest;
      if (!Object.keys(next.chosen).length) delete next.chosen;
    }
    if (!presenter.look && !presenter.photo && !presenter.clip) throw new UserError('This plan has no presenter. Add a clip or a photo of you, or describe one.');
    next.presenter = presenter;
    // The owner's voice comes from their clip: without the clip there is none.
    if (!presenter.clip && next.voice && typeof next.voice === 'object') delete next.voice.own;
  }
  if (typeof patch.own_voice === 'boolean') {
    if (patch.own_voice && !OWN_CLIP.test(obj(next.presenter).clip ?? '')) throw new UserError('Add a clip of you first: your voice is taken from it.');
    next.voice = { ...obj(next.voice) };
    if (patch.own_voice) {
      next.voice.own = true;
      // One copy of the owner's voice at a time: fal's, or the one made on this Mac.
      delete next.voice.engine;
      delete next.voice.ref;
    } else delete next.voice.own;
  }
  if ('local_voice' in patch) {
    next.voice = { ...obj(next.voice) };
    if (patch.local_voice === false || patch.local_voice === null) {
      delete next.voice.engine;
      delete next.voice.ref;
    } else {
      const ref = obj(patch.local_voice).ref;
      if (!REF_KEY.test(ref ?? '')) throw new UserError('Pick a sample of your voice first.');
      if (localLanguageProblem(plan.language)) throw new UserError(localLanguageProblem(plan.language));
      Object.assign(next.voice, { engine: 'local', ref });
      delete next.voice.own;
    }
  }

  for (const [key, step] of [[patch.retake, 1], [patch.undo, -1]]) {
    if (key === undefined) continue;
    const line = typeof key === 'string' && key.includes(':') ? key.slice(key.indexOf(':') + 1) : null;
    const known = typeof key === 'string' && TAKE_KEY.test(key) && (!line || [...next.hooks.map((hook) => hook.id), ...plan.beats.map((beat) => beat.id)].includes(line));
    if (!known) throw new UserError('That piece is not in the plan.');
    const takes = { ...obj(next.takes) };
    const now = Math.min(99, Math.max(0, (Number.isInteger(takes[key]) ? takes[key] : 0) + step));
    if (now) takes[key] = now;
    else delete takes[key];
    next.takes = takes;
  }
  return next;
}

// ---------------------------------------------------------------- timings

/** Words with their times, from the per-character alignment the voice model returns. */
export function wordTimes(timestamps) {
  const chars = [];
  const starts = [];
  const ends = [];
  for (const chunk of Array.isArray(timestamps) ? timestamps : []) {
    if (!Array.isArray(chunk?.characters)) continue;
    chars.push(...chunk.characters);
    starts.push(...(chunk.character_start_times_seconds ?? []));
    ends.push(...(chunk.character_end_times_seconds ?? []));
  }
  const out = [];
  let current = null;
  chars.forEach((char, index) => {
    if (/\s/.test(char)) {
      current = null;
      return;
    }
    const start = num(starts[index]);
    const end = num(ends[index]);
    if (start === null || end === null) return;
    if (!current) {
      current = { text: '', start, end };
      out.push(current);
    }
    current.text += char;
    current.end = Math.max(current.end, end);
  });
  return out;
}

/** When a take has no alignment, its words are spread evenly over its length. Better than no captions. */
export function evenWords(say, seconds) {
  const all = words(say);
  const weight = all.map((word) => word.length + 2);
  const total = weight.reduce((sum, value) => sum + value, 0) || 1;
  let at = 0;
  return all.map((text, index) => {
    const start = at;
    at += (weight[index] / total) * seconds;
    return { text, start, end: at - 0.04 };
  });
}

/** A word as the forced aligner names it: its letters, digits and apostrophes only ("Upload-Post," is "UploadPost"). */
const alignedForm = (word) => [...String(word).normalize('NFC')].filter((char) => /[\p{L}\p{N}']/u.test(char)).join('').toLowerCase();

/**
 * The words of a local take as the cut times them, from what the forced aligner heard (`spans`, `{ text, start, end }`
 * in seconds, one per word it kept): each word of `say` as written, punctuation and all, the way wordTimes gives the
 * voice model's. A mark said as no word ("—") sits where the word before it ends. Null when the spans do not fit the
 * line (another count of words, other words, times that run backwards or past the take, or nothing heard): the take
 * is then timed with evenWords.
 */
export function alignedWords(say, spans, seconds) {
  if (!Array.isArray(spans) || !spans.length || !(seconds > 0)) return null;
  const written = words(say);
  const kept = written.filter((word) => alignedForm(word));
  if (kept.length !== spans.length) return null;
  let last = 0;
  for (const [index, span] of spans.entries()) {
    const start = num(span?.start);
    const end = num(span?.end);
    if (start === null || end === null || start < 0 || end < start || start < last - 0.05 || end > seconds + 0.25) return null;
    if (alignedForm(span.text) !== alignedForm(kept[index])) return null;
    last = Math.max(last, start);
  }
  // A take the aligner placed in one moment (every word at the same time) was not heard.
  if (spans.at(-1).end - spans[0].start < Math.min(0.3, seconds / 4)) return null;
  const out = [];
  let at = 0;
  for (const word of written) {
    if (!alignedForm(word)) {
      const end = out.length ? out[out.length - 1].end : num(spans[0].start);
      out.push({ text: word, start: end, end });
      continue;
    }
    const span = spans[at];
    at += 1;
    out.push({ text: word, start: Math.round(span.start * 1000) / 1000, end: Math.round(Math.min(span.end, seconds) * 1000) / 1000 });
  }
  return out;
}

const FRAMES = { lead: 3, tailPresenter: 6, tailShot: 4, cardMin: 66, cardAfterSpeech: 26, closeTail: 16, proofMin: 60 };

/**
 * The cut of one version: its shots in order, each with a whole number of
 * frames, the moment its voice take starts, and its words on the video's own
 * clock. `takes[id]` is `{ seconds, words }` for every spoken line.
 */
export function buildTimeline(plan, hookId, takes) {
  const hook = plan.hooks.find((item) => item.id === hookId);
  if (!hook) throw new Error(`Unknown opening ${hookId}`);
  const shots = [{ id: hook.id, say: hook.say, show: hook.show, key: hook.key ?? null, visual: openingVisual(plan, hook), hook: true, lead: hook.lead_visual ?? null, leadShow: hook.lead_show ?? null, ...(hook.style ? { style: hook.style } : {}), ...(hook.scene ? { scene: hook.scene } : {}) }, ...plan.beats.map((beat) => ({ ...beat, hook: false }))];
  const { fps } = CANVAS;
  // A version whose opening is said over the recording is made with no presenter anywhere.
  const bare = Boolean(hook.visual);
  let frame = 0;
  const segments = [];
  for (const shot of shots) {
    const take = shot.say ? takes[shot.id] : null;
    if (shot.say && !take) throw new Error(`No voice take for ${shot.id}`);
    const spoken = take ? Math.max(0.2, take.words.length ? take.words[take.words.length - 1].end + 0.06 : take.seconds) : 0;
    const speech = Math.ceil(spoken * fps);
    // An opening of stage I2 is a kind of its own: its own picture (renderSegment), never a presenter's full screen.
    const kind = shot.visual?.kind ?? 'card';
    const face = faceOf(plan, shot, { bare });
    let frames = FRAMES.lead + speech + (face === 'full' || face === 'split' ? FRAMES.tailPresenter : FRAMES.tailShot);
    // A closing said to the camera ends a moment after its last word, long enough to read the address.
    if (kind === 'card') frames = face === 'full' ? FRAMES.lead + speech + FRAMES.closeTail : Math.max(FRAMES.cardMin, FRAMES.lead + speech + FRAMES.cardAfterSpeech);
    if (kind === 'proof') frames = Math.max(FRAMES.proofMin, frames);
    const start = frame / fps;
    const voiceAt = start + FRAMES.lead / fps;
    const lead = leadFrames(frames, fps);
    segments.push({
      id: shot.id,
      kind,
      face,
      hook: shot.hook,
      // An opening said over a recording plays it at its own speed, whatever the length of its take (OVER_SPEED).
      visual: shot.hook && bare ? ownSpeed(shot.visual, frames / fps) : shot.visual,
      // The recording the opening starts on, and for how long: never more than half of the line, at its own speed.
      ...(shot.lead && face === 'full' ? { lead: { visual: ownSpeed(shot.lead, lead / fps), frames: lead, ...(shot.leadShow ? { show: shot.leadShow } : {}) } } : {}),
      show: shot.show ?? null,
      // The shot the opening led with, its words already set large over its recording: its label is not drawn again
      // (notes I6 11: the same figure twice in the first nine seconds). Its figure is still marked on the recording.
      ...(!shot.hook && segments[0]?.lead?.show && hook.lead === shot.id && shot.show === segments[0].lead.show ? { label: false } : {}),
      // The result shown on its recording: the highlighter lights its figure there, so a label saying the same figure
      // above it is the same number twice at once (notes I7 4, "41 SAVES, 18 SHARES" over the lit line).
      // A count ("41 saves", "1,922 views"), not a step number ("Step 1").
      ...(!shot.hook && shot.visual?.kind === 'footage' && resultShot(plan)?.id === shot.id && /\d[\d,.]*[%+kKmM]?\s+\p{L}/u.test(shot.show ?? '') ? { label: false } : {}),
      say: shot.say ?? null,
      key: shot.key ?? null,
      start,
      frames,
      seconds: frames / fps,
      end: (frame + frames) / fps,
      voice_at: take ? voiceAt : null,
      // The scene the planner composed for it (notes I5), tried when the shot is cut; null: drawn the usual way.
      scene: shot.scene ?? null,
      spoken,
      words: take ? take.words.map((word) => ({ text: word.text, start: voiceAt + word.start, end: voiceAt + word.end })) : [],
    });
    // An opening of stage I2: what it shows and when (openParts).
    if (shot.hook && hook.style) segments[0].open = openParts(hook, segments[0], plan);
    frame += frames;
  }
  // The colour of the ad and the line that says what is made with AI are drawn on every frame of it.
  return { hook: hook.id, fps, frames: frame, seconds: frame / fps, segments, field: fieldOf(plan), notice: aiNotice(plan, hook.id), language: plan.language ?? 'en' };
}

// ------------------------------------------------------------ the openings

/** The bare words of a text, for matching what is written against what is said. */
const bareWords = (value) => words(cleanText(value ?? '')).map(bare).filter(Boolean);

/**
 * When each letter of a typed question appears (seconds into the shot): its first word is there on frame 0, so the
 * opening carries its promise from its first frame (LOOK 8); then about LOOK.typed.perSecond letters a second, a space
 * faster, the whole typing squeezed into `most` seconds when it would take longer. `[{ at, count }]`, `count` the
 * characters shown from `at` on.
 */
export function typingOf(text, most) {
  const all = [...cleanText(text)];
  // A first word too long to be one (an address, or a language written without spaces) is typed too: only its first
  // letters are there on frame 0.
  const space = all.indexOf(' ');
  const first = space >= 0 && space <= 12 ? space : Math.min(all.length, 3);
  const steps = [{ at: 0, count: first }];
  let at = 0;
  const gaps = all.slice(first).map((char) => (char === ' ' ? LOOK.typed.space : 1 / LOOK.typed.perSecond));
  const natural = gaps.reduce((sum, gap) => sum + gap, 0);
  const k = natural > most ? Math.max(0, most) / natural : 1;
  for (const [index, gap] of gaps.entries()) {
    at += gap * k;
    steps.push({ at: Math.round(at * 1000) / 1000, count: first + index + 1 });
  }
  return steps;
}

/**
 * The words of a card opening (its `show`) as they slam in on the voice: each at the moment the voice says it, when it
 * does, the others spread between their neighbours and up to the last word said; the first on frame 0, the last a
 * second before the shot ends at the latest, so it is read. A card is often a paraphrase of the line, so the voice
 * only times the words: none waits more than LOOK.headline.gap after the one before (LOOK 8, nothing still for over a
 * second in the first three), and the last ones never land all at once. `said`: the shot's words on its own clock.
 */
/**
 * When each old way of a compare opening is struck (notes I7 7): as the voice says it (the end of the first of its
 * words the line says, from where the last one was heard), never before LOOK.compare.strike.first, so the opening is
 * read whole and unstruck first; one not said is struck `gap` after the one before it. In the shot's seconds.
 */
export function strikeTimes(before, said, seconds) {
  const { first, gap, draw } = LOOK.compare.strike;
  const heard = (said ?? []).map((word) => ({ bare: bare(word.text), end: word.end ?? word.start }));
  const last = Math.max(first, seconds - draw - 0.2);
  const times = [];
  let from = 0;
  for (const item of before ?? []) {
    const own = words(item).map(bare).filter((word) => word.length > 2 && !STRIKE_SKIP.has(word));
    const index = heard.findIndex((word, at) => at >= from && own.includes(word.bare));
    if (index >= 0) from = index + 1;
    const after = times.length ? times.at(-1) + gap : first;
    const at = index >= 0 ? Math.max(heard[index].end, times.length ? times.at(-1) + draw : first) : after;
    times.push(Math.round(Math.min(last, Math.max(first, at)) * 1000) / 1000);
  }
  return times;
}

/** The numbers a text shows, as bare digits ("1,922 views" and "1922" are the same figure). */
export const figuresOfText = (text) => (String(text ?? '').match(/\d[\d,.]*/g) ?? []).map((one) => one.replace(/[,.]+$/, '').replace(/[,.](?=\d{3}\b)/g, ''));

/** Words too common to time a strike by. */
const STRIKE_SKIP = new Set(['the', 'and', 'for', 'with', 'your', 'you', 'que', 'los', 'las', 'del', 'con', 'una', 'por', 'para']);

export function slamTimes(show, said, seconds) {
  const shown = words(cleanText(show ?? ''));
  if (!shown.length) return [];
  const heard = said.map((word) => ({ bare: bare(word.text), at: word.start }));
  const last = Math.max(0, seconds - 1);
  const times = [];
  let from = 0;
  for (const word of shown) {
    const index = heard.findIndex((item, at) => at >= from && item.bare === bare(word));
    if (index >= 0) from = index + 1;
    times.push(index >= 0 ? Math.min(last, heard[index].at) : null);
  }
  // A card that says other words than the voice (a paraphrase: fewer than half of its words are said) is not timed by
  // the few it shares: its words are spread evenly over the line instead.
  if (times.filter((at) => at !== null).length < shown.length / 2) times.fill(null);
  times[0] = 0;
  // Words the voice does not say are spread between the ones it does, the last of them up to its last word.
  const end = Math.min(last, Math.max(0, heard.at(-1)?.at ?? last));
  const known = times.map((at, index) => [at, index]).filter(([at]) => at !== null);
  const filled = times.map((at, index) => {
    if (at !== null) return at;
    const before = known.filter(([, other]) => other < index).at(-1);
    const after = known.find(([, other]) => other > index) ?? [Math.max(before[0], end), shown.length];
    return before[0] + ((after[0] - before[0]) * (index - before[1])) / (after[1] - before[1]);
  });
  const { gap, apart } = LOOK.headline;
  // A word the voice does not say lands no more than `gap` after the word before (a word it says lands as it is said);
  // then, from the end back, every word lands at least `apart` before the next.
  for (let index = 1; index < filled.length; index += 1) filled[index] = times[index] === null ? clamp(filled[index], filled[index - 1], filled[index - 1] + gap) : Math.max(filled[index], filled[index - 1]);
  for (let index = filled.length - 2; index >= 1; index -= 1) filled[index] = Math.min(filled[index], filled[index + 1] - apart);
  let previous = 0;
  return shown.map((text, index) => {
    const at = index === 0 ? 0 : Math.min(last, Math.max(previous + 0.06, filled[index]));
    previous = at;
    return { text, at: Math.round(at * 1000) / 1000 };
  });
}

/** Words a typed question and the voice say in their own person: "my posts" typed is "your posts" said. */
const PERSON = { my: 'your', mine: 'yours', me: 'you', i: 'you', im: 'youre', our: 'your', ours: 'yours', us: 'you', we: 'you' };

/**
 * The words said in a typed opening that the bubble does not already show: the whole line, but for the run of words
 * that is the question itself (a voice that reads out the question has it typed, not captioned again). The run is
 * found loosely: in any person ("my" typed, "your" said), with a word left out or added here and there, as long as
 * most of the question is in it. So the screen never shows the question twice in two wordings.
 */
export function restOfLine(said, ask) {
  const person = (word) => PERSON[word] ?? word;
  const asked = new Set(bareWords(ask).map(person));
  if (!asked.size) return said;
  const heard = said.map((word) => person(bare(word.text)));
  let best = null;
  for (let first = 0; first < heard.length; first += 1) {
    if (!asked.has(heard[first])) continue;
    let hits = 0;
    let misses = 0;
    let last = first;
    for (let at = first; at < heard.length; at += 1) {
      if (asked.has(heard[at])) {
        hits += 1;
        last = at;
        misses = 0;
      } else if (++misses > 1) break;
    }
    if (!best || hits > best.hits) best = { first, last, hits };
  }
  if (!best || best.hits < Math.max(2, Math.ceil(asked.size * 0.5))) return asked.size === 1 && best ? said.filter((_, at) => at !== best.first) : said;
  return said.filter((_, at) => at < best.first || at > best.last);
}

/**
 * What an opening of stage I2 shows, and when, in seconds from the start of its shot (`segment`: built so far by
 * buildTimeline, its words on the video's clock). The recording band of a typed or a compare opening rises once the
 * question is typed or the old way struck (`rise`), so it has time to land, frame its figure and be read; a split's is
 * there from its first frame. `band.visual` is the end of the result shot's range, at its own speed, for as long as
 * the band shows.
 */
function openParts(hook, segment, plan = null) {
  const seconds = segment.seconds;
  const said = shotWords(segment);
  const style = hook.style;
  const open = { style };
  const { rise } = LOOK.typed;
  // A band needs time to rise, to frame its figure and to be read: what is left of the shot after that is the words'.
  const roomy = Boolean(hook.band_visual) && seconds >= 2.4;
  const bandFrom = (at) => {
    if (!roomy) return;
    open.rise = Math.round(at * 1000) / 1000;
    const length = seconds - open.rise;
    open.band = { visual: ownSpeed(hook.band_visual, length), seconds: length, ...(hook.band_show ? { show: hook.band_show } : {}) };
  };
  if (style === 'typed') {
    open.kicker = cleanText(hook.kicker ?? '') || null;
    // An `ask` of its own is cut by normalizePlan; one taken from the headline or the line is cut here, the same way.
    open.ask = cleanText(shorten(hook.ask ?? hook.show ?? hook.say, 70));
    open.answer = cleanText(hook.answer ?? hook.band_show ?? '') || null;
    // The question is whole within LOOK.typed.quick (notes I8 2): typed at a reader's pace it left the first second and
    // more with half a question on screen, which says neither what was asked nor why it matters. The recording then has
    // the rest of the shot to rise with the answer; with none, the answer pops under the question.
    open.typing = typingOf(open.ask, LOOK.typed.quick);
    open.typed = open.typing.at(-1).at;
    open.rest = restOfLine(said, open.ask).map((word) => ({ ...word, start: word.start + segment.start, end: word.end + segment.start }));
    bandFrom(open.typed + 0.1);
  } else if (style === 'card') {
    open.kicker = cleanText(hook.kicker ?? '') || null;
    open.slam = slamTimes(hook.show, said, seconds);
  } else if (style === 'compare') {
    open.before = (hook.before ?? []).map(cleanText).filter(Boolean);
    open.product = cleanText(hook.product ?? '') || null;
    open.strikes = strikeTimes(open.before, said, seconds);
    const { draw } = LOOK.compare.strike;
    bandFrom(Math.min(seconds - 1.6, (open.strikes.at(-1) ?? 0) + draw + 0.1));
  } else if (style === 'split') {
    open.band = hook.band_visual ? { visual: ownSpeed(hook.band_visual, seconds), seconds, ...(hook.band_show ? { show: hook.band_show } : {}) } : null;
    open.rise = 0;
  } else if (style === 'ask') {
    // The question and its answer, both there on the first frame (notes I8 1): the answer is the result shot's recording,
    // in its band from frame 0 with its figure lit, or (none, or no figure found on it) `answer` on a card.
    open.kicker = cleanText(hook.kicker ?? '') || null;
    open.ask = cleanText(shorten(hook.ask ?? hook.show ?? hook.say, LOOK.ask.max));
    open.answer = cleanText(hook.answer ?? hook.band_show ?? '') || null;
    open.band = hook.band_visual ? { visual: ownSpeed(hook.band_visual, seconds), seconds, ...(hook.band_show ? { show: hook.band_show } : {}) } : null;
    open.rise = 0;
    // The post the answer is about, by the name the plan gives it ("Oct 8 reel"): the tab on the answer says it, so the
    // first two seconds name the winning post as well as its figure (notes I11 8).
    const post = postName(plan, hook);
    if (post) open.post = post;
  }
  return open;
}

/**
 * The months of each language a plan is written in, as a date names them (postName). Read in the plan's language only:
 * many are words of another ("out", "ago", "gen", "may", "mars", review of I11: "Find out 3 posts" named "Out 3 posts").
 */
const MONTH_WORDS = {
  en: ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december'],
  es: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'sept', 'oct', 'nov', 'dic', 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'setiembre', 'octubre', 'noviembre', 'diciembre'],
  fr: ['janv', 'fevr', 'avr', 'mai', 'juin', 'juil', 'aout', 'sept', 'oct', 'nov', 'janvier', 'fevrier', 'mars', 'avril', 'juillet', 'septembre', 'octobre', 'novembre', 'decembre'],
  de: ['jan', 'feb', 'apr', 'mai', 'jun', 'jul', 'aug', 'sep', 'sept', 'okt', 'nov', 'dez', 'januar', 'februar', 'marz', 'april', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember'],
  pt: ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez', 'janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'],
  it: ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic', 'gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'],
};
const POST_NOUN = '(?:reel|post|video|carousel|short|tiktok)s?';
const postDates = new Map();
/**
 * A date written in words in `language` ("Oct 8", "Oct. 8", "8 de octubre"), with a post's noun after an English one
 * ("Oct 8 reel"). The day is a day: never "2x", "1,646" or "3.5" (review of I11: "ago 1,646 reach").
 */
const POST_DATE = (language) => {
  const key = MONTH_WORDS[language] ? language : 'all';
  if (!postDates.has(key)) {
    const words = key === 'all' ? [...new Set(Object.values(MONTH_WORDS).flat())] : MONTH_WORDS[key];
    // The letters a month is written with, accents or not ("févr", "märz").
    const months = [...words].sort((one, other) => other.length - one.length).map((word) => [...word].map((letter) => ({ e: '[eéè]', a: '[aäà]', u: '[uûü]', c: '[cç]' })[letter] ?? letter).join('')).join('|');
    const day = '(?:[12]\\d|3[01]|0?[1-9])(?![\\p{L}\\p{N}%]|[.,]\\d)';
    postDates.set(key, new RegExp(`(?<![\\p{L}\\p{N}])(?:(?<month>${months})\\.?\\s+${day}(?:\\s+${POST_NOUN}(?![\\p{L}]))?|${day}\\s+(?:de|del)\\s+(?:${months})(?![\\p{L}]))`, 'giu'));
  }
  return postDates.get(key);
};

/**
 * The name the plan gives the post a question's answer is about (notes I11 8: "1,646 reach, 41 saves" lit with no post
 * named in the first 2 s): a date with its noun ("Oct 8 reel") or a date, in the result shot's words (its key, then its
 * line and its title), else in the opening's answer; never a date another shot says ("Since May 3 it posted daily",
 * review of I11). Null when the plan names none: the tab then says "The answer".
 */
export function postName(plan, hook = null) {
  const result = plan?.beats ? (resultShot(plan) ?? plan.beats.find((beat) => beat.role === 'result')) : null;
  const places = [result?.key, result?.say, result?.show, hook?.answer, hook?.band_show];
  const english = !MONTH_WORDS[plan?.language] || plan?.language === 'en';
  const found = places
    .filter((text) => typeof text === 'string')
    .flatMap((text) => [...cleanText(text).matchAll(POST_DATE(plan?.language))])
    // An English month is written with a capital ("may 2x" is a verb).
    .filter((match) => !match.groups?.month || !english || !MONTH_WORDS.en.includes(bare(match.groups.month)) || /^\p{Lu}/u.test(match.groups.month));
  const best = found.find((match) => new RegExp(`\\s${POST_NOUN}$`, 'i').test(match[0])) ?? found[0];
  return best ? best[0].replace(/^(\p{L})/u, (letter) => letter.toUpperCase()) : null;
}

// ------------------------------------------------------------ the frame

/**
 * How a shot is laid out, from the shot alone: which of the look's layouts it uses and where its parts sit. The
 * picture (studio.mjs) and the words (buildAss) both read it, so they cannot disagree. `frame` holds what only the
 * render can know (where the recording band starts, where the person's window went); without it the defaults hold.
 *
 *   words   the words band over a recording or an image (a shot, or an opening said over a shot)
 *   face    the person to camera below a band that carries the line being said
 *   result  an opening that starts on the result: the figure large over the recording, then `face`
 *   close   the closing said to camera: name, line and address over the person
 *   card    the closing card;  proof  a review or a figure on a card
 */
export function layoutOf(segment, { notice = null } = {}) {
  const kind = segment.kind;
  const full = segment.face === 'full' || (!segment.face && kind === 'presenter');
  // Everything starts under the AI line, and a second line of it pushes everything down by its pitch.
  const lines = noticeParts(notice)?.lines.length ?? 0;
  const shift = Math.max(0, lines - 1) * LOOK.type.notice.pitch;
  const top = lines ? LOOK.words.label + shift : LOOK.proof.y;
  const at = { top, label: LOOK.words.label + shift, caption: LOOK.words.caption + shift, line: top + 18 };
  if (segment.open) return openLayout(segment, at);
  if (kind === 'card' && full) return { name: 'close', ...at, ...closeParts(segment, top) };
  if (kind === 'card') return { name: 'card', ...at, ...cardParts(segment, top) };
  if (kind === 'proof') return { name: 'proof', ...at, card: { ...LOOK.proof, y: top } };
  if (full) return { name: segment.lead ? 'result' : 'face', ...at, band: LOOK.face.band, at: LOOK.face.at };
  const corner = segment.face === 'corner' ? (segment.frame?.corner ?? cornerPlace(null, at.label)) : null;
  return { name: 'words', ...at, band: segment.frame?.band ?? LOOK.band.top, corner };
}

/**
 * How the person's clip (filling the canvas) is placed in the top half of a split so the measured point of the face
 * (facePoint, the mouth and lower face) lands at `at`: `y` how far up it is cut, and when the face sits higher than
 * `at` (a waist-up presenter, the head in the upper third) the clip is enlarged about the face (`scale`, at most
 * twice) instead of leaving it under the AI line, `x` keeping the face in the middle. A point far from where faces are
 * (LOOK.face.source) is not trusted, as for every face.
 */
export function splitFrame(point, at = LOOK.split.face, person = LOOK.split.person) {
  const { source } = LOOK.face;
  const { width, height } = CANVAS;
  const trusted = point && Math.abs(point.y - source.y) <= 350 && Math.abs(point.x - source.x) <= 300 ? point : source;
  const scale = trusted.y >= at ? 1 : Math.min(2, at / Math.max(1, trusted.y));
  // Even sizes: what ffmpeg's scale gives.
  const w = 2 * Math.round((width * scale) / 2);
  const h = 2 * Math.round((height * scale) / 2);
  const k = w / width;
  const y = clamp(Math.round(trusted.y * k - at), 0, h - person);
  const x = scale > 1 ? clamp(Math.round(trusted.x * k - width / 2), 0, w - width) : 0;
  return { scale: Math.round(k * 1000) / 1000, w, h, x, y };
}

/**
 * What lies under the AI line at the top of a shot: the field (every shot but two), the ink of the old way's half
 * (a compare opening) or the person's picture (a split opening). The AI line is drawn in the colours of each. A shot a
 * scene drew says it itself (its scene.json `surface`); without a word, a picture, so the line sits on an ink plate.
 */
export const segmentSurface = (segment) => (segment?.drawn === 'scene' ? (segment.sceneSurface ?? 'picture') : (({ compare: 'ink', split: 'picture' })[segment?.open?.style] ?? 'field'));

/** Small words a boxed phrase does not start with. */
const LEADING = new Set(['a', 'an', 'the', 'in', 'on', 'of', 'to', 'for', 'and', 'with', 'by', 'at', 'it', 'is', 'el', 'la', 'los', 'las', 'en', 'de', 'y', 'con', 'le', 'les', 'et', 'der', 'die', 'das', 'und']);

/**
 * The phrase a line ends on, to box when the plan named none: its last two or three words, never across a comma or
 * the end of a sentence, without the small words it starts with ("Your best post, in one question": "one question").
 */
export function tailKey(text) {
  const all = words(cleanText(text ?? ''));
  if (!all.length) return null;
  let from = all.length - 1;
  while (from > all.length - 3 && from > 0 && !/[.!?…:;,]$/.test(all[from - 1])) from -= 1;
  while (from < all.length - 1 && LEADING.has(bare(all[from]))) from += 1;
  const phrase = all.slice(from).join(' ');
  if (phrase.length <= KEY_MAX) return phrase;
  return all.at(-1).length <= KEY_MAX ? all.at(-1) : null;
}

/** The height of a label pill at its usual size (LOOK 3): what a tab standing on a band needs above it. */
const LABEL_H = Math.round(TYPE.cap * LOOK.type.label.em) + 2 * Math.round(LOOK.label.padY * LOOK.type.label.em);
/** The bottom of `lines` lines of text set at `em` with `pitch`, its capitals' top at `capTop`. */
const linesBottom = (capTop, lines, em, pitch) => Math.round(capTop + (Math.max(1, lines) - 1) * pitch + (TYPE.descent - TYPE.capTop) * em);
/** A band whose readable window would be shorter than this is left out: a recording shown in a slit reads as nothing. */
const LEAST_READABLE = 200;
/** The band's top an opening of stage I2 frames its recording for, given the least it may be: null with no room. */
const openBand = (open, least) => (open.band && LOOK.band.bottom - (least + LOOK.band.window) >= LEAST_READABLE ? least : null);

/**
 * Where the parts of an opening of stage I2 sit (LOOK 6, d3's frames 03 to 06), from its words alone, so the picture
 * and the words agree. `band` is the top its recording band is framed for (it may move to a gap, see bandTop), or null
 * when it has none; `least` is the highest it may go, under the words.
 *
 *   typed     the question in a white bubble, the rest of the line under it, the band rising below with the answer
 *   headline  words only, large, on the field, the key phrase boxed, a small line above
 *   split     the person on top, a field seam, the line in white on ink, the band below
 *   compare   the old way struck out on ink, then WITH the product and the line on the field, the band rising below
 */
function openLayout(segment, at) {
  const open = segment.open;
  if (open.style === 'ask') return askLayout(segment, at);
  if (open.style === 'typed') {
    const { bubble: B, em: most, least: smallest, lines: rows } = LOOK.typed;
    let kicker = null;
    let y = at.top + (B.y - LOOK.words.label);
    if (open.kicker) {
      // The small line above the box ("Ask Claude:"), on one line: the box goes down to make room for it.
      const { em, pitch } = LOOK.type.kicker;
      const size = fitEm(open.kicker, em, LOOK.text.right - LOOK.text.left, 40);
      kicker = { tokens: tokensOf(open.kicker), capTop: at.top, em: size, pitch };
      y = Math.max(y, linesBottom(at.top, 1, size, pitch) + 28);
    }
    const left = B.x + B.padX;
    const right = B.x + B.w - B.padX;
    const capTop = y + B.padY;
    const pitchOf = (size) => Math.round((size * LOOK.typed.pitch) / most);
    // A word wider than the box (an address, a language written without spaces) is cut where it can be read in parts,
    // as captions do (breakLong): the parts are typed on in the next line, never past the box.
    let tokens = null;
    let fit = null;
    for (let size = most; ; size -= 2) {
      tokens = breakLong(tokensOf(open.ask), { em: size, width: right - left });
      fit = fitSize(tokens, { em: size, least: size, lines: rows, pitch: pitchOf, capTop, left, right, column: right, perLine: 8 });
      if (fit.fits || size <= smallest) break;
    }
    const lines = setLines(tokens, { em: fit.em, pitch: fit.pitch, capTop, left, right, column: right, perLine: 8 });
    const h = linesBottom(capTop, lines.length, fit.em, fit.pitch) - y + B.padY;
    const boxed = y + h + B.shadow;
    const caption = LOOK.type.caption;
    const restAt = boxed + 52;
    const restLines = open.rest.length ? Math.min(caption.lines, setLines(tokensOf(open.rest), { em: caption.em, pitch: caption.pitch, capTop: restAt }).length) : 0;
    // The rest of the line in pages of two lines, or of one when two would leave the recording no room to be read.
    const under = (rows) => (rows ? linesBottom(restAt, rows, caption.em, caption.pitch) : boxed);
    let rest = restLines ? { capTop: restAt, lines: restLines } : null;
    if (rest && restLines > 1 && openBand(open, under(restLines) + 16 + LABEL_H + 8) === null && openBand(open, under(1) + 16 + LABEL_H + 8) !== null) rest = { ...rest, lines: 1 };
    const below = under(rest?.lines ?? 0);
    const band = openBand(open, below + 16 + LABEL_H + 8);
    // With no recording, the answer itself pops large under the words, in a box.
    const answer = open.answer && band === null ? { capTop: below + 56 } : null;
    return { name: 'typed', ...at, kicker, bubble: { x: B.x, y, w: B.w, h }, ask: { tokens, lines, em: fit.em, pitch: fit.pitch, capTop }, rest, answer, band: band === null ? null : Math.max(LOOK.typed.band, band), least: band };
  }
  if (open.style === 'card') {
    let capTop = at.top + 8;
    let kicker = null;
    if (open.kicker) {
      const { em, pitch } = LOOK.type.kicker;
      const tokens = tokensOf(open.kicker);
      const fit = fitSize(tokens, { em, least: 40, lines: 2, pitch: (size) => Math.round((size * pitch) / em), capTop, perLine: 6 });
      kicker = { tokens, capTop, em: fit.em, pitch: fit.pitch };
      capTop = linesBottom(capTop, fit.lines, fit.em, fit.pitch) + 44;
    }
    const { em, pitch, least, lines } = LOOK.headline;
    const timed = new Map(open.slam.map((word, index) => [index, word.at]));
    // The key phrase of the words where they show it; else, as in a caption, the first figure; else their last phrase:
    // a card's answer is always boxed (LOOK 6).
    let tokens = tokensOf(segment.show, segment.key);
    if (!tokens.some((token) => token.key)) tokens = tokensOf(segment.show);
    if (!tokens.some((token) => token.key)) tokens = tokensOf(segment.show, tailKey(segment.show));
    tokens = tokens.map((token, index) => ({ ...token, start: segment.start + (timed.get(index) ?? 0) }));
    // The words sink `drift` px over the shot (say): they are set for where they end up.
    const { drift } = LOOK.headline;
    // A word is never cut in two on a card: the size comes down until say() would cut none of them (sayable measures
    // each word against the narrowest line it may land on, at the size chosen, "Instagr" / "am" otherwise).
    let fit = null;
    for (let size = em; ; size -= 2) {
      const step = (one) => Math.round((one * pitch) / em);
      fit = fitSize(tokens, { em: size, least: size, lines, floor: SAFE.bottom - 8, pitch: step, capTop: capTop + drift, perLine: 3 });
      const whole = sayable(tokens, { em: fit.em, pitch: fit.pitch, capTop: capTop + drift, perLine: 3 }).length === tokens.length;
      if ((fit.fits && whole) || size <= least) break;
    }
    return { name: 'headline', ...at, kicker, headline: { tokens, capTop, em: fit.em, pitch: fit.pitch, drift }, band: null };
  }
  if (open.style === 'split') {
    const { person, seam, gap } = LOOK.split;
    const caption = LOOK.type.caption;
    const capTop = person + seam + gap;
    // The line in pages of one line: the recording under it keeps a window tall enough to read what the shot is about.
    const band = openBand(open, linesBottom(capTop, 1, caption.em, caption.pitch) + 24);
    return { name: 'split', ...at, person, seam, line: capTop, lines: 1, band, least: band, tone: 'plate' };
  }
  // compare
  const { said, gap } = LOOK.compare;
  const before = open.band ? { ...LOOK.compare.before, ...LOOK.compare.banded } : LOOK.compare.before;
  const lines = open.before;
  const em = lines.reduce((size, line) => {
    let fit = size;
    while (fit > before.least && textWidth(line, fit, { weight: 'medium' }) > LOOK.text.right - LOOK.text.left) fit -= 2;
    return fit;
  }, before.em);
  const pitch = Math.round((em * before.pitch) / before.em);
  const first = at.label + LABEL_H + gap;
  const old = lines.map((text, index) => ({ text, capTop: first + index * pitch, w: Math.round(textWidth(text, em, { weight: 'medium' })) }));
  const half = linesBottom(first, lines.length, em, pitch) + gap;
  const withLabel = half + 32;
  const capTop = withLabel + LABEL_H + gap;
  // The line said is the payoff, and it is on screen whole from the first frame (notes I8 2: a first frame of chores
  // alone says nothing of what the product does). With a recording to rise under it, it is set at the caption's size
  // in two lines at most, to leave the band its room; else large, in three.
  const caption = LOOK.type.caption;
  // Set as the drawing sets it: its key phrase kept on one line (the plan's, else the one it ends on).
  const source = segment.words.length ? segment.words : segment.say ?? '';
  const keyed = tokensOf(source, segment.key);
  const line = keyed.some((token) => token.key) ? keyed : tokensOf(source, tailKey(segment.say));
  const rows = (em, pitch) => setLines(line, { em, pitch, capTop, perLine: em > caption.em ? 4 : caption.words }).length;
  const fewest = Math.min(3, rows(caption.em, caption.pitch));
  const banded = openBand(open, linesBottom(capTop, fewest, caption.em, caption.pitch) + (open.band?.show ? 16 + LABEL_H + 8 : 24));
  const large = fitSize(line, { em: said.em, least: caption.em, lines: 3, pitch: (size) => Math.round((size * said.pitch) / said.em), capTop, perLine: 4 });
  const type = banded === null ? { em: large.em, pitch: large.pitch, lines: 3 } : { em: caption.em, pitch: caption.pitch, lines: fewest };
  return { name: 'compare', ...at, half, before: { em, pitch, lines: old }, withLabel, said: { capTop, ...type }, band: banded, least: banded, tone: 'ink' };
}

/**
 * Where the parts of a question-and-answer opening sit (notes I8 1): a label pill (`kicker`) when it has one, the
 * question whole in a white chat bubble that hugs its words (two lines at most, 84 down to 60), the line said under it
 * one line a page, then the answer: the recording's band (`band`, framed for under the caption) or, with no recording or
 * no figure found on it (`frame.card`, set by the cut), an ink card with the answer's figure large in the field colour
 * and the rest of the answer under it in white (`card`).
 */
function askLayout(segment, at) {
  const open = segment.open;
  const A = LOOK.ask;
  const B = A.bubble;
  let y = at.top;
  let kicker = null;
  if (open.kicker) {
    kicker = { y: at.label };
    y = at.label + LABEL_H + 20;
  }
  const left = B.x + B.padX;
  const capTop = y + B.padY;
  const { tokens, lines, em, pitch } = askType(open.ask, capTop);
  const widest = Math.max(...lines.map((line) => line.at(-1).x + line.at(-1).w)) - left;
  const bubble = { x: B.x, y, w: clamp(Math.round(widest + 2 * B.padX), B.least, B.w), h: linesBottom(capTop, lines.length, em, pitch) - y + B.padY };
  const caption = LOOK.type.caption;
  const said = bubble.y + bubble.h + B.shadow + A.gap;
  const below = linesBottom(said, 1, caption.em, caption.pitch);
  // The recording stands under a tab that names it the answer (review of I8: a lit figure on a dark band did not say
  // whose answer it was): the band leaves the tab its room.
  const band = segment.frame?.card ? null : openBand(open, below + 16 + LABEL_H + 8);
  // On a card, the answer names the post too when it does not already ("Oct 8 reel, 41 saves", notes I11 8).
  const named = open.post && !bare(open.answer ?? '').includes(bare(open.post)) ? `${open.post}, ${open.answer}` : open.answer;
  const card = band === null && open.answer ? answerCard(named, below + 40) : null;
  return { name: 'ask', ...at, kicker, bubble, ask: { tokens, lines, em, pitch, capTop }, caption: said, band, least: band, card };
}

/**
 * How a question-and-answer opening sets its question in the bubble (LOOK.ask): 84 down to 60 until it holds in two
 * lines; one of wide letters that still does not is set at 60 in as many as it needs (three at LOOK.ask.max letters),
 * and the plan's checks say so (ask-question). `{ tokens, lines, em, pitch }`, the lines from `capTop`.
 */
function askType(text, capTop = 0) {
  const A = LOOK.ask;
  const B = A.bubble;
  const left = B.x + B.padX;
  const right = B.x + B.w - B.padX;
  const pitchOf = (size) => Math.round((size * A.pitch) / A.em);
  let tokens = null;
  let fit = null;
  for (let size = A.em; ; size -= 2) {
    tokens = breakLong(tokensOf(text), { em: size, width: right - left });
    fit = fitSize(tokens, { em: size, least: size, lines: A.lines, pitch: pitchOf, capTop, left, right, column: right, perLine: 7 });
    if (fit.fits || size <= A.least) break;
  }
  const lines = setLines(tokens, { em: fit.em, pitch: fit.pitch, capTop, left, right, column: right, perLine: 7 });
  return { tokens, lines, em: fit.em, pitch: fit.pitch };
}

/** How many lines a question-and-answer opening's question takes in its bubble (askType): two at most reads at a glance. */
export const askRows = (text) => askType(cleanText(text ?? '')).lines.length;

/** Month names a day is written beside ("Oct 8", "8 de octubre"): such a day is a date, not a figure to show large. */
const MONTHS = new Set(['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december', 'ene', 'abr', 'ago', 'dic', 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'setiembre', 'octubre', 'noviembre', 'diciembre', 'janv', 'fevr', 'avr', 'mai', 'juin', 'juil', 'aout', 'janvier', 'fevrier', 'mars', 'avril', 'juillet', 'septembre', 'octobre', 'novembre', 'decembre', 'januar', 'februar', 'marz', 'juni', 'juli', 'oktober', 'dezember', 'fev', 'out', 'dez', 'janeiro', 'fevereiro', 'marco', 'maio', 'junho', 'julho', 'setembro', 'outubro', 'novembro', 'dezembro', 'gen', 'giu', 'lug', 'ott', 'gennaio', 'febbraio', 'aprile', 'maggio', 'giugno', 'luglio', 'settembre', 'ottobre', 'dicembre']);

/**
 * Whether the word at `at` of `all` is a count to show large: a number standing as a word of its own ("41", "1,922",
 * "3.5k", "+38%", "$1,200"), not a day beside a month ("Oct 8", "8 de octubre"), a rank ("#3", "3rd"), a year or a number
 * inside a name ("n8n").
 */
function countAt(all, at) {
  const word = all[at] ?? '';
  if (!/^[+\-−]?[$€£]?\d[\d,.]*(?:[%kKmMxX×])?\+?[,.;:!?]*$/u.test(word)) return false;
  if (/^(?:19|20)\d\d[,.;:!?]*$/.test(word)) return false;
  // A month just before it, not closed by a stop ("octubre, 41" is a date, then a count), or just after it.
  // ("Oct." is a month all the same.)
  const before = /[,;:!?]$/.test(all[at - 1] ?? '') ? null : all[at - 1];
  const after = ['de', 'of', 'del'].includes(bare(all[at + 1])) ? all[at + 2] : all[at + 1];
  return ![before, /[,;:!?]$/.test(word) ? null : after].some((one) => MONTHS.has(bare(one)));
}

/**
 * The figure an answer card shows large (notes I8 1): its first count (countAt). A date or a rank is not one: "Your Oct
 * 8 reel" made a giant 8 over "Your Oct reel" (review of I8). `{ index, text }` (its word in the answer's words, without
 * the stop after it) or null.
 */
export function answerFigure(answer) {
  const all = words(cleanText(answer ?? ''));
  const index = all.findIndex((_, at) => countAt(all, at));
  return index < 0 ? null : { index, text: all[index].replace(/[,.;:!?]+$/, '') };
}

/**
 * The ink card that holds a question's answer when no recording shows it (notes I8 1), from `y` down, in the order the
 * answer is written: the words before its figure (`lead`, white), the figure large in the field colour, the words after
 * it (`rest`, white), any other count boxed. "The Oct 8 reel, 41 saves" reads "The Oct 8 reel," / 41 / "saves". The
 * figure keeps the room under it a comma's tail needs ("1,922"), and comes down in size to keep the card inside the safe
 * area. `{ x, y, w, h, lead, figure: { text, em, track, capTop } | null, rest }`, `lead` and `rest` `{ tokens, em, pitch,
 * capTop, lines } | null`.
 */
export function answerCard(answer, y) {
  const C = LOOK.ask.card;
  const x = SAFE.left;
  const w = SAFE.right - SAFE.left;
  const inner = w - 2 * C.pad;
  const left = x + C.pad;
  const all = words(cleanText(answer));
  const found = answerFigure(answer);
  const part = (from, to) => all.slice(from, to).map((text, at) => ({ text, start: null, key: countAt(all, from + at) })).filter((token) => /[\p{L}\p{N}]/u.test(token.text));
  const pitchOf = (size) => Math.round((size * C.pitch) / C.em);
  const block = (tokens, top, em) => {
    if (!tokens.length) return null;
    const set = fitSize(tokens, { em, least: 60, lines: 2, pitch: pitchOf, capTop: top, left, right: left + inner, column: left + inner, perLine: 5 });
    return { tokens, em: set.em, pitch: set.pitch, capTop: top, lines: set.lines };
  };
  const tall = (one) => (one ? linesBottom(one.capTop, one.lines, one.em, one.pitch) - one.capTop : 0);
  const before = found ? part(0, found.index) : [];
  const after = found ? part(found.index + 1) : part(0);
  // The words at 84, smaller (down to 60) only while the figure at its least would still end under the safe area.
  const set = (em) => {
    let top = y + C.pad;
    const lead = block(before, top, em);
    if (lead) top += tall(lead) + C.gap;
    let figure = null;
    if (found) {
      // As large as the width allows, and small enough that the rest still ends inside the safe area.
      const restTall = after.length ? tall(block(after, 0, em)) : 0;
      const hangs = /[,;]/.test(found.text) ? C.descent : 0;
      const room = SAFE.bottom - C.pad - top - (restTall ? restTall + C.gap : 0);
      const size = Math.max(C.least, Math.min(fitEm(found.text, C.figure, inner, C.least), Math.floor(room / (TYPE.cap + hangs))));
      figure = { text: found.text, em: size, track: Math.round((LOOK.type.figure.track * size) / LOOK.type.figure.em), capTop: top };
      top += Math.round((TYPE.cap + hangs) * size) + C.gap;
    }
    const rest = block(after, top, em);
    if (rest) top += tall(rest);
    else if (figure) top -= C.gap;
    return { x, y, w, h: Math.round(top + C.pad - y), lead, figure, rest };
  };
  let card = null;
  for (const em of [C.em, 72, 60]) {
    card = set(em);
    if (card.y + card.h <= SAFE.bottom) break;
  }
  return card;
}

/**
 * The AI line: an ink pill with "AI" in the field colour at the top of the safe area, the words after it, on one
 * line or on two (balanced, the second under the words) when one does not fit. Null with no words.
 */
export function noticeParts(words, badgeText = 'AI') {
  const text = cleanText(words ?? '');
  if (!text) return null;
  const { capTop, padX, padY, gap } = LOOK.notice;
  const em = LOOK.type.notice.em;
  // As wide as "AI" whatever the language's two letters ("IA", "KI"), so the words wrap the same wherever they are placed.
  const badge = { text: badgeText, x: LOOK.key.left, y: capTop - padY, w: Math.round(textWidth('AI', em)) + 2 * padX, h: Math.round(TYPE.cap * em) + 2 * padY, em };
  const x = badge.x + badge.w + gap;
  const room = LOOK.text.right - x;
  const wide = (line) => textWidth(line, em, { weight: 'medium' });
  const all = text.split(' ');
  let lines = [text];
  if (wide(text) > room) {
    // The break that leaves the longer of the two lines shortest.
    let best = null;
    for (let at = 1; at < all.length; at += 1) {
      const pair = [all.slice(0, at).join(' '), all.slice(at).join(' ')];
      const longest = Math.max(wide(pair[0]), wide(pair[1]));
      if (!best || longest < best.longest) best = { pair, longest };
    }
    lines = best ? best.pair : [text];
  }
  return { badge, em, lines: lines.map((line, row) => ({ text: line, x, capTop: capTop + row * LOOK.type.notice.pitch, w: Math.round(wide(line)) })) };
}

/**
 * Where the person's window goes during a recording shot, given the bottom of the lit lines on the canvas: lower
 * left, 48 px under them, when that keeps its top between 760 and 1000; else in the words band, on the right.
 */
/**
 * The person's window of a shot as the cut draws it (`placed`, from placeBand), given the window of the shot before
 * (`was`, null when it had none) and whether this shot opens wide (`wide`, the camera landing at `arrives`). A window
 * new to the shot enters once, as the camera lands (LOOK 6). One that goes on from the shot before never leaves and
 * comes back (notes I11 4) and never jumps (review of I11): in the same place it is simply there; on the same side it
 * stays where it was when that is lower (still clear of the lit lines), else glides down to its place (`from`, the y
 * it starts at); on the other side it comes in there at once.
 */
export function windowAfter(placed, was = null, { wide = false, arrives = 0 } = {}) {
  if (!placed) return null;
  if (!was) return { ...placed, enters: true, at: wide ? arrives : 0 };
  const size = (one) => one.size ?? LOOK.corner.size;
  if (was.side !== placed.side || was.x !== placed.x || size(was) !== size(placed)) return { ...placed, enters: true, at: 0 };
  if (was.y > placed.y) return { ...placed, y: was.y, enters: false, at: 0 };
  return { ...placed, enters: false, at: 0, ...(was.y < placed.y ? { from: was.y } : {}) };
}

export function cornerPlace(spotBottom, label = LOOK.words.label, { side = null } = {}) {
  const { x, below, top, bottom, right, size } = LOOK.corner;
  const y = Math.max(top, Math.round((spotBottom ?? Infinity) + below));
  return y <= bottom && side !== 'right' ? { side: 'left', x, y, size } : { side: 'right', x: right.x, y: label, size: right.size };
}

/** The pill that says a recording plays faster than it was recorded ("1.6x speed"): 30 em, padded like a label. */
const SPEED_PILL = (() => {
  const em = LOOK.type.notice.em;
  const padY = Math.round(LOOK.label.padY * em);
  return { em, padX: Math.round(LOOK.label.padX * em), padY, h: Math.round(TYPE.cap * em) + 2 * padY };
})();

/**
 * The band's top and the person's window of a shot on a recording or a picture. `spotBottom` is where the recording's
 * lit lines end on the canvas once the camera is on them. `camera` places the band's top (see bandTop: the views the
 * camera holds, the recording's size, the top it framed them for, the lit lines on the canvas) and `lines` are the
 * lines of text the recording shows (null and none for a picture). The band rises into a gap no higher than under the
 * caption's last line (lower with two lines of the AI line), and never onto the person's window when it sits on the
 * right, in the words band; the window never rises above the safe area.
 */
export function placeBand(layout, { corner = false, spotBottom = null, camera = null, lines = [], pill = false, side = null } = {}) {
  const { ring } = LOOK.corner;
  // `side: 'right'` keeps the window in the words band (a window that goes on from the shot before over a wide view).
  let window = corner ? cornerPlace(spotBottom, layout.label, { side }) : null;
  const size = window?.size ?? LOOK.corner.size;
  let least = window?.side === 'right' ? layout.label + size + 2 * ring + 8 : LOOK.band.least + (layout.caption - LOOK.words.caption);
  // A speed pill (`pill`) stands on the band's top edge: the band stays low enough for it to clear a caption of two lines.
  const { em, pitch, lines: rows } = LOOK.type.caption;
  if (pill) least = Math.max(least, Math.ceil(layout.caption + (rows - 1) * pitch + (TYPE.descent - TYPE.capTop) * em) + 8 + SPEED_PILL.h);
  const band = camera ? bandTop({ ...camera, lines, least }) : LOOK.band.top;
  if (window?.side === 'right') window = { ...window, y: Math.max(SAFE.top + ring, Math.min(window.y, band - size - 2 * ring - 8)) };
  return { band, corner: window };
}

/**
 * Where the face is in a clip of a person talking to the camera: the middle of what moves most from frame to frame
 * (the mouth, the eyes, the head as it talks), found in the middle of the picture and then twice more around itself.
 * `frames` are grey frames of the clip as it fills the canvas, each `width` x `height`. Returns canvas px, or null
 * when too little moves to tell (a still, a frozen clip): on average under a grey level a pixel a frame.
 */
export function facePoint(frames, width, height) {
  if (frames.length < 3) return null;
  const size = width * height;
  const motion = new Float64Array(size);
  for (let at = 1; at < frames.length; at += 1) {
    const now = frames[at];
    const was = frames[at - 1];
    for (let pixel = 0; pixel < size; pixel += 1) motion[pixel] += Math.abs(now[pixel] - was[pixel]);
  }
  // Weighted by the square of the motion, so the mouth and the eyes count more than a shirt that shifts a little.
  const middle = (x0, x1, y0, y1) => {
    let sx = 0;
    let sy = 0;
    let sum = 0;
    let plain = 0;
    let pixels = 0;
    for (let y = Math.max(0, Math.round(y0)); y < Math.min(height, Math.round(y1)); y += 1) {
      for (let x = Math.max(0, Math.round(x0)); x < Math.min(width, Math.round(x1)); x += 1) {
        const m = motion[y * width + x];
        sx += (x + 0.5) * m * m;
        sy += (y + 0.5) * m * m;
        sum += m * m;
        plain += m;
        pixels += 1;
      }
    }
    return sum > 0 ? { x: sx / sum, y: sy / sum, mean: plain / pixels / (frames.length - 1) } : null;
  };
  const one = middle(0.2 * width, 0.8 * width, 0.1 * height, 0.8 * height);
  if (!one || one.mean < 1) return null;
  const two = middle(one.x - 0.25 * width, one.x + 0.25 * width, one.y - 0.12 * height, one.y + 0.12 * height) ?? one;
  const three = middle(two.x - 0.2 * width, two.x + 0.2 * width, two.y - 0.1 * height, two.y + 0.1 * height) ?? two;
  return { x: Math.round((three.x * CANVAS.width) / width), y: Math.round((three.y * CANVAS.height) / height) };
}

// --------------------------------------------------------------- the camera

/**
 * The readable window of a recording band (LOOK 3): from x 136 to 944, where our own text starts and ends (LOOK 2),
 * and from 24 px under the top the band was framed for down to y 1480, inside the safe area. The camera shapes its
 * views to it, so what a shot is about starts at x 136, clear of the band's dark edges and of the app; the band shows
 * more of the recording around it, at the same scale, out to the canvas's sides.
 */
export function readableWindow(framed = LOOK.band.top) {
  const y = framed + LOOK.band.window;
  return { x: LOOK.text.left, y, w: LOOK.text.right - LOOK.text.left, h: LOOK.band.bottom - y };
}

/**
 * Where a check reads a band's recording (check.mjs): the readable window's rows across the band's whole width, so a
 * line that runs on into the band's dark edge fades out before the side and is not taken for one cut there.
 */
export function readRows(framed = LOOK.band.top) {
  const { y, h } = readableWindow(framed);
  return { x: 0, y, w: CANVAS.width, h };
}

/**
 * The part of the recording a band shows while the camera is on `view` (fractions of the recording, in the shape of
 * the readable window framed for `framed`): the view fills the readable window, and the band, from `top` to the bottom
 * of the canvas, shows the recording around it at the same scale. Recording px, reaching past the recording's edges
 * where the band does (it shows glass there); `scale` is canvas px a recording px. The arithmetic is linear in the
 * view's edges, so the band of a view the camera passes through is the band between its keys: the renderer extends
 * the keys and lets `perspective` ease between them.
 */
export function bandRect(view, { source, top = LOOK.band.top, framed = top }) {
  const window = readableWindow(framed);
  const scale = window.w / (view.w * source.width);
  return { x: view.x * source.width - window.x / scale, y: view.y * source.height - (window.y - top) / scale, w: CANVAS.width / scale, h: (CANVAS.height - top) / scale, scale };
}

/** Where a box of the recording (fractions) is on the canvas while a band from `top` shows `view` (see bandRect). */
export function onBand(box, view, { source, top = LOOK.band.top, framed = top }) {
  const rect = bandRect(view, { source, top, framed });
  return { x: (box.x * source.width - rect.x) * rect.scale, y: top + (box.y * source.height - rect.y) * rect.scale, w: box.w * source.width * rect.scale, h: box.h * source.height * rect.scale };
}

/**
 * The shots of a cut as its `out/<hook>.json` lists them, for the checks (check.mjs): each one's place on the video
 * clock, and for a recording shot `window`, the part of the canvas where its recording is read (readRows for the top
 * the camera framed it for: always inside the band), so a check reads letters and cuts only there, never over the
 * words above it. An opening that starts on the result has `lead`: how long its recording is shown, and where.
 */
export function videoShots(timeline) {
  const round2 = (value) => Math.round(value * 100) / 100;
  return timeline.segments.flatMap((segment) => {
    // A shot a scene drew is its own picture: its checks were its scene's (scenes.mjs lookAtScene), not a band's.
    if (segment.drawn === 'scene') return [{ id: segment.id, kind: segment.kind, start: round2(segment.start), seconds: round2(segment.seconds), scene: segment.scene, ...(segment.face ? { face: segment.face } : {}) }];
    // An opening whose recording rises under its words (typed, compare) is read as two parts under its id: the words
    // alone, then the recording in its window once it has landed, so the check never reads the field for letters.
    const landed = segment.open && segment.frame?.recording ? (segment.frame.recording.offset ?? 0) + (BANDED.has(segment.open.style) ? 0 : LOOK.typed.rise) : 0;
    if (landed > 0 && landed < segment.seconds) {
      return [
        { id: segment.id, kind: segment.kind, start: round2(segment.start), seconds: round2(landed) },
        { id: segment.id, kind: 'footage', start: round2(segment.start + landed), seconds: round2(segment.seconds - landed), window: readRows(segment.frame.recording.framed) },
      ];
    }
    return [shotOf(segment)];
  });
  function shotOf(segment) {
    return {
      id: segment.id,
      kind: segment.kind,
      start: round2(segment.start),
      seconds: round2(segment.seconds),
      ...(segment.frame?.recording ? { window: readRows(segment.frame.recording.framed) } : {}),
      ...(segment.lead && segment.frame?.lead ? { lead: { seconds: round2(segment.lead.frames / (timeline.fps ?? CANVAS.fps)), window: readRows(segment.frame.lead.framed) } } : {}),
    };
  }
}

/**
 * The band's top moved (by up to `LOOK.band.reach`, never above `least`, never into the readable window nor onto the
 * lit lines) to the nearest row that falls between lines of the recording in every view the camera holds, so its edge
 * never cuts through text while there is time to read it. `held` are those views, most important first (the tight
 * view as the camera lands and as it leaves, then the wide one): when no row near is clear in all of them, the first
 * ones decide. `lines` are the text lines of the recording in its px (`{ y, h }`, from screen.mjs), `framed` the top
 * the camera framed its views for, `lit` the lit lines on the canvas. Answers the top.
 */
export function bandTop({ held = [], lines = [], source, framed = LOOK.band.top, least = LOOK.band.least, lit = null }) {
  const { reach } = LOOK.band;
  const window = readableWindow(framed);
  const lowest = Math.min(framed + reach, (lit?.y ?? window.y) - 8, window.y);
  const clear = (row, view) => {
    const at = bandRect(view, { source, top: row, framed }).y;
    return lines.every((line) => at < line.y - 2 || at > line.y + line.h + 2);
  };
  // Every row tried is even: the band is a video of its own, and one an odd number of rows tall cannot be written in
  // 4:2:0 (a split framed at 881 failed the whole draft, notes I7 2).
  const start = evenRow(framed);
  for (let count = held.length; count >= 1; count -= 1) {
    const views = held.slice(0, count);
    for (let step = 0; step <= reach; step += 2) {
      for (const row of [start - step, start + step]) {
        if (row < least || row > lowest || row < framed - reach) continue;
        if (views.every((view) => clear(row, view))) return row;
      }
    }
  }
  // With no clear row near, it still never starts above `least`: under the words, or under the person's window.
  return evenRow(Math.max(framed, least));
}

/**
 * When the glass around a lit line comes in (LOOK 3 and 5), for a view the camera lands on at `from` (the band's
 * seconds): from just before the move that brings it there (LOOK.move) and whole by the middle of it, while the lines
 * the moving window cuts are still small; at least LOOK.spot.fade long, but for a view there from the first frame.
 * `{ st, d }` in seconds, for ffmpeg's fade.
 */
export function glassFade(from) {
  const at = Math.max(0, Number(from) || 0);
  const st = Math.max(0, at - LOOK.move - 0.2);
  // A shot that opens on its close view (an opening's band, a cut straight to it) is glass from its first frame: a
  // fade there showed its neighbour lines crisp and cut by the window's edge for a third of a second. No fade at all
  // (`d` 0): a fade in starts from nothing on its first frame, so even one frame long it left frame 0 sharp (review of I8).
  if (at < 1 / CANVAS.fps) return { st: 0, d: 0 };
  const d = Math.max(LOOK.spot.fade, Math.min(0.6 * LOOK.move, at - st));
  return { st: Math.round(st * 1000) / 1000, d: Math.round(d * 1000) / 1000 };
}

/**
 * A recording band whose highlighter is already drawn on its first frame (`lit`, at 0): a question's answer (notes I8 1),
 * and the shot after it that goes on from it. Its caption's box no longer waits for it (`on` left out): it lands as its
 * word is said.
 */
export function litFromStart(recording) {
  const mark = recording?.camera?.mark;
  if (!mark) return recording;
  const { on, ...rest } = mark;
  return { ...recording, camera: { ...recording.camera, mark: { ...rest, at: 0, lit: true } } };
}

/**
 * Whether a question-and-answer opening draws its answer on its card rather than on the recording (notes I8 1): the cut
 * found no figure to light on the recording (`mark` null) and the opening has an answer to write.
 */
export const answerOnCard = (open, mark) => open?.style === 'ask' && !mark && Boolean(open.answer);

/**
 * Whether a shot goes on from the opening before it (review of I8): a question's answer showed this shot's own recording
 * lit, so the shot opens on its close view with its figure still lit, never back on a wide view with a second
 * highlighter. `before`: the opening's frame as frameOf set it (`asked`, the recording its answer showed).
 */
export const goesOnFrom = (before, visual) => Boolean(before?.asked && visual?.kind === 'footage' && before.asked === visual.file);

/** A band's top on an even row, never above the row asked for. */
export const evenRow = (row) => 2 * Math.ceil(Math.round(row) / 2);

/**
 * Where a view ends after drifting in by `amount` (a share of its size) about a point in recording px: the band's
 * top row and the subject's middle stay where they are, so nothing slides under the band's edge. A picture's push.
 */
export function driftView(view, anchor, amount = LOOK.drift) {
  const keep = 1 - amount;
  return { x: anchor.x - (anchor.x - view.x) * keep, y: anchor.y - (anchor.y - view.y) * keep, w: view.w * keep, h: view.h * keep };
}

/**
 * How fast a recording may play (TikTok: a demo sped up without saying so can mislead): never slower than it was
 * recorded, at most `fastest` times faster, and past `told` the band says so on screen.
 */
export const PLAYBACK = { fastest: 2, told: 1.15 };

/**
 * How the range of a recording (`{ from, to }`, seconds) plays under a shot of `seconds` (notes I1b 3): its end (where
 * the result shows) on the shot's last frames, at its own speed or up to `PLAYBACK.fastest` times faster to fit. A
 * range too long even then starts later; one shorter than the shot holds its last frame while the camera goes on
 * moving. `start` and `span` are what to read of the file, `hold` how long its last frame is held after it (half a
 * second to spare, so the shot never runs out of picture), `holds` whether the shot shows it held.
 */
export function playback({ from, to }, seconds) {
  const range = Math.max(0.2, to - from);
  const length = Math.max(1 / CANVAS.fps, seconds);
  const speed = clamp(range / length, 1, PLAYBACK.fastest);
  const span = Math.min(range, length * speed);
  const still = Math.max(0, length - span / speed);
  return { start: span < range ? Math.max(0, to - span) : from, span, speed, hold: still + 0.5, holds: still >= 1 / CANVAS.fps };
}

/** The moment of the file a shot shows at `at` seconds into it (see playback). */
export const recordedAt = (play, at) => play.start + Math.min(Math.max(0, at) * play.speed, play.span);

/**
 * The moments of a recording whose text is read for its figures (studio readFootageText): one every 1.5 s, as its
 * contact sheets show it to the planner, but one per stretch where nothing moves (its `screen.still`), plus its last
 * frame. A picture has one.
 */
export function textMoments(file) {
  const seconds = Number(file?.seconds) || 0;
  if (file?.kind !== 'video' || seconds <= 0) return [0];
  const still = Array.isArray(file.screen?.still) ? file.screen.still : [];
  const stretch = (at) => still.findIndex((part) => part.from <= at && at <= part.to);
  const moments = [];
  let last = null;
  for (let at = 0; at < seconds; at += 1.5) {
    const here = stretch(at);
    if (here >= 0 && here === last) continue;
    moments.push(Math.round(at * 100) / 100);
    last = here;
  }
  const end = Math.round(Math.max(0, seconds - 0.1) * 100) / 100;
  if (!moments.includes(end)) moments.push(end);
  return moments.slice(0, 60);
}

/** What the band says while a recording plays faster than it was recorded: "1.6x speed". Null at its own speed. */
export function speedText(speed, language = 'en') {
  if (!(speed > PLAYBACK.told)) return null;
  const words = labelsOf(language);
  const times = String(Math.round(speed * 10) / 10);
  return words.speed(words.comma ? times.replace('.', ',') : times);
}

/**
 * The height of the recording's letters in its own px over a range of it, from the reading of the footage (the median
 * of its seconds in the range, else the whole file's): what the camera makes readable. Null when unknown or no text.
 */
export function lettersOf(file, { from = 0, to = Infinity } = {}) {
  const screen = file?.screen;
  if (!screen) return null;
  const seconds = (Array.isArray(screen.per_second) ? screen.per_second : []).filter((entry) => num(entry?.at) !== null && entry.at >= Math.floor(from) && entry.at <= to && num(entry.letters) > 0);
  if (seconds.length) {
    const sorted = seconds.map((entry) => entry.letters).sort((a, b) => a - b);
    const middle = sorted.length >> 1;
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }
  return num(screen.letters) > 0 ? screen.letters : null;
}

/** A letter height on the canvas as the notes give it: whole px, and never "30 px" for text under 30 (camera.mjs). */
const notePx = (value) => (value < LEGIBLE.min ? Math.min(Math.round(value), LEGIBLE.min - 1) : Math.round(value));

/**
 * How large the line a shot is about is read (notes I7 4), by the height of its small letters (`xh`, screen.mjs) on the
 * canvas: `aim` when it can, never under `least` (a phone shows a paragraph of 20 px letters as grey, both judges said
 * so of every video). `at`: where that line sits down the readable window, so the lines just before it show above it
 * and a few after it below. `pad`: the room kept around the mark, in small letters. `wide`: how much larger than the
 * close view the view a shot opens on may be (its letters at half the size, about 22 px: still read as text).
 */
export const READING = { aim: 44, least: 34, at: 0.35, pad: 0.6, wide: 2, follow: 1.3 };

/**
 * The close view of a recording shot framed for reading (notes I7 3 and 4): the one line it is about, read at
 * READING.aim (down to READING.least so a mark fits), with its neighbours, and starting on a word: at the line's own
 * start when what is marked fits from there, else at the start of the word that leaves the mark whole with room after
 * it, never in the middle of one. A mark too long to fit at READING.least is still framed whole (LOOK 4), smaller, and
 * told. Down the window it sits at READING.at, moved as little as it takes to leave out lines in another language than
 * the ad's (`language`; each line's `lang`, read by ffmpeg's ocr) when it can.
 *
 * `lines`: the text lines of the frame the camera settles on, in recording px, each `{ x, y, w, h, xh }` with its
 * words' columns (`words`, `[[start, end]]` in recording px), and `lang` and `text` when read. The line is the one the
 * mark is on (`visual.mark`, fractions; a mark on no line found, a filled button, is its own line), else the line of
 * the focus that carries a figure (the one the shot says, `said`, first), else its first sentence-long line, lines in
 * the ad's language first; with no mark, that figure is framed as a mark would be, where the line's text puts it
 * (figureGuess). `window`: the readable window (readableWindow). Answers `{ view, spot, line, xh, size,
 * notes }` (`view` and `spot` in fractions: `spot` is the line as far as the view shows it, on whole words, what is lit;
 * `size` the small letters on the canvas) or null when no line of the frame has a measured size: then the camera frames
 * as before.
 */
export function readingView(visual, { lines, source, window, language = null, said = null, minView = CAMERA.minView }) {
  const all = (Array.isArray(lines) ? lines : []).filter((line) => [line?.x, line?.y, line?.w, line?.h, line?.xh].every((value) => Number.isFinite(value)) && line.xh > 0 && line.w > 0);
  if (!all.length || !(source?.width > 0) || !(source?.height > 0)) return null;
  const W = source.width;
  const H = source.height;
  const ad = String(language ?? '').slice(0, 2).toLowerCase() || null;
  const foreign = (line) => Boolean(ad && line.lang && line.lang !== ad);
  const focus = visual?.focus ? { x: visual.focus.x * W, y: visual.focus.y * H, w: visual.focus.w * W, h: visual.focus.h * H } : { x: 0, y: 0, w: W, h: H };
  // A mark is this view's only when it lies in its focus: a shot that moves on to its mark (`then`) reads it there.
  const marked = visual?.mark && Number.isFinite(visual.mark.w) ? { x: visual.mark.x * W, y: visual.mark.y * H, w: visual.mark.w * W, h: visual.mark.h * H } : null;
  const mark = marked && marked.x + marked.w / 2 >= focus.x && marked.x + marked.w / 2 <= focus.x + focus.w && marked.y + marked.h / 2 >= focus.y && marked.y + marked.h / 2 <= focus.y + focus.h ? marked : null;
  let line = null;
  if (mark) {
    line = lineOfMark(mark, all);
    // A mark on what the line finder did not take for a line (a filled button, "Allow once"): the mark is the line,
    // read at the size of the letters nearest it.
    if (!line) {
      const middle = mark.y + mark.h / 2;
      const near = all.reduce((best, one) => (Math.abs(one.y + one.h / 2 - middle) < Math.abs(best.y + best.h / 2 - middle) ? one : best));
      line = { x: mark.x, y: mark.y, w: mark.w, h: mark.h, xh: near.xh, words: [[mark.x, mark.x + mark.w]] };
    }
  }
  // With no mark, the figure of the line it reads is aimed at as a mark would be, where its text puts it: a long line
  // read from its start at the reading size showed its first words and never its figures ("mis redes por mí", b4).
  line ??= aboutLine(all, focus, { foreign, said });
  if (!line) return null;
  const aim = mark ?? figureGuess(line, said);
  const notes = [];
  const xh = line.xh;
  // Canvas px for a recording px: the aim, less while the mark and its room do not fit across, never under the least
  // unless the mark needs it; never a view smaller than the camera's smallest (the picture turns soft) nor larger than
  // the recording.
  const pad = READING.pad * xh;
  // The mark on whole words: a box drawn a little short or a little long of a word never cuts it (LOOK 3).
  const span = aim ? wordSpan(aim, line) : null;
  // The scale a view needs, starting at `start`, to hold the mark and the room the camera keeps after it (camera.mjs
  // ROOM): canvas px for a recording px. Without a mark, any.
  const most = READING.aim / xh;
  const least = READING.least / xh;
  const needs = (start) => (span ? (window.w * (1 - ROOM)) / Math.max(1, span.to + pad - start) : Infinity);
  // Where reading starts: the line's start, else the start of a word before the mark. The first that reads at the aim
  // (the most of the line before the mark), else the nearest the mark that reads at the least; with neither, the
  // mark's first word, at the size that holds the mark whole.
  const starts = [...new Set([line.x, ...(Array.isArray(line.words) ? line.words.map(([start]) => start) : [])])]
    .filter((start) => start >= line.x - 1e-6 && (!span || start <= span.from + 1e-6))
    .sort((a, b) => a - b);
  const begin = starts.find((start) => needs(start) >= most) ?? [...starts].reverse().find((start) => needs(start) >= least) ?? (span ? span.from : null);
  let scale = begin === null ? most : Math.min(most, needs(begin));
  scale = Math.min(scale, window.w / (minView * W), window.h / (minView * H));
  scale = Math.max(scale, window.w / W, window.h / H);
  const vw = window.w / scale;
  const vh = window.h / scale;
  const size = Math.round(xh * scale * 10) / 10;
  if (size < READING.least) notes.push(`its text reads at ${Math.round(size)} px, under the ${READING.least} px a phone needs, ${span ? 'to keep what is marked whole' : 'even as close as the camera goes'}. Record the screen zoomed in.`);
  // A sliver of the gap before the first letter, so it does not touch the window's side.
  const edge = 4 / scale;
  let left = (begin === null ? line.x : begin) - edge;
  left = clamp(left, 0, W - vw);
  // Down: the line at READING.at, or as near it as leaves out the lines in another language.
  const preferred = line.y + line.h / 2 - READING.at * vh;
  const lowest = line.y + line.h + pad - vh;
  const highest = line.y - pad;
  const shows = (top, one) => one.y < top + vh && one.y + one.h > top && one.x < left + vw && one.x + one.w > left;
  let top = clamp(preferred, Math.max(0, lowest), Math.min(H - vh, highest));
  if (all.some(foreign)) {
    const tops = [top, ...all.filter(foreign).flatMap((one) => [one.y + one.h + 2, one.y - vh - 2])].map((at) => clamp(at, Math.max(0, lowest), Math.min(H - vh, highest)));
    const cost = (at) => all.filter((one) => foreign(one) && shows(at, one)).length * 1e6 + Math.abs(at - preferred);
    top = tops.reduce((best, at) => (cost(at) < cost(best) ? at : best), top);
    if (all.some((one) => foreign(one) && shows(top, one))) notes.push('its frame still shows text in another language than the ad\'s: choose a range whose text is in the language of the ad, or record it again.');
  }
  top = clamp(top, 0, H - vh);
  const round4 = (value) => Math.round(value * 1e4) / 1e4;
  // Not rounded: the camera plays the view in the window's exact shape.
  const view = { x: left / W, y: top / H, w: vw / W, h: vh / H };
  // What is lit: the line from where the view starts reading it to the last whole word the view shows with room for
  // the box around it (never half a word at the window's edge, past x 960), the marked words always.
  const from = Math.max(line.x, left + edge);
  const shown = left + vw - 24 / scale;
  const ends = (Array.isArray(line.words) ? line.words : []).map(([, end]) => end).filter((end) => end > from && end <= shown);
  let to = ends.length ? Math.max(...ends) : Math.min(line.x + line.w, shown);
  if (span && span.to <= left + vw) to = Math.max(to, span.to);
  const spot = { x: round4(from / W), y: round4(line.y / H), w: round4(Math.max(0, to - from) / W), h: round4(line.h / H) };
  return { view, spot, line: { x: line.x, y: line.y, w: line.w, h: line.h }, xh, size, notes };
}

/** The line a mark (recording px) lies on: the one it covers most of, or null. */
function lineOfMark(mark, lines) {
  const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return lines.reduce((best, one) => (overlap(one, mark) > (best ? overlap(best, mark) : 0) ? one : best), null);
}

/**
 * The line of a focus a shot with no mark is about: the one with a figure the shot says (`said`), else the one with
 * the most figures (the answer, not the tool step above it: notes I7, b4 read "Used Upload-Post MCP"), else its first
 * line at least 60 % as long as its longest (a sentence, not a heading). Lines in the ad's language first.
 */
function aboutLine(lines, focus, { foreign, said }) {
  const overlaps = (one) => Math.min(one.x + one.w, focus.x + focus.w) > Math.max(one.x, focus.x);
  const inside = lines.filter((one) => one.y + one.h / 2 >= focus.y && one.y + one.h / 2 <= focus.y + focus.h && overlaps(one)).sort((a, b) => a.y - b.y || a.x - b.x);
  const own = inside.filter((one) => !foreign(one));
  const pool = own.length ? own : inside;
  if (!pool.length) return null;
  const named = new Set(figuresOfText(said ?? ''));
  const figures = (one) => figuresOfText(one.text ?? '');
  const saying = pool.find((one) => figures(one).some((figure) => named.has(figure)));
  if (saying) return saying;
  const most = pool.reduce((best, one) => (figures(one).length > figures(best).length ? one : best));
  if (figures(most).length) return most;
  const longest = Math.max(...pool.map((one) => one.w));
  return pool.find((one) => one.w >= 0.6 * longest) ?? pool[0];
}

/**
 * Where a line's figure is, guessed from its text (`line.text`, read by ocr) as a share of its width: the figure the shot
 * says (`said`) or its first, with the word after it ("1,922 views"). Letters are not all as wide, so it is near, not
 * exact; wordSpan then takes the words it covers whole. Null without text or figure.
 */
function figureGuess(line, said) {
  const text = String(line?.text ?? '');
  if (!text || !(line.w > 0)) return null;
  const named = new Set(figuresOfText(said ?? ''));
  const found = [...text.matchAll(/\d[\d,.]*[%+]?(?:\s+\p{L}+)?/gu)];
  const pick = found.find((one) => named.has(figuresOfText(one[0])[0])) ?? found[0];
  if (!pick) return null;
  const share = (at) => (at / text.length) * line.w;
  return { x: line.x + share(pick.index), y: line.y, w: Math.max(1, share(pick[0].length)), h: line.h };
}

/**
 * A mark (recording px) on whole words of its line: each word it covers a quarter of or more is taken whole, one it
 * only grazes is left out (a box that ends 3 px into "and" does not light it). A side never moves further than half
 * the mark or six small letters: where the words of a line ran together, the "word" is the whole line. `{ from, to }`
 * in recording px.
 */
export function wordSpan(mark, line) {
  const from = mark.x;
  const to = mark.x + mark.w;
  const words = Array.isArray(line?.words) ? line.words : [];
  const covered = ([start, end]) => Math.max(0, Math.min(end, to) - Math.max(start, from)) / Math.max(1, end - start);
  const taken = words.filter((word) => covered(word) >= 0.25);
  if (!taken.length) return { from, to };
  const reach = Math.max(mark.w / 2, 6 * (line.xh > 0 ? line.xh : mark.h / 2));
  const start = Math.min(...taken.map(([one]) => one));
  const end = Math.max(...taken.map(([, one]) => one));
  return { from: Math.abs(start - from) <= reach ? start : from, to: Math.abs(end - to) <= reach ? end : to };
}

/**
 * A planner's mark (fractions) stretched or trimmed to the whole words of the line it lies on (`lines` in recording
 * px, as readingView takes them), so the highlighter never ends inside a word ('.../m|cp'). Unchanged without a line.
 */
export function markOnWords(mark, lines, source) {
  if (!mark || !Array.isArray(lines) || !(source?.width > 0)) return mark;
  const W = source.width;
  const box = { x: mark.x * W, y: mark.y * source.height, w: mark.w * W, h: mark.h * source.height };
  const line = lineOfMark(box, lines.filter((one) => Array.isArray(one?.words) && one.words.length));
  if (!line) return mark;
  const span = wordSpan(box, line);
  return { ...mark, x: span.from / W, w: (span.to - span.from) / W };
}

/**
 * The camera of one recording shot in its band (LOOK 4, notes I1b 1-4): camera.mjs's path, its views shaped to the
 * readable window of a band framed for `framed`, on the shot's own clock (`seconds` long, `words` timed from its
 * start), made readable with the letters of its range, moving in LOOK.move. `file` is the footage entry (size and
 * reading); `lines`, the text lines of a frame of it (recording px) when one was read, so a view narrowed to be read
 * starts at its first line; `hold`, as cameraPath takes it. The path's `notes` say what it could not do as planned and
 * what it changed (a view framed tighter so it can be read, a mark it cannot keep clear of the app), naming the shot
 * `shot`.
 */
export function shotCamera(visual, { file, seconds, words = [], framed = LOOK.band.top, shot = 'This shot', hold, lines = null, thenLines = null, language = null, tight = false, follows = false }) {
  const source = { width: file.width, height: file.height };
  const window = readableWindow(framed);
  const screen = { width: window.w, height: window.h };
  const aspect = screen.width / screen.height;
  const letters = file.kind === 'video' ? lettersOf(file, visual) : lettersOf(file);
  const based = cameraPlan(visual, { letters, source, window, lines });
  // With the lines of the frame measured, the close view is the line it is about, read at phone size (notes I7 4): it
  // opens wide on the planner's view (or the whole focus around the line) and pushes in to it.
  const said = words.map((word) => word.text).join(' ');
  const reading = visual?.focus ? readingView(visual, { lines, source, window, language, said }) : null;
  // A second view is read the same way, on the lines of the frame it settles on.
  const second = visual?.then && thenLines ? readingView({ focus: visual.then, mark: visual.mark }, { lines: thenLines, source, window, language, said }) : null;
  // The view it opens on: an opening's band (`tight`) starts on the line it reads, so its figure reads from the first
  // frame (notes I7 4); the shot right after an opening (`follows`) opens no wider than READING.follow times it, so the
  // ad never cuts from its promise to a dim wall of small text (notes I9 7); any other shot no wider than READING.wide
  // times, so its text never shrinks to grey before the push.
  const opening = reading ? (tight ? reading.view : capWide(visual.wide ? shapeView(visual.wide, aspect, source) : aroundWide(visual.focus, reading.view, aspect, source), reading.view, reading.size, follows ? READING.follow : READING.wide)) : null;
  // With no line measured, the shot after an opening still opens near its close view (notes I9 7).
  const near = !reading && follows && based?.wide && based?.focus ? { ...based, wide: capWide(based.wide, based.focus, READING.aim, READING.follow) } : based;
  const planned = reading || second ? { ...near, ...(reading ? { focus: reading.view, wide: opening } : {}), ...(second ? { then: { ...second.view, ...(visual.then.on ? { on: visual.then.on } : {}) } } : {}) } : near;
  // The wide view cameraPlan opens on is OpenAdStudio's own: only one the plan asked for is told when it is not shown.
  const path = cameraPath(planned, { seconds, words, window: screen, source, letters, shot, settle: LOOK.move, asked: Boolean(visual?.wide) && !(reading && tight), ...(hold === undefined ? {} : { hold }) });
  const notes = [];
  // SPEC 2.2: a view narrowed so its text reads is told, with the sizes before and after (camera.mjs words it so).
  const onCanvas = (view) => (letters * screen.height) / (view.h * source.height);
  for (const note of reading?.notes ?? []) notes.push(`${shot}: ${note}`);
  for (const note of second?.notes ?? []) notes.push(`${shot} (second view): ${note}`);
  for (const [name, who] of [['focus', shot], ['then', `${shot} (second view)`]]) {
    if ((reading && name === 'focus') || (second && name === 'then')) continue;
    if (!letters || !visual?.[name] || !planned?.[name] || planned[name] === visual[name]) continue;
    const before = onCanvas(shapeView(visual[name], screen.width / screen.height, source));
    const after = onCanvas(planned[name]);
    if (Math.round(before * 10) / 10 < LEGIBLE.min && after >= LEGIBLE.min) notes.push(`${who} was framed tighter so its text can be read: ${notePx(before)} px before, ${notePx(after)} px now.`);
  }
  notes.push(...path.notes);
  // The mark lands inside LOOK 4's limits and stays there while its view holds. cameraPath lands it on its word
  // whenever the camera shows it whole, the wide view too, where it may sit at the screen's edge: it then waits for
  // the nearest view that holds it inside them. When none does (the recording's edge stops the camera from moving it
  // further in), the planner is told, so they mark something nearer the middle.
  let mark = path.mark;
  if (mark) {
    const { stays } = cameraStays(path.keys, seconds);
    const inside = (view) => {
      const box = onBand(mark.rect, view, { source, top: framed, framed });
      const right = box.y + box.h > SAFE.column.top ? LOOK.text.column : LOOK.text.right;
      return box.x >= LOOK.text.left - 1 && box.x + box.w <= right + 1;
    };
    const stay = stays.find((one) => mark.at >= one.from - 1e-6 && mark.at <= one.to + 1e-6);
    if (!stay || !inside(viewAt(path.keys, mark.at)) || !inside(stay.end)) {
      const windows = stays
        .filter((one) => inside(one.view) && inside(one.end) && one.to - TAIL >= Math.max(one.from, FIRST_MARK) - 1e-9)
        .map((one) => [Math.max(one.from, FIRST_MARK), one.to - TAIL]);
      if (windows.length) {
        const at = windows.map(([from, to]) => Math.min(to, Math.max(from, mark.at))).reduce((a, b) => (Math.abs(b - mark.at) < Math.abs(a - mark.at) ? b : a));
        const on = visual.mark?.on;
        const late = Math.round((at - mark.at) * 10) / 10;
        if (on && Math.abs(at - mark.at) > LOOK.move) notes.push(`${shot}: the mark lands ${Math.abs(late)} s ${late > 0 ? 'after' : 'before'} “${String(on).slice(0, 40)}” is said, when the camera shows it.`);
        mark = { ...mark, at: Math.round(at * 1000) / 1000 };
      } else notes.push(`${shot}: its mark is too near the side of the recording for the camera to keep it clear of the app's buttons and the screen's edge. Mark something nearer the middle of the screen.`);
    }
  }
  // `spot`: what is lit on the close view (the line it reads), when it was framed for reading; else the focus is.
  // A spot with no width (a mark the view could not reach on its line) lights nothing: the focus is lit instead.
  const lit = (one) => (one && one.w > 0 && one.h > 0 ? one : null);
  return { ...path, mark, notes, source, framed, letters, seconds, spot: lit(reading?.spot), thenSpot: lit(second?.spot), reading: reading ? { size: reading.size, xh: reading.xh } : null };
}

/** The least a wide view is larger than the close view it pushes in to (capWide). */
const WIDE_LEAST = 1.15;

/**
 * A wide view no larger than READING.wide (or `cap`) times the close view it pushes in to, holding it, as near the wide
 * view's own middle as that allows (fractions of the recording, in the close view's shape).
 */
export function capWide(wide, close, size = READING.aim, cap = READING.wide) {
  // Never wider than leaves its letters at half the reading size (22 px), whatever the close view reads at: a close view
  // held to 27 px by a long mark opened on the whole dialog at 13 px (notes I8 5, "Add custom connector" at h1 9 s).
  // A push of WIDE_LEAST at the least, so the shot still moves in. `cap`: the most it may be, READING.wide unless a
  // shot right after an opening asks for less (READING.follow).
  const most = clamp((size * cap) / READING.aim, Math.min(WIDE_LEAST, cap), cap);
  if (!(wide?.w > most * close.w)) return wide;
  const w = Math.min(1, most * close.w);
  const h = Math.min(1, most * close.h);
  const x = clamp(clamp(wide.x + wide.w / 2 - w / 2, close.x + close.w - w, close.x), 0, 1 - w);
  const y = clamp(clamp(wide.y + wide.h / 2 - h / 2, close.y + close.h - h, close.y), 0, 1 - h);
  return { x, y, w, h };
}

/** The wide view a shot framed for reading opens on: the planner's whole focus and the close view, in shape, holding the close view. */
function aroundWide(focus, close, aspect, source) {
  const wide = wideView(around(focus, close), aspect, source);
  return { ...wide, x: clamp(wide.x, close.x + close.w - wide.w, close.x), y: clamp(wide.y, close.y + close.h - wide.h, close.y) };
}

/**
 * Where a mark may reach on the canvas as the camera arrives on it, for the creep of the hold that follows (up to
 * CAMERA.drift closer, about the middle of the readable window) to leave it inside `limit`.
 */
const beforeCreep = (limit, middle) => middle + (limit - middle) * (1 - CAMERA.drift);

/**
 * The views a recording shot is given to frame (notes I1b 1, LOOK 4), worked out where cameraPath would take them
 * otherwise, for what only the band knows:
 * - Where reading starts. The planner puts a focus's top left just left of where the text starts, and is told a
 *   paragraph running out at the right or at the bottom reads as a close-up. So a focus too large to read at its size
 *   gives way to the view of the size that reads (LEGIBLE.good) from its left, which the window puts at x 136, and
 *   down from its first line of text (`lines`, when a frame was read; else its top), so it never opens on blank rows
 *   above the text. Narrowed about its middle (SPEC 2.2) it could lose the first lines, where an answer's figures are.
 *   On a side it does not fill, it is centred.
 * - Where the mark lands on the screen. The view the mark belongs to keeps it inside x 136 to 944 on the canvas (LOOK
 *   4; `LOOK.text.column` below SAFE.column.top, the same since notes I7 4), with the room cameraPath keeps around a mark and the
 *   creep of the hold: first by framing less tight, while the text stays at LEGIBLE.min or more; then by moving the
 *   view across, and down when that lifts a wide mark above y 840, as little as it takes. A mark the planned view
 *   leaves out is taken in first.
 * A view changed here is already in the window's shape, so cameraPath only plays it; the shot still opens wide on the
 * planner's whole focus, moved as little as it takes to hold the close view, so the camera only closes in.
 * `window`: the readable window on the canvas, `{ x, y, w, h }` (readableWindow). `lines`: `[{ x, y, w, h }]` in
 * recording px, or null. Unknown letters, or a focus that reads and holds no mark, change nothing.
 */
export function cameraPlan(visual, { letters, source, window, lines = null }) {
  if (!visual?.focus) return visual;
  const screen = { width: window.w, height: window.h };
  const aspect = screen.width / screen.height;
  const shape = (aspect * source.height) / source.width;
  const known = Number.isFinite(letters) && letters > 0;
  const mark = visual.mark ?? null;
  const cover = (box) => {
    const across = Math.min(box.x + box.w, mark.x + mark.w) - Math.max(box.x, mark.x);
    const down = Math.min(box.y + box.h, mark.y + mark.h) - Math.max(box.y, mark.y);
    return across > 0 && down > 0 ? (across * down) / (mark.w * mark.h) : -Math.hypot(Math.max(0, -across), Math.max(0, -down));
  };
  // The mark belongs to the view whose box covers more of it, as cameraPath decides.
  const best = mark ? Math.max(cover(visual.focus), visual.then ? cover(visual.then) : -Infinity) : 0;
  const inFrame = (view) => ({ ...view, x: clamp(view.x, 0, Math.max(0, 1 - view.w)), y: clamp(view.y, 0, Math.max(0, 1 - view.h)) });
  // Recording widths (fractions) per canvas px, in a view `h` tall.
  const perPx = (h) => (h * shape) / screen.width;
  const middle = { x: window.x + window.w / 2, y: window.y + window.h / 2 };

  /** Where reading starts down a box, for a view `h` tall: its first line of text, with half a letter above it. */
  const readFrom = (box, h) => {
    const inside = (Array.isArray(lines) ? lines : []).filter((line) => {
      const centre = (line.y + line.h / 2) / source.height;
      return centre >= box.y && centre <= box.y + box.h && (line.x + line.w) / source.width > box.x && line.x / source.width < box.x + box.w;
    });
    if (!inside.length) return box.y;
    const top = Math.min(...inside.map((line) => line.y)) / source.height - (known ? letters / 2 / source.height : 0);
    return clamp(top, box.y, box.y + box.h - h);
  };

  /** `view` with the mark clear of the app and of the window's sides, and the line it is in starting at x 136 (see above). */
  const clear = (view, box) => {
    const room = ROOM * window.w;
    // The free part of the canvas for the mark as the camera arrives: inside LOOK 2's limits once the hold has crept
    // (the creep carries what is right of the middle further right), and with the room cameraPath keeps around a
    // mark, so it moves nothing.
    const left = Math.max(beforeCreep(LOOK.text.left, middle.x), window.x + room) + 1;
    const rightOf = (low) => Math.min(beforeCreep(low > SAFE.column.top ? LOOK.text.column : LOOK.text.right, middle.x), window.x + window.w - room) - 1;
    // The lowest the mark's bottom reaches on the canvas while the view holds: as it arrives when it is above the
    // window's middle (the creep lifts it), once it has crept when below.
    const lowest = (at) => {
      const arrives = window.y + ((mark.y + mark.h - at.y) * window.h) / at.h;
      return Math.max(arrives, middle.y + (arrives - middle.y) / (1 - CAMERA.drift));
    };
    // Whether the mark can land between `left` and `limit` in a view of this size, inside the recording.
    const across = (at, limit) => {
      const unit = perPx(at.h);
      const low = mark.x + mark.w - (limit - window.x) * unit;
      return low <= mark.x - (left - window.x) * unit && low <= 1 - at.w + 1e-9;
    };
    const roomy = (at) => mark.h + 2 * 0.08 * at.h <= at.h;
    const placed = (at) => (roomy(at) ? clamp(at.y, mark.y + mark.h + 0.08 * at.h - at.h, mark.y - 0.08 * at.h) : mark.y + mark.h / 2 - at.h / 2);
    /**
     * `at` moved up or down to keep room above and below the mark, more than cameraPath keeps; and when the mark cannot
     * stay left of the app's buttons (too wide, or the recording's edge stops the view), moved to land it above them,
     * where it may reach x 944: its bottom at y 839 as it lands (the creep then lifts it). A view too tall to do that
     * inside the recording is framed tighter, while the mark still fits between x 136 and 944.
     */
    const settle = (at) => {
      const next = inFrame({ ...at, y: placed(at) });
      if (!roomy(next) || SAFE.column.top >= middle.y || lowest(next) <= SAFE.column.top || across(next, rightOf(Infinity))) return next;
      const share = (SAFE.column.top - 1 - window.y) / window.h;
      const tallest = (1 - mark.y - mark.h) / (1 - share);
      const least = (mark.w * screen.width) / ((rightOf(0) - left) * shape);
      const sized = next.h > tallest && tallest >= least && roomy({ h: tallest }) ? inFrame({ x: next.x, y: next.y, w: tallest * shape, h: tallest }) : next;
      const lifted = mark.y + mark.h - share * sized.h;
      return inFrame({ ...sized, y: lifted <= mark.y - 0.08 * sized.h ? Math.max(placed(sized), lifted) : placed(sized) });
    };
    // Where reading starts on the mark's line, and the tallest view whose text still reads.
    const start = Math.min(box.x, mark.x);
    const most = known ? Math.min(1, 1 / shape, (letters * screen.height) / (LEGIBLE.min * source.height)) : view.h;
    let next = view;
    for (let pass = 0; pass < 3; pass += 1) {
      // Less tight until the span from where reading starts to the mark's end fits between x 136 and its limit.
      const needed = ((mark.x + mark.w - start) * screen.width) / ((rightOf(lowest(next)) - window.x) * shape);
      if (needed > next.h) {
        const h = Math.max(next.h, Math.min(needed, most));
        next = inFrame({ x: next.x, y: next.y, w: h * shape, h });
      }
      next = settle(next);
      // Then across: reading starts at the window's left side when the mark allows it, else as little off it as the
      // mark needs.
      let unit = perPx(next.h);
      let low = mark.x + mark.w - (rightOf(lowest(next)) - window.x) * unit;
      // The recording's right edge stops the view short of that: framed tighter, the mark moves left (its distance
      // from the edge grows on the canvas), as long as the view still holds it whole.
      if (low > 1 - next.w + 1e-9 && mark.x + mark.w < 1) {
        const w = Math.min(next.w, (window.w * (1 - mark.x - mark.w)) / (window.x + window.w - rightOf(lowest(next))));
        if (w >= (window.w * (1 - mark.x)) / (window.x + window.w - left) && roomy({ h: w / shape })) {
          next = settle(inFrame({ x: 1 - w, y: next.y, w, h: w / shape }));
          unit = perPx(next.h);
          low = mark.x + mark.w - (rightOf(lowest(next)) - window.x) * unit;
        }
      }
      const high = mark.x - (left - window.x) * unit;
      next = inFrame({ ...next, x: low <= high ? clamp(Math.min(next.x, start), low, high) : (low + high) / 2 });
    }
    return next;
  };

  const plan = (box) => {
    const holds = Boolean(mark) && cover(box) >= best;
    const shaped = shapeView(box, aspect, source);
    let view = shaped;
    // Narrowed to LEGIBLE.good on the same rounded figure as tightenView; a view that holds a mark may then be widened
    // back for it (below), which tightenView allows down to LEGIBLE.min.
    if (known && Math.round(((letters * screen.height) / (shaped.h * source.height)) * 10) / 10 < LEGIBLE.good) {
      const h = Math.min(shaped.h, Math.max(CAMERA.minView, CAMERA.minView / shape, (letters * screen.height) / (LEGIBLE.good * source.height)));
      const w = h * shape;
      view = inFrame({ x: box.w > w ? box.x : box.x + box.w / 2 - w / 2, y: box.h > h ? readFrom(box, h) : box.y + box.h / 2 - h / 2, w, h });
    }
    if (!holds) return view === shaped ? null : view;
    // The mark this view is to show, placed clear of the app: the view moves to take it in when it leaves some of it
    // out, and is framed less tight only as far as the mark needs.
    return clear(view, box);
  };
  const focus = plan(visual.focus);
  const then = visual.then ? plan(visual.then) : null;
  if (!focus && !then) return visual;
  // The wide view of the whole focus, held around the close view.
  const opening = (close) => {
    const wide = wideView(around(visual.focus, close), aspect, source);
    return { ...wide, x: clamp(wide.x, close.x + close.w - wide.w, close.x), y: clamp(wide.y, close.y + close.h - wide.h, close.y) };
  };
  return {
    ...visual,
    ...(focus ? { focus, ...(visual.wide ? {} : { wide: opening(focus) }) } : {}),
    ...(then ? { then: { ...then, ...(visual.then.on ? { on: visual.then.on } : {}) } } : {}),
  };
}

/** The smallest box that holds both. */
const around = (one, other) => {
  const x = Math.min(one.x, other.x);
  const y = Math.min(one.y, other.y);
  return { x, y, w: Math.max(one.x + one.w, other.x + other.w) - x, h: Math.max(one.y + one.h, other.y + other.h) - y };
};

const sameView = (a, b) => ['x', 'y', 'w', 'h'].every((side) => Math.abs(a[side] - b[side]) < 1e-9);

/**
 * How a path spends its shot: the wide view it opens on and until when (null when it opens tight), then each view it
 * settles on, from the moment it arrives (`from`, when its light comes on) to the moment it starts to leave or the
 * shot ends (`to`), with the view it arrives on and the one it has crept to by then.
 */
export function cameraStays(keys, seconds) {
  const list = Array.isArray(keys) ? keys : [];
  let first = 0;
  let wide = null;
  if (list.length > 1 && !list[1].drift) {
    const held = sameView(list[1].view, list[0].view);
    wide = { from: 0, to: held ? list[1].at : 0, view: list[0].view };
    first = held ? 2 : 1;
  }
  const stays = [];
  for (let index = first; index < list.length; index += 1) {
    if (list[index].drift) continue;
    let last = index;
    while (list[last + 1]?.drift) last += 1;
    stays.push({ from: list[index].at, to: list[last + 1] ? list[last].at : Math.max(list[last].at, seconds), view: list[index].view, end: list[last].view });
  }
  return { wide, stays };
}

/** The views a band's top must fall between lines in, most important first: every view settled on, as it arrives and as it leaves, then the wide one. */
export const heldViews = (keys, seconds) => {
  const { wide, stays } = cameraStays(keys, seconds);
  return [...stays.flatMap((stay) => [stay.view, stay.end]), ...(wide ? [wide.view] : [])];
};

/**
 * How long the tight view of the glimpse an opening starts on must stay for the camera to open wide first: the time
 * its mark needs to draw and be seen (camera.mjs TAIL), so the glimpse moves from wide to tight (LOOK 6).
 */
export const LEAD_HOLD = TAIL;

/**
 * A mark that may not land before `after` (the band of an opening on the result is still rising until then): moved
 * there, or left out when that leaves too little of the shot to draw it and see it (TAIL). Never a mark landing out of
 * sight, nor its tick.
 */
export function markAfter(mark, after, seconds) {
  if (!mark || !(mark.at < after)) return mark;
  return after <= seconds - TAIL + 1e-9 ? { ...mark, at: after } : null;
}

/**
 * The lowest the lit lines reach on the canvas in any view the camera settles on, as it arrives and once it has
 * crept (`lights`: `[{ spot, views }]`, the spot in fractions of the recording): what the person's window must stay
 * under (LOOK 6), for a second view lower on the screen too. Null with nothing lit.
 */
export function litBottom(lights, { source, framed = LOOK.band.top }) {
  let lowest = null;
  for (const { spot, views } of lights) {
    for (const view of views) {
      const box = onBand(spot, view, { source, top: framed, framed });
      lowest = Math.max(lowest ?? -Infinity, Math.round(box.y + box.h));
    }
  }
  return lowest;
}

/** What a recording shot's band says about its speed ("1.6x speed"), or null at its own speed (see playback). */
export const shotSpeed = (segment, language = 'en') => (segment.visual?.kind === 'footage' && segment.visual.to > segment.visual.from ? speedText(playback(segment.visual, segment.seconds).speed, language) : null);

/**
 * The rounded box the highlighter fills (LOOK 5): the figure's ink (fractions, snapped by screen.mjs) with room around
 * it, as the key-word boxes have around their words, in whole recording px and inside the recording. `room`: how far
 * the nearest other ink is on the left and on the right, in recording px, when it is known (a figure read in its
 * line): the box stops 2 px short of it, so a comma after the figure or the word before it stays out.
 */
export function markBox(ink, source, room = null) {
  const tall = ink.h * source.height;
  const padY = Math.round(0.18 * tall);
  const pad = (side) => Math.round(Math.min(0.24 * tall, Number.isFinite(room?.[side]) ? Math.max(0, room[side] - 2) : Infinity));
  const x0 = Math.max(0, Math.floor(ink.x * source.width) - pad('left'));
  const y0 = Math.max(0, Math.floor(ink.y * source.height) - padY);
  const x1 = Math.min(source.width, Math.ceil((ink.x + ink.w) * source.width) + pad('right'));
  const y1 = Math.min(source.height, Math.ceil((ink.y + ink.h) * source.height) + padY);
  return { x: x0, y: y0, w: Math.max(2, x1 - x0), h: Math.max(2, y1 - y0) };
}

/**
 * A planned mark as the highlighter draws it (fractions): snapped to the ink it covers (screen.mjs snapToInk) while
 * that stays about the box the planner drew. A snap that grew it to the outline of a field or a panel around the words
 * (much wider than the box, or taller by more than half its height) is not what was meant, nor one off the box: the
 * planner's box is kept. `source`: the recording's size in px.
 */
export function snappedMark(asked, snapped, source) {
  const sized = (box) => box && [box.x, box.y, box.w, box.h].every(Number.isFinite) && box.w > 0 && box.h > 0;
  if (!sized(snapped) || !sized(asked)) return asked;
  const tall = asked.h * source.height;
  const wider = (snapped.w - asked.w) * source.width;
  const taller = (snapped.h - asked.h) * source.height;
  const apart = snapped.x + snapped.w <= asked.x || asked.x + asked.w <= snapped.x || snapped.y + snapped.h <= asked.y || asked.y + asked.h <= snapped.y;
  return apart || wider > Math.max(0.5 * asked.w * source.width, 3 * tall) || taller > Math.max(0.6 * tall, 8) ? asked : snapped;
}

/** A sound is heard as its moment when it starts this much before it (sound.mjs: a whoosh is brightest 0.2 s in). */
const WHOOSH_LEAD = 0.2;

/**
 * The sounds a shot asks for, on the video's clock (LOOK 8, notes I1b 8): a whoosh 0.2 s before each move of its
 * camera (the creep of a hold is not a move), a tick when its highlighter or one of its key-word boxes lands, a pop
 * when the figure of an opening on the result appears. `boxes` are the moments its key-word boxes land (buildAss
 * gives them). Nothing plays them yet: the sound stage reads `segment.events`.
 */
export function shotEvents(segment, { boxes = [], sounds = [], fps = CANVAS.fps } = {}) {
  const events = [];
  const add = (at, kind) => {
    if (Number.isFinite(at)) events.push({ at: Math.round(Math.max(0, at) * 1000) / 1000, kind });
  };
  // The band of an opening of stage I2 runs on its own clock, from the moment it rises (`offset`).
  for (const [camera, offset] of [[segment.frame?.lead?.camera, 0], [segment.frame?.recording?.camera, segment.frame?.recording?.offset ?? 0]]) {
    if (!camera) continue;
    for (const move of cameraMoves(camera.keys)) add(segment.start + offset + move.from - WHOOSH_LEAD, 'whoosh');
    // A highlighter already drawn on the first frame (a question's answer, the shot that goes on from it) lands nothing.
    if (camera.mark && !camera.mark.lit) add(segment.start + offset + camera.mark.at - LOOK.key.early, 'tick');
  }
  for (const at of boxes) add(at, 'tick');
  // What an opening asks for as it is drawn: keys while typing, a pop as a word or an answer lands, a strike.
  for (const sound of sounds) add(sound.at, sound.kind);
  if (segment.lead && figureIn(segment.lead.show)) add(segment.start, 'pop');
  // One sound for a highlighter and the box of its word, which land on the same frame.
  const kept = [];
  for (const event of events.sort((one, other) => one.at - other.at || one.kind.localeCompare(other.kind))) {
    if (!kept.some((other) => other.kind === event.kind && Math.abs(other.at - event.at) < 1 / fps - 1e-9)) kept.push(event);
  }
  return kept;
}

/** Every shot's `events` (see shotEvents), with the moments buildAss landed its key-word boxes (its `landed`). */
export function withEvents(timeline, landed = []) {
  for (const segment of timeline.segments) {
    // A shot a scene drew asks for the sounds its scene.json names, on its own clock (notes I5 10).
    if (segment.drawn === 'scene') {
      segment.events = (segment.sceneEvents ?? []).map((event) => ({ at: Math.round((segment.start + event.at) * 1000) / 1000, kind: event.kind }));
      continue;
    }
    const mine = landed.filter((box) => box.id === segment.id);
    segment.events = shotEvents(segment, { boxes: mine.filter((box) => !box.kind).map((box) => box.at), sounds: mine.filter((box) => box.kind), fps: timeline.fps });
  }
  return timeline;
}

/**
 * Has the words of `on` in a line's tokens land at `at` (the moment the highlighter on them lands), when the line says
 * them: the box of a key word the highlighter marks lands with it. The key words after them in the same phrase land
 * no sooner, so the phrase still grows from left to right.
 */
function landOn(tokens, on, at) {
  const wanted = bare(on);
  if (!wanted) return;
  for (let first = 0; first < tokens.length; first += 1) {
    let joined = '';
    for (let next = first; next < tokens.length && wanted.startsWith(joined + bare(tokens[next].text)); next += 1) {
      joined += bare(tokens[next].text);
      if (joined !== wanted) continue;
      for (let index = first; index <= next; index += 1) tokens[index].land = at;
      for (let index = next + 1; index < tokens.length && tokens[index].key && tokens[next].key; index += 1) tokens[index].land = Math.max(at, tokens[index].start ?? at);
      return;
    }
  }
}

/** The figure in a shot's title ("1,922 views, 41 saves": 1,922), or null when it names none. */
export function figureIn(show) {
  const shown = words(cleanText(show ?? ''));
  const at = shown.findIndex((word) => /\d/.test(word));
  return at >= 0 ? { word: shown[at].replace(/[,.;:!?]+$/, ''), ...figureOf(shown[at].replace(/[,.;:!?]+$/, '')) } : null;
}

/** A line's words as the camera times them before its take exists: evenly over a guess of its length, from the shot's start. */
export function guessedWords(say) {
  const seconds = guessSeconds(say) / PACE;
  const lead = FRAMES.lead / CANVAS.fps;
  return evenWords(say, seconds).map((word) => ({ ...word, start: word.start + lead, end: word.end + lead }));
}

/**
 * A version's timeline as a preview can know it: each line timed by its voice take where it exists (`takes`, as the
 * cut plays them), else by a guess at its length. A line already said is previewed with the camera the cut gives it.
 */
export function previewTimeline(plan, hookId, takes = {}) {
  const rate = voicePace(plan, takes);
  const guess = (say) => {
    const seconds = guessSeconds(say, rate) / PACE;
    return { seconds, words: evenWords(say, seconds) };
  };
  const timed = Object.fromEntries([...plan.hooks, ...plan.beats].filter((line) => line.say).map((line) => [line.id, takes[line.id] ?? guess(line.say)]));
  return buildTimeline(plan, hookId, timed);
}

/** The free draft of a version: a line with no take yet is silent, timed as its take will be, and a mark says so. */
export const DRAFT = { mark: 'DRAFT' };

/**
 * The takes a draft of one version is cut with: the takes already made (`takes`, as the cut plays them), and for every
 * other line of it a silent one, as long as its take is expected to be once the cut plays it (guessSeconds at PACE, the
 * estimate the plan's checks use), its words even over it: so the draft's shots, speeds and labels are the made video's,
 * within what one take differs from the guess (notes I6 4). Answers `{ takes, silent }`,
 * `silent` the ids of the lines that have no take yet.
 */
export function draftTakes(plan, hookId, takes = {}) {
  const hook = plan?.hooks?.find((item) => item.id === hookId);
  if (!hook) throw new Error(`Unknown opening ${hookId}`);
  const all = {};
  const silent = [];
  // At the pace of the plan's voice, as its takes already made show it (notes I11 2).
  const rate = voicePace(plan, takes);
  for (const line of [hook, ...plan.beats].filter((item) => item.say)) {
    if (takes[line.id]) {
      all[line.id] = takes[line.id];
      continue;
    }
    const seconds = Math.max(0.6, guessSeconds(line.say, rate) / PACE);
    all[line.id] = { seconds, words: evenWords(line.say, seconds), silent: true };
    silent.push(line.id);
  }
  return { takes: all, silent };
}

/**
 * The mark of a draft, as ASS events to add to its script: DRAFT in white on an ink pill at the top right, from the first
 * frame to the last, above everything. It sits outside the safe area on purpose: a draft is never an ad.
 */
export function draftMark(seconds, fps = CANVAS.fps) {
  const em = 40;
  const padX = 18;
  const padY = 12;
  const w = Math.round(textWidth(DRAFT.mark, em, { track: 4 }) + 2 * padX);
  const h = Math.round(TYPE.cap * em + 2 * padY);
  const x = CANVAS.width - 48 - w;
  const y = 120;
  const end = assTime(Math.round(seconds * fps), fps);
  const head = `Dialogue: 30,${assTime(0, fps)},${end}`;
  return [
    // Outlined in white like the labels on ink (label `edge`), so the pill shows on an ink half too.
    `${head},Shape,,0,0,0,,{\\an7\\pos(${x},${y})\\1c${assColour(LOOK.ink)}\\bord3\\3c${assColour(LOOK.white)}\\shad0\\p1}${roundedPath(w, h, h / 2)}{\\p0}`,
    `${head},Label,,0,0,0,,{\\an7\\pos(${x + padX},${Math.round(y + padY - TYPE.capTop * em)})\\fn${FONT.heavy}\\fs${Math.round(em / LOOK.fs)}\\fsp4\\1c${assColour(LOOK.white)}\\bord0\\shad0}${DRAFT.mark}`,
  ];
}

/**
 * The person of a draft when nothing of them is on disk yet (a generated presenter before the photo is paid): a plain
 * figure where the face will be (LOOK.face.source) and a line that says the presenter is filmed when it is paid, as one
 * ASS script over a dark field. A flat slab with no word read as a broken video.
 */
// `name` is written on the head too: a split or a window shows the head alone.
export const STAND_IN = { field: '#2E2E2E', figure: '#5C5C5C', head: 330, body: { w: 760, h: 1200, top: 880, radius: 320 }, name: 'Presenter', line: ['The presenter', 'is filmed when you pay'], em: 46, pitch: 60, at: 1150 };

export function draftStandIn(seconds = 8, fps = CANVAS.fps) {
  const { width, height } = CANVAS;
  const { source } = LOOK.face;
  const { head, body, line, em, pitch, at } = STAND_IN;
  const end = assTime(Math.round(seconds * fps), fps);
  const event = (layer, body) => `Dialogue: ${layer},${assTime(0, fps)},${end},Shape,,0,0,0,,${body}`;
  const fill = `\\1c${assColour(STAND_IN.figure)}\\bord0\\shad0\\p1`;
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Shape,${FONT.medium},100,&H00FFFFFF,&H00FFFFFF,&H00FFFFFF,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    event(0, `{\\an7\\pos(${Math.round(source.x - head / 2)},${Math.round(source.y - head / 2)})${fill}}${roundedPath(head, head, head / 2)}{\\p0}`),
    event(0, `{\\an7\\pos(${Math.round((width - body.w) / 2)},${body.top})${fill}}${roundedPath(body.w, body.h, body.radius)}{\\p0}`),
    event(1, `{\\an5\\pos(${source.x},${source.y})\\fn${FONT.medium}\\fs${Math.round(em / LOOK.fs)}\\1c${assColour(LOOK.white)}\\bord0\\shad0}${STAND_IN.name}`),
    ...line.map((words, index) => event(1, `{\\an8\\pos(${width / 2},${at + index * pitch})\\fn${FONT.medium}\\fs${Math.round(em / LOOK.fs)}\\1c${assColour(LOOK.white)}\\bord0\\shad0}${words}`)),
    '',
  ].join('\n');
}

/**
 * A camera note as the owner and the planner read it: plain, about what to do. Null for a note that asks nothing of
 * them. A view framed tighter is told (SPEC 2.2): the planner can frame it so itself, and see what is left out.
 */
function plainNote(note, who) {
  if (/ its words are timed up to /.test(note)) return null;
  if (/ has text too small to read, even framed as tight as it goes/.test(note)) return `${who}: the text in your recording is too small to read even up close. Record that part again with larger text, or zoom the app in.`;
  return note;
}

/** A shot's words on its own clock, from its first frame. */
export const shotWords = (segment) => segment.words.map((word) => ({ ...word, start: word.start - segment.start, end: word.end - segment.start }));

/**
 * What the camera of each recording shot could not do as planned (notes I1b 2 and 4): text too small to read even up
 * close, a cue word its line does not say, a second view or a mark it could not show in time. Worked out from the
 * plan and the reading of the footage before anything is made, each line timed as the cut times it: by its voice take
 * where one is made (`takes`, paced), else by a guess (previewTimeline). So the owner and the planner see it while it
 * is still free to change. `[{ shot, text }]`, shot by shot.
 */
export function cameraNotes(plan, footage = [], takes = {}) {
  if (!plan?.hooks?.length) return [];
  const notes = [];
  const add = (shot, path, who) => {
    for (const note of path.notes) {
      const text = plainNote(note, who);
      if (text && !notes.some((item) => item.text === text)) notes.push({ shot, text });
    }
  };
  const fileOf = (visual) => (visual?.kind === 'footage' ? footage.find((item) => item.name === visual.file && item.ready !== false && item.width > 0 && item.height > 0) : null);
  const shots = previewTimeline(plan, plan.hooks[0].id, takes).segments;
  plan.beats.forEach((beat, index) => {
    const file = fileOf(beat.visual);
    const segment = shots.find((one) => one.id === beat.id);
    if (!file || !beat.say || !segment) return;
    const who = `Shot ${index + 1}`;
    add(beat.id, shotCamera(beat.visual, { file, seconds: segment.seconds, words: shotWords(segment), shot: who, follows: index === 0 }), who);
  });
  openings(plan).forEach((hook) => {
    const index = plan.hooks.indexOf(hook);
    const file = fileOf(hook.visual);
    if (!file) return;
    // The end of its range, at its own speed, as the cut plays it (OVER_SPEED).
    const segment = previewTimeline(plan, hook.id, takes).segments[0];
    add(hook.id, shotCamera(segment.visual, { file, seconds: segment.seconds, words: shotWords(segment), shot: `Version ${index + 1}` }), `Version ${index + 1}`);
  });
  // The recording an opening starts on is the same for every opening that starts on it: told once, for the first one,
  // as long as its glimpse lasts there (half of a short opening) and with the camera the cut gives it.
  const lead = openings(plan).find((hook) => hook.lead_visual && fileOf(hook.lead_visual));
  const glimpse = lead ? previewTimeline(plan, lead.id, takes).segments[0].lead : null;
  if (glimpse) {
    const who = `Shot ${plan.beats.findIndex((beat) => beat.id === lead.lead) + 1}, where the openings start`;
    add(lead.lead, shotCamera(glimpse.visual, { file: fileOf(lead.lead_visual), seconds: glimpse.frames / CANVAS.fps, framed: LOOK.result.band, shot: who, hold: LEAD_HOLD }), who);
  }
  return notes;
}

/** The tile with the logo, and the name beside it (or alone), on a closing. */
function nameParts(visual, top) {
  const { tile } = LOOK;
  const logo = Boolean(visual?.logo);
  const name = cleanText(visual?.title ?? '');
  const x = logo ? tile.x + tile.size + 36 : LOOK.text.left;
  const tiled = { tile: logo ? { x: tile.x, y: top, size: tile.size } : null };
  if (!name) return { ...tiled, title: null, below: logo ? top + tile.size : top };
  // On one line down to 40 px, else on two, never under 30.
  const tokens = tokensOf(name);
  let em = fitEm(name, LOOK.type.name.em, LOOK.text.right - x, 40);
  let lines = setLines(tokens, { em, left: x, perLine: 6 });
  while (lines.length > 2 && em > 30) {
    em -= 2;
    lines = setLines(tokens, { em, left: x, perLine: 6 });
  }
  lines = lines.slice(0, 2);
  const pitch = Math.round(em * 1.12);
  const tall = TYPE.cap * em + (lines.length - 1) * pitch;
  const capTop = logo ? Math.round(top + tile.size / 2 - tall / 2) : top;
  const bottom = capTop + (lines.length - 1) * pitch + Math.round((TYPE.descent - TYPE.capTop) * em);
  return { ...tiled, title: { tokens, lines, capTop, em, pitch }, below: Math.max(logo ? top + tile.size : top, bottom) };
}

/** The largest em up to `em` (and down to `least`) at which a line of text fits `width`. */
function fitEm(text, em, width, least) {
  const wide = textWidth(text, em);
  return wide <= width ? em : Math.max(least, Math.floor((em * width) / wide));
}

/**
 * A closing card: the name, the offer the card says (96/112, one page: it comes down in size to stay in three lines,
 * never under 64), the address as a pill under its last line.
 */
function cardParts(segment, top) {
  const parts = nameParts(segment.visual, top);
  const { em: most, pitch: step } = LOOK.type.close;
  const lineTop = parts.below + 96;
  const tokens = tokensOf(cleanText(segment.visual?.line ?? ''));
  const { em, pitch } = fitSize(tokens, { em: most, least: 64, lines: 3, pitch: (size) => Math.round((size * step) / most), capTop: lineTop, perLine: 4 });
  const lines = setLines(sayable(tokens, { em, pitch, capTop: lineTop, perLine: 4 }), { em, pitch, capTop: lineTop, perLine: 4 });
  const bottom = lines.length ? lineTop + (lines.length - 1) * pitch + Math.round((TYPE.descent - TYPE.capTop) * em) : parts.below;
  const pill = pillOf(segment.visual?.url, { y: bottom + 72, em: LOOK.type.address.em });
  return { ...parts, line: { capTop: lineTop, em, pitch, lines }, pill };
}

/**
 * The closing said to camera: name (and logo) in the band, the words as they are said at 88 em, the address as a
 * pill, and the person below. The band grows past 760 only as far as its words need.
 */
function closeParts(segment, top) {
  const parts = nameParts(segment.visual, top);
  const em = LOOK.type.close.said;
  const pitch = Math.round(em * 1.18);
  const capTop = parts.below + 44;
  const tokens = tokensOf(segment.words, segment.key);
  const lines = setLines(tokens, { em, pitch, capTop, perLine: 4 });
  // Two lines a page when they and the address fit above the person at 760; else a line a page.
  const reach = (shown) => {
    const bottom = shown ? capTop + (shown - 1) * pitch + Math.round((TYPE.descent - TYPE.capTop) * em) : parts.below;
    const pill = pillOf(segment.visual?.url, { y: bottom + 28, em: LOOK.type.address.em });
    return { pill, band: (pill ? pill.y + pill.h : bottom) + 24 };
  };
  const most = Math.min(lines.length, 2) > 1 && reach(2).band <= LOOK.face.close ? 2 : 1;
  const { pill, band: needed } = reach(Math.min(lines.length, most));
  const band = Math.max(LOOK.face.close, Math.min(840, needed));
  return { ...parts, said: { capTop, em, pitch, lines: most }, pill, band, at: band + (LOOK.face.at - LOOK.face.band) };
}

/** The address of a closing as an ink pill with field-coloured letters: its box on the canvas, kept left of the buttons. */
function pillOf(url, { y, em }) {
  const whole = cleanText(url ?? '').replace(/^https?:\/\//i, '').replace(/\/$/, '');
  if (!whole) return null;
  // A long address loses its path before it gets small, and never goes under the 30 px of small print.
  const room = (size) => LOOK.text.column - LOOK.text.left - 2 * Math.round(LOOK.label.padX * size);
  const fits = (text, size) => textWidth(text, size) <= room(size);
  const host = whole.split('/')[0];
  let text = whole;
  let size = fitEm(whole, em, room(em), 40);
  if (!fits(text, size) && host !== whole) {
    text = host;
    size = fitEm(host, em, room(em), 40);
  }
  while (!fits(text, size) && size > 30) size -= 1;
  const padX = Math.round(LOOK.label.padX * size);
  const padY = Math.round(LOOK.label.padY * size);
  const h = Math.round(TYPE.cap * size) + 2 * padY;
  return { text, em: size, x: LOOK.text.left, y: Math.min(y, 1200 - h), w: Math.round(textWidth(text, size)) + 2 * padX, h, padX, padY };
}

// ------------------------------------------------------------ the words

/** Text as ASS takes it: no override braces, no line breaks of its own. */
export const cleanText = (text) => String(text ?? '').replace(/[{}\\]/g, '').replace(/\s+/g, ' ').trim();

/** Words to set, each `{ text, start, key }`: from a take's timed words, or from plain text. `key` boxes a phrase. */
export function tokensOf(source, key = null) {
  const list = (Array.isArray(source) ? source : words(source).map((text) => ({ text, start: null }))).map((word) => ({ text: cleanText(word.text), start: word.start ?? null })).filter((word) => word.text);
  const boxed = new Set(keyWords(list.map((word) => word.text), key));
  return list.map((word, index) => ({ ...word, key: boxed.has(index) }));
}

const SENTENCE = /[.!?…:;]$/;
/** A title before a name ("Sr.", "Dr.") ends in a full stop without ending a sentence: a credit keeps it with the name. */
const TITLE = /^(?:mr|mrs|ms|dr|sr|jr|st|prof|inc|co|ltd|vs)\.$/i;
/** Whether a word ends a sentence, so the line it is on ends with it. */
export const endsSentence = (text) => SENTENCE.test(text) && !TITLE.test(text);

/**
 * Words set in lines flush left: at most `perLine` a line, none past `right` (past `column` for a line that reaches
 * below SAFE.column.top), a new line after the end of a sentence. A line that starts with a boxed word moves right
 * so its box stays at LOOK.key.left or more. Returns `[[{ index, x, w }]]`, x of each word's left edge.
 */
export function setLines(tokens, options = {}) {
  let breaks = new Set();
  let lines = fillLines(tokens, options, breaks);
  // A word alone on a line takes the word before it along when that fits ("Start free," / "no card", not
  // "Start free, no" / "card"); never across the end of a sentence, never out of a boxed phrase.
  for (let row = lines.length - 1; row >= 1; row -= 1) {
    const above = lines[row - 1];
    if (lines[row].length !== 1 || above.length < 3) continue;
    const moved = above[above.length - 1].index;
    if (endsSentence(tokens[moved].text) || (tokens[moved].key && tokens[moved + 1]?.key)) continue;
    const tried = fillLines(tokens, options, new Set([...breaks, moved]));
    if (tried.length === lines.length && tried[row - 1].length === above.length - 1) {
      breaks = new Set([...breaks, moved]);
      lines = tried;
    }
  }
  // A month never ends a line before its day, nor a figure before what it counts ("Your Oct" / "8 reel", notes I11 5):
  // the line breaks before the words bound together instead, when a line can hold them (a page of captions that grows
  // a line for it is set again by pagesOf).
  const texts = tokens.map((token) => token.text);
  for (let row = 0; row < lines.length - 1; row += 1) {
    const line = lines[row];
    const last = line[line.length - 1].index;
    if (!keepsWith(texts, last) || tokens[last + 1]?.cont) continue;
    let from = last;
    while (from > line[0].index && keepsWith(texts, from - 1)) from -= 1;
    if (from === line[0].index) continue;
    // A break made inside the bound words before (a word alone on a line taking one along) goes.
    const kept = new Set([...[...breaks].filter((at) => at <= from || at > last + 1), from]);
    const tried = fillLines(tokens, options, kept);
    // Only when the words bound together then share a line: a date too long for one ("18 de septiembre" by the window)
    // breaks where it fell, on one page (pagesOf), rather than on three lines.
    let end = last + 1;
    while (end < tokens.length - 1 && keepsWith(texts, end)) end += 1;
    const together = (word) => word.index >= from && word.index <= end;
    if (tried.length > lines.length + 1 || tried[row].length !== from - line[0].index || (tried[row + 1] ?? []).filter(together).length !== end - from + 1) continue;
    breaks = kept;
    lines = tried;
  }
  return lines;
}

/** The greedy setting of `setLines`, with a new line forced before each index in `breaks`. */
function fillLines(tokens, { em, weight = 'heavy', left = LOOK.text.left, right = LOOK.text.right, column = LOOK.text.column, perLine = 5, capTop = 0, pitch = em } = {}, breaks = new Set()) {
  const space = textWidth(' ', em, { weight });
  const padX = Math.round(LOOK.key.padX * em);
  const indent = Math.max(0, LOOK.key.left - (left - padX));
  const limit = (row) => (capTop + row * pitch + (TYPE.descent - TYPE.capTop) * em > SAFE.column.top ? Math.min(right, column) : right);
  const lines = [];
  let line = null;
  // A key phrase is kept on one line when a line can hold it: the box reads as one mark.
  const phraseFrom = (index) => {
    let end = index;
    while (tokens[end + 1]?.key) end += 1;
    return tokens.slice(index, end + 1).map((token) => textWidth(token.text, em, { weight })).reduce((sum, w) => sum + w, 0) + (end - index) * space;
  };
  tokens.forEach((token, index) => {
    const w = textWidth(token.text, em, { weight });
    const tail = token.key ? padX : 0;
    const opens = token.key && !tokens[index - 1]?.key;
    const whole = opens ? phraseFrom(index) : w;
    // The rest of a word too long for a line (see breakLong) starts a line of its own: no space inside a word.
    if (line && !line.closed && line.words.length < perLine && !breaks.has(index) && !token.cont) {
      const x = line.end + space;
      const holds = !opens || x + whole + tail <= limit(lines.length - 1) || indent + left + whole + tail > limit(lines.length);
      if (holds && x + w + tail <= limit(lines.length - 1)) {
        line.words.push({ index, x, w });
        line.end = x + w;
        line.closed = endsSentence(token.text);
        return;
      }
    }
    const x = token.key ? left + indent : left;
    line = { words: [{ index, x, w }], end: x + w, closed: endsSentence(token.text) };
    lines.push(line);
  });
  return lines.map((item) => item.words);
}

/** Whether every line of a setting ends inside its limit. */
function linesFit(lines, tokens, { em, right = LOOK.text.right, column = LOOK.text.column, capTop = 0, pitch = em }) {
  const padX = Math.round(LOOK.key.padX * em);
  return lines.every((line, row) => {
    const last = line[line.length - 1];
    const limit = capTop + row * pitch + (TYPE.descent - TYPE.capTop) * em > SAFE.column.top ? Math.min(right, column) : right;
    return last.x + last.w + (tokens[last.index].key ? padX : 0) <= limit + 0.5;
  });
}

/**
 * The largest size, from `em` down to `least` by 2 px, at which words set in at most `lines` lines, every line ending
 * inside its limit (a long word makes the size come down) and the last one above `floor`; `least` when none does.
 * `pitch(size)` gives the line pitch. Returns `{ em, pitch, lines, fits }`, `lines` the number of lines at that size.
 */
export function fitSize(tokens, { em, least = em, lines = Infinity, floor = Infinity, pitch = (size) => size, ...options }) {
  for (let size = em; ; size = Math.max(least, size - 2)) {
    const step = pitch(size);
    const set = setLines(tokens, { ...options, em: size, pitch: step });
    const bottom = (options.capTop ?? 0) + (set.length - 1) * step + (TYPE.descent - TYPE.capTop) * size;
    const fits = set.length <= lines && bottom <= floor && linesFit(set, tokens, { ...options, em: size, pitch: step });
    if (fits || size <= least) return { em: size, pitch: step, lines: set.length, fits };
  }
}

/**
 * Words as `say` sets them: a word wider than the narrowest line it may land on is cut into parts that fit (an
 * address, a long compound). The narrowest line is the column's when the words reach below its top.
 */
function sayable(tokens, { em, pitch, capTop, most = Infinity, left = LOOK.text.left, right = LOOK.text.right, column = LOOK.text.column, perLine = 5, weight = 'heavy' }) {
  const padX = Math.round(LOOK.key.padX * em);
  const rows = Math.min(most, setLines(tokens, { em, pitch, capTop, perLine, left, right, column, weight }).length);
  const low = capTop + (rows - 1) * pitch + (TYPE.descent - TYPE.capTop) * em > SAFE.column.top;
  return breakLong(tokens, { em, weight, width: (low ? Math.min(right, column) : right) - Math.max(left, LOOK.key.left + padX) - padX });
}

/**
 * Words wider than `width` at `em`, cut where they can be read in parts: after a hyphen, a dot, a slash or an
 * underscore ("app.acme-social-" / "publishing.com/"), else between letters. The parts keep the word's time and its
 * box; every part after the first is marked `cont`, so it starts a line of its own.
 */
export function breakLong(tokens, { em, width, weight = 'heavy' }) {
  const fits = (text) => textWidth(text, em, { weight }) <= width;
  return tokens.flatMap((token) => {
    if (fits(token.text)) return [token];
    const pieces = [];
    let piece = '';
    for (const part of token.text.split(/(?<=[-./_])/u)) {
      if (piece && !fits(piece + part)) {
        pieces.push(piece);
        piece = '';
      }
      piece += part;
    }
    if (piece) pieces.push(piece);
    const cut = [];
    for (const part of pieces) {
      let rest = '';
      for (const char of part) {
        if (rest && !fits(rest + char)) {
          cut.push(rest);
          rest = '';
        }
        rest += char;
      }
      if (rest) cut.push(rest);
    }
    return cut.map((text, at) => ({ ...token, text, ...(at ? { cont: true } : {}) }));
  });
}

/** The least time a caption's word is on screen before its page turns, in seconds: four frames, its fade-in included. */
const WORD_LEAST = 0.16;
/** A phrase ends after these (the end of a sentence ends a page of its own). */
const PHRASE_END = /[,;:–—]$/;
/**
 * Small words a caption never shows alone (notes I8 3: "to" on its own at a page turn): articles, prepositions,
 * conjunctions and possessives in the languages the AI line is written in, and any word of one or two letters.
 */
const SMALL = new Set(['a', 'an', 'the', 'to', 'of', 'in', 'on', 'at', 'by', 'for', 'and', 'or', 'but', 'so', 'as', 'with', 'from', 'into', 'than', 'its', 'my', 'your', 'our', 'their', 'el', 'la', 'los', 'las', 'un', 'una', 'de', 'del', 'al', 'en', 'y', 'con', 'por', 'para', 'que', 'tu', 'tus', 'su', 'sus', 'le', 'les', 'des', 'du', 'et', 'au', 'aux', 'pour', 'avec', 'der', 'die', 'das', 'und', 'mit', 'zu', 'im', 'am', 'ein', 'eine', 'o', 'os', 'e', 'da', 'do', 'dos', 'com', 'il', 'lo', 'gli', 'di', 'per']);

/** Whether a caption's word is a small one that waits for the word after it (SMALL), not one that ends a phrase. */
const small = (text) => !/[.,;:!?…)\]"”’]$/.test(text) && /\p{L}/u.test(text) && !/\d/.test(text) && (SMALL.has(bare(text)) || bare(text).length <= 2);

/**
 * Whether the word at `at` of `texts` cannot be parted from the word after it, on a line, a page or a frame (notes I11
 * 5: "Your Oct" / "8 reel" on screen): a month before its day ("Oct 8", "Oct. 8"), the day of a date before the word it
 * dates ("Oct 8 reel"), a day before its month ("8 de octubre"). A figure that counts ("41 saves") is not held: it
 * lands with the highlighter on the recording (LOOK 5). A word that closes a phrase binds nothing.
 */
export function bindsNext(texts, at) {
  const word = String(texts?.[at] ?? '');
  const next = String(texts?.[at + 1] ?? '');
  if (!next) return false;
  // A month keeps its own dot ("Oct."), never a comma or a stop of a sentence.
  if (MONTHS.has(bare(word)) && !/[,;:!?…]$/.test(word) && /^\d{1,2}(?!\d)/u.test(next)) return true;
  // The "de" of a day before its month ("8 de octubre", review of I11: "del 18 de" / "septiembre").
  if (['de', 'del', 'of'].includes(bare(word)) && MONTHS.has(bare(next)) && /^\d{1,2}(?:st|nd|rd|th|º|er)?$/iu.test(String(texts?.[at - 1] ?? ''))) return true;
  if (/[.,;:!?…)\]"”’]$/.test(word) || !/^\d{1,2}(?:st|nd|rd|th|º|er)?$/iu.test(word) || !/^\p{L}/u.test(next)) return false;
  if (['de', 'del', 'of'].includes(bare(next))) return MONTHS.has(bare(texts[at + 2]));
  const before = String(texts?.[at - 1] ?? '');
  return MONTHS.has(bare(before)) && !/[,;:!?…]$/.test(before) && !SMALL.has(bare(next)) && !JOINERS.has(bare(next));
}

/** Whether a caption's word waits for the one after it: a small word (SMALL), or one it cannot be parted from (bindsNext). */
const waits = (texts, at) => small(texts[at] ?? '') || bindsNext(texts, at);

/**
 * Whether a line or a page may not end on the word at `at`: bound to the next (bindsNext), or a figure before what it
 * counts ("41" / "saves", notes I11 5). The figure still comes up as it is said; it only shares its line.
 */
export function keepsWith(texts, at) {
  if (bindsNext(texts, at)) return true;
  const word = String(texts?.[at] ?? '');
  const next = String(texts?.[at + 1] ?? '');
  return /^[$€£]?\d[\d.,]*[%kKmM+]?$/u.test(word) && /^\p{L}/u.test(next) && !SMALL.has(bare(next)) && !JOINERS.has(bare(next));
}

/**
 * When each word of a caption appears (`tokens`, `pages` as pagesOf sets them): as it is said, but a small word (SMALL)
 * appears with the word after it on the same page, so a page never turns on "to" or "and" alone and a line never ends
 * on one for a beat (notes I8 3). Chains carry through ("and the real": all three with "real"). Seconds, or null.
 */
export function shownTimes(tokens, pages) {
  const times = tokens.map((token) => (Number.isFinite(token?.start) ? token.start : null));
  const texts = tokens.map((token) => token?.text ?? '');
  for (const page of pages) {
    const order = page.flat().map(({ index }) => index);
    const row = new Map(page.flatMap((line, at) => line.map(({ index }) => [index, at])));
    for (let at = order.length - 2; at >= 0; at -= 1) {
      const [one, after] = [order[at], order[at + 1]];
      if (times[one] === null || times[after] === null || tokens[after].cont || !waits(texts, one)) continue;
      // At the end of a line with words before it, it is not alone ("Built and" / "maintained"): it stays.
      if (at > 0 && row.get(one) !== row.get(after)) continue;
      times[one] = Math.max(times[one], times[after]);
    }
    // A page's first word never shows alone while the next is on its way (notes I11 5: "won" alone, then "won on
    // saves"): the words after it on its line that come within FIRST_WITH show with it.
    const [one, after] = order;
    if (after !== undefined && times[one] !== null && times[after] !== null && !tokens[after].cont && row.get(one) === row.get(after) && times[after] - times[one] <= FIRST_WITH) times[one] = Math.max(times[one], times[after]);
  }
  return times;
}

/**
 * What pagesOf's `even` weighs a way of cutting a phrase by: each page, the square of its words (so parts are even), a
 * cut after a word that waits or inside a boxed phrase, and a word that waits left alone on its page.
 */
const EVEN = { page: 5, size: 0.1, bound: 10, alone: 100 };

/** How soon after a page's first word the next must come to show with it, in seconds (shownTimes). */
const FIRST_WITH = 0.7;

/** Words that start a new phrase, in the languages the AI line is written in: a page may turn before them. */
const JOINERS = new Set(['and', 'but', 'or', 'so', 'then', 'because', 'while', 'with', 'without', 'which', 'that', 'who', 'when', 'where', 'if', 'y', 'o', 'pero', 'porque', 'que', 'con', 'sin', 'cuando', 'et', 'mais', 'ou', 'avec', 'sans', 'quand', 'und', 'aber', 'oder', 'mit', 'ohne', 'wenn', 'e', 'ma', 'mas', 'com', 'quando']);

/**
 * The words of a line in pages of at most `most` lines, each page set on its own (`options` as setLines takes them):
 * the whole line when it fits on one page; else a page per sentence, a sentence too long for a page in phrases
 * (after a comma, before "and", "but", "with"...) packed into pages as full as they hold, and a phrase still too long
 * cut into even parts. So a page never ends inside a phrase that could stay whole ("and why" / "it worked.").
 * Returns `[[[{ index, x, w }]]]`: pages of lines of words, indexes into `tokens`.
 */
export function pagesOf(tokens, options, most) {
  const set = (from, to) => setLines(tokens.slice(from, to), options).map((line) => line.map((word) => ({ ...word, index: word.index + from })));
  const whole = set(0, tokens.length);
  if (whole.length <= most) return [whole];
  const fits = (from, to) => set(from, to).length <= most;
  const ranges = [];
  const texts = tokens.map((token) => token.text);
  // A page never ends on a word that waits for the next ("Your Oct" / "8 reel", "won on" / "saves", notes I11 5), nor
  // inside a boxed phrase.
  const parts = (end) => waits(texts, end - 1) || keepsWith(texts, end - 1) || (tokens[end - 1]?.key && tokens[end]?.key);
  const held = new Map();
  const holds = (from, to) => {
    const key = `${from}:${to}`;
    if (!held.has(key)) held.set(key, fits(from, to));
    return held.get(key);
  };
  /**
   * A run of words too long for one page, in pages that hold, as few and as even as they can be, never cut after a
   * word that waits for the next or inside a boxed phrase when another cut holds, and a word that waits alone on a
   * page last of all (review of I11: "at" alone, between "free" and "upload-post.com."). The cheapest of all the ways
   * to cut it; a run is a phrase, a few words.
   */
  const even = (from, to) => {
    const best = Array.from({ length: to - from + 1 }, () => null);
    best[0] = { cost: 0, cuts: [from] };
    for (let end = 1; end <= to - from; end += 1) {
      for (let start = 0; start < end; start += 1) {
        if (!best[start]) continue;
        const [a, b] = [from + start, from + end];
        if (b - a > 1 && !holds(a, b)) continue;
        let cost = best[start].cost + EVEN.page + EVEN.size * (b - a) ** 2;
        if (b < to && parts(b)) cost += EVEN.bound;
        if (b - a === 1 && b < to && waits(texts, a)) cost += EVEN.alone;
        if (!best[end] || cost < best[end].cost) best[end] = { cost, cuts: [...best[start].cuts, b] };
      }
    }
    const cuts = best[to - from].cuts;
    return cuts.slice(1).map((end, at) => [cuts[at], end]);
  };
  let first = 0;
  tokens.forEach((token, index) => {
    if (index < tokens.length - 1 && !(/[.!?…]$/.test(token.text) && !TITLE.test(token.text))) return;
    const end = index + 1;
    if (fits(first, end)) ranges.push([first, end]);
    else {
      // The sentence in phrases: never inside a boxed phrase.
      const phrases = [];
      let start = first;
      for (let at = first; at < end; at += 1) {
        const next = tokens[at + 1];
        const boxed = tokens[at].key && next?.key;
        const cut = at + 1 === end || (!boxed && (PHRASE_END.test(tokens[at].text) || (JOINERS.has(bare(next?.text)) && at + 1 - start >= 2 && !waits(texts, at) && !keepsWith(texts, at))));
        if (cut) {
          phrases.push([start, at + 1]);
          start = at + 1;
        }
      }
      let page = null;
      for (const [from, to] of phrases) {
        if (page && fits(page[0], to)) {
          page[1] = to;
          continue;
        }
        if (page) ranges.push(page);
        page = null;
        if (fits(from, to)) page = [from, to];
        else ranges.push(...even(from, to));
      }
      if (page) ranges.push(page);
    }
    first = end;
  });
  return ranges.map(([from, to]) => set(from, to));
}

// ------------------------------------------------------------ the script

export const FONT = { heavy: 'Montserrat ExtraBold', medium: 'Montserrat SemiBold' };

/** A colour as ASS writes it, blue-green-red. */
export const assColour = (hex) => `&H${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}&`.toUpperCase();

/**
 * A moment of the cut as ASS writes it (centiseconds), from the frame boundary nearest to it: half a frame before
 * frame `n`. libass compares whole milliseconds with an event's start and end, so an event set this way shows on
 * exactly the frames of its own shot, never on the first frame of the next one.
 */
export const assTime = (frame, fps) => {
  const total = frame <= 0 ? 0 : Math.round(((frame - 0.5) / fps) * 100);
  const h = Math.floor(total / 360000);
  const m = Math.floor((total % 360000) / 6000);
  const s = Math.floor((total % 6000) / 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(total % 100).padStart(2, '0')}`;
};

export const px = (value) => String(Math.round(value * 10) / 10);

/** A rounded rectangle as an ASS drawing, top left at 0,0. */
export function roundedPath(w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  const k = 0.5523 * radius;
  const f = (value) => px(value);
  return `m ${f(radius)} 0 l ${f(w - radius)} 0 b ${f(w - radius + k)} 0 ${f(w)} ${f(radius - k)} ${f(w)} ${f(radius)} l ${f(w)} ${f(h - radius)} b ${f(w)} ${f(h - radius + k)} ${f(w - radius + k)} ${f(h)} ${f(w - radius)} ${f(h)} l ${f(radius)} ${f(h)} b ${f(radius - k)} ${f(h)} 0 ${f(h - radius + k)} 0 ${f(h - radius)} l 0 ${f(radius)} b 0 ${f(radius - k)} ${f(radius - k)} 0 ${f(radius)} 0`;
}

/** A five-pointed star `size` px across, as an ASS drawing. */
function starPath(size) {
  const points = [];
  for (let at = 0; at < 10; at += 1) {
    const radius = (at % 2 ? 0.4 : 1) * (size / 2);
    const angle = -Math.PI / 2 + (at * Math.PI) / 5;
    points.push(`${px(size / 2 + radius * Math.cos(angle))} ${px(size / 2 + radius * Math.sin(angle) + size * 0.04)}`);
  }
  return `m ${points[0]} l ${points.slice(1).join(' ')}`;
}

/** How many words of a quote start its first line at `em` in `width` px (at least one, at most five): shown at once. */
export function quoteFirstLine(texts, em, width) {
  let count = 1;
  while (count < Math.min(5, texts.length) && textWidth(texts.slice(0, count + 1).join(' '), em) <= width) count += 1;
  return Math.min(count, texts.length);
}

/** The parts of a figure written in a line ("1,922", "$4.8k", "100,000+"), or null when it has no number. */
export function figureOf(text) {
  const found = /^([^\d]*?)(\d[\d,]*(?:\.\d+)?)(.*)$/.exec(String(text ?? '').trim());
  if (!found) return null;
  const [, prefix, digits, suffix] = found;
  const value = Number(digits.replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;
  return { prefix, value, decimals: digits.includes('.') ? digits.split('.')[1].length : 0, grouped: digits.includes(','), suffix };
}

/** A figure written again at `share` of its value, the way it was written. */
function figureAt(figure, share) {
  const value = figure.value * share;
  let digits = figure.decimals ? value.toFixed(figure.decimals) : String(Math.round(value));
  if (figure.grouped) {
    const [whole, part] = digits.split('.');
    digits = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (part ? `.${part}` : '');
  }
  return `${figure.prefix}${digits}${figure.suffix}`;
}

const easeOut = (p) => 1 - (1 - Math.min(1, Math.max(0, p))) ** 3;

/**
 * Everything written on one version, as one ASS script over the whole cut: the words of every shot in the look of
 * LOOK (word by word, the key phrase boxed), the label of each shot, the large figure of an opening on the result,
 * the proof card, the closing, and the AI line from the first frame to the last. Every position is set by hand
 * (`\an7\pos`), so libass never moves a line on its own.
 */
export function buildAss(timeline, { landed = null } = {}) {
  const { width, height } = CANVAS;
  const field = timeline.field ?? FIELDS[LOOK.field];
  const ink = LOOK.ink;
  const head = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...['Notice', 'Label', 'Caption', 'Headline', 'Kicker', 'Figure', 'Quote', 'Credit', 'CardTitle', 'CardLine', 'CardUrl', 'Speed', 'Shape'].map((name) => `Style: ${name},${FONT.heavy},100,&H00111111,&H00111111,&H00111111,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const events = [];
  const fps = timeline.fps ?? CANVAS.fps;
  const add = (layer, start, end, style, body) => {
    // Every event starts and ends on a frame boundary; one that would cover no whole frame is not written.
    const first = Math.round(start * fps);
    const last = Math.round(end * fps);
    if (last <= first) return;
    events.push({ layer, start, end, line: `Dialogue: ${layer},${assTime(first, fps)},${assTime(last, fps)},${style},,0,0,0,,${body}` });
  };
  const font = (em, weight = 'heavy', track = null) => `\\fn${FONT[weight]}\\fs${Math.round(em / LOOK.fs)}\\fsp${track ?? Math.round(LOOK.tracking * em)}`;
  /** Where an event sits: still, or arriving at x, y from `move.dx`, `move.dy` px away over `move.ms`. */
  const placeAt = (x, y, move) => {
    // `sink`: a slow drift down, from `from` to `to` px below its place over `ms` (a card's words once they are in).
    // `at`: the ms into the event it starts sinking (a proof's card sinks once it has risen).
    if (move?.sink) return `\\move(${px(x)},${px(y + move.from)},${px(x)},${px(y + move.to)},${Math.round(move.at ?? 0)},${Math.round(move.ms)})`;
    return move ? `\\move(${px(x + (move.dx ?? 0))},${px(y + (move.dy ?? 0))},${px(x)},${px(y)},0,${Math.round(move.ms)})` : `\\pos(${px(x)},${px(y)})`;
  };
  /** One line of text, its capitals' top at `capTop`. */
  const text = (layer, start, end, style, x, capTop, body, { em, weight = 'heavy', colour = ink, track = null, tags = '', move = null } = {}) => {
    const y = capTop - TYPE.capTop * em;
    const place = placeAt(x, y, move);
    add(layer, start, end, style, `{\\an7${place}${font(em, weight, track)}\\1c${assColour(colour)}\\bord0\\shad0${tags}}${body}`);
  };
  const shape = (layer, start, end, x, y, path, { colour = ink, tags = '', move = null } = {}) => {
    const place = placeAt(x, y, move);
    add(layer, start, end, 'Shape', `{\\an7${place}\\1c${assColour(colour)}\\bord0\\shad0${tags}\\p1}${path}{\\p0}`);
  };
  const ms = (seconds) => Math.max(0, Math.round(seconds * 1000));
  /** The share of a sink of `drift` px from `from` to `until` that an event from `start` to `end` makes (placeAt `sink`). */
  const sinking = (drift, from, until, start, end) => {
    const share = (t) => clamp((t - from) / Math.max(0.01, until - from), 0, 1);
    return { sink: true, from: drift * share(start), to: drift * share(end), at: Math.max(0, from - start) * 1000, ms: (end - start) * 1000 };
  };
  // Hidden until `at` ms into its event, then there whole from that frame on (no fade, no swipe).
  const appearAt = (at) => (at > 0 ? `\\alpha&HFF&\\t(${at},${at + 1},\\alpha&H00&)` : '');
  // The shot being written, for `landed`: where each key-word box lands, for the sounds (shotEvents).
  let current = null;
  // The sounds an opening of stage I2 asks for as it is drawn (keys, pops, strikes), handed back with `landed`.
  const opened = [];

  /**
   * Words appearing one by one as they are said, page by page, the key phrase in boxes that swipe in under them.
   * `on`: the colours of the words, of the boxes and of the boxed words. Returns the lowest point drawn.
   */
  const say = (given, { from, until, em, pitch, capTop, most, left = LOOK.text.left, right = LOOK.text.right, column = LOOK.text.column, perLine = 5, layer = 6, colours = { text: ink, box: ink, boxed: field }, weight = 'heavy', style = 'Caption', slam = 1, drift = 0, driftFrom = from, hold = true }) => {
    if (!given.length || until - from < 0.05) return capTop;
    // Every word and box sinks `drift` px from `driftFrom` (`from` unless said) to `until`, together: each event moves
    // its share of the way.
    const sinkOf = (start, end) => (drift ? sinking(drift, driftFrom, until, start, end) : null);
    const padX = Math.round(LOOK.key.padX * em);
    const padTop = Math.round(LOOK.key.padTop * em);
    const padBottom = Math.round(LOOK.key.padBottom * em);
    const radius = Math.round(LOOK.key.radius * em);
    // Lines are set for where they end up: a line that sinks below the column's top must end before the buttons.
    const tokens = sayable(given, { em, pitch, capTop: capTop + drift, most, left, right, column, perLine, weight });
    // Words that all appear at once are one page, whatever its length: there is no moment to turn it.
    const still = tokens.every((token) => token.start === tokens[0].start);
    const all = pagesOf(tokens, { em, pitch, capTop: capTop + drift, perLine, left, right, column, weight }, still ? Infinity : most);
    // A small word comes up with the word after it, never alone on a page (shownTimes). Not a card's words (`hold`
    // false): each slams in with its own pop as it is said.
    const shown = hold ? shownTimes(tokens, all) : tokens.map((token) => (Number.isFinite(token.start) ? token.start : null));
    // A line taken up in the middle (after an opening's first seconds) starts on the page being said. A page turns on its
    // first word as the voice says it, a small one too: it shows with the word it waits for (below).
    const natural = (page) => (tokens[page[0][0].index].start ?? from) - 0.05;
    const pages = all.filter((page, number) => number === all.length - 1 || natural(all[number + 1]) > from + 0.1);
    // A page turns as its first word is said, and never sooner than 0.2 s after the one before: no two pages at once.
    const starts = [];
    for (const [number, page] of pages.entries()) starts.push(number === 0 ? from : Math.min(until, Math.max(starts[number - 1] + 0.2, natural(page))));
    let lowest = capTop;
    pages.forEach((page, number) => {
      const start = starts[number];
      const end = number + 1 < pages.length ? starts[number + 1] : until;
      if (end - start < 0.02) return;
      page.forEach((line, row) => {
        const top = capTop + row * pitch;
        lowest = Math.max(lowest, top + (TYPE.descent - TYPE.capTop) * em);
        let boxRight = null;
        line.forEach(({ index, x, w }, at) => {
          const token = tokens[index];
          // A page shows its first word from its first frame: no blank frames when a page turns, and an opening's
          // frame 0 carries the promise.
          // A word said just before its page turns comes up WORD_LEAST earlier, so it is read and not a flicker of one
          // frame ("which of" / "your Instagram", the "of" said 0.05 s before the turn).
          // So does a word the page's first one waits for: a page that opens on "to" shows "to your" from its start.
          const first = shown[page[0][0].index];
          const together = first !== null && shown[index] !== null && shown[index] <= first + 1e-6;
          const said = (row === 0 && at === 0) || together ? start : Math.min(Math.max(start, end - WORD_LEAST), Math.max(start, shown[index] ?? start));
          // A box lands as its word is said, or with the highlighter of the same word when the camera times that
          // later (`land`): both on one frame. Until a late box lands, its word is written like the others. Never
          // before its word: an ink box with nothing in it reads as a fault.
          // A boxed word shown with the page's first (a date bound to it, notes I11 5) is written plain from there and
          // boxed as it is said.
          const due = Number.isFinite(token.land) ? token.land : together && Number.isFinite(token.start) ? token.start : null;
          const lands = token.key && due !== null ? Math.max(said, Math.min(end - 0.05, due)) : said;
          const swipe = lands - LOOK.key.early - start;
          if (token.key) {
            const left = boxRight === null ? x - padX : boxRight - 2 * radius;
            const right = x + w + padX;
            // Each word's box comes in whole on the frame its word does (notes I9 6): a box swiped across its word cut the
            // letters it had not reached yet ('view|s', 'saves anc shares'). The phrase still grows, word by word.
            shape(layer - 1, start, end, left, top - padTop, roundedPath(right - left, Math.round(TYPE.cap * em) + padTop + padBottom, radius), { colour: colours.box, tags: appearAt(ms(swipe)), move: sinkOf(start, end) });
            if (boxRight === null) landed?.push({ id: current, at: start + Math.max(0, swipe) });
            boxRight = right;
          } else boxRight = null;
          const late = token.key && lands > said + 0.01;
          // A boxed word has no fade: it is on screen whole, with its box, from one frame to the next, never a box with a
          // word half there (notes I9 6, the empty box after 'with').
          const fade = said > start + 0.01 ? (token.key && !late ? appearAt(ms(said - start)) : `\\alpha&HFF&\\t(${ms(said - start)},${ms(said - start + LOOK.fade)},\\alpha&H00&)`) : '';
          const turn = late ? `\\t(${ms(swipe)},${ms(swipe) + 1},\\1c${assColour(colours.boxed)})` : '';
          // A word that slams in (a card opening) lands a little larger and settles to its size: never so large that it
          // reaches past its line's limit or under the safe area while it settles.
          const reach = top + drift + (TYPE.descent - TYPE.capTop) * em > SAFE.column.top ? Math.min(right, column) : right;
          const grow = Math.min(slam, (reach - x) / Math.max(1, w), (SAFE.bottom - top - drift + TYPE.capTop * em) / Math.max(1, TYPE.descent * em));
          const settle = grow > 1.005 ? `\\fscx${Math.round(grow * 100)}\\fscy${Math.round(grow * 100)}\\t(${ms(said - start)},${ms(said - start + LOOK.headline.slam)},0.5,\\fscx100\\fscy100)` : '';
          text(layer, start, end, style, x, top, token.text, { em, weight, colour: token.key && !late ? colours.boxed : colours.text, tags: fade + turn + settle, move: sinkOf(start, end) });
        });
      });
    });
    return lowest;
  };

  /** A label: an ink pill with field-coloured capitals. Long ones drop the capitals, then shrink, to stay on one line. */
  const label = (start, end, value, { x = LOOK.key.left, y, right = LOOK.text.right, tags = '', colours = null }) => {
    const words = cleanText(value);
    if (!words) return;
    const { padX, padY } = LOOK.label;
    let em = LOOK.type.label.em;
    let body = words.toUpperCase();
    let track = LOOK.type.label.track;
    const room = right - x;
    const wide = (size) => textWidth(body, size, { track }) + 2 * Math.round(padX * size);
    if (wide(em) > room) {
      body = words;
      track = null;
    }
    while (wide(em) > room && em > 30) em -= 2;
    if (wide(em) > room) return;
    const w = Math.round(wide(em));
    const h = Math.round(TYPE.cap * em) + 2 * Math.round(padY * em);
    // On ink (the old way of a compare opening) the pill is outlined: an ink pill on ink would not be seen.
    const edge = colours?.edge ? `\\bord${colours.width ?? 3}\\3c${assColour(colours.edge)}` : '';
    shape(7, start, end, x, y, roundedPath(w, h, h / 2), { colour: colours?.pill ?? ink, tags: tags + edge });
    text(8, start, end, 'Label', x + Math.round(padX * em), y + Math.round(padY * em), body, { em, colour: colours?.text ?? field, track: track ?? Math.round(LOOK.tracking * em), tags });
    return h;
  };

  /**
   * The address as a pill. With `beat` (seconds), once it has landed it swells by a few pixels all round and back,
   * every `beat`: an ink edge that grows and shrinks, so a closing card never sits still (LOOK 8).
   */
  const pill = (start, end, part, tags = '', beat = 0) => {
    if (!part) return;
    let swell = '';
    for (let at = 0.4; beat && start + at + beat <= end; at += beat) swell += `\\t(${ms(at)},${ms(at + beat / 2)},\\bord7)\\t(${ms(at + beat / 2)},${ms(at + beat)},\\bord0)`;
    shape(7, start, end, part.x, part.y, roundedPath(part.w, part.h, part.h / 2), { tags: `${tags}${swell ? `\\3c${assColour(ink)}${swell}` : ''}` });
    text(8, start, end, 'CardUrl', part.x + part.padX, part.y + part.padY, part.text, { em: part.em, colour: field, tags });
  };

  /**
   * A small pill standing on the band's top edge at the right (inside x 944, left of the person's window when it sits
   * there), saying a recording plays faster than it was recorded: over the words band, never over the recording.
   */
  const speedPill = (start, end, words, band, right) => {
    const { em, padX, padY, h } = SPEED_PILL;
    const w = Math.round(textWidth(words, em, { weight: 'medium' })) + 2 * padX;
    const x = right - w;
    const y = band - h;
    shape(7, start, end, x, y, roundedPath(w, h, h / 2));
    text(8, start, end, 'Speed', x + padX, y + padY, words, { em, weight: 'medium', colour: LOOK.white });
  };

  for (const segment of timeline.segments) {
    const layout = layoutOf(segment, { notice: timeline.notice });
    const { start, end } = segment;
    const tokens = tokensOf(segment.words, segment.key);
    const caption = LOOK.type.caption;
    current = segment.id;

    // A shot a scene drew writes its own words (notes I5): only the AI line goes over it, below.
    if (segment.drawn === 'scene') continue;

    if (segment.open) {
      drawOpening(segment, layout, tokens);
      continue;
    }

    if (layout.name === 'words') {
      // The words band: the label pill, then the line as it is said, clear of the person's window on the right.
      const right = layout.corner?.side === 'right' ? LOOK.corner.right.wrap : LOOK.text.right;
      if (segment.label !== false) label(start, end, segment.show, { y: layout.label, right });
      const marked = segment.frame?.recording?.camera?.mark;
      if (marked?.on) landOn(tokens, marked.on, start + marked.at);
      say(tokens, { from: start, until: end, em: caption.em, pitch: caption.pitch, capTop: layout.caption, most: caption.lines, perLine: caption.words, right });
      // A recording played faster than it was recorded says so for as long as it plays fast (it never holds then).
      const told = shotSpeed(segment, timeline.language);
      if (told) speedPill(start, end, told, layout.band, layout.corner?.side === 'right' ? LOOK.corner.right.x - 16 : LOOK.text.right);
      continue;
    }

    if (layout.name === 'face' || layout.name === 'result') {
      const cut = layout.name === 'result' ? start + segment.lead.frames / timeline.fps : start;
      if (layout.name === 'result') drawResult(segment, start, cut, layout);
      // The line said to the camera, large: 124/130 while it fits in three lines, then 96/112 page by page, smaller
      // (down to 72) only while one of its words is wider than a line.
      const capTop = layout.line;
      const { face } = LOOK.type;
      const floor = LOOK.face.band - LOOK.face.rule;
      const large = fitSize(tokens, { em: face.em, lines: face.lines, floor, pitch: () => face.pitch, capTop, perLine: 4 });
      const type = large.fits ? large : fitSize(tokens, { em: face.small.em, least: 72, pitch: (size) => Math.round((size * face.small.pitch) / face.small.em), capTop, perLine: 4 });
      say(tokens, { from: cut, until: end, em: type.em, pitch: type.pitch, capTop, most: face.lines, perLine: 4 });
      continue;
    }

    if (layout.name === 'close') {
      // The tile and the logo are part of the picture; the name, the words and the address are drawn here.
      drawName(layout, start, end);
      say(tokens, { from: start, until: end, em: layout.said.em, pitch: layout.said.pitch, capTop: layout.said.capTop, most: layout.said.lines, perLine: 4 });
      pill(start + 0.2, end, layout.pill, '\\fad(150,0)');
      continue;
    }

    if (layout.name === 'card') {
      drawName(layout, start, end);
      // The offer slams in word by word, then the address.
      const offer = tokensOf(cleanText(segment.visual?.line ?? '')).map((token, index) => ({ ...token, start: start + 0.15 + index * 0.12 }));
      const lastAt = offer.length ? offer[offer.length - 1].start : start;
      say(offer, { from: start, until: end, em: layout.line.em, pitch: layout.line.pitch, capTop: layout.line.capTop, most: Infinity, perLine: 4 });
      pill(lastAt + 0.2, end, layout.pill, '\\fad(150,0)\\fscx92\\fscy92\\t(0,140,\\fscx100\\fscy100)', 1.2);
      continue;
    }

    if (layout.name === 'proof') drawProof(segment, layout, tokens);
  }

  /**
   * The openings of stage I2 (LOOK 6): every one carries words on its first frame and moves on every second of it.
   * typed: the question typed into a white box with a caret, the rest of the line under it as it is said, the answer
   * on a tab as the recording rises (or large, with no recording). headline: the words slam in one by one on the
   * voice. split: the line in white on the ink under the person. compare: the old way struck out line by line, then
   * WITH the product and the line said.
   */
  function drawOpening(segment, layout, said) {
    const { start, end } = segment;
    const open = segment.open;
    const caption = LOOK.type.caption;
    const band = segment.frame?.band ?? layout.band;
    const landsAt = start + (open.rise ?? 0) + LOOK.typed.rise;
    // The band's title on a tab standing on it as it lands, with the band's own time to be read.
    const tab = (value) => {
      if (!value || band === null || band === undefined || !segment.frame?.recording) return;
      const { padY } = LOOK.label;
      const h = Math.round(TYPE.cap * LOOK.type.label.em) + 2 * Math.round(padY * LOOK.type.label.em);
      // Below y 840 the app's buttons take the right: the tab ends before them, shrinking to fit.
      label(landsAt, end, value, { y: band - h - 8, right: band - 8 > SAFE.column.top ? LOOK.text.column : LOOK.text.right, tags: '\\fad(120,0)' });
      opened.push({ id: segment.id, at: landsAt, kind: 'pop' });
    };
    if (layout.name === 'ask') {
      // Everything is there on frame 0 (notes I8 1): the question whole in its bubble, settling from 97 % so the frame
      // moves, the answer lit on the recording (studio.mjs) or on its card; the line said comes word by word under it.
      if (layout.kicker) label(start, end, open.kicker, { y: layout.kicker.y });
      const B = LOOK.ask.bubble;
      const box = layout.bubble;
      const grow = '\\fscx97\\fscy97\\t(0,200,0.5,\\fscx100\\fscy100)';
      shape(3, start, end, box.x + B.shadow, box.y + B.shadow, roundedPath(box.w, box.h, B.radius), { tags: grow });
      shape(4, start, end, box.x, box.y, roundedPath(box.w, box.h, B.radius), { colour: LOOK.white, tags: `\\bord${B.outline}\\3c${assColour(ink)}${grow}` });
      const ask = layout.ask;
      ask.lines.forEach((line, row) => {
        const written = line.map(({ index }, at) => `${at && !ask.tokens[index].cont ? ' ' : ''}${ask.tokens[index].text}`).join('');
        text(5, start, end, 'Headline', line[0].x, ask.capTop + row * ask.pitch, written, { em: ask.em, tags: grow });
      });
      say(said, { from: start, until: end, em: caption.em, pitch: caption.pitch, capTop: layout.caption, most: 1, perLine: caption.words });
      if (layout.card) drawAnswer(layout.card, start, end);
      // The recording is the answer, and a tab standing on it says so from frame 0 (review of I8: a lit figure on a dark
      // band did not say whose answer it was).
      // It names the post when the plan does ("Oct 8 reel", notes I11 8), else says "The answer".
      else if (band !== null && band !== undefined && segment.frame?.recording) label(start, end, open.post ?? labelsOf(timeline.language).answer, { y: band - LABEL_H - 8, right: band - 8 > SAFE.column.top ? LOOK.text.column : LOOK.text.right });
      opened.push({ id: segment.id, at: start, kind: 'pop' });
      return;
    }
    if (layout.name === 'typed') {
      if (layout.kicker) text(6, start, end, 'Kicker', LOOK.text.left, layout.kicker.capTop, open.kicker, { em: layout.kicker.em });
      const B = LOOK.typed.bubble;
      const box = layout.bubble;
      const grow = '\\fscx96\\fscy96\\t(0,160,0.5,\\fscx100\\fscy100)';
      shape(3, start, end, box.x + B.shadow, box.y + B.shadow, roundedPath(box.w, box.h, B.radius), { tags: grow });
      shape(4, start, end, box.x, box.y, roundedPath(box.w, box.h, B.radius), { colour: LOOK.white, tags: `\\bord${B.outline}\\3c${assColour(ink)}${grow}` });
      // The question, letter by letter: each step writes what is typed so far, line by line, and the caret after it.
      const ask = layout.ask;
      // Where each line of the question starts and ends in what is typed, in letters as typingOf counts them (code
      // points: an emoji is one): a space between two words, nothing between the parts of a word cut in two.
      const typed = [];
      let at = 0;
      ask.tokens.forEach((token, index) => {
        if (index && !token.cont) at += 1;
        typed.push(at);
        at += [...token.text].length;
      });
      const chars = ask.tokens.flatMap((token, index) => [...(index && !token.cont ? ' ' : ''), ...token.text]);
      const spans = ask.lines.map((line) => [typed[line[0].index], typed[line.at(-1).index] + [...ask.tokens[line.at(-1).index].text].length]);
      const { caret } = LOOK.typed;
      const caretH = Math.round(TYPE.cap * ask.em * 1.25);
      const typedEnd = start + open.typed;
      open.typing.forEach((step, index) => {
        const from = start + step.at;
        const until = index + 1 < open.typing.length ? start + open.typing[index + 1].at : end;
        let last = { row: 0, x: ask.lines[0][0].x };
        spans.forEach(([first, end], row) => {
          if (step.count <= first) return;
          const shown = chars.slice(first, Math.min(end, step.count)).join('');
          const x = ask.lines[row][0].x;
          text(5, from, until, 'Headline', x, ask.capTop + row * ask.pitch, shown, { em: ask.em });
          last = { row, x: x + textWidth(shown, ask.em) };
        });
        // While typing the caret stays lit; once the question is typed it blinks until the shot ends.
        const top = ask.capTop + last.row * ask.pitch - Math.round((caretH - TYPE.cap * ask.em) / 2);
        const drawCaret = (on, off) => shape(5, on, off, Math.round(last.x + 6), top, `m 0 0 l ${caret.w} 0 l ${caret.w} ${caretH} l 0 ${caretH}`);
        if (index + 1 < open.typing.length) drawCaret(from, until);
        else for (let at = from; at < end; at += 2 * caret.blink) drawCaret(at, Math.min(end, at + caret.blink));
      });
      // The keys, one sound every 0.25 s while letters come (the effect is that long).
      for (let at = start; at < typedEnd; at += 0.25) opened.push({ id: segment.id, at, kind: 'key' });
      if (layout.rest) {
        const rest = tokensOf(open.rest, segment.key);
        // Under the question the line's other words appear only as they are said: a word said later is not left alone
        // under the bubble from frame 0 (the question is what frame 0 carries).
        say(rest, { from: Math.max(start, (rest[0]?.start ?? start) - 0.05), until: end, em: caption.em, pitch: caption.pitch, capTop: layout.rest.capTop, most: layout.rest.lines, perLine: caption.words });
      }
      if (layout.answer && open.answer) {
        // No recording to rise: the answer itself pops large in its box once the question is typed.
        const at = Math.max(typedEnd, Math.min(end - 1, typedEnd + 0.15));
        const answer = tokensOf(open.answer).map((token) => ({ ...token, key: true, start: at }));
        // Once it has popped it sinks `drift` px to the end of the opening, so the frame never stands still (LOOK 8).
        const { em, pitch, drift } = LOOK.typed.answer;
        const set = fitSize(answer, { em, least: 60, lines: 2, floor: SAFE.bottom - 8, pitch: (size) => Math.round((size * pitch) / em), capTop: layout.answer.capTop + drift, perLine: 4 });
        say(answer, { from: at, until: end, em: set.em, pitch: set.pitch, capTop: layout.answer.capTop, most: Infinity, perLine: 4, slam: LOOK.headline.grow, drift });
        opened.push({ id: segment.id, at, kind: 'pop' });
      } else tab(open.answer);
      return;
    }
    if (layout.name === 'headline') {
      if (layout.kicker) {
        const k = layout.kicker;
        const lines = setLines(k.tokens, { em: k.em, pitch: k.pitch, capTop: k.capTop, perLine: 6 });
        lines.forEach((line, row) => text(6, start, end, 'Kicker', line[0].x, k.capTop + row * k.pitch, line.map(({ index }) => k.tokens[index].text).join(' '), { em: k.em }));
      }
      const h = layout.headline;
      say(h.tokens, { from: start, until: end, em: h.em, pitch: h.pitch, capTop: h.capTop, most: Infinity, perLine: 3, slam: LOOK.headline.grow, style: 'Headline', drift: h.drift ?? 0, hold: false });
      for (const token of h.tokens) opened.push({ id: segment.id, at: token.start, kind: 'pop' });
      return;
    }
    if (layout.name === 'split') {
      say(said, { from: start, until: end, em: caption.em, pitch: caption.pitch, capTop: layout.line, most: layout.lines ?? caption.lines, perLine: caption.words, colours: { text: LOOK.white, box: field, boxed: ink } });
      return;
    }
    // compare
    const grey = LOOK.compare.grey;
    const words = labelsOf(timeline.language);
    label(start, end, words.old, { y: layout.label, colours: { pill: ink, text: LOOK.white, edge: LOOK.white } });
    const { em, lines } = layout.before;
    const { strike } = LOOK.compare;
    lines.forEach((line, index) => {
      const at = start + (open.strikes[index] ?? 0);
      text(5, start, end, 'Quote', LOOK.text.left, line.capTop, line.text, { em, weight: 'medium', colour: grey });
      // Struck at the middle of its small letters, drawn left to right.
      const y = Math.round(line.capTop + TYPE.cap * em - 0.27 * em - strike.h / 2);
      shape(6, at, end, LOOK.text.left - 4, y, `m 0 0 l ${line.w + 8} 0 l ${line.w + 8} ${strike.h} l 0 ${strike.h}`, { colour: LOOK.white, tags: `\\fscx0\\t(0,${ms(strike.draw)},\\fscx100)` });
      // The sound of a mark landing (sound.mjs has no pen stroke of its own yet).
      opened.push({ id: segment.id, at, kind: 'tick' });
    });
    label(start, end, open.product ? words.with(open.product) : words.fresh, { y: layout.withLabel });
    // The line said is the new way: its key phrase boxed (LOOK 6), the one it ends on when the plan named none.
    const line = said.some((token) => token.key) ? said : tokensOf(segment.words, tailKey(segment.say));
    const perLine = layout.said.em > caption.em ? 4 : caption.words;
    // Whole from frame 0 when it fits its lines (notes I8 2): its words are there at once, its key phrase's box still
    // lands as the voice says it. A line too long for that comes word by word, page by page, as before.
    const whole = setLines(line, { em: layout.said.em, pitch: layout.said.pitch, capTop: layout.said.capTop, perLine }).length <= layout.said.lines;
    const shown = whole ? line.map((token) => ({ ...token, start, ...(token.key && Number.isFinite(token.start) ? { land: token.start } : {}) })) : line;
    say(shown, { from: start, until: end, em: layout.said.em, pitch: layout.said.pitch, capTop: layout.said.capTop, most: layout.said.lines, perLine });
    tab(segment.open.band?.show ?? null);
  }

  /**
   * The answer of a question-and-answer opening on its ink card, when no recording shows it (answerCard): there on frame
   * 0, its figure settling from 88 % of its size (LOOK 6, as the result's), the words before and after it in white with
   * any other count boxed.
   */
  function drawAnswer(card, start, end) {
    const C = LOOK.ask.card;
    shape(2, start, end, card.x, card.y, roundedPath(card.w, card.h, C.radius), { tags: '\\fscx96\\fscy96\\t(0,200,0.5,\\fscx100\\fscy100)' });
    if (card.figure) {
      const f = card.figure;
      text(9, start, end, 'Figure', card.x + C.pad, f.capTop, f.text, { em: f.em, track: f.track, colour: field, tags: `\\fscx88\\fscy88\\t(0,${ms(C.settle)},0.5,\\fscx100\\fscy100)` });
    }
    const left = card.x + C.pad;
    for (const r of [card.lead, card.rest].filter(Boolean)) {
      const tokens = r.tokens.map((token) => ({ ...token, start }));
      say(tokens, { from: start, until: end, em: r.em, pitch: r.pitch, capTop: r.capTop, most: Infinity, perLine: 5, left, right: left + card.w - 2 * C.pad, column: left + card.w - 2 * C.pad, layer: 8, colours: { text: LOOK.white, box: field, boxed: ink }, style: 'Quote' });
    }
  }

  /** The name of the business, beside its tile when it has a logo. */
  function drawName(layout, start, end) {
    const title = layout.title;
    if (!title) return;
    title.lines.forEach((line, row) => text(6, start, end, 'CardTitle', line[0].x, title.capTop + row * title.pitch, line.map(({ index }) => title.tokens[index].text).join(' '), { em: title.em, tags: '\\fad(120,0)' }));
  }

  /**
   * The opening on the result: the question small at the top, the figure (counting up from LOOK.result.from of its
   * value, all of it today) while it settles from 88 % of its size, the word it counts, a second figure in a box. The
   * recording rises under it.
   */
  function drawResult(segment, start, cut, layout) {
    let y = layout.top;
    const kicker = LOOK.type.kicker;
    // A line over the figure that only says the figure again is left out: the same number twice on screen at once
    // reads as a mistake (notes I7 4, h1's "41 saves, 18 shares" over a giant 41).
    const big = figuresOfText(segment.lead.show)[0];
    const again = big && figuresOfText(segment.show).includes(big);
    const question = again ? [] : tokensOf(cleanText(segment.show ?? '')).map((token) => ({ ...token, start }));
    if (question.length) {
      // The question is read whole before the cut, on one page: it comes down in size (to 48) to stay in three lines.
      const set = fitSize(question, { em: kicker.em, least: 48, lines: 3, pitch: (size) => Math.round((size * kicker.pitch) / kicker.em), capTop: y, perLine: 6 });
      y = Math.round(say(question, { from: start, until: cut, em: set.em, pitch: set.pitch, capTop: y, most: Infinity, perLine: 6 }) + 32);
    }
    const shown = words(cleanText(segment.lead.show ?? ''));
    const at = shown.findIndex((word) => /\d/.test(word));
    const figure = at >= 0 ? figureOf(shown[at].replace(/[,.;:!?]+$/, '')) : null;
    // Above the band where it really is: it may have moved up to a gap between the recording's lines.
    const room = (segment.frame?.lead?.band ?? LOOK.result.band) - 16;
    if (!figure) {
      // No number: the result's title, as large as it fits above the band in three lines (one page, never under 60).
      const tokens = tokensOf(shown.join(' ')).map((token) => ({ ...token, start }));
      const big = LOOK.type.card;
      const set = fitSize(tokens, { em: Math.round(big.em * 0.75), least: 60, lines: 3, floor: room, pitch: (size) => Math.round((size * big.pitch) / big.em), capTop: y, perLine: 3 });
      say(tokens, { from: start, until: cut, em: set.em, pitch: set.pitch, capTop: y, most: Infinity, perLine: 3 });
      return;
    }
    const written = figureAt(figure, 1);
    // The count passes through wider figures than the last one (a 7 is wider than a 2): the size fits them all.
    const steps = Math.max(1, Math.round(LOOK.result.count * timeline.fps));
    const counted = Array.from({ length: steps + 1 }, (_, frame) => figureAt(figure, LOOK.result.from + (1 - LOOK.result.from) * easeOut(frame / steps)));
    const unitWords = [];
    let rest = at + 1;
    if (shown[rest] && !/\d/.test(shown[rest])) unitWords.push(shown[rest++].replace(/[,.;:!?]+$/, ''));
    const unit = unitWords.join(' ');
    let second = shown.slice(rest).join(' ').replace(/^[,;:\s]+|[,.;:!?]+$/g, '');
    const unitEm = LOOK.type.unit.em;
    // Clear of the figure's comma, which hangs below its baseline.
    const gap = 72;
    const widest = Math.min(...counted.map((value) => fitEm(value, LOOK.type.figure.em, LOOK.text.right - LOOK.text.left, 120)));
    // The figure and its word stand above the band; the second figure goes beside the word. The buttons' column that
    // once held them above y 840 is gone (the right limit is x 960 at every height, notes I7 4).
    const tall = (size) => y + TYPE.cap * size + (unit ? gap + (TYPE.descent - TYPE.capTop) * unitEm : 0);
    const sized = (floor) => {
      let size = widest;
      while (tall(size) > floor && size > 120) size -= 10;
      return size;
    };
    const em = sized(room);
    const track = Math.round((LOOK.type.figure.track * em) / LOOK.type.figure.em);
    const { count, from: share, size } = LOOK.result;
    const frames = Math.max(1, Math.round(count * timeline.fps));
    for (let frame = 0; frame <= frames; frame += 1) {
      const t0 = start + frame / timeline.fps;
      const t1 = frame === frames ? cut : t0 + 1 / timeline.fps;
      const p = easeOut(frame / frames);
      const scale = Math.round((size + (1 - size) * p) * 1000) / 10;
      text(9, t0, t1, 'Figure', LOOK.text.left, y, figureAt(figure, share + (1 - share) * p), { em, track, tags: `\\fscx${scale}\\fscy${scale}` });
    }
    if (!unit) return;
    const unitTop = Math.round(y + TYPE.cap * em + gap);
    // From frame 0 with its figure (a first frame of "1,922" alone said less), sliding the last 40 px in.
    text(9, start, cut, 'Figure', LOOK.text.left, unitTop, cleanText(unit), { em: unitEm, move: { dx: 40, ms: 200 } });
    if (!second) return;
    // The second figure in a box beside the word, if it fits there.
    const secondEm = 84;
    const x = LOOK.text.left + textWidth(unit, unitEm) + 56;
    const boxed = tokensOf(second).map((token, index) => ({ ...token, key: true, start: start + 0.6 + index * 0.1 }));
    const fitsBeside = x + textWidth(second, secondEm) + 2 * Math.round(LOOK.key.padX * secondEm) <= LOOK.text.right;
    if (fitsBeside) say(boxed, { from: start, until: cut, em: secondEm, pitch: secondEm, capTop: Math.round(unitTop + (TYPE.cap * unitEm - TYPE.cap * secondEm) / 2), most: 1, perLine: 6, left: x });
  }

  /**
   * The proof: a white card that rises and settles on the field, a quote mark, stars, the quote word by word with its
   * key phrase in a field-coloured box as it is said, who said it and where. A figure takes the quote's place. Every
   * word given is drawn: a long quote takes the room of the quote mark, then grows the card, then gets smaller.
   */
  function drawProof(segment, layout, said) {
    const { start, end } = segment;
    const visual = segment.visual ?? {};
    const card = layout.card;
    const rise = { dy: card.rise, ms: 280 };
    const settled = start + 0.3;
    const left = card.x + card.pad;
    const right = card.x + card.w - card.pad;
    const stars = Number.isInteger(visual.stars) ? visual.stars : 0;
    const starSize = 52;
    const below = card.y + card.pad + (stars ? starSize + 28 : 0);
    // Who said it and where, from the bottom of the card up. Without a source, what follows the first comma of `by` is it.
    const by = cleanText(visual.by ?? '');
    const comma = !visual.source && by.includes(',') ? by.indexOf(',') : -1;
    const name = comma > 0 ? by.slice(0, comma).trim() : by;
    const source = cleanText(visual.source ?? (comma > 0 ? by.slice(comma + 1).trim() : ''));
    const credit = LOOK.type.credit.em;
    const creditPitch = Math.round(credit * 1.3);
    // The credits sit low on the card, below the top of the buttons' column: they keep left of it.
    const low = Math.min(right, LOOK.text.column);
    const nameTokens = tokensOf(name);
    const sourceTokens = tokensOf(source);
    const sourceLines = source ? setLines(sourceTokens, { em: credit, weight: 'medium', left, right: low, perLine: 8 }) : [];
    // The name on one line down to 40 px, else on `rows` lines down to 30; a name longer than that takes what it needs.
    const credits = (rows) => {
      const em = name ? fitSize(nameTokens, { em: fitEm(name, LOOK.type.name.proof, low - left, 40), least: 30, lines: rows, left, right: low, perLine: 8 }).em : LOOK.type.name.proof;
      const lines = name ? setLines(nameTokens, { em, left, right: low, perLine: 8 }) : [];
      const pitch = Math.round(em * 1.15);
      const tall = (sourceLines.length ? Math.round((TYPE.descent - TYPE.capTop) * credit) + (sourceLines.length - 1) * creditPitch + 30 : 0) + (name ? Math.round(TYPE.cap * em) + (lines.length - 1) * pitch : 0);
      return { em, lines, pitch, tall };
    };
    let byline = credits(2);

    // The card grows down to the safe area's bottom (its shadow included) only for a quote that needs it.
    let h = card.h;
    // It keeps room to sink (below) inside the safe area.
    const tallest = SAFE.bottom - card.shadow - card.y - card.drift;
    let mark = 250;
    let quoteEm = LOOK.type.quote.em;
    const quote = tokensOf(cleanText(visual.quote ?? '')).map((token) => ({ ...token }));
    const boxed = new Set(keyWords(quote.map((token) => token.text)));
    quote.forEach((token, index) => {
      token.key = boxed.has(index);
    });
    const figureOnly = visual.figure && !visual.quote;
    if (!figureOnly) {
      const markRoom = (size) => (size ? Math.round(0.38 * size) + 40 : 0);
      const fits = (size, em, height, rows) => {
        const capTop = below + markRoom(size);
        const pitch = Math.round(em * 1.15);
        const lines = setLines(sayable(quote, { em, pitch, capTop, left, right, perLine: 5 }), { em, pitch, capTop, left, right, perLine: 5 });
        return capTop + (lines.length - 1) * pitch + (TYPE.descent - TYPE.capTop) * em <= card.y + height - card.pad - credits(rows).tall - 48;
      };
      // Largest first: the quote keeps 92 to 68 with the mark, then 76 to 60 with a smaller mark, then 68 to 60 with
      // none; then the card grows, and the name takes one line; only then does the quote get smaller, down to 40.
      const tries = [...[92, 84, 76, 68].map((em) => [250, em, card.h, 2]), ...[76, 68, 60].map((em) => [160, em, card.h, 2]), ...[68, 60].map((em) => [0, em, card.h, 2]), [0, 60, tallest, 2], [0, 60, tallest, 1], ...[56, 52, 48, 44, 40].map((em) => [0, em, tallest, 1])];
      const chosen = tries.find((item) => fits(...item)) ?? tries[tries.length - 1];
      [mark, quoteEm, h] = chosen;
      byline = credits(chosen[3]);
    }
    const { em: nameEm, lines: nameLines, pitch: namePitch } = byline;
    const bottomOfCard = card.y + h - card.pad;
    // Once it has risen, the whole card sinks slowly to the end of the shot, everything on it together (notes I11 1: the
    // made card held 3.1 s still, as long as its line, and failed its own check): it never sits still, whatever its
    // length. `card.rate` px a second, at most `card.drift`.
    const sink = Math.min(card.drift, card.rate * Math.max(0, end - settled));
    const sunk = (from, to) => (sink > 0 ? sinking(sink, settled, end, from, to) : null);
    // What rises with the card is drawn twice: rising until it settles, then sinking from there.
    const risen = (draw, firstTags = '') => {
      draw(start, settled, { move: rise, tags: firstTags });
      draw(settled, end, { move: sunk(settled, end), tags: '' });
    };
    risen((from, to, { move, tags }) => shape(1, from, to, card.x + card.shadow, card.y + card.shadow, roundedPath(card.w, h, card.radius), { move, tags }), '\\fad(120,0)');
    risen((from, to, { move, tags }) => shape(2, from, to, card.x, card.y, roundedPath(card.w, h, card.radius), { colour: LOOK.white, move, tags: `\\bord${card.outline}\\3c${assColour(ink)}${tags}` }), '\\fad(120,0)');
    const sourceTop = bottomOfCard - Math.round((TYPE.descent - TYPE.capTop) * credit) - (sourceLines.length - 1) * creditPitch;
    const bottom = sourceLines.length ? sourceTop - 30 : bottomOfCard;
    const nameTop = name ? bottom - Math.round(TYPE.cap * nameEm) - (nameLines.length - 1) * namePitch : bottom;
    // Who said it comes once the first words are read, and where after it: the card keeps arriving.
    const named = settled + 0.4;
    sourceLines.forEach((line, row) => {
      line.forEach(({ index, x }) => text(5, named + 0.2, end, 'Credit', x, sourceTop + row * creditPitch, sourceTokens[index].text, { em: credit, weight: 'medium', move: sunk(named + 0.2, end), tags: '\\fad(150,0)' }));
    });
    nameLines.forEach((line, row) => text(5, named, end, 'Credit', line[0].x, nameTop + row * namePitch, line.map(({ index }) => nameTokens[index].text).join(' '), { em: nameEm, move: sunk(named, end), tags: '\\fad(150,0)' }));
    // The stars arrive one by one after the name (LOOK 6).
    const starsAt = named + 0.35;
    const starStep = 0.12;
    // The lit ones one by one, then the unlit ones of the five together.
    for (let at = 0; stars && at < 5; at += 1) {
      const from = starsAt + Math.min(at, stars) * starStep;
      shape(4, from, end, left + at * (starSize + 10), card.y + card.pad, starPath(starSize), { colour: at < stars ? field : LOOK.white, move: sunk(from, end), tags: `\\bord3\\3c${assColour(ink)}\\fad(120,0)` });
    }

    if (figureOnly) {
      const figure = cleanText(visual.figure);
      const em = fitEm(figure, LOOK.type.figure.em, right - left, 60);
      const track = Math.round((LOOK.type.figure.track * em) / LOOK.type.figure.em);
      // Settling from 88 % over 0.45 s, through the rise: the second event goes on from where the first left it.
      // As far as the first event's \t got, its accel 0.5 included (review of I11: 96 % linear, 97.8 % drawn).
      const grown = Math.round(88 + 12 * Math.min(1, (settled - start) / 0.45) ** 0.5);
      risen((from, to, { move }) => text(5, from, to, 'Figure', left, below + 20, figure, { em, track, move, tags: from === start ? '\\fscx88\\fscy88\\t(0,450,0.5,\\fscx100\\fscy100)' : `\\fscx${grown}\\fscy${grown}\\t(0,${Math.round(450 - (settled - start) * 1000)},0.5,\\fscx100\\fscy100)` }));
      const labelWords = tokensOf(cleanText(visual.label ?? '')).map((token, index) => ({ ...token, start: settled + 0.2 + index * 0.1 }));
      say(labelWords, { from: start, until: end, em: LOOK.type.kicker.em, pitch: LOOK.type.kicker.pitch, capTop: Math.round(below + 20 + TYPE.cap * em + 48), most: Infinity, perLine: 5, left, right, layer: 6, drift: sink, driftFrom: settled });
      return;
    }
    if (mark) risen((from, to, { move, tags }) => text(4, from, to, 'Quote', left, below + (TYPE.capTop - 0.364) * mark, '“', { em: mark, track: 0, move, tags }), '\\fad(120,0)');
    const capTop = below + (mark ? Math.round(0.38 * mark) + 40 : 0);
    const pitch = Math.round(quoteEm * 1.15);
    // The quote is not the voice: its first line is there as the card settles, the rest comes at a quick steady pace,
    // all on screen a second before the shot ends, and its key phrase's box lands when the voice says it (by then at
    // the latest). One word alone on a white card for half a second read as a blank card (notes I6 8).
    // The first line is on the card from its first frame, and the rest follows within the card's rise: a card holding
    // two words for a second read as blank (notes I8 4, "Built and" alone at h1 20 s).
    const first = start + 0.15;
    const last = Math.max(first, end - 1);
    // The words of its first line as say() will set them (a guess from the width alone put a word of line 2 in it).
    const shown = start;
    const opening = setLines(quote, { em: quoteEm, pitch, capTop, perLine: 5, left, right })[0]?.length ?? quoteFirstLine(quote.map((token) => token.text), quoteEm, right - left);
    const rest = quote.length - opening;
    const step = rest > 0 ? Math.min(0.05, Math.max(0.03, (last - first) / rest)) : 0;
    const heard = said.map((token) => token.text);
    const match = keyWords(heard, quote.filter((_, at) => boxed.has(at)).map((item) => item.text).join(' '));
    quote.forEach((token, index) => {
      token.start = index < opening ? shown : first + (index - opening + 1) * step;
      // Its words come in order; the key phrase's box lands when the voice says it (by `last` at the latest). Holding
      // its words back for the voice left a hole in the quote while the words after them were read (review of I6).
      if (token.key && match.length) token.land = Math.min(Math.max(token.start, said[match[0]].start ?? token.start), Math.max(token.start, last));
    });
    // Read, not said: a long one may go under the 60 px of spoken words (style Quote). Its page starts with its first
    // line, all of it at once, as the card settles: never one word alone on the card (review of I6). It sinks with the card.
    say(quote, { from: shown, until: end, em: quoteEm, pitch, capTop, most: Infinity, perLine: 5, left, right, colours: { text: ink, box: field, boxed: ink }, style: 'Quote', drift: sink, driftFrom: settled });
  }

  const notice = noticeParts(timeline.notice, labelsOf(timeline.language).badge);
  if (notice) {
    // On every frame, small and steady, above everything else: the badge, then the words in ink at 80 % on the field.
    // Where an opening puts ink or a person's picture under it (compare, split), the badge turns white with ink letters
    // and the words white at 85 % (LOOK 7); over a picture they sit on an ink plate, so a bright face never hides them.
    const { badge } = notice;
    const runs = [];
    for (const segment of timeline.segments) {
      const under = segmentSurface(segment);
      const last = runs[runs.length - 1];
      if (last && last.under === under) last.to = segment.end;
      else runs.push({ under, from: segment.start, to: segment.end });
    }
    if (runs.length) {
      runs[0].from = 0;
      runs[runs.length - 1].to = timeline.seconds;
    }
    const alpha = (share) => `\\1a&H${Math.round((1 - share) * 255).toString(16).toUpperCase().padStart(2, '0')}&`;
    for (const { under, from, to } of runs) {
      const onField = under === 'field';
      if (under === 'picture') {
        const right = Math.min(LOOK.text.right, Math.max(...notice.lines.map((line) => line.x + line.w)) + 10);
        const bottom = notice.lines.at(-1).capTop + Math.round(TYPE.cap * notice.em) + LOOK.notice.padY + 2;
        shape(9, from, to, SAFE.left, SAFE.top, roundedPath(right - SAFE.left, bottom - SAFE.top, 10), { tags: alpha(0.72) });
      }
      shape(10, from, to, badge.x, badge.y, roundedPath(badge.w, badge.h, badge.h / 2), onField ? {} : { colour: LOOK.white });
      text(11, from, to, 'Notice', badge.x + LOOK.notice.padX, LOOK.notice.capTop, badge.text, { em: badge.em, colour: onField ? field : ink });
      for (const line of notice.lines) text(11, from, to, 'Notice', line.x, line.capTop, line.text, { em: notice.em, weight: 'medium', ...(onField ? {} : { colour: LOOK.white }), tags: alpha(onField ? LOOK.type.notice.alpha : 0.85) });
    }
  }
  landed?.push(...opened);
  events.sort((one, other) => one.layer - other.layer || one.start - other.start);
  return `${[...head, ...events.map((event) => event.line)].join('\n')}\n`;
}
