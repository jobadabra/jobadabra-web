// Our copy of a filled form its person has not sent: kept 7 more days after the form's own day for who said yes to that (part 4, 5/6), and gone as soon as the app says it can go: POST /api/ready/form {job, done: 'kept' | 'sent' | 'cancelled'}.
// Owner, 23 Dec 2026, the words of the question: "we keep a copy for 7 more days: your answers, the form's address, and the site's cookies and what it saved in the browser … Not your CV or letter files, and no video. We delete it earlier: once your computer
//   has it, once the application is confirmed as sent, or when you cancel it." No answer = 24 hours. READY_HELD_COPY = the switch, off by default; asked only of an install whose forms are held.
// Design: the page the form's server saved (kind `handoff`) becomes a file of its own kind, `copy`, in the clean-up that would delete it; everything else of the run goes then as before. The row in ready_copies says until when.
//   When the app says a copy can go, the form's row is ended in one statement that also looks at its press, so a Send asked for at the same moment is either seen here or refused there (api/ready-held-press.js HELD reads the same mark).
// Invariants: no copy without a yes to the current words, none of a sent form, and `until` never moves; a no deletes the copies there are; 'kept' never closes a form whose press nobody has accounted for: the app asks "did it go?" first; only this run's
//   own lock is given back, never one the computer took since; the job's one attempt is never touched; said twice, the answer is the same. Guard: test/unit/api/ready/ready-held-copy.test.js, ready-seven-days.test.js.
import {open, seal} from '../shared/hosted-storage.js';
import {listed} from '../shared/ready-test.js';
import {agreed} from './ready-consent.js';
import {heldUntil} from './ready-hold.js';
import {FORM_KINDS, dropKept, keptKey, label} from './ready-kept.js';

export const DONE = ['kept', 'sent', 'cancelled'];
const ON_ITS_WAY_MS = 2 * 60_000;   // a press this young may still get the page's answer: the person's "cancel" waits for it, the app asks again
/** SQL (install, job, batch, at): was this form pressed after `at`, with no word yet on how it ended? A press the page or the server refused took nothing. */
const OPEN_PRESS = `EXISTS (SELECT 1 FROM ready_attempts a WHERE a.install = ? AND a.job = ? AND a.batch = ? AND a.at > ? AND a.ended IS NULL AND COALESCE(a.state, '') NOT IN ('submitted', 'not_submitted')
  AND NOT EXISTS (SELECT 1 FROM ready_held_press p WHERE p.install = a.install AND p.job = a.job AND p.batch = a.batch AND (p.state = 'refused' OR (p.state = 'idle' AND p.reason = 'not_taken'))))`;

/** `clear(env, install, batch, jobs, now)`: api/ready.js, which deletes a job's data, gives its lock back and closes a run with nothing left. -> {status, body}: 409 `asking` while a press has no answer. Throws when something kept could not be deleted. */
export async function doneWith(env, install, given, clear, now = new Date()) {
  const job = String(given?.job || ''), done = given?.done;
  if (!/^[\w.:-]{1,64}$/.test(job) || !DONE.includes(done)) return {status: 400, body: {ok: false, error: 'bad job'}};
  const since = done === 'kept' ? '' : new Date(now.getTime() - ON_ITS_WAY_MS).toISOString();
  const {results} = await env.STATS.prepare("SELECT b.id, b.deleted_at, j.cleared_at FROM ready_jobs j JOIN ready_batches b ON b.id = j.batch WHERE b.install = ? AND b.held IN (1, 2) AND j.job = ? AND j.state IN ('prepared', 'partial')").bind(install, job).all();
  let asking = false;
  for (const row of results) {
    if (!row.cleared_at) {
      const ended = await env.STATS.prepare(`UPDATE ready_jobs SET cleared_at = ? WHERE batch = ? AND job = ? AND cleared_at IS NULL AND NOT ${OPEN_PRESS}`).bind(now.toISOString(), row.id, job, install, job, row.id, since).run();
      if (!ended.meta?.changes) { asking = true; continue; }
    }
    if (!row.deleted_at) await clear(env, install, row.id, [job], now);   // also a form ended before: a deletion that failed half way is finished by the next word
    await dropKept(env, install, row.id, [job], now);   // clear() goes on when a file stays; here the person was promised it is deleted, so it throws
  }
  return asking ? {status: 409, body: {ok: false, error: 'asking'}} : {status: 200, body: {ok: true}};
}

