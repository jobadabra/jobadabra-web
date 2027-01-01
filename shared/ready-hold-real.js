// A filled form of a REAL employer held open on our servers (the phone's Apply with the computer off): who may have one. Off: READY_HOLD_REAL is empty, and the switch refuses while a computer could still send the same job twice.
// Owner, 1 Jan 2027, the phone's Apply (relayed by the Coordinator session): the owner's install only, together with keeping the form open; each production step needs the owner's own word.
// Invariants: only the owner's own install, named in READY_HOLD_REAL; one form a run and MAX_HOLDS_DAY holds in 24 hours; READY_HOLD still closes every held form. Guard: test/unit/api/ready/ready-hold-real.test.js.

/** Are the three send gaps closed in this code? `closed` turns true in the change that closes the last of them, never by a setting: without it a computer and our server could both send one job. */
export const sendGaps = {closed: false};
/** Holds of real forms in any 24 hours. A form held all day costs about $1 (shared/ready-test.js HOLD_MICRO). */
export const MAX_HOLDS_DAY = 5;
/** An install id as the app makes it. */
export const INSTALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** May this install's real forms be held? Unknown is no. */
export const holdsReal = (env, install) => sendGaps.closed && typeof install === 'string' && INSTALL_ID.test(install) && install === env.READY_HOLD_REAL && install === env.READY_OWNER;

/**
 * SQL (install, since): how many of this install's holds count now: every form still held, and each ended one whose hold began in the last 24 hours. A hold begins when its run starts (`expires_at` is that plus
 * RUN_MS, api/ready-hold.js), not when the computer uploaded the run. The count is inside the marking statement, so two runs starting together cannot both take the last place.
 */
export const HOLDS_COUNTED = '(SELECT COUNT(*) FROM ready_batches WHERE install = ? AND (held = 1 OR (held = 2 AND expires_at > ?)))';
