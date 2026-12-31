# What it takes for the server to work Focus out itself

Design note, 31 Dec 2026. Nothing is built. Today the Mac works Focus out and pushes it (`2026-12-30-server-store-design.md`, "The phone's read path"), so with the Mac off the phone shows the Mac's last Focus.

## What Focus is

`jobadabra: src/focus.py`, `build(rows, events, interviews, target, now, insights, gmail, tune, search)`: fixed rules, **no AI**, so no AI cost. The words come from the app's own catalogs.

## Two ways

| | Run the same Python on our servers | Rewrite the rules in the Worker |
|---|---|---|
| Copies of the rules | one | two, which drift apart |
| Where | the container that already runs Always on (`workers/hosted-runner`) | the account's object, on each read |
| Freshness | after a change and on a timer | always |
| Work | medium | large, and again on every rule change |

**Recommended: run the same Python.**

## What it needs

| Need | Have it? |
|---|---|
| applications, events, interviews, insights | in the store's tables once the Mac pushes them |
| the daily target, the language | to add to `settings.preferences` |
| whether Gmail is read | the server knows for its own reading |
| `tune` (what the Mac learned from its local database) and the search suggestions | **Mac only**: push them, or leave those items out on the server |
| a way for the container to read one account's records and write `lists` | **not built**: a route that takes the one-run token, as the Always on routes do |
| when to run | after a push or a server find, and every few hours, since "due tomorrow" changes by itself |
| whose list wins | the newest `made`; the Mac's replaces the server's and the reverse |

## To check before building

| Question | Why |
|---|---|
| Does the app add Focus cards outside `src/focus.py` (open browser sessions that need you)? | those only the Mac can know; they would stay pushed |
| Container seconds per account per day | the only cost; measure with made-up data first |
