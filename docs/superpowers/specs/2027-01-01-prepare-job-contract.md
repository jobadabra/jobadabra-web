# "Prepare this job" with the computer off: what the phone calls

Built, switched off (`api/prepare-job.js`). Until the owner turns it on, every call answers 404 `off`: show no button.

## Request
| | |
|---|---|
| Start | `POST /api/store/prepare/job` body `{"job": "<code>"}` |
| Ask | `GET /api/store/prepare/job?job=<code>` (starts nothing) |
| Who | `Authorization: Bearer JPH1.<phone id>.<secret>`, as `/api/phone/store` |
| `<code>` | the `id` of the job in the `jobs` or `applying` list of `/api/phone/store` (8 hex characters) |

## Answer 200 `{ok: true, state, reason}`
| state | Meaning | Press again? |
|---|---|---|
| `started` | a run has begun (POST only) | no |
| `running` | a run is open; over within 15 minutes whatever happens | no |
| `ready` | answers, tailored CV and letter are kept. Nothing was sent | no |
| `waits` | something is missing now; `reason`: `no-inputs`, `cv-changed`, `word-cv`, `failed` | yes |
| `skipped` | this job is not prepared; `reason`: `fit`, `linkedin`, `no-posting`, `not-eligible` | no, until the job or the facts change |
| (`waits`, `word-cv`) | the CV is a Word file: our server does not have it and will not redraw it | no: prepare it on the computer |
| `on-computer` | the computer has taken it on | no |
| `applied`, `closed` | nothing to prepare | no |
| `none` | never asked, or the last run did not finish (GET only) | yes |

## Refusals `{ok: false, error}`
| status | error | Show |
|---|---|---|
| 404 | `off` | no button |
| 404 | `no such job` | neither in the copy nor among what Always on found |
| 409 | `two jobs share this code` | prepare it from the computer |
| 403 | `no consent` | preparing is not turned on for this account |
| 403 | `not allowed` | the computer has not given this phone the lists |
| 410 | `disconnected` | as elsewhere |
| 429 | `daily limit` | 5 jobs a day; try tomorrow |
| 503 | `runner`, `later` | try again |

## Polling
GET every 15 s while `running`, only while the screen is open. A run takes a few AI calls, not yet timed on a server.

## Apply: one press (never sends)
The phone's button is `POST /api/store/prepare/fill`, and nothing else: a job not prepared yet is prepared and then filled by the same run, with the app closed. `GET` the same address says where it stands. Same caller, code, `off` and refusals as above. The `/prepare/job` calls are not needed by the phone.

| state | Meaning | Press again? |
|---|---|---|
| `started` (POST), `preparing`, `filling` | a run is open: preparing (up to 15 minutes), then filling (up to 10) | no |
| `waits`, `skipped` | as in the first table, with its `reason` | as there |
| `filled` | `fields`, `picture`, `filledAt` come with it | after 60 minutes a press fills anew |
| `no-answers` | the AI stopped partway: fields come, but gaps are not the form's | yes |
| `already-applied` | the page says an application from you is already in: `picture` comes, show it and let the person judge | after 60 minutes |
| `bot-check` | the employer's page asks for a robot check; fields come | after 60 minutes |
| `sign-in`, `no-form`, `closed`, `unreachable`, `failed` | what the page did; nothing was sent | yes |
| `none` | never asked, or the run did not finish (GET only) | yes |

`429 daily limit`: 5 jobs filled a day. `picture`: a base64 JPEG ('' when none).

`fields`: `[{label, kind, required, value, state, why}]`, in the form's order. `kind`: text, long, number, date, choice, tick, file, page.

| field state | Show it as |
|---|---|
| `saved` | from your own details or settings |
| `guess` | **a guess**: must be listed before Send |
| `check` | from our drafted answers: **please check**, listed before Send |
| `proposed` | suggested, **not typed**: one tap to accept |
| `document` | your tailored CV or letter |
| `page` | the page had it already |
| `missing` | required and empty |
| `empty` | optional and empty |
| `yours` | private or a password: never a value; what you type is not kept |
| `unread` | we cannot tell what the box holds |

## Answering what the form is waiting on
The questions are the `fields` of `GET /prepare/fill`: show `missing` (required, empty), and `guess`, `check` and `proposed` for the person to confirm or change.

`POST /api/store/prepare/answers` body `{"job": "<code>", "answers": [{"label": "<as in fields>", "value": "..."}]}`. The answers are kept in the account's database and the form is filled again with them: the reply is as a press of `/prepare/fill` (`started`), then poll it. Send the value unchanged to confirm a guess; `""` takes an earlier answer back. The answers stay for this job and every later fill of it; they are not added to the profile.

| status | error | Show |
|---|---|---|
| 409 | `not filled` | press Apply first (never filled, or the CV, facts or posting changed since) |
| 409 | `no such question` | only a question of the last filled form; never a `yours`, `unread` or `document` field |
| 409 | `busy` | a fill is running: try again when it ends |
| 400 | `bad body` | an answer is at most 4000 characters, at most 150 at once |
| 429 | `daily limit` | as above |

After the new fill, a field holding exactly what was typed is `saved`. One the filler could not put in stays `missing` or shows what the page holds: never say it was entered without reading `fields`. Two questions with the same words get the same answer.

## A job the computer has in hand (`on-computer`)
The computer writes `applying_here` (ISO time) on the job's own record (application or match row) when Apply is pressed, in every mode, and clears it (`""`) when that ends unsent. It is never a stage, so nothing the person sees changes. It must also be written for jobs already queued at the moment of a move: the move empties the Applying list, which only a computer not yet moved writes.

The mark never runs out. A computer that is lost or wiped leaves it set, and it may have sent: the phone says `on-computer`. Only the person's own press may take such a job over, after the sent-record check says nothing went out. That press is not built, and its words are the owner's.

## The CV and letter, to read before anything is sent
`GET /api/store/prepare/documents?job=<code>` -> `{ok, state: 'ready', letter: "<the letter's text>", cvPdf: "<base64 PDF>", letterPdf: "<base64 PDF>"}`, or `state: 'none'` while nothing current is prepared (never made, or the CV, facts or posting changed since).

## Not part of this yet
Sending: the next piece. 
