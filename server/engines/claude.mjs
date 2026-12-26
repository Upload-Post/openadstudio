/**
 * Claude Code as the brain: the user's own, unmodified `claude` binary, signed
 * in by the user. OpenAdStudio never sees or stores Claude credentials; it only
 * starts the CLI in non-interactive mode and reads its event stream.
 */

/** Upload-Post MCP tools a research run may call. Read-only by construction. */
export const UPLOAD_POST_READ_TOOLS = [
  'get_account_info',
  'list_users',
  'get_analytics',
  'get_post_analytics',
  'get_cached_post_analytics',
  'get_total_impressions',
  'get_platform_metrics',
  'get_history',
  'get_media',
  'tiktok_ads_read',
  'instagram_account_read',
  'facebook_page_read',
];

/**
 * Claude in Chrome tools a run may use when the user turns the browser on:
 * enough to open a public page, search it and read it. Running scripts in the
 * page and uploading files stay out.
 */
export const BROWSER_TOOLS = [
  'list_connected_browsers',
  'select_browser',
  'tabs_context_mcp',
  'tabs_create_mcp',
  'tabs_close_mcp',
  'navigate',
  'read_page',
  'get_page_text',
  'find',
  'computer',
  'form_input',
];

/**
 * Variables that tie a process to one running Claude Code session. If OpenAdStudio
 * was started from a terminal inside Claude Code, the run must not inherit them.
 * Provider and auth variables (ANTHROPIC_*, CLAUDE_CODE_USE_*) are left alone.
 */
export const SESSION_ENV = [
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_CHILD_NOTES_DIR',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_SSE_PORT',
  'CLAUDE_PID',
  'CLAUDE_EFFORT',
];

/** Built-in tools a research run may see at all. Scheduling, messaging, worktrees and the rest stay out. */
export const BUILT_IN_TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'Agent', 'ToolSearch'];

/** Built-in tools of a run that reads and writes the workspace only, and the ones it is refused by name as well. */
export const OFFLINE_TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep'];
const OFFLINE_DENIED = ['WebSearch', 'WebFetch', 'Agent', 'mcp__upload-post', 'mcp__claude-in-chrome'];

/** The long options an installed `claude` knows, read from its --help, so an older CLI is never sent a flag it rejects. */
export function parseHelpFlags(helpText) {
  return [...new Set(String(helpText ?? '').match(/--[a-zA-Z][a-zA-Z-]+/g) ?? [])];
}

/**
 * Permissions, in order of what they protect:
 * - cwd is the workspace and the mode is acceptEdits, so files are written
 *   there without prompts while reads and writes outside it are refused;
 * - no shell at all, and of the built-in tools only the ones research needs;
 * - only our MCP config is loaded (the user's other connectors stay out), and
 *   of its tools only the read-only ones are approved: with nobody to answer a
 *   prompt, every other tool call is refused;
 * - the user's own skills and commands are off, so a run behaves the same on
 *   every machine.
 */
export function buildClaudeCommand({ bin, flags = null, mcpConfigPath, uploadPost = false, allowBrowser = false, model = null, resume = null, offline = false, baseEnv = process.env }) {
  // `flags` is what the installed CLI supports; when unknown, assume a current one.
  const supports = (flag) => !flags || flags.includes(flag);
  // An offline run (writing and judging the ad) reads text others wrote: it gets the workspace's files and nothing
  // that could carry them out (no web, no Upload-Post, no helper agents, no browser).
  const allowed = offline ? [] : ['WebSearch', 'WebFetch'];
  if (uploadPost && !offline) allowed.push(...UPLOAD_POST_READ_TOOLS.map((tool) => `mcp__upload-post__${tool}`));
  if (allowBrowser && !offline) allowed.push(...BROWSER_TOOLS.map((tool) => `mcp__claude-in-chrome__${tool}`));

  const args = [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--permission-mode', 'acceptEdits',
    '--strict-mcp-config',
    '--mcp-config', mcpConfigPath,
    ...(allowed.length ? ['--allowedTools', allowed.join(',')] : []),
    '--disallowedTools', offline ? ['Bash', ...OFFLINE_DENIED].join(',') : 'Bash',
  ];
  if (supports('--tools')) args.push('--tools', (offline ? OFFLINE_TOOLS : BUILT_IN_TOOLS).join(','));
  if (supports('--disable-slash-commands')) args.push('--disable-slash-commands');
  if (supports('--chrome')) args.push(allowBrowser && !offline ? '--chrome' : '--no-chrome');
  // Without it a run could wait on a prompt nobody will answer.
  if (supports('--permission-prompts')) args.push('--permission-prompts', 'none');
  if (model) args.push('--model', model);
  // The chat's session (chat.mjs), so a message is answered by the brain that remembers the ones before it.
  if (resume && /^[\w-]{8,80}$/.test(resume) && supports('--resume')) args.push('--resume', resume);

  const env = { ...baseEnv };
  for (const name of SESSION_ENV) delete env[name];
  return { bin, args, env };
}

