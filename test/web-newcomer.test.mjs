// Somebody who comes for the first time, with what a first time has: an agent with no browser, an Upload-Post on its free
// plan, no fal yet. Nothing leads them to a dead end, and what they cannot do yet is said before they pay for a film.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { noFfmpeg, openKit } from './fixtures/web-panel/kit.mjs';

const skip = noFfmpeg();
let kit;
let page;

before(async () => {
  if (skip) return;
  kit = await openKit({ who: 'cleo', person: { email: 'cleo@example.com' }, ads: false });
  const { BUSINESS, SITE } = await import('./fixtures/web-panel/drive.mjs');
  await kit.it.page.api('PUT', '/api/workspace/inputs', SITE);
  await sends('research-business', { 'business.json': BUSINESS, 'business.md': '# Canoe\n' });
  await agentIsHere();
  page = await kit.open();
});
after(async () => {
  page?.close();
  await kit?.it.close();
});

/** The gateway tells the page which agents there are; this one came in by the test's own way. */
const agentIsHere = (now = new Date().toISOString()) => kit.it.inside('PUT', 'agents', { agents: [{ id: 'one', name: 'Claude Code', since: now, last: now }] });
/** Begins a piece of work, sends what it wrote and answers what it is told. */
async function sends(task, files, more = {}) {
  const { ticket } = await kit.it.begin({ task });
  const { body, text } = await kit.it.send(ticket, Object.fromEntries(Object.entries(files).map(([path, value]) => [path, typeof value === 'string' ? value : JSON.stringify(value)])), more);
  return { ticket, ok: body?.ok, text: body?.text ?? text, problems: body?.problems ?? [] };
}
const next = () => kit.it.next();
const onPage = async (view, where) => {
  await page.look();
  await page.go(view);
  return page.words(where);
};
const LIBRARIES = ['meta_ad_library', 'tiktok_ad_library', 'tiktok_top_ads'];
const searched = (status, more = {}) => ({ version: 1, coverage: LIBRARIES.map((source) => ({ source, status, detail: 'x' })), patterns: [], hypotheses: [], gaps: [], ...more });

test('with no ad of theirs to follow the scenes are written all the same, and nothing hides them', { skip }, async () => {
  await kit.it.agent('POST', '/api/workspace/competitors', { name: 'Kayak', url: 'https://kayak.example' });
  assert.match(await next(), /it opens the ad libraries in the owner's Chrome, so say so first\. If you have no browser, tell them now: .*the scenes can be written all the same\. Call: work \{"what":"find_ads"\}/);
  assert.match(await onPage('create', 'main'), /Find winning ads first/);

  // An agent that gives up instead of saying what it could not read is not sent to do it again for ever either.
  const { ticket } = await kit.it.begin({ task: 'research-ads' });
  await kit.it.send(ticket, {}, { failed: 'This session has no browser.', done: undefined });
  assert.match(await next(), /The last work failed: This session has no browser\. Tell the owner and try again\. If you have no browser .* without them \(work \{"what":"write_scenes"\}\)\. Call: work \{"what":"find_ads"\}/);
  assert.match(await onPage('home', 'main'), /Go on without their ads/);
  await page.press('Go on without their ads');
  assert.match(page.words('main'), /Their ads were not read\. Your scenes can be written without one\..*Write my ads/s);

  const { ok } = await sends('research-ads', { 'patterns.json': searched('blocked'), 'patterns.md': 'Nothing could be read.\n' });
  assert.equal(ok, true);
  const blocked = /No ad of theirs could be read: the ad libraries only open in a browser.*Claude Code, its Chrome extension\), search again first.*Free, about 8 minutes\. Call: work \{"what":"write_scenes"\}/;
  assert.match(await next(), blocked);
  // Another competitor would find the same doors closed.
  await kit.it.agent('POST', '/api/workspace/competitors', { name: 'Paddle', url: 'https://paddle.example' });
  assert.match(await next(), blocked);
  assert.match(await onPage('home', 'main'), /Your first ad.*No ad of theirs could be read\. Your scenes can be written without one\..*Make my ad/s);
  await page.press('Make my ad');
  assert.match(page.words('main'), /No ad of theirs could be read.*Write my ads/s);
  assert.match(await onPage('ads', 'main'), /3 of 3 ad libraries blocked\. They only open in a browser: with one connected, .* can read them\..*Search again/s);

  // Read, and with nothing in them: another competitor is worth a search then.
  await sends('research-ads', { 'patterns.json': searched('ok'), 'patterns.md': 'Nothing runs.\n' });
  assert.match(await next(), /The search found no ad to follow among those of “Kayak” and “Paddle”\. Ask the owner for another competitor.*the scenes can be written without their ads\. Free, about 8 minutes\. Call: work \{"what":"write_scenes"\}/);
  await kit.it.agent('POST', '/api/workspace/competitors', { name: 'Raft', url: 'https://raft.example' });
  assert.match(await next(), /Find the ads that work for “Kayak”, “Paddle” and “Raft”.*Call: work \{"what":"find_ads"\}/);

  // What is written goes on whatever is known of their ads.
  await kit.write();
  assert.doesNotMatch(await next(), /find_ads|competitor/);
  assert.match(await onPage('create', 'main'), /The quiet phone/);
  assert.doesNotMatch(page.words('main'), /Find winning ads/);
  assert.match(await onPage('home', 'main'), /The quiet phone/);
});

