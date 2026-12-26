// The call on each ad: keep it, turn it off, or wait. Arithmetic on what a signup costs, never an opinion, and the same
// line for the page, the review and an agent in a terminal. A signup here is whatever the ads count, a sale as well
// (conversions.mjs): the sums are the same, and they go by how many, never by what they were worth.
//
// Pure: rows of numbers (results.mjs buildRows) and how each ad stands now (launch.mjs standingOf) in, words out.

/**
 * An ad may spend what `first` signups cost in the best ad to bring its first one, and what `more` cost for each one it
 * brings; past that it goes off. `most`: what one may cost while no ad has any, unless the owner said what they would pay
 * for one at most (conversions.mjs mostFor), in euros or dollars: currency.mjs `mostIn` has it in the others. `near`: how
 * much dearer than the best an ad with three signups may be and still be kept, not only waited for.
 */
export const RULE = { first: 3, more: 2, most: 10, near: 1.5 };

/** The best ad is worth more days when it ends within this long. */
const SOON_MS = 48 * 3_600_000;

const cents = (value) => Math.round(value * 100) / 100;
const total = (rows, key) => rows.reduce((sum, row) => sum + (row[key] ?? 0), 0);
/** How an ad stands when only its row says: the state TikTok gave with the numbers. */
const STANDING = { running: 'running', scheduled: 'scheduled', 'in review': 'review', paused: 'off', ended: 'over', deleted: 'over', rejected: 'rejected', 'out of budget': 'broke' };

/**
 * What a signup costs in each ad that spent, evened out: an ad starts from the average of all of them, so one lucky
 * signup in two euros is not the best ad, and one with none yet has a price too. `[]` of `{ row, price }`, the cheapest
 * first; every price is null while no ad has a signup, because there is nothing to even out with.
 */
export function fairPrices(rows) {
  const ran = rows.filter((row) => row.spend > 0);
  const signups = total(ran, 'signups');
  const average = signups ? total(ran, 'spend') / signups : null;
  const priced = ran.map((row) => ({ row, price: average === null ? null : (row.spend + average) / ((row.signups ?? 0) + 1) }));
  return average === null ? priced : priced.sort((a, b) => a.price - b.price);
}

/**
 * The call on each ad of a launch. By hook: `standing` (launch.mjs standingOf), `ahead` (what stops being spent if it is
 * turned off), `daily` (its budget a day) and `ends` (when it ends, as a time or milliseconds). `most` is what the owner
 * said they would pay for one, null while they have not, and `usual` what is taken then, in the ads' own currency. An ad
 * that costs more than that may still be the best, or one to keep, and more money is not proposed for it: `dear` is then
 * what they said, on its row and, for the best, on the whole.
 *
 * Ads that ended or were turned off count for the average and may be the best one, whose days can be given back. They
 * never hold anything back, and neither does one that was just added.
 */
export function decide(rows, { standing = {}, ahead = {}, daily = {}, ends = {}, now = Date.now(), most = null, usual = RULE.most } = {}) {
  const priced = fairPrices(rows);
  const best = priced.find(({ row }) => row.signups > 0) ?? null;
  // Evened out with what the others spend for nothing, the price of a best with a signup or two goes up with them, and none
  // would ever be past it: it is never more than its signups really cost, or than the most one may cost.
  const limit = most ?? usual;
  const price = best ? Math.min(best.price, Math.max(best.row.spend / best.row.signups, limit)) : limit;
  const stands = (row) => {
    const said = standing[row.hook] ?? STANDING[row.state] ?? 'running';
    // Numbers come after the word TikTok last gave: an ad that spends has left the review.
    return said === 'review' && row.spend > 0 ? 'running' : said;
  };
  const say = (row) => {
    const said = stands(row);
    if (said === 'rejected' || said === 'broke') return { say: 'problem' };
    if (said === 'over') return { say: 'over' };
    if (said === 'off') return { say: 'paused' };
    if (said !== 'running' || !(row.spend > 0)) return { say: 'new' };
    if (row === best?.row) return { say: 'keep' };
    // Nobody counted its signups: spending without them says nothing of it.
    if (!Number.isFinite(row.signups)) return { say: 'wait' };
    const { signups } = row;
    const until = cents((RULE.first + RULE.more * signups) * price);
    if (row.spend >= until) return { say: 'off' };
    if (best && signups >= 3 && priced.find((item) => item.row === row).price <= RULE.near * price) return { say: 'keep' };
    return { say: 'wait', until };
  };
  const isDear = (row) => most !== null && row.signups > 0 && row.spend / row.signups > most;
  const called = Object.fromEntries(
    rows.map((row) => {
      const brings = row.spend > 0 && Number.isFinite(row.signups) && daily[row.hook] > 0 ? Math.round((row.signups / row.spend) * daily[row.hook] * 10) / 10 : null;
      const said = say(row);
      return [row.hook, { until: null, ...said, brings, ...(said.say === 'keep' && isDear(row) ? { dear: most } : {}) }];
    })
  );
  const off = rows
    .filter((row) => called[row.hook].say === 'off')
    .sort((a, b) => (a.signups ?? 0) - (b.signups ?? 0) || b.spend - a.spend)
    .map((row) => row.hook);
  const top = best?.row ?? null;
  const left = top ? new Date(ends[top.hook] ?? Number.NaN).getTime() - now : Number.NaN;
  const dear = top !== null && isDear(top);
  const worthMore = top && !dear && (['over', 'paused'].includes(called[top.hook].say) || (called[top.hook].say === 'keep' && left <= SOON_MS));
  return {
    best: top?.hook ?? null,
    each: top ? cents(top.spend / top.signups) : null,
    off,
    saves: cents(off.reduce((sum, hook) => sum + (ahead[hook] ?? 0), 0)),
    more: worthMore ? top.hook : null,
    ...(dear ? { dear: most } : {}),
    rows: called,
  };
}
