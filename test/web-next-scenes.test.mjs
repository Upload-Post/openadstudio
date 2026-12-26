// The scenes after the first ones. What the person asked for once, of every ad, is in them too; and the free sketches they
// have seen and not filmed do not go without a word.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { noFfmpeg, openKit } from './fixtures/web-panel/kit.mjs';

const skip = noFfmpeg();
let kit;
let page;
const [ONE, TWO, THREE] = ['quiet-phone', 'late-lunch', 'empty-chair'];
const BARBERS = 'https://canoe.example/barbers';

before(async () => {
  if (skip) return;
  kit = await openKit({ scenes: 3 });
  await kit.write();
  await kit.connectFal();
  page = await kit.open();
  await agentIsHere();
});
after(async () => {
  page?.close();
  await kit?.it.close();
});

const agentIsHere = (now = new Date().toISOString()) => kit.it.inside('PUT', 'agents', { agents: [{ id: 'one', name: 'Claude Code', since: now, last: now }] });
const onPage = async (view) => {
  await page.look();
  await page.go(view);
  return page.words('main');
};
/** What the helper is told of the plan there was, to write in the brief. */
const toldOf = async (body = { task: 'plan-creatives', from: 'formats' }) => {
  const { ticket, run } = await kit.it.begin(body);
  const { body: job } = await kit.it.helper(ticket, 'GET', '/helper/job');
  await kit.it.agent('POST', `/api/runs/${run.id}/cancel`);
  return job.prompt.before;
};
/** A plan as somebody writes it who knows nothing of what was asked for before. */
const fresh = (ids, more = {}) => ({ ...kit.plan, landing_url: 'https://canoe.example/', hooks: ids.map(sceneOf), ...more });
/** One of its scenes, a film of its own: another line opens it. */
function sceneOf(id) {
  const scene = structuredClone(kit.plan.hooks[0]);
  scene.lines[0].say = `It is the ${id.replace('-', ' ')} again.`;
  return { ...scene, id, name: `The ${id.replace('-', ' ')}` };
}

