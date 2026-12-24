# The browser on our servers goes out through the person's phone

Owner, 23 Dec 2026: "I want us to live stream a browser from our servers (cloudflare) to the user's mobile phone" · "and use the user's mobile network for the browser as a proxy" · "the target is to run the browser on the always on".

```
site <-- TCP, mobile data only -- phone app <== one WebSocket, many connections ==> egress floor <-- Chromium (Always on)
                                  phone app <== live view: pictures out, taps in ==> desktop/ready-fill/live.mjs
```

- **The seam** is the egress floor's `agents`: every host that is not the night's own is reached through them, after the floor's Submit rule. A way out that fails is a 502, never our server's address.
- **The phone** opens ports 80 and 443 on public addresses only, checked again on the address it really reached, within a data limit (200 MB each time the form is opened). HTTPS stays encrypted from the floor to the site: the phone sees host names and sizes.
- **Nothing is switched on:** `READY_PHONE_NET` is off, and the site answers 404 for the relay.

## Before it is switched on (PR 2 and later)
- The owner's words in jobadabra's CLAUDE.md "Safety": today no line allows a phone as a way out.
- A data-use consent (the app's "Open the form" screen says it), limits and alerts. The one-time link and its cookie are the token; `READY_PHONE_NET` is the kill switch.
- The app must be open on the phone (iOS stops its connections in the background): this serves a person watching, not an unattended night.

## The app (PR 3)
- One tap in the e-mail's page, "Open in the Jobadabra app" (iPhone, both switches on), or a pasted link. The app checks that mobile data answers BEFORE it uses the one-time link, connects the relay, and only then shows the form.
- Its form is the site's own phone page (#818), in a web view with that form's cookie: one set of screens. The app adds the way in, a line saying whether mobile data is in use and how much, and Close.
- No mobile data: "Try again", or "Open without mobile data" (the form as in a phone browser, by our server's address).
- `jobadabra-form://` can be claimed by another app on the phone. Universal links end that and need the paid Apple account (enrolment blocked, 24 Dec 2026).
- The address is checked after the phone connects and before any byte of the page passes, not before: a name can be looked up over mobile data only by the connection itself. At most an empty connection reaches a carrier's inside address.

## Proof (24 Dec 2026)
An iPhone 17 Pro Max on Wi-Fi, a browser on a Mac on the same Wi-Fi: Cloudflare saw the phone's mobile address, not the Mac's. Not proven: our server on Cloudflare, an employer's form, a robot check.

## PRs
1. jobadabra-web #819: the wire format, the phone's end, the server's end, the floor's `agents`. Merged.
2. jobadabra-web #821: the relay through the Worker to a kept form, only while its person watches (owner, 23 Dec 2026: "While you watch"), switched off by `READY_PHONE_NET`. Merged.
3. Two halves, the site first. jobadabra-web: the phone that opened a form may bring its mobile data (`/api/ready/phone/net`), and the page offers the app. jobadabra-phone, its own repo (owner, 24 Dec 2026: "in the end, I want a separate github repo"): the app, iPhone only.
4. Switch-on: the owner's words in Safety and /privacy, then `READY_PHONE_NET`. The desktop pairing planned here is not needed: the e-mailed link signs the app in.

## Progress
- [x] 1/4 the phone network, switched off
- [x] 2/4 the relay to a kept form, switched off
- [x] 3/4 the phone app (site half, app half)
- [ ] 4/4 switch-on (the words are approved, 24 Dec 2026; a held form is only for a named test install on our own practice form, so the first run proves Cloudflare, not an employer's site)
