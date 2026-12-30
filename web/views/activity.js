// Every run, and for the one picked what it did. This is the one page where logs live: the other pages
// say a run is working, or that it failed and why, and send the reader here for the steps.

import { TASKS, adSteps, cannotRun, cloud, drawsItself, engineName, failureText, fmtDay, fmtDuration, fmtTime, go, h, nothingLost, openRun, planOptions, startTask, state, steps, usd } from '../core.js';
import { button, capped, elapsed, foldRow, locked, logLine, pageHead, prose, toggle } from '../parts.js';

// The word beside a run that did not simply finish. A finished run needs none.
const STATE_WORD = { running: ['run', 'Running'], failed: ['bad', 'Failed'], cancelled: ['off', 'Stopped'] };

/**
 * A dot between two facts. It is drawn by the stylesheet, so it reads as a separator and is not counted
 * as a word; the spaces around it keep the facts apart for a screen reader and for copying.
 */
const sep = () => [' ', h('span', { class: 'act-sep', 'aria-hidden': 'true' }), ' '];
/** Facts in one line with dots between them: 'Took 2 min 01 s · Spent on fal $3.36'. */
const joined = (items) => items.filter(Boolean).flatMap((item, index) => (index ? [sep(), item] : [item]));
/** The name of a kind of run: 'Winning ads', 'Create · videos'. */
const nameOf = (run) => joined(String(TASKS[run.task]?.label ?? run.title ?? 'Run').split(' · '));

const stateWord = (run) => {
  const word = STATE_WORD[run.status];
  return word ? h('span', { class: `state act-state ${word[0]}` }, word[1]) : null;
};

function runItem(run) {
  return h(
    'button',
    { class: 'run-item', type: 'button', 'aria-current': run.id === state.viewRun ? 'true' : null, onclick: () => openRun(run.id) },
    h('span', { class: 'run-item-top' }, h('strong', null, nameOf(run)), stateWord(run)),
    h('span', { class: 'run-item-meta' }, joined([fmtDay(run.started_at), fmtTime(run.started_at)]))
  );
}

// The videos and the launch are OpenAdStudio's own work: what they made stays. A research run that did not finish saved nothing.
const own = (run) => run.engine === 'openads';
const keptOf = (run) => (own(run) ? 'What was made is kept.' : run.task === 'finish-creatives' ? 'Nothing is lost.' : run.task === 'bring-business' ? 'It is as it was on your computer.' : run.outside && !drawsItself() ? 'What your agent had written is still on your computer.' : 'Nothing was saved.');

/**
 * The way on after a run that did not finish, or null. Only for the latest run of its kind: an older
 * one was already followed by another. Videos and the launch are not started from here: money and posts
 * are decided on their own page, so these two only open it.
 */
function tryAgain(run) {
  const latest = state.data.runs.find((item) => item.task === run.task);
  if (latest?.id !== run.id) return null;
  const view = TASKS[run.task]?.view;
  if (run.task === 'make-creatives') return button(!cloud() ? 'Finish the videos…' : nothingLost(run) ? 'Go to Create' : 'Try again…', () => go(view), { tone: 'primary' });
  // The agent does it when it is told, and Create says what to tell it.
  if (run.task === 'finish-creatives') return button('Go to Create', () => go(view), { tone: 'primary' });
  if (run.task === 'launch-ads') return button('Continue the launch…', () => go(view), { tone: 'primary' });
  const step = [...steps(), ...adSteps()].find((item) => item.task === run.task);
  const why = step ? cannotRun(step) : null;
  // A button that cannot be used is not drawn: the reason is, in its place.
  if (why) return h('p', { class: 'fine' }, why);
  const extra = run.task === 'research-ads' && !cloud() ? { browser: Boolean(run.browser) } : run.task === 'plan-creatives' ? planOptions() : {};
  return button('Try again', () => startTask(run.task, extra), { tone: 'primary', busy: state.busy.has(`run:${run.task}`) });
}

/** What is behind 'Details': the raw output of a failure, what the run would cost at API prices, and what ran it. */
function detailsOf(run) {
  // A run of OpenAdStudio's own costs what it paid fal, said beside it ('Spent on fal'); usage at API prices is the brain's.
  const usage = Number.isFinite(run.cost_usd) && !own(run) ? `Usage ${usd(run.cost_usd)} at API prices` : null;
  const by = own(run) ? (run.who ? `Approved by ${run.who}` : 'Run by OpenAdStudio') : `Run by ${run.agent ?? engineName(run.engine)}${run.browser ? ' in your Chrome' : ''}`;
  const raw = run.status === 'failed' && (run.detail || run.error) ? h('pre', { class: 'raw' }, run.detail ?? run.error) : null;
  return h('div', { class: 'act-details' }, h('p', { class: 'fine' }, joined([by, usage])), raw);
}

const detailsLink = (run) => h('button', { class: 'link-btn', type: 'button', 'aria-expanded': String(state.open.has(`details-${run.id}`)), onclick: () => toggle(`details-${run.id}`) }, 'Details');

