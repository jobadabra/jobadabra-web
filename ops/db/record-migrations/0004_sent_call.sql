-- Which request made or last asked for a claim: `<install or 'server'>/<random>`. Only that request can take the claim back, so a slow first call cannot free the claim of a retry that already got through (shared/store/sent.js).
ALTER TABLE sent_jobs ADD COLUMN call TEXT;
