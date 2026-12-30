// Connecting an agent (docs/web.md): in the web version whoever does the work is the AI of the person.
//
// Where OpenAdStudio draws and cuts the videos itself, any of them will do and signing it in is all there is: which one
// they use, and its steps (programs.js). Where it does not, it has to be one on their own computer, which draws the scenes
// with the helper and cuts the films itself: Claude Code, Codex or another of the ones that take a program there. The lines
// of the first two are here, each with what it is for and a tick that fills in by itself. And so is what the helper found
// missing on that computer, with the command that puts it right.

import { act, agentName, agents, api, cloud, copyText, drawsItself, fmtDay, h, link, plural, render, requested, state } from '../core.js';
import { button, doneRows } from '../parts.js';
import { PROGRAMS, programOf } from '../programs.js';

// The address the helper talks to when nobody tells it another one: none yet (server/config.mjs HOSTED).
const HOME = null;
const HELPER = 'npx -y @upload-post/openadstudio helper';
// Brings the program and ends. Codex gives one ten seconds to start, and the first time it has to be downloaded: cut short
// on a slow line, what npm leaves half done keeps it from ever starting (server/mcp.mjs addHelper says it to the agent).
const BRING = 'npx -y @upload-post/openadstudio --version';

/** The two whose lines each have a tick of their own, by the name they go by in the lines. */
const TICKED = { 'claude-code': 'claude', codex: 'codex' };
/** The ones to choose from: any of them where OpenAdStudio draws and cuts by itself, else the ones on a computer. */
const choices = () => Object.entries(PROGRAMS).filter(([id, { here }]) => drawsItself() || here || TICKED[id]);
/** The one whose steps are on screen: the one chosen, else the one already connected, else the one most people have. */
function aiNow() {
  const ids = choices().map(([id]) => id);
  return [state.forms.agent_ai, ...agents().map(programOf), drawsItself() ? 'claude' : 'claude-code'].find((id) => ids.includes(id));
}
const isThere = (kind) => agents().some((agent) => programOf(agent) === kind);

/**
 * What connects one agent, in the order it is pasted: `{ id, lines, what }`. The one that opens the browser to sign in is
 * the last, so that by then nothing is left to paste. In Claude Code's, `-e` goes after the name: before it, the name is
 * read as one more value. `openadstudio-web`: the OpenAdStudio of their own computer is `openadstudio` (server/mcp.mjs addOpenAds).
 */
export function linesFor(kind, url = cloud().url) {
  const other = url === HOME ? '' : `OPENADSTUDIO_URL=${url} `;
  const draws = 'So it can draw and edit your videos on your computer, for free.';
  if (kind === 'codex') {
    return [
      { id: 'helper', lines: [BRING, `codex mcp add openadstudio-helper ${other && `--env ${other}`}-- ${HELPER}`], what: draws },
      { id: 'door', lines: [`codex mcp add openadstudio-web --url ${url}/mcp`], what: 'So it can work here. Your browser opens: say yes.' },
    ];
  }
  return [
    { id: 'door', lines: [`claude mcp add --transport http --scope user openadstudio-web ${url}/mcp`], what: 'So it can work here.' },
    { id: 'helper', lines: [`claude mcp add --scope user openadstudio-helper ${other && `-e ${other}`}-- ${HELPER}`], what: draws },
    { id: 'sign-in', lines: ['claude mcp login openadstudio-web'], what: 'It signs in. Your browser opens: say yes.' },
  ];
}

/** A line for a terminal, broken between its words where it does not fit and never inside one that does. */
const command = (line) => h('code', null, line.split(/( )/).map((part) => (part === ' ' ? part : h('span', null, part))));

/** How long after its lines are copied an agent takes to come, at most: past that, something was in the way. */
const LATE_MS = 120_000;
/** What was in the way most likely, and the line that puts it right. Claude Code keeps a server it has by that name, whatever address it goes to; Codex signs in again. */
const LATE = {
  'claude-code': ['Does your terminal say that openadstudio-web already exists? It may be of another address. Take it away with this line, and paste them again.', 'claude mcp remove --scope user openadstudio-web'],
  codex: ['Did your browser not open, or did you close it? This line opens it again.', 'codex mcp login openadstudio-web'],
};

