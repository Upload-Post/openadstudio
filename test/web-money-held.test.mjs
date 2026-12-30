// A film that fal has and OpenAdStudio does not: the server was started again while it was asked for or made, or the person
// pressed Stop. What the page and their agent say of it is what fal was really asked for, nobody is told that nothing was
// spent when something may have been, and the film finds its scene when it comes, whatever was written meanwhile.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { noFfmpeg, openKit, pause } from './fixtures/web-panel/kit.mjs';

const skip = noFfmpeg();
let kit;
let page;

before(async () => {
  if (skip) return;
  // fal is at a film until it is told that it is made (`films`).
  kit = await openKit({ scenes: 4, services: { filmSeconds: 600 } });
  await kit.write();
  await kit.connectFal();
  page = await kit.open();
});
after(async () => {
  page?.close();
  await kit?.it.close();
});

const world = () => kit.it.world;
const calls = (what) => world().calls({ service: 'fal', what }).length;
/** Asks for the film of a scene and waits until fal is asked `what`; `slow` keeps it from answering for that long. */
async function filming(scene, what, { slow = 0 } = {}) {
  const had = calls(what);
  if (slow) world().fault({ service: 'fal', where: what, kind: 'slow', ms: slow, times: 1 });
  const { status, body, text } = await kit.film([scene]);
  assert.equal(status, 201, text);
  await kit.when(() => calls(what) > had, what);
  return body.run.id;
}
/** The server ends right then and another starts. Answers the run as it is told of from then on. */
async function restarted(id) {
  await pause(40);
  await kit.kill();
  world().clear();
  const { runs } = await kit.back();
  return runs.find((run) => run.id === id);
}
const onPage = async (view, where) => {
  await page.look();
  await page.go(view);
  return page.words(where);
};
/** What Activity says of the last run. */
async function lastRun() {
  await onPage('activity', 'main');
  await page.one('.run-list button').fire('click');
  await page.settle();
  return page.words('.run-detail');
}
const film = async (scene) => (await kit.it.state()).creative.films[scene];
/** Asks for a film and presses Stop right when fal is taking it. */
async function stopped(scene) {
  const id = await filming(scene, 'submit_jobs', { slow: 700 });
  await pause(60);
  assert.equal((await kit.it.page.api('POST', `/api/runs/${id}/cancel`, {})).status, 200);
  const { run } = await kit.it.until(id);
  assert.equal(run.status, 'cancelled');
  world().clear();
}

test('a restart before fal was asked for the film promises no film', { skip }, async () => {
  const [scene] = kit.ids;
  const run = await restarted(await filming(scene, 'estimate_cost', { slow: 1500 }));
  assert.equal(run.error, 'OpenAdStudio was restarted before it asked fal for the film.');
  assert.match(await kit.it.next(), /^The last filming failed: OpenAdStudio was restarted before it asked fal for the film\. /);
  assert.match(await lastRun(), /OpenAdStudio was restarted before it asked fal for the film\. What was made is kept\./);
  assert.equal((await film(scene)).doubt, undefined);
});

test('a restart while fal is being asked says that nobody knows, and the next try pays for nothing without a word', { skip }, async () => {
  const [scene] = kit.ids;
  const run = await restarted(await filming(scene, 'submit_jobs', { slow: 900 }));
  assert.equal(run.error, 'OpenAdStudio was restarted while it was asking fal for the film, and fal may have begun it.');
  assert.equal((await film(scene)).doubt, 'asked');
  assert.match(await lastRun(), /asking fal for the film, and fal may have begun it\./);
  assert.match(await onPage('create', '.guide'), /fal was asked for it before and never answered\. If it had begun, you are told before anything more is paid\./);
  assert.match(await kit.it.next(), /fal was asked to film “The quiet phone” and never answered\. If it had begun, they are told before anything more is paid/);
  assert.doesNotMatch(await kit.it.status(), /Nothing was paid/);
  // The call the old process never heard the answer of gets there: fal has a film nobody here knows of.
  await kit.when(() => kit.fal().jobs.length === 1, 'fal took it');
  const { body } = await kit.ask({ what: 'film', hooks: [scene] });
  assert.match(body.ask.line, /fal was asked for it before and never answered: if it had begun, you are told before anything more is paid\./);
  await kit.yes(body.ask);
  const { run: second } = await kit.it.until((await kit.it.state()).runs[0].id);
  assert.match(second.error, /may be paid for already\. Nothing was asked this time/);
  assert.equal(kit.fal().jobs.length, 1);
});

