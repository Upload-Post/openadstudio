/**
 * Addresses, to tell whether two of them are of the same business. Most have a site of their own, and every page of it is
 * theirs. Many small ones have only a page on somebody else's: a shop in a marketplace, an app in a store. Two of those
 * share the site and are two businesses.
 *
 * Pure: no disk, no network.
 */

const whole = (address) => {
  const url = /^https?:\/\//i.test(address ?? '') ? address : `https://${address ?? ''}`;
  return URL.canParse(url) ? new URL(url) : null;
};

/** The site of an address, however it is written; null when it is none. */
export const siteOf = (address) => whole(address)?.hostname.replace(/^www\./, '') || null;

/** The page of an address inside its site, whatever language it is in; null for the front one. A store may tell its apps apart by their `id` alone. */
export function pageOf(address) {
  const url = whole(address);
  if (!url) return null;
  // Only from the first of the last slashes: tried from each one of a long row, it would take the square of its length.
  const path = url.pathname.replace(/^\/[a-z]{2}([-_][a-z]{2})?(?=\/|$)/i, '').replace(/(?<!\/)\/+$/, '');
  const id = url.searchParams.get('id');
  return `${path}${path && id ? `?id=${id}` : ''}`.toLowerCase() || null;
}

/** Whether two addresses are of one business: the same page, or one of them is the front page of the site the other is in. */
export function samePlace(one, other) {
  const site = siteOf(one);
  if (!site || site !== siteOf(other)) return false;
  const [first, second] = [pageOf(one), pageOf(other)];
  return !first || !second || first === second;
}
