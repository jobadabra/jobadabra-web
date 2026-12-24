// /admin/operations/endpoints: every endpoint, who may call it, what goes in and out, and how the code checks it.
// Why (24 Dec 2026, owner: "I have no clue what are our endpoints"): one page, from admin/api-list/ (guarded against the router by test/unit/admin/api-list.test.js) and the admin menu.
// Owner only (the usual 404 for anyone else). The checks and limits come from admin/api-protection.js, written at deploy time and never committed (tools/api-protection.mjs).
import {isOwner} from '../shared/auth.js';
import {esc} from '../shared/html.js';
import {CHIP_STYLE, chip} from './chip.js';
import {PAGES} from './admin.js';
import {CALLERS, CLASSES, TOPICS, keyOf} from './api-list/index.js';
import {PROTECTION} from './api-protection.js';

const adminRows = () => PAGES.map(page => ({methods: ['GET'], path: page.path, cls: 'owner', who: ['owner'], does: page.question || page.title || page.name, takes: 'nothing', out: 'a web page', on: '', file: 'admin/', admin: true}));

function protection(one, found) {
  if (one.admin) return '<dt>Checked in the code</dt><dd>an admin sign-in; some pages the owner only</dd>';
  if (!found) return '<dt>Checked in the code</dt><dd>not generated in this build</dd>';
  const got = found[keyOf(one)];
  if (!one.fn) return '<dt>Checked in the code</dt><dd>a static page: nothing to check</dd>';
  return `<dt>Checked in the code</dt><dd>${got?.checks.length ? got.checks.map(esc).join('<br>') : 'none of the known checks found: read the handler'}</dd>`
    + (got?.limits.length ? `<dt>Limits</dt><dd>${got.limits.map(limit => `<code>${esc(limit)}</code>`).join('<br>')}</dd>` : '');
}

function endpoint(one, found) {
  const who = one.who.map(name => CALLERS[name]).join(', ');
  const words = `${one.methods.join(' ')} ${one.path} ${one.does} ${who} ${CLASSES[one.cls]} ${one.file}`.toLowerCase();
  return `<details class="ep" data-who="${esc(one.who.join(' '))}" data-cls="${one.cls}" data-words="${esc(words)}">
<summary><span class="m">${esc(one.methods.join(' '))}</span><code class="p">${esc(one.path)}</code><span class="d">${esc(one.does)}</span><span class="c">${chip(esc(CLASSES[one.cls]))}</span></summary>
<dl><dt>Called by</dt><dd>${esc(who)}</dd><dt>Takes</dt><dd>${esc(one.takes)}</dd><dt>Answers</dt><dd>${esc(one.out)}</dd>${one.on ? `<dt>Switch</dt><dd><code>${esc(one.on)}</code></dd>` : ''}
${protection(one, found)}<dt>Handler</dt><dd><code>${esc(one.file)}${one.fn ? ` · ${esc(one.fn)}()` : ''}</code></dd></dl></details>`;
}

export function apiPage(found = PROTECTION) {
  const topics = [...TOPICS, ['pages', 'Admin pages', adminRows()]];
  const all = topics.flatMap(([, , rows]) => rows);
  const option = ([value, label]) => `<option value="${value}">${esc(label)}</option>`;
  const counts = Object.entries(CLASSES).map(([cls, label]) => `<button type="button" data-pick="${cls}"><b>${all.filter(one => one.cls === cls).length}</b> ${esc(label)}</button>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Endpoints · Admin</title><link rel="icon" href="/favicon-32.png">
<style>.card{padding:12px 16px;margin-bottom:12px}h2{margin:4px 0 8px}
.tools{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 10px}.tools input,.tools select{font:inherit;padding:9px 11px;border-radius:8px;border:1px solid #8886;background:transparent;color:inherit;min-height:40px}.tools input{flex:1;min-width:200px}
.counts{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 12px}.counts button{font:inherit;cursor:pointer;background:transparent;color:inherit;border:1px solid #8886;border-radius:999px;padding:8px 13px;min-height:40px}.counts button[aria-pressed=true]{border-color:#f5b54a;background:#f5b54a22}
.ep{border-top:1px solid #8883}.ep summary{display:grid;grid-template-columns:74px minmax(0,1.1fr) minmax(0,1.6fr) 190px;gap:4px 12px;align-items:baseline;padding:10px 2px;cursor:pointer;min-height:40px;box-sizing:border-box;list-style:none}
.ep summary::-webkit-details-marker{display:none}.ep .c{justify-self:end}.ep .m{font-size:12px;font-weight:700;opacity:.7}.ep .p{overflow-wrap:anywhere}.ep[open] summary{background:#8881}
.ep dl{display:grid;grid-template-columns:150px minmax(0,1fr);gap:6px 12px;margin:0;padding:6px 2px 14px 86px}.ep dt{opacity:.65}.ep dd{margin:0;overflow-wrap:anywhere}
@media (max-width:700px){.ep summary{grid-template-columns:auto minmax(0,1fr)}.ep .d,.ep .c{grid-column:1/-1}.ep dl{grid-template-columns:1fr;padding-left:2px;gap:2px}.ep dd{margin-bottom:8px}}
${CHIP_STYLE}
</style></head><body><main>
<header><h1>🔌 Endpoints</h1><span class="muted">only you see this page</span> <a href="/admin/operations/endpoints/swagger">Open in Swagger</a></header>
<div class="counts" role="group" aria-label="Who may call it">${counts}</div>
<div class="tools"><input id="find" type="search" placeholder="Search path, purpose or file" aria-label="Search endpoints">
<select id="who" aria-label="Who calls it"><option value="">Every caller</option>${Object.entries(CALLERS).map(option).join('')}</select></div>
<p class="muted" id="shown" aria-live="polite">${all.length} endpoints</p>
${topics.map(([id, name, rows]) => `<section class="card topic" id="${id}"><h2>${esc(name)} <span class="muted">${rows.length}</span></h2>${rows.map(one => endpoint(one, found)).join('')}</section>`).join('\n')}
<p class="muted" id="none" hidden>No endpoint matches.</p>
<script>(() => {
  const find = document.getElementById('find'), who = document.getElementById('who'), picks = [...document.querySelectorAll('[data-pick]')];
  let cls = '';
  const apply = () => {
    const words = find.value.toLowerCase().split(/\\s+/).filter(Boolean);
    let n = 0;
    for (const section of document.querySelectorAll('.topic')) {
      let here = 0;
      for (const row of section.querySelectorAll('.ep')) {
        row.hidden = !(words.every(word => row.dataset.words.includes(word)) && (!who.value || row.dataset.who.split(' ').includes(who.value)) && (!cls || row.dataset.cls === cls));
        if (!row.hidden) here++;
      }
      section.hidden = !here; n += here;
    }
    document.getElementById('shown').textContent = n + (n === 1 ? ' endpoint' : ' endpoints');
    document.getElementById('none').hidden = n > 0;
  };
  find.addEventListener('input', apply); who.addEventListener('change', apply);
  for (const button of picks) button.addEventListener('click', () => { cls = cls === button.dataset.pick ? '' : button.dataset.pick; for (const other of picks) other.setAttribute('aria-pressed', String(other.dataset.pick === cls)); apply(); });
})();</script>
</main></body></html>`;
}

export async function view(request, env, now = new Date()) {
  if (!await isOwner(request, env, now.getTime())) return new Response('Not found', {status: 404});
  if (request.method !== 'GET') return new Response('Method not allowed', {status: 405});
  return new Response(apiPage(), {headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex'}});
}
