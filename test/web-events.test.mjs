// An agent that asks to be told when there is something for it (MCP Events, as ChatGPT has them): over the real gateway and
// the real process of one person. Where it is told is a stand-in at an address of its own (person.mjs), which checks each
// thing it is sent as the page of OpenAI says.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { SITE, allTexts, drive, pause } from './fixtures/web-panel/drive.mjs';

const secretOf = (bytes = 32) => `whsec_${randomBytes(bytes).toString('base64')}`;
const KEY = secretOf();
let it;
let place;
let token;
const heard = [];
/** What it does with the next word it is given to say back. */
let echo = (challenge) => challenge;
let answers = 200;
const url = (path = 'chat-1') => `https://p${place.address().port}.agents.example/events/${path}`;

before(async () => {
  place = http.createServer((req, res) => {
    let text = '';
    req.on('data', (chunk) => (text += chunk)).on('end', () => {
      const body = JSON.parse(text);
      heard.push({ method: req.method, path: req.url, headers: req.headers, text, body });
      const said = body.type === 'verification' ? { challenge: echo(body.challenge) } : {};
      res.writeHead(body.type === 'verification' ? 200 : answers, { 'content-type': 'application/json' }).end(JSON.stringify(said));
    });
  });
  await new Promise((done) => place.listen(0, '127.0.0.1', done));
  it = await drive({ look: 250 });
  token = (await it.page.api('POST', '/oauth/agents', { name: 'ChatGPT' })).body.key;
});
after(async () => {
  await it?.close();
  place?.close();
});

