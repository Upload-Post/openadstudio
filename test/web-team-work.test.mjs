// Somebody let into the ads of another (server/cloud/team.mjs), all the way: the real gateway, the real process of the
// owner and the page of each. What they ask for that costs money is the owner's to say yes to, and whoever says it is
// written down.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { noFfmpeg, openKit } from './fixtures/web-panel/kit.mjs';

const skip = noFfmpeg();
let kit;
let ben;
before(async () => {
  if (skip) return;
  const { visitor } = await import('../scripts/fake-services.mjs');
  kit = await openKit();
  await kit.write();
  await kit.connectFal();
  ben = visitor(kit.it.url);
  await kit.it.page.open();
  const { body, text } = await kit.it.page.api('POST', '/auth/people', { email: 'ben@example.com', role: 'run' });
  assert.ok(body?.made, text);
  await ben.signIn('ben');
  const { pathname } = new URL(body.made.link);
  const token = /name="token" value="([^"]+)"/.exec(await (await ben.go(pathname)).text())[1];
  await ben.ask('POST', pathname, { body: new URLSearchParams({ token }).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  await ben.open();
});
after(() => kit?.it.close());

const role = async (to) => {
  const [{ id }] = (await kit.it.page.api('GET', '/auth/people')).body.people;
  assert.equal((await kit.it.page.api('PATCH', `/auth/people/${id}`, { role: to })).status, 200);
};
/** The agent of ben, on ana's ads. */
const benAgent = async (method, path, body, as = 'run') => {
  const answer = await kit.it.gate.people.callPerson(kit.it.id, method, path, body, { headers: { 'x-openads-by': 'agent', 'x-openads-agent': 'Codex', 'x-openads-guest': `${as} ${kit.it.gate.store.byEmail('ben@example.com').id} ben%40example.com` } });
  const text = typeof answer.text === 'function' ? await answer.text() : JSON.stringify(answer.body ?? answer);
  return { status: answer.status, text };
};
const approvals = () => readFileSync(join(kit.it.ws, 'approvals.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));

test('a guest sees the ads as they are, who they are, and nothing of the owner’s accounts', { skip }, async () => {
  const { status, body } = await ben.api('GET', '/api/state');
  assert.equal(status, 200);
  assert.deepEqual(body.cloud.guest, { role: 'run', email: 'ben@example.com' });
  assert.equal(body.cloud.email, 'ana@example.com');
  assert.deepEqual(body.creative.plan.hooks.map((hook) => hook.id), kit.ids);
  assert.deepEqual(Object.keys(body.connections.fal).filter((key) => /balance|account/.test(key)), []);
  const own = (await kit.it.page.api('GET', '/api/state')).body;
  assert.equal(own.cloud.guest, undefined);
});

test('who may not say yes pays nothing, by any door; what they ask waits a day for the owner', { skip }, async () => {
  const film = await ben.api('POST', '/api/runs', { task: 'make-creatives', cap_usd: 30, hooks: [kit.ids[0]] });
  assert.equal(film.status, 403, film.text);
  assert.equal(film.body.guest, true);
  const { status, body, text } = await ben.api('POST', '/api/asks', { what: 'film', hooks: [kit.ids[0]] });
  assert.ok(status < 300, text);
  assert.equal(body.ask.by, 'ben@example.com');
  const left = Date.parse(body.ask.expires_at) - Date.now();
  assert.ok(left > 23 * 3_600_000 && left <= 24 * 3_600_000);
  assert.equal((await ben.api('POST', `/api/asks/${body.ask.id}`, { approve: true, amount: body.ask.amount })).status, 403);
  assert.equal(kit.ledger().length, 0);
  const yes = await kit.yes(body.ask);
  assert.ok(yes.body.run?.id, yes.text);
  assert.equal((await kit.it.until(yes.body.run.id)).run.status, 'succeeded');
  assert.equal(kit.ledger().length, 1);
  assert.deepEqual((await kit.it.state()).cloud.said_yes, [], 'the owner said it');
});

test('the agent of a guest is told whose ads these are, asks in their name, and says yes to nothing', { skip }, async () => {
  const told = await benAgent('GET', '/api/agent/status');
  assert.match(told.text, /These ads are of ana@example\.com, who let ben@example\.com in/);
  assert.match(told.text, /waits for the yes of whoever the ads are of/);
  await kit.it.inside('PUT', 'agents', { agents: [{ id: 'one', name: 'The owner’s own agent', since: new Date().toISOString(), last: new Date().toISOString() }], guests: [{ id: kit.it.gate.store.byEmail('ben@example.com').id, role: 'run' }] });
  const look = await benAgent('GET', '/api/agent/look?what=connections');
  assert.equal(look.status, 200);
  assert.doesNotMatch(look.text, /The owner’s own agent/, 'whose computers work for the owner is not theirs to know');
  assert.equal((await benAgent('POST', '/api/runs', { task: 'make-creatives', cap_usd: 30 }, 'approve')).status, 403, 'not even of one who may');
  assert.equal((await benAgent('POST', '/api/runs', { task: 'plan-creatives', from: 'formats' }, 'see')).status, 403);
});

test('who may say yes pays with the owner’s accounts, and the owner sees who it was', { skip }, async () => {
  await role('approve');
  await kit.finish();
  // Changed, so that there is something to film again.
  const raw = kit.raw();
  raw.hooks[0].lines[0].say = 'The phone has not rung all day.';
  await kit.write(raw, { task: 'revise-creatives', body: { message: 'Film it again and say the first line in other words.' } });
  const { status, body, text } = await ben.api('POST', '/api/runs', { task: 'make-creatives', cap_usd: 30, hooks: [kit.ids[0]] });
  assert.equal(status, 201, text);
  const { run } = await kit.it.until(body.run.id);
  assert.equal(run.status, 'succeeded', run.error);
  assert.equal(run.who, 'ben@example.com');
  assert.equal(kit.ledger().length, 2);
  const line = approvals().at(-1);
  assert.deepEqual([line.who, line.what, line.answer, line.amount], ['ben@example.com', 'make-creatives', 'yes', 30]);
  const { said_yes: said } = (await kit.it.state()).cloud;
  assert.deepEqual(said.map(({ who, what }) => [who, what]), [['ben@example.com', 'make-creatives']]);
});

test('taken out in the middle of a piece of work, it ends there and their agent sends nothing more', { skip }, async () => {
  const begun = JSON.parse((await benAgent('POST', '/api/runs', { task: 'revise-creatives', message: 'Shorter' }, 'approve')).text);
  assert.ok(begun.ticket, JSON.stringify(begun));
  assert.equal((await kit.it.helper(begun.ticket, 'GET', '/helper/job')).status, 200);
  const [{ id }] = (await kit.it.page.api('GET', '/auth/people')).body.people;
  await kit.it.page.api('DELETE', `/auth/people/${id}`);
  assert.equal((await kit.it.helper(begun.ticket, 'GET', '/helper/job')).status, 410);
  assert.equal((await kit.it.state()).active_run, null);
  assert.equal((await ben.api('GET', '/api/state')).status, 403);
});
