// An installation gets its AI key once: the app keeps it, so a second ask for one that is already in use is answered like a used-up day, and counted.
// Design: IN_USE names tables only an app that already held its key can have written, so a new installation always gets its key. Feedback and health reports are not in it: they are written without a key.
// Invariants: a store that cannot answer gives no key (the app asks again later); a table whose migration has not run counts as empty; the count and the alert hold a digest and eight characters, and never change the answer.
// Guard: test/unit/shared/first-key.test.js.
import {digestOf, flag} from './guard.js';
import {notify} from './notify.js';

export const IN_USE = ['pro_devices', 'install_credit', 'pro_promo_uses', 'pro_promo_credit_uses', 'pro_codes', 'join_asks', 'install_names', 'daily_lists', 'mail_presses', 'mail_held', 'hosted_schedules', 'gmail_push',
  'ready_consents', 'ready_copy_consents', 'ready_batches', 'ready_attempts', 'ready_locks', 'ready_held_press', 'ready_phone', 'ready_copies', 'ready_left', 'hosted_restores', 'ready_read_days', 'phone_yes', 'phone_links', 'phones', 'phone_copies', 'phone_presses', 'install_proof', 'install_addresses', 'address_codes'];

/** Does this installation already use its key? Throws when the store cannot answer. */
export async function keyInUse(env, install) {
  if (!env.STATS) return false;
  const found = await Promise.all(IN_USE.map(table => env.STATS.prepare(`SELECT 1 AS x FROM ${table} WHERE install = ? LIMIT 1`).bind(install).first()
    .catch(error => { if (/no such table/i.test(error.message)) return null; throw error; })));
  return found.some(Boolean);
}

/** Counts the ask, and tells the owner once a day. Never throws. */
export async function askedAgain(env, install, now = new Date(), tell = notify) {
  try {
    await flag(env, 'key-again', await digestOf(install), 'ai', now);
    await tell(env, {event: 'key-again', text: `🔑 An app asked for its key again and got none (installation ${install.slice(0, 8)}). The count is on /telemetry, "key-again".`}, {now});
  } catch { /* an alert never changes the answer */ }
}
