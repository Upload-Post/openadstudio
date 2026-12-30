// The brand's look, read from the business's own site by code (brand.mjs): colours, the letters it is set in and the
// logo. The page reader is pure; the site reader runs against a stand-in for fetch and for DNS, never the network.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-brand-test-'));
process.env.OPENADSTUDIO_HOME = dir;
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
globalThis.fetch = () => {
  throw new Error('No test may reach the network.');
};
after(() => rmSync(dir, { recursive: true, force: true }));

const brand = await import('../server/brand.mjs');
const creative = await import('../server/creative.mjs');
const ws = await import('../server/workspace.mjs');
const footage = await import('../server/footage.mjs');
const tasks = await import('../server/tasks.mjs');

const PAGE = `<!doctype html><html><head>
<meta name="theme-color" content="#ffffff">
<link rel="stylesheet" href="/site.css">
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;700&amp;family=Inter&amp;display=swap" rel="stylesheet">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="icon" href="/favicon.ico">
<style>:root{--primary: 221 83% 53%;--font-sans:'__Inter_a1b2c3','__Inter_Fallback_a1b2c3',sans-serif;--font-feature:"lnum" 1}</style>
</head><body><img class="site-logo" src="/img/logo.svg"><img alt="Acme logo" src="/img/logo.png" width="120"></body></html>`;
const CSS = `body{font-family:var(--font-sans);color:#111;background:#fff}
h1,h2{font-family:"DM Sans",sans-serif}
.btn-primary{background-color:hsl(var(--primary));color:#fff}.btn{background:#2563eb}a{color:#2563EB}
.note{background:#16a34a}.note2{border-color:#16a34a}.note3{fill:#16a34a}
.once{color:#ff00aa}
.icon{font:normal 400 1em/1 var(--fa-family)}
@font-face{font-family:'Font Awesome 6 Free';src:url(x)}`;

test('a colour is read as CSS writes it, and a see-through one is none', () => {
  assert.equal(brand.parseColor('#abc'), '#AABBCC');
  assert.equal(brand.parseColor('#2563eb'), '#2563EB');
  assert.equal(brand.parseColor('rgb(37, 99, 235)'), '#2563EB');
  assert.equal(brand.parseColor('rgb(37 99 235 / 0.9)'), '#2563EB');
  assert.equal(brand.parseColor('hsl(221, 83%, 53%)'), brand.parseColor('221 83% 53%'));
  assert.equal(brand.parseColor('rgba(0, 0, 0, 0.1)'), null);
  assert.equal(brand.parseColor('#2563eb22'), null);
  assert.equal(brand.parseColor('red'), null);
});

test('a family is named as a person would, and a system or icon font is no brand’s', () => {
  assert.equal(brand.familyName("'__Inter_a1b2c3'"), 'Inter');
  assert.equal(brand.familyName('__Inter_Fallback_a1b2c3'), null);
  assert.equal(brand.familyName('"sohne-var"'), 'sohne');
  assert.equal(brand.familyName('Font Awesome 6 Free'), null);
  assert.equal(brand.familyName('-apple-system'), null);
  assert.equal(brand.familyName('"lnum" 1'), null);
  assert.equal(brand.familyName('0px'), null);
});

test('the page says its colours, fonts, logo and stylesheets', () => {
  const read = brand.brandFromPage({ html: PAGE, css: [CSS], url: 'https://acme.example/' });
  // The colour the site names as its own and puts on its buttons and links goes first; a colour used once is left out.
  assert.equal(read.colors[0].role, 'main');
  assert.ok(Math.abs(parseInt(read.colors[0].hex.slice(5), 16) - 0xeb) <= 2, read.colors[0].hex);
  assert.ok(read.colors.some((item) => item.hex === '#16A34A'));
  assert.ok(!read.colors.some((item) => item.hex === '#FF00AA'));
  assert.ok(!read.colors.some((item) => item.hex === '#FFFFFF' || item.hex === '#111111'));
  assert.deepEqual(read.fonts.map((item) => [item.family, item.role, item.source]), [['Inter', 'body', 'google'], ['DM Sans', 'headings', 'google']]);
  // A picture ffmpeg cannot read (svg, ico) is no logo to keep; the touch icon goes first.
  assert.deepEqual(read.logos.map((item) => item.url), ['https://acme.example/apple-touch-icon.png', 'https://acme.example/img/logo.png']);
  assert.deepEqual(read.sheets, ['https://acme.example/site.css']);
});

