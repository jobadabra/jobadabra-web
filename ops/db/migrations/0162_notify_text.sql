-- notify_log keeps each alert's text (owner, 8 Dec 2026: "Let's store all the messages/notifications/alerts sent to Telegram … in the db"), so Admin → Operations → Notifications can show last month's alerts.
-- The text is stored exactly as Telegram got it (shared/notify.js words(): an e-mail address already replaced, cut to Telegram's size); rows, and their text, are still deleted after 30 days.
ALTER TABLE notify_log ADD COLUMN text TEXT NOT NULL DEFAULT '';