/** The version of the question's words (jobadabra desktop/i18n/catalogs/pages/held-copy.js). Raise it when more is kept, or longer: everyone is asked again. */
export const COPY_VERSION = 1;
const DAYS_MS = 7 * 86400_000, DAY_MS = 86400_000;
/** Offered to this install: the switch, and its forms are held at all. */
const offered = (env, install) => env.READY_HELD_COPY === 'on' && env.READY_HOLD === 'on' && listed(env, install);
const none = error => { if (/no such table/i.test(error.message)) return null; throw error; };   // the migration not applied yet: nobody can have said yes
const said = async (env, install) => { const row = await env.STATS.prepare('SELECT version, answer FROM ready_copy_consents WHERE install = ?').bind(install).first().catch(none); return row?.version === COPY_VERSION ? row.answer : ''; };

/** For GET /api/ready/consent: {open, version, answer: 'yes' | 'no' | ''}. */
export const copyState = async (env, install) => ({open: offered(env, install), version: COPY_VERSION, answer: await said(env, install)});

/** Why an answer cannot be taken: '' | 'closed' | 'other words' | 'bad answer'. A no always can, whatever words it was to and whatever is switched off. */
export function copyRefused(env, install, {copy, copyVersion}) {
  if (!['yes', 'no'].includes(copy)) return 'bad answer';
  if (copy === 'no') return '';
  return !offered(env, install) ? 'closed' : copyVersion !== COPY_VERSION ? 'other words' : '';
}

/** The person's answer, one that copyRefused lets through. A no deletes the copies there are. */
export async function answerCopy(env, install, {copy}, now = new Date()) {
  await env.STATS.prepare('INSERT INTO ready_copy_consents (install, version, answer, at) VALUES (?, ?, ?, ?) ON CONFLICT (install) DO UPDATE SET version = excluded.version, answer = excluded.answer, at = excluded.at').bind(install, COPY_VERSION, copy, now.toISOString()).run();
  if (copy === 'no') {
    const {results} = await env.STATS.prepare('SELECT batch, job FROM ready_copies WHERE install = ?').bind(install).all();
    for (const {batch, job} of results) await env.HOSTED_STATE.delete(keptKey(install, 'copy', batch, job));
    await env.STATS.prepare('DELETE FROM ready_copies WHERE install = ?').bind(install).run();
  }
}

const SENT = "EXISTS (SELECT 1 FROM ready_attempts a WHERE a.install = ? AND a.job = j.job AND (a.ended = 'confirmed' OR a.state = 'submitted'))";
/** The jobs of a run that have a copy still running. */
const copiesOf = async (env, id, now) => (await env.STATS.prepare('SELECT c.job FROM ready_copies c JOIN ready_jobs j ON j.batch = c.batch AND j.job = c.job WHERE c.batch = ? AND c.until > ? AND j.cleared_at IS NULL').bind(id, now.toISOString()).all().catch(none))?.results.map(each => each.job) || [];

