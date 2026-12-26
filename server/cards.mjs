// The moment of the product: what comes in over a film while somebody says what it does. A page of OpenAdStudio's own
// (assets/cards.html) draws it for any second of the film, a headless Chrome takes its picture frame by frame on a clear
// ground, and ffmpeg lays it on the film (finish.mjs pictureGraph). With no Chrome on this computer the cards are drawn
// with the captions instead (finish.mjs filmAss): plainer, and never missing.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { findChrome, withPage } from './chrome.mjs';
import { CANVAS } from './creative.mjs';
import { NETWORKS, networksIn } from './script.mjs';

const asset = (name) => fileURLToPath(new URL(`../assets/${name}`, import.meta.url));

/** The tabs that draw at once, and how long all of it may take before the plain cards are used. */
const DRAWING = { tabs: 4, ms: 90_000 };

// ---------------------------------------------------------------- what the page is given

/** What a card is about, by its words, in the languages of the ads: the first that fits decides what the page draws. */
const KINDS = [
  ['reply', /\b(repl(y|ies|ied)|comments?|answers?|respuestas?|comentarios?|r[ée]ponses?|commentaires?|antwort(en)?|kommentare?|rispost[ae]|comment[oi]|respostas?|coment[áa]rios?)\b/i],
  ['dm', /\b(dms?|inbox|mensajes? directos?|mensajes? privados?|messages? priv[ée]s?)\b/i],
  ['stats', /\b(stats|statistics?|analytics|views|numbers|metrics|reports?|estad[íi]sticas?|m[ée]tricas?|visitas|statistiques|vues|statistik(en)?|zahlen|statistiche|visualizzazioni|estat[íi]sticas?)\b/i],
  ['pay', /\b(paid|pay(s|ments?|outs?)?|invoices?|deposits?|checkout|sales?|pagos?|pagad[oa]s?|cobr\w+|facturas?|ventas?|pa(y[ée]s?|iements?)|factures?|bezahlt|zahlung(en)?|rechnung(en)?|pagat[oi]|pagament[oi]|fattur[ae]|pagamentos?|vendas?)\b/i],
  ['calendar', /\b(schedul\w+|calendars?|book(ed|ings?|s)?|appointments?|agenda|reservas?|reservad[oa]s?|citas?|programad[oa]s?|calendario|r[ée]serv\w+|rendez-vous|kalender|termine?|gebucht|prenot\w+|appuntament[oi]|agendad[oa]s?|monday|tuesday|wednesday|thursday|friday|saturday|sunday|lunes|martes|mi[ée]rcoles|jueves|viernes|s[áa]bado|domingo)\b/i],
  ['message', /\b(messages?|reminders?|texts?|sms|e-?mails?|mensajes?|recordatorios?|correos?|rappels?|nachricht(en)?|erinnerung(en)?|messaggi?o?|promemoria|mensage(m|ns)|lembretes?)\b/i],
  ['video', /\b(videos?|clips?|v[íi]deos?|vid[ée]os?|reels?|shorts?)\b/i],
  ['post', /\b(posts?|posted|publicaci[óo]n(es)?|publicad[oa]s?|publications?|publi[ée]e?s?|beitr[äa]ge?|pubblicazion[ei]|post|publica[çc](ão|ões))\b/i],
];

/** What one card shows: `{ kind, network }`, from its title first, then its second line, then the words said with it. */
export function cardKind({ title, line = null, on = null }) {
  const own = networksIn(title);
  if (own.length === 1 && String(title).replace(NETWORKS[own[0]], '').trim().length < 4) return { kind: 'network', network: own[0] };
  for (const text of [title, on, line]) {
    const found = KINDS.find(([, words]) => text && words.test(text));
    if (found) return { kind: found[0] };
  }
  return { kind: 'done' };
}

/**
 * What the page draws, everything in seconds of the finished film: whose it is, the cards with what each is about and
 * when its word is said, and what is said after the last of them (`ends`). `networks`: the ones the business says it
 * posts to, for a card about a post that names none of its own.
 */
