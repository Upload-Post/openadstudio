import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'openads-finish-test-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
after(() => rmSync(dir, { recursive: true, force: true }));

const { FINISH, alignWords, captionPages, closingGround, colourOf, filmAss, finishFilm, gateOf, hearLines, levelsOfSound, misheard, mixFilm, outAt, pictureGraph, piecesOf, placeSound, tonesOf, wavOf, wordsOnSound } = await import('../server/finish.mjs');
const { CANVAS, contrastOf, inSafe } = await import('../server/creative.mjs');
const { checkFilm } = await import('../server/check.mjs');
const { normalizeActed } = await import('../server/script.mjs');

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const json = (path) => JSON.parse(readFileSync(here(path), 'utf8'));
const planOf = (raw, change = () => {}) => {
  change(raw.hooks[0], raw);
  const { plan } = normalizeActed(raw);
  return { plan, hook: plan.hooks[0] };
};
/** The film really made on 22 Dec 2026 (boat.json), and what the listener heard in it, word by word. */
const boat = (change) => planOf(json('./fixtures/films/boat.json'), change);
const HEARD = json('./fixtures/films/boat-heard.json');
const example = (change) => planOf(JSON.parse(/```json\n([\s\S]*?)\n```/.exec(readFileSync(here('../agent/guides/films.md'), 'utf8'))[1]), change);

/** The words of a script as if heard exactly at their times, all of it `late` seconds later. */
const saidAt = (hook, late = 0) =>
  hook.lines.flatMap((line) => {
    const list = line.say.split(/\s+/);
    const each = (line.to - line.from) / list.length;
    return list.map((text, index) => ({ text, from: line.from + index * each + late, to: line.from + (index + 1) * each + late }));
  });
/** How loud a take is, a hundredth of a second at a time: -20 dB in each `[from, to]`, a quiet place outside them. */
const loudIn = (spans, seconds) => Float32Array.from({ length: Math.round(seconds * 100) }, (_, at) => (spans.some(([from, to]) => at / 100 >= from && at / 100 < to) ? -20 : -58 - (at % 3)));
const textOf = (page) => page.rows.map((row) => row.map((word) => word.text).join(' ')).join(' ');
const near = (value, wanted, by = 0.06, why = '') => assert.ok(Math.abs(value - wanted) <= by, `${why} ${value} is not about ${wanted}`);
/** The same numbers each time, as random as a test needs. */
const dice = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// ---------------------------------------------------------------- what was heard

test('the captions follow the words as they are said and keep the script’s spelling', () => {
  const { plan, hook } = boat();
  const film = finishFilm(plan, hook, { take: { seconds: 19, heard: HEARD } });
  const pages = film.captions.map(textOf);
  assert.ok(pages.includes('to Upload-Post.'), 'heard “to upload posts.”');
  assert.ok(pages.includes('twelve social'), 'heard “12 social”');
  assert.ok(pages.some((page) => page.includes('ChatGPT')), 'heard “chat GPT”');
  // “I connected” is said at 6.5 s in the film, not at the 6.6 of the script; “to Upload-Post” at 7.89.
  const at = (text) => film.captions.find((page) => textOf(page).startsWith(text)).from;
  near(at('I connected'), 6.5 - FINISH.caption.lead);
  near(at('to Upload-Post'), 7.89 - FINISH.caption.lead);
  assert.deepEqual(misheard(film), [], 'spelling, a brand heard as two words and a figure are not words said wrong');
});

test('words said later than the script says are shown later', () => {
  const { plan, hook } = example();
  const captions = (late) => finishFilm(plan, hook, { take: { seconds: 16, heard: saidAt(hook, late) } }).captions;
  const [early, late] = [captions(0), captions(0.12)];
  assert.deepEqual(late.map(textOf), early.map(textOf));
  for (const [index, page] of late.entries()) if (index) near(page.from - early[index].from, 0.12, 0.05, textOf(page));
});

test('with nothing heard the script’s own times stand, and nobody is said to have said it wrong', () => {
  const { plan, hook } = example();
  for (const heard of [null, []]) {
    const film = finishFilm(plan, hook, { take: { seconds: 15, heard } });
    assert.deepEqual(film.said.map((line) => [line.from, line.to]), hook.lines.map((line) => [line.from, line.to]));
    assert.deepEqual(misheard(film), []);
  }
});

test('a line nobody heard keeps its place between the ones that were', () => {
  const { hook } = example();
  const heard = saidAt(hook).filter((word) => word.from < 1.6 || word.from >= 3.2);
  const said = hearLines(hook, { heard, seconds: 15 });
  assert.ok(said[1].match < 0.2);
  assert.ok(said[1].from >= said[0].to - 0.01 && said[1].to <= said[2].from + 0.01);
  assert.equal(said[1].words.length, 5, 'and its words have their times all the same');
});

test('the sound says where a voice stops when the transcription stretches a word over the silence', () => {
  const { hook } = example((one) => (one.lines = one.lines.slice(0, 2)));
  const heard = [{ text: 'Your', from: 0, to: 0.3 }, { text: 'phone', from: 0.3, to: 0.6 }, { text: "hasn't", from: 0.6, to: 0.9 }, { text: 'rung', from: 0.9, to: 1.2 }, { text: 'once.', from: 1.2, to: 2.1 }, { text: 'It', from: 2.6, to: 2.8 }, { text: "doesn't", from: 2.8, to: 3.1 }, { text: 'need', from: 3.1, to: 3.3 }, { text: 'to', from: 3.3, to: 3.4 }, { text: 'anymore.', from: 3.4, to: 4 }];
  const [first, second] = hearLines(hook, { heard, levels: loudIn([[0, 1.5], [2.7, 3.9]], 15), seconds: 15 });
  near(first.to, 1.5, 0.03);
  near(second.from, 2.7, 0.03);
  near(second.to, 3.9, 0.03);
});

