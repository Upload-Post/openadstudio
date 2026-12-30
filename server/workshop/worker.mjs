// One piece of work of the workshop (index.mjs), in a program of its own: what draws (server/helper) with its files in a
// folder that is only of this work, for an agent that has no disk here. It is told what to do by whoever started it, over
// the channel between both, and does one thing at a time when it is its turn.
import { join } from 'node:path';

import { shutOff } from '../helper/guard.mjs';
import { toolbox } from '../helper/index.mjs';

shutOff(process.env, { workshop: true });

const say = (message) => (process.connected ? process.send(message) : null);
/** Where it broke, and never what was being said: the words of an error may be of somebody's business. */
const trouble = (error) => say({ trouble: [error?.name ?? 'Error', ...String(error?.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line)).slice(0, 6)].join('\n') });

/** The turns that are waited for, by their number. */
const turns = new Map();
let count = 0;
/** The turn it has, or null. What a program does goes one at a time (helper/index.mjs inside), so it is one at most. */
let mine = null;

/** Waits for a turn among the ones of the others. */
async function take({ signal, emit }) {
  const id = (count += 1);
  const late = setTimeout(() => emit('Waiting for its turn: other videos are being made now.'), 2000);
  let left;
  try {
    await new Promise((go, stop) => {
      turns.set(id, go);
      signal.addEventListener('abort', (left = () => stop(signal.reason)), { once: true });
      say({ turn: id });
    });
    signal.throwIfAborted();
    mine = id;
  } catch (error) {
    say({ free: id });
    throw error;
  } finally {
    clearTimeout(late);
    signal.removeEventListener('abort', left);
    turns.delete(id);
  }
}
function give() {
  if (mine !== null) say({ free: mine });
  mine = null;
}

/** Does `does` when there is room for it among the ones of the others: drawing and cutting take the whole of a processor. */
async function turn(does, job) {
  await take(job);
  try {
    return await does();
  } finally {
    give();
  }
}

/** Does what mostly waits for somebody else, like reading their site, with its turn given to the others meanwhile. */
async function aside(does, job) {
  give();
  say({ aside: true });
  try {
    return await does();
  } finally {
    say({ aside: false });
    await take(job);
  }
}

const box = toolbox({ client: { name: 'workshop' }, dir: join(process.cwd(), 'openadstudio'), far: { turn, aside }, trouble, ...(process.env.OPENADSTUDIO_WORKSHOP_WAIT ? { waitMs: Number(process.env.OPENADSTUDIO_WORKSHOP_WAIT) } : {}) });
const working = new Map();

process.on('message', async ({ go, stop, use, leave }) => {
  if (go) return turns.get(go)?.();
  if (stop) return working.get(stop)?.abort();
  if (leave) {
    await box.close();
    return process.exit(0);
  }
  if (!use) return undefined;
  const { id, name, args } = use;
  const call = new AbortController();
  working.set(id, call);
  const result = await box.use(name, args, { signal: call.signal });
  working.delete(id);
  let over = false;
  try {
    over = box.isOver(args.ticket);
  } catch {
    // A ticket that is none has nothing to be over.
  }
  return say({ id, result, over });
});
// Whoever started it is gone, however it went: it goes too, with whatever it had started.
process.on('disconnect', () => {
  try {
    process.kill(-process.pid, 'SIGKILL');
  } catch {
    process.exit(1);
  }
});
say({ ready: true });
