// POST /api/store/run {ops?, since?} | {save, part, ops, commit?, parts?} and /api/store/run/memory {after?} | the same save: a run on our server works in the account's database (shared/store/run.js).
// Invariants: the account comes from the run's own token (good while the run lasts), never from the body; the owner's account only, while Always on and the store are on; no current yes = 403 and
// nothing read or written. Guard: test/unit/api/store-run.test.js.
import {hostedOn, runOf} from '../shared/hosted.js';
import {agreed, VERSIONS} from '../shared/store/consent.js';
import {hasStore, storeOf} from '../shared/store/place.js';
import {MEMORY} from '../shared/store/run.js';
import {BODY_MAX, OPS_MAX} from './store-sync.js';
import {mayUseStore, storeOpen} from '../shared/store/gate.js';

const json = (status, body) => Response.json(body, {status, headers: {'cache-control': 'no-store'}});

export async function storeRun(request, env, now = new Date(), versions = VERSIONS) {
  if (!storeOpen(env) || !hostedOn(env)) return json(404, {ok: false});
  if (request.method !== 'POST') return json(405, {ok: false});
  if (!(hasStore(env) && env.STORE_KEYS && env.STORE_KEK && env.RECORDS && env.STATS)) return json(503, {ok: false, error: 'not set up'});
  let run;
  try { run = await runOf(env, request.headers.get('authorization'), now); } catch { return json(503, {ok: false, error: 'later'}); }
  if (!run) return json(401, {ok: false, error: 'unauthorized'});
  if (!mayUseStore(env, run.account)) return json(404, {ok: false});
  const text = await request.text();
  if (text.length > BODY_MAX) return json(413, {ok: false, error: 'too large'});
  let body;
  try { body = JSON.parse(text); } catch { return json(400, {ok: false, error: 'bad body'}); }
  const {ops = [], since = 0, save, part, parts, commit = false, after} = body || {};
  const numbered = save === undefined || ((!ops.length || (Number.isInteger(part) && part > 0)) && (!commit || (Number.isInteger(parts) && parts > 0)));
  const memory = new URL(request.url).pathname === '/api/store/run/memory';
  if (!Array.isArray(ops) || ops.length > OPS_MAX || !Number.isInteger(since) || typeof commit !== 'boolean' || (save !== undefined && typeof save !== 'string') || !numbered
    || (memory && save === undefined && ops.length) || (memory && ops.some(op => !MEMORY.includes(op?.table)))) return json(400, {ok: false, error: 'bad body'});
  if (!(await agreed(env, run.account, 'store', versions))) return json(403, {ok: false, error: 'no consent'});
  return storeOf(env, run.account).fetch('https://store/run', {method: 'POST', body: JSON.stringify({account: run.account, versions, runs: {memory, ops, since, save, part, parts, commit, after}})});
}
