// OpenAdStudio dashboard, shared core: state, DOM helpers, the API and every user
// action. No framework and no build step: the page is rebuilt from `state` on
// every change. Everything that comes from the server (and so, indirectly, from
// the open web) is inserted as text nodes, never as HTML.

// The page's own pass: whatever it changes carries it. In the web version a new sign-in brings another one (renewToken).
let token = document.querySelector('meta[name="openads-token"]')?.content ?? '';

// The first page is Home. It used to be called Brief, so '#brief' still opens it.
// `casting` is a page with no step of its own: how the presenter's photographs are made, opened from Create.
// `how` has none either: how all of it works, which Home shows first to whoever is new.
// `yes` has none either: in the web version, what an agent asks for, large. Its address is the one the agent gives.
export const VIEWS = ['home', 'business', 'competitors', 'ads', 'create', 'launch', 'improve', 'connections', 'activity', 'casting', 'yes', 'how'];

// The one of those two this server does not have; not known until it has said which it is (refresh).
let missing = null;

// The name the frame (app.js) draws the first page under. Until app.js says it draws a view called
// 'home' (the second argument of setRenderer), it is still 'brief', and both names lead to that one page.
let homeView = 'brief';
/** The view a name stands for: 'home' and 'brief' are the same page, and an unknown name is Home. */
export const viewOf = (name) => (name === 'home' || name === 'brief' || name === missing || !VIEWS.includes(name) ? homeView : name);
/** True on the first page, whatever the frame calls it. */
export const isHome = (view = state.view) => view === homeView;
const viewFromHash = () => viewOf(location.hash.slice(1));

let currentView = viewFromHash();

export const state = {
  get view() {
    return currentView;
  },
  // When the frame itself puts the first page on screen, the name it uses for it is the one used from then on.
  set view(name) {
    if (name === 'home' || name === 'brief') homeView = name;
    currentView = name;
  },
  data: null,
  problem: null, // 'offline' | 'restarted' | 'signed-out' | 'busy' (the last two only in the web version)
  why: null, // what the server said when it is 'busy'
  forms: {},
  busy: new Set(),
  open: new Set(),
  runs: new Map(), // id -> { meta, events }
  viewRun: null,
  adsTab: 'library',
  adsFilter: 'all',
  toast: null,
  // What Upload-Post offers to launch with (profiles, ad accounts, countries): asked when the Launch page opens.
  launch: { options: null, about: null, loading: false, error: null },
  // The other networks: whether they were asked on this visit, why one did not answer, and where its ad account is connected.
  networks: { asked: false, loading: false, said: {}, urls: {} },
};

let renderer = () => {};
/**
 * The frame hands over the function that redraws the page and, once it can, the names of the views it
 * draws. When 'home' is among them the first page is called 'home' from then on.
 */
export const setRenderer = (fn, views = null) => {
  renderer = fn;
  if (views?.includes('home')) homeView = 'home';
  state.view = viewOf(state.view);
};
export const render = () => renderer();

// ------------------------------------------------------------------- dom

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'value') el.value = value;
    else if (key === 'checked' || key === 'disabled') el[key] = true;
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false || child === '') continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

/** A link only when the address is plain http(s); anything else is shown as text. */
export function link(url, text, cls) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return h('span', { class: cls }, text);
  return h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', class: cls }, text);
}

export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export const words = (text) => String(text ?? '').replace(/_/g, ' ');
export const plural = (count, one, many = `${one}s`) => `${count} ${Number(count) === 1 ? one : many}`;

// The research files have field names of their own. Older results let them slip into
// sentences ("days_running is null"); on the page they are said in words.
const FIELD_WORDS = [
  [/\bruns_ads_evidence\b/g, 'evidence of paid ads'],
  [/\bruns_ads\b/g, 'paid-ads status'],
  [/\bfirst_seen\b/g, 'first-seen date'],
  [/\bdays_running\b/g, 'days running'],
  [/\bstill_active\b/g, 'still-running status'],
  [/\bwinner_signal\b/g, 'evidence'],
  [/\b(?:source|landing)_url\b/g, 'link'],
  [/\b(?:script_summary|on_screen_text|reusable_skeleton|hook_variants|own_content_learnings|value_props|competitor_id|pattern_id|captured_at|media_type|seen_in|how_to_adapt|first_test|why_it_works|meta_ad_library|tiktok_ad_library|tiktok_top_ads|google_ads_transparency|talking_head|before_after|screen_recording)\b/g, (name) => name.replace(/_/g, ' ')],
  [/\bbusiness\.json\b/g, 'the business profile'],
  [/\bcompetitors\.json\b/g, 'the competitor list'],
  [/\bpatterns\.json\b/g, 'the patterns'],
  [/\bpatterns\.md\b/g, 'their summary'],
  [/\bads\/[\w*.-]*\.json\b/g, 'the ad breakdowns'],
  [/\s+(?:in|to|under|into) ads\/(?=[\s,.)(]|$)/g, ''],
  [/\bads\/(?=[\s,.)(]|$)/g, 'the ad breakdowns'],
  [/\b(?:business|competitors)\.md\b/g, 'its summary'],
  [/\bhypotheses\b/g, 'tests'],
  [/\bhypothesis\b/g, 'test'],
  [/\binputs\.json\b/g, 'your inputs'],
  [/\bnull\b/g, 'empty'],
];
export const plainWords = (text) =>
  FIELD_WORDS.reduce(
    (out, [find, put]) =>
      out.replace(find, (match, offset, whole) => {
        const word = typeof put === 'function' ? put(match) : put;
        // A name that opened a sentence leaves words that have to open it too.
        return word && (offset === 0 || /[.!?]\s+$/.test(whole.slice(0, offset))) ? `${word[0].toUpperCase()}${word.slice(1)}` : word;
      }),
    String(text ?? '')
  );

/**
 * The little formatting the brain puts in its text (**bold**, `code`), turned
 * into elements. Anything else stays text. Research is read by a marketer, so
 * there `code` is plain words; the run log keeps it as written (`code: true`).
 */
export function rich(text, { code = false } = {}) {
  // In plain mode the code marks go first, so a name is put into words as part of its sentence.
  const source = code ? String(text ?? '') : plainWords(String(text ?? '').replace(/`([^`\n]+)`/g, '$1'));
  return source.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/).map((part) => {
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) return h('strong', null, part.slice(2, -2));
    if (code && part.length > 2 && part.startsWith('`') && part.endsWith('`')) return h('code', null, part.slice(1, -1));
    return part;
  });
}

/** The first sentence of a text. */
export function firstSentence(text) {
  const value = String(text ?? '').trim();
  const cut = value.search(/(?<=[.!?])\s/);
  return cut > 0 ? value.slice(0, cut) : value;
}

/** Puts text on the clipboard and says so. */
export async function copyText(text, done = 'Copied.') {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast('The browser did not allow copying. Select the text and copy it by hand.', true);
  }
  render();
}

/** Hands a text to the browser as a file to keep. */
export function saveText(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const anchor = h('a', { href: url, download: name, hidden: true });
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast(`Saved as ${name}.`);
  render();
}

export function fmtDuration(ms) {
  if (!Number.isFinite(ms)) return '';
  const seconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes} min ${String(seconds % 60).padStart(2, '0')} s` : `${seconds} s`;
}

/** Elapsed time the way a stopwatch shows it: 0:42, 4:07. */
export function fmtTimecode(ms) {
  const seconds = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Money on fal, which bills in dollars: $1.84. */
// Under a cent is shown as it is ($0.004, a voice take), never as $0.00 (notes I7 8).
export const usd = (value) => {
  const n = Number(value) || 0;
  return n > 0 && n < 0.005 ? `$${Number(n.toPrecision(2))}` : `$${n.toFixed(2)}`;
};

/**
 * What fal was paid: the last make and, when more was paid, the workspace in all (studio.mjs spending, `paid`; voice
 * samples and looks included). With no make yet, the total alone.
 */
export function paidText(production, paid = production?.paid) {
  const total = paid?.total_usd;
  if (!Number.isFinite(total) || total <= 0) return null;
  const last = Number.isFinite(production?.spent_usd) ? production.spent_usd : null;
  return last === null || Math.abs(total - last) < 1e-6 ? `Paid to fal in all: ${usd(total)}.` : `Last make: ${last ? usd(last) : 'free'}. Paid to fal in all: ${usd(total)}.`;
}
/** A price on a button: never shown as $0.00 when something, however small, is charged. */
export const price = (value) => usd(Math.max(0.01, Number(value) || 0));
/**
 * True when making what is left pays nothing: the videos are cut from pieces already paid for, and the takes in the
 * owner's voice made on this Mac (`local` lines, $0) are made on the way.
 */
export const nothingToPay = (estimate) => !estimate?.lines?.some((line) => !line.local);
/** An amount of the ad account, with its currency sign: '€31.42'. `short` drops the cents of a whole amount ('€60'). */
export function money(value, currency, short = false) {
  if (value === null || value === undefined) return '·';
  try {
    if (currency) return Number(value).toLocaleString('en-US', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: short && Number.isInteger(Number(value)) ? 0 : 2 });
  } catch {
    // a code the browser does not know: written out after the number
  }
  return `${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency ?? ''}`.trim();
}
/**
 * What a launch may spend a day and in all, and until when: its own ad group, plus each version run in a campaign of
 * its own (an ad with `campaign_id`, `adgroup_id`, `daily_budget`, `days` and `ends_at`). As server/launch.mjs groupsOf
 * and ceilingOf read them.
 */
const inOwn = (ad) => Boolean(ad?.adgroup_id && ad?.campaign_id);
// One entry per ad group of its own: two ads in it share its budget.
const ownCampaigns = (made) => [...new Map(Object.values(made?.ads ?? {}).filter(inOwn).map((ad) => [String(ad.adgroup_id), ad])).values()];
const cents = (value) => Math.round(value * 100) / 100;
/** When an ad group ends, in milliseconds: as TikTok last said, else the first minute of the day it was made to end on. NaN when nobody knows. */
const endOf = (group) => Date.parse(group?.ends_at ?? (group?.end_date ? `${group.end_date}T00:00:00Z` : ''));
/** The last day an ad group runs, as the page writes it: '24 Dec'. Empty when nobody knows. */
const endDay = (group) => (group?.ends_at ? fmtEnd(group.ends_at) : group?.end_date ? fmtDay(new Date(Date.parse(`${group.end_date}T12:00:00`) - 86_400_000).toISOString()) : '');
const groupsOf = (made) => [made?.adgroup ?? {}, ...ownCampaigns(made)];
/** The last day any ad of a launch runs to; empty while nobody knows when one of them ends. */
export function lastDay(made) {
  const [last] = groupsOf(made).sort((a, b) => endOf(b) - endOf(a));
  return groupsOf(made).some((group) => Number.isNaN(endOf(group))) ? '' : endDay(last);
}
/** Whether the time of every ad of a launch is over. */
export const isOver = (made) => groupsOf(made).every((group) => endOf(group) <= Date.now());
/** Whether a launch is on: not once its ads are all over, even while it still says that it is. */
export const isLive = (made) => made?.status === 'live' && !isOver(made);
/**
 * The launch the pages go by, or null. One made from other videos than the ones on the page is history, but not when its
 * ads have run and the new video goes beside them, or there is none yet: they can still be turned on again.
 */
export function launchNow() {
  const { launch, stale, videos } = state.data.launch ?? {};
  return launch && (!stale || (launch.live_since && (!videos?.length || toAdd()))) ? launch : null;
}
/**
 * The days of a test: which one today is (0 while it is not running) and how many there are, from the day the ads were
 * turned on to the last one's last when some run in campaigns of their own. Days of the calendar, as a budget a day is spent.
 */
export function testDays(made) {
  const since = Date.parse(made.live_since ?? '');
  const last = Math.max(...groupsOf(made).map(endOf));
  const upTo = (at) => Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(since).setHours(0, 0, 0, 0)) / 86_400_000) + 1;
  const days = ownCampaigns(made).length && last > since ? upTo(last - 60_000) : (made.adgroup?.days ?? made.settings.days);
  return { days, day: made.status === 'live' && since ? Math.min(days, upTo(Date.now())) : 0 };
}
/**
 * What the server says of one ad of the launch (server/launch.mjs launchState): `standing`, the money still `ahead` of it,
 * when it `ends_at`, and what turning it `on` again or giving it `more` days would cost at most. Null of any other hook.
 */
export const adNow = (hook) => (netOf(hook)?.ads ?? state.data.launch?.ads)?.[hook] ?? null;
/** The other network an ad is on, by the start of its id (`x_dinner`), or null for one on TikTok. A scene's own id has no `_`. */
export const netOf = (hook) => (String(hook ?? '').includes('_') ? (Object.values(state.data?.networks ?? {}).find((net) => hook.startsWith(net.prefix)) ?? null) : null);
/** The launch an ad belongs to: TikTok's, or the one of its network. */
export const madeOf = (hook) => (netOf(hook) ? netOf(hook).launch : state.data.launch?.launch) ?? null;
/** Whether an ad spends, or will by itself. */
export const isOn = (hook) => ['running', 'scheduled', 'review'].includes(adNow(hook)?.standing);
/** Whether any ad of a launch does: with every one refused, or no money in the account, it is on and nothing of it runs. */
export const anyOn = (made) => isLive(made) && Object.keys(made.ads).some(isOn);
/** When an ad that has not started will: 'Starts at midnight', 'Starts 24 Dec'. */
function startOf(made, hook) {
  const at = (inOwn(made.ads[hook]) ? made.ads[hook] : made.adgroup)?.starts_at;
  const ahead = Date.parse(at ?? '') - Date.now();
  if (!(ahead > 0)) return 'Starts soon';
  return ahead > 86_400_000 ? `Starts ${fmtDay(at)}` : `Starts at ${fmtTime(at) === '00:00' ? 'midnight' : fmtTime(at)}`;
}
const STANDING = { running: ['Running', 'ok'], review: ['In review', 'wait'], off: ['Off', ''], over: ['Ended', ''], rejected: ['Rejected', 'warn'], broke: ['No money', 'warn'] };
/** Where one ad of a launch stands, in a word, and how loud to say it. Off with all the others, the launch is paused. */
export function adState(made, hook) {
  if (!made?.ads?.[hook]) return ['No ad', 'warn'];
  const standing = adNow(hook)?.standing;
  if (standing === 'scheduled') return [startOf(made, hook), 'wait'];
  return standing === 'off' && made.status !== 'live' ? ['Paused', ''] : (STANDING[standing] ?? ['', '']);
}
// Two ads in one ad group spend from the same budget.
const budgetOf = (ad) => (inOwn(ad) ? String(ad.adgroup_id) : 'own');
/** The ad that runs on the budget of this one, or null: turned on beside it, this one adds nothing to what is spent. */
export function sharesWith(hook) {
  const ads = madeOf(hook)?.ads ?? {};
  return Object.keys(ads).find((other) => other !== hook && isOn(other) && budgetOf(ads[other]) === budgetOf(ads[hook])) ?? null;
}
/** What a launch may spend a day: every ad group with days left and, once the ads are on, with one that is not off. */
export function perDay(made) {
  const ads = Object.entries(made.ads ?? {});
  const spends = (group, mine) => !(endOf(group) <= Date.now()) && (made.status !== 'live' || mine.some(([hook]) => isOn(hook)));
  const own = spends(made.adgroup, ads.filter(([, ad]) => !inOwn(ad))) ? made.settings.daily_budget : 0;
  return cents(ownCampaigns(made).reduce((sum, ad) => sum + (spends(ad, ads.filter(([, item]) => String(item.adgroup_id) === String(ad.adgroup_id))) ? Number(ad.daily_budget) || 0 : 0), own));
}
/** The most a launch may spend: each of its ad groups for its days. */
export const ceilingOf = (made) => cents(made.settings.daily_budget * (made.adgroup?.days ?? made.settings.days) + ownCampaigns(made).reduce((sum, ad) => sum + (Number(ad.daily_budget) || 0) * (Number(ad.days) || 0), 0));
/** What the ads of a launch have spent, as last read. Null until then. */
export function spentOf(made) {
  const read = state.data.results?.results;
  return read?.launch_id === made.id && read.totals?.spend > 0 ? read.totals.spend : null;
}
/**
 * The most it can come to now: what is spent and what is ahead of the ads that are on, for one turned off spends no more.
 * Of two that share a budget the server says nothing is ahead of either, because turning one off saves nothing: that
 * budget is counted once, for the days it has left.
 */
export function mostOf(made) {
  const spent = spentOf(made);
  if (spent === null) return ceilingOf(made);
  const budgets = new Map(Object.keys(made.ads).filter(isOn).map((hook) => [budgetOf(made.ads[hook]), adNow(hook)]));
  const left = (end) => Math.ceil(Math.max(0, Date.parse(end ?? '') - Date.now()) / 86_400_000);
  return cents([...budgets.values()].reduce((sum, { ahead, daily, ends_at: end }) => sum + (ahead || daily * left(end) || 0), spent));
}

// The interface is in English, so dates are too, whatever the computer is set to.
const LOCALE = 'en-GB';
export const fmtClock = (iso) => new Date(iso).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
export const fmtTime = (iso) => new Date(iso).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', hour12: false });
export const fmtDay = (iso) => (Number.isNaN(Date.parse(iso ?? '')) ? '' : new Date(iso).toLocaleDateString(LOCALE, { month: 'short', day: 'numeric' }));
/** The last day of an ad that ends at `iso`, by the clock of its ad account: one that ends at midnight runs until the day before. */
export function fmtEnd(iso, zone = state.data?.launch?.launch?.account?.timezone) {
  const last = Date.parse(iso ?? '') - 60_000;
  if (Number.isNaN(last)) return '';
  const day = (timeZone) => new Date(last).toLocaleDateString(LOCALE, { month: 'short', day: 'numeric', timeZone });
  try {
    return day(zone || undefined);
  } catch {
    return day(); // a zone this browser does not know
  }
}

// ------------------------------------------------------------------- api

/**
 * Whether the ad search opens the ad libraries in the owner's own Chrome: yes until they untick it. Meta's and
 * TikTok's libraries are applications that only open in a browser, and a search without them finds little (the owner
 * asked for it to be used). The tick stays beside the button, and nothing starts without their click.
 */
export const useChrome = () => state.forms.browser !== false;

/** The business this page shows: the one that was open when the page last read its data. */
export const businessNow = () => state.data?.businesses?.find((item) => item.current) ?? null;

/**
 * What only the web version says (docs/web.md): whose data this is, the agents that are connected and what was
 * found on the person's computer the last time something was drawn there. Null in the panel of somebody's own computer, and
 * the page is then as it always was.
 */
