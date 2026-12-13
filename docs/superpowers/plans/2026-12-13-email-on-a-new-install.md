# E-mail on a new install, and Settings that say "Saved"

Owner, 13 Dec 2026 (Settings → Notifications): his own address was refused on a new install, the rows below then said "Add your e-mail address first." with nowhere to go, and "Can we use toast notifications … whenever I do save some settings in settings".

Why it was refused: one address is one account (`pro_accounts.email_hash`), and `PUT /api/account/email` refuses every install that is not already on it.

## Progress
- [x] 1/5 Site: `POST /api/account/email/join` mails a code to the address, `/join/verify` gives the asking install that address's mail (`api/pro-signin.js`). #717
- [x] 2/5 App: when the site says the address is taken, the app asks for the code by itself and shows one field for it. jobadabra#4661
- [x] 3/5 App: "Saved" or "Not saved" in a pop-up for every change in Settings and Profile; "Add your e-mail address first." leads to the field. jobadabra#4669
- [ ] 4/5 Site: two profiles on one address: the question after the code (use both, or stop the other), and whose mail each mail is (`shared/install-names.js`).
- [ ] 5/5 App: the "Confirm your e-mail" pop-up, and that question in it.

## Decisions
- A code, not a link: anyone can type another person's address, and one press on a link would attach a stranger's install to the account.
- Not "an address per install": the daily cap, the unsubscribe and the confirmation belong to the address.
- Two profiles on one address (owner, 13 Dec 2026): the person chooses "use both" or "stop the other". The choice goes with the code from that inbox, so a press alone stops nobody. A full account (3 installs) lists them and one must stop; an app from before 5/5 does not ask, and there the install that reported longest ago gives way. A Pro account keeps its own question, because a device there carries its credit.
- "From <profile> on <computer>" is in a mail only when its address has 2 or more installs. The site keeps the two names per install, and deletes them when that install is stopped.
- 4/5 and 5/5 work in any order: an older site ignores the app's new fields, and an older app never gets the question.
