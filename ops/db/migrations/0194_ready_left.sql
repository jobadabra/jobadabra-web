-- The questions a fill on our servers left empty (api/ready-left.js): the employer's own wording as a JSON list, never an answer. Gone after 30 days, and with "Delete everything".
CREATE TABLE IF NOT EXISTS ready_left (batch TEXT NOT NULL, job TEXT NOT NULL, install TEXT NOT NULL, texts TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (batch, job));
CREATE INDEX IF NOT EXISTS ready_left_install ON ready_left (install);
CREATE INDEX IF NOT EXISTS ready_left_at ON ready_left (at);
