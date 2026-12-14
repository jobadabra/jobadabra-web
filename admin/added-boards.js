// "Boards people added or asked for" on /admin/job-search/scouting: what people asked us to support and which boards they added themselves, with the owner's buttons.
// Names of sites and counts only (shared/added-boards.js): no pasted address, no install. A site that refuses us is shown apart from one our reader failed on:
// the first needs a public feed or the site's yes, the second is ours to build. Guard: test/unit/admin/added-boards.test.js.
import {isOwner} from '../shared/auth.js';
import {SHARED_AT, WHYS, rule} from '../shared/added-boards.js';
import {countryName} from '../shared/scoutingvisual.js';
import {CHIP_STYLE, chip} from './chip.js';

const esc = value => String(value ?? '').replace(/[&<>"]/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[ch]));
const people = n => `${n} ${n === 1 ? 'person' : 'people'}`;
const places = countries => countries.map(country => esc(countryName(country))).join(', ') || '<span class="muted">–</span>';
const press = (host, ruling, label, on = true) => `<button type="button" data-board="${esc(host)}" data-ruling="${ruling}" data-on="${on ? 1 : 0}">${label}</button>`;
/** Refused by anyone = the site's no: building a reader would not help. */
export const refusesUs = ask => Boolean(ask.whys.refuses);

const STYLE = `.ab-scroll{overflow-x:auto}#added-boards h3{margin:16px 0 6px}#added-boards button{font:inherit;font-size:13px;padding:4px 10px;border-radius:8px;border:1px solid #3a424b;background:transparent;color:inherit;cursor:pointer;margin:0 6px 4px 0;white-space:nowrap}
#added-boards button:hover{background:#ffffff14}#added-boards button:disabled{opacity:.5}#added-boards td:first-child{min-width:150px}.ab-said{min-height:1.2em;color:#8d949c}#added-boards td:nth-child(2){white-space:nowrap}#added-boards td .chip+br+button{margin-top:6px}
@media(max-width:700px){#added-boards tr:has(th){display:none}#added-boards tr{display:block;padding:10px 0;border-bottom:1px solid #2a3036}#added-boards td{display:block;border:0;padding:2px 0;overflow-wrap:normal;white-space:normal!important}#added-boards td[data-l]::before{content:attr(data-l) ': ';color:#8d949c}}`;
const SCRIPT = `document.getElementById('added-boards').addEventListener('click', async event => {
  const button = event.target.closest('button[data-board]'), said = document.querySelector('.ab-said');
  if (!button) return;
  button.disabled = true;
  const response = await fetch('/admin/job-search/scouting/boards', {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({host: button.dataset.board, ruling: button.dataset.ruling, on: button.dataset.on === '1'})}).catch(() => null);
  if (response?.ok) return location.reload();
  button.disabled = false; said.textContent = 'Not saved. Try again.';
});`;

function askRow(ask) {
  const refused = refusesUs(ask), whys = Object.entries(ask.whys).sort((a, b) => b[1] - a[1]).map(([why, n]) => `${chip(esc(WHYS[why] || why), why === 'refuses' ? 'bad' : 'warn')}${Object.keys(ask.whys).length > 1 ? ` ${n}` : ''}`).join(' ');
  const needs = refused ? 'A public feed, or their yes' : 'A fix in our reader';
  const state = ask.supported ? `${chip('supported', 'good')} <small class="muted">${ask.told} of ${ask.asked} told</small><br>${press(ask.host, 'supported', 'Undo', false)}`
    : ask.declined ? `${chip('can\'t be done', 'off')} <small class="muted">${ask.told} of ${ask.asked} told</small><br>${press(ask.host, 'declined', 'Undo', false)}`
    : press(ask.host, 'supported', 'It works now') + press(ask.host, 'declined', 'Can\'t be done');
  return `<tr><td><b>${esc(ask.host)}</b></td><td data-l="Asked by">${people(ask.asked)}</td><td data-l="Where they search">${places(ask.countries)}</td><td data-l="Why it failed">${whys}</td><td data-l="What it needs">${needs}</td><td data-l="Last asked">${esc(ask.last)}</td><td>${state}</td></tr>`;
}
function addedRow(board) {
  const state = board.shared === 'installs' ? chip('everyone gets it', 'good') : board.shared === 'owner' ? `${chip('everyone gets it', 'good')}<br>${press(board.host, 'shared', 'Stop sharing', false)}` : press(board.host, 'shared', 'Share with everyone');
  return `<tr><td><b>${esc(board.host)}</b></td><td data-l="Added by">${people(board.installs)}</td><td data-l="Where they search">${places(board.countries)}</td><td>${state}</td></tr>`;
}

/** The section's HTML; data = shared/added-boards.js gatherAdded. */
export function addedSection({asks = [], added = []} = {}) {
  const open = asks.filter(ask => !ask.supported && !ask.declined), refusing = open.filter(refusesUs).length;
  const lead = open.length ? `${open.length} board${open.length === 1 ? '' : 's'} asked for: ${open.length - refusing} our reader failed on, ${refusing} refuse${refusing === 1 ? 's' : ''} us.` : 'Nobody is waiting for a board.';
  return `<style>${CHIP_STYLE}${STYLE}</style><section class="card" id="added-boards"><h2>🙋 Boards people asked for or added</h2><small class="muted">Site names only: the address a person pasted never comes to this list.</small>
<p>${lead}</p><h3>Asked for</h3><div class="ab-scroll"><table><tr><th>Board</th><th>Asked by</th><th>Where they search</th><th>Why it failed</th><th>What it needs</th><th>Last asked</th><th></th></tr>
${asks.map(askRow).join('') || '<tr><td colspan="7" class="muted">No board asked for yet.</td></tr>'}</table></div>
<small class="muted">Both buttons tell everyone who asked, once, in the app. After "It works now" their app starts reading the board.</small>
<h3>Added by people</h3><div class="ab-scroll"><table><tr><th>Board</th><th>Added by</th><th>Where they search</th><th>Who gets it</th></tr>
${added.map(addedRow).join('') || '<tr><td colspan="4" class="muted">No board added yet.</td></tr>'}</table></div>
<small class="muted">A board reaches everyone once ${SHARED_AT} people added it, or when you share it.</small><p class="ab-said" role="status"></p></section><script>${SCRIPT}</script>`;
}

/** POST /admin/job-search/scouting/boards {host, ruling, on}: the owner only (everyone else gets a 404). JSON only, so a form on another site cannot send it. */
export async function boardsAct(request, env, now = new Date()) {
  if (request.method !== 'POST' || !env.STATS || !await isOwner(request, env)) return new Response('Not found', {status: 404});
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return Response.json({ok: false, error: 'Send JSON.'}, {status: 415});
  const answer = await rule(env.STATS, await request.json().catch(() => null), now);
  return Response.json(answer, {status: answer.ok ? 200 : 400, headers: {'Cache-Control': 'no-store'}});
}
