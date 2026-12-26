// The stand-ins of scripts/fake-services.mjs, asked by OpenAdStudio's own clients. Every end-to-end test of the web version runs
// on them, so they have to behave as the real services do: what is made is there when it is read, one person's things are
// not another's, and each thing that goes wrong goes wrong as it does there.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scratch = mkdtempSync(join(tmpdir(), 'oas-'));
process.env.OPENADSTUDIO_HOME = join(scratch, 'home');
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_STORAGE']) delete process.env[name];
const realFetch = globalThis.fetch;
globalThis.fetch = (to, options) => {
  if (new URL(to).hostname !== '127.0.0.1') throw new Error(`Went out: ${to}`);
  return realFetch(to, options);
};

const FILES = fileURLToPath(new URL('../scripts/fake-services.mjs', import.meta.url));
const { startServices } = await import('../scripts/fake-services.mjs');
const film = join(scratch, 'film.mp4');
writeFileSync(film, Buffer.alloc(40_000, 'film '));
const world = await startServices({ folder: join(scratch, 'world'), film, filmSeconds: 0.2 });
Object.assign(process.env, world.env);
const { uploadPostWho } = await import('../server/connections.mjs');
const { withUploadPost } = await import('../server/uploadpost.mjs');
const { mcpSession } = await import('../server/mcp-client.mjs');
const { discover, pkceChallenge } = await import('../server/oauth.mjs');
const { createStorage, signLink } = await import('../server/storage.mjs');

afterEach(() => world.clear());
after(async () => {
  await world.close();
  rmSync(scratch, { recursive: true, force: true });
});

const as = (who, fn) => withUploadPost(fn, { authorization: `ApiKey up-key-${who}` });
const day = (add = 0) => new Date(Date.now() + add * 24 * 3_600_000).toISOString().slice(0, 10);

test('two people are there with nothing in common', async () => {
  const [ana, ben] = await Promise.all(['ana', 'ben'].map((who) => as(who, async (up) => ({ plan: (await up.account()).plan, profiles: await up.profiles(), accounts: await up.adAccounts(), pixels: await up.pixels((await up.adAccounts())[0].id) }))));
  assert.equal(ana.accounts.length, 1);
  assert.notEqual(ana.accounts[0].id, ben.accounts[0].id);
  assert.notEqual(ana.profiles[0].username, ben.profiles[0].username);
  assert.notEqual(ana.pixels[0].id, ben.pixels[0].id);
  assert.deepEqual([ana.pixels[0].active, ben.pixels[0].active], [true, false]);
  // The ad account of one is not there for the other.
  await assert.rejects(as('ben', (up) => up.identities(ana.accounts[0].id)), (error) => error.status === 404);
});