export function cardsScene(film, { colour, logo = null, networks = [], chin = 0 } = {}) {
  const { cards } = film;
  const all = everyNetwork(cards), kinds = all.map(cardKind);
  const named = kinds.some((one) => one.kind === 'network');
  return seenWhole({
    brand: { name: film.brand?.name ?? null, logo, color: colour },
    title: cards.title ?? film.brand?.name ?? null,
    from: cards.from,
    to: cards.to,
    ends: endsOf(cards.ends, all.slice(1)),
    ...(chin > LOW_CHIN ? { top: Math.min(chin + 24, 1098) } : {}), // under it, and never lower than the plain cards
    items: all.map(({ title, line, from, networks: own }, index) => {
      const { kind, network } = kinds[index];
      const out = own?.length ? own : ['post', 'video'].includes(kind) && !named && index === 0 && networks.length > 1 ? networks : null;
      return { kind, title, line: line ?? null, from, ...(network ? { network } : {}), ...(out ? { networks: out } : {}) };
    }),
  });
}

/** What the line says after its last card, with no words to write when it only names networks that have a card already ("and YouTube."). */
function endsOf(ends, items) {
  const named = networksIn(ends?.text);
  const left = named.reduce((text, name) => text.replace(NETWORKS[name], ''), String(ends?.text ?? '')).replace(/[^\p{L}\p{N}]/gu, '');
  return ends && named.length && left.length < 4 && named.every((name) => items.some((item) => networksIn(item.title).includes(name))) ? { ...ends, text: '' } : (ends ?? null);
}

/** "Instagram" with "and YouTube" under it is two networks: each has its icon, the second a moment after the first. */
function everyNetwork({ items, to }) {
  return items.flatMap((item) => {
    const more = cardKind(item).kind === 'network' ? networksIn(item.line).filter((name) => !NETWORKS[name].test(item.title)) : [];
    if (!more.length || items.length + more.length > 4) return [item];
    return [{ ...item, line: null }, ...more.map((name, at) => ({ title: item.line.match(NETWORKS[name])[0], line: null, from: Math.max(item.from, Math.min(item.from + 0.3 * (at + 1), to - 1)) }))];
  });
}

/** The networks are what is looked at: whatever comes after them waits until they have been thrown, are big and have their ticks, however fast the words are said. */
const WHOLE = 0.6;
/** A chin lower than this (px) is under the page's first words: the page then starts below it, with less on it at a time. */
const LOW_CHIN = 960;
export function seenWhole(scene) {
  const [first, ...rest] = scene.items;
  if (!first?.networks) return scene;
  const free = Math.max(scene.from + 0.12, first.from - 0.14) + WHOLE;
  return { ...scene, items: [first, ...rest.map((item, index) => ({ ...item, from: Math.max(item.from, Math.min(free + 0.2 * index, scene.to - 1 - 0.18 * (rest.length - 1 - index))) }))] };
}

/** How long after its word the tick of each kind lands on the page. */
const TICKS = { reply: 0.32, message: 0.32, calendar: 0.26, pay: 0.3, dm: 0.17, network: 0.1 };

/**
 * The sounds that go with a scene (finish.mjs mixFilm), each when the page shows it: the brand's icon lands, air as it
 * throws the networks and a drop for each one's tick, a pop for each thing named, notes that climb with the numbers,
 * and air again as all of it goes back into the icon.
 */
export function cardSounds({ items: [first, ...rest], from, to, ends = null }) {
  const throws = Math.max(from + 0.12, first.from - 0.14);
  const nets = first.networks?.slice(0, 8) ?? [];
  const sounds = [{ at: from + 0.05, kind: 'pop', step: -1, loud: 0.6 }];
  if (nets.length) sounds.push({ at: throws - 0.05, kind: 'whoosh', step: 0 }, ...nets.map((_, step) => ({ at: throws + 0.2 + 0.016 * step, kind: 'tick', step })).filter((_, step) => nets.length < 5 || step % 2 === 0)); // eight so close would buzz
  else sounds.push({ at: first.from, kind: 'pop', step: 0 });
  rest.forEach((item, index) => {
    if (index === 0 || item.kind === 'network' || item.kind === 'dm') sounds.push({ at: item.from - 0.15, kind: 'whoosh', step: 0, loud: 0.5 });
    sounds.push({ at: item.from + 0.04, kind: item.kind === 'stats' ? 'climb' : 'pop', step: index + 1 });
    if (TICKS[item.kind]) sounds.push({ at: item.from + TICKS[item.kind], kind: 'tick', step: 3 + 2 * index });
  });
  if (ends && ends.from < to - 0.6) sounds.push({ at: ends.from, kind: 'shimmer', step: 0 });
  sounds.push({ at: to - 0.41, kind: 'whoosh', step: 1 }, { at: to - 0.24, kind: 'pop', step: -3, loud: 0.8 });
  // A little louder than the pops of the plain cards, there being more to see, and still well under the voices.
  return sounds.filter((one) => one.at >= from && one.at < to).map((one) => ({ ...one, loud: 1.4 * (one.loud ?? 1) }));
}

