-- The Instagram story of the day (shared/story-series.js): one row per day a story was offered. The day is the key, so a day has one offer; the rows together are the history Admin → Instagram stories shows.
CREATE TABLE IF NOT EXISTS story_series (
  day TEXT PRIMARY KEY,                    -- the owner's day (Europe/Zurich), '2026-12-16'
  slug TEXT NOT NULL,                      -- the episode in shared/story-episodes.js
  status TEXT NOT NULL DEFAULT 'waiting',  -- waiting (to be sent to the owner) | offered | posting | posted | failed | skipped | missed (not pressed; the next day offered it again)
  container TEXT NOT NULL DEFAULT '',      -- Instagram's container id, kept before publishing so a cut-off post is finished, never sent twice
  media TEXT NOT NULL DEFAULT '',          -- Instagram's id of the published story
  link TEXT NOT NULL DEFAULT '',           -- its address on Instagram
  message INTEGER,                         -- the Telegram message that carries the buttons
  tries INTEGER NOT NULL DEFAULT 0,        -- how often sending it to the owner was tried
  at TEXT NOT NULL DEFAULT '',             -- the last step taken, also the lease of the step running now; a posted row's is when it was posted
  reason TEXT NOT NULL DEFAULT ''          -- why the last try failed
);
-- The same link for a release's story, for the same history.
ALTER TABLE release_story ADD COLUMN link TEXT NOT NULL DEFAULT '';
