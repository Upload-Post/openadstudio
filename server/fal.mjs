import { readFileSync, rmSync, statSync } from 'node:fs';
import { basename } from 'node:path';

import { FAL_MCP, cloud, getSecret, helping } from './config.mjs';
import { safeAddress, writeDown } from './files.mjs';
import { McpError, mcpSession } from './mcp-client.mjs';
import { falOAuth } from './oauth.mjs';
import { UserError } from './workspace.mjs';

/**
 * What OpenAdStudio asks of fal when it makes a creative: prices, model runs and a
 * place to put a local file. All of it goes through fal's MCP server, which
 * takes the sign-in or an API key alike, so one path serves both connections.
 *
 * Nothing here decides what to generate. A run costs money: the caller is the
 * one that asked the user first.
 */

const CALL_TIMEOUT_MS = 75_000;
const WAIT_SECONDS = 25;
const MAX_BATCH = 8;
/** fal's storage takes a single PUT of up to 90 MB. */
export const MAX_UPLOAD_BYTES = 90 * 1024 * 1024;
/** Where fal keeps what its models make (its own files, and Google's storage under some of them): the server asks nowhere else. */
export const FAL_FILES = ['fal.media', 'fal.ai', 'fal.run', 'storage.googleapis.com'];

export class FalError extends Error {
  constructor(message, code = 'failed') {
    super(message);
    this.code = code;
  }
}

/** The Authorization header for fal: the sign-in when there is one, the pasted key otherwise. */
export async function falAuthorization() {
  const token = await falOAuth.accessToken().catch(() => null);
  if (token) return `Bearer ${token}`;
  const key = getSecret('fal_api_key');
  return key ? `Key ${key.value}` : null;
}

const short = (value, max = 300) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** How many times a call lost on the way is made again while fal works, and the first wait before it (each one is longer). */
export const PATIENCE = { tries: 5, ms: 1500 };
/** Whether fal itself answered, and turned the call down: the network, a time limit and a busy server are not an answer. */
const turnedDown = (error) => error instanceof McpError && error.detail !== null;
/** Whether a call was lost on the way, so making it again may work: a sign-in that is not taken any more is not that. */
const lostCall = (error) => !turnedDown(error) && !(error instanceof McpError && error.status !== null && error.status < 500 && ![408, 425, 429].includes(error.status));
/** Whether fal turned a call down for a passing reason: a limit of calls, a fault of its own. It says nothing of what was asked about. */
const busyNow = (error) => turnedDown(error) && /too many|rate.?limit|throttl|slow down|temporar|try again|unavailable|overloaded|timed? ?out|internal (?:server )?error|\b(?:429|50[0-4])\b/i.test(error.detail);
/**
 * Whether fal says it does not know the job it was asked about. Only those words end a job that is held: whatever else it
 * turns the question down for says nothing of the job, and taking it for lost would pay for it again.
 */
