import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, extname, join } from 'node:path';

import { TIKTOK_RISK, checkVideo, wordingOf } from './check.mjs';
import { CANVAS, LOOK, SAFE, SCENE_ID, TYPE, cleanText, copiedRun, inSafe, keyWords, noticeParts, sceneId, shotWords, words as wordsOf } from './creative.mjs';
import { MediaError, ffmpeg, probe } from './media.mjs';
import { letterHeights, readLines, textLines } from './screen.mjs';
import { EFFECTS } from './sound.mjs';

/**
 * Scenes the planner composes (notes I5, the owner's "mixto"): a shot of graphics written as HTML and rendered to video
 * by HyperFrames, an optional tool. The code keeps what must not go wrong: the size and timing, the safe area, the
 * letters' size, the AI line, the person's clip, the sound and the checks. A scene that cannot be rendered, or fails a
 * check, is not used: the shot is drawn the built-in way and the owner and the planner are told why, in plain words.
 * The pure parts (what a scene may refer to, its settings, its variables, what its frames show) are tested without
 * HyperFrames; the runner is thin.
 */

/**
 * - `renderer`: the HyperFrames the scenes are drawn and checked with. Another version draws them differently, so it
 *   is pinned and part of a version's fingerprint.
 * - `render`, `check`: seconds a scene may take to render (notes I5 3) and to be checked.
 * - `text`, `assets`, `files`: the most a scene folder may hold (notes I5 7).
 * - `sample`: frames are looked at every this many seconds (two samples in a row make a finding, so anything on screen
 *   for half a second is seen); `sheet`: a draft's sheet shows one every this many. `letters`: the least height of a
 *   line of letters, in px of the canvas (LOOK 4, camera.mjs LEGIBLE). `still`: what checkVideo holds a shot to (LOOK 8).
 * - `edge`, `cell`, `marks`: a cell of `cell` px outside the safe area with `marks` strong edges (`edge` grey levels
 *   apart, every other px) is drawn on: letters, a logo, a shape. A flat field or a blurred picture has none, and
 *   neither has a seam between two full-bleed colours: a row (or column) that changes over `seam` of its length.
 * - `dense`: how much of a line's box its ink may fill (screen.mjs TEXT.dense is for interface text; the look's
 *   ExtraBold at 100 px and more fills over half). `reads`: the most frames read with OCR for one scene.
 * - `footer`: below `top` the app writes its white caption, so a scene keeps it dark (LOOK 3): a mean grey over
 *   `bright` there is a finding. `band`: the recording's band starts at `top` or lower, under the AI line and the words.
 * - `said`: the share of the words said (of
 *   three letters or more) a scene shows, for a viewer with the sound off. `glass`: a line in the recording's band
 *   whose ink stands less than this from its background is the recording's dimmed glass, not the scene's.
 */
export const SCENE = {
  renderer: { name: 'hyperframes', version: '0.9.65' },
  fps: CANVAS.fps,
  render: 90,
  check: 45,
  text: 1024 * 1024,
  assets: 50 * 1024 * 1024,
  files: 400,
  sample: 0.25,
  sheet: 0.5,
  letters: 30,
  still: { early: 1, most: 2, opening: 3 },
  edge: 60,
  cell: 24,
  marks: 10,
  seam: 0.6,
  dense: 0.65,
  reads: 16,
  footer: { top: 1480, bright: 140 },
  band: { top: 400 },
  said: 0.4,
  glass: 100,
  // notes I9 5: a scene is not used when, for over `seconds`, it leaves more than `black` of the clear area black and
  // bare (where the look keeps the field to y 1480, LOOK 3), or more than `most` of it bare of any colour. A row is bare
  // when fewer than `marks` of its px step more than `step` grey levels to the next but one, and black at a mean grey of
  // `dark` or less (the field's palette starts at 170). `most` lets a field stand around big words as the look's own
  // card (0.27 once its words are in) and typed opening (0.4) do (review of I9: at 0.25 of any colour, 41 of 41 scenes
  // failed). A speck (`speck` px or less each way, nothing within `apart` px) on the first frame is a bar not started.
  empty: { black: 0.1, most: 0.6, seconds: 1, step: 24, marks: 2, gap: 64, dark: 90 },
  speck: { size: 24, apart: 24, contrast: 48 },
};

export { SCENE_ID, sceneId };

/**
 * What the code puts into a scene's folder before it is rendered, so it needs nothing from outside: GSAP (from the
 * HyperFrames install: it is not ours to ship), the two fonts of the look, the logo and the recording's band.
 */
export const PROVIDED = {
  gsap: 'gsap.min.js',
  heavy: 'assets/fonts/Montserrat-ExtraBold.ttf',
  medium: 'assets/fonts/Montserrat-SemiBold.ttf',
  band: 'assets/band.mp4',
  logo: 'assets/logo',
};

/** Files read as text when a scene is inspected; everything else counts as an asset. */
const TEXT_FILES = new Set(['.html', '.htm', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.md', '.xml']);
const SOUND_FILES = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.oga', '.flac', '.opus', '.aif', '.aiff', '.weba']);
const GENERIC_FONTS = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'inherit', 'initial', 'unset', 'revert', 'system-ui', 'emoji', 'math']);

// ---------------------------------------------------------------------------
// What a scene is made of, read from disk once and judged by pure functions.

/**
 * The files of a scene folder: `{ files: [{ path, bytes, text, link }], over }`. `path` is relative, with `/`; `text`
 * is the content of a text file (null for assets, and for a file past the size limits); `link` is a symbolic link or
 * anything that is not a plain file or folder. `over` says the walk stopped at SCENE.files.
 */
export function readSceneFolder(dir) {
  const files = [];
  let textBytes = 0;
  let over = false;
  const walk = (folder, prefix, depth) => {
    for (const name of readdirSync(folder).sort()) {
      if (files.length >= SCENE.files) {
        over = true;
        return;
      }
      const full = join(folder, name);
      const path = prefix ? `${prefix}/${name}` : name;
      const stat = lstatSync(full);
      if (stat.isDirectory() && !stat.isSymbolicLink()) {
        if (depth < 6) walk(full, path, depth + 1);
        else files.push({ path, bytes: 0, text: null, link: true });
        continue;
      }
      if (!stat.isFile()) {
        files.push({ path, bytes: 0, text: null, link: true });
        continue;
      }
      const isText = TEXT_FILES.has(extname(name).toLowerCase());
      textBytes += isText ? stat.size : 0;
      files.push({ path, bytes: stat.size, text: isText && textBytes <= SCENE.text ? readFileSync(full, 'utf8') : null, link: false, isText });
    }
  };
  if (existsSync(dir) && statSync(dir).isDirectory()) walk(dir, '', 0);
  return { files, over };
}

/** The attributes and CSS that point at a file. */
const REFERENCES = [
  /\b(?:src|href|poster|action|data-composition-src|xlink:href|data)\s*=\s*"([^"]*)"/gi,
  /\b(?:src|href|poster|action|data-composition-src|xlink:href|data)\s*=\s*'([^']*)'/gi,
  /\burl\(\s*["']?([^"')]*)["']?\s*\)/gi,
  /@import\s+["']([^"']+)["']/gi,
  /\bimport\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/g,
  /\bfrom\s+["']([^"']+)["']/g,
];

