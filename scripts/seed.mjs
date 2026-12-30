#!/usr/bin/env node
// Puts a launch, and what came of it, into a throwaway OpenAdStudio data folder, so the Launch and
// Improve pages can be looked at in every state without touching TikTok:
//
//   node scripts/seed.mjs <data folder> ready|live|early|clear|reviewed
//
// ready     the ads are created and paused, never turned on
// live      the ads are on; no results have been read
// early     on, results read, numbers too thin to judge
// clear     on, results read, signups typed, one version wins
// reviewed  the same, with the review written
//
// Four more put a whole business that does not exist (Slotly, a booking page for barbers) into an EMPTY data folder,
// for the pages of filmed scenes. They need ffmpeg, take a minute or two and pay nothing:
//
//   node scripts/seed.mjs <data folder> start|films|filmed|improve
//
// start     researched, nothing planned
// films     three scenes written, each with its real free sketch
// filmed    the same, the first one "filmed" (its own sketch stands in for the film) and looked at
// improve   the same, with ads on TikTok for days: one that sells, one to turn off, one to wait for, some over or off, one
//           just added, each in a campaign of its own, and the filmed scene waiting to join them
// agency    the same, run by an agent: a budget approved four days ago, and its notebook of these days
//
// The numbers go through the real results code; the service they come from is a stand-in.
// It refuses to write into the real data folder.

import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [folder, state = 'clear'] = process.argv.slice(2);
const FILMS = ['start', 'films', 'filmed', 'improve', 'agency'];
const STATES = ['ready', 'live', 'early', 'clear', 'reviewed', ...FILMS];
if (!folder || !STATES.includes(state)) {
  console.error(`Usage: node scripts/seed.mjs <data folder> ${STATES.join('|')}`);
  process.exit(2);
}
if ([process.env.OPENADSTUDIO_HOME_REAL ?? join(homedir(), '.openads'), join(homedir(), '.openadstudio')].some((real) => resolve(folder) === resolve(real))) {
  console.error('That is the real data folder. Give a copy.');
  process.exit(2);
}
process.env.OPENADSTUDIO_HOME = resolve(folder);
process.env.UPLOAD_POST_API_KEY = 'stand-in';
process.env.OPENADSTUDIO_UPLOAD_POST_MCP = 'https://stand-in.invalid/mcp';

// Nothing here is fetched: the free program that listens is not downloaded for a seed, and fal is never opened.
if (FILMS.includes(state)) globalThis.fetch = async () => { throw new Error('A seed reaches nothing.'); };

const { ensureDir, writeJson } = await import('../server/config.mjs');
const studio = await import('../server/studio.mjs');
const { versionKey } = await import('../server/creative.mjs');
const results = await import('../server/results.mjs');
const { workspaceDir } = await import('../server/workspace.mjs');

// What each row of numbers holds, in this order.
const KEYS = ['spend', 'impressions', 'clicks', 'video_watched_2s', 'video_watched_6s', 'video_views_p100'];

if (FILMS.includes(state)) {
  if (existsSync(join(workspaceDir(), 'business.json'))) {
    console.error('That folder has a business already. Give an empty one.');
    process.exit(2);
  }
  await seedFilms();
  console.log(`Seeded: ${state}.`);
  process.exit(0);
}

const read = studio.readPlan();
if (!read?.plan) {
  console.error('That folder has no ad plan to launch.');
  process.exit(1);
}
const { plan } = read;
// The versions in the test: the ones the owner has not left out.
const hooks = plan.hooks.filter((hook) => !hook.off).map((hook) => hook.id);
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString();
const on = state !== 'ready';

