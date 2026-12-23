// The counts an install sends per application form and about what it learned (the /privacy paragraph the owner approved, 23 Dec 2026).
// Guard: privacy — without it a report could store a word the person wrote, or a number nobody knows could be shown as 0.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {hashed} from '../../../api/pool.js';
import {collect} from '../../../api/telemetry.js';
import {learnedData} from '../../../shared/learned.js';
import {problems} from '../../../shared/telemetry.js';

function env() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0002_telemetry.sql', '0062_telemetry_country.sql', '0167_not_users.sql', '0168_telemetry_users.sql', '0169_telemetry_users_alpha.sql', '0026_fill_cards.sql', '0052_fill_cards_source.sql', '0068_fill_cards_install.sql', '0071_fill_cards_gaps.sql']) db.exec(readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => db.prepare(sql).run(...args),
    all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args)});
  return {db, STATS: {prepare: sql => statement(sql)}};
}
const send = (e, events, at) => collect(new Request('https://x/report/telemetry', {method: 'POST', body: JSON.stringify({events})}), e, new Date(at));
const form = (install, job, about, more = {}) => ({kind: 'application', install, version: '0.9.3', platform: 'darwin', job, about, ...more});
const NOW = new Date('2026-12-23T12:00:00Z');
const jobs = n => n.toString(16).padStart(16, 'a');

test('only the listed counts and fixed words are stored', async () => {
  const e = env();
  await send(e, [form('install-aaaa', jobs(1), {profile: 3, needed: 2, not_known: 1, question: 'Do you smoke?'}, {
    mode: 'background', step: true, filled: 9, corrected: 1, held: {our_mark: 1, 'my salary is 90000': 2}, from: {details: 4, ai: 2, cv: 9},
    problems: ['falseCheck', 'Acme Corp'], url: 'https://acme.example/jobs/1', employer: 'Acme', learned: {gained: 1, answer: 'yes'}, at: '2026-12-23T09:00:00Z'})], NOW);
  const data = JSON.parse(e.db.prepare('SELECT data FROM telemetry').get().data);
  assert.deepEqual(data, {kind: 'application', install: 'install-aaaa', version: '0.9.3', platform: 'darwin', at: '2026-12-23T09:00:00Z', job: jobs(1), mode: 'background', step: true,
    filled: 9, corrected: 1, problems: ['falseCheck'], held: {our_mark: 1}, from: {details: 4, ai: 2}, about: {profile: 3, needed: 2, not_known: 1}, learned: {gained: 1}});
});

test('a report without a random job number, or with nothing countable about the profile, is refused', async () => {
  const e = env();
  assert.equal((await send(e, [form('install-aaaa', 'https://acme.example/jobs/1', {profile: 1, needed: 0})], NOW)).status, 400);
  assert.equal((await send(e, [{kind: 'learning', install: 'install-aaaa', version: '0.9.3', held: {confirmed: 'many'}}], NOW)).status, 400);
});

test('a form filled twice counts once, strength needs 5 forms, unknown stays null', async () => {
  const e = env();
  for (let n = 1; n <= 4; n++) await send(e, [form('install-aaaa', jobs(n), {profile: 1, needed: 1})], `2026-12-0${n}T09:00:00Z`);
  await send(e, [form('install-aaaa', jobs(1), {profile: 2, needed: 0})], '2026-12-05T09:00:00Z');   // filled again: the latest counts, still the 1st application
  let data = await learnedData(e, NOW);
  assert.equal(data.installs[0].forms, 4);
  assert.equal(data.installs[0].strength, null);
  assert.deepEqual(data.installs[0].waste, {again: null, had: null, corrected: null});
  assert.equal(data.installs[0].held, null);
  assert.deepEqual(data.curve[0], {at: 1, part: 2, whole: 2, installs: 1});
  assert.deepEqual(data.curve[1], {at: 10, part: 0, whole: 0, installs: 0});
  await send(e, [form('install-aaaa', jobs(5), {profile: 4, needed: 0, again: 1}, {corrected: 2, learned: {gained: 2, matched: 3}}),
    {kind: 'learning', install: 'install-aaaa', version: '0.9.3', held: {confirmed: 7, fresh: 2, guess: 1, contradiction: 0}, open: 3}], '2026-12-22T09:00:00Z');
  data = await learnedData(e, NOW);
  const [one] = data.installs;
  assert.deepEqual([one.label, one.strength, one.active], ['Install 1', {part: 9, whole: 12, forms: 5}, '2026-12-22']);
  assert.deepEqual([one.held, one.open], [{confirmed: 7, fresh: 2, guess: 1, contradiction: 0}, 3]);
  assert.deepEqual([one.waste, one.growth.gained, one.growth.widened], [{again: 1, had: null, corrected: 2}, 2, null]);
  assert.deepEqual(one.periods.at(-1), {from: '2026-12-10', part: 4, whole: 4, held: 10});
  assert.deepEqual(one.trend, one.periods.filter(each => each.whole).map(({part, whole}) => ({part, whole})));
});

test('our own builds and computers marked "not a user" are left out, and no count is a problem', async () => {
  const e = env();
  await send(e, [form('install-mine', jobs(1), {profile: 1, needed: 0})], NOW);
  await send(e, [form('install-test', jobs(2), {profile: 1, needed: 0}, {version: '0.9.0'})], NOW);
  e.db.prepare("INSERT INTO not_users (install, at) VALUES ('install-mine', '2026-12-23')").run();
  assert.deepEqual((await learnedData(e, NOW)).installs, []);
  assert.deepEqual((await problems(e.STATS, 7, NOW)).rows, []);
});

test('the 1st/10th/30th line leaves out an install that had forms before the reports we hold, and says how many', async () => {
  const e = env();
  const about = {profile: 1, needed: 0};
  // New: a health report and then its first form, both of a version that sends counts.
  await send(e, [{kind: 'health', install: 'install-new1', version: '0.9.3'}], '2026-12-20T09:00:00Z');
  await send(e, [form('install-new1', jobs(1), about)], '2026-12-21T09:00:00Z');
  // Used an older version first.
  await send(e, [{kind: 'health', install: 'install-old1', version: '0.8.1'}], '2026-12-01T09:00:00Z');
  await send(e, [form('install-old1', jobs(2), about)], '2026-12-21T09:00:00Z');
  // Has a fill record from before its first count report.
  await send(e, [form('install-old2', jobs(3), about)], '2026-12-21T09:00:00Z');
  e.db.prepare("INSERT INTO fill_cards (id, day, board, install, source) VALUES ('card-0001', '2026-11-01', 'x', ?, 'user')").run(await hashed({}, 'install-old2'));
  // Its earliest report is at the edge of the days kept: older ones may be gone.
  await send(e, [form('install-old3', jobs(4), about)], '2026-09-28T09:00:00Z');
  const data = await learnedData(e, NOW);
  assert.deepEqual(data.curve[0], {at: 1, part: 1, whole: 1, installs: 1});
  assert.equal(data.curveLeftOut, 3);
  assert.equal(data.installs.length, 4);   // each still has its own row and strength
});
