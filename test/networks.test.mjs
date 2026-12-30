// Ads on X and Pinterest (elsewhere.mjs), against stand-ins that answer as the owner's own ad accounts did: what a yes
// covers, what is left when something stops halfway, and that nothing that may be spending is ever said to be off.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-networks-test-'));
process.env.OPENADSTUDIO_HOME = dir;
process.env.OPENADSTUDIO_FFMPEG = join(dir, 'no-ffmpeg');
process.env.OPENADSTUDIO_FFPROBE = join(dir, 'no-ffprobe');
process.env.OPENADSTUDIO_BRAND = 'off';
process.env.OPENADSTUDIO_PACE = '0';
process.env.UPLOAD_POST_API_KEY = 'up-key-ana';
delete process.env.FAL_KEY;
const { startServices } = await import('../scripts/fake-services.mjs');
const world = await startServices({ folder: join(dir, 'services') });
Object.assign(process.env, world.env);

const { readJson, updateSettings, writeJson } = await import('../server/config.mjs');
const studio = await import('../server/studio.mjs');
const there = await import('../server/elsewhere.mjs');
const { launchState } = await import('../server/launch.mjs');
const { workspaceDir } = await import('../server/workspace.mjs');
after(async () => {
  await world.close();
  rmSync(dir, { recursive: true, force: true });
});

const out = (...name) => join(studio.creativeDir(), 'out', ...name);
const GARAGE = {
  id: 'garage', name: 'The garage', idea: 'Nobody calls the garage any more.', seconds: 6,
  people: [{ id: 'ana', name: 'Ana', who: 'Woman aged 34, short dark hair.', voice: 'a warm alto' }], place: 'A garage at night.', light: 'One lamp.',
  lines: [{ who: 'ana', say: 'Who is minding the shop?', from: 0, to: 1.7, how: 'pleased' }], action: [{ from: 4.4, to: 6, what: 'She smiles.' }],
  stage: { set: { kind: 'room', wall: '#DCD3C4', floor: '#6B5646', size: [4, 2.8, 4] }, people: [{ id: 'ana', at: [0, 0, 0], turn: 0, pose: 'stand', skin: '#DDAE86', hair: 'short', top: '#2F6B4A', bottom: '#222222' }], camera: [{ from: 0, on: 'ana', size: 'medium' }] },
  end: { title: 'Fewer calls.', button: 'Start free', url: 'slotly.example' },
};
const HARBOUR = { ...GARAGE, id: 'harbour', name: 'The harbour' };
function film(...scenes) {
  writeJson(join(studio.creativeDir(), 'plan.json'), { kind: 'acted', version: 3, test: { pattern_id: null, statement: 'A phone that never rings', metric: 'Signups' }, concept: 'A phone.', language: 'en', caption: 'Your clients book while you have dinner. #booking', call_to_action: 'SIGN_UP', landing_url: 'https://slotly.example/start', hooks: scenes });
  const { plan } = studio.readPlan();
  mkdirSync(out(), { recursive: true });
  for (const [index, hook] of plan.hooks.entries()) {
    writeFileSync(out(`${hook.id}.mp4`), Buffer.alloc(4096, 7 + index));
    writeFileSync(out(`${hook.id}.jpg`), Buffer.alloc(2048, 7));
    writeJson(out(`${hook.id}.json`), { kind: 'acted', hook: hook.id, say: hook.say, show: hook.show, seconds: 6, bytes: 4096, plan_hash: studio.planHash(plan), version_hash: studio.versionHash(plan, hook.id), made_at: new Date().toISOString() });
  }
}
/** Where it is about noon now: an ad put when little is left of the account's day begins on the next one (elsewhere.mjs LEAD_MS). */
const NOON = ((hour) => `Etc/GMT${hour > 12 ? `+${hour - 12}` : `-${12 - hour}`}`)(new Date().getUTCHours());
const him = () => world.person({ id: 'ana', x: { timezone: NOON }, pinterest: { timezone: NOON } });
/** The made-up accounts, as they are inside: `x` and `pinterest` of ana. */
let ana;
before(() => {
  him();
  ana = world.who('ana');
});
beforeEach(() => {
  rmSync(workspaceDir(), { recursive: true, force: true });
  mkdirSync(workspaceDir(), { recursive: true });
  updateSettings({ upload_post: {} });
  delete ana.x;
  delete ana.pinterest;
  world.clear();
  him();
  writeJson(join(workspaceDir(), 'inputs.json'), { url: 'https://slotly.example', market: 'United States', language: 'en' });
  film(GARAGE, HARBOUR);
});

