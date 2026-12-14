// Boards people add themselves (api/board-asks.js, shared/added-boards.js): the site's name only, 5 asks a day, "Now supported" told once, shared with everyone at 3 installs or the owner's word.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {boardAsks} from '../../../api/board-asks.js';
import {agreedSites} from '../../../api/employers.js';
import {boardsOf} from '../../../api/hosted-state.js';
import {contribute} from '../../../api/pool.js';
import {gatherAdded, hostOf, pruneAsks, rule} from '../../../shared/added-boards.js';
import {tokenFor} from '../../../shared/guard.js';

const sql = file => readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8');
function setup() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0001_stats.sql', '0002_telemetry.sql', '0003_contributions.sql', '0037_pool_sitefacts.sql', '0038_sitefacts_layout.sql', '0094_sitefacts_board_yield.sql', '0109_source_ranking.sql', '0178_added_boards.sql']) {
    try { db.exec(sql(file)); } catch (error) { if (!/duplicate column|already exists/.test(String(error))) throw error; }
  }
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => db.prepare(text).run(...args),
    all: async () => ({results: db.prepare(text).all(...args).map(row => ({...row}))}), first: async () => db.prepare(text).get(...args) || null});
  return {STATS_SALT: 'salt', STATS: {db, prepare: text => statement(text)}};
}
const now = new Date('2026-12-15T10:00:00Z');
const call = async (env, install, body, at = now) => boardAsks(new Request('https://x/api/board-asks', {method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
  headers: {'X-Install-Id': install, Authorization: `Bearer ${await tokenFor(install, env, 'index')}`}}), env, at);
const add = (env, install, countries = ['gb'], extra = {}) => contribute(new Request('https://x/api/contribute', {method: 'POST',
  body: JSON.stringify({v: 2, install, feeds: [], sites: [{host: 'harbourjobs.example', kind: 'board_host', board: {countries}, ...extra}]})}), env, now);
const shared = async env => (await agreedSites(env)).filter(fact => fact.kind === 'board_host');

test('an ask keeps the site\'s name and a fixed word; a pasted address, an unknown reason or no token is refused', async () => {
  const env = setup();
  assert.equal((await call(env, 'install-aaaa', {host: 'www.HarbourJobs.example', why: 'unreadable', country: 'gb'})).status, 200);
  assert.deepEqual({...env.STATS.db.prepare('SELECT host, why, country, day, told FROM board_asks').get()}, {host: 'harbourjobs.example', why: 'unreadable', country: 'gb', day: '2026-12-15', told: 0});
  assert.ok(!JSON.stringify(env.STATS.db.prepare('SELECT * FROM board_asks').all()).includes('install-aaaa'), 'the install is a one-way number');
  assert.equal((await call(env, 'install-aaaa', {host: 'https://harbourjobs.example/search?q=nurse', why: 'unreadable'})).status, 400);
  assert.equal((await call(env, 'install-aaaa', {host: 'harbourjobs.example', why: 'my own words'})).status, 400);
  assert.equal((await boardAsks(new Request('https://x/api/board-asks', {headers: {'X-Install-Id': 'install-aaaa', Authorization: 'Bearer no'}}), env, now)).status, 401);
});

test('5 new boards a day per install; asking again for the same one is free', async () => {
  const env = setup();
  for (let i = 0; i < 5; i++) assert.equal((await call(env, 'install-aaaa', {host: `b${i}.example.com`, why: 'refuses'})).status, 200);
  assert.equal((await call(env, 'install-aaaa', {host: 'b6.example.com', why: 'refuses'})).status, 429);
  assert.equal((await call(env, 'install-aaaa', {host: 'b0.example.com', why: 'no_jobs'})).status, 200);
  assert.equal((await call(env, 'install-aaaa', {host: 'b6.example.com', why: 'refuses'}, new Date('2026-12-16T10:00:00Z'))).status, 200);
});

test('"Now supported" reaches only who asked, and once', async () => {
  const env = setup(), news = async install => (await (await call(env, install)).json()).supported;
  await call(env, 'install-aaaa', {host: 'harbourjobs.example', why: 'unreadable'});
  assert.deepEqual(await news('install-aaaa'), [], 'not before the owner says it works');
  await rule(env.STATS, {host: 'harbourjobs.example', ruling: 'supported'}, now);
  assert.deepEqual(await news('install-aaaa'), ['harbourjobs.example']);
  assert.deepEqual(await news('install-bbbb'), []);
  await call(env, 'install-aaaa', {told: ['harbourjobs.example']});
  assert.deepEqual(await news('install-aaaa'), []);
});

