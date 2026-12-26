import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkLayout, checkPlan, drawnTexts, textBox, TIKTOK_RISK } from '../server/check.mjs';
import { SAFE, buildAss, buildTimeline, evenWords, inSafe, normalizePlan, previewTimeline } from '../server/creative.mjs';

// The checks before paying (SPEC 4.4 and TikTok's rules of 9 Dec 2026) and the look of LOOK 9, on plain values.

const footage = [
  { name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true, screen: { still: [{ from: 20, to: 30 }] } },
  { name: 'logo.png', kind: 'image', seconds: 0, width: 512, height: 512, ready: true },
];
const raw = (change = {}) => ({
  language: 'en',
  voice: { name: 'Liam' },
  landing_url: 'https://acme.com/start',
  hook_visual: { kind: 'footage', file: 'demo.mp4', from: 0, to: 4 },
  hooks: [
    { id: 'h1', say: 'Your posts go out while you sleep.', show: 'Posts while you sleep' },
    { id: 'h2', say: 'One prompt, every network.', show: 'One prompt', style: 'card', kicker: 'New' },
    { id: 'h3', say: 'Which network is still waiting?', show: 'Still waiting?', style: 'typed', ask: 'Post this everywhere', answer: 'Done' },
  ],
  beats: [
    { say: 'Paste one link and watch it go.', show: 'Paste one link', visual: { kind: 'footage', file: 'demo.mp4', from: 2, to: 9 } },
    { say: 'It went out at nine.', visual: { kind: 'proof', quote: 'Set up in five minutes, then it posted on its own.', by: 'Ana, review on g2.com' } },
    { say: 'Start free at acme.com.', visual: { kind: 'card', title: 'Acme', line: 'Free plan', url: 'acme.com', logo: 'logo.png' } },
  ],
  ...change,
});
const read = (change) => {
  const { plan, problems } = normalizePlan(raw(change), footage);
  assert.deepEqual(problems, []);
  return plan;
};
const ids = (findings) => findings.map((finding) => `${finding.level} ${finding.id} ${finding.shot ?? ''}`.trim());
const takes = (plan) => Object.fromEntries([...plan.hooks, ...plan.beats].map((line) => [line.id, { seconds: 2, words: evenWords(line.say, 2) }]));

test('a plan that follows the rules has nothing to fix', () => {
  const plan = read();
  assert.deepEqual(checkPlan(plan, { footage }), []);
  assert.deepEqual(checkPlan(null), []);
});

test("TikTok's absolute words: no exception for proof, only for a feature's own name or the viewer's own things", () => {
  const plan = read();
  plan.beats[0].say = 'The best way to post, and the only one you need.';
  plan.beats[1].visual.quote = 'The No. 1 tool we tried.';
  const found = checkPlan(plan, { footage });
  assert.deepEqual(ids(found).filter((one) => one.includes('absolute')), ['fail absolute b1', 'fail absolute b2']);
  assert.ok(found[0].what.includes(TIKTOK_RISK) && found[0].what.includes('even with proof'));
  assert.doesNotMatch(found[0].what, /will be rejected/);
  for (const line of ['#1 in its class.', 'Number one for agencies.', 'The fastest way.', 'The most loved app.', "The world's simplest API.", 'The first tool that does it.']) {
    plan.beats[0].say = line;
    plan.beats[1].visual.quote = 'Set up in five minutes, then it posted on its own.';
    assert.deepEqual(ids(checkPlan(plan, { footage })), ['fail absolute b1'], line);
  }
  // A feature the business names that way, the viewer's best post, how a post did.
  plan.beats[0].say = 'See the best time to post for each account.';
  assert.deepEqual(checkPlan(plan, { footage, business: { offer: { what: 'Analytics with the best time to post per account.' } } }), []);
  assert.deepEqual(ids(checkPlan(plan, { footage })), ['fail absolute b1'], 'not a feature of this business');
  plan.beats[0].say = 'Find your best post, and which one did best.';
  assert.deepEqual(checkPlan(plan, { footage }), []);
  // "The first" of a span of time, "make the most of": ordinary phrases, not a ranking, and never sent to the planner.
  for (const line of ['In the first week, make the most of every post.', 'The first 3 seconds decide it.', 'Do it the first time.']) {
    plan.beats[0].say = line;
    assert.deepEqual(checkPlan(plan, { footage }), [], line);
  }
  for (const line of ['The first app that posts everywhere.', 'The most popular way to post.']) {
    plan.beats[0].say = line;
    assert.deepEqual(ids(checkPlan(plan, { footage })), ['fail absolute b1'], line);
  }
  // A feature's name is looked for where the business names what it sells, not in a review title its research quotes.
  const business = {
    offer: { what: 'Analytics with the best time to post per account.' },
    proof: [{ text: 'Rated "best overall for developers" in a review roundup.' }],
    angles: [{ angle: 'The best tool for every developer.' }],
  };
  plan.beats[0].say = 'Upload-Post is the best overall for developers.';
  assert.deepEqual(ids(checkPlan(plan, { footage, business })), ['fail absolute b1'], 'a phrase of its research is no feature');
  plan.beats[0].say = 'See the best time to post for each account.';
  assert.deepEqual(checkPlan(plan, { footage, business }), []);
});

