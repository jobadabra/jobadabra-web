// DELETE /api/hosted/data ("Delete everything" and turning Always on off) also empties the account's server store; the sent-jobs record and the consent record stay. Made-up data only.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {DELETE_LATER, own} from '../../../api/hosted-state.js';
import {consent} from '../../../api/store-consent.js';
import {sync} from '../../../api/store-sync.js';
import {tokenFor} from '../../../shared/guard.js';
import {keyOf} from '../../../shared/hosted-storage.js';
import {register} from '../../../shared/install-proof.js';
import {agree, agreed} from '../../../shared/store/consent.js';
import {AccountStoreObject} from '../../../shared/store/object.js';
import {KEPT_HERE} from '../../../shared/store/only-copy.js';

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
    if (!objects.has(id)) { const own = storage(); objects.set(id, Object.assign(new AccountStoreObject({storage: own}, env), {held: own})); }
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

async function filled() {
  const made = await world(), {env} = made;
  Object.assign(env, {HOSTED_STATE: bucket(), HOSTED_KEK: 'h'.repeat(32), HOSTED_ALWAYS_ON: 'on'});
  env.HOSTED_STATE.list = async () => ({objects: [], truncated: false});
  await yes(env);
  assert.equal((await call(env, {ops: [op]})).results[0].status, 'ok');
  env.RECORDS.db.prepare("INSERT INTO sent_jobs (account, job, state, at) VALUES ('acc_a', 'coded-job', 'sent', 'x')").run();
  return made;
}
const remove = async (env, install = ONE, secret = SECRET) => {
  const base = await request(env, install, null, '/api/hosted/data', secret);
  const headers = new Headers(base.headers);
  if (!secret) headers.delete('x-device-secret');
  const answer = await own(new Request(base.url, {method: 'DELETE', headers}), env);
  return {status: answer.status, ...await answer.json()};
};
const records = async env => (await call(env, {since: 0})).changes?.length ?? 0;
const sentJobs = env => env.RECORDS.db.prepare('SELECT COUNT(*) AS n FROM sent_jobs').get().n;

test('deleting empties the store and takes the yes back; the coded sent-jobs record and the consent record stay', async () => {
  const {env} = await filled();
  const answer = await remove(env);
  assert.equal(answer.status, 200);
  assert.equal(answer.receipt.store, true);
  assert.equal(answer.everything, true);   // the app says "deleted" only on this
  assert.equal(await agreed(env, 'acc_a', 'store', words), false);
  await yes(env);   // a new yes finds nothing left
  assert.equal(await records(env), 0);
  assert.equal(sentJobs(env), 1);
  assert.ok(env.RECORDS.db.prepare('SELECT COUNT(*) AS n FROM store_consents').get().n >= 1);
});

test('a store that does not empty is "later", never "deleted"; the next try finishes it', async () => {
  const {env} = await filled();
  const real = env.ACCOUNT_STORE;
  env.ACCOUNT_STORE = {jurisdiction: () => ({idFromName: name => name, get: () => ({fetch: async () => Response.json({ok: false}, {status: 503})})})};
  const first = await remove(env);
  assert.deepEqual([first.status, first.ok, first.error], [503, false, DELETE_LATER]);
  env.ACCOUNT_STORE = undefined;
  assert.equal((await remove(env)).status, 503, 'a yes was given and the store cannot be reached');
  env.ACCOUNT_STORE = real;
  assert.equal((await remove(env)).receipt.store, true);
});

test('with no yes ever given, the store is not touched: deleting works as before', async () => {
  const {env} = await world();
  Object.assign(env, {HOSTED_STATE: bucket(), HOSTED_ALWAYS_ON: 'on', ACCOUNT_STORE: {jurisdiction: () => { throw new Error('not to be reached'); }}});
  env.HOSTED_STATE.list = async () => ({objects: [], truncated: false});
  assert.equal((await remove(env)).status, 200);
});

test('an account that cannot be read is never "deleted" or "nothing held": later, and the store is untouched', async () => {
  const {env} = await filled();
  const real = env.STATS;
  env.STATS = {...real, prepare: sql => (/FROM pro_devices d JOIN/.test(sql) ? {bind: () => ({first: async () => { throw new Error('down'); }})} : real.prepare(sql))};
  const answer = await remove(env);
  assert.deepEqual([answer.status, answer.everything], [503, undefined]);
  env.STATS = real;
  assert.equal(await records(env), 1);
});

test('a delete asked before the yes leaves the copy; the answer says kept, so the app does not say "deleted"', async () => {
  const {env} = await filled();
  const base = await request(env, ONE, null, '/api/hosted/data');
  const answer = await (await own(new Request(base.url, {method: 'DELETE', headers: base.headers, body: JSON.stringify({age: 3600})}), env)).json();
  assert.deepEqual([answer.ok, answer.everything, answer.kept, answer.receipt.store], [true, false, ['copy'], undefined]);
  assert.equal(await agreed(env, 'acc_a', 'store', words), true);
  assert.equal(await records(env), 1);
});

