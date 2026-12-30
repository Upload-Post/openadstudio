// The workshop (server/workshop/index.mjs): who it listens to, the program and the folder of each piece of work, whose turn it
// is to draw, and what happens when one of them breaks, goes on too long or is left. Its programs here are made up
// (fixtures/web-workshop/program.mjs); with the real ones, and the server in front, see web-workshop.test.mjs.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'openadstudio-workshop-')));
chmodSync(dir, 0o711); // started by root, as in its container, each piece of work is done by a user of its own that has to get in
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY']) delete process.env[name];
const inside = globalThis.fetch;
globalThis.fetch = (to, options) => {
  if (new URL(to).hostname !== '127.0.0.1') throw new Error(`Went out: ${to}`);
  return inside(to, options);
};
const { createWorkshop, readSettings } = await import('../server/workshop/index.mjs');
const { createWorkshopClient, plainTicket, whoseTicket } = await import('../server/cloud/workshop.mjs');
const { newTicket } = await import('./fixtures/web-helper/stand-in.mjs');

const PROGRAM = fileURLToPath(new URL('./fixtures/web-workshop/program.mjs', import.meta.url));
const SECRET = 'a-secret-of-more-than-sixteen';
const [ANA, BEN] = ['3f9c1a2b7d10', '0123456789ab'];
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const isHere = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (there, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await pause(15)) if (await there()) return;
  throw new Error(`It never came: ${what}`);
};

const open = new Set();
let count = 0;
/** A workshop that listens, and `use(ticket, name, args)` as the server calls it: `{ text, isError, over }`. */
async function workshop({ env = {}, times = {}, secret = SECRET } = {}) {
  const said = [];
  const settings = readSettings({ PATH: process.env.PATH, OPENADSTUDIO_URL: 'https://studio.example', OPENADSTUDIO_WORKSHOP_SECRET: SECRET, OPENADSTUDIO_WORKSHOP_DIR: join(dir, `place-${(count += 1)}`), ...env });
  const shop = createWorkshop(settings, { print: (line) => said.push(line), times, program: PROGRAM });
  open.add(shop);
  await new Promise((done) => shop.server.listen(0, '127.0.0.1', done));
  const address = `http://127.0.0.1:${shop.server.address().port}`;
  const post = (body, { headers = { authorization: `Bearer ${secret}` }, signal, path = '/use', method = 'POST' } = {}) => fetch(`${address}${path}`, { method, headers, body, signal });
  return {
    shop,
    said,
    address,
    post,
    place: join(settings.dir, 'work'),
    async use(ticket, name, args = {}, { signal } = {}) {
      const answer = await post(JSON.stringify({ ticket, name, args }), { signal });
      const { content, ...more } = await answer.json();
      return { text: content[0].text, ...more };
    },
    where: async (ticket) => JSON.parse((await (await post(JSON.stringify({ ticket, name: 'where' }))).json()).content[0].text),
  };
}
afterEach(async () => {
  for (const shop of open) await shop.close();
  open.clear();
});
after(() => rmSync(dir, { recursive: true, force: true }));

test('its settings are said in one line when one is missing or wrong', () => {
  const right = { OPENADSTUDIO_URL: 'https://studio.example', OPENADSTUDIO_WORKSHOP_SECRET: SECRET };
  const settings = readSettings(right);
  assert.deepEqual([settings.url, settings.host, settings.port, settings.atOnce >= 1, settings.open >= 12], ['https://studio.example', '127.0.0.1', 4530, true, true]);
  for (const [change, why] of [
    ...[undefined, 'short', 'a secret of more than sixteen'].map((said) => [{ OPENADSTUDIO_WORKSHOP_SECRET: said }, /OPENADSTUDIO_WORKSHOP_SECRET is missing, too short or has spaces/]),
    [{ OPENADSTUDIO_URL: 'studio' }, /OPENADSTUDIO_URL has to be the public address/],
    [{ OPENADSTUDIO_URL: 'http://studio.example' }, /OPENADSTUDIO_URL has to be the public address/],
    [{ OPENADSTUDIO_PORT: 'here' }, /OPENADSTUDIO_PORT has to be a whole number/],
    [{ OPENADSTUDIO_WORKSHOP_AT_ONCE: '0' }, /OPENADSTUDIO_WORKSHOP_AT_ONCE has to be a whole number, 1 or more/],
  ]) assert.throws(() => readSettings({ ...right, ...change }), (error) => why.test(error.message) && !error.message.includes('\n'));
});