function copyThem(lines, { name, terminal } = { terminal: true }) {
  state.forms.copied_at = Date.now();
  // The page is drawn when something changes, and this comes when nothing does.
  setTimeout(render, LATE_MS + 500)?.unref?.();
  return copyText(lines.join('\n'), terminal ? `Copied. Paste ${lines.length > 1 ? 'them' : 'it'} in your terminal.` : name === PROGRAMS.other.name ? 'Copied.' : `Copied. Paste it in ${name}.`);
}
const isLate = () => Boolean(state.forms.copied_at) && Date.now() - state.forms.copied_at >= LATE_MS;

/** What to look at when the lines were pasted a while ago and nobody came. */
function late(kind) {
  if (!isLate()) return null;
  const [what, line] = LATE[kind];
  return h('div', { class: 'lack' }, h('p', null, h('strong', null, 'Nothing yet? '), what), h('span', { class: 'cmd' }, command(line), h('button', { class: 'link-btn', type: 'button', onclick: () => copyText(line) }, 'Copy')));
}

/** Whether what a line is for has been seen to work. The helper is heard of only when it first does something. */
const seen = (id, kind) => (id === 'helper' ? Boolean(cloud().helper) : isThere(kind));

// ------------------------------------------------------------- any of them

/** A key, for one that cannot open a browser to sign in. It is shown this once: what is kept of it opens nothing. */
const makeKey = (name) =>
  act('agent:key', async () => {
    const { key, id, agents: all } = await api('POST', '/oauth/agents', { name });
    state.data.cloud.agents = all;
    state.forms.agent_key = { key, id };
  });

function keyOf({ name }) {
  const made = state.forms.agent_key;
  // Once it has come in with it there is nothing left to copy.
  if (made && !agents().some((agent) => agent.id === made.id)) {
    return h(
      'div',
      { class: 'lack' },
      h('p', null, h('strong', null, 'Its key. '), 'Copy it now: it is not shown again. Whoever has it works on your ads as your agent does, so keep it as a password.'),
      h('span', { class: 'cmd' }, command(made.key), h('button', { class: 'link-btn', type: 'button', onclick: () => copyText(made.key) }, 'Copy')),
      h('p', { class: 'fine' }, 'It goes in a header of its own: “Authorization: Bearer”, a space, and the key.')
    );
  }
  return h('p', { class: 'fine' }, 'Does it ask for a key instead of signing in? ', h('button', { class: 'link-btn', type: 'button', disabled: state.busy.has('agent:key'), 'data-key': 'agent-key', onclick: () => makeKey(name) }, 'Make one'));
}

/** Things to do in order, some on a page of `ai`, some with a line to paste in it. */
export const stepList = (steps, ai, { done = false } = {}) =>
  h(
    'ol',
    { class: 'link-lines' },
    steps.map(({ text, at, copy }, index) => {
      const lines = (copy ?? []).map(command);
      const take = copy ? { label: 'Copy', run: () => copyThem(copy, ai), said: `Copy: ${copy.join(', then ')}` } : null;
      return h(
        'li',
        { class: `link-line ${done ? 'is-done' : ''}` },
        h('span', { class: 'link-tick', 'aria-hidden': 'true' }, done ? '✓' : String(index + 1)),
        // One with a page to open and a line to paste has its Copy beside the line: the button is the page's.
        h('div', { class: 'link-text' }, h('p', null, text), lines, at && take ? h('button', { class: 'link-btn', type: 'button', onclick: take.run, 'aria-label': take.said }, take.label) : null),
        at ? link(at[1], at[0], 'btn sm') : take ? button(take.label, take.run, { tone: 'sm', 'aria-label': take.said }) : null
      );
    })
  );

/** Which AI they use, and what connects that one, step by step. */
function aiSteps() {
  const kind = aiNow();
  const ai = PROGRAMS[kind];
  const connected = isThere(kind);
  const ticked = !drawsItself() && TICKED[kind];
  const pick = (id) => () => {
    state.forms.agent_ai = id;
    render();
  };
  return h(
    'div',
    { class: 'link-agent' },
    h('div', { class: 'ais', role: 'group', 'aria-label': 'Which AI do you use?' }, choices().map(([id, { name }]) => h('button', { type: 'button', 'aria-pressed': String(id === kind), 'data-key': `ai-${id}`, onclick: pick(id) }, name))),
    ticked ? lineList(ticked, kind, connected) : stepList((drawsItself() ? ai.steps : ai.here)(cloud().url), ai, { done: connected }),
    connected ? null : lateFor(kind),
    connected || ticked ? null : keyOf(ai)
  );
}

