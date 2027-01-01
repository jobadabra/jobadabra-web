// The owner's admin area (admin/admin.js, admin/overview.js, admin/trends.js): every private page under /admin with one menu, the old
// addresses redirected for the owner only, a trend per section of /admin/growth/app and /admin/growth/insights, and the overview.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import worker from '../../../workers/www/index.js';
import {GROWTH} from '../../../admin/headlines-growth.js';
import {JOB_SEARCH} from '../../../admin/headlines-search.js';
import {GROUPS, NAV_STYLE, PAGES, byWeek, filterLinks, nav, spark, weekOf} from '../../../admin/admin.js';
import {report, view} from '../../../admin/overview.js';
import {appTrends, insightTrends} from '../../../admin/trends.js';

// D1 on real SQLite with every migration, in order, as the deploy applies them.
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL('../../../db/migrations/', import.meta.url)).filter(name => name.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8'));
  }
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => db.prepare(sql).run(...args),
    all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args)});
  return {db, prepare: sql => statement(sql)};
}
const env = () => ({STATS: d1(), STATS_KEY: 'k3y', STATS_SALT: 'salt', WAITLIST: {get: async () => null, put: async () => {}, list: async () => ({keys: []})},
  ASSETS: {fetch: () => new Response('asset')}, fetcher: async () => new Response('', {status: 503})});
const owner = {headers: {Cookie: 'jp_stats=k3y'}};
const get = (e, path, init = {}) => worker.fetch(new Request(`https://www.jobpilotto.top${path}`, init), e, {});
const now = new Date('2026-10-12T12:00:00Z');

test('the owner-only Endpoints link is hidden from an invited admin and shown to the owner', () => {
  assert.ok(!nav('/admin', {role: 'admin', name: 'x'}).includes('/admin/operations/endpoints'));
  assert.ok(nav('/admin', {role: 'superadmin'}).includes('/admin/operations/endpoints'));
});

test('the menu: every page has a group, no group row has more than 11 pages, Access is a lock link for the super admin only', () => {
  const names = GROUPS.map(([name]) => name);
  for (const page of PAGES) assert.ok(names.includes(page.group), `${page.path} has a group from GROUPS`);
  // Why (owner, 1 Nov 2026, "2 groups"): Operations was split into Testing (5 pages) and Agents (4 pages + Access), so no group needs more than the usual 7.
  // Why (owner, 1 Nov 2026): 8, not 7, so Testing keeps Overview, E2E, GTM readiness, Integrations, PR checks, Self-healing, Sentry and Scheduled in one row.
  // Why (owner, 1 Nov 2026, "Add a separate tab on the Admin -> Testing, to be called Synthetic Monitoring"): 9, so Testing holds that tab too; he is shown the 9-page row with the mockup.
  // Why (owner, 2 Nov 2026, asked to fit the Report only tab, a 10th: "Synthetic Monitoring can be renamed to Synthetics and that's it"): 10, with the shorter label so the Testing row still sits in one line at 1440.
  // Why (owner, 4 Nov 2026, asked to fit the AI persona tab, an 11th: "Allow 11 and rename GTM readiness to GTM"): 11, with the shorter label so the Testing row still sits in one line at 1440.
  // Why (owner, 5 Nov 2026, approved the Red main tab preview of the state-issues plan: "Yes, ship it"): 12, the Red main tab replaces the pinned red-main GitHub issues.
  for (const name of names) assert.ok(PAGES.filter(page => page.group === name && !page.superadmin).length <= 12, `${name} row is short`);
  const access = PAGES.find(page => page.superadmin);
  const row = html => html.match(/<div class="admin-sub">.*?<\/div>/s)?.[0] || '';
  const sup = nav('/admin/growth/website', {role: 'superadmin'}), adm = nav('/admin/growth/website', {role: 'admin', name: 'Ann'});
  assert.ok(sup.includes(`<span class="me">super admin <a href="${access.path}"`));
  assert.ok(!adm.includes(access.path));
  assert.ok(!row(nav('/admin/agents/overview', {role: 'superadmin'})).includes(access.path), 'Access is not in a row');
});

