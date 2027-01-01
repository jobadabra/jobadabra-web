# The prepare runner's image: one container runs one job's whole preparation (ops/hosted/prepare/main.mjs): the answers in the engine's Python, the CV and letter in the app's JavaScript (off: not deployed).
# One image for both (1 Jan 2027): two would mean two starts and two ways to end half done. Built from the root of the public tree with this repo's ops/hosted as hosted/.
# It carries the night's filler too, for filling a prepared job's form later; nothing here sends one: no Submit gate.
# Ubuntu noble, as the Playwright base was, for its Python 3.12 (the engine's own version) and its fonts; only the one browser this uses is installed (that base also carries Firefox, WebKit and a second Chromium).
# Its Chromium must be new enough for the app's PDF reader (1.55 was not: no Map.getOrInsertComputed, so no CV could be read).
FROM node:24-bookworm-slim AS node
FROM ubuntu:noble
COPY --from=node /usr/local /usr/local
WORKDIR /night
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-pip openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY requirements.txt engine/
RUN pip install --no-cache-dir --break-system-packages -r engine/requirements.txt
COPY src engine/src
COPY config engine/config
COPY templates engine/templates
COPY hosted/prepare/package.json ./
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN npm install --no-audit --no-fund --omit=dev && npx playwright install --with-deps --only-shell chromium && rm -rf /var/lib/apt/lists/* /root/.npm
COPY desktop/package.json desktop/package-lock.json desktop/
RUN cd desktop && npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY desktop/lib desktop/lib
COPY desktop/renderer desktop/renderer
COPY desktop/cv desktop/cv
COPY desktop/i18n desktop/i18n
# The app reads the words of an AI that refused through admin/ai-refusal.js, which reads this one.
COPY admin/ai-refusal.js admin/
COPY tools/ci-intel/lib/ai-refusal.mjs tools/ci-intel/lib/
# ...and that one reaches through several files of this folder.
COPY desktop/e2e/lib desktop/e2e/lib
COPY desktop/scripts desktop/scripts
COPY desktop/ready-fill desktop/ready-fill
COPY app-core app-core
COPY extension extension
RUN node desktop/scripts/stage.mjs --files-only
COPY hosted/prepare/*.mjs hosted/prepare/
COPY hosted/ready-fill/egress-floor.mjs hosted/ready-fill/
ENV NODE_ENV=production ENGINE_DIR=/night/engine JOBADABRA_NO_DOTENV=1 PYTHONDONTWRITEBYTECODE=1
EXPOSE 8080
CMD ["node", "hosted/prepare/main.mjs"]