/** The canoe of 22 Dec 2026: a take whose words were heard in whole seconds, "In a canoe." 0.65 s before it was said. */
const canoe = () => {
  const kept = json('./fixtures/films/canoe-sound.json');
  const { plan, hook } = example((one) => Object.assign(one, { seconds: 17, lines: kept.lines, cards: kept.cards, people: undefined }));
  Object.assign(hook, { lines: kept.lines, cards: kept.cards, seconds: 17 });
  return { plan, hook, take: { seconds: kept.seconds, heard: kept.heard.map(([text, from, to]) => ({ text, from, to })), levels: Float32Array.from(kept.levels, (level) => -level), hop: 0.01 } };
};

test('a transcription that only knows whole seconds is put right by the sound: each word when it is said', () => {
  const { hook, take } = canoe();
  const said = hearLines(hook, take);
  // Read off the sound of the take itself, line by line.
  const real = [[0, 1.56], [1.84, 2.81], [3.15, 4.76], [5.19, 6.08], [6.62, 7.28], [7.43, 10.42], [10.62, 13.57]];
  real.forEach(([from, to], at) => {
    near(said[at].from, from, 0.09, `line ${at + 1} starts`);
    near(said[at].to, to, 0.09, `line ${at + 1} ends`);
  });
  const word = (line, text) => said[line].words.find((one) => one.text === text).from;
  for (const [text, at] of Object.entries({ 'Posts,': 10.62, 'replies,': 11.16, 'stats,': 11.84, 'DMs.': 12.25, No: 12.79 })) near(word(6, text), at, 0.1, text);
  near(word(5, 'Friday.'), 9.92, 0.12, 'Friday');
  // Between two breaths: a word is not laid over a silence to reach the one before it.
  near(word(5, 'In'), 8.33, 0.1, 'In');
  near(word(5, 'I'), 9.08, 0.08, 'I');
  // She laughs before the last line: her words wait for her voice.
  near(word(7, "I'm"), 14.24, 0.12, 'after the laugh');
  near(said[7].to, 16.96, 0.06);
});

test('a line nobody heard keeps its own voice: the lines beside it are not stretched over it', () => {
  const { hook, take } = canoe();
  const whole = hearLines(hook, take);
  for (const gone of whole) {
    const middle = (word) => (word.from + word.to) / 2;
    const said = hearLines(hook, { ...take, heard: take.heard.filter((word) => middle(word) < gone.from - 0.15 || middle(word) > gone.to + 0.15) });
    for (const line of whole.filter((one) => Math.abs(one.line - gone.line) === 1)) line.words.forEach((word, at) => near(said[line.line].words[at].from, word.from, 0.3, `without line ${gone.line + 1}, “${word.text}” of line ${line.line + 1}`));
  }
});

test('the words laid on the sound stay in order, inside the take and near where they were heard, whatever the sound is', () => {
  const { hook, take } = canoe();
  const roll = dice(23);
  for (let round = 0; round < 12; round += 1) {
    const list = alignWords(hook.lines, take.heard.filter(() => roll() > 0.15));
    const levels = Float32Array.from(take.levels, (level) => level + (roll() - 0.5) * 8 * round);
    const got = wordsOnSound(list, levels, 0.01, { loud: -14, gate: -33 });
    assert.deepEqual(got.map((one) => one.text), list.map((one) => one.text));
    let last = 0;
    got.forEach((one, at) => {
      if (list[at].from === null) return assert.equal(one.from, null, 'a word nobody heard is not made up');
      assert.ok(one.from >= last - 1e-9 && one.to > one.from && one.to <= 17.0001, `${one.text} ${one.from} ${one.to} after ${last}`);
      last = one.to;
    });
  }
  assert.deepEqual(wordsOnSound([], take.levels, 0.01, { loud: -14, gate: -33 }), []);
});

test('a line said with other words is reported with what was heard; one said as written is not', () => {
  const { plan, hook } = example();
  const say = (at, text) => {
    const words = text.split(' ');
    const { from, to } = hook.lines[at];
    return [...saidAt(hook).filter((word) => word.from < from - 0.01 || word.from > to - 0.01), ...words.map((word, index) => ({ text: word, from: from + ((to - from) * index) / words.length, to: from + ((to - from) * (index + 1)) / words.length }))].sort((a, b) => a.from - b.from);
  };
  const heard = (at, text) => misheard(finishFilm(plan, hook, { take: { seconds: 15, heard: say(at, text) } }));
  const [wrong, ...more] = heard(3, 'Big fish swim now');
  assert.deepEqual([wrong.line, wrong.say, more.length], [4, 'They do. On Slotly.', 0]);
  assert.match(wrong.heard, /fish/);
  assert.deepEqual(heard(3, 'they do on slot lee'), []);
  assert.deepEqual(heard(4, 'They pick an our and I pickup the sizzors'), []);
});

test('letters are matched one by one: a word split, joined or half heard has the time it was said at', () => {
  const [one, two] = alignWords([{ say: 'Upload-Post works' }], [{ text: 'up', from: 1, to: 1.2 }, { text: 'loadpost', from: 1.2, to: 2 }, { text: 'work', from: 2, to: 2.4 }]);
  assert.deepEqual([one.from, one.to, one.found], [1, 2, 1]);
  near(two.to, 2.5, 0.01, 'the letter not heard is given its time');
  const [gone] = alignWords([{ say: 'Never' }], [{ text: 'xxxx', from: 0, to: 1 }]);
  assert.deepEqual([gone.from, gone.found], [null, 0]);
});

// ---------------------------------------------------------------- the cut