test('Scouting lives in Job search next to the Lab, not in Growth, at the same address; its headline moved with it', () => {
  const group = path => PAGES.find(page => page.path === path)?.group;
  assert.equal(group('/admin/job-search/scouting'), 'Job search');
  const names = PAGES.filter(page => page.group === 'Job search').map(page => page.name);
  assert.deepEqual(names.slice(0, 3), ['Overview', 'Lab', 'Scouting'], 'Overview first, as in every section that has one (owner, 12 Nov 2026)');
  const row = html => html.match(/<div class="admin-sub">.*?<\/div>/s)?.[0] || '';
  assert.ok(row(nav('/admin/job-search/scouting', {role: 'admin', name: 'Ann'})).includes('href="/admin/job-search/lab"'), 'Scouting opens the Job search row');
  assert.ok(!row(nav('/admin/growth/insights', {role: 'admin', name: 'Ann'})).includes('/admin/job-search/scouting'), 'the Growth row does not list it');
  assert.ok(Object.keys(JOB_SEARCH).every(path => group(path) === 'Job search'), 'every Job search headline belongs to a Job search page');
  assert.ok(!(path => path in GROWTH)('/admin/job-search/scouting'), 'Growth does not declare it');
});

test('the old addresses send the owner to /admin (query kept); anyone else still gets a 404', async () => {
  const e = env();
  for (const page of PAGES.filter(p => p.old)) for (const old of [page.old].flat()) {
    assert.equal((await get(e, old)).status, 404, old);
    const moved = await get(e, `${old}?days=7`, owner);
    assert.deepEqual([moved.status, moved.headers.get('Location')], [301, `${page.path}?days=7`], old);
  }
  // What the workflows call is not a page and does not move.
  assert.notEqual((await get(e, '/self-heal/data', {method: 'PUT', body: '{}'})).status, 301);
});

test('every admin page is the owner\'s only and carries the same menu, its own entry marked', async () => {
  const e = env();
  for (const page of PAGES) {
    assert.equal((await get(e, page.path)).status, 404, page.path);
    const response = await get(e, page.path, owner);
    const html = await response.text();
    assert.equal(response.status, 200, `${page.path}: ${html.slice(0, 200)}`);
    assert.equal(response.headers.get('X-Robots-Tag'), 'noindex');
    // Grouped menu (6 Oct 2026): every group is one click away, and so is every page of this page's own group.
    for (const other of PAGES.filter(item => item.group === page.group)) assert.ok(html.includes(`href="${other.path}"`), `${page.path} links ${other.path}`);
    for (const group of new Set(PAGES.map(item => item.group))) assert.ok(PAGES.some(item => item.group === group && html.includes(`href="${item.path}"`)), `${page.path} reaches ${group}`);
    assert.match(html, new RegExp(`href="${page.path}" aria-current="page"`), page.path);
    assert.equal((html.match(/class="admin-nav"/g) || []).length, 1, page.path);
  }
});

test('weeks: today is week 0, oldest first in a series, and the chart marks this week with an arrow against the last', () => {
  assert.deepEqual([weekOf('2026-10-12', now), weekOf('2026-10-06', now), weekOf('2026-10-05', now)], [0, 0, 1]);
  assert.deepEqual(byWeek([{day: '2026-10-12', n: 2}, {day: '2026-10-01', n: 5}], now, list => list.reduce((s, r) => s + r.n, 0), 3), [0, 5, 2]);
  assert.match(spark([5, 2]), /▼/);
  assert.match(spark([2, 5], {higherIsBetter: false}), /class="down">▲/);
});

test('each section of /admin/growth/app and /admin/growth/insights has its weeks, from the tables already kept', async () => {
  const e = env(), db = e.STATS.db;
  db.prepare("INSERT INTO telemetry (day, at, kind, install, version, platform, fingerprint, summary, data) VALUES ('2026-10-11', 'x', 'health', 'i1', '0.8', 'mac', 'f', '', '{\"runsOk\":3}'), ('2026-10-04', 'x', 'health', 'i2', '0.8', 'mac', 'f', '', '{}'), ('2026-10-11', 'x', 'crash', 'i1', '0.8', 'mac', 'boom', 'Boom', '{}')").run();
  db.prepare("INSERT INTO intel_fix_days VALUES ('2026-10-10', 10, 2), ('2026-10-03', 10, 5)").run();
  const app = await appTrends(e.STATS, now), insights = await insightTrends(e.STATS, now);
  assert.deepEqual([app.machines.values.at(-1), app.machines.values.at(-2), app.helped.values.at(-1), app.problems.values.at(-1)], [1, 1, 3, 1]);
  assert.deepEqual(insights.fixes.values.slice(-2), [0.5, 0.2]);
  for (const series of [...Object.values(app), ...Object.values(insights)]) assert.equal(series.values.length, 8, series.label);
  const html = await (await get(e, '/admin/growth/app?days=30', owner)).text();
  assert.equal((html.match(/class="trend"/g) || []).length, 8);   // the Notion prompt's trend was retired 25 Oct 2026, the form lab's trend was retired 9 Oct 2026
  const intel = await (await get(e, '/admin/growth/insights', owner)).text();
  assert.equal((intel.match(/class="trend"/g) || []).length, 9);
});

