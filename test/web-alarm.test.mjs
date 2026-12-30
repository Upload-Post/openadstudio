// The alarm clock of somebody's agent, over the real gateway and the real process of one person: where it is called is kept
// sealed, a call goes out when something waits for it, and the server wakes whoever sleeps to make it. The agent that is
// called is a stand-in at an address of its own (test/fixtures/web-panel/person.mjs), and so is everything else outside.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { SITE, allTexts, drive, pause } from './fixtures/web-panel/drive.mjs';

const KEY = 'the-key-of-their-claw';
let it;
let claw;
/** What the stand-in was told, and what it answers to the next one. */
const heard = [];
let answers = 200;
const url = () => `https://p${claw.address().port}.agents.example/hooks/agent`;

before(async () => {
  claw = http.createServer((req, res) => {
    let text = '';
    req.on('data', (chunk) => (text += chunk)).on('end', () => {
      heard.push({ method: req.method, path: req.url, headers: req.headers, body: JSON.parse(text) });
      const good = req.headers.authorization === `Bearer ${KEY}`;
      res.writeHead(good ? answers : 401, { 'content-type': 'application/json' }).end('{"ok":true,"runId":"r1"}');
    });
  });
  await new Promise((done) => claw.listen(0, '127.0.0.1', done));
  it = await drive({ look: 250 });
});
after(async () => {
  await it?.close();
  claw?.close();
});

const alarm = async () => (await it.state()).alarm;
const file = () => join(it.folder, 'alarm.json');
const kept = () => JSON.parse(readFileSync(file(), 'utf8'));
/** As if the last call, and the last time its agent was here, had been some hours ago. */
const hoursLater = (hours = 5) => {
  const past = new Date(Date.now() - hours * 3_600_000).toISOString();
  const now = kept();
  writeFileSync(file(), JSON.stringify({ ...now, came: past, calls: now.calls.map(() => past), called: now.called && { ...now.called, at: past } }));
};
async function until(there, what, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(40)) {
    const found = await there();
    if (found) return found;
  }
  assert.fail(`It never happened: ${what}`);
}

test('with nowhere to call, nobody is called, and the page has what to save in their AI', async () => {
  const { to, next, last, words } = await alarm();
  assert.deepEqual([to, next, last], [null, null, null]);
  assert.match(words, /^You run my ads with the tools of OpenAdStudio\./);
  assert.equal((await it.page.api('POST', '/api/agency/alarm/now')).body.error, 'There is nowhere to call yet.');
});

test('an agent that leaves the ads with nothing to bring it back is told how to be called, and one that comes by itself is not', async () => {
  const leaves = async () => {
    await it.agent('POST', '/api/agent/agency', { action: 'begin' });
    const { status, body, text } = await it.agent('POST', '/api/agent/agency', { action: 'end', line: 'Nothing sells yet.', next: new Date(Date.now() + 86_400_000).toISOString() });
    assert.equal(status, 200, text);
    return body.text;
  };
  assert.match(await leaves(), /nothing makes you come back\. If you can schedule work for yourself, offer them to do it every day at 8:00, with these words: “You run my ads with the tools of OpenAdStudio\./);
  assert.equal((await it.page.api('PUT', '/api/agency/alarm', { own: 'Hermes' })).status, 200);
  assert.doesNotMatch(await leaves(), /come back/);
  assert.equal((await it.page.api('DELETE', '/api/agency/alarm')).body.alarm.to, null);
});

