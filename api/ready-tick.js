// Ready to send, the cron side (spec docs/superpowers/specs/2026-10-17-ready-to-send.md): on the existing 5-minute tick, a queued night whose fill time has come gets its night token and one message on the Queue `apply-runs`
// (the runner Worker workers/ready-runner starts the container from it); a night still running past its end is finished (its unfilled jobs are "failed: timeout"), its cost reported and its tabs closed.
// Nothing starts without the Queue binding (not created until the owner says so) or while READY_TO_SEND is off. Guard: test/unit/api/ready/ready-wiring.test.js.
import {cloudOn} from './ready-consent.js';
import {listed} from '../shared/ready-test.js';
import {endHolds, keepsForm, mayHold, notHeld} from './ready-hold.js';
import {closeNight} from './ready-morning.js';
import {ENDED, LIVE} from './ready-line.js';
import {readyOn, reportNight, start} from './ready.js';
import {mailNight} from './ready-mail.js';
import {stopAll, stoppedAt} from './ready-stop-all.js';
import {OFF, offRun} from './ready-off.js';

export const SITE = 'https://www.jobadabra.top', MAX_STARTS = 3;

// -> {started, finished}
export async function tick(env, now = new Date()) {
  const out = {started: 0, finished: 0};
  if (env.STATS) await endHolds(env, now, readyOn(env));   // also with Ready to send off: a held form costs money until it is closed
  if (!readyOn(env) || !env.STATS) return out;
  if (await stoppedAt(env)) await stopAll(env, now);   // a run that could not be ended, or slipped in as the switch was pressed
  const stamp = now.toISOString();
  const {results: over} = await env.STATS.prepare("SELECT * FROM ready_batches WHERE state IN ('running', 'capped') AND expires_at < ?").bind(stamp).all();
  for (const row of over) {
    await env.STATS.prepare(`UPDATE ready_jobs SET state = ${ENDED}, wall = 'timeout', at = ?, step = NULL, step_n = NULL WHERE batch = ? AND state IN ${LIVE}`).bind(stamp, row.id).run();
    await env.STATS.prepare("UPDATE ready_batches SET state = 'finished', finished_at = ? WHERE id = ?").bind(stamp, row.id).run();
    if (row.state === 'running') await reportNight(env, row, now);   // a capped night was reported when it was capped
    await mailNight(env, row, now);   // running or capped: the night's time is up, so every form that will report has (the claim keeps it to one mail)
    if (!await keepsForm(env, row)) await closeNight(env, row.id);
    out.finished++;
  }
  if (!env.READY_QUEUE) return out;
  const {results: due} = await env.STATS.prepare("SELECT * FROM ready_batches WHERE state = 'queued' AND (fill_at IS NULL OR fill_at <= ?) ORDER BY created_at LIMIT 100").bind(stamp).all();
  for (const row of due.filter(each => (!each.run || cloudOn(env, each.install)) && (env.TICK_ONLY !== 'ready' || listed(env, each.install)))) {
    if (out.started >= MAX_STARTS) break;   // the switch off also stops a scheduled run already queued (its data still goes after 24 h); on staging (TICK_ONLY) only a named test install's runs start: anyone can reach that address, and a container costs money
    const sent = await dispatch(env, row.id, now);   // 'taken' when another tick took it, or it waits for its employer's other form (api/ready-employer.js); a Queue that refuses puts the night back to queued: the next tick tries again
    if (sent === 'sent') out.started++;
  }
  return out;
}

// The owner's "run it now" (a test, or a night he wants early): his latest queued night of that task (`fill`, or `readiness`: api/ready-read.js) starts at once, as the cron would start it. -> {status, body}
export async function runNow(env, install, now = new Date(), task = 'fill') {
  if (!env.READY_QUEUE) return {status: 503, body: {ok: false, error: 'not wired: the Queue is not set up'}};
  const row = await env.STATS.prepare("SELECT id FROM ready_batches WHERE install = ? AND task = ? AND state = 'queued' ORDER BY created_at DESC LIMIT 1").bind(install, task).first();
  if (!row) return {status: 404, body: {ok: false, error: 'no queued night to run'}};
  return startBatch(env, row.id, now);
}

// One queued night starts at once: its token and one message on the Queue (the caller checked READY_QUEUE). -> {status, body}
export async function startBatch(env, id, now = new Date()) {
  const sent = await dispatch(env, id, now);
  if (sent === 'off') return {status: 503, body: OFF};
  if (sent === 'taken') return {status: 409, body: {ok: false, error: 'already started'}};
  if (sent === 'refused') return {status: 502, body: {ok: false, error: 'the queue refused the night'}};
  return {status: 202, body: {ok: true, batch: id}};
}

// The night's token, then its one message. A message that cannot be sent must not leave the night "running" with nothing to start it (19 Oct 2026: forms sat on
// "waiting" for 2 h): it goes back to queued. -> 'sent' | 'taken' (already started) | 'off' (Always on is off: taken back) | 'refused' (the Queue threw).
async function dispatch(env, id, now) {
  if (await stoppedAt(env)) return 'refused';   // everything is stopped: it stays queued, and stopAll ends what was open
  const off = await offRun(env, await env.STATS.prepare('SELECT * FROM ready_batches WHERE id = ?').bind(id).first(), now);
  if (off) return off === true ? 'off' : 'refused';   // not read: it stays queued for the next tick
  const token = await start(env, id, now);
  if (!token) return 'taken';
  let hold = false;
  try {
    const row = await env.STATS.prepare('SELECT * FROM ready_batches WHERE id = ?').bind(id).first();
    hold = await mayHold(env, row, now);
    await env.READY_QUEUE.send({batch: id, token, site: env.READY_SITE || SITE, task: row?.task || 'fill', ...(hold ? {hold} : {})});
  } catch {
    await env.STATS.prepare("UPDATE ready_batches SET state = 'queued', expires_at = NULL WHERE id = ? AND state = 'running'").bind(id).run();
    if (hold) await notHeld(env, id);
    return 'refused';
  }
  return 'sent';
}
