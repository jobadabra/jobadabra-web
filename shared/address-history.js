// Which address an account had before a recent change, so that a change does not redirect the codes that protect its data (api/hosted-export.js).
// Design: a row per installation, written just before its account's address changes or before it moves to another account, from the moment this is deployed, whatever any switch says. The address is kept
// encrypted (HOSTED_KEK) and only if it was confirmed; otherwise the row just says a change happened. address_history_since is when the remembering began: before since + KEEP_DAYS an account's past is
// known only as far as email_confirmed_at proves it (every change clears it, so a confirmation older than KEEP_DAYS means the address is at least that old).
// Invariants: KEEP_DAYS, then deleted (the 5-minute tick); never an answer to a request. Guard: test/unit/api/hosted-export.test.js.
import {open, seal} from './hosted-storage.js';

export const KEEP_DAYS = 30;
const since = now => new Date(now.getTime() - KEEP_DAYS * 86400000).toISOString();
const noTable = error => { if (/no such table/i.test(error.message)) return null; throw error; };
const label = account => `address-history:${account}`;
const toText = bytes => btoa(String.fromCharCode(...bytes));
const toBytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

/** When the remembering began; the first call starts it. */
async function began(env, now) {
  await env.STATS.prepare('INSERT OR IGNORE INTO address_history_since (id, at) VALUES (1, ?)').bind(now.toISOString()).run();
  return (await env.STATS.prepare('SELECT at FROM address_history_since WHERE id = 1').first()).at;
}

/** The sweep: rows past KEEP_DAYS go. */
export async function forgetOld(env, now = new Date()) {
  if (!env.STATS) return;
  try {
    await began(env, now);
    await env.STATS.prepare('DELETE FROM install_addresses WHERE at <= ?').bind(since(now)).run();
  } catch (error) { noTable(error); }
}

/** Keeps what `account` is now for each of `installs` (by default every installation on it). Call it before the change. An account without an address has nothing to keep. A failed write refuses the change. */
export async function remember(env, account, now, installs = null) {
  try {
    await began(env, now);
    const held = await env.STATS.prepare('SELECT email_hash, email, email_confirmed_at FROM pro_accounts WHERE id = ?').bind(account).first();
    if (!held?.email) return;
    const confirmed = !!held.email_confirmed_at && !!env.HOSTED_KEK;
    const email = confirmed ? toText(await seal(env, label(account), new TextEncoder().encode(held.email))) : '';
    const all = installs || ((await env.STATS.prepare('SELECT install FROM pro_devices WHERE account = ?').bind(account).all()).results || []).map(row => row.install);
    for (const install of all) {
      await env.STATS.prepare('INSERT INTO install_addresses (install, account, email_hash, email, confirmed, at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(install, account, confirmed ? held.email_hash : '', email, confirmed ? 1 : 0, now.toISOString()).run();
    }
  } catch (error) { noTable(error); }   // a migration not applied yet never stops an address change; reading it then fails, so nothing is sent on its word
}

/**
 * Where a code that protects `account`'s data may go: {addr, email}, or {none: 'no-address' | 'unknown'}. The oldest confirmed address of the last KEEP_DAYS wins; a change with no confirmed address
 * behind it, or a past we cannot know, gives none. Throws when the history cannot be read.
 */
export async function provenAddress(env, account, now) {
  const start = await began(env, now);
  const {results} = await env.STATS.prepare('SELECT email_hash, email, confirmed FROM install_addresses WHERE account = ? AND at > ? ORDER BY at, rowid').bind(account.id, since(now)).all();
  if (results.length) {
    const first = results.find(row => row.confirmed);
    return first ? {addr: first.email_hash, email: new TextDecoder().decode(await open(env, label(account.id), toBytes(first.email)))} : {none: 'unknown'};
  }
  if (!account.email || !account.email_confirmed_at) return {none: 'no-address'};
  if (start > since(now) && account.email_confirmed_at > since(now)) return {none: 'unknown'};
  return {addr: account.email_hash, email: account.email};
}
