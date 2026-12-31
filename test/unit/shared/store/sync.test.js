// Pushing a computer's changes into the account's store (shared/store/sync.js): merge, conflicts, deletes, and Sent never undone.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {AccountStore} from '../../../../shared/store/account-store.js';
import {codecFrom} from '../../../../shared/store/keys.js';
import {push} from '../../../../shared/store/sync.js';

async function make() {
  const db = new DatabaseSync(':memory:');
  const storage = {sql: {exec: (q, ...v) => { const s = db.prepare(q); const rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return {toArray: () => rows.map(r => ({...r}))}; }}, transactionSync: work => work()};
  return new AccountStore(storage, await codecFrom(new Uint8Array(32).fill(7)));
}
const link = 'https://jobs.example/acme/1';
let n = 0;
const op = (fields = {}) => ({opId: `op-${String(n += 1).padStart(6, '0')}`, table: 'applications', id: 'a1', urlKey: link, base: 0, ...fields});
const send = async (store, one, writer = 'mac') => (await push(store, [one], {writer}))[0];
const data = async store => (await store.get('applications', 'a1'))?.data;
const lost = async store => (await store.list('conflicts')).map(c => c.data.lost);

async function seeded() {
  const store = await make();
  const made = await send(store, op({set: {stage: 'Saved', notes: 'one', title: 'Engineer'}}));
  return {store, rev: made.rev};
}

test('different fields merge; the same field keeps the server\'s value and remembers the other', async () => {
  const {store, rev} = await seeded();
  await send(store, op({base: rev, set: {notes: 'from the phone'}, was: {notes: 'one'}}), 'phone');
  const late = await send(store, op({base: rev, set: {title: 'Staff engineer', notes: 'from the mac'}, was: {title: 'Engineer', notes: 'one'}}));
  assert.deepEqual([late.status, late.kept], ['ok', ['notes']]);
  assert.deepEqual(await data(store), {stage: 'Saved', notes: 'from the phone', title: 'Staff engineer'});
  assert.deepEqual(await lost(store), [{notes: 'from the mac'}]);
});

test('a repeated op does nothing and answers the same', async () => {
  const {store, rev} = await seeded();
  const once = op({base: rev, set: {notes: 'two'}, was: {notes: 'one'}});
  const first = await send(store, once);
  await send(store, op({base: first.rev, set: {notes: 'three'}, was: {notes: 'two'}}));
  assert.deepEqual(await send(store, once), first);
  assert.equal((await data(store)).notes, 'three');
  assert.deepEqual(await lost(store), []);
});

test('a delete loses to a newer edit, and a deleted record is not brought back', async () => {
  const {store, rev} = await seeded();
  const edit = await send(store, op({base: rev, set: {notes: 'two'}, was: {notes: 'one'}}));
  assert.deepEqual([(await send(store, op({base: rev, delete: true}))).why, (await data(store)).notes], ['newer', 'two']);
  assert.equal((await send(store, op({base: edit.rev, delete: true}))).status, 'ok');
  assert.equal((await send(store, op({base: rev, set: {notes: 'late'}, was: {notes: 'one'}}))).status, 'gone');
  assert.equal(await data(store), undefined);
  assert.deepEqual(await lost(store), [{notes: 'late'}]);
});

test('Sent is never undone', async () => {
  const {store, rev} = await seeded();
  const {claim} = await store.claimSend(link, {writer: 'server'});
  await store.finishSend(link, claim, 'sent');
  const applied = await send(store, op({base: rev, set: {stage: 'Applied', applied_on: '2026-12-30'}, was: {stage: 'Saved'}}));
  const back = await send(store, op({base: applied.rev, set: {stage: 'Saved', applied_on: '', notes: 'kept'}, was: {stage: 'Applied', notes: 'one'}}));
  assert.deepEqual(back.kept, ['stage', 'applied_on']);
  assert.deepEqual([(await data(store)).stage, (await data(store)).applied_on, (await data(store)).notes], ['Applied', '2026-12-30', 'kept']);
  assert.equal((await send(store, op({base: back.rev, delete: true}))).why, 'sent');
  assert.equal((await send(store, op({base: back.rev, urlKey: 'https://jobs.example/other', set: {notes: 'x'}, was: {notes: 'kept'}}))).why, 'sent');
  assert.equal((await send(store, op({base: back.rev, set: {stage: 'Rejected'}, was: {stage: 'Applied'}}))).status, 'ok');
});

test('a store that fails asks for the change again; only a wrong one is invalid', async () => {
  const {store, rev} = await seeded();
  const change = op({base: rev, set: {notes: 'two'}, was: {notes: 'one'}});
  const put = store.put.bind(store);
  store.put = async () => { throw new Error('database away'); };
  assert.equal((await send(store, change)).status, 'busy');
  store.put = put;
  assert.equal((await send(store, change)).status, 'ok');
  assert.equal((await data(store)).notes, 'two');
  assert.equal((await send(store, op({base: 0, id: 'a9', urlKey: 'k9', set: {notes: 'x'.repeat(1100000)}}))).status, 'invalid');
});

test('a Send that pressed nothing locks nothing; bad ops are turned away one by one', async () => {
  const {store, rev} = await seeded();
  const {claim} = await store.claimSend(link, {writer: 'mac'});
  await store.finishSend(link, claim, 'failed_before_send');
  assert.equal((await send(store, op({base: rev, delete: true}))).status, 'ok');
  const results = await push(store, [op({table: 'vault', set: {a: 1}}), op({table: 'conflicts', set: {a: 1}}), {opId: 'short'}, op({id: 'a2', urlKey: 'https://jobs.example/2', set: {stage: 'Saved'}})], {writer: 'mac'});
  assert.deepEqual(results.map(r => r.status), ['invalid', 'invalid', 'invalid', 'ok']);
  await assert.rejects(() => push(store, [], {writer: 'server'}), /who is pushing/);
});

test('a Profile text and its screen mark never merge apart: a conflict loses the whole op', async () => {
  const store = await make();
  const mark = flagged => ({v: 1, at: '2026-12-31', flagged, stored: false});
  const text = fields => op({table: 'texts', id: 'profile', ...fields});
  const made = await send(store, text({set: {markdown: 'one', screen: mark(0)}}));
  await send(store, text({base: made.rev, set: {markdown: 'two', screen: mark(1)}, was: {markdown: 'one', screen: mark(0)}}));
  const late = await send(store, text({base: made.rev, set: {markdown: 'other', screen: mark(0)}, was: {markdown: 'one', screen: mark(0)}}));
  assert.deepEqual(late.kept, ['markdown', 'screen']);
  assert.deepEqual((await store.get('texts', 'profile')).data, {markdown: 'two', screen: mark(1)});
  assert.deepEqual(await lost(store), [{markdown: 'other', screen: mark(0)}]);
});

test('a sensitive record that moves while it is removed fails the removal, and the next try takes it', async () => {
  const store = await make();
  await push(store, [{opId: 'op-moved-1', table: 'texts', id: 'sensitive', base: 0, set: {markdown: 'a made-up line'}}], {writer: 'mac', sensitive: true});
  const list = store.list.bind(store);
  store.list = async table => (await list(table)).map(one => ({...one, rev: one.rev - 1}));   // as if it was written again after being listed
  await assert.rejects(store.dropSensitive(), /moved while/);
  assert.ok((await store.get('texts', 'sensitive'))?.data);
  store.list = list;
  assert.equal(await store.dropSensitive(), 1);
});
