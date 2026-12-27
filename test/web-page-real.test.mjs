// A person's whole way through the web version, on the page itself: from the sign-in to an ad that runs, and out again. The
// page is the real one over the least document (fixtures/web-page/page.mjs) and so are the gateway and the process of the
// person (fixtures/web-panel/drive.mjs); Upload-Post and fal are the made-up ones, and the agent is this test, which signs
// in at the door as Claude Code does and sends what an agent and its helper would.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, afterEach, before, describe, test } from 'node:test';
import { runInNewContext } from 'node:vm';

import { BROKEN, NOT_HERE, openPage } from './fixtures/web-page/page.mjs';
import { AD, BUSINESS, PATTERNS, drive, examplePlan, noFfmpeg, pathIn, pictures, sha } from './fixtures/web-panel/drive.mjs';

const SENTENCE = 'Do what OpenAdStudio is waiting for';

describe('the whole way, on the page', { skip: noFfmpeg() }, () => {
  const plan = examplePlan();
  const scene = plan.hooks[0].id;
  let it;
  let page;
  let made;
  let read;
  /** What the page asked for and was not given. */
  const refused = [];
  /** The agent's pass, once it has signed in. */
  let pass = null;

  before(async () => {
    it = await drive({ services: { filmSeconds: 1 } });
    made = pictures(join(it.scratch, 'made'), plan.hooks[0].seconds);
    page = await openPage({
      token: it.page.token,
      host: '127.0.0.1',
      hurry: 12,
      fresh: true,
      async serve(to, { method = 'GET', headers = {}, body } = {}) {
        const answer = await it.page.ask(method, to, { headers, body });
        const text = await answer.text();
        if (answer.status >= 400) refused.push(`${method} ${to}: ${answer.status} ${text.slice(0, 200)}`);
        return new Response(text, { status: answer.status });
      },
    });
    const [{ normalizePlan }, script, studio] = await Promise.all([import('../server/creative.mjs'), import('../server/script.mjs'), import('../server/studio.mjs')]);
    const planOf = (raw) => normalizePlan({ ...raw, kind: 'acted', version: 3 }, []).plan;
    read = {
      sketch: (raw) => script.sketchKey(planOf(raw).hooks[0]),
      take: (raw) => script.takeKey(planOf(raw), planOf(raw).hooks[0]),
      /** The fingerprint a cut has to be of, worked out from the files the helper is given. */
      hash(raw) {
        const before = process.env.OPENADSTUDIO_HOME;
        process.env.OPENADSTUDIO_HOME = it.folder;
        try {
          return studio.versionHash(planOf(raw), scene);
        } finally {
          process.env.OPENADSTUDIO_HOME = before;
        }
      },
    };
  });
  after(async () => {
    page?.close();
    await it?.close();
  });
  // Wherever a chapter leaves it: nothing it asked for was refused, and nothing it says is of the other version or of the server.
  afterEach(() => {
    assert.deepEqual(refused.splice(0), []);
    for (const word of [...NOT_HERE, ...BROKEN]) assert.doesNotMatch(page.words(), word);
    assert.equal(pathIn(page.words(), it), null);
  });

  const idle = () => !page.state.data?.active_run;
  const tells = () => page.all('.tell').length === 1 && page.words('.tell').includes(SENTENCE);
  const asked = async () => (await it.state()).requests.map(({ task, words }) => [task, words]);
  const raw = () => JSON.parse(readFileSync(join(it.ws, 'creative/plan.json'), 'utf8'));
  /** What the helper writes of a video it cut. */
  const record = (of, more = {}) => ({ hook: scene, say: 'x', show: 'x', seconds: plan.hooks[0].seconds - 1, bytes: made.cut.length, sha256: sha(made.cut), made_at: new Date().toISOString(), version_hash: read.hash(of), kind: 'acted', shots: [{ id: 'l1', kind: 'scene', who: 'client', say: 'Hello', start: 0, seconds: 3 }], pieces: [{ at: 0, from: 0, to: plan.hooks[0].seconds - 1 }], ...more });
  const send = async (ticket, files, more) => {
    const { body, text } = await it.send(ticket, files, more);
    assert.equal(body?.ok, true, text);
  };

  /** The agent signs in as Claude Code does: the page of the door in this same browser, a yes, and its pass. */
  async function signsIn() {
    const verifier = randomBytes(32).toString('base64url');
    const [client_id, redirect_uri, resource] = ['https://claude.ai/oauth/claude-code-client-metadata', 'http://localhost:47951/callback', `${it.url}/mcp`];
    const door = await (await it.page.ask('GET', `/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id, redirect_uri, state: 'xyz12345', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource, scope: 'openadstudio offline_access' })}`)).text();
    const hidden = Object.fromEntries([...door.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map(([, name, value]) => [name, value.replace(/&#(\d+);/g, (_all, code) => String.fromCharCode(code))]));
    const form = { 'content-type': 'application/x-www-form-urlencoded' };
    const said = await it.page.ask('POST', '/oauth/authorize', { headers: form, body: new URLSearchParams({ ...hidden, answer: 'yes' }).toString() });
    const code = new URL(said.headers.get('location')).searchParams.get('code');
    const tokens = await (await it.page.ask('POST', '/oauth/token', { headers: form, body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri, client_id, code_verifier: verifier, resource }).toString() })).json();
    pass = tokens.access_token;
  }
  /** One of the agent's tools, by its door. */
  async function tool(name, args = {}) {
    const answer = await fetch(`${it.url}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${pass}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
    if (!answer.ok) return { status: answer.status };
    return (await answer.json()).result.content.map((item) => item.text).join('\n');
  }
  /** Begins what waits, with the tool that the sentence makes the agent call. Answers its ticket. */
  const begins = async (what) => {
    const said = await tool('work', { what, asked: true });
    const ticket = /ticket ([0-9a-z]+-[0-9a-z]+)/.exec(said)?.[1];
    assert.ok(ticket, said);
    return ticket;
  };

  test('whoever is new is told how it works first, and goes on from there to connecting their agent', async () => {
    assert.match(page.words('main'), /^From your website to your first ad, in four steps/);
    assert.equal(page.find('Copy the three lines'), null);
    await page.press('Connect your agent');
  });

  test('the lines carry this address, and the ticks fill in when the agent signs in', async () => {
    assert.match(page.words('main'), /^First \| Connect your agent/);
    assert.deepEqual(page.all('.link-text code').map((one) => one.textContent), [`claude mcp add --transport http --scope user openadstudio-web ${it.url}/mcp`, `claude mcp add --scope user openadstudio-helper -e OPENADSTUDIO_URL=${it.url} -- npx -y @upload-post/openadstudio helper`, 'claude mcp login openadstudio-web']);
    await signsIn();
    await page.until(() => page.all('.is-done').length === 2, 'the ticks of the agent');
    assert.match(page.words('main'), /^Done \| Claude Code is connected/);
    assert.match(page.words('.rail-setup'), /^Connections/);
    await page.press('Go on');
    assert.match(page.words('.next-card'), /What do you sell\?/);
  });

  test('the business: asked here, taken back, asked again and done by the agent', async () => {
    const [field] = page.all('.next-card input');
    field.value = 'canoe.example';
    await field.fire('input');
    await page.press('Research my business');
    assert.ok(tells());
    assert.deepEqual(await asked(), [['research-business', null]]);
    await page.press('Take it back');
    assert.deepEqual(await asked(), []);
    assert.equal(page.all('.next-card input')[0].value, 'canoe.example');
    await page.press('Research my business');

    // What the sentence makes the agent read says what to do, and doing it takes the request away.
    assert.match(await tool('status'), /NEXT: .*work \{"what":"research_business","asked":true\}/);
    const ticket = await begins('research_business');
    assert.deepEqual(await asked(), []);
    await page.until(() => !idle(), 'the agent at work');
    assert.ok(page.find('Stop'));
    await it.helper(ticket, 'POST', '/helper/say', { text: 'Reading canoe.example.' });
    await page.until(() => page.words('main').includes('Reading canoe.example.'), 'what it says while it works');
    await send(ticket, { 'business.json': JSON.stringify(BUSINESS), 'business.md': '# Canoe\n' });
    await page.until(idle, 'the end of the research');
    assert.match(page.words('main'), /^Canoe \| canoe\.example \| .*Who are your competitors\?/);
  });

  test('the competitors and their ads', async () => {
    await page.press('Find competitors');
    let ticket = await begins('research_competitors');
    await send(ticket, { 'competitors.proposed.json': JSON.stringify({ competitors: [{ id: 'kayak', name: 'Kayak', url: 'https://kayak.example', type: 'direct', why: 'Answers the phone too.', advertises_on: ['tiktok'] }] }) });
    await page.go('competitors');
    await page.until(() => idle() && page.find('Study'), 'somebody to study');
    await page.press('Study');
    await page.press('Find winning ads');
    assert.deepEqual(await asked(), [['research-ads', null]]);
    ticket = await begins('find_ads');
    await send(ticket, { 'ads/kayak-01.json': JSON.stringify(AD), 'patterns.json': JSON.stringify(PATTERNS), 'patterns.md': '# Patterns\n' });
    await page.go('ads');
    await page.until(() => idle() && page.words('main').includes('I stopped answering the phone'), 'their ad');
  });

  test('the scenes with their free sketch, and fal only then', async () => {
    await page.go('create');
    assert.doesNotMatch(page.words(), /Connect fal/);
    await page.type('.create-wishes', 'A family dinner');
    await page.press('Write my ads');
    assert.deepEqual(await asked(), [['plan-creatives', 'A family dinner']]);
    const ticket = await begins('write_scenes');
    assert.equal((await it.helper(ticket, 'GET', '/helper/job')).body.job.options.wishes, 'A family dinner');
    const uploads = await it.upload(ticket, [
      { path: `creative/sketch/${read.sketch(plan)}.mp4`, data: made.sketch, type: 'video/mp4' },
      { path: `creative/draft/${scene}.mp4`, data: made.cut, type: 'video/mp4' },
      { path: `creative/draft/${scene}.jpg`, data: made.still, type: 'image/jpeg' },
    ]);
    await send(ticket, { 'creative/plan.json': JSON.stringify(plan), [`creative/draft/${scene}.json`]: JSON.stringify(record(plan, { draft: true, sketch: true })) }, { uploads, reply: 'One scene.' });
    await page.until(() => idle() && page.one('.vcard'), 'the scene');
    assert.match(page.words('.vcard'), /Free sketch/);
    // The picture of it is there for whoever is signed in.
    const picture = await it.page.get(page.one('.vcard img').attributes.src);
    assert.equal(sha(picture.body), sha(made.still));

    await page.press('Connect fal to film');
    const back = new URL((await it.page.go(page.gone[0], { as: 'ana' })).at);
    assert.equal(back.pathname, '/');
    await page.reload(null, { search: back.search });
    assert.equal(page.state.view, 'create', 'back where it was asked for');
    assert.match(page.words('.toast'), /fal is connected\./);
    assert.ok(page.find('Film 1 video'));
  });

  test('the agent asks to film, the yes is given at #yes, and the film waits for the agent', async () => {
    assert.match(await tool('film', { scenes: [scene] }), /#yes/);
    await page.until(() => page.one('.askbar'), 'the question');
    await page.press('See it large');
    assert.equal(location.hash, '#yes');
    assert.match(page.words('.yes-ask'), /Claude Code asks \| Film .*About ?\$2\.40 ?never more than \$3\.10/);
    assert.equal(sha((await it.page.get(page.one('.yes-videos img').attributes.src)).body), sha(made.still), 'with the sketch it is about');
    await page.press('Yes, spend up to');
    assert.match(page.words('.yes'), /Nothing waits for your yes/);
    await page.go('create');
    await page.until(() => !idle(), 'the filming');
    assert.match(page.words('.guide'), /is being filmed\..*Then I finish it on your computer\./);
    it.world.films();
    await page.until(() => idle() && tells(), 'the film');
    assert.match(page.words('.guide'), /is filmed\. \| I finish it on your computer, for free\. Tell me in Claude Code:/);
    assert.equal(page.find('Film'), null, 'nothing here would pay for it again');
    assert.equal(it.world.calls({ service: 'fal', what: 'submit_jobs' }).length, 1);
  });

  test('the video the agent finished, and its second opinion', async () => {
    const { ticket } = await it.begin({ task: 'finish-creatives' });
    const take = read.take(raw());
    const uploads = await it.upload(ticket, [
      { path: `creative/out/${scene}.mp4`, data: made.cut, type: 'video/mp4' },
      { path: `creative/out/${scene}.jpg`, data: made.still, type: 'image/jpeg' },
      { path: `creative/out/${scene}-cover.jpg`, data: made.cover, type: 'image/jpeg' },
    ]);
    await send(ticket, { [`creative/out/${scene}.json`]: JSON.stringify(record(raw(), { take })), [`creative/assets/take-${take}.json`]: JSON.stringify({ heard: [{ text: 'Hello', from: 0, to: 1 }] }) }, { uploads, reply: 'Cut.' });
    await page.until(() => idle() && page.words('.guide').includes('Your video is made.'), 'the video');
    await page.press('Get a second opinion · free');
    assert.deepEqual(await asked(), [['judge-creatives', null]]);
    const watching = await begins('second_opinion');
    const [{ version_hash }] = (await it.state()).creative.videos;
    const opinion = { verdict: 'It would stop me.', versions: [{ hook: scene, scores: { stop: 8, acting: 8, clear: 8, ending: 7 }, good: ['The face'], bad: ['The end is long.'], must_fix: [] }], best: scene, for_the_planner: [`${scene}, free: make the closing card shorter`], must_fix: [] };
    await send(watching, { 'creative/judge.json': JSON.stringify(opinion), 'creative/judge/index.json': JSON.stringify({ versions: [{ hook: scene, version_hash }] }) });
    await page.until(() => idle() && page.words('.guide').includes('7.8'), 'the opinion');
    assert.match(page.words('.guide'), /I would launch it\./);
  });

  test('the ads: made with the video this page shows, turned on with their amount, and read', async () => {
    await page.go('launch');
    await page.press('Set up the ads');
    await page.press('Yes, set it up');
    await page.until(() => idle() && page.find('Turn the ad'), 'the ads', 60_000);
    assert.equal((await it.state()).launch.launch.status, 'paused');
    await page.press('Turn the ad');
    await page.press('Yes, spend up to');
    await page.until(() => idle() && page.state.data.launch.launch.status === 'live', 'the ads on');
    it.world.pass(30);
    await page.go('improve');
    await page.press('Refresh');
    const [row] = page.all('.imp-row');
    assert.match(page.words('main'), /[1-9][\d,]* clicks/, 'the clicks are there to see');
    assert.ok(row);
  });

  test('the link of a question, opened by somebody who is signed out, is where they land once they are in', async () => {
    assert.equal((await it.page.api('POST', '/auth/sign-out', {})).status, 200);
    // What a browser does with the page that asks them to sign in, at <url>/#yes: it runs its script in that tab.
    const door = await it.page.ask('GET', '/');
    const [, script] = /<script src="(\/v-[0-9a-f]{12}\/cloud\/return\.js)"><\/script>/.exec(await door.text());
    assert.match(door.headers.get('content-security-policy'), /script-src 'self'/);
    page.kept.clear();
    runInNewContext(await (await it.page.ask('GET', script)).text(), { location: { hash: '#yes' }, sessionStorage: globalThis.sessionStorage });
    await it.page.signIn('ana');
    await page.reload('');
    // The page of before asked once more with the pass of the session that is over.
    refused.length = 0;
    assert.equal(page.state.view, 'yes');
    assert.match(page.words('.yes'), /Nothing waits for your yes/);
    assert.equal(page.kept.size, 0, 'once');
  });

  test('signed out in the middle, back in with what was typed, and out for good', async () => {
    await page.go('create');
    await page.type('.chat-input', 'Make the first line shorter');
    assert.equal((await it.page.api('POST', '/auth/sign-out', {})).status, 200);
    await page.press('Send');
    assert.match(refused.splice(0).join(), /^POST \/api\/runs: 401/);
    assert.equal(page.words('.blank'), 'OpenAdStudio | You are signed out | Sign in again to go on. What you typed is kept. | Sign in with Upload-Post');
    await page.press('Sign in with Upload-Post');
    assert.deepEqual(page.gone, ['/auth/upload-post']);
    await it.page.signIn('ana');
    await page.reload('');
    refused.length = 0;
    assert.equal(page.state.view, 'create');
    assert.equal(page.one('.chat-input').value, 'Make the first line shorter');

    await page.go('connections');
    await page.press('Disconnect');
    assert.match(page.words('main'), /Your agent \| Needed first/);
    assert.deepEqual(await tool('status'), { status: 401 });
    await page.press('Delete my account');
    assert.ok(existsSync(it.folder));
    await page.press('Yes, delete everything');
    assert.deepEqual(page.gone, ['/']);
    assert.equal(existsSync(it.folder), false);
  });
});
