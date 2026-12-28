// A business that was made with the OpenAdStudio of somebody's own computer, brought to theirs on the web by their agent
// (server/cloud/bring.mjs, server/helper/bring.mjs). The programs are the real ones: `openadstudio serve` with a process a
// person, `openadstudio helper` beside the folder of the OpenAdStudio of that computer, and an agent that comes in by the door. The
// business is made up, with a scene filmed and finished, ads that run and a hundred ads of others with their pictures.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { startServices, visitor } from '../scripts/fake-services.mjs';
import { OLDER, PAST, film, holds, picture, onTheirComputer as writeComputer } from './fixtures/web-bring/computer.mjs';
import { put } from './fixtures/web-helper/business.mjs';
import { openHelper, openServer, sha, signInAgent, until } from './fixtures/web-whole/programs.mjs';

// Short: a person's process listens on a file in there, and its whole path may be of a hundred letters at most.
const scratch = mkdtempSync(join(tmpdir(), 'oab-'));
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_STORAGE', 'OPENADSTUDIO_HELPER']) delete process.env[name];
process.env.OPENADSTUDIO_HOME = join(scratch, 'nobody');
const realFetch = globalThis.fetch;
globalThis.fetch = (to, options) => {
  if (new URL(to).hostname !== '127.0.0.1') throw new Error(`Went out: ${to}`);
  return realFetch(to, options);
};
const onTheirComputer = (name, options) => writeComputer(join(scratch, name), options);
const ending = [];
after(async () => {
  for (const end of ending.reverse()) await end();
  rmSync(scratch, { recursive: true, force: true });
});

// ---------------------------------------------------------------- theirs on the web

