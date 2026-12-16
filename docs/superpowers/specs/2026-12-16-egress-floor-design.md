# The egress floor under the night's browser

> **Verdict:** approved (owner, 16 Dec 2026: "Build the full floor now", on the design sent through the coordinator). Session `lm`.

## Problem
The cloud nights' "never press Submit" rested on page-level guards (jobadabra `desktop/ready-fill/no-submit.mjs`, a Playwright route). jobadabra #4787 and #4797 showed a page could still send a beacon as its tab died (about 1 in 60 pages on CI) before the nights moved to ending by a kill. A floor below Chromium closes that class for good: no page lifecycle, beacon, service worker or Playwright behaviour can get past it.

## Design
- `ops/hosted/ready-fill/egress-floor.mjs`: a proxy on 127.0.0.1 in the container. HTTPS is terminated with an ephemeral CA made by `openssl` at start (key in a 0700 temp folder, removed on close, never sent anywhere); each host gets a leaf, and the chain presented carries the CA. Chromium trusts only that CA (`--ignore-certificate-errors-spki-list=<its SPKI hash>`); the floor validates each real site's certificate upstream itself (`rejectUnauthorized: true`). No user-agent or fingerprint change.
- Rule (`decide`): reads pass; writes to the night's own hosts pass (our site, the loopback stand-in); any other write that is a document navigation (`Sec-Fetch-Dest: document`, a form submit) or whose path ends in submit/apply/application(s) is refused with a 403 and counted (host + method, never a body). Uploads and step saves pass (filling needs them).
- The press: `allowOnce(page, ms)` takes the address of the form page the judge saw (jobadabra `auto-commands.mjs permitPage`) and opens exactly one submit-shaped write, for at most 60 s, to that page's own host and sent by that page (its `Origin`, or its `Referer`'s origin when no `Origin` is sent). A submit to another host or from another page stays refused during the permit. Anything that is not an http(s) address (a bare host, an empty page) opens nothing and is counted (`unopened`), never silent (coordinator, 16 Dec 2026: scoped to the permitted job, never any host).
- Cross-host forms stay refused (coordinator, 16 Dec 2026: "keep it strict (no host lists, no Origin-only widening)"): a submit the permitted page sends to another host is refused under its own reason, `cross-host`, counted with its destination host only (at most 20, never a path or a body), so the first real case shows in the night's numbers before anyone widens the opening. A form whose page and submit API sit on different hosts therefore ends not sent and goes to the person.
- The night's status carries the floor's numbers on both ends, held or failed (`floorReport`): refused, passed, once, unopened, crossHost {count, hosts}.
- Fail closed: `main.mjs` starts the floor before every night; if it cannot, `/run` answers 503 and no night runs. It stays up while held pages are kept and closes with the night.
- Trade-off accepted: the rule is a floor, not a meaning (as the net was). A JSON XHR "submit" to an unusual path would pass; the AI's own gate (`submit-gate.js`) is the meaning above it.

## Progress
- [x] 1/2 the floor, fail closed, in the runner (this repo) (proof: test/integration/egress-floor.test.mjs)
- [ ] 2/2 the auto night's one press through `floor.allowOnce(page)` (jobadabra #4812, `desktop/ready-fill/auto-night.mjs`); until it lands the old runner passes no permit at all, so every press is refused (fail closed)
- [ ] the runner image redeployed (release-ready-runner.yml), then one real night read from its log (refusal counts only)
