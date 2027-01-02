// One owner per application and one Send: who works on a job now, the person's computer or our server, and the site's one permit to send it (spec docs/superpowers/specs/2026-12-23-one-owner-per-application-design.md, 1/4).
// Owner, 23 Dec 2026: "Yes, both rules": after "Was it sent?" answered No, only the person's own Send may send again; with Always on and no answer from the site, Send waits.
// Design: a take adds 1 to the job's turn in one statement, so an older turn's renewal, Send and Stop find another number. Our server takes a job when it starts to fill it (api/ready-turn.js `serverStep`), not when it is handed over: a form still waiting in line is
//   the computer's to take, and that take ends the server's row (api/ready-line.js endRows), so every check of a live row refuses the old run too. The Send itself stays in ready_attempts: one per install AND job, for good.
// Invariants: only the site's clock counts; a lock that ran out stays its owner's until someone else takes it; a late "it was sent" is always kept; an app that never calls this works as before. Guard: test/unit/api/ready/ready-lock.test.js.
import {deviceOf} from '../shared/device-token.js';
import {readAccount} from '../shared/pro.js';
import {hasStore, storeOf} from '../shared/store/place.js';
import {PRESS_MS, WORDS, answerPress, askAgain, pressEnded, pressedAnyway, pressesOf} from '../shared/store/send-record.js';
import {LIVE, endRows} from './ready-line.js';
import {endTakenHold} from './ready-hold.js';
import {claimEnd, claimForComputer, endClaim, handoverOn, here, notSent, othersClaim, sentElsewhere, settleElsewhere, pressKept} from './ready-handover.js';
import {accountRow} from './ready-reserve.js';
import {giveBack} from './ready-scheduled.js';
import {confirmed, count, firstTurn, lockOf, until} from './ready-turn.js';
import {anyStoreHolder, holdsStore} from '../shared/store/gate.js';

export const ENDED = ['confirmed', 'moved_on', 'form_open', 'no_word', 'not_taken'];   // how a Send ended, as its owner tells it: only `not_taken` (the page named what is missing) lets the same attempt go again
export const ANSWERS = ['person_sent', 'person_not_sent'];   // the person's answer to "Was it sent?"
const STATE = {confirmed: 'submitted', person_sent: 'submitted', not_taken: null, person_not_sent: 'not_submitted'};   // ready_attempts.state, in the words apps already read; any other is `unknown`
const MAX_ROWS = 5000;   // jobs one install may have here: far above a real person's, a line for a loop
const JOB = /^[\w.:-]{1,64}$/, ATTEMPT = /^[0-9a-f-]{36}$/;
const SENDING = `EXISTS (SELECT 1 FROM ready_jobs j JOIN ready_batches b ON b.id = j.batch WHERE b.install = ? AND j.job = ? AND j.attempt IS NOT NULL AND j.cleared_at IS NULL AND j.state IN ${LIVE})`;
// Our server's own hold of the job for this install's account (api/ready-reserve.js), checked in the computer's statements: a lapsed lock is its owner's only while the server has not taken the job. Binds: install, job, now.
const NOT_OUR_SERVERS = "NOT EXISTS (SELECT 1 FROM ready_locks s WHERE s.install = (SELECT '@' || account FROM pro_devices WHERE install = ?) AND s.job = ? AND s.until > ?)";
const HELD_BY_COMPUTER = `EXISTS (SELECT 1 FROM ready_locks WHERE install = ? AND job = ? AND owner = 'computer' AND turn = ?) AND ${NOT_OUR_SERVERS}`;

const reply = (status, body) => ({status, body: {ok: status === 200, ...body}});
// Why (1 Jan 2027): an account that could not be read is not "no account". Read as one, a Send was permitted past our server's and another computer's claim. The whole call answers "later" and the app asks again.
const Unread = class extends Error {};
const accountIdOf = (env, install) => readAccount(env, install).then(account => account?.id || '', error => { throw new Unread(error.message); });
const attemptOf = (env, install, job) => env.STATS.prepare('SELECT session, attempt, batch, state, ended FROM ready_attempts WHERE install = ? AND job = ?').bind(install, job).first();
async function oldTurn(env, now) { await count(env, 'old_turn', now); return reply(409, {error: 'old_turn'}); }

