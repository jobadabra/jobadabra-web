# Infrastructure alerts: 14 November–2 December 2026

The owner requested root-cause evidence and one PR per independent cause,
smallest first. The supervisor added the CI repair prerequisite on 2 December.
All work stays in this worktree. The owner merges; no deployment, paid limit,
secret, configuration or rule changes are authorized.

## PR order

1. Pin the six dated web tests to their fixture clock; prove expiry still works.
2. Rebase the CI dispatch HTTP 500 fix (#666) on the green baseline.
3. Diagnose schedules-snapshot failures from Actions logs.
4. Diagnose Find jobs container CPU saturation.
5. Diagnose failed Always on runs.
6. Diagnose failed www replies by route.
7. Diagnose Codex failures and paid Claude fallback.

Slots 3–7 need proven causes before fixes. Related alerts may share one PR,
which changes the final count. Never increase a container size or AI limit to
suppress an alert.

## Progress

### 1. Dated CI fixtures
- [ ] Land the fixed clock and expiry controls (local proof: the four affected test files; owner merge pending).

### 2. CI dispatch HTTP 500
- [ ] Rebase and land #666 (local proof: `test/unit/api/triage.test.js`).

### 3. Schedules snapshot
- [ ] Remove each proven cause of the workflow failures.

### 4. Find jobs CPU
- [ ] Explain saturation with runtime evidence and fix its cause.

### 5. Always on failures
- [ ] Identify the failed runs and fix their cause.

### 6. www failed replies
- [ ] Identify the failing route and fix its cause.

### 7. AI broker
- [ ] Explain Codex errors and paid fallback, preserving the owner's caps.

## Runtime access

The supervisor authorized the existing Wrangler login for Cloudflare reads:
tail logs, Observability/Analytics queries, and remote D1 SELECT statements.
Never write remote data, deploy, change secrets/vars, or change limits.
