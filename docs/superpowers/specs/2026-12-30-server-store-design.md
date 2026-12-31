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

Sensitive answers are kept in a record of their own (`texts.sensitive`), written only with their own yes, never part of an e-mail-code restore.

## Sensitive details in the Profile

Owner, 31 Dec 2026 (relayed by the Coordinator session): the app checks the Profile's own text and asks before sensitive details are stored; the check may use the AI the person chose in Settings, including our paid built-in AI for people who use it. The yes covers the design, not paid test runs; and approved the words below, with the rule for computers that never update, the same day. It must work before any real data is stored in the account's copy.

### Where the Profile reaches our servers today (read in the code, 31 Dec 2026)

| Path | What | Kept |
|---|---|---|
| Hosted Always on (`HOSTED_ALWAYS_ON = "on"`; app `desktop/lib/hosted-search.js` `pushConfig` → `PUT /api/hosted/config`) | **the whole Profile**, unscreened; the run scores jobs against it | sealed `config.json`, until Always on is turned off |
| Built-in AI (Free and Pro, `/api/ai/*`) | every call that carries the Profile passes through our Worker to the model | not stored by us |
| Feedback, only if the person ticks the whole Profile | a snapshot | with the feedback |
| Ready to send (being tested, not offered) | answers, CV and letter made from it | up to 24 hours |
| Always on on the person's own GitHub | nothing reaches us | |

### What the app must do

| Point | Definition |
|---|---|
| Checked text | everything free-hand that would be sent to be stored: the Profile and knowledge texts, for **both** the account's copy (`texts.profile`, `texts.knowledge`, `settings.prepare_inputs` `known` and `about`) and Always on (`pushConfig`) |
| Flagged | a line that states or plainly implies health, disability, ethnicity or race, religion, sexual orientation, sex life, political opinions, trade-union membership, criminal record, genetic data or biometric data (religion includes philosophical beliefs). Unsure counts as flagged |
| Method | the AI chosen in Settings |
| Cheap | run only when the checked text changed: the app keeps a fingerprint of the text and the answer on the person's computer |
| The AI cannot answer, or none is set up | nothing new is stored or sent until it can; what was stored before stays; the app says so. Other settings are still sent, with the last checked Profile |
| Choice | **Keep only on this computer** (flagged lines are left out of what is sent; the local text is not changed) or **Store them too** (needs the `sensitive` consent) |
| Never | edit or delete the person's local text; replace a local text with a stored copy that has lines left out |
| After a restore | the app says how many lines were not stored |
| Where the answer is recorded | the yes: `store_consents`, kind `sensitive`, by account, with the words' version. On each thing sent: `screen` = `{v: 1, at, flagged: <how many lines were found, never the lines>, stored: <true when they are included>}` |
| Answers from the answers page | sensitive or unjudged ones go only to `texts.sensitive`, only with the `sensitive` consent; "sensitive" means the same list as above. **Not so today:** the app's judgment (`jobadabra: desktop/lib/question-reuse.js`) does not name religion, sex life, political opinions, trade-union membership, genetic or biometric data. Must be closed before real data |

### Always on: `pushConfig` sends the screened text

Chosen over "the search reads the stored copy": it covers everyone on Always on, including those who never agree to the account's copy. When the account's copy later replaces `config.json`, that copy is already screened.

| Already stored `config.json` | Proposed |
|---|---|
| App with the check | at its first start it checks and re-sends the Profile without the flagged lines, **before** asking; this replaces the file (R2 keeps no versions). "Store them too" sends them again |
| AI cannot answer at that start | the old copy stays until it can |
| Computer that never updates | the rule is approved: once the check is live, the person is e-mailed; 30 days later, if they still have not updated, the Profile is deleted from their copy and their Always on search pauses. Updating the app lets them turn it back on. **Sending those e-mails and the first deletion need the owner's separate word then, with the e-mail's text and the number of people** |
| An unchecked `PUT` after that release | search settings and boards are taken, the Profile in it is not |
| Text derived from the old Profile (found jobs' score lines, the run's saved state) | to check when this is built; not claimed clean |

The same rule applies to the feedback snapshot (flagged lines left out) and to Ready to send before it is offered.

### The free text in Always on's search settings

*Assumed while the owner was away (31 Dec 2026, decided by the Coordinator session):* checked too, as its own part, **off until the owner approves words for it**.

