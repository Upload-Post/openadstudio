// The page of the web version (docs/web.md) read as the person who uses it reads it, from the first visit to the ads that
// run: what each page says, what its buttons ask the server for, and what they leave to the person's own agent.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const HOME = mkdtempSync(join(tmpdir(), 'openadstudio-web-page-'));
process.env.OPENADSTUDIO_HOME = HOME;
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY']) delete process.env[name];
globalThis.fetch = async (to) => {
  throw new Error(`Went out: ${to}`);
};

const { openPage, wordsOf } = await import('./fixtures/web-page/page.mjs');
const { AGENT, HELPER, URL_ONLINE, agentRun, ago, at, ended, question, standIn, video, waits, working } = await import('./fixtures/web-page/states.mjs');
const { addHelper, addOpenAds } = await import('../server/mcp.mjs');

const SENTENCE = 'Do what OpenAdStudio is waiting for';
let server = standIn(at('arrived'));
const page = await openPage({ serve: (...how) => server.serve(...how) });
const { core, state } = page;
after(() => {
  page.close();
  rmSync(HOME, { recursive: true, force: true });
});

/** Another server in the place of the last one, which knows the page by the pass it has. */
const serve = (data) => (server = Object.assign(standIn(data), { token: server.token }));
/** Somebody who has got as far as `step` opens a page. */
async function open(step, view = 'home', change) {
  serve(at(step, change));
  page.kept.clear();
  await page.reload(view);
  assert.equal(state.view, core.viewOf(view));
}
const box = () => page.one('.guide') ?? page.one('.next-card');
/** The sentence to tell the agent is on the page once, large, with its button; and nothing there starts by itself. */
const tells = () => page.all('.tell').length === 1 && page.words('.tell').includes(SENTENCE) && Boolean(page.find('Copy', page.one('.tell')));
const asked = () => server.sent.map((one) => one.ask);
/** The steps the menu marks, as it says them. */
const menu = () => page.words('.rail');

// ---------------------------------------------------------------- 1. the way in

test('who has just arrived is asked one thing: which AI they use, and has its exact lines', async () => {
  await open('arrived');
  assert.match(page.words('.page'), /^First \| Which AI do you use\? \| It does the work on your computer, on the plan you already have\. Paste these lines in your terminal\./);
  assert.equal(document.title, 'Next: Which AI do you use? · OpenAdStudio');
  assert.deepEqual(page.all('.link-text code').map((one) => one.textContent), [
    'claude mcp add --transport http --scope user openadstudio-web https://openadstudio.example.com/mcp',
    'claude mcp add --scope user openadstudio-helper -e OPENADSTUDIO_URL=https://openadstudio.example.com -- npx -y @upload-post/openadstudio helper',
    'claude mcp login openadstudio-web',
  ]);
  // Each says what it is for, and none of them is ticked.
  assert.equal(page.all('.link-text p').length, 3);
  assert.equal(page.all('.is-done').length, 0);
  await page.press('Copy the three lines');
  assert.equal(page.copied.split('\n').length, 3);
  await page.press('Copy: claude mcp login openadstudio-web');
  assert.equal(page.copied, 'claude mcp login openadstudio-web');

  await page.press('Codex');
  // Codex does not wait for a program that is being downloaded, so that goes first.
  assert.deepEqual(page.all('.link-text code').map((one) => one.textContent), [
    'npx -y @upload-post/openadstudio --version',
    'codex mcp add openadstudio-helper --env OPENADSTUDIO_URL=https://openadstudio.example.com -- npx -y @upload-post/openadstudio helper',
    'codex mcp add openadstudio-web --url https://openadstudio.example.com/mcp',
  ]);
  assert.equal(page.all('.link-line').length, 2);
  await page.press('Copy the three lines');
  assert.equal(page.copied.split('\n').length, 3);
  await page.press('Copy: npx');
  assert.equal(page.copied, 'npx -y @upload-post/openadstudio --version\ncodex mcp add openadstudio-helper --env OPENADSTUDIO_URL=https://openadstudio.example.com -- npx -y @upload-post/openadstudio helper');
  // Nobody is asked for fal before there is something to film, and nothing here changed anything.
  assert.doesNotMatch(page.words(), /fal/);
  assert.match(menu(), /Connections ?No agent/);
  assert.deepEqual(asked(), []);
});

