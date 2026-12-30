import { CALLS_TO_ACTION, fieldName, jobKey, LOOK, normalizeModelledOn, words } from './creative.mjs';
import { countWords, needsLetters, unspaced, wordsIn } from './letters.mjs';
import { STAGE, cameraWork, normalizeStage, onCamera, stageFaults, stageNotes } from './stage.mjs';
import { UserError, hostOf, keptByWindows, list, oneOf, safeHttpUrl, slugify, str, withoutLogin } from './workspace.mjs';

/**
 * An acted ad: a short scene written as a script, sketched for nothing in 3D (stage.mjs), filmed once by a video model
 * that follows the sketch, and finished here for nothing (finish.mjs). This is the plan model of that kind of ad: what
 * the brain wrote, coerced; the words the video model is given; what one filming costs; the name it is kept under; and
 * the fingerprint of the finished video.
 *
 * Pure: no disk, no network, no ffmpeg.
 *
 * What is paid is the filming alone (`takeData`): who, where, what is said and when, what is done, and the sketch. The
 * captions, the cards, the pace and the closing are cut from it as many times as wanted, for nothing.
 */

/** What a plan of this kind says of itself. Plans saved before it have no `kind` and are read as they always were. */
export const ACTED = 'acted';
export const isActed = (plan) => plan?.kind === ACTED;

/**
 * The scenes the owner left out (`off`), by name; none in a plan of any other kind. One that is filmed never leaves its
 * plan (keepFilmed), so this is how it is dropped: it is not filmed, judged or offered to Launch until it is put back.
 */
export const leftOut = (plan) => new Set(isActed(plan) ? plan.hooks.filter((hook) => hook.off).map((hook) => hook.id) : []);

/** The model that films a scene, following the sketch: its price is a second of sketch sent plus a second of video made. */
export const FILMING = {
  endpoint: 'meta/muse-video-2/video-to-video',
  resolution: '720p',
  aspect_ratio: '9:16',
  /** The list price, for when fal cannot be asked: an estimate is never low because the network was. */
  usd_per_second: 0.08,
  /** What it takes: whole seconds, and as many characters. */
  seconds: { least: 6, most: 28 },
  prompt: 32_000,
};

/**
 * The most films a plan holds, and how long one runs when nothing says. A plan starts with three or four; the ones filmed
 * stay in it while others are written, so there is room for the ten or so an account runs at once.
 */
export const FILMS = { most: 12, seconds: 18, lines: 14, people: STAGE.people + 1, cards: 4 };

/** The pace of a conversation, in syllables a second: under `slow` a line drags, over `fast` nobody can say it. */
export const PACE_OF_SPEECH = { slow: 2.6, usual: 4.8, fast: 6.6 };

const obj = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const round = (value, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;
const given = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== null && value !== undefined));
/**
 * Words that are said, or drawn over the film: without control characters (a null one ends the drawing there, with every
 * caption after it) and without pictures typed as letters, which no font here has (a hollow box is drawn in their place).
 */
const spoken = (value, max) =>
  str(
    typeof value === 'string'
      ? value
          .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
          .replace(/\p{Extended_Pictographic}/gu, (sign) => (/[©®™]/.test(sign) ? sign : ' '))
          .replace(/[\u200b\u200d\u20e3\ufe0e\ufe0f\ufeff]|[\u{1f1e6}-\u{1f1ff}\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}]/gu, '')
          .replace(/ {2,}/g, ' ')
      : value,
    max
  );
