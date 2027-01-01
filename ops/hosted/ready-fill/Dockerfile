# The Ready to send image (private spec jobadabra-lab:docs/specs/2026-10-17-ready-to-send.md): Chromium, the extension as the app ships it, and the night's runner. No secret, no user data baked in: the token and the batch arrive at run time.
# Cloudflare Container (its size: workers/ready-runner/wrangler.jsonc); the Worker POSTs /run {site, token}. Build from the repo root: docker build -f hosted/ready-fill/Dockerfile .
FROM mcr.microsoft.com/playwright:v1.55.1-noble
WORKDIR /night
# The egress floor (egress-floor.mjs) makes its ephemeral CA and leaf certificates with the openssl binary: installed here, so no npm dependency is needed for it.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY hosted/ready-fill/package.json ./
RUN npm install --no-audit --no-fund --omit=dev
COPY desktop/ready-fill/*.mjs ./
COPY hosted/ready-fill/*.mjs ./
# The phone's way out for a kept form (docs/superpowers/specs/2026-12-23-phone-network-design.md).
COPY hosted/ready-fill/phone/*.mjs ./phone/
COPY extension ./extension
COPY app-core/src ./app-core/src
# The app's fill for applying from the phone (desktop/ready-fill/review.mjs, copied with the night's *.mjs) reaches this one at /app-core, as it does in the repo.
# Said to be a module there too; written here, not copied, so a version bump of app-core redeploys nothing.
RUN mkdir -p /app-core && echo '{"type":"module"}' > /app-core/package.json
COPY app-core/src/fill-values.js /app-core/src/
# The app's files the night imports, at /desktop/... so `../../desktop/lib/x.js` resolves from /night as it does in the repo; desktop/package.json says they are ES modules.
# Why (8 Nov 2026, cloud runner 2/4): form-address.js is the fill's; the rest are the readiness night's (read-night.mjs and down). test/integration/ready-fill-image.test.js follows every import and fails on a file missing here.
COPY desktop/lib/form-address.js desktop/lib/triage-reader.js desktop/lib/triage-read.js desktop/lib/session-tab.js /desktop/lib/
# Why (14 Nov 2026, jobadabra#4331): triage-read.js imports ../renderer/apply-triage-mode.js (the readiness modes, no imports of its own).
# Why (14 Dec 2026, jobadabra#4692): apply-eligibility.js and apply-readiness.js import ../renderer/open-to-apply.js (no imports of its own).
# Why (18 Dec 2026, jobadabra#4855): open-to-apply.js imports ./row-check.js (no imports of its own).
# Why (22 Dec 2026, jobadabra#5134): triage-read.js imports ../renderer/full-question.js (no imports of its own).
COPY desktop/renderer/apply-triage-mode.js desktop/renderer/full-question.js desktop/renderer/open-to-apply.js desktop/renderer/row-check.js desktop/renderer/same-job.js /desktop/renderer/
# Why (10 Nov 2026, cs 2/4): the Full automation night's one Submit gate is a .js file (the *.mjs copy above does not take it) with the Mac's shared proof and eligibility checks; cs 3/4 imports it from the night.
COPY desktop/ready-fill/submit-gate.js ./
COPY desktop/lib/submit-proof.js desktop/lib/apply-eligibility.js /desktop/lib/
# The judges the auto night asks, as the Mac does: the form judge (ready, which step, the sending control) and the confirmation judge after its one press. Why (10 Nov 2026, cs 2/4): copied once they are on main and before a night file imports them (cs 3/4).
COPY desktop/lib/form-judge.js desktop/lib/page-kind.js desktop/lib/account-judge.js desktop/lib/confirmation-judge.js /desktop/lib/
COPY desktop/lib/ladder/value-class.js /desktop/lib/ladder/
COPY desktop/lib/ladder/rung1-kept.js desktop/lib/ladder/rung2-sketch.js desktop/lib/ladder/rung3-digest.js /desktop/lib/ladder/
COPY desktop/lib/ai/models.js desktop/lib/ai/stop-of.js /desktop/lib/ai/
# Why (23 Dec 2026, jobadabra#5292): the night answers "which of these choices?" and "which button closes this box?" with the Mac's own pickers (ready-fill/menu-choice.mjs).
COPY desktop/lib/option-pick.js desktop/lib/popup-pick.js desktop/lib/kept-decisions.js /desktop/lib/
# desktop/shared/alias-schema.js is generated in the app by scripts/stage.mjs from this file, so the image takes it from its source.
COPY extension/alias-schema.js /desktop/shared/alias-schema.js
COPY desktop/package.json /desktop/package.json
ENV NODE_ENV=production EXTENSION_DIR=/night/extension
EXPOSE 8080
CMD ["node", "main.mjs"]
