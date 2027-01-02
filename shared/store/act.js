// What a press on an allowed iPhone writes into the account's store, for an account that lives there: Save, Dismiss and their undos, the Mac's Done, Withdraw, Skip details and the feedback presses on Focus.
// `job`: the listed job's code; for a Focus press (and its Dismiss) the application's id; for not_now / not_true the suggestion's key; for daily_target the number. Nothing here starts, fills or sends an application.
// Invariants: writes go through push() as the phone, so a repeated opId does nothing and a sent job stays sent; a job that was applied to is never dismissed or reopened from the phone (409 'sent'), only withdrawn;
// an undo writes back only what the server itself noted for that press, and only while nothing newer stands;
// the meaning is the Mac's (jobadabra src/desktop_status.py set_status/unsave, src/focus.py `done`). Guard: test/unit/shared/store/act.test.js.
import {pressApply} from './phone-apply.js';
import {jobCode} from './phone-lists.js';
import {push} from './sync.js';
import {urlKey} from './url-key.js';

export const ACTS = ['save', 'unsave', 'dismiss', 'undismiss', 'replied', 'followed_up', 'withdraw', 'details_skipped', 'feedback_skip', 'feedback_request',
  'interview_held', 'interview_moved', 'interview_cancelled', 'not_now', 'not_true', 'daily_target', 'apply', 'apply_undo'];
const ENDED = ['Rejected', 'Withdrawn', 'Closed', 'Dismissed'];
const NO_NOTES = 'No notes written. The interview was held (confirmed in Focus).';   // jobadabra src/ai/interviews.py
const UNDECIDED = ['', 'Saved', 'Recruiter lead'];   // a job the phone may still decide about
const UNDER_WAY = ['Screening', 'Interview scheduled', 'Interviewing', 'Offer'];   // dismissed as on the Mac: Closed (desktop_status._mark)
// jobadabra src/feedback.py: only after a recorded Screening or later, before the rejection, and only while nothing was asked, received or skipped.
const ASKABLE = ['', 'Not asked'];
const FEEDBACK = {feedback_skip: ['Skipped', 'Feedback skipped', 'You chose not to request feedback.'], feedback_request: ['Asked for feedback', 'Feedback requested', 'You sent a feedback request.']};
const DONE_NOTE = {replied: 'You answered (marked done in Focus)', followed_up: 'You followed up (marked done in Focus)'};
const APP = 'Jobadabra app';   // the source the app writes on its own rows (jobadabra src/app_source.py)
const ANSWERS = {not_now: 'Not now', not_true: 'Not true'}, NOT_NOW_DAYS = 14;   // jobadabra src/suggestions.py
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
  const named = applications.find(one => one.id === wanted);   // a Focus row names its application's id
  if (named) return {match: matches.find(m => m.hash === named.hash) || null, application: named};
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

const history = async (store, appId) => (await rows(store, 'events')).map(one => one.data).filter(data => data.app_id === appId);
const sentOne = (data, events) => !!data.applied_on || data.stage === 'Applied' || events.some(one => one.kind === 'Applied');
const event = (appId, kind, note, at, more = {}) => ({table: 'events', base: 0, set: {app_id: appId, kind, at, source: APP, note, source_id: '', created_at: at, ...more}});
const onApplication = (application, set, at) => ({table: 'applications', id: application.id, urlKey: urlKey(application.data.url), base: application.rev, set: {...set, updated_at: at},
  was: Object.fromEntries(Object.keys(set).map(name => [name, application.data[name] ?? ''])), age: Object.fromEntries(Object.keys(set).map(name => [name, 0]))});
const utcSecond = value => { const time = Date.parse(value); return Number.isNaN(time) ? '' : new Date(time).toISOString().replace(/\.\d{3}Z$/, 'Z'); };