export const cloud = () => state.data?.cloud ?? null;
const seenAt = (agent) => Date.parse(agent.last ?? agent.since ?? '') || 0;
/** On the ads of somebody else, who is looking and what they may do: `{ role, email }`, `role` see, run or approve. Null on one's own. */
export const guest = () => cloud()?.guest ?? null;
/** Whether this person says yes to what costs money: the owner, or somebody they let do it. */
export const saysYes = () => !guest() || guest().role === 'approve';
/** The button of a yes, for whoever is looking: somebody who may not say it asks for it. */
export const yesOr = (label) => (saysYes() ? label : 'Ask for their yes');
/** A line about whose money it is, for whoever is looking: on the ads of somebody else it is never their own. */
export function whoPays(line) {
  if (!guest() || typeof line !== 'string') return line;
  return line.replace(/when you press (?:it|the button)/g, saysYes() ? '$&' : 'once they say yes').replace(/\byour (?:own )?(fal|ad) account/g, 'their $1 account');
}
/** Who is in these ads, whose ads this browser may be on, and who one is (server/cloud/team.mjs). */
export async function loadPeople() {
  if (cloud()) state.people = await api('GET', '/auth/people').catch(() => state.people ?? null);
}
/** The agents connected to the web version, the one heard of last first. A key that nobody has used yet is no agent. */
export const agents = () => (cloud()?.agents ?? []).filter((agent) => agent.last).sort((one, other) => seenAt(other) - seenAt(one));
/** Whether OpenAdStudio draws and finishes the videos itself (server/workshop): nothing is then done on the person's computer, and any agent will do. */
export const drawsItself = () => Boolean(cloud()?.workshop);
/** The agent this person works with, by its name: 'Claude Code', 'Codex'. */
export const agentName = () => agents()[0]?.name ?? 'your agent';
/** The same, to open a sentence with. */
export const theAgent = () => `${agentName()[0].toUpperCase()}${agentName().slice(1)}`;
/** Whether there is somebody to think: an engine on this computer, or in the web version an agent on the person's. */
export const hasBrain = () => (cloud() ? agents().length > 0 : Boolean(state.data?.connections.engine));
/**
 * Whether their agent is called by itself for what waits here, and how that goes: 'called' while it is on its way, 'late'
 * when it could not be called or did not come. Null when nothing calls it: they tell it themselves.
 */
export function calledFor() {
  const { to, last } = state.data?.alarm ?? {};
  if (!to || to.door === 'own') return null;
  return last?.ok === false || last?.late ? 'late' : 'called';
}
/** What was asked for on the web and no agent has begun: `{ id, task, title, words, at }`, one a business. Null when there is none. */
export const requested = () => state.data?.requests?.[0] ?? null;
/** What the person says to their agent, whatever it is that waits. */
export const SENTENCE = 'Do what OpenAdStudio is waiting for';
/** Copies what is to be said to the agent, and says where it goes. */
export const copyWords = (text) => copyText(text, `Copied. Paste it in ${cloud() ? agentName() : brain()}.`);
export const copySentence = () => copyWords(SENTENCE);

/** What a business counts while nobody has said another thing: signups, as it always was (docs/conversions.md). */
const SIGNUPS = { kind: 'signup', one: 'signup', many: 'signups', did: 'signed up', money: false };
/** What this business wants from its next ads. */
export const wanted = () => state.data?.conversion ?? SIGNUPS;
/** What the ads on TikTok were made to bring: it stays theirs, whatever the business wants now. */
export const counted = () => apart ?? state.data?.launch?.counts ?? SIGNUPS;
let apart = null;
/** Draws something with the words of what the ads of another network count, which may be another thing than TikTok's. */
export function countedAs(words, draw) {
  apart = words;
  try {
    return draw();
  } finally {
    apart = null;
  }
}
export const capital = (text) => `${text[0].toUpperCase()}${text.slice(1)}`;
/** How many the ads brought, in words: '1 sale', '9 signups'. */
export const broughtBy = (count) => plural(count, counted().one, counted().many);

/**
 * Whether TikTok has heard what this business counts through one pixel of its ad account: as it was when the pixels were
 * read, or at the last check. While nobody has said what counts, a pixel that is in use is enough, as it was before.
 */
export function hears(pixel) {
  const { chosen, kind, checked } = wanted();
  if (!chosen) return pixel.active;
  return (pixel.heard ?? (kind === 'signup' && pixel.active)) || Boolean(checked?.heard && checked.pixel_id === pixel.id);
}

/** What the launch options were read about: what counts, and the pixel TikTok heard it through when it was last asked. */
const readAbout = () => `${wanted().kind} ${(wanted().checked?.heard && wanted().checked.pixel_id) || ''}`;
const keepOptions = (options) => Object.assign(state.launch, { options, about: readAbout() });
/** Their agent said that another thing counts, or made a pixel, since the options were read: which pixel hears it is another matter now. */
export const optionsAreOld = () => Boolean(state.launch.options && state.launch.about) && state.launch.about !== readAbout();

/** The code is on the owner's site and TikTok has not heard from it: a launch waits for that, unless they go on without it. */
export const notHeardYet = () => Boolean(wanted().installed) && !wanted().checked?.heard && !state.forms.l_meanwhile && !(!optionsAreOld() && state.launch.options?.pixels?.some(hears));

/**
 * A new sign-in, in another tab say, makes the pass of a page that was open an old one. It reads the new one from a fresh
 * copy of itself and goes on, so nothing typed is lost; unless somebody else signed in: then it starts again as theirs.
 */
async function renewToken() {
  try {
    const found = /name="openads-token" content="([^"]+)"/.exec(await (await fetch('/')).text())?.[1];
    if (!found || found === token) return false;
    const now = await (await fetch('/api/state', { headers: { 'x-openads-token': found } })).json();
    if (now.cloud?.email !== cloud().email) {
      location.reload();
      return false;
    }
    token = found;
    return true;
  } catch {
    return false;
  }
}

