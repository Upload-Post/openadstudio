// What the ads look for and are told by when what counts is another thing (server/launch.mjs, server/results.mjs): a
// business of signups that changes to sales while its ads run, TikTok's report refused, and a pixel that never heard one.
// The panel is the real one, in this process, asked as an agent does; Upload-Post and TikTok are scripts/fake-services.mjs.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { BOOKINGS, businessOf, freePort, programsIn } from './fixtures/conversions/shop.mjs';

const dir = mkdtempSync(join(tmpdir(), 'openads-conversions-ads-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
for (const name of ['FAL_KEY', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_HELPER']) delete process.env[name];
Object.assign(process.env, { UPLOAD_POST_API_KEY: 'up-key-ana', OPENADSTUDIO_BRAND: 'off', PATH: `${programsIn(dir)}:${process.env.PATH}` });
const inside = globalThis.fetch;
globalThis.fetch = (to, options) => {
  if (new URL(to instanceof Request ? to.url : to).hostname !== '127.0.0.1') throw new Error(`Went out: ${to}`);
  return inside(to, options);
};

const { startServices } = await import('../scripts/fake-services.mjs');
const world = await startServices({ folder: join(dir, 'services') });
Object.assign(process.env, world.env);
const { startServer } = await import('../server/index.mjs');
const { askPanel } = await import('../server/instance.mjs');
const { answerOf, toolbox } = await import('../server/mcp.mjs');
const launches = await import('../server/launch.mjs');
const { decisionOf, resultsState } = await import('../server/results.mjs');
const { readConversion, setConversion } = await import('../server/counting.mjs');
const { KINDS, mostFor } = await import('../server/conversions.mjs');
const { withUploadPost } = await import('../server/uploadpost.mjs');

const app = await startServer({ port: await freePort() });
after(async () => {
  app.server.closeAllConnections();
  app.close();
  await world.close();
  rmSync(dir, { recursive: true, force: true });
});

/** An agent in a terminal, with somebody there who types the number of every question. */
const box = toolbox({
  ask: async (method, path, body, { signal, headers } = {}) => answerOf(await askPanel(app, method, path, body, { signal, headers })),
  client: { name: 'Codex', asks: true, elicit: async ({ message }) => ({ action: 'accept', content: { amount: Number(/type ([\d.]+) to approve/.exec(message)[1]) } }) },
});
const use = async (name, args = {}) => {
  const { content, isError } = await box.use(name, args);
  return { text: content[0].text, failed: isError === true };
};
const tell = async (name, args) => {
  const { text, failed } = await use(name, args);
  assert.equal(failed, false, text);
  return text;
};
/** The same, until what it began is over. */
async function done(name, args) {
  let said = await tell(name, args);
  for (let run = /Call: wait (\{"run":"[^"]+"\})/.exec(said); run && !/ is done\./.test(said); ) said = await tell('wait', JSON.parse(run[1]));
  return said;
}
const page = async (method, path, body) => (await askPanel(app, method, path, body)).body;

const folder = join(process.env.OPENADSTUDIO_HOME, 'workspaces', 'default');
const onDisk = (path) => JSON.parse(readFileSync(join(folder, path), 'utf8'));
const theirs = () => world.state().people.ana.tiktok;
/** The ad group and the ad of one of ours, as TikTok has them. */
function atTikTok(hook) {
  const ad = theirs().ads.find((one) => [one.smart_plus_ad_id, one.ad_id].includes(onDisk('launch/launch.json').ads[hook].id));
  return { ad, group: theirs().adgroups.find((one) => one.adgroup_id === ad.adgroup_id) };
}
/** Another business in the place of the one before, with its pixel as it is said. */
async function afresh(pixel) {
  for (const name of ['workspaces', 'runs']) rmSync(join(process.env.OPENADSTUDIO_HOME, name), { recursive: true, force: true });
  world.person({ id: 'ana', pixel });
  world.clear();
  await businessOf(process.env.OPENADSTUDIO_HOME, BOOKINGS);
  await launches.launchOptions({ refresh: true });
}
const lineOf = (said, hook) => said.split('\n').find((one) => one.startsWith(`- ${hook} `));

test('a business that never said what counts launches for signups as it always did, and nothing is written of it', async () => {
  await afresh(true);
  // Its pixel counts signups already: nobody asks it anything.
  assert.match(await tell('status'), /^NEXT: .*prepare the ads on TikTok\. They are made paused: nothing is spent\. Call: launch$/m);
  const said = await done('launch', { scenes: ['quiet-phone'] });
  assert.match(said, /is done\./);
  const { group } = atTikTok('quiet-phone');
  assert.equal(group.optimization_event, 'ON_WEB_REGISTER');
  assert.equal(theirs().buttons.at(-1)[0], 'Sign up');
  assert.match(group.adgroup_name, /· signups ·/);
  // The people who signed up already are left out.
  assert.deepEqual(group.targeting_spec.excluded_audience_ids.length, 1);
  assert.equal('counts' in onDisk('launch/launch.json'), false);

  await tell('turn_on', {});
  world.pass(60);
  const status = await tell('status');
  assert.match(lineOf(status, 'quiet-phone'), /\d+ signups? at €/);
  assert.doesNotMatch(status, /What counts|worth/);
  const results = onDisk('results/latest.json');
  assert.deepEqual(['counts' in results, 'value' in results.totals, 'value' in results.rows[0]], [false, false, false]);
  assert.equal(results.rows[0].signups, atTikTok('quiet-phone').ad.brought.count);
  assert.deepEqual(['conversion.json', 'results/values.json'].filter((name) => existsSync(join(folder, name))), []);
  assert.equal(world.calls({ what: 'api_get' }).length, 0, 'TikTok is asked nothing it was not asked before');
});

test('from now on it wants sales: the ads that run go on being told by their signups, and so does one put beside them', async () => {
  assert.match(await tell('conversion', { action: 'set', kind: 'signup', most: 12 }), /^Written down: a signup counts/);
  const before = onDisk('results/latest.json');
  assert.match(await tell('conversion', { action: 'set', kind: 'purchase', most: 40 }), /^Written down: a sale counts, when a payment goes through, and they would pay 40 for one at most/);
  // 40 for a sale says nothing of what a signup may cost.
  assert.deepEqual([mostFor(readConversion(), KINDS.purchase), mostFor(readConversion(), KINDS.signup)], [40, 12]);

  let status = await tell('status');
  assert.match(status, /^What counts: a sale, .* They would pay €40 for one at most\. The ads there are count signups, as they were made$/m);
  assert.match(lineOf(status, 'quiet-phone'), /\d+ signups? at €/);
  assert.deepEqual(resultsState().results.rows, before.rows);
  const { launch } = await page('GET', '/api/state');
  assert.deepEqual([launch.counts.kind, launch.launch.counts], ['signup', undefined]);

  // A video made since goes beside them: it is told apart from them by the same thing.
  writeFileSync(join(folder, 'creative/out/garage.json'), JSON.stringify({ ...onDisk('creative/out/garage.json'), made_at: new Date().toISOString() }));
  assert.match(await done('add_ad', { scene: 'garage' }), /is done\./);
  const { group } = atTikTok('garage');
  assert.equal(group.optimization_event, 'ON_WEB_REGISTER');
  assert.match(group.adgroup_name, /· signups ·/);
  world.pass(48);
  await page('POST', '/api/results/read');
  status = await tell('status');
  assert.match(lineOf(status, 'garage'), /\d+ signups?/);
  const { brought } = atTikTok('garage').ad;
  assert.equal(brought.event, 'CompleteRegistration');
  assert.equal(onDisk('results/latest.json').rows.find((row) => row.hook === 'garage').signups, brought.count);
});

test('its next campaign looks for sales, once TikTok hears them, and the one before is put away', async () => {
  await tell('turn_off', { ads: ['quiet-phone', 'garage'] });
  const campaigns = theirs().campaigns.length;
  // TikTok never heard one. That is said before anybody is asked for a yes, with what to do about it.
  const no = await use('launch', { goal: 'results' });
  assert.equal(no.failed, true);
  assert.match(no.text, /^TikTok has not heard a sale from their site yet, so it cannot look for sales\. Call: conversion \{"action":"see"\}\. .*launch \{"goal":"clicks"\}$/);
  assert.equal(theirs().campaigns.length, campaigns);

  world.pixel({ id: 'ana', event: 'Purchase', value: 49.9, currency: 'EUR' });
  assert.match(await tell('conversion', { action: 'check' }), /^TikTok hears each sale: \d+ from the page in 30 days/);
  // Turned on again the best of them would go on looking for signups: a new one is offered, with that video.
  const { best } = resultsState().decision;
  assert.match(await tell('status'), new RegExp(`^NEXT: .* is the best ad, at €[\\d.]+ a signup, and it is off\\. Its campaign only looks for signups, and they want sales now\\. .*nothing is spent\\. Call: launch \\{"scenes":\\["${best}"\\],"goal":"results"\\}$`, 'm'));
  const old = onDisk('launch/launch.json').id;
  assert.match(await done('launch', { goal: 'results' }), /is done\./);
  const made = onDisk('launch/launch.json');
  assert.notEqual(made.id, old);
  assert.equal(made.counts, 'purchase');
  assert.equal(JSON.parse(readFileSync(join(folder, 'launch', 'history', `${old}.json`), 'utf8')).counts, undefined);
  const { group } = atTikTok('quiet-phone');
  assert.equal(group.optimization_event, 'SHOPPING');
  assert.match(group.adgroup_name, /· sales ·/);
  // Who signed up is just who may buy now: they are not left out any more.
  assert.deepEqual(group.targeting_spec.excluded_audience_ids ?? [], []);
  assert.equal(theirs().buttons.at(-1)[0], 'Shop now', 'the buttons are the ones of a sale');

  await tell('turn_on', {});
  world.pass(80);
  const status = await tell('status');
  assert.doesNotMatch(status, /The ads there are count/);
  for (const hook of ['quiet-phone', 'garage']) {
    const { brought } = atTikTok(hook).ad;
    assert.match(lineOf(status, hook), new RegExp(`${brought.count} sales? .*worth €`));
  }
});

test('the best ad costs more than they would pay for a sale: it is said, and whether it stays on is theirs to say', async () => {
  assert.match(await tell('status'), /^NEXT: The ads run and nothing has to change today\. /m);
  const { best, each } = resultsState().decision;
  await tell('conversion', { action: 'set', most: Math.round(each * 50) / 100 });
  const status = await tell('status');
  assert.match(status, /^NEXT: The ads run, and the best one costs €[\d.]+ a sale, more than the €[\d.]+ they would pay\. Tell the owner, who says whether it stays on\. /m);
  assert.match(lineOf(status, best), / · the best one, and dearer than the €[\d.]+ they would pay for one · KEEP$/);
  await tell('conversion', { action: 'set', most: 40 });
  assert.match(await tell('status'), /^NEXT: The ads run and nothing has to change today\. /m);
});

test('the people who bought are an audience of their own, asked for by TikTok’s name for them, and left out from then on', async () => {
  const pixel = theirs().pixels[0].id;
  const audience = await launches.createAudience({ kind: 'signups', pixel_id: pixel });
  assert.match(audience.name, /^Bought · /);
  assert.equal(audience.made, true);
  // Asked again it is the same one, and a wrong name of what they did is refused by TikTok, not taken for nobody.
  assert.equal((await launches.createAudience({ kind: 'signups', pixel_id: pixel })).made, false);
  await assert.rejects(withUploadPost((up) => up.createEventAudience(null, { name: 'x', pixel, event: 'Purchase' })), /'value' is invalid/);
});

test('TikTok’s report refused: how many each ad brought is still known, what they were worth stays as it was, and nothing is lost', async () => {
  const read = async () => {
    await page('POST', '/api/results/read');
    return onDisk('results/latest.json').rows.map(({ signups, signups_tiktok: counted, value }) => [signups, counted, value]);
  };
  const before = await read();
  const known = ['quiet-phone', 'garage'].map((hook) => atTikTok(hook).ad.brought);
  assert.deepEqual(before, known.map(({ count, value }) => [count, count, value]));

  world.fault({ service: 'upload-post', where: 'api_get', kind: 'refuse', status: 403, code: 'tiktok_ads_permission_denied', message: 'The ad account does not grant you this' });
  world.pass(48);
  const now = ['quiet-phone', 'garage'].map((hook) => atTikTok(hook).ad.brought);
  assert.ok(now.some(({ count }, index) => count > known[index].count), 'more was sold since');
  const refused = await read();
  assert.deepEqual(refused, now.map(({ count }, index) => [count, count, known[index].value]), 'TikTok says how many each ad brought of what it looks for, never what they were worth');

  // Not even the plain numbers: what was read stays, and it says so.
  world.fault({ service: 'upload-post', where: 'insights', kind: 'refuse', status: 429, code: 'rate_limited', message: 'Too many calls' });
  assert.match((await askPanel(app, 'POST', '/api/results/read', {})).body.error, /\w/);
  assert.deepEqual(onDisk('results/latest.json').rows.map(({ signups }) => signups), refused.map(([signups]) => signups));

  world.clear();
  assert.deepEqual(await read(), now.map(({ count, value }) => [count, count, value]));
});

test('a pixel that never heard one: nothing is uploaded or made, whoever asks, and clicks are looked for meanwhile', async () => {
  await afresh(false);
  // Before anybody says what counts, it is asked: this pixel counts nothing.
  assert.match(await tell('status'), /Call: conversion \{"action":"set","kind":"signup"\}$/m);
  await tell('conversion', { action: 'set', kind: 'lead' });
  const options = await launches.launchOptions({ refresh: true });
  assert.deepEqual(options.pixels.map((pixel) => pixel.heard), [false]);
  assert.match((await use('launch', { goal: 'results' })).text, /^TikTok has not heard a lead from their site yet/);

  // From the page, where the panel asks nobody, the launch stops by itself before it has made anything.
  const { library, campaigns } = theirs();
  const settings = { mode: 'ad', profile: 'slotly', goal: 'signups', pixel_id: options.pixels[0].id, countries: ['US'], daily_budget: 20, days: 3 };
  await assert.rejects(launches.prepare({ settings }), /^Error: TikTok has not heard a lead from your site yet, so it cannot look for leads\. The code goes on the site first\. Until then, launch for clicks\. Nothing was uploaded or created\.$/);
  assert.deepEqual([theirs().library.length, theirs().campaigns.length], [library.length, campaigns.length]);
  // Its agent is not told to try again, but what is missing.
  assert.match(await tell('status'), /^NEXT: They want leads\. See whether TikTok hears them from their site already\. Free\. Call: conversion \{"action":"check"\}$/m);
  assert.match(await tell('conversion', { action: 'check' }), /^TikTok has not heard a lead yet\. It has not heard from the site at all lately: the pixel may not be on it yet\. Call: conversion \{"action":"see"\}/);
  assert.match(await tell('status'), /^NEXT: TikTok hears no lead from their site.*Call: conversion \{"action":"see"\}$/m);

  // For clicks it goes ahead. The ads carry the pixel all the same, and what they bring is counted from the day it hears.
  assert.match(await done('launch', { goal: 'clicks' }), /is done\./);
  const made = onDisk('launch/launch.json');
  assert.deepEqual([made.settings.goal, made.counts], [undefined, 'lead'], 'clicks is what a launch looks for when it says nothing');
  const { ad, group } = atTikTok('quiet-phone');
  assert.deepEqual([ad.tracking_pixel_id, 'optimization_event' in group], [options.pixels[0].id, false]);
  await tell('turn_on', {});
  world.pass(60);
  // TikTok's report says none, and that is no count: nobody tells it. No ad is called bad for it, whatever it spent.
  const deaf = await tell('status');
  assert.match(lineOf(deaf, 'quiet-phone'), /leads not counted/);
  assert.doesNotMatch(deaf, /TURN OFF|0 leads/);
  assert.match(deaf, /^NEXT: TikTok hears no lead from their site, so nobody counts the leads of these ads and none can be called good or bad\. .*The ads go on meanwhile\. Call: conversion \{"action":"see"\}$/m);
  assert.match(deaf, /Nobody counts the leads of these ads.*signups \{"ad"/);
  world.pixel({ id: 'ana', event: 'Lead' });
  await page('POST', '/api/results/read');
  const status = await tell('status');
  assert.match(lineOf(status, 'quiet-phone'), /[1-9]\d* leads? at €/);
  assert.doesNotMatch(status, /not counted|NEXT: TikTok hears no/);
  assert.doesNotMatch(status, /worth/, 'a lead has no price');
  // And what the owner counted is refused a price too.
  assert.match((await use('conversion', { action: 'count', ad: 'garage', count: 3, value: 90 })).text, /these ads count leads\. Leave the value out/);
  assert.match(await tell('conversion', { action: 'count', ad: 'garage', count: 3 }), /^Written down: 3 from garage\./);
});

test('what one may cost is what the owner said, at once, also for the ads that run', () => {
  const ad = { id: '1', state: 'running', daily_budget: 20, days: 5, ends_at: new Date(Date.now() + 3 * 86_400_000).toISOString() };
  const launch = (counts) => ({ id: 'l', status: 'live', live_since: new Date(Date.now() - 4 * 86_400_000).toISOString(), settings: { goal: 'signups', hooks: ['one'], daily_budget: 20, days: 5 }, account: { currency: 'EUR' }, adgroup: { ends_at: ad.ends_at }, ads: { one: ad }, ...(counts ? { counts } : {}) });
  const results = { launch_id: 'l', currency: 'EUR', rows: [{ hook: 'one', label: 'One', spend: 50, signups: 0 }] };
  rmSync(join(folder, 'conversion.json'), { force: true });
  const call = (counts) => decisionOf(launch(counts), results).rows.one;
  assert.equal(call().say, 'off', 'three times 10 are spent');
  assert.equal(call('purchase').say, 'off');
  setConversion({ kind: 'purchase', most: 25 });
  assert.deepEqual([call('purchase').say, call('purchase').until, call().say], ['wait', 75, 'off'], 'and only of what it was said for');
  setConversion({ most: 15 });
  assert.equal(call('purchase').say, 'off');
  assert.deepEqual([readConversion().kind, readConversion().most], ['purchase', 15]);
});

test('for a best ad that costs more than they would pay no more money is proposed, and it is said', () => {
  const soon = new Date(Date.now() + 20 * 3_600_000).toISOString();
  const ad = { id: '1', state: 'running', daily_budget: 20, days: 5, ends_at: soon };
  const launch = { id: 'l', status: 'live', live_since: new Date(Date.now() - 4 * 86_400_000).toISOString(), counts: 'purchase', settings: { goal: 'signups', hooks: ['one'], daily_budget: 20, days: 5 }, account: { currency: 'EUR' }, adgroup: { ends_at: soon }, ads: { one: ad } };
  const results = { launch_id: 'l', currency: 'EUR', rows: [{ hook: 'one', label: 'One', spend: 60, signups: 2 }] };
  const call = () => decisionOf(launch, results);
  rmSync(join(folder, 'conversion.json'), { force: true });
  // Nobody said anything: as it always was.
  assert.deepEqual([call().best, call().more, 'dear' in call()], ['one', 'one', false]);
  setConversion({ kind: 'purchase', most: 30 });
  assert.deepEqual([call().more, 'dear' in call()], ['one', false], 'just what they would pay');
  setConversion({ most: 25 });
  assert.deepEqual([call().best, call().rows.one.say, call().more, call().dear], ['one', 'keep', null, 25]);
  // What a signup may cost says nothing of these.
  setConversion({ kind: 'signup', most: 5 });
  assert.equal(call().dear, 25);
});

test('any other ad to keep that costs more than they would pay says so too: the best one alone is not enough', () => {
  const soon = new Date(Date.now() + 20 * 3_600_000).toISOString();
  const ad = (id) => ({ id, state: 'running', daily_budget: 20, days: 5, ends_at: soon });
  const launch = { id: 'l', status: 'live', live_since: new Date(Date.now() - 4 * 86_400_000).toISOString(), counts: 'purchase', settings: { goal: 'signups', hooks: ['one', 'two'], daily_budget: 20, days: 5 }, account: { currency: 'EUR' }, adgroup: { ends_at: soon }, ads: { one: ad('1'), two: ad('2') } };
  const results = { launch_id: 'l', currency: 'EUR', rows: [{ hook: 'one', label: 'One', spend: 60, signups: 3 }, { hook: 'two', label: 'Two', spend: 87, signups: 3 }] };
  const call = () => decisionOf(launch, results);
  setConversion({ kind: 'purchase', most: 25 });
  assert.deepEqual([call().best, call().more, 'dear' in call()], ['one', 'one', false], 'the best one costs 20');
  assert.deepEqual([call().rows.two.say, call().rows.two.dear, 'dear' in call().rows.one], ['keep', 25, false], 'the other costs 29');
  setConversion({ most: 29 });
  assert.equal('dear' in call().rows.two, false, 'just what they would pay');
});

test('the best ad of before goes again by its id, though its scene is in no plan: with its words, its page and whoever never saw it', async () => {
  await afresh(true);
  assert.match(await done('launch', { scenes: ['quiet-phone'], ad_text: 'Its own words.', landing_url: `${BOOKINGS.url}calls/` }), /is done\./);
  const first = atTikTok('quiet-phone');
  await tell('turn_on', {});
  world.pass(60);
  await tell('status');
  await page('POST', '/api/results/read');
  await tell('turn_off', { ads: ['quiet-phone'] });
  // Its scene leaves the plan, with the video that was made of it.
  const plan = onDisk('creative/plan.json');
  writeFileSync(join(folder, 'creative/plan.json'), JSON.stringify({ ...plan, hooks: plan.hooks.filter((hook) => hook.id !== 'quiet-phone') }));
  for (const name of readdirSync(join(folder, 'creative/out'))) if (name.startsWith('quiet-phone')) rmSync(join(folder, 'creative/out', name));

  assert.match((await use('launch', { scenes: ['nobody'] })).text, /^“?nobody”? is not a finished video of the scenes as they are now\. There is: garage\. These ran before and can run again: quiet-phone\.$/);
  await tell('conversion', { action: 'set', kind: 'purchase', most: 40 });
  world.pixel({ id: 'ana', event: 'Purchase', value: 49.9, currency: 'EUR' });
  await tell('conversion', { action: 'check' });
  assert.match(await tell('status'), /^NEXT: .*Its campaign only looks for signups, and they want sales now\. .*Call: launch \{"scenes":\["quiet-phone"\],"goal":"results"\}$/m);

  const had = theirs().library.length;
  assert.match(await done('launch', { scenes: ['quiet-phone'], goal: 'results', daily_budget: 40, days: 7 }), /is done\./);
  const made = onDisk('launch/launch.json');
  const { ad, group } = atTikTok('quiet-phone');
  assert.notEqual(ad.campaign_id, first.ad.campaign_id);
  assert.deepEqual([made.settings.ad_text, made.settings.landing_url, made.settings.hooks, made.again, made.counts], ['Its own words.', `${BOOKINGS.url}calls/`, ['quiet-phone'], ['quiet-phone'], 'purchase']);
  assert.deepEqual([group.optimization_event, group.budget], ['SHOPPING', 40]);
  assert.deepEqual(group.targeting_spec.excluded_audience_ids, first.group.targeting_spec.excluded_audience_ids, 'who had signed up is still not shown it');
  assert.equal(theirs().library.length, had, 'nothing is uploaded again');
  assert.equal(ad.operation_status, 'DISABLE');
  assert.match(await tell('status'), /^NEXT: .*turn it on, up to €280\./m);
});

test('with no video of the plan made, an ad that goes again is finished and turned on before the next one is made', async () => {
  await tell('turn_off', { ads: ['quiet-phone'] }).catch(() => {});
  launches.startOver();
  const plan = onDisk('creative/plan.json');
  for (const name of readdirSync(join(folder, 'creative/out'))) if (/^[a-z-]+\.(mp4|json|jpg)$/.test(name)) rmSync(join(folder, 'creative/out', name));
  assert.deepEqual((await launches.launchState()).videos, []);
  assert.match((await use('launch')).text, /^There is no finished video of the scenes as they are now\. Make one first\.$/);

  world.fault({ service: 'upload-post', where: 'smart_plus_create_ad', kind: 'refuse', status: 400, code: 'tiktok_ads_error', message: 'Not today' });
  const began = await tell('launch', { scenes: ['quiet-phone'], goal: 'results', daily_budget: 40, days: 7, ad_text: 'Its own words.' });
  await use('wait', JSON.parse(/Call: wait (\{"run":"[^"]+"\})/.exec(began)[1]));
  const stopped = onDisk('launch/launch.json');
  assert.deepEqual([stopped.status, stopped.again, Object.keys(stopped.ads)], ['failed', ['quiet-phone'], []]);
  assert.equal(plan.hooks.some((hook) => hook.id === 'quiet-phone'), false);
  world.clear();

  // It goes on with that ad, and nothing of the plan takes its place.
  assert.match(await tell('status'), /^NEXT: The launch stopped halfway.*Call: launch$/m);
  assert.match(await done('launch'), /is done\./);
  const made = onDisk('launch/launch.json');
  assert.deepEqual([made.id, made.campaign.id, made.settings.hooks, made.settings.ad_text, made.status], [stopped.id, stopped.campaign.id, ['quiet-phone'], 'Its own words.', 'paused']);
  assert.match(await tell('status'), /^NEXT: 1 ad is ready on TikTok and paused\. .*up to €280\..*Call: turn_on$/m);
  await tell('turn_on', {});
  world.pass(1);
  // Once it runs the next one is written or filmed meanwhile, as ever.
  assert.doesNotMatch(await tell('status'), /^NEXT: .*stopped halfway/m);
});

test('the best ad that the plan still has goes into the new campaign without whoever it was never shown to', async () => {
  await afresh(true);
  assert.match(await done('launch', { scenes: ['quiet-phone'] }), /is done\./);
  const left = atTikTok('quiet-phone').group.targeting_spec.excluded_audience_ids;
  assert.equal(left.length, 1);
  await tell('turn_on', {});
  world.pass(60);
  await page('POST', '/api/results/read');
  await tell('turn_off', { ads: ['quiet-phone'] });
  await tell('conversion', { action: 'set', kind: 'purchase', most: 40 });
  world.pixel({ id: 'ana', event: 'Purchase', value: 49.9, currency: 'EUR' });
  await tell('conversion', { action: 'check' });
  assert.match(await tell('status'), /Call: launch \{"scenes":\["quiet-phone"\],"goal":"results"\}$/m);
  assert.match(await done('launch', { scenes: ['quiet-phone'], goal: 'results' }), /is done\./);
  const { group } = atTikTok('quiet-phone');
  assert.deepEqual([group.optimization_event, group.targeting_spec.excluded_audience_ids], ['SHOPPING', left]);
  assert.equal(onDisk('launch/launch.json').again, undefined, 'it is a video of the plan');
});
