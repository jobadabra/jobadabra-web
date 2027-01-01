# Switching on the account's store for the owner

Written 31 Dec 2026. **Nobody runs any of this without the owner's word, and only the owner types a secret.** Spec: `2026-12-30-server-store-design.md`.

## Before step 1

| Must be true | Why |
|---|---|
| The account change (sign-in and linking) is live | no personal data goes in before it |
| Taking back the "store" yes deletes the whole store in the same request (`api/store-consent.js`) | no data is held without a yes |
| "Delete everything" in the app also deletes the store | otherwise it says "deleted" and is wrong |
| The consent screen exists in the app, with the new words (one yes; the Profile and search settings are stored as written), approved by the owner | nothing can be stored without a recorded yes |
| The PRs for refusals and consent, and for the phone read (if the phone is wanted), are merged | the routes |
| **Must be out first** (PR numbers added as they open) the app calls the upload, asks the store question and offers "Allow" for a phone (session "App errors from Sentry", PR: not open) | without them steps 6-8 cannot happen |
| **Must be out first:** a control that takes the yes back (session "Jobadabra GitHub organization projects download", PR: not open) | the undo of step 7 and "Remove the data too" need it |
| **Must be out first:** the app release that switches `JOBADABRA_SERVER_STORE` on, kept unmerged until you say (session "App errors from Sentry", PR: not open) | the owner cannot set it; without it the app does nothing |
| An up-to-date `jobadabra-web` checkout; in `workers/www`, `npx wrangler@4 whoami` names your account (else `npx wrangler@4 login`) | every step below runs from there |
| `npx wrangler@4 r2 bucket list --jurisdiction eu` shows `account-files` and `account-keys` | the store's EU buckets |
| **Hard condition:** the server writes nothing of its own into the store (no finds, no results) until the computer's pull is released (`2026-12-31-server-store-pull.md`) | what only the store holds cannot be fetched before an erase |
| The two-account test (`test/unit/api/store-two-accounts.test.js`, added by #900, which must be merged) is green: two accounts never reach each other's store | checked on the code that is deployed |
| **No opening to anyone but the owner without a separate security review** | one person must never reach another's data |
| Before others: people on Always on who never update have their Profile stored already; and a lawyer looks at the one consent | open points in the design |

**Do not switch the store on for anyone** before the release with "any computer of the account may answer for a claim" is out (without it a "No" can race a retry into two permits, and a dead computer's unproven Send cannot be settled).

## Steps

Run `wrangler` from `workers/www`.

Your install number: the app's Send feedback window, under "Always sent", "install id".

| After step | You see |
|---|---|
| 1-5 | nothing on the Mac or the iPhone |
| 6 | the consent question on the Mac |
| 7 | nothing new on the iPhone (it is not allowed yet: the locked copy as today) |
| 8 | the iPhone's lists with "Updated ... ago", also with the Mac asleep |

| # | Do | Check | Undo |
|---|---|---|---|
| 1 | For `STORE_KEK`, `VAULT_KEK`, `SENT_KEY`, three different random values of 32+ characters: make it in the password manager, **save it first**, then `npx wrangler@4 secret put <NAME> --name www` and paste | `npx wrangler@4 secret list --name www` names all three (values never show) | `npx wrangler@4 secret delete <NAME> --name www`, only while nothing is stored |
| 2 | Find the account: `npx wrangler@4 d1 execute www-stats --remote --command "SELECT account FROM pro_devices WHERE install = '<your install number>'"`, then `secret put STORE_OWNER_ACCOUNT` with that id | listed by `secret list`. **The query returns exactly one row** (none: sign in on the Mac first; this is also the check that the account change works for you) | `secret delete STORE_OWNER_ACCOUNT` |
| 3 | `npx wrangler@4 d1 migrations list www-store-records --remote` | nothing left to apply: the release applies them itself, before it deploys (checked 31 Dec 2026: `0002` was applied a minute after its merge). `0003` and `0004` must be in `d1_migrations` before step 5 | none needed |
| 4 | PR: `STORE_SECRETS_SAVED = "yes"` in `wrangler.toml`; merging deploys | the Website release is green | PR back to `"no"`: no new account keys are made |
| 5 | PR: `STORE = "owner"`; merging deploys | without signing in, `curl -s -o /dev/null -w "%{http_code}" -X POST https://www.jobadabra.top/api/store/sync` answers `401` (it was `404`). **Only if the phone-read PR is merged:** `.../api/phone/store` answers `410`: `curl -s -o /dev/null -w "%{http_code}" https://www.jobadabra.top/api/phone/store` (without it there is no such route, so skip this check). `503` from either means a binding or a secret is missing | PR back to `"off"` |
| 6 | **First** install the app release that shows the screens, **then** a PR: `VERSIONS` `store: 3` (`shared/store/consent.js`) | the app shows the consent question | PR back to `0`: every yes stops counting |
| 7 | Say yes in the app, let it upload | `SELECT kind, version, COUNT(*) FROM store_consents WHERE withdrawn_at IS NULL GROUP BY 1, 2` on `www-store-records` shows your yes; (the app has no "up to date" screen) | take the yes back in the app |
| 8 | Allow the iPhone for the account's copy (`PHONE_COPY` is already `owner`) | the phone shows Jobs with the Mac asleep. After a refusal the phone asks again only after 10 minutes: wait, or close and reopen the iPhone app | remove it in the app |

Until step 6, nobody can say yes, so steps 1-5 store nothing.

## If every Send is refused as "later"

Nothing can check the first `SENT_KEY`: the first claim pins whatever is set. So paste the saved value, do not retype it. `npx wrangler@4 tail www` shows the reason at the next press, after `send not claimed:`.

| It says | Do |
|---|---|
| `SENT_KEY is not the one the sent ledger was made with` | `secret put SENT_KEY` with the value from the password manager. If that is not the pinned one: **only while** `SELECT COUNT(*) FROM sent_jobs` on `www-store-records` is 0, `DELETE FROM sent_key`, and the next claim pins the current value. With rows there, emptying it forgets what was sent: decide first |
| `no such table: sent_key`, or `no column named attempt` / `call` | apply the record migrations (step 3): the release's step for them may fail without stopping it. It applies them before the deploy, so otherwise there are no minutes where the code runs without them |

## Going back

| Want | Do, in this order |
|---|---|
| Stop using it, keep the data | `STORE = "off"` |
| Remove the data too | **first** delete the store from the app (taking everything back), **then** `STORE = "off"`: deleting needs the route on |
| After the data is gone | secrets may be deleted |

A store that has been opened refuses older code (503 `later`): do not roll the Worker back below the release that added its last store migration (`shared/store/schema.js`).

**Never delete or replace a `*_KEK` while anything is stored:** what it wrapped cannot be opened again.
