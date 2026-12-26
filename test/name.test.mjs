// The name. It was called OpenAds until 23 Dec 2026: nobody reads that any more, what they had by that name goes on
// working, and what money or saved work hangs from is asked by the name it always had (CLAUDE.md, "The name").
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'openads-name-test-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'data');
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
globalThis.fetch = async () => {
  throw new Error('no network in this test');
};
after(() => rmSync(dir, { recursive: true, force: true }));

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const { HOSTED, dataFolder } = await import('../server/config.mjs');
const { submissionKey } = await import('../server/fal.mjs');

/** What a program says of the names, started with nothing of this test's own settings but `env`. */
function says(env, script) {
  const { PATH } = process.env;
  const { stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: ROOT, env: { PATH, ...env }, encoding: 'utf8' });
  assert.equal(stderr, '');
  return stdout.trim();
}
const WHERE = `const { home } = await import('./server/config.mjs'); console.log(home());`;

test('a folder there is from before stays the data folder, and a new one has the new name', () => {
  const [fresh, before, both] = ['fresh', 'before', 'both'].map((name) => join(dir, name));
  mkdirSync(join(before, '.openads'), { recursive: true });
  for (const name of ['.openads', '.openadstudio']) mkdirSync(join(both, name), { recursive: true });
  mkdirSync(fresh);
  assert.deepEqual([fresh, before, both].map((base) => dataFolder(base)), [join(fresh, '.openadstudio'), join(before, '.openads'), join(both, '.openads')]);
  assert.equal(says({ HOME: before, USERPROFILE: before }, WHERE), join(before, '.openads'));
  assert.equal(says({ HOME: fresh, USERPROFILE: fresh }, WHERE), join(fresh, '.openadstudio'));
});

test('a setting by its name of before is read, and today’s has the last word', () => {
  const HOME = join(dir, 'fresh');
  assert.equal(says({ HOME, OPENADS_HOME: '/before' }, WHERE), '/before');
  assert.equal(says({ HOME, OPENADS_HOME: '/before', OPENADSTUDIO_HOME: '/today' }, WHERE), '/today');
  assert.equal(says({ HOME, OPENADS_PORT: '4999' }, `await import('./server/config.mjs'); console.log(process.env.OPENADSTUDIO_PORT);`), '4999');
  // Set by a script once the program runs: it never lands in somebody's real folder.
  assert.equal(says({ HOME }, `const { home } = await import('./server/config.mjs'); process.env.OPENADS_HOME = '/late'; console.log(home());`), '/late');
});

test('the command of before starts the same program', () => {
  const run = (name) => spawnSync(process.execPath, [join(ROOT, 'bin', name), '--help'], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: join(dir, 'fresh') } }).stdout;
  assert.match(run('openadstudio.mjs'), /^OpenAdStudio \d/);
  assert.equal(run('openads.mjs'), run('openadstudio.mjs'));
});

test('fal is asked by the name it always was, or every film would be paid for again', () => {
  assert.deepEqual([submissionKey('abc'), submissionKey('abc', 2)], ['openads-abc', 'openads-abc-a2']);
});

test('the page and the helper agree on the address of the web version', () => {
  const page = /^const HOME = (.+);$/m.exec(readFileSync(join(ROOT, 'web', 'views', 'agent.js'), 'utf8'))[1];
  assert.equal(page.replace(/^'|'$/g, ''), String(HOSTED));
});

test('nobody reads the old name: not on the pages, nor in what an agent is told', () => {
  const texts = (folder) => readdirSync(join(ROOT, folder), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && /\.(js|html|css|md)$/.test(entry.name)).map((entry) => join(entry.parentPath ?? entry.path, entry.name));
  const old = [...texts('web'), ...texts('agent')].filter((file) => /\bOpenAds\b|\bopenads (serve|mcp|stop|helper)\b|OPENADS_(?!TOKEN__)/.test(readFileSync(file, 'utf8')));
  assert.deepEqual(old, []);
});
