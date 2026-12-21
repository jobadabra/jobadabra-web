-- A run's filled form kept open on our servers (api/ready-hold.js): 0 never, 1 from the start of the run while it is open, 2 once its server was told to close or its day is over. Its day is counted as money from 1 on (shared/ready-test.js).
ALTER TABLE ready_batches ADD COLUMN held INTEGER NOT NULL DEFAULT 0;
