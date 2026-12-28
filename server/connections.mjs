import { FAL_API, FAL_MCP, UPLOAD_POST_API, UPLOAD_POST_MCP, VERSION } from './config.mjs';
import { McpError, mcpSession } from './mcp-client.mjs';

const TIMEOUT_MS = 20_000;

async function getJson(url, headers, fetchImpl) {
  const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  let body = null;
  try {
    body = await response.json();
  } catch {
    // Not JSON: the status alone decides.
  }
  return { status: response.status, body };
}

const uploadPostHeaders = (key) => ({
  Authorization: `Apikey ${key}`,
  'X-Upload-Post-Source': `openadstudio/${VERSION}`,
});

/**
 * Checks an Upload-Post API key against the documented GET /uploadposts/me.
 * Upload-Post keys go in `Authorization: Apikey <key>`, never `Bearer`.
 */
export async function validateUploadPost(key, { fetchImpl = fetch } = {}) {
  let result;
  try {
    result = await getJson(`${UPLOAD_POST_API}/uploadposts/me`, uploadPostHeaders(key), fetchImpl);
  } catch {
    return { ok: false, error: 'Could not reach Upload-Post. Check your connection and try again.' };
  }
  if (result.status === 401 || result.status === 403) {
    return { ok: false, error: 'Upload-Post did not accept this key. Copy it again from app.upload-post.com → API Keys.' };
  }
  if (result.status !== 200 || !result.body?.email) {
    return { ok: false, error: `Upload-Post answered with an unexpected response (HTTP ${result.status}).` };
  }
  return { ok: true, email: String(result.body.email), plan: String(result.body.plan ?? '') };
}

/** How many ad accounts Upload-Post lists, and what the first one is billed in when it says so. */
const adAccountsOf = (accounts) => {
  const currency = (accounts.find((account) => account?.default === true) ?? accounts[0])?.currency;
  return { tiktok: accounts.length, ...(/^[A-Z]{3}$/.test(currency ?? '') ? { currency } : {}) };
};

/** Ad accounts the user connected in Upload-Post. Best effort: a failure here never blocks connecting. */
export async function uploadPostAdAccounts(key, { fetchImpl = fetch } = {}) {
  try {
    const { status, body } = await getJson(`${UPLOAD_POST_API}/uploadposts/ads/tiktok/accounts`, uploadPostHeaders(key), fetchImpl);
    if (status !== 200 || !Array.isArray(body?.accounts)) return { tiktok: null };
    return adAccountsOf(body.accounts);
  } catch {
    return { tiktok: null };
  }
}

const unwrap = (payload) => (payload?.result && typeof payload.result === 'object' ? payload.result : payload);

/**
 * The same account details, read through the MCP server. A sign-in token is
 * only accepted there, so this is how a connection made without a key is
 * described. `authorization` is the whole header value.
 */
export async function uploadPostAccount(authorization, { fetchImpl = fetch } = {}) {
  try {
    return await mcpSession(
      UPLOAD_POST_MCP,
      authorization,
      async (call) => {
        const me = unwrap(await call('get_account_info'));
        if (!me?.email) return { ok: false, error: 'Upload-Post answered with an unexpected response.' };
        let ads = { tiktok: null };
        try {
          const listed = unwrap(await call('tiktok_ads_read', { action: 'accounts' }));
          if (Array.isArray(listed?.accounts)) ads = adAccountsOf(listed.accounts);
        } catch {
          // Best effort, like uploadPostAdAccounts.
        }
        return { ok: true, email: String(me.email), plan: String(me.plan ?? ''), ...ads };
      },
      { fetchImpl }
    );
  } catch {
    return { ok: false, error: 'Could not read your Upload-Post account. Check your connection and try again.' };
  }
}

/**
 * Whose a sign-in is, `{ email, plan }`, as Upload-Post says it of the token itself: in the web version this is the only
 * proof there is of who somebody is. Unlike uploadPostAccount it throws, because a token that is not taken (`status: 401`)
 * and a service that does not answer are two very different things there.
 */