ensureDir(join(workspaceDir(), 'launch'));
writeJson(join(workspaceDir(), 'launch', 'launch.json'), {
  version: 1,
  id: 'seed01',
  created_at: day(-5),
  plan_hash: studio.planHash(plan),
  // Each version it published, by the fingerprint of its video.
  videos: Object.fromEntries(hooks.map((hook) => [hook, versionKey(plan, hook)])),
  pattern_id: plan.test.pattern_id,
  name: 'Northwind',
  settings: { profile: 'northwind', advertiser_id: '7000000000000000001', identity_id: null, countries: ['US', 'GB'], daily_budget: 25, days: 7, landing_url: plan.landing_url, hooks },
  account: { id: '7000000000000000001', name: 'Northwind Ads', currency: 'EUR' },
  identity: { id: 'idt-1', type: 'TT_USER', name: 'northwind' },
  posts: Object.fromEntries(hooks.map((hook, index) => [hook, { state: 'published', item_id: `73${index}`, post_id: `73${index}`, url: `https://www.tiktok.com/@northwind/video/73${index}` }])),
  campaign: { id: 'c1', name: 'OpenAdStudio · Northwind · seed01' },
  adgroup: { id: 'g1', name: 'US GB', end_date: day(on ? 3 : 7).slice(0, 10) },
  ads: Object.fromEntries(hooks.map((hook, index) => [hook, { id: `a${index + 1}`, name: hook, url: plan.landing_url, state: on ? 'running' : 'paused', note: null }])),
  status: on ? 'live' : 'paused',
  step: on ? 'Running' : 'Ready',
  error: null,
  live_since: on ? day(-4) : null,
});

if (['early', 'clear', 'reviewed'].includes(state)) {
  // spend, impressions, clicks, watched 2 s, watched 6 s, watched to the end: one row per version
  const numbers =
    state === 'early'
      ? [[4.1, 610, 9, 270, 96, 30], [3.9, 540, 5, 190, 70, 22], [4.3, 655, 8, 262, 91, 27], [3.7, 498, 4, 170, 60, 18]]
      : [[31.42, 6120, 118, 2815, 1040, 298], [29.87, 5890, 71, 2180, 820, 231], [30.95, 6034, 96, 2590, 955, 262], [28.11, 5512, 64, 1990, 760, 204]];
  const rows = hooks.map((hook, index) => ({ dimensions: { ad_id: `a${index + 1}` }, metrics: Object.fromEntries(KEYS.map((key, k) => [key, numbers[index % 4][k]])) }));
  await results.fetchResults({ fetchImpl: standIn(rows) });
  if (state !== 'early') results.saveSignups(Object.fromEntries(hooks.map((hook, index) => [hook, [14, 3, 5, 2][index % 4]])));
}

if (state === 'reviewed') {
  // Written a moment after the numbers, so the review counts as up to date.
  await new Promise((done) => setTimeout(done, 1100));
  writeJson(join(workspaceDir(), 'results', 'review.json'), {
    version: 1,
    generated_at: day(0),
    headline: `Version 1 wins on signups: 14 at 2.24 EUR each, against 5 at 6.19 EUR for version 3.`,
    versions: hooks.map((hook, index) => ({
      hook,
      verdict: ['winner', 'drop', 'keep', 'drop'][index % 4],
      why: ['Most signups at the lowest cost.', 'Fewest people stayed past the opening.', 'Second on signups; worth one more round.', 'Lowest click rate of the four.'][index % 4],
    })),
    learned: ['An opening that names the tool the viewer already uses holds more people than a question.', 'People who stayed two seconds clicked at about the same rate in every version: the opening decides.'],
    next: {
      kind: 'new_openings',
      pattern_id: plan.test.pattern_id,
      what: 'Keep the body and test three new openings built like version 1.',
      openings: ['Your agent wrote the post. Watch it publish it too.', 'One message to Claude and three networks are scheduled.', 'Stop copying your agent’s posts into apps by hand.'],
      record: ['A 20 second recording of the scheduled posts appearing in the calendar.'],
    },
    caveats: ['Four days of data and 24 signups in all: enough to pick the winner, thin for the others.'],
  });
}

console.log(`Seeded: ${state}.`);

// ------------------------------------------------------------ a business that does not exist

/** Upload-Post as far as reading numbers goes: whatever is asked, it answers these rows of TikTok's. */
function standIn(rows) {
  return async (url, init = {}) => {
    const reply = (body, headers = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } });
    if (init.method === 'DELETE') return new Response(null, { status: 204 });
    const message = JSON.parse(init.body);
    if (message.method === 'initialize') return reply({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18' } }, { 'mcp-session-id': 's' });
    if (message.method !== 'tools/call') return new Response('', { status: 202 });
    return reply({ jsonrpc: '2.0', id: message.id, result: { structuredContent: { result: { success: true, currency: 'EUR', totals: {}, rows } } } });
  };
}

