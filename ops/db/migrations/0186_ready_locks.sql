-- One owner per application (spec docs/superpowers/specs/2026-12-23-one-owner-per-application-design.md, 1/4): who works on a job now, the person's computer or our server. A job id, a word, a number and times only: never a name, an address, an employer or an answer.
--   turn: one more at every take, so whoever held it before is refused. batch: our server's run that holds it ('' for the computer). until: when it runs out by itself; '' = given back.
--   ready_attempts.ended: what became of the job's one Send, in the words of api/ready-lock.js ENDED and ANSWERS; null = no word yet.
--   ready_lock_days: counts a day (an old turn refused, a lock that ran out, a person asked "Was it sent?"), nobody's id.
CREATE TABLE IF NOT EXISTS ready_locks (install TEXT NOT NULL, job TEXT NOT NULL, owner TEXT NOT NULL, turn INTEGER NOT NULL DEFAULT 1, batch TEXT NOT NULL DEFAULT '', until TEXT NOT NULL DEFAULT '', at TEXT NOT NULL, PRIMARY KEY (install, job));
CREATE INDEX IF NOT EXISTS ready_locks_batch ON ready_locks (batch);
CREATE TABLE IF NOT EXISTS ready_lock_days (day TEXT NOT NULL, what TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, what));
ALTER TABLE ready_attempts ADD COLUMN ended TEXT;
