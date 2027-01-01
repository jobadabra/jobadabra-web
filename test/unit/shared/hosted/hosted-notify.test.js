// Hosted Always on, the daily digest (shared/hosted-notify.js): one e-mail per run with new matches through the mail module, at most one every 4 h, off after a bounce or unsubscribe.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {tokenFor} from '../../../../shared/guard.js';
import {result, schedule, startRun} from '../../../../shared/hosted.js';
import {addrOf} from '../../../../shared/mail.js';
import {config, wipe} from '../../../../api/hosted-state.js';

const sql = file => readFileSync(new URL(`../../../../db/migrations/${file}`, import.meta.url), 'utf8');
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0015_ai_calls.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_hosted.sql', '0083_mail.sql']) db.exec(sql(file));
  db.exec('CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who))');
  db.exec('CREATE TABLE IF NOT EXISTS revoked (who TEXT PRIMARY KEY, reason TEXT, at TEXT)');
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => { const r = db.prepare(text).run(...args); return {meta: {changes: Number(r.changes)}}; },
    all: async () => ({results: db.prepare(text).all(...args).map(r => ({...r}))}), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  return {db, prepare: text => statement(text)};
}
const env = () => { const sent = []; return {sent, STATS: d1(), STATS_SALT: 'salt', HOSTED_ALWAYS_ON: 'on', MAIL: 'on', EMAIL: {send: async m => { sent.push(m); return {messageId: `m${sent.length}`}; }}}; };
const keyOf = async install => `JPF1.${install}.${await tokenFor(install, {STATS_SALT: 'salt'}, 'ai')}`;
const t0 = new Date('2026-10-16T10:00:00Z'), later = h => new Date(t0.getTime() + h * 3600000);
async function setup() {
  const e = env();
  await schedule(new Request('https://x/s', {method: 'PUT', headers: {'x-api-key': await keyOf('install-aaaa1')}, body: JSON.stringify({on: true, email: 'a@example.com'})}), e, t0);
  return e;
}
async function finish(e, matches, at, slotHours = 0) {
  const sched = e.STATS.db.prepare('SELECT * FROM hosted_schedules').get();
  const run = await startRun(e, {...sched, next_run_at: later(slotHours).toISOString()}, at);
  return (await result(new Request('https://x/r', {method: 'POST', headers: {authorization: `Bearer ${run.token}`}, body: JSON.stringify({matches})}), e, at)).json();
}
const matches = n => Array.from({length: n}, (_, i) => ({job: `j${i}-${Math.random()}`, title: `Job ${i}`, company: 'Acme', url: `https://a/${i}`, fit: 50 + i}));

test('a run with new matches sends one digest with the top five; an empty run sends nothing', async () => {
  const e = await setup();
  assert.equal((await finish(e, [], later(1))).mailed, false);
  assert.equal(e.sent.length, 0);
  assert.equal((await finish(e, matches(8), later(2), 1)).mailed, true);
  assert.equal(e.sent.length, 1);
  assert.equal(e.sent[0].to, 'a@example.com');
  assert.match(e.sent[0].subject, /^8 new job matches$/);
  assert.match(e.sent[0].text, /Job 7/);
  assert.doesNotMatch(e.sent[0].text, /Job 2\b/);   // top five by fit only
});

test('a second digest within 4 hours is not sent, one after 4 hours is', async () => {
  const e = await setup();
  await finish(e, matches(2), later(1), 0);
  assert.equal((await finish(e, matches(2), later(2), 1)).mailed, false);
  assert.equal((await finish(e, matches(2), later(5.5), 5)).mailed, true);
  assert.equal(e.sent.length, 2);
});

test('an unsubscribe or a bounce turns the schedule\'s email channel off; the run still stores its matches', async () => {
  const e = await setup();
  e.STATS.db.prepare("INSERT INTO mail_off (addr, list, reason, at) VALUES (?, 'all', 'bounce', ?)").run(await addrOf('a@example.com'), t0.toISOString());
  const done = await finish(e, matches(3), later(1));
  assert.deepEqual([done.ok, done.stored, done.mailed], [true, 3, false]);
  assert.equal(e.STATS.db.prepare('SELECT email_channel FROM hosted_schedules').get().email_channel, 0);
  assert.equal(e.sent.length, 0);
});

