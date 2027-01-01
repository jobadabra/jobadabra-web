// The one record that decides every Send: each Mac, the iPhone and our server ask it right before they press (spec docs/superpowers/specs/2027-01-01-one-send-record.md, approved by the owner 1 Jan 2027). Nothing calls it yet.
// Design: one line per press. A press changes only its own line, so no answer, end or late word about one can free or hide another; whether a job may be sent is read from all lines that share one of its names.
// Invariants: a permission is for one press id, once: an id seen before is refused, so a lost answer is told as `nothing_pressed` and asked again under a new id; whoever got it presses before `until` by its own clock, or not at all;
// `open` (it may have gone out) never ends by time; `sent` is final; the person's "No" lets only their own press follow; a record that cannot be read or written permits nothing.
// `device` names the machine, not the install alone: app data copied to a second computer brings the install id with it, and its "nothing pressed" would free the first one's press.
// Only numbers are kept (send-key.js), in RECORDS, the EU database. Guard: test/unit/shared/store/send-record.test.js, test/guards/store-eu.test.js.
import {jobNumber, sameKey} from './send-key.js';

export const PRESS_MS = 60_000;
/** How a press ended, as told: these three prove nothing, so it stays open. */
export const WORDS = ['moved_on', 'form_open', 'no_word'];
const PRESS = /^[\w:-]{8,80}$/;
// link, form: the SHA-256 of an address, made on the computer. code: the job's number in the app, all that older apps send.
const NAME = /^(?:(?:link|form):[0-9a-f]{64}|code:[\w.:-]{1,64})$/;

function checked({press, names, device}) {
  if (!PRESS.test(String(press ?? ''))) throw new TypeError('bad press id');
  if (!device || typeof device !== 'string') throw new TypeError('a press needs its device');
  if (!(Array.isArray(names) && names.length && names.length <= 4 && names.every(name => typeof name === 'string' && NAME.test(name)))) throw new TypeError('bad job names');
}
async function numbers(env, account, names) {
  await sameKey(env);
  return Promise.all([...new Set(names)].map(name => jobNumber(env, account, name)));
}
/** SQL: the account's other presses of the job. Binds: the account, each number, the press id. */
const OTHERS = count => `FROM send_names n JOIN send_record r ON r.account = n.account AND r.press = n.press WHERE n.account = ? AND n.name IN (${Array(count).fill('?').join(', ')}) AND r.press != ?`;
// The names follow their press in the same transaction, and only by the request `mine` names: a call that was refused must not tie its job names to a press, which would then block jobs it had nothing to do with.
const nameRows = (env, account, press, jobs, mine) => jobs.map(job => env.RECORDS.prepare(`INSERT OR IGNORE INTO send_names (account, name, press) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM send_record WHERE account = ? AND press = ? AND (${mine.sql}))`)
  .bind(account, job, press, account, press, ...mine.binds));
const rowOf = (env, account, press) => env.RECORDS.prepare('SELECT press, state, device, word, at, until FROM send_record WHERE account = ? AND press = ?').bind(account, press).first();

/**
 * May this press go out? Asked right before it. `by`: 'person' (their own press) or 'automatic'. -> {ok: true, until}, and the press counts as one that may have gone out until its end is told;
 * or {ok: false, why, press?, device?, at?}: 'sent' | 'open' (that press may have gone: the person is asked about it) | 'not_sent' (only their own press may follow) | 'used' (this id was seen before) | 'later' (no answer could be had). Never throws for a database.
 */
