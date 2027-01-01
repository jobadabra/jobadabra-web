-- A signed-in device of an account (shared/device-token.js): its own credential, made by a mailed code (api/device.js). Only the secret's hash is kept; signing out deletes the row.
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,                    -- dev_<32 hex>
  account TEXT NOT NULL,                  -- pro_accounts.id
  hash TEXT NOT NULL,                     -- SHA-256 of the secret
  kind TEXT NOT NULL,                     -- 'mac' | 'iphone'
  name TEXT NOT NULL,                     -- what the person reads in the list
  created_at TEXT NOT NULL,
  seen_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS devices_account ON devices (account);
-- Asks counted an hour, per address and per network (digests only), so codes cannot be asked for or guessed without end.
CREATE TABLE IF NOT EXISTS device_asks (key TEXT NOT NULL, hour TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (key, hour));
