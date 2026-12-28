// What the page shows of the people somebody lets in: the list of the owner, and what each guest finds (web/views/people.js).
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const { openPage } = await import('./fixtures/web-page/page.mjs');
const { at, question, standIn } = await import('./fixtures/web-page/states.mjs');

const LINK = `https://openadstudio.example.com/join/${'a'.repeat(43)}`;
const ONE = { id: '0123456789ab', email: 'ben@example.com', role: 'see', joined: true, since: '2026-12-20T10:00:00.000Z', ends: null, over: false, agents: 1 };
const ALONE = { me: 'ana@example.com', own: true, on: null, places: [], people: [] };
const IN = { me: 'ben@example.com', own: true, on: 'abcdefabcdef', places: [{ id: 'abcdefabcdef', email: 'ana@example.com', role: 'see' }], people: [] };

let server;
const page = await openPage({ serve: (...how) => server.serve(...how) });
const { state } = page;
after(() => page.close());

/** Opens a page as the owner (`role` null), or as somebody let in with that role. */
async function open(role, view, { people = role ? IN : ALONE, step = 'filmed', change = () => {} } = {}) {
  const data = at(step, (now) => {
    if (role) now.cloud.guest = { role, email: 'ben@example.com' };
    change(now);
  });
  server = Object.assign(standIn(data), { token: 'page-token' });
  Object.assign(server.answers, {
    'GET /auth/people': () => people,
    'POST /auth/people': ({ body }) => ({ ...people, people: [{ ...ONE, ...body, joined: false, ends: '2027-01-03T10:00:00.000Z' }], made: { id: ONE.id, link: LINK } }),
    [`DELETE /auth/people/${ONE.id}`]: () => ALONE,
    'POST /auth/see': () => ({ ok: true }),
    'POST /api/asks': () => ({ ask: { id: 'q1' } }),
  });
  state.forms = {};
  await page.reload(view);
}
const asked = () => server.sent.map((one) => one.ask);

test('the owner invites from Connections, and gets the link to send', async () => {
  await open(null, 'connections');
  assert.match(page.words('.people'), /Let somebody see your ads, or run them with you/);
  assert.equal(page.one('.rail-whose'), null, 'nothing to change to');
  await page.type('[data-key="invite_email"]', 'ben@example.com');
  await page.press('Invite');
  assert.ok(asked().includes('POST /auth/people'), String(asked()));
  assert.match(page.words('.people-link'), /Send this link to ben@example\.com/);
  await page.press('Copy the link');
  assert.equal(page.copied, LINK);
});

test('taking somebody out is asked first, and says what it does', async () => {
  await open(null, 'connections', { people: { ...ALONE, people: [ONE] } });
  assert.match(page.words('.people-all'), /ben@example\.com.*In since 20 Dec · 1 agent/);
  await page.press('Take out');
  assert.match(page.words('.people-all'), /stop seeing your ads at once/);
  assert.ok(!asked().some((one) => one.startsWith('DELETE')));
  await page.press('Yes, take them out');
  assert.ok(asked().some((one) => one.startsWith('DELETE /auth/people/')));
});

test('whoever only looks has one page with the ads, and nothing to press that changes them', async () => {
  await open('see', 'home', { step: 'running' });
  assert.match(page.words('.guestbar'), /The ads of ana@example\.com\. You can look at everything here\./);
  assert.ok(page.one('.look'));
  assert.doesNotMatch(page.words('.rail'), /Create|Launch|Improve|Activity/);
  for (const button of page.all('.main button')) assert.match(button.className, /look-video/);
  for (const view of ['create', 'launch', 'improve']) {
    await page.go(view);
    assert.ok(page.one('.look'), view);
  }
  assert.ok(!asked().some((one) => /^(POST|PUT|PATCH|DELETE) \/api\/(?!results\/read|launch\/refresh|networks)/.test(one)), String(asked()));
});

test('whoever manages asks for what costs money, and no page tells them it is theirs', async () => {
  await open('run', 'create', { step: 'fal' });
  assert.match(page.words('.main'), /Ask to film 1 video/);
  await page.press('Ask to film');
  assert.ok(asked().includes('POST /api/asks'), String(asked()));
  assert.ok(!asked().includes('POST /api/runs'));
  assert.doesNotMatch(page.words('.main'), /your (own )?fal account/);
  await open('run', 'home', { change: (now) => (now.asks = [question()]) });
  assert.match(page.words('.askbar'), /Waiting for the yes of ana@example\.com/);
  assert.ok(!page.all('.askbar button').some((one) => /yes/i.test(one.textContent)));
  assert.doesNotMatch(document.title, /Your yes/);
  await open('approve', 'home', { change: (now) => (now.asks = [question()]) });
  assert.ok(page.all('.askbar button').some((one) => /yes/i.test(one.textContent)));
});

test('on the ads of another the accounts are not theirs to touch', async () => {
  await open('approve', 'connections');
  assert.equal(page.one('.people'), null);
  assert.doesNotMatch(page.words('.main'), /Disconnect fal|Delete my account|Connect fal/);
  assert.match(page.words('.main'), /Upload-Post and fal are the ones of ana@example\.com/);
  assert.match(page.words('.main'), /Leave these ads.*Sign out everywhere/, 'their own browsers and agents are');
  assert.match(page.words('.rail-whose'), /Your ads.*ana@example\.com/);
});
