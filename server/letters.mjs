/**
 * The letters our own font does not have. Montserrat, which comes with OpenAdStudio, draws Latin and Cyrillic. Any other
 * alphabet is drawn with a font of the computer that cuts the video, and which one that is changes from one computer to
 * the next. So a line in Japanese, Arabic or Hindi is not measured by a table of ours: its words are drawn once by the
 * same ffmpeg that will draw the captions, and what they take is what they take (shoot.mjs lettersHere). Before there is
 * a computer to ask, when a plan is checked before anything is paid, `each` below stands in for it.
 *
 * Pure, and it imports nothing: script.mjs and finish.mjs both stand on it.
 */

/** A letter, a mark on one or a figure of an alphabet our font does not have; the wide Latin letters and figures of Japanese (“ＳＮＳ”) are of theirs. */
const THEIRS = /[[\p{L}\p{M}\p{Nd}]--[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Common}\p{Script=Inherited}]]|[\u0660-\u0669\uff10-\uff5a]/v;
/** A letter of ours, whatever it carries. */
const OURS = /[[\p{Script=Latin}\p{Script=Cyrillic}]--[\uff21-\uff5a]]/v;
/** What goes with whatever is before it: spaces, figures, the marks on a letter, and the stops of our own font. */
const EITHER = /[\p{Script=Inherited}\s!-@\[-`{-~\u00a1-\u00bf\u00d7\u00f7\u2010-\u2027\u2030-\u203a\u20a1-\u20bf]/u;
/** The font every other alphabet is asked of: the computer has it, or gives what it has in its place, letter by letter. */
export const THEIR_FONT = 'Arial';

/** Whether a text has letters that our font cannot draw. */
export const borrows = (text) => THEIRS.test(String(text ?? ''));
/** Whether something written anywhere in `value` is not in Latin letters: how those are set can change with no other film being due again (script.mjs filmKey). */
export const needsLetters = (value) => /[\p{L}--[\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]]|[\uff10-\uff5a]/v.test(JSON.stringify(value) ?? '');
/** Whether it is read from right to left. */
export const rightToLeft = (text) => /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u.test(String(text ?? ''));

/** The signs of Chinese, Japanese and Korean, each as wide as it is tall, their stops and quotes too. */
const SIGN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\u3000-\u303f\uff01-\uff60]/u;
/** How wide a sign is set, in em of our font: whatever font has it, large or small, it is brought to this. */
export const SIGN_WIDE = 1.1;
/**
 * How large each alphabet is set beside ours (`size`, of the size our own letters have there) and about how wide one of
 * its letters then is (`each`, in em of ours), chosen by eye on 23 Dec 2026 beside a name written in Montserrat.
 */
const SET = [
  [/\p{Script=Arabic}/u, { size: 0.9, each: 0.5 }],
  [/\p{Script=Hebrew}/u, { size: 0.8, each: 0.6 }],
  [/\p{Script=Greek}/u, { size: 0.75, each: 0.65 }],
  [/\p{Script=Devanagari}/u, { size: 0.95, each: 0.78 }],
  [/\p{Script=Thai}/u, { size: 0.78, each: 0.64 }],
  [/\p{Script=Georgian}/u, { size: 0.8, each: 0.76 }],
  [/\p{Script=Armenian}/u, { size: 0.8, each: 0.65 }],
  [/\p{Script=Bengali}/u, { size: 0.9, each: 0.87 }],
  [/\p{Script=Tamil}/u, { size: 0.95, each: 0.95 }],
  [/\p{Script=Khmer}/u, { size: 0.65, each: 0.7 }],
];
const REST = { size: 0.85, each: 0.8 };
/** A space of theirs, in em of ours at the size of ours. */
const SPACE = 0.39;
const setAs = (text) => SET.find(([of]) => of.test(text))?.[1] ?? REST;

/** A text in the stretches that are drawn with our font and with theirs, in the order it is written: `[{ text, ours }]`. */
export function runsOf(text) {
  const runs = [];
  let held = '';
  for (const char of String(text ?? '')) {
    const last = runs.at(-1);
    if (EITHER.test(char)) {
      // A figure or a quote before the first letter goes with what comes after it.
      if (last) last.text += char;
      else held += char;
      continue;
    }
    const ours = OURS.test(char);
    if (last?.ours === ours) last.text += char;
    else runs.push({ text: held + char, ours });
    held = '';
  }
  return runs.length ? runs : [{ text: held, ours: true }];
}

// ---------------------------------------------------------------- words

/** Alphabets that leave no space between two words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
export const unspaced = (text) => UNSPACED.test(String(text ?? ''));
/** Little words and endings of Japanese: a line never starts with one. */
export const TRAILS = /^\p{Script=Hiragana}{1,3}[\p{P}\p{S}]*$/u;
const splitters = {};
const split = (text, granularity) => [...(splitters[granularity] ??= new Intl.Segmenter('en', { granularity })).segment(text)];
/** What the eye takes for one letter: a sign, or a letter with everything it carries. Never cut inside. */
export const lettersIn = (text) => split(String(text ?? ''), 'grapheme').map((part) => part.segment);
const firstOf = (text) => lettersIn(text.slice(0, 24))[0];

/**
 * The words of a text: `[{ text, glued }]`, `glued` when nothing separates one from the word before it. Where the
 * alphabet has no spaces ("今日は電話が") they are told apart by a dictionary, so that a caption breaks between two
 * words, each lights up by itself and each has its own moment in the sound. Anywhere else they are what the spaces say.
 */
export function wordsIn(text) {
  return String(text ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((whole) => {
      if (!unspaced(whole)) return [{ text: whole }];
      const words = [];
      let opened = '';
      // Each alphabet by itself: a name in ours written against Thai or Khmer is one word with it for the dictionary.
      for (const { segment, isWordLike } of runsOf(whole).flatMap((run) => split(run.text, 'word'))) {
        if (isWordLike) {
          words.push({ text: opened + segment, ...(words.length ? { glued: true } : {}) });
          opened = '';
        } else if (!words.length || /^[\p{Ps}\p{Pi}]$/u.test(segment)) opened += segment; // a quote that opens goes with the word after it
        else words.at(-1).text += segment; // and a stop with the one before
      }
      if (!words.length) return [{ text: whole }];
      words.at(-1).text += opened;
      return words;
    });
}

/** How many words a text has, the little endings of Japanese apart: about as many as it would have in English. */
export const countWords = (text) => wordsIn(text).filter((word) => !(word.glued && TRAILS.test(word.text))).length;

/** Words put together again as they are written: with a space between two, or none where the alphabet has none. */
export const lineOf = (list) => list.reduce((line, word, at) => `${line}${at && !word.glued ? ' ' : ''}${word.text ?? word}`, '');

// ---------------------------------------------------------------- how wide they are

/** What has to be measured to know how wide these texts are: their words of other alphabets, once each, and a space. */
export function toMeasure(texts) {
  const units = new Set();
  for (const text of texts) if (borrows(text)) for (const run of runsOf(text)) if (!run.ours) for (const word of wordsIn(run.text)) units.add(word.text);
  return units.size ? [' ', ...units] : [];
}

/**
 * What was measured, ready to be asked. `measured` is `[{ text, wide, above, below, base }]`, all in em of ours, drawn
 * at the size our letters have there: how far a word goes, how high and how low its ink reaches from the line it stands
 * on, and how far under the top of the row its font puts that line.
 */
export function lettersFrom(measured) {
  // Fonts draw a sign larger or smaller for the same size: a third more in one of Apple's than in one of Google's.
  const signs = measured.map((one) => ({ wide: one.wide, letters: lettersIn(one.text) })).filter((one) => one.letters.length && one.letters.every((letter) => SIGN.test(letter)));
  const letters = {
    wide: new Map(measured.map((one) => [one.text, one.wide])),
    longest: Math.max(1, ...measured.map((one) => one.text.length)),
    sign: signs.length ? Math.max(...signs.map((one) => one.wide / one.letters.length)) : null,
    above: 0,
    below: 0,
    base: 0,
  };
  for (const one of measured.filter((other) => other.text.trim())) {
    const size = sizeOf(one.text, letters);
    for (const side of ['above', 'below', 'base']) letters[side] = Math.max(letters[side], one[side] * size);
  }
  return letters;
}

/** How large a stretch of theirs is set, of the size our letters have there. */
export const sizeOf = (text, letters = null) => (SIGN.test(text) ? (letters?.sign ? SIGN_WIDE / letters.sign : 1) : setAs(text).size);

/** How wide a stretch of theirs is, in em of ours, at the size it is set: from what was measured of it, and by eye where nothing was. */
export function wideOf(text, letters = null) {
  const size = sizeOf(text, letters);
  let sum = 0;
  let left = text;
  while (left) {
    let unit = null;
    // The longest stretch that was measured, so a word is taken whole and never by the letters another one starts with.
    if (letters) for (let long = Math.min(letters.longest, left.length); long > 0 && !unit; long -= 1) if (letters.wide.has(left.slice(0, long))) unit = left.slice(0, long);
    if (unit) sum += letters.wide.get(unit) * size;
    else {
      unit = firstOf(left);
      sum += /^\s/.test(unit) ? SPACE * size : SIGN.test(unit) ? SIGN_WIDE : /[\p{L}\p{N}]/u.test(unit) ? setAs(unit).each : 0.45;
    }
    left = left.slice(unit.length);
  }
  return sum;
}
