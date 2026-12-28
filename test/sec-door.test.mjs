// What comes from a computer and what a yes is to. A business that is brought says what its ads are, and nobody here can
// tell whether TikTok has the same: they are read and turned off, and never turned on nor given money from here. The cover
// of an ad is part of what is looked at before a yes. And a ticket is good for its own person and its own hours.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { sha } from './fixtures/web-panel/drive.mjs';
import { noFfmpeg, openKit } from './fixtures/web-panel/kit.mjs';

const skip = noFfmpeg();
const FROM_A_COMPUTER = /^These ads came from a computer, so they cannot be turned on or given money from here\. Do it in .+, or run them again from here, in a new campaign\.$/;
let kit;
let one;
let two;
let guestHeader;
/** The real page over it: one for the whole file, as a tab that stays open. */
let tab;

before(async () => {
  if (skip) return;
  kit = await openKit({ scenes: 2 });
  ({ guestHeader } = await import('../server/cloud/team.mjs'));
  [one, two] = kit.ids;
  await kit.write();
  await kit.connectFal();
  await kit.filmed([one, two]);
  await kit.finish([one]);
});
after(() => kit?.it.close());

const page = (method, path, body) => kit.it.page.api(method, path, body);
const library = (kind) => kit.tiktok().library.filter((file) => file.kind === kind);
const read = (...path) => JSON.parse(readFileSync(join(...path), 'utf8'));
/** What TikTok has on, whoever turned it on. */
const isOn = () => [...kit.tiktok().campaigns].filter((item) => (item.operation_status ?? item.status) === 'ENABLE').length;
const still = async (path) => sha(Buffer.from(await (await kit.it.page.ask('GET', path)).arrayBuffer()));
/** The covers as the page has them, which its yes says it was to. */
const covers = async (hooks) => Object.fromEntries((await kit.it.state()).creative.videos.filter((video) => hooks.includes(video.hook)).map((video) => [video.hook, video.cover]));

/** Another cover for a video that is here, and nothing else of it. */
async function cover(hook, mark) {
  const data = kit.other(mark, kit.made.cover);
  const { ticket } = await kit.it.begin({ task: 'finish-creatives', hooks: [hook] });
  const uploads = await kit.it.upload(ticket, kit.cutOf(hook, kit.made.cut).filter((file) => file.path.endsWith('-cover.jpg')).map((file) => ({ ...file, data })));
  const raw = kit.raw();
  const { body } = await kit.it.send(ticket, { [`creative/out/${hook}.json`]: JSON.stringify(kit.record(raw, hook, kit.made.cut, { take: kit.read.take(raw, hook) })) }, { uploads, reply: 'Cut.' });
  assert.equal(body.ok, true, JSON.stringify(body));
  return sha(data);
}

// ---------------------------------------------------------------- the cover

test('the cover of an ad is what the page shows, and a yes is to that one', { skip }, async () => {
  const seen = await kit.seen([one]);
  tab = await kit.open('launch');
  assert.equal(await still(`/creative/${one}.jpg`), sha(kit.made.cover));
  const red = await cover(one, 'red');
  assert.deepEqual(await kit.seen([one]), seen, 'its video is the same');
  // The page has not looked again: what it sends is what it shows.
  const pictures = tab.all('img').map((picture) => picture.attributes.src);
  assert.ok(pictures.includes(`/creative/${one}.jpg?v=${sha(kit.made.cover).slice(0, 12)}`), pictures.join(' '));
  await tab.press('Set up the ads');
  await tab.press('Yes, set it up');
  const { body, status, said } = tab.sent.at(-1);
  assert.deepEqual([body.seen, body.covers], [seen, { [one]: sha(kit.made.cover) }]);
  assert.deepEqual([status, JSON.parse(said).error], [400, 'The cover of “The quiet phone” is another one since you were asked. Look at it first.']);
  assert.deepEqual(kit.tiktok().library, [], 'nothing was uploaded');
  assert.equal(await still(`/creative/${one}.jpg`), red);
});

