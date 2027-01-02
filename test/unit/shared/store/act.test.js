// What a press on the iPhone writes into the account's store (shared/store/act.js): the Mac's meaning, once per opId, never over a job that is under way.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {AccountStore} from '../../../../shared/store/account-store.js';
import {act, jobId} from '../../../../shared/store/act.js';
import {codecFrom} from '../../../../shared/store/keys.js';
import {jobCode} from '../../../../shared/store/phone-lists.js';
import {push} from '../../../../shared/store/sync.js';
import {urlKey} from '../../../../shared/store/url-key.js';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const LINKS = ['https://Jobs.Example.COM/a/1/?utm_source=x&b=2&a=1#apply', 'https://jobs.example.com', 'http://jobs.example.com/?ref=a', 'https://jobs.example.com/x//?q=a+b%20c&q=%C3%A9&empty=&flag',
  'https://jobs.example.com/b#/jobs/123', 'https://mail.google.com/mail/u/0/#all/abc', 'https://example.com/c#jp-0123456789ab', 'https://example.com/d#job:12', 'not a link', '  https://example.com/é/ü?name=José&x=(1)*!\'~ ',
  'https://user@Example.com:8443/path/?SRC=1&Source2=2&trk=3&zz=%2F%3D%26', 'https://example.com/?%F0%9F%98%80=1&z=%ZZ'];

test('the link key is the app\'s own, link for link', () => {
  const run = spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', 'import json,sys; from src.stores.base import url_key; print(json.dumps([url_key(u) for u in json.load(sys.stdin)]))'],
    {cwd: root, input: JSON.stringify(LINKS), encoding: 'utf8', env: {...process.env, PYTHONPATH: root, PYTHONUTF8: '1'}});
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(LINKS.map(urlKey), JSON.parse(run.stdout));
});

async function make() {
  const db = new DatabaseSync(':memory:');
  const storage = {sql: {exec: (q, ...v) => { const s = db.prepare(q); const rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return {toArray: () => rows.map(r => ({...r}))}; }}, transactionSync: work => work()};
  return new AccountStore(storage, await codecFrom(new Uint8Array(32).fill(7)));
}
const LINK = 'https://jobs.example/acme/1';
let n = 0;
const opId = () => `press-${String(n += 1).padStart(6, '0')}`;
async function withJob(stage) {
  const store = await make();
  await push(store, [{opId: opId(), table: 'matches', id: 'm1', urlKey: urlKey(LINK), base: 0, set: {url: LINK, title: 'Made-up Engineer', company: 'Quarry', status: 'Open', fit: 80}}], {writer: 'mac'});
  if (stage !== undefined) await push(store, [{opId: opId(), table: 'applications', id: 'a1', urlKey: urlKey(LINK), base: 0, set: {url: LINK, title: 'Made-up Engineer', stage}}], {writer: 'mac'});
  return store;
}
const stageOf = async store => (await store.byLink('applications', urlKey(LINK)))?.data.stage;
const press = async (store, what, more = {}) => act(store, {opId: opId(), job: await jobCode(LINK), what, ...more});

test('Save makes the application the Mac would find, and takes it back; Dismiss ends it', async () => {
  const store = await withJob();
  assert.equal((await press(store, 'save')).ok, true);
  const made = await store.byLink('applications', urlKey(LINK));
  assert.deepEqual([made.id, made.data.stage, made.data.title, made.data.source], [await jobId(urlKey(LINK)), 'Saved', 'Made-up Engineer', 'Jobadabra app']);
  assert.deepEqual([(await press(store, 'unsave')).ok, await stageOf(store)], [true, '']);
  assert.deepEqual([(await press(store, 'dismiss')).ok, await stageOf(store)], [true, 'Dismissed']);
  assert.deepEqual([(await press(store, 'save')).ok, await stageOf(store)], [true, 'Saved']);
});
test('a job under way is not closed, reopened or unsaved from the phone', async () => {
  for (const stage of ['Applied', 'Kit ready', 'Rejected']) {
    const store = await withJob(stage);
    for (const what of ['dismiss', 'unsave']) assert.deepEqual(await press(store, what), {ok: false, error: 'sent'}, `${what} at ${stage}`);
    assert.equal(await stageOf(store), stage);
  }
});
test('the same press twice does nothing the second time, also after the job moved on', async () => {
  const store = await withJob(), once = {opId: opId(), job: await jobCode(LINK), what: 'dismiss'};
  const first = await act(store, once);
  await press(store, 'save');
  assert.deepEqual(await act(store, once), first);
  assert.equal(await stageOf(store), 'Saved');
});
test('a press that changed nothing stays done with: sent again later, it does not act', async () => {
  const store = await withJob('Saved'), once = {opId: opId(), job: await jobCode(LINK), what: 'save'};
  const first = await act(store, once);
  await press(store, 'dismiss');
  assert.deepEqual(await act(store, once), first);
  assert.equal(await stageOf(store), 'Dismissed');
});
test('unsaving what was never saved says so to nobody', async () => {
  for (const stage of ['Dismissed', 'Recruiter lead']) {
    const store = await withJob(stage);
    assert.deepEqual([(await press(store, 'unsave')).ok, await stageOf(store)], [true, stage]);
  }
});
test('Done writes the Mac\'s event on the application, once', async () => {
  const store = await withJob('Applied'), once = {opId: opId(), job: 'a1', what: 'followed_up'};
  await act(store, once); await act(store, once);
  const events = await store.list('events');
  assert.deepEqual(events.map(one => [one.data.app_id, one.data.kind, one.data.source, one.data.note]), [['a1', 'Replied', 'Jobadabra app', 'You followed up (marked done in Focus)']]);
  assert.deepEqual(await act(store, {opId: opId(), job: 'nobody', what: 'replied'}), {ok: false, error: 'gone'});
});
test('a job that is not there is gone, and a strange press is refused', async () => {
  const store = await withJob();
  assert.deepEqual(await act(store, {opId: opId(), job: '00000000', what: 'save'}), {ok: false, error: 'gone'});
  for (const given of [{job: 'a1', what: 'send'}, {job: '', what: 'save'}, {what: 'save'}]) assert.deepEqual(await act(store, {opId: opId(), ...given}), {ok: false, error: 'bad body'});
});

