import { VERSION } from './config.mjs';

/**
 * The few MCP calls the dashboard makes itself (the brain talks to the MCP
 * server on its own). Streamable HTTP, one short session: initialize, call a
 * tool or two, close. An answer may come as plain JSON or as an event stream.
 */

const PROTOCOL = '2025-06-18';
const TIMEOUT_MS = 30_000;

export class McpError extends Error {
  constructor(message, status = null, detail = null) {
    super(message);
    this.status = status;
    // The whole of what a tool said when it refused: the message is cut short for people, a caller may need the rest.
    this.detail = detail;
  }
}

async function post(url, headers, body, fetchImpl, timeoutMs = TIMEOUT_MS) {
  return fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/** The JSON-RPC message that answers `id`, from a JSON body or from `data:` lines of an event stream. */
export function findRpcMessage(contentType, text, id) {
  const candidates = [];
  if (String(contentType ?? '').includes('text/event-stream')) {
    for (const block of text.split(/\r?\n\r?\n/)) {
      const data = block.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
      if (data) candidates.push(data);
    }
  } else {
    candidates.push(text);
  }
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      const found = (Array.isArray(parsed) ? parsed : [parsed]).find((message) => message?.id === id);
      if (found) return found;
    } catch {
      // not a message
    }
  }
  return null;
}

/**
 * A tool's error as a person reads it. Some tools answer an error as JSON (fal's batch refusal: `batch_status`,
 * `batch_items`): never shown as it is, it is said in one line from its status.
 */
export function plainToolError(text, max = 300) {
  const raw = String(text ?? '').trim();
  if (!raw) return 'The tool reported an error.';
  let parsed = null;
  if (/^[[{]/.test(raw)) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Not JSON after all (ffmpeg's own lines start with "[out#0/mp4 @ ...]"): it is said as it is.
    }
  }
  if (!parsed || typeof parsed !== 'object') return raw.slice(0, max);
  const items = Array.isArray(parsed?.batch_items) ? parsed.batch_items : [];
  if (items.length) {
    const codes = [...new Set(items.map((item) => item?.http_status).filter(Number.isInteger))];
    const one = items.length === 1;
    const seen = codes.includes(409) ? ` It had already been asked for ${one ? 'it under the same name' : 'them under the same names'}.` : '';
    return `fal turned down ${one ? 'the request' : `all ${items.length} requests`}${codes.length ? ` (HTTP ${codes.join(', ')})` : ''}.${seen}`;
  }
  const said = parsed?.message ?? parsed?.error?.message ?? (typeof parsed?.error === 'string' ? parsed.error : null) ?? parsed?.detail;
  return typeof said === 'string' && said.trim() ? said.trim().slice(0, max) : 'The tool reported an error it could not explain.';
}

/** What a tool returned, as data: its structured content, or its text parsed as JSON. */
export function toolPayload(result) {
  if (result?.isError) {
    const text = (result.content ?? []).filter((block) => block.type === 'text').map((block) => block.text).join(' ');
    throw new McpError(plainToolError(text), null, text.slice(0, 20_000));
  }
  if (result?.structuredContent && typeof result.structuredContent === 'object') return result.structuredContent;
  // Some servers add a note in a second block: the data is the first block that is a JSON object.
  const texts = (result?.content ?? []).filter((block) => block.type === 'text' && typeof block.text === 'string').map((block) => block.text);
  for (const text of texts) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // not the data block
    }
  }
  return { text: texts.join('\n') };
}

/**
 * Opens a session: `{ call(tool, args), close() }`. `authorization` is the
 * whole header value. `timeoutMs` is how long one tool call may take.
 */
export async function openMcp(url, authorization, { fetchImpl = fetch, timeoutMs = TIMEOUT_MS } = {}) {
  const auth = { authorization };
  const opened = await post(
    url,
    auth,
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'openadstudio', version: VERSION } } },
    fetchImpl
  );
  if (!opened.ok) throw new McpError(`The MCP server answered HTTP ${opened.status}.`, opened.status);
  const hello = findRpcMessage(opened.headers.get('content-type'), await opened.text(), 1);
  if (!hello?.result) throw new McpError('The MCP server did not complete the handshake.');

  const sessionId = opened.headers.get('mcp-session-id');
  const headers = { ...auth, 'mcp-protocol-version': hello.result.protocolVersion ?? PROTOCOL, ...(sessionId ? { 'mcp-session-id': sessionId } : {}) };
  const ready = await post(url, headers, { jsonrpc: '2.0', method: 'notifications/initialized' }, fetchImpl);
  await ready.arrayBuffer().catch(() => {});

  let nextId = 2;
  return {
    async call(name, args = {}, { timeoutMs: most = timeoutMs } = {}) {
      const id = nextId++;
      const response = await post(url, headers, { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }, fetchImpl, most);
      if (!response.ok) throw new McpError(`The MCP server answered HTTP ${response.status}.`, response.status);
      const message = findRpcMessage(response.headers.get('content-type'), await response.text(), id);
      if (!message) throw new McpError(`No answer for ${name}.`);
      if (message.error) throw new McpError(String(message.error.message ?? 'The tool call failed.').slice(0, 300));
      return toolPayload(message.result);
    },
    close() {
      if (sessionId) fetchImpl(url, { method: 'DELETE', headers, signal: AbortSignal.timeout(5000) }).catch(() => {});
    },
  };
}

/** Opens a session, hands `fn` its `call(tool, args)`, and closes it whatever happens. */
export async function mcpSession(url, authorization, fn, options = {}) {
  const session = await openMcp(url, authorization, options);
  try {
    return await fn(session.call);
  } finally {
    session.close();
  }
}