test('a page that was made to be slow to read is read as any other', () => {
  const many = (piece, size = 400_000) => piece.repeat(Math.ceil(size / piece.length));
  // Each would take minutes, or hours, if an expression began again at every letter of it.
  const pages = [many('<meta'), many('<meta '), many('<style>'), many('<style '), many(' style="'), many(' style   '), `<link ${many('a="')}`, `<img${many(' src')}`, `<style>${many('a')}`];
  const sheets = [
    many('-'), many('--a'), many('--a '), many('--a:'), `--a${many(' ')}`, many('/*'), many('/* '), many('a'), many('{'), many('}'), many('a{'), many('@font-face{'), many('@font-face '),
    ...['1', '1 ', 'var(--a', 'var(', 'rgb(', '#', ' ', 'a:', '-a'].map((piece) => `a{font:${many(piece)}}a{color:${many(piece)}}a{border${many(piece)}:1}`),
    Array.from({ length: 40_000 }, (_, index) => `a{color:hsl(${index % 360},${60 + (index % 40)}%,${20 + (index % 60)}%)}`).join(''),
  ];
  for (const [index, given] of [...pages.map((html) => ({ html })), ...sheets.map((sheet) => ({ html: PAGE, css: [sheet] }))].entries()) {
    const began = process.cpuUsage();
    brand.brandFromPage({ ...given, url: 'https://acme.example/' });
    const { user, system } = process.cpuUsage(began);
    assert.ok(user + system < 4_000_000, `number ${index} took ${Math.round((user + system) / 1000)} ms`);
  }
});

test('comments, nested rules and long selectors are read as a browser would', () => {
  const read = (css) => brand.brandFromPage({ css: [css] }).colors.map((item) => item.hex);
  assert.deepEqual(read('/* a{color:#ff0000} */ .btn{background:#2563eb /* one */;} /* not closed .btn{background:#16a34a}'), ['#2563EB']);
  assert.deepEqual(read('@media (min-width: 1px){.btn{background:#2563eb}} .btn{background:#16a34a'), ['#2563EB']);
  assert.deepEqual(read(`${'.a,'.repeat(300)}.btn{background:#2563eb}`), ['#2563EB']);
  assert.deepEqual(brand.brandFromPage({ html: '<styles>.btn{background:#16a34a}</styles><STYLE media="all">.btn{background:#2563eb}</STYLE><style>.btn{background:#dc2626}' }).colors.map((item) => item.hex), ['#2563EB']);
});

test('a colour of the site that is also in its logo is the brand’s', () => {
  const candidates = [{ hex: '#02F0FF', score: 100, where: 'backgrounds' }, { hex: '#008060', score: 60, where: 'backgrounds' }];
  assert.equal(brand.rankColours(candidates)[0].hex, '#02F0FF');
  const ranked = brand.rankColours(candidates, [{ hex: '#0A8A66', share: 0.4 }]);
  assert.equal(ranked[0].hex, '#008060');
  assert.match(ranked[0].where, /logo/);
  // A logo's colour the site never uses is kept, after the site's own.
  assert.deepEqual(brand.rankColours(candidates, [{ hex: '#FF7A00', share: 0.5 }]).map((item) => item.hex), ['#02F0FF', '#008060', '#FF7A00']);
});

test('the business’s own colour is a field ink reads on', () => {
  // Bright enough as it is: kept. Too dark for ink: the same hue, lighter. A grey: nobody's colour.
  assert.equal(creative.fieldFrom('#FFD60A'), '#FFD60A');
  const light = creative.fieldFrom('#1E3A8A');
  assert.notEqual(light, '#1E3A8A');
  assert.ok(creative.contrastOf(light, creative.LOOK.ink) >= creative.OWN_FIELD.least);
  assert.ok(Math.abs(creative.hslOf(light).h - creative.hslOf('#1E3A8A').h) < 3);
  assert.equal(creative.fieldFrom('#888888'), null);
  assert.equal(creative.fieldFrom('lime'), null);
  for (const hex of Object.values(creative.FIELDS)) assert.ok(creative.contrastOf(hex, creative.LOOK.ink) >= creative.OWN_FIELD.least, hex);
  assert.equal(creative.fieldOf({ look: { field: 'lime' } }), creative.FIELDS.lime);
  assert.equal(creative.fieldOf({ look: { field: '#1e3a8a' } }), light);
  assert.equal(creative.fieldOf({}), creative.FIELDS.yellow);
});

