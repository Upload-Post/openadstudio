// One ad at a time, beside the ones that run: adding a video that is made, giving an ad more days, turning one on again.
// Create, Launch and Improve all offer it, and all of them through here, so the amount is always asked the same way: the
// button says the most it may cost, and pressing it draws the question in its place with that amount on the yes. The
// amounts are the server's (server/launch.mjs offerOn, offerAdd) and what is approved is exactly the one shown.

import { BUSY, adName, adNow, addAd, failureText, fmtEnd, h, keptText, link, madeOf, netOf, plural, render, sharesWith, state, turnOnAd, yesOr } from '../core.js';
import { ask, button, money } from '../parts.js';

/** What it would cost now, or null when it cannot be done. `kind`: 'add' a video, 'on' again, or 'more' days. */
/** The id of the launch an ad is of, on its own network. */
const launchOf = (hook) => madeOf(hook)?.id;
const offerOf = (kind, hook) => (kind === 'add' ? state.data.launch.add?.[hook] : adNow(hook)?.[kind]) ?? null;
const most = (offer) => money(offer.amount, offer.currency, true);

/** What the button says: 'Add Wedding Vows · €40 at most'. Without an amount when nothing more would be spent (`sharesWith`). */
export function offerLabel(kind, hook) {
  const offer = offerOf(kind, hook);
  const what = kind === 'add' ? `Add ${adName(hook)}` : kind === 'on' ? `Turn ${adName(hook)} on again` : `Give it ${plural(offer.days, 'more day', 'more days')}`;
  return offer.amount ? `${what} · ${most(offer)} at most` : what;
}

/** Opens the question at `where` ('box', 'row', 'create' or 'launch'): only one is open at a time. `from`: the button that opened it. */
export const openOffer = (kind, hook, where) => (event) => {
  state.forms.ad_ask = { kind, hook, where, launch: launchOf(hook), from: event?.currentTarget?.dataset?.key ?? null };
  render();
};

/** The button that opens the question. `tone` null draws it as a quiet link. A video goes up in a run, and one runs at a time. */
export function offerButton(kind, hook, where, tone = 'primary') {
  const wait = kind === 'add' && Boolean(state.data.active_run);
  const props = { disabled: wait, title: wait ? BUSY : null };
  const open = openOffer(kind, hook, where);
  return tone === null ? h('button', { class: 'link-btn', type: 'button', onclick: open, ...props }, offerLabel(kind, hook)) : button(offerLabel(kind, hook), open, { tone, ...props });
}

/** The question open at `where` (of this ad, when one is given), or null: how much, from where, until when. */
export function offerAsk(where, only = null) {
  const { kind, hook, where: at, from, launch: about } = state.forms.ad_ask ?? {};
  // It is about an ad of that launch: with another one there it closes.
  const offer = at === where && (!only || only === hook) && about === launchOf(hook) ? offerOf(kind, hook) : null;
  if (!offer) return null;
  const name = adName(hook);
  const made = madeOf(hook);
  const account = made?.account?.name ?? 'your ad account';
  const beside = offer.amount ? null : sharesWith(hook);
  return ask({
    title: kind === 'add' ? `Add ${name} to your ads?` : kind === 'on' ? `Turn ${name} on again?` : `Give ${name} ${plural(offer.days, 'more day', 'more days')}?`,
    line: beside
      ? `It shares ${adName(beside)}’s ${money(offer.daily, offer.currency, true)} a day: nothing more is spent.`
      : `${netOf(hook)?.name ?? 'TikTok'} can spend up to ${most(offer)}${kind === 'more' ? ' more' : ''} from ${account}: ${money(offer.daily, offer.currency, true)} a day${offer.ends_at ? ` until ${fmtEnd(offer.ends_at, made?.account?.timezone)}` : ''}. Turn it off any time.`,
    // What a new ad will say, and the page it opens: an agent's question says them too.
    note: kind === 'add' && offer.text ? `It says “${offer.text}”${offer.page ? ` and opens ${offer.page.replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/$/, '')}` : ''}.` : null,
    yes: yesOr(beside ? 'Yes, turn it on' : `Yes, spend up to ${most(offer)}`),
    onYes: () => (kind === 'add' ? addAd(offer) : turnOnAd(offer)),
    onNo: () => {
      state.forms.ad_ask = null;
      render();
      // Whoever goes by keyboard is back where the question was opened.
      if (from) document.querySelector(`[data-key="${from}"]`)?.focus();
    },
    busy: state.busy.has('run:add-ad') || state.busy.has(`on:${hook}`),
  });
}

/**
 * For ads that were to be put away and whose network did not say how they stand (server/launch.mjs lookBefore): they look
 * there and say that they are off. Without it one that never answers would keep them here for ever. Null for any other.
 */
export const unreadBox = (made, { name, manager, url, onYes, busy }) =>
  made?.unread
    ? h(
        'section',
        { class: 'note warn', 'aria-label': `Are these ads off on ${name}?` },
        h('p', null, `${name} did not say whether these ads are off, so they were not put away. Look at them in ${manager}. If they are off there, put them away: they are not shown here after that, and a new campaign can be made.`),
        h('div', { class: 'actions' }, link(url, `Open ${manager} ↗`, 'btn'), button('They are off, put them away', onYes, { busy }))
      )
    : null;

/** Why the last video was not added, while that is the latest thing that happened: said beside the button that tries again. */
export function addFailed() {
  const last = state.data.runs[0];
  return last?.task === 'add-ad' && last.status === 'failed' ? h('span', { class: 'bad-text' }, `The last try did not finish. ${failureText(last)} ${keptText('add-ad')}`) : null;
}
