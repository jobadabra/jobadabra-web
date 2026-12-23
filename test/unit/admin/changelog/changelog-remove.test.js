// Guard: release — taking a wrong line out of a stored version (admin/changelog-remove.js): it can only drop one named line, keeps the old text, and drafts no mail.
// Why (owner, 23 Dec 2026, via coordinator 27): 0.9.100 told of a feature that is switched off, and a stored text could not be changed at all.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import worker from '../../../../workers/www/index.js';
import {removeLine} from '../../../../jobs/changelog-remove-line.mjs';
import {setup, sql} from '../release-mail-fixture.js';

const WRONG = 'Forms in the cloud', groups = [{kind: 'features', items: [{lead: WRONG, text: 'Not open yet.'}, {lead: 'Two fingers', text: 'Go back.'}]}, {kind: 'fixes', items: [{lead: 'Tab kept', text: 'A refresh keeps it.'}]}];
function rig() {
  const {e, sent} = setup(), db = e.STATS.db;
  db.exec(sql('0185_changelog_removed.sql'));
  const add = (version, channel, body) => db.prepare('INSERT INTO changelog_entries (version, date, channel, hidden, body, at) VALUES (?, ?, ?, 0, ?, ?)').run(version, '2026-12-22', channel, JSON.stringify(body), 'x');
  add('0.9.100', 'beta', groups); add('0.9.99', 'beta', [{kind: 'fixes', items: [{lead: 'Only one', text: 'One.'}]}]); add('0.9.97', 'stable', groups);
  const fetcher = (url, init) => worker.fetch(new Request(url, init), e, {});
  const count = table => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, body = version => JSON.parse(db.prepare('SELECT body FROM changelog_entries WHERE version = ?').get(version).body);
  return {e, sent, db, count, body, remove: (version, line, key = 'k') => removeLine({version, line, key, url: 'https://www.jobpilotto.top/changelog/data', fetcher})};
}

test('the named line goes, every other word stays, the old text is kept, and no mail is drafted or sent', async () => {
  const r = rig(), mails = r.count('release_mail'), summaries = r.count('release_summary');
  assert.deepEqual(await r.remove('0.9.100', WRONG), {version: '0.9.100', left: 2});
  assert.deepEqual(r.body('0.9.100'), [{kind: 'features', items: [groups[0].items[1]]}, groups[1]]);
  const kept = r.db.prepare('SELECT version, lead, body FROM changelog_removed').all().map(row => ({...row}));
  assert.deepEqual(kept, [{version: '0.9.100', lead: WRONG, body: JSON.stringify(groups)}]);
  assert.deepEqual([r.count('release_mail'), r.count('release_summary'), r.sent.length], [mails, summaries, 0]);
  await assert.rejects(r.remove('0.9.100', WRONG), /no_such_line/, 'a second run changes nothing');
  assert.equal(r.count('changelog_removed'), 1);
});

test('a kind left with no line disappears', async () => {
  const r = rig();
  await r.remove('0.9.100', 'Tab kept');
  assert.deepEqual(r.body('0.9.100').map(group => group.kind), ['features']);
});

test('refused, with nothing changed: a wrong key, a line that is not there whole, an unknown version, a stable, the last line', async () => {
  const r = rig();
  await assert.rejects(r.remove('0.9.100', WRONG, 'wrong'), /404/);
  for (const [version, line, why] of [['0.9.100', 'Forms', /no_such_line/], ['0.9.1', WRONG, /no_such_version/], ['0.9.97', WRONG, /not_a_beta/], ['0.9.99', 'Only one', /last_line/]]) await assert.rejects(r.remove(version, line), why);
  await assert.rejects(r.remove('0.9', WRONG), /not a version/);
  assert.deepEqual([r.count('changelog_removed'), r.body('0.9.100').length, r.body('0.9.99').length], [0, 2, 1]);
});
