// The page of the web version where OpenAdStudio draws and cuts the videos itself (docs/web.md, "The workshop"): any AI will
// do, each with its own steps, and nothing is done on anybody's computer. And their agent coming by itself, called when
// something happens or by a clock of its own ("The alarm clock").
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const HOME = mkdtempSync(join(tmpdir(), 'openadstudio-web-page-agents-'));
process.env.OPENADSTUDIO_HOME = HOME;
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY']) delete process.env[name];
globalThis.fetch = async (to) => {
  throw new Error(`Went out: ${to}`);
};

const { BROKEN, openPage } = await import('./fixtures/web-page/page.mjs');
const { AGENT, SCENES, URL_ONLINE, WORDS, agentRun, ago, at, called, ended, itself, runByAgent, standIn, waits, working } = await import('./fixtures/web-page/states.mjs');
const { PROGRAMS, programOf } = await import('../web/programs.js');
const { EVENT, STANDING } = await import('../server/wake.mjs');

const SENTENCE = 'Do what OpenAdStudio is waiting for';
let server = standIn(at('arrived'));
const page = await openPage({ serve: (...how) => server.serve(...how) });
const { core, state } = page;
after(() => {
  page.close();
  rmSync(HOME, { recursive: true, force: true });
});

const serve = (data) => (server = Object.assign(standIn(data), { token: server.token }));
async function open(step, view = 'home', ...changes) {
  serve(at(step, (data) => changes.forEach((change) => change(data))));
  page.kept.clear();
  await page.reload(view);
  assert.equal(state.view, core.viewOf(view));
}
const guide = () => page.words('.guide');
const lines = () => page.all('.link-text code').map((one) => one.textContent);
const asked = () => server.sent.map((one) => one.ask);
const CLAUDE = { ...AGENT, name: 'Claude' };

// ---------------------------------------------------------------- any AI

test('where OpenAdStudio draws the videos, who arrives says which AI they use, and has its steps', async () => {
  await open('arrived', 'home', itself);
  assert.match(page.words('.page'), /^First \| Which AI do you use\? \| It does the work, on the plan you already have\. There is nothing to install\./);
  assert.deepEqual(page.all('.ais button').map((one) => one.textContent), Object.values(PROGRAMS).map(({ name }) => name));
  assert.doesNotMatch(page.words('.page'), /helper|npx|ffmpeg|on the computer where/);
  // The one most people have is on screen, with the page where it is done and the address to paste there.
  assert.deepEqual(lines(), [`${URL_ONLINE}/mcp`]);
  assert.equal(page.one('.link-line a').attributes.href, 'https://claude.ai/customize/connectors');
  await page.press(`Copy: ${URL_ONLINE}/mcp`);
  assert.equal(page.copied, `${URL_ONLINE}/mcp`);
  assert.equal(page.find('Copy the two lines'), null);
  // The ones of a terminal have their lines, and say which computer they go on.
  await page.press('OpenClaw');
  assert.deepEqual(lines(), [`openclaw mcp set openadstudio-web '{"url":"${URL_ONLINE}/mcp","transport":"streamable-http","auth":"oauth"}'`, 'openclaw mcp login openadstudio-web']);
  assert.match(page.words('.link-phone'), /computer where you use OpenClaw/);
  assert.deepEqual(asked(), []);
});

