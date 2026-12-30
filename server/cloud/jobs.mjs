// Brain work done from outside, in the web version (docs/web.md): what the person asks for on the page, the run their
// agent begins for it, the ticket that opens it from their computer, and what comes back from there.
//
// The agent may take hours and this process may be started again meanwhile, so nothing here lives only in memory. A run
// has a file of its own beside its record, `runs/<id>.job.json`: what it was asked for, what the server's half of the task
// has to remember (tasks.mjs `cloud`) and the hash of its ticket. What was asked on the page waits in the business's
// folder, `request.json`.
//
// What comes back is somebody else's writing: only the files each task may write (WRITES), read before anything is
// touched, and put back as it was when the task's own steps refuse it.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

import { heldBack } from '../agent.mjs';
import { normalizeBrand } from '../brand.mjs';
import { FILES, LAST, TEXTS } from '../brought.mjs';
import { readChat } from '../chat.mjs';
import { cloud, currentWorkspace, home, readJson, writeJson } from '../config.mjs';
import { normalizePlan, resolveModel } from '../creative.mjs';
import { dropUploads, kept, linkTo, needRoom, takeUpload, takes, uploadFor } from '../files.mjs';
import { footageDir, indexFootage, listFootage } from '../footage.mjs';
import { bestOfOurs } from '../ours.mjs';
import { busyRun, endOutside, getRun, noteOutside, resumeOutside, startOutside } from '../runs.mjs';
import { ACTED, isActed, leftOut, takeKey } from '../script.mjs';
import * as studio from '../studio.mjs';
import { NOT_ONLINE, laidOut, takenNames, taskOf, toldBefore } from '../tasks.mjs';
import { UserError, keptByWindows, listBusinesses, normalizeBusiness, normalizePatterns, readAds, readCompetitors, readInputs, readWorkspace, workspaceDir } from '../workspace.mjs';
import * as coming from './bring.mjs';

/** The oldest of what draws that can do this server's work: a workshop that was left behind (helper/index.mjs beginWork). What comes in a folder is always of now. */
export const LEAST_HELPER = '0.3.0';

const HOUR = 3_600_000;
/** How long a ticket is good for, and how long nobody may be heard of before the work is given up. After a restart there are ten minutes more, at least. */
const LIMITS = { ticket: 6 * HOUR, silent: 90 * 60_000, again: 10 * 60_000 };
/** How long an address of a file given to what draws is good for: it asks for the job again when one is over. */
const LINK_SECONDS = 2 * 3600;
/** How long the file of a run that is over stays, for whoever asks once more with its ticket. */
const LEFT_MS = 48 * HOUR;
/** Times a plan with something wrong is sent back before it is kept as it is: the page says what is wrong and nothing can be paid for. */
const SENT_BACK = 3;
/** The most a text may have in KB, and one ad among them: well over the largest one there has been (a plan with the twelve scenes it may hold, each drawn in detail, has about 360). One of a business that is brought: what fits in a request. How many texts such a business may come with: up to five are written of each film, so there is place for hundreds. How many ads one work may leave, and how many lines on the page. */
const MOST = { text: 700, ad: 40, brought: 900, texts: 2000, ads: 60, lines: 500 };
/** The work that brings a business from the OpenAdStudio of their computer (bring.mjs): it goes to a folder of its own (`job.into`) and not to the one that is open. */
const BRING = 'bring-business';
/** A business that comes brings ads and films with it, so it is for whoever all of it is of, and never for who they let in. */
const NOT_THEIRS = 'Only whoever these ads are of can bring a business here.';

/** This ticket is good for nothing any more; the message says why, to the agent. */
export class Over extends Error {}

const STILL_THERE = 'What was made for it is still where it was made: begin it again and go on from it.';
const OVER = {
  page: 'They stopped this on the dashboard, and nothing of it was kept.',
  agent: 'This was stopped by an agent of theirs, and nothing of it was kept.',
  silent: `Nobody was heard of for an hour and a half, so this was given up. ${STILL_THERE}`,
  late: `Its six hours are over, so this was given up. ${STILL_THERE}`,
  failed: 'This was given up: it could not be done.',
  lost: 'OpenAdStudio was restarted and lost this.',
  done: 'This is done already.',
  unknown: 'That ticket is over. Call work of openadstudio-web for a new one.',
};
/** What is said of a job that is over: the videos that had come by then stay. */
const overOf = ({ how, came }) => (OVER[how] ?? OVER.unknown).replace(', and nothing of it was kept.', (all) => (came?.length ? `. What had come by then was kept: the video of ${listed(came)}.` : all));

const sha = (data) => createHash('sha256').update(data).digest('hex');
const now = () => new Date().toISOString();
const listed = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join(''));

// ---------------------------------------------------------------- what the person asks for on the page

const requestFile = (ws) => join(workspaceDir(ws), 'request.json');
/** What they can ask for that has no brief and no ticket: their agent does it on their own site, with a tool, and says so there. */
const ON_THEIR_SITE = { 'count-results': 'Count what your ads bring' };
export const isBySite = (task) => typeof task === 'string' && Object.hasOwn(ON_THEIR_SITE, task);
const readRequest = (ws) => {
  const request = readJson(requestFile(ws));
  return request && (taskOf(request.task)?.cloud || isBySite(request.task)) ? request : null;
};
const shownRequest = ({ id, task, title, words, at }) => ({ id, task, title, words, at });

/** What waits on the page for the person's agent, in a list as the page is given it: one at most. */
export const requestsOf = (ws = currentWorkspace()) => [readRequest(ws)].filter(Boolean).map(shownRequest);

/** Whether a task of the brain can be done from outside, as things are: only on a plan of filmed scenes, if there is one. */
function online(taskId, options, ws) {
  const plan = ['revise-creatives', 'judge-creatives'].includes(taskId) ? studio.readPlan(ws)?.plan : null;
  if (!taskOf(taskId)?.cloud || options.from === 'video' || (plan && !isActed(plan))) throw Object.assign(new UserError(NOT_ONLINE), { http: 404 });
}

/** Keeps what the person asks for until their agent takes it up. It takes the place of what was waiting. */
export async function askFor(taskId, options = {}, ws = currentWorkspace(), { who = null } = {}) {
  if (who && taskId === BRING) throw new UserError(NOT_THEIRS);
  const task = isBySite(taskId) ? { title: ON_THEIR_SITE[taskId] } : taskOf(taskId);
  if (!isBySite(taskId)) {
    online(taskId, options, ws);
    const notReady = await task.ready(readWorkspace(ws), options);
    if (notReady) throw new UserError(notReady);
  }
  const request = { id: randomBytes(6).toString('hex'), task: taskId, title: task.title, words: options.message?.text ?? options.wishes ?? null, at: now(), options };
  writeJson(requestFile(ws), request);
  return shownRequest(request);
}

/** Why what waits cannot be done any more, or null: things may have changed since they asked. */
async function outOfDate(request, ws) {
  try {
    online(request.task, request.options, ws);
    return await taskOf(request.task).ready(readWorkspace(ws), request.options);
  } catch (error) {
    if (error instanceof UserError) return error.message;
    throw error;
  }
}

