import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * What every test of the helper imports first: a home of its own, no keys, and a network that ends in this computer. The
 * helper looks in the home folder (`~/OpenAdStudio`, `~/.openads`), so that is a scratch one too.
 */
export const dir = mkdtempSync(join(tmpdir(), 'openadstudio-web-helper-'));
export const homeDir = join(dir, 'home');
mkdirSync(homeDir);
Object.assign(process.env, { HOME: homeDir, USERPROFILE: homeDir, OPENADSTUDIO_HOME: join(dir, 'openads-home'), OPENADSTUDIO_BRAND: 'off', OPENADSTUDIO_CARDS: 'plain', OPENADSTUDIO_HYPERFRAMES: join(dir, 'no-hyperframes'), GIT_CONFIG_GLOBAL: join(dir, 'no-git') });
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_URL', 'OPENADSTUDIO_HELPER', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_WHISPER_MODEL', 'CLAUDE_PROJECT_DIR', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NODE_USE_ENV_PROXY']) delete process.env[name];

const real = globalThis.fetch;
/** Every address that was asked for, also the ones that were refused. */
export const asked = [];
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  asked.push({ url, method: init?.method ?? input?.method ?? 'GET' });
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\//.test(url)) throw new Error('No network in these tests.');
  return real(input, init);
};

export const sweep = () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
/** What a helper started as a program is given: named things only, and it knows it is in a test. */
export const envFor = (more = {}) => ({ PATH: process.env.PATH, HOME: homeDir, USERPROFILE: homeDir, TMPDIR: process.env.TMPDIR ?? tmpdir(), ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP } : {}), NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT ?? 'child', OPENADSTUDIO_BRAND: 'off', OPENADSTUDIO_CARDS: 'plain', ...more });
