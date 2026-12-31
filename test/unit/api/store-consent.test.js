// The consent route (api/store-consent.js): closed by default, one yes per kind, and taking it back removes what was kept on it.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {consent} from '../../../api/store-consent.js';
import {sync} from '../../../api/store-sync.js';
import {read, write} from '../../../shared/hosted-storage.js';
import {tokenFor} from '../../../shared/guard.js';
import {register} from '../../../shared/install-proof.js';
import {agree, VERSIONS} from '../../../shared/store/consent.js';
import {AccountStoreObject} from '../../../shared/store/object.js';

const ROOT = new URL('../../../', import.meta.url);
function d1(folder) {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL(`${folder}/`, ROOT)).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(`${folder}/${file}`, ROOT), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => ({meta: {changes: Number(db.prepare(sql).run(...args).changes)}}),
    all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args) ?? null});
  return {db, prepare: sql => statement(sql)};
}
function bucket() {
  const held = new Map();
  return {held, get: async n => (held.has(n) ? {arrayBuffer: async () => held.get(n).slice().buffer} : null),
    put: async (n, bytes, {onlyIf} = {}) => { if (onlyIf && held.has(n)) return null; held.set(n, new Uint8Array(bytes)); return {}; },
    head: async n => (held.has(n) ? {} : null), delete: async n => { held.delete(n); }, list: async () => ({objects: []})};
}
function storage() {
  const db = new DatabaseSync(':memory:');
  return {db, sql: {exec: (q, ...v) => { const s = db.prepare(q); const rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return {toArray: () => rows.map(r => ({...r}))}; }},
    transactionSync: work => work(), deleteAll: async () => { for (const {name} of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) db.exec(`DROP TABLE ${name}`); }};
}
const kv = () => { const m = new Map(); return {get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); }}; };
const ONE = '11111111-2222-4333-8444-555555555555', TWO = '99999999-2222-4333-8444-555555555555';
const SECRET = 'a'.repeat(64), words = {store: 1, sensitive: 1, sending: 0};

async function world() {
  const env = {STORE: 'owner', STORE_OWNER_ACCOUNT: 'acc_a', STORE_SECRETS_SAVED: 'yes', STORE_KEK: 'k'.repeat(32), STATS_SALT: 'salt', WAITLIST: kv(),
    STATS: d1('db/migrations'), RECORDS: d1('db/record-migrations'), STORE_KEYS: bucket(), STORE_FILES: bucket()};
  const objects = new Map();
  env.ACCOUNT_STORE = {jurisdiction: where => { assert.equal(where, 'eu'); return {idFromName: name => name, get: id => {
    if (!objects.has(id)) objects.set(id, new AccountStoreObject({storage: storage()}, env));
    return {fetch: (url, init) => objects.get(id).fetch(new Request(url, init))};
  }}; }};
  env.STATS.db.prepare("INSERT INTO pro_accounts (id, email_hash, email, created_at, plan) VALUES ('acc_a', 'h', 'a@example.com', 'x', 'pro')").run();
  for (const install of [ONE, TWO]) {
    env.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, 'acc_a', 'x', 'x')").run(install);
    assert.equal((await register(await request(env, install, null, '/api/install-proof'), env)).status, 200);
  }
  return {env, objects};
}
async function request(env, install, body, path = '/api/store/sync', secret = SECRET) {
  return new Request(`https://x${path}`, {method: 'POST', headers: {'x-api-key': `JPF1.${install}.${(await tokenFor(install, env, 'ai')).split('.').at(-1)}`, 'x-device-secret': secret}, body: body && JSON.stringify(body)});
}
const call = async (env, body, install = ONE, versions = words, secret = SECRET) => {
  const answer = await sync(await request(env, install, body, '/api/store/sync', secret), env, versions);
  return {status: answer.status, ...await answer.json()};
};
const yes = env => agree(env, {account: 'acc_a', install: ONE, kind: 'store', version: 1}, new Date(), words);
const screen = {v: 1, at: '2026-12-31', flagged: 0, stored: false};
const op = {opId: 'op-000001', table: 'texts', id: 'profile', base: 0, set: {markdown: 'Secret Profile', screen}};

