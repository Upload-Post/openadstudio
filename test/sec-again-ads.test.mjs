// What a yes to an ad covers, and what becomes of the ads made before, in the web version. An ad says and opens what its
// question said, also when a try that was stopped had made it. No ad is put away while it may be on: how each stands is
// read from its network just before, whatever its file says. And a film that is paid for does not stay behind.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';

import { startServices, visitor } from '../scripts/fake-services.mjs';
import { noFfmpeg, openKit, pause } from './fixtures/web-panel/kit.mjs';
import { openHelper, openServer, signInAgent } from './fixtures/web-whole/programs.mjs';

const skip = noFfmpeg();
const limit = { skip, timeout: 110_000 };
let kit;
let one;
let two;
before(async () => {
  if (skip) return;
  kit = await openKit({ scenes: 2 });
  [one, two] = kit.ids;
});
after(() => kit?.it.close());
/** Each begins with no ads, however the one before it ended. */
beforeEach(() => {
  if (skip) return;
  kit.it.world.clear();
  kit.it.world.person({ id: 'ana', review: false });
  rmSync(join(kit.it.ws, 'launch/launch.json'), { force: true });
});
const page = (method, path, body) => kit.it.page.api(method, path, body);
/** Changes a file of the business as a computer would have written it. */
const rewrite = (path, change) => {
  const file = join(kit.it.ws, path);
  const value = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify(change(value) ?? value));
};
let tab = null;
/** Launch as somebody has it open now. */
async function onLaunch() {
  tab ??= await kit.open('launch');
  await tab.look();
  await tab.go('launch');
  return tab;
}
const lines = (asked) => (asked.body.ask?.line ?? '').split('\n');

test('an ad that a stopped try left made says and opens what its question said', limit, async () => {
  await kit.write();
  await kit.connectFal();
  await kit.filmed([one, two]);
  await kit.finish([one]);
  assert.equal((await kit.toAds(await kit.settings())).run.status, 'succeeded');
  assert.equal((await page('POST', '/api/launch/start', { approved: 60 })).status, 200);
  await kit.finish([two]);

  const { body } = await kit.yes((await kit.ask({ what: 'add_ad', hook: two })).body.ask);
  const events = async () => (await kit.it.agent('GET', `/api/runs/${body.run.id}`)).body;
  for (let now = await events(); now.run.status === 'running' && !now.events.some(({ text }) => /Creating the ad, paused/.test(text ?? '')); now = await events()) await pause(2);
  await kit.it.agent('POST', `/api/runs/${body.run.id}/cancel`, {});
  await kit.it.until(body.run.id);
  assert.ok(kit.launched().ads[two]?.id, 'it was made, and never turned on');

  // The plan says another thing now, and the days of the one that was made are over.
  await kit.write({ ...kit.raw(), caption: 'Another text of theirs.', landing_url: 'https://canoe.example/another' }, { task: 'revise-creatives', body: { message: 'Another text and another page.' }, reply: 'Done.' });
  await kit.finish([two]);
  rewrite('launch/launch.json', (launch) => {
    for (const map of [launch.ads, launch.adding ?? {}]) if (map[two]) map[two].ends_at = new Date(Date.now() - 3_600_000).toISOString();
  });

  const again = await kit.ask({ what: 'add_ad', hook: two });
  const said = await kit.yes(again.body.ask);
  const { run } = await kit.it.until(said.body.run.id);
  assert.equal(run.status, 'succeeded', run.error);
  const ad = kit.launched().ads[two];
  const { hostname, pathname } = new URL(ad.url);
  assert.ok(lines(again).some((line) => line.startsWith('Page: ') && line.includes(hostname) && line.endsWith(pathname === '/' ? hostname : `, at ${pathname}`)), `${again.body.ask.line} | ${ad.url}`);
  assert.ok(lines(again).includes(`Text: “${ad.text}”`), `${again.body.ask.line} | ${ad.text}`);
  assert.equal(kit.tiktok().ads.at(-1).ad_text_list[0].ad_text, ad.text);
});

