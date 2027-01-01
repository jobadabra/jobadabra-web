// "Use this computer from now on": who may, what moves and what goes.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {consent} from '../../../api/store-consent.js';
import {phoneStore} from '../../../api/store-phone.js';
import {takeoverStore} from '../../../api/store-takeover.js';
import {sync} from '../../../api/store-sync.js';
import {tokenFor} from '../../../shared/guard.js';
import {register} from '../../../shared/install-proof.js';
import {agreed} from '../../../shared/store/consent.js';
import {folderOf} from '../../../shared/store/keys.js';
import {AccountStoreObject} from '../../../shared/store/object.js';
import {REMOVED} from '../../../shared/store/takeover.js';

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
  const made = new Request(`https://x${path}`, {method, headers: {...await headers(env, who, secret), ...more}, body: body && JSON.stringify(body)});
  return answer(await fn(made, lifted, new Date(), words));   // clock: relative to the same clock the route reads
};
const syncAs = (env, who, body, more = {}) => computer(env, who, {path: '/api/store/sync', body, fn: (request, e) => sync(request, e, words), ...more});
const give = (env, who, body, more = {}) => computer(env, who, {path: '/api/app/phone/store', method: 'PUT', body, fn: phoneStore, ...more});
const phone = async (env, bearer, {gate, query = '', more = {}}) => answer(await phoneStore(new Request(`https://x/api/phone/store${query}`, {headers: {authorization: `Bearer ${bearer}`, ...more}}), {...env, STORE_OWNER_ACCOUNT: gate}, new Date(), words));   // clock: relative to the same clock the route reads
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
  const sent = [];
  Object.assign(env, {MAIL: 'on', EMAIL: {send: async mail => { sent.push(mail); return {messageId: `m${sent.length}`}; }}});
  return {env, objects, sent};
}
const lines = mail => [mail.subject, ...mail.text.split('\n\n').slice(1, 3)];

const yes = (env, who) => computer(env, who, {path: '/api/store/consent', method: 'PUT', body: {kind: 'store', version: 1}, fn: consent, gate: 'acc_a'});
const back = (env, who) => computer(env, who, {path: '/api/store/consent', method: 'DELETE', body: {kind: 'store'}, fn: consent, gate: 'acc_a'});
const note = who => ({opId: `op-${who.word}-1`, table: 'texts', id: 'profile', base: 0, set: {markdown: `${who.word} text`}});
const run = async (env, who, body) => { const got = await syncAs(env, who, body, {gate: 'acc_a'}); return {...JSON.parse(got.text), status: got.status, text: got.text}; };
const read = env => phone(env, bearer(A.phone, A.key), {gate: 'acc_a'});

const take = async (env, who) => {
  const got = await computer(env, who, {path: '/api/store/takeover', body: {}, fn: (request, e) => takeoverStore(request, e, new Date(), words), gate: 'acc_a'});   // clock: relative to the same clock the route reads
  return {status: got.status, ...JSON.parse(got.text)};
};
const mailed = async (env, who, minutesAgo = 0, writer = who) => {
  const {'x-store-writer': id, 'x-store-writer-secret': secret} = writerHeaders(writer.install);
  env.STATS.db.prepare('INSERT INTO hosted_restores (id, account, install, at, until, writer) VALUES (?, ?, ?, ?, ?, ?)')
    .run(crypto.randomUUID(), who.account, who.install, new Date(Date.now() - minutesAgo * 60000).toISOString(), 'x', `${id}:${await sha(secret)}`);   // clock: relative to the same clock the route reads
};

// A has the store, allows its phone and holds something of every removed kind.
async function held() {
  const {env, objects, sent} = await world();
  await yes(env, A);
  const {store} = await run(env, A, {ops: [note(A)]});
  assert.equal((await give(env, A, {id: A.phone, allow: true}, {gate: 'acc_a'})).status, 200);
  const db = [...objects.values()][0].state.storage.db;
  db.exec("INSERT INTO vault (name, data, at) VALUES ('gmail', x'00', 'x')");
  await env.STORE_KEYS.put(`${await folderOf('acc_a')}/vault`, new Uint8Array([1]));
  return {env, db, store, sent};
}
const count = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

