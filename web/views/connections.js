// The three things OpenAdStudio needs, one row each: where it stands and the one thing to do about it.
// Everything else (the other engine, a key in place of a sign-in, how it is connected) is behind a link of its row.
// In the web version (docs/web.md) they are other three: the Upload-Post one signs in with, the agent on the person's own
// computer, and fal. No engine, no keys, nothing of the computer the panel runs on.

import { BRAIN_SETUP, SERVICE_NAME, agents, anyOn, checkFal, chooseEngine, cloud, connect, copyText, deleteAccount, disconnect, drawsItself, dropAgent, guest, h, installVoice, isFilms, launchNow, link, nextAction, plural, recheckEngines, render, signIn, signOut, state, words } from '../core.js';
import { ask, button, pageHead, tag, toggle } from '../parts.js';
import { hasNothing } from './how.js';
import { everywhere, everywhereLink, guestConnections, people } from './people.js';
import { ago, agentLines, copyLines, lackRow, lacks } from './agent.js';
import { alarmLine, alarmSteps, isAsking } from './alarm.js';

const UPLOAD_POST_APP = 'https://app.upload-post.com';
const FAL_BILLING = 'https://fal.ai/dashboard/billing';
const EXPERIMENTAL = 'Written from the documentation; not yet tested end to end.';

// What each service is for, when it is first needed, and where its keys are made.
const SERVICES = {
  'upload-post': { what: 'Runs your ads on TikTok, X and Pinterest.', when: 'Needed to launch', field: 'up_key', placeholder: 'Paste your Upload-Post API key', keys: ['https://app.upload-post.com/api-keys', 'app.upload-post.com → API Keys'] },
  fal: { what: 'Films your ads. You pay fal.', when: 'Needed to create', field: 'fal_key', placeholder: 'Paste your fal API key', keys: ['https://fal.ai/dashboard/keys', 'fal.ai/dashboard/keys'] },
};

// ------------------------------------------------------------------ pieces

/** A link of a row that opens what is folded under it, and closes it again. */
const opener = (id, label) => h('button', { class: 'link-btn', type: 'button', 'aria-expanded': String(state.open.has(id)), onclick: () => toggle(id) }, label);

/** A link to another site, ending in the arrow that says so. The arrow is a mark, not a word: the stylesheet spaces it. */
function out(url, label, cls) {
  const el = link(url, label, cls);
  el.append(h('span', { class: 'conn-arrow', 'aria-hidden': 'true' }, '↗'));
  return el;
}

/** A way out to the service's own site, as the button of its row: the ink one when it is the one thing to do here. */
const fixLink = (url, label, ink) => out(url, label, `btn sm ${ink ? 'primary' : ''}`);

/** A quiet link out, with the arrow that says it leaves the panel. */
const outLink = (url, label) => out(url, label, 'link-btn');

/**
 * A dot between two facts. The stylesheet draws it, so it reads as a separator and is not counted as a word;
 * the spaces around it keep the facts apart for a screen reader and for copying.
 */
const sep = () => [' ', h('span', { class: 'conn-sep', 'aria-hidden': 'true' }), ' '];

/** The facts of a row, side by side with a dot between them. Each fact wraps whole. */
const facts = (...items) =>
  h(
    'p',
    { class: 'conn-facts' },
    items
      .flat()
      .filter(Boolean)
      .flatMap((item, index) => [index ? sep() : null, h('span', null, item)])
  );

/** A terminal command in its box. Beside the ink 'Copy' it is only shown; elsewhere it has a small 'Copy' of its own. */
const cmd = (text, own = true) => h('span', { class: 'cmd' }, h('code', null, text), own ? h('button', { class: 'link-btn', type: 'button', onclick: () => copyText(text) }, 'Copy') : null);

/**
 * One connection: a lamp and its name, one fact, one control. `lamp` is 'ok', 'warn', 'bad' or nothing (not connected),
 * `said` the same for a screen reader. `more` is what the links of the row have opened, drawn under it.
 */
