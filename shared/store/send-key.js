// The numbers jobs are kept by in the sent records (shared/store/sent.js, send-record.js): made with SENT_KEY (the owner sets it, never changed), so no link, title or company is stored.
// Invariant: with another SENT_KEY than the records were made with every job would look new, so sameKey() throws and nothing is claimed, ended or answered. Guard: test/unit/shared/store/sent.test.js, send-record.test.js.

/** The account is part of the number, so two accounts' rows for one job do not match. Throws without SENT_KEY. */
export async function jobNumber(env, account, urlKey) {
  if (typeof env.SENT_KEY !== 'string' || env.SENT_KEY.length < 32) throw new Error('SENT_KEY is not set');
  if (!account || !urlKey) throw new Error('a sent row needs the account and the job');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SENT_KEY), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(JSON.stringify([account, urlKey])));
  return [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** The first use writes the key's mark; every later one must give the same. */
export async function sameKey(env) {
  const mark = await jobNumber(env, '#key', '#key');
  await env.RECORDS.prepare('INSERT OR IGNORE INTO sent_key (one, mark) VALUES (1, ?)').bind(mark).run();
  if ((await env.RECORDS.prepare('SELECT mark FROM sent_key WHERE one = 1').bind().first())?.mark !== mark) throw new Error('SENT_KEY is not the one the sent ledger was made with');
}