const unknownJob = (error) => turnedDown(error) && !busyNow(error) && /\b404\b|not[ _]found|(?:unknown|no such) (?:request|job)|(?:request|job)[^.{}]{0,80}(?:does not|doesn['’]t|no longer) exists?/i.test(error.detail);

/** Whether two accounts of fal, as `account()` tells them, are the same one. */
const sameAccount = (a, b) => Boolean(a && b) && (a.id && b.id ? a.id === b.id : a.name === b.name);
const asAnother = (held, now) =>
  now
    ? `It was asked for from another account of fal (${held.name}), and only that one can bring it. fal is connected as ${now.name} now: switch it back to ${held.name}, and it is brought, not paid again.`
    : `It was asked for from the account ${held.name} of fal, and fal would not say now which account is connected. Try again in a few minutes: with that one, it is brought, not paid again.`;

/**
 * fal answers 409 to a submission name it has seen before, whatever became of that job (10 Dec 2026): the name of a
 * piece lost, deleted or made in another copy can never be used again. Such an answer is `seen`.
 */
const seenBefore = (item) => item?.http_status === 409 || item?.status_code === 409;

/** Why fal turned a request down, in one line a person can act on. Never fal's raw answer. */
function refusal(item) {
  const errors = item?.errors ?? item?.field_errors ?? item?.error?.errors;
  if (Array.isArray(errors) && errors.length) {
    return errors.slice(0, 3).map((error) => `${[].concat(error.loc ?? []).filter((part) => part !== 'body').join('.')}: ${short(error.msg ?? error.message, 160)}`).join('; ');
  }
  if (seenBefore(item)) return 'fal had already been asked for this under the same name and would not start it again.';
  const said = item?.error?.message ?? item?.message ?? item?.reason?.message ?? item?.hint;
  if (typeof said === 'string' && said.trim()) return short(said);
  const status = typeof item?.status === 'string' ? item.status.replace(/_/g, ' ') : null;
  const http = Number.isInteger(item?.http_status) ? ` (HTTP ${item.http_status})` : '';
  return status ? `fal answered “${short(status, 40)}”${http}.` : `fal refused the request${http}.`;
}

/**
 * The name fal is given for a piece: its storage key (the file name, which never changes, so a piece made is found),
 * and from the second attempt on, the attempt (submissionKey('abc', 2) is 'openads-abc-a2').
 */
export const submissionKey = (key, attempt = 0) => `openads-${key}${Number.isInteger(attempt) && attempt > 0 ? `-a${attempt}` : ''}`;

/**
 * Runs requests named by their storage key (`{ endpoint, input, store, about }`), each under `name(store, attempts[store])`,
 * and asks again under the next attempt every one fal says it has seen before (see seenBefore), up to `tries` times.
 * `onAttempt(store, attempt)` is told each new attempt first, to keep it with the piece. Answers as `run` does, in order.
 *
 * Two requests for the same piece (two lines with the same words) are one job: asked twice, fal would refuse the
 * second name as seen and it would be paid again under the next one (review of I6). Every index gets the one answer.
 *
 * `jobs[store]` is the job fal took for a piece whose answer was never read (the panel stopped or restarted while it
 * ran): `onJob(store, handle)` keeps it as fal takes it, `onJob(store, null)` drops it once its answer is in. A piece fal
 * says it has seen is first looked for there (`fal.resume`), and only asked again, and paid again, when it is not. An
 * answer that could not be read (`unread`) is still there to be read: its job is kept and nothing is asked again.
 * `about`, when a request has it, is kept with its job: what is needed to write the piece down without the request.
 * `account` is the one of fal the requests go to (`client.account`), kept with each job too. A piece held on another
 * account is not asked for on this one, which knows nothing of it and would charge for it: the answer is `refused`. So is
 * the one of a job fal would not speak of just now. Its job is kept.
 *
 * `sent[store]` is the attempt a piece was last sent under when no answer to the sending itself came (the connection
 * dropped right then): fal may have taken it, and there is no job to read. When fal then says it has seen the name, the
 * piece may be paid for already, so it is not asked again on its own: the answer is `{ ok: false, unsure: true }`, and
 * the next time it is asked goes under a new attempt. `onSent(store, attempt | null)` keeps and drops that mark.
 * `careful` takes every name that was seen, with no job to read, that way: on a server the records of a person may have
 * come back from an older copy, and a name seen is then a piece that was paid for. Only a job fal said had failed is not.
 * `hold` leaves the job of a piece that is made to whoever asked, who lets it go once the piece is here and written down: when
 * its file does not arrive, or the process is closed right then, it is read from that job and not paid again.
 */
export async function runAttempts(fal, requests, { attempts = {}, jobs = {}, sent = {}, onAttempt = () => {}, onJob = () => {}, onSent = () => {}, name = submissionKey, tries = 3, signal = null, onWait = null, account = null, careful = false, hold = false } = {}) {
  const pieces = [];
  const where = requests.map((request) => {
    const at = pieces.findIndex((piece) => piece.store === request.store);
    if (at >= 0) return at;
    pieces.push(request);
    return pieces.length - 1;
  });
  const answers = new Array(pieces.length).fill(null);
  const keepJob = (store, job) => {
    if (job) jobs[store] = job;
    else delete jobs[store];
    onJob(store, job);
  };
  const keepSent = (store, attempt) => {
    if (attempt === null) delete sent[store];
    else sent[store] = attempt;
    onSent(store, attempt);
  };
  const ask = (due) => due.map((at) => ({ endpoint: pieces[at].endpoint, input: pieces[at].input, key: name(pieces[at].store, attempts[pieces[at].store] ?? 0) }));
  /** The account of fal that holds this very piece, when it is not the one connected now. */
  const elsewhere = ({ store }) => (jobs[store]?.account && jobs[store].attempt === (attempts[store] ?? 0) && !sameAccount(jobs[store].account, account) ? jobs[store].account : null);
  // The jobs whose answer is in: let go together at the end, for another one asked again may take minutes, or fail, and
  // what fal made of these is only here until whoever asked has written it down.
  const read = new Set();
  let due = pieces.map((_, at) => at).filter((at) => {
    const other = elsewhere(pieces[at]);
    if (other) answers[at] = { ok: false, refused: true, error: asAnother(other, account) };
    return !other;
  });
  for (let round = 0; due.length && round <= tries; round += 1) {
    const asked = due;
    // Sent before under this very name, and nobody heard what fal said to it.
    const unheard = new Set(asked.map((at) => pieces[at].store).filter((store) => sent[store] === (attempts[store] ?? 0)));
    // The ones fal takes now: what comes of them is known below, and an older job held for a piece is another matter.
    const begun = new Set();
    const got = await fal.run(ask(asked), {
      signal,
      onWait,
      onSend: (index) => keepSent(pieces[asked[index]].store, attempts[pieces[asked[index]].store] ?? 0),
      onHeard: (index) => keepSent(pieces[asked[index]].store, null),
      onAccept: (index, job) => {
        const { store, about } = pieces[asked[index]];
        begun.add(store);
        keepJob(store, { ...job, attempt: attempts[store] ?? 0, ...(about ? { about } : {}), ...(account ? { account } : {}) });
      },
    });
    // Seen before: the job fal took under this name, when it was kept or fal says which, is read instead of paying again.
    const known = new Map(asked.map((at, index) => [at, jobs[pieces[at].store]?.attempt === (attempts[pieces[at].store] ?? 0) ? jobs[pieces[at].store] : (got[index]?.job ?? null)]));
    const lost = asked.filter((at, index) => got[index]?.seen && known.get(at) && typeof fal.resume === 'function');
    const found = lost.length ? await fal.resume(lost.map((at) => known.get(at)), { signal, onWait }) : [];
    const again = [];
    for (const [index, at] of asked.entries()) {
      const store = pieces[at].store;
      const kept = lost.indexOf(at);
      answers[at] = kept >= 0 && (found[kept]?.ok || found[kept]?.unread || found[kept]?.refused) ? found[kept] : got[index];
      if (answers[at]?.unread || answers[at]?.refused) continue;
      if (answers[at]?.ok || !answers[at]?.seen) {
        // Turned down before it began (no credit, a limit of calls), it says nothing of a job held from before.
        if (jobs[store] && answers[at]?.ok) read.add(store);
        else if (jobs[store] && (answers[at]?.ended || begun.has(store))) keepJob(store, null);
        // fal said it failed, so it was not paid: the next time it is asked it is another piece, and no doubt is told of it.
        if (careful && answers[at]?.ended) onAttempt(store, (attempts[store] = (attempts[store] ?? 0) + 1));
        continue;
      }
      if (round >= tries) continue;
      if (jobs[store]) keepJob(store, null);
      attempts[store] = (attempts[store] ?? 0) + 1;
      onAttempt(store, attempts[store]);
      if (careful ? kept < 0 || found[kept]?.gone : kept < 0 && unheard.has(store)) answers[at] = { ok: false, unsure: true, error: 'fal had already been asked for this and its answer never arrived here, so it may be paid for already. Nothing was asked this time: making it again pays for it again.' };
      else again.push(at);
    }
    due = again;
  }
  if (!hold) for (const store of read) keepJob(store, null);
  return where.map((at) => answers[at]);
}

/** What fal said when it refused a whole batch: the batch as JSON (it names every request), or null. */
function refusedBatch(error) {
  if (!(error instanceof McpError) || typeof error.detail !== 'string') return null;
  try {
    const parsed = JSON.parse(error.detail);
    return parsed && Array.isArray(parsed.batch_items) ? parsed : null;
  } catch {
    return null;
  }
}

/** The handles `wait_for_jobs` needs back, and nothing else. */
const handle = (job) => ({ index: job.index, endpoint_id: job.endpoint_id, request_id: job.request_id, status_url: job.status_url, response_url: job.response_url });

/** Waits, and stops waiting the moment the owner stops the run. */
const pause = (ms, signal) =>
  new Promise((done) => {
    if (signal?.aborted) return done();
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', () => (clearTimeout(timer), done()), { once: true });
  });

/** `call`, made again when it is lost on the way or fal is too busy to answer: only for calls that ask how something is going, which cost nothing. */
async function patiently(call, tool, args, signal) {
  for (let lost = 1; ; lost += 1) {
    try {
      return await call(tool, args);
    } catch (error) {
      if (signal?.aborted || lost > PATIENCE.tries || !(lostCall(error) || busyNow(error))) throw error;
      await pause(PATIENCE.ms * lost, signal);
    }
  }
}

/**
 * Waits for jobs fal took (`{ index, ...handle, cancel_url }`) and gives each answer to `put(index, answer)`: `ended` when
 * fal says the job failed or was stopped, `unread` when it is done and its result did not come. `wait: false` asks once
 * and leaves the ones still running without an answer.
 */
function settler(call) {
  return async function settle(accepted, put, { signal = null, onWait = null, wait = true } = {}) {
    let pending = accepted.map(handle);
    const cancels = new Map(accepted.map((job) => [job.index, job.cancel_url]));
    while (pending.length) {
      if (signal?.aborted) {
        // Stopping is the user's own request: the jobs still in the queue are told to stop too.
        await Promise.allSettled(pending.map((job) => call('cancel_job', { endpoint_id: job.endpoint_id, request_id: job.request_id, ...(cancels.get(job.index) ? { cancel_url: cancels.get(job.index) } : {}) })));
        signal.throwIfAborted();
      }
      const answer = await patiently(call, 'wait_for_jobs', { jobs: pending, timeout_seconds: wait ? WAIT_SECONDS : 0 }, signal);
      const still = [];
      for (const job of answer?.jobs ?? []) {
        const mine = pending.find((entry) => entry.index === job.index);
        if (!mine) continue;
        if (!job.terminal) {
          still.push(mine);
        } else if (job.status === 'completed' && job.result) {
          put(job.index, { ok: true, result: job.result });
        } else if (job.status === 'completed') {
          // Finished, but the result did not fit in a grouped answer: read it on its own.
          const single = await patiently(call, 'wait_for_jobs', { jobs: [{ ...mine, index: 0, read_mode: 'result' }], timeout_seconds: 0 }, signal);
          const result = single?.jobs?.[0]?.result;
          put(job.index, result ? { ok: true, result } : { ok: false, unread: true, error: 'fal finished the job but its result could not be read. Try again in a moment: it is read, not paid again.' });
        } else {
          put(job.index, { ok: false, ended: true, error: refusal(job), ...(seenBefore(job) ? { seen: true } : {}) });
        }
      }
      // A job the answer left out stays in the list: it is asked about again.
      for (const entry of pending) if (!(answer?.jobs ?? []).some((job) => job.index === entry.index)) still.push(entry);
      pending = still;
      if (!wait) return;
      if (pending.length) {
        onWait?.(pending.length);
        await sleep(2000);
      }
    }
  };
}

function client(call, fetchImpl) {
  const settle = settler(call);
  /** The account of fal everything goes to, `{ id, name }`, or null when it would not say. It can change with no new sign-in. */
  const account = async () => {
    const said = (await patiently(call, 'check_account_status').catch(() => null))?.account;
    const [id, name] = [said?.id, said?.name].map((value) => (typeof value === 'string' || Number.isInteger(value) ? short(value, 120) : ''));
    return id || name ? { id: id || null, name: name || id } : null;
  };
  return {
    account,

    /** Unit prices: { [endpoint]: { price, unit } }. An endpoint fal has no price for is left out. */
    async prices(endpoints) {
      const ids = [...new Set(endpoints)].slice(0, 50);
      if (!ids.length) return {};
      const answer = await call('get_pricing', { endpoint_ids: ids });
      const out = {};
      for (const row of answer?.prices ?? []) {
        if (typeof row?.endpoint_id === 'string' && Number.isFinite(row.unit_price)) out[row.endpoint_id] = { price: row.unit_price, unit: short(row.unit, 40) };
      }
      return out;
    },

    /** What one exact request would cost in USD, or null when fal cannot say. Never runs anything. */
    async estimate(endpoint, input) {
      try {
        const answer = await call('estimate_cost', { endpoint_id: endpoint, input });
        return answer?.status === 'estimated' && Number.isFinite(answer.estimated_cost_usd) ? answer.estimated_cost_usd : null;
      } catch {
        return null;
      }
    },

    /**
     * Runs independent requests and waits for all of them. Each request is
     * `{ endpoint, input, key }`; `key` names the generation, so asking again
     * with the same key and input finds the first job instead of paying twice.
     * Answers in order: `{ ok: true, result }` or `{ ok: false, error }`.
     */
    async run(requests, { signal = null, onWait = null, onAccept = null, onSend = null, onHeard = null } = {}) {
      const out = new Array(requests.length).fill(null);
      for (let start = 0; start < requests.length; start += MAX_BATCH) {
        const batch = requests.slice(start, start + MAX_BATCH);
        signal?.throwIfAborted();
        // Told before they go and again once fal answered: a sending whose answer never comes may have been taken.
        batch.forEach((_, index) => onSend?.(start + index));
        let submitted;
        try {
          submitted = await call('submit_jobs', {
            requests: batch.map((request, index) => ({ index, endpoint_id: request.endpoint, input: request.input, ...(request.key ? { submission_key: request.key } : {}) })),
          });
        } catch (error) {
          // A batch fal refused as a whole comes as an error that holds every request's answer: read them one by one.
          submitted = refusedBatch(error);
          if (!submitted) {
            // A fault of fal's own does not say whether they were taken: they stay as sent and not heard of.
            if (!lostCall(error) && !busyNow(error)) batch.forEach((_, index) => onHeard?.(start + index));
            throw error;
          }
        }
        const accepted = (submitted?.jobs ?? []).filter((job) => job?.request_id);
        // Told as fal takes them: a job whose answer is never read (the panel stopped) can be read later, not paid again.
        for (const job of accepted) onAccept?.(start + job.index, handle(job));
        const taken = new Set(accepted.map((job) => job.index));
        batch.forEach((request, index) => {
          if (taken.has(index)) return void onHeard?.(start + index);
          const item = (submitted?.batch_items ?? []).find((entry) => entry?.index === index) ?? submitted;
          if (!(item?.http_status >= 500)) onHeard?.(start + index);
          const job = seenBefore(item) && typeof item?.request_id === 'string' ? handle({ ...item, index, endpoint_id: request.endpoint }) : null;
          out[start + index] = { ok: false, error: refusal(item), ...(seenBefore(item) ? { seen: true } : {}), ...(job ? { job } : {}) };
        });
        await settle(accepted, (index, answer) => (out[start + index] = answer), { signal, onWait });
      }
      return out;
    },

    /**
     * The answers of jobs fal already took (`handle`s that `run` told `onAccept`), waiting for any still running.
     * Answers in order, as `run` does; a job that failed is `ended`, one fal does not know is `gone`, and with
     * `wait: false` one it is still at is `running`. When fal cannot be reached it throws: the job is still there, and
     * taking it for lost would pay for it again. So would taking any other refusal for that: a limit of calls, or a job
     * of another account than the one connected now (`handle.account`), is `refused`, and its job is there to be asked
     * about again.
     */
    async resume(handles, { signal = null, onWait = null, wait = true } = {}) {
      const out = new Array(handles.length).fill(null);
      const lost = new Set();
      const read = async (jobs) => {
        try {
          await settle(jobs, (index, answer) => (out[index] = answer), { signal, onWait, wait });
        } catch (error) {
          if (signal?.aborted || !turnedDown(error)) throw error;
          // fal turns the whole call down for one job it does not know: each is asked about on its own.
          const left = jobs.filter((job) => out[job.index] === null);
          if (left.length > 1) {
            for (const job of left) await read([job]);
            return;
          }
          const [{ index }] = left;
          const held = handles[index].account ?? null;
          const now = held ? await account() : null;
          if (held && !sameAccount(held, now)) out[index] = { ok: false, refused: true, error: asAnother(held, now) };
          else if (unknownJob(error)) lost.add(index);
          else out[index] = { ok: false, refused: true, error: `fal would not say how it is going (“${short(error.message, 160)}”). It is still there: try again in a few minutes, and it is brought, not paid again.` };
        }
      };
      const jobs = handles.map((job, index) => ({ ...job, index })).filter((job) => job.request_id && job.endpoint_id);
      if (jobs.length) await read(jobs);
      return out.map((answer, index) => answer ?? (!wait && jobs.some((job) => job.index === index) && !lost.has(index) ? { ok: false, running: true, error: 'fal is still at it.' } : { ok: false, gone: true, error: 'fal no longer had the job it was asked for before.' }));
    },

    /** Puts a local file on fal's storage and returns the address models can read it from. */
    async upload(path, contentType) {
      const size = statSync(path).size;
      if (size > MAX_UPLOAD_BYTES) throw new FalError(`${basename(path)} is larger than the 90 MB fal accepts in one upload.`, 'too_large');
      const slot = await call('upload_file', { prepare_upload: true, file_name: basename(path), file_size: size });
      if (typeof slot?.upload_url !== 'string' || typeof slot?.file_url !== 'string') throw new FalError('fal did not give a place to upload the file.');
      if (cloud() && !safeAddress(slot.upload_url, { beside: FAL_MCP })) throw new FalError('fal gave a place to upload the file that is not an https address.');
      const response = await fetchImpl(slot.upload_url, {
        ...(cloud() ? { redirect: 'error' } : {}),
        method: slot.method === 'POST' ? 'POST' : 'PUT',
        headers: { ...(slot.headers ?? {}), ...(contentType && !slot.headers?.['Content-Type'] ? { 'Content-Type': contentType } : {}) },
        body: readFileSync(path),
        signal: AbortSignal.timeout(10 * 60_000),
      });
      await response.arrayBuffer().catch(() => {});
      if (!response.ok) throw new FalError(`fal storage answered HTTP ${response.status} to the upload.`);
      return slot.file_url;
    },
  };
}

/**
 * Opens a session with fal and hands `fn` the client above. Closes it whatever happens. A sign-in's token may last five
 * minutes and a film takes three or four: every call goes with the one that is good right then, not with the first one.
 */
export async function withFal(fn, { fetchImpl = fetch, authorization = null, url = FAL_MCP } = {}) {
  if (helping()) throw new UserError('Nothing is paid from here: films are made from the dashboard.');
  const header = authorization ?? (await falAuthorization());
  if (!header) throw new FalError('fal is not connected. Connect it in Connections first.', 'not_connected');
  const signed = async (address, init) => {
    const now = authorization || address !== url || !init?.headers?.authorization ? null : await falAuthorization();
    return fetchImpl(address, now ? { ...init, headers: { ...init.headers, authorization: now } } : init);
  };
  return mcpSession(url, header, (call) => fn(client(call, fetchImpl)), { fetchImpl: signed, timeoutMs: CALL_TIMEOUT_MS });
}

/**
 * Fetches a finished file from fal's storage into `path`, written down as it comes. Only https addresses are followed, and
 * the server follows only the ones where fal keeps its files, never sent on from there to another. An error is `passing` when
 * the file is still there and may come the next time: the connection, or a fault of whoever keeps it.
 */
export async function download(url, path, { fetchImpl = fetch, maxBytes = 600 * 1024 * 1024, signal = null } = {}) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new FalError('fal returned a file address that is not a link.');
  }
  if (!safeAddress(url, { beside: FAL_MCP })) throw new FalError('fal returned a file address that is not https.');
  if (cloud() && !safeAddress(url, { beside: FAL_MCP, hosts: FAL_FILES })) throw new FalError(`fal keeps the file at ${parsed.hostname}, which OpenAdStudio does not know.`);
  const limit = AbortSignal.timeout(10 * 60_000);
  const later = (error, passing = true) => Object.assign(error, { passing });
  const response = await fetchImpl(parsed, { signal: signal ? AbortSignal.any([signal, limit]) : limit, ...(cloud() ? { redirect: 'error' } : {}) }).catch((error) => Promise.reject(later(error)));
  if (!response.ok) throw later(new FalError(`The generated file could not be downloaded (HTTP ${response.status}).`), response.status >= 500 || [408, 425, 429].includes(response.status));
  try {
    const { bytes } = await writeDown(response.body ?? [Buffer.from(await response.arrayBuffer())], path, { most: maxBytes, tooBig: 'The generated file is larger than expected.' });
    return bytes;
  } catch (error) {
    rmSync(path, { force: true });
    if (error instanceof UserError) throw new FalError(error.message);
    throw later(error);
  }
}
