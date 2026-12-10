-- Whether the shared alert told that a workflow does not start (shared/job-alert.js alertNoStart: its newest runs all ended in GitHub's startup_failure): 1 = told, cleared when a run starts again.
-- Why (11 Dec 2026): pull_request_target workflows ended in startup_failure on every PR from 3 Dec and nothing told the owner for a week.
ALTER TABLE job_alert ADD COLUMN nostart INTEGER NOT NULL DEFAULT 0;
