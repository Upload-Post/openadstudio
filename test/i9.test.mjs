// Stage I9: what the third real run showed (notes I9), on plain values. The whole setup added up, a promise the
// opening makes kept by a later shot, proof from outside the business counted and asked for, a key word's box whole
// with its word, the shot after an opening opening near its close view, the voice guessed nearer its take, and an
// empty or specked scene frame found.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkPlan, isSetup, keepsPromise, promisesIn } from '../server/check.mjs';
import { READING, believableProof, buildAss, buildTimeline, capWide, evenWords, guessSeconds, normalizePlan, proofParts, proofPlace, proofRefusal, proofRivals, proofWhere, rankProof, reviewPlan, shotCamera } from '../server/creative.mjs';
import { SCENE, emptyFindings, emptyShare, specksOf } from '../server/scenes.mjs';
import { guessWhere, normalizeBusiness, normalizeInputs, quoteList, withQuotes } from '../server/workspace.mjs';

const footage = [{ name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true }];
const plan = (hook, beats) => {
  const out = normalizePlan(
    {
      language: 'en',
      voice: { name: 'Liam' },
      presenter: null,
      hook_visual: { kind: 'footage', file: 'demo.mp4', from: 0, to: 4 },
      hooks: [{ id: 'h1', ...hook }],
      beats: [...beats, { role: 'offer', say: 'Start free at acme.com.', visual: { kind: 'card', title: 'Acme', line: 'Start free', url: 'acme.com' } }],
      caption: 'Try it.',
      landing_url: 'https://acme.com/',
      call_to_action: 'SIGN_UP',
    },
    footage
  );
  assert.deepEqual(out.problems, []);
  return out.plan;
};
const shot = (role, say, extra = {}) => ({ role, say, visual: { kind: 'footage', file: 'demo.mp4', from: 4, to: 8 }, ...extra });
const takes = (value, seconds = 3.4) => Object.fromEntries([...value.hooks, ...value.beats].filter((line) => line.say).map((line) => [line.id, { seconds, words: evenWords(line.say, seconds) }]));

// ------------------------------------------------------------------ setup

test('a shot is setup by its role, by what it says or by the dialog it shows, and a result never is', () => {
  assert.equal(isSetup({ role: 'setup', say: 'Here it is.' }), true);
  // The permission shot of the third run had the role "how" (notes I9 2).
  assert.equal(isSetup({ role: 'how', say: 'Claude asks first. You allow once, or always.' }), true);
  assert.equal(isSetup({ role: 'how', say: 'Paste the address in Settings.' }), true);
  assert.equal(isSetup({ role: 'how', say: 'Ask it in plain English.' }), false);
  assert.equal(isSetup({ role: 'result', say: 'It connects every number you need.' }), false);
  assert.equal(isSetup({ role: 'proof', say: 'Wait until you see this.' }), false);
  // What the recording shows in the shot's range: a dialog waiting for a click.
  const beat = { id: 'b1', role: 'how', say: 'Then it reads your posts.', visual: { kind: 'footage', file: 'demo.mp4', from: 4, to: 8 } };
  assert.equal(isSetup(beat, { 'demo.mp4': [{ at: 5, lines: ['Allow once', 'Deny'] }] }), true);
  assert.equal(isSetup(beat, { 'demo.mp4': [{ at: 12, lines: ['Allow once', 'Deny'] }] }), false);
});

test('a line about what the product does is not setup, though it says connect, paste, asks or wait (review of I9)', () => {
  for (const say of ['Upload-Post connects Claude to your Instagram.', 'Paste the post link and ask.', 'It never asks first, it just works.', 'No waiting for exports.', 'You wait for nothing.']) {
    assert.equal(isSetup({ role: 'how', say }), false, say);
  }
  for (const say of ['Connect your accounts once.', 'Paste the server URL into settings.', 'Paste it into Claude.', 'Wait for it to load.']) assert.equal(isSetup({ role: 'how', say }), true, say);
});