/** The computer takes a job. Its own lock may be taken again (it started anew): the older turn is then refused. -> {turn, until, sent} or 409 `server` (it is filling, or holds the form open) | `sending` (its press is on its way). */
async function take(env, install, job, now) {
  const at = now.toISOString(), before = await lockOf(env, install, job);
  if (!before && (await env.STATS.prepare('SELECT COUNT(*) AS n FROM ready_locks WHERE install = ?').bind(install).first()).n >= MAX_ROWS) return reply(429, {error: 'too many'});
  const theirs = accountRow(await accountIdOf(env, install));   // our server's own hold for this account (api/ready-reserve.js)
  const got = await env.STATS.prepare(`INSERT INTO ready_locks (install, job, owner, turn, batch, until, at) SELECT ?, ?, 'computer', ?, '', ?, ? WHERE NOT ${SENDING} AND NOT EXISTS (SELECT 1 FROM ready_locks WHERE install = ? AND job = ? AND until > ?)
    ON CONFLICT (install, job) DO UPDATE SET owner = 'computer', turn = turn + 1, batch = '', until = excluded.until, at = excluded.at WHERE owner = 'computer' OR until <= excluded.at RETURNING turn, until`).bind(install, job, firstTurn(now), until(now), at, install, job, theirs, job, at).first();   // its own row: two takes at once each get their own turn
  // A lapsed hold of our server ends with this take: its turn is no longer the job's. Until this runs, the server's own statements refuse a job a computer holds.
  if (got) await env.STATS.prepare("UPDATE ready_locks SET turn = turn + 1, until = '' WHERE install = ? AND job = ?").bind(theirs, job).run();
  if (!got) {
    const held = await lockOf(env, install, job);
    const ours = await lockOf(env, theirs, job), server = [held?.owner === 'server' && held.until > at ? held : null, ours?.until > at ? ours : null].find(Boolean);
    return server ? reply(409, {error: 'server', until: server.until}) : reply(409, {error: 'sending'});
  }
  if (before?.until && before.until <= at) await count(env, 'ran_out', now);
  await dropServerRows(env, install, job, now);
  await endTakenHold(env, install, job);
  const sent = await attemptOf(env, install, job) || await attemptOf(env, theirs, job);   // our server's Send for this account counts too
  return reply(200, {turn: got.turn, until: got.until, sent: sent ? {state: sent.state || 'unknown', ended: sent.ended || ''} : null});
}

// The server's forms of this job that have not finished: the computer does it now. A run not started yet gives its place of the day back, as a take-back does.
async function dropServerRows(env, install, job, now) {
  const {results} = await env.STATS.prepare(`SELECT b.* FROM ready_jobs j JOIN ready_batches b ON b.id = j.batch WHERE b.install = ? AND b.task != 'readiness' AND j.job = ? AND j.cleared_at IS NULL AND j.attempt IS NULL AND j.state IN ${LIVE}`).bind(install, job).all();
  for (const night of results) {
    await endRows(env, night, [job], now, 'elsewhere');
    if (night.run && night.state === 'queued') await giveBack(env, install, 1, new Date(night.created_at));
  }
}

/** Renew (`give` false) or give back. An expired lock nobody took is still its owner's. */
async function keep(env, install, job, turn, give, now) {
  const end = give ? '' : until(now);
  const done = await env.STATS.prepare(`UPDATE ready_locks SET until = ?, at = ? WHERE install = ? AND job = ? AND owner = 'computer' AND turn = ? AND ${NOT_OUR_SERVERS}`).bind(end, now.toISOString(), install, job, turn, install, job, now.toISOString()).run();
  return done.meta?.changes ? reply(200, {turn, until: end}) : oldTurn(env, now);
}

/**
 * The computer asks before every Send: its turn and the job's one attempt, in one statement. `attempt` is made by the app, once per open form, so asking again after an answer that got lost finds its own.
 * `person`: the person's own press, the only one that may follow an attempt known not to have gone out (their "No", a press our server never made, or a page that named what is missing on our server's form). -> {attempt} or 409 `old_turn` | `already`.
 */
