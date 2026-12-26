import { fromMicros, microsOf } from './currency.mjs';
import { UploadPostError, undone } from './uploadpost.mjs';
import { UserError } from './workspace.mjs';

/**
 * An ad on X, as elsewhere.mjs asks for it: what the ad account can do, the pieces of one ad made one after another and all
 * of them paused, how it stands, and its numbers. Through Upload-Post, like everything else.
 *
 * What it does was learnt on a real account, all paused (Dec 2026):
 * - An ad that sends people to a page needs a website card. X refuses a post whose only link is the video's button
 *   ("Tweet … not appropriate for objective WEBSITE_CLICKS").
 * - X takes no card in a post with its "made with AI" label ("The card URI provided is invalid."), so the text says it:
 *   the owner's choice (`NOTICE`).
 * - The line item, X's ad group, holds the money, the start and the end, and its total is what was approved: X itself
 *   cannot spend more. With no place in its targeting X would show it to the whole world.
 * - A promoted post has no switch of its own: it is made on, and runs only while its line item and its campaign do.
 */

const text = (value, max = 200) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);
const idOf = (value) => (typeof value === 'string' && /^[\w-]{1,40}$/.test(value) ? value : null);
const list = (value) => (Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : []);
const read = (up, account, action, fields = {}) => up.ask('x_ads_read', { action, ...(account ? { account_id: account } : {}), ...fields });
const change = (up, account, action, fields = {}, options) => up.ask('manage_x_ads', { action, account_id: account, ...fields }, options);
/** Upload-Post answers once X has the whole film, and gives up at five minutes. */
const UPLOAD_MS = 330_000;

/** Said in the text of every ad, in the language of the ad. */
const NOTICE = { en: 'Video made with AI.', es: 'Vídeo hecho con IA.', de: 'Video mit KI erstellt.', fr: 'Vidéo réalisée avec l’IA.', pt: 'Vídeo feito com IA.', it: 'Video realizzato con l’IA.', ko: 'AI로 만든 영상입니다.', ja: 'AIで制作した動画です。' };
export const noticeIn = (language) => NOTICE[language] ?? NOTICE.en;

const TEXT_MAX = 280;
const TITLE_MAX = 70;
/** How long X counts a text: most letters are one, the ones of Asia, emoji and the like are two. */
export const lengthOnX = (words) => [...String(words ?? '')].reduce((sum, letter) => {
  const code = letter.codePointAt(0);
  return sum + (code <= 4351 || (code >= 8192 && code <= 8205) || (code >= 8208 && code <= 8223) || (code >= 8242 && code <= 8247) ? 1 : 2);
}, 0);

/** The approvals X gives an ad account and a post. Anything else is still being looked at. */
const [YES, NO] = ['ACCEPTED', 'REJECTED'];

