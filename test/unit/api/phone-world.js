// The world the phone tests stand in (store-phone.test.js, store-phone-apply.test.js): real databases in memory, the real account object, a computer and a phone.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {phoneStore} from '../../../api/store-phone.js';
import {sync} from '../../../api/store-sync.js';
import {tokenFor} from '../../../shared/guard.js';
import {register} from '../../../shared/install-proof.js';
import {agree} from '../../../shared/store/consent.js';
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
const writerHeaders = install => ({'x-store-writer': install.replaceAll('-', ''), 'x-store-writer-secret': install.replaceAll('-', '').repeat(2)});
async function request(env, install, body, path = '/api/store/sync', secret = SECRET) {
  return new Request(`https://x${path}`, {method: 'POST', headers: {'x-api-key': `JPF1.${install}.${(await tokenFor(install, env, 'ai')).split('.').at(-1)}`, 'x-device-secret': secret, ...writerHeaders(install)}, body: body && JSON.stringify(body)});
}
const call = async (env, body, install = ONE, versions = words, secret = SECRET) => {
  const answer = await sync(await request(env, install, body, '/api/store/sync', secret), env, versions);
  return {status: answer.status, ...await answer.json()};
};
const yes = env => agree(env, {account: 'acc_a', install: ONE, kind: 'store', version: 1}, new Date(), words);   // clock: relative, the routes stamp by the real clock
const screen = {v: 1, at: '2026-12-31', flagged: 0, stored: false};
const op = {opId: 'op-000001', table: 'texts', id: 'profile', base: 0, set: {markdown: 'Secret Profile', screen}};

const PHONE = 'p'.repeat(22), KEY = 's'.repeat(43);
const sha = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('');
async function phoneWorld() {
  const made = await world(), {env} = made;
  env.PHONE_COPY = 'on';
  env.STATS.db.prepare("INSERT INTO phones (id, install, secret, model, pledge, asked_at, ends_at, seen_at, allowed_at) VALUES (?, ?, ?, 'iPhone', 'x', 'x', 'x', '2999', 'x')").run(PHONE, ONE, await sha(KEY));
  return made;
}
const read = async (env, after = '') => {
  const answer = await phoneStore(new Request(`https://x/api/phone/store?after=${after}`, {headers: {authorization: `Bearer JPH1.${PHONE}.${KEY}`}}), env, new Date(), words);   // clock: relative, the routes stamp by the real clock
  return {status: answer.status, ...await answer.json()};
};
const give = async (env, allow, install = ONE) => {
  const base = await request(env, install, null, '/api/app/phone/store');
  const answer = await phoneStore(new Request(base.url, {method: 'PUT', headers: base.headers, body: JSON.stringify({id: PHONE, allow})}), env, new Date(), words);   // clock: relative, the routes stamp by the real clock
  return {status: answer.status, ...await answer.json()};
};
let n = 0;
const push = (table, id, set, urlKey) => ({opId: `op-l${String(n += 1).padStart(6, '0')}`, table, id, urlKey, base: 0, set});
const job = (i, stage) => [push('matches', undefined, {url: `https://jobs.example/${i}`, title: `Role ${i}`, company: 'Example', status: 'Open', fit: 80, first_seen: '2026-12-30', notes: 'a private note'}, `k${i}`),
  ...(stage ? [push('applications', `a${i}`, {url: `https://jobs.example/${i}`, title: `Role ${i}`, company: 'Example', stage, notes: 'a private note', applied_on: stage === 'Applied' ? new Date().toISOString().slice(0, 10) : ''}, `k${i}`)] : [])];   // clock: relative, the routes stamp by the real clock

export {KEY, ONE, PHONE, ROOT, TWO, call, give, job, op, phoneWorld, push, read, request, sha, storage, words, world, yes};
