-- The flow health alert reads the last two weeks of "flow" reports every 5 minutes (shared/flow-alert.js): without this it would read every report of those days each time.
CREATE INDEX IF NOT EXISTS telemetry_flow ON telemetry(day) WHERE kind = 'flow';
