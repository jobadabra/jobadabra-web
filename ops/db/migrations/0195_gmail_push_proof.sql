-- What tells a quiet mailbox from one whose pushes stopped (api/gmail-push.js look): times and Gmail's own change number, never a mail or its id.
ALTER TABLE gmail_push ADD COLUMN checked_at TEXT;   -- the last look at Gmail's list of what arrived
ALTER TABLE gmail_push ADD COLUMN mark TEXT;         -- the change number up to which that list was seen empty
ALTER TABLE gmail_push ADD COLUMN missed_at TEXT;    -- new mail was found that no push had announced (open until a push comes)
ALTER TABLE gmail_push ADD COLUMN unread_at TEXT;    -- the list could not be read, since then (open until a read or a push)
