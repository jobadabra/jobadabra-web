// Our server's side of the handover with the person's computer: start a job only while the computer is away, stop at any step when the job or the store is no longer ours, and claim before Send (design: docs/superpowers/specs/2026-12-30-server-store-design.md
// "Handover between the Mac and the server"). Nothing calls this yet, and it answers only for the store owner's account while STORE is "owner".
// Invariants: every question a database or the store cannot answer means no; the store's id from the start is checked at every step and in the same turn as the claim; the claim is written before the press,
// never after: a fresh hold, then the sent ledger, then the store's claim, then the attempt the computer is refused by. Without the account's standing yes to the store nothing new is written about a job,
// whatever an app sends: a late word only closes a claim that is there. Guard: test/unit/api/ready/ready-handover.test.js.
import {readAccount} from '../shared/pro.js';
import {VERSIONS, storeYes} from '../shared/store/consent.js';
import {hasStore, storeOf} from '../shared/store/place.js';
import * as ledger from '../shared/store/sent.js';
import {HELD_BY_A_COMPUTER, accountRow, release, renew, reserve} from './ready-reserve.js';
import {LIVE} from './ready-line.js';
import {LOCK_MS, confirmed} from './ready-turn.js';

const ATTEMPT = /^[0-9a-f-]{36}$/;
// Names one request, so a claim is taken back only by the request that made it (shared/store/sent.js).
const callOf = holder => `${holder}/${crypto.randomUUID()}`;
const ENDS = {confirmed: ['submitted', 'sent'], moved_on: ['unknown', 'unknown'], form_open: ['unknown', 'unknown'], no_word: ['unknown', 'unknown'], not_taken: [null, '']};   // ready_attempts.state, the claim's end ('' keeps it)

// Why (1 Jan 2027): the account's copy goes live for reading first, and its yes must change nothing about a Send. STORE_SENDS is never 'on' in production: the one Send record replaces these claims, and Sends made
// meanwhile are in none of them, so turning this on later could send a job twice (docs/superpowers/specs/2027-01-01-one-send-record.md, part 6 removes it). Guard: test/guards/store-sends-off.test.js.
export const handoverOn = (env, account) => !!account && env.STORE_SENDS === 'on' && env.STORE === 'owner' && account === env.STORE_OWNER_ACCOUNT && hasStore(env);

/** Whether the account's yes to the store stands now, in one read. Throws when the database cannot answer. */
const standing = async (env, account) => (await storeYes(env, account)) === 'yes';

// Why (1 Jan 2027, Gitar on #905): an account that never said yes has no record, and the record is then not touched at all: even reading it writes the key's mark and needs SENT_KEY (shared/store/sent.js).
// Throws when the yes cannot be read.
const neverSaid = async (env, account) => (await storeYes(env, account)) === 'never';

/** One `handover` call on the account's store object. -> its answer with `status`; 503 when it could not be asked. */
async function ask(env, account, body) {
  try {
    const response = await storeOf(env, account).fetch('https://store/handover', {method: 'POST', body: JSON.stringify({account, ...body})});
    return {...(await response.json()), status: response.status};
  } catch (error) {
    console.error(`handover not answered: ${error.message}`);
    return {ok: false, status: 503};
  }
}
const refusal = got => (got.status === 409 ? 'store' : got.status === 403 ? 'consent' : 'unknown');

/** The computer says it is open and awake. -> {status, body}; 404 where the handover is off. */
export async function here(env, install) {
  let account;
  try { account = (await readAccount(env, install))?.id; } catch { return {status: 503, body: {ok: false, error: 'later'}}; }
  if (!handoverOn(env, account)) return {status: 404, body: {ok: false, error: 'not found'}};
  const got = await ask(env, account, {here: install});
  return got.status === 200 ? {status: 200, body: {ok: true}} : {status: got.status, body: {ok: false, error: got.error || 'later'}};
}

