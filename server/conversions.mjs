import { dearestIn } from './currency.mjs';

/**
 * What a business counts, as plain values: who signed up, what was bought, who left their details. One record for each
 * business says which (`conversion.json`, docs/conversions.md; read and written by counting.mjs), and whoever looks for
 * it, counts it or speaks of it reads it from there. With no record a business counts signups, as OpenAdStudio always did.
 *
 * This is the only place with TikTok's names for each. They come from TikTok's own pages (its API's docs, ids
 * 1739585696931842, 1739361474981889, 1751443967255553 and 1737174886619138, read on 23 Dec 2026). Only a signup was
 * tried against TikTok itself: the others say `tried: false`, and whoever launches with one is told so once.
 *
 * Each has its words (`one`, `many`, what people `act` and `did`, `line`: when it counts), and then:
 * - `event`: what the site sends; `also`: the name it had before. TikTok renamed two of them on 1 May 2025, and sites
 *   with the old name go on working.
 * - `look_for`: what an ad group is asked to look for (`optimization_event`).
 * - `report`: what TikTok's reports call how many there were and what they were worth.
 * - `audience`: the people who did it, as TikTok's audience rules name them ("Enumeration - Filter Value", Pixel
 *   Audience values; only some carry a `PIXEL ` prefix). A name that is not on that list is refused as "'value' is
 *   invalid"; the one of a signup made a real audience in Dec 2026.
 * - `buttons`: the words of TikTok's buttons that fit, the preferred first. TikTok recommends every button it has, games
 *   and app installs among them (17 Dec 2026: "Play game", "Install now", "Visit store").
 * - `money`: it has a price, so what the ads brought back can be told.
 * - `thing`: what the examples of code call what the site has just written down.
 * - `certain`: the moment a site can be sure of one, for whoever puts the code there.
 */
export const KINDS = {
  signup: {
    one: 'signup', many: 'signups', act: 'sign up', did: 'signed up', line: 'when somebody makes an account',
    event: 'CompleteRegistration', also: [], look_for: 'ON_WEB_REGISTER',
    report: { count: 'user_registration', value: 'total_user_registration_value' },
    audience: 'COMPLETE REGISTRATION', audience_name: 'Signed up',
    buttons: ['sign up', 'learn more', 'get started', 'try it', 'start now', 'subscribe', 'apply now', 'check it out', 'view now', 'read more'],
    thing: 'account', tried: true,
    certain: 'the account is made and their server has said so. One made with Google or Apple is an account too',
  },
  purchase: {
    one: 'sale', many: 'sales', act: 'buy', did: 'bought', line: 'when a payment goes through',
    event: 'Purchase', also: ['CompletePayment'], look_for: 'SHOPPING',
    // A total in spite of its name: what all of them were worth.
    report: { count: 'complete_payment', value: 'total_complete_payment_rate' },
    audience: 'COMPLETE PAYMENT', audience_name: 'Bought', money: true,
    buttons: ['shop now', 'buy now', 'order now', 'get it now', 'pre-order now', 'get offer', 'visit store', 'check it out', 'view now', 'learn more', 'read more'],
    thing: 'order', tried: false,
    certain: 'the payment went through and the order is written down as paid. The page that thanks them knows both',
  },
  lead: {
    one: 'lead', many: 'leads', act: 'leave their details', did: 'left their details', line: 'when somebody sends your form',
    event: 'Lead', also: ['SubmitForm'], look_for: 'FORM',
    report: { count: 'form', value: 'total_form_value' },
    audience: 'PIXEL SUBMIT FORM', audience_name: 'Left their details',
    buttons: ['get quote', 'get a quote', 'apply now', 'book now', 'sign up', 'contact us', 'get started', 'learn more', 'check it out', 'view now', 'read more'],
    thing: 'lead', tried: false,
    certain: 'the form is saved: their server answered that it has it',
  },
  contact: {
    one: 'contact', many: 'contacts', act: 'get in touch', did: 'got in touch', line: 'when somebody calls or writes to you',
    event: 'Contact', also: [], look_for: 'CONSULT',
    report: { count: 'online_consult', value: 'total_online_consult_value' },
    audience: 'CONTACT', audience_name: 'Got in touch',
    buttons: ['contact us', 'call now', 'send message', 'book now', 'get quote', 'learn more', 'check it out', 'view now', 'read more'],
    thing: 'message', tried: false,
    certain: 'the message is sent. Of a call, an email or a WhatsApp a site sees nothing but the press on the link, so there that is the moment',
  },
  subscription: {
    one: 'subscription', many: 'subscriptions', act: 'subscribe', did: 'subscribed', line: 'when somebody starts to pay every month',
    event: 'Subscribe', also: [], look_for: 'ON_WEB_SUBSCRIBE',
    report: { count: 'on_web_subscribe', value: 'total_on_web_subscribe_value' },
    audience: 'PIXEL SUBSCRIBE', audience_name: 'Subscribed', money: true,
    buttons: ['subscribe', 'sign up', 'get started', 'start now', 'try it', 'get offer', 'learn more', 'check it out', 'view now', 'read more'],
    thing: 'subscription', tried: false,
    certain: 'the first payment of the plan went through. Never when it renews',
  },
  download: {
    one: 'download', many: 'downloads', act: 'download it', did: 'downloaded it', line: 'when somebody downloads it from your site',
    event: 'Download', also: [], look_for: 'DOWNLOAD_START',
    report: { count: 'download_start', value: 'total_download_start_value' },
    audience: 'DOWNLOAD', audience_name: 'Downloaded',
    buttons: ['download now', 'download', 'get it now', 'try it', 'start now', 'learn more', 'check it out', 'view now', 'read more'],
    thing: 'download', tried: false,
    certain: 'the file starts to come down',
  },
};
for (const [kind, entry] of Object.entries(KINDS)) entry.kind = kind;

