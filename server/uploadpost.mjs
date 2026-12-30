import { createReadStream, readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';

import { UPLOAD_POST_MCP, cloud, helping } from './config.mjs';
import { KINDS, eventsOf } from './conversions.mjs';
import { borrow, safeAddress } from './files.mjs';
import { McpError, openMcp } from './mcp-client.mjs';
import { uploadPostAuthorization, uploadPostConnection } from './oauth.mjs';
import { UserError } from './workspace.mjs';

/**
 * What OpenAdStudio asks of Upload-Post once there is a video: put it in the ad
 * account (or publish it as a TikTok post), build the ads around it, and read
 * what they did. All of
 * it goes through Upload-Post's MCP server, which takes the sign-in or an API
 * key alike.
 *
 * Nothing here decides to publish or to spend. Every ad object is created
 * paused; `resume` and a later end (`smart.updateAdgroup`) are the calls that
 * let money move, and their caller is the one that asked the user first.
 */

const CALL_TIMEOUT_MS = 90_000;
/** A finished cut is a few megabytes; anything near this is not one of ours. */
export const MAX_VIDEO_BYTES = 300 * 1024 * 1024;

export class UploadPostError extends Error {
  constructor(message, { status = null, code = null, details = null } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    // What X or Pinterest said beside it, as it came: only their calls bring it (readRefusal).
    this.details = details;
  }
}

const short = (value, max = 300) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const unwrap = (payload) => (payload?.result && typeof payload.result === 'object' ? payload.result : payload);
const text = (value, max = 200) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);
const id = (value) => (typeof value === 'string' || typeof value === 'number' ? String(value).slice(0, 80) : null);
/** How far back the audience of who did something on the site looks, in days: the most of TikTok's 7, 14, 30, 60, 90 and 180. */
const AUDIENCE_DAYS = 180;
/**
 * How TikTok is told that an ad shows something made with AI: it then marks the ad as such. A field of the creative, in
 * its plain ads (`/ad/create/`, `creatives[]`) and in Smart+ ones (`/smart_plus/ad/create/`, `creative_info`).
 */
export const AI_LABEL = { aigc_disclosure_type: 'SELF_DISCLOSURE' };
/** TikTok's number for an audience or an interest, as text. One that came as a number too long to be exact is left out. */
export const TARGET_ID = /^\d{1,30}$/;
const targetId = (value) => ((typeof value === 'string' && TARGET_ID.test(value)) || (Number.isSafeInteger(value) && value > 0) ? String(value) : null);

/**
 * What the API said when it refused, read out of the tool's error text:
 * "Upload-Post API GET /… failed (404): {"success":false,"message":"…","code":"…"}".
 */
