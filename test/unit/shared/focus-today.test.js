import assert from 'node:assert/strict';
import {test} from 'node:test';
import {focusLists} from '../../../shared/focus-lists.js';

const now = Date.parse('2027-01-04T10:00:00Z');

test('the board says today\'s progress and the funnel line as the Mac counts them', () => {
  const applications = [{id: 'a', stage: 'Applied', applied_on: '2027-01-04'}, {id: 'b', stage: 'Screening', applied_on: '2026-12-01'},
    {id: 'c', stage: 'Screening', origin: 'Inbound'}, {id: 'd', stage: 'Saved'}];
  const board = focusLists({applications, events: [{app_id: 'a', kind: 'Applied', at: '2027-01-04T08:00:00Z'}]}, {now, target: 5});
  assert.deepEqual([board.today, board.funnel], [{applied: 1, target: 5}, {applied: 2, replies: 1}]);
});
