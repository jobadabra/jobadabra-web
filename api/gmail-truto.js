// "Connect Gmail" for the desktop app through Truto's CASA-verified Google app (owner, 10 Dec 2026: "Truto for good"; plan in the public repo
// docs/superpowers/plans/2026-12-10-gmail-truto.md). The Truto API key (TRUTO_API_TOKEN, a Worker secret) never leaves this Worker. The app keeps a random
// tenant id of its own in the Keychain (32+ characters, unguessable, so it is the credential); this Worker (1) makes the one-time connect link for that tenant,
// (2) hands the account id back to the app on the consenting browser's machine (shared/oauth-handoff.js), (3) gives the app a short-lived Truto session token
// for that tenant only (it may disconnect its own account, nothing more), and (4) relays the app's Gmail reads: a Truto session token cannot call /unified/*
// (Truto docs, session-tokens/create: "confined to a fixed allowlist of nine routes"), so the mail passes this Worker in transit (owner, 11 Dec 2026, asked
// via AskUserQuestion: "Worker relays (Recommended)"). Reads go through Truto's Proxy API (Gmail's own answers), not its Unified one: Unified is a Pro
// add-on ($499/month after the trial), Proxy is on every plan (Truto billing page, 11 Dec 2026; probed on the owner's mailbox the same day).
// It keeps NOTHING: no store, no log of mail. ("Your mailbox changed", with a connection id and a number, is api/gmail-push.js.) Guarded by test/unit/api/gmail-truto.test.js.
import {cardPage} from '../shared/card-page.js';
import {STATE, toApp} from '../shared/oauth-handoff.js';

export const CALLBACK = '/api/gmail/callback';
export const TRUTO = 'https://api.truto.one';
export const CONNECT = 'https://app.truto.one/connect-account';
export const SESSION_SECONDS = 900;   // Truto's default: 15 minutes, renewable by asking again

const JSON_HEADERS = {'Content-Type': 'application/json', 'Cache-Control': 'no-store'};
const reply = (status, body) => new Response(JSON.stringify(body), {status, headers: JSON_HEADERS});
const page = (title, text, ok) => cardPage({title, body: `<p>${text}</p>`, tone: ok ? 'ok' : 'bad', status: ok ? 200 : 400});
const NOT_SET_UP = 'Connect Gmail isn\'t set up on this server yet.';   // its answer carries notSetUp: true, so the staging probe (tools/probe-routes.mjs) knows it is on purpose

export const TRUTO_WAIT_MS = 10000;   // a stalled Truto answers the app within 10 s (a 502), never holds the request open

export async function askTruto(env, path, body, fetcher, method = 'POST') {
  try {
    const response = await fetcher(`${TRUTO}${path}`, {method, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(TRUTO_WAIT_MS),
      headers: {Authorization: `Bearer ${env.TRUTO_API_TOKEN}`, 'Content-Type': 'application/json'}});
    const data = await response.json().catch(() => ({}));
    return {ok: response.ok, status: response.status, data: data && typeof data === 'object' ? data : {}};
  } catch {
    return {ok: false, status: 'no answer', data: {}};
  }
}

async function tenantOf(request) {
  if (request.method !== 'POST') return null;
  const parsed = await request.json().catch(() => ({}));
  const body = parsed && typeof parsed === 'object' ? parsed : {};   // a JSON `null` or a number is an empty body: the route's own 400, never a 500
  return {tenant: STATE.test(body.tenant || '') ? body.tenant : null, state: STATE.test(body.state || '') ? body.state : null, body};
}

// POST /api/gmail/link {tenant, state} -> {url}: Truto's connect page for this tenant, coming back to CALLBACK with the app's state.
export async function link(request, env, fetcher = fetch) {
  if (!env.TRUTO_API_TOKEN) return reply(503, {ok: false, error: NOT_SET_UP, notSetUp: true});
  const asked = await tenantOf(request);
  if (!asked?.tenant || !asked.state) return reply(400, {ok: false, error: 'Start again from the Jobadabra app.'});
  const back = `${new URL(request.url).origin}${CALLBACK}?state=${asked.state}`;
  const truto = await askTruto(env, '/link-token', {tenant_id: asked.tenant, redirect_uri: back}, fetcher);
  if (!truto.ok || !truto.data.link_token) return reply(502, {ok: false, error: `Truto said: ${truto.data.message || truto.status}`});
  // `integration=gmail` skips Truto's list of one (Truto docs, connecting-an-account: "Add &integration=<integration name> to skip the integration list").
  return reply(200, {ok: true, url: `${CONNECT}?link_token=${encodeURIComponent(truto.data.link_token)}&integration=gmail`});
}

