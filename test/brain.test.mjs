// Stage I4a: the brain. Its three prompts (plan, judge, revise), the formats the owner picks, the chat beside the
// videos, the free drafts it asks for, and a whole run of a scripted stand-in for Claude Code, resumed message to
// message. No network, no fal, never the real CLI.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'openads-brain-test-'));
process.env.OPENADSTUDIO_HOME = dir;
// No scenes can be drawn here: the prompt says so, and nothing slow is looked for.
process.env.OPENADSTUDIO_HYPERFRAMES = join(dir, 'no-hyperframes');
// A plan's run reads the brand from the business's site when none is on file: never from a test.
process.env.OPENADSTUDIO_BRAND = 'off';
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
after(() => rmSync(dir, { recursive: true, force: true }));

const ws = await import('../server/workspace.mjs');
const tasks = await import('../server/tasks.mjs');
const creative = await import('../server/creative.mjs');
const studio = await import('../server/studio.mjs');
const chat = await import('../server/chat.mjs');
const judge = await import('../server/judge.mjs');
const { buildClaudeCommand } = await import('../server/engines/claude.mjs');
const { writeJson } = await import('../server/config.mjs');
const { READER } = await import('../server/screen.mjs');
const { footageDir } = await import('../server/footage.mjs');

const ROOT = join(import.meta.dirname, '..');
const wsDir = () => ws.workspaceDir();
const creativeFile = (name) => join(studio.creativeDir(), name);
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const waitFor = async (check, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Timed out waiting.');
};

/** The plan the planner's prompt shows as its example, as the brain would copy it. */
function examplePlan() {
  const md = readFileSync(join(ROOT, 'agent', 'tasks', 'plan-creatives.md'), 'utf8');
  const json = /## Output: `creative\/plan.json`\n\n```json\n([\s\S]*?)\n```/.exec(md)[1].replaceAll('{{today}}', '2026-12-10');
  return JSON.parse(json);
}
/** The same example with no recording in it, so it can be read in a workspace with no footage. */
function planWithoutFootage() {
  const plan = examplePlan();
  plan.beats = plan.beats.map((beat) => (beat.visual.kind === 'footage' ? { ...beat, visual: { kind: 'image', prompt: 'A person at a desk, seen from the side.' } } : beat));
  plan.hooks = plan.hooks.map(({ lead: _, with: __, ...hook }) => hook);
  plan.modelled_on = null;
  return plan;
}

/**
 * The start whose plan is still cut from pieces, the one this file is about: the owner's own video. Every other start
 * is a plan of filmed scenes (films-brain.test.mjs). `ownVideo` puts that video with the footage, read already.
 */
const CUT = { from: 'video', video: 'my-demo.mp4' };
function ownVideo() {
  const file = join(footageDir(), CUT.video);
  mkdirSync(footageDir(), { recursive: true });
  writeFileSync(file, 'x');
  const modified = Math.round(statSync(file).mtimeMs);
  writeJson(join(footageDir(), 'index.json'), { files: [{ file: CUT.video, kind: 'video', bytes: 1, modified, seconds: 20, width: 1920, height: 1080, screen: { version: READER } }] });
  // Its words too, so no run stops to look for them (studio.mjs readFootageText).
  writeJson(join(footageDir(), '.text', `${CUT.video}.json`), { print: [CUT.video, 1, modified, 2], lines: [], moments: [] });
}

ws.saveInputs({ url: 'https://example.com', market: 'United States', language: 'English' });
writeFileSync(join(wsDir(), 'business.json'), JSON.stringify({ name: 'Acme', one_liner: 'Posts for you.', proof: [{ type: 'review', text: 'It just works.', source_url: 'https://www.g2.com/acme' }] }));

test('the formats are known by their id, and "surprise me" stands alone', () => {
  assert.deepEqual(creative.formatList(['Typed', 'card', 'nope', 'card', 7]), ['typed', 'card']);
  assert.deepEqual(creative.formatList('compare'), ['compare']);
  assert.deepEqual(creative.formatList(['typed', 'surprise']), ['surprise']);
  assert.deepEqual(creative.formatList(null), []);
  assert.ok(creative.FORMATS.every((format) => format.id && format.name && format.about && format.opens.length));
});

test('the plan example in the prompt parses and is a plan with no problem', () => {
  const footage = [{ name: 'screen-recording.mp4', kind: 'video', seconds: 20, width: 1920, height: 1080, ready: true }];
  const out = creative.normalizePlan(examplePlan(), footage);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.notes, []);
  assert.equal(out.plan.version, 2);
  // The owner's formats are written by the server after the run, never copied from the example (planFormats below).
  assert.equal(out.plan.formats, undefined);
  // The question and its answer first: the default when the product answers a question (notes I8 1).
  assert.deepEqual(out.plan.hooks.map((hook) => hook.format), ['ask', 'result', 'compare', 'card', 'split']);
  assert.equal(out.plan.presenter.frame, 'waist');
  assert.ok(out.plan.hooks.find((hook) => hook.format === 'result').motion && out.plan.beats.at(-1).motion);
  // The judge's example is a second opinion too.
  const md = readFileSync(join(ROOT, 'agent', 'tasks', 'judge-creatives.md'), 'utf8');
  const opinion = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(md)[1].replaceAll('{{today}}', '2026-12-10'));
  assert.deepEqual(judge.normalizeJudge(opinion).versions.map((version) => version.hook), ['h1']);
});

test('a format is a label: it changes no video, and an opening written another way is told to the planner', () => {
  const footage = [{ name: 'screen-recording.mp4', kind: 'video', seconds: 20, width: 1920, height: 1080, ready: true }];
  const raw = examplePlan();
  const plain = creative.normalizePlan(raw, footage).plan;
  const relabelled = creative.normalizePlan({ ...raw, formats: ['card'], hooks: raw.hooks.map((hook) => ({ ...hook, format: 'card' })) }, footage);
  for (const hook of plain.hooks) assert.equal(creative.versionKey(relabelled.plan, hook.id), creative.versionKey(plain, hook.id), hook.id);
  // A question-and-answer opening labelled a card, a split one too: both said; and every format asked for is looked for.
  assert.ok(relabelled.notes.some((note) => note.startsWith('Opening 1 is in the format “Words on screen”, but it opens as “ask”')), JSON.stringify(relabelled.notes));
  const asked = creative.normalizePlan({ ...raw, formats: ['typed', 'review'] }, footage);
  assert.ok(asked.notes.includes('The owner asked for the format “A review first” and no version is in it.'), JSON.stringify(asked.notes));
  // A face needs a person.
  const faceless = creative.normalizePlan({ ...raw, presenter: null, hooks: [{ id: 'h1', format: 'face', say: 'Your posts, on time.', over: 'b1' }] }, footage);
  assert.ok(faceless.notes.some((note) => note.includes('needs a presenter')), JSON.stringify(faceless.notes));
  assert.equal(creative.normalizePlan({ ...raw, hooks: [{ ...raw.hooks[0], format: 'surprise' }] }, footage).plan.hooks[0].format, undefined);
});

