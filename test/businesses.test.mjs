// Several businesses: each is a workspace of its own, one is open at a time, and everything that names no workspace
// works in the open one. Adding and opening are refused while something runs, and a page drawn for one business
// cannot change another.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-businesses-test-'));
process.env.OPENADSTUDIO_HOME = dir;
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
globalThis.fetch = () => {
  throw new Error('No test may reach the network.');
};

const config = await import('../server/config.mjs');
const ws = await import('../server/workspace.mjs');
const runs = await import('../server/runs.mjs');
const chat = await import('../server/chat.mjs');
const { startServer } = await import('../server/index.mjs');

let app = null;
after(() => {
  app?.close();
  rmSync(dir, { recursive: true, force: true });
});

test('before any business has a site, the open one is the only one listed', () => {
  assert.equal(config.currentWorkspace(), 'default');
  assert.deepEqual(ws.listBusinesses(), [{ id: 'default', name: 'Your business', site: null, current: true }]);
});

test('a business is added from its site, gets a folder of its own and is the one open', () => {
  ws.saveInputs({ url: 'https://www.first-shop.com', notes: 'The first one.' });
  writeFileSync(join(ws.workspaceDir('default'), 'business.json'), JSON.stringify({ name: 'First Shop' }));
  chat.startChat(config.currentWorkspace(), { text: 'Five versions for the first shop.' });

  const id = ws.addBusiness({ url: 'www.acme-shoes.com/shop' });
  assert.equal(id, 'acme-shoes-com');
  assert.equal(config.currentWorkspace(), id);
  assert.equal(ws.workspaceDir(), join(dir, 'workspaces', id), 'a call that names no workspace works in the open one');
  assert.equal(ws.readInputs().url, 'https://www.acme-shoes.com/shop');
  assert.equal(ws.readInputs('default').url, 'https://www.first-shop.com/');
  assert.equal(ws.readWorkspace().business, null, 'nothing of the first business is in the new one');
  assert.equal(chat.chatState().messages?.length ?? 0, 0, 'its chat is its own');
  assert.equal(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).workspace, id, 'written down, so it is open after a restart');

  assert.deepEqual(ws.listBusinesses(), [
    { id: 'default', name: 'First Shop', site: 'https://www.first-shop.com/', current: false },
    { id, name: 'acme-shoes.com', site: 'https://www.acme-shoes.com/shop', current: true },
  ]);
});

test('a folder with no site and no research is not a business', () => {
  mkdirSync(join(dir, 'workspaces', 'studio-test', 'creative'), { recursive: true });
  assert.deepEqual(
    ws.listBusinesses().map((item) => item.id),
    ['default', 'acme-shoes-com']
  );
});

test('the same site twice, no site, and an unknown business are refused', () => {
  assert.throws(() => ws.addBusiness({ url: 'https://acme-shoes.com' }), /already here/);
  assert.throws(() => ws.addBusiness({ url: '' }), /address/);
  assert.throws(() => ws.addBusiness({ url: 'javascript:alert(1)' }), /address/);
  assert.throws(() => ws.openBusiness('studio-test'), /not here/);
  assert.throws(() => ws.openBusiness('../default'), /not here/);
  assert.equal(config.currentWorkspace(), 'acme-shoes-com');
});

test('two shops of one marketplace are two businesses, each told from the other by its page', () => {
  const ids = ['https://www.etsy.com/shop/Ceramica', 'etsy.com/es/shop/Velas/?ref=home'].map((url) => ws.addBusiness({ url }));
  assert.deepEqual(ids, ['etsy-com', 'etsy-com-2']);
  assert.deepEqual(ws.listBusinesses().filter((item) => ids.includes(item.id)).map((item) => item.name), ['etsy.com/shop/ceramica', 'etsy.com/shop/velas']);
  assert.throws(() => ws.addBusiness({ url: 'https://etsy.com/shop/velas' }), /etsy\.com\/shop\/velas is already here/);
  // The front page of a site is the business that has any page of it.
  assert.throws(() => ws.addBusiness({ url: 'https://etsy.com' }), /already here/);
  assert.throws(() => ws.addBusiness({ url: 'https://acme-shoes.com/es' }), /acme-shoes\.com is already here/);
  for (const id of ids) rmSync(join(dir, 'workspaces', id), { recursive: true, force: true });
  ws.openBusiness('acme-shoes-com');
});

