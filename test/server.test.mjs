import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-server-test-'));
process.env.OPENADSTUDIO_HOME = dir;
delete process.env.UPLOAD_POST_API_KEY;
delete process.env.FAL_KEY;

const { SERVES, runOptions, startServer } = await import('../server/index.mjs');

let app;
before(async () => {
  app = await startServer({ port: 4620 + Math.floor(Math.random() * 300) });
});
after(() => {
  app.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A raw request, so the test controls every header (fetch will not let us set Host). */
function request(path, { method = 'GET', headers = {}, body, raw, port = app.port } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          // not JSON
        }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    req.end(raw ?? (body === undefined ? undefined : JSON.stringify(body)));
  });
}

const authed = (extra = {}) => ({ 'x-openads-token': app.token, 'content-type': 'application/json', ...extra });

test('the server only listens on loopback', () => {
  assert.equal(app.server.address().address, '127.0.0.1');
});

/** What a browser does with an address `openadstudio` opens, on the panel `of`: `{ status, location, cookie, headers }`, `headers` being what it sends from then on. */
async function goIn(address, of = app) {
  const { pathname, search, port } = new URL(address);
  assert.equal(Number(port), of.port);
  const answer = await request(`${pathname}${search}`, { port: of.port });
  const cookie = answer.headers['set-cookie']?.[0] ?? '';
  return { status: answer.status, location: answer.headers.location, cookie, headers: cookie ? { cookie: `other=1; ${cookie.split(';')[0]}` } : {} };
}

test('the page is only for a browser that openadstudio opened: its address is good once and leaves a cookie', async () => {
  const shut = async (path, headers, port) => {
    const answer = await request(path, { headers, port });
    assert.deepEqual([answer.status, answer.headers['set-cookie']], [403, undefined], path);
    assert.match(answer.text, /^Run openadstudio again/);
    assert.ok(!answer.text.includes(app.token));
  };
  await shut('/');
  await shut('/?key=');
  await shut('/?key=made-up');
  await shut('/', { cookie: 'openadstudio=; other=1' });

  const address = app.address();
  const first = await goIn(address);
  assert.deepEqual([first.status, first.location], [200, undefined]);
  assert.match(first.cookie, /^openadstudio-[0-9a-f]{8}=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=\d+$/);
  assert.ok((await request('/', { headers: first.headers })).text.includes(`content="${app.token}"`));
  await shut(new URL(address).pathname + new URL(address).search);
  await shut('/', { cookie: first.cookie.split(';')[0].slice(0, -1) });
  // The same address again in the browser that has the cookie: it goes in.
  assert.equal((await request(new URL(address).search.replace(/^/, '/'), { headers: first.headers })).status, 200);

  // Whoever has the token (openadstudio started again, an agent) gets an address for another browser; nobody else does.
  assert.equal((await request('/api/panel/open', { method: 'POST' })).status, 403);
  const { json } = await request('/api/panel/open', { method: 'POST', headers: authed() });
  assert.match((await goIn(json.url)).cookie, /^openadstudio-/);

  // It is kept for its owner only, and the browser goes on after a restart, with the token of the new one.
  assert.equal(statSync(join(dir, 'browser.json')).mode & 0o777, 0o600);
  const next = await startServer({ port: app.port + 1 });
  try {
    assert.notEqual(next.token, app.token);
    assert.ok((await request('/', { headers: first.headers, port: next.port })).text.includes(next.token));
    await shut('/', {}, next.port);
  } finally {
    next.close();
  }
});

test('the page is served with the token and a strict content policy', async () => {
  const { headers } = await goIn(app.address());
  const page = await request('/', { headers });
  assert.equal(page.status, 200);
  assert.ok(page.text.includes(`content="${app.token}"`));
  assert.ok(!page.text.includes('__OPENADS_TOKEN__'));
  assert.match(page.headers['content-security-policy'], /script-src 'self'/);
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.equal((await request('/app.js')).status, 200);
  assert.equal((await request('/styles.css')).status, 200);
  assert.equal((await request('/../package.json')).status, 404);
  assert.equal((await request('/server/config.mjs')).status, 404);
});

