// Stage I9 on disk: what a make paid read from the ledger and said by its run (notes I9 9), and the owner's quotes
// from customers saved with the business inputs and given to the planner (notes I9 4). No network, no fal.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-i9-test-'));
process.env.OPENADSTUDIO_HOME = dir;
process.env.OPENADSTUDIO_HYPERFRAMES = join(dir, 'no-hyperframes');
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
const realFetch = globalThis.fetch;
globalThis.fetch = async () => {
  throw new Error('No network in tests.');
};
after(() => {
  globalThis.fetch = realFetch;
  rmSync(dir, { recursive: true, force: true });
});

const ws = await import('../server/workspace.mjs');
const studio = await import('../server/studio.mjs');
const tasks = await import('../server/tasks.mjs');
const runs = await import('../server/runs.mjs');

/** The start whose ad is cut from pieces, with a review in it: the owner's own video. The others are filmed scenes. */
const CUT = { from: 'video', video: 'my-demo.mp4' };

const waitFor = async (check, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Timed out waiting.');
};

test('a make’s spend is what the ledger has for it, or what it counted when that is more (a ledger line not written)', () => {
  mkdirSync(studio.creativeDir(), { recursive: true });
  writeFileSync(
    join(studio.creativeDir(), 'ledger.json'),
    JSON.stringify({
      entries: [
        { at: '2026-12-09T10:00:01Z', make: '2026-12-09T10:00:00.000Z', kind: 'voice', usd: 0.0277, versions: ['h1'] },
        { at: '2026-12-09T10:01:00Z', make: '2026-12-09T10:00:00.000Z', kind: 'lipsync', usd: 0.4, versions: ['h1'] },
        { at: '2026-12-09T11:00:00Z', make: '2026-12-09T11:00:00.000Z', kind: 'music', usd: 0.0038, versions: [] },
      ],
    })
  );
  assert.equal(studio.paidIn('default', '2026-12-09T10:00:00.000Z'), 0.4277);
  // Review of I9: fal took a second payment whose ledger line failed to write; the make counted both.
  assert.equal(studio.paidIn('default', '2026-12-09T11:00:00.000Z', 0.0076), 0.0076, 'a payment the ledger missed is still reported');
  assert.equal(studio.paidIn('default', '2026-12-09T11:00:00.000Z', 0.001), 0.0038, 'one the count missed is on the ledger');
  assert.equal(studio.paidIn('default', '2026-12-09T12:00:00.000Z', 0.25), 0.25);
  assert.equal(studio.paidIn('default', '2026-12-09T12:00:00.000Z'), 0);
});

test('a run with no brain costs what it paid: never null, said in the summary', async () => {
  const task = tasks.TASKS['make-creatives'];
  const { ready, worker } = task;
  task.ready = async () => null;
  try {
    task.worker = async () => ({ summary: 'Made 1 video, 21.5 s. Paid $0.4277 to fal.', spend_usd: 0.4277 });
    let run = await runs.startRun({ task: 'make-creatives', options: { cap: 1 } });
    await waitFor(() => !runs.activeRun());
    run = runs.getRun(run.id).run;
    assert.deepEqual([run.status, run.spend_usd, run.cost_usd], ['succeeded', 0.4277, 0.4277]);

    // A recut that paid nothing costs 0, not "unknown".
    task.worker = async () => ({ summary: 'Made 1 video. Nothing was paid.', spend_usd: 0 });
    run = await runs.startRun({ task: 'make-creatives', options: { cap: 0 } });
    await waitFor(() => !runs.activeRun());
    assert.equal(runs.getRun(run.id).run.cost_usd, 0);

    // One that failed after paying says what it paid.
    task.worker = async () => {
      throw Object.assign(new Error('ffmpeg hiccup'), { spent_usd: 0.12 });
    };
    run = await runs.startRun({ task: 'make-creatives', options: { cap: 1 } });
    await waitFor(() => !runs.activeRun());
    run = runs.getRun(run.id).run;
    assert.deepEqual([run.status, run.spend_usd, run.cost_usd], ['failed', 0.12, 0.12]);
  } finally {
    Object.assign(task, { ready, worker });
  }
});