describe('the ads made before are read before they are put away', limit, () => {
  const launchFile = 'launch/launch.json';
  const made = async () => {
    const { run } = await kit.toAds(await kit.settings());
    assert.equal(run.status, 'succeeded', run.error);
    return kit.launched();
  };
  const byHand = async ({ ads, adgroup, campaign }) => {
    for (const [level, id] of [['ad', ads[one].id], ['adgroup', adgroup.id], ['campaign', campaign.id]]) await kit.byHand('manage_tiktok_ads', { action: `smart_plus_resume_${level}`, [`${level}_id`]: id, confirmed: true });
  };
  /** Whether its ad is on at TikTok, with all that is above it. */
  const isOnThere = (launch) => [['ads', 'smart_plus_ad_id', launch.ads[one].id], ['adgroups', 'adgroup_id', launch.adgroup.id], ['campaigns', 'campaign_id', launch.campaign.id]].every(([list, key, id]) => kit.tiktok()[list].find((item) => String(item[key]) === id).operation_status === 'ENABLE');
  const unheard = () => kit.it.world.fault({ service: 'upload-post', where: 'smart_plus_list_ads', kind: 'refuse', times: 20 });
  const agentLaunch = () => kit.ask({ what: 'publish', launch: { scenes: [one] } });

  for (const [name, brought, change] of [['came from a computer', true, {}], ['were made here', false, {}], ['are in review', false, { review: true }]]) {
    test(`ones that ${name}, turned on in TikTok Ads Manager`, limit, async () => {
      const old = await made();
      if (brought) rewrite(launchFile, (launch) => ({ ...launch, brought: true }));
      await byHand(old);
      assert.equal(isOnThere(old), true);
      kit.it.world.person({ id: 'ana', ...change });
      // Neither the page nor an agent looked since.
      const reset = await page('POST', '/api/launch/reset', {});
      assert.equal(reset.status, 400, reset.text);
      const asked = await agentLaunch();
      assert.equal(asked.status, 400, asked.text);
      assert.doesNotMatch(asked.text, /spend nothing/);
      assert.equal(kit.launched().id, old.id, 'they are where they were');
      assert.equal((await kit.it.panel()).ads_on, true, 'and it is known that they are on');
      // Their button turns them off there, and then they go.
      assert.equal((await page('POST', '/api/launch/ad/off', { hooks: [one] })).status, 200);
      assert.equal(isOnThere(old), false);
      const then = await page('POST', '/api/launch/reset', {});
      assert.equal(then.status, 200, then.text);
      assert.deepEqual(kit.launched().ads, {});
    });
  }

  test('TikTok does not say: the ones that may run stay until they say that they looked, and the others go', limit, async () => {
    await made();
    rewrite(launchFile, (launch) => ({ ...launch, brought: true }));
    unheard();
    const reset = await page('POST', '/api/launch/reset', {});
    assert.equal(reset.status, 400);
    assert.match(reset.body.error, /it is not known whether they are off.*Try again in a minute\. If it goes on, look at them in TikTok Ads Manager/);
    const asked = await agentLaunch();
    assert.equal(asked.status, 400);
    assert.match(asked.body.error, /it is not known whether they are off/);
    assert.doesNotMatch(await kit.it.status(), /[Nn]othing is (?:being )?spent/);
    // An agent does not answer for them.
    assert.notEqual((await kit.it.agent('POST', '/api/launch/reset', { looked: true })).status, 200);
    const shown = await onLaunch();
    assert.match(shown.words('main'), /TikTok did not say whether these ads are off, so they were not put away/);
    unheard();
    await shown.press('They are off, put them away');
    await shown.until(() => !Object.keys(kit.launched().ads).length, 'the end of them here');

    // Made here and never turned on, one that cannot be read keeps nobody waiting.
    kit.it.world.clear();
    await made();
    unheard();
    const free = await page('POST', '/api/launch/reset', {});
    assert.equal(free.status, 200, free.text);
  });

  test('ones that came from a computer are looked at with nobody there, as they come and once a day', limit, async () => {
    const old = await made();
    rewrite(launchFile, (launch) => ({ ...launch, brought: true, checked_at: undefined }));
    assert.ok(Date.parse((await kit.it.panel()).wake_at) <= Date.now(), 'at once');
    await byHand(old);
    await kit.it.status();
    assert.equal(kit.launched().ads[one].state, 'running');
    assert.equal((await page('POST', '/api/launch/pause', {})).status, 200);
    const wake = Date.parse((await kit.it.panel()).wake_at) - Date.now();
    assert.ok(wake > 20 * 3_600_000 && wake <= 24 * 3_600_000, `${wake}`);
  });

  test('ones that came from a computer keep no place until TikTok says that it has them', limit, async () => {
    await made();
    rewrite(launchFile, (launch) => ({ ...launch, brought: true, status: 'live', live_since: new Date().toISOString(), checked_at: undefined, ads: { [one]: { ...launch.ads[one], off: undefined, state: 'running' } } }));
    assert.equal((await kit.it.panel()).ads_on, false, 'its file says that they are on');
    unheard();
    await kit.it.status();
    assert.equal((await kit.it.panel()).ads_on, false, 'and TikTok did not answer');
    kit.it.world.clear();
  });

  for (const [network, name, words] of [['x', 'X', 'Answer it.'], ['pinterest', 'Pinterest', 'Answer it.']]) {
    test(`the same on ${name}: another campaign takes the place of one only once its ads are off there`, limit, async () => {
      kit.it.world.person({ id: 'ana', [network]: {} });
      await page('GET', '/api/networks?refresh=1');
      const ask = () => kit.ask({ what: 'add_ad', hook: one, network, text: words });
      const { body } = await kit.yes((await ask()).body.ask);
      assert.equal((await kit.it.until(body.run.id, 80_000)).run.status, 'succeeded');
      const file = join(kit.it.ws, `launch/${network}.json`);
      const record = () => JSON.parse(readFileSync(file, 'utf8'));
      const { id } = record();
      const [ad] = Object.keys(record().ads);
      // Its file is older than what the network has.
      const older = () => rewrite(`launch/${network}.json`, (value) => ({ ...value, brought: true, status: 'paused', checked_at: undefined, ads: { [ad]: { ...value.ads[ad], state: 'paused', off: true, off_at: undefined } } }));
      older();
      const refused = await ask();
      assert.equal(refused.status, 400, refused.text);
      assert.equal(record().id, id);
      assert.equal((await kit.it.panel()).ads_on, true, 'and it is known that they are on');
      assert.equal((await page('POST', '/api/launch/ad/off', { hooks: [ad] })).status, 200);
      const then = await ask();
      assert.equal(then.status, 200, `and then it can: ${then.text}`);
      await page('POST', `/api/asks/${then.body.ask.id}`, { approve: false });

      // It does not say: they stay until somebody says that they looked.
      older();
      kit.it.world.fault({ service: 'upload-post', where: `${network}_ads_read`, kind: 'refuse', times: 40 });
      const unheard = await ask();
      assert.equal(unheard.status, 400);
      assert.match(unheard.body.error, /it is not known whether they are off/);
      assert.equal((await page('POST', '/api/launch/reset', { network })).status, 400);
      const shown = await onLaunch();
      assert.match(shown.words('main'), new RegExp(`${name} did not say whether these ads are off`));
      await shown.press('They are off, put them away');
      await shown.until(() => !existsSync(file), 'the end of them here');
      assert.ok(existsSync(join(kit.it.ws, `launch/${network}-${id}.json`)), 'and they are kept');
    });
  }
});

