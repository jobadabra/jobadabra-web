// An install number as the pool's tables keep it (fill_cards.install and the others): a salted hash, never the number itself.

/** The first 8 bytes of SHA-256 of the salted install number, in hex. */
export async function hashed(env, install) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${env.STATS_SALT || ''}|pool|${install}`));
  return [...new Uint8Array(digest).slice(0, 8)].map(b => b.toString(16).padStart(2, '0')).join('');
}
