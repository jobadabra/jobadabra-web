// Putting one account's database back (admin/store-put-back.js, shared/store/put-back.js): the records go back; sent jobs, phones, the move and the change number do not.
// Cloudflare's restore is stood in for: a bookmark is a copy of every table, put back when the object stops.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {storePutBack} from '../../../admin/store-put-back.js';
import {AccountStore} from '../../../shared/store/account-store.js';
import {AccountStoreObject} from '../../../shared/store/object.js';

const codec = {seal: async bytes => bytes, open: async sealed => sealed, hash: async value => `h${Buffer.from(value).toString('hex')}`};
function storage() {
  const db = new DatabaseSync(':memory:'), copies = [];
  const all = sql => db.prepare(sql).all();
  const copy = () => all("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%'").map(table => ({...table, rows: all(`SELECT * FROM ${table.name}`)}));
  const back = tables => { for (const {name, sql, rows} of tables) { db.exec(`DROP TABLE IF EXISTS ${name}; ${sql}`); for (const row of rows) db.prepare(`INSERT INTO ${name} VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row)); } };
  return {db, sql: {exec: (q, ...v) => { const s = db.prepare(q), rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return {toArray: () => rows.map(r => ({...r}))}; }},
    transactionSync: work => work(), bookmark: () => String(copies.push(copy()) - 1),
    async getBookmarkForTime() { return this.marked; },
    async onNextSessionRestoreBookmark(mark) { this.next = mark; return this.bookmark(); },
    restart() { if (this.next !== undefined) back(copies[Number(this.next)]); this.next = undefined; }};
}
function bucket() {
  const held = new Map();
  return {held, get: async n => (held.has(n) ? {arrayBuffer: async () => held.get(n).slice().buffer} : null), put: async (n, bytes) => { held.set(n, new Uint8Array(bytes)); }, delete: async n => { held.delete(n); }};
}

test('records go back to the moment asked; what was sent, the allowed phones, the move and the change number stay; it can be undone; nobody but the owner\'s key', async () => {
  const kept = storage(), env = {STATS_KEY: 'k', STATS_API_KEY: 'api-key', STORE_FILES: bucket()};
  let object;
  const start = () => { object = new AccountStoreObject({storage: kept, abort: () => { kept.restart(); start(); throw new Error('aborted'); }}, env); };
  start();
  env.ACCOUNT_STORE = {jurisdiction: () => ({idFromName: name => name, get: () => ({fetch: (url, init) => object.fetch(new Request(url, init))})})};
  const store = new AccountStore(kept, codec), id = store.storeId();
  const meta = name => kept.db.prepare('SELECT value FROM meta WHERE name = ?').get(name)?.value;
  const held = () => kept.db.prepare('SELECT id FROM events WHERE deleted = 0 ORDER BY id').all().map(row => row.id);
  await store.put('events', {id: 'before', data: {app_id: 'a1', kind: 'Applied'}}, {writer: 'mac'});
  store.phone('phone-removed-later', true);
  await store.trust({id: 'a'.repeat(32), secret: 'b'.repeat(64)}, {claim: true});
  kept.marked = kept.bookmark();
  await store.put('events', {id: 'after', data: {app_id: 'a1', kind: 'Note'}}, {writer: 'mac'});
  await store.claimSend('example.com/jobs/1', {writer: 'mac', by: 'person'});
  store.phone('phone-removed-later', false);
  kept.db.exec('DELETE FROM trusted');   // that computer's access taken away since
  const rev = meta('rev');

  const ask = (body, key = 'api-key') => storePutBack(new Request('https://x/admin/store/put-back', {method: 'POST', headers: {Authorization: `Bearer ${key}`}, body: JSON.stringify({account: 'acc_a', ...body})}), env);
  const at = new Date(Date.now() - 3600000).toISOString();   // clock: relative (an hour ago; the route takes only the last 30 days)
  assert.equal((await ask({at}, 'wrong')).status, 404);
  assert.equal((await ask({at: '2001-01-01T00:00:00Z'})).status, 409);
  const done = await ask({at}), {undo} = await done.json();
  assert.equal(done.status, 200);
  assert.deepEqual(held(), ['before']);
  assert.equal((await store.claimSend('example.com/jobs/1', {writer: 'mac', by: 'person'})).ok, false, 'a job sent since is not sent again');
  assert.equal(store.phoneAllowed('phone-removed-later'), false);
  assert.equal(kept.db.prepare('SELECT COUNT(*) AS n FROM trusted').get().n, 0, 'a computer shut out since stays shut out');
  assert.ok(meta('rev') >= rev);
  assert.notEqual(store.storeId(), id);
  assert.equal(env.STORE_FILES.held.size, 0, 'the note is gone');

  assert.equal((await ask({undo})).status, 200);
  assert.deepEqual(held(), ['after', 'before']);
});