export function dropRequest(id, ws = currentWorkspace()) {
  if (readRequest(ws)?.id !== id) throw new UserError('That is not waiting any more.');
  rmSync(requestFile(ws), { force: true });
}

// ---------------------------------------------------------------- jobs

const runsDir = () => join(home(), 'runs');
const jobFile = (run) => join(runsDir(), `${run}.job.json`);
/** The jobs this process holds, by their run: the one being done, and the ones that ended here. */
const jobs = new Map();
/** What a job keeps on disk: not what only this process needs. */
export const saveJob = (job) => {
  const { timer: _, sending: __, stopping: ___, least: ____, ...written } = job;
  job.saved = Date.now();
  writeJson(jobFile(job.run), { ...written, saved: undefined });
};
const stepsOf = (job) => taskOf(job.task)?.cloud ?? {};

/** Crockford's base 32: nothing in it is taken for something else when somebody reads it aloud. */
const LETTERS = '0123456789abcdefghjkmnpqrstvwxyz';
const newTicket = () => `${cloud().person}-${[...randomBytes(20)].map((byte) => LETTERS[byte & 31]).join('')}`;
const plainTicket = (value) => String(value ?? '').trim().toLowerCase();

/** Who is in, as the gateway last said: `{ agents, guests }`, or null when it has not yet. */
let inside = null;
/** Whether an agent, `by` its id, is still connected, and whoever let it in, `who` when that is a guest, may still do work here. */
const isIn = ({ who, by }) => !inside || ((!who || inside.guests.some(({ id, role }) => id === who && role !== 'see')) && (!by || inside.agents.some(({ id }) => id === by)));
const OUT = 'This agent is not connected any more, so nothing was begun.';

/** Which of the two brains an agent is, by the name it gave when it signed in; the page draws its mark with it. */
const engineOf = (name) => (/codex|chatgpt|openai/i.test(name ?? '') ? 'codex' : /claude/i.test(name ?? '') ? 'claude' : 'agent');

/**
 * Begins a piece of work for the agent that asked: `{ run, ticket }`. `asked`: what the person asked for on the page, with
 * their words and choices, which is not waiting any more from then on. The ticket is told this once and never kept. `by` is
 * the id of that agent, and `who` the guest it works for, if any. `alone`: OpenAdStudio does it by itself, in its workshop
 * (routes.mjs finishByItself).
 */
export async function beginJob({ task: taskId = null, options = {}, agent = null, by = null, who = null, asked = false, alone = false, onStart = null }) {
  if (!isIn({ who, by })) throw new UserError(OUT);
  const ws = currentWorkspace();
  const request = asked ? readRequest(ws) : null;
  if (!request && begunBefore({ task: taskId, options, agent, who, asked })) return goOn(jobNow(), agent, by);
  const open = request ? null : jobNow();
  // Nobody has to do it: whoever asked for it only waits.
  if (open?.alone && taskId === open.task) return { run: getRun(open.run).run };
  if (open?.alone) throw new UserError(`OpenAdStudio is cutting what is filmed by itself, which takes a few minutes. Call wait {"run":"${open.run}"}, and then this again.`);
  if (open) {
    const { title } = taskOf(open.task);
    const minutes = Math.round((Date.now() - Date.parse(open.begun_at)) / 60_000);
    throw new UserError(`“${title}” is not handed over yet: ${getRun(open.run)?.run?.agent ?? 'an agent of theirs'} began it ${minutes ? `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago` : 'a moment ago'}. One piece of work goes at a time. If nobody is on it any more, end it first: stop {"run":"${open.run}"}`);
  }
  if (asked && !request) throw new UserError('Nothing they asked for on the dashboard is waiting. Call status of openadstudio-web: it says what comes next.');
  if (request && isBySite(request.task)) throw new UserError('What they asked for on the dashboard is done on their own site, with no ticket. Call: conversion {"action":"see"}');
  if (request && taskId && request.task !== taskId) throw new UserError(`What they asked for on the dashboard is something else: ${request.title}. Call status of openadstudio-web: it says how to begin it.`);
  const stale = request && !busyRun() ? await outOfDate(request, ws) : null;
  if (stale) {
    // Left there, it would be the first thing to do for ever.
    dropRequest(request.id, ws);
    throw new UserError(`${stale} So what they asked for on the dashboard cannot be done as things are, and does not wait any more. Tell them, and call status.`);
  }
  const id = request?.task ?? taskId;
  if (who && id === BRING) throw new UserError(NOT_THEIRS);
  const given = request?.options ?? options;
  online(id, given, ws);
  const task = taskOf(id);
  const ticket = newTicket();
  const engine = alone ? 'openads' : engineOf(agent);
  let job = null;
  const run = await startOutside({
    task: id,
    options: given,
    engine,
    agent,
    alone,
    onStart,
    undo,
    prepare: async (runId) => {
      const held = (await task.cloud.before?.(given)) ?? {};
      job = { run: runId, ...(who ? { who } : {}), ...(alone ? { alone: true } : {}), task: id, business: ws, options: id === 'finish-creatives' ? held : given, given, ticket: sha(ticket), ...(by ? { by: { [sha(ticket)]: by } } : {}), begun_at: now(), heard_at: now(), ends_at: new Date(Date.now() + LIMITS.ticket).toISOString(), engine, held, wrote: [], refused: 0, request, ended: null };
      try {
        saveJob(job);
      } catch (error) {
        await task.cloud.failed?.(given, held, { engine, run: runId, why: null });
        throw error;
      }
    },
  });
  jobs.set(run.id, job);
  // What goes before it takes a while, and whoever asked may have been put out meanwhile. What the owner asked for waits on.
  if (!isIn({ who, by })) {
    stopJob(job, 'page');
    throw new UserError(OUT);
  }
  if (request) rmSync(requestFile(ws), { force: true });
  watchOver(job);
  return { run, ticket, ...folderFor(job) };
}

/** The scene whose film a piece of work cuts, or null when it is for something else. */
export const filmOf = (job) => (job.task === 'finish-creatives' && !job.alone ? (job.options.hooks[0] ?? null) : null);
/** The work that is drawn: it takes the one program there is of ours, which comes in the folder (cloud/program.mjs). */
export const isDrawn = (job) => !job.alone && (['plan-creatives', 'revise-creatives', BRING].includes(job.task) || (job.task === 'finish-creatives' && !filmOf(job)));
/**
 * Where on their computer it is to be done: a folder of its own for each kind of work, and always the same for the same
 * scene, so a change begins from the files of before. `runs`: it begins with a command.
 */
const folderFor = (job) => (job.alone ? {} : { folder: `openadstudio-work/${filmOf(job) ? `video-${filmOf(job)}` : isDrawn(job) ? 'scenes' : job.task}`, ...(isDrawn(job) ? { runs: true } : {}) });

/**
 * The work in progress when it is what an agent asks for: begun before, in a window that was closed or by a session that
 * ended halfway. Only for the same program: another one may be at it right now. With `asked` it is whatever is in progress,
 * as status names it.
 */
