// What the program that draws asks of OpenAdStudio on the web (server/helper/client.mjs): its ticket, its few calls, and the big files that
// come and go whole over a connection that drops. The server is a stand-in on this computer.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { dir, sweep } from './fixtures/web-helper/sealed.mjs';

const { Over, addressOf, bringFile, createClient, putFile, readTicket, sendFiles, why } = await import('../server/helper/client.mjs');
const { canProxy, proxyHere } = await import('../server/helper/proxy.mjs');
const { newTicket, standIn } = await import('./fixtures/web-helper/stand-in.mjs');
const { UserError } = await import('../server/workspace.mjs');

const servers = [];
after(async () => {
  for (const server of servers) await server.close();
  sweep();
});
/** Something of our own that answers on a free port, closed at the end whatever happens. */
async function answering(handler) {
  const server = createServer(handler);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const close = () => new Promise((done) => {
    server.closeAllConnections();
    server.close(done);
  });
  servers.push({ close });
  return { url: `http://127.0.0.1:${server.address().port}`, close };
}

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const now = async () => {};
/** A made-up film: not the same byte twice in a row, so a piece in the wrong place is seen. */
const film = Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * 7 + (i >> 8)) % 251));
let count = 0;
const scratch = () => {
  const folder = join(dir, `client-${(count += 1)}`);
  mkdirSync(folder, { recursive: true });
  return folder;
};
/** A server with a business of nothing but a film, and the client of one piece of work there. */
async function world(options = {}) {
  const root = scratch();
  mkdirSync(join(root, 'creative', 'assets'), { recursive: true });
  writeFileSync(join(root, 'inputs.json'), '{}');
  writeFileSync(join(root, 'creative', 'assets', 'take-abc.mp4'), film);
  const server = await standIn({ root, ...options });
  servers.push(server);
  const { ticket, job } = server.begin(options.task ?? 'finish-creatives', { options: { hooks: ['a'], draw: [] }, films: [{ id: 'a', path: 'creative/assets/take-abc.mp4' }], ...options.job });
  return { root, server, job, ticket, to: scratch(), client: createClient({ base: server.url, ticket, about: '0.3.0; macOS; ffmpeg 9.1; whisper yes; chrome yes', wait: now }) };
}
const refuses = (work, words) => assert.rejects(work, (error) => error instanceof UserError && words.test(error.message) || assert.fail(`${error?.message} is not ${words}`));

test('the address is the one it was told, over https, or http on this same computer, and with none it asks for it', () => {
  // It comes with the work: a ticket never goes to an address nobody said.
  for (const none of [{}, { OPENADSTUDIO_URL: '  ' }]) assert.throws(() => addressOf(none), (error) => error instanceof UserError && /^The address of OpenAdStudio is missing here\. Call work of openadstudio-web again and do what it says: nothing you wrote is lost\.$/.test(error.message));
  assert.equal(addressOf({ OPENADSTUDIO_URL: ' https://ads.example.com/ ' }), 'https://ads.example.com');
  assert.equal(addressOf({ OPENADSTUDIO_URL: 'https://example.com/openads/' }), 'https://example.com/openads');
  assert.equal(addressOf({ OPENADSTUDIO_URL: 'http://127.0.0.1:47000' }), 'http://127.0.0.1:47000');
  for (const bad of ['http://ads.example.com', 'ftp://example.com', 'https://me:secret@example.com', 'example.com']) assert.throws(() => addressOf({ OPENADSTUDIO_URL: bad }), UserError, bad);
});

test('a ticket is told from the id of a run, which an agent may hand over instead', () => {
  const ticket = newTicket();
  assert.equal(readTicket(` ${ticket}\n`), ticket);
  for (const bad of ['', 'run-1234', 'c2f0d3', `${ticket}x`, null]) assert.throws(() => readTicket(bad), /That is not a ticket/);
});

