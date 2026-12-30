// One person's process, for the tests: the real one (server/cloud/person.mjs), with the way out of this computer shut.
// `node --test` runs every file under test/, this one too: with nothing said of whose process it is, it does nothing.
import promises from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';

const inside = globalThis.fetch;
globalThis.fetch = (to, options) => {
  const { hostname } = new URL(to instanceof Request ? to.url : to);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) throw new Error(`Went out: ${hostname}`);
  return inside(to, options);
};
// What is called at an address of its own (server/outside.mjs) goes by its number and not by `fetch`. The only one there is
// here is the made-up agent of a test: `https://p<port>.agents.example/…` is that port of this computer.
const port = (name) => /^p(\d+)\.agents\.example$/.exec(name)?.[1];
promises.lookup = async (name) => {
  if (!port(name)) throw new Error(`Looked up: ${name}`);
  return [{ address: '203.0.114.7', family: 4 }];
};
https.request = (url, { lookup: _lookup, ...options }, ...more) => {
  if (!port(url.hostname)) throw new Error(`Went out: ${url.hostname}`);
  return http.request(new URL(`http://127.0.0.1:${port(url.hostname)}${url.pathname}${url.search}`), options, ...more);
};
syncBuiltinESMExports();

if (process.env.OPENADSTUDIO_CLOUD === '1' && process.env.OPENADSTUDIO_PERSON && process.env.OPENADSTUDIO_HOME) await import('../../../server/cloud/person.mjs');