export async function askToSend(env, account, {press, names, device, by}, now = new Date()) {
  checked({press, names, device});
  if (!['person', 'automatic'].includes(by)) throw new TypeError('who presses?');
  try {
    const jobs = await numbers(env, account, names), call = crypto.randomUUID(), at = now.toISOString(), until = new Date(now.getTime() + PRESS_MS).toISOString();
    const closed = by === 'person' ? "('open', 'sent')" : "('open', 'sent', 'not_sent')", others = [account, ...jobs, press];
    const [made] = await env.RECORDS.batch([
      env.RECORDS.prepare(`INSERT INTO send_record (account, press, state, by_whom, device, at, until, call) SELECT ?, ?, 'open', ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 ${OTHERS(jobs.length)} AND r.state IN ${closed}) ON CONFLICT DO NOTHING`).bind(account, press, by, device, at, until, call, ...others),
      ...nameRows(env, account, press, jobs, {sql: 'call = ?', binds: [call]})]);
    if (made.meta.changes === 1) return {ok: true, until};
    const held = await env.RECORDS.prepare(`SELECT r.press, r.state, r.device, r.at ${OTHERS(jobs.length)} AND r.state IN ${closed} ORDER BY CASE r.state WHEN 'sent' THEN 0 WHEN 'open' THEN 1 ELSE 2 END, r.at DESC LIMIT 1`).bind(...others).first();
    if (held) return {ok: false, why: held.state, press: held.press, device: held.device, at: held.at};
    return {ok: false, why: await rowOf(env, account, press) ? 'used' : 'later'};
  } catch (error) {
    console.error(`send not permitted: ${error.message}`);
    return {ok: false, why: 'later'};
  }
}

/**
 * For a sender that names one attempt again after a lost answer or a page that took nothing (the old lock's callers, api/ready-lock.js): its own press may go again while it is open or told `nothing_pressed`,
 * and only when no other press of the job is in the way. -> askToSend's answer, with `fresh` on a yes: whether this call opened the press (only then may a refusal elsewhere take it back).
 */
export async function askAgain(env, account, press_, now = new Date()) {
  const got = await askToSend(env, account, press_, now);
  if (got.ok) return {...got, fresh: true};
  if (got.why !== 'used') return got;
  const {press, names, device, by} = press_;
  try {
    const jobs = await numbers(env, account, names), at = now.toISOString(), until = new Date(now.getTime() + PRESS_MS).toISOString();
    const call = crypto.randomUUID(), free = `NOT EXISTS (SELECT 1 ${OTHERS(jobs.length)} AND r.state IN ('open', 'sent'))`, others = [account, ...jobs, press];
    // Why (#946 review): a name learnt only now (the link, on the second ask) is tied to the press in the same transaction as the check, or another sender holding that name could go too.
    const [reopened, held] = await env.RECORDS.batch([
      env.RECORDS.prepare(`UPDATE send_record SET state = 'open', word = '', by_whom = ?, device = ?, at = ?, until = ?, call = ? WHERE account = ? AND press = ? AND state = 'nothing_pressed' AND ${free}`).bind(by, device, at, until, call, account, press, ...others),
      env.RECORDS.prepare(`UPDATE send_record SET call = ? WHERE account = ? AND press = ? AND state = 'open' AND device = ? AND ${free}`).bind(call, account, press, device, ...others),
      ...nameRows(env, account, press, jobs, {sql: 'call = ?', binds: [call]})]);
    if (reopened.meta.changes === 1) return {ok: true, until, fresh: true};
    const row = await rowOf(env, account, press);
    if (held.meta.changes === 1) return {ok: true, until: row.until, fresh: false};
    // Why (#946 review): another press in the way is a refusal to say, not "later" for ever.
    const blocking = (row?.state === 'nothing_pressed' || row?.state === 'open') && await env.RECORDS.prepare(`SELECT r.press, r.state ${OTHERS(jobs.length)} AND r.state IN ('open', 'sent') ORDER BY CASE r.state WHEN 'sent' THEN 0 ELSE 1 END LIMIT 1`).bind(account, ...jobs, press).first();
    return blocking ? {ok: false, why: blocking.state, press: blocking.press} : {ok: false, why: !row || row.state === 'nothing_pressed' ? 'later' : row.state, press};   // open: another device's press
  } catch (error) {
    console.error(`send not permitted: ${error.message}`);
    return {ok: false, why: 'later'};
  }
}

