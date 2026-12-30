// How often each one may knock. Kept in memory: there is one server a data folder, and a restart forgiving everybody is fine.
import { BlockList, isIP } from 'node:net';

/** What is counted: how many, in how many seconds. By the address of whoever is not signed in, by person when they are. */
export const LIMITS = {
  sign_in: { most: 20, seconds: 600 },
  refused: { most: 20, seconds: 300 },
  read: { most: 300, seconds: 60 },
  change: { most: 60, seconds: 60 },
  // An agent with no computer reads and writes the files of its work one by one, in the workshop.
  workshop: { most: 120, seconds: 60 },
  // Pictures and pieces of video: a page asks for many at once, and they are no reason to stop reading the numbers.
  media: { most: 1200, seconds: 60 },
  // The door of the agents: by address before anybody has said who they are, and by agent from then on, in all its windows.
  // Wide for one at work, whose calls take up to 45 seconds each when it waits for something. It renews its sign-in once an
  // hour, and that is written to the disk while everybody waits.
  door: { most: 300, seconds: 60 },
  agent: { most: 300, seconds: 60 },
  renewal: { most: 30, seconds: 600 },
};
/** The most counts there are at once. Somebody with addresses without end would fill the memory with them otherwise: the oldest go. */
const COUNTS = 100_000;

/** `limits`: the ones that are other than these, for tests. */
export function createLimits({ now = Date.now, limits: own = {} } = {}) {
  const limits = { ...LIMITS, ...own };
  const counts = new Map();
  let swept = now();

  /** Forgets the counts whose time is over, now and then: one stays for each address that ever knocked otherwise. */
  function sweep() {
    if (now() - swept < 60_000) return;
    swept = now();
    for (const [key, count] of counts) if (count.ends <= swept) counts.delete(key);
  }

  const countOf = (name, who) => {
    const count = counts.get(`${name} ${who}`);
    return count && count.ends > now() ? count : null;
  };
  const wait = (count) => Math.max(1, Math.ceil((count.ends - now()) / 1000));

  return {
    /** Counts one. Answers null, or the seconds to wait when it is one too many. */
    take(name, who) {
      sweep();
      const count = countOf(name, who) ?? { many: 0, ends: now() + limits[name].seconds * 1000 };
      count.many += 1;
      counts.set(`${name} ${who}`, count);
      if (counts.size > COUNTS) counts.delete(counts.keys().next().value);
      return count.many > limits[name].most ? wait(count) : null;
    },
    /** Takes one back: it had to be counted before anybody could know that it was a good one. */
    giveBack(name, who) {
      const count = countOf(name, who);
      if (count) count.many = Math.max(0, count.many - 1);
    },
    /** The same answer without counting: whether the next one would be too many. */
    full(name, who) {
      const count = countOf(name, who);
      return count && count.many >= limits[name].most ? wait(count) : null;
    },
  };
}

/** Where Cloudflare's requests come from: https://www.cloudflare.com/ips/, read on 26 December 2026. */
const CLOUDFLARE = new BlockList();
for (const range of [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20',
  '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13',
  '131.0.72.0/22', '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
]) {
  const [net, bits] = range.split('/');
  CLOUDFLARE.addSubnet(net, Number(bits), net.includes(':') ? 'ipv6' : 'ipv4');
}
const fromCloudflare = (address) => isIP(address) > 0 && CLOUDFLARE.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');

/**
 * Whose address a request comes from, for the limits of whoever is not signed in. Behind our own proxy it is the last
 * entry of X-Forwarded-For, the one that proxy wrote: the ones before it say whatever the client wanted. An IPv6 address
 * counts by its first half, because whoever has one has all the others of that half.
 *
 * With Cloudflare in front of that proxy, what it wrote is an address of Cloudflare, the same for a crowd. Cloudflare says
 * in a header of its own whose request it is, and that is believed only of a request that did come from there.
 */
export function addressOf(req, { behindProxy = false } = {}) {
  let said = behindProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim() : '';
  if (said && fromCloudflare(said)) {
    const whose = String(req.headers['cf-connecting-ip'] ?? '').trim();
    if (isIP(whose)) said = whose;
  }
  const address = (said || req.socket.remoteAddress || 'unknown').replace(/^\[|\]$/g, '').replace(/^::ffff:(?=\d+\.)/i, '');
  if (!address.includes(':')) return address;
  const [head, tail = ''] = address.toLowerCase().split('%')[0].split('::');
  const [first, last] = [head, tail].map((part) => (part ? part.split(':') : []));
  const groups = address.includes('::') ? [...first, ...Array(Math.max(0, 8 - first.length - last.length)).fill('0'), ...last] : first;
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}
