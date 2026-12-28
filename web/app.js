// OpenAdStudio dashboard: the frame around the views, and the start-up.

import { SERVICE_NAME, STEPS, VIEWS, adSteps, addBusiness, anyOn, businessNow, cloud, connectedCount, fmtTimecode, freshenFal, go, guest, h, isHome, keepTyped, launchNow, loadPeople, loadRun, lookAgain, nextAction, openBusiness, refresh, saysYes, schedulePoll, setRenderer, setTheme, signInAgain, signOut, state, stepStatus, steps, takeReturnView, takeTyped, toast, tooNew } from './core.js';
import { askBar, button, hasCome, runBar } from './parts.js';
import { activity } from './views/activity.js';
import { ads } from './views/ads.js';
import { business } from './views/business.js';
import { competitors } from './views/competitors.js';
import { casting } from './views/casting.js';
import { connections } from './views/connections.js';
import { create } from './views/create.js';
import { home } from './views/home.js';
import { how } from './views/how.js';
import { improve } from './views/improve.js';
import { launch } from './views/launch.js';
import { guestBar, looking, whose } from './views/people.js';
import { yes } from './views/yes.js';

const root = document.getElementById('app');
const VIEW = { home, business, competitors, ads, create, launch, improve, connections, activity, casting, yes, how };

const mark = () =>
  h('span', { class: 'logo', 'aria-hidden': 'true' }, h('i'));

// The one thing the next action is waiting for, said on Connections.
const NEEDED = { engine: 'Claude Code needed', agent: 'No agent', fal: 'fal needed', 'upload-post': 'Upload-Post needed' };

/**
 * The one mark a step carries, first match wins: its last run failed, it is working (or, for Launch, the
 * ads are spending), it is the step the next action names, it is done. A step that cannot start yet has
 * no mark and a dimmed label. The long status stays as the hover title.
 */
function markOf(step, action) {
  // What the ads need comes before a review that failed (nextAction), and the mark is that one.
  const needed = step.view === 'improve' && action.view === 'improve' && action.tone === 'next';
  if (step.last?.status === 'failed' && !step.running && !needed) return { key: 'failed', el: h('span', { class: 'tag failed' }, 'Failed') };
  if (step.running || (step.view === 'launch' && anyOn(launchNow()))) return { key: 'live', el: h('span', { class: 'tag live' }, 'Live') };
  // A run or a failure on this step already took the mark above; otherwise the step of the next action is 'Next'.
  if (action.view === step.view) return { key: 'next', el: h('span', { class: 'tag next' }, 'Next') };
  if (step.done) return { key: 'done', el: h('span', { class: 'dot done', role: 'img', 'aria-label': 'Done' }) };
  if (step.blocked) return { key: 'locked', el: null };
  return { key: '', el: null };
}

/** One entry of the rail. `num` is the step's number, drawn as a dot on a phone; `key` is its mark. */
function railItem(view, label, { num = null, trail = null, key = '', title = null } = {}) {
  const here = state.view === view || (view === 'home' && isHome());
  return h(
    'button',
    { class: `rail-item ${key ? `is-${key}` : ''}`, type: 'button', 'data-nav': view, title, 'aria-current': here ? 'page' : null, onclick: () => go(view) },
    num ? h('span', { class: 'rail-num' }, String(num)) : null,
    h('span', { class: 'rail-name' }, label),
    trail
  );
}

/** A site as a person says it: "upload-post.com". */
const siteName = (url) => String(url ?? '').replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');

/** Closes the list of businesses without redrawing the page: a click outside it must still reach what it was on. */
function closeBusinesses() {
  if (!state.open.has('biz-menu')) return;
  state.open.delete('biz-menu');
  state.open.delete('biz-add');
  document.querySelector('.biz-menu')?.remove();
  document.querySelector('.biz-now')?.setAttribute('aria-expanded', 'false');
}

document.addEventListener('pointerdown', (event) => {
  if (!event.target.closest?.('.rail-biz')) closeBusinesses();
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !state.open.has('biz-menu')) return;
  closeBusinesses();
  document.querySelector('.biz-now')?.focus();
});

// A press that is still down. Drawn again then, the page would put another button under the finger and the press would do
// nothing: the drawing waits for it to end, two seconds at most.
let pressed = null;
let late = false;
const lift = () => {
  clearTimeout(pressed);
  pressed = null;
};
const release = () => {
  lift();
  if (late) render();
};
document.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !event.target.closest?.('button, a, label')) return;
  lift();
  pressed = setTimeout(release, 2000);
});
// What the press does draws the page itself, at once. The click comes right after the finger lifts.
document.addEventListener('click', lift, true);
for (const end of ['pointerup', 'pointercancel']) document.addEventListener(end, () => setTimeout(release, 0));