/** What a record, a launch or a word counts, whole. Nothing, and what nobody knows, is signups. */
export function kindOf(record) {
  const kind = typeof record === 'string' ? record : record?.kind;
  return Object.hasOwn(KINDS, kind ?? '') ? KINDS[kind] : KINDS.signup;
}

/** What the ads of a launch were made to look for and count. It stays theirs, whatever the business counts now. */
export const countedBy = (launch) => kindOf(launch?.counts);

/** The words of a kind, for whoever only has to speak of it. */
export const wordsOf = ({ kind, one, many, did, money }) => ({ kind, one, many, did, money: money === true });

/** `1 sale`, `3 sales`. */
export const howMany = (count, { one, many }) => `${count} ${count === 1 ? one : many}`;

// ---------------------------------------------------------------- the record

/** How the code can have got to a site. */
export const HOW = ['code', 'app', 'tag manager'];

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const when = (value) => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null);
const count = (value) => (Number.isFinite(value) && value >= 0 ? Math.round(value) : null);
/** What somebody would pay for one at most, to the cent, or null when it is no amount: past `dearestIn` somebody typed something else. */
export const amountOf = (value, currency = null) => (typeof value === 'number' && value >= 0.01 && value <= dearestIn(currency) ? Math.round(value * 100) / 100 : null);
const currencyCode = (value) => (typeof value === 'string' && /^[A-Z]{3}$/.test(value) ? value : null);
/** Where an agent says it put the code: a file, a page, the name of an app. It is shown, and told to other agents, so nothing in it can pass for more than that. */
export const placeOf = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').replace(/[^\p{L}\p{N} ._/:,()[\]+@#&=?%~$-]/gu, '').trim().slice(0, 120) : '') || null;

/** The code of a pixel, as the site loads it. */
export const PIXEL_CODE = /^[A-Z0-9]{8,40}$/;

/**
 * The record as it can be trusted: `{ kind, most, installed, checked, set_by, at }`, with `was` when it counted something
 * else before, `currency` when it is known what the amounts are in, and `pixel` when it is known which one is on this
 * business's site (an ad account may have the pixels of several sites). What makes no sense is what there is with no record.
 */