test('dead air is taken out, and what the script asks for stays', () => {
  const { hook } = example((one) => {
    one.lines = [
      { who: 'client', say: 'Your phone hasn’t rung once.', from: 0, to: 1.6 },
      { who: 'barber', say: 'It doesn’t need to anymore.', from: 1.7, to: 3.1 },
      { who: 'client', say: 'And all that quiet?', from: 4.3, to: 5.5 },
    ];
  });
  // Said with two seconds of nothing after the first line, and with the pause of 1.2 s the script wrote after the second.
  const said = [{ from: 0, to: 1.6 }, { from: 3.6, to: 5 }, { from: 6.2, to: 7.4 }];
  const pieces = piecesOf(hook, said, { seconds: 15 });
  assert.equal(pieces.length, 2);
  near((pieces[0].to / 24 - 1.6) + (3.6 - pieces[1].from / 24), FINISH.pause, 0.05, 'the silence left');
  near(outAt(pieces, 6.2) - outAt(pieces, 5), 1.2, 0.01, 'the pause as written');
  near(pieces.at(-1).to / 24, 7.4 + FINISH.tail, 0.05, 'the last picture held, the rest left out');
  assert.deepEqual(pieces.map((piece) => piece.zoom), [1, FINISH.zoom], 'closer after the join, so it reads as a cut');
});

test('no word is ever cut, wherever the silences and however badly it was heard', () => {
  const { plan, hook } = example();
  const roll = dice(11);
  for (let round = 0; round < 150; round += 1) {
    // Each line starts later than written by its own silence, words are lost and their times are off.
    let late = 0;
    const spans = [];
    const lines = hook.lines.map((line) => {
      late += roll() < 0.4 ? roll() * 1.5 : 0;
      spans.push([line.from + late, line.to + late]);
      return { ...line, from: line.from + late, to: line.to + late };
    });
    const seconds = lines.at(-1).to + 2;
    const heard = saidAt({ lines }).filter(() => roll() > 0.1).map((word) => ({ ...word, from: Math.max(0, word.from + (roll() - 0.5) * 0.1), to: word.to + (roll() - 0.5) * 0.1 }));
    const film = finishFilm(plan, hook, { take: { seconds, heard, levels: loudIn(spans, seconds), hop: 0.01 } });
    for (const [from, to] of spans) {
      const inside = film.pieces.find((piece) => piece.from / 24 <= from + 0.06 && piece.to / 24 >= to - 0.06);
      assert.ok(inside, `round ${round}: ${from.toFixed(2)} to ${to.toFixed(2)} is whole in ${JSON.stringify(film.pieces)}`);
    }
    assert.ok(film.seconds < seconds + 2.05);
  }
});

test('what the owner leaves out goes, a zoom can be turned off, and cuts that leave nothing are not made', () => {
  const said = (hook) => hook.lines.map(({ from, to }) => ({ from, to }));
  const pieces = (edit, seconds = 15) => {
    const { hook } = example((one) => (one.edit = edit));
    return piecesOf(hook, said(hook), { seconds });
  };
  const total = (list) => list.reduce((sum, piece) => sum + piece.to - piece.from, 0) / 24;
  const whole = total(pieces(undefined));
  const cut = pieces({ cuts: [[1.7, 3.1]] });
  near(total(cut), whole - 1.4, 0.05);
  near(outAt(cut, 2), 1.7, 0.03, 'a moment left out falls on the join');
  assert.deepEqual(cut.map((piece) => piece.zoom), [1, FINISH.zoom]);
  assert.deepEqual(pieces({ cuts: [[1.7, 3.1]], zoom: false }).map((piece) => piece.zoom), [1, 1]);
  assert.deepEqual(pieces({ cuts: [[4, 5]] }).map((piece) => piece.zoom), [1, 1], 'the camera changes shot there: it is a cut already');
  assert.deepEqual(pieces({ cuts: [[0, 28]] }), pieces(undefined));
  near(total(pieces({ tail: 0.5 })), 12.8 + 0.5, 0.05);
  const { plan, hook } = example((one) => (one.edit = { cuts: [[0, 9], [2, 28]] }));
  assert.doesNotThrow(() => mixFilm(finishFilm(plan, hook), new Float32Array(15 * 1000 * 2), 1000));
});

test('the shots cover the film from the first frame to the last, the closing card after them', () => {
  const { plan, hook } = boat();
  const film = finishFilm(plan, hook, { take: { seconds: 19, heard: HEARD } });
  let at = 0;
  for (const shot of film.shots) {
    near(shot.start, at, 0.002, shot.id);
    at = shot.start + shot.seconds;
  }
  near(at, film.seconds, 0.002);
  assert.deepEqual(film.shots.at(-1), { id: 'end', kind: 'closing', say: null, start: film.shots.at(-1).start, seconds: FINISH.closing });
  assert.deepEqual(film.shots.slice(0, 3).map((shot) => [shot.id, shot.who]), [['l1', 'him'], ['l2', 'him'], ['l3', 'friend']]);
  const open = example((one) => delete one.end);
  assert.equal(finishFilm(open.plan, open.hook).closing, 0);
});

// ---------------------------------------------------------------- the words over the picture

test('the first line is whole on the first frame, one plate shows at a time, and none under the cards', () => {
  for (const [{ plan, hook }, take] of [[boat(), { seconds: 19, heard: HEARD }], [example(), { seconds: 15 }]]) {
    const film = finishFilm(plan, hook, { take });
    assert.equal(film.captions[0].from, 0);
    assert.equal(textOf(film.captions[0]), hook.lines[0].say);
    film.captions.forEach((page, index) => {
      assert.ok(page.to > page.from);
      const next = film.captions[index + 1];
      if (next) assert.ok(page.to <= next.from + 1e-9, `“${textOf(page)}” is gone when “${textOf(next)}” comes in`);
      assert.ok(page.to <= film.cards.from + 1e-9 || page.from >= film.cards.to - 1e-9, `“${textOf(page)}” is not under the cards`);
    });
    // Every other word of the script is read, in its order.
    const covered = film.lines.filter((line) => line.from >= film.cards.from - 0.3 && line.to <= film.cards.to + 0.1).map((line) => line.say);
    assert.equal(film.captions.map(textOf).join(' '), hook.lines.map((line) => line.say).filter((say) => !covered.includes(say)).join(' '));
  }
});

