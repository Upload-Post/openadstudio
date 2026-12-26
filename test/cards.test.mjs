import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'openads-cards-test-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
globalThis.fetch = () => {
  throw new Error('A test reached the network.');
};
after(() => rmSync(dir, { recursive: true, force: true }));

const { cardKind, cardSounds, cardsDrawer, cardsPage, cardsScene, drawCards, seenWhole } = await import('../server/cards.mjs');
const { finishFilm, mixFilm, pictureGraph } = await import('../server/finish.mjs');
const { filmKey, networksIn, normalizeActed, takeKey } = await import('../server/script.mjs');
const { chinWhile, cutFilm, soundOf } = await import('../server/shoot.mjs');
const { hasFfmpeg } = await import('../server/media.mjs').then(async (media) => ({ hasFfmpeg: Boolean(await media.videoTools().catch(() => null)) }));

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const example = (change = () => {}) => {
  const raw = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(readFileSync(here('../agent/guides/films.md'), 'utf8'))[1]);
  change(raw.hooks[0], raw);
  const { plan, notes } = normalizeActed(raw);
  return { plan, hook: plan.hooks[0], notes };
};

test('what a card is about is read from its words, in any language of the ads', () => {
  const kinds = {
    video: [{ title: 'Video', line: 'posted' }, { title: 'Our clip', line: 'Post at noon' }, { title: 'El vídeo', line: 'publicado' }],
    post: [{ title: 'Post', line: 'at 9:00' }, { title: 'Publicaciones' }],
    reply: [{ title: 'Replies', line: 'sent' }, { title: '40 comments', line: 'answered' }, { title: 'Respuestas' }, { title: 'Kommentare' }],
    dm: [{ title: 'DMs', line: 'sent' }, { title: 'Mensajes directos' }],
    stats: [{ title: 'Stats', line: 'Post views' }, { title: 'Analytics' }, { title: 'Estadísticas' }],
    calendar: [{ title: 'Tuesday, 10:00', line: 'booked' }, { title: 'Next Friday' }, { title: 'Cita', line: 'martes a las 10' }],
    message: [{ title: 'Reminder', line: 'sent' }, { title: 'Recordatorio' }],
    pay: [{ title: 'Haircut', line: 'paid' }, { title: 'Invoice' }, { title: 'Factura' }],
    done: [{ title: 'Two chairs', line: 'full' }, { title: '' }],
  };
  for (const [kind, cards] of Object.entries(kinds)) for (const card of cards) assert.equal(cardKind(card).kind, kind, `${card.title} / ${card.line}`);
  assert.deepEqual(cardKind({ title: 'TikTok', line: 'Published' }), { kind: 'network', network: 'tiktok' });
  assert.deepEqual(cardKind({ title: 'X', line: 'Published' }), { kind: 'network', network: 'x' });
  assert.equal(cardKind({ title: 'Reply on Instagram', line: 'sent' }).kind, 'reply', 'a card that only names a network is not that network');
  assert.equal(cardKind({ title: 'Haircut', on: 'it reminds them with a text' }).kind, 'message', 'the words said with it, before its second line');
});

test('networks are read by their names, and only the ones the cards can draw stay in a plan', () => {
  assert.deepEqual(networksIn('It posts to YouTube, TikTok and Instagram, 10x faster on x axis'), ['tiktok', 'instagram', 'youtube']);
  assert.deepEqual(networksIn('Post to X and Threads'), ['x', 'threads']);
  assert.deepEqual(networksIn(null), []);
  const { hook } = example((one) => (one.cards.items[0].networks = ['YouTube', 'tiktok', 'MySpace', 7]));
  assert.deepEqual(hook.cards.items[0].networks, ['tiktok', 'youtube']);
  assert.ok(!('networks' in hook.cards.items[1]), 'a card that names none stays as it was');
  const icons = JSON.parse(readFileSync(here('../assets/networks.json'), 'utf8'));
  for (const name of networksIn('tiktok instagram youtube linkedin X facebook threads pinterest bluesky reddit telegram discord')) assert.ok(icons[name]?.d && icons[name].box, name);
});

