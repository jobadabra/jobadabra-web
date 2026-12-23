-- "Your mailbox changed" from Google through Truto (api/gmail-push.js): a connection id, Gmail's own change number and times. Never an address, a subject or a mail. A row goes when Gmail is disconnected.
CREATE TABLE IF NOT EXISTS gmail_push (
  account TEXT PRIMARY KEY, install TEXT NOT NULL,   -- Truto's id of the connection, and the installation it belongs to
  history TEXT NOT NULL DEFAULT '', changed_at TEXT, -- the newest change number (digits), and when it came
  pushed_at TEXT,                                    -- the last push of any kind (each new watch sends one: the daily proof that pushes arrive)
  prepared_at TEXT,                                  -- Truto's own setup of the connection was run
  watched_at TEXT, tried_at TEXT, failed TEXT,       -- the last good watch, the last try, and why it failed (NULL = it did not)
  day TEXT, reads INTEGER NOT NULL DEFAULT 0,        -- history reads used on that day
  seen_at TEXT NOT NULL);                            -- the app last asked: a connection whose app is gone is given up
CREATE INDEX IF NOT EXISTS gmail_push_install ON gmail_push (install);
-- The one setup at Truto (admin/gmail-push.js): 'model' and 'webhook' with the time each was done; the webhook's signing secret is encrypted (shared/notify-vault.js). 'alert' = what the owner was told last.
CREATE TABLE IF NOT EXISTS gmail_push_setup (name TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '', secret TEXT, at TEXT NOT NULL);