/** The longest id of a film: its files are named by it. */
const ID_MOST = 40;
/** Names no film takes: its files would be written over the ones a free draft is asked for and answered with (`creative/draft/`). */
const TAKEN = ['ask', 'ready'];
const NAME = /^[a-z][a-z0-9-]{0,23}$/;
const nameOf = (value) => (typeof value === 'string' && NAME.test(value.trim()) ? value.trim() : null);
/** Words as they are compared: small letters, no accents, no punctuation. */
export const plainOf = (text) =>
  String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’‘`´]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/**
 * About how many syllables a text takes to say: its groups of vowels, a letter each in an acronym, a digit and a half
 * for each digit, and one a sign in the languages written without spaces. Words would do in one language, not in ten.
 */
export function syllables(text) {
  let count = 0;
  for (const word of words(text)) {
    const plain = word.normalize('NFD').replace(/\p{M}/gu, '');
    const signs = plain.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu);
    if (signs) {
      count += signs.length;
      continue;
    }
    const spelled = plain.match(/\p{Lu}{2,}/gu) ?? [];
    const digits = plain.match(/\d/g) ?? [];
    const rest = plain.replace(/\p{Lu}{2,}/gu, ' ').replace(/\d/g, ' ').toLowerCase();
    // The silent e of English ("phone", "make") is not said; "the" and "be" are.
    const vowels = (rest.replace(/([^aeiouy\s])e(s?)\b/g, (all, letter, s, at) => (/[aeiouy]/.test(rest.slice(0, at)) ? `${letter}${s}` : all)).match(/[aeiouy]+/g) ?? []).length;
    const all = vowels + spelled.join('').length + Math.ceil(digits.length * 1.5);
    count += Math.max(/[\p{L}\p{N}]/u.test(plain) ? 1 : 0, all);
  }
  return count;
}

/** Where `phrase` is in `text`, as the numbers of its words (letters.mjs wordsIn: the words as split on spaces, where there are any), or null. */
export function wordsAt(text, phrase) {
  const all = wordsIn(text).map((word) => plainOf(word.text).join(''));
  const wanted = wordsIn(phrase).map((word) => plainOf(word.text).join('')).filter(Boolean);
  if (!wanted.length) return null;
  for (let at = 0; at + wanted.length <= all.length; at += 1) if (wanted.every((word, index) => all[at + index] === word)) return { from: at, to: at + wanted.length };
  if (!unspaced(phrase)) return null;
  // With no spaces, where a word ends depends on what is around it: the words that hold those letters are the ones.
  const whole = wanted.join('');
  const starts = all.map((_, at) => all.slice(0, at).join('').length);
  const first = all.join('').indexOf(whole);
  return first < 0 ? null : { from: starts.findLastIndex((start) => start <= first), to: starts.findLastIndex((start) => start < first + whole.length) + 1 };
}

/** The line the cards are about, the one that names most of them (the word of one may be said in an earlier line too), or -1. */
export function cardsLine(hook) {
  const names = hook.lines.map((line) => (hook.cards?.items ?? []).filter((item) => wordsAt(line.say, item.on)).length);
  const most = Math.max(0, ...names);
  return most ? names.indexOf(most) : -1;
}

// ---------------------------------------------------------------- what the brain wrote

function normalizePeople(raw, notes, where) {
  const taken = new Set();
  return list(raw, FILMS.people, (item, index) => {
    const id = nameOf(obj(item).id) ?? (index === 0 ? 'one' : null);
    const who = str(obj(item).who, 900);
    if (!id || taken.has(id) || !who) {
      notes.push(`${where}: person ${index + 1} is left out, ${!who ? '"who" does not say what they look like' : !id ? 'the "id" has to be one small word (letters, digits, dashes)' : `“${id}” is somebody else already`}.`);
      return null;
    }
    taken.add(id);
    // `unseen`: heard from behind the camera and never in the picture (a friend filming).
    return given({ id, name: str(item.name, 40), who, voice: str(item.voice, 240), unseen: item.unseen === true || null });
  });
}

/** The lines in the order they are said, inside the film, none starting before the one before it ends. */
function normalizeLines(raw, people, seconds, notes, where) {
  const known = new Set(people.map((person) => person.id));
  const lines = list(raw, FILMS.lines, (item, index) => {
    const line = obj(item);
    const say = spoken(line.say, 240);
    if (!say) return null;
    let who = nameOf(line.who);
    if (!known.has(who)) {
      if (people.length) notes.push(`${where}, line ${index + 1}: “${str(line.who, 24) ?? ''}” is nobody in "people", so ${people[0].id} says it.`);
      who = people[0]?.id ?? 'one';
    }
    const from = clamp(num(line.from) ?? NaN, 0, seconds);
    const to = clamp(num(line.to) ?? NaN, 0, seconds);
    const key = spoken(line.key, 60);
    if (key && !wordsAt(say, key)) notes.push(`${where}, line ${index + 1}: the key words “${key}” are not in the line, so none are lit.`);
    // `caption: false` leaves a line without words on the picture (the picture says it better).
    return given({ who, say, from, to, how: str(line.how, 240), key: key && wordsAt(say, key) ? key : null, caption: line.caption === false ? false : null });
  });
  // A line with no times is laid out after the one before it, at a usual pace; one with no room left in the film is not said.
  let at = 0;
  for (const line of lines) {
    const length = Math.max(0.5, syllables(line.say) / PACE_OF_SPEECH.usual);
    if (!Number.isFinite(line.from)) line.from = at;
    if (!Number.isFinite(line.to) || line.to <= line.from) line.to = line.from + length;
    line.from = round(clamp(Math.max(line.from, at), 0, seconds));
    line.to = round(clamp(Math.max(line.to, line.from + 0.2), 0, seconds));
    at = line.to;
  }
  return lines.filter((line) => {
    const said = line.to - line.from > 0.05;
    if (!said) notes.push(`${where}: “${line.say}” does not fit in ${seconds} s and is left out. Start it sooner, or make the film longer.`);
    return said;
  });
}

/** The networks whose own icon the cards can show (assets/networks.json), by the names people say, the usual ones first. */
export const NETWORKS = {
  tiktok: /\btik ?tok\b/i,
  instagram: /\b(instagram|insta|reels)\b/i,
  youtube: /\b(youtube|shorts)\b/i,
  linkedin: /\blinkedin\b/i,
  x: /\bX\b|\b[Tt]witter\b/,
  facebook: /\bfacebook\b/i,
  threads: /\bthreads\b/i,
  pinterest: /\bpinterest\b/i,
  bluesky: /\bbluesky\b/i,
  reddit: /\breddit\b/i,
  telegram: /\btelegram\b/i,
  discord: /\bdiscord\b/i,
};

/** The networks a text names, in the order of NETWORKS. */
export const networksIn = (text) => Object.keys(NETWORKS).filter((name) => NETWORKS[name].test(String(text ?? '')));

/**
 * The product on the picture: a heading and up to four short cards, each coming in as its words are said. `networks` are
 * the ones a card about a post shows; left out, the ones the business says it posts to (studio.mjs brandOn).
 */
function normalizeCards(raw, lines, notes, where) {
  const cards = obj(raw);
  const items = list(cards.items, FILMS.cards, (item, index) => {
    const title = spoken(obj(item).title, 26);
    if (!title) return null;
    const on = spoken(item.on, 60);
    const line = lines.findIndex((one) => on && wordsAt(one.say, on));
    if (line < 0) {
      notes.push(`${where}, card ${index + 1} (“${title}”): “${on ?? ''}” is not in any line, so there is no moment to show it. Copy the words from the line that names it.`);
      return null;
    }
    const networks = Object.keys(NETWORKS).filter((name) => (Array.isArray(item.networks) ? item.networks : []).some((one) => typeof one === 'string' && (one.toLowerCase() === name || NETWORKS[name].test(one))));
    return given({ on, title, line: spoken(item.line, 34), networks: networks.length ? networks : null });
  });
  const late = items.findIndex((item, index) => index && item.networks);
  if (late > 0 && !items[0].networks) notes.push(`${where}: “networks” is on card ${late + 1} (“${items[late].title}”), and only the first card opens into icons. Put that card first, or leave it out.`);
  if (!items.length) return null;
  return given({ title: spoken(cards.title, 40), tag: spoken(cards.tag, 16), items });
}

/** The closing card: two short lines, what to do and where. */
function normalizeEnd(raw) {
  const end = obj(raw);
  const title = spoken(end.title, 40);
  const button = spoken(end.button, 34);
  const url = spoken(end.url, 60);
  if (!title && !button && !url) return null;
  return given({ title, second: spoken(end.second, 40), button, url: url ? url.replace(/^https?:\/\//i, '').replace(/\/$/, '') : null, logo: str(end.logo, 120) });
}

/**
 * How the finished video is cut, all of it free: `pause` is the longest silence kept between two lines, `tail` how long
 * the last picture is held after the last word, `end` how long the closing card stays, `cuts` are stretches of the take
 * to leave out (its own seconds), `zoom: false` leaves the picture as it was filmed. `notes` is what they ask of it in
 * words, for the agent that cuts it by itself (cut.mjs): the program that cuts for the local panel reads only the numbers.
 */
function normalizeEdit(raw) {
  const edit = obj(raw);
  const cuts = (Array.isArray(edit.cuts) ? edit.cuts : [])
    .filter((cut) => Array.isArray(cut) && num(cut[0]) !== null && num(cut[1]) !== null && cut[1] > cut[0])
    .slice(0, 8)
    .map(([from, to]) => [round(Math.max(0, from)), round(Math.max(0, to))])
    .sort((a, b) => a[0] - b[0]);
  const notes = [edit.notes].flat().map((one) => (typeof one === 'string' ? str(one, 240) : null)).filter(Boolean).slice(0, 8);
  const out = given({ notes: notes.length ? notes : null, pause: num(edit.pause) === null ? null : round(clamp(edit.pause, 0.1, 2)), tail: num(edit.tail) === null ? null : round(clamp(edit.tail, 0.3, 6)), end: num(edit.end) === null ? null : round(clamp(edit.end, 1.5, 4)), cuts: cuts.length ? cuts : null, zoom: edit.zoom === false ? false : null });
  return Object.keys(out).length ? out : null;
}

/** The id a scene is read with, before one that another scene has already gets a number after it (normalizeActed). */
const idOf = (raw, index) => slugify(str(obj(raw).id, ID_MOST) ?? str(obj(raw).name, 40) ?? '') || `film-${index + 1}`;

function normalizeFilm(raw, index, notes, problems) {
  const item = obj(raw);
  const where = `Video ${index + 1}`;
  const wanted = num(item.seconds) ?? FILMS.seconds;
  const seconds = clamp(Math.round(wanted), FILMING.seconds.least, FILMING.seconds.most);
  if (Math.abs(wanted - seconds) > 0.01) notes.push(`${where}: a film is ${FILMING.seconds.least} to ${FILMING.seconds.most} whole seconds, so it is ${seconds} s.`);
  const people = normalizePeople(item.people, notes, where);
  const lines = normalizeLines(item.lines, people, seconds, notes, where);
  if (!people.length) problems.push(`${where} has nobody in "people".`);
  if (!lines.length) problems.push(`${where} has no lines to say.`);
  const place = str(item.place, 1200);
  if (!place) problems.push(`${where} does not say where it happens ("place").`);
  const action = list(item.action, 16, (one) => {
    const what = str(obj(one).what, 500);
    if (!what) return null;
    const from = clamp(num(one.from) ?? 0, 0, seconds);
    return { from: round(from), to: round(clamp(num(one.to) ?? from + 1, from, seconds)), what };
  }).sort((a, b) => a.from - b.from);
  const stage = normalizeStage(item.stage, { seconds });
  if (!stage) problems.push(`${where} has no sketch that can be drawn: "stage" needs people or things and at least one camera shot.`);
  else {
    const drawn = new Set(stage.people.map((person) => person.id));
    for (const person of people) {
      if (!person.unseen && !drawn.has(person.id)) notes.push(`${where}: ${person.id} is in "people" and not in the sketch. Put them on the stage under that id, or set "unseen": true when they are only heard.`);
      if (person.unseen && drawn.has(person.id)) notes.push(`${where}: ${person.id} is "unseen" and is drawn on the stage. Take them off it, or let them be seen.`);
    }
    // A colour, as the fields beside it take, is not read as a yes: a scene that was filmed without the beard would be another one.
    for (const one of Array.isArray(item.stage.people) ? item.stage.people : []) if (drawn.has(one?.id) && ![undefined, null, true, false].includes(one.beard)) notes.push(`${where}: ${one.id} is drawn with no beard. "beard" takes true, and it has the colour of the hair.`);
    for (const id of drawn) if (!people.some((person) => person.id === id)) notes.push(`${where}: ${id} is on the stage and not in "people": say who they are there, or the filming invents them.`);
    for (const text of stageNotes(item.stage, stage)) notes.push(`${where}: ${text}`);
  }
  const name = str(item.name, 40);
  const id = idOf(item, index);
  const take = Number.isInteger(item.take) && item.take > 0 ? Math.min(item.take, 99) : null;
  return given({
    id,
    // The first line stands for the version wherever OpenAdStudio names one (its card, Launch, Improve).
    say: lines[0]?.say ?? '',
    show: null,
    off: item.off === true || null,
    name,
    idea: str(item.idea, 400),
    follows: slugify(str(item.follows, 180) ?? '') || null,
    seconds,
    people,
    place: place ?? '',
    light: str(item.light, 400),
    ambience: str(item.ambience, 200),
    filmed: str(item.filmed, 500),
    accent: str(item.accent, 80),
    lines,
    action: action.length ? action : null,
    stage,
    cards: normalizeCards(item.cards, lines, notes, where),
    end: normalizeEnd(item.end),
    edit: normalizeEdit(item.edit),
    take,
  });
}

/**
 * The brain's plan of acted ads in a known shape, as normalizePlan answers any other: `{ plan, problems, notes,
 * modelled_on }`. The fields every other part of OpenAdStudio reads of a plan are all there; the ones this kind has no use
 * for are there empty (`beats`, `presenter`, `music`), so nothing is generated from them.
 */
export function normalizeActed(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const problems = [];
  const notes = [];
  const test = obj(raw.test);
  const hooks = list(raw.hooks, FILMS.most, (item, index) => normalizeFilm(item, index, notes, problems));
  const seen = new Set(TAKEN);
  for (const [index, hook] of hooks.entries()) {
    const id = hook.id;
    for (let at = index + 1; seen.has(hook.id) || keptByWindows(hook.id); at += 1) hook.id = `${id.slice(0, ID_MOST - 3).replace(/-+$/, '')}-${at}`;
    if (keptByWindows(id)) notes.push(`Video ${index + 1}: no file can be called “${id}” on Windows, so its id is “${hook.id}”.`);
    seen.add(hook.id);
    // `show` is what other kinds write on the first frame. Here the film's name says which one it is.
    hook.show = hook.name ?? null;
  }
  if (!hooks.length) problems.push('The plan has no video in it.');
  if (Array.isArray(raw.hooks) && raw.hooks.length > FILMS.most) notes.push(`The plan has ${raw.hooks.length} videos and only the first ${FILMS.most} are read: more than that is another plan.`);
  const made = hooks.some((hook) => !hook.off) ? hooks.filter((hook) => !hook.off) : hooks;
  const longest = made.reduce((max, hook) => Math.max(max, hook.lines.reduce((sum, line) => sum + words(line.say).length, 0)), 0);
  const field = fieldName(obj(raw.look).field);
  if (raw.look && !field) notes.push('“look” gives no colour that can be drawn. Write it as { "field": "#RRGGBB" }, a colour and not a grey, or leave it out for the business’s own.');
  // What `modelled_on.steps` count: the lines of the first video that follows that ad.
  const followed = slugify(str(obj(raw.modelled_on).ad_id, 180) ?? '');
  const model = hooks.find((hook) => followed && hook.follows === followed) ?? hooks[0];
  const plan = {
    kind: ACTED,
    version: 3,
    generated_at: str(raw.generated_at, 120),
    test: { pattern_id: slugify(str(test.pattern_id, 180) ?? '') || null, statement: str(test.statement, 900), metric: str(test.metric, 400) },
    concept: str(raw.concept, 900),
    language: typeof raw.language === 'string' && /^[a-z]{2}$/.test(raw.language) ? raw.language : 'en',
    voice: { name: null, why: null },
    presenter: null,
    ...(field && field !== LOOK.field ? { look: { field } } : {}),
    // The words "made with AI" on the picture: only when the owner asks. TikTok's own label is put on when it is launched.
    ...(raw.disclose === true ? { disclose: true } : {}),
    music: null,
    hooks,
    hook_visual: null,
    beats: [],
    caption: str(typeof raw.caption === 'string' ? raw.caption.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ') : raw.caption, 2000),
    landing_url: safeHttpUrl(withoutLogin(raw.landing_url)),
    call_to_action: oneOf(raw.call_to_action, CALLS_TO_ACTION, 'LEARN_MORE'),
    needs: list(raw.needs, 8, (item) => str(item, 600)),
    notes: list(raw.notes, 8, (item) => str(item, 600)),
    ...(list(raw.proposals, 3, (item) => str(item, 240)).length ? { proposals: list(raw.proposals, 3, (item) => str(item, 240)) } : {}),
    words: longest,
    seconds: made.reduce((max, hook) => Math.max(max, hook.seconds), 0),
    spoken_characters: hooks.reduce((sum, hook) => sum + hook.lines.reduce((all, line) => all + line.say.length, 0), 0),
  };
  return { plan, problems, notes, modelled_on: normalizeModelledOn(raw.modelled_on, model?.lines.length ?? 0) };
}

/** Everything of a film a viewer hears or reads, with the name the checks give it. */
export function filmWords(plan) {
  const out = [];
  plan.hooks.forEach((hook, index) => {
    const where = plan.hooks.length > 1 ? ` of video ${index + 1}` : '';
    hook.lines.forEach((line, at) => out.push({ where: `Line ${at + 1}${where}`, text: line.say, hook: hook.id, line: at, kind: 'line' }));
    for (const item of hook.cards?.items ?? []) for (const text of [item.title, item.line]) if (text) out.push({ where: `A card${where}`, text, hook: hook.id, kind: 'card' });
    if (hook.cards?.title) out.push({ where: `The heading of the cards${where}`, text: hook.cards.title, hook: hook.id, kind: 'card' });
    for (const text of [hook.end?.title, hook.end?.second, hook.end?.button]) if (text) out.push({ where: `The closing card${where}`, text, hook: hook.id, kind: 'end' });
  });
  if (plan.caption) out.push({ where: 'The caption', text: plan.caption, hook: null, kind: 'caption' });
  return out;
}

// ---------------------------------------------------------------- the filming

/**
 * What a filming is made from, and nothing else: what names it on disk. The words the model is given are written from
 * it by filmingPrompt; they may be written better one day without a film already paid for being asked again.
 */
export function takeData(plan, hook) {
  return {
    v: 1,
    model: FILMING.endpoint,
    resolution: FILMING.resolution,
    aspect_ratio: FILMING.aspect_ratio,
    seconds: hook.seconds,
    language: plan.language,
    accent: hook.accent ?? null,
    people: hook.people,
    place: hook.place,
    light: hook.light ?? null,
    ambience: hook.ambience ?? null,
    filmed: hook.filmed ?? null,
    lines: hook.lines.map(({ who, say, from, to, how }) => ({ who, say, from, to, how: how ?? null })),
    action: hook.action ?? [],
    stage: hook.stage,
    ...(hook.take ? { take: hook.take } : {}),
  };
}

/** The name a film's filming is kept under (`take-<key>.mp4`), and the name of its sketch. */
export const takeKey = (plan, hook) => jobKey('take', takeData(plan, hook));
export const sketchKey = (hook) => jobKey('sketch', { v: STAGE.version, seconds: hook.seconds, stage: hook.stage, lines: hook.lines.map(({ who, from, to }) => ({ who, from, to })) });

/** What one filming costs: every second of sketch the model reads and every second it makes. */
export const filmingCost = (hook, prices = {}) => hook.seconds * 2 * (num(prices[FILMING.endpoint]?.price) ?? FILMING.usd_per_second);

const ACCENTS = { en: 'US English', es: 'Spanish', de: 'German', fr: 'French', pt: 'Portuguese', it: 'Italian', nl: 'Dutch', ko: 'Korean', ja: 'Japanese', zh: 'Mandarin Chinese' };
const SHOT_WORDS = {
  insert: (who) => `a detail insert of ${who}`,
  face: (who) => `a tight close-up of ${who}`,
  close: (who) => `head and shoulders of ${who}`,
  medium: (who) => `${who} from the waist up`,
  knees: (who) => `${who} from the knees up`,
  wide: (who, whole) => (whole ? `a wide shot, ${who} seen whole` : `a wide shot of ${who}`),
  far: (who) => `a far wide shot of the whole place, ${who} small in it`,
};
const second = (value) => `${round(value, 1)}`;
const ended = (text) => (/[.!?…]["”’)]?$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];
const small = (text) => (/^(?:I|I['’]\w+)\b/.test(text) ? text : `${text.charAt(0).toLowerCase()}${text.slice(1)}`);

/** How a person is named in the words given to the model: the name the brain chose, else their id. */
export const calledOf = (hook, id) => {
  const person = hook.people.find((one) => one.id === id);
  if (person?.name) return person.name;
  const plain = id.replace(/-/g, ' ');
  return `${plain.charAt(0).toUpperCase()}${plain.slice(1)}`;
};

/**
 * The words the video model is given with the sketch, written from the script by code: what the sketch is for, who and
 * where, how they talk, then the film second by second, with every cut and every camera move the sketch makes and every
 * line in quotes. The brain never writes this: what worked in the films made by hand is fixed here.
 */
export function filmingPrompt(plan, hook) {
  const seen = hook.people.filter((person) => !person.unseen);
  const unseen = hook.people.filter((person) => person.unseen);
  const called = (id) => calledOf(hook, id);
  // Inside a sentence: "the man", "his friend", "Ana".
  const within = (id) => called(id).replace(/^(The|His|Her|Their|A|An|My|Our|One)\b/, (word) => word.toLowerCase());
  const cuts = cameraWork(hook.stage, hook.seconds);
  const single = !cuts.some((shot) => shot.cut);
  const parts = [];
  parts.push(
    [
      'Create a believable live-action vertical phone recording. @Video1 controls camera, timing, blocking, positions and framing only, not facial expression, faces or style.',
      `Replace all block geometry with ${seen.length === 1 ? 'one photoreal person' : seen.length ? `${COUNT[seen.length] ?? seen.length} photoreal people` : 'photoreal things'} in a real place, with realistic anatomy, hands and movement.`,
      single ? 'One continuous shot, no cuts.' : 'Cut exactly where the reference video cuts, and nowhere else.',
      hook.filmed ? ended(hook.filmed) : 'It feels like a private video somebody took on their phone, not an ad.',
    ].join(' ')
  );
  const people = seen.map((person) => `${called(person.id)}: a fictional adult. ${capital(ended(person.who))}`);
  if (seen.length) parts.push(`${people.join('\n')}\nNatural matte skin with pores, no beauty filter. The same ${seen.length === 1 ? 'person, face, hair and clothes' : 'people, faces, hair and clothes'} from the first frame to the last.${seen.length === 1 && !unseen.length ? '' : ` ${seen.length === 1 ? 'The only person' : 'The only people'} in the picture.`}`);
  if (unseen.length) parts.push(unseen.map((person) => `${called(person.id)}, only heard from behind the lens and never seen: ${ended(person.who)}`).join('\n'));
  parts.push([ended(hook.place), hook.light ? ended(hook.light) : null].filter(Boolean).join(' '));

  const speakers = [...new Set(hook.lines.map((line) => line.who))];
  const voices = hook.people.filter((person) => speakers.includes(person.id) && person.voice).map((person) => `${within(person.id)}, ${person.voice.replace(/\.$/, '')}`);
  parts.push(
    [
      `Natural conversational ${hook.accent ?? ACCENTS[plan.language] ?? plan.language}, spontaneous, brisk everyday pace, precise lip sync, no announcer voice. Exact dialogue, no additions, each line starts the moment the previous one ends.`,
      speakers.length > 1 ? `${capital(COUNT[speakers.length] ?? String(speakers.length))} clearly different voices${voices.length ? `: ${voices.join('; ')}` : ''}. Whoever is not talking keeps their mouth closed and listens.` : voices.length ? `The voice: ${voices.join('; ')}. The same voice throughout.` : 'The same voice throughout.',
      `Voices up front over ${hook.ambience ? small(hook.ambience.replace(/\.$/, '')) : 'the quiet, constant sound of the place'}. No music, no captions or graphics. Any phone or computer screen shows plain soft light, with no readable text, logos or interface.`,
    ].join(' ')
  );

  // The film in order: the camera, what is done, what is said.
  const events = [];
  const known = (id) => hook.people.some((person) => person.id === id);
  cuts.forEach((shot, index) => {
    // A shot of one of them names that one; a shot of the place names everybody in it.
    const others = (shot.seen ?? []).filter(known);
    const ids = shot.on && known(shot.on) && hook.stage.camera[index].on ? [shot.on] : others.length ? others : shot.on && known(shot.on) ? [shot.on] : [];
    const who = ids.length ? ids.map(within).join(' and ') : shot.on ? `the ${shot.on.replace(/-/g, ' ')}` : 'the place';
    const what = SHOT_WORDS[shot.shot](who, shot.whole);
    if (index === 0) events.push({ from: 0, to: 0, order: 0, text: `Opens on ${what}.` });
    else if (shot.cut) events.push({ from: shot.at, to: shot.at, order: 0, text: `Cut to ${what}.` });
    else events.push({ from: shot.at, to: shot.to, order: 0, text: `The camera moves smoothly to ${what}.` });
  });
  for (const one of hook.action ?? []) events.push({ from: one.from, to: one.to, order: 1, text: ended(one.what) });
  for (const line of hook.lines) {
    const person = hook.people.find((one) => one.id === line.who);
    const off = person?.unseen || !onCamera(hook.stage, line);
    events.push({ from: line.from, to: line.to, order: 2, text: `${called(line.who)}${off ? ', off camera' : ''}: "${line.say.replace(/"/g, "'")}"${line.how ? ` ${capital(ended(line.how))}` : ''}` });
  }
  events.sort((a, b) => a.from - b.from || a.order - b.order);
  parts.push(events.map((event) => `${second(event.from)}${event.to > event.from ? `-${second(event.to)}` : ''}s ${event.text}`).join('\n'));
  const last = hook.lines.at(-1);
  if (last && hook.seconds - last.to > 0.4) parts.push(`After the last line nobody talks: the picture goes on, quiet and natural, to ${hook.seconds}s.`);
  return parts.join('\n\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').slice(0, FILMING.prompt);
}

