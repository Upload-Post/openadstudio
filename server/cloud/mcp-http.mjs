// `/mcp`: the tools of OpenAdStudio (server/mcp.mjs) at an address, for the Claude Code or Codex of whoever signed in with it
// (agent-auth.mjs). One POST carries one message and gets one answer in JSON; nothing is pushed and no stream is kept
// open. Each request says who it is with its token, and the tools ask that person's own process.
//
// 401 is only for the agent's own token: both programs read it as "sign in again". Whatever else goes wrong (their
// process does not start, Upload-Post let them go) is an answer of the tool, in words.
import { createHash, randomUUID } from 'node:crypto';

import { VERSION } from '../config.mjs';
import { isSiteOfAgents } from './programs.mjs';
import { guestHeader, sameGuest } from './team.mjs';
import { Told, VERSIONS, addOpenAds, answerOf, toolbox } from '../mcp.mjs';
import { UNUSED } from '../security.mjs';
import { EVENT } from '../wake.mjs';

/** The most a message may be. */
const MOST = 1024 * 1024;
/** How many agents are remembered, and how many conversations of each: the business each one was last told about. */
const REMEMBERED = 5000;
const TALKS = 50;

// ---------------------------------------------------------------- what every answer of the door has

const QUIET = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' };

/** How long a message may take to get here whole. */
const SLOW_MS = 60_000;

/**
 * The body of a request as text. One of more than `most` bytes is read to its end, kept nowhere, and throws with
 * `status: 413`: whoever is still sending when the answer comes sees the connection break and never reads it.
 */
export function readText(req, most) {
  return new Promise((resolve, reject) => {
    // Anybody can begin one and never end it.
    const late = setTimeout(() => req.destroy(new Error('Too slow.')), SLOW_MS);
    // Left running, it would cut whatever comes later over the same connection.
    const settle = (how, value) => {
      clearTimeout(late);
      how(value);
    };
    let chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 32 * most) return void req.destroy();
      if (size > most) chunks = [];
      else chunks.push(chunk);
    });
    req.on('end', () => (size > most ? settle(reject, Object.assign(new Error('Too big.'), { status: 413 })) : settle(resolve, Buffer.concat(chunks).toString('utf8'))));
    req.on('error', (error) => settle(reject, error));
    req.on('close', () => settle(reject, new Error('Cut off.')));
  });
}

/** Answers with JSON, or with nothing when `body` is null. */
export function sendJson(res, status, body, headers = {}) {
  if (res.headersSent || res.destroyed) return;
  const text = body === null ? '' : JSON.stringify(body);
  // Whoever sends more than is read is not listened to any longer.
  res.writeHead(status, { ...QUIET, 'Referrer-Policy': 'no-referrer', ...(text ? { 'Content-Type': 'application/json' } : {}), 'Content-Length': Buffer.byteLength(text), ...(status === 413 ? { Connection: 'close' } : {}), ...headers });
  res.end(text);
}

export const escaped = (value) => String(value ?? '').replace(/[&<>"']/g, (one) => `&#${one.charCodeAt(0)};`);

/** What these pages have besides the look of the others of the server (web/cloud/cloud.css). */
const STYLE = `.door h2{margin-top:28px;font:600 15px/1.4 var(--sans);color:var(--dim)}
.door h2+p{max-width:54ch;margin-top:4px;font-size:17px;text-wrap:pretty}
.door code{display:block;margin-top:8px;padding:12px 14px;border-radius:8px;font-size:14px;white-space:pre-wrap;overflow-wrap:anywhere}
.door-next .choice{display:flex;flex-wrap:wrap;gap:10px;width:100%}
.door-next .btn.no{border-color:var(--on-signal);background:transparent;box-shadow:none}`;
const STYLE_HASH = createHash('sha256').update(STYLE).digest('base64');

/**
 * A page of the door: it runs and loads nothing but our own files, and it is never inside somebody else's page, where a
 * click meant for theirs would land on ours. `formTo` is where its form may lead besides here.
 */
export function sendPage(res, status, { title, body, formTo = null }) {
  const page = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <meta name="darkreader-lock" />
    <title>OpenAdStudio: ${escaped(title)}</title>
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="/styles.css" />
    <link rel="stylesheet" href="/cloud/cloud.css" />
    <style>${STYLE}</style>
    <script src="/theme.js"></script>
  </head>
  <body>
    <main class="door">
      <p class="brand"><span class="logo" aria-hidden="true"><i></i></span><strong>OpenAdStudio</strong></p>
${body}
    </main>
  </body>
</html>
`;
  res.writeHead(status, {
    ...QUIET,
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(page),
    'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'self' 'sha256-${STYLE_HASH}'; img-src 'self'; form-action ${formTo ? `'self' ${formTo}` : "'none'"}; frame-ancestors 'none'; base-uri 'none'`,
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': UNUSED,
    // With "no-referrer" a browser sends our own form with `Origin: null`, and its origin is how it is told from others.
    'Referrer-Policy': 'same-origin',
  });
  res.end(page);
}

