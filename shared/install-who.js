// Who an owner alert is about: the install, its app version, its system and, where allowed, its e-mail address, for whoLine of shared/owner-cards.js.
// Why (14 Dec 2026, owner, on the "Tailor CV is broken" and "An Always on search failed" cards: "can we add more details to see the installation id, email, version, os...";
// asked via AskUserQuestion about the e-mail, 15 Dec 2026: "Email on both").
// Invariants: a technical report is called anonymous by the apps of today, so its install's address is read only when the report itself says that app's words told the person (mailTold, as for a feedback);
// a failed read leaves a part out and never stops the alert. Guard: test/unit/shared/install-who.test.js.
import {shortAddress} from './owner-cards.js';
import {accountOf} from './pro.js';

const DAY = 86400_000;

/** The person behind a flow report's install ({install, version, platform, os, mailTold}), with the address only where the report says the person was told. Never throws. */
export async function whoReported(env, item) {
  return {...item, address: item.mailTold ? shortAddress((await accountOf(env, item.install))?.email) : ''};
}

/** The person whose Always on search it was: their account's address (Always on is set up with it), the install that set it and that app's newest version and system. Never throws. */
export async function whoseSearch(env, account, now = new Date()) {
  const first = (sql, ...values) => env.STATS.prepare(sql).bind(...values).first().catch(() => null);
  const owner = await first('SELECT email FROM pro_accounts WHERE id = ?', account), schedule = await first('SELECT install FROM hosted_schedules WHERE account = ?', account), install = schedule?.install || '';
  const app = install ? await first("SELECT version, platform, json_extract(data, '$.os') AS os FROM telemetry WHERE install = ? AND day >= ? ORDER BY at DESC LIMIT 1", install, new Date(now.getTime() - 30 * DAY).toISOString().slice(0, 10)) : null;
  return {...app, install, address: shortAddress(owner?.email)};
}