test('the setup shots are added up: a connect shot of 4 s and a permission of 4.5 s are flagged together', () => {
  const value = plan({ say: 'Your best post, in one question.', show: 'Your best post' }, [
    shot('setup', 'Add it to Claude with one link.'),
    shot('how', 'Claude asks first. You allow once, or always.'),
    shot('result', 'It answers with your real numbers.'),
  ]);
  const [connect, allow] = value.beats;
  const timed = (a, b) => ({ h1: { hook: 'h1', segments: [{ id: 'h1', seconds: 2 }, { id: connect.id, seconds: a }, { id: allow.id, seconds: b }] } });
  const long = checkPlan(value, { footage, timelines: timed(4, 4.5) }).find((finding) => finding.id === 'setup-long');
  assert.ok(long, 'flagged');
  assert.equal(long.shot, connect.id);
  assert.match(long.what, /set things up .* for about 8\.5 s/);
  assert.match(long.fix, /one connect shot of about 3 s and one approval of about 2 s/);
  // Each under the limit alone, and together within it: nothing to say.
  assert.equal(checkPlan(value, { footage, timelines: timed(3, 2) }).find((finding) => finding.id === 'setup-long'), undefined);
});

// ---------------------------------------------------------------- promises

test('the words of an opening that promise something are found', () => {
  assert.deepEqual(promisesIn('Your top post, and why.').map((one) => one.kind), ['why']);
  assert.deepEqual(promisesIn('How to find your best post').map((one) => one.kind), ['how']);
  const [count] = promisesIn('3 tips to post better');
  assert.deepEqual([count.kind, count.count], ['count', 3]);
  assert.equal(promisesIn('Three things your posts say')[0].count, 3);
  assert.deepEqual(promisesIn('Your best post, found by one prompt.'), []);
});

test('a promise is kept by a later shot that gives it, not by one that only sounds like it', () => {
  const [why] = promisesIn('Your top post, and why.');
  assert.equal(keepsPromise(why, [{ role: 'result', say: 'It won because 41 people saved it.' }]), true);
  assert.equal(keepsPromise(why, [{ role: 'result', say: 'Your Oct 8 reel had 1,922 views.' }]), false);
  // "so it reads views" was taken for a reason before: it is how, not why.
  assert.equal(keepsPromise(why, [{ role: 'how', say: 'Connect it, so it reads views.' }]), false);
  const [how] = promisesIn('How to find your best post');
  assert.equal(keepsPromise(how, [{ role: 'how', say: 'Ask it in plain English.' }]), true);
  // One "first" or "then" alone is in nearly every plan ("Claude asks first."): no steps (review of I9).
  assert.equal(keepsPromise(how, [{ role: 'result', say: 'It answers with your real numbers.' }, { role: 'demo', say: 'Then just ask it.' }, { role: 'demo', say: 'Claude asks first.' }]), false);
  assert.equal(keepsPromise(how, [{ role: 'demo', say: 'First connect it, then ask.' }]), true);
  assert.equal(keepsPromise(how, [{ role: 'demo', say: 'Two steps, and it is done.' }]), true);
  const [count] = promisesIn('3 tips to post better');
  assert.equal(keepsPromise(count, [{ say: 'One.' }, { say: 'Two.' }]), false);
  assert.equal(keepsPromise(count, [{ say: 'One.' }, { say: 'Two.' }, { say: 'Three.' }]), true);
});

test('an opening that promises a why no shot gives is flagged on that version', () => {
  const broken = plan({ say: 'Your top post, and why.', show: 'Your top post' }, [shot('result', 'Your Oct 8 reel had 1,922 views.')]);
  const finding = checkPlan(broken, { footage }).find((one) => one.id === 'promise-kept');
  assert.ok(finding);
  assert.equal(finding.shot, 'h1');
  assert.match(finding.what, /promises .*“why”/);
  const kept = plan({ say: 'Your top post, and why.', show: 'Your top post' }, [shot('result', 'Your Oct 8 reel won because 41 people saved it.')]);
  assert.equal(checkPlan(kept, { footage }).find((one) => one.id === 'promise-kept'), undefined);
});

// ------------------------------------------------------------------- proof

