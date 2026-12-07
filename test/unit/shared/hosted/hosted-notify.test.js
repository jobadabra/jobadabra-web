// Hosted Always on, the daily digest (shared/hosted-notify.js): one e-mail per run with new matches through the mail module, at most one every 4 h, off after a bounce or unsubscribe.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {tokenFor} from '../../../../shared/guard.js';
import {result, schedule, startRun} from '../../../../shared/hosted.js';
import {addrOf} from '../../../../shared/mail.js';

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