test('the owner’s quotes are saved with the inputs, kept when the rest is saved, and given to the planner only', () => {
  ws.saveInputs({ url: 'https://acme.com', market: 'United States', language: 'English' });
  ws.saveInputs({ quotes: '"It was working in 5 minutes." Ana Ruiz https://www.g2.com/products/acme' });
  let inputs = ws.readInputs();
  assert.match(inputs.url, /^https:\/\/acme\.com\/?$/, 'saving the quotes keeps the website');
  assert.deepEqual(inputs.quotes, [{ text: 'It was working in 5 minutes.', author: 'Ana Ruiz', source_url: 'https://www.g2.com/products/acme' }]);
  // The research form saves its own fields: the quotes stay.
  ws.saveInputs({ url: 'https://acme.com', market: 'Spain', language: 'Spanish', notes: '' });
  inputs = ws.readInputs();
  assert.equal(inputs.market, 'Spain');
  assert.equal(inputs.quotes.length, 1);

  writeFileSync(join(ws.workspaceDir(), 'business.json'), JSON.stringify({ name: 'Acme', one_liner: 'Posts for you.', proof: [] }));
  const planning = tasks.renderPrompt('plan-creatives', { inputs, workspace: ws.readWorkspace(), options: {}, today: '2026-12-10' });
  assert.ok(planning.includes('"text": "It was working in 5 minutes."'), 'the planner reads them');
  const cutting = tasks.renderPrompt('plan-creatives', { inputs, workspace: ws.readWorkspace(), options: CUT, today: '2026-12-10' });
  assert.ok(cutting.includes('"text": "It was working in 5 minutes."'), 'so does the one that cuts the owner’s video');
  const research = tasks.renderPrompt('research-business', { inputs, workspace: ws.readWorkspace(), options: {}, today: '2026-12-10' });
  assert.ok(!research.includes('It was working in 5 minutes.'));
  // The planner is told what to do with no proof from outside: a real fact, never a made one.
  assert.match(cutting, /Never invent proof/);
  assert.match(cutting, /Keep every promise/);
  // In a filmed scene nobody quotes a review: its people are characters, and what the product does is what is on file.
  assert.match(planning, /never quote a review/);
  assert.match(planning, /Every claim, number, price and name must be in `business\.json`/);

  // A quote the owner gave is outside proof: the Create page stops asking for one.
  ws.saveInputs({ quotes: '' });
  assert.equal(ws.readInputs().quotes, undefined, 'emptied');
});

