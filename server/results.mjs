import { statSync } from 'node:fs';
import { join } from 'node:path';

import { currentWorkspace, ensureDir, readJson, writeJson } from './config.mjs';
import { KINDS, countedBy, hears, howMany, mostFor } from './conversions.mjs';
import { readConversion } from './counting.mjs';
import { mostIn } from './currency.mjs';
import { decide } from './decide.mjs';
import { accountDay, adgroupIds, adsProblem, aheadOf, everyAd, isSmart, readLaunch, savedBy, standOf } from './launch.mjs';
import { isActed, takeKey } from './script.mjs';
import { readPlan } from './studio.mjs';
import { UploadPostError, refused, withUploadPost } from './uploadpost.mjs';
import { UserError, list, oneOf, slugify, str, workspaceDir } from './workspace.mjs';

/**
 * Step 6: what the ads did, and what to make next.
 *
 * The numbers come from TikTok through Upload-Post, one row per version.
 * Who signed up is counted by the pixel on the user's site or, without one, by
 * the user: each ad carries its version in `utm_content`, and the user types
 * what their own analytics show. The verdict is arithmetic done here, and so is
 * the call on each ad (decide.mjs): the brain reads both and says what to make
 * next, it does not pick the winner nor what is turned off.
 *
 * `signups` on a row is how many the ad brought of what its launch counts
 * (`launch.counts`, conversions.mjs): signups, or sales, or leads. The name is
 * the one it had when there were only signups; what people read says the right
 * word. A sale and a subscription are worth something too: `value` is what they
 * brought back, `returned` how many times what the ad spent.
 */

/** Below these, a difference between versions is noise. */
export const RESULTS = { minImpressions: 1000, minClicks: 30, minSignups: 10 };

const resultsDir = (ws) => join(workspaceDir(ws), 'results');
const latestFile = (ws) => join(resultsDir(ws), 'latest.json');
const signupsFile = (ws) => join(resultsDir(ws), 'signups.json');
/** What the user says those were worth, for the ones that have a price. */
const valuesFile = (ws) => join(resultsDir(ws), 'values.json');
const reviewFile = (ws) => join(resultsDir(ws), 'review.json');
const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const ratio = (part, whole) => (whole > 0 ? part / whole : null);
const round = (value, digits = 2) => (value === null ? null : Math.round(value * 10 ** digits) / 10 ** digits);

/**
 * How sure a difference between two rates is, as a z score: 1.96 is the usual
 * "19 times out of 20", 1.28 is "4 times out of 5".
 */
export function zScore(hitsA, outOfA, hitsB, outOfB) {
  if (!(outOfA > 0) || !(outOfB > 0)) return 0;
  const pooled = (hitsA + hitsB) / (outOfA + outOfB);
  const spread = Math.sqrt(pooled * (1 - pooled) * (1 / outOfA + 1 / outOfB));
  return spread > 0 ? (hitsA / outOfA - hitsB / outOfB) / spread : 0;
}

const sureness = (z) => (z >= 1.96 ? 'clear' : z >= 1.28 ? 'leading' : 'tie');

/** The best and the second best of `rows` by a rate, with how sure the gap is. */
function compare(rows, hits, outOf) {
  const ranked = rows.filter((row) => outOf(row) > 0).sort((a, b) => hits(b) / outOf(b) - hits(a) / outOf(a));
  if (ranked.length < 2) return null;
  const [best, second] = ranked;
  return { best, second, state: sureness(zScore(hits(best), outOf(best), hits(second), outOf(second))) };
}

/** A version's name inside a sentence: "version 2", and a scene by its own name as it is written. */
const inside = (row) => (/^Version \d+$/.test(row.label) ? row.label.toLowerCase() : row.label);

const pct = (value) => `${(value * 100).toFixed(value < 0.1 ? 2 : 1)} %`;