/** What fal is asked for a film, the sketch already on its storage at `url`. */
export const filmingInput = (plan, hook, url) => ({ video_urls: [url], prompt: filmingPrompt(plan, hook), resolution: FILMING.resolution, aspect_ratio: FILMING.aspect_ratio, duration: hook.seconds });

/** The filmings of `only` (every version on, when null) still to pay, as estimateCost items: one a film, each its own. */
export const filmingItems = (plan, { prices = {}, have = new Set(), only = null } = {}) =>
  plan.hooks
    .filter((hook) => (only ? only.includes(hook.id) : !hook.off))
    .map((hook) => ({ kind: 'take', hook: hook.id, usd: round(filmingCost(hook, prices), 4), film: hook.seconds, key: takeKey(plan, hook) }))
    .filter((item) => !have.has(item.key));

// ---------------------------------------------------------------- the finished video

/**
 * The fingerprint of a film as it is finished: its filming and everything the cut writes on it. `seen` is what the cut
 * takes from outside the plan (the brand's logo and colour on the closing card). Bump `v` when the cut draws or mixes
 * the same script differently: every film is then cut again, for nothing.
 */
export function filmKey(plan, hookId, seen = null) {
  const hook = plan.hooks.find((item) => item.id === hookId);
  if (!hook) return null;
  return jobKey('film', {
    // 2: the closing card has the murmur of the place under it, not a piece of it over and over.
    // 3: each word is put where the sound has it, and the product's cards are drawn by a page of their own.
    // Captions too brief to be read put together (23 Dec 2026) did not raise it: no film on file reads otherwise with them.
    v: 3,
    // How letters that are not Latin are set and measured (letters.mjs). Only the films that have some are cut again.
    ...(needsLetters([hook.lines.map((line) => line.say), hook.cards, hook.end, seen?.name]) ? { letters: 1 } : {}),
    take: takeKey(plan, hook),
    lines: hook.lines.map(({ key, caption }) => ({ key: key ?? null, caption: caption ?? null })),
    cards: hook.cards ?? null,
    end: hook.end ?? null,
    edit: hook.edit ?? null,
    look: plan.look ?? null,
    disclose: plan.disclose === true,
    ...(seen ? { seen } : {}),
  });
}

