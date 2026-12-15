# One message a day, with everything that waits

Owner, 13 Dec 2026: "Messages that bring people back: One a day, joined". Picture approved 14 Dec 2026, with "Yes, new matches join" and, for a Submit the employer's site did not confirm, "At once".

## Progress
- [x] 1/2 Site: the list, the 10:00 mail, the rule, what our servers found (`api/daily.js`, `shared/daily-mail.js`)
- [x] 2/2 App: hands over the list, sends the same by Telegram, stops its old e-mails. jobadabra#4701

## What joins, what stays
| Message | Now |
|---|---|
| A scheduled run's report, "Applied for you", few new jobs, the night's forms, Focus at 11:00, 15:00 and 19:00, new matches, the weekly report, mail-check results | in the daily message (Mac notifications stay) |
| Sign-in and confirm codes, interview reminders, Always on stopped, an application the person started that needs them, a Submit not confirmed | at once, as before |

## The rule
- At 10:00 the person's time. Nothing new since the last one = nothing sent.
- Away under 3 days: every day. 3 to 6 days: every second day. 7 or more: once a week. "Came back" = the app's window was used, or Done or Dismiss pressed in a mail. Opening a mail is not tracked.
- A person who chose weekly gets it on Mondays. A part whose switch is off is left out.
- It counts as one of the 10 mails a day.

## Contract
`PUT /api/notify/daily {tz, cameAt, parts}` with the app's own key -> `{ok, sentAt}`. Each call replaces the install's list. `DELETE` takes it back.
A part: `{id, row, n, short, title, lines: [text | {text, press: {page, who, kinds}}], button: {text, url}, keys, quiet, once}`, in the order shown. The app writes the words. `keys`: one opaque mark per thing, so the site can tell what is new.
A line may also carry (14 Dec 2026, owner: "the mail now is very disorganized"): `chip` (its status), `sub` (the reason), `fit` (0-100), `url` (the name links there), `see: {text, url}` (the button "See it" or "Answer"), `press`. A part may carry `more: {text, url}` ("See all 141"). All links go to `/open`, with `&item=<16 or 32 hex>` for one job or e-mail: it only opens the app there.
Press kinds for an e-mail: `not` (Not a job: the app takes away what it made from that e-mail and learns from it) and `hide` (Dismiss: only stops showing it).
`short` makes the subject (first three). The first part with a button gives the one main button. `once`: not said again after it was sent.

## Decisions
- An account without a list (an older app) keeps the 05:30 UTC digest and its own mails. So the two PRs can ship days apart.
- What our servers found before the app's newest list is the app's to say: it read it when it opened.
- Telegram goes from the app, only while it is open: the site holds no bot token, and the list of a person who uses only Telegram never reaches us.

## A shorter mail (owner, 15 Dec 2026)

"change the email title to be more suggestive to have a prefix" · "Right now it's too much text. It's like a novel." Picture approved, subject "Jobadabra · …" chosen.

1. **1/2 jobadabra-web:** the subject starts "Jobadabra · "; "To do today" rows, each with its own buttons; a `week` part (up to 4 figures, bullets, "Full report") that the engine may send with its held weekly mail, drawn instead of the long report (which stays for the old digest).
2. **2/2 jobadabra:** the engine sends the week part with its weekly report (figures from its own numbers, bullets = the action part of the AI's "change" items, no new AI call); the app's short words ("1 reply waiting").
