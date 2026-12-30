import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

// Nothing here touches the disk or the network. The home is a throwaway one all the same: the modules read it when asked.
const dir = mkdtempSync(join(tmpdir(), 'openads-script-test-'));
process.env.OPENADSTUDIO_HOME = join(dir, 'home');
delete process.env.FAL_KEY;
delete process.env.UPLOAD_POST_API_KEY;
globalThis.fetch = async () => {
  throw new Error('No network in these tests.');
};
after(() => rmSync(dir, { recursive: true, force: true }));

const { ACTED, FILMING, FILMS, askedOf, asksReshoot, cardsLine, editFilms, filmFindings, filmKey, filmWords, filmingCost, filmingInput, filmingItems, filmingPrompt, isActed, keepAsked, keepFilmed, normalizeActed, notePage, sketchKey, syllables, takeKey, wordsAt } = await import('../server/script.mjs');
const { checkFilm } = await import('../server/check.mjs');
const { filmAss, finishFilm } = await import('../server/finish.mjs');

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const boat = () => JSON.parse(readFileSync(here('./fixtures/films/boat.json'), 'utf8'));
/** The example of the guide as it was until 28 Dec 2026, before the brain drew things of its own. */
const barber = () => JSON.parse(readFileSync(here('./fixtures/films/barber.json'), 'utf8'));
/** The plan the guide shows the brain, whose shape it copies. */
const example = () => JSON.parse(/```json\n([\s\S]*?)\n```/.exec(readFileSync(here('../agent/guides/films.md'), 'utf8'))[1]);
const read = (raw) => normalizeActed(raw);
/** The first film of a plan after `change(film, plan)`. */
const film = (change = () => {}, from = example) => {
  const raw = from();
  change(raw.hooks[0], raw);
  const { plan, problems, notes } = read(raw);
  return { raw, plan, hook: plan.hooks[0], problems, notes };
};
const keyOf = (change, from) => {
  const { plan, hook } = film(change, from);
  return takeKey(plan, hook);
};
const codes = (plan, options) => filmFindings(plan, options).map((finding) => finding.id);

// ---------------------------------------------------------------- the example the brain copies

test('the example of the guide is clean: no problem, no note, no finding, nothing outside the safe area', () => {
  const { plan, problems, notes } = read(example());
  assert.deepEqual(problems, []);
  assert.deepEqual(notes, []);
  assert.deepEqual(filmFindings(plan, { product: ['Slotly'] }), []);
  const cut = finishFilm(plan, plan.hooks[0], { brand: { name: 'Slotly', color: '#A8492F', logo: null } });
  assert.deepEqual(checkFilm(cut, filmAss(cut).ass), []);
  assert.equal(isActed(plan), true);
});

test('a plan read, written down and read again is the same plan, under the same names', () => {
  for (const raw of [example(), boat()]) {
    const once = read(raw).plan;
    const twice = read(JSON.parse(JSON.stringify(once)));
    assert.deepEqual(twice.plan, once);
    assert.deepEqual(twice.notes, []);
    assert.equal(takeKey(twice.plan, twice.plan.hooks[0]), takeKey(once, once.hooks[0]));
  }
});

// ---------------------------------------------------------------- what the brain wrote

test('junk is refused with a reason and never throws', () => {
  for (const raw of [null, undefined, 'a plan', 7]) assert.equal(read(raw), null);
  for (const raw of [{}, [], { hooks: null }, { hooks: 'x' }, { hooks: [] }]) assert.deepEqual(read(raw).problems, ['The plan has no video in it.']);
  for (const hook of [null, 5, 'x', [], {}, { people: 'x', lines: { a: 1 }, stage: [] }]) {
    const { plan, problems } = read({ kind: ACTED, hooks: [hook] });
    assert.equal(plan.hooks[0].id, 'film-1');
    assert.equal(problems.length, 4, 'nobody, no lines, no place, no sketch');
    assert.doesNotThrow(() => [filmWords(plan), filmFindings(plan), takeKey(plan, plan.hooks[0]), filmKey(plan, 'film-1')]);
  }
});

