// One made-up answer of GET /api/store/focus's lists, kept as a file the iPhone app tests against too (jobadabra-phone). Regenerate: WRITE=1 node --test this file.
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {test} from 'node:test';
import {focusItems} from '../../../shared/focus.js';
import {focusLists} from '../../../shared/focus-lists.js';

const file = new URL('../../fixtures/phone-focus-answer.json', import.meta.url), now = Date.parse('2027-01-04T10:00:00Z');
const ago = hours => new Date(now - hours * 3600_000).toISOString();
const row = (id, company, stage, more = {}) => ({id, company, title: 'Site Reliability Engineer', stage, url: `https://jobs.example/${id}`, ...more});
const event = (app_id, kind, hours, more = {}) => ({id: `${app_id}-${hours}`, app_id, kind, at: ago(hours), source: 'Gmail', source_id: `m${app_id}`, note: '', ...more});

test('the made-up answer is what the site builds', () => {
  const records = {
    applications: [row('a', 'Quarry Labs', 'Screening'), row('b', 'Alpine Data', 'Applied', {applied_on: '2026-12-20'}), row('c', 'Northwind', 'Screening', {next_step: 'Send the take-home task'}),
      row('d', 'Meridian', 'Screening'), row('e', 'Cedar Works', 'Saved', {fit: 82})],
    events: [event('a', 'Reply received', 3), event('b', 'Replied', 50), event('c', 'Replied', 2), event('d', 'Reply received', 400),
      event('', 'Reply received', 20, {id: 'q1', needs_you: true, note: 'Are you free on Tuesday?', changes: {}})],
  };
  const answer = {items: focusItems(records, {now}), board: focusLists(records, {now, target: 3})};
  if (process.env.WRITE) writeFileSync(file, `${JSON.stringify(answer, null, 1)}\n`);
  assert.deepEqual(answer, JSON.parse(readFileSync(file, 'utf8')));
});
