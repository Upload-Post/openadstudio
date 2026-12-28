// The image of the server (Dockerfile, .dockerignore). Docker is asked for nothing here: the folder it would run in is made
// by what those two files say, and the server, its health check and `openadstudio import` are run in it, with the settings and
// the commands of the image and nothing else of this repository. Whether Docker builds it is not seen by this.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, test } from 'node:test';

import { startServices, visitor } from '../scripts/fake-services.mjs';
import { onTheirComputer } from './fixtures/web-bring/computer.mjs';
import { ROOT, openServer, signInAgent } from './fixtures/web-whole/programs.mjs';

const scratch = mkdtempSync(join(tmpdir(), 'oag-'));
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_STORAGE', 'OPENADSTUDIO_HELPER']) delete process.env[name];
process.env.OPENADSTUDIO_HOME = join(scratch, 'nobody');
const ending = [];
after(async () => {
  for (const end of ending.reverse()) await end();
  rmSync(scratch, { recursive: true, force: true });
});

/** The instructions of the Dockerfile in their order, each `[name, words]`. */
const instructions = readFileSync(join(ROOT, 'Dockerfile'), 'utf8').replace(/^#.*\n/gm, '').replace(/\\\n\s*/g, ' ').split('\n').filter((line) => line.trim()).map((line) => /^(\S+)\s+(.*)$/.exec(line).slice(1));
const said = (name) => instructions.filter(([one]) => one === name).map(([, words]) => words);
const placeOf = (name) => instructions.findIndex(([one]) => one === name);
const settings = Object.fromEntries(said('ENV').flatMap((words) => words.split(/\s+/)).map((one) => one.split('=')));
/** What is copied into it: the files and the folders of this one, by their names. */
const copied = said('COPY').flatMap((words) => words.split(/\s+/).slice(0, -1));
const ignored = readFileSync(join(ROOT, '.dockerignore'), 'utf8').split('\n').filter((line) => line && !line.startsWith('#'));

test('only what the server runs goes into it, and whoever runs it is not root', () => {
  assert.equal(ignored[0], '*', 'nothing goes that is not named');
  assert.deepEqual(ignored.filter((line) => line.startsWith('!')).map((line) => line.slice(1)).sort(), [...copied].sort());
  // The same as the package has, less the voice that is only made on a Mac of somebody's own.
  const { files } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.deepEqual([...copied].sort(), [...files.filter((name) => name !== 'scripts/voice/ming.py'), 'package.json', 'LICENSE'].sort());

  assert.match(said('FROM')[0], /^node:22-/);
  assert.deepEqual(settings, { OPENADSTUDIO_HOST: '0.0.0.0', OPENADSTUDIO_PORT: '4520', OPENADSTUDIO_DATA: '/data' }, 'no secret and no address of anybody is in it');
  assert.deepEqual([said('VOLUME'), said('EXPOSE'), said('USER')], [[settings.OPENADSTUDIO_DATA], [settings.OPENADSTUDIO_PORT], ['node']]);
  // Its folder is given to whoever runs it before it is a volume: what is done to a volume later is lost.
  assert.ok(placeOf('RUN') < placeOf('VOLUME') && placeOf('VOLUME') < placeOf('USER') && placeOf('USER') < placeOf('CMD'));
  // Whatever is run in it can read all that is kept, so no signal opens a debugger in it.
  for (const words of [...said('CMD'), /CMD (\[.*\])$/.exec(said('HEALTHCHECK')[0])[1]]) assert.deepEqual(JSON.parse(words).slice(0, 2), ['node', '--disable-sigusr1']);
  assert.match(said('RUN')[0], new RegExp(`-m 700 -o node -g node ${settings.OPENADSTUDIO_DATA}$`));
});

test('the server runs with that alone: it is well, somebody signs in and their agent gets its work, and a business is imported', async () => {
  const image = join(scratch, 'app');
  mkdirSync(image);
  const goes = (path) => !basename(path).startsWith('.') && !path.endsWith('.log');
  for (const name of copied) cpSync(join(ROOT, name), join(image, name), { recursive: true, filter: goes });
  assert.deepEqual(readdirSync(image).sort(), [...copied].sort());

  const world = await startServices({ folder: join(scratch, 'made-up') });
  ending.push(() => world.close());
  const data = join(scratch, 'd');
  // There is no program besides Node in the image, so none is found here either.
  const env = { ...settings, OPENADSTUDIO_HOST: '127.0.0.1', OPENADSTUDIO_DATA: data, OPENADSTUDIO_SECRET: Buffer.alloc(32, 7).toString('base64'), PATH: join(scratch, 'nothing') };
  const [node, ...command] = JSON.parse(said('CMD')[0]);
  assert.equal(node, 'node');
  const server = await openServer(world, { data, home: join(scratch, 'home'), env: Object.fromEntries(Object.entries(env).filter(([name]) => name !== 'OPENADSTUDIO_PORT')), command, cwd: image });
  ending.push(() => server.stop());
  /** A command of the image, in its folder and with the settings of the server, as `docker exec` runs it. */
  const run = (args) =>
    new Promise((done) => {
      const child = spawn(process.execPath, args, { cwd: image, env: { ...env, HOME: join(scratch, 'home'), OPENADSTUDIO_PORT: new URL(server.url).port, ...world.env }, stdio: ['ignore', 'pipe', 'pipe'] });
      let words = '';
      for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => (words += text));
      child.once('close', (code) => done({ code, words }));
    });
  const [, ...health] = JSON.parse(/CMD (\[.*\])$/.exec(said('HEALTHCHECK')[0])[1]);
  assert.deepEqual(await run(health), { code: 0, words: '' });

  const ana = await visitor(server.url).signIn('ana');
  await ana.open();
  for (const path of ['/app.js', '/styles.css', '/views/create.js']) assert.equal((await ana.go(path)).status, 200, path);
  const agent = await signInAgent(server.url, ana);
  await agent.call('business', { action: 'add', site: 'slotly.example' });
  assert.match(await agent.call('work', { what: 'research_business' }), /\{"ticket":"[^"]+"\}/);
  await agent.call('conversion', { action: 'set', kind: 'signup' });
  assert.match(await agent.call('conversion', { action: 'see' }), /ttq\.load\(/, 'what it is told to do is read from the image too');

  assert.deepEqual(await server.stop(), { code: 0, signal: null }, 'told to stop, it closes by itself');
  assert.equal((await run(health)).code, 1, 'and is not well any more');

  const { home } = await onTheirComputer(join(scratch, 'computer'), { id: 'potluck', site: 'https://potluck.example/', called: 'Potluck', others: 2 });
  const { code, words } = await run([command.find((one) => one.endsWith('.mjs')), 'import', home, '--email', 'ana@example.com']);
  assert.equal(code, 0, words);
  assert.match(words, /“Potluck” \(potluck\.example\) is there now, with 2 scenes, 1 finished video, 2 winning ads and 1 competitor\./);
  await server.start();
  const { businesses } = (await ana.api('GET', '/api/state')).body;
  assert.deepEqual(businesses.map((one) => one.name ?? one.site).sort(), ['Potluck', 'slotly.example']);
});
