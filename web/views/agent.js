// Connecting an agent (docs/web.md): in the web version whoever does the work is the Claude Code or the Codex of the
// person, on their own computer. Here are the lines to paste, each with what it is for and a tick that fills in by
// itself, and what the helper found missing on that computer, with the command that puts it right.

import { agentName, agents, cloud, copyText, fmtDay, h, plural, render, requested, state } from '../core.js';
import { button, doneRows, tabBar } from '../parts.js';

// The address the helper talks to when nobody tells it another one: none yet (server/config.mjs HOSTED).
const HOME = null;
const HELPER = 'npx -y @upload-post/openadstudio helper';
// Brings the program and ends. Codex gives one ten seconds to start, and the first time it has to be downloaded: cut short
// on a slow line, what npm leaves half done keeps it from ever starting (server/mcp.mjs addHelper says it to the agent).
const BRING = 'npx -y @upload-post/openadstudio --version';

export const KINDS = [
  ['claude', 'Claude Code'],
  ['codex', 'Codex'],
];
const nameOf = (kind) => KINDS.find(([id]) => id === kind)[1];
const isKind = (kind) => (agent) => new RegExp(kind, 'i').test(agent.name);
/** The one whose lines are on screen: the one chosen, else the one already connected. */
const kindNow = () => state.forms.agent_kind ?? KINDS.map(([id]) => id).find((kind) => agents().some(isKind(kind))) ?? 'claude';

/**
 * What connects one agent, in the order it is pasted: `{ id, lines, what }`. The one that opens the browser to sign in is
 * the last, so that by then nothing is left to paste. In Claude Code's, `-e` goes after the name: before it, the name is
 * read as one more value. `openadstudio-web`: the OpenAdStudio of their own computer is `openadstudio` (server/mcp.mjs addOpenAds).
 */
export function linesFor(kind, url = cloud().url) {
  const other = url === HOME ? '' : `OPENADSTUDIO_URL=${url} `;
  const draws = 'So it can draw and finish your videos on your computer, for free.';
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
  claude: ['Does your terminal say that openadstudio-web already exists? It may be of another address. Take it away with this line, and paste the three again.', 'claude mcp remove --scope user openadstudio-web'],
  codex: ['Did your browser not open, or did you close it? This line opens it again.', 'codex mcp login openadstudio-web'],
};

function copyThem(lines) {
  state.forms.copied_at = Date.now();
  // The page is drawn when something changes, and this comes when nothing does.
  setTimeout(render, LATE_MS + 500)?.unref?.();
  return copyText(lines.join('\n'), `Copied. Paste ${lines.length > 1 ? 'them' : 'it'} in your terminal.`);
}

/** What to look at when the lines were pasted a while ago and nobody came. */
function late(kind) {
  if (!state.forms.copied_at || Date.now() - state.forms.copied_at < LATE_MS || agents().some(isKind(kind))) return null;
  const [what, line] = LATE[kind];
  return h('div', { class: 'lack' }, h('p', null, h('strong', null, 'Nothing yet? '), what), h('span', { class: 'cmd' }, command(line), h('button', { class: 'link-btn', type: 'button', onclick: () => copyText(line) }, 'Copy')));
}

/** Whether what a line is for has been seen to work. The helper is heard of only when it first does something. */
const seen = (id, kind) => (id === 'helper' ? Boolean(cloud().helper) : agents().some(isKind(kind)));

/** The lines of the agent on screen, one under another, with the choice of agent above them. */
export function agentLines() {
  const kind = kindNow();
  const pick = (id) => {
    state.forms.agent_kind = id;
    render();
  };
  const connected = agents().some(isKind(kind));
  return h(
    'div',
    { class: 'link-agent' },
    tabBar(KINDS, kind, pick),
    h(
      'ol',
      { class: 'link-lines' },
      linesFor(kind).map(({ id, lines, what }) => {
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
            lines.map(command)
          ),
          button('Copy', () => copyThem(lines), { tone: 'sm', 'aria-label': `Copy: ${lines.join(', then ')}` })
        );
      })
    ),
    late(kind)
  );
}

/** Copies every line of the agent on screen at once: three of them, whichever it is. */
export const copyLines = (tone = 'primary') => button('Copy the three lines', () => copyThem(linesFor(kindNow()).flatMap(({ lines }) => lines)), { tone, 'data-key': 'copy-lines' });

// ------------------------------------------------------- what the computer lacks

// As the helper's own doctor says it to the agent (server/helper/doctor.mjs commandsFor), by the system the helper says it
// is on. Homebrew would build ffmpeg for an hour on a Mac with an Intel processor, and no ready-made one hears words there.
const INTEL = 'macOS on Intel';
const FFMPEG = {
  macOS: 'brew install ffmpeg-full',
  [INTEL]: 'mkdir -p ~/.openadstudio/bin && cd ~/.openadstudio/bin && for p in ffmpeg ffprobe; do curl -fL -o $p.zip https://evermeet.cx/ffmpeg/$p-9.1.zip && unzip -o $p.zip && rm $p.zip; done',
  Windows: 'winget install --id Gyan.FFmpeg --exact',
  Linux: 'sudo apt install ffmpeg',
};
const HEARS = { ...FFMPEG, [INTEL]: null, Linux: 'brew install ffmpeg-full' };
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

/** Home until the agent is there: its lines, and nothing else to do. Once it is, they stay with their ticks until the reader goes on. */
export function welcome(action) {
  const there = agents().length > 0;
  const kind = nameOf(kindNow());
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
        h('p', { class: 'body-lg next-line' }, there ? 'Start it again now, so that it sees OpenAdStudio.' : `${action.line} Paste these lines in your terminal.`),
        h('p', { class: 'fine link-phone' }, `Open this page on the computer where you use ${kind}.`),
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