// ---------------------------------------------------------------- the protocol

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const failure = (id, code, message, data) => ({ jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } });

/** What broke, for the server's log, without what was being said: the message of an error may hold somebody's words. */
const trouble = (error) => console.error(`mcp: ${error?.name ?? 'Error'}\n${String(error?.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line)).slice(0, 6).join('\n')}`);

/**
 * The handler of `/mcp`. `agentOf(token)` answers `{ person, agent, guest }` of a token that is good now, or null: whose ads, and as who when they are not its own person's;
 * `nowOf(caller)` the same of one that came in a while ago, as things are now, or null once it was disconnected;
 * `callPerson(person, method, path, body, { headers, signal })` asks that person's process; `log(req, person)` says whose
 * request it is; `named(caller, name)` is told what a program calls itself. `workshop(caller, { ticket, name, args }, signal)`: one call to what draws and cuts here, when there is one.
 */
export function createMcp({ url, agentOf, nowOf, named = () => {}, callPerson, log = () => {}, waitMs, workshop = null }) {
  /** By agent, so one that begins thousands of conversations only makes itself forget. */
  const memories = new Map();
  /** The calls at work, for the message that cancels one. */
  const working = new Map();

  /** What is under `key`, made when there is nothing. Past `most`, the one longest unused goes. */
  function kept(map, key, most, make) {
    const value = map.get(key) ?? make();
    map.delete(key);
    map.set(key, value);
    if (map.size > most) map.delete(map.keys().next().value);
    return value;
  }
  /** What one conversation of an agent remembers. Two windows of one agent look at things on their own. */
  const memoryOf = ({ agent }, session) => kept(kept(memories, agent.id, REMEMBERED, () => new Map()), session, TALKS, () => ({}));

  /**
   * How the tools ask this person's process, always as the agent and never with anything the agent sent about itself. A call
   * may ask many times and wait in between, so each time it is looked up again who it works for and what it may do.
   */
  const asking = (caller) => async (method, path, body, { signal = null, headers = {} } = {}) => {
    const now = nowOf(caller);
    if (!now) throw new Told(GONE);
    const { person, agent, guest } = now;
    const still = () => sameGuest(nowOf(caller), now);
    let answer;
    try {
      answer = await callPerson(person, method, path, body, { signal, still, headers: { ...headers, 'x-openads-by': 'agent', 'x-openads-agent': encodeURIComponent(agent.name), 'x-openads-agent-id': agent.id, ...guestHeader(guest) } });
    } catch (error) {
      if (signal?.aborted) throw error;
      // Whatever changes something may be done by now: said to have failed, it would be done twice.
      throw new Told(`OpenAdStudio stopped answering. ${method === 'GET' ? 'Call status again in a moment.' : 'It may have done it: call status before you try again.'}`);
    }
    return answerOf(answer);
  };

  const boxFor = (caller, session) => toolbox({ ask: asking(caller), web: { url, workshop: workshop && ((said, signal) => workshop(caller, said, signal)) }, client: { name: caller.agent.name, kind: caller.agent.client }, memory: memoryOf(caller, session), waitMs, trouble });

  /** What a call at work is found by, for the message that cancels it. */
  const callOf = ({ agent }, session, id) => `${agent.id} ${session} ${typeof id} ${id}`;

  /** One request of the protocol, answered. `session`: the name of its conversation, or nothing. */
  async function answer({ id, method, params }, caller, session, res) {
    if (method === 'initialize') {
      const asked = params?.protocolVersion;
      named(caller, params?.clientInfo?.name);
      const { instructions } = boxFor(caller, session);
      // A name for this conversation, and nothing else: any request is taken without one, or with one from before a restart.
      res.setHeader('Mcp-Session-Id', randomUUID());
      return { jsonrpc: '2.0', id, result: { protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0], capabilities: { tools: {}, ...(caller.guest ? {} : { events: {} }) }, serverInfo: { name: 'openadstudio-web', title: 'OpenAdStudio', version: VERSION }, instructions } };
    }
    if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
    if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: boxFor(caller, session).tools } };
    // MCP Events: an agent that asks to be told, and is called at an address of its own when there is something for it (wake.mjs EVENT).
    if (method === 'events/list') return { jsonrpc: '2.0', id, result: { events: caller.guest ? [] : [EVENT] } };
    if (method === 'events/subscribe' || method === 'events/unsubscribe') {
      try {
        const { result, error } = await asking(caller)('POST', '/api/agent/events', { what: method.slice(7), params: params ?? {} });
        return error ? failure(id, error.code, error.message, error.data) : { jsonrpc: '2.0', id, result };
      } catch (error) {
        if (!(error instanceof Told)) trouble(error);
        return failure(id, -32603, error instanceof Told ? error.message : 'Something broke here. Try again in a moment.');
      }
    }
    if (method !== 'tools/call') return failure(id, -32601, 'Not here.');
    const stop = new AbortController();
    const call = callOf(caller, session, id);
    working.set(call, stop);
    // Nobody is left to read the answer: what only looks or waits ends, and what was already asked for is done.
    res.on('close', () => stop.abort());
    try {
      return { jsonrpc: '2.0', id, result: await boxFor(caller, session).use(params?.name, params?.arguments, { signal: stop.signal }) };
    } finally {
      working.delete(call);
    }
  }

  /** What is wrong with a message as a whole, `[status, code, words]`, or null. */
  function amiss(message) {
    if (Array.isArray(message)) return [400, -32600, 'One message at a time.'];
    if (!isObject(message) || message.jsonrpc !== '2.0') return [400, -32600, 'Not a message of this protocol.'];
    if (message.method === undefined) return 'result' in message || 'error' in message ? null : [400, -32600, 'Not a message of this protocol.'];
    if (typeof message.method !== 'string') return [400, -32600, 'Not a message of this protocol.'];
    if (message.id !== undefined && typeof message.id !== 'string' && !Number.isFinite(message.id)) return [400, -32600, 'The id has to be a number or text.'];
    return null;
  }

  async function post(req, res) {
    // A page of somebody else in a browser. The programs send no origin, or the one of the site of their company.
    if (req.headers.origin !== undefined && req.headers.origin !== url && !isSiteOfAgents(req.headers.origin)) return sendJson(res, 403, failure(null, -32600, 'Not from there.'));
    const token = /^Bearer +(\S+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? null;
    const notIn = () => {
      const why = token ? `, error="invalid_token", error_description="${GONE}"` : '';
      return sendJson(res, 401, failure(null, -32001, token ? GONE : 'Sign in to OpenAdStudio first.'), { 'WWW-Authenticate': `Bearer resource_metadata="${url}/.well-known/oauth-protected-resource/mcp", scope="openadstudio"${why}` });
    };
    let caller = token && agentOf(token);
    if (!caller) return notIn();
    log(req, caller.person);
    if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) return sendJson(res, 415, failure(null, -32600, 'Send it as application/json.'));
    let message;
    try {
      message = JSON.parse(await readText(req, MOST));
    } catch (error) {
      if (error.status === 413) return sendJson(res, 413, failure(null, -32600, 'That is too much for one message.'));
      // Cut off on its way here: there is nobody to answer.
      if (!(error instanceof SyntaxError)) return res.destroy();
      return sendJson(res, 400, failure(null, -32700, 'Not JSON.'));
    }
    // What it sent may have taken its time to get here, and it may have been disconnected since.
    caller = nowOf(caller);
    if (!caller) return notIn();
    const problem = amiss(message);
    if (problem) return sendJson(res, problem[0], failure(null, problem[1], problem[2]));
    const version = req.headers['mcp-protocol-version'];
    // A newer one is told which there are, and comes back with one of them.
    if (version !== undefined && !VERSIONS.includes(version)) return sendJson(res, 400, failure(message.id ?? null, -32022, 'Unsupported protocol version', { supported: VERSIONS, requested: String(version).slice(0, 40) }));
    const session = /^[\x21-\x7e]{1,128}$/.exec(req.headers['mcp-session-id'] ?? '')?.[0] ?? '';
    if (message.method === undefined || message.id === undefined) {
      if (message.method === 'notifications/cancelled') working.get(callOf(caller, session, message.params?.requestId))?.abort();
      return sendJson(res, 202, null);
    }
    return sendJson(res, 200, await answer(message, caller, session, res));
  }

  /** For somebody who opens the address to see what it is. */
  const aboutPage = (res) =>
    sendPage(res, 200, {
      title: 'for your agent',
      body: `      <h1>This address is for your agent.</h1>
      <p class="door-line">With it, your own AI makes your ads and watches them while you talk to it.${workshop ? '' : ' OpenAdStudio has the steps for each one that works on a computer: Claude Code, Codex, Cursor and others.'}</p>
${
  workshop
    ? `      <h2>Claude, ChatGPT, Grok and any other that takes a connector of your own</h2>
      <p>Add one there with this address, and say yes in the page that opens. OpenAdStudio has the steps of each.</p>
      <code>${escaped(url)}/mcp</code>
`
    : ''
}      <h2>Claude Code</h2>
      <code>${escaped(addOpenAds('claude-code', url))}</code>
      <h2>Codex</h2>
      <code>${escaped(addOpenAds('codex', url))}</code>
      <p class="actions"><a class="btn primary" href="/">Open OpenAdStudio</a></p>`,
    });

  return {
    async handle(req, res) {
      if (req.method === 'POST') return post(req, res);
      if (req.method === 'GET' && /\btext\/html\b/i.test(req.headers.accept ?? '')) return aboutPage(res);
      // No stream to listen to and no session to end: the protocol's way of saying so.
      return sendJson(res, 405, failure(null, -32600, 'Only POST here.'), { Allow: 'POST' });
    },
  };
}

const GONE = 'This sign-in is over. Sign in to OpenAdStudio again.';
