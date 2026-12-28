import { copyFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { currentWorkspace, ensureDir, home, openWorkspace, readJson, writeJson } from './config.mjs';
import { discard, moveFile, removeAll } from './held.mjs';
import { pageOf, samePlace, siteOf } from './site.mjs';

/**
 * A workspace is one business: the folder the agent works in and the files the
 * dashboard reads back. The agent's output is untrusted (it was written by a
 * model that just read the open web), so everything is coerced to a known
 * shape here before it reaches the browser.
 */

export function workspaceDir(id = currentWorkspace()) {
  if (!/^[a-z0-9-]{1,40}$/.test(id)) throw new Error('Invalid workspace id');
  return ensureDir(join(home(), 'workspaces', id));
}

// ---------------------------------------------------------------- coercion

export function str(value, max = 1800) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function list(value, max, map) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, max).map(map).filter((item) => item !== null && item !== undefined);
}

export function oneOf(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

/**
 * Only http(s) links ever reach the page: a `javascript:` URL from a scraped ad must not. Nor one with a user name or a
 * password in it: they come before the site and look like another one.
 */
export function safeHttpUrl(value) {
  const text = str(value, 1000);
  if (!text) return null;
  try {
    const url = new URL(text);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !hasLogin(url) ? url.href : null;
  } catch {
    return null;
  }
}

/** Whether an address carries a user name or a password. */
export const hasLogin = (value) => URL.canParse(value ?? '') && Boolean(new URL(value).username || new URL(value).password);

/** What whoever writes one down as the page of an ad is told. */
export const NO_LOGIN = 'The address of the page has a user name or a password in it. Take that out and say it again.';

/** The same page without them: what was on file before they were refused goes on being the page it was. */
export function withoutLogin(value) {
  if (!hasLogin(value)) return value;
  const url = new URL(value);
  url.username = '';
  url.password = '';
  return url.href;
}

const int = (value) => (Number.isFinite(value) ? Math.max(0, Math.round(value)) : null);
const bool = (value) => (typeof value === 'boolean' ? value : null);
const obj = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});

export function slugify(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/** Whether Windows keeps this name for itself, with any ending: no file called so can be made there, so none is named so anywhere. */
export const keptByWindows = (name) => /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name);

export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ inputs

export function normalizeInputs(raw) {
  const input = obj(raw);
  let url = str(input.url, 300);
  if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
  const quotes = quoteList(input.quotes);
  return {
    url: safeHttpUrl(withoutLogin(url)),
    notes: str(input.notes, 2000) ?? '',
    market: str(input.market, 60) ?? 'United States',
    language: str(input.language, 40) ?? 'English',
    // What customers said, published outside the owner's site (notes I9 4): the only proof the planner may quote that
    // the research did not find. Written only when there is some.
    ...(quotes.length ? { quotes } : {}),
  };
}

/**
 * The owner's quotes from outside their site, `[{ text, author, source_url }]`, from a list of them or from the page's
 * box, one a line: the quote in quotation marks, then who said it, then the link (`"It just works." Ana Ruiz, CTO,
 * https://www.g2.com/...`). A quote with no words is dropped; one with no link is kept, and the planner is told it has none.
 */
export function quoteList(value) {
  const parse = (line) => {
    const text = String(line ?? '').trim();
    if (!text) return null;
    const link = /https?:\/\/\S+/i.exec(text)?.[0] ?? null;
    const rest = (link ? text.replace(link, '') : text).trim();
    // The quote ends at the last mark that closes the one it opened with and is not inside a word: an apostrophe
    // ("It's", "don’t") is between letters, so it never ends the quote.
    const quoted = /^(?:"(.+)["”]|“(.+)[”"]|”(.+)[”"]|«(.+)»|['‘](.+)['’])(?![\p{L}\p{N}])\s*[,.;:—–-]?\s*(.*)$/su.exec(rest);
    const said = (quoted ? quoted.slice(1, 6).find((part) => part !== undefined) : rest).trim();
    const author = (quoted ? quoted[6] : '').replace(/[\s,;:.-]+$/u, '').trim();
    return { text: said, author, source_url: link };
  };
  const given = typeof value === 'string' ? value.split('\n').map(parse).filter(Boolean) : Array.isArray(value) ? value : [];
  return list(given, 8, (item) => {
    const one = obj(item);
    const text = str(one.text, 400);
    return text ? { text, author: str(one.author, 120) ?? '', source_url: safeHttpUrl(one.source_url) } : null;
  });
}