/** Two scenes beside the one of the guide (agent/guides/films.md), short and invented like it. */
function moreScenes() {
  const look = (from, target) => ({ from, to: from + 0.4, do: 'look', target });
  return [
    {
      id: 'sunday-sofa',
      name: 'Sunday on the sofa',
      idea: 'Her phone buzzes on a Sunday and she does not even look at it.',
      follows: 'chairtime-skit',
      seconds: 12,
      people: [
        { id: 'her', name: 'The hairdresser', who: 'Woman aged 38, freckled skin, long auburn hair, a loose mustard sweater.', voice: 'a warm, amused alto' },
        { id: 'him', name: 'Her husband', who: 'Man aged 40, brown skin, short black hair, short beard, a grey sweatshirt.', voice: 'a soft, worried tenor' },
      ],
      place: 'A lived-in living room on a grey Sunday, a green sofa, a plant and a floor lamp.',
      light: 'Soft window light and one warm lamp.',
      ambience: 'light rain on the window',
      lines: [
        { who: 'him', say: 'Is that a client? On a Sunday?', from: 0, to: 2.1 },
        { who: 'her', say: 'It was. Tuesday at ten.', from: 2.2, to: 3.9, key: 'Tuesday at ten' },
        { who: 'him', say: "You didn't even pick it up.", from: 4, to: 5.6 },
        { who: 'her', say: 'Slotly did.', from: 5.7, to: 6.6, key: 'Slotly' },
        { who: 'her', say: 'Now move over, it is raining and I am off.', from: 6.8, to: 9.3 },
      ],
      stage: {
        set: { kind: 'room', wall: '#C9D2C6', floor: '#8A6B4F', size: [5, 2.8, 4.6] },
        people: [
          { id: 'her', at: [-0.38, 0, 0], turn: 15, pose: 'sit', skin: '#E9BE9C', hair: 'long', hair_color: '#8C3F22', top: '#D1A031', sleeves: 'long', bottom: '#39465C', moves: [look(0, 'camera'), look(2.2, 'him'), look(4, 'camera'), look(5.7, 'him'), { from: 6.8, to: 7.4, do: 'smile', amount: 1 }] },
          { id: 'him', at: [0.38, 0, 0], turn: -15, pose: 'sit', skin: '#9A6A48', hair: 'short', hair_color: '#1F1A18', beard: true, top: '#8D9299', sleeves: 'long', bottom: '#2B2F38', moves: [look(0, 'her'), { from: 4, to: 4.4, do: 'brows', amount: 1 }] },
        ],
        things: [
          { kind: 'sofa', at: [0, 0, -0.05], size: [1.9, 0.86, 0.86], color: '#4F6B52' },
          { kind: 'plant', at: [-1.6, 0, -1.4], size: 1.3 },
          { kind: 'lamp', at: [1.5, 0, -1], size: 1.2 },
          { kind: 'window', at: [0.7, 1.7, -2.2], size: [1.3, 1.2, 0.06], screen: '#C7D4DE', color: '#F4F1E9' },
        ],
        camera: [{ at: 0, eye: [0, 1.3, 2.3], look: [0, 0.95, 0], lens: 40 }, { at: 5.7, on: 'her', shot: 'close', angle: 8 }, { at: 9.4, eye: [0, 1.3, 2.3], look: [0, 0.95, 0], lens: 40 }],
        handheld: 0.4,
      },
      end: { title: 'Sundays off.', second: 'Tuesday full.', button: 'Start free', url: 'slotly.example' },
    },
    {
      id: 'closed-monday',
      name: 'Closed on Monday',
      idea: 'A friend films him on the beach and asks who is minding the shop.',
      follows: 'chairtime-skit',
      seconds: 12,
      people: [
        { id: 'him', name: 'The barber', who: 'Man aged 50, tanned, bald, grey beard, a plain white T-shirt.', voice: 'a slow, gravelly baritone' },
        { id: 'friend', name: 'His friend', who: 'A woman of the same age, filming with her phone.', voice: 'a quick, bright alto', unseen: true },
      ],
      place: 'A quiet beach in the morning, flat sea behind him.',
      light: 'Soft early sun.',
      ambience: 'small waves',
      lines: [
        { who: 'friend', say: 'Who is minding the shop?', from: 0, to: 1.6 },
        { who: 'him', say: "Nobody. It's Monday.", from: 1.8, to: 3.4, key: 'Nobody' },
        { who: 'friend', say: 'You have six bookings for tomorrow.', from: 3.5, to: 5.6 },
        { who: 'him', say: 'I had four when I sat down.', from: 5.8, to: 7.6, key: 'four' },
        { who: 'him', say: 'Slotly keeps finding me haircuts.', from: 7.8, to: 9.8, key: 'Slotly' },
      ],
      stage: {
        set: { kind: 'outside', sky: '#BFE3F2', ground: '#E6D3A8', water: true },
        people: [{ id: 'him', at: [0, 0, 0], turn: 0, pose: 'sit', seat: 0.4, skin: '#C58F68', hair: 'bald', beard: true, hair_color: '#9A9A98', top: '#F3F1EA', sleeves: 'short', bottom: '#2F5C78', legs: 'short', shoes: 'bare', moves: [look(0, 'away'), look(1.6, 'camera'), look(3.6, 'away'), look(5.7, 'camera'), { from: 7.8, to: 8.4, do: 'smile', amount: 0.8 }] }],
        things: [{ kind: 'chair', at: [0, 0, -0.05], color: '#D9573F' }],
        camera: [{ at: 0, on: 'him', shot: 'medium' }, { at: 5.7, over: 2, on: 'him', shot: 'close' }],
        handheld: 0.6,
      },
      end: { title: 'Closed today.', second: 'Full tomorrow.', button: 'Start free', url: 'slotly.example' },
    },
  ];
}

