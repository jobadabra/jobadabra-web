// The server's Focus rule (shared/focus.js) against the Mac's own (the public tree this repo is laid over), and the rules a random account seldom shows.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {focusItems} from '../../../shared/focus.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const NOW = Date.parse('2027-01-01T10:00:00Z'), ago = hours => new Date(NOW - hours * 3600_000).toISOString();
const UP_NEXT = ['offer', 'book', 'reply', 'prepare', 'follow_up'];
const job = (more = {}) => ({id: 'a', title: 'Made-up Engineer', company: 'Quarry', stage: 'Applied', url: 'https://example.com/a', ...more});
const said = (kind, hours, more = {}) => ({app_id: 'a', kind, at: ago(hours), note: '', source_id: 'm1', source: 'Gmail', ...more});
const kinds = (rows, timeZone = 'UTC') => focusItems(rows, {now: NOW, timeZone}).map(one => one.kind);

test('the same steps as the Mac, for 500 made-up accounts', () => {
  const home = mkdtempSync(path.join(tmpdir(), 'focus-'));
  const run = spawnSync(process.platform === 'win32' ? 'python' : 'python3', [path.join(root, 'test/unit/shared/focus-mac-cases.py'), '0', '500'],
    {cwd: root, encoding: 'utf8', maxBuffer: 1 << 26, env: {...process.env, PYTHONPATH: root, TZ: 'UTC', JOBADABRA_DATA_DIR: home, CONFIG_DIR: home, PYTHONUTF8: '1'}});
  rmSync(home, {recursive: true, force: true});
  assert.equal(run.status, 0, run.stderr);
  const {now, cases} = JSON.parse(run.stdout), seen = new Set();
  cases.forEach(({applications, events, interviews, mac, asked: questions, applied}, n) => {
    const asked = events.map(one => ({...one, asks_to_book: one.note.includes('Booking link')}));
    const given = focusItems({applications, events: asked, interviews}, {now: Date.parse(now), timeZone: 'UTC'}), bare = ({app, applied: sent, interview_at, ...shown}) => shown;
    assert.deepEqual(given.filter(one => UP_NEXT.includes(one.kind)).map(bare), mac, `account ${n}`);
    assert.deepEqual(given.filter(one => !UP_NEXT.includes(one.kind)).map(bare), questions, `account ${n}, questions`);
    given.forEach(one => assert.equal(one.applied, applied[one.app + one.kind], `account ${n}, applied ${one.kind}`));
    [...mac, ...questions].forEach(one => seen.add(one.kind));
  });
  assert.deepEqual([...seen].sort(), ['book', 'details', 'feedback', 'feedback_wait', 'follow_up', 'happened', 'offer', 'prepare', 'reply'], 'the accounts must show every kind');
});
test('whether a reply asks to book is the event\'s own answer, never read off its words', () => {
  const rows = more => ({applications: [job()], events: [said('Reply received', 2, {note: 'Booking link: https://example.com/b', ...more})]});
  assert.deepEqual([kinds(rows()), kinds(rows({asks_to_book: true}))], [['reply'], ['book']]);
});
test('a rejected job shows nothing, and an unanswered offer stays however old', () => {
  assert.deepEqual(kinds({applications: [job({stage: 'Rejected'})], events: [said('Reply received', 2)]}), []);
  assert.deepEqual([kinds({applications: [job()], events: [said('Offer', 24 * 40)]}), kinds({applications: [job()], events: [said('Reply received', 24 * 40)]})], [['offer'], []]);
});
test('the interview\'s time is said in the person\'s own zone', () => {
  const rows = {applications: [job({next_interview: '2027-01-02T23:30:00Z'})]};
  assert.deepEqual(['UTC', 'Europe/Zurich'].map(timeZone => focusItems(rows, {now: NOW, timeZone})[0].due), ['Interview Sat 23:30', 'Interview Sun 00:30']);
});
test('an interview\'s day is the person\'s day, not the server\'s', () => {
  const rows = {applications: [job({next_interview: '2026-12-25T23:30:00Z'})], events: [said('Replied', 48)], interviews: [{app_id: 'a', at: '2026-12-25T23:30:00Z'}]};
  assert.deepEqual([kinds(rows, 'Europe/Zurich'), kinds(rows, 'UTC')], [['follow_up'], ['follow_up']]);   // held that day in either zone, so not asked about again
});
test('a booking link the phone cannot open is no booking button', () => {
  const [one] = focusItems({applications: [job()], events: [said('Reply received', 2, {note: 'Booking link: http://example.com/b', asks_to_book: true})]}, {now: NOW});
  assert.deepEqual([one.button, one.link], ['Open email', 'https://mail.google.com/mail/u/0/#all/m1']);
});
test('Done is the Mac\'s event: once it is written the step is gone', () => {
  const rows = kind => ({applications: [job()], events: [said(kind, 30)]});
  const done = (kind, note) => { const was = rows(kind); return kinds({...was, events: [...was.events, said('Replied', 0, {source: 'App', note, source_id: ''})]}); };
  assert.deepEqual([kinds(rows('Reply received')), done('Reply received', 'You answered (marked done in Focus)')], [['reply'], []]);
  assert.deepEqual([kinds(rows('Replied')), done('Replied', 'You followed up (marked done in Focus)')], [['follow_up'], []]);
  assert.equal(focusItems(rows('Offer'), {now: NOW})[0].app, 'a');
});
