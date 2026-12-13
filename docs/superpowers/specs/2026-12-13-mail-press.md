# Done and Dismiss in the "Your focus" e-mail

Owner, 13 Dec 2026: "let's make sure we have these actions buttons in the email notifications as well". Plan and pictures approved the same day.

1. **Which mail:** the Focus message in its e-mail form, also inside the daily or weekly digest. Each item gets the buttons Telegram has (`src/focus_cards.py` PRESSES in jobadabra). Job-match mails stay as they are.
2. **Link:** `/act/<random>/<button>`, one random token per item, used once, 14 days. The link holds no name and no id.
3. **Page:** opening it only asks; its one button saves. No login. The page is the second tap that dismissing an offer needs.
4. **The write:** the person's data is on their computer or in their Notion, and the site has no key to either. It keeps the press; the app collects it with its install key, makes the write its Telegram button makes, and confirms. The site then empties the name and the application.
5. **With the app closed** the press waits. The page says: "Jobadabra will update it the next time it is open."

## Contract
- `POST /api/notify/email` takes `presses: [{page, who, kinds}]`; `[[press:n]]` in `html` marks where the buttons of item n go. `kinds` is one of `done,drop` · `done,ask` · `req,skip` · `rev`; `page` is 32 hex characters.
- `GET /api/mail/presses` → `{presses: [{id, what, page, at}]}`; `POST /api/mail/presses/applied {ids}`. Header `x-api-key`: the app's JPF1 key.

## Progress
- [x] 1/2 jobadabra-web: the links, the page, the kept presses
- [ ] 2/2 jobadabra: the engine sends the buttons; the app collects and writes the presses
