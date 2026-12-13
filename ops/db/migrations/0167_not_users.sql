-- The computers the owner marked "Not a user" on /admin/growth/app (shared/not-users.js): App usage and the Monday message leave them out.
CREATE TABLE IF NOT EXISTS not_users (
  install TEXT PRIMARY KEY,
  at TEXT NOT NULL
);
