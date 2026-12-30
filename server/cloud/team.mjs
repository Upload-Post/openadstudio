// The people somebody lets into their ads: who they are, what each may do, and whose ads a browser or an agent is on.
//
// Somebody invited comes in as themselves, with their own sign-in, and works on the folder of whoever invited them, through
// that person's own process. It is all in the record of the owner (`team`), so taking somebody out is one write, and each
// request looks at it again: nothing of what a guest may do is kept anywhere else.
//
// What a guest may ask for is a list of what they can, and never of what they cannot: a route that is new is closed to them
// until it is written here. The gateway looks before it passes anything on, and the process of the owner looks again.
import { randomBytes } from 'node:crypto';

import { sendPage } from './pages.mjs';
import { plainEmail } from './store.mjs';

export const ROLES = ['see', 'run', 'approve'];
/** How many people one may have in, and how long an invitation waits. */
const MOST = 20;
const WAITS_MS = 7 * 24 * 3600_000;

// ---------------------------------------------------------------- what each may do

/** Looking, and reading again what the networks say of the ads: it changes nothing and costs nothing. */
const SEE = [/^GET \/api\/(?!private(?:\/|$))/, /^POST \/api\/(?:results\/read|launch\/refresh|networks\/refresh)$/];
/** The work that costs nothing, and turning ads off. What pays is asked of the owner. */
const RUN = [
  /^POST \/api\/runs(?:\/[a-z0-9-]{6,40}\/cancel)?$/,
  /^POST \/api\/asks$/,
  /^POST \/api\/agent\/(?:agency|say|send)$/,
  /^POST \/api\/agency\/stop$/,
  /^(?:POST \/api\/requests|DELETE \/api\/requests\/[0-9a-f]{12})$/,
  /^PATCH \/api\/plan$/,
  /^PUT \/api\/brand\/color$/,
  /^POST \/api\/launch\/(?:pause|ad\/off)$/,
  /^POST \/api\/networks\/offer$/,
  /^PUT \/api\/results\/signups$/,
  /^(?:PUT \/api\/conversion|POST \/api\/conversion\/(?:installed|check|pixel))$/,
  /^(?:POST \/api\/workspace\/competitors|PATCH \/api\/workspace\/competitors\/[a-z0-9-]{1,60})$/,
  /^PUT \/api\/workspace\/inputs$/,
  /^POST \/api\/businesses(?:\/open)?$/,
];
/** Saying yes, on their own page and never through their agent (routes.mjs agentMay). */
const APPROVE = [/^POST \/api\/asks\/[0-9a-f]{12}$/, /^POST \/api\/agency\/(?:budget|on)$/, /^POST \/api\/launch\/(?:start|reset|ad\/on|pixel|audience)$/];
const MAY = { see: SEE, run: [...SEE, ...RUN], approve: [...SEE, ...RUN, ...APPROVE] };

/** Whether a guest with that role may ask for that. Where the accounts are connected, and the owner's own account, are of nobody but them. */
export const guestMay = (role, method, pathname) => Object.hasOwn(MAY, role) && MAY[role].some((one) => one.test(`${method === 'HEAD' ? 'GET' : method} ${pathname}`));

/** What a guest is told when they may not. */
export const refusal = ({ role }) => (role === 'see' ? 'You can look at these ads, and not change them.' : role === 'run' ? 'Whoever these ads are of has to say yes to that.' : 'Only whoever these ads are of can do that.');

// ---------------------------------------------------------------- how the gateway tells the process of it

const HEADER = 'x-openads-guest';
/** The header a request of a guest goes on with. Only the gateway writes it: what a browser sends under that name stays outside. */
export const guestHeader = (guest) => (guest ? { [HEADER]: `${guest.role} ${guest.id} ${encodeURIComponent(guest.email)}` } : {});
/** Whether somebody is still who they were when they asked, on the same ads and with the same to do there: what `on` answered then, and what it answers now. */
export const sameGuest = (now, then) => Boolean(now) && now.person === then.person && now.guest?.role === then.guest?.role;
/** Who a request is of when it is of a guest: `{ role, id, email }`, or null for the owner. One that cannot be read may only look. */
export function guestIn(req) {
  const said = req.headers[HEADER];
  if (said === undefined) return null;
  const [role, id, email] = String(said).split(' ');
  try {
    return { role: ROLES.includes(role) ? role : 'see', id: id ?? '', email: decodeURIComponent(email ?? '') };
  } catch {
    return { role: 'see', id: id ?? '', email: '' };
  }
}

// ---------------------------------------------------------------- who is in whose