test('an address that does not take the call is not kept', async () => {
  const bad = await it.page.api('PUT', '/api/agency/alarm', { url: url(), key: 'another' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, 'OpenClaw says that the key is not good. Paste it again.');
  assert.match((await it.page.api('PUT', '/api/agency/alarm', { url: 'https://127.0.0.1/hooks/agent', key: KEY })).body.error, /on the internet/);
  assert.match((await it.page.api('PUT', '/api/agency/alarm', { url: 'https://nowhere.example/hooks/agent', key: KEY })).body.error, /could not be reached/);
  assert.equal((await alarm()).to, null);
});

test('no agent can say where it is called, nor press what gives, stops or starts a budget again', async () => {
  for (const [method, path] of [['PUT', '/api/agency/alarm'], ['DELETE', '/api/agency/alarm'], ['POST', '/api/agency/alarm/now'], ['POST', '/api/agency/budget'], ['POST', '/api/agency/stop'], ['POST', '/api/agency/on']]) {
    const said = await it.agent(method, path, { url: url(), key: KEY, total: 500, day: 100, films: 20, show_first: false, most: 40 });
    assert.deepEqual([said.status, said.body.error], [403, 'That is done on the dashboard, by them.'], `${method} ${path}`);
  }
  assert.equal(heard.filter((one) => one.headers.authorization === `Bearer ${KEY}`).length, 0);
  assert.equal((await it.state()).agency?.budget ?? null, null);
});

test('one that takes it is kept, sealed, and the page never has it whole', async () => {
  const said = await it.page.api('PUT', '/api/agency/alarm', { url: url(), key: `Authorization: Bearer ${KEY}` });
  assert.equal(said.status, 200, said.text);
  const call = heard.at(-1);
  assert.deepEqual([call.method, call.path, call.headers.authorization, call.body.name], ['POST', '/hooks/agent', `Bearer ${KEY}`, 'OpenAdStudio']);
  assert.match(call.body.message, /^OpenAdStudio calls you because they want to see that you come when you are called\. Call status/);
  const { to, last } = await alarm();
  assert.deepEqual([to.door, to.name, to.host], ['openclaw', 'OpenClaw', new URL(url()).host]);
  assert.deepEqual([last.why, last.ok, last.came, last.late], [['try'], true, null, false]);
  assert.equal((await it.page.api('GET', '/api/state')).text.includes(KEY), false);
  assert.equal((await it.page.api('GET', '/api/state')).text.includes('/hooks/agent'), false);
  const files = allTexts(it.folder);
  assert.equal(files.includes(KEY), false, 'nor is it on the disk as it is');
  assert.equal(files.includes('/hooks/agent'), false);
});

test('it is seen to come', async () => {
  await it.status();
  assert.ok((await alarm()).last.came);
});

test('what they ask for on the page calls it at once', async () => {
  await it.page.api('PUT', '/api/workspace/inputs', SITE);
  hoursLater();
  const before = heard.length;
  const asked = await it.page.api('POST', '/api/runs', { task: 'research-business' });
  assert.equal(asked.status, 202, asked.text);
  assert.ok(asked.body.alarm.to, 'and the page knows that it is being called');
  await until(() => heard.length > before, 'the call for what they asked for');
  assert.match(heard.at(-1).body.message, /because they asked for something on the dashboard\./);
  await pause(300);
  assert.equal(heard.length, before + 1, 'once');
  const { last, next } = await alarm();
  assert.deepEqual([last.why, last.came], [['asked'], null]);
  // Nobody has come yet: it is called again in an hour.
  assert.ok(Math.abs(Date.parse(next) - Date.now() - 3_600_000) < 60_000, next);
});

test('three times for the same thing at most, and once it is taken up nobody is called for it', async () => {
  for (const total of [2, 3]) {
    hoursLater(30);
    await it.inside('POST', 'due');
    assert.equal(kept().asked.calls, total);
  }
  hoursLater(30);
  const before = heard.length;
  assert.equal((await it.inside('POST', 'due')).body.called, null);
  assert.equal(heard.length, before);
  assert.equal((await alarm()).next, null);
  const { run, ticket } = await it.begin({ asked: true });
  assert.ok(ticket);
  assert.equal((await it.state()).requests.length, 0);
  assert.equal((await it.page.api('POST', `/api/runs/${run.id}/cancel`)).status, 200);
});

test('whoever sleeps is woken to make the call', async () => {
  assert.equal((await it.state()).active_run, null);
  for (const { id } of (await it.state()).requests) await it.page.api('DELETE', `/api/requests/${id}`);
  await it.page.api('POST', '/api/runs', { task: 'research-business' });
  await until(() => kept().called.why.includes('asked') && kept().called.ok !== null, 'the call');
  // An hour less some seconds ago, so that the next try is almost due when it goes to sleep.
  const now = kept();
  writeFileSync(file(), JSON.stringify({ ...now, came: undefined, called: { ...now.called, at: new Date(Date.now() - 3_600_000 + 2500).toISOString() } }));
  await it.sleep();
  const { wake_at } = it.gate.store.get(it.id);
  assert.ok(Date.parse(wake_at) - Date.now() < 3000, wake_at);
  const before = heard.length;
  // The clock of the server is the one that looks: nobody asks for anything here.
  await until(() => heard.length > before, 'the call of whoever slept', 15_000);
  assert.match(heard.at(-1).body.message, /they asked for something/);
});

test('one that is gone is said on the page, and it is let go', async () => {
  answers = 404;
  hoursLater(30);
  await it.inside('POST', 'due');
  const { last } = await alarm();
  assert.deepEqual([last.ok, last.problem], [false, 'OpenClaw says that there is nothing at that address any more. Paste the new one.']);
  answers = 200;
  const gone = await it.page.api('DELETE', '/api/agency/alarm');
  assert.deepEqual([gone.body.alarm.to, gone.body.alarm.last, gone.body.alarm.next], [null, null, null]);
  assert.equal(Object.hasOwn(JSON.parse(readFileSync(join(it.folder, 'secrets.json'), 'utf8')), 'alarm'), false);
  const before = heard.length;
  hoursLater(30);
  await it.inside('POST', 'due');
  assert.equal(heard.length, before);
});

test('an address is not tried without end', async () => {
  let last;
  for (let index = 0; index < 12; index += 1) last = await it.page.api('PUT', '/api/agency/alarm', { url: url(), key: 'another' });
  assert.match(last.body.error, /tried too many times/);
});

test('nothing went wrong inside', () => {
  assert.equal(it.printed(), '');
});