test('only the dashboard\'s own files are served', async () => {
  const view = await request('/views/brief.js');
  assert.equal(view.status, 200);
  assert.match(view.headers['content-type'], /^text\/javascript/);
  assert.equal((await request('/core.js')).status, 200);
  assert.equal((await request('/theme.js')).status, 200);
  // The page about the presenter's casting and its photographs: every one it names is there.
  const casting = await request('/views/casting.js');
  assert.equal(casting.status, 200);
  const photos = [...casting.text.matchAll(/shot\('([a-z0-9-]+)'/g)].map((match) => match[1]);
  assert.ok(photos.length >= 20);
  for (const name of new Set(photos)) {
    const photo = await request(`/img/${name}.jpg`);
    assert.equal(photo.status, 200, name);
    assert.equal(photo.headers['content-type'], 'image/jpeg');
  }
  assert.equal((await request('/img/none.jpg')).status, 404);
  // The scene of the page about how it works. Safari plays no video that is given whole.
  const piece = await request('/img/how.mp4', { headers: { range: 'bytes=0-99' } });
  assert.deepEqual([piece.status, piece.headers['content-type'], piece.headers['content-length']], [206, 'video/mp4', '100']);
  assert.equal((await request('/img/../../package.jpg')).status, 404);
  // Nothing outside web/, nothing that is not a script, a stylesheet or a picture, and no way up.
  for (const path of ['/index.html', '/views/nothing.js', '/views/../../package.json', '/views/%2e%2e/%2e%2e/package.json', '/..%2fpackage.json', '/views/a/b.js', '/Views/brief.js', '/views/brief.js.map', '/.env', '/package.json']) {
    assert.equal((await request(path)).status, 404, path);
  }
});

test('a request for another host name is refused (DNS rebinding)', async () => {
  const page = await request('/', { headers: { host: `evil.example:${app.port}` } });
  assert.equal(page.status, 403);
  assert.ok(!page.text.includes(app.token));
});

test('the API refuses calls without the token or from another site', async () => {
  assert.equal((await request('/api/state')).status, 403);
  assert.equal((await request('/api/state', { headers: { 'x-openads-token': 'x'.repeat(64) } })).status, 403);
  assert.equal((await request('/api/state', { headers: authed({ origin: 'https://evil.example' }) })).status, 403);
  assert.equal((await request('/api/runs', { method: 'POST', body: { task: 'research-business' } })).status, 403);
});

test('the sign-in callback only accepts a sign-in this dashboard started', async () => {
  assert.equal((await request('/api/connections/upload-post/oauth', { method: 'POST' })).status, 403, 'starting a sign-in needs the token');
  // It goes to the page by itself, not sent on: coming from another site, the browser would keep its cookie back.
  const goesTo = async (path) => {
    const { status, text, headers } = await request(path);
    assert.deepEqual([status, headers.location, headers['set-cookie']], [200, undefined, undefined]);
    return /http-equiv="refresh" content="0;url=([^"]+)"/.exec(text)[1].replace('&amp;', '&');
  };
  assert.equal(await goesTo('/oauth/upload-post/callback?state=made-up&code=stolen'), '/?oauth=failed&service=upload-post#connections');
  assert.equal(await goesTo('/oauth/upload-post/callback?error=access_denied&state=made-up'), '/?oauth=denied&service=upload-post#connections');
  assert.equal(await goesTo('/oauth/fal/callback?state=made-up&code=stolen'), '/?oauth=failed&service=fal#connections');
  assert.equal((await request('/api/connections/fal/oauth', { method: 'POST' })).status, 403);
  assert.equal((await request('/api/connections/nobody/oauth', { method: 'POST', headers: authed() })).status, 404);
  assert.equal((await request('/api/connections/fal/check', { method: 'POST', headers: authed() })).status, 404, 'nothing to check without a sign-in');
  assert.equal((await request('/oauth/nobody/callback?state=x&code=y')).status, 404);
  const { json } = await request('/api/state', { headers: authed() });
  assert.equal(json.connections.upload_post.connected, false);
  assert.equal(json.connections.fal.connected, false);
  assert.equal((await request('/?oauth=failed&service=fal', { headers: (await goIn(app.address())).headers })).status, 200, 'the page still loads with the result in the address');
});

