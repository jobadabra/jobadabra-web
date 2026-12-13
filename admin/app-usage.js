// /admin/growth/app-usage (owner, 12 Dec 2026: "Can we copy/transfer/mirror these graphs into Admin also ?"): how people use the app and where they stop, the graphs of the PostHog dashboard
// "How people use the app". The numbers are shared/app-usage.js; the charts are admin/viz.js. Counts only. Guard: test/unit/admin/app-usage.test.js.
import {viewer, remember} from '../shared/auth.js';
import {esc} from '../shared/html.js';
import {DASHBOARD, usage, usageNow} from '../shared/app-usage.js';
import {featureSteps} from './feature-steps.js';
import {VIZ_STYLE, VIZ_TOOLTIP, bars, columns} from './viz.js';

const people = n => `${n} ${n === 1 ? 'person' : 'people'}`;
const DAY = 86400_000, dayOf = ms => new Date(ms).toISOString().slice(0, 10);
const card = (title, note, chart, wide = false) => `<section class="card${wide ? ' wide' : ''}"><h2>${title}</h2><small class="muted">${note}</small>${chart ? `<div class="vz">${chart}</div>` : '<p class="muted">Nothing yet.</p>'}</section>`;

const STEPS = ['Started setup', 'Finished setup', 'A search finished', 'Application kit made', 'Marked applied'];
function pathChart([counts = []]) {
  if (!counts[0]) return '';
  return bars(STEPS.map((label, i) => ({label, value: counts[i], text: String(counts[i]), hint: i ? `${Math.round(100 * counts[i] / counts[0])}% of those who started` : ''})));
}

// Every week from the first to this one, so an empty week is an empty column and not a missing one.
function weeksChart(rows, now) {
  if (!rows.length) return '';
  const counts = new Map(rows), list = [];
  for (let at = Date.parse(rows[0][0]); at <= now.getTime(); at += 7 * DAY) { const day = dayOf(at), n = counts.get(day) || 0; list.push({day, values: [n], tip: `Week of ${day} · ${people(n)}`}); }
  return columns(list, [{name: 'People who opened a screen, per week', tone: 's1'}], {whole: true, labelEvery: 2});
}

function backTable(rows, now) {
  if (!rows.length) return '';
  const firsts = [...new Set(rows.map(([first]) => first))], most = 11, cell = new Map(rows.map(([first, later, n]) => [`${first}|${later}`, n]));
  const line = first => {
    const all = cell.get(`${first}|0`) || 0, weeks = Math.floor((now.getTime() - Date.parse(first)) / (7 * DAY));
    return `<tr><td>${esc(first)}</td><td><b>${all}</b></td>${Array.from({length: most}, (_, i) => { const n = cell.get(`${first}|${i + 1}`) || 0; return i + 1 > weeks ? '<td></td>' : `<td${n ? ` style="background:rgba(57,135,229,${(0.25 + 0.6 * n / (all || 1)).toFixed(2)})"` : ' class="muted"'}>${n}</td>`; }).join('')}</tr>`;
  };
  return `<div style="overflow-x:auto"><table class="back"><tr><th>First week</th><th>New</th>${Array.from({length: most}, (_, i) => `<th>+${i + 1}</th>`).join('')}</tr>${firsts.map(line).join('')}</table></div>`;
}

// Dead presses and repeated ones, named as in the app's code, and the ⌘K searches that found nothing. `rows` kept from before 13 Dec 2026 has none of them.
function stuckList({stuck = [], missed = []}) {
  const [who = 0, searches = 0] = missed[0] || [];
  return bars(stuck.map(([part, place, screen, n, times, most, dead]) => ({label: part === 'button' ? place : part, value: n, text: people(n),
    hint: `${screen}${part === place ? '' : ` · in ${place}`} · ${dead ? `nothing happened ${dead} of ${times} times` : `pressed up to ${most} times in a row`}`})))
    + (searches ? `<p>⌘K searches that found nothing: <b>${searches}</b>, ${people(who)}</p>` : '');
}
const droppedList = ({once = []}) => bars(once.filter(([, , dropped]) => dropped).map(([label, n, dropped]) => ({label, value: dropped, text: `${dropped} of ${n}`, hint: `${Math.round(100 * dropped / n)}% never used it on a second day`})));