const focus = (store, what, more = {}) => act(store, {opId: opId(), job: 'a1', what, ...more});
const kinds = async store => Promise.all(store.rows('SELECT * FROM events WHERE deleted = 0').map(async row => (await store.unseal('events', row)).kind)).then(all => all.sort());
const add = (store, table, id, set) => push(store, [{opId: opId(), table, id, base: 0, set}], {writer: 'mac'});

test('Dismiss as on the Mac: a conversation under way is Closed, one that was applied to stays; the undo writes back what stood', async () => {
  const store = await withJob('Interviewing'), once = {opId: opId(), job: await jobCode(LINK), what: 'dismiss'};
  assert.deepEqual([(await act(store, once)).ok, await stageOf(store)], [true, 'Closed']);
  assert.deepEqual([(await press(store, 'undismiss', {of: once.opId})).ok, await stageOf(store)], [true, 'Interviewing']);
  const applied = await withJob('Interviewing');
  await add(applied, 'events', 'e1', {app_id: 'a1', kind: 'Applied', at: '2026-12-01T10:00:00Z'});
  assert.deepEqual([await press(applied, 'dismiss'), await stageOf(applied)], [{ok: false, error: 'sent'}, 'Interviewing']);
});

test('an undo takes only its own dismissal and never writes over a newer stage', async () => {
  const store = await withJob('Saved'), once = {opId: opId(), job: await jobCode(LINK), what: 'dismiss'};
  await act(store, once);
  assert.deepEqual(await press(store, 'undismiss', {of: 'press-other1'}), {ok: false, error: 'gone'});
  await press(store, 'save');
  assert.deepEqual([(await press(store, 'undismiss', {of: once.opId})).ok, await stageOf(store)], [true, 'Saved']);
});

test('Withdraw writes the stage and one event, once; also on a job that was sent', async () => {
  const store = await withJob('Applied'), once = {opId: opId(), job: 'a1', what: 'withdraw'};
  assert.equal((await act(store, once)).ok, true);
  await act(store, once);
  await focus(store, 'withdraw');
  assert.deepEqual([await stageOf(store), await kinds(store)], ['Withdrawn', ['Withdrawn']]);
});

test('Skip details once for a stage; the feedback presses only after a rejection that followed a screening, once', async () => {
  const store = await withJob('Screening');
  await focus(store, 'details_skipped');
  await focus(store, 'details_skipped');
  assert.deepEqual(await kinds(store), ['Details skipped']);
  assert.deepEqual(await focus(store, 'feedback_request'), {ok: false, error: 'sent'});
  const rejected = await withJob('Rejected');
  assert.deepEqual(await focus(rejected, 'feedback_skip'), {ok: false, error: 'sent'});   // no screening on record
  await add(rejected, 'events', 'e1', {app_id: 'a1', kind: 'Screening', at: '2026-12-01T10:00:00Z'});
  await add(rejected, 'events', 'e2', {app_id: 'a1', kind: 'Rejected', at: '2026-12-02T10:00:00Z'});
  assert.equal((await focus(rejected, 'feedback_request')).ok, true);
  assert.equal((await focus(rejected, 'feedback_request')).ok, true);
  const all = ['Feedback requested', 'Rejected', 'Screening'];
  assert.deepEqual([(await rejected.byLink('applications', urlKey(LINK))).data.feedback_status, await kinds(rejected)], ['Asked for feedback', all]);
  assert.deepEqual([(await focus(rejected, 'feedback_skip')), await kinds(rejected)], [{ok: false, error: 'sent'}, all]);
});

