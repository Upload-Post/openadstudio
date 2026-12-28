import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { linkSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join, resolve, sep } from 'node:path';

import { ensureDir, home, readJson, writeJson } from './config.mjs';

/**
 * One panel per data folder. `panel.json` in that folder says which one runs: `{ port, pid, token, started_at }`, for
 * its owner only (0600: the token opens the API). A second `openadstudio` on the same data opens the one that runs, and
 * `openadstudio mcp` (mcp.mjs) finds it there. Two panels on one folder would each pay, launch and write on their own.
 *
 * In the web version (docs/web.md) the one of a person listens on a socket, `{ socket, pid, token, started_at }`, and
 * while it leaves it says so (`leaving: true`): it answers nobody any more and still writes, so the next one waits.
 *
 * While a panel starts the file holds its claim (`starting: true`, no port yet), so two started at once never both
 * run. One whose process is gone, or whose port answers as somebody else, is dead: it is put aside and never blocks a
 * start.
 */
export const panelFile = (dir = home()) => join(dir, 'panel.json');
/** A claim older than this is of a start that hung or died. */
const STARTING_MS = 30_000;
/** How long one that leaves is waited for: it is given 20 seconds (index.mjs leave), and then its process ends. */
const LEAVING_MS = 25_000;
/** How often whoever holds a folder says it is still there, and how long after the last time it is taken for dead. */
const HELD = { every: 5000, for: 60_000 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function alive(pid) {
  if (!Number.isInteger(pid) || pid < 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Somebody else's process: it is there.
    return error.code === 'EPERM';
  }
}

/**
 * One request to a panel, answered as `{ status, body, text }`. `body` may be a stream (a file on its way to the footage).
 * Plain node:http: the address is always this computer's, and nothing that watches fetch is in the way. A panel with a
 * `socket` is asked there.
 */
export function askPanel(panel, method, path, body = null, { headers = {}, timeout = 120_000, signal = null } = {}) {
  return new Promise((resolve, reject) => {
    const stream = typeof body?.pipe === 'function';
    const text = body === null || stream ? null : JSON.stringify(body);
    const req = http.request(
      { ...(panel.socket ? { socketPath: panel.socket } : { host: '127.0.0.1', port: panel.port }), method, path, signal: signal ?? undefined, headers: { 'x-openads-token': panel.token, ...(text ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } : stream ? { 'content-type': 'application/octet-stream' } : {}), ...headers } },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try {
            parsed = JSON.parse(text);
          } catch {
            // Not a panel's answer: the status says the rest.
          }
          resolve({ status: res.statusCode, body: parsed, text });
        });
      }
    );
    req.setTimeout(timeout, () => req.destroy(Object.assign(new Error('OpenAdStudio did not answer in time.'), { code: 'SLOW' })));
    req.on('error', reject);
    if (stream) {
      body.on('error', (error) => req.destroy(error));
      body.pipe(req);
    } else req.end(text ?? undefined);
  });
}

/**
 * Whether the panel a file speaks of is there: its process lives and its port knows its token. One with a socket is only
 * asked there: whoever looks may be in another container over the same folder, where its process number says nothing.
 */
async function runs(held) {
  if (typeof held?.token !== 'string' || !(typeof held.socket === 'string' || (Number.isInteger(held.port) && alive(held.pid)))) return false;
  try {
    const { status, body } = await askPanel(held, 'GET', '/api/panel', null, { timeout: 4000 });
    return status === 200 && body?.pid === held.pid;
  } catch (error) {
    // Alive and too busy to answer right now (it draws and cuts video): still the one that runs.
    return error.code === 'SLOW';
  }
}

const withUrl = (held) => (held.socket ? held : { ...held, url: `http://127.0.0.1:${held.port}` });

/** The panel that runs on this data folder, or on another one (`dir`), `{ port, pid, token, started_at, url }`, or null. */
export async function runningPanel(dir = home()) {
  const held = readJson(panelFile(dir));
  return (await runs(held)) ? withUrl(held) : null;
}

