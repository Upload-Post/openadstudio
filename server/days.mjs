import { join } from 'node:path';

import { BUDGET } from './budget.mjs';
import { addDays, dayIn } from './clock.mjs';
import { currentWorkspace, readJson, writeJson } from './config.mjs';
import { hears, kindOf } from './conversions.mjs';
import { readConversion } from './counting.mjs';
import { adgroupIds, adsProblem, everyAd, isSmart, launches } from './launch.mjs';
import { smartReportIds } from './results.mjs';
import { UploadPostError, refused, withUploadPost } from './uploadpost.mjs';
import { UserError, workspaceDir } from './workspace.mjs';

/**
 * What each ad did on each day, by the days of its ad account (`results/days.json`): the numbers of results.mjs add up a
 * whole launch, and whoever runs the ads from one day to the next needs to see the days. The budget is counted from here
 * too (budget.mjs), so the ads of launches that were put away stay in: `rows` say whose each one is.
 *
 * TikTok gives what an ad brought to the day of the click, not to the day of the signup or the sale: the row of a day goes
 * on growing for a week after it.
 */

/** TikTok gives rows by day for this many days at most. */
const RANGE = 30;
/** What an ad brought may still come in this long after its last day. */
const LATE = 10;

const file = (ws) => join(workspaceDir(ws), 'results', 'days.json');
const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const cents = (value) => Math.round(value * 100) / 100;

const METRICS = { spend: 'spend', impressions: 'impressions', views_2s: 'video_watched_2s', views_6s: 'video_watched_6s', finished: 'video_views_p100', clicks: 'clicks' };

/** The numbers by day as they were last read, or null. */
export function readDays(ws = currentWorkspace()) {
  const kept = readJson(file(ws));
  return kept?.version === 1 && Array.isArray(kept.rows) ? kept : null;
}

/**
 * TikTok's rows by day as rows of the ads of a launch. `owner` says whose each id is where TikTok reports an ad by its
 * creatives (results.mjs smartReportIds). `counted`: what it counted of what the business counts, when that is neither a
 * signup nor a sale, or for what sales were worth. A number that TikTok does not give is null, never a zero. Pure.
 */
export function rowsOf(launch, insights, { owner = null, counted = [], kind = 'signup' } = {}) {
  const hookOf = new Map(everyAd(launch).map(([hook, ad]) => [ad.id, hook]));
  const adOf = (id) => hookOf.get(owner?.[String(id)] ?? String(id));
  const rows = new Map();
  const at = (hook, day) => {
    const key = `${hook} ${day}`;
    if (!rows.has(key)) rows.set(key, { launch: launch.id, hook, day, ...Object.fromEntries(Object.keys(METRICS).map((name) => [name, 0])), signups: null, sales: null, results: null, value: null });
    return rows.get(key);
  };
  const add = (row, name, value) => (row[name] = (row[name] ?? 0) + number(value));
  for (const { dimensions, metrics } of insights.rows) {
    const [hook, day] = [adOf(dimensions?.ad_id), String(dimensions?.stat_time_day ?? '').slice(0, 10)];
    if (!hook || !/^\d{4}-\d\d-\d\d$/.test(day)) continue;
    const row = at(hook, day);
    for (const [name, key] of Object.entries(METRICS)) add(row, name, metrics?.[key]);
    if ('user_registration' in (metrics ?? {})) add(row, 'signups', metrics.user_registration);
    if ('complete_payment' in (metrics ?? {})) add(row, 'sales', metrics.complete_payment);
  }
  for (const { ad, day, count, value } of counted) {
    const hook = adOf(ad);
    const row = hook && rows.get(`${hook} ${day}`);
    if (!row) continue;
    if (count !== null) add(row, 'results', count);
    if (value !== null) add(row, 'value', value);
  }
  for (const row of rows.values()) {
    row.spend = cents(row.spend);
    if (row.value !== null) row.value = cents(row.value);
    if (kind === 'signup') row.results = row.signups;
    if (kind === 'purchase') row.results ??= row.sales;
  }
  return [...rows.values()].sort((one, other) => one.day.localeCompare(other.day) || one.hook.localeCompare(other.hook));
}

/** The last moment an ad of a launch may have spent something. `next`: the launch that took its place, if it did, by when this one was off. */
function lastOf(launch, next = null) {
  const ends = everyAd(launch).map(([, ad]) => Date.parse(ad.off_at ?? ad.seen_off ?? ad.ends_at ?? launch.adgroup?.ends_at ?? '')).filter(Number.isFinite);
  const away = Date.parse(next?.created_at ?? '');
  return Math.min(ends.length ? Math.max(...ends) : Date.now(), away > Date.parse(launch.live_since) ? away : Infinity);
}

/**
 * Asks TikTok for the numbers of the last thirty days, and keeps the days before, and what an ad had done on a day that
 * TikTok says nothing of any more: it leaves out what was deleted there, and that was spent. The ads of a launch that was
 * put away are asked for while they may still bring somebody: once a day, and each time until all they spent is known
 * (BUDGET.settle). Whether TikTok hears of what the business counts goes with them (`told`): without that a zero is
 * nobody's count.
 */