test('the owner’s quotes are read one a line, with who said it and where', () => {
  const quotes = quoteList('"It was working in 5 minutes." Ana Ruiz, CTO https://www.g2.com/products/acme\n\n“Saves me an hour a day.” Tom\nNo quotation marks at all');
  assert.deepEqual(quotes, [
    { text: 'It was working in 5 minutes.', author: 'Ana Ruiz, CTO', source_url: 'https://www.g2.com/products/acme' },
    { text: 'Saves me an hour a day.', author: 'Tom', source_url: null },
    { text: 'No quotation marks at all', author: '', source_url: null },
  ]);
  assert.equal(quoteList(Array.from({ length: 12 }, (_, index) => ({ text: `Quote ${index}` }))).length, 8);
  assert.deepEqual(quoteList([{ text: 'Fine.', source_url: 'javascript:alert(1)' }]), [{ text: 'Fine.', author: '', source_url: null }]);
  assert.deepEqual(normalizeInputs({ url: 'https://acme.com', quotes: quotes.slice(0, 1) }).quotes, quotes.slice(0, 1));
  assert.equal(normalizeInputs({ url: 'https://acme.com' }).quotes, undefined);
  // The checks hold the plan to them as to the business's own proof.
  const business = withQuotes({ name: 'Acme', proof: [] }, quotes.slice(0, 1));
  assert.equal(business.proof[0].type, 'review');
  assert.match(business.proof[0].text, /It was working in 5 minutes\./);
  assert.equal(withQuotes(null, quotes), null);
});

// The third run's business.json, as the research wrote it before I9: author and date inside `text`, no `where`.
const RUN3 = [
  { type: 'number', text: '"Users: 100,000+ registered users" (vendor\'s own figure)', source_url: 'https://www.upload-post.com/' },
  { type: 'logo', text: 'n8n\'s integration page says the node "is built and maintained by our partners at Upload Post and verified by n8n."', source_url: 'https://n8n.io/integrations/upload-post' },
  { type: 'review', text: '"The API is super easy to setup and use, plug and play." Rita Soler, Sr. Software Engineer, Jul 2025', source_url: 'https://www.upload-post.com/reviews' },
  { type: 'review', text: '"it was working within 5 minutes." OSCAR, Sep 2026, who also wrote "Found out about upload post on Claude."', source_url: 'https://www.upload-post.com/reviews' },
  { type: 'case', text: 'Kit Rivers, creator-developer: "He built the clipping tool. The API handles everywhere it goes."', source_url: 'https://www.upload-post.com/customers/' },
  { type: 'case', text: 'Northkin AI / LUMENA, an AI automation agency: "Upload-Post replaced building and maintaining our own publishing integrations across platforms."', source_url: 'https://www.upload-post.com/customers/northkin-lumena/' },
  { type: 'review', text: 'A competitor\'s founder (Brightpost) wrote: "Upload-Post is a well-built posting API."', source_url: 'https://www.brightpost.example/blog/brightpost-vs-upload-post' },
  { type: 'review', text: 'n8n community answer: "Services like Upload-Post.com or Brightpost offer stable APIs specifically for autopublishing content." (user Someone, Nov 28, 2025)', source_url: 'https://community.n8n.io/t/x/227817' },
];
const RIVALS = [
  { name: 'Brightpost', url: 'https://www.brightpost.example/', type: 'direct', status: 'confirmed' },
  { name: 'Buffer', url: 'https://buffer.com/', type: 'indirect', status: 'proposed' },
  { name: 'n8n', url: 'https://n8n.io/', type: 'aspirational', status: 'proposed' },
];
const SITE = { landing_url: 'https://www.upload-post.com/' };

test('a proof’s quote, author and date are read from an entry written before I9, and from one written after', () => {
  assert.deepEqual(proofParts(RUN3[3]), { quote: 'it was working within 5 minutes.', author: 'OSCAR', date: 'Sep 2026', named: true, narrated: false });
  assert.deepEqual(proofParts(RUN3[5]).author, 'Northkin AI / LUMENA', 'a case names its customer first');
  assert.equal(proofParts(RUN3[6]).named, false, 'a description is no name');
  assert.equal(proofParts(RUN3[4]).named, false, 'the business telling of its customer in the third person');
  assert.deepEqual(proofParts({ type: 'review', text: 'Works on every network we use.', author: 'Ana Ruiz', date: 'Mar 2026', where: 'independent' }), { quote: 'Works on every network we use.', author: 'Ana Ruiz', date: 'Mar 2026', named: true, narrated: false });
  assert.equal(proofParts({ type: 'review', text: 'Works.', author: null }).named, false);
  assert.equal(proofPlace('https://www.upload-post.com/reviews?x=1'), 'upload-post.com/reviews');
});