function row({ lamp = '', said, name, mark = null, fact, problem = null, controls = null, more = [], wide = false }) {
  const under = more.flat().filter(Boolean);
  return h(
    'li',
    { class: `conn ${wide ? 'wide' : ''}` },
    h('div', { class: 'conn-name' }, h('span', { class: `lamp ${lamp}`, role: 'img', 'aria-label': said }), h('h2', null, name), mark),
    // What needs fixing has a line of its own under the facts, so it is never lost at the end of a wrapped line.
    h('div', { class: 'conn-fact' }, fact, problem ? h('p', { class: 'conn-problem' }, problem) : null),
    // Spaces between the controls, so their words stay apart when the row is read as text.
    controls ? h('div', { class: 'conn-do' }, [controls].flat(Infinity).filter(Boolean).flatMap((item, index) => (index ? [' ', item] : [item]))) : null,
    under.length ? h('div', { class: 'conn-more' }, under) : null
  );
}

function keyForm(service, key, placeholder) {
  const busy = state.busy.has(`connect:${service}`);
  return h(
    'form',
    {
      class: 'key-form',
      onsubmit: (event) => {
        event.preventDefault();
        connect(service, key);
      },
    },
    h(
      'label',
      { class: 'field' },
      h('span', { class: 'field-label' }, 'API key'),
      h('input', {
        type: 'password',
        'data-key': key,
        value: state.forms[key] ?? '',
        placeholder,
        autocomplete: 'off',
        spellcheck: 'false',
        oninput: (event) => {
          state.forms[key] = event.target.value;
        },
      })
    ),
    h('button', { class: 'btn', type: 'submit', disabled: busy }, busy && h('span', { class: 'spin' }), 'Connect')
  );
}

/** How a service is connected: a sign-in, or a key and where that key lives. */
function access(connection, service) {
  if (connection.method === 'oauth') return h('p', null, `Signed in with ${SERVICE_NAME[service]}.`);
  return h('p', null, h('code', null, connection.hint), connection.method === 'env' ? ' from an environment variable' : ' stored on this computer only');
}

/** The two links every connected service has. A key from the environment is not ours to remove. */
function connectedLinks(connection, service) {
  // On the web the sign-in to Upload-Post is the one to OpenAdStudio: leaving it is signing out.
  if (cloud()) return service === 'upload-post' ? [quietly('Sign out', signOut, 'sign-out'), everywhereLink()] : quietly('Disconnect', () => disconnect(service), `disconnect:${service}`);
  return [
    connection.method === 'env' ? null : h('button', { class: 'link-btn', type: 'button', disabled: state.busy.has(`disconnect:${service}`), onclick: () => disconnect(service) }, 'Disconnect'),
    opener(`${service}-details`, 'Details'),
  ];
}

const quietly = (label, run, busy) => h('button', { class: 'link-btn', type: 'button', disabled: state.busy.has(busy), onclick: run }, label);

// ------------------------------------------------------------------ engine

const usable = (engine) => engine.installed && engine.logged_in !== false;

/** What to type to get an engine going: the install command, or the sign-in one when it is already installed. */
function setupOf(engine) {
  const setup = BRAIN_SETUP[engine.id];
  if (!setup) return null;
  const signInCode = h('code', null, setup.signIn);
  return engine.installed
    ? { command: setup.signIn, label: ['Run ', signInCode, ' in a terminal and sign in.'], then: null, guide: setup.guide }
    : { command: setup.install, label: `Install ${setup.name}:`, then: ['Then run ', signInCode, ' and sign in.'], guide: setup.guide };
}

/** The engine that is not on the row: one press when it is ready, else how to get it. */
function otherEngine(engine) {
  const setup = setupOf(engine);
  const use = () => {
    state.open.delete('other-engine');
    chooseEngine(engine.id);
  };
  return h(
    'div',
    { class: 'conn-panel' },
    h('p', { class: 'conn-panel-name' }, h('strong', null, engine.name), engine.experimental ? tag('Experimental', 'warn', EXPERIMENTAL) : null),
    usable(engine)
      ? button('Use this one', use, { tone: 'sm', disabled: state.busy.has('engine') })
      : setup
        ? [h('p', null, setup.label), cmd(setup.command), setup.then ? h('p', null, setup.then) : null, outLink(setup.guide, 'Setup guide')]
        : null
  );
}