test('one that is stopped when fal has it already is not told as if nothing had happened', { skip }, async () => {
  const scene = kit.ids[1];
  await stopped(scene);
  // fal was told to stop and says that it did, which is no word of what it charges: the stand-in charges all of it.
  assert.equal(kit.fal().jobs.at(-1).status, 'cancelled');
  assert.deepEqual([(await film(scene)).doubt, (await film(scene)).held], ['stopped', undefined]);
  assert.deepEqual(kit.ledger(), []);
  await onPage('create', '.guide');
  for (const at of [0, 1]) {
    const tick = page.all('.vcard-tick input')[at];
    tick.checked = at === 1;
    await tick.fire('change');
  }
  assert.match(page.words('.guide'), /You stopped “The late lunch” while fal was filming, and fal may charge for that too\. Filming “The late lunch” again is paid on top, never more than \$/);
  assert.ok(page.find('Film 1 video again'));
  assert.match(await lastRun(), /You stopped it\. fal had it already and was told to stop\. It may charge for it all the same\./);
  assert.match(await kit.it.status(), /late-lunch “The late lunch”: stopped while fal filmed it, which may be charged for: about \$/);
  const { body } = await kit.ask({ what: 'film', hooks: [scene] });
  assert.match(body.ask.line, /You stopped it while fal was filming, and fal may charge for that too: this is paid on top\./);
  // Asked for again, there is one that fal has and nothing left in doubt.
  const again = calls('wait_for_jobs');
  assert.equal((await kit.yes(body.ask)).body.done, true);
  await kit.when(() => calls('wait_for_jobs') > again, 'fal to have it');
  world().films();
  assert.equal((await kit.it.until((await kit.it.state()).runs[0].id)).run.status, 'succeeded');
  assert.deepEqual([(await film(scene)).filmed, (await film(scene)).doubt], [true, undefined]);
});

test('one that fal goes on with after a Stop comes by itself, and is paid for once', { skip }, async () => {
  const scene = kit.ids[2];
  const paid = kit.ledger().length;
  world().fault({ service: 'fal', where: 'cancel_job', kind: 'refuse', times: 9 });
  await stopped(scene);
  assert.deepEqual([(await film(scene)).doubt, (await film(scene)).held], ['stopped', true]);
  assert.match(await kit.it.status(), /empty-chair “The empty chair”: stopped, and fal has not said yet that it did/);
  world().films();
  await kit.it.inside('POST', 'due', {});
  assert.deepEqual([(await film(scene)).filmed, (await film(scene)).doubt], [true, undefined]);
  assert.deepEqual(kit.ledger().slice(paid).map(({ kind, versions }) => [kind, versions]), [['take', [scene]]]);
});

test('new scenes are written beside the one fal is still filming, which gets its film when it comes', { skip }, async () => {
  const scene = kit.ids[3];
  const had = calls('wait_for_jobs');
  const id = await filming(scene, 'wait_for_jobs');
  // Counted before the server ends: the one that starts after it asks fal for the film as well.
  assert.equal(calls('wait_for_jobs'), had + 1);
  const run = await restarted(id);
  assert.match(run.error, /^OpenAdStudio was restarted while fal was filming\. The film comes by itself/);
  const other = structuredClone(kit.plan);
  other.hooks = [{ ...other.hooks[0], id: 'brand-new', name: 'The brand new one', place: 'A bakery at dawn.' }];
  await kit.write(other);
  assert.deepEqual(kit.raw().hooks.map((hook) => hook.id), ['brand-new', kit.ids[1], kit.ids[2], scene]);
  // Its name stays its own too: a new scene called like it would take the film for its own.
  const { ticket } = await kit.it.begin({ task: 'plan-creatives', from: 'formats' });
  const same = { ...other, hooks: [{ ...other.hooks[0], id: scene }] };
  const checked = await kit.it.helper(ticket, 'POST', '/helper/check', { plan: same });
  assert.match(JSON.stringify(checked.body.problems), /The id `old-diary` belongs to an ad or a video that is there already/);
  await kit.it.page.api('POST', `/api/runs/${(await kit.it.state()).active_run.id}/cancel`, {});

  world().films();
  await kit.it.inside('POST', 'due', {});
  const { creative } = await kit.it.state();
  assert.equal(creative.films[scene].filmed, true);
  assert.ok(creative.to_finish.includes(scene), 'and what is left of it is its finish');
  assert.match(await kit.it.next(), /filmed\. You are the editor: cut the first one into the finished ad yourself/);
  assert.equal(kit.ledger().filter(({ versions }) => versions.includes(scene)).length, 1);
});
