// A database that did not answer is never read as "this computer has no account" by the routes the app ends a delete on (Why, 1 Jan 2027: it would drop a delete someone asked for).
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {address} from '../../../api/account-email.js';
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
  return {db, prepare: sql => statement(sql)};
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
