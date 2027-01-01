// One person can never reach another's store (two made-up accounts, each with a computer and an allowed phone), by id, `after`, body, query or header.
// The route gate that lets only the owner's account in would hide a leak, so every attack runs twice: once with each of the two accounts let through.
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
const B = {account: 'acc_b', install: '99999999-2222-4333-8444-555555555555', secret: 'b'.repeat(64), phone: 'q'.repeat(22), key: 't'.repeat(43), word: 'BRAVO'};
const GATES = [A.account, B.account];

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
  const env = {STORE: 'owner', PHONE_COPY: 'on', STORE_SECRETS_SAVED: 'yes', STORE_KEK: 'k'.repeat(32), STATS_SALT: 'salt', WAITLIST: kv(),
    STATS: d1('db/migrations'), RECORDS: d1('db/record-migrations'), STORE_KEYS: bucket(), STORE_FILES: bucket()};
  const objects = new Map();
  env.ACCOUNT_STORE = {jurisdiction: () => ({idFromName: name => name, get: id => {
    if (!objects.has(id)) objects.set(id, new AccountStoreObject({storage: storage()}, env));
    return {fetch: (url, init) => objects.get(id).fetch(new Request(url, init))};
  }})};
  for (const who of [A, B]) {
    env.STATS.db.prepare("INSERT INTO pro_accounts (id, email_hash, email, created_at, plan) VALUES (?, ?, ?, 'x', 'pro')").run(who.account, who.account, `${who.account}@example.com`);
    env.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, ?, 'x', 'x')").run(who.install, who.account);
    env.STATS.db.prepare("INSERT INTO phones (id, install, secret, model, pledge, asked_at, ends_at, seen_at, allowed_at) VALUES (?, ?, ?, 'iPhone', 'x', 'x', 'x', '2999', 'x')").run(who.phone, who.install, await sha(who.key));
    assert.equal((await register(new Request('https://x/api/install-proof', {method: 'POST', headers: await headers(env, who)}), env)).status, 200);
    assert.equal((await computer(env, who, {path: '/api/store/consent', method: 'PUT', body: {kind: 'store', version: 1}, fn: consent})).status, 200);
    const op = (n, table, id, set, urlKey) => ({opId: `op-${who.word}-${n}`, table, id, urlKey, base: 0, set});
    const pushed = await syncAs(env, who, {ops: [op(1, 'matches', undefined, {url: `https://jobs.example/${who.word}`, title: `${who.word} role`, company: `${who.word} Ltd`, status: 'Open', fit: 80, first_seen: '2026-12-31'}, who.word),
      op(2, 'lists', 'lists:meta', {made: '2026-12-31T00:00:00Z', language: 'en', version: 1})]});
    assert.match(pushed.text, /"status":"ok".*"status":"ok"/s);
    assert.equal((await give(env, who, {id: who.phone, allow: true})).status, 200);
  }
  return {env};
}

// Both can still read their own, and only their own: what every test ends with.
async function intact(env, who, other) {
  const read = await phone(env, bearer(who.phone, who.key), {gate: who.account});
  assert.equal(read.status, 200, `${who.word} still reads its phone`);
  assert.ok(read.text.includes(who.word) && !read.text.includes(other.word), read.text);
  const pulled = await syncAs(env, who, {});
  assert.ok(pulled.text.includes(who.word) && !pulled.text.includes(other.word), pulled.text);
  assert.equal(await agreed(env, who.account, 'store', words), true);
}
const nothingOfB = (got, label) => assert.ok(!got.text.includes(B.word) && !got.text.includes(B.account), `${label}: ${got.status} ${got.text}`);

test('phone A gets nothing of B, whatever it sends', async () => {
  const {env} = await world();
  const bRev = JSON.parse((await phone(env, bearer(B.phone, B.key), {gate: B.account})).text).rev;
  for (const gate of GATES) {
    const naming = {'x-account': B.account, 'x-install': B.install, 'x-api-key': (await headers(env, B))['x-api-key']};
    for (const query of ['', `?after=${bRev}`, `?account=${B.account}&phone=${B.phone}&install=${B.install}`]) {
      nothingOfB(await phone(env, bearer(A.phone, A.key), {gate, query, more: naming}), `gate ${gate} ${query}`);
    }
    for (const bad of [bearer(B.phone, A.key), bearer(B.phone, 'm'.repeat(43)), bearer('m'.repeat(22), B.key), bearer(A.phone, B.key), '']) {
      const got = await phone(env, bad, {gate});
      assert.equal(got.status, 410, bad);
      nothingOfB(got, bad);
    }
  }
  await intact(env, A, B);
  await intact(env, B, A);
});

test('a secret that was replaced reads nothing', async () => {
  const {env} = await world();
  env.STATS.db.prepare('UPDATE phones SET secret = ? WHERE id = ?').run(await sha('n'.repeat(43)), B.phone);
  assert.equal((await phone(env, bearer(B.phone, B.key), {gate: B.account})).status, 410);
});

test('computer A cannot give, take or see the phone of B', async () => {
  const {env} = await world();
  for (const gate of GATES) for (const allow of [true, false]) {
    const got = await give(env, A, {id: B.phone, allow, account: B.account, install: B.install}, {gate});
    nothingOfB(got, `gate ${gate} allow ${allow}`);
    if (allow) assert.notEqual(got.status, 200);
  }
  await intact(env, A, B);
  await intact(env, B, A);
});

test('computer A cannot sync, answer the consent or erase for B, and a secret that is not its own gets nothing', async () => {
  const {env} = await world();
  const naming = {'x-account': B.account, 'x-install': B.install};
  for (const gate of GATES) {
    for (const secret of [B.secret, 'm'.repeat(64)]) {
      const got = await syncAs(env, A, {}, {gate, secret});
      assert.equal(got.status, 401);
      nothingOfB(got, 'secret');
    }
    nothingOfB(await syncAs(env, A, {account: B.account, install: B.install, since: 0}, {gate, more: naming}), 'pull');
    nothingOfB(await computer(env, A, {path: `/api/store/consent?account=${B.account}`, method: 'GET', fn: consent, gate, more: naming}), 'consent read');
  }
  // What deletes: under B's gate it is refused; under its own, only A's goes.
  for (const gate of [B.account, A.account]) {
    nothingOfB(await computer(env, A, {path: '/api/store/consent', method: 'DELETE', body: {kind: 'store', account: B.account}, fn: consent, gate, more: naming}), 'withdraw');
    nothingOfB(await syncAs(env, A, {erase: true, account: B.account, install: B.install}, {gate, more: naming}), 'erase');
    await intact(env, B, A);
  }
});
