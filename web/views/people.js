// The people of the web version (server/cloud/team.mjs): who the owner lets into their ads, on Connections; and, for whoever
// was let in, whose ads these are, what they may do, and the page of somebody who only looks.

import { adName, adState, agents, broughtBy, changePerson, cloud, copyText, countedAs, dropPerson, fmtDay, fmtTime, guest, h, invitePerson, launchNow, leaveAds, money, plural, render, seeAds, signOutEverywhere, state } from '../core.js';
import { ask, button, pageHead, playVideo, tag } from '../parts.js';
import { shownOf } from './create.js';
import { adVideo } from './launch.js';
import { networksHere } from './networks.js';

const quiet = (label, run, props = {}) => h('button', { class: 'link-btn', type: 'button', onclick: run, ...props }, label);

/** What each may do, in the words of the list and of the menu. */
const ROLES = {
  see: ['Look', 'They see the ads, the videos and the numbers. They change nothing.'],
  run: ['Manage', 'They also write scenes and turn ads off. What costs money waits for your yes.'],
  approve: ['Approve', 'They also say yes to what costs money. It is paid with your accounts.'],
};

const menu = (value, onchange, props = {}) => h('select', { ...props, onchange: (event) => onchange(event.target.value) }, Object.entries(ROLES).map(([id, [name]]) => h('option', { value: id, selected: id === value }, name)));

// ------------------------------------------------------------- on Connections, for the owner

function person(one) {
  const busy = state.busy.has(`person:${one.id}`);
  const facts = one.over ? 'The invitation is over' : one.joined ? [`In since ${fmtDay(one.since)}`, one.agents ? plural(one.agents, 'agent') : null].filter(Boolean).join(' · ') : `Invited. The link works until ${fmtDay(one.ends)}`;
  const out = () => {
    state.forms.person_out = one.joined ? one.id : null;
    if (one.joined) render();
    else dropPerson(one);
  };
  const shut = () => {
    state.forms.person_out = null;
    render();
  };
  return h(
    'li',
    { class: 'person' },
    h('div', { class: 'person-who' }, h('strong', null, one.email), h('span', { class: 'fine' }, facts)),
    menu(one.role, (role) => changePerson(one, role), { 'aria-label': `What ${one.email} can do`, disabled: busy, 'data-key': `role-${one.id}` }),
    quiet(one.joined ? 'Take out' : 'Take back', out, { disabled: busy, 'aria-label': `${one.joined ? 'Take out' : 'Take back the invitation of'} ${one.email}` }),
    state.forms.person_out === one.id ? ask({ title: `Take ${one.email} out?`, line: 'They and their agent stop seeing your ads at once. What they made stays.', yes: 'Yes, take them out', onYes: () => dropPerson(one), onNo: shut, busy }) : null
  );
}

/** What the people who may say yes have said yes to, the last times: whose money it is sees it. */
function saidYes() {
  const all = cloud().said_yes ?? [];
  if (!all.length) return null;
  return h('div', { class: 'people-yes' }, h('h3', { class: 'lbl' }, 'What they said yes to'), h('ul', null, all.map(({ at, who, title, what, amount, currency }) => h('li', null, `${title ?? what}${amount > 0 ? `, ${money(amount, currency ?? 'USD')} at most` : ''} `, h('span', { class: 'fine' }, `${who}, ${fmtDay(at)} ${fmtTime(at)}`)))));
}