test('an ad that is made is there, spends only while all of it is on, and its numbers are the same whoever reads them twice', async () => {
  await as('ana', async (up) => {
    const [{ id: account }] = await up.adAccounts();
    const [identity] = await up.identities(account);
    const [pixel] = await up.pixels(account);
    const [ready, notYet] = await up.audiences(account);
    const buttons = await up.smart.buttons(account, { language: 'en', countries: ['US'], url: 'https://slotly.example/' });
    // A video and a cover from an address, as TikTok fetches them. One that is not there, or is no video, is refused.
    const links = createStorage({ endpoint: world.r2.OPENADSTUDIO_R2_ENDPOINT, bucket: world.r2.OPENADSTUDIO_R2_BUCKET, keyId: world.r2.OPENADSTUDIO_R2_KEY_ID, secret: world.r2.OPENADSTUDIO_R2_SECRET });
    await links.put('a/dinner.mp4', readFileSync(film), { type: 'video/mp4' });
    await links.put('a/dinner.jpg', Buffer.alloc(900, 3), { type: 'image/jpeg' });
    const video = await up.uploadVideo(account, links.readLink('a/dinner.mp4', { seconds: 60 }), 'dinner.mp4');
    const image = await up.uploadImage(account, links.readLink('a/dinner.jpg', { seconds: 60 }), 'dinner.jpg');
    await assert.rejects(up.uploadVideo(account, links.readLink('a/none.mp4', { seconds: 60 }), 'none.mp4'), /could not be fetched/);
    await assert.rejects(up.uploadVideo(account, links.readLink('a/dinner.jpg', { seconds: 60 }), 'dinner.jpg'), /could not be fetched/);

    const campaign = await up.smart.createCampaign(account, { campaign_name: 'Slotly', objective_type: 'WEB_CONVERSIONS', idempotency_key: 'k1' });
    const group = { campaign_id: campaign, adgroup_name: 'US', pixel_id: pixel.id, budget: 24, placement_type: 'PLACEMENT_TYPE_NORMAL', placements: ['PLACEMENT_TIKTOK'], schedule_start_time: `${day()} 00:00:00`, schedule_end_time: `${day(5)} 00:00:00`, targeting_spec: { location_ids: (await up.locationIds(account, ['US'])).map((item) => item.id ?? item) } };
    // What TikTok refused the first time this was tried for real, it refuses here with the same words.
    await assert.rejects(up.smart.createAdgroup(account, { ...group, placement_type: undefined }), /PLACEMENT_TYPE_NORMAL/);
    await assert.rejects(up.smart.createAdgroup(account, { ...group, targeting_spec: { ...group.targeting_spec, excluded_audience_ids: [notYet.id] } }), /not been authorized to use this custom audience/);
    const adgroup = await up.smart.createAdgroup(account, { ...group, targeting_spec: { ...group.targeting_spec, excluded_audience_ids: [ready.id] } });
    const ad = await up.smart.createAd(account, { adgroup_id: adgroup, ad_name: 'dinner', ad_configuration: { call_to_action_id: buttons }, landing_page_url_list: [{ landing_page_url: 'https://slotly.example/' }], creative_list: [{ creative_info: { video_info: { video_id: video }, image_info: [{ web_uri: image }], identity_id: identity.id } }] });
    // Asked again with the same key, it is a duplicate and nothing is made twice.
    await assert.rejects(up.smart.createCampaign(account, { campaign_name: 'Slotly', objective_type: 'WEB_CONVERSIONS', idempotency_key: 'k1' }), /[Dd]uplicate/);
    const [shown] = await up.smart.list('ads', account, { smart_plus_ad_ids: [ad] });
    assert.equal(shown.operation_status, 'DISABLE');
    const [{ smart_plus_creative_id: creative }] = shown.creative_list;

    // By the ad's own number TikTok reports nothing: a Smart+ ad is reported by its creatives.
    const read = async (id) => (await up.insights(account, { ids: [id], start: day(-1), end: day(), webEvents: true })).rows[0]?.metrics ?? null;
    world.pass(24);
    assert.equal(await read(creative), null, 'paused, it spends nothing');
    await up.smart.resume('ad', ad, account);
    world.pass(24);
    assert.equal(await read(creative), null, 'nor with its campaign off');
    await up.smart.resume('adgroup', adgroup, account);
    await up.smart.resume('campaign', campaign, account);
    assert.equal((await up.smart.list('ads', account, { smart_plus_ad_ids: [ad] }))[0].secondary_status, 'AD_STATUS_DELIVERY_OK');
    world.pass(24);
    const one = await read(creative);
    assert.equal(Number(one.spend), 24, 'a day of its budget in a day');
    assert.ok(Number(one.clicks) > 0 && Number(one.clicks) < Number(one.impressions));
    assert.ok(Number(one.user_registration) <= Number(one.clicks));
    assert.deepEqual(await read(creative), one);
    assert.equal(await read(ad), null);
    await up.smart.pause('ad', ad, account);
    world.pass(48);
    assert.equal(Number((await read(creative)).spend), 24, 'turned off, it stops');
    // Its days are over, or there is no money: it says so as TikTok does.
    await up.smart.resume('ad', ad, account);
    world.person({ id: 'ana', balance: false });
    assert.equal((await up.smart.list('ads', account, { smart_plus_ad_ids: [ad] }))[0].secondary_status, 'AD_STATUS_BALANCE_EXCEED');
    world.person({ id: 'ana', balance: true, review: true });
    assert.equal((await up.smart.list('ads', account, { smart_plus_ad_ids: [ad] }))[0].secondary_status, 'AD_STATUS_AUDIT');
    world.person({ id: 'ana', review: false });
    // More days, and it is the same ad group.
    await up.smart.updateAdgroup(account, adgroup, { schedule_end_time: `${day(9)} 00:00:00` });
    assert.equal((await up.smart.list('adgroups', account, { adgroup_ids: [adgroup] }))[0].schedule_end_time, `${day(9)} 00:00:00`);
  });
  // The other person has none of it.
  await as('ben', async (up) => assert.deepEqual(await up.smart.list('ads', (await up.adAccounts())[0].id), []));
});