/**
 * What the numbers support. `by` is the measure the verdict rests on: signups
 * when the user has given enough of them, clicks otherwise. The opening is
 * judged apart, on how many people stayed past two seconds.
 *
 * `text` is one short sentence with the two numbers that carry it, and
 * `caveat` at most nine words: the page shows both on one line. `counts` is
 * what these ads count: they are compared by how many, never by what they were worth.
 */
export function judge(rows, currency = '', counts = KINDS.signup) {
  const needed = RESULTS.minImpressions;
  const alone = rows.length === 1;
  // Only ads people were shown are compared. One that stopped with too few views will never have more, and one just
  // added has none yet: neither is a reason to wait. Two with enough of them are compared, whatever the rest have.
  const shown = rows.filter((row) => row.impressions > 0);
  const enough = shown.filter((row) => row.impressions >= needed);
  const going = shown.filter((row) => row.impressions >= needed || !['paused', 'ended', 'rejected', 'deleted'].includes(row.state));
  const live = enough.length > 1 ? enough : going.length ? going : shown;
  rows = live;
  const behind = rows.filter((row) => row.impressions < needed);
  const opening = compare(live, (row) => row.views_2s, (row) => row.impressions);
  const hook = opening && opening.best.impressions >= needed && opening.second.impressions >= needed && opening.state !== 'tie'
    ? { hook: opening.best.hook, state: opening.state, text: `${opening.best.label} holds more people past two seconds (${pct(opening.best.views_2s / opening.best.impressions)} against ${pct(opening.second.views_2s / opening.second.impressions)} for ${inside(opening.second)}).` }
    : null;

  const none = { by: null, winner: null, caveat: null };
  if (!live.length) return { state: 'none', ...none, text: 'No ad has been shown yet. TikTok usually starts within a day.', hook: null };
  if (behind.length) {
    const least = Math.min(...rows.map((row) => row.impressions));
    return { state: 'early', ...none, text: alone ? `Too early: an ad needs about ${needed.toLocaleString('en-US')} views; this one has ${least.toLocaleString('en-US')}.` : `Too early: each version needs about ${needed.toLocaleString('en-US')} views; the lowest has ${least.toLocaleString('en-US')}.`, hook };
  }

  const signups = rows.reduce((sum, row) => sum + (row.signups ?? 0), 0);
  const clicks = rows.reduce((sum, row) => sum + row.clicks, 0);
  // One filmed scene run by itself is read by its own numbers: nothing can be ahead of nothing.
  if (rows.length === 1 && (signups >= RESULTS.minSignups || clicks >= RESULTS.minClicks)) {
    const [only] = rows;
    const by = signups >= RESULTS.minSignups ? 'signups' : 'clicks';
    const got = by === 'signups' ? `${howMany(signups, counts)} at ${`${(only.spend / signups).toFixed(2)} ${currency}`.trim()} each` : `${pct(clicks / only.impressions)} clicked`;
    return { state: 'tie', by, winner: null, text: `${only.label}: ${got}. ${alone ? 'It ran alone, so there is nothing to compare it with.' : 'No other has been seen enough to compare it with.'}`, caveat: by === 'clicks' ? `Based on clicks. Add ${counts.many} to be sure.` : null, hook: null };
  }
  if (signups >= RESULTS.minSignups) {
    // People who signed up out of people who saw it: the whole road, opening to form.
    const found = compare(live, (row) => row.signups ?? 0, (row) => row.impressions);
    if (found && found.state !== 'tie') {
      const money = (value) => `${value.toFixed(2)} ${currency}`.trim();
      const each = (row) => money(row.spend / row.signups);
      // The version in front has some, or it would not be in front; the one behind it may have none.
      const front = `${howMany(found.best.signups, counts)} at ${each(found.best)}`;
      const second = found.second.signups > 0 ? `${found.second.signups} at ${each(found.second)}` : 'none';
      return {
        state: found.state,
        by: 'signups',
        winner: found.best.hook,
        text: `${found.best.label} ${found.state === 'clear' ? 'wins' : 'is ahead'}: ${front}, ${second} for ${inside(found.second)}.`,
        caveat: found.state === 'leading' ? 'A few more days would settle it.' : null,
        hook,
      };
    }
    return { state: 'tie', by: 'signups', winner: null, text: 'No version is ahead yet.', caveat: null, hook };
  }
  if (clicks >= RESULTS.minClicks) {
    const found = compare(live, (row) => row.clicks, (row) => row.impressions);
    const caveat = `Based on clicks. Add ${counts.many} to be sure.`;
    if (found && found.state !== 'tie') {
      return { state: found.state, by: 'clicks', winner: found.best.hook, text: `${found.best.label} ${found.state === 'clear' ? 'wins' : 'is ahead'}: ${pct(found.best.clicks / found.best.impressions)} clicked, ${pct(found.second.clicks / found.second.impressions)} for ${inside(found.second)}.`, caveat, hook };
    }
    return { state: 'tie', by: 'clicks', winner: null, text: 'No version is ahead yet.', caveat, hook };
  }
  return { state: 'early', ...none, text: alone ? `Too early: an ad needs about ${RESULTS.minClicks} clicks; this one has ${clicks}.` : `Too early: the versions need about ${RESULTS.minClicks} clicks between them; they have ${clicks}.`, hook };
}

