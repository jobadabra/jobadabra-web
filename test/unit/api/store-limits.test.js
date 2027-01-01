// What one account may ask of its store and keep in it (shared/store/limits.js), through the real routes and object. Everyone here is made up.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {file} from '../../../api/store-file.js';
import {sync} from '../../../api/store-sync.js';
import {tokenFor} from '../../../shared/guard.js';
import {register} from '../../../shared/install-proof.js';
import {agree} from '../../../shared/store/consent.js';
import {LIMITS, overLimit} from '../../../shared/store/limits.js';
import {AccountStoreObject} from '../../../shared/store/object.js';

const ROOT = new URL('../../../', import.meta.url);
function d1(folder) {
  const db = new DatabaseSync(':memory:');
  for (const one of readdirSync(new URL(`${folder}/`, ROOT)).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(`${folder}/${one}`, ROOT), 'utf8'));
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
  return {sql: {databaseSize: 0, exec: (q, ...v) => { const s = db.prepare(q); const rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return {toArray: () => rows.map(r => ({...r}))}; }},
    transactionSync: work => work(), deleteAll: async () => {}};
}
const ONE = '11111111-2222-4333-8444-555555555555', TWO = '99999999-2222-4333-8444-555555555555';
const SECRET = 'a'.repeat(64), words = {store: 1, sending: 0};

async function request(env, install, path, body) {
  const writer = install.replaceAll('-', '');
  return new Request(`https://x${path}`, {method: 'POST', headers: {'x-api-key': `JPF1.${install}.${await tokenFor(install, env, 'ai')}`, 'x-device-secret': SECRET, 'x-store-writer': writer, 'x-store-writer-secret': writer.repeat(2)}, body});
}
async function world() {
  const env = {STORE: 'owner', STORE_OWNER_ACCOUNT: 'acc_a', STORE_SECRETS_SAVED: 'yes', STORE_KEK: 'k'.repeat(32), STATS_SALT: 'salt',
    STATS: d1('db/migrations'), RECORDS: d1('db/record-migrations'), STORE_KEYS: bucket(), STORE_FILES: bucket()};
  const held = storage(), object = new AccountStoreObject({storage: held}, env);
  env.ACCOUNT_STORE = {jurisdiction: () => ({idFromName: name => name, get: () => ({fetch: (url, init) => object.fetch(new Request(url, init))})})};
  env.STATS.db.prepare("INSERT INTO pro_accounts (id, email_hash, email, created_at, plan) VALUES ('acc_a', 'h', 'a@example.com', 'x', 'pro')").run();
  for (const install of [ONE, TWO]) {
    env.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, 'acc_a', 'x', 'x')").run(install);
    assert.equal((await register(await request(env, install, '/api/install-proof'), env)).status, 200);
  }
  await agree(env, {account: 'acc_a', install: ONE, kind: 'store', version: 1}, new Date(), words);
  return {env, held};
}
const answered = async response => ({status: response.status, wait: response.headers.get('retry-after'), ...await response.json()});
const call = async (env, body = {}, install = ONE) => answered(await sync(await request(env, install, '/api/store/sync', JSON.stringify(body)), env, words));
const upload = async (env, name, text) => {
  const form = new FormData();
  form.set('name', name); form.set('file', new Blob([text]), 'x');
  return answered(await file(await request(env, ONE, '/api/store/file', form), env, words));
};
/** Runs `work` with some limits lowered. */
async function lowered(limits, work) {
  const before = structuredClone(LIMITS);
  Object.assign(LIMITS, limits);
  try { await work(); } finally { Object.assign(LIMITS, before); }
}
const text = (opId, markdown, base = 0) => ({opId, table: 'texts', id: 'profile', base, set: {markdown, screen: {v: 1, at: '2026-12-31', flagged: 0, stored: false}}});

test('too many requests are told to wait, and another computer of the account cannot use up the writer\'s allowance', () => lowered({computer: {perMinute: 3, perDay: 100}}, async () => {
  const {env} = await world();
  assert.equal((await call(env)).status, 200);
  for (let i = 0; i < 5; i++) assert.equal((await call(env, {}, TWO)).error, 'taken');
  assert.equal((await call(env)).status, 200);
  assert.equal((await call(env)).status, 200);
  const over = await call(env);
  assert.deepEqual([over.status, over.error], [429, 'too many']);
  assert.ok(Number(over.wait) > 0 && Number(over.wait) <= 60, over.wait);
  assert.equal((await call(env, {erase: true})).status, 200, 'deleting is never limited');
}));

test('the day has its own limit, per computer and phone, and starts again the next day', () => lowered({computer: {perMinute: 100, perDay: 2}, phone: {perMinute: 100, perDay: 2}}, async () => {
  const {env, held} = await world();
  await call(env);
  // Why (#930): the call above is counted on the real clock, so this day must never be the real one.
  const day = Date.parse('2999-01-01T12:00:00Z'), count = (who, at) => overLimit(held, new Map(), who, at);
  assert.deepEqual([count('computer', day), count('computer', day), count('computer', day) > 0, count('phone:a', day), count('phone:b', day), count('phone:a', day), count('phone:b', day), count('computer', day + 86_400_000)], [0, 0, true, 0, 0, 0, 0, 0]);
  assert.equal(held.sql.exec("SELECT COUNT(*) AS n FROM meta WHERE name LIKE 'requests:%'").toArray()[0].n, 1, 'old days are dropped');
}));

