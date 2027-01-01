// Focus from the account's records names an employer by its real name, and a list that cannot be read leaves the stored names.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {phoneFocus} from '../../../shared/store/phone-focus.js';
import {shownNames} from '../../../shared/store/shown-names.js';

const url = 'https://jobs.smartrecruiters.com/Acme/1';
const db = {prepare: () => ({bind: () => ({all: async () => ({results: [{ats: 'smartrecruiters', slug: 'Acme', body: JSON.stringify({company: 'Acme', name: 'Acme Labs'})}]})})})};
const store = {get: async () => null, rows: query => (/applications/.test(query) ? [{id: 'a1'}] : []), unseal: async () => ({url, company: 'Acme', title: 'Engineer', stage: 'Interview', next_interview: '2027-01-03T10:00:00Z'})};

test('a Focus row about the job names the employer', async () => {
  const {items} = await phoneFocus(store, {now: Date.parse('2027-01-02T10:00:00Z')}, db);
  assert.ok(items.length > 0);
  assert.deepEqual([...new Set(items.map(one => one.company))], ['Acme Labs']);
});

test('the stored names stay when the list cannot be read', async () => {
  const shown = await shownNames({prepare: () => { throw new Error('down'); }}, [{company: 'Acme', url}]);
  assert.equal(shown('Acme', url), 'Acme');
});

// A small D1 over SQLite: the real query runs.
function list(feeds) {
  const sql = new DatabaseSync(':memory:');
  sql.exec('CREATE TABLE index_feeds (ats TEXT, slug TEXT, body TEXT, PRIMARY KEY (ats, slug))');
  for (const [ats, slug, body] of feeds) sql.prepare('INSERT INTO index_feeds VALUES (?, ?, ?)').run(ats, slug, typeof body === 'string' ? body : JSON.stringify(body));
  return {prepare: query => ({bind: (...values) => ({all: async () => ({results: sql.prepare(query).all(...values)})})})};
}
const name = async (feeds, company, url) => (await shownNames(list(feeds), [{company, url}]))(company, url);

test('a name goes only to its own feed’s link', async () => {
  const feeds = [['greenhouse', 'a-b', {company: 'AB', name: 'AB Ltd'}], ['smartrecruiters', 'MyCo', {company: 'MyCo', name: 'My Company'}], ['greenhouse', 'bad', '{']];
  assert.equal(await name(feeds, 'MyCo', 'https://jobs.smartrecruiters.com/myco/1'), 'My Company');
  assert.equal(await name(feeds, 'AB', 'https://boards-api.greenhouse.io/v1/boards/a-b/jobs/1'), 'AB Ltd');
  assert.equal(await name(feeds, 'AB', 'https://ab.example/?gh_jid=2'), 'AB Ltd');
  assert.equal(await name(feeds, 'AB', 'https://other.example/boards.greenhouse.io/a-b/jobs/1'), 'AB');
});

test('two feeds under one code leave the stored name', async () => {
  const feeds = [['greenhouse', 'acme', {company: 'Ac Me', name: 'Acme One'}], ['greenhouse', 'ac-me', {company: 'Ac Me'}]];
  assert.equal(await name(feeds, 'Ac Me', 'https://jobs.example/?gh_jid=1'), 'Ac Me');
});

test('a read that failed is said, so its answer is not kept', async () => {
  const seen = {};
  await shownNames({prepare: () => { throw new Error('down'); }}, [{company: 'Acme', url}], {seen});
  assert.equal(seen.failed, true);
});

// The list, counting what it is asked.
function counted(feeds, down = () => false) {
  const real = list(feeds), asked = [];
  return {asked, prepare: query => { asked.push(query); if (down()) throw new Error('down'); return real.prepare(query); }};
}

test('two Focus reads ask the list once, and a name or none is held for an hour', async () => {
  const db = counted([['smartrecruiters', 'Acme', {company: 'Acme', name: 'Acme Labs'}]]), cache = {}, now = Date.parse('2027-01-02T10:00:00Z');
  for (const at of [now, now + 60_000]) await phoneFocus(store, {now: at}, db, cache);
  assert.equal(db.asked.length, 1);
  await phoneFocus(store, {now: now + 3_600_001}, db, cache);
  assert.equal(db.asked.length, 2);
  const other = counted([]), rows = [{company: 'Gone', url: 'https://jobs.smartrecruiters.com/gone/1'}];
  await shownNames(other, rows, {cache: {}});
  const held = {};
  await shownNames(other, rows, {cache: held});
  const before = other.asked.length;
  await shownNames(other, rows, {cache: held});
  assert.equal(other.asked.length, before);
});

test('a failed read is asked again, but not more than once a minute', async () => {
  let down = true;
  const db = counted([['smartrecruiters', 'Acme', {company: 'Acme', name: 'Acme Labs'}]], () => down), cache = {}, rows = [{company: 'Acme', url}];
  const ask = async now => { const seen = {}, shown = await shownNames(db, rows, {seen, cache, now}); return [shown('Acme', url), !!seen.failed]; };
  assert.deepEqual(await ask(0), ['Acme', true]);
  down = false;
  assert.deepEqual(await ask(30_000), ['Acme', true]);
  assert.equal(db.asked.length, 1);
  assert.deepEqual(await ask(61_000), ['Acme Labs', false]);
});
