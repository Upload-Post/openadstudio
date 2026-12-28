// Ads on X and Pinterest, beside the ones on TikTok (server/elsewhere.mjs). On Launch each network has a part of its own:
// what it lacks, its ads, and the film that could go there next. On Improve each has its own rows (improve.js ads).
// Two networks are never added up or compared: each counts in its own way, and one may take back its numbers.
//
// Every amount, date and word comes from the server. What was changed here is sent there, and what comes back is what the
// question shows and the yes approves, with its seal: the server refuses it when anything of it is another by then.

import { BUSY, act, adName, adNow, adState, api, connectThere, failureText, fmtEnd, fmtTime, h, isOn, link, loadNetworks, pauseThere, plural, putAwayThere, putThere, readNetwork, render, state, turnOffAds, yesOr } from '../core.js';
import { ask, button, field, money, playVideo } from '../parts.js';
import { offerAsk, offerButton, unreadBox } from './one-ad.js';

const quiet = (label, run, props = {}) => h('button', { class: 'link-btn', type: 'button', onclick: run, ...props }, label);
const NAMES = new Intl.DisplayNames(['en'], { type: 'region' });
const countryNames = (codes) => {
  const names = (codes ?? []).map((code) => { try { return NAMES.of(code); } catch { return code; } });
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');
};
/** With a full stop, unless what is quoted at its end has its own. */
const stopped = (text) => (/[.!?…]”$/.test(text) ? text : `${text}.`);
const shortPage = (page) => String(page ?? '').replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/$/, '');

/** The networks this Upload-Post has: one it does not offer is not spoken of. */
export const networksHere = () => Object.entries(state.data.networks ?? {}).filter(([, net]) => !net.absent).map(([id, net]) => ({ id, ...net }));
/** Those with ads that have been on: they have numbers, or will. */
export const networksThatRan = () => networksHere().filter((net) => net.launch?.live_since);

// ------------------------------------------------------------- one ad there

function posterOf(base, stamp, name, cls) {
  return h('button', { class: `cut-play ${cls}`, type: 'button', 'aria-label': `Play ${name}`, onclick: () => playVideo(`${base}.mp4?v=${stamp}`, name) }, h('img', { src: `${base}.jpg?v=${stamp}`, alt: '', decoding: 'async' }), h('span', { class: 'lc-play', 'aria-hidden': 'true' }));
}

function adCard(net, id) {
  const { launch: made } = net;
  const ad = made.ads[id];
  const now = adNow(id);
  const name = ad.label ?? adName(id);
  const [word, tone] = adState(made, id);
  const { currency, timezone } = made.account;
  const off = [...state.busy].some((key) => key.startsWith('off:') && key.slice(4).split(',').includes(id));
  // One with no money left is on all the same: it spends again when there is some.
  const on = isOn(id) || now?.standing === 'broke';
  return h(
    'li',
    { class: `lc-ad ${tone ? `is-${tone}` : ''}` },
    ad.kept ? posterOf(`/launch/video/${id}`, made.id, name, 'lc-poster') : h('div', { class: 'lc-poster none', 'aria-hidden': 'true' }),
    h('p', { class: 'lc-ad-name' }, h('strong', null, name), h('span', { class: `lc-state ${tone}` }, word)),
    on ? h('p', { class: 'lc-of' }, `${money(now.daily, currency, true)} a day${now.ends_at ? ` · until ${fmtEnd(now.ends_at, timezone)}` : ''}`) : null,
    ad.text ? h('p', { class: 'lc-ad-say clamp3', title: ad.text }, `“${ad.text}”`) : null,
    ad.note ? h('p', { class: 'lc-ad-note' }, ad.note) : null,
    offerAsk(`nw-${net.id}`, id) ?? (on ? quiet(off ? 'Turning off…' : 'Turn off', () => turnOffAds([id]), { disabled: off, 'aria-label': `Turn off ${name}` }) : now?.on ? offerButton('on', id, `nw-${net.id}`, null) : null)
  );
}

// ------------------------------------------------------------- the next one

const FIELDS = ['days', 'daily', 'text', 'title', 'page', 'countries'];
const keyOf = (net, name) => `nw_${net}_${name}`;
const formOf = (net) => (state.forms[`nw_${net}`] ??= {});

/** The boxes as the server would fill them, for this film. */
function fill(net, offer) {
  for (const name of FIELDS) {
    const value = offer?.[name];
    state.forms[keyOf(net.id, name)] = value === undefined || value === null ? (name === 'days' ? String(net.limits.days) : name === 'daily' ? String(net.limits.daily ?? '') : '') : [value].flat().join(', ');
  }
}

/** What was written over what the server had, and nothing else: what was not touched stays its to say. */
function changed(net, offer) {
  const typed = Object.fromEntries(FIELDS.map((name) => [name, String(state.forms[keyOf(net.id, name)] ?? '').trim()]));
  const was = (name) => [offer?.[name] ?? ''].flat().join(', ');
  const given = {};
  for (const name of ['text', 'title', 'page']) if (typed[name] !== was(name)) given[name] = typed[name];
  if (typed.countries !== was('countries')) given.countries = typed.countries.split(/[\s,;]+/).filter(Boolean).map((code) => code.toUpperCase());
  const number = (text) => (text ? Number(text.replace(',', '.')) : null);
  return { given, days: number(typed.days), daily: number(typed.daily) };
}