test('state never contains a key, and starts empty', async () => {
  const { status, json, text } = await request('/api/state', { headers: authed() });
  assert.equal(status, 200);
  // The page read from the disk may be newer than the panel that is running: it needs no more than this one gives.
  const needs = Number(/^const NEEDS = (\d+);$/m.exec(readFileSync(join(import.meta.dirname, '..', 'web', 'core.js'), 'utf8'))[1]);
  assert.equal(json.serves, needs);
  assert.equal(json.connections.upload_post.connected, false);
  assert.equal(json.connections.fal.connected, false);
  assert.deepEqual(json.connections.engines.map((engine) => engine.id), ['claude', 'codex']);
  assert.ok(!text.includes('"bin"'));
  assert.equal(json.workspace.business, null);
  assert.deepEqual(json.workspace.competitors, []);
  assert.equal(json.active_run, null);
});

test('inputs are validated and saved', async () => {
  const bad = await request('/api/workspace/inputs', { method: 'PUT', headers: authed(), body: { url: '' } });
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /website/i);

  const good = await request('/api/workspace/inputs', { method: 'PUT', headers: authed(), body: { url: 'example.com', market: 'Spain' } });
  assert.equal(good.status, 200);
  assert.equal(good.json.inputs.url, 'https://example.com/');
  assert.equal(good.json.inputs.market, 'Spain');
});

test('competitors can be added by hand and marked', async () => {
  const added = await request('/api/workspace/competitors', { method: 'POST', headers: authed(), body: { name: 'Rival', url: 'https://rival.example' } });
  assert.equal(added.status, 200);
  assert.deepEqual(added.json.competitors.map((item) => [item.id, item.status, item.origin]), [['rival-example', 'confirmed', 'manual']]);

  const skipped = await request('/api/workspace/competitors/rival-example', { method: 'PATCH', headers: authed(), body: { status: 'discarded' } });
  assert.equal(skipped.json.competitors[0].status, 'discarded');
  assert.equal((await request('/api/workspace/competitors/rival-example', { method: 'PATCH', headers: authed(), body: { status: 'published' } })).status, 400);
  assert.equal((await request('/api/workspace/competitors/nobody', { method: 'PATCH', headers: authed(), body: { status: 'confirmed' } })).status, 400);
});

test('a run cannot start before its step is ready, and bad input is refused', async () => {
  const early = await request('/api/runs', { method: 'POST', headers: authed(), body: { task: 'research-competitors' } });
  assert.equal(early.status, 400);
  assert.match(early.json.error, /business first/i);
  assert.equal((await request('/api/runs', { method: 'POST', headers: authed(), body: { task: 'rm -rf' } })).status, 400);
  assert.equal((await request('/api/runs/zzzzzz-000000', { headers: authed() })).status, 404);
  assert.equal((await request('/api/connections/fal', { method: 'PUT', headers: authed(), body: { api_key: 'short' } })).status, 400);
  assert.equal((await request('/api/nothing', { headers: authed() })).status, 404);

  const huge = await request('/api/workspace/inputs', { method: 'PUT', headers: authed(), body: { url: 'example.com', notes: 'x'.repeat(100_000) } });
  assert.equal(huge.status, 400);
  assert.match(huge.json.error, /too large/i);
});

test('footage goes in and out through the API, and only as video or image', async () => {
  const { json: start } = await request('/api/state', { headers: authed() });
  assert.deepEqual(start.creative.footage, []);
  assert.equal(start.creative.plan, null);
  assert.deepEqual(start.creative.videos, []);

  const file = { 'x-openads-token': app.token, 'content-type': 'application/octet-stream' };
  assert.equal((await request('/api/footage/demo.mp4', { method: 'PUT', raw: Buffer.from('frames') })).status, 403, 'adding a file needs the token');
  const added = await request('/api/footage/My%20Demo%20(1).MP4', { method: 'PUT', headers: file, raw: Buffer.from('frames') });
  assert.equal(added.status, 200);
  assert.deepEqual(added.json.creative.footage.map((item) => [item.name, item.kind]), [['my-demo-1.mp4', 'video']]);
  assert.equal((await request('/api/footage/run.sh', { method: 'PUT', headers: file, raw: Buffer.from('#!/bin/sh') })).status, 400);
  assert.equal((await request('/api/footage/%E0%A4%A.mp4', { method: 'PUT', headers: file, raw: Buffer.from('x') })).status, 400);
  assert.equal((await request('/api/footage/a%2Fb.mp4/extra', { method: 'PUT', headers: file, raw: Buffer.from('x') })).status, 404);

  const removed = await request('/api/footage/my-demo-1.mp4', { method: 'DELETE', headers: authed() });
  assert.deepEqual(removed.json.creative.footage, []);
  assert.equal((await request('/api/footage/my-demo-1.mp4', { method: 'DELETE', headers: authed() })).status, 400);
  assert.equal((await request('/api/folders/elsewhere', { method: 'POST', headers: authed() })).status, 404);
});

