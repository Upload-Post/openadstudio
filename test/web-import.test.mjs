// `openadstudio import <folder> --email <who>` (server/cloud/import.mjs): what somebody has in the OpenAdStudio of their computer, put
// into theirs on the server by whoever runs it. The programs are the real ones: `openadstudio serve` with a process a person,
// and the command beside it, over the stand-ins of scripts/fake-services.mjs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';

import { startServices, visitor } from '../scripts/fake-services.mjs';
import { OLDER, PAST, film, holds, onTheirComputer, picture } from './fixtures/web-bring/computer.mjs';
import { put } from './fixtures/web-helper/business.mjs';
import { ROOT, openServer, sha, signInAgent, until } from './fixtures/web-whole/programs.mjs';

// Short: a person's process listens on a file in there, and its whole path may be of a hundred letters at most.
const scratch = mkdtempSync(join(tmpdir(), 'oai-'));
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_STORAGE', 'OPENADSTUDIO_HELPER']) delete process.env[name];
process.env.OPENADSTUDIO_HOME = join(scratch, 'nobody');
const realFetch = globalThis.fetch;
globalThis.fetch = (to, options) => {
  if (new URL(to).hostname !== '127.0.0.1') throw new Error(`Went out: ${to}`);
  return realFetch(to, options);
};
const ending = [];
after(async () => {
  for (const end of ending.reverse()) await end();
  rmSync(scratch, { recursive: true, force: true });
});
const [readText, readJson] = [(...path) => readFileSync(join(...path), 'utf8'), (...path) => JSON.parse(readFileSync(join(...path), 'utf8'))];
const isPicture = (path) => /\.(?:mp4|jpg|img)$/.test(path);