const NETS = {
  x: { on: () => [...ana.x.campaigns.values()].filter((one) => one.entity_status === 'ACTIVE' && [...ana.x.lines.values()].some((line) => line.campaign_id === one.id && line.entity_status === 'ACTIVE')).length, made: () => [ana.x.campaigns.size, ana.x.lines.size, ana.x.cards.size, ana.x.posts.size - 1, ana.x.promoted.size], id: 'x_garage', first: 'create_campaign', last: 'promote_posts' },
  pinterest: { on: () => [...ana.pinterest.campaigns.values()].filter((one) => one.status === 'ACTIVE').length, made: () => [ana.pinterest.campaigns.size, ana.pinterest.groups.size, ana.pinterest.toMake.size, ana.pinterest.ads.size], id: 'pin_garage', first: 'create_campaign', last: 'create_ad' },
};
const offerOf = async (network, more = {}) => {
  await there.optionsThere(network, { refresh: true });
  return there.offerThere({ network, scene: 'garage', ...more });
};
const yesTo = (offer, given = {}) => ({ network: offer.network, hook: offer.scene, days: offer.days, daily: offer.daily, given, approved: offer.amount, seal: offer.seal });
const put = async (network, more = {}) => there.putThere(yesTo(await offerOf(network, more), more.given));
const stateOf = async () => there.networksState({ launch: await launchState() });

