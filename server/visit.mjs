// What the agent that runs the ads reads when it comes (agency.mjs): the money, what the ads did from day to day, its own
// notebook and what it can do now. One text, out of what it is given and nothing else: the clock is given too, so a day of
// months ago can be told again exactly as it was then.
//
// It says what the numbers are and how sure they are, and never what to do: that is the agent's.

import { called, moneyOf, short } from './agent.mjs';
import { chanceOfNone } from './budget.mjs';
import { addDays, dayIn, hourIn, midnight } from './clock.mjs';
import { openTests } from './notebook.mjs';

/** The longest the whole may be: with the manual before it, one answer of a tool (mcp.mjs). */
const MOST = 12_400;
/** Days told one by one, the first that fits. */
const DAYS = [8, 5, 3, 2];
const ON = ['running', 'scheduled', 'review', 'broke'];
const DAY_MS = 86_400_000;

const count = (value) => Math.round(value).toLocaleString('en-US');
const percent = (part, whole, digits = 1) => (whole > 0 ? `${Number(((part / whole) * 100).toFixed(digits))}%` : '0%');
const plural = (value, one, many = `${one}s`) => `${count(value)} ${value === 1 ? one : many}`;
/** What the agent wrote, as a sentence that ends. */
const whole = (text) => (/[.!?…]$/.test(text) ? text : `${text}.`);
/** A day as people say it: `23 Dec`. */
export const dayName = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const longDay = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const SUMS = ['spend', 'impressions', 'views_2s', 'views_6s', 'finished', 'clicks'];
/** Rows by day added up. What nobody told of on any day stays null: it is no zero. */
export function sumOf(rows) {
  const all = Object.fromEntries(SUMS.map((name) => [name, rows.reduce((sum, row) => sum + (row[name] ?? 0), 0)]));
  for (const name of ['signups', 'sales', 'results', 'value']) all[name] = rows.some((row) => Number.isFinite(row[name])) ? rows.reduce((sum, row) => sum + (row[name] ?? 0), 0) : null;
  return all;
}

/** How likely it is to have none by luck alone, as somebody reads it. */
function byLuck(spent, most) {
  const chance = chanceOfNone(spent, most);
  if (chance === null) return null;
  return chance < 0.01 ? 'under 1%' : `${Math.round(chance * 100)}%`;
}

/** What one ad, or all of them, brought: `9 signups, €4 each`. The business's own count comes last. */
function brought(all, { counts, currency, most, told }) {
  const each = (value) => (value > 0 ? `, ${moneyOf(all.spend / value, currency)} each` : '');
  const signups = counts.kind !== 'signup' && all.signups !== null ? `${plural(all.signups, 'signup')}${each(all.signups)}` : null;
  let results;
  if (all.results === null || (!told && !all.results)) results = `${counts.many} not counted`;
  else {
    const luck = all.results === 0 && most && all.spend > 0 ? ` (at ${moneyOf(most, currency)} each, none by now happens ${byLuck(all.spend, most)} of the time)` : '';
    results = `${plural(all.results, counts.one, counts.many)}${each(all.results)}${luck}${all.value > 0 ? `, worth ${moneyOf(all.value, currency)}` : ''}`;
  }
  return [signups, results].filter(Boolean).join(' · ');
}

/** The people it reached and where they were left, in one line. */
const reached = (all, { currency }) =>
  `${moneyOf(all.spend, currency)} · shown ${count(all.impressions)} · ${percent(all.views_2s, all.impressions, 0)} stay 2 s, ${percent(all.views_6s, all.impressions, 0)} 6 s · ${plural(all.clicks, 'click')} (${percent(all.clicks, all.impressions)})${all.clicks ? `, ${moneyOf(all.spend / all.clicks, currency)} each` : ''}`;

/** How an ad stands, with its budget and its end. */
function standsAt(ad, { zone, currency }) {
  const last = ad.ends_at ? dayName(dayIn(zone, Date.parse(ad.ends_at) - 1)) : null;
  // Off, or with its days over, it is still one that TikTok did not take.
  const how = ad.refused ? `TikTok turned it down: ${short(ad.refused, 640)}` : { running: 'on', scheduled: 'on, starts soon', review: 'on, TikTok looks at it', broke: 'on, but the ad account has no money', off: `off${ad.off_at ? ` since ${dayName(dayIn(zone, Date.parse(ad.off_at)))}` : ''}`, over: `its days are over${last ? ` (${last})` : ''}`, rejected: ad.note ?? 'TikTok turned it down' }[ad.standing] ?? ad.standing;
  return ON.includes(ad.standing) ? `${how}, ${moneyOf(ad.daily, currency)} a day${last ? ` until ${last}` : ', with no end'}` : how;
}

