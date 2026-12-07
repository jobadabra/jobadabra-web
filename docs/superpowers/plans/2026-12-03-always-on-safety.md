# Always on safety — owner plan 27

1. PR 1/2: set the inactivity constant to 3; use it in all seven pause-mail catalogs and Test API; correct the privacy page and pause-clock comments. Test four-day inactivity beside a two-day app-contact positive control, localized notices, resume behavior, API notice, and required repo class checks. Commit and ship through the existing tool; owner merges.
2. PR 2/2: reuse encrypted hosted-config reading, summarize target_roles (first three plus +N) and all location tiers, pass to localized digest templates, test config/no-config/long roles and HTML escaping. Render actual mail frame in light/dark into this worktree .tmp. Stop for owner approved before any PR 2 commit/ship.

Constraints: only this worktree; app checkout read only; single test files at most 12; no packages, network other than this repo git/gh via ship, deploy, secrets, production writes, or rule edits.
