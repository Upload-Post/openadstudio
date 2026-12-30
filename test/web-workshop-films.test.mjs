// What comes after a film in the web version with a workshop (server/workshop): it is cut by itself the moment it comes, with
// nobody there, and what goes wrong with that. The same programs as in web-workshop.test.mjs, on a server of their own.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { AD, drive, pause, research } from './fixtures/web-panel/drive.mjs';
import { agentWithKey } from './fixtures/web-workshop/agent.mjs';

const { lacking } = await import('./fixtures/web-whole/programs.mjs');

describe('a film that is ready is finished by itself, and what goes wrong with it is said', { skip: lacking() }, () => {
  let it;
  let agent;
  before(async () => {
    it = await drive({ services: { filmSeconds: 0.2 }, workshop: {} });
    agent = await agentWithKey({ url: it.url, page: it.page, name: 'ChatGPT' });
    await research(it);
    await it.page.connectFal('ana');
  });
  after(() => it?.close());
  const until = async (there, what, ms = 60_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await pause(80)) {
      const got = await there();
      if (got) return got;
    }
    throw new Error(`It never came: ${what}. ${JSON.stringify((await it.state()).runs.slice(0, 3).map(({ task, status, error }) => [task, status, error]))} ${it.said.concat(it.shop.said).join(' | ')}`);
  };
  /** Puts a plan with one scene there, its sketch drawn, and films it. `written`: what happens in between. */
  async function filmed(id, { written = () => {}, ...change } = {}) {
    const { planOf, scene } = await import('./fixtures/web-helper/business.mjs');
    const work = await agent.take({ what: 'write_scenes' });
    await work.write('creative/plan.json', { ...planOf({ ...scene(id, change), follows: AD.id }), landing_url: 'https://canoe.example/' });
    await work.long({ action: 'check' });
    assert.match((await work.send('One.')).text, /^Done: /);
    await written();
    const asked = await agent.call('film', { scenes: [id] });
    const { question } = JSON.parse(/Then call wait with (\{"question":"[0-9a-f]+"\})/.exec(asked.text)[1]);
    const { asks } = await it.state();
    assert.equal((await it.page.api('POST', `/api/asks/${question}`, { approve: true, amount: asks.find((one) => one.id === question).amount })).status, 200);
    return question;
  }
  const finishes = async () => (await it.state()).runs.filter(({ task }) => task === 'finish-creatives');

  test('the agent that waits for the film is told that the video is made, and nobody was asked to do anything', async () => {
    const question = await filmed('quiet-phone');
    let { text } = await agent.call('wait', { question });
    const more = () => /\bwait (?:with )?(\{"(?:run|question)":"[^"]+"\})/i.exec(text)?.[1];
    const waits = async () => {
      for (let turn = 0; turn < 12 && more(); turn += 1) ({ text } = await agent.call('wait', JSON.parse(more())));
    };
    await waits();
    assert.match(text, /OpenAdStudio cuts it now, by itself and for nothing\. Call status/);
    ({ text } = await agent.call('status'));
    assert.match(text, /NEXT: .*Call: wait \{"run":"/, 'it began the moment the film came');
    await waits();
    const { creative } = await it.state();
    assert.equal(creative.videos.find(({ hook }) => hook === 'quiet-phone')?.current, true, text);
    // In the image of the workshop its words are heard too, by the user that does that work: the captions go on them.
    assert.deepEqual(creative.unheard, process.env.OPENADSTUDIO_WHISPER_MODEL ? [] : ['quiet-phone']);
    const step = (await agent.call('status')).text;
    assert.match(step, /NEXT: .*second_opinion/);
    assert.doesNotMatch(step, /follow the script/, 'cut again by one that hears no words, its captions would be where they are');
    assert.deepEqual((await finishes()).map(({ status, engine }) => [status, engine]), [['succeeded', 'openads']]);
  });

  test('one the owner stops is not begun again by itself, and the agent can finish it when they want it', async () => {
    await filmed('late-call', { name: 'The late call', place: 'A garage at night.' });
    const run = await until(async () => (await finishes()).find(({ status }) => status === 'running'), 'the finish to begin');
    assert.equal((await it.page.api('POST', `/api/runs/${run.id}/cancel`, {})).status, 200);
    await until(async () => (await finishes()).find(({ id, status }) => id === run.id && status === 'cancelled'), 'it to stop');
    await pause(1500);
    assert.equal((await finishes()).length, 2, 'the server looks four times a second, and leaves it alone');
    assert.deepEqual((await it.state()).creative.to_finish, ['late-call']);
    const step = (await agent.call('status')).text;
    assert.match(step, /NEXT: .*Call: work \{"what":"finish"\}/);
    const { text } = await agent.call('work', { what: 'finish' });
    const { ticket } = JSON.parse(/Now call: workshop (\{.*?\})/.exec(text)[1]);
    let said = await agent.call('workshop', { action: 'begin', ticket });
    while (/^Still at work/.test(said.text)) said = await agent.call('workshop', { action: 'wait', ticket });
    assert.match(said.text, /^1 video is finished/);
    assert.deepEqual((await it.state()).creative.to_finish, []);
  });

  test('with the workshop shut it is said on the page, tried again later, and never paid for twice', async () => {
    await filmed('open-door', { name: 'The open door', place: 'A shop with its door open.', written: () => it.shop.shop.close() });
    const run = await until(async () => (await finishes()).find(({ status }) => status === 'failed'), 'it to be given up', 90_000);
    assert.equal(run.error, 'What cuts the videos stopped halfway.');
    const { creative } = await it.state();
    assert.deepEqual(creative.to_finish, ['open-door']);
    assert.equal(it.world.state().people.ana.fal.jobs.length, 3);
    // Not at once: whatever shut it may last.
    await until(() => {
      const wakes = Date.parse(it.gate.store.get(it.id).wake_at) - Date.now();
      return wakes > 5 * 60_000 && wakes <= 11 * 60_000;
    }, 'the clock to be set for ten minutes later');
    const { text } = await agent.call('work', { what: 'write_scenes' });
    const said = await agent.use('workshop', { action: 'begin', ticket: /"ticket":"([^"]+)"/.exec(text)[1] });
    assert.match(said.text, /^What draws and cuts the videos does not answer now\./);
  });
});
