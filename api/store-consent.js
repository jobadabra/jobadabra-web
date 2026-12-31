// The person's yes to the server store and to sensitive details, for the app (spec "Consent record").
// GET /api/store/consent -> {ok, store: {open, version, agreed, agreedAt}, sensitive: {...}}; PUT {kind, version} -> {ok, agreedAt}; DELETE {kind} -> {ok}.
// Invariants: the account comes only from the computer's proof; while STORE is off, or for any other account, nothing is open and no yes is recorded; taking a yes back works whatever
// the switch says, and removes what was kept on it, in the same request: for "store" the whole store (no data is held without a yes); for "sensitive" the sensitive records of the store
// and the whole Profile in Always on's copy (which lines were sensitive is not known here; taking back "store" takes that yes back too). A removal that fails answers "later", and asking again finishes it.
// Guard: test/unit/api/store-consent.test.js.
import {read, write} from '../shared/hosted-storage.js';
import {proofOf} from '../shared/install-proof.js';
import {accountOf} from '../shared/pro.js';
import {agree, agreed, answered, VERSIONS, withdraw} from '../shared/store/consent.js';
import {hasStore, storeOf} from '../shared/store/place.js';

const KINDS = ['store', 'sensitive'];   // 'sending' has no words yet
const json = (status, body) => Response.json(body, {status, headers: {'cache-control': 'no-store'}});

/** Empties the Profile in Always on's stored copy; the app sends the checked text again. */
async function emptyHostedProfile(env, account) {
  if (!env.HOSTED_STATE) return;
  const bytes = await read(env, account, 'config.json');
  if (!bytes) return;
  const kept = JSON.parse(new TextDecoder().decode(bytes));
  await write(env, account, 'config.json', new TextEncoder().encode(JSON.stringify({...kept, profile: ''})));
}

export async function consent(request, env, now = new Date(), versions = VERSIONS) {
  if (!['GET', 'PUT', 'DELETE'].includes(request.method)) return json(405, {ok: false});
  if (!env.RECORDS || !env.STATS) return json(404, {ok: false});
  const {install, state} = await proofOf(request, env);
  const account = state === 'proven' && await accountOf(env, install);
  if (!account) return json(401, {ok: false, error: 'unauthorized'});
  const open = env.STORE === 'owner' && account.id === env.STORE_OWNER_ACCOUNT;
  try {
    if (request.method === 'GET') {
      const out = {};
      for (const kind of KINDS) {
        const shown = open && versions[kind] > 0;
        out[kind] = {open: shown, version: shown ? versions[kind] : 0, agreed: await agreed(env, account.id, kind, versions), agreedAt: (await answered(env, account.id, kind)).since};
      }
      return json(200, {ok: true, ...out});
    }
    const {kind, version} = await request.json().catch(() => ({})) || {};
    if (!KINDS.includes(kind)) return json(400, {ok: false, error: 'bad body'});
    if (request.method === 'PUT') {
      if (!open || !versions[kind]) return json(404, {ok: false});
      const done = await agree(env, {account: account.id, install, kind, version}, now, versions);
      return done.ok ? json(200, {ok: true, agreedAt: (await answered(env, account.id, kind)).since}) : json(409, {ok: false, error: done.error, version: done.version});
    }
    // "Ever said yes" rather than "says yes now": a second try after a failure still finishes the removal.
    const sensitive = (await answered(env, account.id, 'sensitive')).ever;   // taking back 'store' takes back that yes too
    await withdraw(env, account.id, kind, now);
    if (sensitive) await emptyHostedProfile(env, account.id);
    // "close" empties the store, "drop" only takes the sensitive records out of it.
    const what = kind === 'store' ? 'close' : sensitive && env.STORE_KEK ? 'drop' : null;
    if (what && hasStore(env) && env.STORE_KEYS && env.STORE_FILES) {
      const answer = await storeOf(env, account.id).fetch('https://store/consent', {method: 'POST', body: JSON.stringify({account: account.id, [what]: true})});
      if (!answer.ok) throw new Error('the store did not remove');
    }
    return json(200, {ok: true});
  } catch (error) {
    console.error(`consent not answered: ${error.message}`);
    return json(503, {ok: false, error: 'later'});
  }
}
