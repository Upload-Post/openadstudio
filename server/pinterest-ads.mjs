import { fromMicros, microsOf } from './currency.mjs';
import { UploadPostError, undone } from './uploadpost.mjs';
import { UserError } from './workspace.mjs';

/**
 * An ad on Pinterest, as elsewhere.mjs asks for it. Through Upload-Post, like everything else.
 *
 * What it does was learnt on a real account, all paused (Dec 2026):
 * - The film goes up as a Pin that is only an ad, on the board Pinterest keeps for those: it does not show on the profile.
 *   A public one is never made. Pinterest marks it as made with AI, by the two words we send with it.
 * - The campaign holds the money and the days: a cap a day and an end, always. With no end it would run for ever, and an ad
 *   group's own dates get a yes and are forgotten.
 * - A yes says nothing by itself: a refusal comes inside one (`success: true, items: [], errors: […]`). `made` reads it.
 * - Nothing here is kept from being made twice: what was sent and never heard of is looked for by its whole name.
 * - An account that may not advertise only says so in `summary_status`, some seconds after a campaign is made.
 * - Days are UTC's, whatever the account shows. Its rules let its numbers be used only for its own ads: they stay on the
 *   page and with the agent, and reach no prompt that writes ads for another network.
 */

const text = (value, max = 200) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);
const idOf = (value) => (typeof value === 'string' && /^\d{1,30}$/.test(value) ? value : null);
const list = (value) => (Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : []);
const read = (up, account, action, params) => up.ask('pinterest_ads_read', { action, ...(account ? { ad_account_id: account } : {}), ...(params ? { params } : {}) });
const change = (up, account, action, fields = {}) => up.ask('manage_pinterest_ads', { action, ad_account_id: account, ...fields });
const seconds = (iso) => Math.round(Date.parse(iso) / 1000);
const isoOf = (at) => (Number.isFinite(at) && at > 0 ? new Date(at * 1000).toISOString() : null);

const BARRED = 'ADVERTISER_DISABLED';
const ALL = { entity_statuses: 'ACTIVE,PAUSED,ARCHIVED', page_size: 250 };
const TEXT_MAX = 800;
const TITLE_MAX = 100;
/** Both, on every film. */
const AI_WORDS = ['AI_MODIFIED', 'SYNTHETIC_PERFORMER'];
const BUTTONS = ['SIGN_UP', 'SHOP_NOW', 'BOOK_NOW', 'LEARN_MORE'];
/** The languages Pinterest tells people apart by. An ad in another one is shown whatever theirs is. */
const LOCALES = new Set('ar bg bn cs da de el en es fi fr he hi hu hr id it ja ko ms nb nl pl pt ro ru sk sv te th tl tr uk vi zh'.split(' '));
const SHORTENED = /^https?:\/\/(?:www\.)?(?:bit\.ly|t\.co|tinyurl\.com|pin\.it|goo\.gl|ow\.ly|buff\.ly|is\.gd|cutt\.ly|rebrand\.ly)\//i;
const WORKING = new Set(['pending', 'queued', 'processing', 'in_progress', 'approving', 'pending_approval', 'draft', 'retryable']);
/** How long a run waits for the film: 30 looks, 10 seconds apart. Most are ready in one or two minutes. */
const [LOOKS, LOOK_MS] = [30, 10_000];

const WHY = {
  PINTEREST_BRAND: 'its own mark is in the film', FAKE_BUTTONS: 'something in the film looks like a button', LANDING_PAGE_HARDWALL: 'the page asks people to sign up before it shows anything',
  LANDING_PAGE_BROKEN: 'the page did not open', IMAGE_BUSY: 'too much is written over the film', EXAGGERATED_CLAIMS: 'it promises too much', SUSPICIOUS_CLAIMS: 'it promises too much', CLICKBAIT: 'it promises too much',
};

/** What a change answered: the id of what it made or changed, or a refusal with Pinterest's words. Null when it said neither. */
export function madeOf(answer) {
  const errors = list(answer?.errors).flatMap(({ exceptions }) => list([exceptions].flat()));
  if (list(answer?.errors).length) {
    const codes = errors.map((error) => error.code ?? error.error_code).filter(Boolean);
    const said = [...new Set(errors.map((error) => text(error.message, 300)).filter(Boolean))].join(' ');
    throw new UploadPostError(said || 'Pinterest refused it.', { status: 400, code: 'pinterest_refused', details: { codes } });
  }
  return idOf(list(answer?.items)[0]?.id);
}
const barred = () => Object.assign(new UserError(onPinterest.lacks.pay.line), { missing: 'pay' });

