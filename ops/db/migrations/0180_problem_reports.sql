-- Problems the app notices by itself (shared/problem-report.js; owner, 21 Dec 2026). The alert reads the last two weeks of "problem" reports every 5 minutes, and asks whether a version still reports anything:
-- without these it would read every report of those days each time.
CREATE INDEX IF NOT EXISTS telemetry_problem ON telemetry(day) WHERE kind = 'problem';
CREATE INDEX IF NOT EXISTS telemetry_version ON telemetry(version, day);
