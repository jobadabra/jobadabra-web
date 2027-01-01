// The credential of a signed-in device: `Authorization: Bearer DT1.<device id>.<secret>`. It says which account, never from an install number, which a copy of the app's data carries along.
// Invariants: only the secret's hash is kept; a store that cannot answer is 'unknown', never "signed out" (the app keeps its queue and tries again). Guard: test/unit/api/device.test.js.
import {digestOf, equal} from './guard.js';

const TOKEN = /^Bearer DT1\.(dev_[0-9a-f]{32})\.([0-9a-f]{64})$/;
export const secretHash = async secret => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)))].map(byte => byte.toString(16).padStart(2, '0')).join('');

export const hasToken = request => (request.headers.get('authorization') || '').startsWith('Bearer DT1.');

/** -> {state: 'ok', device, account, kind} | {state: 'out'} | {state: 'unknown'}. */
export async function deviceOf(request, env, now = new Date()) {
  const [, id, secret] = TOKEN.exec(request.headers.get('authorization') || '') || [];
  if (!id) return {state: 'out'};
  try {
    const row = await env.STATS.prepare('SELECT account, hash, kind, seen_at FROM devices WHERE id = ?').bind(id).first();
    if (!row || !equal(await secretHash(secret), row.hash)) return {state: 'out'};
    if (row.seen_at.slice(0, 10) !== now.toISOString().slice(0, 10)) await env.STATS.prepare('UPDATE devices SET seen_at = ? WHERE id = ?').bind(now.toISOString(), id).run().catch(error => console.error(`device seen not kept: ${error.message}`));   // a day is as fine as the list needs
    return {state: 'ok', device: id, account: row.account, kind: row.kind};
  } catch (error) { console.error(`device not read: ${error.message}`); return {state: 'unknown'}; }
}
