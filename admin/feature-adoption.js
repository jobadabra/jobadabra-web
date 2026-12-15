// /admin/growth/feature-adoption (owner, 15 Dec 2026: "how many users/installations have the Always on enabled… Linkedin Easy Apply / Read Messages… email notifications… telegram… fully
// automation apply mode, how many standard apply mode… I want to have as many analytics as possible"): per setting, the share of installs that have it on (7 and 30 days), its trend, the split
// by app version and by system, and how many turned it on and then off; then the main presses. The numbers are shared/feature-adoption.js. Counts only. Guard: test/unit/admin/feature-adoption.test.js.
import {viewer, remember} from '../shared/auth.js';
import {esc} from '../shared/html.js';
import {AREAS, FIELDS, adoption, adoptionAnswers} from '../shared/feature-adoption.js';
import {VIZ_STYLE, VIZ_TOOLTIP, bars, split, tipOf} from './viz.js';

export const ADOPTION_PATH = '/admin/growth/feature-adoption';
const pct = (on, all) => (all ? Math.round(100 * on / all) : null);
const shown = share => (share === null ? '<span class="muted">–</span>' : `${share}%`);
const SYSTEMS = {darwin: 'Mac', win32: 'Windows', linux: 'Linux'};
const KEY = ['always_on', 'apply_mode', 'easy_apply', 'linkedin_jobs', 'linkedin_messages', 'notify_email', 'notify_telegram', 'gmail', 'calendar', 'ai', 'search_every_h', 'apply_for_me_per_day'];

// A share as a thin bar with its number: the 30-day column of each row.
const meterCell = share => (share === null ? '<td class="muted">–</td>' : `<td class="pc"><span class="mini"><span style="width:${share}%"></span></span>${share}%</td>`);

// The last 12 weeks' share as a tiny line, 0-100%; a week with no snapshot is a gap.
function spark(trend) {
  const points = trend.filter(point => point.all).map(point => ({week: point.week, share: 100 * point.on / point.all, tip: `Week of ${point.week} · ${point.on} of ${point.all}`}));
  if (points.length < 2) return '<td class="muted">–</td>';
  const w = 96, h = 22, x = i => (i * w / (points.length - 1)).toFixed(1), y = share => (h - 2 - share * (h - 4) / 100).toFixed(1);
  return `<td${tipOf(points.map(point => point.tip).join(' · '))}><svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><polyline points="${points.map((point, i) => `${x(i)},${y(point.share)}`).join(' ')}"/></svg></td>`;
}

// One setting's row: name (with the split of its values for a word), 7 days, 30 days, trend, turned on then off.
function row(name, field) {
  const words = FIELDS[name].kind === 'word' ? Object.entries(field.values).sort((a, b) => b[1] - a[1]) : [];
  const values = words.length > 1 ? `<small>${words.map(([value, n]) => `${esc(FIELDS[name].names?.[value] || value)} ${pct(n, field.month.all)}%`).join(' · ')}</small>` : '';
  const flips = field.flips.turned_on || field.flips.turned_off ? `${field.flips.then_off} of ${field.flips.turned_on}` : '<span class="muted">–</span>';
  const choice = FIELDS[name].kind === 'word' && !FIELDS[name].on.length;   // a choice with no "on" (language, pace): its split is the answer, a share would be 0%
  const tip = choice ? `${FIELDS[name].label}: ${field.month.all} installs in 30 days` : `${FIELDS[name].label}: ${field.month.on} of ${field.month.all} installs in 30 days, ${field.week.on} of ${field.week.all} in 7`;
  if (choice) return `<tr${tipOf(tip)}><td>${esc(FIELDS[name].label)}${values}</td><td class="muted">–</td><td class="muted">–</td><td class="muted">–</td><td>${flips}</td></tr>`;
  return `<tr${tipOf(tip)}><td>${esc(FIELDS[name].label)}${values}</td><td>${shown(pct(field.week.on, field.week.all))}</td>${meterCell(pct(field.month.on, field.month.all))}${spark(field.trend)}<td>${flips}</td></tr>`;
}