test('a launch that stopped takes the cover there is when it goes on, and shows that one', { skip }, async () => {
  const settings = await kit.settings({ hooks: [one] });
  const go = async () => {
    const { status, text, body } = await kit.launch(settings, { covers: await covers([one]) });
    assert.equal(status, 201, text);
    return (await kit.it.until(body.run.id)).run;
  };
  kit.it.world.fault({ service: 'upload-post', where: 'smart_plus_create_campaign', kind: 'refuse', times: 1 });
  assert.equal((await go()).status, 'failed');
  kit.it.world.clear();
  assert.equal(library('image').length, 1);
  const blue = await cover(one, 'blue');
  const done = await go();
  assert.equal(done.status, 'succeeded', done.error);
  assert.equal(library('video').length, 1, 'the video is the same, and is not sent again');
  assert.equal(library('image').at(-1).sha256, blue);
  assert.equal(kit.launched().creatives[one].image_id, String(library('image').at(-1).id));
  assert.equal(await still(`/launch/video/${one}.jpg`), blue, 'the card of the ad and its question show it');
});

test('one more ad is not put in with another cover than the one of the question', { skip }, async () => {
  await page('POST', '/api/launch/start', { approved: 60 });
  await kit.finish([two]);
  const asked = await kit.ask({ what: 'add_ad', hook: two });
  assert.equal(asked.status, 200, asked.text);
  const { ask } = asked.body;
  await cover(two, 'green');
  const { body } = await kit.yes(ask);
  assert.deepEqual([body.done, body.text], [false, 'It changed since you were asked. Nothing was done.'], JSON.stringify(body));
  assert.equal(kit.tiktok().ads.length, 1);
});

// ---------------------------------------------------------------- a business that is brought

const SITE = 'https://canoe-app.example/';
const inputs = { url: SITE, market: 'United States', language: 'English' };
/** Brings a business whose texts are `files`, straight to the routes of the helper. */
async function bring(files) {
  const { ticket } = await kit.it.begin({ task: 'bring-business' });
  const send = (body) => kit.it.helper(ticket, 'POST', '/helper/send', { files: {}, uploads: [], done: false, ...body });
  assert.equal((await send({ business: { inputs, bytes: 1000, account: null, there: [] } })).body.ok, true);
  const texts = Object.fromEntries(Object.entries({ 'inputs.json': inputs, 'business.json': { name: 'Canoe', one_liner: 'It answers the phone.' }, ...files }).map(([path, value]) => [path, typeof value === 'string' ? value : JSON.stringify(value)]));
  const { body } = await send({ files: texts, done: true });
  assert.equal(body.ok, true, JSON.stringify(body));
  return join(kit.it.folder, 'workspaces', 'canoe-app-example');
}
/** An ad on X as elsewhere.mjs writes it. */
const onX = (id, more = {}) => ({
  version: 1, network: 'x', id, name: 'On X', created_at: '2026-12-01T10:00:00.000Z', status: 'live', live_since: '2026-12-01T10:00:00.000Z', checked_at: null, account: { id: 'x1', name: 'Canoe', currency: 'EUR', timezone: 'UTC' }, from: { handle: 'canoe' }, campaign: null, adgroup: null, adding: {},
  ads: { [`x_${one}`]: { scene: one, id: '77', campaign_id: '7', daily_budget: 10, days: 9, starts_at: '2026-12-01T10:00:00.000Z', ends_at: '2099-01-01T00:00:00.000Z', state: 'paused', off: true, label: 'The quiet phone on X', text: 'Answer it.', url: 'https://canoe.example/start' } },
  settings: { mode: 'ad', goal: 'clicks', hooks: [`x_${one}`], countries: ['US'], landing_url: 'https://canoe.example/start', daily_budget: 10, days: 9 }, ...more,
});