async function seedFilms() {
  const ws = ensureDir(workspaceDir());
  const at = new Date().toISOString();
  const save = (name, value) => writeJson(join(ws, name), value);
  save('inputs.json', { url: 'https://slotly.example/', market: 'United States', language: 'English' });
  save('business.json', { version: 1, generated_at: at, name: 'Slotly', one_liner: 'A booking page for barbers and hairdressers.', category: 'Booking software', offer: { what: 'A page where clients pick an hour by themselves.', pricing: 'Free for one chair, $12 a month for a team.', free_option: 'Free for one chair', main_cta: 'Start free' }, angles: [{ angle: 'The phone stops ringing', audience: 'Barbers who work alone' }] });
  save('competitors.json', { version: 1, generated_at: at, competitors: [{ id: 'chairtime', name: 'Chairtime', url: 'https://chairtime.example/', type: 'direct', why: 'It sells the same page to the same barbers.', status: 'confirmed', origin: 'agent' }] });
  writeJson(join(ensureDir(join(ws, 'ads')), 'chairtime-skit.json'), {
    id: 'chairtime-skit', competitor_id: 'chairtime', advertiser: 'Chairtime', source: 'tiktok_top_ads', source_url: 'https://chairtime.example/ads/1', platforms: ['tiktok'], format: 'skit', media_type: 'video', days_running: 64, still_active: true,
    winner_signal: { level: 'strong', evidence: 'It has run for 64 days.' }, hook: { text: 'Why is nobody calling you?', visual: 'Two people in a salon.' }, structure: [{ beat: 'hook', description: 'A question about something odd.' }, { beat: 'solution', description: 'The answer names the product.' }, { beat: 'cta', description: 'A last joke.' }], cta: 'Sign up', why_it_works: 'The question is one the viewer has too.',
  });
  save('patterns.json', { version: 1, generated_at: at, coverage: [{ source: 'TikTok Top Ads', status: 'ok' }], patterns: [{ id: 'odd-calm', name: 'Somebody is oddly calm', skeleton: ['Something odd', 'The question', 'The product, in passing', 'A joke'], seen_in: ['chairtime-skit'], strength: 'strong', first_test: { format: 'skit', hook_variants: ["Your phone hasn't rung once."] } }], hypotheses: [{ statement: 'A shop that runs by itself makes people ask how.', pattern_id: 'odd-calm', priority: 'high', metric: 'Signups' }], gaps: [] });
  if (state === 'start') return;

  // The example of the guide first, as the brain is shown it, then the two above.
  const guide = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'agent', 'guides', 'films.md'), 'utf8');
  const plan = JSON.parse(guide.split('```json')[1].split('```')[0].replace('{{today}}', at.slice(0, 10)));
  plan.test.pattern_id = 'odd-calm';
  plan.concept = 'Somebody at work is oddly calm and somebody else has to ask why. The answer names Slotly in passing, so it feels like a story and not like an ad.';
  plan.hooks[0].follows = 'chairtime-skit';
  plan.hooks.push(...moreScenes());
  const dir = ensureDir(join(ws, 'creative'));
  writeJson(join(dir, 'plan.json'), plan);
  const refuse = () => { throw new Error('A seed never opens fal.'); };
  await studio.produce({ draft: true, connect: refuse });
  if (state === 'films') return;

  const { sketchKey, takeKey } = await import('../server/script.mjs');
  const { ffmpeg } = await import('../server/media.mjs');
  const { plan: now } = studio.readPlan();
  const [film] = now.hooks;
  // Its sketch in the place of the film, with the computer's voices of its draft: nothing is asked of fal, and the
  // finish is the real one.
  await ffmpeg(['-i', join(dir, 'sketch', `${sketchKey(film)}.mp4`), '-i', join(dir, 'draft', `${film.id}.mp4`), '-map', '0:v', '-map', '1:a', '-c', 'copy', '-shortest', join(ensureDir(join(dir, 'assets')), `take-${takeKey(now, film)}.mp4`)]);
  await studio.produce({ cap: 0, hooks: [film.id], connect: refuse });
  writeJson(join(dir, 'judge.json'), {
    kind: 'acted',
    generated_at: new Date().toISOString(),
    versions: [{ hook: film.id, version_hash: studio.versionHash(now, film.id), scores: { overall: 8, stop: 8, acting: 7, clear: 8, ending: 9 }, keeps_watching: true, understands: 'A barber whose clients book by themselves on a page called Slotly.', gives_it_away: null, problems: ['The name is said once and fast.'], fix: 'Keep the word Slotly on the picture one second longer.' }],
    pairs: [],
    ranking: [film.id],
    best: film.id,
    read: { checks: [], watch: [] },
    for_the_planner: ['In quiet-phone, keep the word Slotly in the captions one second longer.'],
    to_record: [],
  });
  if (['improve', 'agency'].includes(state)) await seedAds(ws, join(dir, 'draft'), now.hooks.map((hook) => hook.id));
  if (state === 'agency') {
    await seedDays(ws);
    await seedAgency(ws, film.id);
  }
}

