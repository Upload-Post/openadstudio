import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BUILT_IN_TOOLS, SESSION_ENV, buildClaudeCommand, claudeMcpConfig, parseClaudeLine, parseHelpFlags } from '../server/engines/claude.mjs';
import { CODEX_UPLOAD_POST_ENV, buildCodexCommand, codexModel, doorsIn, parseCodexLine } from '../server/engines/codex.mjs';
import { pickEngine, publicEngine } from '../server/engines/index.mjs';

const valueOf = (args, flag) => args[args.indexOf(flag) + 1];

test('a Claude research run has no shell, no outside connectors and no prompts', () => {
  const { args } = buildClaudeCommand({ bin: 'claude', mcpConfigPath: '/tmp/x.json', uploadPost: true });
  assert.equal(args[0], '-p');
  assert.equal(valueOf(args, '--permission-mode'), 'acceptEdits');
  assert.equal(valueOf(args, '--disallowedTools'), 'Bash');
  assert.equal(valueOf(args, '--mcp-config'), '/tmp/x.json');
  assert.ok(args.includes('--strict-mcp-config'));
  assert.ok(args.includes('--disable-slash-commands'));
  assert.ok(args.includes('--no-chrome'));
  assert.equal(valueOf(args, '--permission-prompts'), 'none');
  // Nothing that schedules, messages another session or leaves the workspace is even visible.
  assert.deepEqual(valueOf(args, '--tools').split(','), BUILT_IN_TOOLS);
  for (const tool of ['Bash', 'CronCreate', 'RemoteTrigger', 'SendMessage', 'Workflow', 'EnterWorktree']) assert.ok(!BUILT_IN_TOOLS.includes(tool), tool);

  const allowed = valueOf(args, '--allowedTools').split(',');
  assert.ok(allowed.includes('WebSearch'));
  assert.ok(allowed.includes('mcp__upload-post__tiktok_ads_read'));
  // File tools are left to acceptEdits, which keeps them inside the workspace.
  for (const tool of ['Bash', 'Read', 'Write', 'Edit']) assert.ok(!allowed.includes(tool), `${tool} must not be pre-approved`);
  // Nothing that publishes, spends or changes an account.
  assert.ok(!allowed.some((tool) => /manage_|upload_|create_|delete_|send_|edit_/.test(tool)));
  assert.ok(!allowed.some((tool) => tool.startsWith('mcp__claude-in-chrome')));
});

test('the browser is only there when the user turned it on', () => {
  const { args } = buildClaudeCommand({ bin: 'claude', mcpConfigPath: '/tmp/x.json', allowBrowser: true });
  assert.ok(args.includes('--chrome'));
  assert.ok(!args.includes('--no-chrome'));
  const allowed = valueOf(args, '--allowedTools').split(',');
  assert.ok(allowed.includes('mcp__claude-in-chrome__navigate'));
  assert.ok(allowed.includes('mcp__claude-in-chrome__get_page_text'));
  for (const tool of ['javascript_tool', 'file_upload', 'upload_image', 'browser_batch']) assert.ok(!allowed.includes(`mcp__claude-in-chrome__${tool}`), tool);
  assert.ok(!valueOf(args, '--allowedTools').includes('mcp__upload-post__'));
});

test('a run that writes or judges the ad reads the workspace only: no web, no Upload-Post, no helpers, no browser', () => {
  const { args } = buildClaudeCommand({ bin: 'claude', mcpConfigPath: '/tmp/x.json', uploadPost: true, allowBrowser: true, offline: true });
  assert.equal(valueOf(args, '--tools'), 'Read,Write,Edit,Glob,Grep');
  assert.ok(!args.includes('--allowedTools'));
  for (const tool of ['Bash', 'WebSearch', 'WebFetch', 'Agent', 'mcp__upload-post']) assert.ok(valueOf(args, '--disallowedTools').split(',').includes(tool), tool);
  assert.ok(args.includes('--no-chrome'));
});

test('an older Claude Code does not get a flag it does not know', () => {
  const flags = parseHelpFlags('  -p, --print   Print\n  --mcp-config <configs...>\n  --allowedTools, --allowed-tools <tools...>\n');
  assert.deepEqual(flags, ['--print', '--mcp-config', '--allowedTools', '--allowed-tools']);
  const { args } = buildClaudeCommand({ bin: 'claude', flags, mcpConfigPath: '/tmp/x.json', allowBrowser: true });
  for (const flag of ['--permission-prompts', '--tools', '--disable-slash-commands', '--chrome', '--no-chrome']) assert.ok(!args.includes(flag), flag);
  assert.equal(valueOf(args, '--disallowedTools'), 'Bash');
  assert.deepEqual(parseHelpFlags(undefined), []);
});

test('a run does not inherit the Claude Code session OpenAdStudio was started from', () => {
  const baseEnv = { PATH: '/usr/bin', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'abc', ANTHROPIC_API_KEY: 'keep-me', CLAUDE_CODE_USE_BEDROCK: '1' };
  const { env } = buildClaudeCommand({ bin: 'claude', mcpConfigPath: '/tmp/x.json', baseEnv });
  for (const name of SESSION_ENV) assert.equal(env[name], undefined);
  assert.equal(env.ANTHROPIC_API_KEY, 'keep-me');
  assert.equal(env.CLAUDE_CODE_USE_BEDROCK, '1');
  assert.equal(baseEnv.CLAUDECODE, '1', 'the caller environment is not modified');
});