export async function api(method, path, body, { again = false } = {}) {
  let response;
  const shown = businessNow()?.id;
  try {
    response = await fetch(path, {
      method,
      // A file goes as it is; everything else is JSON. The business the page shows goes with it: the server refuses
      // to change another one (opened since in another tab).
      headers: { 'x-openads-token': token, ...(shown ? { 'x-openads-business': shown } : {}), ...(body instanceof Blob ? { 'content-type': 'application/octet-stream' } : body ? { 'content-type': 'application/json' } : {}) },
      body: body instanceof Blob ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch {
    state.problem = 'offline';
    throw new Error(cloud() ? 'OpenAdStudio is not answering. Check your internet connection.' : 'OpenAdStudio is not answering. Is it still running in your terminal?');
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    // no body
  }
  // The web version may still be starting, or have been asked too much: with nothing on screen yet, the page says so.
  if (!state.data && [429, 503].includes(response.status)) {
    state.problem = 'busy';
    state.why = data?.error ?? null;
    throw new Error(state.why ?? 'Try again in a moment.');
  }
  if (response.status === 401 && data?.signed_out) {
    state.problem = 'signed-out';
    throw new Error('You are signed out. What you typed is kept.');
  }
  // What a guest may not do is not a page that is out of date.
  if (response.status === 403 && data?.guest) throw new Error(data.error);
  if (response.status === 403) {
    if (cloud() && !again && (await renewToken())) return api(method, path, body, { again: true });
    state.problem = 'restarted';
    throw new Error(cloud() ? 'This page is out of date. Reload it.' : 'OpenAdStudio was restarted. Reload this page.');
  }
  state.problem = null;
  // Another business was opened since this page was drawn: nothing was changed, and the page starts again on it.
  if (response.status === 409 && data?.reload) location.reload();
  if (!response.ok) throw new Error(data?.error || `Request failed (HTTP ${response.status}).`);
  return data;
}

export function toast(text, bad = false) {
  state.toast = { text, bad };
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    state.toast = null;
    render();
  }, bad ? 9000 : 4000);
}

/** Runs one user action: one at a time per key, errors go to a toast. */
export async function act(key, fn) {
  if (state.busy.has(key)) return;
  state.busy.add(key);
  render();
  try {
    await fn();
  } catch (error) {
    // Signed out of the web version, the whole page says so.
    if (state.problem !== 'signed-out') toast(error.message, true);
  } finally {
    state.busy.delete(key);
    render();
  }
}

/**
 * What this page needs of its server (server/index.mjs SERVES). The page is read from disk at every load, so after an
 * update it can be newer than an OpenAdStudio that was left running (`tooNew`): it then says to start it again, and no more.
 */
const NEEDS = 6;
export const tooNew = () => Boolean(state.data) && !(state.data.serves >= NEEDS);

export async function refresh({ engines = false, quietly = false } = {}) {
  const shown = businessNow()?.id;
  const who = cloud()?.email;
  const data = await api('GET', `/api/state${engines ? '?refresh=1' : ''}`);
  // Asked by nobody, and the owner pressed something meanwhile: what that answers is newer than this.
  if (quietly && state.busy.size) return;
  state.data = data;
  // Another business was opened in another tab: what this page holds (forms, open panels) is about the old one.
  if (shown && businessNow()?.id !== shown) return location.reload();
  // Or somebody else signed in there.
  if (who && cloud()?.email !== who) return location.reload();
  const { active_run: active } = data;
  if (active?.task === 'finish-creatives' && finish?.run !== active.id) finish = { run: active.id, films: toFinish().length > 0 };
  missing = cloud() ? 'casting' : 'yes';
  if (state.view === missing) state.view = viewOf(missing);
  // Until its first agent is there the page shows how to connect it, and stays there while the last of it is done (views/agent.js).
  // Somebody let in looks around without one.
  if (cloud() && !guest() && !agents().length) state.forms.linking = true;
  const inputs = state.data.workspace.inputs;
  for (const key of ['url', 'market', 'language', 'notes']) {
    if (state.forms[key] === undefined) state.forms[key] = inputs?.[key] ?? { market: 'United States', language: 'English' }[key] ?? '';
  }
  if (!state.viewRun) state.viewRun = state.data.active_run?.id ?? state.data.runs[0]?.id ?? null;
  // Footage is read in the background, and until it is the videos do not count as made. What to do next
  // depends on that on every page, so the page asks again by itself until the reading is over.
  if (state.data.creative?.reading) refreshSoon(1500);
  // Drafts and samples are cut in the background, outside any run: the page asks until they are there.
  if (state.data.panel?.job) refreshSoon(2000);
  // So is the owner's voice being installed on this Mac: its download is shown as it goes.
  if (state.data.creative?.local_voice?.status === 'installing') refreshSoon(3000);
}

export async function loadRun(id) {
  const known = state.runs.get(id) ?? { meta: null, events: [] };
  const fresh = await api('GET', `/api/runs/${id}?after=${known.events.length}`);
  known.meta = fresh.run;
  known.events.push(...fresh.events);
  state.runs.set(id, known);
  return fresh.events.length;
}

/**
 * Whether something is about to change from outside a page of the web version, so it looks every few seconds: the agent
 * is being connected or asks for a yes, what was asked waits for it to begin, or a film for it to finish.
 */
const expecting = () => Boolean(cloud()) && (state.view === 'yes' || Boolean(state.forms.linking) || (!guest() && !agents().length) || Boolean(requested()) || toFinish().length > 0);

let lookedAt = 0;
/**
 * Looks at the server again without anybody asking, while no run is being followed: an agent in a terminal can start one,
 * turn an ad off or ask for a yes while this page is open. Every few seconds while a question waits for the owner's yes
 * (it may be answered in the terminal), now and then otherwise. The page is drawn again only when something changed, so
 * a click is never lost under it.
 */
export async function lookAgain({ now = false } = {}) {
  // Signed out, it looks only when the reader comes back to this tab: they may have signed in again in another one.
  const out = state.problem === 'signed-out';
  if (!state.data || state.problem === 'restarted' || (out ? !now : state.data.active_run) || state.busy.size) return;
  if (!now && !state.data.asks?.length && !expecting() && Date.now() - lookedAt < 10_000) return;
  lookedAt = Date.now();
  const before = JSON.stringify(state.data);
  try {
    await refresh({ quietly: true });
  } catch {
    // `state.problem` says what to show
    if (state.problem === 'restarted' || (state.problem === 'signed-out' && !out)) render();
    return;
  }
  if (!out && JSON.stringify(state.data) === before) return;
  render();
  schedulePoll();
}

let pollTimer = null;
let polls = 0;

export function schedulePoll() {
  clearTimeout(pollTimer);
  // On the web each look goes over the internet, so they are fewer. Signed out there is nothing to follow.
  if (state.data?.active_run && state.problem !== 'signed-out') pollTimer = setTimeout(poll, cloud() ? 2500 : 1500);
}

// The work OpenAdStudio does itself changes what the page shows while it runs: money spent, videos cut, posts published.
const OWN_WORK = ['make-creatives', 'launch-ads', 'add-ad', 'put-ad'];

/**
 * What the agent's finish is about, kept from when it was first seen at work: the films that wait for it, or only sketches
 * nobody has drawn yet. Once it ends nothing waits any more, and the page still has to say which of the two is ready.
 */
let finish = null;
const onlyDraws = (run) => run.task === 'finish-creatives' && finish?.run === run.id && !finish.films;
const oneScene = () => state.data.creative.plan?.hooks.length === 1;

/** What the web version says when a run ends well, where it is not what the panel of one's own computer says. Null when it is. */
function readyOnline({ id, task }) {
  if (!cloud()) return null;
  if (onlyDraws({ id, task })) return oneScene() ? 'Your sketch is ready.' : 'Your sketches are ready.';
  // Filming is all that was done here: the video is not there until the agent has finished it.
  if (task === 'make-creatives') return 'Filmed.';
  return task === 'revise-creatives' ? `${brain()} answered.` : null;
}

/** A run has ended: the page already shows what comes next, or the failure with its reason. The toast only says it ended. */
function ended(meta) {
  const task = TASKS[meta.task];
  // One scene filmed at a time is the usual, and its toast says one.
  const one = meta.task === 'make-creatives' && isFilms() && state.data.creative.production?.hooks?.length === 1;
  if (meta.status === 'succeeded') toast(readyOnline(meta) ?? (one ? 'Your video is ready.' : (task?.ready ?? 'Done.')));
  else if (meta.status === 'failed') toast(task?.failed ?? 'Failed.', true);
  else toast('Stopped.');
  // What was picked and typed for a plan is in it now: the next one starts clean.
  if (meta.task === 'plan-creatives' && meta.status === 'succeeded') Object.assign(state.forms, { plan_model: null, plan_test: null, plan_start: null, wishes: '', film_ticks: null });
  // A launch changes what Upload-Post has to offer (posts, ad accounts in use): ask again next time.
  if (meta.task === 'launch-ads') state.launch.options = null;
}

async function poll() {
  const active = state.data?.active_run;
  if (!active) return;
  try {
    const added = await loadRun(active.id);
    const meta = state.runs.get(active.id).meta;
    if (meta.status !== 'running') {
      await refresh();
      ended(meta);
      render();
    } else if ((polls += 1) % (OWN_WORK.includes(meta.task) || state.data.asks?.length ? 4 : 8) === 0) {
      // Every few seconds, so the amount spent and the videos already cut are the real ones, and a question is seen.
      await refresh();
      // It can end between the two questions: then say so now, because the next look finds nothing running.
      if (state.data.active_run?.id !== active.id) {
        await loadRun(active.id);
        ended(state.runs.get(active.id).meta);
      }
      render();
    } else if (added) {
      render();
    }
  } catch {
    render();
  }
  schedulePoll();
}

// ------------------------------------------------------------- derived

// One name per kind of run, used everywhere: the run bar, the cards, the log and the toasts. `ready` is the toast
// when it ends well, `failed` the title of its failure, `minutes` how long it takes when it has never run here.
export const TASKS = {
  'research-business': { view: 'business', label: 'Your business', doing: 'Researching your business', ready: 'Your business is ready.', failed: 'Research did not finish', minutes: 5 },
  'research-competitors': { view: 'competitors', label: 'Competitors', doing: 'Looking for competitors', ready: 'Competitors found.', failed: 'Search did not finish', minutes: 5 },
  'research-ads': { view: 'ads', label: 'Winning ads', doing: 'Looking for winning ads', ready: 'Winning ads found.', failed: 'Ad search did not finish', minutes: 12 },
  'plan-creatives': { view: 'create', label: 'Create · plan', doing: 'Planning your ad', ready: 'Your plan is ready.', failed: 'Planning did not finish', minutes: 8 },
  'revise-creatives': { view: 'create', label: 'Create · chat', doing: 'Claude is changing the plan', ready: 'Claude answered.', failed: 'The change did not finish', minutes: 3 },
  'record-product': { view: 'create', label: 'Create · recording', doing: 'Recording your product in your Chrome', ready: 'Your recording is ready.', failed: 'The recording did not finish', minutes: 6 },
  'judge-creatives': { view: 'create', label: 'Create · second opinion', doing: 'Looking at the videos as a stranger', ready: 'The second opinion is ready.', failed: 'The second opinion did not finish', minutes: 3 },
  'make-creatives': { view: 'create', label: 'Create · videos', doing: 'Making the videos', ready: 'Your videos are ready.', failed: 'Videos not finished', minutes: 4 },
  // Only in the web version: what is filmed there is finished by the agent, on the person's own computer.
  'finish-creatives': { view: 'create', label: 'Create · finish', doing: 'Editing your video', ready: 'Your video is ready.', failed: 'The video was not finished', minutes: 10 },
  // The same: a business of the OpenAdStudio on their own computer, sent by the agent there.
  'bring-business': { view: 'business', label: 'Your business · from your computer', doing: 'Bringing your business', ready: 'Your business is here.', failed: 'Your business was not brought', minutes: 5 },
  'launch-ads': { view: 'launch', label: 'Launch', doing: 'Publishing to TikTok', ready: 'Ads ready, paused.', failed: 'Launch stopped halfway', minutes: 5 },
  'put-ad': { view: 'launch', label: 'Launch · new ad', doing: 'Making your new ad', ready: 'Your new ad is on.', failed: 'The ad was not finished', minutes: 5 },
  'add-ad': { view: 'launch', label: 'Launch · new ad', doing: 'Adding your new ad', ready: 'Your new ad is on.', failed: 'The ad was not added', minutes: 3 },
  'review-results': { view: 'improve', label: 'Improve', doing: 'Reviewing the results', ready: 'The review is ready.', failed: 'Review did not finish', minutes: 2 },
  // Only in the web version, and never a run: the agent works on the owner's site, and says when the code is on it.
  'count-results': { view: 'launch', label: 'Launch · your site', doing: 'Putting the code on your site', ready: 'The code is on your site.', failed: 'The code is not on your site', minutes: 5 },
};

// The six steps, by the page each one lives on: its number and the name the rail gives it.
export const STEPS = {
  business: { n: 1, name: 'Your business' },
  competitors: { n: 2, name: 'Competitors' },
  ads: { n: 3, name: 'Winning ads' },
  create: { n: 4, name: 'Create' },
  launch: { n: 5, name: 'Launch' },
  improve: { n: 6, name: 'Improve' },
};

// What each engine needs before OpenAdStudio can start it. Both install with npm, which is already here: OpenAdStudio runs on Node.
export const BRAIN_SETUP = {
  claude: { name: 'Claude Code', install: 'npm install -g @anthropic-ai/claude-code', signIn: 'claude', guide: 'https://code.claude.com/docs/en/setup', plan: 'your Claude plan' },
  codex: { name: 'Codex', install: 'npm install -g @openai/codex', signIn: 'codex login', guide: 'https://developers.openai.com/codex/cli', plan: 'your ChatGPT plan' },
};

/**
 * The closing words of a run, split into what the brain was asked to say:
 * the most important finding and the biggest gap. Older runs wrote them as
 * "Most important finding: ..." inside a list; both shapes are read.
 */
export function runNotes(summary) {
  const items = String(summary ?? '')
    .split(/\n+/)
    .map((line) => line.replace(/^\s*[-*•]\s+/, '').trim())
    .filter(Boolean);
  const pick = (label) => {
    const lead = new RegExp(`^\\**\\s*(?:${label})\\s*:?\\**\\s*:?\\s*`, 'i');
    const item = items.find((line) => lead.test(line));
    if (!item) return null;
    const text = item.replace(lead, '').trim();
    return text ? text[0].toUpperCase() + text.slice(1) : null;
  };
  return { finding: pick('(?:the )?most important finding|finding'), gap: pick('(?:the )?biggest gap|gap') };
}

/** The latest good run of a task, or null. */
export const lastGood = (task) => state.data.runs.find((run) => run.task === task && run.status === 'succeeded') ?? null;

/**
 * The videos made from the plan on the page. While footage is still being read the server cannot say
 * (the plan is checked against the footage), so until then the ones the last finished production made count.
 */
export function currentVideos() {
  const { videos = [], production, reading } = state.data.creative;
  const current = videos.filter((video) => video.current);
  if (current.length || !reading || production?.status !== 'done') return current;
  return videos.filter((video) => video.plan_hash && video.plan_hash === production.plan_hash);
}

/**
 * The versions of the plan still to make: the ones the owner has not left out and that have no video
 * of their own yet (or whose video is older than a change to them).
 */
export function dueVersions() {
  const { plan } = state.data.creative;
  if (!plan) return [];
  const made = new Set(currentVideos().map((video) => video.hook));
  return plan.hooks.filter((hook) => !hook.off && !made.has(hook.id));
}

/**
 * The videos to score and launch: the current ones, without a filmed scene the owner left out. It keeps its video and
 * its card, and nothing speaks of it until it is put back.
 */
export function videosInTest() {
  const { plan } = state.data.creative;
  const out = new Set(isFilms(plan) ? plan.hooks.filter((hook) => hook.off).map((hook) => hook.id) : []);
  return currentVideos().filter((video) => !out.has(video.hook));
}

/**
 * The videos the steps go by. Once there is a campaign of them on TikTok it is every one that is made: a launch goes on
 * as it was when one of its scenes is left out, and its ads are never hidden behind a scene to film.
 */
function videosOfSteps() {
  const launch = launchNow();
  return launch?.campaign?.id || Object.keys(launch?.ads ?? {}).length ? currentVideos() : videosInTest();
}

/**
 * Whether the videos of this page are ads that run on TikTok, or ran, with none made since that waits to be launched:
 * what comes next on Create is then other ads, not the launch of these.
 */
export function areRunning() {
  const { launch, stale, waiting } = state.data.launch ?? {};
  return Boolean(launch?.status === 'live' || launch?.live_since) && !stale && !waiting?.length && videosInTest().some((video) => launch.ads?.[video.hook]);
}

/** The scenes whose video was made and is due again: something in them changed since. */
export const changedScenes = (due) => due.filter((hook) => (state.data.creative.videos ?? []).some((video) => video.hook === hook.id));

/**
 * The scenes ticked to be filmed, of the ones still due. Until the owner ticks one it is the first that is not made: the
 * brain writes its best bet first, and one video is enough to test. Before it go the ones that changed since they were
 * made (every one that is free to finish, else the first) and one fal was asked for and never brought: its film may be
 * there, and paid. What the owner ticks or unticks holds from then on, until all of it is made; with one scene there is
 * nothing to tick.
 */
export function tickedScenes(due) {
  const { plan, films } = state.data.creative;
  const chosen = state.forms.film_ticks;
  const several = plan.hooks.filter((hook) => !hook.off).length > 1;
  if (Array.isArray(chosen) && ((several && !chosen.length) || due.some((hook) => chosen.includes(hook.id)))) return due.filter((hook) => chosen.includes(hook.id));
  // On the web a film that waits to be finished, or is still at fal, comes first: another one is ticked only by hand.
  if (toFinish().length || comingFilms().length) return [];
  const changed = changedScenes(due);
  const free = changed.filter((hook) => isFilmed(hook.id));
  return free.length ? free : [...changed, ...due.filter((hook) => films?.[hook.id]?.held), ...due].slice(0, 1);
}

/**
 * Whether a plan is one of filmed scenes (server/script.mjs): each of its videos is a little scene with people in it,
 * shown as a free sketch and filmed in one go. Plans saved before it are read as they always were.
 */
export const isFilms = (plan = state.data?.creative?.plan) => plan?.kind === 'acted';

/** What a page calls one video of a plan: a filmed scene by the name it was given, any other by its number. */
export function versionName(plan, hookId) {
  const index = plan?.hooks.findIndex((hook) => hook.id === hookId) ?? -1;
  if (isFilms(plan)) return index < 0 ? 'A video' : (plan.hooks[index].name ?? `Video ${index + 1}`);
  return index < 0 ? 'A version' : `Version ${index + 1}`;
}

/** Whether a film of the plan is filmed as it is written now: finishing it is then free. What the server says, never a guess. */
export const isFilmed = (hookId) => state.data.creative.films?.[hookId]?.filmed === true;

/**
 * The scenes that are filmed and have no finished video yet. In the web version the finish is the agent's, on the
 * person's own computer; on one's own computer OpenAdStudio does it, so there are none.
 */
export function toFinish(due = dueVersions()) {
  if (!cloud()) return [];
  const listed = state.data.creative.to_finish ?? [];
  return due.filter((hook) => isFilmed(hook.id) || listed.includes(hook.id));
}

/**
 * The scenes whose film fal took and never gave back (the connection dropped, say), and are paid for. The web version's
 * server fetches them by itself, so the page offers no button that could pay for one twice; one's own computer asks first.
 */
export const comingFilms = (due = dueVersions()) => (cloud() ? due.filter((hook) => !isFilmed(hook.id) && state.data.creative.films?.[hook.id]?.held) : []);

/**
 * On the web, what is said beside a button that has new scenes written: the ones they take the place of though they were
 * seen and never filmed (server/tasks.mjs notFilmed). Null when none goes.
 */
export function goWithNew() {
  const { plan, films } = state.data.creative;
  if (!cloud() || !isFilms(plan)) return null;
  const gone = plan.hooks.filter((hook) => !hook.off && !isFilmed(hook.id) && !films?.[hook.id]?.held && !state.data.launch?.launch?.ads?.[hook.id]);
  return gone.length ? `New ones take the place of ${listNames(gone.map((hook) => `“${versionName(plan, hook.id)}”`))}, which ${gone.length === 1 ? 'is' : 'are'} not filmed.` : null;
}

/**
 * Why fal may have charged for a scene whose film is not here: the owner stopped it when fal had it (`stopped`), or fal
 * never answered when it was asked (`asked`). Null when nothing is in doubt. Only the web version keeps count of it.
 */
export const doubtOf = (hookId) => state.data.creative.films?.[hookId]?.doubt ?? null;

/**
 * Whether a filming that was cut off is no failure. In the web version the server fetches the film while fal has it, and
 * it can come once the run that asked for it is over: every scene of the last make is then filmed all the same.
 */
export function nothingLost(run) {
  // What was not brought is still on their computer, and nothing here waits for it.
  if (run.task === 'bring-business') return true;
  if (!cloud() || run.task !== 'make-creatives') return false;
  const asked = state.data.creative.production?.hooks ?? [];
  return comingFilms().length > 0 || (asked.length > 0 && asked.every(isFilmed));
}

/** Whether a scene has the sketch of what it is now. In the web version the agent draws it, and one without it is not filmed. */
export const isDrawn = (hookId) => !cloud() || state.data.creative.films?.[hookId]?.sketch !== false;

/** The scenes the page's own button is for, of the ones still due. On the web it only films: the rest is the agent's. */
export const toFilm = (due = dueVersions()) => (cloud() ? due.filter((hook) => !toFinish(due).includes(hook) && !comingFilms(due).includes(hook) && isDrawn(hook.id)) : due);

/**
 * Whether the make at work is one that pays: its bar then counts money. Finishing scenes already filmed costs nothing,
 * so there it counts the time, as any other run does.
 */
export function payingNow(run) {
  const production = state.data?.creative?.production;
  if (run?.task !== 'make-creatives' || production?.status !== 'running' || !Number.isFinite(production.approved_usd)) return false;
  return !isFilms() || production.estimate_usd > 0;
}

/** Where the research stands: one entry per step, with what unlocks it and what it has produced. */
const AD_LIBRARIES = ['meta_ad_library', 'tiktok_ad_library', 'tiktok_top_ads', 'google_ads_transparency'];

/**
 * What the things studied can honestly be called. They are "ads" once at least
 * one comes from an ad library; until then they are videos found on the open
 * web, and the page says so everywhere it counts them.
 */
export const studied = () => (state.data.workspace.ads.some((ad) => AD_LIBRARIES.includes(ad.source)) ? 'ad' : 'video');

/**
 * Where a step stands, in the one vocabulary the rail, the brief and the pages
 * share. `short` is the word shown beside the dot when the state needs saying.
 */
export function stepStatus(step) {
  // Running needs no word in the rail: the live bar above every page already says it.
  if (step.running) return { key: 'run', word: 'Running', short: null };
  if (step.last?.status === 'failed') return { key: 'failed', word: 'Last run failed', short: 'failed' };
  if (step.stage) return step.stage;
  if (step.done) return step.partial ? { key: 'partial', word: 'Done, with gaps', short: 'gaps' } : { key: 'done', word: 'Done', short: null };
  return step.blocked ? { key: 'locked', word: 'Waiting', short: null } : { key: 'todo', word: 'Not started', short: null };
}

export function steps() {
  const { workspace, active_run: active, runs } = state.data;
  const { business, competitors, ads, patterns } = workspace;
  const studying = competitors.filter((item) => item.status === 'confirmed').length;
  const last = (task) => runs.find((run) => run.task === task) ?? null;
  const make = (task, done, blocked, facts) => ({
    partial: false,
    task,
    ...TASKS[task],
    short: TASKS[task].label,
    done,
    blocked: done ? null : blocked,
    running: active?.task === task,
    last: last(task),
    facts,
  });
  return [
    make('research-business', Boolean(business), null, business ? [plural(business.audience.length, 'audience'), plural(business.angles.length, 'angle'), `${business.proof.length} proof`] : []),
    make('research-competitors', studying > 0, business ? null : BLOCKED.business, competitors.length ? [`${studying} to study`, `${competitors.length} found`] : []),
    {
      ...make(
        'research-ads',
        Boolean(patterns?.patterns.length),
        studying ? null : competitors.length ? BLOCKED.choose : business ? BLOCKED.competitors : BLOCKED.business,
        patterns ? [plural(patterns.patterns.length, 'pattern'), plural(ads.length, studied()), plural(patterns.hypotheses.length, 'test')] : []
      ),
      // Done, but some of the places it meant to look in could not be read.
      partial: Boolean(patterns?.coverage.some((item) => item.status === 'blocked')),
    },
  ];
}

/**
 * The steps after the research: making the ad, launching it and learning from
 * it. Same shape as the research steps, so the rail and the pages treat them
 * alike.
 */
export function adSteps() {
  const { workspace, creative, results, active_run: active, runs } = state.data;
  const current = videosOfSteps();
  const mine = ['plan-creatives', 'make-creatives', 'finish-creatives'];
  const made = launchNow();
  const ads = made ? Object.keys(made.ads).length : 0;
  const read = results.results;
  return [
    {
      partial: false,
      task: 'plan-creatives',
      view: 'create',
      label: 'Create',
      short: 'Create',
      done: current.length > 0,
      blocked: current.length || workspace.patterns?.hypotheses.length || (cloud() && (creative.plan || workspace.patterns?.patterns.length || withoutAds())) ? null : BLOCKED.ads,
      // A second opinion runs on this step too, but one that fails leaves the videos as good as they were.
      running: mine.includes(active?.task) || active?.task === 'judge-creatives',
      last: runs.find((run) => mine.includes(run.task) && !(run.status === 'failed' && nothingLost(run))) ?? null,
      // Planned but not cut yet is its own state: the page has something to read and a button to press.
      stage: creative.plan && !current.length ? { key: 'todo', word: 'Planned, videos not made yet', short: 'planned' } : null,
      facts: creative.plan ? [plural(creative.plan.hooks.filter((hook) => !hook.off).length, isFilms() ? 'scene' : 'opening'), current.length ? plural(current.length, 'video') : 'not made yet'] : [],
    },
    {
      partial: false,
      task: 'launch-ads',
      view: 'launch',
      label: 'Launch',
      short: 'Launch',
      done: made?.status === 'live',
      // Ads that already exist on TikTok are something to manage, with or without videos on the page.
      blocked: made?.status === 'live' || current.length || ads || made?.again?.length ? null : BLOCKED.videos,
      running: ['launch-ads', 'add-ad', 'put-ad'].includes(active?.task),
      last: runs.find((run) => run.task === 'launch-ads') ?? null,
      stage: anyOn(made)
        ? { key: 'done', word: 'Running on TikTok', short: 'live' }
        : ads && made.live_since && isOver(made)
          ? { key: 'done', word: 'Ended', short: 'ended' }
          : made?.status === 'paused' && ads
            ? { key: 'todo', word: made.live_since ? 'Paused' : 'Ready on TikTok, not turned on', short: made.live_since ? 'paused' : 'ready' }
            : null,
      facts: made && ads ? [plural(ads, 'ad'), `${money(perDay(made), made.account?.currency, true)} a day`] : [],
    },
    {
      partial: false,
      task: 'review-results',
      view: 'improve',
      label: 'Improve',
      short: 'Improve',
      done: Boolean(results.review),
      // Numbers already read stay readable while the ads are paused and newer videos wait to be launched.
      blocked: results.review || made?.live_since || read ? null : BLOCKED.live,
      running: active?.task === 'review-results',
      last: runs.find((run) => run.task === 'review-results') ?? null,
      stage: read && !results.review ? { key: 'todo', word: 'Results read, not reviewed yet', short: 'results' } : null,
      facts: read ? [`${read.totals.impressions.toLocaleString('en-US')} views`, plural(read.totals.clicks, 'click')] : [],
    },
  ];
}

// Why a step cannot start yet: the one sentence, said the same way on the page and by the server.
export const NO_BRAIN = 'Connect Claude Code first.';
export const NO_AGENT = 'Connect your agent first.';
export const BUSY = 'Wait for the current run to finish.';
export const BLOCKED = {
  business: 'Research your business first.',
  competitors: 'Find competitors first.',
  choose: 'Choose a competitor first.',
  ads: 'Find winning ads first.',
  videos: 'Make the videos first.',
  live: 'Turn the ads on first.',
};
// Where each of those sentences sends the reader: the label of the button and the page it opens.
const UNLOCKS = {
  [BLOCKED.business]: ['Go to Home', 'home'],
  [BLOCKED.competitors]: ['Go to Competitors', 'competitors'],
  [BLOCKED.choose]: ['Go to Competitors', 'competitors'],
  [BLOCKED.ads]: ['Go to Winning ads', 'ads'],
  [BLOCKED.videos]: ['Go to Create', 'create'],
  [BLOCKED.live]: ['Go to Launch', 'launch'],
  [NO_BRAIN]: ['Open Connections', 'connections'],
  [NO_AGENT]: ['Connect it', 'home'],
};
/** Why nothing can be researched or written, or null: whose brain is missing is another one in the web version. */
export const lacksBrain = () => (hasBrain() ? null : cloud() ? NO_AGENT : NO_BRAIN);

/** Why a run cannot start right now, or null. */
export function cannotRun(step) {
  const { active_run: active } = state.data;
  if (active) return active.task === step.task ? null : BUSY;
  // An earlier step comes before anything else: it is what this one is built on.
  return step.blocked ?? lacksBrain();
}

/**
 * What a step page shows when the step cannot start: { sentence, label, view } for the locked block
 * (the sentence, and the one button with the page it opens), or null when the page has something to show.
 */
export function lockFor(view) {
  const step = [...steps(), ...adSteps()].find((item) => item.view === view);
  if (!step || step.done || step.running) return null;
  // The ad search is the one step with nothing to do by hand: without Claude Code its page is locked too.
  const sentence = step.blocked ?? (view === 'ads' && !state.data.workspace.patterns ? lacksBrain() : null);
  if (!sentence || !UNLOCKS[sentence]) return null;
  const [label, target] = UNLOCKS[sentence];
  return { sentence, label, view: target };
}

export const connectedCount = () => {
  const { upload_post: up, fal } = state.data.connections;
  return [up.connected, fal.connected, hasBrain()].filter(Boolean).length;
};

/** About how long a scene takes to film on fal and finish here, in minutes. Several are filmed at once. */
const FILMING_MINUTES = 5;

/** About how many minutes a run of this kind takes here: what the last good one took, to the nearest minute, else the usual. */
export function aboutMinutes(task) {
  // Filming takes minutes and finishing what is filmed takes seconds, so the last make says little about the next one.
  if (task === 'make-creatives' && isFilms()) return state.data.creative.production?.status === 'running' && !(state.data.creative.production.estimate_usd > 0) ? 1 : FILMING_MINUTES;
  const last = lastGood(task)?.duration_ms;
  return last ? Math.max(1, Math.round(last / 60_000)) : (TASKS[task]?.minutes ?? 5);
}

// ------------------------------------------------------------- failures

/** What the engine's own output says went wrong, when one line of it says so. */
export function cause(detail) {
  const line = String(detail ?? '').split('\n').map((item) => item.trim()).find((item) => /error|denied|refused|timed? ?out|not found|limit|unauthor|quota|overloaded/i.test(item));
  return line ? line.slice(0, 180) : null;
}

// Failures a person can do something about, said as what happened and what to do. The name is the engine that ran.
const KNOWN_FAILURES = [
  [/ETIMEDOUT|ENOTFOUND|ECONNRESET|ECONNREFUSED|EAI_AGAIN|network|fetch failed|socket hang up/i, () => 'No internet.'],
  [/usage limit|quota|out of credit|insufficient/i, (name) => `${name} reached its usage limit. Try later.`],
  [/rate.?limit|overloaded|\b(?:429|529)\b/i, (name) => `${name} is busy. Try again in a few minutes.`],
  [/unauthor|not (?:logged|signed) in|log ?in required|authenticat|\b401\b/i, (name) => `${name} is signed out. Sign in again in a terminal.`],
  // The run names the file it was asked for, which says nothing to who reads this.
  [/did not write \S/i, (name) => `${name} ended without an answer. Try again, it is free.`],
];

/** The name of an engine as the page says it: 'Claude Code', 'Codex'. */
export const engineName = (id) => state.data?.connections.engines.find((engine) => engine.id === id)?.name ?? BRAIN_SETUP[id]?.name ?? (cloud() ? theAgent() : 'Claude Code');

/** Why a run failed, in a sentence: a known cause when the output shows one, the stored message otherwise. */
export function failureText(run) {
  const text = `${cause(run.detail) ?? ''} ${run.error ?? ''}`;
  // Work OpenAdStudio does itself (videos, launch) has no engine behind it: the network is the only cause it shares.
  const own = run.engine === 'openads';
  // In the web version no engine's output is behind it: the server says it in words already, and its network is not the reader's.
  const known = cloud() ? null : KNOWN_FAILURES.find(([test], index) => (!own || index === 0) && test.test(text));
  if (known) return known[1](engineName(run.engine));
  const said = String(run.error ?? '').replace(/\s*\(exit code \d+\)/, '').trim();
  if (!said) return 'No details were recorded.';
  return /[.!?…]$/.test(said) ? said : `${said}.`;
}

/**
 * The public posts of a launch, by their versions: the ones that are `there`, and the ones that `maybe` are. Upload-Post
 * goes on publishing what it has by itself, whatever ended the launch, and until it says how that went nobody knows.
 */
export function postsOf(made) {
  const of = (...states) => Object.entries(made?.posts ?? {}).filter(([, post]) => states.includes(post?.state)).map(([hook]) => hook);
  return { there: of('published'), maybe: of('sent', 'working') };
}

/**
 * What the latest run of a task left behind when it failed or was stopped, in one sentence. It reads what is
 * on the page now, so it is right for the latest run of its kind and not for an older one in the list.
 */
export function keptText(task) {
  const { workspace, creative, results, launch } = state.data;
  if (task === 'make-creatives') {
    const spent = creative.production?.spent_usd;
    // Cut off while fal films: nothing is paid yet as far as OpenAdStudio knows, and fal goes on with it. The same of one that
    // was stopped when fal had it, and of one fal never answered about (`doubt`).
    const open = Object.values(creative.films ?? {}).some((film) => film.held || film.doubt);
    const kept = spent ? `${usd(spent)} spent; ${isFilms() ? 'what was filmed is' : 'those pieces are'} kept.` : open ? null : 'Nothing was spent.';
    return [kept, open ? 'fal may still charge for the film it was making.' : null].filter(Boolean).join(' ');
  }
  if (task === 'launch-ads') {
    const { there, maybe } = postsOf(launch.stale ? null : launch.launch);
    const posted = there.length ? `${plural(there.length, 'video')} ${there.length === 1 ? 'is' : 'are'} already on TikTok; ${there.length === 1 ? 'it is' : 'they are'} not posted again.` : null;
    const doubt = maybe.length ? `${there.length ? (maybe.length === 1 ? 'Another' : `${maybe.length} more`) : maybe.length === 1 ? 'Your video' : 'Your videos'} may be public already: look at your TikTok profile first.` : null;
    return [posted, doubt].filter(Boolean).join(' ') || 'Nothing was published.';
  }
  if (task === 'add-ad') return 'What is already on TikTok is not made twice.';
  if (task === 'put-ad') return 'What is there already is not made twice.';
  if (task === 'finish-creatives') return toFinish().length ? 'What was filmed is kept.' : 'Your scenes are kept.';
  if (task === 'judge-creatives') return 'Your videos are as they were.';
  const earlier = { 'research-business': workspace.business, 'research-competitors': workspace.competitors.length, 'research-ads': workspace.patterns, 'plan-creatives': creative.plan, 'review-results': results.review }[task];
  if (!earlier) return cloud() && !drawsItself() ? 'What your agent had written is still on your computer.' : 'Nothing was saved.';
  return task === 'research-competitors' ? 'Your choices are kept.' : task === 'plan-creatives' ? 'Your earlier plan is kept.' : 'Your earlier result is kept.';
}

// ------------------------------------------------------------- their ad

/** Why the scenes are written without an ad of theirs, by what `withoutAds` answers. */
export const WITHOUT_ADS = {
  blocked: 'No ad of theirs could be read. Your scenes can be written without one.',
  none: 'No ad of theirs to follow was found. Your scenes can be written without one.',
  failed: 'Their ads were not read. Your scenes can be written without one.',
};

/**
 * On the web, a key of WITHOUT_ADS once their ads were looked for and there is none to follow, or null. The agent there may
 * have no browser, and the ad libraries only open in one, so nothing waits for them (server/workspace.mjs withoutAds).
 */
export function withoutAds() {
  const { workspace, runs } = state.data;
  if (!cloud() || workspace.patterns?.patterns.length) return null;
  return workspace.without_ads ?? (runs.find((run) => run.task === 'research-ads')?.status === 'failed' ? 'failed' : null);
}

/**
 * The ad ideas in the order they are offered, each with `ad_id`: the strongest competitor ad on file
 * behind it, or null. The order is the server's; the page never sorts them.
 */
export function adIdeas() {
  const { tests, patterns } = state.data.workspace;
  // A server that sends no order yet: the ideas as the research wrote them, with no ad named.
  return Array.isArray(tests) ? tests : (patterns?.hypotheses ?? []).map((test) => ({ ...test, ad_id: null }));
}

/** One competitor ad on file by its id, or null. */
export const adById = (id) => (id ? (state.data.workspace.ads.find((ad) => ad.id === id) ?? null) : null);

/** Whose ad it is: the competitor's name. The ad itself carries the name of the page it ran from, which can be a person's. */
export function competitorName(ad) {
  const found = state.data.workspace.competitors.find((item) => item.id === ad?.competitor_id);
  return found?.name || String(ad?.advertiser ?? '').replace(/\s*\(.*$/, '') || 'A competitor';
}

/** How long an ad has run, as a tile says it: '31 days', 'ran 22 days', or null when the research could not tell. */
export function adDays(ad) {
  if (!Number.isFinite(ad?.days_running)) return null;
  const days = plural(ad.days_running, 'day');
  return ad.still_active === false ? `ran ${days}` : days;
}

const NETWORKS = { tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', threads: 'Threads', messenger: 'Messenger', audience_network: 'Audience Network', youtube: 'YouTube', google: 'Google' };

/**
 * Where an ad ran, as a tile says it: `name` in one word ('TikTok', 'Instagram', or 'Meta' when its library
 * did not say where), `all` every place the research listed. Null when the research cannot tell. TikTok comes
 * first because it is where OpenAdStudio runs ads; of Meta's places, Instagram is the one a vertical video is for.
 */
export function adNetwork(ad) {
  const listed = (Array.isArray(ad?.platforms) ? ad.platforms : []).map((name) => String(name).toLowerCase().trim().replace(/\s+/g, '_'));
  const source = String(ad?.source ?? '');
  const from = source.startsWith('tiktok_') ? 'tiktok' : source.startsWith('google_') ? 'google' : null;
  const places = [...new Set([from, ...listed].filter(Boolean))];
  const first = ['tiktok', 'instagram', 'facebook'].find((name) => places.includes(name)) ?? places[0] ?? null;
  if (!first) return source.startsWith('meta_') ? { name: 'Meta', all: 'Facebook or Instagram: Meta’s library did not say which' } : null;
  const word = (name) => NETWORKS[name] ?? name.replace(/_/g, ' ');
  return { name: word(first), all: places.map(word).join(', ') };
}

/** The first idea, in the order offered, whose pattern was seen in this ad; null when the ad belongs to none. */
export function ideaFor(adId) {
  const patterns = state.data.workspace.patterns?.patterns ?? [];
  return adIdeas().find((idea) => patterns.find((pattern) => pattern.id === idea.pattern_id)?.seen_in?.includes(adId)) ?? null;
}

/** The videos of a plan of filmed scenes built like this ad: each says which one it follows. */
export const likeThis = (adId) => (isFilms() ? state.data.creative.plan.hooks.filter((hook) => hook.follows === adId) : []);

/** The first competitor ad that a filmed scene of the plan is built like, as followedAd answers it, or null: some follow an ad of the owner's own. */
export function filmedLike() {
  const plan = state.data.creative.plan;
  const ad = plan.hooks.filter((hook) => !hook.off).map((hook) => adById(hook.follows)).find(Boolean) ?? null;
  return ad ? { ad, label: 'Their ad', model: { source: 'plan', ad_id: ad.id, keep: null, change: null, steps: null, added: [] } } : null;
}

/**
 * The competitor ad beside ours: { ad, label, model }, or null when there is none to show.
 * With a plan and no new pick it is the ad the plan follows ('Their ad' when the plan names it,
 * 'Their closest ad' when it was worked out afterwards). Otherwise it is the ad picked with
 * 'Make mine like this', else the ad behind the first idea. When the plan names an ad that is
 * no longer on file, `ad` is null and `model.gone` says so.
 */
export function followedAd() {
  const { creative } = state.data;
  const plan = creative.plan;
  const picked = state.forms.plan_model ?? null;
  if (isFilms(plan) && !picked) return filmedLike();
  const pending = Boolean(picked) || Boolean(state.forms.plan_test && state.forms.plan_test !== plan?.test?.pattern_id);
  if (plan && !pending) {
    let model = creative.model;
    // A server that does not say it yet: the strongest ad on file for the plan's idea, which is what it will say.
    if (model === undefined) {
      const idea = adIdeas().find((item) => item.pattern_id === plan.test?.pattern_id);
      model = idea?.ad_id ? { source: 'derived', ad_id: idea.ad_id, keep: null, change: null, steps: null, added: [] } : null;
    }
    if (!model) return null;
    if (model.gone) return { ad: null, label: 'Their ad', model };
    const ad = adById(model.ad_id);
    return ad ? { ad, label: model.source === 'derived' ? 'Their closest ad' : 'Their ad', model } : null;
  }
  const ideas = adIdeas();
  const idea = (state.forms.plan_test && ideas.find((item) => item.pattern_id === state.forms.plan_test)) || ideas[0];
  const ad = adById(picked) ?? adById(idea?.ad_id);
  return ad ? { ad, label: 'Their ad', model: null } : null;
}

/**
 * What a planning run asked for again is told: where the last one started when that is known here (`plan_start`, the
 * owner's own video), else the ad and the idea the owner picked, if any, and what they typed for it. Without a pick
 * the brain chooses what each scene follows, so no ad is named: naming one would say the owner picked it.
 */
export function planOptions() {
  const { plan_model: ad, plan_test: pattern, plan_start: start } = state.forms;
  const wishes = String(state.forms.wishes ?? '').trim();
  return { ...(start ?? (ad ? { from: 'competitor', ad_id: ad } : { from: 'formats' })), ...(pattern && !start ? { pattern_id: pattern } : {}), ...(wishes ? { wishes } : {}) };
}

/**
 * Pins the ad to follow, with the idea it belongs to, and opens Create, where the plan starts: its one button then
 * writes ads like that one (with a plan on file, under "Start again"). With only a pattern, the ad is the strongest
 * one behind that idea.
 */
export function follow(adId = null, patternId = null) {
  state.forms.plan_model = adId;
  state.forms.plan_test = patternId ?? ideaFor(adId)?.pattern_id ?? null;
  if (adId || patternId) state.forms.create_panel = 'again';
  go('create');
}

/** Opens Create, where the versions are previewed, priced and paid for. */
export function toMake() {
  go('create');
}

// ---------------------------------------------------------- next action

/** A sentence that ends with the name of an ad: its full stop, unless the name brings one of its own (“Who's Megan?”). */
export const withStop = (words) => (/[.!?…]$/.test(words) ? words : `${words}.`);
/** "A", "A and B", "A, B and C", "A, B and 4 more". */
export const listNames = (names) => (names.length <= 1 ? (names[0] ?? '') : names.length <= 3 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`);
const about = (task) => `About ${plural(aboutMinutes(task), 'minute')}.`;
/** Where an action belongs: the page of its step, the number of the step and its name. */
const at = (view) => ({ view, n: STEPS[view].n, short: STEPS[view].name });
/** From this score up, of 10, the second opinion's best video is one to launch as it is. Of an ad cut from pieces: a filmed scene goes by its faults (`roundFirst`). */
export const READY = 7;

/** The video the second opinion would bet on, of the ones it was asked about. */
export const bestJudged = (judge = state.data?.judge) =>
  judge?.versions?.length ? (judge.versions.find((version) => version.hook === judge.best) ?? [...judge.versions].sort((one, other) => other.scores.overall - one.scores.overall)[0]) : null;

/** Whether the second opinion's changes were already made once to a filmed scene: the page offers them no more, and what is left is said and not asked for. */
export const polished = (hook) => (state.data?.chat?.opinion_rounds?.by?.[hook] ?? 0) > 0;

/**
 * What the second opinion says of the videos when it would not launch them yet: `{ best, score, fixes }`, or null.
 *
 * Of filmed scenes, only something plainly wrong (`must_fix`) holds the launch back, and once: a score never does. The
 * same judge gave an ad that sold and the ones that hardly did the same mark, and always found one more change to
 * ask for, so by its score no video was ever ready. Of an ad cut from pieces, a best video under READY with changes to
 * make, as many rounds as the server allows without a word from the owner.
 */
export function roundFirst() {
  const judge = state.data?.judge;
  const best = bestJudged(judge);
  if (!best) return null;
  const score = best.scores?.overall;
  if (isFilms()) {
    const fixes = asksOf(judge.must_fix).filter((wish) => !wish.hook || wish.hook === best.hook);
    return fixes.length && !polished(best.hook) ? { best, score, fixes } : null;
  }
  if (!judge.for_the_planner?.length || state.data.chat?.rounds_left === 0) return null;
  return Number.isFinite(score) && score < READY ? { best, score, fixes: judge.for_the_planner } : null;
}

/**
 * What the second opinion of filmed scenes asks for, told apart by what it costs (agent/tasks/judge-films.md): "dinner,
 * free: …" is done over the film there is, "dinner, film it again: …" needs the scene filmed again. One that says
 * neither is taken as free: the server puts back a change of the scene that the owner's words did not ask for.
 */
export const asksOf = (items) =>
  (items ?? []).map((raw) => {
    const [, hook = null, cost = 'free', what = raw] = /^\s*[`“"]?([a-z0-9-]{1,40})[`”"]?\s*,\s*(free|film(?:ing)?(?: it)? again)\s*:\s*(\S.*)$/is.exec(raw) ?? [];
    return { hook, paid: cost.toLowerCase() !== 'free', what: `${what[0].toUpperCase()}${what.slice(1)}`, raw };
  });

/** Under this score for "Result on screen", of 10, a video does not show the product at work. */
export const SHOWN = 5;

/**
 * The ad lacks a recording that no round of changes can give it. Either the second opinion asked for one in so many
 * words (`to_record`: the product never seen, a recording too dark or small to read), or, for an opinion written
 * before it could, its best video hardly shows the result and no shot of the plan plays a recording. Only while that
 * best video (the one shown, or the last one once the plan moved on) scores under READY.
 * `{ score, shown, what, unused }`, or null: `what` is what it asked to see, in its words; `unused` is a recording on
 * file that answers it and the plan does not play yet (added since the opinion; the owner's talking clip is not one).
 * A recording added since the opinion and already in the plan settles it. The page then asks for the recording, or to
 * use the one added, instead of one more round that could not fix it.
 */
export function needsRecording() {
  const { judge, creative } = state.data ?? {};
  const plan = creative?.plan;
  // A filmed scene shows no recording: what the product does is said and written on its cards.
  if (!judge || !plan || isFilms(plan)) return null;
  const best = bestJudged(judge);
  const score = best ? best.scores.overall : judge.last?.score;
  if (!(Number.isFinite(score) && score < READY)) return null;
  const shown = best ? best.scores.result_shown : judge.last?.shown;
  const what = (best ? judge.to_record : judge.last?.to_record) ?? [];
  const videos = (creative.footage ?? []).filter((file) => file.kind === 'video' && file.name !== plan.presenter?.clip);
  const played = new Set([...(plan.hooks ?? []), ...(plan.beats ?? [])].flatMap((shot) => [shot.visual, shot.lead_visual]).filter((visual) => visual?.kind === 'footage').map((visual) => visual.file));
  if (what.length) {
    const since = videos.filter((file) => (file.modified ?? 0) > (judge.at ?? 0));
    const unused = since.find((file) => !played.has(file.name)) ?? null;
    return unused || !since.length ? { score, shown, what, unused } : null;
  }
  if (!(Number.isFinite(shown) && shown < SHOWN) || videos.some((file) => played.has(file.name))) return null;
  return { score, shown, what: [], unused: videos[0] ?? null };
}

/** Whether the brain can record the product itself: it has a browser here, and the owner lets it use their Chrome. */
export function canRecord() {
  const connections = state.data?.connections;
  return Boolean(connections?.engines?.find((item) => item.id === connections.engine)?.browser) && useChrome();
}

const nextOn = (view) => ({ ...at(view), tone: 'next', kicker: `Next · step ${STEPS[view].n} of 6`, line: null, links: [], needs: null });

/** (1) A run is working: nothing to do but wait, or stop it. */
/** What a run is doing, in a few words. Filming a scene, or only finishing one that is filmed, says so. */
export function doingNow(run) {
  const { production } = state.data.creative;
  if (cloud() && run.task === 'revise-creatives') return `${brain()} is changing the plan`;
  // On the web a make only films: the finish is the agent's.
  if (cloud() && run.task === 'make-creatives') return `Filming ${production?.hooks?.length > 1 ? `${production.hooks.length} scenes` : 'your scene'}`;
  if (onlyDraws(run)) return `Drawing your ${oneScene() ? 'sketch' : 'sketches'}`;
  if (run.task === 'make-creatives' && isFilms() && production?.status === 'running') return `${payingNow(run) ? 'Filming' : 'Finishing'} ${production.hooks?.length > 1 ? `${production.hooks.length} videos` : 'your video'}`;
  return TASKS[run.task]?.doing ?? run.title;
}

/**
 * For how many minutes an agent at work has said nothing, once it is long enough to look at it: it works in a window of
 * its own, and there it stops at whatever it has to ask. 0 while it is heard, and for what OpenAdStudio does itself.
 */
export function quietFor(run) {
  if (!cloud() || OWN_WORK.includes(run.task)) return 0;
  const heard = Date.parse(state.runs.get(run.id)?.events.at(-1)?.ts ?? run.started_at);
  const minutes = Math.floor((Date.now() - heard) / 60_000);
  return minutes >= 4 ? minutes : 0;
}
export const quietText = (minutes) => `Nothing heard for ${minutes} min. Look at ${agentName()}: it may be asking you something.`;
/** The same for the run at work, or null while it is heard. */
export const silence = (run = state.data.active_run) => (run && quietFor(run) ? quietText(quietFor(run)) : null);

function runningAction(run) {
  const view = TASKS[run.task]?.view ?? 'business';
  const title = doingNow(run);
  const production = state.data.creative.production;
  const paying = payingNow(run);
  const minutes = aboutMinutes(run.task);
  const quiet = quietFor(run);
  return {
    ...at(view),
    tone: 'live',
    kicker: 'Live',
    title,
    short: title,
    line: quiet ? quietText(quiet) : paying ? `Nothing to do. ${usd(production.spent_usd)} of up to ${usd(production.approved_usd)} spent.` : `Nothing to do. ${fmtTimecode(Date.now() - Date.parse(run.started_at))} of about ${minutes} min.`,
    // The same sentence with a clock that keeps moving, for whoever draws it.
    clock: paying || quiet ? null : { before: 'Nothing to do. ', since: run.started_at, after: ` of about ${minutes} min.` },
    button: { label: 'Stop', run: () => cancelRun(run.id), outline: true, busy: 'cancel' },
    links: [{ label: 'Watch', run: () => openRun(run.id) }],
    needs: null,
    run,
  };
}

/** (2) The latest run failed: its reason, what was kept, and the way on. */
function failedAction(run) {
  const task = TASKS[run.task];
  // What it did not finish still waits, unless it only had sketches to draw.
  const title = run.task === 'finish-creatives' && !toFinish().length ? 'The sketches were not drawn' : task.failed;
  const common = {
    ...at(task.view),
    tone: 'failed',
    kicker: 'Failed',
    title,
    short: title,
    line: `${failureText(run)} ${keptText(run.task)}`,
    links: [{ label: 'See the log', run: () => openRun(run.id) }],
    needs: null,
    failed: run,
  };
  // Money and posts are decided on their own page: from anywhere else these two only open it.
  if (run.task === 'make-creatives') return { ...common, button: { label: cloud() ? 'Try again…' : 'Finish the videos…', run: toMake } };
  // The agent finishes what is filmed whenever it is told: there is nothing to start from here, unless OpenAdStudio does it itself.
  if (run.task === 'finish-creatives' && drawsItself()) return { ...common, button: { label: 'Try again', run: finishIt, busy: 'run:finish-creatives' } };
  if (run.task === 'finish-creatives') return { ...common, say: SENTENCE, button: { label: 'Copy', run: copySentence }, strip: { line: tellIt() } };
  if (run.task === 'launch-ads') return { ...common, button: { label: 'Continue the launch…', run: () => go('launch') } };
  // Its amount is asked again where the video is offered.
  if (['add-ad', 'put-ad'].includes(run.task)) return { ...common, button: { label: 'Try again…', run: () => go('launch') } };
  const again = () => startTask(run.task, run.task === 'research-ads' && !cloud() ? { browser: Boolean(run.browser) } : run.task === 'plan-creatives' ? planOptions() : {});
  // An agent with no browser would fail again: the first scene does not wait for it.
  const without = run.task === 'research-ads' && withoutAds() && !state.data.creative.plan ? [{ label: 'Go on without their ads', run: () => go('create') }] : [];
  return { ...common, button: { label: 'Try again', run: again, busy: `run:${run.task}` }, links: [...without, ...common.links] };
}

// ---- in the web version whoever does the work is an agent on the person's own computer

/** Has the videos that are filmed finished now, where OpenAdStudio does it itself. */
export const finishIt = () => startTask('finish-creatives');

/** (3) there: connecting it. How is on Home (views/agent.js). */
const agentAction = () => ({
  view: 'home',
  n: 0,
  short: 'Your agent',
  tone: 'setup',
  kicker: 'First',
  title: 'Which AI do you use?',
  line: drawsItself() ? 'It does the work, on the plan you already have. There is nothing to install.' : 'It does the work on your computer, on the plan you already have.',
  button: null,
  links: [],
  needs: 'agent',
  strip: { line: 'Connect your AI.', button: { label: 'Connect it', run: () => go('home') } },
});

// What each thing asked for means, to go after "It will".
const ASKED = {
  'research-business': 'look at your business',
  'research-competitors': 'look for your competitors',
  'research-ads': 'look for the ads that work for them',
  'plan-creatives': 'write your scenes and sketch them',
  'revise-creatives': 'make your change',
  'judge-creatives': 'watch your video as a stranger would',
  'review-results': 'read what your ads did',
  'finish-creatives': 'edit your video',
  'bring-business': 'bring here the business you have in OpenAdStudio on your computer',
};
const shorten = (text, most = 160) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);

