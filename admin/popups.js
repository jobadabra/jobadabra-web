// /admin/growth/pop-ups (owner, 15 Dec 2026: "let's see how often/many popups we show, what our users click"; "so that we can fine tune our strategy in the future"):
// every app pop-up's shown, button and dismissed counts (shared/popups.js), and the feature-discovery pop-ups with their settings, which the super admin changes here
// (shared/discovery-config.js; the app gets them in the aliases pack). Counts and ids only. Guard: test/unit/admin/popups.test.js.
import {viewer, remember} from '../shared/auth.js';
import {esc} from '../shared/html.js';
import {answers} from '../shared/app-usage.js';
import {POPUPS_KEPT, POPUP_QUERIES, discoveryTable, popupTable} from '../shared/popups.js';
import {DEFAULTS, LIMITS, discoveryConfig, saveConfig} from '../shared/discovery-config.js';
import {VIZ_STYLE, VIZ_TOOLTIP, columns} from './viz.js';

export const POPUPS_PATH = '/admin/growth/pop-ups';
const DAY = 86400_000, dayOf = ms => new Date(ms).toISOString().slice(0, 10);
/** What each feature is called on the page (the app's own words for its switch). */
export const FEATURE_NAMES = {linkedin: 'LinkedIn jobs', gmail: 'Gmail check', notifications: 'Notifications (e-mail or Telegram)', always_on: 'Always on',
  job_boards: 'Your own job boards', built_in_ai: 'Built-in AI'};
const NUMBERS = {dailyCap: 'Pop-ups a day, at most', useMinutes: 'Minutes of use that day first', againDays: 'Days after "Not now"', maxAsks: 'Times a feature is asked, at most'};
const card = (title, note, body, wide = false) => `<section class="card${wide ? ' wide' : ''}"><h2>${title}</h2><small class="muted">${note}</small><div class="vz">${body || '<p class="muted">No pop-ups reported yet: the app sends them from the release after 15 Dec 2026.</p>'}</div></section>`;
const tile = (label, value, note) => `<div class="card tile"><span class="muted">${label}</span><b>${value}</b><small class="muted">${note}</small></div>`;
const pct = (part, all) => (all ? `${Math.round(100 * part / all)}%` : '–');

// The 3 most shown pop-ups get their own column colour, the rest is "Others"; every day of the 14 is a column, an empty one too.
function daysChart(rows, now) {
  if (!rows.length) return '';
  const top = rows.slice(0, 3), list = [];
  for (let at = now.getTime() - 13 * DAY; at <= now.getTime(); at += DAY) {
    const day = dayOf(at), all = rows.reduce((sum, row) => sum + (row.days[day] || 0), 0), mine = top.map(row => row.days[day] || 0);
    list.push({day, values: [...mine, all - mine.reduce((a, b) => a + b, 0)], tip: `${day} · ${all} shown`});
  }
  return columns(list, [...top.map((row, i) => ({name: row.popup, tone: `s${i + 1}`})), {name: 'Others', tone: 's6'}], {whole: true, labelEvery: 2});
}

// One block per pop-up: its name and counts, one bar split into a button pressed / closed / no answer, then each button's share (fits a phone: no side-scrolling).
const TONES = [['pressed', '#3fb68b', 'Pressed a button'], ['closed', '#f5b54a', 'Closed with ×, Esc or a click outside'], ['open', '#8b7cf6', 'No answer (the app was closed)']];
function eachPopup(rows) {
  if (!rows.length) return '';
  const most = Math.max(...rows.map(row => row.shown)), part = (value, row, [, color]) => (value ? `<i style="width:${(100 * value / most).toFixed(1)}%;background:${color}"></i>` : '');
  const block = row => {
    const open = Math.max(0, row.shown - row.pressed - row.dismissed), shares = [...row.buttons.map(one => `${esc(one.action)} ${one.share}%`), `closed ${row.dismissedShare}%`].join(' · ');
    return `<div class="pu"><div class="pu-head"><b>${esc(row.popup)}</b><span class="muted">${row.shown} shown${row.secs ? ` · open ${row.secs} s (median)` : ''}</span></div>
<div class="pu-bar" title="${esc(row.popup)} · ${row.shown} shown">${part(row.pressed, row, TONES[0])}${part(row.dismissed, row, TONES[1])}${part(open, row, TONES[2])}</div><small class="muted">${shares}</small></div>`;
  };
  return `${rows.map(block).join('')}<p class="pu-key">${TONES.map(([, color, words]) => `<span><i style="background:${color}"></i>${words}</span>`).join('')}</p>`;
}

