import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * Films in the alphabets our own font does not have: their words are readable, in the order they are read, and inside
 * what they are written on. First what is worked out, then the same films drawn by the ffmpeg of this computer.
 */

const dir = mkdtempSync(join(tmpdir(), 'openads-letters-test-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
globalThis.fetch = async (url) => {
  throw new Error(`No test may reach the network (${url}).`);
};
after(() => rmSync(dir, { recursive: true, force: true }));

const { FINISH, filmAss, finishFilm } = await import('../server/finish.mjs');
const { cutFilm } = await import('../server/shoot.mjs');
const { filmFindings, filmKey, normalizeActed, takeKey, wordsAt } = await import('../server/script.mjs');
const { ffmpeg, videoTools } = await import('../server/media.mjs');
const { planOf, scene } = await import('./fixtures/web-helper/business.mjs');

const tools = await videoTools({ refresh: true });
const needsFfmpeg = { skip: tools.ok ? false : 'ffmpeg is not installed' };

/** The same small scene in each: three lines, the word lit in the first, a card and its line, and the closing card. */
const SAID = {
  ar: ['هاتفي هادئ طوال اليوم.', 'من يحجز المواعيد إذن؟', 'هم، على Slotly.', 'هم يحجزون', 'من رابطك', 'مكالمات أقل.', 'المزيد من القصات.', 'ابدأ مجانا', 'هادئ'],
  he: ['הטלפון שלי שקט כל היום.', 'אז מי קובע את התורים?', 'הם, על Slotly.', 'הם קובעים', 'מהקישור שלך', 'פחות שיחות.', 'יותר תספורות.', 'להתחיל בחינם', 'שקט'],
  hi: ['मेरा फ़ोन पूरे दिन शांत रहा।', 'तो बुकिंग कौन करता है?', 'वे खुद, Slotly पर।', 'वे बुक करते हैं', 'आपके लिंक से', 'कम कॉल।', 'ज़्यादा कटिंग।', 'मुफ़्त शुरू करें', 'शांत'],
  th: ['โทรศัพท์ของฉันเงียบทั้งวัน', 'แล้วใครเป็นคนจองคิว?', 'ลูกค้าจองเองบนSlotly', 'ลูกค้าจองเอง', 'จากลิงก์ของคุณ', 'สายน้อยลง', 'ตัดผมมากขึ้น', 'เริ่มฟรี', 'เงียบ'],
  ja: ['今日は電話がまったく鳴らないんです。', '予約は誰が入れるの?', 'お客さんがSlotlyで。', 'お客さんが予約', 'リンクから', '電話は少なく。', 'カットはもっと。', '無料で始める', '電話'],
  ko: ['오늘 하루 종일 전화가 조용해요.', '그럼 예약은 누가 해요?', '손님이 Slotly 에서요.', '손님이 예약해요', '당신의 링크에서', '전화는 적게.', '머리는 더 많이.', '무료로 시작하기', '조용해요'],
  zh: ['我的电话一整天都没响过。', '那谁来安排预约呢?', '客人自己在Slotly上约。', '客人自己预约', '从你的链接', '电话少一点。', '理发多一点。', '免费开始', '电话'],
  el: ['Το τηλέφωνό μου ήταν ήσυχο όλη μέρα.', 'Και ποιος κλείνει ραντεβού;', 'Εκείνοι, στο Slotly.', 'Κλείνουν μόνοι', 'Από το λινκ', 'Λιγότερα.', 'Περισσότερα.', 'Ξεκίνα δωρεάν', 'ήσυχο'],
  ru: ['Мой телефон молчал весь день.', 'А кто записывает людей?', 'Они сами, в Slotly.', 'Онлайн-запись', 'По вашей ссылке', 'Меньше звонков.', 'Больше стрижек.', 'Начать бесплатно', 'молчал'],
};
const BRAND = { name: 'Slotly', color: '#4F46E5' };
function filmOf(language, change = {}) {
  const [a, b, c, card, line, title, second, button, key] = SAID[language];
  const hook = scene('odd', {
    lines: [
      { who: 'ana', say: a, from: 0, to: 1.7, how: 'pleased', key },
      { who: 'friend', say: b, from: 1.8, to: 3 },
      { who: 'ana', say: c, from: 3.1, to: 4.4 },
    ],
    cards: { title: 'Slotly', items: [{ on: 'Slotly', title: card, line }] },
    end: { title, second, button, url: 'slotly.example' },
    ...change,
  });
  const { plan, notes } = normalizeActed({ ...planOf(hook), language });
  assert.deepEqual(notes, []);
  return { plan, hook: plan.hooks[0] };
}
/** A letter of an alphabet our font does not have. */
const THEIRS = /[\p{L}--[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Common}\p{Script=Inherited}]]/v;
/** What is written in a script: `[{ style, layer, from, to, body, text }]`, without the shapes. */
const written = (ass) =>
  ass
    .split('\n')
    .map((line) => /^Dialogue: (\d+),([^,]+),([^,]+),([^,]+),[^,]*,\d+,\d+,\d+,[^,]*,(.*)$/.exec(line))
    .filter(Boolean)
    .map(([, layer, from, to, style, body]) => ({ layer: Number(layer), from, to, style, body, text: body.replace(/\{[^}]*\}/g, '').replace(/[\u200f\u00a0]/g, ''), shape: /\\p1/.test(body) }));

