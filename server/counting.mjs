import { join } from 'node:path';

import { currentWorkspace, readJson, writeJson } from './config.mjs';
import { HOW, KINDS, PIXEL_CODE, amountOf, chose, countedOf, hears, kindOf, mostFor, normalizeConversion, placeOf, proposeKind, siteCode, wordsOf } from './conversions.mjs';
import { dearestIn, mostIn } from './currency.mjs';
import { RULE } from './decide.mjs';
import { UserError, workspaceDir } from './workspace.mjs';

/**
 * The record of what a business counts, on the disk (`conversion.json`; conversions.mjs has its shape), and what changes
 * it: what the owner says, where their agent put the code, and what TikTok says it heard.
 *
 * With no file a business counts signups and nobody has said so (`chosen: false`). Whatever is learnt before that is
 * written down all the same, without answering for the owner: a record that nobody chose has no `set_by`.
 */

const recordFile = (ws) => join(workspaceDir(ws), 'conversion.json');
const now = () => new Date().toISOString();

/** The record of a business, and whether somebody has said what counts. */
export function readConversion(ws = currentWorkspace()) {
  const record = normalizeConversion(readJson(recordFile(ws)));
  return { ...record, chosen: Boolean(record.set_by) };
}

/** Writes the record again with what `fn` makes of it as it is now. */
function change(ws, fn) {
  const { chosen: _, ...before } = readConversion(ws);
  const { set_by, at, ...record } = normalizeConversion(fn(before));
  writeJson(recordFile(ws), { v: 1, ...record, set_by, at });
  return readConversion(ws);
}

/** What the business counts now, whole. */
export const kindNow = (ws = currentWorkspace()) => kindOf(readConversion(ws));

/** What the owner said: what counts, the most one may cost, or both. `by`: `agent` when it came through theirs. `currency`: what their ads are billed in, when it is known. */
export function setConversion({ kind, most }, { ws = currentWorkspace(), by = 'owner', currency = null } = {}) {
  if (kind === undefined && most === undefined) throw new UserError('Say what counts, or the most one may cost.');
  if (kind !== undefined && !Object.hasOwn(KINDS, String(kind))) throw new UserError(`What counts is one of these: ${Object.keys(KINDS).join(', ')}.`);
  const paid = currency ?? readConversion(ws).currency ?? null;
  if (most !== undefined && most !== null && amountOf(most, paid) === null) throw new UserError(`The most one may cost is an amount, ${dearestIn(paid).toLocaleString('en-US')} at most.`);
  return change(ws, (record) => chose(record, { kind, most, ...(most === undefined || !paid ? {} : { currency: paid }) }, { by, at: now() }));
}

/** The code is on the site people see. `pixel`: the code of the pixel that is there, when it is known. */
export function noteInstalled({ where = null, how = 'code', server = false, pixel = null } = {}, { ws = currentWorkspace() } = {}) {
  // It is what the owner is shown, and where the next agent looks.
  if (!placeOf(where)) throw new UserError('Say where it is: the file, or the page.');
  if (!HOW.includes(how)) throw new UserError(`How it got there is one of these: ${HOW.join(', ')}.`);
  if (pixel !== null && !PIXEL_CODE.test(String(pixel))) throw new UserError('The code of a pixel is the letters and numbers in ttq.load, like C4A1B2C3D4E5F6G7H8J9.');
  return change(ws, (record) => ({ ...record, installed: { where, how, server: server === true, at: now() }, ...(pixel ? { pixel } : {}) }));
}

/**
 * Whether TikTok hears `kind` through a pixel: by its list as it is now, or as it answered when it was asked, which is
 * only ever about what the business counts today.
 */
export const isHeard = (pixel, record, kind = kindOf(record)) => hears(pixel, kind) || (record.kind === kind.kind && record.checked?.heard === true && record.checked.pixel_id === pixel?.id);

/** Which pixel is the one of this business's site, by its code. */
export const notePixel = (code, ws = currentWorkspace()) => change(ws, (record) => ({ ...record, pixel: code }));

/** TikTok is asked no more often than this: its list of what a pixel heard changes every few hours. */
const ASK_MS = 2 * 60_000;
/** TikTok's statistics go back this far at most. */
const DAYS = 30;

/** Whether TikTok was asked just now, about the code that is on the site today. */
export const checkedNow = ({ checked, installed }) => Boolean(checked?.at) && Date.now() - Date.parse(checked.at) < ASK_MS && !(Date.parse(installed?.at) > Date.parse(checked.at));

/**
 * Asks TikTok whether it hears what this business counts, and how many it counted in 30 days: from the browser, from the
 * site's own server, and of those the ones an ad brought. `up` is Upload-Post (uploadpost.mjs), and `pick` says which of
 * the ad account's pixels is this business's (launch.mjs).
 */
export async function checkConversion(up, { ws = currentWorkspace(), advertiser = null, pick }) {
  const kind = kindNow(ws);
  const pixels = await up.pixels(advertiser);
  if (!pixels) throw new UserError('Upload-Post could not read the pixels of your ad account. Try again in a while.');
  const pixel = pick(pixels);
  const [end, start] = [0, DAYS - 1].map((days) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10));
  // Only TikTok's own numbers of it: whether it hears is known without them.
  const counted = pixel ? countedOf(await up.pixelStats(advertiser, { pixel: pixel.id, start, end }), kind) : { browser: null, server: null, from_ads: null };
  const heard = pixel ? hears(pixel, kind) || counted.browser + counted.server > 0 : false;
  // Somebody may have said that another thing counts while TikTok was answering: this says nothing of that one.
  return change(ws, (latest) => (latest.kind === kind.kind ? { ...latest, checked: { at: now(), pixel_id: pixel?.id ?? null, active: pixel?.active === true, heard, ...counted } } : latest));
}

/**
 * What the page and an agent are told of it, from the disk alone. `business`: what is known of the business, for what its
 * site suggests. `currency`: what their ads are billed in, when it is known (launch.mjs billedIn).
 */
export function conversionState(ws = currentWorkspace(), business = null, currency = null) {
  const record = readConversion(ws);
  const kind = kindOf(record);
  const most = mostFor(record, kind, currency);
  return {
    ...wordsOf(kind),
    line: kind.line,
    audience_name: kind.audience_name,
    tried: kind.tried,
    chosen: record.chosen,
    proposed: proposeKind(business),
    most,
    most_now: most ?? mostIn(currency) ?? RULE.most,
    event: kind.event,
    code: siteCode(kind),
    installed: record.installed,
    checked: record.checked,
    kinds: Object.values(KINDS).map(({ kind: name, one, many, line }) => ({ kind: name, one, many, line })),
  };
}
