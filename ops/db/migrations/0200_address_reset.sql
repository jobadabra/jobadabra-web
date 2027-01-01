-- The addresses an installation's account had lately, so a way back goes to the one from before a change (shared/address-history.js). Rows older than 30 days are deleted.
CREATE TABLE IF NOT EXISTS install_addresses (install TEXT NOT NULL, account TEXT NOT NULL, email_hash TEXT NOT NULL, email TEXT NOT NULL, confirmed INTEGER NOT NULL, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS install_addresses_install ON install_addresses (install, at);
-- Codes mailed to reconnect a computer or to change an address (shared/address-codes.js). Kept apart from sign-in codes, so neither uses up the other's tries.
CREATE TABLE IF NOT EXISTS address_codes (addr TEXT NOT NULL, purpose TEXT NOT NULL, install TEXT NOT NULL, bound TEXT NOT NULL, code_hash TEXT NOT NULL, expires_at TEXT NOT NULL, tries INTEGER NOT NULL, sent INTEGER NOT NULL, day TEXT NOT NULL, PRIMARY KEY (addr, purpose));
-- When the remembering of earlier addresses began (one row, written by the first tick after the deploy).
CREATE TABLE IF NOT EXISTS address_history_since (id INTEGER PRIMARY KEY CHECK (id = 1), at TEXT NOT NULL);
-- Files of Always on data handed out to an account on one day (api/hosted-export.js). Earlier days are deleted at the next download.
CREATE TABLE IF NOT EXISTS export_days (account TEXT NOT NULL, day TEXT NOT NULL, files INTEGER NOT NULL, PRIMARY KEY (account, day));
