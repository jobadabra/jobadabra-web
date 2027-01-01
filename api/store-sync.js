// The app's way into its account's server store: push its changes, pull everything after a change number, or delete the lot. STORE is the switch ("off", or "owner" for one account).
// POST /api/store/sync {ops?, since?, store?} -> {ok, store, results, changes, rev, more}; {erase: true} -> {ok, files}.
// Invariants: the account comes only from the computer's proof (install key and its own secret), never from the body; no current yes to the store = nothing kept or handed out;
// `store` is the id of the store the computer said yes to: 409 "store changed" when it was started again. Deleting needs no yes; the object takes the yes back once it knows the computer is trusted, so a refused computer changes nothing. Guard: test/unit/api/store-sync.test.js.
import {proofOf} from '../shared/install-proof.js';
import {readAccount} from '../shared/pro.js';
import {agreed, VERSIONS} from '../shared/store/consent.js';
import {hasStore, storeOf} from '../shared/store/place.js';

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

/** The gates a computer's calls into the store share: the switch, a proven computer, the owner's account. -> {account, install, writer} or {refused}. */
export async function caller(request, env, method = 'POST') {
  const no = (status, body) => ({refused: json(status, body)});
  if (env.STORE !== 'owner') return no(404, {ok: false});
  if (request.method !== method) return no(405, {ok: false});
  if (!ready(env)) return no(503, {ok: false, error: 'not set up'});
  const {install, state} = await proofOf(request, env);
  if (state === 'unknown') return no(503, {ok: false, error: 'later'});
  let account;   // a database that did not answer is not "no account"
  try { account = state === 'proven' && await readAccount(env, install); } catch { return no(503, {ok: false, error: 'later'}); }
  if (!account) return no(401, {ok: false, error: 'unauthorized'});
  if (!env.STORE_OWNER_ACCOUNT || account.id !== env.STORE_OWNER_ACCOUNT) return no(404, {ok: false});
  return {account, install, writer: await writerOf(request)};
}

export async function sync(request, env, versions = VERSIONS) {
  const {account, install, writer, refused} = await caller(request, env);
  if (refused) return refused;
  const text = await request.text();
  if (text.length > BODY_MAX) return json(413, {ok: false, error: 'too large'});
  let body;
  try { body = JSON.parse(text); } catch { return json(400, {ok: false, error: 'bad body'}); }
  const {ops = [], since = 0, erase = false, store: known} = body || {};
  if (!Array.isArray(ops) || ops.length > OPS_MAX || !Number.isInteger(since) || (known !== undefined && typeof known !== 'string')) return json(400, {ok: false, error: 'bad body'});
  if (erase !== true && !(await agreed(env, account.id, 'store', versions))) return json(403, {ok: false, error: 'no consent'});
  return storeOf(env, account.id).fetch('https://store/sync', {method: 'POST', body: JSON.stringify({account: account.id, install, writer, ops, since, versions, erase: erase === true, known})});
}