/**
 * One row per version out of TikTok's rows, in the order of the launch. What a version says is what its ad was launched
 * with; for a launch from before that was written on the ad, the line read with the last numbers (`known`), and the
 * plan's only when there is neither: a new plan may use the same name for something else.
 *
 * `signups` and `values` are the user's own counts and what they were worth, by version. `insights.counted` is what
 * TikTok counted of anything but signups (`fetchResults`), by ad: where it says nothing, what it had counted stays.
 */
export function buildRows(launch, insights, signups = {}, plan = null, known = [], values = {}) {
  const hooks = launch.settings.hooks;
  const counts = countedBy(launch);
  return hooks.map((hook, index) => {
    const ad = launch.ads[hook];
    const mine = insights.rows.filter((row) => String(row?.dimensions?.ad_id) === ad?.id).map((row) => row.metrics ?? {});
    const sum = (key) => mine.reduce((total, metrics) => total + num(metrics[key]), 0);
    const impressions = sum('impressions');
    const clicks = sum('clicks');
    const spend = round(sum('spend'));
    const entered = Number.isInteger(signups[hook]) && signups[hook] >= 0 ? signups[hook] : null;
    const opening = plan?.hooks.find((item) => item.id === hook);
    const read = known.find((row) => row.hook === hook);
    // What the pixel on the ad reported, when the numbers were asked with it. The owner's own count, from their
    // analytics, is the one that stands when both exist.
    const own = insights.counted?.[ad?.id] ?? null;
    const signedUp = mine.some((metrics) => 'user_registration' in metrics) ? Math.round(sum('user_registration')) : null;
    const tracked = counts.kind === 'signup' ? signedUp : own ? Math.round(own.count) : (read?.signups_tiktok ?? null);
    const counted = entered ?? tracked;
    // TikTok says nothing of an ad that was deleted there: what it had spent and brought stays.
    if (!mine.length && read?.spend > 0) return { ...read, state: ad?.state ?? null };
    const said = (typeof ad?.say === 'string' && ad.say ? ad.say : null) ?? read?.say ?? null;
    return {
      hook,
      // A filmed scene, or a version made outside OpenAdStudio, carries its own name.
      label: typeof ad?.label === 'string' && ad.label ? ad.label : `Version ${index + 1}`,
      say: said ?? opening?.say ?? null,
      // The words on the picture are the plan's only while the ad still says what the plan does.
      show: !said || said === opening?.say ? (opening?.show ?? null) : read?.say === said ? (read.show ?? null) : null,
      state: ad?.state ?? null,
      spend,
      impressions,
      clicks,
      ctr: round(ratio(clicks, impressions), 4),
      cpc: round(ratio(spend, clicks)),
      cpm: round(ratio(spend * 1000, impressions)),
      views_2s: sum('video_watched_2s'),
      views_6s: sum('video_watched_6s'),
      finished: sum('video_views_p100'),
      hold_2s: round(ratio(sum('video_watched_2s'), impressions), 4),
      hold_6s: round(ratio(sum('video_watched_6s'), impressions), 4),
      finish_rate: round(ratio(sum('video_views_p100'), impressions), 4),
      signups: counted,
      cost_per_signup: counted ? round(spend / counted) : null,
      ...(tracked === null ? {} : { signups_tiktok: tracked, signups_by: entered === null ? 'tiktok' : 'you' }),
      ...(counts.money ? broughtBack(spend, { own: values[hook], tiktok: own?.value ?? read?.value_tiktok ?? null }) : {}),
    };
  });
}

