// The rows of the phone's three lists that the shared cases do not hold: "which job?", "apply today" and employer feedback. Made-up records.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {focusItems} from '../../../shared/focus.js';
import {focusLists} from '../../../shared/focus-lists.js';

const now = Date.parse('2027-01-04T10:00:00Z');
const lists = (records, more = {}) => focusLists(records, {now, ...more}).suggestions.items;
const job = {id: 'a', company: 'Acme', title: 'Engineer', stage: 'Applied', url: 'https://jobs.example/a', applied_on: '2027-01-02'};
const asked = (id, more) => ({id, app_id: '', needs_you: true, kind: 'Reply received', at: '2027-01-03T10:00:00Z', note: 'Can we talk?', suggested_job: job.url, changes: {}, ...more});

test('an e-mail with no job asks; a job of another company is never offered', () => {
  const rows = lists({applications: [job], events: [asked('e1'), asked('e2', {changes: {company: 'Other Works'}}), asked('e3', {kind: 'Rejected'})]});
  assert.deepEqual(rows.map(one => [one.id, one.app, one.title]), [['which_job:e1', 'a', 'Is this email about Acme — Engineer?'], ['which_job:e2', '', 'Which job is this email about?']]);
  assert.deepEqual(rows[0].lines, ['Reply received · Can we talk?']);
  assert.deepEqual(focusItems({applications: [job], events: [asked('e1')]}, {now}), [], "today's list is as before");
});

test('apply names the best saved jobs until the day is done', () => {
  const saved = [{id: 's', company: 'Best Co', title: 'A', stage: 'Saved', fit: 90}, {id: 'k', company: 'Ready Co', title: 'B', stage: 'Kit ready', fit: 50}];
  const [row] = lists({applications: saved}, {target: 2});
  assert.deepEqual([row.kind, row.title, row.lines], ['apply', 'Apply to your next role', ['Your best: Ready Co, Best Co · 0 of 2 today']]);
  const done = [{id: 'x', stage: 'Applied', applied_on: '2027-01-04'}, {id: 'y', stage: 'Applied', applied_on: '2027-01-04'}];
  assert.deepEqual(lists({applications: [...saved, ...done]}, {target: 2}), []);
});

test('their feedback is to be read until it was, and again when more arrives', () => {
  const row = {...job, stage: 'Rejected', employer_feedback: 'Practise system design.'};
  const kinds = events => lists({applications: [row], events: events.map((event, n) => ({id: String(n), app_id: 'a', ...event}))}).map(one => one.kind);
  assert.deepEqual(kinds([]), ['feedback_review']);
  const reviewed = {kind: 'Feedback reviewed', at: '2027-01-03T10:00:00Z'};
  assert.deepEqual(kinds([reviewed]), []);
  assert.deepEqual(kinds([reviewed, {kind: 'Feedback received', at: '2027-01-03T12:00:00Z'}]), ['feedback_review']);
});
