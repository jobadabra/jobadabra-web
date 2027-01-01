// The sent ledger (shared/store/sent.js): one claim per account and job, and no claim when it cannot be written.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {answerNotSent, claimJob, endJob, pressedElsewhere} from '../../../../shared/store/sent.js';

function env() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../../../../db/record-migrations/0001_store_records.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../../../../db/record-migrations/0002_sent_key.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../../../../db/record-migrations/0003_sent_attempt.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../../../../db/record-migrations/0004_sent_call.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../../../../db/record-migrations/0005_sent_presses.sql', import.meta.url), 'utf8'));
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

const at = new Date('2027-01-01T10:00:00Z');

// Why (1 Jan 2027, #937 review): a proof written in two steps could lose to a claim made between them, and that claim's release then removed all trace of the Send.
test('a claim and its release around the writing of a confirmed Send do not lose the proof', async () => {
  for (const yes of [undefined, 1]) {
    const e = env(), records = e.RECORDS;
    e.db.exec("INSERT INTO store_consents (account, kind, version, install, agreed_at) VALUES ('acc-1', 'store', 1, 'i', 't')");
    let writes = 0;
    const racing = {...e, RECORDS: {...records, prepare: sql => {
      const made = records.prepare(sql);
      if (!/^(UPDATE|INSERT( OR IGNORE)? INTO) sent_jobs/.test(sql)) return made;
      return {...made, bind: (...values) => { const bound = made.bind(...values); return {...bound, run: async () => {
        if (!writes++) await claimJob(e, 'acc-1', link, at, {by: 'server', attempt: 'b', call: 'server/1'});
        const done = await bound.run();
        await endJob(e, 'acc-1', link, 'failed_before_send', at, 'b', 'server/1');
        return done;
      }}; }};
    }}};
    await endJob(racing, 'acc-1', link, 'sent', at, 'a', null, {yes});
    assert.deepEqual([writes, await claimJob(e, 'acc-1', link, at, {by: 'person', attempt: 'c'})], [1, {ok: false, state: 'sent'}], `yes ${yes}`);
  }
});

test('a proof makes a new row only with a standing yes, and closes a row that is there either way', async () => {
  const e = env(), rows = () => e.db.prepare('SELECT state, attempt FROM sent_jobs').all().map(row => [row.state, row.attempt]);
  await claimJob(e, 'acc-2', link, at, {by: 'server', attempt: 'x'});
  await claimJob(e, 'acc-2', 'https://jobs.example/acme/other', at, {by: 'server', attempt: 'y'});
  e.db.exec('DELETE FROM sent_jobs WHERE attempt = \'y\'');
  for (const job of [link, 'https://jobs.example/acme/other']) await endJob(e, 'acc-2', job, 'sent', at, 'z', null, {yes: 1});
  assert.deepEqual(rows(), [['sent', 'z']]);
});

// Why (#905 review, 1 Jan 2027): the holder let go between the refusal and the write, and the press left no trace.
test('a press heard elsewhere is kept whatever became of the claim it was refused for: held, released or never made', async () => {
  const at = new Date('2027-01-01T10:00:00Z');
  const rows = e => e.db.prepare('SELECT state, attempt FROM sent_jobs').all().map(row => `${row.state}:${row.attempt}`);
  for (const [prepare, want] of [
    [e => claimJob(e, 'acc_a', link, at, {attempt: 'a'}), ['unknown:b']],
    [async e => { await claimJob(e, 'acc_a', link, at, {attempt: 'a'}); await endJob(e, 'acc_a', link, 'failed_before_send', at, 'a'); }, ['unknown:b']],
    [() => {}, ['unknown:b']],
    [e => endJob(e, 'acc_a', link, 'sent', at, 'a'), ['sent:a']],
  ]) {
    const e = env();
    await prepare(e);
    await pressedElsewhere(e, 'acc_a', link, 'b', at);
    assert.deepEqual(rows(e), want);
    assert.equal((await claimJob(e, 'acc_a', link, at, {by: 'person', attempt: 'c'})).ok, false);
  }
});

// Why (1 Jan 2027, Codex on #938): a press listed between the release's two statements left no row, and a third request was permitted before that press was recorded.
test('a press listed while another attempt is being released keeps the job: nobody else is permitted', async () => {
  for (const by of [undefined, 'person']) {
    const e = env(), records = e.RECORDS;
    if (by) { await claimJob(e, 'acc_a', link, at, {attempt: 'x', call: 'i/0'}); await endJob(e, 'acc_a', link, 'unknown', at, 'x'); await answerNotSent(e, 'acc_a', link, 'x', at); }
    await claimJob(e, 'acc_a', link, at, {by, attempt: 'a', call: 'i/1'});
    let pressed = 0, third;
    const racing = {...e, RECORDS: {prepare: sql => {
      const made = records.prepare(sql);
      if (!/^(DELETE FROM sent_jobs|UPDATE sent_jobs SET state = 'not_sent')/.test(sql)) return made;
      return {bind: (...values) => ({run: async () => {
        // B's press is listed just before the release; its row is written only after C has asked.
        if (!pressed++) await records.prepare("INSERT OR IGNORE INTO sent_presses (account, job, attempt) SELECT account, job, 'b' FROM sent_jobs").bind().run();
        return made.bind(...values).run();
      }})};
    }}};
    await endJob(racing, 'acc_a', link, 'failed_before_send', at, 'a', 'i/1');
    third = await claimJob(e, 'acc_a', link, at, {by: 'person', attempt: 'c', call: 'i/3'});
    assert.equal(third.ok, false, `by ${by}`);
    await pressedElsewhere(e, 'acc_a', link, 'b', at);
    assert.deepEqual(e.db.prepare('SELECT state, attempt FROM sent_jobs').all().map(row => [row.state, row.attempt]), [['unknown', 'b']]);
  }
});

// Callers name the copy's words (VERSIONS.store); a yes to the words for everything covers them, else nothing would be claimed or recorded after that yes.
test('under a yes to the words for everything, a claim and a proof still make their rows', async () => {
  const e = env();
  e.db.exec("INSERT INTO store_consents (account, kind, version, install, agreed_at) VALUES ('acc-4', 'store', 4, 'i', 't')");
  assert.deepEqual(await claimJob(e, 'acc-4', link, at, {by: 'server', attempt: 'w', yes: 1}), {ok: true});
  await endJob(e, 'acc-4', 'https://jobs.example/acme/other', 'sent', at, 'z', null, {yes: 1});
  assert.deepEqual(e.db.prepare('SELECT attempt FROM sent_jobs ORDER BY attempt').all().map(row => row.attempt), ['w', 'z']);
});

test('with the copy\'s words switched off, a standing yes to the words for everything makes no new row', async () => {
  const e = env();
  e.db.exec("INSERT INTO store_consents (account, kind, version, install, agreed_at) VALUES ('acc-4', 'store', 4, 'i', 't')");
  assert.deepEqual(await claimJob(e, 'acc-4', link, at, {by: 'server', attempt: 'w', yes: 0}), {ok: false, error: 'unavailable'});
  await endJob(e, 'acc-4', link, 'sent', at, 'z', null, {yes: 0});
  assert.equal(e.db.prepare('SELECT COUNT(*) AS n FROM sent_jobs').get().n, 0);
});
