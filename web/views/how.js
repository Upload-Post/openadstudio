// How it works: what OpenAdStudio does, what can be asked of it and what it takes, on one page. Whoever comes for the
// first time finds it on Home, before anything is asked of them, with the one button to the first thing to do; after
// that it is in the rail. It says nothing that is not so for everybody: prices as the guide has them (docs/guide.md),
// and two ads of our own with the numbers they had on 23 December 2026.

import { agentName, agents, cloud, drawsItself, go, h, hasBrain, nextAction, render, state } from '../core.js';
import { button, tag } from '../parts.js';

// ------------------------------------------------------------- the first visit

const SEEN = 'openads-how';
const wasSeen = () => {
  if (state.forms.how_seen) return true;
  try {
    return localStorage.getItem(SEEN) !== null;
  } catch {
    return false; // storage is off: it is remembered until the page is loaded again
  }
};

/** Whether Home explains itself first: nobody has done anything here yet, and this browser has not gone on from it. */
export const isNew = () => hasNothing() && !wasSeen();

/** Whether there is nothing of theirs here yet. */
export function hasNothing() {
  const { workspace, creative, runs, requests, active_run: active, businesses } = state.data;
  if (workspace.business || workspace.inputs?.url || creative.plan || active || runs.length || requests?.length || businesses?.length > 1) return false;
  return true;
}

/** On from here: Home, with the next thing to do. */
function goOn() {
  state.forms.how_seen = true;
  try {
    localStorage.setItem(SEEN, '1');
  } catch {
    // remembered in this tab alone
  }
  if (state.view === 'how') go('home');
  else render();
  window.scrollTo(0, 0);
}

/** The button says what comes next, not only that something does. */
function onLabel() {
  const next = nextAction();
  if (next.needs === 'agent') return drawsItself() ? 'Connect your AI' : 'Connect your agent';
  if (next.form === 'website') return 'Add your website';
  return next.needs === 'engine' ? 'Set it up' : 'Go on';
}

// ---------------------------------------------------------------- the pictures

const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
let clips = null;

/**
 * The same scene twice, as a sketch and as a film: the two halves of one video. The page is built again at every change,
 * and a new player would begin again each time, so these two are made once and put back.
 */
function scene() {
  clips ??= ['is-sketch', 'is-film'].map((side) => {
    const clip = h('video', { class: `how-clip ${side}`, src: '/img/how.mp4', poster: '/img/how.jpg', loop: true, playsinline: true, muted: true, preload: 'auto', tabindex: '-1', 'aria-hidden': 'true', disablepictureinpicture: true });
    // As an attribute it does not count for one made by code, and with sound no browser starts it by itself.
    clip.muted = true;
    return clip;
  });
  const [sketch, film] = clips;
  // One follows the other, or in some minutes they would be at two different moments.
  film.ontimeupdate = () => {
    if (Math.abs(film.currentTime - sketch.currentTime) > 0.12) film.currentTime = sketch.currentTime;
  };
  // Taken out of the page and put back, a player stops. One that may not start leaves its first picture.
  if (!calm.matches) requestAnimationFrame(() => clips.forEach((clip) => clip.isConnected && clip.play?.()?.catch(() => {})));
  return clips;
}

/** A site is given, and the ads of others that keep running come out. */
const research = () =>
  h(
    'div',
    { class: 'how-draw how-research' },
    h('span', { class: 'how-site' }, 'yourbusiness.com'),
    h('span', { class: 'how-theirs' }, [3, 2, 3].map((bars) => h('span', { class: 'how-their' }, h('i'), h('span', { class: 'how-bars' }, [1, 2, 3].map((bar) => h('i', { class: bar <= bars ? 'on' : null })))))),
    h('span', { class: 'how-cap' }, 'Ads that keep running')
  );

const OURS = [
  { name: 'Dinner', img: '/img/how-dinner.jpg', count: '29 signups', each: '€3.02 each', say: 'Keep' },
  { name: 'Santa', img: '/img/how-santa.jpg', count: '2 signups', each: '€20.07 each', say: 'Turn off' },
];
const verdict = () =>
  h(
    'div',
    { class: 'how-draw how-verdict' },
    OURS.map((ad) => h('span', { class: `how-ad ${ad.say === 'Keep' ? 'is-keep' : ''}` }, h('img', { src: ad.img, alt: '', width: 72, height: 90 }), h('span', { class: 'how-ad-text' }, h('strong', null, ad.name), h('span', null, ad.count), h('span', null, ad.each), h('b', null, ad.say)))),
    h('span', { class: 'how-cap' }, 'Two ads of our own')
  );