test('a feedback press cut off after its event still writes the record, without a second event', async () => {
  const store = await withJob('Rejected');
  await add(store, 'events', 'e1', {app_id: 'a1', kind: 'Screening', at: '2026-12-01T10:00:00Z'});
  await add(store, 'events', 'e2', {app_id: 'a1', kind: 'Feedback requested', at: '2026-12-03T10:00:00Z'});
  assert.equal((await focus(store, 'feedback_request')).ok, true);
  assert.deepEqual([(await store.byLink('applications', urlKey(LINK))).data.feedback_status, await kinds(store)], ['Asked for feedback', ['Feedback requested', 'Screening']]);
});

test('an older undo leaves a later dismissal alone, and undoing a dismissal that changed nothing is fine', async () => {
  const store = await withJob('Saved'), first = {opId: opId(), job: await jobCode(LINK), what: 'dismiss'}, again = {...first, opId: opId()};
  await act(store, first);
  await act(store, again);
  assert.deepEqual([(await press(store, 'undismiss', {of: again.opId})).ok, await stageOf(store)], [true, 'Dismissed']);
  await press(store, 'save');
  await new Promise(done => setTimeout(done, 5));   // the two dismissals are told apart by their time
  await press(store, 'dismiss');
  assert.deepEqual([(await press(store, 'undismiss', {of: first.opId})).ok, await stageOf(store)], [true, 'Dismissed']);
});

const record = async (store, table) => Promise.all(store.rows(`SELECT * FROM ${table} WHERE deleted = 0`).map(row => store.unseal(table, row)));
const job = async store => (await store.byLink('applications', urlKey(LINK))).data;
async function interviewing(stage, when = '2026-12-20T15:00:00+02:00') {
  const store = await withJob(stage);
  await push(store, [{opId: opId(), table: 'applications', id: 'a1', urlKey: urlKey(LINK), base: (await store.byLink('applications', urlKey(LINK))).rev, set: {next_interview: when, company: 'Quarry'}}], {writer: 'mac'});
  return store;
}

test('It happened: the notes are kept with the day it was for, and the job moves on, once', async () => {
  const store = await interviewing('Interview scheduled'), once = {opId: opId(), job: 'a1', what: 'interview_held', notes: 'They asked about queues.'};
  assert.equal((await act(store, once)).ok, true);
  await act(store, once);
  await focus(store, 'interview_held');
  const [saved, ...more] = await record(store, 'interviews');
  assert.deepEqual([saved.at, saved.input, saved.transcript, saved.title, more.length], ['2026-12-20', 'Notes', 'They asked about queues.', 'Quarry · Made-up Engineer', 0]);
  assert.deepEqual([(await job(store)).stage, (await job(store)).next_interview, await kinds(store)], ['Interviewing', '', ['Interviewing']]);
});

test('It happened on an offer: the notes are kept and the stage stays; sent again after a cut, the rest is still written', async () => {
  const offer = await interviewing('Offer');
  await focus(offer, 'interview_held');
  assert.deepEqual([(await job(offer)).stage, (await record(offer, 'interviews')).length, await kinds(offer)], ['Offer', 1, []]);
  const cut = await interviewing('Screening'), press = {opId: opId(), job: 'a1', what: 'interview_held'};
  await push(cut, [{opId: `${press.opId}_i`, table: 'interviews', id: 'iv1', base: 0, set: {app_id: 'a1', at: '2026-12-20', input: 'Notes', transcript: 'No notes written. The interview was held (confirmed in Focus).'}}], {writer: 'phone'});   // only the first write landed
  assert.equal((await act(cut, press)).ok, true);
  assert.deepEqual([(await job(cut)).stage, await kinds(cut), (await record(cut, 'interviews')).length], ['Interviewing', ['Interviewing'], 1]);
});

test('Moved takes a time with its offset, cancelled clears it; both once, and neither on a job that ended', async () => {
  const store = await interviewing('Interview scheduled'), later = new Date(Date.now() + 86_400_000).toISOString();   // clock: relative a time to come
  assert.deepEqual(await focus(store, 'interview_moved', {when: '2027-01-09T10:00:00'}), {ok: false, error: 'bad body'});
  await focus(store, 'interview_moved', {when: later});
  await focus(store, 'interview_moved', {when: later});
  assert.deepEqual([(await job(store)).next_interview, await kinds(store)], [later, ['Interview scheduled']]);
  await focus(store, 'interview_cancelled');
  await focus(store, 'interview_cancelled');
  assert.deepEqual([(await job(store)).next_interview, (await job(store)).stage, await kinds(store)], ['', 'Interview scheduled', ['Interview cancelled', 'Interview scheduled']]);
  assert.deepEqual(await focus(await interviewing('Rejected'), 'interview_cancelled'), {ok: false, error: 'sent'});
});

