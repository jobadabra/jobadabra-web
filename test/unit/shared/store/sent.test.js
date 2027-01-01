// The sent ledger (shared/store/sent.js): one claim per account and job, and no claim when it cannot be written.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {answerNotSent, claimJob, endJob} from '../../../../shared/store/sent.js';

function env() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../../../../db/record-migrations/0001_store_records.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../../../../db/record-migrations/0002_sent_key.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../../../../db/record-migrations/0003_sent_attempt.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../../../../db/record-migrations/0004_sent_call.sql', import.meta.url), 'utf8'));
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => ({meta: {changes: Number(db.prepare(text).run(...args).changes)}}), first: async () => db.prepare(text).get(...args) ?? null});
  return {db, SENT_KEY: 'k'.repeat(32), RECORDS: {prepare: text => statement(text)}};
}
const link = 'https://jobs.example/acme/engineer';

test('a job is claimed once, by number only, and each account has its own', async () => {
  const e = env();
  assert.deepEqual(await claimJob(e, 'acc_a', link), {ok: true});
  assert.deepEqual(await claimJob(e, 'acc_a', link), {ok: false, state: 'claimed'});
  assert.deepEqual(await claimJob(e, 'acc_b', link), {ok: true});
  const rows = e.db.prepare('SELECT * FROM sent_jobs').all();
  assert.ok(!JSON.stringify(rows).includes('acme'));
  assert.notEqual(rows[0].job, rows[1].job);
});

test('sent and unknown are never claimed again; nothing pressed frees the job', async () => {
  const e = env();
  for (const state of ['sent', 'unknown']) {
    await claimJob(e, 'acc_a', state);
    await endJob(e, 'acc_a', state, state);
    await endJob(e, 'acc_a', state, 'failed_before_send');   // a late word changes nothing
    assert.deepEqual(await claimJob(e, 'acc_a', state), {ok: false, state});
  }
  await claimJob(e, 'acc_a', link);
  await endJob(e, 'acc_a', link, 'failed_before_send');
  assert.deepEqual(await claimJob(e, 'acc_a', link), {ok: true});
});

test('no database, no key or a failing one: no claim', async () => {
  const no = {ok: false, error: 'unavailable'};
  const e = env();
  assert.deepEqual(await claimJob({...e, RECORDS: undefined}, 'acc_a', link), no);
  assert.deepEqual(await claimJob({...e, SENT_KEY: undefined}, 'acc_a', link), no);
  e.db.exec('DROP TABLE sent_jobs');
  assert.deepEqual(await claimJob(e, 'acc_a', link), no);
  await assert.rejects(() => endJob(e, 'acc_a', link, 'sent'));
});

test('another SENT_KEY than the ledger was made with claims and ends nothing: a job already sent would look new', async () => {
  const e = env();
  await claimJob(e, 'acc_a', link);
  await endJob(e, 'acc_a', link, 'sent');
  const changed = {...e, SENT_KEY: 'x'.repeat(32)};
  assert.deepEqual(await claimJob(changed, 'acc_a', link), {ok: false, error: 'unavailable'});
  await assert.rejects(() => endJob(changed, 'acc_a', link, 'sent'), /SENT_KEY/);
  assert.deepEqual(await claimJob(e, 'acc_a', link), {ok: false, state: 'sent'});
  assert.equal(e.db.prepare('SELECT COUNT(*) AS n FROM sent_jobs').get().n, 1);
});

test('"not sent" opens the job to the person\'s own Send only, also after a press that did not happen', async () => {
  const e = env(), person = () => claimJob(e, 'acc_a', link, new Date(), {by: 'person', attempt: 'two'});
  assert.deepEqual(await answerNotSent(e, 'acc_a', link, 'one'), {ok: false}, 'nothing was open');
  await claimJob(e, 'acc_a', link, new Date(), {attempt: 'one'});
  await endJob(e, 'acc_a', link, 'unknown', new Date(), 'one');
  assert.deepEqual(await person(), {ok: false, state: 'unknown'}, 'not before the answer');
  assert.deepEqual(await answerNotSent(e, 'acc_a', link, 'one'), {ok: true});
  assert.deepEqual(await claimJob(e, 'acc_a', link), {ok: false, state: 'not_sent'});
  assert.deepEqual(await person(), {ok: true});
  await endJob(e, 'acc_a', link, 'failed_before_send', new Date(), 'two');
  assert.deepEqual(await claimJob(e, 'acc_a', link), {ok: false, state: 'not_sent'}, 'still theirs');
  await person();
  assert.deepEqual(await answerNotSent(e, 'acc_a', link, 'one'), {ok: false}, 'the old answer again frees nothing of the newer claim');
  await endJob(e, 'acc_a', link, 'sent');
  assert.deepEqual(await person(), {ok: false, state: 'sent'});
  assert.deepEqual(await answerNotSent(e, 'acc_a', link, 'one'), {ok: false});
});

test('a claim that cannot be made says why in the log, without the job, the account or the key', async t => {
  const said = t.mock.method(console, 'error', () => {}), e = env();
  await claimJob(e, 'acc_a', link);
  e.db.exec('DROP TABLE sent_key');
  assert.deepEqual(await claimJob(e, 'acc_a', link), {ok: false, error: 'unavailable'});
  const line = said.mock.calls.at(-1).arguments.join(' ');
  assert.match(line, /^send not claimed: .*sent_key/);
  for (const secret of [e.SENT_KEY, 'acc_a', link]) assert.ok(!line.includes(secret));
});

test('an end changes only its own attempt\'s claim, and "sent" is written whatever is there', async () => {
  const e = env();
  await claimJob(e, 'acc_a', link, new Date(), {attempt: 'b'});
  assert.deepEqual(await claimJob(e, 'acc_a', link, new Date(), {attempt: 'b'}), {ok: true, again: true});
  for (const state of ['unknown', 'failed_before_send']) await endJob(e, 'acc_a', link, state, new Date(), 'a');   // a late word of an older attempt
  assert.deepEqual(await claimJob(e, 'acc_a', link), {ok: false, state: 'claimed'});
  await endJob(e, 'acc_a', link, 'sent', new Date(), 'a');
  await endJob(e, 'acc_a', link, 'failed_before_send', new Date(), 'b');
  assert.equal(await answerNotSent(e, 'acc_a', link, 'a').then(got => got.ok), false);
  assert.deepEqual(await claimJob(e, 'acc_a', link, new Date(), {by: 'person', attempt: 'c'}), {ok: false, state: 'sent'});
  await endJob(e, 'acc_a', 'never-claimed', 'sent');
  assert.deepEqual(await claimJob(e, 'acc_a', 'never-claimed'), {ok: false, state: 'sent'});
});