test('every call says its ticket and what this computer has, and the address of a file is given neither', async () => {
  for (const kind of ['gateway', 'bucket']) {
    const { server, client, ticket, to } = await world({ kind });
    const { films } = await client.job();
    await client.bring(films[0], join(to, 'a.mp4'));
    assert.deepEqual(readFileSync(join(to, 'a.mp4')), film);
    const [asked, brought] = server.log;
    assert.equal(asked.headers['x-openads-ticket'], ticket);
    assert.equal(asked.headers['x-openads-helper'], '0.3.0; macOS; ffmpeg 9.1; whisper yes; chrome yes');
    assert.equal(brought.what, 'get');
    assert.equal(brought.headers['x-openads-ticket'], undefined);
    assert.equal(brought.headers['x-openads-helper'], undefined);
    assert.deepEqual(readdirSync(to), ['a.mp4'], 'no half file is left');
  }
});

test('a film goes on from where the connection dropped, as many times as it drops', async () => {
  const cuts = [70_000, 1, 90_000, 40_000, 5_000, 20_000];
  const { server, client, to } = await world({ trouble: (what) => (what === 'get' ? cuts.shift() : null) });
  const { films } = await client.job();
  await client.bring(films[0], join(to, 'a.mp4'));
  assert.equal(sha(readFileSync(join(to, 'a.mp4'))), sha(film));
  const froms = server.log.filter((one) => one.what === 'get').map((one) => one.from);
  assert.deepEqual(froms, [0, 70_000, 70_001, 160_001, 200_001, 205_001, 225_001]);
});

test('what came before is gone on with after the helper is closed, and only when it is of the same film', async () => {
  const { server, client, to } = await world();
  const { films } = await client.job();
  const file = join(to, 'a.mp4');
  writeFileSync(`${file}.${sha(film).slice(0, 12)}.part`, film.subarray(0, 120_000));
  writeFileSync(`${file}.000000000000.part`, 'another film');
  await client.bring(films[0], file);
  assert.equal(server.log.at(-1).from, 120_000);
  assert.equal(sha(readFileSync(file)), sha(film));
});

test('a film that arrives wrong is asked for again once, and then said', async () => {
  const { client, to } = await world();
  const { films } = await client.job();
  // Half of it was of something else: the whole does not have the right hash, and is brought again from the start.
  const file = join(to, 'a.mp4');
  writeFileSync(`${file}.${sha(film).slice(0, 12)}.part`, Buffer.alloc(100_000, 7));
  await client.bring(films[0], file);
  assert.equal(sha(readFileSync(file)), sha(film));
  await refuses(client.bring({ ...films[0], sha256: '0'.repeat(64) }, join(to, 'b.mp4')), /b\.mp4 arrived damaged twice/);
  assert.ok(!existsSync(join(to, 'b.mp4')));
  // Longer than it was said to be.
  await refuses(client.bring({ ...films[0], bytes: 1000 }, join(to, 'c.mp4')), /c\.mp4 could not be brought/);
});

test('no more is brought than a file of OpenAdStudio has, nor than there is room for', async () => {
  let asked = 0;
  const endless = await answering((_req, res) => {
    asked += 1;
    const more = () => {
      while (!res.destroyed && res.write(Buffer.alloc(64 * 1024)));
    };
    res.writeHead(200).on('drain', more);
    more();
  });
  const to = scratch();
  const bring = (file, options) => bringFile({ url: `${endless.url}/logo.png`, bytes: null, sha256: null, ...file }, join(to, 'logo.png'), { wait: now, ...options });
  await refuses(bring({ bytes: 40e12, sha256: '0'.repeat(64) }), /^logo\.png is said to have 40,000,000 MB, more than 210 MB, the most a file of OpenAdStudio has, so it was not brought\. Tell whoever runs OpenAdStudio\.$/);
  await refuses(bring({ bytes: 150e6, sha256: '0'.repeat(64) }, { free: () => 200e6 }), /^There is no room on this computer for logo\.png, which has 150 MB: 200 MB are free\. Make room and call the same tool again\.$/);
  assert.equal(asked, 0, 'neither is asked for');
  await refuses(bring({}, { most: 2e6 }), /^logo\.png goes on for more than 2 MB, the most a file of OpenAdStudio has/);
  assert.equal(asked, 1, 'and that one once');
  assert.deepEqual(readdirSync(to), [], 'nothing of it stays on the disk');
});

