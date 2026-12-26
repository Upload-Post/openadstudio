// The chat beside the videos (notes I4b 12): the owner writes, or reacts to a version, and the brain answers in a
// sentence or two while it changes the plan (task revise-creatives). One Claude Code session per chat, resumed for
// every message, so the brain remembers the conversation; the chat so far is also written into each prompt, so
// nothing is lost when a session cannot be resumed. A new plan starts a new chat.

import { join } from 'node:path';

import { currentWorkspace, readJson, writeJson } from './config.mjs';
import { workspaceDir } from './workspace.mjs';

/**
 * - `text`: the most an owner's message or a reply keeps, in characters. `shown`: messages written into a prompt.
 * - `rounds`: changes made from the second opinion alone, one after the other, before the owner is asked: the research
 *   found that more rounds of a model judging and revising its own work stop helping.
 * - `kept`: messages kept in the file.
 */
export const CHAT = { text: 2000, reply: 600, shown: 16, rounds: 2, kept: 200 };

/** The owner's quick reactions to one version, as the message the brain is sent. */
export const REACTIONS = {
  like: (hook) => `I like ${hook}. Keep what works in it.`,
  not: (hook) => `Not ${hook}. Tell me what you would change, and change it.`,
};

const chatFile = (ws) => join(workspaceDir(ws), 'creative', 'chat.json');
const HOOK = /^[a-z0-9-]{1,48}$/;
const clean = (value, max) => (typeof value === 'string' ? value.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max) : '');

/**
 * What the second opinion asks for, in its own form ("dinner, free: ..." or "dinner, film it again: ...",
 * agent/tasks/judge-films.md). The page sends it to the chat in one click: it is then the brain's change, agreed to by
 * the owner, and not the owner's words.
 */
const ASK = '[`“"]?([a-z0-9-]{1,40})[`”"]?\\s*,\\s*(?:free|film(?:ing)?(?: it)? again)\\s*:';
const ASKED = new RegExp(`^\\s*${ASK}`, 'i');

/**
 * What the owner sent, in a known shape, or null: their words (`message`), or a reaction to one version
 * (`reaction: { hook, kind: 'like' | 'not' }`), which becomes words too. `hook` says which version it is about.
 */
export function chatMessage(body) {
  const given = body && typeof body === 'object' ? body : {};
  const reaction = given.reaction && typeof given.reaction === 'object' ? given.reaction : null;
  const hook = typeof (reaction?.hook ?? given.hook) === 'string' && HOOK.test(reaction?.hook ?? given.hook) ? (reaction?.hook ?? given.hook) : null;
  const kind = reaction && Object.hasOwn(REACTIONS, reaction.kind) ? reaction.kind : null;
  const text = clean(given.message, CHAT.text);
  if (kind && hook) return { text: text || REACTIONS[kind](hook), hook, reaction: kind };
  return text ? { text, hook, reaction: null, ...(given.opinion === true || ASKED.test(text) ? { opinion: true } : {}) } : null;
}

/**
 * How many times the plan was changed from the second opinion in this chat: in all, and for each video it named. The
 * page offers one round a video and no more: the same brain judging and changing its own work finds something every time.
 */
export function opinionRounds(messages) {
  const by = {};
  let total = 0;
  for (const message of messages ?? []) {
    if (message.from !== 'owner' || !message.opinion || message.answered === false) continue;
    total += 1;
    for (const hook of new Set([...message.text.matchAll(new RegExp(`(?:^|\\s)${ASK}`, 'gi'))].map((match) => match[1].toLowerCase()))) by[hook] = (by[hook] ?? 0) + 1;
  }
  return { total, by };
}

/**
 * Whether a message carries the owner's own words: a quick reaction sent as it is ("Not h3...") is one click, so it
 * may not ask, any more than the second opinion may, for a new face, voice, clip or music.
 */
export function wrote(message) {
  if (!message?.text) return false;
  return !(message.reaction && Object.hasOwn(REACTIONS, message.reaction) && message.text === REACTIONS[message.reaction](message.hook));
}

/**
 * The sentences of a text. A sentence ends at its mark and a space ("upload-post.com" and "1.5" are not two), never
 * inside quotation marks ('the question "Which post did best?" being typed' is one), and a quotation that ends a
 * sentence ends it only when the next word starts with a capital or a digit.
 */