| Point | Rule |
|---|---|
| Judged | whether an entry says something about **the person**. A role, employer type, place or skill wanted is not sensitive by itself ("nurse", "trade union organiser", "Catholic school"), or the search would break for whole professions. Unsure counts as flagged |
| Flagged entry | not sent, and shown to the person. Never dropped silently: a missing exclusion brings unwanted jobs; the Mac filters those again when it takes the finds, where it can |
| Words, **proposed, not approved** | B's first two sentences: "Your profile or search settings may contain sensitive details: {the lines found}. Your profile and search settings on this computer stay as they are." C's first: "Before your profile and search settings are stored on our servers, ..." |

### What the server refuses (`shared/store/sync.js`, off with the store)

| Push | Answer |
|---|---|
| `texts.profile`, `texts.knowledge` or `settings.prepare_inputs` without `screen.v` of at least 1 | refused: not checked |
| `screen.stored` true, or `texts.sensitive`, without a current `sensitive` consent | refused: no consent |
| Consent for `sensitive` taken back | records with `screen.stored` true, `texts.sensitive` and those lines in `config.json` are removed |
| Consent for `store` taken back | the whole store is deleted in the same request (keys, database, files); `503 later` if it cannot, and asking again finishes. Only the consent record and the sent ledger (`sent_jobs`) stay. Any proven computer of the account may do it. *Assumed while the owner was away* |

The server cannot read for meaning: it enforces that the app says it checked, not that the check was right. A Profile text and its mark never merge apart: on a conflict the whole change is set aside. Taking the consent back: `POST /api/store/sync` with `{withdraw: "sensitive"}` from a trusted computer; the records become tombstones, which **the app must not treat as "delete my local text"**.

`GET/PUT/DELETE /api/store/consent` records and takes back the yes (install key and computer secret). *Assumed while the owner was away:* `sensitive` stands alone, so someone on Always on with no account copy can give it; taking it back empties the whole Profile in `config.json`, since which lines were sensitive is not known, and the app sends the checked text again.

Not built: `config.json` carries no screen mark yet.

### The words (approved 31 Dec 2026; shown only once the feature works)

| | Where | Text |
|---|---|---|
| A | Sensitive consent, replacing the text approved earlier that day | "Also keep on our servers what you told us about health, disability, ethnicity or race, religion or philosophical beliefs, sexual orientation, sex life, political opinions, trade-union membership, criminal record, and genetic or biometric data, in your answers or your profile? We use it to restore it to you, to search and score jobs while your computer is off, and, when you use them, to write letters and application answers, tailor your CV, fill forms that ask and prepare you for interviews. For this it is sent to an AI: the one you chose in Settings or, for the search while your computer is off, the AI built into Jobadabra." (buttons unchanged) |
| B | Screen for a flagged Profile (new) | "Your profile may contain sensitive details: {the lines found}. Your profile on this computer stays as it is. If you keep these lines only on this computer, we do not store them on our servers: they are not restored on another computer, and the search and anything prepared on our servers do not use them. The app on this computer still uses your whole profile with the AI you chose; if that is the AI built into Jobadabra, the text passes through our server to reach it and we do not store it. This check can miss things, so read your profile yourself too." Buttons: **Keep only on this computer** / **Store them too** |
| C | Privacy page, after "Your account's store" (new) | "Before your profile is stored on our servers, for your account's copy or for Always on, the app checks it for sensitive details, using the AI you chose in Settings, and asks you first. The check can miss things. If the AI cannot answer, nothing new is stored." |

## Files in R2

| Item | Name in `account-files` | Kept |
|---|---|---|
| CV (each version), its data, photo, design | `<hash of account>/<random id>` | until replaced or deleted |
| Tailored CV, cover letter | same | with its application |
| Proof of a sent application | same | with its application |
| Engine cache (`state.tgz` after the move) | `<hash of account>/engine-state` | rebuildable; replaced each run |

Each object: 1 format byte, 12-byte random IV, AES-256-GCM. The account and the object name are bound in as additional data, so an object moved elsewhere does not open. At most 10 MB a file.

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

Using the store needs the install key **and** the computer's own secret (`shared/install-proof.js`), whatever `PROOF_GATE` says.

| Computer | Can | Cannot |
|---|---|---|
| Signed in with an e-mailed code only | restore of profile, search settings, found jobs, CV, letters, ordinary answers and history | the vault (Gmail, Notion, AI key), sensitive answers, sending rules, sending, Gmail results |
| **Trusted** | all of the above | read a vault secret back |

The computer that creates the store is trusted. A later one becomes trusted in one of two ways; the e-mailed code is always needed first.