/**
 * What was due before a change (`items`), each scene that left the plan counted under the one written in its place: a
 * scene that replaces another not filmed yet costs what that one did, and only what is more is added. `before` and
 * `after`: the scenes of the plan, in order.
 */
export function inPlace(items, before, after) {
  const gone = before.filter((id) => !after.includes(id));
  const fresh = after.filter((id) => !before.includes(id));
  const named = new Map(gone.map((id, index) => [id, fresh[index]]).filter(([, id]) => id));
  return items.map((item) => (named.has(item.hook) ? { ...item, hook: named.get(item.hook) } : item));
}

/** What the chat may not change without the owner's own words for it: everything a filming is made from. */
const FILMED = ['seconds', 'people', 'place', 'light', 'ambience', 'filmed', 'accent', 'action', 'stage', 'take'];

/**
 * A plan of films the brain changed, with what it may not change put back from the plan before it (`before`, both as
 * written on disk): the kind of ad always, and, unless the owner's own words were about the scene itself (`reshoot`),
 * everything the films already on disk were filmed from. `filmed(hook)` says whether a film of the plan before it has
 * its take on disk: one not filmed yet is free to change.
 *
 * One that is filmed never leaves the plan, whatever was asked: it is paid for, and only its scene can finish it again.
 * Left out by the brain, it is put back out of the test (`off`), where the owner sees it; under another name, it gets its own.
 */
