-- The locked copy of a person's three lists for their iPhone (api/phone-copy.js): who may fetch it and what waits for the computer. Hashes, public keys, locked text and times only: no title, company or answer is readable here.
CREATE TABLE IF NOT EXISTS phone_yes (            -- the person's yes on the computer, with the version of its words
  install TEXT PRIMARY KEY, version INTEGER NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS phone_links (          -- the code on the computer's screen: one at a time, used once
  install TEXT PRIMARY KEY, link TEXT NOT NULL,   -- sha-256 of its secret
  ends_at TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS phone_links_link ON phone_links (link);
CREATE TABLE IF NOT EXISTS phones (
  id TEXT PRIMARY KEY, install TEXT NOT NULL,
  secret TEXT NOT NULL,                           -- sha-256 of the phone's own secret
  model TEXT NOT NULL,
  pledge TEXT NOT NULL,                           -- the phone's keys, hashed: given before it sees the computer's key
  hello TEXT, keys TEXT,                          -- the computer's public key, then the phone's
  lock TEXT, lock_key TEXT,                       -- the copy's key, locked for this phone, and which key that is
  asked_at TEXT NOT NULL, ends_at TEXT NOT NULL,  -- a request nobody allows ends by itself
  allowed_at TEXT, seen_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS phones_install ON phones (install);
CREATE TABLE IF NOT EXISTS phone_copies (         -- the one copy; its bytes are in R2 (phone/<install>/<name>)
  install TEXT PRIMARY KEY, n INTEGER NOT NULL, lock_key TEXT NOT NULL, name TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS phone_presses (        -- Save and Dismiss from the phone, locked, until the computer has collected them
  phone TEXT NOT NULL, id TEXT NOT NULL, install TEXT NOT NULL, body TEXT NOT NULL, at TEXT NOT NULL,
  PRIMARY KEY (phone, id));
CREATE INDEX IF NOT EXISTS phone_presses_install ON phone_presses (install);