/**
 * Whether a computer of the account took this job, did not give it back, and has not been heard from since that hold ran out: it may have pressed Submit in the person's own browser while offline.
 * A computer still on the job renews it every minute, so its hold runs out only once it stopped (spec 2026-12-23, "Before our server may send", 3).
 * A job with a Send already recorded is left to `reserve`, which says `sent`.
 */
async function mayHavePressed(env, account, job, computers = {}) {
  const {results} = await env.STATS.prepare("SELECT install, until FROM ready_locks WHERE job = ? AND owner = 'computer' AND until != '' AND install IN (SELECT install FROM pro_devices WHERE account = ?) AND NOT EXISTS (SELECT 1 FROM ready_attempts WHERE job = ? AND install IN (SELECT install FROM pro_devices WHERE account = ?))").bind(job, account, job, account).all();
  return results.some(row => !(Date.parse(computers[row.install]) >= Date.parse(row.until)));
}

/** Takes `job` for `run` while every computer of the account has been silent for 3 minutes. -> {turn, until, store}, or {refused} (ready-reserve.js, 'off', 'computer here', 'consent', 'unknown'). */
export async function startJob(env, account, job, run, now = new Date()) {
  if (!handoverOn(env, account)) return {refused: 'off'};
  const seen = await ask(env, account, {away: true});
  if (seen.status !== 200) return {refused: refusal(seen)};
  if (!(now.getTime() - Date.parse(seen.lastSeen) >= LOCK_MS)) return {refused: 'computer here'};   // never heard from is not away
  if (await mayHavePressed(env, account, job, seen.computers)) return {refused: 'computer'};
  const hold = await reserve(env, account, job, run, now);
  return hold.refused ? hold : {...hold, store: seen.store};
}

/** Before each step. -> {ok: true}, or {ok: false, why} and the run stops: the hold is given back, so the job goes back to the computer, not sent. */
export async function stepJob(env, account, job, {turn, store}, now = new Date()) {
  const seen = store ? await ask(env, account, {away: true, known: store}) : {status: 503};
  const why = seen.status !== 200 ? refusal(seen) : (await renew(env, account, job, turn, now)) ? '' : 'lost';
  if (!why) return {ok: true};
  await release(env, account, job, turn);
  return {ok: false, why};
}

/** Right before Send. -> {press: true, claim} only when every claim is written; else {press: false, why}: 'lost' | 'claimed' | 'store' | 'consent' | 'unknown'. */
export async function sendJob(env, account, job, {turn, store, urlKey, attempt}, now = new Date()) {
  const no = why => ({press: false, why});
  if (!handoverOn(env, account) || !store || !urlKey || !ATTEMPT.test(String(attempt || ''))) return no('unknown');
  if (!(await renew(env, account, job, turn, now))) return no('lost');   // a hold that ran out during the last step, renewed now or no press
  // The attempt's row is what a press needs: once it is written, asking again presses nothing and takes nothing back.
  const written = () => env.STATS.prepare('SELECT 1 AS x FROM ready_attempts WHERE install = ? AND job = ?').bind(accountRow(account), job).first();
  if (await written()) return no('claimed');
  const yes = await standing(env, account).catch(() => null);
  if (!yes) return no(yes === null ? 'unknown' : 'consent');
  const call = callOf('server');
  const sent = await ledger.claimJob(env, account, urlKey, now, {attempt, call, yes: VERSIONS.store});
  if (!sent.ok) return no(sent.state ? 'claimed' : 'unknown');
  const got = await ask(env, account, {claim: {urlKey, writer: 'server', attempt, call}, known: store});
  const undo = async why => {
    if (await written()) return no('claimed');   // another call of this attempt got there first and may be pressing
    // Only a claim this call made, by its id, or by the attempt when the store's answer was lost.
    if (!sent.again) await endClaim(env, account, urlKey, got.claim, 'failed_before_send', now, {attempt, writer: 'server', call});
    await release(env, account, job, turn);
    return no(why);
  };
  if (got.status !== 200) return undo(refusal(got));
  if (!got.ok || !got.claim) return undo('claimed');
  // The attempt is written only while the hold is still this run's, in one statement: a computer that took the job just now ended the turn.
  const made = await env.STATS.prepare(`INSERT INTO ready_attempts (install, session, job, attempt, batch, at) SELECT ?, 'server', ?, ?, '', ? WHERE EXISTS (SELECT 1 FROM ready_locks WHERE install = ? AND job = ? AND owner = 'server' AND turn = ? AND until > ?) AND NOT EXISTS (${HELD_BY_A_COMPUTER})
    ON CONFLICT DO NOTHING`).bind(accountRow(account), job, attempt, now.toISOString(), accountRow(account), job, turn, now.toISOString(), job, now.toISOString(), account).run();
  return made.meta?.changes ? {press: true, claim: got.claim} : undo('lost');
}

