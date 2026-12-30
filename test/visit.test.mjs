// What the agent that runs the ads reads when it comes: the money, each ad, its notebook and what waits, from what it is
// given and nothing else. It says how sure a number is, and never what to do with it.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as notebook from '../server/notebook.mjs';
import { briefOf } from '../server/visit.mjs';

const zone = 'Etc/GMT-1';
const now = Date.parse('2026-12-24T07:00:00Z');
const at = new Date(now).toISOString();
const SALE = { kind: 'purchase', one: 'sale', many: 'sales' };
const ad = (id, more = {}) => ({ id, launch: 'l1', name: id, says: `${id} speaks.`, text: 'Start free.', page: 'https://acme.example/', standing: 'running', daily: 20, ends_at: '2026-12-26T23:00:00Z', off_at: null, note: null, past: false, ...more });
const row = (hook, day, spend, more = {}) => ({ launch: 'l1', hook, day, spend, impressions: 1000, views_2s: 200, views_6s: 80, finished: 20, clicks: 20, signups: 2, sales: 0, results: 0, value: null, ...more });
const record = { total: 300, day: 60, films: 10, currency: 'EUR', until: '2027-01-20', show_first: true };
const money = { spent: 80, coming: 120, left: 100, today: { day: '2026-12-24', spent: 0, may: 40, left: 20 } };
const brief = (more = {}) =>
  briefOf({
    now, zone, currency: 'EUR', business: 'Acme', counts: SALE, most: 40, told: true,
    budget: { record, state: money, camera: { paid: 1.52, left: 8.48 } },
    ads: [ad('dinner'), ad('vows', { standing: 'off', off_at: '2026-12-23T09:00:00Z' })],
    days: { at, rows: [row('dinner', '2026-12-22', 20), row('dinner', '2026-12-23', 20), row('vows', '2026-12-22', 40, { clicks: 1 })] },
    notebook: notebook.normalizeNotebook(null),
    ...more,
  });

