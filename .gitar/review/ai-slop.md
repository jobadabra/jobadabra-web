# AI slop: blocking findings

Copied 14 Dec 2026 from jobadabra/jobadabra `.gitar/review/` and fitted to the site (owner: "Copy the general ones"). PR numbers below without a repository are that repository's.

Why (owner, 27 Oct 2026): "let's add a gitar rule to protect us from AI Slop." Each item below is a blocking finding (no approval) with file:line, and names the repo rule it protects where one exists (CLAUDE.md, TESTS.md, website/README.md; "app repo" = jobadabra/jobadabra, whose rules hold here too); an item with no rule says so.

- **A second copy of a mechanism:** a new helper, reader, retry or watcher beside one that already does the job; name the existing one (CLAUDE.md: `shared/` holds what website, admin and api both use).
- **Dead code:** unreachable code, unused params, exports, flags or files left behind; commented-out code (no repo rule yet).
- **Narrating comments:** a comment that says what the code does (only `Why (<PR or date>): <reason>` is wanted); a stale Why next to a changed line (app repo, docs/rules/files.md#comments).
- **Symptom patches:** a new retry, longer timeout, sleep, swallowed catch, special case, threshold nudge, or a site/host name (golden rule "root causes"; "Universal first" in the app repo's CLAUDE.md).
- **A word list or regex in front of the AI's judgment:** only the offline floor may (app repo, CLAUDE.md "The AI decides; code fetches, validates and keeps safe").
- **Weak tests:** asserts the implementation, not the behaviour; would pass on the old code; snapshot or golden churn without a reason (app repo, CLAUDE.md "Tests first").
- **File size and sprawl:** a file pushed past 450-500 lines, or one concern spread over many tiny files (app repo, CLAUDE.md "Files ≤ 500 lines").
- **A big diff for a small ask:** unrelated renames, reformatting, drive-by refactors (no repo rule beyond "one issue per session", CLAUDE.md).
- **An essay PR body or an unmeasured claim:** "fixed" or "faster" with no number or test (PR descriptions are read in 2-5 s, app repo, tools/pr-body-template.md).
