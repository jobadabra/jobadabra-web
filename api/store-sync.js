// The app's way into its account's server store: push its changes, pull everything after a change number, or delete the lot. STORE is the switch ("off", or "owner" for one account).
// POST /api/store/sync {ops?, since?, store?} -> {ok, store, results, changes, rev, more}; {erase: true} -> {ok, files}.
// Invariants: the account comes from the computer's proof (install key and its own secret) or from a signed-in device's token row, never from the body; no current yes to the store = nothing kept or handed out;
// `store` is the id of the store the computer said yes to: 409 "store changed" when it was started again. Deleting needs no yes; the object takes the yes back once it knows the computer is trusted, so a refused computer changes nothing. Guard: test/unit/api/store-sync.test.js.
import {deviceOf, hasToken} from '../shared/device-token.js';
import {proofOf} from '../shared/install-proof.js';
import {readAccount} from '../shared/pro.js';
import {agreed, VERSIONS} from '../shared/store/consent.js';
import {hasStore, storeOf} from '../shared/store/place.js';
import {mayUseStore, storeOpen} from '../shared/store/gate.js';

export const BODY_MAX = 4 * 1024 * 1024, OPS_MAX = 200;
const json = (status, body) => Response.json(body, {status, headers: {'cache-control': 'no-store'}});
const ready = env => hasStore(env) && !!(env.STORE_KEYS && env.STORE_FILES && env.STORE_KEK && env.RECORDS && env.STATS);

/** The computer's own writer identity, from `x-store-writer` (32 hex) and `x-store-writer-secret` (64 hex); only the secret's hash goes on. -> {id, secret} | undefined. */
export async function writerOf(request) {
  const id = request.headers.get('x-store-writer') || '', secret = request.headers.get('x-store-writer-secret') || '';
  if (!/^[0-9a-f]{32}$/.test(id) || !/^[0-9a-f]{64}$/.test(secret)) return undefined;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return {id, secret: [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('')};
}

/**
 * A signed-in device (shared/device-token.js), while DEVICE_SIGNIN lets it: -> {account, device, kind}, {state: 'out'} or {state: 'unknown'}. Its account comes from the token's row; no install number is asked.
 */
export async function signedIn(request, env) {
  if (env.DEVICE_SIGNIN !== 'owner') return {state: 'out'};
  const me = await deviceOf(request, env);
  if (me.state !== 'ok') return me;
  try {
    const account = await env.STATS.prepare('SELECT * FROM pro_accounts WHERE id = ?').bind(me.account).first();
    return account ? {account, device: me.device, kind: me.kind} : {state: 'out'};
  } catch { return {state: 'unknown'}; }
}

/** The gates a computer's calls into the store share: the switch, a proven computer, an account the store is open to (shared/store/gate.js). -> {account, install, writer} or {refused}.
 * With `devices`, a signed-in device's token does instead: its writer is {device, kind} and the one-writer rule does not apply to it. */
export async function caller(request, env, method = 'POST', {devices = false} = {}) {
  const no = (status, body) => ({refused: json(status, body)});
  if (!storeOpen(env)) return no(404, {ok: false});
  if (request.method !== method) return no(405, {ok: false});
  if (!ready(env)) return no(503, {ok: false, error: 'not set up'});
  if (devices && hasToken(request)) {
    const me = await signedIn(request, env);
    if (!me.account) return me.state === 'unknown' ? no(503, {ok: false, error: 'later'}) : no(401, {ok: false, error: 'signed out'});
    if (!mayUseStore(env, me.account.id)) return no(404, {ok: false});
    return {account: me.account, install: me.device, writer: {device: me.device, kind: me.kind}};
  }
  const {install, state} = await proofOf(request, env);
  if (state === 'unknown') return no(503, {ok: false, error: 'later'});
  let account;   // a database that did not answer is not "no account"
  try { account = state === 'proven' && await readAccount(env, install); } catch { return no(503, {ok: false, error: 'later'}); }
  if (!account) return no(401, {ok: false, error: 'unauthorized'});
  if (!mayUseStore(env, account.id)) return no(404, {ok: false});
  return {account, install, writer: await writerOf(request)};
}

export async function sync(request, env, versions = VERSIONS) {
  const {account, install, writer, refused} = await caller(request, env, 'POST', {devices: true});
  if (refused) return refused;
  const text = await request.text();
  if (text.length > BODY_MAX) return json(413, {ok: false, error: 'too large'});
  let body;
  try { body = JSON.parse(text); } catch { return json(400, {ok: false, error: 'bad body'}); }
  const {ops = [], since = 0, erase = false, store: known, move: moveId} = body || {};
  if (!Array.isArray(ops) || ops.length > OPS_MAX || !Number.isInteger(since) || (known !== undefined && typeof known !== 'string')) return json(400, {ok: false, error: 'bad body'});
  if (erase !== true && !(await agreed(env, account.id, 'store', versions))) return json(403, {ok: false, error: 'no consent'});
  return storeOf(env, account.id).fetch('https://store/sync', {method: 'POST', body: JSON.stringify({account: account.id, install, writer, ops, since, versions, erase: erase === true, known, moveId})});
}