async function permit(env, install, job, {turn, attempt, person, urlKey}, now) {
  if (!ATTEMPT.test(String(attempt || ''))) return reply(400, {error: 'bad attempt'});
  const at = now.toISOString(), mine = [install, job, turn, install, job, at];
  // Our server recorded it was about to press: no Send of this computer until the person answered "No", and then only their own. A turn that is still this computer's means our server can write no new attempt.
  const held = await lockOf(env, install, job), theirs = await serverSend(env, install, job);
  if (theirs && held?.owner === 'computer' && held.turn === turn && !(person === true && (theirs.ended === 'person_not_sent' || theirs.ended === 'not_taken'))) return reply(409, {error: 'already', sent: {state: theirs.state || 'unknown', ended: theirs.ended || ''}});
  // With the job's link key, the account's claim is written before the permit, so another computer of the same person is refused. Asking again for the same attempt claims nothing.
  const account = urlKey ? await accountIdOf(env, install) : '';
  let claimed = null;
  if (handoverOn(env, account) && held?.owner === 'computer' && held.turn === turn) {
    const mine_ = await attemptOf(env, install, job);
    // Their own Send after one known not to have gone out, this computer's or our server's: its claim is freed for them.
    const over = [mine_, theirs].filter(one => person === true && one && one.attempt !== attempt && (one.ended === 'person_not_sent' || one.ended === 'not_taken' || one.state === 'not_submitted'));
    for (const one of over) await notSent(env, account, String(urlKey), one.attempt, now);
    // Asked again, the same attempt gets its own claim back. One that has ended is answered from its row below.
    if (!(mine_?.attempt === attempt && mine_.ended && mine_.ended !== 'not_taken')) {
      claimed = await claimForComputer(env, account, String(urlKey), {person: person === true, attempt, install}, now);
      if (claimed?.refused === 'later') return reply(503, {error: 'later'});
      if (claimed?.refused) {   // another computer's Send that was never proven: the app asks about that attempt and answers with it
        const other = await othersClaim(env, account, install, String(urlKey), now);
        return reply(409, {error: 'already', sent: other ? {state: 'unknown', ended: '', attempt: other, other: true} : {state: claimed.state || 'unknown', ended: ''}});
      }
    }
  }
  // Only the request that made a claim takes it back, and not once another has asked for it: that one may have been permitted.
  const unclaim = async () => {
    if (claimed && !claimed.again) await endClaim(env, account, String(urlKey), claimed.claim, 'failed_before_send', now, {attempt, writer: 'mac', call: claimed.call});
  };
  try {
    await env.STATS.batch([
      env.STATS.prepare(`INSERT INTO ready_attempts (install, session, job, attempt, batch, at) SELECT ?, 'computer', ?, ?, '', ? WHERE ${HELD_BY_COMPUTER} AND NOT EXISTS (SELECT 1 FROM ready_attempts WHERE install = ? AND job = ?) ON CONFLICT DO NOTHING`).bind(install, job, attempt, at, ...mine, install, job),
      env.STATS.prepare(`UPDATE ready_attempts SET ended = NULL, state = NULL, at = ? WHERE install = ? AND job = ? AND attempt = ? AND ended = 'not_taken' AND ${HELD_BY_COMPUTER}`).bind(at, install, job, attempt, ...mine),
      ...(person === true ? [env.STATS.prepare(`UPDATE ready_attempts SET session = 'computer', attempt = ?, batch = '', at = ?, ended = NULL, state = NULL WHERE install = ? AND job = ? AND attempt != ? AND ${HELD_BY_COMPUTER} AND COALESCE(ended, '') NOT IN ('confirmed', 'person_sent')
        AND (ended IN ('person_not_sent', 'not_taken') OR state = 'not_submitted' OR EXISTS (SELECT 1 FROM ready_held_press p WHERE p.install = ready_attempts.install AND p.job = ready_attempts.job AND p.batch = ready_attempts.batch AND p.state = 'idle' AND p.reason = 'not_taken'))`).bind(attempt, at, install, job, attempt, ...mine)] : []),
      env.STATS.prepare(`UPDATE ready_locks SET until = ?, at = ? WHERE install = ? AND job = ? AND owner = 'computer' AND turn = ? AND ${NOT_OUR_SERVERS}`).bind(until(now), at, ...mine)]);
  } catch (error) {
    await unclaim();   // nothing was permitted
    throw error;
  }
  const lock = await lockOf(env, install, job), sent = await attemptOf(env, install, job);
  if (lock?.owner !== 'computer' || lock.turn !== turn || !(await env.STATS.prepare(`SELECT 1 WHERE ${NOT_OUR_SERVERS}`).bind(install, job, at).first())) { await unclaim(); return oldTurn(env, now); }
  if (sent?.attempt === attempt && !sent.ended) return reply(200, {attempt, until: lock.until, ...(claimed ? {claim: claimed.claim} : {})});
  await unclaim();
  return reply(409, {error: 'already', sent: {state: sent?.state || 'unknown', ended: sent?.ended || ''}});
}