// One install number on two computers (copied app data): the second sends the key, and no secret or its own.
const kept = async env => [await agreed(env, 'acc_a', 'store', words), await records(env), env.STORE_KEYS.held.size > 0];
// A copy, and Always on's own data for the same account.
const FILES = ['state.tgz', 'config.json'].map(name => keyOf('acc_a', name));
async function filledAlwaysOn() {
  const made = await filled(), {env} = made;
  for (const name of FILES) await env.HOSTED_STATE.put(name, new Uint8Array(1));
  env.STATS.db.prepare("INSERT INTO hosted_schedules (account, install, next_run_at, state, last_seen_at, created_at, turned_on_at) VALUES ('acc_a', ?, 'x', 'on', 'x', 'x', 'x')").run(ONE);
  return made;
}
const alwaysOn = env => [FILES.filter(name => env.HOSTED_STATE.held.has(name)), env.STATS.db.prepare('SELECT state FROM hosted_schedules').all().map(row => row.state)];
const WHOLE = [FILES, ['on']];

test('the key alone, or another computer\'s secret, deletes nothing, also when the app repeats it: never "deleted", never "nothing held"', async () => {
  for (const secret of ['', 'b'.repeat(64)]) {
    const {env} = await filledAlwaysOn();
    for (const time of [1, 2, 3]) {   // apps 0.9.122 and later repeat a refused delete at every start
      const answer = await remove(env, ONE, secret);
      assert.deepEqual([answer.status, answer.ok, answer.error, answer.reason, answer.everything, answer.receipt], [503, false, DELETE_LATER, 'proof', undefined, undefined], `${time}`);
      assert.deepEqual(alwaysOn(env), WHOLE, `${time}`);
      assert.deepEqual(await kept(env), [true, 1, true], `${time}`);
    }
    const proven = await remove(env);
    assert.deepEqual([proven.status, proven.everything, proven.receipt.store], [200, true, true]);
    assert.deepEqual(alwaysOn(env), [[], []]);
    assert.equal(await agreed(env, 'acc_a', 'store', words), false);
  }
});

test('the proof gate\'s setting changes nothing about it', async () => {
  for (const gate of ['off', 'count', 'on']) {
    const {env} = await filledAlwaysOn();
    env.PROOF_GATE = gate;
    assert.equal((await remove(env, ONE, '')).status, 503, gate);
    assert.deepEqual(alwaysOn(env), WHOLE, gate);
    assert.deepEqual(await kept(env), [true, 1, true], gate);
  }
});

test('whether there is a yes cannot be read: later, and nothing is deleted', async () => {
  const {env} = await filledAlwaysOn();
  const real = env.RECORDS;
  env.RECORDS = {...real, prepare: () => ({bind: () => ({first: async () => { throw new Error('down'); }})})};
  const answer = await remove(env);
  assert.deepEqual([answer.status, answer.reason], [503, undefined]);
  env.RECORDS = real;
  assert.deepEqual(alwaysOn(env), WHOLE);
});

test('a computer that lost its secret: another computer of the account deletes the copy with its own', async () => {
  const {env} = await filled();
  assert.equal((await remove(env, ONE, '')).status, 503);
  const answer = await remove(env, TWO);
  assert.deepEqual([answer.status, answer.everything, answer.receipt.store], [200, true, true]);
  assert.equal(await agreed(env, 'acc_a', 'store', words), false);
});

test('once the yes is taken back, finishing the delete asks for no proof', async () => {
  const {env} = await filled();
  const real = env.ACCOUNT_STORE;
  env.ACCOUNT_STORE = {jurisdiction: () => ({idFromName: name => name, get: () => ({fetch: async url => (String(url).endsWith('/may-empty') ? Response.json({ok: true, held: null}) : Response.json({ok: false}, {status: 503}))})})};   // it answers, and fails to empty
  assert.equal((await remove(env)).status, 503);
  env.ACCOUNT_STORE = real;
  assert.equal((await remove(env, ONE, '')).receipt.store, true);
});

test('with no yes ever given, the key alone deletes as before', async () => {
  const {env} = await world();
  Object.assign(env, {HOSTED_STATE: bucket(), HOSTED_ALWAYS_ON: 'on'});
  env.HOSTED_STATE.list = async () => ({objects: [], truncated: false});
  await env.HOSTED_STATE.put(keyOf('acc_a', 'state.tgz'), new Uint8Array(1));
  const answer = await remove(env, ONE, '');
  assert.deepEqual([answer.status, answer.everything], [200, true]);
  assert.equal(env.HOSTED_STATE.held.has(keyOf('acc_a', 'state.tgz')), false);
});

