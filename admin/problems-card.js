// The Problems card of /admin/growth/app: one row per cause that the apps noticed by themselves (shared/problem-report.js causes). Guard: test/unit/shared/problem-report.test.js.
import {esc} from '../shared/html.js';
import {plural} from '../shared/tg-card.js';

const when = at => esc(String(at).slice(0, 16).replace('T', ' '));
const steps = trail => trail.map(([step, seconds]) => `${esc(step)}${seconds ? ` <small>(${seconds} s)</small>` : ''}`).join(' → ') || '–';
const section = body => `<section class="card" id="problems" style="margin-bottom:12px"><h2>🚨 Problems the app noticed</h2>${body}</section>`;

/** `rows` = causes(), `chip` = the page's own (admin/chip.js; the page carries its style); null rows when they could not be read; nothing is drawn while no app has reported a problem. */
export function problemsCard(rows, chip) {
  if (rows === null) return section('<p class="muted">The problem reports could not be read. Load the page again.</p>');
  if (!rows?.length) return '';
  const body = rows.map(row => `<tr><td><b>${esc(row.title)}</b>${row.where ? `<br><span class="muted">${esc(row.where)}</span>` : ''}${row.seconds ? `<br><small class="muted">longest ${row.seconds} s</small>` : ''}${row.people ? `<br>${chip(`🗣 reported by a person <b>×${row.people}</b>`)}` : ''}</td>
    <td>${esc(row.version)}</td><td><b>${row.installs}</b></td><td>${row.times}</td><td class="muted">${when(row.first)}</td><td class="muted">${when(row.last)}</td><td class="muted">${steps(row.trail)}</td></tr>`).join('');
  const unread = rows.some(row => row.people === null) ? ' · which of them a person reported too could not be read' : '';
  return section(`<small class="muted">${plural(rows.length, 'cause')}, one row each, without anybody telling us: a state that cannot be, a press with no answer, a person who struggles${unread}</small>
<div class="scroll" style="overflow-x:auto"><table style="min-width:900px"><tr><th>What was seen</th><th>App version</th><th>Installs</th><th>Times</th><th>First seen</th><th>Last seen</th><th>Steps before, most often</th></tr>${body}</table></div>`);
}
