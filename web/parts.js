// Pieces shared by the views.

import {
  BRAIN_SETUP,
  NO_AGENT,
  NO_BRAIN,
  TASKS,
  aboutMinutes,
  adDays,
  adNetwork,
  answerAsk,
  cancelRun,
  cannotRun,
  cause,
  cloud,
  competitorName,
  copyWords,
  copyText,
  doingNow,
  failureText,
  firstSentence,
  fmtClock,
  fmtDay,
  fmtDuration,
  fmtTimecode,
  go,
  h,
  hostOf,
  keptText,
  lastGood,
  link,
  money,
  openRun,
  payingNow,
  plural,
  render,
  rich,
  saysYes,
  startTask,
  state,
  toast,
  usd,
  whoPays,
} from './core.js';

// These live in core.js now, where nextAction() needs them. The views that have not moved yet still ask for them here.
export { BRAIN_SETUP, cause, failureText, money };

// Since when each button that pays has been on the page, by its words: they carry the amount, so another one is another button.
const paying = new Map();

/** `pays`: one press of it pays, publishes or turns something on, with no question after it. It is held to `wasRead` as the yes of a question is. */
export function button(label, onclick, { tone = '', disabled = false, busy = false, title, pays = false, ...rest } = {}) {
  const press = pays ? (event) => wasRead(event, paying.get(label).since, 500) && onclick(event) : onclick;
  const el = h('button', { class: `btn ${tone}`, type: 'button', disabled: disabled || busy, title, onclick: press, ...rest }, busy && h('span', { class: 'spin' }), label);
  if (pays) paying.set(label, { el, since: paying.get(label)?.el.isConnected ? paying.get(label).since : performance.now() });
  return el;
}

export function field(label, key, props = {}) {
  const { multiline, hint, ...rest } = props;
  return h(
    'label',
    { class: 'field' },
    h('span', { class: 'field-label' }, label, hint && h('em', null, hint)),
    h(multiline ? 'textarea' : 'input', {
      type: multiline ? null : 'text',
      'data-key': key,
      value: state.forms[key] ?? '',
      autocomplete: 'off',
      spellcheck: 'false',
      oninput: (event) => {
        state.forms[key] = event.target.value;
      },
      ...rest,
    })
  );
}

/** A terminal command with a button that copies it. */
export const command = (text) => h('span', { class: 'cmd' }, h('code', null, text), h('button', { class: 'link-btn', type: 'button', onclick: () => copyText(text, 'Copied. Paste it in a terminal.') }, 'Copy'));

/** A small label: what kind of thing this is, or its state. */
export const tag = (text, tone = '', title) => h('span', { class: `tag ${tone}`, title }, text);

const LEVELS = { strong: 3, medium: 2, weak: 1 };
const EVIDENCE = { strong: 'Strong evidence', medium: 'Medium evidence', weak: 'Weak evidence' };

/**
 * How much stands behind a pattern or an ad, as three bars. One scale for the
 * whole product: strong, medium, weak, or not verified. The word is written out
 * only with `word: true`; otherwise it is what a pointer or a screen reader gets.
 */
