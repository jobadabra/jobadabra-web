-- Which attempt a claim belongs to, so the person's "No, it was not sent" frees only the claim they answered about (shared/store/sent.js).
-- A claim made before this column has no attempt, so no answer frees it: it stays as it is, the safe side. None exists: the store has never been switched on.
ALTER TABLE sent_jobs ADD COLUMN attempt TEXT;
