// Guard: data, safety — without it closing the first real test (tools/ready-test.mjs) could delete a real person's rows, open could give a stranger's install Pro, or the workflow could print the install id.
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {ACCOUNT, busySql, closeSql, hashFrom, installFrom, linkSql, openSql, ownerSql, statusSql, usdFrom} from '../../tools/ready-test.mjs';
import {proLane} from '../../shared/pro-ai.js';

const ME = '11111111-2222-4333-8444-555555555555', OTHER = '99999999-2222-4333-8444-555555555555', AT = '2026-12-13T20:00:00Z';
const root = new URL('../../', import.meta.url);
function site() {
  const db = new DatabaseSync(':memory:');
  for (const name of ['0079_pro.sql', '0082_pro_trial.sql', '0083_hosted.sql', '0089_ready.sql', '0198_ready_gaps.sql', '0143_ready_task.sql', '0144_ready_read_day.sql', '0145_ready_read_lanes.sql', '0146_ready_auto.sql', '0171_ready_scheduled.sql', '0182_ready_held.sql', '0186_ready_locks.sql', '0187_ready_phone.sql', '0193_ready_employer.sql', '0107_promo_codes.sql', '0112_promo_credit.sql']) db.exec(readFileSync(new URL(`db/migrations/${name}`, root), 'utf8'));
  return db;
}
const rows = (db, install) => ['ready_batches', 'ready_attempts', 'ready_consents', 'ready_read_days', 'pro_devices'].map(table => db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE install = ?`).get(install).n);
const used = (db, install, batch) => {
  db.prepare("INSERT INTO ready_batches (id, install, night, created_at, task, run, state, deleted_at) VALUES (?, ?, '2026-12-14', ?, 'auto', '2026-12-14T08:00', 'finished', ?)").run(batch, install, AT, AT);
  db.prepare("INSERT INTO ready_jobs (batch, job, host) VALUES (?, 'j1', 'x')").run(batch);
  db.prepare("INSERT INTO ready_attempts (install, session, job, attempt, batch, at) VALUES (?, 's', 'j1', ?, ?, ?)").run(install, batch, batch, AT);
  db.prepare('INSERT INTO ready_consents (install, version, agreed_at) VALUES (?, 1, ?)').run(install, AT);
  db.prepare("INSERT INTO ready_read_days (install, day) VALUES (?, '2026-12-14')").run(install);
};

test('open makes one made-up Pro person, twice is once; close removes all of them and nobody else', () => {
  const db = site();
  db.exec(`INSERT INTO pro_accounts (id, email_hash, email, created_at) VALUES ('acc_real', 'h', 'real@example.invalid', 'x'); INSERT INTO pro_devices VALUES ('${OTHER}', 'acc_real', 'x', 'x')`);
  assert.equal(db.prepare(ownerSql(ME)).get().n, 0);
  db.exec(openSql(ME, AT)); db.exec(openSql(ME, AT));
  assert.equal(db.prepare(ownerSql(ME)).get().n, 0, 'its own account does not count as someone else');
  assert.equal(db.prepare(ownerSql(OTHER)).get().n, 1, 'a real install is refused');
  db.exec(`INSERT INTO install_credit VALUES ('${OTHER}', 5, 5, 'x')`);
  used(db, ME, 'b1'); used(db, OTHER, 'b2');
  for (const ask of statusSql(ME).split(';').filter(text => text.trim())) assert.ok(!JSON.stringify(db.prepare(ask).all()).includes(ME), 'the status never holds the install id');
  assert.equal(db.prepare(busySql(ME)).get().n, 0);
  db.exec("UPDATE ready_batches SET state = 'running' WHERE id = 'b1'");
  assert.equal(db.prepare(busySql(ME)).get().n, 1, 'a run in the air is not closed over');
  db.exec(closeSql(ME));
  assert.deepEqual(rows(db, ME), [0, 0, 0, 0, 0]);
  assert.deepEqual(rows(db, OTHER), [1, 1, 1, 1, 1]);
  assert.deepEqual(db.prepare('SELECT install FROM install_credit').all().map(row => row.install), [OTHER]);
  assert.deepEqual(db.prepare('SELECT id FROM pro_accounts').all().map(row => row.id), ['acc_real']);
  assert.deepEqual(db.prepare('SELECT batch FROM ready_jobs').all().map(row => row.batch), ['b2']);
  assert.equal(ACCOUNT, 'acc_ready_test');
});

test('the opened install counts as Pro whether paying is on or off, and a credit code of someone else is refused', async () => {
  const db = site(), bound = (sql, args) => ({first: async () => db.prepare(sql).get(...args) || null, run: async () => db.prepare(sql).run(...args)});
  const STATS = {prepare: sql => ({...bound(sql, []), bind: (...args) => bound(sql, args)})};
  db.exec(openSql(ME, AT));
  for (const PRO_PLAN of ['promo', 'live']) assert.ok(await proLane({STATS, PRO_PLAN}, ME), PRO_PLAN);
  assert.equal(await proLane({STATS, PRO_PLAN: 'promo'}, OTHER), null);
  db.exec(`INSERT INTO install_credit VALUES ('${OTHER}', 5, 5, 'x')`);
  assert.equal(db.prepare(ownerSql(OTHER)).get().n, 1);
});

test('one exact install id and at most $4, or nothing runs; the refusal never repeats the value', () => {
  assert.equal(installFrom(ME), ME);
  for (const bad of [undefined, '', "x' OR 1=1", `${ME},${OTHER}`]) assert.throws(() => installFrom(bad), error => !bad || !error.message.includes(bad));
  assert.equal(usdFrom('3.2'), 3.2);
  for (const bad of ['', '0', '-1', '4.01', 'all', undefined]) assert.throws(() => usdFrom(bad));
});

test('the workflow is by hand only, and gives the install id as a masked secret', () => {
  const joined = new URL('.private/.github/workflows/ready-test.yml', root);   // CI lays this repo at .private
  const flow = readFileSync(existsSync(joined) ? joined : new URL('.github/workflows/ready-test.yml', root), 'utf8').replace(/^\s*#.*$/gm, '');
  assert.ok(/workflow_dispatch:/.test(flow) && !/^\s{2}(push|schedule|pull_request|workflow_call|workflow_run):/m.test(flow));
  assert.match(flow, /READY_TEST_INSTALL: \$\{\{ secrets\.READY_TEST_INSTALL \}\}/);
  assert.doesNotMatch(flow.slice(flow.lastIndexOf('run:')), /\$\{\{/, 'no input is pasted into the command');
});

test('a phone link opens only the test install\'s own newest held form, and only its fingerprint is ever given', () => {
  const db = site(), hash = 'a'.repeat(64), next = 'b'.repeat(64);
  used(db, ME, 'b1'); used(db, OTHER, 'b2');
  const make = link => db.prepare(linkSql(ME, link, AT)).all().length, all = () => db.prepare('SELECT batch, install, link, phone FROM ready_phone').all().map(row => ({...row}));
  assert.equal(make(hash), 0, 'nothing is held');
  db.exec("UPDATE ready_batches SET held = 1, deleted_at = NULL; UPDATE ready_jobs SET state = 'prepared'");
  assert.equal(make(hash), 1);
  db.exec("UPDATE ready_phone SET phone = 'x'");
  assert.equal(make(next), 1);
  assert.deepEqual(all(), [{batch: 'b1', install: ME, link: next, phone: null}], 'a new link ends the old one; never another install');
  db.exec(closeSql(ME));
  assert.deepEqual(all(), []);
  for (const bad of [undefined, '', 'k'.repeat(43), `${hash}'`]) assert.throws(() => hashFrom(bad), error => !bad || !error.message.includes(bad));
});