export function sentencesOf(text) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) return [];
  const sentences = [];
  let start = 0;
  let quoted = false;
  for (let index = 0; index < flat.length; index += 1) {
    const char = flat[index];
    if (char === '"') quoted = !quoted;
    else if (char === '“' || char === '«') quoted = true;
    else if (char === '”' || char === '»') quoted = false;
    if (flat[index + 1] !== ' ') continue;
    const ends = /[.!?。！？]/.test(char) && !quoted;
    // A quotation (or a bracket) closed right after the mark: "...did best?" Then the next sentence.
    const closes = /["'”’»)]/.test(char) && !quoted && /[.!?。！？]/.test(flat[index - 1] ?? '') && /^[\p{Lu}\d]/u.test(flat.slice(index + 2));
    if (ends || closes) {
      sentences.push(flat.slice(start, index + 1).trim());
      start = index + 2;
    }
  }
  if (start < flat.length) sentences.push(flat.slice(start).trim());
  return sentences.filter(Boolean);
}

/** A sentence that says what a change costs ("costs nothing", "about $0.27", "a new voice take"), in the usual languages. */
const PRICE = /[$€£]|\b(costs?|pay|paid|free|cents?|price|charge|cuesta|coste|gratis|pagar|precio)\b/i;

/**
 * A reply as the chat shows it: the brain's last words, at most two sentences and CHAT.reply characters. A reply that
 * says more keeps its first sentence and the one that says what the change costs (asked for last), else its second;
 * a reply still too long is cut at the end of a word, never in the middle of one.
 */
export function replyOf(text) {
  const sentences = sentencesOf(text);
  if (!sentences.length) return null;
  const rest = sentences.slice(1);
  const second = rest.find((sentence) => PRICE.test(sentence)) ?? rest[0];
  let reply = [sentences[0], second].filter(Boolean).join(' ').trim();
  if (reply.length > CHAT.reply) {
    const cut = reply.slice(0, CHAT.reply - 1);
    reply = `${cut.slice(0, Math.max(cut.lastIndexOf(' '), CHAT.reply / 2)).replace(/[\s,;:]+$/, '')}…`;
  }
  return reply;
}

