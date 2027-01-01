// The person answered "No, it was not sent" about a job: nothing went out, so the job is theirs to delete or move again (sync.js: locked only while a claim is not "nothing pressed").
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {AccountStore} from '../../../../shared/store/account-store.js';
import {codecFrom} from '../../../../shared/store/keys.js';
import {push} from '../../../../shared/store/sync.js';
import {migrate} from '../../../../shared/store/schema.js';

async function make() {
  const db = new DatabaseSync(':memory:');
  const storage = {sql: {exec: (q, ...v) => { const s = db.prepare(q); const rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return {toArray: () => rows.map(r => ({...r}))}; }}, transactionSync: work => work()};
  migrate(storage);
  return new AccountStore(storage, await codecFrom(new Uint8Array(32).fill(7)));
}
const link = 'https://jobs.example/acme/1';
const op = (opId, fields) => ({opId, table: 'applications', id: 'a1', urlKey: link, base: 0, ...fields});

test('a job answered "not sent" can be deleted', async () => {
  const store = await make();
  const [made] = await push(store, [op('op-000001', {set: {stage: 'Applying', title: 'Engineer'}})], {writer: 'mac'});
  await store.claimSend(link, {writer: 'server', attempt: 'try-1', call: 'c/1'});
  assert.equal((await store.answerNotSent(link, 'try-1')).ok, true);
  const [gone] = await push(store, [op('op-000002', {base: made.rev, delete: true})], {writer: 'mac'});
  assert.deepEqual([gone.status, gone.why], ['ok', undefined]);
});

test('it can also move back before Send; its link stays, so that only the person\'s own Send can follow', async () => {
  const store = await make();
  const [made] = await push(store, [op('op-000001', {set: {stage: 'Applied', applied_on: '2027-01-01'}})], {writer: 'mac'});
  await store.claimSend(link, {writer: 'server', attempt: 'try-1', call: 'c/1'});
  await store.answerNotSent(link, 'try-1');
  const [back] = await push(store, [op('op-000002', {base: made.rev, set: {stage: 'Saved', applied_on: ''}, was: {stage: 'Applied', applied_on: '2027-01-01'}})], {writer: 'mac'});
  assert.deepEqual([back.status, back.kept], ['ok', undefined]);
  const [moved] = await push(store, [op('op-000003', {base: back.rev, urlKey: 'https://jobs.example/other', set: {title: 'Engineer'}})], {writer: 'mac'});
  assert.deepEqual([moved.status, moved.why], ['refused', 'sent']);
});

test('a Send nobody could confirm, and one on its way, keep the job locked', async () => {
  for (const end of ['unknown', null]) {
    const store = await make();
    const [made] = await push(store, [op('op-000001', {set: {stage: 'Applied'}})], {writer: 'mac'});
    const {claim} = await store.claimSend(link, {writer: 'server', attempt: 'try-1', call: 'c/1'});
    if (end) await store.finishSend(link, claim, end, {attempt: 'try-1', call: 'c/1'});
    const [gone] = await push(store, [op('op-000002', {base: made.rev, delete: true})], {writer: 'mac'});
    assert.deepEqual([gone.status, gone.why], ['refused', 'sent'], String(end));
  }
});