function doesOf({ task }) {
  // The same piece of work finishes what is filmed and draws what has no sketch.
  if (task === 'finish-creatives' && !toFinish().length) return 'draw your sketches';
  if (task === 'count-results') return wanted().installed ? `find out why TikTok does not hear your ${wanted().many}` : `put the code that counts your ${wanted().many} on your site, and show it to you before you publish it`;
  return ASKED[task] ?? 'do what you asked here';
}

/** What was asked for, in a sentence: 'It will make your change: “No music, please.”' `who` is 'I' where the agent itself is speaking. */
export function askedFor(request, who = 'It') {
  const said = String(request.words ?? '').trim();
  const does = doesOf(request);
  if (request.task === 'plan-creatives' && said) return `${who} will ${does}, with what you wrote: “${shorten(said)}”`;
  if (request.task !== 'revise-creatives' || !said) return `${who} will ${does}.`;
  // The second opinion's own changes are agreed to with a click: they are no words of the reader's.
  return asksOf([said])[0].hook ? `${who} will make the changes the second opinion asks for.` : `${who} will ${does}: “${shorten(said)}”`;
}

/** Lets go of what was left for the agent. Words written in the chat go back to its field. */
export const takeBack = (request) =>
  act(`request:${request.id}`, async () => {
    await api('DELETE', `/api/requests/${encodeURIComponent(request.id)}`);
    state.data.requests = state.data.requests.filter((item) => item.id !== request.id);
    const said = request.task === 'revise-creatives' ? String(request.words ?? '').trim() : '';
    if (said && !asksOf([said])[0].hook && !String(state.forms.chat ?? '').trim()) state.forms.chat = said;
    await refresh();
  });

