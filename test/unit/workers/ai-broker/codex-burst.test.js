// The daily Codex burst (10 Dec 2026, broker log 03:22-03:26Z): stalls whose runs overlapped count once against Codex, and at most CODEX_PARALLEL Codex calls run at once; a call past the cap goes to Claude.
// Fakes only: the container is a promise the test releases, a fixed Date.now, the harness's in-memory storage. No provider is called.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {day, body, success, harness, CODEX_PARALLEL as CAP} from './harness.mjs';
import {HEADROOM_MIB, INSTANCE, MEASURED_PEAK_MIB} from '../../../../workers/ai-broker/lib/do-container.mjs';
import {recordPerf, demotedNow, STALL_GROUP_MS} from '../../../../workers/ai-broker/lib/adapt.mjs';

const config = JSON.parse(readFileSync(new URL('../../../../workers/ai-broker/wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
const at = clock => Date.parse(`2026-12-10T${clock}Z`);
const GUARD = 100_000;
const until = async condition => { for (let i = 0; i < 2000 && !condition(); i++) await new Promise(resolve => setImmediate(resolve)); assert.ok(condition(), 'the state the test waits for never came'); };

function store(t) {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ok: true}));
  return harness(undefined, {...config.vars, ENGINE: 'codex'}).storage;
}

test('10 Dec: the 8 stalls of one burst (ending 03:24:25-03:26:20, each killed at 100 s) count once, so 22 good calls around them do not demote Codex', async t => {
  const storage = store(t), env = {};
  const stallsEnd = ['03:24:25', '03:24:31', '03:24:37', '03:25:25', '03:25:29', '03:25:30', '03:25:32', '03:26:20'];
  const events = [...stallsEnd.map(clock => ({now: at(clock), ok: false})), ...Array.from({length: 22}, (_, i) => ({now: at('03:24:40') + i * 5000, ok: true}))].sort((a, b) => a.now - b.now);
  let most = 0;
  for (const {now, ok} of events) {
    await recordPerf(storage, env, 'codex', ok, now, ok ? {} : {stalled: true, ms: GUARD});
    const ring = (await storage.get('adapt')).rings.codex;
    most = Math.max(most, ring.filter(result => !result).length);
    assert.deepEqual(await demotedNow(storage, env, now), [], `one burst is one failure, not "5 of its last 10" (at ${new Date(now).toISOString()})`);
  }
  assert.equal(most, 1, 'the window never held more than the one stall');
  assert.equal((await storage.get('adapt')).rings.codex.length, 10, 'a full window, so the verdict is the share, not too few calls');
});

test('on main, the same burst demoted Codex: the stalls ended seconds apart, beyond the 1 s burst rule', async t => {
  const storage = store(t), env = {};
  for (const clock of ['03:24:25', '03:24:31', '03:24:37', '03:25:25', '03:25:29']) await recordPerf(storage, env, 'codex', false, at(clock));   // no `stalled`: counted one by one, as before
  await recordPerf(storage, env, 'codex', true, at('03:25:40'));
  assert.deepEqual(await demotedNow(storage, env, at('03:26:00')), ['codex']);
});

test('a Codex that stalls on every call under steady load is still demoted: a group closes after STALL_GROUP_MS', async t => {
  const storage = store(t), env = {};
  let now = at('05:00:00');
  for (let i = 0; i < 6 * (STALL_GROUP_MS / 20_000) + 2; i++) { now += 20_000; await recordPerf(storage, env, 'codex', false, now, {stalled: true, ms: GUARD}); }   // a stall ends every 20 s, each overlapping the last
  assert.deepEqual(await demotedNow(storage, env, now), ['codex']);
});

test('stalls that did not overlap, and failures that are not stalls, count one by one as before', async t => {
  const storage = store(t), env = {};
  for (let i = 0; i < 6; i++) await recordPerf(storage, env, 'codex', false, at('06:00:00') + i * 5 * 60_000, {stalled: true, ms: GUARD});
  assert.deepEqual(await demotedNow(storage, env, at('06:30:00')), ['codex'], 'six stalls five minutes apart are six failures');
  const other = store(t);
  for (let i = 0; i < 6; i++) await recordPerf(other, env, 'codex', false, at('07:00:00') + i * 2000, {stalled: false, ms: GUARD});
  assert.deepEqual(await demotedNow(other, env, at('07:01:00')), ['codex']);
});