/** A press nobody could hold back (the person's own browser), told when it is heard of. It is written whatever else is there. Said again, it changes nothing. Throws when it could not be written: say it again. */
export async function pressedAnyway(env, account, {press, names, device, until = ''}, now = new Date()) {
  checked({press, names, device});
  const jobs = await numbers(env, account, names), at = now.toISOString();
  await env.RECORDS.batch([
    env.RECORDS.prepare("INSERT INTO send_record (account, press, state, by_whom, device, word, at, until) VALUES (?, ?, 'open', 'person', ?, 'browser', ?, ?) ON CONFLICT (account, press) DO UPDATE SET state = 'open', until = MAX(COALESCE(until, ''), excluded.until) WHERE state = 'nothing_pressed'").bind(account, press, device, at, until),
    ...nameRows(env, account, press, jobs, {sql: 'device = ?', binds: [device]})]);
}

/**
 * How a press ended. 'sent': a proof, written whatever was there. 'nothing_pressed': only by the device that asked; it frees this press alone, and an ask of the same id still on its way is refused when it lands.
 * One of WORDS: kept beside a press that stays open. -> {twice}: another press of the job is proven sent too. Throws when it could not be written: say it again.
 */
export async function pressEnded(env, account, {press, names, device, how}, now = new Date()) {
  checked({press, names, device});
  if (how !== 'sent' && how !== 'nothing_pressed' && !WORDS.includes(how)) throw new TypeError('how did it end?');
  const jobs = await numbers(env, account, names), call = crypto.randomUUID(), at = now.toISOString(), state = WORDS.includes(how) ? 'open' : how, word = state === 'open' ? how : '';
  const change = {sent: "SET state = 'sent', word = '', call = excluded.call WHERE state != 'sent'", nothing_pressed: "SET state = 'nothing_pressed', word = '', call = excluded.call WHERE state = 'open' AND device = excluded.device",
    open: "SET word = excluded.word, until = '', call = excluded.call WHERE state = 'open' AND device = excluded.device"}[state];
  // A proof adds its names also where the press is sent already: the form's address may be known only now.
  const mine = how === 'sent' ? {sql: "state = 'sent'", binds: []} : {sql: 'call = ?', binds: [call]};
  await env.RECORDS.batch([
    env.RECORDS.prepare(`INSERT INTO send_record (account, press, state, device, word, at, call) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (account, press) DO UPDATE ${change}`).bind(account, press, state, device, word, at, call),
    ...nameRows(env, account, press, jobs, mine)]);
  if (how !== 'sent') return {twice: false};
  return {twice: !!await env.RECORDS.prepare(`SELECT 1 AS x ${OTHERS(jobs.length)} AND r.state = 'sent' LIMIT 1`).bind(account, ...jobs, press).first()};
}

/** The person's answer to "Was it sent?", about one press, from any device of the account. -> {ok} or {ok: false, why: 'unknown' (no such press) | 'sent' (a "No" about one that is sent) | 'young' (it may still be on its way)}. Throws when it could not be written. */
export async function answerPress(env, account, {press, sent}, now = new Date()) {
  if (typeof sent !== 'boolean') throw new TypeError('yes or no?');
  await sameKey(env);
  const change = sent ? env.RECORDS.prepare("UPDATE send_record SET state = 'sent', word = 'person' WHERE account = ? AND press = ? AND state != 'sent'").bind(account, press)
    : env.RECORDS.prepare("UPDATE send_record SET state = 'not_sent', word = '' WHERE account = ? AND press = ? AND state = 'open' AND until <= ?").bind(account, press, now.toISOString());
  if ((await change.run()).meta.changes === 1) return {ok: true};
  const row = await rowOf(env, account, press);
  if (!row) return {ok: false, why: 'unknown'};
  if (sent || row.state === 'not_sent' || row.state === 'nothing_pressed') return {ok: true};   // already so
  return {ok: false, why: row.state === 'sent' ? 'sent' : 'young'};
}

/** Every press of the job, newest first: [{press, state, device, word, at}]. Throws when it cannot be read. */
export async function pressesOf(env, account, names) {
  checked({press: 'all-of-them', names, device: '-'});
  const jobs = await numbers(env, account, names);
  const {results} = await env.RECORDS.prepare(`SELECT DISTINCT r.press, r.state, r.device, r.word, r.at ${OTHERS(jobs.length)} ORDER BY r.at DESC`).bind(account, ...jobs, '').all();
  return results;
}
