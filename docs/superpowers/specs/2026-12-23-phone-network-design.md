# The browser on our servers goes out through the person's phone

Owner, 23 Dec 2026: "I want us to live stream a browser from our servers (cloudflare) to the user's mobile phone" · "and use the user's mobile network for the browser as a proxy" · "the target is to run the browser on the always on".

```
site <-- TCP, mobile data only -- phone app <== one WebSocket, many connections ==> egress floor <-- Chromium (Always on)
                                  phone app <== live view: pictures out, taps in ==> desktop/ready-fill/live.mjs
```

- **The seam** is the egress floor's `agents`: every host that is not the night's own is reached through them, after the floor's Submit rule. A way out that fails is a 502, never our server's address.
- **The phone** opens ports 80 and 443 on public addresses only, checked again on the address it really reached, within a data limit. HTTPS stays encrypted from the floor to the site: the phone sees host names and sizes.
- **Nothing is switched on** until PR 2: no file the night runs imports `ops/hosted/ready-fill/phone/`, and the image does not copy the folder.

## Before it is switched on (PR 2 and later)
- The owner's words in jobadabra's CLAUDE.md "Safety": today no line allows a phone as a way out.
- A short-lived token per person and run, a data-use consent, a kill switch, limits and alerts.
- The app must be open on the phone (iOS stops its connections in the background): this serves a person watching, not an unattended night.

## PRs
1. jobadabra-web: the wire format, the phone's end, the server's end, the floor's `agents`.
2. jobadabra-web: the relay through the Worker to a kept form, only while its person watches (owner, 23 Dec 2026: "While you watch"), switched off by `READY_PHONE_NET`.
3. jobadabra: the phone app in `phone/` (owner, 23 Dec 2026), iPhone first; it resolves and checks an address before it connects, and takes over `frames.mjs`, `allowed.mjs`, `phone-end.mjs`; the site then reads them from there), privacy and Safety words.
The phone page of jobadabra-web #818 (`api/ready-phone.js`: an e-mailed link, then a cookie for that one form) is the likely sign-in for the app; `net` should accept it in PR 3, which may make PR 4 unnecessary.
4. jobadabra: the desktop's "Connect your phone" (pairing), with its site route, and what it shows when the phone is away.

## Progress
- [ ] 1/4 the phone network, switched off
- [ ] 2/4 the relay to a kept form, switched off
- [ ] 3/4 the phone app
- [ ] 4/4 the desktop