test('at most 8 Codex calls run at once (CODEX_PARALLEL); the next goes to Claude at once instead of waiting', async t => {
  t.mock.method(Date, 'now', () => day);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ok: true}));
  const made = harness(undefined, {...config.vars, ENGINE: 'codex', CLAUDE_CODE_OAUTH_TOKEN: 'fixture-not-a-token'});
  const CODEX_PARALLEL = made.broker.codexGate.stats().slots;
  assert.equal(CODEX_PARALLEL, 8);
  const held = [], seen = {codex: 0, claude: 0, codexNow: 0, codexMax: 0};
  made.broker.containerFetch = async url => {
    if (String(url).endsWith('/claude')) { seen.claude++; return new Response(JSON.stringify({reply: 'claude ok', tokens: {input: 5, output: 3}, ms: 7})); }
    seen.codex++; seen.codexNow++; seen.codexMax = Math.max(seen.codexMax, seen.codexNow);
    await new Promise(resolve => held.push(resolve));
    seen.codexNow--;
    return success();
  };
  await made.storage.put('limits', {usedPercent: 10, resetsAt: day / 1000 + 3600});
  made.broker.limits = null;
  const running = Array.from({length: CODEX_PARALLEL}, () => made.broker.call('scheduled', {...body}));
  await until(() => seen.codex === CODEX_PARALLEL);
  const extra = await made.broker.call('scheduled', {...body});
  assert.equal((await extra.json()).engine, 'claude', 'the call past the cap is answered by Claude, not queued behind the stalled Codex runs');
  assert.equal(seen.codexMax, CODEX_PARALLEL);
  while (held.length) held.shift()();
  for (const response of await Promise.all(running)) assert.equal((await response.json()).engine, 'codex');
  assert.equal(made.broker.codexGate.stats().active, 0, 'every Codex slot is given back');
  const after = made.broker.call('scheduled', {...body});
  await until(() => held.length === 1);
  held.shift()();
  assert.equal((await (await after).json()).engine, 'codex', 'with slots back, Codex answers first again');
});

test('a stall that started after the last one ended is a new failure, even when its call queued alongside it (Gitar on web#684: the run is the container leg, not the wait)', async t => {
  const storage = store(t), env = {};
  await recordPerf(storage, env, 'codex', false, at('08:01:40'), {stalled: true, ms: GUARD});   // ran 08:00:00-08:01:40
  await recordPerf(storage, env, 'codex', false, at('08:03:20'), {stalled: true, ms: GUARD});   // queued meanwhile, ran 08:01:40-08:03:20
  assert.equal((await storage.get('adapt')).rings.codex.length, 2);
});

test('Codex at its cap and no other engine answering: the walk\'s last turn waits for a Codex slot, never an error at once (Gitar on #685)', async t => {
  t.mock.method(Date, 'now', () => day);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ok: true}));
  const made = harness(undefined, {...config.vars, ENGINE: 'codex', CLAUDE_CODE_OAUTH_TOKEN: 'fixture-not-a-token'});
  const held = [];
  let codexNow = 0, claudeAsked = 0;
  made.broker.containerFetch = async url => {
    if (String(url).endsWith('/claude')) { claudeAsked++; return new Response(JSON.stringify({error: 'claude-failed:1 boom', kind: 'failed'}), {status: 500}); }
    codexNow++;
    await new Promise(resolve => held.push(resolve));
    codexNow--;
    return success();
  };
  await made.storage.put('limits', {usedPercent: 10, resetsAt: day / 1000 + 3600});
  made.broker.limits = null;
  const cap = made.broker.codexGate.stats().slots;
  const running = Array.from({length: cap}, () => made.broker.call('scheduled', {...body}));
  await until(() => held.length === cap);
  const extra = made.broker.call('scheduled', {...body}), state = {done: false};
  extra.then(() => { state.done = true; });
  await until(() => claudeAsked === 1);   // Codex was busy, Claude failed: what comes next is the walk's last turn
  for (let i = 0; i < 50; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.done, false, 'the call must wait for a Codex slot, not end');
  held.shift()();
  await until(() => held.length === cap);
  while (held.length) held.shift()();
  await Promise.all(running);
  const reply = await (await extra).json();
  assert.equal(reply.engine, 'codex', `the call waited for Codex instead of ending: ${JSON.stringify(reply).slice(0, 200)}`);
  assert.ok(codexNow <= cap);
});

// Why (14 Dec 2026, owner: "Warn at 88%, keep the guard"): the warning line sits just above the planned peak, so this cap is what keeps the container inside its memory.
test('Codex alone: the 9th call waits outside the container until one of the 8 ends, and the measured peak of 8 leaves the 0.5 GiB reserve free', async t => {
  t.mock.method(Date, 'now', () => day);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ok: true}));
  const made = harness(undefined, {...config.vars, ENGINE: 'codex', FALLBACK_FREE_AI_DAY_USD: '0'});   // no Claude token, no Free AI: nothing else can take the call
  const held = [];
  let sent = 0, inside = 0, most = 0;
  made.broker.containerFetch = async () => { sent++; inside++; most = Math.max(most, inside); await new Promise(resolve => held.push(resolve)); inside--; return success(); };
  const calls = Array.from({length: CAP + 1}, () => made.broker.call('scheduled', {...body}));
  await until(() => sent === CAP && made.broker.codexGate.stats().waiting.scheduled === 1);
  for (let i = 0; i < 50; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(sent, 8, 'the 9th has not reached the container');
  held.shift()();
  await until(() => sent === CAP + 1);
  while (held.length) held.shift()();
  for (const response of await Promise.all(calls)) assert.equal((await response.json()).engine, 'codex', 'every call is answered, the 9th too');
  assert.equal(most, 8);
  assert.equal(HEADROOM_MIB, 512);
  assert.ok(MEASURED_PEAK_MIB[CAP] + HEADROOM_MIB <= INSTANCE.memoryMib, `${CAP} Codex calls peaked at ${MEASURED_PEAK_MIB[CAP]} MiB of ${INSTANCE.memoryMib}`);
});
