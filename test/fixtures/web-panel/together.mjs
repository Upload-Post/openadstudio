// A whole piece of work with everything in its place: the tools an agent has on the web (server/mcp.mjs), the process of
// one person behind the gateway, and the terminal of the agent, with the real curl, tar and ffmpeg. Made up are only what
// the agent thinks and the services at the end of it all.
//
// The agent here knows nothing but what it is told: it does what NEXT of `status` says, with that very call, runs the lines
// it is given word for word, and takes each question from the words of the answer. Run with the files on the disk and in a
// bucket.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { follow, terminal } from '../web-whole/folder.mjs';
import { lacking } from '../web-whole/programs.mjs';
import { AD, PATTERNS, drive, pathIn, sha } from './drive.mjs';

const SITE = 'https://slotly.example';
const BUSINESS = { name: 'Slotly', one_liner: 'A booking page for barbers.', product: 'A page where people book by themselves.', audience: 'Barbers who work alone.', offer: 'Free to start.', benefits: ['The phone stops ringing.'], features: [], proof: [], language: 'English' };
const RIVAL = { name: 'Kayak', url: 'https://kayak.example', type: 'direct', why: 'It runs ads.', positioning: 'Answers for you.', pricing: null, tiktok_handle: '@kayak', instagram_handle: null, facebook_page_url: null, runs_ads: 'yes', runs_ads_evidence: 'Seen.', source_url: 'https://kayak.example' };