test('every prompt of the brain is filled, and each start says where it starts', () => {
  writeJson(creativeFile('plan.json'), planWithoutFootage());
  const workspace = ws.readWorkspace();
  const prompt = (task, options = {}) => tasks.renderPrompt(task, { inputs: ws.readInputs(), workspace, options, today: '2026-12-10' });
  const cases = [
    ['plan-creatives', { from: 'formats', formats: ['typed', 'card'] }],
    ['plan-creatives', { from: 'formats', formats: ['surprise'] }],
    ['plan-creatives', { ...CUT, formats: ['typed', 'card'] }],
    ['plan-creatives', { ...CUT, formats: ['surprise'] }],
    ['plan-creatives', CUT],
    ['plan-creatives', { from: 'competitor', ad_id: 'nobody-01' }],
    ['plan-creatives', {}],
    ['judge-creatives', {}],
    ['revise-creatives', { message: { text: 'Shorter, please.', hook: 'h2', reaction: null } }],
    ['revise-creatives', {}],
  ];
  for (const [task, options] of cases) {
    const text = prompt(task, options);
    assert.ok(!/\{\{\w+\}\}/.test(text), `${task} ${JSON.stringify(options)} has an unfilled placeholder`);
    assert.ok(!text.includes('\u2014'), `${task} has a long dash`);
  }
  const formats = prompt('plan-creatives', { ...CUT, formats: ['typed', 'card'] });
  assert.ok(formats.includes('The owner picked `typed`, `card`. Write at least one version in each'));
  assert.ok(formats.includes('- `review` (A review first)'));
  assert.ok(prompt('plan-creatives', { ...CUT, formats: ['surprise'] }).includes('The owner asked you to surprise them'));
  assert.ok(prompt('plan-creatives', CUT).includes('The owner uploaded a video of their own to build the ad around: `my-demo.mp4`'));
  // A competitor's ad and no pick at all start a plan of filmed scenes: no formats to choose from, and theirs is followed.
  const theirs = prompt('plan-creatives', { from: 'competitor', ad_id: 'nobody-01' });
  assert.ok(theirs.includes('The owner picked one ad of a competitor to base these ads on. Every video follows it'));
  for (const start of [theirs, prompt('plan-creatives', { from: 'formats', formats: ['typed', 'card'] }), prompt('plan-creatives')]) assert.ok(start.includes('# Task: write the ads') && !start.includes('A review first') && !start.includes('The owner picked `typed`'));
  // The rules every line is held to, the scenes and the look-and-fix loop, in both writers and never in the judge.
  for (const [task, options] of [['plan-creatives', CUT], ['revise-creatives', {}]]) {
    const text = prompt(task, options);
    for (const part of ['## Truth', 'Never promise the viewer an outcome', 'never imply it brings views or followers', 'The AI line is drawn by OpenAdStudio', '## Scenes you compose', 'HyperFrames is not ready on this machine', 'creative/draft/ask.json', 'At most 3 drafts in one run', '`checks` are the checks before paying']) {
      assert.ok(text.includes(part), `${task} lacks ${part}`);
    }
  }
  // Filmed scenes are held to the same rules and looked at the same way; they have no scenes to compose.
  const filmed = prompt('plan-creatives');
  for (const part of ['## Truth', 'Never promise the viewer an outcome', 'never imply it brings views or followers', 'creative/draft/ask.json', 'At most 3 drafts in one run', '`checks` are the checks before paying', 'Produced: what you wrote']) assert.ok(filmed.includes(part), `the plan of scenes lacks ${part}`);
  assert.ok(!filmed.includes('## Scenes you compose') && !filmed.includes('HyperFrames'));
  // Where HyperFrames works, a plan asks for one or two openings as scenes (notes I6 10); a change does not.
  const ready = { ok: true, version: '0.6.9' };
  assert.match(tasks.scenesNote({ planning: true, tools: ready }), /^HyperFrames 0\.6\.9 is installed here, so scenes you write are drawn and checked\. Write the opening of one or two versions as a scene/);
  assert.doesNotMatch(tasks.scenesNote({ planning: false, tools: ready }), /one or two versions/);
  assert.match(tasks.scenesNote({ planning: true, tools: null }), /Write no scene in this run/);
  // The rules of the first real run (notes I6 11), and of the third (notes I9 4: a named customer's review on the
  // business's own page is proof, a partner's page is not).
  const planning = prompt('plan-creatives', CUT);
  for (const part of ['Say what the product is in the first 5 seconds', 'Nothing twice', 'never starts with a word that points back', 'at least 2.5 seconds of a line', 'in the language of the ad', 'a partner\'s page about the integration', 'A named review on the business\'s own page is proof', '"10x speed"']) assert.ok(planning.includes(part), `the plan prompt lacks ${part}`);
  const judging = prompt('judge-creatives');
  assert.ok(!judging.includes('## Truth') && judging.includes('In pairs') && judging.includes('`given` at the top'));
  // The reviser answers the owner in two sentences in their language; the others end on the three lines.
  assert.ok(prompt('revise-creatives').includes('reply to the owner in one or two short sentences, in the language their message is written in'));
  assert.ok(prompt('plan-creatives', CUT).includes('Produced: what you wrote'));
  // A revise keeps the formats the plan was made in.
  writeJson(creativeFile('plan.json'), { ...planWithoutFootage(), formats: ['typed', 'card'] });
  assert.ok(prompt('revise-creatives').includes('The owner asked for `typed`, `card` when the plan was made: keep one version in each.'));
});

test('the notes of a second opinion reach the planner and the reviser whole', () => {
  writeJson(creativeFile('plan.json'), planWithoutFootage());
  const plan = studio.readPlan().plan;
  const out = creativeFile('out');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'h1.mp4'), 'x');
  writeJson(join(out, 'h1.json'), { hook: 'h1', seconds: 20, version_hash: creative.versionKey(plan, 'h1'), shots: [] });
  const long = `Open on the number, not on the brand name. ${'Then show where it was read, close enough to read it. '.repeat(30)}`.trim();
  assert.ok(long.length > 1500);
  writeJson(join(studio.creativeDir(), 'judge', 'index.json'), { given: { checks: [], watch: [] }, versions: [{ hook: 'h1', version_hash: creative.versionKey(plan, 'h1') }] });
  writeJson(creativeFile('judge.json'), { versions: [{ hook: 'h1', scores: { overall: 4 }, weakest: { at: 2, what: 'A still logo.' }, problems: ['At 2 s nothing moves.'], fix: 'Cut the logo.' }], for_the_planner: [long, 'Say the offer.'] });
  judge.checkJudge();
  const workspace = ws.readWorkspace();
  for (const task of ['plan-creatives', 'revise-creatives']) {
    const text = tasks.renderPrompt(task, { inputs: ws.readInputs(), workspace, options: {}, today: '2026-12-10' });
    assert.ok(text.includes(JSON.stringify(long)), `${task} gets the note whole`);
    assert.ok(text.includes('"what": "A still logo."'), `${task} gets the weakest second`);
  }
  // The reviser is told only of the videos as they are: once h1 changes, its opinion is about another video.
  writeJson(creativeFile('plan.json'), creative.editPlan(planWithoutFootage(), { hook: { id: 'h1', say: 'Something else, said another way.' } }));
  const revise = tasks.renderPrompt('revise-creatives', { inputs: ws.readInputs(), workspace: ws.readWorkspace(), options: {}, today: '2026-12-10' });
  assert.ok(revise.includes('## The second opinion\n\nThere is none.'));
  const plan2 = tasks.renderPrompt('plan-creatives', { inputs: ws.readInputs(), workspace: ws.readWorkspace(), options: {}, today: '2026-12-10' });
  assert.ok(plan2.includes(JSON.stringify(long)), 'the next plan still learns from it');
  rmSync(out, { recursive: true, force: true });
  rmSync(join(studio.creativeDir(), 'judge'), { recursive: true, force: true });
  rmSync(creativeFile('judge.json'), { force: true });
});