test('a fresh mailed code moves the store: new id, old computer and phone out, the vault and its key gone, the rest kept', async () => {
  const {env, db, store} = await held();
  assert.equal((await take(env, C)).error, 'sign in');
  await mailed(env, C, 16);
  assert.equal((await take(env, C)).error, 'sign in');
  await mailed(env, C);
  const got = await take(env, C);
  assert.ok(got.status === 200 && got.store !== store);
  for (const table of REMOVED.tables) assert.equal(count(db, table), 0, table);
  assert.equal(env.STORE_KEYS.held.has(`${await folderOf('acc_a')}/vault`), false);
  const mine = await run(env, C, {since: 0, store: got.store});
  assert.ok(mine.text.includes(A.word), 'the Profile is kept');
  assert.equal((await run(env, A, {since: 0, store})).error, 'store changed');
  assert.equal((await read(env)).status, 403);
  assert.deepEqual(await take(env, C), {status: 200, ok: true, store: got.store}, 'a repeat changes nothing');
});

test('one takeover per mailed code, both ways; nothing to take where there is no store', async () => {
  const {env} = await held();
  await mailed(env, C);
  await take(env, C);
  await mailed(env, A);
  assert.equal((await take(env, A)).status, 200);
  assert.equal((await take(env, C)).error, 'sign in', 'its code was used');
  await back(env, A);
  await yes(env, A);
  assert.equal((await take(env, C)).error, 'no store');
});

test('only the writer that entered the code may use it, even with the same install number and secret', async () => {
  const {env, sent} = await held();
  await mailed(env, C, 0, A);   // the permit of another writer, on C's install
  assert.equal((await take(env, C)).error, 'sign in');
  assert.equal(sent.length, 0);
});

test('taking over mails the person once, naming the computer', async () => {
  const {env, sent} = await held();
  await mailed(env, C);
  await take(env, C);
  await take(env, C);
  assert.equal(sent.length, 1);
  assert.deepEqual(lines(sent[0]), ['Another computer now uses your copy on Jobadabra', 'A computer now uses your copy on our servers, after a code sent to this address.',
    'Your other computer and your phone have stopped using it. If this was you, there is nothing to do. If not, change your e-mail password first, then open Jobadabra on your computer.']);
  assert.equal(sent[0].to, 'a@example.com');
});

test('every way of deleting a copy mails the person, and only when there was a copy', async () => {
  const gone = ['Your copy on Jobadabra was deleted', 'The copy of your data on our servers was just deleted, from one of your computers.',
    'If you did this, there is nothing to do. If you did not, someone may be able to read your e-mail: change its password. What is on your own computer is not affected.'];
  for (const [how, remove] of [['the yes taken back', env => back(env, A)], ['the writer erasing', env => syncAs(env, A, {erase: true}, {gate: 'acc_a'})]]) {
    const {env, sent} = await held();
    assert.equal((await remove(env)).status, 200, how);
    assert.deepEqual(sent.map(lines), [gone], how);
    await back(env, A);
    assert.equal(sent.length, 1, `${how}: a second time there is nothing to tell`);
  }
  const {env, sent} = await world();
  await yes(env, A);
  await back(env, A);
  assert.equal(sent.length, 0, 'a yes with nothing ever stored');
});

test('a file cleanup that fails after the copy is gone still mails the person, once', async () => {
  const {env, sent} = await held();
  const list = env.STORE_FILES.list;
  env.STORE_FILES.list = async () => { throw new Error('the bucket is down'); };
  assert.equal((await back(env, A)).status, 503, 'never "deleted" while files may be left');
  assert.equal(sent.length, 1);
  env.STORE_FILES.list = list;
  assert.equal((await back(env, A)).status, 200);
  assert.equal(sent.length, 1);
});

test('a takeover hands over no private answer', async () => {
  const {env, db} = await held();
  db.exec("INSERT INTO answers (id, private, data, rev, writer, deleted) VALUES ('open', '0', NULL, 1, 'mac', 1), ('closed', '1', NULL, 2, 'mac', 1)");
  await mailed(env, C);
  assert.equal((await take(env, C)).status, 200);
  assert.deepEqual(db.prepare('SELECT id FROM answers').all().map(one => one.id), ['open']);
});