function begunBefore({ task, options, agent, who, asked }) {
  const job = jobNow();
  const run = job ? getRun(job.run)?.run : null;
  if (run?.status !== 'running' || job.sending || job.stopping || (run.agent ?? null) !== agent || (job.who ?? null) !== who) return null;
  if (asked) return !task || task === job.task ? job : null;
  const given = job.given ?? job.options;
  const same = ([name, value]) => (name === 'message' ? value?.text === given.message?.text : JSON.stringify(value) === JSON.stringify(given[name]));
  return task === job.task && Object.entries(options).every(same) ? job : null;
}

/** Another ticket for work that was begun: what was written for it is in their folder, and it goes on from there. The one from before is still good, for whoever has it. */
function goOn(job, agent, by) {
  const ticket = newTicket();
  job.older = [job.ticket, ...(job.older ?? [])].slice(0, 5);
  job.ticket = sha(ticket);
  if (by) job.by = { ...job.by, [job.ticket]: by };
  job.heard_at = now();
  saveJob(job);
  noteOutside(job.run, `${agent ?? 'Your agent'} took it up again.`);
  return { run: getRun(job.run).run, ticket, again: true, ...folderFor(job) };
}

/**
 * Takes up, when the process starts, what was being done outside when the one before it ended, and says how the rest
 * ended. Files of what was over long ago go away.
 */
export function resumeJobs() {
  const names = existsSync(runsDir()) ? readdirSync(runsDir()) : [];
  for (const name of names.filter((one) => one.endsWith('.job.json'))) {
    const job = readJson(join(runsDir(), name));
    const run = job && !job.ended ? getRun(job.run)?.run : null;
    if (jobs.has(job?.run)) continue;
    if (run?.status === 'running' && !jobNow()) {
      resumeOutside(run, { undo });
      job.least = Date.now() + LIMITS.again;
      jobs.set(job.run, job);
      watchOver(job);
    } else if (!job?.ended || Date.now() - Date.parse(job.ended.at) > LEFT_MS) rmSync(join(runsDir(), name), { force: true });
  }
  for (const name of names.filter((one) => one.endsWith('.json') && !one.endsWith('.job.json'))) {
    const run = readJson(join(runsDir(), name));
    if (run?.outside && run.status === 'running' && !jobs.has(run.id)) endOutside(run, { status: 'failed', error: 'OpenAdStudio was restarted and lost this piece of work. Ask for it again.' });
  }
}

/** Gives a job up when nobody was heard of for too long, or its ticket is over. */
function watchOver(job) {
  clearTimeout(job.timer);
  const silentAt = Math.max(Date.parse(job.heard_at) + LIMITS.silent, job.least ?? 0);
  const endsAt = Date.parse(job.ends_at);
  job.timer = setTimeout(() => {
    if (job.ended) return;
    // Something of theirs is being read right now: they are heard of when that is over.
    if (job.sending || Date.now() < Math.min(Math.max(Date.parse(job.heard_at) + LIMITS.silent, job.least ?? 0), endsAt)) return watchOver(job);
    const how = Date.now() >= endsAt ? 'late' : 'silent';
    endJob(job, { status: 'failed', error: how === 'late' ? 'This took longer than six hours and was stopped.' : job.alone ? UNDONE : 'Your agent stopped answering.' }, { how, back: true });
  }, Math.max(1000, Math.min(silentAt, endsAt) - Date.now()));
  job.timer.unref();
}

const UNDONE = 'What cuts the videos stopped halfway.';
/** What OpenAdStudio was doing by itself could not be done: nothing waits for it any more, and it is tried again later (routes.mjs). */
export function giveUp() {
  const job = jobNow();
  if (job?.alone && !job.sending) endJob(job, { status: 'failed', error: UNDONE }, { how: 'failed' });
}

/** Every call with its ticket is a sign of life. It is written down now and then, for whoever comes after a restart. */
function heard(job) {
  job.heard_at = now();
  if (Date.now() - (job.saved ?? 0) > 30_000) saveJob(job);
}

/** The job of a ticket, alive; throws Over for any other. `again`: one that ended is answered too, for a call that is repeated. */
export function jobOf(ticket, { again = false } = {}) {
  const hash = Buffer.from(sha(plainTicket(ticket)));
  const mine = (job) => [job?.ticket, ...(job?.older ?? [])].some((one) => typeof one === 'string' && one.length === hash.length && timingSafeEqual(Buffer.from(one), hash));
  let job = [...jobs.values()].find(mine);
  if (!job && existsSync(runsDir())) job = readdirSync(runsDir()).filter((name) => name.endsWith('.job.json')).map((name) => readJson(join(runsDir(), name))).find(mine);
  if (!job) throw new Over(OVER.unknown);
  if (job.ended && !again) throw new Over(overOf(job.ended));
  if (job.ended) return job;
  // Whoever gives it up in time (watchOver) may not have come to it yet, as when this process has just begun.
  if (!(Date.parse(job.ends_at) > Date.now())) throw new Over(OVER.late);
  if (job.who && job.task === BRING) throw new Over(NOT_THEIRS);
  heard(job);
  return job;
}

/** Whether a ticket was given here, for work that goes on or that ended not long ago: what came of that can still be looked at. */
export function wasGiven(ticket) {
  try {
    return Boolean(jobOf(ticket, { again: true }));
  } catch (error) {
    if (error instanceof Over) return false;
    throw error;
  }
}

/** What is told of the job the person's agent is on now, for the page and the agent's status: null with none. */
export const jobNow = () => [...jobs.values()].find((job) => !job.ended) ?? null;

/**
 * Who is in from now on: the agents that are connected, `{ id }`, and the people they let in, `{ id, role }`. The tickets of
 * anybody else are over, because they would go on working for hours, and so is the work when none is left.
 */
export function onlyThese(said) {
  inside = said;
  const job = jobNow();
  if (!job) return;
  const all = [job.ticket, ...(job.older ?? [])];
  const left = all.filter((ticket) => isIn({ who: job.who, by: job.by?.[ticket] }));
  if (left.length === all.length) return;
  if (left.length) {
    [job.ticket, ...job.older] = left;
    saveJob(job);
  } else if (job.sending) job.stopping = 'page';
  else stopJob(job, 'page');
}

/** What somebody pressing Stop, here or in another window of the agent, does to the run: at once, or when what is being read now has been put in its place. */
function undo(run, { by }) {
  const job = jobs.get(run.id);
  if (!job) return endOutside(run, { status: 'cancelled', stopped_by: by ?? 'page' });
  if (job.sending) job.stopping = by ?? 'page';
  else stopJob(job, by ?? 'page');
}

const stopJob = (job, by) => endJob(job, { status: 'cancelled', stopped_by: by }, { how: by === 'agent' ? 'agent' : 'page' });

/**
 * Ends the run of a job. One that did not go well leaves nothing of itself: the task's own undoing runs, and with `back`
 * what the person had asked for waits on the page again, unless they have asked for something else since.
 */
