-- The store writer that entered the restore code: only it may take the account's store over (api/store-takeover.js). `<writer id>:<hash of its secret>`, or nothing.
ALTER TABLE hosted_restores ADD COLUMN writer TEXT;
