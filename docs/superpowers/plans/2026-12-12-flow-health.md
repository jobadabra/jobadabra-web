# Flow health: see broken flows without a report

Owner, 12 Dec 2026, after a tester's Connect Gmail "got stuck" with no trace: "any ability to detect inconsistent/unexpected behaviour of our app... even
without the users reporting it to us?" Plan, PostHog dashboard and alert rules approved by the owner the same day.

## How it works
- The app sends `start` and `end` of each attempt at a key flow: outcome (`ok`, `failed`, `cancelled`, `handoff`, `abandoned`), last step, reason code, seconds. Fixed words only.
- `abandoned` = past the flow's time limit (a hang), or left open when the app last closed (told at the next start). A later finish wins.
- Site reports (kind `flow`, `shared/flow-report.js`) feed the card on /admin/growth/app and the alert. PostHog gets the same events for one dashboard. Sentry gets nothing new.

## The alert: one card per flow, app version and cause, to Engineering, when
1. one try fails or hangs, also where the flow already worked (owner, 21 Dec 2026: "To me, even one failure should show as broken. THis will allow us to detect bugs much earlier."); the card says "1 of 5 tries failed" and the cause in plain words; or
2. 2 people, or 1 person 3 times in a row, cancel after more than 60 s (what a stuck person does); or
3. success is 20 points below the week before, with at least 10 attempts from 3 installs in each of the two weeks.

A step a person does once (Connect Gmail, Google sign-in, AI setup, CV import) is 🟡 instead of 🔴, never both. One "works again" follows: after 3 good tries in a row, or for a one-time step when somebody it failed for gets through.
A background form filled up to the person's questions worked. Quick `cancelled`, other `handoff` and `offline` never count. A computer marked "Not a user" is named "our own computer"; its failures are told like any other.

## Progress
- [x] 1/8 site: store flow reports, the Flow health card, the privacy line
- [x] 2/8 app: the tracker + Connect Gmail
- [x] 3/8 site: the alert
- [x] extra (owner, 12 Dec 2026), site: Growth → App usage, the PostHog graphs in Admin (#701)
- [x] extra (owner, 12 Dec 2026), site: the Monday Telegram message with the same numbers
- [x] extra (owner, 12 Dec 2026: "Add the button (Recommended)"), site: "Not a user" leaves the owner's and test computers out of App usage
- [x] 4/8 app: Google sign-in / Calendar
- [x] 5/8 app: AI setup + CV import
- [x] 6/8 app: Tailor CV + cover letter (jobadabra #4635)
- [x] 7/8 app: Apply, in Chrome and in the background
- [x] 8/8 app: Find jobs, and the search reports' lost fields

### Six more flows (owner, 12 Dec 2026: "yes"), after 8/8 and in this order
Each needs its id and steps in `shared/flow-report.js` first (site PR), then the app's reports.
- [x] 9 Setup from start to finish (first: half of those who start do not finish). The site tells it from the setup steps the app already sends (`setupAttempts`), no app change: not finished 24 hours after the first step past the welcome page; it alerts only when the share falls 20 points (owner, 12 Dec 2026: "24 hours (Recommended)", "Only when it gets worse (Recommended)").
- [x] 10 Batch Apply, site (#706) and app (jobadabra #4632) (it also sends no `apply_started` today, so App usage misses it)
- [x] 11 Check Gmail (jobadabra #4637)
- [x] 12 Application kit (jobadabra #4637)
- [x] 13 Connect the Chrome extension (jobadabra #4637; alerts only when the rate falls, as Setup: many people look at the store page and decide not to add it)
- [x] extra (owner, 12-13 Dec 2026), site and app: computers that only ever ran our own builds are in no number (#711, #712, jobadabra #4642)

### Where people get stuck (owner, 13 Dec 2026: "yes" to the anonymous signals)
Our own watch in the app's window, not PostHog's SDK: its autocapture reads the pressed element's text.
- [x] app (jobadabra #4645): `ui_stuck` (a press that changed nothing for a second, or 3+ in a row) and `palette_empty` (a ⌘K search that found nothing)
- [x] site (#713): the cards "Buttons that seem stuck" and "Tried once, not again" on App usage
- [x] site: one line in the Monday message when 2 or more people met it in the last 7 days
- Not decided: masked recordings of testers who agree

### Features never used (owner, 13 Dec 2026: "yes")
Why a feature is not used: nobody is ready for it, nobody saw it, or it was seen and left. The app sends `feature_step {feature, step}` once, when a person reaches a step: `not-ready`, `unseen`, `unused`, `used`.
- [x] 1/3 site: the card "Features never used" on App usage, the privacy line
- [x] 2/3 app: the steps, with the interview features first
- [x] 3/3 app: the other features (15 in all: `shared/feature-steps.js` FEATURES; the kit and the cover letter have no button of their own, Google Calendar is off)
- [x] The Monday message names the least used feature

### Waiting
- [ ] 14 Upgrade to Pro: waits. The app does not sell Pro yet (desktop/renderer/plan-line.js PRO_CHECKOUT is false, the button opens the waitlist); do it with the PR that turns it on
