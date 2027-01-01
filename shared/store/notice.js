// The two mails about the person's copy: it was deleted, or another computer took it over (spec "Mails about the copy"). Sent by the account's object after the change, never before.
// Invariants: the address comes from the account, never from the request; a mail that cannot go out is logged and never fails or undoes the change. Guard: test/unit/api/store-takeover.test.js.
import {computerOf} from '../install-names.js';
import {send} from '../mail.js';
import {accountOf} from '../pro.js';

export async function tellOwner(env, template, install, now = new Date()) {
  try {
    // A signed-in device (`dev_…`) names itself and its account; a computer is known by its install number.
    const device = String(install).startsWith('dev_') ? await env.STATS.prepare('SELECT account, name FROM devices WHERE id = ?').bind(install).first() : null;
    const account = device ? await env.STATS.prepare('SELECT * FROM pro_accounts WHERE id = ?').bind(device.account).first() : await accountOf(env, install);
    if (!account?.email) return console.error(`store notice ${template} not sent: no address`);
    const told = await send(env, template, account.email, {computer: device ? device.name : await computerOf(env, install)}, {now});
    if (!told.ok) console.error(`store notice ${template} not sent: ${told.reason}`);
  } catch (error) {
    console.error(`store notice ${template} not sent: ${error.message}`);
  }
}
