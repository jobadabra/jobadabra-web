// The stored summary of a stable release: one copy, read by the mail, the list feed and the version page.
/** -> the summary object, or null when there is none or it cannot be read (the page then draws as before); never throws. */
export async function readSummary(env, version) {
  try {
    const row = await env.STATS.prepare('SELECT body FROM release_summary WHERE version = ?').bind(version).first();
    return row ? JSON.parse(row.body) : null;
  } catch { return null; }
}

/** Who made the stored summary: 'ai', 'code', or null for none (also when it cannot be read). */
export async function summaryBy(env, version) {
  try {
    const row = await env.STATS.prepare('SELECT by_ai FROM release_summary WHERE version = ?').bind(version).first();
    return row ? (row.by_ai ? 'ai' : 'code') : null;
  } catch { return null; }
}

/** Every stored summary by version, in one query for the list feed; empty when they cannot be read. */
export async function readSummaries(env) {
  try {
    const {results = []} = await env.STATS.prepare('SELECT version, body FROM release_summary').all();
    return new Map(results.map(row => [row.version, JSON.parse(row.body)]));
  } catch { return new Map(); }
}

/** Stores a checked summary. The AI's replaces one made by code, never the other way, and an AI one is never replaced. -> whether it was written. */
export async function storeSummary(env, version, summary, byAi, now = new Date()) {
  const {meta} = await env.STATS.prepare('INSERT INTO release_summary (version, body, by_ai, at) VALUES (?, ?, ?, ?) ON CONFLICT(version) DO UPDATE SET body = excluded.body, by_ai = excluded.by_ai, at = excluded.at WHERE release_summary.by_ai = 0 AND excluded.by_ai = 1')
    .bind(version, JSON.stringify(summary), byAi ? 1 : 0, now.toISOString()).run();
  return meta.changes > 0;
}
