-- The 7 more days of a filled form its person has not sent (api/ready-held-copy.js): their own yes or no to it, and which forms have a copy until when. Never an answer, an address or a cookie: those are sealed files.
CREATE TABLE IF NOT EXISTS ready_copy_consents (
  install TEXT PRIMARY KEY, version INTEGER NOT NULL,   -- the version of the words they read
  answer TEXT NOT NULL, at TEXT NOT NULL                -- 'yes' | 'no'
);
CREATE TABLE IF NOT EXISTS ready_copies (
  batch TEXT NOT NULL, job TEXT NOT NULL, install TEXT NOT NULL,
  until TEXT NOT NULL,                                  -- the end of the form's own day plus 7 days; never moved
  PRIMARY KEY (batch, job)
);
CREATE INDEX IF NOT EXISTS ready_copies_install ON ready_copies (install);