test('a proxy that is set is gone through, and where that cannot be it is what is said', () => {
  assert.equal(proxyHere({}), null);
  const office = 'http://ana:secret@proxy.office:8080';
  const there = proxyHere({ HTTPS_PROXY: office, NO_PROXY: 'intranet', PATH: '/bin' }, '22.23.5');
  assert.deepEqual([there.name, there.used, there.why], ['HTTPS_PROXY', false, null]);
  assert.deepEqual([there.env.NODE_USE_ENV_PROXY, there.env.HTTPS_PROXY, there.env.NO_PROXY, there.env.PATH], ['1', office, 'intranet,localhost,127.0.0.1,::1', '/bin']);
  // As many write it: Node would not start with it.
  assert.equal(proxyHere({ https_proxy: 'proxy.office:8080' }, '24.5.0').env.https_proxy, 'http://proxy.office:8080');
  assert.deepEqual(proxyHere({ HTTPS_PROXY: office, NODE_USE_ENV_PROXY: '1' }), { name: 'HTTPS_PROXY', used: true, env: null, why: null });
  assert.match(proxyHere({ HTTPS_PROXY: 'socks5://127.0.0.1:9' }, '24.5.0').why, /^Node cannot go through one of that kind/);
  for (const [version, can] of [['20.19.0', false], ['22.20.0', false], ['22.21.0', true], ['24.4.1', false], ['24.5.0', true], ['26.0.0', true]]) assert.equal(canProxy(version), can, version);

  const lost = Object.assign(new Error('fetch failed'), { cause: Object.assign(new Error('getaddrinfo ENOTFOUND openadstudio.example.com'), { code: 'ENOTFOUND' }) });
  const said = (env, error = lost, address = 'https://openadstudio.example.com') => {
    const before = { ...process.env };
    Object.assign(process.env, env);
    try {
      return why(error, address);
    } finally {
      for (const name of Object.keys(env)) if (before[name] === undefined) delete process.env[name];
    }
  };
  assert.equal(said({}), 'its name was not found: this computer may be offline');
  assert.equal(said({ HTTPS_PROXY: 'socks5://ana:secret@127.0.0.1:9' }), `this computer goes out through a proxy, said in HTTPS_PROXY, and ${canProxy() ? 'Node cannot go through one of that kind: it takes an address that starts with http://' : proxyHere({ HTTPS_PROXY: 'x' }).why}`);
  const cut = Object.assign(new Error('fetch failed'), { cause: new Error('Request was cancelled.') });
  assert.equal(said({ HTTPS_PROXY: office, NODE_USE_ENV_PROXY: '1' }, cut), 'the proxy of this computer, the one HTTPS_PROXY says, did not let it through');
  assert.equal(said({ HTTPS_PROXY: office }, lost, 'http://127.0.0.1:47001/x'), 'its name was not found: this computer may be offline', 'what is on this computer has nothing to do with it');
});

test('an address that is over is asked for again, and a film that is gone is said', async () => {
  let short = -1000;
  const { client, to } = await world({ job: { short: () => Date.now() + short } });
  const first = (await client.job()).films[0];
  let fresh = 0;
  await client.bring(first, join(to, 'a.mp4'), {
    fresh: async () => {
      fresh += 1;
      short = 60_000;
      return (await client.job()).films[0].url;
    },
  });
  assert.equal(fresh, 1);
  assert.equal(sha(readFileSync(join(to, 'a.mp4'))), sha(film));
  await refuses(client.bring({ ...first, url: `${first.url}x` }, join(to, 'b.mp4')), /b\.mp4 could not be brought \(it answered 403\)/);
});

test('an address that is not safe to open is not opened', async () => {
  const { client, to } = await world();
  await refuses(client.bring({ url: 'http://files.example.com/a.mp4', bytes: 1, sha256: null }, join(to, 'a.mp4')), /not safe to open/);
  const far = createClient({ base: 'https://openadstudio.example.com', ticket: newTicket(), wait: now });
  await refuses(far.bring({ url: 'http://127.0.0.1:47001/a.mp4', bytes: 1, sha256: null }, join(to, 'a.mp4')), /not safe to open/);
});

