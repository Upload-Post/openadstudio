// X Ads and Pinterest Ads as Upload-Post gives them, for fake-services.mjs: what each really answered on the owner's own ad
// accounts (23 and 24 Dec 2026, everything paused), with made-up accounts. Whoever has not been given one is told, as an
// Upload-Post without it does, that it is not switched on.
//
// POST /control/person {"id":"ana","x":{},"pinterest":{}} gives somebody both, all in order. Fields change it:
//   x:          connected, again (sign in again), approval ("ACCEPTED", "UNDER_REVIEW", "REJECTED"), role ("AD_MANAGER"…),
//               fund (false: no card), credit (what the card has left), review ("ACCEPTED", "PENDING", "REJECTED": its ads),
//               film ("ready", "slow", "refuse"), currency, timezone
//   pinterest:  connected, again, roles, posts (false: no profile posts as its owner), barred (it may not advertise yet),
//               board (false: no board for ads), review ("APPROVED", "PENDING", "REJECTED"), film ("ready", "slow", "refuse",
//               "lost": the Pin was made and nobody said), label (false: Pinterest drops one of the two words), currency
import { createHash } from 'node:crypto';

const HOUR = 3_600_000;
const list = (value) => (Array.isArray(value) ? value : []);
const among = (value) => (value === undefined ? null : new Set(String(value).split(',')));
const steady = (seed, low, high) => low + (createHash('sha256').update(seed).digest().readUInt32BE(0) / 2 ** 32) * (high - low);

export class NetworkRefusal extends Error {
  constructor(network, status, message, details = null) {
    super(message);
    Object.assign(this, { status, network, details, code: details?.code ?? null });
  }
  /** As Upload-Post's MCP server words what its API said no to. */
  get said() {
    const path = this.network === 'x' ? 'ads/x/call' : 'ads/pinterest/call';
    return `Upload-Post API POST /uploadposts/${path} failed (${this.status}): ${JSON.stringify({ success: false, message: this.message, ...(this.details ? { details: this.details, code: this.details.code } : {}) })}`;
  }
}
const wants = (action) => ({ status: 'confirmation_required', executed: false, action, next_step: 'Nothing has been sent yet.' });

/** The hours each ad has been on, until now. */
function count(ads, isOn, endsAt, hours = 0) {
  const now = Date.now();
  for (const ad of ads) {
    if (ad.since) ad.hours += Math.max(0, Math.min(now, endsAt(ad)) - ad.since) / HOUR;
    const on = isOn(ad);
    if (on) ad.hours += hours;
    ad.since = on ? now : null;
  }
}
const shownFor = (id, hours, daily) => {
  const spend = Math.round(((daily * hours) / 24) * 100) / 100;
  const impressions = Math.round((spend / steady(`${id} cpm`, 5, 9)) * 1000);
  return { spend, impressions, clicks: Math.round(impressions * steady(`${id} ctr`, 0.006, 0.018)), six: Math.round(impressions * steady(`${id} 6s`, 0.06, 0.14)), two: Math.round(impressions * steady(`${id} 2s`, 0.18, 0.32)), end: Math.round(impressions * steady(`${id} end`, 0.01, 0.05)) };
};

// ---------------------------------------------------------------------- X

const COUNTRIES = { US: 'United States', GB: 'United Kingdom', ES: 'Spain', DE: 'Germany', FR: 'France', CA: 'Canada', MX: 'Mexico', IE: 'Ireland', AU: 'Australia' };

