// Who comes in: the sign-in with Upload-Post, and the cookie a browser is known by from then on.
//
// There is no password of ours. Whoever comes back from Upload-Post with a code for a sign-in that this same browser
// began is asked for at Upload-Post with the token that code gave, and the email it answers is the only proof there is of
// who they are. The sign-in itself goes to that person's own process, which seals it: this server keeps none.
//
// Of a sign-in that is halfway it keeps nothing either: the browser that began it carries what finishing it needs, sealed.
// A list of them here would be one for everybody, and whoever began enough of them would push the others out of it.
import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';

import { privacy, site, terms } from '../config.mjs';
import { uploadPostWho } from '../connections.mjs';
import { uploadPostOAuth } from '../oauth.mjs';
import { tokenMatches } from '../security.mjs';
import { UserError } from '../workspace.mjs';
import { sendPage } from './pages.mjs';
import { allOut, changesHands, isOpen, plainEmail } from './store.mjs';

const DAY = 24 * 3600_000;
/** How long a browser stays signed in without being used, how long however much it is used, and how often its last use is written down. */
const SESSION_MS = 90 * DAY;
const LONGEST_MS = 180 * DAY;
const TOUCH_MS = 3600_000;
/**
 * How long somebody has at Upload-Post: a new one makes an account there, and may choose a plan. Their browser keeps it for
 * longer, so that one that comes back late is told that it is late.
 */
const BEGUN_MS = 3600_000;
const KEPT_MS = DAY;
/** How many browsers one person has at once, and how many sign-ins are halfway in one browser, each in a tab: the oldest go. */
const SESSIONS = 20;
const HALFWAY = 3;
/** The longest a place to go after may be written: a browser drops a cookie of more than 4096 characters. */
const NEXT = 2000;
/** How many sign-ins that ended are remembered, to say of one that comes again that it was used. */
const ENDED = 5000;
/** How long it takes to say that nothing was found under an email, whoever's it is: enough to wake that person's process and ask Upload-Post. */
const LOOK_MS = 6000;
const BACK = '/auth/upload-post/callback';

const START = '/auth/upload-post';
const NEW = '/auth/new';
const NOBODY_SAYS = 'Upload-Post does not say whose account this is right now. Try again in a minute.';
const random = () => randomBytes(32).toString('base64url');

/** The cookies of a request, `[name, value]`. */
const cookiesOf = (req) =>
  String(req.headers.cookie ?? '').split(';').flatMap((part) => {
    const at = part.indexOf('=');
    return at > 0 ? [[part.slice(0, at).trim(), part.slice(at + 1).trim()]] : [];
  });
const cookieOf = (req, name) => cookiesOf(req).find(([key]) => key === name)?.[1] ?? null;

/**
 * `own`: what the server keeps for itself (server.json), `read()` and `write(patch)`. `clientId`: the client at Upload-Post
 * to sign in with, when there is one. `allowed(email)`: whether that person may come in; `open(account)`: whether one who
 * did still may. `erase(id)`: deletes all that is kept of somebody, their record last, and answers when it is done.
 * `seen(account, at)`: on whose ads somebody is, and `alone(id)`: takes them out of everybody's and everybody out of theirs
 * (team.mjs). `say(line)`: the server's log. `look`: LOOK_MS, for tests.
 */
