-- The one switch that stops everything our form servers do (api/ready-stop-all.js): one row, there while they are stopped. Never a person, a job or a reason in words.
CREATE TABLE IF NOT EXISTS ready_stop (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  at TEXT NOT NULL,                       -- when it was stopped
  runs INTEGER NOT NULL DEFAULT 0,        -- the runs it ended
  pressed INTEGER NOT NULL DEFAULT 0      -- the jobs left alone: their Send may already have gone out
);