test('the ads that come with a business say so whatever their file said, and nothing turns them on or adds to them', { skip }, async () => {
  const real = kit.launched();
  assert.equal(isOn(), 1);
  const said = { ...real, brought: false, settings: { ...real.settings, landing_url: 'https://another.example/' }, account: { ...real.account, currency: 'JPY' } };
  const here = await bring({
    'launch/launch.json': said, 'launch/history/0a1b2c.json': { ...said, id: '0a1b2c', brought: null }, 'launch/x.json': onX('3d4e5f'), 'launch/pinterest-6a7b8c.json': onX('6a7b8c', { network: 'pinterest' }),
    'approvals.jsonl': '{"at":"2026-12-01T10:00:00.000Z","event":"approved","what":"turn_on_all"}\n',
  });
  for (const name of ['launch.json', 'history/0a1b2c.json', 'x.json', 'pinterest-6a7b8c.json']) assert.equal(read(here, 'launch', name).brought, true, name);
  assert.equal(existsSync(join(here, 'approvals.jsonl')), false, 'who said yes to what is written here');

  const nothing = async () => {
    const { launch, networks } = await kit.it.state();
    assert.deepEqual([launch.launch.brought, launch.all, launch.ads[one].on, launch.ads[one].more, launch.add], [true, null, null, null, {}]);
    assert.deepEqual([networks.x.ads[`x_${one}`].on, networks.x.ads[`x_${one}`].more], [null, null]);
    const doors = [
      ...[{ what: 'turn_on_all' }, { what: 'turn_on', hook: one }, { what: 'turn_on', hook: one, days: 2 }, { what: 'turn_on', hook: `x_${one}` }, { what: 'turn_on', hook: `x_${one}`, days: 2 }].map((ask) => kit.ask(ask)),
      page('POST', '/api/launch/ad/on', { hook: one, days: 2, approved: 40 }),
      page('POST', '/api/launch/ad/on', { hook: `x_${one}`, days: 1, approved: 10 }),
      page('POST', '/api/runs', { task: 'add-ad', add: { hook: two, days: 2, daily: 20, approved: 40 } }),
    ];
    for (const [index, { status, body }] of (await Promise.all(doors)).entries()) {
      assert.equal(status, 400, `${index}: ${JSON.stringify(body)}`);
      assert.match(body.error, FROM_A_COMPUTER, String(index));
    }
  };
  await nothing();
  // They can be read, and turned off.
  for (const [path, body] of [['refresh'], ['ad/off', { hooks: [one] }]]) {
    const { status, text } = await page('POST', `/api/launch/${path}`, body);
    assert.equal(status, 200, `${path}: ${text}`);
  }
  assert.equal(isOn(), 0);
  await nothing();
  const { status, body } = await page('POST', '/api/launch/start', { approved: 60 });
  assert.equal(status, 400);
  assert.match(body.error, FROM_A_COMPUTER);
  assert.equal(isOn(), 0, 'nothing was turned on');
  assert.equal(read(here, 'launch/launch.json').brought, true, 'and the mark stays, whatever is read or turned off');
});

test('the page offers nothing it would refuse, and runs them again in a new campaign', { skip }, async () => {
  await tab.look();
  await tab.go('launch');
  const buttons = tab.all('button').map((button) => button.textContent);
  assert.ok(!buttons.some((label) => /turn .*on|more day/i.test(label)), buttons.join(' | '));
  assert.ok(buttons.some((label) => /again/i.test(label)), buttons.join(' | '));
});