test('deleting everything signs the account\'s devices out; one signed in after the person asked stays', async () => {
  const {env} = await filled();
  const add = (id, at) => env.STATS.db.prepare("INSERT INTO devices VALUES (?, 'acc_a', 'h', 'mac', 'n', ?, ?)").run(id, at, at);
  add('dev_before', '2020-01-01T00:00:00.000Z');
  add('dev_after', '2999-01-01T00:00:00.000Z');
  assert.equal((await remove(env)).status, 200);
  assert.deepEqual(env.STATS.db.prepare('SELECT id FROM devices').all().map(row => row.id), ['dev_after']);
});

// After a move the database is the only whole copy: nothing empties it and no yes is taken back, whatever asks. Guard: data — without it one press of Turn off deletes a moved account for good.
const moveStands = (objects, move) => objects.get('acc_a').held.db.prepare("INSERT INTO meta (name, value) VALUES ('move', ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value").run(JSON.stringify(move));
const takeBack = async env => {
  const base = await request(env, ONE, null, '/api/store/consent');
  const answer = await consent(new Request(base.url, {method: 'DELETE', headers: base.headers, body: JSON.stringify({kind: 'store'})}), env, new Date(), words);   // clock: relative to the yes this run just gave
  return {status: answer.status, ...await answer.json()};
};
const STANDS = [{state: 'moved'}, {state: 'moving', to: 'mac'}, {state: 'moving', to: 'server'}];
const everything = (env, objects) => [alwaysOn(env), env.STORE_KEYS.held.size, objects.get('acc_a').held.db.prepare('SELECT COUNT(*) AS n FROM texts').get().n, env.STATS.db.prepare('SELECT COUNT(*) AS n FROM devices').get().n];

for (const move of STANDS) {
  test(`moved or moving (${move.state} ${move.to || ''}): no route deletes anything or takes the yes back`, async () => {
    const {env, objects} = await filledAlwaysOn();
    env.STATS.db.prepare("INSERT INTO devices VALUES ('dev_a', 'acc_a', 'h', 'mac', 'n', '2020', '2020')").run();
    moveStands(objects, move);
    const before = everything(env, objects);
    const sentence = move.to === 'server' ? 'A move of your data is not finished, so nothing was deleted. Finish the move first, then try again.' : KEPT_HERE;
    for (const [name, got] of [['delete everything', await remove(env)], ['stop and delete', await takeBack(env)], ['erase', await call(env, {erase: true})]]) {
      assert.deepEqual([got.status, got.ok, got.error, got.why], [409, false, sentence, move.state], name);
      assert.deepEqual(everything(env, objects), before, name);
      assert.equal(await agreed(env, 'acc_a', 'store', words), true, name);
    }
    for (const ask of [{close: true}, {erase: true, writer: {device: 'dev_a'}}]) {   // the object itself refuses, for a route added later
      const answer = await objects.get('acc_a').fetch(new Request('https://store/x', {method: 'POST', body: JSON.stringify({account: 'acc_a', install: ONE, ...ask})}));
      assert.equal(answer.status, 409);
      assert.deepEqual(everything(env, objects), before);
    }
  });
}

test('once everything is back on the computer, deleting works as before', async () => {
  for (const ask of [remove, takeBack]) {
    const {env, objects} = await filled();
    moveStands(objects, {state: 'mac', done: 'move-back-1'});
    assert.equal((await ask(env)).status, 200);
    assert.deepEqual([env.STORE_KEYS.held.size, await agreed(env, 'acc_a', 'store', words)], [0, false]);
  }
});

test('whether the data has moved cannot be read: later, nothing deleted, the yes stays', async () => {
  const {env} = await filledAlwaysOn();
  env.ACCOUNT_STORE = {jurisdiction: () => ({idFromName: name => name, get: () => ({fetch: async () => Response.json({ok: false}, {status: 503})})})};
  assert.deepEqual([(await remove(env)).status, (await takeBack(env)).status], [503, 503]);
  assert.deepEqual([alwaysOn(env), await agreed(env, 'acc_a', 'store', words)], [WHOLE, true]);
});

// No subscription end, sweep or e-mail change empties a store: only these files can ask, and each is refused for a moved account above. A new one must be added here on purpose.
test('only these places can ask for an account\'s store to be emptied', () => {
  const found = [];
  for (const folder of ['api', 'shared', 'workers']) for (const name of readdirSync(new URL(`${folder}/`, ROOT), {recursive: true})) {
    if (!name.endsWith('.js') || name.includes('node_modules')) continue;
    if (/close: true|erase: erase === true|eraseStore\(|\.deleteAll\(/.test(readFileSync(new URL(`${folder}/${name}`, ROOT), 'utf8'))) found.push(`${folder}/${name}`);
  }
  assert.deepEqual(found.sort(), ['api/hosted-state.js', 'api/store-consent.js', 'api/store-sync.js', 'shared/store/account-store.js', 'shared/store/erase.js', 'shared/store/object.js']);
});
