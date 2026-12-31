-- When Always on was last turned on by the person (shared/hosted.js): a delete asked before that leaves it alone (api/hosted-state.js). NULL = before this was kept.
ALTER TABLE hosted_schedules ADD COLUMN turned_on_at TEXT;
-- A computer taken off an account (shared/install-names.js): its own "delete" must not be told that nothing is held. Removed with the account's data (api/hosted-state.js wipe).
CREATE TABLE IF NOT EXISTS removed_installs (install TEXT PRIMARY KEY, account TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS removed_installs_account ON removed_installs (account);
