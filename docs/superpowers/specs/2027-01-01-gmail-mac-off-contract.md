# Gmail with the computer off, for a moved account (proposal: nothing built)

For the owner, after the move. Today the cloud run reads job mail and posts decisions only; the computer records them. For a moved account with the computer off, our server would record them itself.

## How
- The cloud Gmail run reads and writes the account's database through `/api/store/run` (#962): the owner's run token, only while the run is open and the yes stands, 30 minutes.
- Seen mail ids in `search_memory` (a kind of its own), sealed. Devices never receive it.
- Each write has an opId made from the mail's id and the event's kind, so a repeated run changes nothing.

## What would be stored that is not stored today
No new field. The computer already writes all of these from a mail, and they move with the data:

| Record | From the mail |
|---|---|
| event | kind, time, `source` "Gmail", `source_id` (the Gmail id), `note` (summary and subject), `interview_at`, `needs_you`, `suggested_job`, `changes` (fields moved, sender, subject, company, role, employer's feedback) |
| a new recruiter lead's job | title, company, location, salary, contract, agency or direct, contact, notes with the summary, where they reached you |
| that job's message section | the full text of the mail |

What is new is who writes them: our server, by itself. The server would store **less** than the computer does:
- no message text (the run keeps none), so a lead it makes has no "Full message";
- no employer's feedback words;
- no recruiter e-mail address in the contact (`LEAD_KEEP` leaves it out), so a reply you send to them later is not matched to the job.

The computer does not fill these in afterwards: it skips a mail already recorded.

## Reading the same mail again (after a move back)
Seen ids need not come back. The computer skips a mail whose id is on any event (`source_id`), and events travel with the data.

Checked on a throwaway in-memory store with made-up mail, through the computer's own step (`mail_cloud.apply`):

| Step | Jobs, events |
|---|---|
| first reading | 1, 1 |
| read again, seen ids lost | 1, 1 |
| "Not a job" | 0, 1 (the event stays) |
| read again, seen ids lost | 0, 1 |

## Limits
- A mail that left no event (judged not about a job) is read again if it is still within the check's 2 to 3 days: one more AI reading. It was never recorded, so nothing doubles.
- An event the person's change has archived (a job set back from Applied) no longer counts: such a mail, read again within those days, would record it again. Not tested.
- Proved on the in-memory store, not on the server store or the sqlite one.

## The owner's question
May our server write these records by itself while your computer is off?
