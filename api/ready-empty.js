// A fill on our servers that ended with nothing filled is told to the owner, once a night: the card shows it only to someone who looks.
// Why (23 Dec 2026): two nightly fills ended with 0 fields and were found by accident. Words and counts only: no employer, no address, no answer. Never changes the result it reports. Guard: test/unit/api/ready/ready-owner-open.test.js.
import {notify} from '../shared/notify.js';

export async function tellEmptyFill(env, row, state, given, tell = notify) {
  try {
    if (given.wall === 'site_silent') return;   // never opened, our site was the cause: its own count (shared/cloud-health.js)
    const empty = await env.STATS.prepare("SELECT COUNT(*) AS n FROM ready_jobs WHERE batch = ? AND state IN ('failed', 'no-form') AND COALESCE(filled, 0) = 0 AND COALESCE(wall, '') != 'site_silent'").bind(row.id).first();
    if (empty?.n !== 1) return;
    const why = String(given.wall || '').replace(/[^\w -]/g, '').slice(0, 40), secs = Math.round((Number(given.ms) || 0) / 1000);
    await tell(env, {event: 'ready-fill-empty', text: `☁️ A form on our servers was filled with nothing (${state}${why ? `, ${why}` : ''}, ${secs} s). Install ${row.install.slice(0, 8)}, night ${row.night}.`});
  } catch { /* an alert never refuses a result */ }
}
