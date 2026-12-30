// A headless Chrome of OpenAdStudio's own, for what only a browser does: to read a public page that is an application (an ad
// library's entry), and to draw a page of OpenAdStudio's own over a film (cards.mjs). It has a profile of its own, made new
// each time and deleted after: it is signed in nowhere and holds nothing of the owner's. It is spoken to over a pipe (no
// port is opened), by code alone: no brain is in it. It keeps no password, so it never asks the system for its keychain:
// that would put a notice on the owner's screen. One is started when a page is asked for and closed when nothing has asked
// for a while.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { delimiter, join } from 'node:path';

import { cloud, ensureDir, home } from './config.mjs';

const IDLE_MS = 20_000;
const START_MS = 15_000;

/** Where a Chrome (or a browser built on it) is usually installed, by system. `OPENADSTUDIO_CHROME` or `CHROME_BIN` names another. */
function candidates(platform = process.platform, env = process.env) {
  const named = [env.OPENADSTUDIO_CHROME, env.CHROME_BIN].filter(Boolean);
  if (platform === 'darwin') {
    const apps = ['Google Chrome.app/Contents/MacOS/Google Chrome', 'Chromium.app/Contents/MacOS/Chromium', 'Microsoft Edge.app/Contents/MacOS/Microsoft Edge', 'Brave Browser.app/Contents/MacOS/Brave Browser'];
    return [...named, ...apps.flatMap((app) => [join('/Applications', app), join(env.HOME ?? '', 'Applications', app)])];
  }
  if (platform === 'win32') {
    const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean);
    return [...named, ...roots.flatMap((root) => [join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'), join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')])];
  }
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'];
  return [...named, ...String(env.PATH ?? '').split(delimiter).filter(Boolean).flatMap((dir) => names.map((name) => join(dir, name)))];
}

/** The Chrome to start, or null when none is installed. The web version starts none on the server. */
export function findChrome(options = {}) {
  if (cloud()) return null;
  return candidates(options.platform, options.env).find((file) => existsSync(file)) ?? null;
}

/** The one browser in use, if any: { child, send, on, profile, uses, timer }. */
let shared = null;

function close(browser) {
  if (shared === browser) shared = null;
  clearTimeout(browser.timer);
  try {
    browser.child.kill('SIGKILL'); // asked gently, it writes its profile again while that is being deleted
  } catch {
    // already gone
  }
  // Chrome may still be writing as it closes: tried a few times, and what is left goes when OpenAdStudio next starts
  // (its tmp folder is emptied then).
  try {
    rmSync(browser.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
  } catch {
    // left for the next start
  }
}

function start(bin) {
  const profile = mkdtempSync(join(ensureDir(join(home(), 'tmp')), 'chrome-'));
  const child = spawn(
    bin,
    ['--headless=new', '--remote-debugging-pipe', ...(process.env.OPENADSTUDIO_CHROME_SANDBOX === 'off' ? ['--no-sandbox', '--disable-dev-shm-usage'] : []), `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-component-update', '--use-mock-keychain', '--password-store=basic', '--mute-audio', '--hide-scrollbars', '--force-color-profile=srgb', '--window-size=1280,1600', '--lang=en-US', 'about:blank'],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true }
  );
  const [, , , input, output] = child.stdio;
  const waiting = new Map();
  let next = 0;
  let text = '';
  const browser = { child, profile, uses: 0, timer: null, gone: false };
  const fail = (error) => {
    browser.gone = true;
    for (const { reject } of waiting.values()) reject(error);
    waiting.clear();
    close(browser);
  };
  // Messages come as JSON, each ended by a zero byte.
  output.setEncoding('utf8');
  output.on('data', (chunk) => {
    text += chunk;
    for (let end = text.indexOf('\0'); end >= 0; end = text.indexOf('\0')) {
      const line = text.slice(0, end);
      text = text.slice(end + 1);
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      const asked = message.id ? waiting.get(message.id) : null;
      if (!asked) continue;
      waiting.delete(message.id);
      if (message.error) asked.reject(new Error(message.error.message));
      else asked.resolve(message.result);
    }
  });
  input.on('error', () => {});
  child.on('error', () => fail(new Error('Chrome did not start.')));
  child.on('exit', () => fail(new Error('Chrome closed.')));
  browser.send = (method, params = {}, sessionId = undefined) =>
    new Promise((resolve, reject) => {
      if (browser.gone) return reject(new Error('Chrome closed.'));
      const id = ++next;
      waiting.set(id, { resolve, reject });
      input.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    });
  return browser;
}

// The browser never outlives OpenAdStudio.
process.once('exit', () => {
  if (shared) close(shared);
});

const within = (promise, ms, what) => {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`${what} took too long.`)), ms)))]).finally(() => clearTimeout(timer));
};

/**
 * Opens `url` in a tab of its own and hands `work` the page: `evaluate(expression)` (the value of a script run in the
 * page), `shot(clip)` (a JPEG of a part of it, as bytes) and `picture()` (the whole of it as a PNG, clear where the page
 * draws nothing; only for a page opened with a `size`, in px). The tab is closed afterwards whatever happens. Throws
 * when no Chrome is installed or it does not start, and when `work` takes longer than `ms`: the browser is closed then,
 * since what does not answer never would. Without `ms`, its time is the caller's to limit.
 */
export async function withPage(url, work, { bin = findChrome(), size = null, ms = null } = {}) {
  if (!bin) throw new Error('No Chrome is installed.');
  if (!shared || shared.gone) shared = start(bin);
  const browser = shared;
  clearTimeout(browser.timer);
  browser.uses += 1;
  let targetId = null;
  const late = ms ? setTimeout(() => close(browser), ms) : null;
  try {
    ({ targetId } = await within(browser.send('Target.createTarget', { url: 'about:blank', newWindow: true }), START_MS, 'Starting Chrome'));
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
    await browser.send('Page.enable', {}, sessionId);
    if (size) {
      await browser.send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false }, sessionId);
      await browser.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } }, sessionId);
    }
    await browser.send('Page.navigate', { url }, sessionId);
    return await work({
      evaluate: async (expression) => (await browser.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)).result?.value ?? null,
      shot: async (clip) => Buffer.from((await browser.send('Page.captureScreenshot', { format: 'jpeg', quality: 86, clip: { ...clip, scale: 1 } }, sessionId)).data, 'base64'),
      picture: async () => Buffer.from((await browser.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, clip: { x: 0, y: 0, ...size, scale: 1 } }, sessionId)).data, 'base64'),
    });
  } finally {
    clearTimeout(late);
    if (targetId && !browser.gone) browser.send('Target.closeTarget', { targetId }).catch(() => {});
    browser.uses -= 1;
    if (!browser.uses && !browser.gone) {
      browser.timer = setTimeout(() => close(browser), IDLE_MS);
      browser.timer.unref?.();
    }
  }
}
