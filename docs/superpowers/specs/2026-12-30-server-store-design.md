# Server store: one private database per account

Owner approved the design on 30 Dec 2026: one SQLite Durable Object per person, files in R2, a separate key vault, Notion optional, the Mac syncs, the iPhone reads live. This spec is how. **Nothing here is live.** Questions only the owner can answer are in the last section.

| Build step | What | Switch |
|---|---|---|
| 1 | Privacy words, consent, database, vault | all off |
| 2 | Sync from the Mac, the owner's account first | `STORE=owner` |
| 3 | The live iPhone, read only, then the files and the full restore (order changed by the owner, 31 Dec 2026, relayed by the Coordinator session) | owner's word |
| 4 | The server prepares, sends nothing, compared with the Mac | owner's word |
| 5 | The server sends, the owner first | owner's word |

No personal data goes into the store before the current account and restore changes are live.

## Where data lives

| Place | Holds | Never holds |
|---|---|---|
| D1 `www-stats` | accounts, schedules, billing | CV, answers, job titles, companies or links |
| D1 `www-store-records` (new, EU; binding `RECORDS`, migrations `ops/db/record-migrations`) | consent records, the sent ledger (job numbers only) | the same |
| Durable Object `AccountStore`, one per account | the records below, the vault table, the send claims | files, keys |
| R2 `account-files` (new) | files, each encrypted | file names, keys |
| R2 `account-keys` (new) | each account's two wrapped keys | data |

The object's name is the account id (`pro_accounts.id`). A route takes that id **only** from the sign-in proof, never from the request.

## Database

Tables follow the app's store (`jobadabra: src/stores/base.py`, `sqlite.py`), so one record means the same thing on both sides.

| Table | Looked up by (not encrypted) | Encrypted `data` |
|---|---|---|
| `applications` | id, hash of job link, stage | the whole record |
| `sections` | app id, hash of name | name, Markdown (kit, prep, answers for this job) |
| `files` | app id, hash of name | name, content type, R2 id, size |
| `events` | id, app id, kind, hash of source id | the whole record |
| `matches` | hash of job link, status | the whole record |
| `interviews` | id, app id | the whole record |
| `insights` | id, day, category | the whole record |
| `employers` | id, hash of name, active | the whole record |
| `agent_runs`, `cron_runs` | id, ats, kind, started at | the whole record |
| `texts` | name (`profile`, `answers`, `knowledge`) | Markdown |
| `documents` | hash of name | the person's own files, of no job (`cv.pdf`, `cv/cv.json`, `cv/style.css`, `cv/assets/…`, `cover-letter/letter.json`): name, type, R2 id |
| `settings` | name (`search`, `boards`, `preferences`, `sending`, `prepare_inputs`) | JSON |
| `sends` | hash of job link | state, who, when |
| `vault` | name (`gmail`, `notion`, `ai`) | the secret, under the **vault** key |