test('promised outcomes, unbacked counts, calls to swipe, a competitor run down', () => {
  const plan = read();
  const say = (text, extra = {}) => {
    plan.beats[0].say = text;
    return ids(checkPlan(plan, { footage, ...extra }));
  };
  assert.deepEqual(say('Get more followers with every post.'), ['fail promise b1']);
  assert.deepEqual(say('Guaranteed to work.'), ['fail promise b1']);
  assert.deepEqual(say('Results in 3 days.'), ['fail promise b1']);
  assert.deepEqual(say('It reached 1,922 views and 41 saves.'), [], 'a result shown is not a promise');
  assert.deepEqual(say('Post 3x faster than by hand.'), ['fail counted b1']);
  assert.deepEqual(say('It saves 5 hours a week.'), ['fail counted b1']);
  assert.deepEqual(say('It saves 5 hours a week.', { business: { proof: [{ claim: 'Teams save 5 hours a week (survey, 2026).' }] } }), [], 'backed by the business facts');
  assert.deepEqual(say('Swipe up to try it.'), ['fail call b1']);
  assert.deepEqual(say('Tap here now.'), ['fail call b1']);
  assert.deepEqual(say('Click the link below.'), ['fail call b1']);
  assert.deepEqual(say('Unlike Brightpost, it just works.', { competitors: [{ name: 'Brightpost' }] }), ['fail competitor b1']);
  assert.deepEqual(say('It posts to Brightpost too.', { competitors: [{ name: 'Brightpost' }] }), [], 'named, not run down');
  assert.deepEqual(say('See it before and after.'), ['warn before-after b1']);
});

test("a compare opening's old way names neither a brand nor a figure", () => {
  const plan = read({ hooks: [{ id: 'h1', say: 'Posting by hand is over.', show: 'Stop posting by hand', style: 'compare', before: ['Log in to 9 apps', 'Copy from Buffer.com', 'Paste it again'] }] });
  const found = checkPlan(plan, { footage });
  assert.deepEqual(ids(found), ['warn compare-before h1', 'warn compare-before h1']);
  assert.match(found[0].what, /names a figure in the old way \(“Log in to 9 apps”\)/);
  assert.match(found[1].what, /names a brand/);
  // A product named in words, not only as an address.
  const named = read({ hooks: [{ id: 'h1', say: 'Posting by hand is over.', show: 'Stop posting by hand', style: 'compare', before: ['Open Instagram Insights', 'Copy every caption', 'I paste it again'] }] });
  assert.deepEqual(ids(checkPlan(named, { footage })), ['warn compare-before h1']);
  assert.match(checkPlan(named, { footage })[0].what, /names a brand in the old way \(“Open Instagram Insights”\)/);
});

test('a generated presenter is a host, never a customer', () => {
  const plan = read({ presenter: { look: 'A woman at a desk.' }, hook_visual: { kind: 'presenter' } });
  plan.hooks[0].say = 'I use it every day and it saved me hours.';
  assert.ok(ids(checkPlan(plan, { footage })).includes('fail first-person h1'));
  // The owner on camera speaks for himself.
  const own = read({ presenter: { clip: `clip${'a'.repeat(16)}` }, hook_visual: { kind: 'presenter' } });
  own.hooks[0].say = 'I use it every day.';
  assert.ok(!ids(checkPlan(own, { footage })).some((one) => one.includes('first-person')));
});