function graphs(rows, now) {
  const head = usageNow(rows, now), tile = (label, value, note) => `<div class="card tile"><span class="muted">${label}</span><b>${value}</b><small class="muted">${note}</small></div>`;
  const minutes = rows.screens.reduce((sum, row) => sum + row[2], 0);
  return `<div class="tiles">${tile('👥 People this week', head.people, `${head.before} the week before`)}${tile('🧭 Finish setup', head.started ? `${Math.round(100 * head.finished / head.started)}%` : '–', `${head.finished} of ${head.started}, 90 days`)}
${tile('⏱ Time in the app', `${minutes} min`, '30 days, without idle time')}<a class="card tile" href="/admin/growth/app#flow-health"><span class="muted">🩺 Flow health</span><b>Open</b><small class="muted">which steps fail or hang</small></a></div>
<div class="grid">${card('Active people per week', 'weeks start on Sunday', weeksChart(rows.weeks, now))}
${card('Where people stop', '90 days, each step within 30 days of starting setup', pathChart(rows.path))}
${card('Features: who uses them and who returns', '30 days. A batch Apply is not counted yet', bars(rows.features.map(([label, n, share, again]) => ({label, value: n, text: people(n), hint: `${share}% of people · ${again} on 2 or more days`}))))}
${card('Features never used', 'how far each person got, since the app reports it. Not ready yet: for example no interview, so nothing to record', featureSteps(rows.steps, rows.hints), true)}
${card('Buttons that seem stuck', '30 days: pressed and nothing changed for a second, or pressed 3 or more times in a row. By their names in the code', stuckList(rows))}
${card('Tried once, not again', '90 days, only people who came back to the app on a later day', droppedList(rows))}
${card('Last screen before leaving', 'people not seen for 7 days, of the last 90', bars(rows.last.map(([label, n]) => ({label: label || 'unknown', value: n, text: people(n)}))))}
${card('Time on each screen', '30 days', bars(rows.screens.map(([label, n, used, idle]) => ({label, value: used, text: `${used} min`, hint: `${people(n)} · ${idle} min idle`}))))}
${card('Buttons people press', '30 days, the 15 most used, by their names in the code; without the menu', bars(rows.buttons.map(([label, screen, n, clicks]) => ({label, value: n, text: people(n), hint: `${screen} · ${clicks} clicks`}))))}
${card('Do people come back?', 'people by the week they first came, and how many came again 1, 2, 3… weeks later', backTable(rows.back, now), true)}</div>`;
}

export function page(data, now = new Date()) {
  const note = data.noKey ? '<section class="card note">🔌 <b>PostHog is not connected.</b> Add a read-only PostHog key (scope: Query, read) to this site\'s Worker as the secret <code>POSTHOG_READ_KEY</code>.</section>'
    : data.problem ? `<section class="card note">⚠️ ${esc(data.problem)}.${data.rows ? ' These are the last numbers it gave.' : ' There are no earlier numbers to show.'}</section>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>App usage · Admin</title><link rel="icon" href="/favicon-32.png">
<style>.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-bottom:12px}.tile{text-decoration:none;color:inherit}.tile b{display:block;font-size:30px;margin:4px 0}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.grid .wide{grid-column:1 / -1}.grid .card,.tiles .card{margin:0;min-width:0}.grid h2{margin:0 0 4px}.grid .vz{margin-top:10px}.note{margin-bottom:12px}
.back{border-collapse:separate;border-spacing:2px;width:100%;min-width:640px}.back td,.back th{text-align:center;padding:6px 8px;border:0;border-radius:4px;white-space:nowrap}@media(max-width:800px){.grid{grid-template-columns:minmax(0,1fr)}}${VIZ_STYLE}</style></head><body><main>
<header><h1>📱 App usage</h1><span class="muted">${data.at ? `from PostHog, ${esc(data.at.slice(0, 16).replace('T', ' '))} UTC · ` : ''}<a href="${DASHBOARD}">Open in PostHog</a></span></header>
${note}${data.rows ? graphs(data.rows, now) : ''}</main>${VIZ_TOOLTIP}</body></html>`;
}

export async function view(request, env) {
  if (!await viewer(request, env)) return new Response('Not found', {status: 404});
  const url = new URL(request.url);
  if (url.searchParams.has('key')) return remember(url, env, request);
  return new Response(page(await usage(env)), {headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex'}});
}