export const onPinterest = {
  problems({ text: said, title, page }) {
    return [
      !said && 'Write the text of the ad.',
      /https?:\/\/|\bwww\.|(^|\s)#[\p{L}\p{N}_]/iu.test(said) && 'Pinterest takes no links or hashtags in the text of an ad. The button opens your page.',
      said.length > TEXT_MAX && `Pinterest takes ${TEXT_MAX} characters. This has ${said.length}.`,
      !title && 'Write the title of the Pin.',
      title.length > TITLE_MAX && `The title of a Pin takes ${TITLE_MAX} characters.`,
      SHORTENED.test(page) && 'Pinterest refuses shortened addresses. Write the whole one.',
    ].filter(Boolean);
  },
  textMax: TEXT_MAX,
  titleMax: TITLE_MAX,
  notice: () => null,
  button: (asked) => (BUTTONS.includes(asked) ? asked : 'LEARN_MORE'),
  /** The still of the film goes with it, as the cover of its Pin. */
  covers: true,
  /** What another try keeps of one with the same film and words. */
  keeps: ['board_id', 'request_id', 'pin_id', 'pin_url', 'ai_label'],
  /** Pinterest counts no six seconds. */
  uncounted: { views_6s: null, hold_6s: null },

  async options(up) {
    const known = { missing: null, account: null, from: null, pays: null };
    const lacking = (missing) => ({ ...known, missing });
    let accounts;
    try {
      accounts = list((await read(up, null, 'accounts')).accounts);
    } catch (error) {
      if (!(error instanceof UploadPostError)) throw error;
      if (['pinterest_ads_disabled', 'pinterest_ads_not_configured'].includes(error.code) || /unknown tool|tool pinterest_ads_read not found|invalid arguments for tool pinterest_ads_read/i.test(error.message)) return lacking('absent');
      if (['pinterest_ads_reauth_required', 'pinterest_ads_scope_missing'].includes(error.code)) return lacking('again');
      if (error.status === 404) return lacking('connect');
      throw error;
    }
    const mine = accounts.find((item) => item.default === true) ?? accounts[0];
    const account = idOf(mine?.ad_account_id);
    if (!account) return lacking('connect');
    known.account = { id: account, name: text(mine.name, 160) ?? 'Pinterest ad account', currency: text(mine.currency, 8), timezone: 'UTC' };
    const owner = text(mine.owner_username, 80);
    known.from = owner ? { id: owner, handle: owner, name: known.account.name } : null;
    if (mine.reauth_required === true) return lacking('again');
    const roles = [mine.permissions ?? []].flat();
    if (roles.length && !roles.some((role) => ['OWNER', 'ADMIN', 'CAMPAIGN_MANAGER'].includes(role))) return lacking('role');
    try {
      const [people, latest] = await Promise.all([up.ask('list_users'), read(up, account, 'campaigns', { order: 'DESCENDING', page_size: 1 })]);
      // The profile of Upload-Post that posts as whoever owns the ad account. One connected long ago has its name and no handle.
      const same = (value) => typeof value === 'string' && value.trim().toLowerCase() === owner?.toLowerCase();
      const profile = list(people.profiles).find(({ blocked, social_accounts: { pinterest } = {} }) => blocked !== true && pinterest && typeof pinterest === 'object' && pinterest.reauth_required !== true && same(text(pinterest.handle) ?? pinterest.display_name));
      if (!owner || !text(profile?.username, 120)) return lacking('who');
      known.from.profile = profile.username;
      if (!known.account.currency || list(latest.items)[0]?.summary_status === BARRED) return lacking('pay');
      return known;
    } catch (error) {
      if (error instanceof UploadPostError && ['pinterest_ads_reauth_required', 'pinterest_ads_scope_missing'].includes(error.code)) return lacking('again');
      throw error;
    }
  },

  lacks: {
    connect: { line: 'Pinterest ads need a business account, which is free, with an ad account made in Pinterest Ads Manager.', connect: 'Connect Pinterest Ads' },
    again: { line: 'Pinterest has to be connected again.', connect: 'Connect Pinterest Ads' },
    role: { line: 'This Pinterest user may only look at the ad account. Its owner gives it the role of campaign manager.', open: true },
    who: { line: 'These ads come out from the Pinterest account that owns the ad account, and your Upload-Post cannot publish there. Connect that account in Upload-Post.', url: 'https://app.upload-post.com', label: 'Open Upload-Post ↗' },
    pay: { line: 'Pinterest does not let this ad account advertise yet. Add your card and billing details in Pinterest Ads Manager. A new account may also have to wait for Pinterest’s own check.', open: true },
  },

  async connectUrl(up) {
    const answer = await up.ask('manage_pinterest_ads', { action: 'connect' });
    const url = URL.canParse(answer?.authorize_url ?? '') ? new URL(answer.authorize_url) : null;
    return url?.protocol === 'https:' && /^(?:[\w-]+\.)?pinterest\.com$/.test(url.hostname) ? url.href : null;
  },

  async make(up, on) {
    const { offer, name, begun, keep, once, step, wait, url } = on;
    const account = offer.account.id;
    const user = offer.from.profile;

    if (!begun.campaign_id) {
      step('Making its campaign on Pinterest, paused.');
      const made = await once('campaign', {
        find: async () => idOf(list((await read(up, account, 'campaigns', { order: 'DESCENDING', page_size: 25 })).items).find((item) => item.name === name && item.status !== 'ARCHIVED')?.id),
        make: async () =>
          madeOf(await change(up, account, 'create_campaign', {
            params: {
              name, status: 'PAUSED', objective_type: 'CONSIDERATION', is_campaign_budget_optimization: true, is_flexible_daily_budgets: false,
              daily_spend_cap: microsOf(offer.daily, offer.currency), start_time: seconds(offer.starts_at), end_time: seconds(offer.ends_at),
            },
          })),
      });
      keep({ campaign_id: made, daily_budget: offer.daily, days: offer.days, cap: null, starts_at: offer.starts_at, ends_at: offer.ends_at });
    } else {
      madeOf(await change(up, account, 'pause_campaign', { campaign_id: begun.campaign_id }));
    }

    if (!begun.adgroup_id) {
      const made = await once('adgroup', {
        find: async () => idOf(list((await read(up, account, 'ad_groups', { campaign_ids: begun.campaign_id })).items).find((item) => item.campaign_id === begun.campaign_id && item.status !== 'ARCHIVED')?.id),
        make: async () =>
          madeOf(await change(up, account, 'create_ad_group', {
            params: {
              campaign_id: begun.campaign_id, name, status: 'PAUSED', billable_event: 'CLICKTHROUGH', budget_type: 'CBO_ADGROUP', bid_strategy_type: 'AUTOMATIC_BID', auto_targeting_enabled: false,
              targeting_spec: { LOCATION: offer.countries, ...(LOCALES.has(offer.language) ? { LOCALE: [offer.language] } : {}), MINIMUM_AGE: '18', MAXIMUM_AGE: '65+' },
            },
          })),
      });
      keep({ adgroup_id: made });
    }

    if (!begun.pin_id) {
      // Whether it may advertise is only told some seconds after there is a campaign, and it is known before the film leaves.
      await wait(5_000);
      const campaign = list((await read(up, account, 'campaigns', { campaign_ids: begun.campaign_id })).items).find((item) => item.id === begun.campaign_id);
      if (campaign?.summary_status === BARRED) throw barred();
      keep(await pinOf(up, on, user));
    }
    if (begun.ai_label === undefined) {
      const { data: pin } = await up.ask('pinterest_api_read', { user, endpoint: `pins/${begun.pin_id}`, refresh: true });
      if (pin?.board_id !== begun.board_id || (pin.board_owner && pin.board_owner.username !== offer.from.id)) throw new UserError('The Pin is not on the board for ads. Look at it on Pinterest. Nothing was turned on or spent.');
      keep({ ai_label: AI_WORDS.every((word) => list([pin.ai_disclosures])[0]?.values?.includes(word)) });
    }

    step('Making the ad, paused.');
    const id = await once('ad', {
      find: async () => idOf(list((await read(up, account, 'ads', { ad_group_ids: begun.adgroup_id })).items).find((item) => item.ad_group_id === begun.adgroup_id && item.pin_id === begun.pin_id && item.status !== 'ARCHIVED')?.id),
      make: async () => madeOf(await change(up, account, 'create_ad', { params: { ad_group_id: begun.adgroup_id, pin_id: begun.pin_id, creative_type: 'VIDEO', name, status: 'PAUSED', destination_url: url, customizable_cta_type: offer.button } })),
    });
    // How it looks there, good for 30 days. It never stops an ad.
    const seen = await change(up, account, 'api_post', { endpoint: 'campaign_ad_preview', params: { body: [{ ad_group_id: begun.adgroup_id }] } }).catch(() => null);
    const preview = list(seen?.data)[0]?.data?.url;
    const { request_id: _, ...kept } = begun;
    return { ...kept, id, ...(typeof preview === 'string' && /^https:\/\/(?:[\w-]+\.)*pinterest\.com\//.test(preview) ? { preview_url: preview } : {}) };
  },

  async read(up, record, ids) {
    const account = record.account.id;
    const mine = ids.map((id) => [id, record.ads[id]]).filter(([, ad]) => ad?.campaign_id && ad.adgroup_id);
    if (!mine.length) return {};
    const params = { ...ALL, campaign_ids: [...new Set(mine.map(([, ad]) => ad.campaign_id))].join(',') };
    const [campaigns, groups, ads] = await Promise.all(['campaigns', 'ad_groups', 'ads'].map(async (action) => list((await read(up, account, action, params)).items)));
    const by = (rows, id) => rows.find((row) => row.id === id);
    const answer = {};
    for (const [id, ad] of mine) {
      const three = [by(campaigns, ad.campaign_id), by(groups, ad.adgroup_id), by(ads, ad.id)];
      const [campaign, , shown] = three;
      if (three.some((item) => !item)) continue;
      const on = three.every((item) => item.status === 'ACTIVE');
      const ends = campaign.end_time > 0 ? campaign.end_time * 1000 : Number.NaN;
      const [state, note = null] = three.some((item) => item.status === 'ARCHIVED') || shown.is_pin_deleted === true
        ? ['deleted', 'It is no longer on Pinterest.']
        : ends <= Date.now() || campaign.summary_status === 'COMPLETED'
          ? ['ended']
          : shown.review_status === 'REJECTED'
            ? ['rejected', `Pinterest did not approve it${why(shown.rejected_reasons)}.`]
            : !on
              ? ['paused']
              : three.some((item) => item.summary_status === BARRED)
                ? ['out of budget', this.lacks.pay.line]
                : shown.review_status !== 'APPROVED'
                  ? ['in review']
                  : [campaign.start_time * 1000 > Date.now() + 60_000 ? 'scheduled' : 'running'];
      answer[id] = { state, on, note, starts_at: isoOf(campaign.start_time), ends_at: isoOf(campaign.end_time), daily: campaign.daily_spend_cap > 0 ? fromMicros(campaign.daily_spend_cap) : null, cap: null };
    }
    return answer;
  },

  async guard(up, record, id, { ends_at }) {
    const { campaign_id, adgroup_id } = record.ads[id];
    const [campaigns, groups] = await Promise.all(['campaigns', 'ad_groups'].map(async (action) => list((await read(up, record.account.id, action, { ...ALL, campaign_ids: campaign_id })).items)));
    const [campaign, group] = [campaigns.find((item) => item.id === campaign_id), groups.find((item) => item.id === adgroup_id)];
    if ([campaign, group].some((item) => item?.summary_status === BARRED)) throw barred();
    const { LOCATION, GEO, MINIMUM_AGE, MAXIMUM_AGE } = group?.targeting_spec ?? {};
    if (![LOCATION, GEO].flat().some(Boolean) || !MINIMUM_AGE || !MAXIMUM_AGE) throw new UserError('It has no country or no ages on Pinterest any more. It stays off. Look at it in Pinterest Ads Manager.');
    if (campaign?.end_time !== seconds(ends_at)) throw new UserError('It ends on another day on Pinterest. It stays off. Look at it in Pinterest Ads Manager.');
  },

  async setEnd(up, record, id, { ends_at }) {
    const { campaign_id, daily_budget } = record.ads[id];
    madeOf(await change(up, record.account.id, 'update_campaign', { campaign_id, confirmed: true, params: { end_time: seconds(ends_at), daily_spend_cap: microsOf(daily_budget, record.account.currency) } }));
  },

  async on(up, record, id, still) {
    const ad = record.ads[id];
    madeOf(await change(up, record.account.id, 'resume_ad', { ad_id: ad.id, confirmed: true }));
    madeOf(await change(up, record.account.id, 'resume_ad_group', { ad_group_id: ad.adgroup_id, confirmed: true }));
    still();
    madeOf(await change(up, record.account.id, 'resume_campaign', { campaign_id: ad.campaign_id, confirmed: true }));
  },
  async off(up, record, { campaign_id }) {
    madeOf(await change(up, record.account.id, 'pause_campaign', { campaign_id }));
  },

  async numbers(up, record, ids, { start, end }) {
    const answer = await read(up, record.account.id, 'insights', {
      level: 'ad', ids: ids.map((id) => record.ads[id].id).join(','), start_date: start, end_date: end, granularity: 'TOTAL',
      columns: 'SPEND_IN_MICRO_DOLLAR,PAID_IMPRESSION,OUTBOUND_CLICK_1,VIDEO_MRC_VIEWS_1,TOTAL_VIDEO_P100_COMPLETE',
    });
    const num = (value) => Number(value) || 0;
    return list(answer.rows).map((row) => ({
      dimensions: { ad_id: String(row.AD_ID ?? '') },
      // Micros of the currency of the account, whatever the name of the column says.
      metrics: { spend: fromMicros(num(row.SPEND_IN_MICRO_DOLLAR)), impressions: num(row.PAID_IMPRESSION), clicks: num(row.OUTBOUND_CLICK_1), video_watched_2s: num(row.VIDEO_MRC_VIEWS_1), video_views_p100: num(row.TOTAL_VIDEO_P100_COMPLETE) },
    }));
  },
  /** Nothing older than `back` days is given. */
  most: { ids: 250, days: 90, back: 89 },

  isGone: (error) => error instanceof UploadPostError && error.status === 404 && Boolean(error.details),
  problem(error) {
    const lifts = new Date(/resets at (\d{4}-[\dT:.+Z-]*[\dZ])/.exec(error.message)?.[1] ?? Number.NaN);
    const codes = error.details?.codes ?? [];
    if (codes.includes(1509)) return 'Pinterest takes no budget that small.';
    if (codes.includes(1512)) return 'The days of this ad are over. Ask for it again.';
    if (error.code === 'pinterest_refused') return `“${error.message}”`;
    if (['pinterest_ads_reauth_required', 'pinterest_ads_scope_missing'].includes(error.code)) return 'Pinterest has to be connected again.';
    if (error.code === 'pinterest_ads_permission_denied') return 'Pinterest says this user may not do that in the ad account. Check it in Pinterest Ads Manager.';
    if (['pinterest_ads_disabled', 'pinterest_ads_not_configured'].includes(error.code)) return 'Pinterest Ads is not switched on for your Upload-Post account yet.';
    if (error.status === 429) return Number.isNaN(lifts.getTime()) ? 'Pinterest is asking to slow down. Wait a few minutes and try again.' : `Your Upload-Post account has used its Pinterest calls for today. They come back at ${lifts.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}; until then, use Pinterest Ads Manager.`;
    if (error.status === 404 && !error.details) return 'That Pinterest ad account is not connected any more.';
    return error.message;
  },
};

const why = (reasons) => {
  const said = [...new Set([reasons ?? []].flat().map((reason) => WHY[reason] ?? String(reason).toLowerCase().replaceAll('_', ' ')))];
  return said.length ? `: ${said.join(', ')}` : '';
};

const NO_BOARD = 'Your Upload-Post cannot make a Pin that is only an ad yet, and a public one is never made. Nothing was published.';

/** The film as a Pin that is only an ad: `{ board_id, request_id, pin_id, pin_url }`. What was sent before is asked after, not sent again. */
async function pinOf(up, { offer, begun, keep, step, wait, url, addressOf, file, still }, user) {
  let board;
  try {
    // Pinterest gives back the one there is, under a name of its own.
    ({ data: board } = await up.ask('manage_pinterest_api', { user, method: 'POST', endpoint: 'boards', body: { name: 'Ad-only Pins', is_ads_only: true } }));
  } catch (error) {
    if (error instanceof UploadPostError && error.code === 'pinterest_feature_disabled') throw new UserError(NO_BOARD);
    throw error;
  }
  if (board?.is_ads_only !== true || !idOf(board.id) || board.owner?.username !== offer.from.id) throw new UserError(NO_BOARD);
  keep({ board_id: board.id });

  if (!begun.request_id) {
    // Another try may have made it, with nobody to say so.
    const there = begun.sent?.film ? await pinWith(up, user, begun.board_id, url) : null;
    if (there) return there;
    step('Sending the film to Pinterest.');
    const film = {
      user, platforms: ['pinterest'], videoPathOrUrl: await addressOf(file), title: offer.title, asyncUpload: true,
      platformOptions: {
        pinterestBoardId: begun.board_id, pinterestTitle: offer.title, pinterestDescription: offer.text, pinterestLink: url, pinterestAltText: offer.title, pinterestAiDisclosures: AI_WORDS,
        ...(still ? { pinterestCoverImageUrl: await addressOf(still, { contentType: 'image/jpeg', mediaType: 'image' }) } : {}),
      },
    };
    // Asked first without a yes, it does nothing and says which of these would be lost: with no board or no label it is not sent.
    const ignored = await up.ask('upload_video', film).then(() => null, (error) => {
      if (error instanceof UploadPostError && error.code === 'confirmation_required') return JSON.stringify(error.details?.ignored_platform_options ?? error.details?.preview?.ignored_platform_options ?? []);
      throw error;
    });
    if (ignored === null || Object.keys(film.platformOptions).some((key) => ignored.includes(`"${key}"`))) throw new UserError(NO_BOARD);
    keep({ sent: { ...begun.sent, film: (begun.sent?.film ?? 0) + 1 } });
    const send = () => up.ask('upload_video', { ...film, confirmed: true });
    // The very same call again gives back the first one: what was not heard is asked once more.
    const taken = await send().catch((error) => {
      if (error instanceof UploadPostError && !undone(error)) return send();
      throw error;
    });
    if (!text(taken?.request_id)) throw new UserError('Upload-Post did not say it took the film. Nothing is on. Go on in a minute.');
    keep({ request_id: text(taken.request_id) });
  }

  step('Pinterest is working on the film. Most take a minute or two.');
  for (let tries = 0; tries < LOOKS; tries += 1) {
    const answer = await up.ask('get_status', { requestId: begun.request_id });
    if (!WORKING.has(answer?.status)) {
      const row = list(answer?.results).find((item) => item.platform === 'pinterest');
      if (row?.success === true && idOf(row.platform_post_id)) return { pin_id: row.platform_post_id, pin_url: `https://www.pinterest.com/pin/${row.platform_post_id}/` };
      const there = await pinWith(up, user, begun.board_id, url);
      if (there) return there;
      keep({ request_id: null });
      const said = text(row?.error_message, 300);
      throw new UserError(/blocked the destination link/i.test(said ?? '') ? 'Pinterest blocks that page as spam. Use another one, or ask Pinterest about it.' : `Pinterest did not take the film${said ? `: “${said}”` : '.'} Nothing was spent.`);
    }
    if (answer.status === 'pending_approval') throw new UserError('Somebody in your Upload-Post team has to approve this Pin first. Nothing is on. Go on when they have.');
    await wait(LOOK_MS);
  }
  throw new UserError('Pinterest is still working on the film: it can take up to 25 minutes. Nothing is on and nothing was spent. Go on in a few minutes, and it goes on where it was.');
}

/** A Pin on the board for ads that opens our page: nobody else's carries that address. */
async function pinWith(up, user, board, url) {
  const { data } = await up.ask('pinterest_api_read', { user, endpoint: `boards/${board}/pins`, refresh: true });
  const pin = list(data?.items).find((item) => item.link === url && idOf(item.id));
  return pin ? { pin_id: pin.id, pin_url: `https://www.pinterest.com/pin/${pin.id}/` } : null;
}