export function people() {
  const { people: all, forms } = state;
  if (!all || guest() || !all.own) return null;
  const role = forms.invite_role ?? 'see';
  const made = forms.invite_made;
  const send = (event) => {
    event.preventDefault();
    invitePerson(String(forms.invite_email ?? ''), role);
  };
  return h(
    'section',
    { class: 'people', 'aria-label': 'People' },
    h('h2', null, 'People'),
    h('p', { class: 'fine' }, 'Let somebody see your ads, or run them with you.'),
    h(
      'form',
      { class: 'people-new', onsubmit: send },
      h('input', { type: 'text', inputmode: 'email', 'data-key': 'invite_email', 'data-lpignore': 'true', 'data-1p-ignore': 'true', 'aria-label': 'Their email at Upload-Post', placeholder: 'Their email', maxlength: 320, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', value: forms.invite_email ?? '', oninput: (event) => void (forms.invite_email = event.target.value) }),
      menu(role, (value) => ((forms.invite_role = value), render()), { 'aria-label': 'What they can do', 'data-key': 'invite_role' }),
      h('button', { class: 'btn', type: 'submit', disabled: state.busy.has('invite') }, state.busy.has('invite') ? h('span', { class: 'spin' }) : null, 'Invite')
    ),
    h('p', { class: 'fine' }, ROLES[role][1]),
    made ? h('div', { class: 'people-link', role: 'status' }, h('p', null, 'Send this link to ', h('strong', null, made.email), '. It opens only for them, and works for a week.'), h('span', { class: 'cmd' }, h('code', null, made.link)), button('Copy the link', () => copyText(made.link, 'Copied. Send it to them.'), { tone: 'primary sm', 'data-key': 'invite-copy' })) : null,
    all.people.length ? h('ul', { class: 'people-all' }, all.people.map(person)) : null,
    saidYes()
  );
}

// ------------------------------------------------------------- out of every browser

const outEverywhere = (open) => () => {
  state.forms.out_everywhere = open;
  render();
};
/** For a browser that was lost, or one that somebody else used. It is asked first: each agent has to be connected again. */
export const everywhereLink = () => quiet('Sign out everywhere', outEverywhere(true));
export const everywhere = () =>
  state.forms.out_everywhere
    ? ask({
        title: 'Sign out everywhere?',
        line: 'Every browser you are signed in with goes out, this one too, and your agents are disconnected. The ads stay as they are.',
        note: !guest() && state.people?.people.length ? 'The people you let in stay in. Take out whoever you do not know, in the list below.' : null,
        yes: 'Yes, sign out everywhere',
        onYes: signOutEverywhere,
        onNo: outEverywhere(false),
        busy: state.busy.has('sign-out'),
      })
    : null;

// ------------------------------------------------------------- for whoever was let in

/** Whose ads this browser is on, and the way to the others. Null for whoever only has their own. */
export function whose() {
  const all = state.people;
  if (!all?.places.length) return null;
  const at = all.on ?? '';
  return h(
    'label',
    { class: 'rail-whose' },
    h('span', { class: 'rail-head' }, 'Whose ads'),
    h('select', { 'aria-label': 'Whose ads', disabled: state.busy.has('see'), onchange: (event) => seeAds(event.target.value || null) }, all.own ? h('option', { value: '', selected: !at }, 'Your ads') : null, all.places.map(({ id, email }) => h('option', { value: id, selected: id === at }, email)))
  );
}

/** A line on top of every page of somebody else's ads: whose they are, and what happens with what costs money. */
export function guestBar() {
  const me = guest();
  if (!me) return null;
  const line = { see: 'You can look at everything here.', run: 'What costs money goes to them for a yes.', approve: 'What you say yes to is paid with their accounts.' }[me.role];
  return h('p', { class: 'guestbar' }, 'The ads of ', h('strong', null, cloud().email), `. ${line}`);
}

/** Connections, on the ads of somebody else: the accounts are the owner's, and the way out. `rows`: this person's own agents. */
export function guestConnections(rows) {
  const { email } = cloud();
  const shut = (open) => () => {
    state.forms.leave_ads = open;
    render();
  };
  return h(
    'div',
    { class: 'page' },
    pageHead({ title: 'Your connections', line: `Upload-Post and fal are the ones of ${email}. Only they change them.` }),
    guest().role === 'see' ? null : h('ul', { class: 'conns' }, rows()),
    guest().role === 'see' || !agents().length ? null : h('p', { class: 'fine people-note' }, 'An agent works on the ads you were looking at when you connected it. To put it on others, choose them first and connect it again.'),
    state.forms.leave_ads
      ? ask({ title: `Leave the ads of ${email}?`, line: 'You and your agent stop seeing them. To come back you need another invitation.', yes: 'Yes, leave', onYes: () => leaveAds(state.people.on), onNo: shut(false), busy: state.busy.has('see') })
      : (everywhere() ?? h('p', { class: 'conn-foot' }, quiet('Leave these ads', shut(true)), ' ', h('span', { class: 'conn-sep', 'aria-hidden': 'true' }), ' ', everywhereLink()))
  );
}

// ------------------------------------------------------------- the page of whoever only looks

const video = (src, pic, name) => h('button', { class: 'cut-play look-video', type: 'button', 'aria-label': `Play ${name}`, onclick: () => playVideo(src, name) }, h('img', { src: pic, alt: '', decoding: 'async' }), h('span', { class: 'cut-go', 'aria-hidden': 'true' }, 'Play'));

/** The ads of one network: a card an ad with its video, how it stands and its numbers. */
function adsOf({ id, name, made, results, counts }) {
  const hooks = [...new Set([...Object.keys(made?.ads ?? {}), ...(results?.rows ?? []).map((row) => row.hook)])];
  if (!hooks.length) return null;
  const { currency, totals, rows = [] } = results ?? {};
  const all = hooks.map((hook) => ({ hook, row: rows.find((row) => row.hook === hook) ?? null })).sort((one, other) => (other.row?.spend ?? 0) - (one.row?.spend ?? 0));
  const draw = () =>
    h(
      'section',
      { class: 'look-net', 'aria-label': `Ads on ${name}` },
      h('h2', null, `On ${name}`),
      totals ? h('p', { class: 'imp-totals' }, [`${money(totals.spend, currency)} spent`, totals.impressions ? plural(Number(totals.clicks).toLocaleString('en-US'), 'click') : null, totals.signups === null ? null : broughtBy(totals.signups), totals.cost_per_signup ? `${money(totals.cost_per_signup, currency)} each` : null].filter(Boolean).join(' · ')) : h('p', { class: 'fine' }, 'No numbers yet.'),
      h(
        'ul',
        { class: 'look-ads' },
        all.map(({ hook, row }) => {
          const [word, tone] = made?.ads?.[hook] ? adState(made, hook) : ['Ended', ''];
          const ran = id === 'tiktok' ? adVideo(made, hook) : null;
          const label = row?.label ?? adName(hook);
          const facts = row ? [`${money(row.spend, currency)} spent`, row.impressions ? plural(Number(row.clicks).toLocaleString('en-US'), 'click') : null, row.signups === null ? null : broughtBy(row.signups), row.cost_per_signup ? `${money(row.cost_per_signup, currency)} each` : null] : [];
          return h('li', null, ran ? video(`${ran.base}.mp4?v=${ran.stamp}`, `${ran.base}.jpg?v=${ran.stamp}`, label) : null, h('div', null, h('p', { class: 'look-name' }, h('strong', null, label), tag(word, tone === 'warn' ? 'warn' : '')), facts.filter(Boolean).map((fact) => h('p', null, fact))));
        })
      )
    );
  return counts ? countedAs(counts, draw) : draw();
}

/** Everything there is to see, on one page with nothing to press but the videos. */
export function looking() {
  const { creative, results } = state.data;
  const made = launchNow();
  const nets = [{ id: 'tiktok', name: 'TikTok', made, results: results.results }, ...networksHere().map((net) => ({ id: net.id, name: net.name, made: net.launch ?? null, results: net.results ?? null, counts: net.counts }))].map(adsOf).filter(Boolean);
  const scenes = (creative.plan?.hooks ?? []).map((hook) => ({ hook, shown: shownOf(hook, creative) })).filter(({ shown }) => shown.src);
  return h(
    'div',
    { class: 'page look' },
    pageHead({ title: 'Their ads' }),
    nets.length ? nets : h('p', { class: 'body-lg' }, 'No ad has run yet.'),
    scenes.length
      ? h('section', { class: 'look-net', 'aria-label': 'Videos' }, h('h2', null, 'Videos'), h('ul', { class: 'look-ads' }, scenes.map(({ hook, shown }) => h('li', null, video(shown.src, shown.pic, hook.name ?? hook.id), h('div', null, h('p', { class: 'look-name' }, h('strong', null, hook.name ?? hook.id)), h('p', null, shown.kind === 'video' ? 'Finished' : 'Free sketch'))))))
      : null
  );
}