/** A sign-in at one of the two, as a browser and a client do it together: what the token route answered, and how to renew it. */
async function signIn(service, who, { client = null } = {}) {
  const resource = service === 'fal' ? process.env.OPENADSTUDIO_FAL_MCP : process.env.OPENADSTUDIO_UPLOAD_POST_MCP;
  const meta = await discover(resource, service);
  const back = 'http://127.0.0.1:1/back';
  const id = client ?? (await (await fetch(meta.registration ?? meta.registration_endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'A test', redirect_uris: [back], token_endpoint_auth_method: 'none' }) })).json()).client_id;
  const verifier = 'v'.repeat(60);
  const page = new URL(meta.authorization ?? meta.authorization_endpoint);
  for (const [name, value] of Object.entries({ response_type: 'code', client_id: id, redirect_uri: back, code_challenge: pkceChallenge(verifier), code_challenge_method: 'S256', state: 's', resource, as: who })) page.searchParams.set(name, value);
  const code = new URL((await fetch(page, { redirect: 'manual' })).headers.get('location')).searchParams.get('code');
  const token = async (form) => {
    const answer = await fetch(meta.token ?? meta.token_endpoint, { method: 'POST', body: new URLSearchParams({ client_id: id, ...form }) });
    return { status: answer.status, ...(await answer.json()) };
  };
  const pair = await token({ grant_type: 'authorization_code', code, redirect_uri: back, code_verifier: verifier });
  return { pair, code, back, verifier, token, renew: (refresh) => token({ grant_type: 'refresh_token', refresh_token: refresh }) };
}

test('a second refresh with the same token: Upload-Post gives the same pair for a minute, fal ends it', async () => {
  const up = await signIn('upload-post', 'ana');
  assert.equal(up.pair.status, 200);
  assert.equal((await uploadPostWho(up.pair.access_token)).email, 'ana@example.com');
  const [one, two] = [await up.renew(up.pair.refresh_token), await up.renew(up.pair.refresh_token)];
  assert.deepEqual([one.status, two.status], [200, 200]);
  assert.notEqual(one.refresh_token, up.pair.refresh_token);
  assert.deepEqual([two.access_token, two.refresh_token], [one.access_token, one.refresh_token]);
  await assert.rejects(uploadPostWho(up.pair.access_token), (error) => error.status === 401);

  const fal = await signIn('fal', 'ana');
  assert.equal(fal.pair.expires_in, 300);
  assert.equal((await fal.renew(fal.pair.refresh_token)).status, 200);
  const late = await fal.renew(fal.pair.refresh_token);
  assert.deepEqual([late.status, late.error], [400, 'invalid_grant']);
});

test('a code is good once and with its own words, and a sign-in that is ended stops', async () => {
  const { code, back, verifier, token, pair, renew } = await signIn('upload-post', 'ben');
  assert.equal((await token({ grant_type: 'authorization_code', code, redirect_uri: back, code_verifier: verifier })).error, 'invalid_grant');
  world.expire('ben', 'upload-post');
  await assert.rejects(uploadPostWho(pair.access_token), (error) => error.status === 401);
  const next = await renew(pair.refresh_token);
  assert.equal((await uploadPostWho(next.access_token)).email, 'ben@example.com');
  world.revoke('ben', 'upload-post');
  assert.equal((await renew(next.refresh_token)).error, 'invalid_grant');
});

test('an email that is changed is the new one from the next call', async () => {
  world.person({ id: 'mia', email: 'mia@example.com' });
  const { pair } = await signIn('upload-post', 'mia');
  world.person({ id: 'mia', email: 'Mia.New@example.com' });
  assert.equal((await uploadPostWho(pair.access_token)).email, 'mia.new@example.com');
  // Whoever has just made their account has no ad account yet, and no TikTok.
  await as('mia', async (up) => assert.deepEqual([await up.adAccounts(), await up.profiles()], [[], []]));
});

