import assert from 'node:assert/strict';
import { test } from 'node:test';

import { amountOf, mostFor, normalizeConversion } from '../server/conversions.mjs';
import { dearestIn, limitsIn, mostIn } from '../server/currency.mjs';
import { decide } from '../server/decide.mjs';

test('what is usual in euros stays as it was, and is about the same money in any other currency', () => {
  for (const currency of ['EUR', 'USD', 'GBP', 'CHF', 'CAD', 'AUD']) {
    assert.deepEqual([limitsIn(currency), mostIn(currency), dearestIn(currency)], [{ daily: 20, minDaily: 20, maxDaily: 2000 }, 10, 100_000], currency);
  }
  assert.deepEqual(limitsIn('KRW'), { daily: 30_000, minDaily: 0.01, maxDaily: 3_000_000 });
  assert.deepEqual([mostIn('KRW'), mostIn('KWD'), dearestIn('IDR')], [15_000, 3.25, 1_750_000_000]);
  // Before anybody said what the account is in: as one in euros, with no line on top that may be wrong there.
  assert.deepEqual([limitsIn(null), mostIn(null)], [{ daily: 20, minDaily: 20, maxDaily: null }, 10]);
  // One nobody here knows is asked for, not guessed.
  assert.deepEqual([limitsIn('XYZ'), mostIn('XYZ')], [{ daily: null, minDaily: 0.01, maxDaily: null }, null]);
  assert.equal(limitsIn('constructor').daily, null);
});

test('an ad is told off for what three signups cost in its own currency', () => {
  const rows = [{ hook: 'a', spend: 33, signups: 0, clicks: 5 }, { hook: 'b', spend: 33, signups: 0, clicks: 5 }];
  const standing = { a: 'running', b: 'running' };
  assert.deepEqual(decide(rows, { standing }).off, ['a', 'b'], 'in euros');
  assert.deepEqual(decide(rows, { standing, usual: mostIn('MXN') }).off, [], 'in pesos');
  assert.deepEqual(decide(rows, { standing, usual: mostIn('MXN'), most: 5 }).off, ['a', 'b'], 'what they said they would pay goes first');
});

test('what they would pay for one is kept with its currency, and says nothing of an account in another', () => {
  assert.equal(amountOf(100_001), null);
  assert.equal(amountOf(250_000, 'IDR'), 250_000);
  assert.equal(normalizeConversion({ kind: 'signup', most: 250_000 }).most, null);
  const record = normalizeConversion({ kind: 'signup', most: 250_000, currency: 'IDR', was: { purchase: 900_000 } });
  assert.deepEqual([record.most, record.was, record.currency], [250_000, { purchase: 900_000 }, 'IDR']);
  assert.deepEqual([mostFor(record, { kind: 'signup' }, 'IDR'), mostFor(record, { kind: 'purchase' }, 'IDR'), mostFor(record, { kind: 'signup' }, 'EUR')], [250_000, 900_000, null]);
  assert.equal(mostFor(normalizeConversion({ kind: 'signup', most: 25 }), { kind: 'signup' }, 'EUR'), 25, 'one from before the currency was kept');
});
