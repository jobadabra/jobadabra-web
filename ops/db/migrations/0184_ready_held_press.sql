-- What happened to the person's press on a form held open for them (api/ready-held-state.js): fixed codes and times only, never an answer or an address. Deleted with the person's data, else after 30 days.
CREATE TABLE IF NOT EXISTS ready_held_press (
  install TEXT NOT NULL, job TEXT NOT NULL, batch TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'idle', reason TEXT NOT NULL DEFAULT '', confirmed INTEGER NOT NULL DEFAULT 0, check_seen INTEGER NOT NULL DEFAULT 0,
  at TEXT NOT NULL,
  PRIMARY KEY (install, job));
-- Why a hold ended (hold_over, server_stopped, not_held); null while it runs.
ALTER TABLE ready_batches ADD COLUMN held_ended TEXT;