/** One request of the protocol: its `result`, or its `error`. */
async function rpc(method, params, key = token) {
  const answer = await fetch(`${it.url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${key}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }) });
  assert.equal(answer.status, 200);
  const { result, error } = await answer.json();
  return result ?? { error };
}
const wants = (more = {}, delivery = {}) => ({ name: 'ads.look', arguments: {}, delivery: { mode: 'webhook', url: url(), secret: KEY, ...delivery }, cursor: null, ...more });
const alarm = async () => (await it.state()).alarm;
const file = () => join(it.folder, 'alarm.json');
const kept = () => JSON.parse(readFileSync(file(), 'utf8'));
const hoursLater = (hours) => {
  const past = new Date(Date.now() - hours * 3_600_000).toISOString();
  const now = kept();
  writeFileSync(file(), JSON.stringify({ ...now, came: past, tries: [], calls: (now.calls ?? []).map(() => past), called: now.called && { ...now.called, at: past } }));
};
/** Whether what came was signed with a key, as Standard Webhooks says. */
const isSigned = ({ headers, text }, key = KEY) => {
  const mine = createHmac('sha256', Buffer.from(key.slice(6), 'base64')).update(`${headers['webhook-id']}.${headers['webhook-timestamp']}.${text}`).digest('base64');
  return headers['webhook-signature'].split(' ').includes(`v1,${mine}`);
};
async function until(there, what, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(40)) if (await there()) return;
  assert.fail(`It never happened: ${what}`);
}

test('it is told that there are events, and which: one, that says why and nothing to do', async () => {
  const { capabilities } = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'chatgpt', version: '1' } });
  assert.deepEqual(capabilities, { tools: {}, events: {} });
  const { events } = await rpc('events/list');
  assert.deepEqual(events.map(({ name, delivery }) => [name, delivery]), [['ads.look', ['webhook']]]);
  assert.deepEqual(Object.keys(events[0]).sort(), ['delivery', 'description', 'inputSchema', 'name', 'payloadSchema']);
  assert.ok(events[0].description.length < 500);
});

test('what is asked for badly is refused in words of the protocol, and nothing is sent anywhere', async () => {
  for (const [params, code, words] of [
    [{}, -32602, /no event of that name/],
    [wants({ name: 'ads.other' }), -32602, /The one there is: ads\.look/],
    [wants({ arguments: { all: true } }), -32602, /takes no arguments/],
    [wants({}, { mode: 'push' }), -32602, /mode webhook/],
    [wants({}, { secret: 'whsec_c2hvcnQ=' }), -32602, /24 to 64 bytes/],
    [wants({}, { secret: 'a password' }), -32602, /24 to 64 bytes/],
    [wants({}, { secret: secretOf(80) }), -32602, /24 to 64 bytes/],
    [wants({}, { url: 'http://chat.example/a' }), -32015, /https/],
    [wants({}, { url: 'https://127.0.0.1/a' }), -32015, /on the internet/],
    [wants({}, { url: 'https://169.254.169.254/latest' }), -32015, /on the internet/],
    [wants({}, { url: undefined }), -32015, /whole address/],
  ]) {
    const { error } = await rpc('events/subscribe', params);
    assert.equal(error?.code, code, JSON.stringify(params));
    assert.match(error.message, words);
    if (code === -32015) assert.equal(error.data.reason, 'invalid_url');
  }
  assert.equal(heard.length, 0);
  assert.equal((await alarm()).to, null);
});

test('an address that cannot say the word it was sent is not told anything', async () => {
  echo = () => 'another';
  const { error } = await rpc('events/subscribe', wants());
  assert.deepEqual([error.code, error.data.reason], [-32015, 'challenge_failed']);
  const { error: nobody } = await rpc('events/subscribe', wants({}, { url: 'https://nowhere.example/a' }));
  assert.deepEqual([nobody.code, nobody.data.reason], [-32015, 'unreachable']);
  assert.equal((await alarm()).to, null);
  echo = (challenge) => challenge;
});

let id;
test('one that can is told from then on: it is on the page by its name, and its key is nowhere to be read', async () => {
  const said = await rpc('events/subscribe', wants());
  assert.equal(said.error, undefined, JSON.stringify(said.error));
  assert.deepEqual([said.cursor, said.truncated], [null, false]);
  assert.match(said.id, /^sub_[0-9a-f]{32}$/);
  id = said.id;
  assert.ok(Math.abs(Date.parse(said.refreshBefore) - Date.now() - 7 * 86_400_000) < 60_000);
  const word = heard.at(-1);
  assert.equal(word.headers['x-mcp-subscription-id'], id);
  assert.deepEqual(Object.keys(word.body), ['type', 'challenge']);
  assert.ok(isSigned(word));
  const { to, last } = await alarm();
  assert.deepEqual([to.door, to.name, to.host, last], ['events', 'ChatGPT', new URL(url()).host, null]);
  const state = (await it.page.api('GET', '/api/state')).text;
  for (const secret of [KEY, KEY.slice(6), '/events/chat-1']) assert.equal(state.includes(secret) || allTexts(it.folder).includes(secret), false);
});

test('when they ask for something it is told why, signed, and what to do is not in it', async () => {
  await it.page.api('PUT', '/api/workspace/inputs', SITE);
  const before = heard.length;
  await it.page.api('POST', '/api/runs', { task: 'research-business' });
  await until(() => heard.length > before, 'the event');
  const event = heard.at(-1);
  assert.equal(event.path, '/events/chat-1');
  assert.deepEqual(Object.keys(event.body), ['eventId', 'name', 'timestamp', 'data', 'cursor']);
  assert.deepEqual([event.body.eventId, event.body.name, event.body.data, event.body.cursor], [event.headers['webhook-id'], 'ads.look', { why: 'they asked for something on the dashboard', business: null }, null]);
  assert.equal(event.headers['x-mcp-subscription-id'], id);
  assert.ok(isSigned(event));
  assert.ok(Math.abs(Number(event.headers['webhook-timestamp']) * 1000 - Date.now()) < 60_000);
  assert.deepEqual((await alarm()).last.why, ['asked']);
});

test('asked again before its time is over it is the same one: not checked again, with its time begun again', async () => {
  const before = heard.length;
  const again = await rpc('events/subscribe', wants({ ttlMs: 60_000 }));
  assert.equal(again.id, id);
  assert.ok(Math.abs(Date.parse(again.refreshBefore) - Date.now() - 3_600_000) < 60_000, 'an hour is the least');
  assert.equal(heard.length, before);
  assert.deepEqual((await alarm()).last.why, ['asked'], 'and what is known of the last call stays');
  // Another day it is checked again.
  writeFileSync(file(), JSON.stringify({ ...kept(), to: { ...kept().to, checked: new Date(Date.now() - 2 * 86_400_000).toISOString() } }));
  await rpc('events/subscribe', wants({ ttlMs: null }));
  assert.equal(heard.at(-1).body.type, 'verification');
});

test('with a new key, for a while it is signed with both', async () => {
  const next = secretOf();
  assert.equal((await rpc('events/subscribe', wants({}, { secret: next }))).id, id);
  hoursLater(30);
  await it.inside('POST', 'due');
  const event = heard.at(-1);
  assert.equal(event.body.name, 'ads.look');
  assert.ok(isSigned(event, next) && isSigned(event, KEY));
  assert.equal(event.headers['webhook-signature'].split(' ').length, 2);
});

test('nobody but their own agent has this: one that somebody let in is told so', async () => {
  const said = await it.gate.people.callPerson(it.id, 'POST', '/api/agent/events', { what: 'subscribe', params: wants() }, { headers: { 'x-openads-by': 'agent', 'x-openads-agent': 'Codex', 'x-openads-guest': 'approve x bea%40example.com' } });
  assert.equal(said.status, 403);
  const page = await it.page.api('POST', '/api/agent/events', { what: 'unsubscribe', params: wants() });
  assert.notEqual(page.body?.result?.id, id);
});

test('what they let go of on the page is not asked for again behind their back', async () => {
  await rpc('events/subscribe', wants());
  await it.page.api('DELETE', '/api/agency/alarm');
  assert.equal((await alarm()).to, null);
  const { error } = await rpc('events/subscribe', wants());
  assert.deepEqual([error.code, error.data.reason], [-32015, 'let_go']);
  assert.match(error.message, /^They let go of this on the dashboard\. It can be asked for again on \d+ \w+\.$/);
  // Another conversation is another one.
  assert.match((await rpc('events/subscribe', wants({}, { url: url('chat-2') }))).id, /^sub_/);
  assert.equal((await alarm()).to.name, 'ChatGPT');
});

test('whoever asked lets go of it, however many times, and is told no more', async () => {
  const other = { name: 'ads.look', arguments: {}, delivery: { mode: 'webhook', url: url('chat-9') } };
  assert.deepEqual(await rpc('events/unsubscribe', other), {});
  assert.equal((await alarm()).to.name, 'ChatGPT', 'of one that is not there, nothing is let go');
  const mine = { ...other, delivery: { mode: 'webhook', url: url('chat-2') } };
  for (let times = 0; times < 2; times += 1) assert.deepEqual(await rpc('events/unsubscribe', mine), {});
  assert.equal((await alarm()).to, null);
  const before = heard.length;
  hoursLater(30);
  await it.inside('POST', 'due');
  assert.equal(heard.length, before);
  // And it can be asked for again at once: nobody but the agent itself let go of it.
  assert.match((await rpc('events/subscribe', wants({}, { url: url('chat-2') }))).id, /^sub_/);
});

test('one is called by the name they gave it, in whatever letters', async () => {
  const { key } = (await it.page.api('POST', '/oauth/agents', { name: 'Клод Петровны' })).body;
  const { content, isError } = await rpc('tools/call', { name: 'status', arguments: {} }, key);
  assert.equal(isError, undefined, JSON.stringify(content));
  await rpc('events/subscribe', wants({}, { url: url('chat-4') }), key);
  assert.equal((await alarm()).to.name, 'Клод Петровны');
  await rpc('events/subscribe', wants({}, { url: url('chat-2') }));
  assert.equal((await alarm()).to.name, 'ChatGPT', 'the last one that asked is the one that is told');
});

test('one that asked to be called goes on being called when they say on the page that it is set', async () => {
  const { to: before } = await alarm();
  assert.equal((await it.page.api('PUT', '/api/agency/alarm', { own: 'ChatGPT' })).status, 200);
  assert.deepEqual((await alarm()).to, before);
  assert.equal(before.door, 'events');
  assert.equal((await it.page.api('PUT', '/api/agency/alarm', { own: 'Gemini' })).status, 200);
  assert.deepEqual([(await alarm()).to.door, (await alarm()).to.name], ['own', 'Gemini']);
  // Another conversation: what they let go of was the one before.
  await rpc('events/subscribe', wants({}, { url: url('chat-5') }));
  assert.equal((await alarm()).to.door, 'events');
});

test('one that is over is nobody’s, and one whose place says that it is gone is let go', async () => {
  const now = kept();
  writeFileSync(file(), JSON.stringify({ ...now, to: { ...now.to, until: new Date(Date.now() - 1000).toISOString() } }));
  assert.equal((await alarm()).to, null);
  await rpc('events/subscribe', wants({}, { url: url('chat-3') }));
  answers = 410;
  hoursLater(30);
  writeFileSync(file(), JSON.stringify({ ...kept(), asked: undefined, called: undefined }));
  const before = heard.length;
  await it.inside('POST', 'due');
  assert.equal(heard.length, before + 1);
  assert.equal((await alarm()).to, null);
  await it.inside('POST', 'due');
  assert.equal(heard.length, before + 1);
  answers = 200;
});

test('an agent that asks does not take the place of the address they gave on the page themselves', async () => {
  await it.page.api('DELETE', '/api/agency/alarm');
  writeFileSync(file(), JSON.stringify({ ...kept(), tries: [] })); // as many as may be tried in an hour were tried above
  const mine = await it.page.api('PUT', '/api/agency/alarm', { url: url('mine'), key: 'a-key-of-theirs' });
  assert.equal(mine.status, 200, mine.text);
  const before = heard.length;
  const { error } = await rpc('events/subscribe', wants({}, { url: url('chat-3') }));
  assert.deepEqual([error.code, error.data.reason, error.message], [-32015, 'chosen', 'They already gave an address on the dashboard that is called when there is something to do. If they want you to be told instead, they press “Stop it coming by itself” there first.']);
  assert.equal(heard.length, before, 'and its address was not even tried');
  assert.equal((await alarm()).to.door, 'other');
  await it.page.api('DELETE', '/api/agency/alarm');
  const told = await rpc('events/subscribe', wants({}, { url: url('chat-3') }));
  assert.match(told.id ?? JSON.stringify(told), /^sub_/, 'once they took it away, it is told');
});

test('nothing went wrong inside', () => {
  assert.equal(it.printed(), '');
});