/**
 * The business facts with the owner's quotes (inputs `quotes`) among its proof, as reviews: what the checks hold a plan's
 * quotes and figures to. Null with no facts.
 */
export function withQuotes(business, quotes = []) {
  if (!business) return business;
  const given = quoteList(quotes).map((item) => ({ type: 'review', text: item.text, ...(item.author ? { author: item.author } : {}), source_url: item.source_url, owner: true }));
  return given.length ? { ...business, proof: [...(business.proof ?? []), ...given] } : business;
}

export function readInputs(ws = currentWorkspace()) {
  const stored = readJson(join(workspaceDir(ws), 'inputs.json'));
  return stored ? normalizeInputs(stored) : null;
}

export function saveInputs(raw, ws = currentWorkspace()) {
  // What the request leaves out is kept as it was: the page saves the address and the quotes apart.
  const inputs = normalizeInputs({ ...(readInputs(ws) ?? {}), ...obj(raw) });
  if (!inputs.url) throw new UserError('Enter the address of your website, for example https://example.com');
  writeJson(join(workspaceDir(ws), 'inputs.json'), inputs);
  return inputs;
}

export class UserError extends Error {}

// ---------------------------------------------------------------- business

/** Where a proof was published (notes I9 10): a site the business does not run, its own, a partner's, a competitor's. */
export const PROOF_WHERE = ['independent', 'business-site', 'partner', 'competitor'];

