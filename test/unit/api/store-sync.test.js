// The server store's route (api/store-sync.js) with the real object behind it (shared/store/object.js): switched off, then every gate in turn, then push, pull and delete.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {sync, writerOf} from '../../../api/store-sync.js';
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
// Each computer's own writer identity (made from its install number here, only so that two installs are two writers).
const writerHeaders = install => ({'x-store-writer': install.replaceAll('-', ''), 'x-store-writer-secret': install.replaceAll('-', '').repeat(2)});
async function request(env, install, body, path = '/api/store/sync', secret = SECRET) {
  return new Request(`https://x${path}`, {method: 'POST', headers: {'x-api-key': `JPF1.${install}.${(await tokenFor(install, env, 'ai')).split('.').at(-1)}`, 'x-device-secret': secret, ...writerHeaders(install)}, body: body && JSON.stringify(body)});
}
const call = async (env, body, install = ONE, versions = words, secret = SECRET) => {
  const answer = await sync(await request(env, install, body, '/api/store/sync', secret), env, versions);
  return {status: answer.status, ...await answer.json()};
};
const yes = env => agree(env, {account: 'acc_a', install: ONE, kind: 'store', version: 1}, new Date(), words);
const screen = {v: 1, at: '2026-12-31', flagged: 0, stored: false};
const op = {opId: 'op-000001', table: 'texts', id: 'profile', base: 0, set: {markdown: 'Secret Profile', screen}};

test('as shipped the route is not there, and nothing is touched', async () => {
  const {env, objects} = await world();
  for (const STORE of ['off', undefined]) assert.equal((await call({...env, STORE}, {ops: [op]})).status, 404);
  assert.equal(objects.size, 0);
  assert.equal(env.STORE_KEYS.held.size, 0);
});

test('every gate: bindings, proof, the owner\'s account, consent, approved words, saved secrets', async () => {
  const {env, objects} = await world();
  assert.equal((await call({...env, STORE_KEYS: undefined}, {})).error, 'not set up');
  assert.equal((await call(env, {}, ONE, words, 'b'.repeat(64))).status, 401);
  assert.equal((await call({...env, STORE_OWNER_ACCOUNT: 'acc_b'}, {})).status, 404);
  assert.equal((await call(env, {ops: [op]})).error, 'no consent');
  await yes(env);
  assert.equal((await call(env, {ops: [op]}, ONE, VERSIONS)).error, 'no consent');   // the shipped versions are 0
  assert.equal(objects.size, 0);
  env.STORE_SECRETS_SAVED = 'no';   // on the Worker's own env, which the object shares
  assert.equal((await call(env, {ops: [op]})).status, 503);
  assert.equal(env.STORE_KEYS.held.size, 0);
});

test('the first computer pushes and pulls; a second one is not trusted by signing in', async () => {
  const {env} = await world();
  await yes(env);
  const first = await call(env, {ops: [op]});
  assert.deepEqual([first.status, first.results[0].status, first.changes[0].data.markdown, first.more], [200, 'ok', 'Secret Profile', false]);
  assert.equal((await call(env, {since: first.rev})).changes.length, 0);
  assert.equal((await call(env, {since: 0}, TWO)).status, 409);
  assert.equal((await call(env, {erase: true}, TWO)).status, 409);
  assert.equal((await call(env, {since: 0})).status, 200);   // the refused computer took nothing back
});

test('a sync overtaken by a deletion rebuilds nothing', async () => {
  const {env, objects} = await world();
  await yes(env);
  await call(env, {ops: [op]});
  const writer = await writerOf(await request(env, ONE, null));
  const object = objects.get('acc_a'), ask = body => object.fetch(new Request('https://store/sync', {method: 'POST', body: JSON.stringify({account: 'acc_a', writer, versions: words, ...body})}));
  // Both have passed the route's own checks: the deletion is first in turn, the sync behind it.
  const [deleted, late] = await Promise.all([ask({erase: true}), ask({ops: [{...op, opId: 'op-000009'}]})]);
  assert.deepEqual([deleted.status, late.status], [200, 403]);
  assert.equal(env.STORE_KEYS.held.size, 0);
});

test('deleting takes the yes back, destroys the key and empties the store', async () => {
  const {env} = await world();
  await yes(env);
  await call(env, {ops: [op]});
  assert.equal((await call(env, {erase: true})).status, 200);
  assert.equal(env.STORE_KEYS.held.size, 0);
  assert.equal((await call(env, {ops: [op]})).error, 'no consent');
});

test('prepare_inputs is replaced whole, never merged', async () => {
  const {env} = await world();
  await yes(env);
  const set = value => ({table: 'settings', id: 'prepare_inputs', base: 0, set: {...value, screen}});
  await call(env, {ops: [{...set({cv: 'one', cvHash: 'h1', known: 'x'}), opId: 'op-000002'}]});
  const after = await call(env, {ops: [{...set({cv: 'two', cvHash: 'h2'}), opId: 'op-000003'}]});
  assert.deepEqual(after.changes.find(c => c.table === 'settings').data, {cv: 'two', cvHash: 'h2', screen});
});

test('the Profile is kept as written, with no mark; private form answers never', async () => {
  const {env} = await world();
  await yes(env);
  const text = (n, id, set) => ({opId: `op-s${String(n).padStart(6, '0')}`, table: 'texts', id, base: 0, set});
  const {results, changes} = await call(env, {ops: [text(1, 'profile', {markdown: 'x'}), text(2, 'sensitive', {health: 'x'})]});
  assert.deepEqual(results.map(r => [r.status, r.why]), [['ok', undefined], ['refused', 'not kept']]);
  assert.deepEqual(changes.map(c => c.id), ['profile']);
});

// An export "with keys" carries the install number and the device secret, so a second computer passes every account check. Its writer identity is not in the export.
test('two computers from one export (one install, one device secret, two writers): the second one gets "taken" and changes nothing', async () => {
  const {env} = await world();
  await yes(env);
  const as = async (writer, body) => {
    const made = await request(env, ONE, body);
    for (const [name, value] of Object.entries(writer)) value === null ? made.headers.delete(name) : made.headers.set(name, value);
    const answer = await sync(made, env, words);
    return {status: answer.status, ...await answer.json()};
  };
  const first = writerHeaders(ONE), copy = writerHeaders(TWO);
  const made = await as(first, {ops: [op]});
  assert.equal(made.status, 200);
  for (const writer of [copy, {...first, 'x-store-writer-secret': copy['x-store-writer-secret']}, {'x-store-writer': null, 'x-store-writer-secret': null}, {...first, 'x-store-writer': 'short'}]) {
    for (const body of [{ops: [{...op, opId: 'op-000002', base: 1, set: {markdown: 'From the copy', screen}}]}, {since: 0}, {erase: true}]) {
      const answer = await as(writer, body);
      assert.deepEqual([answer.status, answer.error, answer.changes], [409, 'taken', undefined]);
    }
  }
  const still = await as(first, {since: 0});
  assert.deepEqual([still.store, still.changes.map(one => one.data.markdown)], [made.store, ['Secret Profile']]);
});