test('a change waits for a plan, and for the owner or a second opinion; two rounds from the opinion alone, then the owner', () => {
  const ready = (options = {}) => tasks.TASKS['revise-creatives'].ready(ws.readWorkspace(), options);
  rmSync(creativeFile('plan.json'), { force: true });
  assert.equal(ready({ message: { text: 'Shorter.' } }), 'Plan the ad first.');
  writeJson(creativeFile('plan.json'), planWithoutFootage());
  assert.equal(ready(), 'Get a second opinion first, or tell Claude what to change.');
  assert.equal(ready({ message: { text: 'Shorter.' } }), null);

  const plan = studio.readPlan().plan;
  const out = creativeFile('out');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'h1.mp4'), 'x');
  writeJson(join(out, 'h1.json'), { hook: 'h1', seconds: 20, version_hash: creative.versionKey(plan, 'h1'), shots: [] });
  writeJson(join(studio.creativeDir(), 'judge', 'index.json'), { versions: [{ hook: 'h1', version_hash: creative.versionKey(plan, 'h1') }] });
  writeJson(creativeFile('judge.json'), { versions: [{ hook: 'h1', scores: { overall: 4 }, problems: ['At 2 s nothing moves.'] }] });
  judge.checkJudge();
  assert.equal(ready(), null);
  chat.startChat('default', { text: 'Five versions.' });
  chat.addReply('default', { text: 'Changed h1.', owner: false });
  assert.equal(ready(), null);
  chat.addReply('default', { text: 'Changed h1 again.', owner: false });
  assert.match(ready(), /changed the plan 2 times from its own second opinion/);
  assert.equal(ready({ message: { text: 'Shorter.' } }), null, 'a word from the owner is always answered');
  chat.addReply('default', { text: 'Shorter now.', owner: true });
  assert.equal(chat.roundsLeft(), 2);
  // The second opinion's own changes, agreed to with one click, are a round of its own and not the owner's words.
  const asks = 'dinner, free: cut 6 to 7. `garage`, film it again: open on her.';
  assert.deepEqual(chat.chatMessage({ message: asks }), { text: asks, hook: null, reaction: null, opinion: true });
  assert.equal(chat.chatMessage({ message: 'Open on the number.', opinion: true }).opinion, true);
  assert.ok(!('opinion' in chat.chatMessage({ message: 'Make dinner, free or not, shorter.' })));
  const said = (text, extra = {}) => ({ from: 'owner', text, ...extra });
  assert.deepEqual(chat.normalizeChat({ messages: [said(asks), said('Shorter.')] }).messages.map((message) => message.opinion), [true, undefined], 'one sent before they were marked is known by its form');
  assert.deepEqual(chat.opinionRounds([said(asks, { opinion: true }), said('dinner, free: a shorter button.', { opinion: true }), said('garage, free: louder.', { opinion: true, answered: false }), said('Shorter.')]), { total: 2, by: { dinner: 2, garage: 1 } }, 'one that got no answer changed nothing');
  rmSync(out, { recursive: true, force: true });
  rmSync(join(studio.creativeDir(), 'judge'), { recursive: true, force: true });
  rmSync(creativeFile('judge.json'), { force: true });
  rmSync(creativeFile('chat.json'), { force: true });
});

test('the chat keeps the owner\'s words, two sentences of each reply, and the session to resume', () => {
  assert.deepEqual(chat.chatMessage({ message: '  Make h2 shorter.  ', hook: 'h2' }), { text: 'Make h2 shorter.', hook: 'h2', reaction: null });
  assert.deepEqual(chat.chatMessage({ reaction: { hook: 'h3', kind: 'not' } }), { text: 'Not h3. Tell me what you would change, and change it.', hook: 'h3', reaction: 'not' });
  assert.equal(chat.chatMessage({ reaction: { hook: 'h3', kind: 'love' } }), null);
  // A reaction sent as it is counts as a click, not as the owner's words (the paid pieces stay: keepPaid).
  assert.equal(chat.wrote(chat.chatMessage({ reaction: { hook: 'h3', kind: 'not' } })), false);
  assert.equal(chat.wrote(chat.chatMessage({ reaction: { hook: 'h3', kind: 'not' }, message: 'Not h3: try a woman presenter.' })), true);
  assert.equal(chat.wrote(chat.chatMessage({ message: 'Use another voice.' })), true);
  assert.equal(chat.wrote(null), false);
  assert.equal(chat.chatMessage({ message: '   ' }), null);
  assert.equal(chat.replyOf('I cut h2 to 1.5 s at upload-post.com. It costs a new voice take. And a third thing.'), 'I cut h2 to 1.5 s at upload-post.com. It costs a new voice take.');
  // A mark inside a quotation ends no sentence, and the sentence that says the price is the one kept.
  assert.equal(
    chat.replyOf('h2 now opens on the question "Which posts did best?" being typed, then the number. Everything else is as it was. The change costs nothing extra: it is a new cut.'),
    'h2 now opens on the question "Which posts did best?" being typed, then the number. The change costs nothing extra: it is a new cut.'
  );
  assert.equal(chat.replyOf('It opens on “Ready?” now. This adds a voice take for about $0.01.'), 'It opens on “Ready?” now. This adds a voice take for about $0.01.');
  assert.deepEqual(chat.sentencesOf('He said "it works." Then he left.'), ['He said "it works."', 'Then he left.']);
  assert.ok(chat.replyOf(`${'word '.repeat(300)}.`).length <= chat.CHAT.reply);
  assert.equal(tasks.findingOf('Produced: a plan\nFinding: Five openings, five pictures.\nGap: none'), 'Five openings, five pictures.');
  assert.equal(tasks.findingOf('Just this.'), 'Just this.');

  chat.startChat('default', { session: 'sess-0001-abcd', engine: 'claude', text: 'Five openings. Each starts on its own picture. More.', run: 'run-000001' });
  chat.addOwner('default', { text: 'Make h2 shorter.', hook: 'h2', reaction: null });
  let state = chat.chatState();
  assert.deepEqual(state.messages.map((item) => [item.from, item.text]), [['claude', 'Five openings. Each starts on its own picture.'], ['owner', 'Make h2 shorter.']]);
  assert.equal(state.resumes, true);
  assert.equal(chat.chatSession('default', 'claude'), 'sess-0001-abcd');
  assert.equal(chat.chatSession('default', 'codex'), null, 'a session is resumed only by the engine that has it');
  // The chat as the brain reads it, without the message it is answering now.
  assert.match(chat.chatText(chat.readChat()), /- You: Five openings\. Each starts on its own picture\.\n- Owner \(about h2\): Make h2 shorter\./);
  // A run that started its session keeps it (it remembers the message); one asked to resume that never started lets it go.
  chat.markUnanswered('default', { session: 'sess-0009-abcd', engine: 'claude' });
  assert.equal(chat.chatSession(), 'sess-0009-abcd');
  chat.markUnanswered('default', { lost: true });
  state = chat.chatState();
  assert.equal(state.messages.at(-1).answered, false);
  assert.equal(state.resumes, false);
  chat.addReply('default', { text: 'Done. h2 says it in 6 words.', session: 'sess-0002-abcd', engine: 'claude', due_usd: 0.034, owner: true });
  assert.equal(chat.readChat().messages.at(-1).due_usd, 0.03);
  assert.equal(chat.chatSession(), 'sess-0002-abcd');
  assert.equal(chat.normalizeChat({ session: { id: '../x', engine: 'claude' }, messages: [{ from: 'system', text: 'x' }] }).messages.length, 0);
  rmSync(creativeFile('chat.json'), { force: true });
});

test('a session is resumed only when the CLI knows how', () => {
  const command = (resume, flags = null) => buildClaudeCommand({ bin: 'claude', flags, mcpConfigPath: '/m.json', resume, baseEnv: { PATH: '/usr/bin' } }).args;
  assert.deepEqual(command('sess-0001-abcd').slice(-2), ['--resume', 'sess-0001-abcd']);
  assert.ok(!command('sess-0001-abcd', ['--tools']).includes('--resume'));
  for (const bad of ['--model', 'a b c d e f g', 'short', null]) assert.ok(!command(bad).includes('--resume'), String(bad));
});

