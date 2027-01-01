# One owner per application: the computer or our server

23 Dec 2026. Approved by the owner: both rules ("Yes, both rules") and both texts ("Yes, use both"). The phone filler is on hold (owner, 23 Dec 2026, relayed by 27), so this is Part 2 of `2026-12-23-phone-app-and-one-owner-design.md` without the phone.

## Why
- The computer's own Send never asks our site. It writes its attempt in its own store, then presses (`desktop/lib/background-apply-store.js:252`, `:279`, `:284`; the person's Send in the app, `:440`). Only the server's fillers call the site's `/reserve` (`desktop/ready-fill/night.mjs:92`, `:101`).
- A scheduled Ready to send run is not marked as the server's (`desktop/lib/cloud-runs.js:95`). So the computer can send a job whose form the server also holds, and the site would still allow that form's Send. Read in the code, not seen live.
- A Stop names only the job (`cloud-runs.js:251`), so an old Stop can end a newer run (A272).

## The lock
One row per application, in the site's existing database: install, job code, owner, turn, run ({task, run}, as today), until. No name, address, employer or answer. The owner is a word, so a third one can be added; nothing is built for it.

- **Take:** when nobody holds it, its time ran out, or the owner gave it back. Each take adds 1 to the turn, in one database statement.
- **Renew** every minute; it runs out after 3 minutes of silence (to be measured).
- **Old turn:** its Stop, result, renewal or Send is refused. A late "it was sent" is always kept.
- **Only the site's clock counts.** After sleep or no network, the computer asks before it acts.
- **Takeover** starts from the saved answers in a new page.

## Send
`ready_attempts` stays, for good, and holds every Send of a job that may be elsewhere.
1. The owner asks with its turn; the site checks turn and attempt in one step and gives one permit.
2. It presses and tells how it ended.

| How it ended | What follows |
|---|---|
| confirmed | Sent |
| `moved_on`: the page went on without a confirmation | Sent, "Not confirmed yet"; nobody sends again |
| `form_open`: the form is still there, no reason named | Needs you; nobody sends again |
| no word | "Was it sent?"; nobody sends again |
| `not_taken`: the page names what is missing | the person may press again, same attempt |

Only the person's answer or a later confirmation settles the middle three. The words are session hs's (jobadabra-web #817, merged 23 Dec). A late report is taken after the form's day too; only a run whose data the person deleted is refused, and its used attempt then leads to "Was it sent?".

## Cases
| Case | Answer |
|---|---|
| No Always on | no lock, no site needed; as today |
| Always on turned off | jobs already handed over keep the lock until the site has answered |
| Site down, or computer offline, with Always on | it fills; Send waits and says so |
| Computer back while the server fills | the server finishes that form; the computer does the others |
| Old app | sends no turn; its hand-over and take-back count as "server takes" and "computer takes" |
| The person's Send in their own Chrome | cannot be stopped; told to the site at once or when it is back, then nobody else sends |
| Two computers of one person | not covered, as today |
| Both on different jobs at once | possible later, not built |

## What changes
- **Stays:** `ready_attempts`, both reserve routes (they also check the turn), the computer's own attempt, the run book.
- **Changes:** `takeback` = "computer takes"; Stop carries {job, task, run} and the turn.
- **Goes:** `elsewhere` by schedule and time; `cloud-auto.js`'s own rules for "maybe sent".

## Would we know?
Counts and codes only: old turns refused, locks that ran out, "Was it sent?" asked. Two Sends for one job alerts the owner at once.

## Pull requests
| | Where | What | Needs first |
|---|---|---|---|
| 1/4 | web | the lock; permit and Stop check the turn; old apps as today | the owner's four answers |
| 2/4 | app | with Always on, the computer takes the lock and asks before every Send; "Send waits"; scheduled runs marked | A272 merged; words and picture; Safety line |
| 3/4 | app + server filler | the server's runs and Stops carry the turn; the old rules go | 1/4 and 2/4 live; then the web side takes the new filler |
| 4/4 | app | one "Was it sent?" for all; Sends in Chrome told to the site | hs's 2/6 merged; words and picture |

## Decisions for the owner
1. "Was it sent?" answered No: may it be sent again? Recommended: only by the person's own Send.
2. Site down with Always on: Send waits, also the person's Send in the app; their own Chrome is the way out. Recommended.
3. Safety line, draft: "One application has one owner at a time, the computer or our server, and one Send. With Always on, the computer asks our site before it sends; without an answer it waits."
4. /privacy, one sentence, draft: "For Always on we keep, per application, a job number, who is working on it and when, so it is never sent twice."

## As built in 1/4 (`api/ready-lock.js`, `api/ready-turn.js`)
- **When the server takes a job:** when it starts to fill the form, not when it is handed over. A form still waiting in line is the computer's to take; that take ends the server's row and gives its place of the day back.
- **3 minutes holds:** the filler reports every 5 to 10 s, and its longest silence is one page load of 30 s.
- **A form held open for the person** stays the server's until its day is over, its server closes, or the person presses Done.
- **A turn never comes back:** a new lock starts at the clock's seconds, so a deleted one is never mistaken for it.
- **Old apps** never call the lock: their hand-over, take-back and Stop behave as today.
- **Routes:** `POST /api/ready/lock` {do: take, renew, give, send, told, answer}; `stop` also takes {task, run, turn}; `runs` also tells each job's owner and turn, and how each Send ended.
- **Left for 4/4:** after "No" on a held form, the new Send goes from the computer, not from that held form.

## Before our server may send (31 Dec 2026)

Three gaps in what the site hears from the computer, found while the app side of the lock was built. Each is closed, with its test, before any server Send is switched on.

| # | Gap | Condition | Test |
|---|---|---|---|
| 1 | The person presses Submit in their own Chrome and no confirmation is seen: the app tells `no_word` with `urlKey` and no `chrome`, so no account claim is written and another machine could send. | `told` with `urlKey` and an end that may have gone out, with no claim to finish, claims as the person and ends `unknown`. | Tell `no_word` with `urlKey` and no claim; a server send of the same job is refused. |
| 2 | After `not_taken` the claim stays. A later automatic attempt is refused `already` with `ended: ''`, so the app asks "was it sent?" though nothing was pressed. | That refusal carries the attempt row's `ended`. | `not_taken`, then a new automatic attempt: 409 with `ended: 'not_taken'`. |
| 3 | A computer that is offline presses in Chrome and the site does not know. | Whatever starts a server Send (`startJob` has no caller yet) does not start one for a job a computer prepared or held, unless that computer has been heard from since. | A held job whose computer is silent: no server Send starts. |

**Gap 3, as built:** our server does not start a job that a computer took and did not give back, until that computer has been heard from after its hold ran out (a working computer renews it every minute). A job it gave back, or one with a Send already recorded, is answered as before.

**Known limits, not built:** the same job opened at a differently written address is another job to the site. A person who said no to the copy sends no link key, so their other computer is not held back by a press in Chrome; a check by the job's code across their computers is the option noted for them. A computer without Always on tells the site nothing.

Also: after "Stop and delete" the app still sends `urlKey` and `claim` on `told` and `answer` for a job it holds a claim for (never on `send`). The site takes those with no consent and no plan, since they only end a claim or refuse a Send. Test: consent withdrawn, `told` with a claim still ends it.

## Progress
- [x] 1/4 web: the lock, one permit to send, Stop per run and turn · [x] 2/4 app: asks before every Send (jobadabra #5335) · [x] 3/4 app + server filler: takes the job before it opens a form, a Stop names its run (jobadabra #5340) · [ ] 4/4
