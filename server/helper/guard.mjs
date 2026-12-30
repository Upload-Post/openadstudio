import { FAL_API, FAL_MCP, UPLOAD_POST_API, UPLOAD_POST_MCP } from '../config.mjs';
import { UserError } from '../workspace.mjs';

/**
 * Shuts the helper off from whatever pays, publishes or signs in. The code it draws and cuts with is the panel's own, and
 * the panel's own code can also ask fal for a film or TikTok for an ad. In somebody's shell their keys may be in the
 * environment, so it is not enough that nothing here calls it: it has to be impossible.
 *
 * All of it goes out by `fetch`, looked up at each call. So the helper keeps the real one for its own requests
 * (client.mjs) and leaves in its place one that only reads public pages: no method but GET, nothing sent, nobody signed
 * in, and never the services that charge.
 */

/** The real one, for whoever speaks to OpenAdStudio and to the addresses it gives (client.mjs). */
export const openFetch = globalThis.fetch;

/** What somebody's environment may hold that is not the helper's business. */
const NOT_OURS = ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_PERSON', 'OPENADSTUDIO_KEY', 'OPENADSTUDIO_FILES_KEY', 'OPENADSTUDIO_TOKEN', 'OPENADSTUDIO_PRIVATE', 'OPENADSTUDIO_SECRET'];

const hostOf = (address) => {
  try {
    return new URL(address).hostname;
  } catch {
    return null;
  }
};
/** The services that charge or publish, with whatever is under them. Not their sites: a business may be one of them, and its page is read for its colours. */
const CLOSED = ['api.fal.ai', 'mcp.fal.ai', 'rest.fal.ai', 'queue.fal.run', 'fal.run', 'fal.dev', 'api.upload-post.com', 'dev-api.upload-post.com', 'mcp.upload-post.com', 'app.upload-post.com', 'business-api.tiktok.com', 'open.tiktokapis.com', 'open-api.tiktok.com', 'ads-api.x.com', 'api.x.com', 'api.pinterest.com'];
const closed = (host) => {
  const named = [FAL_API, FAL_MCP, UPLOAD_POST_API, UPLOAD_POST_MCP].map(hostOf);
  return named.includes(host) || CLOSED.some((name) => host === name || host.endsWith(`.${name}`));
};
const SIGNED = ['authorization', 'cookie', 'proxy-authorization', 'x-api-key'];

/** `fetch` for the rest of the code: it reads a public page or a picture, and nothing else. */
export async function readingFetch(input, init = {}) {
  const request = typeof input === 'object' && input !== null && 'method' in input ? input : null;
  const url = new URL(request?.url ?? String(input));
  const method = String(init.method ?? request?.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers ?? request?.headers ?? {});
  const reads = ['GET', 'HEAD'].includes(method) && (init.body ?? null) === null && !SIGNED.some((name) => headers.has(name));
  if (!reads || closed(url.hostname)) throw new UserError('The helper only draws and cuts: whatever pays, publishes or signs in is done on the dashboard.');
  return openFetch(url, { ...init, method });
}

/** In the workshop, which is inside of our own network, not even a page is read that way: the one place that reads the site of a business goes only to the numbers it has checked (brand.mjs askThere). */
const nothing = async () => {
  throw new UserError('Nothing is asked for from here.');
};

/** Called once, before anything else runs. `helping()` (config.mjs) answers yes from here on. `workshop`: on our server, and not on somebody's computer. */
export function shutOff(env = process.env, { workshop = false } = {}) {
  env.OPENADSTUDIO_HELPER = workshop ? 'workshop' : '1';
  for (const name of NOT_OURS) delete env[name];
  globalThis.fetch = workshop ? nothing : readingFetch;
}
