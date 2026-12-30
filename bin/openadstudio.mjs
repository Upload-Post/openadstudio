#!/usr/bin/env node
import { fileURLToPath } from 'node:url';

import { VERSION, home } from '../server/config.mjs';

// The rest is loaded where it is used: `openadstudio mcp` never loads the panel, it only talks to it.
const args = process.argv.slice(2);

if (args[0] === 'mcp') {
  // Its output is the protocol: nothing else is ever printed there. It ends with the client that started it.
  const { serve } = await import('../server/mcp.mjs');
  await serve();
  process.exit(0);
}

if (args[0] === 'helper') {
  // The same, for whoever uses OpenAdStudio on the web: their agent starts it, and it draws and cuts on this computer.
  const { throughProxy } = await import('../server/helper/proxy.mjs');
  const ended = await throughProxy(fileURLToPath(import.meta.url), args);
  if (ended !== null) process.exit(ended);
  const { serve } = await import('../server/helper/index.mjs');
  await serve();
  process.exit(0);
}

if (args[0] === 'serve' && !args.includes('--help') && !args.includes('-h')) {
  // OpenAdStudio on the web, for many people. It ends when it is told to.
  try {
    const { serve } = await import('../server/cloud/gateway.mjs');
    await serve();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  await new Promise(() => {});
}

if (args[0] === 'workshop' && !args.includes('--help') && !args.includes('-h')) {
  // What draws and cuts for the people of that server whose agent has no computer to do it on. It ends when it is told to.
  try {
    const { serve } = await import('../server/workshop/index.mjs');
    await serve();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  await new Promise(() => {});
}

if (args[0] === 'import' && !args.includes('--help') && !args.includes('-h')) {
  // What somebody has in the OpenAdStudio of their computer, put into theirs on this server by whoever runs it. No signal
  // opens a debugger in it (gateway.mjs serve): it can read what everybody has there.
  process.on('SIGUSR1', () => {});
  try {
    const { importFolder } = await import('../server/cloud/import.mjs');
    process.exit(await importFolder(args.slice(1)));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

if (args.includes('--version') || args.includes('-v')) {
  console.log(VERSION);
  process.exit(0);
}

if (args.includes('--help') || args.includes('-h')) {
  // By its whole path: nobody has to have put `openadstudio` where the terminal finds it.
  const command = `node "${fileURLToPath(import.meta.url)}" mcp`;
  console.log(`OpenAdStudio ${VERSION}

Usage:
  openadstudio              start the dashboard and open it in your browser
  openadstudio --no-open    start the dashboard without opening a browser
  openadstudio stop         stop the one that is running, also when Claude Code or Codex started it
  openadstudio doctor       check which brains (Claude Code, Codex) are installed and signed in
  openadstudio mcp          let Claude Code or Codex run OpenAdStudio for you (they start it themselves).
                            Open them in this folder and it is there. To have it in any other:
                              claude mcp add --scope user openadstudio -- ${command}
                              codex mcp add openadstudio -- ${command}
  openadstudio serve        run OpenAdStudio on a server, for many people at an address: each signs in with
                            Upload-Post and has their own. Settings by environment, below. Needs Node 22.13 or newer
  openadstudio workshop     beside that server, on the same network and in another container: draws and cuts the
                            videos for agents that have no computer to do it on. Needs ffmpeg
  openadstudio import <folder> --email <who>
                            put the businesses of the OpenAdStudio of a computer (its whole data folder) into the
                            account of somebody who has signed in to that server, with the server's own settings.
                            Never over one that is there already, unless you add --replace
  openadstudio helper       for your agent, when you use OpenAdStudio on the web: draws, cuts and sends the videos
                            from this computer (your agent starts it itself)

Environment:
  OPENADSTUDIO_PORT   port to listen on (default 4520, loopback only)
  OPENADSTUDIO_HOME   where keys, settings and research are stored (default ~/.openadstudio, or ~/.openads
                      where there is one from when it was called OpenAds)

Environment of openadstudio serve:
  OPENADSTUDIO_URL            the public address, such as https://openadstudio.example.com (needed)
  OPENADSTUDIO_HOST           where it listens (default 127.0.0.1); OPENADSTUDIO_PORT as above
  OPENADSTUDIO_DATA           where everything is kept (default ~/.openadstudio-server)
  OPENADSTUDIO_SECRET         32 bytes or more, base64 or hex, that every key comes from: openssl rand -base64 32
                              (without it one is made in the data folder)
  OPENADSTUDIO_ALLOW          the emails that may come in, separated by commas (empty: everybody)
  OPENADSTUDIO_STORAGE        where the videos go: disk (default) or r2, with OPENADSTUDIO_R2_ENDPOINT,
                              OPENADSTUDIO_R2_BUCKET, OPENADSTUDIO_R2_KEY_ID, OPENADSTUDIO_R2_SECRET and
                              OPENADSTUDIO_R2_REGION (default auto)
  OPENADSTUDIO_SITE           the address of the page that tells what this is, linked from the sign-in and the menu
  OPENADSTUDIO_TERMS          the address of your terms, and OPENADSTUDIO_PRIVACY the one of what you keep of people:
                              the sign-in links to them (without them it says nothing)
  OPENADSTUDIO_QUOTA_GB       how much each person may keep (default 5)
  OPENADSTUDIO_BEHIND_PROXY   1 when a proxy of yours is in front, so that it says who is calling (0: none)
  OPENADSTUDIO_SLEEP_AFTER    the seconds after which somebody who asks for nothing is put to sleep (default 900)
  OPENADSTUDIO_AWAKE          how many people can be awake at once (default: what the memory takes)
  OPENADSTUDIO_UPLOAD_POST_CLIENT  the client id to sign in with at Upload-Post (default: one is asked for once)
  OPENADSTUDIO_WORKSHOP       where openadstudio workshop listens, such as http://workshop:4530 (without it, only agents
                              that have a computer can make videos), with OPENADSTUDIO_WORKSHOP_SECRET

Environment of openadstudio workshop:
  OPENADSTUDIO_URL            the public address of that server (needed)
  OPENADSTUDIO_WORKSHOP_SECRET  the same 16 characters or more that the server has (needed): openssl rand -base64 32
  OPENADSTUDIO_HOST           where it listens (default 127.0.0.1), and OPENADSTUDIO_PORT (default 4530)
  OPENADSTUDIO_WORKSHOP_DIR   where it works: nothing there is kept (default: a folder of the system for such things)
  OPENADSTUDIO_WORKSHOP_AT_ONCE  how many videos are drawn or cut at once (default: one for every four processors)
  OPENADSTUDIO_WORKSHOP_OPEN  how many pieces of work are open at once (default 12, or four for each of those)`);
  process.exit(0);
}

if (args[0] === 'doctor') {
  const { detectEngines } = await import('../server/engines/index.mjs');
  for (const engine of await detectEngines({ refresh: true })) {
    const state = !engine.installed
      ? 'not installed'
      : engine.logged_in === false
        ? `installed (${engine.version ?? 'unknown version'}), not signed in`
        : `ready (${engine.version ?? 'unknown version'}${engine.auth ? `, ${engine.auth}` : ''})`;
    console.log(`${engine.name.padEnd(12)} ${state}${engine.experimental ? '  [experimental]' : ''}`);
  }
  process.exit(0);
}

const { addressOf, announcePanel, askPanel, claimPanel, closePanel, leavePanel, openBrowser, retirePanel, runningPanel, unlistedPanel } = await import('../server/instance.mjs');

if (args[0] === 'stop') {
  const running = await runningPanel();
  const closed = running ? await closePanel(running) : false;
  console.log(closed ? 'OpenAdStudio is stopped.' : running ? `OpenAdStudio does not stop. End it with: kill ${running.pid}` : ((await unlistedPanel()) ?? 'OpenAdStudio is not running.'));
  process.exit(running && !closed ? 1 : 0);
}

const { SERVES, startServer } = await import('../server/index.mjs');

// One panel per data folder: a second one opens the one that runs, or takes its place when that one is from before an update.
let running = await claimPanel();
const said = running && (await askPanel(running, 'GET', '/api/panel').catch(() => null));
if (said && !(said.body?.serves >= SERVES)) {
  const why = await retirePanel(running);
  if (why) {
    console.log(why);
    process.exit(1);
  }
  running = await claimPanel();
}
if (running) {
  const address = await addressOf(running);
  console.log(`OpenAdStudio is already running at ${address}`);
  if (!args.includes('--no-open')) openBrowser(address);
  process.exit(0);
}
// Whatever ends this process takes its own file with it.
process.on('exit', leavePanel);
const before = await unlistedPanel();
if (before) {
  console.log(before);
  process.exit(1);
}

const app = await startServer();
announcePanel(app);
// This one opens in one browser, once; the browser that opened it goes on with the plain one.
const address = app.address();
console.log(`OpenAdStudio ${VERSION} is running at ${address}`);
console.log(`Data folder: ${home()}`);
console.log('Press Ctrl+C to stop.');
if (!args.includes('--no-open')) openBrowser(address);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    app.close();
    setTimeout(() => process.exit(0), 300);
  });
}
