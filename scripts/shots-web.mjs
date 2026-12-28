// Screenshots of the web version of the dashboard (docs/web.md) in its main states, for design review.
//
//   node scripts/shots-web.mjs <output folder> [--only arrived,films] [--width 1440,390] [--theme dark] [--seeded <folder>] [--panel <folder>]
//
// The page is the real one and so is what it shows: the panel of this folder runs on a throwaway data folder of a
// business that does not exist (scripts/seed.mjs), with every service at an address where nobody listens. In front of
// it stands a small stand-in for the web server, which says of the state what the web version says and the panel of
// one's own computer does not: who is signed in, the agents, what waits for them. It answers what the page asks for as
// the web version does, so the buttons work too. The states whose name begins with own- are the panel of one's own
// computer, for what both of them show.
//
// --seeded   folders made before with seed.mjs, one per state and named after it: start, films, filmed, improve. They
//            are copied, never written to. Without it they are made here, which needs ffmpeg and takes some minutes.
// --panel    another copy of OpenAdStudio to run the panel of, with the page of that copy.
//
// One picture per state, width and theme, and console.json with anything the page complained about.

import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as ask } from 'node:http';
import { createServer as createSocket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { KINDS, siteCode, wordsOf } from '../server/conversions.mjs';
import { limitsIn, mostIn } from '../server/currency.mjs';
import { decide } from '../server/decide.mjs';
import { barredFromAds } from '../server/launch.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name, fallback = null) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const listed = (name) => flag(name)?.split(',').map((item) => item.trim()) ?? null;
const OUT = resolve(args[0] && !args[0].startsWith('--') ? args[0] : 'shots/web');
const PANEL = resolve(flag('--panel', ROOT));
const SEEDED = flag('--seeded') ? resolve(flag('--seeded')) : null;
const ONLY = listed('--only');
const WIDTHS = (listed('--width') ?? ['1440', '1024', '390']).map(Number);
const THEMES = listed('--theme') ?? ['light', 'dark'];
const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DEAD = 'http://127.0.0.1:9'; // nothing listens here: no screenshot run ever reaches a real service
const URL_SHOWN = 'https://openadstudio.example.com';

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
mkdirSync(OUT, { recursive: true });
const scratch = mkdtempSync(join(tmpdir(), 'openads-shots-web-'));
const problems = [];

// ---------------------------------------------------------------- browser

class Browser {
  static async launch() {
    // Its own profile, signed in nowhere, and without the keychain: else macOS asks for a password.
    const child = spawn(CHROME, ['--headless=new', '--use-mock-keychain', '--password-store=basic', '--remote-debugging-port=0', `--user-data-dir=${join(scratch, 'chrome')}`, '--no-first-run', '--hide-scrollbars', '--force-color-profile=srgb', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    const address = await new Promise((done, fail) => {
      let text = '';
      child.stderr.on('data', (chunk) => {
        text += chunk;
        const found = text.match(/DevTools listening on (ws:\/\/\S+)/);
        if (found) done(found[1]);
      });
      child.on('exit', () => fail(new Error('Chrome did not start. Set CHROME_BIN to its path.')));
    });
    const browser = new Browser(child, new WebSocket(address));
    await new Promise((done, fail) => {
      browser.socket.addEventListener('open', done);
      browser.socket.addEventListener('error', fail);
    });
    const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
    browser.session = (await browser.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    await Promise.all([browser.send('Page.enable'), browser.send('Runtime.enable'), browser.send('Log.enable')]);
    return browser;
  }

  constructor(child, socket) {
    Object.assign(this, { child, socket, next: 0, waiting: new Map(), label: '' });
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      if (message.id) {
        const { done, fail } = this.waiting.get(message.id) ?? {};
        this.waiting.delete(message.id);
        return message.error ? fail?.(new Error(message.error.message)) : done?.(message.result);
      }
      const note = (kind, text) => problems.push({ state: this.label, kind, text: String(text).slice(0, 400) });
      if (message.method === 'Runtime.exceptionThrown') note('exception', message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
      if (message.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(message.params.type)) note(`console.${message.params.type}`, message.params.args.map((arg) => arg.value ?? arg.description).join(' '));
      if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') note('log', `${message.params.entry.text} ${message.params.entry.url ?? ''}`);
    });
  }

  send(method, params = {}) {
    const id = ++this.next;
    this.socket.send(JSON.stringify({ id, method, params, sessionId: this.session }));
    return new Promise((done, fail) => this.waiting.set(id, { done, fail }));
  }

  async js(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  async until(expression, what, timeout = 10_000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await this.js(`Boolean(${expression})`)) return true;
      await sleep(80);
    }
    problems.push({ state: this.label, kind: 'harness', text: `Timed out waiting for ${what}` });
    return false;
  }

  /** The window: a phone is one below 700 points. */
  async look(width, theme) {
    const phone = width < 700;
    await this.send('Emulation.setDeviceMetricsOverride', { width, height: phone ? 844 : 900, deviceScaleFactor: phone ? 2 : 1, mobile: phone });
    await this.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  }

  /** Home explains itself to whoever is new (web/views/how.js): only at the address that ends in ?new. */
  goesOn() {
    return this.send('Page.addScriptToEvaluateOnNewDocument', { source: "try { location.search === '?new' ? localStorage.removeItem('openads-how') : localStorage.setItem('openads-how', '1'); } catch {}" });
  }

  /** Loads the address from scratch, so nothing chosen in an earlier capture carries over. */
  async go(url) {
    await this.send('Page.navigate', { url: 'about:blank' });
    await this.send('Page.navigate', { url });
    await this.until("document.querySelector('[data-view], .blank, .door')", 'the dashboard to load');
    await this.js('sessionStorage.clear()');
    await sleep(250);
  }

  /** Clicks the first button or link in view whose words start with `text`. */
  async click(text) {
    // A question takes no press before it could be read (web/parts.js wasRead).
    if (await this.js("Boolean(document.querySelector('.ask, .askbar, .yes-ask'))")) await sleep(1000);
    const found = await this.js(`(() => {
      const el = [...document.querySelectorAll('button, a, summary, label, [role="tab"]')].find((node) => node.offsetParent !== null && node.textContent.trim().replace(/\\s+/g, ' ').startsWith(${JSON.stringify(text)}));
      if (!el) return false;
      el.scrollIntoView({ block: 'center' });
      el.click();
      return true;
    })()`);
    if (!found) problems.push({ state: this.label, kind: 'harness', text: `Nothing to click that starts with "${text}"` });
    await sleep(350);
  }

  /** Types into the first field that matches, as somebody would. */
  async type(selector, text) {
    await this.js(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      el.focus();
      el.value = ${JSON.stringify(text)};
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  }

  /** The whole page, or with `screen` only what is in view when it opens (cut at 7000 points). */
  async shot(name, { screen = false } = {}) {
    // Stills arrive after the page is drawn, and the ones below only when they are scrolled to: all of them are asked for
    // and waited for (two seconds at most), so no capture shows them half way.
    await this.js(`for (const image of document.images) image.loading = 'eager'; Promise.race([
      Promise.all([...document.images].map((image) => image.decode().catch(() => null))),
      new Promise((done) => setTimeout(done, 2000)),
    ]).then(() => true)`);
    const [width, height] = await this.js('[document.documentElement.clientWidth, document.documentElement.scrollHeight]');
    const { data } = await this.send('Page.captureScreenshot', { format: 'png', ...(screen ? {} : { captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: Math.min(height, 7000), scale: 1 } }) });
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
    // What a picture does not always show: a page wider than its window, and words cut at the edge of their box.
    const wide = await this.js('document.documentElement.scrollWidth > document.documentElement.clientWidth');
    if (wide) problems.push({ state: name, kind: 'layout', text: 'The page is wider than its window.' });
    return this.js(`(document.querySelector('main')?.innerText ?? '').split(/\\s+/).filter(Boolean).length`);
  }

  async close() {
    const gone = new Promise((done) => this.child.once('exit', done));
    this.socket.close();
    this.child.kill();
    await Promise.race([gone, sleep(3000)]);
    // Chrome's own updater may outlive it with this pipe in its hands, and would keep the script waiting.
    this.child.stderr.destroy();
  }
}

// ------------------------------------------------------------------- the panel

const freePort = () =>
  new Promise((done, fail) => {
    const look = (port) => {
      const server = createSocket();
      server.once('error', () => (port < 47990 ? look(port + 1) : fail(new Error('No free port.'))));
      server.listen(port, '127.0.0.1', () => server.close(() => done(port)));
    };
    look(47300 + Math.floor(Math.random() * 500));
  });

const SECRETS = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: join(scratch, 'user') };

/** The data folder of one state: a copy of the seeded one, or one seeded here. 'empty' has nothing in it. */
function folderOf(seed) {
  const home = join(scratch, seed);
  mkdirSync(home, { recursive: true });
  if (seed === 'empty') return home;
  if (SEEDED) cpSync(join(SEEDED, seed), home, { recursive: true, preserveTimestamps: true });
  else {
    console.log(`  seeding ${seed}…`);
    execFileSync(process.execPath, [join(ROOT, 'scripts', 'seed.mjs'), home, seed], { env: { ...process.env, HOME: SECRETS.HOME, FAL_KEY: '', UPLOAD_POST_API_KEY: '' }, stdio: 'ignore' });
  }
  return home;
}

/** The panel on one of those folders. It has no engine, no ffmpeg and no service to talk to. */
async function startPanel(seed) {
  const port = await freePort();
  const child = spawn(process.execPath, [join(PANEL, 'bin', 'openadstudio.mjs'), '--no-open'], {
    env: { ...SECRETS, OPENADSTUDIO_HOME: folderOf(seed), OPENADSTUDIO_PORT: String(port), OPENADSTUDIO_UPLOAD_POST_API: DEAD, OPENADSTUDIO_UPLOAD_POST_MCP: `${DEAD}/mcp`, OPENADSTUDIO_FAL_API: DEAD, OPENADSTUDIO_FAL_MCP: `${DEAD}/mcp`, OPENADSTUDIO_POSTERS: 'off', OPENADSTUDIO_BRAND: 'off', OPENADSTUDIO_SITE: 'https://example.com' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const address = await new Promise((done, fail) => {
    child.stdout.on('data', (chunk) => /running at \S/.test(chunk) && done(/running at (\S+)/.exec(chunk)[1]));
    child.on('exit', () => fail(new Error('OpenAdStudio did not start.')));
  });
  // The address it printed lets one browser in: the pages here come through one server, which goes in for them.
  const cookie = (await fetch(address, { redirect: 'manual' })).headers.get('set-cookie')?.split(';')[0] ?? '';
  return { port, cookie, stop: () => child.kill('SIGINT') };
}

// --------------------------------------------------------- the web version's half

const AGENT = { id: 'a1', name: 'Claude Code', since: ago(4000), last: ago(1) };
const HELPER = { seen_at: ago(1), version: '0.1.0', system: 'macOS', ffmpeg: '9.1', whisper: true, chrome: true };
const TITLES = { 'count-results': 'Your site', 'research-business': 'Business', 'research-competitors': 'Competitors', 'research-ads': 'Winning ads', 'plan-creatives': 'Ad plan', 'revise-creatives': 'Change', 'judge-creatives': 'Second opinion', 'review-results': 'Results', 'finish-creatives': 'Finish' };
const waits = (task, words = null, minutes = 0.2) => ({ id: 'r1', task, title: TITLES[task], words, at: ago(minutes) });

// What there is to launch with, as Upload-Post tells it: an account in euros whose pixel hears signups.
const PIXEL = { id: '7000000000000000001', code: 'D0EXAMPLE0PIXEL', name: 'Slotly site', active: true, heard: true, script: '<script>/* the code of the pixel */</script>', events: [{ event: 'CompleteRegistration', look_for: 'ON_WEB_REGISTER' }] };
/** The same pixel before it is on the site. */
const QUIET = { ...PIXEL, active: false, heard: false, events: [] };
/** What a business counts, as the state says it (docs/conversions.md). `counts`: { kind, most, chosen, proposed, installed, checked }. */
const counting = ({ kind = 'signup', most = null, chosen = true, proposed = kind, installed = null, checked = null }) => ({
  ...wordsOf(KINDS[kind]),
  line: KINDS[kind].line,
  audience_name: KINDS[kind].audience_name,
  tried: KINDS[kind].tried,
  chosen,
  proposed,
  most,
  most_now: most ?? 10,
  event: KINDS[kind].event,
  code: siteCode(KINDS[kind]),
  installed,
  checked,
  kinds: Object.entries(KINDS).map(([id, { one, many, line }]) => ({ kind: id, one, many, line })),
});
/** A state of a business that said what it counts, and whose site has a button that says it too. */
function wants(state, counts) {
  if (!counts) return;
  state.conversion = counting(counts);
  if (state.conversion.proposed === 'purchase') state.workspace.business.offer.main_cta = 'Shop now';
}
const people = (id, name, more = {}) => ({ id, name, size: 2400, alike: false, ready: true, ...more });
const optionsOf = ({ accounts = null, pixels = [PIXEL], audiences = [people('81', 'Signed up · Slotly site'), people('82', 'Paid · Slotly site', { size: 310, ready: false })] }) => ({
  options: {
    plan: 'Basic',
    tiktok_allowed: true,
    profiles: [{ username: 'slotly', tiktok: { handle: 'slotly.app', name: 'Slotly', reconnect: false } }],
    accounts: accounts ?? [{ id: '7100000000000000001', name: 'Slotly ads', currency: 'EUR', timezone: 'Etc/GMT-1', default: true, reconnect: false, profiles: ['slotly'] }],
    countries: ['US', 'GB', 'ES'],
    pixels,
    audiences,
    interests: [{ id: '91', name: 'Beauty & Personal Care' }, { id: '92', name: 'Business Services' }],
    problem: null,
  },
});

/** What the panel of one's own computer says once everything is connected: the one that runs here has nothing on it. */
function own(state, now) {
  Object.assign(state.connections, {
    engine: 'claude',
    engines: [{ id: 'claude', name: 'Claude Code', installed: true, version: '3.0.1', logged_in: true, auth: 'Claude subscription', browser: true }],
    upload_post: { connected: true, method: 'oauth', email: 'sam@slotly.example', plan: 'Basic', tiktok_ad_accounts: 1 },
    fal: { connected: true, method: 'oauth', verified: true, status: 'ready', reason: null, account: 'sam@slotly.example', balance: null, checked_at: ago(0) },
  });
  Object.assign(state.creative, { tools: { ok: true, problem: null, version: '9.1', ocr: true }, listener: 'ready', local_voice: null });
  state.panel = { job: null, last: null };
  wants(state, now.counts);
  now.tell?.(state);
  return state;
}

/** What the web version's server says of a state, over what the panel of a computer says. */
function online(state, now) {
  const { creative } = state;
  const { fal = false, agents = [AGENT], helper = HELPER } = now;
  state.cloud = { url: URL_SHOWN, email: 'sam@slotly.example', storage: 'r2', agents, helper: agents.length ? helper : null };
  state.requests = now.requests ?? [];
  Object.assign(state.connections, {
    engine: null,
    engines: [],
    upload_post: { connected: true, method: 'oauth', email: 'sam@slotly.example', plan: 'Basic', tiktok_ad_accounts: 1 },
    fal: fal ? { connected: true, method: 'oauth', verified: true, status: 'ready', reason: null, account: 'sam@slotly.example', balance: null, checked_at: ago(0) } : { connected: false },
  });
  Object.assign(creative, { tools: { ok: false }, local_voice: null, to_finish: [], listener: null });
  state.panel = { job: null, last: null };
  for (const film of Object.values(creative.films ?? {})) film.sketch = true;
  wants(state, now.counts);
  now.tell?.(state);
  return state;
}

/** A run of the agent's, with what it has said until now. */
const agentRun = (task, minutes, lines) => {
  const run = { id: 'run-1', task, title: TITLES[task], engine: 'claude', agent: 'Claude Code', outside: true, browser: false, status: 'running', started_at: ago(minutes) };
  const events = [{ kind: 'notice', text: 'Started by Claude Code.' }, ...lines.map((text) => ({ kind: 'text', text }))];
  return { run, events: events.map((event, at) => ({ ...event, ts: ago(minutes - (minutes / events.length) * at - 0.1) })) };
};
const atWork = (state, { run, events }) => {
  state.active_run = run;
  state.runs = [run, ...state.runs];
  return { run, events };
};

/**
 * The web server as the page knows it, in front of a panel. `now` is what is so at this moment, and what the page asks for
 * changes it as it would there.
 */
async function standIn(panel) {
  const server = { now: {}, port: await freePort() };
  const said = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  const pass = (req, body, { path = req.url, method = req.method } = {}) =>
    new Promise((done, fail) => {
      const headers = { ...req.headers, cookie: panel.cookie, host: `127.0.0.1:${panel.port}`, ...(req.headers.origin ? { origin: `http://127.0.0.1:${panel.port}` } : {}) };
      if (method === 'GET') delete headers['content-length'];
      const out = ask({ port: panel.port, host: '127.0.0.1', path, method, headers }, (answer) => {
        const parts = [];
        answer.on('data', (part) => parts.push(part)).on('end', () => done({ status: answer.statusCode, headers: answer.headers, body: Buffer.concat(parts) }));
      });
      out.on('error', fail);
      out.end(body);
    });
  /** What the page is told of everything: the panel's own words, with the web version's over them. */
  const stateNow = async (req) => (server.now.local ? own : online)(JSON.parse((await pass(req, null, { path: '/api/state', method: 'GET' })).body), server.now);
  // What is read again at a service, which the panel cannot do here: it answers with what there is.
  const READ_AGAIN = {
    'POST /api/launch/refresh': (state) => ({ launch: state.launch }),
    'POST /api/results/read': (state) => ({ results: state.results }),
    'POST /api/connections/fal/check': (state) => state.connections,
  };
  const http = createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    const body = Buffer.concat(parts);
    const { pathname } = new URL(req.url, 'http://here');
    const { now } = server;
    const route = `${req.method} ${pathname}`;
    if (route === 'POST /auth/sign-out' || route === 'POST /auth/sign-out-everywhere') {
      now.signedOut = true;
      return said(res, 200, { ok: true });
    }
    if (now.signedOut && pathname.startsWith('/api/')) return said(res, 401, { error: 'Sign in again.', signed_out: true });
    if (route === 'POST /api/runs') {
      const { task, message, wishes } = JSON.parse(body);
      if (TITLES[task] && !now.local) {
        now.requests = [waits(task, message ?? wishes ?? null)];
        return said(res, 202, { request: now.requests[0] });
      }
    }
    if (req.method === 'DELETE' && pathname.startsWith('/api/requests/')) {
      now.requests = [];
      return said(res, 200, { ok: true });
    }
    if (req.method === 'DELETE' && pathname.startsWith('/oauth/agents/')) {
      now.agents = (now.agents ?? [AGENT]).filter((agent) => agent.id !== pathname.split('/').at(-1));
      return said(res, 200, { agents: now.agents });
    }
    if (pathname === '/api/runs/run-1' && now.run) return said(res, 200, { run: now.run.run, events: now.run.events.slice(Number(new URL(req.url, 'http://here').searchParams.get('after')) || 0) });
    if (READ_AGAIN[route]) return said(res, 200, READ_AGAIN[route](await stateNow(req)));
    if (route === 'GET /api/launch/options') return said(res, 200, optionsOf(now));
    if (route === 'PUT /api/conversion') {
      const wish = JSON.parse(body);
      // Another thing to count has no code on the site yet; another amount for the same one changes nothing of that.
      now.counts = { ...now.counts, ...wish, chosen: true, ...(wish.kind && wish.kind !== now.counts?.kind ? { installed: null, checked: null } : {}) };
      return said(res, 200, { conversion: counting(now.counts) });
    }
    if (route === 'POST /api/conversion/installed') {
      now.counts = { ...now.counts, installed: { ...JSON.parse(body), at: ago(0) } };
      return said(res, 200, { conversion: counting(now.counts) });
    }
    if (route === 'POST /api/conversion/check') {
      now.counts = { ...now.counts, checked: { at: ago(0), pixel_id: PIXEL.id, active: true, heard: Boolean(now.hears), browser: 0, server: 0, from_ads: 0 } };
      return said(res, 200, { conversion: counting(now.counts) });
    }
    if (route === 'POST /api/requests') {
      now.requests = [waits(JSON.parse(body).task)];
      return said(res, 202, { request: now.requests[0] });
    }
    if (route === 'GET /api/state') return said(res, 200, await stateNow(req));
    const answer = await pass(req, body);
    res.writeHead(answer.status, answer.headers).end(answer.body);
  });
  await new Promise((done) => http.listen(server.port, '127.0.0.1', done));
  server.stop = () => {
    http.close();
    http.closeAllConnections();
  };
  return server;
}

// ------------------------------------------------------------------ the states

const scenes = (state) => state.creative.plan.hooks;

/** The first scene is filmed and nobody has finished it: its film came from fal and there is no video of it. */
const filmedFirst = (state) => {
  const [first] = scenes(state);
  Object.assign(state.creative.films[first.id], { filmed: true });
  state.creative.to_finish = [first.id];
  delete state.creative.estimate.adds[first.id];
};

const question = (state) => {
  const [first] = scenes(state);
  state.asks = [
    { id: 'q1', by: 'Claude Code', what: 'film', hooks: [first.id], title: `Film “${first.name}”`, line: `It opens with “${first.lines[0].say}”\nAbout $2.40, on your own fal account.`, about: 2.4, note: null, amount: 3.1, currency: 'USD', yes: 'Yes, spend up to $3.10', asked_at: ago(1), expires_at: ago(-29) },
  ];
};

/**
 * Every state: its data (a seed), the page it opens on, what is so in it (`now`, read afresh for each picture) and what
 * is done before the picture. The nine of the plan first, then the pages around them.
 */
const STATES = {
  new: { seed: 'empty', fresh: true, now: () => ({ agents: [] }) },
  'new-agent': { seed: 'empty', fresh: true, now: () => ({ helper: null }) },
  'own-new': { seed: 'empty', fresh: true, now: () => ({ local: true }) },
  how: { seed: 'films', view: 'how', now: () => ({ fal: true }) },
  arrived: { seed: 'empty', now: () => ({ agents: [] }) },
  'arrived-codex': { seed: 'empty', now: () => ({ agents: [] }), do: (browser) => browser.click('Codex') },
  linked: { seed: 'empty', now: () => ({ agents: [] }), do: (browser, server) => ((server.now.agents = [{ ...AGENT, since: ago(0), last: ago(0) }]), (server.now.helper = null), browser.until("document.querySelector('[data-key=go-on]')", 'the agent to be seen')) },
  agent: { seed: 'empty', now: () => ({ helper: null }) },
  waiting: { seed: 'start', now: () => ({ requests: [waits('plan-creatives')] }) },
  'waiting-business': { seed: 'empty', now: () => ({ requests: [waits('research-business')] }) },
  'waiting-none': { seed: 'films', view: 'create', now: () => ({ agents: [], requests: [waits('revise-creatives', 'Make the first line shorter.')] }) },
  working: { seed: 'start', now: () => ({ run: agentRun('plan-creatives', 3, ['Reading what sells for others like you.', 'Writing three scenes.', 'Drawing the sketches: 2 of 3.']), tell(state) { atWork(state, this.run); } }) },
  'working-create': { seed: 'films', view: 'create', now: () => ({ run: agentRun('revise-creatives', 2, ['Making the first line shorter.']), tell(state) { atWork(state, this.run); } }) },
  films: { seed: 'films', view: 'create', now: () => ({ fal: true }) },
  'films-home': { seed: 'films', now: () => ({}) },
  'films-nofal': { seed: 'films', view: 'create', now: () => ({}) },
  'films-chat': { seed: 'films', view: 'create', now: () => ({ fal: true, requests: [waits('revise-creatives', 'Put them in a café, and make the first line shorter.')] }) },
  question: { seed: 'films', view: 'yes', now: () => ({ fal: true, tell: question }) },
  'question-bar': { seed: 'films', view: 'create', now: () => ({ fal: true, tell: question }) },
  'question-none': { seed: 'films', view: 'yes', now: () => ({ fal: true }) },
  filming: {
    seed: 'films',
    view: 'create',
    now: () => ({
      fal: true,
      tell(state) {
        const run = { id: 'run-1', task: 'make-creatives', title: 'Videos', engine: 'openads', status: 'running', started_at: ago(1.5) };
        this.run = { run, events: [{ kind: 'text', text: 'Filming “The quiet phone”.', ts: ago(1) }] };
        atWork(state, this.run);
        state.creative.production = { status: 'running', hooks: [scenes(state)[0].id], approved_usd: 3.1, estimate_usd: 2.4, spent_usd: 0 };
      },
    }),
  },
  finish: { seed: 'films', view: 'create', now: () => ({ fal: true, tell: filmedFirst }) },
  'finish-home': { seed: 'films', now: () => ({ fal: true, tell: filmedFirst }) },
  'finish-lacks': { seed: 'films', view: 'create', now: () => ({ fal: true, helper: { ...HELPER, ffmpeg: null, whisper: false }, tell: filmedFirst }) },
  'finish-failed': {
    seed: 'films',
    view: 'create',
    now: () => ({
      fal: true,
      run: agentRun('finish-creatives', 40, ['Bringing the film to your computer.']),
      tell(state) {
        filmedFirst(state);
        Object.assign(this.run.run, { status: 'failed', error: 'Your agent stopped answering.', finished_at: ago(5), duration_ms: 35 * 60_000 });
        state.runs = [this.run.run, ...state.runs];
      },
    }),
  },
  finishing: { seed: 'films', view: 'create', now: () => ({ fal: true, run: agentRun('finish-creatives', 1, ['Bringing the film to your computer.', 'Drawing the captions.']), tell(state) { filmedFirst(state); atWork(state, this.run); } }) },
  'at-fal': { seed: 'films', view: 'create', now: () => ({ fal: true, tell(state) { Object.assign(state.creative.films[scenes(state)[0].id], { held: true }); } }) },
  undrawn: { seed: 'films', view: 'create', now: () => ({ fal: true, tell(state) { for (const film of Object.values(state.creative.films)) film.sketch = false; state.creative.drafts = {}; } }) },
  opinion: { seed: 'filmed', view: 'create', now: () => ({ fal: true }) },
  running: { seed: 'improve', view: 'improve', now: () => ({ fal: true }) },
  'running-launch': { seed: 'improve', view: 'launch', now: () => ({ fal: true }) },
  'running-home': { seed: 'improve', now: () => ({ fal: true }) },
  'running-review': { seed: 'improve', view: 'improve', now: () => ({ fal: true, requests: [waits('review-results')] }) },
  // A business that counts signups, before its launch and after it: as it was before there was anything else to count.
  form: { seed: 'filmed', view: 'launch', now: () => ({ fal: true }) },
  'form-home': { seed: 'filmed', now: () => ({ fal: true }) },
  'own-form': { seed: 'filmed', view: 'launch', now: () => ({ local: true }) },
  'own-opinion': { seed: 'filmed', view: 'create', now: () => ({ local: true }) },
  'own-running': { seed: 'improve', view: 'improve', now: () => ({ local: true }) },
  'own-running-launch': { seed: 'improve', view: 'launch', now: () => ({ local: true }) },
  'own-running-home': { seed: 'improve', now: () => ({ local: true }) },
  'signed-out': {
    seed: 'films',
    view: 'create',
    now: () => ({ fal: true }),
    async do(browser, server) {
      await browser.type('.chat-input', 'Shorter, and put them in a café.');
      server.now.signedOut = true;
      await browser.click('Send');
    },
  },
  connections: { seed: 'films', view: 'connections', now: () => ({}) },
  'connections-lacks': { seed: 'films', view: 'connections', now: () => ({ fal: true, helper: { ...HELPER, system: 'Windows', ffmpeg: null, whisper: false, chrome: false } }) },
  'connections-intel': { seed: 'films', view: 'connections', now: () => ({ fal: true, helper: { ...HELPER, system: 'macOS on Intel', ffmpeg: null, whisper: false } }) },
  'connections-none': { seed: 'films', view: 'connections', now: () => ({ agents: [] }) },
  business: { seed: 'films', view: 'business', now: () => ({}) },
  competitors: { seed: 'films', view: 'competitors', now: () => ({}) },
  ads: { seed: 'films', view: 'ads', now: () => ({}) },
};

// A shop: what it wants, its code, TikTok hearing it, the budget, and what its ads sold. Each in the web version and here.
const SHOP = { kind: 'purchase', most: 25 };
const ON_SITE = { where: 'src/checkout/done.tsx', how: 'code', server: false, at: ago(200) };
/** The call on each ad of the seeded test once its numbers are others, as the server makes it, with what one is worth at most. */
function decided(state, most = 25) {
  const by = (key) => Object.fromEntries(Object.entries(state.launch.ads).map(([hook, now]) => [hook, now[key]]));
  state.results.decision = decide(state.results.results.rows, { standing: by('standing'), ahead: by('ahead'), daily: by('daily'), ends: by('ends_at'), most });
}
/** What the ads of the seeded test brought, with what TikTok says it was worth when it is money: `each` euros one. None with nothing. */
const sells = (each, kind = 'purchase', most = 25) => (state) => {
  const { results } = state.results;
  const { money } = KINDS[kind];
  const worth = (value, spend) => (money ? { value, returned: value && spend ? Math.round((value * 100) / spend) / 100 : null } : {});
  state.launch.counts = wordsOf(KINDS[kind]);
  for (const row of results.rows) {
    if (row.signups === null) continue;
    if (!each) Object.assign(row, { signups: 0, signups_tiktok: 0, cost_per_signup: null });
    Object.assign(row, worth(Math.round(row.signups * each * 100) / 100, row.spend));
  }
  const sum = (key) => Math.round(results.rows.reduce((all, row) => all + (row[key] ?? 0), 0) * 100) / 100;
  Object.assign(results.totals, { signups: sum('signups'), cost_per_signup: each ? results.totals.cost_per_signup : null, ...worth(sum('value'), results.totals.spend) });
  decided(state, most);
};
const DEAR = { ...SHOP, most: 3 };
/** Nothing else to do: what costs too much is off, and no video waits. */
const dear = (state) => {
  sells(4.5, 'purchase', DEAR.most)(state);
  for (const hook of state.results.decision.off) state.launch.ads[hook].standing = 'off';
  state.launch.waiting = [];
  decided(state, DEAR.most);
};
/** The same ads, launched for clicks: TikTok counts none of what they sell, and the owner types it. */
const byHand = (state) => {
  const { results } = state.results;
  const nobody = { signups: null, cost_per_signup: null, value: null, returned: null };
  state.launch.counts = wordsOf(KINDS.purchase);
  results.rows = results.rows.map(({ signups_tiktok: _, signups_by: __, ...row }) => ({ ...row, ...nobody }));
  Object.assign(results.totals, nobody);
  decided(state);
};
const shop = (view, now) => ({
  [`shop-${view}`]: { seed: 'filmed', view: 'launch', now: () => ({ fal: true, pixels: [QUIET], audiences: [], ...now }) },
  [`own-shop-${view}`]: { seed: 'filmed', view: 'launch', now: () => ({ local: true, pixels: [QUIET], audiences: [], ...now }) },
});
Object.assign(STATES, {
  ...shop('ask', { counts: { chosen: false, proposed: 'purchase' } }),
  ...shop('code', { counts: SHOP }),
  ...shop('wait', { counts: { ...SHOP, installed: ON_SITE }, pixels: [{ ...QUIET, active: true, events: [{ event: 'ViewContent', look_for: 'ON_WEB_DETAIL' }] }] }),
  ...shop('form', { counts: { ...SHOP, installed: ON_SITE, checked: { at: ago(3), pixel_id: PIXEL.id, active: true, heard: true, browser: 1, server: 0, from_ads: 0 } }, pixels: [{ ...PIXEL, events: [{ event: 'Purchase', look_for: 'SHOPPING' }] }], audiences: [people('81', 'Bought · Slotly site'), people('82', 'Signed up · Slotly site')] }),
  'shop-asked': { seed: 'filmed', view: 'launch', now: () => ({ fal: true, pixels: [QUIET], counts: SHOP, requests: [waits('count-results')] }) },
  // The code is there and TikTok hears none: the agent was asked to look.
  'shop-looked': { seed: 'filmed', view: 'launch', now: () => ({ fal: true, pixels: [QUIET], counts: { ...SHOP, installed: ON_SITE }, requests: [waits('count-results')] }) },
  'shop-asked-home': { seed: 'filmed', now: () => ({ fal: true, pixels: [QUIET], counts: SHOP, requests: [waits('count-results')] }) },
  'shop-wait-home': { seed: 'filmed', now: () => ({ fal: true, pixels: [QUIET], counts: { ...SHOP, installed: ON_SITE } }) },
  'shop-clicks': { seed: 'filmed', view: 'launch', now: () => ({ fal: true, pixels: [QUIET], audiences: [], counts: SHOP }), do: (browser) => browser.click('Launch for clicks meanwhile') },
  'own-shop-clicks': { seed: 'filmed', view: 'launch', now: () => ({ local: true, pixels: [QUIET], audiences: [], counts: SHOP }), do: (browser) => browser.click('Launch for clicks meanwhile') },
  'own-shop-nopixel': { seed: 'filmed', view: 'launch', now: () => ({ local: true, pixels: [], audiences: [], counts: SHOP }) },
  // Another thing than the one said before, picked: the amount said for that one does not go for this one.
  'shop-other': { seed: 'filmed', view: 'launch', now: () => ({ fal: true, pixels: [QUIET], audiences: [], counts: SHOP }), do: async (browser) => (await browser.click('Change'), await browser.click('Leads')) },
  'shop-change': { seed: 'filmed', view: 'launch', now: () => ({ fal: true, pixels: [QUIET], audiences: [], counts: SHOP }), do: (browser) => browser.click('Change') },
  'shop-confirm': { seed: 'filmed', view: 'launch', now: () => ({ fal: true, counts: { ...SHOP, installed: ON_SITE }, audiences: [] }), do: (browser) => browser.click('Set up the ads') },
  sold: { seed: 'improve', view: 'improve', now: () => ({ fal: true, counts: SHOP, tell: sells(31.5) }) },
  'sold-none': { seed: 'improve', view: 'improve', now: () => ({ fal: true, counts: SHOP, tell: sells(0) }) },
  'sold-launch': { seed: 'improve', view: 'launch', now: () => ({ fal: true, counts: SHOP, tell: sells(31.5) }) },
  'sold-home': { seed: 'improve', now: () => ({ fal: true, counts: SHOP, tell: sells(31.5) }) },
  'own-sold': { seed: 'improve', view: 'improve', now: () => ({ local: true, counts: SHOP, tell: sells(31.5) }) },
  'own-sold-none': { seed: 'improve', view: 'improve', now: () => ({ local: true, counts: SHOP, tell: sells(0) }) },
  'sold-hand': { seed: 'improve', view: 'improve', now: () => ({ fal: true, counts: SHOP, tell: byHand }) },
  'own-sold-hand': { seed: 'improve', view: 'improve', now: () => ({ local: true, counts: SHOP, tell: byHand }) },
  // The most they would pay for one, changed while the ads run; and said by nobody, when only what counts was.
  'sold-most': { seed: 'improve', view: 'improve', now: () => ({ fal: true, counts: SHOP, tell: sells(0) }), do: (browser) => browser.click('Change') },
  'own-sold-unsaid': { seed: 'improve', view: 'improve', now: () => ({ local: true, counts: { kind: 'purchase', most: null }, tell: sells(0, 'purchase', 10) }) },
  // Their best ad costs more than what they would pay for one.
  'sold-dear': { seed: 'improve', view: 'improve', now: () => ({ fal: true, counts: DEAR, tell: dear }) },
  'own-sold-dear': { seed: 'improve', view: 'improve', now: () => ({ local: true, counts: DEAR, tell: dear }) },
  'sold-dear-home': { seed: 'improve', now: () => ({ fal: true, counts: DEAR, tell: dear }) },
  'shop-unsaid': { seed: 'filmed', view: 'launch', now: () => ({ fal: true, pixels: [QUIET], audiences: [], counts: { kind: 'purchase', most: null } }) },
  subscriptions: { seed: 'improve', view: 'improve', now: () => ({ fal: true, counts: { kind: 'subscription', most: 25 }, tell: sells(12, 'subscription') }) },
  downloads: { seed: 'improve', view: 'improve', now: () => ({ fal: true, counts: { kind: 'download', most: 5 }, tell: sells(1, 'download', 5) }) },
});

// What goes wrong, or is over, and is said where it matters: before a film is paid for, when an agent never came.
/** Their Upload-Post cannot run ads: the free plan, no TikTok account, no ad account. */
const barred = (up) => (state) => Object.assign(state.connections.upload_post, up, { barred: barredFromAds({ ...state.connections.upload_post, ...up })[0] });
const freePlan = barred({ plan: 'Default', tiktok_ad_accounts: 0 });
/** fal may have charged for the first scene, and its film is not here. */
const doubted = (doubt, more = {}) => (state) => Object.assign(state.creative.films[scenes(state)[0].id], { doubt, ...more });
/** No ad of theirs could be read. */
const noAds = (state) => Object.assign(state.workspace, { patterns: null, ads: [], without_ads: 'blocked' });
/** A try to publish that stopped once TikTok had been sent the video, and nobody knows whether it went up. */
const maybePosted = (state) => {
  const [first] = scenes(state);
  state.launch.launch = { id: 'l1', status: 'failed', error: 'TikTok did not answer.', settings: { mode: 'post', profile: 'slotly', hooks: [first.id] }, posts: { [first.id]: { state: 'sent', sent_at: ago(4) } }, creatives: {}, ads: {}, campaign: null, adgroup: null };
  state.runs = [{ id: 'run-2', task: 'launch-ads', title: 'Launch', engine: 'openads', status: 'failed', error: 'TikTok did not answer.', started_at: ago(6), finished_at: ago(3) }, ...state.runs];
};
const WON = { id: '7100000000000000009', name: 'Slotly Korea', currency: 'KRW', timezone: 'Asia/Seoul', default: true, reconnect: false, profiles: ['slotly'], limits: { ...limitsIn('KRW'), most: mostIn('KRW') } };
Object.assign(STATES, {
  'films-barred': { seed: 'films', view: 'create', now: () => ({ fal: true, tell: freePlan }) },
  'connections-barred': { seed: 'films', view: 'connections', now: () => ({ fal: true, tell: freePlan }) },
  'connections-account': { seed: 'films', view: 'connections', now: () => ({ fal: true, tell: barred({ tiktok_accounts: 0, tiktok_ad_accounts: 0 }) }) },
  'question-barred': { seed: 'films', view: 'yes', now: () => ({ fal: true, tell(state) { question(state); freePlan(state); state.asks[0].note = state.connections.upload_post.barred.line; } }) },
  'question-late': { seed: 'films', view: 'yes', now: () => ({ fal: true, tell: (state) => (state.last_ask = { what: 'film', title: `Film “${scenes(state)[0].name}”`, answer: 'gone', late: true, by: 'Claude Code', about: 2.4 }) }) },
  'films-stopped': { seed: 'films', view: 'create', now: () => ({ fal: true, tell: doubted('stopped') }) },
  'films-unheard': { seed: 'films', view: 'create', now: () => ({ fal: true, tell: doubted('asked') }) },
  'at-fal-stopped': { seed: 'films', view: 'create', now: () => ({ fal: true, tell: doubted('stopped', { held: true }) }) },
  'without-ads': { seed: 'start', view: 'create', now: () => ({ tell: noAds }) },
  'without-ads-home': { seed: 'start', now: () => ({ tell: noAds }) },
  // Two minutes after its lines were copied, and no agent.
  'agent-late': { seed: 'empty', now: () => ({ agents: [] }), do: async (browser) => (await browser.click('Copy'), await browser.js('{ const now = Date.now; Date.now = () => now() + 180_000; }'), await browser.click('Codex'), await browser.click('Claude Code')) },
  'posted-maybe': { seed: 'filmed', view: 'launch', now: () => ({ fal: true, tell: maybePosted }) },
  'form-won': { seed: 'filmed', view: 'launch', now: () => ({ fal: true, accounts: [WON] }) },
  // New scenes nobody filmed, beside ads that run: the next ones take their place.
  'running-create': { seed: 'improve', view: 'create', now: () => ({ fal: true }) },
  'sold-dear-other': { seed: 'improve', view: 'improve', now: () => ({ fal: true, counts: { ...SHOP, most: 8 }, tell: sells(31.5, 'purchase', 8) }) },
});

const unknown = (ONLY ?? []).filter((name) => !STATES[name]);
if (unknown.length || !existsSync(CHROME)) {
  console.error(unknown.length ? `There is: ${Object.keys(STATES).join(', ')}` : 'Chrome is not there. Set CHROME_BIN to its path.');
  process.exit(2);
}

const running = new Map();
let browser = null;
try {
  browser = await Browser.launch();
  await browser.goesOn();
  for (const [name, state] of Object.entries(STATES).filter(([name]) => !ONLY || ONLY.includes(name))) {
    if (!running.has(state.seed)) {
      const panel = await startPanel(state.seed);
      running.set(state.seed, { panel, server: await standIn(panel) });
    }
    const { server } = running.get(state.seed);
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const label = `${name}-${width}${theme === 'dark' ? '-dark' : ''}`;
        browser.label = label;
        server.now = state.now();
        await browser.look(width, theme);
        await browser.go(`http://127.0.0.1:${server.port}/${state.fresh ? '?new' : ''}${state.view ? `#${state.view}` : ''}`);
        await state.do?.(browser, server);
        const words = await browser.shot(label);
        console.log(`  ${label}.png  ${words} words`);
      }
    }
  }
} finally {
  await browser?.close();
  for (const { panel, server } of running.values()) {
    server.stop();
    panel.stop();
  }
  // The panel writes its last word as it leaves.
  await sleep(300);
  rmSync(scratch, { recursive: true, force: true });
}
writeFileSync(join(OUT, 'console.json'), `${JSON.stringify(problems, null, 2)}\n`);
console.log(problems.length ? `${problems.length} complaints, in console.json` : 'Nothing complained.');