function endJob(job, outcome, { how, back = false, answer = null } = {}) {
  clearTimeout(job.timer);
  if (outcome.status !== 'succeeded') {
    const why = outcome.status === 'cancelled' ? (how === 'agent' ? 'It was stopped from your agent.' : 'You stopped it before your agent answered.') : outcome.error;
    quietly(() => stepsOf(job).failed?.(job.options, job.held, { engine: job.engine, run: job.run, why }));
    if (back && job.request && !existsSync(requestFile(job.business))) quietly(() => writeJson(requestFile(job.business), job.request));
  }
  job.ended = { how, at: now(), ...(job.came?.length ? { came: job.came } : {}), ...(answer ? { answer } : {}) };
  const { run, task, business, ticket, older, ended } = job;
  writeJson(jobFile(run), { run, task, business, ticket, older, ended });
  const record = getRun(run)?.run;
  if (record) endOutside(record, outcome);
  dropUploads(run).catch(() => {});
  // Somebody who stops it wants nothing of it here. One that was cut off waits to be gone on with.
  if (job.into && ['page', 'agent'].includes(how)) coming.drop(job.into).catch((error) => console.error(error));
}

/** An undoing that fails is said in the log and stops nothing else. */
function quietly(work) {
  try {
    return work();
  } catch (error) {
    console.error(error);
    return null;
  }
}

// ---------------------------------------------------------------- what whoever does it is given

/** The text files the brief and the checks read, and the ones a fingerprint is worked out from. What fal and TikTok were asked, and what was paid, stays here. */
const READS = [
  /^(?:inputs|business|brand|competitors|patterns|conversion)\.json$/,
  /^(?:business|patterns)\.md$/,
  /^ads\/[\w-]+\.json$/,
  /^footage\/index\.json$/,
  /^creative\/(?:plan|chat|judge|choices)\.json$/,
  /^creative\/(?:out|draft)\/[a-z0-9-]+(?:\.check)?\.json$/,
  /^creative\/assets\/take-[0-9a-f]+\.json$/,
  /^launch\/launch\.json$/,
  /^launch\/history\/[\w.-]+\.json$/,
  /^results\/[\w-]+\.json$/,
];
const FOLDERS = ['', 'ads', 'footage', 'creative', 'creative/out', 'creative/draft', 'creative/assets', 'launch', 'launch/history', 'results'];

/** Whether a file of this name can go to somebody's computer: one Windows keeps for itself is refused on any of them, and with it the whole work (helper/mirror.mjs placeIn). */
const fits = (path) => !path.split('/').some(keptByWindows);

function textFiles(dir) {
  const paths = FOLDERS.flatMap((folder) => (existsSync(join(dir, folder)) ? readdirSync(join(dir, folder)) : []).map((name) => (folder ? `${folder}/${name}` : name)));
  return paths.filter((path) => !path.endsWith('.kept.json') && fits(path) && READS.some((one) => one.test(path))).flatMap((path) => {
    let text = quietly(() => readFileSync(join(dir, path), 'utf8'));
    if (text === null) return [];
    // Where fal keeps a film is between fal and this server: with it, whoever looked for the film there would ask fal.
    if (path.startsWith('creative/assets/')) {
      const { url: _, ...record } = readJson(join(dir, path)) ?? {};
      text = `${JSON.stringify(record, null, 2)}\n`;
    }
    return [{ path, sha256: sha(text), bytes: Buffer.byteLength(text), text }];
  });
}

