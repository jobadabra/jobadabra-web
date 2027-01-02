// The staging put-back try (tools/staging-put-back-check.mjs) rehearsed against the real handlers. Cloudflare's restore is stood in for: a bookmark is a copy of every table.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {installToken} from '../../api/recipes.js';
import {consent} from '../../api/store-consent.js';
import {sync} from '../../api/store-sync.js';
import {register} from '../../shared/install-proof.js';
import {storePutBack} from '../../admin/store-put-back.js';
import {AccountStoreObject} from '../../shared/store/object.js';
import {check} from '../../tools/staging-put-back-check.mjs';
import {ACCOUNT} from '../../tools/staging-store-check.mjs';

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
  const db = new DatabaseSync(':memory:'), copies = [];
  const all = sql => db.prepare(sql).all();
  const copy = () => all("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%'").map(table => ({...table, rows: all(`SELECT * FROM ${table.name}`)}));
  const back = tables => { for (const {name, sql, rows} of tables) { db.exec(`DROP TABLE IF EXISTS ${name}; ${sql}`); for (const row of rows) db.prepare(`INSERT INTO ${name} VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row)); } };
  return {db, sql: {exec: (q, ...v) => { const s = db.prepare(q), rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return {toArray: () => rows.map(r => ({...r}))}; }},
    transactionSync: work => work(), deleteAll: async () => { for (const {name} of all("SELECT name FROM sqlite_master WHERE type = 'table'")) db.exec(`DROP TABLE ${name}`); },
    mark: () => String(copies.push(copy()) - 1), async getBookmarkForTime() { return this.moment; },
    async onNextSessionRestoreBookmark(bookmark) { this.next = bookmark; return this.mark(); },
    restart() { back(copies[Number(this.next)]); this.next = undefined; }};
}

test('the try puts a made-up job back and undoes it, and leaves no account behind', async () => {
  const env = {STORE: 'owner', STORE_OWNER_ACCOUNT: ACCOUNT, STORE_SECRETS_SAVED: 'yes', STORE_KEK: 'k'.repeat(32), STATS_SALT: 'salt', STATS_KEY: 'stats', STATS_API_KEY: 'throwaway',
    WAITLIST: {get: async () => null, put: async () => {}, delete: async () => {}}, STATS: d1('db/migrations'), RECORDS: d1('db/record-migrations'), STORE_KEYS: bucket(), STORE_FILES: bucket()};
  const kept = storage();
  let object;
  const start = () => { object = new AccountStoreObject({storage: kept, abort: () => { kept.restart(); start(); throw new Error('aborted'); }}, env); };
  start();
  env.ACCOUNT_STORE = {jurisdiction: () => ({idFromName: name => name, get: () => ({fetch: (url, init) => object.fetch(new Request(url, init))})})};
  const routes = {'/api/install-token': installToken, '/api/install-proof': register, '/api/store/consent': (request, e) => consent(request, e, new Date(), {store: 3, sensitive: 0, sending: 0}),   // clock: relative (the yes is recorded at the run's own time)
    '/api/store/sync': (request, e) => sync(request, e, {store: 3, sensitive: 0, sending: 0}), '/admin/store/put-back': storePutBack};
  const send = (path, init) => routes[path](new Request(`https://x${path}`, init), env);
  const sql = async command => { env.STATS.db.exec(command); };
  const wait = async () => { kept.moment ??= kept.mark(); };
  const lines = await check({send, sql, wait, key: 'throwaway'});
  assert.equal(lines.length, 3);
  assert.equal(env.STATS.db.prepare('SELECT COUNT(*) AS n FROM pro_accounts').get().n, 0);
});
