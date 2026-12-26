import assert from 'node:assert/strict';
import { test } from 'node:test';

import { apiAllowed, createToken, hostAllowed, originAllowed, tokenMatches } from '../server/security.mjs';

test('only the loopback host we bound is accepted', () => {
  assert.equal(hostAllowed('127.0.0.1:4520', 4520), true);
  assert.equal(hostAllowed('localhost:4520', 4520), true);
  assert.equal(hostAllowed('LOCALHOST:4520', 4520), true);
  assert.equal(hostAllowed('127.0.0.1:9999', 4520), false);
  assert.equal(hostAllowed('evil.example:4520', 4520), false); // DNS rebinding
  assert.equal(hostAllowed(undefined, 4520), false);
});

test('a request from another site is refused', () => {
  assert.equal(originAllowed(undefined, 4520), true);
  assert.equal(originAllowed('http://127.0.0.1:4520', 4520), true);
  assert.equal(originAllowed('https://evil.example', 4520), false);
  assert.equal(originAllowed('null', 4520), false);
});

test('the token must match exactly', () => {
  const token = createToken();
  assert.equal(token.length, 64);
  assert.equal(tokenMatches(token, token), true);
  assert.equal(tokenMatches(`${token.slice(0, -1)}x`, token), false);
  assert.equal(tokenMatches('', token), false);
  assert.equal(tokenMatches(undefined, token), false);
});

test('an API call needs both the token and an allowed origin', () => {
  const token = createToken();
  const request = (headers) => ({ headers });
  assert.equal(apiAllowed(request({ 'x-openads-token': token }), token, 4520), true);
  assert.equal(apiAllowed(request({}), token, 4520), false);
  assert.equal(apiAllowed(request({ 'x-openads-token': token, origin: 'https://evil.example' }), token, 4520), false);
});