test('where a proof was published is its own word, or read from its link against the business and its competitors', () => {
  const sides = { sites: ['https://www.upload-post.com/'], rivals: ['https://www.brightpost.example/'] };
  assert.equal(proofWhere(RUN3[3], sides), 'business-site');
  assert.equal(proofWhere(RUN3[6], sides), 'competitor');
  assert.equal(proofWhere({ source_url: 'https://www.g2.com/products/x' }, sides), 'independent');
  assert.equal(proofWhere({ source_url: 'https://n8n.io/integrations/x', where: 'partner' }, sides), 'partner');
  // The business's own site wins over what an entry says.
  assert.equal(proofWhere({ source_url: 'https://blog.upload-post.com/a', where: 'independent' }, sides), 'business-site');
  assert.equal(proofWhere({ text: 'x', owner: true }, sides), 'independent', 'the owner vouches for a quote with no link');
  // business.json without `where` still loads, told from the inputs' address.
  // A competitor's page and a partner's page about the integration are told apart from another site (review of I9: they
  // were all stamped "independent" and shown as "on another site").
  const business = normalizeBusiness({ name: 'Upload-Post', proof: RUN3 }, { site: 'https://www.upload-post.com/', rivals: ['https://www.brightpost.example/'] });
  assert.deepEqual(business.proof.map((item) => item.where), ['business-site', 'partner', 'business-site', 'business-site', 'business-site', 'business-site', 'competitor', 'independent']);
  assert.equal(guessWhere({ type: 'review', source_url: 'https://www.acmeshare.example/compare/x' }, { site: 'https://www.upload-post.com/', rivals: ['https://www.acmeshare.example/'] }), 'competitor');
  assert.equal(guessWhere({ type: 'review', source_url: 'https://zapier.com/apps/upload-post/integrations' }, { site: 'https://www.upload-post.com/' }), 'partner');
  assert.equal(guessWhere({ type: 'review', source_url: 'https://www.trustpilot.com/review/upload-post.com' }, { site: 'https://www.upload-post.com/' }), 'independent');
  // Read against the competitors, with no `where` given, a partner's page is no proof either.
  assert.equal(proofWhere({ source_url: 'https://n8n.io/integrations/upload-post' }, sides), 'partner');
  assert.equal(normalizeBusiness({ name: 'X', proof: RUN3 }).proof[0].where, undefined);
  const fresh = normalizeBusiness({ name: 'X', proof: [{ type: 'review', text: 'Fast.', author: 'Ana', date: 'Mar 2026', source_url: 'https://www.g2.com/x', where: 'independent' }, { type: 'review', text: 'Odd.', where: 'somewhere' }] });
  assert.deepEqual(fresh.proof[0], { type: 'review', text: 'Fast.', author: 'Ana', date: 'Mar 2026', source_url: 'https://www.g2.com/x', where: 'independent' });
  assert.equal(fresh.proof[1].where, undefined);
});

test('the proof a stranger believes is ranked: another site, a named customer’s case, a named review on the business’s own page', () => {
  const ranked = rankProof(RUN3, { sites: ['https://www.upload-post.com/'], ...proofRivals(RIVALS), names: ['Upload-Post'] });
  // Out: the figure, the partner's page, the case told by the business, the competitor, the answer that names Brightpost.
  assert.deepEqual(ranked.map((entry) => entry.author), ['Northkin AI / LUMENA', 'Rita Soler', 'OSCAR']);
  assert.equal(ranked[1].cite, 'Rita Soler, on upload-post.com/reviews');
  const g2 = { type: 'review', text: 'Set up in ten minutes and it never broke once.', author: 'Tom Lee', date: 'Feb 2026', source_url: 'https://www.g2.com/products/x/reviews' };
  const withG2 = rankProof([...RUN3, g2], { sites: ['https://www.upload-post.com/'], ...proofRivals(RIVALS) });
  assert.equal(withG2[0].author, 'Tom Lee');
  assert.equal(withG2[0].rank, 0);
  // The business's own name as author is a claim.
  assert.deepEqual(rankProof([{ type: 'review', text: '"Fast and simple."', author: 'Upload Post' }], { names: ['Upload-Post'] }), []);
  // An aspirational competitor (a platform it works with) may be named in a review.
  assert.deepEqual(proofRivals(RIVALS).rivalNames, ['Brightpost', 'Buffer']);
});