// A page about an integration or a partnership, on the partner's site ("n8n.io/integrations/upload-post").
const PARTNER_PAGE = /^https?:\/\/[^/]+\/(?:[^?#]*\/)?(?:integrations?|partners?|apps|marketplace)(?:\/|$)/i;

/**
 * Where an entry of `proof` that does not say it was published (written before I9) is told from its link (notes I9
 * 10): the business's own site (`site`), a competitor's (`rivals`, their addresses), a partner's page about the
 * integration (or a partner's logo), another site. Null when there is no link or no site to tell it against.
 */
export function guessWhere(item, { site = null, rivals = [] } = {}) {
  const host = item?.source_url ? hostOf(item.source_url) : null;
  const own = site ? hostOf(site) : null;
  if (!host || !own) return null;
  const on = (other) => Boolean(other) && (host === other || host.endsWith(`.${other}`) || other.endsWith(`.${host}`));
  if (on(own)) return 'business-site';
  if (rivals.some((url) => on(hostOf(url)))) return 'competitor';
  if (item.type === 'logo' || PARTNER_PAGE.test(item.source_url)) return 'partner';
  return 'independent';
}

/**
 * `site`: the business's own address (the inputs' `url`); `rivals`: its competitors' addresses. With them, an entry of
 * `proof` that does not say where it was published is told from its link (guessWhere).
 */
export function normalizeBusiness(raw, { site = null, rivals = [] } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const offer = obj(raw.offer);
  const voice = obj(raw.voice);
  const business = {
    name: str(raw.name, 360),
    one_liner: str(raw.one_liner, 900),
    category: str(raw.category, 360),
    generated_at: str(raw.generated_at, 120),
    offer: {
      what: str(offer.what),
      pricing: str(offer.pricing),
      free_option: str(offer.free_option),
      main_cta: str(offer.main_cta, 600),
    },
    audience: list(raw.audience, 8, (item) => {
      const segment = str(obj(item).segment, 600);
      return segment ? { segment, pains: list(item.pains, 8, (pain) => str(pain, 900)), desired_outcome: str(item.desired_outcome, 900) } : null;
    }),
    value_props: list(raw.value_props, 10, (item) => str(item, 900)),
    // Each with who said it, when and where it was published (notes I9 10), kept only when given: an entry written
    // before has them in `text`, and its `where` is read from its address (creative.mjs proofParts and proofWhere).
    proof: list(raw.proof, 40, (item) => {
      const text = str(obj(item).text, 1500);
      if (!text) return null;
      const author = str(item.author, 160);
      const date = str(item.date, 40);
      const where = oneOf(item.where, PROOF_WHERE, null) ?? guessWhere({ type: item.type, source_url: safeHttpUrl(item.source_url) }, { site, rivals });
      return { type: oneOf(item.type, ['review', 'number', 'logo', 'case', 'award'], 'review'), text, ...(author ? { author } : {}), ...(date ? { date } : {}), source_url: safeHttpUrl(item.source_url), ...(where ? { where } : {}) };
    }),
    objections: list(raw.objections, 10, (item) => {
      const objection = str(obj(item).objection, 900);
      return objection ? { objection, answer: str(item.answer, 1500) } : null;
    }),
    voice: {
      tone: str(voice.tone, 900),
      words_they_use: list(voice.words_they_use, 20, (word) => str(word, 180)),
      words_to_avoid: list(voice.words_to_avoid, 20, (word) => str(word, 180)),
    },
    angles: list(raw.angles, 8, (item) => {
      const angle = str(obj(item).angle, 900);
      return angle ? { angle, audience: str(item.audience, 600), why: str(item.why, 1500), proof: str(item.proof, 900) } : null;
    }),
    own_content_learnings: list(raw.own_content_learnings, 20, (item) => str(item, 1200)),
    sources: list(raw.sources, 60, (item) => {
      const url = safeHttpUrl(obj(item).url);
      return url ? { url, used_for: str(item.used_for, 600) } : null;
    }),
    gaps: list(raw.gaps, 30, (item) => str(item, 1200)),
  };
  return business.name || business.one_liner ? business : null;
}

// ------------------------------------------------------------- competitors

const COMPETITOR_TYPES = ['direct', 'indirect', 'aspirational'];
const COMPETITOR_STATUS = ['proposed', 'confirmed', 'discarded'];

export function normalizeCompetitor(raw) {
  const item = obj(raw);
  const name = str(item.name, 360);
  if (!name) return null;
  const url = safeHttpUrl(item.url);
  return {
    id: slugify(str(item.id, 180) || hostOf(url) || name) || null,
    name,
    url,
    type: oneOf(item.type, COMPETITOR_TYPES, 'direct'),
    why: str(item.why, 1500),
    positioning: str(item.positioning, 1200),
    pricing: str(item.pricing, 900),
    tiktok_handle: str(item.tiktok_handle, 180),
    instagram_handle: str(item.instagram_handle, 180),
    facebook_page_url: safeHttpUrl(item.facebook_page_url),
    runs_ads: oneOf(item.runs_ads, ['yes', 'no', 'unknown'], 'unknown'),
    runs_ads_evidence: str(item.runs_ads_evidence, 1200),
    source_url: safeHttpUrl(item.source_url),
    status: oneOf(item.status, COMPETITOR_STATUS, 'proposed'),
    origin: oneOf(item.origin, ['agent', 'manual'], 'agent'),
  };
}

const competitorsFile = (ws) => join(workspaceDir(ws), 'competitors.json');

export function readCompetitors(ws = currentWorkspace()) {
  const stored = readJson(competitorsFile(ws), {}) || {};
  return {
    generated_at: str(stored.generated_at, 120),
    competitors: list(stored.competitors, 40, normalizeCompetitor).filter((item) => item.id),
    gaps: list(stored.gaps, 30, (item) => str(item, 1200)),
  };
}

function writeCompetitors(data, ws) {
  writeJson(competitorsFile(ws), { version: 1, ...data });
}

/** Whether two of one site are two competitors: each has its own name and its own page, as two apps of one store have. */
const another = (one, other) => Boolean(one.url && other.url) && siteOf(one.url) === siteOf(other.url) && pageOf(one.url) !== pageOf(other.url) && slugify(one.name) !== slugify(other.name);
/** The id of an entry beside the ones there are: its site's, or its site's and its own when that one is another's. */
const idBeside = (item, held) => (held && another(held, item) ? slugify(`${siteOf(item.url)} ${item.name}`) : item.id);

/**
 * Folds the agent's proposal into the list the user curates. The user's
 * decisions win: an entry they confirmed, discarded or added by hand keeps its
 * status; the agent only refreshes the descriptive fields of its own entries.
 * `lost` holds the pairs of names of the proposal that have one address: the
 * second took the place of the first.
 */
export function mergeProposedCompetitors(ws = currentWorkspace()) {
  const proposedFile = join(workspaceDir(ws), 'competitors.proposed.json');
  const proposed = readJson(proposedFile);
  if (!proposed) return null;
  const current = readCompetitors(ws);
  const byId = new Map(current.competitors.map((item) => [item.id, item]));
  const came = new Map();
  const lost = [];
  for (const raw of list(proposed.competitors, 40, normalizeCompetitor)) {
    if (!raw.id) continue;
    raw.id = idBeside(raw, byId.get(raw.id));
    const before = came.get(raw.id);
    if (before && slugify(before) !== slugify(raw.name)) lost.push([before, raw.name]);
    came.set(raw.id, raw.name);
    const existing = byId.get(raw.id);
    if (!existing) byId.set(raw.id, { ...raw, status: 'proposed', origin: 'agent' });
    else if (existing.origin === 'agent') byId.set(raw.id, { ...raw, status: existing.status, origin: 'agent' });
  }
  const merged = {
    generated_at: str(proposed.generated_at, 120) ?? new Date().toISOString(),
    competitors: [...byId.values()],
    gaps: list(proposed.gaps, 30, (item) => str(item, 1200)),
  };
  writeCompetitors(merged, ws);
  discard(proposedFile);
  return { ...merged, lost };
}

export function addCompetitor(raw, ws = currentWorkspace()) {
  const item = normalizeCompetitor({ ...obj(raw), status: 'confirmed', origin: 'manual', type: 'direct' });
  if (!item?.id) throw new UserError('Give the competitor a name.');
  const current = readCompetitors(ws);
  item.id = idBeside(item, current.competitors.find((existing) => existing.id === item.id));
  if (current.competitors.some((existing) => existing.id === item.id)) throw new UserError('That competitor is already on the list.');
  current.competitors.push(item);
  writeCompetitors(current, ws);
  return item;
}

export function setCompetitorStatus(id, status, ws = currentWorkspace()) {
  if (!COMPETITOR_STATUS.includes(status)) throw new UserError('Unknown status.');
  const current = readCompetitors(ws);
  const item = current.competitors.find((existing) => existing.id === id);
  if (!item) throw new UserError('Competitor not found.');
  item.status = status;
  writeCompetitors(current, ws);
  return item;
}

// --------------------------------------------------------------------- ads

const AD_SOURCES = ['meta_ad_library', 'tiktok_ad_library', 'tiktok_top_ads', 'google_ads_transparency', 'organic', 'other'];
const AD_FORMATS = ['talking_head', 'demo', 'before_after', 'testimonial', 'listicle', 'skit', 'slideshow', 'screen_recording', 'other'];
const LEVELS = ['strong', 'medium', 'weak', 'unknown'];

export function normalizeAd(raw, fallbackId) {
  const item = obj(raw);
  const hook = obj(item.hook);
  const signal = obj(item.winner_signal);
  const sourceUrl = safeHttpUrl(item.source_url);
  const advertiser = str(item.advertiser, 360);
  // An ad nobody can open again is not evidence: no link, no card.
  if (!sourceUrl || !advertiser) return null;
  return {
    id: slugify(str(item.id, 180) || fallbackId) || fallbackId,
    competitor_id: slugify(str(item.competitor_id, 180) ?? '') || null,
    advertiser,
    source: oneOf(item.source, AD_SOURCES, 'other'),
    source_url: sourceUrl,
    // Where the ad's own picture was loaded from, when the research saw the ad in a browser (see posters.mjs).
    still_url: safeHttpUrl(item.still_url),
    captured_at: str(item.captured_at, 120),
    platforms: list(item.platforms, 6, (platform) => str(platform, 120)),
    format: oneOf(item.format, AD_FORMATS, 'other'),
    media_type: oneOf(item.media_type, ['video', 'image', 'carousel'], 'video'),
    first_seen: str(item.first_seen, 120),
    days_running: int(item.days_running),
    variants: int(item.variants),
    still_active: bool(item.still_active),
    winner_signal: { level: oneOf(signal.level, LEVELS, 'unknown'), evidence: str(signal.evidence, 1200) },
    hook: { text: str(hook.text, 900), visual: str(hook.visual, 900) },
    script_summary: str(item.script_summary, 2700),
    structure: list(item.structure, 10, (beat) => {
      const description = str(obj(beat).description, 900);
      return description ? { beat: str(beat.beat, 120) ?? 'beat', description, seconds: str(beat.seconds, 120) } : null;
    }),
    on_screen_text: list(item.on_screen_text, 10, (text) => str(text, 600)),
    cta: str(item.cta, 600),
    landing_url: safeHttpUrl(item.landing_url),
    angle: str(item.angle, 900),
    why_it_works: str(item.why_it_works, 1800),
    reusable_skeleton: str(item.reusable_skeleton, 2100),
  };
}

export function readAds(ws = currentWorkspace()) {
  const dir = join(workspaceDir(ws), 'ads');
  if (!existsSync(dir)) return [];
  const ads = [];
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.json')).sort().slice(0, 300)) {
    const full = join(dir, file);
    if (statSync(full).size > 256 * 1024) continue;
    const ad = normalizeAd(readJson(full), slugify(file.replace(/\.json$/, '')));
    if (ad) ads.push(ad);
  }
  return ads;
}

/**
 * A new ads run replaces the library, so the previous one is set aside first
 * and put back if the run does not finish well. It is kept outside the
 * workspace: the agent must not find old ads there and carry them forward as
 * if it had seen them in this run.
 */
const ADS_RESULTS = ['patterns.json', 'patterns.md'];

export function stashAds(ws = currentWorkspace()) {
  const dir = workspaceDir(ws);
  const stash = join(home(), 'stash', ws);
  removeAll(stash);
  ensureDir(stash);
  if (existsSync(join(dir, 'ads'))) moveFile(join(dir, 'ads'), join(stash, 'ads'));
  // The summary files stay in place (a run that rewrites them is how we know it finished); a copy is kept.
  for (const file of ADS_RESULTS) if (existsSync(join(dir, file))) copyFileSync(join(dir, file), join(stash, file));
}

export function restoreAds(ws = currentWorkspace()) {
  const dir = workspaceDir(ws);
  const stash = join(home(), 'stash', ws);
  if (!existsSync(stash)) return;
  removeAll(join(dir, 'ads'));
  if (existsSync(join(stash, 'ads'))) moveFile(join(stash, 'ads'), join(dir, 'ads'));
  for (const file of ADS_RESULTS) {
    if (existsSync(join(stash, file))) moveFile(join(stash, file), join(dir, file));
    else removeAll(join(dir, file));
  }
  discard(stash);
}

export function dropAdsStash(ws = currentWorkspace()) {
  discard(join(home(), 'stash', ws));
}

// ---------------------------------------------------------------- patterns

export function normalizePatterns(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    generated_at: str(raw.generated_at, 120),
    coverage: list(raw.coverage, 10, (item) => {
      const source = str(obj(item).source, 180);
      return source ? { source, status: oneOf(item.status, ['ok', 'partial', 'blocked', 'skipped'], 'partial'), detail: str(item.detail, 1200) } : null;
    }),
    patterns: list(raw.patterns, 12, (item, index) => {
      const name = str(obj(item).name, 480);
      if (!name) return null;
      const test = obj(item.first_test);
      return {
        id: slugify(str(item.id, 180) || name) || `pattern-${index}`,
        name,
        description: str(item.description, 2100),
        skeleton: list(item.skeleton, 10, (beat) => str(beat, 900)),
        seen_in: list(item.seen_in, 30, (id) => slugify(str(id, 180) ?? '') || null),
        strength: oneOf(item.strength, LEVELS, 'unknown'),
        how_to_adapt: str(item.how_to_adapt, 2100),
        first_test: { format: str(test.format, 360), hook_variants: list(test.hook_variants, 6, (hook) => str(hook, 900)), notes: str(test.notes, 1200) },
      };
    }),
    hypotheses: list(raw.hypotheses, 12, (item) => {
      const statement = str(obj(item).statement, 1500);
      return statement
        ? { statement, pattern_id: slugify(str(item.pattern_id, 180) ?? '') || null, priority: oneOf(item.priority, ['high', 'medium', 'low'], 'medium'), metric: str(item.metric, 600) }
        : null;
    }),
    gaps: list(raw.gaps, 30, (item) => str(item, 1200)),
  };
}

