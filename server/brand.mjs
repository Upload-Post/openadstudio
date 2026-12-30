// The brand's look, read from the business's own site by code, not by the brain: its colours, the letters it is set
// in and its logo. A page fetched as text loses its stylesheets, so the brain cannot see them; this reads the page and
// the stylesheets it links, counts what they say and writes `brand.json`. The planner is told the colour (the ad is
// drawn in it, kept legible: creative.mjs fieldFrom) and the logo (kept with the footage, for the closing card).
// What the owner picks on the page (`chosen`) is theirs and survives every new read.

import { lookup as dnsLookup } from 'node:dns/promises';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { currentWorkspace, onServer, readJson, writeJson } from './config.mjs';
import { OWN_FIELD, fieldFrom, hexOf, hslOf } from './creative.mjs';
import { footageDir, indexFootage, listFootage } from './footage.mjs';
import { moveFile } from './held.mjs';
import { ffmpeg, pictureFacts } from './media.mjs';
import { askThere, publicAddress } from './outside.mjs';
import { UserError, readInputs, safeHttpUrl, workspaceDir } from './workspace.mjs';

/**
 * - `sheets`, `sheetBytes`, `pageBytes`: how many stylesheets are read, and the most of each and of the page.
 * - `logoBytes`: the largest logo kept. `hops`: redirects followed. `timeoutMs`: for each address.
 * - `colors`, `fonts`: how many of each are kept. `candidates`: the colours weighed before the logo has its say;
 *   `least`: what a colour must count to be one. `near`: two colours closer than this (in RGB) are one, and so are two whose hues are
 *   less than `hue` degrees apart.
 * - `logo`: the name the logo is kept under, with the footage. `logoSide`: a picture with more pixels a side is no logo,
 *   and takes hundreds of MB to open however little its file weighs.
 */
export const BRAND = { sheets: 6, sheetBytes: 900_000, pageBytes: 1_500_000, logoBytes: 2_000_000, logoSide: 5000, hops: 4, timeoutMs: 12_000, colors: 5, candidates: 12, least: 6, fonts: 3, near: 28, hue: 14, logo: 'brand-logo' };

const brandFile = (ws) => join(workspaceDir(ws), 'brand.json');

// ------------------------------------------------------------ colours, pure

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const toHex = (r, g, b) => `#${[r, g, b].map((value) => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
const number = (text) => (/%$/.test(text) ? Number.parseFloat(text) / 100 : Number.parseFloat(text));

/**
 * A colour as CSS writes it, as `#RRGGBB`, or null: `#rgb`, `#rrggbb` (and with alpha), `rgb()`, `hsl()` in both
 * spellings, and the bare `221 83% 53%` some design systems keep in their variables. A see-through one is no colour.
 */
