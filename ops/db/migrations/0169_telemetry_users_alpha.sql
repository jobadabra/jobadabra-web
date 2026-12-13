-- telemetry_users (0168) with the same rule as shared/not-users.js UNRELEASED: a bare "-alpha" is the number in the source too (a release was 0.4.0-alpha.60). Nothing is deleted.
DROP VIEW IF EXISTS telemetry_users;
CREATE VIEW telemetry_users AS SELECT * FROM telemetry
  WHERE install IN (SELECT install FROM telemetry WHERE version <> '0.0.1' AND version NOT GLOB '*.*.0' AND version NOT GLOB '*-alpha') AND install NOT IN (SELECT install FROM not_users);
