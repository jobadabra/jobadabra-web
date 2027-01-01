// Everything a store holds is named as kept or removed by a takeover: a new table, fixed record or key fails here until someone decides (spec "Trusted computers").
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {PURPOSES} from '../../../../shared/store/keys.js';
import {migrate, TABLES} from '../../../../shared/store/schema.js';
import {KEPT, REMOVED, REPLACED} from '../../../../shared/store/takeover.js';

const named = (...lists) => lists.flat().sort();

test('every table, fixed record and key is handed over or removed, never both', () => {
  const db = new DatabaseSync(':memory:');
  migrate({sql: {exec: (q, ...v) => { const s = db.prepare(q); const rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return {toArray: () => rows.map(r => ({...r}))}; }}, transactionSync: work => work()});
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map(one => one.name);
  assert.deepEqual(named(KEPT.tables, REMOVED.tables, REPLACED.tables), tables.sort(), 'name the new table in shared/store/takeover.js');
  for (const kind of ['texts', 'settings']) assert.deepEqual(named(KEPT[kind], REMOVED[kind]), named(TABLES[kind].ids), `name the new ${kind} record`);
  assert.deepEqual(named(KEPT.keys, REMOVED.keys), named(PURPOSES), 'name the new key');
});