/** `authorization` is the whole header value: `ApiKey <key>` or `Bearer <sign-in token>`. */
export function claudeMcpConfig({ authorization, mcpUrl }) {
  const mcpServers = {};
  if (authorization) {
    mcpServers['upload-post'] = { type: 'http', url: mcpUrl, headers: { Authorization: authorization } };
  }
  return { mcpServers };
}

const clip = (text, max) => {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** One short line saying what a tool call is about, for the activity log. */
export function describeTool(name, input = {}) {
  // Claude Code loads some tools on demand; that step says nothing about the research.
  if (name === 'ToolSearch') return { name: 'Loading tools', detail: '' };
  // A helper the brain starts for a batch of reading; its own steps follow, marked as `sub`.
  if (name === 'Agent' || name === 'Task') return { name: 'Helper', detail: clip(input.description ?? input.prompt ?? '', 160) };
  const short = name.replace(/^mcp__upload-post__/, 'Upload-Post · ').replace(/^mcp__claude-in-chrome__/, 'Browser · ');
  // Files are named the way the user knows them (business.json, ads/acme-01.json), not by their full path.
  const file = typeof input.file_path === 'string' ? input.file_path.split(/[\\/]/).slice(-2).join('/').replace(/^(?!ads\/)[^/]*\//, '') : null;
  const detail = input.url ?? input.query ?? file ?? input.pattern ?? input.action ?? input.platform ?? input.prompt ?? input.description ?? '';
  return { name: short, detail: clip(detail, 160) };
}

/** Turns one line of `--output-format stream-json` into zero or more log events. */
export function parseClaudeLine(line) {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    return [];
  }
  const sub = Boolean(event.parent_tool_use_id);

  if (event.type === 'system' && event.subtype === 'init') {
    return [{
      kind: 'init',
      model: event.model ?? null,
      mcp: (event.mcp_servers ?? []).map((server) => ({ name: server.name, status: server.status })),
      session_id: event.session_id ?? null,
    }];
  }
  if (event.type === 'system' && event.subtype === 'permission_denied') {
    return [{ kind: 'denied', name: describeTool(event.tool_name ?? 'tool').name }];
  }
  if (event.type === 'system' && event.subtype === 'api_retry') {
    return [{ kind: 'notice', text: `Claude is retrying (${event.error ?? 'error'}, attempt ${event.attempt}).` }];
  }
  if (event.type === 'assistant') {
    const out = [];
    for (const block of event.message?.content ?? []) {
      // A helper's report is working material for the brain: the log keeps only how it starts.
      if (block.type === 'text' && block.text?.trim()) out.push({ kind: 'text', text: sub ? clip(block.text, 320) : block.text.trim().slice(0, 4000), sub });
      if (block.type === 'tool_use') out.push({ kind: 'tool', ...describeTool(block.name, block.input), sub });
    }
    return out;
  }
  if (event.type === 'user' && Array.isArray(event.message?.content)) {
    return event.message.content
      .filter((block) => block.type === 'tool_result' && block.is_error)
      .map((block) => ({ kind: 'tool_error', text: clip(typeof block.content === 'string' ? block.content : JSON.stringify(block.content), 240), sub }));
  }
  if (event.type === 'result') {
    return [{
      kind: 'result',
      ok: event.subtype === 'success' && !event.is_error,
      text: typeof event.result === 'string' ? event.result : '',
      cost_usd: typeof event.total_cost_usd === 'number' ? event.total_cost_usd : null,
      duration_ms: event.duration_ms ?? null,
      turns: event.num_turns ?? null,
      denials: Array.isArray(event.permission_denials) ? event.permission_denials.length : 0,
    }];
  }
  return [];
}