test('words: the opening, the line on screen, the mark that lands on a word never said', () => {
  const plan = read();
  plan.hooks[0].say = 'This one long opening line goes on and on past nine words.';
  plan.hooks[0].show = 'Six words on the screen here';
  plan.beats[0].visual.mark = { x: 0.1, y: 0.1, w: 0.2, h: 0.05, on: 'dashboard' };
  assert.deepEqual(ids(checkPlan(plan, { footage })), ['warn long-opening h1', 'warn long-show h1', 'warn mark-word b1']);
  plan.beats[0].visual.mark.on = 'link';
  assert.deepEqual(ids(checkPlan(plan, { footage })), ['warn long-opening h1', 'warn long-show h1']);
});

test('the recordings: own-site proof, a still range, too long, shorter than its line', () => {
  const plan = read();
  plan.beats[1].visual.by = 'Ana, review on acme.com';
  plan.beats[0].visual = { ...plan.beats[0].visual, from: 21, to: 29 };
  // A named review on the business's own site is proof (notes I9 4): pointed out only when one on another site is on file.
  assert.deepEqual(ids(checkPlan(plan, { footage })), ['warn still-recording b1']);
  const g2 = { type: 'review', text: 'Set up in ten minutes and it never broke.', author: 'Tom Lee', source_url: 'https://www.g2.com/products/acme' };
  assert.deepEqual(ids(checkPlan(plan, { footage, business: { name: 'Acme', proof: [g2] } })), ['warn still-recording b1', 'warn own-proof b2']);
  const timeline = buildTimeline(plan, 'h1', { ...takes(plan), b1: { seconds: 9, words: evenWords(plan.beats[0].say, 9) } });
  const found = ids(checkPlan(plan, { footage, timeline }));
  assert.ok(found.includes('warn long-recording b1'));
  plan.beats[0].visual = { ...plan.beats[0].visual, from: 2, to: 3 };
  assert.ok(ids(checkPlan(plan, { footage, timelines: { h1: buildTimeline(plan, 'h1', takes(plan)) } })).includes('warn short-recording b1'));
});

test('the script within 2.5 words a second, and every shot as long as its line', () => {
  const plan = read();
  const fast = buildTimeline(plan, 'h1', takes(plan));
  const crowded = { ...fast, seconds: 4 };
  assert.deepEqual(ids(checkPlan(plan, { footage, timeline: crowded })), ['warn word-budget h1']);
  const cut = { ...fast, segments: fast.segments.map((segment, index) => (index === 1 ? { ...segment, spoken: segment.seconds + 1 } : segment)) };
  assert.ok(ids(checkPlan(plan, { footage, timeline: cut })).includes(`warn short-shot ${fast.segments[1].id}`));
});

test('at least three different first frames among the versions on', () => {
  const plan = read({ hooks: [{ id: 'h1', say: 'One.', show: 'One' }, { id: 'h2', say: 'Two.', show: 'Two' }, { id: 'h3', say: 'Three.', show: 'Three', style: 'card' }] });
  const found = checkPlan(plan, { footage });
  assert.deepEqual(ids(found), ['warn same-first-frame']);
  assert.match(found[0].what, /^Versions 1 and 2 start on the same picture/);
  assert.deepEqual(checkPlan(read(), { footage }), [], 'plain, card and typed are three');
});

test('the close says what to do and where', () => {
  const plan = read();
  plan.beats[2] = { ...plan.beats[2], say: 'That is all.', visual: { ...plan.beats[2].visual, url: null, title: 'Acme', line: 'Free plan' } };
  assert.deepEqual(ids(checkPlan(plan, { footage })), ['warn close b3']);
  plan.beats[2].say = 'Start free at acme.com.';
  assert.deepEqual(checkPlan(plan, { footage }), []);
});

test('the text the cut draws is read back with its box', () => {
  const plan = read();
  const timeline = previewTimeline(plan, 'h1', {});
  const texts = drawnTexts(buildAss(timeline));
  assert.ok(texts.length > 10);
  for (const item of texts) {
    assert.ok(item.em >= 30, `${item.style} ${item.text}`);
    assert.ok(inSafe(textBox(item)), `${item.style} “${item.text}” is inside the safe area`);
  }
  const box = textBox({ text: 'Hello', x: 136, y: 400, em: 100, weight: 'heavy', track: 0 });
  assert.equal(box.x, 136);
  assert.ok(Math.abs(box.y - 440.8) < 1e-9);
  assert.ok(Math.abs(box.h - 70) < 1e-9);
});