export function evidence(level, title, { word = false } = {}) {
  const filled = LEVELS[level] ?? 0;
  const name = EVIDENCE[level] ?? 'Not verified';
  return h('span', { class: `meter l${filled}`, title: title ?? name, role: word ? null : 'img', 'aria-label': word ? null : name }, h('span', { class: 'bars', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), word ? name : null);
}

/** Ads whose still could not be had: asked once, then shown without one. */
const noStill = new Set();

/**
 * The still of an ad, or nothing when there is none to show. With `onclick` it
 * is a button (for instance to jump to the ad); with `plain`, only the picture,
 * for use inside something that is already a button; otherwise a link to the ad.
 * An ad with no picture is drawn by theirAd(), with its words. (`fallback`, the
 * black tile with the platform's name, is only for the pages not moved yet.)
 */
export function still(ad, { onclick = null, label, plain = false, fallback = null } = {}) {
  const has = Boolean(ad?.poster) && !noStill.has(ad.id);
  // Without a tile to fall back on, an ad with no still simply shows none.
  if (!has && !fallback) return null;
  // Only a video is something to watch, and only a video gets the play triangle.
  const video = ad?.media_type === 'video';
  const name = label ?? (video ? `Watch the video by ${competitorName(ad)}` : 'See their ad');
  const image = has
    ? h('img', {
        src: `/posters/${ad.id}`,
        alt: '',
        decoding: 'async',
        onerror: (event) => {
          noStill.add(ad.id);
          const box = event.target.closest('.still');
          if (fallback) {
            box?.classList.add('none');
            event.target.hidden = true;
          } else if (box) box.hidden = true;
        },
      })
    : null;
  const inside = [fallback ? h('span', { class: 'still-label' }, fallback) : null, image];
  const cls = `still ${has ? ad.poster : 'none'} ${video ? 'video' : ''}`;
  if (plain) return h('span', { class: cls }, inside);
  const props = { class: cls, 'aria-label': name, title: name };
  return onclick ? h('button', { ...props, type: 'button', onclick }, inside) : h('a', { ...props, href: ad.source_url, target: '_blank', rel: 'noopener noreferrer' }, inside);
}

/**
 * A phone screen with the words a video opens on: what the first seconds will say. It is one of ours,
 * so it is solid. A plain tile by default; with `copy: true` it is a button that copies the line.
 */
export function frame(text, top, bottom, { copy = false } = {}) {
  const cls = `frame ${String(text).length > 62 ? 'long' : ''}`;
  const top_ = h('span', { class: 'frame-top' }, top);
  const hook = h('span', { class: 'frame-hook' }, text);
  if (!copy) return h('div', { class: `${cls} plain` }, top_, hook, h('span', { class: 'frame-bottom' }, h('span', null, bottom)));
  return h('button', { class: cls, type: 'button', title: 'Copy this opening', onclick: () => copyText(text, 'Opening copied.') }, top_, hook, h('span', { class: 'frame-bottom' }, h('span', null, bottom), h('span', { class: 'frame-copy' }, 'Copy')));
}

export function details(id, summary, ...children) {
  const el = h('details', { class: 'more', open: state.open.has(id) }, h('summary', null, summary), ...children);
  el.addEventListener('toggle', () => (el.open ? state.open.add(id) : state.open.delete(id)));
  return el;
}

/** Flips an open/closed flag kept in state and redraws. */
export function toggle(id) {
  if (state.open.has(id)) state.open.delete(id);
  else state.open.add(id);
  render();
}

/**
 * The top of a page: where it is ('Step 4 of 6'), its title, an optional line of a few words and an optional
 * date ('Updated 6 Dec', from an ISO time). No buttons live here: what to do is the card under it.
 * (`lede`, `actions` and `meta` are still drawn for the pages not moved yet. New pages do not pass them.)
 */
export function pageHead({ eyebrow, title, line, updated, lede, actions, meta }) {
  const date = updated ? (fmtDay(updated) ? `Updated ${fmtDay(updated)}` : String(updated)) : null;
  return h(
    'header',
    { class: 'page-head' },
    h(
      'div',
      { class: 'page-title' },
      h('p', { class: 'eyebrow' }, eyebrow ?? '\u00a0'),
      h('div', { class: 'page-title-row' }, h('h1', null, title), date && h('p', { class: 'page-updated' }, date)),
      line && h('p', { class: 'page-line' }, line),
      lede && h('p', { class: 'lede' }, lede)
    ),
    actions || meta ? h('div', { class: 'page-side' }, meta && h('p', { class: 'page-meta' }, meta), actions) : null
  );
}

/** A titled section: a rule, a label, an optional count, then its content. */
export function sec(id, label, count, ...children) {
  return h('section', { class: 'sec', id: id ? `s-${id}` : null }, h('header', { class: 'sec-head' }, h('h2', null, label), count !== null && count !== undefined && h('span', { class: 'count' }, count)), ...children);
}

/** Tabs inside a page. `tabs` is a list of [id, label, count]. */
export function tabBar(tabs, current, pick) {
  return h(
    'div',
    { class: 'tabs', role: 'tablist' },
    tabs.map(([id, label, count]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(current === id), onclick: () => pick(id) }, label, count !== null && count !== undefined ? h('span', { class: 'count' }, count) : null))
  );
}

/** Something the reader should know before going on: a short title, a sentence, and what can be done about it. */
export function notice(tone, title, body, ...actions) {
  return h('div', { class: `note ${tone}` }, h('div', { class: 'note-body' }, title && h('p', { class: 'note-title' }, title), body && h('div', { class: 'note-text' }, body)), actions.some(Boolean) ? h('div', { class: 'actions' }, ...actions) : null);
}

/**
 * The one thing to do after this page, at its foot. The highlighter marks it
 * only while it is still to do ("Next"); a step already done is just named.
 */
export function nextRow(kicker, title, text, action) {
  return h('section', { class: 'next-row' }, h('div', null, h('p', { class: 'kicker' }, kicker === 'Next' ? h('span', { class: 'hl' }, kicker) : kicker), h('h2', null, title), text && h('p', null, text)), action);
}

/** A list cut to its first `limit` items until asked for the rest. */
export function capped(id, items, limit, renderItems) {
  if (items.length <= limit) return renderItems(items);
  const open = state.open.has(id);
  return [renderItems(open ? items : items.slice(0, limit)), h('button', { class: 'link-btn', type: 'button', onclick: () => toggle(id) }, open ? 'Show fewer' : `Show all ${items.length}`)];
}

/**
 * A row that opens to show more: foldRow(id, label, count, body). The label ('Steps', 'Full notes') with
 * its count ('Steps (9)', or null for none) is always in view; `body` (a function, or nodes) is drawn only
 * when the row is open. It is closed until asked: state.open.has(id) alone decides, so a link from
 * elsewhere opens it with openFold(id). `clamp` cuts a label written by Claude Code to one line.
 */
