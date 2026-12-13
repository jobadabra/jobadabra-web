// Which AI an install runs on, read from its latest daily health report (the app's telemetry 'health' event carries aiEngine since 9 Oct 2026):
// the engine (api: Anthropic key, cli: Claude Code, openai: OpenAI key, codex: Codex) for the installs count, and its family (claude | openai)
// for every other metric (owner, 9 Oct 2026: a family's CLI and API run the same models, so metrics split by family; installs by engine to see
// plan vs API). An install with no health report, or none naming an engine: 'unknown'. Nothing new is sent by the app. Guarded by
// 'inhouse_trial' (our own relay on the trial) and 'inhouse_pro' (our relay after the Pro plan is bought; named for the AI, not the plan: a Pro user on their own key stays api) are their own engines since 25 Oct 2026 (owner: see them apart from real API keys); an app older than that still reports it as 'api'.
// Its family stays 'claude' as before. test/unit/shared/engines.test.js.
export const ENGINES = {inhouse_trial: 'Free · in-house AI', inhouse_pro: 'Pro · in-house AI', api: 'Anthropic API key', cli: 'Claude Code (Claude plan)', openai: 'OpenAI API key', codex: 'Codex (ChatGPT plan)'};
// The engines the app gets next (Gemini, Antigravity, OpenRouter; owner, 14 Dec 2026): named in the installs count once an install reports one. Their family stays
// 'unknown' until enough installs use them for a family row of their own: the admin pages draw Claude, OpenAI and Unknown, so a new family name would fall out of their totals.
export const NEWER_ENGINES = {gemini: 'Gemini API key', antigravity: 'Antigravity (Google AI plan)', openrouter: 'OpenRouter API key'};
export const FAMILIES = {claude: 'Claude', openai: 'OpenAI'};
export const familyOf = engine => (engine === 'openai' || engine === 'codex' ? 'openai' : engine === 'api' || engine === 'cli' || engine === 'inhouse_trial' || engine === 'inhouse_pro' ? 'claude' : 'unknown');
// The SQL of each install's latest engine, as a CTE body (install, engine). One grouped pass over the health rows (SQLite takes the bare `data` from the row that
// holds MAX(at)), served by the partial index telemetry_health_latest (migration 0065). 14 Oct 2026: a correlated MAX per health row read ~120k rows a call.
export const LATEST_ENGINE = `SELECT install, json_extract(data, '$.aiEngine') AS engine FROM (SELECT install, data, MAX(at) FROM telemetry WHERE kind = 'health' GROUP BY install)`;
// The same, as a family per install: join a per-install table on it and filter "WHERE fam.family = ?".
export const LATEST_FAMILY = `SELECT install, CASE WHEN engine IN ('openai', 'codex') THEN 'openai' WHEN engine IN ('api', 'cli', 'inhouse_trial', 'inhouse_pro') THEN 'claude'
  ELSE 'unknown' END AS family FROM (${LATEST_ENGINE})`;

// The family of one reporting install (raw install id, as telemetry stores it), for the counts a report adds.
export async function familyOfInstall(db, install) {
  try {   // never fails a report: no telemetry table or no health row yet -> 'unknown'
    const row = await db.prepare(`SELECT json_extract(data, '$.aiEngine') AS engine FROM telemetry WHERE install = ? AND kind = 'health' ORDER BY at DESC LIMIT 1`)
      .bind(String(install || '')).first();
    return familyOf(row?.engine);
  } catch {
    return 'unknown';
  }
}

// Installs seen since `from`, by engine (their latest health report): [{engine, label, family, n}], the engines of ENGINES always listed, a newer one when an install reports it.
export async function installsByEngine(db, from) {
  const rows = (await db.prepare(`WITH latest AS (${LATEST_ENGINE}), seen AS (SELECT DISTINCT install FROM telemetry_users WHERE day >= ?)
    SELECT COALESCE(latest.engine, 'unknown') AS engine, COUNT(*) AS n FROM seen LEFT JOIN latest ON latest.install = seen.install GROUP BY 1`).bind(from).all()).results || [];
  const labels = {...ENGINES, ...NEWER_ENGINES}, newer = Object.keys(NEWER_ENGINES).filter(engine => rows.some(row => row.engine === engine));
  const count = engine => rows.filter(row => (labels[row.engine] ? row.engine : 'unknown') === engine).reduce((sum, row) => sum + (row.n || 0), 0);
  return [...Object.keys(ENGINES), ...newer, 'unknown'].map(engine => ({engine, label: labels[engine] || 'Not reported yet', family: familyOf(engine), n: count(engine)}));
}

// ?family=claude|openai on an admin page: the filter, or '' for all.
export const familyParam = url => (['claude', 'openai'].includes(url.searchParams.get('family')) ? url.searchParams.get('family') : '');
// The All | Claude | OpenAI links at the top of an admin page.
export function familyLinks(url, chosen) {
  const link = (value, label) => {
    const target = new URL(url); value ? target.searchParams.set('family', value) : target.searchParams.delete('family');
    return value === chosen ? `<strong>${label}</strong>` : `<a href="${target.pathname}${target.search}">${label}</a>`;
  };
  return `<p class="muted">AI family: ${[link('', 'All'), link('claude', 'Claude'), link('openai', 'OpenAI')].join(' · ')}</p>`;
}
