// How it works (web/views/how.js): what whoever is new reads before anything is asked of them, and where it is after that.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const HOME = mkdtempSync(join(tmpdir(), 'openadstudio-web-how-'));
process.env.OPENADSTUDIO_HOME = HOME;
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY']) delete process.env[name];
globalThis.fetch = async (to) => {
  throw new Error(`Went out: ${to}`);
};

const { BROKEN, NOT_HERE, openPage, wordsOf } = await import('./fixtures/web-page/page.mjs');
const { at, standIn } = await import('./fixtures/web-page/states.mjs');
const { privacy, site, terms } = await import('../server/config.mjs');
const { page: door } = await import('../server/cloud/pages.mjs');

let server = standIn(at('arrived'));
const page = await openPage({ fresh: true, serve: (...how) => server.serve(...how) });
after(() => {
  page.close();
  rmSync(HOME, { recursive: true, force: true });
});
/** Somebody who has got as far as `step` opens the page in a browser that never saw it. */
async function open(step, view = 'home', change) {
  server = Object.assign(standIn(at(step, change)), { token: server.token });
  page.kept.clear();
  await page.reload(view);
}
const steps = () => page.all('.how-step h2').map(wordsOf);
const NEW = /^From your website to your first ad, in four steps/;

test('whoever is new reads how it works first: four steps with what each costs, what to ask for and what it takes', async () => {
  await open('arrived');
  assert.match(page.words('main'), NEW);
  assert.deepEqual(steps(), ['1Give it your website', '2Watch your ad as a sketch', '3Say yes, and it is filmed', '4Launch it, keep the best']);
  assert.deepEqual(page.all('.how-price').map(wordsOf), ['On the plan you already have', 'Free', 'About $1.50 to $3 each, paid to fal', 'The budget you say yes to']);
  assert.match(page.words('main'), /Nothing is filmed, published or spent until you say yes to the amount\./);
  // Which of the three it takes is there already: they came in with Upload-Post.
  assert.deepEqual(page.all('.how-needs li').map((one) => wordsOf(one)), ['Your AIDoes the work, on the plan you already have.Now', 'falFilms your ads. You pay it for what you film.When you film', 'Upload-PostPuts your ads on TikTok, X and Pinterest.✓ Connected']);
  for (const word of [...NOT_HERE, ...BROKEN]) assert.doesNotMatch(page.words(), word);
  assert.deepEqual(server.sent, [], 'reading asks for nothing');
});

test('its button says what comes next and goes there, and it does not come back by itself', async () => {
  await open('arrived');
  await page.press('Connect your agent');
  assert.match(page.words('main'), /^First \| Which AI do you use\?/);
  await page.reload('home');
  assert.match(page.words('main'), /^First \| Which AI do you use\?/);
  // From then on it is in the menu, and its button goes back to Home.
  await page.press('How it works');
  assert.match(page.words('main'), NEW);
  await page.press('Connect your agent', page.one('main'));
  assert.match(page.words('main'), /^First \| Which AI do you use\?/);
});

test('whoever has something here already goes straight to it, in whatever browser', async () => {
  for (const step of ['business', 'scenes', 'running']) {
    await open(step);
    assert.doesNotMatch(page.words('main'), NEW, step);
  }
});

test('its two players are made once: a page that is drawn again does not begin the scene again', async () => {
  await open('arrived');
  const before = page.all('.how-clip');
  assert.equal(before.length, 2);
  page.core.render();
  assert.deepEqual(page.all('.how-clip'), before);
  assert.ok(before.every((clip) => clip.muted === true), 'with sound no browser starts it by itself');
});

test('the way to the landing is there only when the server is told where it is', async () => {
  assert.equal(site({}), null);
  assert.equal(site({ OPENADSTUDIO_SITE: 'https://example.com' }), 'https://example.com/');
  assert.equal(site({ OPENADSTUDIO_SITE: 'http://127.0.0.1:47955' }), 'http://127.0.0.1:47955/');
  for (const wrong of ['example.com', 'http://example.com', 'javascript:alert(1)', 'https://me@example.com']) assert.equal(site({ OPENADSTUDIO_SITE: wrong }), null, wrong);

  await open('arrived', 'home', (state) => void (state.site = 'https://example.com/'));
  assert.equal(page.find('About OpenAdStudio').attributes.href, 'https://example.com/');
  await open('arrived');
  assert.equal(page.find('About OpenAdStudio'), null);

  // The sign-in page is the server's own. With no address its link has none, and its style takes it away.
  assert.match(door('signin', { href: '/auth/upload-post', site: 'https://example.com/' }), /<a href="https:\/\/example\.com\/">What is OpenAdStudio\?<\/a>/);
  assert.match(door('signin', { href: '/auth/upload-post' }), /<a href="">What is OpenAdStudio\?<\/a>/);
});

test('the sign-in names the terms and the privacy of whoever runs the server, and of nobody else', () => {
  assert.deepEqual([terms({}), privacy({})], [null, null]);
  const env = { OPENADSTUDIO_TERMS: 'https://example.com/terms/', OPENADSTUDIO_PRIVACY: 'https://example.com/privacy/' };
  assert.deepEqual([terms(env), privacy(env)], [env.OPENADSTUDIO_TERMS, env.OPENADSTUDIO_PRIVACY]);
  for (const wrong of ['example.com/terms', 'http://example.com/terms', 'javascript:alert(1)']) assert.deepEqual([terms({ OPENADSTUDIO_TERMS: wrong }), privacy({ OPENADSTUDIO_PRIVACY: wrong })], [null, null], wrong);

  const said = door('signin', { href: '/auth/upload-post', terms: terms(env), privacy: privacy(env) });
  assert.match(said, /<a href="https:\/\/example\.com\/terms\/">By signing in you accept the terms<\/a>/);
  assert.match(said, /<a href="https:\/\/example\.com\/privacy\/">What is kept about you<\/a>/);
  // With no address a link has none, and the style of the page takes it away.
  assert.match(door('signin', { href: '/auth/upload-post' }), /<a href="">By signing in you accept the terms<\/a> <a href="">What is kept about you<\/a>/);
  assert.match(readFileSync(new URL('../web/cloud/cloud.css', import.meta.url), 'utf8'), /\.door-legal a\[href=''\] \{\s*display: none;/);
});

test('the way back to what somebody had under another email is a link in Connections, while there is nothing here', async () => {
  await open('arrived', 'connections');
  assert.equal(page.find('Had your ads under another email?').attributes.href, '/auth/new');
  await open('scenes', 'connections');
  assert.equal(page.find('Had your ads under another email?'), null);
});
