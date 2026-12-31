// Which address an installation's account had before a recent change, so that whoever changed it cannot also receive the way back (api/install-reset.js, api/hosted-export.js).
// Design: a row per installation, written just before its account's address changes or before it moves to another account. Written only while INSTALL_RESET or HOSTED_EXPORT is open.
// Invariants: KEEP_DAYS, then deleted; never an answer to a request. Guard: test/unit/api/install-reset.test.js.
export const KEEP_DAYS = 30;
const since = now => new Date(now.getTime() - KEEP_DAYS * 86400000).toISOString();

/** Keeps what `account` is now for each of `installs` (by default every installation on it). Call it before the change. An account without an address has nothing to keep. */
export async function remember(env, account, now, installs = null) {
  if (env.INSTALL_RESET !== 'on' && (env.HOSTED_EXPORT || 'off') === 'off') return;
  await env.STATS.prepare('DELETE FROM install_addresses WHERE at <= ?').bind(since(now)).run();
  const held = await env.STATS.prepare('SELECT id, email_hash, email, email_confirmed_at FROM pro_accounts WHERE id = ?').bind(account).first();
  if (!held?.email) return;
  const all = installs || ((await env.STATS.prepare('SELECT install FROM pro_devices WHERE account = ?').bind(account).all()).results || []).map(row => row.install);
  for (const install of all) {
    await env.STATS.prepare('INSERT INTO install_addresses (install, account, email_hash, email, confirmed, at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(install, account, held.email_hash, held.email, held.email_confirmed_at ? 1 : 0, now.toISOString()).run();
  }
}

/** The oldest confirmed address this installation's account had within KEEP_DAYS: {account, email_hash, email, at}, or null. */
export const earlierOf = (env, install, now) => env.STATS.prepare('SELECT account, email_hash, email, at FROM install_addresses WHERE install = ? AND confirmed = 1 AND at > ? ORDER BY at, rowid LIMIT 1').bind(install, since(now)).first();

export const forgetAccount = (env, account) => env.STATS.prepare('DELETE FROM install_addresses WHERE account = ?').bind(account).run();