for (const network of ['x', 'pinterest']) {
  const net = NETS[network];
  test(`${network}: a yes makes one ad, with what was read in it, and turns it on`, async () => {
    const offer = await offerOf(network);
    assert.deepEqual([offer.daily, offer.days, offer.amount, offer.currency], [10, 3, 30, 'EUR']);
    assert.deepEqual([offer.text, offer.title, offer.page, offer.countries], ['Your clients book while you have dinner.', 'Fewer calls.', 'https://slotly.example/start', ['US']]);
    const record = await there.putThere(yesTo(offer));
    assert.equal(net.on(), 1);
    assert.deepEqual(new Set(net.made()), new Set([1]));
    const ad = record.ads[net.id];
    assert.equal(ad.state, 'running');
    assert.equal(ad.off, undefined);
    assert.equal(Date.parse(ad.ends_at), Date.parse(offer.ends_at));
    assert.equal(record.adding[net.id], undefined);
    const state = (await stateOf())[network];
    assert.equal(state.ads[net.id].standing, 'running');
    assert.equal(state.ads[net.id].ahead, 30);
    assert.equal(state.ads[net.id].more.amount, 30);
    assert.deepEqual(state.waiting, [`${net.id.split('_')[0]}_harbour`]);
    assert.ok(there.filmThere(net.id, 'mp4'), 'a copy of its own');
  });

  test(`${network}: nothing is done for a yes to something else`, async () => {
    const offer = await offerOf(network);
    const refuse = (yes, words) => assert.rejects(there.putThere({ ...yesTo(offer), ...yes }), words);
    await refuse({ approved: 20 }, /amount changed/);
    await refuse({ days: 4 }, /amount changed/);
    await refuse({ seal: 'x' }, /Something changed since you were asked/);
    await refuse({ given: { text: 'Another text.' } }, /Something changed/);
    writeFileSync(out('garage.mp4'), Buffer.alloc(5000, 9));
    writeJson(out('garage.json'), { ...readJson(out('garage.json')), bytes: 5000 });
    await refuse({}, /Something changed|not a finished video/);
    assert.equal(net.made()[0], 0);
  });

  test(`${network}: an answer that is lost, at any step, never makes two nor leaves one on`, async () => {
    const steps = network === 'x' ? ['create_campaign', 'create_line_item', 'add_targeting', 'create_card', 'create_post', 'promote_posts'] : ['create_campaign', 'create_ad_group', 'upload_video', 'create_ad'];
    for (const where of steps) {
      delete ana[network];
      him();
      rmSync(join(workspaceDir(), 'launch'), { recursive: true, force: true });
      world.fault({ service: 'upload-post', where, kind: 'deaf', times: 1 });
      await put(network).catch(() => {
        assert.equal(net.on(), 0, `${where}: nothing on`);
      });
      if (!there.readThere(network).ads[net.id]) await put(network);
      assert.deepEqual([...new Set(net.made())], [1], where);
      assert.equal(net.on(), 1, where);
      world.clear();
    }
  });

  test(`${network}: refused halfway, the next yes goes on with what there is`, async () => {
    world.fault({ service: 'upload-post', where: net.last, kind: 'refuse', status: 400, code: 'x', message: 'Not today', times: 1 });
    await assert.rejects(put(network), /Not today/);
    assert.equal(net.on(), 0);
    const state = (await stateOf())[network];
    assert.equal(state.add[net.id].begun, true);
    assert.match(state.add[net.id].why, /Not today/);
    await put(network);
    assert.deepEqual([...new Set(net.made())], [1]);
    // Other words are another ad: what was made before stays there, paused.
    world.fault({ service: 'upload-post', where: net.last, kind: 'refuse', status: 400, code: 'x', message: 'Not today', times: 1 });
    const other = { scene: 'harbour' };
    await assert.rejects(put(network, other));
    await put(network, { ...other, given: { text: 'Other words.' } });
    assert.equal(net.made()[0], 3);
    assert.equal(net.on(), 2);
  });

  test(`${network}: turned off while it is being put there, it stays off`, async () => {
    const offer = await offerOf(network);
    world.fault({ service: 'upload-post', where: net.last, kind: 'slow', ms: 400, times: 1 });
    const run = there.putThere(yesTo(offer));
    while (!world.calls({ action: net.last }).length || !there.readThere(network)?.adding[net.id]) await new Promise((done) => setTimeout(done, 20));
    const off = there.turnOffThere({ hook: net.id });
    await assert.rejects(run, /turned off while/);
    await off;
    assert.equal(net.on(), 0);
    assert.equal((await stateOf())[network].ads[net.id]?.standing ?? 'off', 'off');
  });

  test(`${network}: off, on again and more days, each for its amount`, async () => {
    await put(network);
    await there.turnOffThere({ hook: net.id });
    assert.equal(net.on(), 0);
    let ad = (await stateOf())[network].ads[net.id];
    assert.deepEqual([ad.standing, ad.on.amount], ['off', 30]);
    await assert.rejects(there.turnOnThere({ hook: net.id, approved: 10 }), /amount changed/);
    await there.turnOnThere({ hook: net.id, approved: 30, ends_at: ad.on.ends_at });
    assert.equal(net.on(), 1);
    ad = (await stateOf())[network].ads[net.id];
    const { more } = ad;
    await there.turnOnThere({ hook: net.id, days: 3, approved: more.amount, ends_at: more.ends_at });
    // The same yes, sent twice, does not buy them twice.
    await assert.rejects(there.turnOnThere({ hook: net.id, days: 3, approved: more.amount, ends_at: more.ends_at }), /ends on another day now/);
    ad = (await stateOf())[network].ads[net.id];
    assert.equal(ad.ahead, 60);
    assert.equal(ad.ends_at, more.ends_at);
    const inside = network === 'x' ? [...ana.x.lines.values()][0].total_budget_amount_local_micro : [...ana.pinterest.campaigns.values()][0].daily_spend_cap;
    assert.equal(inside, network === 'x' ? 60e6 : 10e6);
  });

  test(`${network}: when it cannot be turned on, or nobody knows, it is said as it is`, async () => {
    world.fault({ service: 'upload-post', where: 'resume_campaign', kind: 'refuse', status: 400, code: 'x', message: 'Not now' });
    await assert.rejects(put(network), /Not now/);
    assert.equal((await stateOf())[network].ads[net.id].standing, 'off');
    world.clear();
    // The switch was taken and nobody said so, and the way back is closed as well.
    world.fault({ service: 'upload-post', where: 'resume_campaign', kind: 'deaf' });
    world.fault({ service: 'upload-post', where: 'pause_campaign', kind: 'down' });
    await assert.rejects(there.turnOnThere({ hook: net.id, approved: 30 }), /may be on and spending/);
    assert.equal(net.on(), 1);
    assert.notEqual((await stateOf())[network].ads[net.id].standing, 'off');
    world.clear();
    await there.pauseThere(network);
    assert.equal(net.on(), 0);
  });

  test(`${network}: its numbers, the count by hand and the call on it`, async () => {
    await put(network);
    world.pass(48);
    let results = await there.numbersThere(network);
    const [row] = results.rows;
    assert.ok(row.spend > 19 && row.spend < 21, String(row.spend));
    assert.ok(row.impressions > 0 && row.clicks > 0);
    assert.equal(row.signups, null);
    assert.equal(network === 'x' ? row.views_2s : row.views_6s, null);
    assert.doesNotMatch(JSON.stringify(results.verdict), /TikTok/);
    results = there.countThere(network, { [net.id]: 4 });
    assert.equal(results.rows[0].cost_per_signup, Math.round((row.spend / 4) * 100) / 100);
    const state = (await stateOf())[network];
    assert.equal(state.decision.best, net.id);
    assert.equal(readJson(join(workspaceDir(), 'results', 'latest.json')), null, 'TikTok’s are not touched');
  });

  test(`${network}: how it stands is read from there`, async () => {
    await put(network);
    const reads = async (change) => {
      world.person({ id: 'ana', [network]: change });
      await there.refreshThere(network);
      return (await stateOf())[network].ads[net.id].standing;
    };
    assert.equal(await reads({ review: 'PENDING' }), 'review');
    assert.equal(await reads({ review: 'REJECTED' }), 'rejected');
    assert.equal(await reads({ review: network === 'x' ? 'ACCEPTED' : 'APPROVED', ...(network === 'x' ? { fund: false } : { barred: true }) }), 'broke');
    assert.equal(await reads(network === 'x' ? { fund: true } : { barred: false }), 'running');
  });
}