export function xAds(who, { take }) {
  const own = who.x;
  const no = (status, message, details) => { throw new NetworkRefusal('x', status, message, details); };
  const bad = (message) => no(400, message, { code: 'x_ads_error', x_status: 400, x_code: 'INVALID', errors: [{ code: 'INVALID', message }] });
  if (!own) return { x_ads_read: () => no(503, 'X Ads is not enabled.', { code: 'x_ads_disabled' }), manage_x_ads: () => no(503, 'X Ads is not enabled.', { code: 'x_ads_disabled' }) };
  const id = (letters) => `${letters}${(own.made += 1).toString(36)}`;
  const long = () => `21${String(9_000_000_000_000_000 + (own.made += 1))}`;
  const find = (map, key, what) => map.get(key) ?? no(404, `${what} was not found`, { code: 'x_ads_error', x_status: 404, x_code: 'NOT_FOUND' });
  const live = (promoted) => {
    const line = own.lines.get(promoted.line_item_id);
    return line.entity_status === 'ACTIVE' && own.campaigns.get(line.campaign_id).entity_status === 'ACTIVE' && own.review === 'ACCEPTED' && own.fund && Date.parse(line.start_time) <= Date.now() && Date.parse(line.end_time) > Date.now();
  };
  own.count = (hours) => count(own.promoted.values(), live, (one) => Date.parse(own.lines.get(one.line_item_id).end_time), hours);
  const rows = (map, { ids, with_deleted: gone, ...like }) => [...map.values()].filter((row) => (!ids || among(ids).has(row.id)) && (gone || !row.deleted) && Object.entries(like).every(([key, value]) => value === undefined || among(value).has(row[key]))).map((row) => ({ ...row }));
  const once = (params, make) => {
    if (params.idempotency_key && own.keys.has(params.idempotency_key)) no(409, 'A request with this idempotency_key was already sent in the last 10 minutes.', { code: 'duplicate_request' });
    const made = make();
    if (params.idempotency_key) own.keys.add(params.idempotency_key);
    return made;
  };
  const set = (map, what, status) => ({ [`${what}_id`]: key }) => {
    own.count();
    const row = find(map, key, what);
    row.entity_status = status;
    own.count();
    return { [`${what}_id`]: key, status };
  };
  const post = (row) => ({ id: row.id, id_str: row.id, tweet_id: row.id, full_text: row.text, card_uri: row.card_uri ?? null, name: row.name ?? null, nullcast: row.nullcast, user: { screen_name: own.handle, name: own.shop } });
  const reads = {
    accounts: () => ({ accounts: own.connected ? [{ account_id: own.id, name: own.shop, currency: own.currency, timezone: own.timezone, status: own.approval, default: true, reauth_required: own.again }] : [], count: own.connected ? 1 : 0 }),
    account: () => ({ account: { id: own.id, name: own.shop, timezone: own.timezone, approval_status: own.approval } }),
    account_access: () => ({ permissions: [own.role], x_user_id: '1704000000000000001' }),
    funding_instruments: () => ({ funding_instruments: own.fund === null ? [] : [{ id: '16made', type: 'CREDIT_CARD', able_to_fund: own.fund, currency: own.currency, credit_remaining_local_micro: Math.round(own.credit * 1e6), deleted: false }] }),
    promotable_users: () => ({ promotable_users: [{ id: 'pu1', user_id: '1704000000000000001', promotable_user_type: 'FULL', deleted: false }] }),
    targeting_options: ({ kind, params: { q } }) => ({ kind, options: Object.entries(COUNTRIES).filter(([, name]) => name.toLowerCase().includes(String(q).toLowerCase())).map(([code, name]) => ({ name, country_code: code, location_type: 'COUNTRIES', targeting_type: 'LOCATION', targeting_value: `place-${code.toLowerCase()}` })) }),
    campaigns: ({ params }) => ({ campaigns: rows(own.campaigns, { ids: params.ids, with_deleted: params.with_deleted }).map((row) => ({ ...row, reasons_not_servable: [...(row.entity_status === 'PAUSED' ? ['PAUSED_BY_ADVERTISER'] : []), ...(own.fund ? [] : ['FUNDING_PROBLEM'])] })) }),
    line_items: ({ campaign_id, params }) => ({ line_items: rows(own.lines, { campaign_id, ids: params.ids, with_deleted: params.with_deleted }) }),
    promoted_posts: ({ line_item_id, params }) => ({ promoted_posts: rows(own.promoted, { line_item_id, with_deleted: params.with_deleted }).map(({ hours: _, since: __, ...row }) => ({ ...row, approval_status: own.review })) }),
    targeting: ({ line_item_id: line }) => ({ targeting: own.targeting.filter((one) => one.line_item_id === line) }),
    media: ({ media_key: key }) => {
      const media = own.media.get(key) ?? no(404, 'That media is not there any more.', { code: 'media_not_found' });
      media.looks += 1;
      const status = own.film === 'refuse' ? 'failed' : own.film === 'slow' || media.looks < 2 ? 'processing' : 'ready';
      return { media_key: key, status, ...(status === 'processing' ? { check_after_seconds: 5 } : {}), ...(status === 'failed' ? { error: { message: 'The film could not be read' } } : {}) };
    },
    cards: () => ({ cards: [...own.cards.values()] }),
    posts: ({ params: { type = 'all', ids } }) => ({ posts: [...own.posts.values()].filter((row) => (type === 'all' || row.nullcast === (type === 'promoted_only')) && (!ids || among(ids).has(row.id))).map(post) }),
    insights: ({ params: { entity_ids: ids } }) => {
      own.count();
      return { rows: list(String(ids).split(',')).map((line) => {
        const ad = [...own.promoted.values()].find((one) => one.line_item_id === line);
        const done = ad?.hours > 0 ? shownFor(ad.id, ad.hours, own.lines.get(line).daily_budget_amount_local_micro / 1e6) : null;
        const of = (value) => (done ? [value] : null);
        return { id: line, metrics: { impressions: of(done?.impressions), link_clicks: of(done?.clicks), clicks: of((done?.clicks ?? 0) * 2), billed_charge_local_micro: of(Math.round((done?.spend ?? 0) * 1e6)), video_6s_views: of(done?.six), video_views_100: of(done?.end) } };
      }) };
    },
  };
  const writes = {
    connect: () => ({ authorize_url: 'https://ads.x.com/oauth/made-up' }),
    create_campaign: ({ params }) => once(params, () => {
      if (params.funding_instrument_id !== '16made') bad('funding_instrument_id is not valid');
      const row = { id: id('c'), name: params.name, entity_status: 'PAUSED', funding_instrument_id: params.funding_instrument_id, currency: own.currency, deleted: false };
      own.campaigns.set(row.id, row);
      return { campaign_id: row.id, status: 'PAUSED', campaign: row };
    }),
    create_line_item: ({ campaign_id: campaign, params }) => once(params, () => {
      find(own.campaigns, campaign, 'Campaign');
      if (!(Date.parse(params.end_time) > Date.now())) bad(`The end time (${params.end_time}) has expired`);
      if (params.daily_budget_amount_local_micro > params.total_budget_amount_local_micro) bad('Your ad group’s daily budget must be less than your ad group’s total budget.');
      const { idempotency_key: _, ...rest } = params;
      const row = { id: id('l'), campaign_id: campaign, entity_status: 'PAUSED', deleted: false, ...rest };
      own.lines.set(row.id, row);
      return { line_item_id: row.id, status: 'PAUSED', line_item: row };
    }),
    update_line_item: ({ line_item_id: key, params, confirmed }) => {
      if (confirmed !== true && 'total_budget_amount_local_micro' in params) return wants('Changes what it may spend.');
      const row = find(own.lines, key, 'Line item');
      if (params.end_time && !(Date.parse(params.end_time) > Date.now())) bad(`The end time (${params.end_time}) has expired`);
      own.count();
      Object.assign(row, params);
      return { line_item_id: key, line_item: row };
    },
    add_targeting: ({ line_item_id: line, params }) => once(params, () => {
      const made = params.criteria.map((one) => ({ id: id('t'), line_item_id: line, deleted: false, ...(one.targeting_type === 'LOCATION' ? { location_type: 'COUNTRIES' } : {}), ...one }));
      own.targeting.push(...made);
      return { line_item_id: line, targeting: made };
    }),
    upload_media: async ({ params }) => {
      await take(params.media_url, 'video').catch((error) => no(400, error.message, { code: 'media_unreachable' }));
      const key = `13_${long()}`;
      own.media.set(key, { looks: 0 });
      return { media_key: key, status: 'processing' };
    },
    create_card: ({ media_key: key, params }) => once(params, () => {
      if (!(own.media.get(key)?.looks >= 2)) bad('The media is not ready');
      const number = long();
      const row = { id: number, card_uri: `card://${number}`, name: params.name, card_type: 'VIDEO_WEBSITE', deleted: false, components: [{ type: 'MEDIA', media_key: key }, { type: 'DETAILS', title: params.title, destination: { type: 'WEBSITE', url: params.url } }] };
      own.cards.set(row.card_uri, row);
      return { card_uri: row.card_uri, card_id: number };
    }),
    create_post: ({ params }) => once(params, () => {
      if (params.made_with_ai && params.card_uri) bad('The card URI provided is invalid.');
      if (params.card_uri && !own.cards.has(params.card_uri)) bad('The card URI provided is invalid.');
      const row = { id: long(), text: params.text, card_uri: params.card_uri, name: params.name, nullcast: params.promoted_only === true };
      own.posts.set(row.id, row);
      return { post_id: row.id, promoted_only: row.nullcast };
    }),
    promote_posts: ({ line_item_id: line, params, confirmed }) => {
      if (confirmed !== true) return wants('X creates it active.');
      return once(params, () => {
        if (!own.posts.get(params.post_id)?.card_uri) bad(`Tweet : ${params.post_id} not appropriate for objective WEBSITE_CLICKS`);
        const row = { id: id('p'), line_item_id: line, tweet_id: params.post_id, entity_status: 'ACTIVE', deleted: false, hours: 0, since: null };
        own.promoted.set(row.id, row);
        own.count();
        return { line_item_id: line, promoted_posts: [{ id: row.id, line_item_id: line, tweet_id: row.tweet_id, entity_status: 'ACTIVE', approval_status: own.review }] };
      });
    },
    pause_campaign: set(own.campaigns, 'campaign', 'PAUSED'),
    pause_line_item: set(own.lines, 'line_item', 'PAUSED'),
    resume_campaign: ({ confirmed, ...args }) => (confirmed === true ? set(own.campaigns, 'campaign', 'ACTIVE')(args) : wants('It may spend.')),
    resume_line_item: ({ confirmed, ...args }) => (confirmed === true ? set(own.lines, 'line_item', 'ACTIVE')(args) : wants('It may spend.')),
  };
  const door = (table) => async ({ action, params = {}, ...args }) => {
    if (own.again && action !== 'accounts' && action !== 'connect') no(401, 'X has to be connected again.', { code: 'x_ads_reauth_required' });
    if (args.account_id && args.account_id !== own.id) no(404, 'That X ad account is not connected.');
    if (!table[action]) no(400, `Unknown action: ${action}`);
    return structuredClone(await table[action]({ params, ...args }));
  };
  return { x_ads_read: door(reads), manage_x_ads: door(writes) };
}

