-- The Done / Dismiss buttons in an e-mail (api/mail-press.js): one row per install and item (a person in "Your focus"), behind the one random link its buttons share.
-- `who` is shown on the confirm page; `page` and `who` are emptied once the app has applied the press, and the row goes 14 days after the last mail that carried it.
CREATE TABLE IF NOT EXISTS mail_presses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL UNIQUE,
  install TEXT NOT NULL,
  page TEXT NOT NULL,
  kinds TEXT NOT NULL,       -- 'done,drop' | 'done,ask' | 'req,skip' | 'rev'
  who TEXT NOT NULL,
  locale TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  what TEXT,                 -- the button pressed, NULL until then
  pressed_at TEXT,
  applied_at TEXT            -- the app wrote it into the person's own data
);
CREATE INDEX IF NOT EXISTS mail_presses_install ON mail_presses (install, page);
