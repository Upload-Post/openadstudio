// The workshop is one machine for everybody: what one agent does there, by mistake or on purpose, is noticed by nobody else.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { SITE, drive } from './fixtures/web-panel/drive.mjs';
import { agentWithKey } from './fixtures/web-workshop/agent.mjs';

const { lacking } = await import('./fixtures/web-whole/programs.mjs');

describe('what one agent does to the workshop', { skip: lacking() }, () => {
  const MOST = 40;
  let it;
  let grok;
  let calls = 0;
  /** One call of the workshop, counted: there is room for so many a minute. */
  const use = (agent, args) => ((calls += 1), agent.use('workshop', args));
  const madeUp = () => `${it.id}-${Array.from({ length: 20 }, () => 'abcdefghjkmnpqrstvwxyz0123456789'[Math.floor(Math.random() * 32)]).join('')}`;
  /** Asks for a piece of work and begins it: its ticket, and what the workshop said. */
  const begins = async () => {
    const { text } = await grok.call('work', { what: 'research_business' });
    const ticket = /"ticket":"([^"]+)"/.exec(text)[1];
    return { ticket, run: (await it.state()).active_run, said: await use(grok, { action: 'begin', ticket }) };
  };
  before(async () => {
    // Three wrong tickets of one address, and it is not listened to for five minutes: here all of them come from this computer.
    it = await drive({ workshop: {}, limits: { workshop: { most: MOST, seconds: 60 }, refused: { most: 3, seconds: 300 } } });
    grok = await agentWithKey({ url: it.url, page: it.page });
    await it.page.api('PUT', '/api/workspace/inputs', SITE);
  });
  after(() => it?.close());

  test('a ticket that was made up opens nothing there, and holds nobody back', async () => {
    for (let index = 0; index < 6; index += 1) {
      const said = await use(grok, { action: 'begin', ticket: madeUp() });
      assert.deepEqual([said.status, said.failed], [200, true]);
      assert.match(said.text, /^That is no ticket of theirs, or it was over long ago\. Call work for one/);
    }
    assert.match((await use(grok, { action: 'begin', ticket: `000000000000-${'a'.repeat(20)}` })).text, /^That is no ticket of theirs/, 'nor one of somebody else');
    assert.deepEqual(it.shop.shop.works(), [], 'no program was begun');
    const { said, run } = await begins();
    assert.equal(said.failed, false, said.text);
    assert.equal(it.shop.shop.works().length, 1);
    await it.page.api('POST', `/api/runs/${run.id}/cancel`, {});
  });

  test('one that was stopped goes on asking for a moment, and that is nobody trying tickets', async () => {
    const { ticket, run, said } = await begins();
    assert.equal(said.failed, false, said.text);
    await it.page.api('POST', `/api/runs/${run.id}/cancel`, {});
    for (let index = 0; index < 5; index += 1) {
      const over = await use(grok, { action: 'begin', ticket });
      assert.equal(over.failed, true);
      assert.doesNotMatch(over.text, /no ticket of theirs|too many/);
    }
    const next = await begins();
    assert.equal(next.said.failed, false, next.said.text);
    await it.page.api('POST', `/api/runs/${next.run.id}/cancel`, {});
  });

  test('one that calls it over and over is told to wait, with its other agents, and goes on with everything else', async () => {
    const hermes = await agentWithKey({ url: it.url, page: it.page, name: 'Hermes' });
    while (calls < MOST) assert.doesNotMatch((await use(grok, { action: 'begin', ticket: madeUp() })).text, /too many/);
    for (const agent of [grok, hermes]) {
      const said = await use(agent, { action: 'begin', ticket: madeUp() });
      assert.deepEqual([said.status, said.failed], [200, true]);
      assert.match(said.text, /^That is too many calls at once\. Try again in \d+ seconds: nothing you wrote is lost\.$/);
    }
    assert.match((await grok.call('status')).text, /NEXT: /);
    assert.equal((await it.page.api('GET', '/api/state')).status, 200);
    assert.deepEqual(it.shop.said, []);
  });
});