/** The places that only open in a browser: an agent that has none writes them down as blocked. */
const LIBRARIES = ['meta_ad_library', 'tiktok_ad_library', 'tiktok_top_ads', 'google_ads_transparency'];

/**
 * Why the last search for their ads left none to follow and another one would not help: `blocked`, the ad libraries could
 * not be opened, or `none`. Null while there is something to follow, before the first search, and once another competitor
 * was chosen after it, unless it was the libraries that stayed closed: they would stay closed for that one too.
 */
export function withoutAds({ patterns }, ws = currentWorkspace()) {
  if (!patterns || patterns.patterns.length) return null;
  if (patterns.coverage.some((item) => LIBRARIES.includes(item.source) && item.status === 'blocked')) return 'blocked';
  const writtenAt = (file) => statSync(join(workspaceDir(ws), file), { throwIfNoEntry: false })?.mtimeMs ?? 0;
  return writtenAt('competitors.json') > writtenAt('patterns.json') ? null : 'none';
}

// ------------------------------------------------------- which ad comes first

/** An ad library shows what an advertiser pays to keep running; a post or a page found elsewhere does not. */
const fromLibrary = (ad) => (ad.source === 'organic' || ad.source === 'other' || !ad.source ? 1 : 0);
const sureness = (ad) => (LEVELS.includes(ad.winner_signal?.level) ? LEVELS.indexOf(ad.winner_signal.level) : LEVELS.length - 1);
/** Running first, stopped last; when nobody recorded it, in between. */
const stillRunning = (ad) => (ad.still_active === true ? 0 : ad.still_active === false ? 2 : 1);
/** The larger count first; a count nobody recorded goes after every recorded one. */
const larger = (a, b) => (Number.isFinite(a) ? (Number.isFinite(b) ? b - a : -1) : Number.isFinite(b) ? 1 : 0);

