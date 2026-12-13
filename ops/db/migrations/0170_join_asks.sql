-- Which addresses an install asked a join code for (api/pro-signin.js joinStart): one row per install and address, so another install asking for the same address never lowers this one's count.
-- Rows older than a day are deleted at the next ask. email_hash is guard.js digestOf(lower-cased address), never the address.
CREATE TABLE IF NOT EXISTS join_asks (install TEXT NOT NULL, email_hash TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (install, email_hash));