function engineRow() {
  const { engines, engine: inUse } = state.data.connections;
  const current = engines.find((item) => item.id === inUse) ?? null;
  // With none in use: the one asked for on Home, else the one already half way there, else Claude Code.
  const lead = current ??
    engines.find((item) => item.id === state.forms.setup_engine) ??
    engines.find((item) => item.installed) ??
    engines.find((item) => !item.experimental) ??
    engines[0] ?? { id: 'claude', name: 'Claude Code', installed: false };
  const others = engines.filter((item) => item.id !== lead.id);
  const swap = others.length ? opener('other-engine', `Use ${others[0].name} instead`) : null;
  const other = state.open.has('other-engine') ? others.map(otherEngine) : null;
  const experimental = lead.experimental ? tag('Experimental', 'warn', EXPERIMENTAL) : null;

  if (current) {
    const details = state.open.has('engine-details')
      ? h(
          'div',
          { class: 'conn-panel' },
          h('p', null, [current.version && `v${current.version}`, current.auth ?? 'Installed on this computer'].filter(Boolean).join(' · ')),
          button('Check again', recheckEngines, { tone: 'sm', busy: state.busy.has('engines') })
        )
      : null;
    return row({ lamp: 'ok', said: 'Connected', name: current.name, mark: experimental, fact: facts('In use'), controls: [swap, opener('engine-details', 'Details')], more: [other, details] });
  }

  // Nothing can run without it, so this row is always the one thing to do: the command, and 'Copy' in ink.
  const setup = setupOf(lead);
  return row({
    said: 'Not connected',
    name: lead.name,
    mark: [tag('Needed first'), experimental],
    wide: true,
    fact: h(
      'div',
      { class: 'conn-setup' },
      setup
        ? [h('p', null, setup.label), h('div', { class: 'conn-cmd' }, cmd(setup.command, false), button('Copy', () => copyText(setup.command), { tone: 'primary' })), setup.then ? h('p', null, setup.then) : null]
        : null,
      h('p', { class: 'conn-links' }, setup ? outLink(setup.guide, 'Setup guide') : null, swap ? [' ', swap] : null),
      h('p', { class: 'fine checking' }, h('span', { class: 'spin' }), 'Waiting for it…')
    ),
    more: [other],
  });
}

// ---------------------------------------------------------------- services

/**
 * A service not connected yet: what it is for, when it is needed, and the button that connects it.
 * `keys` says whether the way in with a key is offered on this row.
 */
function missingRow(service, ink, keys) {
  const about = SERVICES[service];
  const name = SERVICE_NAME[service];
  const keyId = `${service}-key`;
  const open = state.open.has(keyId);
  // A sign-in whose token expired and could not be renewed (notes I10 3) says so, and asks for the sign-in again.
  const known = state.data.connections[service === 'upload-post' ? 'upload_post' : service];
  const expired = known?.expired === true;
  // A renewal the service did not answer is not a sign-out: it says to try again (review of I10).
  const retry = expired && known?.retry === true;
  return row({
    said: retry ? 'Could not renew' : expired ? 'Signed out' : 'Not connected',
    name,
    mark: tag(cloud() && service === 'fal' ? 'Needed to film' : about.when),
    fact: facts(about.what),
    problem: retry ? `${name} could not renew your sign-in just now. Open this page again in a minute, or sign in again.` : expired ? `Your ${name} sign-in has expired. Sign in again before you make anything.` : null,
    controls: [button(expired ? `Sign in to ${name} again` : `Connect ${name}`, () => signIn(service), { tone: `sm ${ink ? 'primary' : ''}`, busy: state.busy.has(`oauth:${service}`) }), keys || open ? opener(keyId, 'Use an API key instead') : null],
    more: [open ? h('div', { class: 'conn-panel' }, h('p', null, 'Create a key at ', link(...about.keys), '.'), keyForm(service, about.field, about.placeholder)) : null],
  });
}

/** On the web, what keeps their Upload-Post from running ads (server/launch.mjs barredFromAds), as a line of this page. */
const BARRED = { plan: 'The free plan does not publish on TikTok.', account: 'No TikTok account yet.', ads: 'No TikTok ad account yet.' };

