-- The person's phone and one form held open for them (api/ready-phone.js): which link was sent and which phone opened it. Hashes and times only, never the link, an address or an answer. Goes when the form's data goes.
CREATE TABLE IF NOT EXISTS ready_phone (
  batch TEXT NOT NULL, job TEXT NOT NULL, install TEXT NOT NULL,
  link TEXT NOT NULL,            -- sha-256 of the newest link's secret: a new link ends the one before
  links INTEGER NOT NULL DEFAULT 1, sent_at TEXT NOT NULL,
  phone TEXT, opened_at TEXT,    -- sha-256 of the secret of the first phone that opened it
  said TEXT, said_at TEXT,       -- the person's own answer to "Not confirmed yet": sent | not_sent
  PRIMARY KEY (batch, job));
CREATE INDEX IF NOT EXISTS ready_phone_link ON ready_phone (link);
CREATE INDEX IF NOT EXISTS ready_phone_phone ON ready_phone (phone);