/** A press on a Focus item (`job`: the application's id) -> the ops it writes, the record's own change last so a press cut off after the event is whole when sent again; [] when already so. */
async function focusOps(store, {job, what, when, notes}, at) {
  const application = (await rows(store, 'applications')).find(one => one.id === job);
  if (!application) return {error: 'gone'};
  const data = application.data, stage = data.stage ?? '';
  if (DONE_NOTE[what]) return [event(job, 'Replied', DONE_NOTE[what], at)];
  if (what === 'withdraw') {
    if (stage === 'Withdrawn') return [];
    if (ENDED.includes(stage)) return {error: 'sent'};
    return [event(job, 'Withdrawn', 'Marked in Jobadabra', at), onApplication(application, {stage: 'Withdrawn'}, at)];
  }
  const events = await history(store, job);
  if (what === 'interview_moved') {
    if (ENDED.includes(stage)) return {error: 'sent'};
    const same = value => Date.parse(value) === Date.parse(when);   // one moment, however its offset is written
    const there = events.some(one => one.kind === 'Interview scheduled' && same(one.interview_at));
    return [...(there ? [] : [event(job, 'Interview scheduled', `Moved to ${when} (from Focus)`, at, {interview_at: when})]),
      ...(same(data.next_interview) ? [] : [onApplication(application, {next_interview: when}, at)])];
  }
  if (what === 'interview_cancelled') {
    if (ENDED.includes(stage)) return {error: 'sent'};
    const said = events.some(one => one.kind === 'Interview cancelled');
    if (!data.next_interview) return said ? [] : {error: 'sent'};   // no interview to cancel
    const key = `cancel:${utcSecond(data.next_interview)}`, noted = events.some(one => one.source_id === key);   // a press cut off after its event; another time asks again
    return [...(noted ? [] : [event(job, 'Interview cancelled', 'The interview did not happen (from Focus)', at, {source_id: key})]), onApplication(application, {next_interview: ''}, at)];
  }
  if (what === 'interview_held') return heldOps(store, application, events, notes, at);
  if (what === 'details_skipped') {
    const key = `skip-details:${utcSecond(data.next_interview) || stage || 'unknown'}`;   // a new interview date asks again
    return events.some(one => one.source_id === key) ? [] : [event(job, 'Details skipped', "You don't know the employer yet", at, {source_id: key})];
  }
  const [status, kind, note] = FEEDBACK[what];
  if (data.feedback_status === status) return [];
  const noted = events.some(one => one.kind === kind);   // a press cut off after its event: only the record is still to write
  const rejected = Math.min(...events.filter(one => one.kind === 'Rejected').map(one => Date.parse(one.at)).filter(time => !Number.isNaN(time)), Infinity);
  const reached = data.feedback_status === 'Not asked' || events.some(one => UNDER_WAY.includes(one.kind) && Date.parse(one.at) <= rejected);
  if (stage !== 'Rejected' || !ASKABLE.includes(data.feedback_status ?? '') || !reached) return {error: 'sent'};
  return [...(noted ? [] : [event(job, kind, note, at)]), onApplication(application, {feedback_status: status}, at)];
}

/** "Not now" / "Not true" on a suggestion, kept as the Mac keeps it (desktop/lib/suggestion-answers.js): on the finding's own row (key `row:<id>`), else on the one answer row of that key. */
async function answerOps(store, {job: key, what, notes}, at) {
  const day = ms => new Date(ms).toISOString().slice(0, 10), insights = await rows(store, 'insights');
  const said = {state: ANSWERS[what], hidden_until: what === 'not_now' ? day(Date.parse(at) + NOT_NOW_DAYS * 86_400_000) : ''};
  const own = key.startsWith('row:');
  const kept = insights.find(one => (own ? one.id === key.slice(4) : one.data?.category === 'Suggestion' && one.data?.fields?.input_hash === key));
  if (own && !kept) return {error: 'gone'};
  if (!kept) return [{table: 'insights', base: 0, set: {day: day(Date.parse(at)), category: 'Suggestion', title: String(notes || key).slice(0, 200), fields: {...said, input_hash: key}, created_at: at}}];
  if (kept.data.fields?.state === said.state && kept.data.fields?.hidden_until === said.hidden_until) return [];
  return [{table: 'insights', id: kept.id, base: kept.rev, set: {...(own ? {} : {day: day(Date.parse(at))}), fields: {...kept.data.fields, ...said}}}];
}

/** The daily application target (`job`: the number): the account's search settings, which the Mac writes back to its own (desktop/lib/store/carry.js). */
async function targetOps(store, {job}) {
  const target = Number(job), search = (await rows(store, 'settings')).find(one => one.id === 'search');
  if (!/^\d{1,3}$/.test(job) || target < 1 || target > 200) return {error: 'bad body'};
  if (!search) return {error: 'gone'};
  if (search.data.preferences?.daily_applications_target === target) return [];
  return [{table: 'settings', id: 'search', base: search.rev, set: {preferences: {...search.data.preferences, daily_applications_target: target}}}];
}