/**
 * How a Send ended (`ended`, with its attempt), or that the person sent it in their own browser (`chrome`). No turn is asked: what happened, happened. A confirmation settles any word before it, and nothing unsettles one.
 * With the job's link, an end nobody could prove claims the job too, when nothing had: that is a press in the person's own browser. A new Send (another attempt) replaces only one known not to have gone out, or unclaimed beside a claimed press: the person's "No", or a page that took nothing. The same attempt never unsettles their answer, and nothing but a confirmation follows their "Yes".
 */
async function told(env, install, job, given, now) {
  const done = await record(env, install, job, given, now), {chrome, ended, claim, urlKey, attempt} = given;
  const account = done.status === 200 && urlKey ? await accountIdOf(env, install) : '';
  if (!handoverOn(env, account)) return done;
  const key = String(urlKey), end = chrome === true ? 'sent' : claimEnd(ended);
  // Sent in the person's own browser was never claimed: claim it now, so nothing sends it again. So too a press there whose outcome is open: it asked for no permit, and its word is the first the site hears of it.
  const pressed = chrome !== true && !claim && end === 'unknown' && !(await answeredAlready(env, install, job, attempt));
  const own = chrome === true || pressed ? await claimForComputer(env, account, key, {person: true, install, ...(pressed ? {attempt} : {})}, now) ?? {} : {claim};
  if (pressed && own.refused === 'later') return reply(503, {error: 'later'});
  // Why (1 Jan 2027, second read of #5584): another attempt held the job (a lost permit), the press was dropped, and that attempt's "not taken" then freed the job for a second Send.
  if (pressed && own.refused && !(await pressKept(env, account, key, String(attempt || ''), now))) return reply(503, {error: 'later'});
  // The claimed press is the Send their "No" is about, also when an older one of this computer is still noted for the job.
  if (pressed && own.claim) await env.STATS.prepare("UPDATE ready_attempts SET session = 'computer', attempt = ?, batch = '', at = ?, state = 'unknown', ended = ? WHERE install = ? AND job = ? AND attempt != ? AND COALESCE(ended, '') NOT IN ('confirmed', 'person_sent') AND COALESCE(state, '') != 'submitted'")
    .bind(attempt, now.toISOString(), ended, install, job, attempt).run();
  let written = true;
  // An old report said again after their "No" about that press changes nothing: listed once more, a later "No" would hand the job back to it (#938 review).
  const row = end === 'unknown' ? await attemptOf(env, install, job) : null, denied = row?.attempt === attempt && row?.ended === 'person_not_sent';
  if (end && !own.refused && !denied) written = await endClaim(env, account, key, own.claim, end, now, {attempt: chrome === true ? null : String(attempt || ''), writer: 'mac'});
  else if (end === 'sent') written = await endClaim(env, account, key, null, end, now, {writer: 'mac'});   // a proof is written also where a claim is refused
  return written ? done : reply(503, {error: 'later'});   // not written everywhere: the app says it again, which is harmless
}

/** Whether this very attempt was already settled (the person's answer, a confirmation, a form that took nothing): a word about its press that is said again takes nothing back. */
async function answeredAlready(env, install, job, attempt) {
  const row = await attemptOf(env, install, job);
  return row?.attempt === attempt && ['person_not_sent', 'person_sent', 'confirmed', 'not_taken'].includes(row.ended);
}