/** How the server's Send ended (`ended` as api/ready-lock.js ENDED). Recorded even when the store changed. -> false when it was not for this attempt, or could not be written everywhere: say it again, that is harmless. */
export async function finishJob(env, account, job, {turn, attempt, claim, urlKey, ended}, now = new Date()) {
  if (!(ended in ENDS)) return false;
  const [state, end] = ENDS[ended], row = () => env.STATS.prepare('SELECT ended FROM ready_attempts WHERE install = ? AND job = ? AND attempt = ?').bind(accountRow(account), job, attempt).first();
  // A proof wins over every word before it, also the person's "No"; any other end is only the first word.
  if (ended === 'confirmed') {
    if (!(await row())) return false;
    await confirmed(env, accountRow(account), job, attempt, now);
  } else if (!(await env.STATS.prepare('UPDATE ready_attempts SET state = ?, ended = ? WHERE install = ? AND job = ? AND attempt = ? AND ended IS NULL').bind(state, ended, accountRow(account), job, attempt).run()).meta?.changes && (await row())?.ended !== ended) return false;
  const written = !end || await endClaim(env, account, urlKey, claim, end, now, {attempt, writer: 'server'});
  await release(env, account, job, turn);
  return written;
}

// The account's rows of one attempt: any of its computers, or our server.
const ROWS_OF = 'attempt = ? AND (install = ? OR install IN (SELECT install FROM pro_devices WHERE account = ?))';
const rowOf = (env, account, attempt) => env.STATS.prepare(`SELECT install, state, ended FROM ready_attempts WHERE ${ROWS_OF}`).bind(attempt, accountRow(account), account).first();

/** The account's open or unproven claims of the job, the ledger's and the store's, each with the way to free it while the same request holds it. -> null when either could not be asked. */
async function claimsOf(env, account, urlKey, now) {
  let kept;
  try { kept = (await neverSaid(env, account)) ? null : await ledger.openClaim(env, account, urlKey); } catch (error) { console.error(`claim not read: ${error.message}`); return null; }
  const got = await ask(env, account, {held: urlKey});
  if (got.status === 503) return null;
  return [kept && {...kept, free: () => ledger.answerNotSent(env, account, urlKey, kept.attempt, now, kept).catch(() => null)},
    got.held && {...got.held, free: () => ask(env, account, {notSent: {urlKey, attempt: got.held.attempt, was: {call: got.held.call, at: got.held.at}}}).then(done => (done.status === 503 ? null : done))}].filter(claim => claim?.attempt);
}

/**
 * The person's "No" from computer `install` about a claim it has no row for: another computer's Send that was never proven, or a request that died between the claim and the permit. Any computer of the account may
 * answer for it, once the claim is older than a lock (a permit still on its way), and only while the request that holds it is the one read here. It opens the job for their own Send only.
 * `own`: this computer has a row of its own for the job (its own claim and our server's, when it has none, are answered from their rows). `about`: the attempt the answer names.
 * Why (1 Jan 2027): an answer about this computer's own Send frees no other attempt that has a row: the person was not asked about that one, and it may have gone. -> 'freed' | 'young' | 'later' | ''.
 */
