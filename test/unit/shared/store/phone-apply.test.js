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
