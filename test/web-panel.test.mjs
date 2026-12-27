// One person's process in the web version, driven over the real gateway and under Node's --permission: what they ask for
// on the page, the agent that takes it up, what its helper sends, a restart in the middle and a second business. The films,
// which need ffmpeg to make something to send, are in web-panel-films.test.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { AD, BUSINESS, PATTERNS, SITE, allTexts, drive, examplePlan, pathIn, sha } from './fixtures/web-panel/drive.mjs';

let it;
before(async () => (it = await drive()));
after(() => it.close());

const good = { 'business.json': JSON.stringify(BUSINESS), 'business.md': '# Canoe\n' };

test('the page has what is only in the web version, and no path of the server', async () => {
  const { status, body, text } = await it.page.api('GET', '/api/state');
  assert.equal(status, 200);
  assert.deepEqual({ ...body.cloud, agents: null }, { url: it.url, email: 'ana@example.com', storage: 'disk', agents: null, helper: null, least_helper: '0.1.0', said_yes: [] });
  assert.deepEqual(body.requests, []);
  assert.equal(body.connections.upload_post.connected, true);
  assert.deepEqual([body.connections.engines, body.connections.engine], [[], null]);
  assert.equal(pathIn(text, it), null);
  assert.match(await it.next(), /^No business yet\./);
});

test('asked for on the page it waits; the agent is told of it first, and begins it', async () => {
  await it.page.api('PUT', '/api/workspace/inputs', SITE);
  const asked = await it.page.api('POST', '/api/runs', { task: 'research-business' });
  assert.equal(asked.status, 202, asked.text);
  assert.equal(asked.body.request.task, 'research-business');
  assert.deepEqual((await it.state()).requests, [asked.body.request]);
  assert.match(await it.status(), /asked for this on the dashboard.*Call: work \{"what":"research_business","asked":true\}/);

  // Another piece of work is not that one.
  const other = await it.agent('POST', '/api/runs', { task: 'research-competitors', asked: true });
  assert.equal(other.status, 400);
  const { run, ticket } = await it.begin({ asked: true });
  assert.equal(run.task, 'research-business');
  assert.equal(run.agent, 'Claude Code');
  assert.match(ticket, new RegExp(`^${it.id}-[0-9a-hjkmnp-tv-z]{20}$`));
  const now = await it.state();
  assert.deepEqual([now.active_run.id, now.active_run.outside, now.requests], [run.id, true, []]);
  // Whoever reads the folder cannot do the work of the agent.
  assert.ok(!allTexts(it.folder).includes(ticket.split('-')[1]));
  assert.equal((await it.agent('POST', '/api/runs', { task: 'research-competitors' })).status, 400, 'one at a time');

  const job = await it.helper(ticket, 'GET', '/helper/job');
  assert.equal(job.status, 200);
  assert.deepEqual(job.body.job, { run: run.id, task: 'research-business', title: now.active_run.title, business: 'default', options: {}, helper: '0.1.0' });
  assert.equal(job.body.prompt.inputs.url, 'https://canoe.example/');
  for (const file of job.body.files) assert.deepEqual([sha(file.text), Buffer.byteLength(file.text)], [file.sha256, file.bytes], file.path);
  assert.equal(pathIn(job.text, it), null);
  assert.deepEqual((await it.helper(ticket, 'POST', '/helper/say', { text: 'Reading their site.' })).body, { stop: false });

  // What is not there, and what this work may not write, is sent back with the run still open.
  const nothing = await it.send(ticket, {});
  assert.deepEqual([nothing.body.ok, nothing.body.problems], [false, ['business.json was not written.']]);
  const strange = await it.send(ticket, { ...good, '../../secrets.json': '{}', 'launch/launch.json': '{}', 'creative/plan.json': '{}', 'business.json': 'not json' });
  assert.equal(strange.body.ok, false);
  assert.equal(strange.body.problems.length, 4, strange.text);
  assert.ok(!existsSync(join(it.ws, 'launch')));
  assert.equal((await it.state()).workspace.business, null);

  const kept = await it.send(ticket, good, { reply: 'I read their site.' });
  assert.equal(kept.body.ok, true, kept.text);
  // The answer was lost on its way: the same again gets the same, and nothing else does.
  assert.deepEqual((await it.send(ticket, good, { reply: 'I read their site.' })).body, kept.body);
  assert.equal((await it.send(ticket, good, { reply: 'Something else.' })).status, 410);
  assert.equal((await it.helper(ticket, 'GET', '/helper/job')).status, 410);
  assert.equal((await it.helper(`${it.id}-${'0'.repeat(20)}`, 'GET', '/helper/job')).status, 410);

  const { body } = await it.page.api('GET', `/api/runs/${run.id}`);
  assert.deepEqual([body.run.status, body.run.summary], ['succeeded', 'I read their site.']);
  assert.deepEqual(body.events.map((event) => event.text ?? event.status), ['Started by Claude Code.', 'Reading their site.', 'succeeded']);
  const after = await it.state();
  assert.equal(after.workspace.business.name, 'Canoe');
  assert.deepEqual([after.cloud.helper.version, after.cloud.helper.system, after.cloud.helper.ffmpeg, after.cloud.helper.whisper, after.cloud.helper.chrome], ['0.1.0', 'macOS', '9.1', true, true]);
});