async function record(env, install, job, {attempt, ended, chrome}, now) {
  const word = chrome === true ? 'confirmed' : ended, at = now.toISOString(), id = chrome === true ? `chrome-${job}` : String(attempt || '');
  if (!ENDED.includes(word) || (chrome !== true && !ATTEMPT.test(id))) return reply(400, {error: 'bad report'});
  const before = await attemptOf(env, install, job), sent = word === 'confirmed';
  if (!before) {
    if ((await env.STATS.prepare('SELECT COUNT(*) AS n FROM ready_attempts WHERE install = ?').bind(install).first()).n >= MAX_ROWS) return reply(429, {error: 'too many'});
    await env.STATS.prepare('INSERT INTO ready_attempts (install, session, job, attempt, batch, at, state, ended) VALUES (?, ?, ?, ?, \'\', ?, ?, ?) ON CONFLICT DO NOTHING').bind(install, chrome === true ? 'chrome' : 'computer', job, id, at, stateOf(word), word).run();
    return reply(200, {});
  }
  if (sent) await confirmed(env, install, job, id, now);
  // Sent again after one known not to have gone out (their "No", a page that took nothing): the new Send is the one that counts.
  else if (before.attempt !== id) await env.STATS.prepare("UPDATE ready_attempts SET session = 'computer', attempt = ?, batch = '', at = ?, state = ?, ended = ? WHERE install = ? AND job = ? AND attempt = ? AND (ended IN ('person_not_sent', 'not_taken') OR state = 'not_submitted')").bind(id, at, stateOf(word), word, install, job, before.attempt).run();
  else await env.STATS.prepare('UPDATE ready_attempts SET state = ?, ended = ? WHERE install = ? AND job = ? AND attempt = ? AND ended IS NULL').bind(stateOf(word), word, install, job, id).run();
  return reply(200, {});
}
const stateOf = word => (word in STATE ? STATE[word] : 'unknown');

/** Our server's attempt at this job for the install's account (api/ready-handover.js), or null. */
async function serverSend(env, install, job) {
  const account = await accountIdOf(env, install);
  return account ? attemptOf(env, accountRow(account), job) : null;
}

/** The person's answer to "Was it sent?", or later "I submitted it". `attempt`: the Send it is about; a "No" about an older one changes nothing, a "Yes" counts whichever it names. It settles a Send nobody could confirm; a confirmed one stays sent, and one still on its way cannot be answered. */
async function answered(env, install, job, {sent, urlKey, attempt, chrome}, now) {
  if (typeof sent !== 'boolean') return reply(400, {error: 'bad answer'});
  const word = sent ? ANSWERS[0] : ANSWERS[1];
  const own = await attemptOf(env, install, job), account = urlKey ? await accountIdOf(env, install) : '';
  const freed = !sent && handoverOn(env, account) ? await settleElsewhere(env, account, install, own, attempt, String(urlKey), now) : '';
  if (freed === 'young') return reply(409, {error: 'sending'});
  if (freed === 'later') return reply(503, {error: 'later'});
  const server = !own && await serverSend(env, install, job);
  // Why (1 Jan 2027, #937 review): a late "No" that names an older attempt says nothing about the one our server made since.
  if (server && !sent && attempt && server.attempt !== attempt) return freed ? reply(200, {}) : reply(409, {error: 'settled'});
  if (server) return answeredServer(env, await accountIdOf(env, install), job, {sent, urlKey, word}, now);
  if (!own && sent && chrome === true) return told(env, install, job, {chrome: true, urlKey}, now);   // sent in their own browser, nothing recorded yet
  if (sent && own && attempt && own.attempt !== attempt && handoverOn(env, account)) await sentElsewhere(env, account, String(urlKey), now);
  if (freed && (!own || (attempt && own.attempt !== attempt))) return reply(200, {});
  if (!sent && own && attempt && own.attempt !== attempt) return reply(409, {error: 'settled'});
  const done = await env.STATS.prepare(`UPDATE ready_attempts SET state = ?, ended = ? WHERE install = ? AND job = ? AND COALESCE(ended, '') != 'confirmed' AND COALESCE(state, '') != 'submitted' AND NOT ${SENDING}`).bind(STATE[word], word, install, job, install, job).run();
  if (done.meta?.changes) await count(env, 'asked', now);
  const now_ = done.meta?.changes ? null : await attemptOf(env, install, job);
  // Why (#919, 1 Jan 2027): an answer that changed nothing is about a Send still on its way, unless it repeats a "Yes" already recorded. A "No" taken here would free its claim and let the job be sent twice.
  // A "No" already recorded, said again while a Send is on its way: heard, and nothing is freed.
  if (!done.meta?.changes && !sent && now_?.state === 'not_submitted') return reply(200, {});
  if (!done.meta?.changes && !(sent && now_?.state === 'submitted')) {
    // No row here or on our server: their "Yes" still closes the job (another computer's Send, or one freed before).
    if (now_ || !sent || !urlKey || !handoverOn(env, account)) return reply(409, {error: !now_ ? 'no send' : now_.state === 'submitted' ? 'settled' : 'sending'});
    await sentElsewhere(env, account, String(urlKey), now);
  }
  if (sent) return (await closeSent(env, account, urlKey, now)) ? reply(200, {}) : reply(503, {error: 'later'});
  return !own || (await notSent(env, account, String(urlKey || ''), own.attempt, now)) ? reply(200, {}) : reply(503, {error: 'later'});
}