test('a line left without captions has none, and only the key words are lit', () => {
  const { plan, hook } = example((one) => (one.lines[1].caption = false));
  const pages = finishFilm(plan, hook).captions;
  assert.ok(!pages.some((page) => page.line === 1));
  assert.deepEqual(pages[0].rows.flat().filter((word) => word.lit).map((word) => word.text), ['hasn\'t', 'rung', 'once.']);
});

test('a phrase is broken where it breathes, never past a row and never after a small word', () => {
  for (const say of ['I can post, reply to comments, check my DMs and analytics.', 'So what do you do with all that free time?', 'They pick an hour, and I pick up the scissors.']) {
    const texts = say.split(' ');
    const pages = captionPages(texts);
    assert.equal(pages.map(([from, to]) => texts.slice(from, to).join(' ')).join(' '), say);
    for (const [from, to] of pages) {
      assert.ok(to - from <= FINISH.caption.words);
      if (to < texts.length) assert.ok(!/^(a|an|the|to|and|my|with)$/i.test(texts[to - 1]), `“${texts.slice(from, to).join(' ')}”`);
    }
  }
});

test('words said too fast to be read are up together, and what is said a moment before the film turns to who says it waits for them', () => {
  const { plan, hook } = example((one) => {
    one.lines[1].say = "She must've commented on my bike video.";
    delete one.lines[1].key;
  });
  const [before, line] = hook.lines;
  // Each word where a fast talker puts it: "She must've" and "commented" are a quarter of a second each.
  const fast = [0.2, 0.26, 0.32, 0.12, 0.12, 0.24, 0.32];
  let at = line.from;
  const heard = [...saidAt({ lines: [before] }), ...line.say.split(' ').map((text, index) => ({ text, from: at, to: (at += fast[index]) })), ...saidAt({ lines: hook.lines.slice(2) })];
  const pages = (turns, slow = 1) => finishFilm(plan, hook, { take: { seconds: 15, heard: slow === 1 ? heard : saidAt(hook), turns } }).captions.filter((page) => page.line === 1);
  assert.deepEqual(pages([]).map(textOf), ["She must've commented", 'on my bike video.']);
  const [joined, rest] = pages([]);
  assert.ok(joined.em >= FINISH.caption.least && joined.em < rest.em, `${joined.em} px`);
  assert.ok(joined.to - joined.from > 0.6, 'and long enough');
  // The film turns to her two frames after she starts: her words come with her. Turned to well after, they do not wait.
  near(pages([joined.from + 0.09])[0].from, joined.from + 0.09, 0.001, 'with the shot');
  near(pages([joined.from + 0.3])[0].from, joined.from, 0.001, 'no wait for a later one');
});

test('a caption never says words that were cut out by hand, and waiting for the shot never costs one its time', () => {
  // The second line of the example, each word from its own second to the next one's, and what comes after it.
  const told = (say, starts, end, { turns = [], change = () => {}, then = null } = {}) => {
    const { plan, hook } = example((one) => {
      one.lines[1].say = say;
      delete one.lines[1].key;
      delete one.cards;
      change(one);
    });
    const line = (starts) => say.split(' ').map((text, index) => ({ text, from: starts[index], to: starts[index + 1] ?? end }));
    const rest = saidAt({ lines: hook.lines.slice(2) }, then === null ? 0 : then - hook.lines[2].from);
    const film = finishFilm(plan, hook, { take: { seconds: 15, heard: [...saidAt({ lines: [hook.lines[0]] }), ...line(starts), ...rest], turns } });
    return { pages: film.captions.filter((page) => page.line === 1), cards: film.cards };
  };
  const claude = ["It's an AI. Upload-Post, in Claude.", [1.7, 1.85, 1.95, 2.4, 2.95, 3.05], 3.3];
  // The next line comes at once, so "in Claude." is up for a third of a second: too little alone.
  assert.deepEqual(told(...claude, { then: 3.3 }).pages.map(textOf), ["It's an AI.", 'Upload-Post, in Claude.']);
  const cut = (from, to) => told(...claude, { then: 3.3, change: (one) => (one.edit = { cuts: [[from, to]] }) }).pages.map(textOf);
  for (const pages of [cut(2.38, 2.96), cut(2.94, 3.3)]) assert.ok(!pages.includes('Upload-Post, in Claude.'), pages.join(' | '));
  // One short word, two frames of it left after the shot changes: it comes when it is said.
  const [no] = told('No.', [1.7], 1.9, { turns: [1.79], then: 1.9 }).pages;
  near(no.from, 1.66, 0.01);
  assert.ok(no.to - no.from > 0.18);
  // What is said before the first card is not lost under the cards for having waited.
  const carded = (turns) =>
    told('I can post, reply to comments, check my DMs and analytics.', [1.7, 1.88, 2.05, 2.38, 2.8, 2.95, 3.6, 3.8, 3.95, 4.35, 4.5], 5.2, {
      turns,
      then: 5.4,
      change: (one) => (one.cards = { title: 'Slotly', items: [{ title: 'Replied', on: 'reply' }, { title: 'DMs sent', on: 'DMs' }, { title: 'Checked', on: 'analytics' }] }),
    });
  const { cards } = carded([]);
  assert.ok(cards.from > 1.9 && cards.from < 2.1, `the cards come at ${cards.from}`);
  const [first] = carded([cards.from - 0.28]).pages;
  assert.match(textOf(first), /^I can post,/);
  near(first.from, 1.66, 0.01);
  near(first.to, cards.from, 0.01);
});