/** When a page goes on by itself after something was asked for. The code goes on the owner's own site: nothing is seen of the agent until it is there. */
export function goesOn({ task }, who = 'it') {
  const when = task !== 'count-results' ? `${who} ${who === 'I' ? 'start' : 'starts'}` : wanted().installed ? 'TikTok hears one' : 'it is there';
  return `This page goes on by itself when ${when}.`;
}

/** The words that start the agent, in the one line of a strip: they go with every 'Copy' that has no box beside it. */
const tellIt = () => `Tell ${agentName()}: “${SENTENCE}”.`;

/** The same when the agent is called by itself: there is nothing to do but wait a little. */
const calledAction = (request) => ({
  ...nextOn(TASKS[request.task]?.view ?? 'business'),
  title: `${theAgent()} was called`,
  line: askedFor(request),
  button: null,
  links: [{ label: 'Take it back', run: () => takeBack(request), busy: `request:${request.id}` }, { label: 'Copy what to tell it', run: copySentence }],
  waiting: 'It takes a minute or two to come. This page goes on by itself.',
  strip: { line: `${theAgent()} was called for it. It takes a minute or two to come.` },
});

/** Something was asked for on the web: what to tell the agent, so that it begins. */
const requestAction = (request) => calledFor() === 'called' ? calledAction(request) : ({
  ...nextOn(TASKS[request.task]?.view ?? 'business'),
  kicker: 'Your turn',
  title: `Now tell ${agentName()}`,
  line: `${calledFor() === 'late' ? 'It was called and has not come. ' : ''}${askedFor(request)}`,
  say: SENTENCE,
  button: { label: 'Copy', run: copySentence },
  links: [{ label: 'Take it back', run: () => takeBack(request), busy: `request:${request.id}` }],
  waiting: goesOn(request),
  asked: request,
  strip: { line: tellIt() },
});

/** Whether what is filmed was left as it is: they stopped its finish, or it failed. OpenAdStudio tries by itself a few times and no more. */
export function finishStopped() {
  const last = state.data.runs[0];
  return last?.task === 'finish-creatives' && ['failed', 'cancelled'].includes(last.status);
}

/** What is done to a film to make the ad of it: their agent edits it, on their computer and with its own tools; the workshop finishes it with a program. */
export const editing = () => (drawsItself() ? { does: 'finish', doing: 'Finishing…', todo: 'To finish' } : { does: 'edit', doing: 'Editing…', todo: 'To edit' });

/** A scene is filmed, and the agent edits it into the ad, on the person's computer and for nothing; or OpenAdStudio finishes it, where it does that itself. */
function finishWaits(hooks) {
  const it = hooks.length === 1 ? 'it' : 'them';
  const title = `${listNames(hooks.map((hook) => `“${adName(hook.id)}”`))} ${hooks.length === 1 ? 'is' : 'are'} filmed`;
  if (drawsItself()) {
    const next = { ...nextOn('create'), title, line: `The captions, the cards and the ending go on ${it} now, for free.` };
    if (finishStopped()) return { ...next, line: 'The captions, the cards and the ending are free.', button: { label: 'Finish it', run: finishIt, busy: 'run:finish-creatives' } };
    return { ...next, button: null, waiting: 'This page goes on by itself when it is done.', strip: { line: `${title}. OpenAdStudio finishes ${it} now.` } };
  }
  return {
    ...nextOn('create'),
    kicker: 'Your turn',
    title,
    line: `${theAgent()} edits ${it} on your computer, for free. Tell it:`,
    say: SENTENCE,
    button: { label: 'Copy', run: copySentence },
    strip: { line: `${title}. ${tellIt()}` },
  };
}

/** fal has a film that never came: nothing to do but wait, or connect fal again so that it can be fetched. */
function filmsCome(hooks) {
  const one = hooks.length === 1;
  const stopped = hooks.every((hook) => doubtOf(hook.id) === 'stopped');
  const title = `fal ${stopped ? 'was told to stop' : 'still has'} ${one ? `“${adName(hooks[0].id)}”` : `${hooks.length} films`}`;
  const { connected } = state.data.connections.fal;
  const line = connected ? `${stopped ? 'If it was too late, the film comes' : one ? 'The film comes' : 'They come'} here by ${one || stopped ? 'itself' : 'themselves'}, and you ${stopped ? 'pay for it once' : 'do not pay again'}.` : `Connect fal to bring ${one ? 'the film' : 'them'}. You do not pay again.`;
  const next = { ...nextOn('create'), title, line, strip: { line: `${title}. ${line}` } };
  if (!connected) return { ...next, button: { label: 'Connect fal', run: () => signIn('fal'), busy: 'oauth:fal' }, needs: 'fal' };
  return { ...next, button: null, waiting: 'This page goes on by itself when it is here.' };
}

/** Whether something was asked for within the hour. */
export const justAsked = (request) => Date.now() - Date.parse(request.at) < 3_600_000;

/**
 * What comes before the steps there: connecting the agent, and telling it what was asked here. An ad that wastes money
 * needs no agent and comes before both, but not before what was asked within the hour: that is as good as a run at work.
 */
function agentFirst() {
  const request = requested();
  const now = request && agents().length && justAsked(request);
  const ads = now ? null : adsFirst();
  if (ads) return ads;
  if (!agents().length && !guest()) return agentAction();
  return request ? requestAction(request) : null;
}

/** (3) Nothing can run without an engine: the one command that gets it. `where` is the step that waits for it. */
function engineAction(where) {
  const known = state.data.connections.engines.filter((engine) => BRAIN_SETUP[engine.id]);
  // The one the reader asked for, else the one already half way there, else Claude Code.
  const lead = known.find((engine) => engine.id === state.forms.setup_engine) ?? known.find((engine) => engine.installed) ?? known.find((engine) => !engine.experimental) ?? known[0] ?? { id: 'claude', installed: false };
  const setup = BRAIN_SETUP[lead.id];
  const other = known.find((engine) => engine.id !== lead.id);
  const command = lead.installed ? setup.signIn : setup.install;
  const title = lead.installed ? `Sign in to ${setup.name}` : `Install ${setup.name}`;
  return {
    ...where,
    tone: 'setup',
    kicker: 'Before you start',
    title,
    short: setup.name,
    line: lead.installed ? 'Run this in a terminal and sign in.' : 'OpenAdStudio uses it to research, plan and write.',
    command,
    fine: lead.installed ? null : `Then run ${setup.signIn} and sign in.`,
    waiting: `Waiting for ${setup.name}…`,
    button: { label: 'Copy', run: () => copyText(command) },
    links: [
      other && {
        label: `Use ${BRAIN_SETUP[other.id].name} instead`,
        run: () => {
          state.forms.setup_engine = other.id;
          render();
        },
      },
      { label: 'Setup guide', href: setup.guide },
    ].filter(Boolean),
    needs: 'engine',
    // On another page there is no command to copy: the strip sends the reader to where it is.
    strip: { line: `${title}.`, button: { label: 'Open Connections', run: () => go('connections') } },
  };
}

/** Step 4 cannot read footage or cut videos without ffmpeg: the one command for this computer. */
function ffmpegAction() {
  const system = `${navigator.userAgentData?.platform ?? ''} ${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`;
  const all = ['brew install ffmpeg', 'winget install ffmpeg', 'sudo apt install ffmpeg'];
  const command = /mac/i.test(system) ? all[0] : /win/i.test(system) ? all[1] : all[2];
  return {
    ...at('create'),
    tone: 'setup',
    kicker: 'Before you start',
    title: 'Install ffmpeg first',
    short: 'ffmpeg',
    line: null,
    command,
    others: all.filter((item) => item !== command),
    button: { label: 'Check again', run: () => refreshSoon(0, true) },
    links: [
      {
        label: 'Other systems',
        run: () => {
          if (!state.open.delete('other-systems')) state.open.add('other-systems');
          render();
        },
      },
    ],
    needs: null,
    strip: { line: 'Install ffmpeg first.', button: { label: 'Open Create', run: () => go('create') } },
  };
}

/** What an ad is called: by its own name, else by its place in the launch. A video that is no ad yet, as its plan calls it. */
export function adName(hook) {
  const net = netOf(hook);
  if (net) return net.launch?.ads?.[hook]?.label ?? net.add?.[hook]?.label ?? hook;
  const made = state.data.launch?.launch;
  const ad = made?.ads?.[hook];
  const read = state.data.results?.results?.rows.find((row) => row.hook === hook)?.label;
  return ad?.label || read || (ad ? `Version ${made.settings.hooks.indexOf(hook) + 1}` : versionName(state.data.creative.plan, hook));
}

/** The first video that waits and can be put beside the ads, or null. `among`: only of these. */
export const toAdd = (among = state.data.launch?.waiting ?? []) => among.find((hook) => state.data.launch.add?.[hook]) ?? null;

/**
 * What there is to do about the ads on TikTok, one thing, first match wins. The call on each ad and every amount are the
 * server's (server/decide.mjs `decision`, server/launch.mjs `ads` and `add`); here they are only put in order.
 *   'launch'  the numbers are of an earlier launch: the one on file was never turned on
 *   'broke'   the ad account has no money
 *   'count'   nobody counts what these ads bring
 *   'off'     ads that cost too much for what they bring (`off`), with what that `saves`
 *   'more'    the best ad is off, over or ends soon (`more`: { hook, kind, offer })
 *   'again'   the same, but its campaign looks for another thing than what they want now: it goes into a new one (`again`)
 *   'add'     a video that is made waits (`add`)
 *   'finish'  a scene is filmed and is no ad yet, and only its free finish is missing (`finish`)
 *   'some'    TikTok counts what the others bring, and nobody what an ad that runs does (`uncounted`): it is not judged
 *   'none'    nothing to change
 * And what goes with any of them: what one costs in the `others`, when it is more than in the best; what they said they
 * would pay for one, when the best costs more (`dear`), and whether that one is off or over by now (`past`), because it is
 * not offered again; the ads TikTok `refused`, the ones that are `on`, and the next one that will be settled (`wait`).
 */
export function adsCall() {
  const { launch, results: box } = state.data;
  const { results, decision } = box;
  const made = launch.launch;
  if (!results) return null;
  const rowOf = (hook) => results.rows.find((row) => row.hook === hook) ?? null;
  const mine = made?.id === results.launch_id;
  const best = rowOf(decision?.best);
  const off = mine ? (decision?.off ?? []).map(rowOf).filter(Boolean) : [];
  const kind = isOn(decision?.more) ? 'more' : 'on';
  // More days would bring more of what these ads look for, and that is not what they want any more.
  const other = mine && wantsOther();
  const offer = mine && !other && decision?.more ? adNow(decision.more)?.[kind] : null;
  const more = offer ? { hook: decision.more, kind, offer } : null;
  const add = mine ? toAdd() : null;
  const finish = (mine && isFilms() && dueVersions().find((hook) => isFilmed(hook.id) && !made.ads[hook.id])?.id) || null;
  const on = mine ? Object.keys(made.ads).filter(isOn) : [];
  const again = other && !on.length && canRunAgain(decision?.more) ? decision.more : null;
  const refused = mine ? Object.keys(made.ads).filter((hook) => adNow(hook)?.standing === 'rejected') : [];
  const rest = results.rows.filter((row) => row !== best);
  const paid = rest.reduce((sum, row) => sum + row.spend, 0) / rest.reduce((sum, row) => sum + (row.signups ?? 0), 0);
  const others = best && Number.isFinite(paid) && paid > best.cost_per_signup ? paid : null;
  const dear = (mine && best && decision.dear) || null;
  const uncounted = results.rows.filter((row) => row.signups === null && row.spend > 0 && on.includes(row.hook));
  const wait = Object.entries(decision?.rows ?? {})
    .filter(([, row]) => row.say === 'wait' && row.until)
    .map(([hook, row]) => ({ row: rowOf(hook), until: row.until }))
    .filter((item) => item.row)
    // The one that is settled first.
    .sort((a, b) => a.until - a.row.spend - (b.until - b.row.spend))[0] ?? null;
  const is = [
    ['launch', made && !mine && !made.live_since],
    ['broke', mine && Object.keys(made.ads).some((hook) => adNow(hook)?.standing === 'broke')],
    ['count', mine && results.totals.spend > 0 && results.rows.every((row) => row.signups === null)],
    ['off', off.length],
    ['more', more],
    ['again', again],
    ['add', add],
    ['finish', finish],
    ['some', uncounted.length],
    ['none', true],
  ].find(([, yes]) => yes)[0];
  return { is, best, others, dear, past: Boolean(dear) && !on.includes(best.hook), off, saves: decision?.saves ?? 0, more, again, add, finish, on, refused, wait, uncounted };
}
/** Whether what they want now is another thing than what the ads on file look for, and TikTok can look for it. */
const wantsOther = () => wanted().chosen && wanted().kind !== counted().kind && (wanted().kind === 'signup' || Boolean(wanted().checked?.heard));

/** What is asked about ads that run and nobody counts what they bring, while that of the others is counted. */
export const howMany = (rows) => `How many ${counted().many} ${rows.length === 1 ? 'does' : 'do'} ${listNames(rows.map((row) => row.label))} bring?`;

