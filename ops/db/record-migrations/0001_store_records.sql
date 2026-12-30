-- The server store's records that outlive a deletion of the data, in a database of their own made with the EU jurisdiction (www-store-records; spec "In the EU", "Consent record", "Sent history by account").
-- store_consents: the person's own yes, by account: kind 'store', 'sensitive' or 'sending', and the version of the words read. Append-only: a yes is a new row, taking it back stamps withdrawn_at.
-- sent_jobs: a job's number (keyed with SENT_KEY; no link, title or company), its state and date, so no job is applied to twice.
CREATE TABLE IF NOT EXISTS store_consents (id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, kind TEXT NOT NULL, version INTEGER NOT NULL, install TEXT NOT NULL, agreed_at TEXT NOT NULL, withdrawn_at TEXT);
CREATE INDEX IF NOT EXISTS store_consents_account ON store_consents (account, kind, id);
CREATE TABLE IF NOT EXISTS sent_jobs (account TEXT NOT NULL, job TEXT NOT NULL, state TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (account, job));
