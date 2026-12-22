-- A stable release's changes told by topic (shared/release-summary.js), one row per version, read by the mail and both changelog pages. by_ai 0: grouped by code.
CREATE TABLE IF NOT EXISTS release_summary (version TEXT PRIMARY KEY, body TEXT NOT NULL, by_ai INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL);
