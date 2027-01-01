// The sent ledger that survives deleting the store (spec "Sent history by account"): one row per account and job in the EU database (RECORDS), so no job is applied to twice.
// The job is a number made with SENT_KEY (the owner sets it, never changed): no link, title or company is stored. The account is part of it, so two accounts' rows for one job do not match.
// Invariants: a proof of sending always wins: it is written over any other word, and nothing afterwards changes it. Every other end touches only the claim of its own attempt. The attempt that holds an open claim gets it back when the same computer asks again
// (its answer was lost). `call` names the request (`<install or 'server'>/<random>`): only the request that made a claim can take it back, and not once another has asked. A claim is written BEFORE anyone may press Send; a database that cannot answer, is not bound, or has no SENT_KEY means no claim; only "nothing was pressed" removes a row;
// 'sent' and 'unknown' are never claimed again, unless the person says it was not sent: then only the person's own Send may claim it, also after one that pressed nothing. Never read from STATS. With another
// SENT_KEY than the one the ledger was made with, every job would look new: then nothing is claimed, ended or answered. Guard: test/unit/shared/store/sent.test.js, test/guards/store-eu.test.js.
const ENDS = ['sent', 'unknown', 'failed_before_send'];
// A new row is a job kept about a person: with `yes` (the version of the words) it is made only while the account's yes to the store stands, asked in the same statement, so a deletion cannot slip between.
const YES = "(SELECT withdrawn_at IS NULL AND version = ? FROM store_consents WHERE account = ? AND kind = 'store' ORDER BY id DESC LIMIT 1) = 1";
const onlyWith = (env, sql, values, yes, account) => env.RECORDS.prepare(yes === undefined ? `${sql} VALUES (${values.map(() => '?').join(', ')})` : `${sql} SELECT ${values.map(() => '?').join(', ')} WHERE ${YES}`).bind(...values, ...(yes === undefined ? [] : [yes, account]));

// The claim row holds one attempt. Every press with an open outcome is also listed (sent_presses), and freeing the row hands it to another listed one, in the statement that frees it.
const OTHER = '(SELECT p.attempt FROM sent_presses p WHERE p.account = sent_jobs.account AND p.job = sent_jobs.job AND p.attempt != sent_jobs.attempt LIMIT 1)';
const FREED = `state = CASE WHEN ${OTHER} IS NULL THEN 'not_sent' ELSE 'unknown' END, attempt = COALESCE(${OTHER}, attempt)`;
const dropPress = (env, account, job, attempt) => env.RECORDS.prepare('DELETE FROM sent_presses WHERE account = ? AND job = ? AND attempt = ?').bind(account, job, String(attempt || '')).run();
// Listed BEFORE the row is written: a release in between then finds it. A new line only with the yes, or beside a row already kept.
async function listPress(env, account, job, attempt, yes) {
  if (!attempt) return;
  const guard = yes === undefined ? ' VALUES (?, ?, ?)' : ` SELECT ?, ?, ? WHERE ${YES} OR EXISTS (SELECT 1 FROM sent_jobs WHERE account = ? AND job = ?)`;
  await env.RECORDS.prepare(`INSERT OR IGNORE INTO sent_presses (account, job, attempt)${guard}`).bind(account, job, attempt, ...(yes === undefined ? [] : [yes, account, account, job])).run();
}

