-- Scheduled apply 9/10 (plan jobadabra docs/superpowers/plans/2026-12-13-scheduled-apply.md; owner, 13 Dec 2026: "Both schedules", consent before any data leaves the computer). Behind READY_CLOUD, off at merge.
--   ready_consents: the person's yes to application data on our servers: which version of the words, when; withdrawn_at: taken back (Always on turned off), the data deleted with it.
--   ready_batches.run: the scheduled time this batch is for (the computer's own time, '2026-12-14T08:00'), '' for the nights from before. One batch per install, day, task AND run, so a day's second run never replaces the first one's forms.
--   ready_attempts.state: how the one press ended, kept with the job's id only, so a deletion never loses the fact that a job was applied to.
--   ready_read_days.fills: forms of scheduled runs taken today (install 'all': everyone's); fills_alerted: 1 = the owner heard it is near, 2 = reached.
CREATE TABLE IF NOT EXISTS ready_consents (install TEXT PRIMARY KEY, version INTEGER NOT NULL, agreed_at TEXT NOT NULL, withdrawn_at TEXT);
ALTER TABLE ready_batches ADD COLUMN run TEXT NOT NULL DEFAULT '';
DROP INDEX IF EXISTS ready_batches_night_task;
CREATE UNIQUE INDEX IF NOT EXISTS ready_batches_night_task_run ON ready_batches (install, night, task, run);
ALTER TABLE ready_attempts ADD COLUMN state TEXT;
ALTER TABLE ready_read_days ADD COLUMN fills INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ready_read_days ADD COLUMN fills_alerted INTEGER NOT NULL DEFAULT 0;