test('letters of another alphabet are set with nothing between them, or ffmpeg draws them one by one', () => {
  for (const language of Object.keys(SAID)) {
    const { plan, hook } = filmOf(language);
    const lines = written(filmAss(finishFilm(plan, hook, { brand: BRAND })).ass).filter((line) => !line.shape);
    const all = lines.map((line) => line.text).join('\n');
    const [first, , , card, , title, , button] = SAID[language];
    for (const word of [first.split(' ')[0].slice(0, 3), card.slice(0, 4), title.slice(0, 4), button.slice(0, 3)]) assert.ok(all.includes(word), `${language}: “${word}” is written`);
    for (const { body, text } of lines) {
      let apart = 0;
      let back = false;
      for (const [, tags, letters] of body.matchAll(/\{([^}]*)\}([^{]*)/g)) {
        for (const [, by] of tags.matchAll(/\\fsp(-?[\d.]+)/g)) apart = Number(by);
        if (/\\fe-1/.test(tags)) back = true;
        if (THEIRS.test(letters)) assert.equal(apart, 0, `${language}: “${text}” is set with ${apart} between its letters`);
      }
      // Arabic and Hebrew are read from the right, with a name in Latin letters inside them or not.
      assert.equal(back, /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(text), `${language}: “${text}”`);
    }
  }
});

test('where there are no spaces a caption breaks between two words, and the key words light up alone', () => {
  for (const [language, never] of [['ja', ['電|話', 'まった|く', '予|約']], ['zh', ['电|话', '整|天', '安|排', '预|约']], ['th', ['โทร|ศัพท์', 'เงี|ยบ', 'ลูก|ค้า']]]) {
    const { plan, hook } = filmOf(language);
    const { captions } = finishFilm(plan, hook, { brand: BRAND });
    const text = (row) => row.map((word, at) => `${at && !word.glued ? ' ' : ''}${word.text}`).join('');
    // Nothing is lost or doubled, whatever way it is broken.
    for (const [index, line] of hook.lines.entries()) {
      const said = captions.filter((page) => page.line === index).flatMap((page) => page.rows.map(text)).join('');
      const over = index === 2 ? said : line.say; // the last page of the last line gives way to the cards
      assert.equal(said.replaceAll(' ', ''), over.replaceAll(' ', ''), language);
    }
    const breaks = captions.flatMap((page) => page.rows.map(text)).join('|');
    for (const word of never) assert.ok(!breaks.includes(word), `${language}: ${breaks} breaks inside a word (${word})`);
    // Of the first one who speaks: what the second says is all in a colour of its own.
    const lit = captions.filter((page) => page.line === 0).flatMap((page) => page.rows.flat()).filter((word) => word.lit).map((word) => word.text);
    assert.deepEqual(lit, [SAID[language][8]], language);
  }
});