/** The money: what the owner said yes to, what is left of it, and what today can come to. */
function moneyLines({ budget, now, zone, currency, most }) {
  const price = most ? `They would pay ${moneyOf(most, currency)} at most for one.` : 'They have not said what they would pay for one.';
  if (!budget) return ['No budget is approved: whatever costs money is asked to the owner, one thing at a time.', price];
  const { record, state, camera } = budget;
  const money = (value) => moneyOf(value, record.currency);
  const days = Math.max(1, Math.round((midnight(addDays(record.until, 1), zone) - now) / DAY_MS));
  const over = -state.left;
  return [
    `The owner approved ${money(record.total)} in all until ${dayName(record.until)} (${plural(days, 'day')} left), ${money(record.day)} at most on one day.`,
    `Spent ${money(state.spent)}. Already on its way ${money(state.coming)}: what the ads that are on may spend until they end, and what TikTok has not told yet. ${over > 0.005 ? `That is ${money(over)} more than the budget, put on by the owner's own hand: nothing new fits until something goes off.` : `Free ${money(state.left)}.`}`,
    `Today ${money(state.today.spent)} spent so far; it can come to ${money(state.today.may)}.`,
    price,
    record.films > 0 ? `Filming: ${moneyOf(camera.paid, 'USD')} spent of ${moneyOf(record.films, 'USD')}, ${moneyOf(camera.left, 'USD')} left.${camera.maybe > 0 ? ` ${moneyOf(camera.maybe, 'USD')} is kept apart: fal may have charged it for a film that was stopped or that it never answered for, and it does not say.` : ''}` : 'Filming: nothing approved, so a new film is asked to them.',
    ...(record.show_first ? ['They look at each new video before it goes out: add_ad and launch leave it on the dashboard for their yes. The rest you do without asking.'] : []),
  ];
}

/** The ads one by one: how each stands, what it says, what it did and what it did each day. */
function adLines(input, shown) {
  const { ads, days, now, zone, currency } = input;
  const today = dayIn(zone, now);
  const first = addDays(today, 1 - shown);
  const rowsOf = (ad) => (days?.rows ?? []).filter((row) => row.launch === ad.launch && row.hook === ad.id && (row.spend > 0 || row.impressions > 0)).sort((one, other) => one.day.localeCompare(other.day));
  const [mine, past] = [ads.filter((ad) => !ad.past), ads.filter((ad) => ad.past)];
  // What they all have in common is said once: it is also what no difference between them comes from.
  const same = Object.fromEntries(['text', 'page'].map((name) => [name, mine.length > 1 && mine[0][name] && mine.every((ad) => ad[name] === mine[0][name]) ? mine[0][name] : null]));
  const shared = [same.text && `the text ${called(short(same.text, 110))}`, same.page && `the page ${short(same.page, 90)}`].filter(Boolean).join(' and ');
  const order = (ad) => [ON.includes(ad.standing) ? 0 : 1, -(rowsOf(ad).at(-1)?.day.replaceAll('-', '') ?? 0)];
  const sorted = [...mine].sort((one, other) => order(one)[0] - order(other)[0] || order(one)[1] - order(other)[1]);
  const lines = sorted.flatMap((ad) => {
    const rows = rowsOf(ad);
    const all = sumOf(rows);
    const recent = rows.filter((row) => row.day >= first);
    const heading = `${ad.id} ${called(short(ad.name, 50))} · ${standsAt(ad, { zone, currency })}`;
    const says = [ad.says && `Opens ${called(short(ad.says, 110))}`, ad.text && !same.text && `text ${called(short(ad.text, 110))}`, ad.page && !same.page && `page ${short(ad.page, 90)}`].filter(Boolean).join(', ');
    return [
      heading,
      ...(says ? [`  ${says}.`] : []),
      ...(all.impressions || all.spend ? [`  In all: ${reached(all, { currency })} · ${brought(all, input)}`] : ['  Nothing told yet.']),
      ...(recent.length > 1 || (recent.length === 1 && rows.length > 1) ? recent.map((row) => `  ${dayName(row.day)}${row.day === today ? ' so far' : ''}: ${moneyOf(row.spend, currency)} · ${count(row.impressions)} shown · ${percent(row.views_2s, row.impressions, 0)} stay · ${plural(row.clicks, 'click')} · ${[input.counts.kind !== 'signup' && row.signups !== null ? plural(row.signups, 'signup') : null, row.results === null || (!input.told && !row.results) ? null : plural(row.results, input.counts.one, input.counts.many)].filter(Boolean).join(' · ')}`.replace(/ · $/, '')) : []),
    ];
  });
  if (shared) lines.unshift(`All of them have ${shared}.`);
  const before = past.map((ad) => ({ ad, all: sumOf(rowsOf(ad)) })).filter(({ all }) => all.spend > 0).sort((one, other) => other.all.spend - one.all.spend);
  if (before.length) lines.push(`Before these, and put away (they cannot be turned on): ${before.slice(0, 8).map(({ ad, all }) => `${called(short(ad.name, 40))} ${moneyOf(all.spend, currency)}, ${brought(all, { ...input, most: null })}`).join('; ')}.`);
  return lines;
}

