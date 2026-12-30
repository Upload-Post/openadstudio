import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { adsAtWork, approveBudget, budgetOffer, dayName, doneInside, fitsStill, insideBudget, isRunByAgent, noteDone, pastBudget, stopAll } from './agency.mjs';
import { called, countriesSaid, filmPlan, lastDayOf, launchSettings, maybeOut, moneyOf, nameOf, short, whereOf } from './agent.mjs';
import { pageIsThere } from './brand.mjs';
import { filmsAreIn, siteBefore } from './cloud/routes.mjs';
import { cloud, currentWorkspace, getSecret, home, readJson, readSettings, writeJson } from './config.mjs';
import { countedBy, kindOf } from './conversions.mjs';
import { isHeard, readConversion } from './counting.mjs';
import { readDays } from './days.mjs';
import { MORE_DAYS, isChanged, offerOnThere, offerThere, optionsThere, readThere, refreshThere, turnOnThere } from './elsewhere.mjs';
import { linkTo } from './files.mjs';
import * as ads from './launch.mjs';
import { AD_NETWORKS, isNetwork, networkOfAd } from './networks.mjs';
import { falOAuth } from './oauth.mjs';
import { panelState, startDrafts, stopPanel } from './panel.mjs';
import { busyRun, startRun } from './runs.mjs';
import { isActed, takeKey } from './script.mjs';
import { pageOf as placeOf, siteOf } from './site.mjs';
import * as studio from './studio.mjs';
import { creativeState, draftFile, readPlan, versionHash, videoFile } from './studio.mjs';
import { UserError, readInputs, workspaceDir } from './workspace.mjs';

/**
 * The owner's yes. What an agent wants that pays or publishes is never done when it asks: it becomes a question, worded
 * and priced here from what is on file. The agent says which thing and for how many days, and none of its words are in
 * the question. The owner answers on the page or in the agent's own terminal (mcp.mjs), with the number shown:
 *
 * - the yes is to that amount and to nothing else: it is priced again just before acting, and if the price moved, or
 *   what it is for did, nothing is done and the new question comes back;
 * - it acts once: the question is gone before the work starts;
 * - it is about the business that was open when it was asked.
 *
 * Questions live in memory for half an hour. Every one, and how it ended, is a line of `approvals.jsonl` in the workspace.
 *
 * With a budget the owner approved (agency.mjs), what fits in it is their yes already: it is done when it is asked for,
 * with the agent's reason, and written down like any other. What the budget keeps for their eyes, a video nobody saw or an
 * ad that opens a page that is not surely theirs, is still a question (`inside`), and waits for days: the agent asked for it
 * by itself, and they are not there.
 *
 * In the web version (docs/web.md) only the page answers, and the agent asks afterwards how it went (`askNow`). A person's
 * process sleeps there and is another one each time it wakes, so what is in memory is in `asks.json` too, beside the
 * settings.
 */
export const ASK_MS = 30 * 60_000;
/** What somebody they let in asks for waits a day: they are not there to see it. It is priced again before anything is done, as always. */
const GUEST_MS = 24 * 3_600_000;
/** What an agent that works by itself asks for (`inside`). */
const INSIDE_MS = 3 * GUEST_MS;
/** Of the questions that are over, how many are remembered, and for how long, for the agent that asked them. */
const OVER = { most: 60, ms: 24 * 3_600_000 };
/** Questions a business may have waiting at once. More than somebody reads one by one is a yes given without reading. */
const MOST_OPEN = 5;
/** How long an agent waits for a sketch before it is told to come back: Codex stops a tool after 60 seconds. */
const SKETCH_S = 40;

/** What can be asked for. `turn_on` becomes `more_days` by itself for an ad that runs already. */
const KINDS = ['film', 'turn_on', 'turn_on_all', 'add_ad', 'publish', 'budget'];
/** The ones a run does, and there is one run at a time. */
const RUNS = ['film', 'add_ad', 'publish'];
const open = new Map();
/**
 * What the owner said no to, by workspace: `{ what, hooks, at }`, and `thing` and `amount` when it was said on the page. An
 * agent does not offer it again that day (agent.mjs nextFor), and what was refused on the page is not asked again for half
 * an hour (`mayAsk`). A terminal may say no by itself when nobody is at it, so its no holds nothing back.
 */
const refusals = new Map();
const isToday = (item) => new Date(item.at).toDateString() === new Date().toDateString();
const isRecent = (item) => Date.now() - Date.parse(item.at) < ASK_MS;
function refused(ws) {
  recall();
  return (refusals.get(ws) ?? []).filter((item) => isToday(item) || isRecent(item));
}
export const refusedToday = (ws = currentWorkspace()) => refused(ws).filter(isToday);

/** How each question of the last hours ended, by its id: `{ id, what, title, answer, text, run, next, at }`. Only in the web version. */
const over = new Map();
const written = () => join(home(), 'asks.json');
let recalled = null;

/** Takes up, once, what the process before this one left written. */
function recall() {
  if (recalled === written()) return;
  recalled = written();
  const left = readJson(recalled) ?? {};
  for (const one of [open, refusals, over]) one.clear();
  for (const ask of left.open ?? []) open.set(ask.id, ask);
  for (const item of left.over ?? []) over.set(item.id, item);
  for (const [ws, said] of Object.entries(left.refusals ?? {})) refusals.set(ws, said);
}

/** A question that was being acted on when the process ended was not answered yet: it goes before anything is done. */
function remember() {
  // On a computer only what waits for days is written: the rest is over in half an hour, and whoever asked is still there.
  const waits = [...open.values()].filter((ask) => cloud() || ask.inside);
  if (!cloud() && !waits.length && !existsSync(written())) return;
  writeJson(written(), { open: waits.map(({ acting: _, ...ask }) => ask), over: [...over.values()], refusals: Object.fromEntries([...refusals.keys()].map((ws) => [ws, refused(ws)])) });
}

/** Writes down what came of a question, for whoever asked it. `answer`: yes, no, or gone when nobody gave one, `late` when its half hour went by. */
function ends(ask, answer, words, run = null, { late = false } = {}) {
  if (!cloud()) return remember();
  over.delete(ask.id);
  over.set(ask.id, { id: ask.id, what: ask.what, title: ask.title, answer, text: words, run, next: null, at: new Date().toISOString(), ws: ask.ws, by: ask.by, about: ask.about ?? null, late, ...(ask.day ? { day: true } : {}), ...(ask.alone ? { alone: true } : {}) });
  for (const [id, item] of over) if (over.size > OVER.most || Date.now() - Date.parse(item.at) > OVER.ms) over.delete(id);
  remember();
}

/** Says of a question that is over which one they are asked in its place. */
function followedBy(id, next) {
  if (!over.has(id)) return;
  over.get(id).next = next;
  remember();
}

/** How a question stands, for the agent that asked it: `answer` is null while it waits, `next` the one that took its place. Throws for one nobody remembers. */
export function askNow(id) {
  const waits = current().find((ask) => ask.id === id);
  if (waits) return { id, what: waits.what, title: waits.title, answer: null, text: null, run: null, next: null };
  const item = over.get(id);
  if (!item) throw new UserError('There is no question with that id. Ask for it again if they still want it.');
  const { at: _at, ws: _ws, by: _by, about: _about, late: _late, alone: _alone, ...told } = item;
  return told;
}