test('networks on a card change the finished video and never what is filmed', () => {
  const [without, withThem] = [example(), example((one) => (one.cards.items[0].networks = ['tiktok', 'youtube']))];
  assert.equal(takeKey(withThem.plan, withThem.hook), takeKey(without.plan, without.hook));
  assert.notEqual(filmKey(withThem.plan, withThem.hook.id), filmKey(without.plan, without.hook.id));
});

test('the page is told when each card comes, whose it is, where the post went and what is said last', () => {
  const { plan, hook } = example((one) => {
    one.lines[3] = { ...one.lines[3], say: 'Posts, replies, stats. No scrolling.', from: 5, to: 8, key: undefined };
    one.lines[4] = { ...one.lines[4], from: 8.1, to: 9.5 };
    one.cards = { title: 'Slotly', items: [{ on: 'Posts', title: 'Video', line: 'posted' }, { on: 'replies', title: 'Replies' }, { on: 'stats', title: 'Stats' }] };
  });
  const film = finishFilm(plan, hook, { brand: { name: 'Slotly', logo: null } });
  const scene = cardsScene(film, { colour: '#0E9F6E', logo: null, networks: ['tiktok', 'instagram', 'youtube'] });
  assert.deepEqual(scene.brand, { name: 'Slotly', logo: null, color: '#0E9F6E' });
  assert.deepEqual(scene.items.map((item) => [item.kind, item.title, item.line, item.networks?.length ?? 0]), [['video', 'Video', 'posted', 3], ['reply', 'Replies', null, 0], ['stats', 'Stats', null, 0]]);
  assert.equal(scene.ends.text, 'No scrolling.');
  assert.ok(scene.ends.from > scene.items[2].from && scene.ends.to <= scene.to + 0.01);
  assert.ok(scene.from <= scene.items[0].from && scene.to > scene.items[2].from);
  // One network is not "everywhere", and networks with a card each are not said twice.
  assert.ok(!cardsScene(film, { colour: '#000', networks: ['tiktok'] }).items[0].networks);
  film.cards.items[1] = { ...film.cards.items[1], title: 'TikTok' };
  assert.ok(!cardsScene(film, { colour: '#000', networks: ['tiktok', 'youtube'] }).items[0].networks);
});

test('the networks are seen big before anything takes their place, and what follows keeps its order and its time', () => {
  const scene = { from: 2, to: 5.6, items: [{ kind: 'post', from: 2.3, networks: ['tiktok', 'youtube'] }, { kind: 'reply', from: 2.5 }, { kind: 'stats', from: 2.8 }, { kind: 'dm', from: 4.2 }] };
  const times = (one) => seenWhole(one).items.map((item) => Number(item.from.toFixed(2)));
  assert.deepEqual(times(scene), [2.3, 2.76, 2.96, 4.2], 'only what came too soon waits');
  // With little time each still comes after the one before, and the last has a second to be read.
  const short = times({ ...scene, to: 3.8 });
  assert.deepEqual(short, [2.3, 2.5, 2.8, 4.2].map((from, index) => Math.max(from, [2.3, 2.44, 2.62, 2.8][index])));
  // Without networks nothing waits: each comes with its word.
  const plain = { ...scene, items: scene.items.map(({ networks: _, ...item }) => item) };
  assert.equal(seenWhole(plain), plain);
  assert.deepEqual(seenWhole({ ...scene, items: [] }).items, []);
});

test('a card that names two networks is two networks, each with its icon', () => {
  const film = { brand: { name: 'Slotly' }, cards: { from: 2, to: 6, items: [{ title: 'Our clip', line: 'at noon', from: 2.3 }, { title: 'Instagram', line: 'and YouTube', from: 3 }] } };
  const items = (cards) => cardsScene({ ...film, cards: { ...film.cards, ...cards } }, { colour: '#000' }).items;
  assert.deepEqual(items().map((item) => [item.kind, item.title, item.network ?? null]), [['video', 'Our clip', null], ['network', 'Instagram', 'instagram'], ['network', 'YouTube', 'youtube']]);
  assert.ok(items()[2].from > items()[1].from && items()[2].from <= 5);
  // Four things are what fits: with no room for one more, the card stays as it was written.
  const four = [...film.cards.items, { title: 'TikTok', line: null, from: 4 }, { title: 'Stats', line: null, from: 4.5 }];
  assert.equal(items({ items: four }).length, 4);
  // What the line ends on is written, unless it only names a network that has its card by then.
  const ends = (text) => cardsScene({ ...film, cards: { ...film.cards, ends: { text, from: 5, to: 5.4 } } }, { colour: '#000' }).ends;
  assert.deepEqual([ends('and YouTube.').text, ends('YouTube, at noon.').text, ends('No scrolling.').text], ['', 'YouTube, at noon.', 'No scrolling.']);
  assert.equal(ends('and YouTube.').from, 5, 'its moment is still marked');
  // Its own name said again is not another network.
  assert.equal(items({ items: [film.cards.items[0], { title: 'Instagram', line: 'on Instagram', from: 3 }] }).length, 2);
});

