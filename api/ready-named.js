// Only jobs the owner names one at a time run on our servers, whatever consent, the hand-over when a computer leaves, the schedules or the other switches say.
// Owner, 23 Dec 2026 (relayed by the coordinator): "only named runs for this install until the owner says so", and "Yes, both items" with "Fill and send" only after one fill-only run has worked and been looked at.
// Invariants: locked unless READY_UNNAMED is exactly "on". A named run is the owner's own install, one job, a run name. Sending needs one fill-only run of this install, of any job, that filled a form. A named test install is exempt: its only
// form is our own catching one (shared/ready-test.js). The owner's automatic plain night is stopped too (owner, 23 Dec 2026: closing or locking the computer hands over nothing by itself). Guard: test/unit/api/ready/ready-named.test.js.
import {invited} from '../shared/ready-invited.js';
import {listed} from '../shared/ready-test.js';
import {isOwnInstall} from './ready-consent.js';

/** Are runs nobody named taken? Off unless the switch says "on": a missing or mistyped value keeps the lock. */
export const openRuns = env => env.READY_UNNAMED === 'on';
/** Is this install held to named runs? */
export const namedOnly = (env, install) => !openRuns(env) && !invited(env, install) && !listed(env, install);

/** Has a fill-only run of this install filled a whole form? Never throws: unknown is no. */
export async function filledOnce(env, install) {
  const row = await env.STATS.prepare("SELECT 1 AS n FROM ready_batches b JOIN ready_jobs j ON j.batch = b.id WHERE b.install = ? AND b.task = 'fill' AND b.run != '' AND j.state = 'prepared' LIMIT 1").bind(install).first().catch(() => null);
  return !!row;
}

const refusal = (status, code, error) => ({status, code, error});

/** What the lock says about a batch before anything of it is stored. -> null (go on to the other rules) or {status, code, error}. */
export async function namedRefusal(env, install, {task, run, named, count}) {
  if (listed(env, install) || task === 'readiness') return null;   // a readiness night reads forms: it fills and sends nothing
  if (openRuns(env) || invited(env, install)) return null;   // the lock is open, for everyone or for this invited install: nothing here applies, named or not
  if (named !== true) {
    return refusal(403, 'named-only', 'Our servers only take a job you name, one at a time, for now.');
  }
  if (!isOwnInstall(env, install)) return refusal(403, 'named-only', 'Running one named job on our servers is not available yet.');
  if (!run || count !== 1) return refusal(400, 'named-one', 'A named run is one job.');
  if (task === 'auto' && !await filledOnce(env, install)) return refusal(403, 'fill-first', 'Fill one job on our servers first, without sending, and look at it.');
  return null;
}

/** Asked again at the press: a batch that is not a named one of one job never presses while the lock holds (also one stored before the lock). */
export async function namedPress(env, row) {
  if (!namedOnly(env, row.install)) return true;
  if (!row.run || !isOwnInstall(env, row.install)) return false;
  const jobs = await env.STATS.prepare('SELECT COUNT(*) AS n FROM ready_jobs WHERE batch = ?').bind(row.id).first();
  return jobs?.n === 1;
}
