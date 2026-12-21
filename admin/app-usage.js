// /admin/growth/app-usage (owner, 12 Dec 2026: "Can we copy/transfer/mirror these graphs into Admin also ?"): how people use the app and where they stop, the graphs of the PostHog dashboard
// "How people use the app". The numbers are shared/app-usage.js; the charts are admin/viz.js. Counts only. Guard: test/unit/admin/app-usage.test.js.
import {viewer, remember} from '../shared/auth.js';
import {esc} from '../shared/html.js';
import {DASHBOARD, usage, usageNow} from '../shared/app-usage.js';
import {featureSteps} from './feature-steps.js';
import {VIZ_STYLE, VIZ_TOOLTIP, bars, figure, line, stacks, tipOf} from './viz.js';

const people = n => `${n} ${n === 1 ? 'person' : 'people'}`;
const DAY = 86400_000, WEEK = 7 * DAY, dayOf = ms => new Date(ms).toISOString().slice(0, 10);
const share = (n, total) => Math.round(100 * n / total);
const weekLabel = new Intl.DateTimeFormat('en-US', {month: 'short', day: 'numeric', timeZone: 'UTC'});
const card = (kind, title, note, chart) => `<section class="card usage-${kind}"><h2>${title}</h2><small class="muted">${note}</small>${chart || '<p class="muted">Nothing yet.</p>'}</section>`;
const table = (head, rows) => `<div class="usage-scroll" tabindex="0" role="region" aria-label="${esc(head.join(', '))}"><table class="back"><thead><tr>${head.map(label => `<th scope="col">${esc(label)}</th>`).join('')}</tr></thead><tbody>${rows.map(([label, ...cells]) => `<tr><th scope="row">${esc(label)}</th>${cells.map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

const STEPS = ['Started setup', 'Finished setup', 'Finished a search', 'Made an application kit', 'Marked applied'];
function pathChart([counts = []]) {
  if (!counts[0]) return '';
  const rows = STEPS.map((label, i) => {
    const n = counts[i], pct = share(n, counts[0]), loss = i ? counts[i - 1] - n : 0;
    return {label, value: n, text: `${n} · ${pct}%`, hint: loss > 0 ? `${people(loss)} fewer than at the previous step` : '',
      tip: `${label}: ${people(n)}, ${pct}% of those who started`};
  });
  return figure({chart: bars(rows), table: table(['Step', 'People', 'Share of starters'], rows.map(({label, value}) => [label, value, `${share(value, counts[0])}%`]))});
}

// Keep empty weeks on the time axis. The current week's hollow dot keeps a partial count separate from the completed weeks.
function weeksChart(rows, now) {
  if (!rows.length) return '';
  const counts = new Map(rows), points = [], last = dayOf(now.getTime() - now.getUTCDay() * DAY);
  for (let at = Date.parse(rows[0][0]); at <= now.getTime(); at += WEEK) {
    const day = dayOf(at), value = counts.get(day) || 0, hand = day === last;
    points.push({day, value, hand, tip: `Week of ${day} · ${people(value)}${hand ? ' so far' : ''}`});
  }
  return figure({chart: line(points, {whole: true, percent: false, labelEvery: 3, name: 'Active people', interval: 'week'}),
    table: table(['Week starting', 'People'], points.map(({day, value, hand}) => [hand ? `${day} (so far)` : day, value]))});
}

function backTable(rows, now) {
  if (!rows.length) return '';
  const firsts = [...new Set(rows.map(([first]) => first))], cell = new Map(rows.map(([first, later, n]) => [`${first}|${later}`, n]));
  const week = Date.parse(dayOf(now.getTime() - now.getUTCDay() * DAY));
  const most = Math.min(11, Math.round((week - Date.parse(firsts[0])) / WEEK));
  const body = firsts.map(first => {
    const all = cell.get(`${first}|0`) || 0, elapsed = Math.round((week - Date.parse(first)) / WEEK);
    const later = Array.from({length: most}, (_, i) => {
      const offset = i + 1, n = cell.get(`${first}|${offset}`) || 0;
      if (offset > elapsed) return '<td class="muted" aria-label="Future week">–</td>';
      const pct = all ? share(n, all) : 0;
      return `<td class="retention-cell${n ? '' : ' muted'}" style="--retention:${pct}%"${tipOf(`${first}, week +${offset}: ${n} of ${all} returned`)}>${pct}%<small>${n}/${all}</small></td>`;
    });
    return `<tr><th scope="row">${weekLabel.format(Date.parse(first))}</th><td>${all}</td>${later.join('')}</tr>`;
  });
  return `<div class="usage-scroll" tabindex="0" role="region" aria-label="Weekly retention"><table class="back"><thead><tr><th scope="col">First week</th><th scope="col">New</th>${Array.from({length: most}, (_, i) => `<th scope="col">+${i + 1}</th>`).join('')}</tr></thead><tbody>${body.join('')}</tbody></table></div>`;
}

function featuresChart(rows) {
  const legend = [['off', 'One day'], ['s6', 'Two or more days']];
  return figure({chart: stacks(rows.map(([label, n, pct, again]) => ({label, text: `${n} total`, sub: `${again} repeat`,
    parts: [{value: n - again, tone: 'off'}, {value: again, tone: 's6'}], tip: `${label}: ${people(n)} (${pct}% of active people), ${again} on two or more days`})), legend, {scale: true}),
  table: rows.length ? table(['Feature', 'People', 'Share', 'Two or more days'], rows.map(([label, n, pct, again]) => [label, n, `${pct}%`, again])) : ''});
}

function screenTime(rows) {
  return figure({chart: bars(rows.map(([label, n, used, idle]) => ({label, value: used, text: `${used} min`, hint: `${people(n)} · ${idle} min idle`})))});
}

// Dead presses and repeated ones, named as in the app's code, and the ⌘K searches that found nothing. `rows` kept from before 13 Dec 2026 has none of them.
function stuckList({stuck = [], missed = []}) {
  const [who = 0, searches = 0] = missed[0] || [];
  return bars(stuck.map(([part, place, screen, n, times, most, dead]) => ({label: part === 'button' ? place : part, value: n, text: people(n),
    hint: `${screen}${part === place ? '' : ` · in ${place}`} · ${dead ? `nothing happened ${dead} of ${times} times` : `pressed up to ${most} times in a row`}`})))
    + (searches ? `<p>⌘K searches that found nothing: <b>${searches}</b>, ${people(who)}</p>` : '');
}
const droppedList = ({once = []}) => bars(once.filter(([, , dropped]) => dropped).map(([label, n, dropped]) => ({
  label, value: share(dropped, n), text: `${share(dropped, n)}%`, hint: `${dropped} of ${n} people`, tip: `${label}: ${dropped} of ${n} never used it on a second day`,
})).sort((a, b) => b.value - a.value), {max: 100});

function graphs(rows, now) {
  const head = usageNow(rows, now), tile = (label, value, note) => `<div class="card tile"><span class="muted">${label}</span><b>${value}</b><small class="muted">${note}</small></div>`;
  const minutes = rows.screens.reduce((sum, row) => sum + row[2], 0);
  const buttons = rows.buttons.length ? `<details class="usage-details"><summary>Show button counts</summary>${table(['Button ID', 'Screen', 'People', 'Clicks'], rows.buttons)}</details>` : '';
  return `<div class="tiles">${tile('People this week', head.people, `${head.before} last week · in progress`)}${tile('Finished setup', head.started ? `${share(head.finished, head.started)}%` : '–', `${head.finished} of ${head.started} people over 90 days`)}
${tile('Active time', `${minutes} min`, 'Last 30 days')}<a class="card tile" href="/admin/growth/app#flow-health"><span class="muted">Flow health</span><b>View flows</b><small class="muted">See which steps fail or hang</small></a></div>
<div class="grid usage-overview">${card('trend', 'Active people per week', 'Opened an app screen. Weeks start on Sunday. The hollow dot is this week so far.', weeksChart(rows.weeks, now))}
${card('path', 'Where people stop', 'Share of setup starters reaching each step within 30 days. Last 90 days.', pathChart(rows.path))}
${card('return', 'Do people come back?', 'Share of each group who returned in later weeks. This week is still in progress.', backTable(rows.back, now))}</div>
<h2 class="usage-heading">Feature adoption</h2>
<div class="grid">
${card('features', 'Features people use again', 'Last 30 days. Batch Apply is excluded.', featuresChart(rows.features))}
${card('time', 'Time on each screen', 'Active minutes over the last 30 days.', screenTime(rows.screens))}
${card('steps', 'How far people get with each feature', 'Each person counts once per feature, at the furthest step reported.', featureSteps(rows.steps, rows.hints))}</div>
<h2 class="usage-heading">Where people get stuck or leave</h2>
<div class="grid">
${card('stuck', 'Buttons that seem stuck', 'Last 30 days. No change after one second, or three or more presses in a row.', figure({chart: stuckList(rows)}))}
${card('once', 'Tried once, not again', 'Last 90 days, among people who came back to the app on a later day.', figure({chart: droppedList(rows)}))}
${card('last', 'Last screen before leaving', 'Last 90 days. Includes people who have been away for at least 7 days.', figure({chart: bars(rows.last.map(([label, n]) => ({label: label || 'Unknown', value: n, text: people(n)})))}))}
${card('buttons', 'Buttons people press', 'The 15 most used controls over the last 30 days, excluding the menu.', buttons)}</div>`;
}

/** Renders the App usage snapshot, with cached data and errors clearly dated. */
export function page(data, now = new Date()) {
  const note = data.noKey ? '<section class="card note">🔌 <b>PostHog is not connected.</b> Add a read-only PostHog key (scope: Query, read) to this site\'s Worker as the secret <code>POSTHOG_READ_KEY</code>.</section>'
    : data.problem ? `<section class="card note">⚠️ ${esc(data.problem)}.${data.rows ? ' These are the last numbers it gave.' : ' There are no earlier numbers to show.'}</section>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>App usage · Admin</title><link rel="icon" href="/favicon-32.png">
<style>${VIZ_STYLE}
.tiles,.grid{display:grid;gap:12px}.tiles{grid-template-columns:repeat(4,minmax(0,1fr));margin-bottom:12px}.tile{text-decoration:none;color:inherit}.tile b{display:block;font-size:28px;margin:4px 0}.tile small{display:block}
.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.grid .card,.tiles .card{margin:0;min-width:0}.grid h2{margin:0 0 4px}.usage-heading{margin:28px 0 10px}.note{margin-bottom:12px}
.usage-steps,.usage-return{grid-column:1 / -1}.usage-buttons{align-self:start}
.usage-trend .vz{--s1:#42c5b0}.usage-path .vz,.usage-once .vz{--s1:#e1ad5a}.usage-features .vz,.usage-last .vz{--s1:#a99aef;--s6:#a99aef}.usage-time .vz{--s1:#42c5b0}.usage-stuck .vz{--s1:#ed8c88}
.usage-overview .vz-bar,.usage-time .vz-bar{min-width:0}.usage-path .vz-track,.usage-once .vz-track{height:7px}.usage-trend .vz-axis{font-size:14px}.usage-trend .vz-cols g:focus circle{stroke:var(--vz-text)}
.usage-scroll{overflow:auto;max-width:100%;margin-top:10px}.back{border-collapse:separate;border-spacing:3px;width:100%;font-variant-numeric:tabular-nums}
.back td,.back th{text-align:center;padding:6px 8px;border:0;border-radius:5px;white-space:nowrap}.back th:first-child{text-align:left;font-weight:600}.back th[scope=row]{color:inherit}
.retention-cell{background:color-mix(in srgb,#42c5b0 calc(var(--retention) * .38),transparent);font-weight:600}.retention-cell small{display:block;font-weight:400}.retention-cell:focus-visible,.usage-scroll:focus-visible{outline:2px solid currentColor;outline-offset:-2px}
.usage-steps .vz,.usage-features .vz{display:flex;flex-direction:column}.usage-steps .vz-legend,.usage-features .vz-legend{order:-1;margin:0 0 8px}
.usage-details summary{cursor:pointer;color:var(--accent,#f5b54a);padding:10px 0}
@media(max-width:900px){.tiles{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:760px){.grid{grid-template-columns:minmax(0,1fr)}.usage-trend .vz-axis{font-size:21px}.tile b{font-size:22px}}
</style></head><body><main>
<header><h1>📱 App usage</h1><span class="muted">${data.at ? `from PostHog, ${esc(data.at.slice(0, 16).replace('T', ' '))} UTC · ` : ''}<a href="${DASHBOARD}">Open in PostHog</a></span></header>
${note}${data.rows ? graphs(data.rows, data.at ? new Date(data.at) : now) : ''}</main>${VIZ_TOOLTIP}</body></html>`;
}

export async function view(request, env) {
  if (!await viewer(request, env)) return new Response('Not found', {status: 404});
  const url = new URL(request.url);
  if (url.searchParams.has('key')) return remember(url, env, request);
  return new Response(page(await usage(env)), {headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex'}});
}