const PLAN = {
  version: 2,
  language: 'en',
  voice: { name: 'Liam' },
  presenter: null,
  hook_visual: { kind: 'image', prompt: 'A desk.' },
  hooks: [{ id: 'h1', say: 'Your best post, found by one prompt.', show: '41 saves' }],
  beats: [{ role: 'offer', say: 'Start free at acme.example.', visual: { kind: 'card', title: 'Acme', line: 'Start free', url: 'acme.example' } }],
};

test('a plan may be drawn in the business’s colour, and one without it keeps its fingerprint', () => {
  const plain = creative.normalizePlan(PLAN, []).plan;
  assert.equal(plain.look, undefined);
  assert.equal(plain.proposals, undefined);
  const own = creative.normalizePlan({ ...PLAN, look: { field: '#2563eb' }, proposals: ['Open on the 41 saves.', 'Cut the connect shot.', 'A third.', 'A fourth.'] }, []).plan;
  assert.deepEqual(own.look, { field: '#2563EB' });
  assert.deepEqual(own.proposals, ['Open on the 41 saves.', 'Cut the connect shot.', 'A third.']);
  // A grey, or anything that is no colour, is not a field: the usual one is drawn.
  assert.equal(creative.normalizePlan({ ...PLAN, look: { field: '#777777' } }, []).plan.look, undefined);
  assert.equal(creative.normalizePlan({ ...PLAN, look: { field: 'javascript:1' } }, []).plan.look, undefined);
  assert.equal(creative.versionKey(plain, 'h1'), creative.versionKey(creative.normalizePlan({ ...PLAN, proposals: ['Open on the 41 saves.'] }, []).plan, 'h1'));
  assert.notEqual(creative.versionKey(plain, 'h1'), creative.versionKey(own, 'h1'));
  // The owner picks it on the page too; the usual colour takes the field away again.
  assert.deepEqual(creative.editPlan(PLAN, { look: { field: '#2563EB' } }).look, { field: '#2563EB' });
  assert.equal(creative.editPlan({ ...PLAN, look: { field: '#2563EB' } }, { look: { field: 'yellow' } }).look, undefined);
  assert.throws(() => creative.editPlan(PLAN, { look: { field: '#808080' } }), /colour/);
});

/** What a PNG of that many pixels a side says of itself, which is all that is read of one here. */
const pngOf = (side) => {
  const bytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from('IHDR'), Buffer.alloc(56, 1)]);
  bytes.writeUInt32BE(side, 16);
  bytes.writeUInt32BE(side, 20);
  return bytes;
};
const PNG = pngOf(180);
const site = (table) => {
  const asked = [];
  const fetcher = async (address, options) => {
    asked.push(String(address));
    assert.equal(options.redirect, 'manual');
    const answer = table[String(address)];
    if (answer === undefined) return new Response(null, { status: 404 });
    if (answer.to) return new Response(null, { status: 301, headers: { location: answer.to } });
    return new Response(answer.body, { headers: { 'content-type': answer.type ?? 'text/html' } });
  };
  return { fetcher, asked };
};
const lookup = async (host) => (host === 'inside.example' ? [{ address: '10.0.0.7' }] : [{ address: '93.184.216.34' }]);