export function normalizeConversion(raw) {
  // Of something nobody knows, neither the most for one nor where its code is says anything of a signup.
  const given = isObject(raw) && Object.hasOwn(KINDS, String(raw.kind)) ? raw : {};
  const { kind } = kindOf(given);
  const currency = currencyCode(given.currency);
  const [installed, checked] = [given.installed, given.checked].map((value) => (isObject(value) ? value : null));
  const was = Object.keys(KINDS).filter((other) => other !== kind && amountOf(given.was?.[other], currency) !== null).map((other) => [other, amountOf(given.was[other], currency)]);
  return {
    kind,
    most: amountOf(given.most, currency),
    installed: installed && { where: placeOf(installed.where), how: HOW.includes(installed.how) ? installed.how : 'code', server: installed.server === true, at: when(installed.at) },
    checked: checked && {
      at: when(checked.at),
      pixel_id: /^\d{5,30}$/.test(checked.pixel_id ?? '') ? checked.pixel_id : null,
      active: checked.active === true,
      heard: checked.heard === true,
      browser: count(checked.browser),
      server: count(checked.server),
      from_ads: count(checked.from_ads),
    },
    set_by: ['owner', 'agent'].includes(given.set_by) ? given.set_by : null,
    at: when(given.at),
    ...(currency ? { currency } : {}),
    ...(was.length ? { was: Object.fromEntries(was) } : {}),
    ...(PIXEL_CODE.test(given.pixel ?? '') ? { pixel: given.pixel } : {}),
  };
}

/**
 * The record once somebody has said what counts and the most one may cost. What is left out stays as it was; `most: null`
 * takes back what was said. Another kind is another matter: where its code is and whether TikTok hears it is not known,
 * and the most said for the one before is kept for the ads that still count that one. The pixel is the site's, whatever
 * is counted.
 */
export function chose(record, { kind = record.kind, most, currency = record.currency }, { by = 'owner', at }) {
  const said = most === undefined ? undefined : amountOf(most, currency);
  if (kind === record.kind) return normalizeConversion({ ...record, currency, most: said === undefined ? record.most : said, set_by: by, at });
  const was = { ...record.was, ...(record.most ? { [record.kind]: record.most } : {}) };
  return normalizeConversion({ kind, currency, most: said === undefined ? was[kind] : said, set_by: by, at, was, pixel: record.pixel });
}

/** What the owner would pay at most for one of `kind`, or null when they have not said, or said it of an ad account in another currency. */
export const mostFor = (record, { kind }, currency = null) => (currency && record.currency && record.currency !== currency ? null : record.kind === kind ? record.most : (record.was?.[kind] ?? null));

// ---------------------------------------------------------------- what the site suggests

/**
 * Words of a site's main call to action, in the languages OpenAdStudio writes ads in, without their accents. Whatever is
 * neither to buy, nor to leave one's details, nor to get in touch, nor to download is an account to make.
 */
const SAYS = {
  signup: /\b(?:sign ?up|signup|create|start|get started|try|register|join|empieza|empezar|comienza|crea|crear|prueba|probar|registr\w+|unete|inscri\w+|essay\w+|commenc\w+|creer|demarr\w+|anmeld\w+|starte\w*|teste\w*|loslegen|erstell\w+|iscri\w+|prova|inizia|comincia|comec\w+|experiment\w+|cadastr\w+)\b/,
  purchase: /\b(?:buy|shop|order|purchase|checkout|add to (?:cart|bag|basket)|compra\w*|compre|tienda|carrito|pedido|achet\w+|commande[rz]?|boutique|kauf\w+|bestell\w+|warenkorb|acquist\w+|ordina(?:re|la|lo)?|negozio|encomend\w+|loja)\b/,
  lead: /\b(?:quote|estimate|book|reserve|apply|request|presupuesto|reserva\w*|cita|solicit\w+|devis|reserv\w+|rendez-vous|postul\w+|candidat\w+|angebot|buch\w+|termin|bewerb\w+|preventivo|prenot\w+|appuntamento|orcamento|agend\w+|marcar|marque)\b/,
  contact: /\b(?:call|message|contact\w*|get in touch|talk to|write to|whatsapp|llama\w*|escrib\w+|appel\w+|ecri\w+|anruf\w+|kontakt\w*|schreib\w*|chiama\w*|contatt\w+|scrivi\w*|contat\w+|ligue|fale)\b/,
  download: /\b(?:download\w*|descarg\w+|telecharg\w+|herunterlad\w+|scarica\w*|baix\w+)\b/,
};