test('the agent goes on by itself: a competitor, their ads', async () => {
  assert.equal((await it.agent('POST', '/api/workspace/competitors', { name: 'Kayak', url: 'https://kayak.example' })).status, 200);
  const { ticket } = await it.begin({ task: 'research-ads', browser: true });
  const kept = await it.send(ticket, { 'ads/kayak-01.json': JSON.stringify(AD), 'patterns.json': JSON.stringify(PATTERNS), 'patterns.md': '# Patterns\n' });
  assert.equal(kept.body.ok, true, kept.text);
  const { workspace } = await it.state();
  assert.deepEqual([workspace.ads.map((ad) => ad.id), workspace.patterns.patterns.length], [['kayak-01'], 1]);
});

test('a plan with a mistake is sent back, the process ends in the middle, and a good one is kept', async () => {
  const wish = await it.page.api('POST', '/api/runs', { task: 'plan-creatives', from: 'formats', wishes: 'Two friends in a café' });
  assert.deepEqual([wish.status, wish.body.request.words], [202, 'Two friends in a café']);
  assert.match(await it.status(), /Two friends in a café/);
  const { run, ticket } = await it.begin({ task: 'plan-creatives', asked: true });
  assert.equal((await it.helper(ticket, 'GET', '/helper/job')).body.job.options.wishes, 'Two friends in a café');

  const plan = examplePlan();
  const bad = structuredClone(plan);
  bad.hooks[0].seconds = 90;
  delete bad.hooks[0].stage;
  assert.ok((await it.helper(ticket, 'POST', '/helper/check', { plan: bad })).body.problems.length > 0);
  const back = await it.send(ticket, { 'creative/plan.json': JSON.stringify(bad) });
  assert.equal(back.body.ok, false);
  assert.ok(back.body.problems.length > 0, back.text);
  assert.ok(!existsSync(join(it.ws, 'creative', 'plan.json')), 'nothing of it is there');

  const [{ pid }] = it.gate.people.awake();
  await it.sleep();
  assert.deepEqual(it.gate.people.awake(), []);
  assert.deepEqual((await it.helper(ticket, 'POST', '/helper/say', { text: 'I put it right.' })).body, { stop: false });
  assert.notEqual(it.gate.people.awake()[0].pid, pid);
  assert.equal((await it.state()).active_run.id, run.id, 'the run goes on');
  const { events } = (await it.page.api('GET', `/api/runs/${run.id}`)).body;
  assert.deepEqual(events.map((event) => event.text), ['Started by Claude Code.', 'I put it right.'], 'with its lines');

  const fine = await it.helper(ticket, 'POST', '/helper/check', { plan });
  assert.deepEqual([fine.body.problems, fine.body.films.map((film) => film.id)], [[], [plan.hooks[0].id]]);
  assert.ok(fine.body.films[0].usd > 1);
  const kept = await it.send(ticket, { 'creative/plan.json': JSON.stringify(plan) }, { reply: 'A scene in a café.' });
  assert.equal(kept.body.ok, true, kept.text);
  const now = await it.state();
  assert.deepEqual([now.creative.plan.hooks.map((hook) => hook.id), now.active_run], [plan.hooks.map((hook) => hook.id), null]);
  assert.equal(now.creative.films[plan.hooks[0].id].sketch, false);
});

test('nobody is asked to pay for a scene nobody drew', async () => {
  const { url } = (await it.page.api('POST', '/api/connections/fal/oauth')).body;
  await it.page.go(url, { as: 'ana' });
  assert.equal((await it.state()).connections.fal.connected, true);
  const [scene] = examplePlan().hooks;
  const asked = await it.agent('POST', '/api/asks', { what: 'film', hooks: [scene.id] });
  assert.equal(asked.status, 400);
  assert.match(asked.body.error, /has no sketch of the scene as it is now.*work \{"what":"finish"\}/);
  assert.match(await it.next(), /work \{"what":"finish"\}/);
  // The finish is what draws it: the job says so.
  const { run, ticket } = await it.begin({ task: 'finish-creatives' });
  assert.deepEqual((await it.helper(ticket, 'GET', '/helper/job')).body.job.options, { hooks: [], draw: [scene.id] });
  const none = await it.send(ticket, {});
  assert.equal(none.body.ok, false, none.text);
  const failed = await it.send(ticket, {}, { failed: 'ffmpeg is not on this computer.' });
  assert.equal(failed.body.ok, true);
  assert.deepEqual([(await it.state()).runs[0].id, (await it.state()).runs[0].status, (await it.state()).runs[0].error], [run.id, 'failed', 'ffmpeg is not on this computer.']);
});

