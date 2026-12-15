# Pop-up analytics and feature-discovery pop-ups

Owner, 15 Dec 2026: "if the user didn't enable the linkedin, can we open a popup after few hours/days of use to encourage him to enable it? This is part of feature discovery", "every day we should popup to enable one more feature", "Or after every 1-2h of use"; "let's track all the clicks in any popups... let's see how often/many popups we show, what our users click"; "so that we can fine tune our strategy in the future, based on these analytics/data".

Asked in session sc (AskUserQuestion), the same day:
- LinkedIn: "Keep it, fix wording (Recommended)". The ask at the 1st and 2nd Find jobs press stays (31 Oct opt-in rule); only its text changes, to what the app really does. LinkedIn also joins the discovery list.
- Discovery: "Extend the one system (Recommended)". The "turn on X" pop-ups join the 13 Dec system (one unasked thing a day, lib/feature-hints.js, renderer/popup-slot.js), after about 1 h of use that day; a pop-up waits 14 days after "Not now"; hints keep 7.
- Plan: "Yes, in this order (Recommended)", all four PRs in this session.

## The parts
- **Events** (PostHog, counts and ids only, the Technical reports switch): `popup` {popup, how: shown | button | dismiss, action, secs} from one hook on every app dialog; `discovery` {feature, answer: shown | accepted | not_now, cfg}.
- **Settings** (shared/discovery-config.js): order, on/off per feature, pop-ups a day, minutes of use, days after "Not now", times asked; versioned; edited on /admin/growth/pop-ups; served in the aliases pack (the one delivery path), checked at both ends; the app keeps the built-in values as its fallback.
- **Admin** /admin/growth/pop-ups: every pop-up's shown, each button's share, closed share, time open, per day for 14 days; discovery rates per feature and settings version.

## PRs
1. [pd] 1/4 site: the settings, the pack field, the Admin page (this repo).
2. [pd] 2/4 app: every dialog tracked from one hook in the shared dialog code; guards: every dialog has an id, no event carries free text.
3. [pd] 3/4 app: the discovery pop-ups, reading the settings from the pack.
4. [pd] 4/4 app: the LinkedIn ask's wording.

## Progress
- [ ] 1/4 site
- [ ] 2/4 app: tracking
- [ ] 3/4 app: discovery pop-ups
- [ ] 4/4 app: wording