test('only the server is listened to, and only what it asks', async () => {
  const { post, address, shop } = await workshop();
  const ask = JSON.stringify({ ticket: newTicket(ANA), name: 'where' });
  for (const headers of [{}, { authorization: 'Bearer another-secret-of-sixteen' }, { authorization: SECRET }, { authorization: `Basic ${SECRET}` }]) assert.equal((await post(ask, { headers })).status, 401);
  assert.equal((await post(ask, { path: '/work' })).status, 404);
  assert.equal((await post(undefined, { method: 'GET' })).status, 404);
  assert.equal((await post('{')).status, 400);
  assert.equal((await post('{}')).status, 400);
  assert.equal((await post(JSON.stringify({ ticket: 7, name: 'where' }))).status, 400);
  assert.equal((await post(`"${'a'.repeat(1_700_000)}"`)).status, 413);
  assert.deepEqual(shop.works(), [], 'nothing was started for any of them');
  assert.equal(await (await fetch(`${address}/healthz`)).text(), 'ok');
});

test('each piece of work has a program and a folder of its own, and is told nothing it has no use for', async () => {
  const { where, use, place, shop } = await workshop({ env: { OPENADSTUDIO_FFMPEG: '/usr/bin/ffmpeg', OPENADSTUDIO_SECRET: 'of the server', AWS_SECRET_ACCESS_KEY: 'x' } });
  const [ana, ben] = [newTicket(ANA), newTicket(BEN)];
  const [hers, his] = await Promise.all([where(ana), where(ben)]);
  assert.notEqual(hers.pid, his.pid);
  assert.notEqual(hers.dir, his.dir);
  assert.deepEqual(readdirSync(place).sort(), shop.works().map(({ name }) => name).sort());
  for (const [one, ticket] of [[hers, ana], [his, ben]]) {
    const name = one.dir.slice(place.length + 1);
    assert.match(name, /^[0-9a-f]{12}-[0-9a-f]{32}$/);
    assert.ok(![ANA, BEN].some((person) => name.includes(person)), 'the name of the folder says nothing of whose it is');
    assert.equal(one.env.HOME, one.dir);
    assert.equal(one.env.OPENADSTUDIO_URL, 'https://studio.example');
    const told = JSON.stringify(one.env);
    for (const never of [SECRET, 'of the server', 'AWS_', ticket]) assert.ok(!told.includes(never), never);
  }
  // It is the same program for all that is asked of that work, however its ticket is written.
  await use(ana, 'write', { path: 'mine', text: 'x' });
  assert.deepEqual([(await where(ana.toUpperCase())).pid, (await where(ana)).files.includes('mine'), (await where(ben)).files.includes('mine')], [hers.pid, true, false]);
});