export function readRefusal(error) {
  const raw = String(error?.detail ?? error?.message ?? '');
  const status = Number(/failed \((\d{3})\)/.exec(raw)?.[1]) || error?.status || null;
  const code = /"code"\s*:\s*"([a-z0-9_]+)"/i.exec(raw)?.[1] ?? null;
  let message = /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(raw)?.[1] ?? null;
  if (message) {
    try {
      message = JSON.parse(`"${message}"`);
    } catch {
      // keep it as it came
    }
  }
  const said = { status, code, message: short(message ?? raw) || 'Upload-Post refused the request.' };
  // X's and Pinterest's calls answer with more, and what is done next goes by it: whether the account is gone or only not
  // connected, how long to wait, that the same was asked before.
  if (!/\/ads\/(x|pinterest)\/|\/pinterest\/api\//.test(raw)) return said;
  let whole = null;
  try {
    whole = JSON.parse(raw.slice(raw.indexOf('): ') + 3));
  } catch {
    return said;
  }
  const details = whole?.details && typeof whole.details === 'object' ? whole.details : null;
  const named = [details?.code, whole?.code, whole?.error_code].find((one) => typeof one === 'string') ?? code;
  return { status, code: named, message: short(whole?.message ?? whole?.error ?? said.message) || said.message, details };
}

/** Upload-Post turned a call down for its sign-in: not TikTok, X or Pinterest for the one of the ad account. */
function isUnsigned(error) {
  if (!(error instanceof McpError)) return false;
  const { status, code } = readRefusal(error);
  return status === 401 && !/_ads_reauth_required$/.test(code ?? '');
}

/**
 * What went wrong with a call, in words: what the API said when it refused, that the sign-in no longer holds, or that no
 * answer came (`no_answer`). An error that is OpenAdStudio's own stays as it is.
 */
function told(error) {
  const lost = error?.name === 'TimeoutError' || (error instanceof TypeError && /^(fetch failed|terminated)$/.test(error.message));
  if (!lost && !(error instanceof McpError)) return error;
  const { status, code, message, details = null } = lost ? { status: null } : readRefusal(error);
  if (isUnsigned(error)) return new UploadPostError('Connect Upload-Post again, in Connections.', { status });
  // Not the API with a reason: the server in front of it with a number, or nobody.
  const silent = lost || (error.detail === null && (status || /^No answer|handshake/.test(error.message)));
  if (silent) return new UploadPostError('Upload-Post did not answer.', { status, code: status && status < 500 ? null : 'no_answer' });
  return new UploadPostError(message, { status, code, details });
}

/** A write that may have been done all the same: its answer never came, or the same was asked a moment ago. */
export const unsure = ({ code, message }) => ['write_outcome_unknown', 'duplicate_request', 'no_answer'].includes(code) || /duplicate request/i.test(message);
/** TikTok or Upload-Post said no, so nothing was made: not a limit of calls, and not an answer that leaves it in doubt. */
export const refused = (error) => !unsure(error) && (error.status === 503 || (error.status >= 400 && error.status < 500 && ![409, 429].includes(error.status)));
/** Nothing was done, for sure: it was refused, or stopped at a limit of calls. After any other error it may have been. */
export const undone = (error) => error.status === 429 || refused(error);

/** How many objects TikTok gives in one page, and how many ids it takes in one asking. */
const MOST = 100;
const partsOf = (ids, most = MOST) => Array.from({ length: Math.ceil(ids.length / most) }, (_, at) => ids.slice(at * most, (at + 1) * most));
/**
 * Every object of a list, a page after another while they come full: an ad that is left out reads as deleted, and nobody
 * turns it off. `ask` gets what to add to the asking: nothing for the first page.
 */
async function everyPage(ask) {
  const all = new Map();
  for (let page = 1; page <= 50; page += 1) {
    const items = await ask(page > 1 ? { page } : {});
    const before = all.size;
    for (const item of items) all.set(JSON.stringify(item), item);
    if (items.length < MOST || all.size === before) break;
  }
  return [...all.values()];
}

/** The calls to action TikTok takes, for the ones a plan may ask for. */
const TIKTOK_CTA = { DOWNLOAD: 'DOWNLOAD_NOW', WATCH_MORE: 'WATCH_NOW' };
export const tiktokCallToAction = (value) => TIKTOK_CTA[value] ?? value ?? 'LEARN_MORE';

/** Only a page of TikTok itself is opened to connect an ad account. */
function tiktokPage(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && (url.hostname === 'tiktok.com' || url.hostname.endsWith('.tiktok.com'))) return url.href;
  } catch {
    // fall through
  }
  return null;
}

const READS = new Set(['accounts', 'account', 'identities', 'spark_posts', 'campaigns', 'adgroups', 'ads', 'insights', 'locations', 'pixels', 'audiences', 'interests', 'smart_plus_list_campaigns', 'smart_plus_list_adgroups', 'smart_plus_list_ads', 'reporting_get_reviews', 'creative_list_cta_recommendations', 'api_get', 'measurement_get_pixel_stats']);

