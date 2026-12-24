// A weekly plan line shutting CI out is one 🟠 per plan and week, and one 🟢 after that plan answered again (workers/ai-broker/lib/plan-limits.mjs; owner, 24 Dec 2026).
// Fakes only. Guard: release — without it one known limit sends a 🔴/🟢 pair every few minutes all night, and a real failure is read as one of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {body, harness, switchboard} from './harness.mjs';
import {newMeter} from '../../../../workers/ai-broker/lib/budget.mjs';
import {backText, limitedPlans, noteBack, noteShut, shutText} from '../../../../workers/ai-broker/lib/plan-limits.mjs';
import {newStreak, judge} from '../../../../shared/streak.js';

const RESET = Date.parse('2026-12-26T22:00:00Z') / 1000, NOW = Date.parse('2026-12-24T05:00:00Z');
const weeks = (claude, codex) => ({claude: {out: claude, resetsAt: RESET}, codex: {out: codex, resetsAt: RESET}});
function world() {
  const sent = [], site = {down: false}, kept = new Map();
  const storage = {get: async key => structuredClone(kept.get(key)), put: async (key, value) => { kept.set(key, structuredClone(value)); }, delete: async key => { kept.delete(key); }, transaction: async work => work(storage)};
  const env = {SELFHEAL_PUBLISH_KEY: 'k', SITE: {fetch: async (_url, init) => { if (site.down) throw new Error('unreachable'); sent.push(JSON.parse(init.body)); return Response.json({ok: true}); }}};
  return {sent, site, storage, env};
}

test('only a refusal the weekly line alone caused is a limit', () => {
  const out = weeks(true, true);
  assert.deepEqual(limitedPlans('budget:claude-week 90% of 90%', undefined, weeks(true, false)), ['claude']);
  assert.deepEqual(limitedPlans('budget:week 100% of 100% (pr)', undefined, weeks(false, true)), ['codex']);
  assert.deepEqual(limitedPlans('subs: …', [{engine: 'codex', why: 'ran-out'}, {engine: 'claude', why: 'budget'}], out), ['codex', 'claude']);
  assert.equal(limitedPlans('subs: …', [{engine: 'codex', why: 'failed'}, {engine: 'claude', why: 'budget'}], out), null, 'codex failed for another reason');
  assert.equal(limitedPlans('subs: …', [{engine: 'claude', why: 'ran-out'}], weeks(false, false)), null, 'a short window ran out, not the week');
  const both = [{engine: 'codex', why: 'ran-out'}, {engine: 'claude', why: 'budget'}];
  for (const why of ['paid-failed', 'busy', 'bad-answer']) assert.equal(limitedPlans('subs: …', [...both, {engine: 'paid', why}], out), null, `the paid key's own ${why} stays a refusal`);
  assert.deepEqual(limitedPlans('subs: …', [...both, {engine: 'paid', why: 'subs-out'}], out), ['codex', 'claude'], 'the key at its cap has its own card');
  assert.equal(limitedPlans('budget:daily 24 of 24 calls (drift)', undefined, out), null);
});

test('one 🟠 per plan and week, with the owner\'s words; "the other is out too" only when true', async () => {
  const w = world();
  for (let i = 0; i < 5; i++) await noteShut({storage: w.storage, env: w.env, plans: ['claude'], weeks: weeks(true, false), now: NOW + i * 3600_000});
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].text, '🟠 Our automatic tests can\'t use Claude until 26 Dec, 22:00 UTC\nThey reached our 90% line for this week. Users are not affected.');
  assert.equal(w.sent[0].state, 'claude-shut');
  assert.equal(shutText('codex', weeks(true, true)), '🟠 Our automatic tests can\'t use Codex until 26 Dec, 22:00 UTC\nThey used up this week\'s limit. Users are not affected.\nClaude is out too, so checks that need either of them can\'t run.');
});

test('no 🟢 while the week is at its line; one after that plan answered again', async () => {
  const w = world();
  await noteShut({storage: w.storage, env: w.env, plans: ['claude'], weeks: weeks(true, false), now: NOW});
  await noteBack({storage: w.storage, env: w.env, plan: 'claude', weeks: weeks(true, false), now: NOW});
  await noteBack({storage: w.storage, env: w.env, plan: 'codex', weeks: weeks(false, false), now: NOW});
  assert.equal(w.sent.length, 1, 'still at the line, and Codex was never told shut');
  await noteBack({storage: w.storage, env: w.env, plan: 'claude', weeks: weeks(false, false), now: NOW});
  await noteBack({storage: w.storage, env: w.env, plan: 'claude', weeks: weeks(false, false), now: NOW});
  assert.deepEqual(w.sent.slice(1).map(note => note.text), [backText('claude')]);
});

test('a 🟠 the site did not take is sent by a later refused call', async () => {
  const w = world();
  w.site.down = true;
  await noteShut({storage: w.storage, env: w.env, plans: ['codex'], weeks: weeks(false, true), now: NOW});
  w.site.down = false;
  await noteShut({storage: w.storage, env: w.env, plans: ['codex'], weeks: weeks(false, true), now: NOW + 61_000});
  assert.equal(w.sent.length, 1);
});

test('the general streak does not close while every call in the window still fails', () => {
  const open = {...newStreak(), open: {startedAt: NOW}};
  const after = judge(open, NOW + 3600_000, {ok: 0, bad: 1, whys: [], who: []}, 5, 3600_000);
  assert.equal(after.event, null);
  assert.ok(after.state.open);
});

test('through the broker: calls refused at Codex\'s weekly line send the one 🟠 and no refusal streak', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ok: true}));
  t.mock.method(Date, 'now', () => NOW);
  const config = JSON.parse(readFileSync(new URL('../../../../workers/ai-broker/wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  const sent = [], made = harness({...newMeter(RESET)}, {...config.vars, ENGINE: 'codex', FALLBACK_FREE_AI_DAY_USD: '0', ...switchboard(sent)});
  made.broker.limits = {usedPercent: 100, resetsAt: RESET};
  for (let i = 0; i < 8; i++) assert.equal((await made.broker.call('pr', body, 'jobadabra/search-personas.yml')).status, 429);
  const notes = sent.filter(note => note.event === 'ai-broker-refusing');
  assert.deepEqual(notes.map(note => note.text), [shutText('codex', weeks(false, true))]);
});
