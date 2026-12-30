// The door for somebody's own agent: a small authorization server for `/mcp` of this same OpenAdStudio, and for nothing
// else. A token of Upload-Post is never taken here, and ours is never passed on.
//
// The program opens our page in the browser of whoever is signed in to the dashboard, they say yes, and a code goes back
// to that program with which it asks for its tokens (OAuth 2.1 with PKCE, as all of them do it). What holds it:
//
// - a code only ever goes to the person's own computer, or to an address of one of the agents people know, written down
//   in programs.mjs: a link made by a stranger sends nothing to them;
// - nobody can prove which program is asking, so the page says what it can and cannot do, and to say no to a link that
//   somebody sent. What pays or publishes is not among what it can do;
// - an agent that cannot sign in this way has a key that its person makes on the page, seen once and given to it by hand;
// - only hashes are kept of what lets an agent in, in the person's account (store.mjs);
// - each renewal gives a new refresh token. An older one brought back means two hold it, and that agent is put out.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { createMcp, escaped, readText, sendJson, sendPage } from './mcp-http.mjs';
import { PROGRAMS, claimOf, formGoesTo, nameSaid, placeOf, programOf } from './programs.mjs';
import { isOpen } from './store.mjs';

const MINUTE = 60_000;
const CODE_MS = 5 * MINUTE;
const ACCESS_MS = 60 * MINUTE;
const REFRESH_MS = 90 * 24 * 60 * MINUTE;
/** How long the refresh token before goes on giving the same new pair: two windows of one agent renew at the same moment. */
const GRACE_MS = MINUTE;
/** "Last seen" is written no more often than this. */
const SEEN_MS = 5 * MINUTE;
/** The most agents of one person. The ones longest unused go first. */
const AGENTS = 20;
/** The most a request of the sign-in may be. */
const MOST = 64 * 1024;
const SCOPE = 'openadstudio offline_access';

const CODE = /^oac_[A-Za-z0-9_-]{43}$/;
const ACCESS = /^oa_[A-Za-z0-9_-]{43}$/;
const REFRESH = /^oar_[A-Za-z0-9_-]{43}$/;
/** A key somebody made on the page for an agent that cannot sign in. */
const KEY = /^oak_[A-Za-z0-9_-]{43}$/;
/** What the person may call the agent of a key: it is on their page and beside what it did, and nothing else is made of it. */
const nameOfKey = (value) => (typeof value === 'string' ? value.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) : '');
const AGENT_PATH = /^\/oauth\/agents\/([0-9a-f]{12})$/;

/** Whether two secrets are the same one, in the same time whatever they are. One that is missing is like no other. */
const same = (one, other) => typeof one === 'string' && typeof other === 'string' && other !== '' && timingSafeEqual(...[one, other].map((text) => createHash('sha256').update(text).digest()));

/** The program that brings the code is the one that asked for it (PKCE, S256). */
const proves = (verifier, challenge) => /^[A-Za-z0-9._~-]{43,128}$/.test(verifier ?? '') && same(createHash('sha256').update(verifier).digest('base64url'), challenge);

/** The fields of a form or of an address, or null when one comes twice: which of the two was meant is anybody's guess. */
function fieldsOf(params) {
  const fields = {};
  for (const [name, value] of params) {
    if (Object.hasOwn(fields, name)) return null;
    fields[name] = value;
  }
  return fields;
}

const later = (ms) => new Date(Date.now() + ms).toISOString();
const isOver = (at) => !(Date.parse(at) > Date.now());
/** When it was last heard of, or was given its key. */
const heardAt = (agent) => Date.parse(agent.last_at ?? agent.since);
/** Whether an agent may still come in: by its sign-in, or by a key that was used in the last ninety days. */
const isGood = (agent) => (agent.key ? Date.now() - heardAt(agent) < REFRESH_MS : !isOver(agent.refresh_ends));