test('the money is what was approved, what is gone and what is on its way, with what one may cost', () => {
  const said = brief();
  assert.match(said, /The owner approved €300 in all until 20 Jan \(28 days left\), €60 at most on one day/);
  assert.match(said, /Spent €80\. Already on its way €120/);
  assert.match(said, /They would pay €40 at most for one/);
  assert.match(said, /Filming: \$1\.52 spent of \$10/);
  assert.match(brief({ budget: { record, state: { ...money, left: -30 }, camera: { paid: 0, left: 10 } } }), /€30 more than the budget, put on by the owner's own hand/);
  assert.match(brief({ budget: null }), /No budget is approved: whatever costs money is asked/);
});

test('a zero comes with how often it happens by luck, and all the ads together say more than each', () => {
  const said = brief();
  // €40 at €40 each is one expected: none happens 37% of the time. €80 is two: 14%.
  assert.match(said, /dinner .*\n.*\n  In all: €40 .*0 sales \(at €40 each, none by now happens 37% of the time\)/);
  assert.match(said, /none by now happens 14% of the time/);
  assert.match(said, /At €40 each there would be about 2 sales by now, and there are 0/);
  // Where nobody counts them, a zero is nobody's count.
  const blind = brief({ told: false, days: { at, rows: [row('dinner', '2026-12-23', 20, { results: null })] } });
  assert.match(blind, /TikTok is not told of them yet/);
  assert.match(blind, /sales not counted/);
  assert.doesNotMatch(blind, /of the time/);
});

test('what every ad shares is said once: no difference between them can come from it', () => {
  const said = brief();
  assert.match(said, /All of them have the text “Start free\.” and the page https:\/\/acme\.example\/\./);
  assert.equal(said.match(/Start free\./g).length, 1);
  const two = brief({ ads: [ad('dinner'), ad('price', { page: 'https://acme.example/price' })] });
  assert.match(two, /All of them have the text “Start free\.”\./);
  assert.match(two, /page https:\/\/acme\.example\/price/);
});

test('its notebook: open tests with what their ads did since, what was learnt, what was done and by whom, and its last line', () => {
  let book = notebook.normalizeNotebook(null);
  const step = (fn, ...given) => { book = fn(book, ...given).book; };
  const day = (n) => ({ at: `2026-12-${n}T07:00:00.000Z`, today: `2026-12-${n}` });
  step(notebook.beginVisit, { by: 'Claude' }, day(22));
  step(notebook.openTest, { question: 'Does dinner sell', change: 'Two people.', expects: 'One sale.', enough: '€40', look: '2026-12-24', ads: ['dinner'] }, day(22));
  step(notebook.openTest, { question: 'Do vows sell?', change: 'A church.', expects: 'One sale.', enough: '€40', look: '2026-12-24', ads: ['vows'] }, day(22));
  step(notebook.closeTest, { test: 't3', result: 'None.', learned: 'A church sells nothing.', right: false }, day(23));
  step(notebook.noteDone, { what: 'Turned off vows', ad: 'vows', by: 'owner', hand: true }, day(23));
  step(notebook.endVisit, { line: 'Nobody bought.', next: '2026-12-24T07:00:00Z' }, day(23));
  step(notebook.beginVisit, { by: 'Claude' }, day(24));
  const said = brief({ notebook: book });
  assert.match(said, /- t2, since 22 Dec, on dinner\. Does dinner sell\./);
  assert.match(said, /Since then: €40/);
  assert.match(said, /- t3 \(23 Dec, not as expected\): A church sells nothing\./);
  assert.match(said, /- 23 Dec 08:00, by the owner: Turned off vows/);
  assert.match(said, /Your last visit, 22 Dec 08:00: Nobody bought\./);
});

test('what is written and what waits is told, with what it lacks before money can go to it', () => {
  const ready = [{ id: 'price', name: 'The price', what: 'script', cost: 1.52, opens: 'You pay for that?' }];
  const said = brief({ ready, asks: [{ title: 'Add “Porch” to your ads', amount: 60, currency: 'EUR' }], refused: ['add ad garage'] });
  assert.match(said, /- price “The price”: written, not filmed: about \$1\.52\. Opens “You pay for that\?”\. No open test is about it yet/);
  assert.match(said, /Waits for the owner's yes: Add “Porch” to your ads \(€60\)/);
  assert.doesNotMatch(said, /unask/);
  assert.match(brief({ asks: [{ id: 'a1b2c3d4e5f6', title: 'Add “Porch” to your ads', amount: 60, currency: 'EUR', inside: { why: 'It says the price.' } }] }), /\(€60\)\. If you do not want it any more: agency \{"action":"unask","ask":"a1b2c3d4e5f6"\}\./);
  assert.match(said, /They said no today to: add ad garage/);
  const { book } = notebook.openTest(notebook.normalizeNotebook(null), { question: 'q', change: 'c', expects: 'e', enough: 'n', look: '2026-12-25', ads: ['price'] }, { at, today: '2026-12-24' });
  assert.doesNotMatch(brief({ ready, notebook: book }), /No open test/);
});

test('however many ads there are, it fits in one answer: the older days go first, and each ad keeps its sum', () => {
  const ads = Array.from({ length: 16 }, (_, n) => ad(`ad-${n}`));
  const rows = ads.flatMap((one) => Array.from({ length: 8 }, (_, n) => row(one.id, `2026-12-${17 + n}`, 20)));
  const said = brief({ ads, days: { at, rows } });
  assert.ok(said.length <= 12_400, `${said.length}`);
  for (const one of ads) assert.match(said, new RegExp(`^${one.id} `, 'm'));
  assert.equal(said.match(/In all: €160/g).length, 16);
});

test('a notebook full to the brim still leaves the whole in one answer, with what it can do at the end', () => {
  const day = (n) => ({ at: `2026-12-${n}T07:00:00.000Z`, today: `2026-12-${n}` });
  const long = (name, size) => `${name} ${'word '.repeat(200)}`.slice(0, size - 2) + '.';
  let book = notebook.normalizeNotebook(null);
  const step = (fn, ...given) => { book = fn(book, ...given).book; };
  for (let n = 0; n < notebook.NOTEBOOK.facts; n += 1) step(notebook.noteFact, { text: long(`Fact ${n}`, 400), from: long('seen', 200) }, day(20));
  const ads = Array.from({ length: 16 }, (_, n) => ad(`ad-${n}`));
  for (let n = 0; n < 17; n += 1) {
    step(notebook.openTest, { question: long(`Question ${n}`, 240), change: long('c', 400), expects: long('e', 400), enough: long('n', 240), look: '2026-12-25', ads: [`ad-${n % 16}`] }, day(21));
    if (n < 12) step(notebook.closeTest, { test: book.tests.at(-1).id, result: long('r', 500), learned: long(`Lesson ${n}`, 500), right: true }, day(22));
  }
  for (let n = 0; n < 12; n += 1) step(notebook.noteDone, { what: `Turned off “ad-${n}”`, ad: `ad-${n}`, why: long('w', 500), by: 'Claude' }, day(22));
  step(notebook.beginVisit, { by: 'Claude' }, day(23));
  step(notebook.endVisit, { line: long('Yesterday', 400), next: '2026-12-24T07:00:00Z' }, day(23));
  const said = brief({ notebook: book, ads, calls: ['agency {"action":"end"}: the last thing you do.'], days: { at, rows: ads.flatMap((one) => Array.from({ length: 8 }, (_, n) => row(one.id, `2026-12-${17 + n}`, 20))) } });
  assert.ok(said.length <= 12_400, `${said.length}`);
  assert.match(said, /Your last visit, 23 Dec 08:00: Yesterday/);
  assert.match(said, /- f1 Fact 0/);
  assert.match(said, /agency \{"action":"end"\}: the last thing you do\.$/);
  for (const one of ads) assert.match(said, new RegExp(`^${one.id} `, 'm'));
});
