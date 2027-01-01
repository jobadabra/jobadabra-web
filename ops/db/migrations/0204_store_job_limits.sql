-- An account that asked for more jobs in our database than the common cap (shared/store/limits.js): its own number. No row, the common one.
CREATE TABLE IF NOT EXISTS store_job_limits (account TEXT PRIMARY KEY, jobs INTEGER NOT NULL);
