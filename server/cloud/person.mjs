// One person's OpenAdStudio in the web version: the panel of always over that person's folder, listening on a socket in it and
// never on a port. people.mjs starts it under Node's --permission, so it reads this package and their folder, writes
// their folder, and can start no program at all.
import { chmodSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { home } from '../config.mjs';
import { noteOpen } from '../files.mjs';
import { createApp, leave } from '../index.mjs';
import { announcePanel, claimPanel, leavePanel } from '../instance.mjs';
import { whenRunEnds } from '../runs.mjs';
import { putOlderPlansAway, sweepHalfway } from './bring.mjs';
import { anyAdsOn, emailNow, tellsTheServer, wakeAt } from './routes.mjs';

/** The longest it takes to leave: the server that started it waits a little more, and whoever runs that one, 30 seconds. */
const LEAVE_MS = 20_000;

process.umask(0o077);
const token = process.env.OPENADSTUDIO_TOKEN;
const socket = process.env.OPENADSTUDIO_SOCKET || join(home(), 'panel.sock');

let server = null;
let leaving = false;
/** Leaves without stopping anything: what fal is making goes on there, and is found again at the next start. */
async function go() {
  if (leaving) return;
  leaving = true;
  setTimeout(() => process.exit(1), LEAVE_MS).unref();
  if (server) {
    await leave(server);
    noteOpen();
    // With nothing of its own running it cannot wake itself: whoever started it is told when it has to.
    if (process.connected) await new Promise((done) => process.send({ wake_at: wakeAt(), ads_on: anyAdsOn() }, done));
  }
  process.exit(0);
}
process.on('SIGTERM', go);
// The server that started it is gone, however it went.
process.on('disconnect', go);
// Ctrl+C in the server's terminal, or closing it, reaches this process as well. The server is the one that says when.
process.on('SIGINT', () => {});
process.on('SIGHUP', () => {});

const other = await claimPanel();
if (other) {
  // Held for a while (`openadstudio import`): whoever asked is told that, and not that something broke.
  if (other.held && process.connected) await new Promise((done) => process.send({ away: other.held }, done));
  else console.error('Another process is working on this folder.');
  process.exit(1);
}
process.on('exit', leavePanel);
// What a start before this one left half done.
rmSync(join(home(), 'tmp'), { recursive: true, force: true });
rmSync(socket, { force: true });
putOlderPlansAway();
server = createApp({ port: 80, token, socket: true });
await new Promise((resolve, reject) => server.once('error', reject).listen(socket, resolve));
chmodSync(socket, 0o600);
announcePanel({ socket, token });
process.send?.({ ready: true });
// What is due at once is done at once, and not at the next look of the clock: a film that has just come, or something they asked for on the page.
function tellDue() {
  const at = leaving ? null : wakeAt();
  if (at && Date.parse(at) <= Date.now() && process.connected) process.send({ wake_at: at });
}
tellsTheServer(tellDue);
whenRunEnds(tellDue);
sweepHalfway().catch((error) => console.error(error));
// Nobody waits for this one: when Upload-Post does not say it now, it is asked again at another start.
emailNow().then((said) => said && process.connected && process.send(said)).catch((error) => console.error(error));
