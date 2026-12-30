-- Restore from Always on (api/hosted-restore.js): which computer entered the e-mailed code, until when it may take the data, and when it did. No profile, address or code. A row goes 30 days after the code.
CREATE TABLE IF NOT EXISTS hosted_restores (id TEXT PRIMARY KEY, account TEXT NOT NULL, install TEXT NOT NULL, at TEXT NOT NULL, until TEXT NOT NULL, taken_at TEXT);
CREATE INDEX IF NOT EXISTS hosted_restores_account ON hosted_restores (account, at);
