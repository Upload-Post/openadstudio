// What the guide tells an agent to put on somebody's site (agent/guides/conversions.md), run as a site runs it: the code of
// the pixel, the banner of cookies, the line of each thing that counts and what the site's own server sends. TikTok is the
// one of scripts/fake-services.mjs: its script comes from there, and it writes down what it is sent. The browser is the
// least there can be; on 23 Dec 2026 the same was done in three little sites with a real one.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { NO, OPENED, YES, once, pieces, somebody } from './fixtures/conversions/site.mjs';

const HOME = mkdtempSync(join(tmpdir(), 'openads-conversions-site-'));
process.env.OPENADSTUDIO_HOME = HOME;
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY']) delete process.env[name];
const realFetch = globalThis.fetch;
globalThis.fetch = (to, options) => {
  if (new URL(to).hostname !== '127.0.0.1') throw new Error(`Went out: ${to}`);
  return realFetch(to, options);
};

const { startServices } = await import('../scripts/fake-services.mjs');
const world = await startServices({ folder: join(HOME, 'services') });
Object.assign(process.env, world.env);
const { KINDS, countedOf, heard } = await import('../server/conversions.mjs');
const { guideFor } = await import('../server/conversion-guide.mjs');
const { withUploadPost } = await import('../server/uploadpost.mjs');
after(async () => {
  await world.close();
  rmSync(HOME, { recursive: true, force: true });
});

/** The pixels of somebody, as OpenAdStudio reads them from Upload-Post. */
const pixelsOf = (who) => withUploadPost((up) => up.pixels(null), { authorization: `ApiKey up-key-${who}` });
const said = (kind, pixel) => pieces(guideFor(KINDS[kind], pixel, { market: 'Spain' }));

/** What TikTok was told since this was last asked: `Purchase:1043:49.9:EUR`, with `other:` before it when it is of a pixel that is not `code`. */
let seen = 0;
const news = (code) => {
  const all = world.calls({ service: 'tiktok', what: 'page' });
  return all.splice(seen, (seen = all.length)).map((call) => `${call.code === code ? '' : 'other:'}${[call.event, call.event_id, call.value, call.currency].filter((part) => part !== undefined && part !== null).join(':')}`).sort();
};

let ana;
let ben;
before(async () => {
  [[ana], [ben]] = await Promise.all([pixelsOf('ana'), pixelsOf('ben')]);
});

test('a shop of plain pages: nothing before the yes, one sale with its number and its price, and none when the page is loaded again', async () => {
  const { head, line } = said('purchase', ana);
  const buyer = somebody();
  const thanks = [head, OPENED, "const order = { id: '1043', total: 49.9, currency: 'EUR' };", once(line)];
  const first = await buyer.open('/?utm_content=dinner&ttclid=E.C.P.click', head, OPENED);
  assert.deepEqual([news(ana.code), [...buyer.jar.keys()]], [[], []], 'neither an event nor a cookie');
  await first.run(YES);
  assert.deepEqual(news(ana.code), ['Pageview']);
  assert.equal(buyer.jar.get('ttclid'), 'E.C.P.click');
  await buyer.open('/thanks', ...thanks);
  assert.deepEqual(news(ana.code), ['Pageview', 'Purchase:1043:49.9:EUR']);
  assert.equal(world.calls({ service: 'tiktok' }).findLast((call) => call.event === 'Purchase').ttclid, 'E.C.P.click', 'with the ad it came from');
  await buyer.open('/thanks', ...thanks);
  assert.deepEqual(news(ana.code), ['Pageview']);

  // Who says no is never told of; who had not answered yet is once they say yes.
  const shy = somebody();
  await (await shy.open('/', head, OPENED)).run(NO);
  await shy.open('/thanks', head, NO, ...thanks.slice(2));
  assert.deepEqual([news(ana.code), [...shy.jar.keys()]], [[], []]);
  const late = await somebody().open('/thanks', ...thanks);
  assert.deepEqual(news(ana.code), []);
  await late.run(YES);
  assert.deepEqual(news(ana.code), ['Pageview', 'Purchase:1043:49.9:EUR']);
});