test('a change that adds to pay says how much, to them and to the agent', async () => {
  const { creative: before } = await it.state();
  const { ticket } = await it.begin({ task: 'revise-creatives', message: 'One more scene, in the kitchen' });
  const plan = examplePlan();
  const more = { ...structuredClone(plan.hooks[0]), id: 'in-the-kitchen', name: 'In the kitchen', place: 'A small kitchen at home, in the morning.' };
  const kept = await it.send(ticket, { 'creative/plan.json': JSON.stringify({ ...plan, hooks: [...plan.hooks, more] }) }, { reply: 'There is one more, in the kitchen.' });
  assert.equal(kept.body.ok, true, kept.text);
  const { creative, chat } = await it.state();
  assert.deepEqual(creative.plan.hooks.map((hook) => hook.id), [...before.plan.hooks.map((hook) => hook.id), more.id]);
  const { text, due_usd: due } = chat.messages.at(-1);
  assert.equal(text, 'There is one more, in the kitchen.');
  assert.equal(due, creative.films[more.id].usd);
  assert.match(kept.body.text, new RegExp(`^Making it costs about \\$${due.toFixed(2).replace('.', '\\.')} more now`));
});

test('a second business has its own work, and no other is opened while it is at it', async () => {
  const second = await it.agent('POST', '/api/businesses', { url: 'https://paddle.example' });
  assert.equal(second.status, 201);
  const [{ id }] = second.body.businesses.filter((one) => one.current);
  assert.notEqual(id, 'default');
  const empty = await it.state();
  assert.deepEqual([empty.workspace.business, empty.creative.plan, empty.runs], [null, null, []]);
  await it.page.api('POST', '/api/runs', { task: 'research-business' });

  // Back in the first one, the agent is told that something waits in the other.
  assert.equal((await it.page.api('POST', '/api/businesses/open', { id: 'default' })).status, 200);
  assert.deepEqual((await it.state()).requests, []);
  assert.match(await it.status(), /another business.*paddle\.example/i);
  await it.agent('POST', '/api/businesses/open', { id });

  const { run, ticket } = await it.begin({ asked: true });
  const shut = await it.page.api('POST', '/api/businesses/open', { id: 'default' });
  assert.match(shut.body.error, /the run in progress/);
  const job = await it.helper(ticket, 'GET', '/helper/job');
  assert.equal(job.body.job.business, id);
  assert.ok(!job.text.includes('Canoe'));

  // Stop on the page: the agent hears of it, and nothing of it is taken any more.
  assert.equal((await it.page.api('POST', `/api/runs/${run.id}/cancel`, {})).body.run.status, 'cancelled');
  assert.deepEqual((await it.helper(ticket, 'POST', '/helper/say', {})).body, { stop: true });
  const late = await it.send(ticket, good);
  assert.equal(late.status, 410);
  assert.match(late.body.error, /They stopped this on the dashboard/);
  assert.equal((await it.state()).workspace.business, null);
  await it.agent('POST', '/api/businesses/open', { id: 'default' });
  assert.equal((await it.state()).workspace.business.name, 'Canoe');
});

