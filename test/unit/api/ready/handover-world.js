// The made-up account the handover and send tests play on: the computer's route, our server's hold, and the store object (stood in, or the real one). Used by ready-send-gaps.test.js.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {ready} from '../../../../api/ready.js';
import {claimForComputer, finishJob, sendJob, startJob, stepJob} from '../../../../api/ready-handover.js';
import {ME, SITE, keyOf, later, now, trial} from './held-trial.js';
import * as sent from '../../../../shared/store/sent.js';
import {agree, VERSIONS} from '../../../../shared/store/consent.js';
import {AccountStoreObject} from '../../../../shared/store/object.js';
import {d1} from './ready-world.js';

export const ACC = 'acc_me', URL_KEY = 'jobs.example/1', MY_SECOND = '33333333-2222-4333-8444-555555555555';
export const A = '11111111-aaaa-4bbb-8ccc-000000000001', B = '11111111-aaaa-4bbb-8ccc-000000000002';

/** The store object's `handover` answers: a store id, when a computer was last seen, and one claim per job. */
export function storeObject() {
  const s = {id: 'store-1', seen: '', claims: new Map(), holders: new Map(), consent: true, down: false, asked: []};
  const reply = (status, body) => new Response(JSON.stringify(body), {status});
  const handover = ({claim, finish, notSent, held, here, known}, at) => {
    if (!s.consent) return reply(403, {ok: false, error: 'no consent'});
    const say = got => reply(200, {...got, store: s.id});
    if (known && known !== s.id && !finish && !notSent) return reply(409, {ok: false, error: 'store changed', store: s.id});
    if (claim) { const who = `${claim.writer} ${claim.attempt}`; if (s.claims.has(claim.urlKey) && !(claim.by === 'person' && s.claims.get(claim.urlKey) === 'not_sent') && !(s.holders.get(claim.urlKey) === who && s.claims.get(claim.urlKey) === 'claimed')) return say({ok: false, state: s.claims.get(claim.urlKey)}); s.claims.set(claim.urlKey, 'claimed'); s.holders.set(claim.urlKey, who); return say({ok: true, claim: 'claim-1'}); }
    if (finish) { if (finish.state === 'failed_before_send') s.claims.delete(finish.urlKey); else s.claims.set(finish.urlKey, finish.state); return say({ok: true}); }
    if (notSent) { s.claims.set(notSent.urlKey, 'not_sent'); return say({ok: true}); }
    if (held) return say({ok: true, held: null});
    if (here) s.seen = at;
    return say({ok: true, lastSeen: s.seen});
  };
  s.binding = {jurisdiction: () => ({idFromName: name => name, get: () => ({fetch: async (_url, options) => {
    const body = JSON.parse(options.body);
    if (body.where && !s.down) return Response.json({ok: true, state: 'mac'});   // not moved (api/ready-lock.js movedRefusal); not a handover question
    s.asked.push(body);
    if (s.down) throw new Error('the store did not answer');
    return handover(body, s.clock);
  }})})};
  return s;
}