test('started by root, each piece of work is another user, who does not see what the others do', { skip: process.getuid?.() === 0 ? false : 'only root can start a program as somebody else' }, async () => {
  const { use, where } = await workshop();
  const [ana, ben] = [newTicket(ANA), newTicket(BEN)];
  await use(ana, 'write', { path: 'hers', text: 'only for her' });
  const [hers, his] = [await where(ana), await where(ben)];
  assert.ok(hers.uid >= 20_000 && his.uid >= 20_000 && hers.uid !== his.uid, JSON.stringify([hers.uid, his.uid]));
  assert.match((await use(ben, 'read', { path: join(hers.dir, 'hers') })).text, /^EACCES/);
  assert.match((await use(ben, 'read', { path: join(hers.dir, '..') })).text, /^EACCES/, 'nor who else is there');
  assert.equal((await use(ana, 'read', { path: join(hers.dir, 'hers') })).text, 'only for her');
  // What they cannot get to would be found missing in the middle of somebody's video: it is said before anybody asks for anything.
  const shut = join(dir, 'shut');
  mkdirSync(shut, { mode: 0o750 });
  writeFileSync(join(shut, 'listener.bin'), 'x', { mode: 0o644 });
  writeFileSync(join(dir, 'listener.bin'), 'x', { mode: 0o640 });
  const starts = (env) => createWorkshop(readSettings({ OPENADSTUDIO_URL: 'https://studio.example', OPENADSTUDIO_WORKSHOP_SECRET: SECRET, OPENADSTUDIO_WORKSHOP_DIR: join(dir, 'open'), ...env }), { print() {}, program: PROGRAM });
  const says = (words) => (error) => error.message.endsWith(words) || assert.fail(error.message);
  assert.throws(() => starts({ OPENADSTUDIO_WORKSHOP_DIR: join(shut, 'place') }), says(`chmod o+x ${shut}`));
  assert.throws(() => starts({ OPENADSTUDIO_WHISPER_MODEL: join(shut, 'listener.bin') }), says(`chmod o+x ${shut}`));
  assert.throws(() => starts({ OPENADSTUDIO_WHISPER_MODEL: join(dir, 'listener.bin') }), says(`chmod o+r ${join(dir, 'listener.bin')}`));
});

test('what is drawn goes in turns: so many at once, in the order it was asked', async () => {
  const { use, shop } = await workshop({ env: { OPENADSTUDIO_WORKSHOP_AT_ONCE: '1' } });
  const tickets = [ANA, BEN, ANA, BEN].map((person) => newTicket(person));
  await Promise.all(tickets.map((ticket) => use(ticket, 'where')));
  const ended = [];
  const all = [];
  for (const [at, ticket] of tickets.entries()) {
    all.push(use(ticket, 'turn', { ms: 60, name: String(at) }).then(({ text }) => ended.push(text)));
    await until(() => shop.turns().busy + shop.turns().waiting === at + 1 - ended.length, 'its turn to be asked for');
    assert.ok(shop.turns().busy <= 1);
  }
  await Promise.all(all);
  assert.deepEqual(ended, ['done 0', 'done 1', 'done 2', 'done 3']);
  assert.deepEqual(shop.turns(), { busy: 0, waiting: 0 });
});

test('whoever goes away while waiting for a turn leaves its place, and what others do goes on', async () => {
  const { use, shop } = await workshop({ env: { OPENADSTUDIO_WORKSHOP_AT_ONCE: '1' } });
  const [ana, ben, eve] = [newTicket(ANA), newTicket(BEN), newTicket(BEN)];
  // It goes on until the two that wait have come: how long a program takes to start is of the computer.
  const first = use(ana, 'turn', { till: 'enough', name: 'ana' });
  await until(() => shop.turns().busy === 1, 'the first');
  const leaves = new AbortController();
  const gone = use(ben, 'turn', { ms: 10 }, { signal: leaves.signal }).catch((error) => error.name);
  await until(() => shop.turns().waiting === 1, 'the second');
  const last = use(eve, 'turn', { ms: 10, name: 'eve' });
  await until(() => shop.turns().waiting === 2, 'the third');
  leaves.abort();
  assert.equal(await gone, 'AbortError');
  await until(() => shop.turns().waiting === 1, 'its place to be free');
  await use(ana, 'write', { path: 'enough', text: '' });
  assert.deepEqual([(await first).text, (await last).text], ['done ana', 'done eve']);
});

