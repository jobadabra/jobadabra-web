// An allowed iPhone reads Focus, Jobs and Applying from its account's store, read only (spec "The phone's read path"):
// GET /api/phone/store?after=rev (the phone's secret) -> {ok, store, rev, full, made, language, items}. A trusted computer gives or takes that view: PUT /api/app/phone/store {id, allow, store?}.
// GET /api/store/focus?tz= (the phone's secret) -> {ok, rev, items}: Focus worked out from the account's records, through the same gates (shared/store/phone-focus.js).
// `store` as in /api/store/sync: another one here is 409 "store changed". Giving a view without it never makes a computer the writer: an old computer could claim a store that was deleted and started again.
// Invariants: both STORE and PHONE_COPY are needed; only a phone already connected to a computer can be given the account's lists, and only by a trusted computer;
// the phone is looked up again after the read, so one disconnected meanwhile gets nothing; the locked copy (phone-copy.js) is not touched. Guard: test/unit/api/store-phone.test.js.
import {readAccount} from '../shared/pro.js';
import {agreed, VERSIONS} from '../shared/store/consent.js';
import {hasStore, storeOf} from '../shared/store/place.js';
import {copyOn, phoneOf} from './phone-copy.js';
import {live} from './phone-live.js';
import {caller} from './store-sync.js';

const json = (status, body) => Response.json(body, {status, headers: {'cache-control': 'no-store'}});
const ask = (env, account, body) => storeOf(env, account).fetch('https://store/phone', {method: 'POST', body: JSON.stringify({account, ...body})});

export async function phoneStore(request, env, now = new Date(), versions = VERSIONS) {
  const url = new URL(request.url);
  if (url.pathname === '/api/app/phone/store') return give(request, env, versions);
  if (env.STORE !== 'owner' || !['on', 'owner'].includes(env.PHONE_COPY)) return json(404, {ok: false, error: 'not found'});
  if (request.method !== 'GET') return json(405, {ok: false, error: 'Use GET'});
  if (!hasStore(env) || !env.STORE_KEYS || !env.RECORDS || !env.STATS) return json(503, {ok: false, error: 'later'});
  const row = await phoneOf(env, request, now);
  if (!row) return json(410, {ok: false, error: 'disconnected'});
  if (!copyOn(env, row.install)) return json(404, {ok: false, error: 'not found'});
  if (!row.allowed_at) return json(403, {ok: false, error: 'not allowed'});
  let account;
  try { account = await readAccount(env, row.install); } catch { return json(503, {ok: false, error: 'later'}); }
  if (!account || account.id !== env.STORE_OWNER_ACCOUNT) return json(403, {ok: false, error: 'not allowed'});
  const focus = url.pathname === '/api/store/focus';
  let answer, body;
  try {
    const found = focus ? {focus: {tz: (url.searchParams.get('tz') || '').slice(0, 60), now: now.getTime()}} : (await live(env, row.install, '', now)).jobs ?? [];
    answer = await ask(env, account.id, {read: {phone: row.id, after: focus ? '' : url.searchParams.get('after') || '', found}, versions});
    body = await answer.json();
    if (focus && body.ok) body = {ok: true, rev: body.rev, items: body.items};
  } catch (error) {
    console.error(`phone store not read: ${error.message}`);
    return json(503, {ok: false, error: 'later'});
  }
  return await phoneOf(env, request, now) ? json(answer.status, body) : json(410, {ok: false, error: 'disconnected'});
}

async function give(request, env, versions) {
  const {account, install, writer, refused} = await caller(request, env, 'PUT');
  if (refused) return refused;
  if (!copyOn(env, install)) return json(404, {ok: false});
  const {id, allow, store} = await request.json().catch(() => ({})) || {};
  if (typeof id !== 'string' || !id || typeof allow !== 'boolean' || (store !== undefined && (typeof store !== 'string' || !store))) return json(400, {ok: false, error: 'bad body'});
  // Taking it back needs no yes and no connected phone; giving needs both.
  if (allow) {
    if (!(await agreed(env, account.id, 'store', versions))) return json(403, {ok: false, error: 'no consent'});
    if (!await env.STATS.prepare('SELECT 1 AS x FROM phones WHERE id = ? AND install = ? AND allowed_at IS NOT NULL').bind(id, install).first()) return json(409, {ok: false, error: 'not connected'});
  }
  return ask(env, account.id, {writer, phone: id, allow, known: allow ? store : undefined, versions});   // taking back is never refused for an old id
}
