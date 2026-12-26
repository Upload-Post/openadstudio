import { assColour, assTime, CANVAS, contrastOf, FIELDS, FONT, hexOf, hslOf, LOOK, OWN_FIELD, px, roundedPath, SAFE, textWidth as latinWidth, TYPE } from './creative.mjs';
import { borrows, lettersIn, lineOf, rightToLeft, runsOf, sizeOf, THEIR_FONT, toMeasure, TRAILS, unspaced, wideOf, wordsIn } from './letters.mjs';
import { cardsLine, plainOf, syllables, wordsAt } from './script.mjs';
import { cameraWork } from './stage.mjs';

/**
 * The finish of a filmed scene, all of it free: which silences go, the words over the picture, the product's cards as
 * they are named, the closing card and the sound. The look is the one of the films made by hand before this existed.
 *
 * Pure: it is given what was heard and how loud it was, and answers what to cut, what to draw (an ASS script) and what
 * to mix (samples in, samples out). shoot.mjs runs ffmpeg with it.
 */

/**
 * Sizes are px of the canvas, times seconds. `pause`: the silence kept between two lines; `worth`: a silence only this
 * much longer is left alone; `written`: a gap this long in the script is meant, so it stays; `tail`: what is kept after
 * the last word, where the last picture lands; `zoom`: how much closer the picture is after a silence taken out of one
 * shot, so the join reads as a cut; `join`: the fade of the sound at each join; `caption.word`: how small a single word
 * too long for its row may get, and `caption.packed` how many words go on a page where the alphabet has no spaces and
 * most of them are one or two signs; `cards`: the plain ones, drawn when the page cannot be (cards.mjs); `glass`: how
 * blurred and how much richer in colour the film is behind the glass of that page.
 */
export const FINISH = {
  pause: 0.3,
  worth: 0.12,
  written: 0.5,
  slack: 0.5,
  tail: 1.6,
  zoom: 1.06,
  join: 0.012,
  closing: 2,
  plate: '#101217',
  plateAlpha: 0x25,
  lit: '#FFDE83',
  // Whoever is not the first to talk has their words in a colour of their own.
  voices: ['#FFDE83', '#97EAFF', '#B7F5C3', '#FFC2D6', '#E3D1FF'],
  // `opening`: the first line, whole on the first frame in two rows (three when it is long), its top never higher than `top`.
  caption: { em: 66, least: 60, word: 44, y: 1263, width: 770, padX: 35, height: 104, radius: 24, pitch: 84, words: 5, packed: 9, lead: 0.04, hold: 0.22, brief: 0.4, opening: { least: 54, width: 780, top: 1150 } },
  cards: { y: 1143, width: 834, header: { height: 90, radius: 36, em: 43, logo: 66 }, chip: { width: 410, height: 129, radius: 36, gap: 14, em: 42, line: 32, pad: 30, tick: 24 }, below: 123, row: 141, rest: 1, read: 1.2, after: 0.8, step: 0.18, turn: 0.4, enter: 0.2, leave: 0.18, rise: 27 },
  glass: { blur: 26, rich: 1.35 },
  end: { logo: 128, name: { em: 70, y: 502 }, title: { em: 150, least: 76, width: 836, y: 774, pitch: 1.16 }, button: { em: 54, least: 38, height: 126, pad: 62, width: 836 }, url: { em: 52, least: 34 }, enter: 0.25 },
  /** The quieter voice comes up to the other one by this much at most, in dB. */
  even: 4,
};

const FPS = CANVAS.fps;
const CX = (SAFE.left + SAFE.right) / 2;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const round = (value, digits = 3) => Math.round(value * 10 ** digits) / 10 ** digits;
const frames = (seconds) => Math.round(seconds * FPS);

// ---------------------------------------------------------------- how wide a line is

/** Advance widths of Montserrat (thousandths of an em) for the Cyrillic letters from U+0400 to U+045F, read from the two font files as creative.mjs WIDTHS. */
const CYRILLIC = {
  heavy: '675 675 858 602 719 662 345 339 584 1184 1166 865 750 820 743 809 824 741 744 602 847 675 1109 662 820 820 750 803 963 816 839 807 730 731 655 743 965 755 849 737 1099 1135 855 1049 726 718 1123 736 612 679 626 528 723 649 950 572 719 719 667 680 825 702 662 689 698 605 558 640 874 624 712 647 987 987 705 889 621 600 918 638 649 649 691 528 601 558 318 313 319 983 983 691 667 719 640 669',
  medium: '670 670 841 585 711 645 326 319 554 1186 1176 849 722 822 706 807 777 735 746 585 816 670 1052 643 822 822 722 795 963 818 845 817 719 721 620 706 937 692 834 722 1097 1125 836 1010 717 710 1106 732 597 667 619 501 682 637 879 553 702 702 618 652 806 687 646 681 691 581 514 591 827 564 697 621 955 955 660 832 589 581 889 619 637 637 680 501 584 544 294 289 295 948 962 679 618 702 591 653',
};
const CYRILLIC_WIDE = Object.fromEntries(Object.entries(CYRILLIC).map(([weight, list]) => [weight, list.split(' ').map(Number)]));
/** What creative.mjs textWidth takes a letter it has no width of for. */
const UNKNOWN = 760;

/** The width of a line in our own font, in px of the canvas. */
function ourWidth(text, em, { weight = 'heavy', track = null } = {}) {
  let more = 0;
  for (const [letter] of text.matchAll(/[\u0400-\u045f]/g)) more += (CYRILLIC_WIDE[weight] ?? CYRILLIC_WIDE.heavy)[letter.charCodeAt(0) - 0x400] - UNKNOWN;
  return latinWidth(text, em, { weight, track }) + (more * em) / 1000;
}

/**
 * The width of a line as it is drawn, in px of the canvas: what our font has by its table, and the words of any other
 * alphabet by what was measured of them on this computer (`letters`, letters.mjs lettersFrom), or about it without that.
 */
export function textWidth(text, em, { weight = 'heavy', track = null, letters = null } = {}) {
  const line = String(text ?? '');
  if (!borrows(line)) return ourWidth(line, em, { weight, track });
  const tight = rightToLeft(line) ? 0 : track;
  return runsOf(line).reduce((sum, run) => sum + (run.ours ? ourWidth(run.text, em, { weight, track: tight }) : wideOf(run.text, letters) * em), 0);
}

// ---------------------------------------------------------------- what was heard

/**
 * The words of the script laid over the words heard in the take, letter by letter, so a name heard as two words or a
 * number written with digits costs nothing: `[{ line, text, from, to, found }]`. `found` is the share of the word that
 * was heard as written; a word with less than half has no time of its own yet (null).
 */
export function alignWords(lines, heard) {
  const list = [];
  const script = [];
  lines.forEach((line, at) =>
    wordsIn(line.say).forEach(({ text, glued }) => {
      const plain = plainOf(text).join('');
      [...plain].forEach((char, index) => script.push({ char, word: list.length, index }));
      list.push({ line: at, text, ...(glued ? { glued } : {}), letters: [...plain].length, from: null, to: null, found: 0 });
    })
  );
  const sound = [];
  for (const one of heard ?? []) {
    const letters = [...plainOf(one.text).join('')];
    const each = (one.to - one.from) / Math.max(1, letters.length);
    letters.forEach((char, index) => sound.push({ char, from: one.from + index * each, to: one.from + (index + 1) * each }));
  }
  const n = script.length;
  const m = sound.length;
  if (!n || !m) return list;
  const width = m + 1;
  const back = new Uint8Array((n + 1) * width);
  let before = new Int32Array(width);
  let now = new Int32Array(width);
  for (let j = 1; j <= m; j += 1) {
    before[j] = -j;
    back[j] = 2;
  }
  for (let i = 1; i <= n; i += 1) {
    now[0] = -i;
    back[i * width] = 1;
    for (let j = 1; j <= m; j += 1) {
      const same = before[j - 1] + (script[i - 1].char === sound[j - 1].char ? 3 : -2);
      const up = before[j] - 1;
      const left = now[j - 1] - 1;
      const best = Math.max(same, up, left);
      now[j] = best;
      back[i * width + j] = best === same ? 0 : best === up ? 1 : 2;
    }
    [before, now] = [now, before];
  }
  const hits = list.map(() => []);
  for (let i = n, j = m; i > 0 || j > 0; ) {
    const way = back[i * width + j];
    if (way === 0) {
      if (script[i - 1].char === sound[j - 1].char) hits[script[i - 1].word].unshift({ index: script[i - 1].index, ...sound[j - 1] });
      i -= 1;
      j -= 1;
    } else if (way === 1) i -= 1;
    else j -= 1;
  }
  list.forEach((word, at) => {
    const mine = hits[at];
    word.found = word.letters ? mine.length / word.letters : 0;
    if (!mine.length || word.found < 0.5) return;
    const each = (mine.at(-1).to - mine[0].from) / Math.max(1, mine.at(-1).index - mine[0].index + 1);
    word.from = mine[0].from - mine[0].index * each;
    word.to = mine.at(-1).to + (word.letters - 1 - mine.at(-1).index) * each;
  });
  return list;
}

/** How loud a take is, read from its levels (dB, one every `hop` seconds): its quiet, its speech, and the gate between them. Null when they cannot be told apart. */
export function gateOf(levels) {
  const sorted = Array.from(levels ?? []).filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length < 20) return null;
  const quiet = sorted[Math.floor(sorted.length * 0.1)];
  const loud = sorted[Math.floor(sorted.length * 0.9)];
  return loud - quiet < 8 ? null : { quiet, loud, gate: quiet + (loud - quiet) * 0.4 };
}

/**
 * What a reading of the words on the sound costs, for each hundredth of a second of it: a voice nobody's word explains,
 * inside a line and between two (a laugh, a breath); the voice missing in a word past what its syllables have of
 * silence; a silence where nothing is written, and at a comma; and two lines with less than `gap` seconds between them.
 */
const FIT = { inside: 0.4, between: 0.1, thin: 0.2, firm: 0.45, still: 0.1, stop: 0.02, pause: 1.5, gap: 0.12, heard: 0.27, off: 0.4, spread: 0.45, longest: 1.3, shortest: 0.05, bare: 8 };

/**
 * The words heard (alignWords), each at the moment its sound is in the take. A transcription often knows only whole
 * seconds and shares them out among the words: in the canoe of 22 Dec 2026 a line was heard 0.65 s before it was said,
 * so its caption came on the wrong face and the silence before it stayed. Here the words are laid over how loud the
 * take is: each as long as its syllables take, on voice, with the silences where the script has a stop or a line ends,
 * and not far from where it was heard. The cheapest such reading is the answer.
 */
