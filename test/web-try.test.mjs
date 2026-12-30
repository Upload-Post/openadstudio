// scripts/try-web.mjs, the web version on this computer for somebody who wants to look at it: run as a command, with a small
// browser in the place of theirs, and ended with Ctrl+C.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { visitor } from '../scripts/fake-services.mjs';
import { holds, onTheirComputer } from './fixtures/web-bring/computer.mjs';
import { put } from './fixtures/web-helper/business.mjs';
import { ROOT, until } from './fixtures/web-whole/programs.mjs';

const scratch = mkdtempSync(join(tmpdir(), 'oay-'));
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_STORAGE', 'OPENADSTUDIO_HELPER']) delete process.env[name];
process.env.OPENADSTUDIO_HOME = join(scratch, 'nobody');
const running = [];
after(async () => {
  await Promise.all(running.map(({ child, over }) => (child.kill('SIGINT'), over)));
  for (const folder of [scratch, ...running.map(({ temporary }) => temporary).filter(Boolean)]) rmSync(folder, { recursive: true, force: true });
});

/** The command. `url`: the address it leaves; `its`: the folder where it keeps what it makes, in a temporary folder of its own to be found by. */
async function tryIt(args = []) {
  const temporary = mkdtempSync(join(tmpdir(), 'oaz-'));
  const child = spawn(process.execPath, [join(ROOT, 'scripts', 'try-web.mjs'), ...args], { env: { PATH: process.env.PATH, HOME: join(scratch, 'home'), TMPDIR: temporary }, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => (said += text));
  const over = new Promise((done) => child.once('close', (code) => done(code)));
  running.push({ child, over, temporary });
  await until(() => said.includes('Ctrl+C ends it') || child.exitCode !== null, 'the address to open');
  const its = readdirSync(temporary).find((name) => name.startsWith('oat-'));
  return { child, over, its: its && join(temporary, its), said: () => said, url: /\n {2}(http:\/\/127\.0\.0\.1:\d+)\n/.exec(said)?.[1] };
}

test('it leaves an address: signed out, one click signs in, and Ctrl+C takes all of it away and nothing else', async () => {
  const bystander = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  running.push({ child: bystander, over: new Promise((done) => bystander.once('close', done)) });
  const { child, over, its, said, url } = await tryIt();
  assert.ok(url && existsSync(its), said());
  assert.match(said(), /Made up: Upload-Post .*, TikTok .*, and fal .*\. Nothing is published there and nothing is paid\./);

  const browser = visitor(url);
  const first = await (await browser.go('/')).text();
  assert.match(first, /href="\/auth\/upload-post[^"]*">Sign in with Upload-Post</);
  // The one click, with nobody chosen on the way.
  const [, href] = /href="(\/auth\/upload-post[^"]*)"/.exec(first);
  assert.match(await (await browser.go(href)).text(), /<script[^>]* src="\/v-[0-9a-f]{12}\/app\.js"/, 'nothing is asked on the way in');
  await browser.open();
  const { status, body } = await browser.api('GET', '/api/state');
  assert.equal(status, 200);
  assert.equal(body.cloud.email, 'ana@example.com');
  assert.deepEqual(body.workspace.ads, []);

  child.kill('SIGINT');
  assert.equal(await over, 0, said());
  await assert.rejects(fetch(url), 'its server is gone');
  assert.equal(existsSync(its), false, 'and what it made');
  assert.equal(bystander.exitCode, null, 'whatever it did not start goes on');
});

test('ended by force, it leaves nothing running either', async () => {
  const { child, over, its, url } = await tryIt();
  assert.equal((await fetch(`${url}/healthz`)).status, 200);
  child.kill('SIGKILL');
  await over;
  await until(async () => !(await fetch(`${url}/healthz`).catch(() => null)), 'the end of its server');
  rmSync(its, { recursive: true, force: true });
});

test('--with a folder, their dashboard has its business, its videos and the numbers of its ads', async () => {
  const { home, root } = await onTheirComputer(join(scratch, 'computer'), { account: '7300000000000000009', others: 4 });
  put(root, 'results/latest.json', { version: 1, launch_id: 'abcd12', fetched_at: '2026-12-22T09:00:00.000Z', currency: 'EUR', rows: [{ hook: 'first-try', label: 'The first try', spend: 41.5, impressions: 9000, clicks: 300, signups_tiktok: 3 }], totals: { spend: 41.5, impressions: 9000, clicks: 300 } });
  const had = holds(home);
  const { child, over, its, said, url } = await tryIt(['--with', home]);
  assert.ok(url, said());
  assert.match(said(), /“Slotly” \(slotly\.example\) is there now, with 2 scenes, 1 finished video, 1 ad, 4 winning ads and 1 competitor\./);
  const browser = visitor(url);
  await (await browser.go('/auth/upload-post')).text();
  await browser.open();
  assert.equal((await browser.api('POST', '/api/results/read', {})).status, 200);
  const { workspace, creative, launch, results: { results } } = (await browser.api('GET', '/api/state')).body;
  assert.equal(workspace.business.name, 'Slotly');
  assert.ok(creative.videos.find((one) => one.hook === 'quiet-phone')?.current);
  assert.equal(launch.launch.ads['first-try'].id, 'a-1');
  const [row] = results.rows;
  assert.deepEqual([row.spend, row.clicks], [41.5, 300], 'the made-up TikTok answers what that folder had');
  child.kill('SIGINT');
  assert.equal(await over, 0, said());
  assert.equal(existsSync(its), false);
  assert.deepEqual(holds(home), had);
});

test('a folder that is not one of OpenAdStudio is said at once, and nothing is started', async () => {
  const { over, said } = await tryIt(['--with', join(scratch, 'nowhere')]);
  assert.equal(await over, 1);
  assert.match(said(), /^--with takes the data folder of an OpenAdStudio, the one that has “workspaces” in it\.\n$/);
});
