import { createHash, randomBytes } from 'node:crypto';

import { FAL_MCP, UPLOAD_POST_MCP, cloud, deleteSecret, getSecret, setSecret } from './config.mjs';
import { UserError } from './workspace.mjs';

/**
 * "Connect with Upload-Post" and "Connect with fal": the standard sign-in of an
 * MCP server (OAuth authorization code with PKCE, public client, dynamic
 * registration), the one desktop and command-line MCP clients use. The user
 * approves in their browser and comes back to this dashboard on loopback; no
 * key is ever copied or pasted.
 *
 * What is stored is a pair of tokens that only that MCP server accepts. The
 * access token is short-lived and is renewed with the refresh token, which may
 * rotate on every use.
 *
 * In the web version (docs/web.md) the browser comes back to the public address
 * instead. Signing in with Upload-Post is how a person comes in there, so the
 * gateway does that one itself, with `begin`, `exchange` and `revoke`, which
 * keep nothing, and hands over what it got (`keep`).
 */

const TIMEOUT_MS = 20_000;
const PENDING_TTL_MS = 10 * 60_000;
/** The same in the web version: somebody new to fal makes an account there, and adds credit, before they come back. */
const PENDING_WEB_MS = 60 * 60_000;
/** The longest a renewal waits before it is asked again, whatever the service says. */
const AGAIN_MS = 5000;
/** What a service answers when the sign-in itself is over (RFC 6749): whatever else it says is about that one asking. */
const OVER = new Set(['invalid_grant', 'invalid_client', 'unauthorized_client']);
const CLIENT_NAME = 'OpenAdStudio';

const b64url = (buffer) => buffer.toString('base64url');
export const pkceChallenge = (verifier) => b64url(createHash('sha256').update(verifier).digest());

const trimSlash = (value) => String(value ?? '').replace(/\/+$/, '');

/** Addresses come from the server's own metadata, so they must be https (plain http only on loopback, for development). */
function endpoint(value, what, label) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new UserError(`${label} sent an unusable ${what}.`);
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) throw new UserError(`${label} sent an unusable ${what}.`);
  return url.href;
}