/** Their "Yes, it was sent" is a proof too, also after their "No": the ledger and the store close the job, so no computer of the account sends it. Said again, it writes what was missed. */
async function closeSent(env, account, urlKey, now) {
  return !urlKey || !handoverOn(env, account) || endClaim(env, account, String(urlKey), null, 'sent', now, {writer: 'mac'});
}

/** The same answer about our server's Send: refused while it still holds the job. */
async function answeredServer(env, account, job, {sent, urlKey, word}, now) {
  const row = accountRow(account);
  const done = await env.STATS.prepare(`UPDATE ready_attempts SET state = ?, ended = ? WHERE install = ? AND job = ? AND COALESCE(ended, '') != 'confirmed' AND COALESCE(state, '') != 'submitted' AND NOT EXISTS (SELECT 1 FROM ready_locks WHERE install = ? AND job = ? AND until > ?)`).bind(STATE[word], word, row, job, row, job, now.toISOString()).run();
  if (!done.meta?.changes) {
    const have = await attemptOf(env, row, job);
    if (!(have?.ended && (have.state === 'submitted') === sent)) return reply(409, {error: have?.ended ? 'settled' : 'sending'});   // still on its way: nothing was recorded
  } else {
    await count(env, 'asked', now);
  }
  if (!sent && !(await notSent(env, account, String(urlKey || ''), (await attemptOf(env, row, job))?.attempt, now))) return reply(503, {error: 'later'});
  return !sent || (await closeSent(env, account, urlKey, now)) ? reply(200, {}) : reply(503, {error: 'later'});
}

// The one Send record (shared/store/send-record.js), asked by account and job beside the lock above. Why (1 Jan 2027, the move's rehearsal): the lock is one per install, so two computers of one account with
// their own install numbers could both send a job. SEND_RECORD: "off", "owner" (the accounts shared/store/gate.js holdsStore names: the owner and STORE_ACCOUNTS) or "on". Apps as old as 0.9.112 send only a job code; newer ones also the link key, a second name.
// Known: one job under two unrelated addresses, with no link key in common, is two jobs. Guard: test/unit/api/ready/ready-lock-record.test.js.
export const recordOn = (env, account) => !!account && (env.SEND_RECORD === 'on' || (env.SEND_RECORD === 'owner' && holdsStore(env, account)));
const hexOf = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(byte => byte.toString(16).padStart(2, '0')).join('');
const namesOf = async (job, urlKey) => [`code:${job}`, ...(urlKey ? [`link:${await hexOf(String(urlKey))}`] : [])];
const chromePress = job => `chrome-${job}`.replace(/[^\w:-]/g, '_').padEnd(8, '_').slice(0, 80);
const REFUSED = {sent: {state: 'submitted', ended: ''}, open: {state: 'unknown', ended: ''}, not_sent: {state: 'not_submitted', ended: 'person_not_sent'}};   // in the words apps already read

