// The agent runs the ads by itself, inside what the owner said yes to once (server/agency.mjs). On Improve: the box with
// the amounts to approve; and once they are, what was spent of it, the agent's own last line, the button that stops
// everything, and below the ads what it did with its reason, what it is finding out and what it has learnt.
//
// What an agent wrote is always drawn as its words, between quotes, and never as something this page says.

import { RUN_SENTENCE, act, api, brain, calledFor, fmtDay, fmtTime, h, money, render, saysYes, state, wanted } from '../core.js';
import { button, sayBox } from '../parts.js';
import { alarmLine, alarmSteps, isAsking } from './alarm.js';
import { guideBox } from './create.js';
import { land } from './launch.js';

const quiet = (label, run, props = {}) => h('button', { class: 'link-btn', type: 'button', onclick: run, ...props }, label);
const agency = () => state.data.agency ?? null;
const DAY = 86_400_000;
/**
 * Whether the box of the agent is the one on top: while there is a budget, and for a while after it was stopped or ended,
 * so that its end is seen. After that the page goes back to saying itself what to do.
 */
export function hasBox() {
  const budget = agency()?.budget;
  if (!budget) return false;
  return budget.open || Date.now() - (budget.state === 'stopped' ? Date.parse(budget.stopped_at ?? '') : Date.parse(`${budget.until}T23:59:59`)) < 3 * DAY;
}

/** A day by itself: `27 Jan`. */
const dayOf = (day) => fmtDay(`${day}T12:00:00`);
const whenOf = (iso) => `${fmtDay(iso)}, ${fmtTime(iso)}`;
const quoted = (text) => (text ? `“${text}”` : null);

// ------------------------------------------------------------- the amounts

const number = (text) => Number(String(text ?? '').trim().replace(/\s/g, '').replace(',', '.'));
const amountOf = (key, { zero = false } = {}) => {
  const value = number(state.forms[key]);
  return Number.isFinite(value) && (value > 0 || (zero && value === 0)) ? value : null;
};

/** What the boxes open with: the budget there is, or one that gives a few ads the money to say something. */
function opens() {
  const { budget, limits, ahead } = agency();
  const { most_now: most } = wanted();
  // Never under what the ads that are on take in a day already.
  const day = budget?.day ?? Math.max(limits.daily * 2, Math.ceil(ahead.day));
  return { ag_total: budget?.total ?? day * 10, ag_day: day, ag_most: most ?? '', ag_films: budget?.films ?? 10, ag_show: budget?.show_first ?? true };
}

/** Opens the amounts under the box, and closes them. */
export function askBudget(open = true) {
  state.forms.ag_open = open;
  if (open) for (const [key, value] of Object.entries(opens())) state.forms[key] = typeof value === 'boolean' ? value : String(value);
  render();
  land(open ? 'ag_total' : 'agency-open');
}

const save = () =>
  act('agency:budget', async () => {
    const { forms } = state;
    const given = { total: amountOf('ag_total'), day: amountOf('ag_day'), films: amountOf('ag_films', { zero: true }) ?? 0, show_first: forms.ag_show !== false, ...(amountOf('ag_most') ? { most: amountOf('ag_most') } : {}) };
    Object.assign(state.data, await api('POST', '/api/agency/budget', given));
    forms.ag_open = false;
    window.scrollTo(0, 0);
  });
const stop = () => act('agency:stop', async () => Object.assign(state.data, await api('POST', '/api/agency/stop')));
const goOn = () => act('agency:on', async () => Object.assign(state.data, await api('POST', '/api/agency/on')));

function box(key, label, unit, { note = null } = {}) {
  return h(
    'label',
    { class: 'agency-field' },
    h('span', null, label),
    h('span', { class: 'wants-money' }, h('input', { type: 'text', class: 'big', 'data-key': key, inputmode: 'decimal', autocomplete: 'off', value: state.forms[key] ?? '', oninput: (event) => { state.forms[key] = event.target.value; render(); } }), unit),
    note ? h('span', { class: 'fine' }, note) : null
  );
}

/** The amounts, and the one yes to all of them: in the place of the box, because it is one thing to decide. */
export function budgetBox() {
  if (!state.forms.ag_open || !agency()?.limits?.currency) return null;
  const before = agency().budget;
  return guideBox({
    head: before?.open ? 'What I may spend' : 'Say yes once, and I run your ads.',
    lines: ['I look at them every day: I turn off what does not sell, give more days to what does, and write and film the next ones. I never go over these amounts, and you can stop me whenever you want.'],
    foot: amounts(),
  });
}

