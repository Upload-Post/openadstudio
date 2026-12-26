// What counts, in the panel of one's own computer: the panel itself, `openadstudio mcp` as Codex starts it, and the services of
// scripts/fake-services.mjs in the place of Upload-Post and TikTok. The story is in fixtures/conversions/story.mjs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

import { SHOP, businessOf, freePort, programsIn } from './fixtures/conversions/shop.mjs';
import { shop } from './fixtures/conversions/story.mjs';

shop('in the local panel', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'openads-conversions-panel-')));
  process.env.OPENADSTUDIO_HOME = join(dir, 'home');
  for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_HELPER']) delete process.env[name];
  const inside = globalThis.fetch;
  globalThis.fetch = (to, options) => {
    if (new URL(to instanceof Request ? to.url : to).hostname !== '127.0.0.1') throw new Error(`Went out: ${to}`);
    return inside(to, options);
  };

  const { startServices } = await import('../scripts/fake-services.mjs');
  const world = await startServices({ folder: join(dir, 'services') });
  // The ad account has no pixel at all: the first one is made for them.
  world.person({ id: 'ben', pixel: null });
  const port = await freePort();
  Object.assign(process.env, world.env, { UPLOAD_POST_API_KEY: 'up-key-ben', OPENADSTUDIO_BRAND: 'off', OPENADSTUDIO_PORT: String(port), PATH: `${programsIn(dir)}:${process.env.PATH}` });

  const folder = await businessOf(process.env.OPENADSTUDIO_HOME, SHOP);
  const { startServer } = await import('../server/index.mjs');
  const { announcePanel, leavePanel } = await import('../server/instance.mjs');
  const app = await startServer({ port });
  announcePanel(app);

  // The door as Codex opens it. A question of money is answered in the terminal, with the number it says.
  const door = spawn(process.execPath, [fileURLToPath(new URL('../bin/openadstudio.mjs', import.meta.url)), 'mcp'], { cwd: dir, env: process.env, stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = new Map();
  const questions = [];
  const send = (message) => door.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  createInterface({ input: door.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    if (message.method !== 'elicitation/create') return waiting.get(message.id)?.(message);
    questions.push(message.params.message);
    send({ id: message.id, result: { action: 'accept', content: { amount: Number(/type ([\d.]+) to approve/.exec(message.params.message)[1]) } } });
  });
  let count = 0;
  const request = (method, params) => new Promise((resolve) => {
    waiting.set((count += 1), resolve);
    send({ id: count, method, params });
  });
  await request('initialize', { protocolVersion: '2025-06-18', capabilities: { elicitation: {} }, clientInfo: { name: 'codex-mcp-client', version: '1' } });

  const use = async (name, args) => {
    const { result } = await request('tools/call', { name, arguments: args });
    return { text: result.content[0].text, failed: result.isError === true };
  };
  return {
    world,
    folder,
    use,
    async api(method, path, body) {
      const answer = await fetch(`${app.url}${path}`, { method, headers: { 'x-openads-token': app.token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
      const said = await answer.json();
      assert.equal(answer.status < 300, true, JSON.stringify(said));
      return said;
    },
    /** Waits for what OpenAdStudio does by itself, as its words say, until it ends. */
    async through(said) {
      for (let run = /Call: wait (\{"run":"[^"]+"\})/.exec(said); run; ) {
        said = (await use('wait', JSON.parse(run[1]))).text;
        if (!/Call wait again\.$/.test(said)) run = null;
      }
      return said;
    },
    async approved(name, args) {
      const { text, failed } = await use(name, args);
      assert.equal(failed, false, text);
      assert.match(text, /The owner approved it/);
      assert.match(questions.at(-1), /^Turn on /);
    },
    async close() {
      door.kill();
      app.server.closeAllConnections();
      app.close();
      leavePanel();
      await world.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
});
