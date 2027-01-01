// Guard: our database takes at most JOBS_MAX jobs an account (owner, 1 Jan 2027). At the cap only NEW jobs are refused: nothing is deleted, and changes, applications and deletes go on.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {AccountStore} from '../../../shared/store/account-store.js';
import {codecFrom} from '../../../shared/store/keys.js';
import {JOBS_MAX, jobLimit, jobRoom} from '../../../shared/store/limits.js';
import {migrate} from '../../../shared/store/schema.js';
import {push} from '../../../shared/store/sync.js';
import {moving} from '../../../shared/store/move.js';

function storage() {
  const db = new DatabaseSync(':memory:');
  return {db, sql: {exec: (q, ...v) => { const s = db.prepare(q); const rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return {toArray: () => rows.map(r => ({...r}))}; }}, transactionSync: work => work()};
}
const limits = rows => ({STATS: {prepare: () => ({bind: account => ({first: async () => (rows[account] ? {jobs: rows[account]} : null)})})}});
async function world(filled) {
  const held = storage();
  migrate(held);
  const store = new AccountStore(held, await codecFrom(new Uint8Array(32).fill(7)));
  for (let i = 0; i < filled; i++) held.db.prepare("INSERT INTO matches (id, url_hash, status, rev, writer, deleted) VALUES (?, ?, 'Open', 0, 'mac', 0)").run(`seed${i}`, `hash${i}`);
  return {held, store};
}
const match = (n, extra = {}) => ({opId: `op-00000${n}`, table: 'matches', id: String(n).repeat(32), urlKey: `x.test/${n}`, base: 0, set: {title: `Job ${n}`, status: 'Open'}, was: {}, ...extra});

test('the cap is the same for every account, and one row raises one account; a row that cannot be read leaves the common one', async () => {
  assert.deepEqual([JOBS_MAX, await jobLimit(limits({}), 'acc_a'), await jobLimit(limits({acc_a: 25_000}), 'acc_a'), await jobLimit(limits({acc_a: 5}), 'acc_a')], [10_000, 10_000, 25_000, 10_000]);
  assert.equal(await jobLimit({STATS: {prepare: () => { throw new Error('down'); }}}, 'acc_a'), null);
});

test('at the cap a new job is refused and goes in later; a change, an application and a delete go on, and nothing is removed', async () => {
  const {held, store} = await world(JOBS_MAX - 1), room = () => jobRoom(limits({}), held, 'acc_a');
  const [one, two] = await push(store, [match(1), match(2)], {writer: 'mac', room: room()});
  assert.deepEqual([one.status, two.status, two.why], ['ok', 'refused', 'job limit']);
  const count = () => held.db.prepare('SELECT COUNT(*) AS n FROM matches WHERE deleted = 0').get().n;
  assert.equal(count(), JOBS_MAX);
  const [changed, applied] = await push(store, [match(1, {opId: 'op-000003', base: one.rev, set: {title: 'Changed'}}),
    {opId: 'op-000004', table: 'applications', id: 'a2', urlKey: 'x.test/2', base: 0, set: {stage: 'Applied'}}], {writer: 'mac', room: room()});
  assert.deepEqual([changed.status, applied.status], ['ok', 'ok']);
  const [gone] = await push(store, [match(1, {opId: 'op-000005', base: changed.rev, delete: true})], {writer: 'mac', room: room()});
  const [later] = await push(store, [match(2)], {writer: 'mac', room: room()});
  assert.deepEqual([gone.status, later.status, count()], ['ok', 'ok', JOBS_MAX]);
});

test('a move that brings more jobs than the cap is refused before anything is touched, and every answer says the cap', async () => {
  const {held, store} = await world(3), env = {...limits({}), STORE_FILES: {list: async () => ({objects: []}), delete: async () => {}}};
  const go = async body => (await moving(env, held, 'acc_a', body, 'dev_x', () => store.storeId(), new Date())).json();   // clock: relative a move's times are only compared with each other
  assert.equal((await go({do: 'state'})).jobLimit, JOBS_MAX);
  const no = await go({do: 'begin', moveId: 'move-0001', expect: {matches: JOBS_MAX + 1}});
  assert.deepEqual([no.why, no.jobLimit, no.have, (await go({do: 'state'})).state], ['job limit', JOBS_MAX, JOBS_MAX + 1, 'mac']);
  assert.equal(held.db.prepare('SELECT COUNT(*) AS n FROM matches').get().n, 3);
  assert.equal((await go({do: 'begin', moveId: 'move-0001', expect: {matches: JOBS_MAX}})).state, 'moving');
});

test('a delete frees its place in the same request; a number that cannot be read keeps the job waiting; a move has a little slack', async () => {
  const {held, store} = await world(JOBS_MAX - 1);
  const [one] = await push(store, [match(1)], {writer: 'mac', room: jobRoom(limits({}), held, 'acc_a')});
  const swapped = await push(store, [match(1, {opId: 'op-000006', base: one.rev, delete: true}), match(2)], {writer: 'mac', room: jobRoom(limits({}), held, 'acc_a')});
  assert.deepEqual(swapped.map(r => r.status), ['ok', 'ok']);
  const down = {STATS: {prepare: () => { throw new Error('down'); }}};
  assert.equal((await push(store, [match(3)], {writer: 'mac', room: jobRoom(down, held, 'acc_a')}))[0].status, 'busy');
  assert.equal((await push(store, [match(3)], {writer: 'mac', room: jobRoom(limits({}), held, 'acc_a', {slack: 0.1})}))[0].status, 'ok');
});