test('nothing changes business while something runs', () => {
  assert.throws(() => ws.openBusiness('default', { busy: 'the run in progress' }), /Wait for the run in progress to finish before changing business/);
  assert.throws(() => ws.addBusiness({ url: 'third.com' }, { busy: 'the drafts being cut' }), /Wait for the drafts being cut/);
  assert.equal(config.currentWorkspace(), 'acme-shoes-com');
  assert.equal(existsSync(join(dir, 'workspaces', 'third-com')), false);
  // Opening the one that is open already is no change: it is let through.
  assert.equal(ws.openBusiness('acme-shoes-com', { busy: 'the run in progress' }), 'acme-shoes-com');
});

test('each business has its own runs; one from before businesses were told apart is the first one’s', () => {
  const folder = join(dir, 'runs');
  mkdirSync(folder, { recursive: true });
  const run = (id, more) => writeFileSync(join(folder, `${id}.json`), JSON.stringify({ id, task: 'research-business', status: 'succeeded', started_at: `2026-12-1${id.at(-1)}T10:00:00Z`, ...more }));
  run('run-000001', {});
  run('run-000002', { workspace: 'default' });
  run('run-000003', { workspace: 'acme-shoes-com' });
  assert.deepEqual(
    runs.listRuns().map((item) => item.id),
    ['run-000003']
  );
  ws.openBusiness('default');
  assert.deepEqual(
    runs.listRuns().map((item) => item.id),
    ['run-000002', 'run-000001']
  );
  assert.equal(chat.chatState().messages.length, 1, 'and the first business is as it was left');
});

test('after a restart the business that was open is open; one whose folder is gone gives way to the first', async () => {
  ws.openBusiness('acme-shoes-com');
  const again = await import('../server/config.mjs?restart=1');
  assert.equal(again.currentWorkspace(), 'acme-shoes-com');
  config.updateSettings({ workspace: 'gone-com' });
  const gone = await import('../server/config.mjs?restart=2');
  assert.equal(gone.currentWorkspace(), 'default');
  config.updateSettings({ workspace: 'acme-shoes-com' });
});

/** One request to the dashboard's API, as the page makes it. */
function call(method, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: app.port, method, path, headers: { 'x-openads-token': app.token, 'content-type': 'application/json', ...headers } }, (res) => {
      let text = '';
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null }));
    });
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

test('a page drawn for one business cannot change another, and is told to reload', async () => {
  app = await startServer({ port: 47310 });
  assert.equal(config.currentWorkspace(), 'acme-shoes-com');

  // The page still shows the first business: its save is refused and nothing is written.
  const stale = await call('PUT', '/api/workspace/inputs', { url: 'https://wrong.com' }, { 'x-openads-business': 'default' });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.reload, true);
  assert.equal(ws.readInputs().url, 'https://www.acme-shoes.com/shop');
  assert.equal(ws.readInputs('default').url, 'https://www.first-shop.com/');

  // The page that shows the open business opens the other one, and adds a third.
  const opened = await call('POST', '/api/businesses/open', { id: 'default' }, { 'x-openads-business': 'acme-shoes-com' });
  assert.equal(opened.status, 200);
  assert.equal(opened.body.businesses.find((item) => item.current).id, 'default');
  assert.equal(config.currentWorkspace(), 'default');

  const added = await call('POST', '/api/businesses', { url: 'third.com' }, { 'x-openads-business': 'default' });
  assert.equal(added.status, 201);
  assert.deepEqual(
    added.body.businesses.map((item) => [item.id, item.current]),
    [
      ['default', false],
      ['acme-shoes-com', false],
      ['third-com', true],
    ]
  );

  const unknown = await call('POST', '/api/businesses/open', { id: 'nope' }, { 'x-openads-business': 'third-com' });
  assert.equal(unknown.status, 400);
  assert.match(unknown.body.error, /not here/);
});
