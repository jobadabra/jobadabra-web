-- When a refused Worker start was last held back (shared/job-alert.js alertNotStarted): a GitHub 5xx on a job that starts again within 15 minutes is told only if that next start is refused too.
-- Why (11 Dec 2026, owner's Engineering channel 10 Dec: "Could not start CI · PR verdict", "GitHub answered 500" during GitHub's incident; the sweep started fine 10 min later).
ALTER TABLE job_alert ADD COLUMN start_held TEXT NOT NULL DEFAULT '';
