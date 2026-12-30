// A whole piece of work with everything in its place: the tools an agent has on the web (server/mcp.mjs), the process of
// one person behind the gateway, and the helper started as Claude Code starts it, with the real ffmpeg. Made up are only
// what the agent thinks and the services at the end of it all.
//
// The agent here knows nothing but what it is told: it does what NEXT of `status` says, with that very call, and takes
// each ticket and each question from the words of the answer. Run with the files on the disk and in a bucket.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { speakTo } from '../web-helper/stand-in.mjs';
import { lacking } from '../web-whole/programs.mjs';
import { AD, PATTERNS, ROOT, drive, pathIn, sha } from './drive.mjs';

const SITE = 'https://slotly.example';
const BUSINESS = { name: 'Slotly', one_liner: 'A booking page for barbers.', product: 'A page where people book by themselves.', audience: 'Barbers who work alone.', offer: 'Free to start.', benefits: ['The phone stops ringing.'], features: [], proof: [], language: 'English' };
const RIVAL = { name: 'Kayak', url: 'https://kayak.example', type: 'direct', why: 'It runs ads.', positioning: 'Answers for you.', pricing: null, tiktok_handle: '@kayak', instagram_handle: null, facebook_page_url: null, runs_ads: 'yes', runs_ads_evidence: 'Seen.', source_url: 'https://kayak.example' };

