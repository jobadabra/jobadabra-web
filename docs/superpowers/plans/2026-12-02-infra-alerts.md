# Infrastructure alerts: 14 November–2 December 2026

The owner requested root-cause evidence and one PR per independent cause,
smallest first. The supervisor added the CI repair prerequisite on 2 December.
All work stays in this worktree. The owner merges; no deployment, paid limit,
secret, configuration or rule changes are authorized.

## PR order

1. Pin the six dated web tests to their fixture clock; prove expiry still works.
2. Rebase the CI dispatch HTTP 500 fix (#666) on the green baseline.
3. Retry GitHub transport/5xx failures in the snapshot's read boundary.
4. Recover Cloudflare snapshot publish connection timeouts.
5. Back off GitHub snapshot reads when its quota is exhausted.
6. Diagnose Find jobs container CPU saturation.
7. Diagnose failed Always on runs after checking the schedule's account.
8. Diagnose failed www replies by route.
9. Diagnose Codex failures and paid Claude fallback.

Slots 6–9 need historical log evidence before fixes. Related alerts may share one PR,
which changes the final count. Never increase a container size or AI limit to
suppress an alert.

## Progress

### 1. Dated CI fixtures
- [ ] Land the fixed clock and expiry controls (local proof: the four affected test files; owner merge pending).

### 2. CI dispatch HTTP 500
- [ ] Rebase and land #666 (local proof: `test/unit/api/triage.test.js`).

### 3. Snapshot GitHub transport failures
- [ ] Land a single retry at the failed read, bounded by the snapshot clock (local proof: `test/unit/admin/schedules.test.js`).

### 4. Snapshot Cloudflare publish timeouts
- [ ] Add a bounded publish recovery path, preserving the existing snapshot on failure.

### 5. Snapshot GitHub quota failures
- [ ] Respect the quota reset or Retry-After within the snapshot clock; never loop on a forbidden request.

### 6. Find jobs CPU
- [ ] Explain saturation with runtime evidence and fix its cause.

### 7. Always on failures
- [ ] Identify the failed runs and fix their cause.

### 8. www failed replies
- [ ] Identify the failing route and fix its cause.

### 9. AI broker
- [ ] Explain Codex errors and paid fallback, preserving the owner's caps.

## Runtime access

The supervisor authorized the existing Wrangler login for Cloudflare reads:
tail logs, Observability/Analytics queries, and remote D1 SELECT statements.
Never write remote data, deploy, change secrets/vars, or change limits.

## Snapshot implementation sequence

1. `ops/jobs/schedules-snapshot.mjs`: make GitHub reads awaitable and retry one
   5xx, transport timeout or truncated JSON response. Share an eight-minute
   collection deadline; cap each read to 30 seconds of its remaining time.
   `test/unit/admin/schedules.test.js` reproduces the logs, repeated refusal,
   permission errors, raw YAML and a retry that cannot fit the remaining clock.
2. In a separate PR, add one publish function that sends the same serialized
   snapshot again after a transient connection/5xx failure, inside a bounded
   publish clock. Test timeout recovery, repeated failure and rejected auth.
3. In a separate PR, recognize GitHub's explicit quota response. Read its reset
   or Retry-After, wait only if it fits the existing deadline, and retry once.
   Test exhausted quota, insufficient remaining time and an ordinary 403.

The owner authorized these recovery mechanisms after the provider errors were
identified. No live run, production write or AI call is part of local testing.