function areaCard(area, data) {
  const names = Object.keys(FIELDS).filter(name => FIELDS[name].area === area && data.fields[name].month.all);
  const body = names.length ? `<div class="scroll"><table class="adopt"><tr><th>Setting</th><th>7 days</th><th>30 days</th><th>12 weeks</th><th title="installs that turned it on, and of those how many turned it off again (90 days)">On, then off</th></tr>${names.map(name => row(name, data.fields[name])).join('')}</table></div>` : '';
  return `<section class="card wide"><h2>${AREAS[area]}</h2><small class="muted">% of installs with it on, among those that reported it</small>${body ? `<div class="vz">${body}</div>` : '<p class="muted">Nothing yet.</p>'}</section>`;
}

// The key switches by app version (the 5 newest with installs) or by system: one cell per % on.
function matrix(data, by, columns, label) {
  const cols = columns.filter(col => KEY.some(name => data.fields[name][by][col]?.all));
  if (!cols.length) return '';
  const head = `<tr><th>Setting</th>${cols.map(col => `<th>${esc(label(col))}<small>${data.fields.always_on[by][col]?.all || 0} installs</small></th>`).join('')}</tr>`;
  const line = name => `<tr><td>${esc(FIELDS[name].label)}</td>${cols.map(col => { const cell = data.fields[name][by][col], share = cell ? pct(cell.on, cell.all) : null;
    return share === null ? '<td class="muted">–</td>' : `<td style="background:rgba(57,135,229,${(0.08 + 0.6 * share / 100).toFixed(2)})"${tipOf(`${FIELDS[name].label} · ${label(col)} · ${cell.on} of ${cell.all}`)}>${share}%</td>`; }).join('')}</tr>`;
  return `<div style="overflow-x:auto"><table class="matrix">${head}${KEY.map(line).join('')}</table></div>`;
}

const card = (title, note, body, wide = false) => `<section class="card${wide ? ' wide' : ''}"><h2>${title}</h2><small class="muted">${note}</small>${body ? `<div class="vz">${body}</div>` : '<p class="muted">Nothing yet.</p>'}</section>`;
const tile = (label, value, note) => `<div class="card tile"><span class="muted">${label}</span><b>${value}</b><small class="muted">${note}</small></div>`;

function graphs(rows) {
  const data = adoption(rows), {installs, fields} = data;
  if (!installs.month) return '<section class="card note">📭 No install has reported its settings yet: the app sends them from the release after 15 Dec 2026.</section>';
  const share = name => shown(pct(fields[name].month.on, fields[name].month.all)), of = name => `${fields[name].month.on} of ${fields[name].month.all}, 30 days`;
  const modes = Object.entries(fields.apply_mode.values).map(([value, n]) => ({label: FIELDS.apply_mode.names[value] || value, value: n, text: `${n}`}));
  const ais = Object.entries(fields.ai.values).sort((a, b) => b[1] - a[1]).map(([value, n]) => ({label: FIELDS.ai.names[value] || value, value: n, text: `${n}`}));
  const people = n => `${n} ${n === 1 ? 'install' : 'installs'}`;
  const cut = data.cut.length ? `<section class="card note">⚠️ PostHog's answer reached ${data.cut.length > 1 ? 'its' : 'the'} row limit (${esc(data.cut.join(', '))}): some numbers below are partial.</section>` : '';
  return `${cut}<div class="tiles">${tile('🖥 Installs reporting', installs.month, `${installs.week} in the last 7 days`)}${tile('☁️ Always on', share('always_on'), of('always_on'))}
${tile('⚡ Full automation', share('apply_mode'), of('apply_mode'))}${tile('💼 LinkedIn Easy Apply', share('easy_apply'), of('easy_apply'))}</div>
<div class="grid">${card('Apply mode', 'the last setting of each install, 30 days', modes.length ? split(modes) : '')}
${card('AI', 'Built-in AI or the person\'s own engine, 30 days', ais.length ? split(ais.slice(0, 6)) : '')}
${Object.keys(AREAS).map(area => areaCard(area, data)).join('\n')}
${card('Key switches by app version', 'the 5 newest versions with installs, % on, 30 days', matrix(data, 'versions', data.versions.slice(0, 5), version => version), true)}
${card('Key switches by system', '% on, 30 days', matrix(data, 'systems', Object.keys(SYSTEMS), os => SYSTEMS[os]), true)}
${card('Main actions', '30 days, the 40 pressed by most installs, by their names in the code', bars(data.actions.map(one => ({label: one.action, value: one.people, text: people(one.people), hint: `${one.presses} presses${one.failed ? ` · ${one.failed} not ok` : ''}`}))), true)}</div>`;
}