/** Everything that was spent, and what it says of the ads as a whole: no ad alone may have had enough to be sure of. */
function wholeLines(input) {
  const { days, counts, currency, most, told } = input;
  const all = sumOf(days?.rows ?? []);
  if (!(all.spend > 0)) return ['Nothing has run yet.'];
  const lines = [`${reached(all, { currency })} · ${brought(all, input)}`];
  const of = [`${count((all.views_2s / all.impressions) * 1000)} stay two seconds`, `${count((all.clicks / all.impressions) * 1000)} click`, all.signups !== null && counts.kind !== 'signup' ? `${((all.signups / all.impressions) * 1000).toFixed(1)} sign up` : null, all.results !== null && told ? `${((all.results / all.impressions) * 1000).toFixed(1)} ${counts.act}` : null].filter(Boolean);
  lines.push(`Of every 1,000 it is shown to: ${of.join(', ')}.${all.clicks && all.signups !== null ? ` Of those who click, ${percent(all.signups, all.clicks)} sign up.` : ''}${all.signups && counts.kind !== 'signup' && all.results !== null && told ? ` Of those who sign up, ${percent(all.results, all.signups)} ${counts.act}.` : ''}`);
  if (most && told && all.results !== null && all.spend > most / 2) lines.push(`At ${moneyOf(most, currency)} each there would be about ${plural(Math.round(all.spend / most), counts.one, counts.many)} by now, and there ${all.results === 1 ? 'is' : 'are'} ${all.results}.`);
  return lines;
}

/**
 * The notebook, the way it is of use today, what matters most first: what was said last, what holds, what is being tested
 * and what its ads did since, what was learnt, what was done. `tight`: each shorter, when there is much of it.
 */
function bookLines(input, tight = false) {
  const { notebook: book, days, now, zone, currency, ads } = input;
  const today = dayIn(zone, now);
  const to = (text, long, brief) => (tight ? short(text, brief) : short(text, long));
  const since = (test) => {
    const from = dayIn(zone, Date.parse(test.at));
    const rows = (days?.rows ?? []).filter((row) => row.day >= from && test.ads.some((id) => ads.some((ad) => ad.id === id && ad.launch === row.launch) && row.hook === id));
    const all = sumOf(rows);
    return all.spend > 0 ? `Since then: ${reached(all, { currency })} · ${brought(all, { ...input, most: null })}` : 'None of its ads has spent yet.';
  };
  const closed = book.tests.filter((test) => test.state === 'closed');
  const word = (right) => (right === true ? 'as expected' : right === false ? 'not as expected' : 'could not be told');
  const last = book.visits.findLast((visit) => visit.ended_at);
  const when = (iso) => `${dayName(dayIn(zone, Date.parse(iso)))} ${hourIn(zone, Date.parse(iso))}`;
  const waits = (test) => (test.look <= today ? 'It is time to look: close it, or say why it needs longer.' : `Look on ${dayName(test.look)}.`);
  return [
    ...(last ? [`Your last visit, ${when(last.at)}: ${last.line}`] : []),
    ...(book.visits.at(-1)?.ended_at === null && book.visits.length > 1 && !book.visits.at(-2).ended_at ? ['The visit before this one never ended: something may be half done.'] : []),
    ...(book.visits.length > 1 ? [''] : []),
    ...(book.facts.length ? ['What holds here:', ...book.facts.map((fact) => `- ${fact.id} ${to(fact.text, 400, 180)} (${to(fact.from, 200, 50)})`)] : ['No facts written down yet: what you know of who buys, when and why goes here (action fact).']),
    '',
    ...(openTests(book).length
      ? ['Open tests:', ...openTests(book).flatMap((test) => [`- ${test.id}, since ${dayName(dayIn(zone, Date.parse(test.at)))}, on ${test.ads.join(', ')}. ${whole(test.question)}`, `  Different: ${whole(to(test.change, 400, 140))} Expected: ${whole(to(test.expects, 400, 140))} Enough: ${whole(to(test.enough, 240, 100))} ${waits(test)}`, `  ${since(test)}`])]
      : ['No test is open.']),
    ...(closed.length ? ['', 'Learnt before, the newest first:', ...closed.slice(-10).reverse().map((test) => `- ${test.id} (${dayName(dayIn(zone, Date.parse(test.closed_at)))}, ${word(test.right)}): ${to(test.learned, 500, 180)}`)] : []),
    ...(book.did.length ? ['', 'What was done last:', ...book.did.slice(-10).reverse().map((one) => `- ${when(one.at)}${one.hand ? ', by the owner' : ''}: ${one.what}${one.why ? `. ${to(one.why, 220, 100)}` : ''}`)] : []),
  ];
}

