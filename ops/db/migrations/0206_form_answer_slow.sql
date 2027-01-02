-- Slow and unanswered form asks (2 Jan 2027, Sentry JOBADABRA-APP-7R: how long may a form wait for its AI?): calls over 160 s and over 320 s
-- (both inside ms_more), and calls the app gave up on, which are in no other column. Counts only.
ALTER TABLE form_answers ADD COLUMN over_160 INTEGER NOT NULL DEFAULT 0;
ALTER TABLE form_answers ADD COLUMN over_320 INTEGER NOT NULL DEFAULT 0;
ALTER TABLE form_answers ADD COLUMN timeouts INTEGER NOT NULL DEFAULT 0;