const ID = 'quiet-phone';

test('what their Upload-Post cannot do yet, and what a film costs, is said before they connect what pays', { skip }, async () => {
  const status = await kit.it.status();
  assert.match(status, /Note: Ads cannot run yet from their Upload-Post: it is on the free plan \(TikTok needs Basic or higher, https:\/\/app\.upload-post\.com\/pricing\) and has no TikTok account \(they connect one at https:\/\/app\.upload-post\.com\)\. Tell them before they pay for a film/);
  // The sketch and the price first, and only then the account that pays.
  assert.match(await next(), /“The quiet phone” is the best bet\. Show the owner its free sketch \(look \{"what":"scene","id":"quiet-phone"\} says where they can see it\)\. Tell them first that ads cannot run yet from their Upload-Post, as the note says\. Filming it costs about \$[\d.]+ on their own fal account, which is not connected yet: if they like it, they connect it on the dashboard\. Call: dashboard \{"page":"connections"\}/);
  const look = (await kit.it.agent('GET', '/api/agent/look?what=connections')).body.text;
  assert.match(look, /upload post: connected, on the free plan, which does not publish on TikTok: it needs Basic or higher .*\. It has no TikTok account and no TikTok ad account/);

  assert.match(await onPage('create', 'main'), /Your Upload-Post plan is the free one\. The video will be yours, but it cannot go on TikTok until you change it\..*See the plans/s);
  assert.match(await onPage('connections', 'main'), /cleo@example\.com.*Free plan.*The free plan does not publish on TikTok\..*See the plans/s);

  await kit.connectFal();
  const { ask } = (await kit.ask({ what: 'film', hooks: [ID] })).body;
  assert.equal(ask.note, 'Your Upload-Post plan is the free one. The video will be yours, but it cannot go on TikTok until you change it.');
  assert.doesNotMatch(ask.line, /Upload-Post/, 'said beside the question: the yes is not to it');
  assert.match(await onPage('yes', 'main'), /The video will be yours, but it cannot go on TikTok until you change it\./);
  // Put right in another tab before they answer, the yes is as good as it was.
  kit.it.world.person({ id: 'cleo', plan: 'Basic' });
  const { body } = await kit.yes(ask);
  assert.ok(body.run?.id, JSON.stringify(body));
  assert.equal((await kit.it.until(body.run.id)).run.status, 'succeeded');
});