let servers = 0;
/** A server where Ana has signed in once and sleeps: it was started again since. `put(folder, …)` is the command beside it. */
async function aServer({ r2 = false, env = {}, asleep = true } = {}) {
  const name = `w${(servers += 1)}`;
  const world = await startServices({ folder: join(scratch, `${name}-services`) });
  ending.push(() => world.close());
  const data = join(scratch, name);
  const its = { ...(r2 ? world.r2 : {}), ...env };
  const server = await openServer(world, { data, home: join(scratch, 'home'), env: its });
  ending.push(() => server.stop());
  const ana = await visitor(server.url).signIn('ana');
  await ana.open();
  if (asleep) {
    await server.stop();
    await server.start();
  }
  /** Starts the command. `until(there)` waits for something while it goes. */
  const start = (folder, args = ['--email', 'ana@example.com'], more = {}) => {
    const child = spawn(process.execPath, [join(ROOT, 'bin', 'openadstudio.mjs'), 'import', folder, ...args], { env: { PATH: process.env.PATH, HOME: join(scratch, 'home'), OPENADSTUDIO_DATA: data, ...its, ...world.env, ...more }, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => (said += text));
    return { child, over: new Promise((done) => child.once('close', (code) => done({ code, said }))) };
  };
  return {
    world,
    server,
    ana,
    data,
    start,
    put: (...asked) => start(...asked).over,
    state: async () => (await ana.api('GET', '/api/state')).body,
    folder: () => server.folderOf('ana'),
    here: (...path) => join(server.folderOf('ana'), 'workspaces', 'slotly-example', ...path),
    account: world.state().people.ana.tiktok.advertiser_id,
  };
}

for (const storage of ['disk', 'bucket']) {
  describe(`with the videos ${storage === 'disk' ? 'on the disk' : 'in a bucket'}`, () => {
    test('all their businesses come, whole, and nothing that opens anything', async () => {
      const web = await aServer({ r2: storage === 'bucket' });
      const { home, root } = await onTheirComputer(join(scratch, `${storage}-computer`), { account: web.account, others: 30 });
      // Another business there, with nothing made yet; a folder that is none; what never leaves that computer.
      await onTheirComputer(home, { id: 'potluck-example', site: 'https://potluck.example', called: 'Potluck', plan: null, others: 0 });
      mkdirSync(join(home, 'workspaces', 'no-business'));
      put(home, 'settings.json', { engine: 'codex', codex_model: 'gpt-6.3-astra', workspace: 'default' });
      put(home, 'secrets.json', { fal_oauth: { refresh_token: 'SECRET-OF-THEIRS' }, upload_post: { api_key: 'SECRET-OF-THEIRS' } });
      for (const path of ['panel.log', 'workspaces/default/runs/one.log', 'approvals.jsonl', 'runs/one.json']) put(home, path, 'SECRET-OF-THEIRS\n');
      const had = holds(home);

      const { code, said } = await web.put(home, ['--email', 'Ana@Example.com']);
      assert.equal(code, 0, said);
      assert.match(said, new RegExp(`^Into the OpenAdStudio of Ana@Example\\.com, with the videos in ${storage === 'bucket' ? 'the bucket \\S+' : 'its folder'}\\.\n`));
      assert.match(said, /\n“Slotly” \(slotly\.example\) is there now, with 2 scenes, 1 finished video, 1 ad, 30 winning ads and 1 competitor\. 1 MB\.\nWhat was paid to fal for it goes with it \(\$0\.96\): nothing that is filmed is asked for again\.\n/);
      assert.match(said, /\n“Potluck” \(potluck\.example\) is there now, with 1 competitor\. 1 MB\.\n/);
      assert.match(said, /\nNo key, no sign-in, no choice of Claude or Codex and no log was brought: they connect fal and their agent on their page\.\n/);
      assert.match(said, /two OpenAdStudio at once would each pay and turn on the same ads\.\n$/);
      assert.deepEqual(holds(home), had, 'that folder is as it was');

      // What their page shows is what theirs showed, and nothing that is filmed is asked to be paid again.
      const { businesses, workspace, creative, launch, spending } = await web.state();
      assert.deepEqual(businesses.map(({ id, name, current }) => ({ id, name, current })), [{ id: 'slotly-example', name: 'Slotly', current: true }, { id: 'potluck-example', name: 'Potluck', current: false }], 'the one that was open there is the one that is open');
      assert.deepEqual([workspace.business.name, workspace.ads.length, workspace.inputs.notes], ['Slotly', 30, 'Barbers who work alone.']);
      assert.ok(creative.videos.find((one) => one.hook === 'quiet-phone')?.current);
      assert.equal(creative.estimate.one_pieces['quiet-phone'] ?? 0, 0);
      assert.equal(launch.launch.ads['first-try'].id, 'a-1');
      assert.equal(launch.launch.brought, undefined, 'whoever runs the server vouches for them: they go on as they were');
      assert.equal(spending, undefined);
      assert.deepEqual(readJson(web.here('creative', 'ledger.json')), readJson(root, 'creative', 'ledger.json'));
      const bytes = async (path) => sha(Buffer.from(await (await web.ana.go(path)).arrayBuffer()));
      assert.equal(await bytes('/creative/quiet-phone.mp4'), had['workspaces/default/creative/out/quiet-phone.mp4']);
      assert.equal(await bytes('/posters/kayak-007'), sha(picture(7)));
      if (storage === 'bucket') {
        const films = Object.keys(holds(web.folder())).filter((path) => path.endsWith('.mp4'));
        assert.deepEqual(films, [], 'no video is on the disk of the server');
        assert.ok(web.world.state().bucket.some((key) => (key.key ?? key).includes('/creative/out/quiet-phone.mp4/')));
      }

      // Nothing of what opens something, or says what was done on that computer.
      const came = Object.keys(holds(web.folder()));
      assert.deepEqual(came.filter((path) => !isPicture(path) && readText(web.folder(), path).includes('SECRET-OF-THEIRS')), []);
      assert.ok(!came.some((path) => /bringing|no-business|voice-|faces|theirs\//.test(path)), came.join());
      const settings = readJson(web.folder(), 'settings.json');
      assert.deepEqual([settings.engine, settings.codex_model], [undefined, undefined]);
      // And only they, and whoever runs it, can read it there.
      for (const path of [...came, ...came.map(dirname)]) assert.equal(statSync(join(web.folder(), path)).mode & 0o077, 0, path);
    });
  });
}

test('a folder with nothing but its businesses is enough, and what a Mac packs beside each file is not theirs', async () => {
  // As docs/server.md says to send it: `workspaces` alone, so that no key travels. A Mac may put a ._name of its own beside each file.
  const web = await aServer();
  const { home } = await onTheirComputer(join(scratch, 'packed'), { account: web.account, others: 3 });
  for (const name of ['settings.json', 'secrets.json', 'cache']) rmSync(join(home, name), { recursive: true, force: true });
  for (const path of ['._default', 'default/._business.json', 'default/._inputs.json', 'default/ads/._kayak-000.json', 'default/creative/._plan.json', 'default/creative/assets/._take-0a1b2c3d.mp4', 'default/launch/._launch.json']) put(home, `workspaces/${path}`, 'Mac OS X');
  const { code, said } = await web.put(home);
  assert.equal(code, 0, said);
  assert.match(said, /\n“Slotly” \(slotly\.example\) is there now, with 2 scenes, 1 finished video, 1 ad, 3 winning ads and 1 competitor\. 1 MB\.\n/);
  assert.doesNotMatch(said, /Not brought|cannot be read/);
  assert.deepEqual(Object.keys(holds(web.folder())).filter((path) => path.includes('._')), []);
  assert.deepEqual((await web.state()).businesses.map(({ name, current }) => ({ name, current })), [{ name: 'Slotly', current: true }]);
});

test('somebody who is in theirs is not changed under their feet, and who comes while it goes on is told to wait', async () => {
  const web = await aServer({ asleep: false });
  const { home } = await onTheirComputer(join(scratch, 'awake'), { account: web.account, others: 0 });
  const awake = await web.put(home);
  assert.equal(awake.code, 1);
  assert.match(awake.said, /^ana@example\.com is in their OpenAdStudio now, or was a few minutes ago, and it cannot be changed under them\. Nothing was touched\. Try again some minutes after they leave, or stop the server\.\n$/);
  assert.equal(existsSync(web.here()), false);

  await web.server.stop();
  await web.server.start();
  // A large film, so that there is time to come in the middle.
  for (let n = 1; n < 9; n += 1) put(home, `workspaces/default/creative/assets/take-${String(n).repeat(20)}.mp4`, film(n, 40_000_000));
  const going = web.start(home);
  await until(() => existsSync(web.here('creative', 'assets')), 'the first of its films');
  const page = await web.ana.ask('GET', '/', { headers: { accept: 'text/html' } });
  assert.equal(page.status, 503);
  assert.match(await page.text(), /A business is being put into your OpenAdStudio by whoever runs it\. Try again in a minute\./);
  assert.deepEqual((await web.ana.api('GET', '/api/state')).body, { error: 'A business is being put into your OpenAdStudio by whoever runs it. Try again in a minute.' });
  // Nor twice at once.
  const twice = await web.put(home);
  assert.deepEqual([twice.code, twice.said], [1, 'Something is being put into the OpenAdStudio of ana@example.com already. Wait for it to end.\n']);
  const { code, said } = await going.over;
  assert.equal(code, 0, said);
  assert.doesNotMatch(web.server.log(), /stopped by itself|did not start/);
  await until(async () => (await web.ana.api('GET', '/api/state')).status === 200, 'their OpenAdStudio');
  assert.deepEqual((await web.state()).businesses.map(({ name }) => name), ['Slotly']);
});

test('one that is cut in the middle is on no list, and the same again goes on from there', async () => {
  const web = await aServer({ r2: true });
  const { home, root } = await onTheirComputer(join(scratch, 'cut'), { account: web.account, others: 3 });
  for (let n = 0; n < 9; n += 1) put(root, `creative/assets/take-${String(n).repeat(20)}.mp4`, n ? film(n, 25_000_000) : 'no film at all');
  const first = web.start(home);
  const kept = () => (existsSync(web.here('creative', 'assets')) ? readdirSync(web.here('creative', 'assets')).filter((name) => name.endsWith('.kept.json')) : []);
  await until(() => kept().length > 1, 'some of its films');
  first.child.kill('SIGINT');
  const cut = await first.over;
  assert.equal(cut.code, 1);
  assert.match(cut.said, /“Slotly” was cut halfway: it was stopped\. Nobody sees it until it is whole\. Do the same again, and it goes on from there\.\n$/);
  assert.ok(existsSync(web.here('bringing.json')) && !existsSync(web.here('inputs.json')));
  assert.equal(existsSync(join(web.folder(), 'panel.json')), false, 'and their OpenAdStudio is free again');
  assert.deepEqual((await web.state()).businesses.map(({ site }) => site), [null]);
  await web.server.stop();
  await web.server.start();

  const there = Object.fromEntries(kept().map((name) => [name, readText(web.here('creative', 'assets', name))]));
  assert.ok(Object.keys(there).length > 1);
  const { code, said } = await web.put(home);
  assert.equal(code, 0, said);
  assert.match(said, /\nNot brought:\n- creative\/assets\/take-0{20}\.mp4 is not an MP4, so it was left out\.\n/);
  for (const [name, note] of Object.entries(there)) assert.equal(readText(web.here('creative', 'assets', name)), note, `${name} was not sent twice`);
  assert.equal(kept().length, 9, 'its take and the eight that are films');
  assert.deepEqual((await web.state()).businesses.map(({ name }) => name), ['Slotly']);
});

test('one that is there already is never touched, unless that is asked for; and never when it has ads nobody else knows of', async () => {
  const web = await aServer();
  const { home, root } = await onTheirComputer(join(scratch, 'twice'), { account: web.account, others: 2 });
  assert.equal((await web.put(home)).code, 0);
  const before = holds(web.here());
  put(root, 'inputs.json', { ...readJson(root, 'inputs.json'), notes: 'Written later.' });
  const again = await web.put(home);
  assert.equal(again.code, 1);
  assert.match(again.said, /\n“Slotly” was not brought\. “Slotly” is in the OpenAdStudio of ana@example\.com already, with scenes or ads of its own, and nothing of it was touched\. To put this one in its place add --replace: what is there goes away for good\.\n$/);
  assert.deepEqual(holds(web.here()), before);

  // An ad that was turned on there since: gone with it, nobody could turn it off.
  const launch = readJson(web.here('launch', 'launch.json'));
  const more = { ...launch, ads: { ...launch.ads, dinner: { id: 'a-2', name: 'dinner', url: 'https://slotly.example', state: 'running', label: 'Dinner', say: 'Hello.' } }, adgroup: { ...launch.adgroup, ends_at: new Date(Date.now() + 3 * 86_400_000).toISOString() } };
  writeFileSync(web.here('launch', 'launch.json'), JSON.stringify(more));
  const lost = await web.put(home, ['--email', 'ana@example.com', '--replace']);
  assert.equal(lost.code, 1);
  assert.match(lost.said, /“Slotly” is on the web already, and “Dinner” is an ad of it that is on and that this one knows nothing of: nobody could turn it off afterwards\. It is turned off there first, on its page Launch\./);
  assert.ok(existsSync(web.here('inputs.json')));
  writeFileSync(web.here('launch', 'launch.json'), JSON.stringify(launch));

  const placed = await web.put(home, ['--replace', '--email=ana@example.com']);
  assert.equal(placed.code, 0, placed.said);
  assert.match(placed.said, /\nWhat was there of it is gone\.\n/);
  const { businesses, workspace } = await web.state();
  assert.deepEqual(businesses.map(({ name, current }) => ({ name, current })), [{ name: 'Slotly', current: true }]);
  assert.equal(workspace.inputs.notes, 'Written later.');
  assert.deepEqual(readdirSync(join(web.folder(), 'workspaces')).filter((name) => existsSync(join(web.folder(), 'workspaces', name, 'inputs.json'))).length, 1);
});

test('one that cannot come does not stop the others: ads of another account, no room, a plan of the older kind', async () => {
  const web = await aServer({ env: { OPENADSTUDIO_QUOTA_GB: '0.002' } });
  const { home } = await onTheirComputer(join(scratch, 'some'), { account: '7999999999999999999', others: 0 });
  await onTheirComputer(home, { id: 'heavy-example', site: 'https://heavy.example', called: 'Heavy', plan: OLDER, others: 0 });
  put(home, 'workspaces/heavy-example/launch/videos/one.mp4', film(3, 3_000_000));
  await onTheirComputer(home, { id: 'older-example', site: 'https://older.example', called: 'Older', plan: OLDER, others: 0 });
  const { code, said } = await web.put(home);
  assert.equal(code, 1);
  assert.match(said, /\n“Slotly” was not brought\. Its ads are in the TikTok ad account “Slotly ads”, and the Upload-Post account they signed in with on the web does not have it/);
  assert.match(said, /\n“Heavy” was not brought\. It has 3 MB, and that is 1 MB more than there is room for .* OPENADSTUDIO_QUOTA_GB says how much each person may keep\.\n/);
  assert.match(said, /\n“Older” \(older\.example\) is there now.*\nIts plan was one that is cut from recordings, and the web version writes scenes with people instead\./);
  const { businesses, creative } = await web.state();
  assert.deepEqual(businesses.map(({ name, current }) => ({ name, current })), [{ name: 'Older', current: true }]);
  assert.equal(creative.plan, null);
});

test('what it needs is said in one line, and nothing is touched', async () => {
  const web = await aServer();
  const { home } = await onTheirComputer(join(scratch, 'asked'), { account: web.account, others: 0 });
  const empty = join(scratch, 'an-empty-folder');
  mkdirSync(empty);
  const before = holds(web.data);
  const [, secret] = /"key": "([^"]+)"/.exec(readText(web.data, 'server.json'));
  for (const [folder, args, env, why] of [
    [home, [], {}, /^Say whose it is: openadstudio import <folder> --email <who> \[--replace\]\n$/],
    [home, ['--email'], {}, /^Say whose it is/],
    [home, ['--email', 'ana@example.com', '--force'], {}, /^“--force” is not understood\. It is: openadstudio import/],
    [home, ['--email', 'zoe@example.com'], {}, /^Nobody has signed in here as zoe@example\.com yet\. They open their dashboard and sign in once, and then this can be done\.\n$/],
    [empty, undefined, {}, /has no business in it\. It has to be the whole folder of an OpenAdStudio, the one called \.openadstudio, or \.openads, in the home of that computer\.\n$/],
    [join(home, 'workspaces', 'default'), undefined, {}, /has no business in it/],
    [home, undefined, { OPENADSTUDIO_DATA: empty }, /is not the folder of an OpenAdStudio server\. OPENADSTUDIO_DATA says where that is\.\n$/],
    [home, undefined, { OPENADSTUDIO_SECRET: Buffer.alloc(32, 7).toString('base64') }, /^This is not the secret \S+ was kept with\. Do this with the settings the server has \(OPENADSTUDIO_SECRET\)\.\n$/],
  ]) {
    const { code, said } = await web.put(folder, args, env);
    assert.equal(code, 1, said);
    assert.match(said, why);
    assert.equal(said.includes(secret), false);
  }
  assert.deepEqual(holds(web.data), before);

  // The OpenAdStudio of that computer is open on the folder: what it did next would stay behind.
  const token = 'its-own-token';
  const panel = http.createServer((req, res) => res.writeHead(req.headers['x-openads-token'] === token ? 200 : 403, { 'content-type': 'application/json' }).end(JSON.stringify({ pid: process.pid })));
  await new Promise((done) => panel.listen(0, '127.0.0.1', done));
  put(home, 'panel.json', { port: panel.address().port, pid: process.pid, token, started_at: PAST });
  assert.match((await web.put(home)).said, /^OpenAdStudio is open on that folder, and what it did meanwhile would be left behind\. Close it first \(openadstudio stop\)\.\n$/);
  await new Promise((done) => panel.close(done));

  // The key of the server is not made up when it is not there: what was kept with the old one could not be opened.
  await web.server.stop();
  const key = readText(web.data, 'server.key');
  rmSync(join(web.data, 'server.key'));
  assert.match((await web.put(home)).said, /^OPENADSTUDIO_SECRET is not set, and it has to be the one of the server\./);
  assert.equal(existsSync(join(web.data, 'server.key')), false);
  // With the server stopped and its secret given, it goes as well.
  assert.equal((await web.put(home, undefined, { OPENADSTUDIO_SECRET: key.trim() })).code, 0);
});

test('who deletes their account meanwhile has nothing left there', async () => {
  const web = await aServer({ asleep: false });
  const { home, root } = await onTheirComputer(join(scratch, 'gone'), { account: web.account, others: 0 });
  for (let n = 1; n < 9; n += 1) put(root, `creative/assets/take-${String(n).repeat(20)}.mp4`, film(n, 40_000_000));
  const folder = web.folder();
  await web.server.stop();
  await web.server.start();
  const going = web.start(home);
  await until(() => existsSync(join(folder, 'workspaces', 'slotly-example', 'creative', 'assets')), 'the first of its films');
  // Their page was open since before: it can still say so.
  const asked = await web.ana.api('DELETE', '/auth/account');
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  const { code, said } = await going.over;
  assert.equal(code, 1, said);
  assert.match(said, /The account of ana@example\.com was closed or deleted meanwhile, so nothing more was put in it\.\n$/);
  assert.equal(existsSync(folder), false);
  assert.deepEqual(readdirSync(join(web.data, 'accounts')), []);
});

test('whoever holds a folder is asked where it listens, not by its number: it may be in another container', async () => {
  const [folder, socket] = [join(scratch, 'held'), join(scratch, 'held.sock')];
  mkdirSync(folder);
  // A process whose number is nobody's here.
  const { child, over } = (() => {
    const one = spawn(process.execPath, ['-e', '']);
    return { child: one, over: new Promise((done) => one.once('exit', done)) };
  })();
  await over;
  const panel = http.createServer((_req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ pid: child.pid })));
  await new Promise((done) => panel.listen(socket, done));
  put(folder, 'panel.json', { socket, pid: child.pid, token: 'a', started_at: PAST });
  const before = process.env.OPENADSTUDIO_HOME;
  process.env.OPENADSTUDIO_HOME = folder;
  try {
    const { claimPanel, holdPanel } = await import('../server/instance.mjs');
    assert.equal((await holdPanel('Wait.')).other?.pid, child.pid);
    await new Promise((done) => panel.close(done));
    const held = await holdPanel('Wait.');
    assert.equal(held.other, undefined, 'nobody listens there any more');
    assert.equal((await claimPanel()).held, 'Wait.');
    held.release();
    assert.equal(existsSync(join(folder, 'panel.json')), false);
    // One that died with the folder in its hands gives it back after a minute.
    put(folder, 'panel.json', { pid: child.pid, held: 'Wait.', at: new Date(Date.now() - 61_000).toISOString() });
    assert.equal(await claimPanel(), null);
  } finally {
    process.env.OPENADSTUDIO_HOME = before;
  }
});
