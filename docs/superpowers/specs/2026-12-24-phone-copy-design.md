# The phone's locked copy

The iPhone app (`jobadabra-phone`) shows Focus, Jobs and Applying. Those lists live on the person's computer. The computer locks a copy and leaves it on our server, which cannot open it.
Owner, 24 Dec 2026: "Locked copy (Recommended)", "Both" (QR code and e-mail link), then "i approve" to the design. Code here: `api/phone-copy.js`. Addresses: the computer's under `/api/app/phone/`, the phone's under `/api/phone/`. Switch: `PHONE_COPY`: `off`, `owner` (the owner's install only) or `on`.

## Connecting
| Step | Who | What | Site |
|---|---|---|---|
| 1 | computer | shows a QR code: `jobadabra-form://connect#<link>.<qr secret>`. The QR secret never comes to the site | `POST link` |
| 2 | phone | makes its keys (one to lock for, one to sign with) and a random number; sends only their hash, the *pledge* | `POST ask` |
| 3 | computer | makes a new key pair **for this request** and sends the public one, the *hello* | `PUT phones {hello}` |
| 4 | phone | having the hello, shows its public keys and the random number, with a proof made with the QR secret | `POST keys` |
| 5 | both | the computer checks the pledge and the proof. Each makes the 6-digit number from: phone keys + random number + hello | none |
| 6 | computer | Allow: locks the copy's key for this phone | `PUT phones {lock, key}` |

- The site cannot swap a key unseen: it would have to choose its own before it knows the random number, so the two numbers agree once in a million tries.
- The hello must be new for every request, or that is no longer true.
- Allow becomes active only after the number has been on the screen for a moment. "They don't match" stands beside it, equally easy.
- The e-mail link (a later change) enters at step 2 without a QR secret: the number is then the only check, and it is enough. A link alone gives a phone nothing.

## Rules for the two apps
- **Copy:** AES-256-GCM, padded. Its number `n` rises with each copy; the phone refuses a lower one than it has seen.
- **After a disconnect** the computer makes a new key and sends the copy with `locks` for the phones that stay.
- **Presses** (Save, Dismiss): locked with the copy's key and signed with the phone's own signing key. The computer takes one only from a phone it allowed, only Save or Dismiss, only for a job it knows, and each id once: it remembers the ids for longer than the 14 days a press can wait here.
- **Deleting** (`DELETE phones?id=`, `DELETE all`, `DELETE me`) may be asked again at any time and works while the switch is off. An app that cannot reach the site tries again until it is done, and says which of the two it is.
- `410 disconnected` tells the phone to delete its key and its lists. Any other answer does not.
- "Delete everything" in the desktop app calls `DELETE /api/app/phone/all`. **Always on off does not**: the copy is the computer's own (owner, 24 Dec 2026). `DELETE /api/hosted/data` serves both buttons, so it leaves the copy alone.
- No title, company or description in a log, an error report or a push message, in either app or here.

## Live from Always on
Owner-approved design, 30 Dec 2026: the phone shows live only what our servers already know. `GET /api/phone/live` (allowed phone only, same switch), code `api/phone-live.js`. It writes nothing about the search or the mail (only, as every phone call does, when the phone was last seen).

| Part | What goes | When |
|---|---|---|
| `jobs` | at most 100 found jobs that arrived after the computer's last copy, or up to 30 minutes before it (the phone drops one whose link its copy holds); an expired copy counts as none: title, company, place, work mode, fit, posting link | Always on is on |
| `mail` | at most 50 meanings not yet taken by the computer: kind, company, role, the short line, interview time | Gmail is read on our servers; else `null` |
| `searched`, `paused` | last successful search, whether the search is paused (how old the computer's lists are is the copy's own date) | with the above |

- `{on: false}` when Always on is off or was never on. The locked copy stays.
- Never a mail's sender or subject, a lead's contacts, or a job's description.
- The phone and the account are checked again after the reads, so a disconnect or a switch-off meanwhile gives nothing.
- The phone's read is not app contact: it does not keep the 14-day pause away.

## Progress
- [x] 1/2 The site route (`api/phone-live.js`).
- [ ] 2/2 The iPhone app (`jobadabra-phone`): "New from Always on" in Jobs and Focus, the Mac-away note in Applying. Screens need the owner's yes.

## Which computer
- Every call of the computer needs its install key **and** the secret it registered (`shared/install-proof.js`), whatever `PROOF_GATE` says: `mustProve` in `shared/proof-gate.js`.
- `403 register`: the app registers and asks once more. `403 other-computer`: another computer registered this install, so asking again does not help and the app must say so. `503 later`: we could not check just now.
- Deleting needs the key alone: a computer that lost its secret can still end everything.

## Limits
| What | Limit |
|---|---|
| Phones per computer | 3 |
| The code, and a request nobody allows | 10 minutes |
| The copy | one, 1.5 million characters locked; deleted 30 days after the last one came |
| Presses waiting | 500, for 14 days |
| A phone not seen | 90 days, then disconnected |