/** What an ad brought back, for what has a price: what the user says when they do, else what TikTok does. `returned` is how many times what it spent. */
function broughtBack(spend, { own, tiktok }) {
  const value = Number.isFinite(own) ? own : tiktok;
  return { value: round(value), returned: value === null ? null : round(ratio(value, spend)), ...(tiktok === null ? {} : { value_tiktok: round(tiktok) }) };
}

/** The same of all the ads together. One of which nobody knows adds nothing, and it is null only when that is all of them. */
function totalValue(rows, spend) {
  const known = rows.filter((row) => Number.isFinite(row.value));
  const value = known.length ? known.reduce((sum, row) => sum + row.value, 0) : null;
  return { value: round(value), returned: value === null ? null : round(ratio(value, spend)) };
}

const byLaunch = (file) => {
  const raw = readJson(file);
  return raw && typeof raw === 'object' ? raw : {};
};
/** What the user counted by themselves, by launch and version, and what they said it was worth. */
export const readSignups = (ws = currentWorkspace()) => byLaunch(signupsFile(ws));
const readValues = (ws) => byLaunch(valuesFile(ws));

/** The numbers as they are kept: `before`, the last ones read, and `plan` fill in what the ads do not say. The ones of another network (elsewhere.mjs) bring theirs. */
export function assemble(launch, insights, ws, { before = readResults(ws), plan = readPlan(ws)?.plan ?? null } = {}) {
  const counts = countedBy(launch);
  const signups = readSignups(ws)[launch.id] ?? {};
  const rows = buildRows(launch, insights, signups, plan, before?.launch_id === launch.id ? before.rows : [], readValues(ws)[launch.id]);
  const total = (key) => rows.reduce((sum, row) => sum + (row[key] ?? 0), 0);
  const spend = round(total('spend'));
  const entered = rows.some((row) => row.signups !== null) ? total('signups') : null;
  const currency = insights.currency || launch.account?.currency || '';
  return {
    version: 1,
    launch_id: launch.id,
    pattern_id: launch.pattern_id,
    name: launch.name,
    fetched_at: insights.fetched_at,
    start: insights.start,
    end: insights.end,
    currency,
    // Said to whoever reads the file: "signups" are of this.
    ...(counts.kind === 'signup' ? {} : { counts: counts.kind }),
    rows,
    totals: { spend, impressions: total('impressions'), clicks: total('clicks'), signups: entered, ctr: round(ratio(total('clicks'), total('impressions')), 4), cost_per_signup: entered ? round(spend / entered) : null, ...(counts.money ? totalValue(rows, spend) : {}) },
    verdict: judge(rows, currency, counts),
  };
}

/**
 * Marks the rows whose scene in the plan on file is not the ad that ran (`plan_is_newer`), before the brain reviews them:
 * written again or filmed again under the same name, the plan would tell of somebody else's scene. A filmed scene is told
 * by its film, any other version by its first line.
 */
