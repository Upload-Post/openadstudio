// The notebook of the agent that runs the ads of a business (agency.mjs keeps it on the disk). An agent remembers nothing
// from one day to the next, so this is all it knows of its own work: what each test was to find out and what it learnt,
// what it did and why, and what holds for this business. The owner reads the same notebook on the dashboard.
//
// The server writes the times and the numbers; the words are the agent's. Pure: a notebook in, a new one out.

import { UserError } from './workspace.mjs';

/** The most of each that is kept: what was learnt goes last. `open`: tests at a time, more than anybody can tell apart. */
export const NOTEBOOK = { version: 1, open: 5, tests: 120, facts: 24, did: 400, visits: 200 };
/** The longest each text may be, in characters. They are read every day. */
const LONG = { question: 240, change: 400, expects: 400, enough: 240, result: 500, learned: 500, why: 500, text: 400, from: 200, line: 400 };

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const flat = (value) => String(value ?? '').replace(/[\s\p{Cc}]+/gu, ' ').replace(/\p{C}/gu, '').trim();
const when = (value) => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null);
const list = (value, tidy, most) => (Array.isArray(value) ? value : []).filter(isObject).map(tidy).filter(Boolean).slice(-most);
const cut = (value, name) => flat(value).slice(0, LONG[name]) || null;

/** The notebook as it can be trusted. Nothing there is an empty one. */
export function normalizeNotebook(raw) {
  const given = isObject(raw) ? raw : {};
  const id = (value) => (/^[a-z]\d{1,6}$/.test(value ?? '') ? value : null);
  const tests = list(given.tests, (one) => id(one.id) && { ...one, state: one.state === 'closed' ? 'closed' : 'open', ads: (Array.isArray(one.ads) ? one.ads : []).filter((ad) => typeof ad === 'string') }, NOTEBOOK.tests);
  return {
    version: NOTEBOOK.version,
    next: Number.isInteger(given.next) && given.next > 0 ? given.next : 1,
    facts: list(given.facts, (one) => id(one.id) && one, NOTEBOOK.facts),
    tests,
    did: list(given.did, (one) => id(one.id) && one, NOTEBOOK.did),
    visits: list(given.visits, (one) => id(one.id) && one, NOTEBOOK.visits),
  };
}

/** One of the agent's texts, or a refusal that says which one is missing or too long. */
function said(body, name, what) {
  const text = flat(body?.[name]);
  if (!text) throw new UserError(`Say ${what}: "${name}".`);
  if (text.length > LONG[name]) throw new UserError(`"${name}" is ${text.length} characters, and ${LONG[name]} at most fit. Say it shorter.`);
  return text;
}
const maybe = (body, name) => (flat(body?.[name]) ? said(body, name, name) : null);

/** Adds an entry with the next number: `t12` for a test. */
function put(book, key, letter, entry) {
  const made = { id: `${letter}${book.next}`, ...entry };
  return { book: { ...book, next: book.next + 1, [key]: [...book[key], made].slice(-NOTEBOOK[key]) }, made };
}
const change = (book, key, id, fn) => ({ ...book, [key]: book[key].map((one) => (one.id === id ? fn(one) : one)) });

/** What the tests taught and what holds here, for whoever writes the next scenes. Null while nothing was learnt. */
export function lessonsOf(book) {
  const closed = book.tests.filter((test) => test.state === 'closed' && test.learned).slice(-12).reverse();
  if (!closed.length && !book.facts.length) return null;
  const word = (right) => (right === true ? ' It went as expected.' : right === false ? ' It did not go as expected.' : '');
  return [
    ...(closed.length ? ['What the tests before this one taught, the newest first:', ...closed.map((test) => `- ${test.question} ${test.learned}${word(test.right)}`)] : []),
    ...(book.facts.length ? ['What holds for this business:', ...book.facts.map((fact) => `- ${fact.text}`)] : []),
  ].join('\n');
}
export const openTests = (book) => book.tests.filter((test) => test.state === 'open');
/** The open test an ad or a scene is part of. */
export const testOf = (book, ad) => openTests(book).findLast((test) => test.ads.includes(ad)) ?? null;

/**
 * What the agent wants to find out, before anything is spent on it: the `question`, what is different in the ads that
 * answer it (`change`), what it `expects` to see, what is `enough` to know, and the day it will `look`. `ads`: their ids,
 * of ads that run or of scenes that are not one yet.
 */
