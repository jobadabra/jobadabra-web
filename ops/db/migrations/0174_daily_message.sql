-- The one daily message (api/daily.js): one e-mail a day with everything that waits for the person.
-- The newest list an install handed over; the next one replaces it, and one not renewed for 30 days is deleted. It holds what the mail will say (job titles, companies, a question), as mail_held does.
CREATE TABLE IF NOT EXISTS daily_lists (
  install TEXT PRIMARY KEY,
  at TEXT NOT NULL,                        -- when the app sent it
  tz TEXT NOT NULL,                        -- the person's time zone: the mail goes at 10:00 there
  came_at TEXT NOT NULL,                   -- the last time the person used the app's window
  parts TEXT NOT NULL
);
-- What the last mail of an account said, so nothing goes out when nothing changed. `keys`: opaque marks, never words.
CREATE TABLE IF NOT EXISTS daily_mail (account TEXT PRIMARY KEY, day TEXT NOT NULL DEFAULT '', tried_at TEXT NOT NULL DEFAULT '', sent_at TEXT NOT NULL DEFAULT '', keys TEXT NOT NULL DEFAULT '[]');
-- A part our servers made themselves while the app was closed (new matches, forms filled), shown as a line of the daily message.
ALTER TABLE mail_held ADD COLUMN part TEXT;
