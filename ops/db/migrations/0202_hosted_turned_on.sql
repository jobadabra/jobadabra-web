-- When Always on was last turned on by the person (shared/hosted.js): a delete asked before that leaves it alone (api/hosted-state.js). NULL = before this was kept.
ALTER TABLE hosted_schedules ADD COLUMN turned_on_at TEXT;