test('no video is made without a plan, and no plan without research', async () => {
  const plan = await request('/api/runs', { method: 'POST', headers: authed(), body: { task: 'plan-creatives' } });
  assert.equal(plan.status, 400);
  assert.match(plan.json.error, /winning ads/i);
  const make = await request('/api/runs', { method: 'POST', headers: authed(), body: { task: 'make-creatives', cap_usd: 5 } });
  assert.equal(make.status, 400);
  assert.match(make.json.error, /plan the ad/i);
});

test('a run is told only what the page may tell it', () => {
  assert.deepEqual(runOptions({ task: 'plan-creatives', pattern_id: 'agent-stops-at-draft', ad_id: 'zenpost-meta-05', browser: true, anything: 'else' }), { pattern_id: 'agent-stops-at-draft', ad_id: 'zenpost-meta-05' });
  // The ad to follow is named by its id, checked like the idea's: no path, no object, nothing long.
  for (const bad of ['../secrets', 'Zenpost Meta 05', '', 5, null, ['zenpost-meta-05'], { id: 'zenpost-meta-05' }, 'a'.repeat(181)]) assert.deepEqual(runOptions({ ad_id: bad }), {}, JSON.stringify(bad));
  assert.deepEqual(runOptions({ ad_id: 'zenpost-meta-05', cap_usd: 2.4 }), { ad_id: 'zenpost-meta-05', cap: 2.4 });
  // Which versions to make, the presenter's photograph alone, and the owner's words for the planner.
  assert.deepEqual(runOptions({ cap_usd: 1, hooks: ['h2', '../x', 7, 'h3'], piece: 'still', wishes: '  shorter, no presenter  ' }), { cap: 1, hooks: ['h2', 'h3'], piece: 'still', wishes: 'shorter, no presenter' });
  assert.deepEqual(runOptions({ hooks: 'h1', piece: 'music', wishes: 5 }), {});
  // As many as a plan of filmed scenes may have, and no more.
  assert.equal(runOptions({ hooks: Array.from({ length: 20 }, (_, index) => `h${index + 1}`) }).hooks.length, 12);
  // The owner's words, a second opinion's notes among them, reach the planner whole up to 4000 characters.
  assert.equal(runOptions({ wishes: 'a'.repeat(900) }).wishes.length, 900);
  assert.equal(runOptions({ wishes: 'a'.repeat(5000) }).wishes.length, 4000);
  // Where a plan starts, the formats asked for, the owner's own video, and a message to the reviser.
  assert.deepEqual(runOptions({ from: 'formats', formats: ['typed', 'nope', 'card', 'typed'] }), { from: 'formats', formats: ['typed', 'card'] });
  assert.deepEqual(runOptions({ from: 'formats', formats: ['typed', 'surprise'] }), { from: 'formats', formats: ['surprise'] });
  assert.deepEqual(runOptions({ from: 'video', video: 'my-demo.mp4' }), { from: 'video', video: 'my-demo.mp4' });
  for (const bad of ['../x.mp4', '.hidden.mp4', 'a/b.mp4', '', 5]) assert.deepEqual(runOptions({ from: 'video', video: bad }), { from: 'video' }, JSON.stringify(bad));
  assert.deepEqual(runOptions({ from: 'elsewhere' }), {});
  assert.deepEqual(runOptions({ message: '  Make it shorter  ' }), { message: { text: 'Make it shorter', hook: null, reaction: null } });
  assert.deepEqual(runOptions({ reaction: { hook: 'h2', kind: 'like' } }), { message: { text: 'I like h2. Keep what works in it.', hook: 'h2', reaction: 'like' } });
  assert.deepEqual(runOptions({ reaction: { hook: '../h2', kind: 'like' } }), {});
  assert.equal(runOptions({ message: 'a'.repeat(3000) }).message.text.length, 2000);
  assert.deepEqual(runOptions({}), {});
});

