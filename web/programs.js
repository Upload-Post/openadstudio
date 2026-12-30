// The AIs people have, each with what connects it to OpenAdStudio (docs/web.md, "Agents sign in") and what makes it come by
// itself (the same, "The alarm clock"). It is what their own pages say of them, read on 28 Dec 2026: when one of them moves
// its buttons, this is the place to say so.
//
// Words and lines alone: no page is drawn here. `url` is where OpenAdStudio is, and the agents work at `<url>/mcp`.

/** Where the agents work, and what each knows it by. On a computer `openadstudio` is the one that runs there (server/mcp.mjs addOpenAds). */
const door = (url) => `${url}/mcp`;
const quoted = (value) => `'${JSON.stringify(value)}'`;
/** What starts the helper on a computer (server/helper): it draws the scenes, and brings each film to the AI that cuts it. As it goes in a settings file, and as it goes after a command. */
const HELPER = ['-y', '@upload-post/openadstudio', 'helper'];
const program = (url) => ({ command: 'npx', args: HELPER, env: { OPENADSTUDIO_URL: url } });
const EDITS = 'So it can draw and edit your videos on your computer, for free.';
const YES = 'It asks you to sign in: say yes here.';
/** A line for a terminal with the words of an agent in it, whole: they have double quotes inside, and never single ones. */
const inShell = (words) => `'${words}'`;
/** What one that has a clock of its own is told, in a chat. */
const DAILY = (words) => `Every day at 8:00, do this by yourself: ${words}`;
/** What ChatGPT is told: it may ask OpenAdStudio itself to be called when something happens (server/wake.mjs EVENT), where its plan has that. */
const WATCH = (words) => `Watch the event ads.look of OpenAdStudio, and each time it comes do this by yourself: ${words} If you cannot watch events, do it every day at 8:00 instead.`;
/** One that is told in a chat to come each day. Not all of them can use OpenAdStudio while nobody is there, and they say so themselves. */
const daily = (name, more = null, say = DAILY) => ({
  steps: ({ words }) => [{ text: `Say this to ${name}, in a chat:`, copy: [say(words)] }, ...(more ? [{ text: more }] : []), { text: `If ${name} answers that it cannot do that by itself, it only comes when you tell it. Another AI of the list can do this part.` }],
});
/** Claude's own, for whoever has it on the web and for whoever has it in a terminal. */
const task = (first = []) => ({
  fields: ['Fire URL', 'Token'],
  steps: ({ words }) => [
    ...first,
    { text: 'Open your scheduled tasks in Claude, and press New task.', at: ['Open them', 'https://claude.ai/code/routines'] },
    { text: 'Name it OpenAdStudio, and paste this as its instructions:', copy: [words] },
    { text: 'In Trigger press +, choose API, and press Create. It shows you a token, once.' },
    { text: 'Paste its Fire URL and that token here.' },
  ],
});

/**
 * Each one: `name`, and `steps(url)`, what to do in order: `text`, with `at` when it is done on a page of theirs, and
 * `copy` the lines to paste. `terminal`: it is one of a terminal, whose lines can be copied all at once. `match`: how the
 * one that signed in is told to be this one, when its name alone does not say so.
 *
 * `here(url)`: the same for one on their own computer that has the helper too, which is what it takes to draw a scene and
 * cut a film where there is no workshop. The ones that are on the web have no computer to do it on. Claude Code's and
 * Codex's are in views/agent.js (linesFor), each with a tick of its own.
 *
 * `alarm`: what makes it come by itself, in steps too: `words` is what it is told to do, `url` where OpenAdStudio is and
 * `zone` where the clock of the person is. With `fields`, the names it gives to an address and a key of its own, it is
 * called there when something happens; without them it only has a clock of its own. With no `alarm` it has neither.
 */