export const together = ({ r2 = false } = {}) => describe(`an agent and its helper, with the files ${r2 ? 'in a bucket' : 'on the disk'}`, { skip: lacking() }, () => {
  let it;
  let box;
  let helper;
  let child;
  let printed = '';
  /** The folder the agent is open in, and the one of the business inside it. */
  let folder;
  let here;
  let plan;
  let ffmpeg;
  let cutByHand;
  /** Everything the tools of both ever said. */
  const heard = [];

  before(async () => {
    it = await drive({ r2, services: { filmSeconds: 1 } });
    const { answerOf, toolbox } = await import('../../../server/mcp.mjs');
    const { cutByHand: byHand, planOf, scene } = await import('../web-helper/business.mjs');
    ({ ffmpeg } = await import('../../../server/media.mjs'));
    cutByHand = byHand;
    plan = planOf({ ...scene('quiet-phone'), follows: AD.id });
    // As the door asks (server/cloud/mcp-http.mjs), with a question that is not waited for long.
    const ask = async (method, path, body, { signal, headers } = {}) => answerOf(await it.gate.people.callPerson(it.id, method, path, body, { signal, headers: { ...headers, 'x-openads-by': 'agent', 'x-openads-agent': 'Claude Code' } }));
    box = toolbox({ ask, web: { url: it.url }, client: { name: 'Claude Code', kind: 'claude-code' }, memory: {}, waitMs: 8000 });

    folder = join(it.scratch, 'my ads');
    here = join(folder, 'openadstudio', 'workspaces', 'default');
    const home = join(it.scratch, 'agent');
    for (const one of [folder, home]) mkdirSync(one);
    child = spawn(process.execPath, [join(ROOT, 'bin', 'openadstudio.mjs'), 'helper'], { cwd: folder, stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TMPDIR: it.scratch, NODE_TEST_CONTEXT: 'child', OPENADSTUDIO_BRAND: 'off', OPENADSTUDIO_CARDS: 'plain', OPENADSTUDIO_URL: it.url } });
    child.stderr.on('data', (chunk) => (printed += chunk));
    helper = speakTo(child);
    await helper.initialize({ name: 'claude-code', title: 'Claude Code', version: '2' });
  });
  after(async () => {
    if (child?.exitCode === null) await helper.close();
    await it?.close();
  });

  /** A tool of OpenAdStudio, and one of the helper. Both answer their words. */
  const tell = async (name, args = {}) => {
    const { content, isError } = await box.use(name, args);
    heard.push(content[0].text);
    assert.equal(Boolean(isError), false, `${name}: ${content[0].text}`);
    return content[0].text;
  };
  const make = async (name, args) => {
    const { text, failed } = await helper.call(name, args);
    heard.push(text);
    return { text, failed };
  };
  /** What comes next, as whoever reads `status` has it: the words, and the call. */
  async function next() {
    const said = await tell('status');
    const [, say, name, args = '{}'] = /^NEXT: (.*)\. Call: ([a-z_]+)(?: (\{.*\}))?$/m.exec(said) ?? assert.fail(said);
    return { say, name, args: JSON.parse(args) };
  }
  /** Takes up the work NEXT names, which has to be `what`, and begins it in the helper. */
  async function take(what) {
    const { name, args } = await next();
    assert.deepEqual([name, args.what], ['work', what]);
    const said = await tell(name, args);
    const { ticket } = JSON.parse(/\{"ticket":"[^"]+"\}/.exec(said)[0]);
    const begun = await make('begin', { ticket });
    assert.equal(begun.failed, false, begun.text);
    return { ticket, said: begun.text };
  }
  /** What the page plays, from wherever it is sent. */
  const played = async (path) => sha(Buffer.from(await (await it.page.go(path)).arrayBuffer()));
  const write = (path, value) => {
    const file = join(here, ...path.split('/'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  };
  async function hand(ticket, reply) {
    const sent = await make('send', { ticket, reply });
    assert.equal(sent.failed, false, sent.text);
    assert.match(sent.text, /^Done: “.+” is on their dashboard\.\n\nTell them/, 'said once');
    return sent.text;
  }
  /** Waits for what OpenAdStudio does by itself, as its words say, until it ends. */
  async function through(said) {
    for (let run = /Call: wait (\{"run":"[^"]+"\})/.exec(said); run; ) {
      said = await tell('wait', JSON.parse(run[1]));
      if (!/Call wait again\.$/.test(said)) run = null;
    }
    return said;
  }
  /** Asks for what NEXT names, which needs a yes; the person gives it on the page; and the agent hears of it. */
  async function approved(name) {
    const step = await next();
    assert.equal(step.name, name, JSON.stringify(step));
    const asked = await tell(name, step.args);
    const question = /Then call wait with (\{"question":"[0-9a-f]+"\})/.exec(asked) ?? assert.fail(asked);
    assert.match(asked, /^Not done yet: it needs their yes\. Ask them to open http:\/\/127\.0\.0\.1:\d+\/#yes\./);
    const [shown] = (await it.state()).asks;
    const yes = await it.page.api('POST', `/api/asks/${shown.id}`, { approve: true, amount: shown.amount });
    assert.equal(yes.body?.done, true, yes.text);
    const said = await tell('wait', JSON.parse(question[1]));
    assert.match(said, /^They said yes\./);
    return { shown, said: await through(said) };
  }

  test('the business and the ads, from nothing but its address', async () => {
    const { name, args } = await next();
    assert.deepEqual([name, args.action], ['business', 'add']);
    assert.match(await tell('business', { action: 'add', site: SITE, market: 'United States', language: 'English' }), /Call: work \{"what":"research_business"\}$/);

    const business = await take('research_business');
    assert.match(readFileSync(join(here, 'brief.md'), 'utf8'), /slotly\.example/);
    write('business.json', BUSINESS);
    write('business.md', '# Slotly\n');
    await hand(business.ticket, 'I read their site.');

    const rivals = await take('research_competitors');
    write('competitors.proposed.json', { version: 1, competitors: [RIVAL], gaps: [] });
    await hand(rivals.ticket, 'One competitor.');
    const study = await next();
    assert.deepEqual([study.name, study.args.action], ['competitor', 'study']);
    await tell('competitor', study.args);

    const ads = await take('find_ads');
    write('ads/kayak-01.json', { ...AD, competitor_id: study.args.id });
    write('patterns.json', PATTERNS);
    write('patterns.md', '# Patterns\n');
    await hand(ads.ticket, 'One ad to follow.');
    const { workspace } = await it.state();
    assert.deepEqual([workspace.business.name, workspace.competitors[0].name, workspace.ads.length, workspace.patterns.patterns.length], ['Slotly', 'Kayak', 1, 1]);
  });

  test('a scene: a mistake found here, a drawing, a free draft, and all of it on their page', async () => {
    const { ticket, said } = await take('write_scenes');
    assert.match(said, /creative\/plan\.json/);
    const wrong = structuredClone(plan);
    delete wrong.hooks[0].stage;
    write('creative/plan.json', wrong);
    assert.doesNotMatch((await make('check', { ticket })).text, /Nothing is wrong/);
    write('creative/plan.json', plan);
    const checked = await make('check', { ticket });
    assert.equal(checked.failed, false, checked.text);
    assert.doesNotMatch(checked.text, /FAIL/);
    // What it costs is the server's word, by what fal asks today.
    const drafted = await make('draft', { ticket });
    assert.match(drafted.text, /1 draft is cut\. Nothing was paid\./);
    await hand(ticket, 'One scene for you.');

    const { creative } = await it.state();
    assert.deepEqual(creative.plan.hooks.map((hook) => hook.id), ['quiet-phone']);
    assert.deepEqual([creative.films['quiet-phone'].sketch, creative.drafts['quiet-phone'].current], [true, true]);
    assert.equal(await played('/creative/draft/quiet-phone.mp4'), sha(readFileSync(join(here, 'creative', 'draft', 'quiet-phone.mp4'))), 'the very draft');
  });

  test('it is filmed once they say yes, and cut on this computer', async () => {
    assert.deepEqual((await next()).args, { page: 'connections' });
    await it.page.connectFal('ana');
    const { shown } = await approved('film');
    assert.deepEqual([shown.what, shown.hooks, shown.currency], ['film', ['quiet-phone'], 'USD']);
    // It has their page say who is at it, and what it says as it goes. The agent cuts the film itself.
    const { ticket, said } = await take('finish');
    assert.match(said, /^The film of quiet-phone is ready for you to cut\./);
    const cut = join(here, 'creative', 'cut', 'quiet-phone');
    assert.ok(said.includes(cut));
    assert.match(readFileSync(join(here, 'brief.md'), 'utf8'), /# Task: cut the video[\s\S]*“They do, on Slotly\.”/);
    await cutByHand(cut, { ffmpeg });
    assert.match((await make('send', { ticket, reply: 'Cut.' })).text, /Nobody has looked at this video yet\. Call check/);
    assert.match((await make('check', { ticket })).text, /^It lasts 8[\d.]* s, 1080x1920, 24 frames a second\./);
    await hand(ticket, 'I cut it to eight seconds.');
    const now = await it.state();
    assert.deepEqual([now.creative.to_finish, now.creative.videos.map(({ hook, current }) => [hook, current]), now.active_run], [[], [['quiet-phone', true]], null]);
    const made = readFileSync(join(here, 'creative', 'out', 'quiet-phone.mp4'));
    assert.equal(now.creative.videos[0].sha256, sha(made));
    assert.equal(await played('/creative/quiet-phone.mp4'), sha(made));
    assert.deepEqual([now.cloud.helper.version, typeof now.cloud.helper.ffmpeg], ['0.3.0', 'string']);
  });

  test('the second opinion looks at that very video, and a change of theirs is cut again for nothing', async () => {
    const { ticket } = await take('second_opinion');
    const brief = readFileSync(join(here, 'brief.md'), 'utf8');
    assert.match(brief, /quiet-phone/);
    write('creative/judge.json', { kind: 'acted', version: 3, read: { checks: ['quiet-phone'], watch: [], sound: [] }, versions: [{ hook: 'quiet-phone', scores: { stop: 7, acting: 7, clear: 7, ending: 7 }, keeps_watching: true, understands: 'Yes.', gives_it_away: null, weakest: { at: 3, what: 'It is slow.' }, problems: [], fix: '' }], pairs: [], ranking: ['quiet-phone'], best: 'quiet-phone', must_fix: [], for_the_planner: [], to_record: [] });
    await hand(ticket, 'It is fine.');
    assert.ok(!(await it.state()).judge.waiting);

    // Asked for on the page, in their words. NEXT puts it before anything else, and the agent takes it up as it is.
    const words = 'Make the closing card say Free to start';
    await it.page.api('POST', '/api/runs', { task: 'revise-creatives', message: words });
    const change = await next();
    assert.deepEqual(change.args, { what: 'change_scenes', asked: true });
    assert.ok(change.say.includes(words));
    const work = await take('change_scenes');
    assert.ok(readFileSync(join(here, 'brief.md'), 'utf8').includes(words));
    const file = join(here, 'creative', 'plan.json');
    const mine = JSON.parse(readFileSync(file, 'utf8'));
    mine.hooks[0].end.title = 'Free to start.';
    write('creative/plan.json', mine);
    assert.equal((await make('check', { ticket: work.ticket })).failed, false);
    await hand(work.ticket, 'The closing card says Free to start.');
    const { creative, chat } = await it.state();
    assert.deepEqual([creative.to_finish, creative.films['quiet-phone'].filmed, creative.estimate.adds['quiet-phone']?.usd ?? 0], [['quiet-phone'], true, 0]);
    assert.equal(chat.messages.at(-1).text, 'The closing card says Free to start.');

    // The agent has what it left there, the video there is and what is asked now. The same video again is no change.
    const again = await take('finish');
    assert.match(again.said, /There is one there already, from before/);
    assert.match(readFileSync(join(here, 'brief.md'), 'utf8'), /There is a video of it already[\s\S]*> Words at y 1400[\s\S]*“Free to start\.”/);
    await make('check', { ticket: again.ticket });
    assert.match((await make('send', { ticket: again.ticket, reply: 'The same.' })).text, /This is the very video there was/);
    await cutByHand(join(here, 'creative', 'cut', 'quiet-phone'), { ffmpeg, end: 2.4 });
    assert.equal((await make('check', { ticket: again.ticket })).failed, false);
    await hand(again.ticket, 'The end says Free to start.');
    assert.deepEqual((await it.state()).creative.videos.map((video) => video.current), [true]);
    assert.equal(it.world.state().people.ana.fal.jobs.length, 1, 'filmed once');
  });

  test('the ads: made paused, turned on with their yes, read and turned off', async () => {
    let step = await next();
    // A video cut again is another one, and is looked at again.
    if (step.args.what === 'second_opinion') {
      const { ticket } = await take('second_opinion');
      write('creative/judge.json', { ...JSON.parse(readFileSync(join(here, 'creative', 'judge.json'), 'utf8')) });
      await hand(ticket, 'Better.');
      step = await next();
    }
    assert.equal(step.name, 'launch', JSON.stringify(step));
    // Made paused, nothing is spent: that needs no yes.
    const made = await tell('launch', step.args);
    assert.match(made, /^Being prepared on TikTok, paused: /);
    assert.match(await through(made), /is done\./);
    const { library } = it.world.state().people.ana.tiktok;
    assert.ok(library.some((item) => item.kind === 'video' && item.sha256 === sha(readFileSync(join(here, 'creative', 'out', 'quiet-phone.mp4')))), 'TikTok has the video that was cut on this computer');

    const on = await approved('turn_on');
    assert.ok(on.shown.amount > 0);
    assert.match((await it.state()).launch.ads['quiet-phone'].standing, /^(running|review)$/);
    it.world.pass(30);
    // The ads run: what is told now is how they do, and turning one off needs nobody's yes.
    assert.match(await tell('look', { what: 'ad', id: 'quiet-phone' }), /quiet-phone/);
    assert.match(await tell('turn_off', { ads: ['quiet-phone'] }), /^Off: quiet-phone\. No ad is on now/);
  });

  test('neither ever said a path of the server or a sign-in, and the helper wrote nothing but its protocol', async () => {
    const all = heard.join('\n');
    assert.equal(pathIn(all.replaceAll(folder, ''), it), null);
    for (const { token } of it.world.tokens()) assert.ok(!all.includes(token));
    assert.ok(existsSync(join(folder, 'openadstudio', '.gitignore')));
    assert.equal(await helper.close(), 0);
    assert.deepEqual(helper.odd, []);
    assert.equal(printed, '');
    assert.equal(it.printed(), '');
    assert.equal((await it.panel()).busy, false);
  });
});
