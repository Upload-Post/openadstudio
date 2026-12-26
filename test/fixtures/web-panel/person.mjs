// One person's process, for the tests: the real one (server/cloud/person.mjs), with the way out of this computer shut.
// `node --test` runs every file under test/, this one too: with nothing said of whose process it is, it does nothing.
const inside = globalThis.fetch;
globalThis.fetch = (to, options) => {
  const { hostname } = new URL(to instanceof Request ? to.url : to);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) throw new Error(`Went out: ${hostname}`);
  return inside(to, options);
};
if (process.env.OPENADSTUDIO_CLOUD === '1' && process.env.OPENADSTUDIO_PERSON && process.env.OPENADSTUDIO_HOME) await import('../../../server/cloud/person.mjs');