/** "Yes, it happened" (interviews.py `held`): an interview record with the notes, dated the day it was for, and the job moved on; a closed or offered job stays as it is. */
async function heldOps(store, application, events, notes, at) {
  const data = application.data, stage = data.stage ?? '', coming = Date.parse(data.next_interview), past = coming <= Date.parse(at);
  const day = (past ? data.next_interview : at).slice(0, 10);
  const transcript = String(notes || '').trim() || NO_NOTES;
  // Said already: a record for that day (or any, once the job names no interview) and no other words with this press. Other words are always kept.
  const saved = (await rows(store, 'interviews')).some(one => one.data.app_id === application.id && one.data.input === 'Notes' && (!notes?.trim() || one.data.transcript === transcript) && (one.data.at === day || !data.next_interview));
  const record = {table: 'interviews', base: 0, set: {app_id: application.id, title: `${data.company || data.via || 'Interview'} · ${String(data.title || 'interview').replace(/ · via .*$/, '')}`.slice(0, 200),
    at: day, input: 'Notes', transcript, created_at: at}};
  const ops = saved ? [] : [record];
  if (stage === 'Offer' || ENDED.includes(stage)) return ops;
  const kind = 'Interviewing';
  if (!events.some(one => one.kind === kind)) ops.push(event(application.id, kind, 'Held (confirmed in Focus)', at));
  const set = {...(stage === kind ? {} : {stage: kind}), ...(past && data.next_interview ? {next_interview: ''} : {})};
  return Object.keys(set).length ? [...ops, onApplication(application, set, at)] : ops;
}

/** The one record a press on a listed job writes -> {ops, was?} (`was`: the stage a dismissal replaced, null when it changed nothing), or {error}. */
async function jobOps(store, {job, what, of}, found, at) {
  const held = await jobOf(store, job), application = held.application, match = held.match || (application ? null : await foundAs(found, job));
  if (!match && !application) return {error: found ? 'gone' : 'later'};   // not looked up: never 'gone', which drops the press
  const stage = application?.data.stage ?? '';
  const set = to => onApplication(application, {stage: to}, at);
  if (what === 'unsave') return ['', 'Dismissed', 'Recruiter lead'].includes(stage) ? {ops: []} : stage === 'Saved' && !prepared(store, application) ? {ops: [set('')]} : {error: 'sent'};   // nothing was saved, or it is under way
  if (what === 'undismiss') {
    const noted = await store.opResult(`${of}:was`);   // what the server saw before that dismissal, never a stage the phone names
    if (!noted || noted.job !== job) return {error: 'gone'};
    // Only while the job still stands as that dismissal left it: one that failed, or anything written since, leaves nothing to take back.
    return {ops: noted.was !== null && application && ['Dismissed', 'Closed'].includes(stage) && application.data.updated_at === noted.at ? [set(noted.was)] : []};
  }
  if (what === 'save' && ['Saved', 'Kit ready', 'Recruiter lead'].includes(stage)) return {ops: []};
  if (what === 'dismiss' && ['Dismissed', 'Closed'].includes(stage)) return {ops: [], was: null};
  if (application) {
    // A Focus row names the application itself: as on the Mac (desktop_status._mark), anything never sent can be dismissed there, a recruiter's lead with its message and a ready kit too.
    const row = what === 'dismiss' && application.id === job;
    const decidable = [...UNDECIDED, 'Dismissed'].includes(stage) || (row && stage === 'Kit ready'), under = what === 'dismiss' && UNDER_WAY.includes(stage);
    if (!decidable && !under) return {error: 'sent'};
    if (what === 'dismiss' && (sentOne(application.data, await history(store, application.id)) || (!under && !row && prepared(store, application)))) return {error: 'sent'};
    return what === 'save' ? {ops: [set('Saved')]} : {ops: [set(under ? 'Closed' : 'Dismissed')], was: stage};
  }
  const {url, title, company, location, work_mode, fit} = match.data, key = urlKey(url), to = what === 'save' ? 'Saved' : 'Dismissed';
  return {ops: [{table: 'applications', id: await jobId(key), urlKey: key, base: 0, set: {url, title, company, location, work_mode, fit, stage: to, source: APP, origin: 'Outbound', created_at: at, updated_at: at}, age: {stage: 0}}],
    ...(what === 'dismiss' && {was: ''})};
}