export function foldRow(id, label, count, body, { clamp = false } = {}) {
  // The pages not moved yet call foldRow(id, head, body, { open }): a head of their own and a row that may start open.
  const old = typeof count === 'function';
  // Kept as "toggled" there, so a row that starts open can be closed and stay closed.
  const open = old ? state.open.has(id) !== Boolean(body?.open) : state.open.has(id);
  const head = old ? label : h('span', { class: `fold-title ${clamp ? 'clamp1' : ''}` }, label, count === null || count === undefined || count === '' ? null : h('span', { class: 'fold-count' }, ` (${count})`));
  const content = old ? count : body;
  return h(
    'div',
    { class: `fold ${open ? 'open' : ''}`, id: old ? null : `fold-${id}` },
    h('button', { class: 'fold-head', type: 'button', 'aria-expanded': String(open), onclick: () => toggle(id) }, h('span', { class: 'fold-main' }, head), h('span', { class: 'fold-mark', 'aria-hidden': 'true' }, open ? '−' : '+')),
    open ? h('div', { class: 'fold-body' }, typeof content === 'function' ? content() : content) : null
  );
}

/** Opens a row drawn by foldRow and brings it into view; with `view`, on that page. For links that lead to something folded. */
export function openFold(id, view = null) {
  state.open.add(id);
  if (view) go(view);
  else render();
  document.getElementById(`fold-${id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

/**
 * Free text from the brain as paragraphs and short lists instead of one block
 * of markdown. A line that opens with a label ("Biggest gap: ...") becomes the
 * label and its sentence.
 */
export function prose(text) {
  const line = (value) => {
    const labelled = value.match(/^\**([A-Z][^:*\n]{3,44}):\**\s+(.+)$/);
    return labelled ? [h('span', { class: 'prose-label' }, labelled[1].replace(/^The /, '').replace(/^./, (letter) => letter.toUpperCase())), rich(labelled[2].replace(/^[a-z]/, (letter) => letter.toUpperCase()))] : rich(value);
  };
  return String(text ?? '')
    .split(/\n\s*\n/)
    .flatMap((block) => {
      const lines = block.split('\n').map((item) => item.trim()).filter(Boolean);
      if (!lines.length) return [];
      const out = [];
      let list = [];
      const flush = () => {
        if (list.length) out.push(list.every((item) => /^\**[A-Z][^:*\n]{3,44}:/.test(item)) ? list.map((item) => h('p', null, line(item))) : h('ul', null, list.map((item) => h('li', null, line(item)))));
        list = [];
      };
      for (const item of lines) {
        if (/^[-*•]\s+/.test(item)) list.push(item.replace(/^[-*•]\s+/, ''));
        else {
          flush();
          out.push(/^#{1,4}\s+/.test(item) ? h('h4', null, rich(item.replace(/^#{1,4}\s+/, ''))) : h('p', null, line(item)));
        }
      }
      flush();
      return out;
    });
}

// ------------------------------------------------------------------- runs

const VERB = [
  [/^(WebSearch|Search)/i, 'search'],
  [/^(WebFetch|Fetch|Browser)/i, 'read'],
  [/^(Write|Edit)/i, 'write'],
  [/^(Read|Glob|Grep)/i, 'file'],
  [/^Upload-Post/i, 'data'],
  [/^Helper/i, 'helper'],
  [/^Loading tools/i, 'setup'],
];
const verbOf = (name) => VERB.find(([test]) => test.test(name))?.[1] ?? 'tool';
const VERB_LABEL = { search: 'Search', read: 'Read', write: 'Write', file: 'Open', data: 'Upload-Post', helper: 'Helper', setup: 'Setup', tool: 'Tool' };

const fileName = (path) => String(path ?? '').split('/').pop();
const MCP_NAME = { 'upload-post': 'Upload-Post', 'claude-in-chrome': 'Chrome' };

/** One event of a run as a log line, or null when it says nothing to a person. */
export function logLine(event) {
  let kind = 'say';
  let label = '';
  let body;
  if (event.kind === 'tool') {
    kind = verbOf(event.name);
    // Getting its tools ready is not a step anyone asked about.
    if (kind === 'setup') return null;
    label = VERB_LABEL[kind];
    const name = event.name.replace(/^Upload-Post · /, '').replace(/^Browser · /, '');
    if (kind === 'write') body = fileName(event.detail) || 'a file';
    else body = [kind === 'data' || kind === 'tool' || kind === 'file' ? h('b', null, `${name} `) : null, event.detail || (kind === 'helper' ? 'started' : '')];
  } else if (event.kind === 'text') body = rich(event.text, { code: true });
  else if (event.kind === 'notice') {
    // Which engine started it is said by the run itself; only what is unusual about the start is a line.
    if (/^Started with [^,]+\.$/.test(event.text ?? '')) return null;
    [kind, body] = ['meta', event.text];
  } else if (event.kind === 'init') {
    // The model's name says nothing to the reader. A connection that is there, or missing, does.
    const servers = (event.mcp ?? []).map((server) => `${MCP_NAME[server.name] ?? server.name} ${server.status === 'connected' ? 'connected' : `not connected (${server.status})`}`);
    if (!servers.length) return null;
    [kind, body] = ['meta', servers.join(' · ')];
  } else if (event.kind === 'tool_error') [kind, label, body] = ['err', 'Failed', event.text];
  else if (event.kind === 'denied') [kind, label, body] = ['err', 'Blocked', `Not allowed in a research run: ${event.name}`];
  else if (event.kind === 'end') {
    // 'Stopped' is only for a run the reader stopped. Anything else that did not end well failed.
    if (event.status === 'succeeded') [kind, label, body] = ['done', 'Done', 'Results saved.'];
    // Who stopped it, as the server recorded it (notes I10 9): the Stop button, or OpenAdStudio closing.
    else if (event.status === 'cancelled') [kind, label, body] = ['meta', 'Stopped', event.stopped_by === 'server' ? 'OpenAdStudio was closed while it ran.' : event.stopped_by === 'agent' ? 'Stopped by your agent.' : 'Stopped with the Stop button.'];
    else [kind, label, body] = ['err', 'Failed', event.error ?? 'It did not finish.'];
  } else return null;
  return h('div', { class: `ll ${kind} ${event.sub ? 'sub' : ''}` }, h('time', null, fmtClock(event.ts)), h('span', { class: 'll-kind' }, label), h('span', { class: 'll-body' }, body));
}

/**
 * What a run is doing right now, in two or three words made here from the step it is on ('Reading g2.com').
 * Claude Code's own sentences are never shown in the bar: they are as long as it likes. The work OpenAdStudio
 * does itself (videos, launch) reports in sentences written here, so the first of them is used.
 */
function phase(run) {
  const events = state.runs.get(run.id)?.events ?? [];
  const own = run.engine === 'openads';
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event.kind === 'text' && own) return String(event.text).split(/[.(]/)[0].trim();
    // On the web an agent's steps are not seen: what it says of them is all there is.
    if (event.kind === 'text' && cloud()) return firstSentence(event.text).replace(/[.…]+$/, '');
    if (event.kind !== 'tool') continue;
    const kind = verbOf(event.name);
    if (kind === 'search') return `Searching “${String(event.detail ?? '').replace(/["“”]/g, '')}”`;
    if (kind === 'read') return `Reading ${/^https?:/i.test(event.detail ?? '') ? hostOf(event.detail) : 'a page'}`;
    if (kind === 'write') return 'Writing the results';
    if (kind === 'data') return 'Reading Upload-Post';
    if (kind === 'helper') return 'Reading pages';
  }
  return '';
}

export const elapsed = (run) => h('span', { class: 'timecode', 'data-elapsed': run.started_at }, fmtTimecode(Date.now() - Date.parse(run.started_at)));

/**
 * The run in progress, in one line at the top of the page: what it is, how far along, and the way to
 * watch or stop it. It exists only while a run works: when one ends, the card under the title of the
 * page says what comes next, or what failed.
 */
export function runBar(run) {
  if (!run || (run.status && run.status !== 'running')) return null;
  const production = state.data?.creative?.production;
  // Videos are paid for: what the bar counts there is the amount approved, not the minutes (payingNow).
  const paying = payingNow(run);
  const doing = phase(run);
  return h(
    'div',
    { class: 'runbar', role: 'status' },
    h(
      'div',
      { class: 'runbar-in' },
      h('span', { class: 'live' }, 'Live'),
      h('strong', null, doingNow(run)),
      paying ? h('span', { class: 'runbar-time' }, h('span', { class: 'runbar-cap' }, `up to ${usd(production.approved_usd)}`), elapsed(run)) : h('span', { class: 'runbar-time' }, elapsed(run), ` of about ${aboutMinutes(run.task)} min`),
      h('span', { class: 'runbar-step', title: doing || null }, doing),
      h('span', { class: 'actions' }, state.view === 'activity' ? null : button('Watch', () => openRun(run.id), { tone: 'sm inv' }), button('Stop', () => cancelRun(run.id), { tone: 'sm inv', busy: state.busy.has('cancel') }))
    )
  );
}

// When somebody last came to this page: until its window is uncovered, or has the focus, nobody has seen what is on it.
let came = -Infinity;
export const hasCome = () => void (came = performance.now());

/**
 * Whether a press answers what it landed on: not the second half of a double click, which was meant for what was there
 * before, nor one that came sooner than anybody reads: `ms` after `since`, when it appeared there, and a second after
 * somebody came to the page. That last one is said, because the button had been there all along.
 */
function wasRead(event, since, ms) {
  if (event.detail > 1 || event.timeStamp - since < ms) return false;
  if (!(event.timeStamp - came < 1000)) return true;
  toast('You had just come back, so nothing was done. Read it and press again.');
  render();
  return false;
}

// Which question was in each place of the bar at the last draw, and since when.
let places = [];

/** The yes and the no of each of these questions, in their order. They are drawn in one place at a time: the bar, or the page of the question. */
export function answersTo(asks) {
  // Once one is answered the next moves up under the pointer: it takes no press until it has been there a second.
  places = asks.map((item, at) => (places[at]?.id === item.id ? places[at] : { id: item.id, since: performance.now() }));
  const answering = (item) => state.busy.has(`ask:${item.id}`);
  const answer = (item, approve, { since }) => (event) => wasRead(event, since, 1000) && answerAsk(item, approve);
  // Of somebody let in who may not say yes, a question only waits.
  if (!saysYes()) return asks.map(() => h('span', { class: 'waits' }, `Waiting for the yes of ${cloud().email}`));
  return asks.map((item, at) =>
    h(
      'span',
      { class: 'actions' },
      button(item.yes, answer(item, true, places[at]), { tone: 'primary', busy: answering(item), 'data-key': `yes-${item.id}` }),
      button('No', answer(item, false, places[at]), { disabled: answering(item), 'data-key': `no-${item.id}`, 'aria-label': `No: ${item.title}` })
    )
  );
}

/** Why the agent that runs the ads by itself asks for this: its own words, always as somebody's words and never as ours. */
export const saidWhy = (item) => (item.inside?.why ? h('span', { class: 'ask-why' }, `${item.by} says: “${item.inside.why}”`) : null);

/**
 * What an agent in a terminal asked for and only the owner may say yes to (server/asks.mjs), on top of every page: who
 * asks, what, and the yes with its amount on it. Two at most, the oldest first: the next ones come as these are answered.
 */
export function askBar() {
  const asks = (state.data?.asks ?? []).slice(0, 2);
  const answers = answersTo(asks);
  if (!asks.length) return null;
  return h(
    'section',
    { class: 'askbar', 'aria-label': saysYes() ? 'Waiting for your yes' : 'Waiting for their yes', role: 'status' },
    asks.map((item, at) =>
      h(
        'div',
        { class: 'askbar-in' },
        h('p', { class: 'askbar-text' }, h('span', { class: 'askbar-by' }, `${item.by} asks`), h('strong', null, `${item.title}?`), h('span', null, whoPays([item.line, item.note, item.past].filter(Boolean).join('\n'))), saidWhy(item)),
        // On the web it has a page of its own, with the video it is about.
        cloud() ? h('button', { class: 'link-btn', type: 'button', onclick: () => go('yes') }, 'See it large') : null,
        answers[at]
      )
    )
  );
}

/**
 * The run in progress as it works, for the card of Home (which has no run bar): what it is doing right now, how long
 * ago its last step was (a clock that keeps moving, so a long read does not look like a stop) and its last few steps.
 */
export function runNow(run, lines = 4) {
  const all = state.runs.get(run.id)?.events ?? [];
  const steps = all.filter((event) => event.kind === 'tool').length;
  const last = all.at(-1);
  const shown = all.map(logLine).filter(Boolean).slice(-lines);
  return h(
    'div',
    { class: 'run-now', role: 'status' },
    h(
      'p',
      { class: 'run-now-head' },
      h('span', { class: 'spin' }),
      h('strong', null, phase(run) || 'Starting…'),
      steps ? h('span', { class: 'run-now-count' }, `${plural(steps, 'step')} so far`) : null,
      last?.ts ? h('span', { class: 'run-now-count' }, steps || !cloud() ? 'last one ' : 'heard ', h('span', { class: 'timecode', 'data-elapsed': last.ts }, fmtTimecode(Date.now() - Date.parse(last.ts))), ' ago') : null
    ),
    shown.length ? h('div', { class: 'log compact' }, shown) : null
  );
}

/** The last few steps of the run in progress, shown on the page of the step it belongs to. */
export function liveTail(run, hasResult, lines = 5) {
  const events = (state.runs.get(run.id)?.events ?? []).map(logLine).filter(Boolean).slice(-lines);
  return h(
    'div',
    { class: 'tail' },
    h('div', { class: 'tail-head' }, h('strong', null, `${doingNow(run) ?? 'Working'}…`), h('span', null, hasResult ? 'What you see below is the previous result. It is replaced when this finishes.' : 'You can leave this page; it keeps going and the result appears here.')),
    h('div', { class: 'log compact' }, events.length ? events : h('div', { class: 'll meta' }, h('time', null, ''), h('span', { class: 'll-kind' }), h('span', { class: 'll-body' }, 'Starting…')))
  );
}

/** The latest run of a step, if it did not end well: what happened, what was kept, and the way on. (For the pages not moved yet; new pages draw nextCard.) */
export function failureNotice(step) {
  const last = step.last;
  if (!last || !['failed', 'cancelled'].includes(last.status) || step.running) return null;
  const stopped = last.status === 'cancelled';
  return notice(
    stopped ? '' : 'bad',
    stopped ? 'You stopped it' : (TASKS[last.task]?.failed ?? 'It did not finish'),
    [stopped ? null : `${failureText(last)} `, keptText(last.task)],
    button('Try again', () => startTask(step.task), { tone: 'sm primary', disabled: Boolean(cannotRun(step)), busy: state.busy.has(`run:${step.task}`) }),
    button('See the log', () => openRun(last.id), { tone: 'sm' })
  );
}

/** The button that starts a step, with the reason in words when it cannot start yet. */
export function runControl(step, { first, again = 'Run again', extra, tone = 'primary' } = {}) {
  const why = cannotRun(step);
  const [label, view] = { [NO_BRAIN]: ['Open Connections', 'connections'], [NO_AGENT]: ['Connect it', 'home'] }[why] ?? [];
  return h(
    'div',
    { class: 'run-control' },
    button(step.done || step.last?.status === 'succeeded' ? again : first, () => startTask(step.task, typeof extra === 'function' ? extra() : extra), {
      tone,
      disabled: Boolean(why) || step.running,
      busy: state.busy.has(`run:${step.task}`),
    }),
    why && !step.running ? h('p', { class: 'why' }, why, view ? [' ', h('button', { class: 'link-btn', type: 'button', onclick: () => go(view) }, label)] : null) : null
  );
}

/** When a step last ran well and how long it took, for the page header. Left out while a run or its failure is on the page. */
export function lastRunMeta(step) {
  const run = lastGood(step.task);
  if (!run || step.running || ['failed', 'cancelled'].includes(step.last?.status)) return null;
  return [h('span', null, `Last run ${fmtDay(run.started_at)}${run.duration_ms ? `, ${fmtDuration(run.duration_ms)}` : ''}`), h('button', { class: 'link-btn', type: 'button', onclick: () => openRun(run.id) }, 'See the log')];
}

// ------------------------------------------------- the one thing to do

const pressed = (item, tone) => button(item.label, item.run, { tone, busy: Boolean(item.busy) && state.busy.has(item.busy), disabled: Boolean(item.disabled), pays: item.pays, 'data-key': item.key });
/** A quiet link beside the button: a link out when it has an address (marked with an arrow), a button otherwise. `busy`: the action it waits for. `key`: by which it keeps the focus when the page is drawn again. */
const quiet = (item, cls = 'link-btn') => {
  if (item.href) return h('a', { class: cls, href: item.href, target: '_blank', rel: 'noopener noreferrer' }, item.label, h('span', { 'aria-hidden': 'true' }, ' ↗'));
  const working = Boolean(item.busy) && state.busy.has(item.busy);
  return h('button', { class: cls, type: 'button', disabled: working, onclick: item.run, 'data-key': item.key }, working && h('span', { class: 'spin' }), item.label);
};

/** The small word above a card: the highlighter for 'Next', the live mark for 'Live', red for 'Failed', plain grey otherwise. */
function kickerOf(action, strip) {
  if (action.tone === 'live') return h('p', { class: 'kicker' }, h('span', { class: 'live' }, 'Live'));
  if (action.tone === 'failed') return h('p', { class: 'kicker failed' }, 'Failed');
  // In the strip the step is named right after, so the mark only says 'Next'.
  if (action.tone === 'next') return h('p', { class: 'kicker' }, h('span', { class: 'hl' }, strip ? 'Next' : action.kicker));
  return h('p', { class: 'kicker' }, action.kicker);
}

/** The line of a card. While a run works it carries a clock that the frame keeps moving. */
function lineOf(action) {
  if (action.clock) return [action.clock.before, h('span', { class: 'tick', 'data-elapsed': action.clock.since }, fmtTimecode(Date.now() - Date.parse(action.clock.since))), action.clock.after];
  return action.line;
}

/** What to tell the agent, large, with the button that copies it: on the web it is the next thing to do, so it is in the highlighter. */
export const sayBox = (text) => h('div', { class: 'tell' }, h('q', null, text), button('Copy', () => copyWords(text), { tone: 'primary', 'data-key': 'say', 'aria-label': `Copy: ${text}` }));

/**
 * One action from nextAction(), drawn. `size: 'hero'` is the card: kicker, title, line, then `body` (a field,
 * a checkbox, an amount), one ink button with up to two quiet links, and `aside` at the right (the pair, or
 * tiles). `lead` goes in the row of the button, before it (the website field). `size: 'strip'` is the same
 * action in one line between hairlines: kicker, the name of the step, the line cut to one line, the button.
 */
export function nextCard(action, { size = 'hero', aside = null, body = null, lead = null } = {}) {
  if (!action) return null;
  const strip = size === 'strip';
  // The strip sits on another page than the step's own: an action can say what differs there.
  const act = strip && action.strip ? { ...action, ...action.strip } : action;
  const tone = act.tone ?? 'next';

  if (strip) {
    return h(
      'section',
      { class: `next-card strip t-${tone}`, 'aria-label': `${tone === 'next' ? 'Next' : act.kicker}: ${act.short}` },
      kickerOf(act, true),
      h('strong', { class: 'strip-name' }, act.short),
      h('span', { class: 'strip-line', title: act.clock ? null : act.line }, lineOf(act)),
      h('span', { class: 'actions' }, tone === 'failed' || act.asked ? (act.links ?? []).slice(0, 1).map((item) => quiet(item)) : null, act.button ? pressed(act.button, `sm ${act.button.outline ? '' : 'primary'}`) : null)
    );
  }

  // The command of a setup card. When the ink button is 'Copy' it copies this; otherwise the command has a 'Copy' of its own.
  const cmd = act.command ? (act.button?.label === 'Copy' ? h('div', { class: 'cmd next-cmd' }, h('code', null, act.command)) : h('div', { class: 'next-cmd' }, command(act.command))) : null;
  const others = act.others?.length && state.open.has('other-systems') ? h('div', { class: 'next-others' }, act.others.map((item) => command(item))) : null;
  return h(
    'section',
    { class: `next-card hero t-${tone} ${aside ? 'has-aside' : ''}` },
    h(
      'div',
      { class: 'next-main' },
      kickerOf(act, false),
      h('h2', { class: 'next-title' }, act.title),
      // What was asked for on the web is said after the words that start it; anything else leads to them.
      act.asked ? sayBox(act.say) : null,
      // Several reasons are a list; one is the line.
      act.list?.length > 1 ? h('ul', { class: 'next-list' }, act.list.map((item) => h('li', null, item))) : act.line || act.clock ? h('p', { class: `body-lg next-line ${act.clamp ? 'cut' : ''}` }, lineOf(act)) : null,
      act.say && !act.asked ? sayBox(act.say) : null,
      cmd,
      body ? h('div', { class: 'next-body' }, body) : null,
      h('div', { class: 'actions next-actions' }, lead, act.button && !act.say ? pressed(act.button, act.button.outline ? '' : 'primary') : null, (act.links ?? []).slice(0, 2).map((item) => quiet(item))),
      others,
      act.fine ? h('p', { class: 'fine next-fine' }, act.fine) : null,
      act.waiting ? h('p', { class: 'fine checking next-fine' }, h('span', { class: 'spin' }), act.waiting) : null
    ),
    aside ? h('div', { class: 'next-aside' }, aside) : null
  );
}

/**
 * A step that cannot start yet: the sentence that says why, and the one button to the step that unlocks it.
 * Takes the three values, or what lockFor(view) returns.
 */
export function locked(sentence, label, view) {
  const lock = sentence && typeof sentence === 'object' ? sentence : { sentence, label, view };
  return h('div', { class: 'blank locked' }, h('h2', null, lock.sentence), h('div', { class: 'actions' }, button(lock.label, () => go(lock.view), { tone: 'primary' })));
}

// ------------------------------------------------------ their ad, ours

/** The opening line of an ad as they wrote it: the research files it as "Title: 'Ten commands' (spoken opening not seen)". */
export function openingLine(ad) {
  const text = String(ad?.hook?.text ?? '').trim();
  const match = text.match(/^(?:[A-Za-z][A-Za-z ]{2,24}:\s*)?['"‘“]([\s\S]+)['"’”]\s*(?:\([^()]+\))?$/);
  return (match ? match[1] : text).trim();
}

const CLOSEST = 'This plan was made before OpenAdStudio noted which ad it follows.';

/**
 * A competitor's ad as a tile, outlined: outlined is theirs, solid is ours. The label on top; their own
 * picture when the research noted one, else their opening line in quotation marks; under it whose it is,
 * where it ran (adNetwork) and how long it has run, with the evidence as three bars; and the link to the ad
 * itself. It shows their words and never copies them. `onclick` makes the tile a button, `change` adds the link 'Change'.
 * Sizes: 'full' (as wide as one of our tiles), 'small' (fills its cell, for a grid) and 'thumb' (the label,
 * the picture or three lines, and the name; the tile itself is then the link to their ad).
 * With no ad it is the dashed empty tile; `source` then links to an ad that is no longer on file.
 */
export function theirAd(ad, { label = 'Their ad', size = 'full', onclick = null, change = null, source = null } = {}) {
  if (!ad) {
    return h(
      'div',
      { class: `their ${size} empty` },
      h('div', { class: 'their-box' }, h('span', { class: 'their-top' }, label), source ? h('span', { class: 'their-gone' }, 'The ad this follows is no longer on file.') : null),
      source && size !== 'thumb' ? h('div', { class: 'their-links' }, link(source, 'See their ad ↗', 'link-btn')) : null
    );
  }
  const thumb = size === 'thumb';
  const picture = Boolean(ad.poster) && !noStill.has(ad.id);
  const line = openingLine(ad);
  // Where it ran, right after whose it is: an ad that works on TikTok is worth more here than one that works elsewhere.
  const network = adNetwork(ad);
  const who = [competitorName(ad), network?.name, adDays(ad), !thumb && ad.variants ? plural(ad.variants, 'variant') : null].filter(Boolean).join(' · ');
  const inside = [
    h('span', { class: 'their-top', title: label === 'Their closest ad' ? CLOSEST : null }, label, ad.media_type === 'video' ? h('span', { class: 'their-play', title: 'Video', role: 'img', 'aria-label': 'Video' }) : null),
    picture
      ? h('img', {
          class: 'their-pic',
          src: `/posters/${ad.id}`,
          alt: '',
          decoding: 'async',
          // A picture that cannot be had gives way to their words.
          onerror: () => {
            noStill.add(ad.id);
            render();
          },
        })
      : h('span', { class: 'their-quote' }, h('q', null, line)),
    picture && !thumb && line ? h('span', { class: 'their-line' }, h('q', null, line)) : null,
    h('span', { class: 'their-bottom' }, h('span', { class: 'their-who', title: network ? `Ran on ${network.all}` : null }, who), thumb ? null : evidence(ad.winner_signal?.level)),
  ];
  const cls = `their-box ${picture ? 'pic' : 'words'}`;
  const source_ = typeof ad.source_url === 'string' && /^https?:\/\//i.test(ad.source_url) ? ad.source_url : null;
  const box = onclick
    ? h('button', { class: cls, type: 'button', onclick }, inside)
    : thumb && source_
      ? h('a', { class: cls, href: source_, target: '_blank', rel: 'noopener noreferrer', title: 'See their ad' }, inside)
      : h('div', { class: cls }, inside);
  return h(
    'div',
    { class: `their ${size}` },
    box,
    thumb ? null : h('div', { class: 'their-links' }, source_ ? link(source_, 'See their ad ↗', 'link-btn') : null, change ? h('button', { class: 'link-btn', type: 'button', onclick: change }, 'Change') : null)
  );
}

/**
 * Their ad and ours in one row: their tile first, a hairline, then our tiles (frame() tiles, the dashed
 * tile, or video posters), all of one size. `note` is the one line under our side. With no ad of theirs
 * to show, ours stand alone and a dim line says so.
 */
export function pair(their, ours, { note = null } = {}) {
  const mine = h('div', { class: 'pair-ours' }, ours);
  const under = note ? h('p', { class: 'fine pair-note' }, note) : null;
  if (!their) return h('div', { class: 'pair alone' }, h('div', { class: 'pair-side' }, mine, under, h('p', { class: 'fine pair-note' }, 'No competitor ad for this idea.')));
  // Small tiles of theirs make ours small too, and keep the row a row on a phone.
  const thumbs = their instanceof Element && their.classList.contains('thumb');
  return h('div', { class: `pair ${thumbs ? 'thumbs' : ''}` }, h('div', { class: 'pair-their' }, their), h('span', { class: 'pair-rule', 'aria-hidden': 'true' }), h('div', { class: 'pair-side' }, mine, under));
}

// ------------------------------------------------------------ questions

// The question on the page at the last draw, to tell a new one (which takes the focus) from one already there.
let asked = null;

/**
 * The question before something is published or may spend, drawn in place of the control that was
 * pressed. The heading is the question and takes the focus; one sentence says what happens (and `note`, in small, what else
 * he may want to read before he answers); the ink
 * button `yes` carries the count or the amount, and 'Not now' (or Escape) is right beside it. `fold` is one
 * optional row under them (for instance foldRow('posted', 'What gets posted', null, ...)).
 */
export function ask({ title, line, note = null, yes, onYes, onNo, busy = false, fold = null }) {
  // The page is drawn again on every change: only a question that was not there a moment ago moves the focus.
  const fresh = !(asked && asked.title === title && asked.el.isConnected);
  const since = fresh ? performance.now() : asked.since;
  // It opens where the button was, so its yes may come up right under the pointer: half a second to see it first.
  const answer = (run) => (event) => wasRead(event, since, 500) && run();
  const heading = h('h2', { class: 'ask-title', tabindex: '-1', 'data-key': 'ask' }, title);
  const el = h(
    'section',
    { class: 'note warn ask', 'aria-label': title, onkeydown: (event) => event.key === 'Escape' && !busy && onNo() },
    heading,
    line ? h('p', { class: 'ask-line' }, line) : null,
    note ? h('p', { class: 'fine' }, note) : null,
    h('div', { class: 'actions' }, button(yes, answer(onYes), { tone: 'primary', busy, 'data-key': 'ask-yes' }), button('Not now', answer(onNo), { disabled: busy, 'data-key': 'ask-no' })),
    fold ? h('div', { class: 'ask-fold' }, fold) : null
  );
  asked = { title, el, since };
  if (fresh) {
    requestAnimationFrame(() => {
      if (!el.isConnected) return;
      heading.focus({ preventScroll: true });
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }
  return el;
}

// ------------------------------------------------------------ done rows

/**
 * What is already done, one row per step: its name, one fact of a few words and an arrow; the whole row
 * opens the step. rows: [{ name, fact, view (or onclick), mark, link: { label, run, busy } }]. `mark: 'live'`
 * is the Live mark; `link` is one more thing to do from the row ('2 sources blocked', 'Pause the ads').
 */
export function doneRows(rows) {
  return h(
    'ul',
    { class: 'done-rows' },
    rows.filter(Boolean).map((row) =>
      h(
        'li',
        { class: 'done-row' },
        h('button', { class: 'done-go', type: 'button', onclick: row.onclick ?? (() => go(row.view)) }, h('strong', null, row.name), row.fact ? h('span', { class: 'done-fact' }, row.fact) : null),
        row.link ? quiet(row.link, 'link-btn done-link') : null,
        row.mark === 'live' ? h('span', { class: 'live' }, 'Live') : row.mark ? h('span', { class: 'done-mark' }, row.mark) : null,
        h('span', { class: 'done-arrow', 'aria-hidden': 'true' }, '→')
      )
    )
  );
}

/**
 * A colour as a dot. Set through the element's own style, never as a `style` attribute: the page's content security
 * policy refuses inline styles. Anything that is not `#RRGGBB` is drawn with no colour.
 */
export function swatch(hex, cls = '') {
  const dot = h('span', { class: `swatch ${cls}`.trim(), 'aria-hidden': 'true' });
  if (/^#[0-9a-f]{6}$/i.test(String(hex ?? ''))) dot.style.backgroundColor = hex;
  return dot;
}

/** One of our videos, played over the page. */
export const playVideo = (src, label) => openOver(h('video', { src, controls: true, autoplay: true, playsinline: true }), label);

/** Something of ours played or shown over the page. It lives outside the part that is redrawn, so it keeps playing while the page updates. */
export function openOver(media, label) {
  const back = document.activeElement;
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    back?.focus?.();
  };
  const onKey = (event) => {
    if (event.key === 'Escape') close();
  };
  const overlay = h(
    'div',
    {
      class: 'player',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': label,
      onclick: (event) => {
        if (event.target === overlay) close();
      },
    },
    h('div', { class: 'player-in' }, media, h('button', { class: 'btn sm inv', type: 'button', onclick: close }, 'Close'))
  );
  document.body.append(overlay);
  document.addEventListener('keydown', onKey);
  overlay.querySelector('button').focus();
}