function discovery(config, rows, canEdit) {
  const line = ({feature, versions}, at) => {
    const last = versions[versions.length - 1], off = config.off.includes(feature);
    const older = versions.slice(0, -1).map(one => `v${one.cfg}: ${one.acceptedShare}% of ${one.shown}`).join(' · ');
    const place = canEdit ? `<select name="at_${feature}" aria-label="Order of ${esc(FEATURE_NAMES[feature])}">${config.order.map((_, i) => `<option${i === at ? ' selected' : ''}>${i + 1}</option>`).join('')}</select>` : at + 1;
    const on = canEdit ? `<input type="checkbox" name="on_${feature}"${off ? '' : ' checked'} aria-label="Ask about ${esc(FEATURE_NAMES[feature])}">` : (off ? 'Off' : 'On');
    const result = last?.shown ? `<b>${pct(last.accepted, last.shown)}</b> turned it on · ${pct(last.notNow, last.shown)} not now · ${last.shown} shown` : 'not shown yet';
    return `<tr${off ? ' class="muted"' : ''}><td>${place}</td><td>${on}</td><td>${esc(FEATURE_NAMES[feature])}<br><small class="muted">${result}${older ? `<br>${esc(older)}` : ''}</small></td></tr>`;
  };
  const numbers = Object.entries(NUMBERS).map(([name, words]) => canEdit
    ? `<label>${words}<input type="number" name="${name}" value="${config[name]}" min="${LIMITS[name][0]}" max="${LIMITS[name][1]}" required></label>`
    : `<span>${words}: <b>${config[name]}</b></span>`).join('');
  const table = `<table class="dc"><tr><th>Order</th><th>Ask</th><th>Feature · people of the current version</th></tr>${config.order.map((feature, at) => line(rows.find(row => row.feature === feature) || {feature, versions: []}, at)).join('')}</table>`;
  const body = `${table}<div class="dc-numbers">${numbers}</div>`;
  return canEdit ? `<form method="post" action="${POPUPS_PATH}">${body}<p><button class="primary">Save as version ${config.version + 1}</button> <small class="muted">The app reads it within 6 hours. The built-in values are ${Object.keys(NUMBERS).map(name => `${DEFAULTS[name]}`).join(' / ')}.</small></p></form>` : body;
}

