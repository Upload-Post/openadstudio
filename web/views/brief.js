// The research as one Markdown document: what 'Download the brief' saves and 'Copy' copies on Home.
// Home itself (web/views/home.js) is the page; this file only writes the document.

import { hostOf, plainWords, plural, studied, words } from '../core.js';

/** How to run a test, in three steps that follow from what it measures and how many openings it has. */
function runSteps(test, pattern) {
  const hooks = pattern?.first_test.hook_variants.slice(0, 3) ?? [];
  const format = pattern?.first_test.format ? words(pattern.first_test.format) : null;
  const measure = test.metric ? `${test.metric[0].toLowerCase()}${test.metric.slice(1)}`.replace(/\.$/, '') : null;
  return [
    `Record one ${format ?? 'video'}${format && !/video|recording|reel|clip/i.test(format) ? ' video' : ''}, following the beats.`,
    hooks.length > 1 ? `Cut ${hooks.length} versions of it that differ only in the opening line.` : 'Keep everything but the opening line fixed, so the next version can be compared with it.',
    measure ? `Run them side by side and compare ${measure}.` : 'Run them side by side and keep the one that does better.',
  ];
}

/** How much stands behind a pattern, in words: a test is a bet, and this says how good a bet. */
const backing = (pattern) => `seen in ${plural(pattern.seen_in.length, studied())}${studied() === 'video' ? ', none confirmed as a paid ad' : ''}`;
const levelWords = (level) => (level === 'unknown' ? 'Not verified' : `${level[0].toUpperCase()}${level.slice(1)} evidence`);

/**
 * The whole brief as Markdown: what gets copied or saved, complete enough to hand to whoever makes the video.
 * `tests` are the ad ideas in the order they are offered and `notes` the closing words of each research step.
 * `follows` ({ name, url }) is the competitor ad behind the first idea: it is named and linked, and none of
 * its wording goes into the document.
 */
export function markdown({ business, competitors, patterns, inputs }, tests, notes, follows = null) {
  const byId = new Map((patterns?.patterns ?? []).map((pattern) => [pattern.id, pattern]));
  const clean = (text) => plainWords(String(text ?? '').replace(/\*\*|`/g, ''));
  const name = business.name ?? hostOf(inputs?.url ?? '');
  const out = [`# Ad brief for ${name}`, ''];
  if (business.one_liner) out.push(clean(business.one_liner), '');
  const where = [inputs?.url && hostOf(inputs.url), inputs?.market, inputs?.language].filter(Boolean);
  if (where.length) out.push(where.join(' · '), '');
  tests.forEach((test, index) => {
    const pattern = byId.get(test.pattern_id);
    if (index === 0) {
      const hooks = pattern?.first_test.hook_variants ?? [];
      out.push(`## Test this first${pattern ? `: ${pattern.name}` : ''}`, '', `The bet: ${clean(test.statement)}`, '');
      if (follows?.name) out.push(`Follows: ${[follows.name, follows.url].filter(Boolean).join(', ')}`, '');
      if (test.metric) out.push(`- Measure: ${clean(test.metric)}`);
      if (pattern) out.push(`- Evidence: ${levelWords(pattern.strength)}, ${backing(pattern)}`);
      if (pattern?.first_test.format) out.push(`- Format: ${words(pattern.first_test.format)}`);
      if (pattern?.skeleton.length) out.push('', '### The video, beat by beat', '', ...pattern.skeleton.map((beat, at) => `${at + 1}. ${clean(beat)}`));
      if (pattern?.how_to_adapt) out.push('', `### For ${name}`, '', clean(pattern.how_to_adapt));
      if (hooks.length) out.push('', '### Openings to try against each other', '', ...hooks.map((hook, at) => `${at + 1}. ${hook}`));
      if (pattern?.first_test.notes) out.push('', clean(pattern.first_test.notes));
      out.push('', '### To run it', '', ...runSteps(test, pattern).map((step, at) => `${at + 1}. ${step}`), '');
      return;
    }
    if (index === 1) out.push('## Then these', '');
    out.push(`${index + 1}. ${clean(test.statement)}`);
    out.push(...[test.metric && `Measure: ${clean(test.metric)}`, pattern && `Pattern: ${pattern.name}`].filter(Boolean).map((line) => `   - ${line}`));
  });
  if (patterns?.patterns.length) {
    out.push('', '## Patterns found', '');
    for (const pattern of patterns.patterns) out.push(`- **${pattern.name}** (${levelWords(pattern.strength).toLowerCase()}, ${backing(pattern)}). ${clean(pattern.how_to_adapt ?? pattern.description ?? '')}`.trim());
  }
  const findings = notes.filter((note) => note.finding);
  if (findings.length) out.push('', '## What the research found', '', ...findings.map((note) => `- ${clean(note.finding)}`));
  if (business.angles.length) out.push('', '## Angles worth testing', '', ...business.angles.map((angle) => `- ${clean(angle.angle)}${angle.audience ? ` (for ${clean(angle.audience)})` : ''}`));
  const studying = competitors.filter((item) => item.status === 'confirmed');
  if (studying.length) out.push('', '## Competitors studied', '', ...studying.map((item) => `- ${item.name}${item.url ? `, ${hostOf(item.url)}` : ''}`));
  const gaps = notes.filter((note) => note.gap);
  if (gaps.length) out.push('', '## Not verified', '', ...gaps.map((note) => `- ${clean(note.gap)}`));
  out.push('', `Made with OpenAdStudio, ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}.`);
  return out.join('\n');
}