export function createSignIn({ url, own, clientId = null, workshop = false, store, people, keys, allowed = () => true, open: mayCome = isOpen, seen = () => null, alone = () => {}, erase, say = () => {}, look = LOOK_MS, now = Date.now }) {
  const secure = url.startsWith('https:');
  // "__Host-": a browser takes it only over https, for this very host, and lets no other one of its domain write it.
  const name = secure ? '__Host-openadstudio' : 'openadstudio';
  const begunName = `${name}-in-`;
  const cookie = (key, value, seconds) => `${key}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? '; Secure' : ''}`;
  const over = (key) => cookie(key, '', 0);
  /** The sign-ins that ended, by their state, so that one that comes again is told so. */
  const ended = new Set();
  function isOver(state) {
    ended.add(state);
    if (ended.size > ENDED) ended.delete(ended.values().next().value);
  }
  /** One sign-in at a time of the same person: two at once would make them two. */
  const turns = new Map();

  const problem = (res, status, title, line, { label = 'Sign in', href = startOf('/', true), headers = {} } = {}) => sendPage(res, status, 'problem', { title, line, label, href }, { headers });
  const goTo = (res, address, cookies = []) => {
    res.writeHead(302, { Location: address, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...(cookies.length ? { 'Set-Cookie': cookies } : {}) });
    res.end();
  };

  /** Where somebody goes once they are in: the dashboard, an invitation, or the question of an agent that was waiting for it. Never outside. */
  function nextOf(text) {
    if (/^\/join\/[\w-]{43}$/.test(text ?? '')) return text;
    if (typeof text !== 'string' || !text.startsWith('/oauth/authorize?') || !URL.canParse(text, url)) return '/';
    const next = new URL(text, url);
    const path = `${next.pathname}${next.search}`;
    return next.origin === url && next.pathname === '/oauth/authorize' && path.length <= NEXT ? path : '/';
  }
  const withNext = (path, next) => (next === '/' ? path : `${path}?next=${encodeURIComponent(next)}`);
  /** Where a sign-in starts. `again`: also when this browser is signed in, to connect Upload-Post again or to come in as somebody else. */
  const startOf = (next, again = false) => (again ? `${withNext(START, next)}${next === '/' ? '?' : '&'}again=1` : withNext(START, next));

  // ---------------------------------------------------------------- the browser

  /**
   * The page's own token: worked out from the cookie, so it outlives every restart, and what is kept of the cookie does not
   * give it. It is another one on the ads of somebody else, so a page left open on some ads never changes others.
   */
  const pageToken = (value, at) => keys.hash('session', at ? `page ${value} on ${at}` : `page ${value}`);

  /** Who a request comes from, by its cookie: `{ person, email, token, hash, on }`, or null. `hash`: what is kept of that cookie. `on`: whose ads they are on, `{ person, email, guest }`, null when there are none for them. */
  function sessionOf(req) {
    const value = cookieOf(req, name);
    if (!/^[\w-]{43}$/.test(value ?? '')) return null;
    const hash = keys.hash('session', value);
    const account = store.bySession(hash);
    if (!account || !mayCome(account)) return null;
    const session = account.sessions.find((one) => one.hash === hash);
    const idle = now() - Date.parse(session.last_at);
    // What is written here only says when they were last here. With the disk full it is not, and they come in all the same:
    // they may have ads to turn off.
    const written = (work) => {
      try {
        work();
      } catch (error) {
        say(`when ${account.id} was last here could not be written: ${error.code ?? error.message}`);
      }
    };
    if (idle > SESSION_MS || !(now() - Date.parse(session.created_at) <= LONGEST_MS)) return written(() => end(account.id, hash)), null;
    if (idle > TOUCH_MS) {
      const at = new Date(now()).toISOString();
      written(() =>
        store.change(account.id, (next) => {
          next.last_at = at;
          next.sessions.find((one) => one.hash === hash).last_at = at;
        })
      );
    }
    const on = seen(account, session.at ?? null);
    return { person: account.id, email: account.email, token: pageToken(value, on?.guest ? on.person : null), hash, on };
  }

  /** This browser is on the ads of `at` from now on, or on their own again. */
  function move(req, at = null) {
    const hash = keys.hash('session', cookieOf(req, name) ?? '');
    const account = store.bySession(hash);
    if (!account) return;
    store.change(account.id, (next) => {
      const session = next.sessions.find((one) => one.hash === hash);
      delete session.at;
      if (at && at !== account.id) session.at = at;
    });
  }

  const end = (id, hash) => store.change(id, (next) => (next.sessions = next.sessions.filter((one) => one.hash !== hash)));

  /** Knows this browser as that person's from now on. Answers the cookie. */
  function open(id, req) {
    const value = random();
    const before = cookieOf(req, name);
    const old = before ? keys.hash('session', before) : null;
    const whose = old && store.bySession(old);
    // The browser was somebody's already, this person's or another's: that session ends here.
    if (whose && whose.id !== id) end(whose.id, old);
    const at = new Date(now()).toISOString();
    store.change(id, (next) => {
      next.last_at = at;
      next.sessions = [...next.sessions.filter((one) => one.hash !== old), { hash: keys.hash('session', value), created_at: at, last_at: at }].slice(-SESSIONS);
    });
    return cookie(name, value, SESSION_MS / 1000);
  }

  // ---------------------------------------------------------------- going to Upload-Post and coming back

  function signInPage(res, { note = '', next = '/', again = false, status = 200, headers = {} } = {}) {
    sendPage(res, status, 'signin', { note, href: startOf(next, again), site: site() ?? '', terms: terms() ?? '', privacy: privacy() ?? '', ai: workshop ? 'Claude, ChatGPT or Codex' : 'Claude Code, Codex or Cursor' }, { headers });
  }

  /** The client this server is known by at Upload-Post: the one it is given, or one that is asked for once for this address. */
  function clientFor() {
    if (clientId) return clientId;
    const kept = own.read().upload_post;
    return kept?.redirect_uri === url + BACK ? kept.client_id : null;
  }

  /** The sign-ins this browser began and carries, the oldest first: `[{ key, one }]`, `one` what finishing it needs. */
  const halfway = (req) =>
    cookiesOf(req)
      .filter(([key]) => key.startsWith(begunName))
      .map(([key, value]) => ({ key, one: keys.unseal(value) }))
      .filter(({ one }) => typeof one?.state === 'string')
      .sort((a, b) => a.one.at - b.one.at);

  /**
   * Whoever is signed in already goes straight to where they were going, as they would by opening that page: the button of
   * the landing leads here every time. It gives nothing: the same cookie is looked at as anywhere else, and none is made.
   * Answers whether it did. With `again=1` it never does.
   */
  function straightIn(req, res, params) {
    if (params.get('again') === '1' || !sessionOf(req)) return false;
    goTo(res, nextOf(params.get('next')));
    return true;
  }

  /** Sends the browser to Upload-Post, and gives it what finishing needs. */
  async function begin(req, res, params) {
    const next = nextOf(params.get('next'));
    const known = clientFor();
    let begun;
    try {
      begun = await uploadPostOAuth.begin({ redirectUri: url + BACK, clientId: known });
    } catch (error) {
      say(`a sign-in could not begin: ${error instanceof UserError ? error.message : error.name}`);
      return problem(res, 503, 'Upload-Post does not answer', 'You sign in there, so OpenAdStudio has to wait for it. Try again in a minute.', { label: 'Try again', href: startOf(next, true) });
    }
    if (!known) own.write({ upload_post: { client_id: begun.clientId, redirect_uri: url + BACK } });
    const { url: there, ...one } = begun;
    // Each in a cookie of its own, so that two tabs can both finish.
    const old = halfway(req).slice(0, 1 - HALFWAY).map(({ key }) => over(key));
    return goTo(res, there, [...old, cookie(`${begunName}${randomBytes(4).toString('hex')}`, keys.seal({ ...one, next, at: now() }), KEPT_MS / 1000)]);
  }

  /**
   * A code that came to a browser that did not ask for it: with it whoever did ask would come in as this person, so it is
   * used up. Its state is over here from now on; and Upload-Post takes a code once, also from somebody who cannot prove that
   * they began, so it is brought there with a proof of nothing. `mayAsk()`: anybody can make a code up, so not for ever.
   */
  function useUp(state, code, mayAsk) {
    if (!/^[\w-]{32}$/.test(state) || !code) return;
    isOver(state);
    const client = clientFor();
    if (client && mayAsk()) uploadPostOAuth.begin({ redirectUri: url + BACK, clientId: client }).then((other) => uploadPostOAuth.exchange(other, code)).then(uploadPostOAuth.revoke).catch(() => {});
  }

  /** The browser is back from Upload-Post. `mayAsk`: as in `useUp`. */
  async function finish(req, res, params, { mayAsk = () => true } = {}) {
    const state = params.get('state') ?? '';
    const { key, one = null } = halfway(req).find((mine) => mine.one.state === state) ?? {};
    if (!one || ended.has(state) || now() - one.at > BEGUN_MS) {
      const strange = !one && !ended.has(state);
      if (strange) useUp(state, params.get('code'), mayAsk);
      // The page was loaded again after it had worked.
      if (sessionOf(req)) return goTo(res, '/');
      if (!strange) return problem(res, 400, 'This sign-in is over', 'It was used already, or it took longer than an hour. Start again: it is one click if you are still signed in to Upload-Post.');
      // A code that comes with a link somebody sent, or to another browser, is not used: it would sign one person in as another.
      return problem(res, 400, 'You started in another browser', 'You came back from Upload-Post in a browser that did not ask for it. Sign in here to go on in this one.', { label: 'Sign in here' });
    }
    isOver(state);
    const code = params.get('code');
    if (params.get('error') || !code) {
      const said = params.get('error') === 'access_denied' ? 'You did not let OpenAdStudio use your Upload-Post account, so nothing was connected.' : 'Upload-Post did not finish the sign-in. Try again.';
      return signInPage(res, { note: said, next: one.next, again: true, headers: { 'Set-Cookie': over(key) } });
    }

    let grant = null;
    try {
      grant = await uploadPostOAuth.exchange(one, code);
      const { email: said, plan, account_id = null } = await uploadPostWho(grant.access_token);
      const email = plainEmail(said);
      if (!allowed(email)) {
        await uploadPostOAuth.revoke(grant);
        return sendPage(res, 403, 'closed', { email: said }, { headers: { 'Set-Cookie': over(key) } });
      }
      const { id } = await inTurn(email, () => settle({ email, plan, grant, account_id, here: sessionOf(req) }));
      // Whoever is new goes straight on. The way back to what somebody had under another email is a link in Connections.
      return goTo(res, one.next, [open(id, req), over(key)]);
    } catch (error) {
      if (grant) await uploadPostOAuth.revoke(grant);
      say(`a sign-in was not finished: ${error instanceof Refused || error instanceof UserError ? error.message : `${error.name}${error.status ? `, Upload-Post answered HTTP ${error.status}` : ''}`}`);
      return problem(res, error instanceof Refused ? error.status : 503, 'You are not signed in yet', error instanceof Refused ? error.message : 'Upload-Post did not finish the sign-in. Try again in a minute.', { label: 'Try again', href: startOf(one.next, true) });
    }
  }

  /** Waits for the sign-in of the same person that came first. */
  async function inTurn(email, work) {
    const mine = (turns.get(email) ?? Promise.resolve()).catch(() => {}).then(work);
    turns.set(email, mine);
    try {
      return await mine;
    } finally {
      if (turns.get(email) === mine) turns.delete(email);
    }
  }

  const who = (id) => people.callPerson(id, 'GET', '/api/private/who', null, { secret: true, timeout: 60_000 });

  /**
   * The email of somebody at Upload-Post now, as the sign-in they left here says it, or null when that one is over. Throws
   * when nobody can say. Another one than the one on file is not believed because their process says it: Upload-Post is
   * asked from here, with the token it gives.
   */
  async function emailNow(id) {
    const { status, body } = await who(id);
    if (status !== 200) throw new Refused(body?.error && status !== 500 ? body.error : NOBODY_SAYS, 503);
    const email = body.email ? plainEmail(body.email) : null;
    if (!email || email === store.get(id)?.email) return email;
    return plainEmail((await uploadPostWho(body.access).catch(() => Promise.reject(new Refused(NOBODY_SAYS, 503)))).email);
  }

  /** Deletes somebody, or says that it is not done yet. */
  const gone = (id) =>
    erase(id).catch((error) => {
      say(`what is kept of ${id} could not be deleted: ${error.message}`);
      throw new Refused('What you had here is still being deleted. Try again in a few minutes.', 503);
    });

  /** Whether somebody has nothing here yet. */
  const isEmpty = async (id) => (await people.callPerson(id, 'GET', '/api/private/empty', null, { secret: true, timeout: 60_000 })).body?.empty === true;
  /** Ends the sign-in of one with nothing in it, and it. */
  async function letGoOf(id) {
    await people.callPerson(id, 'POST', '/api/private/leave', {}, { secret: true, timeout: 60_000 });
    await gone(id);
  }

  /**
   * The sign-in they left here is over, so nobody says whether whoever comes with their email is them. What was made here
   * is under that email and stays; what lets somebody in or pays ends first, on both sides: the browsers and the agents of
   * before would be in what this one brings, and this one in the fal and in the ads of others that were not given to them.
   */
  async function handOver(id) {
    store.change(id, (next) => allOut(next));
    const { status } = await people.callPerson(id, 'POST', '/api/private/leave', {}, { secret: true, timeout: 60_000 });
    if (status !== 200) throw new Refused('OpenAdStudio could not keep your sign-in. Try again in a minute.', 503);
    alone(id);
    if (!mayCome(store.get(id))) throw new Refused('Your sign-in had ended, and the invitation you came in with ended with it. Ask for another one.', 403);
  }

  /**
   * Whose a sign-in is: the person on file with that email, or somebody new; and their process keeps it. An email changes
   * hands, so the one on file is asked first whose it is now. `account_id`: the account at Upload-Post, when it says it.
   * `here`: the session of this browser, or null. Answers `{ id }`.
   */
  async function settle({ email, plan, grant, account_id, here }) {
    let account = store.byEmail(email);
    /**
     * Whether whoever comes with the email of an account is who it was of, when its sign-in is over: Upload-Post says the
     * same number, or, when it says none, this browser is still in as them, and had all of it a moment ago.
     */
    const isThem = ({ id, account_id: number }) => (account_id && number ? number === account_id : here?.person === id && store.bySession(here.hash)?.id === id);
    // They had asked for everything to be deleted, and that was cut: it ends before they are somebody here again.
    if (account?.deleting) {
      await gone(account.id);
      account = null;
    }
    if (account?.blocked) throw new Refused('OpenAdStudio is not open for this account.', 403);
    if (account) {
      const now_ = await emailNow(account.id);
      // They changed theirs, and this one is somebody else who has it now.
      if (now_ && now_ !== email) {
        store.change(account.id, (next) => changesHands(next, store.byEmail(now_) ? null : now_));
        account = null;
      } else if (!now_ && !isThem(account)) await handOver(account.id);
    }
    // Nobody has it, or nothing of theirs is under it, and this browser is somebody's: they are the same person when that
    // one's sign-in answers this email now. When nobody can say it they wait: they would come in to nothing of what they have.
    if (here && here.person !== account?.id && (!account || (await isEmpty(account.id))) && (await emailNow(here.person)) === email) {
      if (account) await letGoOf(account.id);
      account = store.change(here.person, (next) => changesHands(next, email, { but: here.hash }));
    }
    const made = account ? null : store.create({ email });
    const id = (account ?? made).id;
    const kept = await people.callPerson(id, 'PUT', '/api/private/grant', { email, plan, grant }, { secret: true, timeout: 60_000 });
    if (kept.status === 200) {
      if (account_id) store.change(id, (next) => (next.account_id = account_id));
      return { id };
    }
    if (made) {
      await people.stop(id);
      rmSync(people.folderOf(id), { recursive: true, force: true });
      store.remove(id);
    }
    throw new Refused(kept.status === 500 || !kept.body?.error ? 'OpenAdStudio could not keep your sign-in. Try again in a minute.' : kept.body.error, 503);
  }

  // ---------------------------------------------------------------- somebody with nothing here yet

  /**
   * The way back to what somebody had under another email, for who has nothing here: Connections links to it. `params`: `next`, where they were going; and when they send the form, `before`, the email they had,
   * and `token`, which only our own page in this same browser has.
   */
  async function first(req, res, params) {
    const next = nextOf(params.get('next'));
    const session = sessionOf(req);
    if (!session) return signInPage(res, { next });
    // A form says where it was sent from only when its page lets it, and what does not come from here is turned away.
    const show = (status, note = '') => sendPage(res, status, 'new', { email: session.email, note, next, action: withNext(NEW, next), token: session.token }, { headers: { 'Referrer-Policy': 'same-origin' } });
    if (req.method !== 'POST') return (await isEmpty(session.person)) ? show(200) : goTo(res, next);
    if (!tokenMatches(params.get('token'), session.token)) return show(403, 'This page is not good any more. Try again.');
    try {
      const id = await inTurn(session.email, () => takeBack(session, plainEmail(params.get('before')).trim()));
      return goTo(res, next, [open(id, req)]);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return show(error.status, error.message);
    }
  }

  /**
   * Gives somebody who is in what they had under the email they had before. That it is theirs is said by Upload-Post and by
   * nobody else: the sign-in left there answers the email they are in with now. The words are the same when there is no such
   * email here, when it is somebody else's and when nobody can say, and so is the time they take: whoever tries emails is not
   * told which ones are here. The one they are in goes, and only when there is nothing in it.
   */
  async function takeBack({ person, email }, before) {
    const old = store.byEmail(before);
    const late = new Promise((resolve) => setTimeout(resolve, look, null));
    const theirs = mayCome(old) && old.id !== person ? await Promise.race([emailNow(old.id).catch(() => null), late]) : null;
    // Two that nobody can say are not the same one: whoever is in without an email takes nothing.
    if (!email || theirs !== email) {
      await late;
      throw new Refused('Nothing of yours was found under that email. Write the one you had at Upload-Post when you used OpenAdStudio before. If it is the right one, try again in a minute.', 404);
    }
    if (!(await isEmpty(person))) throw new Refused(`There is something under ${email} already. To go back to the other one, delete this one first, under Connections, and sign in again.`, 409);
    await letGoOf(person);
    store.change(old.id, (next) => changesHands(next, email));
    say(`${old.id} came back with another email, and what had just been made for it is gone`);
    return old.id;
  }

  return {
    sessionOf,
    move,
    signInPage,
    problem,
    straightIn,
    begin,
    finish,
    first,
    /** The page to sign in, for whoever asked for something of a person without being anybody yet, and back to it after. */
    signInFirst: (req, res, address) => signInPage(res, { next: nextOf(`${address.pathname}${address.search}`), note: address.pathname.startsWith('/join/') ? 'You are invited to the ads of somebody. Sign in with the email they invited, and you will see them.' : address.pathname === '/oauth/authorize' ? 'Your agent wants to use OpenAdStudio. Sign in first, and then say yes or no to it.' : '' }),
    /** The same cookie for another 90 days, given with every page that is opened. */
    renewed: (req) => cookie(name, cookieOf(req, name), SESSION_MS / 1000),
    signOut(req) {
      const hash = keys.hash('session', cookieOf(req, name) ?? '');
      const account = store.bySession(hash);
      if (account) end(account.id, hash);
      return over(name);
    },
    /** The same in every browser of whoever is signed in here, and for every agent they connected, on their ads or on others'. */
    signOutEverywhere(req) {
      const session = sessionOf(req);
      if (session) store.change(session.person, (next) => allOut(next));
      return over(name);
    },
  };
}

/** Why somebody is not signed in, in words for them. */
class Refused extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}