/** What a scene may never use: ways out of its folder to the network, and pages inside pages. */
const REACHES = [
  [/\bfetch\s*\(/, 'fetch()'],
  [/\bXMLHttpRequest\b/, 'XMLHttpRequest'],
  [/\bWebSocket\b/, 'a WebSocket'],
  [/\bEventSource\b/, 'an EventSource'],
  [/\bsendBeacon\b/, 'sendBeacon'],
  [/\bimportScripts\b/, 'importScripts'],
  [/\bnew\s+(?:Shared)?Worker\b/, 'a worker'],
  [/\bserviceWorker\b/, 'a service worker'],
  [/\bRTCPeerConnection\b/, 'a peer connection'],
  [/\bwindow\.open\s*\(/, 'window.open'],
  [/\blocation\s*(?:\.href\s*)?=[^=]/, 'a change of location'],
  [/<\s*(?:iframe|object|embed|frame|portal)\b/i, 'a page inside the page'],
  [/<\s*base\b/i, 'a <base> address'],
  [/<\s*meta\b[^>]*http-equiv/i, 'a <meta http-equiv>'],
];

/** The XML namespaces an SVG or an HTML page names without ever fetching them. */
const NAMESPACES = /https?:\/\/www\.w3\.org\/[\w./-]*/gi;

/**
 * Whether a scene may be rendered (notes I5 7): `{ problems, families }`, each problem one plain sentence ending in a
 * full stop. A scene is refused when it has no index.html, links out of its folder, holds too much, carries a sound of
 * its own (its sounds are named in scene.json, notes I5 10), refers to the internet or to a file outside its folder,
 * uses a way to reach the network, or a font that is not in its folder (HyperFrames would fetch it from Google).
 * `provided` are the files the code puts in before rendering (PROVIDED), which a scene may refer to.
 */
export function inspectScene(files, { over = false, provided = Object.values(PROVIDED) } = {}) {
  const problems = [];
  const add = (text) => {
    if (!problems.includes(text)) problems.push(text);
  };
  const list = Array.isArray(files) ? files : [];
  if (!list.some((file) => file.path === 'index.html' && !file.link)) add('It has no index.html.');
  if (over) add(`It holds more than ${SCENE.files} files.`);
  const textBytes = list.filter((file) => file.isText ?? TEXT_FILES.has(extname(file.path).toLowerCase())).reduce((sum, file) => sum + (file.bytes ?? 0), 0);
  const assetBytes = list.filter((file) => !(file.isText ?? TEXT_FILES.has(extname(file.path).toLowerCase()))).reduce((sum, file) => sum + (file.bytes ?? 0), 0);
  if (textBytes > SCENE.text) add('Its text files are over 1 MB.');
  if (assetBytes > SCENE.assets) add('Its pictures and other files are over 50 MB.');
  for (const file of list) {
    if (file.link) add(`${file.path} is a link or a special file, not a plain file in its folder.`);
    if (SOUND_FILES.has(extname(file.path).toLowerCase())) add(`It carries a sound of its own (${file.path}): a scene names its sounds in scene.json.`);
  }
  const present = new Set([...list.filter((file) => !file.link).map((file) => file.path), ...provided.filter((name) => !name.endsWith('/logo')), 'assets/logo.png', 'assets/logo.jpg', 'assets/logo.svg', 'assets/logo.webp']);
  const declared = new Set();
  const used = [];
  for (const file of list) {
    if (typeof file.text !== 'string') continue;
    const text = file.text.replace(NAMESPACES, '');
    const where = dirname(file.path) === '.' ? '' : dirname(file.path);
    const internet = /\b(?:https?|wss?|ftp|file):/i.exec(text) ?? /(?:\b(?:src|href|poster|data-composition-src)\s*=\s*["']?|url\(\s*["']?)\s*\/\//i.exec(text);
    if (internet) add(`${file.path} refers to the internet (${internet[0].trim()}): a scene uses only the files in its folder (GSAP and the fonts are given as gsap.min.js and assets/fonts).`);
    for (const [pattern, name] of REACHES) if (pattern.test(text)) add(`${file.path} uses ${name}, which could reach outside the scene.`);
    if (/<\s*audio\b/i.test(text) || /data-has-audio\s*=\s*["']?true/i.test(text)) add(`${file.path} plays a sound of its own: a scene names its sounds in scene.json.`);
    for (const pattern of REFERENCES) {
      for (const match of text.matchAll(pattern)) {
        const value = match[1].trim();
        if (!value || /^(?:data:|#|about:blank$|javascript:void)/i.test(value) || /\$\{|\{\{|var\(/.test(value)) continue;
        if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^[a-z]:[\\/]/i.test(value)) continue; // a scheme: refused above
        const clean = value.split(/[?#]/)[0];
        if (/^[\\/~]/.test(clean) || /^[a-z]:[\\/]/i.test(clean) || clean.split(/[\\/]/).includes('..')) {
          add(`${file.path} refers to ${value}, outside the scene's folder.`);
          continue;
        }
        const target = joinPosix(where, clean.replace(/^\.\//, ''));
        if (!present.has(target) && !present.has(clean.replace(/^\.\//, ''))) add(`${file.path} refers to ${value}, which is not in the scene's folder.`);
      }
    }
    for (const block of text.matchAll(/@font-face\s*\{([^}]*)\}/gi)) {
      const family = /font-family\s*:\s*["']?([^;"']+)["']?/i.exec(block[1])?.[1]?.trim();
      if (family) declared.add(family.toLowerCase());
    }
    const outsideFaces = text.replace(/@font-face\s*\{[^}]*\}/gi, '');
    for (const match of outsideFaces.matchAll(/font-family\s*:\s*([^;}"\n]+(?:"[^"]*"[^;}\n]*)*)/gi)) used.push(match[1]);
    for (const match of outsideFaces.matchAll(/\bfont\s*:\s*[^;}]*?\d+(?:px|em|rem|pt|%)(?:\s*\/\s*[\d.]+\w*)?\s+([^;}]+)/gi)) used.push(match[1]);
  }
  for (const value of used) {
    const first = value.split(',')[0].trim().replace(/^["']|["']$/g, '').trim();
    if (!first || GENERIC_FONTS.has(first.toLowerCase()) || first.startsWith('var(')) continue;
    if (!declared.has(first.toLowerCase())) add(`It uses the font “${first}”, which is not in its folder: use the fonts given in assets/fonts with @font-face.`);
  }
  return { problems, families: [...declared] };
}

/** `a/b` joined the way a page resolves a relative path, with no `..` (refused before). */
function joinPosix(base, path) {
  return (base ? `${base}/${path}` : path).split('/').filter((part) => part && part !== '.').join('/');
}

/** A rectangle of the canvas as a scene declares it, in whole px and inside the canvas, or null. */
function rectOf(raw, least = 40) {
  if (!raw || typeof raw !== 'object') return null;
  const [x, y, w, h] = ['x', 'y', 'w', 'h'].map((name) => Number(raw[name]));
  if (![x, y, w, h].every(Number.isFinite) || w < least || h < least) return null;
  const left = Math.max(0, Math.round(x));
  const top = Math.max(0, Math.round(y));
  const right = Math.min(CANVAS.width, Math.round(x + w));
  const bottom = Math.min(CANVAS.height, Math.round(y + h));
  return right - left >= least && bottom - top >= least ? { x: left, y: top, w: right - left, h: bottom - top } : null;
}

/**
 * A scene's settings (its scene.json beside index.html), in a known shape: `room` where the code puts the person
 * (`shape` 'rect', or 'round' for a circle as wide as its height), `band` where it shows the recording's band, `events`
 * the sounds it asks for on the shot's clock (kinds of sound.mjs EFFECTS, never files: notes I5 10), `surface` what it
 * says is under the AI line ('field', 'ink' or 'picture'); what its frames show there decides (surfaceOf). A room on a
 * shot with no person is dropped. `notes` say what was dropped. `problems` stop the scene: a shot with a person and no
 * room for them (notes I5 1), a recording shown up where the AI line and the words go.
 */
export function sceneSettings(raw, { seconds = Infinity, face = null } = {}) {
  const given = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const notes = [];
  const problems = [];
  let room = rectOf(given.room, 120);
  if (given.room && !room) notes.push('Its room for the person is not a rectangle of the canvas at least 120 px a side, so it has none.');
  if (room) {
    const round = given.room.shape === 'round' || (given.room.shape === undefined && face === 'corner');
    if (round) {
      const size = Math.min(room.w, room.h);
      room = { x: room.x + Math.round((room.w - size) / 2), y: room.y + Math.round((room.h - size) / 2), w: size, h: size, shape: 'round' };
    } else room = { ...room, shape: 'rect' };
  }
  // A room is only for a person: on a shot with none it would hide nothing and excuse what is drawn there.
  if (room && !face) {
    notes.push('It leaves room for a person, but this shot has none, so that part is checked like the rest.');
    room = null;
  }
  const band = rectOf(given.band, 40);
  if (given.band && !band) notes.push('Where it shows the recording is not a rectangle of the canvas, so the whole recording is held to the safe area.');
  // The recording is read in the safe area as a recording, so it may not reach up to the AI line and the words.
  if (band && band.y < SCENE.band.top) problems.push(`It shows the recording from y ${band.y}, above y ${SCENE.band.top}, where the AI line and the words go.`);
  const events = [];
  for (const event of Array.isArray(given.events) ? given.events.slice(0, 40) : []) {
    const at = Number(event?.at);
    if (!Object.hasOwn(EFFECTS, event?.kind) || !Number.isFinite(at) || at < 0 || at > seconds) {
      notes.push(`A sound it asks for (${String(event?.kind ?? '?').slice(0, 20)} at ${Number.isFinite(at) ? at : '?'} s) is not one of ${Object.keys(EFFECTS).join(', ')} inside the shot, so it is left out.`);
      continue;
    }
    events.push({ at: Math.round(at * 1000) / 1000, kind: event.kind });
  }
  events.sort((one, other) => one.at - other.at);
  const surface = ['field', 'ink', 'picture'].includes(given.surface) ? given.surface : 'picture';
  if (face && !room) problems.push('It leaves no room for the person (scene.json "room"), and the person of this shot is always shown.');
  return { room, band, events, surface, notes, problems };
}

/** The business the closing card names: its name, address and logo file. */
function closingOf(plan) {
  const card = [...(plan?.beats ?? [])].reverse().find((beat) => beat.visual?.kind === 'card' && (beat.visual.title || beat.visual.url))?.visual ?? null;
  return { name: card?.title ?? null, address: card?.url ?? null, logo: card?.logo ?? null };
}

/** The number of a text and the word after it ("1,922 views": 1,922 and views), or nulls. */
function figureParts(text) {
  const shown = wordsOf(cleanText(text ?? ''));
  const at = shown.findIndex((word) => /\d/.test(word));
  if (at < 0) return { figure: null, unit: null };
  const unit = shown[at + 1] && !/\d/.test(shown[at + 1]) ? shown[at + 1].replace(/[,.;:!?]+$/, '') : null;
  return { figure: shown[at].replace(/[,.;:!?]+$/, ''), unit };
}

/**
 * Where the AI line sits (LOOK 7), as a rectangle of the canvas: a scene keeps its own text out of it, since the line is
 * burned over every frame. Null with no line.
 */
export function noticeBox(notice) {
  const parts = noticeParts(notice);
  if (!parts) return null;
  const right = Math.max(parts.badge.x + parts.badge.w, ...parts.lines.map((line) => line.x + line.w));
  const bottom = parts.lines.at(-1).capTop + Math.round(TYPE.cap * parts.em) + LOOK.notice.padY + 2;
  return { x: SAFE.left, y: SAFE.top, w: Math.min(SAFE.right, right + 10) - SAFE.left, h: bottom - SAFE.top };
}

/**
 * Everything a scene is given (notes I5 2), as HyperFrames variables: the shot's length from its voice take, the words
 * said with their times on the shot's clock and the key words, the look's colours, the business, the figure, the proof
 * and the fields of an opening, where the safe area and the AI line are, and the files put in its folder. A scene
 * shows these values; it never retypes a number or a quote (sceneTexts). `band` is the recording's band as the code cut
 * it (`{ top, seconds, from, arrives, mark }`, its file `assets/band.mp4`), `logo` the logo's file in the folder.
 */
export function sceneVariables({ plan, segment, timeline = null, band = null, logo = null, room = null }) {
  const visual = segment.visual ?? {};
  const said = shotWords(segment).map((word) => ({ text: word.text, start: round3(word.start), end: round3(word.end) }));
  const boxed = new Set(keyWords(said, segment.key));
  const open = segment.open ?? {};
  const business = closingOf(plan);
  const shown = segment.lead?.show ?? open.band?.show ?? (open.answer || null) ?? (visual.kind === 'proof' ? visual.figure : null) ?? segment.show;
  const { figure, unit } = figureParts(shown);
  const hook = segment.hook ? plan?.hooks?.find((item) => item.id === segment.id) : null;
  return {
    seconds: round3(segment.seconds),
    frames: segment.frames,
    fps: timeline?.fps ?? CANVAS.fps,
    width: CANVAS.width,
    height: CANVAS.height,
    shot: segment.id,
    opening: Boolean(segment.hook),
    kind: visual.kind ?? 'card',
    person: segment.face ?? null,
    field: timeline?.field ?? LOOK.field,
    ink: LOOK.ink,
    white: LOOK.white,
    say: segment.say ?? '',
    show: segment.show ?? '',
    key: segment.key ?? '',
    key_words: said.filter((_, index) => boxed.has(index)).map((word) => word.text),
    words: said.map((word, index) => ({ ...word, key: boxed.has(index) })),
    name: business.name ?? '',
    address: (visual.kind === 'card' ? visual.url : null) ?? business.address ?? '',
    logo: logo ?? '',
    figure: figure ?? '',
    unit: unit ?? '',
    quote: visual.kind === 'proof' ? visual.quote ?? '' : '',
    by: visual.kind === 'proof' ? visual.by ?? '' : '',
    source: visual.kind === 'proof' ? visual.source ?? '' : '',
    stars: visual.kind === 'proof' ? visual.stars ?? 0 : 0,
    label: visual.kind === 'proof' ? visual.label ?? '' : '',
    title: visual.kind === 'card' ? visual.title ?? '' : '',
    line: visual.kind === 'card' ? visual.line ?? '' : '',
    kicker: open.kicker ?? hook?.kicker ?? '',
    ask: open.ask ?? hook?.ask ?? '',
    answer: open.answer ?? hook?.answer ?? '',
    before: open.before ?? hook?.before ?? [],
    product: open.product ?? hook?.product ?? '',
    band: band ? { file: PROVIDED.band, top: band.top, width: CANVAS.width, height: CANVAS.height - band.top, seconds: round3(band.seconds), from: round3(band.from ?? 0), arrives: round3(band.arrives ?? 0), mark: band.mark ?? null } : null,
    room: room ?? null,
    safe: { left: SAFE.left, right: SAFE.right, top: SAFE.top, bottom: SAFE.bottom, column: { ...SAFE.column } },
    notice: noticeBox(timeline?.notice) ?? null,
    fonts: { heavy: PROVIDED.heavy, medium: PROVIDED.medium },
  };
}

const round3 = (value) => Math.round(value * 1000) / 1000;

/** The words of the variables a scene may show: a number or a quote it draws must be in one of them. */
const TEXT_VARIABLES = ['say', 'show', 'key', 'name', 'address', 'figure', 'unit', 'quote', 'by', 'source', 'label', 'title', 'line', 'kicker', 'ask', 'answer', 'product'];

/** The texts of a scene's variables, each as a string (the old way's lines one each, the stars as a count). */
export function variableTexts(variables) {
  const texts = TEXT_VARIABLES.map((name) => variables?.[name]).filter((value) => typeof value === 'string' && value);
  for (const line of Array.isArray(variables?.before) ? variables.before : []) if (typeof line === 'string') texts.push(line);
  for (const word of Array.isArray(variables?.words) ? variables.words : []) if (typeof word?.text === 'string') texts.push(word.text);
  return texts;
}

/** The digits of a written number, with its separators dropped: "1,922" and "1.922" are both 1922. */
const digitsOf = (text) => String(text).replace(/[^\d]/g, '');

/** A word compared loosely: lower case, letters and digits. */
const bareText = (text) => String(text ?? '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Words a scene must not draw: TikTok's own name or interface, and buttons that are not there (notes I5 4). */
const FAKE_UI = /\b(?:tap|taps|tapping|swipe|swiping|double[- ]?tap|tiktok|for you page)\b/i;
const PLAY_ICONS = /[▶►⏵▷⏯]/u;

/**
 * What a scene writes that it may not (notes I5 4): numbers that are none of its variables', quotes that are not
 * theirs, TikTok's name, fake buttons and play icons. `texts` are what it writes (its text nodes, or what was read off
 * its frames), `variables` what it was given. A number is a run of two digits or more; one read that is part of a
 * number given ("1,92" of "1,922") is let be, since a reading can miss a digit. `also`: texts read off the recording
 * it was given, which count as given. Answers what it did, as sceneFinding words it ("wrote the number 41, which ...").
 */
export function sceneTexts(texts, variables, { also = [] } = {}) {
  const found = [];
  const given = [...variableTexts(variables), ...also.filter((text) => typeof text === 'string' && text)];
  const numbers = given.flatMap((text) => (String(text).match(/\d[\d,.]*/g) ?? []).map(digitsOf)).filter(Boolean);
  const plain = given.map(bareText);
  for (const text of Array.isArray(texts) ? texts : []) {
    const value = String(text ?? '');
    for (const match of value.match(/\d[\d,.]*\d|\d/g) ?? []) {
      const digits = digitsOf(match);
      if (digits.length < 2) continue;
      if (!numbers.some((number) => number.includes(digits))) found.push(`wrote the number ${match}, which is not in what it was given`);
    }
    for (const match of value.matchAll(/[“"«„]([^”"»“]{3,})[”"»“]/g)) {
      const quoted = bareText(match[1]);
      if (wordsOf(quoted).length >= 3 && !plain.some((one) => one.includes(quoted))) found.push(`quoted “${match[1].trim().slice(0, 60)}”, which is not the quote it was given`);
    }
    const fake = FAKE_UI.exec(value);
    // Words it was given are its own to show ("Schedule to TikTok", "Tap into your numbers"): the line, or the word
    // with the one beside it, is in what it was given.
    if (fake && !givenWords(value, fake, plain)) found.push(`wrote “${fake[0]}”, and a scene draws no TikTok name, interface or buttons that are not there`);
    if (PLAY_ICONS.test(value)) found.push('drew a play icon, a button that is not there');
  }
  return [...new Set(found)];
}

/**
 * A scene's own words held to the rules the plan is held to (check.mjs wordingOf, and six words in a row of a
 * competitor's ad): what it writes beyond its variables was never checked with the plan. `texts` as sceneTexts takes
 * them; `rules` `{ names, corpus, rivals, ads }` from the business, its competitors and their ads. A text it was given
 * (or part of one) is the plan's, checked there. Answers what it did, as sceneFinding words it.
 */
export function sceneWording(texts, variables, rules = {}) {
  const found = [];
  const plain = variableTexts(variables).map(bareText);
  for (const text of Array.isArray(texts) ? texts : []) {
    const value = String(text ?? '').trim();
    const bare = bareText(value);
    if (!bare || plain.some((one) => one.includes(bare))) continue;
    for (const rule of wordingOf(value, rules)) {
      if (rule.id === 'absolute') found.push(`wrote “${value.slice(0, 60)}”: with “${rule.word}” ${TIKTOK_RISK}`);
      else if (rule.id === 'promise') found.push(`wrote “${value.slice(0, 60)}”, which promises the viewer a result; ${TIKTOK_RISK}`);
      else if (rule.id === 'counted') found.push(`wrote “${rule.word}”, a claim the business facts do not back`);
      else if (rule.id === 'competitor') found.push(`wrote “${value.slice(0, 60)}”, which runs down ${rule.word}`);
      else if (rule.id === 'call') found.push(`wrote “${rule.word}”, a call TikTok rejects`);
      else if (rule.id === 'before-after') found.push(`wrote “${value.slice(0, 60)}”, a before-and-after claim`);
    }
    const copied = copiedRun(value, rules.ads);
    if (copied) found.push(`wrote “${copied.run}”, six words in a row from their ad ${copied.ad}`);
  }
  return [...new Set(found)];
}

/** Whether a word of FAKE_UI found in `line` is part of the texts a scene was given (`plain`, as bareText makes them). */
function givenWords(line, match, plain) {
  const bare = bareText(line);
  if (bare && plain.some((one) => one.includes(bare))) return true;
  const words = wordsOf(bare);
  const at = words.findIndex((word) => word === bareText(match[0]).split(' ')[0]);
  if (at < 0) return false;
  const pairs = [words.slice(Math.max(0, at - 1), at + 1), words.slice(at, at + 2)].filter((pair) => pair.length === 2).map((pair) => ` ${pair.join(' ')} `);
  return pairs.some((pair) => plain.some((one) => ` ${one} `.includes(pair)));
}

/**
 * Whether a scene's code (`scripts`: its files' text) writes words that are not in its pages' text: through the DOM, a
 * canvas, SVG made by code, CSS `content`, or a property named from pieces (`el['inner' + 'HTML']`). Without ffmpeg's
 * `ocr` such words cannot be read back and checked, so the scene is not used (lookAtScene).
 */
export function scriptWrites(scripts) {
  const text = String(scripts ?? '');
  return (
    /\b(?:textContent|innerText|innerHTML|outerHTML|insertAdjacentHTML|insertAdjacentText|createTextNode|createElementNS|nodeValue|fillText|strokeText|getContext|setHTMLUnsafe|parseFromString|createContextualFragment)\b/.test(text) ||
    /\bdocument\s*\.\s*write/.test(text) ||
    /\.\s*(?:append|prepend|before|after|replaceWith|replaceChildren|textContent)\s*\(\s*[^)\s]/.test(text) ||
    /\bcontent\s*:\s*(?:["'][^"']*[\p{L}\p{N}]|attr\(|counter)/u.test(text) ||
    /\[\s*(?:["'`][^"'`]*["'`]\s*\+|`[^`]*\$\{)|\b(?:fromCharCode|atob|eval|Function\s*\(|Reflect\s*\.\s*set|Object\s*\.\s*assign)/.test(text)
  );
}

/**
 * The text a scene writes in its pages, outside scripts and styles: what sceneTexts reads when the frames cannot be
 * read. Elements bound to a variable (`data-var-text`) show the variable, not what is written in them.
 */
export function sceneTextNodes(html) {
  return String(html ?? '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|template-style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<([a-z][\w-]*)\b[^>]*\bdata-var-text\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    // Words set apart inside a line (<b>, <span>) are still that line; any other tag ends one.
    .replace(/<\/?(?:a|abbr|b|em|i|mark|q|s|small|span|strong|sub|sup|u)\b[^>]*>/gi, '')
    .replace(/<[^>]+>/g, '\n')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/**
 * A scene's index.html set to the shot's length (HyperFrames variables cannot change it): the root's data-duration
 * becomes `seconds`, and every element that lasted to the root's end lasts to the new one, so nothing vanishes before
 * the shot ends. Answers the page as it is when it has no root.
 */
export function fitScene(html, seconds) {
  const page = String(html ?? '');
  const tag = /<[a-z][\w-]*\b[^>]*\bdata-composition-id\s*=\s*["'][^"']*["'][^>]*>/i.exec(page);
  if (!tag) return page;
  const old = Number(/\bdata-duration\s*=\s*["']([\d.]+)["']/i.exec(tag[0])?.[1]);
  const value = String(round3(seconds));
  const root = /\bdata-duration\s*=/i.test(tag[0]) ? tag[0].replace(/\bdata-duration\s*=\s*["'][^"']*["']/i, `data-duration="${value}"`) : tag[0].replace(/>$/, ` data-duration="${value}">`);
  let out = page.slice(0, tag.index) + root + page.slice(tag.index + tag[0].length);
  if (!Number.isFinite(old) || old <= 0) return out;
  out = out.replace(/<[a-z][\w-]*\b[^>]*\bdata-duration\s*=\s*["']([\d.]+)["'][^>]*>/gi, (element, duration) => {
    if (element === root) return element;
    const start = Number(/\bdata-start\s*=\s*["']([\d.]+)["']/i.exec(element)?.[1] ?? 0);
    if (!Number.isFinite(start) || Math.abs(start + Number(duration) - old) > 0.01) return element;
    return element.replace(/\bdata-duration\s*=\s*["'][\d.]+["']/i, `data-duration="${round3(Math.max(0.05, seconds - start))}"`);
  });
  return out;
}

/**
 * A scene's page with its variables written into it, for HyperFrames' `check`, which takes no variables file: its own
 * declarations hold only strings and numbers, so the values are set where `render --variables-file` puts them
 * (`window.__hfVariables`, read by getVariables in 0.9.65, the version pinned), before any script of the page runs.
 */
export function withVariables(html, variables) {
  const page = String(html ?? '');
  const json = JSON.stringify(variables ?? {}).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const script = `<script>window.__hfVariables = ${json};</script>`;
  const head = /<head\b[^>]*>/i.exec(page);
  if (head) return page.slice(0, head.index + head[0].length) + script + page.slice(head.index + head[0].length);
  const root = /<html\b[^>]*>/i.exec(page);
  return root ? page.slice(0, root.index + root[0].length) + script + page.slice(root.index + root[0].length) : script + page;
}

/**
 * Where the person's clip goes in a scene's room (notes I5 1): how large (`scale` of the clip filling the canvas) and
 * which part of it the room shows, centred across on the face. Down, the face sits about the middle of the part of the
 * room a viewer sees (above the app's caption at SAFE.bottom), but never so high that the top of the head is cut (the
 * crown is about ROOM_HEAD px of the clip above the face point, as the look's person layout has the eyes 240 px under
 * its rule) nor so low that the mouth falls under SAFE.bottom. The clip is never smaller than the room, and about
 * 1100 px of it (a head and shoulders) fills what is seen of the room. `point` is the face found in the clip
 * (facePoint), trusted near where faces are, as the built-in layouts do.
 */
export function roomCrop(point, room, { source = LOOK.face.source } = {}) {
  const trusted = point && Math.abs(point.y - source.y) <= 350 && Math.abs(point.x - source.x) <= 300 ? point : source;
  const seen = Math.max(0.4 * room.h, Math.min(room.h, SAFE.bottom - room.y));
  const scale = Math.min(1.6, Math.max(room.w / CANVAS.width, room.h / CANVAS.height, seen / 1100));
  const width = even(CANVAS.width * scale);
  const height = even(CANVAS.height * scale);
  // How far under the room's top the face point lands: the middle of what is seen, held between the crown and the chin.
  const down = Math.max(ROOM_HEAD * scale, Math.min(0.5 * seen, seen - ROOM_CHIN * scale));
  const x = Math.round(Math.max(0, Math.min(width - room.w, trusted.x * scale - room.w / 2)));
  const y = Math.round(Math.max(0, Math.min(height - room.h, trusted.y * scale - down)));
  return { scale: Math.round(scale * 1e4) / 1e4, width, height, x, y };
}

/** Px of the clip (at the canvas size) from the face point up to above the crown, and down to under the mouth. */
const ROOM_HEAD = 380;
const ROOM_CHIN = 120;

const even = (value) => Math.max(2, 2 * Math.round(value / 2));

// ---------------------------------------------------------------------------
// What the frames of a scene show: pure, on grey frames at the canvas size.

/** Whether the centre of a box is in any of `rects`. */
const insideAny = (box, rects) => rects.some((rect) => rect && box.x + box.w / 2 >= rect.x && box.x + box.w / 2 <= rect.x + rect.w && box.y + box.h / 2 >= rect.y && box.y + box.h / 2 <= rect.y + rect.h);

/** Whether a box overlaps a rectangle. */
const overlaps = (box, rect) => rect && box.x < rect.x + rect.w && box.x + box.w > rect.x && box.y < rect.y + rect.h && box.y + box.h > rect.y;

/**
 * Whether a line of text runs into the person's room, or up to its edge: the person is laid over the room, so whatever
 * of the line is there is hidden or cut. A round room is the circle, not its square.
 */
export function touchesRoom(found, room) {
  // A line cut at the edge ends on it: its box is found to a px or two.
  const box = { x: found.x - 2, y: found.y - 2, w: found.w + 4, h: found.h + 4 };
  if (!room || !overlaps(box, room)) return false;
  if (room.shape !== 'round') return true;
  const r = room.w / 2;
  const cx = room.x + r;
  const cy = room.y + r;
  const nx = Math.max(box.x, Math.min(cx, box.x + box.w));
  const ny = Math.max(box.y, Math.min(cy, box.y + box.h));
  return Math.hypot(nx - cx, ny - cy) < r;
}

/**
 * A grey frame with the room painted the grey that surrounds it (the commonest a few px outside its edge), so a line
 * the scene ran into the room shows as a line cut at its edge, on a plain ground, where it could not be read before:
 * its other half was on whatever the scene drew in the room, often a colour of its own.
 */
function paintRoom(gray, width, height, room) {
  const counts = new Uint32Array(256);
  const ring = 6;
  for (let y = Math.max(0, room.y - ring); y < Math.min(height, room.y + room.h + ring); y += 1) {
    for (let x = Math.max(0, room.x - ring); x < Math.min(width, room.x + room.w + ring); x += 1) {
      const inside = x >= room.x && x < room.x + room.w && y >= room.y && y < room.y + room.h;
      if (!inside) counts[gray[y * width + x]] += 1;
    }
  }
  let ground = 0;
  for (let value = 1; value < 256; value += 1) if (counts[value] > counts[ground]) ground = value;
  const out = Uint8Array.from(gray);
  const r = room.w / 2;
  for (let y = room.y; y < Math.min(height, room.y + room.h); y += 1) {
    for (let x = room.x; x < Math.min(width, room.x + room.w); x += 1) {
      if (room.shape !== 'round' || Math.hypot(x + 0.5 - room.x - r, y + 0.5 - room.y - r) <= r) out[y * width + x] = ground;
    }
  }
  return out;
}

/** The part of a rectangle inside the safe area's outer box, or null: where a recording is read as a recording. */
const inSafeBox = (rect) => {
  if (!rect) return null;
  const x = Math.max(rect.x, SAFE.left);
  const y = Math.max(rect.y, SAFE.top);
  const right = Math.min(rect.x + rect.w, SAFE.right);
  const bottom = Math.min(rect.y + rect.h, SAFE.bottom);
  return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null;
};

/** A grey frame made `k` times smaller (k whole), each pixel the mean of the block it stands for. */
export function shrink(gray, width, height, k) {
  const w = Math.floor(width / k);
  const h = Math.floor(height / k);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      for (let dy = 0; dy < k; dy += 1) {
        const row = (y * k + dy) * width + x * k;
        for (let dx = 0; dx < k; dx += 1) sum += gray[row + dx];
      }
      out[y * w + x] = Math.round(sum / (k * k));
    }
  }
  return { gray: out, width: w, height: h };
}

/**
 * The seams of a frame: rows whose grey changes two px down over SCENE.seam of the width or more, and columns that do
 * so across over that share of the height. Two full-bleed colours meeting (the field and the ink footer, a rule, a
 * split) make one; letters, a logo or a shape never span the frame. `{ rows, cols }`, a flag a row and a column.
 */
export function seamsOf(gray, width, height) {
  const { edge, seam } = SCENE;
  const rows = new Uint8Array(height);
  const cols = new Uint8Array(width);
  for (let y = 0; y + 2 < height; y += 1) {
    let count = 0;
    const row = y * width;
    for (let x = 0; x < width; x += 2) if (Math.abs(gray[row + 2 * width + x] - gray[row + x]) > edge / 2) count += 1;
    if (count >= seam * (width / 2)) rows[y] = 1;
  }
  for (let x = 0; x + 2 < width; x += 1) {
    let count = 0;
    for (let y = 0; y < height; y += 2) if (Math.abs(gray[y * width + x + 2] - gray[y * width + x]) > edge / 2) count += 1;
    if (count >= seam * (height / 2)) cols[x] = 1;
  }
  return { rows, cols };
}

/**
 * The cells of a frame outside the safe area's outer box (with `tolerance` px) that something is drawn on: strong edges
 * (SCENE.edge grey levels between pixels two apart) in SCENE.marks samples or more. A flat field, a gradient, a blurred
 * picture or a seam between two full-bleed colours (seamsOf) has none; letters, a logo or a shape's border do. Cells
 * that touch `skip` (the room, the band) are not looked at. Answers their boxes in canvas px.
 */
export function drawnOutside(gray, width, height, { skip = [], tolerance = 12 } = {}) {
  const { cell, edge, marks } = SCENE;
  const found = [];
  const { rows, cols } = seamsOf(gray, width, height);
  const outer = { x: SAFE.left - tolerance, y: SAFE.top - tolerance, w: SAFE.right - SAFE.left + 2 * tolerance, h: SAFE.bottom - SAFE.top + 2 * tolerance };
  for (let y0 = 0; y0 + cell <= height; y0 += cell) {
    for (let x0 = 0; x0 + cell <= width; x0 += cell) {
      const box = { x: x0, y: y0, w: cell, h: cell };
      // A cell on the edge of the room or the band is that edge: the scene draws up to it.
      if (insideAny(box, [outer]) || skip.some((rect) => overlaps(box, rect))) continue;
      let count = 0;
      for (let y = y0; y + 2 < y0 + cell; y += 2) {
        const row = y * width;
        for (let x = x0; x + 2 < x0 + cell; x += 2) {
          const here = gray[row + x];
          // A step along a seam is the seam: only what changes the other way counts there.
          const across = cols[x] || cols[x + 1] ? 0 : Math.abs(gray[row + x + 2] - here);
          const down = rows[y] || rows[y + 1] ? 0 : Math.abs(gray[row + 2 * width + x] - here);
          if (across + down > edge) count += 1;
        }
      }
      if (count >= marks) found.push(box);
    }
  }
  return found;
}

/**
 * How much of the clear area (SAFE, y 269 to 1480 across x 120 to 960) a frame leaves bare: `bare`, rows with nothing
 * drawn on them, of any colour, and `black`, those of them that are dark (SCENE.empty.dark). Notes I9 5: a card on the
 * top of the frame and black under it. Rows the person's room or the recording's band covers (`skip`) are filled by
 * them. Only a run of SCENE.empty.gap px or more counts: the space between two lines of text is part of the text.
 */
export function emptyShare(gray, width, height, { skip = [] } = {}) {
  const { step, marks, gap, dark } = SCENE.empty;
  const top = Math.max(0, SAFE.top);
  const bottom = Math.min(height, SAFE.bottom);
  const left = Math.max(0, SAFE.left);
  const right = Math.min(width - 2, SAFE.right);
  let rows = 0;
  let bare = 0;
  let black = 0;
  // The bare rows running, and how many of them are dark.
  let run = 0;
  let runDark = 0;
  const close = () => {
    if (run * 2 >= gap) {
      bare += run;
      black += runDark;
    }
    run = 0;
    runDark = 0;
  };
  for (let y = top; y < bottom; y += 2) {
    rows += 1;
    if (skip.some((rect) => rect && y >= rect.y && y < rect.y + rect.h && rect.x <= left + 1 && rect.x + rect.w >= right - 1)) {
      close();
      continue;
    }
    const row = y * width;
    let count = 0;
    let sum = 0;
    let seen = 0;
    for (let x = left; x < right && count < marks; x += 1) {
      if (skip.some((rect) => rect && y >= rect.y && y < rect.y + rect.h && x >= rect.x && x < rect.x + rect.w)) continue;
      if (Math.abs(gray[row + x + 2] - gray[row + x]) > step) count += 1;
      sum += gray[row + x];
      seen += 1;
    }
    if (count < marks) {
      run += 1;
      if (seen && sum / seen <= dark) runDark += 1;
    } else close();
  }
  close();
  const share = (value) => (rows ? Math.round((value / rows) * 1000) / 1000 : 0);
  return { bare: share(bare), black: share(black) };
}

/**
 * A finding when a scene leaves more than SCENE.empty.black of the clear area black, or more than SCENE.empty.most of
 * it bare, for over SCENE.empty.seconds (frames carry `empty`, emptyShare's answer).
 */
export function emptyFindings(frames) {
  const { black, most, seconds } = SCENE.empty;
  const over = (pick, limit) => {
    let run = [];
    for (const frame of frames) {
      const value = pick(frame.empty);
      if (Number.isFinite(value) && value > limit) run.push(frame);
      else run = [];
      if (run.length * SCENE.sample > seconds + 1e-6) return { at: run[0].at, share: Math.round(Math.max(...run.map((one) => pick(one.empty))) * 100) };
    }
    return null;
  };
  const dark = over((empty) => empty?.black, black);
  if (dark) return [{ code: 'empty', at: dark.at, what: `left ${dark.share} % of the clear area (y ${SAFE.top} to ${SAFE.bottom}) black with nothing on it for over ${seconds} s: keep the field down to y ${SAFE.bottom} and fill it with the words large, or show the recording under them` }];
  const bare = over((empty) => empty?.bare, most);
  if (bare) return [{ code: 'empty', at: bare.at, what: `left ${bare.share} % of the clear area (y ${SAFE.top} to ${SAFE.bottom}) with nothing on it for over ${seconds} s: fill it with the words large, or show the recording under them` }];
  return [];
}

/**
 * Small marks standing alone on a frame (notes I9 5: a bar that grows from 2 % of its width shows as a dot on frame 0):
 * each one SCENE.speck.size px or less each way, SCENE.speck.contrast grey levels from its row, with nothing else
 * within SCENE.speck.apart px. Read at half size; anything in `skip` (the room, the band, the AI line) is left out.
 * Answers their boxes in canvas px.
 */
export function specksOf(gray, width, height, { skip = [] } = {}) {
  const k = 2;
  const small = shrink(gray, width, height, k);
  const { gray: g, width: w, height: h } = small;
  const { size, apart, contrast } = SCENE.speck;
  const mask = new Uint8Array(w * h);
  const values = new Uint8Array(w);
  for (let y = 0; y < h; y += 1) {
    values.set(g.subarray(y * w, (y + 1) * w));
    const middle = values.slice().sort()[w >> 1];
    for (let x = 0; x < w; x += 1) if (Math.abs(g[y * w + x] - middle) > contrast) mask[y * w + x] = 1;
  }
  // A summed table of the mask: how much is drawn around a mark, in one look.
  const sum = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y += 1) {
    let line = 0;
    for (let x = 0; x < w; x += 1) {
      line += mask[y * w + x];
      sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + line;
    }
  }
  const inside = (x0, y0, x1, y1) => {
    const a = Math.max(0, x0);
    const b = Math.max(0, y0);
    const c = Math.min(w, x1);
    const d = Math.min(h, y1);
    return c > a && d > b ? sum[d * (w + 1) + c] - sum[b * (w + 1) + c] - sum[d * (w + 1) + a] + sum[b * (w + 1) + a] : 0;
  };
  const seen = new Uint8Array(w * h);
  const found = [];
  const reach = Math.ceil(apart / k);
  const most = Math.ceil(size / k);
  for (let start = 0; start < w * h; start += 1) {
    if (!mask[start] || seen[start]) continue;
    const stack = [start];
    seen[start] = 1;
    let count = 0;
    let x0 = w;
    let y0 = h;
    let x1 = 0;
    let y1 = 0;
    while (stack.length) {
      const at = stack.pop();
      const x = at % w;
      const y = (at - x) / w;
      count += 1;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
      for (const next of [x > 0 ? at - 1 : -1, x < w - 1 ? at + 1 : -1, y > 0 ? at - w : -1, y < h - 1 ? at + w : -1]) {
        if (next >= 0 && mask[next] && !seen[next]) {
          seen[next] = 1;
          stack.push(next);
        }
      }
    }
    if (count < 4 || x1 - x0 + 1 > most || y1 - y0 + 1 > most) continue;
    if (inside(x0 - reach, y0 - reach, x1 + 1 + reach, y1 + 1 + reach) !== count) continue;
    const box = { x: x0 * k, y: y0 * k, w: (x1 - x0 + 1) * k, h: (y1 - y0 + 1) * k };
    if (!insideAny(box, [{ x: SAFE.left, y: SAFE.top, w: SAFE.right - SAFE.left, h: SAFE.bottom - SAFE.top }]) || skip.some((rect) => overlaps(box, rect))) continue;
    found.push(box);
  }
  return found;
}

/** The mean grey of a box of the frame and how far its pixels stray from it (their standard deviation). */
export function boxStats(gray, width, height, box) {
  let sum = 0;
  let squares = 0;
  let count = 0;
  for (let y = Math.max(0, box.y); y < Math.min(height, box.y + box.h); y += 2) {
    const row = y * width;
    for (let x = Math.max(0, box.x); x < Math.min(width, box.x + box.w); x += 2) {
      const value = gray[row + x];
      sum += value;
      squares += value * value;
      count += 1;
    }
  }
  if (!count) return { mean: 0, spread: 0 };
  const mean = sum / count;
  return { mean: Math.round(mean * 10) / 10, spread: Math.round(Math.sqrt(Math.max(0, squares / count - mean * mean)) * 10) / 10 };
}

/**
 * Whether a line of a scene's frame is a line of the recording it was given (`one`, a line of band.mp4 placed in the
 * declared `band`): about as wide and as tall, and about where it is, allowing for the scene moving the band a little.
 */
export function sameLine(line, one, band) {
  const near = Math.abs(line.y - one.y) <= 0.1 * band.h && Math.abs(line.x - one.x) <= 0.1 * band.w;
  const wide = line.w >= 0.75 * one.w && line.w <= 1.33 * one.w;
  const tall = line.h >= 0.7 * one.h && line.h <= 1.4 * one.h;
  return near && wide && tall;
}

/**
 * The lines of letters of the recording a scene was given (its band.mp4, `size` its frames'), on the canvas where the
 * scene's `band` shows it, over its whole length: what the scene's frames may show in its band as the recording's.
 * `frames` keeps each sample's lines in the recording's own px, for reading what they say.
 */
export async function recordingLines(file, band, size, { signal = null } = {}) {
  const found = [];
  const frames = [];
  await eachSample(file, (gray, at) => {
    const lines = textLines(gray, size.width, size.height, { dense: SCENE.dense });
    let mean = 0;
    for (let index = 0; index < gray.length; index += 16) mean += gray[index];
    frames.push({ at, lines: lines.map(({ x, y, w, h }) => ({ x, y, w, h })), mean: mean / Math.ceil(gray.length / 16) });
    for (const line of lines) {
      found.push({ x: Math.round(band.x + (line.x * band.w) / size.width), y: Math.round(band.y + (line.y * band.h) / size.height), w: Math.round((line.w * band.w) / size.width), h: Math.round((line.h * band.h) / size.height) });
    }
  }, { signal, every: SCENE.sheet, size });
  return { lines: found, frames };
}

/** How far the ink of a box stands from its background: the 95th grey of its pixels less the 5th. */
export function contrastOf(gray, width, height, box) {
  const counts = new Uint32Array(256);
  let total = 0;
  for (let y = Math.max(0, box.y); y < Math.min(height, box.y + box.h); y += 1) {
    for (let x = Math.max(0, box.x); x < Math.min(width, box.x + box.w); x += 1) {
      counts[gray[y * width + x]] += 1;
      total += 1;
    }
  }
  const at = (share) => {
    let seen = 0;
    for (let value = 0; value < 256; value += 1) {
      seen += counts[value];
      if (seen >= share * total) return value;
    }
    return 255;
  };
  return total ? at(0.95) - at(0.05) : 0;
}

/** The mean grey under SCENE.footer.top, outside `skip`, and the share of that part of the frame it was taken over. */
function footerOf(gray, width, height, skip) {
  let sum = 0;
  let count = 0;
  let all = 0;
  for (let y = SCENE.footer.top; y < height; y += 4) {
    for (let x = 0; x < width; x += 4) {
      all += 1;
      if (skip.some((rect) => rect && x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h)) continue;
      sum += gray[y * width + x];
      count += 1;
    }
  }
  return { mean: count ? Math.round((sum / count) * 10) / 10 : null, share: all ? Math.round((count / all) * 100) / 100 : 0 };
}

/**
 * What one sampled frame of a scene shows, in canvas px (`room`, `band`: where the person and the recording go, from
 * sceneSettings; `notice`: where the AI line is drawn):
 * - `lines`: its lines of letters (found at full size for their height, and at a half and a quarter for large type,
 *   which screen.mjs only takes up to 120 px tall), each with its height. A line in the recording's band inside the
 *   safe area (off the buttons' column), dimmed as its glass is, or one of the recording's own lines (`recording`,
 *   recordingLines), is the recording's and left out; any other line is the scene's, band or not.
 * - `room`: the lines that run into the person's room, which the person will cover (touchesRoom).
 * - `drawn`: the cells drawn on outside the safe area, but in the room or the band (drawnOutside).
 * - `footer`: how dark it is under SCENE.footer.top; `under`: the grey under the AI line (boxStats). `mean`: the frame's.
 */
export function readSceneFrame(gray, width, height, { room = null, band = null, notice = null, recording = [] } = {}) {
  const lines = linesOf(gray, width, height);
  // A line cut by the room's edge, read with the room painted out of the way (paintRoom): it ends at the edge.
  const cut = room ? linesOf(paintRoom(gray, width, height, room), width, height).filter((line) => touchesRoom(line, room) && !lines.some((other) => overlaps(other, line))) : [];
  // The recording's own lines are read as the look frames it: in the safe area and off the buttons' column. Past
  // that, the band is glass (LOOK 3), whose dimmed lines are the recording's too; a crisp line there is the scene's.
  const read = inSafeBox(band);
  const column = { x: SAFE.column.left, y: SAFE.column.top, w: CANVAS.width - SAFE.column.left, h: CANVAS.height - SAFE.column.top };
  const recorded = (line) => (insideAny(line, [read]) && !insideAny(line, [column])) || (insideAny(line, [band]) && (contrastOf(gray, width, height, line) < SCENE.glass || recording.some((one) => sameLine(line, one, band))));
  const kept = [...lines, ...cut].filter((line) => !recorded(line));
  let mean = 0;
  for (let index = 0; index < gray.length; index += 16) mean += gray[index];
  return {
    lines: kept.filter((line) => !touchesRoom(line, room)),
    room: kept.filter((line) => touchesRoom(line, room)),
    drawn: drawnOutside(gray, width, height, { skip: [room, band].filter(Boolean) }),
    empty: emptyShare(gray, width, height, { skip: [room, band].filter(Boolean) }),
    footer: footerOf(gray, width, height, [room, band].filter(Boolean)),
    under: notice ? boxStats(gray, width, height, notice) : null,
    mean: Math.round(mean / Math.ceil(gray.length / 16)),
  };
}

/**
 * The lines of letters of a grey frame in canvas px: found at full size for their height, and at a half and a quarter
 * for large type, which screen.mjs only takes up to 120 px tall.
 */
function linesOf(gray, width, height) {
  const options = { dense: SCENE.dense };
  const found = textLines(gray, width, height, options);
  const heights = letterHeights(found);
  const lines = found.map((line, index) => ({ x: line.x, y: line.y, w: line.w, h: line.h, letters: heights[index] ?? line.h, scale: 1 }));
  for (const k of [2, 4]) {
    const small = shrink(gray, width, height, k);
    for (const line of textLines(small.gray, small.width, small.height, options)) {
      const box = { x: line.x * k, y: line.y * k, w: line.w * k, h: line.h * k };
      // Already found at a finer scale: the same line.
      if (lines.some((other) => Math.abs(other.y + other.h / 2 - (box.y + box.h / 2)) < Math.max(other.h, box.h) / 2 && other.x < box.x + box.w && other.x + other.w > box.x)) continue;
      lines.push({ ...box, letters: null, scale: k });
    }
  }
  return lines;
}

const boxOf = ({ x, y, w, h }) => ({ x, y, w, h });
// Where on the canvas, so whoever fixes the scene knows which element it was.
const where = ({ x, y, w, h }) => `(at x ${x} to ${x + w}, y ${y} to ${y + h})`;
/** The clear area as a finding says it (SAFE), the same numbers as agent/guides/scenes.md. */
export const SAFE_BOX = `x ${SAFE.left} to ${SAFE.right}, y ${SAFE.top} to ${SAFE.bottom}`;
/** Which edge a line crosses and by how much, so the fix is one number (": it starts 30 px left of x 120"). */
function edgeOf({ x, y, w, h }) {
  const past = [
    x < SAFE.left ? `it starts ${SAFE.left - x} px left of x ${SAFE.left}` : null,
    x + w > SAFE.right ? `it ends ${x + w - SAFE.right} px right of x ${SAFE.right}` : null,
    y < SAFE.top ? `it starts ${SAFE.top - y} px above y ${SAFE.top}` : null,
    y + h > SAFE.bottom ? `it ends ${y + h - SAFE.bottom} px below y ${SAFE.bottom}` : null,
  ].filter(Boolean);
  return past.length ? `: ${past.join(' and ')}` : '';
}

/**
 * The findings of a scene's frames (`frames`: readSceneFrame of each sample, `{ at, lines, room, drawn }`, in order),
 * held to what the look holds every shot to: text inside the safe area (LOOK 9) and clear of the person, letters
 * SCENE.letters px tall or more, no text under the AI line (`notice`), nothing drawn outside the safe area's outer
 * box. A sample alone does not make a finding (a word sliding in crosses the edge for a frame): the same thing must be
 * there in two samples in a row, SCENE.sample apart, unless the shot is one sample long. Answers plain sentences, each
 * with the second it was first seen.
 */
export function frameFindings(frames, { notice = null } = {}) {
  const found = [];
  const seenIn = (one, other) => other.some((item) => Math.abs(item.x - one.x) < 48 && Math.abs(item.y - one.y) < 48);
  const twice = (pick) => {
    if (frames.length === 1) {
      const only = pick(frames[0]);
      return only.length ? { at: frames[0].at, item: only[0] } : null;
    }
    for (let index = 0; index + 1 < frames.length; index += 1) {
      const now = pick(frames[index]);
      const next = pick(frames[index + 1]);
      const kept = now.filter((item) => seenIn(item, next));
      if (kept.length) return { at: frames[index].at, item: kept[0] };
    }
    return null;
  };
  // A line's box is found to a pixel or two either way, with its antialiased edge: those are let be.
  const outside = twice((frame) => frame.lines.filter((line) => !inSafe({ x: line.x + 3, y: line.y + 3, w: Math.max(1, line.w - 6), h: Math.max(1, line.h - 6) })));
  if (outside) {
    const { item } = outside;
    const under = item.y + item.h > SAFE.column.top && item.x + item.w > SAFE.column.left && item.y < SAFE.bottom && item.x > SAFE.left;
    // The box to keep to, said in the same numbers (notes I10 8: "x 90 to 788" with nothing to hold it against).
    found.push({ code: under ? 'buttons' : 'outside', at: outside.at, box: boxOf(item), what: `${under ? 'put text under TikTok’s buttons' : 'put text outside the part of the screen the app leaves clear'} ${where(item)}; every line must sit inside ${SAFE_BOX}${edgeOf(item)}` });
  }
  const hidden = twice((frame) => frame.room ?? []);
  if (hidden) found.push({ code: 'room', at: hidden.at, box: boxOf(hidden.item), what: `put text where the person is laid over it ${where(hidden.item)}` });
  const small = twice((frame) => frame.lines.filter((line) => line.letters !== null && line.letters < SCENE.letters));
  if (small) found.push({ code: 'small', at: small.at, box: boxOf(small.item), what: `wrote letters ${Math.round(small.item.letters)} px tall ${where(small.item)}, under the ${SCENE.letters} px a phone can read` });
  if (notice) {
    const covered = twice((frame) => frame.lines.filter((line) => overlaps(line, notice)));
    if (covered) found.push({ code: 'notice', at: covered.at, box: boxOf(covered.item), what: `put text where the “made with AI” line is drawn ${where(covered.item)}` });
  }
  const drawn = twice((frame) => frame.drawn);
  if (drawn && !outside) found.push({ code: 'drawn', at: drawn.at, box: boxOf(drawn.item), what: `drew something outside the part of the screen the app leaves clear ${where(drawn.item)}` });
  return found;
}

/**
 * Whether a scene keeps the bottom of the screen dark (LOOK 3: the app's white caption and its buttons sit there): a
 * finding when most samples that show a quarter or more of it, outside the room and the band, are bright there.
 */
export function footerFindings(frames) {
  const seen = frames.filter((frame) => frame.footer && frame.footer.mean !== null && frame.footer.share >= 0.25);
  const bright = seen.filter((frame) => frame.footer.mean > SCENE.footer.bright);
  if (!seen.length || bright.length * 2 <= seen.length) return [];
  return [{ code: 'footer', at: bright[0].at, what: `left the bottom of the screen bright (under y ${SCENE.footer.top}), where the app writes its white caption: keep it dark` }];
}

/**
 * What lies under the AI line in a scene's frames, as segmentSurface takes it, from what is there and not from what the
 * scene says: 'field' when every sample is flat and light there (the line's ink reads on it), 'ink' when flat and dark,
 * else 'picture' (the line goes on an ink plate, legible on anything). `covered`: the person or the recording is there.
 */
export function surfaceOf(frames, { covered = false } = {}) {
  const under = frames.map((frame) => frame.under).filter(Boolean);
  if (covered || !under.length || under.some((stats) => stats.spread > 24)) return 'picture';
  if (under.every((stats) => stats.mean >= 150)) return 'field';
  if (under.every((stats) => stats.mean <= 70)) return 'ink';
  return 'picture';
}

/**
 * Whether a scene shows the words that are said (a viewer with the sound off reads them in every other shot): of the
 * said words of three letters or more, SCENE.said or more must be in what it was read to write (`texts`, with `read`
 * when its frames were read), else in its pages' text; with nothing read, a page whose script uses the words or the
 * line said (`scripts`) is taken at its word. Answers a finding, or null.
 */
export function saidFindings(variables, { texts = [], read = false, scripts = '' } = {}) {
  const said = [...new Set((Array.isArray(variables?.words) ? variables.words : []).map((word) => bareText(word?.text)).filter((word) => word.length >= 3))];
  if (!said.length) return [];
  const shown = ` ${(Array.isArray(texts) ? texts : []).map(bareText).join(' ')} `;
  const count = said.filter((word) => shown.includes(` ${word} `)).length;
  if (count >= SCENE.said * said.length) return [];
  if (!read && /\.\s*(?:words|say)\b|\[\s*["'](?:words|say)["']\s*\]|data-var-text\s*=\s*["'](?:say|words)["']/.test(String(scripts))) return [];
  return [{ code: 'said', at: 0, what: `showed ${count} of the ${said.length} words that are said, so a viewer with the sound off misses the line (show the words given in “words”)` }];
}

/**
 * The stills of a scene's shot that are too long (LOOK 8): over SCENE.still.most anywhere, over SCENE.still.early
 * while the version is in its first SCENE.still.opening seconds (`start`: where the shot starts in the version).
 * `stills` are checkVideo's, on the shot's clock.
 */
export function stillFindings(stills, { start = 0 } = {}) {
  const found = [];
  for (const still of Array.isArray(stills) ? stills : []) {
    const length = still.to - still.from;
    const early = start + still.from < SCENE.still.opening;
    if (length > SCENE.still.most + 1e-6 || (early && length > SCENE.still.early + 1e-6)) {
      found.push({ code: 'still', at: still.from, what: `stood still for ${Math.round(length * 10) / 10} s${early ? ' in the first seconds of the ad' : ''}` });
    }
  }
  return found.slice(0, 1);
}

/**
 * What HyperFrames' own check said (`npx hyperframes check --json`): errors of its lint, of the page running, of the
 * layout and of the contrast stop the scene; its warnings are passed on as notes (its safe area is not ours: ours is
 * held by frameFindings). Answers `{ fails, notes }`, plain sentences.
 */
export function hyperframesFindings(report) {
  const fails = [];
  const notes = [];
  if (!report || typeof report !== 'object') return { fails: ['HyperFrames could not check it.'], notes };
  for (const part of ['lint', 'runtime', 'layout', 'contrast']) {
    for (const finding of Array.isArray(report[part]?.findings) ? report[part].findings : []) {
      const text = String(finding?.message ?? finding?.code ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!text) continue;
      if (finding.severity === 'error') fails.push(text);
      else if (finding.code !== 'outside_safe_zone' && finding.severity === 'warning') notes.push(text);
    }
    if (report[part]?.ok === false && !(report[part]?.findings ?? []).some((finding) => finding?.severity === 'error')) fails.push(`HyperFrames' ${part} check did not pass.`);
  }
  for (const finding of Array.isArray(report.craft?.findings) ? report.craft.findings : []) {
    const text = String(finding?.message ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (text) notes.push(text);
  }
  return { fails: [...new Set(fails)].slice(0, 5), notes: [...new Set(notes)].slice(0, 8) };
}

/** How a shot is named to the owner: "the opening of h2", "shot 3 of h2". */
export function sceneShotName(segment, plan, hookId) {
  if (segment.hook) return `the opening of ${hookId}`;
  const index = (plan?.beats ?? []).findIndex((beat) => beat.id === segment.id);
  return `shot ${index + 1} of ${hookId}`;
}

/**
 * A finding of a scene for the owner and the planner (notes I5 4): one sentence that says what it did and that the shot
 * was drawn the usual way instead, the second and the shot, and what to do. As check.mjs writes its findings.
 */
export function sceneFinding(what, { segment, plan, hookId, at = 0, used = false }) {
  const name = sceneShotName(segment, plan, hookId);
  return {
    id: 'scene',
    level: used ? 'warn' : 'fail',
    at: Math.round(((segment.start ?? 0) + (at ?? 0)) * 10) / 10,
    shot: segment.id,
    what: `Your scene for ${name} ${what}${used ? '.' : ': drawn the usual way instead.'}`,
    fix: used ? 'Look at the draft and change the scene if it matters.' : 'Fix the scene and cut the draft again; nothing is paid to try it.',
  };
}

// ---------------------------------------------------------------------------
// The runner: HyperFrames, found once, run shut off from the network and with a time limit.

let tools = null;

/** The environment HyperFrames runs in: no telemetry, no update check, no skills installed, its browser named. */
function quiet(browser = null) {
  const env = { ...process.env, HYPERFRAMES_NO_TELEMETRY: '1', DO_NOT_TRACK: '1', HYPERFRAMES_NO_UPDATE_CHECK: '1', HYPERFRAMES_SKIP_SKILLS: '1' };
  delete env.HYPERFRAMES_GSAP_BASE_URL;
  if (browser) env.HYPERFRAMES_BROWSER_PATH = browser;
  return env;
}

/** Runs a program, with a time limit and a stop. Answers `{ code, stdout, stderr }`; never throws for its exit code. */
function runTool(bin, args, { cwd, env, timeoutMs, signal = null }) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(bin, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      reject(new MediaError(`Could not start ${bin}: ${error.message}`));
      return;
    }
    const out = [];
    let err = '';
    let timedOut = false;
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => {
      err = (err + chunk).slice(-8000);
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    const abort = () => child.kill('SIGKILL');
    signal?.addEventListener('abort', abort, { once: true });
    child.on('error', (error) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      reject(new MediaError(`Could not start ${bin}: ${error.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) reject(signal.reason ?? new MediaError('Stopped.'));
      else resolve({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: err, timedOut });
    });
  });
}

/** The program `name` on the PATH, or null. */
function onPath(name) {
  for (const folder of String(process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    const file = join(folder, name);
    if (existsSync(file)) return file;
  }
  return null;
}

/** GSAP as the HyperFrames install carries it (dist/vendor/npm/gsap@x/dist), so a scene never loads it from the network. */
function gsapOf(bin) {
  let folder = dirname(realpathSync(bin));
  for (let depth = 0; depth < 4; depth += 1) {
    const vendor = join(folder, 'dist', 'vendor', 'npm');
    if (existsSync(vendor)) {
      const found = readdirSync(vendor).filter((name) => name.startsWith('gsap@')).sort().reverse();
      for (const name of found) {
        const file = join(vendor, name, 'dist', 'gsap.min.js');
        if (existsSync(file)) return file;
      }
      return null;
    }
    folder = dirname(folder);
  }
  return null;
}

/** The way to get HyperFrames, said to the owner. */
export const INSTALL = `npm i -g hyperframes@${SCENE.renderer.version} (it needs Node 22 or later)`;

/**
 * Whether scenes can be drawn on this machine: HyperFrames (OPENADSTUDIO_HYPERFRAMES, else `hyperframes` on the PATH) at
 * the pinned version, its copy of GSAP, and a browser it already has (`hyperframes browser path`: it never downloads
 * one here). `{ ok, bin, version, gsap, browser, renderer, problem }`; asked once, `refresh` asks again.
 */
export async function sceneTools({ refresh = false } = {}) {
  if (tools && !refresh) return tools;
  const result = { ok: false, bin: null, version: null, gsap: null, browser: null, renderer: null, problem: null };
  const bin = process.env.OPENADSTUDIO_HYPERFRAMES || onPath('hyperframes');
  if (!bin || !existsSync(bin)) {
    result.problem = `HyperFrames is not installed. To draw scenes: ${INSTALL}.`;
    return (tools = result);
  }
  result.bin = bin;
  try {
    const version = await runTool(bin, ['--version'], { env: quiet(), timeoutMs: 20_000 });
    const said = /(\d+\.\d+\.\d+)/.exec(version.stdout)?.[1] ?? null;
    if (version.code !== 0 || !said) throw new MediaError('no version');
    result.version = said;
  } catch {
    result.problem = `HyperFrames does not start on this machine. To draw scenes: ${INSTALL}.`;
    return (tools = result);
  }
  if (result.version !== SCENE.renderer.version) {
    result.problem = `HyperFrames ${result.version} is installed; scenes are drawn with ${SCENE.renderer.version}: ${INSTALL}.`;
    return (tools = result);
  }
  result.gsap = gsapOf(bin);
  if (!result.gsap) {
    result.problem = `This HyperFrames has no copy of GSAP to draw scenes with offline: ${INSTALL}.`;
    return (tools = result);
  }
  try {
    const found = await runTool(bin, ['browser', 'path'], { env: quiet(), timeoutMs: 20_000 });
    const path = found.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? '';
    if (found.code === 0 && path && existsSync(path)) result.browser = path;
  } catch {
    // Said below.
  }
  if (!result.browser) {
    result.problem = 'HyperFrames has no browser to draw with yet: run npx hyperframes browser ensure once.';
    return (tools = result);
  }
  // The browser draws the page too: another one (another path, as an update installs it) makes the versions due.
  result.renderer = `${SCENE.renderer.name}@${result.version}+${createHash('sha256').update(result.browser).digest('hex').slice(0, 8)}`;
  result.ok = true;
  return (tools = result);
}

/** What sceneTools found the last time it looked, without looking again: null until it has looked in this run. */
export const knownSceneTools = () => tools;

/**
 * A fingerprint of a scene folder's files (names and contents), for a version's fingerprint (notes I5 3): any change
 * to a file makes the versions that show it due. `'missing'` when there is no such folder. Contents are hashed once per
 * file size and time (`memo`), so the page asking every few seconds reads nothing twice.
 */
const hashes = new Map();
export function sceneHash(dir) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return 'missing';
  const all = createHash('sha256');
  const { files, over } = readSceneFolder(dir);
  for (const file of files) {
    all.update(`${file.path}\0${file.link ? 'link' : file.bytes}\0`);
    if (file.link) continue;
    const full = join(dir, file.path);
    const stat = statSync(full);
    const memo = `${full}|${stat.size}|${stat.mtimeMs}`;
    let sum = hashes.get(memo);
    if (!sum) {
      sum = createHash('sha256').update(readFileSync(full)).digest('hex');
      if (hashes.size > 5000) hashes.clear();
      hashes.set(memo, sum);
    }
    all.update(sum);
  }
  if (over) all.update('over');
  return all.digest('hex').slice(0, 20);
}

/**
 * The page a scene may load anything from: its own folder as HyperFrames serves it, and nothing else. Written into the
 * render copy before any script, so no address a script builds (a picture, a request, a socket) leaves the page; the
 * browser's proxy (blockedBrowser) stops what a page could still do outside it, such as going to another address.
 */
const SHUT = "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; connect-src 'self' data: blob:; form-action 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; worker-src 'self' blob:";

/**
 * What runs before any script of the scene: no peer connection (WebRTC sends UDP that neither SHUT nor the proxy
 * covers), no new window, and no navigation to another address (SHUT does not govern where the page goes, and the
 * browser reaches the machine's own ports without the proxy). Each name is fixed so the scene cannot put it back.
 */
const GUARD = `(()=>{const lock=(name,value)=>{try{Object.defineProperty(window,name,{value,writable:false,configurable:false})}catch(e){}};for(const name of ['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel','RTCSessionDescription','RTCIceCandidate','RTCRtpSender','RTCRtpReceiver','RTCRtpTransceiver','RTCIceTransport','RTCDtlsTransport','RTCSctpTransport','WebTransport'])lock(name,undefined);lock('open',()=>null);try{window.navigation.addEventListener('navigate',(event)=>{if(event.cancelable)event.preventDefault()})}catch(e){}})();`;

/**
 * A scene's page with SHUT and GUARD as its very first bytes (after its doctype and any comment before it): a
 * comment that looks like a `<head>`, or a script put before the head, would otherwise run before them.
 */
export function shutPage(html) {
  const page = String(html ?? '').replace(/^\uFEFF/, '');
  const first = `<meta http-equiv="Content-Security-Policy" content="${SHUT}"><script>${GUARD}</script>`;
  const doctype = /^(?:\s*<!--[\s\S]*?-->)*\s*<!doctype\b[^>]*>/i.exec(page);
  const at = doctype ? doctype[0].length : 0;
  return page.slice(0, at) + first + page.slice(at);
}

/**
 * The browser HyperFrames draws with, started with every address but the machine's own sent to a proxy that is not
 * there and no names looked up: a small script beside the render that starts the real one with those switches.
 * HyperFrames takes no switches for its browser, so this is the way to give them. Null where a script cannot stand in
 * for a program (Windows): there only SHUT holds. `<-loopback>` takes the browser's own exceptions away, so the
 * machine's names are given back one by one: `hyperframes check` serves the page at 127.0.0.1, and without it every
 * check failed on the dead proxy (notes I7 1).
 */
export const BYPASS = '<-loopback>;localhost;127.0.0.1;[::1]';
export function blockedBrowser(browser, dir) {
  if (!browser || process.platform === 'win32') return null;
  const file = `${dir}.browser.sh`;
  const quote = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`;
  writeFileSync(file, `#!/bin/sh\nexec ${quote(browser)} "$@" --proxy-server=http://127.0.0.1:9 --host-resolver-rules=${quote('MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1')} --proxy-bypass-list=${quote(BYPASS)} --force-webrtc-ip-handling-policy=disable_non_proxied_udp --webrtc-ip-handling-policy=disable_non_proxied_udp --dns-prefetch-disable --disable-background-networking\n`, { mode: 0o700 });
  return file;
}

/**
 * Renders a scene (notes I5 3): its folder copied to `dir` (nothing of HyperFrames' is written into the planner's
 * folder), the provided files put in (`provided`: `{ 'gsap.min.js': path, ... }`), its length set to the shot's and
 * its page shut to the network (shutPage, blockedBrowser), then `hyperframes render` at 24 fps, quality `looks`,
 * refusing anything outside the folder, within SCENE.render seconds, and `hyperframes check --json`. What it wrote must
 * be a video ffprobe reads. Answers `{ file, report }`; throws a MediaError that says what went wrong.
 */
export async function renderScene(source, { dir, out, variables, seconds, provided = {}, signal = null, tools: found }) {
  const use = found ?? (await sceneTools());
  if (!use.ok) throw new MediaError(use.problem);
  rmSync(dir, { recursive: true, force: true });
  rmSync(out, { force: true });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const file of readSceneFolder(source).files) {
    if (file.link) continue;
    mkdirSync(dirname(join(dir, file.path)), { recursive: true });
    copyFileSync(join(source, file.path), join(dir, file.path));
  }
  for (const [name, from] of Object.entries(provided)) {
    if (!from || !existsSync(from)) continue;
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    copyFileSync(from, join(dir, name));
  }
  const page = join(dir, 'index.html');
  writeFileSync(page, shutPage(withVariables(fitScene(readFileSync(page, 'utf8'), seconds), variables)));
  const values = `${dir}.variables.json`;
  writeFileSync(values, JSON.stringify(variables));
  const env = quiet(blockedBrowser(use.browser, dir) ?? use.browser);
  try {
    const rendered = await runTool(use.bin, ['render', dir, '--variables-file', values, '--fps', String(SCENE.fps), '--quality', 'looks', '--format', 'mp4', '--refuse-outside-files', '--quiet', '-o', out], { cwd: dir, env, timeoutMs: SCENE.render * 1000, signal });
    if (rendered.timedOut) throw new MediaError(`took more than ${SCENE.render} s to draw`);
    if (rendered.code !== 0 || !existsSync(out)) {
      const said = `${rendered.stderr}\n${rendered.stdout}`.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !/^\[|^WARN|^\s*$/.test(line));
      throw new MediaError(`could not be drawn (${(said.at(-1) ?? `HyperFrames stopped with code ${rendered.code}`).slice(0, 200)})`);
    }
    // A render that ends well but writes no playable video is no scene: never kept, so it cannot spoil a later cut.
    let info = null;
    try {
      info = await probe(out);
    } catch (error) {
      if (signal?.aborted) throw error;
    }
    if (!info?.width || !info?.height || !(info.seconds > 0)) {
      rmSync(out, { force: true });
      throw new MediaError('was drawn, but what came out is not a video that can be played');
    }
    let report = null;
    const checked = await runTool(use.bin, ['check', '--json', dir], { cwd: dir, env, timeoutMs: SCENE.check * 1000, signal });
    try {
      const text = checked.stdout;
      report = JSON.parse(text.slice(text.indexOf('{')));
    } catch {
      report = null;
    }
    return { file: out, report };
  } finally {
    rmSync(`${dir}.browser.sh`, { force: true });
  }
}

/**
 * The grey frames of a video at `size` (the canvas'), every `every` seconds from 0 (frame k is the picture on screen
 * at k * every s), handed to `each(gray, at)` one at a time.
 */
export async function eachSample(file, each, { signal = null, every = SCENE.sample, size = CANVAS } = {}) {
  const { width, height } = size;
  const { stdout } = await ffmpeg(['-i', file, '-map', '0:V:0', '-an', '-vf', `fps=${1 / every}:round=up,scale=${width}:${height},format=gray`, '-f', 'rawvideo', '-'], { signal, binary: true, timeoutMs: 120_000 });
  const bytes = width * height;
  for (let at = 0, index = 0; at + bytes <= stdout.length; at += bytes, index += 1) each(stdout.subarray(at, at + bytes), round3(index * every));
}

/**
 * The samples whose lines are read with OCR: each one whose lines differ from the last one read (a word landed, a line
 * came or went), and the last, at most SCENE.reads of them spread over the shot, so a number shown for a moment and
 * taken away is read too.
 */
export function samplesToRead(frames) {
  const sign = (frame) => frame.lines.map((line) => `${Math.round(line.x / 16)},${Math.round(line.y / 16)},${Math.round(line.w / 16)}`).sort().join(';');
  const picked = [];
  let last = null;
  frames.forEach((frame, index) => {
    const now = sign(frame);
    if (frame.lines.length && now !== last) picked.push(index);
    if (frame.lines.length) last = now;
  });
  const end = frames.findLastIndex((frame) => frame.lines.length);
  if (end >= 0 && !picked.includes(end)) picked.push(end);
  if (picked.length <= SCENE.reads) return picked;
  const step = (picked.length - 1) / (SCENE.reads - 1);
  return [...new Set(Array.from({ length: SCENE.reads }, (_, at) => picked[Math.round(at * step)]))];
}

/**
 * Looks at a scene as HyperFrames drew it, before the person is laid in its room (`room`, `band`: from sceneSettings;
 * `notice`: where the AI line goes): its size, frame rate and length; its frames (frameFindings: the safe area, the
 * room, the letters, the AI line, nothing drawn outside; footerFindings); words on its first frame when it opens the
 * ad (`start`: where it falls in the version); the numbers, quotes and words it writes, read with ffmpeg's `ocr` on
 * every frame where its lines change when this ffmpeg has it (`ocr`), and from its pages' text (`pages`; `scripts`
 * their code), against `variables`; and what lies under the AI line (surfaceOf). Answers `{ findings, measures,
 * surface }`, findings as frameFindings gives them. Its stills are the shot's as cut, with the person (stillFindings).
 */
export async function lookAtScene(file, { frames, start = 0, room = null, band = null, bandFile = null, notice = null, variables, pages = [], scripts = '', ocr = false, work, signal = null }) {
  const info = await probe(file);
  const findings = [];
  const fps = info.fps ? Math.round(info.fps * 1000) / 1000 : null;
  const length = info.seconds;
  if (info.width !== CANVAS.width || info.height !== CANVAS.height) findings.push({ code: 'size', at: 0, what: `came out ${info.width}x${info.height}, not ${CANVAS.width}x${CANVAS.height}` });
  if (fps !== CANVAS.fps) findings.push({ code: 'fps', at: 0, what: `came out at ${fps} frames a second, not ${CANVAS.fps}` });
  if (Math.abs(length - frames / CANVAS.fps) > 1.5 / CANVAS.fps) findings.push({ code: 'length', at: 0, what: `lasts ${Math.round(length * 100) / 100} s, not the ${Math.round((frames / CANVAS.fps) * 100) / 100} s of its shot` });
  // The recording's own lines, which the scene shows in its band as they are.
  let recording = [];
  let shown = null;
  let shape = null;
  if (band && bandFile) {
    shape = await probe(bandFile);
    if (shape.width && shape.height) {
      shown = await recordingLines(bandFile, band, { width: shape.width, height: shape.height }, { signal });
      recording = shown.lines;
    }
  }
  const read = [];
  await eachSample(file, (gray, at) => read.push({ at, ...readSceneFrame(gray, CANVAS.width, CANVAS.height, { room, band, notice, recording }), ...(at === 0 ? { specks: specksOf(gray, CANVAS.width, CANVAS.height, { skip: [room, band, notice].filter(Boolean) }) } : {}) }), { signal });
  findings.push(...frameFindings(read, { notice }), ...footerFindings(read));
  // The ad's first frame carries the promise (check.mjs empty-start): a scene that opens the ad writes on it.
  if (start < 0.05 && read.length && !read[0].lines.length) findings.push({ code: 'empty-start', at: 0, what: 'had no words on its first frame, which carries the promise' });
  findings.push(...emptyFindings(read));
  if (read[0]?.specks?.length) {
    const speck = read[0].specks[0];
    findings.push({ code: 'speck', at: 0, box: speck, what: `showed a stray mark on its first frame ${where(speck)}: a bar or a line that grows must start from nothing, not as a dot` });
  }
  // What it writes, read wherever its lines change: a number shown for a moment is read as surely as one at the end.
  let texts = null;
  let reads = 0;
  if (ocr) {
    texts = [];
    for (const index of samplesToRead(read)) {
      const frame = read[index];
      const boxes = [...frame.lines, ...frame.room].filter((line) => line.scale === 1 || line.h <= 480).map(({ x, y, w, h }) => ({ x, y, w, h }));
      if (!boxes.length) continue;
      try {
        const got = await readLines(file, Math.min(frame.at, Math.max(0, length - 0.05)), boxes, { size: { width: CANVAS.width, height: CANVAS.height }, light: frame.mean > 128, dir: work, signal });
        if (got) {
          texts.push(...got);
          reads += 1;
        }
      } catch (error) {
        if (signal?.aborted) throw error;
      }
    }
    if (!reads && read.some((frame) => frame.lines.length || frame.room.length)) texts = null;
  }
  // The recording's own numbers and words are given too: a scene may show them as the recording shows them.
  const recorded = [];
  if (texts && shown) {
    for (const index of samplesToRead(shown.frames)) {
      const frame = shown.frames[index];
      try {
        const got = await readLines(bandFile, Math.min(frame.at, Math.max(0, shape.seconds - 0.05)), frame.lines, { size: { width: shape.width, height: shape.height }, light: frame.mean > 128, dir: work, signal });
        if (got) recorded.push(...got.filter((text) => typeof text === 'string'));
      } catch (error) {
        if (signal?.aborted) throw error;
      }
    }
  }
  // Without a reading of its frames, what its code writes is never seen: a figure made by a script would pass unchecked.
  if (texts === null && scriptWrites(scripts)) findings.push({ code: 'unread', at: 0, what: 'writes words from its code, and this ffmpeg cannot read them back to check them (it has no ocr filter); show the words with data-var-text instead' });
  const written = [...(texts ?? []).filter((text) => typeof text === 'string'), ...pages];
  for (const what of sceneTexts(written, variables, { also: recorded })) findings.push({ code: 'text', at: 0, what });
  findings.push(...saidFindings(variables, { texts: written, read: texts !== null, scripts }));
  const covered = Boolean(notice && ((room && overlaps(notice, room)) || (band && overlaps(notice, band))));
  return {
    findings,
    // What it writes, kept with its look: its words are held to TikTok's rules with the business's facts (sceneWording).
    texts: [...new Set(written.map((text) => String(text).trim()).filter(Boolean))].slice(0, 400),
    surface: surfaceOf(read, { covered }),
    measures: { width: info.width, height: info.height, fps, seconds: Math.round(length * 1000) / 1000, samples: read.length, read: texts !== null, reads },
  };
}
