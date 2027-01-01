// Guard: once an account's data has moved, an old copy of the app (same install number and secret, no sign-in) cannot change what Always on works from: its profile, search and switch. Made-up data only.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {config} from '../../../api/hosted-state.js';
import {connection as gmail, decisions} from '../../../api/hosted-gmail.js';
import {connection as phone} from '../../../shared/phone-telegram.js';
import {list as daily} from '../../../api/daily.js';
import {move} from '../../../api/store-move.js';
import {secretHash} from '../../../shared/device-token.js';
import {schedule} from '../../../shared/hosted.js';
import {COUNTED} from '../../../shared/store/move.js';
import {sync} from '../../../api/store-sync.js';
import {tokenFor} from '../../../shared/guard.js';
import {keyOf, read} from '../../../shared/hosted-storage.js';
import {register} from '../../../shared/install-proof.js';
import {agree} from '../../../shared/store/consent.js';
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
const yes = env => agree(env, {account: 'acc_a', install: ONE, kind: 'store', version: 1}, new Date(), words);   // clock: relative a sign-in and a yes as old as this run
const screen = {v: 1, at: '2026-12-31', flagged: 0, stored: false};
const op = {opId: 'op-000001', table: 'texts', id: 'profile', base: 0, set: {markdown: 'Secret Profile', screen}};

const MOVING = 'A move of your data is not finished, so nothing was deleted. Finish the move first, then try again.';
const TOKEN = `DT1.dev_${'1'.repeat(32)}.${'d'.repeat(64)}`;
const hosted = async (env, route, path, body, token) => {
  const base = await request(env, ONE, null, path);
  const headers = new Headers(base.headers);
  if (token) headers.set('x-account-device', token);
  const answer = await route(new Request(base.url, {method: 'PUT', headers, body: JSON.stringify(body)}), env);
  return {status: answer.status, ...await answer.json()};
};
const send = (env, profile, token) => hosted(env, config, '/api/hosted/config', {search: {titles: ['Engineer']}, profile, replace: true}, token);
const flip = (env, on, token) => hosted(env, schedule, '/api/hosted/schedule', {on, email: 'a@example.com'}, token);
const telegram = async (env, route, path, method, token) => {
  const base = await request(env, ONE, null, path);
  const headers = new Headers(base.headers);
  if (token) headers.set('x-account-device', token);
  return (await route(new Request(base.url, {method, headers, body: JSON.stringify({ids: []})}), env)).status;
};
const others = async (env, token) => [await telegram(env, gmail, '/api/hosted/gmail', 'PUT', token), await telegram(env, gmail, '/api/hosted/gmail', 'DELETE', token),
  await telegram(env, decisions, '/api/hosted/gmail/decisions', 'DELETE', token), await telegram(env, phone, '/api/hosted/phone-telegram', 'DELETE', token),
  await telegram(env, daily, '/api/notify/daily', 'PUT', token), await telegram(env, daily, '/api/notify/daily', 'DELETE', token)];
const kept = async env => [new TextDecoder().decode(await read(env, 'acc_a', 'config.json')), env.STATS.db.prepare('SELECT state, install FROM hosted_schedules').all()];

async function on() {
  const made = await world(), {env} = made;
  Object.assign(env, {HOSTED_STATE: bucket(), HOSTED_KEK: 'h'.repeat(32), HOSTED_ALWAYS_ON: 'on', DEVICE_SIGNIN: 'owner'});
  env.HOSTED_STATE.list = async () => ({objects: [], truncated: false});
  await yes(env);
  env.STATS.db.prepare('INSERT INTO devices VALUES (?, ?, ?, ?, ?, ?, ?)').run(`dev_${'1'.repeat(32)}`, 'acc_a', await secretHash('d'.repeat(64)), 'mac', 'Demo Mac', new Date().toISOString(), new Date().toISOString());   // clock: relative a sign-in and a yes as old as this run
  assert.equal((await flip(env, true)).status, 200);
  assert.equal((await send(env, 'Before the move')).status, 200);
  return made;
}
async function moving(env, commit = true) {
  const go = async body => (await move(new Request('https://x/api/store/move', {method: 'POST', headers: {authorization: `Bearer ${TOKEN}`}, body: JSON.stringify({moveId: 'move-0001', ...body})}), env, words)).json();
  assert.equal((await go({do: 'begin'})).state, 'moving');
  if (commit) assert.equal((await go({do: 'commit', counts: Object.fromEntries(COUNTED.map(table => [table, 0]))})).state, 'moved');
}

test('an account still on the computer is as before: no sign-in is asked', async () => {
  const {env} = await on();
  assert.deepEqual([(await send(env, 'Changed')).status, (await flip(env, false)).status], [200, 200]);
  assert.match((await kept(env))[0], /Changed/);
});

test('moving or moved: the old copy is refused and nothing changes; the signed-in computer still writes', async () => {
  for (const commit of [false, true]) {
    const {env} = await on();
    await moving(env, commit);
    const before = await kept(env);
    for (const answer of [await send(env, 'Old profile'), await flip(env, false), await flip(env, true), await send(env, 'Old profile', `DT1.dev_${'1'.repeat(32)}.${'e'.repeat(64)}`)])
      assert.deepEqual([answer.status, answer.error, answer.why], [409, commit ? KEPT_HERE : MOVING, commit ? 'moved' : 'moving']);
    assert.deepEqual(await kept(env), before);
    assert.deepEqual(await others(env), [409, 409, 409, 409, 409, 409]);
    assert.ok((await others(env, TOKEN)).every(status => status !== 409 && status !== 503));
    assert.deepEqual([(await send(env, 'New profile', TOKEN)).status, (await flip(env, false, TOKEN)).status], [200, 200]);
    assert.match((await kept(env))[0], /New profile/);
  }
});

test('no answer about the move: nothing is written, whoever asks', async () => {
  const {env} = await on(), before = await kept(env), real = env.ACCOUNT_STORE;
  env.ACCOUNT_STORE = {jurisdiction: () => ({idFromName: name => name, get: () => ({fetch: async () => { throw new Error('down'); }})})};
  assert.deepEqual([(await send(env, 'Old profile', TOKEN)).status, (await flip(env, false)).status], [503, 503]);
  env.ACCOUNT_STORE = real;
  assert.deepEqual(await kept(env), before);
});

test('moved, and the sign-in cannot be read: nothing is written', async () => {
  const {env} = await on();
  await moving(env);
  const before = await kept(env), real = env.STATS.prepare;
  env.STATS.prepare = sql => { if (/FROM devices/i.test(sql)) throw new Error('down'); return real(sql); };
  assert.deepEqual([(await send(env, 'Old profile', TOKEN)).status, (await flip(env, false, TOKEN)).status], [503, 503]);
  env.STATS.prepare = real;
  assert.deepEqual(await kept(env), before);
});
