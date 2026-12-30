// Screenshots of the dashboard in its main states, for design review.
//
//   node scripts/shots.mjs <output folder> [--workspace <folder>] [--runs <folder>] [--posters <folder>] [--only first|mid|full|create|films|launch]
//
// Starts OpenAdStudio against a throwaway data folder (never the real one), drives a
// headless Chrome over its debugging protocol (no dependency needed) and saves
// one PNG per state, plus console.json with anything the page complained about.
// The "full" states need research to show: by default a copy of your own
// workspace of the real data folder. The run in progress is played by scripts/fake-claude.mjs.
// Ad stills are never fetched from here: the ones already in the cache folder
// (by default the one your own OpenAdStudio filled) are shown, the rest are left out.

import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { dataFolder } from '../server/config.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const OUT = resolve(args[0] && !args[0].startsWith('--') ? args[0] : 'shots/latest');
const WORKSPACE = resolve(flag('--workspace', join(dataFolder(), 'workspaces', 'default')));
const RUNS = resolve(flag('--runs', join(dataFolder(), 'runs')));
const POSTERS = resolve(flag('--posters', join(dataFolder(), 'cache', 'posters')));
const ONLY = flag('--only', null);
const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DEAD = 'http://127.0.0.1:9'; // nothing listens here: no screenshot run ever reaches a real service

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
mkdirSync(OUT, { recursive: true });
const scratch = mkdtempSync(join(tmpdir(), 'openads-shots-'));
const problems = [];
const counts = {};

// ---------------------------------------------------------------- browser