export function markNewer(ws = currentWorkspace()) {
  const results = readResults(ws);
  if (!results) return;
  const plan = readPlan(ws)?.plan ?? null;
  const launch = readLaunch(ws);
  const rows = results.rows.map(({ plan_is_newer: _, ...row }) => {
    const hook = plan?.hooks.find((item) => item.id === row.hook);
    if (!hook) return row;
    const take = launch?.id === results.launch_id ? launch.ads[row.hook]?.take : null;
    const same = take && isActed(plan) ? take === takeKey(plan, hook) : hook.say === row.say;
    return same ? row : { ...row, plan_is_newer: true };
  });
  writeJson(latestFile(ws), { ...results, rows });
}

/** The last results read, as they are on disk. */
export function readResults(ws = currentWorkspace()) {
  const results = readJson(latestFile(ws));
  return results?.version === 1 && Array.isArray(results.rows) ? results : null;
}

/**
 * TikTok reports a Smart+ ad by the ids of its creatives, never by its own (`smart_plus_ad_id`): asked by the ad's
 * id, the report answers no rows (a real launch read nothing for money it had spent).
 * Out of the ads as TikTok lists them, each creative's id is mapped to the ad it belongs to, for the ads given.
 */
export function smartReportIds(listed, ids) {
  const ours = new Set(ids);
  const map = {};
  for (const ad of Array.isArray(listed) ? listed : []) {
    const adId = String(ad?.smart_plus_ad_id ?? '');
    if (!ours.has(adId)) continue;
    for (const creative of Array.isArray(ad.creative_list) ? ad.creative_list : []) {
      const id = creative?.smart_plus_creative_id;
      if ((typeof id === 'string' || typeof id === 'number') && /^\d{1,30}$/.test(String(id))) map[String(id)] = adId;
    }
  }
  return map;
}

/**
 * Whether a zero of TikTok's is a count. Until the code is on the site nobody tells it of a sale, and an ad is never
 * called bad for what nobody counts. Ads that look for it were only made because TikTok heard one (launch.mjs mustBeHeard).
 */
async function isTold(up, launch, ws) {
  if (isSmart(launch)) return true;
  const counts = countedBy(launch);
  const own = Object.values(launch.ads).map((ad) => ad.pixel_id).filter(Boolean);
  const isTheirs = (id) => !own.length || own.includes(id);
  const { kind, checked } = readConversion(ws);
  if (kind === counts.kind && checked?.heard && isTheirs(checked.pixel_id)) return true;
  return Boolean((await up.pixels(launch.account.id))?.some((pixel) => isTheirs(pixel.id) && hears(pixel, counts)));
}

/**
 * What TikTok counted of anything but signups for each ad, by its own id: `{ [ad]: { count, value } }`, or null when it
 * does not say, or nobody tells it (`isTold`). `asked` are the ids the numbers were asked by, `owner` whose each is (`smartReportIds`), and `rows` the
 * plain numbers. When TikTok's report is refused, ads that look for it still have how many they brought: TikTok calls
 * them the conversions of the ad. What those were worth is not known then.
 */
async function countedOwn(up, launch, { asked, owner, start, end, rows, ws }) {
  const sums = {};
  const add = (id, count, value) => {
    const ad = owner?.[String(id)] ?? String(id);
    const mine = (sums[ad] ??= { count: 0, value: null });
    mine.count += count;
    if (value !== null) mine.value = (mine.value ?? 0) + value;
  };
  try {
    const report = await up.counted(launch.account.id, { ids: asked, start, end, report: countedBy(launch).report });
    for (const [id, { count, value }] of Object.entries(report)) if (count !== null) add(id, count, value);
  } catch (error) {
    if (!(error instanceof UploadPostError)) throw error;
    // The rows are given back to their ads already.
    for (const row of isSmart(launch) ? rows : []) if ('conversion' in (row?.metrics ?? {})) add(row.dimensions?.ad_id, num(row.metrics.conversion), null);
  }
  const counted = Object.values(sums);
  return counted.length && (counted.some(({ count }) => count > 0) || (await isTold(up, launch, ws))) ? sums : null;
}

