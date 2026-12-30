-- Server store, step 1 (jobadabra-web docs/superpowers/specs/2026-12-30-server-store-design.md, "Consent record"): the person's own yes, by account, to what our servers may keep or do:
--   kind 'store' (the copy of their data), 'sensitive' (health, disability, ethnicity, religion, sexual orientation, criminal record), 'sending'; version of the words read.
-- Append-only: a yes is a new row, taking it back stamps withdrawn_at. The rows outlive a deletion of the data, as proof. Nothing writes here yet.
CREATE TABLE IF NOT EXISTS store_consents (id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, kind TEXT NOT NULL, version INTEGER NOT NULL, install TEXT NOT NULL, agreed_at TEXT NOT NULL, withdrawn_at TEXT);
CREATE INDEX IF NOT EXISTS store_consents_account ON store_consents (account, kind, id);