test('a named author with a title, an initial or an article is a name; a description of a source is not (review of I9)', () => {
  const by = (author) => proofParts({ type: 'review', text: 'It saved us hours every week.', author, source_url: 'https://www.g2.com/x' }).named;
  for (const author of ['Jane Doe, Founder at Acme', 'Marc Lee, Community Manager at Zapier', 'A. Smith', 'The Content Lab', 'Ana Ruiz, CTO at Acme']) assert.equal(by(author), true, author);
  for (const author of ['A competitor\'s founder', 'a user', 'n8n community answer', 'Founder at Acme', 'Verified buyer', 'Anonymous']) assert.equal(by(author), false, author);
});

test('a quote that boasts reach, or names a rival as a brand, is no proof; the reason given is the one it was left out for', () => {
  const sides = { sites: ['https://www.upload-post.com/'], ...proofRivals(RIVALS), names: ['Upload-Post'] };
  // Review of I9: the customers page's headline about impressions came second in the planner's list.
  const quiz = { type: 'case', text: 'Prof Quiz, faceless video in 6 markets: "One operator, six markets, 8.5 million impressions a month"', source_url: 'https://www.upload-post.com/customers/' };
  assert.deepEqual(rankProof([quiz], sides), []);
  assert.match(proofRefusal(quiz, sides), /boasts views or reach/);
  // "Later" the brand, not "later" the word.
  const later = { type: 'review', text: '"We post later now, all at once." Tom Lee, Jan 2026', source_url: 'https://www.g2.com/x' };
  assert.equal(rankProof([later], { rivalNames: ['Later'] }).length, 1);
  assert.equal(rankProof([{ ...later, text: '"Better than Later for us." Tom Lee' }], { rivalNames: ['Later'] }).length, 0);
  assert.equal(proofRefusal({ type: 'award', text: '"Product of the Day" Product Hunt, Mar 2026' }), 'it is an award, not a customer’s words');
  assert.equal(proofRefusal({ type: 'review', text: 'Great tool.' }), 'it holds no quotation, word for word');
  assert.equal(proofRefusal(RUN3[4], sides), 'it tells of the customer in the business’s words');
  assert.equal(proofRefusal({ type: 'review', text: '"Fast and simple."', author: 'Upload Post' }, sides), 'Upload Post is the business itself');
  // A quote the owner gave with no page is cited by name alone.
  const owner = withQuotes({ name: 'Acme', proof: [] }, [{ text: 'It works every time.', author: 'Ana Ruiz' }]);
  const [given] = believableProof({ landing_url: 'https://acme.com/', beats: [] }, owner);
  assert.equal(given.cite, 'Ana Ruiz');
  const advice = reviewPlan(plan({ say: 'Your best post, in one question.', show: 'Your best post' }, [shot('result', 'It answers with your real numbers.')]), { proofs: [given] }).find((one) => one.id === 'no-proof');
  assert.ok(!/their own words|its source/.test(`${advice.text} ${advice.wish}`), JSON.stringify(advice));
  // A plan quoting reach on a proof shot is told, wherever the quote came from.
  const value = { ...plan({ say: 'Your best post, in one question.', show: 'Your best post' }, [shot('result', 'It answers with your real numbers.'), { role: 'proof', say: 'One operator runs six markets.', visual: { kind: 'proof', quote: 'One operator, six markets, 8.5 million impressions a month', by: 'Prof Quiz', source: 'upload-post.com/customers' } }]), ...SITE };
  const findings = checkPlan(value, { footage, business: { name: 'Upload-Post', proof: [...RUN3, quiz] }, competitors: RIVALS });
  assert.match(findings.find((one) => one.id === 'not-proof').what, /boasts views or reach/);
  const loose = checkPlan(value, { footage, business: { name: 'Upload-Post', proof: RUN3 }, competitors: RIVALS });
  assert.match(loose.find((one) => one.id === 'not-proof').what, /boasts views or reach/);
});