async function getJson(url, fetchImpl) {
  const response = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/**
 * Who signs users in for this MCP resource, and where. RFC 9728 names the
 * authorization server (the document may live under the resource's own path:
 * one host can serve several resources with different servers); RFC 8414 lists
 * its endpoints. `known`: OpenAdStudio has a client there already, so nothing has to be registered.
 */
export async function discover(resource, label, { fetchImpl = fetch, known = false } = {}) {
  const { origin, pathname } = new URL(resource);
  const path = trimSlash(pathname);
  let issuer = origin;
  let scopes = null;
  for (const address of new Set([`${origin}/.well-known/oauth-protected-resource${path}`, `${origin}/.well-known/oauth-protected-resource`])) {
    try {
      const doc = await getJson(address, fetchImpl);
      if (typeof doc?.authorization_servers?.[0] !== 'string') continue;
      if (doc.resource && trimSlash(doc.resource) !== trimSlash(resource)) continue; // describes another resource of this host
      issuer = trimSlash(doc.authorization_servers[0]);
      if (Array.isArray(doc.scopes_supported)) scopes = doc.scopes_supported;
      break;
    } catch {
      // Older servers publish only the authorization-server document: fall back to the resource's origin.
    }
  }

  const base = new URL(endpoint(issuer, 'address', label));
  const issuerPath = trimSlash(base.pathname);
  let meta = null;
  for (const address of [`${base.origin}/.well-known/oauth-authorization-server${issuerPath}`, `${base.origin}${issuerPath}/.well-known/openid-configuration`]) {
    try {
      meta = await getJson(address, fetchImpl);
      break;
    } catch {
      // try the next well-known address
    }
  }
  if (!meta) throw new UserError(`Could not reach ${label} to start the sign-in. Check your connection and try again.`);
  if (meta.issuer && trimSlash(meta.issuer) !== issuer) throw new UserError(`${label} sent an unusable address.`);
  if (!(meta.code_challenge_methods_supported ?? []).includes('S256')) throw new UserError(`This ${label} server does not support the sign-in OpenAdStudio uses.`);
  if (!meta.registration_endpoint && !known) throw new UserError(`${label} does not let apps like OpenAdStudio sign in yet. Use an API key instead.`);

  return {
    authorization: endpoint(meta.authorization_endpoint, 'sign-in address', label),
    token: endpoint(meta.token_endpoint, 'token address', label),
    registration: meta.registration_endpoint ? endpoint(meta.registration_endpoint, 'registration address', label) : null,
    // Whether it takes an address where an app says who it is in place of a registration.
    documents: meta.client_id_metadata_document_supported === true,
    revocation: meta.revocation_endpoint ? endpoint(meta.revocation_endpoint, 'revocation address', label) : null,
    // What the resource asks for; else everything its authorization server offers.
    scope: (scopes ?? meta.scopes_supported ?? []).filter((scope) => typeof scope === 'string' && /^[\x21\x23-\x5b\x5d-\x7e]+$/.test(scope)).join(' '),
  };
}

async function tokenRequest(tokenEndpoint, params, fetchImpl) {
  const response = await fetchImpl(tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    // the status decides
  }
  return { status: response.status, body, retry_after: Number(response.headers?.get?.('retry-after')) || null };
}

/** A sign-in made elsewhere and handed over whole, in the shape it is kept in, or a refusal. */
function cleanGrant(raw, label) {
  const text = (value) => (typeof value === 'string' && value && value.length <= 8192 ? value : null);
  const grant = { access_token: text(raw?.access_token), refresh_token: text(raw?.refresh_token), expires_at: Number(raw?.expires_at), issued_at: Number(raw?.issued_at) || Date.now(), client_id: text(raw?.client_id) };
  if (!grant.access_token || !grant.refresh_token || !grant.client_id || !Number.isFinite(grant.expires_at)) throw new UserError(`That is not a sign-in with ${label}.`);
  return { ...grant, token: endpoint(raw.token, 'token address', label), revocation: raw.revocation ? endpoint(raw.revocation, 'revocation address', label) : null };
}

/**
 * One sign-in per service. `resource` is the MCP address the tokens are for,
 * `secret` the name they are stored under, `authorizeExtras` any parameter
 * that service's consent screen wants beyond the standard ones.
 */
function createOAuth({ id, label, resource, secret, authorizeExtras = {} }) {
  const callbackPath = `/oauth/${id}/callback`;
  /** Sign-ins that were started and not finished yet: state -> what the callback needs. */
  let pending = new Map();
  let refreshing = null;

  /**
   * In the web version they are written down too, sealed as any secret: the person may be at the service's own page while
   * this process is started again, and comes back to the new one.
   */
  const begunSecret = `${secret}_begun`;
  function readBegun() {
    if (!cloud()) return;
    try {
      pending = new Map(JSON.parse(getSecret(begunSecret)?.value ?? '[]'));
    } catch {
      pending = new Map();
    }
  }
  function keepBegun() {
    if (!cloud()) return;
    if (pending.size) setSecret(begunSecret, JSON.stringify([...pending]));
    else deleteSecret(begunSecret);
  }

  function prune() {
    const cutoff = Date.now() - (cloud() ? PENDING_WEB_MS : PENDING_TTL_MS);
    for (const [state, entry] of pending) if (entry.createdAt < cutoff) pending.delete(state);
    while (pending.size > 20) pending.delete(pending.keys().next().value);
  }

  function stored() {
    const raw = getSecret(secret)?.value;
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      return typeof parsed?.refresh_token === 'string' ? parsed : null;
    } catch {
      return null;
    }
  }

  /** The tokens of an answer in the shape they are kept in. `previous` is the pending sign-in or the stored connection it belongs to. */
  function grantOf(tokens, previous, now = Date.now()) {
    // A server that does not rotate refresh tokens leaves the old one in force.
    const refreshToken = typeof tokens?.refresh_token === 'string' ? tokens.refresh_token : previous.refresh_token;
    if (typeof tokens?.access_token !== 'string' || typeof refreshToken !== 'string') throw new Error('incomplete token answer');
    const seconds = Number.isFinite(tokens.expires_in) && tokens.expires_in > 0 ? tokens.expires_in : 300;
    return {
      access_token: tokens.access_token,
      refresh_token: refreshToken,
      expires_at: now + seconds * 1000,
      // When it was given: how long a token of this service lasts, so the page renews it near its end, not on every look.
      issued_at: now,
      client_id: previous.clientId ?? previous.client_id,
      token: previous.token,
      revocation: previous.revocation ?? null,
    };
  }

  function store(tokens, previous, now = Date.now()) {
    const saved = grantOf(tokens, previous, now);
    setSecret(secret, JSON.stringify(saved));
    return saved;
  }

  /** Asks the service for a client that comes back to `redirectUri`: its id. */
  async function register(meta, redirectUri, fetchImpl) {
    try {
      const response = await fetchImpl(meta.registration, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          client_name: CLIENT_NAME,
          redirect_uris: [redirectUri],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const client = await response.json();
      if (!response.ok || typeof client?.client_id !== 'string') throw new Error('registration refused');
      return client.client_id;
    } catch {
      throw new UserError(`${label} did not accept the sign-in request. Try again${cloud() ? ' in a minute' : ', or use an API key instead'}.`);
    }
  }

  /**
   * The address to send a browser to, with what finishing the sign-in needs, kept nowhere: `{ url, state, verifier,
   * clientId, redirectUri, token, revocation }`. With no `clientId`, OpenAdStudio says who it is with its own document where the
   * service takes one, and is registered where it does not.
   */
  async function begin({ redirectUri, clientId = null, fetchImpl = fetch }) {
    const web = cloud()?.url.startsWith('https://') ? cloud().url : null;
    const meta = await discover(resource, label, { fetchImpl, known: Boolean(clientId || web) });
    const client = clientId ?? (web && meta.documents ? `${web}/oauth/client.json` : await register(meta, redirectUri, fetchImpl));
    const state = b64url(randomBytes(24));
    const verifier = b64url(randomBytes(32));

    const url = new URL(meta.authorization);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', client);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', pkceChallenge(verifier));
    url.searchParams.set('code_challenge_method', 'S256');
    if (meta.scope) url.searchParams.set('scope', meta.scope);
    url.searchParams.set('resource', resource);
    for (const [name, value] of Object.entries(authorizeExtras)) url.searchParams.set(name, value);
    return { url: url.href, state, verifier, clientId: client, redirectUri, token: meta.token, revocation: meta.revocation };
  }

  /** Starts a sign-in and returns the address to send the user's browser to. */
  async function beginSignIn({ port, fetchImpl = fetch }) {
    const redirectUri = `${cloud()?.url ?? `http://127.0.0.1:${port}`}${callbackPath}`;
    const { url, state, ...entry } = await begin({ redirectUri, fetchImpl });
    readBegun();
    prune();
    pending.set(state, { ...entry, createdAt: Date.now() });
    keepBegun();
    return url;
  }

  /** Finishes a sign-in: the browser came back with a code for a `state` we issued. */
  async function finishSignIn({ state, code, fetchImpl = fetch }) {
    readBegun();
    prune();
    const entry = typeof state === 'string' ? pending.get(state) : null;
    if (!entry || typeof code !== 'string' || !code) throw new UserError('This sign-in has expired. Start it again from Connections.');
    pending.delete(state); // one use, whatever happens next
    keepBegun();
    const answer = await exchange(entry, code, { fetchImpl });
    if (cloud()) await keep(answer, { fetchImpl });
    else setSecret(secret, JSON.stringify(answer));
  }

  /** The code a browser came back with for its tokens, kept nowhere. `begun` is what `begin` answered. */
  async function exchange(entry, code, { fetchImpl = fetch } = {}) {
    let answer;
    try {
      answer = await tokenRequest(entry.token, { grant_type: 'authorization_code', code, redirect_uri: entry.redirectUri, client_id: entry.clientId, code_verifier: entry.verifier, resource }, fetchImpl);
    } catch {
      throw new UserError(`Could not reach ${label} to finish the sign-in. Try again.`);
    }
    if (answer.status !== 200) throw new UserError(`${label} did not complete the sign-in. Start it again from Connections.`);
    try {
      return grantOf(answer.body, entry);
    } catch {
      throw new UserError(`${label} answered the sign-in with something unexpected.`);
    }
  }

  /** Keeps a sign-in in the place of the one there was, which is ended only once the new one is safe. */
  async function keep(grant, { fetchImpl = fetch } = {}) {
    const next = cleanGrant(grant, label);
    const before = stored();
    setSecret(secret, JSON.stringify(next));
    lastFailure = null;
    if (before && before.refresh_token !== next.refresh_token) await revoke(before, { fetchImpl });
  }

  /** The user said no on the consent screen (or closed it): forget that attempt. */
  function cancelSignIn(state) {
    readBegun();
    if (typeof state === 'string') pending.delete(state);
    keepBegun();
  }

  /**
   * One asking for new tokens. In the web version one with no answer, or one of a service that is not well, is made once
   * more: a refresh token is used up by the first, and the pair it brought is only found by asking the same again soon.
   */
  async function askAgain(current, fetchImpl) {
    const ask = () => tokenRequest(current.token, { grant_type: 'refresh_token', refresh_token: current.refresh_token, client_id: current.client_id, resource }, fetchImpl);
    if (!cloud()) return ask();
    const first = await ask().catch(() => null);
    if (first && first.status < 500 && first.status !== 429) return first;
    await new Promise((resolve) => setTimeout(resolve, Math.min(AGAIN_MS, first?.retry_after ? first.retry_after * 1000 : 500)));
    return ask();
  }

  async function refresh(current, fetchImpl, now = Date.now()) {
    let answer;
    try {
      answer = await askAgain(current, fetchImpl);
    } catch {
      throw new UserError(`Could not reach ${label} to renew the connection. ${cloud() ? 'Try again in a minute' : 'Check your network and try again'}.`);
    }
    if (cloud()) {
      // The person signed out, or in again, while this was on its way: what it brought is let go, never put over that.
      const held = stored();
      if (held?.refresh_token !== current.refresh_token) {
        if (answer.status === 200 && answer.body?.refresh_token) await revoke({ ...current, refresh_token: answer.body.refresh_token }, { fetchImpl });
        if (held && held.expires_at > now) return held;
        throw new UserError(`${label} was connected again meanwhile. Try again.`);
      }
      if (answer.status !== 200 && !OVER.has(answer.body?.error)) throw new UserError(`${label} could not renew the connection (HTTP ${answer.status}). Try again in a minute.`);
    }
    if (answer.status === 400 || answer.status === 401) {
      // The grant is gone (revoked, or left unused for too long): only a new sign-in fixes it.
      deleteSecret(secret);
      throw new UserError(`${label} needs to be connected again. Open Connections and sign in.`);
    }
    if (answer.status !== 200) throw new UserError(`${label} could not renew the connection (HTTP ${answer.status}). Try again in a minute.`);
    try {
      return store(answer.body, current, now);
    } catch {
      throw new UserError(`${label} answered the renewal with something unexpected.`);
    }
  }

  /**
   * The access token, valid for at least `minValidMs` more when the server
   * grants that much. Refresh tokens can rotate, so two renewals must never
   * run at once: callers share one.
   */
  async function accessToken({ minValidMs = 60_000, fetchImpl = fetch, now = Date.now } = {}) {
    const current = stored();
    if (!current) return null;
    if (current.expires_at - now() > minValidMs) return current.access_token;
    refreshing ??= refresh(current, fetchImpl, now()).finally(() => {
      refreshing = null;
    });
    return (await refreshing).access_token;
  }

  /** The last renewal the page tried that failed, so a page that looks every few seconds does not ask every time. */
  let lastFailure = null;

  /**
   * How the sign-in stands now, for the page (notes I10 3: fal showed "ready" six minutes after its token expired). A
   * token expired or within `soonMs` of it (or of half its life, for a service whose tokens last minutes) is renewed at
   * once, as a run does before it starts; one that cannot be renewed is said to be (`ok: false` and why), and a failed
   * renewal is not tried again for `retryMs`. `{ connected: false }` with no sign-in stored.
   */
  async function health({ fetchImpl = fetch, now = Date.now, soonMs = 5 * 60_000, retryMs = 60_000 } = {}) {
    const current = stored();
    if (!current) return { connected: false };
    const life = Number.isFinite(current.issued_at) ? current.expires_at - current.issued_at : null;
    const soon = life && life > 0 ? Math.min(soonMs, life / 2) : soonMs;
    const left = current.expires_at - now();
    if (left > soon) return { connected: true, ok: true, expires_at: current.expires_at };
    if (lastFailure && now() - lastFailure.at < retryMs && lastFailure.expires_at === current.expires_at) return { connected: true, ok: false, expired: left <= 0, error: lastFailure.error };
    try {
      await accessToken({ minValidMs: soon, fetchImpl, now });
      lastFailure = null;
      const renewed = stored();
      return renewed ? { connected: true, ok: true, renewed: true, expires_at: renewed.expires_at } : { connected: false };
    } catch (error) {
      // A grant that is gone was forgotten by refresh(): only a new sign-in helps, and the page says so.
      if (!stored()) return { connected: false, expired: true, error: error?.message ?? String(error) };
      lastFailure = { at: now(), expires_at: current.expires_at, error: error?.message ?? String(error) };
      return { connected: true, ok: false, expired: left <= 0, error: lastFailure.error };
    }
  }

  /** Forgets the connection here and asks the service to revoke it. Never fails. */
  async function signOut({ fetchImpl = fetch } = {}) {
    const current = stored();
    deleteSecret(secret);
    // On the web what they have here may go to somebody else after this: one that was halfway does not end up there.
    if (cloud()) pending = new Map(), keepBegun();
    await revoke(current, { fetchImpl });
  }

  /** Asks the service to end a sign-in. Never fails. */
  async function revoke(grant, { fetchImpl = fetch } = {}) {
    if (!grant?.revocation) return;
    try {
      await fetchImpl(grant.revocation, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: grant.refresh_token, token_type_hint: 'refresh_token', client_id: grant.client_id }).toString(),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      // It is forgotten locally either way; it can also be removed from the service's own settings.
    }
  }

  const connected = () => Boolean(stored());
  /** What OpenAdStudio is called there in the sign-in on file: the same after every renewal, and on this computer another one for each sign-in. */
  const client = () => stored()?.client_id ?? null;

  /** Whether a token is being renewed right now: stopped here, the new pair would be lost and the old one is used up. */
  const renewing = () => Boolean(refreshing);
  /** The same, or somebody is halfway through signing in: not the moment to put this process to sleep. */
  const busy = () => renewing() || [...pending.values()].some((entry) => Date.now() - entry.createdAt < PENDING_TTL_MS);

  return { id, label, callbackPath, begin, exchange, revoke, keep, beginSignIn, finishSignIn, cancelSignIn, connected, client, accessToken, health, signOut, renewing, busy };
}

