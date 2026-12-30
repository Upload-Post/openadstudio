// The doors to the ads on X and Pinterest: the page's routes, an agent's question and what it is told, and the web
// version's clock. What the engine does behind them is in networks.test.mjs.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-networks-doors-'));
Object.assign(process.env, { OPENADSTUDIO_HOME: dir, OPENADSTUDIO_FFMPEG: join(dir, 'no-ffmpeg'), OPENADSTUDIO_FFPROBE: join(dir, 'no-ffprobe'), OPENADSTUDIO_BRAND: 'off', OPENADSTUDIO_PACE: '0', UPLOAD_POST_API_KEY: 'up-key-ana' });
delete process.env.FAL_KEY;
const { startServices } = await import('../scripts/fake-services.mjs');
const world = await startServices({ folder: join(dir, 'services') });
Object.assign(process.env, world.env);

const { updateSettings, writeJson } = await import('../server/config.mjs');
const studio = await import('../server/studio.mjs');
const there = await import('../server/elsewhere.mjs');
const { answerAsk, askSpec, createAsk, forgetAsks } = await import('../server/asks.mjs');
const { busyRun } = await import('../server/runs.mjs');
const { runOptions, startServer } = await import('../server/index.mjs');
const { partsOf, whatIsIn } = await import('../server/brought.mjs');
const { workspaceDir } = await import('../server/workspace.mjs');
const { takenNames } = await import('../server/tasks.mjs');

