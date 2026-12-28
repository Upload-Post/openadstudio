// What goes to the web version of a business that is in the OpenAdStudio of somebody's computer (docs/web.md, "Bringing a
// business"): one list for whoever sends it (helper/bring.mjs), for whoever takes it (cloud/bring.mjs) and for a whole
// folder put in at once (cloud/import.mjs), by the path of each file in the business's folder. And, below, what there is
// of a business in such a folder, read without touching anything.
//
// What stays behind is what the web version has no use for: whatever only cuts an ad from pieces (voices, faces, music,
// recordings), what can be drawn again, and the ads of others laid out to be looked at. Nothing of it is lost: the folder
// stays on their computer, put aside.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { FAL_MCP, readJson } from './config.mjs';
import { headOf, safeAddress } from './files.mjs';
import { imageType, stillName } from './posters.mjs';
import { AD_NETWORKS } from './networks.mjs';
import { isActed } from './script.mjs';
import { hostOf, normalizeInputs } from './workspace.mjs';

const NAMED = '[A-Za-z0-9][\\w-]{0,100}';

/** The films, the finished videos, the sketches and the pictures. They go first, so nothing is named before it is there. */
export const FILES = [
  /^creative\/assets\/take-[0-9a-f]{8,64}\.mp4$/,
  new RegExp(`^creative/(?:sketch|out|draft)/${NAMED}\\.(?:mp4|jpg)$`),
  new RegExp(`^launch/videos/${NAMED}\\.(?:mp4|jpg)$`),
  new RegExp(`^launch/${NAMED}-cover\\.jpg$`),
  /^footage\/brand-logo\.(?:png|jpg|webp)$/,
  // The stills of the competitors' ads. They are not in the business's folder but in one for all of them (posters.mjs).
  /^posters\/[0-9a-f]{32}\.img$/,
];

/** What is written of it. `ask` and `ready` are between a plan being written and its drafts, and mean nothing after. */
export const TEXTS = [
  /^creative\/assets\/(?:take-[0-9a-f]{8,64}|attempts)\.json$/,
  new RegExp(`^creative/(?:out|draft)/(?!(?:ask|ready)\\.json$)${NAMED}(?:\\.check)?\\.json$`),
  new RegExp(`^creative/plans/${NAMED}\\.json$`),
  /^creative\/(?:ledger|production|judge|chat)\.json$/,
  new RegExp(`^launch/history/${NAMED}\\.json$`),
  // Their ads on other networks, with their numbers and the ones put away (elsewhere.mjs).
  new RegExp(`^launch/(?:x|pinterest)(?:-${NAMED})?\\.json$`),
  new RegExp(`^results/${NAMED}\\.json$`),
  new RegExp(`^ads/${NAMED}\\.json$`),
  /^(?:brand|competitors|patterns|conversion)\.json$/,
  /^(?:business|competitors|patterns)\.md$/,
  /^approvals\.jsonl$/,
];

/** What makes it be there, in the order it is written: until then nobody sees a business that only came in part. */
export const LAST = ['creative/plan.json', 'launch/launch.json', 'business.json', 'inputs.json'];

/** What is only about the plan on file, and says nothing beside another one. */
export const OF_THE_PLAN = /^creative\/(?:(?:out|draft)\/.+|(?:production|judge|chat)\.json)$/;

/** Where all of it is, in the business's folder. Nothing deeper is looked at. */
export const FOLDERS = ['', 'ads', 'footage', 'results', 'creative', 'creative/assets', 'creative/sketch', 'creative/out', 'creative/draft', 'creative/plans', 'launch', 'launch/videos', 'launch/history'];

// ---------------------------------------------------------------- a business in a folder

