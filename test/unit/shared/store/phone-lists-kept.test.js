// Guard: the store object has 128 MB. The phone's list reads a few rows at a time, and an unchanged account's list is handed out again instead of built again.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {AccountStore} from '../../../../shared/store/account-store.js';
import {codecFrom} from '../../../../shared/store/keys.js';
import {phoneLists} from '../../../../shared/store/phone-lists.js';
import {migrate} from '../../../../shared/store/schema.js';

const NOW = Date.parse('2027-01-01T10:00:00Z');
async function world() {
  const db = new DatabaseSync(':memory:'), most = {rows: 0};
  const storage = {sql: {exec: (q, ...v) => { const s = db.prepare(q); const rows = s.columns().length ? s.all(...v) : (s.run(...v), []); if (q.includes('FROM matches')) most.rows = Math.max(most.rows, rows.length); return {toArray: () => rows.map(r => ({...r}))}; }}, transactionSync: work => work()};
  migrate(storage);
  const store = new AccountStore(storage, await codecFrom(new Uint8Array(32).fill(7)));
  const add = n => store.put('matches', {urlKey: `x.test/${n}`, data: {url: `https://x.test/${n}`, title: `Role ${n}`, status: 'Open', fit: 60, first_seen: '2027-01-01', posting_text: `posting ${n}`}}, {writer: 'mac'});
  return {store, add, most};
}

test('read in small batches, built once while nothing changes, built again after a change or in another hour', async () => {
  const {store, add, most} = await world();
  for (let n = 0; n < 120; n++) await add(n);
  const kept = {}, first = await phoneLists(store, [], NOW, kept);
  assert.equal(most.rows, 50);
  assert.equal(await phoneLists(store, [], NOW + 60_000, kept), first);
  assert.notEqual(await phoneLists(store, [], NOW + 3_600_000, kept), first);
  const again = await phoneLists(store, [], NOW, kept);
  await add(120);
  assert.notEqual((await phoneLists(store, [], NOW, kept)).rev, again.rev);
});
