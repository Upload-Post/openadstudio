import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { UPLOAD_POST_MCP, cloud, currentWorkspace, ensureDir, home, readJson, readSettings, writeJson } from './config.mjs';
import { buildClaudeCommand, claudeMcpConfig, parseClaudeLine } from './engines/claude.mjs';
import { buildCodexCommand, codexModel, parseCodexLine } from './engines/codex.mjs';
import { codexSettings, detectEngines, pickEngine } from './engines/index.mjs';
import { plainToolError } from './mcp-client.mjs';
import { uploadPostAuthorization } from './oauth.mjs';
import { askedOfFal } from './studio.mjs';
import { TASKS, missingOutputs, outputTimes, renderPrompt, taskOf } from './tasks.mjs';
import { UserError, listBusinesses, readWorkspace, workspaceDir } from './workspace.mjs';

const RUN_TIMEOUT_MS = 40 * 60_000;
// What a run may take after its results are in (a task's `settle`: drafts cut again for free) before it is stopped.
const SETTLE_TIMEOUT_MS = 15 * 60_000;
const minutes = (ms) => `${Math.round(ms / 60_000)} minutes`;
const ID = /^[a-z0-9-]{6,40}$/;

const runsDir = () => ensureDir(join(home(), 'runs'));
const metaFile = (id) => join(runsDir(), `${id}.json`);
const eventsFile = (id) => join(runsDir(), `${id}.jsonl`);

/** The run in progress, if any: { run, events, child, cancelled, timer, stderr }. One at a time. `undo`: its worker is outside (startOutside). */
let active = null;
/** Who is told that a run is over, once it is written down: whoever has to do something about it at once (cloud/person.mjs). */
let told = () => {};
export const whenRunEnds = (does) => (told = does);
/** True while a run is being prepared, so two requests cannot both get past the "one at a time" check. */
let starting = false;

function save(run) {
  writeJson(metaFile(run.id), run);
}

function emit(state, event) {
  const stamped = { seq: state.events.length, ts: new Date().toISOString(), ...event };
  state.events.push(stamped);
  appendFileSync(eventsFile(state.run.id), `${JSON.stringify(stamped)}\n`, { mode: 0o600 });
  return stamped;
}

export function activeRun() {
  return active?.run ?? null;
}

const GOES_ON = 'OpenAdStudio was restarted while this was being prepared. Do it again: it goes on from where it was.';
/** The same of a filming, by what fal had been asked for when the process ended (studio.mjs askedOfFal). */
const FILMING_CUT = {
  film: 'OpenAdStudio was restarted while fal was filming. The film comes by itself when it is ready, and is not paid for again.',
  asking: 'OpenAdStudio was restarted while it was asking fal for the film, and fal may have begun it.',
  nothing: 'OpenAdStudio was restarted before it asked fal for the film.',
};
/** What cut a run short that a previous process of the web version left: what fal is filming is not lost, and TikTok goes on from where it was. */
const CUT_SHORT = {
  'make-creatives': (run) => FILMING_CUT[askedOfFal(run.workspace, run.started_at)],
  'launch-ads': () => GOES_ON,
  'add-ad': () => GOES_ON,
  'put-ad': () => GOES_ON,
};

/**
 * A run still marked as running that this process does not own died with a previous server: nobody is doing it. One whose
 * worker is outside is still being done; cloud/jobs.mjs took it up when this process started, or said there how it ended.
 */
function settled(run) {
  if (run.status !== 'running' || run.id === active?.run.id || run.outside) return run;
  if (run.settling) {
    // Its results were written before it was closed; only the free work after them (settle) was cut short.
    run.status = 'succeeded';
    delete run.settling;
    run.summary = [run.summary, 'OpenAdStudio was closed before it finished this run\'s last step.'].filter(Boolean).join('\n\n').slice(0, 2000);
  } else {
    run.status = 'failed';
    run.error = (cloud() && CUT_SHORT[run.task]?.(run)) || 'OpenAdStudio was closed while this run was in progress.';
  }
  run.finished_at = run.finished_at ?? new Date().toISOString();
  save(run);
  return run;
}