function amounts() {
  const { limits, budget, ahead } = agency();
  const { currency } = limits;
  const { one } = wanted();
  const [total, day] = [amountOf('ag_total'), amountOf('ag_day')];
  const last = new Date(Date.now() + limits.days * 86_400_000).toISOString();
  // What the ads that are on may still spend is of the same money: said before they say yes, not after.
  const on = budget?.open ? budget.spent + budget.coming : ahead.all;
  const wrong = day && day < limits.least ? `TikTok takes no ad with less than ${money(limits.least, currency, true)} a day.` : total && day && total < day ? 'The most in all cannot be less than the most on one day.' : null;
  return h(
    'section',
    { class: 'agency-form', 'aria-label': 'What I may spend' },
    h(
      'div',
      { class: 'agency-fields' },
      box('ag_total', 'In all', currency, { note: `Until ${fmtDay(last)}` }),
      box('ag_day', 'On one day, at most', currency, { note: `An ad takes ${money(limits.least, currency, true)} a day at least` }),
      box('ag_most', `For one ${one}, you would pay`, currency, { note: 'So I know when an ad is too dear' }),
      box('ag_films', 'For filming new ads', 'USD', { note: 'On your own fal account' })
    ),
    h(
      'label',
      { class: 'agency-show' },
      h('input', { type: 'checkbox', 'data-key': 'ag_show', checked: state.forms.ag_show !== false, onchange: (event) => { state.forms.ag_show = event.target.checked; render(); } }),
      h('span', null, 'Show me each new video before it goes out')
    ),
    wrong ? h('p', { class: 'bad-text', role: 'alert' }, wrong) : on > 0 ? h('p', { class: 'fine' }, budget?.open ? `${money(on, currency, true)} of it is spent or on its way.` : `The ads that are on now may spend ${money(on, currency, true)} of it.${total && total < on ? ' That is more than this: nothing new fits until some go off.' : ''}`) : null,
    h(
      'div',
      { class: 'actions' },
      button(total ? `Yes, up to ${money(total, currency, true)} in all` : 'Yes', save, { tone: 'primary', disabled: !total || !day || Boolean(wrong) || !saysYes(), busy: state.busy.has('agency:budget'), pays: true, 'data-key': 'agency-yes' }),
      quiet('Not now', () => askBudget(false), { 'data-key': 'agency-no' })
    )
  );
}

/** The way in, among what the box at the top offers: null where it makes no sense yet. */
export const runLink = () => (agency()?.limits?.currency && saysYes() ? quiet('Let me run them by myself…', () => askBudget(), { 'data-key': 'agency-open' }) : null);

// ---------------------------------------------------------------- the box

/** What of the budget is gone, in one bar: spent, on its way, free. */
function bar({ total, spent, coming, left, today, day, currency, films, camera }) {
  const cash = (value) => money(value, currency, true);
  return h(
    'div',
    { class: 'agency-money' },
    h('p', { class: 'agency-spent' }, h('strong', null, cash(spent)), ` of ${cash(total)} spent`),
    h('progress', { class: 'imp-bar', max: total, value: Math.min(total, spent), 'aria-label': `${cash(spent)} of ${cash(total)} spent` }),
    h('p', { class: 'fine' }, [coming > 0 ? `${cash(coming)} on its way` : null, left >= 0 ? `${cash(left)} free` : `${cash(-left)} over, turned on by you`, `today ${cash(today.may)} of ${cash(day)} at most`, films > 0 ? `filming ${money(camera.paid, 'USD')} of ${money(films, 'USD')}${camera.maybe > 0 ? ` and ${money(camera.maybe, 'USD')} that fal may have charged for one stopped halfway` : ''}` : null].filter(Boolean).join(' · '))
  );
}

