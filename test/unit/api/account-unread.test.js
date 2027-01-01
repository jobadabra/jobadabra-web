// A database that did not answer is never read as "this computer has no account" by the routes the app ends a delete on (Why, 1 Jan 2027: it would drop a delete someone asked for).
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {address} from '../../../api/account-email.js';
import {lock} from '../../../api/ready-lock.js';
import {own} from '../../../api/hosted-state.js';
import {consent} from '../../../api/store-consent.js';
import {sync} from '../../../api/store-sync.js';
import {tokenFor} from '../../../shared/guard.js';
import {inbox, schedule} from '../../../shared/hosted.js';
import {register} from '../../../shared/install-proof.js';

const ROOT = new URL('../../../', import.meta.url);
function d1(folder) {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL(`${folder}/`, ROOT)).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(`${folder}/${file}`, ROOT), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => ({meta: {changes: Number(db.prepare(sql).run(...args).changes)}}),
    all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args) ?? null});
  return {db, prepare: sql => statement(sql), batch: async list => { for (const one of list) await one.run(); }};
}
const ONE = '11111111-2222-4333-8444-555555555555', SECRET = 'a'.repeat(64), now = new Date('2027-01-01T10:00:00Z');
const broken = (env, table) => ({...env, STATS: {...env.STATS, prepare: sql => { if (sql.includes(table)) throw new Error('D1_ERROR: gone'); return env.STATS.prepare(sql); }}});

async function world() {
  const env = {STORE: 'owner', STORE_OWNER_ACCOUNT: 'acc_a', STORE_SECRETS_SAVED: 'yes', STORE_KEK: 'k'.repeat(32), STATS_SALT: 'salt', HOSTED_ALWAYS_ON: 'on', HOSTED_KEK: 'kek',
    HOSTED_STATE: {head: async () => null}, STORE_KEYS: {}, STORE_FILES: {}, ACCOUNT_STORE: {}, STATS: d1('db/migrations'), RECORDS: d1('db/record-migrations')};
  const key = {'x-api-key': `JPF1.${ONE}.${await tokenFor(ONE, env, 'ai')}`, 'x-device-secret': SECRET};
  await register(new Request('https://x/api/install-proof', {method: 'POST', headers: key}), env, now);
  const ask = (method, body) => new Request('https://x/api', {method, headers: key, ...(body ? {body: JSON.stringify(body)} : {})});
  return {env, ask};
}
const ROUTES = {
  'GET /api/store/consent': [consent, 'GET'], 'PUT /api/store/consent': [consent, 'PUT', {kind: 'store', version: 1}], 'DELETE /api/store/consent': [consent, 'DELETE', {kind: 'store'}],
  'POST /api/store/sync': [(request, env) => sync(request, env), 'POST', {erase: true}],
  'GET /api/account/email': [address, 'GET'], 'PUT /api/account/email': [address, 'PUT', {email: 'a@example.com'}],
  'GET /api/hosted/schedule': [schedule, 'GET'], 'PUT /api/hosted/schedule off': [schedule, 'PUT', {on: false}],
  'GET /api/hosted/inbox': [inbox, 'GET'],
};
const NONE = {'GET /api/store/consent': 401, 'PUT /api/store/consent': 401, 'DELETE /api/store/consent': 401, 'POST /api/store/sync': 401, 'GET /api/account/email': 200,
  'GET /api/hosted/schedule': 200, 'PUT /api/hosted/schedule off': 200, 'GET /api/hosted/inbox': 200};

for (const [name, [route, method, body]] of Object.entries(ROUTES)) {
  test(`${name}: the account cannot be read -> 503, never "no account"`, async () => {
    const {env, ask} = await world();
    const answer = await route(ask(method, body), broken(env, 'FROM pro_devices d JOIN pro_accounts'), now);
    assert.equal(answer.status, 503);
    assert.equal((await answer.json()).ok, false);
  });
  if (NONE[name]) test(`${name}: a computer that really has no account is answered as before`, async () => {
    const {env, ask} = await world();
    assert.equal((await route(ask(method, body), env, now)).status, NONE[name]);
  });
}

test('the computer\'s own secret cannot be read -> 503 where a proof is needed', async () => {
  for (const name of ['GET /api/store/consent', 'DELETE /api/store/consent', 'POST /api/store/sync']) {
    const [route, method, body] = ROUTES[name], {env, ask} = await world();
    assert.equal((await route(ask(method, body), broken(env, 'SELECT hash FROM install_proof'), now)).status, 503, name);
  }
});

// The send lock (api/ready-lock.js): an unreadable account permits nothing and claims nothing.
const LINK = 'https://jobs.example/1', ATTEMPT = '0a1b2c3d-0000-4000-8000-000000000001';
const rows = (env, table) => env.STATS.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const noAccount = env => broken(env, 'FROM pro_devices d JOIN pro_accounts');

test('send lock: an unreadable account gives no take, no permit and no answer, only "later"', async () => {
  const {env} = await world();
  assert.deepEqual(await lock(noAccount(env), ONE, {do: 'take', job: 'j1'}, now), {status: 503, body: {ok: false, error: 'later'}});
  assert.equal(rows(env, 'ready_locks'), 0);
  const {turn} = (await lock(env, ONE, {do: 'take', job: 'j1'}, now)).body;
  for (const given of [{do: 'send', job: 'j1', turn, attempt: ATTEMPT, urlKey: LINK, person: true}, {do: 'send', job: 'j1', turn, attempt: ATTEMPT, urlKey: LINK}, {do: 'send', job: 'j1', turn, attempt: ATTEMPT, person: true}, {do: 'send', job: 'j1', turn, attempt: ATTEMPT}, {do: 'answer', job: 'j1', sent: false, urlKey: LINK}, {do: 'here'}]) {
    assert.deepEqual(await lock(noAccount(env), ONE, given, now), {status: 503, body: {ok: false, error: 'later'}}, given.do);
  }
  assert.equal(rows(env, 'ready_attempts'), 0);
  assert.equal((await lock(env, ONE, {do: 'send', job: 'j1', turn, attempt: ATTEMPT, urlKey: LINK}, now)).status, 200, 'really no account: as before');
});

test('send lock: a word about a press in the person\'s own browser is not taken as done while the account cannot be read', async () => {
  const {env} = await world();
  const said = await lock(noAccount(env), ONE, {do: 'told', job: 'j1', chrome: true, urlKey: LINK}, now);
  assert.equal(said.status, 503, 'the app keeps the word and says it again');
  assert.equal((await lock(env, ONE, {do: 'told', job: 'j1', chrome: true, urlKey: LINK}, now)).status, 200);
});

// The released app ignores `everything` and says "deleted" on ok, so an unread account is never ok, whatever else was removed.
test('DELETE /api/hosted/data: account unread but applications removed -> 503, and the next try deletes the rest', async () => {
  const {env, ask} = await world();
  const wipe = () => ask('DELETE', {});
  env.STATS.db.prepare("INSERT INTO ready_attempts (install, session, job, attempt, batch, at) VALUES (?, 'computer', 'j1', 'a', '', ?)").run(ONE, now.toISOString());
  const answer = await own(wipe(), noAccount(env), now);
  assert.equal(answer.status, 503);
  assert.equal((await answer.json()).ok, false);
  assert.equal((await own(wipe(), env, now)).status, 401, 'really no account, nothing left: as before');
});
