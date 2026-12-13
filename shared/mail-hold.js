// Keeps a mail for later: the daily or weekly digest (api/mail-held.js), or the one daily message (api/daily.js). In shared/ because a hosted run holds its matches too (shared/hosted-notify.js).
// Guard: test/unit/api/mail-held-row.test.js, test/unit/api/daily.test.js.
const HOLD_MAX = 100;            // per account: a stuck mailbox cannot grow the table

/** Keeps one mail for the digest. `item.part`: the same news as one line of the daily message (shared/daily-mail.js cleanPart), for what our servers made themselves. */
export async function hold(env, account, item, now = new Date()) {
  const {n} = await env.STATS.prepare('SELECT COUNT(*) AS n FROM mail_held WHERE account = ?').bind(account.id).first();
  if (n >= HOLD_MAX) return {ok: false, reason: 'full'};
  // Why (spec PR 5): `mail_row` is written only when the mail names its row, so a deploy whose migration did not apply (site.yml only warns) never loses a mail from today's app.
  const column = `${item.row ? ', mail_row' : ''}${item.part ? ', part' : ''}`, slot = `${item.row ? ', ?' : ''}${item.part ? ', ?' : ''}`;
  const values = [account.id, now.toISOString(), item.subject, item.html, item.text, JSON.stringify(item.buttons || []), ...(item.row ? [item.row] : []), ...(item.part ? [JSON.stringify(item.part)] : [])];
  const put = (more, slots, extra) => env.STATS.prepare(`INSERT INTO mail_held (account, at, subject, html, text, buttons${column}${more}) VALUES (?, ?, ?, ?, ?, ?${slot}${slots})`).bind(...values, ...extra).run();
  if (item.install) await put(', install', ', ?', [item.install]).catch(error => { if (!/install/.test(error.message)) throw error; return put('', '', []); });   // only a missing `install` column (0173 not applied) is written without it
  else await put('', '', []);
  return {ok: true, held: true};
}
