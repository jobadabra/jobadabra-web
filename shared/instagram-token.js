// The Instagram token the stories are posted with, kept alive. The owner sets the Worker secret INSTAGRAM_TOKEN once; a Worker cannot change its own secrets, so each refreshed token is kept in D1, sealed
// (shared/notify-vault.js), and a new secret (another hash) replaces it. Instagram's tokens live 60 days: the daily cron refreshes one older than a week, and tells the owner when it cannot.
// Guard: test/unit/shared/instagram.test.js.
import {refresh} from './instagram.js';
import {alertOwner} from './notify-send.js';
import {open, seal} from './notify-vault.js';
import {instagramTokenCard} from './owner-cards.js';

const DAY = 86400000, REFRESH_AFTER = 7 * DAY;
const hash = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`instagram|${text}`)))].map(byte => byte.toString(16).padStart(2, '0')).join('');
const read = env => env.STATS.prepare('SELECT seed, token_enc, refreshed_at, expires_at FROM instagram_token WHERE id = 1').first();
const keep = async (env, seed, token, now, expires) => env.STATS.prepare('INSERT INTO instagram_token (id, seed, token_enc, refreshed_at, expires_at) VALUES (1, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET seed = excluded.seed, token_enc = excluded.token_enc, refreshed_at = excluded.refreshed_at, expires_at = excluded.expires_at')
  .bind(seed, await seal(env, token), now.toISOString(), expires).run();

/** The token to call Instagram with: the refreshed one when it came from today's secret, else the secret itself; null when the owner has not connected Instagram. */
export async function instagramToken(env) {
  if (!env.INSTAGRAM_TOKEN) return null;
  const row = await read(env).catch(() => null);
  return (row && row.seed === await hash(env.INSTAGRAM_TOKEN) && await open(env, row.token_enc)) || env.INSTAGRAM_TOKEN;
}

/** The daily step. A secret seen for the first time is only written down, with no expiry: how old it is nobody said. It is renewed the next day (Instagram refuses one younger than a day), and then Instagram says when it ends.
 * Why (14 Dec 2026, Gitar on web #730): counting 60 days from first sight told the owner too many days left for a token made earlier.
 * -> {off} | {kept} | {refreshed} | {failed: why} */
export async function keepTokenAlive(env, now = new Date(), fetcher = fetch) {
  if (!env.INSTAGRAM_TOKEN) return {off: true};
  const seed = await hash(env.INSTAGRAM_TOKEN), row = await read(env);
  if (!row || row.seed !== seed) { await keep(env, seed, env.INSTAGRAM_TOKEN, now, ''); return {kept: true}; }
  if (now.getTime() - Date.parse(row.refreshed_at) < (row.expires_at ? REFRESH_AFTER : DAY)) return {kept: true};
  const fresh = await refresh(fetcher, await instagramToken(env));
  if (fresh.ok) { await keep(env, seed, fresh.token, now, new Date(now.getTime() + fresh.seconds * 1000).toISOString()); return {refreshed: true}; }
  const days = row.expires_at ? Math.max(0, Math.floor((Date.parse(row.expires_at) - now.getTime()) / DAY)) : null;
  const told = await alertOwner(env, 'instagram-token', {text: instagramTokenCard({days, why: fresh.why}).text, html: true, now, fetcher});
  if (!told.sent && told.via !== 'switchboard') console.error(`instagram token: owner not told (${told.why})`);
  return {failed: fresh.why};
}