test('an ad with no proof shot is told which review to quote; one on its own site, of the better one on file', () => {
  const business = { name: 'Upload-Post', proof: RUN3 };
  const value = { ...plan({ say: 'Your best post, in one question.', show: 'Your best post' }, [shot('result', 'It answers with your real numbers.')]), ...SITE };
  const missing = checkPlan(value, { footage, business, competitors: RIVALS }).find((one) => one.id === 'no-proof');
  assert.ok(missing);
  assert.match(missing.what, /“Upload-Post replaced building and maintaining our own publishing integrations across platforms\.” Northkin AI \/ LUMENA, on upload-post\.com\/customers/);
  assert.match(missing.fix, /word for word, by Northkin AI \/ LUMENA/);
  // The Create page says it too, in its own words, once.
  const proofs = believableProof(value, business, RIVALS);
  const advice = reviewPlan(value, { proofs, checks: checkPlan(value, { footage, business, competitors: RIVALS }) });
  assert.equal(advice.filter((one) => /no-proof/.test(one.id)).length, 1);
  assert.match(advice.find((one) => one.id === 'no-proof').text, /though a review is on file: “Upload-Post replaced/);
  assert.ok(!advice.some((one) => /—/.test(one.text)), 'no long dash');

  // A named review on its own page is proof: no warning while nothing better is on file.
  const quoting = (quote, by, source) => ({ ...plan({ say: 'Your best post, in one question.', show: 'Your best post' }, [shot('result', 'It answers with your real numbers.'), { role: 'proof', say: 'A user had it running in minutes.', visual: { kind: 'proof', quote, by, source } }]), ...SITE });
  const own = quoting('it was working within 5 minutes.', 'OSCAR', 'upload-post.com/reviews, Sep 2026');
  const ownFindings = checkPlan(own, { footage, business, competitors: RIVALS });
  assert.equal(ownFindings.find((one) => ['no-proof', 'own-proof', 'not-proof'].includes(one.id)), undefined, JSON.stringify(ownFindings.map((one) => one.id)));
  // With a review on another site on file, that one is named.
  const g2 = { type: 'review', text: 'Set up in ten minutes and it never broke once.', author: 'Tom Lee', source_url: 'https://www.g2.com/products/x/reviews' };
  const better = checkPlan(own, { footage, business: { ...business, proof: [...RUN3, g2] }, competitors: RIVALS }).find((one) => one.id === 'own-proof');
  assert.match(better.what, /“Set up in ten minutes and it never broke once\.” Tom Lee, on g2\.com\/products/);
  // A competitor's concession is no proof, and the finding says why.
  const rival = quoting('Upload-Post is a well-built posting API.', 'Brightpost founder', 'brightpost.example, 2026');
  const not = checkPlan(rival, { footage, business, competitors: RIVALS }).find((one) => one.id === 'not-proof');
  assert.match(not.what, /a competitor’s page/);
  assert.match(not.fix, /Quote “Upload-Post replaced/);
});

test('with no believable proof on file, the page says where to add a review', () => {
  const value = plan({ say: 'Your best post, in one question.', show: 'Your best post' }, [shot('result', 'It answers with your real numbers.')]);
  const advice = reviewPlan(value, { proofs: [] });
  const missing = advice.find((one) => one.id === 'no-proof');
  assert.match(missing.text, /No review by a named customer is on file/);
  assert.match(missing.text, /Business page, under Quotes from customers/);
  assert.deepEqual([missing.go, missing.open], ['business', 'biz-quotes']);
  // With no facts yet, the old advice.
  assert.match(reviewPlan(value).find((one) => one.id === 'no-proof').text, /One real review, or a number of users/);
});

// ---------------------------------------------------------------- captions