/** The same numbers day by day, the last one the largest: each ad's are shared out among the days it ran. */
async function seedDays(ws) {
  const { rows } = (await import('../server/results.mjs')).readResults();
  const { addDays, dayIn } = await import('../server/clock.mjs');
  const { readLaunch } = await import('../server/launch.mjs');
  const { id, ads, account } = readLaunch();
  const today = dayIn(null);
  const parts = [0.2, 0.35, 0.45];
  const share = (value, part, last) => (value === null ? null : Number.isInteger(value) ? (last ? value - parts.slice(0, -1).reduce((sum, one) => sum + Math.floor(value * one), 0) : Math.floor(value * part)) : Math.round(value * part * 100) / 100);
  const daily = rows.filter((row) => row.spend > 0).flatMap((row) => {
    const end = Date.parse(ads[row.hook].ends_at) < Date.now() ? -1 : 0;
    return parts.map((part, index) => ({ launch: id, hook: row.hook, day: addDays(today, end - 2 + index), spend: share(row.spend, part), ...Object.fromEntries([['impressions', row.impressions], ['views_2s', row.video_watched_2s ?? row.views_2s], ['views_6s', 0], ['finished', 0], ['clicks', row.clicks], ['signups', row.signups]].map(([name, value]) => [name, share(value ?? 0, part, index === 2)])), sales: null, results: share(row.signups ?? 0, part, index === 2), value: null }));
  });
  writeJson(join(ws, 'results', 'days.json'), { version: 1, at: new Date().toISOString(), zone: null, currency: account.currency, kind: 'signup', told: true, read: { [id]: new Date().toISOString() }, rows: daily.sort((one, other) => one.day.localeCompare(other.day)) });
}