/**
 * Where OpenAdStudio runs ads today. The owner's rule (12 Dec 2026): copy the formats of ads that already work on the
 * network the ad will run on, and never invent one. So an ad that ran on TikTok is followed before an ad from any
 * other network, however strong that one is. When Launch gains another network, this follows the launch's own.
 */
export const AD_PLATFORM = 'tiktok';

/** Whether an ad on file ran on the network OpenAdStudio runs ads on: found in that network's own library or ranking, or listed there. */
export const ranThere = (ad) => Boolean(ad) && (String(ad.source ?? '').startsWith(`${AD_PLATFORM}_`) || (Array.isArray(ad.platforms) && ad.platforms.some((name) => String(name).toLowerCase() === AD_PLATFORM)));
const elsewhere = (ad) => (ranThere(ad) ? 0 : 1);

/** How two competitor ads compare as something to follow, the stronger first: on the network the ad will run on, where it was found, how sure, still running, for how long, in how many versions. */
function byStrength(a, b) {
  return elsewhere(a) - elsewhere(b) || fromLibrary(a) - fromLibrary(b) || sureness(a) - sureness(b) || stillRunning(a) - stillRunning(b) || larger(a.days_running, b.days_running) || larger(a.variants, b.variants);
}

/**
 * The ads on file that show a pattern, the strongest first. The first one is
 * the ad OpenAdStudio puts beside ours when nobody chose another: the page and the
 * planner both read this order, so they can never disagree about it.
 */
