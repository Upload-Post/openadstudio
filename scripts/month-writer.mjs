#!/usr/bin/env node
// A stand-in for the `claude` command in a made-up month (scripts/month.mjs): it writes a scene for each thing it was asked
// to write, small enough to be drawn and filmed in seconds. With MONTH_CLAUDE (whoever runs the ads is a real one) the real
// command writes what is said and seen, asked in a few lines instead of the whole brief. Without it, the scene is made out
// of the very words of whoever asked, and no model is called. What an ad says is then what the agent that runs the ads
// wanted it to say, and the made-up buyers can go by it.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

import { scene } from '../test/fixtures/web-helper/business.mjs';

const args = process.argv.slice(2);
const PLAN = 'creative/plan.json';
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);

/** What was asked for, each scene apart: a list with numbers or letters is one a line, else as many as were said. */
function wanted(words) {
  const parts = words.split(/(?:^|[\s.;:])(?:\(?[1-3A-C][).:]|scene [1-3]:)\s+/i).map((part) => part.trim()).filter((part) => part.length > 20);
  if (parts.length > 2) return parts.slice(1, 4).map((part) => `${parts[0]} ${part}`);
  const many = /\b(two|three|2|3|dos|tres)\b[^.]{0,30}\b(scenes?|ads?|videos?|escenas|anuncios)\b/i.exec(words)?.[1]?.toLowerCase();
  return Array(many ? (/two|2|dos/.test(many) ? 2 : 3) : 1).fill(words);
}

// ---------------------------------------------------------------- written by nobody