test('the site is read into brand.json, its logo kept with the footage, and the owner’s colour survives a new read', async () => {
  ws.saveInputs({ url: 'https://acme.example', notes: '', market: 'US', language: 'en' });
  const { fetcher, asked } = site({
    'https://acme.example/': { to: 'https://www.acme.example/' },
    'https://www.acme.example/': { body: PAGE },
    'https://www.acme.example/site.css': { body: CSS, type: 'text/css' },
    'https://www.acme.example/apple-touch-icon.png': { body: PNG, type: 'image/png' },
  });
  const read = await brand.readBrand('default', { fetcher, lookup, colours: async () => [{ hex: '#2563EB', share: 0.6 }], now: () => new Date('2026-12-11T10:00:00Z') });
  assert.deepEqual(asked.slice(0, 2), ['https://acme.example/', 'https://www.acme.example/']);
  assert.equal(read.colors[0].role, 'main');
  assert.match(read.colors[0].where, /logo/);
  assert.equal(read.color, read.colors[0].hex);
  assert.equal(read.field, creative.fieldFrom(read.color));
  assert.equal(read.logo, 'brand-logo.png');
  assert.ok(footage.listFootage().some((file) => file.name === 'brand-logo.png'));
  assert.deepEqual(read.fonts.map((item) => item.family), ['Inter', 'DM Sans']);
  // The planner is told the colour to set and the logo for the closing card.
  assert.match(brand.brandNote(), new RegExp(`"${read.color}"`));
  assert.match(brand.brandNote(), /brand-logo\.png/);
  const prompt = (options) => tasks.renderPrompt('plan-creatives', { inputs: ws.readInputs(), workspace: ws.readWorkspace(), options });
  assert.match(prompt({ from: 'video', video: 'my-demo.mp4' }), new RegExp(`set \`look.field\` to exactly \`"${read.color}"\``));
  // Filmed scenes wear them by code: their planner has neither to write.
  assert.match(prompt({ from: 'formats', formats: ['surprise'] }), /The logo and the colour are the business's own: OpenAdStudio puts them there/);

  // The owner's own colour is theirs: a grey is refused, and a new read of the site keeps what they picked.
  assert.throws(() => brand.chooseBrandColour('#808080'), /grey/);
  assert.equal(brand.chooseBrandColour('#16a34a').color, '#16A34A');
  const again = await brand.readBrand('default', { fetcher, lookup, colours: async () => [] });
  assert.equal(again.color, '#16A34A');
  assert.equal(brand.chooseBrandColour(null).color, again.colors[0].hex);
});

test('an address that is not a public page is never asked, and a site that does not answer says so', async () => {
  const { fetcher, asked } = site({ 'https://acme.example/': { to: 'http://inside.example/admin' }, 'http://inside.example/admin': { body: PAGE } });
  ws.saveInputs({ url: 'https://acme.example', notes: '', market: 'US', language: 'en' });
  await assert.rejects(brand.readBrand('default', { fetcher, lookup, colours: async () => [] }), /could not be read/);
  assert.deepEqual(asked, ['https://acme.example/']);
  // What was on file stays, with why the new read failed.
  const kept = JSON.parse(readFileSync(join(ws.workspaceDir(), 'brand.json'), 'utf8'));
  assert.match(kept.problem, /could not be read/);
  assert.ok(kept.colors.length);
  assert.ok(existsSync(join(footage.footageDir(), 'brand-logo.png')));
  // A picture that would take hundreds of MB to open is no logo, however little it weighs: the next one is.
  const huge = site({ 'https://acme.example/': { body: PAGE }, 'https://acme.example/apple-touch-icon.png': { body: pngOf(12_000) }, 'https://acme.example/img/logo.png': { body: pngOf(300) } });
  await brand.readBrand('default', { fetcher: huge.fetcher, lookup, colours: async () => [] });
  assert.equal(readFileSync(join(footage.footageDir(), 'brand-logo.png')).readUInt32BE(16), 300);
  // A stylesheet or a logo on a private address is skipped; the page itself is still read.
  const inner = site({ 'https://acme.example/': { body: PAGE.replace('/site.css', 'http://inside.example/site.css') } });
  const read = await brand.readBrand('default', { fetcher: inner.fetcher, lookup, colours: async () => [] });
  assert.ok(!inner.asked.includes('http://inside.example/site.css'));
  assert.ok(read.fonts.length);
});

test('nothing is read by itself under the test runner or with OPENADSTUDIO_BRAND=off', async () => {
  assert.equal(await brand.readBrandQuietly('default', { enabled: false }), null);
});