/** Reads the numbers of the launched ads from TikTok and writes them down. */
export async function fetchResults({ ws = currentWorkspace(), fetchImpl } = {}) {
  const launch = readLaunch(ws);
  const ids = everyAd(launch).map(([, ad]) => ad.id);
  // No ads, or ads that were never on: there are no numbers anywhere, and the page says the same sentence.
  if (!launch || !ids.length || !launch.live_since) throw new UserError('Turn the ads on first.');
  // TikTok counts by the days of the ad account.
  const start = accountDay(launch, Date.parse(launch.live_since));
  const end = accountDay(launch);
  // Ads tied to a pixel are asked with what it reported. An Upload-Post that cannot give that yet still gives the rest.
  const pixel = Object.values(launch.ads).some((ad) => ad.pixel_id || ad.tracked);
  const webEvents = pixel && countedBy(launch).kind === 'signup';
  let insights;
  try {
    insights = await withUploadPost(
      async (up) => {
        const owner = isSmart(launch) ? smartReportIds(await up.smart.list('ads', launch.account.id, { adgroup_ids: adgroupIds(launch) }), ids) : null;
        // What an ad did before TikTok turned it down goes with the one that took its place: they are one version.
        for (const { id, hook } of launch.replaced ?? []) for (const [creative, ad] of Object.entries(owner ?? {})) if (ad === id) owner[creative] = launch.ads[hook]?.id ?? id;
        const asked = owner && Object.keys(owner).length ? Object.keys(owner) : ids;
        const read = async (withEvents) => {
          const answer = await up.insights(launch.account.id, { ids: asked, start, end, ...(withEvents ? { webEvents: true } : {}) });
          // Each row is given back to its ad, so the rows read as a plain launch's.
          if (!owner) return answer;
          return { ...answer, rows: answer.rows.map((row) => ({ ...row, dimensions: { ...row?.dimensions, ad_id: owner[String(row?.dimensions?.ad_id)] ?? row?.dimensions?.ad_id } })) };
        };
        if (!webEvents) {
          const answer = await read(false);
          return pixel ? { ...answer, counted: await countedOwn(up, launch, { asked, owner, start, end, rows: answer.rows, ws }) } : answer;
        }
        try {
          return await read(true);
        } catch (error) {
          // Refused, not failed: for one bad moment of TikTok's the signups counted so far are not given up.
          if (!(error instanceof UploadPostError) || !refused(error) || error.status === 503) throw error;
          return read(false);
        }
      },
      { fetchImpl }
    );
  } catch (error) {
    if (error instanceof UploadPostError) throw new UserError(`TikTok did not give the numbers: ${adsProblem(error)}`);
    throw error;
  }
  // An ad put in, turned on or off while TikTok answered is on the launch by now.
  const now = readLaunch(ws);
  const results = assemble(now?.id === launch.id ? now : launch, { ...insights, fetched_at: new Date().toISOString(), start, end }, ws);
  ensureDir(resultsDir(ws));
  writeJson(latestFile(ws), results);
  return results;
}

/**
 * What the user counted for each version, from their own analytics, and what
 * that was worth (`worth`, by version), for what has a price. A version counted
 * again without saying so is worth what TikTok says. The verdict is worked out
 * again with them; the numbers of TikTok are kept.
 */
export function saveSignups(raw, ws = currentWorkspace(), worth = {}) {
  const results = readResults(ws);
  const launch = readLaunch(ws);
  if (!results || !launch || results.launch_id !== launch.id) throw new UserError('Read the results first.');
  const next = countsOf(launch, results, raw, worth, ws);
  writeJson(latestFile(ws), next);
  return next;
}