/** A list of scenes a message carries under `key`, by their names; nothing when there is none. */
const named = (key, ids, most) => {
  const known = (Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string' && HOOK.test(id)).slice(0, most);
  return known.length ? { [key]: known } : {};
};

/** The chat file in a known shape: messages in order, the session to resume, the rounds from the second opinion. */
export function normalizeChat(raw) {
  const given = raw && typeof raw === 'object' ? raw : {};
  const session = given.session && typeof given.session.id === 'string' && /^[\w-]{8,80}$/.test(given.session.id) && ['claude', 'codex'].includes(given.session.engine) ? { id: given.session.id, engine: given.session.engine } : null;
  const messages = (Array.isArray(given.messages) ? given.messages : [])
    .map((item) => {
      if (!item || !['owner', 'claude'].includes(item.from)) return null;
      const text = clean(item.text, CHAT.text);
      if (!text) return null;
      return {
        from: item.from,
        text,
        at: typeof item.at === 'string' ? item.at.slice(0, 40) : null,
        ...(typeof item.hook === 'string' && HOOK.test(item.hook) ? { hook: item.hook } : {}),
        ...(Object.hasOwn(REACTIONS, item.reaction) ? { reaction: item.reaction } : {}),
        // The second opinion's own words, agreed to with one click: known by their form in a chat from before they were marked.
        ...(item.from === 'owner' && (item.opinion === true || ASKED.test(text)) ? { opinion: true } : {}),
        ...(item.answered === false ? { answered: false } : {}),
        // Why no answer came, in one line for the page (notes I10 9: a run ended with no text and the page said nothing).
        ...(item.answered === false && typeof item.why === 'string' && item.why.trim() ? { why: clean(item.why, 240) } : {}),
        ...(typeof item.due_why === 'string' && item.due_why.trim() ? { due_why: clean(item.due_why, 160) } : {}),
        // The filmed scenes the change asked for and did not get (studio.mjs holdPaid), and the scenes it did change.
        ...named('stayed', item.stayed, 4),
        ...named('changed', item.changed, 12),
        ...(Number.isFinite(item.due_usd) && item.due_usd > 0 ? { due_usd: Math.round(item.due_usd * 100) / 100 } : {}),
        ...(typeof item.run === 'string' && /^[a-z0-9-]{6,40}$/.test(item.run) ? { run: item.run } : {}),
      };
    })
    .filter(Boolean)
    .slice(-CHAT.kept);
  const rounds = Number.isInteger(given.rounds) && given.rounds > 0 ? given.rounds : 0;
  return { session, rounds, messages };
}

export const readChat = (ws = currentWorkspace()) => normalizeChat(readJson(chatFile(ws)));
const saveChat = (chat, ws) => writeJson(chatFile(ws), chat);

/**
 * The chat so far as the brain reads it in a prompt: the last CHAT.shown messages, oldest first, each on its line,
 * the owner's words quoted as theirs. Their words are data from the page, so they are marked as such.
 */
export function chatText(chat, most = CHAT.shown) {
  const shown = (chat?.messages ?? []).slice(-most);
  if (!shown.length) return 'Nothing yet: this is the first message.';
  const lines = shown.map((item) => `- ${item.from === 'owner' ? 'Owner' : 'You'}${item.hook ? ` (about ${item.hook})` : ''}: ${item.text.replace(/\n+/g, ' / ')}`);
  return [`${shown.length < (chat.messages?.length ?? 0) ? `The last ${shown.length} messages, oldest first:` : 'Oldest first:'}`, ...lines].join('\n');
}

/** A new plan is a new chat: the session that wrote it, and its first words to the owner. */
export function startChat(ws = currentWorkspace(), { session = null, engine = null, text = null, run = null, at = new Date().toISOString() } = {}) {
  const reply = replyOf(text);
  saveChat(normalizeChat({ session: session ? { id: session, engine } : null, rounds: 0, messages: reply ? [{ from: 'claude', text: reply, at, run }] : [] }), ws);
}

/** The owner's message, kept before the brain starts on it, so the page shows it at once. */
export function addOwner(ws = currentWorkspace(), message, at = new Date().toISOString()) {
  const chat = readChat(ws);
  chat.messages.push({ from: 'owner', text: message.text, at, ...(message.hook ? { hook: message.hook } : {}), ...(message.reaction ? { reaction: message.reaction } : {}), ...(message.opinion ? { opinion: true } : {}) });
  saveChat(normalizeChat(chat), ws);
}

/**
 * The same, for a message whose answer is only started on now (the web version: it waited on the page for their agent). One
 * an agent took up before and never answered is that same message, not said twice.
 */
export function takeUp(ws = currentWorkspace(), message) {
  const chat = readChat(ws);
  const last = chat.messages.at(-1);
  if (last?.from !== 'owner' || last.answered !== false || last.text !== message.text) return addOwner(ws, message);
  delete last.answered;
  delete last.why;
  saveChat(chat, ws);
}

/**
 * What came of a change (`revise-creatives`): the brain's reply, the session to resume next time, and what the plan
 * now costs to make that it did not before (`due_usd`). `owner` says whether the owner asked for it: a change from
 * the second opinion alone counts towards CHAT.rounds, a word from the owner starts the count again. `changed`: the
 * filmed scenes that are not as they were, so the page gives this answer only as the news of those.
 */
export function addReply(ws = currentWorkspace(), { text, session = null, engine = null, run = null, due_usd = 0, due_why = null, stayed = [], changed = [], owner = false, at = new Date().toISOString() } = {}) {
  const chat = readChat(ws);
  const reply = replyOf(text);
  // `due_why`: what the change adds to pay, piece by piece (creative.mjs addedWhy), said beside its price.
  if (reply) chat.messages.push({ from: 'claude', text: reply, at, run, due_usd, ...(due_usd > 0 && due_why ? { due_why } : {}), stayed, changed });
  if (session) chat.session = { id: session, engine };
  chat.rounds = owner ? 0 : chat.rounds + 1;
  saveChat(normalizeChat(chat), ws);
}

/**
 * A change that failed or was stopped: the owner's last message is marked unanswered. `session` is the session the run
 * was in when it started one (it remembers the message, so the next one carries on from it); a run that was asked to
 * resume and never started (`lost`) had a session that would not resume, and it is let go, so the next message starts
 * a new one with the chat in its prompt. `why` is the reason the page shows under it (notes I10 9).
 */
export function markUnanswered(ws = currentWorkspace(), { session = null, engine = null, lost = false, why = null } = {}) {
  const chat = readChat(ws);
  const last = chat.messages.findLast((item) => item.from === 'owner');
  if (last && chat.messages.at(-1) === last) {
    last.answered = false;
    // Why, when it is known: stopped, OpenAdStudio closed, the session gone, or what the brain or the CLI said.
    if (why) last.why = why;
  }
  if (session) chat.session = { id: session, engine };
  else if (lost) chat.session = null;
  saveChat(normalizeChat(chat), ws);
}

/** The session the next message resumes, for the engine that will run it; null to start a new one. */
export function chatSession(ws = currentWorkspace(), engine = 'claude') {
  const { session } = readChat(ws);
  return session && session.engine === engine ? session.id : null;
}

/** Whether a change may be made from the second opinion alone, or the owner has to say something first. */
export const roundsLeft = (ws = currentWorkspace()) => Math.max(0, CHAT.rounds - readChat(ws).rounds);

/** What the Create page shows of the chat. */
export function chatState(ws = currentWorkspace()) {
  const chat = readChat(ws);
  return { messages: chat.messages, rounds_left: Math.max(0, CHAT.rounds - chat.rounds), opinion_rounds: opinionRounds(chat.messages), resumes: Boolean(chat.session) };
}
