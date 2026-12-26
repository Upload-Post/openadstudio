// What counts, in the web version: the real gateway and one person's real process (fixtures/web-panel/drive.mjs), and the
// tools an agent has there (server/mcp.mjs). The story is in fixtures/conversions/story.mjs; here the owner asks for the
// code with a button of the page, and gives their yes there too.
import assert from 'node:assert/strict';

import { SHOP, businessOf } from './fixtures/conversions/shop.mjs';
import { shop } from './fixtures/conversions/story.mjs';
import { drive, pathIn } from './fixtures/web-panel/drive.mjs';

/** The tools as the agent has them: what the door does with each call. */
async function toolsOf(it) {
  const { answerOf, toolbox } = await import('../server/mcp.mjs');
  const ask = async (method, path, body, { signal, headers } = {}) => answerOf(await it.gate.people.callPerson(it.id, method, path, body, { signal, headers: { ...headers, 'x-openads-by': 'agent', 'x-openads-agent': 'Claude Code' } }));
  const box = toolbox({ ask, web: { url: it.url }, client: { name: 'Claude Code', kind: 'claude-code' }, memory: {}, waitMs: 8000 });
  return async (name, args) => {
    const { content, isError } = await box.use(name, args);
    assert.equal(pathIn(content[0].text, it), null, 'nobody is told where anything is on the server');
    return { text: content[0].text, failed: isError === true };
  };
}

shop('in the web version', async () => {
  // Their ad account has a pixel that never heard anything.
  const it = await drive({ who: 'ben' });
  const folder = await businessOf(it.folder, SHOP);
  const use = await toolsOf(it);
  const api = async (method, path, body) => {
    const answer = await it.page.api(method, path, body);
    assert.ok(answer.status < 300, answer.text);
    return answer.body;
  };
  const through = async (said) => {
    for (let run = /Call: wait (\{"run":"[^"]+"\})/.exec(said); run; ) {
      said = (await use('wait', JSON.parse(run[1]))).text;
      if (!/Call wait again\.$/.test(said)) run = null;
    }
    return said;
  };
  return {
    world: it.world,
    folder,
    use,
    api,
    through,
    async asked() {
      const ask = (task, by = it.page.api) => by('POST', '/api/requests', { task });
      const [{ status, body }, waiting] = [await ask('count-results'), async () => (await api('GET', '/api/state')).requests];
      assert.deepEqual([status, body.request.task, (await waiting()).map(({ task }) => task)], [202, 'count-results', ['count-results']]);
      // It can be taken back; only what is done on their site is asked for this way, and only by them.
      await api('DELETE', `/api/requests/${body.request.id}`);
      assert.deepEqual([(await ask('launch-ads')).status, (await ask('count-results', it.agent)).status, await waiting()], [400, 403, []]);
      assert.equal((await ask('count-results')).status, 202);
      // It is no piece of work of the helper: whoever begins it as one is told what it is.
      const begun = await use('work', { what: 'write_scenes', asked: true });
      assert.match(begun.text, /done on their own site, with no ticket\. Call: conversion \{"action":"see"\}/);
    },
    async approved(name, args) {
      const { text } = await use(name, args);
      const question = JSON.parse(/Then call wait with (\{"question":"[0-9a-f]+"\})/.exec(text)[1]);
      const [shown] = (await api('GET', '/api/state')).asks;
      assert.equal((await api('POST', `/api/asks/${shown.id}`, { approve: true, amount: shown.amount })).done, true);
      const said = await use('wait', question);
      assert.match(said.text, /^They said yes\./);
      await through(said.text);
    },
    async close() {
      assert.equal(it.printed(), '', 'nothing went wrong on the way');
      await it.close();
    },
  };
});
