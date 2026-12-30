// Having the agent come by itself (server/alarm.mjs): how each one is made to (programs.js), where it is called, and one
// line that says how that goes. On Improve it is under what the agent said, in its own words; on Connections, in its row.
//
// An AI does nothing until somebody tells it to. Some can be called at an address, and those come when something happens
// too; others have a clock of their own, and come each morning.

import { act, agents, api, cloud, fmtDay, fmtTime, guest, h, render, state } from '../core.js';
import { button } from '../parts.js';
import { PROGRAMS, programOf } from '../programs.js';
import { stepList } from './agent.js';
import { land } from './launch.js';

const quiet = (label, run, props = {}) => h('button', { class: 'link-btn', type: 'button', onclick: run, ...props }, label);
const whenOf = (iso) => `${fmtDay(iso)}, ${fmtTime(iso)}`;
/** What there is of it. Nobody but whoever the ads are of has any: it is their agent that comes. */
const alarm = () => (guest() ? null : (state.data.alarm ?? null));

export const isAsking = () => Boolean(state.forms.al_open) && alarm() !== null;

function open(show = true) {
  Object.assign(state.forms, { al_open: show, al_url: '', al_key: '', al_ai: undefined });
  render();
  land(show ? 'al-first' : 'alarm-open');
}

/** Which one it is set for: the one they choose here, else the one that is connected. */
const kindNow = () => (Object.hasOwn(PROGRAMS, state.forms.al_ai ?? '') ? state.forms.al_ai : (agents().map(programOf).find((id) => id && PROGRAMS[id].alarm) ?? agents().map(programOf).find(Boolean) ?? 'other'));

const put = (given) =>
  act('alarm:put', async () => {
    Object.assign(state.data, await api('PUT', '/api/agency/alarm', given));
    open(false);
  });
const remove = () =>
  act('alarm:drop', async () => {
    Object.assign(state.data, await api('DELETE', '/api/agency/alarm'));
    open(false);
  });

/**
 * How it comes back, in one line with the way to change it. `mine`: said by the agent itself, as on Improve. Null where it
 * cannot be: on their own computer, and for whoever they let in.
 */
export function alarmLine({ mine = true } = {}) {
  const now = alarm();
  if (!now || !agents().length) return null;
  const [i, me, was] = mine ? ['I', 'me', 'I was'] : ['It', 'it', 'It was'];
  const say = (text, label, { bad = false } = {}) => h('p', { class: bad ? 'bad-text' : 'fine' }, text, ' ', quiet(label, () => open(), { 'data-key': 'alarm-open' }));
  const { to, last, next } = now;
  if (!to) return say(`${i} only ${mine ? 'come' : 'comes'} when you tell ${me}.`, mine ? 'Have me come by myself…' : 'Have it come by itself…');
  const comes = `${i} ${mine ? 'come by myself' : 'comes by itself'}`;
  if (to.door === 'own') return say(`${comes} each morning, from ${to.name}.`, 'Change it…');
  if (last?.ok === false) return say(`${was} called and could not come. ${last.problem}`, 'Put it right…', { bad: true });
  if (last?.late) return say(`${was} called on ${whenOf(last.at)} and did not come. Look at it in ${to.name === 'your agent' ? 'your AI' : to.name}.`, 'See how it is set…', { bad: true });
  return say(`${comes}.${next && Date.parse(next) > Date.now() + 60_000 ? ` The next time is on ${whenOf(next)}, or before if something happens.` : ''}`, 'Change it…');
}

/** The steps that make one come by itself, and where its address goes when it has one. */
export function alarmSteps() {
  const now = alarm();
  const kind = kindNow();
  const { name, alarm: how = null } = PROGRAMS[kind];
  const { forms } = state;
  const others = forms.al_others;
  const pick = (id) => () => {
    Object.assign(forms, { al_ai: id, al_url: '', al_key: '' });
    render();
  };
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const field = (key, label, more = {}) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), h('input', { type: 'text', 'data-key': key, value: forms[key] ?? '', autocomplete: 'off', spellcheck: 'false', ...more, oninput: (event) => { forms[key] = event.target.value; render(); } }));
  const called = how?.fields;
  return h(
    'section',
    { class: 'link-agent alarm', 'aria-label': 'Coming by itself' },
    others ? h('div', { class: 'ais', role: 'group', 'aria-label': 'Which AI comes by itself?' }, Object.entries(PROGRAMS).filter(([, one]) => one.alarm).map(([id, one]) => h('button', { type: 'button', 'aria-pressed': String(id === kind), 'data-key': `al-${id}`, onclick: pick(id) }, one.name))) : null,
    how ? stepList(how.steps({ words: now.words, url: cloud().url, zone }), PROGRAMS[kind]) : h('p', { class: 'guide-line' }, `${name} has no clock of its own: it only works while you are with it. Another AI can do this part, connected beside it.`),
    called ? h('div', { class: 'alarm-where' }, field('al_url', called[0], { placeholder: 'https://', inputmode: 'url' }), field('al_key', called[1], { type: 'password' })) : null,
    h(
      'div',
      { class: 'actions' },
      called ? button('Call it now', () => put({ url: forms.al_url ?? '', key: forms.al_key ?? '' }), { tone: 'primary', disabled: !(forms.al_url ?? '').trim(), busy: state.busy.has('alarm:put'), 'data-key': 'al-first' }) : null,
      how && !called ? button('It is set', () => put({ own: name }), { tone: 'primary', busy: state.busy.has('alarm:put'), 'data-key': 'al-first' }) : null,
      others ? null : quiet('With another AI…', () => { forms.al_others = true; render(); }, { 'data-key': 'al-others' }),
      now.to ? quiet('Stop it coming by itself', remove, { disabled: state.busy.has('alarm:drop'), 'data-key': 'al-drop' }) : null,
      quiet('Not now', () => open(false), { 'data-key': 'al-no' })
    )
  );
}