/** Gives somebody X Ads, or changes the ones they have. */
export function giveX(who, shop, changed) {
  who.x ??= { id: `18made${who.id}`, shop, handle: `${who.id}_shop`, connected: true, again: false, approval: 'ACCEPTED', role: 'ACCOUNT_ADMIN', fund: true, credit: 200, review: 'ACCEPTED', film: 'ready', currency: 'EUR', timezone: 'Europe/Madrid', made: 1000, campaigns: new Map(), lines: new Map(), targeting: [], media: new Map(), cards: new Map(), posts: new Map([['2100000000000000001', { id: '2100000000000000001', text: 'Hello', nullcast: false }]]), promoted: new Map(), keys: new Set(), count() {} };
  who.x.count();
  Object.assign(who.x, changed);
  who.x.count();
}

// ---------------------------------------------------------------- Pinterest

export function pinterestAds(who, { take, publish }) {
  const own = who.pinterest;
  const no = (status, message, details) => { throw new NetworkRefusal('pinterest', status, message, details); };
  if (!own) {
    const off = () => no(503, 'Pinterest Ads is not enabled.', { code: 'pinterest_ads_disabled' });
    return { pinterest_ads_read: off, manage_pinterest_ads: off };
  }
  const id = (front) => `${front}${String((own.made += 1)).padStart(8, '0')}`;
  const live = (ad) => {
    const campaign = own.campaigns.get(ad.campaign_id);
    return [ad, own.groups.get(ad.ad_group_id), campaign].every((one) => one.status === 'ACTIVE') && !own.barred && own.review === 'APPROVED' && campaign.start_time * 1000 <= Date.now() + 1000 && campaign.end_time * 1000 > Date.now();
  };
  own.count = (hours) => count(own.ads.values(), live, (ad) => own.campaigns.get(ad.campaign_id).end_time * 1000, hours);
  const refused = (code, message, name = 'code', as = (one) => [one]) => ({ items: [], errors: [{ index: 0, exceptions: as({ [name]: code, message }) }], born_paused: 1 });
  // What it is only shows some seconds after it is made: the answer to the making says nothing of it.
  const shown = (row, fresh = false) => ({ ...row, hours: undefined, since: undefined, summary_status: fresh ? 'NOT_STARTED' : own.barred ? 'ADVERTISER_DISABLED' : row.status === 'ACTIVE' ? 'RUNNING' : 'PAUSED', ...(row.pin_id ? { review_status: own.review, rejected_reasons: own.review === 'REJECTED' ? ['LANDING_PAGE_BROKEN'] : [], is_pin_deleted: false } : {}) });
  const rows = (map, { entity_statuses: states = 'ACTIVE,PAUSED', campaign_ids, ad_group_ids, order }) => {
    const all = [...map.values()].filter((row) => among(states).has(row.status) && (!campaign_ids || among(campaign_ids).has(row.campaign_id ?? row.id)) && (!ad_group_ids || among(ad_group_ids).has(row.ad_group_id ?? row.id))).map((row) => shown(row));
    return { items: order === 'DESCENDING' ? all.reverse() : all, bookmark: null };
  };
  const reads = {
    accounts: () => ({ accounts: own.connected ? [{ ad_account_id: own.id, name: own.shop, currency: own.currency, owner_username: own.owner, permissions: own.roles, default: true, reauth_required: own.again }] : [] }),
    campaigns: ({ params }) => rows(own.campaigns, params),
    ad_groups: ({ params }) => rows(own.groups, params),
    ads: ({ params }) => rows(own.ads, params),
    insights: ({ params: { ids } }) => {
      own.count();
      return { level: 'ad', rows: [...own.ads.values()].filter((ad) => among(ids).has(ad.id) && ad.hours > 0).map((ad) => {
        const done = shownFor(ad.id, ad.hours, own.campaigns.get(ad.campaign_id).daily_spend_cap / 1e6);
        return { AD_ID: ad.id, SPEND_IN_MICRO_DOLLAR: Math.round(done.spend * 1e6), PAID_IMPRESSION: done.impressions, OUTBOUND_CLICK_1: done.clicks, VIDEO_MRC_VIEWS_1: done.two, TOTAL_VIDEO_P100_COMPLETE: done.end };
      }) };
    },
  };
  const add = (map, row) => (map.set(row.id, row), own.count(), { items: [shown(row, true)], errors: [], born_paused: 0 });
  const put = (map, what, status) => ({ [`${what}_id`]: key }) => {
    const row = map.get(key) ?? no(404, 'It was not found', { code: 'pinterest_ads_error' });
    own.count();
    row.status = status;
    own.count();
    return { status, items: [shown(row)], errors: [] };
  };
  const resume = (map, what) => ({ confirmed, ...args }) => (confirmed === true ? put(map, what, 'ACTIVE')(args) : wants('It may spend.'));
  const writes = {
    connect: () => ({ authorize_url: 'https://www.pinterest.com/oauth/made-up' }),
    create_campaign: ({ params }) => {
      if (params.objective_type !== 'CONSIDERATION') return refused(2306, 'Sorry, optimization goal WEB_CONVERSION requires matched conversions');
      if (params.daily_spend_cap < 990_000) return refused(1509, "Invalid 'spend_cap'");
      if (params.end_time !== undefined && !(params.end_time * 1000 > Date.now())) return refused(1512, 'Campaign end_time must be after start_time.');
      return add(own.campaigns, { id: id('6267'), type: 'campaign', ...params });
    },
    update_campaign: ({ campaign_id: key, params, confirmed }) => {
      if (confirmed !== true && 'daily_spend_cap' in params) return wants('Changes what it may spend.');
      const row = own.campaigns.get(key) ?? no(404, 'It was not found', { code: 'pinterest_ads_error' });
      if (params.end_time > 0 && !(params.end_time * 1000 > Date.now())) return refused(1512, 'Campaign end_time must be after start_time.');
      own.count();
      // -1 takes the end away; null gets a yes and changes nothing.
      Object.assign(row, Object.fromEntries(Object.entries(params).filter(([, value]) => value !== null)));
      if (row.end_time === -1) row.end_time = null;
      return { items: [shown(row)], errors: [] };
    },
    create_ad_group: ({ params }) => {
      const spec = params.targeting_spec ?? {};
      if (!spec.LOCATION?.length && !spec.GEO?.length) return refused(2993, 'A place is needed', 'error_code');
      if (!spec.MINIMUM_AGE !== !spec.MAXIMUM_AGE) return refused(3357, 'Age targeting requires both minimum and maximum age to be specified together', 'error_code');
      if ('budget_in_micro_currency' in params) return refused(2385, 'Ad group budgets should not be set for Campaign Budget Optimization ad groups', 'error_code');
      return add(own.groups, { id: id('2680'), type: 'adgroup', ...params, start_time: null, end_time: null });
    },
    create_ad: ({ params }) => {
      if (!own.pins.has(params.pin_id)) return refused(2949, 'Invalid creative type or creative type/campaign objective type combination.', 'code', (one) => one);
      return add(own.ads, { id: id('6873'), type: 'ad', campaign_id: own.groups.get(params.ad_group_id).campaign_id, hours: 0, since: null, ...params });
    },
    pause_campaign: put(own.campaigns, 'campaign', 'PAUSED'),
    resume_campaign: resume(own.campaigns, 'campaign'),
    resume_ad_group: resume(own.groups, 'ad_group'),
    resume_ad: resume(own.ads, 'ad'),
    api_post: ({ endpoint }) => (endpoint === 'campaign_ad_preview' ? { data: [{ data: { url: 'https://ads.pinterest.com/preview/made-up' } }] } : no(503, 'Closed.', { code: 'pinterest_feature_disabled' })),
  };
  const door = (table) => async ({ action, params = {}, ...args }) => {
    if (own.again && !['accounts', 'connect'].includes(action)) no(401, 'Pinterest has to be connected again.', { code: 'pinterest_ads_reauth_required' });
    if (args.ad_account_id && args.ad_account_id !== own.id) no(404, 'That Pinterest ad account is not connected.');
    if (!table[action]) no(400, `Unknown action: ${action}`);
    return structuredClone(await table[action]({ params, ...args }));
  };
  const KNOWN = ['pinterestBoardId', 'pinterestTitle', 'pinterestDescription', 'pinterestLink', 'pinterestAltText', 'pinterestAiDisclosures', 'pinterestCoverImageUrl'];
  return {
    pinterest_ads_read: door(reads),
    manage_pinterest_ads: door(writes),
    manage_pinterest_api: async ({ endpoint, body }) => {
      if (endpoint !== 'boards' || own.board === false) no(503, 'Not enabled yet.', { code: 'pinterest_feature_disabled' });
      return { endpoint: '/boards', data: { id: '995600000000000001', name: 'Pin exclusivamente publicitario', privacy: 'PROTECTED', is_ads_only: body?.is_ads_only === true, owner: { username: own.owner } } };
    },
    pinterest_api_read: async ({ endpoint }) => {
      if (/^boards\/\d+\/pins$/.test(endpoint)) return { endpoint, data: { items: [...own.pins.values()], bookmark: null } };
      return { endpoint, data: own.pins.get(endpoint.replace('pins/', '')) ?? no(404, 'Pin not found', { code: 'pinterest_api_error' }) };
    },
    /** The film as a Pin. Answers null when it is not one of its own. */
    upload: async ({ platforms, videoPathOrUrl, platformOptions = {}, confirmed }) => {
      if (!list(platforms).includes('pinterest')) return null;
      const lost = Object.keys(platformOptions).filter((key) => !KNOWN.includes(key));
      if (confirmed !== true) return { ...wants('Publishes a video on pinterest.'), ...(lost.length ? { ignored_platform_options: lost } : {}) };
      const key = JSON.stringify([videoPathOrUrl, platformOptions]);
      if (own.sent.has(key)) return { request_id: own.sent.get(key), idempotent_replay: true };
      await take(videoPathOrUrl, 'video');
      const pin = id('9956474');
      const request = publish({ pin, looks: 0 });
      own.sent.set(key, request);
      own.requests.set(request, { pin, looks: 0 });
      own.toMake.set(pin, { id: pin, board_id: platformOptions.pinterestBoardId, title: platformOptions.pinterestTitle, description: platformOptions.pinterestDescription, link: platformOptions.pinterestLink, board_owner: { username: own.owner }, ai_disclosures: { values: platformOptions.pinterestAiDisclosures.slice(0, own.label === false ? 1 : 2) } });
      return { request_id: request, total_platforms: 1 };
    },
    status: async ({ requestId }) => {
      const asked = own.requests.get(requestId);
      if (!asked) return null;
      asked.looks += 1;
      if (own.film === 'slow' || asked.looks < 3) return { status: 'processing', results: [{ platform: 'pinterest', status: 'processing', success: false }] };
      if (own.film !== 'refuse') own.pins.set(asked.pin, own.toMake.get(asked.pin));
      if (own.film === 'refuse') own.sent.clear();
      if (own.film !== 'ready') return { status: 'failed', results: [{ platform: 'pinterest', success: false, error_message: own.film === 'lost' ? 'Pinterest did not answer in time.' : 'The video is too short.' }] };
      return { status: 'completed', results: [{ platform: 'pinterest', success: true, platform_post_id: asked.pin, post_url: `https://www.pinterest.com/pin/${asked.pin}/`, error_message: null }] };
    },
  };
}

/** Gives somebody Pinterest Ads, or changes the ones they have. One of their profiles posts as its owner. */
export function givePinterest(who, shop, changed) {
  who.pinterest ??= { id: '549000000001', shop, owner: `${who.id}shop`, connected: true, again: false, roles: ['OWNER'], posts: true, barred: false, board: true, review: 'APPROVED', film: 'ready', label: true, currency: 'EUR', made: 1000, campaigns: new Map(), groups: new Map(), ads: new Map(), pins: new Map(), toMake: new Map(), sent: new Map(), requests: new Map(), count() {} };
  who.pinterest.count();
  Object.assign(who.pinterest, changed);
  who.pinterest.count();
  // Connected long ago: its name, and no handle.
  if (who.profiles[0]) who.profiles[0].social_accounts.pinterest = who.pinterest.posts ? { handle: '', display_name: who.pinterest.owner, reauth_required: false } : '';
}
