// POST /admin/store/put-back {account, at} or {account, undo}: puts one account's database back to an earlier moment (shared/store/put-back.js). The owner's scripts only:
// the Bearer key, never a browser's session (it rewrites a person's data). -> {ok, undo}: post {account, undo} to take it back. Guard: test/unit/api/store-put-back.test.js.
import {isOwner} from '../shared/auth.js';
import {hasStore, storeOf} from '../shared/store/place.js';

const json = (status, body) => Response.json(body, {status, headers: {'cache-control': 'no-store'}});

export async function storePutBack(request, env) {
  if (!(request.headers.get('Authorization') || '').startsWith('Bearer ') || !(await isOwner(request, env))) return new Response('Not found', {status: 404});
  if (request.method !== 'POST') return json(405, {ok: false});
  if (!hasStore(env) || !env.STORE_FILES) return json(503, {ok: false, error: 'not set up'});
  const {account, at, undo} = await request.json().catch(() => ({})) || {};
  if (typeof account !== 'string' || !/^[\w-]{1,64}$/.test(account) || (!at) === (!undo)) return json(400, {ok: false, error: 'bad body'});
  const ask = body => storeOf(env, account).fetch('https://store/put-back', {method: 'POST', body: JSON.stringify({account, ...body})});
  const first = await ask({putBack: {at, undo}}), answer = await first.json();
  if (!first.ok || !answer.ok) return json(first.ok ? 409 : first.status, answer);
  try { await ask({restart: true}); } catch { /* the object stops itself, which is how the restore happens */ }
  const after = await ask({where: true});   // the first call of the new start writes the noted part back
  return after.ok ? json(200, answer) : json(503, {ok: false, error: 'later', undo: answer.undo});
}
