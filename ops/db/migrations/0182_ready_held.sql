-- 1 while a run's filled form is kept open on our servers (api/ready-hold.js): set when the run starts, 0 again once its server was told to close or its day is over.
ALTER TABLE ready_batches ADD COLUMN held INTEGER NOT NULL DEFAULT 0;