/** Whether a panel is on its way up on this folder: its claim is there, fresh, and its process lives. */
const startingUp = (held) => held?.starting === true && alive(held.pid) && Date.now() - Date.parse(held.started_at) < STARTING_MS;
/** Whether the one there is on its way out, still writing what it had begun. */
const onItsWayOut = (held) => typeof held?.leaving === 'string' && alive(held.pid) && Date.now() - Date.parse(held.leaving) < LEAVING_MS;

/**
 * Whether the folder is held by work that is not a panel's (`holdPanel`): `{ held: why, at }`. Its process number says
 * nothing: it may be in another container over the same folder.
 */
const isHeld = (held) => typeof held?.held === 'string' && Date.now() - Date.parse(held.at) < HELD.for;

/** Takes a dead panel's file away, unless another panel wrote its own there meanwhile: that one goes back. */
function putAside(held) {
  const aside = `${panelFile()}.${process.pid}.old`;
  try {
    renameSync(panelFile(), aside);
    const moved = readJson(aside);
    if (moved && (moved.pid !== held?.pid || moved.started_at !== held?.started_at)) linkSync(aside, panelFile());
  } catch {
    // Gone already, or taken again: the next look says which.
  }
  rmSync(aside, { force: true });
}

/**
 * Before a panel starts: null when this process may start it (the folder is claimed for it), else the one that runs, or
 * `{ held: why }` when the folder is held for something else. One that is starting is waited for.
 */
export async function claimPanel() {
  ensureDir(home());
  for (;;) {
    const held = readJson(panelFile());
    if ((startingUp(held) || onItsWayOut(held)) && held.pid !== process.pid) {
      await sleep(150);
      continue;
    }
    if (isHeld(held)) return held;
    if (await runs(held)) return withUrl(held);
    const now = readJson(panelFile());
    // It changed while it was being asked: look again rather than take away what another one just wrote.
    if ((now?.pid ?? null) !== (held?.pid ?? null) || now?.started_at !== held?.started_at) continue;
    putAside(held);
    // Written whole beside it and linked in place: of two claims at once one is refused, and none is read half written.
    const mine = `${panelFile()}.${process.pid}.new`;
    writeJson(mine, { pid: process.pid, starting: true, started_at: new Date().toISOString() });
    try {
      linkSync(mine, panelFile());
      return null;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    } finally {
      rmSync(mine, { force: true });
    }
  }
}

/**
 * Holds this folder for work that writes in it with no panel there (cloud/import.mjs): `{ release() }`, or `{ other }`,
 * the panel that runs or whoever holds it already. `why`: what somebody who comes meanwhile is told.
 */
export async function holdPanel(why) {
  const other = await claimPanel();
  if (other) return { other };
  const say = () => writeJson(panelFile(), { pid: process.pid, held: why, at: new Date().toISOString() });
  say();
  const again = setInterval(say, HELD.every);
  again.unref();
  return {
    release() {
      clearInterval(again);
      leavePanel();
    },
  };
}

/** Closes a panel as Ctrl+C in its terminal would, and answers whether it is gone. One that an agent started has no terminal. */
export async function closePanel({ pid }) {
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    // Gone already.
  }
  for (let waited = 0; alive(pid) && waited < 10_000; waited += 100) await sleep(100);
  return !alive(pid);
}

/**
 * Closes the panel of an earlier version, left running over an update, for one of this version to take its place: null
 * once it is gone, or why it goes on. Never while it works, because what it pays for comes back to the one that asked.
 */
export async function retirePanel(held) {
  const { body } = await askPanel(held, 'GET', '/api/state', null, { timeout: 20_000 }).catch(() => ({ body: null }));
  if (!body || body.active_run || body.panel?.job) return `OpenAdStudio was updated, and the one that runs is from before and still at work${body?.active_run?.title ? ` (${body.active_run.title})` : ''}. The new one takes its place by itself once that ends: try again in a few minutes.`;
  return (await closePanel(held)) ? null : `OpenAdStudio was updated, and the one that runs, from before, does not close. End it in a terminal: kill ${held.pid}`;
}

