// The alarm clock of an agent, as sums and words. No AI looks at anything by itself: it works when somebody tells it to.
// So whoever runs the ads of a business is called at an address its person gave: when it said that it would look again,
// each morning at the latest, when something happens that should not wait until then, and when they ask for something on
// the dashboard. alarm.mjs keeps it on the disk and does the calling.
//
// It only knocks. What it says is why it calls, in words of this file, and which business to open when it is another: whoever
// comes signs in as always, and reads for itself what there is to do. Pure: no disk, no network, and the time is given.

import { createHash, createHmac } from 'node:crypto';

import { addDays, dayIn, midnight } from './clock.mjs';
import { outdoors } from './files.mjs';
import { UserError } from './workspace.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * - `morning`: the hour of the day, by the clock of the ad account, at which it is called when it did not say another one;
 *   and `rest`, how long after a visit that has to be.
 * - `between`: the least from one call to the next. `asked`: the same for something they asked for by hand.
 * - `again`: how long after a call that changed nothing the next one for the same thing is.
 * - `most`: calls in a day, whatever happens. Each one uses the plan of their person.
 * - `near`: how long after it last did something an agent is taken to be still here.
 * - `come`: how long it has to come before the page says that it did not.
 * - `absent`: how long after it should have come OpenAdStudio takes care of what only loses money (alarm.mjs).
 */
export const WAKE = { morning: 8, rest: 6 * HOUR, between: 30 * MINUTE, asked: 2 * MINUTE, again: [HOUR, 4 * HOUR, 24 * HOUR], most: 12, near: 2 * MINUTE, come: 20 * MINUTE, absent: 26 * HOUR };

// ---------------------------------------------------------------- why

/** Why it is called, as the agent reads it. */
export const WHY = {
  asked: 'they asked for something on the dashboard',
  budget: 'they approved a budget for you to run their ads with',
  refused: 'TikTok turned an ad down',
  broke: 'the ad account has no money left',
  first: 'an ad brought its first sale',
  spent: 'an ad has spent what one result may cost, and has brought none',
  over: 'no ad is on any more',
  video: 'a video is finished',
  answered: 'they answered something you asked them',
  half: 'the last visit to their ads was left halfway',
  time: 'it is when you said you would look again',
  morning: 'it is a new day',
  try: 'they want to see that you come when you are called',
};
const ORDER = Object.keys(WHY);
const inOrder = (codes) => [...new Set(codes)].sort((one, other) => ORDER.indexOf(one) - ORDER.indexOf(other));

/** The same as one sentence. */
const inWords = (why) => {
  const said = inOrder(why).map((code) => WHY[code]).filter(Boolean);
  return said.length > 1 ? `${said.slice(0, -1).join(', ')} and ${said.at(-1)}` : said[0];
};
/** What is said to it. `business`: the id of the one it is for, when it is not the one that is open. */
export function wordsFor(why, { business = null } = {}) {
  const first = business ? `Open their business first: business {"action":"open","id":"${business}"}. ` : '';
  return `OpenAdStudio calls you because ${inWords(why)}. ${first}Call status of OpenAdStudio and do what it says comes next. If you run their ads, that is agency {"action":"begin"}, what it tells you to do, and agency {"action":"end"}. Nobody is here to answer you: decide by yourself and ask nothing.`;
}

/** What they save in their AI for the days to come, as its instructions: the message of a call only says why. */
export const STANDING = 'You run my ads with the tools of OpenAdStudio. Call its tool status first, and do what it says is waiting. When it says that you run my ads by yourself, call agency with {"action":"begin"}, do what it says, and finish with {"action":"end"}. Nobody is here to answer you: decide by yourself and ask me nothing. If a message comes with this, it is OpenAdStudio, and it only says why it calls you.';

// ---------------------------------------------------------------- what happened

/**
 * How things stand, as far as somebody who was not here may want to know: `ads` by launch and name, the finished videos
 * that are no ad yet, and the questions that were answered. Compared with the next one it says what happened.
 */
export const pictureOf = ({ ads = [], videos = [], answered = [] }) => ({
  ads: Object.fromEntries(ads.map(({ id, launch, standing, refused = false, spend = 0, results = null }) => [`${launch}/${id}`, { on: ['running', 'scheduled', 'review', 'broke'].includes(standing), broke: standing === 'broke', refused: Boolean(refused), spend, results }])),
  videos,
  answered,
});

/**
 * What happened from one picture to the next. `most`: what one result may cost, or null when they did not say. `sells`:
 * whether a result is a sale. The first signup of an ad can wait until the morning, and there are many.
 */