export function keepFilmed(next, before, { reshoot = false, model = false, filmed = () => true } = {}) {
  if (!next || typeof next !== 'object' || !before || typeof before !== 'object') return next;
  const kept = { ...next, kind: before.kind, version: before.version };
  if (Array.isArray(kept.hooks) && Array.isArray(before.hooks)) {
    const was = normalizeActed(before).plan;
    const names = was.hooks.map((hook) => hook.id);
    const paid = names.filter((_, index) => filmed(before.hooks[index]));
    // A plan holds so many: past that, the last of the new ones makes way, never one that is paid for.
    const known = kept.hooks.map(idOf);
    let over = known.length + paid.filter((id) => !known.includes(id)).length - FILMS.most;
    for (let at = known.length - 1; at >= 0 && over > 0; at -= 1) {
      if (paid.includes(known[at])) continue;
      known.splice(at, 1);
      kept.hooks = kept.hooks.filter((_, index) => index !== at);
      over -= 1;
    }
    const now = normalizeActed(kept).plan;
    const hooks = kept.hooks.map((hook) => (hook && typeof hook === 'object' ? { ...hook } : hook));
    for (const [index, hook] of was.hooks.entries()) {
      if (!paid.includes(hook.id) || now.hooks.some((other) => other.id === hook.id)) continue;
      const renamed = now.hooks.findIndex((other) => !names.includes(other.id) && takeKey(now, other) === takeKey(was, hook));
      if (renamed >= 0) hooks[renamed].id = hook.id;
      else hooks.push({ ...before.hooks[index], id: hook.id, off: true });
    }
    kept.hooks = hooks;
  }
  const named = (plan) => str(obj(obj(plan).modelled_on).ad_id, 180);
  if (!model || !named(kept)) {
    if (before.modelled_on === undefined) delete kept.modelled_on;
    else kept.modelled_on = before.modelled_on;
  }
  if (!reshoot && Array.isArray(kept.hooks) && Array.isArray(before.hooks)) {
    const names = normalizeActed(before).plan.hooks.map((hook) => hook.id);
    const now = normalizeActed(kept).plan.hooks.map((hook) => hook.id);
    kept.hooks = kept.hooks.map((hook, index) => {
      const was = before.hooks[names.indexOf(now[index])];
      if (!was || !hook || typeof hook !== 'object' || !filmed(was)) return hook;
      const same = { ...hook };
      for (const name of FILMED) {
        if (was[name] === undefined) delete same[name];
        else same[name] = was[name];
      }
      // The words said and when are the filming's; which of them are lit or left out of the captions is the cut's.
      if (Array.isArray(was.lines)) {
        same.lines = was.lines.map((line, index) => {
          const now = obj(Array.isArray(hook.lines) ? hook.lines[index] : null);
          const theirs = obj(line);
          const said = plainOf(now.say).join(' ') === plainOf(theirs.say).join(' ');
          const { key, caption, ...rest } = theirs;
          return { ...rest, ...(said ? given({ key: now.key, caption: now.caption }) : given({ key, caption })) };
        });
      }
      return same;
    });
    // The language is the plan's and every filming is asked in it: changed, all of them would be due again.
    if (before.hooks.some((was, index) => was && typeof was === 'object' && now.includes(names[index]) && filmed(was))) {
      if (before.language === undefined) delete kept.language;
      else kept.language = before.language;
    }
  }
  return kept;
}