test('an app of a single page: its address is a page with no other code, and an account is told of once', async () => {
  const { head, line } = said('signup', ana);
  const app = await somebody('https://slots.example').open('/', head, OPENED);
  await app.run(YES);
  await app.run("history.pushState(null, '', '/signup')");
  assert.deepEqual(news(ana.code), ['Pageview', 'Pageview']);
  await app.run(`{ const account = { id: 'acc_7' }; ${line} } history.pushState(null, '', '/welcome')`);
  assert.deepEqual(news(ana.code), ['CompleteRegistration:acc_7', 'Pageview']);
});

test('the site’s own server tells of the same sale, and TikTok counts one', async () => {
  const { post, headers, body } = said('purchase', ana);
  assert.equal(new URL(post).host, 'business-api.tiktok.com');
  assert.deepEqual(headers, { 'Access-Token': '<TIKTOK_EVENTS_TOKEN>', 'Content-Type': 'application/json' });
  const send = async (change = {}, token = 'events-token-ana') => {
    const whole = structuredClone(body);
    Object.assign(whole.data[0], { event_time: Math.floor(Date.now() / 1000), event_id: '1043', page: { url: 'https://pots.example/thanks' }, user: { ttclid: 'E.C.P.click', ip: '203.0.113.7', user_agent: 'Mozilla/5.0' }, properties: { value: 49.9, currency: 'EUR', order_id: '1043' } }, change);
    const answer = await fetch(new URL(new URL(post).pathname, world.env.OPENADSTUDIO_UPLOAD_POST_API), { method: 'POST', headers: { ...headers, 'Access-Token': token }, body: JSON.stringify(whole) });
    assert.equal(answer.status, 200, 'also when it says no');
    return (await answer.json()).code;
  };
  assert.equal(await send(), 0);
  const [mine] = world.state().people.ana.tiktok.pixels;
  assert.deepEqual(mine.heard.filter((one) => one.event_id === '1043').map(({ event, from, value }) => [event, from, value]), [['Purchase', ['browser', 'server'], 49.9]]);
  // It says no to what the guide leaves to be filled in, to a time in thousandths and to somebody else's token.
  assert.notEqual(await send({ event_time: body.data[0].event_time }), 0);
  assert.notEqual(await send({ event_time: Date.now() }), 0);
  assert.notEqual(await send({}, 'events-token-ben'), 0);
});

test('whatever counts, the line the guide gives is heard, and OpenAdStudio sees that it is', async () => {
  for (const kind of Object.keys(KINDS)) {
    const [before] = await pixelsOf('ben');
    assert.equal(heard(before, kind), false, `${kind}: before`);
    const { head, line } = said(kind, before);
    const { thing, event, money } = KINDS[kind];
    await somebody().open('/done', head, YES, `const ${thing} = { id: '${kind}-1', total: 12.5, currency: 'EUR' }; ${line}`);
    const [now] = await pixelsOf('ben');
    assert.equal(heard(now, kind), true, `${kind}: after`);
    const day = new Date().toISOString().slice(0, 10);
    const stats = await withUploadPost((up) => up.pixelStats(null, { pixel: now.id, start: day, end: day }), { authorization: 'ApiKey up-key-ben' });
    assert.deepEqual(countedOf(stats, kind), { browser: 1, server: 0, from_ads: 0 }, kind);
    const last = world.state().people.ben.tiktok.pixels[0].heard.at(-1);
    assert.deepEqual([last.event, last.event_id, last.value], [event, `${kind}-1`, money ? 12.5 : undefined]);
  }
  news(ben.code);
});

test('beside the pixel of somebody else the sale goes to this one alone, and with TikTok blocked the site works all the same', async () => {
  const { head, line } = said('purchase', ana);
  const order = "const order = { id: '1050', total: 30, currency: 'EUR' };";
  // Theirs was there first and waits for nobody: from now on it waits too, which is what the guide has the owner told.
  const page = await somebody().open('/thanks', ben.script, head, OPENED, order, line);
  assert.deepEqual(news(ana.code).filter((one) => /Purchase/.test(one)), []);
  await page.run(YES);
  assert.deepEqual(news(ana.code).filter((one) => /Purchase/.test(one)), ['Purchase:1050:30:EUR'], 'and not to the other');
  // With nothing of TikTok on the page, and with its script stopped on the way.
  await somebody().open('/thanks', OPENED, order, line.replace(/^ttq\./, 'window.ttq?.'), YES);
  await somebody('https://pots.example', { blocks: true }).open('/thanks', head, OPENED, order, line, YES);
  assert.deepEqual(news(ana.code), []);
});