const ask = async (env, method, body, versions = words, secret = SECRET) => {
  const base = await request(env, ONE, null, '/api/store/consent', secret);
  const answer = await consent(new Request(base.url, {method, headers: base.headers, body: body && JSON.stringify(body)}), env, new Date(), versions);
  return {status: answer.status, ...await answer.json()};
};
async function consentWorld() {
  const made = await world(), {env} = made;
  env.HOSTED_STATE = bucket();
  env.HOSTED_KEK = 'h'.repeat(64);
  await write(env, 'acc_a', 'config.json', new TextEncoder().encode(JSON.stringify({search: {role: 'sre'}, profile: 'with a health line'})));
  return made;
}
const hosted = async env => JSON.parse(new TextDecoder().decode(await read(env, 'acc_a', 'config.json')));

test('closed by default; a proven computer only; a yes to the words shown only', async () => {
  const {env} = await consentWorld();
  const closed = await ask({...env, STORE: 'off'}, 'GET');
  assert.deepEqual(closed.sensitive, {open: false, version: 0, agreed: false, agreedAt: ''});
  assert.equal((await ask({...env, STORE: 'off'}, 'PUT', {kind: 'sensitive', version: 1})).status, 404);
  assert.equal((await ask(env, 'GET', null, VERSIONS)).store.open, false, 'as shipped no words are shown');
  assert.equal((await ask(env, 'GET', null, words, 'b'.repeat(64))).status, 401);
  assert.deepEqual([(await ask(env, 'PUT', {kind: 'sensitive', version: 9})).status, (await ask(env, 'PUT', {kind: 'sending', version: 1})).status], [409, 400]);
});

test('sensitive stands alone, and taking it back removes the stored records and the hosted Profile, whatever the switch says', async () => {
  const {env} = await consentWorld();
  assert.equal((await ask(env, 'PUT', {kind: 'sensitive', version: 1})).status, 200, 'no yes to the store needed');
  assert.equal((await ask(env, 'GET')).sensitive.agreed, true);
  await ask(env, 'PUT', {kind: 'store', version: 1});
  await call(env, {ops: [{opId: 'op-c000001', table: 'texts', id: 'sensitive', base: 0, set: {health: 'x'}}]});
  assert.equal((await ask({...env, STORE: 'off'}, 'DELETE', {kind: 'sensitive'})).status, 200);
  assert.deepEqual(await hosted(env), {search: {role: 'sre'}, profile: ''});
  const left = await call(env, {});
  assert.deepEqual(left.changes.map(one => [one.id, one.deleted]), [['sensitive', true]]);
  assert.equal((await ask(env, 'GET')).sensitive.agreed, false);
});

test('a Profile is left alone when there was never a yes to sensitive details', async () => {
  const {env} = await consentWorld();
  await ask(env, 'PUT', {kind: 'store', version: 1});
  assert.equal((await ask(env, 'DELETE', {kind: 'store'})).status, 200);
  assert.equal((await hosted(env)).profile, 'with a health line');
});

test('taking the yes to the store back deletes the whole store in the same request, and a second try finishes a failed one', async () => {
  const {env} = await consentWorld();
  await ask(env, 'PUT', {kind: 'sensitive', version: 1});
  await ask(env, 'PUT', {kind: 'store', version: 1});
  await call(env, {ops: [{opId: 'op-c000002', table: 'texts', id: 'knowledge', base: 0, set: {markdown: 'made-up answer', screen}}]});
  assert.equal(env.STORE_KEYS.held.size > 0, true);
  const remove = env.STORE_KEYS.delete;
  env.STORE_KEYS.delete = async () => { throw new Error('bucket down'); };
  const failed = await ask({...env, STORE: 'off'}, 'DELETE', {kind: 'store'});
  assert.deepEqual([failed.status, failed.error], [503, 'later']);
  env.STORE_KEYS.delete = remove;
  assert.equal((await ask({...env, STORE: 'off'}, 'DELETE', {kind: 'store'})).status, 200);
  assert.equal(env.STORE_KEYS.held.size, 0);
  assert.equal((await ask(env, 'GET')).sensitive.agreed, false, 'taking back the store takes back that yes too');
  assert.equal((await hosted(env)).profile, '');
  await ask(env, 'PUT', {kind: 'store', version: 1});
  assert.deepEqual((await call(env, {})).changes, []);
});
