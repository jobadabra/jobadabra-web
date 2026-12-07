// Why (8 Dec 2026, owner [nc]): the upload and CI tell the same source loss seconds apart under different event IDs. The first delivered card owns that source for the UTC night.
import {plural} from './tg-card.js';

const EVENTS = ['search-source-zero', 'search-night'];
const sourceOf = (event, line) => (event === 'search-source-zero'
  ? /^🔻 (.+?): 0 right jobs /.exec(line)
  : /^(?:📉 (.+?): no right job now|🚫 (.+?): read no job)(?=:|$)/.exec(line))?.slice(1).find(Boolean);
const dayOf = (state, at) => /^(\d{4}-\d\d-\d\d) |:(\d{4}-\d\d-\d\d)$/.exec(state || '')?.slice(1).find(Boolean) || at.slice(0, 10);

// Only the two builders' HTML cards are edited. Unknown wording passes through: lack of proof must never silence a cause.
function partsOf(event, text) {
  const parts = String(text || '').split('\n\n');
  if (!(event === 'search-source-zero' ? /^🟠 <b>Night search: .+ brought no right job<\/b>$/ : /^🔴 <b>Find jobs · .+<\/b>$/).test(parts[0])) return null;
  const at = parts.findIndex(part => event === 'search-source-zero' ? part.startsWith('🔻 ') : part.startsWith('Why\n'));
  if (at < 0) return null;
  const rows = parts[at].split('\n').filter(line => line !== 'Why');
  const title = /^🔴 <b>Find jobs · (.+)<\/b>$/.exec(parts[0])?.[1];
  const source = event === 'search-night' && title ? sourceOf(event, `📉 ${title}`) || sourceOf(event, `🚫 ${title}`) : null;
  return {parts, at, rows, source};
}

function withoutTold(card, event, told, original) {
  const kept = card.rows.filter(line => !told.has(sourceOf(event, line)));
  const removed = card.rows.length - kept.length;
  // Why (8 Dec 2026, [nc]): a singular red headline can name a source whose detail row is hidden behind +N more.
  const headOnly = told.has(card.source) && !card.rows.some(line => sourceOf(event, line) === card.source);
  if (!removed && !headOnly) return original;
  if (!kept.length) return null;
  const {parts, at} = card;
  if (event === 'search-source-zero') {
    const more = kept.some(line => /^… \+\d+ more$/.test(line));
    // A hidden source's identity is unavailable; preserve its count and never infer that it was delivered.
    const total = kept.length - Number(more) + Number(/… \+(\d+) more/.exec(kept.join('\n'))?.[1] || 0);
    const label = !more && total === 1 && sourceOf(event, kept[0]) || plural(total, 'source');
    parts[0] = `🟠 <b>Night search: ${label} brought no right job</b>`;
    parts[at] = kept.join('\n');
  } else {
    const red = Number(/Find jobs · (\d+) causes red/.exec(parts[0])?.[1] || 1) - removed - Number(headOnly);
    parts[0] = red > 0 ? `🔴 <b>Find jobs · ${red} cause${red === 1 ? '' : 's'} red</b>` : '⚪ <b>Find jobs · Night update</b>';
    parts[at] = `Why\n${kept.join('\n')}`;
  }
  return parts.join('\n\n');
}

/** HTML text with already-delivered source losses removed, or null when all news was told; other events pass through. History failures throw so notify's fail-open contract applies. */
export async function untoldSearchText(env, payload, channel, now) {
  if (!EVENTS.includes(payload.event) || !payload.html) return payload.text;
  const card = partsOf(payload.event, payload.text);
  if (!card || (!card.source && !card.rows.some(line => sourceOf(payload.event, line)))) return payload.text;
  const day = dayOf(payload.state, now.toISOString()), until = new Date(Date.parse(day) + 86400000).toISOString();
  let history;
  try {
    history = (await env.STATS.prepare('SELECT event, at, state, text FROM notify_log WHERE event IN (?, ?) AND sent = 1 AND channel = ? AND at >= ? AND at < ?')
      .bind(...EVENTS, channel, `${day}T00:00:00.000Z`, until).all()).results || [];
  } catch (error) { throw new Error(`night-search history: ${error.message}`); }
  const told = new Set(history.filter(row => dayOf(row.state, row.at) === day).flatMap(row => [partsOf(row.event, row.text)?.source, ...String(row.text || '').split('\n').map(line => sourceOf(row.event, line))].filter(Boolean)));
  return withoutTold(card, payload.event, told, payload.text);
}
