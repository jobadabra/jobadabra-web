# Switching on the account's store for the owner

Written 31 Dec 2026. **Nobody runs any of this without the owner's word, and only the owner types a secret.** Spec: `2026-12-30-server-store-design.md`.

## Before step 1

| Must be true | Why |
|---|---|
| The account change (sign-in and linking) is live | no personal data goes in before it |
| Taking back the "store" yes deletes the whole store in the same request (`api/store-consent.js`) | no data is held without a yes |
| "Delete everything" in the app also deletes the store | otherwise it says "deleted" and is wrong |
| The consent screens exist in the app, showing the approved words | nothing can be stored without a recorded yes |
| The PRs for refusals and consent, and for the phone read (if the phone is wanted), are merged | the routes |
| **Hard condition:** the server writes nothing of its own into the store (no finds, no results) until the computer's pull is released (`2026-12-31-server-store-pull.md`) | what only the store holds cannot be fetched before an erase |

## Steps

Run `wrangler` from `workers/www`.

| # | Do | Check | Undo |
|---|---|---|---|
| 1 | For `STORE_KEK`, `VAULT_KEK`, `SENT_KEY`, three different random values of 32+ characters: make it in the password manager, **save it first**, then `npx wrangler@4 secret put <NAME> --name www` and paste | `npx wrangler@4 secret list --name www` names all three (values never show) | `npx wrangler@4 secret delete <NAME> --name www`, only while nothing is stored |
| 2 | Find the account: `npx wrangler@4 d1 execute www-stats --remote --command "SELECT account FROM pro_devices WHERE install = '<your install number>'"`, then `secret put STORE_OWNER_ACCOUNT` with that id | listed by `secret list` | `secret delete STORE_OWNER_ACCOUNT` |
| 3 | `npx wrangler@4 d1 migrations list www-store-records --remote` | nothing left to apply (the deploy applies them) | none needed |
| 4 | PR: `STORE_SECRETS_SAVED = "yes"` in `wrangler.toml`; merging deploys | the Website release is green | PR back to `"no"`: no new account keys are made |
| 5 | PR: `STORE = "owner"`; merging deploys | without signing in, `curl -s -o /dev/null -w "%{http_code}" -X POST https://www.jobadabra.top/api/store/sync` answers `401` (it was `404`). **Only if the phone-read PR is merged:** `.../api/phone/store` answers `410` (without it there is no such route, so skip this check) | PR back to `"off"` |
| 6 | PR with the app release that shows the screens: `VERSIONS` `store: 1`, `sensitive: 2` (`shared/store/consent.js`) | the app shows the consent question | PR back to `0`: every yes stops counting |
| 7 | Say yes in the app, let it upload | `SELECT kind, version, COUNT(*) FROM store_consents WHERE withdrawn_at IS NULL GROUP BY 1, 2` on `www-store-records` shows your yes; the app says it is up to date | take the yes back in the app |
| 8 | Allow the iPhone for the account's copy (`PHONE_COPY` is already `owner`) | the phone shows Jobs with the Mac asleep | remove it in the app |

Until step 6, nobody can say yes, so steps 1-5 store nothing.

## Going back

| Want | Do, in this order |
|---|---|
| Stop using it, keep the data | `STORE = "off"` |
| Remove the data too | **first** delete the store from the app (taking everything back), **then** `STORE = "off"`: deleting needs the route on |
| After the data is gone | secrets may be deleted |

**Never delete or replace a `*_KEK` while anything is stored:** what it wrapped cannot be opened again.
