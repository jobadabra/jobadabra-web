// Our server's own Send (a night's, api/ready-auto.js; a held form's, api/ready-held-press.js) claims the job for the account before the press, in the ledger and the store as a computer's does (api/ready-handover.js),
// and closes that claim when it ends. The job is named by its link key, which the app sends with it (`urlKey`): the server does not make one.
// Invariants: with the handover on for the account, no claim means no press; with STORE off, or for another account, nothing is claimed. Each request names the claim with a `call` of its own, so only the request that
// holds it can take it back: a slow one, asked again meanwhile, frees nothing. An end of the whole attempt reads the holder's `call` first.
// A claim whose end comes after the sealed batch is gone has no name to close it by: it stays, and the person is asked.
// Guard: test/unit/api/ready/ready-server-claim.test.js.
import {readAccount} from '../shared/pro.js';
import {storeYes} from '../shared/store/consent.js';
import {openClaim} from '../shared/store/sent.js';
import {askAgain, pressEnded, pressesOf} from '../shared/store/send-record.js';
import {claimForComputer, endClaim, handoverOn} from './ready-handover.js';
import {carryOver, namesOf, recordOn} from './ready-record.js';

const ENDS = {submitted: 'sent', not_submitted: 'failed_before_send'};   // any other end: it may have gone out
const HOW = {submitted: 'sent', not_submitted: 'nothing_pressed'};   // the same for the one Send record
const HELD_BY = {sent: 'sent', not_sent: 'not_submitted', open: 'unknown'};   // the record's refusal, in the app's words
const DEVICE = 'server';

/** The account whose one Send record this install's Sends are in, '' where it is off. Throws when it cannot be read. */
async function recordAccount(env, install) {
  if (!['owner', 'on'].includes(env.SEND_RECORD)) return '';
  const account = (await readAccount(env, install))?.id || '';
  return recordOn(env, account) ? account : '';
}

/** Our server asks the one Send record, as a computer does: no clear yes, no press. -> {ok: true, undo} | {ok: false, why: 'already' | 'later', state}. */
async function askRecord(env, {install, attempt, urlKey, person, job}, now) {
  try {
    const account = await recordAccount(env, install);
    if (!account) return FREE;
    const names = await namesOf(job, urlKey), press = {press: attempt, names, device: DEVICE};
    await carryOver(env, account, install, job, names, now, attempt);
    const got = await askAgain(env, account, {...press, by: person ? 'person' : 'automatic'}, now);
    if (!got.ok) return HELD_BY[got.why] ? {ok: false, why: 'already', state: HELD_BY[got.why]} : {ok: false, why: 'later'};
    return {ok: true, undo: async () => { if (got.fresh) await pressEnded(env, account, {...press, how: 'nothing_pressed'}, now).catch(error => console.error(`server press not taken back: ${error.message}`)); }};
  } catch (error) {
    console.error(`server send not asked: ${error.message}`);
    return {ok: false, why: 'later'};
  }
}

/** How our server's press ended, told to the record. Only about a press it was asked for: an attempt that never got a yes must not appear there as one that may have gone. Never throws: untold, it stays open. */
export async function tellRecord(env, {install, attempt, job}, state, now = new Date()) {
  if (!attempt || !job) return;
  try {
    const account = await recordAccount(env, install);
    if (!account) return;
    const names = await namesOf(job, '');
    const asked = (await pressesOf(env, account, names)).some(row => row.press === attempt);
    if (asked) await pressEnded(env, account, {press: attempt, names, device: DEVICE, how: HOW[state] || 'no_word'}, now);
  } catch (error) { console.error(`server press not told: ${error.message}`); }
}
const FREE = {ok: true, claimed: false, undo: async () => {}};

/** The account whose copy must hold this install's Sends, '' where the handover is off. Throws when it cannot be read. */
export async function copyAccount(env, install) {
  if (env.STORE !== 'owner') return '';
  const account = (await readAccount(env, install))?.id || '';
  return handoverOn(env, account) ? account : '';
}

/** Before a press. -> {ok: true, claimed, undo} | {ok: false, why: 'no_key' | 'already' | 'later', state}; `state` of an `already`: the claim that holds the job, in the app's words. `undo()` takes back a claim this call made. Never throws.
 *  Why (1 Jan 2027, second read of #938): with no standing yes no claim can be made and the app names no job, so our server goes on as without the copy, as their computers do; a job named and recorded earlier is still refused. */
export async function claimPress(env, given, now) {
  const asked = await askRecord(env, given, now);
  if (!asked.ok) return asked;
  const claim = await claimCopy(env, given, now);
  if (!claim.ok) { await asked.undo(); return claim; }
  return {...claim, undo: async () => { await claim.undo(); await asked.undo(); }};
}

/** The claim in the account's copy (handover), as a computer's. */
async function claimCopy(env, {install, attempt, urlKey, person}, now) {
  try {
    const account = await copyAccount(env, install);
    const yes = account ? await storeYes(env, account) : 'never';
    if (yes === 'never' || (yes !== 'yes' && urlKey === '')) return FREE;
    if (urlKey === null) { console.error('server send not claimed: the batch could not be read'); return {ok: false, why: 'later'}; }
    if (!urlKey) return {ok: false, why: 'no_key'};
    const got = await claimForComputer(env, account, urlKey, {person, attempt, install: 'server', writer: 'server'}, now);
    if (got?.refused) return {ok: false, why: got.refused, state: got.state};
    if (!got) return FREE;   // no standing yes and nothing recorded for the job
    return {ok: true, claimed: true, undo: got.again ? FREE.undo : () => endClaim(env, account, urlKey, got.claim, 'failed_before_send', now, {attempt, writer: 'server', call: got.call})};
  } catch (error) {
    console.error(`server send not claimed: ${error.message}`);
    return {ok: false, why: 'later'};
  }
}

/** How the server's Send of `attempt` ended (`state` as ready_attempts). Never throws: a claim that could not be closed stays, and the person is asked. */
export async function closePress(env, {install, attempt, urlKey, job}, state, now = new Date()) {
  await tellRecord(env, {install, attempt, job}, state, now);
  if (!urlKey || !attempt) return;
  try {
    const account = await copyAccount(env, install);
    if (!account) return;
    const end = ENDS[state] || 'unknown', holder = end === 'failed_before_send' ? await openClaim(env, account, urlKey) : null;
    await endClaim(env, account, urlKey, null, end, now, {attempt, writer: 'server', call: holder?.attempt === attempt ? holder.call : null});
  } catch (error) { console.error(`server send not closed: ${error.message}`); }
}