test('with the mail switch off the run still succeeds and nothing is sent', async () => {
  const e = await setup(); e.MAIL = 'off';
  const done = await finish(e, matches(2), later(1));
  assert.deepEqual([done.ok, done.mailed], [true, false]);
  assert.equal(e.sent.length, 0);
});

test('an unscored match shows no score chip and keeps no score; a scored one shows its number first (#4375)', async () => {
  // #4375 (the owner's screenshot): every job of the "new matches" mail showed a green 0: an unscored match was posted and stored as fit 0
  const e = await setup();
  const done = await finish(e, [{job: 'j-un', title: 'Unscored role', company: 'Acme', url: 'https://a/un', fit: null}, {job: 'j-sc', title: 'Scored role', company: 'Acme', url: 'https://a/sc', fit: 72}], later(1));
  assert.equal(done.mailed, true);
  const {html, text} = e.sent[0];
  assert.equal((html.match(/class="jp-fit"/g) || []).length, 1, 'one chip: the scored job\'s');
  assert.match(html, /class="jp-fit"[^>]*>72</);
  assert.ok(text.indexOf('Scored role') < text.indexOf('Unscored role'), 'the scored job first');
  assert.doesNotMatch(text.split('\n').find(line => line.includes('Unscored role')), /\b0\b/, 'no 0 beside the unscored job in the text twin');
  const stored = Object.fromEntries(e.STATS.db.prepare('SELECT job, payload FROM hosted_inbox').all().map(r => [r.job, JSON.parse(r.payload).fit]));
  assert.deepEqual(stored, {'j-un': null, 'j-sc': 72}, 'the Mac gets no score for it, never 0 (jobadabra src/hosted_run.py merge)');
});

// The real config route seals the app's search before the digest reads it back.
async function saveSearch(e, search) {
  const objects = new Map();
  e.HOSTED_KEK = 'fictional-test-kek';
  e.HOSTED_STATE = {
    put: async (key, value) => objects.set(key, new Uint8Array(value)),
    get: async key => objects.has(key) ? {arrayBuffer: async () => objects.get(key).buffer} : null,
  };
  const response = await config(new Request('https://x/api/hosted/config', {method: 'PUT', headers: {'x-api-key': await keyOf('install-aaaa1')}, body: JSON.stringify({search, profile: 'Private profile must never enter the digest'})}), e, t0);
  assert.equal(response.status, 200);
}

test('a digest names the roles and all saved location tiers from the encrypted app config', async () => {
  const e = await setup();
  await saveSearch(e, {target_roles: ['Pilot', 'Flight instructor'], locations: {top_tier: ['Geneva'], country_wide: ['Switzerland'], abroad: ['Europe']}});
  assert.equal((await finish(e, matches(2), later(1))).mailed, true);
  for (const body of [e.sent[0].text, e.sent[0].html]) {
    assert.match(body, /Searched for: Pilot, Flight instructor · Geneva, Switzerland, Europe/);
    assert.doesNotMatch(body, /Private profile/);
  }
});

test('a missing saved config sends the digest without a search line', async () => {
  const e = await setup();
  e.HOSTED_STATE = {get: async () => null};
  assert.equal((await finish(e, matches(2), later(1))).mailed, true);
  assert.doesNotMatch(e.sent[0].html + e.sent[0].text, /Searched for:/);
});

test('a long role list shows the first three and +N, with config text escaped in HTML', async () => {
  const e = await setup();
  await saveSearch(e, {target_roles: ['Pilot <captain>', 'Instructor', 'Engineer', 'Fourth role', 'Fifth role'], locations: {top_tier: ['Geneva & Lausanne']}});
  assert.equal((await finish(e, matches(1), later(1))).mailed, true);
  assert.match(e.sent[0].text, /Searched for: Pilot <captain>, Instructor, Engineer \+2 · Geneva & Lausanne/);
  assert.match(e.sent[0].html, /Pilot &lt;captain&gt;, Instructor, Engineer \+2 · Geneva &amp; Lausanne/);
  assert.doesNotMatch(e.sent[0].html + e.sent[0].text, /Fourth role|Fifth role/);
});

test('an unreadable config names the digest failure; results are still stored', async t => {
  const errors = [];
  t.mock.method(console, 'error', message => errors.push(message));
  const e = await setup();
  e.HOSTED_STATE = {get: async () => { throw new Error('R2 unavailable'); }};
  const done = await finish(e, matches(1), later(1));
  assert.deepEqual([done.ok, done.stored, done.mailed], [true, 1, false]);
  assert.equal(e.sent.length, 0);
  assert.deepEqual(errors, ['hosted digest: the waiting jobs were not read: R2 unavailable', 'hosted digest: R2 unavailable']);
});