export function wordsOnSound(list, levels, hop, { loud, gate }) {
  const said = list.filter((word) => list.some((one) => one.line === word.line && one.from !== null));
  // "Upload-Post" and "ChatGPT" are two words to the ear.
  const parts = said.flatMap((word) => {
    const split = word.text.split(/(?<=\p{Ll})(?=\p{Lu})|(?<=[\p{L}\p{N}])[-–—/](?=[\p{L}\p{N}])/u);
    return split.map((text, index) => ({ word, text, from: index ? null : word.from, end: index === split.length - 1 }));
  });
  if (!parts.length) return list;
  // A voice after a line is a laugh or a breath, unless a line nobody heard belongs there: then it is that line's.
  const beside = (one, next) => (next - one > 1 ? 0 : FIT.between);
  parts.forEach((part, at) => {
    const next = parts[at + 1]?.word.line ?? list.at(-1).line + 1;
    part.last = part.word.line !== next;
    part.stop = part.end && /[.,!?;:…。、！？]["”’)]*$/.test(part.text);
    part.beside = beside(part.word.line, next);
  });
  const n = levels.length;
  const voice = Float64Array.from(levels, (level) => clamp((level - gate) / (loud - gate), 0, 1));
  // Sums of the voice and of its lack up to each step, so a stretch costs one subtraction.
  const noise = new Float64Array(n + 1);
  const lack = new Float64Array(n + 1);
  for (let t = 0; t < n; t += 1) {
    noise[t + 1] = noise[t] + voice[t];
    lack[t + 1] = lack[t] + Math.max(0, 1 - voice[t] / FIT.firm);
  }
  const [shortest, longest, gap] = [FIT.shortest, FIT.longest, FIT.gap].map((seconds) => Math.round(seconds / hop));
  // `before[t]`: the least all the words so far cost when the last of them has ended by the step `t`.
  let before = Float64Array.from({ length: n + 1 }, (_, t) => beside(-1, parts[0].word.line) * noise[t]);
  const back = parts.map((part, at) => {
    const count = Math.max(1, syllables(part.text));
    const usual = (0.05 + 0.165 * count + (part.stop ? 0.07 : 0)) / hop;
    const long = Float64Array.from({ length: longest + 1 }, (_, d) => (d ? 0.8 * (Math.log(d / usual) / FIT.spread) ** 2 : Infinity));
    const previous = parts[at - 1];
    const edge = !previous ? 0 : previous.last ? 3 : previous.stop ? 1.5 : 0.6;
    const start = Float64Array.from(before, (cost, t) => {
      let least = cost;
      if (previous?.last) {
        least += FIT.pause;
        for (let g = 1; g <= gap && g <= t; g += 1) least = Math.min(least, before[t - g] + previous.beside * (noise[t] - noise[t - g]) + FIT.pause * (1 - g / gap));
      }
      return least + edge * (t < n ? voice[t] : 1) + (part.from === null ? 0 : FIT.heard * Math.min(4, ((t * hop - part.from) / FIT.off) ** 2));
    });
    const lengths = new Uint16Array(n + 1);
    const ends = new Uint32Array(n + 1);
    const now = new Float64Array(n + 1).fill(Infinity);
    for (let t = 1; t <= n; t += 1) {
      let best = Infinity;
      for (let d = shortest; d <= longest && d <= t; d += 1) {
        const none = lack[t] - lack[t - d];
        // Half a word without a voice is a stop inside it; more than that is no word.
        const cost = start[t - d] + long[d] + FIT.thin * Math.max(0, none - 3 - 3 * count) + FIT.bare * Math.max(0, none / d - 0.5);
        if (cost < best) [best, lengths[t]] = [cost, d];
      }
      const waited = now[t - 1] + (part.last ? part.beside : FIT.inside) * voice[t - 1] + (part.last ? 0 : part.stop ? FIT.stop : FIT.still);
      if (best <= waited) [now[t], ends[t]] = [best, t];
      else [now[t], ends[t]] = [waited, ends[t - 1]];
    }
    before = now;
    return { lengths, ends };
  });
  if (!Number.isFinite(before[n])) return list;
  let t = n;
  for (let at = parts.length - 1; at >= 0; at -= 1) {
    const end = back[at].ends[t];
    t = end - back[at].lengths[end];
    Object.assign(parts[at], { starts: t * hop, stops: end * hop });
  }
  return list.map((word) => {
    const mine = parts.filter((part) => part.word === word);
    return word.from === null || !mine.length ? word : { ...word, from: mine[0].starts, to: mine.at(-1).stops };
  });
}

/** The longest stretch under the gate inside `[from, to]`, at least `least` long: `{ from, to }`, or null. */
function quietIn(levels, hop, gate, from, to, least) {
  let best = null;
  let start = null;
  const last = Math.min(levels.length, Math.ceil(to / hop));
  for (let at = Math.max(0, Math.floor(from / hop)); at <= last; at += 1) {
    const quiet = at < last && levels[at] <= gate;
    if (quiet && start === null) start = at;
    if (!quiet && start !== null) {
      if ((at - start) * hop >= least && (!best || at - start > best.to - best.from)) best = { from: start, to: at };
      start = null;
    }
  }
  return best && { from: best.from * hop, to: best.to * hop };
}

/**
 * When each line is said in the take, and each of its words: `[{ line, from, to, words: [{ text, from, to }], match,
 * heard }]`. `heard` are the words a transcription found with their times, `levels` how loud the take is every `hop`
 * seconds; without either, the script's own times stand. `match` is the share of the line heard as written (null
 * without a transcription).
 */
export function hearLines(hook, { heard = null, levels = null, hop = 0.01, seconds = hook.seconds } = {}) {
  const lines = hook.lines;
  const gate = levels ? gateOf(levels) : null;
  const all = gate ? wordsOnSound(alignWords(lines, heard), levels, hop, gate) : alignWords(lines, heard);
  const said = lines.map((line, at) => {
    const mine = all.filter((word) => word.line === at);
    const letters = mine.reduce((sum, word) => sum + word.letters, 0);
    return { line: at, words: mine, match: heard?.length ? (letters ? mine.reduce((sum, word) => sum + word.found * word.letters, 0) / letters : 1) : null };
  });
  // Where each line starts and ends, from its first and last words heard; a line nobody heard keeps its place in the script.
  said.forEach((one) => {
    const known = one.words.filter((word) => word.from !== null);
    const { from, to } = lines[one.line];
    if (!known.length) {
      one.from = from;
      one.to = to;
      return;
    }
    const lead = one.words.slice(0, one.words.indexOf(known[0])).map((word) => word.text).join(' ');
    const rest = one.words.slice(one.words.indexOf(known.at(-1)) + 1).map((word) => word.text).join(' ');
    one.from = known[0].from - syllables(lead) / 5.2;
    one.to = known.at(-1).to + syllables(rest) / 5.2;
  });
  said.forEach((one, at) => {
    const before = said[at - 1];
    one.from = clamp(one.from, before ? before.from + 0.1 : 0, seconds);
    if (before && one.from < before.to) {
      const middle = one.words.some((word) => word.from !== null) || !before.words.some((word) => word.from !== null) ? one.from : before.to;
      before.to = middle;
      one.from = middle;
    }
    one.to = clamp(one.to, one.from + 0.1, seconds);
  });
  // A transcription stretches the last word of a line over the silence after it: the sound says where the voice stops.
  if (gate) {
    said.forEach((one, at) => {
      const next = said[at + 1];
      const opening = one.words.find((word) => word.from !== null);
      if (at === 0) {
        const quiet = quietIn(levels, hop, gate.gate, 0, Math.min(seconds, (opening?.to ?? one.from + 0.4) - 0.02), 0.08);
        if (quiet && quiet.from < 0.05) one.from = Math.max(one.from - 0.3, quiet.to);
        else if (one.from < 0.35) one.from = 0;
      }
      const last = one.words.findLast((word) => word.from !== null);
      const start = Math.min(one.to, (last ? (last.from + last.to) / 2 : one.to) - 0.02);
      if (next) {
        const other = next.words.find((word) => word.from !== null);
        const quiet = quietIn(levels, hop, gate.gate, Math.max(one.from + 0.1, start - 0.1), Math.max(next.from + 0.05, other ? (other.from + other.to) / 2 : next.from + 0.1), 0.09);
        if (quiet) {
          one.to = quiet.from;
          next.from = quiet.to;
        }
      } else {
        const quiet = quietIn(levels, hop, gate.gate, Math.max(one.from + 0.1, start - 0.05), Math.min(seconds, one.to + 0.5), 0.12);
        if (quiet) one.to = Math.max(one.from + 0.1, quiet.from);
      }
    });
  }
  // Every word gets a time inside its line: its own when it was heard, else its share of the gap between its neighbours.
  for (const one of said) {
    const list = one.words;
    for (const word of list) {
      if (word.from === null) continue;
      word.from = clamp(word.from, one.from, one.to);
      word.to = clamp(word.to, word.from, one.to);
    }
    for (let at = 0; at < list.length; at += 1) {
      if (list[at].from !== null) continue;
      let end = at;
      while (end < list.length && list[end].from === null) end += 1;
      const from = at ? list[at - 1].to : one.from;
      const to = Math.max(from, end < list.length ? list[end].from : one.to);
      const weights = list.slice(at, end).map((word) => Math.max(1, syllables(word.text)));
      const total = weights.reduce((sum, weight) => sum + weight, 0);
      let t = from;
      weights.forEach((weight, index) => {
        list[at + index].from = t;
        t += ((to - from) * weight) / total;
        list[at + index].to = t;
      });
      at = end - 1;
    }
    // Each word runs until the next one starts, so the words on screen never blink inside a line.
    list.forEach((word, at) => {
      word.from = Math.max(word.from, at ? list[at - 1].from : one.from);
      word.to = at + 1 < list.length ? Math.max(word.from, list[at + 1].from) : one.to;
    });
    one.words = list.map(({ text, glued, from, to }) => ({ text, ...(glued ? { glued } : {}), from: round(from), to: round(to) }));
    one.from = round(one.from);
    one.to = round(one.to);
    one.match = one.match === null ? null : round(one.match, 2);
    one.heard = heard?.length ? heard.filter((word) => (word.from + word.to) / 2 >= one.from - 0.05 && (word.from + word.to) / 2 <= one.to + 0.35).map((word) => word.text).join(' ') : null;
  }
  return said;
}

// ---------------------------------------------------------------- the cut

/**
 * The stretches of the take that are kept, in frames of 24 a second: `[{ from, to, at, zoom }]`, `at` the frame each
 * one starts on in the finished film. Silences longer than `edit.pause` go unless the script meant them, the wait
 * before the first word goes, and what follows the last word is held for `edit.tail` seconds.
 */
export function piecesOf(hook, said, { seconds = hook.seconds } = {}) {
  const edit = hook.edit ?? {};
  const pause = edit.pause ?? FINISH.pause;
  const keep = [];
  const first = said[0];
  const last = said.at(-1);
  let from = first && first.from > 0.16 ? first.from - 0.08 : 0;
  // What the take has of silence after the cards' line is the last card's time to be read.
  const named = cardsLine(hook);
  for (let at = 1; at < said.length; at += 1) {
    const gap = said[at].from - said[at - 1].to;
    const written = hook.lines[at].from - hook.lines[at - 1].to;
    // A gap the script asks for is where something is done with nobody talking: it stays, with room for a slow hand.
    const most = written >= FINISH.written ? written + FINISH.slack : at - 1 === named ? Math.max(pause, FINISH.cards.after) : pause;
    if (gap - most <= FINISH.worth) continue;
    keep.push([from, said[at - 1].to + most * 0.45]);
    from = said[at].from - most * 0.55;
  }
  keep.push([from, last ? Math.min(seconds, last.to + (edit.tail ?? FINISH.tail)) : seconds]);
  // What the owner or the brain left out by hand, in seconds of the take.
  let pieces = keep;
  for (const [a, b] of edit.cuts ?? []) pieces = pieces.flatMap(([start, end]) => (b <= start || a >= end ? [[start, end]] : [[start, Math.min(end, a)], [Math.max(start, b), end]].filter(([one, other]) => other - one > 0.01)));
  // Cuts that leave nothing to watch are not made: a video has a picture.
  if (!pieces.some(([start, end]) => Math.min(frames(end), frames(seconds)) - frames(start) >= 3)) pieces = keep;
  const cuts = cameraWork(hook.stage, hook.seconds).filter((shot) => shot.cut).map((shot) => shot.at);
  const out = [];
  let at = 0;
  let close = false;
  for (const [start, end] of pieces) {
    const piece = { from: frames(start), to: Math.min(frames(end), frames(seconds)) };
    if (piece.to - piece.from < 3) continue;
    const before = out.at(-1);
    if (before) {
      // The camera changes shot inside what was taken out: the join is a cut already.
      const cut = cuts.some((one) => frames(one) >= before.to - 3 && frames(one) <= piece.from + 3);
      close = cut || edit.zoom === false ? false : !close;
    }
    out.push({ ...piece, at, zoom: close ? FINISH.zoom : 1 });
    at += piece.to - piece.from;
  }
  return out;
}

/** The moment of the finished film (seconds) a moment of the take falls on; one that was taken out falls on the join. */
export function outAt(pieces, t) {
  const frame = t * FPS;
  for (const piece of pieces) {
    if (frame < piece.from) return piece.at / FPS;
    if (frame < piece.to) return (piece.at + frame - piece.from) / FPS;
  }
  const last = pieces.at(-1);
  return last ? (last.at + last.to - last.from) / FPS : 0;
}

// ---------------------------------------------------------------- the words over the picture

const JOINED = /^(?:a|an|the|to|of|in|on|at|my|your|his|her|our|their|and|or|for|with|from|i|el|la|los|las|un|una|de|del|al|en|mi|tu|su|y|o|con|por|para|le|les|des|du|et|mon|ma|der|die|das|und|mit|il|lo|e|di|da|o|os|as)$/i;
/** Small words a phrase starts with: a page breaks well before them. */
const STARTS = /^(?:with|without|to|for|from|in|on|at|and|or|of|about|than|because|con|sin|por|para|y|o|que|de|del|en|avec|sans|pour|et|dans|mit|ohne|und|oder|von|per|e|di|com|sem)$/i;
/** Where a sentence stops, in the alphabets that have stops of their own too. */
const STOPS = /[.!?…,:;。、！？،؟؛।]["”’)」』]?$/;
const textOf = (word) => word.text ?? word;
/** A word that is an ending of the one before it, where words are not kept apart: "が", "ます". */
const trails = (word) => word.glued === true && TRAILS.test(word.text);

/** The words of a line (`{ text, glued }`, letters.mjs wordsIn, or only their texts) in pages that fit one row at the caption's size, broken where the phrase breathes: `[[from, to)]`. */
export function captionPages(texts, { em = FINISH.caption.em, width = FINISH.caption.width, most = texts.some((word) => word.glued) ? FINISH.caption.packed : FINISH.caption.words, letters = null } = {}) {
  const n = texts.length;
  const best = Array(n + 1).fill(Infinity);
  const next = Array(n + 1).fill(n);
  best[n] = 0;
  for (let from = n - 1; from >= 0; from -= 1) {
    for (let to = from + 1; to <= Math.min(n, from + most); to += 1) {
      const wide = textWidth(lineOf(texts.slice(from, to)), em, { letters });
      if (wide > width && to > from + 1) break;
      const empty = Math.max(0, 1 - wide / width);
      let cost = 1 + empty * empty * 1.2 + best[to];
      if (to < n) {
        if (STOPS.test(textOf(texts[to - 1]))) cost -= 0.45;
        else if (trails(texts[to]) || JOINED.test(textOf(texts[to - 1]).replace(/[^\p{L}]/gu, ''))) cost += 0.5;
        // A phrase starts well on its small word: "with all that", "to Upload-Post".
        else if (STARTS.test(textOf(texts[to]).replace(/[^\p{L}]/gu, ''))) cost -= 0.35;
      }
      if (to - from === 1 && n > 1) cost += 0.5;
      if (cost < best[from]) {
        best[from] = cost;
        next[from] = to;
      }
    }
  }
  const pages = [];
  for (let at = 0; at < n; at = next[at]) pages.push([at, next[at]]);
  return pages;
}

/**
 * Pages said so fast that nobody reads them ("She must've", "commented": a quarter of a second each) go together with the
 * one beside them, in the smallest letters a caption may have, when both fit the opening's row. `lasts` tells the seconds
 * a page is on the screen; NaN keeps it apart.
 */
function readable(parts, texts, lasts, letters) {
  const { least, brief, opening } = FINISH.caption;
  const pages = [...parts];
  const ends = (at) => /[.!?…。！？؟।]["”’)“»」』]?$/.test(texts[at - 1].text);
  const most = texts.some((word) => word.glued) ? FINISH.caption.packed : FINISH.caption.words;
  for (;;) {
    const joins = pages.slice(1).flatMap(([from, to], at) => {
      const [start] = pages[at];
      const wide = textWidth(lineOf(texts.slice(start, to)), least, { letters });
      return !ends(from) && to - start <= most && wide <= opening.width && Math.min(lasts(start, from), lasts(from, to)) < brief ? [{ at, wide }] : [];
    });
    if (!joins.length) return pages;
    const { at } = joins.reduce((best, one) => (one.wide < best.wide ? one : best));
    pages.splice(at, 2, [pages[at][0], pages[at + 1][1]]);
  }
}

/** The first line in rows of about the same width, whole from the first frame: two if they fit, else three; null past that. */
function openingRows(texts, letters) {
  const { em, opening } = FINISH.caption;
  const wide = (from, to, size) => textWidth(lineOf(texts.slice(from, to)), size, { letters });
  const joined = (at) => (trails(texts[at]) || JOINED.test(texts[at - 1].text.replace(/[^\p{L}]/gu, '')) ? 90 : 0);
  if (wide(0, texts.length, em) <= opening.width) return { em, rows: [[0, texts.length]] };
  for (const [least, count] of [[opening.least, 2], [opening.least, 3]]) {
    for (let size = em; size >= least; size -= 2) {
      let best = null;
      const take = (cuts) => {
        const edges = [0, ...cuts, texts.length];
        const rows = cuts.concat(texts.length).map((to, index) => [edges[index], to]);
        const widest = Math.max(...rows.map(([from, to]) => wide(from, to, size)));
        const cost = widest + cuts.reduce((sum, at) => sum + joined(at), 0);
        if (widest <= opening.width && (!best || cost < best.cost)) best = { rows, cost };
      };
      for (let one = 1; one < texts.length; one += 1) {
        if (count === 2) take([one]);
        else for (let two = one + 1; two < texts.length; two += 1) take([one, two]);
      }
      if (best) return { em: size, rows: best.rows };
    }
  }
  return null;
}

/** The letters of a word one by one, none of another alphabet cut from the marks it carries. */
const spelled = (word) => (borrows(word) ? lettersIn(word) : [...word]);

/** A word wider than its row even at its smallest, in parts that fit one after another. */
function partsOf(word, em, width, letters) {
  const all = spelled(word);
  const each = Math.max(1, Math.ceil(all.length / Math.ceil(textWidth(word, em, { letters }) / width)));
  const parts = [];
  for (let at = 0; at < all.length; at += each) parts.push(all.slice(at, at + each).join(''));
  return parts.flatMap((part) => (textWidth(part, em, { letters }) > width && spelled(part).length > 1 ? partsOf(part, em, width, letters) : [part]));
}

/**
 * The words on the picture, page by page, in seconds of the finished film: `[{ from, to, em, rows: [[{ text, lit }]],
 * colour }]`. The first line is there whole on the first frame; no page is drawn while the product's cards are up.
 */
function captionsOf(hook, said, out, end, cards, { turns = [], letters = null } = {}) {
  const pages = [];
  const speakers = [...new Set(hook.lines.map((line) => line.who))];
  said.forEach((one, at) => {
    const line = hook.lines[one.line];
    if (line.caption === false) return;
    const texts = one.words;
    const key = line.key ? wordsAt(line.say, line.key) : null;
    const voice = speakers.indexOf(line.who);
    // Somebody else's line with no key words of its own is in their colour whole, so it reads as theirs.
    const lit = (index) => (key ? index >= key.from && index < key.to : voice > 0);
    // Words with nothing between them are one stretch of the row while they are of one colour.
    const row = (from, to) =>
      texts.slice(from, to).reduce((all, { text, glued }, index) => {
        const here = { text, lit: lit(from + index), ...(glued && index ? { glued } : {}) };
        if (here.glued && all.at(-1).lit === here.lit) all.at(-1).text += text;
        else all.push(here);
        return all;
      }, []);
    // A page is gone when the next one comes in, which is a little before its word.
    const next = said[at + 1] ? Math.max(0, out(said[at + 1].from) - FINISH.caption.lead) : end;
    // Nor does it stay over somebody else when the shot changes with the last word.
    const gone = turns.find((t) => t > out(one.words.at(-1).from) + 0.15 * Math.max(1, syllables(one.words.at(-1).text)) && t < next) ?? next;
    const colour = FINISH.voices[Math.max(0, voice) % FINISH.voices.length];
    const opening = at === 0 ? openingRows(texts, letters) : null;
    if (opening) {
      pages.push({ from: 0, to: Math.min(gone, out(one.to) + FINISH.caption.hold), em: opening.em, rows: opening.rows.map(([from, to]) => row(from, to)), colour, line: at, opening: true });
      return;
    }
    const { lead, hold } = FINISH.caption;
    const comes = at === 0 ? 0 : Math.max(0, out(one.words[0].from) - lead);
    const leaves = Math.min(gone, out(one.to) + hold, cards && at <= cards.last ? Math.max(cards.from, comes) : Infinity);
    const ends = (to) => (to < texts.length ? out(one.words[to].from) - lead : leaves);
    // Words cut out of the film by hand have no time left in it: they are never put beside the ones still heard.
    const pagesFrom = (start) => readable(captionPages(texts, { letters }), texts, (from, to) => (out(one.words[to - 1].to) - out(one.words[from].from) < 0.05 ? NaN : ends(to) - (from ? out(one.words[from].from) - lead : start)), letters);
    // Said a moment before the film turns to who says it, the first page waits for them: over the other one it would be
    // theirs. It does not when that would leave no time to read it, or lose it under the cards.
    const turn = at > 0 && hook.lines[said[at - 1].line].who !== line.who ? turns.find((t) => t > comes && t - comes < 0.15) : undefined;
    let first = turn ?? comes;
    let parts = pagesFrom(first);
    if (turn && (ends(parts[0][1]) - turn < 0.2 || (cards && at <= cards.last && comes < cards.from - 0.3 && turn >= cards.from - 0.3))) parts = pagesFrom((first = comes));
    parts.forEach(([from, to], index) => {
      const { width } = FINISH.caption;
      const shown = lineOf(texts.slice(from, to));
      const least = to - from === 1 && !unspaced(shown) ? FINISH.caption.word : FINISH.caption.least;
      let em = FINISH.caption.em;
      const room = to - from > 1 ? FINISH.caption.opening.width : width; // more than one word past the row: two pages in one
      while (em > least && textWidth(shown, em, { letters }) > room) em -= 2;
      const start = index === 0 ? first : Math.max(0, out(one.words[from].from) - lead);
      const stop = index + 1 < parts.length ? out(one.words[to].from) - lead : Math.min(gone, out(one.to) + hold);
      const until = Math.max(start + 0.08, stop);
      const pieces = textWidth(shown, em, { letters }) > room ? partsOf(shown, em, width, letters) : null;
      if (!pieces) pages.push({ from: start, to: until, em, rows: [row(from, to)], colour, line: at });
      else pieces.forEach((text, piece) => pages.push({ from: start + ((until - start) * piece) / pieces.length, to: start + ((until - start) * (piece + 1)) / pieces.length, em, rows: [[{ text, lit: lit(from) }]], colour, line: at }));
    });
  });
  // One plate at a time, each long enough to be seen, however close together the words were heard.
  for (let at = 1; at < pages.length; at += 1) {
    const [before, page] = [pages[at - 1], pages[at]];
    page.from = Math.max(page.from, before.from + 0.08);
    page.to = Math.max(page.to, page.from + 0.08);
    before.to = Math.min(before.to, page.from);
  }
  return pages
    .map((page) => ({ ...page, to: Math.min(page.to, end) }))
    .filter((page) => page.to > page.from)
    .flatMap((page) => {
      if (!cards || page.to <= cards.from || page.from >= cards.to) return [page];
      if (page.from < cards.from - 0.3) return [{ ...page, to: cards.from }];
      // The words of the next line wait for the last card to go, they are not lost with it. What is left of the cards'
      // own line is not written over whoever the film shows next.
      return page.line > cards.last && page.to > cards.to + 0.2 ? [{ ...page, from: cards.to }] : [];
    });
}

/** The cards in the finished film's time: when the heading comes in, each card with its word, and when they all leave. */
function cardsOf(hook, said, out, end, turns = []) {
  if (!hook.cards) return null;
  const items = [];
  const one = said.find((line) => line.line === cardsLine(hook));
  if (!one) return null;
  for (const item of hook.cards.items) {
    if (!wordsAt(hook.lines[one.line].say, item.on)) continue;
    // Four cards on one word ("Our clip hit TikTok, Instagram and YouTube"): each comes with its own name when it is said there.
    const shared = hook.cards.items.some((other) => other !== item && other.on === item.on);
    const word = shared && wordsAt(hook.lines[one.line].say, item.title) ? item.title : item.on;
    const at = wordsAt(hook.lines[one.line].say, word);
    if (out(one.words[at.to - 1].to) - out(one.words[at.from].from) < 0.05) continue; // its word was left out
    items.push({ ...item, line: item.line ?? null, said: one, word, from: Math.max(0, out(one.words[at.from].from) - 0.05) });
  }
  if (!items.length) return null;
  items.sort((a, b) => a.from - b.from);
  const first = items[0].said;
  const last = items.at(-1).said;
  const [before, after] = [said[said.indexOf(first) - 1], said[said.indexOf(last) + 1]];
  const { rest, read, step, turn } = FINISH.cards;
  const about = Math.min(end, Math.max(out(last.to) + 0.35, items.at(-1).from + read), after ? out(after.from) - 0.06 : end);
  // They leave with the shot when it changes about then: a moment later they would be over somebody else, a moment
  // before there would be nothing on the picture for a few frames.
  const cuts = turns.filter((t) => Math.abs(t - about) <= turn && t >= items.at(-1).from + 0.8 * rest && t < (after ? out(after.from) : end));
  const to = cuts.length ? cuts.reduce((best, t) => (Math.abs(t - about) < Math.abs(best - about) ? t : best)) : about;
  // Each comes in with its word, and early enough to be read when the line ends on it: the last one stays `rest` seconds.
  const comes = items.map((item, index) => Math.min(item.from, to - rest - step * (items.length - 1 - index)));
  // The heading with the line, or a moment before the first card when much is said before it (that is read as any
  // other line), and never over the end of what is said before.
  const starts = out(first.from);
  const from = Math.max(0, comes[0] - starts > 0.6 ? comes[0] - 0.3 : Math.min(comes[0] - 0.3, starts - 0.04), before ? Math.min(out(before.to), comes[0]) : 0);
  items.forEach((item, index) => {
    item.from = Math.max(from + 0.1 * index, comes[index], index ? items[index - 1].from + 0.1 : 0);
  });
  // With no time to be read they would only flash: the line is read as any other.
  if (to - items.at(-1).from < 0.8) return null;
  // What is said after the last of them, in the same breath ("No scrolling."): the drawing may end on it.
  const over = last.words.slice(wordsAt(hook.lines[last.line].say, items.at(-1).word)?.to ?? last.words.length);
  const ends = over.length ? { text: lineOf(over), from: out(over[0].from), to: out(over.at(-1).to) } : null;
  return { title: hook.cards.title ?? null, tag: hook.cards.tag ?? null, from, to, last: said.indexOf(last), ends, items: items.map(({ said: _, word: __, ...item }) => item) };
}

// ---------------------------------------------------------------- the brand's colours

/** The tones of a film made of one colour (`base`): `strong` under white words, `tint` for words on dark, `deep` for the closing card. */
export function tonesOf(colour) {
  const own = typeof colour === 'string' && OWN_FIELD.hex.test(colour) ? hslOf(colour) : null;
  const base = own && own.s >= 0.12 ? colour : '#4F46E5';
  const { h, s } = hslOf(base);
  let strong = hexOf({ h, s: clamp(s, 0.4, 0.55), l: 0.45 });
  for (let l = 0.44; contrastOf(strong, '#FFFFFF') < 5 && l > 0.15; l -= 0.01) strong = hexOf({ h, s: clamp(s, 0.4, 0.55), l });
  return { base, hue: h, strong, tint: hexOf({ h, s: 0.95, l: 0.84 }), soft: hexOf({ h, s: 0.7, l: 0.9 }), deep: hexOf({ h, s: 0.5, l: 0.07 }), ink: hexOf({ h, s: 0.45, l: 0.12 }) };
}

/** The colour a film's cards and closing are made of: the plan's own, else the brand's, else none. */
export const colourOf = (plan, brand = null) => {
  const field = plan?.look?.field ?? null;
  return FIELDS[field] ?? field ?? brand?.color ?? null;
};

/**
 * The moving background of the closing card as raw frames, `width` x `height` RGB, `count` of them: a dark ground in
 * the brand's hue with three slow lights crossing it. Drawn small and scaled up: there is nothing sharp in it.
 */
export function closingGround(hue, { width = 270, height = 480, count = frames(FINISH.closing) } = {}) {
  const rgb = (h, s, l) => {
    const hex = hexOf({ h: (h + 360) % 360, s, l });
    return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  };
  const base = rgb(hue, 0.48, 0.065);
  const glows = [
    { x: 560, y: 0, w: 500, h: 310, dx: -85, dy: 0, c: rgb(hue + 8, 0.58, 0.28) },
    { x: 30, y: 170, w: 275, h: 460, dx: 0, dy: 0, c: rgb(hue - 34, 0.9, 0.1) },
    { x: 330, y: 720, w: 450, h: 460, dx: 0, dy: 0, c: rgb(hue, 0.5, 0.07) },
    { x: 620, y: 1140, w: 500, h: 280, dx: 0, dy: -65, c: rgb(hue + 6, 0.7, 0.24) },
    { x: 75, y: 1270, w: 370, h: 270, dx: 0, dy: -80, c: rgb(hue - 40, 0.95, 0.26) },
  ];
  const lights = [rgb(hue - 46, 1, 0.44), rgb(hue - 4, 0.98, 0.6), rgb(hue + 22, 1, 0.59)];
  const out = Buffer.alloc(width * height * 3 * count);
  const k = 720 / width;
  let at = 0;
  for (let n = 0; n < count; n += 1) {
    const t = n / 47;
    for (let row = 0; row < height; row += 1) {
      const y = row * k;
      for (let column = 0; column < width; column += 1) {
        const x = column * k;
        let [r, g, b] = base;
        for (const glow of glows) {
          const u = (x - glow.x - glow.dx * t) / glow.w;
          const v = (y - glow.y - glow.dy * t) / glow.h;
          const d = u * u + v * v;
          if (d > 6) continue;
          const p = Math.exp(-d);
          r += glow.c[0] * p;
          g += glow.c[1] * p;
          b += glow.c[2] * p;
        }
        for (let j = 0; j < 3; j += 1) {
          const u = (x - 350) / 370;
          const h = y - (1165 - 53 * t + 70 * j - 115 * u * u + u * (118 - 125 * j) + 27 * Math.sin(u * 3 + 2 * t + j));
          const wide = h / (70 + 30 * j);
          if (wide * wide > 7) continue;
          const p = Math.exp(-wide * wide) * 0.24 + Math.exp(-(h * h) / 81) * 0.3;
          r += lights[j][0] * p;
          g += lights[j][1] * p;
          b += lights[j][2] * p;
        }
        out[at] = r > 255 ? 255 : r;
        out[at + 1] = g > 255 ? 255 : g;
        out[at + 2] = b > 255 ? 255 : b;
        at += 3;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- the film

/**
 * A film as it is finished, everything in seconds of the finished film: the pieces of the take, the words, the cards,
 * the closing and its shots (one for each line, for the checks and the second opinion to name).
 *
 * `take`: `{ seconds, heard, levels, hop }` (hearLines) and `turns`, the seconds it changes shot. `brand`: `{ color, name,
 * logo: { width, height } | null }`. `letters`: how wide its words of other alphabets are on the computer that draws
 * them (letters.mjs lettersFrom); without it they are placed by about how wide they are.
 */
export function finishFilm(plan, hook, { take = {}, brand = null, notice = null, letters = null } = {}) {
  const seconds = Math.min(take.seconds ?? hook.seconds, FPS * 60);
  const heard = hearLines(hook, { ...take, seconds });
  const pieces = piecesOf(hook, heard, { seconds });
  // A line the edit leaves out has neither words nor cards, and nobody is told it is said.
  const left = (one) => pieces.reduce((sum, piece) => sum + Math.max(0, Math.min(piece.to, one.to * FPS) - Math.max(piece.from, one.from * FPS)), 0);
  const kept = heard.filter((one) => left(one) >= Math.min(6, ((one.to - one.from) * FPS) / 2));
  const said = kept.length ? kept : heard;
  const filmed = pieces.reduce((sum, piece) => sum + piece.to - piece.from, 0);
  const closing = hook.end ? frames(hook.edit?.end ?? FINISH.closing) : 0;
  const end = filmed / FPS;
  const out = (t) => outAt(pieces, t);
  const turns = (take.turns ?? []).map(out);
  const cards = cardsOf(hook, said, out, end, turns);
  const captions = captionsOf(hook, said, out, end, cards, { turns, letters });
  const lines = said.map((one) => ({ line: one.line, who: hook.lines[one.line].who, say: hook.lines[one.line].say, from: round(out(one.from)), to: round(out(one.to)), match: one.match, heard: one.heard }));
  const starts = lines.map((line, at) => (at === 0 ? 0 : line.from));
  const shots = lines.map((line, at) => ({ id: `l${line.line + 1}`, kind: 'scene', who: line.who, say: line.say, start: round(starts[at]), seconds: round((starts[at + 1] ?? end) - starts[at]) }));
  if (closing) shots.push({ id: 'end', kind: 'closing', say: null, start: round(end), seconds: round(closing / FPS) });
  return {
    hook: hook.id,
    fps: FPS,
    frames: filmed + closing,
    seconds: (filmed + closing) / FPS,
    filmed,
    closing,
    said,
    lines,
    pieces,
    captions,
    cards,
    end: hook.end ?? null,
    brand: brand ? { name: brand.name ?? null, logo: brand.logo ?? null } : null,
    tones: tonesOf(colourOf(plan, brand)),
    notice,
    letters,
    shots,
  };
}

/** Lines that do not sound as they are written, for the owner to listen to before launching: `[{ line, say, heard, at }]`. */
export const misheard = (film) => film.lines.filter((line) => line.match !== null && line.match < 0.6).map((line) => ({ line: line.line + 1, say: line.say, heard: line.heard, at: line.from }));

// ---------------------------------------------------------------- the script the words are drawn from

const STYLES = ['Notice', 'Opening', 'Caption', 'Card', 'Closing', 'Shape'];
const HEAD = [
  '[Script Info]',
  'ScriptType: v4.00+',
  `PlayResX: ${CANVAS.width}`,
  `PlayResY: ${CANVAS.height}`,
  'WrapStyle: 2',
  'ScaledBorderAndShadow: yes',
  'YCbCr Matrix: TV.709',
  '',
  '[V4+ Styles]',
  'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
  ...STYLES.map((name) => `Style: ${name},${FONT.heavy},100,&H00111111,&H00111111,&H00111111,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`),
  '',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
];

/** Words as ASS takes them: a brace or a backslash in a line of the plan is a letter, never a tag, and nothing ends the script early. */
const plainText = (text) => String(text ?? '').replace(/[\\{}]/g, ' ').replace(/[\u0000-\u001f\u007f]+/g, ' ');

/** The largest size a text fits `width` at, from `em` down to `least`; past that it is cut with an ellipsis, at a word when it has more than one. */
function fitted(text, { em, least, width, weight = 'heavy', letters = null }) {
  const wide = (line, size) => textWidth(line, size, { weight, letters });
  for (let size = em; size >= least; size -= 1) if (wide(text, size) <= width) return { text, em: size };
  const list = wordsIn(text);
  while (list.length > 1 && wide(`${lineOf(list)}…`, least) > width) list.pop();
  let kept = spelled(lineOf(list));
  if (kept.length === spelled(text).length && wide(text, least) <= width) return { text, em: least };
  while (kept.length > 1 && wide(`${kept.join('')}…`, least) > width) kept = kept.slice(0, -1);
  return { text: `${kept.join('')}…`, em: least };
}

/** What a film writes on the picture, in the order it is seen: the lines, the cards, the closing card and the notice. */
const writtenOn = (hook, { brand = null, notice = null } = {}) =>
  [
    ...hook.lines.filter((line) => line.caption !== false).map((line) => line.say),
    ...(hook.cards ? [hook.cards.title, hook.cards.tag, ...hook.cards.items.flatMap((item) => [item.title, item.line])] : []),
    brand?.name,
    ...(hook.end ? [hook.end.title, hook.end.second, hook.end.button, hook.end.url] : []),
    notice,
  ].filter(Boolean);
/** The words of it in an alphabet our font does not have, to be measured before anything is placed (shoot.mjs lettersHere); empty for nearly every ad. */
export const lettersOf = (hook, about) => toMeasure(writtenOn(hook, about));

/** Said before a line that is read from right to left, so it is laid out so even when it starts with a name in our letters. */
const RIGHT_TO_LEFT = '\u200f';
/** How a stretch of a line is set: with our font, or with the computer's at the size its alphabet goes beside ours. */
const faceOf = (run, em, { weight = 'heavy', tight = false, letters = null } = {}) => {
  const size = Math.round(em / LOOK.fs);
  return run.ours ? `\\fn${FONT[weight]}\\b0\\fs${size}\\fsp${tight ? 0 : Math.round(LOOK.tracking * em)}` : `\\fn${THEIR_FONT}\\b1\\fs${Math.round(size * sizeOf(run.text, letters))}\\fsp0`;
};
/**
 * A line with letters of another alphabet, as ASS takes it. ffmpeg draws a line letter by letter as soon as there is any
 * space added between them, and then Arabic does not join, Hindi and Thai lose their marks and Hebrew comes backwards:
 * those letters are set with none. `\fe-1` has it read from right to left where it has to be. It starts with something of
 * our font that takes no room: without it, the line it stands on would go up and down with the font of each word. The mark
 * that says which way it is read goes after it, at its size: a mark has a height of its own, and in the style's it is more.
 */
function theirLine(parts, em, { weight, letters }) {
  const line = parts.map((part) => part.text).join('');
  const back = rightToLeft(line);
  const runs = runsOf(line);
  const set = { weight, tight: back, letters };
  let body = `{${back ? '\\fe-1' : ''}${faceOf({ ours: true }, em, set)}\\fscx0}${back ? RIGHT_TO_LEFT : ''}\u00a0{\\fscx100}`;
  let at = 0;
  let left = runs[0].text.length;
  for (const part of parts) {
    let rest = part.text;
    while (rest) {
      const piece = rest.slice(0, left);
      body += `{${faceOf(runs[at], em, set)}\\1c${assColour(part.colour)}}${plainText(piece)}`;
      rest = rest.slice(piece.length);
      left -= piece.length;
      if (!left) left = runs[(at += 1)]?.text.length ?? Infinity;
    }
  }
  return body;
}

/**
 * The script that draws words one a frame between two bars of our own font, for shoot.mjs lettersHere to look at how much
 * room each takes on this computer; the first frame has the two bars alone. `at`: where a row starts on the frame.
 */
export function rulerAss(units, { width, height, x, y, em }) {
  const bar = `{${faceOf({ ours: true }, em, { tight: true })}}|`;
  const head = HEAD.map((line) => (line.startsWith('PlayResX') ? `PlayResX: ${width}` : line.startsWith('PlayResY') ? `PlayResY: ${height}` : line));
  const rows = ['', ...units].map((unit, at) => `Dialogue: 0,${assTime(at, 1)},${assTime(at + 1, 1)},Caption,,0,0,0,,{\\an7\\pos(${x},${y})\\1c&HFFFFFF&\\bord0\\shad0}${bar}${unit && `{\\fn${THEIR_FONT}\\b1\\fs${Math.round(em / LOOK.fs)}\\fsp0}${plainText(unit)}`}${bar}`);
  return `${[...head, ...rows].join('\n')}\n`;
}

/**
 * What is drawn over a film, as an ASS script, and where its pictures go: `{ ass, logos: [{ x, y, w, h, from, to }] }`
 * (`logos` in px of the canvas and seconds, `rise` px below at the start of `enter`). `cards: false` leaves the cards
 * out of it: they are drawn apart (cards.mjs).
 */
export function filmAss(film, { cards: plain = true } = {}) {
  const events = [];
  const add = (layer, from, to, style, body) => {
    const first = Math.round(from * film.fps);
    const last = Math.round(to * film.fps);
    if (last > first) events.push({ layer, line: `Dialogue: ${layer},${assTime(first, film.fps)},${assTime(last, film.fps)},${style},,0,0,0,,${body}` });
  };
  const place = (x, y, rise, enter) => (rise ? `\\move(${px(x)},${px(y + rise)},${px(x)},${px(y)},0,${Math.round(enter * 1000)})` : `\\pos(${px(x)},${px(y)})`);
  const fade = (enter, leave) => (enter || leave ? `\\fad(${Math.round((enter ?? 0) * 1000)},${Math.round((leave ?? 0) * 1000)})` : '');
  const shape = (layer, from, to, x, y, path, { colour, alpha = 0, rise = 0, enter = 0, leave = 0, blur = 0 }) =>
    add(layer, from, to, 'Shape', `{\\an7${place(x, y, rise, enter)}\\1c${assColour(colour)}\\1a&H${alpha.toString(16).padStart(2, '0').toUpperCase()}&\\bord0\\shad0${blur ? `\\blur${blur}` : ''}${fade(enter, leave)}\\p1}${path}{\\p0}`);
  const { letters = null } = film;
  const wideOn = (line, em, options) => textWidth(line, em, { ...options, letters });
  const fit = (line, options) => fitted(line, { ...options, letters });
  /** One line of text with the top of its capitals at `top`. `parts`: `[{ text, colour }]`. */
  const text = (layer, from, to, style, x, top, parts, { em, weight = 'heavy', rise = 0, enter = 0, leave = 0, alpha = 0 }) => {
    if (parts.some((part) => borrows(part.text))) {
      // Where our capitals would have their middle goes the middle of what these letters take up and down.
      const middle = letters ? (letters.above - letters.below) / 2 : TYPE.cap / 2;
      const y = top + (TYPE.cap / 2 + middle - Math.max(TYPE.base, letters?.base ?? 0)) * em;
      add(layer, from, to, style, `{\\an7${place(x, y, rise, enter)}\\bord0\\shad0${alpha ? `\\1a&H${alpha.toString(16).padStart(2, '0').toUpperCase()}&` : ''}${fade(enter, leave)}}${theirLine(parts, em, { weight, letters })}`);
      return;
    }
    const body = parts.map((part) => `{\\1c${assColour(part.colour)}}${plainText(part.text)}`).join('');
    add(layer, from, to, style, `{\\an7${place(x, top - TYPE.capTop * em, rise, enter)}\\fn${FONT[weight]}\\fs${Math.round(em / LOOK.fs)}\\fsp${Math.round(LOOK.tracking * em)}\\bord0\\shad0${alpha ? `\\1a&H${alpha.toString(16).padStart(2, '0').toUpperCase()}&` : ''}${fade(enter, leave)}}${body}`);
  };
  /** The top of the capitals of a line centred on `y`. */
  const capsAt = (y, em) => y - (TYPE.cap * em) / 2;
  const logos = [];
  const white = '#FFFFFF';

  // The words said, on dark plates.
  const { caption } = FINISH;
  for (const page of film.captions) {
    const rows = page.rows.map((row) => ({ row, wide: wideOn(lineOf(row), page.em) }));
    const wide = Math.max(...rows.map((row) => row.wide)) + caption.padX * 2;
    const tall = caption.height + (rows.length - 1) * caption.pitch;
    const top = Math.max(caption.y - tall / 2, page.rows.length > 1 ? caption.opening.top : 0);
    shape(4, page.from, page.to, CX - wide / 2, top, roundedPath(wide, tall, caption.radius), { colour: FINISH.plate, alpha: FINISH.plateAlpha });
    rows.forEach(({ row, wide: own }, index) => {
      // Words of one colour are one run, so the line is set exactly as it is measured.
      const parts = [];
      row.forEach((word, at) => {
        const colour = word.lit ? page.colour : white;
        const said = at && !word.glued ? ` ${word.text}` : word.text;
        if (parts.at(-1)?.colour === colour) parts.at(-1).text += said;
        else parts.push({ text: said, colour });
      });
      text(5, page.from, page.to, page.opening ? 'Opening' : 'Caption', CX - own / 2, capsAt(top + caption.height / 2 + index * caption.pitch, page.em), parts, { em: page.em });
    });
  }

  // The product: a heading, and a card with each word that names something it does.
  if (film.cards && plain) {
    const { cards } = FINISH;
    const { from, to, items } = film.cards;
    const motion = { rise: cards.rise, enter: cards.enter, leave: cards.leave };
    const left = CX - cards.width / 2;
    if (film.cards.title || film.brand?.name) {
      const { header } = cards;
      const top = cards.y - header.height / 2;
      shape(6, from, to, left, top + 12, roundedPath(cards.width, header.height, header.radius), { colour: '#060E1E', alpha: 0xb0, blur: 14, ...motion });
      shape(7, from, to, left, top, roundedPath(cards.width, header.height, header.radius), { colour: film.tones.strong, ...motion });
      // `x`: from the edge the words start at, which is the right one for those read from right to left.
      const back = rightToLeft(film.cards.title ?? film.brand.name);
      const edge = (x, wide) => (back ? left + cards.width - x - wide : left + x);
      let x = 36;
      if (film.brand?.logo) {
        const at = edge(14, header.logo);
        shape(8, from, to, at, top + (header.height - header.logo) / 2, roundedPath(header.logo, header.logo, header.logo / 2), { colour: white, ...motion });
        logos.push({ x: at + 9, y: top + (header.height - header.logo) / 2 + 9, w: header.logo - 18, h: header.logo - 18, from: from + cards.enter * 0.6, to, enter: 0.1, leave: cards.leave });
        x = 14 + header.logo + 18;
      }
      const tag = film.cards.tag ? fit(film.cards.tag, { em: 31, least: 30, width: 200, weight: 'medium' }) : null;
      const tagWide = tag ? wideOn(tag.text, tag.em, { weight: 'medium' }) : 0;
      const title = fit(film.cards.title ?? film.brand.name, { em: header.em, least: 30, width: cards.width - x - 34 - (tag ? tagWide + 24 : 0) });
      text(9, from, to, 'Card', edge(x, back ? wideOn(title.text, title.em) : 0), capsAt(cards.y, title.em), [{ text: title.text, colour: white }], { em: title.em, ...motion });
      if (tag) text(9, from, to, 'Card', edge(cards.width - 34 - tagWide, tagWide), capsAt(cards.y, tag.em), [{ text: tag.text, colour: film.tones.soft }], { em: tag.em, weight: 'medium', ...motion });
    }
    const { chip } = cards;
    items.forEach((item, index) => {
      // Two to a row; an odd last one sits in the middle.
      const alone = index === items.length - 1 && index % 2 === 0;
      const x = alone ? CX - chip.width / 2 : index % 2 === 0 ? CX - chip.gap / 2 - chip.width : CX + chip.gap / 2;
      const middle = cards.y + cards.below + Math.floor(index / 2) * cards.row;
      const top = middle - chip.height / 2;
      shape(6, item.from, to, x, top + 12, roundedPath(chip.width, chip.height, chip.radius), { colour: '#060E1E', alpha: 0xb0, blur: 14, ...motion });
      shape(7, item.from, to, x, top, roundedPath(chip.width, chip.height, chip.radius), { colour: '#FCFCFF', ...motion });
      const room = chip.width - chip.pad - 2 * chip.tick - 40;
      const title = fit(item.title, { em: chip.em, least: 30, width: room });
      const line = item.line ? fit(item.line, { em: chip.line, least: 30, width: room, weight: 'medium' }) : null;
      const back = rightToLeft(item.title);
      const starts = (one, weight) => (back ? x + chip.width - chip.pad - wideOn(one.text, one.em, { weight }) : x + chip.pad);
      text(9, item.from, to, 'Card', starts(title, 'heavy'), capsAt(line ? middle - 25 : middle, title.em), [{ text: title.text, colour: film.tones.ink }], { em: title.em, ...motion });
      if (line) text(9, item.from, to, 'Card', starts(line, 'medium'), capsAt(middle + 27, line.em), [{ text: line.text, colour: '#5B6178' }], { em: line.em, weight: 'medium', ...motion });
      const r = chip.tick;
      const cx = back ? x + 28 + r : x + chip.width - 28 - r;
      shape(8, item.from, to, cx - r, middle - r, roundedPath(r * 2, r * 2, r), { colour: '#0A9868', ...motion });
      shape(9, item.from, to, cx - r, middle - r, tickPath(r), { colour: white, ...motion });
    });
  }

  // The closing card: whose it is, two short lines, what to do and where.
  if (film.closing && film.end) {
    const { end } = FINISH;
    const from = film.filmed / film.fps;
    const to = film.frames / film.fps;
    const name = film.brand?.name ?? null;
    const logo = film.brand?.logo ?? null;
    const enter = end.enter;
    if (name || logo) {
      const label = name ? fit(name, { em: end.name.em, least: 40, width: logo ? 836 - end.logo - 30 : 836 }) : null;
      const wide = (logo ? end.logo : 0) + (logo && label ? 30 : 0) + (label ? wideOn(label.text, label.em) : 0);
      let x = CX - wide / 2;
      if (logo) {
        const top = end.name.y - end.logo / 2;
        shape(6, from, to, x, top, roundedPath(end.logo, end.logo, 32), { colour: white });
        const inner = end.logo - 30;
        const scale = Math.min(inner / logo.width, inner / logo.height);
        logos.push({ x: x + (end.logo - logo.width * scale) / 2, y: top + (end.logo - logo.height * scale) / 2, w: logo.width * scale, h: logo.height * scale, from, to, enter: 0, leave: 0 });
        x += end.logo + 30;
      }
      if (label) text(7, from, to, 'Closing', x, capsAt(end.name.y, label.em), [{ text: label.text, colour: white }], { em: label.em });
    }
    const titles = [film.end.title, film.end.second].filter(Boolean);
    const em = Math.min(...titles.map((title) => fit(title, { em: end.title.em, least: end.title.least, width: end.title.width }).em), end.title.em);
    titles.forEach((title, index) => {
      const own = fit(title, { em, least: Math.min(em, end.title.least), width: end.title.width });
      const wide = wideOn(own.text, own.em);
      const y = end.title.y + (titles.length === 1 ? 70 : index * end.title.em * end.title.pitch * (0.35 + 0.65 * (em / end.title.em)));
      // Letter by letter, or word by word where the letters of a word are joined or carry marks.
      const steps = borrows(own.text) ? wordsIn(own.text).map((word, at) => `${at && !word.glued ? ' ' : ''}${word.text}`) : [...own.text];
      const colours = index === 0 ? [{ text: own.text, colour: white }] : steps.map((letter, at, all) => ({ text: letter, colour: blend(film.tones.hue, all.length > 1 ? at / (all.length - 1) : 0) }));
      text(7, from + index / film.fps, to, 'Closing', CX - wide / 2, capsAt(y, own.em), colours, { em: own.em, rise: 42 + index * 12, enter: enter - 0.04 });
    });
    const below = from + 3 / film.fps;
    let y = titles.length > 1 ? 1149 : 1060;
    if (film.end.button) {
      const label = fit(film.end.button, { em: end.button.em, least: end.button.least, width: end.button.width - 2 * end.button.pad });
      const wide = wideOn(label.text, label.em);
      const box = wide + 2 * end.button.pad;
      shape(7, below, to, CX - box / 2, y - end.button.height / 2, roundedPath(box, end.button.height, end.button.height / 2), { colour: white, rise: 27, enter });
      text(8, below, to, 'Closing', CX - wide / 2, capsAt(y, label.em), [{ text: label.text, colour: film.tones.ink }], { em: label.em, rise: 27, enter });
      y += 146;
    }
    if (film.end.url) {
      // An address too long to be read is where the site is, without the page.
      const room = { em: end.url.em, least: end.url.least, width: 836, weight: 'medium' };
      const whole = fit(film.end.url, room);
      const label = whole.text.endsWith('…') ? fit(film.end.url.split(/[/?#]/)[0], room) : whole;
      const wide = wideOn(label.text, label.em, { weight: 'medium' });
      text(7, below, to, 'Closing', CX - wide / 2, capsAt(y, label.em), [{ text: label.text, colour: film.tones.soft }], { em: label.em, weight: 'medium', rise: 27, enter });
    }
  }

  // The words "made with AI", only when the owner asked for them on the picture.
  if (film.notice) {
    const label = fit(film.notice, { em: 31, least: 30, width: 760, weight: 'medium' });
    const wide = wideOn(label.text, label.em, { weight: 'medium' });
    shape(10, 0, film.seconds, SAFE.left, SAFE.top + 6, roundedPath(wide + 36, 54, 14), { colour: FINISH.plate, alpha: 0x55 });
    text(11, 0, film.seconds, 'Notice', SAFE.left + 18, capsAt(SAFE.top + 33, label.em), [{ text: label.text, colour: white }], { em: label.em, weight: 'medium' });
  }
  events.sort((a, b) => a.layer - b.layer);
  return { ass: `${[...HEAD, ...events.map((event) => event.line)].join('\n')}\n`, logos };
}

/** A tick inside a circle of radius `r`, as an ASS drawing: one bent bar, drawn as its outline. */
function tickPath(r) {
  const [a, b, c] = [[-0.45, 0.0], [-0.1, 0.35], [0.46, -0.33]].map(([x, y]) => ({ x: r + x * r, y: r + y * r }));
  const half = r * 0.13;
  const side = (one, two) => {
    const long = Math.hypot(two.x - one.x, two.y - one.y);
    return { x: (-(two.y - one.y) / long) * half, y: ((two.x - one.x) / long) * half };
  };
  const [n, k] = [side(a, b), side(b, c)];
  // Where the two edges on one side of the bar meet: the corner of the bend.
  const meet = (sign) => {
    const p = { x: a.x + sign * n.x, y: a.y + sign * n.y };
    const q = { x: c.x + sign * k.x, y: c.y + sign * k.y };
    const d = { x: b.x - a.x, y: b.y - a.y };
    const e = { x: b.x - c.x, y: b.y - c.y };
    const t = ((q.x - p.x) * e.y - (q.y - p.y) * e.x) / (d.x * e.y - d.y * e.x);
    return { x: p.x + d.x * t, y: p.y + d.y * t };
  };
  const points = [{ x: a.x + n.x, y: a.y + n.y }, meet(1), { x: c.x + k.x, y: c.y + k.y }, { x: c.x - k.x, y: c.y - k.y }, meet(-1), { x: a.x - n.x, y: a.y - n.y }];
  return `m ${points.map(({ x, y }) => `${px(x)} ${px(y)}`).join(' l ')}`;
}

/** The letters of the closing's second line go from one light tone of the brand's to another. */
const blend = (hue, share) => hexOf({ h: (hue - 46 + share * 74 + 360) % 360, s: 1, l: 0.76 + 0.04 * Math.sin(share * Math.PI) });

// ---------------------------------------------------------------- the sound

const dB = (value) => 10 ** (value / 20);
/** How loud a stretch of samples is (dB), its silences left out. */
function speechLevel(samples, from, to) {
  let sum = 0;
  let count = 0;
  const step = 480;
  for (let at = Math.max(0, from); at + step <= Math.min(samples.length, to); at += step) {
    let power = 0;
    for (let i = at; i < at + step; i += 1) power += samples[i] * samples[i];
    power /= step;
    if (power > 1e-5) {
      sum += power;
      count += 1;
    }
  }
  return count ? 10 * Math.log10(sum / count) : null;
}

/** How loud a sound is every `hop` seconds, in dB, from its samples (one channel). */
export function levelsOfSound(samples, rate, hop = 0.01) {
  const step = Math.round(rate * hop);
  const out = new Float32Array(Math.floor(samples.length / step));
  for (let at = 0; at < out.length; at += 1) {
    let sum = 0;
    for (let i = at * step; i < (at + 1) * step; i += 1) sum += samples[i] * samples[i];
    out[at] = 10 * Math.log10(sum / step + 1e-10);
  }
  // Three steps at a time: one loud click is not a voice.
  return out.map((value, at) => (out[Math.max(0, at - 1)] + value + out[Math.min(out.length - 1, at + 1)]) / 3);
}

/** The steps of the take in which nobody talks, with room left around each line for the breath before it and the voice dying after. */
function silentSteps(film, levels, hop) {
  const busy = film.said.map((line) => [line.from - 0.12, line.to + 0.18]);
  const out = [];
  for (let at = 0; at < levels.length; at += 1) if (!busy.some(([from, to]) => (at + 1) * hop > from && at * hop < to)) out.push(at);
  return out;
}

/** The place under the closing card: how long a slice of the take is looked at, and how much of what is in it is the place. */
const PLACE = { slice: 2048, step: 512, least: 0.3, share: 0.3, quiet: 0.2, dead: -75 };

/** A Fourier transform in place, `re` and `im` as long as a power of two. */
function fourier(re, im) {
  const size = re.length;
  for (let i = 1, j = 0; i < size; i += 1) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let half = 1; half < size; half *= 2) {
    const turn = -Math.PI / half;
    for (let k = 0; k < half; k += 1) {
      const [c, d] = [Math.cos(turn * k), Math.sin(turn * k)];
      for (let i = k; i < size; i += 2 * half) {
        const j = i + half;
        const x = re[j] * c - im[j] * d;
        const y = re[j] * d + im[j] * c;
        re[j] = re[i] - x;
        im[j] = im[i] - y;
        re[i] += x;
        im[i] += y;
      }
    }
  }
}

/** The same numbers every time, spread as if by chance: a film cut twice sounds the same. */
const chance = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/**
 * The sound of the place alone, `count` samples of it (one channel), for the closing card: a steady murmur in the
 * colour of the take's own silences, never a piece of them. A piece played over and over is heard as what it is: the
 * breath of 0.3 s that came round five times a second (22 Dec 2026) read as a fault in every opinion on that film, and
 * nothing written in its script could take it away. What stays in every slice of silence is the place; a laugh, a
 * knock or a breath is in few of them and is left out. Null when they never stop talking, or the place is dead silent.
 */
export function placeSound(film, mono, levels, hop, rate, count) {
  const silent = silentSteps(film, levels, hop);
  if (silent.length * hop < PLACE.least || !(count > 0)) return null;
  // As loud as the quietest of those moments: whatever is louder than that is not the place.
  const heard = silent.map((at) => levels[at]).sort((a, b) => a - b);
  const loud = heard[Math.floor(heard.length * PLACE.quiet)];
  if (!(loud > PLACE.dead)) return null;

  const { slice, step } = PLACE;
  const free = new Set(silent);
  const slices = [];
  for (let at = 0; at + slice <= mono.length; at += step) {
    const [first, last] = [Math.floor(at / rate / hop), Math.floor((at + slice - 1) / rate / hop)];
    let still = true;
    for (let i = first; still && i <= last; i += 1) still = free.has(i);
    if (!still) continue;
    const re = new Float64Array(slice);
    const im = new Float64Array(slice);
    for (let i = 0; i < slice; i += 1) re[i] = mono[at + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / slice));
    fourier(re, im);
    slices.push(Float64Array.from({ length: slice / 2 + 1 }, (_, i) => Math.hypot(re[i], im[i])));
  }
  if (!slices.length) return null;
  const colour = Float64Array.from({ length: slice / 2 + 1 }, (_, i) => slices.map((one) => one[i]).sort((a, b) => a - b)[Math.floor(slices.length * PLACE.share)]);

  // One long murmur in that colour, with every note of it at a moment of its own: nothing in it comes round again.
  let size = 2;
  while (size < count) size *= 2;
  const dice = chance(20261222);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let i = 1; i < size / 2; i += 1) {
    const at = (i / size) * slice;
    const low = Math.floor(at);
    const strong = colour[low] + (colour[Math.min(low + 1, slice / 2)] - colour[low]) * (at - low);
    const phase = 2 * Math.PI * dice();
    re[i] = strong * Math.cos(phase);
    im[i] = strong * Math.sin(phase);
    re[size - i] = re[i];
    im[size - i] = -im[i];
  }
  fourier(re, im);
  let power = 0;
  for (let i = 0; i < count; i += 1) power += re[i] * re[i];
  const gain = power > 0 ? dB(loud) / Math.sqrt(power / count) : 0;
  return Float32Array.from({ length: count }, (_, i) => re[i] * gain);
}

/**
 * The sound of a film from the take's own (`samples`: interleaved stereo at `rate`): its pieces joined with short
 * fades, the quieter voice brought up, the cards' sounds (`sounds`: `[{ at, kind, step }]` in seconds of the film, a soft
 * pop with each card when nobody says), and the sound of the place under the closing card.
 */
export function mixFilm(film, samples, rate, { levels = null, hop = 0.01, pops = true, sounds = null } = {}) {
  const total = Math.round((film.frames / film.fps) * rate);
  const length = Math.floor(samples.length / 2);
  const mono = new Float32Array(length);
  for (let i = 0; i < length; i += 1) mono[i] = (samples[2 * i] + samples[2 * i + 1]) / 2;

  // Each voice at the level of the loudest one, by FINISH.even dB at most.
  const voices = new Map();
  for (const line of film.said) {
    const who = film.lines.find((one) => one.line === line.line).who;
    const level = speechLevel(mono, Math.round(line.from * rate), Math.round(line.to * rate));
    if (level !== null) voices.set(who, [...(voices.get(who) ?? []), level]);
  }
  const middle = new Map([...voices].map(([who, list]) => [who, [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]]));
  const loudest = Math.max(-90, ...middle.values());
  const gain = new Float32Array(length).fill(1);
  const ramp = Math.round(0.03 * rate);
  for (const line of film.said) {
    const who = film.lines.find((one) => one.line === line.line).who;
    const up = clamp(loudest - (middle.get(who) ?? loudest), 0, FINISH.even);
    if (up < 0.5) continue;
    const from = Math.max(0, Math.round((line.from - 0.05) * rate));
    const to = Math.min(length, Math.round((line.to + 0.08) * rate));
    for (let i = from; i < to; i += 1) gain[i] = Math.max(gain[i], 1 + (dB(up) - 1) * clamp(Math.min(i - from, to - i) / ramp, 0, 1));
  }

  const out = new Float32Array(total * 2);
  const join = Math.round(FINISH.join * rate);
  film.pieces.forEach((piece, index) => {
    const from = Math.round((piece.from / film.fps) * rate);
    const count = Math.round(((piece.to - piece.from) / film.fps) * rate);
    const at = Math.round((piece.at / film.fps) * rate);
    const last = index === film.pieces.length - 1;
    for (let i = 0; i < count && at + i < total; i += 1) {
      const source = from + i;
      if (source >= length) break;
      const edge = Math.min(index || from ? i / join : 1, last && !film.closing ? (count - i) / join : last ? 1 : (count - i) / join, 1);
      const k = gain[source] * edge;
      out[2 * (at + i)] = samples[2 * source] * k;
      out[2 * (at + i) + 1] = samples[2 * source + 1] * k;
    }
  });

  if (film.closing) {
    const start = Math.round((film.filmed / film.fps) * rate);
    const count = total - start;
    // The take's own sound runs on for a moment under the card, so the cut is not heard as a hole.
    const after = Math.round((film.pieces.at(-1).to / film.fps) * rate);
    const tail = Math.min(Math.round(0.09 * rate), length - after);
    for (let i = 0; i < tail; i += 1) for (const side of [0, 1]) out[2 * (start + i) + side] += samples[2 * (after + i) + side] * (1 - i / tail);
    const place = levels ? placeSound(film, mono, levels, hop, rate, count) : null;
    if (place) {
      for (let i = 0; i < count; i += 1) {
        const edge = Math.min(1, i / (0.12 * rate), (count - i) / (0.9 * rate));
        for (const side of [0, 1]) out[2 * (start + i) + side] += place[i] * edge;
      }
    }
  }

  if (pops && film.cards) {
    const loud = clamp(dB(loudest) * 0.55, 0.015, 0.08);
    for (const { at, kind, step = 0, loud: share = 1 } of sounds ?? film.cards.items.map((item, index) => ({ at: item.from, kind: 'pop', step: index }))) {
      const from = Math.round(at * rate);
      const made = SOUNDS[kind](rate, step);
      for (let i = Math.max(0, -from); i < made.length && from + i < total; i += 1) for (const side of [0, 1]) out[2 * (from + i) + side] += made[i] * loud * share;
    }
  }
  return out;
}

/** The sounds of the cards, each at most 1 loud and made here: `step` takes a series of them up, one note after another. */
const SOUNDS = {
  /** Something lands: a soft round pop. */
  pop: (rate, step) => soundOfLength(0.16, rate, (t) => Math.sin(2 * Math.PI * ((620 + 90 * step) * t + 38 * (1 - Math.exp(-60 * t)))) * Math.exp(-34 * t) * (1 - Math.exp(-900 * t))),
  /** One of many small ones lands: a drop of glass. */
  tick: (rate, step) => soundOfLength(0.09, rate, (t) => 0.5 * (Math.sin(2 * Math.PI * (1180 + 95 * step) * t) + 0.4 * Math.sin(2 * Math.PI * 2.76 * (1180 + 95 * step) * t)) * Math.exp(-62 * t) * (1 - Math.exp(-1500 * t))),
  /** All of it is done: four notes that ring together. */
  shimmer: (rate) =>
    soundOfLength(0.6, rate, (t) => 0.22 * [1318.5, 1661.2, 1975.5, 2637].reduce((sum, note, at) => (t < at * 0.035 ? sum : sum + Math.sin(2 * Math.PI * note * (t - at * 0.035)) * Math.exp(-8.5 * (t - at * 0.035)) * (1 - Math.exp(-400 * (t - at * 0.035)))), 0)),
  /** The numbers go up: four soft notes, one after another. */
  climb: (rate) =>
    soundOfLength(0.42, rate, (t) => 0.3 * [784, 987.8, 1174.7, 1568].reduce((sum, note, at) => (t < at * 0.05 ? sum : sum + Math.sin(2 * Math.PI * note * (t - at * 0.05)) * Math.exp(-17 * (t - at * 0.05)) * (1 - Math.exp(-500 * (t - at * 0.05)))), 0)),
  /** It comes in, or goes: air that passes, through a filter that opens (`step` 0) or closes (1). */
  whoosh: (rate, step) => {
    const dice = chance(20261223);
    const seconds = 0.34;
    let [low, band] = [0, 0];
    return soundOfLength(seconds, rate, (t) => {
      const way = step ? 1 - t / seconds : t / seconds;
      const cut = 2 * Math.sin((Math.PI * (380 + 2300 * way * way)) / rate);
      low += cut * band;
      band += cut * (dice() * 2 - 1 - low - 0.7 * band);
      return band * Math.sin((Math.PI * t) / seconds) ** 1.6;
    });
  },
};
const soundOfLength = (seconds, rate, at) => Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => at(i / rate));

/** Samples as a WAV file of 16 bits. */
export function wavOf(samples, rate, channels = 2) {
  const data = Buffer.alloc(44 + samples.length * 2);
  data.write('RIFF', 0);
  data.writeUInt32LE(36 + samples.length * 2, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(channels, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * channels * 2, 28);
  data.writeUInt16LE(channels * 2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i += 1) data.writeInt16LE(Math.round(clamp(samples[i], -1, 1) * 32767), 44 + 2 * i);
  return data;
}

// ---------------------------------------------------------------- the picture

/**
 * The product's cards over the film (`[w]` in, `[k]` out), only for the frames they are up: the film blurred and richer
 * in colour where they are glass, and their picture on it. Everything else of the film goes by untouched.
 */
function cardsGraph({ first, count, picture, glass }, total, width, height) {
  const end = Math.min(total, first + count);
  const parts = [first > 0 ? 'before' : null, 'during', end < total ? 'after' : null].filter(Boolean);
  const cut = { before: `trim=end_frame=${first}`, during: `trim=start_frame=${first}:end_frame=${end}`, after: `trim=start_frame=${end}` };
  // The film's own numbers are BT.709 in the range of television, and the pictures of Chrome are whole RGB.
  const rgb = 'scale=in_color_matrix=bt709:in_range=tv:out_range=pc:flags=accurate_rnd+full_chroma_int,format=gbrp';
  const { blur, rich } = FINISH.glass;
  // Every input counts its own frames in the same time: a rounding between two clocks would show some of them twice, and
  // the mouths would go on after the voice.
  const clock = `settb=1/${FPS},setpts=N`;
  return [
    `[w]split=${parts.length}${parts.map((part) => `[${part}]`).join('')}`,
    ...parts.map((part) => `[${part}]${cut[part]},${clock}${part === 'during' ? ',split[sharp][soft]' : `[${part}0]`}`),
    // Blurred at a quarter of its size: the same to the eye, and many times quicker.
    `[soft]scale=${width / 4}:${height / 4}:flags=area,gblur=sigma=${blur / 4},eq=saturation=${rich},scale=${width}:${height}:flags=bicubic,${rgb}[blurred]`,
    `[sharp]${rgb}[film]`,
    `[${glass}:v]${clock},format=gbrp[glass]`,
    '[film][blurred][glass]maskedmerge[under]',
    `[${picture}:v]${clock},format=rgba[drawn]`,
    '[under][drawn]overlay=format=gbrp:eof_action=pass,scale=in_range=pc:out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p,setsar=1[during0]',
    `${parts.map((part) => `[${part}0]`).join('')}${parts.length > 1 ? `concat=n=${parts.length}:v=1:a=0` : 'null'}[k]`,
  ];
}

/**
 * The ffmpeg graph of a film: the pieces of the take joined (`[0:v]`), the closing card's ground after them (`ground`,
 * the number of its input), the product's cards where they were drawn apart (`cards`: `{ first, count, picture, glass }`,
 * its frames and the numbers of its two inputs), the brand's logo where the script leaves room for it (`logo`, the
 * number of its input) and the words over everything (`ass`, a file name). The picture comes out as `[v]`.
 */
export function pictureGraph(film, { ground = null, cards = null, logo = null, logos = [], ass, tags = '' }) {
  const { width, height, fps } = CANVAS;
  const chains = [];
  const n = film.pieces.length;
  chains.push(`[0:v]fps=${fps},setsar=1${n > 1 ? `,split=${n}${film.pieces.map((_, index) => `[t${index}]`).join('')}` : '[t0]'}`);
  film.pieces.forEach((piece, index) => {
    const zoom = piece.zoom > 1 ? `crop=w=trunc(iw/${piece.zoom}/2)*2:h=trunc(ih/${piece.zoom}/2)*2:x=(iw-ow)/2:y=(ih-oh)*0.35,` : '';
    chains.push(`[t${index}]trim=start_frame=${piece.from}:end_frame=${piece.to},setpts=PTS-STARTPTS,${zoom}scale=${width}:${height}:flags=lanczos,setsar=1,format=yuv420p[p${index}]`);
  });
  const parts = film.pieces.map((_, index) => `[p${index}]`);
  if (film.closing && ground !== null) {
    chains.push(`[${ground}:v]scale=${width}:${height}:flags=bicubic,noise=alls=3:allf=t,setsar=1,format=yuv420p,fps=${fps}[g]`);
    parts.push('[g]');
  }
  chains.push(parts.length > 1 ? `${parts.join('')}concat=n=${parts.length}:v=1:a=0[w]` : `${parts[0]}null[w]`);
  if (cards) chains.push(...cardsGraph(cards, film.frames, width, height));
  // The logo goes over the words' white tile, so the script is drawn first.
  chains.push(`[${cards ? 'k' : 'w'}]ass=${ass}:fontsdir=fonts[a0]`);
  let last = 'a0';
  if (logo !== null && logos.length) {
    chains.push(`[${logo}:v]format=rgba${logos.length > 1 ? `,split=${logos.length}` : ''}${logos.map((_, index) => `[l${index}]`).join('')}`);
    logos.forEach((one, index) => {
      const fades = [one.enter ? `fade=in:st=${one.from.toFixed(3)}:d=${one.enter}:alpha=1` : null, one.leave ? `fade=out:st=${Math.max(0, one.to - one.leave).toFixed(3)}:d=${one.leave}:alpha=1` : null].filter(Boolean);
      // Even sides: ffmpeg may carry the logo with its colours at half size, and there `pad` cannot hold an odd one.
      const [wide, tall] = [one.w, one.h].map((side) => Math.max(2, Math.round(side / 2) * 2));
      chains.push(`[l${index}]scale=${wide}:${tall}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${wide}:${tall}:(ow-iw)/2:(oh-ih)/2:color=black@0${fades.length ? `,${fades.join(',')}` : ''}[m${index}]`);
      chains.push(`[${last}][m${index}]overlay=x=${Math.round(one.x)}:y=${Math.round(one.y)}:eof_action=pass:enable='between(n,${Math.round(one.from * fps)},${Math.round(one.to * fps) - 1})'[o${index}]`);
      last = `o${index}`;
    });
  }
  chains.push(`[${last}]format=yuv420p${tags ? `,${tags}` : ''}[v]`);
  return chains.join(';');
}
