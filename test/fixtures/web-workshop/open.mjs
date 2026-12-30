import { chmodSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The workshop as it runs beside the server, with its real programs and the ffmpeg of this computer, listening on loopback:
 * `{ address, secret, shop, said, close }`. `said`: what it printed. Called with the addresses of the services in place:
 * what it imports is of server/.
 */
export async function openWorkshop({ url, dir, env = {}, times = {}, program }) {
  const { createWorkshop, readSettings } = await import('../../../server/workshop/index.mjs');
  const { findTools } = await import('../../../server/helper/doctor.mjs');
  const secret = 'only-for-the-tests-of-the-workshop';
  if (process.getuid?.() === 0) chmodSync(dir, 0o711); // in its container: each piece of work is done by a user that has to get in
  const tools = await findTools();
  const said = [];
  const settings = readSettings({
    PATH: process.env.PATH,
    // Its programs know that they are in a test: nothing is brought from the internet, and no browser is opened.
    NODE_TEST_CONTEXT: '1',
    OPENADSTUDIO_CARDS: 'plain',
    OPENADSTUDIO_URL: url,
    OPENADSTUDIO_WORKSHOP_SECRET: secret,
    OPENADSTUDIO_WORKSHOP_DIR: join(dir, 'workshop'),
    ...(tools ? { OPENADSTUDIO_FFMPEG: tools.ffmpeg, OPENADSTUDIO_FFPROBE: tools.ffprobe } : {}),
    // In its image there is what hears the words of a film too (Dockerfile.workshop).
    ...(process.env.OPENADSTUDIO_WHISPER_MODEL ? { OPENADSTUDIO_WHISPER_MODEL: process.env.OPENADSTUDIO_WHISPER_MODEL } : {}),
    ...env,
  });
  const shop = createWorkshop(settings, { print: (line) => said.push(line), times, ...(program ? { program } : {}) });
  await new Promise((done, stop) => shop.server.once('error', stop).listen(0, '127.0.0.1', done));
  return { address: `http://127.0.0.1:${shop.server.address().port}`, secret, shop, said, dir: join(dir, 'workshop'), close: () => shop.close() };
}

/** Why nothing can be drawn here, or false. */
export async function noTools() {
  const { findTools } = await import('../../../server/helper/doctor.mjs');
  const tools = await findTools();
  return !tools ? 'ffmpeg is not here' : tools.lacks.length ? `this ffmpeg has no ${tools.lacks.join(', no ')}` : false;
}
