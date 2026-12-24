// The graph at the top of the Applications card on /admin/growth/app (how many applications had no problem of ours, per week or per app version, and our problems by kind) and the "Fields filled" card under it.
// Why (owner, 22 Dec 2026, through coordinator 27: the approved drawing, "bars clean / needed the person / our problem / grey not known with counts"; "always show n of m, never a bare percent"). Numbers: shared/reliability.js. Guard: test/unit/admin/reliability-card.test.js.
import {FIELDS_FROM, releasesByWeek, reliabilityOf, weeksFrom} from '../shared/reliability.js';
import {STACKED_STYLE, ratioLine, stackedColumns} from './viz.js';
import {esc} from '../shared/html.js';

const PARTS = [['good', 'Clean, at most: nothing of ours known to be wrong'], ['warn', 'Needed the person (legal box, sign-in, a fact only they know)'], ['bad', 'Our problem'], ['off', 'Not known yet']];
// The kinds of our problems the graph's own events tell apart; the others are counted per job in the block under it (problemsBlock).
const KINDS = [['Session lost or restarted', 'session'], ['Error (draft not read, no form…)', 'error']];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = week => `${Number(week.slice(8))} ${MONTHS[Number(week.slice(5, 7)) - 1]}`;
const installs = n => `${n} install${n === 1 ? '' : 's'}`;

export const RELIABILITY_STYLE = `${STACKED_STYLE}.rl-own{display:inline-flex;align-items:center;gap:8px;font-size:12.5px;text-decoration:none;color:inherit;margin:0 0 8px}.rl-own i{width:30px;height:17px;border-radius:99px;background:var(--line);position:relative}.rl-own i:after{content:'';position:absolute;top:2px;left:2px;width:13px;height:13px;border-radius:99px;background:var(--muted)}.rl-own.on i{background:var(--amber)}.rl-own.on i:after{left:15px;background:#000}.rl-bad{margin-top:14px}.rl-bad h3{font-size:13.5px;margin:0 0 6px}.rl-bad td+td{text-align:right;white-space:nowrap}.rl>input{position:absolute;opacity:0;pointer-events:none}.rl-head{display:flex;justify-content:space-between;align-items:center;gap:8px 16px;flex-wrap:wrap}.rl .vz-legend{margin:0 0 10px}.rl-head h2{margin:0}
.rl-tabs{display:inline-flex;gap:2px;border:1px solid var(--vz-line);border-radius:8px;padding:2px;font-size:12.5px}.rl-tabs label{padding:6px 12px;border-radius:6px;cursor:pointer}.rl-view{display:none}
#rl-week:checked~.rl-head label[for=rl-week],#rl-version:checked~.rl-head label[for=rl-version]{background:var(--vz-line);font-weight:700}#rl-week:focus-visible~.rl-head label[for=rl-week],#rl-version:focus-visible~.rl-head label[for=rl-version]{outline:2px solid var(--vz-link)}
#rl-week:checked~.rl-weeks,#rl-version:checked~.rl-versions{display:block}.rl .pip{display:inline-block;width:10px;background:var(--bad);border-radius:2px;margin-right:4px;vertical-align:middle}.rl .none{color:var(--vz-muted)}`;

const TITLE = '<h2>📮 Applications that went through with no problem of ours</h2>';

function view(list, label, mark) {
  const items = list.map(each => ({label: label(each.key), mark: mark(each.key), parts: [each.clean, each.person, each.ours, each.unknown],
    tip: `${label(each.key)} · clean ${each.clean} · needed the person ${each.person} · our problem ${each.ours} · not known ${each.unknown}`}));
  const cell = n => (n ? `<span class="pip" style="height:${4 + Math.min(n, 8) * 2.5}px"></span><b>${n}</b>` : '<span class="none">0</span>');
  const rows = [['Our problems by kind', list.map(() => '')], ...KINDS.map(([words, key]) => [words, list.map(each => cell(each[key]))])];
  return stackedColumns(items, PARTS, {aria: 'Applications by how they ended, and our problems by kind', rows});
}

