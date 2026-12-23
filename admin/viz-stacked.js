// The "parts of each period" forms of the admin chart module (admin/viz.js): stacked columns with "n of m" under each, and a line of shares that shows both counts. Pure. Guard: test/unit/admin/reliability-card.test.js.
import {esc, tipOf} from './viz-core.js';

const W = 1120, L = 200, R = 0, TOP = 20, FEW = 10;   // L: the width of a table's first column, so a table under a chart lines up (admin/reliability-card.js)
// under FEW is drawn faint: too few to read anything from
const slotOf = items => (W - L - R) / items.length;
const dates = (items, slot, y) => items.map((item, i) => `<text x="${(L + slot * i + slot / 2).toFixed(1)}" y="${y}" text-anchor="middle" class="vz-axis">${esc(item.label)}</text>`).join('');
// Why direction:rtl: on a narrow screen the chart scrolls, and it must open on the newest period, not the oldest.
const svg = (height, aria, body) => `<div style="overflow-x:auto;direction:rtl"><svg class="vz-cols" style="min-width:640px;direction:ltr" viewBox="0 0 ${W} ${height}" role="img" aria-label="${esc(aria)}">${body}</svg></div>`;

/**
 * items: [{label, mark?, parts: [n…], tip}]; `parts`: [[tone, words]] in the same order; the first part is the one "n of m" counts. `mark`: words over a dashed line at the column's left (a release).
 * `rows`: [[name, [html per item] | string]] under the columns, in the same table, so a period stands in the same place above and below on any screen; a string spans all columns.
 * A column is its own 100%: the counts are inside the segments, the share is read on the axis.
 */
export function stackedColumns(items, parts, {aria = '', rows = []} = {}) {
  if (!items.length) return '';
  const column = item => {
    const all = item.parts.reduce((a, b) => a + b, 0);
    const bars = item.parts.map((n, k) => (n ? `<i class="vz-st-${parts[k][0]}" style="height:${((100 * n) / all).toFixed(2)}%;background:var(--${parts[k][0]})">${n / all > 0.07 ? n : ''}</i>` : '')).join('');
    return `<td><span class="vz-st-mark">${item.mark ? esc(item.mark) : ''}</span><div class="vz-st-plot${item.mark ? ' marked' : ''}"><div class="vz-st-bar"${all ? tipOf(item.tip) : ''}${all && all < FEW ? ' style="opacity:.4"' : ''}>${bars}</div></div>`
      + `<span class="vz-st-label">${esc(item.label)}</span><b>${all ? `${item.parts[0]} of ${all}` : 'none'}</b></td>`;
  };
  const axis = `<th class="vz-st-axis"><span class="vz-st-mark"></span><div class="vz-st-plot">${[100, 75, 50, 25, 0].map(at => `<span style="bottom:${at}%">${at}%</span>`).join('')}</div></th>`;
  const under = rows.map(([name, cells]) => `<tr><th>${esc(name)}</th>${Array.isArray(cells) ? cells.map(cell => `<td>${cell}</td>`).join('') : `<td class="vz-st-all" colspan="${items.length}">${esc(cells)}</td>`}</tr>`).join('');
  // Why direction:rtl: on a narrow screen the table scrolls, and it must open on the newest period, not the oldest.
  return `<div class="vz-legend">${parts.map(([tone, words]) => `<span><i style="background:var(--${tone})"></i>${esc(words)}</span>`).join('')}${items.some(item => item.mark) ? '<span><i style="background:var(--s6)"></i>release (newest of the week)</span>' : ''}</div>`
    + `<div style="overflow-x:auto;direction:rtl"><table class="vz-st" aria-label="${esc(aria)}" style="--vz-st-n:${items.length}"><tr class="vz-st-chart">${axis}${items.map(column).join('')}</tr>${under}</table></div>`;
}

