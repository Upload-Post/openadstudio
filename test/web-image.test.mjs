// The images of the server and of the workshop (Dockerfile, Dockerfile.workshop, .dockerignore). Docker is asked for nothing
// here: the folder each would run in is made by what those files say, and the server, its health check, `openadstudio import`
// and the workshop are run in it, with the settings and the commands of the image and nothing else of this repository.
// Whether Docker builds them is not seen by this.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, test } from 'node:test';

import { startServices, visitor } from '../scripts/fake-services.mjs';
import { findTools } from '../server/helper/doctor.mjs';
import { LISTENER } from '../server/shoot.mjs';
import { onTheirComputer } from './fixtures/web-bring/computer.mjs';
import { endAll, follow, terminal } from './fixtures/web-whole/folder.mjs';
import { ROOT, openServer, signInAgent } from './fixtures/web-whole/programs.mjs';

const scratch = mkdtempSync(join(tmpdir(), 'oag-'));
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_STORAGE', 'OPENADSTUDIO_HELPER']) delete process.env[name];
process.env.OPENADSTUDIO_HOME = join(scratch, 'nobody');
const ending = [];
after(async () => {
  await endAll();
  for (const end of ending.reverse()) await end();
  rmSync(scratch, { recursive: true, force: true });
});

/** The instructions of a Dockerfile in their order, each `[name, words]`. */
const read = (file) => readFileSync(join(ROOT, file), 'utf8').replace(/^#.*\n/gm, '').replace(/\\\n\s*/g, ' ').split('\n').filter((line) => line.trim()).map((line) => /^(\S+)\s+(.*)$/.exec(line).slice(1));
const instructions = read('Dockerfile');
const said = (name) => instructions.filter(([one]) => one === name).map(([, words]) => words);
const placeOf = (name) => instructions.findIndex(([one]) => one === name);
const settings = Object.fromEntries(said('ENV').flatMap((words) => words.split(/\s+/)).map((one) => one.split('=')));
/** What is copied into it: the files and the folders of this one, by their names. */
const copied = said('COPY').flatMap((words) => words.split(/\s+/).slice(0, -1));
const goes = (path) => !basename(path).startsWith('.') && !path.endsWith('.log');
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
  // What a piece of work takes comes from there whole, and so does the program that draws, which runs on their computer.
  const place = join(scratch, 'project');
  const sh = terminal({ home: join(scratch, 'ana') });
  const text = await follow(await agent.call('work', { what: 'research_business' }), { place, sh });
  assert.match(text.brief(), /https:\/\/slotly\.example/);
  await agent.call('stop', { run: text.run });
  const drawn = await follow(await agent.call('work', { what: 'bring_business' }), { place, sh, most: 2 });
  assert.deepEqual([drawn.last.failed, drawn.lines.length], [false, 3], drawn.last.told);
  assert.match((await drawn.node('doctor')).text, /ffmpeg/);
  await agent.call('stop', { run: drawn.run });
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

test('the workshop’s image has what it draws, cuts and hears with, nothing of anybody, and runs with what is copied into it', async (t) => {
  const all = read('Dockerfile.workshop');
  const last = all.slice(all.findLastIndex(([name]) => name === 'FROM'));
  const of = (name, from = last) => from.filter(([one]) => one === name).map(([, words]) => words);
  const here = of('COPY').filter((words) => !words.startsWith('--from=')).flatMap((words) => words.split(/\s+/).slice(0, -1));
  // The pages are the server's: the rest is the same.
  assert.deepEqual([...here].sort(), copied.filter((name) => name !== 'web').sort());
  assert.ok(of('FROM', all).every((words) => /^node:22-/.test(words)));
  const env = Object.fromEntries(of('ENV').flatMap((words) => words.split(/\s+/)).map((one) => one.split('=')));
  assert.deepEqual(env, {
    OPENADSTUDIO_HOST: '0.0.0.0',
    OPENADSTUDIO_PORT: '4530',
    OPENADSTUDIO_WORKSHOP_DIR: '/work',
    OPENADSTUDIO_CHROME: '/usr/bin/chromium',
    OPENADSTUDIO_CHROME_SANDBOX: 'off',
    OPENADSTUDIO_WHISPER_MODEL: `/opt/whisper/${LISTENER.file}`,
  });
  assert.deepEqual([of('EXPOSE'), of('VOLUME'), of('CMD')], [['4530'], [], ['["tini", "--", "node", "--disable-sigusr1", "bin/openadstudio.mjs", "workshop"]']]);
  assert.match(of('HEALTHCHECK')[0], /CMD \["node", "--disable-sigusr1", /);
  // It is root that starts it, so that each piece of work is somebody else's, who has to get to its own folder.
  assert.deepEqual([of('USER'), of('RUN').filter((words) => words.includes(' /work'))], [[], ['install -d -m 711 /work']]);
  // What is brought from outside is checked byte for byte, and the listener is the one the program knows.
  const brought = of('RUN', all).filter((words) => words.includes('curl -'));
  assert.equal(brought.length, 3);
  for (const words of brought) assert.match(words, /[0-9a-f]{64}  \S+" \| sha256sum -c -/);
  assert.ok(brought.some((words) => words.includes(LISTENER.url) && words.includes(LISTENER.sha256)));

  const tools = await findTools();
  if (!tools || tools.lacks.length) return t.skip('there is no ffmpeg here to run it with');
  const image = join(scratch, 'shop');
  mkdirSync(image);
  for (const name of here) cpSync(join(ROOT, name), join(image, name), { recursive: true, filter: goes });
  const secret = 'only-for-the-tests-of-the-image';
  const [, , ...command] = JSON.parse(of('CMD')[0]);
  const port = await new Promise((done) => {
    const place = createServer().listen(0, '127.0.0.1', () => {
      const { port: free } = place.address();
      place.close(() => done(free));
    });
  });
  const settingsHere = { ...env, OPENADSTUDIO_HOST: '127.0.0.1', OPENADSTUDIO_PORT: String(port), OPENADSTUDIO_WORKSHOP_DIR: join(scratch, 'work'), OPENADSTUDIO_CHROME: '', OPENADSTUDIO_WHISPER_MODEL: '', OPENADSTUDIO_FFMPEG: tools.ffmpeg, OPENADSTUDIO_FFPROBE: tools.ffprobe, OPENADSTUDIO_URL: 'http://127.0.0.1:9', OPENADSTUDIO_WORKSHOP_SECRET: secret, PATH: join(scratch, 'nothing'), HOME: join(scratch, 'home') };
  const run = (args) => {
    const child = spawn(process.execPath, args, { cwd: image, env: settingsHere, stdio: ['ignore', 'pipe', 'pipe'] });
    const one = { child, words: '' };
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => (one.words += text));
    one.over = new Promise((done) => child.once('close', done));
    return one;
  };
  const shop = run(command.slice(1));
  ending.push(() => (shop.child.kill('SIGTERM'), shop.over));
  for (let tries = 0; tries < 200 && !shop.words.includes('listens on') && shop.child.exitCode === null; tries += 1) await new Promise((done) => setTimeout(done, 50));
  assert.match(shop.words, /^The workshop of OpenAdStudio \S+ listens on 127\.0\.0\.1:\d+, for http:\/\/127\.0\.0\.1:9\nffmpeg /);
  const [, ...health] = JSON.parse(/CMD (\[.*\])$/.exec(of('HEALTHCHECK')[0])[1]);
  assert.equal(await run(health).over, 0);
  // A piece of work begins in a program of its own, made of those files too: there is no server to bring its work from.
  const answer = await fetch(`http://127.0.0.1:${port}/use`, { method: 'POST', headers: { authorization: `Bearer ${secret}` }, body: JSON.stringify({ ticket: `0123456789ab-${'a'.repeat(20)}`, name: 'begin', args: {} }) });
  const { content, isError } = await answer.json();
  assert.equal(isError, true);
  assert.match(content[0].text, /127\.0\.0\.1:9/, content[0].text);
  shop.child.kill('SIGTERM');
  assert.equal(await shop.over, 0, 'told to stop, it closes by itself');
  assert.equal(await run(health).over, 1);
});