test('the hosted fixture saved search names its legacy keyword roles in the digest', async () => {
  const e = await setup();
  const search = JSON.parse(readFileSync(new URL('../../../../jobs/hosted-e2e/fixtures/search.json', import.meta.url), 'utf8'));
  await saveSearch(e, search);
  assert.equal((await finish(e, matches(1), later(1))).mailed, true);
  for (const body of [e.sent[0].html, e.sent[0].text]) assert.match(body, /Searched for: site reliability, sre, platform engineer \+1 · zurich, zürich, switzerland/);
});

test('a saved persona search names its plain board queries first', async () => {
  const e = await setup();
  const search = JSON.parse(readFileSync(new URL('../../../../media/personas/nurse-lyon/config/search.json', import.meta.url), 'utf8'));
  await saveSearch(e, search);
  assert.equal((await finish(e, matches(1), later(1))).mailed, true);
  for (const body of [e.sent[0].html, e.sent[0].text]) assert.match(body, /Searched for: registered nurse, infirmier, ICU nurse \+3 · lyon, villeurbanne, rhône/);
});

test('stored target role objects supply their titles instead of stale derived queries', async () => {
  const e = await setup();
  await saveSearch(e, {target_roles: [{title: 'Pilot', also: ['captain']}, {title: 'Instructor', also: []}, {title: 'Aviation engineer', also: []}, {title: 'First officer', also: []}], jobs_board_search_queries: ['Old search'], locations: {top_tier: ['Geneva']}});
  assert.equal((await finish(e, matches(1), later(1))).mailed, true);
  for (const body of [e.sent[0].html, e.sent[0].text]) {
    assert.match(body, /Searched for: Pilot, Instructor, Aviation engineer \+1 · Geneva/);
    assert.doesNotMatch(body, /Old search/);
  }
});

test('jobs scored below the app\'s digest bar (50) are not mailed as matches; the inbox still stores them', async () => {
  const e = await setup();
  // A fit sent as a numeric string is the same score the mail would show (Gitar on #667): "20" is below the bar too.
  const low = [0, 15, '20', 49].map((fit, i) => ({job: `low${i}`, title: `Low ${i}`, company: 'Acme', url: `https://a/l${i}`, fit}));
  const done = await finish(e, low, later(1));
  assert.deepEqual([done.ok, done.stored, done.mailed], [true, 4, false]);
  assert.equal(e.sent.length, 0);
  const mixed = [...low.map(m => ({...m, job: `${m.job}b`})), {job: 'good', title: 'Good one', company: 'Acme', url: 'https://a/g', fit: 72}];
  assert.equal((await finish(e, mixed, later(6), 5)).mailed, true);
  assert.match(e.sent[0].subject, /^1 new job match$/);
  assert.match(e.sent[0].text, /Good one/);
  assert.doesNotMatch(e.sent[0].text, /Low \d/);
});

// Why (1 Jan 2027): a search whose state was not saved finds the same jobs on every run.
test('a job mailed once is left out of the next digest when a later search finds it again', async () => {
  const e = await setup();
  const job = (id, title) => ({job: `https://a/${id}`, title, url: `https://a/${id}`, fit: 90});
  await finish(e, [job(1, 'Night Nurse')], later(1), 0);
  assert.equal((await finish(e, [job(1, 'Night Nurse'), job(2, 'Ward Nurse')], later(5.5), 5)).mailed, true);
  assert.equal(e.sent.length, 2);
  assert.match(e.sent[1].text, /Ward Nurse/);
  assert.doesNotMatch(e.sent[1].text, /Night Nurse/);
});

test('a new count that cannot be corrected is logged, and the new job is still mailed', async t => {
  const e = await setup();
  const job = id => ({job: `https://a/${id}`, title: `Nurse ${id}`, url: `https://a/${id}`, fit: 90});
  await finish(e, [job(1)], later(1), 0);
  const prepare = e.STATS.prepare.bind(e.STATS), logged = t.mock.method(console, 'error', () => {});
  e.STATS.prepare = sql => (sql === 'UPDATE hosted_runs SET new_count = ? WHERE id = ?' ? {bind: () => ({run: () => Promise.reject(new Error('D1 is away'))})} : prepare(sql));
  const done = await finish(e, [job(1), job(2)], later(5.5), 5);   // job 1 is in the inbox, so the count is corrected
  assert.deepEqual([done.ok, done.mailed, e.sent.length], [true, true, 2]);
  assert.match(logged.mock.calls[0].arguments[0], /new count was not corrected: D1 is away/);
});

