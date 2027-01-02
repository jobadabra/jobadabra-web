// Pushing a computer's changes into the account's store (shared/store/sync.js): merge, conflicts, deletes, and Sent never undone.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {AccountStore} from '../../../../shared/store/account-store.js';
import {keepFile} from '../../../../shared/store/account-files.js';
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

test('answers to private form questions are never kept; a Profile needs no mark', async () => {
  const store = await make();
  assert.deepEqual(await send(store, op({table: 'texts', id: 'sensitive', set: {markdown: 'a made-up line'}})).then(r => [r.status, r.why]), ['refused', 'not kept']);
  assert.equal(await store.get('texts', 'sensitive'), null);
  assert.equal((await send(store, op({table: 'texts', id: 'profile', set: {markdown: 'as written'}}))).status, 'ok');
});

// Which is newer (the computer's desktop/lib/store-age.js): the person's time goes in as an age and comes back as an age, so no two computers' clocks are compared.
const clocked = async () => { const store = await make(); let time = Date.parse('2026-12-31T12:00:00Z'); store.now = () => new Date(time); return {store, later: seconds => { time += seconds * 1000; }}; };
const stageOp = (base, stage, was, age) => op({base, set: {stage}, was: {stage: was}, ...(age === undefined ? {} : {age: {stage: age}})});

test('a kept stage is answered with their value and how long ago the person set it', async () => {
  const {store, later} = await clocked();
  const made = await send(store, op({set: {stage: 'Saved'}}));
  await send(store, stageOp(made.rev, 'Interview', 'Saved', 100), 'phone');
  later(50);
  const late = stageOp(made.rev, 'Applied', 'Saved', 10);
  const answer = await send(store, late);
  assert.deepEqual([answer.kept, answer.theirs], [['stage'], {stage: {value: 'Interview', age: 150}}]);
  later(30);
  assert.equal((await send(store, late)).theirs.stage.age, 180, 'a repeat says the age by then');
  // The newer one goes again from the answered rev, and merges like any change.
  const again = await send(store, stageOp(answer.rev, 'Applied', 'Interview', 90));
  assert.deepEqual([again.kept, (await data(store)).stage], [undefined, 'Applied']);
  assert.equal((await send(store, stageOp(made.rev, 'Offer', 'Saved', 1))).theirs.stage.age, 90);
});

test('no person\'s time is null: an old app, or a value the server wrote itself', async () => {
  const {store} = await clocked();
  const made = await send(store, op({set: {stage: 'Saved'}, age: {stage: 5}}));
  const plain = await send(store, stageOp(made.rev, 'Interview', 'Saved'));
  assert.equal((await send(store, stageOp(made.rev, 'Offer', 'Saved', 1))).theirs.stage.age, null);
  const timed = await send(store, stageOp(plain.rev, 'Offer', 'Interview', 7));
  await store.put('applications', {id: 'a1', urlKey: link, data: {stage: 'Rejected'}}, {writer: 'server', base: timed.rev});
  assert.equal((await send(store, stageOp(made.rev, 'Offer', 'Saved', 1))).theirs.stage.age, null, 'the older time does not stick to another value');
});

test('the same value keeps the later time; a write that leaves the stage keeps it; nonsense is no time', async () => {
  const {store} = await clocked();
  const made = await send(store, op({set: {stage: 'Interview'}, age: {stage: 100}}));
  const theirs = async () => (await send(store, stageOp(made.rev, 'Offer', 'Saved', 1))).theirs.stage.age;
  await send(store, stageOp(made.rev, 'Interview', 'Saved', 500));
  assert.equal(await theirs(), 100);
  await send(store, stageOp(made.rev, 'Interview', 'Saved', 40));
  assert.equal(await theirs(), 40);
  await send(store, op({base: 0, set: {notes: 'x'}, was: {}}));
  assert.equal(await theirs(), 40);
  for (const age of [-1, 'soon', 1e12, null]) {
    const fresh = await send(store, op({id: `b${n}`, urlKey: `https://jobs.example/b/${n}`, set: {stage: 'Saved'}, age: {stage: age}}));
    assert.equal(store.personAt('applications', fresh.id), null, String(age));
  }
});

