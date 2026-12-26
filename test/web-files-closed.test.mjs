// The process of a person closed right before each thing it writes: while it films, and while it takes what their agent
// sends. The server is stopped, put to sleep and started again every day, and whatever was half done has to be known then:
// a film paid for is brought and written down once, and a video that came half way is not taken for a finished one.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { filesWorld } from './fixtures/web-files/world.mjs';

const { world, homes, needs, studio, files, writeJson, PERSON, online, sha, scene, file, read, save, takeOf, ledger, attempts, jobsOf, video, drawn, filmed, cut } = await filesWorld();
const root = fileURLToPath(new URL('..', import.meta.url));

/** Counts what is written and stops the process, with no time for anything else, right before the one that is asked for. */
const STOPS = `data:text/javascript,${encodeURIComponent(`
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
let count = 0;
for (const name of ['renameSync', 'rmSync', 'copyFileSync']) {
  const real = fs[name];
  fs[name] = (...args) => {
    count += 1;
    if (count === Number(process.env.CLOSE_AT)) process.kill(process.pid, 'SIGKILL');
    return real(...args);
  };
}
syncBuiltinESMExports();
process.on('exit', () => process.stdout.write('\\n' + count));
`)}`;

/** Runs `work` (the body of a function that has \`studio\`) in a process like the ones the server starts: what it said, how many things it wrote and whether it was closed. */
function alone(work, at = 0) {
  const home = homes[PERSON.ana];
  const program = `const studio = await import(${JSON.stringify(join(root, 'server/studio.mjs'))});
    const said = await (async () => { ${work} })().then((value) => ({ value }), (error) => ({ error: error.message }));
    process.stdout.write(JSON.stringify(said));
    process.exit(0);`;
  return new Promise((done) => {
    const child = spawn(process.execPath, ['--permission', `--allow-fs-read=${root}`, `--allow-fs-read=${home}`, `--allow-fs-write=${home}`, '--import', STOPS, '--input-type=module', '-e', program], { cwd: root, env: { ...process.env, CLOSE_AT: String(at), NODE_OPTIONS: '', NODE_TEST_CONTEXT: 'child' }, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.on('close', (code, signal) => {
      const [said, wrote] = out.split('\n');
      done(signal ? { closed: true } : { ...JSON.parse(said), wrote: Number(wrote) });
    });
  });
}

const FILM = 'return studio.filmScenes({ cap: 10 });';

for (const storage of ['disk', 'r2']) {
  test(`closed right before anything it writes while it films, a film is paid once and written down once (${storage})`, needs, async () => {
    online('ana', { storage });
    world.person({ id: 'ana', fal: 'ready', credit: 1000 });
    save(scene('whole'));
    await drawn('whole');
    const { value, wrote } = await alone(FILM);
    assert.deepEqual(value, { filmed: ['whole'], spent_usd: 0.96 });
    assert.ok(wrote > 12, String(wrote));

    const doubts = [];
    for (let at = 1; at <= wrote; at += 1) {
      const id = `at${at}`;
      save(scene(id));
      await drawn(id);
      const had = jobsOf().length;
      const take = file('assets', `take-${takeOf(id)}.mp4`);
      assert.equal((await alone(FILM, at)).closed, true, id);
      const said = [];
      while (!files.kept(take) && said.length < 4) said.push(await alone(FILM));
      // Nobody has to press anything for what was left half way: it is looked for when their page is opened.
      await studio.bringTakes('default');
      const doubt = said.filter(({ error }) => /may be paid for already\. Nothing was asked this time/.test(error ?? '')).length;
      if (doubt) doubts.push(at);
      const story = JSON.stringify({ at, said, attempts: attempts() });
      const paid = ledger().filter((entry) => entry.versions.includes(id));
      assert.ok(files.kept(take), story);
      assert.equal(jobsOf().length - had, 1 + doubt, `asked of fal once, and again only by the yes that came after they were told: ${story}`);
      assert.deepEqual(paid.map((entry) => [entry.kind, entry.usd]), [['take', 0.96]], `in the ledger once: ${story}`);
      assert.deepEqual(attempts().jobs, {}, `no job is left held: ${story}`);
    }
    // The one moment nobody can know it: fal has taken it and nothing of that is written yet. It is told, never paid again by itself.
    assert.equal(doubts.length, 1, JSON.stringify(doubts));
  });

  test(`closed right before anything it writes while a video is taken, nothing is told as finished that is not (${storage})`, needs, async () => {
    online('ana', { storage });
    const names = ['whole', 'closed'];
    save(...names.map((id) => scene(id)));
    await filmed(...names);
    /** A cut like no other: the same video, with a word more after its end. */
    const another = async (word) => Buffer.concat([await video(), Buffer.from([0, 0, 0, 24]), Buffer.from('free'), Buffer.from(String(word).padEnd(16))]);
    /** Sends a cut of a scene, as the helper does, and answers the work of taking it. */
    const sent = async (id, data) => {
      writeJson(join(homes[PERSON.ana], 'sent.json'), await cut(id, { data }));
      return `const { readFileSync } = await import('node:fs');
        return studio.acceptVideo('default', '${id}', JSON.parse(readFileSync(process.env.OPENADSTUDIO_HOME + '/sent.json', 'utf8')));`;
    };
    /** What is told of a scene: null while it is not finished, else the file its record is about, which has to be the one there is. */
    const finished = async (id) => {
      if (!studio.madeVideos().find((one) => one.hook === id)?.current) return null;
      const copy = join(homes[PERSON.ana], 'copy.mp4');
      const hash = sha(readFileSync(await files.bring(file('out', `${id}.mp4`), copy)));
      assert.equal(hash, read('out', `${id}.json`).sha256);
      return hash;
    };
    const first = await another('first');
    const { error, wrote } = await alone(await sent('whole', first));
    assert.equal(error, undefined);
    assert.ok(wrote > 5, String(wrote));
    assert.equal(await finished('whole'), sha(first));
    let last = null;
    for (let at = 1; at <= wrote; at += 1) {
      const data = await another(at);
      const work = await sent('closed', data);
      assert.equal((await alone(work, at)).closed, true, String(at));
      assert.ok([null, last, sha(data)].includes(await finished('closed')), String(at));
      // The helper says once more what it had said, for the answer never came. It is taken, or they are told to send it again; and then it is.
      const again = await alone(work);
      if (again.error) {
        assert.match(again.error, /Send it/, String(at));
        assert.equal((await alone(await sent('closed', data))).error, undefined, String(at));
      }
      last = sha(data);
      assert.equal(await finished('closed'), last, String(at));
    }
    assert.equal(await finished('whole'), sha(first), 'the other one is not touched');
  });
}