test('the cards start under the chin of whoever talks, and never lower than they fit', () => {
  const { plan, hook } = example();
  const film = finishFilm(plan, hook, { brand: { name: 'Slotly', logo: null } });
  const top = (chin) => cardsScene(film, { colour: '#000', chin }).top;
  assert.deepEqual([top(0), top(900), top(1000), top(1400)], [undefined, undefined, 1024, 1098]);
  const chin = chinWhile(hook, film);
  assert.ok(chin > 700 && chin < 1300, String(chin));
  assert.equal(chinWhile({ ...hook, stage: null }, film), 0, 'with no sketch there is nothing to read it from');
  assert.equal(chinWhile(hook, { ...film, cards: null }), 0);
});

test('networks on a card that is not the first are told to the brain, since only the first opens into icons', () => {
  const told = (at) => example((one) => (one.cards.items[at].networks = ['tiktok', 'youtube'])).notes.filter((note) => /networks/.test(note));
  assert.equal(told(0).length, 0);
  assert.match(told(1)[0], /card 2 .*Put that card first/);
});

test('each thing that lands has its sound, inside the time the cards are up and never as loud as a voice', () => {
  const scene = { from: 2, to: 5, items: [{ kind: 'post', from: 2.3, networks: ['tiktok', 'instagram', 'youtube'] }, { kind: 'stats', from: 3 }, { kind: 'dm', from: 3.8 }], ends: { text: 'No scrolling.', from: 4.2, to: 4.6 } };
  const sounds = cardSounds(scene);
  assert.deepEqual(sounds.map((one) => one.kind), ['pop', 'whoosh', 'tick', 'tick', 'tick', 'whoosh', 'climb', 'whoosh', 'pop', 'tick', 'shimmer', 'whoosh', 'pop']);
  assert.ok(sounds.every((one) => one.at >= scene.from && one.at < scene.to && one.loud > 0));
  // With no networks the first thing has a pop like the rest, and nothing sounds for words that are not said.
  assert.deepEqual(cardSounds({ from: 2, to: 4, items: [{ kind: 'calendar', from: 2.3 }] }).map((one) => one.kind), ['pop', 'pop', 'whoosh', 'pop']);
  const film = { frames: 144, fps: 24, filmed: 144, closing: 0, said: [], lines: [], pieces: [{ from: 0, to: 144, at: 0 }], cards: scene };
  const [without, withThem] = [false, true].map((pops) => mixFilm(film, new Float32Array(6 * 48_000 * 2), 48_000, { pops, sounds }));
  assert.ok(without.every((value) => value === 0));
  assert.ok(withThem.every((value) => Math.abs(value) <= 0.05 && Number.isFinite(value)) && withThem.some((value) => Math.abs(value) > 0.004));
});