function uploadPostRow(ink) {
  const connection = state.data.connections.upload_post;
  const { barred } = connection;
  const accounts = connection.tiktok_ad_accounts;
  const none = accounts === 0;
  const plan = barred?.is === 'plan' ? 'Free plan' : connection.plan;
  return row({
    lamp: none || barred ? 'warn' : 'ok',
    said: none || barred ? 'Connected, something to fix' : 'Connected',
    name: SERVICE_NAME['upload-post'],
    fact: facts(connection.email, plan, !none && Number.isFinite(accounts) ? plural(accounts, 'TikTok ad account') : null),
    problem: barred ? BARRED[barred.is] : none ? 'No TikTok ad account yet.' : null,
    controls: [barred ? fixLink(barred.url, barred.label.replace(/ ↗$/, ''), ink) : none ? fixLink(UPLOAD_POST_APP, 'Add one in Upload-Post', ink) : null, connectedLinks(connection, 'upload-post')],
    more: [state.open.has('upload-post-details') ? h('div', { class: 'conn-panel' }, access(connection, 'upload-post')) : null, cloud() ? everywhere() : null],
  });
}

// Why fal refuses work, in fal's own reasons.
const FAL_BLOCKS = {
  spending_limit_reached: 'the spending limit of this account has been reached',
  no_plan: 'this account has no plan yet',
  spending_locked: 'spending is locked on this account',
};

function money(value, currency) {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency ?? 'USD' }).format(value);
  } catch {
    // an unknown currency code: the plain number stands
    return `${value.toFixed(2)} ${currency ?? ''}`.trim();
  }
}

/**
 * What fal said about the account's credit: the fact, a quiet link beside it, and when something is wrong
 * the one control that fixes it. The amount is only known with a key that can read billing.
 */
function falCredit(connection, ink) {
  const billing = connection.billing_url ?? FAL_BILLING;
  if (connection.verified === false) {
    return { lamp: 'warn', problem: 'fal did not answer.', fix: button('Check again', checkFal, { tone: `sm ${ink ? 'primary' : ''}`, busy: state.busy.has('check:fal') }) };
  }
  if (connection.status === 'blocked') {
    if (connection.reason === 'balance_exhausted') return { lamp: 'bad', problem: 'No credits left.', fix: fixLink(billing, 'Add credits in fal', ink) };
    const why = FAL_BLOCKS[connection.reason] ?? words(connection.reason ?? 'the account is blocked');
    return { lamp: 'bad', problem: `fal is not taking jobs: ${why}.`, fix: fixLink(billing, 'Fix it in fal', ink) };
  }
  if (typeof connection.balance === 'number') return { lamp: 'ok', fact: `${money(connection.balance, connection.currency)} left` };
  if (connection.reason === 'key_cannot_read_billing') return { lamp: 'ok', fact: h('span', { class: 'conn-with' }, 'Balance hidden for this key. ', outLink(billing, 'See it in fal')) };
  if (connection.status === 'ready') return { lamp: 'ok', fact: h('span', { class: 'conn-with' }, 'Credits available ', outLink(billing, 'See balance')) };
  // fal answered without saying either way: the balance is still one click away.
  return { lamp: 'ok', fact: outLink(billing, 'See balance') };
}

/** True when the fal row has something to fix. */
const falTrouble = (connection) => connection.connected && (connection.verified === false || connection.status === 'blocked');

function falRow(ink) {
  const connection = state.data.connections.fal;
  const credit = falCredit(connection, ink);
  const details = state.open.has('fal-details')
    ? h(
        'div',
        { class: 'conn-panel' },
        access(connection, 'fal'),
        connection.method === 'oauth' ? h('p', null, 'Billed to: the account you pick in fal under ', link('https://fal.ai/dashboard/ai-tools', 'MCP & connectors')) : null,
        button('Check credits', checkFal, { tone: 'sm', busy: state.busy.has('check:fal') })
      )
    : null;
  return row({
    lamp: credit.lamp,
    said: credit.lamp === 'ok' ? 'Connected' : 'Connected, something to fix',
    name: SERVICE_NAME.fal,
    fact: facts(connection.account, credit.fact),
    problem: credit.problem ?? null,
    controls: [credit.fix ?? null, connectedLinks(connection, 'fal')],
    more: [details],
  });
}

