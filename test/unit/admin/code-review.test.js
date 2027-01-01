// Guard: privacy — the AI code review page is the owner's (404 without sign-in) and never shows an unpriced tool as free; without it the numbers and our prices could be read by anyone.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import worker from '../../../workers/www/index.js';
import {PAGES} from '../../../admin/admin.js';

function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL('../../../db/migrations/', import.meta.url)).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => db.prepare(sql).run(...args), all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args)});
  return {db, prepare: sql => statement(sql)};
}
const env = () => ({STATS: d1(), STATS_KEY: 'k3y', STATS_SALT: 's', WAITLIST: {get: async () => null, put: async () => {}, list: async () => ({keys: []})}, ASSETS: {fetch: () => new Response('asset')}});
const call = (e, init = {}) => worker.fetch(new Request('https://www.jobpilotto.top/admin/agents/ai-code-review', init), e, {});
const owner = {headers: {Cookie: 'jp_stats=k3y'}};
const store = (e, kind, card) => e.STATS.db.prepare("INSERT INTO agent_coding_days (kind, day, card, updated_at) VALUES (?, '2026-01-01', ?, 'x')").run(kind, JSON.stringify(card));
// Made-up numbers and prices: the real ones are only in the live database.
const numbers = {from: '1 Jan', to: '2 Jan', versions: 40, prs: 20, real: 10, hurt: 4, checked: 9,
  tools: [{id: 'gitar', caught: 5, hurt: 2, real: 6, notes: 12, noise: 3}, {id: 'codex', caught: 4, hurt: 3, real: 4, notes: 5, noise: 0}],
  combos: [{tools: ['gitar', 'codex'], caught: 8, hurt: 4}, {tools: ['gitar', 'claude'], caught: 7, hurt: 2}]};

test('the page is in the menu and is the owner\'s: 404 without the sign-in', async () => {
  const e = env();
  assert.ok(PAGES.some(page => page.path === '/admin/agents/ai-code-review' && page.name === 'AI code review'));
  store(e, 'reviews-table', numbers);
  const stranger = await call(e);
  assert.equal(stranger.status, 404);
  assert.ok(!(await stranger.text()).includes('versions all three reviewed'));
  assert.equal((await call(e, owner)).status, 200);
});

test('a tool with no price says so, never $0; a priced one and the best pair are shown with their counts', async () => {
  const e = env();
  assert.match(await (await call(e, owner)).text(), /No numbers stored yet/);
  store(e, 'reviews-table', numbers);
  const unpriced = await (await call(e, owner)).text();
  assert.match(unpriced, /price not set/);
  assert.ok(!unpriced.includes('$0'));
  store(e, 'review-prices', {gitar: {extra: true, usd: 7}, codex: {extra: false}});
  const priced = await (await call(e, owner)).text();
  assert.match(priced, /\$7 a month/);
  assert.match(priced, /40 versions all three reviewed/);
  const overview = await (await worker.fetch(new Request('https://www.jobpilotto.top/admin/agents/overview', owner), e, {})).text();
  assert.match(overview, /Best review pair: Gitar \+ Codex/);
  assert.match(overview, /8 of 10/);
  assert.match(priced, /<b>50%<\/b> <span class="muted">5 of 10<\/span>/);
  assert.match(priced, /Gitar \+ Codex <span class="cr-tag">★ best pair/);
  assert.match(priced, /Gitar \+ Claude<\/td>(.|\n)*?price not set/);
});

// The same table feeds the Agent coding page and the Agent Coding overview: these rows must not change either (the overview's own AI code review tile aside).
test('the review rows change nothing on the Agent coding page or the overview', async () => {
  const e = env(), at = path => worker.fetch(new Request(`https://www.jobpilotto.top${path}`, owner), e, {}).then(response => response.text());
  const pages = ['/admin/agents/agent-coding', '/admin/agents/agent-coding?tab=sdlc', '/admin/agents/overview'];
  const today = new Date().toISOString().slice(0, 10); // clock: relative (the Agent coding pages draw the last 8 weeks from the real clock, so the row must be recent)
  const write = (kind, card, stamp) => e.STATS.db.prepare('INSERT INTO agent_coding_days (kind, day, card, updated_at) VALUES (?, ?, ?, ?)').run(kind, today, JSON.stringify(card), stamp);
  write('ci', {prs: {merged: 6, ci: 4}, reds: {product: 3, test: 2, ci: 1, form: 2, nofix: 1}, fixPrs: {}, wall: [10], queue: [1], cancelledMin: 0}, '2026-01-01T08:00:00Z');
  const before = [];
  for (const path of pages) before.push(await at(path));
  write('reviews-table', numbers, '2099-01-01T00:00:00Z');
  write('review-prices', {gitar: {extra: true, usd: 7}}, '2099-01-01T00:00:00Z');
  // The overview's own tile is found by its link and must really be there and be taken out, or the comparison would prove nothing.
  const tile = /<div class="tile[^"]*">(?:(?!<div class="tile)[\s\S])*?<a href="\/admin\/agents\/ai-code-review">AI code review →<\/a><\/div>/;
  const others = (html, path) => {
    if (path !== '/admin/agents/overview') return html;
    assert.match(html, tile);
    const rest = html.replace(tile, '');
    assert.ok(!rest.includes('href="/admin/agents/ai-code-review">AI code review →'));
    return rest;
  };
  for (const [i, path] of pages.entries()) assert.equal(others(await at(path), path), others(before[i], path), path);
});

test('a read that fails says so, and is not shown as no numbers', async () => {
  const e = env(), broken = {...e, STATS: {prepare: sql => { if (sql.includes('reviews-table')) throw new Error('down'); return e.STATS.prepare(sql); }}};
  const answer = await call(broken, owner);
  assert.equal(answer.status, 503);
  assert.match(await answer.text(), /Could not read the numbers/);
});

test('the overview tile says a failed read as such, and marks no pair when nothing was caught', async () => {
  const e = env(), overview = async world => (await worker.fetch(new Request('https://www.jobpilotto.top/admin/agents/overview', owner), world, {})).text();
  const broken = {...e, STATS: {prepare: sql => { if (sql.includes("kind = 'reviews-table'")) throw new Error('down'); return e.STATS.prepare(sql); }}};
  assert.match(await overview(broken), /could not read the numbers/);
  assert.match(await overview(e), /no numbers stored yet/);
  store(e, 'reviews-table', {...numbers, combos: [{tools: ['gitar', 'codex'], caught: 0, hurt: 0}]});
  assert.ok(!(await (await call(e, owner)).text()).includes('best pair'));
  assert.ok(!(await overview(e)).includes('Best review pair'));
});