/**
 * Whose ads these are, and the way to another business: the open one's name is a button, and pressing it opens a list
 * over the rail with every business (the open one ticked, one click opens another) and, under a line, "Add a business",
 * which asks for its site. A click outside or Escape closes it. Nothing before the first business has a site: the
 * first page asks for it.
 */
function businesses() {
  const all = state.data.businesses ?? [];
  const now = businessNow();
  if (!now || (all.length === 1 && !now.site)) return null;
  const open = state.open.has('biz-menu');
  const busy = state.busy.has('business');
  const adding = state.open.has('biz-add');
  // Asked of the state when pressed, not of this drawing: the list may have been closed since without a redraw.
  const toggle = () => {
    if (state.open.has('biz-menu')) return closeBusinesses();
    state.open.add('biz-menu');
    render();
  };
  const add = () => {
    state.open.add('biz-add');
    render();
    requestAnimationFrame(() => document.querySelector('.biz-add input')?.focus());
  };
  const row = (item) => {
    const site = siteName(item.site);
    return h(
      'button',
      { class: `bmenu-item ${item.current ? 'on' : ''}`, type: 'button', role: 'menuitemradio', 'aria-checked': String(item.current), disabled: busy && !item.current, title: site || item.name, onclick: item.current ? closeBusinesses : () => openBusiness(item.id) },
      h('span', { class: 'bmenu-text' }, h('strong', null, item.name), site && site !== item.name ? h('span', { class: 'bmenu-site' }, site) : null),
      item.current ? h('span', { class: 'bmenu-check', 'aria-hidden': 'true' }, '✓') : null
    );
  };
  return h(
    'div',
    { class: 'rail-biz' },
    h('button', { class: 'biz-now', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': String(open), title: now.name, onclick: toggle }, h('strong', null, now.name), h('span', { class: 'biz-caret', 'aria-hidden': 'true' })),
    open
      ? h(
          'div',
          { class: 'biz-menu', role: 'menu', 'aria-label': 'Your businesses' },
          all.map(row),
          h('div', { class: 'bmenu-sep', role: 'separator' }),
          adding
            ? h(
                'form',
                {
                  class: 'biz-add',
                  onsubmit: (event) => {
                    event.preventDefault();
                    addBusiness();
                  },
                },
                h('label', { for: 'business-site' }, 'Its website'),
                h(
                  'div',
                  { class: 'biz-add-row' },
                  h('input', {
                    id: 'business-site',
                    type: 'text',
                    'data-key': 'biz_url',
                    placeholder: 'example.com',
                    autocomplete: 'off',
                    spellcheck: 'false',
                    value: state.forms.biz_url ?? '',
                    oninput: (event) => {
                      state.forms.biz_url = event.target.value;
                    },
                  }),
                  h('button', { class: 'btn sm', type: 'submit', disabled: busy }, busy ? h('span', { class: 'spin' }) : null, 'Add')
                )
              )
            : h('button', { class: 'bmenu-item bmenu-new', type: 'button', role: 'menuitem', onclick: add }, h('span', { class: 'bmenu-plus', 'aria-hidden': 'true' }, '+'), 'Add a business')
        )
      : null
  );
}

/** On the web, whose account this is and the way out of it. */
const signedIn = () =>
  h('p', { class: 'rail-who' }, h('span', { class: 'rail-email', title: guest()?.email ?? cloud().email }, guest()?.email ?? cloud().email), h('button', { class: 'link-btn', type: 'button', disabled: state.busy.has('sign-out'), onclick: signOut }, 'Sign out'));

/** Whether this person was let in to look and nothing else: they have one page, with nothing to press. */
const onlyLooks = () => guest()?.role === 'see';

function rail(action) {
  const theme = document.documentElement.dataset.theme;
  const all = [...steps(), ...adSteps()];
  const item = (step) => {
    const { key, el } = markOf(step, action);
    return railItem(step.view, STEPS[step.view].name, { num: STEPS[step.view].n, trail: el, key, title: stepStatus(step).word });
  };
  const need = NEEDED[action.needs] ?? null;
  const allSet = connectedCount() === 3;

  return h(
    'aside',
    { class: 'rail' },
    h('div', { class: 'rail-top' }, h('div', { class: 'brand' }, mark(), h('strong', null, 'OpenAdStudio')), cloud() ? whose() : null, onlyLooks() ? null : businesses()),
    onlyLooks() ? h('nav', { class: 'rail-steps', 'aria-label': 'Pages' }, railItem('home', 'Their ads'), railItem('connections', 'Connections')) : h(
      'nav',
      { class: 'rail-steps', 'aria-label': 'Steps' },
      railItem('home', 'Home'),
      h('div', { class: 'rail-sec' }, h('span', { class: 'rail-head' }, 'Research'), all.slice(0, 3).map(item)),
      h('div', { class: 'rail-sec' }, h('span', { class: 'rail-head' }, 'Your ad'), all.slice(3).map(item))
    ),
    onlyLooks() ? null : h(
      'nav',
      { class: 'rail-setup', 'aria-label': 'Setup' },
      railItem('connections', 'Connections', {
        trail: need ? h('span', { class: 'tag need' }, need) : allSet ? h('span', { class: 'rail-check', role: 'img', 'aria-label': 'All connected' }, '✓') : null,
      }),
      railItem('activity', 'Activity'),
      railItem('how', 'How it works')
    ),
    h('div', { class: 'rail-foot' }, cloud() ? signedIn() : null, state.data.site ? h('a', { class: 'link-btn', href: state.data.site, target: '_blank', rel: 'noopener noreferrer' }, 'About OpenAdStudio') : null, h('button', { class: 'link-btn', type: 'button', onclick: () => setTheme(theme === 'dark' ? 'light' : 'dark') }, theme === 'dark' ? 'Light theme' : 'Dark theme'))
  );
}

/** The tab says the one thing to do now, so it can be read from another tab. */
function setTitle(action) {
  const word = action.tone === 'live' ? 'Live' : action.tone === 'failed' ? 'Failed' : 'Next';
  // On the web an agent's question is answered here and nowhere else.
  const asked = cloud() && saysYes() ? state.data.asks?.[0] : null;
  const title = onlyLooks() ? 'Their ads · OpenAdStudio' : `${asked ? `Your yes: ${asked.title}?` : `${word}: ${action.title}`} · OpenAdStudio`;
  if (document.title !== title) document.title = title;
}

function shell() {
  const active = state.data.active_run;
  const action = nextAction();
  setTitle(action);
  // On Home the card is the run; everywhere else the bar says it.
  return h('div', { class: cloud() ? 'shell online' : 'shell', 'data-view': state.view }, rail(action), h('main', { class: 'main' }, state.view === 'yes' || onlyLooks() ? null : askBar(), cloud() ? guestBar() : null, active && !isHome() && !onlyLooks() ? runBar(active) : null, onlyLooks() ? (state.view === 'connections' ? connections : looking)() : (VIEW[state.view] ?? home)()));
}

// The local panel answers at this computer's own address and nowhere else (server/security.mjs).
const HERE = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** What keeps the page of the web version from showing anything: [title, line, label, what the button does]. */
function problemOnline() {
  const reload = () => {
    keepTyped();
    location.reload();
  };
  if (state.problem === 'signed-out') return ['You are signed out', 'Sign in again to go on. What you typed is kept.', 'Sign in with Upload-Post', signInAgain];
  if (state.problem === 'restarted' || tooNew()) return ['There is a newer OpenAdStudio', 'Reload this page to go on. What you typed is kept.', 'Reload', reload];
  if (state.problem === 'busy') return ['OpenAdStudio is not ready yet', state.why ?? 'Try again in a moment.', 'Try again', reload];
  return ['OpenAdStudio is not answering', 'Check your internet connection, then try again.', 'Try again', reload];
}

/** What keeps the page from showing anything, on this computer: [title, line, label]. */
function problemHere() {
  if (state.problem === 'restarted') return ['OpenAdStudio was restarted', 'This page lost its connection to it. Reload to pick up where you were.', 'Reload'];
  if (tooNew()) return ['OpenAdStudio was updated', `${state.data.active_run ? 'Let what is running finish, then start' : 'Start'} it again: write node bin/openadstudio.mjs in a terminal, in its folder. Everything you made stays.`, 'Reload'];
  return ['OpenAdStudio is not answering', 'Check that it is still running in your terminal, then try again.', 'Try again'];
}

function problemView() {
  const online = cloud() || ['signed-out', 'busy'].includes(state.problem) || !HERE.test(location.hostname);
  const [title, line, label, run = () => location.reload()] = online ? problemOnline() : problemHere();
  return h(
    'main',
    { class: 'main solo' },
    h(
      'div',
      { class: 'blank' },
      h('div', { class: 'brand' }, mark(), h('strong', null, 'OpenAdStudio')),
      h('h2', null, title),
      h('p', null, line),
      h('div', { class: 'actions' }, button(label, run, { tone: 'primary' }))
    )
  );
}

// The button that had the focus and works on what it was pressed for: disabled it cannot hold it, and gets it back after.
let working = null;

function render() {
  late = pressed !== null;
  if (late) return;
  const active = document.activeElement;
  const focused = active?.dataset?.key ?? (active === document.body ? working : null);
  const caret = focused && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
  let content;
  if (!state.data) content = state.problem ? problemView() : h('main', { class: 'main solo' }, h('p', { class: 'empty' }, 'Loading…'));
  else if (['restarted', 'signed-out'].includes(state.problem) || tooNew()) content = problemView();
  else content = shell();

  root.replaceChildren(content, state.toast ? h('div', { class: `toast ${state.toast.bad ? 'bad' : ''}`, role: 'status' }, state.toast.text) : '');

  working = null;
  if (focused) {
    // A button that is gone was pressed and did its work: whoever goes by keyboard goes on from what the brain says now.
    const next = root.querySelector(`[data-key="${focused}"]`) ?? (caret ? null : root.querySelector('.guide-head'));
    if (next?.disabled) working = focused;
    else if (next) {
      // Not brought into view: he may have scrolled away from it since.
      next.focus({ preventScroll: true });
      if (caret && next.type !== 'checkbox') {
        try {
          next.setSelectionRange(caret[0], caret[1]);
        } catch {
          // not a text field
        }
      }
    }
  }
}

// Telling core the frame draws a view called 'home' makes that the name of the first page ('#brief' still opens it).
setRenderer(render, Object.keys(VIEW));

// Keeps the timers moving between polls without rebuilding the page.
setInterval(() => {
  for (const el of document.querySelectorAll('[data-elapsed]')) el.textContent = fmtTimecode(Date.now() - Date.parse(el.dataset.elapsed));
}, 1000);

// Agents in a terminal change things too, and ask for the owner's yes: this page sees it by itself (core.js lookAgain).
setInterval(() => {
  if (!document.hidden) lookAgain();
}, 3000);
// Back from the terminal: at once. What pays waits until whoever comes back has seen it (parts.js wasRead).
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  hasCome();
  lookAgain({ now: true });
});
window.addEventListener('focus', hasCome);

