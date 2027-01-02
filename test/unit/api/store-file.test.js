// The store's file route (api/store-file.js) with the real object behind it.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {file} from '../../../api/store-file.js';
import {sync} from '../../../api/store-sync.js';
import {AccountStore} from '../../../shared/store/account-store.js';
import {tokenFor} from '../../../shared/guard.js';
import {register} from '../../../shared/install-proof.js';
import {agree, VERSIONS} from '../../../shared/store/consent.js';
import {LIMITS} from '../../../shared/store/limits.js';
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
    head: async n => (held.has(n) ? {} : null), delete: async n => { held.delete(n); }, list: async ({prefix} = {}) => ({objects: [...held.keys()].filter(key => key.startsWith(prefix)).map(key => ({key}))})};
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

const send = async (env, body, install = ONE) => {
  const base = await request(env, install, null, '/api/store/file');
  const form = body instanceof FormData;
  const answer = await file(new Request(base.url, {method: 'POST', headers: {...Object.fromEntries(base.headers), ...(form ? {} : {'content-type': 'application/json'})}, body: form ? body : JSON.stringify(body)}), env, words);
  if ((answer.headers.get('content-type') || '').startsWith('application/octet-stream')) return {status: answer.status, bytes: new TextDecoder().decode(await answer.arrayBuffer())};
  return {status: answer.status, ...await answer.json()};
};
const upload = (text, name = 'John Smith CV.pdf', app = '') => {
  const form = new FormData();
  form.set('name', name); form.set('app', app); form.set('file', new Blob([text]), 'x');
  return form;
};

test('a file is kept sealed, read back, replaced and deleted, and no object is left behind', async () => {
  const {env} = await world();
  assert.equal((await file(await request(env, ONE, null, '/api/store/file'), {...env, STORE: 'off'})).status, 404);
  assert.equal((await send(env, upload('CV one'))).error, 'no consent');
  assert.equal(env.STORE_FILES.held.size, 0);
  await yes(env);
  const first = await send(env, upload('CV one'));
  assert.deepEqual([first.status, first.size], [200, 6]);
  const [[where, sealed]] = [...env.STORE_FILES.held];
  assert.ok(!where.includes('Smith') && !new TextDecoder().decode(sealed).includes('CV one'), 'neither the name nor the content shows');
  assert.equal((await send(env, {action: 'get', id: first.id})).bytes, 'CV one');
  const second = await send(env, upload('CV two'));
  assert.equal(second.id, first.id);
  assert.equal(env.STORE_FILES.held.size, 1, 'the old object went');
  assert.equal((await send(env, {action: 'get', id: first.id})).bytes, 'CV two');
  assert.equal((await send(env, {action: 'get', id: first.id}, TWO)).status, 409, 'only the computer that writes');
  assert.match(first.store, /^[0-9a-f-]{36}$/);
  assert.equal((await send(env, {action: 'get', id: first.id, store: 'another'})).error, 'store changed');
  assert.equal((await send(env, {action: 'get', id: first.id, store: first.store})).status, 200);
  // A file made from an older rev never replaces a newer one, and never deletes it.
  const stale = upload('CV stale');
  stale.set('base', String(first.rev - 1));
  assert.deepEqual([(await send(env, stale)).error, (await send(env, {action: 'delete', id: first.id, base: 0})).error], ['moved', 'moved']);
  assert.equal((await send(env, {action: 'get', id: first.id})).bytes, 'CV two');
  const pushed = await call(env, {ops: [{opId: 'op-f000001', table: 'files', id: first.id, base: second.rev, delete: true}]});
  assert.deepEqual([pushed.results[0].why, env.STORE_FILES.held.size], ['file route', 1]);
  assert.equal((await send(env, {action: 'delete', id: first.id})).status, 200);
  assert.equal(env.STORE_FILES.held.size, 0);
  assert.equal((await send(env, {action: 'get', id: first.id})).status, 404);
  assert.equal((await send(env, {action: 'delete', id: first.id})).status, 404);
  for (const bad of [upload('x', ''), {action: 'list', id: first.id}, {action: 'get'}]) assert.equal((await send(env, bad)).status, 400);
  await send(env, upload('CV three'));
  assert.equal((await call(env, {erase: true})).files, 1, 'deleting everything takes the files');
});