test('an agent that does not come after its lines were copied: the page says what the terminal may have answered, with the line for it', async () => {
  await open('arrived');
  assert.equal(page.all('.lack').length, 0, 'nothing is wrong before they have pasted anything');
  await page.press('Copy the three lines');
  await page.look();
  assert.equal(page.all('.lack').length, 0, 'nor while they paste');
  // The page draws itself again by then, as nothing else on it changes.
  state.forms.copied_at -= 3 * 60_000;
  core.render();
  assert.match(page.words('.lack'), /^Nothing yet\? Does your terminal say that openadstudio-web already exists\?.*paste them again\. \| claude mcp remove --scope user openadstudio-web/);
  await page.press('Copy', page.one('.lack'));
  assert.equal(page.copied, 'claude mcp remove --scope user openadstudio-web');
  // Codex takes the new one in place of the old, and signs in as it adds it: what fails there is the browser.
  await page.press('Codex');
  assert.match(page.words('.lack'), /^Nothing yet\? Did your browser not open.*\| codex mcp login openadstudio-web/);
  // They paste again: it waits again. And once it is there nothing is said.
  await page.press('Copy the three lines');
  assert.equal(page.all('.lack').length, 0);
  state.forms.copied_at -= 3 * 60_000;
  server.state.cloud.agents = [{ ...AGENT, name: 'Codex', last: ago(0) }];
  await page.look();
  assert.match(page.words('.page'), /^Done \| Codex is connected/);
  assert.equal(page.all('.lack').length, 0);
});

test('the lines carry the address, the same as the agent is told them', async () => {
  const url = 'http://127.0.0.1:47123';
  await open('arrived', 'home', (data) => (data.cloud.url = url));
  const { linesFor } = await import('../web/views/agent.js');
  const parts = (line) => line.replace(/ -e /, ' --env ').split(/\s+/).sort();
  for (const [kind, id] of [['claude', 'claude-code'], ['codex', 'codex']]) {
    for (const where of [url, URL_ONLINE]) {
      const mine = linesFor(kind, where).flatMap(({ lines }) => lines);
      const theirs = [addOpenAds(id, where), addHelper(id, where)].flatMap((text) => text.split('\n'));
      assert.deepEqual(mine.map(parts).sort(), theirs.map(parts).sort(), `${kind} at ${where}`);
    }
  }
  assert.ok(page.words().includes(`openadstudio-helper -e OPENADSTUDIO_URL=${url} -- npx -y @upload-post/openadstudio helper`));
});

test('the others that are on a computer have their steps too: where they work, and the helper that draws and brings the films', async () => {
  await open('arrived');
  const lines = () => page.all('.link-text code').map((one) => one.textContent);
  // The ones that live in a browser have no computer to draw and to cut on.
  assert.deepEqual(page.all('.ais button').map((one) => one.textContent), ['Claude Code', 'Codex', 'Gemini CLI', 'Muse Code', 'Cursor', 'OpenClaw', 'Hermes']);
  const door = `${URL_ONLINE}/mcp`;
  const helper = `{"command":"npx","args":["-y","@upload-post/openadstudio","helper"],"env":{"OPENADSTUDIO_URL":"${URL_ONLINE}"}}`;
  const all = {
    'Gemini CLI': [`gemini mcp add --transport http --scope user openadstudio-web ${door}`, `gemini mcp add --scope user -e OPENADSTUDIO_URL=${URL_ONLINE} openadstudio-helper npx -- -y @upload-post/openadstudio helper`, '/mcp auth openadstudio-web'],
    'Muse Code': [`{"schema_version":1,"mcp_servers":{"openadstudio-web":{"transport":"streamable_http","url":"${door}"},"openadstudio-helper":{"transport":"stdio",${helper.slice(1)}}}`, 'muse mcp login openadstudio-web'],
    Cursor: [`{"mcpServers":{"openadstudio-web":{"url":"${door}"},"openadstudio-helper":${helper}}}`],
    OpenClaw: [`openclaw mcp set openadstudio-web '{"url":"${door}","transport":"streamable-http","auth":"oauth"}'`, `openclaw mcp set openadstudio-helper '${helper}'`, 'openclaw mcp login openadstudio-web'],
    Hermes: [`hermes mcp add openadstudio-web --url ${door} --auth oauth`, `hermes mcp add openadstudio-helper --env OPENADSTUDIO_URL=${URL_ONLINE} --command npx --args -y @upload-post/openadstudio helper`, 'hermes mcp login openadstudio-web'],
  };
  for (const [name, own] of Object.entries(all)) {
    await page.press(name);
    assert.deepEqual(lines(), own, name);
    for (const line of own) if (line.startsWith('{')) JSON.parse(line);
    assert.match(page.words('.link-phone'), new RegExp(`computer where you use ${name}`));
    // Not all of them are for a terminal: each step has its own Copy, and there is none for all at once.
    assert.equal(page.find('Copy the three lines'), null);
    assert.doesNotMatch(page.words('.page'), /in your terminal/);
  }
  server.state.cloud.agents = [{ ...AGENT, name: 'Hermes', last: ago(0) }];
  await page.look();
  assert.match(page.words('.page'), /^Done \| Hermes is connected/);
  assert.equal(page.all('.link-line').length, page.all('.is-done').length);
});