export const together = ({ r2 = false } = {}) => describe(`an agent and its folder, with the files ${r2 ? 'in a bucket' : 'on the disk'}`, { skip: lacking() }, () => {
  let it;
  let box;
  /** The terminal of the agent, and the folder it is open in. */
  let sh;
  let place;
  let plan;
  let ffmpeg;
  let cutByHand;
  /** Everything that its tools and its terminal ever said. */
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

    place = join(it.scratch, 'my ads');
    mkdirSync(place);
    sh = terminal({ home: join(it.scratch, 'agent'), env: { TMPDIR: it.scratch } });
  });
  after(() => it?.close());

  /** A tool of OpenAdStudio, which answers its words. */
  const tell = async (name, args = {}) => {
    const { content, isError } = await box.use(name, args);
    heard.push(content[0].text);
    assert.equal(Boolean(isError), false, `${name}: ${content[0].text}`);
    return content[0].text;
  };
  /** One of the commands of the program that draws. */
  const make = async (work, words) => {
    const { text, failed, told } = await work.node(words);
    heard.push(text, told);
    return { text, failed };
  };
  /** What comes next, as whoever reads `status` has it: the words, and the call. */
  async function next() {
    const said = await tell('status');
    const [, say, name, args = '{}'] = /^NEXT: (.*)\. Call: ([a-z_]+)(?: (\{.*\}))?$/m.exec(said) ?? assert.fail(said);
    return { say, name, args: JSON.parse(args) };
  }
  /** Takes up the work NEXT names, which has to be `what`, and does what it is told for it. */
  async function take(what) {
    const { name, args } = await next();
    assert.deepEqual([name, args.what], ['work', what]);
    const work = await follow(await tell(name, args), { place, sh });
    assert.equal(work.last.failed, false, work.last.told);
    heard.push(work.last.text, work.brief());
    return work;
  }
  /** What the page plays, from wherever it is sent. */
  const played = async (path) => sha(Buffer.from(await (await it.page.go(path)).arrayBuffer()));
  /** Hands over what was written, as its brief says, and ends the work. `files`: how many are taken. */
  async function hand(work, reply, { files = 1, ads = [] } = {}) {
    const said = await work.handOver({ ads });
    heard.push(said);
    assert.equal(said.match(/^\S+: taken(?:\.|, )/gm)?.length, files, said);
    return ends(work, reply);
  }
  async function ends({ ticket }, reply) {
    const sent = await tell('send', { ticket, reply });
    assert.match(sent, /: done, and it is on the dashboard now\. .*Call status: it says what comes next\.$/);
    return sent;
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
    assert.match(business.brief(), /slotly\.example/);
    business.write('business.json', BUSINESS);
    business.write('business.md', '# Slotly\n');
    await hand(business, 'I read their site.', { files: 2 });

    const rivals = await take('research_competitors');
    rivals.write('competitors.proposed.json', { version: 1, competitors: [RIVAL], gaps: [] });
    await hand(rivals, 'One competitor.');
    const study = await next();
    assert.deepEqual([study.name, study.args.action], ['competitor', 'study']);
    await tell('competitor', study.args);

    const ads = await take('find_ads');
    ads.write('ads/kayak-01.json', { ...AD, competitor_id: study.args.id });
    ads.write('patterns.json', PATTERNS);
    ads.write('patterns.md', '# Patterns\n');
    await hand(ads, 'One ad to follow.', { files: 3, ads: ['kayak-01'] });
    const { workspace } = await it.state();
    assert.deepEqual([workspace.business.name, workspace.competitors[0].name, workspace.ads.length, workspace.patterns.patterns.length], ['Slotly', 'Kayak', 1, 1]);
  });

  test('a scene: a mistake found here, a drawing, a free draft, and all of it on their page', async () => {
    const work = await take('write_scenes');
    assert.match(work.last.text, /creative\/plan\.json/);
    const wrong = structuredClone(plan);
    delete wrong.hooks[0].stage;
    work.write('creative/plan.json', wrong);
    assert.doesNotMatch((await make(work, 'check')).text, /Nothing is wrong/);
    work.write('creative/plan.json', plan);
    const checked = await make(work, 'check');
    assert.equal(checked.failed, false, checked.text);
    assert.doesNotMatch(checked.text, /FAIL/);
    // What it costs is the server's word, by what fal asks today.
    const drafted = await make(work, 'draft');
    assert.match(drafted.text, /1 draft is cut\. Nothing was paid\./);
    // Ended before it is handed over, it is said, and nothing is on their page.
    assert.match(await tell('send', { ticket: work.ticket, reply: 'One scene for you.' }), /^Not yet: nothing of it was handed over\. Run `node openadstudio\.mjs upload` in its folder/);
    assert.equal((await it.state()).creative.plan, null);
    assert.match((await make(work, 'upload')).text, /^Handed over: /);
    await ends(work, 'One scene for you.');

    const { creative } = await it.state();
    assert.deepEqual(creative.plan.hooks.map((hook) => hook.id), ['quiet-phone']);
    assert.deepEqual([creative.films['quiet-phone'].sketch, creative.drafts['quiet-phone'].current], [true, true]);
    assert.equal(await played('/creative/draft/quiet-phone.mp4'), sha(readFileSync(join(work.root, 'creative', 'draft', 'quiet-phone.mp4'))), 'the very draft');
    const { version, ffmpeg: its } = (await it.state()).cloud.helper;
    assert.deepEqual([version, typeof its], [JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version, 'string'], 'it said what their computer has');
  });

  test('it is filmed once they say yes, and cut on this computer', async () => {
    assert.deepEqual((await next()).args, { page: 'connections' });
    await it.page.connectFal('ana');
    const { shown } = await approved('film');
    assert.deepEqual([shown.what, shown.hooks, shown.currency], ['film', ['quiet-phone'], 'USD']);
    // Nothing of ours comes with it: the film, what is said in it, some letters and a brief. The agent cuts it with what it has.
    const work = await take('finish');
    assert.equal(work.name, 'openadstudio-work/video-quiet-phone');
    assert.deepEqual(readdirSync(work.folder).sort(), ['.gitignore', 'brief.md', 'film.mp4', 'fonts', 'lines.json', 'work.tar']);
    assert.match(work.brief(), /# Task: cut the video[\s\S]*“They do, on Slotly\.”/);
    assert.match(await tell('say', { ticket: work.ticket, text: 'Putting the words on it.' }), /\S/);
    assert.equal((await it.page.api('GET', `/api/runs/${work.run}`)).body.events.at(-1).text, 'Putting the words on it.', 'and their page says it');
    assert.match(await tell('send', { ticket: work.ticket, reply: 'Cut.' }), /^Not kept yet\.[\s\S]*- video\.mp4 was not handed over\.\n- cut\.json was not handed over\.\n- cover\.jpg was not handed over\.$/);
    // One that is not whole, or is not the size it has to be, is said as it comes.
    await cutByHand(work.folder, { ffmpeg, size: '720:1280' });
    assert.match(await work.handOver(), /^video\.mp4: not taken\. .*1080x1920/);
    await cutByHand(work.folder, { ffmpeg });
    await hand(work, 'I cut it to eight seconds.', { files: 3 });
    const now = await it.state();
    assert.deepEqual([now.creative.to_finish, now.creative.videos.map(({ hook, current }) => [hook, current]), now.active_run], [[], [['quiet-phone', true]], null]);
    const made = readFileSync(join(work.folder, 'video.mp4'));
    assert.equal(now.creative.videos[0].sha256, sha(made));
    assert.equal(await played('/creative/quiet-phone.mp4'), sha(made));
  });

  test('the second opinion looks at that very video, and a change of theirs is cut again for nothing', async () => {
    const opinion = await take('second_opinion');
    // Its pictures are taken out by whoever looks at it, with the lines of the brief as they are.
    assert.match(opinion.brief(), /quiet-phone/);
    const looks = /```\n(mkdir -p look\n[\s\S]*?)\n```/.exec(opinion.brief())[1].split('\n');
    for (const line of looks) {
      const { failed, told } = await opinion.sh(line);
      assert.equal(failed, false, `${line}: ${told}`);
    }
    assert.ok(readdirSync(join(opinion.folder, 'look')).some((name) => /^quiet-phone-seconds-1\.jpg$/.test(name)));
    opinion.write('creative/judge.json', { kind: 'acted', version: 3, read: { checks: ['quiet-phone'], watch: [], sound: [] }, versions: [{ hook: 'quiet-phone', scores: { stop: 7, acting: 7, clear: 7, ending: 7 }, keeps_watching: true, understands: 'Yes.', gives_it_away: null, weakest: { at: 3, what: 'It is slow.' }, problems: [], fix: '' }], pairs: [], ranking: ['quiet-phone'], best: 'quiet-phone', must_fix: [], for_the_planner: [], to_record: [] });
    await hand(opinion, 'It is fine.');
    assert.ok(!(await it.state()).judge.waiting);

    // Asked for on the page, in their words. NEXT puts it before anything else, and the agent takes it up as it is.
    const words = 'Make the closing card say Free to start';
    await it.page.api('POST', '/api/runs', { task: 'revise-creatives', message: words });
    const change = await next();
    assert.deepEqual(change.args, { what: 'change_scenes', asked: true });
    assert.ok(change.say.includes(words));
    const work = await take('change_scenes');
    assert.ok(work.brief().includes(words));
    const mine = JSON.parse(readFileSync(join(work.root, 'creative', 'plan.json'), 'utf8'));
    mine.hooks[0].end.title = 'Free to start.';
    work.write('creative/plan.json', mine);
    assert.equal((await make(work, 'check')).failed, false);
    assert.equal((await make(work, 'upload')).failed, false);
    await ends(work, 'The closing card says Free to start.');
    const { creative, chat } = await it.state();
    assert.deepEqual([creative.to_finish, creative.films['quiet-phone'].filmed, creative.estimate.adds['quiet-phone']?.usd ?? 0], [['quiet-phone'], true, 0]);
    assert.equal(chat.messages.at(-1).text, 'The closing card says Free to start.');

    // The agent has what it left there, the video there is and what is asked now. The same video again is no change.
    const again = await take('finish');
    assert.equal(readdirSync(again.folder).includes('before.mp4'), true);
    assert.match(again.brief(), /There is a video of it already[\s\S]*> Words at y 1400[\s\S]*“Free to start\.”/);
    assert.equal((await again.handOver()).match(/: taken/g).length, 3);
    assert.match(await tell('send', { ticket: again.ticket, reply: 'The same.' }), /^Not kept yet\.[\s\S]*is the very video there was/);
    await cutByHand(again.folder, { ffmpeg, end: 2.4 });
    await hand(again, 'The end says Free to start.', { files: 3 });
    assert.deepEqual((await it.state()).creative.videos.map((video) => video.current), [true]);
    assert.equal(it.world.state().people.ana.fal.jobs.length, 1, 'filmed once');
  });

  test('the ads: made paused, turned on with their yes, read and turned off', async () => {
    let step = await next();
    // A video cut again is another one, and is looked at again.
    if (step.args.what === 'second_opinion') {
      const opinion = await take('second_opinion');
      await hand(opinion, 'Better.');
      step = await next();
    }
    assert.equal(step.name, 'launch', JSON.stringify(step));
    // Made paused, nothing is spent: that needs no yes.
    const made = await tell('launch', step.args);
    assert.match(made, /^Being prepared on TikTok, paused: /);
    assert.match(await through(made), /is done\./);
    const { library } = it.world.state().people.ana.tiktok;
    assert.ok(library.some((item) => item.kind === 'video' && item.sha256 === sha(readFileSync(join(place, 'openadstudio-work', 'video-quiet-phone', 'video.mp4')))), 'TikTok has the video that was cut on this computer');

    const on = await approved('turn_on');
    assert.ok(on.shown.amount > 0);
    assert.match((await it.state()).launch.ads['quiet-phone'].standing, /^(running|review)$/);
    it.world.pass(30);
    // The ads run: what is told now is how they do, and turning one off needs nobody's yes.
    assert.match(await tell('look', { what: 'ad', id: 'quiet-phone' }), /quiet-phone/);
    assert.match(await tell('turn_off', { ads: ['quiet-phone'] }), /^Off: quiet-phone\. No ad is on now/);
  });

  test('nothing ever said a path of the server or a sign-in, and what was made stays out of their repository', async () => {
    const all = heard.join('\n');
    assert.equal(pathIn(all.replaceAll(place, ''), it), null);
    for (const { token } of it.world.tokens()) assert.ok(!all.includes(token));
    const folders = readdirSync(join(place, 'openadstudio-work')).sort();
    assert.deepEqual(folders, ['judge-creatives', 'research-ads', 'research-business', 'research-competitors', 'scenes', 'video-quiet-phone']);
    for (const name of folders) assert.ok(existsSync(join(place, 'openadstudio-work', name, '.gitignore')), name);
    assert.deepEqual(readdirSync(place), ['openadstudio-work']);
    assert.equal(it.printed(), '');
    assert.equal((await it.panel()).busy, false);
  });
});
