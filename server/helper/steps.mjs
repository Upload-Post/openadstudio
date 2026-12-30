import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

import { BRAND, readBrandQuietly } from '../brand.mjs';
import { onServer, readJson, writeJson } from '../config.mjs';
import { CUT } from '../cut.mjs';
import { indexFootage } from '../footage.mjs';
import { normalizeJudge, prepareJudging } from '../judge.mjs';
import { pictureFacts } from '../media.mjs';
import { layOutOurs } from '../ours.mjs';
import { ACTED, isActed, sketchKey, takeKey } from '../script.mjs';
import { LISTENER, drawSketch, listenerState } from '../shoot.mjs';
import * as studio from '../studio.mjs';
import { adToFollow } from '../tasks.mjs';
import { prepareTheirs } from '../theirs.mjs';
import { UserError, readAds, readWorkspace } from '../workspace.mjs';
import { Over, STOPPED, bringFile, hashOf, sendFiles } from './client.mjs';
import { LISTENER_FILE, listenerDir, needTools, noteListener, pointToListener } from './doctor.mjs';
import { hashText, withLock, writtenSince } from './mirror.mjs';

/**
 * The helper's half of each piece of work (docs/web.md, "Who does which half of a task"): what is laid out for the agent
 * before it starts, and what is drawn, measured and sent once it has written. The agent does the thinking in between, and
 * cuts the films; the server does the rest. Everything here is free.
 *
 * `at` is the piece of work these functions are given: `{ ws, root, mirror, state, save, task, title, options, prompt,
 * films, client, sent, signal, emit, hears, watches, far }`. What goes wrong comes as a UserError an agent can act on.
 */

const nameOf = (hook) => `“${hook.name ?? hook.id}”`;
const listed = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join(''));
const firstLine = (error) => String(error?.message ?? error).split('\n')[0].slice(0, 300);
/** Stopped, or the piece of work is over: nothing else is tried. */
const ends = (at, error) => at.signal?.aborted || error instanceof Over;

// ------------------------------------------------------------------ what the agent wrote

/** Where in `text` the parser stopped: it says the position, or quotes ten characters to each side of it, or that the text ended. */
function placeOf(text, said) {
  const position = / at position (\d+)/.exec(said)?.[1];
  if (position !== undefined) return Number(position);
  if (/end of JSON input/.test(said)) return text.trimEnd().length;
  const [, cut, quoted] = /, (\.\.\.)?"([\s\S]*)"(?:\.\.\.)? is not valid JSON$/.exec(said) ?? [];
  const from = quoted ? text.indexOf(quoted) : -1;
  return from < 0 || text.indexOf(quoted, from + 1) >= 0 ? null : from + (cut ? 10 : 0);
}

/** A mistake in a JSON file, from what the parser says of it: its line, what is wrong and what is there. */
export function whereWrong(text, error) {
  const said = String(error.message);
  const why = said.replace(/(?:(?: in JSON)? at position |, (?:\.\.\.)?"[\s\S]*"(?:\.\.\.)? is not valid JSON)[\s\S]*$/, '').slice(0, 160);
  const at = placeOf(text, said);
  if (at === null) return why;
  return `line ${text.slice(0, at).split('\n').length}: ${why}, near ${JSON.stringify(text.slice(Math.max(0, at - 30), at + 30))}`;
}

/**
 * A text the agent wrote, left in the folder as everything that reads it expects it: UTF-8, with no mark at its start. The
 * PowerShell that comes with Windows writes one, or writes in UTF-16, which says of itself what it is; or in the letters of
 * that computer, which says nothing, and read as ours each accent of it would be lost without a word.
 */
