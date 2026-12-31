// Our server's hold on a job it works on for an account, from preparing on (design: docs/superpowers/specs/2026-12-30-server-store-design.md "Handover between the Mac and the server"). It is the same lock as
// api/ready-lock.js, in the same table: the account's row is `@<account>`, the computers' rows are their installs. The first to take a job holds it; a lapsed hold changes hands, never after a Send may have been pressed.
// Nothing calls this yet: it is off until the server prepares jobs by itself. Each change is one database statement or one transaction, so two takers in the same second cannot both win.
// Invariants: a turn only grows; taking a job ends the other side's turn, so a computer that wakes up is refused; only the site's clock counts. Guard: test/unit/api/ready/ready-reserve.test.js.
import {firstTurn, until} from './ready-turn.js';

export const accountRow = account => `@${account}`;
/** SQL: a computer of the account (two `?`: the account, the job) holds the job at time `?`. */
const COMPUTERS = 'SELECT install FROM pro_devices WHERE account = ?';
const HELD_BY_A_COMPUTER = `SELECT 1 FROM ready_locks WHERE job = ? AND until > ? AND owner = 'computer' AND install IN (${COMPUTERS})`;
const MAY_BE_SENT = `SELECT 1 FROM ready_attempts WHERE job = ? AND install IN (${COMPUTERS})`;

/** Takes `job` for `run`. -> {turn, until}, or {refused: 'computer' | 'server' | 'sent' | 'unknown'} when a computer has it, another run has it, a Send may have gone out, or the account is not known. */
export async function reserve(env, account, job, run, now = new Date()) {
  if (!account || !job || !run) return {refused: 'unknown'};
  const at = now.toISOString(), row = accountRow(account), free = `NOT EXISTS (${HELD_BY_A_COMPUTER}) AND NOT EXISTS (${MAY_BE_SENT})`, asked = [job, at, account, job, account];
  const mine = () => env.STATS.prepare('SELECT turn, until, batch FROM ready_locks WHERE install = ? AND job = ?').bind(row, job).first();
  const before = (await mine())?.turn || 0;
  await env.STATS.batch([
    env.STATS.prepare(`INSERT INTO ready_locks (install, job, owner, turn, batch, until, at) SELECT ?, ?, 'server', ?, ?, ?, ? WHERE ${free}
      ON CONFLICT (install, job) DO UPDATE SET turn = turn + 1, batch = excluded.batch, until = excluded.until, at = excluded.at WHERE until <= excluded.at`).bind(row, job, firstTurn(now), run, until(now), at, ...asked),
    // Whoever had it before on a computer is refused from now on: their turn is no longer the job's. Only when this run just got it.
    env.STATS.prepare(`UPDATE ready_locks SET turn = turn + 1, until = '' WHERE job = ? AND owner = 'computer' AND install IN (${COMPUTERS}) AND EXISTS (SELECT 1 FROM ready_locks WHERE install = ? AND job = ? AND batch = ? AND at = ?)`).bind(job, account, row, job, run, at)]);
  const got = await mine();   // a take always raises the turn: read back, since it says whose it is now
  if (got && got.turn > before && got.batch === run) return {turn: got.turn, until: got.until};
  if (await env.STATS.prepare(MAY_BE_SENT).bind(job, account).first()) return {refused: 'sent'};
  return {refused: await env.STATS.prepare(HELD_BY_A_COMPUTER).bind(job, at, account).first() ? 'computer' : 'server'};
}

/** Keeps the hold for 3 more minutes. -> false when it is no longer this run's: it must drop its work and write nothing. */
export async function renew(env, account, job, turn, now = new Date()) {
  const done = await env.STATS.prepare(`UPDATE ready_locks SET until = ?, at = ? WHERE install = ? AND job = ? AND owner = 'server' AND turn = ? AND until != '' AND NOT EXISTS (${MAY_BE_SENT})`)
    .bind(until(now), now.toISOString(), accountRow(account), job, turn, job, account).run();
  return !!done.meta?.changes;
}

/** Gives the job back. Nothing happens for an older turn. */
export const release = (env, account, job, turn) => env.STATS.prepare("UPDATE ready_locks SET until = '' WHERE install = ? AND job = ? AND turn = ?").bind(accountRow(account), job, turn).run();