class Browser {
  static async launch() {
    const child = spawn(CHROME, ['--headless=new', '--use-mock-keychain', '--remote-debugging-port=0', `--user-data-dir=${join(scratch, 'chrome')}`, '--no-first-run', '--hide-scrollbars', '--force-color-profile=srgb', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    const address = await new Promise((done, fail) => {
      let text = '';
      child.stderr.on('data', (chunk) => {
        text += chunk;
        const found = text.match(/DevTools listening on (ws:\/\/\S+)/);
        if (found) done(found[1]);
      });
      child.on('exit', () => fail(new Error('Chrome did not start. Set CHROME_BIN to its path.')));
    });
    const socket = new WebSocket(address);
    await new Promise((done, fail) => {
      socket.addEventListener('open', done);
      socket.addEventListener('error', fail);
    });
    return new Browser(child, socket);
  }

  constructor(child, socket) {
    this.child = child;
    this.socket = socket;
    this.next = 0;
    this.waiting = new Map();
    this.label = '';
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      if (message.id && this.waiting.has(message.id)) {
        const { done, fail } = this.waiting.get(message.id);
        this.waiting.delete(message.id);
        return message.error ? fail(new Error(message.error.message)) : done(message.result);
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

  async open() {
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank' });
    this.session = (await this.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    await Promise.all([this.send('Page.enable'), this.send('Runtime.enable'), this.send('Log.enable')]);
    await this.scheme('light');
  }

  /** What the page is told the system prefers. The dashboard follows it until a theme is chosen by hand. */
  scheme(value) {
    return this.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
  }

  async js(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  async until(expression, what, timeout = 15_000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await this.js(`Boolean(${expression})`)) return true;
      await sleep(120);
    }
    problems.push({ state: this.label, kind: 'harness', text: `Timed out waiting for ${what}` });
    return false;
  }

  /**
   * Has every page loaded from here on told something else by the server than what is on disk, for what cannot be put
   * there (a make at work): `code` is a function of what /api/state answered. Null goes back to the truth.
   */
  async pretend(code) {
    if (this.pretending) await this.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.pretending });
    this.pretending = null;
    if (!code) return;
    const source = `(() => {
      const ask = window.fetch.bind(window);
      const told = ${code};
      window.fetch = async (url, init) => {
        if (/\\/api\\/runs\\/pretend/.test(String(url))) return new Response(JSON.stringify({ run: window.pretendRun, events: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
        const answer = await ask(url, init);
        if (!/\\/api\\/state/.test(String(url)) || !answer.ok) return answer;
        const data = await answer.json();
        told(data);
        window.pretendRun = data.active_run;
        return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
      };
    })()`;
    this.pretending = (await this.send('Page.addScriptToEvaluateOnNewDocument', { source })).identifier;
  }

  size(width, height, mobile = false) {
    return this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  }

  /** Loads the address from scratch, so nothing chosen in an earlier capture carries over. */
  async go(url) {
    // A panel gives its page to the browser that opened the address it printed.
    for (const door of doors.splice(0)) {
      await this.send('Page.navigate', { url: door });
      await this.until("document.querySelector('[data-view], .shell')", 'the dashboard to let this browser in');
    }
    await this.send('Page.navigate', { url: 'about:blank' });
    await this.send('Page.navigate', { url });
    await this.until("document.querySelector('[data-view], .shell')", 'the dashboard to load');
    await sleep(350);
  }

  /** Moves to another view inside the page already loaded, the way a click in the rail does. */
  async hop(view) {
    await this.js(`location.hash = ${JSON.stringify(`#${view}`)}`);
    await sleep(350);
  }

  /** Scrolls so the element matching the selector sits near the top. */
  async to(selector) {
    const found = await this.js(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      window.scrollBy(0, el.getBoundingClientRect().top - 84);
      return true;
    })()`);
    if (!found) problems.push({ state: this.label, kind: 'harness', text: `Nothing matches ${selector}` });
    await sleep(250);
  }

  /** Clicks the first button, link or summary whose text starts with `text`. `within` narrows where to look. */
  async click(text, within = 'button, a, summary, label, [role="tab"]') {
    // A question takes no press before it could be read (web/parts.js wasRead).
    if (await this.js("Boolean(document.querySelector('.ask, .askbar'))")) await sleep(1000);
    const found = await this.js(`(() => {
      const el = [...document.querySelectorAll(${JSON.stringify(within)})].find((node) => node.offsetParent !== null && node.textContent.trim().replace(/\\s+/g, ' ').startsWith(${JSON.stringify(text)}));
      if (!el) return false;
      el.scrollIntoView({ block: 'center' });
      el.click();
      return true;
    })()`);
    if (!found) problems.push({ state: this.label, kind: 'harness', text: `Nothing to click that starts with "${text}"` });
    await sleep(300);
    return found;
  }

  /** Opens a tab of the page by the start of its name. Several names can be given: a tab is called by what it holds. */
  async tab(...names) {
    const name = await this.js(`(() => {
      const tabs = [...document.querySelectorAll('[role="tab"]')].map((node) => node.textContent.trim());
      return ${JSON.stringify(names)}.find((name) => tabs.some((tab) => tab.startsWith(name))) ?? null;
    })()`);
    return this.click(name ?? names[0], '[role="tab"]');
  }

  /** Scrolls so the first element containing `text` sits near the top. */
  async show(text, selector = 'h1, h2, h3, h4, .section-title, .card-title, [data-section]') {
    const found = await this.js(`(() => {
      const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.textContent.trim().startsWith(${JSON.stringify(text)}));
      if (!el) return false;
      const scroller = [document.scrollingElement, ...document.querySelectorAll('main, [data-scroll]')].find((node) => node && node.scrollHeight > node.clientHeight + 4) ?? document.scrollingElement;
      scroller.scrollTop += el.getBoundingClientRect().top - 84;
      return true;
    })()`);
    if (!found) problems.push({ state: this.label, kind: 'harness', text: `Nothing to scroll to that starts with "${text}"` });
    await sleep(250);
  }

  /** A capture of what is on screen, or with `whole` of the entire page (cut at 7000 px). */
  async shot(name, { whole = false } = {}) {
    this.label = name;
    // Stills arrive after the page is drawn: wait for them (two seconds at most) so no capture shows them half way.
    await this.js(`Promise.race([
      Promise.all([...document.images].filter((image) => !image.complete).map((image) => new Promise((done) => { image.onload = image.onerror = done; }))),
      new Promise((done) => setTimeout(done, 2000)),
    ]).then(() => true)`);
    let options = { format: 'png' };
    if (whole) {
      const [width, height] = await this.js('[document.documentElement.clientWidth, document.documentElement.scrollHeight]');
      options = { ...options, captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: Math.min(height, 7000), scale: 1 } };
    }
    const { data } = await this.send('Page.captureScreenshot', options);
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
    // How much there is to read on the page: the words in view outside the rail. A page is judged on this too.
    const words = await this.js(`(document.querySelector('main')?.innerText ?? '').split(/\\s+/).filter(Boolean).length`);
    counts[name] = words;
    console.log(`  ${name}.png  ${words} words`);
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

// ------------------------------------------------------------------ server

/** A data folder for one scenario. `full` gets research, runs and connections that look real but reach nothing. */
function makeHome(name, full) {
  const home = join(scratch, name);
  mkdirSync(join(home, 'workspaces'), { recursive: true });
  if (!full) return home;
  // Times kept, so the copied footage is not read again and the finished videos count as made from the start.
  cpSync(WORKSPACE, join(home, 'workspaces', 'default'), { recursive: true, preserveTimestamps: true });
  if (existsSync(RUNS)) cpSync(RUNS, join(home, 'runs'), { recursive: true, preserveTimestamps: true });
  if (existsSync(POSTERS)) cpSync(POSTERS, join(home, 'cache', 'posters'), { recursive: true, preserveTimestamps: true });
  return connected(home);
}

/** The same folder with fal and Upload-Post connected: sign-ins that look real and reach nothing. */
function connected(home) {
  const later = new Date(Date.now() + 86_400_000).toISOString(); // "checked a moment ago" for as long as the screenshots take
  const far = Date.now() + 86_400_000;
  writeFileSync(
    join(home, 'secrets.json'),
    JSON.stringify({
      upload_post_oauth: JSON.stringify({ access_token: 'demo', refresh_token: 'demo', expires_at: far, client_id: 'demo', token: `${DEAD}/token`, revocation: null }),
      fal_oauth: JSON.stringify({ access_token: 'demo', refresh_token: 'demo', expires_at: far, client_id: 'demo', token: `${DEAD}/token`, revocation: null }),
    })
  );
  writeFileSync(
    join(home, 'settings.json'),
    JSON.stringify({
      upload_post: { email: 'ana@northwind.studio', plan: 'Advanced', tiktok_ad_accounts: 2, checked_at: later },
      fal: { verified: true, status: 'ready', reason: null, account: 'ana@northwind.studio', balance: null, currency: null, billing_url: 'https://fal.ai/dashboard/billing', checked_at: later },
    })
  );
  return home;
}

/** Where a program of this computer is, or null. The server under test gets a bare PATH, so the video tools are handed over by address. */
function which(name) {
  try {
    return execFileSync('/usr/bin/which', [name], { encoding: 'utf8' }).trim() || null;
  } catch {
    return null;
  }
}

/**
 * A stand-in for Upload-Post's MCP server, for the Launch and Improve pages: one profile with a
 * TikTok account, one ad account (or none), and ads that answer the way TikTok's do. Nothing real is reached.
 */
function standInUploadPost({ adAccount = true } = {}) {
  const made = { ads: [], live: false };
  const refuse = (status, message) => Object.assign(new Error(message), { status });
  const numbers = [
    [31.42, 6120, 118, 2815, 1040, 298],
    [29.87, 5890, 71, 2180, 820, 231],
    [30.95, 6034, 96, 2590, 955, 262],
    [28.11, 5512, 64, 1990, 760, 204],
  ];
  const ads = {
    accounts: () => {
      if (!adAccount) throw refuse(404, 'No TikTok ad account connected.');
      return { accounts: [{ advertiser_id: '7412000000000000001', name: 'Northwind Ads', currency: 'EUR', default: true, reauth_required: false, profiles: ['northwind'] }], count: 1 };
    },
    identities: () => ({ identities: [{ identity_id: 'idt-1', identity_type: 'TT_USER', display_name: 'northwind.studio' }] }),
    spark_posts: () => ({ posts: [] }),
    locations: () => ({ goal: 'traffic', countries: ['US', 'GB', 'CA', 'AU', 'ES', 'MX', 'FR', 'DE', 'IT'].map((country) => ({ country })) }),
    campaigns: () => ({ campaigns: [] }),
    adgroups: () => ({ adgroups: [] }),
    ads: () => ({ ads: made.ads.map((ad, index) => ({ ...ad, secondary_status: !made.live ? 'AD_STATUS_CAMPAIGN_DISABLE' : index === 3 ? 'AD_STATUS_AUDIT' : 'AD_STATUS_DELIVERY_OK', operation_status: 'ENABLE' })) }),
    insights: ({ params }) => ({
      currency: 'EUR',
      totals: {},
      rows: String(params.ids).split(',').map((id, index) => {
        const [spend, impressions, clicks, twos, sixes, done] = numbers[index % numbers.length];
        return { dimensions: { ad_id: id }, metrics: { spend, impressions, clicks, video_watched_2s: twos, video_watched_6s: sixes, video_views_p100: done } };
      }),
    }),
    connect: () => ({ authorize_url: 'https://business-api.tiktok.com/portal/auth?app_id=demo', expires_in: 600 }),
    create_campaign: () => ({ campaign_id: '1800000000000001' }),
    create_adgroup: () => ({ adgroup_id: '1800000000000002' }),
    create_ad: ({ params }) => {
      made.ads.push({ ad_id: `18000000000001${made.ads.length}`, ad_name: params.name });
      return { ad_id: made.ads.at(-1).ad_id };
    },
    resume_ad: () => ({}),
    resume_adgroup: () => ({}),
    resume_campaign: () => {
      made.live = true;
      return {};
    },
    pause_campaign: () => {
      made.live = false;
      return {};
    },
  };
  const tools = {
    get_account_info: () => ({ plan: 'Advanced' }),
    list_users: () => ({ profiles: [{ username: 'northwind', social_accounts: { tiktok: { handle: 'northwind.studio', display_name: 'Northwind Studio', reauth_required: false } } }] }),
    tiktok_ads_read: (args) => ads[args.action](args),
    manage_tiktok_ads: (args) => ads[args.action](args),
  };
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST') return res.writeHead(204).end();
    let body = '';
    for await (const chunk of req) body += chunk;
    const message = JSON.parse(body || '{}');
    const reply = (result, headers = {}) => res.writeHead(200, { 'content-type': 'application/json', ...headers }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
    if (message.method === 'initialize') return reply({ protocolVersion: '2025-06-18' }, { 'mcp-session-id': 'demo' });
    if (message.method !== 'tools/call') return res.writeHead(202).end();
    try {
      reply({ structuredContent: { result: { success: true, ...tools[message.params.name](message.params.arguments ?? {}) } } });
    } catch (error) {
      reply({ isError: true, content: [{ type: 'text', text: `Upload-Post API failed (${error.status ?? 500}): ${JSON.stringify({ success: false, message: error.message })}` }] });
    }
  });
  return new Promise((done) =>
    server.listen(0, '127.0.0.1', () =>
      done({
        url: `http://127.0.0.1:${server.address().port}/mcp`,
        close: () => {
          server.close();
          server.closeAllConnections();
        },
      })
    )
  );
}