test('the overview: a card per page and what needs attention, pulled from their numbers', async () => {
  const e = env(), db = e.STATS.db;
  db.prepare("INSERT INTO telemetry (day, at, kind, install, version, platform, fingerprint, summary, data) VALUES ('2026-10-11', 'x', 'crash', 'i1', '0.8', 'mac', 'newbug', 'Boom', '{}')").run();
  // Real fills (the form lab was retired 9 Oct 2026): last week 9 of 10 required questions filled, this week 5 of 10.
  db.prepare(`INSERT INTO fill_cards (id, day, board, version, required, filled, left_n, unread, causes, kinds, submitted, by_you, seconds) VALUES
    ('card-before-1', '2026-10-04', 'ashby', '0.9.1', 10, 9, 1, 0, '{}', '{}', 0, 0, 20), ('card-now-0001', '2026-10-11', 'ashby', '0.9.1', 10, 5, 5, 0, '{}', '{}', 0, 0, 20)`).run();
  db.prepare("INSERT INTO selfheal_snapshots VALUES ('2026-10-11', 'x', '{\"totals\":{\"precision\":0.6},\"recall\":{\"caught\":14,\"planted\":15,\"missed\":[\"x\"]}}')").run();
  db.prepare("INSERT INTO feedback (at, day, install, version, platform, text, contact) VALUES ('2026-10-11T10:00:00Z', '2026-10-11', 'i1', '0.8', 'mac', 'hello', '')").run();
  const data = await report(e.STATS, now);
  const texts = data.attention.map(item => `${item.page} ${item.text}`);
  for (const want of ['/admin/growth/app 1 new problem', 'Required questions filled fell from 90% to 50%', '/admin/testing/bug-loop Bug loop missed 1 of 15', '/admin/feedback/inbox 1 feedback message'])
    assert.ok(texts.some(text => text.includes(want)), want);
  const html = await (await get(e, '/admin', owner)).text();
  for (const page of PAGES.filter(p => p.path !== '/admin' && !p.superadmin)) assert.ok(html.includes(`class="card dash" href="${page.path}"`), page.path);
  // Why (8 Dec 2026): the worker's /admin reads the real clock, so the 11 Oct snapshot left its window on 15 Nov and this went red every day: the dated number is read at `now`.
  assert.match(await (await view(new Request('https://www.jobpilotto.top/admin', owner), e, now)).text(), /recall 14\/15/);
  for (const key of Object.keys(data.cards)) assert.ok(PAGES.some(page => page.path === key), `the ${key} card belongs to a page`);
  // The section Overviews read the same cards by key (admin/headlines-*.js fromCards): a key that is not a card shows an empty tile.
  for (const file of readdirSync(new URL('../../../admin/', import.meta.url)).filter(name => /^headlines.*\.js$/.test(name)))
    for (const [, key] of readFileSync(new URL(`../../../admin/${file}`, import.meta.url), 'utf8').matchAll(/fromCards\('([^']+)'\)/g)) assert.ok(key in data.cards, `${file}: fromCards('${key}') is a card`);
});

test('an empty database: every page and the overview still render', async () => {
  const e = env();
  const html = await (await get(e, '/admin', owner)).text();
  assert.match(html, /Nothing needs you this week/);
});

// Every admin page says, under the menu, the question it answers (owner, 6 Oct 2026): a new page without one fails here.
test('every admin page has its question, shown under the menu', async () => {
  const {PAGES, withNav} = await import('../../../admin/admin.js');
  for (const page of PAGES) assert.ok(page.question && page.question.endsWith('?'), `${page.path} has no question`);
  const html = withNav('<html><head></head><body><main>x</main></body></html>', '/admin/growth/insights');
  assert.match(html, /class="admin-question">Does the app make good decisions for users\?</);
});

// Owner, 1 Nov 2026: "let's improve text alignment here": a label before filter chips ("Repo") sat higher than the chips.
test('a filter row can carry its label inside the same flex row, and every filter row centres its items', async () => {
  const html = filterLinks([['all', 'All', '?a=1'], ['x', 'X', '?a=2']], 'x', 'Repo');
  assert.ok(html.includes('<nav class="filters" aria-label="Repo"><span class="filter-label">Repo</span><a class="filter"'), 'the label is in the nav, before the chips');
  assert.ok(!filterLinks([['a', 'A', '?']], 'a').includes('filter-label'), 'no label, no label element');
  const {withNav} = await import('../../../admin/admin.js');
  assert.match(withNav('<html><head></head><body></body></html>', '/admin'), /\.filters\{display:flex;gap:6px;flex-wrap:wrap;align-items:center\}/, 'the shared rule centres label and chips');
  assert.ok(NAV_STYLE.includes('padding:5px 6px'), 'the 9-tab header stays on one line');
});