export async function uploadPostWho(accessToken, { fetchImpl = fetch } = {}) {
  const me = unwrap(await mcpSession(UPLOAD_POST_MCP, `Bearer ${accessToken}`, (call) => call('get_account_info'), { fetchImpl }));
  // As it is written there: one with a space around it is another account of theirs, and is not let in as the one without.
  const email = typeof me?.email === 'string' ? me.email : '';
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new McpError('Upload-Post answered with an unexpected response.');
  // Upload-Post does not say it yet. An email changes hands and this would not, so it is kept from the day it does.
  const id = typeof me.account_id === 'string' && me.account_id.length <= 100 ? me.account_id : '';
  return { email, plan: String(me.plan ?? ''), ...(id ? { account_id: id } : {}) };
}

const FAL_BILLING = 'https://fal.ai/dashboard/billing';
const FAL_STATUS = ['ready', 'blocked', 'unknown'];

/** A link fal gave us is only kept when it is an https page of fal itself. */
function falLink(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && (url.hostname === 'fal.ai' || url.hostname.endsWith('.fal.ai'))) return url.href;
  } catch {
    // fall through
  }
  return FAL_BILLING;
}

const short = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/**
 * The fal account behind a sign-in, as fal's MCP server describes it: whether
 * it can generate right now and, if not, why. A sign-in is never told the
 * amount of credit, only whether there is any. Reads only; costs nothing.
 */
export async function falAccountBySignIn(authorization, { fetchImpl = fetch } = {}) {
  let status;
  try {
    status = await mcpSession(FAL_MCP, authorization, (call) => call('check_account_status'), { fetchImpl });
  } catch {
    return { ok: false };
  }
  if (!FAL_STATUS.includes(status?.status)) return { ok: false };
  return {
    ok: true,
    status: status.status,
    reason: /^[a-z0-9_]{1,40}$/.test(status.reason ?? '') ? status.reason : null,
    account: short(status.account?.name, 120) || null,
    balance: null,
    currency: null,
    billing_url: falLink(status.recovery?.billing_url),
  };
}

/**
 * The same for an API key, from fal's billing endpoint, which does give the
 * amount, but only to a key allowed to read billing (the Read-only, Billing
 * and Full presets; not the default one).
 */
export async function falAccountByKey(key, { fetchImpl = fetch } = {}) {
  let result;
  try {
    result = await getJson(`${FAL_API}/account/billing?expand=credits`, { Authorization: `Key ${key}` }, fetchImpl);
  } catch {
    return { ok: false };
  }
  const base = { ok: true, account: short(result.body?.username, 120) || null, balance: null, currency: null, billing_url: FAL_BILLING };
  if (result.status === 401 || result.status === 403) return { ...base, status: 'unknown', reason: 'key_cannot_read_billing' };
  const balance = result.body?.credits?.current_balance;
  if (result.status !== 200 || !Number.isFinite(balance)) return { ok: false };
  return {
    ...base,
    status: balance > 0 ? 'ready' : 'blocked',
    reason: balance > 0 ? null : 'balance_exhausted',
    balance,
    currency: /^[A-Z]{3}$/.test(result.body.credits.currency ?? '') ? result.body.credits.currency : 'USD',
  };
}

/**
 * fal.ai has no "who am I" endpoint, so we call one that needs a key and costs
 * nothing: model pricing. fal checks the key before anything else, so any
 * answer other than 401/403 means the key was accepted.
 */
export async function validateFal(key, { fetchImpl = fetch } = {}) {
  let result;
  try {
    result = await getJson(
      `${FAL_API}/models/pricing?endpoint_id=${encodeURIComponent('heygen/avatar-6/image-to-video')}`,
      { Authorization: `Key ${key}` },
      fetchImpl
    );
  } catch {
    return { ok: false, error: 'Could not reach fal.ai. Check your connection and try again.' };
  }
  if (result.status === 401 || result.status === 403) {
    return { ok: false, error: 'fal.ai did not accept this key. Create one at fal.ai/dashboard/keys.' };
  }
  if (result.status >= 500) {
    return { ok: false, error: `fal.ai is not answering right now (HTTP ${result.status}). Try again in a minute.` };
  }
  return { ok: true };
}
