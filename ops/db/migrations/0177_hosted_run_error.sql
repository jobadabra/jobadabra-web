-- Why a cloud search failed: the engine's last error line, with addresses, keys, e-mails and quoted text masked (shared/hosted.js reasonOf). NULL for a run that ended well or never said.
ALTER TABLE hosted_runs ADD COLUMN error TEXT;