/** The styles of stackedColumns, beside VIZ_STYLE. */
export const STACKED_STYLE = `/* two classes: the admin gives any wide table 600 px on a phone, which hid the older weeks */.vz table.vz-st{min-width:calc(var(--vz-st-first) + var(--vz-st-n) * 72px)}.vz-st{direction:ltr;table-layout:fixed;border-collapse:collapse;width:100%;--vz-st-first:200px;font-size:12px}
.vz-st tr>:first-child{width:var(--vz-st-first);position:sticky;left:0;background:var(--vz-card);text-align:left;font-weight:400;z-index:1}
.vz-st th,.vz-st td{text-align:center;padding:2px 4px 2px 0;height:30px}.vz-st tr+tr>*{border-top:1px solid var(--vz-line)}.vz-st td.vz-st-all{color:var(--vz-muted);text-align:right;padding-right:16px}
.vz-st .vz-st-chart>*{vertical-align:top;padding:0}.vz-st-mark{display:block;height:16px;color:var(--s6);font-size:11px;text-align:left;padding-left:4px}
.vz-st-plot{position:relative;height:200px;background:repeating-linear-gradient(to top,var(--vz-line) 0 1px,transparent 1px 50px);border-top:1px solid var(--vz-line)}
.vz-st-plot.marked:before{content:'';position:absolute;left:0;top:-16px;bottom:0;border-left:1px dashed var(--s6);opacity:.6}
.vz-st-axis .vz-st-plot{background:none;border:0}.vz-st-axis .vz-st-plot span{position:absolute;right:8px;transform:translateY(50%);color:var(--vz-muted);font-size:10.5px}
.vz-st-bar{position:absolute;bottom:0;left:50%;transform:translateX(-50%);width:min(52px,70%);height:100%;display:flex;flex-direction:column-reverse;gap:1.5px}
.vz-st-bar i{display:flex;align-items:center;justify-content:center;min-height:1px;border-radius:2px;color:#fff;font-style:normal;font-weight:700}.vz-st-bar i.vz-st-off{opacity:.55}
.vz-st-label{display:block;color:var(--vz-muted);font-size:11px;margin-top:6px}.vz-st .vz-st-chart+tr>th{font-weight:700;color:var(--vz-text)}.vz-st-chart b{display:block;margin-bottom:6px}
@media(max-width:700px){.vz-st{--vz-st-first:112px}}`;

/** items: [{label, part, whole, note, few, tip}]; a dot at part/whole with "part of whole" and `note` under the date; null part = a gap ('none'). `few` draws it faint. */
export function ratioLine(items, {aria = ''} = {}) {
  if (!items.length) return '';
  const H = 110, slot = slotOf(items);
  let before = null, lines = '';
  const dots = items.map((item, i) => {
    const x = L + slot * i + slot / 2;
    if (!item.whole) { before = null; return `<text x="${x.toFixed(1)}" y="${TOP + H - 8}" text-anchor="middle" class="vz-axis">none</text>`; }
    const y = TOP + H - (H * item.part) / item.whole;
    if (before) lines += `<line x1="${before.x.toFixed(1)}" y1="${before.y.toFixed(1)}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="var(--s1)" stroke-width="2" opacity="${item.few || before.few ? 0.35 : 1}"/>`;
    before = {x, y, few: item.few};
    return `<g${tipOf(item.tip)} opacity="${item.few ? 0.45 : 1}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.5" fill="var(--s1)"/><text x="${x.toFixed(1)}" y="${TOP + H + 32}" text-anchor="middle" style="fill:var(--vz-text);font-size:11px;font-weight:700">${item.part} of ${item.whole}</text><text x="${x.toFixed(1)}" y="${TOP + H + 47}" text-anchor="middle" class="vz-axis">${esc(item.note)}</text></g>`;
  }).join('');
  return svg(TOP + H + 52, aria, `<line x1="${L}" x2="${W - R}" y1="${TOP}" y2="${TOP}" class="vz-grid"/><line x1="${L}" x2="${W - R}" y1="${TOP + H}" y2="${TOP + H}" class="vz-grid"/><text x="${L - 6}" y="${TOP + 4}" text-anchor="end" class="vz-axis">all</text><text x="${L - 6}" y="${TOP + H + 4}" text-anchor="end" class="vz-axis">0</text>${lines}${dots}` + dates(items, slot, TOP + H + 16));
}
