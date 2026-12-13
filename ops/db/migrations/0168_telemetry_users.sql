-- The reports of users, for Admin's numbers about people. Left out: computers marked "Not a user" (shared/not-users.js), and computers that only ever ran an unreleased build: our own CI tests.
-- Unreleased = the number in the app's source (0.9.0; every release counts the last part up) or 0.0.1 (a test package). The same rule in code: shared/telemetry.js unreleased().
-- Nothing is deleted: problems and flows still read the whole telemetry table.
CREATE VIEW IF NOT EXISTS telemetry_users AS SELECT * FROM telemetry
  WHERE install IN (SELECT install FROM telemetry WHERE version <> '0.0.1' AND version NOT GLOB '*.*.0') AND install NOT IN (SELECT install FROM not_users);
