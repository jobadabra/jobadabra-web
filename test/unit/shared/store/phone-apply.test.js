// The iPhone's kept Apply (shared/store/phone-apply.js): how long it counts. The routes around it: test/unit/api/store-phone-apply.test.js.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {APPLY_MS, computerApply, phoneAsks, pressApply, READY_MS} from '../../../../shared/store/phone-apply.js';

const start = Date.parse('2027-01-02T12:00:00Z');
function store() {
  let row = null, now = start;
  return {get: async () => row, put: async (_table, record) => { row = structuredClone(record); }, now: () => new Date(now), pass: ms => { now += ms; }};
}

test('a press older than 3 days starts nothing, says "old", and can be pressed again; a computer silent for 14 days shows no button', async () => {
  const s = store();
  await computerApply(s, 'dev_a', {ready: true});
  await pressApply(s, {opId: 'press-0001', job: 'abcd1234', what: 'apply'});
  const at = s.now().toISOString();
  s.pass(APPLY_MS + 1);
  assert.deepEqual((await computerApply(s, 'dev_a', {list: true})).asks, []);
  assert.equal((await computerApply(s, 'dev_a', {claim: 'abcd1234', at})).mine, false);
  assert.deepEqual((await phoneAsks(s)).asks.get('abcd1234'), {state: 'no', why: 'old', at});
  await pressApply(s, {opId: 'press-0002', job: 'abcd1234', what: 'apply'});
  assert.equal((await phoneAsks(s)).asks.get('abcd1234').state, 'waiting');
  assert.equal((await phoneAsks(s)).canAsk, true);
  s.pass(READY_MS);
  assert.equal((await phoneAsks(s)).canAsk, false);
});

test('a computer may answer that they are not eligible, and the phone is told that', async () => {
  const s = store();
  await pressApply(s, {opId: 'press-0003', job: 'abcd1234', what: 'apply'});
  const at = s.now().toISOString();
  assert.deepEqual(await computerApply(s, 'dev_a', {answer: 'abcd1234', at, result: 'eligible'}), {ok: true});
  assert.deepEqual((await phoneAsks(s)).asks.get('abcd1234'), {state: 'no', why: 'eligible', at});
});

test('an Undo that arrives once a computer has the press is answered "taken", and the start goes on once', async () => {
  const s = store(), job = 'abcd1234', undo = () => pressApply(s, {opId: 'undo-0001', job, what: 'apply_undo', of: 'press-0004'});
  await pressApply(s, {opId: 'press-0004', job, what: 'apply'});
  const at = s.now().toISOString();
  assert.equal((await computerApply(s, 'dev_a', {claim: job, at})).mine, true);
  assert.deepEqual(await undo(), {ok: false, error: 'sent'});
  assert.equal((await computerApply(s, 'dev_b', {claim: job, at})).mine, false);
  await computerApply(s, 'dev_a', {answer: job, at, result: 'done'});
  assert.deepEqual(await undo(), {ok: false, error: 'sent'}, 'a late Cancel is not told it worked');
  assert.deepEqual([(await computerApply(s, 'dev_a', {list: true})).asks, (await phoneAsks(s)).asks.has(job)], [[], false]);
  await pressApply(s, {opId: 'press-0004', job, what: 'apply'});   // the same press sent again
  assert.equal((await phoneAsks(s)).asks.has(job), false, 'a started press asks nothing again');
  s.pass(APPLY_MS + 1);
  await pressApply(s, {opId: 'press-0007', job, what: 'apply'});
  assert.equal((await phoneAsks(s)).asks.get(job).state, 'waiting');
});
test('an Undo between the look and the claim wins: the computer is not given the press', async () => {
  const s = store(), job = 'abcd1234';
  await pressApply(s, {opId: 'press-0006', job, what: 'apply'});
  const [seen] = (await computerApply(s, 'dev_a', {list: true})).asks;
  await pressApply(s, {opId: 'undo-0002', job, what: 'apply_undo', of: 'press-0006'});
  assert.equal((await computerApply(s, 'dev_a', {claim: job, at: seen.at})).mine, false);
});

test('once a computer started it, Apply pressed again is a new press: the person may have removed that filling there. One only taken is not asked again', async () => {
  const s = store();
  await computerApply(s, 'dev_a', {ready: true});
  await pressApply(s, {opId: 'press-0001', job: 'abcd1234', what: 'apply'});
  const at = s.now().toISOString();
  await computerApply(s, 'dev_a', {claim: 'abcd1234', at});
  await pressApply(s, {opId: 'press-0002', job: 'abcd1234', what: 'apply'});
  assert.equal((await phoneAsks(s)).asks.get('abcd1234').state, 'taken');
  await computerApply(s, 'dev_a', {answer: 'abcd1234', at, result: 'done'});
  s.pass(60_000);
  await pressApply(s, {opId: 'press-0001', job: 'abcd1234', what: 'apply'});   // the old press sent again asks nothing
  assert.deepEqual((await computerApply(s, 'dev_a', {list: true})).asks, []);
  await pressApply(s, {opId: 'press-0003', job: 'abcd1234', what: 'apply'});
  // The computer is asked again; there a job that was sent, or may have been, is answered "sent" and nothing starts (its own guard).
  assert.deepEqual((await computerApply(s, 'dev_a', {list: true})).asks, [{job: 'abcd1234', at: s.now().toISOString()}]);
  await computerApply(s, 'dev_a', {claim: 'abcd1234', at: s.now().toISOString()});
  await computerApply(s, 'dev_a', {answer: 'abcd1234', at: s.now().toISOString(), result: 'sent'});
  assert.equal((await phoneAsks(s)).asks.get('abcd1234').why, 'sent');
});
