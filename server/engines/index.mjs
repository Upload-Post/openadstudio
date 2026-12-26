import { execFile } from 'node:child_process';
import { accessSync, constants, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

import { cloud } from '../config.mjs';
import { SESSION_ENV, parseHelpFlags } from './claude.mjs';

/** A dashboard started from a desktop shortcut gets a short PATH; look in the usual install spots too. */
function searchDirs(env = process.env) {
  const fromPath = (env.PATH || '').split(delimiter).filter(Boolean);
  const usual = [join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.npm-global', 'bin')];
  return [...new Set([...fromPath, ...usual])];
}

export function findOnPath(name, env = process.env) {
  const names = process.platform === 'win32' ? [`${name}.exe`, `${name}.cmd`, name] : [name];
  for (const dir of searchDirs(env)) {
    for (const candidate of names) {
      const full = join(dir, candidate);
      try {
        accessSync(full, constants.X_OK);
        return full;
      } catch {
        // keep looking
      }
    }
  }
  return null;
}

function run(bin, args, { timeout = 15_000, env = process.env } = {}) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, env, windowsHide: true }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

function cleanEnv() {
  const env = { ...process.env };
  for (const name of SESSION_ENV) delete env[name];
  return env;
}

const parseVersion = (text) => text.match(/\d+\.\d+\.\d+/)?.[0] ?? null;

async function detectClaude() {
  const base = { id: 'claude', name: 'Claude Code', experimental: false, installed: false, version: null, logged_in: null, auth: null, browser: false };
  const bin = findOnPath('claude');
  if (!bin) return base;
  const env = cleanEnv();
  const version = parseVersion((await run(bin, ['--version'], { env })).stdout);
  const flags = parseHelpFlags((await run(bin, ['--help'], { env })).stdout);
  const status = await run(bin, ['auth', 'status'], { env });
  let loggedIn = null;
  let auth = null;
  try {
    const parsed = JSON.parse(status.stdout);
    loggedIn = Boolean(parsed.loggedIn);
    // Only the kind of sign-in is kept: never the account email or organization.
    auth = parsed.authMethod === 'claude.ai' ? 'Claude subscription' : parsed.authMethod ? `API (${parsed.authMethod})` : null;
  } catch {
    // Older CLIs have no `auth status`: installed, sign-in unknown.
  }
  return { ...base, bin, flags, installed: true, version, logged_in: loggedIn, auth, browser: flags.includes('--chrome') };
}

async function detectCodex() {
  // `hears`: its models take audio in (tried with gpt-6.3-astra on 12 Dec 2026), so the second opinion is given each video's sound.
  // `watches`: its models take a video file in, picture and sound (the owner's word, 16 Dec 2026; not tried here yet: Codex was out of
  // usage that day), so the planner is handed a competitor's ad whole, with its frames and sound beside it in case it cannot.
  const base = { id: 'codex', name: 'Codex', experimental: true, installed: false, version: null, logged_in: null, auth: null, browser: false, hears: true, watches: true };
  const bin = findOnPath('codex');
  if (!bin) return base;
  const version = parseVersion((await run(bin, ['--version'])).stdout);
  const status = await run(bin, ['login', 'status']);
  const line = `${status.stdout}\n${status.stderr}`.split('\n').map((text) => text.trim()).find(Boolean) ?? '';
  return {
    ...base,
    bin,
    installed: true,
    version,
    logged_in: status.code === 0,
    auth: status.code === 0 ? (/chatgpt/i.test(line) ? 'ChatGPT subscription' : /api key/i.test(line) ? 'API key' : 'Signed in') : null,
  };
}

/** What Codex's own settings say on this computer, as they are written, only to be read; empty when there are none. */
export function codexSettings(env = process.env) {
  try {
    return readFileSync(join(env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml'), 'utf8');
  } catch {
    return '';
  }
}

let cache = null;
let cachedAt = 0;

export async function detectEngines({ refresh = false } = {}) {
  // In the web version the brain is the person's own agent, on their computer: nothing is looked for here, let alone started.
  if (cloud()) return [];
  if (!refresh && cache && Date.now() - cachedAt < 60_000) return cache;
  cache = await Promise.all([detectClaude(), detectCodex()]);
  cachedAt = Date.now();
  return cache;
}

export const engineUsable = (engine) => engine.installed && engine.logged_in !== false;

/** The engine a run will use: the one the user picked if it works, else the first that does. */
export function pickEngine(engines, preferred) {
  return engines.find((engine) => engine.id === preferred && engineUsable(engine)) ?? engines.find(engineUsable) ?? null;
}

/** Strips what the browser has no use for (the binary path and its flag list). */
export const publicEngine = ({ bin, flags, ...rest }) => rest;