/** What an ad brought back, when it is money: a sentence that goes after another. */
const backOf = (row, currency) => (counted().money && row.value > 0 ? ` ${row.signups === 1 ? 'It' : 'They'} brought back ${money(row.value, currency, true)}.` : '');
/** What the best ad brings, in a sentence, and in another what that was worth. One that costs more than they would pay for one says so, and that it was the best when it no longer runs. */
export const eachOf = ({ best, dear, past }, currency) => `${past ? `${best.label} was the best: ` : ''}${broughtBy(best.signups)} at ${money(best.cost_per_signup, currency)} each${dear ? `, more than the ${money(dear, currency, true)} you would pay` : ''}.${backOf(best, currency)}`;
/** The same of a best ad that runs and costs more than they would pay: what one costs and what they said, for a title, and what is theirs to decide. */
export const dearOf = ({ best, dear }, currency) => ({
  cost: best.signups === 1 ? `One ${counted().one} so far, for ${money(best.cost_per_signup, currency)}` : `Each ${counted().one} costs ${money(best.cost_per_signup, currency)}`,
  said: `You would pay ${money(dear, currency, true)} at most`,
  line: `${best.label} is your best ad: ${broughtBy(best.signups)}.${backOf(best, currency)} It stays on until you turn it off.`,
});
/** Why nothing is said yet of the ad that will be settled first, and at what amount it is. The same words on every page. */
export const tooEarly = ({ row, until }, currency) => `${row.label}: too early, I decide at ${money(Math.ceil(until), currency, true)} spent.`;

/** A scene that is filmed and only lacks its finish. On another page the line has no title: there it says which one as well. */
function finishNext(hook) {
  if (cloud()) return finishWaits([{ id: hook }]);
  const title = `${adName(hook)} is filmed`;
  const line = 'Finishing it is free.';
  return { ...nextOn('create'), title, line, strip: { line: `${title}. ${line}` }, button: { label: 'Finish the video…', run: toMake } };
}

/**
 * (9) for a plan of filmed scenes: they are written and sketched, and none is filmed. One is enough to test, so the
 * price said is of the one Create has ticked; it is approved there, never from here.
 */
function filmsAction(due, { halted = false } = {}) {
  const { creative, connections } = state.data;
  if (!due.length) return { ...nextOn('create'), title: 'Every scene is left out', line: 'Put one back, or ask for another.', button: { label: 'Choose a scene…', run: toMake } };
  const first = tickedScenes(toFilm(due))[0] ?? due[0];
  const free = isFilmed(first.id);
  const title = free ? 'Your scene is filmed' : due.length > 1 ? 'Your scenes are written' : 'Your scene is written';
  if (!isDrawn(first.id)) return { ...nextOn('create'), title, line: `${versionName(creative.plan, first.id)} has no sketch yet. ${theAgent()} draws it for free.`, button: { label: 'See it', run: toMake } };
  if (!free && !connections.fal.connected) {
    if (connections.fal.expired) return { ...nextOn('create'), title, line: connections.fal.retry ? 'fal could not renew your sign-in just now. Try again in a minute, or sign in again.' : 'Your fal sign-in has expired. Sign in again to film.', button: { label: 'Sign in to fal again', run: () => signIn('fal'), busy: 'oauth:fal' }, needs: 'fal' };
    const line = 'fal films them. You pay fal.';
    return { ...nextOn('create'), title, line, button: { label: 'Connect fal', run: () => signIn('fal'), busy: 'oauth:fal' }, needs: 'fal', ...(cloud() ? { strip: { line: `${title}. ${line}` } } : {}) };
  }
  if (halted) return { ...nextOn('create'), title, line: `You stopped it. ${keptText('make-creatives')}`, button: { label: cloud() ? 'Film it…' : 'Finish the video…', run: toMake } };
  if (free) return finishNext(first.id);
  const cost = creative.films?.[first.id]?.usd;
  return {
    ...nextOn('create'),
    title,
    line: `Watch the free sketches. Filming one costs ${Number.isFinite(cost) ? price(cost) : 'a few dollars'}.`,
    button: { label: 'Watch and film one…', run: toMake },
  };
}

/** A step of Improve told on another page: the line there has no title, so it says what to do as well. */
const improveNext = (title, line, label, more = {}) => ({ ...nextOn('improve'), title, line, strip: { line: `${title}${title.endsWith('?') ? '' : '.'} ${line}` }, button: { label, run: () => go('improve') }, ...more });

/** Whether an agent runs the ads by itself now, inside a budget they approved (server/agency.mjs). */
export const isRun = () => Boolean(state.data?.agency?.budget?.open);
/** What to say to an agent for it to come and run the ads. */
export const RUN_SENTENCE = 'Run my ads';
/** How that goes, in one line: null when nobody runs them. What waits for a yes is on top of every page. */
function agencyNext() {
  if (!isRun()) return null;
  const { budget, last } = state.data.agency;
  const cash = (value) => money(value, budget.currency, true);
  const spent = `${cash(budget.spent)} of ${cash(budget.total)} spent.`;
  const title = last ? `${brain()} runs your ads` : `${brain()} can run your ads now`;
  const start = calledFor() === 'called' ? 'It was called, and takes a minute or two to come.' : `Tell it “${RUN_SENTENCE}”.`;
  const line = last ? `${spent} It last looked on ${fmtDay(last.ended_at ?? last.at)}, ${fmtTime(last.ended_at ?? last.at)}.` : start;
  return { ...at('improve'), tone: last ? 'live' : 'next', kicker: last ? 'Live' : 'Next', needs: null, title, line, strip: { line: `${title}. ${line}` }, button: { label: last ? 'See what it did' : 'See how', run: () => go('improve'), outline: Boolean(last) }, links: [] };
}

/**
 * What cannot wait for the next ad to be planned or filmed: ads that run and cost too much for what they bring, the best
 * one off, over or about to end, or an account with no money. Null when the ads can be left alone.
 */
function adsFirst() {
  const made = state.data.launch.launch;
  const call = made?.live_since ? adsCall() : null;
  return (call && adsFirstOf(call, made)) ?? thereFirst();
}

/** The same of the ads on the other networks, by the numbers of each. */
function thereFirst() {
  for (const net of Object.values(state.data.networks ?? {})) {
    if (!net.launch?.live_since || !net.results) continue;
    const ids = Object.keys(net.ads ?? {});
    if (ids.some((id) => net.ads[id].standing === 'broke')) return improveNext(`Your ${net.name} ad account has no money`, `${net.name} shows no ad until you add some.`, 'See your ads');
    const off = net.decision?.off ?? [];
    if (off.length) return improveNext(`Turn off ${listNames(off.map(adName))}`, `${off.length === 1 ? 'It costs' : 'They cost'} too much for what ${off.length === 1 ? 'it brings' : 'they bring'}.`, 'See why');
    const { more } = net.decision ?? {};
    if (more && isOn(more) && net.ads[more].more) return improveNext(`Give ${adName(more)} more days`, `It is your best ad on ${net.name}, and it ends soon.`, 'See the price…');
  }
  return null;
}

function adsFirstOf(call, made) {
  const currency = made.account?.currency ?? '';
  if (call.is === 'broke') return improveNext('Your ad account has no money', 'TikTok shows no ad until you add some.', 'See your ads');
  if (call.is === 'off') return improveNext(`Turn off ${listNames(call.off.map((row) => row.label))}`, `${call.off.length === 1 ? 'It costs too much for what it brings.' : 'They cost too much for what they bring.'}${call.saves > 0 ? ` Saves about ${money(Math.round(call.saves), currency, true)}.` : ''}`, 'See why');
  if (call.is === 'again') return improveNext(`Run ${adName(call.again)} again, for ${wanted().many}`, `It is your best ad. ${eachOf(call, currency)}`, 'See how');
  if (call.is !== 'more') return null;
  const name = adName(call.more.hook);
  if (call.more.kind === 'more') return improveNext(`Give ${name} more days`, 'It is your best ad, and it ends soon.', 'See the price…');
  return improveNext(`Turn ${name} on again`, `It is your best ad. ${eachOf(call, currency)}`, 'See the price…');
}

/** (4) to (12): where the work itself stands, from the first research to the review. */
function stepAction() {
  const { workspace, creative, launch, results: box, connections, runs } = state.data;
  const { business, competitors, patterns } = workspace;

  // (4) Nothing researched: the website is the one thing to give.
  if (!business) {
    return { ...nextOn('business'), title: 'What do you sell?', form: 'website', fine: `${about('research-business')} Nothing is published or spent.`, button: { label: 'Research my business', run: () => startTask('research-business'), busy: 'run:research-business' } };
  }
  // (5) No competitor found yet.
  if (!competitors.length) {
    return { ...nextOn('competitors'), title: 'Who are your competitors?', line: about('research-competitors'), button: { label: 'Find competitors', run: () => startTask('research-competitors'), busy: 'run:research-competitors' } };
  }
  // (6) Found, none chosen: choosing is done on their page.
  const chosen = competitors.filter((item) => item.status === 'confirmed');
  if (!chosen.length) {
    return { ...nextOn('competitors'), title: 'Whose ads to study?', line: `${competitors.length} found. Pick at least one.`, button: { label: 'Choose competitors', run: () => go('competitors') } };
  }
  // (7) No winning ads yet (or a search that left nothing to build an ad on).
  const ideas = adIdeas();
  // On the web what is written, filmed or made waits for no ad of theirs, nor does the first scene once they were looked for.
  const without = creative.plan ? null : withoutAds();
  const theirs = patterns?.patterns.length && (cloud() || ideas.length);
  if (!theirs && !(cloud() && creative.plan) && (!without || without === 'failed')) {
    const canBrowse = Boolean(connections.engines.find((item) => item.id === connections.engine)?.browser);
    const names = listNames(chosen.map((item) => item.name));
    return {
      ...nextOn('ads'),
      title: 'What ads work for them?',
      line: `${names}. ${about('research-ads')}`,
      // The engine can open the ad libraries in the reader's Chrome: ticked unless they untick it (useChrome).
      chrome: canBrowse,
      button: { label: 'Find winning ads', run: () => startTask('research-ads', cloud() ? {} : { browser: canBrowse && useChrome() }), busy: 'run:research-ads' },
      // From another page the search starts only when there is no Chrome choice to make first.
      strip: { line: `${names}.`, ...(canBrowse ? { button: { label: 'Find winning ads', run: () => go('ads') } } : {}) },
    };
  }

  const plan = creative.plan;
  const videos = creative.videos ?? [];
  const current = videosOfSteps();
  // The versions still to make: the ones in the test that have no video of their own yet.
  const due = dueVersions();
  const count = due.length;
  const made = launchNow();
  // The later of the two kinds of run that belong to step 4: a production that did not end well is still to finish.
  const latest = runs.find((run) => run.task === 'plan-creatives' || run.task === 'make-creatives');
  // Of filmed scenes most stay unfilmed on purpose: a make that stopped is unfinished only while one it was asked for is.
  const films = isFilms(plan);
  const asked = creative.production?.hooks ?? [];
  const halted = latest?.task === 'make-creatives' && ['failed', 'cancelled'].includes(latest.status) && (!films || !asked.length || due.some((hook) => asked.includes(hook.id)));
  // One video made is enough to test (the sidebar marks Create done): the rest are the owner's choice, not a next step,
  // unless a production they paid for stopped halfway.
  const unfinished = Boolean(plan && count && !made && (!current.length || halted));

  // With a budget of theirs their agent looks after the ads and makes the next ones: the page only says how it goes.
  const own = agencyNext();
  if (own) return own;
  // Ads that spend are looked after before the next one is made.
  const first = adsFirst();
  if (first) return first;
  // On the web a filmed scene waits for the agent: what is paid for comes before anything new.
  const left = toFinish(due);
  if (left.length) return finishWaits(left);
  const coming = comingFilms(due);
  if (coming.length) return filmsCome(coming);

  // An ad that goes again is no video of the plan: it is finished and turned on before the next one is made.
  const again = Boolean(made?.again?.length && !made.live_since);
  if (!again && (!plan || !current.length || unfinished)) {
    if (!cloud() && !creative.tools?.ok) return ffmpegAction();
    // (8) Nothing planned: the ad to follow is the one picked, else the strongest behind the first idea.
    if (!plan) {
      // Nothing picked: the brain chooses what each scene is built like, so no ad is named here.
      if (!state.forms.plan_model) {
        return {
          ...nextOn('create'),
          title: videos.length ? 'Your next ad' : 'Your first ad',
          line: without ? WITHOUT_ADS[without] : `${brain()} writes three little scenes and sketches them for free.`,
          button: { label: 'Make my ad', run: () => go('create') },
          links: [{ label: without ? 'Look for their ads again' : 'Pick an ad to follow', run: () => go('ads') }],
        };
      }
      const followed = followedAd()?.ad ?? null;
      const idea = (state.forms.plan_test && ideas.find((item) => item.pattern_id === state.forms.plan_test)) || ideas[0];
      const days = followed && Number.isFinite(followed.days_running) ? (followed.still_active === false ? `ran ${plural(followed.days_running, 'day')}` : `${plural(followed.days_running, 'day')} running`) : null;
      return {
        ...nextOn('create'),
        title: videos.length ? 'Your next ad' : 'Your first ad',
        line: followed ? `Like ${competitorName(followed)}'s ad${days ? `: ${days}` : ''}.` : `${plural(ideas.length, 'idea')} from the research.`,
        button: { label: 'Make this ad', run: () => follow(followed?.id ?? null, idea?.pattern_id ?? null) },
        links: [{ label: 'Pick another ad', run: () => go('ads') }],
      };
    }
    // (9) Planned, videos not made. The amount is approved on Create, never from here.
    const problems = creative.problems ?? [];
    if (problems.length) {
      return { ...nextOn('create'), title: 'This plan cannot be made', line: problems[0], list: problems.slice(0, 3), button: { label: 'Plan it again', run: () => startTask('plan-creatives', planOptions()), busy: 'run:plan-creatives' } };
    }
    if (films) return filmsAction(due, { halted: halted && latest.status === 'cancelled' });
    const free = nothingToPay(creative.estimate);
    // With some versions made, what is left is the rest of them.
    const title = current.length ? `${plural(count, 'version')} left to make` : 'Your ad is planned';
    if (!free && !connections.fal.connected) {
      // A sign-in that expired is said before the make, not after it fails (notes I10 3).
      if (connections.fal.expired) return { ...nextOn('create'), title, line: connections.fal.retry ? 'fal could not renew your sign-in just now. Try again in a minute, or sign in again.' : 'Your fal sign-in has expired. Sign in again to make the videos.', button: { label: 'Sign in to fal again', run: () => signIn('fal'), busy: 'oauth:fal' }, needs: 'fal' };
      return { ...nextOn('create'), title, line: 'fal makes the videos. You pay fal.', button: { label: 'Connect fal', run: () => signIn('fal'), busy: 'oauth:fal' }, needs: 'fal' };
    }
    if (halted && latest.status === 'cancelled') {
      return { ...nextOn('create'), title, line: `You stopped it. ${keptText('make-creatives')}`, button: { label: 'Finish the videos…', run: toMake } };
    }
    return { ...nextOn('create'), title, line: `${plural(count, 'video')} · ${free ? 'nothing to pay' : `about ${price(creative.estimate.usd)} on fal`}.`, button: { label: 'Make the videos…', run: toMake } };
  }

  // (10) Videos made, no ads yet. Publishing is asked on Launch, never from here.
  const ads = Object.keys(made?.ads ?? {}).length;
  const hasAds = Boolean(ads && ['paused', 'live'].includes(made.status));
  const needsUp = connections.upload_post.connected ? null : 'upload-post';
  if (!hasAds) {
    if (made && ['failed', 'preparing'].includes(made.status)) {
      const stopped = runs.find((run) => run.task === 'launch-ads')?.status === 'cancelled';
      return { ...nextOn('launch'), title: 'Your videos are ready', line: `${stopped ? 'You stopped the launch.' : 'The launch stopped halfway.'} ${keptText('launch-ads')}`, button: { label: 'Continue the launch…', run: () => go('launch') }, needs: needsUp };
    }
    // The scenes not filmed yet are nobody's next step.
    const more = count && !made && !films ? [{ label: `Make the other ${count} first`, run: toMake }] : [];
    // The second opinion would not launch these yet: the next thing is its round of changes, and launching stays a link.
    const round = !made && hasBrain() ? roundFirst() : null;
    const lacks = !made && hasBrain() ? needsRecording() : null;
    if (lacks && !lacks.unused) {
      const can = canRecord();
      return { ...nextOn('create'), title: 'Your ad needs a recording', line: `The best video gets ${lacks.score} of 10 for what it shows of your product. More rounds will not fix that${can ? `: ${brain()} can record it for you.` : '.'}`, button: { label: can ? 'See what to record' : 'Add a recording', run: () => go('create') }, links: [{ label: 'Launch them as they are', run: () => go('launch') }] };
    }
    if (round && films) {
      return { ...nextOn('create'), title: 'Put one thing right first', line: `${brain()} saw something in ${versionName(plan, round.best.hook)} that a viewer would notice.`, button: { label: 'See it', run: () => go('create') }, links: [{ label: current.length === 1 ? 'Launch it as it is' : 'Launch them as they are', run: () => go('launch') }] };
    }
    if (round) {
      return { ...nextOn('create'), title: 'One more round first', line: `The best video gets ${round.score} of 10. ${brain()} has changes ready, free to try.`, button: { label: 'See the changes', run: () => go('create') }, links: [{ label: 'Launch them as they are', run: () => go('launch') }] };
    }
    // The code is on the owner's site: they are asked for nothing until TikTok hears it, and may look, or go on without it.
    if (!made && !needsUp && notHeardYet()) return { ...nextOn('launch'), title: `Waiting for TikTok to hear a ${wanted().one}`, line: 'Then your ads can look for more of them.', strip: { line: `TikTok has not heard a ${wanted().one} from your site yet.` }, button: { label: 'See it', run: () => go('launch') }, links: more };
    return { ...nextOn('launch'), title: films && current.length === 1 ? 'Your video is ready' : 'Your videos are ready', line: `${plural(current.length, 'video')} to launch on TikTok.`, button: { label: 'Set up the launch', run: () => go('launch') }, links: more, needs: needsUp };
  }

  // (11) Ads set up, paused, never on. Spending is asked on Launch, never from here.
  const currency = made.account?.currency ?? '';
  const ceiling = ceilingOf(made);
  if (made.status === 'paused' && !made.live_since) {
    // Ones that came from a computer are not turned on from here (server/launch.mjs notFromHere).
    if (made.brought) return { ...nextOn('launch'), title: 'Your ads are here, paused', line: 'They came from a computer. Run them again from here, in a new campaign.', button: { label: 'See them', run: () => go('launch') } };
    return { ...nextOn('launch'), title: 'Your ads are ready', line: `${plural(ads, 'ad')}, paused. Up to ${money(ceiling, currency, true)}.`, button: { label: 'Turn the ads on…', run: () => go('launch') } };
  }

  // (12) The ads are on, or were: results, verdict and review.
  const { results, review } = box;
  const live = isLive(made);
  const toResults = () => go('improve');
  const pause = { label: 'Pause the ads', run: () => pauseAds(), busy: 'launch:pause' };
  if (live && results?.launch_id !== made.id) {
    const end = lastDay(made) ? ` · ends ${lastDay(made)}` : '';
    // On the other pages this is simply the next step: the highlighter there says 'Next', and the line says why to go.
    return { ...at('improve'), tone: 'live', kicker: 'Live', needs: null, title: 'Your ads are live', line: `${plural(ads, 'ad')} · up to ${money(ceiling, currency, true)}${end}`, button: { label: 'See results', run: toResults }, links: [pause], strip: { tone: 'next', line: 'See which ad is winning.' } };
  }
  // What Improve says at its top, in the same order. Money is asked for there, never from here.
  const call = adsCall();
  const { best } = call ?? {};
  if (call?.is === 'count') return improveNext(`Which ad brings ${counted().many}?`, 'TikTok does not count them for these ads. Type yours.', `Add your ${counted().many}`);
  if (call?.is === 'finish') return finishNext(call.finish);
  if (call?.is === 'add') return improveNext(`${adName(call.add)} is ready`, `Add it to your ads: ${money(launch.add[call.add].amount, currency, true)} at most.`, 'Add it…', { add: call.add });
  if (call?.is === 'some') return improveNext(howMany(call.uncounted), `TikTok does not count them for ${call.uncounted.length === 1 ? 'it' : 'them'}. Type yours.`, `Add your ${counted().many}`);

  const fresh = review && !box.review_stale ? review : null;
  if (fresh && fresh.next?.kind !== 'more_time') {
    const title = { new_footage: 'Record this first', next_pattern: 'Try another ad', new_scenes: 'Film new scenes' }[fresh.next?.kind] ?? 'Try new openings';
    // Written by the engine, so it is cut to one line where it is drawn.
    return { ...at('improve'), tone: 'next', kicker: 'Next', title, line: firstSentence(fresh.headline), clamp: true, button: { label: 'Plan the next ad', run: () => follow(null, fresh.next?.pattern_id ?? null) }, links: [], needs: null, review: fresh };
  }
  if (live && call.dear && !call.past) {
    const { cost, said } = dearOf(call, currency);
    return { ...at('improve'), tone: 'live', kicker: 'Live', needs: null, title: cost, line: `${said}. ${best.label} is your best ad.`, button: { label: 'Open results', run: toResults, outline: true }, links: [pause], strip: { line: `${cost}. ${said}.` } };
  }
  if (live && call.on.length) {
    const wait = call.wait ? tooEarly(call.wait, currency) : null;
    const shown = results.totals.impressions > 0;
    return { ...at('improve'), tone: 'live', kicker: 'Live', needs: null, title: best && !call.past ? `${best.label} is your best ad` : shown && !best ? `No ${counted().many} yet` : 'Your ads are live', line: wait ?? (best ? eachOf(call, currency) : shown ? 'Nothing to change yet.' : 'TikTok has not shown them yet.'), button: { label: 'Open results', run: toResults, outline: true }, links: [pause] };
  }
  const over = isOver(made);
  if (!over && call && call.refused.length === ads) return improveNext(`TikTok did not accept your ${ads === 1 ? 'ad' : 'ads'}`, 'Nothing is being spent.', 'See why');
  return { ...nextOn('improve'), title: over ? 'Your ads are over' : 'Your ads are paused', line: 'Nothing is being spent.', button: { label: 'See results', run: toResults }, links: over || made.brought ? [] : [{ label: 'Turn on again…', run: () => go('launch') }] };
}