test('a card comes in as its words are said, the last ones early enough to be read, and all of them leave together before the next line', () => {
  const { plan, hook } = boat();
  const film = finishFilm(plan, hook, { take: { seconds: 19, heard: HEARD } });
  const heardAt = { post: 9.29, comments: 10.23, DMs: 11.62, analytics: 12.17 };
  assert.deepEqual(film.cards.items.map((item) => item.on), Object.keys(heardAt));
  const times = film.cards.items.map((item) => item.from);
  film.cards.items.slice(0, 2).forEach((item) => near(item.from, outAt(film.pieces, heardAt[item.on]), 0.08, item.on));
  for (const item of film.cards.items) assert.ok(item.from <= outAt(film.pieces, heardAt[item.on]) + 0.02, `${item.on} never after its word`);
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  assert.ok(film.cards.from < film.cards.items[0].from, 'the heading first');
  near(film.cards.to, outAt(film.pieces, 13), 0.1);
  assert.ok(film.cards.to - times.at(-1) > 0.98, `the last one is up ${film.cards.to - times.at(-1)} s`);
  assert.equal(film.cards.items.length, new Set(times).size, 'one at a time');
});

test('the cards wait for the end of what is said before them, and four on one word come each with its own name', () => {
  const { plan, hook, take } = canoe();
  const film = finishFilm(plan, hook, { take });
  const friday = film.lines[5];
  assert.ok(film.cards.from >= friday.to - 0.001, `the heading comes at ${film.cards.from}, Friday ends at ${friday.to}`);
  assert.ok(film.cards.from <= film.cards.items[0].from);
  const { plan: other, hook: wedding } = example((one) => {
    one.lines[3] = { ...one.lines[3], say: 'Our clip hit TikTok, Instagram and YouTube.', from: 5, to: 8, key: undefined };
    one.lines[4] = { ...one.lines[4], from: 8.1, to: 9.5 };
    one.cards.items = ['Our clip', 'TikTok', 'Instagram', 'YouTube'].map((title) => ({ on: 'Our clip', title, line: 'Published' }));
  });
  const times = finishFilm(other, wedding, { take: { seconds: 15, heard: saidAt(wedding) } }).cards.items.map((item) => [item.title, item.from]);
  const words = saidAt(wedding);
  for (const [title, from] of times.slice(0, 3)) near(from, words.find((word) => word.text.startsWith(title.split(' ')[0]) && word.from > 4.9).from - 0.05, 0.12, title);
});

test('the cards leave with the shot when it changes about then, and nothing of their line is written over the next one', () => {
  const { plan, hook, take } = canoe();
  const written = (film) => film.captions.filter((page) => page.from >= film.cards.to).map((page) => page.rows.flat().map((word) => word.text).join(' '));
  const alone = finishFilm(plan, hook, { take });
  // The film changes to her 0.3 s before the cards would leave, while he ends "No scrolling."
  const film = finishFilm(plan, hook, { take: { ...take, turns: [6.291667, 7.416667, 13.416667] } });
  near(film.cards.to, outAt(film.pieces, 13.416667), 0.001, 'with the shot:');
  assert.ok(film.cards.to < alone.cards.to - 0.2 && film.cards.to < film.cards.ends.to);
  assert.deepEqual(film.cards.items.map((item) => item.from), alone.cards.items.map((item) => item.from), 'each still comes with its word');
  assert.deepEqual(written(film), written(alone));
  assert.ok(written(film)[0].startsWith('I'), written(film)[0]);
  // One that changes long before or after is not theirs, nor one that would leave the last card no time to be read.
  for (const turns of [[11], [12.6], [15], []]) assert.equal(finishFilm(plan, hook, { take: { ...take, turns } }).cards.to, alone.cards.to, turns.join());
  // A moment later: they wait for it, so there are no frames with nothing on them.
  near(finishFilm(plan, hook, { take: { ...take, turns: [13.77] } }).cards.to, outAt(film.pieces, 13.77), 0.001, 'they wait:');
});

test('a line left out by hand is neither written nor shown on cards, nor told as said wrong; half of it keeps the cards that are said', () => {
  const { plan, hook } = boat();
  const film = (cuts) => finishFilm(plan, { ...hook, edit: { cuts } }, { take: { seconds: 19, heard: HEARD } });
  const gone = film([[9.05, 12.95]]);
  assert.equal(gone.cards, null);
  assert.ok(!/post,|comments|analytics/.test(gone.captions.map(textOf).join(' ')), gone.captions.map(textOf).join(' | '));
  assert.deepEqual(gone.lines.map((line) => line.line), [0, 1, 2, 3, 5, 6]);
  assert.deepEqual([misheard(gone), gone.shots.filter((shot) => shot.kind === 'scene').length], [[], 6]);
  gone.captions.forEach((page, at) => assert.ok(page.to - page.from > 0.3, `nothing flashes where it was: ${textOf(page)} ${at}`));
  assert.deepEqual(film([[11.3, 12.95]]).cards.items.map((item) => item.title), ['Post', 'Comments'], 'the others are not said any more');
});

test('cards with no time to be read are not drawn: their line is written as any other', () => {
  const film = (to) => {
    const { plan, hook } = example((one) => {
      one.lines[0] = { ...one.lines[0], say: 'Post it.', to, key: undefined };
      one.lines[1].from = to + 0.02;
      one.cards.items = [{ on: 'Post', title: 'Post' }];
    });
    return finishFilm(plan, hook, { take: { seconds: 15, heard: saidAt(hook) } });
  };
  assert.ok(film(1.2).cards, 'there is time');
  const short = film(0.7);
  assert.equal(short.cards, null, 'it would only flash');
  assert.equal(textOf(short.captions[0]), 'Post it.');
});