export function whatHappened(before, after, { most = null, sells = false } = {}) {
  if (!before) return [];
  const then = (key) => before.ads?.[key] ?? {};
  const now = Object.entries(after.ads);
  const any = (test) => now.some(([key, ad]) => test(ad, then(key)));
  const times = (ad) => (most ? Math.floor((ad.spend ?? 0) / most) : 0);
  return inOrder([
    any((ad, was) => ad.refused && !was.refused) && 'refused',
    any((ad, was) => ad.broke && !was.broke) && 'broke',
    sells && any((ad, was) => ad.results > 0 && !(was.results > 0)) && 'first',
    any((ad, was) => ad.on && ad.results === 0 && times(ad) > times(was)) && 'spent',
    Object.values(before.ads ?? {}).some((ad) => ad.on) && !any((ad) => ad.on) && 'over',
    after.videos.some((video) => !(before.videos ?? []).includes(video)) && 'video',
    after.answered.some((id) => !(before.answered ?? []).includes(id)) && 'answered',
  ].filter(Boolean));
}

// ---------------------------------------------------------------- when

/** The first morning there that is a while after a moment, in milliseconds. */
export function morningAfter(at, zone, { morning, rest } = WAKE) {
  const day = dayIn(zone, at);
  const mornings = [0, 1, 2].map((days) => midnight(addDays(day, days), zone) + morning * HOUR);
  return mornings.find((one) => one >= at + rest);
}

/**
 * When an agent that runs the ads should be here next: when it said, and with ads on the next morning at the latest.
 * `last`: its last visit that ended, `{ began, ended, next }`. `left`: one that nobody ended, `{ began, until }`, `until`
 * being when it is taken to be over. `runs`: since when it may run them.
 */
export function expectedAt({ runs, last = null, left = null, on = false, zone = null }) {
  if (left) return left.until;
  return last ? Math.min(last.next, on ? morningAfter(last.ended, zone) : Number.POSITIVE_INFINITY) : runs;
}

/** Everything there is to call it for, or will be: `[[when, why], …]`. */
function wantsOf({ runs, last, left, on, happened, asked, zone, spread }) {
  const wants = asked ? [[asked, 'asked']] : [];
  if (!runs) return wants;
  if (runs > Math.max(last?.began ?? 0, left?.began ?? 0)) return [...wants, [runs, 'budget']];
  // Whoever began it and went away may have been halfway through something.
  if (left) return [...wants, [left.until, 'half']];
  return [...wants, [last.next + spread, 'time'], ...(on ? [[morningAfter(last.ended, zone) + spread, 'morning']] : []), ...happened.map((code) => [last.ended, code])];
}

/**
 * The next call for one business, `{ at, why, again }`, or null with nothing to call it for. `again`: it was called for
 * some of that before.
 *
 * `runs`, `last`, `left`: as `expectedAt` takes them. `on`: whether any ad is on. `happened`: what did since the last
 * visit. `asked`: since when something they asked for on the dashboard waits. `here`: until when an agent is taken to be
 * at work, and `visit`, until when one is on a visit, of whatever business: it is not called on top of that, but for
 * something they ask for by hand. `called`: the last call, `{ at, misses }`, `misses` being how many in a row changed
 * nothing. `calls`: when each of the last ones was. `spread`: how much later than the hour itself this person is called:
 * everybody's morning begins at the same time.
 */
export function nextCall({ runs = null, last = null, left = null, on = false, happened = [], asked = null, here = 0, visit = 0, called = null, calls = [], zone = null, spread = 0, now }) {
  const wants = wantsOf({ runs, last, left, on, happened, asked, zone, spread });
  if (!wants.length) return null;
  const since = called?.at ?? Number.NEGATIVE_INFINITY;
  const first = (list) => Math.min(...list.map(([when]) => when));
  const old = wants.filter(([when]) => when <= since);
  const fresh = wants.filter(([when]) => when > since);
  // They are at the page, waiting for it: what they ask for by hand does not wait as the rest does.
  const byHand = asked !== null && asked > since;
  const lately = calls.filter((at) => at > now - 24 * HOUR).sort((one, other) => one - other);
  const full = !byHand && lately.length >= WAKE.most ? lately[lately.length - WAKE.most] + 24 * HOUR : 0;
  const at = Math.max(
    Math.min(
      fresh.length ? Math.max(first(fresh), since + (byHand ? WAKE.asked : WAKE.between)) : Number.POSITIVE_INFINITY,
      old.length ? since + WAKE.again[Math.min(Math.max(called?.misses ?? 1, 1), WAKE.again.length) - 1] : Number.POSITIVE_INFINITY
    ),
    here,
    byHand ? 0 : visit,
    full
  );
  return { at, why: inOrder(wants.filter(([when]) => when <= Math.max(at, now)).map(([, code]) => code)), again: old.length > 0 };
}

