// An ad from end to end, as it is made by somebody who uses OpenAdStudio on the web: two people on one server, the Claude Code of
// one of them, and their page. It is told for somebody who wants signups, whose ad account counts them already, and for a
// shop, whose site has never told TikTok of a sale; each with the videos on the disk and with them in a bucket (one of the
// four alone: --test-name-pattern "a shop.*bucket"). The programs are the real ones, started as they are started: `openads
// serve` with a process of its own for each person, `openadstudio helper` drawing and cutting with ffmpeg, and web/app.js over
// the least document. Made up are the services at the end of it all (scripts/fake-services.mjs) and what the agent thinks:
// it does what NEXT of `status` says, with that very call. The server is changed for a new one twice in the middle, as when
// it is updated, and after each chapter the other person has been told nothing of it.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, afterEach, before, describe, test } from 'node:test';

import { startServices, visitor } from '../scripts/fake-services.mjs';
import { OPENED, YES, once, pieces, somebody } from './fixtures/conversions/site.mjs';
import { BROKEN, NOT_HERE, openPage } from './fixtures/web-page/page.mjs';
import { AD, PATTERNS } from './fixtures/web-panel/drive.mjs';
import { ROOT, lacking, openHelper, openServer, pause, sha, signInAgent, until } from './fixtures/web-whole/programs.mjs';

// Short: a person's process listens on a file in there, and its whole path may be of a hundred letters at most.
const scratch = mkdtempSync(join(tmpdir(), 'oaw-'));
for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY']) delete process.env[name];
const realFetch = globalThis.fetch;
globalThis.fetch = (to, options) => {
  if (new URL(to).hostname !== '127.0.0.1') throw new Error(`Went out: ${to}`);
  return realFetch(to, options);
};

const SENTENCE = 'Do what OpenAdStudio is waiting for';
const RIVAL = { name: 'Kayak', url: 'https://kayak.example', type: 'direct', why: 'It runs ads.', positioning: 'Answers for you.', pricing: null, tiktok_handle: '@kayak', instagram_handle: null, facebook_page_url: null, runs_ads: 'yes', runs_ads_evidence: 'Seen.', source_url: 'https://kayak.example' };

/** Who the ad is for. `other` is the one who is told nothing; `words`, what they must never read. */
const STORIES = [
  {
    wants: 'signups', who: 'ana', other: 'ben', site: 'slotly.example', words: ['Slotly', 'slotly', 'quiet-phone', 'Kayak', 'ana@'],
    business: { name: 'Slotly', one_liner: 'A booking page for barbers.', product: 'A page where people book by themselves.', audience: 'Barbers who work alone.', offer: { what: 'Free to start.', main_cta: 'Start free' }, benefits: ['The phone stops ringing.'], features: [], proof: [], language: 'English' },
    scene: { id: 'quiet-phone', name: 'The quiet phone' },
    looks_for: 'ON_WEB_REGISTER', one: 'signup', many: 'signups',
  },
  {
    wants: 'sales', who: 'ben', other: 'ana', site: 'potluck.kitchen', words: ['Potluck', 'potluck', 'cracked-bowl', 'Kayak', 'ben@'],
    business: { name: 'Potluck', one_liner: 'Bowls made by hand, one at a time.', product: 'Bowls and plates made by hand.', audience: 'People who cook for others.', offer: { what: 'Bowls made by hand.', main_cta: 'Shop now' }, benefits: ['No two are the same.'], features: [], proof: [], language: 'English' },
    scene: {
      id: 'cracked-bowl', name: 'The cracked bowl', idea: 'Nobody owns up, and she has another one coming already.',
      lines: [
        { who: 'ana', say: 'Who broke my favourite bowl?', from: 0, to: 1.7, how: 'calm', key: 'bowl' },
        { who: 'friend', say: 'Where do you get another?', from: 1.8, to: 3 },
        { who: 'ana', say: 'At Potluck, by hand.', from: 3.1, to: 4.4 },
      ],
      cards: { title: 'Potluck', items: [{ on: 'Potluck', title: 'By hand', line: 'One at a time' }] },
      end: { title: 'Another bowl.', second: 'By hand, in a week.', button: 'Shop now', url: 'potluck.kitchen' },
    },
    looks_for: 'SHOPPING', one: 'sale', many: 'sales',
  },
];
const opinionOf = (scene) => ({ kind: 'acted', version: 3, read: { checks: [scene], watch: [], sound: [] }, versions: [{ hook: scene, scores: { stop: 8, acting: 8, clear: 8, ending: 8 }, keeps_watching: true, understands: 'Yes.', gives_it_away: null, weakest: { at: 3, what: 'It is slow.' }, problems: [], fix: '' }], pairs: [], ranking: [scene], best: scene, must_fix: [], for_the_planner: [], to_record: [] });