async function hashOf(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** A picture or a video of the business by an address it can be brought from, or null when it is not here. */
async function byAddress(dir, file) {
  const there = kept(file);
  if (!there) return null;
  return { path: relative(dir, file).split(sep).join('/'), sha256: there.sha256 ?? (await hashOf(file)), bytes: there.bytes, url: await linkTo(file, { seconds: LINK_SECONDS }) };
}

/**
 * The pictures and videos a task looks at, by their place: the logo always, the ad of theirs that works best for a new plan
 * and an opinion, the videos for an opinion, and for a film that is cut again, the video there is of that very film.
 */
function looksAt(job, dir) {
  const files = listFootage(job.business).filter((file) => file.kind === 'image').map((file) => join(footageDir(job.business), file.name));
  if (['plan-creatives', 'judge-creatives'].includes(job.task)) files.push(bestOfOurs(job.business)?.file);
  if (job.task === 'judge-creatives') {
    const out = leftOut(studio.readPlan(job.business)?.plan);
    for (const video of studio.madeVideos(job.business)) if (video.current && !out.has(video.hook)) files.push(join(dir, 'creative', 'out', `${video.hook}.mp4`));
  }
  if (job.task === 'finish-creatives' && !job.alone) {
    const plan = studio.readPlan(job.business)?.plan;
    const base = (hook) => join(dir, 'creative', 'out', hook.id);
    for (const hook of plan?.hooks ?? []) if (job.options.hooks.includes(hook.id) && readJson(`${base(hook)}.json`)?.take === takeKey(plan, hook)) files.push(`${base(hook)}.mp4`);
  }
  return [...new Set(files.filter(Boolean))];
}

/** The films a task cuts over: of the scenes to finish and, in a change, of every scene that is filmed, so its new captions are seen on the real faces. */
async function filmsOf(job, dir, plan) {
  const hooks = job.task === 'revise-creatives' ? (plan?.hooks ?? []) : job.task === 'finish-creatives' ? (plan?.hooks ?? []).filter((hook) => job.options.hooks.includes(hook.id)) : [];
  const films = [];
  for (const hook of hooks) {
    const take = takeKey(plan, hook);
    const film = await byAddress(dir, join(dir, 'creative', 'assets', `take-${take}.mp4`));
    if (film) films.push({ id: hook.id, take, ...film });
  }
  return films;
}

/** What the folder of a piece of work that is only read and written holds of the business: `[{ path, text | file }]`. */
export function filesFor(job) {
  const dir = workspaceDir(job.business);
  // What a program works out a video from says nothing to whoever reads.
  const texts = textFiles(dir).filter(({ path }) => !/^creative\/(?:assets|out|draft)\//.test(path)).map(({ path, text }) => ({ path, text }));
  return [...texts, ...looksAt(job, dir).filter((file) => kept(file)).map((file) => ({ path: relative(dir, file).split(sep).join('/'), file }))];
}

/** What whoever gives an opinion was given to look at. The program that draws writes it by itself; in a folder it is the server's (folder.mjs). */
const LAID = 'creative/judge/index.json';
/** What is wrong with one text of a piece of work, in words, or null: whether it may write it, and what it has to be. */
export const faultIn = (job, path, text) => (job.laid && path === LAID ? `${LAID} is what you were given to look at, and it stays as it is.` : readSent(job, { files: { [path]: text } }).wrong[0] ?? null);

const toldOf = (job) => ({ run: job.run, task: job.task, title: taskOf(job.task).title, business: job.business, options: job.options, helper: LEAST_HELPER });

/** What the brief of a piece of work says that is not in its files: what they gave first, the day, and the plan before this one. */
export function promptOf(job) {
  const plan = studio.readPlan(job.business)?.plan ?? null;
  const planning = job.task === 'plan-creatives';
  return { inputs: readInputs(job.business), options: job.options, today: now().slice(0, 10), uploadPost: false, taken: planning ? takenNames(null, studio.rawPlan(job.business)) : takenNames(plan), before: planning ? toldBefore(job.held?.plan) : [] };
}

/** The answer of `GET /helper/job`: the work, the files of the business it needs, and the films it cuts over. */
export async function describeJob(job) {
  // Of what is here it needs nothing.
  if (job.task === BRING) return { job: toldOf(job), files: [], prompt: {}, films: [] };
  const dir = workspaceDir(job.business);
  const plan = studio.readPlan(job.business)?.plan ?? null;
  const films = await filmsOf(job, dir, plan);
  const pictures = [];
  for (const file of looksAt(job, dir)) pictures.push(await byAddress(dir, file));
  return {
    job: toldOf(job),
    files: [...textFiles(dir), ...pictures.filter(Boolean)],
    prompt: promptOf(job),
    films,
  };
}

/** A line of the agent's on the page. Answers whether the person stopped the work, which is how the agent gets to know. */
export function sayFor(ticket, text) {
  const job = jobOf(ticket, { again: true });
  if (job.ended) {
    if (['page', 'agent'].includes(job.ended.how)) return { stop: true };
    throw new Over(overOf(job.ended));
  }
  const line = String(text ?? '').trim();
  job.lines = (job.lines ?? 0) + (line ? 1 : 0);
  if (line && job.lines <= MOST.lines) noteOutside(job.run, line);
  return { stop: Boolean(job.stopping) };
}

// ---------------------------------------------------------------- what may come back

const SCENE = '[a-z0-9-]{1,40}';
const DRAWN = [/^creative\/sketch\/[0-9a-f]{8,64}\.mp4$/, new RegExp(`^creative/draft/${SCENE}\\.(?:mp4|jpg|json|check\\.json)$`)];
/** What a task may write, by its path in the business's folder. */
export const WRITES = {
  'research-business': [/^business\.(?:json|md)$/],
  'research-competitors': [/^competitors\.proposed\.json$/],
  'research-ads': [/^ads\/[A-Za-z0-9][\w-]{0,100}\.json$/, /^patterns\.(?:json|md)$/],
  'plan-creatives': [/^creative\/plan\.json$/, ...DRAWN],
  'revise-creatives': [/^creative\/plan\.json$/, ...DRAWN],
  'judge-creatives': [/^creative\/judge\.json$/, /^creative\/judge\/index\.json$/],
  'review-results': [/^results\/review\.json$/],
  'finish-creatives': [new RegExp(`^creative/out/(?:${SCENE}\\.(?:mp4|jpg|json|check\\.json)|${SCENE}-cover\\.jpg)$`), /^creative\/assets\/take-[0-9a-f]{8,64}\.json$/, ...DRAWN],
};
/** A business that is brought: every file of it, in the folder of its own that it comes to. */
const BROUGHT = [...FILES, ...TEXTS, new RegExp(`^(?:${LAST.map((path) => path.replace('.', '\\.')).join('|')})$`)];
/** With any task: the brand's logo, which is found on their site or given by hand. */
const BRAND = [/^brand\.json$/, /^footage\/brand-logo\.(?:png|jpg|webp)$/];
// One that no computer could take back is not let in: that business would never open there again.
const mayWrite = (job, path) => typeof path === 'string' && fits(path) && (job.task === BRING ? BROUGHT : [...(WRITES[job.task] ?? []), ...BRAND]).some((one) => one.test(path));

/** Where each file is to be sent. One that is here already, to the byte, is left out: it is not sent again. */
export async function placesFor(job, files) {
  if (!Array.isArray(files) || !files.length || files.length > 60) throw new UserError('Say which files, up to 60 at a time.');
  if (job.task === BRING && !job.into) throw new UserError(NOT_SAID);
  const dir = workspaceDir(job.business);
  const puts = [];
  for (const { path, bytes, sha256, type } of files) {
    if (!mayWrite(job, path)) throw new UserError(`This work does not send ${String(path).slice(0, 120)}.`);
    const file = job.into ? coming.placeOf(job.into, path) : join(dir, path);
    if (kept(file)?.sha256 === sha256) continue;
    puts.push({ path, ...(await uploadFor(file, { bytes, type, sha256, run: job.run })) });
  }
  return { puts };
}

/** What is wrong with a plan of scenes, without keeping it: the same reading and the same checks the page gives it once it is kept. */
export function checkFor(job, raw) {
  if (!['plan-creatives', 'revise-creatives'].includes(job.task)) throw new UserError('This work has no plan to check.');
  const ws = job.business;
  const read = raw && typeof raw === 'object' && !Array.isArray(raw) ? normalizePlan({ ...raw, kind: ACTED, version: 3 }, listFootage(ws)) : null;
  if (!read?.plan.hooks.length) return { problems: ['creative/plan.json is not a plan of scenes: it needs a list called hooks, with a scene in it.'], warnings: [], checks: [], films: [] };
  const { plan } = read;
  const model = resolveModel(plan, read.modelled_on, { ads: readAds(ws), patterns: normalizePatterns(readJson(join(workspaceDir(ws), 'patterns.json'))), competitors: readCompetitors(ws).competitors, ran: studio.launchedNames(ws) });
  // The free drafts are sent by the name of their scene, so a name that is taken is put right there, not changed here.
  const own = job.task === 'revise-creatives' ? (normalizePlan(job.held.plan)?.plan.hooks ?? []).map((hook) => hook.id) : [];
  const taken = takenNames(plan, job.task === 'plan-creatives' ? job.held.plan || null : null).filter((name) => !own.includes(name));
  const names = plan.hooks.filter((hook) => taken.includes(hook.id)).map((hook) => `The id \`${hook.id}\` belongs to an ad or a video that is there already. Give that scene another one.`);
  // The still of a finished video at its full size is `<scene>-cover.jpg`: a scene called that beside it would write the same file.
  names.push(...plan.hooks.filter((hook) => plan.hooks.some(({ id }) => hook.id === `${id}-cover`)).map((hook) => `The id \`${hook.id}\` is too close to the one of another scene. Give that scene another one.`));
  const silent = plan.hooks.some((hook) => hook.lines.length) ? [] : ['Nobody says anything in any scene: write their lines.'];
  const price = studio.filmPrice();
  return {
    problems: [...new Set([...read.problems, ...model.problems, ...names, ...silent])],
    warnings: [...new Set([...(read.notes ?? []), ...model.warnings])],
    checks: studio.planChecks(plan, ws).map(({ id, level, film, shot, at, what, fix }) => ({ id, level, ...((film ?? shot) ? { scene: film ?? shot } : {}), ...(Number.isFinite(at) ? { at } : {}), what, ...(fix ? { fix } : {}) })),
    films: plan.hooks.map((hook) => ({ id: hook.id, usd: Math.round(hook.seconds * price * 100) / 100 })),
  };
}

// ---------------------------------------------------------------- what comes back

/**
 * The answer of `POST /helper/send`: puts what came in its place, does the server's half of what follows and, with `done`,
 * ends the run. `ok: false` says what is wrong and leaves everything as it was, with the run open. One at a time, and one
 * that is repeated because its answer was lost gets the same answer. `open(id)` opens a business that was just brought, and
 * answers whether it could: something may be being saved in the one that is open.
 */
export async function sendFor(ticket, body, { open = () => false } = {}) {
  const said = sha(JSON.stringify(body ?? null));
  const job = jobOf(ticket, { again: true });
  while (job.sending) await job.sending;
  if (job.ended) {
    if (job.ended.answer?.said === said) return job.ended.answer.told;
    throw new Over(overOf(job.ended));
  }
  // Kept a moment ago, and the answer never got there: what it brought is in its place and cannot be taken twice.
  if (job.last?.said === said) return job.last.told;
  heard(job);
  let over;
  job.sending = new Promise((resolve) => (over = resolve));
  try {
    const told = await take(job, body ?? {}, said, { open });
    if (job.stopping && !job.ended) {
      stopJob(job, job.stopping);
      return { ok: false, text: overOf(job.ended), problems: [overOf(job.ended)] };
    }
    if (!job.ended) heard(job);
    return told;
  } finally {
    job.sending = null;
    over();
  }
}

const refused = (problems, text = 'Not kept. Put this right and call send again.') => ({ ok: false, text, problems });

/** What each file has to be, beside JSON that can be read: `null` when it is right, else what is wrong with it. */
const SHAPES = {
  'business.json': (value) => (normalizeBusiness(value) ? null : 'business.json does not say the name of the business nor what it does.'),
  'competitors.proposed.json': (value) => (Array.isArray(value?.competitors) ? null : 'competitors.proposed.json needs a list called competitors.'),
  'patterns.json': (value) => {
    if (!Array.isArray(value?.patterns)) return 'patterns.json needs a list called patterns.';
    const { patterns, hypotheses } = normalizePatterns(value);
    return patterns.length && !hypotheses.length ? 'patterns.json has no hypotheses: write at least one, with the pattern_id it follows.' : null;
  },
};

/** Reads what came and says what cannot be taken: `{ given: Map(path -> { text, value }), sent: Map(path -> upload), wrong }`. */
function readSent(job, { files = {}, uploads = [] }) {
  const wrong = [];
  const given = new Map();
  // What they had is brought as it is: whatever is wrong with it was there before, and the page says so.
  const theirs = job.task === BRING;
  for (const [path, text] of Object.entries(files && typeof files === 'object' ? files : {})) {
    const most = theirs ? MOST.brought : path.startsWith('ads/') ? MOST.ad : MOST.text;
    if (!mayWrite(job, path) || !/\.(?:jsonl?|md)$/.test(path)) wrong.push(`This work does not write ${path.slice(0, 120)}.`);
    else if (typeof text !== 'string') wrong.push(`${path} came with no text.`);
    else if (Buffer.byteLength(text) > most * 1024) wrong.push(`${path} has ${Math.ceil(Buffer.byteLength(text) / 1024)} KB, and ${most} KB is the most it may have.`);
    // Written in the letters of their computer and read in ours: each one that was lost reads as this one. Somebody else's page can hold it: an ad is kept with it.
    else if (!theirs && !APART.test(path) && !path.startsWith('ads/') && text.includes('\ufffd')) wrong.push(`Some letters of ${path} were lost: they read as “\ufffd”. Write them again, save it as UTF-8 and send it again.`);
    else if (!path.endsWith('.json')) given.set(path, { text });
    else {
      try {
        const value = JSON.parse(text);
        const fault = !value || typeof value !== 'object' || Array.isArray(value) ? `${path} has to be an object.` : theirs ? null : SHAPES[path]?.(value);
        if (fault) wrong.push(fault);
        else given.set(path, { text, value });
      } catch (error) {
        wrong.push(`${path} is not valid JSON: ${String(error.message).slice(0, 160)}.`);
      }
    }
  }
  const sent = new Map();
  for (const item of Array.isArray(uploads) ? uploads : []) {
    if (!mayWrite(job, item?.path) || /\.(?:json|md)$/.test(item.path) || typeof item.upload !== 'string') wrong.push(`This work does not send ${String(item?.path).slice(0, 120)}.`);
    else sent.set(item.path, item.upload);
  }
  return { given, sent, wrong };
}

/** Files as they were, to put back when the rest of a send is refused. */
function copyOf(dir, paths) {
  const before = new Map([...new Set(paths)].map((path) => [path, existsSync(join(dir, path)) ? readFileSync(join(dir, path)) : null]));
  return () => {
    for (const [path, bytes] of before) {
      if (bytes) place(join(dir, path), bytes);
      else rmSync(join(dir, path), { force: true });
    }
  };
}

function place(file, data) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(`${file}.part`, data, { mode: 0o600 });
  renameSync(`${file}.part`, file);
}

/** What went wrong in words, with no path of this computer in them. */
const wordsOf = (error) => String(error?.message ?? error).split(home()).join('').slice(0, 400);

/** Files that are not simply put in their place: each is looked at with the video or the drawing it belongs to, or only a part of it is taken. */
const APART = /^(?:brand\.json|creative\/(?:draft|out|assets|judge)\/.+)$/;

async function take(job, body, said, { open }) {
  const ws = job.business;
  const dir = workspaceDir(ws);
  const reply = String(body.reply ?? '').trim().slice(0, 20_000) || null;
  if (typeof body.failed === 'string' && body.failed.trim()) {
    const error = body.failed.trim().slice(0, 600);
    const told = { ok: true, text: 'Written down: they see on the dashboard that it could not be done, and why.', problems: [] };
    endJob(job, { status: 'failed', error, summary: reply?.slice(0, 2000) ?? null }, { how: 'failed', answer: { said, told } });
    return told;
  }
  const { given, sent, wrong } = readSent(job, body);
  if (wrong.length) return refused(wrong);
  if (job.task === BRING) return takeBusiness(job, { body, given, sent, reply, said, open });
  const full = tooMuch(job, dir, given);
  if (full) return refused([full]);
  const done = body.done === true;

  const task = taskOf(job.task);
  const missing = done ? (task.outputs ?? []).filter((path) => !given.has(path) && !job.wrote.includes(path)) : [];
  if (missing.length) return refused(missing.map((path) => `${path} was not written.`));
  const plan = given.get('creative/plan.json')?.value;
  if (plan) {
    const faults = faultsOf(job, plan);
    if (faults) return faults;
  }

  const plain = [...given].filter(([path]) => !APART.test(path));
  /** What the server says of what it put with it, or in its place. */
  let news = [];
  const putBack = copyOf(dir, [...plain.map(([path]) => path), ...(task.outputs ?? []), ...(plan ? ['creative/plan.json'] : [])]);
  try {
    for (const [path, { text, value }] of plain) {
      // A plan says of itself what it is: sent half way, the page reads it as it will be.
      if (value) writeJson(join(dir, path), value === plan ? { ...value, kind: ACTED, version: 3 } : value);
      else place(join(dir, path), text);
    }
    if (job.task === 'judge-creatives' && given.has('creative/judge.json')) {
      const index = laidOut(given.get(LAID)?.value ?? job.laid);
      if (!index.versions.length) throw new UserError('The videos are not the ones you were given any more. Call begin again and look at the ones there are now.');
      writeJson(join(dir, 'creative', 'judge', 'index.json'), index);
    }
    if (done) news = (await stepsOf(job).after?.(job.options, job.held, { reply, engine: job.engine, run: job.run, why: null }))?.told ?? [];
  } catch (error) {
    putBack();
    if (!(error instanceof UserError)) console.error(error);
    return refused([wordsOf(error)]);
  }
  job.wrote = [...new Set([...job.wrote, ...plain.map(([path]) => path)])];

  const notes = [...news, ...(await takeBrand(job, dir, given, sent))];
  const made = await takeDrawn(job, dir, given, sent);
  notes.push(...made.notes);
  if (made.wrong.length) {
    saveJob(job);
    return refused(made.wrong, 'Not all of it was kept. Put this right and send it again.');
  }
  if (!done) {
    const told = { ok: true, text: ['Kept.', ...notes].join(' '), problems: [] };
    job.last = { said, told };
    saveJob(job);
    return told;
  }
  const left = job.task === 'finish-creatives' ? unmade(job) : null;
  if (left?.nothing) return refused(['Nothing came to be kept: no video, no drawing.']);
  const told = { ok: true, text: [endOf(job, left), ...notes].filter(Boolean).join(' '), problems: [] };
  endJob(job, { status: 'succeeded', summary: (reply ?? 'Done.').slice(0, 2000) }, { how: 'done', answer: { said, told } });
  return told;
}

const NOT_SAID = 'Say first which business comes: its site, how much it is and where its ads are.';

/**
 * What comes of a business that is brought from their computer. The first thing says which one it is (`business`), and is
 * the only one that can end the work by being refused: nothing of it was sent yet. Then its films and its texts, as many
 * times as it takes, and with `done` what makes it be there.
 */
async function takeBusiness(job, { body, given, sent, reply, said, open }) {
  const done = body.done === true;
  if (body.business) {
    try {
      Object.assign(job, await coming.canCome(body.business));
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      const told = { ok: false, over: true, text: 'It was not brought.', problems: [wordsOf(error)] };
      endJob(job, { status: 'failed', error: wordsOf(error) }, { how: 'failed', answer: { said, told } });
      return told;
    }
    saveJob(job);
  }
  if (!job.into) return refused([NOT_SAID]);
  const early = [...given.keys()].filter((path) => LAST.includes(path));
  if (early.length && !done) return refused([`${listed(early)} ${early.length === 1 ? 'goes' : 'go'} last, with done.`]);
  if (done && !coming.isOf(job, given.get('inputs.json')?.value)) return refused(['inputs.json has to come with it, and be of the business that was said at first.']);
  // Who said yes to what is written here, by this server, and never comes from a computer.
  const texts = [...given].filter(([path]) => path !== 'approvals.jsonl');
  const all = new Set([...coming.textsIn(job.into), ...[...given.keys()].filter((path) => !LAST.includes(path))]).size;
  if (all > MOST.texts) return refused([`A business may come with up to ${MOST.texts.toLocaleString('en-US')} texts, and with these it would be ${all.toLocaleString('en-US')}. Whoever runs OpenAdStudio on the web can put it there whole, with openadstudio import.`]);
  try {
    needRoom(texts.reduce((sum, [, { text }]) => sum + takes(Buffer.byteLength(text)), 0));
  } catch (error) {
    return refused([wordsOf(error)]);
  }

  const wrong = [];
  for (const [path, upload] of sent) {
    try {
      await coming.putFile(job.into, path, upload);
    } catch (error) {
      if (!(error instanceof UserError)) console.error(error);
      wrong.push(wordsOf(error));
    }
  }
  // What is said last is written last, in its order, whatever order it came in.
  for (const [path, { text, value }] of texts.sort(([one], [other]) => LAST.indexOf(one) - LAST.indexOf(other))) coming.putText(job.into, path, coming.asBrought(path, value) ?? text);
  if (wrong.length) return refused(wrong, 'Some of it was left out.');
  if (!done) {
    const told = { ok: true, text: 'Kept.', problems: [] };
    job.last = { said, told };
    saveJob(job);
    return told;
  }
  coming.whole(job.into);
  await indexFootage(job.into);
  const { name } = listBusinesses().find(({ id }) => id === job.into);
  // What is said if the answer is lost and asked for again: the one that is open may be another by then.
  const told = { ok: true, text: `“${name}” is there now.`, problems: [] };
  endJob(job, { status: 'succeeded', summary: (reply ?? `${name} is here.`).slice(0, 2000), workspace: job.into }, { how: 'done', answer: { said, told: { ...told } } });
  if (!open(job.into)) return { ...told, text: `${told.text} Something of another business was being saved, so that one is still open: call business of openadstudio-web with {"action":"open","id":"${job.into}"}.` };
  // Only the words of a search were in it, and now there is all of it.
  for (const id of job.instead) await coming.drop(id).catch((error) => console.error(error));
  return told;
}

/** Why the texts that came cannot be kept, or null: more ads than one work may leave, or no room left for them. */
function tooMuch(job, dir, given) {
  const ads = new Set([...job.wrote, ...given.keys()].filter((path) => path.startsWith('ads/')));
  if (ads.size > MOST.ads) return `One search may leave up to ${MOST.ads} ads, and with these it would be ${ads.size}. Send the strongest ones.`;
  // What takes no more room than what it takes the place of is always kept.
  const more = [...given].reduce((sum, [path, { text }]) => {
    const [there, bytes] = [statSync(join(dir, path), { throwIfNoEntry: false }), Buffer.byteLength(text)];
    return sum + (there ? Math.max(0, bytes - there.size) : takes(bytes));
  }, 0);
  try {
    if (more) needRoom(more);
    return null;
  } catch (error) {
    return wordsOf(error);
  }
}

/**
 * Why a plan is sent back, or null. What stops it from being filmed is, always at first; what the checks call a fault is
 * once, because the agent may know better. After some tries it is kept as it is: the page says what is wrong with it.
 */
function faultsOf(job, plan) {
  if (job.refused >= SENT_BACK) return null;
  const { problems, checks } = checkFor(job, plan);
  const faults = checks.filter((check) => check.level === 'fail');
  if (!problems.length && (!faults.length || job.warned)) return null;
  job.refused += 1;
  if (!problems.length) job.warned = true;
  saveJob(job);
  return problems.length
    ? refused(problems)
    : refused(faults.map(({ scene, what, fix }) => `${scene ? `${scene}: ` : ''}${what}${fix ? ` ${fix}` : ''}`), 'Not kept yet: this would spoil the film. Put it right and send it again. If it is as you want it, send it as it is and it is kept.');
}

/** The brand as the workshop read it from their site: all of it after the business was looked at, else only its logo. The owner's own colour stays. */
async function takeBrand(job, dir, given, sent) {
  const notes = [];
  const file = join(dir, 'brand.json');
  const before = readJson(file) ?? {};
  const read = normalizeBrand(given.get('brand.json')?.value);
  const [path, upload] = [...sent].find(([one]) => one.startsWith('footage/')) ?? [];
  let logo = path?.split('/').at(-1) ?? null;
  if (upload) {
    try {
      await takeUpload(upload, join(dir, path), { look: pictureOrNot });
      for (const ext of ['png', 'jpg', 'webp']) if (`brand-logo.${ext}` !== logo) rmSync(join(footageDir(job.business), `brand-logo.${ext}`), { force: true });
      await indexFootage(job.business);
    } catch (error) {
      if (!(error instanceof UserError)) console.error(error);
      logo = null;
      notes.push(`The logo was not kept: ${wordsOf(error)}`);
    }
  }
  // Sent before, or named without being sent because it is here to the byte.
  logo ??= read?.logo && kept(join(footageDir(job.business), read.logo)) ? read.logo : (before.logo ?? null);
  if (read && job.task === 'research-business') {
    const { chosen: _, ...rest } = read;
    writeJson(file, { version: 1, ...rest, logo, ...(before.chosen ? { chosen: before.chosen } : {}) });
  } else if (logo !== (before.logo ?? null)) writeJson(file, { version: 1, colors: [], fonts: [], ...before, logo });
  return notes;
}

/** The largest logo there may be, as what draws has it too (helper/steps.mjs). */
const LOGO_BYTES = 4 * 1024 * 1024;
/** Refuses a logo that is not a picture, by its first bytes. */
function pictureOrNot(first, { bytes }) {
  const start = first.subarray(0, 12);
  const known = start.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) || start.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) || (start.toString('latin1', 0, 4) === 'RIFF' && start.toString('latin1', 8, 12) === 'WEBP');
  if (!known || bytes > LOGO_BYTES) throw new UserError('it has to be a png, jpg or webp picture of up to 4 MB.');
}

