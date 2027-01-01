// What a press on an allowed iPhone writes into the account's store, for an account that lives there: Save, its undo, Dismiss, and the Mac's Done on a Focus step.
// `job`: the listed job's code, or for Done the application's id. Nothing here starts, fills or sends an application.
// Invariants: writes go through push() as the phone, so a repeated opId does nothing and a sent job stays sent; a job under way is never closed or reopened from the phone (409 'sent');
// the meaning is the Mac's (jobadabra src/desktop_status.py set_status/unsave, src/focus.py `done`). Guard: test/unit/shared/store/act.test.js.
import {jobCode} from './phone-lists.js';
import {push} from './sync.js';
import {urlKey} from './url-key.js';

export const ACTS = ['save', 'unsave', 'dismiss', 'replied', 'followed_up'];
const UNDECIDED = ['', 'Saved', 'Recruiter lead'];   // a job the phone may still decide about
const DONE_NOTE = {replied: 'You answered (marked done in Focus)', followed_up: 'You followed up (marked done in Focus)'};
const APP = 'Jobadabra app';   // the source the app writes on its own rows (jobadabra src/app_source.py)
const NAMESPACE_URL = '6ba7b8119dad11d180b400c04fd430c8';
const digest = async bytes => new Uint8Array(await crypto.subtle.digest('SHA-1', bytes));
const hex = bytes => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');

/** A new job's id is the same everywhere: uuid5(NAMESPACE_URL, link key), 32 hex. */
export async function jobId(key) {
  const bytes = (await digest(new Uint8Array([...NAMESPACE_URL.match(/../g).map(one => parseInt(one, 16)), ...new TextEncoder().encode(key)]))).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return hex(bytes);
}

const rows = async (store, table) => Promise.all(store.rows(`SELECT * FROM ${table} WHERE deleted = 0`).map(async row => ({id: row.id, hash: row.url_hash, rev: row.rev, data: await store.unseal(table, row)})));
/** The listed job with this code -> {match, application}, either may be null. */
async function jobOf(store, wanted) {
  const [matches, applications] = [await rows(store, 'matches'), await rows(store, 'applications')];
  for (const one of [...matches, ...applications]) {
    if (!one.data?.url || await jobCode(one.data.url) !== wanted) continue;
    return {match: matches.find(m => m.hash === one.hash) || null, application: applications.find(a => a.hash === one.hash) || null};
  }
  return {match: null, application: null};
}
const prepared = (store, application) => !!application.data.next_step || store.rows('SELECT 1 AS x FROM sections WHERE app_id = ? AND deleted = 0 LIMIT 1', application.id).length > 0;

/** A job Always on found that no record holds yet, in the shape of a match. Why (PR 952): it is on the phone's list, so its Save and Dismiss must land with the computer off. */
async function foundAs(found, wanted) {
  for (const job of found || []) if (job.link && await jobCode(job.link) === wanted) return {data: {url: job.link, title: job.title, company: job.company, location: job.place, work_mode: job.mode, fit: job.fit}};
  return null;
}

/** The one record this press writes -> an op for push(), null when it is already so, or {error}. */
async function opFor(store, {job, what}, found) {
  const at = store.now().toISOString();
  if (DONE_NOTE[what]) {
    if (!await store.get('applications', job)) return {error: 'gone'};
    return {table: 'events', base: 0, set: {app_id: job, kind: 'Replied', at, source: APP, note: DONE_NOTE[what], source_id: '', created_at: at}};
  }
  const held = await jobOf(store, job), application = held.application, match = held.match || (application ? null : await foundAs(found, job));
  if (!match && !application) return {error: found ? 'gone' : 'later'};   // not looked up: never 'gone', which drops the press
  const stage = application?.data.stage ?? '';
  const set = to => ({table: 'applications', id: application.id, urlKey: urlKey(application.data.url), base: application.rev, set: {stage: to, updated_at: at}, was: {stage}, age: {stage: 0}});
  if (what === 'unsave') return ['', 'Dismissed', 'Recruiter lead'].includes(stage) ? null : stage === 'Saved' && !prepared(store, application) ? set('') : {error: 'sent'};   // nothing was saved, or it is under way
  const to = what === 'save' ? 'Saved' : 'Dismissed';
  if (stage === to || (what === 'save' && ['Kit ready', 'Recruiter lead'].includes(stage))) return null;
  if (application && ![...UNDECIDED, 'Dismissed'].includes(stage)) return {error: 'sent'};
  if (what === 'dismiss' && application && prepared(store, application)) return {error: 'sent'};
  if (application) return set(to);
  const {url, title, company, location, work_mode, fit} = match.data, key = urlKey(url);
  return {table: 'applications', id: await jobId(key), urlKey: key, base: 0, set: {url, title, company, location, work_mode, fit, stage: to, source: APP, origin: 'Outbound', created_at: at, updated_at: at}, age: {stage: 0}};
}

/** -> {ok: true, rev} | {ok: false, error: 'gone' | 'sent' | 'bad body' | 'full' | 'later'}. With `full` (limits.js) nothing new is written, as for the computer's push. */
export async function act(store, {opId, job, what} = {}, {full = false, found = []} = {}) {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(opId ?? '') || typeof job !== 'string' || !/^[A-Za-z0-9_:-]{1,128}$/.test(job) || !ACTS.includes(what)) return {ok: false, error: 'bad body'};
  const seen = await store.opResult(opId);
  if (seen) return {ok: true, rev: seen.rev};
  const op = await opFor(store, {job, what}, found);
  if (op?.error) return {ok: false, error: op.error};
  if (!op) {   // kept too: the same press sent again must not act on a job that changed since
    const rev = store.rows("SELECT value FROM meta WHERE name = 'rev'")[0]?.value ?? 0;
    await store.keepOp(opId, {status: 'ok', rev});
    return {ok: true, rev};
  }
  const [result] = await push(store, [{...op, opId, id: op.id ?? opId}], {writer: 'phone', full});
  if (result.status === 'ok') return {ok: true, rev: result.rev};
  return {ok: false, error: result.status === 'refused' && ['sent', 'full'].includes(result.why) ? result.why : 'later'};
}
