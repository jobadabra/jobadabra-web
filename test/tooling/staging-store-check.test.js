// The staging EU check (tools/staging-store-check.mjs) rehearsed against the real handlers, with a stand-in for the object's jurisdiction: it passes on an "eu" object and fails on any other.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {installToken} from '../../api/recipes.js';
import {consent} from '../../api/store-consent.js';
import {sync} from '../../api/store-sync.js';
import {register} from '../../shared/install-proof.js';
import {AccountStoreObject} from '../../shared/store/object.js';
import {openWords, stagingToml} from '../../tools/staging-config.mjs';
import {ACCOUNT, check} from '../../tools/staging-store-check.mjs';

const ROOT = new URL('../../', import.meta.url);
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

const words = {store: 3, sending: 0};
function world(jurisdiction) {
  const env = {STORE: 'owner', STORE_OWNER_ACCOUNT: ACCOUNT, STORE_SECRETS_SAVED: 'yes', STORE_SAYS_WHERE: 'yes', STORE_KEK: 'k'.repeat(32), STATS_SALT: 'salt', WAITLIST: kv(),
    STATS: d1('db/migrations'), RECORDS: d1('db/record-migrations'), STORE_KEYS: bucket(), STORE_FILES: bucket()};
  const objects = new Map();
  env.ACCOUNT_STORE = {jurisdiction: () => ({idFromName: name => name, get: id => {
    if (!objects.has(id)) objects.set(id, new AccountStoreObject({storage: storage(), id: {jurisdiction}}, env));
    return {fetch: (url, init) => objects.get(id).fetch(new Request(url, init))};
  }})};
  const routes = {'/api/install-token': r => installToken(r, env), '/api/install-proof': r => register(r, env), '/api/store/consent': r => consent(r, env, new Date(), words), '/api/store/sync': r => sync(r, env, words)};
  return {env, send: (path, init) => routes[path](new Request(`https://x${path}`, init)), sql: async command => env.STATS.db.exec(command)};
}
const left = env => ['pro_accounts', 'pro_devices', 'install_proof'].map(table => env.STATS.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);

test('the check passes on an EU object, and leaves no account behind', async () => {
  const {env, send, sql} = world('eu');
  const lines = await check({send, sql});
  assert.ok(lines.some(line => line.includes('"eu"')) && lines.some(line => line.startsWith('Gone')), lines.join(' | '));
  assert.deepEqual(left(env), [0, 0, 0]);
});

test('a failed check says which of the two it is, and still cleans up', async () => {
  for (const [where, said] of [[undefined, /reported no jurisdiction/], ['fedramp', /not in the EU: it reports "fedramp"/]]) {
    const {env, send, sql} = world(where);
    await assert.rejects(check({send, sql}), said);
    assert.deepEqual(left(env), [0, 0, 0]);
  }
});

test('the staging copy opens the store only when asked, for the made-up account, and never another copy', () => {
  const toml = readFileSync(new URL('workers/www/wrangler.toml', ROOT), 'utf8');
  const open = stagingToml(toml, 'www-staging', {openStore: true});
  assert.match(open, /^STORE = "owner"\nSTORE_OWNER_ACCOUNT = "acc_staging_store_check"$/m);
  assert.match(open, /^STORE_SECRETS_SAVED = "yes"$/m);
  assert.doesNotMatch(open, /ab7ea449|"account-(files|keys)"/);
  assert.match(open, /^STORE_SAYS_WHERE = "yes"$/m);
  assert.doesNotMatch(toml + stagingToml(toml), /STORE_SAYS_WHERE/, 'no other copy of the site says where');
  assert.throws(() => stagingToml(toml, 'www-other', {openStore: true}), /www-staging only/);
  assert.match(openWords(readFileSync(new URL('shared/store/consent.js', ROOT), 'utf8')), /VERSIONS = \{store: 3,/);
  assert.throws(() => openWords('nothing'), /not found/);
  const words = version => `export const VERSIONS = {store: ${version}, sending: 0};`;
  assert.deepEqual([openWords(words(0)), openWords(words(3)), openWords(words(12))], [words(3), words(3), words(12)], 'only a closed one is opened');
});
