// admin/added-boards.js: boards people asked for or added, on /admin/job-search/scouting.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {addedSection, boardsAct} from '../../../admin/added-boards.js';

const ask = (host, whys, extra = {}) => ({host, asked: Object.values(whys).reduce((a, b) => a + b, 0), told: 0, whys, countries: ['gb'], last: '2026-12-15', supported: false, ...extra});

test('a site that refuses us is told apart from one our reader failed on, with what each needs', () => {
  const html = addedSection({asks: [ask('reader.example', {unreadable: 2}), ask('wall.example', {refuses: 1})], added: []});
  assert.match(html, /2 boards asked for: 1 our reader failed on, 1 refuses us\./);
  const row = host => html.match(new RegExp(`<tr><td><b>${host}.*?</tr>`))[0];
  assert.match(row('reader.example'), /our reader failed.*A fix in our reader/);
  assert.match(row('wall.example'), /refuses us.*A public feed, or their yes/);
});

test('a supported board says how many were told; a name from outside is escaped', () => {
  const html = addedSection({asks: [ask('<b>x', {unreadable: 3}, {supported: true, told: 1})], added: [{host: 'a.example', installs: 1, countries: [], shared: ''}]});
  assert.match(html, /1 of 3 told/);
  assert.ok(!html.includes('<b><b>x'));
  assert.match(html, /Share with everyone/);
});

test('only the owner can press', async () => {
  const request = new Request('https://x/admin/job-search/scouting/boards', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'});
  assert.equal((await boardsAct(request, {STATS: {prepare: () => ({bind: () => ({first: async () => null})})}})).status, 404);
});
