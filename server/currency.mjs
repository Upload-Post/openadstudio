// What an amount means in the currency an ad account is billed in: 20 a day is a test in euros and nothing in won. Pure.

/**
 * About what 20 dollars are, as somebody would say it, in the other currencies TikTok bills ads in (December 2026). Rough
 * on purpose, and good for years: it is what a form opens with, what is surely a mistake, and what a signup may cost while
 * nobody has said. The rest is for TikTok to judge.
 */
const TWENTY = {
  AED: 75, ARS: 30_000, BDT: 2_500, BHD: 8, BIF: 60_000, BOB: 150, BRL: 110, CLP: 20_000, CNY: 150, COP: 80_000,
  CRC: 10_000, CZK: 450, DKK: 130, DZD: 2_600, EGP: 1_000, GTQ: 160, HKD: 160, HNL: 550, HUF: 7_000, IDR: 350_000,
  ILS: 70, INR: 1_800, ISK: 2_500, JPY: 3_000, KES: 2_600, KHR: 80_000, KRW: 30_000, KWD: 6.5, KZT: 11_000, LKR: 6_000,
  MAD: 190, MOP: 160, MXN: 400, MYR: 85, NGN: 30_000, NIO: 750, NOK: 200, NZD: 35, OMR: 8, PEN: 70,
  PHP: 1_200, PKR: 5_700, PLN: 75, PYG: 150_000, QAR: 75, RON: 90, RUB: 1_700, SAR: 75, SEK: 190, SGD: 26,
  THB: 650, TRY: 900, TWD: 650, UAH: 850, UYU: 800, VND: 550_000, ZAR: 350,
};
/** The currencies where TikTok's floor of 20 a day for an ad group is known to hold to the unit. */
const EXACT = new Set(['EUR', 'USD', 'GBP', 'CHF', 'CAD', 'AUD']);
/** What a test never needs a day, and what nobody pays for one signup or sale, in days of the usual budget. */
const [MOST_DAILY, DEAREST] = [100, 5000];

const usual = (currency) => (EXACT.has(currency) ? 20 : (Object.hasOwn(TWENTY, currency ?? '') ? TWENTY[currency] : null));

/**
 * The budgets a day of a test in `currency`: the one a form opens with (`daily`), the least and the most. While nobody has
 * said what the account is in, it opens as one in euros and has no most; and one in a currency not known here is asked for
 * the budget (`daily` is null). Whatever is chosen is looked at again once the account is known.
 */
export function limitsIn(currency) {
  const daily = currency ? usual(currency) : 20;
  return { daily, minDaily: !currency || EXACT.has(currency) ? 20 : 0.01, maxDaily: currency && daily ? daily * MOST_DAILY : null };
}

/** What one signup or sale may cost while the owner has not said (decide.mjs RULE): 10 euros, or about that. Null in a currency that is not known. */
export const mostIn = (currency) => (currency ? (usual(currency) && usual(currency) / 2) : 10);

/** Past this, the most somebody said they would pay for one is a slip of the hand: 100,000 euros, or about that. */
export const dearestIn = (currency) => (usual(currency) ?? 20) * DEAREST;

/** How many decimals an amount has in it: X and Pinterest count in millionths, and take none smaller than the coin. */
const DIGITS = { CLP: 0, JPY: 0, KRW: 0, PYG: 0, VND: 0, BHD: 3, KWD: 3, OMR: 3, TND: 3 };
const digitsIn = (currency) => DIGITS[currency] ?? 2;
/** An amount as X and Pinterest take it, and back. */
export const microsOf = (value, currency) => Math.round(value * 10 ** digitsIn(currency)) * 10 ** (6 - digitsIn(currency));
export const fromMicros = (micros) => (Number.isFinite(Number(micros)) ? Number(micros) / 1_000_000 : 0);
