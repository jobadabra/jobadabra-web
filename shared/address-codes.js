// Six-digit codes mailed before something is handed out: the Always on download (api/hosted-export.js).
// Design: one row per address and purpose; the code is bound to the asking install and to what it asked for (`bound`), so a code typed for one thing does nothing else.
// Invariants: CODE_MINUTES to live, MAX_TRIES wrong tries and SENDS_PER_DAY mails per address and purpose a day; only digests are kept; a refused mail leaves the older code. Guard: test/unit/api/hosted-export.test.js.
import {digestOf, equal} from './guard.js';
import {send} from './mail.js';

export const CODE_MINUTES = 10, MAX_TRIES = 5, SENDS_PER_DAY = 5;
const hashOf = (env, addr, code) => digestOf(`${env.STATS_SALT || env.STATS_KEY || 'dev'}:${addr}:${code}`);
const dayOf = now => now.toISOString().slice(0, 10);

/** Mails a fresh code to `email`. -> {ok: true}, or {ok: false, reason: 'locked' | 'rate' | the mail's own}. */
export async function issue(env, {addr, email, purpose, install, bound = '', template, data = {}, locale}, now) {
  const row = await env.STATS.prepare('SELECT tries, sent, day FROM address_codes WHERE addr = ? AND purpose = ?').bind(addr, purpose).first();
  const today = row?.day === dayOf(now) ? row : {tries: 0, sent: 0};
  if (today.tries >= MAX_TRIES) return {ok: false, reason: 'locked'};
  if (today.sent >= SENDS_PER_DAY) return {ok: false, reason: 'rate'};
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
  const mailed = await send(env, template, email, {...data, code}, {now, locale});
  if (!mailed.ok) return mailed;
  await env.STATS.prepare('INSERT OR REPLACE INTO address_codes (addr, purpose, install, bound, code_hash, expires_at, tries, sent, day) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(addr, purpose, install, bound, await hashOf(env, addr, code), new Date(now.getTime() + CODE_MINUTES * 60000).toISOString(), today.tries, today.sent + 1, dayOf(now)).run();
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
