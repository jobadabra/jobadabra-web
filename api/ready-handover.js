// Our server's side of the handover with the person's computer: start a job only while the computer is away, stop at any step when the job or the store is no longer ours, and claim before Send (design: docs/superpowers/specs/2026-12-30-server-store-design.md
// "Handover between the Mac and the server"). Nothing calls this yet, and it answers only for the store owner's account while STORE is "owner".
// Invariants: every question a database or the store cannot answer means no; the store's id from the start is checked at every step and in the same turn as the claim; the claim is written before the press,
// never after: a fresh hold, then the sent ledger, then the store's claim, then the attempt the computer is refused by. Guard: test/unit/api/ready/ready-handover.test.js.
import {accountOf} from '../shared/pro.js';
import {hasStore, storeOf} from '../shared/store/place.js';
import * as ledger from '../shared/store/sent.js';
import {agreed, answered as saidYes} from '../shared/store/consent.js';
import {HELD_BY_A_COMPUTER, accountRow, release, renew, reserve} from './ready-reserve.js';
import {LOCK_MS, confirmed} from './ready-turn.js';

const ATTEMPT = /^[0-9a-f-]{36}$/;
// Names one request, so a claim is taken back only by the request that made it (shared/store/sent.js).
const callOf = holder => `${holder}/${crypto.randomUUID()}`;
const ENDS = {confirmed: ['submitted', 'sent'], moved_on: ['unknown', 'unknown'], form_open: ['unknown', 'unknown'], no_word: ['unknown', 'unknown'], not_taken: [null, '']};   // ready_attempts.state, the claim's end ('' keeps it)

export const handoverOn = (env, account) => !!account && env.STORE === 'owner' && account === env.STORE_OWNER_ACCOUNT && hasStore(env);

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
  const account = (await accountOf(env, install))?.id;
  if (!handoverOn(env, account)) return {status: 404, body: {ok: false, error: 'not found'}};
  const got = await ask(env, account, {here: install});
  return got.status === 200 ? {status: 200, body: {ok: true}} : {status: got.status, body: {ok: false, error: got.error || 'later'}};
}