test('the ticks fill in by themselves when the agent and its helper are heard of, and the page goes on when it is told to', async () => {
  await open('arrived');
  server.state.cloud.agents = [{ ...AGENT, last: ago(0) }];
  await page.look();
  assert.match(page.words('.page'), /^Done \| Claude Code is connected \| Start it again now, so that it sees OpenAdStudio\./);
  assert.deepEqual(page.all('.link-line').map((one) => one.classList.contains('is-done')), [true, false, true]);
  // An empty tick beside the others would look like something went wrong.
  assert.match(page.words('.link-lines'), /Its tick comes with its first piece of work\./);
  server.state.cloud.helper = HELPER;
  await page.look();
  assert.equal(page.all('.is-done').length, 3);
  await page.press('Go on');
  assert.match(page.words('.next-card'), /What do you sell\?.*Research my business/);
  assert.match(page.words('.home-done'), /Upload-Post.*ana@example\.com.*Claude Code.*connected/);
});

test('what the helper lacks on that computer is said with the command that puts it right, where it matters', async () => {
  const lack = (change) => (data) => Object.assign(data.cloud, { helper: { ...HELPER, ...change } });
  await open('scenes', 'connections', lack({ system: 'Windows', ffmpeg: null, whisper: false, chrome: false }));
  assert.match(page.words('.lack'), /Your computer has no ffmpeg\. Without it no video can be drawn or finished\. \| winget install --id Gyan\.FFmpeg --exact/);
  assert.match(page.words('.lack'), /Your computer has no Chrome.*winget install --id Google\.Chrome --exact/);
  assert.match(page.words('.lack'), /Or ask Claude Code to do it\./);
  // Where the next thing to do needs it, only what stops it is said.
  await open('filmed', 'create', lack({ ffmpeg: null, whisper: false, chrome: false }));
  assert.match(page.words('.guide'), /Your computer has no ffmpeg.*brew install ffmpeg-full/);
  assert.doesNotMatch(page.words('.guide'), /Chrome/);
  // One that hears no words does its work all the same.
  await open('filmed', 'create', lack({ whisper: false, chrome: false }));
  assert.equal(page.all('.guide .lack').length, 0);
  // An old one is said, with nothing to type: the agent does it.
  await open('filmed', 'create', (data) => Object.assign(data.cloud, { least_helper: '0.10.0', helper: { ...HELPER, version: '0.9.4' } }));
  assert.match(page.words('.guide .lack'), /What draws your videos there is an old version\..*Ask Claude Code to bring openadstudio-helper up to date\./);
  // Nothing is known yet: nothing is said.
  await open('filmed', 'create', (data) => (data.cloud.helper = null));
  assert.equal(page.all('.lack').length, 0);
});

