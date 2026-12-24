-- One form at a time per employer (api/ready-employer.js): a short fingerprint of whose form it is, never its address. '' = a row from before, or a read.
ALTER TABLE ready_jobs ADD COLUMN employer TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS ready_jobs_employer ON ready_jobs (employer) WHERE employer != '';