Every record table also has `rev` (the account's change number), `writer` (`mac`, `server` or `phone`: who wrote it last) and `deleted` (tombstone: `data` emptied).

| Matter | Rule |
|---|---|
| Migrations | a list, never edited once shipped, applied in one transaction when the object starts; version kept in `schema_migrations` (Durable Objects have no `PRAGMA user_version`) |
| Value size | Cloudflare's limit for one value or row is **8 MB** (2 MB is D1's). We refuse a record over **1 MB**; longer text (a run's log) is cut, a larger thing goes to R2 |
| Found jobs | the newest and best 1,000, as today |
| Size per account | about 20 MB; the object's limit is 10 GB |

## In the EU

| What | Where |
|---|---|
| Durable Objects, `account-files`, `account-keys` | pinned to the EU from the first one made (`shared/store/place.js`; `jurisdiction = "eu"` on each bucket; guard `test/guards/store-eu.test.js`). It cannot be changed later |
| D1 `www-store-records` (consent records, `sent_jobs`) | made with the EU jurisdiction on 31 Dec 2026 (read back: `eu`, no tables). Owner's yes, 31 Dec 2026, relayed by the Coordinator session |
| D1 `www-stats` (accounts, billing) | runs in western Europe, **not** pinned: a D1 jurisdiction can be set only when the database is made |
| Buckets and databases | made 31 Dec 2026, all empty and `eu`: `account-files`, `account-keys`, `www-store-records-staging`, `account-files-staging`, `account-keys-staging` (owner's yes, relayed by the Coordinator session) |
| Work on the data | the pin is about where it is stored (and where the object runs); a Worker answering a request may run elsewhere |

### The EU check

Done once before the owner's own data goes in. Actions → Release · Website staging → Run workflow, tick `store_check`. It uses a made-up account, computer and job on staging, and sets no secret by hand.

| Step | Proves |
|---|---|
| One store is made with one made-up job | staging can make one |
| The running object reports its own jurisdiction (`ctx.id.jurisdiction`) | it is `eu`, read from the object, not from the code that asked |
| The yes is taken back | the store is deleted and no longer answers |
| A yes again | a new store id, no job: the old one is gone |
| The two staging buckets are listed with `--jurisdiction eu` | files and keys are in the EU |

The records database reports `eu` by itself (Cloudflare, read 31 Dec 2026). Run the staging workflow once more without the tick to shut the store there again.

Answers to private form questions are never stored (below).

## Sensitive details: one yes, no check

*Replaced on 31 Dec 2026, owner* (relayed by the Coordinator session): the Profile check, the check of the search settings, the separate `sensitive` consent, its texts A, B and C, and the 30-day rule for computers that never update are dropped.

| Now | Rule |
|---|---|
| Consent | **one**, kind `store` (new words are version 2; version 1 was never shown). The screen says the Profile and search settings are stored as written |
| Profile and search settings | kept as written; the server asks for no mark |
| Answers to private form questions | stay on the computer, **never stored**: the server refuses `texts.sensitive` always (`not kept`) |
| Taking the yes back | the whole store is deleted in the same request (keys, database, files); `503 later` if it cannot, and asking again finishes. Only the consent record and the sent ledger (`sent_jobs`) stay. Any proven computer of the account may do it |

`GET/PUT/DELETE /api/store/consent` records and takes back the yes (install key and computer secret).

| Open before anyone but the owner gets this | |
|---|---|
| People on Always on who never update | their Profile is stored there already, without having seen the new words |
| A lawyer's look at the consent | a Profile may hold health and other special-category data, under one general yes |
| The words | the `store` words and the privacy page need the sentence about the Profile and search settings; the owner approves them before they ship |
| A separate security review | no opening to other people without one |

## A store started again

Taking the yes back deletes the store; saying yes again makes a new one, with a new random id (`store`, in every sync and phone answer).

| | Rule |
|---|---|
| A computer | remembers the id it said yes to and sends it with each sync. Another id: `409 {error: "store changed", store}`, nothing is taken in or handed out. The app then says "The copy on our servers was started again from another computer" and lets the person choose |
| A server fill | keeps the id it started on and passes it (`known`) at each step and with its claim; `409 store changed` or `403 no consent`: it stops without sending. How a Send ended is always recorded |
| A phone | remembers it too; its permission is deleted with the store, and only a trusted computer it is connected to can give it again |

## What someone with only the person's mailbox can do today

For the security review, before anyone but the owner gets the store. No new mechanism now.

| Can | Limits and notices |
|---|---|
| Restore: profile, search settings, found jobs, CV, letters, ordinary answers, history | once per mailed code, within 15 minutes; up to 5 codes a day to the address. Mailed **to that same mailbox**, so they can delete it; also shown in the app on the person's other computers (while Always on) |
| Delete the whole store, from any computer signed in by a mailed code | mailed to that same mailbox |
| Start a new, empty store and be its trusted computer | the person's computers are refused (`store changed` / `taken`); nothing of theirs flows into it |

They cannot: read or write the existing store by sync, read the vault, or give a phone of another computer the new store.

## Security review before anyone else gets the store (31 Dec 2026)

Read from the merged code (site `main`, app `main` with #5522 and #5523), not from this design. **Proved**: a test in this repository (`test/…`) or the app's (`desktop/test/…`). **Fix**: to be done before anyone but the owner. **Owner**: open, the owner decides before other people; none blocks the owner-only start. Takeover (#914) and restore are not merged and get their rows with their own PRs.

| Who or what | What holds, and what does not | Status |
|---|---|---|
| Another account | cannot sync, read a file, answer the consent, erase or give a phone for someone else; each account's data and files open with its own key only | Proved: `store-two-accounts`, `store/keys` "a record and a file are sealed" |
| A second computer with a copied profile (install key and device secret) | cannot read or write the store: it has another writer id | Proved: `store-sync` "two computers from one export"; app `store-writer` |
| The same, or a stolen install key and device secret | **can delete** the store (taking the yes back needs no writer) and take a phone's view away; cannot read. An app export "with keys" holds both in plain text; its screen says to keep the file private, not that it can act as the computer. Smallest fix proposed below | Proved: `store-consent`, `store-phone`. open: owner decides before other people |
| A stolen device secret **and** this computer's machine id (malware on it) | is that computer: reads and writes all | open: owner decides before other people |
| A cloned disk image (same machine id and secrets) | two computers are one writer (seen in the code, not tried) | open: owner decides before other people |
| A computer after another one deleted the store and agreed again | the site refuses a computer that names the old store (`store changed`), but **the app never names it**, so the old writer can fill the new store | Fix (app) |
| An app with nothing new to send | marks its copy current without asking the site, so it does not learn that it may no longer write | Fix (app) |
| A phone after its permission is taken away | gets nothing from the next read on. Lists already shown stay on its screen until it next reaches the site | Proved: `store-phone` "taking the view back…"; the app's phone keeps them in memory only |
| The mailbox thief | see "What someone with only the person's mailbox can do today": can delete the store and start an empty one; cannot read it through these routes. Restore and takeover change this | open: owner decides before other people |
| Our own staff | the keys are Worker secrets: whoever can deploy the Worker can read everything. The server must read the data to prepare applications, so it is not end-to-end locked | open: owner decides before other people |
| Workers logs | the store's code logs only error messages; request bodies are not logged. A file's name and writer went to the account's object in a header, which the logs keep | Proved after this fix: `store-file` "nothing about a file or its writer rides in…" |
| The app's logs, Sentry, telemetry | reason words, status and counts; an unexpected error's message cut to 120 characters. No bodies or headers | Seen in the code; no test. open: owner decides before other people |
| What the push holds beyond the person's own typing | a Focus row's link can point at a Gmail message; titles, companies and next steps can come from mail. The server can read them, unlike the phone's locked copy. **The approved words do not clearly cover this**: they name profile, CV, letters, answers, jobs and applications, not e-mail or Focus | open: owner decides before other people |
| `STORE_KEK` lost or wrong | nothing opens and nothing is written over; deletion still works. **Lost for good means the server copy is lost**; the computer keeps its own | Proved: `store/keys` |
| `VAULT_KEK` lost or wrong | the same, for the vault; nothing calls it yet. Before it does: two saves at once can drop each other's secret | Proved: `store/vault`. Fix (the race) |
| `SENT_KEY` changed or wrong | every job would have looked never sent. Now nothing is claimed | Proved after this fix: `store/sent` "another SENT_KEY" |
| `SENT_KEY` lost | no job can be claimed until the sent ledger is emptied, which forgets what was sent | open: owner decides before other people |
| Changing a key (rotation) | there is no way to rotate any of the three | open: owner decides before other people |
| Backups and "delete" | the database can be rewound 30 days, but its key is destroyed first, in a bucket with no versions, so an old copy does not open. The consent record and the coded sent-jobs rows stay | Proved: `store/keys` "after deletion an older copy"; `hosted-delete-store` |
| Deleting while a push or an upload runs | one at a time in the account's object; the push cannot rebuild what was deleted | Proved: `store-sync` "a sync overtaken by a deletion" (an upload waits in the same line) |
| One request too big | refused: 4 MB and 200 changes a push, 10 MB a file | Proved: `store-file` "over its limit" |
| A flood, or an account filling the store | **no limit per account** on requests, files or bytes (the gate only records) | Fix |
| The server's side of a Send, and a computer's claim | the merged store does not answer them: with the store on, a Send that names its job would be refused "later". The app names no job yet | Fix (before the app sends `urlKey`) |

**Proposed smallest fix for deleting with stolen keys (not built).** A deletion asked by the computer that writes stays immediate. One asked without its writer secret stops all reading and writing at once, deletes after 7 days, and mails the person; the writing computer can cancel it. An export "with keys" cannot make that writer secret (it needs the machine's own id). The price: someone deleting from a new computer waits 7 days unless they take the copy over first, and the privacy text has to say so.

## Files in R2

| Item | Name in `account-files` | Kept |
|---|---|---|
| CV (each version), its data, photo, design | `<hash of account>/<random id>` | until replaced or deleted |
| Tailored CV, cover letter | same | with its application |
| Proof of a sent application | same | with its application |
| Engine cache (`state.tgz` after the move) | `<hash of account>/engine-state` | rebuildable; replaced each run |

Each object: 1 format byte, 12-byte random IV, AES-256-GCM. The account and the object name are bound in as additional data, so an object moved elsewhere does not open. At most 10 MB a file.

Built, off with the store: `POST /api/store/file` (keep, get, delete; a file's record is written only there). The same application and name replaces the file.

**Open:** a CV file is stored as it is; the check reads the Profile's text, not files.

## Keys

| Key | What it is | Where |
|---|---|---|
| `SENT_KEY` | keys the sent ledger's job hashes (below) | Cloudflare secrets |
| `STORE_KEK`, `VAULT_KEK` | Worker secrets (**the owner sets them**, 32 random bytes each) | Cloudflare secrets |
| Data key, per account | random 256 bits: records, files, the lookup hashes | `account-keys/<hash of account>/data`, wrapped by `STORE_KEK` |
| Vault key, per account | random 256 bits: the vault only | `account-keys/<hash of account>/vault`, wrapped by `VAULT_KEK` |

**Why the wrapped keys sit in R2.** A Durable Object can be rewound 30 days (point-in-time recovery) and so can D1 (Time Travel). A wrapped key kept in either could be brought back after deletion. R2 has no versions and no rewind, so a deleted key object stays deleted.

### Setting the secrets (the owner; save first, set second)

A Worker secret can never be read back, and a lost KEK makes everything under it unreadable for good. So each value is saved **before** it is set; never pipe a generator straight into `secret put`.

| Step | For each of `STORE_KEK`, `VAULT_KEK`, `SENT_KEY` (three different values) |
|---|---|
| 1 | Make a random value of at least 32 characters in the password manager (or `openssl rand -base64 32`, copy it, then close that terminal window) |
| 2 | Save it there under the secret's name |
| 3 | `npx wrangler@4 secret put <NAME> --name www`, and paste the saved value when asked |

After that, the owner confirms the values are saved and `STORE_SECRETS_SAVED` becomes `"yes"` in `workers/www/wrangler.toml` (a change the owner merges). Until then `shared/store/keys.js` makes no account key, so nothing can be written. A KEK is never replaced without re-wrapping the key objects; `SENT_KEY` is never replaced.

| Deleting an account's store | Order |
|---|---|
| 1 | delete the two key objects (from here, no old copy of the database or of a file can be read) |
| 2 | `deleteAll()` on the Durable Object (`sent_jobs` in `www-store-records` stays) |
| 3 | delete the account's R2 files |

A step that fails answers an error, never "deleted"; asking again finishes it.

| Cost of encrypting inside the database | Effect |
|---|---|
| No SQL search or sort by title, company, fit, date in `data` | the object decrypts and filters in memory; at a few thousand rows that is milliseconds |
| Lookup by job link, name, source id | works through keyed hashes (HMAC with a key derived from the data key) |
| Readable without a key | random ids, stage and status words, kind, day, change numbers, the number of rows and their sizes |

Changing a KEK re-wraps the key objects; no record is rewritten. The wrapped key carries the KEK's version.

This is **not end-to-end encryption**: our server can read the data, because it has to search, prepare and send with it. From step 3 the phone's locked copy (which our server cannot open) ends.

## The vault

| Secret | Used by |
|---|---|
| Gmail connection (Truto tenant and account) | reading mail on the server |
| Notion token | writing the optional copy |
| The person's own AI key | AI calls for that account |

A container never gets a secret. It asks the Worker with its one-run token, and the Worker makes the call (as Gmail reading works today). This holds for the AI key too. Each AI call carries its real step name (`kit`, `tailor`, `job_cover_letter`, …), so a Pro account gets the model chosen for that step.

- Only `shared/store/vault.js` reads `VAULT_KEK`. No route returns a secret; a route can say only *connected or not, since when*. Guard tests check both.
- The vault is never in sync, export or restore.
- It shares the `www` Worker with every route, so this is a code rule, not a wall. A separate Worker holding `VAULT_KEK` would be a wall; decide before other people's Gmail goes in (step 3).

## Trusted computers

### Which computer is writing (31 Dec 2026)

An export "with keys" moves the install number and the device secret to a second computer, so those two cannot say which computer is calling. The store therefore knows the one writer by **its own id and secret**, made on each computer for the store only and never exported.

| | |
|---|---|
| Sent on | `POST /api/store/sync`, `POST /api/store/file`, `PUT /api/app/phone/store` with `allow: true`: `x-store-writer` (32 hex) and `x-store-writer-secret` (64 hex) |
| Kept | the id and the secret's hash, in the account's store |
| Becomes the writer | the first computer to sync after the yes |
| Another computer, a wrong or missing header | 409 `{ok: false, error: "taken"}`: nothing is read or written |
| Changes only by | takeover with the mailed code (restore's verify takes the same two headers, and the permit is that writer's alone) |
| Needs no writer | taking the yes back (`DELETE /api/store/consent`), "Delete everything" and turning Always on off (`DELETE /api/hosted/data`), removing a phone, a phone's own read, the server's own writes |
| Needs the writer | also the store's own erase, `POST /api/store/sync {erase: true}`: a second computer deletes through the two routes above |
| Two copies before either syncs | the first to sync wins; the other one gets `taken` and can take over |


Using the store needs the install key **and** the computer's own secret (`shared/install-proof.js`), whatever `PROOF_GATE` says.

| Computer | Can | Cannot |
|---|---|---|
| Signed in with an e-mailed code only | restore of profile, search settings, found jobs, CV, letters, ordinary answers and history | the vault (Gmail, Notion, AI key), sensitive answers, sending rules, sending, Gmail results |
| **Trusted** | all of the above | read a vault secret back |

The computer that creates the store is trusted.

*Changed on 31 Dec 2026 by the Coordinator session under the owner's standing instruction (as relayed), and reported to the owner; the owner can turn it back.* The recovery code and the approval from the iPhone are replaced by one action. A phone is linked to one computer today, not to the account; that change comes with step 3.

### Use this computer from now on

Offered after a restore. **Not built; built switched off.**

`POST /api/store/takeover`, the gates of `/api/store/sync` (switch, proven computer, owner's account, a current yes) and a mailed code verified by this computer in the last 15 minutes. In one turn of the account's object:

| | |
|---|---|
| Trust | moves to this computer; the one before is no longer trusted |
| Store id | a new one. The computer before stops at `409 store changed`; a server fill stops before its next step and before Send |
| Phones | every permission ends |
| Mail | one (below) |
| Answer | `{ok, store}` |

| Rule | |
|---|---|
| One takeover per mailed code | a code already used for one is `403 {error: "sign in"}` |
| A repeat by the computer that already holds it | `{ok, store}` with the same id; nothing removed, no mail |
| Nothing to take (no store yet) | refused; the first sync makes the store |

**What it keeps and removes.** It reaches nothing a restore does not already give. One list in the code names every table and key as *handed over* or *removed*; a test fails on any new one until someone decides.

| Kept | Removed in the same turn |
|---|---|
| applications, matches, files, documents, the Profile, answers, search settings, boards, preferences, what preparing needs, the sent history (and the ids of pushes already applied) | the vault (rows and its key), sending rules, events (mail results), conflict copies, the phone lists, phone permissions |

The computer makes the removed things again where it can.

**On the screen, before the button:** "Gmail, Notion and your AI must be connected again, and mail results found while your computer was off may have to be read again."

**On the computer it was taken from** (never an automatic pull): "Changes made on the other computer will be copied here. If that was not you, start the copy again from this computer." Two buttons: take it back (the same action), or delete the copy and say yes again.

**With no new computer to restore on**, or if this fails: delete the copy and start it again.

### Two mails

**Still to build with restore (1 Jan 2027):** the app has no button for taking the copy over, so the second mail names none (its approved sentence stays). The mail can name the button once the app has it.

| When | Subject | Text |
|---|---|---|
| The store is deleted, also by the person's own "Delete everything" or turning Always on off | Your copy on Jobadabra was deleted | "The copy of your data on our servers was just deleted, from {computer}. If you did this, there is nothing to do. If you did not, someone may be able to read your e-mail: change its password. What is on your own computer is not affected." |
| Taken over | Another computer now uses your copy on Jobadabra | "{computer} now uses your copy on our servers, after a code sent to this address. Your other computer and your phone have stopped using it. If this was you, there is nothing to do. If not, change your e-mail password first, then open Jobadabra on your computer." |

No computer name known: "from one of your computers" / "A computer now uses…". A copy no computer ever wrote to is not mailed about.

The words go to the owner before they ship. Sign-in by mailed code gets its own security review before anyone but the owner gets the store.

## What the server prepares (step 4)

| Read | Written on the application |
|---|---|
| `texts`, `matches`, `documents`, `settings.prepare_inputs` (made by the Mac whenever the facts change, so the server does not parse the CV again) | stage, next step, cost, readiness, the kit section, tailored CV and letter (same names as on the Mac) with their JSON, and `prepared`: state (`ready`, `waits`, `skipped`), reason, by, inputs version, when |

**Standard answers for a hosted run come only from the store's `texts/answers`** (and `settings.prepare_inputs`). The Mac has already filtered both: `contentOf` (`desktop/lib/store-own-answers.js`) and `aboutYou(..., {forStore: true})`, each by `sensitiveForStore` (`desktop/lib/question-verdicts.js`). The site cannot repeat that check, so it writes no second filter and reads no other copy. (Names from the branch that builds the upload, not yet in `main`.)

`prepared` is a new application field: it goes into the app's `APPLICATION_FIELDS` and every adapter with step 4.

## Sync with an offline Mac

| Step | Rule |
|---|---|
| Change log | every write gets the next `rev`; a delete is a tombstone with a `rev` |
| Pull | "everything after `rev` N", in pages; N = 0 is a full restore |
| Push | changes with `opId`, the fields changed, **their old values** (`was`) and the `rev` they were made from; a repeated `opId` does nothing (`shared/store/sync.js`) |
| Untouched field | merged: the server's value still equals `was`, so no per-field history is kept |
| Same field changed on both sides | the server's value stays; the losing value is kept in `conflicts`, which the person can read |
| Edit of a record deleted meanwhile | not brought back; the edit is kept in `conflicts` |
| Which change is newer (a job's stage, a match's status) | an op may say how long ago the person set it (`age`); a kept one is answered with `theirs` and its age, `null` when no person's time is known, `locked` when it would undo a Send. The computer decides whether to push again; no two clocks are compared |
| Delete against a newer edit | refused; the Mac gets the current record |
| Two Macs | the same rules; each keeps its own N |
| **The server never writes over the person** | a server write names the `rev` it was made from and is refused whole if the record has moved; it also leaves alone a letter or file the person wrote (`source: you`) |
| **Sent is never undone** | while a job has a `sends` row that is not "failed before Send", no push may move it back to an earlier stage, clear its applied date or delete that row |

The Mac keeps working without a connection and pushes when it has one.

## Sent history by account

Today the attempt record is per install. Here, **before any Send** (by the server or the Mac), the sender claims the job:

| State | Meaning | Can another claim? |
|---|---|---|
| `claimed` | someone is about to press Send | no |
| `sent` | proven sent | never |
| `unknown` | pressed, outcome not proven | never by itself; the person decides |
| `not_sent` | the person answered "No": only their own Send may claim it again (`claimed_by_person`), never a server or automatic one, also after a press of theirs that did not happen | the person's own Send |
| `failed_before_send` | nothing was pressed | yes |

One claim is one insert into `sends` inside the account's object, which handles one request at a time.

**Without a standing yes nothing new is written about a job (31 Dec 2026),** whatever an app sends: after the copy was deleted, a late word only closes a claim that is there, a new Send claims nothing and is not held up, and a job proven sent is still refused. The lock's own row for each computer (the app's job id, no link) is written as for everyone.

A press in the person's own browser asks for no permit (31 Dec 2026): its word with the job's link and an unproven end claims the job as unknown, under the standing yes only; said again it changes nothing, and the person's "No" or the form's refusal frees it.

**The later choice wins (31 Dec 2026).** A delete that reaches us late says how long ago the person asked (`age`, seconds; over ten years counts as ten; negative or not a number is refused). A yes given, or Always on turned on, after that moment is left alone and the answer says `kept`; the app then neither owes the delete nor says "Deleted". No `age` = delete everything, as before. The app says "Deleted" only on a confirmed delete, never on a 401.

**The sent ledger survives deletion.** `sends` goes when the store is deleted, so every claim is also written to `sent_jobs` in `www-store-records` (account, job hash, state, date) **before** it is granted (`shared/store/sent.js`); a claim that cannot be written there is not granted, and `failed_before_send` removes the row. A new claim is refused if either place holds the job, so deleting the store and agreeing again changes nothing. The hash is keyed with a Worker secret of its own, `SENT_KEY` (**the owner sets it**, never changed), not with the account's data key, which deletion destroys. Someone with that secret and that database could test whether a known job link was applied to; that is the price of never sending twice.

Existing `ready_attempts` rows of the account's installs, and the Mac's applied jobs, are claimed first. The job link is normalised by the app's one function; the server does not write a second one.

**Two presses with an open outcome (1 Jan 2027).** The claim row holds one attempt, so every press reported with its outcome open is also listed in `sent_presses` (account, job hash, attempt id; the same kind of data as `sent_jobs`, kept as long). Freeing the row hands it to another listed attempt in the same statement, so a "No" about one press frees no job another press may have sent, whatever job id each computer uses.

**Our server's own Send (1 Jan 2027).** A night's press and a held form's press claim the job in the ledger and the store before pressing (`api/ready-server-claim.js`) and close the claim when they end. The server names the job by the link key the app sends with it (`urlKey` per job in `/api/ready`); without it, or without a readable claim, our server does not press (`no_key` is counted).

**How long a sent record counts (1 Jan 2027).** For good: no age ends it, also another computer's. Only nothing pressed, or the person's "No", frees it. Known limits: the same job at another address is another record; a person who says no to the copy has no record across computers (a job-code check is the noted option, not built); a computer without the copy never says it is here, so a job whose hold it let run out is never started by our server, and nobody is told.

## Handover between the Mac and the server

The owner agreed the rule on 31 Dec 2026 (relayed by the Coordinator session): with Always on, the store is the main copy; the Mac keeps a full copy and syncs both ways; the server searches (LinkedIn stays on the Mac); the Mac prepares, fills and sends while it is on with the app open; the server takes over only while the Mac is off or asleep. **All of it is built switched off.** Server sending still needs the owner's separate yes. It extends the [one-owner lock](2026-12-23-one-owner-per-application-design.md) and the Send claim below; no second lock and no second ledger.

### Is the Mac working?

| | Proposed |
|---|---|
| Signal | `POST /api/ready/lock` `{do: 'here'}`, kept in the account's object beside the claims (the Coordinator's ask), the time by **the site's clock**. Nothing about jobs |
| How often | every 60 s, while the app is open and the computer awake; none for 60 s after a wake (`lib/awake.js`; it calls `noteTick()` first, as the timer can fire before a sleep with no suspend event is noticed). A `suspend` with no `resume` must not silence it: ticks running normally for a few minutes count as awake |
| Away | after **3 minutes** without one, on every computer of the account |
| Why 3 | the number a job's lock already lapses at: 3 lost signals, not 1, and one clock to reason about. A short nap only lets the server take a job nobody holds. To be measured (`ran_out`, and how often a signal returns within 10 minutes) |

A brief night wake may send a signal; the server then waits 3 minutes more, nothing else.

### One worker per job, also for preparing and filling

| | Rule |
|---|---|
| Who holds | the `ready_locks` row, taken **before preparing**, not only before filling (new call sites on the Mac: today `hold()` runs at fill start). First to take it holds it; the other leaves the job |
| Lapse | 3 minutes without a renewal (the Mac every minute, on its own timer, not held back after a wake; a server run at every step) |
| What the server may take | only while the Mac is away, only a job with no live lock and no Send claim, and never one that waits for the person on the Mac (a filled form to check or send) |
| Mac falls asleep halfway | its lock lapses; the server starts that job again from what is saved in the store, in a new page. Unsaved work is done again, not merged |
| Mac wakes while the server works | on a refused take or renewal (`server`, `old_turn`, a 409) the Mac stops that job's preparing or filling and closes its hidden form (new: today it only forgets the turn). No answer drops nothing. It reads the result by sync **before** that job may be taken again, so it never presses with its old copy. One exception (accepted 31 Dec 2026), after `old_turn`: the Mac may take the job again and keep the filled form only if (1) the take answers 200 with nothing sent, (2) it syncs first, and (3) before Send the form still matches the job after that sync: same job, still open, no newer answer for a filled field. If any fails, it stops and closes. The person's own Send still closes our server's form first, as today |
| Both wake together | one database statement decides the take; the loser gets a refusal, not a second turn |

### Send

- A lock may lapse and change hands **only while no Send may have been pressed**. A permit writes the attempt and the claim (`sends` and `sent_jobs`) before anyone presses; from then on no lock, lapse or takeover allows another press.
- To build, only for an account with `STORE=owner` (without `SENT_KEY` every claim answers `unavailable`): the permit takes `claimJob`, then the object's `claimSend`, then writes `ready_attempts`, which keeps the claim id. A later step failing ends the earlier ones `failed_before_send` (nothing was pressed); a crash in between leaves `claimed`. A repeated permit of the same attempt does not claim again. `confirmed` ends it `sent`; `moved_on`, `form_open` and no word end it `unknown`; `not_taken` keeps it with the same attempt.
- A claim with no outcome (the Mac slept after the permit) stays held: the person is asked "Was it sent?".
- **The person's "No"** needs a new claim state `not_sent`, reached from `claimed` or `unknown` only by that answer, and claimable again only by the person's own Send, never by a server or automatic one.
- **The server writes nothing of its own into the store** (found jobs, prepared work, results) until the computer's pull is released ([switch-on notes](2026-12-31-server-store-switch-on.md)): nothing could fetch it before an erase.

### Always waits for the Mac

LinkedIn (any step) · a person who uses their own AI plan (Claude Code, Codex) · a Word CV, at first · a robot check or sign-in wall (the person's to solve, on the Mac or phone) · a form that **requires** an answer to a private question: answers to private questions are never stored on our servers. An optional private question is left empty and does not hold the job. Such a job is marked `waits` with its reason.

### Tests for the bad moments

| Moment | Must hold |
|---|---|
| Mac sleeps in the middle of a form | before 3 min the server takes nothing; after, one new turn; the woken Mac is refused |
| Both wake together | two takes, one winner |
| Sleep or lost network between permit and press | no second permit, for either side; "Was it sent?" |
| No network at Send | no permit, no press; the Send waits |
| Mac online again with a stale turn | its Send is refused (`old_turn`) and it does not retake a job the server finished sending |
| Take again after `old_turn`, something was sent | the take reports it (or is refused): the form is closed |
| Take again after `old_turn`, sync not done | no Send until the sync has run |
| Take again after `old_turn`, the job changed | another job, closed, or a newer answer for a filled field: the form is closed, nothing pressed |
| Mac's clock a day wrong, either way | the same outcome: only the site's clock is compared |
| App open, network down, so the server takes over | at most one Send; the duplicated fill is thrown away |

**A proof of sending always wins (31 Dec 2026).** A confirmed Send, or the person's own "I submitted it" (also after their "No"), is written in the sent ledger, the store and the attempt's row whatever stood there: the person's "No", "unknown", a newer claim of another attempt. Nothing afterwards ("No", "nothing pressed", "no word") changes it. A press that already began cannot be stopped; the next one is refused. Every other end changes only the claim of its own attempt.

**A lost answer does not lock the person out.** The attempt that holds an open claim gets it back when the same computer asks again. A claim is taken back only by the request that made it, and not once another has asked for it (our server also takes nothing back once the attempt's row is written). Any computer of the account may answer for a claim, also one it has no row for (another computer's unproven Send, or a request that died before the permit): "No" frees it for the person's own Send once it is 3 minutes old, and only while the request that was read still holds it; "Yes" closes the job at once. A "No" that could not be written is answered "later" too. A proof that could not be written is answered "later", and said again.

## The phone's read path (step 3; not built)

An allowed iPhone reads **Focus, Jobs and Applying** from its account's store, read only, **also while the Mac is off**. The locked copy (`api/phone-copy.js`) and `GET /api/phone/live` keep working until the owner switches over. Unlike the locked copy, **our server can read this**, Focus included.

*Assumed while the owner was away (31 Dec 2026, decided by the Coordinator session):* Jobs and Applying are built by the server from the store's records, so what the server finds or prepares shows without the Mac; Focus is pushed by the Mac for now.

| List | Built from | Only the Mac has |
|---|---|---|
| Jobs | `matches` with status `Open`, and `applications` at `Saved`, `Kit ready` or `Recruiter lead` (`saved: true`); a job with an application at any later stage is left out; Always on's finds that no record holds yet are merged in | nothing (`about` is the match's `posting_text`; on an account that has not moved the computer pushes neither it nor why a job scored, so those come from the locked copy) |
| Applying | `applications`; a job sent in the last 7 days (`applied_on`) shows as `sent` without the Mac | `step` before Send (`filling`, `needs`, `ready`), `section`, `mark`, `form`, and which applications are open: pushed per application |
| Focus | the Mac's list, as pushed, with stable ids and its time (`made`) | the whole list. The server could work it out once Focus's rules (from interviews, events that need you, next steps) run on it too |

### `GET /api/phone/store?after=<rev>`

`Authorization: Bearer JPH1.<id>.<secret>` (the phone's own secret, as today).

```json
{"ok": true, "rev": "b41f09c2d7a1", "full": true, "made": "2026-12-31T08:00:00.000Z", "language": "en",
 "items": [
  {"list": "focus", "id": "f-9c1e", "order": 0, "kind": "interview", "title": "Prepare for the interview", "company": "Example Robotics", "line": "Platform Engineer", "due": "Tomorrow 10:00", "tone": "soon", "button": "Open the posting", "link": "https://example.com/meet", "job": "https://example.com/jobs/1"},
  {"list": "jobs", "id": "1f3a9c02", "order": 0, "role": "Site Reliability Engineer", "company": "Example Robotics", "place": "Geneva", "mode": "Hybrid", "fit": 82, "reason": "Matches the on-call work you described.", "fits": ["Kubernetes"], "check": ["French B2"], "found": "2026-12-30", "posted": "2026-12-28", "link": "https://example.com/jobs/1", "about": "Made-up posting text.", "saved": true},
  {"list": "applying", "id": "8c21d4ab", "order": 0, "role": "Platform Engineer", "company": "Sample Cloud", "place": "Remote", "fit": 74, "step": "needs", "section": "", "mark": "2 answers needed", "sent": "", "form": ""}
 ]}
```

| Field | Rule |
|---|---|
| `rev` | an opaque string: send it back as `after` |
| `full` | `true`: `items` is everything, replace what you hold. `false` (nothing changed): `items` is empty, keep it |
| Size of a full read | at the limits about 1.6 MB of JSON for Latin text (mostly up to 130 jobs' `about`), up to about 4.5 MB in other scripts, less compressed; most reads are `full: false` |
| `items` | inside a list sort by `order` |
| `made`, `language` | when the Mac last made the lists (show its age), and its language |
| Store or locked copy | the phone shows the store once it is offered and the Mac has pushed to it (`made` set), unless the locked copy is more than 30 minutes newer than `made`; then it shows the copy plus the store's `sent` applications, matched by id |
| Item fields | those of the locked copy (`jobadabra: desktop/lib/phone-lists.js`), same limits: Focus 20, Applying 100, `about` 12,000 characters. Jobs: saved ones up to 100, and at least 30 places for new ones, strong first, placed before the last saved ones so a phone that keeps 100 still gets them. The `id` of a job **and of an application** is the app's job code, as the locked copy gives its sent and not-started ones (its rows for open browser sessions carry a session id) |

| Answer | Means | The phone |
|---|---|---|
| `404 {"ok": false, "error": "not found"}` | switched off (`STORE` or `PHONE_COPY`) | keeps what it has, shows the locked copy, asks again later |
| `403 {"ok": false, "error": "not allowed"}` | connected to a computer, not given the account's copy | drops store-read items, shows the locked copy |
| `403 {"ok": false, "error": "no consent"}` | the yes was taken back, or the store deleted | drops store-read items |
| `410 {"ok": false, "error": "disconnected"}` | removed or disconnected | deletes its key and every list, as today |
| `503 {"ok": false, "error": "later"}` | we could not look just now | keeps what it has, asks again |

### Linking a phone to the account

| Step | Rule |
|---|---|
| Connect | the existing QR code and 6-digit number, unchanged |
| Give it the account's copy | a **trusted** computer says so: `PUT /api/app/phone/store {id, allow: true, store}` (another store id: `409 store changed`; without one, only the computer that already writes may); the store keeps the list of allowed phones. One yes per phone, never automatic |
| Then | the phone stays allowed for the account, whichever computer is on |
| Remove | any computer of the account (`allow: false`), or the phone's own disconnect |
| Disconnect, removal, "Delete everything" | `410`; the phone's row goes from the account's list |
| Consent taken back, store erased | `403 no consent`; the list of allowed phones is emptied with the store |
| Today's lists | unchanged: still per computer, still locked |

### What the computer must push (through `POST /api/store/sync`)

| Point | Rule |
|---|---|
| Only after | the person's yes to the store (the approved text), recorded for the account |
| Records | `applications` and `matches` as step 2 needs anyway, with the app's own field names (`src/stores/base.py`); a match may also carry `about` |
| Focus | `table: "lists"`, `id: "focus:<id>"`, `set`: the step's approved fields plus `order`; the id does not change while the step stays |
| Applying state | `id: "applying:<any id of the computer's own row>"`, `set`: `urlKey`, `step`, `section`, `mark`, `form`, `order`. `urlKey` is exactly the string the computer sends with that job's application or match; the server joins on it (the application, or the open match before there is one). A row that joins neither shows nothing |
| Header | `id: "lists:meta"`, `set`: `{made, language, version: 1}`. **First sent only after the first upload of records has finished**: until `made` is set, a phone with a locked copy keeps showing that, not a half-filled store. Pushed whenever any of the lists changed; when the Mac makes the locked copy and these together, both carry the same `made` |
| Sending | at most 200 changes a request; `base` 0 the first time, then the `rev` last seen; a new `opId` per change, reused on retry; something gone: `delete: true` |
| Conflicts | a `lists` record is replaced whole, last push wins; one computer assumed |
| Row ids | a list row is kept under the keyed hash of the computer's id (its own id stays sealed inside): a Focus step's id is a plain hash of a job's link. No unsealed field holds a plain hash of a link, title or company |
| Never in it | what the locked copy never holds: CV, letters, answers, Profile, salary wishes, e-mails, messages, notes, passwords, keys |

Example for a test on each side: a match `{url: "https://jobs.example/3", title: "Role 3", company: "Example"}` pushed with `urlKey: "https://jobs.example/3"`, then `{table: "lists", id: "applying:session-7", base: 0, set: {urlKey: "https://jobs.example/3", step: "needs", section: "", mark: "2 answers needed", form: "", order: 0}}`. The phone gets one Applying item with `step: "needs"` and the job's code as its `id`.

## Moving today's copies in

| Today | Becomes | Then |
|---|---|---|
| R2 `config.json` | `texts.profile`, `settings.search`, `settings.boards` | deleted |
| R2 `state.tgz` | records into the tables; the rebuildable crawl cache stays in R2 under the data key | old object deleted |
| D1 `hosted_inbox` | `matches` rows, pulled by sync | rows deleted |
| R2 Gmail connection | `vault.gmail` | deleted |
| Ready packets (24 h) | stay, only for people who did not agree to the store | |

One account moves at a time: copy, compare counts, switch its reads, delete the old. Never two live copies; an app too old to sync keeps the old routes until it updates, and its account is not moved.

## Deletion, download, Always on

| Action | Effect |
|---|---|
| Delete everything | the deletion order above, plus today's `wipe()`. The consent record stays (when, which words) |
| Download my data | every record as JSON, every file, the list of connections (never a secret). Built, **off** (`HOSTED_EXPORT=off`, owner 24 Dec) |
| Turn Always on off | deletes everything stored, as Delete everything does; only `sent_jobs` stays |
| Job numbers after deletion | `sent_jobs` stays: job hash, date, state, so no job is applied to twice ("Sent history by account") |

## Notion as an optional copy

For an account on our store: we write applications (company, role, stage, dates, link), interviews and insights to the person's Notion, one way. **Nothing reads from it.** Profile, CV, answers, sensitive answers and secrets are not written. An edit made in Notion is not taken back and may be overwritten; the settings screen says so.

This replaces two rules in `jobadabra: docs/rules/data-ownership.md` ("never a sync", "Always on needs Notion") for these accounts; that file changes with step 2.

## Threats

| If someone has | They can reach | They cannot | Limit |
|---|---|---|---|
| A stolen install key | nothing in the store | anything without the computer's secret | |
| Key **and** computer secret (the computer itself) | that account's records and files; can change them and use connections | read vault secrets; other accounts | Remove the computer from another one |
| The person's mailbox | what an e-mailed code restores: profile, CV, letters, ordinary answers, jobs, history | vault, sensitive answers, trust, sending | mail notice, computer list |
| A leaked database or file copy | ids, stages, dates, sizes | any content | |
| That copy **and** `STORE_KEK` **and** the key bucket | records and files | the vault (needs `VAULT_KEK`) | |
| A bug in one route | the account it authenticated | another account, if the rule "id only from the proof" holds (guard test) | |
| Our Cloudflare account or a bad deploy | everything | | two-factor sign-in; every merge is the owner's |

## Cost per person per month

One active person: 20 MB database, 60 MB files, 30,000 rows written, 1 million read, 5,000 requests of 50 ms and 20 ms CPU, 600 file writes, 1,500 reads. These are **assumptions, not measurements**; step 2 measures them on the owner's account.

| Item | List price (30 Dec 2026) | Sum | USD |
|---|---|---|---|
| Database rows written | $1.00 / million | 0.03 M | 0.030 |
| Database stored | $0.20 / GB-month | 0.02 GB | 0.004 |
| R2 writes, reads | $4.50, $0.36 / million | 600, 1,500 | 0.0032 |
| Worker CPU, requests | $0.02 / M ms, $0.30 / M | 0.1 M ms, 5,000 | 0.0035 |
| R2 stored | $0.0185 / GB-month | 0.06 GB | 0.0011 |
| Rows read | $0.001 / million | 1 M | 0.001 |
| Object requests, duration | $0.15 / M, $12.50 / M GB-s | 5,000, 32 GB-s | 0.0012 |
| **Total** | | | **about $0.044** (about $44 for 1,000 people) |

The Workers Paid plan we already have ($5 a month) includes enough for the first hundred or so such people; what other features use comes out of the same allowances. AI and containers (searching, preparing, sending) are not in this number and are far larger.

Sources: developers.cloudflare.com/durable-objects/platform/pricing, /durable-objects/platform/limits, /r2/pricing, /workers/platform/pricing.

## Consent record

Table `store_consents` in `www-store-records`, append-only: account, kind (`store`, `sending`), version of the words, agreed at, withdrawn at, install. No current yes = nothing of that kind is stored or done; a database that cannot answer counts as no. It outlives deletion, as proof. The consent for today's 24-hour application packets says "24 hours at most", so it does not cover the store: everyone is asked again.

## The words (approved; publish nothing before the feature works)

Approved by the owner on 31 Dec 2026, the last sentence (what stays after a delete) on 1 Jan 2027 (both relayed by the Coordinator session); published only at step 5 of switching on.

> **Your copy on our servers** (in testing, not open to everyone yet): if you agree in the app, we keep a copy of your jobs and applications, and later also of your profile, search settings, CV, letters and ordinary saved answers, on our servers in the EU, in a database of your own, encrypted. Our server can read it: that is how your phone shows your lists while your computer is off. Your profile and CV will be copied as you wrote them; your answers to private form questions stay on your computer. We delete the copy when you ask, or when you turn Always on off. After that its contents can't be read any more; only dates, stages and technical ids, without names, may stay in backups for up to 30 days. We keep proof that you agreed, and a note that your account deleted its data, with the date, so an app cannot send the data back by itself.

In "In short", "We keep no database of your job search" becomes "Unless you turn on your copy on our servers (below), we keep no database of your job search" (shown to the owner as information).

**Withdrawn the same day:** the approval of 30 Dec and a first new paragraph of 31 Dec. Checked against the code, they promised things that are not true yet: a recovery code (dropped), connections kept (not built), restore on a new computer (not switched on), a number per applied job (at that time only the server handover wrote one, and nothing called it), and no readable copy in backups (dates, stages and ids stay readable for 30 days).

**Each later change brings its own sentence:** files and the Profile (the app's upload), restore, the record per applied job, connections.

## The owner's answers

30 Dec 2026, given to the Coordinator session and relayed by it.

| # | Question | Answer |
|---|---|---|
| 1 | Sensitive answers stored? | never (31 Dec 2026; replaces "only with a separate yes" of 30 Dec) |
| 3 | Turning Always on off deletes the store? | yes, everything except the coded record of jobs already applied to (1 Jan 2027: the copy writes no such record, STORE_SENDS is off, so /privacy no longer names one for it) |
| 4 | May an e-mailed code alone restore CV, answers and history? | yes: CV, letters, ordinary answers, history; never Gmail, Notion, AI keys or sensitive answers |
| 5 | Data in the EU? | yes, permanently, from the first creation |

## Still open

| # | Question |
|---|---|
| 2 | Sending by itself: minimum fit, daily number, stop (before step 5) |
| 6 | The words of the **sending** consent (with question 2) |

Also approved, 31 Dec 2026: question 6's privacy and store words, the second D1, the two buckets and staging's three (above). The Profile check, its texts and the rule for computers that never update, approved earlier that day, were dropped the same day.

Also not given: any switch, any personal data in the store, setting `STORE_KEK`, `VAULT_KEK`, `SENT_KEY`.
