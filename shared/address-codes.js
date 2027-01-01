// Six-digit codes mailed before something is handed out: the Always on download (api/hosted-export.js).
// Design: one row per address and purpose; the code is bound to the asking install and to what it asked for (`bound`), so a code typed for one thing does nothing else.
// Invariants: CODE_MINUTES to live, MAX_TRIES wrong tries and SENDS_PER_DAY mails per address and purpose a day; only digests are kept; a refused mail leaves the older code. Guard: test/unit/api/hosted-export.test.js.
import {digestOf, equal} from './guard.js';
import {send} from './mail.js';

export const CODE_MINUTES = 10, MAX_TRIES = 5, SENDS_PER_DAY = 5;
const hashOf = (env, addr, code) => digestOf(`${env.STATS_SALT || env.STATS_KEY || 'dev'}:${addr}:${code}`);
const dayOf = now => now.toISOString().slice(0, 10);

/**
 * Mails a fresh code to `email`. -> {ok: true}, or {ok: false, reason: 'locked' | 'rate' | the mail's own}.
 * Why (1 Jan 2027, review of #931): the day's place is taken in one statement before the mail, and the tries are never written back from an earlier read, so calls sent at once share both limits.
 */
export async function issue(env, {addr, email, purpose, install, bound = '', template, data = {}, locale, silent = false}, now) {
  const day = dayOf(now);
  // Any address at all makes a silent row, so those of earlier days go here: they can hold no code and no count that still matters.
  if (silent) await env.STATS.prepare("DELETE FROM address_codes WHERE code_hash = 'no code' AND day < ?").bind(day).run();
  const slot = await env.STATS.prepare(`INSERT INTO address_codes (addr, purpose, install, bound, code_hash, expires_at, tries, sent, day) VALUES (?, ?, ?, ?, '', '', 0, 1, ?)
    ON CONFLICT (addr, purpose) DO UPDATE SET sent = CASE WHEN day = excluded.day THEN sent + 1 ELSE 1 END, tries = CASE WHEN day = excluded.day THEN tries ELSE 0 END, day = excluded.day
    WHERE day != excluded.day OR (sent < ? AND tries < ?) RETURNING sent`).bind(addr, purpose, install, bound, day, SENDS_PER_DAY, MAX_TRIES).first();
  if (!slot) {
    const row = await env.STATS.prepare('SELECT tries FROM address_codes WHERE addr = ? AND purpose = ?').bind(addr, purpose).first();
    return {ok: false, reason: row?.tries >= MAX_TRIES ? 'locked' : 'rate'};
  }
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
  // silent: nothing is mailed and no typed code matches, yet the row counts tries, expires and locks like a real one, so the answers do not tell the two apart.
  const mailed = silent ? {ok: true} : await send(env, template, email, {...data, code}, {now, locale});
  if (!mailed.ok) {
    await env.STATS.prepare('UPDATE address_codes SET sent = sent - 1 WHERE addr = ? AND purpose = ? AND day = ? AND sent > 0').bind(addr, purpose, day).run();
    return mailed;
  }
  await env.STATS.prepare('UPDATE address_codes SET install = ?, bound = ?, code_hash = ?, expires_at = ? WHERE addr = ? AND purpose = ?')
    .bind(install, bound, silent ? 'no code' : await hashOf(env, addr, code), new Date(now.getTime() + CODE_MINUTES * 60000).toISOString(), addr, purpose).run();
  return {ok: true};
}

/** -> 'ok' (the code is used up), 'expired', 'wrong' or 'locked'. A try is taken before the code is compared, so guesses sent at once cannot share one. */
export async function redeem(env, {addr, purpose, install, bound = '', code}, now) {
  const row = await env.STATS.prepare('SELECT * FROM address_codes WHERE addr = ? AND purpose = ?').bind(addr, purpose).first();
  if (!row || !row.code_hash || row.install !== install || row.bound !== bound || Date.parse(row.expires_at) < now.getTime()) return 'expired';
  if (!await env.STATS.prepare('UPDATE address_codes SET tries = tries + 1 WHERE addr = ? AND purpose = ? AND tries < ? RETURNING tries').bind(addr, purpose, MAX_TRIES).first()) return 'locked';
  if (!equal(await hashOf(env, addr, String(code || '').replace(/\s+/g, '')), row.code_hash)) return 'wrong';
  // Only the request that clears the code gets 'ok': two that compared it at once must not both be let through.
  const used = await env.STATS.prepare("UPDATE address_codes SET tries = tries - 1, code_hash = '' WHERE addr = ? AND purpose = ? AND code_hash = ? RETURNING tries").bind(addr, purpose, row.code_hash).first();
  return used ? 'ok' : 'expired';
}
