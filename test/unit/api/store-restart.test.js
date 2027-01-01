// A store that was deleted and made again (spec "A store started again"): the computer and the phone that knew the old one take nothing in.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {consent} from '../../../api/store-consent.js';
import {phoneStore} from '../../../api/store-phone.js';
import {sync} from '../../../api/store-sync.js';
import {tokenFor} from '../../../shared/guard.js';
import {register} from '../../../shared/install-proof.js';
import {agreed} from '../../../shared/store/consent.js';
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
const words = {store: 1, sending: 0};
const sha = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('');
const A = {account: 'acc_a', install: '11111111-2222-4333-8444-555555555555', secret: 'a'.repeat(64), phone: 'p'.repeat(22), key: 's'.repeat(43), word: 'ALPHA'};
const C = {account: 'acc_a', install: '99999999-2222-4333-8444-555555555555', secret: 'b'.repeat(64), word: 'INTRUDER'};
// Each computer's own writer identity (made from its install number here, only so that two installs are two writers).
const writerHeaders = install => ({'x-store-writer': install.replaceAll('-', ''), 'x-store-writer-secret': install.replaceAll('-', '').repeat(2)});
const headers = async (env, who, secret = who.secret) => ({'x-api-key': `JPF1.${who.install}.${await tokenFor(who.install, env, 'ai')}`, 'x-device-secret': secret, ...writerHeaders(who.install)});
const answer = async response => ({status: response.status, text: await response.text()});
const computer = async (env, who, {path, method = 'POST', body, fn, more = {}, secret, gate = who.account}) => {
  const lifted = {...env, STORE_OWNER_ACCOUNT: gate};
  return answer(await fn(new Request(`https://x${path}`, {method, headers: {...await headers(env, who, secret), ...more}, body: body && JSON.stringify(body)}), lifted, new Date(), words));
};
const syncAs = (env, who, body, more = {}) => computer(env, who, {path: '/api/store/sync', body, fn: (request, e) => sync(request, e, words), ...more});
const give = (env, who, body, more = {}) => computer(env, who, {path: '/api/app/phone/store', method: 'PUT', body, fn: phoneStore, ...more});
const phone = async (env, bearer, {gate, query = '', more = {}}) => answer(await phoneStore(new Request(`https://x/api/phone/store${query}`, {headers: {authorization: `Bearer ${bearer}`, ...more}}), {...env, STORE_OWNER_ACCOUNT: gate}, new Date(), words));
const bearer = (id, key) => `JPH1.${id}.${key}`;

async function world() {
  const env = {STORE: 'owner', STORE_OWNER_ACCOUNT: 'acc_a', PHONE_COPY: 'on', STORE_SECRETS_SAVED: 'yes', STORE_KEK: 'k'.repeat(32), STATS_SALT: 'salt', WAITLIST: kv(),
    STATS: d1('db/migrations'), RECORDS: d1('db/record-migrations'), STORE_KEYS: bucket(), STORE_FILES: bucket()};
  const objects = new Map();
  env.ACCOUNT_STORE = {jurisdiction: () => ({idFromName: name => name, get: id => {
    if (!objects.has(id)) objects.set(id, new AccountStoreObject({storage: storage()}, env));
    return {fetch: (url, init) => objects.get(id).fetch(new Request(url, init))};
  }})};
  env.STATS.db.prepare("INSERT INTO pro_accounts (id, email_hash, email, created_at, plan) VALUES ('acc_a', 'h', 'a@example.com', 'x', 'pro')").run();
  for (const who of [A, C]) {
    env.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, 'acc_a', 'x', 'x')").run(who.install);
    assert.equal((await register(new Request('https://x/api/install-proof', {method: 'POST', headers: await headers(env, who)}), env)).status, 200);
  }
  env.STATS.db.prepare("INSERT INTO phones (id, install, secret, model, pledge, asked_at, ends_at, seen_at, allowed_at) VALUES (?, ?, ?, 'iPhone', 'x', 'x', 'x', '2999', 'x')").run(A.phone, A.install, await sha(A.key));
  return {env};
}

const yes = (env, who) => computer(env, who, {path: '/api/store/consent', method: 'PUT', body: {kind: 'store', version: 1}, fn: consent, gate: 'acc_a'});
const back = (env, who) => computer(env, who, {path: '/api/store/consent', method: 'DELETE', body: {kind: 'store'}, fn: consent, gate: 'acc_a'});
const note = who => ({opId: `op-${who.word}-1`, table: 'texts', id: 'profile', base: 0, set: {markdown: `${who.word} text`}});
const run = async (env, who, body) => { const got = await syncAs(env, who, body, {gate: 'acc_a'}); return {...JSON.parse(got.text), status: got.status, text: got.text}; };
const read = env => phone(env, bearer(A.phone, A.key), {gate: 'acc_a'});

async function restarted() {
  const {env} = await world();
  await yes(env, A);
  const first = await run(env, A, {ops: [note(A)]});
  assert.equal((await give(env, A, {id: A.phone, allow: true}, {gate: 'acc_a'})).status, 200);
  assert.equal(JSON.parse((await read(env)).text).store, first.store);
  await back(env, C);
  await yes(env, C);
  return {env, old: first.store};
}

test('a store started again by a second computer: the first takes nothing in, and the old phone reads nothing', async () => {
  const {env, old} = await restarted();
  const made = await run(env, C, {ops: [note(C)]});
  assert.ok(made.store && made.store !== old);
  const named = await run(env, A, {since: 0, store: old, ops: [{...note(A), opId: 'op-ALPHA-2'}]});
  assert.deepEqual([named.status, named.error, named.store, named.changes], [409, 'store changed', made.store, undefined]);
  const unnamed = await run(env, A, {since: 0});
  assert.deepEqual([unnamed.status, unnamed.changes], [409, undefined]);
  for (const got of [named, unnamed, await read(env)]) assert.ok(!got.text.includes(C.word), got.text);
  assert.equal((await read(env)).status, 403);
  assert.equal((await give(env, C, {id: A.phone, allow: true}, {gate: 'acc_a'})).status, 409, 'not the other computer\'s phone to give');
  assert.ok(!(await run(env, C, {})).text.includes(A.word));
});

test('the first computer syncing first after a restart is told, and is not trusted until the person chooses the new copy', async () => {
  const {env, old} = await restarted();
  const told = await run(env, A, {since: 5, store: old, ops: [note(A)]});
  assert.deepEqual([told.status, told.error], [409, 'store changed']);
  const chosen = await run(env, A, {since: 0, store: told.store});
  assert.deepEqual([chosen.status, chosen.store, chosen.changes], [200, told.store, []]);
});
