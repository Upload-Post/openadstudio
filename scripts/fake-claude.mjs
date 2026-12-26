#!/usr/bin/env node
// A stand-in for the `claude` command, for screenshots and manual checks of the
// dashboard: it answers the questions OpenAdStudio asks a brain and plays back a
// short research run without calling any model. Asked for ads it writes a plan
// of three filmed scenes for a business that does not exist, and asked for a
// change it makes a small one. Never used by OpenAdStudio itself.

import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const STEP_MS = Number(process.env.FAKE_ENGINE_STEP_MS) || 450;
/** As long as a real one, so the chat keeps it (server/chat.mjs). */
const SESSION = 'demo-session-0001';
const PLAN = 'creative/plan.json';

if (args.includes('--version')) {
  console.log('2.1.337 (Claude Code)');
} else if (args.includes('--help')) {
  console.log('Usage: claude [options]\n  -p --output-format --verbose --permission-mode --strict-mcp-config --mcp-config --allowedTools --disallowedTools --tools --disable-slash-commands --chrome --no-chrome --permission-prompts --model --resume');
} else if (args[0] === 'auth') {
  console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }));
} else {
  await run();
}

function emit(event) {
  process.stdout.write(`${JSON.stringify(event)}\n`);
}

function say(text, parent) {
  emit({ type: 'assistant', parent_tool_use_id: parent ?? null, message: { content: [{ type: 'text', text }] } });
}

function use(name, input, parent) {
  emit({ type: 'assistant', parent_tool_use_id: parent ?? null, message: { content: [{ type: 'tool_use', name, input }] } });
}

