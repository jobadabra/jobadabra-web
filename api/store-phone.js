// An allowed iPhone reads Focus, Jobs and Applying from its account's store, read only (spec "The phone's read path"):
// GET /api/phone/store?after=rev (the phone's secret) -> {ok, store, rev, full, made, language, items}. A trusted computer gives or takes that view: PUT /api/app/phone/store {id, allow, store?}.
// GET /api/store/focus?tz= (the phone's secret) -> {ok, rev, items}: Focus worked out from the account's records, through the same gates (shared/store/phone-focus.js).
// POST /api/phone/act {opId, job, what, of?, when?, notes?} (the phone's secret) -> {ok, rev}: the presses of shared/store/act.js (`of`: the dismissal an undismiss takes back), only once the account has moved to this database.
// GET /api/store/job?app= (the phone's secret) -> {ok, job} | 404 'gone': one application's page, for a Focus row's open (shared/store/phone-job.js).
// A signed-in device's token does as a computer. `store` as in /api/store/sync: another one here is 409 "store changed". Giving a view without it never makes a computer the writer: an old computer could claim a store that was deleted and started again.
// Invariants: both STORE and PHONE_COPY are needed; only a phone already connected to a computer can be given the account's lists, and only by a trusted computer or a signed-in device of the account;
// the phone is looked up again after the read, so one disconnected meanwhile gets nothing; the locked copy (phone-copy.js) is not touched. Guard: test/unit/api/store-phone.test.js.
import {readAccount} from '../shared/pro.js';
import {agreed, VERSIONS} from '../shared/store/consent.js';
import {hasStore, storeOf} from '../shared/store/place.js';
import {copyOn, phoneOf} from './phone-copy.js';
import {live} from './phone-live.js';
import {caller} from './store-sync.js';
import {mayUseStore, storeOpen} from '../shared/store/gate.js';

const json = (status, body) => Response.json(body, {status, headers: {'cache-control': 'no-store'}});
const MAX_PRESS = 80_000;   // interview notes: NOTES_MAX characters (shared/store/act.js), escaped as JSON
const ask = (env, account, body) => storeOf(env, account).fetch('https://store/phone', {method: 'POST', body: JSON.stringify({account, ...body})});

// Why (PR 952): the phone's read and press go through one set of gates, so they cannot drift apart. -> {row, account} or {refused}.
async function phoneCaller(request, env, now, method) {
  const no = (status, error) => ({refused: json(status, {ok: false, error})});
  if (!storeOpen(env) || !['on', 'owner'].includes(env.PHONE_COPY)) return no(404, 'not found');
  if (request.method !== method) return no(405, `Use ${method}`);
  if (!hasStore(env) || !env.STORE_KEYS || !env.RECORDS || !env.STATS) return no(503, 'later');
  const row = await phoneOf(env, request, now);
  if (!row) return no(410, 'disconnected');
  if (!copyOn(env, row.install)) return no(404, 'not found');
  if (!row.allowed_at) return no(403, 'not allowed');
  let account;
  try { account = await readAccount(env, row.install); } catch { return no(503, 'later'); }
  if (!account || !mayUseStore(env, account.id)) return no(403, 'not allowed');
  return {row, account};
}

// POST /api/phone/act {opId, job, what, of, when, notes}: one press, written by the account's own object.
async function press(request, env, now, versions) {
  const {row, account, refused} = await phoneCaller(request, env, now, 'POST');
  if (refused) return refused;
  const text = await request.text().catch(() => '');
  let given;
  try { given = text.length <= MAX_PRESS ? JSON.parse(text) : null; } catch { given = null; }
  if (!given || typeof given !== 'object') return json(400, {ok: false, error: 'bad body'});
  const {opId, job, what, of, when, notes} = given;
  let answer, body;
  try {
    // As the read: a job Always on found may be on the list and in no record yet. null when that lookup fails, so presses on records still go.
    const found = await live(env, row.install, '', now).then(said => said.jobs ?? [], error => { console.error(`found jobs not read: ${error.message}`); return null; });
    answer = await ask(env, account.id, {acting: {phone: row.id, opId, job, what, of, when, notes, found}, versions});
    body = await answer.json();
  } catch (error) {
    console.error(`phone press not written: ${error.message}`);
    return json(503, {ok: false, error: 'later'});
  }
  return json(answer.status, body);   // written already: a phone disconnected meanwhile is still told so, and the answer holds nothing of the account's
}

