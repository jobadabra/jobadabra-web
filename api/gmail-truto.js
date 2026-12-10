// "Connect Gmail" for the desktop app through Truto's CASA-verified Google app (owner, 10 Dec 2026: "Truto for good"; plan in the public repo
// docs/superpowers/plans/2026-12-10-gmail-truto.md). The Truto API key (TRUTO_API_TOKEN, a Worker secret) never leaves this Worker. The app keeps a random
// tenant id of its own in the Keychain (32+ characters, unguessable, so it is the credential); this Worker (1) makes the one-time connect link for that tenant,
// (2) hands the account id back to the app on the consenting browser's machine (shared/oauth-handoff.js), and (3) gives the app a short-lived Truto session
// token for that tenant only, so the app reads Gmail from Truto directly and no mail passes this Worker (owner, 10 Dec 2026: "Short-lived token (Recommended)").
// It keeps NOTHING: no store, no webhook. Guarded by test/unit/api/gmail-truto.test.js.
import {cardPage} from '../shared/card-page.js';
import {STATE, toApp} from '../shared/oauth-handoff.js';

export const CALLBACK = '/api/gmail/callback';
export const TRUTO = 'https://api.truto.one';
export const CONNECT = 'https://app.truto.one/connect-account';
export const SESSION_SECONDS = 900;   // Truto's default: 15 minutes, renewable by asking again

const JSON_HEADERS = {'Content-Type': 'application/json', 'Cache-Control': 'no-store'};
const reply = (status, body) => new Response(JSON.stringify(body), {status, headers: JSON_HEADERS});
const page = (title, text, ok) => cardPage({title, body: `<p>${text}</p>`, tone: ok ? 'ok' : 'bad', status: ok ? 200 : 400});
const NOT_SET_UP = 'Connect Gmail isn\'t set up on this server yet.';

export const TRUTO_WAIT_MS = 10000;   // a stalled Truto answers the app within 10 s (a 502), never holds the request open

async function askTruto(env, path, body, fetcher) {
  try {
    const response = await fetcher(`${TRUTO}${path}`, {method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(TRUTO_WAIT_MS),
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
  return {tenant: STATE.test(body.tenant || '') ? body.tenant : null, state: STATE.test(body.state || '') ? body.state : null};
}

// POST /api/gmail/link {tenant, state} -> {url}: Truto's connect page for this tenant, coming back to CALLBACK with the app's state.
export async function link(request, env, fetcher = fetch) {
  if (!env.TRUTO_API_TOKEN) return reply(503, {ok: false, error: NOT_SET_UP});
  const asked = await tenantOf(request);
  if (!asked?.tenant || !asked.state) return reply(400, {ok: false, error: 'Start again from the Jobadabra app.'});
  const back = `${new URL(request.url).origin}${CALLBACK}?state=${asked.state}`;
  const truto = await askTruto(env, '/link-token', {tenant_id: asked.tenant, redirect_uri: back}, fetcher);
  if (!truto.ok || !truto.data.link_token) return reply(502, {ok: false, error: `Truto said: ${truto.data.message || truto.status}`});
  return reply(200, {ok: true, url: `${CONNECT}?link_token=${encodeURIComponent(truto.data.link_token)}`});
}

// GET /api/gmail/callback?state=…&result=success&integrated_account_id=… (Truto's redirect) -> the account id, passed on to the app on this machine.
export function callback(request) {
  const url = new URL(request.url);
  const state = url.searchParams.get('state') || '';
  const account = url.searchParams.get('integrated_account_id') || '';
  if (!STATE.test(state)) return page('Something went wrong', 'Start again from the Jobadabra app.', false);
  if (url.searchParams.get('result') !== 'success' || !account) {
    const why = String(url.searchParams.get('error') || 'the connection was not finished').slice(0, 200);
    return page('Gmail not connected', `${why.replace(/[<>&]/g, '')}. Go back to Jobadabra and try again.`, false);
  }
  return toApp('gmail-connect', state, {integrated_account_id: account, integration: url.searchParams.get('integration') || ''});
}

// POST /api/gmail/session {tenant} -> {token, expires_in}: a Truto session token for this tenant only, so the app calls Truto without the API key.
export async function session(request, env, fetcher = fetch) {
  if (!env.TRUTO_API_TOKEN) return reply(503, {ok: false, error: NOT_SET_UP});
  const asked = await tenantOf(request);
  if (!asked?.tenant) return reply(400, {ok: false, error: 'No Gmail connection on this computer.'});
  const truto = await askTruto(env, '/session-token', {tenant_id: asked.tenant, expires_in: SESSION_SECONDS}, fetcher);
  const token = truto.data.session_token || truto.data.token;   // the docs show the request, not the answer's field name: the probe settles it (plan, point 1)
  if (!truto.ok || !token) return reply(502, {ok: false, error: `Truto said: ${truto.data.message || truto.status}`});
  return reply(200, {ok: true, token, expires_in: truto.data.expires_in || SESSION_SECONDS});
}