test('the Upload-Post key goes in the MCP config file, never on the command line', () => {
  const { args } = buildClaudeCommand({ bin: 'claude', mcpConfigPath: '/tmp/x.json', uploadPost: true });
  assert.ok(!args.join(' ').includes('SECRET'));
  const config = claudeMcpConfig({ authorization: 'ApiKey SECRET', mcpUrl: 'https://mcp.example/mcp' });
  assert.equal(config.mcpServers['upload-post'].headers.Authorization, 'ApiKey SECRET');
  assert.equal(claudeMcpConfig({ authorization: 'Bearer up_oauth_x', mcpUrl: 'x' }).mcpServers['upload-post'].headers.Authorization, 'Bearer up_oauth_x');
  assert.deepEqual(claudeMcpConfig({ authorization: null, mcpUrl: 'x' }), { mcpServers: {} });
});

test('Claude stream lines become log events', () => {
  const init = parseClaudeLine(JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-x', session_id: 's1', mcp_servers: [{ name: 'upload-post', status: 'connected', extra: 1 }] }));
  assert.deepEqual(init, [{ kind: 'init', model: 'claude-x', mcp: [{ name: 'upload-post', status: 'connected' }], session_id: 's1' }]);

  const turn = parseClaudeLine(
    JSON.stringify({
      type: 'assistant',
      message: {
        content: [
          { type: 'thinking', thinking: 'hidden' },
          { type: 'text', text: ' Reading the site. ' },
          { type: 'tool_use', name: 'WebFetch', input: { url: 'https://example.com/pricing', prompt: 'prices' } },
          { type: 'tool_use', name: 'mcp__upload-post__get_analytics', input: { platform: 'tiktok' } },
        ],
      },
    })
  );
  assert.deepEqual(turn, [
    { kind: 'text', text: 'Reading the site.', sub: false },
    { kind: 'tool', name: 'WebFetch', detail: 'https://example.com/pricing', sub: false },
    { kind: 'tool', name: 'Upload-Post · get_analytics', detail: 'tiktok', sub: false },
  ]);

  const files = parseClaudeLine(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: '/home/u/.openads/workspaces/default/business.json' } }, { type: 'tool_use', name: 'Write', input: { file_path: '/home/u/.openads/workspaces/default/ads/acme-01.json' } }, { type: 'tool_use', name: 'ToolSearch', input: { query: 'select:WebSearch' } }] } }));
  assert.deepEqual(files.map((event) => [event.name, event.detail]), [['Write', 'business.json'], ['Write', 'ads/acme-01.json'], ['Loading tools', '']]);

  const failed = parseClaudeLine(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', is_error: true, content: 'HTTP 403' }, { type: 'tool_result', content: 'fine' }] } }));
  assert.deepEqual(failed, [{ kind: 'tool_error', text: 'HTTP 403', sub: false }]);

  const [result] = parseClaudeLine(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Done.', total_cost_usd: 0.42, duration_ms: 1000, num_turns: 7, permission_denials: [{}] }));
  assert.equal(result.ok, true);
  assert.equal(result.cost_usd, 0.42);
  assert.equal(result.denials, 1);

  assert.equal(parseClaudeLine(JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true }))[0].ok, false);
  assert.deepEqual(parseClaudeLine('not json'), []);
  assert.deepEqual(parseClaudeLine(JSON.stringify({ type: 'rate_limit_event' })), []);
});

