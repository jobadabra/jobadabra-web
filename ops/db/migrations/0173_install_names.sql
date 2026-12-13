-- Two Jobadabra profiles on one address (shared/install-names.js): what each install calls itself, so a person can tell their mails apart ("Alex · SRE · Geneva" on "Alex's MacBook").
-- Sent by the app only for an install that gets our mail; deleted when the install leaves the address. The raw install id, as in pro_devices.
CREATE TABLE IF NOT EXISTS install_names (install TEXT PRIMARY KEY, profile TEXT NOT NULL DEFAULT '', computer TEXT NOT NULL DEFAULT '', at TEXT NOT NULL);
-- Which install a mail waiting for the digest came from ('' = before this, or not known).
ALTER TABLE mail_held ADD COLUMN install TEXT NOT NULL DEFAULT '';
