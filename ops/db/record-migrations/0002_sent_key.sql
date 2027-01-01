-- sent_key: one row, a fixed word keyed with SENT_KEY. A SENT_KEY that was changed or set wrong gives another word, and then no job is claimed (shared/store/sent.js).
CREATE TABLE IF NOT EXISTS sent_key (one INTEGER PRIMARY KEY CHECK (one = 1), mark TEXT NOT NULL);
