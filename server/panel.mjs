// The Create page's own work (notes I4b 12): the free drafts of the plan's versions, cut as soon as a plan is on file
// so every version can be watched side by side before anything is paid. They are made on this computer from what is on
// disk: no fal, no price to ask. One at a time per workspace, in the background; the page asks /api/state how it
// stands. A run of the brain or of the production goes first: it stops this work.

import { cloud, currentWorkspace } from './config.mjs';
import { listFootage } from './footage.mjs';
import { cutting, draftsOf, madeVideos, prepareFootage, produce, readPlan, versionHash } from './studio.mjs';
import { FalError } from './fal.mjs';
import { plainToolError } from './mcp-client.mjs';
import { watchWithFal } from './watch.mjs';
import { UserError } from './workspace.mjs';

/** By workspace: what is being cut now ({ kind, hooks, started_at, step, controller }) and how the last one ended. */
const jobs = new Map();
const ended = new Map();
/** The versions whose draft could not be cut, by `hook:fingerprint`: not tried again by itself until the version changes. */
const refused = new Map();

const failedSet = (ws) => {
  if (!refused.has(ws)) refused.set(ws, new Set());
  return refused.get(ws);
};

/**
 * The versions that need a draft: the ones with neither a video of the plan as it is now nor a draft of it. `auto`
 * leaves out the ones whose draft failed for this very version (they are cut again only when asked or once changed).
 */
export function draftsDue(ws = currentWorkspace(), { auto = false, hooks = null } = {}) {
  const plan = readPlan(ws)?.plan;
  if (!plan) return [];
  const footage = listFootage(ws);
  const made = new Set(madeVideos(ws).filter((video) => video.current).map((video) => video.hook));
  const drafts = draftsOf(plan, ws, footage);
  const failed = failedSet(ws);
  return plan.hooks
    .filter((hook) => (hooks ? hooks.includes(hook.id) : !made.has(hook.id) && !drafts[hook.id]?.current))
    .filter((hook) => !auto || !failed.has(`${hook.id}:${versionHash(plan, hook.id, { ws, footage })}`))
    .map((hook) => hook.id);
}

/** What the page shows of this work: what is being cut, and the trouble the last one met, in plain words. */
export function panelState(ws = currentWorkspace()) {
  const job = jobs.get(ws);
  const last = ended.get(ws) ?? null;
  return {
    job: job ? { kind: job.kind, hooks: job.hooks, started_at: job.started_at, step: job.step } : null,
    last: last ? { kind: last.kind, status: last.status, error: last.error, hooks: last.hooks, finished_at: last.finished_at } : null,
  };
}

/** Whether this work is running in the workspace. */
export const panelBusy = (ws = currentWorkspace()) => jobs.has(ws);

/** Stops what is being cut, when a run is about to start: a draft is free and is cut again afterwards. */
export function stopPanel(ws = currentWorkspace()) {
  jobs.get(ws)?.controller.abort(new Error('Stopped for a run.'));
}

/**
 * Starts one piece of this work in the background and answers at once. `busy` is the run in progress, if any: nothing
 * is cut while one runs. `work(signal, step)` does the cutting; `kind` names it to the page.
 */
function begin(ws, kind, hooks, busy, work, { onFail = () => {} } = {}) {
  if (busy) throw new UserError('Wait for the run in progress to finish.');
  if (jobs.has(ws) || cutting(ws)) throw new UserError('A draft is being cut. Wait for it to finish.');
  const controller = new AbortController();
  const job = { kind, hooks, started_at: new Date().toISOString(), step: null, controller };
  jobs.set(ws, job);
  const finish = (status, error = null) => {
    if (jobs.get(ws) === job) jobs.delete(ws);
    ended.set(ws, { kind, status, error, hooks, finished_at: new Date().toISOString() });
  };
  const done = work(controller.signal, (text) => {
    job.step = String(text).slice(0, 200);
  });
  done.then(
    () => finish('done'),
    (error) => {
      if (controller.signal.aborted) return finish('stopped');
      onFail(error);
      finish('failed', error instanceof UserError ? error.message : `It stopped with an error: ${plainToolError(error?.message ?? error).split('\n')[0].slice(0, 300)}`);
    }
  );
  return job;
}

/**
 * How the drafts are cut: the recordings are read first (a file added or replaced since has no size yet, and the
 * camera needs it), as the run that makes the videos does before it starts.
 */
const cutDrafts = (ws) => async (only, signal, emit) => {
  await prepareFootage(ws);
  return produce({ draft: true, only, ws, signal, emit });
};

/**
 * Cuts the free drafts of `hooks` (every version that needs one when none are named, see draftsDue). `auto` is the
 * page asking by itself once a plan is on file: it starts nothing when there is nothing to cut or something runs, and
 * never retries a version whose draft failed. Answers whether it started.
 */
export function startDrafts(ws = currentWorkspace(), { hooks = null, auto = false, busy = null, cut = cutDrafts(ws) } = {}) {
  // In the web version nothing is drawn or cut here: the person's agent does it, on their computer.
  if (cloud()) return false;
  const plan = readPlan(ws)?.plan;
  if (!plan) throw new UserError('There is no plan yet. Plan the ad first.');
  const known = new Set(plan.hooks.map((hook) => hook.id));
  const asked = Array.isArray(hooks) ? [...new Set(hooks.filter((hook) => known.has(hook)))] : null;
  if (asked && !asked.length) throw new UserError('Choose a version of the plan.');
  const due = asked ?? draftsDue(ws, { auto });
  if (!due.length) return false;
  if (auto && (busy || jobs.has(ws) || cutting(ws))) return false;
  // What each version was when it was asked for: a failure is remembered for that version only. The cut goes on past
  // a version that fails and names the ones that did (`failed`); without that list, every version asked is counted.
  const footage = listFootage(ws);
  const keys = new Map(due.map((hook) => [hook, `${hook}:${versionHash(plan, hook, { ws, footage })}`]));
  const onFail = (error) => {
    const failed = Array.isArray(error?.failed) ? error.failed.filter((hook) => keys.has(hook)) : [];
    for (const hook of failed.length ? failed : due) failedSet(ws).add(keys.get(hook));
  };
  begin(ws, 'drafts', due, busy, (signal, step) => cut(due, signal, step), { onFail });
  return true;
}

/**
 * Has one finished version watched and heard (watch.mjs), with the amount the owner approved on the page: the same
 * rule as making the videos, nothing is spent past `cap`. Refused while the videos are being made (the one asked about
 * may be replaced) and for a version with no video of the plan as it is now.
 */
export async function watchNow(hook, cap, ws = currentWorkspace(), { busy = null, connect } = {}) {
  if (typeof hook !== 'string' || !/^[a-z0-9-]{1,40}$/.test(hook)) throw new UserError('Choose a version of the plan.');
  if (!Number.isFinite(cap) || cap < 0 || cap > 500) throw new UserError('Approve the cost first.');
  if (busy?.task === 'make-creatives') throw new UserError('Wait for the videos to be made.');
  if (!madeVideos(ws).some((video) => video.hook === hook && video.current)) throw new UserError('This version has no video of the plan as it is now. Make it first.');
  try {
    return await watchWithFal(hook, ws, { cap, ...(connect ? { connect } : {}) });
  } catch (error) {
    // fal not connected or not answering is said in plain words, as a refusal of the page, never as an inside error.
    if (error instanceof UserError) throw error;
    if (error instanceof FalError) throw new UserError(error.message);
    throw new UserError(`The look did not finish: ${String(error?.message ?? error).split('\n')[0].slice(0, 200)}`);
  }
}
