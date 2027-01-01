-- Every Send of a job reported pressed with its outcome open (shared/store/sent.js). The claim row has room for one attempt: when that one is freed, another of these takes it, so a "No" about one press frees no job another press may have sent.
CREATE TABLE IF NOT EXISTS sent_presses (account TEXT NOT NULL, job TEXT NOT NULL, attempt TEXT NOT NULL, PRIMARY KEY (account, job, attempt));
