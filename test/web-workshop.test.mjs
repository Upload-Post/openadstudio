// The web version with a workshop (server/workshop), from the site of a business to a finished video, by an agent that has no
// computer: one that comes in with a personal key and has nothing but the tools of `/mcp`. The gateway, the process of the
// person, the workshop and its programs are the real ones, with the ffmpeg of this computer; Upload-Post and fal are made
// up (scripts/fake-services.mjs), and so is what the agent thinks.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { AD, BUSINESS, PATTERNS, SITE, drive, pathIn, pause, sha } from './fixtures/web-panel/drive.mjs';
import { agentWithKey } from './fixtures/web-workshop/agent.mjs';

/** Whether there is an ffmpeg for it, asked in a program of its own: nothing of server/ may be loaded before `drive`. */
const { lacking } = await import('./fixtures/web-whole/programs.mjs');

describe('an agent with no computer, from the site of a business to a finished video', { skip: lacking() }, () => {
  let it;
  let agent;
  let plan;
  const SCENE = 'quiet-phone';
  before(async () => {
    it = await drive({ services: { filmSeconds: 3600 }, workshop: {} });
    agent = await agentWithKey({ url: it.url, page: it.page });
    const { planOf, scene } = await import('./fixtures/web-helper/business.mjs');
    plan = { ...planOf({ ...scene(SCENE), follows: AD.id }), landing_url: 'https://canoe.example/' };
    await it.page.api('PUT', '/api/workspace/inputs', SITE);
  });
  after(() => it?.close());
  const until = async (there, what, ms = 60_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await pause(100)) {
      const got = await there();
      if (got) return got;
    }
    throw new Error(`It never came: ${what}`);
  };
  const onServer = (path) => readFileSync(join(it.ws, path));
  /** What the page plays, from wherever it is sent. */
  const played = async (path) => sha(Buffer.from(await (await it.page.go(path)).arrayBuffer()));

  test('it has two more tools, the page says that nothing has to be installed, and work says how to begin', async () => {
    const tools = await agent.tools();
    assert.deepEqual(tools.filter(({ name }) => name.startsWith('workshop')).map(({ name, annotations }) => [name, annotations.readOnlyHint === true]), [['workshop', true], ['workshop_write', false]]);
    assert.doesNotMatch(`${agent.instructions}${JSON.stringify(tools)}`, /openadstudio-helper on this computer|openadstudio-helper, on this computer/);
    assert.equal((await it.state()).cloud.workshop, true);
  });

  test('the business and the ads of others: it reads the brief whole, writes what it is asked, and hands it over', async () => {
    const business = await agent.take({ what: 'research_business' });
    assert.match(business.said, /^.*Now call: workshop \{"action":"begin","ticket":"/);
    assert.doesNotMatch(business.said, /openadstudio-helper|npx/, 'there is nothing to install');
    assert.match(business.brief, /kept by OpenAdStudio, in a copy of the business/);
    assert.doesNotMatch(business.brief, /this computer|openadstudio-web|openadstudio-helper/);
    await business.write('business.json', BUSINESS);
    await business.write('business.md', '# Canoe\n');
    assert.match((await business.send('Read their site.')).text, /^Done: /);
    assert.deepEqual(JSON.parse(onServer('business.json')).name, 'Canoe');

    await it.agent('POST', '/api/workspace/competitors', { name: 'Kayak', url: 'https://kayak.example' });
    const ads = await agent.take({ what: 'find_ads' });
    await ads.write('ads/kayak-01.json', AD);
    await ads.write('patterns.json', PATTERNS);
    await ads.write('patterns.md', '# Patterns\n');
    assert.match((await ads.send('One ad.')).text, /^Done: /);
    assert.equal((await it.state()).workspace.ads.length, 1);
  });

  test('the scene: what it draws comes back as pictures, a draft is cut, and all of it is on the page', async () => {
    const work = await agent.take({ what: 'write_scenes' });
    // A mistake first, which the check names and the agent puts right without writing it all again.
    await work.write('creative/plan.json', JSON.stringify(plan, null, 1).replace('"kind": "room"', '"kind": "submarine"'));
    await work.writes({ action: 'edit', path: 'creative/plan.json', old: '"submarine"', new: '"room"' });
    const checked = await work.long({ action: 'check' });
    assert.match(checked.text, /creative\/preview\/quiet-phone\.png/);
    assert.deepEqual(checked.pictures.map(({ type }) => type), ['image/jpeg']);
    assert.ok(checked.pictures[0].bytes.length > 10_000);
    const draft = await work.long({ action: 'draft' });
    assert.match(draft.text, /1 draft is cut\. Nothing was paid\./);
    assert.equal(draft.pictures.length, 1);
    assert.match((await work.send('One scene for you.')).text, /^Done: /);
    const { creative, active_run: active } = await it.state();
    assert.deepEqual([creative.plan.hooks.map(({ id }) => id), active, creative.films[SCENE].sketch, creative.drafts[SCENE].current], [[SCENE], null, true, true]);
    assert.equal(await played(`/creative/draft/${SCENE}.mp4`), sha(onServer(`creative/draft/${SCENE}.mp4`)));
    assert.equal(it.world.calls({ service: 'fal' }).length, 0);
  });

  test('once it is filmed the video is finished with nobody there, and the agent that waited is told of it', async () => {
    await it.page.connectFal('ana');
    const asked = await agent.call('film', { scenes: [SCENE] });
    const { question } = JSON.parse(/Then call wait with (\{"question":"[0-9a-f]+"\})/.exec(asked.text)[1]);
    const { asks } = await it.state();
    const yes = await it.page.api('POST', `/api/asks/${question}`, { approve: true, amount: asks.find(({ id }) => id === question).amount });
    assert.equal(yes.status, 200, yes.text);
    await until(() => it.world.calls({ service: 'fal', what: 'submit_jobs' }).length === 1, 'fal to be asked');
    it.world.films();
    const made = await until(async () => {
      const { creative } = await it.state();
      return creative.videos.find(({ hook, current }) => hook === SCENE && current);
    }, 'the video');
    assert.equal(made.sha256, sha(onServer(`creative/out/${SCENE}.mp4`)));
    const { runs, creative, active_run: active } = await it.state();
    assert.deepEqual([runs[0].task, runs[0].status, runs[0].engine, active, creative.to_finish], ['finish-creatives', 'succeeded', 'openads', null, []]);
    assert.deepEqual(it.world.state().people.ana.fal.jobs.length, 1, 'filmed once');
    assert.match((await agent.call('status')).text, /NEXT: .*second_opinion/);
    assert.equal(it.printed(), '');
  });

  test('the second opinion: it is given the frames of the video as pictures, and what it writes is on the page', async () => {
    const look = await agent.take({ what: 'second_opinion' });
    assert.match(look.brief, /creative\/judge\//);
    const sheet = /creative\/judge\/[a-z0-9-]+\.(?:png|jpg)/.exec(`${look.begun.text}\n${look.brief}`)?.[0];
    if (sheet) assert.ok((await look.reads({ action: 'read', path: sheet })).pictures.length === 1, 'a picture is read as one');
    await look.write('creative/judge.json', { kind: 'acted', version: 3, read: { checks: [SCENE], watch: [], sound: [] }, versions: [{ hook: SCENE, scores: { stop: 8, acting: 8, clear: 8, ending: 8 }, keeps_watching: true, up: [], down: [], must_fix: [], for_the_planner: [] }], best: SCENE, summary: 'It holds.', to_record: [] });
    const sent = await look.send('I would launch it.');
    assert.match(sent.text, /^Done: /);
    assert.equal((await it.state()).judge.best, SCENE);
  });

  test('a ticket of nobody, or of somebody else, opens nothing, and nothing it was told says where anything is', async () => {
    const none = await agent.use('workshop', { action: 'begin', ticket: `000000000000-${'a'.repeat(20)}` });
    assert.deepEqual([none.failed, /^That is no ticket of theirs/.test(none.text)], [true, true]);
    const old = await agent.use('workshop', { action: 'begin', ticket: `${it.id}-${'a'.repeat(20)}` });
    assert.equal(old.failed, true, old.text);
    assert.match(old.text, /work/);
    for (const text of agent.heard) assert.equal(pathIn(text, { scratch: it.scratch }), null);
    // Nothing of what was done stays longer than it has to: each work has a folder that only it can open.
    for (const name of readdirSync(join(it.shop.dir, 'work'))) assert.ok(/^[0-9a-f]{12}-[0-9a-f]{32}$/.test(name) && !name.includes(it.id), name);
    assert.ok(existsSync(join(it.shop.dir, 'work')));
    assert.deepEqual(it.shop.said, []);
  });
});