/** What may be in the way when they copied its lines a while ago and it has not come. */
function lateFor(kind) {
  if (LATE[kind]) return late(kind);
  if (!isLate()) return null;
  return h('div', { class: 'lack' }, h('p', null, h('strong', null, 'Nothing yet? '), `Look at ${PROGRAMS[kind].name}: it may be waiting for you to sign in. If it cannot open that page, give it a key.`));
}

/** How the agent is connected, whichever way this server works. */
export const agentLines = aiSteps;

// --------------------------------------------- one on their computer

/** The lines of Claude Code or of Codex, one under another, each with a tick for what has been seen to work. */
const lineList = (lines, kind, connected) =>
  h(
    'ol',
    { class: 'link-lines' },
    linesFor(lines).map(({ id, lines: own, what }) => {
      const done = seen(id, kind);
      return h(
        'li',
        { class: `link-line ${done ? 'is-done' : ''}` },
        h('span', { class: 'link-tick', role: 'img', 'aria-label': done ? 'Done' : 'Not yet' }, done ? '✓' : ''),
        h(
          'div',
          { class: 'link-text' },
          // The helper says nothing until it works, so an empty tick beside the others would look like something went wrong.
          h('p', null, what, id === 'helper' && connected && !done ? h('span', { class: 'dim' }, ' Its tick comes with its first piece of work.') : null),
          own.map(command)
        ),
        button('Copy', () => copyThem(own), { tone: 'sm', 'aria-label': `Copy: ${own.join(', then ')}` })
      );
    })
  );

/** Copies every line of the agent on screen at once: three of them, for Claude Code and for Codex. Nothing where each step is done by itself. */
export function copyLines(tone = 'primary') {
  const lines = !drawsItself() && TICKED[aiNow()];
  return lines ? button('Copy the three lines', () => copyThem(linesFor(lines).flatMap((one) => one.lines)), { tone, 'data-key': 'copy-lines' }) : null;
}

// ------------------------------------------------------- what the computer lacks

// As the helper's own doctor says it to the agent (server/helper/doctor.mjs commandsFor), by the system the helper says it
// is on. For a Mac with an Intel processor only the doctor says it, because the command carries what its files are checked
// against; and no ready-made ffmpeg hears words there.
const INTEL = 'macOS on Intel';
const FFMPEG = {
  macOS: 'brew install ffmpeg-full',
  [INTEL]: null,
  Windows: 'winget install --id Gyan.FFmpeg --exact',
  Linux: 'sudo apt install ffmpeg',
};
const HEARS = { ...FFMPEG, Linux: 'brew install ffmpeg-full' };
const CHROME = { macOS: 'brew install --cask google-chrome', [INTEL]: 'brew install --cask google-chrome', Windows: 'winget install --id Google.Chrome --exact', Linux: null };

/** Whether `have` is an older version than `least`: "0.9.2" and "0.10.0". */
function older(have, least) {
  const [one, other] = [have, least].map((version) => String(version ?? '').split('.').map((part) => Number.parseInt(part, 10) || 0));
  const at = [0, 1, 2].find((index) => (one[index] ?? 0) !== (other[index] ?? 0));
  return at !== undefined && (one[at] ?? 0) < (other[at] ?? 0);
}

/**
 * What the helper found missing on the person's computer: `{ what, why, ask, line, must }`, `line` being the command that
 * puts it there and `ask` what the agent can do about it. Empty when nothing is, or nothing is known yet.
 */
export function lacks(helper = cloud()?.helper) {
  if (!helper) return [];
  const has = Boolean(helper.ffmpeg) && helper.ffmpeg !== 'none';
  const row = (what, why, commands, must = false) => ({ what, why, ask: 'install it', line: commands[helper.system] ?? null, must });
  return [
    older(helper.version, cloud()?.least_helper) ? { what: 'What draws your videos there is an old version.', why: 'It has to be the new one.', ask: 'bring openadstudio-helper up to date', line: null, must: true } : null,
    has ? null : row('Your computer has no ffmpeg.', 'Without it no video can be drawn or finished.', FFMPEG, true),
    has && !helper.whisper && helper.system !== INTEL ? row('Its ffmpeg hears no words.', 'Without that the captions may come a little early or late.', HEARS) : null,
    helper.chrome ? null : row('Your computer has no Chrome.', 'Without it the cards over your videos are plainer.', CHROME),
  ].filter(Boolean);
}