test('the research sweeps the web for reviews and keeps who, when and where; the planner reads them ranked (notes I9 4 and 10)', () => {
  ws.saveInputs({ url: 'https://www.upload-post.com/', market: 'United States', language: 'English', quotes: '' });
  const research = tasks.renderPrompt('research-business', { inputs: ws.readInputs(), workspace: ws.readWorkspace(), options: {}, today: '2026-12-10' });
  for (const where of ['Trustpilot', 'G2', 'Capterra', 'Product Hunt', 'Apple App Store', 'Google Play', 'Chrome Web Store', 'WordPress.org', 'Reddit', 'X (', 'YouTube', 'Hacker News', 'n8n, Make and Zapier communities', 'GitHub issues', 'blogs and comparisons', 'own reviews, testimonials and customers pages']) {
    assert.ok(research.includes(where), where);
  }
  assert.match(research, /Up to 15 searches/);
  assert.match(research, /"author": "Ana Ruiz, CTO at Acme", "date": "Mar 2026", "source_url": "https:\/\/…", "where": "independent"/);
  assert.match(research, /`independent`.*`business-site`.*`partner`.*`competitor`/s);
  assert.match(research, /Never paraphrase a quote, never invent or guess an author/);
  assert.ok(!/Up to 6 searches/.test(research));

  // A business.json of before I9 (author in the text, no `where`) loads, and the planner is handed its reviews ranked.
  const proof = [
    { type: 'logo', text: 'n8n\'s page says it is "verified by n8n."', source_url: 'https://n8n.io/integrations/upload-post' },
    { type: 'review', text: '"The API is super easy to setup and use, plug and play." Rita Soler, Sr. Software Engineer, Jul 2025', source_url: 'https://www.upload-post.com/reviews' },
    { type: 'review', text: 'A competitor\'s founder (Brightpost) wrote: "Upload-Post is a well-built posting API."', source_url: 'https://www.brightpost.example/blog/x' },
  ];
  writeFileSync(join(ws.workspaceDir(), 'business.json'), JSON.stringify({ name: 'Upload-Post', one_liner: 'One API for every network.', proof }));
  writeFileSync(join(ws.workspaceDir(), 'competitors.json'), JSON.stringify({ competitors: [{ name: 'Brightpost', url: 'https://www.brightpost.example/', type: 'direct', status: 'confirmed' }] }));
  const workspace = ws.readWorkspace();
  // The partner's page and the competitor's are told from their links, never "another site" (review of I9).
  assert.deepEqual(workspace.business.proof.map((item) => item.where), ['partner', 'business-site', 'competitor']);
  const planning = tasks.renderPrompt('plan-creatives', { inputs: ws.readInputs(), workspace, options: CUT, today: '2026-12-10' });
  assert.match(planning, /1\. “The API is super easy to setup and use, plug and play\.”, Rita Soler, Jul 2025, on upload-post\.com\/reviews \(the business’s own page\)/);
  assert.match(planning, /A named review on the business's own page is proof/);
  assert.ok(!/self-praise/.test(planning), 'a named customer on the business’s own page is not self-praise');
  const block = planning.slice(planning.indexOf('These entries'), planning.indexOf('- Prefer, in this order'));
  assert.ok(!/Brightpost|verified by n8n/.test(block));
  const revising = tasks.renderPrompt('revise-creatives', { inputs: ws.readInputs(), workspace, options: { message: { text: 'Shorter.', hook: null, reaction: null } }, today: '2026-12-10' });
  assert.match(revising, /Rita Soler, Jul 2025, on upload-post\.com\/reviews/);

  // Nothing believable: no quote, a real fact instead.
  writeFileSync(join(ws.workspaceDir(), 'business.json'), JSON.stringify({ name: 'Upload-Post', one_liner: 'One API.', proof: proof.slice(0, 1) }));
  assert.match(tasks.proofNote(ws.readWorkspace(), ws.readInputs()), /Plan no quote: prove with a real fact a stranger can check/);
  rmSync(join(ws.workspaceDir(), 'competitors.json'), { force: true });
});

test('the highlighter on a recording comes in whole on the frame it lands, never swiped across its figure (notes I9 6)', async () => {
  const source = { width: 1920, height: 1080 };
  const keys = [{ at: 0, view: { x: 0, y: 0, w: 1920, h: 1080 } }, { at: 1, view: { x: 200, y: 200, w: 960, h: 540 } }];
  const chainOf = async (mark) => (await studio.bandFilter({ source, top: 400, keys, mark, hl: 'hl', field: '#5CE1E6', work: '/nowhere' })).chain.join(';');
  const landing = await chainOf({ box: { x: 300, y: 300, w: 240, h: 60 }, at: 1.25 });
  assert.match(landing, /\[hl\]format=gray,geq=lum='lum\(X,Y\)\*gte\(T,1\.25\)'\[reveal\]/);
  assert.ok(!/pow\(1-clip/.test(landing), 'no sweep left to right');
  // Lit from the first frame: there on frame 0.
  assert.match(await chainOf({ box: { x: 300, y: 300, w: 240, h: 60 }, at: 0, lit: true }), /gte\(T,-1\)/);
});
