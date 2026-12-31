// The app's way into its account's server store: push its changes, pull everything after a change number, or delete the lot. STORE is the switch ("off", or "owner" for one account).
// POST /api/store/sync {ops?, since?} -> {ok, results, changes, rev, more}; {erase: true} -> {ok, files}.
// Invariants: the account comes only from the computer's proof (install key and its own secret), never from the body; no current yes to the store = nothing kept or handed out;
// deleting needs no yes, takes the yes back first (so nothing is made again), and says so when it failed. Guard: test/unit/api/store-sync.test.js.
import {proofOf} from '../shared/install-proof.js';
import {accountOf} from '../shared/pro.js';
import {agreed, VERSIONS, withdraw} from '../shared/store/consent.js';
import {hasStore, storeOf} from '../shared/store/place.js';

export const BODY_MAX = 4 * 1024 * 1024, OPS_MAX = 200;
const json = (status, body) => Response.json(body, {status, headers: {'cache-control': 'no-store'}});
const ready = env => hasStore(env) && !!(env.STORE_KEYS && env.STORE_FILES && env.STORE_KEK && env.RECORDS && env.STATS);

export async function sync(request, env, now = new Date(), versions = VERSIONS) {
  if (env.STORE !== 'owner') return json(404, {ok: false});
  if (request.method !== 'POST') return json(405, {ok: false});
  if (!ready(env)) return json(503, {ok: false, error: 'not set up'});
  const {install, state} = await proofOf(request, env);
  const account = state === 'proven' && await accountOf(env, install);
  if (!account) return json(401, {ok: false, error: 'unauthorized'});
  if (!env.STORE_OWNER_ACCOUNT || account.id !== env.STORE_OWNER_ACCOUNT) return json(404, {ok: false});
  const text = await request.text();
  if (text.length > BODY_MAX) return json(413, {ok: false, error: 'too large'});
  let body;
  try { body = JSON.parse(text); } catch { return json(400, {ok: false, error: 'bad body'}); }
  const {ops = [], since = 0, erase = false} = body || {};
  if (!Array.isArray(ops) || ops.length > OPS_MAX || !Number.isInteger(since)) return json(400, {ok: false, error: 'bad body'});
  if (erase === true) {
    try { await withdraw(env, account.id, 'store', now); }
    catch (error) { console.error(`store not deleted: ${error.message}`); return json(503, {ok: false, error: 'later'}); }
  } else if (!(await agreed(env, account.id, 'store', versions))) return json(403, {ok: false, error: 'no consent'});
  return storeOf(env, account.id).fetch('https://store/sync', {method: 'POST', body: JSON.stringify({account: account.id, install, ops, since, erase: erase === true})});
}