/** One thing the computer lacks: what for, and its command. The agent can run it, so there is no need to know what it does. */
export const lackRow = ({ what, why, ask, line, must }) =>
  h(
    'div',
    { class: `lack ${must ? 'is-must' : ''}` },
    h('p', null, h('strong', null, `${what} `), why, line ? null : ` Ask ${agentName()} to ${ask}.`),
    line ? h('span', { class: 'cmd' }, command(line), h('button', { class: 'link-btn', type: 'button', onclick: () => copyText(line) }, 'Copy')) : null,
    line ? h('p', { class: 'fine' }, `Or ask ${agentName()} to do it.`) : null
  );

/** What keeps the agent from drawing or finishing a video there, said where that comes next. Null when nothing does. */
export function lacksNow() {
  if (drawsItself()) return null;
  const must = lacks().filter((item) => item.must);
  return must.length ? must.map(lackRow) : null;
}

/** The same beside one piece of work, asked for or offered: null for the ones that draw nothing. */
export const lacksFor = (task) => (['plan-creatives', 'revise-creatives', 'finish-creatives'].includes(task) ? lacksNow() : null);

// ---------------------------------------------------------------- the first page

/** How long ago, as one says it: 'just now', '4 min ago', '3 hours ago', '12 Dec'. */
export function ago(iso) {
  const minutes = Math.floor((Date.now() - Date.parse(iso ?? '')) / 60_000);
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 2) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${plural(Math.floor(minutes / 60), 'hour')} ago`;
  return fmtDay(iso);
}

/** Who is signed in, and who works for them: the first two rows of what is done, until there is a business to show. */
export const waysIn = () => [{ name: 'Upload-Post', fact: cloud().email, view: 'connections' }, agents().length ? { name: agentName(), fact: 'connected', view: 'connections' } : null];

/** Whether Home is about connecting the agent: there is none, or there is one and the reader has not gone on from its lines. */
export const linking = (action) => Boolean(cloud()) && !state.data.active_run && (action.needs === 'agent' || Boolean(state.forms.linking && agents().length && !requested()));

/** Home until the agent is there: how it is connected, and nothing else to do. Once it is, its steps stay with their ticks until the reader goes on. */
export function welcome(action) {
  const there = agents().length > 0;
  const itself = drawsItself();
  const ai = PROGRAMS[aiNow()];
  const kind = ai === PROGRAMS.other ? 'your agent' : ai.name;
  // One that lives in a browser or a phone sees it in a new chat, and there is no computer to be at.
  const onComputer = !itself || ai.terminal;
  const goOn = () => {
    state.forms.linking = false;
    render();
    window.scrollTo(0, 0);
  };
  return h(
    'div',
    { class: 'page home' },
    h(
      'section',
      { class: 'next-card hero link-card' },
      h(
        'div',
        { class: 'next-main' },
        h('p', { class: 'kicker' }, there ? 'Done' : h('span', { class: 'hl' }, action.kicker)),
        h('h1', { class: 'next-title' }, there ? `${agentName()} is connected` : action.title),
        h('p', { class: 'body-lg next-line' }, there ? (onComputer ? 'Start it again now, so that it sees OpenAdStudio.' : 'From now on, open a new chat in it for your ads.') : !itself && TICKED[aiNow()] ? `${action.line} Paste these lines in your terminal.` : action.line),
        onComputer ? h('p', { class: 'fine link-phone' }, `Open this page on the computer where you use ${kind}.`) : null,
        agentLines(),
        lacksNow(),
        h(
          'div',
          { class: 'actions next-actions' },
          there ? button('Go on', goOn, { tone: 'primary', 'data-key': 'go-on' }) : copyLines(),
          there ? null : h('p', { class: 'fine checking' }, h('span', { class: 'spin' }), `Waiting for ${kind}…`)
        )
      )
    ),
    h('section', { class: 'home-done', 'aria-labelledby': 'home-done' }, h('h2', { class: 'home-done-label', id: 'home-done' }, 'Done so far'), doneRows(waysIn()))
  );
}
