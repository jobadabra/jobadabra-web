-- The Instagram story of a stable release (shared/release-story.js): one row per version. The primary key is the idempotency: a version is offered once and claimed for posting once.
CREATE TABLE IF NOT EXISTS release_story (
  version TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'waiting',  -- waiting (to be drawn and sent to the owner) | offered | posting | posted | failed | skipped
  image TEXT NOT NULL DEFAULT '',          -- the picture's file name, the last part of its public address (a random part keeps it unguessable until posted)
  picture BLOB,                            -- the JPEG itself, about 200 KB; dropped when a later version is offered
  container TEXT NOT NULL DEFAULT '',      -- Instagram's container id, kept before publishing so a cut-off post is finished, never sent twice
  media TEXT NOT NULL DEFAULT '',          -- Instagram's id of the published story
  message INTEGER,                         -- the Telegram message that carries the buttons
  tries INTEGER NOT NULL DEFAULT 0,        -- how often drawing and sending was tried
  at TEXT NOT NULL DEFAULT '',             -- the last step taken, also the lease of the step running now
  reason TEXT NOT NULL DEFAULT ''          -- why the last try failed
);
-- The Instagram token as last refreshed (shared/instagram-token.js), sealed with NOTIFY_SECRET. `seed` is a hash of the Worker secret it came from, so a new secret replaces it.
CREATE TABLE IF NOT EXISTS instagram_token (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  seed TEXT NOT NULL,
  token_enc TEXT NOT NULL,
  refreshed_at TEXT NOT NULL,
  expires_at TEXT NOT NULL   -- as Instagram said at the last renewal; '' until the first one
);
