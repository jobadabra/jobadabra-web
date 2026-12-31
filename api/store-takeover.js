// POST /api/store/takeover -> {ok, store}: "Use this computer from now on", after a restore (spec "Trusted computers", shared/store/takeover.js).
// Invariants: the gates of /api/store/sync and a current yes; the mailed code this computer verified in the last SIGN_IN_MINUTES is read from the sign-in's own record, never from the request,
// and only the writer that entered it may use it; the person is mailed. Guard: test/unit/api/store-takeover.test.js.
import {agreed, VERSIONS} from '../shared/store/consent.js';
import {storeOf} from '../shared/store/place.js';
import {caller} from './store-sync.js';

export const SIGN_IN_MINUTES = 15;
const json = (status, body) => Response.json(body, {status, headers: {'cache-control': 'no-store'}});

export async function takeoverStore(request, env, now = new Date(), versions = VERSIONS) {
  const {account, install, writer, refused} = await caller(request, env);
  if (refused) return refused;
  if (!(await agreed(env, account.id, 'store', versions))) return json(403, {ok: false, error: 'no consent'});
  if (!writer) return json(409, {ok: false, error: 'taken'});
  const since = new Date(now.getTime() - SIGN_IN_MINUTES * 60000).toISOString();
  const permit = await env.STATS.prepare('SELECT id FROM hosted_restores WHERE install = ? AND account = ? AND writer = ? AND at > ? ORDER BY at DESC LIMIT 1').bind(install, account.id, `${writer.id}:${writer.secret}`, since).first();
  return storeOf(env, account.id).fetch('https://store/takeover', {method: 'POST', body: JSON.stringify({account: account.id, install, writer, versions, takeover: {permit: permit?.id ?? ''}})});
}