test('words are gone when the film shows somebody else, and what is quiet after the cards stays for the last one to be read', () => {
  const { plan, hook } = example();
  const film = (turns) => finishFilm(plan, hook, { take: { seconds: 15, heard: saidAt(hook), turns } }).captions;
  const first = (pages) => pages.find((page) => textOf(page).startsWith('Your phone')).to;
  near(first(film([])), 1.66, 0.03, 'till the next words');
  near(first(film([1.55])), 1.55, 0.001, 'with the shot');
  near(first(film([0.9])), 1.66, 0.03, 'a change in the middle of what they say takes nothing away');
  // Two seconds of silence after the line of the cards, and after another one: more of it stays after the cards.
  const said = hook.lines.map(({ from, to }, at) => ({ from: from + (at > 4 ? 2 : 0), to: to + (at > 4 ? 2 : 0) }));
  const left = (list, line) => outAt(piecesOf(hook, list, { seconds: 17 }), list[line + 1].from) - outAt(piecesOf(hook, list, { seconds: 17 }), list[line].to);
  near(left(said, 4), FINISH.cards.after, 0.05, 'after the cards');
  const other = hook.lines.map(({ from, to }, at) => ({ from: from + (at > 1 ? 2 : 0), to: to + (at > 1 ? 2 : 0) }));
  near(left(other, 1), FINISH.pause, 0.05, 'after any other');
});

test('the closing card stays as long as it is asked to, two seconds when nobody says', () => {
  const { plan, hook } = boat();
  const closing = (edit) => finishFilm(plan, { ...hook, edit }, { take: { seconds: 19, heard: HEARD } }).closing / 24;
  assert.deepEqual([closing(null), closing({ end: 3 })], [2, 3]);
});

test('a card on the last word of a line does not swallow the next one', () => {
  const { plan, hook } = example((one) => {
    one.lines[3] = { ...one.lines[3], say: 'They do it all on it.', key: undefined };
    one.lines[4].from = 6.35;
    one.cards.items = [{ on: 'on it', title: 'All in it' }];
  });
  // The word is said in the last tenth of a second of its line.
  const heard = saidAt(hook).map((word) => (word.text === 'it.' && word.from < 6.4 ? { ...word, from: 6.2, to: 6.3 } : word.text === 'on' && word.from < 6.4 ? { ...word, from: 6.12, to: 6.2 } : word));
  const film = finishFilm(plan, hook, { take: { seconds: 15, heard } });
  assert.ok(film.captions.map(textOf).join(' ').includes('They pick an hour,'), film.captions.map(textOf).join(' | '));
});

test('everything drawn stays inside the part of the screen TikTok leaves clear, however long the words and the names', () => {
  const long = ['Donaudampfschifffahrtsgesellschaftskapitän', 'incomprehensibilities', 'Upload-Post', 'electroencefalografista', 'a', 'WWWWWWWWWWWWWWWWWWWWWWWWWWWWWW'];
  const brand = { name: 'The Very Long Name Of A Company With Many Partners', color: '#0A1A5C', logo: { width: 900, height: 120 } };
  const roll = dice(5);
  const some = (count) => Array.from({ length: count }, () => long[Math.floor(roll() * long.length)]).join(' ');
  for (let round = 0; round < 60; round += 1) {
    const { plan, hook } = example((one) => {
      for (const line of one.lines) Object.assign(line, { say: some(1 + Math.floor(roll() * 6)), key: undefined });
      one.cards = { title: some(2), tag: some(1), items: one.lines.slice(2, 6).map((line) => ({ on: line.say.split(' ')[0], title: some(1), line: some(2) })) };
      one.end = { title: some(1), second: some(2), button: some(2), url: 'https://www.the-very-long-name-of-a-company.example/with/a/page/inside' };
    });
    const film = finishFilm(plan, hook, { brand, notice: some(3) });
    const { ass, logos } = filmAss(film);
    assert.deepEqual(checkFilm(film, ass).filter((finding) => finding.id === 'outside-safe').map((finding) => finding.what), []);
    for (const logo of logos) assert.ok(inSafe(logo), JSON.stringify(logo));
  }
});

test('a word wider than the picture is shown in parts, whole, one after another', () => {
  const word = 'W'.repeat(40);
  const { plan, hook } = example((one) => (one.lines[1].say = `So ${word} then`));
  const pages = finishFilm(plan, hook).captions.filter((page) => page.line === 1);
  const parts = pages.filter((page) => textOf(page).startsWith('W'));
  assert.ok(parts.length > 1);
  assert.equal(parts.map(textOf).join(''), word);
  for (const [index, page] of pages.entries()) if (index) assert.ok(page.from >= pages[index - 1].to - 1e-9);
  const japanese = example((one, raw) => ((raw.language = 'ja'), (one.lines[1].say = 'もう電話に出る必要はないんです、全部ここで予約できます')));
  const signs = finishFilm(japanese.plan, japanese.hook).captions.filter((page) => page.line === 1);
  assert.ok(signs.length > 1 && signs.every((page) => [...textOf(page)].length * page.em <= FINISH.caption.width + 1), 'a language without spaces too');
});

test('an address too long for the card is where the site is, whole', () => {
  const drawn = (url) => {
    const { plan, hook } = example((one) => (one.end.url = url));
    return filmAss(finishFilm(plan, hook)).ass;
  };
  assert.match(drawn('https://www.upload-post.com/'), /}www\.upload-post\.com\n/);
  assert.match(drawn('booking.the-corner-barbershop.example/book/now/and/save/10'), /}booking\.the-corner-barbershop\.example\n/);
});