export async function fetchDays({ ws = currentWorkspace(), fetchImpl } = {}) {
  const all = launches(ws);
  const [now, ...before] = all.filter((launch) => launch.live_since && launch.account?.id && everyAd(launch).length);
  if (!now) throw new UserError('Turn the ads on first.');
  const zone = now.account.timezone;
  const today = dayIn(zone);
  const kept = readDays(ws);
  const readOf = (launch) => kept?.read?.[launch.id] ?? '';
  const endOf = (launch) => lastOf(launch, launch === now ? null : all[all.indexOf(launch) - 1]);
  const lastDay = (launch) => dayIn(zone, endOf(launch));
  const isDue = (launch) => !readOf(launch) || Date.parse(readOf(launch)) < endOf(launch) + BUDGET.settle || (today <= addDays(lastDay(launch), LATE) && readOf(launch).slice(0, 10) < new Date().toISOString().slice(0, 10));
  // In another currency it is another budget, and its numbers would be added to these.
  const due = [now, ...before.filter((launch) => (launch.account.currency ?? null) === (now.account.currency ?? null) && isDue(launch))];
  const record = readConversion(ws);
  const kind = kindOf(record);
  const at = new Date().toISOString();
  let read;
  try {
    read = await withUploadPost(async (up) => {
      const all = [];
      const readOne = async (launch) => {
        const ids = everyAd(launch).map(([, ad]) => ad.id);
        const start = [dayIn(zone, Date.parse(launch.live_since)), addDays(today, 1 - RANGE)].sort().at(-1);
        // One put away long ago is known from when it ran: TikTok is asked for no day it cannot give.
        if (start > today || (launch !== now && lastDay(launch) < start)) return;
        const owner = isSmart(launch) ? smartReportIds(await up.smart.list('ads', launch.account.id, { adgroup_ids: adgroupIds(launch) }), ids) : null;
        const asked = owner && Object.keys(owner).length ? Object.keys(owner) : ids;
        const span = { ids: asked, start, end: today };
        const pixel = Object.values(launch.ads).some((ad) => ad.pixel_id || ad.tracked) || Boolean(launch.settings?.pixel_id);
        const plain = (error) => {
          // Refused, not failed: the rest of the numbers are worth having.
          if (!(error instanceof UploadPostError) || !refused(error) || error.status === 503) throw error;
          return null;
        };
        const insights = (pixel ? await up.insights(launch.account.id, { ...span, breakdown: 'day', webEvents: true }).catch(plain) : null) ?? (await up.insights(launch.account.id, { ...span, breakdown: 'day' }));
        // What a sale was worth is a report apart. Without it the sales are still in the numbers.
        const counted = pixel && kind.kind !== 'signup' ? await up.counted(launch.account.id, { ...span, report: kind.report, daily: true }).catch((error) => {
          if (!(error instanceof UploadPostError)) throw error;
          return [];
        }) : [];
        all.push({ launch, currency: insights.currency, rows: rowsOf(launch, insights, { owner, counted, kind: kind.kind }) });
      };
      for (const launch of due) {
        await readOne(launch).catch((error) => {
          // One put away may be of an ad account that is not connected any more. It counts as not read, and the others are worth having.
          if (launch === now || !(error instanceof UploadPostError)) throw error;
        });
      }
      const pixels = kind.kind === 'signup' || record.checked?.heard ? null : await up.pixels(now.account.id).catch(() => null);
      return { all, pixels };
    }, { fetchImpl });
  } catch (error) {
    if (error instanceof UploadPostError) throw new UserError(`TikTok did not give the numbers of each day: ${adsProblem(error)}`);
    throw error;
  }
  const keyOf = (row) => `${row.launch}/${row.hook}/${row.day}`;
  const said = new Set(read.all.flatMap((one) => one.rows).map(keyOf));
  const older = (kept?.rows ?? []).filter((row) => !said.has(keyOf(row)));
  const rows = [...older, ...read.all.flatMap((one) => one.rows)].sort((one, other) => one.day.localeCompare(other.day));
  const told = kind.kind === 'signup' || record.checked?.heard === true || (read.pixels ?? []).some((pixel) => hears(pixel, kind)) || rows.some((row) => row.results > 0);
  const days = { version: 1, at, zone: zone ?? null, currency: read.all[0]?.currency || now.account.currency || '', kind: kind.kind, told, read: { ...kept?.read, ...Object.fromEntries(read.all.map(({ launch }) => [launch.id, at])) }, rows };
  writeJson(file(ws), days);
  return days;
}

/** The numbers by day, asked for again when the last ones are older than `least`. When TikTok cannot answer, the ones there are. */
export async function daysNow({ ws = currentWorkspace(), least = 10 * 60_000, fetchImpl } = {}) {
  const kept = readDays(ws);
  if (kept && Date.now() - Date.parse(kept.at) < least) return kept;
  try {
    return await fetchDays({ ws, fetchImpl });
  } catch (error) {
    if (error instanceof UserError && kept) return { ...kept, late: error.message };
    throw error;
  }
}