export function referenceAds(pattern, ads) {
  const seen = new Set(Array.isArray(pattern?.seen_in) ? pattern.seen_in : []);
  return (Array.isArray(ads) ? ads : [])
    .filter((ad) => ad && seen.has(ad.id))
    .sort((a, b) => byStrength(a, b) || (b.structure?.length ?? 0) - (a.structure?.length ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const PRIORITY = { high: 0, medium: 1, low: 2 };

/**
 * The ad ideas in the order they are offered, each with `ad_id`: the strongest
 * competitor ad on file for its pattern, or null. An idea that follows a real
 * ad comes before one that follows none, and one whose ad ran on the network
 * the ad will run on (ranThere) before one whose ad ran elsewhere; then the
 * research's own priority; then the strength of that ad; then the order the
 * research gave.
 */
export function orderTests(patterns, ads) {
  const byId = new Map((patterns?.patterns ?? []).map((pattern) => [pattern.id, pattern]));
  return (patterns?.hypotheses ?? [])
    .map((test, index) => ({ test, index, ad: referenceAds(byId.get(test.pattern_id), ads)[0] ?? null }))
    .sort(
      (a, b) =>
        (a.ad ? 0 : 1) - (b.ad ? 0 : 1) ||
        (a.ad && b.ad ? elsewhere(a.ad) - elsewhere(b.ad) : 0) ||
        (PRIORITY[a.test.priority] ?? 3) - (PRIORITY[b.test.priority] ?? 3) ||
        (a.ad && b.ad ? byStrength(a.ad, b.ad) : 0) ||
        a.index - b.index
    )
    .map(({ test, ad }) => ({ ...test, ad_id: ad?.id ?? null }));
}

// -------------------------------------------------------------- businesses

/**
 * The businesses on file, the open one marked: `[{ id, name, site, current }]`, the first one made first. A business is
 * a workspace with a site address or its research; a folder with neither (a test's, one made by hand) is not listed,
 * but the open one always is. Its name is the research's, else its site, else its folder.
 */
export function listBusinesses() {
  const root = ensureDir(join(home(), 'workspaces'));
  const open = currentWorkspace();
  // The open one is listed even before anything was saved in it (a first start).
  workspaceDir(open);
  const born = (id) => {
    try {
      return statSync(join(root, id)).birthtimeMs;
    } catch {
      return 0;
    }
  };
  const sites = [];
  /** What a site is called until its business is read: its address, with the page of it when another business is on the same site. */
  const called = (site) => (site ? `${hostOf(site)}${sites.filter((one) => siteOf(one) === siteOf(site)).length > 1 ? pageOf(site) ?? '' : ''}` : null);
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^[a-z0-9-]{1,40}$/.test(entry.name))
    .map((entry) => entry.name)
    .filter((id) => id === open || existsSync(join(root, id, 'inputs.json')) || existsSync(join(root, id, 'business.json')))
    .sort((one, other) => (one === 'default' ? -1 : other === 'default' ? 1 : born(one) - born(other) || one.localeCompare(other)))
    .map((id) => {
      const site = normalizeInputs(readJson(join(root, id, 'inputs.json'))).url;
      const name = str(obj(readJson(join(root, id, 'business.json'))).name, 80);
      if (site) sites.push(site);
      return { id, name, site, current: id === open };
    })
    .map((item) => ({ ...item, name: item.name ?? called(item.site) ?? (item.id === 'default' ? 'Your business' : item.id) }));
}

/** The name of the folder of a new business: its site's, with a number when there is one of that name. */
export function freeId(host) {
  const root = ensureDir(join(home(), 'workspaces'));
  const base = slugify(host).slice(0, 34) || 'business';
  let id = base;
  for (let n = 2; id === 'default' || existsSync(join(root, id)); n += 1) id = `${base}-${n}`;
  return id;
}

/**
 * Adds a business from its site's address and opens it: a new folder named after the site, with only that address in
 * it. Nothing of another business is copied: its research, footage, plan, ledger and launch are its own. `busy` says
 * what is running, if anything (a run, a draft being cut): nothing changes folder under work in progress.
 */
export function addBusiness(raw, { busy = null } = {}) {
  if (busy) throw new UserError(`Wait for ${busy} to finish before adding a business.`);
  const inputs = normalizeInputs({ url: obj(raw).url });
  if (!inputs.url) throw new UserError('Enter the address of the business’s website, for example https://example.com');
  const taken = listBusinesses().find((item) => item.site && samePlace(item.site, inputs.url));
  if (taken) throw new UserError(`${taken.name} is already here. Open it from the list.`);
  const id = freeId(hostOf(inputs.url));
  saveInputs(inputs, id);
  openWorkspace(id);
  return id;
}

/** Opens a business on file. Refused while something runs (`busy`), for the same reason as adding one. */
export function openBusiness(id, { busy = null } = {}) {
  const found = typeof id === 'string' ? listBusinesses().find((item) => item.id === id) : null;
  if (!found) throw new UserError('That business is not here any more.');
  if (found.current) return found.id;
  if (busy) throw new UserError(`Wait for ${busy} to finish before changing business.`);
  openWorkspace(found.id);
  return found.id;
}

// ------------------------------------------------------------------- whole

export function readWorkspace(ws = currentWorkspace()) {
  const dir = workspaceDir(ws);
  const { competitors, gaps, generated_at } = readCompetitors(ws);
  // Rivals as proof reads them (creative.mjs proofRivals): direct and indirect ones the owner kept.
  const rivals = competitors.filter((item) => item?.status !== 'discarded' && item?.type !== 'aspirational').map((item) => item.url).filter(Boolean);
  return {
    inputs: readInputs(ws),
    business: normalizeBusiness(readJson(join(dir, 'business.json')), { site: readInputs(ws)?.url, rivals }),
    competitors,
    competitors_gaps: gaps,
    competitors_generated_at: generated_at,
    ads: readAds(ws),
    patterns: normalizePatterns(readJson(join(dir, 'patterns.json'))),
  };
}
