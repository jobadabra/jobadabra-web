# One Send record

Approved by the owner, 1 Jan 2027 ("yes", to this page with its three decisions). Every merge and every switch is still asked for on its own.

**The rule:** one record on our server decides every Send. Each Mac, the iPhone and our server ask it first. No clear yes, no automatic Send.

**Why:** the protection is spread over `ready_attempts` (per computer), `sent_jobs` and `sent_presses` (per account), the store's `sends`, and the app's own notes. Some name a job by its number in the app, some by its link. They can disagree, and each review found another order of events that sends twice.

## How it works
- **One line per press, never one line per job.** A new press never overwrites an older one. States: `open` (it may have gone out), `sent`, `not_sent` (the person's No), `nothing_pressed`.
- **May I send?** One database step: yes only when no other press of the job is `open` or `sent`. After a No, only the person's own press may follow, never an automatic one.
- **A permission works once, for 60 seconds.** It is asked right before the press and counts as `open` from then on. Not pressed in time, or the answer was lost: the sender says `nothing_pressed` and asks again with a new number. Without that word it stays `open`; time never frees the job.
- **`sent` is final.** A late proof (a page, a confirmation e-mail) wins over a No. A No closes only the press it was asked about, and never one marked sent.
- **Who is working on a job** (`ready_locks`) stays a separate, lighter thing. It may run out; it never permits a Send.

## The Coordinator's seven questions
1. **The record can't be reached.** Automatic Send on the Mac: waits. The person's press in the app: waits and says so; their own browser is the way out. iPhone: "not sent, try again". Our server: does not press. A press in the person's own browser can't be stopped: the Mac notes it and tells the record when it is back.
2. **Nobody is left out for lacking a yes to the copy.** With Always on, the app sends a number made from the job's link, not the link, with or without the copy. Without Always on nothing is asked: that Mac is the only sender we start, and the iPhone and our server never send. Two Macs without Always on stay unprotected, as today.
3. **The same job twice.** Tracking parts, a final slash and upper case in the link are already ignored. A press can carry several names: the link, the old app's number and, where it contains the job's own id, the form's address; one match blocks. Two unrelated links with no shared form address can still both go: known limit.
4. **"We don't know if it went."** Only that job stops; the others go on. The person answers on any of their devices, and sees which device pressed and when. Yes = sent. No = only their own press may follow. Nothing clears it by time.
5. **Restore, deleted copy, other account.** The record is not part of the copy, so restoring or deleting the copy changes nothing in it. A job the old computer was working on, and never gave back, waits for the person's answer, one job at a time. On another account the Mac first sends the numbers of the jobs it applied to or may have; until the record confirms them, nothing is sent automatically. The same happens when Always on is turned on.
6. **What it replaces:** `sent_jobs`, `sent_presses`, the store's `sends`, and `ready_attempts` as a lock (it stays as history while old apps use it). **No gap:** while both exist, a Send needs a yes from the old locks and from the record. The old ones go last.
7. **What it stores:** account, job numbers (keyed), press number, state, time, which device. No link, title, company or answer. In the EU database. /privacy already says that for Always on we keep, per application, a job number, who is working on it and when, so it is never sent twice. Needs the owner's word: today nothing is written in that EU database without a yes to the copy.

Cost: if that database is down, Sends with Always on wait.

## Pull requests (6)
| | Where | What |
|---|---|---|
| 1 | web | the record and its one function, tested with every bad order of events found so far; not used yet |
| 2 | web | every Send route asks the old locks and the record |
| 3 | app | sends the job's number, its earlier jobs once, and asks the record |
| 4 | web | iPhone and our server press only through it (takes in phone-1-gaps) |
| 5 | app + web | restore uses it (restore-takeover, server-store-restore-3) |
| 6 | web | the old locks go, once old apps are gone |

#905 fits unchanged: nobody can say yes to the copy yet, so nothing is written in the old places. #906 opens that yes, so it should come after 3.

## What a sender asks, and every answer (fixed for 2, 3 and 4)
`POST /api/ready/send`, signed like `/api/ready/lock`, with the two `x-store-writer` headers (they name the machine; an install id is copied with the app's data). Built in 2. Until the old locks go, this one call asks them too, so the app asks once.

`names`, 1 to 4 per job: `link:` + SHA-256 (hex) of the engine's `url_key`, always; `code:` + today's job code, always; `form:` + SHA-256 of the form's address, only where that address holds the job's own id. `press`: a new random UUID for **every** ask, never made from the session.

| `do` | Sent | Answers |
|---|---|---|
| `ask` | `press`, `names`, `by` (`person`, `automatic`), `job`, `turn` | 200 `{ok: true, until}` · 409 `{why, press, where, at}` · 503 `{why: 'later'}` |
| `pressed` | `press`, `names`, `job`: a press in their own browser | 200 · 503 |
| `ended` | `press`, `names`, `job`, `how`: `sent`, `nothing_pressed`, `moved_on`, `form_open`, `no_word` | 200 · 503 |
| `answer` | `press`, `sent` (true, false), `job` when the app has it | 200 · 409 `{why: 'sent', 'young' or 'unknown'}` · 503 |
| `list` | `names` | 200 `{presses: [{press, state, where, word, at}]}` · 503 |

Everywhere: 400 a bad request (a bug, never pressed) · 401 not signed in · 404 the site has no such route yet: the app goes on with `/api/ready/lock` alone · 409 `{why: 'old_turn' or 'server'}` from `ask`: the job is not this computer's to work on now. `where`: `here`, `computer`, `phone`, `server` or `browser`.

| `why` from `ask` | What the sender does |
|---|---|
| `sent` | never sends; shows the job as sent |
| `open` | does not send; the person is asked "Was it sent?" about that `press` |
| `not_sent` | automatic only: waits for the person's own press |
| `used` | says `nothing_pressed` for that press if it did not press, and asks with a new one |
| `later`, no answer, 401 | does not send; says `nothing_pressed` for that press before it asks with a new one |

**Press only when the 200 came within 60 seconds of starting the request**, by the computer's own clock and with no sleep between. Else say `nothing_pressed`. `nothing_pressed` is also the word when the page took nothing and named what is missing. Every word is kept and said again until it gets a 200.

## Decided by the owner, 1 Jan 2027
1. Everyone with Always on gets a record, also without a copy. It holds job numbers, never links or company names.
2. #906 (the yes to the copy) waits until the app uses the record (3).
3. The numbers of sent jobs stay after Always on is turned off.
4. The iPhone app requires Always on.
