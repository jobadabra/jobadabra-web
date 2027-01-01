// POST /api/store/move {do, moveId, to?, counts?, lost?}: a signed-in device moves the account's data into the database or back (shared/store/move.js).
// Invariants: a device's token only (never an install number); a move begins and commits only with the person's yes to the store; reading the state and dropping ask for none. Guard: test/unit/api/store-move.test.js.
import {agreed, VERSIONS} from '../shared/store/consent.js';
import {storeOf} from '../shared/store/place.js';
import {caller} from './store-sync.js';

const json = (status, body) => Response.json(body, {status, headers: {'cache-control': 'no-store'}});

export async function move(request, env, versions = VERSIONS) {
  const {account, writer, refused} = await caller(request, env, 'POST', {devices: true});
  if (refused) return refused;
  if (!writer?.device) return json(401, {ok: false, error: 'signed out'});
  const body = await request.json().catch(() => null);
  if (!body || typeof body.do !== 'string') return json(400, {ok: false, error: 'bad body'});
  if (['begin', 'commit'].includes(body.do) && !(await agreed(env, account.id, 'store', versions))) return json(403, {ok: false, error: 'no consent'});
  // Why (2 Jan 2027): signing out and in makes this computer another device; a drop need not wait seven days for one that is signed out. The list is ours, never the caller's.
  const signedIn = body.do === 'drop' ? (await env.STATS.prepare('SELECT id FROM devices WHERE account = ?').bind(account.id).all()).results.map(row => row.id) : undefined;
  return storeOf(env, account.id).fetch('https://store/move', {method: 'POST', body: JSON.stringify({account: account.id, writer, versions, move: {...body, signedIn}})});
}