// GET /api/gmail/callback?state=…&result=success&integrated_account_id=… (Truto's redirect) -> the account id, passed on to the app on this machine; anything else -> {error}.
export function callback(request) {
  const url = new URL(request.url);
  const state = url.searchParams.get('state') || '';
  const account = url.searchParams.get('integrated_account_id') || '';
  if (!STATE.test(state)) return page('Something went wrong', 'Start again from the Jobadabra app.', false);
  // Why (a tester's Connect Gmail got stuck, 11 Dec 2026): the app waits for this answer, so a failure is handed over too, as a fixed word (never Truto's own
  // text). It used to end on a page of ours, and the app waited out its 10 minutes.
  if (url.searchParams.get('result') !== 'success' || !account) return toApp('gmail-connect', state, {error: 'not-connected'});
  return toApp('gmail-connect', state, {integrated_account_id: account, integration: url.searchParams.get('integration') || ''});
}

// POST /api/gmail/session {tenant} -> {token, expires_in}: a Truto session token for this tenant only, so the app calls Truto without the API key.
export async function session(request, env, fetcher = fetch) {
  if (!env.TRUTO_API_TOKEN) return reply(503, {ok: false, error: NOT_SET_UP, notSetUp: true});
  const asked = await tenantOf(request);
  if (!asked?.tenant) return reply(400, {ok: false, error: 'No Gmail connection on this computer.'});
  const truto = await askTruto(env, '/session-token', {tenant_id: asked.tenant, expires_in: SESSION_SECONDS}, fetcher);
  const token = truto.data.session_token || truto.data.token;   // the docs show the request, not the answer's field name: the probe settles it (plan, point 1)
  if (!truto.ok || !token) return reply(502, {ok: false, error: `Truto said: ${truto.data.message || truto.status}`});
  return reply(200, {ok: true, token, expires_in: truto.data.expires_in || SESSION_SECONDS});
}

// What the app may read through the relay: the email list (a Gmail search), one email, one attachment of it (an invitation's .ics), the account's own
// address. Nothing that writes, nothing else.
export const READS = /^(messages|messages\/[A-Za-z0-9_-]{1,64}|messages\/[A-Za-z0-9_-]{1,64}\/attachments\/[A-Za-z0-9_-]{1,1024}|profile)$/;
const PARAMS = new Set(['q', 'limit', 'next_cursor', 'format']);
export const ACCOUNT = /^[A-Za-z0-9-]{8,64}$/;
export const OWNER_KEEP_MS = 15 * 60 * 1000;   // an account's checked tenant is kept this long in this Worker's memory: one Truto check per mail check, not per email
const owners = new Map();

export async function ownedBy(env, account, tenant, fetcher, now) {
  const kept = owners.get(account);
  if (kept && kept.until > now) return kept.tenant === tenant;
  const truto = await askTruto(env, `/integrated-account/${account}`, undefined, fetcher, 'GET');
  if (!truto.ok) return truto.status === 404 ? false : null;
  owners.set(account, {tenant: truto.data.tenant_id, email: truto.data.context?.email || '', until: now + OWNER_KEEP_MS});
  return truto.data.tenant_id === tenant;
}

// POST /api/gmail/read {tenant, account, path, params} -> Gmail's own answer to GET <path> through Truto's proxy, for an account of this tenant only;
// path `profile` -> {email}, the address Truto keeps on the connection.
export async function read(request, env, fetcher = fetch, now = Date.now()) {
  if (!env.TRUTO_API_TOKEN) return reply(503, {ok: false, error: NOT_SET_UP, notSetUp: true});
  const asked = await tenantOf(request);
  const {account, path, params = {}} = asked?.body || {};
  if (!asked?.tenant || !ACCOUNT.test(account || '') || !READS.test(path || '') || !params || typeof params !== 'object') {
    return reply(400, {ok: false, error: 'Not a Gmail read Jobadabra makes.'});
  }
  const query = new URLSearchParams({integrated_account_id: account});
  for (const [key, value] of Object.entries(params)) {
    if (!PARAMS.has(key) || !['string', 'number'].includes(typeof value)) return reply(400, {ok: false, error: `Not a Gmail read Jobadabra makes: ${key}.`});
    query.set(key, String(value));
  }
  const owned = await ownedBy(env, account, asked.tenant, fetcher, now);
  if (owned === null) return reply(502, {ok: false, error: 'Truto did not answer. Try again in a minute.'});
  if (!owned) return reply(404, {ok: false, error: 'This Gmail connection is not on this computer: connect Gmail again in Settings (integrated account gone).'});
  if (path === 'profile') return reply(200, {email: owners.get(account)?.email || ''});
  const truto = await askTruto(env, `/proxy/${path}?${query}`, undefined, fetcher, 'GET');
  if (truto.status === 'no answer') return reply(502, {ok: false, error: 'Truto did not answer. Try again in a minute.'});
  return reply(truto.status, truto.data);
}