/** The questions of whoever runs the ads by itself that the owner answered in the last hours, by their ids: it was not here to hear it. */
export function answeredIn(ws = currentWorkspace()) {
  recall();
  return [...over.values()].filter((one) => one.ws === ws && one.alone && ['yes', 'no'].includes(one.answer)).map(({ id }) => id);
}

/**
 * How the last question of a business ended, for the page that the person is sent to: they may come after its half hour,
 * and it is then over with nothing done. Null when there was none. Only in the web version.
 */
export function lastAsk(ws = currentWorkspace()) {
  current();
  const item = [...over.values()].filter((one) => one.ws === ws && !one.next).at(-1);
  return item ? { what: item.what, title: item.title, answer: item.answer, late: item.late === true, by: item.by, about: item.about, ...(item.day ? { day: true } : {}) } : null;
}

/** Who is at the other end, in the three words the page uses. The client says its own name; anything else is nobody's. */
export const whoIs = (name) => (/codex/i.test(name ?? '') ? 'Codex' : /claude/i.test(name ?? '') ? 'Claude Code' : 'Your agent');

const cents = (value) => Math.round(value * 100) / 100;
const same = (one, other) => Math.abs(one - other) <= 0.005;
const plural = (count, one) => `${count} ${count === 1 ? one : `${one}s`}`;
const names = (list) => (list.length < 2 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

function log(ws, entry) {
  appendFileSync(join(workspaceDir(ws), 'approvals.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`, { mode: 0o600 });
}
/** The ad or the scene a question is about, when it is about one. */
const aboutOf = ({ spec }) => spec.hook ?? (spec.hooks?.length === 1 ? spec.hooks[0] : null);
const told = (ask) => ({ id: ask.id, what: ask.what, title: ask.title, amount: ask.amount, currency: ask.currency, by: ask.by });

/** The questions still open, without the ones whose half hour is over. */
function current() {
  recall();
  for (const [id, ask] of open) {
    if (Date.parse(ask.expires_at) > Date.now() || ask.acting) continue;
    open.delete(id);
    log(ask.ws, { ...told(ask), answer: 'no answer' });
    ends(ask, 'gone', `Nobody answered it in ${ask.inside ? 'three days' : ask.day ? 'a day' : 'half an hour'}, so nothing was done.`, null, { late: true });
    // The agent that asked is not here to hear it: it reads it in its notebook the next time it comes.
    if (ask.inside) noteDone({ what: `Three days with no answer to: ${ask.title}`, ad: aboutOf(ask), by: 'owner', hand: true }, ask.ws);
  }
  return [...open.values()];
}

/** What the page and an agent are shown of a question: never what it does inside. */
const shown = ({ spec: _spec, ws: _ws, thing: _thing, acting: _acting, exactly: _exactly, money: _money, alone: _alone, ...ask }) => ask;
export const asksState = (ws = currentWorkspace()) => current().filter((ask) => ask.ws === ws).map(shown);

/** What was asked for, in a known shape. Everything else of the request is dropped, words above all. */
export function askSpec(body) {
  const given = body && typeof body === 'object' ? body : {};
  if (!KINDS.includes(given.what)) throw new UserError('That cannot be asked for.');
  const id = (value) => (typeof value === 'string' && /^[a-z0-9-]{1,48}$/.test(value) ? value : null);
  const spec = { what: given.what };
  if (given.what === 'film') {
    const asked = Array.isArray(given.hooks) ? given.hooks : [];
    // One that is no id is refused, never left out: the rest would be asked for as if it were all.
    const odd = asked.find((one) => !id(one));
    if (odd !== undefined) throw new UserError(`${called(short(odd, 60))} is not the id of a scene.`);
    spec.hooks = [...new Set(asked)].sort();
    if (!spec.hooks.length) throw new UserError('Say which scene to film, by its id.');
  } else if (given.what === 'turn_on' || given.what === 'add_ad') {
    spec.hook = id(given.hook) ?? (given.what === 'turn_on' && networkOfAd(given.hook) ? given.hook : null);
    if (!spec.hook) throw new UserError('Say which ad, by its id.');
    // Said and wrong is refused, never read as the usual: a budget nobody meant would be on the question.
    if (given.days !== undefined && given.days !== null) {
      if (!Number.isInteger(given.days) || given.days < 0 || given.days > 30) throw new UserError('Days are a whole number, 30 at most.');
      spec.days = given.days;
    }
    if (given.what === 'add_ad' && given.daily !== undefined && given.daily !== null) {
      if (!(typeof given.daily === 'number' && given.daily > 0 && given.daily <= 1e9)) throw new UserError('The budget a day is a number, in the currency of the ad account.');
      spec.daily = given.daily;
    }
    if (given.what === 'add_ad' && ![undefined, null, 'tiktok'].includes(given.network)) {
      if (!isNetwork(given.network)) throw new UserError('An ad goes on tiktok, x or pinterest.');
      spec.network = given.network;
      // What the ad says there, when the owner said it. It is in the question whole, inside quotes.
      const words = Object.fromEntries(['text', 'title', 'page'].filter((key) => typeof given[key] === 'string' && given[key].trim()).map((key) => [key, given[key].slice(0, 5000)]));
      if (Array.isArray(given.countries) && given.countries.length) words.countries = given.countries.filter((code) => typeof code === 'string').slice(0, 60).map((code) => code.slice(0, 40));
      spec.given = words;
    } else if (given.what === 'add_ad') {
      if (['title', 'countries'].some((key) => given[key] !== undefined && given[key] !== null)) throw new UserError('Beside the ads on TikTok it is shown to the same people, with no title. Another title or country is only for x and pinterest.');
      // Another text or page than the ones of its plan: both are in the question, or in what was done.
      const own = Object.fromEntries(['text', 'page'].filter((key) => typeof given[key] === 'string' && given[key].trim()).map((key) => [key, given[key].trim().slice(0, 2000)]));
      if (Object.keys(own).length) spec.own = own;
    }
    // From the next midnight of the ad account: whole days compare, and today is left as it is.
    if (given.what === 'add_ad' && given.start === 'tomorrow') {
      if (spec.network) throw new UserError('Only an ad on TikTok can start tomorrow. On x and pinterest it starts when it is made.');
      spec.later = true;
    }
  } else if (given.what === 'publish') spec.launch = given.launch && typeof given.launch === 'object' && !Array.isArray(given.launch) ? given.launch : {};
  // The amounts are read, and refused, where a budget is (agency.mjs budgetAsked).
  else if (given.what === 'budget') spec.budget = Object.fromEntries(['total', 'day', 'films', 'most', 'days', 'show_first'].filter((key) => given[key] !== undefined && given[key] !== null).map((key) => [key, given[key]]));
  return spec;
}

/** Facts of a question, one a line: a terminal cuts a long line at its edge, and what starts by itself was behind the cut. */
const facts = (...items) => items.flat().filter(Boolean).join('\n');
/**
 * The page an ad opens: its site first, whole however long it is, and apart from the rest, which can be written to look
 * like another site. One that is not the business's own is said to be another.
 */
function opens(page, ws) {
  const { host, pathname, search, hash } = new URL(page);
  const [site, own] = [siteOf(page), siteOf(readInputs(ws)?.url)];
  const rest = `${pathname}${search}${hash}`;
  return `Page: ${host}${own && site !== own && !site.endsWith(`.${own}`) ? ', which is not the site of this business' : ''}${rest === '/' ? '' : `, at ${short(rest, 120)}`}`;
}
/** What `opens` goes by, when an agent changed it lately: a page of its own would else read as theirs. */
function moved(ws) {
  const [was, is] = [cloud() ? siteOf(siteBefore(ws)) : null, siteOf(readInputs(ws)?.url)];
  return was && was !== is && `An agent changed the site of this business in the last 7 days: it was ${was}, and now it is ${is}.`;
}
/**
 * Whether a page is not surely theirs: on another site, on a site many share (a shop in a marketplace) but not under their
 * own address there, or on one an agent wrote lately. Inside a budget too, an ad that opens it goes out only once they said yes.
 */
function isAway(page, ws) {
  const own = readInputs(ws)?.url;
  if (!page || !own || moved(ws)) return true;
  const [site, theirs] = [siteOf(page), siteOf(own)];
  if (site !== theirs) return !site?.endsWith(`.${theirs}`);
  const [at, home] = [placeOf(page), placeOf(own)];
  return Boolean(home) && at !== home && !at?.startsWith(`${home}/`);
}
/** Where the money of an ad goes: who sees it, the page it sends them to and what it says. */
const goes = ({ shown_in, page, text }, ws) => [shown_in && `Shown in ${shown_in}.`, page && opens(page, ws), page && moved(ws), text && `Text: ${called(short(text, 120))}`];

/** The clock of an ad account, as people say it: its days are not everybody's. */
const clockOf = (zone) => (!zone || /^(?:etc\/)?(?:utc|gmt)$/i.test(zone) ? 'UTC time' : `the clock of ${zone.split('/').at(-1).replace(/_/g, ' ')}`);

/** The question of a film that goes to another network, or of an ad there that is turned on or given more days (elsewhere.mjs). */
async function priceThere(spec, ws) {
  const network = spec.network ?? networkOfAd(spec.hook);
  const { name } = AD_NETWORKS[network];
  const spend = (amount, currency) => `Yes, spend up to ${moneyOf(amount, currency)}`;
  const until = (account, iso) => lastDayOf({ account }, iso);
  if (spec.what === 'add_ad') {
    // What was missing may have been put right a moment ago, in another tab. Kept for ten minutes when nothing is.
    const { lacks, known } = await optionsThere(network);
    if (lacks) {
      const { lacks: still } = await optionsThere(network, { refresh: true });
      if (still) throw new UserError(`${still.line || `Ads on ${name} are not available in their Upload-Post account.`} They see to it on the dashboard: dashboard {"page":"launch"}.`);
    }
    const { days, daily, given } = spec;
    const offer = await offerThere({ network, scene: spec.hook, days, daily, given, ws });
    const { account, from, currency } = offer;
    const handle = String(from.handle ?? from.name ?? '').replace(/^@/, '');
    return {
      what: 'add_ad',
      title: `Put ${called(short(offer.label.replace(new RegExp(` on ${name}$`), ''), 60))} on ${name}`,
      hooks: [offer.hook],
      line: facts(
        `${moneyOf(offer.daily, currency)} a day for ${plural(offer.days, 'day')}, until ${until(account, offer.ends_at)} by ${clockOf(account.timezone)}.`,
        `It starts by itself as soon as ${name} takes it.`,
        `It comes out from ${handle ? `@${short(handle, 60)}` : `your ${name} account`}, only as an ad.${network === 'pinterest' ? ' Pinterest marks it as made with AI.' : ''}`,
        `Shown in ${countriesSaid(offer.countries)}.`,
        opens(offer.page, ws),
        moved(ws),
        `Text: ${called(short(offer.text, 900))}`,
        offer.notice && `It ends with ${called(short(offer.notice, 80))}`,
        offer.title && `${network === 'x' ? 'Its card says' : 'Title:'} ${called(short(offer.title, 120))}`,
        Number.isFinite(offer.left) && `The account has ${moneyOf(offer.left, currency)} left, and stops there.`
      ),
      amount: offer.amount,
      currency,
      yes: spend(offer.amount, currency),
      exactly: offer.seal,
      show: [videoFile(spec.hook, ws)],
      act: () => startRun({ task: 'put-ad', options: { put: { network, hook: spec.hook, days: offer.days, daily: offer.daily, approved: offer.amount, seal: offer.seal, given: given ?? {} } }, onStart: () => stopPanel() }).then((run) => ({ run, text: `${called(short(offer.label, 80))} is being made, up to ${moneyOf(offer.amount, currency)}.` })),
    };
  }
  const record = readThere(network, ws);
  const ad = record?.ads[spec.hook];
  if (!ad) throw new UserError(`${called(spec.hook)} is not one of the ads.${record ? ` On ${name} there is: ${Object.keys(record.ads).join(', ') || 'none'}.` : ` There is none on ${name}.`}`);
  const { standing } = ads.standOf(record, spec.hook);
  const running = ['running', 'scheduled', 'review'].includes(standing);
  const days = spec.days ?? (running || standing === 'over' ? MORE_DAYS : 0);
  const offer = offerOnThere({ record, id: spec.hook, days });
  const said = called(short(ad.label, 80));
  return {
    what: running ? 'more_days' : 'turn_on',
    hooks: [spec.hook],
    title: running ? `Give ${said} ${plural(offer.days, 'more day')}` : `Turn on ${said}`,
    line: facts(`${moneyOf(offer.daily, offer.currency)} a day${offer.days && !running ? ` for ${plural(offer.days, 'day')}` : ''}, until ${until(record.account, offer.ends_at)} by ${clockOf(record.account.timezone)}.`, goes(whereOf(record, spec.hook), ws)),
    amount: offer.amount,
    currency: offer.currency,
    yes: spend(offer.amount, offer.currency),
    exactly: JSON.stringify([record.id, offer.ends_at]),
    act: () => turnOnThere({ hook: spec.hook, days, approved: offer.amount, ends_at: offer.ends_at, shown: record.id, ws }).then(() => ({ text: `${said} is on: up to ${moneyOf(offer.amount, offer.currency)} more, until ${until(record.account, offer.ends_at)}.` })),
  };
}

/** The question of a budget the agent may work in by itself (agency.mjs): what it may spend, until when, and what it does without asking. */
function priceBudget(given, ws) {
  const { asked, until, goes, spent } = budgetOffer(given, ws);
  const { currency, total, day, films, most, show_first } = asked;
  return {
    what: 'budget',
    title: 'Let your agent run your ads',
    hooks: [],
    line: facts(
      `Up to ${moneyOf(total, currency)} in all, and ${moneyOf(day, currency)} on one day, until ${dayName(until)}.${goes && spent > 0 ? ` ${moneyOf(spent, currency)} of it are spent already.` : ''}`,
      films > 0 ? `Up to ${moneyOf(films, 'USD')} more for filming, on your own fal account.` : 'Filming is asked to you each time.',
      most && `You would pay ${moneyOf(most, currency)} at most for one.`,
      'Inside that it turns ads on and off and gives them days by itself.',
      show_first ? 'You see each new video, and say yes, before it goes out.' : 'New videos go out without you seeing them first.',
      'You can stop everything at any moment on the dashboard.'
    ),
    amount: total,
    currency,
    yes: `Yes, up to ${moneyOf(total, currency)} in all`,
    exactly: flat([total, day, films, most, until, String(show_first)].map(String)),
    act: async () => {
      await approveBudget(given, { ws });
      return { text: `The budget is on, until ${dayName(until)}. Call agency {"action":"begin"} to start.` };
    },
  };
}

/** What was asked of a launch that the campaign on TikTok was not made with. `now`, `before`: settings in their one shape (launch.mjs normalizeSettings). */
const FIELD = { scenes: 'hooks', public_posts: 'mode', goal: 'goal', profile: 'profile', daily_budget: 'daily_budget', days: 'days', countries: 'countries', landing_url: 'landing_url', ad_text: 'ad_text' };
const flat = (value) => JSON.stringify([value ?? null].flat().sort());
const differs = (given, now, before) => Object.keys(FIELD).some((key) => ![undefined, null].includes([given[key]].flat()[0]) && flat(now[FIELD[key]]) !== flat(before[FIELD[key]]));

/**
 * What a request comes to right now: `{ what, title, line, amount, currency, yes, act }`, or `{ free: true, act }` when
 * there is nothing to say yes to. `exactly`: what the yes is to beyond those words, which are too few to hold a script or
 * a film. `show`: the files the owner sees before they are asked, the free sketch or the finished video. `money`: what a
 * budget has to have room for (agency.mjs insideBudget), and `tested` the scenes nobody has spent on yet. `inside`: it
 * waits for days, so it says for how many days an ad is and not until which. Throws the reason when it cannot be done.
 */
async function price(spec, ws, { inside = false } = {}) {
  if (spec.what === 'budget') return priceBudget(spec.budget, ws);
  if (spec.network || networkOfAd(spec.hook)) {
    adsAtWork();
    return priceThere(spec, ws);
  }
  // Upload-Post may take a while to answer, and another video may come meanwhile: what the yes is to is read after it.
  // What was missing at Upload-Post may have been put right a moment ago, in another tab.
  const options = spec.what === 'publish' ? await ads.launchOptions({ refresh: Boolean(cloud()) && ads.barredFromAds(readSettings().upload_post).length > 0 }) : null;
  // And how the ads stand that a new campaign would put away: asked for first, so what follows goes by what TikTok says.
  const unread = spec.what === 'publish' ? await ads.lookBefore({ ws }) : null;
  const creative = await creativeState(ws);
  const launch = await ads.launchState(ws, creative);
  const state = { creative, launch };
  const name = (hook) => called(nameOf(state, hook));
  const made = ads.readLaunch(ws);
  const spend = (amount, currency) => `Yes, spend up to ${moneyOf(amount, currency)}`;
  const videoOf = (hook) => creative.videos.find((video) => video.hook === hook && video.current);
  // On the web a video is sent from their computer, and another of the same scene, or another cover, may come after it: the yes is to those very files.
  const sealOf = (hook) => [videoOf(hook)?.version_hash ?? null, ...(cloud() ? [videoOf(hook)?.sha256 ?? null, videoOf(hook)?.cover ?? null] : [])];
  // And the work that begins with the yes is told which ones, because it looks again before anything leaves.
  const hashes = (hooks, key) => Object.fromEntries(hooks.filter((hook) => cloud() && videoOf(hook)?.[key]).map((hook) => [hook, videoOf(hook)[key]]));
  const seenOf = (hooks) => ({ seen: hashes(hooks, 'sha256'), covers: hashes(hooks, 'cover') });

  if (spec.what === 'film') {
    const work = filmPlan(creative, spec.hooks);
    const act = (cap, yes) => startRun({ task: 'make-creatives', options: { cap, hooks: spec.hooks, ...(yes ? { yes } : {}) }, onStart: () => stopPanel() }).then((run) => ({ run, text: cap ? `Filming started, up to ${moneyOf(cap, 'USD')}.` : 'It is being finished, for nothing.' }));
    if (!work.usd && cloud()) throw new UserError(`${names(spec.hooks.map(name))} ${spec.hooks.length === 1 ? 'is' : 'are'} filmed already, and only the finish is left, which is free. Call: work {"what":"finish"}`);
    if (!work.usd) return { free: true, act: () => act(0) };
    if (!falOAuth.connected() && !getSecret('fal_api_key')) throw new UserError('fal films the videos and is not connected yet. The owner connects it on the dashboard, under Connections.');
    // On the web the yes is a button, so it is to the very limit the page has for the same film (web/views/create.js capFor). In a terminal the number is typed: a whole one.
    const amount = cloud() ? Math.ceil((cents(work.usd) * 1.25 + 0.1) * 100) / 100 : Math.ceil(work.usd * 1.25 + 0.1);
    const { plan } = readPlan(ws);
    const scenes = spec.hooks.map((hook) => plan.hooks.find((item) => item.id === hook));
    const keyOf = (hook) => (isActed(plan) ? takeKey(plan, hook) : versionHash(plan, hook.id, { ws }));
    const again = scenes.filter((hook) => creative.videos.some((video) => video.hook === hook.id));
    // Nobody is asked to pay for what they cannot see: on the web the sketch comes from the agent's computer.
    const bare = cloud() ? scenes.filter((hook) => !studio.sketchOn(ws, hook)) : [];
    /** The scenes fal may have charged for already, with no film of them here. One it still has is told of as `held`. */
    const doubted = (why) => scenes.filter((hook) => creative.films?.[hook.id]?.doubt === why && !creative.films[hook.id].held).map((hook) => name(hook.id));
    const [stopped, unheard] = [doubted('stopped'), doubted('asked')];
    const it = (some) => (scenes.length === 1 ? 'it' : names(some));
    if (bare.length) throw new UserError(`${names(bare.map((hook) => name(hook.id)))} ${bare.length === 1 ? 'has' : 'have'} no sketch of the scene as it is now. The camera follows it, and they see it before they are asked. Call: work {"what":"finish"}. It draws it for nothing. Then ask for this again.`);
    return {
      what: 'film',
      title: `Film ${scenes.length === 1 ? name(spec.hooks[0]) : plural(scenes.length, 'video')}`,
      hooks: spec.hooks,
      line: facts(
        scenes.map((hook) => `${scenes.length === 1 ? 'It opens' : `${name(hook.id)} opens`} with ${called(short(hook.lines?.[0]?.say ?? hook.say, 120))}`),
        `About ${moneyOf(work.usd, 'USD')}, on your own fal account.`,
        again.length && `${scenes.length === 1 ? 'It was' : `${names(again.map((hook) => name(hook.id)))} ${again.length === 1 ? 'was' : 'were'}`} filmed and paid for once, and changed since: this pays for ${again.length === 1 ? 'it' : 'them'} again.`,
        work.held && 'The last try was cut off: if the film is there it is brought, and not paid again.',
        stopped.length && `You stopped ${it(stopped)} while fal was filming, and fal may charge for that too: this is paid on top.`,
        unheard.length && `fal was asked for ${it(unheard)} before and never answered: if it had begun, you are told before anything more is paid.`
      ),
      amount,
      currency: 'USD',
      // Said beside the question, and no part of what the yes is to: they may put it right before they answer.
      ...(cloud() ? { about: cents(work.usd), note: ads.barredFromAds(readSettings().upload_post)[0]?.line ?? null } : {}),
      yes: spend(amount, 'USD'),
      exactly: flat(scenes.map(keyOf)),
      show: spec.hooks.map((hook) => creative.drafts?.[hook]?.current && draftFile(hook, 'mp4', ws)),
      money: { film: amount },
      tested: spec.hooks,
      act: () => act(amount, cloud() ? { scripts: Object.fromEntries(scenes.map((hook) => [hook.id, keyOf(hook)])) } : null),
    };
  }

  if (spec.what === 'publish') {
    if (!ads.launchable(launch, spec.launch.scenes ?? made?.again).length) throw new UserError('There is no finished video of the scenes as they are now. Make one first.');
    // What would be refused once it starts is refused here, before anybody is asked for a yes.
    const settle = (conversion) => {
      const wanted = launchSettings({ ...state, options, conversion, cloud: cloud(), workspace: { inputs: readInputs(ws) } }, spec.launch);
      const currency = options.accounts?.find((item) => item.id === wanted.advertiser_id)?.currency;
      const { settings, problems } = ads.normalizeSettings(wanted, { videos: ads.launchable(launch, wanted.hooks), plan: launch.plan, currency, counts: kindOf(conversion) });
      if (problems.length) throw new UserError(problems[0]);
      return { wanted, currency, settings, counts: kindOf(conversion) };
    };

    // An ad on TikTok cannot be moved to another country, page, text or budget, nor made to look for something else, and a
    // campaign takes no other version. The one there goes on as it was made, or it is put away for a new one, as "Set up a
    // new campaign" does on the page.
    const there = made?.campaign?.id && !launch.stale ? made : null;
    const business = readConversion(ws);
    const since = Boolean(there) && countedBy(there) !== kindOf(business);
    let { wanted, currency, settings, counts } = settle(since ? { ...business, kind: countedBy(there).kind } : business);
    const standing = Object.values(launch.ads ?? {}).map((ad) => ad.standing);
    const beside = settings.hooks.filter((hook) => launch.add?.[hook]);
    if (standing.some((one) => ['running', 'scheduled', 'review', 'broke'].includes(one))) throw new UserError(`Ads are on, and a new campaign would put them away. ${beside.length ? `${names(beside.map(name))} can go beside them: add_ad {"scene":"${beside[0]}"}.` : 'It can be prepared once their days are over, or once the owner wants them off.'}`);
    if (beside.length === settings.hooks.length && Object.keys(spec.launch).every((key) => ['scenes', 'daily_budget', 'days'].includes(key))) throw new UserError(`${names(beside.map(name))} can go beside the ads that ran, which stay as they are: add_ad {"scene":"${beside[0]}"}. A new campaign puts them away: for one, say its countries too.`);
    // Ones that came from a computer are never gone on with (launch.mjs notFromHere): these go in a new campaign.
    const other = Boolean(there) && (Boolean(there.brought) || (standing.length > 0 && standing.every((one) => ['over', 'rejected'].includes(one))) || differs(spec.launch, settings, there.settings) || (since && ['signups', 'results'].includes(spec.launch.goal)));
    if (other && since) ({ wanted, currency, settings, counts } = settle(business));
    // The same that stops it halfway (launch.mjs mustBeHeard), with what to do about it.
    if (settings.goal === 'signups' && counts.kind !== 'signup' && (!there || other) && !isHeard(options.pixels?.find((pixel) => pixel.id === settings.pixel_id), business)) throw new UserError(`TikTok has not heard a ${counts.one} from their site yet, so it cannot look for ${counts.many}. Call: conversion {"action":"see"}. It says what is missing. Until then the ads can look for clicks, if they want: launch {"goal":"clicks"}`);
    if (there && !other && !['failed', 'preparing'].includes(there.status)) return { free: true, act: async () => ({ text: `That is on TikTok already, just as asked, and off: nothing was changed. ${there.live_since ? 'turn_on with one of its ads turns that one on again.' : 'turn_on asks the owner whether to turn it on.'}` }) };

    const before = (other || launch.stale) && Object.keys(made?.ads ?? {}).length > 0;
    if (before && unread && !unread.go) throw new UserError(unread.why);
    // Only of what was read it is said that it spends nothing.
    const away = before && (unread ? 'The ads made before are put away. They were off when they were last read here, and TikTok did not say now how they stand.' : 'The ads made before are put away and spend nothing.');
    const act = async (yes = null) => {
      // One that TikTok rejected may still pass its review: put away, it has to be off there too.
      if (other && made.status === 'live') await ads.pause({ ws });
      const run = await startRun({
        task: 'launch-ads',
        // Whole, with what was left empty too: a launch that goes on keeps its own choice for what it is not told.
        options: { launch: wanted, ...(yes ? { yes } : {}) },
        onStart: () => {
          stopPanel();
          if (other) ads.startOver({ ws });
        },
      });
      const text = [
        `Being prepared on TikTok, paused: ${names(settings.hooks.map(name))}, ${moneyOf(settings.daily_budget, currency)} a day${settings.hooks.length > 1 ? ' for all of them together' : ''} for ${plural(settings.days, 'day')} in ${countriesSaid(settings.countries)}, looking for ${settings.goal === 'signups' ? counts.many : 'clicks'}, to ${settings.landing_url}${settings.ad_text ? `, saying ${called(settings.ad_text)}` : '.'}`,
        away,
        settings.goal === 'signups' && !counts.tried && `OpenAdStudio has not made ads that look for ${counts.many} before, so TikTok has the last word: if it refuses something, wait says what, and it costs nothing.`,
        !settings.pixel_id && `Nobody will count their ${counts.many}, because the ad account has no pixel: the owner can count them and say how many (${counts.kind === 'signup' ? 'signups' : 'conversion, with action count'}).`,
      ];
      return { run, text: text.filter(Boolean).join(' ') };
    };
    // Posts of this same launch that are out already, on this same profile, are not published again (launch.mjs prepare).
    const gone = launch.stale || Boolean(made?.brought);
    const mine = Boolean(made) && !gone && made.settings?.profile === settings.profile;
    const older = Boolean(made) && gone && made.settings?.profile === settings.profile;
    const out = mine ? (made.posts ?? {}) : {};
    const posts = settings.mode === 'post' ? settings.hooks.filter((hook) => !(out[hook]?.state === 'published' && (!other || out[hook].item_id))) : [];
    if (!posts.length) return { free: true, act: () => act() };
    const handle = options.profiles?.find((profile) => profile.username === settings.profile)?.tiktok?.handle;
    const it = posts.length === 1 ? 'it' : 'them';
    return {
      what: 'publish',
      title: `Publish ${plural(posts.length, 'video')} on ${handle ? `@${short(handle, 60).replace(/^@/, '')}` : called(short(settings.profile, 60))}`,
      hooks: posts,
      line: facts(
        `${names(posts.map(name))}.`,
        `Anybody can see ${it} there.`,
        // Whole: it is what the yes is to, and what comes out in their name cannot be read afterwards.
        `Text: ${called(short(launch.plan.caption, Infinity))}`,
        mine && maybeOut(made) && 'The last try was cut off, so it may be out already: look at the profile first.',
        // Made again since, it is another video: the one of before is not taken down for it.
        older && (maybeOut(made) ? 'The video of the last try may be public already: look at the profile first.' : Object.values(made.posts ?? {}).some((post) => post.state === 'published') && 'The video published before stays on the profile. If they do not want both, they delete it in the TikTok app.'),
        `The ads made with ${it} stay paused: nothing is spent. They look for clicks, not for ${counts.many}.`,
        away,
        moved(ws)
      ),
      amount: posts.length,
      currency: null,
      yes: `Yes, publish ${posts.length}`,
      exactly: JSON.stringify([settings.profile, launch.plan.caption, posts.flatMap(sealOf)]),
      show: posts.map((hook) => videoFile(hook, ws)),
      act: () => act({ ...seenOf(posts), caption: String(launch.plan.caption ?? '') }),
    };
  }

  adsAtWork();
  if (!made) throw new UserError('There are no ads yet. Prepare them first.');
  const a = (offer) => `${moneyOf(offer.daily, offer.currency)} a day`;
  // What the ads say, who sees them and where they lead never change on TikTok for one launch: its id stands for all of it.
  const { id } = made;
  const groups = ads.budgetsOf(made);
  /** The budgets a day that some of the ads would spend. */
  const spends = (hooks, ends = null) => groups.filter((group) => group.hooks.some((hook) => hooks.includes(hook))).map((group) => ({ hooks: group.hooks, daily: group.daily, ends_at: ends ?? new Date(group.ends).toISOString() }));
  /** One the owner may have seen nowhere yet: it was made an ad and never ran. Of the ones from before that was written down, their numbers say it. */
  const ran = (hook) => Boolean(made.ads[hook]?.on_at) || (readDays(ws)?.rows ?? []).some((row) => row.launch === id && row.hook === hook && row.impressions > 0);
  const isNew = (hook) => !made.live_since || !ran(hook);
  /** One that never ran and would open a page that is not surely theirs. Of one that ran they said yes to its page, which never changes. */
  const leavesTheirs = (hook) => isNew(hook) && isAway(whereOf(made, hook).page, ws);

  if (spec.what === 'turn_on_all') {
    const offer = ads.offerAll(made);
    const count = offer.hooks.length;
    const apart = new Set(offer.hooks.map((hook) => lastDayOf(made, launch.ads?.[hook]?.ends_at))).size > 1;
    return {
      what: 'turn_on_all',
      title: count === 1 ? `Turn on ${name(offer.hooks[0])}` : `Turn on your ${count} ads`,
      hooks: offer.hooks,
      line: facts(count > 1 && `${names(offer.hooks.map(name))}.`, `${a(offer)}${count === 1 ? '' : ' in all'}, ${apart ? 'the last one ' : ''}until ${lastDayOf(made, offer.ends_at)}.`, [...new Set(offer.hooks.flatMap((hook) => goes(whereOf(made, hook), ws)))]),
      money: { launch: id, currency: offer.currency, budgets: spends(offer.hooks), unseen: offer.hooks.some(isNew), away: offer.hooks.some(leavesTheirs) },
      tested: offer.hooks.filter(isNew),
      amount: offer.amount,
      currency: offer.currency,
      yes: spend(offer.amount, offer.currency),
      // The ones that ran are known to them; the ones that never did may have been seen by nobody.
      show: made.live_since ? [] : offer.hooks.map((hook) => ads.ownVideoFile(hook, 'mp4', ws) ?? videoFile(hook, ws)),
      exactly: id,
      act: () => ads.start({ approved: offer.amount, shown: id, ws }).then(() => ({ text: `The ads are on: up to ${moneyOf(offer.amount, offer.currency)}.` })),
    };
  }

  if (spec.what === 'add_ad') {
    const refused = ads.isRefusedIn(made, spec.hook);
    if (!launch.waiting.includes(spec.hook) && !made.adding?.[spec.hook] && !(refused && videoOf(spec.hook))) throw new UserError(`${name(spec.hook)} cannot be put beside the ads: it has to be a finished video that is not one of them yet.`);
    const offer = ads.offerAdd({ launch: made, hook: spec.hook, ...(spec.days ? { days: spec.days } : {}), ...(spec.daily ? { daily: spec.daily } : {}), later: spec.later === true });
    const video = videoOf(spec.hook);
    if (!video) throw new UserError(`${name(spec.hook)} has no finished video of its scene as it is now. Finish it first.`);
    const own = spec.own ? ads.ownWords(spec.own, ws) : null;
    if (own?.page && !(await pageIsThere(own.page))) throw new UserError(`There is no page at ${own.page}. An ad that opens it would throw the money away: give one that is there.`);
    // What is said here goes with the yes: the ad that is made, or turned on, says that and opens that, or nothing is done (launch.mjs addAd).
    const says = ads.saysBeside(made, video, creative.plan, own);
    ads.changedSince({ launch: made, hook: spec.hook, video, ...says });
    return {
      what: 'add_ad',
      title: `Add ${name(spec.hook)} to your ads`,
      hooks: [spec.hook],
      line: facts(`${a(offer)} for ${plural(offer.days, 'day')}${inside ? '' : `, until ${lastDayOf(made, offer.ends_at)}`}.`, spec.later ? 'It starts by itself at midnight.' : 'It starts by itself as soon as it is on TikTok.', goes({ shown_in: countriesSaid(made.settings.countries), page: ads.pageOf(says.page), text: says.text }, ws)),
      money: { launch: id, currency: offer.currency, budgets: [{ hooks: [spec.hook], daily: offer.daily, starts_at: offer.starts_at ?? null, ends_at: offer.ends_at, ...(refused ? { apart: true } : {}) }], unseen: !(refused && ran(spec.hook) && ads.isSameVideo(made, spec.hook, video)), away: isAway(says.page, ws) },
      tested: [spec.hook],
      amount: offer.amount,
      currency: offer.currency,
      yes: spend(offer.amount, offer.currency),
      exactly: JSON.stringify([id, says.text ?? null, says.page ?? null, ...sealOf(spec.hook)]),
      show: [videoFile(spec.hook, ws)],
      act: () => startRun({ task: 'add-ad', options: { add: { hook: spec.hook, days: offer.days, daily: offer.daily, ...(spec.later ? { later: true } : {}), approved: offer.amount, ends_at: offer.ends_at, launch: id, ...(own ? { own } : {}), text: says.text, page: says.page }, yes: seenOf([spec.hook]) }, onStart: () => stopPanel() }).then((run) => ({ run, text: `${name(spec.hook)} is being put on TikTok, up to ${moneyOf(offer.amount, offer.currency)}.` })),
    };
  }

  // One ad: turned on as it was, or with more days. With no days said, the ones the page offers for it.
  const seen = launch.ads?.[spec.hook];
  if (!seen) throw new UserError(`${called(spec.hook)} is not one of these ads. There is: ${Object.keys(launch.ads ?? {}).join(', ')}.`);
  const days = spec.days ?? seen?.on?.days ?? seen?.more?.days ?? 0;
  const offer = ads.offerOn({ launch: made, hook: spec.hook, days });
  const running = ['running', 'scheduled', 'review'].includes(seen?.standing);
  const until = lastDayOf(made, offer.ends_at);
  const act = () => ads.turnOn({ hook: spec.hook, days, approved: offer.amount, ends_at: offer.ends_at, shown: id, ws }).then(() => ({ text: `${name(spec.hook)} is on${offer.amount ? `: up to ${moneyOf(offer.amount, offer.currency)} more` : ', with the budget of the ad beside it'}${until ? `, until ${until}` : ''}.` }));
  // Beside another that runs it spends from the same budget: nothing is added, so there is nothing to say yes to. On the
  // web an agent turns no ad on by itself, whatever it costs, and one that runs the ads says why, and shows a new video first.
  const money = { launch: id, currency: offer.currency, budgets: offer.amount ? spends([spec.hook], offer.ends_at) : [], unseen: isNew(spec.hook), away: leavesTheirs(spec.hook) };
  const tested = isNew(spec.hook) ? [spec.hook] : [];
  if (!offer.amount && (cloud() || isRunByAgent(ws))) return { what: 'turn_on', title: `Turn on ${name(spec.hook)}`, hooks: [spec.hook], money, tested, line: facts('It spends from the budget of the ad beside it: nothing is added.', until && `Until ${until}.`, goes(whereOf(made, spec.hook), ws)), amount: 0, currency: null, yes: 'Yes, turn it on', exactly: id, act };
  if (!offer.amount) return { free: true, act };
  return {
    what: running ? 'more_days' : 'turn_on',
    money,
    tested,
    hooks: [spec.hook],
    title: running ? `Give ${name(spec.hook)} ${offer.days} more ${offer.days === 1 ? 'day' : 'days'}` : `Turn on ${name(spec.hook)}`,
    line: facts(`${a(offer)}${offer.days && !running ? ` for ${plural(offer.days, 'day')}` : ''}${until ? `, until ${until}` : ''}.`, goes(whereOf(made, spec.hook), ws)),
    amount: offer.amount,
    currency: offer.currency,
    yes: spend(offer.amount, offer.currency),
    exactly: id,
    act,
  };
}

/** Which thing a question is about: only one is open for each, whatever its days or its budget. */
const thingOf = (spec, ws) => `${ws}:${spec.what}:${spec.network ? `${spec.network}:` : ''}${spec.hook ?? spec.hooks?.join(',') ?? ''}`;

/** Whether one more question may be put to them now. Throws, in words, when it may not. `page`: a person asks for it on the page. */
function mayAsk(spec, priced, { ws, page }) {
  const thing = thingOf(spec, ws);
  if (!page && refused(ws).some((item) => item.thing === thing && isRecent(item) && same(item.amount, cents(priced.amount)))) throw new UserError('They said no to this less than half an hour ago, so they are not asked again yet. If they want it after all, they do it themselves on the dashboard.');
  if (current().filter((ask) => ask.ws === ws && ask.thing !== thing && !ask.acting).length >= MOST_OPEN) throw new UserError(`${MOST_OPEN} questions wait for an answer on the dashboard already, and no more are asked at once. Ask for this when one of them is answered.`);
}

function put(spec, priced, { ws, by, day = false, inside = null, alone = false, past = null }) {
  const thing = thingOf(spec, ws);
  const before = current().filter((item) => item.thing === thing && !item.acting);
  for (const ask of before) {
    // The same question asked again is the one that is there: an agent that repeats itself does not fill the page.
    if (ask.by === by && ask.title === priced.title && ask.line === priced.line && ask.exactly === priced.exactly && same(ask.amount, priced.amount)) return shown(ask);
    open.delete(ask.id);
    log(ws, { ...told(ask), answer: 'replaced' });
    ends(ask, 'gone', `Another question took its place: ${priced.title}.`);
  }
  const now = Date.now();
  // `hooks`: the scenes or ads it is about, which the page of the web version shows beside it.
  const { act: _act, show: _show, hooks, tested: _tested, money, ...words } = priced;
  const ask = { id: randomBytes(6).toString('hex'), by, ...words, ...(cloud() ? { hooks } : {}), amount: cents(priced.amount), asked_at: new Date(now).toISOString(), expires_at: new Date(now + (inside ? INSIDE_MS : day ? GUEST_MS : ASK_MS)).toISOString(), ...(day ? { day } : {}), ...(inside ? { inside, money } : {}), ...(past ? { past } : {}), ...(alone ? { alone } : {}), spec, ws, thing };
  open.set(ask.id, ask);
  log(ws, { ...told(ask), asked: true, line: ask.line });
  remember();
  for (const { id } of before) followedBy(id, ask.id);
  return shown(ask);
}

/**
 * An agent wants something done. Answers `{ ask, files }`, the question now waiting for the owner and what they see before
 * it, or what was done at once when it neither pays nor publishes (`{ run, text }`: a film that only needs its finish,
 * ads prepared paused). `page`: a person asked for it on the page, and no agent.
 */
export async function createAsk(body, { by = 'Your agent', day = false, self = !day, page = false, ws = currentWorkspace() } = {}) {
  const spec = askSpec(body);
  // Before the question, not after the yes.
  if (busyRun() && RUNS.includes(spec.what)) throw new UserError('Wait for the run in progress to finish, then ask for this.');
  // A film that is paid for and on its way here is not asked for again. And who cannot run ads yet is told in the question.
  if (cloud() && spec.what === 'film') await Promise.all([filmsAreIn(), ads.lookForAccount({ least: 15_000 })]);
  let priced = await price(spec, ws);
  // Nobody is asked to pay for what they were not shown: the free sketch of a scene just written takes some seconds. One
  // that cannot be drawn holds nothing up.
  const unseen = () => !cloud() && spec.what === 'film' && !priced.free && priced.show.some((file) => !file);
  if (unseen()) startDrafts(ws, { auto: true });
  for (let left = SKETCH_S; unseen() && panelState(ws).job?.kind === 'drafts'; left -= 1) {
    if (!left) throw new UserError('The free sketch is still being drawn, and the owner sees it before they are asked. Ask again in some seconds.');
    await new Promise((resolve) => setTimeout(resolve, 1000));
    priced = await price(spec, ws);
  }
  if (priced.free) return priced.act();
  // Their own agent, and it did not say that it wants them to answer this one: `ask` is for what does not fit.
  const inside = self && body.ask !== true ? await insideBudget({ priced, why: body.why, by, ws, waiting: reserved(spec, ws), act: () => acted(priced, { by, ws }) }) : null;
  if (inside && !inside.ask) return inside;
  if (inside) priced = await price(spec, ws, { inside: true });
  // Whoever runs the ads by itself has nobody beside it: what it asks for waits until they look at the page.
  const alone = self && isRunByAgent(ws);
  mayAsk(spec, priced, { ws, page });
  // They said what the ads may spend: that this goes past it is the first thing to know of it.
  const past = self && !inside ? await pastBudget({ money: priced.money, waiting: reserved(spec, ws), ws }) : null;
  const files = (priced.show ?? []).filter(Boolean).slice(0, 3);
  // There is no disk in common on the web: what can be seen is an address.
  return { ask: put(spec, priced, { ws, by, day: day || (alone && !inside), inside: inside && { why: inside.why, ...(inside.away ? { away: true } : {}) }, alone, past }), files: cloud() ? (await Promise.all(files.map((file) => linkTo(file, { steady: 600 })))).filter(Boolean) : files };
}

/** What the questions an agent left waiting would spend once they are answered: what it asks for next has to fit beside it. */
const reserved = (spec, ws) => current().filter((ask) => ask.ws === ws && ask.inside && ask.money && ask.thing !== thingOf(spec, ws)).map((ask) => ask.money);

/**
 * An agent takes back what it left waiting for a yes: it changed its mind, and nobody should answer what is not wanted any
 * more. `only`: who asked for it, when the agent is not the owner's own.
 */
export function takeBack(id, { only = null, ws = currentWorkspace() } = {}) {
  const ask = current().find((one) => one.id === id && one.ws === ws && one.inside);
  if (!ask || (only && ask.by !== only)) throw new UserError('Nothing of yours with that id waits for their yes.');
  if (ask.acting) throw new UserError('They said yes to that just now, and it is being done.');
  open.delete(ask.id);
  log(ws, { ...told(ask), answer: 'taken back' });
  ends(ask, 'gone', 'It was taken back before they answered, so nothing was done.');
  return `Taken back: ${ask.title}. They are not asked for it any more.`;
}

/** Does what fits in the budget, and writes it down beside the answers of the owner: the budget was theirs. */
async function acted(priced, { by, ws }) {
  const entry = { what: priced.what, title: priced.title, amount: cents(priced.amount), currency: priced.currency, by, answer: 'inside the budget' };
  try {
    const done = await priced.act();
    log(ws, { ...entry, ...(done.run ? { started: done.run.id } : { done: true }) });
    return done;
  } catch (error) {
    log(ws, { ...entry, done: false, why: String(error?.message ?? error).slice(0, 300) });
    throw error;
  }
}

/** Stops the agent and every ad (agency.mjs stopAll). What it left waiting for a yes goes first. */
export async function stopEverything({ ws = currentWorkspace(), ...given } = {}) {
  for (const ask of current().filter((one) => one.ws === ws && one.inside && !one.acting)) {
    open.delete(ask.id);
    log(ws, { ...told(ask), answer: 'stopped' });
    ends(ask, 'gone', 'Everything was stopped, so nothing was done.');
  }
  return stopAll({ ws, ...given });
}

/**
 * The owner's answer. `{ done: true, text, run? }` when it was done; `{ done: false, text, ask? }` when it was not: a no,
 * another number than the one shown, or a price that moved since (`ask` is then the new question).
 */
export async function answerAsk(id, { approve = false, amount = null, via = 'page', who = null } = {}) {
  const ask = current().find((item) => item.id === id);
  if (!ask) throw new UserError('That question is not open any more: it was answered, its half hour is over, or another took its place. Ask for it again.');
  if (ask.acting) throw new UserError('That was answered already.');
  const end = (answer, more = {}) => {
    open.delete(ask.id);
    log(ask.ws, { ...told(ask), answer, via, ...(who ? { who } : {}), ...more });
  };
  if (approve !== true) {
    if (ask.inside) noteDone({ what: `Said no to: ${ask.title}`, ad: aboutOf(ask), by: 'owner', hand: true }, ask.ws);
    end('no');
    refusals.set(ask.ws, [...refused(ask.ws), { what: ask.spec.what, hooks: ask.spec.hooks ?? [ask.spec.network ? `${AD_NETWORKS[ask.spec.network].prefix}${ask.spec.hook}` : ask.spec.hook], at: new Date().toISOString(), ...(via === 'page' ? { thing: ask.thing, amount: ask.amount } : {}) }]);
    ends(ask, 'no', 'Nothing was done, and nothing was spent.');
    return { done: false, text: 'Not done. Nothing was spent.' };
  }
  if (typeof amount !== 'number' || !same(amount, ask.amount)) {
    end('another number', { typed: typeof amount === 'number' ? amount : null });
    ends(ask, 'gone', `It was answered with another number than ${ask.amount}, so nothing was done.`);
    return { done: false, text: `The number was not ${ask.amount}, so nothing was done.` };
  }
  if (ask.ws !== currentWorkspace()) throw new UserError('That question is about another business. Open that one first.');
  // Refused before the yes is used up: it can be given again when that work ends.
  if (busyRun() && RUNS.includes(ask.what)) throw new UserError('Wait for the run in progress to finish, then answer again.');
  // From here a second yes to the same question is refused, whatever is being waited for.
  ask.acting = true;
  let priced;
  try {
    if (cloud() && ask.what === 'film') await filmsAreIn();
    priced = await price(ask.spec, ask.ws, { inside: Boolean(ask.inside) });
    // The yes is to this one thing, and what they said the ads may spend holds too: more may have been turned on since.
    if (ask.inside && !priced.free) await fitsStill({ money: priced.money, ws: ask.ws });
  } catch (error) {
    end('yes', { done: false, why: String(error?.message ?? error).slice(0, 300) });
    ends(ask, 'yes', `It was not done: ${why(error)}`);
    throw error;
  }
  // The yes is to the whole question: the same amount for other days, or for another video, is another one.
  if (priced.free || !same(cents(priced.amount), ask.amount) || ['currency', 'what', 'title', 'line', 'exactly'].some((key) => priced[key] !== ask[key])) {
    end('yes', { done: false, why: 'it changed since' });
    ends(ask, 'gone', priced.free ? 'There is nothing to pay any more, so nothing was done.' : 'It changed before they answered, so nothing was done and they are asked again on the dashboard.');
    if (priced.free) return { done: false, text: 'There is nothing to pay any more, so nothing was done. Ask for it again and it is done for free.' };
    return again(ask, priced);
  }
  end('yes');
  // Written before it is begun: a process that ends in the middle does it once, and never leaves the question open.
  ends(ask, 'yes', 'It is being done.');
  try {
    const { run = null, text } = await (ask.inside ? doneInside({ money: priced.money, act: priced.act, ws: ask.ws }) : priced.act());
    if (ask.inside) noteDone({ what: priced.title, kind: priced.what, ad: priced.hooks?.[0] ?? null, why: ask.inside.why, by: ask.by, amount: cents(priced.amount), currency: priced.currency, seen: true }, ask.ws);
    // A run has only begun: how it ends is in its own record.
    log(ask.ws, { ...told(ask), ...(run ? { started: run.id } : { done: true }) });
    ends(ask, 'yes', text, run?.id ?? null);
    return { done: true, text, ...(run ? { run } : {}) };
  } catch (error) {
    const reason = String(error?.message ?? error).slice(0, 300);
    // Nobody heard whether it was done (launch.mjs switchOn, setEnd).
    const doubt = /^(?:TikTok|X|Pinterest) did not answer/.test(reason);
    log(ask.ws, { ...told(ask), done: doubt ? 'not known' : false, why: reason });
    ends(ask, 'yes', doubt ? reason : `It was not done: ${why(error)}`);
    const network = ask.spec.network ?? networkOfAd(ask.spec.hook);
    // How it really is, for whoever looks next, if TikTok answers now.
    if (doubt) await Promise.race([(network ? refreshThere(network, { ws: ask.ws }) : ads.refresh({ ws: ask.ws })).catch(() => null), new Promise((resolve) => setTimeout(resolve, 10_000).unref())]);
    // TikTok is read once more before an ad is turned on, and nothing is touched when its days or its budget give another
    // amount (launch.mjs agree) or another last day (turnOn). That is asked. After any other refusal something may be half
    // done: it is only said.
    const moved = error instanceof UserError && (/^The amount changed| ends on another day now/.test(error.message) || isChanged(error.message) || ads.isAnother(error.message));
    const now = moved ? await price(ask.spec, ask.ws, { inside: Boolean(ask.inside) }).catch(() => null) : null;
    if (now && !now.free && (!same(cents(now.amount), ask.amount) || now.line !== ask.line || now.exactly !== ask.exactly)) {
      ends(ask, 'gone', 'It changed before they answered, so nothing was done and they are asked again on the dashboard.');
      return again(ask, now);
    }
    throw error;
  }
}

/** Why something was not done, for the agent: a refusal as it is worded, never what broke inside. */
const why = (error) => (error instanceof UserError ? error.message.slice(0, 300) : 'something went wrong inside OpenAdStudio.');

/** The same thing as it is now, as a new question. */
async function again(ask, priced) {
  const past = ask.past ? await pastBudget({ money: priced.money, waiting: reserved(ask.spec, ask.ws), ws: ask.ws }) : null;
  const asked = put(ask.spec, priced, { ws: ask.ws, by: ask.by, day: ask.day === true, inside: ask.inside ?? null, alone: ask.alone === true, past });
  followedBy(ask.id, asked.id);
  return { done: false, text: `${same(cents(priced.amount), ask.amount) ? 'It changed since you were asked.' : `The amount changed since: it is ${priced.currency ? moneyOf(priced.amount, priced.currency) : priced.amount} now.`} Nothing was done.`, ask: asked };
}

/** For the tests: as after a restart. */
export const forgetAsks = () => {
  for (const one of [open, refusals, over]) one.clear();
  recalled = null;
};