const deviceOfInstall = async install => `computer:app:${(await hexOf(install)).slice(0, 32)}`;
/**
 * What the lock knows of this job on the account's OTHER computers and the record does not yet (a Send made before the switch), written into the record before anything is asked or answered: confirmed = sent,
 * their "No" = only their own press, anything not proven = open. Said again it adds nothing. Why (1 Jan 2027, the Coordinator on #946): on the day of the switch the record is empty.
 */
export async function carryOver(env, account, install, job, names, now) {
  const {results} = await env.STATS.prepare('SELECT a.install, a.attempt, a.state, a.ended, a.at, (SELECT until FROM ready_locks l WHERE l.install = a.install AND l.job = a.job) AS held FROM ready_attempts a JOIN pro_devices d ON d.install = a.install WHERE d.account = ? AND a.job = ? AND a.install != ?').bind(account, job, install).all();
  if (!results.length) return;
  const known = new Set((await pressesOf(env, account, names)).map(row => row.press));
  for (const row of results) {
    const press = String(row.attempt).replace(/[^\w:-]/g, '_').padEnd(8, '_').slice(0, 80);
    if (known.has(press) || row.ended === 'not_taken') continue;
    const said = {press, names, device: await deviceOfInstall(row.install)};
    if (row.state === 'submitted') { await pressEnded(env, account, {...said, how: 'sent'}, now); continue; }
    // Why (#946 review): a Send with no word yet may be going out this minute. It keeps its time, so a "No" from another computer is refused until it can no longer be on its way.
    const live = !row.state && !row.ended ? [new Date((Date.parse(row.at) || now.getTime()) + PRESS_MS).toISOString(), row.held || ''].sort().at(-1) : '';
    await pressedAnyway(env, account, {...said, until: live}, now);
    if (live > now.toISOString()) continue;
    await pressEnded(env, account, {...said, how: WORDS.includes(row.ended) ? row.ended : 'no_word'}, now);
    if (row.state === 'not_submitted') await answerPress(env, account, {press, sent: false}, now);
  }
}

async function recorded(env, install, account, job, given, now) {
  const device = await deviceOfInstall(install), names = await namesOf(job, given.urlKey), press = String(given.attempt || '');
  if (given.do !== 'told') await carryOver(env, account, install, job, names, now);
  if (given.do === 'send') {
    if (!ATTEMPT.test(press)) return permit(env, install, job, given, now);   // refused there, nothing recorded
    const got = await askAgain(env, account, {press, names, device, by: given.person === true ? 'person' : 'automatic'}, now);
    if (!got.ok) return REFUSED[got.why] ? reply(409, {error: 'already', sent: REFUSED[got.why]}) : reply(503, {error: 'later'});
    const back = () => got.fresh && pressEnded(env, account, {press, names, device, how: 'nothing_pressed'}, now);
    let old;
    try { old = await permit(env, install, job, given, now); } catch (error) { await back(); throw error; }
    if (old.status !== 200) await back();
    return old;
  }
  if (given.do === 'told') {
    const old = await told(env, install, job, given, now);
    if (old.status !== 200) return old;
    const how = given.chrome === true || given.ended === 'confirmed' ? 'sent' : given.ended === 'not_taken' ? 'nothing_pressed' : given.ended;
    if (how !== 'sent' && how !== 'nothing_pressed' && !WORDS.includes(how)) return old;
    const said = {press: given.chrome === true ? chromePress(job) : press, names, device};
    if (WORDS.includes(how)) await pressedAnyway(env, account, said, now);   // a press in their own browser is heard of here first
    await pressEnded(env, account, {...said, how}, now);
    return old;
  }
  // The person's answer. The record takes it when the lock does, or when this computer has no Send there (another computer pressed). "Yes" is a proof and is written whatever the lock says.
  const old = await answered(env, install, job, given, now);
  if (typeof given.sent !== 'boolean' || (!given.sent && old.status !== 200 && old.body.error !== 'no send')) return old;
  const about = (await pressesOf(env, account, names)).filter(row => (given.attempt ? row.press === press : row.state === 'open'));
  let young = false;
  for (const row of about) young = (await answerPress(env, account, {press: row.press, sent: given.sent}, now)).why === 'young' || young;
  if (given.sent && !about.length) await pressEnded(env, account, {press: chromePress(job), names, device, how: 'sent'}, now);
  if (young) return reply(409, {error: 'sending'});
  return about.length ? reply(200, {}) : old;
}

