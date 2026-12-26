// The owner's own ads that have run, for the brain that writes the next ones: what the network counted for each, and
// the ones that bring signups for least, or whatever they were to bring (conversions.mjs), laid out as pictures. The owner's rule is to copy formats that already work
// where the ad will run; an ad of their own that works there is the best such format there is, and nobody else has it.
//
// Free, and it reads only what OpenAdStudio has: the last numbers read (results.mjs) and the videos kept with the launch or
// still in `creative/out/`.

import { join } from 'node:path';

import { currentWorkspace, readJson } from './config.mjs';
import { countedBy } from './conversions.mjs';
import { fairPrices } from './decide.mjs';
import { kept } from './files.mjs';
import { removeAll } from './held.mjs';
import { ownVideoFile, readLaunch } from './launch.mjs';
import { probe } from './media.mjs';
import { readResults } from './results.mjs';
import { creativeDir } from './studio.mjs';
import { THEIRS, frameSheets } from './theirs.mjs';

/** Views before an ad's numbers say anything, signups before it counts as one that works, and how many of those are laid out. */
export const OURS = { views: 1000, signups: 3, shown: 2 };

const share = (value) => (Number.isFinite(value) ? `${Math.round(value * 1000) / 10}%` : null);

/**
 * The ads that ran long enough to say something, the best first: the ones that work, in the order the call on each ad
 * puts them (decide.mjs), so nobody is told of another best; then by how many stayed six seconds.
 */
export function ranBefore(ws = currentWorkspace()) {
  const results = readResults(ws);
  const launch = readLaunch(ws);
  if (!results || !launch || results.launch_id !== launch.id) return [];
  // The brain is told how many by their own word: in the files it is always `signups`.
  const { one, many } = countedBy(launch);
  const works = (row) => (row.signups ?? 0) >= OURS.signups && Number.isFinite(row.cost_per_signup);
  const rank = new Map(fairPrices(results.rows).map(({ row }, index) => [row.hook, index]));
  return results.rows
    .filter((row) => row.impressions >= OURS.views)
    .sort((one, other) => works(other) - works(one) || (works(one) ? rank.get(one.hook) - rank.get(other.hook) : (other.hold_6s ?? 0) - (one.hold_6s ?? 0)))
    .map((row) => ({ id: row.hook, name: row.label, first_line: row.say, views: row.impressions, stayed_2_seconds: share(row.hold_2s), stayed_6_seconds: share(row.hold_6s), clicked: share(row.ctr), spent: row.spend, [many]: row.signups, [`cost_per_${one}`]: row.cost_per_signup, ...(Number.isFinite(row.value) ? { they_were_worth: row.value } : {}), works: works(row) }));
}

/**
 * The video of an ad that ran, as it ran: the copy kept with the launch, else the made one while it is still that video
 * (one made since under the same name is another). Null when neither is here.
 */
const videoOf = (id, ws) => {
  const own = ownVideoFile(id, 'mp4', ws);
  if (own || !/^[a-z0-9-]{1,40}$/.test(id)) return own;
  const made = join(creativeDir(ws), 'out', `${id}.mp4`);
  const record = readJson(join(creativeDir(ws), 'out', `${id}.json`));
  const ran = readLaunch(ws)?.videos?.[id];
  return kept(made) && ran && [record?.version_hash, record?.plan_hash].includes(ran) ? made : null;
};

/** The ad of the owner's that brings signups for least, with the video it ran with: `{ id, name, file }`, or null when none works yet or its video is not here. */
export function bestOfOurs(ws = currentWorkspace()) {
  for (const ad of ranBefore(ws).filter((one) => one.works)) {
    const file = videoOf(ad.id, ws);
    if (file) return { id: ad.id, name: ad.name ?? ad.id, file };
  }
  return null;
}

/**
 * The frames of the owner's own ads that work, for the writer of the next ones (`creative/ours/`, made new each time):
 * `[{ id, frames }]`, the best first; empty when none works yet or its video is not here. Never stops a run.
 */
export async function layOutOurs(ws = currentWorkspace(), { signal = null } = {}) {
  const dir = join(creativeDir(ws), 'ours');
  removeAll(dir);
  const laid = [];
  for (const { id } of ranBefore(ws).filter((ad) => ad.works).slice(0, OURS.shown)) {
    const file = videoOf(id, ws);
    if (!file) continue;
    try {
      const { seconds } = await probe(file);
      const frames = await frameSheets(file, dir, id, { seconds, signal });
      laid.push({ id, frames: frames.map((sheet) => ({ ...sheet, image: `creative/ours/${sheet.image}` })) });
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  return laid;
}

/**
 * The section of the prompt on the owner's own ads, from what `layOutOurs` answered; empty with nothing to tell. `picked`:
 * the owner chose another ad to follow this time, so theirs teach and none of the videos has to be built like them.
 */
export function oursNote(laid, { picked = false } = {}, ws = currentWorkspace()) {
  const ran = ranBefore(ws);
  if (!ran.length) return '';
  const works = ran.filter((ad) => ad.works);
  const currency = readResults(ws)?.currency || '';
  const { many, act } = countedBy(readLaunch(ws));
  const lines = ["## The owner's own ads that have run", '', `What TikTok counted for this business's own ads, the best first${currency ? ` (money in ${currency})` : ''}. It is worth more than anything about other companies' ads.`, '', '```json', JSON.stringify(ran, null, 1), '```', ''];
  if (!works.length) return [...lines, `None of them has brought enough ${many} to call it one that works. Learn from what held people and what did not.`].join('\n');
  const shown = (laid ?? []).filter((ad) => ad.frames.length && works.some((one) => one.id === ad.id));
  if (shown.length) lines.push(`The frames of ${shown.length === 1 ? 'the one that works' : 'the ones that work best'}, ${THEIRS.perSecond} a second, each stamped with its second:`, '', ...shown.map((ad) => `- \`${ad.id}\`: ${ad.frames.map((sheet) => `\`${sheet.image}\` (seconds ${sheet.from} to ${sheet.to})`).join(', ')}`), '', 'Open every sheet, and read what is said in its captions.', '');
  const best = `\`${works[0].id}\` brings ${many} for least.`;
  if (picked) return [...lines, `${best} The owner picked another ad to follow this time, and every video follows that one: from these, take what holds people and what makes them ${act}.`].join('\n');
  lines.push(`${best} **One of the videos, the first unless the owner asked for something else, is built like it**: the kind of opening, the order of its steps, how long each lasts, when the product is named, how it ends. With other people, another place, another reason to talk and new words: the next one of a series, never the same ad again. Write \`${works[0].id}\` in its \`follows\`.${works[1] ? ` Another one may be built like \`${works[1].id}\` in the same way.` : ''}`);
  return lines.join('\n');
}
