// The pages the server gives by itself (web/cloud/): a file each, with {{names}} to be filled in. Nothing that is filled
// in can be read as part of the page, and the page may run and load nothing but our own files.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { ROOT } from '../config.mjs';
import { SECURITY_HEADERS } from '../security.mjs';

const safe = (text) => String(text).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * Which files of web/ these are, as the first part of their address: `v-` and a hash of all of them. A proxy such as
 * Cloudflare tells browsers to keep a script for hours whatever we say, and somebody would go on with the page of before
 * after an update. A page names its own files under this, their imports are relative, and so a new version is all new.
 */
export const EDITION = (() => {
  const hash = createHash('sha256');
  const files = readdirSync(join(ROOT, 'web'), { recursive: true, withFileTypes: true }).filter((file) => file.isFile() && /\.(?:js|css|svg)$/.test(file.name));
  for (const path of files.map((file) => join(file.parentPath ?? file.path, file.name)).sort()) hash.update(path.slice(ROOT.length)).update('\0').update(readFileSync(path)).update('\0');
  return `v-${hash.digest('hex').slice(0, 12)}`;
})();
/** A page with its own files named under this edition. */
export const dated = (html) => html.replace(/\b(href|src)="\/((?:cloud\/)?[a-z0-9-]+\.(?:js|css|svg))"/g, `$1="/${EDITION}/$2"`);

/** A page as text. A name nobody gave a value for stays empty. */
export const page = (name, values = {}) => dated(readFileSync(join(ROOT, 'web', 'cloud', `${name}.html`), 'utf8')).replace(/\{\{(\w+)\}\}/g, (all, key) => safe(values[key] ?? ''));

/** What such a page may do. `forms`: where its form may end up besides here, because Chrome holds a form to where it is sent on to as well. */
export const policy = ({ forms = [] } = {}) => `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; form-action ${["'self'", ...forms].join(' ')}; frame-ancestors 'none'; base-uri 'none'`;

/** Answers with a page. */
export function sendPage(res, status, name, values = {}, { headers = {}, forms = [] } = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Security-Policy': policy({ forms }), 'Content-Type': 'text/html; charset=utf-8', ...headers });
  res.end(page(name, values));
}