test('the drafts the brain asks for are cut, reported, and stopped after three', async () => {
  writeJson(creativeFile('plan.json'), planWithoutFootage());
  const draft = creativeFile('draft');
  const asked = [];
  const cut = async (hooks) => {
    asked.push(hooks);
    for (const hook of hooks.length ? hooks : ['h1', 'h2', 'h3', 'h4', 'h5']) {
      writeJson(join(draft, `${hook}.json`), { hook, seconds: 21.5, version_hash: `v-${hook}` });
      writeJson(join(draft, `${hook}.check.json`), { version_hash: `v-${hook}`, findings: [{ id: 'still', level: 'warn', at: 1, shot: 'b1', what: 'Nothing moves.', fix: 'Move the camera.' }] });
      writeJson(join(draft, `${hook}-scenes.json`), { scenes: [{ scene: 'typed-open', shot: hook, used: false, findings: [{ code: 'small', what: 'wrote letters 20 px tall' }], notes: [] }] });
      writeFileSync(join(draft, `${hook}-sheet.png`), 'x');
    }
    if (hooks.includes('h4')) throw new Error('The cut stopped.\nmore');
  };
  const stop = studio.watchDrafts('default', { cut });
  try {
    const ask = (body) => writeJson(join(draft, 'ask.json'), body);
    const ready = (round) => waitFor(() => existsSync(join(draft, 'ready.json')) && read(join(draft, 'ready.json')).round === round && read(join(draft, 'ready.json')));

    ask({ round: 1, hooks: ['h2', 'h9', 'h2'] });
    const first = await ready(1);
    assert.deepEqual(asked, [['h2']]);
    assert.equal(first.rounds_left, 2);
    assert.deepEqual(first.problems, []);
    assert.deepEqual(first.drafts, [{
      hook: 'h2',
      made: true,
      seconds: 21.5,
      video: 'creative/draft/h2.mp4',
      sheet: 'creative/draft/h2-sheet.png',
      scenes: [{ scene: 'typed-open', shot: 'h2', used: false, why: ['wrote letters 20 px tall'], notes: [] }],
      checks: [{ level: 'warn', at: 1, shot: 'b1', what: 'Nothing moves.', fix: 'Move the camera.' }],
    }]);

    ask({ round: 2 });
    const second = await ready(2);
    assert.deepEqual(asked[1], [], 'no versions named: every version on');
    assert.equal(second.drafts.length, 5);

    ask({ round: 3, hooks: ['h4'] });
    const third = await ready(3);
    assert.deepEqual(third.problems, ['The cut stopped.']);
    assert.equal(third.rounds_left, 0);

    ask({ round: 4, hooks: ['h1'] });
    const fourth = await ready(4);
    assert.match(fourth.problems[0], /^3 drafts were cut in this run, the most there may be/);
    assert.equal(asked.length, 3);

    ask(['nonsense']);
    await waitFor(() => read(join(draft, 'ready.json')).round === null);
    assert.equal(asked.length, 3);
  } finally {
    stop();
  }
  assert.deepEqual(studio.draftAsk({ round: 2, hooks: ['h1', 'h1', 'nope', 3] }, studio.readPlan().plan), { round: 2, hooks: ['h1'] });
  assert.equal(studio.draftAsk('x', null), null);
  assert.deepEqual(studio.draftReport('h9'), { hook: 'h9', made: false });
  rmSync(draft, { recursive: true, force: true });
});

test('an ask is taken at once: ready.json says it is cutting and until when, a new ask waits its turn, and the same round is not cut twice', async () => {
  writeJson(creativeFile('plan.json'), planWithoutFootage());
  const draft = creativeFile('draft');
  // An ask left by a run before this one is never answered.
  mkdirSync(draft, { recursive: true });
  writeJson(join(draft, 'ask.json'), { round: 9 });
  const asked = [];
  let open;
  let gate = new Promise((resolve) => (open = resolve));
  const cut = async (hooks) => {
    asked.push(hooks);
    await gate;
    for (const hook of hooks) writeJson(join(draft, `${hook}.json`), { hook, seconds: 20, version_hash: `v-${hook}` });
  };
  const clock = Date.parse('2026-12-10T10:00:00.000Z');
  const stop = studio.watchDrafts('default', { cut, now: () => clock });
  const readyNow = () => (existsSync(join(draft, 'ready.json')) ? read(join(draft, 'ready.json')) : null);
  try {
    assert.equal(existsSync(join(draft, 'ask.json')), false);
    writeJson(join(draft, 'ask.json'), { round: 1, hooks: ['h1', 'h2'] });
    const cutting = await waitFor(() => readyNow()?.status === 'cutting' && readyNow());
    // No clock time to judge (notes I10 1): what is left, in seconds, and when the file was written.
    assert.deepEqual([cutting.round, cutting.hooks, cutting.checked_at], [1, ['h1', 'h2'], '2026-12-10T10:00:00.000Z']);
    assert.equal(cutting.seconds_left, 2 * studio.DRAFT_TIME.perVersion + studio.DRAFT_TIME.extra);
    assert.equal(cutting.expected_by, undefined);
    assert.match(cutting.wait, /Read it again while status is "cutting" and seconds_left is above -60; do not judge the time yourself/);
    assert.equal(existsSync(join(draft, 'ask.json')), false, 'taken: removed from disk');

    // A new ask while round 1 cuts is not cut alongside it, nor does it stop it: it is answered after.
    writeJson(join(draft, 'ask.json'), { round: 2, hooks: ['h3'] });
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.deepEqual(asked, [['h1', 'h2']]);
    assert.equal(readyNow().status, 'cutting');
    gate = Promise.resolve();
    open();
    const second = await waitFor(() => readyNow()?.round === 2 && readyNow().status === 'done' && readyNow());
    assert.deepEqual(asked, [['h1', 'h2'], ['h3']]);
    assert.deepEqual(second.drafts.map((item) => item.hook), ['h3']);

    // Round 2 asked again of the same plan: answered with what was cut, not cut again nor counted.
    rmSync(join(draft, 'ready.json'));
    writeJson(join(draft, 'ask.json'), { round: 2, hooks: ['h3'] });
    const repeated = await waitFor(() => readyNow());
    assert.deepEqual([repeated.round, repeated.status, repeated.rounds_left, asked.length], [2, 'done', 1, 2]);
  } finally {
    stop();
  }
  assert.equal(existsSync(join(draft, 'ask.json')), false);
  rmSync(draft, { recursive: true, force: true });
});

test('a round that failed is cut again when asked again, and an ask still being written is not thrown away', async () => {
  writeJson(creativeFile('plan.json'), planWithoutFootage());
  const draft = creativeFile('draft');
  const asked = [];
  const cut = async (hooks) => {
    asked.push(hooks);
    if (asked.length === 1) throw new Error('A draft of h1 is being cut. Wait.');
    if (asked.length === 2) throw new Error('ffmpeg hiccup');
    for (const hook of hooks) writeJson(join(draft, `${hook}.json`), { hook, seconds: 20, version_hash: `v-${hook}` });
  };
  const stop = studio.watchDrafts('default', { cut });
  const readyNow = () => (existsSync(join(draft, 'ready.json')) ? read(join(draft, 'ready.json')) : null);
  const answered = async (body) => {
    rmSync(join(draft, 'ready.json'), { force: true });
    writeJson(join(draft, 'ask.json'), body);
    return waitFor(() => readyNow()?.status === 'done' && readyNow());
  };
  try {
    assert.deepEqual((await answered({ round: 1, hooks: ['h1'] })).problems, ['A draft of h1 is being cut. Wait.']);
    // Asked again: cut again (review of I6: a failure was answered again from memory and nothing was cut).
    assert.deepEqual((await answered({ round: 1, hooks: ['h1'] })).problems, ['ffmpeg hiccup']);
    const third = await answered({ round: 1, hooks: ['h1'] });
    assert.deepEqual([third.problems, third.drafts.map((item) => item.hook), asked.length], [[], ['h1'], 3]);

    // Half an ask (the brain still writing it) stays on disk and is read once it is whole.
    rmSync(join(draft, 'ready.json'), { force: true });
    writeFileSync(join(draft, 'ask.json'), '{ "round": 2, "ho');
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(existsSync(join(draft, 'ask.json')), true, 'not taken while it does not read');
    assert.equal(readyNow(), null);
    writeFileSync(join(draft, 'ask.json'), '{ "round": 2, "hooks": ["h2"] }');
    const whole = await waitFor(() => readyNow()?.status === 'done' && readyNow());
    assert.deepEqual([whole.round, whole.drafts.map((item) => item.hook)], [2, ['h2']]);

    // One that never reads is answered as not an ask, a second after it was last written.
    rmSync(join(draft, 'ready.json'), { force: true });
    writeFileSync(join(draft, 'ask.json'), '{ broken');
    const broken = await waitFor(() => readyNow(), 5000);
    assert.equal(broken.round, null);
    assert.equal(existsSync(join(draft, 'ask.json')), false);
  } finally {
    stop();
  }
  rmSync(draft, { recursive: true, force: true });
});

