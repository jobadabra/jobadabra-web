-- notify_log keeps each alert's text (owner, 8 Dec 2026: "Let's store all the messages/notifications/alerts sent to Telegram … in the db"), so Admin → Operations → Notifications can show last month's alerts.
-- The text is stored exactly as Telegram got it (shared/notify.js words(): an e-mail address already replaced, cut to Telegram's size); rows, and their text, are still deleted after 30 days.
-- html = 1 when the text was sent as Telegram HTML (Admin draws it as the chat shows it); 0 = plain text, shown as is.
ALTER TABLE notify_log ADD COLUMN text TEXT NOT NULL DEFAULT '';
ALTER TABLE notify_log ADD COLUMN html INTEGER NOT NULL DEFAULT 0;