/** What an agent did with a budget in the last four days, written by the notebook's own code with the times of then. */
async function seedAgency(ws, film) {
  const book = await import('../server/notebook.mjs');
  const at = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const day = (hours) => at(hours).slice(0, 10);
  let now = book.normalizeNotebook(null);
  const step = (fn, ...given) => { now = fn(now, ...given).book; };
  const visit = (hours, line, next, work = () => {}) => {
    step(book.beginVisit, { by: 'Claude' }, { at: at(hours) });
    work();
    step(book.endVisit, { line, next: at(next) }, { at: at(hours + 0.1) });
  };
  visit(-74, 'No signups yet and 31 € spent: too early to judge any of the four. I look again tomorrow.', -50, () => {
    step(book.noteFact, { text: 'Barbers book their own clients on Sunday night and Monday, the days they are closed.', from: 'the hours of the signups of these days' }, { at: at(-74) });
    step(book.openTest, { question: 'Does a barber who is oddly calm bring signups for less than showing how the page works?', change: 'The same offer, told as a scene and not as a demonstration.', expects: 'About 5 € a signup against 10 €.', enough: '40 € on each, or five signups in one of them.', look: day(-24), ads: ['saturday', 'by-hand', 'empty-chair'] }, { at: at(-74), today: day(-74) });
  });
  visit(-50, 'I turned off The mirror: 12 clicks and one signup for 14 €. The other three stay on.', -26, () => {
    step(book.noteDone, { what: 'Turned off The mirror', kind: 'turn_off', ad: 'mirror', why: 'One signup for 14.20 €, when Saturday rush brings them for 4 €. The money does more there.', by: 'Claude', numbers: { spend: 14.2, impressions: 1480, clicks: 12, signups: 1, results: 1 } }, { at: at(-49.95) });
    step(book.noteDone, { what: 'Turned off Santa’s haircut', kind: 'turn_off', ad: 'santa', why: null, by: 'owner', hand: true }, { at: at(-44) });
  });
  visit(-26, 'Saturday rush brings most of the signups, at 4 € each, so I gave it five more days. A new scene about Mondays is written.', -2, () => {
    step(book.noteDone, { what: 'Give Saturday rush 5 more days', kind: 'turn_on', ad: 'saturday', why: '15 signups at 3.82 €, under the 6 € one may cost, and it did not get dearer with a second day of the same money.', by: 'Claude', amount: 100, currency: 'EUR' }, { at: at(-25.95) });
    step(book.closeTest, { test: 't3', result: 'Saturday rush: 15 signups at 3.82 €. By hand and The empty chair: 2 between them for 60 €.', learned: 'The calm barber works, and showing the page does not. The next ones start from somebody who is calm and somebody who has to ask.', right: true }, { at: at(-25.9) });
  });
  visit(-2, 'No sale to count today, 24 signups in all for 209 €. I wrote and filmed one about Mondays: it waits for your yes. By hand goes off if it brings none today.', 22, () => {
    step(book.openTest, { question: 'Is it the calm, or is it Saturday, what makes them sign up?', change: 'The same calm barber on a Monday, with the shop closed.', expects: 'Signups at about 4 €, as in Saturday rush.', enough: '40 €, or five signups.', look: day(70), ads: [film] }, { at: at(-1.95), today: day(-2) });
    step(book.noteDone, { what: 'Film Quiet phone', kind: 'film', ad: film, why: 'The calm barber works on a Saturday. This one says whether it works on any other day.', by: 'Claude', amount: 1.52, currency: 'USD' }, { at: at(-1.9) });
  });
  const dir = ensureDir(join(ws, 'agency'));
  writeJson(join(dir, 'notebook.json'), now);
  writeJson(join(dir, 'budget.json'), { version: 1, id: 'seeded', state: 'on', total: 1500, day: 150, films: 10, currency: 'EUR', until: day(26 * 24), show_first: true, approved_at: at(-75), approved_by: 'owner', from: { day: day(-75), spent: {} } });
}

