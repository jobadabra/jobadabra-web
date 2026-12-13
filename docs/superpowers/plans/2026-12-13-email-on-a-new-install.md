# E-mail on a new install, and Settings that say "Saved"

Owner, 13 Dec 2026 (Settings → Notifications): his own address was refused on a new install, the rows below then said "Add your e-mail address first." with nowhere to go, and "Can we use toast notifications … whenever I do save some settings in settings".

Why it was refused: one address is one account (`pro_accounts.email_hash`), and `PUT /api/account/email` refuses every install that is not already on it.

## Progress
- [ ] 1/4 Site: `POST /api/account/email/join` mails a code to the address, `/join/verify` gives the asking install that address's mail (`api/pro-signin.js`).
- [ ] 2/4 App: when the site says the address is taken, the app asks for the code by itself and shows one field for it.
- [ ] 3/4 App: "Add your e-mail address first." leads to the address field.
- [ ] 4/4 App: one short "Saved" pop-up for every Settings save, and the reason when a save fails, from one shared save path.

## Decisions
- A code, not a link: anyone can type another person's address, and one press on a link would attach a stranger's install to the account.
- Not "an address per install": the daily cap, the unsubscribe and the confirmation belong to the address.
- A full account (3 installs) that is not Pro drops the install that reported longest ago, without a question. A Pro account asks, because a device there carries its credit.
- 1/4 lands first; 2/4 needs it.