test('a stage that would undo a Send is locked, and a match\'s status is timed the same way', async () => {
  const {store} = await clocked();
  const made = await send(store, op({set: {stage: 'Applied', applied_on: '2026-12-31'}, age: {stage: 20}}));
  const {claim} = await store.claimSend(link, {writer: 'server'});
  await store.finishSend(link, claim, 'sent');
  const undo = await send(store, stageOp(made.rev, 'Saved', 'Applied', 0));
  assert.deepEqual(undo.theirs, {stage: {value: 'Applied', age: 20, locked: true}});
  const match = fields => op({table: 'matches', urlKey: 'https://jobs.example/m/1', id: undefined, ...fields});
  const first = await send(store, match({set: {status: 'saved'}, age: {status: 60}}));
  await send(store, match({base: first.rev, set: {status: 'dismissed'}, was: {status: 'saved'}, age: {status: 30}}), 'phone');
  const kept = await send(store, match({base: first.rev, set: {status: 'new'}, was: {status: 'saved'}, age: {status: 5}}));
  assert.deepEqual(kept.theirs, {status: {value: 'dismissed', age: 30}});
});

test('the date header\'s op id is not kept; a late repeat only writes an old date, which the next header sets right', async () => {
  const store = await make();
  const header = (made, base) => op({table: 'lists', id: 'lists:meta', urlKey: undefined, base, set: {made, language: 'en', version: 1}});
  const made = async () => (await store.list('lists'))[0].data.made;
  const first = header('10:00', 0), answer = await send(store, first);
  const second = await send(store, header('10:15', answer.rev));
  assert.equal(store.storage.sql.exec('SELECT COUNT(*) AS n FROM ops').toArray()[0].n, 0);
  assert.equal((await send(store, first)).status, 'ok');
  assert.equal(await made(), '10:00');
  await send(store, header('10:30', second.rev));
  assert.deepEqual([await made(), (await store.list('lists')).length], ['10:30', 1]);
});

test('a computer\'s late removal of a posting never takes away a newer one another computer wrote', async () => {
  const store = await make(), posting = (fields = {}) => ({opId: `op-${String(n += 1).padStart(6, '0')}`, table: 'sections', id: 'p1', base: 0, ...fields});
  const name = `posting:${link}`;
  const first = await send(store, posting({set: {app_id: '', name, text: 'Old wards.'}}));
  const [held] = await store.list('sections');
  assert.equal((await send(store, posting({id: held.id, base: held.rev, set: {app_id: '', name, text: 'New wards.'}}))).status, 'ok');
  const late = await send(store, posting({id: held.id, base: first.rev, set: {app_id: '', name}, delete: true}));
  assert.deepEqual([late.status, late.why, (await store.get('sections', held.id)).data.text], ['refused', 'newer', 'New wards.']);
});

test('a file another computer wrote while ours was being stored stays, and ours is dropped', async () => {
  const store = await make(), codec = await codecFrom(new Uint8Array(32).fill(7)), held = new Map();
  let meanwhile = null;
  const env = {STORE_FILES: {put: async (name, bytes) => { held.set(name, bytes); const other = meanwhile; meanwhile = null; await other?.(); return {}; },
    head: async name => (held.has(name) ? {} : null), delete: async name => { held.delete(name); }}};
  const keep = (text, writer) => keepFile(env, 'acc_a', codec, store, {name: 'cv/tailored/a.pdf', bytes: new TextEncoder().encode(text)}, {writer});
  await keep('first', 'server');
  meanwhile = () => keep('from the computer', 'mac');
  const late = await keep('from the server', 'server');
  const [file] = await store.list('files');
  assert.deepEqual([typeof late.moved, late.id, file.writer, file.data.size, held.size], ['number', undefined, 'mac', 'from the computer'.length, 1]);
  assert.ok([...held.keys()][0].includes(file.data.blob), 'the record still points at a file that is there');
});