/** The runs of one business, the open one unless named, latest first. A run from before businesses were told apart is the first one's. */
export function listRuns(limit = 30, ws = currentWorkspace()) {
  return readdirSync(runsDir())
    .filter((name) => name.endsWith('.json') && !name.endsWith('.job.json'))
    .map((name) => readJson(join(runsDir(), name)))
    .filter((run) => run && (run.workspace ?? 'default') === ws)
    .sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)))
    .slice(0, limit)
    .map(settled);
}

/**
 * Says of every run a previous process left half way how it ended. It is done as this one starts, before anything is asked
 * of fal: what it had been asked for is told from what that process wrote down.
 */
export const settleRuns = () => listBusinesses().forEach(({ id }) => listRuns(1, id));

export function getRun(id, after = 0) {
  if (!ID.test(id)) return null;
  if (active?.run.id === id) return { run: active.run, events: active.events.slice(after) };
  const run = readJson(metaFile(id));
  if (!run) return null;
  return { run: settled(run), events: writtenEvents(id).slice(after) };
}

/** The log of a run as it is on disk. A line cut short by whatever stopped the process is left out. */
const writtenEvents = (id) => (existsSync(eventsFile(id)) ? readFileSync(eventsFile(id), 'utf8').split('\n').flatMap(readLine) : []);
function readLine(line) {
  try {
    return line ? [JSON.parse(line)] : [];
  } catch {
    return [];
  }
}

/**
 * The run in progress, or one being started (its task is preparing before the brain starts, which can take a while):
 * nothing else may cut or change the footage in either case.
 */
export function busyRun() {
  return active?.run ?? (starting ? { status: 'starting' } : null);
}

