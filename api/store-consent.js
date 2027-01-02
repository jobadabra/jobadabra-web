// The person's yes to the server store, for the app (spec "Consent record").
// GET /api/store/consent -> {ok, store: {open, version, agreed, agreedAt}}; PUT {kind: 'store', version} -> {ok, agreedAt}; DELETE {kind: 'store' | 'prepare'} -> {ok}.
// Invariants: the account comes only from the computer's proof; while STORE is off, or for any other account, nothing is open and no yes is recorded; taking the yes back works whatever
// the switch says, and deletes the whole store in the same request (no data is held without a yes). A removal that fails answers "later", and asking again finishes it.
// A delete that reaches us late says how long ago it was asked (`age`, seconds): a yes given after that stays, with its copy, and the answer says `kept`.
// Guard: test/unit/api/store-consent.test.js.
import {hasToken} from '../shared/device-token.js';
import {proofOf} from '../shared/install-proof.js';
import {readAccount} from '../shared/pro.js';
import {agree, agreed, agreedSince, agreedVersion, answered, askedAt, badAge, VERSIONS, WHOLE, withdraw} from '../shared/store/consent.js';
import {heldThere} from '../shared/store/only-copy.js';
import {hasStore, storeOf} from '../shared/store/place.js';
import {signedIn} from './store-sync.js';

const KINDS = ['store'];   // 'sending' has no words yet
const json = (status, body) => Response.json(body, {status, headers: {'cache-control': 'no-store'}});

export async function consent(request, env, now = new Date(), versions = VERSIONS) {
  if (!['GET', 'PUT', 'DELETE'].includes(request.method)) return json(405, {ok: false});
  if (!env.RECORDS || !env.STATS) return json(404, {ok: false});
  // A signed-in device (its yes is noted under its id), or the computer's proof.
  let account, install, state;
  if (hasToken(request)) {
    const me = await signedIn(request, env);
    if (me.state === 'unknown') return json(503, {ok: false, error: 'later'});
    [account, install] = [me.account, me.device];
  } else {
    ({install, state} = await proofOf(request, env));
    // Why (1 Jan 2027): the app drops a delete it still owes on "no account", so a database that did not answer must never read as that.
    if (state === 'unknown') return json(503, {ok: false, error: 'later'});
    try { account = state === 'proven' && await readAccount(env, install); } catch { return json(503, {ok: false, error: 'later'}); }
  }
  if (!account) return json(401, {ok: false, error: 'unauthorized'});
  const open = env.STORE === 'owner' && account.id === env.STORE_OWNER_ACCOUNT;
  try {
    if (request.method === 'GET') {
      const out = {};
      for (const kind of [...KINDS, 'prepare']) {   // 'prepare' is read only, so the app learns it ended elsewhere
        const shown = open && versions[kind] > 0;
        out[kind] = {open: shown, version: shown ? versions[kind] : 0, agreed: await agreed(env, account.id, kind, versions), agreedAt: (await answered(env, account.id, kind)).since};
      }
      // Why (PR 983): the words for everything are the owner's account only (`open` is that today), so a wider STORE must decide this again.
      if (open && account.id === env.STORE_OWNER_ACCOUNT) Object.assign(out.store, {whole: WHOLE, agreedVersion: await agreedVersion(env, account.id, 'store')});
      return json(200, {ok: true, ...out});
    }
    const {kind, version, age} = await request.json().catch(() => ({})) || {};
    // 'prepare' has no words yet, so no route gives it; taking it back already works. It gates only our server reading the copy to prepare: the copy is kept under the yes to 'store'.
    if (!KINDS.includes(kind) && !(kind === 'prepare' && request.method === 'DELETE')) return json(400, {ok: false, error: 'bad body'});
    if (request.method === 'PUT') {
      if (!open || !versions[kind]) return json(404, {ok: false});
      const done = await agree(env, {account: account.id, install, kind, version}, now, versions);
      return done.ok ? json(200, {ok: true, agreedAt: (await answered(env, account.id, kind)).since}) : json(409, {ok: false, error: done.error, version: done.version});
    }
    if (badAge(age)) return json(400, {ok: false, error: 'bad age'});
    const held = kind !== 'prepare' && await heldThere(env, account.id);   // 'prepare' removes no data of theirs, so a moved account can take it back too
    if (held) return json(409, held);
    const asked = askedAt(age, now);
    await withdraw(env, account.id, kind, now, asked);
    if (kind === 'prepare') {   // the filled forms kept for the phone go with the yes; a second try finishes a removal that failed
      if (hasStore(env) && env.STORE_KEYS && env.STORE_FILES) {
        const answer = await storeOf(env, account.id).fetch('https://store/consent', {method: 'POST', body: JSON.stringify({account: account.id, install, unfill: true})});
        if (!answer.ok) throw new Error('the store kept a filled form');
      }
      return json(200, {ok: true});
    }
    if (await agreedSince(env, account.id, asked)) return json(200, {ok: true, kept: ['copy']});   // agreed to after this delete was asked
    // Also on a second try, so a removal that failed is finished.
    if (hasStore(env) && env.STORE_KEYS && env.STORE_FILES) {
      const answer = await storeOf(env, account.id).fetch('https://store/consent', {method: 'POST', body: JSON.stringify({account: account.id, install, close: true})});
      if (!answer.ok) throw new Error('the store did not remove');
    }
    return json(200, {ok: true});
  } catch (error) {
    console.error(`consent not answered: ${error.message}`);
    return json(503, {ok: false, error: 'later'});
  }
}
