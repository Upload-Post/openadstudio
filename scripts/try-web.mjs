#!/usr/bin/env node
// The web version of OpenAdStudio on this computer, to look at it as somebody who comes to its address does (docs/web.md):
//
//   node scripts/try-web.mjs [--with <folder>] [--port 47700] [--two] [--workshop]
//
// It starts `openadstudio serve` over the stand-ins of fake-services.mjs, on a folder of its own, and leaves an address to open
// in a browser: signed out, and one click signs in. Ctrl+C ends what it started, and what was done there goes with it.
//
// --with    the data folder of an OpenAdStudio that runs on a computer, such as a copy of ~/.openadstudio. Its businesses are put into
//           theirs as `openadstudio import` does, and the made-up TikTok has their ads with the numbers they had. The folder is
//           only read. For one of a business that does not exist: node scripts/seed.mjs <an empty folder> improve
// --two     signing in asks who you are, ana or ben, to try what one lets the other do (a private window is another browser)
// --workshop  the videos are drawn and cut there, as for an AI that has no computer: any that takes an MCP server will do. It is
//           `openadstudio workshop` on this computer; or, with an address after it, one that runs already, such as a container of
//           Dockerfile.workshop, which takes the secret this prints
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { startServices, visitor } from './fake-services.mjs';