export const onX = {
  /** What the words of an ad may be. `words` are the ones chosen: `{ text, title, page, language }`. */
  problems({ text: said, title, language }) {
    const count = lengthOnX(`${said}\n\n${noticeIn(language)}`);
    return [
      !said && 'Write the text of the ad.',
      /https?:\/\/|\bwww\.|(^|\s)#[\p{L}\p{N}_]/iu.test(said) && 'X takes no links or hashtags in the text of an ad. The card opens your page.',
      count > TEXT_MAX && `X takes ${TEXT_MAX} characters, with the line that says it is made with AI. This has ${count}.`,
      !title && 'Write the title of the card.',
      title.length > TITLE_MAX && `The title of the card takes ${TITLE_MAX} characters.`,
    ].filter(Boolean);
  },
  textMax: 240,
  titleMax: TITLE_MAX,
  /** What goes beside the text, as people see it. */
  notice: (language) => noticeIn(language),
  /** What another try keeps of one with the same film and words. */
  keeps: ['media_key', 'card_uri', 'card_id', 'post_id', 'post_url'],
  /** X counts no two seconds: its first count is at six. */
  uncounted: { views_2s: null, hold_2s: null },

  /** What the account is and the first thing it lacks. */
  async options(up) {
    const known = { missing: null, account: null, from: null, pays: null };
    const lacking = (missing) => ({ ...known, missing });
    let accounts;
    try {
      accounts = list((await read(up, null, 'accounts')).accounts);
    } catch (error) {
      if (!(error instanceof UploadPostError)) throw error;
      if (['x_ads_disabled', 'x_ads_not_configured'].includes(error.code) || /unknown tool|tool x_ads_read not found|invalid arguments for tool x_ads_read/i.test(error.message)) return lacking('absent');
      if (error.code === 'x_ads_reauth_required') return lacking('again');
      if (error.status === 404) return lacking('connect');
      throw error;
    }
    const mine = accounts.find((item) => item.default === true) ?? accounts[0];
    const account = idOf(mine?.account_id);
    if (!account) return lacking('connect');
    known.account = { id: account, name: text(mine.name, 160) ?? 'X ad account', currency: text(mine.currency, 8), timezone: text(mine.timezone, 60) };
    if (mine.reauth_required === true) return lacking('again');
    try {
      const [live, access, pays, users, posts] = await Promise.all([
        read(up, account, 'account'),
        read(up, account, 'account_access'),
        read(up, account, 'funding_instruments'),
        read(up, account, 'promotable_users'),
        // Who the ads come out from has a number here, and a name only on a post of theirs.
        read(up, account, 'posts', { params: { type: 'all', page_size: 1 } }).catch(() => null),
      ]);
      const who = list(users.promotable_users).find((user) => user.promotable_user_type === 'FULL' && user.deleted !== true);
      const author = list(posts?.posts)[0]?.user;
      known.from = who ? { id: text(who.user_id, 40), handle: text(author?.screen_name, 60), name: text(author?.name, 120) } : null;
      const card = list(pays.funding_instruments).find((item) => item.able_to_fund === true && item.deleted !== true);
      const left = Number(card?.credit_remaining_local_micro);
      known.pays = card ? { id: idOf(card.id), type: text(card.type, 40), left: Number.isFinite(left) && card.credit_remaining_local_micro !== null ? fromMicros(left) : null } : null;
      known.account.currency = text(card?.currency, 8) ?? known.account.currency;
      known.account.timezone = text(live.account?.timezone, 60) ?? known.account.timezone;
      const approval = live.account?.approval_status;
      if (approval === NO) return lacking('refused');
      if (approval !== YES) return lacking('review');
      if (!list([access]).some(({ permissions }) => [permissions].flat().some((role) => ['ACCOUNT_ADMIN', 'AD_MANAGER'].includes(role)))) return lacking('role');
      if (!known.from) return lacking('who');
      if (!known.pays?.id || !known.account.currency) return lacking('pay');
      return known;
    } catch (error) {
      if (error instanceof UploadPostError && error.code === 'x_ads_reauth_required') return lacking('again');
      throw error;
    }
  },

  /** What is missing, in words, and the button that puts it right. */
  lacks: {
    connect: { line: 'X lets a verified account advertise (X Premium), with a card added in X Ads Manager. If that X account also posts from another Upload-Post account, it stops there.', connect: 'Connect X Ads' },
    again: { line: 'X has to be connected again.', connect: 'Connect X Ads' },
    review: { line: 'X is still looking at your ad account. It can take two weeks. There is nothing to do here.' },
    refused: { line: 'X did not accept your ad account. X Ads Manager says why.', open: true },
    role: { line: 'This X user may only look at the ad account. Its owner gives it the role of ad manager.', open: true },
    who: { line: 'X does not say whose posts this ad account may advertise. Look at it in X Ads Manager.', open: true },
    pay: { line: 'X has no card to pay with yet.', open: true },
  },

  /** The page of X where they connect their ad account, or null. */
  async connectUrl(up) {
    const answer = await up.ask('manage_x_ads', { action: 'connect', params: {} });
    const url = URL.canParse(answer?.authorize_url ?? '') ? new URL(answer.authorize_url) : null;
    return url?.protocol === 'https:' && /^(?:[\w-]+\.)?(?:x|twitter)\.com$/.test(url.hostname) ? url.href : null;
  },

  /**
   * The pieces of one ad, all of them paused, each once: `on` is what elsewhere.mjs gives (`begun`, what another try left;
   * `keep`, which writes down what was made; `once`, which looks before it repeats). Answers the fields of the ad.
   */
  async make(up, on) {
    const { offer, name, begun, keep, once, step, wait, url } = on;
    const account = offer.account.id;
    const { currency } = offer;

    if (!begun.places) {
      const names = new Intl.DisplayNames(['en'], { type: 'region' });
      const places = [];
      for (const code of offer.countries) {
        const found = list((await read(up, account, 'targeting_options', { kind: 'locations', params: { q: names.of(code), location_type: 'COUNTRIES' } })).options).find((item) => item.country_code === code && item.location_type === 'COUNTRIES');
        if (!text(found?.targeting_value, 60)) throw new UserError(`X does not show ads in ${names.of(code)}. Leave it out.`);
        places.push(found.targeting_value);
      }
      keep({ places });
    }

    if (!begun.campaign_id) {
      step('Making its campaign on X, paused.');
      const made = await once('campaign', {
        find: async () => list((await read(up, account, 'campaigns', { params: { name, page_size: 200 } })).campaigns).find((item) => item.name === name && item.deleted !== true)?.id,
        make: async (key) => (await change(up, account, 'create_campaign', { params: { name, funding_instrument_id: offer.pays, idempotency_key: key } })).campaign_id,
      });
      keep({ campaign_id: made });
    } else {
      // Whatever became of the last try, nothing of it is on while the rest is made.
      await change(up, account, 'pause_campaign', { campaign_id: begun.campaign_id });
    }

    if (!begun.adgroup_id) {
      const made = await once('adgroup', {
        find: async () => list((await read(up, account, 'line_items', { campaign_id: begun.campaign_id })).line_items).find((item) => item.campaign_id === begun.campaign_id && item.deleted !== true)?.id,
        make: async (key) =>
          (await change(up, account, 'create_line_item', {
            campaign_id: begun.campaign_id,
            params: {
              name,
              objective: 'WEBSITE_CLICKS',
              goal: 'LINK_CLICKS',
              pay_by: 'LINK_CLICK',
              product_type: 'PROMOTED_TWEETS',
              placements: ['ALL_ON_TWITTER'],
              bid_strategy: 'AUTO',
              standard_delivery: true,
              daily_budget_amount_local_micro: microsOf(offer.daily, currency),
              total_budget_amount_local_micro: microsOf(offer.amount, currency),
              start_time: offer.starts_at,
              end_time: offer.ends_at,
              idempotency_key: key,
            },
          })).line_item_id,
      });
      keep({ adgroup_id: made, daily_budget: offer.daily, days: offer.days, cap: offer.amount, starts_at: offer.starts_at, ends_at: offer.ends_at });
    }

    if (!begun.aimed) {
      await once('aim', {
        // All of them are added or none.
        find: async () => list((await read(up, account, 'targeting', { line_item_id: begun.adgroup_id })).targeting).some((item) => item.targeting_type === 'LOCATION' && item.deleted !== true) || null,
        make: async (key) => {
          const criteria = [...begun.places.map((place) => ({ targeting_type: 'LOCATION', targeting_value: place })), { targeting_type: 'AGE', targeting_value: 'AGE_OVER_18' }, ...(offer.language ? [{ targeting_type: 'LANGUAGE', targeting_value: offer.language }] : [])];
          return list((await change(up, account, 'add_targeting', { line_item_id: begun.adgroup_id, params: { criteria, idempotency_key: key } })).targeting).length === criteria.length || null;
        },
      });
      keep({ aimed: true });
    }

    if (!begun.card_uri) {
      if (!begun.media_key || (await stateOf(up, account, begun.media_key)).status === 'failed') {
        step('Sending the film to X.');
        // Nobody sees a file of the ad account, so one whose answer was lost is only sent again.
        const sent = await change(up, account, 'upload_media', { params: { media_url: await on.addressOf(on.file), name } }, { timeoutMs: UPLOAD_MS });
        if (!/^\d{1,3}_\d{5,30}$/.test(sent.media_key ?? '')) throw new UserError('X did not take the film.');
        keep({ media_key: sent.media_key });
      }
      step('X is working on the film.');
      for (let tries = 0; ; tries += 1) {
        const { status, seconds, why } = await stateOf(up, account, begun.media_key);
        if (status === 'ready') break;
        if (status === 'failed') {
          keep({ media_key: null });
          throw new UserError(`X did not take the film${why ? `: “${why}”` : '.'}`);
        }
        if (tries >= 40) throw new UserError('X is still working on the film. Go on in a few minutes.');
        await wait(seconds * 1000);
      }
      step('Making its card.');
      const card = await once('card', {
        find: async () => cardOf(list((await read(up, account, 'cards', { params: { name, page_size: 50 } })).cards).find((item) => item.name === name && item.deleted !== true && list(item.components).some((part) => part.media_key === begun.media_key))),
        make: async (key) => cardOf(await change(up, account, 'create_card', { media_key: begun.media_key, params: { title: offer.title, url, name, idempotency_key: key } })),
      });
      keep(card);
    }

    if (!begun.post_id) {
      step('Posting it, only as an ad.');
      const said = `${offer.text}\n\n${noticeIn(offer.language)}`;
      const post = await once('post', {
        find: () => postOf(up, account, (item) => item.card_uri === begun.card_uri),
        make: async (key) => {
          const made = await change(up, account, 'create_post', { params: { text: said, card_uri: begun.card_uri, promoted_only: true, name, idempotency_key: key } });
          return /^\d{5,30}$/.test(made.post_id ?? '') ? { post_id: made.post_id } : null;
        },
      });
      keep(post);
    }
    if (!begun.post_url) {
      let there = null;
      for (let tries = 0; tries < 6 && !there; tries += 1) {
        if (tries) await wait(10_000);
        there = await postOf(up, account, (item) => (item.id_str ?? item.tweet_id) === begun.post_id, { ids: begun.post_id });
      }
      if (!there) throw new UserError('The post was made, and X does not show it as an ad-only post yet: it may be public. Look at it on X. Nothing was turned on or spent.');
      keep(there);
    }

    step('Making the ad, paused.');
    const promoted = await once('promote', {
      find: async () => promotedOf(list((await read(up, account, 'promoted_posts', { line_item_id: begun.adgroup_id })).promoted_posts), begun),
      make: async (key) => promotedOf(list((await change(up, account, 'promote_posts', { line_item_id: begun.adgroup_id, confirmed: true, params: { post_id: begun.post_id, idempotency_key: key } })).promoted_posts), begun),
    });
    const { places: _, aimed: __, ...kept } = begun;
    return { ...kept, id: promoted };
  },

  /** How each ad stands, as X says: `{ [id]: { state, on, note, starts_at, ends_at, daily, cap } }`. One X does not give is left out. */
  async read(up, record, ids) {
    const account = record.account.id;
    const mine = ids.map((id) => [id, record.ads[id]]).filter(([, ad]) => ad?.campaign_id && ad.adgroup_id);
    if (!mine.length) return {};
    const joined = (key) => [...new Set(mine.map(([, ad]) => ad[key]))].join(',');
    const all = { page_size: 200, with_deleted: true };
    const [campaigns, groups, posts, pays] = await Promise.all([
      read(up, account, 'campaigns', { params: { ...all, ids: joined('campaign_id') } }),
      read(up, account, 'line_items', { campaign_id: joined('campaign_id'), params: all }),
      read(up, account, 'promoted_posts', { line_item_id: joined('adgroup_id'), params: all }),
      read(up, account, 'funding_instruments'),
    ]);
    const by = (rows, id) => rows.find((row) => row.id === id);
    const funds = list(pays.funding_instruments);
    const answer = {};
    for (const [id, ad] of mine) {
      const [campaign, group, post] = [by(list(campaigns.campaigns), ad.campaign_id), by(list(groups.line_items), ad.adgroup_id), by(list(posts.promoted_posts), ad.id)];
      if (!campaign || !group) continue;
      const [starts, ends] = [Date.parse(group.start_time ?? ''), Date.parse(group.end_time ?? '')];
      const on = campaign.entity_status === 'ACTIVE' && group.entity_status === 'ACTIVE';
      const pay = funds.find((item) => item.id === campaign.funding_instrument_id);
      const [state, note = null] = [campaign, group, post].some((item) => item?.deleted === true)
        ? ['deleted', 'It is no longer on X.']
        : ends <= Date.now()
          ? ['ended']
          : post?.approval_status === NO
            ? ['rejected', 'X did not approve it. X Ads Manager says why.']
            : !on
              ? ['paused']
              : post && post.approval_status !== YES
                ? ['in review']
                : (pay && pay.able_to_fund !== true) || [campaign.reasons_not_servable].flat().includes('FUNDING_PROBLEM')
                  ? ['out of budget', 'X could not charge your card. Look at it in X Ads Manager.']
                  : [starts > Date.now() ? 'scheduled' : 'running'];
      const money = (micros) => (Number.isFinite(micros) ? fromMicros(micros) : null);
      answer[id] = { state, on, note, starts_at: iso(starts), ends_at: iso(ends), daily: money(group.daily_budget_amount_local_micro), cap: money(group.total_budget_amount_local_micro) };
    }
    return answer;
  },

  /** Right before it is turned on: whether turning it on does what the yes says. */
  async guard(up, record, id) {
    const aimed = list((await read(up, record.account.id, 'targeting', { line_item_id: record.ads[id].adgroup_id })).targeting).filter((item) => item.deleted !== true);
    if (!aimed.some((item) => item.targeting_type === 'LOCATION')) throw new UserError('It has no country on X any more, and X would show it to the whole world. It stays off.');
  },

  async setEnd(up, record, id, { ends_at, cap }) {
    const ad = record.ads[id];
    await change(up, record.account.id, 'update_line_item', { line_item_id: ad.adgroup_id, confirmed: true, params: { end_time: ends_at, ...(cap ? { total_budget_amount_local_micro: microsOf(cap, record.account.currency) } : {}) } });
  },

  /** `still()`: asked between one switch and the next, because the last one is what lets money move. */
  async on(up, record, id, still) {
    const { adgroup_id, campaign_id } = record.ads[id];
    await change(up, record.account.id, 'resume_line_item', { line_item_id: adgroup_id, confirmed: true });
    still();
    await change(up, record.account.id, 'resume_campaign', { campaign_id, confirmed: true });
  },
  off: (up, record, { campaign_id }) => change(up, record.account.id, 'pause_campaign', { campaign_id }),

  /** The numbers of some ads between two days of the account, in the names results.mjs buildRows reads. X counts no first two seconds. */
  async numbers(up, record, ids, { start, end }) {
    const of = Object.fromEntries(ids.map((id) => [record.ads[id].adgroup_id, record.ads[id].id]));
    const answer = await read(up, record.account.id, 'insights', { params: { entity: 'LINE_ITEM', entity_ids: Object.keys(of).join(','), start, end, granularity: 'TOTAL', metric_groups: 'ENGAGEMENT,BILLING,VIDEO' } });
    // A list, one value for each stretch of days; null while nobody has seen it.
    const sum = (value) => [value].flat().reduce((total, one) => total + (Number(one) || 0), 0);
    return list(answer.rows)
      .filter((row) => of[row.id])
      .map(({ id, metrics = {} }) => ({
        dimensions: { ad_id: of[id] },
        metrics: {
          spend: fromMicros(sum(metrics.billed_charge_local_micro)),
          impressions: sum(metrics.impressions),
          clicks: sum(metrics.link_clicks),
          video_watched_6s: sum(metrics.video_6s_views),
          video_views_p100: sum(metrics.video_views_100),
        },
      }));
  },
  // How many ads and how many days one asking takes.
  most: { ids: 20, days: 90, back: null },

  isGone: (error) => error instanceof UploadPostError && error.status === 404 && Boolean(error.details),
  problem(error) {
    const lifts = new Date(/resets at (\d{4}-[\dT:.+Z-]*[\dZ])/.exec(error.message)?.[1] ?? Number.NaN);
    if (error.code === 'x_ads_reauth_required') return 'X has to be connected again.';
    if (error.code === 'x_ads_permission_denied') return 'X says this user may not do that in the ad account. Check it in X Ads Manager.';
    if (['x_ads_disabled', 'x_ads_not_configured'].includes(error.code)) return 'X Ads is not switched on for your Upload-Post account yet.';
    if (error.code === 'x_daily_budget_reached') return 'Your Upload-Post plan has used its X posts for today. They come back at 00:00 UTC.';
    if (error.status === 429) return Number.isNaN(lifts.getTime()) ? 'X is asking to slow down. Wait a few minutes and try again.' : `Your Upload-Post account has used its X calls for today. They come back at ${lifts.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}; until then, use X Ads Manager.`;
    if (error.status === 404 && !error.details) return 'That X ad account is not connected any more.';
    if (error.status === 409 && error.code === 'x_ads_error') return 'X is still applying another change. Try again in a moment.';
    if (['media_unreachable', 'media_type', 'media_too_large'].includes(error.code)) return `X did not take the film: ${error.message}`;
    return error.message;
  },
};

