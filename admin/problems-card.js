// The Problems card of /admin/growth/app: one row per cause that the apps noticed by themselves (shared/problem-report.js causes). Guard: test/unit/shared/problem-report.test.js.
import {esc} from '../shared/html.js';
import {plural} from '../shared/tg-card.js';
import {pickedWords} from '../shared/feedback-about.js';

const when = at => esc(String(at).slice(0, 16).replace('T', ' '));
const steps = trail => trail.map(([step, seconds]) => `${esc(step)}${seconds ? ` <small>(${seconds} s)</small>` : ''}`).join(' → ') || '–';
// A cause's state (shared/problem-issues.js stateOf), as approved by the owner on 22 Dec 2026 ("Yes, as shown"); no "Send to AI" here ("Leave it out").
function stateCell(row, chip) {
  const state = row.state || {kind: 'unknown'}, issue = state.issue ? ` <a href="https://github.com/${esc(row.repo)}/issues/${state.issue}">#${state.issue}</a>` : '';
  if (state.kind === 'none') return `${chip('no issue yet', 'bad')}${row.issueLink ? `<br><a class="btn" href="${esc(row.issueLink)}" target="_blank" rel="noopener">Open an issue</a>` : ''}`;
  if (state.kind === 'open') return `${chip('open', 'warn')}${issue}`;
  if (state.kind === 'closed') return `${chip('closed', 'off')}${issue}<br><small class="muted">no version with the fix seen yet</small>`;
  if (state.kind === 'back') return `${chip('back again', 'bad')}${issue}<br><small class="muted">fixed in ${esc(state.fixedIn)}, seen again in ${esc(state.again)}</small>`;
  if (state.kind === 'fixed') return `${chip(`fixed in ${esc(state.fixedIn)}`, 'good')}${issue}<br><small class="muted">${state.looks ? `quiet since: ${plural(state.looks, 'look')} on ${plural(state.installs, 'install')}, no report${state.proven ? '' : ' (too few to be sure)'}` : 'no report since; no looks counted yet'}</small>`;
  return '<span class="muted">–</span>';
}
// Reports a person sent from an application where the app noticed nothing (shared/problem-issues.js missed): the detectors' gaps.
function missedLine(missed) {
  if (missed === null) return '<p class="muted" style="margin:10px 0 0">Which reports of a person the app missed could not be read.</p>';
  if (!missed?.length) return '';
  const links = missed.slice(0, 5).map(item => `<a href="/admin/feedback/inbox#${esc(item.ref)}">${esc(pickedWords(item) || 'a report')} · ${esc(item.version)}</a>`).join(' · ');
  return `<p style="margin:10px 0 0"><b>Seen by a person, missed by us:</b> ${plural(missed.length, 'report')} this week from an application where the app noticed nothing. ${links}</p>`;
}
const section = body => `<section class="card" id="problems" style="margin-bottom:12px"><h2>🚨 Problems the app noticed</h2>${body}</section>`;

/** `missed` = the reports of a person the app missed (undefined: not asked). `rows` = causes(), `chip` = the page's own (admin/chip.js; the page carries its style); null rows when they could not be read; nothing is drawn while no app has reported a problem. */
export function problemsCard(rows, chip, missed) {
  if (rows === null) return section('<p class="muted">The problem reports could not be read. Load the page again.</p>');
  if (!rows?.length) return missed?.length ? section(missedLine(missed)) : '';
  const body = rows.map(row => `<tr><td><b>${esc(row.title)}</b>${row.where ? `<br><span class="muted">${esc(row.where)}</span>` : ''}${row.seconds ? `<br><small class="muted">longest ${row.seconds} s</small>` : ''}${row.people ? `<br>${chip(`🗣 reported by a person <b>×${row.people}</b>`)}` : ''}</td>
    <td>${stateCell(row, chip)}</td><td>${esc(row.version)}</td><td><b>${row.installs}</b></td><td>${row.times}</td><td class="muted">${when(row.first)}</td><td class="muted">${when(row.last)}</td><td class="muted">${steps(row.trail)}</td></tr>`).join('');
  const unread = rows.some(row => row.people === null) ? ' · which of them a person reported too could not be read' : '';
  return section(`<small class="muted">${plural(rows.length, 'cause')}, one row each, without anybody telling us: a state that cannot be, a press with no answer, a person who struggles${unread}</small>
<div class="scroll" style="overflow-x:auto"><table style="min-width:1040px"><tr><th>What was seen</th><th>State</th><th>App version</th><th>Installs</th><th>Times</th><th>First seen</th><th>Last seen</th><th>Steps before, most often</th></tr>${body}</table></div>${missedLine(missed)}`);
}