test('what an account lacks is said, with its button, and nothing is offered', async () => {
  const lacks = async (network, change) => {
    delete ana[network];
    him();
    if (change) world.person({ id: 'ana', [network]: change });
    else delete ana[network];
    return (await there.optionsThere(network, { refresh: true })).lacks?.is ?? null;
  };
  assert.equal(await lacks('x', null), 'absent');
  assert.equal(await lacks('x', { connected: false }), 'connect');
  assert.equal(await lacks('x', { again: true }), 'again');
  assert.equal(await lacks('x', { approval: 'UNDER_REVIEW' }), 'review');
  assert.equal(await lacks('x', { approval: 'REJECTED' }), 'refused');
  assert.equal(await lacks('x', { role: 'ANALYTICS' }), 'role');
  assert.equal(await lacks('x', { fund: false }), 'pay');
  assert.equal(await lacks('x', {}), null);
  assert.equal(await lacks('pinterest', null), 'absent');
  assert.equal(await lacks('pinterest', { connected: false }), 'connect');
  assert.equal(await lacks('pinterest', { roles: ['ANALYST'] }), 'role');
  assert.equal(await lacks('pinterest', { posts: false }), 'who');
  assert.equal((await stateOf()).pinterest.add && Object.keys((await stateOf()).pinterest.add).length, 0);
  assert.equal(await lacks('pinterest', {}), null);
  assert.equal(new URL(await there.connectThere('x')).hostname, 'ads.x.com');
});

