-- Where a feedback was sent from (shared/feedback-about.js; owner, 21 Dec 2026). Older apps send none of the three: ''.
ALTER TABLE feedback ADD COLUMN about TEXT NOT NULL DEFAULT '';     -- the place: a fixed code, a check's id or an app page
ALTER TABLE feedback ADD COLUMN attempt TEXT NOT NULL DEFAULT '';   -- the 8 characters of the search or application it was pressed on
ALTER TABLE feedback ADD COLUMN chips TEXT NOT NULL DEFAULT '';     -- the reasons picked, a comma list of fixed codes