export function parseColor(value) {
  const text = String(value ?? '').trim().toLowerCase();
  let match;
  if ((match = text.match(/^#([0-9a-f]{3,8})$/))) {
    const hex = match[1];
    if (hex.length === 3 || hex.length === 4) {
      if (hex.length === 4 && parseInt(hex[3], 16) < 8) return null;
      return `#${[0, 1, 2].map((at) => hex[at] + hex[at]).join('')}`.toUpperCase();
    }
    if (hex.length === 6) return `#${hex}`.toUpperCase();
    if (hex.length === 8) return parseInt(hex.slice(6), 16) < 128 ? null : `#${hex.slice(0, 6)}`.toUpperCase();
    return null;
  }
  if ((match = text.match(/^rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/))) {
    if (match[4] !== undefined && number(match[4]) < 0.5) return null;
    const channel = (part) => (/%$/.test(part) ? number(part) * 255 : Number.parseFloat(part));
    return toHex(channel(match[1]), channel(match[2]), channel(match[3]));
  }
  if ((match = text.match(/^(?:hsla?\(\s*)?(-?[\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:\s*[,/]\s*([\d.]+%?))?\s*\)?$/))) {
    if (match[4] !== undefined && number(match[4]) < 0.5) return null;
    return hexOf({ h: ((Number.parseFloat(match[1]) % 360) + 360) % 360, s: clamp(Number.parseFloat(match[2]) / 100, 0, 1), l: clamp(Number.parseFloat(match[3]) / 100, 0, 1) });
  }
  return null;
}

const COLOR = /#[0-9a-f]{3,8}\b|rgba?\([^)]{5,40}\)|hsla?\([^)]{5,40}\)/gi;
const rgbOf = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const apart = (one, other) => Math.hypot(...rgbOf(one).map((value, at) => value - rgbOf(other)[at]));

/** Whether two colours are shades of one: their hues a few degrees apart (a site's indigo, its hover, its tint). */
const sameHue = (one, other) => {
  const turn = Math.abs(hslOf(one).h - hslOf(other).h);
  return Math.min(turn, 360 - turn) < BRAND.hue;
};

/** Whether a colour can be a brand's: vivid enough, and neither nearly black nor nearly white. */
export function vivid(hex) {
  const { s, l } = hslOf(hex);
  return s >= OWN_FIELD.vivid + 0.1 && l >= 0.18 && l <= 0.9;
}

/**
 * The brand's colours, best first, from the ones the stylesheets use (`candidates`, each with its `score`) and the ones
 * in its logo (`marks`, each with the `share` of the logo it fills). A colour the site uses that is also in its logo is
 * the brand's: it goes first. A logo's colour the site never uses is kept after them.
 */
export function rankColours(candidates = [], marks = []) {
  const ranked = candidates.map((entry) => ({ ...entry }));
  for (const mark of marks) {
    const near = ranked.filter((entry) => apart(entry.hex, mark.hex) < BRAND.near * 2.5).sort((one, other) => apart(one.hex, mark.hex) - apart(other.hex, mark.hex))[0];
    const top = Math.max(1, ...ranked.map((entry) => entry.score));
    if (near) {
      near.score += top * (0.5 + mark.share);
      near.inLogo = true;
    } else ranked.push({ hex: mark.hex, score: top * 0.4 * mark.share, where: 'the logo', inLogo: true });
  }
  return ranked
    .sort((one, other) => other.score - one.score)
    .slice(0, BRAND.colors)
    .map((entry, index) => ({ hex: entry.hex, role: index === 0 ? 'main' : 'other', where: entry.inLogo && entry.where !== 'the logo' ? `${entry.where}, and the logo` : entry.where }));
}

// ------------------------------------------------------------ the page, pure
//
// Whoever wrote the page is nobody we know, and what reads it here does nothing else meanwhile. So each expression goes
// over a text once, or no further than a count it says itself: one that starts again at every letter takes minutes over a
// page that was made for it.

/** What is between each `open` and the first `close` after it, which `begins` tells from other text (where it begins, or -1). */
function between(text, open, close, begins = (at) => at + open.length) {
  const low = text.toLowerCase();
  const found = [];
  for (let at = low.indexOf(open); at >= 0; ) {
    const from = begins(at);
    if (from < 0) {
      at = low.indexOf(open, at + open.length);
      continue;
    }
    const to = low.indexOf(close, from);
    if (to < 0) break;
    found.push({ at, from, to, text: text.slice(from, to), next: to + close.length });
    at = low.indexOf(open, to + close.length);
  }
  return found;
}

/** A stylesheet without its comments. One that never ends takes the rest with it, as in a browser. */
function withoutComments(css) {
  let left = '';
  let at = 0;
  for (const comment of between(css, '/*', '*/')) {
    left += css.slice(at, comment.at);
    at = comment.next;
  }
  const open = css.indexOf('/*', at);
  return left + css.slice(at, open < 0 ? undefined : open);
}

/** The rules of a stylesheet, `[selector, what it says]`: the end of a selector that is very long, and the innermost of what is nested. */
function rulesOf(css) {
  const pieces = css.split('}');
  // What is after the last one never ends.
  return pieces.slice(0, -1).flatMap((piece) => {
    const at = piece.lastIndexOf('{');
    const selector = piece.slice(Math.max(piece.lastIndexOf('{', at - 1) + 1, at - SELECTOR), at).trim();
    return at > 0 && selector ? [[selector, piece.slice(at + 1)]] : [];
  });
}
/** The most that is read of a selector, and of what one line of a rule sets. */
const SELECTOR = 400;
const VALUE = 1500;

const attr = (tag, name) => {
  const match = tag.match(new RegExp(`\\s${name}\\s{0,9}=\\s{0,9}(?:"([^"]{0,4000})"|'([^']{0,4000})'|([^\\s>]{1,4000}))`, 'i'));
  return match ? (match[1] ?? match[2] ?? match[3] ?? '').trim() : null;
};
const decode = (text) => String(text ?? '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'");
const absolute = (href, base) => {
  try {
    return safeHttpUrl(new URL(decode(href), base).href);
  } catch {
    return null;
  }
};

/** Families that say nothing of a brand: the generic ones, the system's own, and the fonts that only hold icons. */
const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace', 'ui-rounded', 'inherit', 'initial', 'unset', 'revert', 'emoji', 'math', 'fangsong', '-apple-system', 'blinkmacsystemfont', 'segoe ui', 'helvetica neue', 'helvetica', 'arial', 'times new roman', 'times', 'georgia', 'verdana', 'tahoma', 'courier new', 'courier', 'sf pro text', 'sf pro display', 'apple color emoji', 'segoe ui emoji', 'segoe ui symbol', 'noto color emoji', 'menlo', 'monaco', 'consolas', 'liberation mono', 'sfmono-regular', 'sf mono']);
const NOT_TYPE = /icon|awesome|glyph|symbol|swiper|slick|emoji|icomoon|dashicons|fontello|material|remix|feather|lucide|katex|mono\b|code\b|fallback/i;

/** A family as a site names it, as a person would: build tools add marks around it (`__Inter_a1b2c3`). Null when it is no brand's. */
export function familyName(raw) {
  let name = String(raw ?? '').trim().replace(/^["']|["']$/g, '').trim();
  if (!name || /^var\(|^-webkit-|^-moz-/i.test(name)) return null;
  name = name.replace(/^_+/, '').replace(/_[0-9a-f]{6,8}$/i, '').replace(/[_+]+/g, ' ').replace(/\s+/g, ' ').trim();
  name = name.replace(/[\s-]+(?:variable|var|vf)$/i, '').trim();
  // A name is letters first, then letters, figures and the marks names have: anything else is a value, not a family.
  if (!/^[A-Za-z][A-Za-z0-9 .'&-]{1,39}$/.test(name) || /\d(?:px|em|rem|%)\b/.test(name)) return null;
  if (GENERIC.has(name.toLowerCase()) || NOT_TYPE.test(name)) return null;
  return name;
}

/** The first family of a stack that is a brand's own, or null when the stack starts on the system's. */
function firstFamily(stack, variables) {
  for (const part of String(stack ?? '').split(',').slice(0, 3)) {
    const token = part.trim();
    const named = token.match(/^var\(\s*(--[\w-]+)/);
    if (named) {
      const inner = variables.get(named[1]);
      const found = inner ? firstFamily(inner, new Map()) : null;
      if (found) return found;
      continue;
    }
    if (GENERIC.has(token.replace(/^["']|["']$/g, '').toLowerCase())) return null;
    const name = familyName(token);
    if (name) return name;
  }
  return null;
}

/** Whose colour a rule sets: a button, a link or the thing a site calls primary counts for more than a paragraph. */
const ACTION = /btn|button|cta|primary|brand|accent|\blink\b|(?:^|[\s,>+~])a(?:[:.\s,[]|$)|badge|pill|active|selected|hero/i;
const HEADING = /(?:^|[\s,>+~])h[1-3]\b|heading|title|display|hero|headline/i;
const BODY = /(?:^|[\s,>+~])(?:body|html|:root)\b/i;
const NAMED = /brand|primary|accent|theme|main-color|color-main|highlight/i;

/**
 * What a page and its stylesheets say of the brand (pure: `html` and `css` are texts, `url` where the page is).
 * Colours are counted by where they are used (the page's own theme colour, a variable named for the brand, a button,
 * a link) and the vivid ones kept, most used first; fonts by where they are set (headings, the body) and whether the
 * page loads them; logos as the addresses of the icons and logo pictures it links, the best first.
 */
export function brandFromPage({ html = '', css = [], url = null } = {}) {
  const page = String(html);
  const colours = new Map();
  const count = (value, weight, where) => {
    const hex = parseColor(value);
    if (!hex || !vivid(hex)) return;
    const entry = colours.get(hex) ?? { hex, score: 0, where: new Map() };
    entry.score += weight;
    entry.where.set(where, (entry.where.get(where) ?? 0) + weight);
    colours.set(hex, entry);
  };
  const fonts = new Map();
  const font = (raw, weight, role, source = 'site') => {
    const family = familyName(raw);
    if (!family) return;
    const key = family.toLowerCase();
    const entry = fonts.get(key) ?? { family, score: 0, roles: new Set(), source: 'site' };
    entry.score += weight;
    if (role) entry.roles.add(role);
    if (source === 'google') entry.source = 'google';
    fonts.set(key, entry);
  };

  // The page's own words about itself.
  const tags = page.match(/<(?:meta|link|img|base)\b[^<>]*>/gi) ?? [];
  const logos = [];
  const sheets = [];
  for (const tag of tags) {
    const name = (attr(tag, 'name') ?? attr(tag, 'property') ?? '').toLowerCase();
    const rel = (attr(tag, 'rel') ?? '').toLowerCase();
    if (/^<meta/i.test(tag)) {
      if (name === 'theme-color' || name === 'msapplication-tilecolor') count(attr(tag, 'content'), 60, 'the page’s theme colour');
      continue;
    }
    if (/^<link/i.test(tag)) {
      const href = attr(tag, 'href');
      if (!href) continue;
      if (/stylesheet/.test(rel)) {
        const google = decode(href).match(/fonts\.googleapis\.com\/css2?\?(.*)$/i);
        if (google) {
          for (const part of google[1].split('&')) {
            if (!/^family=/i.test(part)) continue;
            for (const one of decodeURIComponent(part.slice(7)).split('|')) font(one.split(':')[0].replace(/\+/g, ' '), 30, null, 'google');
          }
        } else {
          const address = absolute(href, url);
          if (address) sheets.push(address);
        }
      }
      if (/mask-icon/.test(rel)) count(attr(tag, 'color'), 50, 'the pinned tab’s colour');
      if (/apple-touch-icon|(?:^|\s)icon(?:\s|$)|shortcut icon/.test(rel)) {
        const address = absolute(href, url);
        const size = Number.parseInt((attr(tag, 'sizes') ?? '').split(/x/i)[0], 10) || (/apple-touch-icon/.test(rel) ? 180 : 0);
        if (address) logos.push({ url: address, kind: /apple-touch-icon/.test(rel) ? 'touch-icon' : 'icon', size });
      }
      continue;
    }
    if (/^<img/i.test(tag)) {
      const src = attr(tag, 'src');
      const words = `${attr(tag, 'class') ?? ''} ${attr(tag, 'id') ?? ''} ${attr(tag, 'alt') ?? ''} ${src ?? ''}`;
      const address = src && /logo/i.test(words) && !/^data:/i.test(src) ? absolute(src, url) : null;
      if (address) logos.push({ url: address, kind: 'logo', size: Number.parseInt(attr(tag, 'width') ?? '', 10) || 0 });
    }
  }

  // The stylesheets: the page's own <style> blocks and inline styles count with the files it links.
  const inline = between(page, '<style', '</style', (at) => (/[\s>]/.test(page[at + 6] ?? '') ? page.indexOf('>', at) + 1 || -1 : -1)).map((block) => block.text);
  const styled = [...page.matchAll(/\sstyle\s{0,9}=\s{0,9}"([^"]{4,600})"/gi)].map((match) => `[style]{${decode(match[1])}}`);
  const text = [...css, ...inline, ...styled].map((sheet) => withoutComments(String(sheet ?? ''))).join('\n');

  const variables = new Map();
  for (const match of text.matchAll(/(?<![\w-])(--[\w-]{1,80})\s{0,9}:\s{0,9}([^;{}]{1,200})/g)) if (!variables.has(match[1])) variables.set(match[1], match[2].trim());
  for (const [name, value] of variables) {
    if (/font|family|typeface/i.test(name)) {
      // A variable for a family, never one for a size, a weight or the features of a font.
      if (!/feature|variation|size|weight|height|spacing|style|smooth|stretch|display$|synthesis|kerning/i.test(name)) font(firstFamily(value, variables), 8, /head|display|title/i.test(name) ? 'headings' : /body|sans|base|text/i.test(name) ? 'body' : null);
    } else if (NAMED.test(name)) count(value, 45, 'a colour the site names as its own');
  }
  for (const match of text.matchAll(/@font-face\s{0,9}\{([^{}]*)\}/gi)) {
    const family = match[1].match(/font-family\s{0,9}:\s{0,9}([^;}]{1,200})/i);
    if (family) font(family[1], 4, null);
  }
  for (const [selector, says] of rulesOf(text)) {
    if (selector.startsWith('@font-face')) continue;
    const action = ACTION.test(selector);
    for (const part of says.split(';')) {
      const at = part.indexOf(':');
      if (at < 0 || at > 200) continue;
      const property = part.slice(0, at).trim().toLowerCase();
      const value = part.slice(at + 1, at + 1 + VALUE).trim();
      if (property === 'font-family' || property === 'font') {
        // The shorthand names the family last, after the size; one written with a variable in it says nothing readable.
        if (property === 'font' && (/var\(/.test(value) || !/\d/.test(value))) continue;
        const stack = property === 'font' ? value.slice(0, 200).replace(/^.*?\d[\w.%/]{0,40}\s{1,9}(?=["'\w-])/, '') : value;
        font(firstFamily(stack, variables), BODY.test(selector) ? 20 : HEADING.test(selector) ? 14 : 1, HEADING.test(selector) ? 'headings' : BODY.test(selector) ? 'body' : null);
        continue;
      }
      const base = property === 'background-color' || property === 'background' ? 3 : property === 'fill' || property === 'stroke' ? 2 : property === 'color' || /^border(?:-\w+)*-color$|^border(?:-\w+)?$|^outline(?:-color)?$|^accent-color$|^caret-color$/.test(property) ? 1 : 0;
      if (!base) continue;
      const resolved = value.replace(/var\(\s{0,9}(--[\w-]{1,80})[^)]{0,200}\)/g, (whole, name) => variables.get(name) ?? whole);
      for (const found of resolved.match(COLOR) ?? []) count(found, base * (action ? 4 : 1), action ? 'buttons and links' : property.startsWith('background') ? 'backgrounds' : 'text and lines');
      if (!COLOR.test(resolved) && /^[\d.]+\s+[\d.]+%\s+[\d.]+%$/.test(resolved)) count(resolved, base * (action ? 4 : 1), action ? 'buttons and links' : 'text and lines');
      COLOR.lastIndex = 0;
    }
  }

  // Shades of one colour are one colour: the most used of them speaks for all.
  const merged = [];
  for (const entry of [...colours.values()].sort((one, other) => other.score - one.score).slice(0, 500)) {
    const same = merged.find((kept) => apart(kept.hex, entry.hex) < BRAND.near || sameHue(kept.hex, entry.hex));
    if (same) {
      same.score += entry.score;
      for (const [where, weight] of entry.where) same.where.set(where, (same.where.get(where) ?? 0) + weight);
    } else merged.push(entry);
  }
  // A colour used once is a decoration, not the brand's: it is kept only when the page says more of it.
  const ranked = merged.filter((entry) => entry.score >= BRAND.least).sort((one, other) => other.score - one.score).slice(0, BRAND.candidates);
  const fontList = [...fonts.values()].sort((one, other) => other.score - one.score).slice(0, BRAND.fonts);
  const order = { 'touch-icon': 0, logo: 1, icon: 2 };
  return {
    colors: rankColours(ranked.map((entry) => ({ hex: entry.hex, score: entry.score, where: [...entry.where.entries()].sort((one, other) => other[1] - one[1])[0][0] }))),
    candidates: ranked.map((entry) => ({ hex: entry.hex, score: entry.score, where: [...entry.where.entries()].sort((one, other) => other[1] - one[1])[0][0] })),
    fonts: fontList.map((entry) => ({ family: entry.family, role: entry.roles.has('headings') && !entry.roles.has('body') ? 'headings' : entry.roles.has('body') && !entry.roles.has('headings') ? 'body' : 'all', source: entry.source })),
    logos: logos.filter((logo) => !/\.(?:svg|ico)(?:[?#]|$)/i.test(logo.url) || logo.kind === 'touch-icon').sort((one, other) => order[one.kind] - order[other.kind] || other.size - one.size).slice(0, 4),
    sheets: [...new Set(sheets)].slice(0, BRAND.sheets),
  };
}

// ------------------------------------------------------------ brand.json

/** `brand.json` in a known shape, or null: the colours and fonts read, the logo kept with the footage, the owner's own choice. */
export function normalizeBrand(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const hex = (value) => (typeof value === 'string' && OWN_FIELD.hex.test(value) ? value.toUpperCase() : null);
  const colors = (Array.isArray(raw.colors) ? raw.colors : [])
    .map((item) => (hex(item?.hex) ? { hex: hex(item.hex), role: item.role === 'main' ? 'main' : 'other', where: typeof item.where === 'string' ? item.where.slice(0, 80) : null } : null))
    .filter(Boolean)
    .slice(0, BRAND.colors);
  const fonts = (Array.isArray(raw.fonts) ? raw.fonts : [])
    .map((item) => (typeof item?.family === 'string' && familyName(item.family) ? { family: familyName(item.family), role: ['headings', 'body'].includes(item.role) ? item.role : 'all', source: item.source === 'google' ? 'google' : 'site' } : null))
    .filter(Boolean)
    .slice(0, BRAND.fonts);
  const logo = typeof raw.logo === 'string' && /^brand-logo\.(?:png|jpg|webp)$/.test(raw.logo) ? raw.logo : null;
  const chosen = hex(raw.chosen?.color);
  return {
    read_at: typeof raw.read_at === 'string' ? raw.read_at.slice(0, 40) : null,
    url: safeHttpUrl(raw.url),
    colors,
    fonts,
    logo,
    ...(chosen ? { chosen: { color: chosen } } : {}),
    ...(typeof raw.problem === 'string' && raw.problem.trim() ? { problem: raw.problem.trim().slice(0, 240) } : {}),
  };
}

export const readBrandFile = (ws = currentWorkspace()) => normalizeBrand(readJson(brandFile(ws)));

/** The brand's colour: the one the owner picked, else the first one read. Null when neither can be a field. */
export function brandColour(brand) {
  const colour = brand?.chosen?.color ?? brand?.colors?.[0]?.hex ?? null;
  return colour && fieldFrom(colour) ? colour : null;
}

/** What the pages show of the brand: what was read, the colour in use and the field an ad is drawn in with it. */
export function brandState(ws = currentWorkspace()) {
  const brand = readBrandFile(ws);
  if (!brand) return null;
  const colour = brandColour(brand);
  const logo = brand.logo && listFootage(ws).some((file) => file.name === brand.logo) ? brand.logo : null;
  return { ...brand, logo, color: colour, field: colour ? fieldFrom(colour) : null };
}

/** The owner's own colour for the brand, or none (`null`: back to the one read). */
export function chooseBrandColour(value, ws = currentWorkspace()) {
  const raw = readJson(brandFile(ws)) ?? { version: 1, colors: [], fonts: [] };
  if (value === null) delete raw.chosen;
  else {
    const hex = parseColor(value);
    if (!hex || !fieldFrom(hex)) throw new UserError('Pick a colour, not a grey: the ad is drawn on it.');
    raw.chosen = { color: hex };
  }
  writeJson(brandFile(ws), raw);
  return brandState(ws);
}

/** What the planner is told of the brand: the colour to set, and the logo for the closing card. */
export function brandNote(ws = currentWorkspace()) {
  const brand = brandState(ws);
  const lines = [];
  if (brand?.color) lines.push(`The business's own colour is \`${brand.color}\`${brand.chosen ? ' (the owner picked it)' : ', read from its site'}: set \`look.field\` to exactly \`"${brand.color}"\`. OpenAdStudio makes it lighter when dark letters would not read on it.`);
  else lines.push('No colour of the business is on file: choose from `yellow`, `lime`, `aqua`, `orange` and `pink` the one nearest its own when one is close, else leave `look` out (yellow).');
  if (brand?.logo) lines.push(`Its logo is with the footage as \`${brand.logo}\`: set it as \`logo\` on the closing card.`);
  if (brand?.fonts?.length) lines.push(`Its site is set in ${brand.fonts.map((item) => item.family).join(' and ')}; the ad's own letters are drawn by OpenAdStudio, so write no font anywhere.`);
  return lines.join(' ');
}

// ------------------------------------------------------------ reading the site

/**
 * Gets one public address, following its redirects by hand so each hop is checked, and reading no more than `max`
 * bytes. Answers `{ bytes, type, url }`. Sends nothing of the owner: a plain GET with a generic name.
 */
async function get(address, { max, signal, fetcher, lookup, accept }) {
  let url = address;
  for (let hop = 0; hop <= BRAND.hops; hop += 1) {
    const found = await publicAddress(url, lookup);
    const response = await fetcher(url, { redirect: 'manual', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(BRAND.timeoutMs)]) : AbortSignal.timeout(BRAND.timeoutMs), headers: { 'user-agent': 'Mozilla/5.0 (compatible; OpenAdStudio)', accept } }, found);
    try {
      if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
        url = new URL(response.headers.get('location'), url).href;
        continue;
      }
      if (!response.ok) throw new Error(`answered ${response.status}`);
      if (Number(response.headers.get('content-length')) > max) throw new Error('too large');
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > max) throw new Error('too large');
        chunks.push(chunk);
      }
      return { bytes: Buffer.concat(chunks), type: (response.headers.get('content-type') ?? '').toLowerCase(), url };
    } finally {
      // The connection of `askThere` ends with it, read whole or not.
      response.body?.destroy?.();
    }
  }
  throw new Error('too many redirects');
}

/**
 * Whether a page is there, asked before an ad sends anybody to it: whoever wrote its address may have made it up. Only one
 * that says it is not, or a name nobody has, is missing: a page that does not want a program to read it is there all the same.
 */
export async function pageIsThere(address, { fetcher = onServer() ? askThere : (url, options) => globalThis.fetch(url, options), lookup = dnsLookup, enabled = !process.env.NODE_TEST_CONTEXT } = {}) {
  if (!enabled) return true;
  try {
    await get(address, { fetcher, lookup, max: BRAND.pageBytes, accept: 'text/html,*/*;q=0.5' });
    return true;
  } catch (error) {
    return !/^answered (?:404|410)$/.test(error?.message ?? '') && error?.code !== 'ENOTFOUND';
  }
}

/** What a picture is, from its first bytes: only what the footage keeps and ffmpeg reads. */
function pictureKind(bytes) {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes.subarray(1, 4).toString('latin1') === 'PNG') return 'png';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpg';
  if (bytes.length > 12 && bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

/** The colours of a logo that are not its background, most common first: a brand's colour is in its mark. Needs ffmpeg. */
async function logoColours(file, signal) {
  try {
    const { stdout } = await ffmpeg(['-i', file, '-frames:v', '1', '-vf', 'scale=48:48:flags=area,format=rgba', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { signal, timeoutMs: 30_000, binary: true });
    const buckets = new Map();
    for (let at = 0; at + 3 < stdout.length; at += 4) {
      if (stdout[at + 3] < 128) continue;
      const hex = toHex(stdout[at], stdout[at + 1], stdout[at + 2]);
      if (!vivid(hex)) continue;
      const key = ((stdout[at] >> 4) << 8) | ((stdout[at + 1] >> 4) << 4) | (stdout[at + 2] >> 4);
      const bucket = buckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
      bucket.count += 1;
      bucket.r += stdout[at];
      bucket.g += stdout[at + 1];
      bucket.b += stdout[at + 2];
      buckets.set(key, bucket);
    }
    return [...buckets.values()]
      .filter((bucket) => bucket.count >= 40)
      .sort((one, other) => other.count - one.count)
      .slice(0, 2)
      .map((bucket) => ({ hex: toHex(bucket.r / bucket.count, bucket.g / bucket.count, bucket.b / bucket.count), share: bucket.count / (48 * 48) }));
  } catch (error) {
    if (signal?.aborted) throw error;
    return [];
  }
}

/**
 * Reads the brand from the business's site (the inputs' `url`) and writes `brand.json`: the page, the stylesheets it
 * links, and its logo, which is kept with the footage as `brand-logo.*` for the closing card. Whatever cannot be read
 * is left out; a site that does not answer leaves what was on file, with why. `fetcher` and `lookup` are for tests.
 */
export async function readBrand(ws = currentWorkspace(), { signal = null, fetcher = onServer() ? askThere : (address, options) => globalThis.fetch(address, options), lookup = dnsLookup, colours = logoColours, now = () => new Date() } = {}) {
  const site = readInputs(ws)?.url;
  if (!site) throw new UserError('Add your website first.');
  const before = readJson(brandFile(ws)) ?? {};
  const options = { signal, fetcher, lookup };
  let page;
  try {
    page = await get(site, { ...options, max: BRAND.pageBytes, accept: 'text/html,*/*;q=0.5' });
  } catch (error) {
    if (signal?.aborted) throw error;
    const problem = `Your site could not be read (${String(error?.message ?? error).split('\n')[0].slice(0, 120)}).`;
    writeJson(brandFile(ws), { version: 1, colors: [], fonts: [], ...before, problem });
    throw new UserError(problem);
  }
  const html = page.bytes.toString('utf8');
  const first = brandFromPage({ html, url: page.url });
  const sheets = (await Promise.all(first.sheets.map((address) => get(address, { ...options, max: BRAND.sheetBytes, accept: 'text/css,*/*;q=0.5' }).then((sheet) => sheet.bytes.toString('utf8'), () => null)))).filter(Boolean);
  if (signal?.aborted) throw signal.reason ?? new Error('Stopped.');
  const brand = brandFromPage({ html, css: sheets, url: page.url });

  // The logo: the first of the page's icons and logo pictures that is a picture the footage keeps.
  let logo = null;
  for (const candidate of brand.logos) {
    try {
      const picture = await get(candidate.url, { ...options, max: BRAND.logoBytes, accept: 'image/png,image/jpeg,image/webp,*/*;q=0.5' });
      const kind = pictureKind(picture.bytes);
      const facts = kind && pictureFacts(picture.bytes);
      if (!facts || Math.max(facts.width, facts.height) > BRAND.logoSide) continue;
      const dir = footageDir(ws);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      for (const ext of ['png', 'jpg', 'webp']) if (ext !== kind) rmSync(join(dir, `${BRAND.logo}.${ext}`), { force: true });
      const partial = join(dir, `.${BRAND.logo}.part`);
      writeFileSync(partial, picture.bytes, { mode: 0o600 });
      moveFile(partial, join(dir, `${BRAND.logo}.${kind}`));
      logo = `${BRAND.logo}.${kind}`;
      break;
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  let colors = brand.colors;
  if (logo) {
    await indexFootage(ws);
    // The logo has its say: a colour of the site that is also in its mark is the brand's.
    colors = rankColours(brand.candidates, await colours(join(footageDir(ws), logo), signal));
  } else if (typeof before.logo === 'string' && existsSync(join(footageDir(ws), before.logo))) logo = before.logo;

  const next = { version: 1, read_at: now().toISOString(), url: page.url, colors, fonts: brand.fonts, logo, ...(before.chosen ? { chosen: before.chosen } : {}) };
  writeJson(brandFile(ws), next);
  return brandState(ws);
}

/**
 * The reading the tasks ask for by themselves: once the business is researched, and before a first plan in a
 * workspace researched earlier. OPENADSTUDIO_BRAND=off turns it off (the screenshots, the tests): then the brand is read
 * only when the owner asks on the page. Never under the test runner, so no test can reach a real site by accident.
 */
export async function readBrandQuietly(ws = currentWorkspace(), { signal = null, enabled = process.env.OPENADSTUDIO_BRAND !== 'off' && !process.env.NODE_TEST_CONTEXT } = {}) {
  return enabled ? readBrand(ws, { signal }) : null;
}