/** Writes down what the user counted for the ads of a launch, and answers its numbers with it. */
export function countsOf(launch, results, raw, worth, ws) {
  const counts = countedBy(launch);
  const mine = {};
  for (const hook of launch.settings.hooks) {
    const value = raw?.[hook];
    if (value === '' || value === null || value === undefined) continue;
    const count = Number(value);
    if (!Number.isInteger(count) || count < 0 || count > 1_000_000) throw new UserError(`${counts.many[0].toUpperCase()}${counts.many.slice(1)} are whole numbers.`);
    mine[hook] = count;
  }
  const [before, said] = [readSignups(ws)[launch.id] ?? {}, readValues(ws)[launch.id] ?? {}];
  const values = {};
  for (const hook of Object.keys(mine)) {
    const value = worth[hook] ?? (before[hook] === mine[hook] ? said[hook] : null);
    if (value === undefined || value === null) continue;
    if (!counts.money) throw new UserError(`OpenAdStudio counts what sales and subscriptions are worth, and these ads count ${counts.many}. Leave the value out.`);
    if (typeof value !== 'number' || !(value >= 0) || value > 1_000_000_000) throw new UserError('What they were worth is an amount.');
    values[hook] = round(value);
  }
  ensureDir(resultsDir(ws));
  writeJson(signupsFile(ws), { ...readSignups(ws), [launch.id]: mine });
  if (counts.money) writeJson(valuesFile(ws), { ...readValues(ws), [launch.id]: values });
  // The same rows, with the new counts: nothing is asked of TikTok again.
  const rows = results.rows.map((row) => {
    // A count taken away gives the version back what TikTok's pixel counted, when it counted.
    const counted = mine[row.hook] ?? row.signups_tiktok ?? null;
    return {
      ...row,
      signups: counted,
      cost_per_signup: counted ? round(row.spend / counted) : null,
      ...('signups_tiktok' in row ? { signups_by: row.hook in mine ? 'you' : 'tiktok' } : {}),
      ...(counts.money ? broughtBack(row.spend, { own: values[row.hook], tiktok: row.value_tiktok ?? null }) : {}),
    };
  });
  const entered = rows.some((row) => row.signups !== null) ? rows.reduce((sum, row) => sum + (row.signups ?? 0), 0) : null;
  return { ...results, rows, totals: { ...results.totals, signups: entered, cost_per_signup: entered ? round(results.totals.spend / entered) : null, ...(counts.money ? totalValue(rows, results.totals.spend) : {}) }, verdict: judge(rows, results.currency, counts) };
}

// ----------------------------------------------------------------- review

const VERDICTS = ['winner', 'keep', 'drop', 'unclear'];
/** What a review can send to make next. `new_openings` and `new_footage` are from reviews before ads were filmed scenes. */
const NEXT = ['new_scenes', 'next_pattern', 'more_time', 'new_openings', 'new_footage'];

/** What the brain made of the results, coerced to a known shape. */
export function normalizeReview(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const next = raw.next && typeof raw.next === 'object' ? raw.next : {};
  // Scenes to film next: who is where and what happens, with the first line said. The page shows the lines alone.
  const scenes = list(next.scenes, 3, (item) => {
    const [situation, line] = [str(item?.situation, 400), str(item?.first_line, 300)];
    return situation && line ? { situation, first_line: line } : null;
  });
  const review = {
    generated_at: str(raw.generated_at, 120),
    launch_id: str(raw.launch_id, 40),
    headline: str(raw.headline, 600),
    versions: list(raw.versions, 20, (item) => {
      const hook = typeof item?.hook === 'string' && /^[a-z0-9-]{1,40}$/.test(item.hook) ? item.hook : null;
      return hook ? { hook, verdict: oneOf(item.verdict, VERDICTS, 'unclear'), why: str(item.why, 900) } : null;
    }),
    learned: list(raw.learned, 6, (item) => str(item, 900)),
    next: {
      kind: oneOf(next.kind, NEXT, 'more_time'),
      pattern_id: slugify(str(next.pattern_id, 180) ?? '') || null,
      what: str(next.what, 1200),
      ...(scenes.length ? { scenes } : {}),
      openings: scenes.length ? scenes.map((scene) => scene.first_line) : list(next.openings, 5, (item) => str(item, 300)),
      record: list(next.record, 5, (item) => str(item, 600)),
    },
    caveats: list(raw.caveats, 6, (item) => str(item, 900)),
  };
  return review.headline ? review : null;
}