test('a word of the plan is drawn as letters, never obeyed as an order to the drawing', () => {
  const { plan, hook } = example((one) => {
    one.lines[1].say = 'It {\\p1} does\\N not.';
    one.end.title = '{\\fs900}Big';
    one.cards.title = 'A{\\pos(0,0)}B';
  });
  const { ass } = filmAss(finishFilm(plan, hook, { notice: 'x\nDialogue: 99' }));
  for (const line of ass.split('\n').filter((row) => row.startsWith('Dialogue: '))) assert.ok(!/\\fs900|\\pos\(0,0\)|does\\N/.test(line), line);
  assert.equal(ass.split('\n').filter((row) => row.startsWith('Dialogue: 99')).length, 0);
});

test('nothing says it is made with AI unless the film is given those words', () => {
  const { plan, hook } = example();
  assert.ok(!/Notice,,/.test(filmAss(finishFilm(plan, hook)).ass));
  assert.match(filmAss(finishFilm(plan, hook, { notice: 'Made with AI' })).ass, /Notice,,.*Made with AI/);
});

// ---------------------------------------------------------------- the colours and the closing card

test('the colour is the plan’s, else the brand’s, and white words can be read on it whatever it is', () => {
  assert.equal(colourOf({ look: { field: 'lime' } }, { color: '#112233' }), '#C6F432');
  assert.equal(colourOf({ look: { field: '#FF8800' } }, { color: '#112233' }), '#FF8800');
  assert.equal(colourOf({}, { color: '#112233' }), '#112233');
  assert.equal(colourOf({}, null), null);
  for (const colour of ['#FFD60A', '#C6F432', '#5CE1E6', '#FF0000', '#0000FF', '#00FF00', '#808080', '#000000', null, 'red', '{}']) {
    const tones = tonesOf(colour);
    assert.ok(contrastOf(tones.strong, '#FFFFFF') >= 5, String(colour));
    assert.ok(contrastOf(tones.ink, '#FFFFFF') >= 8, String(colour));
    assert.ok(contrastOf(tones.soft, tones.deep) >= 8, String(colour));
  }
});

test('the ground of the closing card moves slowly and stays dark enough for white words', () => {
  const [width, height, count] = [54, 96, 3];
  const ground = closingGround(210, { width, height, count });
  assert.equal(ground.length, width * height * 3 * count);
  const frame = (at) => ground.subarray(at * width * height * 3, (at + 1) * width * height * 3);
  assert.notDeepEqual(frame(0), frame(2));
  assert.deepEqual(closingGround(210, { width, height, count: 1 }), Buffer.from(frame(0)));
  // Behind the title (the middle of the card), at most a third as bright as white.
  let sum = 0;
  for (let y = 34; y < 46; y += 1) for (let x = 6; x < 48; x += 1) sum += frame(0)[(y * width + x) * 3 + 1];
  assert.ok(sum / (12 * 42) < 85);
});

// ---------------------------------------------------------------- the sound

const RATE = 8000;
/** A take where each `[from, to, loud]` is a voice, over the faint sound of a place. */
const takeOf = (seconds, voices) => {
  const samples = new Float32Array(seconds * RATE * 2);
  for (let i = 0; i < samples.length / 2; i += 1) {
    const t = i / RATE;
    const voice = voices.find(([from, to]) => t >= from && t < to);
    const value = 0.002 * Math.sin(i * 0.9) + (voice ? voice[2] * Math.sin(2 * Math.PI * 200 * t) : 0);
    samples[2 * i] = value;
    samples[2 * i + 1] = value;
  }
  return samples;
};
const loudness = (samples, from, to) => {
  let sum = 0;
  const [start, end] = [Math.round(from * RATE), Math.round(to * RATE)];
  for (let i = start; i < end; i += 1) sum += samples[2 * i] ** 2;
  return 10 * Math.log10(sum / (end - start) + 1e-12);
};

test('speech is told from quiet by how loud it is, and not at all when there is no difference', () => {
  const { gate, quiet, loud } = gateOf(loudIn([[1, 3]], 6));
  assert.ok(quiet < gate && gate < loud);
  assert.equal(gateOf(new Float32Array(500).fill(-30)), null);
  assert.equal(gateOf(null), null);
  const mono = new Float32Array(RATE).fill(0);
  for (let i = RATE / 2; i < RATE; i += 1) mono[i] = 0.5 * Math.sin(i);
  const levels = levelsOfSound(mono, RATE);
  assert.equal(levels.length, 100);
  assert.ok(levels[20] < -80 && Math.abs(levels[80] - 20 * Math.log10(0.5 / Math.SQRT2)) < 1);
});

test('the sound is as long as the picture, each line where it is seen, the quieter voice brought up a little', () => {
  const { plan, hook } = example();
  const spans = hook.lines.map((line) => [line.from, line.to, line.who === 'client' ? 0.4 : 0.1]);
  const samples = takeOf(15, spans);
  const mono = samples.filter((_, index) => index % 2 === 0);
  const film = finishFilm(plan, hook, { take: { seconds: 15, levels: levelsOfSound(mono, RATE), hop: 0.01 } });
  const mixed = mixFilm(film, samples, RATE, { levels: levelsOfSound(mono, RATE), pops: false });
  assert.equal(mixed.length, Math.round(film.seconds * RATE) * 2);
  const heard = film.lines.map((line) => loudness(mixed, line.from + 0.1, line.to - 0.1));
  const loud = loudness(samples, 0.1, 1.5);
  hook.lines.forEach((line, index) => near(heard[index], line.who === 'client' ? loud : loud - 20 * Math.log10(4) + FINISH.even, 0.7, line.say));
  assert.ok(mixed.every((value) => Number.isFinite(value) && Math.abs(value) <= 1));
  // The place goes on under the closing card instead of a hole, and fades.
  const card = film.filmed / 24;
  assert.ok(loudness(mixed, card + 0.3, card + 0.9) > -70);
  assert.ok(loudness(mixed, film.seconds - 0.05, film.seconds) < loudness(mixed, card + 0.3, card + 0.9));
});

