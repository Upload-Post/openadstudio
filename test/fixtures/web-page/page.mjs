// The page of the web version as a person uses it: what it says, and what pressing and typing does.
//
// It is the real one, web/app.js with every view, run over the least document it needs. Who answers what it asks for is
// `serve(path, options)`: the stand-in of states.mjs, or the real server that drive.mjs starts. One page a test file,
// because the modules of the page keep what they know in themselves. Nothing of server/ is loaded from here: a test that
// starts the real one has to say where its services are first.

// ---------------------------------------------------------------- a document

const INLINE = new Set(['SPAN', 'STRONG', 'EM', 'CODE', 'I', 'B', 'SMALL']);

class Leaf {
  constructor(text = '') {
    this.data = text;
    this.parentNode = null;
  }
  get textContent() {
    return this.data;
  }
  /** What is read of it: every block on a line of its own. */
  get said() {
    return this.data;
  }
  get isConnected() {
    let top = this;
    while (top.parentNode) top = top.parentNode;
    return top === document.documentElement;
  }
  remove() {
    if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter((one) => one !== this);
    this.parentNode = null;
  }
}

/** Whether an element fits one selector without spaces: `button.their-box[data-key="x"]`. */
function fits(el, selector) {
  const [, tag = '', rest = ''] = /^([a-z][a-z0-9-]*)?(.*)$/i.exec(selector);
  if (tag && el.tagName !== tag.toUpperCase()) return false;
  return [...rest.matchAll(/([.#])([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g)].every(([, kind, name, key, value]) => {
    if (kind === '.') return el.classList.contains(name);
    if (kind === '#') return el.attributes.id === name;
    return key in el.attributes && (value === undefined || el.attributes[key] === value);
  });
}

class Element extends Leaf {
  constructor(tag) {
    super();
    Object.assign(this, { tagName: tag.toUpperCase(), childNodes: [], className: '', attributes: {}, dataset: {}, style: {}, listeners: {}, disabled: false, checked: false, value: '' });
    const names = () => this.className.split(/\s+/).filter(Boolean);
    this.classList = {
      contains: (name) => names().includes(name),
      add: (name) => names().includes(name) || (this.className += ` ${name}`),
      remove: (name) => (this.className = names().filter((one) => one !== name).join(' ')),
      toggle: (name, on = !names().includes(name)) => this.classList[on ? 'add' : 'remove'](name),
    };
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
    else this[name] = value;
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
  addEventListener(name, run) {
    (this.listeners[name] ??= []).push(run);
  }
  removeEventListener() {}
  /** What happens to it, as the browser would tell it. Resolved when whatever it started is done. */
  async fire(name, more = {}) {
    // Long after it was drawn: a question takes no press before somebody could have read it (web/parts.js wasRead).
    const event = { type: name, target: this, currentTarget: this, detail: 1, button: 0, timeStamp: performance.now() + 5000, preventDefault() {}, stopPropagation() {}, ...more };
    for (const run of this.listeners[name] ?? []) await run(event);
    if (name === 'click' && this.tagName === 'BUTTON' && this.attributes.type === 'submit') await this.closest('form')?.fire('submit');
  }
  click() {
    this.fire('click');
  }
  #take(items) {
    return items.map((item) => {
      const one = item instanceof Leaf ? item : new Leaf(String(item));
      one.remove();
      one.parentNode = this;
      return one;
    });
  }
  append(...items) {
    const taken = this.#take(items);
    this.childNodes.push(...taken);
  }
  prepend(...items) {
    const taken = this.#take(items);
    this.childNodes.unshift(...taken);
  }
  replaceChildren(...items) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    this.append(...items);
  }
  after(...items) {
    const mine = this.parentNode;
    const taken = mine.#take(items);
    mine.childNodes.splice(mine.childNodes.indexOf(this) + 1, 0, ...taken);
  }
  replaceWith(...items) {
    this.after(...items);
    this.remove();
  }
  set textContent(text) {
    this.replaceChildren(text);
  }
  get textContent() {
    return this.childNodes.map((child) => child.textContent).join('');
  }
  get said() {
    if ('hidden' in this.attributes) return '';
    const inside = this.childNodes.map((child) => child.said).join('');
    return INLINE.has(this.tagName) ? inside : `\n${inside}\n`;
  }
  get below() {
    return this.childNodes.flatMap((child) => (child instanceof Element ? [child, ...child.below] : []));
  }
  querySelectorAll(selector) {
    return selector.split(',').flatMap((one) => one.trim().split(/\s+/).reduce((from, part) => [...new Set(from.flatMap((el) => el.below.filter((child) => fits(child, part))))], [this]));
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  closest(selector) {
    for (let el = this; el; el = el.parentNode) if (el instanceof Element && fits(el, selector)) return el;
    return null;
  }
  focus() {
    document.activeElement = this;
  }
  scrollIntoView() {}
  setSelectionRange() {}
  play() {
    return Promise.resolve();
  }
  pause() {}
}

// ---------------------------------------------------------------- what no page of it may say

/** What only the panel of one's own computer has. Here a person's own computer is "your computer". */
export const NOT_HERE = [/\bthis (computer|mac|machine)\b/i, /\bAPI keys?\b/i, /\bkeys?\b/i, /\bengines?\b/i, /\bfolders?\b/i, /\brecordings?\b/i, /\bpresenters?\b/i, /\bcasting\b/i, /\bmusic\b/i, /\bfootage\b/i, /node bin|\.openads/i];
/** What a page says when something it was given is missing. */
export const BROKEN = [/\bundefined\b/, /\bnull\b/, /\bNaN\b/, /\[object/, /\bInfinity\b/, /—/, /\bInvalid Date\b/];

// ---------------------------------------------------------------- the page

const tidy = (said) => said.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ');
/** The words of one element, its blocks told apart by a bar. */
export const wordsOf = (el) => tidy(el.said);

/** Whether it is the page that asks for a timer, and not a server that a test runs in this same process. */
const byPage = () => /\/web\/(?:views\/)?\w+\.js/.test(new Error().stack);

/**
 * Opens the page. `token`: the pass its address was given with. `host`: where it is, `127.0.0.1` for one's own computer.
 * `fresh`: whoever opens it is new to all of it, and Home explains itself first (web/views/how.js); else they went on from
 * there already, and stay past it when what the tab keeps is cleared. `hurry`: how many times sooner than it says it looks at the server again and lets go of a notice.
 */
export async function openPage({ serve, token = 'page-token', host = 'openadstudio.example', hurry = 1, fresh = false }) {
  const html = new Element('html');
  const [head, body, meta, root] = ['head', 'body', 'meta', 'div'].map((tag) => new Element(tag));
  meta.setAttribute('name', 'openads-token');
  meta.setAttribute('content', token);
  root.setAttribute('id', 'app');
  head.append(meta);
  body.append(root);
  html.append(head, body);

  const heard = { document: {}, window: {} };
  const listener = (who) => (name, run) => (heard[who][name] ??= []).push(run);
  const past = fresh ? [] : [['openads-how', '1']];
  const kept = new Map(past);
  kept.clear = () => {
    for (const key of [...kept.keys()]) kept.delete(key);
    for (const [key, value] of past) kept.set(key, value);
  };
  const storage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, String(value)), removeItem: (key) => kept.delete(key), clear: () => kept.clear() };
  const page = { root, body, gone: [], copied: null, kept };
  const place = { protocol: 'https:', hostname: host, search: '', hash: '', assign: (to) => page.gone.push(to), reload: () => page.gone.push('reload') };

  const outside = globalThis.fetch;
  let asking = 0;
  const timers = [];
  const later = globalThis.setTimeout;
  const now = {
    Node: Leaf,
    Element,
    CSS: { escape: (text) => text },
    document: { title: '', hidden: false, activeElement: body, body, documentElement: html, createElement: (tag) => new Element(tag), createTextNode: (text) => new Leaf(text), querySelector: (selector) => html.querySelector(selector), querySelectorAll: (selector) => html.querySelectorAll(selector), getElementById: (id) => html.querySelector(`#${id}`), addEventListener: listener('document'), removeEventListener() {} },
    window: { addEventListener: listener('window'), scrollTo() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) },
    location: place,
    history: { replaceState: (_state, _title, to) => (place.hash = to.includes('#') ? to.slice(to.indexOf('#')) : '') },
    localStorage: storage,
    sessionStorage: storage,
    navigator: { platform: 'MacIntel', userAgent: '', clipboard: { writeText: async (text) => void (page.copied = text) } },
    requestAnimationFrame: (run) => run(),
    // What the page asks for by its own address goes to its server; the server of drive.mjs, in this process too, goes on as it was.
    fetch: async (to, options) => {
      if (typeof to !== 'string' || !to.startsWith('/')) return outside(to, options);
      asking += 1;
      try {
        return await serve(to, options);
      } finally {
        asking -= 1;
      }
    },
    // What it puts off until it has drawn itself is part of what it is doing: settle waits for it.
    setTimeout: (run, ms = 0, ...how) => {
      if (!byPage()) return later(run, ms, ...how);
      if (!ms) asking += 1;
      const timer = later(() => {
        if (!ms) asking -= 1;
        run(...how);
      }, ms / hurry);
      timers.push(timer);
      return timer;
    },
  };
  for (const [name, value] of Object.entries(now)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

  // What it does by itself every few seconds is done here when a test says so (look), never behind its back.
  let loads = 0;
  const load = async () => {
    const every = globalThis.setInterval;
    globalThis.setInterval = () => 0;
    await import(`../../../web/app.js?${(loads += 1)}`);
    globalThis.setInterval = every;
  };
  const core = await import('../../../web/core.js');
  /** Lets go of what the page knows, as leaving it does. What the tab keeps stays. */
  const forget = () => {
    const { state } = core;
    Object.assign(state, { data: null, problem: null, why: null, toast: null, viewRun: null, launch: { options: null, loading: false, error: null } });
    for (const key of Object.keys(state.forms)) delete state.forms[key];
    for (const held of [state.busy, state.open, state.runs]) held.clear();
    for (const child of body.childNodes.filter((one) => one !== root)) child.remove();
    Object.assign(page, { gone: [], copied: null });
    globalThis.document.activeElement = body;
  };
  await load();

  /** Until nothing it asked for is on its way and nothing it does is half done. */
  const settle = async (ms = 20_000) => {
    const end = Date.now() + ms;
    for (let still = 0; still < 3; still = asking || core.state.busy.size ? 0 : still + 1) {
      if (Date.now() > end) throw new Error(`The page never stopped: ${[...core.state.busy].join(', ')}`);
      await new Promise((done) => setImmediate(done));
    }
  };
  const pressables = (within = body) => within.querySelectorAll('button, a, summary');

  Object.assign(page, {
    core,
    state: core.state,
    settle,
    pressables,
    one: (selector) => root.querySelector(selector),
    all: (selector) => root.querySelectorAll(selector),
    /** Everything there is to read, a video that was opened over the page too. */
    words: (selector = null) => (selector ? page.all(selector).map(wordsOf).join(' | ') : wordsOf(body)),
    /** What is read out or shown on hover, besides the words. */
    labels: () => html.below.flatMap((el) => ['aria-label', 'title', 'placeholder', 'alt'].map((name) => el.attributes[name])).filter((text) => typeof text === 'string' && text),
    /** The button or link whose words, or label, start with `label`. Null when there is none. */
    find: (label, within = body) => pressables(within).find((el) => wordsOf(el).startsWith(label) || el.attributes['aria-label']?.startsWith(label)) ?? null,
    async press(label, within = body) {
      const el = typeof label === 'string' ? page.find(label, within) : label;
      if (!el) throw new Error(`Nothing to press that says “${label}”. The page says: ${page.words()}`);
      if (el.disabled) throw new Error(`“${wordsOf(el)}” cannot be pressed.`);
      await el.fire('click');
      await settle();
    },
    /** Writes in a field, as typing does. */
    async type(selector, text) {
      const el = page.one(selector);
      if (!el) throw new Error(`No field ${selector}. The page says: ${page.words()}`);
      el.value = text;
      await el.fire('input');
      await settle();
    },
    async go(view) {
      place.hash = `#${view}`;
      for (const run of heard.window.hashchange ?? []) run();
      await settle();
    },
    /** Its window is uncovered (`visibilitychange`), or gets the `focus`, after being behind others. */
    async comeBack(how = 'focus') {
      for (const run of [...(heard.window[how] ?? []), ...(heard.document[how] ?? [])]) run();
      await settle();
    },
    /** Loads it again in the same tab, on the page of `view` or at `search`, as when a sign-in sends back here. */
    async reload(view = null, { search = '' } = {}) {
      // A page that is loaded brings its pass with it. This one reads it only once, so it asks for the new one before it lets go of who is signed in.
      await core.refresh().catch(() => {});
      forget();
      place.search = search;
      if (view !== null) place.hash = view && `#${view}`;
      else if (search) place.hash = '';
      core.state.view = core.viewOf(place.hash.slice(1));
      await load();
      await settle();
    },
    /** The same without starting it again, for whoever looks at hundreds of pages. */
    async show(view) {
      forget();
      place.hash = `#${view}`;
      core.state.view = core.viewOf(view);
      await core.refresh();
      core.render();
      await settle();
    },
    /** What it does by itself every few seconds: asks how things stand. A run at work it follows on its own. */
    async look() {
      await core.lookAgain({ now: true });
      await settle();
    },
    /** Waits until `there()` is so, looking at the server as the page does. */
    async until(there, what, ms = 30_000) {
      for (const end = Date.now() + ms; !there(); await new Promise((done) => later(done, 40))) {
        if (Date.now() > end) throw new Error(`It never came: ${what}. The page says: ${page.words()}`);
        await page.look();
      }
    },
    close() {
      for (const timer of timers) clearTimeout(timer);
    },
  });
  await settle();
  return page;
}