/** The scene a file of `creative/out` or `creative/draft` is of, by its name; the still at full size is `<scene>-cover.jpg`. */
function sceneIn(path, ids) {
  const name = path.split('/').at(-1).replace(/\.(?:mp4|jpg|json|check\.json)$/, '').replace(/\.check$/, '');
  return ids.includes(name) ? name : ids.find((id) => name === `${id}-cover`) ?? null;
}

/** What came of each scene in one folder: `[[scene, { uploads, record, check }]]`. A scene may be called anything, "constructor" too. */
function byScene(folder, ids, given, sent) {
  const out = new Map();
  const of = (path) => {
    const id = path.startsWith(`${folder}/`) ? sceneIn(path, ids) : null;
    if (id && !out.has(id)) out.set(id, { uploads: {}, record: null, check: null });
    return id ? out.get(id) : null;
  };
  for (const [path, { value }] of given) {
    const scene = of(path);
    if (scene) scene[path.endsWith('.check.json') ? 'check' : 'record'] = value;
  }
  for (const [path, upload] of sent) {
    const scene = of(path);
    if (scene) scene.uploads[path] = upload;
  }
  return [...out];
}

/**
 * The drawings, the free drafts and the finished videos that came, each looked at and kept by studio.mjs. One of a scene
 * the plan has not got as it was drawn is left out and said (`notes`); a finished video that is not right is sent back (`wrong`).
 */