export function plainText(file, path) {
  const bytes = readFileSync(file);
  const wide = [[0xff, 0xfe, 'utf-16le'], [0xfe, 0xff, 'utf-16be']].find(([one, two]) => bytes[0] === one && bytes[1] === two)?.[2];
  let text;
  try {
    text = new TextDecoder(wide ?? 'utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new UserError(`${path} is not saved as UTF-8, and its accents would be lost. Save it as UTF-8 and call the same tool again.`);
  }
  if (/\0/.test(text)) throw new UserError(`${path} is not saved as UTF-8. Save it as UTF-8 and call the same tool again.`);
  // Written where a letter was lost. The page of somebody else can hold it, and an ad is kept as it is.
  if (text.includes('\ufffd') && !path.startsWith('ads/')) throw new UserError(`Some letters of ${path} were lost: they read as “\ufffd”. Write them again, save it as UTF-8 and call the same tool again.`);
  if (!bytes.equals(Buffer.from(text))) writeFileSync(file, text, { mode: 0o600 });
  return text;
}

/** One file as it was written, whole. JSON is read first: a mistake in it is said with its line, and nothing is sent. */
function textOf(file, path) {
  const text = plainText(file, path);
  if (path.endsWith('.json')) {
    let value;
    try {
      value = JSON.parse(text);
    } catch (error) {
      throw new UserError(`${path} is not valid JSON (${whereWrong(text, error)}). Put it right in that file and call the same tool again.`);
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new UserError(`${path} has to be one JSON object, as the brief shows it.`);
  }
  return text;
}

/** The texts of this piece of work, by their path: `{ "<path>": "<text>" }`. One that is needed and is not written is said. */
function textsOf(at, step) {
  for (const name of step.writes.filter((one) => one.endsWith('/*.json'))) {
    const dir = join(at.root, name.slice(0, -'/*.json'.length));
    const odd = (existsSync(dir) ? readdirSync(dir) : []).filter((one) => one.endsWith('.json') && !/^[a-z0-9-]{1,80}\.json$/.test(one));
    if (odd.length) throw new UserError(`${listed(odd.slice(0, 5).map((one) => name.replace('*.json', one)))}: a file there is named with lower-case letters, digits and hyphens only, and its \`id\` is that same name. Rename ${odd.length === 1 ? 'it' : 'them'} and call send again.`);
  }
  const found = writtenSince(at.mirror, step.writes, at.state.start);
  const missing = (step.needs ?? []).filter((path) => !found.some((one) => one.path === path));
  if (missing.length) throw new UserError(`${listed(missing)} ${missing.length === 1 ? 'is' : 'are'} not written yet. Write ${missing.length === 1 ? 'it' : 'them'} in ${at.root}, as the brief says, and call send again.`);
  return Object.fromEntries(found.map(({ path, file }) => [path, textOf(file, path)]));
}

// ------------------------------------------------------------------ the plan of scenes

const planFile = (at) => join(at.root, 'creative', 'plan.json');

/** The plan the agent wrote: `{ raw, read }`, read as OpenAdStudio reads it. */
function planOf(at) {
  const file = planFile(at);
  const written = writtenSince(at.mirror, ['creative/plan.json'], at.state.start).length > 0;
  if (!existsSync(file) || (at.task === 'plan-creatives' && !written)) throw new UserError(`${existsSync(file) ? 'creative/plan.json is still the plan they had before' : 'There is no creative/plan.json yet'}. Write the new one there first: ${file}`);
  const raw = JSON.parse(textOf(file, 'creative/plan.json'));
  // What every plan of the web version is. The server sets it too (tasks.mjs recordFilms); without it the scenes would be read as another kind.
  if (raw.kind !== ACTED || raw.version !== 3) writeJson(file, Object.assign(raw, { kind: ACTED, version: 3 }));
  return { raw, read: studio.readPlan(at.ws) };
}

/**
 * The names a new scene may not have: the ones of the ads that ran and of the videos there are, which OpenAdStudio would change
 * on its side, and leave the drafts of here with no scene. A scene that was in the plan, or is that very film, keeps its own.
 */
function takenIn(at, plan) {
  const ran = new Set(studio.launchedNames(at.ws));
  const film = studio.filmedScenes(plan, at.ws);
  const taken = (at.prompt?.taken ?? []).filter((id) => !at.state.scenes?.includes(id) && (ran.has(id) || !film.includes(id)));
  return plan.hooks.map((hook) => hook.id).filter((id) => taken.includes(id));
}
const takenWords = (ids) => `${listed(ids.map((id) => `\`${id}\``))}: ${ids.length === 1 ? 'that id belongs' : 'those ids belong'} to an ad or a video they have already. Give ${ids.length === 1 ? 'that scene' : 'those scenes'} another \`id\`.`;

const same = (one, other) => one.replace(/\s+/g, ' ').trim() === other.replace(/\s+/g, ' ').trim();
const merged = (...lists) => lists.flat().filter((item, index, all) => typeof item === 'string' && all.findIndex((other) => typeof other === 'string' && same(other, item)) === index);

/** A finding in one line: how bad, which scene, the second, what and what to do. */
const findingLine = ({ level, film, at: second, what, fix }) => `- ${level === 'fail' ? 'FAIL' : 'warn'}${film ? ` · ${film}` : ''}${Number.isFinite(second) ? `, second ${second}` : ''}: ${what}${fix ? ` ${fix}` : ''}`;
/** At most `most` lines of a list, and how many are left out: an answer that is too long is cut by the agent's own program. */
const some = (lines, most) => (lines.length > most ? [...lines.slice(0, most), `- and ${lines.length - most} more.`] : lines);

/**
 * Draws the sheet of every sketch and says what is wrong with the plan, here and by the server's own arithmetic, which
 * knows the prices. In the place of `creative/preview/ready.json`.
 */
export async function checkPlan(at) {
  await needTools();
  const { raw, read } = planOf(at);
  at.emit('Drawing the sketches of the plan.');
  const asked = at.client.check(raw, { signal: at.signal }).catch((error) => {
    if (ends(at, error)) throw error;
    return { failed: firstLine(error) };
  });
  const [server] = await Promise.all([asked, studio.previewPlan(at.ws, { signal: at.signal })]);
  const ready = readJson(join(at.root, 'creative', 'preview', 'ready.json')) ?? {};
  // The server says which names are taken; without its answer, what is known here of them.
  const taken = server.failed && read.plan ? takenIn(at, read.plan) : [];
  const problems = merged(ready.problems ?? [], server.problems ?? [], taken.length ? [takenWords(taken)] : []);
  const warnings = merged(ready.warnings ?? [], server.warnings ?? []);
  const findings = [...(ready.checks ?? []), ...(Array.isArray(server.checks) ? server.checks : []).map((one) => ({ ...one, film: one?.film ?? one?.scene }))]
    .filter((one, index, all) => typeof one.what === 'string' && all.findIndex((other) => typeof other.what === 'string' && same(other.what, one.what) && other.film === one.film && (other.at ?? null) === (one.at ?? null)) === index)
    .sort((one, other) => (one.level === 'fail' ? 0 : 1) - (other.level === 'fail' ? 0 : 1));
  const usd = new Map((Array.isArray(server.films) ? server.films : []).map((film) => [film.id, film.usd]));
  const films = ready.films ?? [];
  const clean = !problems.length && !findings.some((one) => one.level === 'fail') && !warnings.length;
  const filmed = read.plan ? studio.filmedScenes(read.plan, at.ws) : [];
  const cost = (film) => {
    const price = usd.get(film.film) ?? film.costs_usd;
    if (filmed.includes(film.film)) return ', filmed already';
    return Number.isFinite(price) ? `, about $${price.toFixed(2)} to film` : '';
  };
  return [
    problems.length ? `Problems: the plan cannot be made until these are gone.\n${some(problems.map((text) => `- ${text}`), 20).join('\n')}` : '',
    warnings.length ? `Warnings: what could not be used as it is written.\n${some(warnings.map((text) => `- ${text}`), 20).join('\n')}` : '',
    findings.length ? `Checks:\n${some(findings.map(findingLine), 40).join('\n')}` : '',
    films.length ? `Sketches: one picture for each scene, its moments in order. Open every one and look at every moment.\n${films.map((film) => `- ${film.film}${film.name ? ` “${film.name}”` : ''}, ${film.seconds} s${cost(film)}: ${join(at.root, ...film.image.split('/'))}`).join('\n')}` : 'No sketch could be drawn yet.',
    server.failed ? `The prices are the last ones known here: ${server.failed}` : '',
    clean ? 'Nothing is wrong by the checks. What the pictures get wrong the film gets wrong too: once they are right, call draft.' : 'Put this right in creative/plan.json, save it and call check again.',
  ].filter(Boolean).join('\n\n');
}

