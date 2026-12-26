// The casting of a generated presenter: several photographs of the same description are made, and the brain keeps
// the one that looks least generated. A photograph is the cheapest piece of an ad and the first thing a viewer
// judges, and every clip is filmed from it, so a waxy face is paid for many times over.
//
// The brain only looks: it is shown the candidates as pictures in `creative/cast/` (each whole and close on the
// face) and writes which one it keeps in `creative/cast/pick.json`. It runs offline (no web, no browser, no
// Upload-Post, no shell), with a short limit; when it cannot be asked, fails or answers nonsense, the first candidate
// is kept, so a make never stops on it. It is free: nothing here is fal's or the ledger's business.

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { ROOT, UPLOAD_POST_MCP, currentWorkspace, ensureDir, home, readJson, readSettings } from './config.mjs';
import { buildClaudeCommand, claudeMcpConfig } from './engines/claude.mjs';
import { buildCodexCommand } from './engines/codex.mjs';
import { codexSettings, detectEngines, pickEngine } from './engines/index.mjs';
import { ffmpeg } from './media.mjs';
import { workspaceDir } from './workspace.mjs';

/** How long the brain may look, and how the candidates are shown to it. */
export const PICK = { timeoutMs: 4 * 60_000, whole: 720, face: 1000, faceShare: 0.6, why: 300 };

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const castDir = (ws) => join(workspaceDir(ws), 'creative', 'cast');

/**
 * The candidates laid out for the brain: each photograph whole (`a.jpg`) and close on the upper part, where the face
 * is, at the size it was made (`a-face.jpg`). Answers their letters, in the order given.
 */
export async function prepareCast(files, ws = currentWorkspace(), { signal = null } = {}) {
  const dir = castDir(ws);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const letters = [];
  for (const [index, file] of files.entries()) {
    const letter = LETTERS[index];
    await ffmpeg(['-i', file, '-vf', `scale=${PICK.whole}:-2:flags=lanczos`, '-frames:v', '1', '-q:v', '3', join(dir, `${letter}.jpg`)], { signal, timeoutMs: 60_000 });
    await ffmpeg(['-i', file, '-vf', `crop=iw:ih*${PICK.faceShare}:0:0,scale=${PICK.face}:-2:flags=lanczos`, '-frames:v', '1', '-q:v', '2', join(dir, `${letter}-face.jpg`)], { signal, timeoutMs: 60_000 });
    letters.push(letter);
  }
  return letters;
}

/** What the brain is told: the task, with the candidates and who was described. */
export function pickPrompt(letters, look, lines = []) {
  const list = letters.map((letter) => `- Candidate ${letter}: \`creative/cast/${letter}.jpg\` (whole) and \`creative/cast/${letter}-face.jpg\` (close on the face)`).join('\n');
  return readFileSync(join(ROOT, 'agent', 'tasks', 'pick-face.md'), 'utf8').replaceAll('{{candidates}}', list).replaceAll('{{look}}', String(look ?? '').slice(0, 600)).replaceAll('{{letters}}', letters.join(', ')).replaceAll('{{lines}}', lines.length ? lines.slice(0, 12).map((line) => `- ${String(line).replace(/\s+/g, ' ').slice(0, 200)}`).join('\n') : '- (none)');
}

/**
 * What the brain wrote, coerced: the letter it keeps (one of `letters`), why in a sentence, and its order from the
 * most natural to the least. Null when it is not a choice among them.
 */
export function readPick(ws = currentWorkspace(), letters = []) {
  const raw = readJson(join(castDir(ws), 'pick.json'));
  const pick = typeof raw?.pick === 'string' ? raw.pick.trim().toLowerCase() : null;
  if (!pick || !letters.includes(pick)) return null;
  const why = typeof raw.why === 'string' && raw.why.trim() ? raw.why.trim().replace(/\s+/g, ' ').slice(0, PICK.why) : null;
  const order = Array.isArray(raw.order) ? [...new Set(raw.order.map((item) => String(item).trim().toLowerCase()).filter((item) => letters.includes(item)))] : [];
  return { pick, why, order };
}

/**
 * Asks the brain, offline, and waits for it to end. True when it ended well. Never started under the test runner:
 * tests give their own `ask`.
 */
export async function askBrain(prompt, { ws = currentWorkspace(), signal = null, timeoutMs = PICK.timeoutMs } = {}) {
  if (process.env.NODE_TEST_CONTEXT) return false;
  const engine = pickEngine(await detectEngines(), readSettings().engine);
  if (!engine) return false;
  const cwd = workspaceDir(ws);
  const mcpConfigPath = join(ensureDir(join(home(), 'tmp')), `pick-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}.mcp.json`);
  let command;
  if (engine.id === 'claude') {
    writeFileSync(mcpConfigPath, JSON.stringify(claudeMcpConfig({ authorization: null, mcpUrl: UPLOAD_POST_MCP })), { mode: 0o600 });
    command = buildClaudeCommand({ bin: engine.bin, flags: engine.flags, mcpConfigPath, offline: true });
  } else {
    command = buildCodexCommand({ bin: engine.bin, workspace: cwd, authorization: null, mcpUrl: UPLOAD_POST_MCP, offline: true, settings: codexSettings() });
  }
  try {
    return await new Promise((resolve) => {
      const child = spawn(command.bin, command.args, { cwd, env: command.env, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
      const stop = () => {
        if (child.exitCode !== null) return;
        child.kill('SIGINT');
        setTimeout(() => child.exitCode === null && child.kill('SIGKILL'), 5000).unref();
      };
      const timer = setTimeout(stop, timeoutMs);
      signal?.addEventListener('abort', stop, { once: true });
      const done = (ok) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
        resolve(ok);
      };
      child.on('error', () => done(false));
      child.on('close', (code) => done(code === 0));
      child.stdin.on('error', () => {});
      child.stdin.end(prompt);
    });
  } finally {
    rmSync(mcpConfigPath, { force: true });
  }
}

/**
 * Which of the photographs is kept. `files` are the candidates in order; `ask(prompt, options)` is how the brain is
 * reached (askBrain, replaced in tests). Answers `{ index, why, by, order }`: `by` is `brain` when it chose, `first`
 * when it could not be asked or did not choose (the first candidate is kept then). One candidate needs no asking.
 */
export async function pickFace(files, { ws = currentWorkspace(), look = '', lines = [], signal = null, ask = askBrain } = {}) {
  const first = { index: 0, why: null, by: 'first', order: [] };
  if (files.length < 2 || files.some((file) => !existsSync(file))) return first;
  try {
    const letters = await prepareCast(files, ws, { signal });
    await ask(pickPrompt(letters, look, lines), { ws, signal });
    signal?.throwIfAborted();
    const read = readPick(ws, letters);
    if (!read) return first;
    return { index: letters.indexOf(read.pick), why: read.why, by: 'brain', order: read.order.map((letter) => letters.indexOf(letter)) };
  } catch (error) {
    if (signal?.aborted) throw error;
    return first;
  }
}