test('each system has the commands that the helper tells the agent', async () => {
  const { lacks } = await import('../web/views/agent.js');
  const { commandsFor } = await import('../server/helper/doctor.mjs');
  const systems = [
    ['macOS', { platform: 'darwin', arch: 'arm64' }],
    ['macOS on Intel', { platform: 'darwin', arch: 'x64' }],
    ['Windows', { platform: 'win32', arch: 'x64' }],
    ['Linux', { platform: 'linux', arch: 'x64', exists: (file) => file === '/usr/bin/apt-get' }],
  ];
  /** The command in what the doctor says, or null when it says it in words. */
  const line = ({ do: said }) => /^`([^`]+)`/.exec(said)?.[1] ?? null;
  for (const [system, where] of systems) {
    const theirs = commandsFor(where);
    const none = lacks({ ...HELPER, system, ffmpeg: null, whisper: false, chrome: false });
    // The one of an Intel Mac is only the doctor's: it carries what its files are checked against.
    assert.deepEqual(none.map((item) => item.line), [system === 'macOS on Intel' ? null : line(theirs.ffmpeg), line(theirs.chrome)], system);
    // One that hears no words is said only where there is one that does.
    assert.deepEqual(lacks({ ...HELPER, system, whisper: false }).map((item) => item.line), line(theirs.listener) ? [line(theirs.listener)] : [], system);
  }
});

test('fal is asked for only when there is something to film', async () => {
  for (const step of ['agent', 'business', 'competitors', 'ads']) {
    await open(step);
    assert.doesNotMatch(page.words(), /\bfal\b/, step);
    await page.go('create');
    assert.doesNotMatch(page.words(), /Connect fal/, step);
  }
  await open('scenes', 'create');
  assert.match(page.words('.guide'), /Filming it costs \$2\.40, paid on your own fal account\. \| Connect fal to film/);
  await page.press('Connect fal to film');
  assert.deepEqual(page.gone, ['https://fal.example/authorize']);
  // Without a sketch there is nothing to film, and so nothing to pay with.
  await open('scenes', 'create', (data) => {
    data.creative.drafts = {};
    for (const film of Object.values(data.creative.films)) film.sketch = false;
  });
  assert.match(page.words('.guide'), /Your scenes have no sketch yet\..*Draw them · free/);
  assert.doesNotMatch(page.words(), /fal\b/);
});

// ---------------------------------------------------------------- 2. asked here, done by the agent

test('a button that asks for work leaves a request: the page says the sentence, what was asked and the way to take it back', async () => {
  await open('business');
  await page.press('Find competitors');
  assert.deepEqual(server.sent.map(({ ask, body }) => [ask, body]), [['POST /api/runs', { task: 'research-competitors' }]]);
  assert.ok(tells());
  assert.match(page.words('.next-card'), /^Your turn \| Now tell Claude Code \| .*It will look for your competitors\. \| Take it back/);
  assert.equal(document.title, 'Next: Now tell Claude Code · OpenAdStudio');
  await page.press('Copy', page.one('.tell'));
  assert.equal(page.copied, SENTENCE);
  // Another page says it in a line, with the same two things to do.
  await page.go('business');
  assert.match(page.words('.strip'), new RegExp(`Tell Claude Code: “${SENTENCE}”\\. .*Take it back .*Copy`.replace(/ \.\*/g, '.*')));
  await page.go('home');
  await page.press('Take it back');
  assert.equal(asked().at(-1), 'DELETE /api/requests/e1f2a3b4c5d6');
  assert.match(page.words('.next-card'), /Who are your competitors\?/);
});

test('the research is asked for without the browser of anybody', async () => {
  await open('competitors');
  await page.press('Find winning ads');
  assert.deepEqual(server.sent.at(-1).body, { task: 'research-ads' });
});

test('what is typed for the scenes goes with the request, and the page says it back', async () => {
  await open('ads', 'create');
  await page.type('.create-wishes', 'A family dinner');
  await page.press('Write my ads');
  assert.deepEqual(server.sent.at(-1).body, { task: 'plan-creatives', from: 'formats', wishes: 'A family dinner' });
  assert.ok(tells());
  assert.match(page.words('main'), /It will write your scenes and sketch them, with what you wrote: “A family dinner”/);
});

test('a change asked for in the chat waits there as it was written, and taking it back gives the words back', async () => {
  await open('fal', 'create');
  await page.type('.chat-input', 'Put them in a café');
  await page.press('Send');
  assert.deepEqual(server.sent.at(-1).body, { task: 'revise-creatives', message: 'Put them in a café' });
  assert.ok(tells());
  assert.match(page.words('.guide'), /I will make your change: “Put them in a café”/);
  // Nothing can be written over it, and no price is on the page while the scenes are about to change.
  assert.equal(page.one('.chat-input'), null);
  assert.equal(page.all('.vcard-tick').length, 0);
  assert.equal(page.find('Film'), null);
  await page.press('Take it back');
  assert.equal(page.one('.chat-input').value, 'Put them in a café');
  assert.ok(page.find('Film 1 video'));
});

test('what the second opinion asks for is not told as the words of the reader, nor put in their field', async () => {
  await open('judged', 'create');
  await page.press('Polish it · free');
  assert.deepEqual(server.sent.at(-1).body, { task: 'revise-creatives', message: 'quiet-phone, free: make the closing card shorter', opinion: true });
  assert.match(page.words('.guide'), /I will make the changes the second opinion asks for\./);
  await page.press('Take it back');
  assert.equal(page.one('.chat-input').value, '');
});

test('while the agent works its lines and Stop are there, and one that went quiet is said', async () => {
  await open('ads', 'home', working(agentRun('plan-creatives')));
  assert.match(document.title, /^Live: /);
  assert.ok(page.find('Stop'));
  assert.equal(page.all('.tell').length, 0);
  await page.press('Stop');
  assert.equal(asked().at(-1), 'POST /api/runs/run-1a2b3c/cancel');
  await open('fal', 'create', working(agentRun('revise-creatives', { started_at: ago(9) })));
  assert.match(page.words('.guide'), /I am changing it\..*Nothing heard for 9 min\. Look at Claude Code: it may be asking you something\./);
  // Filming is the server's own work: nobody is asked to look anywhere.
  await open('fal', 'create', (data) => {
    working(agentRun('make-creatives', { engine: 'openads', agent: undefined, started_at: ago(9) }))(data);
    data.creative.production = { status: 'running', hooks: ['quiet-phone'], approved_usd: 3.1, estimate_usd: 2.4, spent_usd: 0 };
  });
  assert.match(page.words('.guide'), /“The quiet phone” is being filmed\..*Then I edit it on your computer\./);
  assert.doesNotMatch(page.words(), /Nothing heard/);
});

test('with no agent connected a request has nobody to go to: the way to connect one comes first', async () => {
  await open('scenes', 'home', (data) => {
    data.cloud.agents = [];
    data.requests = [waits('plan-creatives')];
  });
  assert.match(page.words('.page'), /Which AI do you use\?/);
  // On Create too, once: there is nobody to say the sentence to, and what was asked can still be taken back.
  await page.go('create');
  assert.match(page.words('main'), /Connect your AI\. \| Connect it \| .*This waits for your agent\. \| I will write your scenes and sketch them\. \| Take it back/);
  assert.equal(page.all('.tell').length, 0);
  assert.equal(page.one('.chat-input'), null);
});

test('what was asked for a while ago does not hide an ad that wastes money', async () => {
  const wastes = (minutes) => (data) => {
    data.requests = [waits('review-results', null, minutes)];
    data.results.decision = { ...data.results.decision, best: null, off: ['quiet-phone'], saves: 40 };
  };
  await open('running', 'home', wastes(10));
  assert.ok(tells(), 'asked within the hour: it is as good as a run at work');
  await open('running', 'home', wastes(90));
  assert.match(page.words('.next-card'), /Turn off The quiet phone.*Saves about €40/);
});

// ---------------------------------------------------------------- 3. what is paid, here

test('filming is paid from this page with its amount, one scene at a time, and only of what is drawn and not filmed', async () => {
  await open('fal', 'create');
  assert.match(page.words('.guide'), /I would film “The quiet phone” first\..*never more than \$3\.10/);
  await page.press('Film 1 video · $2.40');
  assert.deepEqual(server.sent.at(-1).body, { task: 'make-creatives', cap_usd: 3.1, hooks: ['quiet-phone'] });
  // One that has no sketch cannot be ticked, and is not what the button is about.
  await open('fal', 'create', (data) => (data.creative.films['quiet-phone'].sketch = false));
  assert.match(page.words('.guide'), /“The garage”/);
  assert.equal(page.all('.vcard')[0].querySelector('.vcard-tick'), null);
});

test('a scene that is filmed waits for the agent: the sentence, and nothing that would pay for it again', async () => {
  await open('filmed', 'create');
  assert.match(page.words('.guide'), /“The quiet phone” is filmed\. \| I edit it on your computer, for free\. Tell me in Claude Code:/);
  assert.ok(tells());
  assert.match(page.words('.vcard'), /To edit/);
  assert.equal(page.find('Film', page.one('.guide')), null, 'another one is filmed only when it is ticked');
  assert.match(page.words('.film-what'), /^The others are free sketches/);
  await page.go('home');
  assert.match(page.words('.next-card'), /“The quiet phone” is filmed \| Claude Code edits it on your computer, for free\. Tell it:/);
  // The others are ticked by hand, with their price beside it.
  await page.go('create');
  const tick = page.all('.vcard-tick input')[0];
  tick.checked = true;
  await tick.fire('change');
  await page.press('Film 1 video');
  assert.deepEqual(server.sent.at(-1).body.hooks, ['garage']);
});

test('a film that is still at fal is waited for, and never offered to be paid for twice', async () => {
  const held = (data) => (data.creative.films['quiet-phone'].held = true);
  await open('fal', 'create', held);
  assert.match(page.words('.guide'), /fal still has “The quiet phone”\. \| The film comes here by itself, and you do not pay again\./);
  assert.match(page.words('.vcard'), /Still at fal/);
  assert.equal(page.find('Film', page.one('.guide')), null);
  await open('fal', 'create', (data) => {
    held(data);
    ended('make-creatives', 'failed', { error: 'The connection dropped.' })(data);
  });
  assert.doesNotMatch(page.words('.guide'), /failed|Try again/i);
  // Nor once it is here, whatever became of the run that asked for it: what is left is its finish.
  const came = (hooks) => (data) => {
    ended('make-creatives', 'failed', { error: 'OpenAdStudio was restarted while fal was filming.' })(data);
    data.creative.production = { status: 'cancelled', hooks, spent_usd: 2.4 };
  };
  for (const view of ['create', 'home']) {
    await open('filmed', view, came(['quiet-phone']));
    assert.doesNotMatch(page.words('main'), /failed|not finished|Try again/i);
    assert.match(page.words('main'), /“The quiet phone” is filmed/);
    assert.doesNotMatch(page.words('.rail'), /Failed/);
    await open('filmed', view, came(['quiet-phone', 'garage']));
    assert.match(page.words('.rail'), /Failed/);
    assert.match(page.words('main'), /OpenAdStudio was restarted while fal was filming\. \$2\.40 spent; what was filmed is kept\./, 'one of them never came');
  }
  // The page of the logs keeps the run as it ended, and offers no second try of what lost nothing.
  await open('filmed', 'activity', came(['quiet-phone']));
  assert.match(page.words('.run-detail'), /Failed/);
  assert.ok(page.find('Go to Create', page.one('.run-detail')));
  assert.equal(page.find('Try again', page.one('.run-detail')), null);
  await open('filmed', 'activity', came(['quiet-phone', 'garage']));
  assert.ok(page.find('Try again', page.one('.run-detail')));
  // One fal lost for good says so before it is paid for again.
  await open('fal', 'create', (data) => (data.creative.films['quiet-phone'].lost = true));
  assert.match(page.words('.guide'), /fal no longer has the film of “The quiet phone”, which you paid for\. Filming it again is paid again, never more than \$3\.10\./);
});

test('a finish that failed, or was stopped, says why and gives the sentence again', async () => {
  await open('filmed', 'create', ended('finish-creatives', 'failed', { error: 'Your agent stopped answering.' }));
  assert.match(page.words('main'), /^Step 4 of 6 \| Create the ad \| CClaude \| “The quiet phone” is filmed\. \| Your agent stopped answering\. What was filmed is kept\. ?\| See the log \|/, 'said once, in the box');
  assert.ok(tells());
  await open('filmed', 'create', ended('finish-creatives', 'cancelled'));
  assert.match(page.words('.guide'), /You stopped it\. What was filmed is kept\./);
  // One that only had sketches to draw has another name.
  await open('scenes', 'home', (data) => {
    for (const film of Object.values(data.creative.films)) film.sketch = false;
    ended('finish-creatives', 'failed', { error: 'Your agent stopped answering.' })(data);
  });
  assert.match(page.words('.next-card'), /The sketches were not drawn \| Your agent stopped answering\. Your scenes are kept\./);
  await page.go('create');
  assert.match(page.words('main'), /^Step 4 of 6 \| Create the ad \| CClaude \| Your scenes have no sketch yet\. \| Your agent stopped answering\. Your scenes are kept\..*Draw them · free/);
  assert.equal(page.all('.tell').length, 0);
});

test('a yes to put a video on TikTok goes with the very video this page shows', async () => {
  await open('made', 'launch');
  await page.press('Set up the ads');
  await page.press('Yes, set it up');
  const { body } = server.sent.at(-1);
  assert.equal(body.task, 'launch-ads');
  assert.deepEqual(body.seen, { 'quiet-phone': video('quiet-phone').sha256 });
  // Refused because another one came since: the reason is said, and the page shows what there is now.
  await open('made', 'launch');
  server.answers['POST /api/runs'] = () => [400, { error: 'The video of quiet-phone was made again since you opened this page. Look at it first.' }];
  await page.press('Set up the ads');
  await page.press('Yes, set it up');
  assert.match(page.words('.toast'), /Look at it first\./);
});

// ---------------------------------------------------------------- 4. what an agent asks for

test('a question of the agent is on top of every page, and large at #yes with what it is about', async () => {
  const asks = (data) => (data.asks = [question()]);
  await open('fal', 'create', asks);
  assert.match(page.words('.askbar'), /^Claude Code asks ?Film “The quiet phone”\?.*See it large \| Yes, spend up to \$4 \| No$/);
  assert.match(document.title, /^Your yes: Film “The quiet phone”\?/);
  await page.press('See it large');
  assert.equal(location.hash, '#yes');
  assert.equal(page.one('.askbar'), null, 'it is not asked twice on one page');
  assert.match(page.words('.yes-ask'), /Free sketch \| Claude Code asks \| Film “The quiet phone”\? \| \$4 ?at most \| It opens with “Your phone hasn’t rung once\.” \| About \$2\.40, on your own fal account\. \| Yes, spend up to \$4 \| No \| It waits until/);
  assert.equal(page.one('.yes-videos img').attributes.src, '/creative/draft/quiet-phone.jpg?v=1');
  await page.press('Yes, spend up to $4');
  assert.deepEqual(server.sent.at(-1), { ask: 'POST /api/asks/514d5d29fd6f', body: { approve: true, amount: 4, via: 'page' }, business: 'default' });
  assert.match(page.words('.yes'), /Nothing waits for your yes \| Go back to Claude Code\. If it stopped, tell it you have answered\. \| Go to Home/);
  // The address is the one the agent gives, opened as it is.
  await open('fal', 'yes', asks);
  await page.press('No');
  assert.deepEqual(server.sent.at(-1).body, { approve: false });
});

test('one asked a moment ago is there as soon as its page is opened, and not when the page looks again', async () => {
  await open('fal');
  serve(at('fal', (data) => (data.asks = [question()])));
  assert.equal(page.one('.askbar'), null, 'this page has not heard of it');
  await page.go('yes');
  assert.match(page.words('.yes-ask'), /Claude Code asks \| Film “The quiet phone”\?/);
});

test('a question about an ad shows the video it runs with, and one that spends nothing has no amount', async () => {
  await open('running', 'yes', (data) => (data.asks = [question({ what: 'turn_on', title: 'Turn on “The quiet phone”', line: 'It adds nothing to what is spent.', amount: 0, currency: null, yes: 'Yes, turn it on' })]));
  assert.match(page.one('.yes-videos img').attributes.src, /^\/(launch|creative)\/.*quiet-phone\.jpg/);
  assert.equal(page.one('.yes-amount'), null);
  // One about something that is not there any more is still asked, with nothing to play.
  await open('fal', 'yes', (data) => (data.asks = [question({ hooks: ['gone'] })]));
  assert.equal(page.one('.yes-videos'), null);
  assert.ok(page.find('Yes, spend up to $4'));
});

// ---------------------------------------------------------------- 5. what is not in the web version

test('the second opinion is asked for by a button, with nothing done behind anybody’s back', async () => {
  await open('made', 'create');
  assert.deepEqual(asked(), [], 'the page asked for nothing by itself');
  await page.press('Get a second opinion · free');
  assert.deepEqual(server.sent.at(-1).body, { task: 'judge-creatives' });
});

test('the brand is read with the business and not from here, and no presenter, casting or recording is offered', async () => {
  await open('fal', 'business', (data) => (data.brand = { colors: [{ hex: '#1144aa', from: 'site' }], fonts: [], logo: null, chosen: null }));
  assert.equal(page.find('Read again'), null);
  await page.go('casting');
  assert.equal(core.isHome(), true, 'there is no such page');
  await page.go('create');
  assert.doesNotMatch(page.words('main'), /presenter|recording|voice|music/i);
});

// ---------------------------------------------------------------- 6. signed out, and another sign-in

test('Upload-Post is connected again there, though this browser is signed in: without saying so it would come straight back', async () => {
  await open('fal', 'connections', (data) => Object.assign(data.connections, { upload_post: { connected: false, expired: true } }));
  await page.press('Sign in to Upload-Post again');
  assert.deepEqual(page.gone, ['/auth/upload-post?again=1']);
});

test('signed out in the middle the page says so, and what was typed is there after signing in again', async () => {
  await open('fal', 'create');
  await page.type('.chat-input', 'Shorter, please');
  server.out = true;
  await page.press('Send');
  assert.equal(page.words(), 'OpenAdStudio | You are signed out | Sign in again to go on. What you typed is kept. | Sign in with Upload-Post');
  await page.press('Sign in with Upload-Post');
  assert.deepEqual(page.gone, ['/auth/upload-post']);
  server.out = false;
  await page.reload('');
  assert.equal(state.view, 'create');
  assert.equal(page.one('.chat-input').value, 'Shorter, please');
  // Once: another load starts clean.
  await page.reload('');
  assert.equal(state.forms.chat ?? '', '');
});

test('nothing secret nor any yes half given is kept, and nothing is given to somebody else', async () => {
  await open('ready', 'launch');
  await page.press('Turn the ads on');
  Object.assign(state.forms, { up_key: 'never', chat: 'Mine' });
  core.keepTyped();
  const kept = [...page.kept.values()].join('\n');
  assert.doesNotMatch(kept, /never|launch_confirm/);
  assert.match(kept, /Mine/);
  serve(at('ready', (data) => (data.cloud.email = 'eva@example.com')));
  await page.reload('create');
  assert.equal(state.forms.chat ?? '', '');
  // That they went on from how it works says nothing of anybody.
  assert.deepEqual([...page.kept.keys()], ['openads-how']);
});

test('signing in again in another tab does not stop this one: it takes the new pass and goes on', async () => {
  await open('fal', 'create');
  await page.type('.chat-input', 'Shorter, please');
  server.token = 'another-pass';
  await page.press('Send');
  assert.equal(server.state.requests.length, 1);
  assert.ok(tells());
  // Somebody else signed in there: this page starts again as theirs, and nothing of it is sent.
  server.token = 'a-third-pass';
  server.state.cloud.email = 'eva@example.com';
  server.sent.length = 0;
  await page.press('Take it back');
  assert.deepEqual(page.gone, ['reload']);
  assert.equal(server.state.requests.length, 1);
  // It kept the pass it had.
  server.token = 'another-pass';
});

test('a server that is not ready, or was asked too much, says so in its own words', async () => {
  for (const status of [429, 503]) {
    serve(at('fal')).serve = async () => new Response(JSON.stringify({ error: 'OpenAdStudio is starting. Wait a moment.' }), { status });
    await page.reload('home');
    assert.equal(page.words(), 'OpenAdStudio | OpenAdStudio is not ready yet | OpenAdStudio is starting. Wait a moment. | Try again');
  }
});

test('the account: who is signed in and out of it, the agents and their way out, and deleting everything only after a yes', async () => {
  await open('running', 'connections');
  assert.match(menu(), /ana@example\.com.*Sign out/);
  assert.match(page.words('main'), /Upload-Post.*ana@example\.com.*Claude Code.*Last seen 3 min ago.*Disconnect.*Your computer.*macOS.*ffmpeg 9\.1.*fal.*Connect another agent/);
  assert.doesNotMatch(page.words('main'), /API key|engine/i);
  await page.press('Delete my account');
  assert.match(page.words('.ask'), /Delete your account\?.*deleted for good.*Your ads on TikTok go on, and spend, until you turn them off\./);
  assert.deepEqual(asked(), []);
  await page.press('Yes, delete everything');
  assert.deepEqual([asked(), page.gone], [['DELETE /auth/account'], ['/']]);

  await open('fal', 'connections');
  await page.press('Disconnect');
  assert.deepEqual(asked(), ['DELETE /oauth/agents/a1']);
  assert.match(page.words('main'), /Your AI \| Needed first/);
  await page.press('Sign out');
  assert.deepEqual([asked().at(-1), page.gone], ['POST /auth/sign-out', ['/']]);
});

test('out of every browser at once: it is asked first, and says what goes and what stays', async () => {
  await open('fal', 'connections');
  await page.press('Sign out everywhere');
  assert.match(page.words('.ask'), /Sign out everywhere\?.*Every browser.*this one too.*your agents are disconnected.*The ads stay as they are/);
  assert.deepEqual(asked(), []);
  await page.press('Not now');
  assert.equal(page.one('.ask'), null);
  await page.press('Sign out everywhere');
  await page.press('Yes, sign out everywhere');
  assert.deepEqual([asked(), page.gone], [['POST /auth/sign-out-everywhere'], ['/']]);
});

// ---------------------------------------------------------------- 7. the panel of one's own computer

test('without what only the web version says the page is the one of one’s own computer', async () => {
  const { cloud: _cloud, requests: _requests, ...local } = at('made', (data) => {
    data.connections.engine = 'claude';
    data.connections.engines = [{ id: 'claude', name: 'Claude Code', installed: true, connected: true, logged_in: true }];
    data.creative.tools = { ok: true };
    data.judge.asked = true;
  });
  serve(local);
  await page.reload('yes');
  assert.equal(core.isHome(), true, 'the page of the yes is not there');
  assert.equal(page.root.querySelector('.shell').className, 'shell');
  assert.doesNotMatch(menu(), /Sign out/);
  await page.go('launch');
  await page.press('Set up the ads');
  await page.press('Yes, set it up');
  assert.deepEqual(Object.keys(server.sent.at(-1).body).sort(), ['launch', 'task']);
  assert.deepEqual(core.toFinish(), []);
  assert.deepEqual(core.comingFilms(), []);
  assert.equal(core.isDrawn('garage'), true);
});
