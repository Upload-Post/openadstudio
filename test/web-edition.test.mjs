// The files of the page are named after what they are (server/cloud/pages.mjs EDITION): whatever a proxy keeps, a page of a
// new version never runs with the scripts of the one before.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scratch = mkdtempSync(join(tmpdir(), 'oat-'));
process.env.OPENADSTUDIO_HOME = join(scratch, 'home');
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_STORAGE']) delete process.env[name];
const realFetch = globalThis.fetch;
globalThis.fetch = (to, options) => {
  if (!['127.0.0.1', 'localhost'].includes(new URL(to).hostname)) throw new Error(`Went out: ${to}`);
  return realFetch(to, options);
};
const { startServices, visitor } = await import('../scripts/fake-services.mjs');
const world = await startServices({ film: join(scratch, 'none.mp4') });
Object.assign(process.env, world.env);
const { createGateway, readSettings } = await import('../server/cloud/gateway.mjs');
const { EDITION, dated } = await import('../server/cloud/pages.mjs');
const web = (name) => readFileSync(fileURLToPath(new URL(`../web/${name}`, import.meta.url)), 'utf8');

const place = http.createServer().listen(0, '127.0.0.1');
await new Promise((resolve) => place.once('listening', resolve));
const { port } = place.address();
await new Promise((resolve) => place.close(resolve));
const url = `http://127.0.0.1:${port}`;
mkdirSync(join(scratch, 'data'));
const gate = createGateway(readSettings({ ...world.env, OPENADSTUDIO_URL: url, OPENADSTUDIO_PORT: String(port), OPENADSTUDIO_DATA: join(scratch, 'data') }), { print: () => {} });
await new Promise((resolve) => gate.server.listen(port, '127.0.0.1', resolve));
after(async () => {
  await gate.close();
  await world.close();
  rmSync(scratch, { recursive: true, force: true });
});
const named = (html) => [...html.matchAll(/(?:href|src)="(\/[^"]+\.(?:js|css|svg))"/g)].map(([, to]) => to);

test('every page names its files under the edition they are of, signed in or not, and they are there', async () => {
  const ana = await visitor(url).signIn('ana');
  for (const html of [await (await fetch(url)).text(), await ana.open()]) {
    const files = named(html);
    assert.ok(files.length >= 3, html.slice(0, 400));
    for (const file of files) {
      assert.ok(file.startsWith(`/${EDITION}/`), file);
      const answer = await fetch(url + file);
      assert.equal(answer.status, 200, file);
      assert.equal(await answer.text(), web(file.slice(EDITION.length + 2)), file);
    }
  }
  assert.ok(named(await ana.open()).includes(`/${EDITION}/app.js`));
});

test('the scripts never import one another by an address without its edition', () => {
  for (const name of ['app.js', 'core.js', 'parts.js', 'views/people.js', 'views/connections.js']) assert.doesNotMatch(web(name), /(?:from|import\()\s*'\//, name);
});

test('under another edition the file is given and nobody may keep it; nothing else is opened by it', async () => {
  const other = await fetch(`${url}/v-0123456789ab/core.js`);
  assert.deepEqual([other.status, other.headers.get('cache-control')], [200, 'no-store']);
  await other.text();
  const own = await fetch(`${url}/${EDITION}/core.js`);
  assert.equal(own.headers.get('cache-control'), 'no-cache');
  await own.text();
  assert.equal((await fetch(`${url}/core.js`)).status, 200, 'the address of before still answers');
  for (const path of [`/${EDITION}/api/state`, `/${EDITION}/../server/index.js`, `/${EDITION}/${EDITION}/core.js`, `/${EDITION}/nothing.js`]) assert.notEqual((await fetch(url + path)).status, 200, path);
});

test('only our own files are dated: a link of somebody stays as it is', () => {
  assert.equal(dated('<a href="https://x.example/a.js"> <img src="/launch/video/a.jpg"> <a href="/auth/upload-post">'), '<a href="https://x.example/a.js"> <img src="/launch/video/a.jpg"> <a href="/auth/upload-post">');
});