// ---------------------------------------------------------------- where

/** The address a scheduled task of Claude is started at. Nothing else fits in it. */
const CLAUDE = /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_[A-Za-z0-9_-]{1,80}\/fire$/;
/** The same words under every name that one of them reads. */
const said = ({ text, id, at, why }) => ({ event: 'openadstudio.wake', id, at, why, name: 'OpenAdStudio', text, message: text, prompt: text, context: text });
/** Signed as Standard Webhooks says (standardwebhooks.com): the key is what comes after `whsec_`, or the text itself. */
export function signed({ key, id, at, body }) {
  const secret = /^whsec_/.test(key) ? Buffer.from(key.slice(6), 'base64') : Buffer.from(key, 'utf8');
  const second = String(Math.floor(Date.parse(at) / 1000));
  return { 'webhook-id': id, 'webhook-timestamp': second, 'webhook-signature': `v1,${createHmac('sha256', secret).update(`${id}.${second}.${body}`).digest('base64')}` };
}

/**
 * What an agent may ask to be told of, as MCP Events has it: ChatGPT, OpenClaw and Hermes ask for it by themselves, at
 * `/mcp`, and are told at an address of theirs. It is one thing, with no more in it than why. What is to be done then is
 * what their person told them, and what `status` answers: an event never says it.
 */
export const EVENT = {
  name: 'ads.look',
  description:
    'Somebody has to look at the ads of this person: each morning while they run, when one brings its first sale, when TikTok turns one down, when a video is finished, when they answer something or ask for something on the dashboard. It says why it comes. What there is to do then is what the tool status of OpenAdStudio answers.',
  delivery: ['webhook'],
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  payloadSchema: {
    type: 'object',
    properties: { why: { type: 'string', description: 'What happened, in words.' }, business: { type: ['string', 'null'], description: 'The id of the business it is about, when another one is open: open it first with the tool business.' } },
    required: ['why', 'business'],
    additionalProperties: false,
  },
};

/** What went wrong with what an agent asked of the events, as the protocol says it. */
export const amiss = (code, message, reason = null) => Object.assign(new Error(message), { said: { code, message, ...(reason ? { data: { reason } } : {}) } });
/** Which one is asked for: always the same for the same person, address and event. */
const subscriptionId = (person, url) => `sub_${createHash('sha256').update(JSON.stringify([person, url, EVENT.name, {}])).digest('hex').slice(0, 32)}`;

/** What an agent asks to be told of and where, checked: `{ id, url, key, ttl }`. `key` is null for one that only lets go of it. */
export function subscriptionOf(params, { person, going = false } = {}) {
  const { name, arguments: args = {}, delivery = null, ttlMs = delivery?.ttlMs } = params ?? {};
  if (name !== EVENT.name) throw amiss(-32602, `There is no event of that name. The one there is: ${EVENT.name}.`);
  if (args && Object.keys(args).length) throw amiss(-32602, `${EVENT.name} takes no arguments.`);
  if (delivery?.mode !== 'webhook') throw amiss(-32602, 'It is told at an address, with the mode webhook.');
  let url;
  try {
    ({ url } = addressOf({ url: delivery.url, key: 'any' }));
  } catch (error) {
    throw amiss(-32015, error.message, 'invalid_url');
  }
  const id = subscriptionId(person, url);
  if (going) return { id, url, key: null, ttl: null };
  const key = typeof delivery.secret === 'string' && /^whsec_[A-Za-z0-9+/_-]+=*$/.test(delivery.secret) ? delivery.secret : '';
  const size = Buffer.from(key.slice(6), 'base64').length;
  if (size < 24 || size > 64) throw amiss(-32602, 'The secret has to be whsec_ and from 24 to 64 bytes in base64.');
  return { id, url, key, ttl: Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : null };
}

/**
 * The ones that take a call, by the address: `fits`, what they need a `key` for, and `ask`, the headers and the body of a
 * call. As their own pages say it on 28 Dec 2026. The last one fits any other: Grok Bot, n8n, Make, Zapier.
 */
