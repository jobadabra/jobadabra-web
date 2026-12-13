// Who counts as a user in Admin's people numbers (the view telemetry_users, ops/db/migrations/0168): not a computer that only ever ran an unreleased build (our own CI tests), nor one marked "Not a user".
// Run: tools/site-run.sh node --test test/unit/shared/telemetry-users.test.js
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {channels, funnel, problems, unreleased} from '../../../shared/telemetry.js';
import {UNRELEASED} from '../../../shared/not-users.js';
import {machinesCard} from '../../../admin/machines-card.js';

const NOW = new Date('2026-12-12T12:00:00Z');
function world() {
  const db = new DatabaseSync(':memory:'), dir = new URL('../../../db/migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => db.prepare(sql).run(...args), all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args) ?? null});
  const report = (install, version, kind = 'setup', data = {step: 'welcome'}) => db.prepare("INSERT INTO telemetry (day, at, kind, install, version, platform, fingerprint, summary, data) VALUES ('2026-12-10', '2026-12-10T10:00:00Z', ?, ?, ?, 'win32', ?, 's', ?)").run(kind, install, version, kind, JSON.stringify(data));
  return {db, report, prepare: sql => statement(sql)};
}

test('our own test computers are in no people number; a person who once ran such a build, and their problems, stay', async () => {
  const w = world();
  for (let i = 0; i < 4; i++) w.report(`ci-runner-${i}`, i ? '0.9.0' : '0.0.1');
  w.report('person-aaaa', '0.9.47'); w.report('person-bbbb', '0.5.0'); w.report('person-bbbb', '0.5.16');
  w.report('ci-runner-1', '0.9.0', 'crash', {});
  const seen = await problems(w, 30, NOW);
  assert.deepEqual([seen.unique, seen.everSeen], [2, 2]); assert.equal(seen.platforms[0].n, 2); assert.ok(!seen.installs.some(row => row.version === '0.9.0'));
  assert.equal((await funnel(w, 30, NOW)).started, 2);
  assert.equal((await channels(w, 30, NOW)).reduce((sum, row) => sum + row.machines, 0), 2);
  assert.equal(seen.rows.find(row => row.kind === 'crash')?.n, 1, 'a crash on a test computer is still a bug to see');
  const html = machinesCard({machines: seen.machines, out: [], canEdit: true});
  assert.match(html, /our test build/); assert.equal(html.match(/>Not a user<\/button>/g).length, 2, 'no button on a test computer');
});

test('a computer marked "Not a user" leaves the people numbers of the App page too', async () => {
  const w = world(); w.report('person-aaaa', '0.9.47'); w.report('person-bbbb', '0.9.47');
  w.db.prepare("INSERT INTO not_users (install, at) VALUES ('person-aaaa', 'x')").run();
  assert.equal((await problems(w, 30, NOW)).unique, 1); assert.equal((await funnel(w, 30, NOW)).started, 1);
});

test('the same versions are unreleased for the page and for the view', () => {
  const w = world(), versions = ['0.0.1', '0.9.0', '0.10.0', '1.0.0', '0.9.1', '0.9.10', '0.9.47', '0.4.0-alpha', '0.4.0-alpha.60', '0.9.100'];
  for (const version of versions) w.report(`install-${version}`, version);
  const counted = new Set(w.db.prepare('SELECT version FROM telemetry_users').all().map(row => row.version));
  for (const version of versions) assert.equal(counted.has(version), !unreleased(version), version);
  assert.deepEqual(versions.filter(unreleased), ['0.0.1', '0.9.0', '0.10.0', '1.0.0', '0.4.0-alpha']);
  const asked = new RegExp(UNRELEASED);
  for (const version of versions) assert.equal(asked.test(version), unreleased(version), `PostHog: ${version}`);
});
