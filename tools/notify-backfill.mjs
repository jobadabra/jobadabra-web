// One-off: fill notify_log.text for alerts sent before the column existed (migration 0162), from a Telegram chat export the owner made (owner, 8 Dec 2026: "fill in last week's texts").
// Reads the export's messages.html (decrypted) and the log rows of the same channel and days, matches each message to the row sent at the same second (in time order),
// and prints SQL that only fills an empty text; it never adds or deletes a row. The owner says yes to the counts before it runs:
//   wrangler d1 execute www-stats --remote --json --command "SELECT id, at, text FROM notify_log WHERE channel = 'engineering' AND at >= '<from>' AND at < '<to>' AND event != '_test'" > rows.json
//   node tools/notify-backfill.mjs <messages.html> rows.json --offset=8 > fill.sql      (offset: hours the export's clock is ahead of UTC)
//   wrangler d1 execute www-stats --remote --file fill.sql
// The text is the chat's text as the export shows it (a link as "label: url"), scrubbed like a new alert (shared/notify.js words()), stored as plain text (html = 0).
import {readFileSync, realpathSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {words} from '../shared/notify.js';

const SLACK_S = 6;   // a log row is written within a few seconds of the send (a Telegram round trip, or a sender's fail-open post)
const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '};
const decode = text => text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, name) => name[0] === '#' ? String.fromCodePoint(name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))) : ENTITIES[name] ?? all);

/** messages.html of a Telegram Desktop export -> [{at: Date (the export's own clock), text}] for every ordinary message, in order. */
export function readExport(html) {
  const out = [];
  for (const part of html.split(/<div class="message default[^"]*" id="message-?\d+">/).slice(1)) {
    const date = /class="pull_right date details" title="(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2}):(\d{2})/.exec(part) || /class="pull_right date details" title="(\d{1,2}) (\w+) (\d{4}), (\d{2}):(\d{2}):(\d{2})/.exec(part);
    const body = /<div class="text">([\s\S]*?)<\/div>/.exec(part);
    if (!date || !body) continue;
    const month = /^\d+$/.test(date[2]) ? Number(date[2]) - 1 : new Date(`${date[2]} 1, 2000`).getMonth();
    const at = new Date(Date.UTC(Number(date[3]), month, Number(date[1]), Number(date[4]), Number(date[5]), Number(date[6])));
    const text = decode(body[1].replace(/<br\s*\/?>/gi, '\n').replace(/<a [^>]*href="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (all, url, label) => `${label.replace(/<[^>]+>/g, '')}: ${url}`).replace(/<[^>]+>/g, '')).trim();
    if (!Number.isNaN(at.getTime()) && text) out.push({at, text});
  }
  return out;
}

/** Messages (export clock, `offsetHours` ahead of UTC) and log rows [{id, at, text}] -> {fills: [{id, text}], unmatched: [message], left: [row]}. A row that has a text already is never filled. */
export function match(messages, rows, offsetHours = 0) {
  const open = rows.filter(row => !row.text).map(row => ({...row, t: Date.parse(row.at)})).sort((a, b) => a.t - b.t || a.id - b.id), used = new Set(), fills = [], unmatched = [];
  for (const message of [...messages].sort((a, b) => a.at - b.at)) {
    const t = message.at.getTime() - offsetHours * 3600000, row = open.find(item => !used.has(item.id) && Math.abs(item.t - t) <= SLACK_S * 1000);
    if (!row) { unmatched.push(message); continue; }
    used.add(row.id);
    fills.push({id: row.id, text: words(message.text, '', false)});
  }
  return {fills, unmatched, left: open.filter(row => !used.has(row.id))};
}

/** The SQL: one UPDATE per fill, each only where the text is still empty (running it twice changes nothing). */
export const sql = fills => fills.map(({id, text}) => `UPDATE notify_log SET text = '${text.replace(/'/g, "''")}', html = 0 WHERE id = ${Number(id)} AND text = '';`).join('\n');

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {   // Why (Gitar on web#678): import.meta.url is percent-encoded and the real path (macOS /var is /private/var); a raw file:// string skipped the run silently
  const [htmlFile, rowsFile] = process.argv.slice(2).filter(arg => !arg.startsWith('--')), offset = Number((process.argv.find(arg => arg.startsWith('--offset=')) || '--offset=0').slice(9));
  if (!htmlFile || !rowsFile) { console.error('usage: node tools/notify-backfill.mjs <messages.html> <rows.json> [--offset=<hours>] > fill.sql'); process.exit(2); }
  const raw = JSON.parse(readFileSync(rowsFile, 'utf8')), rows = Array.isArray(raw) && raw[0]?.results ? raw[0].results : raw;
  const {fills, unmatched, left} = match(readExport(readFileSync(htmlFile, 'utf8')), rows, offset);
  console.log(sql(fills));
  console.error(`notify-backfill: ${fills.length} rows get a text · ${unmatched.length} messages without a row · ${left.length} empty rows without a message`);
  for (const message of unmatched) console.error(`  no row: ${message.at.toISOString()} ${message.text.split('\n')[0].slice(0, 80)}`);
  for (const row of left) console.error(`  no message: #${row.id} ${row.at}`);
}
