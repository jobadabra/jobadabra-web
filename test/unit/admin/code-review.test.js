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
  assert.match(priced, /<b>50%<\/b> <span class="muted">5 of 10<\/span>/);
  assert.match(priced, /Gitar \+ Codex <span class="cr-tag">★ best pair/);
  assert.match(priced, /Gitar \+ Claude<\/td>(.|\n)*?price not set/);
});