test('a draft of an older plan is cut again with the versions asked for, and at the end of the run (notes I9 1)', async () => {
  writeJson(creativeFile('plan.json'), planWithoutFootage());
  const draft = creativeFile('draft');
  mkdirSync(draft, { recursive: true });
  const plan = studio.readPlan().plan;
  // h1's draft is of this plan, h3's of the one before it.
  const drafted = (hook, hash) => {
    writeJson(join(draft, `${hook}.json`), { hook, seconds: 20, version_hash: hash });
    writeFileSync(join(draft, `${hook}.mp4`), 'x');
  };
  drafted('h1', studio.versionHash(plan, 'h1'));
  drafted('h3', 'v-older-plan');
  assert.deepEqual(studio.staleDrafts(plan), ['h3']);

  const asked = [];
  const cut = async (hooks) => {
    asked.push(hooks);
    for (const hook of hooks) drafted(hook, studio.versionHash(plan, hook));
  };
  const stop = studio.watchDrafts('default', { cut });
  try {
    writeJson(join(draft, 'ask.json'), { round: 1, hooks: ['h4', 'h2'] });
    const done = await waitFor(() => existsSync(join(draft, 'ready.json')) && read(join(draft, 'ready.json')).status === 'done' && read(join(draft, 'ready.json')));
    // In the plan's order, the stale one with them, and said.
    assert.deepEqual(asked, [['h2', 'h3', 'h4']]);
    assert.deepEqual(done.also, ['h3']);
    assert.match(done.note, /^h3 was cut again too: its draft was of the plan before your last change\.$/);
    assert.deepEqual(done.drafts.map((item) => item.hook), ['h2', 'h3', 'h4']);
  } finally {
    stop();
  }
  assert.deepEqual(studio.staleDrafts(plan), []);

  // The end of a run: what the brain changed after its last draft is cut again, for free, and so is a version it never
  // drafted (h5, as one it added at the end would be); nothing when all are current. An ask cuts only stale ones.
  drafted('h2', 'v-older-plan');
  assert.deepEqual(studio.staleDrafts(plan), ['h2']);
  const after = [];
  const settle = async (hooks) => {
    after.push(hooks);
    for (const hook of hooks) drafted(hook, studio.versionHash(plan, hook));
  };
  assert.deepEqual(await studio.redraftStale('default', { cut: settle }), ['h2', 'h5']);
  assert.deepEqual(after, [['h2', 'h5']]);
  assert.deepEqual(await studio.redraftStale('default', { cut: settle }), []);
  assert.equal(after.length, 1);
  // A plan with no draft at all (the brain asked for none) is not cut at the end: nothing tells that drafts can be cut.
  rmSync(draft, { recursive: true, force: true });
  mkdirSync(draft, { recursive: true });
  assert.deepEqual(await studio.redraftStale('default', { cut: settle }), []);
  // Both runs that write a plan end that way.
  for (const id of ['plan-creatives', 'revise-creatives']) assert.equal(typeof tasks.TASKS[id].settle, 'function', id);
  rmSync(draft, { recursive: true, force: true });
});

// ------------------------------------------------------------- a whole run, with a stand-in for Claude Code

const fake = join(dir, 'fake-bin');
mkdirSync(fake, { recursive: true });
/**
 * A stand-in for the `claude` CLI: answers --version, --help and auth status like the real one, and for a run reads the
 * prompt, writes what `next.json` says to the plan, and prints the stream of a real run with its session. Every call is
 * logged to `calls.json`.
 */
writeFileSync(
  join(fake, 'claude'),
  `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const dir = ${JSON.stringify(fake)};
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('2.1.341 (Claude Code)'); process.exit(0); }
if (args[0] === '--help') { console.log('Usage: claude -p --output-format --verbose --permission-mode --strict-mcp-config --mcp-config --allowedTools --disallowedTools --tools --disable-slash-commands --resume --session-id'); process.exit(0); }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0); }
let prompt = '';
process.stdin.on('data', (chunk) => { prompt += chunk; });
process.stdin.on('end', () => {
  const next = JSON.parse(fs.readFileSync(path.join(dir, 'next.json'), 'utf8'));
  const log = path.join(dir, 'calls.json');
  const calls = fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')) : [];
  calls.push({ args, prompt, cwd: process.cwd() });
  fs.writeFileSync(log, JSON.stringify(calls));
  if (next.fail) { process.stderr.write('No conversation found with session ID.'); process.exit(1); }
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: next.session, model: 'fake', mcp_servers: [] }));
  if (next.plan) fs.writeFileSync(path.join(process.cwd(), 'creative', 'plan.json'), JSON.stringify(next.plan));
  if (next.crash) { process.stderr.write('Stopped half way.'); process.exit(1); }
  console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: next.reply }] } }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: next.reply, total_cost_usd: 0, num_turns: 3 }));
});
`
);
chmodSync(join(fake, 'claude'), 0o755);
process.env.PATH = `${fake}:${process.env.PATH ?? ''}`;

