// The way of an ad in the web version, as functions: the scenes, the film, its finish, the launch. It stands on drive.mjs
// (the real gateway, the real process of one person, the stand-ins of the services), and adds what the tests of money
// need: videos that are as good as another with other bytes, the page itself over that server, and what somebody does at
// Upload-Post by hand.
//
// One a test file, as drive.mjs says: nothing of server/ may be loaded before.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { drive, examplePlan, pause, pictures, research, sha } from './drive.mjs';

export { noFfmpeg, pause } from './drive.mjs';

const NAMES = ['quiet-phone', 'late-lunch', 'empty-chair', 'old-diary'];

/** All of it up, and the business researched. `scenes`: how many the plan has. `services`: what the stand-ins are told. */
export async function openKit({ scenes = 1, r2 = false, services = { filmSeconds: 1 }, who = 'ana', person = null, ads = true } = {}) {
  const it = await drive({ r2, services, who, person });
  try {
    return await steps(it, { scenes, who, ads });
  } catch (error) {
    await it.close();
    throw error;
  }
}

async function steps(it, { scenes, who, ads }) {
  const plan = examplePlan();
  const [first] = plan.hooks;
  plan.hooks = Array.from({ length: scenes }, (_, at) => {
    const hook = structuredClone(first);
    if (at) {
      Object.assign(hook, { id: NAMES[at], name: `The ${NAMES[at].replace('-', ' ')}` });
      hook.lines[0].say = `${hook.lines[0].say.replace(/[.?!]$/, '')}, number ${at + 1}.`;
    }
    return hook;
  });
  const made = pictures(join(it.scratch, 'made'), first.seconds);
  const [{ normalizePlan }, script, studio] = await Promise.all([import('../../../server/creative.mjs'), import('../../../server/script.mjs'), import('../../../server/studio.mjs')]);
  const planOf = (raw) => normalizePlan({ ...raw, kind: 'acted', version: 3 }, []).plan;
  /** Reads their folder as their own process does. */
  const as = (work) => {
    const before = process.env.OPENADSTUDIO_HOME;
    process.env.OPENADSTUDIO_HOME = it.folder;
    try {
      return work();
    } finally {
      process.env.OPENADSTUDIO_HOME = before;
    }
  };
  const read = {
    planOf,
    sketch: (raw, id) => script.sketchKey(planOf(raw).hooks.find((hook) => hook.id === id)),
    take: (raw, id) => script.takeKey(planOf(raw), planOf(raw).hooks.find((hook) => hook.id === id)),
    hash: (raw, id) => as(() => studio.versionHash(planOf(raw), id)),
  };
  if (ads) await research(it);
  const onDisk = (path) => (existsSync(join(it.ws, path)) ? JSON.parse(readFileSync(join(it.ws, path), 'utf8')) : null);
  const record = (raw, id, data, more = {}) => ({ hook: id, say: 'x', show: 'x', seconds: first.seconds - 1, bytes: data.length, sha256: sha(data), made_at: new Date().toISOString(), version_hash: read.hash(raw, id), kind: 'acted', shots: [{ id: 'l1', kind: 'scene', who: 'client', say: 'Hello', start: 0, seconds: 3 }], pieces: [{ at: 0, from: 0, to: first.seconds - 1 }], ...more });
  const theirs = () => it.world.state().people[who];

  const kit = {
    it,
    plan,
    made,
    read,
    onDisk,
    record,
    ids: plan.hooks.map((hook) => hook.id),
    /** Another video as good as the first, with other bytes: a `free` box at its end. */
    other(mark, data = made.cut) {
      const text = Buffer.from(String(mark));
      const box = Buffer.alloc(8);
      box.writeUInt32BE(8 + text.length);
      box.write('free', 4);
      return Buffer.concat([data, box, text]);
    },
    /** The plan on file, as it was written. */
    raw: () => onDisk('creative/plan.json'),
    launched: () => onDisk('launch/launch.json'),
    ledger: () => (onDisk('creative/ledger.json')?.entries ?? []).map(({ kind, usd, versions, key }) => ({ kind, usd, versions, key })),
    posts: () => theirs().posts,
    tiktok: () => theirs().tiktok,
    fal: () => theirs().fal,
    /** The plan with its sketches and free drafts, as the helper sends them. */
    async write(raw = plan, { task = 'plan-creatives', body = {}, reply = 'Scenes.' } = {}) {
      const { ticket } = await it.begin({ task, ...(task === 'plan-creatives' ? { from: 'formats' } : {}), ...body });
      const files = raw.hooks.flatMap((hook) => [
        { path: `creative/sketch/${read.sketch(raw, hook.id)}.mp4`, data: made.sketch, type: 'video/mp4' },
        { path: `creative/draft/${hook.id}.mp4`, data: made.cut, type: 'video/mp4' },
        { path: `creative/draft/${hook.id}.jpg`, data: made.still, type: 'image/jpeg' },
      ]);
      const uploads = await it.upload(ticket, files);
      const texts = Object.fromEntries(raw.hooks.map((hook) => [`creative/draft/${hook.id}.json`, JSON.stringify(record(raw, hook.id, made.cut, { draft: true, sketch: true }))]));
      const sent = await it.send(ticket, { 'creative/plan.json': JSON.stringify(raw), ...texts }, { uploads, reply });
      if (sent.body?.ok !== true) throw new Error(`The plan was not taken: ${sent.text}`);
      return sent.body;
    },
    connectFal: () => it.page.connectFal(who),
    /** The page's own button. `more`: what else it sends. */
    film: (hooks = [plan.hooks[0].id], cap = 30, more = {}) => it.page.api('POST', '/api/runs', { task: 'make-creatives', cap_usd: cap, hooks, ...more }),
    async filmed(hooks, cap) {
      const { status, body, text } = await kit.film(hooks, cap);
      if (status !== 201) throw new Error(`Not filmed: ${status} ${text}`);
      return it.until(body.run.id);
    },
    cutOf: (id, data) => [
      { path: `creative/out/${id}.mp4`, data, type: 'video/mp4' },
      { path: `creative/out/${id}.jpg`, data: made.still, type: 'image/jpeg' },
      { path: `creative/out/${id}-cover.jpg`, data: made.cover, type: 'image/jpeg' },
    ],
    /** What the helper sends of the cut of these scenes: a piece of work each, as they are cut one at a time. `videos`: other bytes for one of them. */
    async finish(hooks = [plan.hooks[0].id], videos = {}) {
      let last;
      for (const id of hooks) {
        const { ticket } = await it.begin({ task: 'finish-creatives', hooks: [id] });
        const raw = kit.raw();
        const uploads = await it.upload(ticket, kit.cutOf(id, videos[id] ?? made.cut));
        const sent = await it.send(ticket, { [`creative/out/${id}.json`]: JSON.stringify(record(raw, id, videos[id] ?? made.cut, { take: read.take(raw, id) })) }, { uploads, reply: 'Cut.' });
        if (sent.body?.ok !== true) throw new Error(`Not finished: ${sent.text}`);
        last = sent.body;
      }
      return last;
    },
    /** Everything up to the finished videos. */
    async toVideos(hooks = plan.hooks.map((hook) => hook.id)) {
      await kit.write();
      await kit.connectFal();
      const { run } = await kit.filmed(hooks);
      if (run.status !== 'succeeded') throw new Error(`Not filmed: ${run.error}`);
      await kit.finish(hooks);
    },
    /** What the form of Launch sends, with what is there to choose. */
    async settings(more = {}) {
      const { options } = (await it.page.api('GET', '/api/launch/options')).body;
      return { hooks: [plan.hooks[0].id], profile: options.profiles[0].username, advertiser_id: options.accounts[0].id, countries: ['US'], daily_budget: 20, days: 3, landing_url: 'https://canoe.example/start', mode: 'ad', goal: 'signups', ad_text: 'Answer the phone without lifting a finger.', pixel_id: options.pixels[0]?.id ?? null, ...more };
    },
    /** The videos as the page has them: what its yes says it was to. */
    async seen(hooks) {
      const { creative } = await it.state();
      return Object.fromEntries(creative.videos.filter((video) => hooks.includes(video.hook) && video.sha256).map((video) => [video.hook, video.sha256]));
    },
    async launch(settings, more = {}) {
      return it.page.api('POST', '/api/runs', { task: 'launch-ads', launch: settings, seen: await kit.seen(settings.hooks), ...more });
    },
    async toAds(settings) {
      const { status, body, text } = await kit.launch(settings);
      if (status !== 201) throw new Error(`Not launched: ${status} ${text}`);
      return it.until(body.run.id);
    },
    ask: (body) => it.agent('POST', '/api/asks', body),
    yes: (ask, more = {}) => it.page.api('POST', `/api/asks/${ask.id}`, { approve: true, amount: ask.amount, ...more }),
    /** The launch on file as if everything in it had been done so many hours before. */
    earlier(hours) {
      const past = (at) => new Date(Date.parse(at) - hours * 3_600_000).toISOString();
      const launch = kit.launched();
      for (const one of [launch, ...Object.values(launch.ads)]) for (const key of ['live_since', 'checked_at', 'on_at', 'off_at']) if (one[key]) one[key] = past(one[key]);
      writeFileSync(join(it.ws, 'launch/launch.json'), JSON.stringify(launch));
    },
    /** Their process ends at once, as in a fall of the server. The next request starts another. */
    async kill(signal = 'SIGKILL') {
      const one = it.gate.people.awake().find((other) => other.id === it.id);
      if (!one?.pid) throw new Error('There is no process to stop.');
      process.kill(one.pid, signal);
      for (let turn = 0; turn < 600 && it.gate.people.awake().some((other) => other.pid === one.pid); turn += 1) await pause(50);
    },
    /** Asks until the process answers again. */
    async back(ms = 20_000) {
      for (const end = Date.now() + ms; Date.now() < end; await pause(150)) {
        const { status, body } = await it.page.api('GET', '/api/state').catch(() => ({ status: 0 }));
        if (status === 200) return body;
      }
      throw new Error('It never came back.');
    },
    /** Waits for something of the server to be so, without asking it anything. */
    async when(there, what, ms = 20_000) {
      for (const end = Date.now() + ms; !there(); await pause(5)) if (Date.now() > end) throw new Error(`It never came: ${what}`);
    },
    /** The real page over this server. It looks again only when told, so what it shows meanwhile is what a tab shows between two looks. */
    async open(view = null) {
      const { openPage } = await import('../web-page/page.mjs');
      const sent = [];
      const page = await openPage({
        token: it.page.token,
        host: '127.0.0.1',
        hurry: 12,
        async serve(to, { method = 'GET', headers = {}, body } = {}) {
          const answer = await it.page.ask(method, to, { headers, body });
          const text = await answer.text();
          if (method !== 'GET') sent.push({ to: `${method} ${to}`, body: typeof body === 'string' ? JSON.parse(body) : null, status: answer.status, said: text });
          return new Response(text, { status: answer.status });
        },
      });
      page.sent = sent;
      if (view) await page.go(view);
      return page;
    },
    /** Something done at Upload-Post by hand, outside of OpenAdStudio: its MCP asked straight with their key. */
    async byHand(tool, args) {
      const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `ApiKey up-key-${who}` };
      const post = (more, body) => fetch(it.world.env.OPENADSTUDIO_UPLOAD_POST_MCP, { method: 'POST', headers: { ...headers, ...more }, body: JSON.stringify({ jsonrpc: '2.0', ...body }) });
      const hello = await post({}, { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'hand', version: '1' } } });
      const session = hello.headers.get('mcp-session-id');
      const said = await post(session ? { 'mcp-session-id': session } : {}, { id: 2, method: 'tools/call', params: { name: tool, arguments: args } });
      return JSON.parse((await said.text()).replace(/^event:.*\ndata: /, '')).result;
    },
  };
  return kit;
}