function client(call, fetchImpl) {
  const ask = async (tool, args = {}, options = {}) => {
    let answer;
    try {
      answer = unwrap(await call(tool, args, options));
    } catch (error) {
      throw told(error);
    }
    // Asked without `confirmed` for something that wants it, Upload-Post answers without an error and does nothing.
    if (answer?.executed === false && answer.status === 'confirmation_required') throw new UploadPostError('Upload-Post wanted a confirmation, so nothing was done.', { status: 400, code: 'confirmation_required', details: answer });
    return answer;
  };
  const ads = (action, fields = {}) => ask(READS.has(action) ? 'tiktok_ads_read' : 'manage_tiktok_ads', { action, ...fields });
  const on = (advertiser, params) => ({ ...(advertiser ? { advertiser_id: advertiser } : {}), ...(params ? { params } : {}) });

  return {
    /** One call as it is, for the networks that have a module of their own (x-ads.mjs, pinterest-ads.mjs). */
    ask,

    /** The account behind the connection: its plan decides whether TikTok can be published to. */
    async account() {
      const me = await ask('get_account_info');
      return { plan: text(me?.plan, 60) ?? '' };
    },

    /** The profiles of the account, each with its TikTok account when one is connected. */
    async profiles() {
      const answer = await ask('list_users');
      return (Array.isArray(answer?.profiles) ? answer.profiles : [])
        .map((profile) => {
          const tiktok = profile?.social_accounts?.tiktok;
          const username = text(profile?.username, 120);
          if (!username) return null;
          return {
            username,
            tiktok: tiktok && typeof tiktok === 'object' ? { handle: text(tiktok.handle, 120), name: text(tiktok.display_name, 120), reconnect: tiktok.reauth_required === true } : null,
          };
        })
        .filter(Boolean);
    },

    /** The TikTok ad accounts connected in Upload-Post. None connected is an empty list, not an error. */
    async adAccounts() {
      let answer;
      try {
        answer = await ads('accounts');
      } catch (error) {
        if (error instanceof UploadPostError && error.status === 404) return [];
        throw error;
      }
      return (Array.isArray(answer?.accounts) ? answer.accounts : [])
        .map((account) => ({
          id: id(account?.advertiser_id),
          name: text(account?.name, 160) ?? 'TikTok ad account',
          currency: text(account?.currency, 8) ?? '',
          // Where its days begin and end ("Etc/GMT-1" is an hour ahead of UTC): TikTok counts a budget a day by them.
          timezone: text(account?.timezone, 60),
          default: account?.default === true,
          reconnect: account?.reauth_required === true,
          profiles: Array.isArray(account?.profiles) ? account.profiles.map((name) => text(name, 120)).filter(Boolean) : [],
        }))
        .filter((account) => account.id);
    },

    /** The page of TikTok where the user connects an ad account, or null when Upload-Post gave none. */
    async connectUrl(profile) {
      const answer = await ads('connect', { params: profile ? { profile_username: profile } : {} });
      return tiktokPage(answer?.authorize_url);
    },

    /** The TikTok accounts an ad account can advertise as. */
    async identities(advertiser) {
      const answer = await ads('identities', on(advertiser, { page_size: 100 }));
      return (Array.isArray(answer?.identities) ? answer.identities : [])
        // `bc`: the business center that lent the account to the ad account. TikTok refuses an ad as a BC_AUTH_TT
        // identity without it ("Invalid identity_authorized_bc_id", 15 Dec 2026).
        .map((item) => ({ id: id(item?.identity_id), type: text(item?.identity_type, 40) ?? 'TT_USER', name: text(item?.display_name ?? item?.user_name ?? item?.identity_name, 120), ...(/^\d{5,30}$/.test(String(item?.identity_authorized_bc_id ?? '')) ? { bc: String(item.identity_authorized_bc_id) } : {}) }))
        .filter((item) => item.id);
    },

    /** The latest posts of one of those TikTok accounts: `item_id` is what an ad points at. */
    async posts(advertiser, identity) {
      const answer = await ads('spark_posts', on(advertiser, { ...identityFields(identity), count: 20 }));
      return (Array.isArray(answer?.posts) ? answer.posts : []).map((post) => ({ id: id(post?.item_id), text: text(post?.text, 2200) ?? '', seconds: Number.isFinite(post?.duration) ? post.duration : null })).filter((post) => post.id);
    },

    /**
     * The pixels of an ad account, newest first: what tells TikTok who signed up or bought on the site. `active` is
     * TikTok saying it heard from the site lately; `script` is the code the site needs; `events` what it has heard
     * (conversions.mjs), when Upload-Post says it. `null` when Upload-Post cannot say (one from before it read pixels, or
     * TikTok refusing the read): that is not "no pixel".
     */
    async pixels(advertiser) {
      let answer;
      try {
        answer = await ads('pixels', on(advertiser));
      } catch (error) {
        if (error instanceof UploadPostError) return null;
        throw error;
      }
      return (Array.isArray(answer?.pixels) ? answer.pixels : [])
        .map((item) => ({ id: id(item?.pixel_id), code: text(item?.pixel_code, 40), name: text(item?.name, 80) ?? 'Pixel', active: item?.active === true, script: typeof item?.script === 'string' && item.script.length <= 8000 ? item.script : null, ...(Array.isArray(item?.events) ? { events: eventsOf(item.events) } : {}) }))
        .filter((item) => PIXEL_ID.test(item.id ?? ''));
    },

    /**
     * What TikTok heard through a pixel between two days (30 at most, in UTC), as it answers it: conversions.mjs
     * `countedOf` reads it. `null` when it cannot say.
     */
    async pixelStats(advertiser, { pixel, start, end }) {
      return ads('measurement_get_pixel_stats', on(advertiser, { pixel_id: pixel, date_range: { start_date: start, end_date: end } })).catch((error) => {
        if (error instanceof UploadPostError) return null;
        throw error;
      });
    },

    /**
     * The audiences of an ad account an ad group can be aimed at (people the pixel saw, a customer list, people like
     * them), as TikTok lists them, with how many people each holds. `ready` is TikTok saying one can be used: a new or small one cannot yet. `null`
     * when Upload-Post cannot say, which is not "no audience".
     */
    async audiences(advertiser) {
      let answer;
      try {
        answer = await ads('audiences', on(advertiser, { page_size: 100 }));
      } catch (error) {
        if (error instanceof UploadPostError) return null;
        throw error;
      }
      return (Array.isArray(answer?.audiences) ? answer.audiences : [])
        .map((item) => ({
          id: targetId(item?.audience_id),
          name: text(item?.name, 80) ?? 'Audience',
          size: Number.isFinite(item?.cover_num) && item.cover_num > 0 ? Math.round(item.cover_num) : null,
          alike: /lookalike/i.test(String(item?.audience_type ?? '')),
          ready: item?.is_valid === true && item?.is_expired !== true,
        }))
        .filter((item) => item.id);
    },

    /**
     * A new audience of the people a pixel saw do one thing (`event`: a kind's `audience`, conversions.mjs) in the last
     * `days`: TikTok's audience by rule, of type PIXEL. Free. TikTok fills it in the hours after, and can aim at it once
     * it holds about 1,000 people. Returns its number.
     */
    async createEventAudience(advertiser, { name, pixel, event, days = AUDIENCE_DAYS }) {
      const rule = { event_source_ids: [pixel], retention_days: days, filter_set: { operator: 'OR', filters: [{ field: 'EVENT', operator: 'EQ', value: event }] } };
      const answer = await ads('audiences_create_rule_audience', on(advertiser, { custom_audience_name: name, audience_type: 'PIXEL', rule_spec: { inclusion_rule_set: { operator: 'OR', rules: [rule] } } }));
      const made = targetId(answer?.custom_audience_id ?? answer?.audience?.custom_audience_id);
      if (!made) throw new UploadPostError('TikTok did not return the new audience.');
      return made;
    },

    /** A new audience of people like the ones in `source`, in `countries`. Free. Returns its number. */
    async createAlikeAudience(advertiser, { name, source, countries }) {
      const answer = await ads('create_lookalike_audience', on(advertiser, { name, source_audience_id: source, countries, audience_size: 'BALANCED' }));
      const made = targetId(answer?.custom_audience_id ?? answer?.audience_id);
      if (!made) throw new UploadPostError('TikTok did not return the new audience.');
      return made;
    },

    /** TikTok's broad interests (the first level of its list), to show an ad only to people into them. Empty when it cannot say. */
    async interests(advertiser, language = 'en') {
      const answer = await ads('interests', on(advertiser, { language })).catch((error) => {
        if (error instanceof UploadPostError) return null;
        throw error;
      });
      return (Array.isArray(answer?.interest_categories) ? answer.interest_categories : [])
        .filter((item) => Number(item?.level) === 1)
        .map((item) => ({ id: targetId(item?.interest_category_id), name: text(item?.name, 60) }))
        .filter((item) => item.id && item.name)
        .slice(0, 40);
    },

    /** A new pixel in the ad account. It measures nothing until its code is on the site. */
    async createPixel(advertiser, name) {
      const answer = await ads('create_pixel', on(advertiser, { name }));
      const made = id(answer?.pixel_id);
      if (!PIXEL_ID.test(made ?? '')) throw new UploadPostError('TikTok did not return the new pixel.');
      return { id: made, code: text(answer?.pixel_code, 40), name };
    },

    /** The countries TikTok delivers a goal to, as ISO codes. */
    async countries(advertiser, goal = 'traffic') {
      const answer = await ads('locations', on(advertiser, { goal }));
      return (Array.isArray(answer?.countries) ? answer.countries : []).map((item) => text(item?.country, 2)?.toUpperCase()).filter(Boolean);
    },

    /**
     * TikTok's own number for each of `codes` (ISO countries), in the same order: what a Smart+ ad group is aimed at
     * (`location_ids`), where the plain one takes the codes. A code TikTok does not list is left out.
     */
    async locationIds(advertiser, codes) {
      const answer = await ads('locations', on(advertiser, { goal: 'traffic' }));
      const known = new Map((Array.isArray(answer?.countries) ? answer.countries : []).map((item) => [text(item?.country, 2)?.toUpperCase(), targetId(item?.location_id)]));
      return codes.map((code) => known.get(code)).filter(Boolean);
    },

    /** Puts a local video (or, with `mediaType: 'image'`, a picture) where Upload-Post can take it from. Returns its temporary address. */
    async stage(file, { contentType = 'video/mp4', mediaType = 'video' } = {}) {
      return borrow(file, async (here) => {
        const { size } = statSync(here);
        if (size > MAX_VIDEO_BYTES) throw new UploadPostError(`${basename(file)} is too large to upload.`);
        const created = await ask('create_media_upload', { filename: basename(file), contentType, contentLength: size, mediaType, source: 'openadstudio' });
        const target = followed(created?.upload_url);
        const uploadId = id(created?.upload_id);
        if (!target || !uploadId) throw new UploadPostError('Upload-Post gave no place to put the video.');
        // The address is signed for this one file: it takes no Authorization header. A server that works for many people at
        // once sends the file as it reads it, and to that address alone.
        const sent = cloud() ? { redirect: 'error', duplex: 'half', body: createReadStream(here) } : { body: readFileSync(here) };
        const headers = { ...stageHeaders(contentType, created.headers), ...(cloud() ? { 'content-length': String(size) } : {}) };
        // One that fails halfway would leave the file open.
        const put = await fetchImpl(target, { method: 'PUT', headers, ...sent, signal: AbortSignal.timeout(10 * 60_000) }).finally(() => sent.body.destroy?.());
        if (!put.ok) throw new UploadPostError(`The upload of ${basename(file)} failed (HTTP ${put.status}).`);
        const done = await ask('complete_media_upload', { uploadId });
        const address = followed(done?.media_url);
        if (!address) throw new UploadPostError('Upload-Post did not confirm the upload.');
        return address;
      });
    },

    /**
     * Publishes a staged video as a public TikTok post, labelled as AI-generated. `confirmed`: the owner said yes to
     * this launch, and the page told them its videos would be public. Returns the request to follow with `status`.
     */
    async publish({ profile, caption, mediaUrl }) {
      const answer = await ask('upload_video', {
        user: profile,
        platforms: ['tiktok'],
        title: caption,
        videoPathOrUrl: mediaUrl,
        asyncUpload: true,
        platformOptions: { tiktokIsAiGenerated: true, tiktokPrivacyLevel: 'PUBLIC_TO_EVERYONE' },
        confirmed: true,
      });
      const requestId = id(answer?.request_id);
      // A small video can be published before the call returns: then the result is already here.
      return { request_id: requestId, result: requestId ? null : readPublished(answer) };
    },

    /** Where a publish request is: `{ state: 'working' | 'published' | 'inbox' | 'failed', post_id, url, error }`. */
    async status(requestId) {
      return readPublished(await ask('get_status', { requestId }));
    },

    /** Puts a staged video in the ad account's library, for an ad-only post. Nothing is published. Returns its `video_id`. */
    async uploadVideo(advertiser, url, name) {
      const answer = await ads('upload_video', on(advertiser, { video_url: url, file_name: name }));
      const made = id(answer?.video_id);
      if (!made) throw new UploadPostError('TikTok did not return the uploaded video.');
      return made;
    },

    /** Puts a staged picture in the ad account's library, the cover of an ad-only post. Returns its `image_id`. */
    async uploadImage(advertiser, url, name) {
      const answer = await ads('upload_image', on(advertiser, { image_url: url, file_name: name }));
      // Image ids carry a slash ("ad-site-i18n-sg/2026…").
      const made = typeof answer?.image_id === 'string' && /^[\w.:/-]{1,128}$/.test(answer.image_id) && !answer.image_id.includes('..') ? answer.image_id : null;
      if (!made) throw new UploadPostError('TikTok did not return the uploaded cover.');
      return made;
    },

    createCampaign: (advertiser, params) => ads('create_campaign', on(advertiser, params)).then((answer) => id(answer?.campaign_id)),
    createAdgroup: (advertiser, params) => ads('create_adgroup', on(advertiser, params)).then((answer) => id(answer?.adgroup_id)),
    createAd: (advertiser, params) => ads('create_ad', on(advertiser, params)).then((answer) => id(answer?.ad_id ?? answer?.ad_ids?.[0])),

    /**
     * The ad `createAd` makes of an uploaded video, told to TikTok as made with AI. Upload-Post's own `create_ad` has no
     * field for the label and leaves out what it does not know, so this goes through its way to TikTok's own operations
     * (`api_call`), which sends the body on as it is: the same creative `create_ad` writes, and the label. Not for an ad
     * with a pixel: TikTok takes that one as a number, too long to be written exactly from here.
     */
    async createLabelledAd(advertiser, { adgroup_id: group, name, landing_page_url: url, call_to_action: button, video_id: video, image_id: image, ad_text: said, identity_id, identity_type, identity_authorized_bc_id: bc, idempotency_key: key }) {
      const creative = { ad_name: name, ...identityFields({ id: identity_id, type: identity_type, bc }), ad_format: 'SINGLE_VIDEO', video_id: video, image_ids: [image], ad_text: said, call_to_action: button, landing_page_url: url, operation_status: 'DISABLE', ...AI_LABEL };
      const answer = await ads('api_call', { ...on(advertiser, { adgroup_id: group, creatives: [creative], idempotency_key: key }), endpoint: 'ad/create', method: 'POST' });
      return id(answer?.data?.ad_ids?.[0] ?? answer?.ad_ids?.[0]);
    },

    /** The objects TikTok has under a campaign or an ad group, as TikTok returns them. */
    list: (level, advertiser, filter = {}) =>
      everyPage(async (page) => {
        const answer = await ads(level, { ...on(advertiser, { page_size: MOST, ...page }), ...filter });
        return Array.isArray(answer?.[level]) ? answer[level] : [];
      }),

    /** Lets an object run. This is the call that can spend: the user approved it before it is made. */
    resume: (level, objectId, advertiser) => ads(`resume_${level}`, { ...on(advertiser), [`${level}_id`]: objectId, confirmed: true }),
    pause: (level, objectId, advertiser) => ads(`pause_${level}`, { ...on(advertiser), [`${level}_id`]: objectId }),

    /**
     * TikTok's Upgraded Smart+, the campaigns that look for what the business counts on its site: the same three levels
     * on routes of their own, with TikTok's own parameter names. Upload-Post creates each one paused; `operation_status`
     * says so anyway.
     */
    smart: {
      createCampaign: (advertiser, params) => ads('smart_plus_create_campaign', on(advertiser, { ...params, operation_status: 'DISABLE' })).then((answer) => id(answer?.campaign_id ?? answer?.campaign?.campaign_id)),
      createAdgroup: (advertiser, params) => ads('smart_plus_create_adgroup', on(advertiser, { ...params, operation_status: 'DISABLE' })).then((answer) => id(answer?.adgroup_id ?? answer?.adgroup?.adgroup_id)),
      createAd: (advertiser, params) => ads('smart_plus_create_ad', on(advertiser, { ...params, operation_status: 'DISABLE' })).then((answer) => id(answer?.ad_id ?? answer?.smart_plus_ad_id ?? answer?.ad?.smart_plus_ad_id)),
      /** The objects of one level, as TikTok lists them, narrowed by TikTok's `filtering`. */
      async list(level, advertiser, filtering = {}) {
        const [many] = Object.entries(filtering).filter(([, ids]) => Array.isArray(ids) && ids.length > MOST);
        const all = [];
        for (const part of many ? partsOf(many[1]).map((ids) => ({ ...filtering, [many[0]]: ids })) : [filtering]) {
          all.push(...(await everyPage(async (page) => {
            const answer = await ads(`smart_plus_list_${level}`, on(advertiser, { filtering: part, page_size: MOST, ...page }));
            const items = answer?.[level] ?? answer?.list;
            return Array.isArray(items) ? items : [];
          })));
        }
        return all;
      },
      resume: (level, objectId, advertiser) => ads(`smart_plus_resume_${level}`, { ...on(advertiser), [`${level}_id`]: objectId, confirmed: true }),
      pause: (level, objectId, advertiser) => ads(`smart_plus_pause_${level}`, { ...on(advertiser), [`${level}_id`]: objectId }),
      /** Changes an ad group that exists: here, only until when it runs. More days are more money, so its caller asked the user first. */
      updateAdgroup: (advertiser, adgroupId, params) => ads('smart_plus_update_adgroup', { ...on(advertiser, params), adgroup_id: adgroupId }),
      /**
       * The buttons TikTok may put on an ad that looks for what `kind` is (conversions.mjs). Such an ad on TikTok runs as
       * a TikTok account (TikTok no longer takes any other there), and TikTok then wants a set of buttons it chooses
       * among (a "dynamic CTA", `call_to_action_id`) rather than one: the ones TikTok recommends for this ad account that
       * fit, made into a portfolio. Free: it is an asset of the ad account, not an ad.
       */
      async buttons(advertiser, { language, countries, url, kind = KINDS.signup }) {
        const answer = await ads('creative_list_cta_recommendations', on(advertiser, { new_version: true, objective_type: 'WEB_CONVERSIONS', promotion_type: 'WEBSITE', optimization_goal: 'CONVERT', ...(language ? { language } : {}), ...(countries?.length ? { region_codes: countries } : {}), ...(url ? { landing_page_url: url } : {}) }));
        // Upload-Post names the list `cta_recommendations` (17 Dec 2026); TikTok itself, `recommend_assets`.
        const listed = [answer?.cta_recommendations, answer?.recommend_assets].find(Array.isArray) ?? [];
        const content = fittingButtons(
          listed
            .map((item) => ({ asset_content: text(item?.asset_content, 60), asset_ids: (Array.isArray(item?.asset_ids) ? item.asset_ids : []).map(targetId).filter(Boolean) }))
            .filter((item) => item.asset_content && item.asset_ids.length),
          kind.buttons
        );
        if (!content.length) throw new UploadPostError('TikTok recommended no button for these ads.');
        const made = await ads('creative_create_portfolio', on(advertiser, { creative_portfolio_type: 'CTA', portfolio_content: content }));
        const portfolio = targetId(made?.creative_portfolio_id);
        if (!portfolio) throw new UploadPostError('TikTok did not return the set of buttons.');
        return portfolio;
      },
    },

    /**
     * Why TikTok turned an ad down, in its own words, and what it suggests: `{ why, fix }`, each null when it does not say. It
     * is asked of one ad at a time: its answer is shaped one way for a Smart+ ad and another for a plain one, and this way all of it is
     * about that ad.
     */
    async whyRefused(advertiser, { id: ad, smart = false }) {
      const answer = await ads('reporting_get_reviews', on(advertiser, { level: smart ? 'smart_plus_ad' : 'ad', [smart ? 'smart_plus_ad_ids' : 'ad_ids']: [String(ad)], lang: 'en' }));
      return refusalSaid(answer?.review_info ?? answer);
    },

    /** What a set of ads did between two dates, one row per ad. `webEvents`: with the signups and purchases their pixel reported. */
    async insights(advertiser, { ids, start, end, breakdown = null, webEvents = false }) {
      if (ids.length > MOST) {
        const parts = [];
        for (const some of partsOf(ids)) parts.push(await this.insights(advertiser, { ids: some, start, end, breakdown, webEvents }));
        return { currency: parts[0].currency, totals: {}, rows: parts.flatMap((part) => part.rows) };
      }
      const answer = await ads('insights', on(advertiser, { level: 'ad', ids: ids.join(','), start_date: start, end_date: end, ...(breakdown ? { breakdown } : {}), ...(webEvents ? { web_events: true } : {}) }));
      return { currency: text(answer?.currency, 8) ?? '', totals: answer?.totals && typeof answer.totals === 'object' ? answer.totals : {}, rows: Array.isArray(answer?.rows) ? answer.rows : [] };
    },

    /**
     * What an ad's pixel counted of anything but a signup, by ad: TikTok's own report, through Upload-Post's way to
     * TikTok's own operations, because its `insights` only add signups and purchases and never what they were worth.
     * `report`: what TikTok calls the count and the value (conversions.mjs). Answers `{ [ad id]: { count, value } }`, with
     * null for what TikTok does not say; `daily`, a list with one for each ad and day: `[{ ad, day, count, value }]`.
     */
    async counted(advertiser, { ids, start, end, report, daily = false }) {
      // A thousand rows is all one asking gives, and an ad has one for each of thirty days.
      const most = daily ? 30 : MOST;
      if (ids.length > most) {
        const parts = [];
        for (const some of partsOf(ids, most)) parts.push(await this.counted(advertiser, { ids: some, start, end, report, daily }));
        return daily ? parts.flat() : Object.assign({}, ...parts);
      }
      const answer = await ads('api_get', {
        ...on(advertiser, {
          report_type: 'BASIC',
          service_type: 'AUCTION',
          data_level: 'AUCTION_AD',
          dimensions: ['ad_id', ...(daily ? ['stat_time_day'] : [])],
          metrics: [report.count, report.value],
          start_date: start,
          end_date: end,
          filtering: [{ field_name: 'ad_ids', filter_type: 'IN', filter_value: JSON.stringify(ids) }],
          page: 1,
          page_size: 1000,
        }),
        endpoint: 'report/integrated/get',
      });
      const list = [answer?.data?.list, answer?.list, answer?.data?.data?.list].find(Array.isArray);
      if (!list) throw new UploadPostError('TikTok gave no report.');
      const number = (value) => (value !== null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null);
      const rows = list.filter((row) => id(row?.dimensions?.ad_id)).map((row) => ({ ad: id(row.dimensions.ad_id), day: String(row.dimensions.stat_time_day ?? '').slice(0, 10), count: number(row.metrics?.[report.count] ?? null), value: number(row.metrics?.[report.value] ?? null) }));
      return daily ? rows : Object.fromEntries(rows.map(({ ad, count, value }) => [ad, { count, value }]));
    },
  };
}