test('a plan starts the chat, a message resumes it, a change says what it adds to pay, and a lost session is let go', async () => {
  const runs = await import('../server/runs.mjs');
  const finished = async (run) => {
    await waitFor(() => !runs.activeRun(), 20_000);
    return runs.getRun(run.id).run;
  };
  const next = (value) => writeJson(join(fake, 'next.json'), value);
  const calls = () => read(join(fake, 'calls.json'));
  rmSync(creativeFile('plan.json'), { force: true });
  ownVideo();

  // The plan, on the owner's own video and in formats they picked: its session becomes the chat's, its finding the first message.
  next({ session: 'sess-plan-0001', plan: planWithoutFootage(), reply: 'Produced: a plan in 5 versions\nFinding: Five openings, each on its own picture.\nGap: no review from outside.' });
  let run = await finished(await runs.startRun({ task: 'plan-creatives', options: { ...CUT, formats: ['typed', 'card'] } }));
  assert.equal(run.status, 'succeeded', run.error ?? '');
  let call = calls().at(-1);
  assert.ok(!call.args.includes('--resume'));
  assert.ok(call.args.includes('--disallowedTools') && call.args[call.args.indexOf('--disallowedTools') + 1].split(',').includes('Bash'), 'the brain never gets a shell');
  // Writing the ad reads others' words (a competitor's ad): the run has no web and no Upload-Post to send them through.
  assert.equal(call.args[call.args.indexOf('--tools') + 1], 'Read,Write,Edit,Glob,Grep');
  assert.ok(call.args[call.args.indexOf('--disallowedTools') + 1].split(',').includes('WebFetch'));
  assert.ok(call.prompt.includes('The owner picked `typed`, `card`.'));
  assert.equal(call.cwd.replace(/^\/private/, ''), wsDir().replace(/^\/private/, ''));
  let state = chat.chatState();
  assert.deepEqual(state.messages.map((item) => item.text), ['Five openings, each on its own picture.']);
  assert.equal(chat.chatSession(), 'sess-plan-0001');

  // The owner writes: the same session is resumed, with their words quoted, and the plan changed in place.
  const changed = planWithoutFootage();
  changed.presenter = { ...changed.presenter, corner: true };
  next({ session: 'sess-plan-0001', plan: changed, reply: 'I kept you in the corner over every shot. That makes a clip of you for every line. Anything else?' });
  run = await finished(await runs.startRun({ task: 'revise-creatives', options: { message: { text: 'Keep me on screen the whole time.', hook: null, reaction: null } } }));
  assert.equal(run.status, 'succeeded', run.error ?? '');
  call = calls().at(-1);
  assert.deepEqual(call.args.slice(call.args.indexOf('--resume'), call.args.indexOf('--resume') + 2), ['--resume', 'sess-plan-0001']);
  assert.ok(call.prompt.includes('> Keep me on screen the whole time.'));
  assert.ok(call.prompt.includes('- You: Five openings, each on its own picture.'), 'the chat before it is in the prompt');
  assert.ok(!call.prompt.includes('Owner: Keep me on screen'), 'the message being answered is not repeated as chat');
  state = chat.chatState();
  assert.deepEqual(state.messages.map((item) => item.from), ['claude', 'owner', 'claude']);
  const reply = state.messages.at(-1);
  assert.equal(reply.text, 'I kept you in the corner over every shot. That makes a clip of you for every line.');
  assert.ok(reply.due_usd > 0, `a change that adds clips says what it adds: ${JSON.stringify(reply)}`);
  assert.equal(studio.readPlan().plan.presenter.corner, true);

  // A quick reaction is a message too. The session is gone on Claude's side: the run fails, the message is left
  // unanswered, and the next one starts a new session with the chat in its prompt.
  next({ fail: true });
  run = await finished(await runs.startRun({ task: 'revise-creatives', options: { message: chat.chatMessage({ reaction: { hook: 'h2', kind: 'like' } }) } }));
  assert.equal(run.status, 'failed');
  state = chat.chatState();
  assert.equal(state.messages.at(-1).text, 'I like h2. Keep what works in it.');
  assert.equal(state.messages.at(-1).answered, false);
  assert.equal(state.resumes, false);
  next({ session: 'sess-new-0002', plan: changed, reply: 'Nothing changed: h2 stays as it is.' });
  run = await finished(await runs.startRun({ task: 'revise-creatives', options: { message: { text: 'Then keep h2.', hook: 'h2', reaction: null } } }));
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.ok(!calls().at(-1).args.includes('--resume'));
  assert.equal(chat.chatSession(), 'sess-new-0002');
  assert.ok(!chat.chatState().messages.at(-1).due_usd, 'nothing new to pay, nothing said');

  // A reply that leaves the plan as it was is a failed run: the reviser always writes the plan again. The session it
  // ran in is kept: it remembers the message.
  next({ session: 'sess-new-0002', plan: null, reply: 'Done.' });
  run = await finished(await runs.startRun({ task: 'revise-creatives', options: { message: { text: 'Fine.', hook: null, reaction: null } } }));
  assert.equal(run.status, 'failed');
  assert.match(run.error, /did not write creative\/plan.json/);
  assert.equal(chat.chatSession(), 'sess-new-0002');

  // A change that stops half way leaves nothing of itself: the plan goes back to how it was.
  const before = readFileSync(creativeFile('plan.json'), 'utf8');
  next({ session: 'sess-new-0002', plan: { ...changed, hooks: changed.hooks.slice(0, 1) }, crash: true, reply: '' });
  run = await finished(await runs.startRun({ task: 'revise-creatives', options: { message: { text: 'Only h1.', hook: null, reaction: null } } }));
  assert.equal(run.status, 'failed');
  assert.equal(readFileSync(creativeFile('plan.json'), 'utf8'), before);

  // What is paid for is put back by code: the music model (`version`) and the takes always, the voice only when the
  // owner did not ask. The voice the owner asked for stays, and its price is said.
  const asked = JSON.parse(before);
  next({ session: 'sess-new-0002', plan: { ...asked, version: 1, takes: {}, voice: { ...asked.voice, name: 'Aria' } }, reply: 'Aria says every line now. That makes new voice takes for every line, a few cents.' });
  run = await finished(await runs.startRun({ task: 'revise-creatives', options: { message: { text: 'Use a woman\'s voice.', hook: null, reaction: null } } }));
  assert.equal(run.status, 'succeeded', run.error ?? '');
  const kept = read(creativeFile('plan.json'));
  assert.equal(kept.version, asked.version);
  assert.deepEqual(kept.takes, asked.takes);
  assert.equal(kept.voice.name, 'Aria');
  // Nothing was paid yet: Aria's takes replace Liam's, which were due anyway, so the change adds nothing to pay.
  assert.ok(!(chat.chatState().messages.at(-1).due_usd > 0));
});

test('a brain run ends only once what settles it is done, and a settle that fails never fails the run', async () => {
  const runs = await import('../server/runs.mjs');
  const task = tasks.TASKS['plan-creatives'];
  const settle = task.settle;
  let open;
  let started = false;
  task.settle = async () => {
    started = true;
    await new Promise((resolve) => (open = resolve));
    throw new Error('ffmpeg hiccup');
  };
  try {
    writeJson(join(fake, 'next.json'), { session: 'sess-plan-0009', plan: planWithoutFootage(), reply: 'Produced: a plan in 5 versions\nFinding: Five openings.' });
    const run = await runs.startRun({ task: 'plan-creatives', options: { ...CUT, formats: ['typed'] } });
    await waitFor(() => started, 20_000);
    assert.equal(runs.activeRun()?.id, run.id, 'still running while the drafts are cut');
    // The page polls the run's status: while the drafts are cut it is still running (its bar and stop button stay), and
    // on disk it says it settles, so a server closed now does not record the written plan as failed.
    assert.equal(runs.getRun(run.id).run.status, 'running');
    assert.equal(read(join(dir, 'runs', `${run.id}.json`)).settling, true);
    open();
    await waitFor(() => !runs.activeRun(), 20_000);
    const done = runs.getRun(run.id).run;
    assert.equal(done.status, 'succeeded', done.error ?? '');
    assert.equal(done.settling, undefined);
    assert.ok(runs.getRun(run.id).events.some((event) => event.kind === 'notice' && /Cutting the drafts of the plan as it is now/.test(event.text)));
    assert.match(done.summary, /could not be cut again/);

    // Stopped while it cuts them: the drafts' cut is stopped, the plan stays written, and the run says what was left.
    let aborted = false;
    started = false;
    task.settle = async (options, { signal }) => {
      started = true;
      await new Promise((resolve, reject) => signal.addEventListener('abort', () => {
        aborted = true;
        reject(signal.reason);
      }));
    };
    const second = await runs.startRun({ task: 'plan-creatives', options: { ...CUT, formats: ['typed'] } });
    await waitFor(() => started, 20_000);
    runs.cancelRun(second.id);
    await waitFor(() => !runs.activeRun(), 20_000);
    assert.ok(aborted);
    const stopped = runs.getRun(second.id).run;
    assert.equal(stopped.status, 'succeeded');
    assert.match(stopped.summary, /Stopped before every draft was cut again/);
  } finally {
    task.settle = settle;
  }
});