async function jobNumber(env, account, urlKey) {
  if (typeof env.SENT_KEY !== 'string' || env.SENT_KEY.length < 32) throw new Error('SENT_KEY is not set');
  if (!account || !urlKey) throw new Error('a sent row needs the account and the job');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SENT_KEY), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(JSON.stringify([account, urlKey])));
  return [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// The first claim writes the key's mark; every later claim and end must give the same one.
async function sameKey(env) {
  const mark = await jobNumber(env, '#key', '#key');
  await env.RECORDS.prepare('INSERT OR IGNORE INTO sent_key (one, mark) VALUES (1, ?)').bind(mark).run();
  if ((await env.RECORDS.prepare('SELECT mark FROM sent_key WHERE one = 1').bind().first())?.mark !== mark) throw new Error('SENT_KEY is not the one the sent ledger was made with');
}

/** Takes the job for one Send; `by` 'person' is the person's own press. -> {ok} | {ok, again} when this attempt already holds it | {ok: false, state} when it is held | {ok: false, error: 'unavailable'}. Never throws. */
export async function claimJob(env, account, urlKey, now = new Date(), {by, attempt = null, call = null, yes} = {}) {
  try {
    await sameKey(env);
    const job = await jobNumber(env, account, urlKey);
    const made = await onlyWith(env, 'INSERT OR IGNORE INTO sent_jobs (account, job, state, at, attempt, call)', [account, job, 'claimed', now.toISOString(), attempt, call], yes, account).run();
    if (made.meta.changes === 1) return {ok: true};
    if (by === 'person') {
      const again = await env.RECORDS.prepare("UPDATE sent_jobs SET state = 'claimed_by_person', at = ?, attempt = ?, call = ? WHERE account = ? AND job = ? AND state = 'not_sent'").bind(now.toISOString(), attempt, call, account, job).run();
      if (again.meta.changes === 1) return {ok: true};
    }
    const holder = call ? call.slice(0, call.indexOf('/') + 1) : '';
    if (attempt) {
      const back = await env.RECORDS.prepare("UPDATE sent_jobs SET call = ?, at = ? WHERE account = ? AND job = ? AND attempt = ? AND state IN ('claimed', 'claimed_by_person') AND substr(COALESCE(call, ''), 1, ?) = ?").bind(call, now.toISOString(), account, job, attempt, holder.length, holder).run();
      if (back.meta.changes === 1) return {ok: true, again: true};
    }
    const held = await env.RECORDS.prepare('SELECT state FROM sent_jobs WHERE account = ? AND job = ?').bind(account, job).first();
    return held || yes === undefined ? {ok: false, state: held?.state ?? 'claimed'} : {ok: false, error: 'unavailable'};   // no row and nothing made: the yes was just taken back, so ask again
  } catch (error) {
    console.error(`send not claimed: ${error.message}`);   // else a wrong SENT_KEY or a missing table refuses every Send as "later" without a trace
    return {ok: false, error: 'unavailable'};
  }
}

/**
 * A person's press was heard where the job could not be claimed for it: the row becomes that press's, outcome unknown, so another attempt's "it did not go" frees nothing. Throws when it cannot be written.
 * One statement, also over a row released (or never made) since the refusal: a press must not fall between the two (#905 review). A new row only with the yes.
 */
export async function pressedElsewhere(env, account, urlKey, attempt, now = new Date(), {yes} = {}) {
  const job = await jobNumber(env, account, urlKey), guard = yes === undefined ? '' : ` WHERE ${YES} OR EXISTS (SELECT 1 FROM sent_jobs WHERE account = ? AND job = ?)`;
  await listPress(env, account, job, attempt, yes);
  const values = [account, job, 'unknown', now.toISOString(), attempt], made = `INSERT INTO sent_jobs (account, job, state, at, attempt)${yes === undefined ? ' VALUES (?, ?, ?, ?, ?)' : ` SELECT ?, ?, ?, ?, ?${guard}`}`;
  await env.RECORDS.prepare(`${made} ON CONFLICT (account, job) DO UPDATE SET state = 'unknown', at = excluded.at, attempt = excluded.attempt, call = NULL WHERE sent_jobs.state IN ('claimed', 'claimed_by_person', 'not_sent') AND COALESCE(sent_jobs.attempt, '') != excluded.attempt`)
    .bind(...values, ...(yes === undefined ? [] : [yes, account, account, job])).run();
}

// A proof over whatever row is there, yes or no; a new row only with the yes. Why (1 Jan 2027, #937 review): one statement, so that no claim or release can fall between the two and lose the proof.
async function prove(env, account, job, at, attempt, yes) {
  const guard = yes === undefined ? '' : ` WHERE ${YES} OR EXISTS (SELECT 1 FROM sent_jobs WHERE account = ? AND job = ?)`;
  const values = [account, job, 'sent', at, attempt], made = `INSERT INTO sent_jobs (account, job, state, at, attempt)${yes === undefined ? ' VALUES (?, ?, ?, ?, ?)' : ` SELECT ?, ?, ?, ?, ?${guard}`}`;
  await env.RECORDS.prepare(`${made} ON CONFLICT (account, job) DO UPDATE SET state = 'sent', at = excluded.at, attempt = excluded.attempt WHERE sent_jobs.state != 'sent'`)
    .bind(...values, ...(yes === undefined ? [] : [yes, account, account, job])).run();
}

/** How the Send of `attempt` ended. 'sent' is a proof: it is written whatever is there (no claim, "not sent", another attempt's claim). Every other end changes only this attempt's open claim, and 'failed_before_send' only while `call` is still its own.
 *  Throws when it could not be written: the row then stays 'claimed', which only the same attempt gets back. */
export async function endJob(env, account, urlKey, state, now = new Date(), attempt = null, call = null, {yes} = {}) {
  if (!ENDS.includes(state)) throw new Error('a send ends as sent, unknown or failed_before_send');
  await sameKey(env);
  const job = await jobNumber(env, account, urlKey), at = now.toISOString();
  if (state === 'sent') await prove(env, account, job, at, attempt, yes);
  else if (state === 'failed_before_send') {
    // Another press is open on this job: the row is that one's, not free.
    await env.RECORDS.prepare(`UPDATE sent_jobs SET state = 'unknown', attempt = ${OTHER}, at = ?, call = NULL WHERE account = ? AND job = ? AND attempt IS ? AND call IS ? AND state IN ('claimed', 'claimed_by_person') AND ${OTHER} IS NOT NULL`).bind(at, account, job, attempt, call).run();
    // Why (1 Jan 2027, Codex on #938): each release asks in the same statement: a press listed since the one above keeps the row, and its own write then takes it.
    await env.RECORDS.prepare(`DELETE FROM sent_jobs WHERE account = ? AND job = ? AND attempt IS ? AND call IS ? AND state = 'claimed' AND ${OTHER} IS NULL`).bind(account, job, attempt, call).run();
    await env.RECORDS.prepare(`UPDATE sent_jobs SET state = 'not_sent', at = ? WHERE account = ? AND job = ? AND attempt IS ? AND call IS ? AND state = 'claimed_by_person' AND ${OTHER} IS NULL`).bind(at, account, job, attempt, call).run();
    await dropPress(env, account, job, attempt);
  } else {
    await listPress(env, account, job, attempt, yes);
    await env.RECORDS.prepare("UPDATE sent_jobs SET state = ?, at = ? WHERE account = ? AND job = ? AND attempt IS ? AND state IN ('claimed', 'claimed_by_person')").bind(state, at, account, job, attempt).run();
  }
}

/** The job's row, whatever its state: {state, attempt} or null. Reads only; throws when it cannot be read. */
export async function jobRow(env, account, urlKey) {
  await sameKey(env);
  return env.RECORDS.prepare('SELECT state, attempt FROM sent_jobs WHERE account = ? AND job = ?').bind(account, await jobNumber(env, account, urlKey)).first();
}

/** The open or unproven claim of the job: {attempt, at, call} or null. */
export async function openClaim(env, account, urlKey) {
  await sameKey(env);
  return env.RECORDS.prepare("SELECT attempt, at, call FROM sent_jobs WHERE account = ? AND job = ? AND state IN ('claimed', 'claimed_by_person', 'unknown')").bind(account, await jobNumber(env, account, urlKey)).first();
}

/** The person answered "No, it was not sent" about `attempt`: from now only their own Send may claim the job. -> {ok}; false when that attempt's claim is not open or unproven (an answer
 *  repeated after a newer claim frees nothing). Throws when it could not be written. */
export async function answerNotSent(env, account, urlKey, attempt, now = new Date(), was = null) {
  await sameKey(env);
  const job = await jobNumber(env, account, urlKey);
  // `was` {call, at}: only the claim exactly as it was read; one asked for again since is left alone.
  const same = was ? ' AND call IS ? AND at = ?' : '';
  const done = await env.RECORDS.prepare(`UPDATE sent_jobs SET ${FREED}, at = ? WHERE account = ? AND job = ? AND attempt = ? AND state IN ('claimed', 'claimed_by_person', 'unknown')${same}`).bind(now.toISOString(), account, job, String(attempt || ''), ...(was ? [was.call ?? null, was.at] : [])).run();
  // Their "No" is about this attempt also where another holds the row; a claim asked for again since it was read (`was`) keeps its line.
  if (!was || done.meta.changes === 1) await dropPress(env, account, job, attempt);
  return {ok: done.meta.changes === 1};
}
