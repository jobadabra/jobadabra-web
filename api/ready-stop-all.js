// The one switch that stops everything our form servers do, for everyone, the owner's own install and test installs included, at once and with no deploy: /admin/operations/form-servers.
// Owner's coordinator, 24 Dec 2026, for opening Apply for me to everyone: "one switch that stops everything at once, tried once"; "it must also stop the owner's install and running work". READY_CLOUD and READY_AUTO are for opening: neither
//   reaches the owner's install or a fill under way, and each needs a deploy.
// Design: one row in the database (ready_stop), read at each new run (api/ready.js batch), each start (api/ready-tick.js) and each Send (api/ready-auto.js reserve, api/ready-held-press.js). Stopping writes the row first, then ends every open run
//   through the person's own Stop (api/ready-line.js endRows): the server hears it at its next step, a few seconds later, and each job goes back to its person.
// Invariants: a job whose Send may already have gone out is left to report, never put back; a form kept open for its person stays open, only its Send waits; nothing starts by itself when it is switched on again but new runs;
//   a database that does not answer counts as stopped for a Send. Guard: test/unit/api/ready/ready-stop-all.test.js.
import {alertOwner} from '../shared/notify-send.js';
import {formServersCard} from '../shared/owner-cards.js';
import {LIVE, endRows} from './ready-line.js';

const LINK = {text: 'Open the form servers', url: 'https://www.jobadabra.top/admin/operations/form-servers'};
// The owner hears each press once. A message that does not go out never holds the switch.
const tell = (env, facts) => alertOwner(env, 'form-servers', {text: formServersCard({...facts, link: LINK}).text, html: true, level: facts.on ? 'ok' : 'problem'}).catch(error => console.error(`form servers: not told: ${error.message}`));

/** When everything was stopped, or null while the servers work. The migration not applied yet: nobody can have stopped them. */
export async function stoppedAt(env) {
  try { return (await env.STATS.prepare('SELECT at FROM ready_stop WHERE id = 1').first())?.at || null; } catch (error) { if (/no such table/i.test(error.message)) return null; throw error; }
}
/** For a Send: not knowing is a no. */
export const mayNotSend = async env => { try { return !!await stoppedAt(env); } catch { return true; } };

const OPEN = "state IN ('queued', 'running', 'capped')";
const pressedNow = async env => (await env.STATS.prepare(`SELECT COUNT(*) AS n FROM ready_jobs j JOIN ready_batches b ON b.id = j.batch WHERE b.${OPEN} AND j.attempt IS NOT NULL AND j.cleared_at IS NULL AND j.state IN ${LIVE}`).first()).n;

/** Stops everything. Pressed again it goes on where a failed one ended. -> {at, runs, pressed, failed}: the runs ended now, the jobs whose Send may be out, and the runs that could not be ended (their next step or Send is refused all the same). */
export async function stopAll(env, now = new Date()) {
  const first = !!(await env.STATS.prepare('INSERT INTO ready_stop (id, at) VALUES (1, ?) ON CONFLICT (id) DO NOTHING').bind(now.toISOString()).run()).meta?.changes;
  const {results} = await env.STATS.prepare(`SELECT * FROM ready_batches WHERE ${OPEN}`).all();
  let runs = 0, failed = 0;
  for (const run of results) {
    try { if (await endRows(env, run, null, now, 'stopped_all')) runs += 1; } catch (error) { failed += 1; console.error(`run not ended by the stop: ${error.message}`); }
  }
  const pressed = await pressedNow(env);
  await env.STATS.prepare('UPDATE ready_stop SET runs = runs + ?, pressed = ? WHERE id = 1').bind(runs, pressed).run();
  if (first) await tell(env, {runs, pressed});
  return {at: await stoppedAt(env), runs, pressed, failed};
}

/** New runs are taken again. What was stopped stays stopped. */
export async function startAgain(env) {
  const {meta} = await env.STATS.prepare('DELETE FROM ready_stop WHERE id = 1').run();
  if (meta?.changes) await tell(env, {on: true});
  return {};
}

/** What the admin page shows: counts and times only. -> {stopped: {at, runs, pressed} | null, now: {waiting, running, held}, last: the newest run's time or ''}. */
export async function stateOfAll(env) {
  const one = sql => env.STATS.prepare(sql).first();
  const stopped = await one('SELECT at, runs, pressed FROM ready_stop WHERE id = 1');
  const jobs = await one(`SELECT COALESCE(SUM(j.state = 'queued'), 0) AS waiting, COALESCE(SUM(j.state = 'filling'), 0) AS running FROM ready_jobs j JOIN ready_batches b ON b.id = j.batch WHERE b.${OPEN} AND j.cleared_at IS NULL`);
  const {held} = await one('SELECT COUNT(*) AS held FROM ready_batches WHERE held = 1 AND deleted_at IS NULL'), {last} = await one('SELECT MAX(created_at) AS last FROM ready_batches');
  return {stopped, now: {...jobs, held}, last: last || ''};
}