const BUSY = 'A run is already in progress. Wait for it to finish or cancel it.';
const newId = () => `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;

/** `onStart` is called once the run is sure to start, before its task prepares anything (the panel's draft gives way). */
export async function startRun({ task: taskId, browser = false, options = {}, who = null, onStart = null }) {
  const task = TASKS[taskId];
  if (!task) throw new UserError('Unknown task.');
  if (active || starting) throw new UserError(BUSY);

  // Taken before anything is awaited: asking whether the task can start may take a while, and a second one asked for
  // meanwhile would start beside it.
  starting = true;
  try {
    const workspace = readWorkspace();
    const notReady = await task.ready(workspace, options);
    if (notReady) throw new UserError(notReady);
    onStart?.();
    return task.worker ? await work(taskId, task, options, who) : await launch(taskId, task, workspace, browser, options);
  } finally {
    starting = false;
  }
}

/**
 * A run with no brain in it: work the server does itself, such as making the
 * videos. It shares the log, the one-at-a-time rule and the stop button with
 * the brain's runs, so the dashboard shows both the same way.
 */
async function work(taskId, task, options, who = null) {
  const id = newId();
  const run = { id, task: taskId, ...(who ? { who } : {}), ...(options.cap > 0 ? { cap_usd: options.cap } : {}), workspace: currentWorkspace(), title: task.title, engine: 'openads', browser: false, status: 'running', started_at: new Date().toISOString(), finished_at: null, summary: null, error: null, cost_usd: null, spend_usd: null, duration_ms: null };
  const controller = new AbortController();
  const state = { run, events: [], child: null, controller, cancelled: false, timedOut: false };
  active = state;
  save(run);
  emit(state, { kind: 'notice', text: task.started ?? 'Started.' });
  state.timer = setTimeout(() => {
    state.timedOut = true;
    controller.abort(new Error('Timed out.'));
  }, task.timeoutMs ?? RUN_TIMEOUT_MS);

  task
    .worker({ options, signal: controller.signal, emit: (text) => emit(state, { kind: 'text', text: String(text).slice(0, 600) }) })
    .then(
      (result) => {
        run.status = 'succeeded';
        run.summary = String(result?.summary ?? '').slice(0, 2000) || null;
        run.spend_usd = Number.isFinite(result?.spend_usd) ? result.spend_usd : null;
        // A run with no brain costs what it paid (notes I9 9): its cost is that, never null.
        run.cost_usd = run.spend_usd ?? 0;
      },
      (error) => {
        run.status = state.cancelled ? 'cancelled' : 'failed';
        // Who stopped it, as a brain run says it (review of I10: a make stopped by OpenAdStudio closing read "Stop button").
        if (state.cancelled) run.stopped_by = state.stoppedBy ?? 'page';
        // What a Stop could not undo, in words.
        if (state.cancelled && error?.left) run.summary = error.left;
        // What a make paid before it failed or was stopped is still paid: the run says so (notes I7 8).
        run.spend_usd = Number.isFinite(error?.spent_usd) ? error.spent_usd : null;
        run.cost_usd = run.spend_usd ?? 0;
        if (state.timedOut) run.error = `This took longer than ${minutes(task.timeoutMs ?? RUN_TIMEOUT_MS)} and was stopped.`;
        // A raw answer of a service (JSON) is said in one line, never shown as it is.
        else if (!state.cancelled) run.error = error instanceof UserError ? error.message : `It stopped with an error: ${plainToolError(error?.message ?? error, 500)}`;
      }
    )
    .finally(() => {
      clearTimeout(state.timer);
      run.duration_ms = Date.now() - Date.parse(run.started_at);
      run.finished_at = new Date().toISOString();
      emit(state, { kind: 'end', status: run.status, error: run.error, ...(run.stopped_by ? { stopped_by: run.stopped_by } : {}) });
      save(run);
      active = null;
      told(run);
    });
  return run;
}

async function launch(taskId, task, workspace, browser, options) {
  const engine = pickEngine(await detectEngines(), readSettings().engine);
  if (!engine) throw new UserError('No brain is connected. Install Claude Code or Codex and sign in, then check Connections.');
  // A sign-in token lasts an hour and the run cannot renew it, so it starts with one that outlives the run.
  const limit = task.timeoutMs ?? RUN_TIMEOUT_MS;
  // A task that reads others' words (a competitor's ad, a recording) runs offline: no Upload-Post credential at all.
  // So does one that has no business with the account (`account: false`: the recording only looks at the owner's browser).
  const auth = task.offline || task.account === false ? null : await uploadPostAuthorization({ minValidMs: limit + 10 * 60_000 });

  const id = newId();
  const useBrowser = Boolean(browser && task.browser && engine.browser);
  if (task.needsBrowser && !useBrowser) throw new UserError(engine.browser ? 'This needs your Chrome: turn on "Use my Chrome" and try again.' : `This needs Claude in Chrome, and ${engine.name} has no browser here. Add the recording yourself instead.`);
  // What a task prepares for the brain (contact sheets of the footage, say) has to exist before the prompt mentions it.
  // A brain that can listen is given sound to listen to (the second opinion).
  const hears = Boolean(engine.hears);
  // One that takes video in is handed a competitor's ad whole (theirs.mjs).
  const watches = Boolean(engine.watches);
  await task.before?.(options, { hears, watches });
  let prompt;
  try {
    prompt = renderPrompt(taskId, { inputs: workspace.inputs, browser: useBrowser, uploadPost: Boolean(auth), workspace, options, hears, watches });
  } catch (error) {
    task.failed?.(options, {});
    throw error;
  }
  const cwd = workspaceDir();
  const outputsBefore = outputTimes(taskId);
  // A task carried on across runs (the chat) resumes its session; only Claude Code is told to.
  const resume = engine.id === 'claude' ? (task.resume?.(engine.id) ?? null) : null;

  // The MCP config carries the Upload-Post credential, so it lives outside the folder the agent can read.
  const mcpConfigPath = join(ensureDir(join(home(), 'tmp')), `${id}.mcp.json`);
  let command;
  // The model the owner asked Codex for; Claude Code keeps its own.
  const model = engine.id === 'codex' ? codexModel(readSettings().codex_model ?? process.env.OPENADSTUDIO_CODEX_MODEL) : null;
  if (engine.id === 'claude') {
    writeFileSync(mcpConfigPath, JSON.stringify(claudeMcpConfig({ authorization: auth?.header ?? null, mcpUrl: UPLOAD_POST_MCP })), { mode: 0o600 });
    command = buildClaudeCommand({ bin: engine.bin, flags: engine.flags, mcpConfigPath, uploadPost: Boolean(auth), allowBrowser: useBrowser, resume, offline: Boolean(task.offline) });
  } else {
    command = buildCodexCommand({ bin: engine.bin, workspace: cwd, authorization: auth?.header ?? null, mcpUrl: UPLOAD_POST_MCP, model, offline: Boolean(task.offline), settings: codexSettings() });
  }

  const run = {
    id,
    task: taskId,
    workspace: currentWorkspace(),
    title: task.title,
    engine: engine.id,
    ...(model ? { model } : {}),
    browser: useBrowser,
    status: 'running',
    started_at: new Date().toISOString(),
    finished_at: null,
    summary: null,
    error: null,
    cost_usd: null,
    duration_ms: null,
  };
  const state = { run, events: [], child: null, cancelled: false, timedOut: false, stderr: '', result: null, lastText: '', session: null };
  active = state;
  save(run);
  emit(state, { kind: 'notice', text: `Started with ${engine.name}${model ? ` (${model})` : ''}${useBrowser ? ', browser on' : ''}.` });

  const parse = engine.id === 'claude' ? parseClaudeLine : parseCodexLine;
  const child = spawn(command.bin, command.args, { cwd, env: command.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  state.child = child;
  child.stdin.on('error', () => {});
  child.stdin.end(prompt);

  createInterface({ input: child.stdout }).on('line', (line) => {
    for (const event of parse(line)) {
      if (event.kind === 'result') state.result = event;
      if (event.kind === 'init' && event.session_id) state.session = event.session_id;
      if (event.kind === 'text' && !event.sub) state.lastText = event.text;
      emit(state, event);
    }
  });
  child.stderr.on('data', (chunk) => {
    state.stderr = (state.stderr + chunk).slice(-2000);
  });

  state.timer = setTimeout(() => {
    state.timedOut = true;
    stop(state);
  }, limit);

  // What the task's own steps after the run are told: the brain's last words, its session, whether it resumed one, and
  // why it ended without results when it did (`why`, one line for the page: notes I10 9).
  const outcome = () => ({ reply: state.result?.text || state.lastText || null, session: state.session, engine: engine.id, run: id, resumed: Boolean(resume), why: endedWhy(state, run, engine) });
  let finished = false;
  const finish = async (code, spawnError) => {
    if (finished) return;
    finished = true;
    clearTimeout(state.timer);
    rmSync(mcpConfigPath, { force: true });

    const ok = state.result ? state.result.ok : code === 0;
    run.summary = (state.result?.text || state.lastText || '').slice(0, 2000) || null;
    run.cost_usd = state.result?.cost_usd ?? null;
    run.duration_ms = Date.now() - Date.parse(run.started_at); // wall clock: what the user waited
    run.finished_at = new Date().toISOString();

    if (state.cancelled) {
      run.status = 'cancelled';
      // Who stopped it (notes I10 9: a chat run ended "cancelled" and nobody could say why).
      run.stopped_by = state.stoppedBy ?? 'page';
    } else if (state.timedOut) {
      run.status = 'failed';
      run.error = `The run took longer than ${minutes(limit)} and was stopped.`;
    } else if (spawnError) {
      run.status = 'failed';
      run.error = `Could not start ${engine.name}: ${spawnError.message}`;
    } else if (!ok) {
      run.status = 'failed';
      // What the brain said about its own failure is for people. What the process printed is not: it goes in `detail`. But
      // when it ended without a word, the line it calls an error is the only one that says what has to be put right.
      const printed = state.stderr.trim().split(homedir()).join('~');
      const wrote = state.lastText ? null : printed.split('\n').map((line) => line.trim()).filter((line) => /^error\b/i.test(line)).at(-1);
      run.error = state.result?.text ? state.result.text.slice(0, 600) : lostSession(state.stderr) ? LOST_SESSION : `${engine.name} stopped with an error before it finished${code ? ` (exit code ${code})` : ''}.${wrote ? ` It wrote: ${wrote.slice(0, 300)}` : ''}`;
      run.detail = state.result?.text ? null : printed.slice(-1500) || null;
    } else {
      const missing = missingOutputs(taskId, outputsBefore);
      if (missing.length) {
        run.status = 'failed';
        // A task may say it in the owner's words (the recording: why the brain came back without one).
        run.error = task.unwritten?.(outcome()) ?? `The run finished but did not write ${missing.join(', ')}.`;
      } else {
        try {
          task.after?.(options, outcome());
          run.status = 'succeeded';
        } catch (error) {
          run.status = 'failed';
          run.error = `The results could not be read: ${error.message}`;
        }
      }
    }
    if (run.status !== 'succeeded') task.failed?.(options, outcome());
    // What the task does once its results are in, before the run is over (notes I9 1: the drafts of the plan it left).
    // It is free work: one that fails, is stopped or runs out of time never fails the run, whose results are written.
    // Meanwhile the run is still running for the page (its bar and stop button stay), and on disk it says that it
    // settles, so a server closed meanwhile does not record a written plan as failed (listRuns).
    if (run.status === 'succeeded' && task.settle) {
      run.status = 'running';
      run.settling = true;
      save(run);
      state.controller = new AbortController();
      state.timer = setTimeout(() => {
        state.timedOut = true;
        state.controller.abort(new Error('Timed out.'));
      }, task.settleMs ?? SETTLE_TIMEOUT_MS);
      emit(state, { kind: 'notice', text: task.settling ?? 'Finishing.' });
      let note = null;
      try {
        await task.settle(options, { signal: state.controller.signal });
      } catch {
        note = state.cancelled ? task.unsettled?.stopped : state.timedOut ? task.unsettled?.late : task.unsettled?.failed;
      }
      clearTimeout(state.timer);
      if (state.controller.signal.aborted && !note) note = state.cancelled ? task.unsettled?.stopped : task.unsettled?.late;
      if (note) {
        run.summary = [run.summary, note].filter(Boolean).join('\n\n').slice(0, 2000);
        emit(state, { kind: 'notice', text: note });
      }
      run.status = 'succeeded';
      delete run.settling;
      run.duration_ms = Date.now() - Date.parse(run.started_at);
      run.finished_at = new Date().toISOString();
    }
    emit(state, { kind: 'end', status: run.status, error: run.error, ...(run.stopped_by ? { stopped_by: run.stopped_by } : {}) });
    save(run);
    active = null;
    told(run);
  };
  child.on('error', (error) => finish(null, error));
  child.on('close', (code) => finish(code, null));

  return run;
}

// ---------------------------------------------------------------- a run whose worker is outside

/**
 * A run of the web version: its worker is the person's own agent, on their computer, which calls when it has something to
 * say and may take hours (docs/web.md). It has the log, the one-at-a-time rule and the Stop button of the others. What has
 * to outlive this process is cloud/jobs.mjs's: `prepare(id)` does the server's half of what comes before and writes it
 * down, and `undo(run, { by })` puts things back when somebody stops the run.
 */
export async function startOutside({ task: taskId, options = {}, engine, agent = null, alone = false, prepare, undo, onStart = null }) {
  const task = taskOf(taskId);
  if (!task) throw new UserError('Unknown task.');
  if (active || starting) throw new UserError(BUSY);
  starting = true;
  try {
    const notReady = await task.ready(readWorkspace(), options);
    if (notReady) throw new UserError(notReady);
    onStart?.();
    const id = newId();
    const run = { id, task: taskId, workspace: currentWorkspace(), title: task.title, engine, ...(agent ? { agent } : {}), ...(alone ? { alone: true } : {}), outside: true, browser: false, status: 'running', started_at: new Date().toISOString(), finished_at: null, summary: null, error: null, cost_usd: null, duration_ms: null };
    await prepare(id);
    active = { run, events: [], child: null, cancelled: false, undo };
    save(run);
    emit(active, { kind: 'notice', text: alone ? 'OpenAdStudio began this by itself.' : `Started by ${agent ?? 'your agent'}.` });
    return run;
  } finally {
    starting = false;
  }
}

/** Takes up a run that was being done outside when an earlier process ended. */
export function resumeOutside(run, { undo }) {
  if (active) throw new Error('There is a run in progress already.');
  active = { run, events: writtenEvents(run.id), child: null, cancelled: false, undo };
}

/** Writes a line of the agent's in the log of its run. */
export function noteOutside(id, text) {
  if (active?.undo && active.run.id === id) emit(active, { kind: 'text', text: String(text).slice(0, 600) });
}

/** Ends a run done outside: `outcome` is what its record takes (`status`, and `summary`, `error` or `stopped_by`). */
export function endOutside(run, outcome) {
  const state = active?.run.id === run.id ? active : { run, events: writtenEvents(run.id) };
  Object.assign(run, outcome, { finished_at: new Date().toISOString(), duration_ms: Date.now() - Date.parse(run.started_at) });
  emit(state, { kind: 'end', status: run.status, error: run.error, ...(run.stopped_by ? { stopped_by: run.stopped_by } : {}) });
  save(run);
  if (state === active) active = null;
  told(run);
}

function stop(state) {
  // Nobody of ours is working: it is undone now, and the agent is told so the next time it calls.
  if (state.undo) return void state.undo(state.run, { by: state.stoppedBy });
  state.controller?.abort(new Error('Stopped.'));
  const child = state.child;
  if (!child || child.exitCode !== null) return;
  child.kill('SIGINT');
  setTimeout(() => child.exitCode === null && child.kill('SIGTERM'), 5000).unref();
  setTimeout(() => child.exitCode === null && child.kill('SIGKILL'), 10_000).unref();
}

/**
 * Stops the run in progress. `by` says who asked (the page's Stop button, unless told otherwise): written on the run and
 * in its log, so a stopped run always says who stopped it (notes I10 9).
 */
export function cancelRun(id, { by = 'page' } = {}) {
  if (!active || active.run.id !== id) throw new UserError('That run is not in progress.');
  const { run } = active;
  if (!active.cancelled) {
    active.stoppedBy = by;
    emit(active, { kind: 'notice', text: STOPPED_BY[by] ?? STOPPED_BY.page });
  }
  active.cancelled = true;
  stop(active);
  return run;
}

/** Stops the run in progress when the server shuts down, so no agent is left working unattended. In the web version nothing is: see leave (index.mjs). */
export function stopActiveRun() {
  if (active && !cloud()) {
    if (!active.cancelled) {
      active.stoppedBy = 'server';
      emit(active, { kind: 'notice', text: STOPPED_BY.server });
    }
    active.cancelled = true;
    stop(active);
  }
}

/** Who stopped a run, as its log and the page say it. */
export const STOPPED_BY = { page: 'Stopped with the Stop button.', agent: 'Stopped by your agent.', server: 'Stopped because OpenAdStudio was closed.' };

/** What the CLI prints when the session it was asked to resume is gone (Claude Code: "No conversation found"). */
const lostSession = (stderr) => /no conversation found|session .{0,40}not found|could not resume/i.test(String(stderr ?? ''));
const LOST_SESSION = 'The chat\'s earlier Claude session could not be resumed. Send it again: a new session starts, with the chat so far.';

/**
 * Why a brain run ended without its results, in one line for the page (notes I10 9), or null when it did not: stopped
 * (and by whom), out of time, the session gone, or what the brain or its CLI said. A result with no words at all is said
 * to be one, never left blank.
 */
export function endedWhy(state, run, engine) {
  if (state.cancelled) return state.stoppedBy === 'server' ? 'OpenAdStudio was closed before Claude answered.' : 'You stopped it before Claude answered.';
  if (state.timedOut) return `It took longer than ${minutes(TASKS[run.task]?.timeoutMs ?? RUN_TIMEOUT_MS)} and was stopped.`;
  if (lostSession(state.stderr)) return LOST_SESSION;
  if (state.result && !state.result.ok) return state.result.text ? `${engine.name} said: ${String(state.result.text).slice(0, 200)}` : `${engine.name} ended with an error and no words, after ${Math.round((Date.now() - Date.parse(run.started_at)) / 1000)} s.`;
  return run.error ?? null;
}