test('what an agent may not do, and what is not in the web version', async () => {
  const hooks = [examplePlan().hooks[0].id];
  for (const [method, path, body] of [
    ['POST', '/api/runs', { task: 'make-creatives', cap_usd: 5, hooks }],
    ['POST', '/api/runs', { task: 'launch-ads', launch: {} }],
    ['POST', '/api/launch/start', { approved: 5 }],
    ['POST', '/api/launch/ad/on', { hook: hooks[0], approved: 1 }],
    ['PATCH', '/api/plan', {}],
    ['DELETE', '/api/connections/fal', null],
    ['POST', '/api/connections/fal/oauth', {}],
    ['POST', '/api/asks/aaaaaaaaaaaa', { approve: true, amount: 1 }],
    ['DELETE', '/api/requests/aaaaaaaaaaaa', null],
  ]) {
    const { status, body: said } = await it.agent(method, path, body);
    assert.deepEqual([status, said.error], [403, 'That is done on the dashboard, by them.'], `${method} ${path}`);
  }
  for (const [method, path, body] of [
    ['POST', '/api/drafts', {}],
    ['POST', '/api/watch', {}],
    ['POST', '/api/brand/read', {}],
    ['PUT', '/api/ads/kayak-01/video', {}],
    ['PUT', '/api/plan/presenter-photo', {}],
    ['POST', '/api/plan/voice-sample', {}],
    ['POST', '/api/local-voice', {}],
    ['POST', '/api/folders/videos', {}],
    ['PUT', '/api/settings/engine', { engine: 'codex' }],
    ['PUT', '/api/connections/fal', { api_key: 'x'.repeat(20) }],
    ['PUT', '/api/connections/upload-post', { api_key: 'x'.repeat(20) }],
    ['POST', '/api/runs', { task: 'record-product' }],
    ['POST', '/api/runs', { task: 'plan-creatives', from: 'video' }],
    ['POST', '/api/runs', { task: 'make-creatives', piece: 'still', cap_usd: 1 }],
  ]) {
    const { status, body: said } = await it.page.api(method, path, body);
    assert.deepEqual([status, said?.error], [404, 'This is not in the web version.'], `${method} ${path} ${body.task ?? ''}`);
  }
  // The private routes are the gateway's: not there without the secret of this start, even over the socket.
  for (const [method, path] of [['GET', 'who'], ['POST', 'leave'], ['PUT', 'grant'], ['POST', 'due']]) assert.equal((await it.agent(method, `/api/private/${path}`, method === 'GET' ? null : {})).status, 404, path);
  assert.equal((await it.state()).connections.upload_post.connected, true);
});

test('the logo comes with any work, and only a picture is one', async () => {
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(2000, 7)]);
  const { ticket } = await it.begin({ task: 'research-business' });
  const wrong = await it.upload(ticket, [{ path: 'footage/brand-logo.png', data: Buffer.alloc(900, 1), type: 'image/png' }]);
  const without = await it.send(ticket, good, { uploads: wrong, done: false });
  assert.equal(without.body.ok, true);
  assert.match(without.body.text, /The logo was not kept: it has to be a png, jpg or webp picture/);
  const uploads = await it.upload(ticket, [{ path: 'footage/brand-logo.png', data: png, type: 'image/png' }]);
  const kept = await it.send(ticket, { ...good, 'brand.json': JSON.stringify({ version: 1, site: 'https://canoe.example/', colors: [{ hex: '#1144AA', score: 3 }], fonts: [], logo: 'brand-logo.png' }) }, { uploads });
  assert.equal(kept.body.ok, true, kept.text);
  const { brand } = await it.state();
  assert.equal(brand?.logo, 'brand-logo.png', JSON.stringify(brand));
  const shown = await it.page.get('/brand/logo');
  assert.deepEqual([shown.status, sha(shown.body)], [200, sha(png)]);
  // Here to the byte, it is not asked for again.
  const next = await it.begin({ task: 'research-business' });
  assert.deepEqual(await it.upload(next.ticket, [{ path: 'footage/brand-logo.png', data: png, type: 'image/png' }]), []);
  await it.agent('POST', `/api/runs/${next.run.id}/cancel`, {});
  assert.match((await it.send(next.ticket, good)).body.error, /stopped from Claude Code or Codex/);
});

test('the helper that is too old or has no ffmpeg is told of', async () => {
  const { run, ticket } = await it.begin({ task: 'research-business' });
  await it.helper(ticket, 'POST', '/helper/say', {}, { says: '0.0.9; Linux; ffmpeg none; whisper no; chrome no' });
  const { helper, least_helper: least } = (await it.state()).cloud;
  assert.deepEqual([helper.version, helper.system, helper.ffmpeg, helper.whisper, helper.chrome, least], ['0.0.9', 'Linux', null, false, false, '0.1.0']);
  await it.agent('POST', `/api/runs/${run.id}/cancel`, {});
  const said = await it.status();
  assert.match(said, /openadstudio-helper.*0\.0\.9/);
  assert.match(said, /ffmpeg/);
});

test('nothing went wrong inside, and nothing it ever wrote or said has a sign-in in it', async () => {
  assert.equal(it.printed(), '');
  const text = allTexts(it.folder);
  for (const { token } of it.world.tokens()) assert.ok(!text.includes(token));
  assert.ok(readdirSync(join(it.folder, 'runs')).some((name) => name.endsWith('.job.json')));
  for (const name of readdirSync(join(it.folder, 'runs')).filter((one) => one.endsWith('.job.json'))) assert.ok(JSON.parse(readFileSync(join(it.folder, 'runs', name), 'utf8')).ended, name);
});