/** What is made or written and is not an ad yet, and what waits for the owner. */
function readyLines({ ready = [], asks = [], refused = [], notebook: book, budget }) {
  // Money for something new needs an open test that names it: said here, before it is refused.
  const loose = (id) => budget && !openTests(book).some((test) => test.ads.includes(id));
  const lines = ready.map((one) => `- ${one.id} ${called(short(one.name, 50))}: ${{ video: 'a finished video, not an ad yet', film: 'filmed; its finish is free', script: `written, not filmed: about ${moneyOf(one.cost, 'USD')}` }[one.what]}${one.opens ? `. Opens ${called(short(one.opens, 100))}` : ''}${loose(one.id) ? '. No open test is about it yet' : ''}`);
  return [
    ...(lines.length ? lines : ['Nothing new is written or filmed.']),
    ...asks.map((ask) => `- Waits for the owner's yes: ${short(ask.title, 120)}${ask.amount && ask.currency ? ` (${moneyOf(ask.amount, ask.currency)})` : ''}.${ask.inside ? ` If you do not want it any more: agency {"action":"unask","ask":"${ask.id}"}.` : ''}`),
    ...refused.map((one) => `- They said no today to: ${short(one, 160)}.`),
  ];
}

/**
 * The whole brief. `input`: `{ now, zone, currency, business, counts, most, told, budget: { record, state, camera } | null,
 * ads: [{ id, launch, name, says, text, page, standing, daily, ends_at, off_at, refused, note, past }], days: { at, rows }, notebook,
 * ready, asks, refused, notes, calls }`.
 */
export function briefOf(input) {
  const { now, zone, business, counts, told, days, notes = [], calls = [] } = input;
  const today = dayIn(zone, now);
  const part = (title, lines) => (lines.length ? `## ${title}\n${lines.join('\n')}` : null);
  const read = days?.at ? `TikTok's numbers were read at ${hourIn(zone, Date.parse(days.at))}${dayIn(zone, Date.parse(days.at)) === today ? '' : ` on ${dayName(dayIn(zone, Date.parse(days.at)))}`}. They come up to 11 hours late, and what an ad brings is written on the day of the click, for a week after it: the last days still grow.` : 'TikTok has given no numbers yet.';
  const made = (shown, book = bookLines(input)) =>
    [
      `# The ads of ${short(business, 60)}, ${longDay(today)}, ${hourIn(zone, now)} by the clock of their ad account`,
      `What counts is ${counts.many}. ${told ? `Their site tells TikTok of each one, wherever it comes from, and that was checked: a zero means that nobody did, not that the counting fails.` : `TikTok is not told of them yet, so nobody counts them here: ask the owner, or look where they are paid.`} ${read}`,
      part('The money', moneyLines(input)),
      part('All the ads together', wholeLines(input)),
      part('Each ad', adLines(input, shown)),
      part('Your notebook', book),
      part('Ready, or waiting', readyLines(input)),
      part('Also', notes.map((note) => `- ${note}`)),
      part('What you can do', calls.map((call) => `- ${call}`)),
    ]
      .filter(Boolean)
      .join('\n\n');
  // The older days go first when it is long: each ad has its sum. Then the notebook, from its end.
  const fits = DAYS.map((shown) => made(shown)).find((text) => text.length <= MOST);
  if (fits) return fits;
  const book = bookLines(input, true);
  while (book.length && made(DAYS.at(-1), book).length > MOST) book.pop();
  return made(DAYS.at(-1), book);
}