test('what goes wrong goes wrong as it does there, for as long as it is told to', async () => {
  const account = () => as('ana', (up) => up.account());
  world.fault({ service: 'upload-post', where: 'get_account_info', kind: 'down', times: 1 });
  await assert.rejects(account(), (error) => error.status === 503);
  assert.equal((await account()).plan, 'Professional');
  world.fault({ service: 'upload-post', where: 'get_account_info', kind: 'refuse', status: 403, code: 'tiktok_ads_permission_denied', message: 'does not grant you permission' });
  await assert.rejects(account(), /does not grant you permission/);
  world.clear();
  world.fault({ service: 'upload-post', person: 'ben', kind: 'drop' });
  await assert.rejects(as('ben', (up) => up.account()));
  assert.equal((await account()).plan, 'Professional', 'only his');
  world.clear();
  const began = Date.now();
  world.fault({ service: 'upload-post', where: 'get_account_info', kind: 'slow', ms: 250, times: 1 });
  await account();
  assert.ok(Date.now() - began >= 250);
  // Done, and nobody heard: it is there all the same.
  await as('ana', async (up) => {
    const [{ id }] = await up.adAccounts();
    const before_ = (await up.list('campaigns', id)).length;
    world.fault({ service: 'upload-post', where: 'create_campaign', kind: 'deaf', times: 1 });
    await assert.rejects(up.createCampaign(id, { name: 'heard by nobody', goal: 'traffic', idempotency_key: 'k2' }));
    assert.equal((await up.list('campaigns', id)).length, before_ + 1);
  });
  assert.throws(() => world.fault({ service: 'tiktok', kind: 'down' }), /service/);
});