export async function settleElsewhere(env, account, install, own, about, urlKey, now = new Date()) {
  const claims = await claimsOf(env, account, urlKey, now);
  if (!claims) return 'later';
  // Every claim is judged before any is freed: one that is young in one place frees nothing in the other.
  const open = [], mine = own && !about ? own.attempt : '';
  for (const claim of claims) {
    // Why (1 Jan 2027, #937 review): an answer frees only the attempt it names, with or without a row here: a late "No" about an older Send must not free a newer one.
    if (about && claim.attempt !== about) continue;
    const row = await rowOf(env, account, claim.attempt), server = row?.install === accountRow(account);
    if (row && (row.install === install || (server && !own) || row.ended === 'confirmed' || row.state === 'submitted' || (mine && claim.attempt !== mine))) continue;
    if (!(now.getTime() - Date.parse(claim.at) >= LOCK_MS)) return 'young';
    // Our server's night keeps its attempt under the computer that handed the job over: while that run still works on the job, a "No" is too early.
    if (await env.STATS.prepare(`SELECT 1 AS x FROM ready_jobs WHERE attempt = ? AND cleared_at IS NULL AND state IN ${LIVE}`).bind(claim.attempt).first()) return 'young';
    if (server && await env.STATS.prepare('SELECT 1 AS x FROM ready_locks l JOIN ready_attempts a ON a.install = l.install AND a.job = l.job WHERE a.install = ? AND a.attempt = ? AND l.until > ?').bind(accountRow(account), claim.attempt, now.toISOString()).first()) return 'young';
    open.push(claim);
  }
  // The ledger goes first: refused or unwritten there, the store is left alone. Freed in one place only is not freed: the same "No" is asked again, and frees what is left.
  let found = '';
  for (const claim of open) {
    const freed = await claim.free();
    if (!freed) return 'later';
    if (!freed.ok) return 'young';   // another request holds it since
    await env.STATS.prepare(`UPDATE ready_attempts SET state = 'not_submitted', ended = 'person_not_sent' WHERE ${ROWS_OF} AND COALESCE(state, '') != 'submitted'`).bind(claim.attempt, accountRow(account), account).run();
    found = 'freed';
  }
  return found;
}

/** The open claim that keeps computer `install` from sending, when it is another computer's (or nobody's row): its attempt, for the app to ask "did it go?" about. '' otherwise. */
export async function othersClaim(env, account, install, urlKey, now = new Date()) {
  for (const claim of await claimsOf(env, account, urlKey, now) || []) {
    const row = await rowOf(env, account, claim.attempt);
    if (!row || (row.install !== install && row.install !== accountRow(account) && row.ended !== 'confirmed' && row.state !== 'submitted')) return claim.attempt;
  }
  return '';
}

/** Their "Yes" from a computer with no row for the job: the rows of the claimed attempts say so too. Closing the job is the caller's. */
export async function sentElsewhere(env, account, urlKey, now = new Date()) {
  for (const claim of await claimsOf(env, account, urlKey, now) || []) await env.STATS.prepare(`UPDATE ready_attempts SET state = 'submitted', ended = 'person_sent' WHERE ${ROWS_OF} AND COALESCE(ended, '') != 'confirmed'`).bind(claim.attempt, accountRow(account), account).run();
}

/** The person answered "No, it was not sent" about a Send of our server: from now only their own Send may claim the job. */
export async function notSent(env, account, urlKey, attempt, now = new Date()) {
  if (!handoverOn(env, account) || !urlKey) return true;
  const write = async () => { if (!(await neverSaid(env, account))) await ledger.answerNotSent(env, account, urlKey, attempt, now); };
  const wrote = await write().then(() => true, error => { console.error(`answer not written: ${error.message}`); return false; });   // unwritten, the ledger keeps refusing, which is the safe side
  const got = await ask(env, account, {notSent: {urlKey, attempt}});
  return wrote && got.status !== 503;
}