test('LOOK 9 on a version: inside the safe area, sizes, words from frame 0, the window, no face on the proof', () => {
  const plan = read();
  const timeline = buildTimeline(plan, 'h1', takes(plan));
  assert.deepEqual(checkLayout(plan, timeline), []);
  const line = (text, x, y, fs, style = 'Caption', start = '0:00:00.00') => `Dialogue: 6,${start},0:00:01.00,${style},,0,0,0,,{\\an7\\pos(${x},${y})\\fnMontserrat ExtraBold\\fs${fs}\\fsp-2\\1c&H111111&}${text}`;
  const ass = [line('Fits.', 136, 300, 122), line('Runs right past the edge of it', 600, 300, 122, 'Caption', '0:00:00.50'), line('tiny', 136, 500, 70), line('label', 136, 600, 40, 'Label')].join('\n');
  const found = checkLayout(plan, timeline, { ass });
  assert.deepEqual(found.map((one) => `${one.level} ${one.id} ${one.shot}`), [`fail outside-safe ${timeline.segments[0].id}`, `warn small-text ${timeline.segments[0].id}`]);
  assert.match(found[0].what, /reaches past the part of the screen TikTok leaves clear/);
  assert.ok(found[0].fix.includes(`x ${SAFE.left} to ${SAFE.right}`));
  // Nothing on the first frame but the AI line.
  const late = [line('Later.', 136, 300, 122, 'Caption', '0:00:01.00'), line('AI', 136, 280, 47, 'Notice')].join('\n');
  assert.ok(checkLayout(plan, timeline, { ass: late }).some((one) => one.id === 'empty-start'));
  // The person's window over the lit lines, and a face on the proof.
  const proof = timeline.segments.findIndex((segment) => segment.visual?.kind === 'proof');
  const framed = timeline.segments.map((segment, index) => ({
    ...segment,
    ...(index === 1 ? { frame: { corner: { x: 654, y: 900 }, recording: { lit: { x: 600, y: 950, w: 300, h: 60 } } } } : {}),
    ...(index === proof ? { face: 'corner' } : {}),
  }));
  const more = checkLayout(plan, { ...timeline, segments: framed });
  assert.deepEqual(more.map((one) => `${one.id} ${one.shot}`).sort(), [`face-on-proof ${timeline.segments[proof].id}`, `window-over-lit ${timeline.segments[1].id}`].sort());
  framed[1].frame.recording.lit = { x: 120, y: 700, w: 400, h: 60 };
  assert.ok(!checkLayout(plan, { ...timeline, segments: framed }).some((one) => one.id === 'window-over-lit'));
});

test('words the screen cannot hold whole: a line cut short, a word broken in two', () => {
  const plan = read({
    hooks: [
      { id: 'h1', say: 'Posting by hand is over.', show: 'Stop posting by hand', style: 'compare', before: ['Open the insights tab on every account', 'Copy every caption', 'Paste it again'] },
      { id: 'h2', say: 'One prompt, every network.', show: 'Claude reads Instagramanalyticsdashboards instantly', style: 'card', kicker: 'New' },
      { id: 'h3', say: 'Which network is still waiting?', show: 'Still waiting?', style: 'typed', ask: 'Post this everywhere', answer: 'Your October 8 reel with 1,922 views' },
    ],
  });
  const found = (hook) => checkLayout(plan, previewTimeline(plan, hook, {})).filter((one) => ['cut-text', 'broken-word'].includes(one.id));
  assert.deepEqual(found('h1').map((one) => `${one.level} ${one.id} ${one.shot}`), ['warn cut-text h1']);
  assert.match(found('h1')[0].what, /“Open the insights tab on every…” is cut short/);
  assert.deepEqual(found('h2').map((one) => `${one.id} ${one.shot}`), ['broken-word h2']);
  assert.match(found('h2')[0].what, /“Instagramanalyticsdashboards” is too long for a line and is broken in two/);
  // A line drawn word by word is named whole; a word typed letter by letter is never taken for a broken one.
  assert.deepEqual(found('h3').map((one) => `${one.id} ${one.shot}`), ['cut-text h3']);
  assert.match(found('h3')[0].what, /“Your October 8 reel with…”/);
  // The plan of the first test has none of either.
  const fine = read();
  for (const hook of fine.hooks) assert.deepEqual(checkLayout(fine, previewTimeline(fine, hook.id, {})).filter((one) => ['cut-text', 'broken-word'].includes(one.id)), [], hook.id);
});