/**
 * May this computer be permitted to send? An account whose data moved to our database (or is moving) permits only its own signed-in device: the install number is copied with the app's data, and an old copy that
 * sees none of the account's records could send a job twice. -> a refusal, or null. Why (1 Jan 2027): 401 / 403, never 409, which apps as old as 0.9.112 read as an answer about the job; this they wait on.
 */
export async function movedRefusal(env, install, token, now = new Date()) {
  if (!hasStore(env) || !anyStoreHolder(env)) return null;
  try {
    const account = await accountIdOf(env, install);
    if (!holdsStore(env, account)) return null;   // only such an account can move (api/store-move.js)
    const {state} = await (await storeOf(env, account).fetch('https://store/where', {method: 'POST', body: JSON.stringify({account, where: true})})).json();
    if (state === 'mac') return null;
    if (state !== 'moving' && state !== 'moved') throw new Error(`state not read: ${state}`);
    const got = await deviceOf(new Request('https://store/device', {headers: token ? {authorization: `Bearer ${token.replace(/^Bearer /, '')}`} : {}}), env, now);
    if (got.state === 'unknown') return reply(503, {error: 'later'});
    if (got.state !== 'ok') return reply(401, {error: 'signed out'});
    return got.account === account ? null : reply(403, {error: 'other account'});
  } catch (error) {
    if (error instanceof Unread) throw error;   // no account read: lock() answers, as for every other question about it
    console.error(`moved account not checked: ${error.message}`);
    return reply(503, {error: 'later'});
  }
}

/** POST /api/ready/lock {do, job, …} with the install's own key. Like a take-back it asks for no consent, plan or switch: it only takes work away from our server or refuses a Send. -> {status, body} */
export async function lock(env, install, given, now = new Date(), from = {}) {
  try { return await asked(env, install, given, now, from); } catch (error) {
    if (error instanceof Unread) return reply(503, {error: 'later'});
    throw error;
  }
}

// `from.recorded`: /api/ready/send has asked or told the record already, under its own press and names. `from.device`: the x-account-device header, the signed-in device's token.
async function asked(env, install, given, now, from) {
  if (given?.do === 'here') return here(env, install);
  const job = String(given?.job || ''), turn = given?.turn;
  if (!JOB.test(job)) return reply(400, {error: 'bad job'});
  if (['renew', 'give', 'send'].includes(given.do) && !(Number.isInteger(turn) && turn > 0)) return reply(400, {error: 'bad turn'});
  if (!from.recorded && ['take', 'send'].includes(given.do)) {
    const refused = await movedRefusal(env, install, from.device, now);
    // A take is no permit: when nobody can say whether the account moved, it goes on as it did, and the Send right after it waits.
    if (refused && !(given.do === 'take' && refused.status === 503)) return refused;
  }
  if (!from.recorded && ['send', 'told', 'answer'].includes(given.do) && ['owner', 'on'].includes(env.SEND_RECORD)) {
    const account = await accountIdOf(env, install);
    if (recordOn(env, account)) {
      try { return await recorded(env, install, account, job, given, now); } catch (error) {
        if (error instanceof Unread) throw error;
        console.error(`send record: ${error.message}`);
        return reply(503, {error: 'later'});   // no record, no Send; what was told is said again
      }
    }
  }
  switch (given.do) {
    case 'take': return take(env, install, job, now);
    case 'renew': case 'give': return keep(env, install, job, turn, given.do === 'give', now);
    case 'send': return permit(env, install, job, given, now);
    case 'told': return told(env, install, job, given, now);
    case 'answer': return answered(env, install, job, given, now);
    default: return reply(400, {error: 'bad do'});
  }
}