/** What a business most likely wants, by the main call to action of its site: the first word of it that says something. */
export function proposeKind(business) {
  const action = String(business?.offer?.main_cta ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const found = Object.entries(SAYS).map(([kind, words]) => [kind, action.search(words)]).filter(([, at]) => at >= 0);
  return found.sort(([, one], [, other]) => one - other)[0]?.[0] ?? 'signup';
}

// ---------------------------------------------------------------- pixels

/** A name without how it is written: TikTok says the same event as `CompleteRegistration`, `Complete registration` and `COMPLETE_REGISTRATION`. */
const bare = (name) => String(name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const KNOWN = new Set(Object.values(KINDS).flatMap(({ event, also }) => [event, ...also].map(bare)));

/** The events of a pixel as Upload-Post lists them (`event_code`, `event_type`, `name`, `optimization_event`), as `[{ event, look_for }]`. */
export function eventsOf(list) {
  const words = (...values) => values.filter((value) => typeof value === 'string' && value.trim()).map((value) => value.trim().slice(0, 80));
  return (Array.isArray(list) ? list : [])
    .slice(0, 200)
    .map((item) => {
      const names = words(item?.event_code, item?.event_type, item?.name);
      // One made from a page or a button has a code of its own there, which says nothing.
      return { event: names.find((name) => KNOWN.has(bare(name))) ?? names[0] ?? null, look_for: words(item?.optimization_event, item?.event_type)[0] ?? null };
    })
    .filter(({ event, look_for }) => event || look_for);
}

/** Whether TikTok says a pixel has heard what is counted: by its name, by the one it had before, or by what an ad looks for. */
export function heard(pixel, kind) {
  const { event, also, look_for } = kindOf(kind);
  const names = [event, ...also, look_for].map(bare);
  return (pixel?.events ?? []).some((one) => [one?.event, one?.look_for].some((name) => name && names.includes(bare(name))));
}

/**
 * Whether TikTok hears what is counted through a pixel. One read from an Upload-Post that does not say its events can
 * only be told to be in use, which has always been enough for a signup.
 */
export const hears = (pixel, kind) => (pixel?.events ? heard(pixel, kind) : kindOf(kind).kind === 'signup' && pixel?.active === true);

/**
 * Of the pixels of an ad account, the one of a business's site: the first of `known` that is there (a pixel's number or
 * its code), or the one that has the name of the site, or the one that heard it, or one in use, or the newest.
 */
export function pixelOf(pixels, kind, { known = [], site = null } = {}) {
  const all = pixels ?? [];
  const named = site ? all.find((pixel) => pixel.name.trim().toLowerCase().replace(/^www\./, '') === site.toLowerCase().replace(/^www\./, '')) : null;
  return known.map((one) => (one ? all.find((pixel) => pixel.id === one || pixel.code === one) : null)).find(Boolean) ?? named ?? all.find((pixel) => heard(pixel, kind)) ?? all.find((pixel) => pixel.active) ?? all[0] ?? null;
}

/** What TikTok counted of a kind, out of a pixel's statistics: `{ browser, server, from_ads }`, each null when it does not say. */
export function countedOf(stats, kind) {
  const { event, also, look_for } = kindOf(kind);
  const names = [event, ...also, look_for].map(bare);
  // The answer is TikTok's own and was never seen here: a list of events, whatever it is called, or an object with one for each.
  const lists = [stats, stats?.data].flatMap((from) => (isObject(from) ? [from.list, from.events, from.event_stats, from.stats, from.statistics] : [from])).filter(Array.isArray);
  const named = (item) => [item?.event, item?.event_name, item?.event_type, item?.event_code, item?.name, item?.optimization_event].some((name) => name && names.includes(bare(name)));
  const rows = lists.flat().flatMap((item) => (Array.isArray(item?.events) ? item.events : [item])).filter(named);
  const sum = (key) => {
    const found = rows.map((row) => Number(row[key] ?? row.statistics?.[key])).filter(Number.isFinite);
    return found.length ? found.reduce((total, value) => total + value, 0) : null;
  };
  return { browser: sum('browser_event_total_count'), server: sum('server_event_total_count'), from_ads: sum('attributed_count') };
}

/** The same in words, or null. The page and their server tell it of the same ones, so the two are never added up. */
export function countedIn({ browser, server, from_ads: ads }) {
  const sides = [browser > 0 && `${browser} from the page`, server > 0 && `${server} from their server`].filter(Boolean);
  return sides.length ? `${sides.join(' and ')} in 30 days${ads === null ? '' : `, ${ads || 'none'} of them from an ad`}` : null;
}

// ---------------------------------------------------------------- what a site runs

/**
 * The line a site runs when it counts. `code`: the pixel's own, so another pixel of the page does not hear it. `value`,
 * `currency` and `id` are what the site calls them: a sale is the same sale by its `id`, however often its page is shown.
 * A signup with no `id` is the short line people have always copied.
 */
export function siteCode(kind, { code = null, id, value, currency } = {}) {
  const { event, money, thing, kind: name } = kindOf(kind);
  const own = id ?? (name === 'signup' ? null : `${thing}.id`);
  const worth = money ? `{ value: ${value ?? `${thing}.total`}, currency: ${currency ?? `${thing}.currency`} }` : '{}';
  return `ttq${code ? `.instance('${code}')` : ''}.track('${event}'${own ? `, ${worth}, { event_id: ${own} }` : ''})`;
}

/** The same as the site's own server sends it to TikTok (its Events API): the body, with what each value has to be. */
export function serverBody(kind, { code = null } = {}) {
  const { event, money, thing } = kindOf(kind);
  return {
    event_source: 'web',
    event_source_id: code ?? 'THE CODE OF THE PIXEL',
    data: [
      {
        event,
        event_time: `<when it happened, in seconds since 1970>`,
        event_id: `<${thing}.id: the same the page sends>`,
        page: { url: '<the address of the page where it happened>' },
        user: { ttclid: '<the ttclid kept with it>', ttp: '<the cookie _ttp>', ip: '<theirs, not the server\'s>', user_agent: '<of their browser>' },
        ...(money ? { properties: { value: 49.9, currency: 'EUR', order_id: `<${thing}.id>` } } : {}),
      },
    ],
  };
}

/** What a banner of cookies needs of TikTok's code. */
const CONSENT = ['holdConsent', 'grantConsent', 'revokeConsent'];
/**
 * TikTok's base code of a pixel, with the calls for a banner of cookies among the ones it can take: one that is not
 * listed there is not a function yet when the page runs it. With `held`, nothing is sent until the banner says so.
 */
export function baseCode(script, { held = false } = {}) {
  const listed = String(script ?? '').replace(/(ttq\.methods\s*=\s*\[)([^\]]*)(\])/, (whole, before, names, after) => {
    const missing = CONSENT.filter((name) => !names.includes(name));
    return `${before}${[names.trim().replace(/,$/, ''), ...missing.map((name) => `"${name}"`)].filter(Boolean).join(',')}${after}`;
  });
  return held && !/holdConsent\(\)/.test(listed) ? listed.replace(/(^[ \t]*)?(ttq\.load\(\s*['"])/m, (whole, indent = '', load) => `${indent}ttq.holdConsent();\n${indent}${load}`) : listed;
}