test('a join makes no click and each card a soft pop', () => {
  const { plan, hook } = example((one) => (one.edit = { cuts: [[1.7, 3.1], [6.5, 7]] }));
  const samples = new Float32Array(15 * RATE * 2).fill(0.5);
  const film = finishFilm(plan, hook);
  const quiet = mixFilm(film, samples, RATE, { pops: false });
  for (const piece of film.pieces.slice(1)) {
    const at = Math.round((piece.at / 24) * RATE);
    assert.ok(Math.abs(quiet[2 * at]) < 0.02 && Math.abs(quiet[2 * (at - 1)]) < 0.02, 'silent for an instant at the join');
  }
  const popped = mixFilm(film, samples, RATE);
  for (const item of film.cards.items) {
    const at = Math.round((item.from + 0.01) * RATE);
    let most = 0;
    for (let i = at; i < at + 200; i += 1) most = Math.max(most, Math.abs(popped[2 * i] - quiet[2 * i]));
    assert.ok(most > 0.005 && most < 0.1, item.title);
  }
});

test('the sound of the place goes on under the closing card without coming round again, whatever was heard in the silences', () => {
  const rate = 16_000;
  const roll = dice(7);
  // Ten seconds of a breeze at about -50 dB, two lines, and in the silence between them a loud laugh and a breath.
  const mono = Float32Array.from({ length: 10 * rate }, () => (roll() - 0.5) * 0.011);
  const add = (from, to, how) => {
    for (let i = Math.round(from * rate); i < Math.round(to * rate); i += 1) mono[i] += how(i / rate);
  };
  add(0, 2, (t) => 0.3 * Math.sin(2 * Math.PI * 180 * t));
  add(5, 6, (t) => 0.3 * Math.sin(2 * Math.PI * 180 * t));
  add(2.6, 3.1, (t) => 0.2 * Math.sin(2 * Math.PI * 300 * t));
  add(3.5, 3.7, () => (roll() - 0.5) * 0.06);
  const film = { said: [{ from: 0, to: 2 }, { from: 5, to: 6 }] };
  const levels = levelsOfSound(mono, rate);
  const place = placeSound(film, mono, levels, 0.01, rate, 3 * rate);
  assert.equal(place.length, 3 * rate);
  const level = (from, to) => 20 * Math.log10(Math.hypot(...place.slice(from * rate, to * rate)) / Math.sqrt((to - from) * rate));
  const breeze = 20 * Math.log10(0.011 / Math.sqrt(12));
  for (const at of [0, 0.5, 1, 1.5, 2, 2.5]) near(level(at, at + 0.5), breeze, 2.5, 'as loud as the breeze, all along:');
  // Heard again later, at any distance a loop could have, it is never the same: the loop of 0.18 s of 22 Dec was 0.98 alike.
  const power = place.reduce((sum, value) => sum + value * value, 0);
  for (let lag = Math.round(0.03 * rate); lag < 1.5 * rate; lag += 8) {
    let alike = 0;
    for (let i = 0; i + lag < place.length; i += 1) alike += place[i] * place[i + lag];
    assert.ok(Math.abs(alike / power) < 0.1, `${lag / rate} s later it is ${(alike / power).toFixed(2)} alike`);
  }
  assert.deepEqual(placeSound(film, mono, levels, 0.01, rate, 500), placeSound(film, mono, levels, 0.01, rate, 500), 'a film cut twice sounds the same');
  assert.equal(placeSound({ said: [{ from: 0, to: 10 }] }, mono, levels, 0.01, rate, 500), null, 'they never stop talking');
  assert.equal(placeSound(film, new Float32Array(10 * rate), new Float32Array(1000).fill(-100), 0.01, rate, 500), null, 'digital silence is no place');
});

test('samples are written as a WAV any program reads', () => {
  const wav = wavOf(Float32Array.from([0, 1, -1, 2]), 48000);
  assert.deepEqual([wav.toString('latin1', 0, 4), wav.toString('latin1', 8, 16), wav.readUInt32LE(24), wav.readUInt16LE(22), wav.readUInt32LE(40), wav.length], ['RIFF', 'WAVEfmt ', 48000, 2, 8, 52]);
  assert.deepEqual([44, 46, 48, 50].map((at) => wav.readInt16LE(at)), [0, 32767, -32767, 32767], 'too loud is as loud as it goes');
});

// ---------------------------------------------------------------- the picture

test('the picture is put together from the frames that are kept, the ground of the card after them', () => {
  const { plan, hook } = example((one) => (one.edit = { cuts: [[1.7, 3.1]] }));
  const film = finishFilm(plan, hook);
  const graph = pictureGraph(film, { ground: 2, logo: 3, logos: [{ x: 200, y: 300, w: 98, h: 49, from: 12, to: 14, enter: 0.1, leave: 0.1 }], ass: 'x.ass' });
  const kept = [...graph.matchAll(/trim=start_frame=(\d+):end_frame=(\d+)/g)].map(([, from, to]) => to - from);
  assert.equal(kept.reduce((sum, count) => sum + count, 0), film.filmed);
  assert.ok(graph.includes('concat=n=3:v=1:a=0') && graph.includes(`scale=${CANVAS.width}:${CANVAS.height}`));
  // A logo of 98 by 49 px once stopped the finish of a film already paid for: `pad` takes no odd side here.
  const sides = [...graph.matchAll(/pad=(\d+):(\d+)/g)].flatMap(([, wide, tall]) => [Number(wide), Number(tall)]);
  assert.ok(sides.length && sides.every((side) => side % 2 === 0), sides.join());
  // Each name made in the graph is used once, and each one used was made.
  const names = [...graph.matchAll(/\[([a-z]\d*)\]/g)].map(([, name]) => name);
  for (const name of new Set(names)) assert.equal(names.filter((other) => other === name).length, name === 'v' ? 1 : 2, name);
});