test('a program that dies says so to whoever waited, keeps what was written, and gives its turn to the next', async () => {
  const { use, where, shop, said } = await workshop({ env: { OPENADSTUDIO_WORKSHOP_AT_ONCE: '1' } });
  const [ana, ben] = [newTicket(ANA), newTicket(BEN)];
  await use(ana, 'write', { path: 'plan.json', text: '{}' });
  const before = await where(ana);
  const drawing = use(ana, 'turn');
  await until(() => shop.turns().busy === 1, 'its turn');
  const waits = use(ben, 'turn', { ms: 10, name: 'ben' });
  const broken = use(ana, 'broken');
  for (const { text, isError } of [await drawing, await broken]) assert.deepEqual([text, isError], ['What was making this stopped in the middle. What you wrote is still there: call the same again.', true]);
  assert.equal((await waits).text, 'done ben');
  const now = await where(ana);
  assert.ok(now.pid !== before.pid && now.dir === before.dir && now.files.includes('plan.json'));
  // The log says where it broke, never the words of the error: they may be of somebody's business.
  assert.match(said.join('\n'), /stopped by itself \(code 1\)[\s\S]*program\.mjs/);
  assert.ok(!said.join('\n').includes('business') && !said.join('\n').includes(ana));
});

test('one that takes far too long is ended with everything it had started, and nobody else waits for it', async () => {
  const { use, shop, said } = await workshop({ env: { OPENADSTUDIO_WORKSHOP_AT_ONCE: '1' }, times: { turn: 300 } });
  const [ana, ben] = [newTicket(ANA), newTicket(BEN)];
  const child = Number((await use(ana, 'child')).text);
  assert.ok(isHere(child));
  const long = use(ana, 'turn');
  await until(() => shop.turns().busy === 1, 'its turn');
  const next = use(ben, 'turn', { ms: 10, name: 'ben' });
  assert.equal((await long).isError, true);
  assert.equal((await next).text, 'done ben');
  await until(() => !isHere(child), 'what it had started to be gone');
  assert.match(said.join('\n'), /took more than/);
});

test('with too many open the one nobody is using is closed, and goes on where it was when it is asked again', async () => {
  const { use, where, shop } = await workshop({ env: { OPENADSTUDIO_WORKSHOP_OPEN: '2', OPENADSTUDIO_WORKSHOP_AT_ONCE: '2' } });
  const [one, two, three] = [newTicket(ANA), newTicket(ANA), newTicket(BEN)];
  await use(one, 'write', { path: 'mine', text: 'x' });
  const drawing = use(two, 'turn', { till: 'enough', name: 'two' });
  await until(() => shop.turns().busy === 1, 'its turn');
  await use(three, 'where');
  assert.equal(shop.works().length, 2, 'the first was closed: the second is drawing');
  await use(two, 'write', { path: 'enough', text: '' });
  assert.equal((await drawing).text, 'done two');
  assert.ok((await where(one)).files.includes('mine'));
  // All of them at work: one more is told to wait, and loses nothing.
  const busy = [use(one, 'turn'), use(three, 'turn')];
  await until(() => shop.turns().busy + shop.turns().waiting === 2, 'both');
  const full = await use(newTicket(BEN), 'where');
  assert.deepEqual([full.isError, /^Many videos are being made just now\./.test(full.text)], [true, true]);
  await shop.close();
  open.delete(shop);
  assert.ok((await Promise.all(busy)).every(({ isError }) => isError));
});

test('one person draws one thing at a time, and whoever else asks goes before their second one', async () => {
  const { use, shop } = await workshop({ env: { OPENADSTUDIO_WORKSHOP_AT_ONCE: '2' } });
  const [one, two, ben] = [newTicket(ANA), newTicket(ANA), newTicket(BEN)];
  await Promise.all([one, two, ben].map((ticket) => use(ticket, 'where')));
  const first = use(one, 'turn', { till: 'enough', name: 'one' });
  await until(() => shop.turns().busy === 1, 'the first');
  const second = use(two, 'turn', { ms: 10, name: 'two' });
  await until(() => shop.turns().waiting === 1, 'the second to be asked for');
  assert.equal((await use(ben, 'turn', { ms: 10, name: 'ben' })).text, 'done ben');
  assert.deepEqual(shop.turns(), { busy: 1, waiting: 1 }, 'there was room for it, and it was of the same person');
  await use(one, 'write', { path: 'enough', text: '' });
  assert.deepEqual([(await first).text, (await second).text], ['done one', 'done two']);
});