const app = await startServer({ port: 45870 });
const { url } = app;
after(async () => {
  await new Promise((done) => (app.server.closeAllConnections?.(), app.server.close(done)));
  await world.close();
  rmSync(dir, { recursive: true, force: true });
});
const call = async (method, path, body) => {
  const response = await fetch(`${url}${path}`, { method, headers: { 'x-openads-token': app.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
};
const done = async () => {
  for (let left = 200; busyRun() && left; left -= 1) await new Promise((next) => setTimeout(next, 25));
  assert.equal(busyRun() ?? null, null);
};

const SCENE = {
  id: 'garage', name: 'The garage', idea: 'Nobody calls.', seconds: 6, people: [{ id: 'ana', name: 'Ana', who: 'Woman aged 34, short dark hair.', voice: 'a warm alto' }], place: 'A garage.', light: 'One lamp.',
  lines: [{ who: 'ana', say: 'Who is minding the shop?', from: 0, to: 1.7, how: 'pleased' }], action: [{ from: 4.4, to: 6, what: 'She smiles.' }],
  stage: { set: { kind: 'room', wall: '#DCD3C4', floor: '#6B5646', size: [4, 2.8, 4] }, people: [{ id: 'ana', at: [0, 0, 0], turn: 0, pose: 'stand', skin: '#DDAE86', hair: 'short', top: '#2F4A6B', bottom: '#333333' }], moves: [], things: [], camera: [{ from: 0, to: 6, on: 'ana', size: 'close' }] },
  end: { title: 'Fewer calls.', button: 'Start free', url: 'slotly.example' },
};
let ana;
beforeEach(() => {
  forgetAsks();
  rmSync(workspaceDir(), { recursive: true, force: true });
  mkdirSync(join(studio.creativeDir(), 'out'), { recursive: true });
  updateSettings({ upload_post: {} });
  ana = world.who('ana');
  delete ana.x;
  delete ana.pinterest;
  world.clear();
  world.person({ id: 'ana', x: {}, pinterest: {} });
  writeJson(join(workspaceDir(), 'inputs.json'), { url: 'https://slotly.example', market: 'United States', language: 'en' });
  writeJson(join(studio.creativeDir(), 'plan.json'), { kind: 'acted', version: 3, test: { pattern_id: null, statement: 'A phone', metric: 'Signups' }, concept: 'A phone.', language: 'en', landing_url: 'https://slotly.example/start', caption: 'Your clients book while you have dinner.', hooks: [SCENE] });
  const { plan } = studio.readPlan();
  const out = (name) => join(studio.creativeDir(), 'out', name);
  writeFileSync(out('garage.mp4'), Buffer.alloc(4096, 7));
  writeFileSync(out('garage.jpg'), Buffer.alloc(2048, 7));
  const [hook] = plan.hooks;
  writeJson(out('garage.json'), { kind: 'acted', hook: 'garage', say: hook.say, show: hook.show, seconds: 6, bytes: 4096, plan_hash: studio.planHash(plan), version_hash: studio.versionHash(plan, 'garage'), made_at: new Date().toISOString() });
});
const running = (ad) => ['running', 'scheduled', 'review'].includes(ad?.standing);

test('the page: looked at, asked with the server’s own amount, put there, turned off and on, and counted', async () => {
  for (const [network, id] of [['x', 'x_garage'], ['pinterest', 'pin_garage']]) {
    const { body: { networks, said } } = await call('GET', '/api/networks');
    assert.deepEqual(said, {});
    assert.equal(networks[network].add[id].amount, 30);
    const { body: { offer } } = await call('POST', '/api/networks/offer', { network, hook: 'garage', days: 2, daily: 12, given: { text: 'Book tonight.', countries: ['gb'] } });
    assert.deepEqual([offer.amount, offer.text, offer.countries], [24, 'Book tonight.', ['GB']]);
    const order = { network, hook: 'garage', days: 2, daily: 12, approved: 24, seal: offer.seal, given: { text: 'Book tonight.', countries: ['gb'] } };
    // An amount nobody read is refused before anything begins.
    assert.equal((await call('POST', '/api/runs', { task: 'put-ad', put: { ...order, approved: 20 } })).status, 400);
    assert.equal((await call('POST', '/api/runs', { task: 'put-ad', put: order })).status, 201);
    await done();
    const state = (await call('GET', '/api/state')).body;
    assert.ok(running(state.networks[network].ads[id]), JSON.stringify(state.runs[0]));
    assert.equal(state.launch.launch, null);
    const film = await fetch(`${url}/launch/video/${id}.mp4`, { headers: { 'sec-fetch-site': 'same-origin' } });
    assert.equal(film.status, 200);
    await film.arrayBuffer();
    const off = (await call('POST', '/api/launch/ad/off', { hooks: [id] })).body;
    assert.equal(off.networks[network].ads[id].standing, 'off');
    const { on } = off.networks[network].ads[id];
    assert.equal((await call('POST', '/api/launch/ad/on', { hook: id, days: 0, approved: on.amount + 1, ends_at: on.ends_at })).status, 400);
    assert.ok(running((await call('POST', '/api/launch/ad/on', { hook: id, days: 0, approved: on.amount, ends_at: on.ends_at })).body.networks[network].ads[id]));
    world.pass(20);
    await call('POST', '/api/networks/refresh', { network });
    const counted = (await call('PUT', '/api/results/signups', { hook: id, count: 4 })).body.networks[network];
    assert.equal(counted.results.rows.find((row) => row.hook === id).signups, 4);
    assert.equal((await call('POST', '/api/launch/pause', { network })).body.networks[network].ads[id].standing, 'off');
  }
  // New scenes never take the name of one that is an ad somewhere, and a business that moves takes them with it.
  assert.ok(takenNames().includes('garage'));
  const parts = partsOf({ home: dir, dir: workspaceDir(), inputs: {} });
  assert.deepEqual(parts.there.map(({ network, ads }) => [network, ads]), [['x', 1], ['pinterest', 1]]);
  assert.ok(whatIsIn(parts).includes('2 ads'));
});

test('one network that does not answer never hides the other, and a name that is none is refused', async () => {
  ana.x.connected = false;
  const { body } = await call('GET', '/api/networks?refresh=1');
  assert.equal(body.networks.x.lacks.is.length > 0, true);
  assert.equal(body.networks.pinterest.lacks, null);
  for (const [path, sent] of [['/api/networks/offer', { network: 'myspace' }], ['/api/networks/refresh', { network: 'tiktok' }], ['/api/launch/ad/off', { hooks: ['x_nobody'] }]]) assert.equal((await call('POST', path, sent)).status, 400, path);
  assert.equal(runOptions({ put: { network: 'x', hook: 'garage', days: 3, daily: 10, approved: 30, seal: 'nonsense' } }).put, undefined);
});

test('an agent: the question says it all, the yes does it, and a no is not asked again today', async () => {
  for (const [network, id, name] of [['x', 'x_garage', 'X'], ['pinterest', 'pin_garage', 'Pinterest']]) {
    const { ask } = await createAsk({ what: 'add_ad', hook: 'garage', network, text: 'Book tonight.' });
    assert.equal(ask.title, `Put “The garage” on ${name}`);
    for (const part of ['€10 a day for 3 days', 'Shown in United States.', 'Page: slotly.example, at /start', 'Text: “Book tonight.”', 'only as an ad']) assert.ok(ask.line.includes(part), `${part}\n${ask.line}`);
    assert.equal(ask.line.includes('Video made with AI.'), network === 'x');
    assert.equal(ask.amount, 30);
    assert.equal((await answerAsk(ask.id, { approve: true, amount: 30 })).done, true);
    await done();
    const { text } = (await call('GET', '/api/agent/status')).body;
    assert.match(text, new RegExp(`Ads on ${name}, from @`));
    assert.match(text, new RegExp(`- ${id} “The garage on ${name}”: `));
    assert.match((await call('GET', `/api/agent/look?what=ad&id=${id}`)).body.text, /Book tonight\./);
    // More days are asked for too, and never those of an ad that is not there.
    const more = (await createAsk({ what: 'turn_on', hook: id, days: 2 })).ask;
    assert.deepEqual([more.what, more.amount], ['more_days', 20]);
    assert.equal((await answerAsk(more.id, { approve: false })).done, false);
  }
  await assert.rejects(createAsk({ what: 'turn_on', hook: 'x_nobody' }), /not one of the ads/);
  assert.throws(() => askSpec({ what: 'add_ad', hook: 'garage', network: 'myspace' }), /tiktok, x or pinterest/);
  assert.throws(() => askSpec({ what: 'add_ad', hook: 'garage', title: 'Other words' }), /only for x and pinterest/);
});

test('an agent: another site is said to be another, and an address with a user name in it is refused', async () => {
  for (const network of ['x', 'pinterest']) {
    await assert.rejects(createAsk({ what: 'add_ad', hook: 'garage', network, page: 'https://slotly.example@other.example/' }), /has a user name or a password in it/);
    assert.match((await createAsk({ what: 'add_ad', hook: 'garage', network, page: 'https://other.example/slotly.example' })).ask.line, /\nPage: other\.example, which is not the site of this business, at \/slotly\.example\n/);
  }
});

test('an agent: a film that changed since the question is asked again, and what is missing is said', async () => {
  const { ask } = await createAsk({ what: 'add_ad', hook: 'garage', network: 'x' });
  writeFileSync(join(studio.creativeDir(), 'out', 'garage.mp4'), Buffer.alloc(4096, 9));
  const again = await answerAsk(ask.id, { approve: true, amount: ask.amount });
  assert.equal(again.done, false);
  assert.ok(again.ask);
  assert.equal(there.readThere('x'), null);
  ana.x.fund = false;
  updateSettings({ upload_post: {} });
  await assert.rejects(createAsk({ what: 'add_ad', hook: 'garage', network: 'x' }), /dashboard/);
});
