import assert from 'node:assert/strict';
import {test} from 'node:test';
import {focusLists} from '../../../shared/focus-lists.js';

const now = Date.parse('2027-01-04T10:00:00Z'), ago = days => new Date(now - days * 86_400_000).toISOString();
const row = (id, company, stage, more = {}) => ({id, company, title: 'Site Reliability Engineer', stage, url: `https://jobs.example/${id}`, ...more});
const event = (app_id, kind, days, more = {}) => ({id: `${app_id}-${days}`, app_id, kind, at: ago(days), source: 'Gmail', source_id: `m${app_id}`, note: '', ...more});

test('each row says what the Mac says on it, and never a message\'s own words', () => {
  const records = {
    applications: [row('r', 'Quarry Labs', 'Screening', {salary: '120k', location: 'Zurich'}), row('f', 'Alpine Data', 'Applied', {applied_on: '2026-12-20'}),
      row('s', 'Meridian', 'Screening', {location: 'Remote'}), row('n', 'Cedar Works', 'Screening'),
      row('w', 'Northwind', 'Screening', {via: 'Fincruit', next_step: 'Send the take-home task'}), row('o', 'Lakeside', 'Screening', {source: 'LinkedIn'})],
    events: [event('r', 'Reply received', 3, {note: 'SECRET WORDS'}), event('f', 'Replied', 5), event('s', 'Reply received', 20, {note: 'SECRET WORDS'}), event('n', 'Reply received', 9),
      event('n', 'Replied', 8, {source: 'Backfill'}), event('w', 'Replied', 0.5), event('o', 'Reply received', 1)],
  };
  const board = focusLists(records, {now, timeZone: 'UTC', target: 0});
  const all = Object.fromEntries([...board.yourMove.items, ...board.waiting.items, ...board.suggestions.items].map(one => [`${one.kind}:${one.app}`, one.detail]));
  assert.equal(all['reply:r'], 'Site Reliability Engineer · Email · 120k · Zurich · Waiting 3 days · since 1 Jan · last: they wrote to you');
  assert.equal(all['follow_up:f'], 'Site Reliability Engineer · you wrote Wed 30 Dec · 5 days, no reply');
  assert.equal(all['still:s'], 'Site Reliability Engineer · Remote · Waiting 2 weeks · since 15 Dec · last: they wrote to you');
  assert.match(all['waiting:w'], /^Northwind via Fincruit · you wrote on 3 Jan( · Outbound)? · Next: Send the take-home task$/);
  assert.ok(!JSON.stringify(board).includes('SECRET'));
});