const PROGRAM = fileURLToPath(new URL('../bin/openadstudio.mjs', import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
if (args.includes('--help') || args.includes('-h')) {
  const lines = readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1);
  console.log(lines.slice(0, lines.findIndex((line) => !line.startsWith('//'))).map((line) => line.slice(3)).join('\n'));
  process.exit(0);
}
const theirs = flag('--with') ? resolve(flag('--with')) : null;
if (args.includes('--with') && !existsSync(join(theirs ?? '', 'workspaces'))) {
  console.error('--with takes the data folder of an OpenAdStudio, the one that has “workspaces” in it.');
  process.exit(1);
}

/** Who comes in: nobody real. */
const WHO = 'ana';
const EMAIL = `${WHO}@example.com`;

// What this starts, and nothing else, is what it ends.
const base = realpathSync(mkdtempSync(join(tmpdir(), 'oat-')));
const programs = new Set();
let world = null;
let ending = null;
function end(code = 0) {
  ending ??= (async () => {
    // Ctrl+C in a terminal reaches them too, and one that is leaving already is only waited for.
    await Promise.all([...programs].map(({ child, over }) => (child.kill('SIGTERM'), over)));
    await world?.close();
    rmSync(base, { recursive: true, force: true });
    process.exit(code);
  })();
  return ending;
}
for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(name, () => end());

/** Whether nobody listens there. */
const isFree = (port) =>
  new Promise((done) => {
    const place = createServer().once('error', () => done(false));
    place.listen(port, '127.0.0.1', () => place.close(() => done(true)));
  });
async function placeFor(wanted, from = 47700) {
  if (wanted) return (await isFree(wanted)) ? wanted : Promise.reject(new Error(`Something listens at port ${wanted} already. Give another one with --port.`));
  for (let port = from; port < 47900; port += 1) if (await isFree(port)) return port;
  throw new Error('No port was free between 47700 and 47900. Give one with --port.');
}

/** Starts openadstudio with these arguments. `over`: how it ended, `{ code, said }`. */
function start(what, env, stdio = ['ignore', 'pipe', 'pipe']) {
  const child = spawn(process.execPath, [PROGRAM, ...what], { env, stdio });
  const program = { child, said: '' };
  for (const stream of [child.stdout, child.stderr]) stream?.setEncoding('utf8').on('data', (text) => (program.said = (program.said + text).slice(-20_000)));
  program.over = new Promise((done) => child.once('close', (code) => (programs.delete(program), done(code))));
  programs.add(program);
  return program;
}

async function serve(env) {
  // With a line between them it ends when this one does, however that was.
  const server = start(['serve'], env, ['ignore', 'pipe', 'pipe', 'ipc']);
  while (!server.said.includes('is open at')) {
    if (server.child.exitCode !== null) throw new Error(`openadstudio serve did not start:\n${server.said}`);
    await new Promise((done) => setTimeout(done, 50));
  }
  return server;
}

/** The ads of a business of that folder, for the made-up TikTok: its launches, the last one first, and their numbers. */
function adsIn(root) {
  const read = (...path) => {
    try {
      return JSON.parse(readFileSync(join(root, ...path), 'utf8'));
    } catch {
      return null;
    }
  };
  const history = existsSync(join(root, 'launch', 'history')) ? readdirSync(join(root, 'launch', 'history')).filter((name) => name.endsWith('.json')).sort().reverse() : [];
  return { launches: [read('launch', 'launch.json'), ...history.map((name) => read('launch', 'history', name))].filter(Boolean), results: read('results', 'latest.json') };
}

try {
  const [data, home, services] = ['data', 'home', 'made-up'].map((name) => join(base, name));
  for (const folder of [data, home, services]) mkdirSync(folder, { recursive: true });
  const port = await placeFor(Number(flag('--port')) || null);
  const url = `http://127.0.0.1:${port}`;
  // Whoever is asked to sign in there says yes by themselves: that is the one click.
  world = await startServices({ folder: services, auto: args.includes('--two') ? null : WHO, film: 'sketch' });
  // They have an ad account on each of the other networks too, with money in it.
  world.person({ id: WHO, x: {}, pinterest: {} });
  const env = { PATH: process.env.PATH, HOME: home, ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}), OPENADSTUDIO_URL: url, OPENADSTUDIO_PORT: String(port), OPENADSTUDIO_DATA: data, ...(process.env.OPENADSTUDIO_SITE ? { OPENADSTUDIO_SITE: process.env.OPENADSTUDIO_SITE } : {}), ...world.env };
  if (args.includes('--workshop')) {
    const said = flag('--workshop');
    const there = said && !said.startsWith('--') ? said : null;
    const secret = process.env.OPENADSTUDIO_WORKSHOP_SECRET?.trim() || 'only-for-trying-it-on-this-computer';
    const at = there ?? `http://127.0.0.1:${await placeFor(null, port + 1)}`;
    Object.assign(env, { OPENADSTUDIO_WORKSHOP: at, OPENADSTUDIO_WORKSHOP_SECRET: secret });
    if (there) console.log(`What draws the videos is at ${there}, and has to be started with OPENADSTUDIO_URL=${url} and OPENADSTUDIO_WORKSHOP_SECRET=${secret}\n`);
    else {
      const shop = start(['workshop'], { PATH: process.env.PATH, HOME: process.env.HOME, OPENADSTUDIO_URL: url, OPENADSTUDIO_PORT: new URL(at).port, OPENADSTUDIO_WORKSHOP_SECRET: secret, OPENADSTUDIO_WORKSHOP_DIR: join(base, 'workshop') }, ['ignore', 'pipe', 'pipe', 'ipc']);
      while (!shop.said.includes('listens on')) {
        if (shop.child.exitCode !== null) throw new Error(`openadstudio workshop did not start:\n${shop.said}`);
        await new Promise((done) => setTimeout(done, 50));
      }
      console.log(`${shop.said.trim()}\n`);
    }
  }
  let server = await serve(env);

  if (theirs) {
    // One ad account is all the made-up TikTok has: the one of the first business with ads.
    let account = null;
    for (const name of readdirSync(join(theirs, 'workspaces'))) {
      const ads = adsIn(join(theirs, 'workspaces', name));
      const [last] = ads.launches;
      if (!last?.account?.id || (account && account !== last.account.id)) continue;
      account = last.account.id;
      world.adopt({ id: WHO, ...ads });
    }
    // A business is put into the OpenAdStudio of somebody who has signed in once, while they are not there.
    await visitor(url).signIn(WHO);
    server.child.kill('SIGTERM');
    await server.over;
    console.log(`openadstudio import ${theirs} --email ${EMAIL}\n`);
    if (ending) await ending;
    await start(['import', theirs, '--email', EMAIL], env, ['ignore', 'inherit', 'inherit']).over;
    console.log('');
    if (ending) await ending;
    server = await serve(env);
  }

  console.log(`OpenAdStudio on the web, on this computer:

  ${url}

Open it and press “Sign in with Upload-Post”: ${args.includes('--two') ? `choose who you are: ana@example.com has the ads, ben@example.com is somebody to invite. Neither exists.` : `you come in as ${EMAIL}, who does not exist.`}

Made up: Upload-Post and who signs in there, TikTok with its ad account and${theirs ? ' what it answers of the ads (they have the numbers of that folder)' : ' its ads'}, and fal with its prices and its films, each its own sketch with a hum. Nothing is published there and nothing is paid.
Real: the server, the pages, ${theirs ? 'the businesses of that folder, ' : ''}and what they fetch of the site of a business and of other people's ads.

With an agent, from an empty folder of this computer (${args.includes('--workshop') ? 'it is only added there' : 'they are only added there'}):
${args.includes('--workshop') ? '' : `  claude mcp add openadstudio-helper -e OPENADSTUDIO_URL=${url} -e OPENADSTUDIO_HOME=${home} -- node ${PROGRAM} helper\n`}  claude mcp add --transport http openadstudio-web ${url}/mcp

Ctrl+C ends it, and what was done there goes with it.`);

  const code = await server.over;
  if (!ending) {
    console.error(`openadstudio serve ended by itself (${code}):\n${server.said}`);
    await end(1);
  }
  await ending;
} catch (error) {
  if (!ending) console.error(error.message);
  await end(1);
}