test('files go to both kinds of address with their exact length and type, and never the ticket', async () => {
  for (const kind of ['gateway', 'bucket']) {
    const { root, server, client, job, to } = await world({ kind });
    const [video, still] = [join(to, 'my video.mp4'), join(to, 'still.jpg')];
    writeFileSync(video, film);
    writeFileSync(still, film.subarray(0, 5000));
    const files = [{ path: 'creative/out/a.mp4', file: video, type: 'video/mp4' }, { path: 'creative/out/a.jpg', file: still, type: 'image/jpeg' }];
    const sent = new Map();
    const uploads = await sendFiles(client, files, { sent, wait: now });
    assert.deepEqual(uploads.map((one) => one.path), ['creative/out/a.mp4', 'creative/out/a.jpg']);
    for (const put of server.log.filter((one) => one.what === 'put')) {
      assert.equal(put.headers['x-openads-ticket'], undefined);
      assert.equal(put.headers['transfer-encoding'], undefined);
    }
    assert.deepEqual(await client.send({ files: {}, uploads, reply: '', done: false }), { ok: true, text: '', problems: [] });
    assert.equal(sha(readFileSync(join(root, 'creative', 'out', 'a.mp4'))), sha(film));
    // The same again: OpenAdStudio has them, so nothing is sent and nothing is named.
    const puts = server.log.filter((one) => one.what === 'put').length;
    assert.deepEqual(await sendFiles(client, files, { wait: now }), []);
    assert.equal(server.log.filter((one) => one.what === 'put').length, puts);
    assert.equal(job.sent.length, 1);
  }
});

test('a file whose address ended, or whose connection dropped, is sent again to a new one', async () => {
  const troubles = ['drop', { status: 403, body: '<Error><Message>Request has expired</Message></Error>' }, { status: 500 }];
  const { root, server, client, to } = await world({ kind: 'bucket', trouble: (what) => (what === 'put' ? troubles.shift() : null) });
  const video = join(to, 'a.mp4');
  writeFileSync(video, film);
  const uploads = await sendFiles(client, [{ path: 'creative/out/a.mp4', file: video, type: 'video/mp4' }], { wait: now });
  assert.equal(server.log.filter((one) => one.what === 'put').length, 4);
  assert.equal(server.log.filter((one) => one.what === 'POST /helper/uploads').length, 4);
  assert.equal((await client.send({ files: {}, uploads, reply: '', done: true })).ok, true);
  assert.equal(sha(readFileSync(join(root, 'creative', 'out', 'a.mp4'))), sha(film));
});

test('one that never gets there is said, with why', async () => {
  const { client, to } = await world({ trouble: (what) => (what === 'put' ? { status: 507, body: '<Message>No room left.</Message>' } : null) });
  const video = join(to, 'a.mp4');
  writeFileSync(video, film);
  await refuses(sendFiles(client, [{ path: 'creative/out/a.mp4', file: video, type: 'video/mp4' }], { wait: now, tries: 2 }), /a\.mp4 could not be sent \(No room left\.\)/);
});

test('a store that says no while the file is still on its way ends it at once', async () => {
  const { url } = await answering((req, res) => res.writeHead(403, { connection: 'close' }).end('<Error><Message>Not yours.</Message></Error>'));
  const big = join(scratch(), 'big.mp4');
  writeFileSync(big, Buffer.alloc(8_000_000, 1));
  // Its words come, or the line is cut before they can be read. Either way another address is asked for (sendFiles).
  await assert.rejects(putFile({ url: new URL(`${url}/a`) }, big), (error) => (error.ended === true && error.message === 'Not yours.') || ['EPIPE', 'ECONNRESET'].includes(error.code));
});

test('a ticket that is over is said once and never asked with again', async () => {
  const { client, job } = await world();
  job.over = 'They stopped this on the dashboard.';
  await assert.rejects(client.job(), (error) => error instanceof Over && /They stopped this on the dashboard\. Its ticket is not good any more\./.test(error.message) && !error.unheard);
});

