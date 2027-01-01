-- The one record that decides every Send (shared/store/send-record.js; spec 2027-01-01-one-send-record.md): one line per press, never one per job. In the EU database, for everyone with Always on.
-- send_names: what a press was for, as numbers keyed with SENT_KEY (the job's link, its number in the app, the form's address). No link, title or company is kept.
-- by_whom: 'person' or 'automatic'. word: how the press ended, while that proves nothing. until: before this time the press may still be on its way.
CREATE TABLE IF NOT EXISTS send_record (account TEXT NOT NULL, press TEXT NOT NULL, state TEXT NOT NULL, by_whom TEXT NOT NULL DEFAULT '', device TEXT NOT NULL, word TEXT NOT NULL DEFAULT '', at TEXT NOT NULL, until TEXT NOT NULL DEFAULT '', PRIMARY KEY (account, press));
CREATE TABLE IF NOT EXISTS send_names (account TEXT NOT NULL, name TEXT NOT NULL, press TEXT NOT NULL, PRIMARY KEY (account, name, press));