test('a full database takes nothing new, and still reads and deletes, also in one mixed push', async () => {
  const {env, held} = await world();
  const first = await call(env, {ops: [text('op-000001', 'one')]});
  held.sql.databaseSize = LIMITS.databaseBytes;
  const mixed = await call(env, {ops: [text('op-000002', 'two', first.results[0].rev), {opId: 'op-000003', table: 'texts', id: 'profile', base: first.results[0].rev, delete: true}, text('op-000001', 'one')]});
  assert.deepEqual([mixed.status, mixed.results.map(one => one.why ?? one.status)], [200, ['full', 'ok', 'ok']], 'a push already applied is answered as before');
  assert.ok(mixed.changes.length, 'and what is there is still read');
  assert.deepEqual([(await upload(env, 'cv', '1')).error, env.STORE_FILES.held.size], ['full', 0]);
});

test('a request that only deletes is not counted', () => lowered({computer: {perMinute: 1, perDay: 100}}, async () => {
  const {env} = await world();
  const first = await call(env, {ops: [text('op-000001', 'one')]});
  assert.equal((await call(env)).status, 429);
  assert.equal((await call(env, {ops: [{opId: 'op-000002', table: 'texts', id: 'profile', base: first.results[0].rev, delete: true}]})).results[0].status, 'ok');
  assert.equal((await answered(await file(await request(env, ONE, '/api/store/file', JSON.stringify({action: 'delete', id: 'none'})), env, words))).status, 404);
}));

test('files are limited by number and by bytes; replacing one counts it once, and nothing refused is left behind', async () => {
  const {env} = await world();
  await lowered({files: 2, fileBytes: 10}, async () => {
    assert.equal((await upload(env, 'a', '12345')).status, 200);
    assert.equal((await upload(env, 'a', '123456')).status, 200, 'replaced');
    assert.deepEqual([(await upload(env, 'b', '12345')).error], ['full']);
    assert.equal((await upload(env, 'b', '1234')).status, 200);
    assert.equal((await upload(env, 'c', '')).error, 'full');
    assert.equal(env.STORE_FILES.held.size, 2);
  });
});

test('a yes that already stands adds no row', async () => {
  const {env} = await world();
  await agree(env, {account: 'acc_a', install: ONE, kind: 'store', version: 1}, new Date(), words);
  assert.equal(env.RECORDS.db.prepare('SELECT COUNT(*) AS n FROM store_consents').get().n, 1);
});

test('over the request limit and full, taking a phone\'s view away and deleting the copy still go through', () => lowered({computer: {perMinute: 1, perDay: 1}}, async () => {
  const {env, held} = await world();
  await call(env);
  assert.equal((await call(env)).status, 429);
  held.sql.databaseSize = LIMITS.databaseBytes;
  const ask = async body => answered(await env.ACCOUNT_STORE.jurisdiction('eu').get('acc_a').fetch('https://store/x', {method: 'POST', body: JSON.stringify({account: 'acc_a', versions: words, ...body})}));
  assert.equal((await ask({phone: 'p'.repeat(22), allow: false})).status, 200);
  assert.equal((await call(env, {erase: true})).status, 200);
}));

test('taking a phone\'s view away from an account with no key makes no key', async () => {
  const {env} = await world();
  const keys = env.STORE_KEYS?.held?.size ?? env.STORE_KEYS?.size;
  const out = await env.ACCOUNT_STORE.jurisdiction('eu').get('acc_none').fetch('https://store/x', {method: 'POST', body: JSON.stringify({account: 'acc_none', phone: 'p'.repeat(22), allow: false})});
  assert.equal(out.status, 200);
  assert.equal(env.STORE_KEYS?.held?.size ?? env.STORE_KEYS?.size, keys, 'no key was made');
});

// The claim before a Send comes from our own routes, not from the writer's requests: a spent allowance must not stand between a person and their own Send.
test('the claim before a Send is taken and ended while the computer is over its limit', () => lowered({computer: {perMinute: 1, perDay: 1}}, async () => {
  const {env} = await world();
  assert.equal((await call(env)).status, 200);
  assert.equal((await call(env)).status, 429);
  const store = async body => answered(await env.ACCOUNT_STORE.jurisdiction('eu').get('acc_a').fetch('https://store/handover', {method: 'POST', body: JSON.stringify({account: 'acc_a', versions: words, ...body})}));
  const got = await store({claim: {urlKey: 'jobs.example/1', writer: 'mac', attempt: 'one'}});
  assert.deepEqual([got.status, got.ok, typeof got.claim], [200, true, 'string']);
  assert.equal((await store({finish: {urlKey: 'jobs.example/1', claim: got.claim, state: 'sent'}})).status, 200);
}));