test('the question before a post is public has its whole text', limit, async () => {
  const end = 'And this is where it ends.';
  await kit.write({ ...kit.raw(), caption: `${'The phone stopped ringing. '.repeat(14)}${end}` }, { task: 'revise-creatives', body: { message: 'A longer text.' }, reply: 'Done.' });
  await kit.finish([one]);
  const asked = await kit.ask({ what: 'publish', launch: { scenes: [one], public_posts: true } });
  assert.ok(lines(asked).find((line) => line.startsWith('Text: ')).endsWith(`${end}”`), asked.body.ask.line);
  await page('POST', `/api/asks/${asked.body.ask.id}`, { approve: false });
  const shown = await onLaunch();
  await shown.press('ClicksWhoever');
  await shown.press('Also a post');
  await shown.press('Publish 1 video…');
  assert.ok(shown.words('main').includes(end), 'and so has the one of the page, with nothing to open');
});

test('it is by the site of the business that a question tells whether an ad leads somewhere else: it says when an agent changed it', limit, async () => {
  const { run } = await kit.toAds(await kit.settings({ mode: 'ad' }));
  assert.equal(run.status, 'succeeded', run.error);
  const was = (await kit.it.state()).workspace.inputs;
  const site = new URL(was.url).hostname;
  const question = async () => (await kit.ask({ what: 'turn_on_all' })).body.ask.line;
  assert.doesNotMatch(await question(), /changed the site/);
  assert.equal((await kit.it.agent('PUT', '/api/workspace/inputs', { ...was, url: 'https://between.example' })).status, 200);
  assert.equal((await kit.it.agent('PUT', '/api/workspace/inputs', { ...was, url: 'https://another.example' })).status, 200);
  assert.ok((await question()).split('\n').includes(`An agent changed the site of this business in the last 7 days: it was ${site}, and now it is another.example.`), await question());
  // Theirs, there is nothing to say of it.
  await page('PUT', '/api/workspace/inputs', { ...was, url: 'https://theirs.example' });
  assert.doesNotMatch(await question(), /changed the site/);
});