/** Takes `job` for `run` while every computer of the account has been silent for 3 minutes. -> {turn, until, store}, or {refused} (ready-reserve.js, 'off', 'computer here', 'consent', 'unknown'). */
export async function startJob(env, account, job, run, now = new Date()) {
  if (!handoverOn(env, account)) return {refused: 'off'};
  const seen = await ask(env, account, {away: true});
  if (seen.status !== 200) return {refused: refusal(seen)};
  if (!(now.getTime() - Date.parse(seen.lastSeen) >= LOCK_MS)) return {refused: 'computer here'};   // never heard from is not away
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
  const call = callOf('server');
  const sent = await ledger.claimJob(env, account, urlKey, now, {attempt, call});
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

/**
 * The person's "No" about a job whose claim has no attempt's row anywhere in the account: a request died between the claim and the permit, and nothing else would ever free it. It is freed for their own Send only,
 * and only once it is older than a lock (a permit still on its way). -> 'freed' | 'young' | ''.
 */
export async function freeUnwritten(env, account, urlKey, now = new Date()) {
  const written = claim => env.STATS.prepare('SELECT 1 AS x FROM ready_attempts WHERE attempt = ? AND (install = ? OR install IN (SELECT install FROM pro_devices WHERE account = ?))').bind(claim.attempt, accountRow(account), account).first();
  // Both are read and judged before either is freed: a claim that is young in one place frees nothing in the other.
  const unwritten = async claim => (claim?.attempt && !(await written(claim)) ? claim : null);
  const inLedger = await unwritten(await ledger.openClaim(env, account, urlKey).catch(() => null));
  const inStore = await unwritten((await ask(env, account, {held: urlKey})).held);
  if ([inLedger, inStore].some(claim => claim && !(now.getTime() - Date.parse(claim.at) >= LOCK_MS))) return 'young';
  // Each is freed only exactly as read (attempt, call, at). A retry of that attempt changes both before it writes its permit, so this then frees nothing; freed first, the retry is refused. The ledger goes first: lost there, the store is left alone.
  let found = '';
  if (inLedger) {
    const done = await ledger.answerNotSent(env, account, urlKey, inLedger.attempt, now, inLedger).catch(error => (console.error(`answer not written: ${error.message}`), {ok: false}));
    if (!done.ok) return 'young';
    found = 'freed';
  }
  if (inStore) {
    const done = await ask(env, account, {notSent: {urlKey, attempt: inStore.attempt, was: {call: inStore.call, at: inStore.at}}});
    if (!done.ok) return 'young';   // half freed is not freed: the same "No" is asked again, and frees what is left
    found = 'freed';
  }
  return found;
}

/** The person answered "No, it was not sent" about a Send of our server: from now only their own Send may claim the job. */
export async function notSent(env, account, urlKey, attempt, now = new Date()) {
  if (!handoverOn(env, account) || !urlKey) return;
  await ledger.answerNotSent(env, account, urlKey, attempt, now).catch(error => console.error(`answer not written: ${error.message}`));   // unwritten, the ledger keeps refusing, which is the safe side
  await ask(env, account, {notSent: {urlKey, attempt}});
}

// A claim's state in the words the app reads (api/ready-lock.js STATE): only the person's "No" differs; every other one reads as "it may have gone out".
const appWord = state => (state === 'not_sent' ? 'not_submitted' : state);

// The person's yes to the store: 'yes' now, 'past' (given once, not now) or 'never'. Throws when the database cannot answer: that is "later", never "no".
async function yesOf(env, account) {
  if (!(await saidYes(env, account, 'store')).ever) return 'never';
  return (await agreed(env, account, 'store')) ? 'yes' : 'past';
}

// Why (1 Jan 2027): without a current yes a computer's Send works as with the handover off, and nothing new is recorded; without it our server cannot send either (the store refuses).
// What was recorded under an earlier yes still holds: a job it names is not sent again by itself. Only read here.
async function withoutYes(env, account, urlKey, {person, attempt}) {
  const row = await ledger.jobRow(env, account, urlKey);
  const theirs = row && attempt && row.attempt === attempt && (row.state === 'claimed' || row.state === 'claimed_by_person');   // this very Send asking again
  return !row || theirs || (person && row.state === 'not_sent') ? {off: true} : {refused: 'already', state: appWord(row.state)};
}

/** A computer's Send, before its permit: the ledger, then the store. -> {claim}, {off: true} (no yes: nothing claimed, send as ever) or {refused: 'already' | 'later', state}; nothing is left claimed when refused. */
export async function claimForComputer(env, account, urlKey, {person, attempt, install}, now = new Date()) {
  const by = person ? 'person' : undefined, call = callOf(install);
  try {
    const yes = await yesOf(env, account);
    if (yes === 'never') return {off: true};
    if (yes === 'past') return await withoutYes(env, account, urlKey, {person, attempt});
  } catch (error) {
    console.error(`send not checked: ${error.message}`);
    return {refused: 'later'};
  }
  const sent = await ledger.claimJob(env, account, urlKey, now, {by, attempt, call});
  if (!sent.ok) return sent.state ? {refused: 'already', state: appWord(sent.state)} : {refused: 'later'};
  const got = await ask(env, account, {claim: {urlKey, writer: 'mac', by, attempt, call}});
  if (got.status === 200 && got.ok && got.claim) return {claim: got.claim, again: !!sent.again, call};
  // A claim this attempt already held is not this call's to take back.
  if (!sent.again) await endClaim(env, account, urlKey, null, 'failed_before_send', now, {attempt, writer: 'mac', call});
  return got.status === 200 ? {refused: 'already', state: appWord(got.state)} : {refused: 'later'};
}

/** A Send permitted before the yes, whose end is not a proof: claimed now if nothing is recorded, so it is not sent again by itself. -> as claimForComputer. */
export async function claimLate(env, account, urlKey, {attempt, install}, now = new Date()) {
  const row = await ledger.jobRow(env, account, urlKey).catch(() => undefined);
  if (row === undefined) return {refused: 'later'};
  return row ? {} : claimForComputer(env, account, urlKey, {person: true, attempt, install}, now);
}

/** How the Send of `attempt` ended: `end` is 'sent', 'unknown' or 'failed_before_send'. 'sent' needs no claim id. -> false when the ledger or the store could not be written; the claim then stays, nobody sends by itself. */
export async function endClaim(env, account, urlKey, claim, end, now = new Date(), {attempt = null, writer, call = null} = {}) {
  const got = claim || end === 'sent' || attempt ? await ask(env, account, {finish: {urlKey, claim, state: end, attempt, writer, call}}) : {status: 200};
  // Without a current yes only what is already recorded is ended: 'sent' would otherwise add a row.
  const write = async () => ((await yesOf(env, account)) === 'yes' || await ledger.jobRow(env, account, urlKey) ? ledger.endJob(env, account, urlKey, end, now, attempt, call) : null);
  const wrote = await write().then(() => true, error => { console.error(`send end not written: ${error.message}`); return false; });
  return wrote && got.status !== 503;
}

/** The claim's end for how a computer says its Send ended; '' keeps it (`not_taken`: the same attempt may press again). */
export const claimEnd = ended => ENDS[ended]?.[1] || '';