// With no engine yet, the reader is in a terminal installing one: look again by ourselves so the page moves on when it is there.
setInterval(async () => {
  if (!state.data || cloud() || state.data.connections.engine || document.hidden || state.problem || !(isHome() || state.view === 'connections') || state.busy.has('engines')) return;
  const before = JSON.stringify(state.data.connections.engines);
  try {
    await refresh({ engines: true });
  } catch {
    return;
  }
  if (JSON.stringify(state.data.connections.engines) !== before) render();
}, 6000);

const OAUTH_RESULT = {
  connected: (name) => [`${name} is connected.`, false],
  denied: (name) => [`${name} was not connected: the request was declined.`, true],
  failed: (name) => [`The ${name} sign-in could not be completed. Try again${cloud() ? '' : ', or use an API key instead'}.`, true],
};

async function start() {
  // Back from a consent screen: say how it went, clean the address bar and go back to the page the sign-in started from.
  const query = new URLSearchParams(location.search);
  const outcome = Object.hasOwn(OAUTH_RESULT, query.get('oauth') ?? '') ? OAUTH_RESULT[query.get('oauth')] : null;
  const service = Object.hasOwn(SERVICE_NAME, query.get('service') ?? '') ? SERVICE_NAME[query.get('service')] : null;
  if (query.has('oauth')) {
    state.view = takeReturnView() ?? 'connections';
    history.replaceState(null, '', `/#${state.view}`);
  } else if (location.search) history.replaceState(null, '', `/${location.hash}`);
  if (!VIEWS.includes(state.view)) state.view = 'home';
  render();
  try {
    await refresh();
    // Now it is known where this is (on the web there is no key to use instead), and what is connected: anybody can write
    // an address that ends in "connected", so that is only said when it is.
    const { fal, upload_post: up } = state.data.connections;
    if (outcome && service && (outcome !== OAUTH_RESULT.connected || (query.get('service') === 'fal' ? fal : up)?.connected)) toast(...outcome(service));
    if (cloud()) {
      // Back from signing in: what was typed and the page it was on, or the one the sign-in was asked for from.
      const from = query.has('oauth') || location.hash.length > 1 ? null : takeReturnView();
      if (from) {
        state.view = from;
        history.replaceState(null, '', `/#${from}`);
      }
      takeTyped();
    }
    if (state.viewRun) await loadRun(state.viewRun);
    await loadPeople();
    freshenFal();
  } catch {
    // `state.problem` says what to show
  }
  render();
  schedulePoll();
}

start();