test('the page gets the ad ideas in the order offered and the competitor ad the plan follows', async () => {
  let { json } = await request('/api/state', { headers: authed() });
  assert.deepEqual(json.workspace.tests, [], 'nothing to offer before the research');
  assert.equal(json.creative.model, null);

  const ws = join(dir, 'workspaces', 'default');
  const ad = (id, more) => ({ id, competitor_id: 'rival-example', advertiser: 'Rival', source: 'meta_ad_library', source_url: `https://www.facebook.com/ads/library/?id=${id}`, winner_signal: { level: 'medium' }, still_active: true, structure: [{ beat: 'hook', description: 'A question' }], ...more });
  mkdirSync(join(ws, 'ads'), { recursive: true });
  mkdirSync(join(ws, 'creative'), { recursive: true });
  writeFileSync(join(ws, 'ads', 'rival-01.json'), JSON.stringify(ad('rival-01', { days_running: 13, variants: 5 })));
  writeFileSync(join(ws, 'ads', 'rival-02.json'), JSON.stringify(ad('rival-02', { days_running: 31, variants: 5, still_url: 'https://scontent.xx.fbcdn.net/v/t39.35426-6/1.jpg' })));
  writeFileSync(
    join(ws, 'patterns.json'),
    JSON.stringify({
      patterns: [
        { id: 'pain-first', name: 'Pain first', seen_in: ['rival-01'] },
        { id: 'agent-draft', name: 'The agent did the work', seen_in: ['rival-01', 'rival-02'] },
        { id: 'no-ad', name: 'Seen nowhere', seen_in: [] },
      ],
      hypotheses: [
        { statement: 'An idea nobody runs', pattern_id: 'no-ad', priority: 'high' },
        { statement: 'Pain first', pattern_id: 'pain-first', priority: 'high' },
        { statement: 'Agent stops at the draft', pattern_id: 'agent-draft', priority: 'high' },
      ],
    })
  );
  writeFileSync(
    join(ws, 'creative', 'plan.json'),
    JSON.stringify({ test: { pattern_id: 'agent-draft' }, presenter: { look: 'A man at a desk.' }, hooks: [{ id: 'h1', say: 'Watch this.' }], beats: [{ say: 'Start free.', visual: { kind: 'card', title: 'Acme' } }] })
  );

  ({ json } = await request('/api/state', { headers: authed() }));
  assert.deepEqual(json.workspace.tests.map((item) => [item.pattern_id, item.ad_id, item.priority]), [
    ['agent-draft', 'rival-02', 'high'],
    ['pain-first', 'rival-01', 'high'],
    ['no-ad', null, 'high'],
  ]);
  assert.equal(json.workspace.tests[0].statement, 'Agent stops at the draft');
  assert.deepEqual(json.creative.model, { source: 'derived', ad_id: 'rival-02', keep: null, change: null, steps: null, added: [] });
  assert.equal('modelled_on' in json.creative.plan, false);
  // The page can look the ad up by that id, and never learns where its picture comes from.
  const followed = json.workspace.ads.find((item) => item.id === json.creative.model.ad_id);
  assert.equal(followed.poster, 'free');
  assert.equal('still_url' in followed, false);
  assert.equal(json.workspace.ads.find((item) => item.id === 'rival-01').poster, null);

  for (const name of ['ads', 'creative', 'patterns.json']) rmSync(join(ws, name), { recursive: true, force: true });
});