test('"Can\'t be done" is told once too, and the person still hears when it works later', async () => {
  const env = setup(), news = async () => { const {supported, declined} = await (await call(env, 'install-aaaa')).json(); return {supported, declined}; };
  await call(env, 'install-aaaa', {host: 'wall.example.com', why: 'refuses'});
  await rule(env.STATS, {host: 'wall.example.com', ruling: 'declined'}, now);
  assert.deepEqual(await news(), {supported: [], declined: ['wall.example.com']});
  await call(env, 'install-aaaa', {told: ['wall.example.com']});
  await rule(env.STATS, {host: 'wall.example.com', ruling: 'declined'}, now);
  assert.deepEqual(await news(), {supported: [], declined: []}, 'the same answer pressed twice is not told twice');
  await rule(env.STATS, {host: 'wall.example.com', ruling: 'supported'}, now);
  assert.deepEqual(await news(), {supported: ['wall.example.com'], declined: []});
});

test('an added board: its address is never kept, and it reaches everyone at 3 installs or the owner\'s approval', async () => {
  const env = setup();
  await add(env, 'install-aaaa', ['gb', 'ie'], {url: 'https://harbourjobs.example/search?q=nurse'});
  assert.equal(env.STATS.db.prepare("SELECT url FROM sitefacts WHERE kind = 'board_host'").get().url, null);
  assert.deepEqual(await shared(env), []);
  await rule(env.STATS, {host: 'harbourjobs.example', ruling: 'shared'}, now);
  assert.deepEqual(await shared(env), [{host: 'harbourjobs.example', kind: 'board_host', recipe: {countries: ['gb', 'ie']}, installs: 1}]);
  await rule(env.STATS, {host: 'harbourjobs.example', ruling: 'shared', on: false}, now);
  assert.deepEqual(await shared(env), []);
  await add(env, 'install-bbbb'); await add(env, 'install-cccc');
  assert.deepEqual(await shared(env), [{host: 'harbourjobs.example', kind: 'board_host', recipe: {countries: ['gb']}, installs: 3}], 'a country only one install gave stays here');
});

test('an added board on a home network is never kept, so it can reach no one', async () => {
  const env = setup();
  for (const host of ['nas.home.lan', 'printer.local', 'wiki.corp.internal']) await contribute(new Request('https://x/api/contribute', {method: 'POST',
    body: JSON.stringify({v: 2, install: 'install-aaaa', feeds: [], sites: [{host, kind: 'board_host', board: {countries: ['gb']}}]})}), env, now);
  assert.equal(env.STATS.db.prepare('SELECT COUNT(*) AS n FROM sitefacts').get().n, 0);
});

test('the owner\'s list: most wanted first, an answered board last, an old ask is deleted', async () => {
  const env = setup();
  await call(env, 'install-aaaa', {host: 'one.example.com', why: 'refuses', country: 'de'});
  for (const install of ['install-aaaa', 'install-bbbb']) await call(env, install, {host: 'two.example.com', why: 'unreadable'});
  assert.deepEqual((await gatherAdded(env.STATS)).asks.map(ask => [ask.host, ask.asked, ask.whys]), [['two.example.com', 2, {unreadable: 2}], ['one.example.com', 1, {refuses: 1}]]);
  await rule(env.STATS, {host: 'two.example.com', ruling: 'declined'}, now);
  assert.deepEqual((await gatherAdded(env.STATS)).asks.map(ask => [ask.host, ask.declined]), [['one.example.com', false], ['two.example.com', true]]);
  await pruneAsks(env.STATS, new Date('2027-12-20T10:00:00Z'));
  assert.equal(env.STATS.db.prepare('SELECT COUNT(*) AS n FROM board_asks').get().n, 0);
});

test('a site\'s name: no number address, no home network, no port', () => {
  for (const bad of ['192.168.1.1', 'localhost', 'printer.local', 'a.example:8080', 'user@a.example', '', null]) assert.equal(hostOf(bad), null, String(bad));
  assert.equal(hostOf('www.jobs.example.co.uk'), 'jobs.example.co.uk');
});

test('Always on keeps at most 10 added boards, https on a public site, no password in the address', () => {
  const good = Array.from({length: 12}, (_, i) => ({url: `https://b${i}.example.com/search?q=nurse`, name: `Board ${i}`}));
  assert.equal(boardsOf(good).length, 10);
  assert.deepEqual(boardsOf([{url: 'http://a.example.com/'}, {url: 'https://me:pw@a.example.com/'}, {url: 'https://10.0.0.1/'}, {url: 'nope'}, null]), []);
  assert.deepEqual(boardsOf([{url: 'https://a.example.com/jobs?q=x', name: 'A', secret: 1}]), [{url: 'https://a.example.com/jobs?q=x', name: 'A'}]);
});