const iso = (time) => (Number.isNaN(time) ? null : new Date(time).toISOString());
const promotedOf = (rows, { adgroup_id, post_id }) => idOf(rows.find((row) => row.tweet_id === post_id && (!row.line_item_id || row.line_item_id === adgroup_id) && row.deleted !== true)?.id);

const cardOf = (card) => (/^card:\/\/\d{5,30}$/.test(card?.card_uri ?? '') ? { card_uri: card.card_uri, card_id: text(card.card_id ?? card.id, 40) } : null);

/** What X has done of a film: `{ status, seconds, why }`. One it dropped, because no card used it in a day, has failed. */
async function stateOf(up, account, key) {
  try {
    const { status, check_after_seconds: seconds, error } = await read(up, account, 'media', { media_key: key });
    return { status, seconds: Number.isFinite(seconds) ? Math.min(Math.max(seconds, 0), 60) : 5, why: text(error?.message ?? error, 200) };
  } catch (error) {
    if (error instanceof UploadPostError && error.status === 404 && undone(error)) return { status: 'failed', seconds: 0, why: null };
    throw error;
  }
}

/** The post that is only an ad, as X lists it among those: that it is there says it is not on the profile. */
async function postOf(up, account, same, params = {}) {
  const found = list((await read(up, account, 'posts', { params: { type: 'promoted_only', page_size: 50, ...params } })).posts).find((item) => same(item) && item.nullcast !== false);
  const id = found?.id_str ?? found?.tweet_id;
  return id ? { post_id: String(id), post_url: `https://x.com/${text(found.user?.screen_name, 60) ?? 'i'}/status/${id}` } : null;
}