// ---------------------------------------------------------------- the drawing

/** Only the glass of the page, in white on black: where the film behind it is blurred. */
const GLASS = `html.glass-only,html.glass-only body{background:#000!important}
html.glass-only body *{background:none!important;box-shadow:none!important;text-shadow:none!important;border-color:transparent!important;color:transparent!important;-webkit-text-fill-color:transparent!important;filter:none!important;outline:none!important}
html.glass-only body *::before,html.glass-only body *::after{visibility:hidden!important}
html.glass-only :is(svg,img,canvas){visibility:hidden!important}
html.glass-only .glass{background:#fff!important}`;

/** The page with its letters and the networks' icons inside it: nothing is loaded from anywhere. */
export function cardsPage() {
  // Greek is left to the computer's font: Montserrat has ten letters of it, and a word in two fonts is worse than in one.
  const font = (file, family, weight) => `@font-face{font-family:'${family}';font-weight:${weight};unicode-range:U+0-36F,U+400-1EFF,U+2000-10FFFF;src:url(data:font/ttf;base64,${readFileSync(asset(`fonts/${file}`)).toString('base64')})}`;
  return readFileSync(asset('cards.html'), 'utf8')
    .replace('/*FONTS*/', () => `${font('Montserrat-ExtraBold.ttf', 'Montserrat ExtraBold', 800)}${font('Montserrat-SemiBold.ttf', 'Montserrat SemiBold', 600)}${GLASS}`)
    .replace('/*ICONS*/', () => `window.ICONS=${readFileSync(asset('networks.json'), 'utf8')};`);
}

/** What draws the page: OpenAdStudio's own Chrome, or null with none to use, or under the test runner, which starts no browser. */
export const cardsDrawer = () => (process.env.NODE_TEST_CONTEXT || process.env.OPENADSTUDIO_CARDS === 'plain' || !findChrome() ? null : withPage);

/**
 * Draws a scene (cardsScene) for every frame it is up, into `work`: `<name>-cards-0000.png` and the glass of each,
 * `<name>-glass-0000.png`. Answers `{ first, count }` (frames of the finished film), or null when it cannot be drawn
 * here: the cards are then drawn plain. Never throws, unless the work is stopped.
 */
export async function drawCards(scene, { work, name, fps = CANVAS.fps, open = cardsDrawer(), signal = null } = {}) {
  if (!open) return null;
  const first = Math.max(0, Math.floor(scene.from * fps));
  const count = Math.ceil(scene.to * fps - 0.001) - first;
  if (count < 1) return null;
  const file = join(work, `${name}-cards.html`);
  writeFileSync(file, cardsPage());
  const tab = (turn) => async (page) => {
    const ready = "document.readyState==='complete'&&typeof setup==='function'&&typeof draw==='function'";
    while (!(await page.evaluate(ready))) {
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    // The data is JSON inside a script: `<` written as its code, so no word of the plan can end it.
    await page.evaluate(`(async()=>{await setup(${JSON.stringify(scene).replace(/</g, '\\u003c')});await document.fonts.ready;return 1})()`);
    while (turn.next < count && !turn.over) {
      const at = turn.next;
      turn.next += 1;
      signal?.throwIfAborted();
      const number = String(at).padStart(4, '0');
      const drawn = await page.evaluate(`(document.documentElement.classList.remove('glass-only'),draw(${(first + at) / fps}),1)`);
      if (drawn !== 1) throw new Error('The page could not draw the cards.');
      writeFileSync(join(work, `${name}-cards-${number}.png`), await page.picture());
      await page.evaluate("(document.documentElement.classList.add('glass-only'),1)");
      writeFileSync(join(work, `${name}-glass-${number}.png`), await page.picture());
    }
  };
  const { width, height } = CANVAS;
  // Once more when the browser goes away half way (it was being updated, say): each picture is the same whoever takes it.
  for (let time = 0; time < 2; time += 1) {
    const turn = { next: 0, over: false };
    try {
      await Promise.all(Array.from({ length: Math.min(DRAWING.tabs, count) }, () => open(pathToFileURL(file).href, tab(turn), { size: { width, height }, ms: DRAWING.ms })));
      return { first, count };
    } catch {
      turn.over = true;
      signal?.throwIfAborted();
    }
  }
  return null;
}
