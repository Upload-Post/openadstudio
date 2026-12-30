/**
 * Codex as the brain: the user's own `codex` CLI with the login it already has.
 *
 * EXPERIMENTAL. This adapter was written from the Codex documentation. The
 * flags and the event shapes below were run with codex-cli 0.177.3 on 12 Dec
 * 2026 (an offline task, with a model named), and the per-run MCP override
 * through `-c` with 0.179.0 on 22 Dec 2026, against a stand-in.
 */

/** The model Codex is asked for (`settings.codex_model`, or OPENADSTUDIO_CODEX_MODEL), as its own list names it: `gpt-6.3-astra`. Null leaves Codex its own default. */
export const codexModel = (value) => (typeof value === 'string' && /^[a-z0-9][a-z0-9.-]{1,60}$/i.test(value.trim()) ? value.trim() : null);

/** The Upload-Post credential travels in the environment, never on the command line. */
export const CODEX_UPLOAD_POST_ENV = 'OPENADSTUDIO_UPLOAD_POST_AUTH';

/** The servers of OpenAdStudio somebody may have in their own Codex: the one of this computer (`openadstudio mcp`), the one of the web version (mcp.mjs addOpenAds), and the one that went with it up to 0.3.0. */
const OURS = ['openadstudio', 'openadstudio-web', 'openadstudio-helper'];
/** With the names they had when it was called OpenAds: whoever added them then has them still. */
const DOORS = [...OURS, 'openads', 'openads-web', 'openads-helper'];
/** The one of this computer, by either name. */
const HERE = ['openadstudio', 'openads'];
const KEY = /[A-Za-z0-9_-]+|"[^"]*"|'[^']*'/g;
const keysOf = (path) => (path.match(KEY) ?? []).map((key) => key.replace(/^["']|["']$/g, ''));

/** Which of them are in Codex's settings (`config.toml`), as a table of their own or as a key of another. */
export function doorsIn(settings) {
  const found = new Set();
  let table = [];
  // What is written inside a long text (their own instructions to it) is no setting.
  for (const line of String(settings ?? '').replace(/("""|''')[\s\S]*?\1/g, '""').split('\n')) {
    const header = /^\s*\[+([^[\]]+)\]/.exec(line);
    if (header) table = keysOf(header[1]);
    const key = header ? '' : (/^\s*([\w"'.\s-]+?)\s*=/.exec(line)?.[1] ?? '');
    const [first, name] = [...table, ...keysOf(key)];
    if (first === 'mcp_servers') found.add(name);
  }
  return DOORS.filter((name) => found.has(name));
}

/** `settings`: what Codex's own `config.toml` says on this computer (index.mjs codexSettings). */
export function buildCodexCommand({ bin, workspace, authorization = null, mcpUrl, model = null, offline = false, settings = '', baseEnv = process.env }) {
  const args = [
    'exec',
    '--json',
    '--skip-git-repo-check',
    '--sandbox', 'workspace-write',
    '-C', workspace,
    // Its shell never has the network, not even in research: from there a run could read the page's token and answer for the
    // owner. Codex itself searches the web and reaches Upload-Post's MCP server without it (codex-cli 0.179.0, 22 Dec 2026).
    '-c', 'sandbox_workspace_write.network_access=false',
    '-c', `web_search="${offline ? 'disabled' : 'live'}"`,
  ];
  const env = { ...baseEnv };
  if (authorization) {
    args.push(
      '-c', `mcp_servers.upload-post.url="${mcpUrl}"`,
      '-c', `mcp_servers.upload-post.env_http_headers={ Authorization = "${CODEX_UPLOAD_POST_ENV}" }`
    );
    env[CODEX_UPLOAD_POST_ENV] = authorization;
  }
  // The doors for the owner's own Codex (mcp.mjs) are never open to a run the panel starts: it would ask to film or to
  // launch from inside its own work. One that is in their settings is only switched off: Codex joins what it is told here
  // with what is there, and does not start when one says a program and the other an address ("url is not supported for
  // stdio"). Where nobody wrote one down `enabled` alone is refused ("invalid transport"), so the whole of it is said
  // (both seen with codex-cli 0.179.0, 22 and 23 Dec 2026).
  const doors = doorsIn(settings);
  for (const name of HERE) if (!doors.includes(name)) args.push('-c', `mcp_servers.${name}={ command = "node", enabled = false }`);
  for (const door of doors) args.push('-c', `mcp_servers.${door}.enabled=false`);
  if (model) args.push('--model', model);
  args.push('-'); // the prompt comes on stdin
  return { bin, args, env };
}

const clip = (text, max) => {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** Turns one line of `codex exec --json` into zero or more log events. */
export function parseCodexLine(line) {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    return [];
  }
  if (event.type === 'thread.started') return [{ kind: 'init', model: null, mcp: [], session_id: event.thread_id ?? null }];
  if (event.type === 'error' || event.type === 'turn.failed') {
    return [{ kind: 'tool_error', text: clip(event.message ?? event.error?.message ?? 'Codex reported an error', 240) }];
  }
  if (event.type !== 'item.completed' || !event.item) return [];
  const item = event.item;
  if (item.type === 'agent_message' && item.text?.trim()) return [{ kind: 'text', text: item.text.trim() }];
  if (item.type === 'command_execution') return [{ kind: 'tool', name: 'Shell', detail: clip(item.command, 160) }];
  if (item.type === 'mcp_tool_call') return [{ kind: 'tool', name: clip(`${item.server ?? 'MCP'} · ${item.tool ?? ''}`, 80), detail: '' }];
  if (item.type === 'web_search') return [{ kind: 'tool', name: 'WebSearch', detail: clip(item.query, 160) }];
  if (item.type === 'file_change') return [{ kind: 'tool', name: 'Write', detail: clip((item.changes ?? []).map((change) => change.path).join(', '), 160) }];
  return [];
}
