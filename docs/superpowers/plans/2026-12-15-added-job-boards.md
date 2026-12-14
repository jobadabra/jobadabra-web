# Job boards people add themselves

A person pastes a job board's address in the app. The app reads it once, says how many jobs match their search and how many fit them, and from then on every search reads it. A board we cannot read can be asked for.

## Decided (owner, 15 Dec 2026)
- A filtered address is read exactly as pasted; a home page is searched with the person's roles and places. A board that partly matches may be added anyway. At most 10 added boards per person. A company's own jobs page is added as an employer.
- A site that refuses us goes to "ask": no hidden-browser try in version 1. Measured once on 5 refusing boards: 0 opened.
- "Now supported" and "can't be done" are told to everyone who asked, once, in the app, no e-mail.
- An added board reaches everyone after 3 installs or the owner's approval. Boards our own AI found stay at 1 install.
- Only the site's name leaves the computer. Exception: while hosted Always on is on, the addresses are kept in its encrypted settings and deleted with them.

## What the site answers
| Route | What |
|---|---|
| `POST /api/board-asks` `{host, why, country?}` | an ask; `why` = `refuses`, `unreadable`, `no_jobs`, `search_lost`; 5 new boards a day |
| `GET /api/board-asks` → `{supported, declined}`; `POST {told}` | the answers, told once |
| `POST /api/contribute` `sites[]` `{host, kind: 'board_host', board: {countries}}` | an added board, no address |
| `GET /api/index` `sites[]` kind `board_host` | the added boards everyone gets |
| `PUT /api/hosted/config` `boards: [{url, name}]` | up to 10, for the search on our servers |

## Progress
- [ ] 1/4 The site: requests, Admin list, sharing, Always on's copy, privacy page
- [ ] 2/4 Reading an added board (engine): the check, its price, and one full search with 5 added boards before and after
- [ ] 3/4 The screens: add, results, ask, remove, "Now supported"
- [ ] 4/4 Always on reads the added boards