/** Cuts the free drafts of `ids`, one at a time, so one that cannot be cut does not keep the others from theirs. */
async function cutDrafts(at, plan, ids) {
  const failed = [];
  for (const [index, id] of ids.entries()) {
    at.signal?.throwIfAborted();
    const hook = plan.hooks.find((one) => one.id === id);
    at.emit(`Cutting the free draft of ${nameOf(hook)}${ids.length > 1 ? ` (${index + 1} of ${ids.length})` : ''}.`);
    try {
      await studio.produce({ draft: true, only: [id], ws: at.ws, signal: at.signal });
    } catch (error) {
      if (ends(at, error)) throw error;
      failed.push({ id, why: firstLine(error) });
    }
  }
  return failed;
}

/** The free drafts the agent asks for while it writes. At most `studio.DRAFT_ROUNDS` in one piece of work. In the place of `ask.json`. */
export async function draftScenes(at, { scenes = null } = {}) {
  await needTools();
  const { read } = planOf(at);
  if (read.problems.length) throw new UserError(`The plan cannot be drawn as it is: ${read.problems[0]} Put it right, call check, and then draft.`);
  const { plan } = read;
  const known = plan.hooks.map((hook) => hook.id);
  const strange = (scenes ?? []).filter((id) => !known.includes(id));
  if (strange.length) throw new UserError(`There is no scene ${listed(strange.map((id) => `“${id}”`))} in the plan. Its scenes are ${listed(known)}.`);
  const taken = takenIn(at, plan);
  if (taken.length) throw new UserError(`${takenWords(taken)} Then call draft.`);
  const ids = scenes?.length ? known.filter((id) => scenes.includes(id)) : plan.hooks.filter((hook) => !hook.off).map((hook) => hook.id);
  if (!ids.length) throw new UserError('Every scene of the plan is left out of the test, so there is nothing to draw. Name the ones you want in scenes.');
  const rounds = at.state.rounds ?? 0;
  if (rounds >= studio.DRAFT_ROUNDS) throw new UserError(`${studio.DRAFT_ROUNDS} rounds of drafts are the most in one piece of work. Call send with the plan as it is, and say in \`notes\` what is left.`);

  // The film itself, when the scene is filmed and it is at hand: its captions are drawn on it.
  await bringFilms(at, plan, ids, { quietly: true });
  const failed = await cutDrafts(at, plan, ids);
  if (failed.length === ids.length) throw new UserError(`No draft could be cut: ${failed[0].why}`);
  at.save({ rounds: rounds + 1 });
  const done = ids.filter((id) => !failed.some((one) => one.id === id)).map((id) => studio.draftReport(id, at.ws));
  const sheets = done.map((draft) => draft.sheet).filter(Boolean).map((sheet) => join(at.root, ...sheet.split('/')));
  const left = studio.DRAFT_ROUNDS - rounds - 1;
  return [
    `Round ${rounds + 1} of ${studio.DRAFT_ROUNDS}: ${done.length} ${done.length === 1 ? 'draft is' : 'drafts are'} cut. Nothing was paid.`,
    done.map((draft) => [
      `${draft.hook}, ${draft.seconds} s. Its frames, one every half second: ${join(at.root, ...(draft.sheet ?? draft.video).split('/'))}`,
      ...(draft.silent?.length && process.platform === 'darwin' ? ['- Its voices could not be made this time, so it is silent.'] : []),
      ...(draft.checks.length ? some(draft.checks.map(findingLine), 12) : ['- The checks found nothing.']),
    ].join('\n')).join('\n\n'),
    ...(failed.length ? [failed.map(({ id, why }) => `${id} could not be cut: ${why}`).join('\n')] : []),
    `Open ${sheets.length === 1 ? 'that sheet' : `all ${sheets.length} sheets`} before you change the plan or send it: a draft whose sheet you did not open is a draft nobody has checked.`,
    left ? `When something has to change: change it, call check, and call draft with only the scenes you changed (${left} ${left === 1 ? 'round' : 'rounds'} left). When it is right, call send.` : 'That was the last round. Put right what is wrong, call check, and call send: what you change now is drawn again by itself.',
  ].join('\n\n');
}

/** Whether OpenAdStudio has the free draft of a scene as it is now: its record came with the work, and nothing cut here took its place. */
async function draftThere(at, plan, id) {
  const path = `creative/draft/${id}.json`;
  const file = join(at.root, ...path.split('/'));
  const record = readJson(file);
  return Boolean(record?.version_hash) && record.version_hash === studio.versionHash(plan, id, { ws: at.ws }) && at.state.had?.[path] === (await hashOf(file));
}