export const DOORS = {
  claude: {
    name: 'Claude',
    fits: (url) => CLAUDE.test(url.href),
    key: true,
    ask: (call) => ({ headers: { authorization: `Bearer ${call.key}`, 'anthropic-version': '2023-06-01', 'anthropic-beta': 'experimental-cc-routine-2026-04-01' }, body: { text: call.text } }),
  },
  cursor: {
    name: 'Cursor',
    fits: (url) => url.host === 'api2.cursor.sh' && url.pathname.startsWith('/automations/webhook/'),
    key: true,
    ask: (call) => ({ headers: { authorization: `Bearer ${call.key}` }, body: said(call) }),
  },
  openclaw: {
    name: 'OpenClaw',
    fits: (url) => /\/hooks\/agent\/?$/.test(url.pathname),
    key: true,
    ask: (call) => ({ headers: { authorization: `Bearer ${call.key}` }, body: { message: call.text, name: 'OpenAdStudio' } }),
  },
  // Its key signs, and is never sent.
  hermes: {
    name: 'Hermes',
    fits: (url) => /\/webhooks\/[^/]+\/?$/.test(url.pathname),
    key: true,
    signs: true,
    ask: (call) => ({ headers: {}, body: said(call) }),
  },
  // One that asked to be told (EVENT). No address that is pasted is this one's.
  events: {
    name: 'your agent',
    fits: () => false,
    key: true,
    signs: true,
    ask: ({ sub, id, at, why, business }) => ({ headers: { 'x-mcp-subscription-id': sub }, body: { eventId: id, name: EVENT.name, timestamp: at, data: { why: inWords(why), business: business ?? null }, cursor: null } }),
  },
  other: {
    name: 'your agent',
    fits: () => true,
    signs: true,
    ask: (call) => ({ headers: call.key ? { authorization: `Bearer ${call.key}` } : {}, body: said(call) }),
  },
};
const doorOf = (url) => Object.entries(DOORS).find(([, { fits }]) => fits(url))[0];

/**
 * What they pasted, as it is kept: `{ door, url, key }`. The address has to be of the open internet, and with https. The
 * key comes in any of the ways it is copied: alone, or as the whole line of its header.
 */
export function addressOf({ url, key = null } = {}) {
  const text = typeof url === 'string' ? url.trim() : '';
  if (!text || text.length > 2000 || !URL.canParse(text)) throw new UserError('Paste the whole address, from https:// on.');
  const address = new URL(text);
  if (address.protocol !== 'https:' || address.username || address.password) throw new UserError('The address has to begin with https://.');
  if (address.port || !outdoors(address.href)) throw new UserError('That address is of a computer or of its own network. OpenAdStudio can only call one that is on the internet.');
  const secret = typeof key === 'string' ? key.trim().replace(/^authorization\s*:\s*/i, '').replace(/^bearer\s+/i, '') : '';
  if (secret.length > 2000 || /[^\x21-\x7e]/.test(secret)) throw new UserError('That key has something in it that no key has. Copy it again.');
  const door = doorOf(address);
  if (DOORS[door].key && !secret) throw new UserError(`${DOORS[door].name} needs its key as well.`);
  return { door, url: address.href, key: secret || null };
}

/**
 * One call, ready to go: `{ headers, body }`. `id` is the same for the same call sent twice. `old`: the key it had until a
 * moment ago, for one that changes it: it is signed with both.
 */
export function callOf({ door, key, old = null, sub = null }, { text, id, at, why, business = null }) {
  const { ask, signs } = DOORS[door];
  const { headers, body } = ask({ key, sub, text, id, at, why, business });
  const sign = (one) => signed({ key: one, id, at, body: JSON.stringify(body) });
  const both = old ? { 'webhook-signature': `${sign(key)['webhook-signature']} ${sign(old)['webhook-signature']}` } : {};
  return { headers: { ...headers, ...(signs && key ? { ...sign(key), ...both } : {}) }, body };
}

/** How a call went, from what they answered: `{ ok, words, link }`, `words` for the person when it did not. `link`: where its work can be seen, when they say it. */
export function answerTo(door, { status, text }, name = DOORS[door].name) {
  if (status >= 200 && status < 300) {
    // Only the address of Claude's own page of that work: nothing else of an answer is ever shown.
    const link = door === 'claude' ? (/"claude_code_session_url"\s*:\s*"(https:\/\/claude\.ai\/code\/[A-Za-z0-9_-]{1,120})"/.exec(text ?? '')?.[1] ?? null) : null;
    return { ok: true, words: null, link };
  }
  const who = name === 'your agent' ? 'Your agent' : name;
  const words =
    door === 'events' && status < 500 && status !== 429 ? `${who} does not listen there any more. Tell it again to watch OpenAdStudio.`
    : status === 401 || status === 403 ? `${who} says that the key is not good. Paste it again.`
    : status === 404 || status === 410 ? `${who} says that there is nothing at that address any more. Paste the new one.`
    : status === 429 ? `${who} has been called too often for now. OpenAdStudio tries again later.`
    : status >= 300 && status < 400 ? 'That address sends to another one. Paste the one it ends at.'
    : status >= 500 ? `${who} could not take the call. OpenAdStudio tries again later.`
    : `${who} did not take the call (${status}). Look at the address and at its key.`;
  return { ok: false, words, link: null };
}
