// "What we learned" on /admin/growth/app: how many questions about the person their Profile answers by itself, by application number and per installation, and what one installation's profile holds.
// Why (owner, 23 Dec 2026, through coordinator 27: "how big the what we learned is growing. How efficient it is. How many of the form questions can it answer"; the drawing approved the same day).
// Data: `data.learned` (shared/learned.js), counts only. A number not known is null and shows "–", never 0; "n of m", never a bare percent. Guard: test/unit/admin/learned-card.test.js.
import {ratioLine, stackedColumns} from './viz.js';
import {esc} from '../shared/html.js';

/** The card's styles; the charts' own come with RELIABILITY_STYLE and VIZ_STYLE. */
export const LEARNED_STYLE = `.ln-say{font-size:17px;font-weight:700;margin:6px 0 2px}.ln-scroll{overflow-x:auto}.ln-t{min-width:720px}.ln-r{display:grid;grid-template-columns:1fr 1.7fr .9fr .7fr 1.6fr .8fr .9fr;gap:12px;align-items:center;padding:9px 6px;font-size:13px}
.ln-h{color:var(--vz-muted);font-size:12px;border-bottom:1px solid var(--vz-line)}.ln-t details{border-bottom:1px solid var(--vz-line)}.ln-t summary{cursor:pointer;list-style:none}.ln-t summary::-webkit-details-marker{display:none}
.ln-t summary:hover{background:var(--vz-line)}.ln-id:before{content:'▸ ';color:var(--vz-muted)}details[open] .ln-id:before{content:'▾ '}.ln-r small{color:var(--vz-muted);display:block}
.ln-bar{display:block;height:6px;border-radius:3px;background:var(--vz-line);margin-top:4px;overflow:hidden}.ln-bar i{display:block;height:100%;background:var(--good)}.ln-early{color:var(--vz-muted)}
@media(max-width:700px){.ln-t{min-width:0}.ln-r{grid-template-columns:1fr 1.5fr .6fr}.ln-r>:nth-child(n+4),.ln-h>:nth-child(3){display:none}.ln-r>:nth-child(3){display:block}}
.ln-hold{display:flex;align-items:flex-end;gap:10px;height:150px;margin-left:200px}.ln-hold>span{flex:1;text-align:center;font-size:11px;color:var(--vz-muted)}.ln-hold i{display:block;width:min(52px,70%);margin:4px auto 6px;border-radius:2px;background:var(--s1)}.ln-hold b{color:var(--vz-text);font-size:13px}@media(max-width:700px){.ln-hold{margin-left:0;gap:4px}}
.ln-in{padding:6px 6px 16px}.ln-in h3{font-size:13px;margin:14px 0 4px}.ln-w{display:flex;gap:6px 28px;flex-wrap:wrap;font-size:13px}.ln-now{font-size:12.5px;margin:6px 0 0}.ln-foot{margin:10px 0 0;font-size:12.5px}.ln-w b{font-size:18px;margin-right:6px}`;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = day => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
const known = n => (n === null || n === undefined ? '–' : n);
const nth = n => (n === 1 ? '1st' : `${n}th`);
const TITLE = '<h2>🧠 What we learned: how much a profile answers by itself</h2>';
const card = inner => `<section class="card" id="learned" style="margin-bottom:12px">${TITLE}${inner}</section>`;
const FOOT = `Strength = questions about the person answered from the profile, of all such questions. Left out: consents, private questions (work permit, health, background) and texts for one job. Counts only: this page never holds a question or an answer.`;