export function readReview(ws = currentWorkspace()) {
  return normalizeReview(readJson(reviewFile(ws)));
}

/** Checked after the brain writes its review: one that says nothing fails the run that wrote it. */
export function checkReview(ws = currentWorkspace()) {
  const review = readReview(ws);
  if (!review) throw new Error('results/review.json is not a review.');
  return review;
}

/** What the last test taught, for the brain that plans the next one. Empty when there is nothing yet. */
export function learnings(ws = currentWorkspace()) {
  const review = readReview(ws);
  const results = readResults(ws);
  if (!review) return 'No test has been run and reviewed yet: this is the first.';
  const lines = [`The last test (${results?.name ?? 'the one before this'}) was reviewed on ${review.generated_at?.slice(0, 10) ?? 'an earlier day'}: ${review.headline}`];
  for (const item of review.learned) lines.push(`- ${item}`);
  if (review.next.what) lines.push(`What it recommended next: ${review.next.what}`);
  if (review.next.scenes) lines.push('Scenes it proposed:', ...review.next.scenes.map((scene) => `- ${scene.situation} First line: “${scene.first_line}”`));
  else if (review.next.openings.length) lines.push(`Openings it proposed: ${review.next.openings.map((line) => `“${line}”`).join(' / ')}`);
  return lines.join('\n');
}

function writtenAt(file) {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * The call on each ad (decide.mjs), from the last numbers read, how the ads stand now and what the owner would pay at
 * most for one of what they count. An ad put in since the numbers were read has none. Null without numbers of this launch.
 */
export function decisionOf(launch, results, ws = currentWorkspace()) {
  if (!launch || !results || results.launch_id !== launch.id) return null;
  const known = new Set(results.rows.map((row) => row.hook));
  const added = Object.keys(launch.ads).filter((hook) => launch.ads[hook]?.id && !known.has(hook)).map((hook) => ({ hook, spend: 0, signups: null }));
  const now = Date.now();
  const by = { standing: {}, ahead: {}, daily: {}, ends: {} };
  for (const hook of Object.keys(launch.ads)) {
    const { standing, daily, ends_at } = standOf(launch, hook, now);
    Object.assign(by.standing, { [hook]: standing });
    Object.assign(by.ahead, { [hook]: aheadOf(launch, hook, now) });
    Object.assign(by.daily, { [hook]: daily });
    Object.assign(by.ends, { [hook]: ends_at });
  }
  // Half a day of its budget, where nobody here knows what the currency of the account is worth.
  const currency = launch.account?.currency || results.currency;
  const usual = mostIn(currency) ?? launch.settings.daily_budget / 2;
  const decision = decide([...results.rows, ...added], { ...by, now, most: mostFor(readConversion(ws), countedBy(launch), currency), usual });
  // Together: two that share a budget only save it when both go.
  return { ...decision, saves: savedBy(launch, decision.off, now) };
}

/** Everything the Improve page shows. Reads the disk only. */
export function resultsState(ws = currentWorkspace()) {
  const launch = readLaunch(ws);
  const results = readResults(ws);
  const review = readReview(ws);
  const mine = Boolean(results && launch && results.launch_id === launch.id);
  return {
    results: mine ? results : null,
    decision: decisionOf(launch, results, ws),
    review: mine && review && (!review.launch_id || review.launch_id === launch.id) ? review : null,
    // A review written before the numbers on the page (read again, or signups added since) is about older numbers.
    review_stale: Boolean(mine && review && writtenAt(reviewFile(ws)) < writtenAt(latestFile(ws))),
    limits: RESULTS,
  };
}