/** The clean-up reached a held run (a day after it was sent): each form not sent yet gets its copy from the page its server last saved, when the person said yes. Asked at every tick while the form is still open, so the last page counts. */
async function makeCopies(env, row, now) {
  if (!offered(env, row.install) || await said(env, row.install) !== 'yes' || !await agreed(env, row.install)) return;   // and the yes to our servers itself, to its current words
  const {results} = await env.STATS.prepare(`SELECT j.job FROM ready_jobs j WHERE j.batch = ? AND j.cleared_at IS NULL AND j.state IN ('prepared', 'partial') AND NOT ${SENT}`).bind(row.id, row.install).all();
  const until = new Date(heldUntil(env, row) + DAYS_MS).toISOString();
  if (until <= now.toISOString()) return;
  for (const {job} of results) {
    const kept = await env.HOSTED_STATE.get(keptKey(row.install, 'handoff', row.id, job));
    if (!kept) continue;
    const {url, storage, sessionStorage, snapshot} = JSON.parse(new TextDecoder().decode(await open(env, label(row.install), new Uint8Array(await kept.arrayBuffer()), 'READY_KEK')));   // these four and nothing else: what the question names
    await env.STATS.prepare('INSERT INTO ready_copies (batch, job, install, until) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING').bind(row.id, job, row.install, until).run();
    await env.HOSTED_STATE.put(keptKey(row.install, 'copy', row.id, job), await seal(env, label(row.install), new TextEncoder().encode(JSON.stringify({url, storage, sessionStorage, snapshot})), 'READY_KEK'));
    // Cancelled, or the yes taken back, while the file was being written: their deletion ran before it was there, so it goes here.
    const stays = await env.STATS.prepare('SELECT 1 AS yes FROM ready_jobs WHERE batch = ? AND job = ? AND cleared_at IS NULL').bind(row.id, job).first() && await said(env, row.install) === 'yes';
    if (!stays) {
      await env.HOSTED_STATE.delete(keptKey(row.install, 'copy', row.id, job));
      await env.STATS.prepare('DELETE FROM ready_copies WHERE batch = ? AND job = ?').bind(row.id, job).run();
    }
  }
}

/**
 * For the clean-up (api/ready.js sweep), before it deletes a run past its day. `held`: the form is still open. -> true when the run lives on as copies only: all else of it is deleted here. A copy that could not be made is said in the log and never keeps the rest.
 */
export async function onlyCopies(env, row, held, clear, now = new Date()) {
  if (![1, 2].includes(row.held)) return false;
  await makeCopies(env, row, now).catch(error => console.error(`copy of a held form not made: ${error.message}`));
  if (held) return false;
  const copies = await copiesOf(env, row.id, now);
  if (!copies.length) return false;
  const {results} = await env.STATS.prepare('SELECT job FROM ready_jobs WHERE batch = ? AND cleared_at IS NULL').bind(row.id).all(), others = results.map(each => each.job).filter(job => !copies.includes(job));
  if (others.length) await clear(env, row.install, row.id, others, now);
  await env.HOSTED_STATE.delete(`ready/${row.install}/${row.id}.json`);   // what was sent: CV, letters, answers, keys
  await env.STATS.prepare('DELETE FROM ready_phone WHERE batch = ?').bind(row.id).run().catch(none);
  await dropKept(env, row.install, row.id, copies, now, FORM_KINDS);
  return true;
}

/** Rows of copies whose time is over: their files went with the run (api/ready.js sweep). */
export const endCopies = (env, now = new Date()) => env.STATS.prepare('DELETE FROM ready_copies WHERE until < ?').bind(new Date(now.getTime() - DAY_MS).toISOString()).run().catch(none);

/** Until when the site still has the page of a form that is no longer open, or null: its copy, or the saved page of a form that ended before its day. */
export async function keptUntil(env, row, job, now = new Date()) {
  if (!await env.STATS.prepare('SELECT 1 AS yes FROM ready_jobs WHERE batch = ? AND job = ? AND cleared_at IS NULL').bind(row.id, job).first()) return null;
  const copy = await env.STATS.prepare('SELECT until FROM ready_copies WHERE batch = ? AND job = ? AND until > ?').bind(row.id, job, now.toISOString()).first().catch(none);
  if (copy) return copy.until;
  const day = Date.parse(row.created_at) + DAY_MS;
  return day > now.getTime() && await env.HOSTED_STATE.get(keptKey(row.install, 'handoff', row.id, job)) ? new Date(day).toISOString() : null;
}