function ago(day, now) {
  if (!day) return '–';
  const days = Math.round((Date.parse(now.toISOString().slice(0, 10)) - Date.parse(day)) / 86400000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
}

function spark(points) {
  const shares = (points || []).filter(each => each.whole).map(each => each.part / each.whole), w = 84, h = 24;
  if (shares.length < 2) return '–';
  const at = shares.map((share, i) => `${((i * w) / (shares.length - 1)).toFixed(1)},${(h - h * share).toFixed(1)}`).join(' ');
  return `<svg width="${w}" height="${h + 4}" viewBox="0 -2 ${w} ${h + 4}" role="img" aria-label="trend"><polyline points="${at}" fill="none" stroke="var(--s1)" stroke-width="2"/></svg>`;
}

function heldBars(periods) {
  const most = Math.max(1, ...periods.map(each => each.held || 0));
  return `<div class="ln-hold">${periods.map(each => `<span><b>${known(each.held)}</b><i style="height:${Math.round((100 * (each.held || 0)) / most)}px"></i>${esc(short(each.from))}</span>`).join('')}</div>`;
}

function inside(one) {
  const periods = one.periods || [], held = one.held, growth = one.growth || {}, waste = one.waste || {};
  const asked = periods.map(each => ({label: short(each.from), parts: [each.part || 0, (each.whole || 0) - (each.part || 0)], tip: `${short(each.from)} · ${each.part} of ${each.whole} answered from the profile`}));
  const now = held ? `Now: ${known(held.confirmed)} confirmed · ${known(held.fresh)} new · ${known(held.guess)} guess${held.guess === 1 ? '' : 'es'} · ${known(held.contradiction)} contradiction${held.contradiction === 1 ? '' : 's'}. ` : '';
  return `<div class="ln-in"><h3>Questions about the person, every two weeks</h3>${periods.length ? stackedColumns(asked, [['good', 'Answered from the profile'], ['warn', 'Asked the person']], {aria: 'Answered from the profile or asked'}) : '<p class="ln-early">No data yet.</p>'}
<h3>Records the profile holds</h3>${periods.some(each => each.held !== null && each.held !== undefined) ? heldBars(periods) : ''}
<p class="ln-early ln-now">${now}Last two weeks: ${known(growth.gained)} new topics, ${known(growth.widened)} widened, ${known(growth.matched)} heard again.</p>
<h3>Waste in the last two weeks: questions that should not have been needed</h3><div class="ln-w"><span><b>${known(waste.again)}</b>asked again after an answer</span><span><b>${known(waste.had)}</b>asked although a saved text had it</span><span><b>${known(waste.corrected)}</b>answers the person corrected</span></div></div>`;
}

function row(one, open, now) {
  const {strength, held} = one, total = held && Object.values(held).every(n => n !== null) ? Object.values(held).reduce((a, b) => a + b, 0) : null;
  const strong = strength?.whole
    ? `<span><b>${strength.part} of ${strength.whole}</b><span class="ln-bar"><i style="width:${((100 * strength.part) / strength.whole).toFixed(1)}%"></i></span></span><span>${spark(one.trend)}</span>`
    : `<span class="ln-early">${one.forms < 5 ? 'too early<small>under 5 forms</small>' : '–'}</span><span class="ln-early">–</span>`;
  return `<details${open ? ' open' : ''}><summary class="ln-r"><b class="ln-id">${esc(one.label)}</b>${strong}<span>${known(one.forms)}</span><span>${known(total)}${held ? `<small>${known(held.confirmed)} confirmed · ${known(one.open)} open</small>` : ''}</span><span>${known(one.waste?.again)}</span><span>${esc(ago(one.active, now))}</span></summary>${inside(one)}</details>`;
}

// The one sentence: the first application against the furthest one any install has reached.
function sentence(curve) {
  const reached = curve.filter(each => each.whole), [first] = reached, last = reached.at(-1);
  if (!first) return '';
  const start = `At the ${nth(first.at)} application ${first.part} of ${first.whole} questions about the person need no asking`;
  return `<p class="ln-say">${start}${last === first ? '' : `; at the ${nth(last.at)}, ${last.part} of ${last.whole}`}.</p>`;
}

/** The whole card. `learned`: {curve, curveLeftOut, installs} from shared/learned.js; undefined or with no install = "No data yet", null = the database did not answer. */
export function learnedCard(learned, now = new Date()) {
  if (learned === null) return card('<p class="muted">The counts could not be read.</p>');
  const {curve = [], installs = [], curveLeftOut = 0} = learned || {};
  if (!installs.length) return card(`<p class="muted">No data yet. ${FOOT}</p>`);
  const points = curve.map(({at, part, whole, installs: from}) => ({label: at === 1 ? '1st application' : nth(at), part, whole, note: `${from} install${from === 1 ? '' : 's'}`, few: false, tip: `${nth(at)} application · ${part} of ${whole}`}));
  const heads = ['Installation', 'Strength, last 10 forms', 'Trend', 'Forms filled', 'Records held', 'Asked again', 'Last active'];
  const left = curveLeftOut ? `<p class="muted ln-now">${curveLeftOut} installation${curveLeftOut === 1 ? ' is' : 's are'} left out of this line: we do not hold ${curveLeftOut === 1 ? 'its' : 'their'} first forms.</p>` : '';
  return card(`${sentence(curve)}
${points.some(each => each.whole) ? `<div class="vz">${ratioLine(points, {aria: 'Share of questions answered from the profile, by application number'})}</div>` : ''}${left}
<div class="vz ln-scroll"><div class="ln-t"><div class="ln-r ln-h">${heads.map(each => `<span>${each}</span>`).join('')}</div>${installs.map(one => row(one, installs.length === 1, now)).join('')}</div></div>
<p class="muted ln-foot">${FOOT}</p>`);
}