/** The page. `data` = {rows, at, problem?, noKey?} from PostHog; `config` the discovery settings in force. */
export function page(data, config, {canEdit = false, said = '', now = new Date()} = {}) {
  const note = data.noKey ? '<section class="card note">🔌 <b>PostHog is not connected.</b> Add the read-only key <code>POSTHOG_READ_KEY</code> to this site\'s Worker.</section>'
    : data.problem ? `<section class="card note">⚠️ ${esc(data.problem)}.${data.rows ? ' These are the last numbers it gave.' : ''}</section>` : '';
  const rows = popupTable(data.rows || {}), found = discoveryTable(data.rows || {}, config.order);
  const shown = rows.reduce((sum, row) => sum + row.shown, 0), pressed = rows.reduce((sum, row) => sum + row.pressed, 0), dismissed = rows.reduce((sum, row) => sum + row.dismissed, 0);
  const latest = found.flatMap(row => row.versions.slice(-1)), asked = latest.reduce((sum, one) => sum + one.shown, 0), took = latest.reduce((sum, one) => sum + one.accepted, 0);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Pop-ups · Admin</title><link rel="icon" href="/favicon-32.png">
<style>.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-bottom:12px}.tile b{display:block;font-size:30px;margin:4px 0}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.grid .wide{grid-column:1 / -1}.grid .card,.tiles .card{margin:0;min-width:0}.grid h2{margin:0 0 4px}.grid .vz{margin-top:10px}.note{margin-bottom:12px}
.dc{width:100%;border-collapse:collapse}.dc td,.dc th{text-align:left;padding:6px 8px;vertical-align:top}.dc-numbers{display:flex;flex-wrap:wrap;gap:12px 20px;margin-top:12px}.dc-numbers label{display:grid;gap:4px}.dc-numbers input{width:90px}
.dc input[type=number],.dc-numbers input,.dc select{background:#0b0d10;color:#f4efe3;border:1px solid #262c33;border-radius:8px;padding:7px 9px;font:inherit}.dc input[type=checkbox]{width:18px;height:18px;accent-color:#f5b54a}

.pu{margin:0 0 14px}.pu-head{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 12px}.pu-bar{display:flex;height:12px;margin:6px 0 4px;border-radius:6px;overflow:hidden;background:#1a1f25}.pu-bar i{display:block;height:100%}
.pu-key{display:flex;flex-wrap:wrap;gap:6px 16px;margin:6px 0 0;font-size:13px}.pu-key i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px}
button.primary{background:#f5b54a;color:#0b0d10;border:1px solid #f5b54a;border-radius:8px;padding:8px 14px;font:inherit;font-weight:600;cursor:pointer}
@media(max-width:800px){.grid{grid-template-columns:minmax(0,1fr)}}${VIZ_STYLE}</style></head><body><main>
<header><h1>💬 Pop-ups</h1><span class="muted">${data.at ? `from PostHog, ${esc(data.at.slice(0, 16).replace('T', ' '))} UTC · ` : ''}every pop-up the app shows, and the ones that invite people to turn a feature on</span></header>
${said === 'saved' ? `<section class="card note">✅ Saved as version ${config.version}. The app reads it within 6 hours.</section>` : said ? `<section class="card note">⚠️ ${esc(said)}</section>` : ''}${note}
<div class="tiles">${tile('💬 Pop-ups shown', shown, '30 days')}${tile('👆 A button pressed', pct(pressed, shown), `${pressed} of ${shown}`)}${tile('✖️ Closed without a choice', pct(dismissed, shown), '×, Esc or a click outside')}${tile('🧭 Turned a feature on', pct(took, asked), `${took} of ${asked} people asked, current versions`)}</div>
<div class="grid">${card('Shown per day', 'the last 14 days', daysChart(rows, now), true)}
${card('Each pop-up', '30 days, by its name in the app. The share of each button is of the times it was shown', eachPopup(rows), true)}
${card(`Feature discovery · version ${config.version}`, `At most ${config.dailyCap} a day, after ${config.useMinutes} minutes of use, ${config.againDays} days after "Not now", each at most ${config.maxAsks} times. People, 90 days, of the current version; older versions under each name`, discovery(config, found, canEdit), true)}</div>
</main>${VIZ_TOOLTIP}</body></html>`;
}

// A saved form: each feature whose position was changed goes exactly where it was put (the others keep their order around it), the boxes ticked, the numbers.
// Why (review of #754): sorting by the posted numbers let an unchanged neighbour win the tie, so "LinkedIn to 3" landed it at 2.
export function changeOf(form, config) {
  const was = feature => config.order.indexOf(feature) + 1, at = feature => Number(form.get(`at_${feature}`)) || was(feature);
  const moved = config.order.filter(feature => at(feature) !== was(feature)).sort((a, b) => at(a) - at(b));
  const order = config.order.filter(feature => !moved.includes(feature));
  for (const feature of moved) order.splice(Math.min(at(feature) - 1, order.length), 0, feature);
  return {order, off: config.order.filter(feature => !form.has(`on_${feature}`)), ...Object.fromEntries(Object.keys(NUMBERS).map(name => [name, Number(form.get(name))]))};
}

const html = text => new Response(text, {headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex'}});

/** GET the page (any admin); POST a change of the discovery settings (the super admin only). */
export async function view(request, env, {fetcher = fetch, now = new Date()} = {}) {
  const who = await viewer(request, env);
  if (!who) return new Response('Not found', {status: 404});
  const url = new URL(request.url);
  if (url.searchParams.has('key')) return remember(url, env, request);
  if (request.method === 'POST') {
    if (who.role !== 'superadmin') return new Response('Not allowed', {status: 403});
    const done = await saveConfig(env, changeOf(await request.formData(), await discoveryConfig(env)));
    return Response.redirect(`${url.origin}${POPUPS_PATH}?said=${encodeURIComponent(done.ok ? 'saved' : done.error)}`, 303);
  }
  const data = await answers(env, {queries: POPUP_QUERIES, key: POPUPS_KEPT}, now, fetcher);
  return html(page(data, await discoveryConfig(env), {canEdit: who.role === 'superadmin', said: url.searchParams.get('said') || '', now}));
}