/** What a scene that is not filmed goes with: its sketch, which is what is filmed, and its free draft. */
async function drawnFor(at, plan, ids, { drafts = true } = {}) {
  const files = {};
  const uploads = [];
  const says = [];
  const hooks = ids.map((id) => plan.hooks.find((hook) => hook.id === id));
  if (drafts) {
    const there = new Set((await Promise.all(ids.map(async (id) => ((await draftThere(at, plan, id)) ? id : null)))).filter(Boolean));
    const now = studio.draftsOf(plan, at.ws);
    const failed = await cutDrafts(at, plan, ids.filter((id) => !there.has(id) && !now[id]?.current));
    for (const { id, why } of failed) says.push(`The free draft of ${id} could not be cut: ${why}`);
    const cut = studio.draftsOf(plan, at.ws);
    for (const id of ids.filter((one) => !there.has(one) && cut[one]?.current)) {
      const base = `creative/draft/${id}`;
      for (const ext of ['json', 'check.json']) if (existsSync(join(at.root, `${base}.${ext}`))) files[`${base}.${ext}`] = readFileSync(join(at.root, `${base}.${ext}`), 'utf8');
      uploads.push({ path: `${base}.mp4`, file: join(at.root, `${base}.mp4`), type: 'video/mp4' });
      if (existsSync(join(at.root, `${base}.jpg`))) uploads.push({ path: `${base}.jpg`, file: join(at.root, `${base}.jpg`), type: 'image/jpeg' });
    }
  }
  for (const hook of hooks.filter((one) => one.stage)) {
    const path = `creative/sketch/${sketchKey(hook)}.mp4`;
    const file = join(at.root, ...path.split('/'));
    try {
      if (!existsSync(file)) {
        at.emit(`Drawing the sketch of ${nameOf(hook)}.`);
        mkdirSync(join(at.root, 'creative', 'sketch'), { recursive: true, mode: 0o700 });
        await drawSketch(hook, file, { signal: at.signal });
      }
      uploads.push({ path, file, type: 'video/mp4' });
    } catch (error) {
      if (ends(at, error)) throw error;
      says.push(`The sketch of ${hook.id} could not be drawn, and without it nobody can film it: ${firstLine(error)}`);
    }
  }
  return { files, uploads, says };
}

/** Before a plan is written or changed: the ad it follows and their own best ad, laid out as pictures. */
async function layOutAds(at) {
  await needTools();
  const plan = studio.readPlan(at.ws)?.plan ?? null;
  const ad = at.task === 'plan-creatives' ? adToFollow(at.options, readWorkspace(at.ws)) : (readAds(at.ws).find((one) => one.id === plan?.modelled_on?.ad_id) ?? null);
  if (ad) at.emit('Laying out the ad to follow.');
  const layOut = () => prepareTheirs(ad, at.ws, { watches: at.watches, signal: at.signal });
  const theirs = await layOut();
  // Whoever cannot listen goes by the words that are written down, and what writes them comes with the first film: it may not be here yet.
  if (theirs?.sound && theirs.said === null && !at.hears && (await bringListener(at)).ready) await layOut();
  const ours = at.task === 'plan-creatives' ? await layOutOurs(at.ws, { signal: at.signal }) : [];
  await studio.prepareFootage(at.ws);
  return { ours };
}

/**
 * After it, the plan goes first and alone: OpenAdStudio says what is wrong with it before anything is cut or sent, and after
 * some tries takes one that is not right, which is then only shown. The drafts and the sketches of what is not filmed follow.
 */
async function planGoes(at) {
  await needTools();
  const { read } = planOf(at);
  if (!isActed(read.plan)) throw new UserError('creative/plan.json is not a plan of scenes. Write it as the brief shows it.');
  const files = { 'creative/plan.json': readFileSync(planFile(at), 'utf8') };
  const answer = await at.client.send({ files, uploads: [], reply: '', done: false }, { signal: at.signal });
  if (answer.ok === false) throw await notTaken(at, answer);
  if (read.problems.length) return { files, says: ['It was kept with what is wrong in it, so nothing was drawn and nothing of it can be filmed yet.'] };
  const { plan } = read;
  const film = studio.filmedScenes(plan, at.ws);
  const drawn = await drawnFor(at, plan, plan.hooks.filter((hook) => !hook.off && !film.includes(hook.id)).map((hook) => hook.id));
  return { ...drawn, files: { ...files, ...drawn.files } };
}

// ------------------------------------------------------------------ the brand

const logoHere = (at) => {
  const name = readJson(join(at.root, 'brand.json'))?.logo;
  return typeof name === 'string' && /^brand-logo\.(png|jpg|webp)$/.test(name) && existsSync(join(at.root, 'footage', name)) ? name : null;
};
const TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

/** The logo and what is known of the brand, as they are sent. */
const brandGoes = (at) => {
  const name = logoHere(at);
  const file = join(at.root, 'brand.json');
  return {
    files: existsSync(file) ? { 'brand.json': readFileSync(file, 'utf8') } : {},
    uploads: name ? [{ path: `footage/${name}`, file: join(at.root, 'footage', name), type: TYPES[name.split('.').at(-1)] }] : [],
  };
};

