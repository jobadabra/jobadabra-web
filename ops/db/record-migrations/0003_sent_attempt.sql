-- Which attempt a claim belongs to, so the person's "No, it was not sent" frees only the claim they answered about (shared/store/sent.js).
ALTER TABLE sent_jobs ADD COLUMN attempt TEXT;