async function takeDrawn(job, dir, given, sent) {
  const ws = job.business;
  const [notes, wrong] = [[], []];
  const ids = (studio.readPlan(ws)?.plan?.hooks ?? []).map((hook) => hook.id);
  const tryTo = async (work, into, name) => {
    try {
      await work();
      return true;
    } catch (error) {
      if (!(error instanceof UserError)) console.error(error);
      into.push(`${name}: ${wordsOf(error)}`);
      return false;
    }
  };
  for (const [path, upload] of sent) {
    const key = /^creative\/sketch\/([0-9a-f]+)\.mp4$/.exec(path)?.[1];
    if (key) await tryTo(() => studio.acceptSketch(ws, key, upload), notes, 'A drawing was left out');
  }
  for (const [id, one] of byScene('creative/draft', ids, given, sent)) if (one.record) await tryTo(() => studio.acceptDraft(ws, id, one), notes, `The free draft of ${id} was left out`);
  if (job.task !== 'finish-creatives') return { notes, wrong };
  // What was heard in a film is part of what its finished video is told by, so it goes first.
  for (const [path, { value }] of given) if (path.startsWith('creative/assets/')) keepHeard(join(dir, path), value);
  for (const [id, one] of byScene('creative/out', ids, given, sent)) {
    if (!one.record) continue;
    // The video of another scene may be the one they said yes to.
    if (!job.options.hooks.includes(id)) {
      wrong.push(`${id}: this work is not for that scene${job.options.hooks.length ? `, it is for ${listed(job.options.hooks)}` : ''}.`);
      continue;
    }
    if (await tryTo(() => studio.acceptVideo(ws, id, one), wrong, id)) {
      job.came = [...new Set([...(job.came ?? []), id])];
      noteOutside(job.run, `${id} is finished.`);
    }
  }
  return { notes, wrong };
}