test('busy and starting are waited for; what is wrong is said in OpenAdStudio’s own words', async () => {
  const answers = [{ status: 429, headers: { 'retry-after': '7' } }, { status: 503, body: { error: 'Starting.' } }];
  const waited = [];
  const root = scratch();
  writeFileSync(join(root, 'inputs.json'), '{}');
  const server = await standIn({ root, trouble: () => answers.shift() ?? null });
  servers.push(server);
  const { ticket } = server.begin('finish-creatives', { options: { hooks: [], draw: [] } });
  const client = createClient({ base: server.url, ticket, wait: async (ms) => void waited.push(ms) });
  assert.equal((await client.job()).job.task, 'finish-creatives');
  assert.equal(waited[0], 7000);
  assert.equal(waited.length, 2);
  await refuses(client.places([{ path: 'business.json', bytes: 1, sha256: 'x', type: 'video/mp4' }]), /This work may not write business\.json/);
});

test('what does not answer is said with the address, and what answers something else too', async () => {
  // A port that somebody had a moment ago: nobody is behind it.
  const gone = await answering(() => {});
  await gone.close();
  const none = createClient({ base: gone.url, ticket: newTicket(), wait: now });
  await refuses(none.job(), new RegExp(`^OpenAdStudio does not answer at ${gone.url.replaceAll('.', '\\.')} \\(nothing answers there\\)\\. Look at the connection and call the same tool again: nothing is lost\\.$`));
  const other = await answering((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Hello</h1>'));
  await refuses(createClient({ base: other.url, ticket: newTicket(), wait: now }).job(), /^What answers at http:\S+ is not OpenAdStudio\. Call status of openadstudio-web, and tell them if it does not answer either\.$/);
});

test('what was sent and whose answer was lost is known when the work turns out to be over', async () => {
  let lost = true;
  const { client, job } = await world({ trouble: (what) => (what === 'after POST /helper/send' && lost ? ((lost = false), 'drop') : null) });
  await assert.rejects(client.send({ files: {}, uploads: [], reply: 'Done.', done: true }), (error) => error instanceof Over && error.unheard === true);
  assert.equal(job.sent.length, 1);
});

test('only the send that ends the work can say that it was sent: a Stop after any other lost answer is a Stop', async () => {
  for (const ask of [
    (client) => client.places([{ path: 'creative/out/quiet-phone.mp4', bytes: 1, sha256: 'x', type: 'video/mp4' }]),
    (client) => client.send({ files: {}, uploads: [], reply: '', done: false }),
  ]) {
    let lost = true;
    const { client, job } = await world({
      trouble: (what) => {
        if (!what.startsWith('after ') || !lost) return null;
        lost = false;
        job.over = 'They stopped this on the dashboard.';
        return 'drop';
      },
    });
    await assert.rejects(ask(client), (error) => error instanceof Over && /They stopped this/.test(error.message) && !error.unheard);
  }
});

test('a line of the page answered after the work was ended says nothing against it, and one after a refusal does', async () => {
  let hold;
  const { client, job } = await world({ trouble: (what) => (what === 'POST /helper/say' ? hold : null) });
  // It is on its way when what ends the work is sent, and is answered last: that the work is over.
  let answer;
  hold = new Promise((done) => (answer = done));
  const line = client.say('Sending one file.');
  assert.equal((await client.send({ files: {}, uploads: [], reply: 'Done.', done: true })).ok, true);
  answer(null);
  assert.equal(await line, false);
  assert.equal(await client.say('Late.'), false);
  assert.deepEqual(job.said, [], 'and nothing more is said of it');

  const { client: other, job: open } = await world({});
  open.refuse = () => ['Not like this.'];
  assert.equal((await other.send({ files: {}, uploads: [], reply: 'Done.', done: true })).ok, false);
  open.stop = true;
  assert.equal(await other.say(), true, 'it goes on, so Stop is heard again');
});

test('stopping ends a download and what is waited for at once', async () => {
  const { client, to } = await world({ trouble: (what) => (what === 'get' ? 1000 : null) });
  const { films } = await client.job();
  const stop = new AbortController();
  const work = bringFile({ ...films[0], url: films[0].url }, join(to, 'a.mp4'), { signal: stop.signal, wait: (ms, signal) => new Promise((done, end) => signal.addEventListener('abort', () => end(signal.reason))) });
  setTimeout(() => stop.abort(new UserError('Stopped.')), 60);
  await refuses(work, /^Stopped\.$/);
});