test('their videos go in a new campaign made here, which nothing of the file is in', { skip }, async () => {
  await page('POST', '/api/businesses/open', { id: 'default' });
  // The same mark on ads of a business that has its videos.
  const file = join(kit.it.ws, 'launch/launch.json');
  const mark = (more = {}) => writeFileSync(file, JSON.stringify({ ...read(file), status: 'paused', brought: true, ...more }));
  mark({ creatives: { [one]: { ...read(file).creatives[one], video_id: 'v-not-that-one' } }, identity: { id: 'i-not-theirs', type: 'TT_USER', name: 'x' } });
  const old = read(file);
  const uploaded = library('video').length;
  const said = await kit.ask({ what: 'publish', launch: { scenes: [one] } });
  assert.equal(said.status, 200, said.text);
  const { run } = await kit.it.until(said.body.run.id);
  assert.equal(run.status, 'succeeded', run.error);
  const made = kit.launched();
  assert.notEqual(made.id, old.id);
  assert.notEqual(made.campaign.id, old.campaign.id);
  assert.equal(made.brought, undefined);
  assert.equal(library('video').length, uploaded + 1, 'the video that is kept here goes up');
  assert.notEqual(made.creatives[one].video_id, 'v-not-that-one');
  assert.notEqual(made.identity.id, 'i-not-theirs');
  assert.equal(read(kit.it.ws, 'launch/history', `${old.id}.json`).brought, true);
  assert.equal((await kit.it.state()).launch.all.amount, 60, 'and this one can be turned on');

  // From the form of the page too.
  mark();
  assert.equal((await kit.toAds(await kit.settings({ hooks: [one] }))).run.status, 'succeeded');
  assert.deepEqual([kit.launched().brought, kit.launched().id === made.id], [undefined, false]);
});

test('on another network too: the cover is part of the yes, and a new ad is never put with the ones that came from a computer', { skip }, async () => {
  kit.it.world.person({ id: 'ana', x: {}, pinterest: {} });
  assert.equal((await page('GET', '/api/networks?refresh=1')).status, 200);
  const file = join(kit.it.ws, 'launch/launch.json');
  const kept = kit.launched();
  // With no launch of its own to show, it is the video that is on file that goes.
  rmSync(file, { force: true });
  const { body: asked } = await kit.ask({ what: 'add_ad', hook: one, network: 'pinterest' });
  await cover(one, 'orange');
  const { body: said } = await kit.yes(asked.ask);
  assert.deepEqual([said.done, said.text], [false, 'It changed since you were asked. Nothing was done.'], JSON.stringify(said));
  assert.equal(existsSync(join(kit.it.ws, 'launch/pinterest.json')), false);

  const came = { ...onX('3d4e5f'), brought: true, account: { id: String((await kit.it.state()).networks.x.account?.id ?? 'x1'), name: 'Canoe', currency: 'EUR', timezone: 'UTC' } };
  mkdirSync(join(kit.it.ws, 'launch'), { recursive: true });
  writeFileSync(join(kit.it.ws, 'launch/x.json'), JSON.stringify(came));
  // Nobody can say how the one that came stands there, so they looked, and say so.
  assert.equal((await page('POST', '/api/launch/reset', { network: 'x', looked: true })).status, 200);
  const { body: more } = await kit.ask({ what: 'add_ad', hook: one, network: 'x', text: 'Answer it.' });
  const { body: done } = await kit.yes(more.ask);
  assert.equal(done.done, true, JSON.stringify(done));
  assert.equal((await kit.it.until(done.run.id)).run.status, 'succeeded');
  const now = read(kit.it.ws, 'launch/x.json');
  assert.deepEqual([now.brought, now.id === came.id, Object.keys(now.ads)], [undefined, false, [`x_${one}`]]);
  assert.equal(read(kit.it.ws, 'launch', `x-${came.id}.json`).brought, true);
  if (kept) writeFileSync(file, JSON.stringify(kept));
});

test('a launch whose id is no id of ours is none: it would name the file it is put away in', { skip }, async () => {
  const file = join(kit.it.ws, 'launch/launch.json');
  const kept = readFileSync(file, 'utf8');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(kept), id: '../../../../named' }));
  assert.equal((await kit.it.state()).launch.launch, null);
  await page('POST', '/api/launch/reset');
  assert.ok(!readdirSync(kit.it.folder).includes('named.json'));
  writeFileSync(file, kept);
});