export function world(list = '') {
  const store = storeObject(), records = d1();
  records.db.exec(readFileSync(new URL('../../../../db/record-migrations/0001_store_records.sql', import.meta.url), 'utf8'));
  records.db.exec(readFileSync(new URL('../../../../db/record-migrations/0002_sent_key.sql', import.meta.url), 'utf8'));
  records.db.exec(readFileSync(new URL('../../../../db/record-migrations/0003_sent_attempt.sql', import.meta.url), 'utf8'));
  records.db.exec(readFileSync(new URL('../../../../db/record-migrations/0004_sent_call.sql', import.meta.url), 'utf8'));
  records.db.exec(readFileSync(new URL('../../../../db/record-migrations/0005_sent_presses.sql', import.meta.url), 'utf8'));
  const w = trial(list, {STORE: 'owner', STORE_SENDS: 'on', STORE_OWNER_ACCOUNT: ACC, ACCOUNT_STORE: store.binding, RECORDS: records, SENT_KEY: 'k'.repeat(40)});
  w.e.STATS.db.exec('DELETE FROM pro_devices');
  w.e.STATS.db.prepare("INSERT OR IGNORE INTO pro_accounts (id, email_hash, email, plan, status, created_at) VALUES (?, 'h', 'a@example.com', 'pro', 'active', 'x')").run(ACC);
  for (const install of [ME, MY_SECOND]) w.e.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, ?, 'x', 'x')").run(install, ACC);
  return Object.assign(w, {store, records});
}
export const mac = async (w, body, at = now, install = ME) => {
  w.store.clock = at.toISOString();
  const response = await ready(new Request(`${SITE}/api/ready/lock`, {method: 'POST', headers: await keyOf(install), body: JSON.stringify(body.do === 'here' ? body : {job: 'j1', ...body})}), w.e, at);
  return {status: response.status, ...(await response.json())};
};
/** The computer said it was there at `now`; the server takes the job `after` minutes later. -> the server's hold, with `at` */
export async function held(w, after = 4) {
  await mac(w, {do: 'here'});
  const at = later(after), hold = await startJob(w.e, ACC, 'j1', 'run-1', at);
  return {...hold, at};
}
export const send = (w, hold, at = hold.at, attempt = A) => sendJob(w.e, ACC, 'j1', {turn: hold.turn, store: hold.store, urlKey: URL_KEY, attempt}, at);
export const ledger = w => w.records.db.prepare('SELECT state FROM sent_jobs').all().map(row => row.state);
/** A computer's Send, as the app asks it: take the job, then `send` with the job's link key. */
export async function press(w, install, attempt, extra = {}, at = now) {
  const {turn} = await mac(w, {do: 'take'}, at, install);
  return mac(w, {do: 'send', turn, attempt, urlKey: URL_KEY, ...extra}, at, install);
}
// The same calls against the account's real store object, not the stand-in above (it knows nothing of who holds a claim): a route asking for something the object does not answer refuses every Send that names its job.
/** Runs `work(w, store)` with the real object. `store.state()` is its claim on the one job; `store.lose(kind, times)` carries out the next `claim`s or `finish`es and loses their answers. */
export async function withRealStore(work, list) {
  const w = world(list), before = VERSIONS.store, objects = new Map(), lost = {};
  let db;
  const bucket = () => { const m = new Map(); return {get: async n => (m.has(n) ? {arrayBuffer: async () => m.get(n).slice().buffer} : null), put: async (n, bytes) => { m.set(n, new Uint8Array(bytes)); return {}; },
    head: async n => (m.has(n) ? {} : null), delete: async n => { m.delete(n); }, list: async () => ({objects: []})}; };
  const storage = () => { db = new DatabaseSync(':memory:'); const own = db; return {sql: {exec: (q, ...v) => { const s = own.prepare(q); const rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return {toArray: () => rows.map(row => ({...row}))}; }},
    transactionSync: work => work(), deleteAll: async () => {}}; };
  Object.assign(w.e, {STORE_KEYS: bucket(), STORE_FILES: bucket(), STORE_KEK: 'k'.repeat(32), STORE_SECRETS_SAVED: 'yes', ACCOUNT_STORE: {jurisdiction: () => ({idFromName: name => name, get: id => {
    if (!objects.has(id)) objects.set(id, new AccountStoreObject({storage: storage()}, w.e));
    return {fetch: async (url, init) => {
      const kind = Object.keys(lost).find(one => lost[one] > 0 && JSON.parse(init.body)[one]), answer = await objects.get(id).fetch(new Request(url, init));
      if (!kind) return answer;
      lost[kind] -= 1;
      throw new Error('the answer was lost');
    }};
  }})}});
  VERSIONS.store = 1;   // nobody can say yes while no screen shows the words
  try {
    await agree(w.e, {account: ACC, install: ME, kind: 'store', version: 1});
    await work(w, {state: () => db.prepare('SELECT state FROM sends').all().map(row => row.state), lose: (kind, times = 1) => { lost[kind] = times; }});
  } finally { VERSIONS.store = before; }
}
export const stats = w => w.e.STATS.db.prepare('SELECT install, state, ended FROM ready_attempts ORDER BY install').all().map(row => [row.install.startsWith('@') ? 'server' : 'computer', row.state, row.ended]);
export const all = (w, store) => [ledger(w), store.state(), stats(w)];
export const C = '11111111-aaaa-4bbb-8ccc-000000000003';
