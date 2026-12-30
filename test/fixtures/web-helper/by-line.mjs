import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { envFor } from './sealed.mjs';

/** What comes in the folder of a piece of work that is drawn (cloud/folder.mjs), as `tar` leaves it in `folder`, for the work of `ticket`. */
export async function bring(folder, { url, ticket, agent = 'claude-code' }) {
  const { programFor } = await import('../../../server/cloud/program.mjs');
  for (const { path, text } of programFor({ url, ticket, agent })) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  return folder;
}

/** The commands that were run and nobody has seen end. */
const running = new Set();
/** Ends what a test that failed left at work. */
export const endAll = () => Promise.all([...running].map((one) => (one.child.kill('SIGKILL'), one)));

/**
 * Runs one command of the program in `folder`, as an agent does in its terminal. Answers `{ text, failed, code, told }`: what
 * it answered, whether it went wrong, how it ended, and what it said meanwhile. The promise has the `child`, to end it.
 */
export function run(folder, args, { env = {}, cwd = folder } = {}) {
  const child = spawn(process.execPath, [join(folder, 'openadstudio.mjs'), ...args], { cwd, env: envFor(env), stdio: ['ignore', 'pipe', 'pipe'] });
  let text = '';
  let told = '';
  child.stdout.on('data', (chunk) => (text += chunk));
  child.stderr.on('data', (chunk) => (told += chunk));
  const ended = new Promise((done) => child.once('close', (code, signal) => {
    running.delete(ended);
    done({ text: text.trim(), failed: code !== 0, code, signal, told });
  }));
  running.add(ended);
  return Object.assign(ended, { child });
}