test('one person has three open at most: their own still one makes room, and with all of them at work they are told to wait', async () => {
  const { use, where, shop } = await workshop();
  const ben = await where(newTicket(BEN));
  const tickets = Array.from({ length: 4 }, () => newTicket(ANA));
  const pids = [];
  for (const ticket of tickets) pids.push((await where(ticket)).pid);
  assert.equal(shop.works().length, 4);
  assert.deepEqual([isHere(pids[0]), isHere(ben.pid)], [false, true], 'the oldest of theirs left, and nobody else’s');
  const busy = tickets.slice(1).map((ticket) => use(ticket, 'turn', { till: 'enough' }));
  await until(() => shop.turns().busy + shop.turns().waiting === 3, 'all of them at work');
  const full = await use(tickets[0], 'where');
  assert.deepEqual([full.isError, full.text], [true, 'Other work of theirs is being done here just now. Let it end, or stop it, and try again: nothing you wrote is lost.']);
  assert.equal((await use(newTicket(BEN), 'where')).isError, undefined, 'and nobody else is told to');
  for (const ticket of tickets.slice(1)) await use(ticket, 'write', { path: 'enough', text: '' });
  assert.ok((await Promise.all(busy)).every(({ text }) => text === 'done'));
});

test('of what one person left there are eight folders at most, the last ones, and what others left stays', async () => {
  const { use, place, shop } = await workshop();
  await use(newTicket(BEN), 'write', { path: 'his', text: 'x' });
  const [his] = readdirSync(place);
  const names = [];
  for (let at = 0; at < 10; at += 1) {
    await use(newTicket(ANA), 'write', { path: 'hers', text: 'x' });
    names.push(readdirSync(place).find((name) => name !== his && !names.includes(name)));
    const then = new Date(Date.now() - (60 - at) * 60_000);
    // As if there were some time between one and the next: which is older is all that is looked at.
    utimesSync(join(place, names.at(-1)), then, then);
  }
  assert.ok(shop.works().length <= 4);
  const left = readdirSync(place);
  assert.ok(left.includes(his));
  const hers = left.filter((name) => name !== his);
  assert.deepEqual(hers.sort(), names.slice(-8).sort(), 'the oldest ones went');
});

test('a program that does not answer is ended, and the next call begins it again with what was written', async () => {
  const { use, where, said } = await workshop({ times: { answer: 250 } });
  const ana = newTicket(ANA);
  await use(ana, 'write', { path: 'plan.json', text: '{}' });
  const { pid } = await where(ana);
  await use(ana, 'deaf');
  const stuck = await use(ana, 'where');
  assert.deepEqual([stuck.isError, stuck.text], [true, 'What was making this stopped in the middle. What you wrote is still there: call the same again.']);
  await until(() => !isHere(pid), 'it to be gone');
  assert.match(said.join('\n'), /did not answer in 0 s and was ended/);
  assert.ok((await where(ana)).files.includes('plan.json'));
});

test('one that waits for somebody else has no turn meanwhile, and is not closed to make room', async () => {
  const { use, where, shop } = await workshop({ env: { OPENADSTUDIO_WORKSHOP_OPEN: '1', OPENADSTUDIO_WORKSHOP_AT_ONCE: '1' } });
  const [ana, ben] = [newTicket(ANA), newTicket(BEN)];
  assert.equal((await use(ana, 'aside', { till: 'enough' })).text, 'goes on');
  assert.deepEqual(shop.turns(), { busy: 0, waiting: 0 });
  assert.match((await use(ben, 'where')).text, /^Many videos are being made just now\./);
  await use(ana, 'write', { path: 'enough', text: '' });
  await until(async () => !(await use(ben, 'where')).isError, 'it to have ended');
  assert.ok((await where(ana)).files.includes('enough'));
});

