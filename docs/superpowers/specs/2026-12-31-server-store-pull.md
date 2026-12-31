# The computer's pull: from the account's store to the local one

Contract, 31 Dec 2026. Design agreed by the owner (relayed by the Coordinator session): the store is the main copy, the computer keeps a full working copy that syncs both ways. **Built switched off. The pull is not built** (only the push: `jobadabra: desktop/lib/store-push.js`).

## When and how

| Step | Rule |
|---|---|
| Order | ask the consent (as the push does), **push what is waiting, then pull** |
| Ask | `POST /api/store/sync {since}` -> `{changes: [{table, id, rev, writer, deleted, data}], rev, more}`; ask again from `rev` while `more` |
| Cursor | saved only after a page is applied; a different `agreedAt`, or an empty new store, starts again from 0 |
| Where it lands | through `src/stores`, so this computer's database or Notion, like any other change |
| Own pushes | come back: a change whose `rev` is the one the push recorded for that record is skipped |
| Files | the change names them; fetched with `POST /api/store/file {action: "get", id}` |
| `lists`, `conflicts` | not applied (`lists` is for the phone) |
| A table or field the app does not know | kept as received in a local file, so "everything fetched" stays true; never dropped |

## What a pull never does

| Never | How |
|---|---|
| Touch what only this computer holds | only the fields present in `data` are written; a field the server does not have (notes, messages, anything not pushed) is left alone |
| Overwrite a change not yet pushed | a field that differs from what was last pushed stays; the next push sends it and the server merges |
| Delete anything | a tombstone of an application, a match or a file marks it "removed elsewhere"; a tombstone of a text or a setting is ignored (also what taking a yes back leaves) |
| Overwrite a text or search settings that had lines left out | where this computer's `screen` or `searchScreen` has `flagged > 0` and `stored: false`, the server's copy is the shorter one: it never replaces the local one. If it also changed, the person is shown both |
| Undo "Sent" | a sent application stays sent |

A record is matched by `id`; for applications and matches also by the normalised link of `data.url`, so one job never becomes two.

## Turning Always on off (it erases the store)

| Step | Rule |
|---|---|
| 1 | push, then pull until `more` is false and every file named is saved |
| 2 | the erase names what was fetched: `upto` = the last `rev` |
| 3 | the server refuses (`409 {error: "not fetched", rev}`) when it wrote something after `upto`, unless `anyway: true` |
| `anyway` | only from the person's own press of "Delete anyway", after being told what cannot be fetched (offline, a failed pull) |

**The server erases by itself:** `PUT /api/hosted/schedule {on: false}` erases the store too, so no way of turning Always on off leaves it behind (**not built**; today only the app's own delete calls do).

**Not built:** the `upto` check. Taking the yes back (`DELETE /api/store/consent`) is never refused: the app pulls first, then asks.

## Until the pull is built

The server writes nothing into the store, so turning Always on off loses nothing that is not on a computer, except what another computer of the account pushed. **The server must not start writing into the store before the pull ships.**
