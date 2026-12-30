import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { moveFile } from './held.mjs';

// OpenAdStudio was called OpenAds until 23 Dec 2026. Whoever set one of its settings then keeps it: each OPENADS_… is read
// as the OPENADSTUDIO_… of today, unless that one is set too.
for (const [name, value] of Object.entries(process.env)) {
  if (name.startsWith('OPENADS_')) process.env[name.replace('OPENADS_', 'OPENADSTUDIO_')] ??= value;
}

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;

export const UPLOAD_POST_API = (process.env.OPENADSTUDIO_UPLOAD_POST_API || 'https://api.upload-post.com/api').replace(/\/$/, '');
export const UPLOAD_POST_MCP = process.env.OPENADSTUDIO_UPLOAD_POST_MCP || 'https://mcp.upload-post.com/mcp';
export const FAL_API = (process.env.OPENADSTUDIO_FAL_API || 'https://api.fal.ai/v1').replace(/\/$/, '');
/** fal's model-generation MCP server, the one that signs users in through the browser. */
export const FAL_MCP = process.env.OPENADSTUDIO_FAL_MCP || 'https://mcp.fal.ai/mcp-relay';

/**
 * The public address of the web version, once it has one. Until then nobody is sent to a domain that somebody else may hold:
 * every line that adds the helper says the address, and the helper asks for it. `web/views/agent.js` has the same.
 */
export const HOSTED = null;

/** The address of a page that whoever runs this server has somewhere else, or null: https, or http only on this same computer. */
function pageOf(address) {
  const said = String(address ?? '').trim();
  if (!URL.canParse(said)) return null;
  const { protocol, hostname, href, username } = new URL(said);
  return !username && (protocol === 'https:' || (protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(hostname))) ? href : null;
}

/**
 * Where OpenAdStudio is told about, for whoever is in it and wants to read or to show it: the address of its landing, or
 * null, and then no page has a link to it. `OPENADSTUDIO_SITE`.
 */
export const site = (env = process.env) => pageOf(env.OPENADSTUDIO_SITE);

/**
 * The terms of whoever runs this server, and what they keep of people: `OPENADSTUDIO_TERMS` and `OPENADSTUDIO_PRIVACY`. The
 * sign-in page links to them. Null, and then it says nothing of them: the ones of openadstudio.com are not anybody else's.
 */
export const terms = (env = process.env) => pageOf(env.OPENADSTUDIO_TERMS);
export const privacy = (env = process.env) => pageOf(env.OPENADSTUDIO_PRIVACY);

/**
 * What this process is in the web version (docs/web.md): the one of a person behind `openadstudio serve`, `{ url, person }`,
 * `url` being the public address. Null in the local panel. Read from the environment on every call.
 */
export function cloud() {
  if (process.env.OPENADSTUDIO_CLOUD !== '1') return null;
  // `workshop`: whether the server has something that draws and cuts for whoever has no computer for it (server/workshop).
  return { url: (process.env.OPENADSTUDIO_URL ?? '').replace(/\/+$/, ''), person: process.env.OPENADSTUDIO_PERSON ?? '', ...(process.env.OPENADSTUDIO_WORKSHOP ? { workshop: true } : {}) };
}

/** Whether this process is the helper of the web version, on the person's own computer or in the workshop of the server: it draws and cuts, and never pays, publishes or signs in. */
export const helping = () => ['1', 'workshop'].includes(process.env.OPENADSTUDIO_HELPER);

/**
 * Whether this runs on a server, for people who are somewhere else (the web version and its workshop): what it reads for
 * them is never of the inside of that server.
 */
export const onServer = () => Boolean(cloud()) || process.env.OPENADSTUDIO_HELPER === 'workshop';

/**
 * The folder of OpenAdStudio in somebody's home: `.openadstudio`, or `.openads` where there is one from before the change of
 * name. What is in it is theirs and stays where it is: it is never moved, and a second one is never begun beside it.
 */
export function dataFolder(base = homedir()) {
  const before = join(base, '.openads');
  return existsSync(before) ? before : join(base, '.openadstudio');
}

/** Everything OpenAdStudio stores lives here: keys, settings, workspaces, run logs. */
export function home() {
  // The name of before is read here too: a script that sets it late must never land in somebody's real folder.
  return process.env.OPENADSTUDIO_HOME || process.env.OPENADS_HOME || dataFolder();
}

