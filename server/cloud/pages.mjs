// The pages the server gives by itself (web/cloud/): a file each, with {{names}} to be filled in. Nothing that is filled
// in can be read as part of the page, and the page may run and load nothing but our own files.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ROOT } from '../config.mjs';
import { SECURITY_HEADERS } from '../security.mjs';

const safe = (text) => String(text).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** A page as text. A name nobody gave a value for stays empty. */
export const page = (name, values = {}) => readFileSync(join(ROOT, 'web', 'cloud', `${name}.html`), 'utf8').replace(/\{\{(\w+)\}\}/g, (all, key) => safe(values[key] ?? ''));

/** What such a page may do. `forms`: where its form may end up besides here, because Chrome holds a form to where it is sent on to as well. */
export const policy = ({ forms = [] } = {}) => `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; form-action ${["'self'", ...forms].join(' ')}; frame-ancestors 'none'; base-uri 'none'`;

/** Answers with a page. */
export function sendPage(res, status, name, values = {}, { headers = {}, forms = [] } = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Security-Policy': policy({ forms }), 'Content-Type': 'text/html; charset=utf-8', ...headers });
  res.end(page(name, values));
}