const TYPES = { mp4: 'video/mp4', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** The businesses of an OpenAdStudio whose data folder is `home`, as it lists them (workspace.mjs listBusinesses). */
export function businessesIn(home) {
  const root = join(home, 'workspaces');
  const ids = existsSync(root) ? readdirSync(root).filter((id) => /^[a-z0-9-]{1,40}$/.test(id)) : [];
  return ids.flatMap((id) => {
    const dir = join(root, id);
    const [inputs, business] = ['inputs.json', 'business.json'].map((name) => readJson(join(dir, name)));
    if (!inputs && !business) return [];
    const site = normalizeInputs(inputs).url;
    const name = typeof business?.name === 'string' ? business.name.trim().slice(0, 80) : '';
    return [{ id, home, dir, inputs, host: site ? hostOf(site) : null, name: name || (site ? hostOf(site) : id) }];
  });
}

/**
 * All that goes of one of them: `{ files, texts, last, left, older, plan, launch, account }`. `left` says in words what
 * could not go, `older` whether its plan is of the kind that is cut from pieces, and `account` the TikTok ad account its
 * ads are in, or null when it has none; `there` the ones of its ads on other networks, `[{ network, id, name }]`. `most`: the bytes a file may have; `text`: the ones a text may have as JSON.
 */
export function partsOf({ home, dir, inputs }, { most = Infinity, text: longest = Infinity } = {}) {
  const [plan, launch] = ['creative/plan.json', 'launch/launch.json'].map((path) => readJson(join(dir, path)));
  const older = Boolean(plan) && !isActed(plan);
  const paths = FOLDERS.flatMap((folder) => (existsSync(join(dir, folder)) ? readdirSync(join(dir, folder), { withFileTypes: true }) : []).filter((entry) => entry.isFile()).map(({ name }) => (folder ? `${folder}/${name}` : name)));
  const [files, texts, left] = [[], {}, []];
  const add = (path, file, type) => {
    const { size } = statSync(file);
    if (size > most) left.push(`${path} has ${Math.max(1, Math.round(size / 1e6)).toLocaleString('en-US')} MB, more than a file on the web may have.`);
    else if (size) files.push({ path, file, type, bytes: size });
  };
  // Theirs is said by what it is, and what is said of a plan stays with it.
  const goes = (path) => !(older && OF_THE_PLAN.test(path));
  const written = (path, as = path) => {
    const text = readFileSync(join(dir, path), 'utf8');
    if (Buffer.byteLength(JSON.stringify(text)) > longest) return left.push(`${path} is longer than the web takes.`);
    if (path.endsWith('.json') && !isObject(text)) return left.push(`${path} cannot be read.`);
    texts[as] = text;
    // Where fal has it does not go (asWritten), so without its file it is not theirs there.
    if (TAKE.test(path) && typeof JSON.parse(text).url === 'string' && !paths.includes(path.replace(/json$/, 'mp4'))) left.push(`The film of “${String(JSON.parse(text).hook ?? 'a scene').slice(0, 60)}” is paid for and never got to that computer, so it could not come: on the web it has to be filmed again.`);
  };
  for (const is of FILES) for (const path of paths) if (is.test(path) && goes(path)) add(path, join(dir, path), TYPES[path.split('.').at(-1)]);
  for (const is of TEXTS) for (const path of paths) if (is.test(path) && goes(path)) written(path);
  // The still of each ad was brought once, when there was an address of it, and there may be none any more.
  for (const path of paths.filter((one) => one.startsWith('ads/'))) {
    const name = stillName(readJson(join(dir, path)));
    const file = name ? join(home, 'cache', 'posters', name) : null;
    const type = file && existsSync(file) ? imageType(headOf(file, 32)) : null;
    if (type && !files.some((one) => one.file === file)) add(`posters/${name}`, file, type);
  }
  if (older) written('creative/plan.json', `creative/plans/${statSync(join(dir, 'creative', 'plan.json')).mtime.toISOString().replace(/[:.]/g, '-')}.json`);
  const last = {};
  for (const path of LAST) {
    if (!paths.includes(path) || (older && path === 'creative/plan.json')) continue;
    written(path);
    if (texts[path]) last[path] = texts[path];
    delete texts[path];
  }
  last['inputs.json'] ??= JSON.stringify(inputs ?? {});
  // Ads that were made are in one ad account, and nobody else can read them.
  const made = launch?.campaign?.id || Object.values(launch?.ads ?? {}).some((ad) => ad?.id);
  const account = made ? { id: launch.account?.id ?? launch.settings?.advertiser_id ?? null, name: launch.account?.name ?? null } : null;
  const there = Object.keys(AD_NETWORKS).flatMap((network) => {
    const record = texts[`launch/${network}.json`] ? JSON.parse(texts[`launch/${network}.json`]) : null;
    return Object.keys(record?.ads ?? {}).length ? [{ network, id: record.account?.id ?? null, name: record.account?.name ?? null, ads: Object.keys(record.ads).length }] : [];
  });
  return { files, texts, last, left, older, plan, launch, account, there };
}

const TAKE = /^creative\/assets\/take-[0-9a-f]+\.json$/;
/** The films of a business that are paid for and never got to that computer, with where fal keeps them: `[{ hook, url, file }]`, `file` being where each goes. */
export function filmsAtFal({ dir }) {
  const at = join(dir, 'creative', 'assets');
  return (existsSync(at) ? readdirSync(at) : []).filter((name) => TAKE.test(`creative/assets/${name}`)).flatMap((name) => {
    const { url, hook } = readJson(join(at, name)) ?? {};
    const file = join(at, name.replace(/json$/, 'mp4'));
    return typeof url === 'string' && !existsSync(file) ? [{ hook: String(hook ?? 'a scene').slice(0, 60), url, file }] : [];
  });
}
/** Where fal has the jobs it was asked for. */
const FAL_QUEUE = ['queue.fal.run'];

/**
 * A text of it as it is written on the web. The films come as files, so the record of one keeps no address: this server
 * would go there for it. A job that fal still holds is read from fal, with their own sign-in, and only from its own queue;
 * `brought` says that it was not paid for from here, and its film comes when there is room for it (shoot.mjs bringTake).
 */
export function asWritten(path, text) {
  if (TAKE.test(path)) {
    const { url: _, ...record } = JSON.parse(text);
    return JSON.stringify(record, null, 2);
  }
  if (path !== 'creative/assets/attempts.json') return text;
  const { jobs, ...rest } = JSON.parse(text);
  const ofFal = (job) => ['status_url', 'response_url', 'cancel_url'].every((name) => (job[name] ?? null) === null || safeAddress(job[name], { beside: FAL_MCP, hosts: FAL_QUEUE }));
  const held = Object.entries(jobs && typeof jobs === 'object' ? jobs : {}).filter(([, job]) => job && typeof job === 'object' && ofFal(job));
  return JSON.stringify({ ...rest, jobs: Object.fromEntries(held.map(([key, job]) => [key, { ...job, brought: true }])) }, null, 2);
}

function isObject(text) {
  try {
    const value = JSON.parse(text);
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  } catch {
    return false;
  }
}

export const howMany = (count, one) => `${count} ${one}${count === 1 ? '' : 's'}`;
export const listed = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join(''));

/** The scenes, the finished videos and the ads that go, in words, each as "3 scenes". None for a business that has none yet. */
export function whatIsIn({ files, plan, launch, there = [] }) {
  const scenes = isActed(plan) ? (plan.hooks ?? []) : [];
  const videos = scenes.filter((hook) => files.some(({ path }) => path === `creative/out/${hook?.id}.mp4`)).length;
  const ads = Object.values(launch?.ads ?? {}).filter((ad) => ad?.id).length + there.reduce((sum, one) => sum + one.ads, 0);
  return [scenes.length && howMany(scenes.length, 'scene'), videos && howMany(videos, 'finished video'), ads && howMany(ads, 'ad')].filter(Boolean);
}
