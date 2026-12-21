// The numbers of the Applications card (shared/application-funnel.js): started → filled → ready → sent per mode, from invented PostHog rows; no request leaves.
// Run: tools/site-run.sh node --test test/unit/shared/application-funnel.test.js
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {FUNNEL_QUERIES, funnelOf} from '../../../shared/application-funnel.js';
import {without} from '../../../shared/not-users.js';

const ROWS = [
  ['background', 'sent', '', 'greenhouse', 1, 1, 6], ['background', 'handed', 'ready-to-send', 'lever', 1, 1, 4], ['background', 'handed', 'required-question', 'workday', 1, 0, 7],
  ['background', 'failed', 'no-form', 'workday', 0, 0, 2], ['background', 'started', '', 'other', 0, 0, 1],
];

test('each step counts the applications that reached it, and a form waiting for Submit is not a stop', () => {
  const [standard, background] = funnelOf(ROWS);
  assert.deepEqual([background.started, background.filled, background.ready, background.sent, background.open], [20, 17, 10, 6, 1]);
  assert.deepEqual(background.why, [['handed', 'required-question', 7], ['failed', 'no-form', 2]]);
  assert.deepEqual(background.sites, [['workday', 0, 9], ['greenhouse', 6, 6], ['lever', 0, 4], ['other', 0, 1]]);
  assert.deepEqual([background.waiting, background.person, background.failed, background.stopped], [4, 7, 2, 0]);
  assert.equal(background.sent + background.waiting + background.person + background.failed + background.stopped + background.open, background.started, 'each application is in one place');
  assert.equal(standard.started, 0);
});

test('the question counts each application once by its last event, and leaves out the owner\'s computers', () => {
  assert.match(FUNNEL_QUERIES.rows, /argMax\(ifNull\(toString\(properties\.reason\), ''\), timestamp\)/);
  assert.match(without(FUNNEL_QUERIES.rows, ['0123456789abcdef']), /distinct_id NOT IN \('0123456789abcdef'\)/);
});