test('Codex gets the key through the environment and the prompt on stdin', () => {
  const { args, env } = buildCodexCommand({ bin: 'codex', workspace: '/w', authorization: 'ApiKey SECRET', mcpUrl: 'https://mcp.example/mcp', baseEnv: { PATH: '/usr/bin' } });
  assert.deepEqual(args.slice(0, 2), ['exec', '--json']);
  assert.equal(valueOf(args, '--sandbox'), 'workspace-write');
  assert.equal(valueOf(args, '-C'), '/w');
  assert.equal(args.at(-1), '-');
  assert.ok(!args.join(' ').includes('SECRET'));
  assert.equal(env[CODEX_UPLOAD_POST_ENV], 'ApiKey SECRET');

  assert.deepEqual(parseCodexLine(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Hi' } })), [{ kind: 'text', text: 'Hi' }]);
  assert.deepEqual(parseCodexLine(JSON.stringify({ type: 'item.started', item: { type: 'agent_message', text: 'Hi' } })), []);
});

test('the engine in use is the chosen one when it works, else the first that does', () => {
  const claude = { id: 'claude', installed: true, logged_in: true, bin: '/x/claude', flags: ['--tools'] };
  const codex = { id: 'codex', installed: true, logged_in: false, bin: '/x/codex' };
  assert.equal(pickEngine([claude, codex], 'codex').id, 'claude');
  assert.equal(pickEngine([claude, { ...codex, logged_in: true }], 'codex').id, 'codex');
  assert.equal(pickEngine([{ ...claude, installed: false }, codex], null), null);
  assert.deepEqual(Object.keys(publicEngine(claude)), ['id', 'installed', 'logged_in']);
});

test('Codex is asked for a model only by a plain name', () => {
  assert.equal(codexModel(' gpt-6.3-astra '), 'gpt-6.3-astra');
  for (const bad of [null, undefined, '', 'x', 'a model', '--dangerously-bypass', 'm"; rm', 5]) assert.equal(codexModel(bad), null, String(bad));
  const { args } = buildCodexCommand({ bin: 'codex', workspace: '/w', mcpUrl: 'https://mcp.example', model: codexModel('gpt-6.3-astra'), offline: true });
  assert.deepEqual(args.slice(-3), ['--model', 'gpt-6.3-astra', '-']);
  assert.ok(!buildCodexCommand({ bin: 'codex', workspace: '/w', mcpUrl: 'https://mcp.example', model: codexModel('--x y') }).args.includes('--model'));
});

test('a run of the panel never gets the tools that film and launch: they are for the owner’s own terminal', () => {
  const { args } = buildCodexCommand({ bin: 'codex', workspace: '/w', mcpUrl: 'https://mcp.example' });
  for (const name of ['openadstudio', 'openads']) assert.ok(args.includes(`mcp_servers.${name}={ command = "node", enabled = false }`), name);
  // Nor a shell with the network, in research either: from there it would reach the panel, and answer for the owner.
  for (const offline of [true, false]) assert.ok(buildCodexCommand({ bin: 'codex', workspace: '/w', mcpUrl: 'https://mcp.example', offline }).args.includes('sandbox_workspace_write.network_access=false'));
  assert.ok(buildClaudeCommand({ bin: 'claude', mcpConfigPath: '/w/mcp.json' }).args.includes('--strict-mcp-config'));
});

test('a door the owner has in their own Codex is only switched off, whatever is behind it: Codex refuses a program and an address in one entry', () => {
  const local = (name) => `[mcp_servers.${name}]\ncommand = "node"\nargs = ["/x/bin/${name}.mjs", "mcp"]\n`;
  const web = (name) => `[mcp_servers.${name}]\nurl = "https://openadstudio.example.com/mcp"\n`;
  const helper = (name) => `[mcp_servers.${name}-helper]\ncommand = "npx"\n\n[mcp_servers.${name}-helper.env]\nOPENADSTUDIO_URL = "http://127.0.0.1:47000"\n`;
  const whole = (name) => `mcp_servers.${name}={ command = "node", enabled = false }`;
  const no = (name) => `mcp_servers.${name}.enabled=false`;
  const off = (settings) => buildCodexCommand({ bin: 'codex', workspace: '/w', mcpUrl: 'https://mcp.example', settings }).args.filter((arg) => arg.startsWith('mcp_servers.openad'));
  // It was called openads before: whoever added it then has it by that name, and one name is never the other's.
  const names = ['openadstudio', 'openads'];

  // Nothing there: the whole entry, as before. One that says only `enabled` is refused.
  for (const settings of ['', undefined, null, 'model = "gpt-6.3-astra"\n[mcp_servers.other]\ncommand = "node"\n', '# [mcp_servers.openadstudio]\n']) assert.deepEqual(off(settings), names.map(whole), String(settings));
  for (const [name, other] of [names, [...names].reverse()]) {
    assert.deepEqual(off(local(name)), [whole(other), no(name)]);
    // The address of the web version pasted under the name of the local one, as its page said it once.
    assert.deepEqual(off(web(name)), [whole(other), no(name)]);
    // All that the page and the README tell them to paste: none of it is left open to a run.
    assert.deepEqual(off(`${local(name)}\n${web(`${name}-web`)}\n${helper(name)}`), [whole(other), no(name), no(`${name}-web`), no(`${name}-helper`)]);
    assert.deepEqual(off(`${web(`${name}-web`)}${helper(name)}`), [...names.map(whole), no(`${name}-web`), no(`${name}-helper`)]);
    // However it is written by hand.
    for (const settings of [`[mcp_servers."${name}"]\r\nurl = "x"\r\n`, `  [ mcp_servers . ${name} ]\n`, `[mcp_servers.'${name}'.env]\nA = "b"\n`, `mcp_servers.${name}.url = "x"\n`, `[mcp_servers]\n${name} = { url = "x" }\n`, `[mcp_servers]\n"${name}".command = "node"\n`]) assert.deepEqual(doorsIn(settings), [name], settings);
  }
  assert.deepEqual(off(`${local('openads')}${local('openadstudio')}`), [no('openadstudio'), no('openads')]);
  // And what only speaks of it is not one.
  for (const settings of ['developer_instructions = """\n[mcp_servers.openadstudio]\nurl = "x"\n"""\n', '[projects."/Users/x/openadstudio"]\ntrust_level = "trusted"\n', '[other]\nopenadstudio = "x"\n', 'openads = "x"\n']) assert.deepEqual(doorsIn(settings), [], settings);
});