test('fal asks for what it is given, films once for each name and charges by the second', async () => {
  const fal = (who, fn) => mcpSession(process.env.OPENADSTUDIO_FAL_MCP, `Key fal-key-${who}`, fn);
  await fal('ben', async (call) => {
    const { upload_url: put, file_url: sketch, ...rest } = await call('upload_file', { file_name: 'sketch.mp4', file_size: 1000, content_type: 'video/mp4' });
    assert.ok(put && sketch, JSON.stringify(rest));
    const request = (name, input) => ({ requests: [{ index: 0, endpoint_id: 'meta/muse-video-2/video-to-video', submission_key: name, input }] });
    const input = { prompt: 'Two people at dinner.', duration: 8, video_urls: [sketch] };
    const early = await call('submit_jobs', request('openads-1', input)).then((answer) => answer, (error) => error);
    assert.match(JSON.stringify(early.detail ?? early), /could not be downloaded/, 'the sketch has to be there first');
    assert.equal((await fetch(put, { method: 'PUT', headers: { 'content-type': 'video/mp4' }, body: Buffer.alloc(1000, 1) })).status, 200);
    assert.equal((await call('estimate_cost', { endpoint_id: 'meta/muse-video-2/video-to-video', input })).estimated_cost_usd, 1.28);
    const taken = await call('submit_jobs', request('openads-1', input));
    const [job] = taken.jobs;
    const done = await call('wait_for_jobs', { jobs: [{ index: 0, endpoint_id: job.endpoint_id, request_id: job.request_id }], timeout_seconds: 5 });
    assert.equal(done.jobs[0].status, 'completed');
    const url = JSON.stringify(done).match(/http:\/\/[^"]+film\.mp4/)[0];
    const bytes = Buffer.from(await (await fetch(url)).arrayBuffer());
    assert.ok(bytes.subarray(0, 40_000).equals(readFileSync(film)));
    assert.match(bytes.subarray(40_000).toString('latin1'), /ben/, 'whose it is can be told');
    const again = await call('submit_jobs', request('openads-1', input)).then((answer) => JSON.stringify(answer), (error) => String(error.detail ?? error));
    assert.match(again, /seen|already|duplicate/i);
    assert.equal(world.state().people.ben.fal.spent, 1.28, 'and it is charged once');
  });
  await fal('ana', (call) => assert.rejects(call('wait_for_jobs', { jobs: [{ index: 0, endpoint_id: 'x', request_id: world.state().people.ben.fal.jobs[0].id }] })));
});

test('the bucket takes only what is signed as Amazon says, for that one thing and until it ends', async () => {
  // Amazon's own example of a signed address: whoever signs here signs as they do.
  const example = signLink({ method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt', seconds: 86_400, keyId: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1', at: Date.parse('2013-05-24T00:00:00Z') });
  assert.match(example, /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404$/);
  const settings = { endpoint: world.r2.OPENADSTUDIO_R2_ENDPOINT, bucket: world.r2.OPENADSTUDIO_R2_BUCKET, keyId: world.r2.OPENADSTUDIO_R2_KEY_ID, secret: world.r2.OPENADSTUDIO_R2_SECRET };
  const bucket = createStorage(settings, { tries: 1 });
  await bucket.put('p/ñ and more.txt', Buffer.from('hello'), { type: 'text/plain' });
  const link = bucket.readLink('p/ñ and more.txt', { seconds: 30 });
  assert.equal(await (await fetch(link)).text(), 'hello');
  assert.equal(await (await fetch(link, { headers: { range: 'bytes=1-2' } })).text(), 'el');
  assert.equal((await fetch(link, { method: 'DELETE' })).status, 403, 'signed to be read');
  assert.equal((await fetch(link.replace('more', 'less'))).status, 403);
  assert.equal((await fetch(link.split('?')[0])).status, 403);
  const late = createStorage(settings, { now: () => Date.now() - 60_000 }).readLink('p/ñ and more.txt', { seconds: 30 });
  assert.equal((await fetch(late)).status, 403);
  await assert.rejects(createStorage({ ...settings, secret: 'another' }, { tries: 1 }).head('p/ñ and more.txt'));
  await assert.rejects(createStorage({ ...settings, bucket: 'other' }, { tries: 1 }).put('x', Buffer.from('x'), { type: 'text/plain' }));
  world.fault({ service: 'bucket', where: 'put', kind: 'down', times: 1 });
  await assert.rejects(bucket.put('p/2', Buffer.from('x'), { type: 'text/plain' }));
  await bucket.remove('p/ñ and more.txt');
  assert.equal((await fetch(link)).status, 404);
});

test('as a command: it says what OpenAdStudio has to be told, and its switches answer', async () => {
  const env = join(scratch, 'told.env');
  const child = spawn(process.execPath, [FILES, '--auto', 'ana', '--film', film, '--folder', join(scratch, 'command'), '--env', env], { stdio: ['ignore', 'pipe', 'inherit'], env: { PATH: process.env.PATH, HOME: scratch } });
  let said = '';
  child.stdout.setEncoding('utf8').on('data', (text) => (said += text));
  try {
    for (const end = Date.now() + 8000; !said.includes('Ctrl+C ends it.'); await new Promise((resolve) => setTimeout(resolve, 30))) assert.ok(Date.now() < end, said);
    const told = Object.fromEntries([...readFileSync(env, 'utf8').matchAll(/^export (\w+)=(\S+)$/gm)].map(([, name, value]) => [name, value]));
    for (const name of ['OPENADSTUDIO_UPLOAD_POST_API', 'OPENADSTUDIO_UPLOAD_POST_MCP', 'OPENADSTUDIO_FAL_API', 'OPENADSTUDIO_FAL_MCP']) assert.equal(new URL(told[name]).hostname, '127.0.0.1', name);
    assert.ok(existsSync(join(scratch, 'command')));
    const control = /The switches: (\S+)/.exec(said)[1];
    const ask = async (method, path, body) => {
      const answer = await fetch(`${control}${path}`, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
      return { status: answer.status, text: await answer.text() };
    };
    assert.match((await ask('GET', '')).text, /ben@example\.com/);
    assert.equal((await ask('POST', '/person', { id: 'cleo', email: 'cleo@example.com' })).status, 200);
    assert.equal((await ask('POST', '/fault', { service: 'fal', kind: 'down' })).status, 200);
    assert.equal((await fetch(told.OPENADSTUDIO_FAL_MCP, { method: 'POST', headers: { authorization: 'Key fal-key-ana', 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' })).status, 503);
    assert.equal((await ask('DELETE', '/fault')).status, 200);
    assert.equal((await ask('POST', '/fault', { service: 'nobody', kind: 'down' })).status, 400);
    assert.match((await ask('GET', '')).text, /cleo@example\.com/);
  } finally {
    const gone = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGTERM');
    assert.equal(await gone, 0);
  }
});