/**
 * The one thing to do now, for the whole panel: the card on Home, the card or the strip under the
 * title of every step page, the single 'Next' in the rail, the tag on Connections and the tab title.
 * First match wins: (1) a run is working; (2) the latest run failed (one the reader stopped is not a
 * failure, and a review or a second opinion comes after what the ads need); (3) no engine; (4) no
 * business; (5) no competitors; (6) none chosen; (7) no winning ads; (8) no plan; (9) a plan without its
 * videos; (10) videos, no ads; (11) ads never turned on; (12) ads on.
 *
 * In the web version (3) is no agent, and right after it comes what was asked here and nobody has begun (agentFirst).
 *
 * Returns { view, n, tone, kicker, title, short, line, button, links, needs } and, when the state calls
 * for it: `strip` (what differs in the one-line strip), `clock`, `run`, `failed`, `command`, `others`,
 * `fine`, `waiting`, `form`, `chrome`, `list`, `clamp`, `review`, `add` (the video to put beside the ads), `say` (what to tell the
 * agent) and `asked` (what waits for it to begin). A button here never charges, publishes
 * or spends: where money or posts are decided it only opens the step.
 */
export function nextAction() {
  const { active_run: active, runs, connections } = state.data;
  if (active) return runningAction(active);
  const first = cloud() ? agentFirst() : null;
  if (first) return first;
  const latest = runs[0];
  // Nothing waits for a review or a second opinion, both free: one that failed does not come before what the ads need.
  if (latest?.status === 'failed' && TASKS[latest.task] && !nothingLost(latest)) return (['review-results', 'judge-creatives'].includes(latest.task) && adsFirst()) || failedAction(latest);
  const step = stepAction();
  // The card for a missing engine sits where the work it holds up is.
  if (!cloud() && !connections.engine) return engineAction({ view: step.view, n: step.n });
  return step;
}

// ---------------------------------------------------------------- actions

/** What pays or publishes, as it is asked of the owner by somebody who may not say yes: what server/asks.mjs takes. Null for what costs nothing. */
function askedOf(task, extra) {
  if (saysYes()) return null;
  if (task === 'make-creatives') return { what: 'film', hooks: extra.hooks ?? tickedScenes().map((hook) => hook.id ?? hook) };
  if (task === 'add-ad') return { what: 'add_ad', hook: extra.add.hook, days: extra.add.days, daily: extra.add.daily };
  if (task === 'put-ad') return { what: 'add_ad', network: extra.put.network, hook: extra.put.hook, days: extra.put.days, daily: extra.put.daily, ...extra.put.given };
  if (task === 'launch-ads') return { what: 'publish', launch: { scenes: extra.launch.hooks, profile: extra.launch.profile, days: extra.launch.days, daily_budget: extra.launch.daily_budget, landing_url: extra.launch.landing_url, ad_text: extra.launch.ad_text, countries: extra.launch.countries, public_posts: extra.launch.mode === 'post', goal: extra.launch.goal === 'signups' ? 'results' : 'clicks' } };
  return null;
}
/** Asks the owner for a yes. It waits on their dashboard for a day; what turns out to cost nothing is done at once. */
export const askOwner = (key, spec) =>
  act(key, async () => {
    const { ask, text } = await api('POST', '/api/asks', spec);
    state.forms.ad_ask = null;
    state.forms.launch_confirm = null;
    await refresh();
    toast(ask ? `Asked. It waits for the yes of ${cloud().email}.` : (text ?? 'Done.'));
    schedulePoll();
    window.scrollTo(0, 0);
  });

export function startTask(task, extra = {}) {
  const spec = askedOf(task, extra);
  if (spec) return askOwner(`run:${task}`, spec);
  return act(`run:${task}`, async () => {
    if (task === 'research-business') {
      const { url, market, language, notes } = state.forms;
      await api('PUT', '/api/workspace/inputs', { url, market, language, notes });
      state.open.delete('inputs');
    }
    const { run, request, begun } = await api('POST', '/api/runs', { task, ...extra }).catch(async (error) => {
      // Refused, what it was about may be another thing by now: the page shows that before the reason is said.
      await refresh().catch(() => {});
      throw error;
    });
    // OpenAdStudio does this one itself, and begins in a moment.
    if (begun) {
      await refresh();
      return refreshSoon(1500);
    }
    // On the web nothing starts by itself: it is left for the agent, and the page says what to tell it.
    if (request) {
      state.data.requests = [request];
      state.forms.linking = false;
      await refresh();
      // These pages do not say what waits: the one of what was asked for does.
      if (['activity', 'connections', 'yes'].includes(state.view)) go(TASKS[task].view);
      window.scrollTo(0, 0);
      return;
    }
    state.runs.set(run.id, { meta: run, events: [] });
    state.viewRun = run.id;
    await refresh();
    // The reader stays on the page the run was started from: that page says it is running.
    schedulePoll();
    window.scrollTo(0, 0);
  });
}

export const cancelRun = (id) => act('cancel', () => api('POST', `/api/runs/${id}/cancel`));

/**
 * Adds the user's own files to the footage, one after another. `then` gets the names they were kept under (cleaned by
 * the server), so the page can pick the one just added.
 */
export const uploadFootage = (files, then = null) =>
  act('footage', async () => {
    const saved = [];
    for (const file of files) {
      state.forms.uploading = file.name;
      render();
      const answer = await api('PUT', `/api/footage/${encodeURIComponent(file.name)}`, file);
      state.data.creative = answer.creative;
      saved.push(answer.saved ?? file.name);
    }
    then?.(saved);
    toast(saved.length === 1 ? `${saved[0]} added.` : `${saved.length} files added.`);
  });

// A competitor's ad itself (server/theirs.mjs): the file the owner adds, the one OpenAdStudio gets from Meta's library, or none.
const theirVideo = (id, method, body, done) =>
  act(`their:${id}`, async () => {
    state.data.workspace = (await api(method, `/api/ads/${encodeURIComponent(id)}/video`, body)).workspace;
    toast(done);
  });
export const addTheirVideo = (id, file) => theirVideo(id, 'PUT', file, 'Their video is on file.');
export const fetchTheirVideo = (id) => theirVideo(id, 'POST', undefined, 'Their video is on file.');
export const removeTheirVideo = (id) => theirVideo(id, 'DELETE', undefined, 'Their video was removed.');

export const removeFootage = (name) =>
  act(`footage:${name}`, async () => {
    state.data.creative = (await api('DELETE', `/api/footage/${encodeURIComponent(name)}`)).creative;
  });

/**
 * The owner's change to the plan: an opening rewritten, a version left out, another voice (see editPlan
 * on the server). Nothing is generated: the page then says what is left to make and what it costs.
 * Resolves to true when the change was taken.
 */
export async function changePlan(patch, done = null) {
  let ok = false;
  await act('plan', async () => {
    state.data.creative = (await api('PATCH', '/api/plan', patch)).creative;
    ok = true;
    if (done) toast(done);
  });
  return ok;
}

/** The owner's own photograph as the presenter. */
export const usePhoto = (file) =>
  act('plan:photo', async () => {
    state.data.creative = (await api('PUT', '/api/plan/presenter-photo', file)).creative;
    toast('Your photo is the presenter now.');
  });

/** A clip of the owner talking to the camera as the presenter. Reading and cutting it takes a moment. */
export const useClip = (file) =>
  act('plan:photo', async () => {
    state.forms.presenter_how = null;
    state.data.creative = (await api('PUT', '/api/plan/presenter-clip', file)).creative;
    toast('Your clip is the presenter now.');
  });

/** Has the opening said in the voice chosen (under a cent on fal when it was never made); resolves to the address to play. */
export async function voiceSample() {
  let url = null;
  await act('plan:sample', async () => {
    const { voice } = state.data.creative.plan;
    const { key, creative } = await api('POST', '/api/plan/voice-sample', { voice: voice.engine === 'local' ? 'local' : voice.own ? 'own' : voice.name });
    state.data.creative = creative;
    url = `/creative/piece/voice-${key}`;
  });
  return url;
}

/** Installs the owner's voice on this Mac (several GB, on their click only); the page follows the download. */
export const installVoice = () =>
  act('voice:install', async () => {
    const status = await api('POST', '/api/local-voice');
    if (state.data.creative) state.data.creative.local_voice = { ...state.data.creative.local_voice, ...status };
    refreshSoon(1500);
  });

/** The owner's voice, copied on this Mac from a few seconds of their clip (`{ from: 'clip' }`) or a recording of theirs. */
export const useVoiceSample = (source) =>
  act('plan:voice-sample', async () => {
    state.data.creative = (await api('POST', '/api/plan/local-voice', source)).creative;
    state.forms.voice_pick = false;
    toast('Your voice is copied. Every line is said in it, on this Mac, for free.');
  });

/** A recording of the owner's voice added here (sound or video, kept apart from their recordings for the ad). */
export const uploadVoiceSample = (file) =>
  file &&
  act('plan:voice-sample', async () => {
    state.data.creative = (await api('PUT', '/api/plan/voice-sample-file', file)).creative;
    state.forms.voice_pick = false;
    toast('Your voice is copied. Every line is said in it, on this Mac, for free.');
  });

/** Shows one of OpenAdStudio's folders in the computer's file manager. */
export const openFolder = (which) => act(`folder:${which}`, () => api('POST', `/api/folders/${which}`));

/**
 * Starts the production with the amount the user has just approved. `extra.hooks` names the versions to
 * make; `extra.piece: 'still'` makes the presenter's photograph alone.
 */
export const makeVideos = (capUsd, extra = {}) => startTask('make-creatives', { cap_usd: capUsd, ...extra, ...scriptsHere(extra.hooks ?? []) });

/**
 * Has free drafts cut (every version that needs one, or `hooks`). `auto` is the page asking by itself once a plan is on
 * file: the server then starts nothing when nothing is due or something runs, and says no more about it.
 */
export function cutDrafts(hooks = null, { auto = false } = {}) {
  return act(auto ? 'drafts:auto' : 'drafts', async () => {
    const answer = await api('POST', '/api/drafts', { ...(hooks ? { hooks } : {}), ...(auto ? { auto: true } : {}) });
    state.data.panel = answer.panel;
    if (answer.started) refreshSoon(1500);
  });
}

/** Has one made version watched and heard by a model on fal, with the amount just approved. */
export function watchVideo(hook, capUsd) {
  return act(`watch:${hook}`, async () => {
    const answer = await api('POST', '/api/watch', { hook, cap_usd: capUsd });
    state.data.watch = answer.watch;
    toast(answer.spent_usd > 0 ? `Watched and heard for ${usd(answer.spent_usd)}.` : 'Watched and heard.');
  });
}

/**
 * A message to Claude in the chat beside the videos, or a quick reaction to one version (`reaction`: like or not).
 * `opinion`: the message is the second opinion's own changes, agreed to with one click, and not the owner's words.
 */
export function sendChat({ message = null, hook = null, reaction = null, opinion = false } = {}) {
  let sent = false;
  // As startTask, without taking the reader to the top: the answer comes where they are writing.
  return act('run:revise-creatives', async () => {
    const { run, request } = await api('POST', '/api/runs', { task: 'revise-creatives', ...(reaction ? { reaction: { hook, kind: reaction } } : { message, ...(hook ? { hook } : {}), ...(opinion ? { opinion: true } : {}) }) });
    sent = true;
    if (request) {
      state.data.requests = [request];
      await refresh();
      // Nobody has answered yet: what to tell the agent is said at the top of the page.
      window.scrollTo(0, 0);
      return;
    }
    state.runs.set(run.id, { meta: run, events: [] });
    state.viewRun = run.id;
    await refresh();
    schedulePoll();
  }).then(() => sent);
}

/**
 * The second opinion, asked by the page itself once every video is made: free, and quiet (the reader stays where
 * they are). What it finds is offered as changes with one click.
 */
export function judgeQuietly() {
  return act('run:judge-creatives', async () => {
    const { run } = await api('POST', '/api/runs', { task: 'judge-creatives' });
    state.runs.set(run.id, { meta: run, events: [] });
    await refresh();
    schedulePoll();
  });
}

/** Reads the brand's colours, letters and logo from the site again. Free: code reads the page, no brain. */
export const readBrandAgain = () =>
  act('brand', async () => {
    const answer = await api('POST', '/api/brand/read');
    state.data.brand = answer.brand;
    state.data.creative = answer.creative;
    toast('Your brand was read from your site.');
  });

/** The owner's own colour for the brand (`null`: back to the one read from the site). New ads are drawn in it. */
export const pickBrandColour = (color) =>
  act('brand', async () => {
    state.data.brand = (await api('PUT', '/api/brand/color', { color })).brand;
  });

/** The brain's short name, as the pages say it: Claude, or Codex when that is the one connected. On the web, the agent's. */
export function brain() {
  if (!cloud()) return state.data?.connections.engine === 'codex' ? 'Codex' : 'Claude';
  return /claude/i.test(agentName()) ? 'Claude' : theAgent();
}

// ---- step 5: the ads on TikTok

/** Asks Upload-Post what there is to launch with. Once per visit unless `force`. */
export async function loadLaunchOptions(force = false) {
  const box = state.launch;
  if (box.loading || (box.options && !force)) return;
  box.loading = true;
  box.error = null;
  render();
  try {
    keepOptions((await api('GET', `/api/launch/options${force ? '?refresh=1' : ''}`)).options);
  } catch (error) {
    box.error = error.message;
  }
  box.loading = false;
  render();
}

/** Gets the page of TikTok where an ad account is connected; the user opens it from the link that appears. */
export const connectAds = (profile) =>
  act('launch:connect', async () => {
    state.forms.ads_connect_url = (await api('POST', '/api/launch/connect', { profile })).url;
  });

/** Makes a pixel in the ad account, named after the site, and chooses it. Free: it counts nothing until its code is on the site. */
export const createPixel = (name, advertiser) =>
  act('launch:pixel', async () => {
    const made = await api('POST', '/api/launch/pixel', { name, advertiser_id: advertiser });
    keepOptions(made.options);
    state.forms.l_pixel = made.pixel.id;
  });

/**
 * Takes what counts now together with which pixels hear it, so that no draw has one without the other. When the pixels
 * cannot be read the page asks for them itself, and says why it cannot.
 */
async function takeWanted(conversion, { again = false } = {}) {
  const read = state.launch.options ? await api('GET', `/api/launch/options${again ? '?refresh=1' : ''}`).catch(() => null) : null;
  state.data.conversion = conversion;
  if (read) keepOptions(read.options);
}

/** What this business counts, and the most it would pay for one: the answer to the question of Launch. */
export const saveWanted = (kind, most) =>
  act('conversion', async () => {
    await takeWanted((await api('PUT', '/api/conversion', { kind, most })).conversion);
    Object.assign(state.forms, { w_open: false, w_kind: null, w_most: null, l_meanwhile: false });
    window.scrollTo(0, 0);
  });

/** The most they would pay for one, said while the ads run: how much more each may spend goes by it from now on. */
export const saveMost = (most) =>
  act('conversion', async () => {
    await api('PUT', '/api/conversion', { most });
    Object.assign(state.forms, { i_most: false, w_most: null });
    await refresh();
  });

/** Leaves the code of the owner's site for their agent, which has their site at hand. */
export const askForCode = () =>
  act('conversion:ask', async () => {
    const { request } = await api('POST', '/api/requests', { task: 'count-results' });
    state.data.requests = [request];
    state.forms.linking = false;
    await refresh();
    window.scrollTo(0, 0);
  });

/** The owner put the code on their site by hand. `where` is the address of the site: nobody here knows the file. `pixel`: the code of the one it is. */
export const codeIsOn = (where, pixel) =>
  act('conversion:installed', async () => {
    state.data.conversion = (await api('POST', '/api/conversion/installed', { where, how: 'code', server: false, pixel })).conversion;
    window.scrollTo(0, 0);
  });

/** Asks TikTok whether it hears what this business counts. Once it does the launch goes on, with the pixel it heard it through. */
export const checkHeard = () =>
  act('conversion:check', async () => {
    const { conversion } = await api('POST', '/api/conversion/check');
    const { one, checked } = conversion;
    // One their agent made may not be among the pixels this page read.
    if (checked?.heard) await takeWanted(conversion, { again: !state.launch.options?.pixels?.some((item) => item.id === checked.pixel_id) });
    else state.data.conversion = conversion;
    toast(checked?.heard ? `TikTok heard a ${one}.` : 'Nothing yet.');
  });