test('the question asks for the limit the page has, and says when it is over that nobody answered it', { skip }, async () => {
  // The scene is changed, so that there is something to film again.
  const raw = kit.raw();
  raw.hooks[0].lines[0].say = 'The phone has not rung all day.';
  await kit.write(raw, { task: 'revise-creatives', body: { message: 'Film it again and say the first line in other words.' } });
  const words = await onPage('create', 'main');
  const most = /never more than \$(\d+\.\d\d)/.exec(words)?.[1];
  const about = /Film 1 video · \$(\d+\.\d\d)/.exec(words)?.[1];
  assert.ok(Number(most) > Number(about), words);
  const { ask } = (await kit.ask({ what: 'film', hooks: [ID] })).body;
  assert.deepEqual([ask.amount, ask.yes], [Number(most), `Yes, spend up to $${most}`]);
  assert.match(await onPage('yes', 'main'), new RegExp(`About.*\\$${about}.*never more than \\$${most}`, 's'));

  // They open the address after its half hour. The end of the question is written earlier while their process sleeps.
  await kit.it.sleep();
  const file = join(kit.it.folder, 'asks.json');
  const kept = JSON.parse(readFileSync(file, 'utf8'));
  for (const one of kept.open) one.expires_at = new Date(Date.now() - 60_000).toISOString();
  writeFileSync(file, JSON.stringify(kept));
  await kit.back();
  await agentIsHere();
  assert.match(await onPage('yes', 'main'), new RegExp(`This question is over.*It waited half an hour for you: Film “The quiet phone”, about \\$${about}\\. Nothing was done and nothing was paid\\. Tell Claude Code to ask you again\\..*Go to Create`, 's'));
  assert.doesNotMatch(page.words('main'), /tell it you have answered/);

  // Answered, it is another matter.
  const again = (await kit.ask({ what: 'film', hooks: [ID] })).body.ask;
  await kit.it.page.api('POST', `/api/asks/${again.id}`, { approve: false });
  assert.match(await onPage('yes', 'main'), /Nothing waits for your yes.*tell it you have answered/s);
});

test('somebody who cannot run ads is told what is missing and where to put it right, not to choose an account there is none of', { skip }, async () => {
  await kit.filmed();
  await kit.finish();
  const refused = await kit.ask({ what: 'publish', launch: {} });
  assert.equal(refused.status, 400);
  assert.match(refused.text, /There is no TikTok account in their Upload-Post yet\. They connect it on the dashboard, under Launch: http:\/\/127\.0\.0\.1:\d+\/#launch\. Then ask for this again\./);
  assert.match(await kit.it.status(), /Note: Ads cannot run yet from their Upload-Post: it has no TikTok account/);
  kit.it.world.person({ id: 'cleo', plan: 'Default' });
  assert.match((await kit.ask({ what: 'publish', launch: {} })).text, /it is on the free plan, and TikTok needs Basic or higher\. They change it at https:\/\/app\.upload-post\.com\/pricing\. Then ask for this again\./);
});

test('a pattern with no idea to test is sent back with what it lacks', { skip }, async () => {
  const { AD, PATTERNS } = await import('./fixtures/web-panel/drive.mjs');
  const { ticket } = await kit.it.begin({ task: 'research-ads' });
  const files = (patterns) => ({ 'ads/kayak-01.json': JSON.stringify(AD), 'patterns.json': JSON.stringify(patterns), 'patterns.md': '# Patterns\n' });
  const sent = await kit.it.send(ticket, files({ ...PATTERNS, hypotheses: [] }));
  assert.equal(sent.body.ok, false);
  assert.deepEqual(sent.body.problems, ['patterns.json has no hypotheses: write at least one, with the pattern_id it follows.']);
  assert.equal((await kit.it.state()).workspace.ads.length, 0, 'nothing of it is kept');
  assert.equal((await kit.it.send(ticket, files(PATTERNS))).body.ok, true);
  assert.equal((await kit.it.state()).workspace.tests.length, 1);
});

test('two competitors that have one address: which one is not there is said, and two apps of one store are both there', { skip }, async () => {
  const one = (name, url) => ({ name, url, type: 'direct', why: 'It runs ads.' });
  const said = await sends('research-competitors', { 'competitors.proposed.json': { version: 1, competitors: [one('Turnos Ya', 'https://apps.apple.com/es/app/turnos/id1'), one('Peluagenda', 'https://apps.apple.com/es/app/pelu/id2'), one('Rudder', 'https://pair.example'), one('Paddle', 'https://pair.example/en/')], gaps: [] } });
  assert.equal(said.ok, true, said.text);
  assert.match(said.text, /“Rudder” and “Paddle” have the same address, so only “Paddle” is on the list\. If both are to be there: competitor \{"action":"add"\} with the name of the other one and the address of a page that is only theirs\./);
  assert.doesNotMatch(said.text, /Turnos|Peluagenda/);
  assert.deepEqual((await kit.it.state()).workspace.competitors.map((item) => item.name).slice(-3), ['Turnos Ya', 'Peluagenda', 'Paddle']);
});