test("TikTok's wording rules hold in every language an ad is made in, and the close is read in it too", () => {
  const es = read({ language: 'es' });
  const say = (plan, text) => {
    plan.beats[0].say = text;
    return ids(checkPlan(plan, { footage })).filter((one) => !one.includes('language'));
  };
  assert.deepEqual(say(es, 'La mejor herramienta, número uno.'), ['fail absolute b1']);
  assert.deepEqual(say(es, 'Más seguidores garantizados en 3 días.'), ['fail promise b1']);
  assert.deepEqual(say(es, 'Desliza hacia arriba y toca aquí.'), ['fail call b1']);
  assert.deepEqual(say(es, 'Ahorra 5 horas a la semana.'), ['fail counted b1']);
  assert.deepEqual(say(es, 'Encuentra tu mejor publicación.'), [], 'the viewer\'s own best post');
  for (const [language, line, id] of [
    ['fr', 'Le meilleur outil.', 'fail absolute b1'],
    ['fr', 'Résultats garantis.', 'fail promise b1'],
    ['fr', 'Glissez vers le haut.', 'fail call b1'],
    ['de', 'Das beste Tool für dich.', 'fail absolute b1'],
    ['de', 'Mehr Follower in 3 Tagen.', 'fail promise b1'],
    ['pt', 'A melhor ferramenta.', 'fail absolute b1'],
    ['it', 'Il migliore strumento.', 'fail absolute b1'],
  ]) assert.deepEqual(say(read({ language }), line), [id], line);
  // A generated presenter speaking as a customer, in Spanish.
  const host = read({ language: 'es', presenter: { look: 'A woman in her thirties.' }, hook_visual: { kind: 'presenter' } });
  host.hooks[0].say = 'Yo uso esto cada día y me ahorró horas.';
  assert.ok(ids(checkPlan(host, { footage })).includes('fail first-person h1'));
  // A right Spanish close is not told it says nothing to do.
  const close = read({ language: 'es' });
  close.beats[2].say = 'Conecta Claude a Upload-Post gratis. Sin tarjeta.';
  assert.ok(!ids(checkPlan(close, { footage })).some((one) => one.includes('close')), JSON.stringify(checkPlan(close, { footage })));
});

test('one language for the whole ad: a line or a quote in another is a mix', () => {
  const plan = read({ language: 'es' });
  plan.beats[0].say = 'Pega un enlace y mira cómo se publica en todas tus redes.';
  plan.beats[1].visual.quote = 'The API is super easy to set up and it works with every network.';
  const mixed = ids(checkPlan(plan, { footage })).filter((one) => one.includes('language'));
  assert.ok(mixed.includes('fail language b2') && !mixed.includes('fail language b1'), mixed.join());
  assert.ok(mixed.includes('fail language h1'), 'the English openings of a Spanish ad');
});

test('the caption is the Spark ad\'s own text: it follows the same rules', () => {
  const plan = read({ caption: 'The best #1 tool for creators. Guaranteed followers. Swipe up!' });
  assert.deepEqual(ids(checkPlan(plan, { footage })).filter((one) => !one.includes('language')), ['fail absolute', 'fail promise', 'fail call']);
  assert.match(checkPlan(plan, { footage })[0].what, /^The caption says/);
});

test('a figure on screen is one its source states: the business facts or what the recordings read', () => {
  const plan = read();
  plan.beats[0].show = '48,000 views';
  // Without a reading of the recording there is nothing to hold it to.
  assert.ok(!ids(checkPlan(plan, { footage })).some((one) => one.includes(' figure ')));
  const readings = { 'demo.mp4': ['It had 1,922 views, 1,646 reach, 41 saves'] };
  assert.deepEqual(ids(checkPlan(plan, { footage, readings })).filter((one) => one.includes(' figure ')), ['fail figure b1']);
  plan.beats[0].show = '1,922 views';
  assert.deepEqual(ids(checkPlan(plan, { footage, readings })).filter((one) => one.includes(' figure ')), []);
  plan.hooks[2].answer = '48,000 views';
  assert.deepEqual(ids(checkPlan(plan, { footage, readings })).filter((one) => one.includes(' figure ')), ['fail figure h3']);
  assert.deepEqual(ids(checkPlan(plan, { footage, readings, business: { proof: [{ claim: '48,000 views in a month.' }] } })).filter((one) => one.includes(' figure ')), []);
});