export function createDoor({ url, store, keys, sessionOf, on = (account) => ({ person: account.id, email: account.email, guest: null }), signInFirst, callPerson, tellNow = async () => {}, log = () => {}, renews = () => null, changes = () => null, waitMs, workshop = null }) {
  const { origin } = new URL(url);
  const resource = `${url}/mcp`;
  const hashOf = (token) => keys.hash('agent', token);

  // ---------------------------------------------------------------- the agents on file

  /** The agent that fits, of anybody who may come in: `{ person, agent }` or null. */
  function find(fits) {
    for (const account of store.all()) {
      const agent = isOpen(account) ? account.agents.find(fits) : null;
      if (agent) return { person: account.id, agent };
    }
    return null;
  }

  const change = (person, id, patch) =>
    store.change(person, (account) => {
      account.agents = account.agents.map((agent) => (agent.id === id ? { ...agent, ...patch } : agent));
    });
  const drop = (person, id) =>
    store.change(person, (account) => {
      account.agents = account.agents.filter((agent) => agent.id !== id);
    });

  /** One more agent of a person. Past the most there may be, the one longest unused goes. */
  const add = (person, agent) =>
    store.change(person, (account) => {
      const others = account.agents.filter(isGood).sort((one, other) => heardAt(other) - heardAt(one));
      account.agents = [...others.slice(0, AGENTS - 1), agent];
    });

  /** Puts an agent out because what let it in is in two hands: whoever it really is of signs in again. */
  function putOut({ person, agent }, why) {
    drop(person, agent.id);
    console.warn(`door: ${why}, so agent ${agent.id} of ${person} was put out.`);
  }

  /** Whose agent a token of `/mcp` is, good now: `{ person, agent }` or null. */
  function agentOf(token) {
    if (!ACCESS.test(token) && !KEY.test(token)) return null;
    const hash = hashOf(token);
    const found = find((agent) => (KEY.test(token) ? agent.key === hash : agent.access === hash || agent.access_before === hash));
    if (!found) return null;
    const { person, agent } = found;
    if (agent.key && !isGood(agent)) {
      drop(person, agent.id);
      return null;
    }
    const newest = agent.access === hash;
    if (!agent.key && isOver(newest ? agent.access_ends : agent.access_before_ends)) return null;
    // That the new pair got there is written at once: from then on the refresh token before is over.
    if ((newest && agent.unused) || !agent.last_at || Date.now() - Date.parse(agent.last_at) > SEEN_MS) {
      try {
        change(person, agent.id, { last_at: later(0), ...(newest ? { unused: false } : {}) });
      } catch (error) {
        console.error(`door: when agent ${agent.id} was last seen could not be written: ${error.code ?? error.name}`);
      }
    }
    return found;
  }

  /** A program whose id said nothing of it says its name when it begins: one of the known ones takes the place of "Your agent". */
  function itsName({ agent }, said) {
    const name = agent.client === 'other' && agent.name === PROGRAMS.other.name ? nameSaid(said) : null;
    const found = name && find((item) => item.id === agent.id);
    if (found) change(found.person, agent.id, { name });
  }

  /** On whose ads an agent works, and as who: `{ person, agent, guest }`. One of a guest who was taken out is nobody's. */
  function workerOf(found) {
    // On their own ads too: a server with a list may let somebody in to the ads of another alone.
    const there = found && on(store.get(found.person), found.agent.at ?? null);
    return there && { person: there.person, agent: found.agent, guest: there.guest };
  }
  /** The same as things are now, for one whose token was good when it asked: that may run out in the middle of a call. */
  const nowOf = ({ agent: { id } }) => workerOf(find((agent) => agent.id === id));

  // ---------------------------------------------------------------- the tokens

  const secret = (bytes) => bytes.toString('base64url');
  const newAccess = (bytes) => `oa_${secret(bytes)}`;
  const seal = (said) => Buffer.from(hashOf(`seal of ${said.toString('hex')}`), 'hex').subarray(0, 16);

  /**
   * A refresh token, 32 bytes: the agent's id, ten that make it this one, and our seal over both. So one that comes back
   * long after its time says by itself which agent it was taken from, and nobody can put an agent out with one we never gave.
   */
  function newRefresh(id, bytes) {
    const said = Buffer.concat([Buffer.from(id, 'hex'), bytes.subarray(0, 10)]);
    return `oar_${secret(Buffer.concat([said, seal(said)]))}`;
  }

  /** The id of the agent a refresh token was given to, or null when it is none of ours. */
  function givenTo(refresh) {
    const bytes = REFRESH.test(refresh ?? '') ? Buffer.from(refresh.slice(4), 'base64url') : null;
    return bytes && timingSafeEqual(bytes.subarray(16), seal(bytes.subarray(0, 16))) ? bytes.toString('hex', 0, 6) : null;
  }

  /**
   * The pair that takes the place of a refresh token. It is worked out from that token with the server's key, so whoever
   * asks twice gets the same one, also after a restart, and nothing that opens a door is kept to give it again.
   */
  function pairAfter(id, refresh) {
    const from = (what) => Buffer.from(hashOf(`${what} after ${refresh}`), 'hex');
    return { access: newAccess(from('access')), refresh: newRefresh(id, from('refresh')) };
  }

  const granted = ({ access, refresh }, ends) => ({ access_token: access, token_type: 'Bearer', expires_in: Math.max(1, Math.round((Date.parse(ends) - Date.now()) / 1000)), refresh_token: refresh, scope: SCOPE });
  const refused = (error, words) => ({ error, error_description: words });
  const DEAD = refused('invalid_grant', 'This sign-in is over. Sign in to OpenAdStudio again.');

  /** The codes given and not yet over, by their hash. In memory: one lost to a restart is asked for again. */
  const codes = new Map();

  /** `session`: the browser that said yes, by its hash. */
  function newCode({ person, hash: session }, at, { client, client_id, redirect_uri, code_challenge }) {
    for (const [hash, code] of codes) if (code.ends <= Date.now() || codes.size > 5000) codes.delete(hash);
    const code = `oac_${secret(randomBytes(32))}`;
    codes.set(hashOf(code), { person, session, at, client, client_id, redirect_uri, code_challenge, ends: Date.now() + CODE_MS, used: false, agent: null });
    return code;
  }

  function fromCode({ code, client_id, redirect_uri, code_verifier }) {
    const given = CODE.test(code ?? '') ? codes.get(hashOf(code)) : null;
    if (!given || given.ends <= Date.now()) return DEAD;
    if (given.used) {
      // Two have this code. What the first one got with it goes too.
      const agent = store.get(given.person)?.agents.find((item) => item.id === given.agent);
      if (agent) putOut({ person: given.person, agent }, 'its code came twice');
      return DEAD;
    }
    // One try, right or wrong.
    given.used = true;
    if (client_id !== given.client_id || redirect_uri !== given.redirect_uri || !proves(code_verifier, given.code_challenge)) return DEAD;
    // Whoever signed out meanwhile, there or everywhere, lets nobody in any more.
    if (store.bySession(given.session)?.id !== given.person) return DEAD;
    if (!isOpen(store.get(given.person)) || !on(store.get(given.person), given.at ?? null)) return DEAD;
    const id = randomBytes(6).toString('hex');
    const pair = { access: newAccess(randomBytes(32)), refresh: newRefresh(id, randomBytes(10)) };
    const agent = {
      id,
      client: given.client.kind,
      name: given.client.name,
      // What the id of the program says it is: its renewals come with an id that says the same.
      claim: claimOf(client_id),
      ...(given.at ? { at: given.at } : {}),
      access: hashOf(pair.access),
      access_ends: later(ACCESS_MS),
      access_before: null,
      access_before_ends: null,
      refresh: hashOf(pair.refresh),
      refresh_ends: later(REFRESH_MS),
      before: null,
      before_ends: null,
      unused: true,
      since: later(0),
      last_at: later(0),
    };
    add(given.person, agent);
    given.agent = agent.id;
    return granted(pair, agent.access_ends);
  }

  function fromRefresh({ refresh_token: refresh, client_id }) {
    const id = givenTo(refresh);
    const found = id ? find((agent) => agent.id === id) : null;
    // The id of a program proves nothing, but a token is of the one it was given to.
    if (!found || (client_id && claimOf(client_id) !== (found.agent.claim ?? found.agent.client))) return DEAD;
    const { person, agent } = found;
    // Whoever is let in no more renews nothing: their program would come back with it for ever.
    if (!on(store.get(person), agent.at ?? null)) return DEAD;
    const hash = hashOf(refresh);
    // The one before gives the same pair again: for a moment, because two windows renew at once; and for as long as nobody
    // has used that pair, because then the answer that carried it was lost on its way.
    const again = agent.before === hash && (agent.unused || !isOver(agent.before_ends));
    if (agent.refresh !== hash && !again) {
      putOut(found, 'an old refresh token came back');
      return DEAD;
    }
    if (isOver(agent.refresh_ends)) {
      drop(person, id);
      return DEAD;
    }
    const pair = pairAfter(id, refresh);
    if (again && !agent.unused) return granted(pair, agent.access_ends);
    const access_ends = later(ACCESS_MS);
    // The access token before stays good until its own end: another window of the same agent may be using it.
    const next = again ? {} : { access_before: agent.access, access_before_ends: agent.access_ends, access: hashOf(pair.access), before: hash, before_ends: later(GRACE_MS), refresh: hashOf(pair.refresh), unused: true };
    change(person, id, { ...next, access_ends, refresh_ends: later(REFRESH_MS) });
    return granted(pair, access_ends);
  }

  // ---------------------------------------------------------------- what both programs read first

  const isOurs = (wanted) => wanted.replace(/\/$/, '') === resource;
  const OTHER_PLACE = refused('invalid_target', `Only ${resource} is signed in to here.`);

  const RESOURCE = { resource, authorization_servers: [url], scopes_supported: ['openadstudio'], bearer_methods_supported: ['header'], resource_name: 'OpenAdStudio' };
  const SERVER = {
    issuer: url,
    authorization_endpoint: `${url}/oauth/authorize`,
    token_endpoint: `${url}/oauth/token`,
    registration_endpoint: `${url}/oauth/register`,
    revocation_endpoint: `${url}/oauth/revoke`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['openadstudio', 'offline_access'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };

  /**
   * A program without a document of its own is given an id, and nothing is kept of it. Some bring several addresses at once,
   * and may bring one more some day: the ones it may be gone back to are the ones it gets, and it is looked at again when
   * a code goes to one of them.
   */
  async function register(req, res) {
    let asked = null;
    try {
      asked = JSON.parse(await readText(req, MOST));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    if (!asked || typeof asked !== 'object' || Array.isArray(asked)) return sendJson(res, 400, refused('invalid_client_metadata', 'Send what the program is as JSON.'));
    const back = Array.isArray(asked.redirect_uris) && asked.redirect_uris.length <= 20 ? asked.redirect_uris.filter(placeOf) : [];
    if (!back.length) return sendJson(res, 400, refused('invalid_redirect_uri', `OpenAdStudio only goes back to a program on the same computer (http://localhost or http://127.0.0.1) and to the agents it knows. Any other one comes in with a key, made at ${url}/#connections.`));
    return sendJson(res, 201, {
      client_id: `openadstudio-${secret(randomBytes(16))}`,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      ...(typeof asked.client_name === 'string' ? { client_name: asked.client_name.slice(0, 200) } : {}),
      redirect_uris: back,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: SCOPE,
    });
  }

  // ---------------------------------------------------------------- the page that asks

  const ASKED = ['response_type', 'client_id', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method', 'resource', 'scope'];

  /**
   * What a program asks for, from its address or from our own form. Null when it is not known who asks or where to go
   * back to: then nothing is sent anywhere. `error`: what to go back with, before anybody is asked.
   */
  function askedIn(params) {
    const fields = fieldsOf(params);
    const client = fields && programOf(fields);
    if (!client) return null;
    const asked = { client, ...Object.fromEntries(ASKED.map((name) => [name, fields[name] ?? ''])) };
    if (asked.response_type !== 'code') asked.error = refused('unsupported_response_type', 'Only response_type=code.');
    else if (asked.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(asked.code_challenge)) asked.error = refused('invalid_request', 'A code_challenge is needed, made with S256.');
    else if (asked.resource && !isOurs(asked.resource)) asked.error = OTHER_PLACE;
    return asked;
  }

  /** Goes back to the program, with who says it (RFC 9207): one that talks to two servers cannot be made to mix them up. */
  function goBack(res, { redirect_uri, state }, said) {
    // Codex shows our words to the person, and reads a "+" in them as a plus.
    const answer = String(new URLSearchParams({ ...said, ...(state ? { state } : {}), iss: url })).replaceAll('+', '%20');
    res.writeHead(303, { Location: `${redirect_uri}?${answer}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Content-Length': 0 });
    res.end();
  }

  const strangePage = (res) =>
    sendPage(res, 400, {
      title: 'nothing was connected',
      body: `      <h1>OpenAdStudio cannot connect this.</h1>
      <p class="door-line">It does not know the program that asked, or where it wants to be answered. Nothing was connected. If you were connecting your agent, start again from it, or give it a key: under Connections, “Another one”.</p>`,
    });
  const oldPage = (res) =>
    sendPage(res, 403, {
      title: 'nothing was connected',
      body: `      <h1>This page is not good any more.</h1>
      <p class="door-line">You signed in again after it was opened. Nothing was connected. Start again from your agent.</p>`,
    });

  function consentPage(res, asked, { email, token, guest = null }) {
    const known = asked.client.kind !== 'other';
    const { name, here } = asked.client;
    const place = new URL(asked.redirect_uri);
    const hidden = [...ASKED.map((field) => [field, asked[field]]), ['token', token]].map(([field, value]) => `<input type="hidden" name="${field}" value="${escaped(value)}" />`).join('');
    return sendPage(res, 200, {
      title: 'connect your agent',
      // The browser holds a form to where it leads, also to where our answer sends it on.
      formTo: formGoesTo(asked.redirect_uri),
      body: `      <h1>${known ? `Connect ${name}?` : 'Connect this program?'}</h1>
      <p class="door-line">${known ? `${name}${here ? ', on this computer,' : ''}` : 'A program on this computer'} wants to work on the ads of <strong>${escaped(email)}</strong>.${known ? '' : ' OpenAdStudio does not know which one it is.'}</p>
      <h2>It can</h2>
      <p>${guest?.role === 'see' ? 'Read these ads and their numbers.' : guest ? 'Read these ads and their numbers, write scenes, bring the finished videos, turn ads off, and ask for a yes.' : 'Read your ads and their numbers, write scenes, bring the finished videos, turn ads off, and ask you for a yes.'}</p>
      <h2>It cannot</h2>
      <p>${guest ? 'Pay, publish or turn an ad on by itself. That is a click on the dashboard, or a budget given there, of whoever may say yes.' : 'Pay, publish or turn an ad on without you. That is a click of yours here, or a budget that you give it here.'}</p>
      <form class="door-next" method="post" action="/oauth/authorize">
        ${hidden}
        <p>Connect it only if you have just asked for this yourself${known ? ` in ${name}` : ''}. If somebody sent you here, or asks you for the address you end up at, say no.</p>
        <div class="choice"><button class="btn primary" name="answer" value="yes">Connect</button><button class="btn no" name="answer" value="no">No</button></div>
        <p>It answers ${/^https?:$/.test(place.protocol) ? `at ${escaped(place.host)}` : `in ${name}`}. You can disconnect it whenever you want, under Connections.</p>
      </form>`,
    });
  }

  async function authorize(req, res, at) {
    const answering = req.method === 'POST';
    const params = answering ? new URLSearchParams(await readText(req, MOST)) : at.searchParams;
    const asked = askedIn(params);
    if (!asked) return strangePage(res);
    const session = sessionOf(req);
    // Signed out while the page was open: the same question again, after signing in.
    if (!session && answering) {
      res.writeHead(303, { Location: `/oauth/authorize?${new URLSearchParams(ASKED.filter((field) => asked[field]).map((field) => [field, asked[field]]))}`, 'Cache-Control': 'no-store', 'Content-Length': 0 });
      return res.end();
    }
    if (asked.error) return goBack(res, asked, asked.error);
    if (!session) return signInFirst(req, res, at);
    log(req, session.person);
    if (!session.on) return signInFirst(req, res, at);
    if (!answering) return consentPage(res, asked, { email: session.on.email, token: session.token, guest: session.on.guest });
    // Only our own page, open in that same browser, can say it.
    if (req.headers.origin !== origin || !same(params.get('token'), session.token)) return oldPage(res);
    if (params.get('answer') !== 'yes') return goBack(res, asked, refused('access_denied', 'You said no, so nothing was connected.'));
    return goBack(res, asked, { code: newCode(session, session.on.guest ? session.on.person : null, asked) });
  }

  // ---------------------------------------------------------------- what the programs call by themselves

  /** The fields of a form that a program sends, or null when it is not one. */
  async function formOf(req) {
    if (!/^application\/x-www-form-urlencoded\s*(;|$)/i.test(req.headers['content-type'] ?? '')) return null;
    return fieldsOf(new URLSearchParams(await readText(req, MOST)));
  }
  const NOT_A_FORM = refused('invalid_request', 'Send it as a form, each field once.');

  const GRANTS = { authorization_code: fromCode, refresh_token: fromRefresh };
  async function token(req, res) {
    const fields = await formOf(req);
    const grant = Object.hasOwn(GRANTS, fields?.grant_type ?? '') ? GRANTS[fields.grant_type] : null;
    // Counted by whose it is, before anything is written.
    const agent = grant === fromRefresh ? givenTo(fields.refresh_token) : null;
    const wait = agent ? renews(agent) : null;
    if (wait) return sendJson(res, 429, refused('temporarily_unavailable', `That is too many renewals. Try again in ${wait} seconds.`), { 'Retry-After': wait });
    const said = !fields ? NOT_A_FORM : !grant ? refused('unsupported_grant_type', 'Only authorization_code and refresh_token.') : fields.resource && !isOurs(fields.resource) ? OTHER_PLACE : grant(fields);
    return sendJson(res, said.error ? 400 : 200, said);
  }

  /** The program signs itself out: with any of its tokens, or its key, all of it ends. One that is nobody's is no mistake (RFC 7009). */
  async function revoke(req, res) {
    const fields = await formOf(req);
    if (!fields?.token) return sendJson(res, 400, NOT_A_FORM);
    const id = givenTo(fields.token);
    const hash = hashOf(fields.token);
    const found = find((agent) => agent.id === id || [agent.access, agent.access_before, agent.key].includes(hash));
    if (found) drop(found.person, found.agent.id);
    return sendJson(res, 200, {});
  }

  /** The session of our own page, open in that browser, or null once it was answered that it is none. */
  function ofThePage(req, res) {
    const session = sessionOf(req);
    if (!session) return sendJson(res, 401, { error: 'Sign in first.', signed_out: true }), null;
    log(req, session.person);
    if (req.headers.origin === origin && same(req.headers['x-openads-token'], session.token)) return session;
    return sendJson(res, 403, { error: 'This page is not good any more. Reload it.' }), null;
  }
  /** Whether that person has changed too much of late, and was told so: each change is written to the disk while everybody waits. */
  function tooMany(res, person) {
    const wait = changes(person);
    if (wait) sendJson(res, 429, { error: `That is too many changes. Try again in ${wait} seconds.` }, { 'Retry-After': wait });
    return Boolean(wait);
  }
  /** The agents of the page: the ones that work on the ads that are open in it. */
  function agentsAt(session, account) {
    const at = session.on?.person ?? session.person;
    return (account?.agents ?? []).filter((agent) => (agent.at ?? session.person) === at).map(({ id, name, since, last_at: last }) => ({ id, name, since, last }));
  }

  /** The person puts one of their agents out, from the page, and what it was doing ends with it: their process knows when this answers. */
  async function disconnect(req, res, id) {
    const session = ofThePage(req, res);
    if (!session || tooMany(res, session.person)) return undefined;
    const { at: there = session.person } = store.get(session.person)?.agents.find((agent) => agent.id === id) ?? {};
    const account = drop(session.person, id);
    await tellNow(there);
    return sendJson(res, 200, { agents: agentsAt(session, account) });
  }

  /**
   * A key for an agent that cannot sign in: made on the page by its person, shown to them this once, and known here by its
   * hash alone. It opens what a sign-in opens, `/mcp` and nothing else, and it is over once nobody uses it for ninety days.
   */
  async function newKey(req, res) {
    if (!ofThePage(req, res)) return undefined;
    let asked = null;
    try {
      asked = JSON.parse(await readText(req, MOST));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    // Looked at again: what they send takes its time to get here, and they may have signed out since.
    const session = ofThePage(req, res);
    if (!session) return undefined;
    if (!session.on) return sendJson(res, 409, { error: 'Choose whose ads it works on first.' });
    const name = nameOfKey(asked?.name);
    if (!name) return sendJson(res, 400, { error: 'Say which agent it is for.' });
    if (tooMany(res, session.person)) return undefined;
    const key = `oak_${secret(randomBytes(32))}`;
    const agent = { id: randomBytes(6).toString('hex'), client: 'key', name, ...(session.on.guest ? { at: session.on.person } : {}), key: hashOf(key), since: later(0), last_at: null };
    return sendJson(res, 200, { key, id: agent.id, agents: agentsAt(session, add(session.person, agent)) });
  }

  // ---------------------------------------------------------------- the routes

  const mcp = createMcp({ url, agentOf: (token) => workerOf(agentOf(token)), nowOf, named: itsName, callPerson, log, waitMs, workshop });
  const document = (body) => (_req, res) => sendJson(res, 200, body);
  const ROUTES = {
    '/mcp': { any: mcp.handle },
    '/.well-known/oauth-protected-resource': { GET: document(RESOURCE) },
    '/.well-known/oauth-protected-resource/mcp': { GET: document(RESOURCE) },
    '/.well-known/oauth-authorization-server': { GET: document(SERVER) },
    '/oauth/register': { POST: register },
    '/oauth/authorize': { GET: authorize, POST: authorize },
    '/oauth/token': { POST: token },
    '/oauth/revoke': { POST: revoke },
    '/oauth/agents': { POST: newKey },
  };

  return {
    // The programs try more documents than there are: each one that is not there is said to be so, and not "sign in first".
    handles: (pathname) => Object.hasOwn(ROUTES, pathname) || AGENT_PATH.test(pathname) || pathname.startsWith('/.well-known/'),

    async handle(req, res, at) {
      const id = AGENT_PATH.exec(at.pathname)?.[1];
      const route = id ? { DELETE: () => disconnect(req, res, id) } : Object.hasOwn(ROUTES, at.pathname) ? ROUTES[at.pathname] : null;
      if (!route) return sendJson(res, 404, { error: 'Not found.' });
      const answer = route.any ?? (Object.hasOwn(route, req.method) ? route[req.method] : null);
      if (!answer) return sendJson(res, 405, { error: 'Not that way.' }, { Allow: Object.keys(route).join(', ') });
      try {
        return await answer(req, res, at);
      } catch (error) {
        if (error.status === 413) return sendJson(res, 413, refused('invalid_request', 'That is too much.'));
        // Cut off on its way here, or something of ours: whoever asked tries again, and keeps what it has.
        console.error(`door: ${req.method} ${id ? '/oauth/agents' : at.pathname}: ${error.code ?? error.name}`);
        return sendJson(res, 503, refused('temporarily_unavailable', 'OpenAdStudio could not do it now. Try again in a moment.'));
      }
    },
  };
}