test('Pinterest: an account that may not advertise is known before the film leaves', async () => {
  const offer = await offerOf('pinterest');
  world.person({ id: 'ana', pinterest: { barred: true } });
  await assert.rejects(there.putThere(yesTo(offer)), /does not let this ad account advertise/);
  assert.equal(ana.pinterest.toMake.size, 0);
  assert.equal(there.lacksOf('pinterest').is, 'pay');
});

test('Pinterest: a film that takes long is waited for in another go, and one that failed is sent again', async () => {
  world.person({ id: 'ana', pinterest: { film: 'slow' } });
  await assert.rejects(put('pinterest'), /still working on the film/);
  world.person({ id: 'ana', pinterest: { film: 'ready' } });
  await put('pinterest');
  assert.deepEqual(NETS.pinterest.made(), [1, 1, 1, 1]);
  delete ana.pinterest;
  him();
  rmSync(join(workspaceDir(), 'launch'), { recursive: true, force: true });
  world.person({ id: 'ana', pinterest: { film: 'refuse' } });
  await assert.rejects(put('pinterest'), /did not take the film: “The video is too short\.”/);
  // The Pin was made and nobody said so: it is found by the page it opens.
  world.person({ id: 'ana', pinterest: { film: 'lost', label: false } });
  const record = await put('pinterest');
  assert.equal(record.ads.pin_garage.ai_label, false);
});

test('Pinterest: with no board for ads nothing is published', async () => {
  world.person({ id: 'ana', pinterest: { board: false } });
  await assert.rejects(put('pinterest'), /a public one is never made/);
  assert.equal(ana.pinterest.toMake.size, 0);
});

test('X: the text says it is made with AI, the post is only an ad, and X cannot spend past the yes', async () => {
  await put('x');
  const post = [...ana.x.posts.values()].at(-1);
  assert.equal(post.text, 'Your clients book while you have dinner.\n\nVideo made with AI.');
  assert.equal(post.nullcast, true);
  const [line] = ana.x.lines.values();
  assert.deepEqual([line.daily_budget_amount_local_micro, line.total_budget_amount_local_micro], [10e6, 30e6]);
  assert.deepEqual(ana.x.targeting.map((one) => one.targeting_type), ['LOCATION', 'AGE', 'LANGUAGE']);
  const { url } = [...ana.x.cards.values()][0].components[1].destination;
  assert.match(url, /^https:\/\/slotly\.example\/start\?utm_source=x&utm_medium=paid&.*utm_content=x_garage$/);
});

test('words that a network would refuse are said before anything is made', async () => {
  const says = async (network, given, words) => assert.rejects(offerOf(network, { given }), words);
  await says('x', { text: 'x'.repeat(265) }, /takes 280 characters/);
  await says('x', { text: 'Look at https://slotly.example' }, /no links or hashtags/);
  await says('x', { title: 'x'.repeat(71) }, /70 characters/);
  await says('x', { page: 'http://slotly.example' }, /has to begin with https/);
  await says('x', { countries: ['ZZZ'] }, /two-letter codes/);
  await says('pinterest', { page: 'https://bit.ly/abc' }, /shortened/);
  await assert.rejects(offerOf('x', { daily: 0.2 }), /takes .* a day or more/);
  await assert.rejects(offerOf('x', { daily: 5000 }), /too much for a test/);
  await assert.rejects(offerOf('x', { days: 31 }), /30 at most/);
  assert.equal((await stateOf()).x.add.x_garage.amount, 30);
});
