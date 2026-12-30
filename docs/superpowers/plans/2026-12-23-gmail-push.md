# Gmail push: a new reply reaches the app in about a minute

Owner, 23 Dec 2026: "we got an email from Truto that they enabled push emails.. Pleas let's implement it."

Google tells Truto, Truto tells our Worker "mailbox X changed, number N". The open app asks the Worker every 30 seconds and reads the new mail as it does today. Our server reads no mail for this.

## Decisions (23 Dec 2026)
- The first version works only while the app is open. Always on acting on a push is a later, separate decision.
- Kept on the server: the connection's id, a change number, times. Not the address. /privacy says so (words approved by the owner).
- Off, then the owner's mailbox only, then everyone: `GMAIL_PUSH` = `off`, `owner`, `on`. The owner's word before Set up is pressed and before each switch.
- The check 3 minutes after a send stays until push is proven, then goes only for mailboxes where push works. The two daily checks stay.

## Cost ($0.00035 a call at Truto)
- Watch: 2 calls a day per mailbox, about $0.02 a month.
- History: at most 60 reads a day per mailbox, so push adds at most about $0.65 a month.
- Silent after a renewal (30 Dec 2026): the site looks at the same list itself, at most every 2 hours (hourly while it cannot be read): at most about $0.13 (worst $0.25) a month per mailbox that stays silent. Pushes count as stopped only when it shows mail no push announced, or cannot be read for 6 hours. With no change number from a watch, the newest inbox mail's is taken (2 calls); none for a day is reported.
- Reading the mails themselves is not new: the checks read each of them once today.

## Progress
- [ ] 1/2 The site: Truto's signed events, the daily renewal, the alert, the Set up page (`api/gmail-push.js`, `admin/gmail-push.js`)
- [ ] 2/2 The app: registers its mailbox, asks every 30 seconds, groups changes for about 20 seconds, at least 2 minutes between reads, forgets the mailbox on Disconnect
- [ ] Set up pressed before 9 January 2027 (Truto's trial ends)
- [ ] The trial on the owner's mailbox

## What the trial must show
- The event's real shape, and that the watch and history calls answer as Truto's mail says.
- That history names each mail's tab (Promotions, Social, Forums).
- How many extra AI calls a day.
- The seconds from arrival to the app, over several mails.