/** The closing words of a run, two lines of them until asked for the rest. */
function summaryOf(run) {
  const id = `summary-${run.id}`;
  const text = String(run.summary ?? '').trim();
  if (!text) return null;
  // As one flowing text, so the two lines are two lines of words and not two list items.
  const flat = text.replace(/^\s*[-*•]\s+/gm, '').replace(/\*\*/g, '').replace(/\s*\n+\s*/g, ' ');
  const long = flat.length > 150;
  const open = state.open.has(id);
  return h(
    'div',
    { class: 'act-summary' },
    open ? h('div', { class: 'act-sum-full' }, prose(text)) : h('p', { class: `act-sum ${long ? 'cut' : ''}` }, flat),
    long ? h('button', { class: 'link-btn', type: 'button', onclick: () => toggle(id) }, open ? 'Show less' : 'Show more') : null
  );
}

// Runs whose log has been opened for the reader once. After that the row stays as the reader leaves it.
const opened = new Set();

/**
 * The log, folded under 'Steps (N)'. By default only what Claude Code wrote, what OpenAdStudio itself said and
 * any error; the searches and pages it opened are behind 'Show every step'. A failed run shows its last lines.
 */
function stepsRow(run, events) {
  const id = `steps-${run.id}`;
  // A run that works, or that failed, opens at its log the first time it is shown: that is what there is to see.
  if ((run.status === 'running' || run.status === 'failed') && !opened.has(run.id)) {
    opened.add(run.id);
    state.open.add(id);
  }
  const all = events.map((event) => [event, logLine(event)]).filter(([, line]) => line);
  const every = state.open.has('every-step');
  const quiet = all.filter(([event]) => event.kind !== 'tool' && event.kind !== 'init');
  const shown = (every ? all : quiet).map(([, line]) => line);
  const hidden = all.length - quiet.length;
  const body = () => {
    // The last three lines are where a failure shows; the rest is one click away.
    const tail = run.status === 'failed' && !state.open.has(`lines-${run.id}`) && shown.length > 3;
    const lines = tail ? shown.slice(-3) : shown;
    return h(
      'div',
      { class: 'act-steps' },
      tail ? h('button', { class: 'link-btn', type: 'button', onclick: () => toggle(`lines-${run.id}`) }, `Show all ${shown.length}`) : null,
      h('div', { class: 'log', id: 'log' }, lines.length ? lines : h('p', { class: 'empty' }, run.status === 'running' ? 'Starting…' : 'No steps were recorded.')),
      hidden ? h('button', { class: 'link-btn', type: 'button', onclick: () => toggle('every-step') }, every ? 'Show fewer steps' : 'Show every step') : null
    );
  };
  // The count is of the lines under the row as it is drawn, so it agrees with 'Show all N'.
  return foldRow(id, 'Steps', shown.length || null, body);
}

function runDetail(id) {
  const entry = id ? state.runs.get(id) : null;
  if (!entry?.meta) return h('section', { class: 'run-detail' }, h('p', { class: 'empty' }, 'Pick one from the list.'));
  const { meta, events } = entry;
  const running = meta.status === 'running';
  const failed = meta.status === 'failed';
  const stopped = meta.status === 'cancelled';
  const view = TASKS[meta.task]?.view;
  const spent = Number(meta.spend_usd) > 0 ? `Spent on fal ${usd(meta.spend_usd)}` : null;
  const took = running ? ['Running for ', elapsed(meta)] : meta.duration_ms ? `Took ${fmtDuration(meta.duration_ms)}` : null;
  const showDetails = state.open.has(`details-${meta.id}`);

  return h(
    'section',
    { class: `run-detail act-${meta.status}` },
    h('header', { class: 'act-head' }, stateWord(meta), h('h2', null, nameOf(meta))),
    // On a failure 'Details' sits in its card, beside 'Try again'.
    h('p', { class: 'act-facts' }, joined([took, spent]), failed ? null : [took || spent ? ' ' : null, detailsLink(meta)]),
    showDetails && !failed ? detailsOf(meta) : null,
    failed
      ? h(
          'div',
          { class: 'act-fail' },
          h('h3', null, TASKS[meta.task]?.failed ?? 'It did not finish'),
          h('p', null, `${failureText(meta)} ${keptOf(meta)}`),
          h('div', { class: 'actions' }, tryAgain(meta), detailsLink(meta)),
          showDetails ? detailsOf(meta) : null
        )
      : null,
    stopped ? h('div', { class: 'act-stopped' }, h('p', null, `You stopped it. ${own(meta) && meta.summary ? `${meta.summary} ` : ''}${keptOf(meta)}`), h('div', { class: 'actions' }, tryAgain(meta))) : null,
    meta.status === 'succeeded' ? summaryOf(meta) : null,
    meta.status === 'succeeded' && view ? h('div', { class: 'actions act-open' }, button('Open the result', () => go(view), { tone: 'primary' })) : null,
    stepsRow(meta, events)
  );
}

export function activity() {
  const { runs } = state.data;
  return h(
    'div',
    { class: 'page act-page' },
    pageHead({ title: 'Recent activity' }),
    runs.length
      ? h('div', { class: 'activity' }, h('nav', { class: 'run-list', 'aria-label': 'Runs' }, capped('all-runs', runs, 6, (items) => items.map(runItem))), runDetail(state.viewRun))
      : locked('Nothing has run yet.', 'Go to Home', 'home')
  );
}