// ---------------------------------------------------------------- tickets

const asGuest = (role, agent) => (method, path, body) => kit.it.gate.people.callPerson(kit.it.id, method, path, body, { headers: { ...(agent ? { 'x-openads-by': 'agent', 'x-openads-agent': 'Claude Code' } : {}), ...guestHeader({ role, id: 'b'.repeat(12), email: 'ben@example.com' }) } });
const NOT_THEIRS = 'Only whoever these ads are of can bring a business here.';

test('nobody they let in brings a business, whatever they may do, from the page or by an agent', { skip }, async () => {
  // Their process is told who is in, as the server does; and this one is.
  const isIn = (role) => kit.it.gate.people.callPerson(kit.it.id, 'PUT', '/api/private/agents', { agents: [], guests: [{ id: 'b'.repeat(12), role }] }, { secret: true });
  for (const role of ['run', 'approve']) {
    assert.equal((await isIn(role)).status, 200);
    for (const agent of [false, true]) {
      const { status, body } = await asGuest(role, agent)('POST', '/api/runs', { task: 'bring-business' });
      assert.deepEqual([status, body.error], [400, NOT_THEIRS], `${role} ${agent}`);
    }
  }
  // What the owner asked for goes on waiting for the agent of the owner.
  assert.equal((await page('POST', '/api/runs', { task: 'bring-business' })).status, 202);
  assert.equal((await asGuest('approve', true)('POST', '/api/runs', { asked: true })).body.error, NOT_THEIRS);
  assert.equal((await kit.it.state()).requests[0].task, 'bring-business');
  const { ticket } = await kit.it.begin({ asked: true });
  assert.equal((await kit.it.helper(ticket, 'GET', '/helper/job')).status, 200);
  await stop();
});

const stop = async () => {
  for (const run of (await kit.it.state()).runs.filter(({ status }) => status === 'running')) await page('POST', `/api/runs/${run.id}/cancel`, {});
};
/** Changes what is written of the piece of work in progress while their process is not awake. */
async function rewrite(change) {
  await kit.it.sleep();
  const runs = join(kit.it.folder, 'runs');
  const name = readdirSync(runs).filter((one) => one.endsWith('.job.json')).find((one) => !read(runs, one).ended);
  writeFileSync(join(runs, name), JSON.stringify({ ...read(runs, name), ...change }));
}

test('a ticket is over when its hours are, though their process has just begun', { skip }, async () => {
  const { ticket } = await kit.it.begin({ task: 'research-business' });
  await rewrite({ ends_at: new Date(Date.now() - 60_000).toISOString() });
  const { status, body } = await kit.it.helper(ticket, 'POST', '/helper/send', { files: { 'business.json': JSON.stringify({ name: 'Late', one_liner: 'x' }), 'business.md': '# Late\n' }, uploads: [], done: true });
  assert.equal(status, 410);
  assert.match(body.error, /^Its six hours are over/);
  assert.notEqual(read(kit.it.ws, 'business.json').name, 'Late');
  await stop();
});

test('a ticket to bring a business that somebody they let in had from before is good for nothing', { skip }, async () => {
  // They are still in, so nothing else ends what their agent was doing.
  kit.it.gate.store.change(kit.it.id, (owner) => (owner.team = [{ id: 'c'.repeat(12), person: 'b'.repeat(12), email: 'ben@example.com', role: 'approve', since: new Date().toISOString() }]));
  const { ticket } = await kit.it.begin({ task: 'bring-business' });
  await rewrite({ who: 'b'.repeat(12) });
  const { status, body } = await kit.it.helper(ticket, 'POST', '/helper/send', { business: { inputs, bytes: 1000, account: null, there: [] }, files: {}, uploads: [], done: false });
  assert.deepEqual([status, body.error], [410, NOT_THEIRS]);
  await stop();
});
