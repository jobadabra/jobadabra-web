// tools/notify-backfill.mjs: a Telegram export's messages fill the empty text of the log rows sent the same second (owner, 8 Dec 2026), never a row that has a text, never a new row.
// The export below is made up in the shape of Telegram Desktop's messages.html; no real alert, person or address.
import assert from 'node:assert/strict';
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {match, readExport, sql} from '../../tools/notify-backfill.mjs';

const message = (id, title, html) => `<div class="message default clearfix" id="message${id}"><div class="body"><div class="pull_right date details" title="${title} UTC+08:00">11:00</div><div class="from_name">Demo Engineering</div><div class="text">${html}</div></div></div>`;
const EXPORT = `<html><body><div class="history">
${message(1, '04.12.2026 11:00:14', '🔴 <strong>Find jobs</strong> · demo floor<br><br>Why<br>⬇️ demo &amp; more<br><a href="https://github.com/org/repo/actions/runs/1">Open the run</a>')}
<div class="message service" id="message-2"><div class="body details">4 December 2026</div></div>
${message(3, '04.12.2026 11:00:18', 'second copy from demo.person@example.com')}
${message(4, '05.12.2026 10:27:05', 'Night search: 16 of 18 measured')}
${message(5, '05.12.2026 10:27:10', 'Night search: a source brought nothing')}
${message(6, '05.12.2026 10:27:14', 'Find jobs · 4 causes red')}
${message(7, '06.12.2026 09:00:00', 'no row for this one')}
</div></body></html>`;
const ROWS = [
  {id: 410, at: '2026-12-04T03:00:13.944Z', text: ''}, {id: 411, at: '2026-12-04T03:00:18.830Z', text: ''},
  {id: 418, at: '2026-12-05T02:27:05.093Z', text: ''}, {id: 419, at: '2026-12-05T02:27:05.093Z', text: ''}, {id: 420, at: '2026-12-05T02:27:13.721Z', text: ''},
  {id: 442, at: '2026-12-05T02:27:14.000Z', text: 'kept as it is'}, {id: 443, at: '2026-12-06T12:00:00.000Z', text: ''},
];

test('the export reads as one message per ordinary message, the text as the chat shows it, a link as "label: url"', () => {
  const messages = readExport(EXPORT);
  assert.equal(messages.length, 6, 'the service line (a date) is not a message');
  assert.equal(messages[0].at.toISOString(), '2026-12-04T11:00:14.000Z', 'the export\'s own clock');
  assert.equal(messages[0].text, '🔴 Find jobs · demo floor\n\nWhy\n⬇️ demo & more\nOpen the run: https://github.com/org/repo/actions/runs/1');
});

test('each message fills the row sent the same second, in time order; two rows of the same millisecond each get theirs; a row with a text and an unmatched message are told, not filled', () => {
  const {fills, unmatched, left} = match(readExport(EXPORT), ROWS, 8);
  assert.deepEqual(fills.map(fill => fill.id), [410, 411, 418, 419, 420]);
  assert.equal(fills[1].text, 'second copy from [e-mail]', 'scrubbed like a new alert');
  assert.equal(fills[4].text, 'Find jobs · 4 causes red', 'the third message of 5 Dec goes to 420, not lost to a nearer row taken earlier');
  assert.deepEqual(unmatched.map(item => item.text), ['no row for this one']);
  assert.deepEqual(left.map(row => row.id), [443]);
});

test('the SQL only fills an empty text: run twice it changes nothing, a row with a text and the row count stay as they were', () => {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL('../../db/migrations/', import.meta.url)).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(`../../db/migrations/${file}`, import.meta.url), 'utf8'));
  for (const row of ROWS) db.prepare('INSERT INTO notify_log (id, event, at, channel, sent, text) VALUES (?, ?, ?, ?, 1, ?)').run(row.id, 'demo', row.at, 'engineering', row.text);
  const fill = sql(match(readExport(EXPORT), ROWS, 8).fills.concat({id: 442, text: 'it\'s not this one'}));
  db.exec(fill); db.exec(fill);
  const rows = db.prepare('SELECT id, text, html FROM notify_log ORDER BY id').all().map(row => ({...row}));
  assert.equal(rows.length, ROWS.length);
  assert.equal(rows.find(row => row.id === 442).text, 'kept as it is');
  assert.equal(rows.find(row => row.id === 443).text, '');
  assert.ok(rows.filter(row => row.text).every(row => row.html === 0));
  assert.match(rows.find(row => row.id === 410).text, /^🔴 Find jobs/);
});

test('the command runs from a folder whose path has a space: it prints the SQL and the counts, never a silent nothing (Gitar on web#678)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'notify backfill ')), tools = join(dir, 'tools');
  mkdirSync(tools);
  copyFileSync(new URL('../../tools/notify-backfill.mjs', import.meta.url), join(tools, 'notify-backfill.mjs'));
  symlinkSync(new URL('../../shared/', import.meta.url).pathname, join(dir, 'shared'));
  writeFileSync(join(dir, 'messages.html'), EXPORT); writeFileSync(join(dir, 'rows.json'), JSON.stringify([{results: ROWS}]));
  const run = spawnSync(process.execPath, [join(tools, 'notify-backfill.mjs'), join(dir, 'messages.html'), join(dir, 'rows.json'), '--offset=8'], {encoding: 'utf8'});
  assert.equal(run.status, 0, run.stderr);
  assert.equal((run.stdout.match(/^UPDATE notify_log/gm) || []).length, 5);
  assert.match(run.stderr, /5 rows get a text · 1 messages without a row · 1 empty rows without a message/);
});