async function run() {
  let prompt = '';
  for await (const chunk of process.stdin) prompt += chunk;
  if (prompt.includes('# Task: write the ads')) return play(plan(), 'I wrote three scenes, each with people in it.', 'Produced: 3 scenes of 9 to 11 seconds\nFinding: Three little scenes, each ending on time won back.\nGap: no ad of yours has run yet to build on.');
  if (/^# Task: change the (?:ads|plan)$/m.test(prompt)) return play(changed(), 'I changed what was asked.', 'The first video now closes on “Quiet phone. Full chair.” Nothing has to be filmed again.');
  // The prompt also carries example addresses that are not addresses: take the first real one.
  const site = [...prompt.matchAll(/"url":\s*"([^"]+)"/g)].map((match) => match[1]).find((value) => URL.canParse(value)) ?? 'https://example.com/';
  const host = new URL(site).hostname.replace(/^www\./, '');

  const steps = [
    () => emit({ type: 'system', subtype: 'init', model: 'claude-fable-5-2', session_id: SESSION, mcp_servers: [{ name: 'upload-post', status: 'connected' }] }),
    () => use('ToolSearch', { query: 'select:WebSearch' }),
    () => say(`Starting with the site itself, then what customers say elsewhere.`),
    () => use('Agent', { description: `Read the main pages of ${host}, one at a time` }),
    () => use('WebFetch', { url: site }, 'helper-1'),
    () => use('WebFetch', { url: `${site.replace(/\/$/, '')}/pricing` }, 'helper-1'),
    () => use('WebFetch', { url: `${site.replace(/\/$/, '')}/customers` }, 'helper-1'),
    () => say('The pricing page lists three plans and a free tier; the customers page has four named case studies.', 'helper-1'),
    () => use('WebSearch', { query: `${host} reviews` }),
    () => use('WebSearch', { query: `"${host}" alternative reddit` }),
    () => use('mcp__upload-post__get_analytics', { platform: 'tiktok' }),
    () => use('mcp__upload-post__get_history', { platform: 'tiktok' }),
    () => say('Own posts: the three best videos all open on the finished result, not on the product.'),
    () => use('WebFetch', { url: 'https://www.g2.com/products/example/reviews' }),
    () => emit({ type: 'user', message: { content: [{ type: 'tool_result', is_error: true, content: 'HTTP 403: this site does not allow automated reading.' }] } }),
    () => say('G2 refused the request. Recording it as a gap and moving on to the forum threads.'),
    () => use('WebFetch', { url: 'https://community.n8n.io/t/posting-to-tiktok/48211' }),
    () => use('Write', { file_path: `${process.cwd()}/business.json` }),
    () => use('Write', { file_path: `${process.cwd()}/business.md` }),
    () => say('Profile written: 4 audiences, 6 angles, 22 pieces of proof with their sources, 8 objections.'),
  ];
  // A file named demo-fail-next in the workspace makes this one run break half way.
  const fails = existsSync('demo-fail-next');
  if (fails) rmSync('demo-fail-next');
  for (const [index, step] of steps.entries()) {
    if (fails && index === 7) {
      console.error(`Error: connect ETIMEDOUT 203.0.113.7:443\n    at ${process.cwd()}/node_modules/demo/client.js:88:13\n    at async run (demo.mjs:57:5)`);
      process.exit(1);
    }
    step();
    await new Promise((resolve) => setTimeout(resolve, STEP_MS));
  }

  // The dashboard checks that the run wrote what it was asked for.
  const rewrite = (file, fallback) => writeFileSync(file, existsSync(file) ? readFileSync(file) : JSON.stringify(fallback));
  if (prompt.includes('competitors.proposed.json')) rewrite('competitors.proposed.json', { version: 1, competitors: [], gaps: [] });
  else if (prompt.includes('patterns.json')) rewrite('patterns.json', { version: 1, coverage: [], patterns: [], hypotheses: [], gaps: [] });
  else rewrite('business.json', { version: 1, name: host, one_liner: 'Demo profile.' });

  emit({ type: 'result', subtype: 'success', is_error: false, result: 'Wrote business.json and business.md.', total_cost_usd: 0, duration_ms: steps.length * STEP_MS, num_turns: steps.length });
}

// ---------------------------------------------------------------- the ads

/** Plays the run of a brain that writes the plan: it reads, writes, looks at the pictures and answers. */
async function play(next, note, reply) {
  const steps = [
    () => emit({ type: 'system', subtype: 'init', model: 'claude-fable-5-2', session_id: SESSION, mcp_servers: [] }),
    () => use('Read', { file_path: `${process.cwd()}/business.json` }),
    () => say(note),
    () => {
      use('Write', { file_path: `${process.cwd()}/${PLAN}` });
      writeFileSync(PLAN, JSON.stringify(next, null, 2));
    },
    () => use('Read', { file_path: `${process.cwd()}/creative/preview/ready.json` }),
    () => emit({ type: 'result', subtype: 'success', is_error: false, result: reply, total_cost_usd: 0, duration_ms: 5 * STEP_MS, num_turns: 5 }),
  ];
  for (const step of steps) {
    step();
    await new Promise((resolve) => setTimeout(resolve, STEP_MS));
  }
}

/** The plan on file with another closing on its first scene; one of the older kind is handed back as it is. */
function changed() {
  const now = JSON.parse(readFileSync(PLAN, 'utf8'));
  const first = now.kind === 'acted' ? now.hooks?.[0] : null;
  if (first) Object.assign(first, { end: { ...first.end, title: 'Quiet phone.', second: 'Full chair.' } });
  return now;
}

/** The first ad the research left on file, for the scenes to say whose structure they follow; none in an empty workspace. */
function adOnFile() {
  const file = existsSync('ads') ? readdirSync('ads').filter((name) => name.endsWith('.json')).sort()[0] : null;
  return file ? (JSON.parse(readFileSync(`ads/${file}`, 'utf8')).id ?? null) : null;
}

function plan() {
  const follows = adOnFile();
  const kitchen = { kind: 'room', wall: '#DCD3C4', floor: '#6B5646', size: [4.4, 2.8, 4] };
  const look = (target, from = 0) => ({ from, to: from ? from + 0.5 : 0, do: 'look', target });
  const smile = (from) => ({ from, to: from + 0.6, do: 'smile', amount: 1 });
  const end = (title, second) => ({ title, second, button: 'Start free', url: 'slotly.example' });
  const cards = (...items) => ({ title: 'Slotly', items: items.map(([on, title, line]) => ({ on, title, line })) });
  return {
    kind: 'acted',
    version: 3,
    generated_at: new Date().toISOString(),
    test: { pattern_id: null, statement: 'Somebody notices that the barber has time again, and asks why', metric: 'Signups and what each one costs' },
    modelled_on: null,
    concept: 'Barbers caught doing nothing for once. Their chair fills itself, and somebody wants to know how.',
    language: 'en',
    hooks: [
      {
        id: 'day-at-the-sea',
        name: 'The day at the sea',
        idea: 'A barber says his shop is filling up while he stands on a beach, and his friend does not believe it.',
        follows,
        seconds: 11,
        people: [
          { id: 'leo', name: 'Leo', who: 'Man aged 38, tanned, short dark hair, trimmed beard, open white linen shirt over a plain blue T-shirt.', voice: 'a relaxed, dry baritone' },
          { id: 'friend', name: 'His friend', who: 'Woman aged 35, filming with her phone.', voice: 'a quick, amused alto', unseen: true },
        ],
        place: 'The edge of a quiet beach on a weekday morning, small waves behind him.',
        light: 'Clear morning sun from the left.',
        ambience: 'small waves and a light wind',
        filmed: 'A phone held by a friend, a private video from a day off.',
        lines: [
          { who: 'leo', say: 'My shop is filling up right now.', from: 0, to: 1.7, how: 'pleased with himself', key: 'filling up' },
          { who: 'friend', say: 'How? You are standing in the sea.', from: 1.8, to: 3.4, how: 'laughing' },
          { who: 'leo', say: 'Slotly. They pick an hour on my link.', from: 3.5, to: 5.5, how: 'as if it were obvious', key: 'Slotly' },
          { who: 'friend', say: 'And what do you do?', from: 5.6, to: 6.6, how: 'curious' },
          { who: 'leo', say: 'I get wet.', from: 6.9, to: 7.7, how: 'deadpan', key: 'wet' },
        ],
        action: [
          { from: 6.5, to: 7, what: 'He looks at the water, then back at her.' },
          { from: 7.7, to: 11, what: 'He smiles and turns his face to the sun.' },
        ],
        stage: {
          set: { kind: 'outside', sky: '#BFDDF0', ground: '#E3D2A8', water: true },
          people: [{ id: 'leo', at: [0, 0, 0], turn: 0, pose: 'stand', skin: '#C98F63', hair: 'short', hair_color: '#2A1E17', beard: true, top: '#F3F0E8', sleeves: 'long', bottom: '#4C6377', legs: 'short', shoes: 'bare', moves: [look('camera'), look('away', 6.4), look('camera', 6.9), smile(7.7)] }],
          things: [],
          camera: [{ at: 0, on: 'leo', shot: 'close', angle: 0 }, { at: 3.5, over: 1.6, on: 'leo', shot: 'medium', angle: 6 }, { at: 6.9, on: 'leo', shot: 'close', angle: 0 }],
          handheld: 0.6,
        },
        cards: cards(['pick an hour', 'They pick', 'An hour that is free'], ['on', 'One link', 'Yours, to share']),
        end: end('Fewer calls.', 'More sea.'),
      },
      {
        id: 'salt-please',
        name: 'Salt, please',
        idea: 'At dinner, she is waiting for his phone to ring. It never does.',
        follows,
        seconds: 10,
        people: [
          { id: 'mia', name: 'Mia', who: 'Woman aged 33, brown skin, long dark curls, plain mustard jumper.', voice: 'a teasing mezzo' },
          { id: 'tom', name: 'Tom', who: 'Man aged 36, fair skin, short sandy hair, plain navy shirt.', voice: 'a calm tenor' },
        ],
        place: 'A small kitchen at night, two plates on a round table, a window behind them.',
        light: 'One warm lamp over the table.',
        ambience: 'a quiet kitchen',
        filmed: 'A phone propped against a bottle at the end of the table.',
        lines: [
          { who: 'mia', say: 'Your phone always rings at dinner.', from: 0, to: 1.8, how: 'suspicious', key: 'always rings' },
          { who: 'tom', say: 'It used to.', from: 1.9, to: 2.7, how: 'not looking up' },
          { who: 'mia', say: 'So who books the haircuts?', from: 2.8, to: 4.2, how: 'leaning in' },
          { who: 'tom', say: 'They do, on Slotly.', from: 4.3, to: 5.6, how: 'plain', key: 'Slotly' },
          { who: 'tom', say: 'Can I have the salt now?', from: 5.8, to: 7.2, how: 'tired and sweet', key: 'salt' },
        ],
        action: [{ from: 7.2, to: 10, what: 'She laughs and shakes her head. He smiles.' }],
        stage: {
          set: kitchen,
          people: [
            { id: 'mia', at: [-0.62, 0, 0], turn: 90, pose: 'sit', skin: '#A9714B', hair: 'long', hair_color: '#2B1D18', top: '#D2A03A', sleeves: 'long', bottom: '#2A2D35', moves: [look('tom'), smile(7.2)] },
            { id: 'tom', at: [0.62, 0, 0], turn: -90, pose: 'sit', skin: '#E6B893', hair: 'short', hair_color: '#B08A55', top: '#2B3F63', sleeves: 'long', bottom: '#2A2D35', moves: [look('mia'), smile(7.5)] },
          ],
          things: [{ kind: 'table', at: [0, 0, 0], size: [0.8, 0.76, 0.8] }, { kind: 'window', at: [0, 1.7, -1.97], size: [1.2, 1.1, 0.06], screen: '#2C3E57' }],
          camera: [{ at: 0, on: 'mia', shot: 'close', angle: -32 }, { at: 1.9, on: 'tom', shot: 'close', angle: 32 }, { at: 2.8, on: 'mia', shot: 'close', angle: -32 }, { at: 4.3, on: 'tom', shot: 'close', angle: 32 }, { at: 7.2, eye: [0, 1.35, 2.7], look: [0, 1.05, 0], lens: 28 }],
          handheld: 0.2,
        },
        cards: cards(['They', 'They book', 'At any hour'], ['do', 'You eat', 'Nothing to answer']),
        end: end('Fewer calls.', 'Warm dinners.'),
      },
      {
        id: 'nine-in-the-morning',
        name: 'Nine in the morning',
        idea: 'A barber is asked how the day is already full, before he has turned the lights on.',
        follows,
        seconds: 9,
        people: [
          { id: 'rosa', name: 'Rosa', who: 'Woman aged 41, light olive skin, dark hair in a bun, plain rust shirt.', voice: 'a low, unhurried alto' },
          { id: 'boy', name: 'The new assistant', who: 'Man aged 26, filming with his phone.', voice: 'an eager tenor', unseen: true },
        ],
        place: 'A small barber shop before opening, a shelf with bottles behind her.',
        light: 'Grey morning light from the street.',
        ambience: 'a faint street',
        filmed: 'A phone held by someone on his first day.',
        lines: [
          { who: 'rosa', say: 'We are full until six.', from: 0, to: 1.4, how: 'matter of fact', key: 'full' },
          { who: 'boy', say: 'But we have not opened yet.', from: 1.5, to: 2.9, how: 'lost' },
          { who: 'rosa', say: 'Slotly has. They book while I sleep.', from: 3, to: 4.9, how: 'dry', key: 'while I sleep' },
          { who: 'rosa', say: 'Coffee?', from: 5.2, to: 5.8, how: 'the first smile of the day' },
        ],
        action: [{ from: 5.8, to: 9, what: 'She lifts her eyebrows, waiting for his answer, and smiles.' }],
        stage: {
          set: kitchen,
          people: [{ id: 'rosa', at: [0, 0, 0], turn: 0, pose: 'stand', skin: '#DDAE86', hair: 'bun', hair_color: '#2B1D18', top: '#A8492F', sleeves: 'short', bottom: '#2A2D35', moves: [look('camera'), smile(5.2), { from: 6, to: 6.6, do: 'brows', amount: 1 }] }],
          things: [{ kind: 'shelf', at: [1.1, 0, -1.7], size: [1.1, 1.9, 0.3] }],
          camera: [{ at: 0, on: 'rosa', shot: 'close', angle: 0 }, { at: 3, on: 'rosa', shot: 'medium', angle: 8 }, { at: 5.2, on: 'rosa', shot: 'face', angle: 0 }],
          handheld: 0.5,
        },
        cards: cards(['They book', 'They book', 'Day and night'], ['while', 'You sleep', 'The day is full']),
        end: end('Fewer calls.', 'Full days.'),
      },
    ],
    caption: 'The phone stopped ringing. The chair is still full. #barber',
    landing_url: 'https://slotly.example/',
    call_to_action: 'SIGN_UP',
    needs: [],
    notes: [],
    proposals: ['Name Slotly earlier in Salt, please', 'Close The day at the sea on another line'],
  };
}