test('other notes are never dropped; one moment written two ways is one move; a cancel cut after its event writes no second one', async () => {
  const store = await interviewing('Interview scheduled');
  await focus(store, 'interview_held', {notes: 'First round.'});
  await focus(store, 'interview_held', {notes: 'Second round.'});
  assert.equal((await record(store, 'interviews')).length, 2);
  const moved = await interviewing('Interview scheduled', '2027-01-09T10:00:00Z');
  await focus(moved, 'interview_moved', {when: '2027-01-09T12:00:00+02:00'});
  await focus(moved, 'interview_moved', {when: '2027-01-09T10:00:00+00:00'});
  assert.deepEqual([(await job(moved)).next_interview, await kinds(moved)], ['2027-01-09T10:00:00Z', ['Interview scheduled']]);
  await add(moved, 'events', 'e1', {app_id: 'a1', kind: 'Interview cancelled', at: '2027-01-02T10:00:00Z', source_id: 'cancel:2027-01-09T10:00:00Z'});
  await focus(moved, 'interview_cancelled');
  assert.deepEqual([(await job(moved)).next_interview, await kinds(moved)], ['', ['Interview cancelled', 'Interview scheduled']]);
  await focus(moved, 'interview_moved', {when: '2027-01-16T10:00:00Z'});
  await focus(moved, 'interview_cancelled');
  assert.deepEqual(await kinds(moved), ['Interview cancelled', 'Interview cancelled', 'Interview scheduled', 'Interview scheduled']);
});

test('Dismiss by the application id a Focus row carries: outreach is dismissed and taken back; one that was applied to stays', async () => {
  const store = await withJob('Recruiter lead'), once = {opId: opId(), job: 'a1', what: 'dismiss'};
  assert.deepEqual([(await act(store, once)).ok, await stageOf(store)], [true, 'Dismissed']);
  assert.deepEqual([(await act(store, {opId: opId(), job: 'a1', what: 'undismiss', of: once.opId})).ok, await stageOf(store)], [true, 'Recruiter lead']);
  const sent = await withJob('Applied');
  assert.deepEqual([await act(sent, {opId: opId(), job: 'a1', what: 'dismiss'}), await stageOf(sent)], [{ok: false, error: 'sent'}, 'Applied']);
});

test('Not now and Not true are kept as the Mac keeps them, one answer row to a key; the daily target goes into the search settings and nowhere else', async () => {
  const store = await withJob('Applied'), press = (job, what) => act(store, {opId: opId(), job, what});
  const answers = async () => (await record(store, 'insights')).map(one => [one.category, one.fields.input_hash, one.fields.state, !!one.fields.hidden_until]);
  await press('tune', 'not_now');
  assert.deepEqual(await answers(), [['Suggestion', 'tune', 'Not now', true]]);
  await press('tune', 'not_true');
  assert.deepEqual(await answers(), [['Suggestion', 'tune', 'Not true', false]]);
  assert.deepEqual(await press('row:nothing', 'not_now'), {ok: false, error: 'gone'});
  assert.deepEqual(await press('7', 'daily_target'), {ok: false, error: 'gone'});   // no search settings yet
  await add(store, 'settings', 'search', {role_keywords: ['nurse'], preferences: {remote: 'yes'}});
  assert.equal((await press('7', 'daily_target')).ok, true);
  assert.deepEqual((await store.get('settings', 'search')).data, {role_keywords: ['nurse'], preferences: {remote: 'yes', daily_applications_target: 7}});
  for (const bad of ['0', '201', 'x']) assert.deepEqual(await press(bad, 'daily_target'), {ok: false, error: 'bad body'});
});

// Why (2 January 2027): every lead from a recruiter keeps the message beside it, so Dismiss on its Focus row was refused and the row came back without a word.
test('Dismiss on a Focus row ends a recruiter\'s lead that has a section, and a ready kit; a sent one stays', async () => {
  const store = await make();
  for (const [id, stage] of [['a1', 'Recruiter lead'], ['a2', 'Kit ready'], ['a3', 'Applied']]) {
    const url = `https://jobs.example/${id}`;
    await push(store, [{opId: opId(), table: 'applications', id, urlKey: urlKey(url), base: 0, set: {url, title: 'Engineer', stage}}], {writer: 'mac'});
    await add(store, 'sections', `s-${id}`, {app_id: id, section: 'message', text: 'Hello'});
  }
  const said = [];
  for (const job of ['a1', 'a2', 'a3']) said.push(await focus(store, 'dismiss', {job}));
  assert.deepEqual(said.map(one => one.error || 'ok'), ['ok', 'ok', 'sent']);
});