let services = 0;
/** A server with Ana signed in, and her agent. `computer(home)` starts the helper on a computer whose OpenAdStudio keeps its things in `home`. */
async function onTheWeb({ r2 = false, env = {} } = {}) {
  services += 1;
  const name = `w${services}`;
  const world = await startServices({ folder: join(scratch, `${name}-services`) });
  ending.push(() => world.close());
  const server = await openServer(world, { data: join(scratch, name), home: join(scratch, 'home'), env: { ...(r2 ? world.r2 : {}), ...env } });
  ending.push(() => server.stop());
  const ana = await visitor(server.url).signIn('ana');
  const agent = await signInAgent(server.url, ana);
  const state = async () => (await ana.api('GET', '/api/state')).body;
  const it = {
    world,
    server,
    ana,
    agent,
    state,
    account: world.state().people.ana.tiktok.advertiser_id,
    folder: () => server.folderOf('ana'),
    /** The folder of the business that came. */
    here: (...path) => join(server.folderOf('ana'), 'workspaces', 'slotly-example', ...path),
    async computer(home) {
      const helper = await openHelper({ url: server.url, folder: join(scratch, `${name}-ads`), home: join(scratch, 'home'), env: { OPENADSTUDIO_HOME: home } });
      ending.push(() => helper.close());
      return helper;
    },
    /** What an agent does to bring it: the ticket. */
    async ask() {
      const said = await agent.call('work', { what: 'bring_business' });
      return JSON.parse(/\{"ticket":"[^"]+"\}/.exec(said)[0]).ticket;
    },
    /** One request of the helper, as it makes it. */
    async asHelper(ticket, method, path, body = null) {
      const answer = await fetch(`${server.url}${path}`, { method, headers: { 'x-openads-ticket': ticket, 'x-openads-helper': '0.1.0; macOS; ffmpeg 9.1; whisper yes; chrome yes', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: answer.status, body: await answer.json() };
    },
  };
  return it;
}

for (const storage of ['disk', 'bucket']) {
  describe(`with the videos ${storage === 'disk' ? 'on the disk' : 'in a bucket'}`, () => {
    let web;
    let theirs;
    let helper;
    let had;
    before(async () => {
      web = await onTheWeb({ r2: storage === 'bucket' });
      theirs = await onTheirComputer(`${storage}-computer`, { account: web.account });
      had = holds(theirs.root);
      helper = await web.computer(theirs.home);
    });

    test('the business comes whole: what they paid for, their ads and what their page showed', async () => {
      // Whoever comes with nothing yet is told that it can.
      assert.match(await web.agent.call('status'), /used OpenAdStudio on this computer before, their business comes here whole, .*work \{"what":"bring_business"\}/);
      const { text, failed } = await helper.call('begin', { ticket: await web.ask() });
      assert.equal(failed, false, text);
      assert.match(text, /^“Slotly” is there now\. It came with 2 scenes, 1 finished video and 1 ad\./);
      assert.doesNotMatch(text, /Not brought/);

      const { workspace, creative, launch, businesses, runs, active_run: active } = await web.state();
      assert.equal(active, null);
      assert.deepEqual(businesses.map(({ id, name, current }) => ({ id, name, current })), [{ id: 'slotly-example', name: 'Slotly', current: true }]);
      assert.equal(workspace.business.name, 'Slotly');
      assert.equal(workspace.inputs.notes, 'Barbers who work alone.');
      assert.equal(workspace.ads.length, 100);
      assert.deepEqual(creative.plan.hooks.map((hook) => hook.id), ['quiet-phone', 'late-lunch']);
      const [done] = creative.videos.filter((one) => one.hook === 'quiet-phone');
      assert.ok(done?.current, 'its finished video is of the scene as it is');
      assert.equal(launch.launch.ads['first-try'].id, 'a-1');
      assert.deepEqual([launch.launch.brought, launch.all], [true, null], 'it says where its ads are from, and nothing turns them on here');
      assert.match(runs[0].summary, /^“Slotly” came from the OpenAdStudio of their computer, with 2 scenes, 1 finished video and 1 ad\.$/);
      assert.doesNotMatch(await web.agent.call('status'), /bring_business/);

      // The very bytes, from wherever they are sent for them.
      const bytes = async (path) => sha(Buffer.from(await (await web.ana.go(path)).arrayBuffer()));
      assert.equal(await bytes('/creative/quiet-phone.mp4'), had['creative/out/quiet-phone.mp4']);
      assert.equal(await bytes('/creative/draft/late-lunch.mp4'), had['creative/draft/late-lunch.mp4']);
      assert.equal(await bytes('/posters/kayak-042'), sha(picture(42)), 'the still of an ad of others: there may be none to be had any more');
    });

    test('what the web version has no use for stays, and so does every key', () => {
      const came = Object.keys(holds(web.folder())).filter((path) => !path.startsWith('runs/'));
      for (const word of ['theirs', 'scenes', 'voice-', 'preview', 'recording', 'faces', 'ask.json', 'secrets', `${'a'.repeat(32)}`]) assert.deepEqual(came.filter((path) => path.includes(word) && path !== 'secrets.json'), [], word);
      assert.ok(!came.some((path) => path.includes('bringing')), 'nothing says it is on its way');
      const engine = JSON.parse(readFileSync(join(web.folder(), 'settings.json'), 'utf8'));
      assert.notEqual(engine.engine, 'codex', 'the settings of that computer are its own');
    });

    test('the OpenAdStudio of that computer lets go of it, and nothing of it is deleted', async () => {
      assert.ok(!existsSync(theirs.root));
      const [aside] = readdirSync(join(theirs.home, 'moved'));
      assert.match(aside, /^default-20\d\d-/);
      assert.deepEqual(holds(join(theirs.home, 'moved', aside)), had);
      // Asked again, there is nothing here to bring, and that is said once and for all: the work does not stay open.
      const { text, failed } = await helper.call('begin', { ticket: await web.ask() });
      assert.ok(failed);
      assert.match(text, /^There is no OpenAdStudio with a business on this computer/);
      const { active_run: active, businesses, runs } = await web.state();
      assert.equal(active, null);
      assert.equal(runs[0].status, 'failed');
      assert.deepEqual(businesses.map(({ id }) => id), ['slotly-example']);
    });
  });
}

describe('what stops it', () => {
  let web;
  before(async () => {
    web = await onTheWeb();
  });
  const nothingCame = async () => {
    const { businesses } = await web.state();
    assert.deepEqual(businesses.filter(({ site }) => site), []);
    assert.ok(!existsSync(web.here()), 'and nothing of it is kept');
  };

  test('its ads are in an ad account that is not theirs on the web', async () => {
    const { home, root } = await onTheirComputer('stranger', { account: '7999999999999999999', others: 2 });
    const helper = await web.computer(home);
    const { text, failed } = await helper.call('begin', { ticket: await web.ask() });
    assert.ok(failed);
    assert.match(text, /^“Slotly” was not brought\. Its ads are in the TikTok ad account “Slotly ads”, and the Upload-Post account they signed in with on the web does not have it/);
    assert.ok(existsSync(join(root, 'creative', 'plan.json')), 'it is where it was');
    await nothingCame();
    const { runs, active_run: active } = await web.state();
    assert.equal(active, null);
    assert.match(runs[0].error, /^Its ads are in the TikTok ad account/);
  });

  test('the OpenAdStudio of that computer is open: it says so, and goes on once it is closed', async () => {
    const { home, root } = await onTheirComputer('open', { account: web.account, others: 2 });
    const token = 'its-own-token';
    const panel = http.createServer((req, res) => {
      const mine = req.url === '/api/panel' && req.headers['x-openads-token'] === token;
      res.writeHead(mine ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(mine ? { pid: process.pid } : {}));
    });
    await new Promise((done) => panel.listen(0, '127.0.0.1', done));
    put(home, 'panel.json', { port: panel.address().port, pid: process.pid, token, started_at: PAST });
    const helper = await web.computer(home);
    const ticket = await web.ask();
    const first = await helper.call('begin', { ticket });
    assert.ok(first.failed);
    assert.match(first.text, /^OpenAdStudio is open on this computer, .* stop`\. Then call begin again with the same ticket/);
    assert.equal((await web.state()).active_run.task, 'bring-business', 'the work waits for them');
    await nothingCame();
    await new Promise((done) => panel.close(done));
    const then = await helper.call('begin', { ticket });
    assert.equal(then.failed, false, then.text);
    assert.ok(!existsSync(root));
    assert.deepEqual((await web.state()).businesses.map(({ id }) => id), ['slotly-example']);
  });

  test('the same site is on the web with scenes of its own: both stay as they are', async () => {
    const { home, root } = await onTheirComputer('again', { others: 0 });
    // The ads that came with it are asked for as they come, and what TikTok says is written down: that is over before this.
    await web.agent.call('status');
    const before = holds(web.here());
    const helper = await web.computer(home);
    const { text, failed } = await helper.call('begin', { ticket: await web.ask() });
    assert.ok(failed);
    assert.match(text, /^“Slotly” was not brought\. “Slotly” is on the web already, with scenes or ads of its own/);
    assert.deepEqual(holds(web.here()), before);
    assert.ok(existsSync(root));
  });
});

test('there is no room for all of it: it says how much is too much, before anything is sent', async () => {
  const web = await onTheWeb({ env: { OPENADSTUDIO_QUOTA_GB: '0.0005' } });
  const { home, root } = await onTheirComputer('large', { account: web.account, others: 0 });
  const helper = await web.computer(home);
  const { text, failed } = await helper.call('begin', { ticket: await web.ask() });
  assert.ok(failed);
  assert.match(text, /^“Slotly” was not brought\. It has 1 MB, and that is 1 MB more than there is room for in theirs on the web\. Whoever runs OpenAdStudio on the web can give them more\./);
  assert.ok(!existsSync(web.here()));
  assert.ok(existsSync(root));
});

test('one with only the words of a search on the web gives its place, and a plan of the older kind is put by', async () => {
  const web = await onTheWeb();
  await web.agent.call('business', { action: 'add', site: 'https://www.slotly.example/start', market: 'United States', language: 'English' });
  assert.equal((await web.state()).businesses.length, 1);
  const { home } = await onTheirComputer('older', { plan: OLDER, others: 1 });
  // Two businesses on that computer: it is asked which.
  const { root: other } = await onTheirComputer('older', { id: 'potluck-example', site: 'https://potluck.example', called: 'Potluck', plan: null, others: 0 });
  const helper = await web.computer(home);
  const ticket = await web.ask();
  const which = await helper.call('begin', { ticket });
  assert.ok(which.failed);
  assert.match(which.text, /has 2 businesses, .*“Slotly” \(slotly\.example\), whose id is default and “Potluck” \(potluck\.example\), whose id is potluck-example\. Then call begin again with the same ticket/);
  const { text, failed } = await helper.call('begin', { ticket, business: 'slotly.example' });
  assert.equal(failed, false, text);
  assert.match(text, /Its plan was one that is cut from recordings/);
  assert.ok(existsSync(other), 'the other one is where it was');

  const { businesses, creative } = await web.state();
  assert.deepEqual(businesses.map(({ name }) => name), ['Slotly'], 'there is one Slotly, the one that came');
  assert.equal(creative.plan, null);
  assert.deepEqual(creative.videos, []);
  const [kept] = readdirSync(web.here('creative', 'plans'));
  assert.deepEqual(JSON.parse(readFileSync(web.here('creative', 'plans', kept), 'utf8')), OLDER);
  // What it was before: told to finish, with no way to.
  const next = await web.agent.next();
  assert.notEqual(next.args.what, 'finish');
  assert.doesNotMatch(next.words, /Version 1|h1/);
});

test('a plan of the older kind in a folder that was copied by hand is put by when their process starts', async () => {
  const web = await onTheWeb();
  const { root } = await onTheirComputer('by-hand', { plan: OLDER, others: 1 });
  await web.state();
  await web.server.stop();
  cpSync(root, join(web.folder(), 'workspaces', 'default'), { recursive: true });
  await web.server.start();
  const { creative } = await web.state();
  assert.equal(creative.plan, null);
  assert.equal(creative.chat?.messages?.length ?? 0, 0, 'nor what was said of it');
  const put = readdirSync(join(web.folder(), 'workspaces', 'default', 'creative', 'plans'));
  assert.equal(put.length, 2, put.join());
  assert.notEqual((await web.agent.next()).args.what, 'finish');
});

test('one that was cut halfway is not seen, and is gone on with; stopped, nothing of it is left', async () => {
  const web = await onTheWeb();
  const { home, root } = await onTheirComputer('halfway', { account: web.account, others: 3 });
  const had = holds(root);
  const inputs = JSON.parse(readFileSync(join(root, 'inputs.json'), 'utf8'));
  let ticket = await web.ask();
  const say = (path, body) => web.asHelper(ticket, 'POST', path, body);

  // What comes is of the business that was said, and what makes it be there comes last.
  assert.equal((await say('/helper/uploads', { files: [{ path: 'creative/out/quiet-phone.mp4', bytes: 10, sha256: 'a'.repeat(64), type: 'video/mp4' }] })).status, 400);
  assert.match((await say('/helper/send', { files: { 'ads/one.json': '{}' } })).body.problems[0], /^Say first which business comes/);
  assert.equal((await say('/helper/send', { business: { inputs, bytes: 1, account: null } })).body.ok, true);
  for (const [files, more, why] of [
    [{ 'inputs.json': JSON.stringify(inputs) }, {}, /^inputs\.json goes last, with done\./],
    [{ 'inputs.json': JSON.stringify({ url: 'https://another.example' }) }, { done: true }, /be of the business that was said at first/],
    [{}, { done: true }, /^inputs\.json has to come with it/],
    [{ '../../settings.json': '{}' }, {}, /^This work does not write/],
    [{ 'secrets.json': '{}' }, {}, /^This work does not write/],
    [{ 'creative/draft/ask.json': '{}' }, {}, /^This work does not write/],
    [{ 'ads/one.json': 'nothing' }, {}, /^ads\/one\.json is not valid JSON/],
  ]) {
    const { body } = await say('/helper/send', { files, ...more });
    assert.equal(body.ok, false, JSON.stringify(files));
    assert.match(body.problems[0], why);
  }
  const data = readFileSync(join(root, 'creative', 'out', 'quiet-phone.mp4'));
  const { body } = await say('/helper/uploads', { files: [{ path: 'creative/out/quiet-phone.mp4', bytes: data.length, sha256: sha(data), type: 'video/mp4' }] });
  const [place] = body.puts;
  assert.equal((await fetch(place.url, { method: place.method, headers: place.headers, body: data })).ok, true);
  assert.equal((await say('/helper/send', { uploads: [{ path: place.path, upload: place.upload }] })).body.ok, true);

  // Cut there: it is on no list, their server is started again, and the same ticket goes on with what is missing.
  assert.ok(existsSync(web.here('creative', 'out', 'quiet-phone.mp4')));
  assert.deepEqual((await web.state()).businesses.map(({ site }) => site), [null]);
  await web.server.stop();
  await web.server.start();
  assert.deepEqual((await say('/helper/uploads', { files: [{ path: place.path, bytes: data.length, sha256: sha(data), type: 'video/mp4' }] })).body.puts, [], 'what came is not sent again');

  // Stopped on the page, it is as if it had never begun.
  const { active_run: active } = await web.state();
  assert.equal((await web.ana.api('POST', `/api/runs/${active.id}/cancel`, {})).status, 200);
  await until(() => !existsSync(web.here()), 'the end of what had come');
  assert.deepEqual(holds(root), had);

  // Asked for again, it comes. The helper ends halfway, and another one goes on with the same ticket.
  for (let n = 0; n < 9; n += 1) put(root, `creative/assets/take-${String(n).repeat(20)}.mp4`, n ? film(n, 30_000_000) : 'no film at all');
  ticket = await web.ask();
  const first = await web.computer(home);
  const cut = first.call('begin', { ticket }).catch((error) => error);
  await until(() => existsSync(web.here('creative', 'assets')), 'the first of its films');
  first.child.kill('SIGKILL');
  await cut;
  assert.ok(existsSync(join(root, 'inputs.json')), 'it is not put aside before all of it is there');
  assert.deepEqual((await web.state()).businesses.map(({ site }) => site), [null]);
  const helper = await web.computer(home);
  const { text, failed } = await helper.call('begin', { ticket });
  assert.equal(failed, false, text);
  assert.match(text, /\nNot brought:\n- creative\/assets\/take-0{20}\.mp4 is not an MP4, so it was left out\.\n\n/);
  assert.deepEqual((await web.state()).businesses.map(({ name }) => name), ['Slotly']);
  const came = holds(web.here());
  for (const [path, hash] of Object.entries(had)) if (/\.(?:mp4|jpg)$/.test(path) && !/theirs|preview|recording/.test(path)) assert.equal(came[path], hash, path);
  assert.deepEqual(Object.keys(holds(web.folder())).filter((path) => /^(?:uploads|tmp)\//.test(path)), [], 'nothing is left on its way');
});

test('what is written of it has an end, and sends the server nowhere', async () => {
  const web = await onTheWeb();
  await web.ana.connectFal('ana');
  const inputs = { url: 'https://canoe.example', market: 'United States', language: 'English' };
  const ticket = await web.ask();
  const say = async (body) => (await web.asHelper(ticket, 'POST', '/helper/send', body)).body;
  assert.equal((await say({ business: { inputs, bytes: 1, account: null } })).ok, true);
  const here = (...path) => join(web.folder(), 'workspaces', 'canoe-example', ...path);
  const texts = (from, to) => Object.fromEntries(Array.from({ length: to - from }, (_, n) => [`ads/a${from + n}.json`, '{}']));

  let asked = 0;
  const elsewhere = http.createServer((req, res) => ((asked += 1), res.end(film(3)))).listen(0, '127.0.0.1');
  await new Promise((done) => elsewhere.once('listening', done));
  ending.push(() => new Promise((done) => (elsewhere.closeAllConnections(), elsewhere.close(done))));
  const url = `http://127.0.0.1:${elsewhere.address().port}/a.mp4`;
  assert.equal((await say({ files: { 'creative/assets/take-0a1b2c3d4e5f.json': JSON.stringify({ hook: 'dinner', made_at: PAST, seconds: 6, usd: 0.96, url }) } })).ok, true);

  assert.equal((await say({ files: texts(0, 1999) })).ok, true);
  const over = await say({ files: texts(1999, 2001) });
  assert.equal(over.ok, false);
  assert.match(over.problems[0], /^A business may come with up to 2,000 texts, and with these it would be 2,002\. Whoever runs OpenAdStudio on the web can put it there whole/);
  assert.equal(readdirSync(here('ads')).length, 1999);
  assert.equal((await say({ files: texts(0, 200) })).ok, true, 'one that is there already is not one more');
  const whole = await say({ files: { 'business.json': JSON.stringify({ name: 'Canoe', one_liner: 'Canoes.' }), 'inputs.json': JSON.stringify(inputs) }, done: true });
  assert.equal(whole.ok, true, JSON.stringify(whole.problems));

  // Their page is open, and what fal has of theirs is looked for: nothing is.
  await web.state();
  await new Promise((done) => setTimeout(done, 1500));
  assert.equal(asked, 0);
  assert.deepEqual(readdirSync(here('creative', 'assets')), ['take-0a1b2c3d4e5f.json']);
});

test('asked for on the first page, it is what their agent is told to do, and the page starts again on it', async () => {
  const web = await onTheWeb();
  const { openPage } = await import('./fixtures/web-page/page.mjs');
  const page = await openPage({
    token: web.ana.token,
    host: '127.0.0.1',
    hurry: 12,
    async serve(to, { method = 'GET', headers = {}, body } = {}) {
      const answer = await web.ana.ask(method, to, { headers, body });
      return new Response(await answer.text(), { status: answer.status });
    },
  });
  ending.push(() => page.close());
  const helper = await web.computer((await onTheirComputer('page', { account: web.account, others: 1 })).home);
  const asked = async () => {
    await page.press('Bring your business here');
    assert.match(page.words('main'), /^Your turn \| Now tell Claude Code \| Do what OpenAdStudio is waiting for \| Copy \| It will bring here the business you have in OpenAdStudio on your computer\./);
    const next = await web.agent.next();
    assert.deepEqual([next.name, next.args], ['work', { what: 'bring_business', asked: true }]);
    const said = await web.agent.call(next.name, next.args);
    return JSON.parse(/\{"ticket":"[^"]+"\}/.exec(said)[0]).ticket;
  };

  // One that could not be brought never stands in the way of whoever goes on without it.
  const other = await web.computer(join(scratch, 'an empty folder'));
  assert.ok((await other.call('begin', { ticket: await asked() })).failed);
  await page.look();
  assert.match(page.words('main'), /^Next · step 1 of 6 \| What do you sell\?/);

  assert.equal((await helper.call('begin', { ticket: await asked() })).failed, false);
  await page.until(() => page.gone.includes('reload'), 'the page to start again');
  await page.reload('');
  assert.match(page.words('main'), /^Slotly \| slotly\.example/);
});