/** Upload-Post's consent screen shows the name it is given in the address. */
export const uploadPostOAuth = createOAuth({ id: 'upload-post', label: 'Upload-Post', resource: UPLOAD_POST_MCP, secret: 'upload_post_oauth', authorizeExtras: { client_name: CLIENT_NAME } });

/** fal signs users in for its model-generation MCP server; generations use the credits of the account chosen in fal. */
export const falOAuth = createOAuth({ id: 'fal', label: 'fal', resource: FAL_MCP, secret: 'fal_oauth' });

export const OAUTH = { [uploadPostOAuth.id]: uploadPostOAuth, [falOAuth.id]: falOAuth };

/**
 * The Authorization header for Upload-Post, whichever way the user connected:
 * a sign-in (Bearer token) first, else an API key. Null when not connected.
 */
export async function uploadPostAuthorization(options = {}) {
  const token = await uploadPostOAuth.accessToken(options);
  if (token) return { header: `Bearer ${token}`, method: 'oauth' };
  const key = getSecret('upload_post_api_key');
  return key ? { header: `ApiKey ${key.value}`, method: key.source === 'env' ? 'env' : 'api_key' } : null;
}

/** Which connection with Upload-Post there is, whatever its tokens are by now. Null on the web, where it is always the person's own account. */
export const uploadPostConnection = () => (cloud() ? null : (uploadPostOAuth.client() ?? getSecret('upload_post_api_key')?.value ?? null));
