# Infrastructure alerts, 14 November–2 December 2026

Owner request: trace the six service alerts to evidence, then ship one PR per
independent cause, smallest first. No deployments, paid changes, secrets or live
AI calls. The owner merges each PR.

## PR order

1. Retry GitHub HTTP 500 when dispatching scheduled CI (alert 5).
2. Diagnose schedules-snapshot failures from Actions logs (alert 4).
3. Diagnose Find jobs container CPU saturation (alert 1).
4. Diagnose failed Always on runs (alert 2).
5. Diagnose failed www replies by route (alert 3).
6. Diagnose Codex failures and paid Claude fallback (alert 6).

Slots 2–6 are investigations until their cause is proven. If two alerts share a
cause, one fix covers them and the remaining PR count must be updated. Do not
increase container size or AI limits to suppress an alert.

## Progress

### 1. CI dispatch HTTP 500
- [ ] Merge the single delayed retry and regression test (local proof: `test/unit/api/triage.test.js`; owner merge pending).

### 2. Schedules snapshot
- [ ] Remove the proven cause of the workflow failures.

### 3. Find jobs CPU
- [ ] Explain the CPU saturation with runtime evidence and fix the cause.

### 4. Always on failures
- [ ] Identify the failed runs and fix their cause.

### 5. www failed replies
- [ ] Identify the failing route and fix its cause.

### 6. AI broker
- [ ] Explain Codex errors and paid Claude fallback, preserving the owner's caps.

## Evidence and access

The session has no Cloudflare observability MCP or Sentry connector. The owner
has been prompted for Cloudflare access or sanitized runtime evidence. The run's
network restriction rules out direct wrangler calls.

Schedules samples: Actions run 46265208275 failed on GitHub HTTP 502 while
reading workflow runs; 45293637044 failed on a truncated GitHub JSON response;
45161268317 failed on a GitHub TCP read timeout. Runs 46866958254, 46490557455
and 45211651586 failed connecting to the Cloudflare publish endpoint. These
prove upstream failures; they do not identify the underlying provider fault.