test('a finished video is served in ranges, and only to the dashboard', async () => {
  const out = join(dir, 'workspaces', 'default', 'creative', 'out');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'h1.mp4'), 'a'.repeat(1000));

  const whole = await request('/creative/h1.mp4');
  assert.equal(whole.status, 200);
  assert.equal(whole.headers['content-type'], 'video/mp4');
  assert.equal(whole.headers['accept-ranges'], 'bytes');
  assert.equal(whole.text.length, 1000);
  for (const [range, expected, length] of [
    ['bytes=100-199', 'bytes 100-199/1000', 100],
    ['bytes=990-', 'bytes 990-999/1000', 10],
    ['bytes=-50', 'bytes 950-999/1000', 50],
    ['bytes=0-99999', 'bytes 0-999/1000', 1000],
  ]) {
    const part = await request('/creative/h1.mp4', { headers: { range } });
    assert.equal(part.status, 206, range);
    assert.equal(part.headers['content-range'], expected);
    assert.equal(part.text.length, length);
  }
  assert.equal((await request('/creative/h1.mp4', { headers: { range: 'bytes=2000-' } })).status, 416);
  assert.match((await request('/creative/h1.mp4?download=1')).headers['content-disposition'], /attachment; filename="ad-h1\.mp4"/);

  assert.equal((await request('/creative/h1.mp4', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403, 'another site cannot embed it');
  assert.equal((await request('/creative/h1.mp4', { headers: { host: `evil.example:${app.port}` } })).status, 403);
  assert.equal((await request('/creative/h1.jpg')).status, 404);
  assert.equal((await request('/creative/h2.mp4')).status, 404);
  assert.equal((await request('/creative/..%2F..%2Fsecrets.mp4')).status, 404);
  assert.match((await request('/')).headers['content-security-policy'], /media-src 'self'/);
});