/** A change the second opinion marks as free, up to the next one it asks for. */
const FREE_ASK = /(?:^|(?<=\s))[`“"]?[a-z0-9-]{1,40}[`”"]?, free:[^\n]*?(?=\s[`“"]?[a-z0-9-]{1,40}[`”"]?, (?:free|film it again):|\n|$)/gi;

/** Words as they are looked for: small letters, without accents. */
const plainly = (text) => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase();

/** What the owner's words are looked for, without accents, in the languages the chat is written in (asksReshoot). */
const ABOUT = {
  // To film it, in so many words.
  film: /\b(film\w*|refilm\w*|reshoot\w*|shoot\w*|scene\w*|grab[ae]\w*|rueda\w*|rodar\w*|escena\w*|tourne\w*|retourne\w*|dreh\w*|neu aufnehmen|szene\w*|gira(re|lo|la)|rigira\w*|scena|regrava\w*|grava\w*|cena|opnieuw opnemen)\b|拍|场景|場景|撮|シーン|촬영|찍|장면/u,
  // Who is in it, where, what they wear, do and say.
  scene:
    /\b(record\w*|script|dialog\w*|say|says|saying|said|tell\w*|answer\w*|voices?|accent|person|people|man|men|woman|women|girl|guy|boy|actors?|actress|friends?|couple|barber|he|she|him|her|his|place|location|room|kitchen|beach|street|office|car|bar|clothes|wear\w*|shirt|dress|hair\w*|hat|glasses|camera|shot|angle|walk\w*|sit|sits|sitting|stand\w*|smil\w*|laugh\w*|hands?|fingers?|face|eyes|funny|funnier|joke|story|guion|dialogo\w*|dig[ao]n?|dice|dicen|voz|voces|acento|personas?|hombres?|mujer(es)?|chic[oa]s?|actor|actriz|amig[oa]s?|pareja|sitio|lugar|escenario|cocina|playa|calle|oficina|coche|ropa|camiseta|vestido|pelo|gafas|gorr[oa]|sombrero|camara|plano|angulo|ande|camine|siente\w*|sonri\w*|ria|manos?|dedos?|cara|ojos|gracios[oa]|divertid[oa]|chiste|historia|homme|femme|fille|amie?s?|dise|dit|disent|voix|lieu|plage|cuisine|bureau|cheveux|sourire|sourie|mann|frau|freund\w*|sag(t|en|e)|stimme|ort|strand|kuche|buro|haare?|lach\w*|uomo|donna|ragazz[oa]|amic[oa]|dica|dicono|voce|luogo|spiaggia|cucina|ufficio|capelli|sorrid\w*|homem|mulher|dig[ao]|cabelo|praia|cozinha|escritorio|sorri\w*|vrouw|vriend\w*|zegt?|stem|plek|lach\w*)\b|说|說|男|女|声|聲|地点|笑|言|場所|背景|말|남자|여자|목소리|장소|웃/u,
  // Nothing is asked for: what the owner thinks of it, an answer, thanks, or to launch it as it is.
  idle: /^\W*(((yes|no|ok(ay)?|fine|good|great|cool|nice|perfect|thanks?|thank you|awesome|amazing|excellent|well done|si|vale|bien|genial|perfecto|gracias|estupendo|oui|non|merci|parfait|super|ja|nein|danke|toll|sim|nao|obrigad[oa]|otimo|perfeito|grazie|perfetto|ottimo|nee|bedankt|prima)\b\W*)+$|((i|we) (really )?(like|love|liked|loved)|((it|this|that|they|these) )?(is|are|looks?|s) (really |very |so )?(good|great|nice|fine|perfect|cool|amazing|ready)|(que )?(me|nos) (gusta|encanta)|(esta|queda|son|es) (muy |super )?(bien|genial|perfecto|bueno|buenos)|j aime|j adore|ich (mag|liebe)|gefallt mir|(eu )?(gosto|gostei|adorei)|mi piace|ik (vind|hou))\b.*|.*\b(launch|publish|post it|go live|lanza\w*|publica\w*|lance[rz]?|publie[rz]?|lanciare?|lancia\w*|pubblica\w*|veroffentlich\w*|lanceer)\b.*)$|^\W*(好|很好|不错|不錯|谢谢|謝謝|喜欢|喜歡|いいね|ありがとう|좋아|감사)/u,
  // What is drawn over the film, changed for nothing.
  drawn: /\b(caption\w*|subtitle\w*|cards?|button|logo|url|address|link|title|heading|highlight\w*|closing|subtitulo\w*|tarjetas?|boton|direccion|enlace|titulo|cierre|sous-titres?|cartes?|bouton|adresse|titre|untertitel\w*|karten?|knopf|titel|sottotitol\w*|schede?|pulsante|indirizzo|titolo|legendas?|cartao|cartoes|botao|endereco|ondertitel\w*|kaart\w*|knop)\b|字幕|卡片|按钮|按鈕|カード|ボタン|자막|카드|버튼/u,
  // What the finish changes for nothing in a film as it is.
  cut: /\b(colou?rs?|pauses?|silences?|colores|pausas?|silencios?|couleurs?|farben?|pausen?|stille|colori|colore|pausa|cor|cores|kleur\w*|stiltes?)\b|颜色|顏色|色|색/u,
  price: /\b(how much|what (is|are|would be|s) the (price|cost)|what (does|would|will) \w+ cost|cuanto (cuesta|costaria|vale|sale|seria|es)|que precio|combien|quel prix|wie ?viel|was kostet|quanto (costa|costerebbe|custa|custaria|e)|hoeveel|wat kost)\b|多少钱|多少錢|いくら|얼마/u,
};

/**
 * Whether the owner's words may be about the scene itself (what is said, who, where, what is done, how it is filmed), in
 * the languages the chat is written in, so a new filming may be planned; else only the free cut changes.
 *
 * Read part by part: "make the captions bigger and make her smile" asks for both. A part is about the finish only when it
 * names what is drawn over the film or a silence and nothing of the scene; one that names neither ("bigger and brighter")
 * is about what the part before it in the same sentence was. What a film would cost and what they think of it are not
 * orders. Anything else is about the scene: an order of the owner's put back is worse than a scene the brain could have
 * left alone, whose price they see before anything is paid. What the second opinion marks as free ("dinner, free: leave
 * out his last line", agent/tasks/judge-films.md) is done over the film there is, whatever it names.
 */
export function asksReshoot(text) {
  const said = plainly(String(text ?? '').replace(FREE_ASK, ' '));
  const sentences = (said.match(/[^.!?;\n。！？]+[.!?;。！？]*/gu) ?? []).filter((sentence) => /[\p{L}\p{N}]/u.test(sentence));
  return sentences
    .filter((sentence) => !(ABOUT.price.test(sentence) && (/[?？]/.test(sentence) || ABOUT.price.exec(sentence).index < 6)))
    .some((sentence) => {
      let finish = false;
      for (const part of sentence.split(/[,:，、]|\b(?:and|but|y|e|et|und|en|pero|mais|aber|ma|mas|maar)\b/u)) {
        if (!/[\p{L}\p{N}]/u.test(part)) continue;
        if (ABOUT.film.test(part)) return true;
        const drawn = ABOUT.drawn.test(part);
        if (!drawn && ABOUT.scene.test(part)) return true;
        if (drawn || ABOUT.cut.test(part)) finish = true;
        // A question is answered, and what they think of it is heard; neither asks for another scene.
        else if (!finish && !ABOUT.idle.test(part.trim()) && !/[?？]/.test(sentence)) return true;
      }
      return false;
    });
}

/** Whether their words name a page to send people to: an address, or the word for one in the languages of the chat. */
const PAGE = /\w\.[a-z]{2,}(\/|\b)|(^|\s)\/[a-z0-9]|\b(pages?|sites?|web\w*|links?|landing|url|address|paginas?|sitio|enlaces?|direccion|liens?|adresse|\w*seite|sito|indirizzo|endereco|adres)\b|网站|網站|网页|網頁|链接|連結|ページ|サイト|リンク|페이지|사이트|링크/u;
/** An address as two of them are compared: the same page with and without `www`, a last bar or what is counted after it. */
const place = (url) => String(url ?? '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
/** The page of a plan written down as the one the owner asked for, unless it is the business's own (`site`), which every plan has. */
const theirPage = (raw, site) => (safeHttpUrl(raw.landing_url) && place(raw.landing_url) !== place(site) ? { chosen: { landing_url: safeHttpUrl(raw.landing_url), site: hostOf(site) } } : {});

/**
 * What the owner asked for of every ad and not of one scene, of a plan as it is written: `{ page, field, notice }`, the page
 * the ads send to, the colour of the cards and the words “made with AI” on the picture. The last two are in a plan only
 * when somebody asked for them (agent/guides/films.md). A page is in every plan: the one they asked for is written apart,
 * in `chosen`, with the business's `site` of then. Of another site, that page is nobody's wish any more.
 */
export function askedOf(raw, site = null) {
  const { landing_url, site: then } = obj(obj(raw).chosen);
  return { page: then && then === hostOf(site) ? safeHttpUrl(landing_url) : null, field: fieldName(obj(obj(raw).look).field), notice: obj(raw).disclose === true };
}

/**
 * A plan just written from nothing (`next`) with what the owner had asked for in the one before it (`before`), which is
 * otherwise lost without a word. `words`: theirs for this one. A colour or a notice left out goes on; `null` and `false` say
 * they are not wanted any more. So does their page where the usual one is written, unless their words name a page.
 * Answers `{ raw, kept }`, `kept` what had to be put back, in the shape of askedOf.
 */
export function keepAsked(next, before, { words = '', site = null } = {}) {
  const was = askedOf(before, site);
  const { chosen: _, ...raw } = obj(next);
  const kept = {};
  if (was.field && raw.look !== null && !fieldName(obj(raw.look).field)) raw.look = { field: (kept.field = was.field) };
  if (was.notice && typeof raw.disclose !== 'boolean') raw.disclose = kept.notice = true;
  const named = PAGE.test(plainly(words));
  if (was.page && !named && !theirPage(raw, site).chosen) raw.landing_url = kept.page = was.page;
  return { raw: { ...raw, ...(was.page || named ? theirPage(raw, site) : {}) }, kept };
}

/**
 * The same plan after a change (`before` is how it was): the page the owner's own words moved is theirs from now on
 * (`theirs`), and one moved without them goes back to the page they had asked for, if there was one.
 */
export function notePage(next, before, { theirs = false, site = null } = {}) {
  const { chosen: _, ...raw } = obj(next);
  const { page } = askedOf(before, site);
  if (theirs && place(raw.landing_url) !== place(obj(before).landing_url)) return { ...raw, ...theirPage(raw, site) };
  return page ? { ...raw, landing_url: page, chosen: obj(before).chosen } : raw;
}

/**
 * The owner's change to a plan of films from the page, in the same words as any other plan's (creative.mjs editPlan):
 * `hook: { id, off }` or `{ id, remove: true }`, `only: 'id'` and `all: true` for which are in the test, `retake:
 * 'take:<id>'` to film one again and `undo` to take that back, `look`, `disclose` (the AI line on the picture) and
 * `caption`. Anything about the scene itself is asked in the chat. `raw` is the plan as written; answers the new one.
 */
export function editFilms(raw, patch) {
  const next = structuredClone(raw);
  const films = normalizeActed(raw).plan.hooks;
  // Read in the same order as they are written, so the names the page uses are written down with each.
  const written = (Array.isArray(next.hooks) ? next.hooks : []).slice(0, films.length);
  next.hooks = written.flatMap((hook, index) => (hook && typeof hook === 'object' ? [{ ...hook, id: films[index].id }] : []));
  const at = (id) => {
    const index = next.hooks.findIndex((hook) => hook.id === id);
    if (index < 0) throw new UserError('That version is not in the plan any more.');
    return index;
  };
  const left = () => next.hooks.filter((hook) => hook.off !== true).length;
  let changed = false;
  if (patch.hook && typeof patch.hook === 'object') {
    const index = at(patch.hook.id);
    if (patch.hook.remove === true) next.hooks.splice(index, 1);
    else if (patch.hook.off === true) next.hooks[index].off = true;
    else if (patch.hook.off === false) delete next.hooks[index].off;
    else throw new UserError('Ask for that change in the chat: Claude rewrites the scene.');
    if (!left()) throw new UserError('Keep at least one version.');
    changed = true;
  }
  if (typeof patch.only === 'string') {
    at(patch.only);
    for (const hook of next.hooks) if (hook.id === patch.only) delete hook.off;
      else hook.off = true;
    changed = true;
  }
  if (patch.all === true) {
    for (const hook of next.hooks) delete hook.off;
    changed = true;
  }
  for (const [name, step] of [['retake', 1], ['undo', -1]]) {
    if (typeof patch[name] !== 'string') continue;
    if (!patch[name].startsWith('take:')) throw new UserError('There is nothing like that to make again in this ad.');
    const hook = next.hooks[at(patch[name].slice(5))];
    const take = Math.max(0, (Number.isInteger(hook.take) ? hook.take : 0) + step);
    if (take) hook.take = Math.min(take, 99);
    else delete hook.take;
    changed = true;
  }
  if (patch.look && typeof patch.look === 'object') {
    const field = fieldName(patch.look.field);
    if (!field) throw new UserError('That is not a colour OpenAdStudio can use.');
    next.look = { ...obj(next.look), field };
    changed = true;
  }
  if (typeof patch.disclose === 'boolean') {
    if (patch.disclose) next.disclose = true;
    else delete next.disclose;
    changed = true;
  }
  if (typeof patch.caption === 'string') {
    const caption = patch.caption.replace(/\s+/g, ' ').trim();
    if (!caption) throw new UserError('Write the words that go with the video.');
    next.caption = caption.slice(0, 2000);
    changed = true;
  }
  if (!changed) throw new UserError('That cannot be changed here. Ask for it in the chat.');
  return next;
}

// ---------------------------------------------------------------- the checks before paying

/**
 * What would spoil a filming, found in the script and in its sketch before anything is paid: lines that cannot be said
 * in their time, silences nothing fills, a slow start, a product named too late, a face out of the picture.
 * `{ id, level: 'fail' | 'warn', shot, what, fix }`, `shot` the film's id, as check.mjs writes its findings.
 */
export function filmFindings(plan, { product = null } = {}) {
  const out = [];
  for (const hook of plan.hooks.filter((item) => !item.off)) {
    const add = (id, level, what, fix) => out.push({ id, level, shot: hook.id, what, fix });
    hook.lines.forEach((line, index) => {
      const count = syllables(line.say);
      const pace = count / Math.max(0.1, line.to - line.from);
      const usual = round(Math.max(0.5, count / PACE_OF_SPEECH.usual), 1);
      if (pace > PACE_OF_SPEECH.fast) add('line-fast', 'fail', `Line ${index + 1} (“${line.say}”) has ${round(line.to - line.from, 1)} s: nobody says it that fast.`, `Give it about ${usual} s, or say it in fewer words.`);
      else if (pace < PACE_OF_SPEECH.slow && line.to - line.from > 1.2) add('line-slow', 'warn', `Line ${index + 1} (“${line.say}”) has ${round(line.to - line.from, 1)} s: it will drag or leave a silence.`, `Give it about ${usual} s.`);
      const before = hook.lines[index - 1];
      const gap = before ? line.from - before.to : line.from;
      if (gap > 0.7 && !(hook.action ?? []).some((one) => one.to > (before?.to ?? 0) + 0.1 && one.from < line.from - 0.1 && one.from >= (before?.to ?? 0) - 0.6)) add('dead-air', 'warn', `${round(gap, 1)} s with nobody talking and nothing written to happen before line ${index + 1}.`, 'Start the line right after the one before it, or write in "action" what the viewer watches.');
    });
    const first = hook.lines[0];
    if (first && first.from > 0.4) add('late-start', 'fail', `Nobody talks until ${round(first.from, 1)} s: the first second decides whether the viewer stays.`, 'Start the first line at 0.');
    if (first && countWords(first.say) > 13) add('long-opening', 'warn', `The first line has ${countWords(first.say)} words: the point comes too late.`, 'Say what is strange or worth hearing in at most 12 words.');
    const said = hook.lines.reduce((sum, line) => sum + countWords(line.say), 0);
    if (hook.seconds > 24) add('long-film', 'warn', `It runs ${hook.seconds} s: every second is paid twice (the sketch and the film) and most viewers leave before.`, 'Tell it in 15 to 21 seconds.');
    if (said && said / hook.seconds < 1.3) add('few-words', 'warn', `${said} words in ${hook.seconds} s: there is more silence than story.`, 'Make it shorter, or let them say more.');
    if (product) {
      const at = hook.lines.find((line) => product.some((name) => plainOf(line.say).join(' ').includes(plainOf(name).join(' '))));
      if (!at) add('no-product', 'warn', `Nobody says the product's name (${product[0]}).`, 'Let the person who knows it say it once, the way a friend would.');
      else if (at.from > hook.seconds * 0.6) add('late-product', 'warn', `The product is first named at ${round(at.from, 1)} s of ${hook.seconds}.`, 'Name it by the middle: the viewer has to know what this is about.');
    }
    if (!hook.end) add('no-close', 'fail', 'It has no closing card: the viewer is not told what to do.', 'Write "end": a title, what the button says and the address.');
    else if (!hook.end.url && !hook.end.button) add('no-close', 'warn', 'The closing card does not say what to do or where.', 'Write "button" and "url" in "end".');
    const theirs = hook.lines[cardsLine(hook)];
    if (theirs) {
      const { items } = hook.cards;
      const places = items.map((item) => wordsAt(theirs.say, item.on));
      const after = wordsIn(theirs.say).length - Math.max(...places.map((place) => place?.to ?? 0));
      const next = hook.lines[hook.lines.indexOf(theirs) + 1]?.from ?? hook.seconds;
      if (places.includes(null)) add('cards-apart', 'warn', `The cards come in on words of “${theirs.say}”, and one of them waits for a word of another line: it is left out.`, 'Name them all in one line.');
      if (theirs.to - theirs.from < 0.5 * items.length) add('cards-fast', 'warn', `${items.length} cards in the ${round(theirs.to - theirs.from, 1)} s of “${theirs.say}”: nobody can read them.`, 'Give the line about half a second a card, or fewer cards.');
      if (after < 2 && next - theirs.to < 0.5) add('cards-late', 'warn', `The last card comes in on the end of “${theirs.say}” and somebody talks at once: there is no time to read it.`, 'Say two or three words more after it, or leave 0.6 s before the next line.');
    }
    if (hook.stage) for (const fault of stageFaults(hook.stage, hook.lines.filter((line) => !hook.people.find((person) => person.id === line.who)?.unseen), hook.seconds)) out.push({ id: `sketch-${fault.code}`, level: fault.soft ? 'warn' : 'fail', shot: hook.id, at: fault.at, what: fault.text, fix: 'Fix it in "stage" and look at the pictures again.' });
  }
  return out;
}