export function ensureDir(dir, mode = 0o700) {
  mkdirSync(dir, { recursive: true, mode });
  return dir;
}

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/** Atomic write, owner-only by default: these files hold keys or business data. */
export function writeJson(file, value, mode = 0o600) {
  ensureDir(dirname(file));
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode });
  moveFile(tmp, file);
  try {
    chmodSync(file, mode);
  } catch {
    // Windows has no POSIX modes; the file still sits in the user's profile.
  }
}

const secretsFile = () => join(home(), 'secrets.json');
const settingsFile = () => join(home(), 'settings.json');

/** Keys the user may also supply through the environment instead of the dashboard. */
const SECRET_ENV = { upload_post_api_key: 'UPLOAD_POST_API_KEY', fal_api_key: 'FAL_KEY' };

/** What the secrets of this person are sealed with on the server: 32 bytes `openadstudio serve` works out for them alone. Null without it. */
function sealingKey() {
  const key = Buffer.from(process.env.OPENADSTUDIO_KEY ?? '', 'base64url');
  return key.length === 32 ? key : null;
}

/** A secret as it is kept on the server, `v1.<iv>.<tag>.<data>`: it opens only for the person and the name it was sealed for. */
function seal(name, value) {
  const key = sealingKey();
  if (!key) throw new Error('OPENADSTUDIO_KEY is missing or is not 32 bytes, and no secret is kept without it.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`${cloud().person}/${name}`));
  const data = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return ['v1', ...[iv, cipher.getAuthTag(), data].map((part) => part.toString('base64url'))].join('.');
}

/** The secret behind `sealed`, or null for one that does not open: another key, another person's, or not sealed at all. */
function unseal(name, sealed) {
  const [version, ...parts] = String(sealed).split('.');
  const key = sealingKey();
  if (version !== 'v1' || parts.length !== 3 || !key) return null;
  try {
    const [iv, tag, data] = parts.map((part) => Buffer.from(part, 'base64url'));
    if (tag.length !== 16) return null;
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(`${cloud().person}/${name}`));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8') || null;
  } catch {
    return null;
  }
}

export function getSecret(name) {
  // The helper runs in somebody's own shell, whose keys are not OpenAdStudio's to use.
  if (helping()) return null;
  if (cloud()) {
    // One server for many people: the environment is nobody's, and what does not open is as if it were not there.
    const value = unseal(name, readJson(secretsFile(), {})?.[name] ?? '');
    return value ? { value, source: 'stored' } : null;
  }
  const stored = readJson(secretsFile(), {})?.[name];
  if (typeof stored === 'string' && stored) return { value: stored, source: 'stored' };
  const fromEnv = process.env[SECRET_ENV[name]];
  if (fromEnv) return { value: fromEnv, source: 'env' };
  return null;
}

export function setSecret(name, value) {
  if (helping()) throw new Error('The helper keeps no key and no sign-in.');
  const all = readJson(secretsFile(), {}) || {};
  all[name] = cloud() ? seal(name, value) : value;
  writeJson(secretsFile(), all);
}

export function deleteSecret(name) {
  const all = readJson(secretsFile(), {}) || {};
  delete all[name];
  writeJson(secretsFile(), all);
}

export function readSettings() {
  return readJson(settingsFile(), {}) || {};
}

export function updateSettings(patch) {
  const next = { ...readSettings(), ...patch };
  writeJson(settingsFile(), next);
  return next;
}

/**
 * The business that is open: the workspace every call that names none works in (`settings.workspace`; 'default' until
 * another is opened, or when the one named has no folder any more). One is open at a time, and it changes only through
 * openWorkspace (workspace.mjs openBusiness refuses while something runs), so work in progress never changes folder.
 * Kept in memory by home folder: a default parameter asks on every call.
 */
let open = { home: null, id: 'default' };
export function currentWorkspace() {
  const at = home();
  if (open.home !== at) {
    const id = readSettings().workspace;
    open = { home: at, id: typeof id === 'string' && /^[a-z0-9-]{1,40}$/.test(id) && existsSync(join(at, 'workspaces', id)) ? id : 'default' };
  }
  return open.id;
}

/** Opens another business: written down, so it is the one open after a restart. */
export function openWorkspace(id) {
  if (!/^[a-z0-9-]{1,40}$/.test(id)) throw new Error('Invalid workspace id');
  updateSettings({ workspace: id });
  open = { home: home(), id };
}

/** What the dashboard may show of a key: never the key itself. */
export function keyHint(value) {
  return value.length > 8 ? `…${value.slice(-4)}` : '…';
}
