// The agents people know, as far as signing in goes: which program is asking, and where it may be gone back to with a code.
//
// Nobody can prove which program asks, and any of them can say it is another. What holds is where the code goes: to the
// very computer of whoever said yes, or to an address written here, which belongs to the company that makes the agent. So
// for the ones that live on the web the name on the page is the one of the address, never the one they gave of themselves.
//
// Pure: addresses in, names out. Nothing is ever fetched, also not the document that a client id may be the address of.

/** The kinds there are: `web` for the ones that run somewhere else than on the computer of the person. */
export const PROGRAMS = {
  'claude-code': { name: 'Claude Code' },
  claude: { name: 'Claude', web: true },
  codex: { name: 'Codex' },
  chatgpt: { name: 'ChatGPT', web: true },
  'grok-bot': { name: 'Grok Bot', web: true },
  grok: { name: 'Grok', web: true },
  cursor: { name: 'Cursor' },
  gemini: { name: 'Gemini', web: true },
  hermes: { name: 'Hermes' },
  openclaw: { name: 'OpenClaw' },
  other: { name: 'Your agent' },
};

/** Where each is gone back to besides the computer of its person: a site, and a path that nothing else fits. */
const PLACES = [
  ['claude', 'https://claude.ai', /^\/api\/mcp\/auth_callback$/],
  ['claude', 'https://claude.com', /^\/api\/mcp\/auth_callback$/],
  ['chatgpt', 'https://chatgpt.com', /^\/connector_platform_oauth_redirect$/],
  ['chatgpt', 'https://chatgpt.com', /^\/connector\/oauth\/[A-Za-z0-9_-]{1,128}$/],
  // Grok Bot is made with Cursor, and comes back through its site.
  ['grok-bot', 'https://www.cursor.com', /^\/(?:bot|agents)\/mcp\/oauth\/callback$/],
  ['grok', 'https://grok.com', /^\/connectors-oauth-exchange-code\/$/],
  ['grok', 'https://console.x.ai', /^\/connectors-oauth-exchange-code\/$/],
  // Not on the web: it opens the Cursor of that computer, and nothing else answers to that name there.
  ['cursor', 'cursor://anysphere.cursor-mcp', /^\/oauth\/callback$/],
  ['gemini', 'https://oauth-redirect.googleusercontent.com', /^\/[ar]\/[A-Za-z0-9_-]{1,128}$/],
];

/** The documents by which some say who they are, by their address alone. */
const DOCUMENTS = [
  ['claude-code', 'https://claude.ai/oauth/claude-code-client-metadata'],
  ['codex', /^https:\/\/chatgpt\.com\/oauth\/codex\/(?:[A-Za-z0-9_-]{1,64}\/)?client\.json$/],
  ['chatgpt', /^https:\/\/chatgpt\.com\/oauth\/(?:[A-Za-z0-9_-]{1,128}\/)?client\.json$/],
  ['cursor', 'https://cursor.com/oauth/mcp-client.json'],
  ['grok', 'https://grok.com/oauth/mcp-client.json'],
  ['hermes', 'https://hermesagent.com/oauth/client-metadata.json'],
  ['hermes', 'https://nousresearch.github.io/hermes-agent/docs/oauth/client-metadata.json'],
];

/**
 * What a program says of itself once it is in, for the ones whose id says nothing of them. It proves nothing, so only
 * these names are ever shown, and never for one whose code went to an address of the web.
 */
const CALLED = [
  [/open-?claw/i, 'OpenClaw'],
  [/hermes/i, 'Hermes'],
  [/gemini/i, 'Gemini CLI'],
  [/muse/i, 'Muse Code'],
  [/cursor/i, 'Cursor'],
  [/codex/i, 'Codex'],
  [/claude/i, 'Claude Code'],
];
export const nameSaid = (name) => (typeof name === 'string' ? (CALLED.find(([one]) => one.test(name))?.[1] ?? null) : null);

/** Its own computer, any port and any plain path. Matched letter by letter, so nothing else fits in it. */
const LOOPBACK = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?(?:\/[A-Za-z0-9_-]{1,64}){0,5}\/?$/;

/**
 * Where a code may be sent: `{ here: true }` on the computer of whoever says yes, `{ kind }` at an address of a known agent,
 * and null for any other, however good it looks.
 */
export function placeOf(address) {
  if (typeof address !== 'string' || address.length > 300 || !URL.canParse(address)) return null;
  const kind = PLACES.find(([, site, path]) => address.startsWith(site) && path.test(address.slice(site.length)))?.[0];
  return kind ? { kind } : LOOPBACK.test(address) ? { here: true } : null;
}

/** An id that /oauth/register gave. It says nothing of who has it. */
const REGISTERED = /^openadstudio-[A-Za-z0-9_-]{22}$/;
/** The address of a document that says who a program is. It is not read, so all that is known of it is that it is one. */
const isDocument = (id) => id.length <= 300 && URL.canParse(id) && /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}\/[A-Za-z0-9_./~-]+$/.test(id) && !/\/\.{1,2}(?:\/|$)/.test(id);

/** What a client id says of a program: the kind it claims to be, `other` when that is nothing, null when it is no id at all. */
export function claimOf(id) {
  if (typeof id !== 'string') return null;
  if (REGISTERED.test(id)) return 'other';
  return isDocument(id) ? (DOCUMENTS.find(([, one]) => (typeof one === 'string' ? one === id : one.test(id)))?.[0] ?? 'other') : null;
}

/**
 * The agent that asks, by where the code goes and what its id says: `{ kind, name, here }`, or null when either is not
 * known. `here`: it is on the computer of whoever says yes. An agent of the web is named by its address alone.
 */
export function programOf({ client_id, redirect_uri }) {
  const [claim, place] = [claimOf(client_id), placeOf(redirect_uri)];
  if (!claim || !place) return null;
  // One that lives on the web and comes back to this computer is not that one.
  const kind = place.kind ?? (PROGRAMS[claim].web ? 'other' : claim);
  return { kind, name: PROGRAMS[kind].name, here: Boolean(place.here) || !PROGRAMS[kind].web };
}

/** The sites the agents of the web live in: a call that says it comes from one of them is no page of somebody else. */
const SITES = new Set(PLACES.map(([, site]) => site));
export const isSiteOfAgents = (origin) => SITES.has(origin);

/** Where a form may lead for a code to get to `address`: its site or, for a program of the computer, its own way of being called. */
export const formGoesTo = (address) => (/^https?:/.test(address) ? new URL(address).origin : new URL(address).protocol);