/** Asks the server what it comes to with what is written now, and opens the question with that. */
const price = (net, offer) =>
  act(`offer:${net.id}`, async () => {
    const form = formOf(net.id);
    form.wrong = null;
    try {
      const more = form.open ? changed(net, offer) : { given: {} };
      form.asked = { ...(await api('POST', '/api/networks/offer', { network: net.id, hook: offer.scene, ...more })).offer, given: more.given };
    } catch (error) {
      form.wrong = error.message;
      // Refused, the ads there may stand in another way than this page shows.
      await refresh().catch(() => {});
    }
  });

function question(net, asked) {
  const form = formOf(net.id);
  const cash = (value) => money(value, asked.currency, true);
  const from = String(asked.from?.handle ?? asked.from?.name ?? '').replace(/^@/, '');
  const name = asked.label.replace(new RegExp(` on ${net.name}$`), '');
  const x = net.id === 'x';
  return ask({
    title: `Put “${name}” on ${net.name}?`,
    line: `${net.name} can spend up to ${cash(asked.amount)} from ${asked.account?.name ?? 'your ad account'}: ${cash(asked.daily)} a day until ${fmtEnd(asked.ends_at, asked.account?.timezone)}. Turn it off any time.`,
    note: [
      `It is shown in ${countryNames(asked.countries)}, and comes out from ${from ? `@${from}` : 'your account'} only as an ad.`,
      stopped(`It says “${asked.text}”${asked.notice ? ` and, under it, “${asked.notice}”` : ''}`),
      `${asked.title ? `${x ? 'Its card' : 'Its title'}, “${asked.title}”, ` : 'It '}opens ${shortPage(asked.page)}.`,
      x ? null : 'Pinterest marks it as made with AI, and may take some minutes over the film.',
      Number.isFinite(asked.left) ? `The account has ${cash(asked.left)} left, and stops there.` : null,
    ].filter(Boolean).join(' '),
    yes: yesOr(`Yes, spend up to ${cash(asked.amount)}`),
    onYes: () => {
      form.asked = null;
      return putThere(asked);
    },
    onNo: () => {
      form.asked = null;
      render();
    },
    busy: state.busy.has('run:put-ad'),
  });
}

/** The film that could go there: what it says, for how much, and the one button. Another one, or other words, from the links. */
function nextCard(net) {
  if (state.data.active_run?.task === 'put-ad') return null;
  const offers = Object.values(net.add ?? {});
  if (!offers.length) return Object.keys(net.launch?.ads ?? {}).length ? null : h('p', { class: 'fine' }, `Once a video is finished it can go on ${net.name}.`);
  const form = formOf(net.id);
  const offer = offers.find((one) => one.scene === form.scene) ?? offers[0];
  if (form.filled !== offer.hook) {
    Object.assign(form, { filled: offer.hook, asked: null, wrong: null, open: Boolean(offer.why_not) });
    fill(net, offer);
  }
  if (form.asked) return question(net, form.asked);
  const name = offer.label.replace(new RegExp(` on ${net.name}$`), '');
  const running = state.data.active_run;
  const last = state.data.runs[0];
  const failed = last?.task === 'put-ad' && last.status === 'failed' && offer.begun ? failureText(last) : null;
  const wrong = form.wrong ?? failed ?? offer.why_not ?? (offer.begun && offer.why ? `It was not finished: ${offer.why}` : null);
  const box = (label, key, props = {}) => field(label, keyOf(net.id, key), props);
  const kept = adNowVideo(offer.scene);
  return h(
    'div',
    { class: 'nw-next' },
    posterOf(kept.base, kept.stamp, name, 'nw-poster'),
    h(
      'div',
      { class: 'nw-text' },
      h('h3', null, `“${name}” ${offer.begun ? `was begun on ${net.name}` : `can go on ${net.name}`}`),
      offer.amount && !form.open ? h('p', { class: 'nw-line' }, `${money(offer.daily, offer.currency, true)} a day for ${plural(offer.days, 'day')}, in ${countryNames(offer.countries)}.`) : null,
      form.open
        ? h(
            'div',
            { class: 'nw-form' },
            box(`Money a day${net.known?.account?.currency ? `, in ${net.known.account.currency}` : ''}`, 'daily', { inputmode: 'decimal' }),
            box('Days', 'days', { inputmode: 'numeric' }),
            box('What it says', 'text', { multiline: true, rows: 3 }),
            box(net.id === 'x' ? 'The line on its card' : 'Its title', 'title'),
            box('The page it opens', 'page', { inputmode: 'url' }),
            box('Countries', 'countries', { placeholder: 'US, GB' })
          )
        : offer.text
          ? h('p', { class: 'lc-ad-say clamp3', title: offer.text }, `“${offer.text}”`)
          : null,
      wrong ? h('p', { class: 'lc-ad-note', role: 'alert' }, wrong) : null,
      h(
        'div',
        { class: 'actions' },
        button(form.open || !offer.amount ? `See what it costs on ${net.name}` : `${offer.begun ? 'Go on with it' : `Put it on ${net.name}`} · ${money(offer.amount, offer.currency, true)} at most`, () => price(net, offer), { busy: state.busy.has(`offer:${net.id}`), disabled: Boolean(running), title: running ? BUSY : null, 'data-key': `nw-put-${net.id}` }),
        form.open ? null : quiet('Change it', () => { form.open = true; render(); }, { 'data-key': `nw-change-${net.id}` }),
        offers.length > 1
          ? h(
              'label',
              { class: 'nw-other' },
              h('span', { class: 'unseen' }, 'Another video'),
              h('select', { 'data-key': `nw-scene-${net.id}`, onchange: (event) => { form.scene = event.target.value; render(); } }, offers.map((one) => h('option', { value: one.scene, selected: one.scene === offer.scene ? true : null }, one.label.replace(new RegExp(` on ${net.name}$`), ''))))
            )
          : null
      )
    )
  );
}

