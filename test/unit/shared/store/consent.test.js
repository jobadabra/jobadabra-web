// The consent record of the server store (shared/store/consent.js): no current yes, no store.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {KINDS, VERSIONS, agree, agreed, withdraw} from '../../../../shared/store/consent.js';

function env() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../../../../db/record-migrations/0001_store_records.sql', import.meta.url), 'utf8'));
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => db.prepare(text).run(...args), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  return {db, RECORDS: {prepare: text => statement(text)}};
}
const words = {store: 2, sensitive: 1, sending: 1};
const who = {account: 'acc_a', install: 'i1'};
const now = new Date('2026-12-30T12:00:00Z');

test('as shipped no words are approved, so nobody can say yes', async () => {
  const e = env();
  assert.deepEqual(VERSIONS, {store: 0, sensitive: 0, sending: 0});
  for (const kind of KINDS) {
    assert.deepEqual(await agree(e, {...who, kind, version: 0}, now), {ok: false, error: 'no words', version: 0});
    assert.equal(await agreed(e, 'acc_a', kind), false);
  }
  assert.equal(e.db.prepare('SELECT COUNT(*) AS n FROM store_consents').get().n, 0);
});

test('a yes counts for its own account, kind and words only', async () => {
  const e = env();
  assert.equal((await agree(e, {...who, kind: 'store', version: 1}, now, words)).error, 'other words');
  assert.deepEqual(await agree(e, {...who, kind: 'store', version: 2}, now, words), {ok: true});
  assert.equal(await agreed(e, 'acc_a', 'store', words), true);
  assert.equal(await agreed(e, 'acc_b', 'store', words), false);
  assert.equal(await agreed(e, 'acc_a', 'sensitive', words), false);   // off until its own yes
  assert.equal(await agreed(e, 'acc_a', 'store', {...words, store: 3}), false);
});

test('sending stands on the yes to the store; sensitive stands alone; taking the store back takes both', async () => {
  const e = env(), sends = {...words, sending: 1};
  assert.equal((await agree(e, {...who, kind: 'sending', version: 1}, now, sends)).error, 'store first');
  assert.deepEqual(await agree(e, {...who, kind: 'sensitive', version: 1}, now, sends), {ok: true}, 'someone on Always on with no account copy');
  await agree(e, {...who, kind: 'store', version: 2}, now, sends);
  await agree(e, {...who, kind: 'sending', version: 1}, now, sends);
  assert.equal(await agreed(e, 'acc_a', 'sending', sends), true);
  await withdraw(e, 'acc_a', 'sensitive', now);
  assert.deepEqual([await agreed(e, 'acc_a', 'store', sends), await agreed(e, 'acc_a', 'sensitive', sends)], [true, false]);
  await agree(e, {...who, kind: 'sensitive', version: 1}, now, sends);
  await withdraw(e, 'acc_a', 'store', now);
  await agree(e, {...who, kind: 'store', version: 2}, now, sends);
  assert.deepEqual([await agreed(e, 'acc_a', 'sensitive', sends), await agreed(e, 'acc_a', 'sending', sends)], [false, false]);   // saying yes to the store again brings neither back
  assert.equal(e.db.prepare('SELECT COUNT(*) AS n FROM store_consents').get().n, 5);   // every yes is still on record
});

test('a database that cannot answer is a no, and a withdrawal that fails says so', async () => {
  const broken = {RECORDS: {prepare: () => { const s = {bind: () => s, first: async () => { throw new Error('away'); }, run: async () => { throw new Error('away'); }}; return s; }}};
  assert.equal(await agreed(broken, 'acc_a', 'store', words), false);
  await assert.rejects(() => withdraw(broken, 'acc_a', 'store', now), /away/);
  assert.equal(await agreed({}, 'acc_a', 'store', words), false);   // no database bound, as on staging
});