/** The first words somebody would say in it: what was given in quotes, else what it is about. */
const opening = (words) => (/[“"]([^”"]{6,70})[”"]/.exec(words)?.[1] ?? words.replace(/\s+/g, ' ').split(/[.,:;]/)[0]).split(' ').slice(0, 9).join(' ').replace(/[.,;:]$/, '');

/** What is said in a scene about `words`, and where: how it opens, and the product with its price when that was asked for. */
function plain(words) {
  const price = /(?:\$|€)\s?\d+(?:[.,]\d+)?/.exec(words)?.[0];
  const free = /\bfree\b/i.test(words) && !/(?:not|never|no|without)\b[^.]{0,24}\bfree\b/i.test(words);
  return {
    place: 'A small barbershop, a chair in front of a mirror.',
    speaker: 'Woman aged 34, a barber, short dark hair, dark apron over a plain green shirt.',
    other: 'Man aged 35, in the chair.',
    lines: [
      { who: 'speaker', say: `${opening(words)}.` },
      { who: 'speaker', say: `They book it, on Slotly.${price ? ` ${price} a month.` : ''}${free ? ' Start free.' : ''}` },
    ],
    seen: 'She turns her phone to the camera: a client has just picked an hour.',
    card: { title: 'They book', line: 'From your link' },
    end: { title: 'Fewer calls.', second: 'More haircuts.', button: 'See how it works' },
  };
}

// ---------------------------------------------------------------- written by a real one

const SHAPE = `Answer with one JSON object and nothing else, in this shape:
{"name":"three words at most","place":"where it is, one sentence","speaker":"who talks to the camera or to the other: sex, age, looks, clothes, one sentence","other":"who else is heard, or null","lines":[{"who":"speaker","say":"…"},{"who":"other","say":"…"}],"seen":"what is seen in the last seconds, one sentence","card":{"title":"three words","line":"five words"},"end":{"title":"four words","second":"four words","button":"three words"}}
Two or three lines, twenty-four words in all of them together at most, so that it lasts under ten seconds. Do exactly what was asked, and use its own words where it gives them. "Slotly" has to be said in one of the lines.`;

/** Asks the real command, with no tools and nothing of this computer. Null when it does not answer something that can be used. */
async function asked(words, before = null) {
  const { MONTH_CLAUDE: bin, MONTH_MODEL: model = 'sonnet', MONTH_EMPTY: cwd } = process.env;
  if (!bin) return null;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|ANTHROPIC|MCP|OPENADSTUDIO|UPLOAD_POST|FAL|MONTH|NODE_TEST)/.test(key)));
  const text = await new Promise((done) => {
    const child = spawn(bin, ['-p', '--output-format', 'text', '--model', model, '--strict-mcp-config', '--tools', '', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence', '--system-prompt', `You write very short filmed ads for TikTok: a small scene with people in it. ${SHAPE}`], { cwd, env: { ...env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1' }, stdio: ['pipe', 'pipe', 'ignore'] });
    let all = '';
    const late = setTimeout(() => child.kill('SIGTERM'), 90_000);
    child.stdout.on('data', (chunk) => (all += chunk));
    child.on('error', () => done(''));
    child.on('close', () => (clearTimeout(late), done(all)));
    child.stdin.end(`The business: Slotly, a booking page for barbers. Their clients pick an hour from a link. $19 a month; the free plan takes 10 bookings a month.\n\n${before ? `The scene as it is:\n${JSON.stringify(before)}\n\nWhat has to change in it, and nothing else:` : 'What was asked for:'}\n${words}`);
  });
  try {
    const said = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    const good = said.place && said.speaker && Array.isArray(said.lines) && said.lines.length && said.lines.every((line) => typeof line.say === 'string' && line.say.trim());
    return good ? said : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- the scene

/** What was written, as a scene of the plan: its times from the words there are, and the drawing of the made-up business. */
function sceneOf(id, idea, said) {
  let at = 0;
  const lines = said.lines.slice(0, 3).map(({ who, say }, index) => {
    const from = at;
    const to = from + Math.max(1.1, say.trim().split(/\s+/).length / 2.9);
    at = to + 0.15;
    return { who: who === 'other' && said.other ? 'friend' : 'ana', say: say.trim(), from: Number(from.toFixed(1)), to: Number(to.toFixed(1)), how: 'plain', ...(index ? {} : { key: say.trim().split(/\s+/).at(-1).replace(/[^\p{L}\p{N}$€-]/gu, '') }) };
  });
  const seconds = Math.min(15, Math.max(6, Math.ceil(at + 1.3)));
  const named = lines.find((line) => /slotly/i.test(line.say));
  return scene(id, {
    name: String(said.name ?? '').slice(0, 40) || `New ${id.split('-')[1]}`,
    idea: idea.slice(0, 900),
    seconds,
    place: said.place,
    people: [
      { id: 'ana', name: 'The speaker', who: said.speaker, voice: 'a plain, warm voice' },
      ...(lines.some((line) => line.who === 'friend') ? [{ id: 'friend', name: 'The other', who: said.other, voice: 'a curious voice', unseen: true }] : []),
    ],
    lines,
    action: [{ from: Number(Math.min(at, seconds - 0.6).toFixed(1)), to: seconds, what: String(said.seen ?? 'The booking page on a phone.').slice(0, 280) }],
    cards: { title: 'Slotly', items: [{ on: named ? 'Slotly' : lines.at(-1).say.split(/\s+/)[0], title: String(said.card?.title ?? 'They book').slice(0, 24), line: String(said.card?.line ?? 'From your link').slice(0, 40) }] },
    end: { title: String(said.end?.title ?? 'Fewer calls.').slice(0, 30), second: String(said.end?.second ?? 'More haircuts.').slice(0, 30), button: String(said.end?.button ?? 'See how').slice(0, 24), url: 'slotly.example' },
  });
}
/** The same scene as it is given to whoever changes it. */
const saidIn = ({ name, place, people, lines, action, cards, end }) => ({
  name, place, speaker: people[0]?.who, other: people[1]?.who ?? null, lines: lines.map(({ who, say }) => ({ who: who === 'friend' ? 'other' : 'speaker', say })), seen: action?.[0]?.what, card: { title: cards?.items?.[0]?.title, line: cards?.items?.[0]?.line }, end: { title: end?.title, second: end?.second, button: end?.button },
});

async function write(words, plan) {
  const taken = new Set(plan.hooks.map((hook) => hook.id));
  let number = 1;
  const ideas = wanted(words).map((idea) => {
    while (taken.has(`new-${number}`)) number += 1;
    taken.add(`new-${number}`);
    return { id: `new-${number}`, idea };
  });
  const several = ideas.length > 1 && ideas.every(({ idea }) => idea === words);
  const hooks = await Promise.all(ideas.map(async ({ id, idea }, index) => sceneOf(id, idea, (await asked(several ? `${idea}\n\nWrite number ${index + 1} of the ${ideas.length}, and only that one.` : idea)) ?? plain(idea))));
  // The ones nobody filmed go, as with a real one; what was filmed or is an ad stays by the server's own hand.
  return { ...plan, hooks };
}
/** What somebody asked to change: the scene they named, or the last one written. */
async function change(words, plan) {
  const named = plan.hooks.filter((hook) => words.includes(hook.id) || words.includes(hook.name));
  const them = named.length ? named : plan.hooks.filter((hook) => hook.id.startsWith('new-')).slice(-1);
  return { ...plan, hooks: await Promise.all(plan.hooks.map(async (hook) => (them.includes(hook) ? { ...hook, ...sceneOf(hook.id, `${hook.idea} ${words}`.slice(-900), (await asked(words, saidIn(hook))) ?? plain(`${words} ${hook.idea}`)) } : hook))) };
}

if (args.includes('--version')) console.log('2.1.341 (Claude Code)');
else if (args.includes('--help')) console.log('Usage: claude [options]\n  -p --output-format --verbose --permission-mode --strict-mcp-config --mcp-config --allowedTools --disallowedTools --tools --disable-slash-commands --chrome --no-chrome --model --resume --setting-sources --append-system-prompt');
else if (args[0] === 'auth') console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }));
else {
  let prompt = '';
  for await (const chunk of process.stdin) prompt += chunk;
  const said = prompt.split('\n').filter((line) => line.startsWith('> ')).map((line) => line.slice(2)).join(' ');
  const plan = existsSync(PLAN) ? JSON.parse(readFileSync(PLAN, 'utf8')) : null;
  emit({ type: 'system', subtype: 'init', model: 'nobody', session_id: 'made-up-0001', mcp_servers: [] });
  if (plan && prompt.includes('# Task: write the ads')) writeFileSync(PLAN, JSON.stringify(await write(said || 'A new scene for the same people.', plan), null, 2));
  else if (plan && /^# Task: change the (?:ads|plan)$/m.test(prompt)) writeFileSync(PLAN, JSON.stringify(await change(said, plan), null, 2));
  emit({ type: 'result', subtype: 'success', is_error: false, result: 'It is written as it was asked.', total_cost_usd: 0, duration_ms: 10, num_turns: 1 });
}
