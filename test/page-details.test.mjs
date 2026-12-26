// Small things of the page that only show when somebody looks at it, each found that way in Chrome: a name that ends in its
// own question mark, the date of an earlier video, and what is cut or moves on a phone.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const HOME = mkdtempSync(join(tmpdir(), 'openads-details-'));
process.env.OPENADSTUDIO_HOME = HOME;
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY']) delete process.env[name];
globalThis.fetch = async (to) => {
  throw new Error(`Went out: ${to}`);
};

const { openPage } = await import('./fixtures/web-page/page.mjs');
const { SCENES, at, standIn } = await import('./fixtures/web-page/states.mjs');
const { decide } = await import('../server/decide.mjs');

const [FIRST] = SCENES[0];
let server = standIn(at('arrived'));
const page = await openPage({ serve: (...how) => server.serve(...how) });
after(() => {
  page.close();
  rmSync(HOME, { recursive: true, force: true });
});

async function open(step, view, change) {
  server = Object.assign(standIn(at(step, change)), { token: server.token });
  page.kept.clear();
  await page.reload(view);
}

// ---------------------------------------------------------------- what it says

test('an ad whose name ends in its own mark is not given a full stop after it', async () => {
  /** The one ad that runs, called `name`, with money spent and nobody brought. */
  const named = (name) => (data) => {
    const [row] = data.results.results.rows;
    Object.assign(row, { label: name, signups: 0, signups_tiktok: 0, cost_per_signup: null });
    data.launch.launch.ads[FIRST].label = name;
    const ad = data.launch.ads[FIRST];
    data.results.decision = decide([row], { standing: { [FIRST]: ad.standing }, daily: { [FIRST]: ad.daily }, ends: { [FIRST]: ad.ends_at }, most: 10 });
  };
  for (const [name, said] of [['Who broke it?', 'Who broke it?'], ['Three left…', 'Three left…'], ['The quiet phone', 'The quiet phone.']]) {
    await open('running', 'improve', named(name));
    const words = page.words('.guide');
    assert.ok(words.includes(`I would turn off ${said} |`), words);
    assert.ok(words.includes(`Turn off ${said} €60 spent, no signup.`), words);
    assert.doesNotMatch(words, /[?!…]\./);
  }
});

test('an earlier video is named by its day and its hour, written as on the rest of the page whatever the language of the browser', async () => {
  const made = new Date(2026, 11, 3, 9, 5);
  await open('made', 'create', (data) => {
    data.creative.videos.push({ ...data.creative.videos[0], hook: 'gone', made_at: made.toISOString(), current: false });
  });
  await page.press('Earlier videos (1)');
  assert.equal(page.one('.earlier-one figcaption').textContent, 'Made 3 Dec, 09:05');
});

// ---------------------------------------------------------------- how it is laid out

/** The rules of the stylesheet that hold in a window this wide, in their order: [selector, what it sets]. */
function rulesAt(width) {
  const holds = (head) => !/prefers|print/.test(head) && [...head.matchAll(/\((min|max)-width: (\d+)px\)/g)].every(([, which, px]) => (which === 'max' ? width <= Number(px) : width >= Number(px)));
  const rules = [];
  const read = (css) => {
    for (let from = 0, open = css.indexOf('{'); open >= 0; open = css.indexOf('{', from)) {
      let end = open + 1;
      for (let depth = 1; depth; end += 1) depth += { '{': 1, '}': -1 }[css[end]] ?? 0;
      const head = css.slice(from, open).trim();
      const body = css.slice(open + 1, end - 1);
      if (!head.startsWith('@')) for (const selector of head.split(',')) rules.push([selector.trim(), body]);
      else if (head.startsWith('@media') && holds(head)) read(body);
      from = end;
    }
  };
  read(readFileSync(new URL('../web/styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''));
  return rules;
}

/** What the last rule for exactly this selector says of one thing, in a window this wide. */
function says(selector, name, width) {
  const all = rulesAt(width)
    .filter(([one]) => one === selector)
    .flatMap(([, body]) => body.split(';').map((line) => line.split(/:(.*)/s).map((part) => part.trim())))
    .filter(([one]) => one === name);
  return all.at(-1)?.[1];
}

test('on a phone the line of what comes next goes under its name whole, instead of being cut after two words', () => {
  assert.deepEqual([says('.strip-line', 'white-space', 1440), says('.strip-line', 'text-overflow', 1440)], ['nowrap', 'ellipsis']);
  assert.deepEqual([says('.strip-line', 'white-space', 390), says('.strip-line', 'flex-basis', 390)], ['normal', '100%']);
});

test('on a phone the header is as tall on Connections and Activity as on any other page', () => {
  const link = '.rail-setup .rail-item';
  for (const name of ['padding', 'border', 'font-size']) {
    const other = says(link, name, 390);
    assert.ok(other, name);
    assert.equal(says(`${link}[aria-current='page']`, name, 390), other, name);
  }
});

test('the earlier videos stand side by side: a browser puts 40 px around each of them unless it is told', () => {
  assert.equal(says('.earlier-one', 'margin', 390), '0');
  assert.equal(says('.earlier-one', 'margin', 1440), '0');
});
