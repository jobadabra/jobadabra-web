// The Machines list of /admin/growth/app: one row per install, with the owner's "Not a user" button that leaves a computer out of App usage (shared/not-users.js).
// Computers tried once are folded below the ones in use (36 one-off starts on 3 Dec 2026 hid the rest); a marked one stays in sight, so it can be undone. Guard: test/unit/shared/not-users.test.js.
import {isOwner} from '../shared/auth.js';
import {esc} from '../shared/html.js';
import {setCounted, short} from '../shared/not-users.js';

export const OS_NAMES = {darwin: 'macOS', win32: 'Windows', linux: 'Linux'};
const PATH = '/admin/growth/app';
export const MACHINES_STYLE = `.mk{margin:0}.mk button{border:1px solid var(--line);border-radius:8px;background:none;color:var(--text);padding:4px 10px;font:inherit;font-size:13px;white-space:nowrap;cursor:pointer}.mk button:hover{border-color:var(--amber)}
.mk button:focus-visible{outline:2px solid var(--amber);outline-offset:2px}.machines tr.out td:not(.act){opacity:.55}.once{margin-top:10px}`;

const button = (m, out) => `<form class="mk" method="post" action="${PATH}"><input type="hidden" name="computer" value="${esc(short(m.install))}"><input type="hidden" name="counted" value="${out ? '1' : '0'}"><button aria-label="${out ? 'Count again' : 'Not a user'}: ${esc(String(m.install).slice(0, 6))}">${out ? 'Count again' : 'Not a user'}</button></form>`;

/** The card. `out` = the marked ids, null when they can't be read (then no buttons); `canEdit` = the owner; `trend` = the heading's chip. */
export function machinesCard({machines: reporting, out, canEdit}, trend = '') {
  const gone = (out || []).filter(install => !reporting.some(m => m.install === install)).map(install => ({install, platform: '–', current: '–', use: 'no longer reports', versions: []}));
  const machines = [...reporting, ...gone];   // reports are kept 90 days, a mark for good: without its row it could not be undone
  const marked = new Set(out || []), edit = canEdit && !!out;
  const row = m => `<tr${marked.has(m.install) || m.test ? ' class="out"' : ''}><td><code>${esc(String(m.install).slice(0, 6))}</code></td>${edit ? `<td class="act">${m.test ? '' : button(m, marked.has(m.install))}</td>` : ''}<td>${esc(OS_NAMES[m.platform] || m.platform)}</td><td>${esc(m.country || '–')}</td><td class="muted">${m.test ? 'our test build · <b>not counted</b>' : esc(m.use)}${m.days > 1 ? ` · ${m.days} days` : ''}${marked.has(m.install) ? ' · <b>not counted</b>' : ''}</td><td><span class="v now">${esc(m.current)}</span></td><td class="muted num">${esc(String(m.first || '').slice(0, 10))}</td><td class="muted num">${esc(String(m.last || '').slice(0, 16).replace('T', ' '))}</td><td class="vs">${m.versions.filter(v => v !== m.current).map(v => `<span class="v">${esc(v)}</span>`).join('') || '<span class="muted">–</span>'}</td></tr>`;
  const table = list => `<div style="overflow-x:auto"><table class="machines"><tr><th>Install</th>${edit ? '<th>App usage</th>' : ''}<th>OS</th><th>Country</th><th>Use</th><th>Version</th><th>First seen</th><th>Last seen</th><th>Earlier versions</th></tr>${list.map(row).join('') || `<tr><td colspan="9" class="muted">${machines.length ? 'None in use yet.' : 'No machine has reported yet.'}</td></tr>`}</table></div>`;
  const inSight = m => !m.test && (m.use !== 'tried once' || marked.has(m.install)), once = machines.filter(m => !inSight(m)), tests = once.filter(m => m.test).length;
  return `<section class="card" id="machines" style="margin-bottom:12px"><h2>🖥️ Machines${trend}</h2><small class="muted">one row per install: the version it runs now, and every version it has run (id shown as a short prefix).${edit ? ' Press <b>Not a user</b> on your own and test computers: <a href="/admin/growth/app-usage">App usage</a>, the Monday message and this page\'s people numbers then leave them out.' : ''}</small>
${table(machines.filter(inSight))}${once.length ? `<details class="once"><summary>${once.length} tried once${tests ? `, ${tests} of them our own test builds` : ''}</summary>${table(once)}</details>` : ''}</section>`;
}

/** A press of the button: the owner only, from this site, then back to the list. */
export async function act(request, env, now = new Date()) {
  if (!await isOwner(request, env) || !env.STATS || request.headers.get('Origin') !== new URL(request.url).origin) return new Response('Not found', {status: 404});
  const form = await request.formData().catch(() => new FormData());
  if (!await setCounted(env, form.get('computer') || '', form.get('counted') === '1', now)) return new Response('No such computer', {status: 400});
  return new Response(null, {status: 303, headers: {Location: `${PATH}#machines`, 'Cache-Control': 'no-store'}});
}