// A claim's state in the words the app reads (api/ready-lock.js STATE): only the person's "No" differs; every other one reads as "it may have gone out".
const appWord = state => (state === 'not_sent' ? 'not_submitted' : state);

// Why (1 Jan 2027): with no standing yes nothing new is recorded, but what was recorded under an earlier one still holds: a job it names is not sent again by itself. Only read here.
async function heldBefore(env, account, urlKey, {person, attempt}) {
  const row = await ledger.jobRow(env, account, urlKey);
  const theirs = row && attempt && row.attempt === attempt && (row.state === 'claimed' || row.state === 'claimed_by_person');   // this very Send asking again
  return !row || theirs || (person && row.state === 'not_sent') ? null : {refused: 'already', state: appWord(row.state)};
}

/** A computer's Send (or our server's own, `writer`: api/ready-server-claim.js), before its permit: the ledger, then the store. -> {claim} or {refused: 'already' | 'later', state}; nothing is left claimed when refused.
 *  null: no standing yes, so nothing is claimed and the computer goes on as one without a copy. A job recorded earlier is still refused. */
export async function claimForComputer(env, account, urlKey, {person, attempt, install, writer = 'mac', call = callOf(install)}, now = new Date()) {
  const by = person ? 'person' : undefined;
  try {
    const yes = await storeYes(env, account);
    if (yes === 'never') return null;
    if (yes !== 'yes') return await heldBefore(env, account, urlKey, {person, attempt});
  } catch (error) {
    console.error(`send not claimed: ${error.message}`);
    return {refused: 'later'};
  }
  const sent = await ledger.claimJob(env, account, urlKey, now, {by, attempt, call, yes: VERSIONS.store});
  if (!sent.ok) return sent.state ? {refused: 'already', state: appWord(sent.state)} : {refused: 'later'};
  const got = await ask(env, account, {claim: {urlKey, writer, by, attempt, call}});
  if (got.status === 200 && got.ok && got.claim) return {claim: got.claim, again: !!sent.again, call};
  // A claim this attempt already held is not this call's to take back.
  if (!sent.again) await endClaim(env, account, urlKey, null, 'failed_before_send', now, {attempt, writer, call});
  return got.status === 200 ? {refused: 'already', state: appWord(got.state)} : {refused: 'later'};
}

/** How the Send of `attempt` ended: `end` is 'sent', 'unknown' or 'failed_before_send'. 'sent' needs no claim id. -> false when the ledger or the store could not be written; the claim then stays, nobody sends by itself. */
export async function endClaim(env, account, urlKey, claim, end, now = new Date(), {attempt = null, writer, call = null} = {}) {
  const got = claim || end === 'sent' || attempt ? await ask(env, account, {finish: {urlKey, claim, state: end, attempt, writer, call}}) : {status: 200};
  const write = async () => { if (!(await neverSaid(env, account))) await ledger.endJob(env, account, urlKey, end, now, attempt, call, {yes: VERSIONS.store}); };
  const wrote = await write().then(() => true, error => { console.error(`send end not written: ${error.message}`); return false; });
  return wrote && got.status !== 503;
}

/** The person's press heard where the job could not be claimed for it. -> false when not written: the computer says it again. */
export async function pressKept(env, account, urlKey, attempt, now = new Date()) {
  return ledger.pressedElsewhere(env, account, urlKey, attempt, now, {yes: VERSIONS.store}).then(() => true, error => { console.error(`press not written: ${error.message}`); return false; });
}

/** The claim's end for how a computer says its Send ended; '' keeps it (`not_taken`: the same attempt may press again). */
export const claimEnd = ended => ENDS[ended]?.[1] || '';
