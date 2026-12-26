import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-runs-test-'));
process.env.OPENADSTUDIO_HOME = dir;
delete process.env.UPLOAD_POST_API_KEY;
delete process.env.FAL_KEY;
globalThis.fetch = async () => {
  throw new Error('no network in tests');
};

// A Codex that starts nothing: with its settings it does what the real one did (codex-cli 0.179.0, 23 Dec 2026), which is
// to join them with the entry it is told, and to refuse the two that cannot be one.
const codexHome = join(dir, 'codex');
const bin = join(dir, 'bin');
for (const folder of [codexHome, bin]) mkdirSync(folder);
writeFileSync(
  join(bin, 'codex'),
  `#!${process.execPath}
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('codex-cli 0.179.0'); process.exit(0); }
if (args[0] === 'login') { console.log('Logged in using ChatGPT'); process.exit(0); }
const settings = readFileSync(join(process.env.CODEX_HOME, 'config.toml'), 'utf8');
const refuse = (why) => { console.error(why); process.exit(1); };
for (const name of ['openadstudio', 'openads']) {
  const entry = settings.split('[mcp_servers.' + name + ']')[1];
  const whole = args.some((arg) => arg.startsWith('mcp_servers.' + name + '={'));
  if (whole && /^url = /m.test(entry ?? '')) refuse('Error loading config.toml: url is not supported for stdio in \`mcp_servers.' + name + '\`');
  if (!whole && entry === undefined) refuse('Error loading config.toml: invalid transport in \`mcp_servers.' + name + '\`');
}
if (/^broken/m.test(settings)) refuse('warning: nothing to see\\nError loading config.toml: unknown variant \`x\` in ' + join(require('node:os').homedir(), 'settings') + '\\n    at line 3');
writeFileSync(join(process.cwd(), 'business.json'), JSON.stringify({ name: 'Acme', url: 'https://acme.example', one_liner: 'Invoices by photo.' }));
console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Done.' } }));
`
);
chmodSync(join(bin, 'codex'), 0o755);
writeFileSync(join(bin, 'claude'), `#!${process.execPath}\nconsole.log('{"loggedIn":false}');\n`);
chmodSync(join(bin, 'claude'), 0o755);
process.env.CODEX_HOME = codexHome;
process.env.PATH = `${bin}${delimiter}${process.env.PATH ?? ''}`;

const { ensureDir, readJson, writeJson } = await import('../server/config.mjs');
const { activeRun, getRun, listRuns, startRun } = await import('../server/runs.mjs');
globalThis.document ??= { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} } };
globalThis.window ??= { addEventListener() {}, scrollTo() {}, location: { hash: '' } };
globalThis.localStorage ??= { getItem: () => null, setItem() {} };
globalThis.location ??= { hash: '' };
const { failureText } = await import('../web/core.js');
const { whyOf } = await import('../server/agent.mjs');
const { saveInputs } = await import('../server/workspace.mjs');

after(() => rmSync(dir, { recursive: true, force: true }));

test('a run whose panel was killed is over for who asks for it alone, as it is in the list', () => {
  const file = (id) => join(ensureDir(join(dir, 'runs')), `${id}.json`);
  const run = (id, more) => writeJson(file(id), { id, task: 'plan-creatives', title: 'Ad plan', workspace: 'default', status: 'running', started_at: `2026-12-0${id.at(-1)}T10:00:00.000Z`, ...more });
  run('abc123-000001');
  // The plan was written, and only the free work after it was cut short.
  run('abc123-000002', { settling: true, summary: 'Three scenes.' });
  run('abc123-000003', { status: 'cancelled', stopped_by: 'agent' });

  const dead = getRun('abc123-000001').run;
  assert.deepEqual([dead.status, dead.error], ['failed', 'OpenAdStudio was closed while this run was in progress.']);
  assert.equal(readJson(file('abc123-000001')).status, 'failed', 'whoever waits for it is not told to wait again');
  const cut = getRun('abc123-000002').run;
  assert.equal(cut.status, 'succeeded');
  assert.match(cut.summary, /^Three scenes\.\n\nOpenAdStudio was closed before it finished/);
  assert.equal(getRun('abc123-000003').run.status, 'cancelled');
  assert.deepEqual(listRuns().map((item) => item.status), ['cancelled', 'succeeded', 'failed']);
  assert.equal(getRun('abc123-000009'), null);
});

test('the web version pasted in the owner’s Codex stops no run of this panel, and one that does not start says what Codex wrote', { skip: process.platform === 'win32' ? 'the stand-in is a script' : false }, async () => {
  saveInputs({ url: 'https://acme.example' });
  writeJson(join(dir, 'settings.json'), { engine: 'codex' });
  const run = async (settings) => {
    writeFileSync(join(codexHome, 'config.toml'), settings);
    const { id } = await startRun({ task: 'research-business' });
    while (activeRun()) await new Promise((done) => setTimeout(done, 20));
    return getRun(id).run;
  };
  const web = 'url = "https://openadstudio.example.com/mcp"\n';
  for (const settings of ['', ...['openadstudio', 'openads'].flatMap((name) => [`[mcp_servers.${name}]\ncommand = "node"\n`, `[mcp_servers.${name}-web]\n${web}`, `[mcp_servers.${name}]\n${web}`])]) {
    const made = await run(settings);
    assert.deepEqual([made.engine, made.status, made.error], ['codex', 'succeeded', null], settings);
  }
  // Their settings are theirs to put right, so the one line that says how is told, and nothing else of what it printed.
  const failed = await run('broken = true\n');
  assert.equal(failed.status, 'failed');
  const said = 'Codex stopped with an error before it finished. It wrote: Error loading config.toml: unknown variant `x` in ~/settings';
  assert.equal(failureText(failed), `${said}.`);
  assert.equal(whyOf(failed), `${said}.`);
});