export function openTest(book, body, { at, today }) {
  if (openTests(book).length >= NOTEBOOK.open) throw new UserError(`${NOTEBOOK.open} tests are open. Close one first: with more at a time none has the money to answer anything.`);
  const ads = [...new Set((Array.isArray(body?.ads) ? body.ads : []).map(flat).filter(Boolean))];
  const odd = ads.find((ad) => !/^[a-z0-9:-]{1,60}$/.test(ad));
  if (odd !== undefined) throw new UserError('"ads" are the ids of ads or scenes.');
  if (!ads.length) throw new UserError('Say which ads or scenes answer it: "ads", their ids.');
  const look = flat(body?.look).slice(0, 10);
  if (!/^\d{4}-\d\d-\d\d$/.test(look) || !Number.isFinite(Date.parse(`${look}T00:00:00Z`))) throw new UserError('Say the day you will look at it: "look", like 2026-12-31.');
  if (look < today) throw new UserError(`"look" is a day that has passed: today is ${today}.`);
  return put(book, 'tests', 't', { at, state: 'open', question: said(body, 'question', 'what you want to find out'), change: said(body, 'change', 'what is different in these ads'), expects: said(body, 'expects', 'what you expect to see if you are right'), enough: said(body, 'enough', 'how much money, or how many people, are enough to know'), look, ads });
}

/** What came of a test: what happened, what is learnt from it for the next ones, and whether it was as expected (`right`, null when it cannot be told). */
export function closeTest(book, body, { at }) {
  const test = book.tests.find((one) => one.id === flat(body?.test));
  if (!test) throw new UserError(`There is no test ${flat(body?.test).slice(0, 12) || 'with that id'}. Open: ${openTests(book).map((one) => one.id).join(', ') || 'none'}.`);
  if (test.state === 'closed') throw new UserError(`Test ${test.id} is closed already.`);
  const right = typeof body.right === 'boolean' ? body.right : null;
  const closed = { ...test, state: 'closed', closed_at: at, result: said(body, 'result', 'what happened, with its numbers'), learned: said(body, 'learned', 'what you know now that you did not, for the next ads'), right };
  return { book: change(book, 'tests', test.id, () => closed), made: closed };
}

/** Something that holds for this business and not for one ad: who buys, when, what a page does. `from`: how it is known. With `forget`, one that is not true any more goes. */
export function noteFact(book, body, { at }) {
  if (flat(body?.forget)) {
    const fact = book.facts.find((one) => one.id === flat(body.forget));
    if (!fact) throw new UserError('There is no fact with that id.');
    return { book: { ...book, facts: book.facts.filter((one) => one !== fact) }, made: fact };
  }
  if (book.facts.length >= NOTEBOOK.facts) throw new UserError(`${NOTEBOOK.facts} facts are written down. Forget one that matters less: "forget", with its id.`);
  return put(book, 'facts', 'f', { at, text: said(body, 'text', 'what holds for this business'), from: said(body, 'from', 'how you know it: what you read, or who told you') });
}

/** Something was done to an ad: written by the server, with the numbers of that moment and the agent's reason. */
export function noteDone(book, { what, ad = null, name = null, why = null, by = null, amount = null, currency = null, numbers = null, ...more }, { at }) {
  return put(book, 'did', 'd', { at, what, ad, name, why: cut(why, 'why'), by, amount, currency, numbers, test: ad ? (testOf(book, ad)?.id ?? null) : null, visit: book.visits.at(-1)?.ended_at === null ? book.visits.at(-1).id : null, ...more });
}

/** The agent is here. One that went away without a word stays as it was: that it did not finish says something too. */
export const beginVisit = (book, { by }, { at }) => put(book, 'visits', 'v', { at, by, ended_at: null, line: null, next: null });

/** The agent is done for now: one line for the owner, and when it means to look again. */
export function endVisit(book, body, { at }) {
  const visit = book.visits.at(-1);
  if (!visit || visit.ended_at) throw new UserError('Begin first: agency {"action":"begin"}.');
  const next = when(flat(body?.next));
  if (!next || Date.parse(next) <= Date.parse(at)) throw new UserError('Say when you mean to look again: "next", a moment that is still to come, like 2026-12-30T08:00:00Z.');
  const ended = { ...visit, ended_at: at, line: said(body, 'line', 'in a line or two what you did and why, for the owner'), next: new Date(next).toISOString() };
  return { book: change(book, 'visits', visit.id, () => ended), made: ended };
}

/** The visit that has not ended, when there is one. */
export const visiting = (book) => (book.visits.at(-1)?.ended_at === null ? book.visits.at(-1) : null);
/** A reason, for what the agent does: every one is kept with what it did. */
export const reasonOf = (body) => said(body, 'why', 'why');
