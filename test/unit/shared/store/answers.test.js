// Answers as records in the account's store (shared/store/sync.js answerOp): a removal wins, a private one leaves nothing behind.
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
let n = 0;
const op = (fields = {}) => ({opId: `op-${String(n += 1).padStart(6, '0')}`, table: 'answers', id: 'q1', base: 0, ...fields});
const send = async (store, one, options = {}) => (await push(store, [one], {writer: 'mac', ...options}))[0];
const value = async store => (await store.get('answers', 'q1'))?.data.value;
const kept = async store => (await store.list('conflicts')).map(c => c.data.lost.value);
const answer = (more = {}) => ({section: 'work', question: 'Notice?', value: 'one month', private: false, ...more});
const seeded = async (more, options) => {
  const store = await make(), made = await send(store, op({set: answer(more)}), options);
  return {store, rev: made.rev};
};

test('a removal wins over a change that had not seen it; only a change that saw it brings the row back', async () => {
  const {store, rev} = await seeded();
  const changed = await send(store, op({base: rev, set: {value: 'two months'}, was: {value: 'one month'}}));
  const gone = await send(store, op({delete: true, base: rev}));
  assert.deepEqual([changed.status, gone.status, await value(store), await kept(store)], ['ok', 'ok', undefined, ['two months']]);
  for (const base of [0, rev, changed.rev]) assert.equal((await send(store, op({base, set: answer({value: `late ${base}`})}))).status, 'gone');
  assert.equal(await value(store), undefined);
  assert.equal((await send(store, op({base: gone.rev, set: answer({value: 'again'})}))).status, 'ok');
  assert.equal(await value(store), 'again');
});

test('a stale change keeps the value the account holds and remembers the other', async () => {
  const {store, rev} = await seeded();
  await send(store, op({base: rev, set: {value: 'two'}, was: {value: 'one month'}}));
  await send(store, op({base: rev, set: {value: 'three'}, was: {value: 'one month'}}));
  assert.deepEqual([await value(store), await kept(store)], ['two', ['three']]);
});

test('a private answer needs a yes that covers it, and its removal leaves no value anywhere', async () => {
  const refused = await send(await make(), op({set: answer({private: true})}));
  assert.deepEqual([refused.status, refused.why], ['refused', 'no consent']);
  const yes = {privateOk: true}, {store, rev} = await seeded({private: true, value: 'secret one'}, yes);
  await send(store, op({base: rev, set: {value: 'secret two'}, was: {value: 'secret one'}}), yes);
  await send(store, op({base: rev, set: {value: 'secret three'}, was: {value: 'secret one'}}), yes);
  assert.deepEqual(await kept(store), ['secret three']);
  const gone = await send(store, op({delete: true, base: rev}));   // stale, and without the yes: a removal always goes in
  assert.deepEqual([gone.status, await value(store), await kept(store)], ['ok', undefined, []]);
  assert.equal((await send(store, op({base: rev, set: {value: 'secret four'}}), yes)).status, 'gone');
  assert.deepEqual(await kept(store), []);
});

test('only a computer writes answers, and one says whether it is private', async () => {
  const store = await make();
  assert.equal((await push(store, [op({set: answer()})], {writer: 'phone'}))[0].status, 'invalid');
  assert.equal((await send(store, op({set: {value: 'x'}}))).status, 'invalid');
});

test('private is true or false, and a private answer stays private', async () => {
  for (const flag of [1, '1', 'true']) assert.equal((await send(await make(), op({set: answer({private: flag})}))).status, 'invalid');
  const {store, rev} = await seeded();
  assert.equal((await send(store, op({base: rev, set: {private: 1}}))).status, 'invalid');
  const yes = {privateOk: true}, secret = await seeded({private: true}, yes);
  assert.equal((await send(secret.store, op({base: secret.rev, set: {private: false}}), yes)).status, 'invalid');
});

test('a removal that arrives before its answer still wins', async () => {
  const store = await make(), gone = await send(store, op({delete: true}));
  assert.equal(gone.status, 'ok');
  assert.equal((await send(store, op({set: answer()}))).status, 'gone');
  assert.equal(await value(store), undefined);
});

test('an answer made private by a stale change is private, and so is what was kept of it', async () => {
  const yes = {privateOk: true}, {store, rev} = await seeded();
  await send(store, op({base: rev, set: {value: 'two'}, was: {value: 'one month'}}));
  await send(store, op({base: rev, set: {value: 'three'}, was: {value: 'one month'}}));
  await send(store, op({base: rev, set: {value: 'secret', private: true}, was: {value: 'two'}}), yes);
  assert.equal((await store.get('answers', 'q1')).data.private, true);
  assert.deepEqual((await store.list('conflicts')).map(c => c.data.private), [true]);
});