| Recovery code | Approval from the iPhone |
|---|---|
| 1. The first computer is shown a 24-letter code once; the server keeps only its hash. | 1. The new computer asks. It shows a 6-digit number. |
| 2. The new computer signs in by e-mail, then types the code. | 2. A phone already linked to the account shows the request and the number. |
| 3. Right: it is trusted, a new code is shown, the old one dies. | 3. The person compares and allows; the phone signs the request with its own key. |
| 5 wrong tries: locked for a day, and a mail is sent. | The request dies after 10 minutes. |

Each new trusted computer is mailed to the account and listed on the others, with Remove. With neither code nor phone: **start the vault over** (secrets deleted, connect again). A phone is linked to one computer today, not to the account; that change comes with step 3.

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
| `failed_before_send` | nothing was pressed | yes |

One claim is one insert into `sends` inside the account's object, which handles one request at a time.

**The sent ledger survives deletion.** `sends` goes when the store is deleted, so every claim is also written to `sent_jobs` in `www-store-records` (account, job hash, state, date) **before** it is granted (`shared/store/sent.js`); a claim that cannot be written there is not granted, and `failed_before_send` removes the row. A new claim is refused if either place holds the job, so deleting the store and agreeing again changes nothing. The hash is keyed with a Worker secret of its own, `SENT_KEY` (**the owner sets it**, never changed), not with the account's data key, which deletion destroys. Someone with that secret and that database could test whether a known job link was applied to; that is the price of never sending twice.

Existing `ready_attempts` rows of the account's installs, and the Mac's applied jobs, are claimed first. The job link is normalised by the app's one function; the server does not write a second one.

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
| Mac wakes while the server works | on a refused take or renewal (`server`, `old_turn`, a 409) the Mac stops that job's preparing or filling and closes its hidden form (new: today it only forgets the turn). No answer drops nothing. It reads the result by sync **before** that job may be taken again, so it never presses with its old copy. The person's own Send still closes our server's form first, as today |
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
| Mac's clock a day wrong, either way | the same outcome: only the site's clock is compared |
| App open, network down, so the server takes over | at most one Send; the duplicated fill is thrown away |

## The phone's read path (step 3; not built)

An allowed iPhone reads **Focus, Jobs and Applying** from its account's store, read only, **also while the Mac is off**. The locked copy (`api/phone-copy.js`) and `GET /api/phone/live` keep working until the owner switches over. Unlike the locked copy, **our server can read this**, Focus included.

*Assumed while the owner was away (31 Dec 2026, decided by the Coordinator session):* Jobs and Applying are built by the server from the store's records, so what the server finds or prepares shows without the Mac; Focus is pushed by the Mac for now.

