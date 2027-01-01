// "Prepare this job" with the computer off (off): POST /api/store/prepare/job {job} starts one run, GET /api/store/prepare/job?job= says where it stands. /api/store/prepare/fill: the one press (prepares first if needed, then fills the form, never sends it). POST /api/store/prepare/answers {job, answers: [{label, value}]}: keeps what the person typed and fills the form again. GET /api/store/prepare/documents: the CV and letter made. `job` is the app's 8-character code of the job, the id
// the phone's lists already carry. Who may ask: an allowed iPhone of the account that has a computer's view of the lists (its own secret), or a computer of the account (its proof).
// -> {ok, state, reason} | {ok: false, error}. state: started | running | ready | waits | skipped | none | on-computer | applied | closed. error: off | no consent | no such job | daily limit | runner | ...
// Invariants: off unless PREPARE_JOBS is "owner", the store is on and a runner is bound; the account comes only from the proof; nothing is sent to any employer. Guard: test/unit/api/prepare-job.test.js.
import {readAccount} from '../shared/pro.js';
import {VERSIONS} from '../shared/store/consent.js';
import {MOST_FIELDS, VALUE_MAX} from '../shared/store/fill-run.js';
import {hasStore, storeOf} from '../shared/store/place.js';
import {copyOn, phoneOf} from './phone-copy.js';
import {jobState, prepareJob} from './store-prepare.js';
import {caller} from './store-sync.js';

const json = (status, body) => Response.json(body, {status, headers: {'cache-control': 'no-store'}});
const STATUS = {off: 404, 'no consent': 403, 'no such job': 404, 'two jobs share this code': 409, 'no such question': 409, 'not filled': 409, busy: 409, full: 507, 'daily limit': 429, runner: 503};
const said = got => json(got.ok ? 200 : STATUS[got.error] || 400, got);
const isAnswer = each => typeof each?.label === 'string' && each.label.length <= 300 && typeof each.value === 'string' && each.value.length <= VALUE_MAX;

// The phone's account, only while a computer has given this phone the view of the account's lists. -> {account} or {refused}.
async function fromPhone(request, env, now, versions) {
  const row = await phoneOf(env, request, now);
  if (!row) return {refused: json(410, {ok: false, error: 'disconnected'})};
  if (!copyOn(env, row.install) || !row.allowed_at) return {refused: json(403, {ok: false, error: 'not allowed'})};
  let account;
  try { account = await readAccount(env, row.install); } catch { return {refused: json(503, {ok: false, error: 'later'})}; }
  if (!account || account.id !== env.STORE_OWNER_ACCOUNT) return {refused: json(403, {ok: false, error: 'not allowed'})};
  const viewed = await storeOf(env, account.id).fetch('https://store/phone', {method: 'POST', body: JSON.stringify({account: account.id, allowed: row.id, versions})});
  return (await viewed.json()).allowed ? {account} : {refused: json(403, {ok: false, error: 'not allowed'})};
}

export async function prepareJobRoute(request, env, now = new Date(), versions = VERSIONS) {
  const path = new URL(request.url).pathname, answers = path.endsWith('/answers'), kind = path.endsWith('/fill') || answers ? 'fill' : 'prepare', documents = path.endsWith('/documents');
  if (env.PREPARE_JOBS !== 'owner' || env.STORE !== 'owner' || !env.PREPARE_RUNNER || !hasStore(env) || !env.RECORDS || !env.STATS) return json(404, {ok: false, error: 'off'});
  if (!(documents ? ['GET'] : answers ? ['POST'] : ['GET', 'POST']).includes(request.method)) return json(405, {ok: false});
  const phone = (request.headers.get('authorization') || '').startsWith('Bearer JPH1.');
  const who = phone ? await fromPhone(request, env, now, versions) : await caller(request, env, request.method);
  if (who.refused) return who.refused;
  const body = request.method === 'GET' ? null : await request.json().catch(() => null);
  const code = body ? body.job : new URL(request.url).searchParams.get('job');
  if (typeof code !== 'string' || !/^[0-9a-f]{8}$/.test(code)) return json(400, {ok: false, error: 'bad body'});
  if (request.method === 'GET') return said(await jobState(env, who.account.id, {code}, versions, documents ? 'documents' : kind === 'fill' ? 'fill-state' : 'state'));
  if (answers && !(Array.isArray(body.answers) && body.answers.length && body.answers.length <= MOST_FIELDS && body.answers.every(isAnswer))) return json(400, {ok: false, error: 'bad body'});
  return said(await prepareJob(env, who.account.id, {code}, versions, kind, answers ? body.answers.map(({label, value}) => ({label, value})) : undefined));
}