test('a run closed with the server while it settled is recorded as succeeded, never as failed', async () => {
  const runs = await import('../server/runs.mjs');
  const id = 'zz-settling-0001';
  writeJson(join(dir, 'runs', `${id}.json`), { id, task: 'plan-creatives', title: 'Plan', status: 'running', settling: true, started_at: '2026-12-10T10:00:00.000Z', summary: 'Produced: a plan.' });
  const run = runs.listRuns(100).find((one) => one.id === id);
  assert.equal(run.status, 'succeeded');
  assert.equal(run.error ?? null, null);
  assert.match(run.summary, /closed before it finished this run's last step/);
});

test('what a change adds to pay is priced piece by piece, never as the difference of two totals', () => {
  const plan = creative.normalizePlan(planWithoutFootage(), []).plan;
  // The clips are named as studio names them (pieceKeys), from the photo and the take.
  const costOf = (one, have, only) => creative.estimateCost(one, { have, only, lipsyncKeys: creative.pieceKeys(one, { has: () => false }).lipsyncKeys });
  const all = costOf(plan, new Set(), plan.hooks.map((hook) => hook.id));
  assert.ok(all.items.every((item) => typeof item.key === 'string' && item.key.length > 4), 'every piece is named');
  // Everything paid but h5: then h1 reworded and h5 turned off. The total due hardly moves; what is new is h1's pieces.
  const have = new Set(all.items.filter((item) => item.hook !== 'h5').map((item) => item.key));
  const before = costOf(plan, have, plan.hooks.map((hook) => hook.id)).items;
  assert.ok(before.length && before.every((item) => item.hook === 'h5'));
  const changed = creative.normalizePlan(creative.editPlan(planWithoutFootage(), { hook: { id: 'h1', say: 'Your best post, found in one question.' } }), []).plan;
  changed.hooks = changed.hooks.map((hook) => (hook.id === 'h5' ? { ...hook, off: true } : hook));
  const after = costOf(changed, have, changed.hooks.filter((hook) => !hook.off).map((hook) => hook.id)).items;
  const h1 = after.filter((item) => item.hook === 'h1').reduce((sum, item) => sum + item.usd, 0);
  assert.ok(h1 > 0);
  assert.equal(creative.addedCost(before, after), Math.round(h1 * 100) / 100);
  assert.equal(creative.addedCost(before, before), 0, 'what was already due is not said again');
});

test('a change keeps what it may not touch: version, takes, formats, the ad it follows, the model and own voice always; face, corner, close, voice and music without the owner', () => {
  const before = { version: 2, takes: { 'voice:h1': 1 }, formats: ['typed'], modelled_on: { ad_id: 'a1' }, presenter: { look: 'A man.', frame: 'waist', close: true }, voice: { name: 'Liam' }, music: { prompt: 'Lo-fi.' }, hooks: [{ id: 'h1', say: 'One.' }] };
  const next = { takes: {}, formats: ['card'], modelled_on: null, presenter: { look: 'A woman.', close: false }, voice: { name: 'Aria' }, music: { prompt: 'Rock.' }, hooks: [{ id: 'h1', say: 'Two.' }] };
  const judged = creative.keepPaid(next, before);
  assert.deepEqual([judged.version, judged.takes, judged.formats, judged.modelled_on], [2, { 'voice:h1': 1 }, ['typed'], { ad_id: 'a1' }]);
  assert.deepEqual([judged.presenter, judged.voice.name, judged.music], [{ look: 'A man.', frame: 'waist', close: true }, 'Liam', { prompt: 'Lo-fi.' }]);
  assert.equal(judged.hooks[0].say, 'Two.', 'the change itself stays');
  const asked = creative.keepPaid(next, before, { owner: true });
  assert.deepEqual([asked.version, asked.presenter.look, asked.voice.name, asked.music.prompt], [2, 'A woman.', 'Aria', 'Rock.']);
  // A field the plan before did not have is taken away again.
  assert.equal('version' in creative.keepPaid({ version: 2 }, { hooks: [] }), false);
  // A new model, the corner or the owner's voice turned on would make every clip or take already paid due again.
  const paid = { presenter: { clip: 'me.mp4', model: 'kling' }, voice: { name: 'Liam', own: true }, hooks: [] };
  const moved = { presenter: { clip: 'me.mp4', model: 'sync-3', corner: true }, voice: { name: 'Liam' }, hooks: [] };
  const quiet = creative.keepPaid(moved, paid);
  assert.deepEqual([quiet.presenter, quiet.voice], [{ clip: 'me.mp4', model: 'kling' }, { name: 'Liam', own: true }]);
  const told = creative.keepPaid(moved, paid, { owner: true });
  assert.deepEqual([told.presenter.model, told.presenter.corner, told.voice.own], ['kling', true, true], 'a message may ask for the corner, never another model');
});

test('a review first is a few of its words in a row, said whose they are', () => {
  const footage = [{ name: 'screen-recording.mp4', kind: 'video', seconds: 20, width: 1920, height: 1080, ready: true }];
  const raw = examplePlan();
  const proof = { kind: 'proof', quote: 'The API is super easy to setup and use, plug and play.', by: 'Truong Nguyen Quoc', source: 'G2 review, Mar 2026' };
  raw.beats = raw.beats.map((beat) => (beat.visual.kind === 'proof' ? { ...beat, visual: proof } : beat));
  const notesOf = (hook) => creative.normalizePlan({ ...raw, hooks: [hook] }, footage).notes.filter((note) => note.includes('A review first'));
  const card = { id: 'h1', format: 'review', style: 'card', say: 'Super easy to setup and use.', show: '"Super easy to setup"', kicker: 'Truong N., on G2' };
  assert.deepEqual(notesOf(card), []);
  assert.match(notesOf({ ...card, show: '"Easy to set up"' })[0], /not copied in a row from the review/);
  assert.match(notesOf({ ...card, kicker: 'A customer' })[0], /does not say whose words they are/);
  assert.match(notesOf({ ...card, kicker: undefined })[0], /does not say whose words they are/);
  raw.beats = raw.beats.filter((beat) => beat.visual.kind !== 'proof');
  assert.match(notesOf(card)[0], /no review on a shot of proof/);
});

test('a plan started from an ad of no pattern follows that ad, and its test is written by the planner', () => {
  const plan = { test: { pattern_id: null }, hooks: [{ id: 'h1', say: 'Which of your posts did best this month, in one question?' }], beats: [{ id: 'b1', say: 'Ask it.' }] };
  const ad = { id: 'x1', source_url: 'https://ads.example.com/x1', hook: { text: 'Which of your posts did best this month? Ask.' }, structure: [{ beat: 'hook', description: 'A question.' }] };
  const modelled = { ad_id: 'x1', source_url: 'https://ads.example.com/x1', keep: 'k', change: 'c', steps: [{ ours: ['opening'], note: null }], not_in_plan: [] };
  const free = creative.resolveModel(plan, modelled, { ads: [ad], patterns: { patterns: [{ id: 'p1', referenceAds: [] }] } });
  assert.deepEqual(free.warnings, []);
  assert.equal(free.model.ad_id, 'x1');
  // Its words are held to the six-word check like any ad followed.
  assert.match(free.problems[0], /repeats six words in a row from their ad x1/);
  const wrong = creative.resolveModel({ ...plan, test: { pattern_id: 'nope' } }, modelled, { ads: [ad], patterns: { patterns: [] } });
  assert.match(wrong.warnings[0], /is not a pattern in patterns.json/);
  writeJson(creativeFile('plan.json'), planWithoutFootage());
  const text = tasks.renderPrompt('plan-creatives', { inputs: ws.readInputs(), workspace: { ...ws.readWorkspace(), ads: [ad] }, options: { from: 'competitor', ad_id: 'x1' }, today: '2026-12-10' });
  assert.ok(text.includes('shows none of the patterns of the research'));
  assert.ok(!text.includes('Plan this test.'));
});

test('the reviser is taught the plan, its time and its prices, and told only of drafts of the plan as it is', () => {
  writeJson(creativeFile('plan.json'), planWithoutFootage());
  const prompt = () => tasks.renderPrompt('revise-creatives', { inputs: ws.readInputs(), workspace: ws.readWorkspace(), options: { message: { text: 'Shorter.', hook: null, reaction: null } }, today: '2026-12-10' });
  const text = prompt();
  for (const part of ['## What each field of the plan does', '### How an opening can look', '`ask` is what is typed', '### The camera of a recording shot', '`mark` is the figure', '### Words, and how many', '### A shot of proof', '### The close', 'You have 8 minutes in all', 'this plan films them with HeyGen Avatar 6 Turbo, about $0.05 a second']) {
    assert.ok(text.includes(part), `revise lacks ${part}`);
  }
  // The readable width the letters are worked out on is the drawing's.
  assert.ok(text.includes(`${creative.LOOK.text.right - creative.LOOK.text.left} px wide`));
  // It is told which pieces are on disk, so it says "reused" only of those (notes I6 8): here none is.
  const plan = studio.readPlan().plan;
  assert.ok(text.includes('Say a piece is kept or reused only when it is on this list'));
  assert.ok(text.includes(`- \`${plan.hooks[0].id}\` (“${plan.hooks[0].say}”): nothing on disk; still to pay:`));
  // A take made since is listed as on disk.
  const take = creative.pieceKeys(plan, { has: () => false, hasMusic: () => false }).jobs.find((job) => job.kind === 'voice' && job.id === plan.hooks[0].id);
  mkdirSync(join(studio.creativeDir(), 'assets'), { recursive: true });
  writeFileSync(join(studio.creativeDir(), 'assets', `voice-${take.key}.mp3`), 'x');
  writeJson(join(studio.creativeDir(), 'assets', `voice-${take.key}.json`), { seconds: 2, words: [] });
  assert.match(studio.paidText(), new RegExp(`\`${plan.hooks[0].id}\` \\(“[^”]+”\\): on disk: its voice take`));
  rmSync(join(studio.creativeDir(), 'assets', `voice-${take.key}.mp3`));
  rmSync(join(studio.creativeDir(), 'assets', `voice-${take.key}.json`));
  // A draft of another plan is not this one's.
  const draft = creativeFile('draft');
  mkdirSync(draft, { recursive: true });
  writeJson(join(draft, 'h2.json'), { hook: 'h2', version_hash: 'old-plan-hash' });
  writeJson(join(draft, 'h2.check.json'), { version_hash: 'old-plan-hash', findings: [{ level: 'fail', at: 1, what: 'Letters 20 px tall.' }] });
  assert.ok(!prompt().includes('Letters 20 px tall.'));
  const hash = studio.versionHash(studio.readPlan().plan, 'h2');
  writeJson(join(draft, 'h2.json'), { hook: 'h2', version_hash: hash });
  writeJson(join(draft, 'h2.check.json'), { version_hash: hash, findings: [{ level: 'fail', at: 1, what: 'Letters 20 px tall.' }] });
  assert.ok(prompt().includes('h2, its free draft (frames: creative/draft/h2-sheet.png'));
  rmSync(draft, { recursive: true, force: true });
});

test('a judge that leaves out its bottom line says nothing the page can show', () => {
  assert.equal(judge.normalizeJudge({ versions: [{ hook: 'h1', scores: { legibility: 5 }, problems: ['x'] }] }), null);
  const kept = judge.normalizeJudge({ versions: [{ hook: 'h1', scores: { legibility: 5, overall: 4 } }], for_the_planner: ['1', '2', '3', '4', '5', '6'] });
  assert.deepEqual(kept.versions[0].scores, { legibility: 5, overall: 4 });
  assert.equal(kept.for_the_planner.length, 5);
});

test('the formats the owner asked for are recorded by the server', async () => {
  writeJson(creativeFile('plan.json'), { ...planWithoutFootage(), formats: ['result', 'typed', 'compare', 'card', 'split'] });
  tasks.TASKS['plan-creatives'].after({ ...CUT, formats: ['surprise'] }, {});
  assert.deepEqual(read(creativeFile('plan.json')).formats, ['surprise']);
  writeJson(creativeFile('plan.json'), { ...planWithoutFootage(), formats: ['result', 'typed'] });
  tasks.TASKS['plan-creatives'].after(CUT, {});
  assert.equal('formats' in read(creativeFile('plan.json')), false);
});

test('a change that fails puts its scenes back with the plan, and one that stands lets the copy go', () => {
  const scene = join(studio.scenesDir(), 'proof-card');
  mkdirSync(scene, { recursive: true });
  writeFileSync(join(scene, 'index.html'), '<p>before</p>');
  const failed = studio.keepScenes();
  writeFileSync(join(scene, 'index.html'), '<p>edited</p>');
  writeFileSync(join(studio.scenesDir(), 'new.html'), 'x');
  studio.sceneSnapshot(failed, { restore: true });
  assert.equal(readFileSync(join(scene, 'index.html'), 'utf8'), '<p>before</p>');
  assert.equal(existsSync(join(studio.scenesDir(), 'new.html')), false);
  const stood = studio.keepScenes();
  writeFileSync(join(scene, 'index.html'), '<p>edited</p>');
  studio.sceneSnapshot(stood);
  assert.equal(readFileSync(join(scene, 'index.html'), 'utf8'), '<p>edited</p>');
  assert.equal(existsSync(stood), false);
  rmSync(studio.scenesDir(), { recursive: true, force: true });
});

test('a version not made yet, reworded, adds only the difference its new pieces make', () => {
  const before = [{ key: 'voice:h2:old', hook: 'h2', usd: 0.02 }, { key: 'clip:h2:old', hook: 'h2', usd: 0.25 }, { key: 'clip:h5', hook: 'h5', usd: 0.3 }];
  const after = [{ key: 'voice:h2:new', hook: 'h2', usd: 0.02 }, { key: 'clip:h2:new', hook: 'h2', usd: 0.27 }];
  // h2's new pieces replace its old ones (+0.02); h5 turned off pays nothing back to the others.
  assert.equal(creative.addedCost(before, after), 0.02);
  assert.equal(creative.addedCost([], after), 0.29);
  assert.equal(creative.addedCost(before, []), 0);
});

test('the ad a plan follows changes only when the owner asks for another one', () => {
  const before = { hooks: [], modelled_on: { ad_id: 'buffer-meta-01', source_url: 'https://example.com/a', steps: [] } };
  const next = { hooks: [], modelled_on: { ad_id: 'tiktok-top-03', source_url: 'https://example.com/b', steps: [{ ours: ['opening'] }] } };
  assert.equal(creative.keepPaid(next, before, { owner: true }).modelled_on.ad_id, 'buffer-meta-01', 'not by itself');
  assert.equal(creative.keepPaid(next, before, { owner: true, model: true }).modelled_on.ad_id, 'tiktok-top-03');
  // Asked for another ad, a change that drops it or names none keeps the one before.
  assert.equal(creative.keepPaid({ hooks: [] }, before, { owner: true, model: true }).modelled_on.ad_id, 'buffer-meta-01');
  assert.equal(creative.keepPaid({ hooks: [], modelled_on: { steps: [] } }, before, { owner: true, model: true }).modelled_on.ad_id, 'buffer-meta-01');
  for (const said of ['Follow the Zapier ad on TikTok instead.', 'Rebuild it on the structure of tiktok-top-03', 'Copy the steps of the Canva ad', 'sigue el anuncio de Zapier', 'copia la estructura del de Canva']) assert.equal(creative.asksModel(said), true, said);
  for (const said of ['Make it shorter', 'Another voice please', 'h2 opens too slowly', '']) assert.equal(creative.asksModel(said), false, said);
});

