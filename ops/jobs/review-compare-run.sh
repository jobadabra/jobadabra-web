#!/usr/bin/env bash
# The run of review-compare.yml: reads the reviews of the window FROM..TO (empty = the last 7 days), newest week first, counts each week over all repos and stores it before reading the next.
#   bash ops/jobs/review-compare-run.sh <private work folder>      without SELFHEAL_PUBLISH_KEY nothing is stored
# A day is always counted from all the repos at once: an upload replaces the day's row, so a repo stored alone would overwrite the others.
set -euo pipefail
work="$1"
FROM="${FROM:-}"; TO="${TO:-}"
# A dispatch input is data, never script text: it comes through env and is checked before use.
for day in "$FROM" "$TO"; do case "$day" in ''|[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) ;; *) echo "::error::a day must be YYYY-MM-DD"; exit 1 ;; esac; done
TO="${TO:-$(date -u +%F)}"
FROM="${FROM:-$(node -e 'console.log(new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10))')}"
before() { node -e 'console.log(new Date(Date.parse(process.argv[1]) - process.argv[2] * 864e5).toISOString().slice(0, 10))' "$1" "$2"; }

end="$TO"
while [[ ! "$end" < "$FROM" ]]; do
  start="$(before "$end" 6)"
  if [[ "$start" < "$FROM" ]]; then start="$FROM"; fi
  echo "--- pull requests opened from $start to $end"
  for repo in jobadabra jobadabra-web jobadabra-phone jobadabra-lab; do
    node ops/jobs/review-compare-fetch.mjs --repo "jobadabra/$repo" --from "$start" --out "$work/raw"
  done
  node ops/jobs/review-compare.mjs --raw "$work/raw" --from "$start" --to "$end" --cards "$work/reviews.json" --out "$work/report.json"
  days="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).days.length)' "$work/reviews.json")"
  if [[ "$days" == 0 ]]; then echo "::notice::no pull request from $start to $end: nothing to store"
  elif [[ -z "${SELFHEAL_PUBLISH_KEY:-}" ]]; then echo "::notice::SELFHEAL_PUBLISH_KEY is not set: $days days counted, nothing stored."
  else
    curl -sS -o /dev/null --fail --retry 3 -X PUT -H "Authorization: Bearer ${SELFHEAL_PUBLISH_KEY}" --data-binary "@$work/reviews.json" "https://www.jobadabra.top/agent-coding/data"
    echo "stored $days days, $start to $end"
  fi
  end="$(before "$start" 1)"
done