/** Makes an audience in the ad account: who did what counts (from the pixel), or people like one of the owner's audiences. Free. */
export const createAudience = (body) =>
  act('launch:audience', async () => {
    const made = await api('POST', '/api/launch/audience', body);
    keepOptions(made.options);
    // One TikTok can use at once is chosen; a new one fills up first and is offered when it is ready.
    if (made.options.audiences?.some((item) => item.ready && item.id === made.audience.id)) state.forms.l_audience = made.audience.id;
    else toast(made.audience.made ? `“${made.audience.name}” is made. TikTok fills it over the next hours.` : `“${made.audience.name}” is already in your ad account.`);
  });

/**
 * What a yes of this page is given to, in the web version: an agent works there while the page is open, and what is in
 * front of the owner may be another thing by the time they press. The server then does nothing and asks to look at it
 * first. A script by the key of its film, a video and its cover by the hash of each file, the ads by the id of their launch.
 */
function scriptsHere(hooks) {
  const films = cloud() ? (state.data.creative?.films ?? {}) : {};
  const keys = Object.fromEntries(hooks.filter((hook) => films[hook]?.key).map((hook) => [hook, films[hook].key]));
  return Object.keys(keys).length ? { scripts: keys } : {};
}
const launchHere = () => (cloud() && state.data.launch.launch?.id ? { launch: state.data.launch.launch.id } : {});
const seenHere = (hooks) => {
  if (!cloud()) return {};
  // An ad that ran is seen, and goes, as it ran: whatever was made of that name since is another video.
  const ran = state.data.launch.ran ?? [];
  const shown = [...state.data.creative.videos.filter((video) => !ran.some((one) => one.hook === video.hook)), ...ran];
  const hashes = (key) => Object.fromEntries(shown.filter((video) => hooks.includes(video.hook) && video[key]).map((video) => [video.hook, video[key]]));
  return { seen: hashes('sha256'), covers: hashes('cover') };
};

/** Publishes the chosen versions and builds the ads around them, paused. The user has just confirmed it, the text of a public post too. */
export const prepareAds = (settings) => {
  state.forms.launch_confirm = null;
  const { caption } = state.data.launch.plan ?? {};
  return startTask('launch-ads', { launch: settings, ...seenHere(settings.hooks ?? []), ...(cloud() && settings.mode === 'post' ? { caption: String(caption ?? '') } : {}) });
};

const launchCall = (key, path, body, done) =>
  act(`launch:${key}`, async () => {
    try {
      state.data.launch = (await api('POST', path, body)).launch;
    } catch (error) {
      // Refused, the ads may not be the ones this page shows any more: that is asked before the reason is said.
      await refresh().catch(() => {});
      throw error;
    }
    state.forms.launch_confirm = null;
    // The call on each ad goes by which ones are on.
    await refresh();
    if (done) toast(done);
  });

/** Lets the ads spend. `approved` is the ceiling the user has just read. */
export const turnOnAds = (approved) => !saysYes() ? askOwner('launch:start', { what: 'turn_on_all' }) : launchCall('start', '/api/launch/start', { approved, ...launchHere() }, 'Ads on.');
export const pauseAds = () => launchCall('pause', '/api/launch/pause', null, 'Ads paused.');
/**
 * Takes the answer about one ad, or some. Refused (its price changed, say), what the page shows is asked again before the
 * reason is said. The question that was open is closed when it was about them: one about another ad is still being read.
 */
const adCall = (key, path, body, done) =>
  act(key, async () => {
    try {
      Object.assign(state.data, await api('POST', path, body));
      toast(done);
    } catch (error) {
      await refresh().catch(() => {});
      throw error;
    } finally {
      if ((body.hooks ?? [body.hook]).includes(state.forms.ad_ask?.hook)) state.forms.ad_ask = null;
    }
  });

/** Turns ads off at once, and nothing else: it only saves money, so nothing is asked. */
export const turnOffAds = (hooks) => adCall(`off:${hooks.join()}`, '/api/launch/ad/off', { hooks }, `${listNames(hooks.map(adName))} ${hooks.length === 1 ? 'is' : 'are'} off.`);
/** Turns one ad on, or gives it more days. `offer` is what the owner has just read: its amount and its end are what is approved. */
export const turnOnAd = ({ hook, days, amount: approved, ends_at }) => !saysYes() ? askOwner(`on:${hook}`, { what: 'turn_on', hook, ...(days ? { days } : {}) }) : adCall(`on:${hook}`, '/api/launch/ad/on', { hook, days, approved, ends_at, ...(netOf(hook) ? { launch: madeOf(hook)?.id } : launchHere()) }, isOn(hook) ? `${adName(hook)} has ${plural(days, 'more day', 'more days')}.` : `${adName(hook)} is on.`);
/** Puts a video that is made beside the ads, with the amount the owner has just approved: a run, which the run bar follows. */
export const addAd = ({ hook, days, daily, amount: approved, text, page }) => {
  state.forms.ad_ask = null;
  return startTask('add-ad', { add: { hook, days, daily, approved, ...(cloud() ? { text, page } : {}), ...launchHere() }, ...seenHere([hook]) });
};

// ---- the other networks (server/elsewhere.mjs)

/** Asks what the ad accounts of the other networks have. Once per visit unless `force`; each says by itself why it did not answer. */
export async function loadNetworks(force = false) {
  const box = state.networks;
  if (box.loading || (box.asked && !force)) return;
  Object.assign(box, { loading: true, asked: true });
  render();
  try {
    const { networks, said } = await api('GET', `/api/networks${force ? '?refresh=1' : ''}`);
    state.data.networks = networks;
    Object.assign(box, { said, ...(force ? { urls: {} } : {}) });
  } catch (error) {
    box.said = Object.fromEntries(Object.keys(state.data.networks ?? {}).map((id) => [id, error.message]));
  }
  box.loading = false;
  render();
}
/** Gets the page where an ad account is connected; it is opened from the link that appears. */
export const connectThere = (network) => act(`connect:${network}`, async () => void (state.networks.urls[network] = (await api('POST', '/api/networks/connect', { network })).url));
const thereCall = (key, path, body, done = null) => act(key, async () => {
  Object.assign(state.data, await api('POST', path, body));
  if (done) toast(done);
});
/** Reads how the ads of a network stand, and their numbers. */
export const readNetwork = (network) => thereCall(`network:${network}`, '/api/networks/refresh', { network });
export const pauseThere = (network) => thereCall(`pause:${network}`, '/api/launch/pause', { network }, 'Ads paused.');
/** Puts a film on another network, with what was read and approved: a run, which the run bar follows. */
export const putThere = ({ network, scene: hook, days, daily, amount: approved, seal, given = {} }) => startTask('put-ad', { put: { network, hook, days, daily, approved, seal, given } });

/** The owner's answer to what an agent asked for (server/asks.mjs). A yes carries the amount that was read. */
export const answerAsk = (ask, approve) =>
  act(`ask:${ask.id}`, async () => {
    try {
      const answer = await api('POST', `/api/asks/${encodeURIComponent(ask.id)}`, approve ? { approve: true, amount: ask.amount, via: 'page' } : { approve: false });
      if (answer?.text) toast(answer.text, approve && !answer.done);
    } finally {
      // Done, refused, or asked again with another amount: the page shows what there is now.
      await refresh().catch(() => {});
      schedulePoll();
    }
  });

export const checkAds = () => launchCall('refresh', '/api/launch/refresh');
/** Puts the ads on TikTok away for a new campaign. `looked`: TikTok could not say how they stand, and they answer that they are off. */
export const resetLaunch = (looked = false) => launchCall('reset', '/api/launch/reset', looked ? { looked } : null);
/** The same of the ads on another network, when it could not say. */
export const putAwayThere = (network) => thereCall(`away:${network}`, '/api/launch/reset', { network, looked: true });
/** Whether an ad can go into a new campaign: its video is on file, as it ran or as the plan has it now. */
export const canRunAgain = (hook) => [...state.data.launch.videos, ...(state.data.launch.ran ?? [])].some((video) => video.hook === hook);
/** The words of the plan a form was filled with: those of another are not its own. */
export const planWords = ({ plan }) => JSON.stringify([plan?.ad_text, plan?.landing_url]);
/**
 * Opens the form of Launch with one ad that ran, alone: its video, and the words and the page it had. What is on TikTok
 * stays there, off; nothing is made until they say so in the form.
 */
export async function runAgain(hook) {
  // Read once more before it is put away: what TikTok says it ran with is what it goes with.
  const there = Object.keys(state.data.launch.launch?.ads ?? {}).length > 0;
  if (there) await checkAds();
  const { launch } = state.data;
  const ran = launch.ran ?? [];
  const one = ran.find((video) => video.hook === hook);
  Object.assign(state.forms, { l_plan: planWords(launch), l_hooks: Object.fromEntries([...launch.videos, ...ran].map((video) => [video.hook, video.hook === hook])), l_own: hook, l_text: one?.text ?? null, l_url: one?.page ?? null, l_leave: null });
  if (there) await resetLaunch();
  go('launch');
}

// ---- step 6: what the ads did

export const readResults = () =>
  act('results:read', async () => {
    Object.assign(state.data, await api('POST', '/api/results/read'));
  });

export const saveSignups = (signups, worth = {}, network = null) =>
  act(`results:signups${network ? `:${network}` : ''}`, async () => {
    if (network) {
      for (const [hook, count] of Object.entries(signups)) {
        Object.assign(state.data, await api('PUT', '/api/results/signups', { hook, count: count === '' ? null : Number(count), ...(hook in worth ? { value: worth[hook] } : {}) }));
        state.forms[`va_${hook}`] = null;
      }
      return toast('Saved.');
    }
    let { results } = await api('PUT', '/api/results/signups', { signups });
    // What they brought back is said of one ad at a time.
    for (const [hook, value] of Object.entries(worth)) {
      ({ results } = await api('PUT', '/api/results/signups', { hook, count: Number(signups[hook]), value }));
      state.forms[`va_${hook}`] = null;
    }
    state.data.results = results;
    toast(`${capital(counted().many)} saved.`);
  });

let soon = null;
/** Asks the server again in a moment: for things that finish on their own, like a file being read. */
export function refreshSoon(ms = 1500, tools = false) {
  if (soon) return;
  soon = setTimeout(async () => {
    soon = null;
    try {
      await refresh({ engines: tools });
    } catch {
      // `state.problem` says what to show
    }
    render();
  }, ms);
}

export function connect(service, key) {
  return act(`connect:${service}`, async () => {
    const data = await api('PUT', `/api/connections/${service}`, { api_key: state.forms[key] ?? '' });
    state.forms[key] = '';
    state.data.connections = data;
    toast('Connected.');
  });
}

export const SERVICE_NAME = { 'upload-post': 'Upload-Post', fal: 'fal' };

// Where the reader was when a sign-in took this tab away. It lives as long as the tab does.
const RETURN_KEY = 'openads-return';

// What was typed when the web version signed this person out, kept in the tab for when they are back.
const TYPED_KEY = 'openads-typed';
// Never kept: what is secret, and what was read with an amount that may be another one by then.
const NEVER_KEPT = ['up_key', 'fal_key', 'launch_confirm', 'launch_asked', 'ad_ask', 'uploading', 'delete_account', 'out_everywhere'];

/** Keeps what was typed for the page that comes after this one in this tab (takeTyped). */
export function keepTyped() {
  if (!cloud()) return;
  try {
    const forms = Object.fromEntries(Object.entries(state.forms).filter(([key]) => !NEVER_KEPT.includes(key)));
    sessionStorage.setItem(TYPED_KEY, JSON.stringify({ who: cloud().email, business: businessNow()?.id ?? null, view: state.view, forms }));
  } catch {
    // storage is off: what was typed is lost
  }
}

/**
 * Signs in to the web version with Upload-Post, in this tab. What was typed here is there again afterwards. `connect`: they
 * are in, and it is Upload-Post that has to be connected again; without it, whoever is in by now goes straight in.
 */
export function signInAgain({ connect = false } = {}) {
  keepTyped();
  location.assign(connect ? '/auth/upload-post?again=1' : '/auth/upload-post');
}

/** Puts back what keepTyped kept, once, and only for the same person on the same business. */
export function takeTyped() {
  try {
    const kept = JSON.parse(sessionStorage.getItem(TYPED_KEY) ?? 'null');
    sessionStorage.removeItem(TYPED_KEY);
    if (!kept || kept.who !== cloud()?.email || kept.business !== (businessNow()?.id ?? null)) return;
    Object.assign(state.forms, kept.forms);
    state.view = viewOf(kept.view);
    history.replaceState(null, '', `#${state.view}`);
  } catch {
    // storage is off, or what it held cannot be read
  }
}

/** Signs this browser out of the web version. Everything stays there for the next time. */
export const signOut = () =>
  act('sign-out', async () => {
    await api('POST', '/auth/sign-out');
    location.assign('/');
  });

/** The same in every browser of theirs, and for every agent they connected. They have just said yes to it. */
export const signOutEverywhere = () =>
  act('sign-out', async () => {
    await api('POST', '/auth/sign-out-everywhere');
    location.assign('/');
  });

/** Deletes this person's data from the web version, for good. They have just said yes to it. */
export const deleteAccount = () =>
  act('delete-account', async () => {
    await api('DELETE', '/auth/account');
    location.assign('/');
  });

/** Goes to the ads of somebody else, or back to one's own (`id` null). The page starts again there. */
export const seeAds = (id) =>
  act('see', async () => {
    await api('POST', '/auth/see', { id });
    location.assign('/');
  });
/** Leaves the ads of somebody for good. */
export const leaveAds = (id) =>
  act('see', async () => {
    await api('DELETE', `/auth/see/${encodeURIComponent(id)}`);
    location.assign('/');
  });
/** Lets somebody in: the link to send them stays on the page until another one is made. */
export const invitePerson = (email, role) =>
  act('invite', async () => {
    state.people = await api('POST', '/auth/people', { email, role });
    state.forms.invite_email = '';
    state.forms.invite_made = { email: email.trim(), link: state.people.made.link };
  });
export const changePerson = (person, role) => act(`person:${person.id}`, async () => void (state.people = await api('PATCH', `/auth/people/${person.id}`, { role })));
export const dropPerson = (person) =>
  act(`person:${person.id}`, async () => {
    state.people = await api('DELETE', `/auth/people/${person.id}`);
    state.forms.person_out = null;
    if (state.forms.invite_made?.email === person.email) state.forms.invite_made = null;
    toast(person.joined ? `${person.email} is out.` : 'The invitation is taken back.');
  });

/** Disconnects one agent from the web version: what it holds to come in stops working. */
export const dropAgent = (agent) =>
  act(`agent:${agent.id}`, async () => {
    state.data.cloud.agents = (await api('DELETE', `/oauth/agents/${encodeURIComponent(agent.id)}`)).agents;
    toast(`${agent.name} is disconnected.`);
  });

/** Sends this tab to the service's consent screen; it comes back to /oauth/<service>/callback. */
export const signIn = (service) =>
  act(`oauth:${service}`, async () => {
    if (guest()) throw new Error(`Only ${cloud().email} can connect that.`);
    // On the web, signing in with Upload-Post is how one comes in.
    if (cloud() && service === 'upload-post') return signInAgain({ connect: true });
    const { url } = await api('POST', `/api/connections/${service}/oauth`);
    if (!/^https:\/\//i.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/i.test(url)) throw new Error(`${SERVICE_NAME[service]} sent an unusable sign-in address.`);
    try {
      sessionStorage.setItem(RETURN_KEY, state.view);
    } catch {
      // storage is off: the sign-in comes back to Connections
    }
    location.assign(url);
  });

/**
 * The page the reader left to sign in, asked once: the name of a view, or null when there is none
 * to go back to. The frame calls it when a sign-in comes back, in place of opening Connections.
 */
export function takeReturnView() {
  try {
    const kept = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    return kept && (kept === 'brief' || VIEWS.includes(kept)) ? viewOf(kept) : null;
  } catch {
    return null;
  }
}

export const checkFal = () =>
  act('check:fal', async () => {
    state.data.connections = await api('POST', '/api/connections/fal/check');
  });

/** Credit changes outside this dashboard, so what fal said is asked again when Connections is opened and the answer is over a minute old. */
export function freshenFal() {
  const fal = state.data?.connections?.fal;
  if (guest() || state.view !== 'connections' || !fal?.connected || state.busy.has('check:fal')) return;
  const age = Date.now() - (Date.parse(fal.checked_at ?? '') || 0);
  if (age > 60_000) checkFal();
}

export function disconnect(service) {
  return act(`disconnect:${service}`, async () => {
    state.data.connections = await api('DELETE', `/api/connections/${service}`);
  });
}

export const chooseEngine = (engine) =>
  act('engine', async () => {
    state.data.connections = await api('PUT', '/api/settings/engine', { engine });
  });

export const recheckEngines = () => act('engines', () => refresh({ engines: true }));

export const setCompetitor = (id, status) =>
  act(`competitor:${id}`, async () => {
    state.data.workspace = await api('PATCH', `/api/workspace/competitors/${id}`, { status });
  });

export const addCompetitor = () =>
  act('add-competitor', async () => {
    state.data.workspace = await api('POST', '/api/workspace/competitors', { name: state.forms.comp_name, url: state.forms.comp_url });
    state.forms.comp_name = '';
    state.forms.comp_url = '';
    state.open.delete('add-competitor');
  });

/** The page starts again on Home: everything it holds was about the business shown before. */
const startAgain = () => {
  history.replaceState(null, '', '/#home');
  location.reload();
};

/** Opens another business on file. Refused by the server while something runs. */
export const openBusiness = (id) =>
  act('business', async () => {
    await api('POST', '/api/businesses/open', { id });
    startAgain();
  });

/** Adds a business from its site's address (`state.forms.biz_url`) and opens it. */
export const addBusiness = () =>
  act('business', async () => {
    await api('POST', '/api/businesses', { url: String(state.forms.biz_url ?? '').trim() });
    startAgain();
  });

export function go(name) {
  // 'home' and 'brief' are one page: whichever is asked for, it opens under the name the frame draws.
  const view = viewOf(name);
  state.view = view;
  history.replaceState(null, '', `#${view}`);
  render();
  window.scrollTo(0, 0);
  freshenFal();
}

export async function openRun(id) {
  state.viewRun = id;
  go('activity');
  if (!state.runs.get(id)?.meta || state.runs.get(id).meta.status === 'running') {
    try {
      await loadRun(id);
    } catch (error) {
      toast(error.message, true);
    }
    render();
  }
}

export function setTheme(next) {
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem('openads-theme', next);
  } catch {
    // storage is off: the choice lasts until the page is closed
  }
  render();
}

window.addEventListener('hashchange', () => {
  const view = viewFromHash();
  if (view !== state.view) {
    state.view = view;
    render();
    freshenFal();
    // Whoever opens this one was told to by their agent, which has just asked: what is on file here may be from before.
    if (view === 'yes') lookAgain({ now: true });
  }
});
