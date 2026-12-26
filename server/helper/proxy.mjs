import { spawn } from 'node:child_process';

/**
 * The proxy of a company's network, which may be the only way out of it. The agents, npm and git take it from these
 * variables. Node goes straight out all the same, unless it is told as it starts (`NODE_USE_ENV_PROXY`), and then only from
 * 22.21 and 24.5 on. So the helper is started once more, told so (bin/openadstudio.mjs), and where that cannot be done it is said.
 */
const SAID = ['https_proxy', 'HTTPS_PROXY', 'http_proxy', 'HTTP_PROXY'];
const HERE = ['localhost', '127.0.0.1', '::1'];

/** Whether this Node can go through one, for what it reads and for what it sends. */
export function canProxy(version = process.versions.node) {
  const [major, minor] = version.split('.').map(Number);
  return major > 24 || (major === 24 && minor >= 5) || (major === 22 && minor >= 21);
}

/** An address of a proxy as Node takes it, or null: many write it without the `http://`, and one of another kind would end Node as it starts. */
function addressOf(said) {
  const whole = /^[a-z][a-z0-9+.-]*:\/\//i.test(said) ? said : `http://${said}`;
  try {
    return ['http:', 'https:'].includes(new URL(whole).protocol) ? whole : null;
  } catch {
    return null;
  }
}

/**
 * What there is to know of the proxy that is set here, or null without one: `{ name, used, env, why }`. `name` is the
 * variable that says it (never its address, which may hold a password), `used` whether this very program goes through it,
 * `env` what to start again with to do so, and `why` what keeps it from doing so, in words.
 */
export function proxyHere(env = process.env, version = process.versions.node) {
  const set = SAID.filter((name) => env[name]);
  if (!set.length) return null;
  const name = set[0];
  if (env.NODE_USE_ENV_PROXY === '1') return { name, used: true, env: null, why: null };
  if (!canProxy(version)) return { name, used: false, env: null, why: `Node ${version} cannot go through one: it takes 22.21 or newer, or 24.5` };
  const addresses = set.map((one) => [one, addressOf(env[one].trim())]);
  const odd = addresses.find(([, address]) => !address);
  if (odd) return { name: odd[0], used: false, env: null, why: 'Node cannot go through one of that kind: it takes an address that starts with http://' };
  // What is on this same computer is never behind it.
  const not = [env.no_proxy || env.NO_PROXY, ...HERE].filter(Boolean).join(',');
  return { name, used: false, env: { ...env, ...Object.fromEntries(addresses), no_proxy: not, NO_PROXY: not, NODE_USE_ENV_PROXY: '1' }, why: null };
}

/** Starts this same program again through the proxy, with the same input and output, and answers how it ended. Null when there is nothing to do. */
export async function throughProxy(file, args) {
  const { env } = proxyHere() ?? {};
  if (!env) return null;
  const child = spawn(process.execPath, [...process.execArgv, '--disable-warning=UNDICI-EHPA', file, ...args], { env, stdio: 'inherit', windowsHide: true });
  const ended = new Promise((done) => {
    child.once('error', () => done(null));
    child.once('exit', (code) => done(code ?? 1));
  });
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(name, () => child.kill(name));
  return ended;
}