test('a work nobody asks for is closed after a while, and its folder goes: soon once it is handed over, and later when it was left', async () => {
  const { use, shop, place } = await workshop({ times: { idle: 60, done: 200, kept: 3_600_000, look: 3_600_000 } });
  const [sent, left] = [newTicket(ANA), newTicket(BEN)];
  assert.equal((await use(sent, 'where')).over, false);
  await use(left, 'write', { path: 'mine', text: 'x' });
  // The last of all: its folder goes a while after this, and starting a program takes what it takes.
  assert.equal((await use(sent, 'over')).over, true);
  const names = Object.fromEntries(shop.works().map(({ name, over }) => [over, name]));
  await pause(70);
  await shop.look();
  assert.deepEqual(shop.works().map(({ over }) => over), [true], 'what came of it can still be looked at');
  await pause(200);
  await shop.look();
  assert.deepEqual([shop.works(), existsSync(join(place, names.true)), existsSync(join(place, names.false))], [[], false, true]);
  const older = new Date(Date.now() - 4_000_000);
  utimesSync(join(place, names.false), older, older);
  await shop.look();
  assert.deepEqual(readdirSync(place), []);
});

test('one that does not hear that it has to leave is ended, and one that never starts is not waited for', async () => {
  const slow = await workshop({ times: { leave: 150 } });
  await slow.use(newTicket(ANA), 'deaf');
  const [{ pid }] = slow.shop.works();
  await slow.shop.close();
  open.delete(slow.shop);
  assert.equal(isHere(pid), false);

  const never = await workshop({ env: { NODE_TEST_CONTEXT: 'never starts' }, times: { start: 200 } });
  const answer = await never.use(newTicket(ANA), 'where');
  assert.deepEqual([answer.isError, answer.text], [true, 'What draws the videos could not start. Try again in a minute: nothing you wrote is lost.']);
  await until(() => !never.shop.works().length, 'it to be ended');
});

test('a ticket says whose it is, and the server says it well when nobody answers', async () => {
  const there = await workshop();
  const lines = [];
  const client = createWorkshopClient({ address: there.address, secret: SECRET, say: (line) => lines.push(line) });
  const ticket = newTicket(ANA);
  assert.deepEqual([whoseTicket(` ${ticket.toUpperCase()} `), plainTicket(` ${ticket.toUpperCase()} `)], [ANA, ticket]);
  for (const other of ['x', '', null, undefined, `${ANA}-${'i'.repeat(20)}`, `${ticket}x`, 7, {}]) assert.equal(whoseTicket(other), undefined);
  // Whether it was given is asked of its person's process first (gateway.mjs inWorkshop): see web-workshop-limits.test.mjs.
  const given = await client.use({ ticket, name: 'where', args: {} });
  assert.deepEqual(Object.keys(given), ['content'], 'an agent is given what MCP has, and nothing more');

  await there.shop.close();
  open.delete(there.shop);
  const away = await client.use({ ticket, name: 'where', args: {} });
  assert.deepEqual([away.isError, away.content[0].text, Object.keys(away)], [true, 'What draws and cuts the videos does not answer now. Try again in a minute: nothing you wrote is lost.', ['content', 'isError']]);
  assert.deepEqual(lines, ['the workshop does not answer: ECONNREFUSED']);
  assert.equal(createWorkshopClient({}), null, 'with no address there is none');
});

test('a video that is finished with nobody there is begun again when what cut it stopped, and given up after some tries', async () => {
  const answers = [];
  const asked = [];
  const { createServer } = await import('node:http');
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    asked.push(JSON.parse(text).name);
    const { status = 200, ...said } = answers.shift() ?? { isError: true };
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ content: [{ type: 'text', text: 'x' }], over: false, ...said }));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const client = createWorkshopClient({ address: `http://127.0.0.1:${server.address().port}`, secret: SECRET, times: { pause: 5 } });
  answers.push({}, {}, { isError: true }, {}, { over: true });
  assert.equal(await client.finish(newTicket(ANA)), true);
  assert.deepEqual(asked.splice(0), ['begin', 'wait', 'wait', 'begin', 'wait']);
  answers.push({}, { isError: true }, { isError: true }, { isError: true });
  assert.equal(await client.finish(newTicket(ANA)), false);
  assert.deepEqual(asked.splice(0), ['begin', 'wait', 'begin', 'begin']);
  // Handed over is over, also when what it says is that it could not be done.
  answers.push({ isError: true, over: true });
  assert.equal(await client.finish(newTicket(ANA)), true);
  await new Promise((done) => server.close(done));
});