/** The browser of whoever is at the page now. There is one page: its modules keep what they know in themselves. */
let browser;
let page;
/** What the page asked for and was not given. */
const refused = [];
async function openIt(whose, email) {
  browser = whose;
  if (page) {
    // It is loaded again, by somebody else: a page reads its pass once, so this one is told whose it is to ask for theirs.
    page.state.data.cloud.email = email;
    return page.reload('');
  }
  page = await openPage({
    token: whose.token,
    host: '127.0.0.1',
    hurry: 12,
    async serve(to, { method = 'GET', headers = {}, body } = {}) {
      const answer = await browser.ask(method, to, { headers, body });
      const text = await answer.text();
      if (answer.status >= 400) refused.push(`${method} ${to}: ${answer.status} ${text.slice(0, 200)}`);
      return new Response(text, { status: answer.status });
    },
  });
  return page;
}
/** The words of a choice, its parts told apart. */
const partsOf = (el) => el.childNodes.map((child) => child.textContent).filter(Boolean).join(' | ');
const running = new Set();
after(async () => {
  page?.close();
  for (const end of running) await end();
  rmSync(scratch, { recursive: true, force: true });
});

const ROUNDS = STORIES.flatMap((story) => [false, true].map((bucket) => ({ ...story, bucket })));
for (const [at, { wants, who, other, site, words, business, scene: { id: SCENE, name: CALLED, ...told }, looks_for: looksFor, one, many, bucket }] of ROUNDS.entries()) {
  const sells = wants === 'sales';
  describe(`${sells ? 'a shop' : 'somebody who wants signups'}, from end to end, with the videos ${bucket ? 'in a bucket' : 'on the disk'}`, { skip: lacking() }, () => {
    let world;
    let server;
    /** The one whose ad it is, and the one who is told nothing. */
    let mine;
    let theirs;
    /** What the server calls the first. */
    let id;
    let agent;
    let helper;
    let plan;
    let ffmpeg;
    let cutByHand;
    /** The folder their Claude Code is open in, and the one of the business inside it. */
    const folder = join(scratch, `their ads ${at}`);
    const here = join(folder, 'openadstudio', 'workspaces', 'default');
    /** What there is of theirs that the other must never be given: the addresses of the videos, and the runs and questions. */
    const own = { places: new Set(), runs: new Set(), asks: new Set() };

    before(async () => {
      // fal films for an hour, or until a test says that it is done.
      world = await startServices({ folder: join(scratch, `world-${at}`), filmSeconds: 3600 });
      running.add(world.close);
      // The shop's ad account has no pixel at all.
      if (sells) world.person({ id: who, pixel: null });
      server = await openServer(world, { data: join(scratch, `${at}`), home: join(scratch, 'home'), env: bucket ? world.r2 : {} });
      running.add(server.kill);
      const { cutByHand: byHand, planOf, scene } = await import('./fixtures/web-helper/business.mjs');
      ({ ffmpeg } = await import('../server/media.mjs'));
      cutByHand = byHand;
      plan = { ...planOf({ ...scene(SCENE), name: CALLED, ...told, follows: AD.id }), landing_url: `https://${site}/` };
      [mine, theirs] = await Promise.all([who, other].map((name) => visitor(server.url).signIn(name)));
      id = server.idOf(who);
      await openIt(mine, `${who}@example.com`);
      refused.length = 0;
    });
    after(async () => {
      await helper?.close();
      await server?.stop();
      await world?.close();
    });

    /** Their page as the server gives it, and what of it the other must not see from now on. */
    const state = async () => {
      const { body, status, text } = await mine.api('GET', '/api/state');
      assert.equal(status, 200, text);
      for (const run of body.runs) own.runs.add(run.id);
      for (const ask of body.asks) own.asks.add(ask.id);
      return body;
    };
    afterEach(async () => {
      if (server.idOf(who)) await state();
      const seen = await theirs.api('GET', '/api/state');
      assert.equal(seen.status, 200, seen.text);
      for (const word of [...words, id]) assert.ok(!seen.text.includes(word), `the other reads ${word}`);
      const { workspace, creative, launch, conversion, runs, asks, requests, active_run: active, cloud } = seen.body;
      assert.deepEqual([workspace.business, workspace.ads, creative.plan, creative.videos, launch.launch, conversion.chosen, runs, asks, requests, active, cloud.agents, cloud.helper], [null, [], null, [], null, false, [], [], [], null, [], null]);
      for (const place of own.places) assert.equal((await theirs.get(place)).status, 404, place);
      for (const run of own.runs) assert.equal((await theirs.api('GET', `/api/runs/${run}`)).status, 404, run);
      for (const ask of own.asks) assert.match((await theirs.api('GET', `/api/asks/${ask}`)).body.error, /^There is no question with that id\./);
      const { fal, tiktok, posts } = world.state().people[other];
      assert.deepEqual([fal.jobs, fal.spent, tiktok.library, tiktok.campaigns, posts], [[], 0, [], [], []]);
      // And theirs says nothing that is broken, or of the panel of one's own computer.
      for (const word of [...NOT_HERE, ...BROKEN]) assert.doesNotMatch(page.words(), word);
      assert.deepEqual(refused.splice(0), []);
    });

    const idle = () => !page.state.data?.active_run;
    const tells = () => page.all('.tell').length === 1 && page.words('.tell').includes(SENTENCE);
    const atTikTok = () => world.state().people[who].tiktok;
    const onServer = (...path) => JSON.parse(readFileSync(join(server.folderOf(who), 'workspaces', 'default', ...path), 'utf8'));
    const write = (path, value) => {
      const file = join(here, ...path.split('/'));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
    };
    /** A tool of the helper that has to go well: its words. */
    const make = async (name, args) => {
      const { text, failed } = await helper.call(name, args);
      assert.equal(failed, false, `${name}: ${text}`);
      return text;
    };
    /** Takes up the work NEXT names, which has to be `what`, and begins it in the helper. */
    async function take(what, more = {}) {
      const { name, args } = await agent.next();
      assert.deepEqual([name, args], ['work', { what, ...more }]);
      const said = await agent.call(name, args);
      const { ticket } = JSON.parse(/\{"ticket":"[^"]+"\}/.exec(said)[0]);
      return { ticket, said: await make('begin', { ticket }) };
    }
    const hand = async (ticket, reply) => assert.match(await make('send', { ticket, reply }), /^Done: “.+” is on their dashboard\./);
    /** The very bytes of a file their page shows, from wherever it is sent for them. */
    const shown = async (path) => {
      own.places.add(path);
      return sha(Buffer.from(await (await mine.go(path)).arrayBuffer()));
    };
    const drawn = (...path) => sha(readFileSync(join(here, 'creative', ...path)));
    /** The server is told to leave and a new one takes its place, on the same folder and at the same address. */
    const leaves = async () => assert.deepEqual(await server.stop(), { code: 0, signal: null });

    test('two people sign in, and one of them connects a Claude Code', async () => {
      assert.match(page.words('main'), /^First \| Which AI do you use\?/);
      agent = await signInAgent(server.url, mine);
      assert.match(agent.instructions, /Call status first/);
      await page.until(() => page.all('.is-done').length === 2, 'the ticks of the agent');
      assert.match(page.words('main'), /^Done \| Claude Code is connected/);
      await page.press('Go on');
      helper = await openHelper({ url: server.url, folder, home: join(scratch, `home-${at}`) });
      assert.deepEqual((await helper.tools()).map((tool) => tool.name).sort(), ['add_file', 'begin', 'check', 'doctor', 'draft', 'send', 'stop', 'wait']);
    });

    test('the business, asked for on the page and done by the agent; then who else sells it, and their ads', async () => {
      const [field] = page.all('.next-card input');
      field.value = site;
      await field.fire('input');
      await page.press('Research my business');
      assert.ok(tells(), page.words());
      let { ticket } = await take('research_business', { asked: true });
      assert.ok(readFileSync(join(here, 'brief.md'), 'utf8').includes(site));
      await page.until(() => !idle(), 'the agent at work');
      write('business.json', business);
      write('business.md', `# ${business.name}\n`);
      await hand(ticket, 'I read your site.');
      await page.until(() => idle() && page.words('main').startsWith(`${business.name} | ${site}`), 'the business');

      ({ ticket } = await take('research_competitors'));
      write('competitors.proposed.json', { version: 1, competitors: [RIVAL], gaps: [] });
      await hand(ticket, 'One competitor.');
      const study = await agent.next();
      assert.deepEqual([study.name, study.args.action], ['competitor', 'study']);
      await agent.call('competitor', study.args);
      ({ ticket } = await take('find_ads'));
      write('ads/kayak-01.json', { ...AD, competitor_id: study.args.id });
      write('patterns.json', PATTERNS);
      write('patterns.md', '# Patterns\n');
      await hand(ticket, 'One ad to follow.');
    });

    test('a scene: with a mistake it is sent back, and the server is changed for a new one while it is being drawn', async () => {
      const { ticket } = await take('write_scenes');
      const wrong = structuredClone(plan);
      delete wrong.hooks[0].stage;
      write('creative/plan.json', wrong);
      const back = await helper.call('send', { ticket, reply: 'A scene for you.' });
      assert.equal(back.failed, true, back.text);
      assert.match(back.text, /sketch/i);
      assert.equal((await state()).creative.plan, null, 'nothing of it is on their page');

      write('creative/plan.json', plan);
      assert.doesNotMatch(await make('check', { ticket }), /FAIL/);
      const drawing = make('draft', { ticket });
      await leaves();
      // What is done on their computer needs nobody, and what is sent waits for whoever comes.
      assert.match(await drawing, /1 draft is cut\. Nothing was paid\./);
      const sending = hand(ticket, 'One scene for you.');
      await pause(300);
      await server.start();
      await sending;
      const { creative, active_run: active, runs } = await state();
      assert.deepEqual([creative.plan.hooks.map((hook) => hook.id), active, runs[0].status], [[SCENE], null, 'succeeded']);
    });

    test('its sketch and its free draft are on the page, the very ones that were drawn', async () => {
      await page.go('create');
      await page.until(() => idle() && page.one('.vcard'), 'the scene');
      assert.match(page.words('.vcard'), new RegExp(`^Free sketch.*${CALLED}`));
      assert.equal(await shown(page.one('.vcard img').attributes.src), drawn('draft', `${SCENE}.jpg`));
      assert.equal(await shown(`/creative/draft/${SCENE}.mp4`), drawn('draft', `${SCENE}.mp4`));
      const { creative } = await state();
      assert.deepEqual([creative.films[SCENE].sketch, creative.films[SCENE].filmed, creative.drafts[SCENE].current], [true, false, true]);
      assert.equal(world.calls({ service: 'fal' }).length, 0, 'fal has not been asked for anything');
    });

    test('the agent asks to film it, the yes is given on the page, and the server is changed while fal films: it is paid once', async () => {
      assert.deepEqual((await agent.next()).args, { page: 'connections' });
      await page.press('Connect fal to film');
      await page.reload(null, { search: new URL((await mine.go(page.gone[0], { as: who })).at).search });
      const step = await agent.next();
      assert.deepEqual([step.name, step.args], ['film', { scenes: [SCENE] }]);
      const asked = await agent.call(step.name, step.args);
      assert.match(asked, new RegExp(`^Not done yet: it needs their yes\\. Ask them to open ${server.url}/#yes\\.`));
      const question = JSON.parse(/Then call wait with (\{"question":"[0-9a-f]+"\})/.exec(asked)[1]);

      await page.until(() => page.one('.askbar'), 'the question');
      await page.press('See it large');
      assert.match(page.words('.yes-ask'), new RegExp(`Free sketch \\| Claude Code asks \\| Film “${CALLED}”\\? \\|.*About \\$0\\.96, on your own fal account\\.`));
      assert.equal(await shown(page.one('.yes-videos img').attributes.src), drawn('draft', `${SCENE}.jpg`), 'with the sketch it is about');
      await state();
      await page.press('Yes, spend up to');
      const yes = await agent.call('wait', question);
      assert.match(yes, /^They said yes\./);

      const orders = () => world.calls({ service: 'fal', what: 'submit_jobs' }).length;
      await until(() => orders() === 1, 'fal to be asked');
      await leaves();
      world.films();
      await server.start();
      const cut = await agent.use('wait', JSON.parse(/\{"run":"[^"]+"\}/.exec(yes)[0]));
      assert.match(cut.text, /The film comes by itself when it is ready, and is not paid for again/);
      await page.go('create');
      await page.until(() => page.words('.guide').includes(`“${CALLED}” is filmed.`), 'the film');
      assert.ok(tells(), page.words('.guide'));
      const { jobs, spent } = world.state().people[who].fal;
      assert.deepEqual([orders(), jobs.length, spent], [1, 1, 0.96]);
      assert.deepEqual(onServer('creative', 'ledger.json').entries.map(({ kind, usd, versions }) => [kind, usd, versions]), [['take', 0.96, [SCENE]]]);
      assert.match(await agent.call('status'), /The last work failed\. .*\$0\.96 was paid to fal, and what was filmed is kept\./);
    });

    test('it is finished on their computer for nothing, and looked at by somebody who had never seen it', async () => {
      const { ticket: cutting, said } = await take('finish');
      assert.match(said, /^The film of .+ is ready for you to cut\./);
      await page.until(() => page.words('.guide').includes(`I am editing “${CALLED}” on your computer.`), 'the page to say it is being edited');
      await cutByHand(join(here, 'creative', 'cut', SCENE), { ffmpeg });
      assert.match(await make('check', { ticket: cutting }), /1080x1920/);
      await hand(cutting, 'I cut it.');
      await page.until(() => idle() && page.words('.guide').includes('Your video is made.'), 'the video');
      const made = drawn('out', `${SCENE}.mp4`);
      assert.equal(await shown(`/creative/${SCENE}.mp4`), made);
      const { creative, cloud } = await state();
      assert.deepEqual([creative.to_finish, creative.videos.map(({ hook, current, sha256 }) => [hook, current, sha256])], [[], [[SCENE, true, made]]]);
      assert.equal(typeof cloud.helper.ffmpeg, 'string');
      const { ticket } = await take('second_opinion');
      write('creative/judge.json', opinionOf(SCENE));
      await hand(ticket, 'I would launch it.');
      await page.until(() => idle() && page.words('.guide').includes('I would launch it.'), 'the opinion');
      assert.deepEqual([world.state().people[who].fal.jobs.length, world.state().people[who].fal.spent], [1, 0.96]);
    });

    if (!sells) test('the pixel of their ad account counts signups already, so nothing is asked and nothing is put on their site', async () => {
      await page.go('launch');
      assert.equal(page.one('.wants'), null);
      assert.match(page.words('.next-card'), /Set the budget/);
      const { conversion } = await state();
      assert.deepEqual([conversion.kind, conversion.chosen], ['signup', false]);
    });

    else test('the shop says that it wants sales, its agent puts the code on its site, and TikTok hears somebody buy', async () => {
      // Before the first ad it is asked what it wants, and its own site says which comes first.
      const first = await agent.next();
      assert.deepEqual([first.name, first.args], ['conversion', { action: 'set', kind: 'purchase' }]);
      await page.go('launch');
      await page.until(() => page.one('.wants'), 'the question');
      assert.equal(partsOf(page.one('.wants button')), 'Sales | When a payment goes through | Your site says “Shop now”');
      await page.type('[data-key="w_most"]', '25');
      await page.press('I want sales');
      const { kind, most, set_by: by } = onServer('conversion.json');
      assert.deepEqual([kind, most, by], ['purchase', 25, 'owner']);
      assert.match(page.words('.next-card'), /TikTok cannot hear your sales yet/);
      await page.press('Ask your agent to put it on your site');
      assert.ok(tells(), page.words());

      const step = await agent.next();
      assert.deepEqual([step.name, step.args], ['conversion', { action: 'see' }]);
      let guide = await agent.call('conversion', step.args);
      const pixel = JSON.parse(/conversion (\{"action":"create_pixel"[^}]*\})/.exec(guide)[1]);
      assert.deepEqual(pixel, { action: 'create_pixel', name: site });
      assert.match(await agent.call('conversion', pixel), /^Made: potluck\.kitchen, code C\w{19}\./);
      guide = await agent.call('conversion', step.args);
      // The site runs what the guide gives, and somebody who came from an ad says yes to its cookies and buys a bowl.
      const { head, line } = pieces(guide);
      const buyer = somebody(`https://${site}`);
      const door = await buyer.open(`/?utm_content=${SCENE}&ttclid=E.C.P.click`, head, OPENED);
      const heard = () => atTikTok().pixels[0].heard.filter(({ event }) => event !== 'Pageview').map(({ event, event_id: number, value, currency }) => [event, number, value, currency]);
      assert.deepEqual(heard(), [], 'nothing is sent before the yes');
      await door.run(YES);
      await buyer.open('/thanks', head, OPENED, `const order = ${JSON.stringify({ id: '1043', total: 49.9, currency: 'USD' })};`, once(line));
      assert.deepEqual(heard(), [['Purchase', '1043', 49.9, 'USD']]);
      assert.match(await agent.call('conversion', { action: 'installed', where: 'src/checkout/done.tsx' }), /^Written down: the code is on their site, at src\/checkout\/done\.tsx\./);
      await page.until(() => page.words('.next-card').includes('Waiting for TikTok to hear a sale'), 'the wait');
      assert.deepEqual((await state()).requests, [], 'what was asked for is done');
      await page.press('Check now');
      assert.match(page.words(), /TikTok heard a sale\./);
      assert.match(page.words('.next-card'), /Set the budget/);
    });

    test(`it is launched from the page looking for ${many}, turned on with its amount, told by what it brings, and turned off by the agent`, async () => {
      await page.go('launch');
      const goal = page.all('.pick').find((el) => el.attributes['aria-label'] === 'What TikTok looks for');
      assert.equal(partsOf(goal.querySelector('button[aria-checked="true"]')), sells ? 'Sales | Who buys on your site' : 'Signups | Who signs up on your site');
      await page.press('Set up the ads');
      await page.press('Yes, set it up');
      await page.until(() => idle() && page.find('Turn the ad'), 'the ad', 60_000);
      const { library, ads, adgroups, pixels } = atTikTok();
      assert.ok(library.some((item) => item.kind === 'video' && item.sha256 === drawn('out', `${SCENE}.mp4`)), 'TikTok has the very video that was cut on their computer');
      assert.equal(ads.length, 1);
      assert.deepEqual(adgroups.map((group) => [group.optimization_event, group.pixel_id]), [[looksFor, pixels[0].id]]);
      const paused = await state();
      assert.deepEqual([paused.launch.launch.status, paused.launch.ads[SCENE].standing, paused.launch.counts.many], ['paused', 'off', many]);
      await page.press('Turn the ad');
      await page.press('Yes, spend up to');
      await page.until(() => idle() && page.state.data.launch.launch.status === 'live', 'the ad to be on');

      world.pass(60);
      await page.go('improve');
      await page.press('Refresh');
      const { results } = (await state()).results;
      const [there] = atTikTok().ads;
      const [row] = results.rows;
      assert.ok(row.signups > 0, JSON.stringify(row));
      assert.deepEqual([row.spend, row.signups], [there.spend, there.brought.count], 'what the page says is what TikTok has');
      assert.match(page.words('main'), new RegExp(`${row.signups} (?:${one}|${many})\\b`));
      if (sells) {
        assert.deepEqual([row.value, row.returned], [there.brought.value, Math.round((there.brought.value / there.spend) * 100) / 100]);
        assert.equal(partsOf(page.all('.imp-figures p')[1]), `Brought back | $${row.value.toFixed(2)} | ${Math.round(row.returned * 10) / 10} times what was spent`);
        assert.doesNotMatch(page.words('main'), /signup/i, 'nothing speaks of signups to a shop');
      }
      assert.match(await agent.call('look', { what: 'ad', id: SCENE }), new RegExp(`clicks[\\s\\S]*${many}|${many}[\\s\\S]*clicks`));
      assert.match(await agent.call('turn_off', { ads: [SCENE] }), new RegExp(`^Off: ${SCENE}\\. No ad is on now`));
      await page.until(() => page.state.data.launch.ads[SCENE].standing === 'off', 'the ad off on their page');
      const spent = () => atTikTok().ads.map((ad) => ad.spend);
      const before = spent();
      world.pass(10);
      assert.deepEqual(spent(), before, 'TikTok spends no more of their money');
    });

    test('nothing of theirs was left where it should not be, and nobody said what is nobody’s business', async () => {
      const files = readdirSync(server.folderOf(who), { recursive: true }).filter((name) => /\.(mp4|jpg)$/.test(name));
      if (bucket) {
        const keys = world.state().bucket.map((item) => item.key);
        assert.ok(keys.length >= 5 && keys.every((key) => key.startsWith(`people/${id}/`)), keys.join('\n'));
        assert.deepEqual(files.filter((name) => name.endsWith('.mp4')), [], 'no video is on the server');
      } else assert.ok(files.some((name) => name.endsWith(`creative/out/${SCENE}.mp4`)));

      // What the server prints goes to whoever runs it, who is somebody else; what the agent hears may be read by anybody.
      const heard = agent.heard.join('\n');
      for (const word of [...world.tokens().map((one) => one.token), agent.access, mine.token, mine.cookies.get('openadstudio')]) assert.ok(!`${heard}\n${server.log()}`.includes(word), 'something that lets somebody in was told');
      for (const word of [scratch, ROOT]) assert.ok(!heard.includes(word), 'the agent was told a folder of the server');
      for (const word of ['ana@', 'ben@', ...words]) assert.ok(!server.log().includes(word), `the log says ${word}`);
      assert.deepEqual([helper.odd, helper.printed()], [[], '']);
      assert.equal(await helper.close(), 0);
      // Disconnected on their page, the agent is out at once; and the account goes with everything there is of it.
      await page.go('connections');
      await page.press('Disconnect');
      assert.equal((await agent.use('status')).status, 401);
      await page.press('Delete my account');
      await page.press('Yes, delete everything');
      assert.deepEqual([page.gone.at(-1), server.idOf(who), readdirSync(join(server.data, 'people')), world.state().bucket], ['/', undefined, [server.idOf(other)], []]);
    });
  });
}
