// Always on while the app stays closed (shared/hosted-away.js, admin/mail-lifecycle.js away, shared/hosted.js result): the question two days before the pause, the mail at the pause, the one press that starts the days
// again, and the jobs that are kept meanwhile. Guard: privacy — a search nobody confirms stops, a scanner that opens the link starts nothing, and a search that was switched off stays off.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {run} from '../../../../admin/mail-lifecycle.js';
import {asksFirst, keepLink, keepSearching} from '../../../../shared/hosted-away.js';
import {INBOX_KEEP, inbox, result, startRun} from '../../../../shared/hosted.js';
import {write} from '../../../../shared/hosted-storage.js';
import {createAccount, link} from '../../../../shared/pro.js';
import {tokenFor} from '../../../../shared/guard.js';

const sql = file => readFileSync(new URL(`../../../../db/migrations/${file}`, import.meta.url), 'utf8');
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0015_ai_calls.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_mail.sql', '0083_hosted.sql', '0135_mail_on.sql']) db.exec(sql(file));
  db.exec('CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who))');
  db.exec('CREATE TABLE revoked (who TEXT PRIMARY KEY, reason TEXT, created_at TEXT)');
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => { const r = db.prepare(text).run(...args); return {meta: {changes: Number(r.changes)}}; },
    all: async () => ({results: db.prepare(text).all(...args).map(r => ({...r}))}), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  return {db, prepare: text => statement(text)};
}
const kv = () => { const m = new Map(); return {get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }}; };
const bucket = () => { const m = new Map(); return {get: async k => (m.has(k) ? {arrayBuffer: async () => m.get(k)} : null), put: async (k, v) => { m.set(k, v.buffer ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : v); }}; };
const DAY = 86400000, start = new Date('2026-12-21T10:00:00Z'), after = days => new Date(start.getTime() + days * DAY);
const setup = () => { const sent = []; return {sent, e: {MAIL: 'on', HOSTED_ALWAYS_ON: 'on', HOSTED_KEK: 'a'.repeat(64), HOSTED_STATE: bucket(), STATS: d1(), WAITLIST: kv(), STATS_SALT: 'salt', EMAIL: {send: async m => { sent.push(m); return {messageId: `m${sent.length}`}; }}}}; };
async function person(e, name, {plan = 'trial', state = 'on', reason = null, freq = 24} = {}) {
  const id = await createAccount(e, `${name}@example.com`, start, {plan});
  await link(e, id, `install-${name}`, start);
  e.STATS.db.prepare('INSERT INTO hosted_schedules (account, install, freq_hours, next_run_at, state, pause_reason, last_seen_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, `install-${name}`, freq, after(20).toISOString(), state, reason, start.toISOString(), start.toISOString());
  return id;
}
const row = (e, id) => ({...e.STATS.db.prepare('SELECT state, pause_reason, last_seen_at FROM hosted_schedules WHERE account = ?').get(id)});
const press = async (e, id, method = 'POST', at = after(12)) => keepSearching(new Request((await keepLink(e, id)).replace('https://www.jobadabra.top', 'https://x'), {method}), e, 14, at);

test('two days before the pause each plan is asked once, with its search, the day of the pause and a button', async () => {
  const {e, sent} = setup();
  const anna = await person(e, 'anna');
  await person(e, 'paul', {plan: 'pro'});
  await person(e, 'only-asked', {freq: 0});
  await person(e, 'switched-off', {state: 'off'});
  await write(e, anna, 'config.json', new TextEncoder().encode(JSON.stringify({search: {target_roles: ['DevOps Engineer'], locations: {top_tier: ['Geneva']}}})));
  assert.equal((await run(e, after(11), {days: 14})).asked, 0, 'not three days before');
  assert.equal((await run(e, after(12), {days: 14})).asked, 2);
  assert.equal((await run(e, after(13), {days: 14})).asked, 0, 'once');
  assert.deepEqual(sent.map(m => m.to).sort(), ['anna@example.com', 'paul@example.com']);
  const [hers, his] = ['anna@example.com', 'paul@example.com'].map(to => sent.find(m => m.to === to));
  assert.equal(hers.subject, 'Your job search pauses on 4 January');
  for (const words of ["You haven't opened Jobadabra for 12 days.", 'We are still searching for: DevOps Engineer, Geneva. Is this still right?', 'Press the button and we search for 14 more days. If you do nothing, the search pauses on 4 January.', await keepLink(e, anna)]) assert.ok(hers.text.includes(words), `${words}\n${hers.text}`);
  assert.doesNotMatch(his.text, /still searching for/, 'a search we cannot name is not asked about');
});

test('a pause within a week is not asked about first', async () => {
  const {e} = setup();
  await person(e, 'anna');
  assert.equal(asksFirst(3), false);
  assert.equal((await run(e, after(2), {days: 3})).asked, 0);
});

test('at the pause every plan hears it once, with a button; the next absence is told again', async () => {
  const {e, sent} = setup();
  const paul = await person(e, 'paul', {plan: 'pro', state: 'paused', reason: 'inactive'});
  assert.equal((await run(e, after(14), {days: 14})).paused, 1);
  assert.equal((await run(e, after(15), {days: 14})).paused, 0);
  assert.equal(sent[0].subject, 'Your job search is paused');
  assert.ok(sent[0].text.includes(await keepLink(e, paul)));
  await press(e, paul, 'POST', after(16));
  e.STATS.db.prepare("UPDATE hosted_schedules SET state = 'paused', pause_reason = 'inactive' WHERE account = ?").run(paul);
  assert.equal((await run(e, after(31), {days: 14})).paused, 1);
});

test('a search that paused long ago is not mailed now, and those already told do not keep a new pause from being said', async () => {
  const {e, sent} = setup();
  await person(e, 'long-ago', {state: 'paused', reason: 'inactive'});
  assert.equal((await run(e, after(22), {days: 14})).paused, 0, 'eight days after the pause');
  const many = e.STATS.db.prepare("INSERT INTO hosted_schedules (account, install, freq_hours, next_run_at, state, pause_reason, last_seen_at, created_at) VALUES (?, 'i', 24, 'x', 'paused', 'inactive', ?, 'x')");
  const told = e.STATS.db.prepare('INSERT INTO pro_accounts (id, email_hash, email, plan, status, created_at) VALUES (?1, ?1, ?2, ?3, ?4, ?5)');
  for (let i = 0; i < 500; i++) { told.run(`old-${i}`, `old-${i}@example.com`, 'pro', 'active', 'x'); many.run(`old-${i}`, after(5).toISOString()); }
  told.run('new', 'new@example.com', 'pro', 'active', 'x'); many.run('new', after(6).toISOString());
  await run(e, after(20), {days: 14});
  assert.ok(sent.some(mail => mail.to === 'new@example.com'), 'the newest pause is said first');
});

test('the button starts the days again and wakes a pause made by absence; opening the link changes nothing', async () => {
  const {e} = setup();
  const anna = await person(e, 'anna', {state: 'paused', reason: 'inactive'}), before = row(e, anna);
  const seen = await press(e, anna, 'GET');
  assert.match(await seen.text(), /Keep searching\?/);
  assert.deepEqual(row(e, anna), before);
  assert.match(await (await press(e, anna)).text(), /goes on for 14 more days/);
  assert.deepEqual(row(e, anna), {state: 'on', pause_reason: null, last_seen_at: after(12).toISOString()});
});

test('the button never turns on a search that was switched off, stopped by its cost or whose trial ended; a wrong or borrowed link does nothing', async () => {
  const {e} = setup();
  for (const [name, state, reason] of [['off', 'off', null], ['cost', 'paused', 'guard'], ['ended', 'paused', 'trial-over']]) {
    const id = await person(e, name, {state, reason});
    assert.match(await (await press(e, id)).text(), /Your job search is off/, name);
    assert.deepEqual([row(e, id).state, row(e, id).pause_reason], [state, reason], name);
  }
  const anna = await person(e, 'anna', {state: 'paused', reason: 'inactive'}), other = await tokenFor('someone-else', e, 'keep-searching');
  for (const query of [`a=${anna}&t=${other}`, `a=${anna}`, '']) assert.equal((await keepSearching(new Request(`https://x/keep-searching?${query}`, {method: 'POST'}), e, 14, after(12))).status, 400, query);
  assert.equal(row(e, anna).state, 'paused');
});

test('the jobs found meanwhile: the best stay when the list is full, new ones before those the app has, and the app gets them page by page', async () => {
  const {e} = setup();
  const id = await person(e, 'anna'), add = e.STATS.db.prepare('INSERT INTO hosted_inbox (account, run, job, payload, at) VALUES (?, ?, ?, ?, ?)');
  const job = (name, fit, at) => add.run(id, 'r0', name, JSON.stringify({title: name, fit}), at.toISOString());
  job('had-already', 99, after(-1));
  job('early-best', 95, after(1));
  job('early-weak', 5, after(1));
  job('early-unscored', null, after(1));
  for (let n = 0; n < INBOX_KEEP - 3; n++) job(`middle-${n}`, 40, after(2));
  const started = await startRun(e, {account: id, install: 'install-anna', next_run_at: after(3).toISOString()}, after(3));
  const post = matches => result(new Request('https://x/api/hosted/result', {method: 'POST', headers: {authorization: `Bearer ${started.token}`}, body: JSON.stringify({status: 'ok', matches})}), e, after(3));
  assert.equal((await post([{job: 'new-good', title: 'New', fit: 80}])).status, 200);
  const kept = e.STATS.db.prepare('SELECT job FROM hosted_inbox WHERE account = ?').all(id).map(each => each.job);
  assert.equal(kept.length, INBOX_KEEP);
  assert.deepEqual(['had-already', 'early-best', 'early-weak', 'early-unscored', 'new-good'].map(name => kept.includes(name)), [false, true, false, true, true]);
  const key = `JPF1.install-anna.${await tokenFor('install-anna', {STATS_SALT: 'salt'}, 'ai')}`, got = [];
  for (let last = 0, page; (page = (await (await inbox(new Request(`https://x/api/hosted/inbox?after=${last}`, {headers: {'x-api-key': key}}), e, after(14))).json()).matches).length; last = page.at(-1).id) got.push(...page);
  assert.equal(got.length, INBOX_KEEP, 'every kept job reaches the app');
});