// ------------------------------------------------------------------ the owner's voice on this Mac

/**
 * Your voice, on this Mac: the ads said in the owner's own voice, made here for free (server/localvoice.mjs). Shown
 * only on a Mac that can run it, and only while it has a use: the voices of a filmed scene are the scene's own, so with
 * such a plan (or none yet) it is not offered, only shown once it is here. Installing is a click of theirs, with what it does and the space it takes said first.
 */
function voiceRow() {
  const mac = state.data.creative?.local_voice;
  if (!mac || mac.status === 'unsupported') return null;
  if (mac.status === 'missing' && (!state.data.creative.plan || isFilms())) return null;
  const name = 'Your voice, on this Mac';
  if (mac.status === 'ready') return row({ lamp: 'ok', said: 'Installed', name, fact: facts('Installed', 'Free, and it works offline'), controls: null });
  if (mac.status === 'installing') {
    const done = Number.isFinite(mac.done_gb) && mac.total_gb ? `${Math.max(0, mac.done_gb).toFixed(1)} of ${mac.total_gb} GB` : null;
    return row({ said: 'Installing', name, fact: h('div', null, facts(mac.step ?? 'Installing', done), h('p', { class: 'fine checking' }, h('span', { class: 'spin' }), 'You can keep working. It goes on while OpenAdStudio is open.')) });
  }
  const space = Number.isFinite(mac.free_gb) ? `${Math.floor(mac.free_gb)} GB free` : null;
  const short = Number.isFinite(mac.free_gb) && mac.free_gb < mac.disk_gb + 2;
  const open = state.open.has('voice-how');
  return row({
    said: 'Not installed',
    name,
    mark: tag('Optional'),
    fact: facts('Your ads in your own voice, free', `${Math.ceil(mac.disk_gb ?? 0)} GB to install`, space),
    problem: short ? 'There is not enough space free for it.' : mac.error ? `The last install stopped: ${mac.error}` : null,
    controls: [button(mac.error ? 'Try again' : 'Install', installVoice, { tone: 'sm', busy: state.busy.has('voice:install'), disabled: short }), opener('voice-how', 'What it installs')],
    more: [
      open
        ? h(
            'div',
            { class: 'conn-panel' },
            h('p', null, 'A voice model that copies yours from a few seconds of you talking (Ming-3.0 TTS, MIT licence), and two that write down and time what is said, run by mlx-audio in a Python environment of its own. The models go in the Hugging Face cache, where other tools find them too.'),
            h('p', null, 'Downloading takes a while. After that it works offline: nothing you say leaves this computer, and nothing is paid.')
          )
        : null,
    ],
  });
}

/**
 * The row that holds the one ink button of the page: the first thing still missing (the one the next step
 * waits for, when it is among them), else the first connection with something to fix. Null when all is well.
 */
function inkRow() {
  const { upload_post: up, fal, engine } = state.data.connections;
  const missing = [!engine && 'engine', !up.connected && 'upload-post', !fal.connected && 'fal'].filter(Boolean);
  if (missing.length) {
    const needed = nextAction().needs;
    return missing.includes(needed) ? needed : missing[0];
  }
  if (up.tiktok_ad_accounts === 0) return 'upload-post';
  return falTrouble(fal) ? 'fal' : null;
}

// ------------------------------------------------------------------ the web version

