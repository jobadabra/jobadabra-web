// Turning Always on off once the account's data is on our servers (shared/store/off.js). The switch itself is shared/hosted.js's; this takes back what our servers were still going to do before "off" is answered:
// every run not started ends and gives its jobs back, a running one stops before its next Send (a Send already out goes on to its result and is recorded). Nothing is deleted, and nothing that was taken back starts
// again when Always on is turned on. A form held open for its person stays: its Send is their own press. Accounts that have not moved are as before. Guard: test/unit/api/ready/ready-off.test.js.
import {installOf, schedule as set} from '../shared/hosted.js';
import {readAccount} from '../shared/pro.js';
import {installOff, offThere} from '../shared/store/off.js';
import {LIVE, endRows} from './ready-line.js';

/** What a route answers that would start something while Always on is off. */
export const OFF = {ok: false, code: 'off', error: 'Always on is off.'};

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

/** Before a run is started (`run`: its ready_batches row): true = do not start it. Off takes it back, so it never starts by itself later; no answer leaves it waiting. */
export async function offRun(env, run, now = new Date()) {
  try {
    if (!run || !await installOff(env, run.install)) return false;
    await endRows(env, run, null, now);
  } catch (error) { console.error(`run not started, Always on not read: ${error.message}`); }
  return true;
}

/** PUT or GET /api/hosted/schedule. For a moved account "off" is answered only when it is stored and everything above is done; else 503 `later`, and the app asks again (the row already says off, so nothing new starts meanwhile). */
export async function schedule(request, env, now = new Date()) {
  const asked = request.method === 'PUT' ? await request.clone().json().catch(() => null) : null;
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