// Why (2 Jan 2027): every upload opened every file's record to count the files and their bytes, some 400 for one account, and the account's requests run one after another.
test('an upload opens no more records with many files than with one, and the limits still count every file', async t => {
  const {env} = await world();
  await yes(env);
  const opened = t.mock.method(crypto.subtle, 'decrypt');
  const opens = async (text, name) => {
    const before = opened.mock.callCount(), kept = await send(env, upload(text, name));
    return {...kept, opens: opened.mock.callCount() - before};
  };
  await send(env, upload('one', 'f0'));
  const few = await opens('one', 'f1');
  for (let n = 2; n < 8; n++) await send(env, upload('one', `f${n}`));
  const many = await opens('one', 'f8');
  assert.equal(many.opens, few.opens, 'the cost of an upload does not grow with the files held');
  // Nine files of 3 bytes. A replaced file counts once, a deleted one not at all.
  const held = {...LIMITS};
  t.after(() => Object.assign(LIMITS, held));
  Object.assign(LIMITS, {files: 10, fileBytes: 40});
  assert.equal((await send(env, upload('1234567', 'f0'))).status, 200);                  // 24 + 7 = 31
  assert.equal((await send(env, upload('1234567890123', 'big'))).error, 'full');         // 31 + 13
  assert.equal((await send(env, {action: 'delete', id: many.id})).status, 200);          // 28
  assert.equal((await send(env, upload('123456789012', 'big'))).status, 200);            // 40
  assert.equal((await send(env, upload('1', 'last'))).error, 'full');
  Object.assign(LIMITS, {files: 9, fileBytes: 100});
  assert.equal((await send(env, upload('1', 'last'))).error, 'full', 'the number of files');
  assert.equal((await send(env, upload('123456789012', 'big'))).status, 200, 'a file held is replaced at the limit');
  // Deleted and begun anew: nothing of the earlier store is counted.
  assert.equal((await call(env, {erase: true})).files, 9);
  await yes(env);
  assert.equal((await send(env, upload('123456789012', 'anew'))).status, 200);
});

// Workers Logs records the address and the headers of every request to the account's object, and blanks only headers named like a key or a secret.
test('nothing about a file or its writer rides in the address or a header on the way to the store', async () => {
  const {env} = await world();
  const seen = [], namespace = env.ACCOUNT_STORE;
  env.ACCOUNT_STORE = {jurisdiction: where => { const eu = namespace.jurisdiction(where); return {idFromName: eu.idFromName, get: id => ({fetch: (url, init) => {
    const sent = new Request(url, init);
    seen.push([sent.url, ...[...sent.headers].map(([name, value]) => `${name}: ${value}`)].join('\n'));
    return eu.get(id).fetch(url, init);
  }})}; }};
  await yes(env);
  const kept = await send(env, upload('the words', 'Jane Roe CV.pdf', 'app-7'));
  assert.equal(kept.status, 200);
  assert.equal((await send(env, {action: 'get', id: kept.id})).bytes, 'the words');
  assert.equal((await send(env, {action: 'delete', id: kept.id})).status, 200);
  assert.equal(seen.length, 3);
  // Why (#930): a few digits of the writer's id turn up by chance in the random multipart boundary, so the whole id is searched.
  const personal = new RegExp(`Jane|Roe|app-7|x-file|x-store|${ONE}|${ONE.replaceAll('-', '')}|acc_a`);
  for (const id of [ONE, writerHeaders(ONE)['x-store-writer'], writerHeaders(ONE)['x-store-writer-secret']]) {
    for (const leak of [`https://store/file?writer=${id}`, `https://store/file\nauthorization: ${id}`]) assert.ok(personal.test(leak), `would be caught: ${leak}`);
  }
  assert.ok(!personal.test('https://store/file\ncontent-type: multipart/form-data; boundary=----formdata-undici-061111595663'));
  for (const one of seen) assert.ok(!personal.test(one), one);
});

test('a push or a file over its limit is refused and nothing is kept', async () => {
  const {env, objects} = await world();
  await yes(env);
  const push = async body => (await sync(await request(env, ONE, body), env, words)).status;
  assert.equal(await push({ops: Array.from({length: 201}, () => ({}))}), 400);
  assert.equal(await push({pad: 'x'.repeat(4 * 1024 * 1024)}), 413);
  assert.equal((await send(env, upload('x'.repeat(10 * 1024 * 1024 + 1)))).status, 413);
  assert.equal(objects.size, 0, 'the account\'s object was not even asked');
});