/** Where the film of a scene is played from: the copy its ad on TikTok runs with, else the finished video. */
function adNowVideo(scene) {
  const made = state.data.launch.launch;
  if (made?.ads?.[scene]?.kept) return { base: `/launch/video/${scene}`, stamp: made.id };
  const video = (state.data.creative.videos ?? []).find((item) => item.hook === scene);
  return { base: `/creative/${scene}`, stamp: Date.parse(video?.made_at ?? '') || 0 };
}

// ------------------------------------------------------------ on Launch

/** What it lacks, in a line, with the one thing that puts it right. The page of the network opens from a link: a browser stops a window nobody pressed for. */
function lackCard(net) {
  const { line, connect, url, label } = net.lacks;
  const at = state.networks.urls[net.id];
  const again = quiet('I have done it', () => loadNetworks(true), { disabled: state.networks.loading });
  return h(
    'div',
    { class: 'nw-lack' },
    h('p', null, line),
    h('div', { class: 'actions' }, connect ? (at ? link(at, `Open ${net.name} to connect it ↗`, 'btn') : button(connect, () => connectThere(net.id), { busy: state.busy.has(`connect:${net.id}`) })) : url ? link(url, label, 'btn') : null, again)
  );
}

function part(net) {
  const ids = Object.keys(net.launch?.ads ?? {});
  const said = state.networks.said[net.id];
  const live = ids.some(isOn);
  const from = String((net.launch ?? net.known)?.from?.handle ?? '').replace(/^@/, '');
  const checking = !net.known && !said;
  const body = !net.known
    ? checking
      ? h('p', { class: 'fine' }, h('span', { class: 'spin' }), ` Looking at your ${net.name} account…`)
      : h('div', { class: 'nw-lack' }, h('p', null, said), h('div', { class: 'actions' }, button('Try again', () => loadNetworks(true), { busy: state.networks.loading })))
    : net.lacks
      ? lackCard(net)
      : nextCard(net);
  return h(
    'section',
    { class: `sec nw is-${net.id}`, 'aria-label': `On ${net.name}`, 'data-network': net.id },
    h('h2', { class: 'lbl nw-title' }, `On ${net.name}`, live ? h('span', { class: 'live' }, 'Live') : null, from && !net.lacks ? h('span', { class: 'nw-from' }, `@${from}`) : null),
    unreadBox(net.launch, { name: net.name, manager: net.manager, url: net.url, onYes: () => putAwayThere(net.id), busy: state.busy.has(`away:${net.id}`) }),
    ids.length ? h('ul', { class: `lc-ads n-${Math.min(Math.max(ids.length, 4), 6)}` }, ids.map((id) => adCard(net, id))) : null,
    body,
    ids.length
      ? h(
          'p',
          { class: 'lc-foot' },
          link(net.url, `Open ${net.manager} ↗`, 'link-btn'),
          quiet(state.busy.has(`network:${net.id}`) ? 'Reading…' : 'Refresh', () => readNetwork(net.id), { disabled: state.busy.has(`network:${net.id}`) }),
          live && ids.length > 1 ? quiet(`Pause them on ${net.name}`, () => pauseThere(net.id), { disabled: state.busy.has(`pause:${net.id}`) }) : null,
          net.launch.checked_at ? h('span', { class: 'lc-checked' }, `Checked ${fmtTime(net.launch.checked_at)}`) : null
        )
      : null
  );
}

/** The parts of the other networks, under TikTok's. They are looked at when the page opens, and once is enough. */
export function networksOnLaunch() {
  if (!state.data.connections.upload_post.connected) return null;
  const nets = networksHere();
  const box = state.networks;
  if (!box.loading && !box.asked) setTimeout(() => loadNetworks(), 0);
  // With no film finished and no ad there, there is nothing to do on any of them yet.
  return nets.filter((net) => net.launch || Object.keys(net.add ?? {}).length || (state.data.creative.videos ?? []).length || Object.keys(state.data.launch.launch?.ads ?? {}).length).map(part);
}