// -------------------------------------------------------------------- the page

function theSteps() {
  const [sketch, film] = scene();
  return [
    { picture: research(), title: 'Give it your website', text: 'It reads what you sell, finds your competitors and studies the ads that work for them.', price: 'On the plan you already have' },
    { picture: sketch, title: 'Watch your ad as a sketch', text: 'It writes three scenes and plays each one in 3D, with voices and captions. Ask for changes as often as you like.', price: 'Free' },
    { picture: [film, tag('AI-generated')], title: 'Say yes, and it is filmed', text: `The same scene, with people who look and sound real. ${cloud() && !drawsItself() ? 'Then your AI edits it into the ad. ' : ''}You see what it costs before it starts.`, price: 'About $1.50 to $3 each, paid to fal' },
    { picture: verdict(), title: 'Launch it, keep the best', text: 'On TikTok, X or Pinterest. It tells you which ad to keep and which one to turn off.', price: 'The budget you say yes to' },
  ].map(({ picture, title, text, price }, index) =>
    h('li', { class: 'how-step' }, h('div', { class: 'how-picture', 'aria-hidden': 'true' }, picture), h('h2', null, h('span', { class: 'how-n' }, String(index + 1)), title), h('p', null, text), h('p', { class: 'how-price' }, price))
  );
}

const AT_ONCE = ['Write three new scenes', 'Make the first line shorter', 'How are my ads doing?', 'Turn off the ones that lose money'];
const ASKS = ['Film the one in the bakery', 'Launch the best one', 'Give Dinner three more days', 'Put it on Pinterest too'];
const sayings = (title, items) => h('div', { class: 'how-say' }, h('h3', null, title), h('ul', null, items.map((item) => h('li', null, `“${item}”`))));

/** What it takes, and which of it is there already. `when` is said of what is not. */
function needs() {
  const { upload_post: up, fal, engine } = state.data.connections;
  const who = cloud() ? agents()[0]?.name : { claude: 'Claude Code', codex: 'Codex' }[engine];
  return [
    { name: who ?? (cloud() ? 'Your AI' : 'Claude Code or Codex'), what: 'Does the work, on the plan you already have.', there: hasBrain(), when: 'Now' },
    { name: 'fal', what: 'Films your ads. You pay it for what you film.', there: fal.connected, when: 'When you film' },
    { name: 'Upload-Post', what: 'Puts your ads on TikTok, X and Pinterest.', there: up.connected, when: 'When you launch' },
  ].map(({ name, what, there, when }) => h('li', null, h('strong', null, name), h('span', { class: 'how-what' }, what), h('span', { class: there ? 'how-there' : 'how-when' }, there ? '✓ Connected' : when)));
}

export function how() {
  const any = drawsItself();
  const who = agents().length ? agentName() : cloud() ? 'your AI' : 'Claude Code or Codex';
  return h(
    'div',
    { class: 'page how' },
    h(
      'header',
      { class: 'how-head' },
      h('h1', null, 'From your website to your first ad, in four steps'),
      h('p', { class: 'body-lg' }, `${any ? 'Your own AI does the work: Claude, ChatGPT, Codex, Grok or another one.' : cloud() ? 'Your own AI does the work, on your computer: Claude Code, Codex, Cursor or another one.' : 'Your own Claude Code or Codex does the work.'} You watch, ask for changes and say yes.`),
      h('div', { class: 'actions' }, button(onLabel(), goOn, { tone: 'primary', 'data-key': 'how-on' }), h('p', { class: 'how-promise' }, 'Nothing is filmed, published or spent until you say yes to the amount.'))
    ),
    h('ol', { class: 'how-steps' }, theSteps()),
    h('section', { class: 'how-part', 'aria-labelledby': 'how-ask' }, h('div', { class: 'how-part-head' }, h('h2', { id: 'how-ask' }, 'What you can ask for'), h('p', null, `Press the buttons here, or say it to ${who} in your own words and your own language.`)), h('div', { class: 'how-says' }, sayings('It does it at once', AT_ONCE), sayings('It asks you first, with the amount', ASKS))),
    h('section', { class: 'how-part', 'aria-labelledby': 'how-need' }, h('div', { class: 'how-part-head' }, h('h2', { id: 'how-need' }, 'What you need'), h('p', null, 'Three accounts of yours. You pay each one for what you use.')), h('ul', { class: 'how-needs' }, needs())),
    // Whoever read to the end goes on from there.
    h('div', { class: 'actions how-end' }, button(onLabel(), goOn, { tone: 'primary' }))
  );
}
