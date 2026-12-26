// What the tests of the files share (test/web-files*.test.mjs). One process is in turn that of a person on the server and
// the helper on their computer; Upload-Post, fal, the bucket and the gateway are stand-ins on this computer that check what
// they are given. Nothing goes out and nothing is paid.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach } from 'node:test';
import { promisify } from 'node:util';

/** Sets all of it up and takes it down after the tests of the file that calls it. */
export async function filesWorld() {
  const { startServices } = await import('../../../scripts/fake-services.mjs');
  const scratch = mkdtempSync(join(tmpdir(), 'openadstudio-web-files-'));
  const world = await startServices({ folder: join(scratch, 'world'), filmSeconds: 3600 });
  Object.assign(process.env, world.env, { OPENADSTUDIO_HOME: scratch, OPENADSTUDIO_BRAND: 'off', OPENADSTUDIO_CARDS: 'plain', OPENADSTUDIO_HYPERFRAMES: join(scratch, 'none') });
  for (const name of ['FAL_KEY', 'UPLOAD_POST_API_KEY', 'OPENADSTUDIO_WHISPER_MODEL']) delete process.env[name];
  const realFetch = globalThis.fetch;
  /**
   * What a test changes while it runs. `filming`: fal films in no time, except while it is false. `noFilm`: what fal answers
   * when the file of a film is asked for, when it is not the film. `reach`: looks at whatever leaves, `(url, init)`, and
   * answers in its place or changes it by giving another `[url, init]`.
   */
  const play = { filming: true, noFilm: null, reach: null };
  // Only what stands in on this computer is reached.
  globalThis.fetch = async (url, init) => {
    const seen = play.reach ? await play.reach(url, init) : null;
    if (seen instanceof Response) return seen;
    const [to, how] = seen ?? [url, init];
    if (new URL(to).hostname !== '127.0.0.1') throw new Error(`Nothing goes out in a test: ${to}`);
    if (play.noFilm && String(to).endsWith('/film.mp4')) return new Response('', { status: play.noFilm });
    return realFetch(to, how);
  };

  const studio = await import('../../../server/studio.mjs');
  const files = await import('../../../server/files.mjs');
  const { PATIENCE, submissionKey } = await import('../../../server/fal.mjs');
  const { PATIENCE: STORAGE } = await import('../../../server/storage.mjs');
  const { sketchKey, takeKey } = await import('../../../server/script.mjs');
  const { readJson, setSecret, writeJson } = await import('../../../server/config.mjs');
  const { probe, videoTools } = await import('../../../server/media.mjs');
  const { UserError, workspaceDir } = await import('../../../server/workspace.mjs');
  const tools = await videoTools({ refresh: true });
  const needs = { skip: tools.ok ? false : 'ffmpeg is not installed' };
  PATIENCE.ms = 10;
  STORAGE.ms = 5;

  const PERSON = { ana: '3f9c1a2b7d10', ben: 'a0b1c2d3e4f5' };
  const KEY = Buffer.alloc(32, 7).toString('base64url');
  const ENV = ['OPENADSTUDIO_CLOUD', 'OPENADSTUDIO_HELPER', 'OPENADSTUDIO_URL', 'OPENADSTUDIO_PERSON', 'OPENADSTUDIO_KEY', 'OPENADSTUDIO_FILES_KEY', 'OPENADSTUDIO_STORAGE', 'OPENADSTUDIO_QUOTA_GB', ...Object.keys(world.r2).filter((name) => name !== 'OPENADSTUDIO_STORAGE')];
  const homes = {};
  let gateway;
  const camera = setInterval(() => play.filming && world.films(), 20);
  /** Which test this is: fal remembers what it filmed in the ones before, so every test has scenes of its own. */
  let nth = 0;

  before(async () => {
    gateway = createServer((req, res) => {
      const text = req.url.replace(/^\/files\//, '');
      files.serveSigned(req, res, text, { keyOf: () => KEY, folderOf: (person) => homes[person] }).catch(() => res.destroy());
    });
    await new Promise((done) => gateway.listen(0, '127.0.0.1', done));
  });
  beforeEach(() => {
    nth += 1;
    Object.assign(play, { filming: true, noFilm: null, reach: null });
    world.clear();
    for (const who of ['ana', 'ben']) world.person({ id: who, fal: 'ready' });
    for (const id of Object.values(PERSON)) homes[id] = mkdtempSync(join(scratch, 'home-'));
    homes.helper = mkdtempSync(join(scratch, 'helper-'));
  });
  afterEach(() => {
    for (const name of ENV) delete process.env[name];
  });
  after(async () => {
    clearInterval(camera);
    globalThis.fetch = realFetch;
    await new Promise((done) => gateway.close(done));
    await world.close();
    rmSync(scratch, { recursive: true, force: true });
  });

  /** This process is the one of that person on the server, with their fal. */
  function online(who = 'ana', { storage = 'disk', fal = who, ...more } = {}) {
    for (const name of ENV) delete process.env[name];
    Object.assign(process.env, { OPENADSTUDIO_HOME: homes[PERSON[who]], OPENADSTUDIO_CLOUD: '1', OPENADSTUDIO_URL: `http://127.0.0.1:${gateway.address().port}`, OPENADSTUDIO_PERSON: PERSON[who], OPENADSTUDIO_KEY: KEY, OPENADSTUDIO_FILES_KEY: KEY, OPENADSTUDIO_STORAGE: storage, ...(storage === 'r2' ? world.r2 : {}), ...more });
    if (fal) setSecret('fal_api_key', `fal-key-${fal}`);
  }
  /** This process is the helper on that person's computer, in a folder of its own. */
  function helper() {
    for (const name of ENV) delete process.env[name];
    Object.assign(process.env, { OPENADSTUDIO_HOME: homes.helper, OPENADSTUDIO_HELPER: '1' });
  }

  const sha = (data) => createHash('sha256').update(data).digest('hex');
  /** A scene of six seconds, the shortest that can be filmed, for a business that does not exist. */
  const scene = (id, change = {}) => ({
    id,
    name: `The ${id}`,
    idea: 'Nobody calls the barber any more, and she likes it.',
    seconds: 6,
    people: [
      { id: 'ana', name: 'Ana', who: 'Woman aged 34, short dark hair, plain green shirt.', voice: 'a warm alto' },
      { id: 'friend', name: 'Her friend', who: 'Man aged 35.', voice: 'a curious tenor', unseen: true },
    ],
    place: `The kitchen of the ${id} one, number ${nth}.`,
    light: 'Soft daylight from a window.',
    lines: [
      { who: 'ana', say: 'My phone has been quiet all day.', from: 0, to: 1.7, how: 'pleased', key: 'quiet' },
      { who: 'friend', say: 'So who books people in?', from: 1.8, to: 3 },
      { who: 'ana', say: 'They do, on Slotly.', from: 3.1, to: 4.4 },
    ],
    action: [{ from: 4.4, to: 6, what: 'She smiles and looks out of the window.' }],
    stage: {
      set: { kind: 'room', wall: `#${sha(id).slice(0, 6)}`, floor: '#6B5646', size: [4, 2.8, 4] },
      people: [{ id: 'ana', at: [0, 0, 0], turn: 0, pose: 'stand', skin: '#DDAE86', hair: 'short', top: '#2F6B4A', bottom: '#2A2D35', moves: [{ from: 0, to: 0, do: 'look', target: 'camera' }] }],
      things: [],
      camera: [{ at: 0, on: 'ana', shot: 'close', angle: 0 }],
    },
    cards: { title: 'Slotly', items: [{ on: 'Slotly', title: 'They book', line: 'From your link' }] },
    end: { title: 'Fewer calls.', second: 'More haircuts.', button: 'Start free', url: 'slotly.example' },
    ...change,
  });
  const planOf = (...hooks) => ({ kind: 'acted', version: 3, test: { pattern_id: null, statement: 'A phone that never rings', metric: 'Signups' }, modelled_on: null, concept: 'A phone that never rings.', language: 'en', hooks, caption: 'The phone stopped ringing.', landing_url: 'https://slotly.example/', call_to_action: 'SIGN_UP', needs: [], notes: [] });
  const file = (...name) => join(studio.creativeDir(), ...name);
  const read = (...name) => readJson(file(...name));
  /** A plan of these scenes on file, for whoever this process is now. */
  function save(...hooks) {
    writeJson(join(workspaceDir(), 'business.json'), { name: 'Slotly', one_liner: 'A booking page for barbers.' });
    writeJson(file('plan.json'), planOf(...hooks));
    return studio.readPlan().plan;
  }
  const hookOf = (id) => studio.readPlan().plan.hooks.find((hook) => hook.id === id);
  const takeOf = (id) => takeKey(studio.readPlan().plan, hookOf(id));
  const ledger = () => read('ledger.json')?.entries ?? [];
  const attempts = () => ({ attempts: {}, jobs: {}, sent: {}, ...read('assets', 'attempts.json') });
  /** What fal was asked to film for somebody since `from`, and what of it is paid. */
  const jobsOf = (who = 'ana') => world.state().people[who].fal.jobs;
  const asks = (what, who = 'ana') => world.calls({ service: 'fal', what, person: who }).length;

  // ---------------------------------------------------------------- what a person's computer makes

  // Not through OpenAdStudio: in the web version it starts nothing.
  const ffmpeg = (args) => promisify(execFile)(process.env.OPENADSTUDIO_FFMPEG || 'ffmpeg', ['-y', '-loglevel', 'error', ...args]);
  const made = new Map();
  /** A video as ffmpeg makes it, made once for each shape of it. */
  async function video({ width = 1080, height = 1920, seconds = 6, sound = true, start = true, codec = 'libx264', tone = 220 } = {}) {
    const name = `${width}x${height}-${seconds}-${sound}-${start}-${codec}-${tone}.mp4`;
    const out = join(scratch, name);
    if (!made.has(name)) {
      made.set(name, ffmpeg(['-f', 'lavfi', '-i', `testsrc2=s=90x160:r=24:d=${seconds}`, ...(sound ? ['-f', 'lavfi', '-i', `sine=f=${tone}:r=48000:d=${seconds}`] : []), '-vf', `scale=${width}:${height}:flags=neighbor`, '-c:v', codec, ...(codec === 'libx264' ? ['-preset', 'ultrafast'] : []), '-pix_fmt', 'yuv420p', ...(sound ? ['-c:a', 'aac'] : []), ...(start ? ['-movflags', '+faststart'] : []), out]).then(() => readFileSync(out)));
    }
    return made.get(name);
  }
  async function picture(width, height) {
    const name = `${width}x${height}.jpg`;
    if (!made.has(name)) made.set(name, ffmpeg(['-f', 'lavfi', '-i', `testsrc2=s=${width}x${height}:d=1`, '-frames:v', '1', join(scratch, name)]).then(() => readFileSync(join(scratch, name))));
    return made.get(name);
  }
  const sketch = (change = {}) => video({ width: 720, height: 1280, sound: false, ...change });

  /** Announces a file and sends it, as the helper does: the name it is taken by. */
  async function send(path, data, type = path.endsWith('.jpg') ? 'image/jpeg' : 'video/mp4') {
    const { upload, method, url, headers } = await files.uploadFor(join(workspaceDir(), path), { bytes: data.length, type, sha256: sha(data), run: 'run-1' });
    const { 'content-length': _, ...said } = headers;
    const answer = await realFetch(url, { method, headers: said, body: data });
    assert.ok(answer.ok, `${path}: ${answer.status} ${await answer.text()}`);
    return upload;
  }
  /** The drawing of a scene, sent and kept. */
  async function drawn(id, data) {
    const key = sketchKey(hookOf(id));
    return studio.acceptSketch('default', key, await send(`creative/sketch/${key}.mp4`, data ?? (await sketch())));
  }
  /** A scene drawn and filmed: what most of these tests start from. */
  async function filmed(...ids) {
    for (const id of ids) await drawn(id);
    return studio.filmScenes({ cap: 10, hooks: ids });
  }
  /** What the helper sends of a finished scene, with whatever is changed in it. */
  async function cut(id, { folder = 'out', data = null, still = null, cover = null, record = {}, check = {}, without = [] } = {}) {
    const mp4 = data ?? (await video());
    const parts = { [`creative/${folder}/${id}.mp4`]: mp4, [`creative/${folder}/${id}.jpg`]: still ?? (await picture(540, 960)), ...(folder === 'out' ? { [`creative/out/${id}-cover.jpg`]: cover ?? (await picture(1080, 1920)) } : {}) };
    const uploads = {};
    for (const [path, bytes] of Object.entries(parts)) if (!without.includes(path.split('/').at(-1))) uploads[path] = await send(path, bytes);
    const { plan } = studio.readPlan();
    return {
      uploads,
      record: { hook: id, seconds: 6, made_at: new Date().toISOString(), version_hash: studio.versionHash(plan, id), kind: 'acted', shots: [{ id: 'l1', kind: 'scene', who: 'Ana', say: 'My phone has been quiet all day.', start: 0, seconds: 4 }, { id: 'end', kind: 'closing', say: null, start: 4, seconds: 2 }], pieces: [{ at: 0, from: 0, to: 6 }], sha256: sha(mp4), ...record },
      check: check && { hook: id, version_hash: studio.versionHash(plan, id), checked_at: new Date().toISOString(), findings: [], measures: { width: 1080, height: 1920, fps: 24, seconds: 6, still: [], still_share: 0, shots: [{ id: 'l1', kind: 'scene', start: 0, end: 4 }, { id: 'end', kind: 'closing', start: 4, end: 6 }], sound: true, loudness: -14, range: 3, peak: -2, peak_at: 1, silence: [] }, ...check },
    };
  }
  const refusal = (words) => (error) => error instanceof UserError && words.test(error.message);
  const gate = () => gateway.address().port;
  return { world, play, homes, needs, studio, files, realFetch, submissionKey, sketchKey, takeKey, readJson, setSecret, writeJson, probe, UserError, workspaceDir, PERSON, KEY, online, helper, sha, scene, planOf, file, read, save, hookOf, takeOf, ledger, attempts, jobsOf, asks, video, picture, sketch, send, drawn, filmed, cut, refusal, gate };
}