test('a key word’s box comes in whole on the frame its word does, and never before', () => {
  const value = plan({ say: 'Your best post, found by one prompt.', show: 'One prompt' }, [shot('how', 'Ask it in plain English, then read it.', { key: 'plain English', show: 'Plain English' })]);
  const script = buildAss(buildTimeline(value, 'h1', takes(value))).split('\n');
  const appears = (line) => Number(/\\alpha&HFF&\\t\((\d+),/.exec(line)?.[1] ?? 0);
  const startOf = (line) => line.split(',')[1];
  const boxes = script.filter((line) => line.startsWith('Dialogue: 5,') && line.includes(',Shape,'));
  assert.equal(boxes.length, 2, 'one box a word');
  for (const box of boxes) {
    assert.ok(!/\\fscx0/.test(box), 'never swiped across its word');
    const [x, y] = /\\pos\(([\d.]+),([\d.]+)\)/.exec(box).slice(1).map(Number);
    // The word drawn over it: the caption on the box, in the same event times.
    const word = script.find((line) => {
      if (!line.startsWith('Dialogue: 6,') || !line.includes(',Caption,') || startOf(line) !== startOf(box)) return false;
      const [left, top] = /\\pos\(([\d.]+),([\d.]+)\)/.exec(line).slice(1).map(Number);
      return left > x && left - x < 40 && Math.abs(top - y) < 40;
    });
    assert.ok(word, box);
    assert.equal(appears(box), appears(word), 'the box and its word on the same frame');
  }
});

// ------------------------------------------------------------------ camera

test('the shot right after an opening opens near its close view, at most 1.3 times wider', () => {
  const close = { x: 0.3, y: 0.3, w: 0.2, h: 0.2 };
  const wide = { x: 0, y: 0, w: 1, h: 1 };
  const capped = capWide(wide, close, READING.aim, READING.follow);
  assert.ok(capped.w <= READING.follow * close.w + 1e-9, JSON.stringify(capped));
  assert.ok(capWide(wide, close).w > capped.w, 'any other shot may open wider');
  assert.equal(READING.follow, 1.3);

  const file = { name: 'demo.mp4', kind: 'video', seconds: 30, width: 1920, height: 1080, ready: true, screen: { version: 2, letters: 30, per_second: [] } };
  const lines = Array.from({ length: 6 }, (_, row) => ({ x: 189, y: 380 + row * 44, w: 1451, h: 30, xh: 19, words: [[189, 400], [420, 800], [820, 1640]] }));
  const visual = { kind: 'footage', file: 'demo.mp4', from: 0, to: 4, focus: { x: 0.08, y: 0.3, w: 0.84, h: 0.3 } };
  const after = shotCamera(visual, { file, seconds: 4, lines, language: 'en', follows: true });
  const alone = shotCamera(visual, { file, seconds: 4, lines, language: 'en' });
  // The view it pushes in to (the hold after it creeps a little closer still).
  const ratio = (camera) => camera.keys[0].view.w / camera.keys.find((key) => key.view.w < camera.keys[0].view.w - 1e-9).view.w;
  assert.ok(ratio(after) <= READING.follow + 0.01, `opens ${ratio(after)} times its close view`);
  assert.ok(ratio(alone) > ratio(after));
  // Read at the same size once it is in.
  assert.ok(Math.abs(after.keys.at(-1).view.w - alone.keys.at(-1).view.w) < 1e-6);
});

// ------------------------------------------------------------------- voice

test('the voice is guessed with the pause it takes at a stop, a comma and an address', () => {
  const line = 'Claude asks first. You allow once, or always.';
  // Before: 8 words at 0.4 s and two pauses of 0.15 s, 3.5 s; the take was 4.5 s.
  assert.ok(guessSeconds(line) > 3.7, String(guessSeconds(line)));
  assert.ok(guessSeconds('It ran. It worked.') > guessSeconds('It ran and it worked'));
  assert.ok(guessSeconds('Start at acme.com') > guessSeconds('Start at acme dot'));
  // Measured on real takes of the third run (notes I9 8): within a tenth.
  for (const [say, seconds] of [['Ask Claude which Instagram post did best.', 3.0], ['Start free at upload-post.com.', 2.9]]) {
    assert.ok(Math.abs(guessSeconds(say) - seconds) / seconds < 0.15, `${say}: ${guessSeconds(say)} against ${seconds}`);
  }
});

// ------------------------------------------------------------------ scenes

const W = 1080;
const H = 1920;
const field = (grey = 214) => new Uint8Array(W * H).fill(grey);
const rect = (gray, x, y, w, h, grey = 17) => {
  for (let row = y; row < y + h; row += 1) gray.fill(grey, row * W + x, row * W + x + w);
};
/** Lines of "text": short dark bars every 30 px along a row band, as letters make. */
const text = (gray, top, bottom) => {
  for (let y = top; y < bottom; y += 60) for (let x = 140; x < 940; x += 30) rect(gray, x, y, 14, 36);
};

test('a frame that leaves the clear area black is measured as black, and the field around big words is not', () => {
  const card = field();
  text(card, 300, 880);
  // Below the card, black to the bottom: the chore card of the third run.
  rect(card, 0, 880, W, H - 880, 0);
  const share = emptyShare(card, W, H);
  assert.ok(share.black > 0.4 && share.black < 0.6, JSON.stringify(share));
  assert.ok(share.bare - share.black < 0.01, JSON.stringify(share));
  const full = field();
  text(full, 300, 1470);
  assert.ok(emptyShare(full, W, H).bare < 0.05);
  // The look's own card (review of I9): its words on the top half, the field bare under them to y 1480. Bare, not black.
  const own = field();
  text(own, 300, 880);
  const bare = emptyShare(own, W, H);
  assert.equal(bare.black, 0);
  assert.ok(bare.bare > 0.4 && bare.bare < 0.6, JSON.stringify(bare));
  // The person's room and the recording's band are something on screen.
  assert.ok(emptyShare(card, W, H, { skip: [{ x: 0, y: 880, w: W, h: 600 }] }).black < 0.05);
});

test('a scene is refused when it stays black or mostly bare for over a second, not for a moment, nor for a field around words', () => {
  const frames = (shares) => shares.map(([black, bare], index) => ({ at: index * SCENE.sample, empty: { black, bare } }));
  assert.deepEqual(emptyFindings(frames([[0, 0], [0.5, 0.5], [0.5, 0.5], [0, 0], [0.5, 0.5], [0.5, 0.5], [0.5, 0.5], [0, 0]])), []);
  const [finding] = emptyFindings(frames([[0, 0], [0.16, 0.5], [0.16, 0.5], [0.16, 0.5], [0.16, 0.5], [0.16, 0.5]]));
  assert.equal(finding.code, 'empty');
  assert.equal(finding.at, SCENE.sample);
  assert.match(finding.what, /left 16 % of the clear area \(y 269 to 1480\) black with nothing on it/);
  // The look's card as its words slam in (0.7, 0.55, then 0.27) and its typed opening (0.4): passed.
  assert.deepEqual(emptyFindings(frames([[0, 0.7], [0, 0.7], [0, 0.55], [0, 0.56], [0, 0.41], [0, 0.27], [0, 0.27], [0, 0.27]])), []);
  assert.deepEqual(emptyFindings(frames([[0, 0.4], [0, 0.4], [0, 0.4], [0, 0.4], [0, 0.4], [0, 0.4]])), []);
  const [bare] = emptyFindings(frames([[0, 0.8], [0, 0.8], [0, 0.8], [0, 0.8], [0, 0.8], [0, 0.8]]));
  assert.match(bare.what, /left 80 % of the clear area \(y 269 to 1480\) with nothing on it/);
});

test('a stray mark on a first frame is found: the start of a bar that grows, not the letters', () => {
  const frame = field();
  text(frame, 300, 700);
  // A bar at 2 % of its width: a dash 14 by 20 px, alone.
  rect(frame, 140, 1144, 14, 20);
  const specks = specksOf(frame, W, H);
  assert.equal(specks.length, 1, JSON.stringify(specks));
  assert.ok(specks[0].x <= 140 && specks[0].y <= 1144 && specks[0].x + specks[0].w >= 154);
  const clean = field();
  text(clean, 300, 700);
  assert.deepEqual(specksOf(clean, W, H), []);
  // Under the AI line or the person, a mark is theirs.
  assert.deepEqual(specksOf(frame, W, H, { skip: [{ x: 120, y: 1120, w: 100, h: 80 }] }), []);
});
