// The same shop on the page of its own computer (conversions-page-real.test.mjs has the web version): the panel as
// `openadstudio` starts it, in a program of its own, over the services of scripts/fake-services.mjs. No agent is at hand, so
// what its site has to run is there to copy, and the owner says when it is on it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { SHOP, businessOf, freePort, programsIn } from './fixtures/conversions/shop.mjs';
import { BROKEN, openPage } from './fixtures/web-page/page.mjs';

describe('a shop, on the page of its own computer', () => {
  let world;
  let panel;
  let page;
  let folder;
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'openads-conversions-page-')));
  /** What the page asked for and was not given. */
  const refused = [];

  const idle = () => !page.state.data?.active_run;
  const onDisk = (path) => JSON.parse(readFileSync(join(folder, path), 'utf8'));
  const theirs = () => world.state().people.ben.tiktok;
  /** The words of a figure or a choice, its parts told apart. */
  const parts = (el) => el.childNodes.map((child) => child.textContent).filter(Boolean).join(' | ').replaceAll('\u00a0', ' ');

  before(async () => {
    const home = join(dir, 'home');
    process.env.OPENADSTUDIO_HOME = home;
    for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_HELPER']) delete process.env[name];
    const inside = globalThis.fetch;
    globalThis.fetch = (to, options) => {
      if (new URL(to instanceof Request ? to.url : to).hostname !== '127.0.0.1') throw new Error(`Went out: ${to}`);
      return inside(to, options);
    };
    const { startServices } = await import('../scripts/fake-services.mjs');
    world = await startServices({ folder: join(dir, 'services') });
    world.person({ id: 'ben', pixel: null });
    folder = await businessOf(home, SHOP);

    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    panel = spawn(process.execPath, [fileURLToPath(new URL('../bin/openadstudio.mjs', import.meta.url)), '--no-open'], {
      cwd: dir,
      env: { ...process.env, ...world.env, UPLOAD_POST_API_KEY: 'up-key-ben', OPENADSTUDIO_BRAND: 'off', OPENADSTUDIO_PORT: String(port), PATH: `${programsIn(dir)}:${process.env.PATH}` },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    await new Promise((done, fail) => {
      panel.stdout.on('data', (chunk) => String(chunk).includes('running at') && done());
      panel.once('exit', () => fail(new Error('OpenAdStudio did not start.')));
    });
    const token = /name="openads-token" content="([^"]+)"/.exec(await (await fetch(url)).text())[1];
    page = await openPage({
      token,
      host: '127.0.0.1',
      hurry: 12,
      async serve(to, options) {
        const answer = await inside(`${url}${to}`, options);
        const text = await answer.text();
        if (answer.status >= 400) refused.push(`${options?.method ?? 'GET'} ${to}: ${answer.status} ${text.slice(0, 200)}`);
        return new Response(text, { status: answer.status });
      },
    });
  });
  after(async () => {
    page?.close();
    if (panel?.exitCode === null) {
      const gone = new Promise((done) => panel.once('exit', done));
      panel.kill('SIGINT');
      await gone;
    }
    await world?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  afterEach(() => {
    assert.deepEqual(refused.splice(0), []);
    for (const word of BROKEN) assert.doesNotMatch(page.words(), word);
    assert.doesNotMatch(page.words('main'), /signup/i);
  });

  test('it says what it wants, makes the pixel its ad account has not, and copies what its site has to run', async () => {
    await page.go('launch');
    await page.until(() => page.one('.wants'), 'the question');
    assert.equal(parts(page.one('.wants button')), 'Sales | When a payment goes through | Your site says “Shop now”');
    // Signups are one of the choices, and the page has nothing else to say of them.
    assert.equal(page.words('main').match(/signup/gi).length, 1);
    await page.type('[data-key="w_most"]', '25');
    await page.press('I want sales');
    assert.equal(page.one('.wants-line').textContent, 'You want sales, for $25 each at most. Change');
    assert.match(page.words('.next-card'), /your ad account has none\. One is free\./);

    await page.press('Create a pixel');
    const [pixel] = theirs().pixels;
    assert.equal(pixel.name, 'potluck.kitchen');
    await page.press('Copy the code of the pixel');
    assert.ok(page.copied.includes(`ttq.load('${pixel.code}')`));
    await page.press('Copy the code for when a payment goes through');
    assert.match(page.copied, /^ttq\.track\('Purchase', \{ value: order\.total, currency: order\.currency \}, \{ event_id: order\.id \}\)$/);

    await page.press('It is on my site');
    const { installed, pixel: known } = onDisk('conversion.json');
    assert.deepEqual([installed.where, known], ['https://potluck.kitchen/', pixel.code]);
    assert.match(page.words('.next-card'), /Waiting for TikTok to hear a sale/);
  });

  test('once TikTok hears a sale the ads look for more of them', async () => {
    world.pixel({ id: 'ben', event: 'Purchase', value: 49.9, currency: 'USD' });
    await page.press('Check now');
    assert.match(page.words(), /TikTok heard a sale\./);
    assert.match(page.words('.next-card'), /Set the budget/);
    await page.press('Set up the ads');
    await page.press('Yes, set them up');
    await page.until(() => idle() && page.find('Turn the ads'), 'the ads', 60_000);
    assert.deepEqual([page.state.data.launch.counts.many, onDisk('launch/launch.json').counts], ['sales', 'purchase']);
    assert.deepEqual(theirs().adgroups.map((group) => group.optimization_event), ['SHOPPING']);
    assert.equal(theirs().ads.length, 2);
    assert.match(page.words('main'), /Looking for sales/);
  });

  test('what each ad sold and what that brought back is on Improve, as TikTok has it', async () => {
    await page.press('Turn the ads');
    await page.press('Yes, spend up to');
    await page.until(() => idle() && page.state.data.launch.launch.status === 'live', 'the ads on');
    world.pass(90);
    await page.go('improve');
    await page.press('Refresh');
    const { rows, totals } = page.state.data.results.results;
    const there = Object.fromEntries(Object.entries(onDisk('launch/launch.json').ads).map(([hook, ad]) => [hook, theirs().ads.find((one) => one.smart_plus_ad_id === ad.id)]));
    for (const row of rows) {
      const { spend, brought } = there[row.hook];
      assert.deepEqual([row.signups, row.value, Math.round(row.spend * 100)], [brought.count, Math.round(brought.value * 100) / 100, Math.round(spend * 100)], row.hook);
    }
    const [spent, back] = page.all('.imp-figures p').map(parts);
    assert.ok(spent.startsWith('Spent | $') && spent.includes(`${totals.signups} sales`), spent);
    assert.match(back, /^Brought back \| \$[\d.,]+ \| [\d.,]+ times what was spent$/);
    assert.equal(page.one('.imp-most').textContent, 'You would pay $25 at most for one sale. Change');
    await page.go('home');
    assert.match(page.words('main'), /The \w+ \w+ is your best ad/);
  });
});
