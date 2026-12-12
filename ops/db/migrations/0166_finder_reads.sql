-- The employer lists (Wikidata, Hacker News...) and the AI checks an install's employer finder used, and whether each one worked (src/contribute.py finder_reads): a fixed word and one bit.
-- Read once a day by the source alert (shared/source-alert.js). Its own table: a row in board_reads would count as a job board in the scout's totals. Kept 90 days like contributions.
CREATE TABLE IF NOT EXISTS finder_reads (
  install TEXT NOT NULL,
  day TEXT NOT NULL,
  list TEXT NOT NULL,
  failed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (install, list)
);
CREATE INDEX IF NOT EXISTS finder_reads_day ON finder_reads(day);