const bucket = () => {
  const held = new Map();
  return {held, put: async (key, value) => { held.set(key, value); }, get: async key => held.has(key) ? {arrayBuffer: async () => held.get(key).buffer ?? held.get(key)} : null,
    head: async key => held.has(key) ? {} : null, delete: async key => { held.delete(key); }, list: async () => ({objects: []})};
};
async function withRefusals(times) {
  const e = await setup();
  e.HOSTED_STATE = bucket();
  e.HOSTED_KEK = 'test-key';
  const send = e.EMAIL.send;
  e.EMAIL.send = async message => { if (times > 0) { times -= 1; throw new Error('the mail service did not answer'); } return send(message); };
  return e;
}

test('jobs whose e-mail the mail service refused are in the next digest, once', async () => {
  const e = await withRefusals(1), found = matches(2);
  assert.equal((await finish(e, found, later(1), 0)).mailed, false);
  assert.equal(e.sent.length, 0);
  assert.equal((await finish(e, [], later(2), 1)).mailed, true);
  assert.equal(e.sent.length, 1);
  assert.match(e.sent[0].subject, /^2 new job matches$/);
  assert.equal((await finish(e, [], later(8), 2)).mailed, false);
  assert.equal(e.sent.length, 1);
});

test('a job found again while it waits is in the mail once, beside the new ones', async () => {
  const e = await withRefusals(1), found = matches(2);
  await finish(e, found, later(1), 0);
  await finish(e, [...found, ...matches(1)], later(2), 1);
  assert.match(e.sent[0].subject, /^3 new job matches$/);
});

test('jobs older than three days are not mailed late', async () => {
  const e = await withRefusals(1);
  await finish(e, matches(2), later(1), 0);
  assert.equal((await finish(e, [], later(80), 1)).mailed, false);
  assert.equal(e.sent.length, 0);
});

test('Delete everything removes the waiting jobs', async () => {
  const e = await withRefusals(1);
  await finish(e, matches(2), later(1), 0);
  const {id} = e.STATS.db.prepare('SELECT id FROM pro_accounts').get();
  assert.ok([...e.HOSTED_STATE.held.keys()].some(key => key.endsWith('/mail-retry.json')));
  await wipe(e, id, later(2));
  assert.ok(![...e.HOSTED_STATE.held.keys()].some(key => key.endsWith('/mail-retry.json')));
});

test('jobs our own daily cap held back are in the next digest', async () => {
  const e = await setup();
  e.HOSTED_STATE = bucket();
  e.HOSTED_KEK = 'test-key';
  const addr = await addrOf('a@example.com');
  const full = e.STATS.db.prepare("INSERT INTO mail_log (at, addr, list, template, status) VALUES (?, ?, 'service', 'other', 'sent')");
  for (let n = 0; n < 50; n++) full.run(later(1).toISOString(), addr);
  assert.equal((await finish(e, matches(2), later(1), 0)).mailed, false);
  assert.equal((await finish(e, [], later(30), 1)).mailed, true);
  assert.match(e.sent[0].subject, /^2 new job matches$/);
});

test('an unreadable waiting object is not written over', async () => {
  const e = await withRefusals(2);
  await finish(e, matches(2), later(1), 0);
  const [[key, sealed]] = [...e.HOSTED_STATE.held];
  const get = e.HOSTED_STATE.get;
  e.HOSTED_STATE.get = async () => { throw new Error('R2 unavailable'); };
  await finish(e, matches(1), later(2), 1);
  e.HOSTED_STATE.get = get;
  assert.equal(e.HOSTED_STATE.held.get(key), sealed);
});

test('Delete everything during a send that then fails leaves nothing behind', async () => {
  const e = await setup();
  e.HOSTED_STATE = bucket();
  e.HOSTED_KEK = 'test-key';
  const {id} = e.STATS.db.prepare('SELECT id FROM pro_accounts').get();
  e.EMAIL.send = async () => { await wipe(e, id, later(1)); throw new Error('no answer'); };
  await finish(e, matches(2), later(1), 0);
  assert.ok(![...e.HOSTED_STATE.held.keys()].some(key => key.endsWith('/mail-retry.json')));
});
