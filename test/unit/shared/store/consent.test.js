// The consent record of the server store (shared/store/consent.js): no current yes, no store.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {KINDS, VERSIONS, agree, agreed, withdraw} from '../../../../shared/store/consent.js';

function env() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../../../../db/record-migrations/0001_store_records.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../../../../db/record-migrations/0002_sent_key.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../../../../db/record-migrations/0003_sent_attempt.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../../../../db/record-migrations/0004_sent_call.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../../../../db/record-migrations/0005_sent_presses.sql', import.meta.url), 'utf8'));
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => db.prepare(text).run(...args), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  return {db, RECORDS: {prepare: text => statement(text)}};
}
const words = {store: 2, sending: 1};
const who = {account: 'acc_a', install: 'i1'};
const now = new Date('2026-12-30T12:00:00Z');

test('as shipped the store\'s words are version 3 and sending has none, and nothing is kept until a yes', async () => {
  const e = env();
  assert.deepEqual(VERSIONS, {store: 3, sending: 0, prepare: 0});
  assert.deepEqual(await agree(e, {...who, kind: 'store', version: 1}, now), {ok: false, error: 'other words', version: 3});
  for (const kind of ['sending', 'prepare']) assert.deepEqual(await agree(e, {...who, kind, version: 0}, now), {ok: false, error: 'no words', version: 0});
  for (const kind of KINDS) assert.equal(await agreed(e, 'acc_a', kind), false);
  assert.equal(e.db.prepare('SELECT COUNT(*) AS n FROM store_consents').get().n, 0);
});

test('a yes counts for its own account, kind and words only', async () => {
  const e = env();
  assert.equal((await agree(e, {...who, kind: 'store', version: 1}, now, words)).error, 'other words');
  assert.deepEqual(await agree(e, {...who, kind: 'store', version: 2}, now, words), {ok: true});
  assert.equal(await agreed(e, 'acc_a', 'store', words), true);
  assert.equal(await agreed(e, 'acc_b', 'store', words), false);
  assert.equal(await agreed(e, 'acc_a', 'store', {...words, store: 3}), false);
});

test('sending stands on the yes to the store, and taking the store back takes both', async () => {
  const e = env();
  assert.equal((await agree(e, {...who, kind: 'sending', version: 1}, now, words)).error, 'store first');
  await agree(e, {...who, kind: 'store', version: 2}, now, words);
  await agree(e, {...who, kind: 'sending', version: 1}, now, words);
  assert.equal(await agreed(e, 'acc_a', 'sending', words), true);
  await withdraw(e, 'acc_a', 'store', now);
  await agree(e, {...who, kind: 'store', version: 2}, now, words);
  assert.equal(await agreed(e, 'acc_a', 'sending', words), false, 'saying yes to the store again does not bring it back');
  assert.equal(e.db.prepare('SELECT COUNT(*) AS n FROM store_consents').get().n, 3, 'every yes is still on record');
});

test('a database that cannot answer is a no, and a withdrawal that fails says so', async () => {
  const broken = {RECORDS: {prepare: () => { const s = {bind: () => s, first: async () => { throw new Error('away'); }, run: async () => { throw new Error('away'); }}; return s; }}};
  assert.equal(await agreed(broken, 'acc_a', 'store', words), false);
  await assert.rejects(() => withdraw(broken, 'acc_a', 'store', now), /away/);
  assert.equal(await agreed({}, 'acc_a', 'store', words), false);   // no database bound, as on staging
});