/** The reasons (`why`) and the suggestions (`fix`) TikTok gives anywhere in what it says of the review of an ad, a line each. */
export function refusalSaid(answer) {
  const [reasons, advice] = [new Set(), new Set()];
  const take = (into, value) => {
    for (const one of [value].flat()) {
      const said = typeof one === 'string' ? text(one.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').replace(/[.;,\s]+$/, ''), 240) : null;
      if (said) into.add(said);
    }
  };
  const walk = (value, depth = 0) => {
    if (!value || typeof value !== 'object' || depth > 8) return;
    for (const [key, item] of Object.entries(value)) {
      if (/^(reject_?)?reasons?$/i.test(key)) take(reasons, item);
      else if (/^suggestions?$/i.test(key)) take(advice, item);
      if (item && typeof item === 'object') walk(item, depth + 1);
    }
  };
  walk(answer);
  const line = (all, most) => (all.size ? `${short([...all].slice(0, most).join('; '), 300)}.` : null);
  return { why: line(reasons, 4), fix: line(advice, 2) };
}

const WORKING = new Set(['pending', 'queued', 'processing', 'in_progress']);

/** One TikTok upload, out of a status answer or of an upload that finished at once. */
export function readPublished(answer) {
  const results = Array.isArray(answer?.results) ? answer.results : answer?.results && typeof answer.results === 'object' ? Object.entries(answer.results).map(([platform, value]) => ({ platform, ...(value && typeof value === 'object' ? value : {}) })) : [];
  const mine = results.find((item) => String(item?.platform ?? '').toLowerCase() === 'tiktok') ?? null;
  const status = String(answer?.status ?? '').toLowerCase();
  if (!mine) {
    if (WORKING.has(status) || (!status && !results.length)) return { state: 'working' };
    return { state: 'failed', error: short(answer?.message ?? answer?.error ?? `Upload-Post reported “${status || 'no result'}”.`) };
  }
  if (mine.success === false || mine.error || mine.error_message) return { state: 'failed', error: short(mine.error_message ?? mine.error ?? mine.message ?? 'TikTok refused the video.') };
  // Past TikTok's daily cap a video lands in the account's drafts: it is not a post yet, so no ad can point at it.
  if (mine.fallback_to_inbox === true) return { state: 'inbox', error: 'TikTok put the video in the drafts of the account instead of publishing it. Publish it from the TikTok app, then try again.' };
  const postId = id(mine.post_id ?? mine.video_id ?? mine.publish_id);
  const url = typeof (mine.url ?? mine.post_url) === 'string' && /^https:\/\/(www\.)?tiktok\.com\//.test(mine.url ?? mine.post_url) ? mine.url ?? mine.post_url : null;
  if (mine.success === true || postId || url) return { state: 'published', post_id: postId, url };
  return { state: 'working' };
}

/** A pixel is named by TikTok's number for it, not by the code its script carries. */
export const PIXEL_ID = /^\d{5,30}$/;

/** Of TikTok's recommended buttons, the ones that say one of `words`, in that order; none of them, its first five. */
export function fittingButtons(listed, words) {
  const named = (item) => words.indexOf(item.asset_content.trim().toLowerCase());
  const fitting = listed.filter((item) => named(item) >= 0).sort((a, b) => named(a) - named(b));
  return (fitting.length ? fitting : listed).slice(0, fitting.length ? words.length : 5);
}

/** How TikTok is told which account an ad runs as: its id and kind, and for one lent by a business center, that center. */
export const identityFields = (identity) => ({ identity_id: identity.id, identity_type: identity.type, ...(identity.bc ? { identity_authorized_bc_id: identity.bc } : {}) });

/**
 * The headers a staged file is sent with: its type, and what Upload-Post asked for, one of each whatever the letter
 * case. Upload-Post answers `Content-Type`; sent beside our own `content-type` the two are joined into one value
 * ("video/mp4, video/mp4") and the signed address refuses the file (403 SignatureDoesNotMatch, 15 Dec 2026).
 */
export function stageHeaders(contentType, asked) {
  const headers = { 'content-type': contentType };
  for (const [name, value] of Object.entries(asked && typeof asked === 'object' && !Array.isArray(asked) ? asked : {})) {
    if (typeof value === 'string' && /^[\w-]{1,60}$/.test(name)) headers[name.toLowerCase()] = value;
  }
  return headers;
}

/** An address Upload-Post gave, as it wrote it, when it is one to send a file to or to pass on: https, but beside a stand-in on this computer. */
const followed = (address) => (typeof address === 'string' && safeAddress(address, { beside: UPLOAD_POST_MCP }) ? address : null);

/** More than any token lives: asked for one that good, a new one is brought. */
const ANEW = { minValidMs: 400 * 86_400_000 };

/**
 * Runs `fn` with an Upload-Post client. Throws a UserError when Upload-Post is not connected.
 *
 * A launch may last longer than the token it began with, and Upload-Post may end one before its time. So each call goes
 * with the token that is good right then, in a session opened with it, and one turned down for its token is made once
 * more with a new one: nothing was done by it. Connecting again is asked for only when that is refused too. The
 * connection of the start is the one that is followed: another may be another account.
 */
export async function withUploadPost(fn, { fetchImpl = fetch, authorization = null } = {}) {
  if (helping()) throw new UserError('Nothing is published from here: that is done on the dashboard.');
  const connection = authorization ? null : uploadPostConnection();
  let latest = authorization;
  const good = async (options) => {
    if (authorization) return authorization;
    latest = (await uploadPostAuthorization(options))?.header;
    if (!latest) throw new UserError('Connect Upload-Post first, in Connections.');
    if (uploadPostConnection() !== connection) throw new UserError('Upload-Post was connected again meanwhile. Try again.');
    return latest;
  };
  const sessions = new Map();
  const inSession = (header) => {
    if (!sessions.has(header)) {
      const session = openMcp(UPLOAD_POST_MCP, header, { fetchImpl, timeoutMs: CALL_TIMEOUT_MS });
      sessions.set(header, session);
      session.catch(() => sessions.delete(header));
    }
    return sessions.get(header);
  };
  const signed = async (work) => {
    const header = await good({ minValidMs: 60_000 });
    try {
      return await work(await inSession(header));
    } catch (error) {
      if (!isUnsigned(error)) throw error;
      // Another call may have brought the new one already.
      const now = await good({ minValidMs: 0 });
      const next = now !== header ? now : await good(ANEW);
      if (next === header) throw error;
      return work(await inSession(next));
    }
  };
  try {
    await signed(() => {});
    return await fn(client((name, args, options) => signed((session) => session.call(name, args, options)), fetchImpl));
  } catch (error) {
    throw told(error);
  } finally {
    // One opened with a token that is over cannot be closed any more, and Upload-Post slows down whoever goes on sending those.
    sessions.get(latest)?.then((session) => session.close(), () => {});
  }
}
