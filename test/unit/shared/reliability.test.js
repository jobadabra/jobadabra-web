// The Applications card's "no problem of ours" graph (shared/reliability.js): each application in one part, per week and per app version, from invented rows; no request leaves.
// Run: tools/site-run.sh node --test test/unit/shared/reliability.test.js
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {partOf, reliabilityOf, releasesByWeek, RELIABILITY_QUERIES} from '../../../shared/reliability.js';
import {without} from '../../../shared/not-users.js';

test('an application is clean, needed the person, our problem, or not known; an open one is not counted', () => {
  assert.equal(partOf('sent', ''), 'clean');
  assert.equal(partOf('handed', 'ready-to-send'), 'clean');
  assert.equal(partOf('handed', 'sign-in-required'), 'person');
  assert.equal(partOf('handed', 'consent'), 'person');
  assert.equal(partOf('failed', 'no-form'), 'ours');
  assert.equal(partOf('handed', 'draft-not-read'), 'ours');
  assert.equal(partOf('handed', 'captcha-runtime'), 'unknown', 'whether the check was real is not recorded');
  assert.equal(partOf('stopped', ''), 'unknown');
  assert.equal(partOf('handed', 'other'), 'unknown');
  assert.equal(partOf('started', ''), null);
});

const ROWS = [   // week, version, mode, ended, reason, n
  ['2026-12-07', '0.9.64', 'standard', 'sent', '', 3], ['2026-12-21', '0.9.100', 'background', 'handed', 'ready-to-send', 4], ['2026-12-21', '0.9.100', 'background', 'failed', 'no-form', 1],
  ['2026-12-21', '0.9.101', 'standard', 'handed', 'consent', 2], ['2026-12-21', '0.9.101', 'standard', 'failed', 'browser-session-unavailable', 1], ['2026-12-21', '0.9.101', 'standard', 'started', '', 5],
];

test('weeks start at the first recorded one, with a quiet week kept between; versions sort by number', () => {
  const out = reliabilityOf({rows: ROWS, installs: [[4]]}, new Date('2026-12-23T10:00:00Z'));
  assert.deepEqual(out.weeks.map(w => [w.key, w.clean, w.person, w.ours, w.unknown]), [['2026-12-07', 3, 0, 0, 0], ['2026-12-14', 0, 0, 0, 0], ['2026-12-21', 4, 2, 2, 0]]);
  assert.deepEqual(out.versions.map(v => v.key), ['0.9.64', '0.9.100', '0.9.101']);
  assert.deepEqual([out.installs, out.open], [4, 5]);
  assert.deepEqual([out.weeks[2].error, out.weeks[2].session], [1, 1]);
});

test('each week names its newest release', () => {
  const releases = [['2026-12-22', '0.9.100'], ['2026-12-21', '0.9.97'], ['2026-12-08', '0.9.64']];
  assert.deepEqual(releasesByWeek(releases), {'2026-12-21': '0.9.100', '2026-12-07': '0.9.64'});
});

test('the question leaves out the owner\'s computers', () => {
  for (const query of Object.values(RELIABILITY_QUERIES)) assert.match(without(query, ['0123456789abcdef']), /distinct_id NOT IN \('0123456789abcdef'\)/);
});
