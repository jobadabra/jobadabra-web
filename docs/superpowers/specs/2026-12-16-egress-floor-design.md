# The egress floor under the night's browser

> **Verdict:** approved (owner, 16 Dec 2026: "Build the full floor now", on the design sent through the coordinator). Session `lm`.

## Problem
The cloud nights' "never press Submit" rested on page-level guards (jobadabra `desktop/ready-fill/no-submit.mjs`, a Playwright route). jobadabra #4787 and #4797 showed a page could still send a beacon as its tab died (about 1 in 60 pages on CI) before the nights moved to ending by a kill. A floor below Chromium closes that class for good: no page lifecycle, beacon, service worker or Playwright behaviour can get past it.

## Design
- `ops/hosted/ready-fill/egress-floor.mjs`: a proxy on 127.0.0.1 in the container. HTTPS is terminated with an ephemeral CA made by `openssl` at start (key in a 0700 temp folder, removed on close, never sent anywhere); each host gets a leaf, and the chain presented carries the CA. Chromium trusts only that CA (`--ignore-certificate-errors-spki-list=<its SPKI hash>`); the floor validates each real site's certificate upstream itself (`rejectUnauthorized: true`). No user-agent or fingerprint change.
- Rule (`decide`): reads pass; writes to the night's own hosts pass (our site, the loopback stand-in); any other write that is a document navigation (`Sec-Fetch-Dest: document`, a form submit) or whose path ends in submit/apply/application(s) is refused with a 403 and counted (host + method, never a body). Uploads and step saves pass (filling needs them). `allowOnce(host)` opens exactly one write for the auto night's permitted press, at most 60 s.
- Fail closed: `main.mjs` starts the floor before every night; if it cannot, `/run` answers 503 and no night runs. It stays up while held pages are kept and closes with the night.
- Trade-off accepted: the rule is a floor, not a meaning (as the net was). A JSON XHR "submit" to an unusual path would pass; the AI's own gate (`submit-gate.js`) is the meaning above it.

## Progress
- [x] 1/2 the floor, fail closed, in the runner (this repo) (proof: test/integration/egress-floor.test.mjs)
- [ ] 2/2 the auto night's one press through `floor.allowOnce` (jobadabra `desktop/ready-fill/auto-night.mjs`)
- [ ] the runner image redeployed (release-ready-runner.yml), then one real night read from its log (refusal counts only)