// GET /api/app/phone/apply -> the iPhone's waiting Apply presses; POST one of {ready}, {claim, at}, {answer, at, result} (shared/store/phone-apply.js). A signed-in device only.
async function computer(request, env, versions) {
  const {account, writer, refused} = await caller(request, env, request.method === 'GET' ? 'GET' : 'POST', {devices: true});
  if (refused) return refused;
  if (!['on', 'owner'].includes(env.PHONE_COPY) || !hasStore(env) || !writer?.device) return json(404, {ok: false});
  let asked = {list: true};
  if (request.method !== 'GET') {
    const text = await request.text().catch(() => '');
    try { asked = text.length <= 1000 ? JSON.parse(text) : null; } catch { asked = null; }
    if (!asked || typeof asked !== 'object' || asked.list !== undefined) return json(400, {ok: false, error: 'bad body'});
  }
  try {
    const answer = await ask(env, account.id, {applying: asked, writer, versions});
    return json(answer.status, await answer.json());
  } catch (error) {
    console.error(`phone apply not answered: ${error.message}`);
    return json(503, {ok: false, error: 'later'});
  }
}

export async function phoneStore(request, env, now = new Date(), versions = VERSIONS) {
  const url = new URL(request.url);
  if (url.pathname === '/api/app/phone/store') return give(request, env, versions);
  if (url.pathname === '/api/app/phone/apply') return computer(request, env, versions);
  if (url.pathname === '/api/phone/act') return press(request, env, now, versions);
  const {row, account, refused} = await phoneCaller(request, env, now, 'GET');
  if (refused) return refused;
  const focus = url.pathname === '/api/store/focus', app = url.pathname === '/api/store/job' ? (url.searchParams.get('app') || '').slice(0, 200) : '';
  if (url.pathname === '/api/store/job' && !app) return json(400, {ok: false, error: 'bad request'});
  let answer, body;
  try {
    const found = app ? {job: app} : focus ? {focus: {tz: (url.searchParams.get('tz') || '').slice(0, 60), now: now.getTime()}} : (await live(env, row.install, '', now, {posting: true})).jobs ?? [];
    answer = await ask(env, account.id, {read: {phone: row.id, after: focus || app ? '' : url.searchParams.get('after') || '', found}, versions});
    body = await answer.json();
    if (focus && body.ok) body = {ok: true, rev: body.rev, items: body.items, ...(body.board && {board: body.board})};
  } catch (error) {
    console.error(`phone store not read: ${error.message}`);
    return json(503, {ok: false, error: 'later'});
  }
  return await phoneOf(env, request, now) ? json(answer.status, body) : json(410, {ok: false, error: 'disconnected'});
}

// A computer gives the view of a phone it connected itself. A signed-in device (the only one that may write once the account has moved) gives it for a phone any computer of the account connected.
async function give(request, env, versions) {
  const {account, install, writer, refused} = await caller(request, env, 'PUT', {devices: true});
  if (refused) return refused;
  const device = !!writer?.device;
  if (!device && !copyOn(env, install)) return json(404, {ok: false});
  const {id, allow, store} = await request.json().catch(() => ({})) || {};
  if (typeof id !== 'string' || !id || typeof allow !== 'boolean' || (store !== undefined && (typeof store !== 'string' || !store))) return json(400, {ok: false, error: 'bad body'});
  // Taking it back needs no yes and no connected phone; giving needs both.
  if (allow) {
    if (!(await agreed(env, account.id, 'store', versions))) return json(403, {ok: false, error: 'no consent'});
    const phone = await (device
      ? env.STATS.prepare('SELECT p.install FROM phones p JOIN pro_devices d ON d.install = p.install WHERE p.id = ? AND d.account = ? AND p.allowed_at IS NOT NULL').bind(id, account.id)
      : env.STATS.prepare('SELECT install FROM phones WHERE id = ? AND install = ? AND allowed_at IS NOT NULL').bind(id, install)).first();
    if (!phone) return json(409, {ok: false, error: 'not connected'});
    if (device && !copyOn(env, phone.install)) return json(404, {ok: false});
  }
  return ask(env, account.id, {writer, phone: id, allow, known: allow ? store : undefined, versions});   // taking back is never refused for an old id
}
