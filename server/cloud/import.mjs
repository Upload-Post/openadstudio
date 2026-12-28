// `openadstudio import <folder> --email <who>`: what somebody has in the OpenAdStudio of their own computer, put into theirs on this
// server by whoever runs it, the whole folder at once (docs/web.md, "Importing a folder"). Their agent can bring a
// business by itself (bring.mjs); this is for many of them, or when there is no agent.
//
// Nobody is at work in that person's folder meanwhile: it is held (instance.mjs holdPanel), which is refused while they
// are awake, and whoever comes is told why they have to wait. The server goes on for everybody else, or is stopped: it is
// the same. What goes is what brought.mjs names and nothing else: never a key, a sign-in, an engine or a log.
import { existsSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

import { FOLDERS, LAST, businessesIn, howMany, listed, partsOf, whatIsIn } from '../brought.mjs';
import { openWorkspace, readJson } from '../config.mjs';
import { ledgerTotals } from '../creative.mjs';
import { headOf, isKept, keep, sizeOf, takes } from '../files.mjs';
import { indexFootage } from '../footage.mjs';
import { holdPanel, runningPanel } from '../instance.mjs';
import { UserError } from '../workspace.mjs';
import { canCome, drop, looks, placeOf, putText, whole } from './bring.mjs';
import { readSettings } from './gateway.mjs';
import { serverKeys, serverSecret } from './keys.mjs';
import { personEnv } from './people.mjs';
import { accountOf, isOpen } from './store.mjs';

const HOW = 'openadstudio import <folder> --email <who> [--replace]';
/** What somebody reads who comes to theirs meanwhile. */
const WAIT = 'A business is being put into your OpenAdStudio by whoever runs it. Try again in a minute.';
/** How often it says how far it is. */
const SAY_MS = 5000;

/** Their account is closed or deleted while this is at it. */
class Closed extends Error {}
/** It stopped with a business half there: nobody sees it, and doing the same again goes on from there. */
class Cut extends Error {}

const inMb = (bytes) => `${Math.max(1, Math.round(bytes / 1e6)).toLocaleString('en-US')} MB`;
const sum = (list, of) => list.reduce((all, one) => all + of(one), 0);

/** What was asked: `{ folder, email, replace }`. */
function asked(args) {
  const rest = [...args];
  const said = { folder: null, email: null, replace: false };
  while (rest.length) {
    const one = rest.shift();
    if (one === '--replace') said.replace = true;
    else if (one === '--email') said.email = rest.shift() ?? null;
    else if (one.startsWith('--email=')) said.email = one.slice(8);
    else if (one.startsWith('-') || said.folder) throw new Error(`“${one}” is not understood. It is: ${HOW}`);
    else said.folder = one;
  }
  if (!said.folder || !said.email?.includes('@')) throw new Error(`${said.folder ? 'Say whose it is' : 'Say which folder'}: ${HOW}`);
  return { ...said, folder: resolve(said.folder), email: said.email.trim() };
}

/** The keys of the server whose folder this is. Another secret would open nothing of what is there, and seal what nobody could open. */
function keysOf(data, env) {
  const kept = readJson(join(data, 'server.json'));
  if (!kept) throw new Error(`${data} is not the folder of an OpenAdStudio server. OPENADSTUDIO_DATA says where that is.`);
  const file = join(data, 'server.key');
  if (!env.OPENADSTUDIO_SECRET?.trim() && !existsSync(file)) throw new Error('OPENADSTUDIO_SECRET is not set, and it has to be the one of the server. Do this with the settings the server has.');
  const keys = serverKeys(serverSecret({ given: env.OPENADSTUDIO_SECRET, file }));
  if (kept.key !== keys.mark) throw new Error(`This is not the secret ${data} was kept with. Do this with the settings the server has (OPENADSTUDIO_SECRET).`);
  return keys;
}

/** The folder of whoever has that email, once they have signed in here. */
function whose(data, email) {
  const account = accountOf(data, email);
  if (!account) throw new Error(`Nobody has signed in here as ${email} yet. They open their dashboard and sign in once, and then this can be done.`);
  if (!isOpen(account)) throw new Error(`The account of ${email} is ${account.deleting ? 'being deleted' : 'closed'}, so nothing was put in it.`);
  const folder = join(data, 'people', account.id);
  if (!existsSync(folder)) throw new Error(`${email} has signed in but never got to their dashboard. They open it once, and then this can be done.`);
  const { uid } = statSync(folder);
  if (process.getuid && process.getuid() !== uid) throw new Error(`The server runs as another user of this computer (number ${uid}), and could not change what this one leaves there. Do it as that user.`);
  return { id: account.id, folder };
}

/**
 * Throws when something that is read of these businesses is a link that leads out of `folder`. What is there may come from
 * anybody, and here it would be followed to what the server keeps of other people.
 */
function staysIn(folder, all) {
  const root = realpathSync(folder);
  const posters = join('cache', 'posters');
  const stills = existsSync(join(folder, posters)) ? readdirSync(join(folder, posters)).map((name) => join(posters, name)) : [];
  for (const path of [posters, ...stills, ...all.flatMap(({ id }) => [...FOLDERS, ...LAST].map((one) => join('workspaces', id, one)))]) {
    if (existsSync(join(folder, path)) && !realpathSync(join(folder, path)).startsWith(root + sep)) throw new Error(`${path} is a link that leads out of ${folder}, so nothing was brought. Put in its place what it leads to, if it is theirs, and do this again.`);
  }
}

/** The businesses that their agent is working on right now: a ticket may be open while they sleep. */
function atWork(folder) {
  const runs = join(folder, 'runs');
  const names = existsSync(runs) ? readdirSync(runs).filter((name) => name.endsWith('.job.json')) : [];
  return names.map((name) => readJson(join(runs, name))).filter((job) => job && !job.ended).map((job) => job.business);
}

/**
 * Copies all of one business, what is there already left as it is. `left` takes what was not what its name says, and
 * `goOn` throws when it has to stop.
 */
async function copy(one, { files, texts, last }, { into, left, say, goOn, signal }) {
  let gone = 0;
  let told = Date.now();
  for (const { path, file, type, bytes } of files) {
    goOn();
    try {
      looks(path)(headOf(file));
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      left.push(error.message);
      continue;
    }
    const to = placeOf(into, path);
    if (!(await isKept(to, file))) await keep(to, file, { type, signal });
    gone += bytes;
    if (Date.now() - told < SAY_MS) continue;
    told = Date.now();
    say(gone);
  }
  goOn();
  for (const [path, text] of Object.entries(texts)) putText(into, path, text);
  // What makes it be there is written last, in its order: cut anywhere before, it is on no list.
  for (const path of LAST) if (last[path]) putText(into, path, last[path]);
  whole(into);
  await indexFootage(into);
}

/** Puts one business there, whole or not to be seen, and says so. Answers the folder it is in. */
async function putOne(one, { replace, busy, print, goOn, signal }) {
  const parts = partsOf(one);
  const texts = Object.entries(parts.texts);
  const bytes = sum(parts.files, (file) => file.bytes) + sum(texts, ([, text]) => Buffer.byteLength(text));
  const launches = [parts.launch, ...texts.filter(([path]) => /^launch\/(?:history\/.+|x|pinterest)\.json$/.test(path)).map(([, text]) => JSON.parse(text))];
  const { into, instead } = await canCome({ inputs: one.inputs, bytes, account: parts.account, there: parts.there }, { replace, launches });
  if (instead.some((id) => busy.includes(id))) throw new UserError('Their agent is working on the one that is there. It ends, or they stop it on their page, and then this can be done.');
  const left = [...parts.left];
  try {
    await copy(one, parts, { into, left, say: (gone) => print(`“${one.name}”: ${inMb(gone)} of ${inMb(bytes)}.`), goOn, signal });
  } catch (error) {
    if (error instanceof Closed) throw error;
    throw new Cut(`“${one.name}” was cut halfway: ${signal.aborted ? 'it was stopped.' : error.message} Nobody sees it until it is whole. Do the same again, and it goes on from there.`, { cause: error });
  }
  // Open before the ones it takes the place of go: one of them may be the one that is open.
  if (!busy.length) openWorkspace(into);
  for (const id of instead) await drop(id);

  const count = (start) => texts.filter(([path]) => path.startsWith(start)).length;
  const rivals = parts.texts['competitors.json'] ? (JSON.parse(parts.texts['competitors.json']).competitors ?? []).length : 0;
  const has = [...whatIsIn(parts), count('ads/') && howMany(count('ads/'), 'ad').replace('ad', 'winning ad'), rivals && howMany(rivals, 'competitor')].filter(Boolean);
  const paid = parts.texts['creative/ledger.json'] ? ledgerTotals(JSON.parse(parts.texts['creative/ledger.json'])).total_usd : 0;
  const stays = sizeOf(one.dir) - sum(parts.files.filter(({ path }) => !path.startsWith('posters/')), (file) => takes(file.bytes)) - sum(Object.values({ ...parts.texts, ...parts.last }), (text) => takes(Buffer.byteLength(text)));
  print([
    `“${one.name}”${one.host && one.host !== one.name ? ` (${one.host})` : ''} is there now${has.length ? `, with ${listed(has)}` : ', with nothing made yet'}. ${inMb(bytes)}.`,
    paid ? `What was paid to fal for it goes with it ($${paid.toFixed(2)}): nothing that is filmed is asked for again.` : '',
    parts.older ? 'Its plan was one that is cut from recordings, and the web version writes scenes with people instead. That plan is kept with it, and new scenes can be written.' : '',
    instead.length ? 'What was there of it is gone.' : '',
    stays > 1e6 ? `What the web version has no use for was left out: ${inMb(stays)} of voices, faces, recordings and drawings that are made again.` : '',
    left.length ? `Not brought:\n${left.slice(0, 20).map((line) => `- ${line}`).join('\n')}` : '',
  ].filter(Boolean).join('\n'));
  return into;
}

/** Takes a folder away once the server has deleted whose it was. */
async function goesToo(record, folder) {
  for (let waited = 0; existsSync(record) && readJson(record)?.deleting && waited < 60_000; waited += 200) await new Promise((done) => setTimeout(done, 200));
  if (!existsSync(record)) rmSync(folder, { recursive: true, force: true });
}

/** Why one was not put there, in words for whoever runs the server. */
const whyNot = (error, email) =>
  error.taken ? `“${error.taken}” is in the OpenAdStudio of ${email} already, with scenes or ads of its own, and nothing of it was touched. To put this one in its place add --replace: what is there goes away for good.`
  : `${error.message}${error.full ? ' OPENADSTUDIO_QUOTA_GB says how much each person may keep.' : ''}`;

/** The command. Answers the code it ends with: 0 when all that was in the folder is there now. Throws, in one line, when nothing can be done. */
export async function importFolder(args, { env = process.env, print = (line) => console.log(line) } = {}) {
  const { folder, email, replace } = asked(args);
  const { url, data, bucket } = readSettings({ ...env, OPENADSTUDIO_URL: env.OPENADSTUDIO_URL?.trim() || 'http://localhost' });
  const all = businessesIn(folder);
  if (!all.length) throw new Error(`${folder} has no business in it. It has to be the whole folder of an OpenAdStudio, the one called .openadstudio, or .openads, in the home of that computer.`);
  staysIn(folder, all);
  if (await runningPanel(folder)) throw new Error('OpenAdStudio is open on that folder, and what it did meanwhile would be left behind. Close it first (openadstudio stop).');
  const keys = keysOf(data, env);
  const { id, folder: theirs } = whose(data, email);

  // From here on this is a process of that person's, as the one the server starts for them.
  process.umask(0o077);
  delete process.env.OPENADSTUDIO_HELPER;
  Object.assign(process.env, personEnv({ id, folder: theirs, url, keys, env }));
  const held = await holdPanel(WAIT);
  if (held.other) throw new Error(held.other.held ? `Something is being put into the OpenAdStudio of ${email} already. Wait for it to end.` : `${email} is in their OpenAdStudio now, or was a few minutes ago, and it cannot be changed under them. Nothing was touched. Try again some minutes after they leave, or stop the server.`);

  const record = join(data, 'accounts', `${id}.json`);
  const stop = new AbortController();
  const isTheirs = () => {
    if (!isOpen(readJson(record))) throw new Closed(`The account of ${email} was closed or deleted meanwhile, so nothing more was put in it.`);
  };
  const goOn = () => {
    stop.signal.throwIfAborted();
    isTheirs();
  };
  const cut = () => (stop.signal.aborted ? process.exit(1) : stop.abort());
  for (const name of ['SIGINT', 'SIGTERM']) process.on(name, cut);
  try {
    const busy = atWork(theirs);
    const there = new Map();
    let refused = 0;
    print(`Into the OpenAdStudio of ${email}, with the videos in ${bucket ? `the bucket ${bucket.bucket}` : 'its folder'}.`);
    for (const one of all) {
      print('');
      try {
        there.set(one.id, await putOne(one, { replace, busy, print, goOn, signal: stop.signal }));
      } catch (error) {
        if (!(error instanceof UserError)) throw error;
        refused += 1;
        print(`“${one.name}” was not brought. ${whyNot(error, email)}`);
      }
    }
    isTheirs();
    // The one that was open there is the one they find open here.
    const open = there.get(readJson(join(folder, 'settings.json'))?.workspace);
    if (open && !busy.length) openWorkspace(open);
    if (!there.size) return 1;
    print([
      '',
      'No key, no sign-in, no choice of Claude or Codex and no log was brought: they connect fal and their agent on their page.',
      `${folder} is as it was. Whoever used it should not go on there with ${there.size === 1 ? 'that business' : 'those businesses'}: two OpenAdStudio at once would each pay and turn on the same ads.`,
    ].join('\n'));
    return refused ? 1 : 0;
  } catch (error) {
    let why = error;
    try {
      // Their folder deleted under this fails in as many ways as there are steps: whichever it was, that is why.
      isTheirs();
    } catch (closed) {
      why = closed;
    }
    // Who deleted their account has nothing kept here any more, nor what was written after that.
    if (why instanceof Closed) await goesToo(record, theirs);
    throw why;
  } finally {
    held.release();
    for (const name of ['SIGINT', 'SIGTERM']) process.off(name, cut);
  }
}