test('the plan is changed through the API, one change at a time, and its pieces are served by name', async () => {
  const creative = join(dir, 'workspaces', 'default', 'creative');
  const patch = (body, headers = authed()) => request('/api/plan', { method: 'PATCH', headers, body });
  rmSync(join(creative, 'plan.json'), { force: true });
  let res = await patch({ voice: 'Liam' });
  assert.equal(res.status, 400);
  assert.match(res.json.error, /no plan/i);

  mkdirSync(creative, { recursive: true });
  writeFileSync(join(creative, 'plan.json'), JSON.stringify({ presenter: { look: 'A man at a desk.' }, hooks: [{ id: 'h1', say: 'Watch this.' }], beats: [{ say: 'Start free.', visual: { kind: 'card', title: 'Acme' } }] }));
  res = await patch({ hook: { say: 'A second way in.', show: 'Second' } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.creative.plan.hooks.map((hook) => [hook.id, hook.say]), [['h1', 'Watch this.'], ['h2', 'A second way in.']]);
  res = await patch({ only: 'h2' });
  assert.deepEqual(res.json.creative.plan.hooks.map((hook) => Boolean(hook.off)), [true, false]);
  assert.deepEqual(Object.keys(res.json.creative.estimate.by_version), ['h1', 'h2']);
  res = await patch({ voice: 'Nobody' });
  assert.equal(res.status, 400);
  assert.match(res.json.error, /voice/);
  // Like the rest of the API, only the dashboard changes the plan.
  assert.equal((await patch({ all: true }, { 'content-type': 'application/json' })).status, 403);
  assert.equal((await patch({ all: true }, authed({ origin: 'https://evil.example' }))).status, 403);
  assert.deepEqual((await request('/api/state', { headers: authed() })).json.creative.plan.hooks.map((hook) => Boolean(hook.off)), [true, false]);

  assert.equal((await request('/creative/piece/still')).status, 404, 'not made yet');
  assert.equal((await request('/creative/piece/..%2Fplan')).status, 404);
  assert.equal((await request(`/creative/piece/voice-${'0'.repeat(20)}`)).status, 404);
  rmSync(join(creative, 'plan.json'), { force: true });
});

test('the door for an agent and the owner’s yes answer only to the token, and say what cannot be done', async () => {
  const panel = await request('/api/panel', { headers: authed() });
  assert.deepEqual([panel.json.pid, panel.json.serves], [process.pid, SERVES]);
  for (const [path, method] of [['/api/panel', 'GET'], ['/api/agent/status', 'GET'], ['/api/agent/look?what=business', 'GET'], ['/api/asks', 'POST'], ['/api/asks/0123456789ab', 'POST'], ['/api/launch/ad/off', 'POST'], ['/api/launch/ad/on', 'POST']]) {
    assert.equal((await request(path, { method, body: method === 'POST' ? {} : undefined, headers: { 'content-type': 'application/json' } })).status, 403, path);
  }
  const status = await request('/api/agent/status', { headers: authed() });
  assert.match(status.json.text, /^Business: .*\nNEXT: .* Call: /);
  assert.deepEqual((await request('/api/state', { headers: authed() })).json.asks, []);
  const refused = async (path, body, why) => {
    const res = await request(path, { method: 'POST', headers: authed(), body });
    assert.equal(res.status, 400, path);
    assert.match(res.json.error, why);
  };
  await refused('/api/asks', { what: 'refund' }, /cannot be asked/);
  await refused('/api/asks/0123456789ab', { approve: true, amount: 40 }, /not open any more/);
  await refused('/api/launch/ad/off', { hooks: ['../x'] }, /which ads/);
  await refused('/api/launch/ad/off', { hooks: ['dinner'] }, /Prepare the ads first/);
  await refused('/api/launch/ad/on', { hook: 'dinner', days: 2, approved: 40 }, /Prepare the ads first/);
  assert.equal((await request('/api/agent/look?what=secrets', { headers: authed() })).status, 400);
});

test('ads are turned off all or none when one said is no ad, and the count of one leaves the others as they were', async () => {
  const here = join(dir, 'workspaces', 'default');
  const put = (folder, name, value) => {
    mkdirSync(join(here, folder), { recursive: true });
    writeFileSync(join(here, folder, name), JSON.stringify(value));
  };
  const hooks = ['dinner', 'vows'];
  const launch = { version: 1, id: 'aaaaaa', created_at: new Date().toISOString(), settings: { mode: 'ad', goal: 'signups', hooks, daily_budget: 20, days: 4, countries: ['US'] }, account: { id: '7000001', currency: 'EUR' }, campaign: { id: '71', smart: true }, adgroup: { id: '81' }, ads: Object.fromEntries(hooks.map((hook, n) => [hook, { id: `9${n}`, label: hook, state: 'running', campaign_id: `7${n}`, adgroup_id: `8${n}`, daily_budget: 20 }])), posts: {}, status: 'live', live_since: new Date().toISOString() };
  put('launch', 'launch.json', launch);
  put('results', 'latest.json', { version: 1, launch_id: 'aaaaaa', currency: 'EUR', fetched_at: new Date().toISOString(), totals: { spend: 20, impressions: 2000, clicks: 20 }, rows: hooks.map((hook) => ({ hook, label: hook, state: 'running', spend: 10, impressions: 1000, clicks: 10, signups: null })) });
  const off = await request('/api/launch/ad/off', { method: 'POST', headers: authed(), body: { hooks: ['dinner', 'By hand'] } });
  assert.equal(off.status, 400);
  assert.match(off.json.error, /“By hand” is none, so nothing was turned off\. There is: dinner, vows\./);
  assert.deepEqual(JSON.parse(readFileSync(join(here, 'launch', 'launch.json'), 'utf8')), launch);

  const count = (body) => request('/api/results/signups', { method: 'PUT', headers: authed(), body });
  assert.equal((await count({ signups: { dinner: 3 } })).status, 200);
  const { json } = await count({ hook: 'vows', count: 7 });
  assert.deepEqual(json.results.results.rows.map((row) => [row.hook, row.signups]), [['dinner', 3], ['vows', 7]]);
  assert.match((await count({ hook: 'By hand', count: 7 })).json.error, /“By hand” is not one of the ads\. There is: dinner, vows\./);
  for (const folder of ['launch', 'results']) rmSync(join(here, folder), { recursive: true, force: true });
});

test('a video is added to the ads only with its days, its budget and the amount that was read', () => {
  const add = { hook: 'dinner', days: 2, daily: 20, approved: 40 };
  assert.deepEqual(runOptions({ add: { ...add, by: 'x' } }).add, add);
  for (const bad of [{ hook: '../x' }, { days: 0 }, { days: 31 }, { days: 1.5 }, { daily: 0 }, { daily: '20' }, { approved: undefined }, { approved: -1 }]) assert.equal(runOptions({ add: { ...add, ...bad } }).add, undefined, JSON.stringify(bad));
});