/** The addresses the panels printed that nobody opened yet. */
const doors = [];

async function startServer({ home, port, brain, tools = false, env = {} }) {
  const bin = join(scratch, `bin-${port}`);
  mkdirSync(bin, { recursive: true });
  if (brain) {
    writeFileSync(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${join(ROOT, 'scripts', 'fake-claude.mjs')}" "$@"\n`);
    chmodSync(join(bin, 'claude'), 0o755);
  }
  const child = spawn(process.execPath, [join(ROOT, 'bin', 'openadstudio.mjs'), '--no-open'], {
    env: {
      // Only the stand-in brain (or none) is on the PATH: a real one is never started from here.
      PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
      HOME: join(scratch, 'user'),
      OPENADSTUDIO_HOME: home,
      OPENADSTUDIO_PORT: String(port),
      OPENADSTUDIO_UPLOAD_POST_API: DEAD,
      OPENADSTUDIO_UPLOAD_POST_MCP: `${DEAD}/mcp`,
      OPENADSTUDIO_FAL_API: DEAD,
      OPENADSTUDIO_FAL_MCP: `${DEAD}/mcp`,
      OPENADSTUDIO_POSTERS: 'off',
      // The brand is read from the business's real site: never from a screenshot run.
      OPENADSTUDIO_BRAND: 'off',
      FAKE_ENGINE_STEP_MS: '500',
      ...(tools && which('ffmpeg') && which('ffprobe') ? { OPENADSTUDIO_FFMPEG: which('ffmpeg'), OPENADSTUDIO_FFPROBE: which('ffprobe') } : {}),
      ...env,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  doors.push(
    await new Promise((done, fail) => {
      child.stdout.on('data', (chunk) => /running at \S/.test(chunk) && done(/running at (\S+)/.exec(chunk)[1]));
      child.on('exit', () => fail(new Error('OpenAdStudio did not start.')));
    })
  );
  return { url: `http://127.0.0.1:${port}`, stop: () => child.kill('SIGINT') };
}

// --------------------------------------------------------------- scenarios

const DESKTOP = [1440, 900];
const LAPTOP = [1180, 760];
const PHONE = [390, 844, true];

const scenarios = {
  /** Nothing connected, no brain, no research: the first thing a new user sees. */
  async first(browser) {
    const server = await startServer({ home: makeHome('first', false), port: 4531, brain: false });
    await browser.size(...DESKTOP);
    await browser.go(`${server.url}/`);
    await browser.shot('first-01-start');
    await browser.go(`${server.url}/#connections`);
    await browser.shot('first-02-connections', { whole: true });
    await browser.go(`${server.url}/#ads`);
    await browser.shot('first-03-ads-empty');
    await browser.size(...PHONE);
    await browser.go(`${server.url}/`);
    await browser.shot('first-04-start-phone', { whole: true });
    server.stop();
  },

  /** The business is analyzed and nothing else: the brief has to say what comes next. */
  async mid(browser) {
    if (!existsSync(join(WORKSPACE, 'business.json'))) return console.log(`  (skipped: no research in ${WORKSPACE})`);
    const home = makeHome('mid', true);
    for (const name of ['competitors.json', 'patterns.json', 'patterns.md', 'ads']) rmSync(join(home, 'workspaces', 'default', name), { recursive: true, force: true });
    rmSync(join(home, 'runs'), { recursive: true, force: true });
    const server = await startServer({ home, port: 4533, brain: true });
    await browser.size(...DESKTOP);
    await browser.go(`${server.url}/`);
    await browser.shot('mid-01-brief');
    await browser.go(`${server.url}/#business`);
    await browser.shot('mid-01-business-whole', { whole: true });
    await browser.go(`${server.url}/#competitors`);
    await browser.shot('mid-02-competitors-empty');
    await browser.click('Add one yourself');
    await browser.shot('mid-03-competitor-form');
    server.stop();
  },

  /** A business already researched, everything connected. */
  async full(browser) {
    if (!existsSync(join(WORKSPACE, 'business.json'))) return console.log(`  (skipped: no research in ${WORKSPACE})`);
    const home = makeHome('full', true);
    const server = await startServer({ home, port: 4532, brain: true });
    await browser.size(...DESKTOP);
    await browser.go(`${server.url}/`);
    await browser.shot('full-01-brief');
    await browser.shot('full-01-brief-whole', { whole: true });
    // Saving the brief hands the browser a file: any refusal would show in the console.
    await browser.click('Save as a file');
    await browser.shot('full-01-brief-saved');
    await browser.go(`${server.url}/#business`);
    await browser.shot('full-02-business');
    await browser.shot('full-02-business-whole', { whole: true });
    await browser.tab('Evidence');
    await browser.shot('full-02-business-evidence-whole', { whole: true });
    await browser.go(`${server.url}/#competitors`);
    await browser.shot('full-03-competitors');
    await browser.click('Positioning, pricing');
    await browser.shot('full-03-competitors-whole', { whole: true });
    await browser.go(`${server.url}/#ads`);
    await browser.shot('full-04-patterns');
    await browser.shot('full-04-patterns-whole', { whole: true });
    await browser.tab('Ads', 'Videos');
    await browser.shot('full-05-ads');
    await browser.shot('full-05-ads-whole', { whole: true });
    await browser.click('Breakdown');
    await browser.to('.ad.open');
    await browser.shot('full-06-ad-open');
    await browser.tab('Tests');
    await browser.shot('full-07-tests');
    await browser.tab('Sources');
    await browser.shot('full-08-coverage');
    await browser.go(`${server.url}/#connections`);
    await browser.shot('full-09-connections', { whole: true });
    await browser.go(`${server.url}/#activity`);
    await browser.shot('full-10-activity');

    await browser.size(...LAPTOP);
    await browser.go(`${server.url}/`);
    await browser.shot('full-11-brief-laptop');
    await browser.go(`${server.url}/#ads`);
    await browser.tab('Ads', 'Videos');
    await browser.shot('full-12-ads-laptop');

    await browser.size(...PHONE);
    await browser.go(`${server.url}/`);
    await browser.shot('full-13-brief-phone');
    await browser.shot('full-13-brief-phone-whole', { whole: true });
    await browser.go(`${server.url}/#business`);
    await browser.shot('full-14-business-phone');
    await browser.shot('full-14-business-phone-whole', { whole: true });
    await browser.go(`${server.url}/#competitors`);
    await browser.shot('full-15-competitors-phone');
    await browser.go(`${server.url}/#ads`);
    await browser.shot('full-16-patterns-phone');
    await browser.tab('Ads', 'Videos');
    await browser.shot('full-17-ads-phone');
    await browser.go(`${server.url}/#connections`);
    await browser.shot('full-18-connections-phone');
    await browser.go(`${server.url}/#activity`);
    await browser.shot('full-19-activity-phone');

    await browser.size(...DESKTOP);
    await browser.scheme('dark');
    await browser.go(`${server.url}/`);
    await browser.shot('full-20-brief-dark');
    await browser.go(`${server.url}/#business`);
    await browser.to('#s-angles');
    await browser.shot('full-21-business-dark');
    await browser.go(`${server.url}/#ads`);
    await browser.shot('full-22-patterns-dark');
    await browser.tab('Ads', 'Videos');
    await browser.shot('full-22-ads-dark');
    await browser.go(`${server.url}/#connections`);
    await browser.shot('full-23-connections-dark');
    await browser.scheme('light');

    // A run in progress, played by the stand-in brain.
    await browser.go(`${server.url}/#business`);
    await browser.click('Edit inputs');
    await browser.shot('full-24-edit-inputs');
    await browser.click('Run again');
    await sleep(4600);
    await browser.shot('full-25-running');
    await browser.hop('competitors');
    await browser.shot('full-26-running-elsewhere');
    await browser.click('Watch');
    await sleep(2600);
    await browser.shot('full-27-running-log');
    await browser.until("!document.querySelector('.runbar')", 'the run to finish', 30_000);
    await sleep(700);
    await browser.shot('full-28-finished');

    // And one that breaks half way.
    writeFileSync(join(home, 'workspaces', 'default', 'demo-fail-next'), '');
    await browser.go(`${server.url}/#business`);
    await browser.click('Edit inputs');
    await browser.click('Run again');
    await sleep(1500);
    await browser.until("!document.querySelector('.runbar')", 'the failing run to stop', 30_000);
    await sleep(700);
    await browser.shot('full-29-failed');
    await browser.go(`${server.url}/#activity`);
    await browser.shot('full-30-failed-log');
    server.stop();
  },
};

/** Step 4, from the footage to the finished videos. Shows whatever plan and videos the workspace holds. */
scenarios.create = async (browser) => {
  if (!existsSync(join(WORKSPACE, 'patterns.json'))) return console.log(`  (skipped: no research in ${WORKSPACE})`);
  const home = makeHome('create', true);
  const creative = join(home, 'workspaces', 'default', 'creative');
  const hasPlan = existsSync(join(creative, 'plan.json'));
  const server = await startServer({ home, port: 4534, brain: true, tools: true });
  await browser.size(...DESKTOP);
  await browser.go(`${server.url}/#create`);
  await browser.shot('create-01');
  await browser.shot('create-01-whole', { whole: true });
  if (hasPlan) {
    // A face made before, looked at large before it is chosen.
    if (await browser.js("Boolean(document.querySelector('.cast-pick:not(.used)'))")) {
      await browser.js("document.querySelector('.cast-pick:not(.used)').click()");
      await sleep(400);
      await browser.shot('create-01b-face-whole', { whole: true });
      await browser.click('Back to the one in use', '.cast .link-btn');
    }
    // What shows only when asked for: one version in full, then the chat.
    await browser.click('Details', '.vcard .link-btn');
    await browser.shot('create-02-details-whole', { whole: true });
    await browser.click('Hide details', '.vcard .link-btn');
    // The chat is on the page as it is: nothing to open.
    await browser.shot('create-03-chat-whole', { whole: true });
    if (await browser.js("Boolean(document.querySelector('.ver-media:not(.is-none)'))")) {
      await browser.js("document.querySelector('.ver-media:not(.is-none)').click()");
      await sleep(1200);
      await browser.shot('create-04-player');
      await browser.click('Close', '.player button');
    }
  }
  await browser.size(...LAPTOP);
  await browser.go(`${server.url}/#create`);
  await browser.shot('create-05-laptop-whole', { whole: true });
  await browser.size(...PHONE);
  await browser.go(`${server.url}/#create`);
  await browser.shot('create-06-phone-whole', { whole: true });
  await browser.size(...DESKTOP);
  await browser.scheme('dark');
  await browser.go(`${server.url}/#create`);
  await browser.shot('create-07-dark-whole', { whole: true });
  await browser.scheme('light');
  await browser.go(`${server.url}/`);
  await browser.shot('create-08-brief');
  // How the presenter's photo is made: the page opened from the presenter.
  await browser.go(`${server.url}/#casting`);
  await browser.shot('create-10-casting-whole', { whole: true });
  await browser.size(...PHONE);
  await browser.go(`${server.url}/#casting`);
  await browser.shot('create-11-casting-phone-whole', { whole: true });
  await browser.size(...DESKTOP);
  await browser.scheme('dark');
  await browser.go(`${server.url}/#casting`);
  await browser.shot('create-12-casting-dark');
  await browser.scheme('light');
  server.stop();

  // Before anything is planned, and without the video tools installed.
  const fresh = makeHome('create-fresh', true);
  rmSync(join(fresh, 'workspaces', 'default', 'creative'), { recursive: true, force: true });
  rmSync(join(fresh, 'workspaces', 'default', 'footage'), { recursive: true, force: true });
  const bare = await startServer({ home: fresh, port: 4535, brain: true, tools: false });
  await browser.go(`${bare.url}/#create`);
  await browser.shot('create-09-fresh-whole', { whole: true });
  bare.stop();
};

/**
 * Create for an ad of filmed scenes, on a business that does not exist (scripts/seed.mjs filmed): the start, three free
 * sketches, one scene being filmed, then filmed and looked at, and a scene in full. `--seeded <folder>` takes a data
 * folder seeded already, since drawing the sketches takes a minute or two.
 */
scenarios.films = async (browser) => {
  let seeded = flag('--seeded', null);
  if (!seeded) {
    seeded = makeHome('films-seed', false);
    execFileSync(process.execPath, [join(ROOT, 'scripts', 'seed.mjs'), seeded, 'filmed'], { stdio: ['ignore', 'ignore', 'inherit'] });
  }
  /** A copy of it as it was before some of its files were there. */
  const before = (name, ...gone) => {
    const home = join(scratch, name);
    cpSync(seeded, home, { recursive: true, preserveTimestamps: true });
    for (const path of gone) rmSync(join(home, 'workspaces', 'default', path), { recursive: true, force: true });
    return connected(home);
  };
  const port = Number(flag('--port', 4538));
  const each = async (name, url, then = null) => {
    for (const [device, size] of [['desktop', DESKTOP], ['phone', PHONE]]) {
      await browser.size(...size);
      browser.label = `films-${name}-${device}`;
      await browser.go(url);
      await browser.until("!document.querySelector('.guide .spin') || document.querySelector('.guide.is-working')", 'the sketches', 60_000);
      await then?.();
      await browser.shot(`films-${name}-${device}`, { whole: true });
    }
  };

  const start = await startServer({ home: before('films-start', 'creative'), port, brain: true, tools: true });
  await each('01-start', `${start.url}/#create`);
  await each('02-start-by-hand', `${start.url}/#create`, () => browser.click('Or start from'));
  await each('03-home-start', `${start.url}/`);
  const run = (task) => `data.active_run = { id: 'pretend', task: '${task}', title: 'Working', engine: 'claude', status: 'running', started_at: new Date(Date.now() - 95000).toISOString() };`;
  await browser.pretend(`(data) => { ${run('plan-creatives')} }`);
  await each('11-writing', `${start.url}/#create`);
  await browser.pretend(null);
  start.stop();

  const sketched = await startServer({ home: before('films-sketched', 'creative/out', 'creative/assets', 'creative/judge.json', 'creative/production.json'), port: port + 1, brain: true, tools: true });
  await each('04-sketches', `${sketched.url}/#create`);
  await each('05-sketch-details', `${sketched.url}/#create`, () => browser.click('Details', '.vcard .link-btn'));
  await each('06-home', `${sketched.url}/`);
  const make = (hooks) => `(data) => {
    const started_at = new Date(Date.now() - 95000).toISOString();
    data.active_run = { id: 'pretend', task: 'make-creatives', title: 'Videos', engine: 'openads', status: 'running', started_at };
    data.creative.production = { status: 'running', started_at, approved_usd: 3.1, estimate_usd: 2.4, spent_usd: 0, step: 'Filming the scene.', hooks: ${JSON.stringify(hooks)} };
  }`;
  await browser.pretend(make(['quiet-phone']));
  await each('07-filming', `${sketched.url}/#create`);
  await browser.pretend(null);
  sketched.stop();

  const filmed = await startServer({ home: before('films-filmed'), port: port + 2, brain: true, tools: true });
  await each('08-filmed', `${filmed.url}/#create`);
  await each('09-filmed-details', `${filmed.url}/#create`, () => browser.click('Details', '.vcard .link-btn'));
  await each('10-opinion', `${filmed.url}/#create`, () => browser.click('The whole opinion'));
  // An opinion that would not launch it yet; and, after its changes, the scene to film again.
  await browser.pretend(`(data) => { data.judge.versions[0].scores.overall = 5; }`);
  await each('12-not-yet', `${filmed.url}/#create`);
  await browser.pretend(`(data) => {
    const { creative } = data;
    const [film] = creative.plan.hooks;
    for (const video of creative.videos) video.current = false;
    creative.films[film.id].filmed = false;
    creative.estimate.adds[film.id] = { usd: 2.4, lines: [] };
    data.judge = { ...data.judge, versions: [], best: null, for_the_planner: [], waiting: 0, last: { score: 5 } };
  }`);
  await each('13-again', `${filmed.url}/#create`);
  await browser.pretend(null);
  filmed.stop();
};

/** Steps 5 and 6, against a stand-in Upload-Post: from the form to ads that run, their numbers and the review. */
scenarios.launch = async (browser) => {
  const out = join(WORKSPACE, 'creative', 'out');
  const hooks = existsSync(out) ? readdirSync(out).filter((name) => /^[a-z0-9-]+\.json$/.test(name)).map((name) => name.slice(0, -5)).sort() : [];
  if (!hooks.length) return console.log(`  (skipped: no videos in ${WORKSPACE})`);
  const home = makeHome('launch', true);
  const ws = join(home, 'workspaces', 'default');
  for (const name of ['launch', 'results']) rmSync(join(ws, name), { recursive: true, force: true });
  const standIn = await standInUploadPost();
  const server = await startServer({ home, port: 4536, brain: true, tools: true, env: { OPENADSTUDIO_UPLOAD_POST_MCP: standIn.url } });
  const type = (key, text) => browser.js(`(() => { const el = document.querySelector('[data-key="${key}"]'); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);

  await browser.size(...DESKTOP);
  // The copied footage is read again first; until then the videos do not count as made from this plan.
  await browser.go(`${server.url}/#create`);
  await browser.until("document.querySelector('.cut:not(.old) .cut-play')", 'the videos to be current', 40_000);
  await browser.go(`${server.url}/#launch`);
  if (!(await browser.until("document.querySelector('.versions')", 'the launch form'))) {
    await browser.shot('launch-00-no-form', { whole: true });
    server.stop();
    standIn.close();
    return;
  }
  await type('l_countries', 'US, GB');
  await type('l_budget', '25');
  await browser.shot('launch-01-form-whole', { whole: true });
  await browser.click('Prepare the ads');
  await browser.to('.cost');
  await browser.shot('launch-02-publish-question');
  await browser.click('Not now');

  // The videos as an earlier attempt left them: already on TikTok, so the stand-in is not asked to take any.
  const meta = JSON.parse(readFileSync(join(out, `${hooks[0]}.json`), 'utf8'));
  const plan = JSON.parse(readFileSync(join(WORKSPACE, 'creative', 'plan.json'), 'utf8'));
  mkdirSync(join(ws, 'launch'), { recursive: true });
  writeFileSync(
    join(ws, 'launch', 'launch.json'),
    JSON.stringify({
      version: 1,
      id: 'a1b2c3',
      created_at: new Date().toISOString(),
      plan_hash: meta.plan_hash,
      pattern_id: plan.test?.pattern_id ?? 'test',
      name: 'Test',
      settings: { profile: 'northwind', advertiser_id: null, identity_id: null, countries: ['US', 'GB'], daily_budget: 25, days: 7, landing_url: plan.landing_url ?? 'https://example.com/', hooks },
      account: null,
      identity: null,
      posts: Object.fromEntries(hooks.map((hook, index) => [hook, { state: 'published', request_id: `r${index}`, post_id: `73900000000000000${index}`, item_id: `73900000000000000${index}`, url: `https://www.tiktok.com/@northwind.studio/video/73900000000000000${index}`, error: null, published_at: new Date().toISOString() }])),
      campaign: null,
      adgroup: null,
      ads: {},
      status: 'draft',
      step: 'Ready to prepare',
      error: null,
      live_since: null,
    })
  );
  await browser.go(`${server.url}/#launch`);
  await browser.until("document.querySelector('.versions')", 'the launch form');
  await browser.click('Prepare the ads');
  await browser.click('Create it');
  await sleep(900);
  await browser.until("!document.querySelector('.runbar')", 'the launch to finish', 30_000);
  await sleep(700);
  await browser.shot('launch-03-ready-whole', { whole: true });
  await browser.click('Turn the ads on');
  await browser.to('#s-ads');
  await browser.shot('launch-04-spend-question');
  await browser.click('Turn on');
  await sleep(700);
  await browser.click('Check with TikTok');
  await sleep(700);
  await browser.go(`${server.url}/#launch`);
  await browser.shot('launch-05-live-whole', { whole: true });
  await browser.go(`${server.url}/`);
  await browser.shot('launch-06-brief');

  await browser.go(`${server.url}/#improve`);
  await browser.shot('improve-01-before');
  await browser.click('Read the results');
  await browser.until("document.querySelector('.results')", 'the results');
  await browser.shot('improve-02-results-whole', { whole: true });
  for (const [index, hook] of hooks.entries()) await type(`su_${hook}`, String([14, 3, 5, 2][index % 4]));
  await browser.click('Save signups');
  await sleep(600);
  await browser.shot('improve-03-signups-whole', { whole: true });
  writeFileSync(
    join(ws, 'results', 'review.json'),
    JSON.stringify({
      version: 1,
      generated_at: new Date().toISOString(),
      launch_id: 'a1b2c3',
      headline: 'Version 1 wins: 14 of the 24 signups, at 2.24 EUR each.',
      versions: [
        { hook: hooks[0], verdict: 'winner', why: '14 signups for 31.42 EUR, and the most people held past two seconds (46.0 %).' },
        { hook: hooks[1], verdict: 'drop', why: '3 signups from 5,890 views: it is clicked least (1.21 %).' },
        { hook: hooks[2], verdict: 'keep', why: 'Second on clicks (1.59 %) but only 5 signups.' },
        { hook: hooks[3], verdict: 'drop', why: '2 signups, and the weakest opening (36.1 % stayed two seconds).' },
      ].slice(0, hooks.length),
      learned: ['Naming the tool and the result in the first line holds people: the two versions that do it lead on every measure.', 'The question opening is skipped: people scroll before the answer arrives.'],
      next: { kind: 'new_openings', pattern_id: plan.test?.pattern_id ?? null, what: 'Keep the body and replace the three weaker openings with new ones that state the result in the first five words.', openings: ['Claude just read my Instagram numbers.', 'Your Instagram results, answered in one sentence.', 'I stopped opening Instagram to check my numbers.'], record: [] },
      caveats: ['Four days of data in two countries: the order of the weaker versions could still change.'],
    })
  );
  await browser.go(`${server.url}/#improve`);
  await browser.shot('improve-04-review-whole', { whole: true });
  await browser.size(...PHONE);
  await browser.go(`${server.url}/#improve`);
  await browser.shot('improve-05-phone-whole', { whole: true });
  await browser.go(`${server.url}/#launch`);
  await browser.shot('launch-07-live-phone-whole', { whole: true });
  await browser.size(...DESKTOP);
  await browser.scheme('dark');
  await browser.go(`${server.url}/#improve`);
  await browser.shot('improve-06-dark-whole', { whole: true });
  await browser.go(`${server.url}/#launch`);
  await browser.shot('launch-08-live-dark-whole', { whole: true });
  await browser.scheme('light');
  server.stop();
  standIn.close();

  // No ad account yet: the page says what is missing and where to connect it.
  const bare = makeHome('launch-bare', true);
  for (const name of ['launch', 'results']) rmSync(join(bare, 'workspaces', 'default', name), { recursive: true, force: true });
  const none = await standInUploadPost({ adAccount: false });
  const second = await startServer({ home: bare, port: 4537, brain: true, tools: true, env: { OPENADSTUDIO_UPLOAD_POST_MCP: none.url } });
  await browser.go(`${second.url}/#create`);
  await browser.until("document.querySelector('.cut:not(.old) .cut-play')", 'the videos to be current', 40_000);
  await browser.go(`${second.url}/#launch`);
  await browser.until("document.querySelector('.checklist')", 'the checklist');
  await browser.shot('launch-09-no-ad-account-whole', { whole: true });
  await browser.click('Connect TikTok Ads');
  await sleep(600);
  await browser.shot('launch-10-connect');
  second.stop();
  none.close();
};

/**
 * One page as it stands, for whoever is working on it:
 *   node scripts/shots.mjs shots/peek --only peek --view create --port 4561
 * Captures the whole page on a desktop and on a phone and counts its words. `--click "Text"` (repeatable)
 * presses things first; `--bare` starts from an empty data folder; `--no-brain` hides Claude Code;
 * `--stand-in` puts the stand-in Upload-Post behind Launch; `--seed ready|live|early|clear|reviewed` adds a
 * launch in that state (scripts/seed.mjs), and with `--bare`, `--seed start|films|filmed|improve|agency` is a business of filmed scenes; `--dark` uses the dark theme; `--name x` names the files; `--js "code"` (repeatable)
 * runs in the page after the clicks, to put it in a state the data folder does not hold; `--pretend "(data) => {…}"`
 * changes what the server answers before the page reads it (an agent's question, a run at work); `--with <folder>` lays that
 * folder's files over the workspace first (a `brand.json`, say). Each run has its own browser and data folder, so
 * several can run at once on different ports.
 */
scenarios.peek = async (browser) => {
  const view = flag('--view', 'home');
  const port = Number(flag('--port', 4560));
  const name = flag('--name', view);
  const clicks = args.flatMap((arg, index) => (arg === '--click' ? [args[index + 1]] : []));
  const scripts = args.flatMap((arg, index) => (arg === '--js' ? [args[index + 1]] : []));
  const bare = args.includes('--bare');
  const standIn = args.includes('--stand-in') ? await standInUploadPost({ adAccount: !args.includes('--no-ad-account') }) : null;
  const home = makeHome(`peek-${port}`, !bare);
  // Files laid over the workspace of the throwaway folder: a state the real one does not hold yet (a brand read, say).
  const over = flag('--with', null);
  if (over) cpSync(over, join(home, 'workspaces', 'default'), { recursive: true });
  const seed = flag('--seed', null);
  if (seed && bare) connected(home);
  if (seed) execFileSync(process.execPath, [join(ROOT, 'scripts', 'seed.mjs'), home, seed], { stdio: ['ignore', 'ignore', 'inherit'] });
  const server = await startServer({ home, port, brain: !args.includes('--no-brain'), tools: true, env: standIn ? { OPENADSTUDIO_UPLOAD_POST_MCP: standIn.url } : {} });
  await browser.pretend(flag('--pretend', null));
  try {
    for (const [device, size] of [['desktop', DESKTOP], ['phone', PHONE]]) {
      await browser.size(...size);
      await browser.scheme(args.includes('--dark') ? 'dark' : 'light');
      browser.label = `peek-${name}-${device}`;
      await browser.go(`${server.url}/#${view}`);
      // The copied footage is read again before the videos count as made: give it time on the first load.
      if (device === 'desktop' && !bare) await sleep(6000);
      for (const text of clicks) await browser.click(text);
      for (const code of scripts) await browser.js(code);
      if (scripts.length) await sleep(400);
      await browser.shot(`peek-${name}-${device}`, { whole: true });
    }
  } finally {
    server.stop();
    standIn?.close();
  }
};

const browser = await Browser.launch();
await browser.open();
try {
  for (const [name, scenario] of Object.entries(scenarios)) {
    if (ONLY ? ONLY !== name : name === 'peek') continue;
    console.log(name);
    await scenario(browser);
  }
} finally {
  await browser.close();
  writeFileSync(join(OUT, 'console.json'), JSON.stringify(problems, null, 2));
  writeFileSync(join(OUT, 'words.json'), JSON.stringify(counts, null, 2));
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(problems.length ? `\n${problems.length} problem(s), see ${join(OUT, 'console.json')}:` : '\nNo console errors.');
for (const problem of problems) console.log(`  [${problem.state}] ${problem.kind}: ${problem.text}`);