| List | Built from | Only the Mac has |
|---|---|---|
| Jobs | `matches` with status `Open`, and `applications` at `Saved`, `Kit ready` or `Recruiter lead` (`saved: true`); a job with an application at any later stage is left out; Always on's finds that no record holds yet are merged in | nothing (`about`, the posting's text, comes if the Mac puts it on the match record) |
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
| Size of a full read | at the limits about 0.5 MB of JSON for Latin text (mostly the 100 jobs' `about`), up to about 1.5 MB in other scripts, less compressed; most reads are `full: false` |
| `items` | inside a list sort by `order` |
| `made`, `language` | when the Mac last made the lists (show its age), and its language |
| Store or locked copy | the phone shows the store once it is offered and the Mac has pushed to it (`made` set), unless the locked copy is more than 30 minutes newer than `made`; then it shows the copy plus the store's `sent` applications, matched by id |
| Item fields | those of the locked copy (`jobadabra: desktop/lib/phone-lists.js`), same limits: Focus 20, Jobs 100, Applying 100, `about` 4000 characters. The `id` of a job **and of an application** is the app's job code, as the locked copy gives its sent and not-started ones (its rows for open browser sessions carry a session id) |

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
| Give it the account's copy | a **trusted** computer says so: `PUT /api/app/phone/store {id, allow: true}`; the store keeps the list of allowed phones. One yes per phone, never automatic |
| Then | the phone stays allowed for the account, whichever computer is on |
| Remove | any trusted computer (`allow: false`), or the phone's own disconnect |
| Disconnect, removal, "Delete everything" | `410`; the phone's row goes from the account's list |
| Consent taken back, store erased | `403 no consent`; the list of allowed phones is emptied with the store |
| Today's lists | unchanged: still per computer, still locked |

### What the computer must push (through `POST /api/store/sync`)

| Point | Rule |
|---|---|
| Only after | the person's yes to the store (the approved text), recorded for the account |
| Records | `applications` and `matches` as step 2 needs anyway, with the app's own field names (`src/stores/base.py`); a match may also carry `about` |
| Focus | `table: "lists"`, `id: "focus:<id>"`, `set`: the step's approved fields plus `order`; the id does not change while the step stays |
| Applying state | `id: "applying:<application id>"`, `set`: `step`, `section`, `mark`, `form`, `order` |
| Header | `id: "lists:meta"`, `set`: `{made, language, version: 1}`. **First sent only after the first upload of records has finished**: until `made` is set, a phone with a locked copy keeps showing that, not a half-filled store. Pushed whenever any of the lists changed; when the Mac makes the locked copy and these together, both carry the same `made` |
| Sending | at most 200 changes a request; `base` 0 the first time, then the `rev` last seen; a new `opId` per change, reused on retry; something gone: `delete: true` |
| Conflicts | a `lists` record is replaced whole, last push wins; one computer assumed |
| Never in it | what the locked copy never holds: CV, letters, answers, Profile, salary wishes, e-mails, messages, notes, passwords, keys |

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

Table `store_consents` in `www-store-records`, append-only: account, kind (`store`, `sensitive`, `sending`), version of the words, agreed at, withdrawn at, install. No current yes = nothing of that kind is stored or done; a database that cannot answer counts as no. It outlives deletion, as proof. The consent for today's 24-hour application packets says "24 hours at most", so it does not cover the store: everyone is asked again.

## The words (approved; publish nothing before the feature works)

The owner approved the privacy page text and the **Store** and **Sensitive** consent texts on 31 Dec 2026 (relayed by the Coordinator session). A changed word goes back to the owner. Later the same day the owner approved a new **Sensitive** text (version 2 of those words; nobody was shown version 1), the Profile check's screen and one more privacy sentence: A, B and C under "Sensitive details in the Profile". The `store` and `sensitive` versions leave 0 only in the change that ships the screens showing these exact words; `sensitive` goes to 2, not 1, for text A; `sending` stays 0.

**Privacy page.** The sentence "We keep no database of your job search" becomes, when the store opens:

> **Your account's store** (optional): if you agree in the app, we keep your profile, CV, letters, saved answers, jobs and applications on our servers, in a database of your own, encrypted. Our server can read it: that is how it searches, fills and restores for you. We delete it when you ask, or when you turn Always on off; after that no copy of it can be read, backups included. We keep that you agreed, and for each job you applied to a number, the date and whether it was sent.

> **Connections** (Gmail, Notion, your own AI key): kept under a separate key, used by our server, never shown again to anyone. A new computer needs your recovery code or your iPhone's approval before it can use them.

**Consent in the app.**

| Kind | Text | Buttons |
|---|---|---|
| Store | "Keep a copy on Jobadabra's servers? Your profile, CV, letters, answers, jobs and applications, encrypted. You get them back on a new computer, and we can work while this one is off. Our servers can read them. Delete any time." | Keep a copy / Not now |
| Sensitive (version 2) | text A in "Sensitive details in the Profile" | Yes, keep them / No |
| Sending | written with step 5, after the rule below is decided | |

## The owner's answers

30 Dec 2026, given to the Coordinator session and relayed by it.

| # | Question | Answer |
|---|---|---|
| 1 | Sensitive answers stored? | only with a separate yes, off by default |
| 3 | Turning Always on off deletes the store? | yes, everything except the coded record of jobs already applied to |
| 4 | May an e-mailed code alone restore CV, answers and history? | yes: CV, letters, ordinary answers, history; never Gmail, Notion, AI keys or sensitive answers |
| 5 | Data in the EU? | yes, permanently, from the first creation |

## Still open

| # | Question |
|---|---|
| 2 | Sending by itself: minimum fit, daily number, stop (before step 5) |
| 6 | The words of the **sending** consent (with question 2) |
| 7 | Before the first e-mail and deletion for computers that never update: the e-mail's text and the number of people |

Also approved, 31 Dec 2026: question 6's privacy, store and sensitive words, the second D1, the two buckets and staging's three (above), the Profile check with texts A, B and C, its use of the chosen AI (not paid test runs), the wider list of sensitive details, and the rule for computers that never update.

Also not given: any switch, any personal data in the store, setting `STORE_KEK`, `VAULT_KEK`, `SENT_KEY`.