/** The words the listener on their computer wrote down in a film, and how it was listened to (theirs.mjs EAR), kept with the record of that film: nothing else of the record is theirs to write. */
function keepHeard(file, { heard, ear }) {
  const { ear: _, ...record } = readJson(file) ?? {};
  if (!Object.keys(record).length || !Array.isArray(heard)) return;
  const heardWords = heard
    .slice(0, 600)
    .map((word) => ({ text: String(word?.text ?? '').slice(0, 60), from: Number(word?.from), to: Number(word?.to) }))
    .filter((word) => word.text && Number.isFinite(word.from) && Number.isFinite(word.to));
  writeJson(file, { ...record, heard: heardWords, ...(Number.isInteger(ear) && ear > 0 && ear < 100 ? { ear } : {}) });
}

/** What a finish was for and did not come. */
function unmade(job) {
  const still = studio.toFinish(job.business);
  const hooks = job.options.hooks.filter((id) => still.includes(id));
  const plan = studio.readPlan(job.business)?.plan;
  const draw = job.options.draw.filter((id) => {
    const hook = plan?.hooks.find((one) => one.id === id);
    return hook && !studio.sketchOn(job.business, hook);
  });
  return { hooks, draw, nothing: hooks.length === job.options.hooks.length && draw.length === job.options.draw.length };
}

/**
 * What only the server knows of the work that has just ended, for the agent: that it is on the dashboard is said by
 * whoever answers it. Of a change, that is what did not stay whatever the agent answered, and what it costs to make now.
 */
function endOf(job, left) {
  if (left) return left.hooks.length || left.draw.length ? `Not done: ${listed([...left.hooks, ...left.draw])}.` : '';
  if (job.task !== 'revise-creatives') return '';
  const answer = readChat(job.business).messages.findLast((message) => message.from === 'claude' && message.run === job.run);
  return heldBack(answer, { plan: studio.readPlan(job.business)?.plan }, 'your reply').filter(Boolean).join(' ');
}

/** For the process that leaves: nobody is given up while it is on its way out. */
export function restJobs() {
  for (const job of jobs.values()) {
    clearTimeout(job.timer);
    if (!job.ended) quietly(() => saveJob(job));
  }
}

/** Whether something an agent sent is being read or put in its place right now. */
export const sendingNow = () => [...jobs.values()].some((job) => job.sending);