test('a word is found in a line of an alphabet with no spaces, for its card and to be lit', () => {
  assert.deepEqual(wordsAt('They do, on Slotly.', 'on Slotly'), { from: 2, to: 4 });
  for (const [say, word] of [['お客さんがSlotlyで。', 'Slotly'], ['ลูกค้าจองเองบนSlotly', 'Slotly'], ['客人自己在Slotly上约。', 'Slotly'], ['今日は電話がまったく鳴らないんです。', '電話'], ['我的电话一整天都没响过。', '一整天'], ['โทรศัพท์ของฉันเงียบทั้งวัน', 'ทั้งวัน']]) assert.ok(wordsAt(say, word), `“${word}” in “${say}”`);
  assert.equal(wordsAt('今日は電話がまったく鳴らないんです。', '予約'), null);
  // Its card waits for the word, and does not come at the start of the line.
  const { plan, hook } = filmOf('ja');
  const { cards } = finishFilm(plan, hook, { brand: BRAND });
  assert.equal(cards.items.length, 1);
  assert.ok(cards.items[0].from > hook.lines[2].from + 0.3, `the card is up at ${cards.items[0].from} s`);
  // And the words of a line are counted: this one has more than one, though it has no space.
  assert.ok(!filmFindings(plan, hook).some((finding) => finding.id === 'few-words'));
});

test('only the films with other letters are cut again: every other video stays as it is', () => {
  const { plan, hook } = filmOf('ko');
  const english = { ...hook, lines: hook.lines.map((line, at) => ({ who: line.who, say: ['Café, ¿no? “Weiß”', 'Điện thoại', 'They do.'][at], from: line.from, to: line.to })), cards: null, end: { title: 'Fewer calls.', button: 'Start free', url: 'slotly.example' } };
  const { plan: plain } = normalizeActed({ ...planOf(english), language: 'en' });
  // The name this film had before other alphabets were set apart.
  assert.equal(takeKey(plain, plain.hooks[0]), 'cfbf2f4ce0b0bb4f2cfa');
  assert.equal(filmKey(plain, 'odd', { name: 'Slotly', color: '#4F46E5' }), '8788f11af10460d2e27a');
  assert.notEqual(filmKey(plain, 'odd', { name: 'Slotly', color: '#4F46E5' }), filmKey(plain, 'odd', { name: 'スロットリー', color: '#4F46E5' }));
  assert.ok(filmKey(plan, 'odd'));
});

// ---------------------------------------------------------------- drawn by this computer

/** Where the ink of each thing in a script goes, in px of the picture: every one drawn alone, settled and white, at half size. */
async function inkOf(ass, work) {
  const head = ass.split('\n').filter((line) => !line.startsWith('Dialogue: '));
  const things = written(ass);
  const time = (second) => `0:00:${String(second).padStart(2, '0')}.00`;
  const lines = things.map(({ body, style }, at) => {
    const still = body
      .replace(/\\move\([^,]+,[^,]+,([^,]+),([^,]+)[^)]*\)/g, '\\pos($1,$2)')
      .replace(/\\fad\([^)]*\)|\\blur[\d.]+/g, '')
      .replace(/\\1c&H[0-9A-F]{6}&/g, '\\1c&HFFFFFF&')
      .replace(/\\1a&H[0-9A-F]{2}&/g, '');
    return `Dialogue: 0,${time(at)},${time(at + 1)},${style},,0,0,0,,${still}`;
  });
  writeFileSync(join(work, 'ink.ass'), `${[...head.filter(Boolean), ...lines].join('\n')}\n`);
  await ffmpeg(['-f', 'lavfi', '-i', `color=black:s=540x960:r=1:d=${things.length}`, '-vf', 'ass=ink.ass:fontsdir=fonts,format=gray', '-f', 'rawvideo', 'ink.gray'], { cwd: work });
  const all = readFileSync(join(work, 'ink.gray'));
  return things.map((thing, index) => {
    const lit = (x, y) => all[(index * 960 + y) * 540 + x] > 90;
    const box = { left: 540, right: -1, top: 960, bottom: -1 };
    for (let y = 0; y < 960; y += 1) {
      for (let x = 0; x < 540; x += 1) {
        if (!lit(x, y)) continue;
        box.left = Math.min(box.left, x);
        box.right = Math.max(box.right, x);
        box.top = Math.min(box.top, y);
        box.bottom = y;
      }
    }
    // How many separate pieces it is seen as, and how tall the one on the far left is.
    let pieces = 0;
    let before = false;
    const tall = [];
    for (let x = box.left; x <= box.right; x += 1) {
      const rows = Array.from({ length: 960 }, (_, y) => y).filter((y) => lit(x, y));
      if (rows.length && !before) pieces += 1;
      if (rows.length) tall[pieces - 1] = Math.max(tall[pieces - 1] ?? 0, rows.at(-1) - rows[0] + 1);
      before = rows.length > 0;
    }
    return { ...thing, pieces, first: 2 * (tall[0] ?? 0), left: 2 * box.left, right: 2 * box.right + 2, top: 2 * box.top, bottom: 2 * box.bottom + 2 };
  });
}