const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

/**
 * What to say of an OpenAdStudio from before `panel.json` that is open on this same folder, or null. Only the usual port can
 * tell of it: its page carries its token, it has no `/api/panel`, and it says where it keeps its videos. It cannot be
 * closed from here, because it does not say which process it is.
 */
export async function unlistedPanel() {
  const port = Number(process.env.OPENADSTUDIO_PORT) || 4520;
  const get = (path, token = '') => askPanel({ port, token }, 'GET', path, null, { timeout: 8000 });
  try {
    const token = /<meta name="openads-token" content="([^"]+)"/.exec((await get('/')).text)?.[1];
    if (!token || (await get('/api/panel', token)).status !== 404) return null;
    const { body } = await get('/api/state', token);
    if (!real(body.creative.out_dir).startsWith(real(home()) + sep)) return null;
  } catch {
    // Nobody is there, or somebody else.
    return null;
  }
  return `An OpenAdStudio from before the last update is open on this same data, at http://127.0.0.1:${port}. Two at once would each pay and write on their own, so it has to be closed first: Ctrl+C in its terminal or, if it has none, this in any terminal: kill $(lsof -ti tcp:${port} -sTCP:LISTEN)`;
}

/** Says where this process's panel is, once it listens. */
export function announcePanel({ port, token, socket = null }) {
  writeJson(panelFile(), { ...(socket ? { socket } : { port }), pid: process.pid, token, started_at: new Date().toISOString() });
}

/** Says that this process is leaving: it takes no more requests and is still writing. */
export function announceLeaving() {
  const held = readJson(panelFile());
  if (held?.pid === process.pid) writeJson(panelFile(), { ...held, leaving: new Date().toISOString() });
}

/** Takes this process's own file away when it closes; never another panel's. */
export function leavePanel() {
  if (readJson(panelFile())?.pid === process.pid) rmSync(panelFile(), { force: true });
}

/** The address that opens the page of the panel that runs in a browser that was never there (security.mjs createDoor). One from before gives none: its own does. */
export const addressOf = async (panel) => (await askPanel(panel, 'POST', '/api/panel/open').catch(() => null))?.body?.url ?? `${panel.url}/`;

const WAY = /^open-[0-9a-f]{12}\.html$/;
/**
 * A page in the data folder, for its owner only, that goes on to an address: what a program is started with can be read by
 * every user of a computer, and the address of the panel lets in whoever comes with it first. One that cannot be written
 * leaves the address without its code, which opens in a browser that was in before.
 */
function wayTo(url) {
  const file = join(home(), `open-${randomBytes(6).toString('hex')}.html`);
  try {
    writeFileSync(file, `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${url.replace(/[&"<>]/g, (letter) => `&#${letter.charCodeAt(0)};`)}"><title>OpenAdStudio</title>\n`, { mode: 0o600, flag: 'wx' });
    return file;
  } catch {
    return url.replace(/\?key=[^#]*/, '');
  }
}

/** Takes those pages away once they are `ms` old: the browser has read them by then. */
export function dropWays(ms = 0) {
  try {
    for (const name of readdirSync(home()).filter((one) => WAY.test(one))) {
      const file = join(home(), name);
      if (Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) >= ms) rmSync(file, { force: true });
    }
  } catch {
    // The folder itself is gone, or cannot be written: the code in them is good once, and only while this panel runs.
  }
}

/** Opens an address in the browser, or a file with whatever opens it on this computer. An address with a code goes through a page of its own (wayTo). */
export function openBrowser(address) {
  const url = /^http:[^#]*\?key=/.test(address) ? wayTo(address) : address;
  const [command, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}
