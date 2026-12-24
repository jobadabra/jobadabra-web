// What the block under the reliability graph counts (shared/reliability-problems.js): one per job, "n of m", real users unless our own are asked for.
// Guard: data — without it our own computers could be counted as users, or unknown shown as 0.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {ownSwitch, problemsBlock} from '../../../admin/reliability-card.js';
import {jobsOf, problemRows, problemsData} from '../../../shared/reliability-problems.js';

const NOW = new Date('2026-12-23T12:00:00Z');
function env() {
  const db = new DatabaseSync(':memory:'), dir = new URL('../../../db/migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => db.prepare(sql).run(...args), all: async () => ({results: db.prepare(sql).all(...args)})});
  const add = (install, data, {version = '0.9.107', at = '2026-12-23T09:00:00Z'} = {}) => db.prepare("INSERT INTO telemetry (at, day, install, version, platform, kind, fingerprint, summary, data) VALUES (?, ?, ?, ?, 'darwin', 'application', 'application', 'Application counts', ?)")
    .run(at, at.slice(0, 10), install, version, JSON.stringify(data));
  return {db, add, STATS: {prepare: sql => statement(sql)}};
}
const row = (rows, key) => rows.find(one => one.key === key);

test('a job reported twice counts once, and what a report does not say is left out of "of m"', () => {
  const rows = problemRows(jobsOf([{install: 'a', at: '1', data: '{"job":"j1","step":false,"problems":[]}'}, {install: 'a', at: '2', data: '{"job":"j1","step":true,"problems":["refused"]}'},
    {install: 'a', at: '3', data: '{"job":"j2"}'}]));
  assert.deepEqual([row(rows, 'step').part, row(rows, 'step').whole], [0, 1]);
  assert.deepEqual([row(rows, 'refused').part, row(rows, 'refused').whole], [1, 1]);
});

test('our own computers are counted only with the switch on, an unreleased build never', async () => {
  const e = env();
  e.add('install-user-1', {job: 'j1', step: false, problems: []});
  e.add('install-mine-1', {job: 'j2', step: false, problems: []});
  e.add('install-mine-1', {job: 'j3', step: false, problems: []}, {version: '0.9.0'});
  e.db.prepare("INSERT INTO not_users (install, at) VALUES ('install-mine-1', '2026-12-01')").run();
  assert.equal(row((await problemsData(e, NOW)).rows, 'step').whole, 1);
  assert.equal(row((await problemsData(e, NOW, {own: true})).rows, 'step').whole, 2);
});

test('the block says n of m, says so when there is nothing, and the switch shows that it is on', () => {
  const block = problemsBlock({rows: problemRows([{step: false, problems: ['corrected']}, {step: true, problems: []}])});
  assert.match(block, /Finished without any help from the person: 1 of 2/);
  assert.match(block, /An answer the person corrected<\/td><td>1 of 2/);
  assert.match(problemsBlock({rows: problemRows([])}), /No report from a real user yet\./);
  assert.doesNotMatch(problemsBlock({rows: problemRows([{problems: ['refused']}])}), /0 of 0<\/h3>/);
  assert.match(ownSwitch(false, 30), /aria-checked="false" href="\?days=30&own=1#applications"><i><\/i>Show our own computers/);
  assert.match(ownSwitch(true, 30), /class="rl-own on".*aria-checked="true" href="\?days=30#applications"><i><\/i>Our own computers are counted/);
});
