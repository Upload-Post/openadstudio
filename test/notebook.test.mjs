// The notebook of the agent that runs the ads: the server keeps its shape, its numbers and its times, and the words are the
// agent's. Everything here is a notebook in and a new one out.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as notebook from '../server/notebook.mjs';

const [at, today] = ['2026-12-20T07:00:00.000Z', '2026-12-20'];
const empty = () => notebook.normalizeNotebook(null);
const TEST = { question: 'Does the price bring buyers?', change: 'It says $24 a month.', expects: 'One sale before 60 euros.', enough: '120 euros', look: '2026-12-23', ads: ['price'] };
const after = (...steps) => steps.reduce((book, step) => step(book).book, empty());
const opened = (more = {}) => (book) => notebook.openTest(book, { ...TEST, ...more }, { at, today });

test('nothing on file is an empty notebook, and what is no notebook is left out', () => {
  assert.deepEqual(empty(), { version: 1, next: 1, facts: [], tests: [], did: [], visits: [] });
  const read = notebook.normalizeNotebook({ next: 'x', facts: [{ id: 'f1', text: 'a' }, { text: 'no id' }, 7], tests: [{ id: 't2', state: 'odd', ads: ['a', 3] }], did: 'none', visits: [null] });
  assert.deepEqual([read.next, read.facts.length, read.tests[0].state, read.tests[0].ads, read.did, read.visits], [1, 1, 'open', ['a'], [], []]);
});

test('a test says everything before anything is spent on it, or is refused with what is missing', () => {
  for (const key of ['question', 'change', 'expects', 'enough']) assert.throws(() => opened({ [key]: ' ' })(empty()), new RegExp(`"${key}"`), key);
  assert.throws(() => opened({ ads: [] })(empty()), /which ads or scenes/);
  assert.throws(() => opened({ ads: ['Not An Id'] })(empty()), /ids of ads or scenes/);
  for (const look of [undefined, 'soon', '2026-13-40']) assert.throws(() => opened({ look })(empty()), /the day you will look/);
  assert.throws(() => opened({ look: '2026-12-19' })(empty()), /a day that has passed: today is 2026-12-20/);
  assert.throws(() => opened({ question: 'x'.repeat(241) })(empty()), /241 characters, and 240 at most fit/);
  const book = after(opened());
  assert.deepEqual([book.tests[0].id, book.tests[0].state, notebook.testOf(book, 'price')?.id, notebook.testOf(book, 'other')], ['t1', 'open', 't1', null]);
});

test('five tests at a time, each closed once with what was learnt', () => {
  const five = after(...Array.from({ length: 5 }, (_, n) => opened({ ads: [`ad-${n}`] })));
  assert.throws(() => opened()(five), /5 tests are open\. Close one first/);
  const closing = { test: 't2', result: '60 euros and no sale.', learned: 'The price alone is not it.', right: false };
  const { book, made } = notebook.closeTest(five, closing, { at });
  assert.deepEqual([made.state, made.right, notebook.openTests(book).length, notebook.testOf(book, 'ad-1')], ['closed', false, 4, null]);
  assert.throws(() => notebook.closeTest(book, closing, { at }), /closed already/);
  assert.throws(() => notebook.closeTest(book, { ...closing, test: 't99' }, { at }), /There is no test t99\. Open: t1, t3, t4, t5/);
  // Not known is said as not known, never as a no.
  assert.equal(notebook.closeTest(five, { ...closing, right: undefined }, { at }).made.right, null);
});

test('facts are few: one goes when it is not true any more, and none is left without where it came from', () => {
  const fact = (n) => (book) => notebook.noteFact(book, { text: `Fact ${n}.`, from: 'their analytics' }, { at });
  assert.throws(() => notebook.noteFact(empty(), { text: 'They buy on Sundays.' }, { at }), /"from"/);
  const full = after(...Array.from({ length: notebook.NOTEBOOK.facts }, (_, n) => fact(n)));
  assert.throws(() => fact('more')(full), /Forget one that matters less/);
  const { book } = notebook.noteFact(full, { forget: 'f3' }, { at });
  assert.equal(book.facts.length, notebook.NOTEBOOK.facts - 1);
  assert.throws(() => notebook.noteFact(book, { forget: 'f3' }, { at }), /no fact with that id/);
  // Its number is not given to another.
  assert.equal(fact('new')(book).made.id, `f${notebook.NOTEBOOK.facts + 1}`);
});

test('what was done keeps its numbers, its reason, the test it was for and the visit it was done in', () => {
  const book = after(opened(), (one) => notebook.beginVisit(one, { by: 'Claude' }, { at }), (one) => notebook.noteDone(one, { what: 'Turned off “The price”', ad: 'price', why: `Nobody bought.\n${'x'.repeat(700)}`, by: 'Claude', numbers: { spend: 60 } }, { at }));
  const [done] = book.did;
  assert.deepEqual([done.test, done.visit, done.numbers.spend, done.why.length, done.why.includes('\n')], ['t1', 'v2', 60, 500, false]);
});

test('a visit ends once, with a line for the owner and a day to come back that is still to come', () => {
  assert.throws(() => notebook.endVisit(empty(), { line: 'Done.', next: '2026-12-21T07:00:00Z' }, { at }), /Begin first/);
  const here = notebook.beginVisit(empty(), { by: 'Claude' }, { at }).book;
  assert.equal(notebook.visiting(here).by, 'Claude');
  for (const next of [undefined, 'tomorrow', '2026-12-20T06:59:00Z']) assert.throws(() => notebook.endVisit(here, { line: 'Done.', next }, { at }), /a moment that is still to come/);
  assert.throws(() => notebook.endVisit(here, { next: '2026-12-21T07:00:00Z' }, { at }), /"line"/);
  const { book } = notebook.endVisit(here, { line: 'Nothing sells yet.', next: '2026-12-21T07:00:00Z' }, { at });
  assert.equal(notebook.visiting(book), null);
  assert.throws(() => notebook.endVisit(book, { line: 'Again.', next: '2026-12-21T07:00:00Z' }, { at }), /Begin first/);
});

test('what the tests taught is told to whoever writes the next scenes, the newest first, and nothing is told while nothing is known', () => {
  assert.equal(notebook.lessonsOf(empty()), null);
  assert.equal(notebook.lessonsOf(after(opened())), null, 'an open test has taught nothing yet');
  const close = (id, learned, right) => (book) => notebook.closeTest(book, { test: id, result: 'r', learned, right }, { at });
  const book = after(opened(), opened({ question: 'Does the free plan bring buyers?' }), close('t1', 'The price alone is not it.', false), close('t2', 'Who wants it free never pays.', true), (one) => notebook.noteFact(one, { text: 'They buy within a week.', from: 'their payments' }, { at }));
  const said = notebook.lessonsOf(book);
  assert.match(said, /newest first:\n- Does the free plan bring buyers\? Who wants it free never pays\. It went as expected\.\n- Does the price bring buyers\? The price alone is not it\. It did not go as expected\.\nWhat holds for this business:\n- They buy within a week\.$/);
});