/** The ads of Slotly on TikTok, and what came of them. The sketches of its scenes stand in for their videos. */
async function seedAds(ws, drafts, sketches) {
  const at = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
  // [id, name, first line, days, hours to its end, state, off by itself, spend, views, clicks, stayed 2 s, signups]
  const ran = [
    ['saturday', 'Saturday rush', 'Eleven haircuts and nobody called?', 11, 200, 'running', false, 57.29, 6205, 95, 1359, 15],
    ['walk-in', 'The walk-in', 'You cannot just walk in any more.', 4, 52, 'running', false, 12.1, 1260, 19, 270, 1],
    ['pick-an-hour', 'Pick an hour', 'Watch me book a haircut in ten seconds.', 4, 52, 'running', false, 27.4, 3010, 31, 410, 1],
    ['by-hand', 'By hand', 'This is my appointment book. It is a napkin.', 4, 28, 'running', false, 19.8, 2240, 17, 298, 0],
    ['day-off', 'Day off', 'Who is cutting hair today?', 2, 47, 'in review', false, 0, 0, 0, 0, 0],
    ['mirror', 'The mirror', 'Look at your phone. Now look at me.', 2, 20, 'paused', true, 14.2, 1480, 12, 201, 1],
    ['santa', 'Santa’s haircut', 'Santa! You have no appointment.', 2, -20, 'paused', false, 38.6, 4390, 52, 790, 3],
    ['empty-chair', 'The empty chair', 'This chair cost me 900 dollars last month.', 3, -20, 'paused', false, 40.02, 4802, 44, 712, 2],
  ];
  const videos = ensureDir(join(ws, 'launch', 'videos'));
  ran.forEach(([id], index) => ['mp4', 'jpg'].forEach((ext) => copyFileSync(join(drafts, `${sketches[index % sketches.length]}.${ext}`), join(videos, `${id}.${ext}`))));
  writeJson(join(ws, 'launch', 'launch.json'), {
    version: 1, id: 'seeded', created_at: at(-98), plan_hash: 'an-earlier-plan', pattern_id: 'odd-calm', name: 'Oddly calm',
    settings: { mode: 'ad', goal: 'signups', profile: null, advertiser_id: '700000000000001', identity_id: 'slotly', countries: ['US'], daily_budget: 20, days: 3, landing_url: 'https://slotly.example/', hooks: ran.map(([id]) => id), ad_text: 'Clients pick an hour by themselves.', pixel_id: '600000000000001', languages: ['en'] },
    account: { id: '700000000000001', name: 'Slotly ads', currency: 'EUR' }, identity: { id: 'slotly', type: 'BC_AUTH_TT', name: 'Slotly', bc: '1' },
    posts: {}, creatives: {}, campaign: { id: 'c-empty-chair', name: 'OpenAdStudio · Oddly calm', smart: true }, adgroup: { id: 'g-empty-chair', name: 'US · signups', ends_at: at(-20), end_date: at(-20).slice(0, 10), shown: { languages: ['en'] } },
    ads: Object.fromEntries(ran.map(([id, label, say, days, end, said, off]) => [id, { id: `a-${id}`, name: `${id} · ${say}`, url: `https://slotly.example/?utm_content=${id}`, state: said, note: null, pixel_id: '600000000000001', label, say, own_video: true, ...(off ? { off: true } : {}), ...(id === 'empty-chair' ? {} : { campaign_id: `c-${id}`, adgroup_id: `g-${id}`, daily_budget: 20, days, ends_at: at(end) }) }])),
    status: 'live', step: 'Running', error: null, live_since: at(-96), videos: {}, updated_at: at(0), checked_at: at(0), buttons: '1',
  });
  const rows = ran.filter((row) => row[7]).map(([id, , , , , , , spend, impressions, clicks, stayed, signups]) => ({ dimensions: { ad_id: `a-${id}` }, metrics: { ...Object.fromEntries(KEYS.map((key, k) => [key, [spend, impressions, clicks, stayed, Math.round(stayed / 3), Math.round(stayed / 9)][k]])), user_registration: signups } }));
  await results.fetchResults({ fetchImpl: standIn(rows) });
}