test('every one of them has steps that lead to the address where the agents work, and nothing of another place', async () => {
  for (const [id, one] of Object.entries(PROGRAMS)) {
    const steps = one.steps(URL_ONLINE);
    const copied = steps.flatMap(({ copy = [] }) => copy);
    assert.ok(copied.some((line) => line.includes(`${URL_ONLINE}/mcp`)), `${id} says no address`);
    for (const line of copied) for (const [address] of line.matchAll(/https?:\/\/[^\s"',}]+/g)) assert.equal(address, `${URL_ONLINE}/mcp`, id);
    for (const { text, at: place } of [...steps, ...(one.alarm?.steps({ words: STANDING, url: URL_ONLINE, zone: 'Europe/Madrid' }) ?? [])]) {
      assert.ok(text.length > 4 && !text.includes('—'), `${id}: ${text}`);
      if (place) assert.match(place[1], /^https:\/\//);
    }
    // Who signs in as one of them is told apart from the rest.
    if (id !== 'other') assert.equal(programOf({ name: one.name }), id);
  }
  assert.equal(programOf({ name: 'Something else' }), null);
});

test('what is pasted in a terminal is one command there, whatever the words of the agent have in them', async () => {
  const { execFileSync } = await import('node:child_process');
  for (const id of ['openclaw', 'hermes']) {
    for (const { copy } of PROGRAMS[id].alarm.steps({ words: STANDING, url: URL_ONLINE, zone: 'Europe/Madrid' })) {
      const [line] = copy;
      const said = execFileSync('/bin/sh', ['-c', `printf '%s\\n' ${line.replace(/^\S+ /, '')}`], { encoding: 'utf8' }).split('\n');
      assert.ok(said.includes(STANDING) && said.includes('0 8 * * *') && said.includes('Europe/Madrid'), id);
    }
  }
});

test('one that is told in a chat is given the words whole, and ChatGPT the event to watch, with its own clock when it has none', () => {
  const told = (id) => PROGRAMS[id].alarm.steps({ words: STANDING, url: URL_ONLINE, zone: 'Europe/Madrid' }).flatMap(({ copy = [] }) => copy);
  for (const id of ['codex', 'gemini', 'grok', 'muse']) assert.deepEqual(told(id), [`Every day at 8:00, do this by yourself: ${STANDING}`], id);
  assert.deepEqual(told('chatgpt'), [`Watch the event ${EVENT.name} of OpenAdStudio, and each time it comes do this by yourself: ${STANDING} If you cannot watch events, do it every day at 8:00 instead.`]);
});

test('a key for one that cannot sign in: shown once, and it is no agent until somebody comes in with it', async () => {
  await open('arrived', 'home', itself);
  await page.press('Hermes');
  await page.press('Make one');
  assert.deepEqual(server.sent.at(-1), { ask: 'POST /oauth/agents', body: { name: 'Hermes' }, business: 'default' });
  assert.match(page.words('.lack'), /^Its key\. Copy it now: it is not shown again\..*\| oas_made-up-for-a-test/);
  await page.press('Copy', page.one('.lack'));
  assert.equal(page.copied, 'oas_made-up-for-a-test');
  // Nobody has used it: there is still no agent, and Connections says so with the way to take it back.
  assert.match(page.words('.rail'), /Connections ?No agent/);
  await page.go('connections');
  assert.match(page.words('.conns'), /Hermes \| Nobody has used its key yet \| Take it back/);
  // Once it comes in with it, it is there and the key is on the page no more.
  await page.go('home');
  server.state.cloud.agents[0].last = ago(0);
  await page.look();
  assert.match(page.words('.page'), /^Done \| Hermes is connected/);
  assert.doesNotMatch(page.words(), /oas_/);
});

test('one that was told and never came: what may be in the way is said for each kind of them', async () => {
  await open('arrived', 'home', itself);
  await page.press(`Copy: ${URL_ONLINE}/mcp`);
  state.forms.copied_at -= 3 * 60_000;
  core.render();
  assert.match(page.words('.lack'), /^Nothing yet\? Look at Claude: it may be waiting for you to sign in\./);
  await page.press('Claude Code');
  assert.match(page.words('.lack'), /already exists/);
});

// ---------------------------------------------------------------- finished by itself

test('a film is finished by OpenAdStudio: nobody is told to say anything, and one they stopped has its button', async () => {
  const filmed = (data) => {
    data.cloud.agents = [CLAUDE];
    data.creative.films[SCENES[0][0]].filmed = true;
  };
  await open('scenes', 'home', itself, filmed);
  assert.match(page.words('.page'), /“The quiet phone” is filmed \| The captions, the cards and the ending go on it now, for free\..*This page goes on by itself when it is done\./);
  assert.equal(page.all('.tell').length, 0);
  await open('scenes', 'home', itself, filmed, ended('finish-creatives', 'cancelled'));
  assert.match(page.words('.page'), /The captions, the cards and the ending are free\. \| Finish it/);
  await page.press('Finish it');
  assert.deepEqual(server.sent.at(-1).body.task, 'finish-creatives');
});

// ---------------------------------------------------------------- it comes by itself

const run = (data) => {
  data.cloud.agents = [CLAUDE];
  runByAgent()(data);
};

test('whoever runs the ads says that it only comes when it is told, and how to have it come by itself', async () => {
  await open('running', 'improve', itself, run);
  assert.match(guide(), /I only come when you tell me\. \| Have me come by myself…$/);
  await page.press('Have me come by myself…');
  assert.match(guide(), /Claude \| I can come by myself\. \| Each morning, and when something happens/);
  assert.deepEqual(lines(), [WORDS]);
  assert.equal(page.one('.link-line a').attributes.href, 'https://claude.ai/code/routines');
  // Nothing is called before there is an address, and what goes is what they pasted.
  assert.equal(page.find('Call it now').disabled, true);
  await page.type('input[data-key="al_url"]', 'https://api.anthropic.com/v1/claude_code/routines/trig_1/fire');
  await page.type('input[data-key="al_key"]', 'sk-made-up');
  await page.press('Call it now');
  assert.deepEqual(server.sent.at(-1), { ask: 'PUT /api/agency/alarm', body: { url: 'https://api.anthropic.com/v1/claude_code/routines/trig_1/fire', key: 'sk-made-up' }, business: 'default' });
  assert.match(guide(), /I come by myself\. The next time is on .*, or before if something happens\. \| Change it…$/);
  // The key is nowhere on the page any more, nor in what the tab keeps.
  assert.ok(![...page.kept.values()].join().includes('sk-made-up') && !state.forms.al_key);
});

test('an address that does not take the call says why, and what was typed is still there', async () => {
  await open('running', 'improve', itself, run);
  server.answers['PUT /api/agency/alarm'] = () => [400, { error: 'Claude says that the key is not good. Paste it again.' }];
  await page.press('Have me come by myself…');
  await page.type('input[data-key="al_url"]', 'https://api.anthropic.com/v1/claude_code/routines/trig_1/fire');
  await page.press('Call it now');
  assert.match(page.words(), /Claude says that the key is not good\. Paste it again\./);
  assert.equal(page.one('input[data-key="al_url"]').value, 'https://api.anthropic.com/v1/claude_code/routines/trig_1/fire');
  await page.press('Not now');
  assert.match(guide(), /I only come when you tell me\./);
});

test('one with a clock of its own is told to come in its own way, and the page then knows it', async () => {
  await open('running', 'improve', itself, run, (data) => (data.cloud.agents = [{ ...AGENT, name: 'OpenClaw' }]));
  await page.press('Have me come by myself…');
  assert.match(lines()[0], /^openclaw automations create "0 8 \* \* \*" /);
  assert.equal(page.all('.alarm-where').length, 0);
  await page.press('It is set');
  assert.deepEqual(server.sent.at(-1).body, { own: 'OpenClaw' });
  assert.match(guide(), /I come by myself each morning, from OpenClaw\. \| Change it…$/);
  await page.press('Change it…');
  await page.press('Stop it coming by itself');
  assert.equal(server.sent.at(-1).ask, 'DELETE /api/agency/alarm');
  assert.match(guide(), /I only come when you tell me\./);
});

test('one that has no clock says so, and another of the list can come in its place', async () => {
  await open('running', 'improve', itself, run, (data) => (data.cloud.agents = [{ ...AGENT, name: 'Gemini CLI' }]));
  await page.press('Have me come by myself…');
  assert.match(guide(), /Gemini CLI has no clock of its own/);
  assert.equal(page.find('Call it now'), null);
  assert.equal(page.find('It is set'), null);
  await page.press('With another AI…');
  // Only the ones that can.
  assert.deepEqual(page.all('.ais button').map((one) => one.textContent), Object.values(PROGRAMS).filter((one) => one.alarm).map(({ name }) => name));
  await page.press('Cursor');
  assert.match(page.words('.alarm-where'), /Webhook address \| Key/);
});

test('a call that failed, and one that nobody came for, are said where it can be put right', async () => {
  const bad = called({ next: null, last: { ok: false, problem: 'Claude says that the key is not good. Paste it again.', came: null } });
  await open('running', 'improve', itself, run, bad);
  assert.match(guide(), /I was called and could not come\. Claude says that the key is not good\. Paste it again\. \| Put it right…$/);
  await open('running', 'improve', itself, run, called({ last: { came: null, late: true } }));
  assert.match(guide(), /I was called on .* and did not come\. Look at it in Claude\. \| See how it is set…$/);
  // On Connections it is said of it, under the one that was here last.
  await page.go('connections');
  assert.match(page.words('.conns'), /Claude \| Last seen 3 min ago \| Disconnect \| It was called on .* and did not come\. Look at it in Claude\. \| See how it is set…/);
  await page.press('See how it is set…');
  assert.equal(page.all('.conns .alarm').length, 1);
});

test('what they ask for calls it: nobody has to say anything, unless it does not come', async () => {
  const ask = (data) => {
    data.cloud.agents = [CLAUDE];
    data.requests = [waits('revise-creatives', 'Make the end shorter')];
  };
  await open('scenes', 'home', itself, ask, called());
  assert.match(page.words('.page'), /Claude was called \| .*It takes a minute or two to come\. This page goes on by itself\./);
  assert.equal(page.all('.tell').length, 0);
  await page.press('Copy what to tell it');
  assert.equal(page.copied, SENTENCE);
  await page.go('create');
  assert.match(guide(), /I was called for it, and I am on my way\./);
  assert.equal(page.all('.tell').length, 0);
  await page.press('Take it back');
  assert.deepEqual(asked(), ['DELETE /api/requests/e1f2a3b4c5d6']);

  await open('scenes', 'home', itself, ask, called({ last: { came: null, late: true } }));
  assert.match(page.words('.page'), /Now tell Claude \| .*Do what OpenAdStudio is waiting for/);
  assert.match(page.words('.page'), /It was called and has not come\./);
  // One with a clock of its own comes in the morning: what they want now they say.
  await open('scenes', 'home', itself, ask, called({ to: { door: 'own', name: 'Claude', host: null, at: ago(9) } }));
  assert.match(page.words('.page'), /Now tell Claude/);
  assert.doesNotMatch(page.words('.page'), /has not come/);
});

test('who runs the ads and has never come: it was called, or they are told what to say', async () => {
  const never = (data) => Object.assign(data.agency, { last: null, visiting: null, visits: 0, did: [] });
  await open('running', 'improve', itself, run, never, called());
  assert.match(guide(), /I was called, and I am on my way\./);
  assert.equal(page.all('.tell').length, 0);
  await open('running', 'improve', itself, run, never);
  assert.match(guide(), /Tell me in Claude: \| “?Run my ads/);
  await page.go('home');
});

test('at work, none of it is in the way, and somebody they let in sees nothing of it', async () => {
  await open('running', 'improve', itself, run, called(), working(agentRun('review-results', { agent: 'Claude' })));
  assert.doesNotMatch(page.words(), /on my way/);
  await open('running', 'improve', itself, run, (data) => {
    data.alarm = null;
    data.cloud.guest = { of: 'bea@example.com', role: 'see' };
  });
  assert.doesNotMatch(page.words(), /by myself|by itself/);
});

test('no page of it says what it should not', async () => {
  for (const [step, view] of [['arrived', 'home'], ['arrived', 'connections'], ['scenes', 'create'], ['running', 'improve'], ['running', 'connections'], ['running', 'home']]) {
    for (const more of [[], [called()], [called({ last: { came: null, late: true } })]]) {
      await open(step, view, itself, ...(step === 'arrived' ? [] : [(data) => (data.cloud.agents = [CLAUDE])]), ...(step === 'running' ? [run] : []), ...more);
      for (const wrong of [...BROKEN, /your computer/i, /helper/i]) assert.doesNotMatch(page.words('.page'), wrong, `${view} at ${step}`);
      assert.deepEqual(server.wrong.filter((one) => one !== 'GET /auth/people'), []);
    }
  }
});
