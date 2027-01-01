// Turning Always on off once the account's data is on our servers (shared/store/off.js). The switch itself is shared/hosted.js's; this takes back what our servers were still going to do before "off" is answered:
// every run not started ends and gives its jobs back, a running one stops before its next Send (a Send already out goes on to its result and is recorded). Nothing is deleted, and nothing that was taken back starts
// again when Always on is turned on. A form held open for its person stays: its Send is their own press. Accounts that have not moved are as before. Guard: test/unit/api/ready/ready-off.test.js.
import {hostedOn, installOf, schedule as set} from '../shared/hosted.js';
import {readAccount} from '../shared/pro.js';
import {MIN_FREQ_HOURS, TRIAL_FREQ_HOURS, scheduleHours} from '../shared/pro-now.js';
import {movedWrite} from '../shared/store/only-copy.js';
import {installOff, offThere} from '../shared/store/off.js';
import {LIVE, endRows} from './ready-line.js';

/** What a route answers that would start something while Always on is off. */
export const OFF = {ok: false, code: 'off', error: 'Always on is off.'};
/** When that could not be read: nothing is taken or started, and nobody is told it is off. */
export const LATER = {ok: false, code: 'later', error: 'We could not check this just now. Try again in a minute.'};
/** For a route that starts something. -> null (go on) or the body of its 503. */
export async function startRefusal(env, install) {
  try { return await installOff(env, install) ? OFF : null; } catch (error) { console.error(`Always on not read: ${error.message}`); return LATER; }
}

/** Ends every open run of the account's computers. -> {stopped, sending, failed}: jobs taken back, jobs whose Send may be going out, runs that could not be ended. */
export async function takeBackAll(env, account, now = new Date()) {
  const mine = "b.state IN ('queued', 'running', 'capped') AND b.install IN (SELECT install FROM pro_devices WHERE account = ?)";
  const {results} = await env.STATS.prepare(`SELECT * FROM ready_batches b WHERE ${mine}`).bind(account).all();
  let stopped = 0, failed = 0;
  for (const run of results) {
    try { stopped += await endRows(env, run, null, now); } catch (error) { failed += 1; console.error(`run not ended as Always on went off: ${error.message}`); }
  }
  const {n} = await env.STATS.prepare(`SELECT COUNT(*) AS n FROM ready_jobs j JOIN ready_batches b ON b.id = j.batch WHERE ${mine} AND j.attempt IS NOT NULL AND j.cleared_at IS NULL AND j.state IN ${LIVE}`).bind(account).first();
  return {stopped, sending: n, failed};
}

/** Before a run is started (`run`: its ready_batches row). -> false: go on | true: Always on is off, the run is taken back and never starts by itself later | 'unknown': not read, so do not start it now; it waits. */
export async function offRun(env, run, now = new Date()) {
  try {
    if (!run || !await installOff(env, run.install)) return false;
    await endRows(env, run, null, now);
    return true;
  } catch (error) {
    console.error(`run not started, Always on not read: ${error.message}`);
    return 'unknown';
  }
}

/** A moved account that is off stays off unless the person's own press says so (`turnOn: true`): a second computer sending its hours would else turn it on. Its hours are kept, and the answer says 'off' so that
 * computer shows it. -> the answer, or null where the switch decides as always (not moved, not off, no such computer). */
async function stayOff(request, env, asked, now) {
  if (!hostedOn(env)) return null;
  try {
    const install = await installOf(request, env), account = install && (await readAccount(env, install))?.id;
    if (!await offThere(env, account)) return null;
    const refused = await movedWrite(request, env, account, now);   // only a signed-in computer of the account writes
    if (refused) return refused;
    if (typeof asked.freqHours === 'number') {
      const hours = asked.freqHours === 0 ? 0 : Math.max(MIN_FREQ_HOURS, Math.min(24, Math.floor(asked.freqHours) || TRIAL_FREQ_HOURS));   // as shared/hosted.js keeps them
      await env.STATS.prepare('UPDATE hosted_schedules SET freq_hours = ? WHERE account = ?').bind(hours, account).run();
    }
    const row = await env.STATS.prepare('SELECT freq_hours FROM hosted_schedules WHERE account = ?').bind(account).first();
    const freqHours = await scheduleHours(env, account, now);
    return Response.json({ok: true, state: 'off', freqHours, ...(row.freq_hours !== freqHours && {askedHours: row.freq_hours}), nextRunAt: null});
  } catch (error) {
    console.error(`Always on off not read: ${error.message}`);
    return Response.json({ok: false, code: 'later'}, {status: 503});
  }
}

/** PUT or GET /api/hosted/schedule. For a moved account "off" is answered only when it is stored and everything above is done; else 503 `later`, and the app asks again (the row already says off, so nothing new starts meanwhile). */
export async function schedule(request, env, now = new Date()) {
  const asked = request.method === 'PUT' ? await request.clone().json().catch(() => null) : null;
  if (asked?.on && asked.turnOn !== true) {
    const kept = await stayOff(request, env, asked, now);
    if (kept) return kept;
  }
  const answer = await set(request, env, now);
  if (!asked || asked.on || !answer.ok) return answer;
  try {
    const install = await installOf(request, env), account = install && (await readAccount(env, install))?.id;
    if (!await offThere(env, account)) return answer;
    const {stopped, sending, failed} = await takeBackAll(env, account, now);
    if (!failed) return Response.json({ok: true, state: 'off', stopped, sending});
  } catch (error) { console.error(`Always on off not finished: ${error.message}`); }
  return Response.json({ok: false, code: 'later'}, {status: 503});
}