/** The people an account let in, with the ones still invited. */
const teamOf = (account) => account?.team ?? [];
const isWaiting = (one, now) => !one.person && Date.parse(one.ends) > now;

/**
 * `allowed(email)`: whether the list of the server lets that person have ads of their own here. `isOpen(account)`: neither
 * blocked nor being deleted.
 */
export function createTeam({ url, store, keys, allowed, isOpen, now = Date.now, say = () => {} }) {
  /** Whether somebody has ads of their own here, which is also what lets them invite. */
  const isOwner = (account) => isOpen(account) && allowed(account.email);
  const joined = (owner, id) => (isOwner(owner) ? (teamOf(owner).find((one) => one.person === id) ?? null) : null);
  /** The ads of others that somebody is in: `[{ id, email, role }]`, by whose they are. */
  const placesOf = (id) => store.all().flatMap((owner) => {
    const one = joined(owner, id);
    return one ? [{ id: owner.id, email: owner.email, role: one.role }] : [];
  });

  /** Whether somebody who is not on the list of the server may come in all the same: to the ads of somebody who is, and to nothing else. */
  const isGuest = ({ id = null, email }) => store.all().some((owner) => isOwner(owner) && teamOf(owner).some((one) => (one.person ? one.person === id || (Boolean(email) && store.get(one.person)?.email === email) : one.email === email && isWaiting(one, now()))));

  /**
   * On whose ads somebody is: `{ person, email, guest }`, `guest` null on their own and `{ role, id, email }` on another's.
   * `at` is whose they chose. Null when that is not theirs to see any more, or they have none.
   */
  function on(account, at = null) {
    if (!isOpen(account)) return null;
    if (!at || at === account.id) return allowed(account.email) ? { person: account.id, email: account.email, guest: null } : null;
    const owner = store.get(at);
    const one = joined(owner, account.id);
    return one ? { person: owner.id, email: owner.email, guest: { role: one.role, id: account.id, email: account.email } } : null;
  }
  /** The same for a browser, which always shows something: taken out of where it was, it goes back to their own, or to the first it can. */
  const seen = (account, at) => on(account, at) ?? on(account) ?? on(account, placesOf(account.id)[0]?.id ?? '-');

  // -------------------------------------------------------------- inviting

  const shown = (one) => {
    const who = one.person ? store.get(one.person) : null;
    const times = (who?.agents ?? []).filter((agent) => agent.at === one.of).length;
    return { id: one.id, email: who?.email ?? one.email, role: one.role, joined: Boolean(one.person), since: one.joined_at ?? one.invited_at, ends: one.person ? null : one.ends, over: !one.person && !isWaiting(one, now()), agents: times };
  };
  const listed = (owner) => teamOf(owner).map((one) => shown({ ...one, of: owner.id }));

  /** Lets somebody in: `{ link, id }`, the link to send them. It is good for that email alone, once, and for a week. */
  function invite(owner, { email: said, role }) {
    // Whoever they invite is told whose ads these are, and nobody can say it.
    if (!owner.email) throw new Refused('OpenAdStudio does not know your email any more. Sign in again, and then invite them.');
    const email = plainEmail(typeof said === 'string' ? said.trim() : '');
    if (email.length > 320 || !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(email)) throw new Refused('Write the email they have at Upload-Post.');
    if (!ROLES.includes(role)) throw new Refused('Say what they can do.');
    if (email === owner.email) throw new Refused('That is your own email.');
    const team = teamOf(owner);
    if (team.some((one) => one.person && store.get(one.person)?.email === email)) throw new Refused('They are in already. You can change what they can do in the list.');
    const others = team.filter((one) => one.person || one.email !== email);
    if (others.length >= MOST) throw new Refused(`You can have ${MOST} people at most. Take somebody out first.`);
    const token = randomBytes(32).toString('base64url');
    const one = { id: randomBytes(6).toString('hex'), email, role, person: null, hash: keys.hash('session', `join ${token}`), invited_at: new Date(now()).toISOString(), ends: new Date(now() + WAITS_MS).toISOString() };
    store.change(owner.id, (next) => (next.team = [...others, one]));
    return { id: one.id, link: `${url}/join/${token}` };
  }

  function setRole(owner, id, role) {
    if (!ROLES.includes(role)) throw new Refused('Say what they can do.');
    if (!teamOf(owner).some((one) => one.id === id)) throw new Refused('They are not in the list any more.', 404);
    store.change(owner.id, (next) => (next.team = next.team.map((one) => (one.id === id ? { ...one, role } : one))));
  }

  /** What somebody had on the ads of another ends: their agents there, and the browsers that were on them. */
  const leaves = (person, owner) =>
    store.get(person) &&
    store.change(person, (next) => {
      next.agents = next.agents.filter((agent) => agent.at !== owner);
      next.sessions = next.sessions.map(({ at, ...session }) => (at && at !== owner ? { ...session, at } : session));
    });

  /** Takes out the ones that fit, joined or only invited. Answers whether there was any. */
  function takeOut(ownerId, fits) {
    const gone = teamOf(store.get(ownerId)).filter(fits);
    if (!gone.length) return false;
    store.change(ownerId, (next) => (next.team = next.team.filter((one) => !gone.some(({ id }) => id === one.id))));
    for (const { person } of gone) if (person) leaves(person, ownerId);
    return true;
  }

  /** Nobody is in somebody's ads any more, nor invited, and what each had there ends. */
  function empty(id) {
    if (teamOf(store.get(id)).length) store.change(id, (next) => (next.team = []));
    for (const account of store.all()) if (account.id !== id && (account.agents.some((agent) => agent.at === id) || account.sessions.some((session) => session.at === id))) leaves(account.id, id);
  }

  /** Somebody is deleted, or what they had goes to whoever has their email now: they are in nobody's ads any more, and nobody is in theirs. */
  function forget(id) {
    empty(id);
    for (const account of store.all()) if (account.id !== id) takeOut(account.id, (one) => one.person === id);
  }

  /** The invitation of a link: `{ owner, one }`, or null when there is none, it was used, taken back or is over. */
  function invitationOf(token) {
    if (!/^[\w-]{43}$/.test(token ?? '')) return null;
    const hash = keys.hash('session', `join ${token}`);
    for (const owner of store.all()) {
      const one = isOwner(owner) ? teamOf(owner).find((item) => item.hash === hash && isWaiting(item, now())) : null;
      if (one) return { owner, one };
    }
    return null;
  }

  function join(account, { owner, one }) {
    store.change(owner.id, (next) => {
      next.team = next.team.filter((item) => item.id === one.id || item.person !== account.id).map((item) => (item.id === one.id ? { id: item.id, email: account.email, role: item.role, person: account.id, invited_at: item.invited_at, joined_at: new Date(now()).toISOString() } : item));
    });
    say(`${account.id} came into the ads of ${owner.id}`);
  }

  // -------------------------------------------------------------- the page of a link

  const CAN = {
    see: 'You will see the videos, the ads and their numbers. You cannot change anything.',
    run: 'You will see everything, write scenes and turn ads off. What costs money is asked of them.',
    approve: 'You will see everything, write scenes, turn ads off, and say yes to what costs money. It is paid with their accounts.',
  };
  const problem = (res, status, title, line, { label = 'Go to OpenAdStudio', href = '/' } = {}) => sendPage(res, status, 'problem', { title, line, label, href });

  /**
   * `/join/<token>`. Whoever has the link signs in first, and it opens for the email it was made for and for no other: a link
   * that ends up with somebody else lets nobody in. `posted`: what our own page sent, `{ token }` of that browser.
   */
  function joinPage(req, res, token, { session, posted = null, move }) {
    const found = invitationOf(token);
    if (!found) return problem(res, 404, 'This invitation is over', 'It was used already, it was taken back, or more than a week went by. If you are in already, go on. If not, ask for another one.', { label: 'Go on', href: '/' });
    const { owner, one } = found;
    const account = store.get(session.person);
    if (account.id === owner.id) return problem(res, 400, 'This is your own invitation', 'Send the link to the person you invited. It only opens for them.', { label: 'Go to your ads', href: '/' });
    // Whose email it was made for is not said: they may not be the one it was sent to.
    if (account.email !== one.email) return problem(res, 403, 'This invitation is for another email', `${account.email ? `You are in as ${account.email}. ` : ''}Sign in to Upload-Post with the email that was invited, or ask for an invitation for this one.`, { label: 'Sign in with another', href: `/auth/upload-post?next=${encodeURIComponent(`/join/${token}`)}&again=1` });
    if (!posted) return sendPage(res, 200, 'join', { owner: owner.email, can: CAN[one.role], action: `/join/${token}`, token: session.token }, { headers: { 'Referrer-Policy': 'same-origin' } });
    join(account, found);
    move(owner.id);
    res.writeHead(303, { Location: '/', 'Cache-Control': 'no-store', 'Content-Length': 0 });
    return res.end();
  }

  return { isGuest, on, seen, placesOf, listed, invite, setRole, takeOut, empty, forget, joinPage, isOwner, guestsOf: (owner) => teamOf(owner).filter((one) => one.person).map(({ person, role }) => ({ id: person, role })) };
}

/** What somebody is told when it cannot be done. */
export class Refused extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