/** What a finished film says about itself, cut as OpenAdStudio cuts it. */
async function cut(language, { plan, hook }) {
  const work = join(dir, `work-${language}`);
  mkdirSync(work, { recursive: true });
  cpSync(fileURLToPath(new URL('../assets/fonts', import.meta.url)), join(work, 'fonts'), { recursive: true });
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=teal:s=72x128:r=10:d=8', '-pix_fmt', 'yuv420p', 'take.mp4'], { cwd: work });
  const { ass } = await cutFilm(plan, hook, { source: join(work, 'take.mp4'), brand: BRAND, draft: true, work, level: async (from, to) => cpSync(join(work, from), join(work, to)), draw: async () => null });
  return { ass, work };
}
const none = (error) => /No font on this computer has/.test(error.message);

for (const language of Object.keys(SAID)) {
  test(`a film with ${new Intl.DisplayNames('en', { type: 'language' }).of(language)} words is drawn inside its plates, its cards and its button`, needsFfmpeg, async (t) => {
    let made;
    try {
      made = await cut(language, filmOf(language));
    } catch (error) {
      if (!none(error)) throw error;
      return t.skip(error.message);
    }
    const things = await inkOf(made.ass, made.work);
    const shapes = things.filter((thing) => thing.shape);
    const words = things.filter((thing) => !thing.shape && thing.text.trim());
    const holds = (shape, one, side) => one.left >= shape.left + side && one.right <= shape.right - side && one.top >= shape.top - 4 && one.bottom <= shape.bottom + 4;
    const seen = { captions: 0, cards: 0, closing: 0 };
    for (const one of words) {
      const where = `${language}: “${one.text}” goes from ${one.left} to ${one.right} and from ${one.top} to ${one.bottom}`;
      if (one.style === 'Caption' || one.style === 'Opening') {
        const plate = shapes.find((shape) => shape.layer === 4 && shape.from === one.from && shape.to === one.to);
        assert.ok(holds(plate, one, 14), `${where}, out of a plate from ${plate.left} to ${plate.right} and ${plate.top} to ${plate.bottom}`);
        seen.captions += 1;
      } else if (one.style === 'Card') {
        const card = shapes.filter((shape) => shape.layer === 7 && shape.from === one.from && holds(shape, one, 14));
        assert.ok(card.length, `${where}, out of its card`);
        seen.cards += 1;
      } else {
        assert.ok(one.left >= 90 && one.right <= 990, `${where}, too near the edge of the picture`);
        if (one.layer === 8) assert.ok(shapes.some((shape) => shape.layer !== 8 && holds(shape, one, 24)), `${where}, out of its button`);
        seen.closing += 1;
      }
    }
    assert.ok(seen.captions >= 2 && seen.cards >= 3 && seen.closing >= 4, JSON.stringify(seen));

    const [, , , , , title] = SAID[language];
    const closing = words.find((one) => one.text === title);
    if (language === 'ar') assert.ok(closing.pieces <= 8, `the letters of “${title}” are joined: ${closing.pieces} pieces`);
    // Read from the right: the full stop is the last thing, on the left.
    if (['ar', 'he'].includes(language)) assert.ok(closing.first < 0.3 * FINISH.end.title.em, `“${title}” ends on the left with its stop, ${closing.first} px tall`);
  });
}

test('letters that no font of the computer has are said in words, before anything is cut', needsFfmpeg, async (t) => {
  // Kawi and Garay: hardly any computer has them.
  const { plan, hook } = filmOf('ko', { end: { title: '\u{11f12}\u{11f13} \u{10d4a}\u{10d4b}', button: 'Start free', url: 'slotly.example' } });
  try {
    await cut('none', { plan, hook });
  } catch (error) {
    assert.equal(error.name === 'UserError' || error.constructor.name === 'UserError', true, error.stack);
    assert.match(error.message, /^No font on this computer has the letters “/);
    assert.match(error.message, /Install one that has them.*Nothing is paid again\.$/);
    return;
  }
  t.skip('this computer has a font for them');
});