export function page(data) {
  const note = data.noKey ? '<section class="card note">🔌 <b>PostHog is not connected.</b> Add a read-only PostHog key (scope: Query, read) to this site\'s Worker as the secret <code>POSTHOG_READ_KEY</code>.</section>'
    : data.problem ? `<section class="card note">⚠️ ${esc(data.problem)}.${data.rows ? ' These are the last numbers it gave.' : ' There are no earlier numbers to show.'}</section>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Feature adoption · Admin</title><link rel="icon" href="/favicon-32.png">
<style>.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-bottom:12px}.tile b{display:block;font-size:30px;margin:4px 0}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.grid .wide{grid-column:1 / -1}.grid .card,.tiles .card{margin:0;min-width:0}.grid h2{margin:0 0 4px}.grid .vz{margin-top:10px}.note{margin-bottom:12px}
.adopt,.matrix{width:100%;border-collapse:collapse;table-layout:fixed}.adopt th:nth-child(2){width:80px}.adopt th:nth-child(3){width:160px}.adopt th:nth-child(4){width:120px}.adopt th:nth-child(5){width:110px}.matrix th:first-child{width:220px}.adopt td,.adopt th,.matrix td,.matrix th{padding:6px 8px;border-bottom:1px solid var(--vz-line);text-align:right;white-space:nowrap}.adopt td:first-child,.adopt th:first-child,.matrix td:first-child,.matrix th:first-child{text-align:left;white-space:normal}
.adopt small,.matrix small{display:block;color:var(--vz-muted);font-weight:normal}.mini{display:inline-block;width:80px;height:6px;margin-right:8px;background:var(--vz-track);border-radius:3px;vertical-align:middle;overflow:hidden}.mini span{display:block;height:100%;background:var(--s1)}
.scroll{overflow-x:auto}.spark polyline{fill:none;stroke:var(--s1);stroke-width:1.5}.matrix td{border-radius:4px}@media(max-width:800px){.grid{grid-template-columns:minmax(0,1fr)}main table.adopt.wide{min-width:0}.adopt,.matrix{table-layout:auto}.adopt th,.adopt td{width:auto!important;padding:6px 4px}.adopt th:nth-child(4),.adopt td:nth-child(4){display:none}.mini{width:32px;margin-right:4px}}${VIZ_STYLE}</style></head><body><main>
<header><h1>🧩 Feature adoption</h1><span class="muted">${data.at ? `from PostHog, ${esc(data.at.slice(0, 16).replace('T', ' '))} UTC · ` : ''}what each install has switched on, from its last daily report · <a href="/admin/growth/app-usage">App usage</a></span></header>
${note}${data.rows ? graphs(data.rows) : ''}</main>${VIZ_TOOLTIP}</body></html>`;
}

export async function view(request, env) {
  if (!await viewer(request, env)) return new Response('Not found', {status: 404});
  const url = new URL(request.url);
  if (url.searchParams.has('key')) return remember(url, env, request);
  return new Response(page(await adoptionAnswers(env)), {headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex'}});
}