/** The agents that are connected and, where their videos are drawn there, what the helper found on the person's computer. With none, what connects one. */
function agentRows() {
  const all = agents();
  const itself = drawsItself();
  // A key they made and nobody has come in with.
  const unused = cloud().agents.filter((agent) => !agent.last).map((agent) => row({ said: 'Not used yet', name: agent.name, fact: facts('Nobody has used its key yet'), controls: quietly('Take it back', () => dropAgent(agent), `agent:${agent.id}`) }));
  if (!all.length) {
    const what = `It does the work${itself ? '' : ' on your computer'}, on the plan you already have. Which one do you use?`;
    return [row({ said: 'Not connected', name: 'Your AI', mark: tag('Needed first'), wide: true, fact: h('div', { class: 'conn-setup' }, h('p', null, what), agentLines(), copyLines()) }), ...unused];
  }
  const { helper } = cloud();
  const missing = lacks(helper);
  return [
    // How it comes back is said once, under the one that was here last.
    ...all.map((agent, index) => row({ lamp: 'ok', said: 'Connected', name: agent.name, fact: facts(`Last seen ${ago(agent.last ?? agent.since)}`), controls: quietly('Disconnect', () => dropAgent(agent), `agent:${agent.id}`), more: index ? [] : [isAsking() ? alarmSteps() : alarmLine({ mine: false })] })),
    ...unused,
    itself ? null : row({
      lamp: !helper ? '' : missing.length ? 'warn' : 'ok',
      said: !helper ? 'Not seen yet' : missing.length ? 'Something to fix' : 'Ready',
      name: 'Your computer',
      fact: helper ? facts(helper.system, helper.ffmpeg && helper.ffmpeg !== 'none' ? `ffmpeg ${helper.ffmpeg}` : null, `Last seen ${ago(helper.seen_at)}`) : facts('Your videos are drawn and finished there.', 'Not seen yet'),
      more: missing.map(lackRow),
    }),
  ];
}

/** Deleting everything there is of somebody, asked in place of its link. What runs on TikTok is not ours to delete. */
function leaving() {
  if (!state.forms.delete_account) return null;
  const shut = () => {
    state.forms.delete_account = false;
    render();
  };
  return ask({
    title: 'Delete your account?',
    line: 'Your business, your scenes and your videos are deleted for good. Your Upload-Post account stays as it is.',
    note: anyOn(launchNow()) ? 'Your ads on TikTok go on, and spend, until you turn them off. Do that first.' : null,
    yes: 'Yes, delete everything',
    onYes: deleteAccount,
    onNo: shut,
    busy: state.busy.has('delete-account'),
  });
}

function webConnections() {
  if (guest()) return guestConnections(agentRows);
  const { upload_post: up, fal } = state.data.connections;
  const needed = nextAction().needs;
  // The one ink button of the page: what the next step waits for, else the first thing to fix.
  const ink = !up.connected ? 'upload-post' : needed === 'fal' && !fal.connected ? 'fal' : up.barred ? 'upload-post' : falTrouble(fal) ? 'fal' : null;
  const more = state.open.has('agent-lines');
  const drop = () => {
    state.forms.delete_account = true;
    render();
  };
  return h(
    'div',
    { class: 'page' },
    pageHead({ title: 'Your connections' }),
    h(
      'ul',
      { class: 'conns' },
      up.connected ? uploadPostRow(ink === 'upload-post') : missingRow('upload-post', ink === 'upload-post', false),
      agentRows(),
      fal.connected ? falRow(ink === 'fal') : missingRow('fal', ink === 'fal', false)
    ),
    agents().length ? h('div', { class: 'conn-another' }, opener('agent-lines', more ? (drawsItself() ? 'Hide the steps' : 'Hide the lines') : 'Connect another agent'), more ? agentLines() : null) : null,
    people(),
    leaving() ?? h('p', { class: 'conn-foot' }, state.data.version ? [`v${state.data.version}`, sep()] : null, h('button', { class: 'link-btn', type: 'button', onclick: drop }, 'Delete my account'), hasNothing() ? [sep(), h('a', { href: '/auth/new' }, 'Had your ads under another email?')] : null)
  );
}

export function connections() {
  if (cloud()) return webConnections();
  const { upload_post: up, fal, engine } = state.data.connections;
  const ink = inkRow();
  // While the engine is missing its command is the one thing to do here: the services keep their button and nothing more.
  const keys = Boolean(engine);
  return h(
    'div',
    { class: 'page' },
    pageHead({ title: 'Your connections', line: 'Keys stay on this computer.' }),
    h(
      'ul',
      { class: 'conns' },
      engineRow(),
      up.connected ? uploadPostRow(ink === 'upload-post') : missingRow('upload-post', ink === 'upload-post', keys),
      fal.connected ? falRow(ink === 'fal') : missingRow('fal', ink === 'fal', keys),
      voiceRow()
    ),
    state.data.version ? h('p', { class: 'conn-foot' }, `v${state.data.version}`, sep(), 'local') : null
  );
}