export const PROGRAMS = {
  claude: {
    name: 'Claude',
    match: /^claude$/i,
    steps: (url) => [
      { text: 'Open your connectors in Claude, press + Add, then Add custom connector.', at: ['Open them', 'https://claude.ai/customize/connectors'] },
      { text: 'Name it OpenAdStudio, and paste this address:', copy: [door(url)] },
      { text: YES },
    ],
    alarm: task(),
  },
  'claude-code': {
    name: 'Claude Code',
    terminal: true,
    steps: (url) => [
      { text: 'So it can work here.', copy: [`claude mcp add --transport http --scope user openadstudio-web ${door(url)}`] },
      { text: 'It signs in. Your browser opens: say yes.', copy: ['claude mcp login openadstudio-web'] },
    ],
    alarm: {
      ...task(),
      steps: ({ words, url }) => [
        { text: 'Its tasks work with the connectors you have in Claude, and not with those of your terminal. If OpenAdStudio is not there yet, press + Add, then Add custom connector, and paste this address:', at: ['Open them', 'https://claude.ai/customize/connectors'], copy: [door(url)] },
        ...task().steps({ words }),
      ],
    },
  },
  chatgpt: {
    name: 'ChatGPT',
    steps: (url) => [
      { text: 'Open your plugins in ChatGPT, press +, then Add custom MCP server. If it is not there, your plan does not have it yet.', at: ['Open them', 'https://chatgpt.com/plugins'] },
      { text: 'Name it OpenAdStudio, choose OAuth, and paste this as the Server URL:', copy: [door(url)] },
      { text: `Press I understand and want to continue, then Create as a plugin, and install it. ${YES}` },
      { text: 'In a chat, call it with @OpenAdStudio.' },
    ],
    alarm: daily('ChatGPT', null, WATCH),
  },
  codex: {
    name: 'Codex',
    terminal: true,
    steps: (url) => [{ text: 'So it can work here. Your browser opens: say yes.', copy: [`codex mcp add openadstudio-web --url ${door(url)}`] }],
    alarm: daily('Codex', 'It is the Codex app that does it, and it has to be open at that hour.'),
  },
  gemini: {
    name: 'Gemini',
    steps: (url) => [
      { text: 'Open the Developer Mode of Gemini, and press + Create new.', at: ['Open it', 'https://gemini.google.com/devmode'] },
      { text: 'Paste this as the MCP Server URL, and press Next:', copy: [door(url)] },
      { text: `Accept what it says of custom apps, press Connect, and name it OpenAdStudio. ${YES}` },
    ],
    alarm: daily('Gemini'),
  },
  'gemini-cli': {
    name: 'Gemini CLI',
    match: /^gemini cli$/i,
    terminal: true,
    steps: (url) => [
      { text: 'So it can work here.', copy: [`gemini mcp add --transport http --scope user openadstudio ${door(url)}`] },
      { text: 'Inside Gemini, this signs it in. Your browser opens: say yes.', copy: ['/mcp auth openadstudio'] },
    ],
    // Its own words for what goes to the program are after `--`: a `-y` before it is Gemini's.
    here: (url) => [
      { text: 'So it can work here.', copy: [`gemini mcp add --transport http --scope user openadstudio-web ${door(url)}`] },
      { text: EDITS, copy: [`gemini mcp add --scope user -e OPENADSTUDIO_URL=${url} openadstudio-helper npx -- ${HELPER.join(' ')}`] },
      { text: 'Inside Gemini, this signs it in. Your browser opens: say yes.', copy: ['/mcp auth openadstudio-web'] },
    ],
  },
  grok: {
    name: 'Grok',
    match: /^grok$/i,
    steps: (url) => [
      { text: 'Open your connectors in Grok, press New Connector, then Custom.', at: ['Open them', 'https://grok.com/connectors'] },
      { text: 'Name it OpenAdStudio, and paste this address:', copy: [door(url)] },
      { text: YES },
    ],
    alarm: daily('Grok'),
  },
  'grok-bot': {
    name: 'Grok Bot',
    steps: (url) => [
      { text: 'In Grok Bot, open Connect apps, then Add a custom connector.' },
      { text: 'Name it OpenAdStudio, choose Remote HTTPS, and paste this as the Server URL:', copy: [door(url)] },
      { text: `Press Add plugin. ${YES}` },
    ],
    alarm: {
      fields: ['Address', 'Key'],
      steps: ({ words }) => [
        { text: 'Say this to Grok Bot, in a chat:', copy: [`Set up a routine named OpenAdStudio with a webhook trigger. When it is called, do this: ${words}`] },
        { text: 'Open that routine. Its Webhook section has an address and a key: paste them here.' },
      ],
    },
  },
  muse: {
    name: 'Muse',
    match: /^muse$/i,
    steps: (url) => [
      { text: 'Say this to Muse, in a chat:', copy: [`Create a Custom Connector named OpenAdStudio for this remote MCP server: ${door(url)} Use Streamable HTTP with OAuth authentication, and start the secure sign-in so that I can authorize it. Do not ask me for a password or a key in this conversation.`] },
      { text: 'Press Connect, and say yes here.' },
    ],
    alarm: daily('Muse'),
  },
  'muse-code': {
    name: 'Muse Code',
    terminal: true,
    steps: (url) => [
      { text: 'Put this in ~/.config/muse/settings.json:', copy: [JSON.stringify({ schema_version: 1, mcp_servers: { openadstudio: { transport: 'streamable_http', url: door(url) } } })] },
      { text: 'It signs in. Your browser opens: say yes.', copy: ['muse mcp login openadstudio'] },
    ],
    here: (url) => [
      { text: `Put this in ~/.config/muse/settings.json. ${EDITS}`, copy: [JSON.stringify({ schema_version: 1, mcp_servers: { 'openadstudio-web': { transport: 'streamable_http', url: door(url) }, 'openadstudio-helper': { transport: 'stdio', ...program(url) } } })] },
      { text: 'It signs in. Your browser opens: say yes.', copy: ['muse mcp login openadstudio-web'] },
    ],
  },
  cursor: {
    name: 'Cursor',
    steps: (url) => [
      { text: 'Put this in ~/.cursor/mcp.json:', copy: [JSON.stringify({ mcpServers: { openadstudio: { url: door(url) } } })] },
      { text: `In Cursor, open Customize at the side and turn OpenAdStudio on. ${YES}` },
    ],
    here: (url) => [
      { text: `Put this in ~/.cursor/mcp.json. ${EDITS}`, copy: [JSON.stringify({ mcpServers: { 'openadstudio-web': { url: door(url) }, 'openadstudio-helper': program(url) } })] },
      { text: `In Cursor, open Customize at the side and turn both of them on. ${YES}` },
    ],
    alarm: {
      fields: ['Webhook address', 'Key'],
      steps: ({ words }) => [
        { text: 'Open your automations in Cursor and make a new one, with a webhook as its trigger.', at: ['Open them', 'https://cursor.com/automations'] },
        { text: 'Paste this as its prompt:', copy: [words] },
        { text: 'In Tools add an MCP server, OpenAdStudio, and save it.' },
        { text: 'Paste its webhook address here, and the key it makes with Generate auth header.' },
      ],
    },
  },
  openclaw: {
    name: 'OpenClaw',
    terminal: true,
    steps: (url) => [
      { text: 'So it can work here.', copy: [`openclaw mcp set openadstudio ${quoted({ url: door(url), transport: 'streamable-http', auth: 'oauth' })}`] },
      { text: 'It signs in. Your browser opens: say yes.', copy: ['openclaw mcp login openadstudio'] },
    ],
    here: (url) => [
      { text: 'So it can work here.', copy: [`openclaw mcp set openadstudio-web ${quoted({ url: door(url), transport: 'streamable-http', auth: 'oauth' })}`] },
      { text: EDITS, copy: [`openclaw mcp set openadstudio-helper ${quoted(program(url))}`] },
      { text: 'It signs in. Your browser opens: say yes.', copy: ['openclaw mcp login openadstudio-web'] },
    ],
    alarm: { steps: ({ words, zone }) => [{ text: 'So it comes each morning.', copy: [`openclaw automations create "0 8 * * *" ${inShell(words)} --name "OpenAdStudio" --tz "${zone}" --session isolated`] }] },
  },
  hermes: {
    name: 'Hermes',
    terminal: true,
    steps: (url) => [
      { text: 'So it can work here.', copy: [`hermes mcp add openadstudio --url ${door(url)} --auth oauth`] },
      { text: 'It signs in. Your browser opens: say yes.', copy: ['hermes mcp login openadstudio'] },
    ],
    // What goes to the program is the last thing of the line, always.
    here: (url) => [
      { text: 'So it can work here.', copy: [`hermes mcp add openadstudio-web --url ${door(url)} --auth oauth`] },
      { text: EDITS, copy: [`hermes mcp add openadstudio-helper --env OPENADSTUDIO_URL=${url} --command npx --args ${HELPER.join(' ')}`] },
      { text: 'It signs in. Your browser opens: say yes.', copy: ['hermes mcp login openadstudio-web'] },
    ],
    alarm: { steps: ({ words, zone }) => [{ text: 'So it comes each morning.', copy: [`hermes cron create "0 8 * * *" --timezone ${zone} ${inShell(words)}`] }] },
  },
  other: {
    name: 'Another one',
    match: /$^/,
    steps: (url) => [
      { text: 'Any AI that takes an MCP server can work here. Give it this address:', copy: [door(url)] },
      { text: YES },
    ],
    alarm: {
      fields: ['Address', 'Key, if it has one'],
      steps: ({ words }) => [
        { text: 'Any AI that can be started at an address will do, and so will n8n, Make or Zapier. Tell it to do this when it is called:', copy: [words] },
        { text: 'Paste its address here. OpenAdStudio sends it a message that says why it calls.' },
      ],
    },
  },
};

/** Which of them an agent that signed in is, by its name, or null. */
export const programOf = (agent) => Object.entries(PROGRAMS).find(([, { name, match }]) => (match ? match.test(agent.name) : agent.name.toLowerCase() === name.toLowerCase()))?.[0] ?? null;
