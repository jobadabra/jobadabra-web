// A filled form of a REAL employer held open on our servers (the phone's Apply with the computer off): who may have one. Off: READY_HOLD_REAL is empty, and the switch refuses while a computer could still send the same job twice.
// Owner, 1 Jan 2027, the phone's Apply (relayed by the Coordinator session): the owner's install only, together with keeping the form open; each production step needs the owner's own word.
// Invariants: only the owner's own install, named in READY_HOLD_REAL; one form a run and MAX_HOLDS_DAY holds in 24 hours; READY_HOLD still closes every held form. Guard: test/unit/api/ready/ready-hold-real.test.js.

/** Are the three send gaps closed in this code? `closed` turns true in the change that closes the last of them, never by a setting: without it a computer and our server could both send one job. */
export const sendGaps = {closed: false};
/** Holds of real forms in any 24 hours. A form held all day costs about $1 (shared/ready-test.js HOLD_MICRO). */
export const MAX_HOLDS_DAY = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** May this install's real forms be held? Unknown is no. */
export const holdsReal = (env, install) => sendGaps.closed && typeof install === 'string' && UUID.test(install) && install === env.READY_HOLD_REAL && install === env.READY_OWNER;

/** Has this install used its holds of the last 24 hours? */
export async function holdsUsed(env, install, now) {
  const row = await env.STATS.prepare('SELECT COUNT(*) AS n FROM ready_batches WHERE install = ? AND held > 0 AND created_at > ?').bind(install, new Date(now.getTime() - 86400_000).toISOString().slice(0, 19)).first();
  return row.n >= MAX_HOLDS_DAY;
}
