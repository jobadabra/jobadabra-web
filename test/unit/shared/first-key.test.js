// Guard: money, data — an installation gets its AI key once (shared/first-key.js): without it a new installation could be left without a key, or one in use be given a second.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {installToken} from '../../../api/recipes.js';
import {IN_USE} from '../../../shared/first-key.js';
import {tokenFor} from '../../../shared/guard.js';
import {alertOf} from '../../../shared/notify-registry.js';

const ROOT = new URL('../../../', import.meta.url);
function d1() {   // every real migration, so a renamed table or column fails here
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL('db/migrations/', ROOT)).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(`db/migrations/${file}`, ROOT), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => { const r = db.prepare(sql).run(...args); return {meta: {changes: Number(r.changes)}}; },
    all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args) ?? null});
  return {db, prepare: sql => statement(sql)};
}
const kv = () => { const m = new Map(); return {get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); }}; };
const env = () => ({STATS: d1(), WAITLIST: kv(), STATS_SALT: 'salt'});
const now = new Date('2026-12-24T09:00:00Z'), ID = '11111111-2222-4333-8444-555555555555';
let address = 0;
const ask = async (e, purpose = 'ai', install = ID) => { const r = await installToken(new Request('https://x/api/install-token', {method: 'POST', headers: {'CF-Connecting-IP': `198.51.100.${++address}`}, body: JSON.stringify({install, purpose})}), e, now); return {status: r.status, ...(await r.json())}; };
// One row naming the installation in `table`, every other needed column filled with something.
function use(e, table, install = ID) {
  const cols = e.STATS.db.prepare(`SELECT name, type, "notnull" AS must, dflt_value AS def, pk FROM pragma_table_info('${table}')`).all().filter(c => c.name === 'install' || ((c.must || c.pk) && c.def === null && !(c.pk && c.type === 'INTEGER')));
  e.STATS.db.prepare(`INSERT INTO ${table} (${cols.map(c => c.name).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map(c => (c.name === 'install' ? install : c.type === 'INTEGER' ? 1 : 'x')));
}

test('a new installation gets its key, and again while nothing is in use', async () => {
  const e = env(), key = await tokenFor(ID, e, 'ai');
  assert.deepEqual([await ask(e), await ask(e)], [{status: 200, ok: true, token: key}, {status: 200, ok: true, token: key}]);
});

test('an installation in use, by any of the tables, gets no second one; the answer is a used-up day\'s, it is counted and the owner is told', async () => {
  for (const table of IN_USE) {
    const e = env();
    use(e, table);
    assert.deepEqual(await ask(e), {status: 429, ok: false, error: 'limit reached for today'}, table);
    const seen = e.STATS.db.prepare("SELECT who, n FROM anomalies WHERE kind = 'key-again'").all();
    assert.equal(seen.length, 1, table);
    assert.ok(!ID.startsWith(seen[0].who), 'a digest, never the number');
    assert.equal((await ask(e, 'ai', ID.replace('1111', '9999'))).status, 200, `${table}: another installation is not touched`);
  }
  assert.equal(alertOf('key-again')?.wired, true);
});

// Written without the AI key: shared finds, health reports, votes, feedback and its thanks, the owner's own marks. A row here says nothing about whether the key was given.
const WITHOUT_KEY = ['telemetry', 'contributions', 'feedback', 'nofeed', 'board_reads', 'sitefacts', 'meaning_votes', 'host_uses', 'fill_cards', 'discovery_candidates', 'intel_facts', 'pool_served_total', 'trial_bonus', 'finder_reads', 'not_users', 'board_asks',
  'store_consents'];   // the old, empty table of www-stats: the records moved to their own database (RECORDS) on 31 Dec 2026; a later change drops it
test('every table that names an installation is on one of the two lists', () => {
  const {db} = d1(), named = db.prepare("SELECT m.name AS name FROM sqlite_master m, pragma_table_info(m.name) c WHERE m.type = 'table' AND c.name = 'install'").all().map(row => row.name).sort();
  assert.deepEqual(named.filter(name => !IN_USE.includes(name) && !WITHOUT_KEY.includes(name)), [], 'a new table: IN_USE (shared/first-key.js) when only an app with its key writes it, else WITHOUT_KEY here');
  assert.deepEqual([...IN_USE, ...WITHOUT_KEY].filter(name => !named.includes(name)), [], 'a list names a table that is gone');
});

test('the other keys are given as before', async () => {
  const e = env();
  use(e, 'pro_devices');
  for (const purpose of ['index', 'recipes', 'report']) assert.equal((await ask(e, purpose)).token, await tokenFor(ID, e, purpose));
});

test('a store that cannot answer gives no key; a table not made yet counts as empty', async () => {
  const broken = env(), real = broken.STATS.prepare;
  broken.STATS.prepare = sql => (/FROM pro_devices/.test(sql) ? {bind: () => ({first: async () => { throw new Error('D1_ERROR: overloaded'); }})} : real(sql));
  assert.equal((await ask(broken)).status, 503);
  const early = env();
  early.STATS.db.exec('DROP TABLE phones');
  assert.equal((await ask(early)).status, 200);
});