test('the page holds everything it needs, and nothing of it is loaded from anywhere', () => {
  const page = cardsPage();
  assert.ok(page.includes('window.ICONS={') && page.includes("font-family:'Montserrat ExtraBold'"));
  assert.ok(!page.includes('/*FONTS*/') && !page.includes('/*ICONS*/'));
  // The logo is written inside it too (shoot.mjs logoInPage): the only picture whose address the page is given.
  const loads = /https?:\/\/|@import|<link|src=["'](?!data:|\$\{logo\})/i.exec(page.replace(/xmlns(:\w+)?=["']http[^"']+["']|createElementNS\([^)]*\)|['"]http:\/\/www\.w3\.org\/[^'"]*['"]/g, ''));
  assert.equal(loads && loads.input.slice(loads.index, loads.index + 60), null);
  // Frames are drawn in any order and by several tabs: nothing in it may depend on the clock or on chance.
  const code = page.split('window.ICONS=')[1].split('</script>').slice(1).join('');
  assert.doesNotMatch(code, /Math\.random|Date\.now|new Date|performance\.now|requestAnimationFrame|setTimeout|setInterval/);
  assert.doesNotMatch(page, /@keyframes|transition\s*:/);
  // A script inside it could still ask for an address: the page is told to load nothing at all.
  assert.match(page, /^<!doctype html>\s*<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';/);
  // A layer of its own is drawn a little differently by each tab, so words that stand still would tremble.
  assert.doesNotMatch(page, /will-change/);
});

test('no browser is started by a test, and without one the cards are drawn plain', async () => {
  assert.equal(cardsDrawer(), null);
  const work = mkdtempSync(join(dir, 'none-'));
  assert.equal(await drawCards({ from: 1, to: 2, items: [] }, { work, name: 'a' }), null);
  assert.deepEqual(readdirSync(work), []);
});

/** A page that answers what a real one would, and writes down what it was asked. */
const standIn = (asked, { fail = null } = {}) => async (url, work, { size }) =>
  work({
    evaluate: async (code) => {
      asked.push(code);
      if (fail && code.includes(fail)) throw new Error('no');
      return code.includes('readyState') ? true : 1;
    },
    picture: async () => Buffer.from(`${size.width}x${size.height}`),
  });

test('every frame the cards are up is drawn once, and the data can hold any word', async () => {
  const work = mkdtempSync(join(dir, 'drawn-'));
  const asked = [];
  const scene = { from: 1, to: 1.5, title: '</script><b>', items: [] };
  assert.deepEqual(await drawCards(scene, { work, name: 'a', fps: 24, open: standIn(asked) }), { first: 24, count: 12 });
  const times = asked.flatMap((code) => /draw\(([\d.]+)\)/.exec(code)?.[1] ?? []).map(Number).sort((a, b) => a - b);
  assert.deepEqual(times.map((t) => Math.round(t * 24)), Array.from({ length: 12 }, (_, at) => 24 + at));
  assert.ok(asked.some((code) => code.includes('setup(')) && !asked.some((code) => code.includes('</script>')));
  assert.equal(readdirSync(work).filter((name) => name.endsWith('.png')).length, 24);
  assert.equal(await drawCards(scene, { work, name: 'b', open: standIn([], { fail: 'setup(' }) }), null, 'a page that breaks: the plain cards');
  // A browser that goes away half way is started once more, and nothing is left undrawn.
  const [works, again] = [standIn([]), []];
  let gone = 0;
  const leaves = (url, tab, options) => (gone++ < 1 ? Promise.reject(new Error('Chrome closed.')) : works(url, tab, options));
  assert.deepEqual(await drawCards(scene, { work, name: 'd', fps: 24, open: (...all) => (again.push(1), leaves(...all)) }), { first: 24, count: 12 });
  assert.ok(again.length > 4, 'the tabs were opened twice');
  assert.equal(readdirSync(work).filter((file) => /^d-(cards|glass)-\d+\.png$/.test(file)).length, 24);
  await assert.rejects(drawCards(scene, { work, name: 'c', open: standIn([]), signal: AbortSignal.abort(new Error('Stopped.')) }), /Stopped/);
});

test('the film goes on by itself where the cards are not: a graph with them and one without', () => {
  const { plan, hook } = example();
  const film = finishFilm(plan, hook, {});
  assert.ok(!pictureGraph(film, { ass: 'a.ass' }).includes('maskedmerge'));
  const graph = pictureGraph(film, { ass: 'a.ass', cards: { first: 0, count: film.frames, picture: 2, glass: 3 } });
  assert.ok(graph.includes('maskedmerge') && !graph.includes('[before]') && !graph.includes('[after]'), 'up all the time');
});

const needsFfmpeg = { skip: hasFfmpeg ? false : 'ffmpeg is not installed' };
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);

test('the drawn cards go over the film, blurred behind their glass, and not one frame of it slips', needsFfmpeg, async () => {
  const { plan, hook } = example((one) => {
    one.seconds = 5;
    one.lines = [{ who: 'client', say: 'Who booked them?', from: 0, to: 1.4 }, { who: 'barber', say: 'It does it all.', from: 1.5, to: 3.2 }];
    one.cards = { title: 'Slotly', items: [{ on: 'It does it', title: 'All of it' }] };
    delete one.end;
  });
  // A white bar that moves two pixels a frame over teal: where it is says which frame of the take is seen.
  const work = mkdtempSync(join(dir, 'cut-'));
  mkdirSync(join(work, 'fonts'));
  for (const name of readdirSync(here('../assets/fonts')).filter((one) => one.endsWith('.ttf'))) copyFileSync(join(here('../assets/fonts'), name), join(work, 'fonts', name));
  const take = join(work, 'take.mp4');
  ffmpeg('-f', 'lavfi', '-i', 'color=c=0x2F7F86:s=360x640:r=24:d=5', '-f', 'lavfi', '-i', 'color=c=white:s=8x640:r=24:d=5', '-f', 'lavfi', '-i', 'sine=frequency=220:d=5', '-filter_complex', "[0][1]overlay=x='n*2':y=0", '-crf', '12', '-pix_fmt', 'yuv420p', '-shortest', take);
  let asked = null;
  // Red at the top of the panel, clear glass under it.
  const draw = async (scene, { name, fps }) => {
    asked = scene;
    const first = Math.floor(scene.from * fps);
    const count = Math.ceil(scene.to * fps) - first;
    ffmpeg('-f', 'lavfi', '-i', `color=c=black@0:s=1080x1920:r=24,format=rgba,drawbox=x=120:y=1000:w=840:h=100:color=red@1:t=fill:replace=1`, '-frames:v', String(count), '-start_number', '0', join(work, `${name}-cards-%04d.png`));
    ffmpeg('-f', 'lavfi', '-i', `color=c=black:s=1080x1920:r=24,drawbox=x=120:y=1100:w=840:h=300:color=white:t=fill`, '-frames:v', String(count), '-start_number', '0', join(work, `${name}-glass-%04d.png`));
    return { first, count };
  };
  const { film, drawn } = await cutFilm(plan, hook, { source: take, sound: await soundOf(take), heard: null, brand: { name: 'Slotly', color: '#A8492F', logo: null }, work, level: async (from, to) => copyFileSync(join(work, from), join(work, to)), draw });
  assert.ok(drawn && asked.items.length === 1);
  const out = join(work, `${hook.id}.out.mp4`);
  /** One row of a frame, as the red, green and blue of its 1080 dots. */
  const row = (frame, y, file = out) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${frame}),scale=1080:1920,crop=1080:2:0:${y},scale=1080:1`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const barAt = (line) => {
    let [sum, weight] = [0, 0];
    for (let x = 0; x < 1080; x += 1) if (line[3 * x] > 160) [sum, weight] = [sum + x, weight + 1];
    return weight ? sum / weight : null;
  };
  const [first, last] = [Math.floor(film.cards.from * 24), Math.ceil(film.cards.to * 24) - 1];
  assert.ok(first > 5 && last < film.frames - 3, `${first} to ${last} of ${film.frames}`);
  for (const frame of [2, first - 1, first, first + 1, Math.round((first + last) / 2), last, last + 1, film.frames - 2]) {
    const piece = film.pieces.findLast((one) => one.at <= frame);
    const of = piece.from + frame - piece.at;
    const wanted = (barAt(row(of, 600, take)) - 540) * piece.zoom + 540;
    const seen = barAt(row(frame, 600));
    assert.ok(seen !== null && Math.abs(seen - wanted) < 3, `frame ${frame} shows ${seen}, the take's ${of} is at ${wanted}`);
    const red = row(frame, 1040);
    const inside = frame >= first && frame <= last;
    const dot = [red[3 * 900], red[3 * 900 + 1]];
    assert.ok(inside ? dot[0] > 200 && dot[1] < 60 : dot[0] < 110, `the panel in frame ${frame}: ${dot}`);
  }
  // Behind the glass the bar is a soft stain, and beside it it is as sharp as ever.
  const middle = Math.round((first + last) / 2);
  assert.equal(barAt(row(middle, 1250)), null, 'blurred under the glass');
  assert.ok(barAt(row(middle, 1600)) !== null, 'sharp under the panel');
  assert.deepEqual(readdirSync(work).filter((name) => /-(cards|glass)-\d+\.png$/.test(name)), [], 'its pictures are gone');
  assert.ok(existsSync(out));
});