/** The card's title and graph. `data`: shared/reliability.js reliabilityData. Without an answer it says why, never zeros. */
export function reliabilityBlock(data, now = new Date()) {
  const answers = data?.answers;
  if (!answers?.rows) return `${TITLE}<p class="muted">${answers?.noKey ? 'PostHog is not connected.' : 'PostHog did not answer yet.'}</p>`;
  const {weeks, versions, installs: from, open} = reliabilityOf(answers.rows, now);
  if (!weeks.length) return `${TITLE}<p class="muted">No application has come to an end yet.</p>`;
  const releases = releasesByWeek(data.releases || []);
  return `<div class="vz rl"><input type="radio" name="rl" id="rl-week" checked><input type="radio" name="rl" id="rl-version"><div class="rl-head">${TITLE}<div class="rl-tabs"><label for="rl-week">Per week</label><label for="rl-version">Per app version</label></div></div>
<p class="muted" style="margin:4px 0 10px;font-size:12.5px">From ${installs(from)}, since ${esc(short(weeks[0].key))}. Clean = reached Ready to send or Sent. A column with under 10 is faint.${open ? ` ${open} still open, not counted.` : ''}</p>
<div class="rl-view rl-weeks">${view(weeks, short, week => releases[week] || '')}</div><div class="rl-view rl-versions">${view(versions, version => version, () => '')}</div></div>`;
}

/** The switch above the graph: our own computers are counted only while it is on. `days`: the page's range, kept. */
export const ownSwitch = (own, days = 7) => `<a class="rl-own${own ? ' on' : ''}" role="switch" aria-checked="${own}" href="?days=${Number(days)}${own ? '' : '&own=1'}#applications"><i></i>${own ? 'Our own computers are counted' : 'Show our own computers'}</a>`;

/** The block under the graph: what went wrong on our side. `data`: shared/reliability-problems.js problemsData. */
export function problemsBlock(data) {
  const [first, ...rest] = data?.rows || [];
  const title = '<h3>What went wrong on our side · last 30 days</h3>';
  if (!first?.whole && !rest.some(row => row.whole)) return `<div class="rl-bad">${title}<p class="muted">${data ? 'No report from a real user yet.' : 'The reports could not be read.'}</p></div>`;
  return `<div class="rl-bad">${first.whole ? `<h3>${esc(first.label)}: ${first.part} of ${first.whole}</h3>` : ''}${title}<table>${rest.map(row => `<tr><td>${esc(row.label)}</td><td>${row.part} of ${row.whole}</td></tr>`).join('')}</table>
<small class="muted">Counted once per job, from app 0.9.107 on. An answer edited by hand in Standard mode is not counted.</small></div>`;
}

/** The older line, on its own card. `rows`: fieldWeeks' answer; null when the database did not answer. */
export function fieldsCard(rows, now = new Date()) {
  const by = new Map((rows || []).map(row => [row.week, row]));
  const items = rows?.length ? weeksFrom(FIELDS_FROM, now).map(week => {
    const {filled = 0, required = 0, forms = 0} = by.get(week) || {};
    return {label: short(week), part: filled, whole: required, note: `${forms} form${forms === 1 ? '' : 's'}`, few: forms < 10, tip: `${short(week)} · ${filled} of ${required} required fields filled · ${forms} forms`};
  }) : [];
  return `<section class="card" id="fields-filled" style="margin-bottom:12px"><h2>Fields filled (older data, not the same as clean)</h2><small class="muted">Required fields our fill filled, real users only, from fill records since 5 Oct. A week with under 10 forms is faint.</small>
${items.length ? `<div class="vz">${ratioLine(items, {aria: 'Required fields filled per week'})}</div>` : `<p class="muted">${rows ? 'No fill records yet.' : 'The fill records could not be read.'}</p>`}</section>`;
}