test('the page, the colour and the notice they asked for once are in the next scenes, and the finished video is not due for them', { skip }, async () => {
  const raw = { ...kit.raw(), landing_url: BARBERS, look: { field: '#D9412B' }, disclose: true };
  await kit.write(raw, { task: 'revise-creatives', body: { message: 'Send people to canoe.example/barbers, in the red of my site, and write on it that it is made with AI.' } });
  const { run } = await kit.filmed([ONE]);
  assert.equal(run.status, 'succeeded', run.error);
  await kit.finish([ONE]);

  const [asked, seen] = await toldOf();
  assert.equal(asked, `The owner asked for this before, for every ad: the page ${BARBERS}, the colour #D9412B and the words “made with AI” on the picture (\`landing_url\`, \`look\` and \`"disclose": true\`). Keep it unless they ask for something else, and then say so in the plan: \`"look": null\` for the business’s own colour and \`"disclose": false\` for no words.`);
  assert.match(seen, /^They have seen “The late lunch” and “The empty chair” as free sketches, and they are not filmed\. The plan you write takes their place\./);

  const { text } = await kit.write(fresh(['new-one', 'new-two']));
  assert.match(text, /Kept from before, because they asked for it then: the page https:\/\/canoe\.example\/barbers, the colour #D9412B and the words “made with AI” on the picture\. If they want it another way now: work \{"what":"change_scenes"\}, with their words\./);
  assert.match(text, /The new scenes took the place of “The late lunch” and “The empty chair”, which were not filmed\./);
  const { creative } = await kit.it.state();
  assert.deepEqual([creative.plan.landing_url, creative.plan.look, creative.plan.disclose], [BARBERS, { field: '#D9412B' }, true]);
  assert.deepEqual(creative.plan.hooks.map((hook) => hook.id), ['new-one', 'new-two', ONE], 'the one that is filmed goes on beside them');
  assert.equal(creative.videos.find((video) => video.hook === ONE).current, true, 'and is not cut again without their colour');
});

test('what they ask for now takes the place of what they asked for then', { skip }, async () => {
  await kit.write(fresh(['new-one'], { look: null, disclose: false }), { body: { wishes: 'Send them to our home page this time, in our own colour, and take the words off.' } });
  const { creative } = await kit.it.state();
  assert.deepEqual([creative.plan.landing_url, creative.plan.look, creative.plan.disclose], ['https://canoe.example/', undefined, undefined]);
  assert.deepEqual((await toldOf()).map((said) => said.slice(0, 13)), ['They have see']);

  // A colour picked on the page is theirs as much as one they typed.
  assert.equal((await kit.it.page.api('PATCH', '/api/plan', { look: { field: 'lime' } })).status, 200);
  await kit.write(fresh(['new-two']));
  assert.deepEqual((await kit.it.state()).creative.plan.look, { field: 'lime' });
});

test('the pages say which sketches new scenes take the place of, and stop offering the ones that are written', { skip }, async () => {
  await kit.write(fresh([TWO, THREE]));
  // It was finished in another colour than the one they have picked since.
  await kit.finish([ONE]);
  const launched = await kit.toAds(await kit.settings({ hooks: [ONE], daily_budget: 20 }));
  assert.equal(launched.run.status, 'succeeded', launched.run.error);
  const { all } = (await kit.it.state()).launch;
  assert.equal((await kit.it.page.api('POST', '/api/launch/start', { approved: all.amount })).status, 200);
  kit.it.world.pass(30);
  assert.equal((await kit.it.page.api('POST', '/api/results/read')).status, 200);

  const goes = /New ones take the place of “The late lunch” and “The empty chair”, which are not filmed\./;
  assert.match(await onPage('create'), goes);
  const { ticket } = await kit.it.begin({ task: 'review-results' });
  const review = { version: 1, generated_at: '2026-01-01T00:00:00Z', headline: 'It brought signups.', versions: [{ hook: ONE, verdict: 'winner', why: 'It brought them.' }], learned: ['A quiet phone makes people ask.'], next: { kind: 'new_scenes', what: 'Two more odd scenes.', scenes: [{ situation: 'He waits alone in the shop.', first_line: 'Is anybody coming?' }] }, caveats: [] };
  const sent = await kit.it.send(ticket, { 'results/review.json': JSON.stringify(review) });
  assert.equal(sent.body.ok, true, sent.text);
  assert.match(await kit.it.next(), /Write new scenes from it, free\. They take the place of “The late lunch” and “The empty chair”, not filmed: ask first whether to keep one\. Call: work \{"what":"write_scenes"\}/);
  assert.match(await onPage('improve'), /Is anybody coming\?.*Write these · free.*New ones take the place of “The late lunch” and “The empty chair”/s);

  // They keep one of the two: it is copied into the new plan, with its name.
  const two = kit.raw().hooks.find((hook) => hook.id === TWO);
  const { text } = await kit.write({ ...fresh(['alone-again']), hooks: [...fresh(['alone-again']).hooks, two] });
  assert.match(text, /The new scenes took the place of “The empty chair”, which was not filmed\./);
  assert.deepEqual((await kit.it.state()).creative.plan.hooks.map((hook) => hook.id), ['alone-again', TWO]);
  const after = await onPage('improve');
  assert.match(after, /Is anybody coming\?/);
  assert.doesNotMatch(after, /Write these/);
});

test('a scene called as Windows calls something of its own gets a name a file can have, and the next work of that business opens', { skip }, async () => {
  const { placeIn } = await import('../server/helper/mirror.mjs');
  const raw = fresh(['aux', 'con']);
  const read = kit.read.planOf(raw).hooks.map((hook) => hook.id);
  assert.deepEqual(read, ['aux-1', 'con-2']);

  const { ticket } = await kit.it.begin({ task: 'plan-creatives', from: 'formats' });
  const drafts = (ids) => ids.map((id) => ({ path: `creative/draft/${id}.mp4`, data: kit.made.cut, type: 'video/mp4' }));
  await assert.rejects(kit.it.upload(ticket, drafts(['aux', 'con'])), /does not send creative\/draft\/aux\.mp4/);
  const uploads = await kit.it.upload(ticket, drafts(read));
  const sent = await kit.it.send(ticket, { 'creative/plan.json': JSON.stringify(raw), ...Object.fromEntries(read.map((id) => [`creative/draft/${id}.json`, JSON.stringify(kit.record(raw, id, kit.made.cut, { draft: true, sketch: true }))])) }, { uploads });
  assert.equal(sent.body.ok, true, sent.text);

  // What the next work brings to their computer is what the helper takes, to the last file.
  const next = await kit.it.begin({ task: 'revise-creatives', message: 'Shorter.' });
  const { files } = (await kit.it.helper(next.ticket, 'GET', '/helper/job')).body;
  assert.ok(files.some(({ path }) => path === 'creative/plan.json'));
  for (const { path } of files) assert.ok(placeIn('/nowhere/at/all', path), path);
  await kit.it.agent('POST', `/api/runs/${next.run.id}/cancel`);

  const ads = await kit.it.begin({ task: 'research-ads' });
  const refused = await kit.it.send(ads.ticket, { 'ads/nul.json': '{}' });
  assert.match(refused.text, /does not write ads\/nul\.json/);
  await kit.it.agent('POST', `/api/runs/${ads.run.id}/cancel`);
});
