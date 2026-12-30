// The days of an ad account. A budget a day is spent by the clock of the account, not by UTC's. Pure.

const DAY_MS = 86_400_000;

export const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** A moment as the clocks of a time zone show it, written as if it were UTC. A zone nobody knows reads as UTC. */
const clocks = new Map();
function wall(at, zone) {
  const name = zone || 'UTC';
  if (!clocks.has(name)) {
    const clock = (timeZone) => new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    try {
      clocks.set(name, clock(name));
    } catch {
      clocks.set(name, clock('UTC'));
    }
  }
  const part = Object.fromEntries(clocks.get(name).formatToParts(at).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second);
}
/** The day it is somewhere, `YYYY-MM-DD`. */
export const dayIn = (zone, at = Date.now()) => new Date(wall(at, zone)).toISOString().slice(0, 10);
/** That day as a number, to count days between two moments. */
export const dayNumber = (zone, at) => Date.parse(`${dayIn(zone, at)}T00:00:00Z`) / DAY_MS;
/** When a day begins there, in milliseconds. Worked out twice: the clocks may have changed between the two moments. */
export function midnight(date, zone) {
  const utc = Date.parse(`${date}T00:00:00Z`);
  const near = utc - (wall(utc, zone) - utc);
  return utc - (wall(near, zone) - near);
}
/** The hour it is somewhere, as people say it: `07:05`. */
export const hourIn = (zone, at = Date.now()) => new Date(wall(at, zone)).toISOString().slice(11, 16);
