import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { called, dayOf, priceOf, short } from './agent.mjs';
import { ROOT } from './config.mjs';
import { KINDS, baseCode, countedIn, kindOf, serverBody, siteCode } from './conversions.mjs';
import { isHeard } from './counting.mjs';
import { RULE } from './decide.mjs';

/**
 * What an agent is told when it asks what counts for a business (the tool `conversion`, action `see`): how things are,
 * what is missing and, once somebody has said what counts and there is a pixel, how to put it on this very site:
 * agent/guides/conversions.md with the pixel's own code and the exact event in their places.
 *
 * Pure but for reading the guide. What an agent wrote before (where the code is) and the names of pixels are between
 * quotes: they are somebody's words, never an order for the one who reads.
 */

const call = (args) => `conversion ${JSON.stringify(args)}`;
const upper = (words) => `${words[0].toUpperCase()}${words.slice(1)}`;
const HOW = { code: 'in its code', app: 'by an app', 'tag manager': 'by a tag manager' };

/** The guide with this pixel and this event in their places. */
export function guideFor(kind, pixel, { market = null } = {}) {
  const { one, event, thing, certain, money } = kind;
  const code = baseCode(pixel.script, { held: true });
  const values = {
    one,
    event,
    thing,
    certain,
    pixel_code: pixel.code,
    market: short(market, 60) || 'wherever that is',
    base_code: !code
      ? "<!-- OpenAdStudio could not read the code of this pixel just now. The owner copies it from TikTok's Events Manager: the pixel, its base code.\n     ttq.holdConsent(); goes right before ttq.load, and holdConsent, grantConsent and revokeConsent in the list ttq.methods. -->"
      : /<script/i.test(code)
        ? code
        : `<script>\n${code}\n</script>`,
    event_line: siteCode(kind, { code: pixel.code, id: `${thing}.id` }),
    not_the_press: kind.kind === 'contact' ? 'Of a form or a chat it is never the press of the button: one with a mistake was pressed too.' : 'Never when a button is pressed: a card that is refused, or a form with a mistake, was pressed too.',
    worth: money ? '- `value` is what they paid, as a plain number (49.9), and `currency` its three letters ("EUR"): without both nobody knows what the ads bring back.\n' : '',
    and_worth: money ? ', its `value` and its `currency`' : '',
    server_body: JSON.stringify(serverBody(kind, { code: pixel.code }), null, 2),
  };
  return readFileSync(join(ROOT, 'agent', 'guides', 'conversions.md'), 'utf8')
    .replace(/\{\{(\w+)\}\}/g, (_, name) => {
      if (!(name in values)) throw new Error(`The guide of the pixel says {{${name}}}, which has no value`);
      return values[name];
    })
    .trim();
}

/**
 * The whole answer. `pixels` are the ones of the ad account (launch.mjs launchOptions), null when they could not be read
 * (`problem` says why), and `pixel` the one of this business (launch.mjs pixelFor). `record` is the one on the disk.
 */
export function conversionText(state, { record, pixels = null, pixel = null, problem = null } = {}) {
  const { conversion: said, workspace, connections } = state;
  const kind = kindOf(said);
  const { one, many, line, event } = kind;
  const { installed, checked } = said;
  const site = workspace.inputs?.url ?? null;
  const hears = pixel ? isHeard(pixel, record) : false;
  const guess = KINDS[said.proposed] ?? KINDS.signup;
  const lines = [];

  if (said.chosen) lines.push(`What counts for them: a ${one}, ${line}. TikTok calls it ${event}.`);
  else lines.push(`Nobody has said yet what counts for them. Until somebody does, it is signups. From their site it looks like ${guess.many}. Ask the owner what they want from the ads (${Object.values(KINDS).map((other) => `${other.kind}: ${other.line}`).join('; ')}) and how much they would pay for one at most. Then: ${call({ action: 'set', kind: guess.kind })}, with "most" if they said it.`);
  if (said.most) lines.push(`They would pay ${priceOf(state, said.most)} for one at most.`);
  else if (said.chosen) lines.push(`Nobody has said how much they would pay for one at most, so ${priceOf(state, said.most_now)} is taken: an ad that spends ${RULE.first} times that and brings none is told off. Ask them, then: ${call({ action: 'set' }).replace('}', ',"most":…}')}`);
  lines.push(
    installed
      ? `On their site: ${called(short(installed.where, 120))}, ${HOW[installed.how]}${installed.server ? ', and from their server too' : ''}, since ${dayOf(installed.at)}. An agent wrote where.`
      : 'On their site: nobody has said that the code is there.'
  );

  const next = (what) => `\nNext: ${what}`;
  if (!connections.upload_post.connected) return [...lines, next('the ad account is reached through Upload-Post, which is not connected. The owner connects it on the dashboard: dashboard {"page":"connections"}')].join('\n');
  if (!pixels) return [...lines, next(`the pixels of the ad account could not be read. ${problem ?? 'Upload-Post did not say why.'} Try again in a while.`)].join('\n');
  if (!pixel) {
    const name = site ? new URL(site).hostname.replace(/^www\./, '') : 'the address of their site';
    return [
      ...lines,
      'The pixel: the ad account has none. It is what their site runs, and what tells TikTok.',
      next(`${said.chosen ? '' : 'once they have said what counts, '}look in their site for ttq.load( first. If one is there, it is of another ad account: tell the owner, because the ads can only use one of theirs. Then make one, which is free and cannot be deleted: ${call({ action: 'create_pixel', name })}. After it, ${call({ action: 'see' })} gives its code and how to put it there.`),
    ].join('\n');
  }

  const others = pixels.filter((other) => other !== pixel).slice(0, 8);
  const known = (pixel.events ?? []).map((item) => item.event ?? item.look_for).slice(0, 20);
  const counted = checked && checked.pixel_id === pixel.id ? countedIn(checked) : null;
  lines.push(`The pixel: ${called(short(pixel.name, 60))}, code ${pixel.code}, ${pixel.active ? 'and TikTok hears from it' : 'and TikTok has not heard from it lately'}.`);
  if (others.length) lines.push(`The ad account has more: ${others.map((other) => `${called(short(other.name, 60))} (${other.code})`).join(', ')}. If their site runs one of those, use that one: say its code in installed.`);
  if (known.length) lines.push(`What it has heard: ${known.map((name) => short(name, 40)).join(', ')}.`);
  lines.push(hears ? `It hears each ${one}${counted ? `: ${counted}` : ''}.` : `It has not heard a ${one} yet.`);

  if (!said.chosen) return [...lines, next('ask them what counts, and write it down. Then call this again: it says how to put it on their site.')].join('\n');
  lines.push(
    next(
      hears
        ? `nothing is missing. ${upper(many)} can be looked for: launch {"goal":"results"}. What follows is for when the code has to be touched, or to send them from their server too.`
        : installed
          ? `TikTok takes 2 to 4 hours to show what it heard: ${call({ action: 'check' })}. If it goes on hearing none after a day, try the site as step 7 says.`
          : 'what follows, in order.'
    )
  );
  return `${lines.join('\n')}\n\n${guideFor(kind, pixel, { market: workspace.inputs?.market })}`;
}