test('inside a budget too, an ad waits for their yes while the site on file is one an agent wrote', limit, async () => {
  const { run } = await kit.toAds(await kit.settings({ mode: 'ad' }));
  assert.equal(run.status, 'succeeded', run.error);
  const { workspace, launch } = await kit.it.state();
  const was = workspace.inputs;
  // What the ads of the tests before may have spent today counts too.
  assert.equal((await page('POST', '/api/agency/budget', { total: 900, day: 200, films: 0, show_first: false })).status, 200);
  const agency = (body) => kit.it.agent('POST', '/api/agent/agency', body);
  assert.equal((await agency({ action: 'test', question: 'Does it sell?', change: 'The scene.', expects: 'A sale.', enough: '60 euros', look: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10), ads: Object.keys(launch.launch.ads) })).status, 200);
  const turnOn = async () => (await kit.ask({ what: 'turn_on_all', why: 'To see whether it sells.' })).body;
  assert.equal((await kit.it.agent('PUT', '/api/workspace/inputs', { ...was, url: 'https://another.example' })).status, 200);
  const { ask, ...instead } = await turnOn();
  assert.ok(ask, JSON.stringify(instead));
  assert.deepEqual(ask.inside, { why: 'To see whether it sells.', away: true });
  assert.match(ask.line, /An agent changed the site of this business in the last 7 days/);
  assert.equal((await kit.it.state()).launch.launch.live_since, null, 'nothing is on');
  // Once the page has theirs again, it is inside what they said yes to.
  await page('PUT', '/api/workspace/inputs', { ...was, url: new URL(launch.launch.settings.landing_url).origin });
  assert.match((await turnOn()).text ?? '', /^The ads are on/);
  assert.equal((await page('POST', '/api/agency/stop', {})).status, 200);
});

test('a film that fal still has comes to the computer before its business goes to the web, or the business stays', { timeout: 110_000 }, async (t) => {
  // They load modules of the server: after the kits, which say first where its services are.
  const { film, holds, onTheirComputer } = await import('./fixtures/web-bring/computer.mjs');
  const { put } = await import('./fixtures/web-helper/business.mjs');
  const scratch = mkdtempSync(join(tmpdir(), 'oas-'));
  const ending = [() => rmSync(scratch, { recursive: true, force: true })];
  t.after(async () => {
    for (const end of ending.reverse()) await end();
  });
  let there = false;
  const fal = http.createServer((req, res) => (there && req.url === '/files/lunch.mp4' ? res.writeHead(200, { 'content-type': 'video/mp4' }).end(film(9)) : res.writeHead(503).end()));
  await new Promise((done) => fal.listen(0, '127.0.0.1', done));
  ending.push(() => fal.close());
  const at = `http://127.0.0.1:${fal.address().port}`;
  const world = await startServices({ folder: join(scratch, 'services') });
  ending.push(() => world.close());
  const server = await openServer(world, { data: join(scratch, 'web'), home: join(scratch, 'home') });
  ending.push(() => server.stop());
  const ana = await visitor(server.url).signIn('ana');
  const agent = await signInAgent(server.url, ana);
  const ask = async () => JSON.parse(/\{"ticket":"[^"]+"\}/.exec(await agent.call('work', { what: 'bring_business' }))[0]).ticket;
  const bring = async (name, args = {}) => {
    const theirs = await onTheirComputer(join(scratch, name), { others: 0, id: name, site: `https://${name}.example/` });
    const take = 'creative/assets/take-0123456789abcdef0123';
    put(theirs.root, `${take}.json`, { hook: 'late-lunch', made_at: '2026-12-20T10:00:00.000Z', endpoint: 'made-up', seconds: 6, usd: 0.96, url: `${at}/files/lunch.mp4` });
    const helper = await openHelper({ url: server.url, folder: join(scratch, `${name}-ads`), home: join(scratch, 'home'), env: { OPENADSTUDIO_HOME: theirs.home, OPENADSTUDIO_FAL_MCP: `${at}/mcp` } });
    ending.push(() => helper.close());
    return { ...theirs, take, web: join(server.folderOf('ana'), 'workspaces', `${name}-example`), begin: (ticket, more = {}) => helper.call('begin', { ticket, ...args, ...more }) };
  };

  const first = await bring('slotly');
  const had = holds(first.root);
  const ticket = await ask();
  const refused = await first.begin(ticket);
  assert.ok(refused.failed, refused.text);
  assert.match(refused.text, /^“Slotly” was not brought, and nothing of it has left this computer\. A film of it is paid for and still at fal.*“late-lunch” \(it answered 503\).*"without_films": true/);
  assert.ok(!existsSync(first.web));
  assert.deepEqual(holds(first.root), had);
  // The same work goes on once fal gives it.
  there = true;
  const came = await first.begin(ticket);
  assert.equal(came.failed, false, came.text);
  assert.doesNotMatch(came.text, /Not brought/);
  assert.deepEqual(readFileSync(join(first.web, `${first.take}.mp4`)), film(9));

  // And without it when they say so.
  there = false;
  const second = await bring('canoe');
  const without = await second.begin(await ask(), { without_films: true });
  assert.equal(without.failed, false, without.text);
  assert.match(without.text, /The film of “late-lunch” is paid for and never got to that computer/);
  assert.ok(readdirSync(second.web).includes('inputs.json'));
});