/** The box at the top of Improve while there is a budget: how it goes, in the agent's own words, and the way to stop it. */
export function agencyBox() {
  const asking = budgetBox();
  if (asking) return asking;
  if (isAsking()) {
    return guideBox({
      head: 'I can come by myself.',
      lines: ['Each morning, and when something happens: a sale, an ad that TikTok turns down, a video that is finished. Each time I use a little of the plan you have with me.'],
      foot: alarmSteps(),
    });
  }
  const { budget, visiting, last } = agency();
  const name = brain();
  const by = last?.by ?? name;
  const stopped = budget.state === 'stopped';
  const over = !stopped && !budget.open;
  if (stopped || over) {
    return guideBox({
      head: stopped ? `${budget.stopped_by === 'owner' ? 'You stopped everything' : 'Everything is stopped'}.` : `The budget ended on ${dayOf(budget.until)}.`,
      lines: [bar(budget), stopped ? 'Every ad is off, and nothing more is spent. If I go on, the ads stay off until I turn one on.' : 'I turn nothing on until you give me another.', last ? quoted(last.line) : null],
      actions: [stopped ? button('Let it go on', goOn, { tone: 'primary', disabled: !saysYes(), busy: state.busy.has('agency:on'), pays: true, 'data-key': 'agency-on' }) : null, saysYes() ? button(stopped ? 'Change the amounts' : 'Give me another budget', () => askBudget(), { tone: stopped ? '' : 'primary', 'data-key': 'agency-open' }) : null],
    });
  }
  const head = visiting ? 'I am looking at your ads now.' : last ? 'I run your ads.' : 'I can run your ads now.';
  // One that is called says below when it comes next, whatever it had in mind.
  const called = calledFor();
  const back = called ? '' : last?.next && Date.parse(last.next) > Date.now() ? ` Back on ${whenOf(last.next)}.` : ' It meant to be back by now.';
  const said = last ? [h('p', { class: 'agency-line' }, quoted(last.line)), h('span', { class: 'fine' }, `${by}, ${whenOf(last.ended_at ?? last.at)}.${back}`)] : null;
  const start = said || visiting ? [] : called === 'called' ? ['I was called, and I am on my way. It takes a minute or two.'] : [`Tell me in ${name}:`, sayBox(RUN_SENTENCE)];
  return guideBox({
    head,
    lines: [bar(budget), said ? h('div', { class: 'agency-said' }, said) : null, ...start],
    actions: [button('Stop everything', stop, { busy: state.busy.has('agency:stop'), 'data-key': 'agency-stop' }), saysYes() ? quiet('Change the amounts', () => askBudget(), { 'data-key': 'agency-open' }) : null],
    foot: alarmLine(),
  });
}

// ------------------------------------------------------------ the notebook

const SHOWN = 12;

/** Who did it, in a word: the owner's own hand, or the agent. */
const whose = ({ hand, by }) => (hand ? (by === 'owner' ? 'You' : by) : by);

/** What was done, the newest first, each with its reason in the agent's words. */
function did({ did: all, budget }) {
  if (!all.length) return null;
  const { ag_all: whole } = state.forms;
  return h(
    'div',
    { class: 'agency-did' },
    h('h2', { class: 'lbl' }, 'What was done'),
    h(
      'ol',
      null,
      all.slice(0, whole ? all.length : SHOWN).map((one) =>
        h('li', { class: one.hand ? 'is-hand' : null }, h('p', { class: 'agency-when' }, `${whenOf(one.at)} · ${whose(one)}`), h('p', { class: 'agency-what' }, h('strong', null, one.what), one.amount > 0 ? ` · ${money(one.amount, one.currency ?? budget?.currency, true)} at most` : null), one.why ? h('p', { class: 'agency-why' }, quoted(one.why)) : null)
      )
    ),
    all.length > SHOWN && !whole ? quiet(`See the ${all.length - SHOWN} before these`, () => { state.forms.ag_all = true; render(); }, { 'data-key': 'agency-all' }) : null
  );
}

/** What it is finding out now, and what it has learnt. */
function tests({ tests: all, facts }) {
  const open = all.filter((test) => test.state === 'open');
  const learnt = [...all.filter((test) => test.state === 'closed' && test.learned).map((test) => test.learned), ...[...facts].reverse().map((fact) => fact.text)].slice(0, 6);
  const part = (title, items) => (items.length ? h('div', { class: 'imp-note' }, h('h2', { class: 'lbl' }, title), h('ul', { class: 'points' }, items)) : null);
  return [
    part('What I am finding out', open.map((test) => h('li', null, h('strong', null, test.question), ` I expect: ${test.expects} I look on ${dayOf(test.look)}.`))),
    part('What I have learnt', learnt.map((text) => h('li', null, text))),
  ];
}

/** Below the ads: everything the agent did and wrote, or null before the first time. */
export function agencyNotes() {
  const now = agency();
  if (!now || (!now.budget && !now.did.length)) return null;
  const parts = [...tests(now), did(now)].filter(Boolean);
  return parts.length ? h('section', { class: 'agency-notes', 'aria-label': `The notebook of ${brain()}` }, parts) : null;
}
