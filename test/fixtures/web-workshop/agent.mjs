/**
 * An agent that has no computer, in the tests of the workshop: it comes in with a personal key, as one does whose program
 * cannot sign in, and all it has are the tools of `/mcp`. `use(name, args)` answers `{ text, pictures, failed, status }`,
 * `call` the words of one that has to go well.
 */
export async function agentWithKey({ url, page, name = 'Grok Bot' }) {
  const made = await page.api('POST', '/oauth/agents', { name });
  if (made.status !== 200) throw new Error(`No key was made: ${made.status} ${made.text}`);
  let count = 0;
  let session = null;
  const post = (body) =>
    fetch(`${url}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${made.body.key}`, ...(session ? { 'mcp-session-id': session } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', ...body }),
    });
  const hello = await post({ id: (count += 1), method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'grok-bot', version: '1' } } });
  if (!hello.ok) throw new Error(`Not let in: ${hello.status}`);
  session = hello.headers.get('mcp-session-id');
  const { result } = await hello.json();
  await post({ method: 'notifications/initialized' });
  const agent = {
    ...made.body,
    instructions: result.instructions,
    /** Everything it was ever told. */
    heard: [],
    tools: async () => (await (await post({ id: (count += 1), method: 'tools/list' })).json()).result.tools,
    async use(tool, args = {}) {
      const answer = await post({ id: (count += 1), method: 'tools/call', params: { name: tool, arguments: args } });
      if (!answer.ok) return { status: answer.status, text: '', pictures: [], failed: true };
      const { result: got } = await answer.json();
      const text = got.content.filter(({ type }) => type === 'text').map((item) => item.text).join('\n');
      agent.heard.push(text);
      return { status: 200, text, pictures: got.content.filter(({ type }) => type === 'image').map(({ data, mimeType }) => ({ type: mimeType, bytes: Buffer.from(data, 'base64') })), failed: Boolean(got.isError) };
    },
    async call(tool, args = {}) {
      const said = await agent.use(tool, args);
      if (said.failed) throw new Error(`${tool} ${JSON.stringify(args).slice(0, 300)}: ${said.status} ${said.text}`);
      return said;
    },
    /** Begins a piece of work and reads its brief whole, as it is told to. Answers its tools with the ticket in them. */
    async take(args) {
      const { text } = await agent.call('work', args);
      const ticket = /"ticket":"([^"]+)"/.exec(text)?.[1];
      if (!ticket) throw new Error(`No ticket: ${text}`);
      const reads = (more) => agent.call('workshop', { ticket, ...more });
      const writes = (more) => agent.call('workshop_write', { ticket, ...more });
      const begun = await reads({ action: 'begin' });
      let brief = '';
      for (let from = 1; from; ) {
        const part = (await reads({ action: 'read', path: 'brief.md', from })).text;
        from = Number(/"from":(\d+)\}/.exec(part.split('\n')[0])?.[1]) || null;
        brief += part.slice(part.indexOf('\n') + 1);
      }
      return {
        ticket,
        said: text,
        begun,
        brief,
        reads,
        writes,
        read: async (path) => (await reads({ action: 'read', path })).text.split('\n').slice(2).join('\n'),
        write: (path, what) => writes({ action: 'write', path, text: typeof what === 'string' ? what : JSON.stringify(what, null, 1) }),
        send: (reply) => writes({ action: 'send', reply }),
        /** Something that may take longer than one call: it is waited for until it ends. */
        async long(more) {
          let said = await reads(more);
          while (/^Still at work/.test(said.text)) said = await reads({ action: 'wait' });
          return said;
        },
      };
    },
  };
  return agent;
}