const ON_JOBS = ['save', 'unsave', 'dismiss', 'undismiss'];
const ID = /^[A-Za-z0-9_-]{8,64}$/;
const APPLYING = ['apply', 'apply_undo'];   // kept beside the records, not in one (phone-apply.js)
const WHEN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;   // with its offset: the server does not know the person's clock
export const NOTES_MAX = 12_000;
// jobadabra src/notion/ledger_events_util.py plausible_interview: a time over 30 days back is no interview to come.
const movable = (when, now) => typeof when === 'string' && WHEN.test(when) && Date.parse(when) > now - 30 * 86_400_000;

/** -> {ok: true, rev} | {ok: false, error: 'gone' | 'sent' | 'bad body' | 'full' | 'later'}. `of`: for undismiss, the opId of the dismissal it takes back. `when`: the moved interview's new time; `notes`: what was written about a held one. With `full` (limits.js) nothing new is written, as for the computer's push. */
export async function act(store, {opId, job, what, of, when, notes} = {}, {full = false, found = []} = {}) {
  if (!ID.test(opId ?? '') || typeof job !== 'string' || !/^[A-Za-z0-9_:-]{1,128}$/.test(job) || !ACTS.includes(what) || (['undismiss', 'apply_undo'].includes(what) && !ID.test(of ?? ''))
    || (what === 'interview_moved' && !movable(when, store.now().getTime())) || (notes !== undefined && (typeof notes !== 'string' || notes.length > NOTES_MAX))) return {ok: false, error: 'bad body'};
  const seen = await store.opResult(opId);
  if (seen) return {ok: true, rev: seen.rev};
  if (APPLYING.includes(what)) return applyPress(store, {opId, job, what, of}, {full, found});
  const kept = await store.opResult(`${opId}:was`), at = kept?.at ?? store.now().toISOString();   // a dismissal sent again writes the time its note names
  const made = ON_JOBS.includes(what) ? await jobOps(store, {job, what, of}, found, at) : what in ANSWERS ? await answerOps(store, {job, what, notes}, at)
    : what === 'daily_target' ? await targetOps(store, {job}) : await focusOps(store, {job, what, when, notes}, at);
  if (made.error) return {ok: false, error: made.error};
  const ops = Array.isArray(made) ? made : made.ops;
  // Noted before the write: a dismissal cut off here is still one that can be taken back.
  if (made.was !== undefined) await store.keepOp(`${opId}:was`, {job, was: made.was, at});
  let rev = store.rows("SELECT value FROM meta WHERE name = 'rev'")[0]?.value ?? 0;
  for (const [at, op] of ops.entries()) {
    // The press is done when its last write is. A write before it is named by its table, so a press sent again with fewer writes left never takes another's place.
    const id = at === ops.length - 1 ? opId : `${opId.slice(0, 62)}_${op.table[0]}`;
    const [result] = await push(store, [{...op, opId: id, id: op.id ?? id}], {writer: 'phone', full});
    if (result.status !== 'ok') return {ok: false, error: result.status === 'refused' && ['sent', 'full'].includes(result.why) ? result.why : 'later'};
    rev = result.rev;
  }
  if (!ops.length) await store.keepOp(opId, {status: 'ok', rev});   // kept too: the same press sent again must not act on a job that changed since
  return {ok: true, rev};
}

/** Apply and its Undo. A job only Always on found is saved first, as by Save: the computer starts a filling from a job it holds. */
async function applyPress(store, press, {full, found}) {
  if (full) return {ok: false, error: 'full'};
  if (press.what === 'apply') {
    const held = await jobOf(store, press.job);
    if (!held.match && !held.application) {
      const saved = await act(store, {opId: `${press.opId.slice(0, 62)}_s`, job: press.job, what: 'save'}, {full, found});
      if (!saved.ok) return saved;
    }
  }
  const done = await pressApply(store, press);
  if (!done.ok) return done;
  const rev = store.rows("SELECT value FROM meta WHERE name = 'rev'")[0]?.value ?? 0;
  await store.keepOp(press.opId, {status: 'ok', rev});
  return {ok: true, rev};
}