test('any one value of a good plan replaced by junk is survived, all the way to what fal would be asked and what would be drawn', () => {
  // What JSON can hold: the plan is always read from a file.
  const junk = [null, 0.001, false, -1e9, 1e12, '', 'constructor', '\u0000{\\p1}', [], {}, [null], true, 'x'.repeat(5000)];
  // Every place of the plan, by its path.
  const paths = [];
  (function walk(value, path) {
    if (path.length) paths.push(path);
    if (value && typeof value === 'object') for (const name of Object.keys(value)) walk(value[name], [...path, name]);
  })(example(), []);
  paths.forEach((path, index) => {
    const raw = example();
    const last = path.at(-1);
    path.slice(0, -1).reduce((at, name) => at[name], raw)[last] = junk[index % junk.length];
    const where = `${path.join('.')} = ${String(JSON.stringify(junk[index % junk.length])).slice(0, 30)}`;
    assert.doesNotThrow(() => {
      const { plan } = read(raw);
      for (const hook of plan.hooks) {
        takeKey(plan, hook);
        if (!hook.stage || !hook.lines.length) continue;
        assert.ok(!/undefined|NaN|\[object/.test(filmingPrompt(plan, hook)), where);
        assert.ok(!/undefined|NaN|null|Infinity/.test(filmAss(finishFilm(plan, hook)).ass), where);
        if (index % 6 === 0) filmFindings(plan);
      }
    }, where);
  });
});

test('what is left out of a film is said, never dropped in silence', () => {
  const { hook, notes } = film((one) => {
    one.people.push({ id: 'The Boss', who: 'A man.' }, { id: 'barber', who: 'Another woman.' });
    one.people = [one.people[0], one.people[1], one.people[2]];
    one.lines[1].who = 'nobody';
    one.lines[2].key = 'not in it';
    one.lines.push({ who: 'client', say: 'One word more.', from: 40, to: 42 });
    one.cards.items.push({ on: 'a word nobody says', title: 'Lost' });
  });
  assert.deepEqual(hook.people.map((person) => person.id), ['client', 'barber']);
  assert.equal(hook.lines[1].who, 'client');
  assert.equal(hook.lines[2].key, undefined);
  assert.equal(hook.lines.length, 7);
  assert.equal(hook.cards.items.length, 2);
  for (const said of [/person 3 is left out/, /“nobody” is nobody in "people"/, /key words “not in it”/, /“One word more\.” does not fit in 15 s/, /card 3 \(“Lost”\)/]) assert.ok(notes.some((note) => said.test(note)), `${said} in ${notes.join('\n')}`);
});

test('who is in the script and who is on the stage have to agree', () => {
  assert.match(film((one) => one.stage.people.pop()).notes.join(), /barber is in "people" and not in the sketch/);
  assert.match(film((one) => (one.people[1].unseen = true)).notes.join(), /barber is "unseen" and is drawn/);
  assert.match(film((one) => one.people.pop()).notes.join(), /barber is on the stage and not in "people"/);
});

test('times are put in order and inside the film, and a line with none follows the one before it at a usual pace', () => {
  const { hook } = film((one) => {
    one.lines = [
      { who: 'client', say: 'Your phone hasn’t rung once.' },
      { who: 'barber', say: 'It doesn’t need to anymore.', from: 0.5, to: 0.1 },
      { who: 'client', say: 'So who books?', from: 'soon', to: null },
      { who: 'barber', say: 'They do.', from: -4, to: 999 },
    ];
  });
  let end = 0;
  for (const line of hook.lines) {
    assert.ok(line.from >= end && line.to > line.from && line.to <= hook.seconds, JSON.stringify(line));
    end = line.to;
  }
  assert.equal(hook.lines[0].from, 0);
  assert.ok(Math.abs(hook.lines[0].to - syllables(hook.lines[0].say) / 4.8) < 0.02);
});

test('a film is whole seconds the model takes, and no more people, lines, cards or films than there is room for', () => {
  for (const [wanted, seconds] of [[3, 6], [15.4, 15], [90, 28], [NaN, FILMS.seconds], ['12', FILMS.seconds]]) assert.equal(film((one) => (one.seconds = wanted)).hook.seconds, seconds);
  assert.match(film((one) => (one.seconds = 90)).notes[0], /6 to 28 whole seconds/);
  const { plan, notes } = film((one, raw) => {
    one.lines = Array.from({ length: 40 }, () => ({ who: 'client', say: 'No.' }));
    one.cards.items = Array.from({ length: 9 }, () => ({ on: 'no', title: 'No' }));
    raw.hooks = Array.from({ length: 20 }, () => structuredClone(one));
  });
  assert.deepEqual([plan.hooks.length, FILMS.most], [12, 12], 'the ones filmed stay in the plan while more are written');
  assert.ok(notes.some((note) => /has 20 videos and only the first 12 are read/.test(note)));
  assert.equal(plan.hooks[0].lines.length, FILMS.lines);
  assert.equal(plan.hooks[0].cards.items.length, FILMS.cards);
});

test('every film has a name of its own that a file can carry', () => {
  const ids = (list) => read({ hooks: list.map((id) => ({ id })) }).plan.hooks.map((hook) => hook.id);
  assert.deepEqual(ids(['quiet-phone', 'Quiet Phone!', 'other']), ['quiet-phone', 'quiet-phone-2', 'other']);
  assert.deepEqual(ids(['a-3', 'a', 'a']), ['a-3', 'a', 'a-4'], 'a name made up here is not one already taken');
  assert.deepEqual(ids(['the-quiet-phone-of-the-barber-shop']), ['the-quiet-phone-of-the-barber-shop'], 'up to 40 letters stay as they were written');
  assert.deepEqual(ids(['../../etc', '', null]), ['etc', 'film-2', 'film-3']);
  for (const id of ids(Array(4).fill('x'.repeat(200)))) assert.match(id, /^[a-z0-9-]{1,40}$/);
  // `creative/draft/ask.json` and `ready.json` are how the brain asks for a free draft: no film writes over them.
  assert.deepEqual(ids(['ask', 'Ready', 'ready-made']), ['ask-1', 'ready-2', 'ready-made']);
  // Windows keeps some names for itself, and the helper takes none of them back on any computer: that business would be shut to it.
  assert.deepEqual(ids(['aux', 'Con', 'com1', 'aux', 'aux-1', 'console', 'nul-one']), ['aux-1', 'con-2', 'com1-3', 'aux-4', 'aux-1-5', 'console', 'nul-one']);
  assert.ok(read({ hooks: [{ id: 'aux' }] }).notes.includes('Video 1: no file can be called “aux” on Windows, so its id is “aux-1”.'));
  assert.deepEqual(read({ hooks: [{ id: 'auxiliary' }] }).notes.filter((note) => /Windows/.test(note)), []);
});

test('what cannot be said or drawn is taken out of the words: signs typed as pictures, and what would end the drawing', () => {
  const { hook } = film((one) => {
    one.lines[0].say = 'Your phone\u0000 hasn’t rung\n once. 📱🇪🇸👩🏽‍🍳';
    one.lines[1].say = 'Café™ © 24/7 — ¿sí? 字幕';
    one.cards.items[0].title = 'On your own ✅ page';
    one.end.title = 'Fewer\u200b calls.\ufe0f';
  });
  assert.deepEqual([hook.lines[0].say, hook.lines[1].say, hook.cards.items[0].title, hook.end.title], ['Your phone hasn’t rung once.', 'Café™ © 24/7 — ¿sí? 字幕', 'On your own page', 'Fewer calls.']);
  assert.equal(film((one) => (one.lines = [{ who: 'client', say: '👍' }, ...one.lines.slice(1)])).hook.lines.length, 6, 'a line of nothing else is no line');
});

test('a list or an object where a word goes is nothing, never its text', () => {
  const { hook, plan } = film((one, raw) => {
    one.people[0].who = { age: 34 };
    one.place = ['A bar'];
    one.lines[0].who = { id: 'client' };
    raw.language = { code: 'es' };
  });
  assert.doesNotMatch(JSON.stringify([hook, plan.language]), /object Object/);
  assert.equal(plan.language, 'en');
});

test('a beard given as a colour is not drawn: the plan says so, and the film that was made without it keeps its name', () => {
  const bearded = (beard) => {
    const raw = example();
    const [person] = raw.hooks[0].stage.people;
    if (beard === undefined) delete person.beard;
    else person.beard = beard;
    const { plan, notes } = read(raw);
    return { id: person.id, drawn: plan.hooks[0].stage.people[0].beard, key: takeKey(plan, plan.hooks[0]), said: notes.filter((note) => /beard/.test(note)) };
  };
  const bare = bearded();
  assert.deepEqual([bare.drawn, bare.said], [undefined, []]);
  const colour = bearded('#3A2A1A');
  assert.deepEqual([colour.drawn, colour.key, colour.said], [undefined, bare.key, [`Video 1: ${bare.id} is drawn with no beard. "beard" takes true, and it has the colour of the hair.`]]);
  assert.deepEqual([bearded(true).drawn, bearded(true).said, bearded(false).said], [true, [], []]);
  // A stage nobody can read is no reason to fall.
  const raw = example();
  raw.hooks[0].stage.people = { id: 'ana', beard: '#3A2A1A' };
  assert.ok(read(raw).notes.every((note) => !/beard/.test(note)));
});

test('the steps of the ad a plan follows are counted on the video that is built like it', async () => {
  const { resolveModel } = await import('../server/creative.mjs');
  const ad = (id, more = {}) => ({ id, source_url: `https://ads.test/${id}`, hook: { text: 'Their first line.' }, on_screen_text: [], structure: [{ beat: 'hook', description: 'A question.' }, { beat: 'end', description: 'The answer.' }], ...more });
  const raw = example();
  const [first] = raw.hooks;
  const short = { ...structuredClone(first), id: 'other', follows: 'theirs', lines: first.lines.slice(0, 2) };
  Object.assign(raw, { test: { pattern_id: null, statement: 'x', metric: 'Signups' }, hooks: [{ ...first, follows: 'mine' }, short] });
  raw.modelled_on = { ad_id: 'theirs', source_url: 'https://ads.test/theirs', steps: [{ ours: ['opening', 1] }, { ours: [2, 7] }] };
  const made = read(raw);
  const { model, warnings } = resolveModel(made.plan, made.modelled_on, { ads: [ad('theirs')], ran: ['mine'] });
  assert.deepEqual([model.ad_id, model.film, model.added], ['theirs', 'other', []]);
  assert.deepEqual(warnings.filter((one) => /steps names/.test(one)).map((one) => /from 1 to (\d)/.exec(one)[1]), ['2'], 'a line that video does not have');
  // Words of an ad any of the scenes is built like are no more ours than those of the one the plan names.
  const words = first.lines[0].say + ' Not even once this whole morning.';
  const copied = resolveModel(read({ ...raw, hooks: [{ ...first, follows: 'copied', lines: [{ ...first.lines[0], say: words }, ...first.lines.slice(1)] }] }).plan, null, { ads: [ad('copied', { hook: { text: words } })], ran: [] });
  assert.match(copied.problems.join(), /repeats six words in a row from their ad copied/);
});

test('the parts of OpenAdStudio that read any plan find their fields in this one, empty where it has no use for them', () => {
  const { plan } = film((one, raw) => {
    raw.landing_url = 'javascript:alert(1)';
    raw.call_to_action = 'STEAL';
    raw.language = 'klingon';
    raw.presenter = { look: 'a man' };
    raw.beats = [{ id: 'b1' }];
    raw.music = { style: 'loud' };
  });
  assert.deepEqual([plan.beats, plan.presenter, plan.music, plan.hook_visual], [[], null, null, null], 'nothing is generated from them');
  assert.deepEqual([plan.landing_url, plan.call_to_action, plan.language], [null, 'LEARN_MORE', 'en']);
  assert.equal(plan.hooks[0].say, 'Your phone hasn\'t rung once.');
  assert.equal(plan.hooks[0].show, 'The quiet phone');
  assert.equal('disclose' in plan, false, 'nothing is written over the picture unless the owner asks');
  assert.equal(film((one, raw) => (raw.disclose = 'yes')).plan.disclose, undefined);
});

test('syllables are counted in words, acronyms, figures and languages without spaces', () => {
  for (const [text, count] of [['phone', 1], ['the', 1], ['make it', 2], ['camión', 2], ['DM', 2], ['12', 3], ['投稿する', 4], ['…', 0], ['', 0]]) assert.equal(syllables(text), count, text);
});

test('a phrase is found in its line whatever its capitals, accents and commas', () => {
  assert.deepEqual(wordsAt('Reply to comments, check my DMs.', 'COMMENTS check'), { from: 2, to: 4 });
  assert.deepEqual(wordsAt('Así de fácil.', 'facil'), { from: 2, to: 3 });
  assert.equal(wordsAt('Reply to comments', 'comment'), null, 'whole words only');
  assert.equal(wordsAt('Reply', '…'), null);
});

// ---------------------------------------------------------------- what is paid for

/**
 * A film really made: `boat.json` was filmed on 22 Dec 2026 and its take is kept as `take-41d32ce5ce7f43851595.mp4`.
 * That name is how OpenAdStudio knows it is paid for. If this fails, a plan already filmed would be filmed, and paid, again:
 * put the key back in the code, never a new one in this test.
 */
test('the name of a film already paid for has not changed', () => {
  const { plan, hook, problems } = film(undefined, boat);
  assert.deepEqual(problems, []);
  assert.equal(takeKey(plan, hook), '41d32ce5ce7f43851595');
  assert.equal(keyOf(undefined, barber), 'd41cbbf621d85fcb6f98', 'a scene with two people, a room and cuts');
  assert.equal(keyOf(undefined, example), '10b855c4d579f8c81d1b', 'the example of the guide, with things the brain made, what they wear and how tall they are');
});

test('a scene with nothing made of its own is written down as it always was', () => {
  for (const raw of [boat(), barber()]) {
    const { stage } = read(raw).plan.hooks[0];
    assert.deepEqual(Object.keys(stage), ['set', 'people', 'things', 'camera', 'handheld']);
    for (const person of stage.people) assert.ok(!['wears', 'tall', 'wide'].some((key) => key in person));
    assert.ok(!('light' in stage.set));
  }
});

test('what the brain made is part of the scene that is filmed, and what of it cannot be drawn is told', () => {
  const was = keyOf();
  const changes = {
    'the shape of a thing it made': (one) => (one.stage.made.scissors[0].thick = 0.02),
    'its colour': (one) => (one.stage.made.cape[0].color = '#FF0000'),
    'who wears it': (one) => delete one.stage.people[1].wears,
    'how tall they are': (one) => (one.stage.people[1].tall = 1.9),
    'the light': (one) => (one.stage.set.light = { color: '#FFD9A6' }),
    'a pose of its own': (one) => Object.assign(one.stage, { poses: { bow: { chest: [0, 1.2, 0.2] } } }),
  };
  const keys = Object.entries(changes).map(([name, change]) => [name, keyOf(change)]);
  for (const [name, key] of keys) assert.notEqual(key, was, name);
  assert.equal(new Set(keys.map(([, key]) => key)).size, keys.length);
  const { notes, problems } = film((one) => {
    one.stage.things.push({ kind: 'pumpkin', at: [0.4, 0, 0.6] });
    one.stage.people[0].wears.push({ made: 'cape', on: 'back' });
  });
  assert.deepEqual(problems, []);
  assert.equal(notes.length, 2, notes.join('\n'));
  assert.match(notes.join('\n'), /“pumpkin” is not on the set/);
  assert.match(notes.join('\n'), /does not wear “cape”: "on" is one of/);
});

/**
 * What fal was asked for that film, word for word. Unlike its name, the words may be written better one day: then this
 * fixture changes on purpose, and the test above goes on passing.
 */
test('what fal is asked for a film is what was asked for the one that came out well', () => {
  const { plan, hook } = film(undefined, boat);
  assert.deepEqual(filmingInput(plan, hook, 'https://files.test/sketch.mp4'), {
    video_urls: ['https://files.test/sketch.mp4'],
    prompt: readFileSync(here('./fixtures/films/boat-prompt.txt'), 'utf8').trimEnd(),
    resolution: '720p',
    aspect_ratio: '9:16',
    duration: 19,
  });
});

test('a film is a new one when what is filmed changes', () => {
  const was = keyOf();
  const changes = {
    who: (one) => (one.people[0].who = 'A woman aged 60.'),
    voice: (one) => (one.people[0].voice = 'a high, thin voice'),
    place: (one) => (one.place = 'A garage.'),
    light: (one) => (one.light = 'Night.'),
    ambience: (one) => (one.ambience = 'rain'),
    filmed: (one) => (one.filmed = 'A security camera.'),
    accent: (one) => (one.accent = 'Scottish English'),
    language: (one, raw) => (raw.language = 'es'),
    seconds: (one) => (one.seconds = 16),
    words: (one) => (one.lines[0].say = 'Your phone never rings.'),
    times: (one) => (one.lines[0].to = 1.5),
    how: (one) => (one.lines[0].how = 'angry'),
    speaker: (one) => (one.lines[0].who = 'barber'),
    action: (one) => (one.action[1].what = 'She sneezes.'),
    pose: (one) => (one.stage.people[1].turn = 10),
    camera: (one) => (one.stage.camera[1].shot = 'medium'),
    thing: (one) => one.stage.things.pop(),
    take: (one) => (one.take = 1),
  };
  const keys = Object.entries(changes).map(([name, change]) => [name, keyOf(change)]);
  for (const [name, key] of keys) assert.notEqual(key, was, name);
  assert.equal(new Set(keys.map(([, key]) => key)).size, keys.length, 'each change is a film of its own');
});

test('what the finish draws and what the owner calls it never film it again, and only what is drawn makes the video due', () => {
  const { plan } = film();
  const was = [keyOf(), filmKey(plan, 'quiet-phone')];
  const drawn = {
    'lit words': (one) => (one.lines[1].key = 'need'),
    'a line without captions': (one) => (one.lines[1].caption = false),
    cards: (one) => delete one.cards,
    closing: (one) => (one.end.title = 'Other words.'),
    pace: (one) => (one.edit = { pause: 0.5, tail: 1, cuts: [[1, 2]], zoom: false }),
    colour: (one, raw) => (raw.look = { field: 'lime' }),
    'the AI line': (one, raw) => (raw.disclose = true),
  };
  const unseen = {
    name: (one) => (one.name = 'Another name'),
    idea: (one) => (one.idea = 'Another idea.'),
    follows: (one) => (one.follows = 'ad-1'),
    caption: (one, raw) => (raw.caption = 'Another post.'),
    notes: (one, raw) => (raw.notes = ['Hello.']),
    proposals: (one, raw) => (raw.proposals = ['Make it shorter.']),
  };
  for (const [name, change] of Object.entries({ ...drawn, ...unseen })) {
    const now = film(change);
    assert.equal(takeKey(now.plan, now.hook), was[0], name);
    assert.equal(filmKey(now.plan, now.hook.id) === was[1], name in unseen, name);
  }
  assert.notEqual(filmKey(plan, 'quiet-phone', { name: 'Slotly' }), was[1], 'the brand on the closing card is drawn too');
  assert.equal(filmKey(plan, 'gone'), null);
});

test('the sketch is drawn again when what it shows changes, and not for a word', () => {
  const was = sketchKey(film().hook);
  assert.equal(sketchKey(film((one) => (one.lines[0].say = 'Your phone is quiet, no?')).hook), was);
  assert.notEqual(sketchKey(film((one) => (one.lines[0].to = 1.4)).hook), was, 'a mouth moves while its line is said');
  assert.notEqual(sketchKey(film((one) => (one.stage.handheld = 0)).hook), was);
});

test('a filming costs its seconds twice, at the price fal gives or the list price when it cannot be asked', () => {
  const { plan, hook } = film();
  assert.equal(filmingCost(hook), 15 * 2 * FILMING.usd_per_second);
  assert.equal(filmingCost(hook, { [FILMING.endpoint]: { price: 0.04 } }), 1.2);
  assert.equal(filmingCost(hook, { [FILMING.endpoint]: { price: null } }), 2.4, 'an unknown price is never a free film');
  const two = read({ ...example(), hooks: [...example().hooks, { ...example().hooks[0], id: 'other', seconds: 20 }, { ...example().hooks[0], id: 'left-out', off: true, take: 3 }] }).plan;
  assert.deepEqual(filmingItems(two).map(({ kind, hook: id, usd, film: seconds }) => [kind, id, usd, seconds]), [['take', 'quiet-phone', 2.4, 15], ['take', 'other', 3.2, 20]]);
  assert.deepEqual(filmingItems(two, { only: ['left-out'] }).map((item) => item.hook), ['left-out'], 'one asked for by name counts, on or off');
  assert.deepEqual(filmingItems(plan, { have: new Set([takeKey(plan, hook)]) }), [], 'a film on disk costs nothing');
});

test('the words for the camera model hold every line once and in order, each cut of the sketch, and who is only heard', () => {
  const { plan, hook } = film();
  const prompt = filmingPrompt(plan, hook);
  let at = 0;
  for (const line of hook.lines) {
    const found = prompt.indexOf(`"${line.say}"`, at);
    assert.ok(found > at, line.say);
    assert.equal(prompt.split(`"${line.say}"`).length, 2);
    at = found;
  }
  assert.equal(prompt.match(/ Cut to /g).length, 3);
  assert.equal(prompt.match(/The camera moves smoothly to/g).length, 1);
  assert.match(prompt, /two photoreal people/);
  assert.match(prompt, /Cut exactly where the reference video cuts/);
  assert.ok(!/On your own page|Fewer calls|Start free/.test(prompt), 'the cards and the closing card are never filmed');
  const friends = film(undefined, boat);
  assert.match(filmingPrompt(friends.plan, friends.hook), /His friend, off camera: "Wait… how\?"/);
  const quoted = film((one) => (one.lines[0].say = 'He said "never" to me.'));
  assert.match(filmingPrompt(quoted.plan, quoted.hook), /"He said 'never' to me\."/, 'a quote inside a line does not end it');
});

// ---------------------------------------------------------------- a change in the chat

test('a filmed scene is put back when nobody asked to film it again, and every free change goes through', () => {
  const before = boat();
  const next = boat();
  const [hook] = next.hooks;
  Object.assign(hook, { place: 'A bar.', seconds: 12, take: 4, accent: 'Irish English', name: 'Renamed', edit: { pause: 0.2 }, end: { title: 'New.' } });
  hook.people[0].who = 'Somebody else.';
  hook.stage.camera = [{ at: 0, on: 'him', shot: 'far' }];
  hook.lines[0].say = 'Something else.';
  hook.lines[1].key = 'accounts';
  hook.lines[2].caption = false;
  hook.lines[3].from = 0;
  Object.assign(next, { language: 'es', caption: 'A new post.', kind: 'other', version: 9 });
  const kept = keepFilmed(next, before);
  const [is, was] = [kept.hooks[0], before.hooks[0]];
  assert.equal(takeKey(read(kept).plan, read(kept).plan.hooks[0]), '41d32ce5ce7f43851595', 'the film paid for is still the plan’s, its language too');
  assert.equal(is.lines[0].key, was.lines[0].key, 'a line put back keeps the words lit in it');
  assert.deepEqual([is.name, is.edit, is.end, is.lines[1].key, is.lines[2].caption, kept.caption], ['Renamed', { pause: 0.2 }, { title: 'New.' }, 'accounts', false, 'A new post.']);
  assert.deepEqual([kept.kind, kept.version], [ACTED, 3], 'the kind of ad is never the chat’s to change');
  assert.equal('take' in is, false, 'nor is a new filming');
});

test('a scene changes when the owner asked for it, when it is new, or when it was never filmed', () => {
  const change = () => {
    const next = boat();
    next.hooks[0].place = 'A bar.';
    next.language = 'es';
    return next;
  };
  assert.deepEqual([keepFilmed(change(), boat(), { reshoot: true }).hooks[0].place, keepFilmed(change(), boat(), { reshoot: true }).language], ['A bar.', 'es']);
  assert.deepEqual([keepFilmed(change(), boat(), { filmed: () => false }).hooks[0].place, keepFilmed(change(), boat(), { filmed: () => false }).language], ['A bar.', 'es']);
  const added = boat();
  added.hooks.push({ ...added.hooks[0], id: 'bar', place: 'A bar.' });
  assert.equal(keepFilmed(added, boat()).hooks[1].place, 'A bar.');
  // One that is filmed never leaves: the brain left it out, whatever the words were, and it waits out of the test.
  for (const reshoot of [false, true]) {
    const gone = keepFilmed({ ...boat(), hooks: [{ ...boat().hooks[0], id: 'bar', place: 'A bar.' }] }, boat(), { reshoot });
    assert.deepEqual(gone.hooks.map((hook) => [hook.id, hook.off ?? false, hook.place === boat().hooks[0].place]), [['bar', false, false], [boat().hooks[0].id, true, true]]);
  }
  assert.equal(keepFilmed({ ...boat(), hooks: [{ ...boat().hooks[0], id: 'bar', place: 'A bar.' }] }, boat(), { filmed: () => false }).hooks.length, 1);
  // Twelve is what a plan holds: the new ones written past that make way, never one that is filmed.
  const many = (count, from = 0) => Array.from({ length: count }, (_, index) => ({ ...boat().hooks[0], id: `scene-${from + index}`, place: `Place ${from + index}.` }));
  const full = keepFilmed({ ...boat(), hooks: [...many(4, 90), ...many(9), ...many(2, 80)] }, { ...boat(), hooks: many(11) }, { reshoot: true });
  assert.deepEqual(read(full).plan.hooks.map((hook) => [hook.id, hook.off ?? false]), [['scene-90', false], ...many(9).map((hook) => [hook.id, false]), ['scene-9', true], ['scene-10', true]]);
  // The same scene under another name is the same film, and gets its own name back.
  assert.deepEqual(keepFilmed({ ...boat(), hooks: [{ ...boat().hooks[0], id: 'the-sea' }] }, boat(), { reshoot: true }).hooks.map((hook) => hook.id), [boat().hooks[0].id]);
  for (const junk of [null, 'x', { hooks: null }, { hooks: [null, 5] }]) assert.doesNotThrow(() => keepFilmed(junk, boat()));
  assert.doesNotThrow(() => keepFilmed(boat(), { hooks: [null, {}] }));
});

test('the ad a plan follows only changes when another one was asked for', () => {
  const other = { ...boat(), modelled_on: { ad_id: 'ad-2' } };
  const mine = { ...boat(), modelled_on: { ad_id: 'ad-1' } };
  assert.deepEqual(keepFilmed(other, mine).modelled_on, { ad_id: 'ad-1' });
  assert.deepEqual(keepFilmed(other, mine, { model: true }).modelled_on, { ad_id: 'ad-2' });
  assert.deepEqual(keepFilmed({ ...boat(), modelled_on: null }, mine, { model: true }).modelled_on, { ad_id: 'ad-1' });
  assert.equal('modelled_on' in keepFilmed(other, { ...boat(), modelled_on: undefined }), false);
});

test('the owner’s words about the scene ask for a new filming, in the languages the chat is written in', () => {
  const asks = [
    // As the brain writes a proposal, which one click sends as the owner's words.
    'Film the dinner again with the product named by second 5: about $1.04', 'Film it again', 'make her smile', 'He should wear a hat', 'His hand has six fingers', 'Put them in a bar', 'make it funnier', 'He should say it louder', 'make the video shorter',
    'Make the captions bigger and make her smile', 'I want another woman. How much is that?', 'Change the first line',
    'Graba la escena otra vez', 'Que diga otra cosa', 'Cambia el ángulo', 'Pon a una mujer en la cocina', 'hazlo más gracioso', 'Cambia el color de la camiseta',
    'Change la femme par un homme', 'Il dit une autre phrase', 'Die Frau soll lächeln', 'Dreh das nochmal', 'Cambia la donna', 'Fallo girare di nuovo', 'Muda o cabelo dela', 'Andere plek, een strand',
    '重拍一次', '他应该说别的', '背景を変えて', '남자를 여자로 바꿔줘',
    // As the second opinion asks for it (agent/tasks/judge-films.md), alone or after a change that is free.
    'boat, film it again: open on her line about the phone, with her face already up.', 'boat, free: keep the closing card 3 seconds. dinner, film it again: keep his hands under the table.',
    'boat, free: keep the closing card 3 seconds.\nAnd make her smile',
    // What names neither the scene nor what is drawn over it is an order all the same.
    'Name the product earlier.', 'Make the ending better.', 'Redo the dinner one.', 'It is too slow', 'I like it but it feels fake', 'This looks good, but the ending is weak.', 'I hate it', 'more natural please', 'OK, redo it',
    'hazlo mejor', 'Repite la cena', 'nombra antes el producto', 'me gusta pero no se entiende', 'No se cree nadie esto', 'Las manos se ven raras. Arréglalo', 'Mach es besser', 'Rends-le plus drôle', 'Fallo meglio',
  ];
  for (const text of asks) assert.equal(asksReshoot(text), true, text);
});

test('the page, the colour and the notice they asked for go on in the plans after it, until they ask for something else', () => {
  const site = 'https://www.slotly.example';
  const barbers = 'https://slotly.example/barbers';
  const fresh = (more = {}) => ({ ...example(), landing_url: 'https://slotly.example/', ...more });
  // Their words moved the page: it is written down as theirs, whatever the brain writes there itself.
  const first = notePage({ ...fresh({ landing_url: barbers, look: { field: '#D9412B' }, disclose: true }), chosen: { landing_url: 'https://other.example/', site: 'other.example' } }, fresh(), { theirs: true, site });
  assert.deepEqual(first.chosen, { landing_url: barbers, site: 'slotly.example' });
  assert.deepEqual(askedOf(first, site), { page: barbers, field: '#D9412B', notice: true });

  const { raw, kept } = keepAsked(fresh(), first, { site });
  assert.deepEqual([raw.landing_url, raw.look, raw.disclose, raw.chosen], [barbers, { field: '#D9412B' }, true, first.chosen]);
  assert.deepEqual(kept, { page: barbers, field: '#D9412B', notice: true });
  assert.equal(read(raw).plan.landing_url, barbers);
  // And in the one after that, and in one with no page at all.
  assert.deepEqual(keepAsked(fresh({ landing_url: undefined }), raw, { site }).raw.landing_url, barbers);
  // A plan that has them already is left as it is.
  assert.deepEqual(keepAsked(raw, first, { site }), { raw, kept: {} });

  // Something else, said in the plan: another colour or none, no notice, another page.
  const other = keepAsked(fresh({ look: { field: 'lime' }, disclose: false, landing_url: 'https://slotly.example/salons/' }), first, { site });
  assert.deepEqual([other.raw.look, other.raw.disclose, other.raw.landing_url, other.kept], [{ field: 'lime' }, false, 'https://slotly.example/salons/', {}]);
  assert.equal(other.raw.chosen.landing_url, 'https://slotly.example/salons/', 'the last page they asked for is the one that goes on');
  assert.equal(keepAsked(fresh({ look: null }), first, { site }).raw.look, null);
  // A colour that cannot be drawn is no colour asked for.
  assert.deepEqual(keepAsked(fresh({ look: { field: '#888888' } }), first, { site }).raw.look, { field: '#D9412B' });
  // The usual page is what a new plan has by itself: only their words say that they want it back.
  for (const words of ['Send them to our home page again', 'manda la gente a la página de inicio', 'slotly.example', 'Bitte auf die Startseite', 'リンクはトップページへ']) {
    const back = keepAsked(fresh(), first, { words, site });
    assert.deepEqual([back.raw.landing_url, back.raw.chosen, back.kept.page], ['https://slotly.example/', undefined, undefined], words);
  }
  assert.equal(keepAsked(fresh(), first, { words: 'Three about people who arrive late', site }).raw.landing_url, barbers);
  // Asked for with the very plan it is written in.
  assert.equal(keepAsked(fresh({ landing_url: barbers }), false, { words: 'For barbers: slotly.example/barbers', site }).raw.chosen.landing_url, barbers);

  // A page the brain chose by itself is nobody's wish, and neither is one of a business that has another site now.
  assert.equal(keepAsked(fresh(), fresh({ landing_url: 'https://slotly.example/pricing' }), { site }).raw.landing_url, 'https://slotly.example/');
  assert.equal(keepAsked(fresh({ landing_url: 'https://turnos.example/' }), first, { site: 'https://turnos.example' }).raw.landing_url, 'https://turnos.example/');

  // A change they did not ask for does not move it; one they did, back to the usual page, ends it.
  assert.equal(notePage({ ...first, landing_url: 'https://slotly.example/' }, first, { site }).landing_url, barbers);
  assert.equal(notePage({ ...first, landing_url: 'https://slotly.example/' }, first, { theirs: true, site }).chosen, undefined);
  assert.deepEqual(notePage({ ...first, caption: 'x' }, first, { theirs: true, site }).chosen, first.chosen);
});

test('a question about the price and a change to what is drawn over the film do not', () => {
  const free = [
    '', null, 'How much does it cost?', 'How much is it to film it again?', 'What would the price be, how much per video?', '¿Cuánto cuesta grabarla otra vez?', 'Combien pour la refilmer ?', 'Was kostet es, die Szene neu zu drehen?', 'Quanto costa girare un’altra scena?', '重拍多少钱？',
    'make the captions bigger', 'The closing card should say Start now', 'Change the button text to Try it', 'the word Upload-Post is not highlighted', 'use another colour', 'leave out the pause after line two', 'remove the cards',
    'Haz los subtítulos más grandes', 'Cambia el color de la tarjeta', 'Mets les sous-titres plus gros', 'Mach die Untertitel größer', 'Ingrandisci i sottotitoli', 'Aumenta a legenda', 'Maak de ondertiteling groter', '字幕大一点', 'ボタンの言葉を変えて',
    'I like it', 'me gusta', 'Is it ready?',
    'I like it, launch it', 'me gusta, lánzalo', 'Perfecto, gracias', 'looks good', 'It looks great!', 'Which one would you launch first?', '¿Está listo?', 'Super, merci', 'nice!', '很好', 'Launch it', 'Why did you choose that?',
    'make the captions bigger and brighter', 'The cards come in too late, a bit earlier', 'Cut the silence after line two', 'use a darker colour', 'Leave the logo out',
    // What the second opinion marks as free is done over the film there is, whatever it names.
    'boat, free: cut his whole line "Wait... how?" and start on her face. quiet-phone, free: keep the cards until she stops talking.', '`boat`, free: bring the cards in on "post", when he says it.',
  ];
  for (const text of free) assert.equal(asksReshoot(text), false, String(text));
});

test('nobody in a scene says what the product got them, in the languages of the ads, nor passes for a customer', async () => {
  const { checkFilms } = await import('../server/check.mjs');
  const business = { name: 'Slotly', proof: [{ text: '“The phone finally stopped ringing in the middle of a cut”, Marta Ruiz, barber', author: 'Marta Ruiz', where: 'independent' }] };
  const found = (say, change = () => {}) => checkFilms(film((one, raw) => ((one.lines[2].say = say), delete one.lines[2].key, change(one, raw))).plan, { business }).filter((finding) => ['made-up-result', 'customer-name', 'customer-words'].includes(finding.id));
  const results = ['It saved me ten hours a week.', 'My sales doubled with it.', 'I got 10,000 followers.', 'I made $500 with it.', 'It makes me money while I sleep.', 'Me ahorra diez horas a la semana.', 'Mis ventas se han duplicado.', 'J’ai doublé mes ventes.', 'Das hat mir zehn Stunden gespart.', 'Ganhei mil seguidores.', 'Ho raddoppiato le vendite.'];
  for (const say of results) assert.deepEqual(found(say).map((finding) => [finding.id, finding.level, finding.shot]), [['made-up-result', 'fail', 'quiet-phone']], say);
  for (const say of ['I got clients waiting.', 'It made me laugh.', 'I run twelve accounts.', 'I get my evenings back.', 'I made dinner for six people.', 'My clients are up at six.', 'Mis clientes vienen a las diez.', 'J’ai gagné, tu paies.']) assert.deepEqual(found(say), [], say);
  assert.deepEqual(found('Marta Ruiz told me about it.').map((finding) => finding.id), ['customer-name']);
  assert.deepEqual(found('The phone finally stopped ringing in the middle.').map((finding) => finding.id), ['customer-words']);
  assert.deepEqual(found('So who books people in?', (one) => (one.people[1].name = 'Marta Ruiz')).map((finding) => finding.id), ['customer-name']);
});

// ---------------------------------------------------------------- a change on the page

const two = () => {
  const raw = example();
  raw.hooks.push({ ...structuredClone(raw.hooks[0]), id: 'other' });
  return raw;
};

test('the page turns versions on and off and takes them out, and one is always left', () => {
  const raw = two();
  const off = editFilms(raw, { hook: { id: 'other', off: true } });
  assert.deepEqual(off.hooks.map((hook) => hook.off), [undefined, true]);
  assert.equal(raw.hooks[1].off, undefined, 'the plan given is left as it was');
  assert.deepEqual(editFilms(off, { hook: { id: 'other', off: false } }), raw);
  assert.deepEqual(editFilms(raw, { hook: { id: 'quiet-phone', remove: true } }).hooks.map((hook) => hook.id), ['other']);
  assert.deepEqual(editFilms(raw, { only: 'other' }).hooks.map((hook) => hook.off), [true, undefined]);
  assert.deepEqual(editFilms(off, { all: true }), raw);
  assert.throws(() => editFilms(off, { hook: { id: 'quiet-phone', off: true } }), /at least one version/);
  assert.throws(() => editFilms(off, { hook: { id: 'quiet-phone', remove: true } }), /at least one version/);
  assert.throws(() => editFilms(raw, { only: 'gone' }), /not in the plan any more/);
});

test('filming one again is one more take of it, and taken back it is the film already paid for', () => {
  const key = (raw) => takeKey(read(raw).plan, read(raw).plan.hooks[0]);
  const again = editFilms(boat(), { retake: 'take:boat' });
  assert.notEqual(key(again), key(boat()));
  assert.notEqual(key(editFilms(again, { retake: 'take:boat' })), key(again));
  assert.deepEqual(editFilms(again, { undo: 'take:boat' }), boat());
  assert.deepEqual(editFilms(boat(), { undo: 'take:boat' }), boat(), 'there is nothing before the first');
  assert.throws(() => editFilms(boat(), { retake: 'voice:l1' }), /nothing like that/);
});

test('the page changes the colour, the AI line and the text of the post, and sends the rest to the chat', () => {
  const raw = editFilms(boat(), { look: { field: 'lime' }, disclose: true, caption: '  New\nwords. ' });
  assert.deepEqual([raw.look, raw.disclose, raw.caption], [{ field: 'lime' }, true, 'New words.']);
  assert.equal('disclose' in editFilms(raw, { disclose: false }), false);
  for (const patch of [{ look: { field: 'grey' } }, { caption: ' ' }, { hook: { id: 'boat', say: 'Hi' } }, { place: 'A bar.' }, {}]) assert.throws(() => editFilms(boat(), patch), /in the chat|not a colour|Write the words/);
});

test('the names the page uses are the ones written down, also when the brain left some out', () => {
  const raw = two();
  delete raw.hooks[0].id;
  delete raw.hooks[0].name;
  raw.hooks.unshift(null);
  const ids = read(raw).plan.hooks.map((hook) => hook.id);
  assert.deepEqual(ids, ['film-1', 'film-2', 'other']);
  assert.deepEqual(editFilms(raw, { hook: { id: 'film-2', off: true } }).hooks.map((hook) => [hook.id, hook.off]), [['film-2', true], ['other', undefined]]);
});

// ---------------------------------------------------------------- the checks before paying

test('what would spoil a filming is found before it is paid', () => {
  const found = (change, options) => codes(film(change).plan, options);
  assert.ok(found((one) => (one.lines[0].to = 0.5)).includes('line-fast'));
  assert.ok(found((one) => (one.lines = [{ who: 'client', say: 'No.', from: 0, to: 5 }, ...one.lines.slice(3)])).includes('line-slow'));
  assert.ok(found((one) => (one.lines[0].from = 0.8)).includes('late-start'));
  assert.ok(found((one) => (one.lines[0].say = 'I was wondering this morning why on earth your old phone never rings at all here.')).includes('long-opening'));
  assert.ok(found((one) => delete one.end).includes('no-close'));
  assert.ok(found((one) => (one.seconds = 28)).includes('long-film'));
  assert.ok(found((one) => (one.lines = one.lines.slice(0, 3))).includes('few-words'));
  assert.ok(found(undefined, { product: ['Nobody Said It'] }).includes('no-product'));
  assert.ok(found((one) => (one.lines[3].say = 'They do.') && (one.lines[6].say = 'I had Slotly for it.'), { product: ['Slotly'] }).includes('late-product'));
  assert.deepEqual(codes(read({ ...example(), hooks: [{ ...example().hooks[0], off: true }] }).plan), [], 'a version left out is not checked');
});

test('the cards belong to the line that names most of them, and what would keep them from being read is said while it is free', () => {
  const cards = (lines, ...on) => ({ lines: lines.map((say) => ({ say })), cards: { items: on.map((word) => ({ on: word, title: word })) } });
  assert.equal(cardsLine(cards(['I post at noon.', 'I post, reply and plan.', 'Nice.'], 'post', 'reply', 'plan')), 1);
  assert.equal(cardsLine(cards(['I post.', 'I reply.'], 'post', 'reply')), 0, 'the first of two alike');
  assert.equal(cardsLine(cards(['Hello.'], 'post')), -1);
  assert.equal(cardsLine({ lines: [{ say: 'Hello.' }] }), -1, 'a scene without cards');
  const about = (change) => codes(film(change).plan).filter((code) => code.startsWith('cards-'));
  assert.deepEqual(about(() => {}), []);
  assert.deepEqual(about((film) => film.cards.items.push({ on: 'Slotly', title: 'Slotly' })), ['cards-apart'], 'a word of another line');
  assert.deepEqual(about((film) => Object.assign(film.lines[4], { to: 7.3 })), ['cards-fast']);
  assert.deepEqual(about((film) => (film.cards.items[1].on = 'scissors')), ['cards-late'], 'and somebody talks right after it');
  assert.deepEqual(about((film) => ((film.cards.items[1].on = 'scissors'), Object.assign(film.lines[5], { from: 9.6, to: 11.4 }))), [], 'there is time after it');
});

test('a silence is a fault unless something is written to happen in it', () => {
  const quiet = (one) => {
    one.lines[6].from = 12;
    one.lines[6].to = 13.2;
    one.action = one.action.slice(0, 1);
  };
  assert.ok(codes(film(quiet).plan).includes('dead-air'));
  assert.ok(!codes(film((one) => (quiet(one), (one.action = [{ from: 11, to: 11.9, what: 'She stops and looks up.' }]))).plan).includes('dead-air'));
});

test('what is wrong in the sketch is found too, with its second and the film it is in', () => {
  const { plan } = film((one) => (one.stage.camera[1].angle = 180));
  const [finding] = filmFindings(plan);
  assert.deepEqual([finding.id, finding.level, finding.shot], ['sketch-speaker-behind', 'fail', 'quiet-phone']);
  assert.ok(finding.at >= 4.8 && finding.at < 9);
});

test('everything a viewer hears or reads is handed to the checks of the words', () => {
  const texts = filmWords(read(example()).plan).map((one) => one.text);
  for (const text of ['Your phone hasn\'t rung once.', 'On your own page', 'Slotly', 'Fewer calls.', 'Start free']) assert.ok(texts.includes(text), text);
  assert.ok(texts.at(-1).startsWith('The phone stopped ringing.'));
});

test('a scene written in the place of one not filmed yet adds to pay only what it costs more', async () => {
  const { inPlace } = await import('../server/script.mjs');
  const { addedCost, addedWhy } = await import('../server/creative.mjs');
  const due = (hook, usd, key = `${hook}-${usd}`) => ({ kind: 'take', hook, usd, key });
  const before = [due('one', 1.52), due('fishing', 1.52)];
  const added = (now, ids) => addedCost(inPlace(before, ['one', 'fishing', 'paid'], ids), now);
  assert.equal(added([due('one', 1.52), due('barber', 1.52)], ['one', 'barber', 'paid']), 0);
  assert.equal(added([due('one', 1.52), due('barber', 1.6)], ['one', 'barber', 'paid']), 0.08, 'a second longer');
  assert.equal(added([due('one', 1.52), due('barber', 1.52), due('gym', 1.4)], ['one', 'barber', 'paid', 'gym']), 1.4, 'one more than there were');
  assert.equal(added([due('one', 1.52), due('fishing', 1.52), due('paid', 1.44)], ['one', 'fishing', 'paid']), 1.44, 'one that was filmed and is filmed again');
  assert.equal(added([due('one', 1.52)], ['one', 'paid']), 0, 'one taken out');
  assert.equal(addedWhy(inPlace(before, ['one', 'fishing'], ['one', 'barber']), [due('one', 1.52), due('barber', 1.52)]), null);
});