/** A picture the person names becomes the brand's logo, here and, with the next thing that is sent, on OpenAdStudio. */
export async function takeLogo(at, path) {
  const { bytes, type } = pictureAt(path);
  const ext = type.split('/')[1].replace('jpeg', 'jpg');
  const dir = join(at.root, 'footage');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const other of ['png', 'jpg', 'webp']) if (other !== ext) rmSync(join(dir, `${BRAND.logo}.${other}`), { force: true });
  copyFileSync(path, join(dir, `${BRAND.logo}.${ext}`));
  const before = readJson(join(at.root, 'brand.json')) ?? { version: 1, colors: [], fonts: [] };
  writeJson(join(at.root, 'brand.json'), { ...before, logo: `${BRAND.logo}.${ext}` });
  await indexFootage(at.ws, { signal: at.signal });
  at.save({ logo: true });
  return `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

/** The largest logo OpenAdStudio takes (cloud/jobs.mjs). */
const LOGO_BYTES = 4 * 1024 * 1024;

/** What a picture is, by what is in it and not by its name. Refuses what no video can use. */
export function pictureAt(path) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new UserError('Give the whole path of the picture.');
  if (!existsSync(path) || !statSync(path).isFile()) throw new UserError(`There is no file at ${path}.`);
  const bytes = statSync(path).size;
  const facts = bytes <= LOGO_BYTES ? pictureFacts(readFileSync(path)) : null;
  if (!facts) throw new UserError(`${path} cannot be the logo: it has to be a PNG, a JPG or a WebP of at most 4 MB. An SVG has to be saved as a PNG first.`);
  if (Math.max(facts.width, facts.height) > BRAND.logoSide) throw new UserError(`${path} is too large to be a logo: ${facts.width} by ${facts.height}. Save it with ${BRAND.logoSide} pixels a side at most.`);
  if (Math.min(facts.width, facts.height) < 32) throw new UserError(`${path} is too small for a video: ${facts.width} by ${facts.height}. The logo has to be at least 32 pixels each way, and better 300 or more.`);
  return { bytes, type: facts.type };
}

/** After the business is researched: the colours, the letters and the logo, read from its site by code. It never fails the research. */
async function brandAfter(at) {
  // The one they gave themselves is theirs, whatever the site shows.
  const mine = at.state.logo ? logoHere(at) : null;
  const kept = mine && readFileSync(join(at.root, 'footage', mine));
  const says = [];
  at.emit('Reading their colours, letters and logo from the site.');
  try {
    await at.aside(() => readBrandQuietly(at.ws, { signal: at.signal ? AbortSignal.any([at.signal, AbortSignal.timeout(90_000)]) : AbortSignal.timeout(90_000) }));
  } catch (error) {
    if (ends(at, error)) throw error;
    says.push('The colours and the logo could not be read from their site. If they have the logo as a picture, call add_file with it.');
  }
  if (kept) {
    const dir = join(at.root, 'footage');
    for (const ext of ['png', 'jpg', 'webp']) rmSync(join(dir, `${BRAND.logo}.${ext}`), { force: true });
    writeFileSync(join(dir, mine), kept, { mode: 0o600 });
    writeJson(join(at.root, 'brand.json'), { ...readJson(join(at.root, 'brand.json')), logo: mine });
  }
  return { ...brandGoes(at), says };
}

// ------------------------------------------------------------------ the second opinion

/** Lays the finished videos out as pictures, with their sound for an agent that can listen. */
async function layOutVideos(at) {
  await needTools();
  at.emit('Laying out the videos as pictures.');
  let count = 0;
  try {
    count = await prepareJudging(at.ws, { signal: at.signal, sound: at.hears });
  } catch (error) {
    if (ends(at, error) || !/no videos of this plan/.test(String(error?.message))) throw error;
  }
  if (!count) {
    // Nothing the agent does here changes that, so the work ends: left open, their page would say for half an hour that it goes on.
    const why = 'There is no finished video of the scenes as they are now, so there is nothing to give an opinion on.';
    await goes(at, {}, { failed: why });
    at.save({ done: true });
    throw new Over(`${why} Tell them, and call status of openadstudio-web: it says what comes next.`);
  }
  return {};
}

async function opinionGoes(at) {
  const texts = textsOf(at, STEPS['judge-creatives']);
  if (!normalizeJudge(JSON.parse(texts['creative/judge.json']), { films: true })) throw new UserError('creative/judge.json does not say what the brief asks: it needs `versions`, with one entry for each video (its `hook`, its `scores` and why). Write it as the brief shows it and call send again.');
  // The fingerprints of the videos it was given: the server stamps each opinion with them (judge.mjs checkJudge).
  return { files: { ...texts, 'creative/judge/index.json': readFileSync(join(at.root, 'creative', 'judge', 'index.json'), 'utf8') }, uploads: [], says: [] };
}

// ------------------------------------------------------------------ the finish

/** Another address for a film: the one it came with ends after a while. */
async function freshFilm(at, id) {
  const film = (await at.client.job({ signal: at.signal })).films?.find((one) => one.id === id);
  if (!film) throw new UserError('OpenAdStudio does not have that film any more.');
  return film.url;
}

/** The film of a scene as it is written now, without its ending: `.mp4` is the film, and `.json` what is known of it. */
const takeOf = (plan, id) => `creative/assets/take-${takeKey(plan, plan.hooks.find((hook) => hook.id === id))}`;

/** The films of `ids` that came with the work, in their place. `quietly`: only the ones there are, and one that does not come is no reason to stop. */
async function bringFilms(at, plan, ids, { quietly = false } = {}) {
  const due = ids.map((id) => ({ id, film: at.films.find((one) => one.id === id), file: join(at.root, ...`${takeOf(plan, id)}.mp4`.split('/')) })).filter(({ film, file }) => film && !existsSync(file));
  if (due.length) at.emit(due.length === 1 ? `Bringing the film of ${nameOf(plan.hooks.find((hook) => hook.id === due[0].id))}.` : `Bringing ${due.length} films.`);
  const missed = new Map();
  for (const { id, film, file } of due) {
    try {
      // The name is ours: the film of another take than the scene has now is not of this scene.
      if (at.mirror.place(film.path) !== file) throw new UserError('The film that came is not of this scene as it is now.');
      await at.client.bring(film, file, { signal: at.signal, fresh: () => freshFilm(at, id) });
    } catch (error) {
      if (ends(at, error)) throw error;
      if (!quietly) missed.set(id, firstLine(error));
    }
  }
  return missed;
}

/**
 * The listener's model, once for the whole computer (148 MB), so captions come on the word that is said. Never a reason to
 * stop: without it the words are timed by the script. Never brought by a test. Answers `{ ready, why }`: whether there is
 * one now, and why its file did not come.
 */
async function bringListener(at) {
  pointToListener();
  const state = await listenerState();
  // On our server it is there already, or it is not: it is never brought once for each piece of work.
  if (state !== 'missing' || process.env.NODE_TEST_CONTEXT || onServer()) return { ready: state === 'ready', why: null };
  const file = join(listenerDir(), LISTENER.file);
  at.emit(`Bringing the listener, once (${Math.round(LISTENER.bytes / 1e6)} MB): it hears each word, for the captions.`);
  try {
    mkdirSync(listenerDir(), { recursive: true, mode: 0o700 });
    await withLock(listenerDir(), async () => {
      if (!existsSync(file)) await bringFile(LISTENER, file, { signal: at.signal, redirect: 'follow' });
    }, { signal: at.signal });
    noteListener();
    return { ready: Boolean(pointToListener()), why: null };
  } catch (error) {
    if (ends(at, error)) throw error;
    at.emit('The listener could not be brought: the captions follow the script this time.');
    const why = error.reason ? `${error.reason}.` : firstLine(error);
    noteListener(why);
    return { ready: false, why };
  }
}

/** What a finished video goes with: what is written down of it, its pictures, and what was heard in its film. */
function videoFiles(at, plan, id) {
  const base = join(at.root, 'creative', 'out', id);
  const take = `${takeOf(plan, id)}.json`;
  const files = { [`creative/out/${id}.json`]: readFileSync(`${base}.json`, 'utf8') };
  if (existsSync(`${base}.check.json`)) files[`creative/out/${id}.check.json`] = readFileSync(`${base}.check.json`, 'utf8');
  // What was heard in the film: the next finish of it listens to nothing.
  if (existsSync(join(at.root, ...take.split('/')))) files[take] = readFileSync(join(at.root, ...take.split('/')), 'utf8');
  const uploads = [
    { path: `creative/out/${id}.mp4`, file: `${base}.mp4`, type: 'video/mp4' },
    { path: `creative/out/${id}.jpg`, file: `${base}.jpg`, type: 'image/jpeg' },
    { path: `creative/out/${id}-cover.jpg`, file: `${base}-cover.jpg`, type: 'image/jpeg' },
  ].filter(({ file }) => existsSync(file));
  return { files, uploads };
}

/** Sends one finished video as soon as it is cut: whatever happens to the next one, this one is there. */
async function videoGoes(at, plan, id) {
  const answer = await goes(at, videoFiles(at, plan, id), { done: false });
  if (!answer.ok) throw new UserError(`OpenAdStudio did not take it: ${(answer.problems ?? []).join(' ') || answer.text || 'it did not say why.'}`);
}

/** The plan that came with a finish. One with something wrong in it cannot be cut by anybody. */
function planThere(at) {
  const read = studio.readPlan(at.ws);
  if (!isActed(read?.plan) || read.problems.length) throw new UserError(`The plan that came cannot be finished${read?.problems?.length ? `: ${read.problems[0]}` : '.'}`);
  return read.plan;
}

// A film is cut by the agent itself, with its own tools (docs/web.md, "Who cuts the film"): here it is only given what it
// needs, told what is measured in what it made, and its video sent. One scene at a time.

/** The scene of this work whose film its agent cuts, or null: what is left of it is only to be drawn, or it is done where the agent is not. */
export const filmToCut = (at) => (at.far ? null : (at.options.hooks?.[0] ?? null));

/** Before a film is cut: the scenes that have no sketch are drawn and sent, the film is brought and listened to, and all of it is laid out in a folder of its own. */
async function layOutFilm(at) {
  await needTools();
  const plan = planThere(at);
  const id = filmToCut(at);
  const hook = plan.hooks.find((one) => one.id === id);
  /** Nothing the agent does changes that: the work ends, or their page would say for half an hour that it goes on. */
  const end = async (why) => {
    await goes(at, {}, { failed: why });
    at.save({ done: true });
    throw new Over(`${why} Tell them, and call status of openadstudio-web: it says what comes next.`);
  };
  if (!hook) await end('That scene is not in the plan any more.');
  const draw = (at.options.draw ?? []).filter((one) => plan.hooks.some((other) => other.id === one));
  if (draw.length && !at.state.drawn) {
    const drawn = await drawnFor(at, plan, draw);
    if (drawn.uploads.length) await goes(at, drawn, { done: false });
    at.save({ drawn: true });
  }
  const missed = await bringFilms(at, plan, [id]);
  if (missed.size) throw new UserError(`The film of ${nameOf(hook)} could not be brought: ${missed.get(id)} It is not lost: call begin again with the same ticket.`);
  const listener = await bringListener(at);
  at.emit(`Listening to ${nameOf(hook)} and laying out its frames.`);
  const cut = await studio.layOutFilm(id, { ws: at.ws, signal: at.signal });
  const heard = Array.isArray(readJson(join(at.root, ...`${takeOf(plan, id)}.json`.split('/')))?.heard);
  return { cut, deaf: heard ? null : `This computer could not listen to the film, so the brief gives the times of the script. ${listener?.why ? `The listener (${LISTENER_FILE}) could not be brought: ${listener.why}` : 'The tool doctor says what is missing.'} The film can be cut all the same: look at the mouths.` };
}

/** What a video is told by: another one made since is not the one that was looked at. */
const videoThere = async (at, id) => {
  const file = join(at.root, 'creative', 'cut', id, 'video.mp4');
  return existsSync(file) ? hashOf(file) : null;
};

/** How much of a line is heard in the video, in words. The listener does not know the names of products, so a part of one is no fault by itself. */
const heardOf = (match) => (match === null ? 'nobody could listen to it' : match >= 0.75 ? 'heard' : match >= 0.4 ? 'heard in part: a name the listener does not know, or a word that was cut' : 'NOT HEARD: listen to that stretch again');

/** What is measured in the video the agent made, and its frames, for it to look at. */
export async function checkFilm(at) {
  await needTools();
  const id = filmToCut(at);
  const seal = await videoThere(at, id);
  at.emit('Measuring the video and laying out its frames.');
  const look = await studio.lookAtFilm(id, { ws: at.ws, signal: at.signal });
  const { measures: m } = look;
  const span = (list) => list.map(({ from, to }) => `${from} to ${to} s`).join(', ');
  if (m) at.save({ looked: seal });
  const fails = look.findings.filter((one) => one.level === 'fail');
  return [
    look.problems.length ? `It cannot be sent as it is:\n${look.problems.map((text) => `- ${text}`).join('\n')}` : '',
    m ? `It lasts ${look.seconds} s, ${m.width}x${m.height}, ${m.fps} frames a second. Loudness ${m.loudness ?? 'not measured'} LUFS, highest peak ${m.peak ?? 'not measured'} dB. Silences over 1.5 s: ${m.silence?.length ? span(m.silence) : 'none'}. A picture that stands still: ${m.still?.length ? span(m.still) : 'none'}.` : '',
    look.findings.length ? `Checks:\n${some(look.findings.map(findingLine), 20).join('\n')}` : m ? 'The checks found nothing.' : '',
    look.lines.length ? `Where each line is in the video, and how much of it is heard:\n${look.lines.map((line) => `- ${line.start} s “${line.say}”: ${heardOf(line.match)}`).join('\n')}${look.heard ? `\nAll that is heard in it: “${look.heard.slice(0, 1500)}”` : ''}` : '',
    look.out?.length ? `Not in it: ${listed(look.out.map((line) => `“${line.say}”`))}.` : '',
    look.sheets.length ? `Its frames, two a second, with what TikTok leaves clear inside the red line. Open every one:\n${look.sheets.map((sheet) => `- ${sheet}`).join('\n')}` : '',
    look.problems.length || fails.length ? 'Put that right, make the video again and call check.' : 'What is measured is right. What it looks like only your eyes can say: look at it as the brief asks. When you would put your own money on it, call send.',
  ].filter(Boolean).join('\n\n');
}

/** What an agent's cut goes with, when it is one that can be taken and was looked at. */
async function filmGoes(at) {
  await needTools();
  const plan = planThere(at);
  const id = filmToCut(at);
  const seal = await videoThere(at, id);
  if (seal && at.state.looked !== seal) throw new UserError('Nobody has looked at this video yet. Call check, open its frames, and send it when it is right.');
  const look = await studio.lookAtFilm(id, { ws: at.ws, signal: at.signal });
  if (look.problems.length) throw new UserError(`It cannot be sent as it is:\n${look.problems.map((text) => `- ${text}`).join('\n')}\nPut that right, make the video again, call check, and then send.`);
  await studio.keepFilm(id, look, { ws: at.ws, signal: at.signal });
  return videoFiles(at, plan, id);
}

/** Finishes every film that is ready, one after the other, and draws the scenes that have no sketch. Needs nobody: it ends the work by itself. For the sketches, and for the workshop (docs/web.md): a film is cut by its owner's agent. */
export async function finishScenes(at) {
  await needTools();
  const plan = planThere(at);
  const known = (ids) => (Array.isArray(ids) ? ids : []).filter((id) => plan.hooks.some((hook) => hook.id === id));
  const [ids, draw] = [known(at.options.hooks), known(at.options.draw)];
  const failed = await bringFilms(at, plan, ids);
  const listener = ids.length ? await bringListener(at) : null;

  const done = [];
  for (const id of ids.filter((one) => !failed.has(one))) {
    const hook = plan.hooks.find((one) => one.id === id);
    at.signal?.throwIfAborted();
    try {
      at.emit(`Finishing ${nameOf(hook)}${ids.length > 1 ? ` (${ids.indexOf(id) + 1} of ${ids.length})` : ''}.`);
      await studio.finishScenes({ hooks: [id], ws: at.ws, signal: at.signal, emit: at.emit });
      await videoGoes(at, plan, id);
      done.push(id);
    } catch (error) {
      if (ends(at, error)) throw error;
      failed.set(id, firstLine(error));
    }
  }

  const drawn = draw.length ? await drawnFor(at, plan, draw) : { files: {}, uploads: [], says: [] };
  let sketched = draw.filter((id) => drawn.uploads.some(({ path }) => path === `creative/sketch/${sketchKey(plan.hooks.find((hook) => hook.id === id))}.mp4`));
  const why = [...[...failed].map(([id, text]) => `${id}: ${text}`), ...drawn.says];
  const named = (ids) => listed(ids.map((id) => nameOf(plan.hooks.find((hook) => hook.id === id))));
  // Whoever looks at a video whose words nobody could listen to has to know why its captions may be off.
  const unheard = done.filter((id) => !Array.isArray(readJson(join(at.root, ...`${takeOf(plan, id)}.json`.split('/')))?.heard));
  // Nobody is there to put anything right: what was taken stays, the rest is said, and the work ends either way.
  const end = (what) => {
    const nothing = !done.length && !sketched.length;
    if (nothing && !why.length) why.push('There was nothing to finish: the scenes are not in the plan any more.');
    const reply = [done.length ? `Finished ${named(done)}.` : '', sketched.length ? `Drew ${named(sketched)}.` : '', ...why.map((text) => `Not done: ${text}`)].filter(Boolean).join(' ').slice(0, 1500);
    return goes(at, what, { reply, failed: nothing ? why.join(' ').slice(0, 1000) : null });
  };
  let answer = await end(drawn);
  if (answer.ok === false) {
    why.push((answer.problems ?? []).join(' ') || answer.text || 'OpenAdStudio did not take the drawings.');
    sketched = [];
    answer = await end({});
  }
  at.save({ done: true });
  if (!done.length && !sketched.length) throw new UserError(`Nothing could be finished. ${why.join(' ')} The films are not lost: call status of openadstudio-web and try again.`);
  return [
    `${done.length ? `${done.length} ${done.length === 1 ? 'video is' : 'videos are'} finished and on their dashboard (${at.client.base}). ` : ''}${sketched.length ? `${sketched.length} ${sketched.length === 1 ? 'scene is' : 'scenes are'} drawn. ` : ''}Nothing was paid.`,
    ...done.map((id) => videoReport(at, plan, id)),
    ...(why.length ? [`Not done:\n${why.map((text) => `- ${text}`).join('\n')}`] : []),
    ...(unheard.length && onServer() ? [`Nobody could listen to ${named(unheard)}, so its captions follow the script and may come a little before or after the word.`] : unheard.length ? [`This computer could not listen to ${named(unheard)}, so the captions follow the script and may come a little before or after the word. ${listener?.why ? `The listener (${LISTENER_FILE}) could not be brought: ${listener.why}` : 'The tool doctor says what is missing.'} Once it can, call work of openadstudio-web with {"what":"finish"}: the captions go on the words, for nothing.`] : []),
    ...(answer.text ? [answer.text] : []),
    'Call status of openadstudio-web for what comes next.',
    ...(done.length ? ['Open the frames of each and look at them as somebody who has never seen it: words over a face, a caption that comes late, a card nobody can read. Tell them what you see, and that they can watch it on the dashboard.'] : []),
  ].join('\n\n');
}

function videoReport(at, plan, id) {
  const dir = join(at.root, 'creative', 'out');
  const video = readJson(join(dir, `${id}.json`)) ?? {};
  const findings = readJson(join(dir, `${id}.check.json`))?.findings ?? [];
  const sheets = (existsSync(join(dir, 'sheets')) ? readdirSync(join(dir, 'sheets')) : []).filter((name) => name.startsWith(`${id}-`) && /^\d+\.jpg$/.test(name.slice(id.length + 1))).sort();
  return [
    `${nameOf(plan.hooks.find((hook) => hook.id === id))} (${id}), ${video.seconds} s. The video: ${join(dir, `${id}.mp4`)}${sheets.length ? `\nIts frames: ${sheets.map((name) => join(dir, 'sheets', name)).join(', ')}` : ''}`,
    ...(findings.length ? some(findings.map((one) => findingLine(one)), 10) : ['- The checks found nothing.']),
  ].join('\n');
}

// ------------------------------------------------------------------ sending

/**
 * Sends what a piece of work leaves: the big files first, each to the address OpenAdStudio gives for it, and then the texts,
 * with the names of what came. The logo they gave goes with the next thing that is sent.
 */
export async function goes(at, { files = {}, uploads = [] }, { reply = '', done = true, failed = null } = {}) {
  const logo = at.state.logo && !files['brand.json'] ? brandGoes(at) : { files: {}, uploads: [] };
  // Two scenes that are drawn the same have one sketch between them, and it is sent once.
  const each = [...new Map([...uploads, ...logo.uploads].map((one) => [one.path, one])).values()];
  const sent = await sendFiles(at.client, each, { signal: at.signal, emit: at.emit, sent: at.sent });
  const answer = await at.client.send({ files: { ...logo.files, ...files }, uploads: sent, reply, done, ...(failed ? { failed } : {}) }, { signal: at.signal });
  // What was sent is used up, taken or not: OpenAdStudio says next time what it kept.
  at.sent.clear();
  // What it took it has: the next work that begins here does not find it as something nobody sent.
  if (answer.ok !== false) at.save({ logo: false, had: { ...at.state.had, ...Object.fromEntries(Object.entries({ ...logo.files, ...files }).map(([path, text]) => [path, hashText(text)])) } });
  return answer;
}

/** What each piece of work writes, what it cannot do without, and the helper's half before and after it. */
export const STEPS = {
  'research-business': { writes: ['business.json', 'business.md'], needs: ['business.json'], after: brandAfter },
  'research-competitors': { writes: ['competitors.proposed.json'], needs: ['competitors.proposed.json'] },
  'research-ads': { writes: ['patterns.json', 'patterns.md', 'ads/*.json'], needs: ['patterns.json'] },
  'plan-creatives': { writes: ['creative/plan.json'], needs: ['creative/plan.json'], draws: true, before: layOutAds, after: planGoes },
  // A change may be no change: a question is answered, and the plan goes back as it was.
  'revise-creatives': { writes: ['creative/plan.json'], draws: true, before: layOutAds, after: planGoes },
  'judge-creatives': { writes: ['creative/judge.json'], needs: ['creative/judge.json'], before: layOutVideos, after: opinionGoes },
  'review-results': { writes: ['results/review.json'], needs: ['results/review.json'] },
  // Its files are the video and what is said of it, in the folder of the scene (cut.mjs). With no film to cut, or where the agent cannot reach the files, nobody has to do anything.
  'finish-creatives': { writes: [], alone: (at) => (filmToCut(at) ? null : finishScenes), before: layOutFilm, look: checkFilm, after: filmGoes, works: (at) => [CUT.folder(filmToCut(at))] },
  // Out of the OpenAdStudio of this computer, and never through the folder the rest is done in (bring.mjs).
  'bring-business': { writes: [], brings: true },
};

/**
 * Why OpenAdStudio did not take what was sent, with what to do about it. A Stop pressed while it was being taken is answered as
 * not taken too, and then there is nothing to put right: OpenAdStudio is asked which of the two it is.
 */
async function notTaken(at, { text, problems }) {
  const stopped = await at.client.say(null, { signal: at.signal }).catch((error) => {
    if (ends(at, error)) throw error;
    return false;
  });
  if (stopped) return new Over(STOPPED);
  return new UserError(`OpenAdStudio did not take it yet.${text ? ` ${text}` : ''}\n${some(merged(problems ?? []).map((one) => `- ${one}`), 30).join('\n')}\nPut it right in the same files and call send again.`);
}

/** Sends the work: what the agent wrote, and what the helper drew from it. Answers what the server said. */
export async function sendWork(at, { reply }) {
  const step = STEPS[at.task];
  const texts = at.task === 'judge-creatives' || step.draws ? {} : textsOf(at, step);
  const after = (await step.after?.(at)) ?? {};
  const answer = await goes(at, { files: { ...texts, ...after.files }, uploads: after.uploads ?? [] }, { reply, done: true });
  if (answer.ok === false) throw await notTaken(at, answer);
  at.save({ done: true });
  return [`Done: “${at.title}” is on their dashboard.${answer.text ? ` ${answer.text}` : ''}`, ...(after.says ?? []), 'Tell them in few and plain words what you did. Then call status of openadstudio-web: it says what comes next.'].join('\n\n');
}
