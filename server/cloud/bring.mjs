// A business that is in the OpenAdStudio of somebody's computer, brought to theirs on the web (docs/web.md, "Bringing a
// business"). Their helper reads it there (helper/bring.mjs) and sends it with the ticket of one piece of work, and
// jobs.mjs hands what comes to this. Whoever runs the server can do the same with a whole folder at once (import.mjs).
//
// It is put together in a folder of its own that nobody sees until the last of it is there: `bringing.json` in it says so
// meanwhile. A copy that was cut halfway is gone on with when it is asked for again, and goes away two days after.
import { existsSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { FOLDERS, TEXTS, asWritten, listed } from '../brought.mjs';
import { ensureDir, home, readJson, writeJson } from '../config.mjs';
import { dropFolder, room, sizeOf, takeUpload } from '../files.mjs';
import { optionsThere, recordsThere } from '../elsewhere.mjs';
import { readLaunch, standingOf } from '../launch.mjs';
import { AD_NETWORKS, isNetwork } from '../networks.mjs';
import { mp4Facts } from '../media.mjs';
import { imageType } from '../posters.mjs';
import { isActed } from '../script.mjs';
import { samePlace } from '../site.mjs';
import { withUploadPost } from '../uploadpost.mjs';
import { UserError, freeId, hostOf, listBusinesses, normalizeInputs, workspaceDir } from '../workspace.mjs';

const MARK = 'bringing.json';
/** How long a copy that was cut halfway waits to be gone on with. */
const HALFWAY_MS = 48 * 3_600_000;

const MB = 1024 * 1024;
const inWords = (bytes) => (bytes < 1000 * MB ? `${Math.ceil(bytes / MB)} MB` : `${Number((bytes / MB / 1024).toFixed(1))} GB`);
const folderOf = (id) => join(home(), 'workspaces', id);
/** Where a file of the business `id` goes. The stills of competitors' ads are in one place for every business (posters.mjs). */
export const placeOf = (id, path) => (path.startsWith('posters/') ? join(home(), 'cache', path) : join(folderOf(id), ...path.split('/')));

/** The copies that were begun and are not whole: `[{ id, site, at }]`. */
function halfway() {
  const ids = existsSync(join(home(), 'workspaces')) ? readdirSync(join(home(), 'workspaces')) : [];
  return ids.flatMap((id) => {
    const mark = readJson(join(folderOf(id), MARK));
    return mark ? [{ id, site: mark.site, at: mark.at }] : [];
  });
}

/** Whether more than the words of a search is in a business: scenes, films that were paid for, ads. */
const isWorth = (id) => ['creative/plan.json', 'creative/ledger.json', 'launch/launch.json', 'launch/x.json', 'launch/pinterest.json'].some((path) => existsSync(join(folderOf(id), path)));

/** The ads of a business that are on, or will be by themselves, and that no launch in `coming` knows of: what each says first. */
function onlyThere(id, coming) {
  const known = new Set(coming.flatMap((one) => Object.values(one?.ads ?? {})).map((ad) => String(ad?.id)));
  return [readLaunch(id), ...recordsThere(id)].flatMap((launch) => Object.entries(launch?.ads ?? {})
    .filter(([, ad]) => ad?.id && !known.has(String(ad.id)) && !['off', 'over', 'rejected'].includes(standingOf(launch, ad)))
    .map(([hook, ad]) => ad.label ?? hook));
}

/** A refusal, with what it is about for whoever says it in other words. */
const no = (words, about = {}) => Object.assign(new UserError(words), about);

/**
 * Whether a business that is about to come can, before anything of it is sent: `{ into, site, instead }`, the folder it goes
 * to and the ones it takes the place of; or a refusal in words. `account`: the TikTok ad account its ads are in, `{ id, name }`.
 * `replace`: whoever asks was told that one is there already, and wants this one in its place; `launches` are then the
 * ones that come, because an ad that is only in what goes away would be left with nobody to turn it off.
 */
export async function canCome({ inputs = null, bytes = 0, account = null, there = [] } = {}, { replace = false, launches = [] } = {}) {
  const site = normalizeInputs(inputs).url;
  const host = site && hostOf(site);
  if (!host) throw no('It has no website written down, and here a business is known by it. They write it in the OpenAdStudio of their computer, under Your business.');
  const same = listBusinesses().filter((business) => business.site && samePlace(business.site, site));
  const worth = same.find(({ id }) => isWorth(id));
  if (worth && !replace) throw no(`“${worth.name}” is on the web already, with scenes or ads of its own, and the two cannot be put together. What is there and what is on this computer stay as they are.`, { taken: worth.name });
  const on = same.flatMap(({ id }) => onlyThere(id, launches));
  if (on.length) throw no(`“${worth.name}” is on the web already, and ${listed(on.map((name) => `“${name}”`))} ${on.length === 1 ? 'is an ad of it that is' : 'are ads of it that are'} on and that this one knows nothing of: nobody could turn ${on.length === 1 ? 'it' : 'them'} off afterwards. ${on.length === 1 ? 'It is' : 'They are'} turned off there first, on its page Launch.`);
  if (typeof account?.id === 'string') {
    const theirs = await withUploadPost((up) => up.adAccounts());
    if (!theirs.some(({ id }) => id === account.id)) throw no(`Its ads are in the TikTok ad account “${String(account.name ?? account.id).slice(0, 80)}”, and the Upload-Post account they signed in with on the web does not have it: nobody could see those ads there, nor pause them. They connect it in that Upload-Post account (https://app.upload-post.com), or sign in on the web with the one that has it.`);
  }
  // The same of its ads on other networks: whoever cannot reach that ad account could not turn them off.
  for (const { network, id, name } of Array.isArray(there) ? there.filter((one) => isNetwork(one?.network) && typeof one.id === 'string').slice(0, 5) : []) {
    const { known } = await optionsThere(network, { refresh: true });
    if (known.account?.id !== id) throw no(`It has ads in the ${AD_NETWORKS[network].name} ad account “${String(name ?? id).slice(0, 80)}”, and the Upload-Post account they signed in with on the web does not have it: nobody could see those ads there, nor turn them off. They sign in there with the one that has it, or bring that ad account to it.`);
  }
  const into = halfway().find((one) => samePlace(one.site, site))?.id ?? freeId(host);
  // What came of it before it was cut is not sent again, and what it takes the place of goes.
  const { used, limit } = room();
  const free = Math.max(0, limit - used + [into, ...(replace ? same.map(({ id }) => id) : [])].reduce((sum, id) => sum + sizeOf(folderOf(id)), 0));
  if (!(bytes <= free)) throw no(`It has ${inWords(bytes)}, and that is ${inWords(bytes - free)} more than there is room for in theirs on the web. Whoever runs OpenAdStudio on the web can give them more.`, { full: true });
  writeJson(join(workspaceDir(into), MARK), { site, at: new Date().toISOString() });
  return { into, site, instead: same.map(({ id }) => id) };
}

/** Refuses what is not what its name says, by its first bytes. A film is as fal gave it: its index may be at its end. */
export const looks = (path) => (first) => {
  if (!(path.endsWith('.mp4') ? mp4Facts(first) : imageType(first))) throw new UserError(`${path} is not ${path.endsWith('.mp4') ? 'an MP4' : 'a picture'}, so it was left out.`);
};
/** Puts a film, a video or a picture that was sent in its place. */
export const putFile = (into, path, upload) => takeUpload(upload, placeOf(into, path), { look: looks(path) });

/** Writes a text of it in its place, never half of it. */
export function putText(into, path, text) {
  const file = placeOf(into, path);
  ensureDir(dirname(file));
  writeFileSync(`${file}.part`, asWritten(path, text), { mode: 0o600 });
  renameSync(`${file}.part`, file);
}

/** The texts of it that are there already, by their path. */
export const textsIn = (into) =>
  FOLDERS.flatMap((folder) => {
    const dir = join(folderOf(into), folder);
    return existsSync(dir) ? readdirSync(dir).map((name) => (folder ? `${folder}/${name}` : name)) : [];
  }).filter((path) => TEXTS.some((is) => is.test(path)));

/** What is written of ads: the ones on file, the ones before them and the ones on other networks. */
const ADS = /^launch\/.+\.json$/;
/**
 * The text of ads that came from a computer, with the mark that says so over whatever the file said, or null for any other
 * file. What it says of them (the page, the words, the currency, who they are of) was written there, and from here nobody
 * can tell whether it is what the network has: so they are never turned on nor given money from here (launch.mjs
 * notFromHere). When they were last read and turned off goes too: from here nobody did either, and what the network says
 * is believed after it.
 */
export function asBrought(path, value) {
  if (!ADS.test(path)) return null;
  const is = (one) => Boolean(one) && typeof one === 'object' && !Array.isArray(one);
  const ads = is(value?.ads) ? { ads: Object.fromEntries(Object.entries(value.ads).map(([id, ad]) => [id, is(ad) ? { ...ad, off_at: undefined, said_at: undefined } : ad])) } : {};
  return JSON.stringify({ ...value, ...ads, checked_at: undefined, brought: true });
}

/** Whether the last of a business is of the one that was announced: a ticket brings one. */
export const isOf = ({ site }, inputs) => samePlace(normalizeInputs(inputs).url, site);

/** From here on it is a business like any other. */
export function whole(into) {
  putOlderAway(into);
  rmSync(join(folderOf(into), MARK), { force: true });
}

/**
 * A plan that is cut from pieces cannot be changed, finished nor judged here, so in the web version it is not the plan of
 * any business: it is kept with the earlier ones, with what was said of it, and new scenes can be written.
 */
function putOlderAway(id) {
  const dir = join(folderOf(id), 'creative');
  const plan = readJson(join(dir, 'plan.json'));
  if (!plan || isActed(plan)) return;
  const name = statSync(join(dir, 'plan.json')).mtime.toISOString().replace(/[:.]/g, '-');
  ensureDir(join(dir, 'plans'));
  for (const what of ['chat', 'judge', 'production']) if (existsSync(join(dir, `${what}.json`))) renameSync(join(dir, `${what}.json`), join(dir, 'plans', `${name}-${what}.json`));
  renameSync(join(dir, 'plan.json'), join(dir, 'plans', `${name}.json`));
}

/** When somebody's process starts: a folder copied by hand may have such a plan. */
export function putOlderPlansAway() {
  for (const { id } of listBusinesses()) putOlderAway(id);
}

/** Takes away the copies that nobody went on with. */
export async function sweepHalfway() {
  for (const { id, at } of halfway()) if (!(Date.now() - Date.parse(at) < HALFWAY_MS)) await dropFolder(folderOf(id));
}
/** The same for one of them, or for a business that another one takes the place of. If this process ends halfway, the next one finishes it. */
export async function drop(id) {
  writeJson(join(folderOf(id), MARK), { site: null, at: new Date(0).toISOString() });
  await dropFolder(folderOf(id));
}
