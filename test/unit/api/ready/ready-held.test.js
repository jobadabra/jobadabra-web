// Guard: money, data — a filled form held open on our servers: a deploy of ours never closes it, it never outlives 24 hours, a server with nothing to hold goes at once, and its record holds no answer and no token.
// Fakes only: ctx.container is a recording stand-in for Cloudflare's runtime; no container or network is reached. The clock is the test's own.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {CHECK_MS, HOLD_MS, IDLE_MS, INSTANCE, compare, heldForm, recordOf} from '../../../../workers/ready-runner/held.mjs';
import {readConfig, stagingConfig} from '../../../../tools/runner-config.mjs';
import {HOLD_MICRO} from '../../../../shared/ready-test.js';
import {MICRO_PER_SECOND} from '../../../../api/ready-read-access.js';
import {consume} from '../../../../api/ready-consume.js';

const TOKEN = 'RR1.night-1.secret', PAGES = [{opened: 1000, filled: 6}];
/** One held form and the world around it. `deploy()` = the object starts again beside the container that keeps running, on a new image. */
function world({runStatus = 202} = {}) {
  const at = {ms: 1_000_000}, store = new Map(), log = [], lines = [];
  const box = {running: false, images: {base: 'image@sha256:one'}, state: 'held', pages: PAGES, answers: true,
    start(options) { if (box.running) throw new Error('already running'); box.running = true; log.push(['start', options]); },
    async setInactivityTimeout(ms) { log.push(['idle', ms]); },
    async destroy() { box.running = false; log.push(['destroy']); }, signal: n => log.push(['signal', n]),
    getTcpPort: () => ({fetch: async request => {
      const url = new URL(request.url); log.push([url.pathname]);
      if (!box.running) throw new Error('no container');
      if (url.pathname === '/health') { if (!box.answers) throw new Error('busy'); return Response.json({ok: true, state: box.state, ...(url.searchParams.has('pages') ? {pages: box.pages} : {})}); }
      if (url.pathname === '/run') return Response.json({}, {status: runStatus});
      return Response.json({ok: true}, {status: url.searchParams.get('t') === TOKEN ? 200 : 401});
    }})};
  const storage = {get: async key => structuredClone(store.get(key)), put: async (key, value) => { store.set(key, structuredClone(value)); }, setAlarm: async ms => { store.set('alarm', ms); }, deleteAlarm: async () => { store.delete('alarm'); }};
  const Held = heldForm(class { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }, {now: () => at.ms, answerMs: 50, log: line => lines.push(line)});
  const wake = () => new Held({container: box, storage, blockConcurrencyWhile: fn => fn()}, {});
  const w = {at, box, store, log, lines, held: wake(), deploy() { box.images.base = `image@sha256:${Math.random()}`; w.held = wake(); }};
  w.call = path => w.held.fetch(new Request(`http://container${path}`, {method: 'POST'}));
  w.run = () => w.held.fetch(new Request('http://container/run', {method: 'POST', body: JSON.stringify({token: TOKEN, site: 's'})}));
  w.look = async () => { at.ms = store.get('alarm'); store.delete('alarm'); await w.held.alarm(); };   // the runtime fires the alarm at its time
  return w;
}

test('a deploy every hour for a day: the same page stays, and at 24 hours the server goes', async () => {
  const w = world();
  assert.equal((await w.run()).status, 202);
  const started = w.at.ms;
  let looks = 0;
  while (w.box.running) { if (looks++ % 6 === 0) w.deploy(); await w.look(); assert.ok(looks < 200, 'it ends by itself'); }
  assert.equal(w.at.ms - started, HOLD_MS, 'at its time, not later');
  assert.equal(w.log.filter(([what]) => what === 'start').length, 1, 'one server for the whole day');
  assert.equal(w.log.some(([what]) => what === 'signal'), false, 'a new image asks nothing to stop');
  const record = await w.held.report();
  assert.deepEqual([record.ended, record.last, w.store.has('alarm')], ['time', {pages: 1, same: 1, whole: 1}, false]);
});

test('each deploy gives the idle time back, longer than two looks apart: a form is never dropped between them, and an alarm that stopped ends the cost within the hour', async () => {
  const w = world();
  await w.run();
  const before = w.log.length;
  w.deploy();
  assert.deepEqual(w.log.slice(before), [['idle', IDLE_MS]]);
  assert.ok(IDLE_MS > 2 * CHECK_MS && IDLE_MS <= 3600_000);
});

test('a run is begun once: a second message starts no second server, not even after the form ended', async () => {
  const w = world();
  await w.run();
  assert.equal((await w.run()).status, 409);
  await w.call(`/close?t=${TOKEN}`);
  assert.equal((await w.run()).status, 409);
  assert.equal(w.log.filter(([what]) => what === 'start').length, 1);
});

test('closing takes the night\'s token: a wrong one closes nothing, the right one ends the server, and later calls say gone and wake nothing', async () => {
  const w = world();
  await w.run();
  assert.equal((await w.call('/close?t=wrong')).status, 401);
  assert.equal(w.box.running, true);
  assert.equal((await w.call(`/close?t=${TOKEN}`)).status, 200);
  assert.deepEqual([w.box.running, (await w.held.report()).ended], [false, 'closed']);
  assert.equal((await w.call(`/handoff?t=${TOKEN}`)).status, 410);
  assert.equal(w.box.running, false);
});

test('why a form ended is told: its server stopped by itself, nothing was filled, the run failed; a page that loaded again or lost an answer is seen', async () => {
  const lost = world(); await lost.run(); lost.box.running = false; await lost.look();
  assert.equal((await lost.held.report()).ended, 'lost');
  const asked = world(); await asked.run(); asked.box.running = false;
  assert.deepEqual([(await asked.call('/state')).status, (await asked.held.report()).ended], [410, 'lost'], 'also when the person asks before the next look');
  for (const [state, why] of [['held', 'empty'], ['failed', 'failed']]) {
    const w = world(); await w.run(); w.box.pages = []; w.box.state = 'running'; await w.look();
    assert.equal(w.box.running, true, 'still filling: it stays');
    w.box.state = state; await w.look();
    assert.deepEqual([w.box.running, (await w.held.report()).ended], [false, why]);
  }
  const refused = world({runStatus: 400});
  await assert.rejects(refused.run(), /refused/);
  assert.deepEqual([refused.box.running, (await refused.held.report()).ended], [false, 'failed'], 'no server stays up that nobody looks after');
  assert.deepEqual(compare([{opened: 1, filled: 4}, {opened: 2, filled: 4}, {opened: 3, filled: 4}], [{opened: 1, filled: 5}, {opened: 2, filled: 3}, {opened: 9, filled: 4}]), {pages: 3, same: 2, whole: 1});
});

// Codex on jobadabra-web #783: the look wrote its old record over the end, so a closed form read as open, then as lost.
test('a close while a look waits for the page: the form stays closed, with its own word, and nothing looks again', async () => {
  const w = world(), port = w.box.getTcpPort();
  await w.run();
  let asked, answer;
  const waiting = new Promise(done => { asked = done; }), gate = new Promise(done => { answer = done; });
  w.box.getTcpPort = () => ({fetch: async request => { if (!new URL(request.url).searchParams.has('pages')) return port.fetch(request); const reply = await port.fetch(request); asked(); await gate; return reply; }});
  const look = w.look();
  await waiting;
  await w.call(`/close?t=${TOKEN}`);
  answer(); await look;
  assert.deepEqual([(await w.held.report()).ended, w.box.running, w.store.has('alarm')], ['closed', false, false]);
});

// The class of Codex's note on jobadabra-web #783 (a close that is never answered), one level down.
test('a server that freezes: the look is noted and comes back, the day still ends, and a close ends it without its answer', {timeout: 5000}, async () => {
  const freeze = w => { w.box.getTcpPort = () => ({fetch: () => new Promise(() => {})}); };
  const w = world(); await w.run(); freeze(w); await w.look();
  assert.deepEqual([(await w.held.report()).silent, w.store.has('alarm')], [1, true]);
  w.at.ms += HOLD_MS; w.store.set('alarm', w.at.ms); await w.look();
  assert.deepEqual([(await w.held.report()).ended, w.box.running], ['time', false]);
  const closed = world(); await closed.run(); freeze(closed);
  assert.equal((await closed.call(`/close?t=${TOKEN}`)).status, 200);
  assert.deepEqual([(await closed.held.report()).ended, closed.box.running], ['closed', false]);
});

// Codex on jobadabra-web #783: the close left no trace, so the message that came later started a server nobody would close.
test('a close that comes before the start: the late start opens no server', async () => {
  const w = world();
  assert.equal((await w.call(`/close?t=${TOKEN}`)).status, 410);
  assert.equal((await w.run()).status, 409);
  assert.deepEqual([w.box.running, (await w.held.report()).ended, w.store.has('alarm')], [false, 'closed', false]);
});

test('a server is never left with nobody looking: a deploy in the middle of its start, and a stop that failed', async () => {
  const w = world(), port = w.box.getTcpPort;
  w.box.getTcpPort = () => ({fetch: () => new Promise(() => {})});
  w.run().catch(() => {});
  while (!w.box.running) await new Promise(resolve => { setImmediate(resolve); });
  assert.equal(w.store.get('alarm'), w.at.ms + CHECK_MS, 'looked after from its start');
  w.deploy();
  w.box.getTcpPort = port; w.box.state = 'starting'; w.box.pages = [];
  await w.look();
  assert.equal(w.store.has('alarm'), true);
  const stuck = world(), destroy = stuck.box.destroy;
  await stuck.run();
  stuck.box.destroy = async () => { throw new Error('busy'); };
  await stuck.call(`/close?t=${TOKEN}`);
  assert.deepEqual([(await stuck.held.report()).ended, stuck.box.running], ['closed', true]);
  stuck.box.destroy = destroy;
  await stuck.look();
  assert.deepEqual([stuck.box.running, stuck.store.has('alarm'), (await stuck.held.report()).ended], [false, false, 'closed']);
});

test('one look without an answer only is noted: a busy page is not a lost one', async () => {
  const w = world();
  await w.run(); await w.look();
  w.box.answers = false; await w.look();
  const record = await w.held.report();
  assert.deepEqual([w.box.running, record.silent, record.checks, record.last.same], [true, 1, 2, 1]);
});

test('the record and the log hold times, counts and one word: never the token', async () => {
  const w = world();
  await w.run(); await w.look(); await w.call(`/close?t=${TOKEN}`);
  const text = JSON.stringify([[...w.store], w.lines]);
  assert.equal(text.includes('secret') || text.includes('RR1'), false, text);
  assert.deepEqual(Object.keys(await w.held.report()).sort(), ['began', 'checkedAt', 'checks', 'ended', 'endedAt', 'first', 'last', 'until']);
});

test('the queue message decides: only `hold: true` goes to the held forms, anything else to the nights', async () => {
  const went = [], ack = () => {};
  await consume({messages: [{body: {batch: 'a', hold: true}, ack}, {body: {batch: 'b'}, ack}, {body: {batch: 'c', hold: 'yes'}, ack}]}, (night, hold) => ({fetch: async () => { went.push([night, hold]); return new Response('{}'); }}));
  assert.deepEqual(went, [['a', true], ['b', false], ['c', false]]);
});

// Coordinator 27, 21 Dec 2026: "a failure of the hold never touches normal Always on fills".
test('a fault of the held forms leaves the nights alone: no record is read as none, a silent one is not waited for, and a hold that cannot start stops no other message', async () => {
  const said = [], failed = why => said.push(why);
  assert.equal(await recordOf(async () => ({began: 1}), {failed}).then(record => record.began), 1);
  assert.deepEqual([await recordOf(async () => { throw new Error('no such object'); }, {failed}), await recordOf(() => { throw new Error('no binding'); }, {failed}), await recordOf(() => new Promise(() => {}), {ms: 5, failed})], [null, null, null]);
  assert.deepEqual(said, ['no such object', 'no binding', 'no answer']);
  const acked = [], night = (id, hold) => ({body: {batch: id, ...(hold ? {hold} : {})}, ack: () => acked.push(id)});
  const done = await consume({messages: [night('held', true), night('normal')]}, (_, hold) => { if (hold) throw new Error('the new server type is broken'); return {fetch: async () => new Response('{}', {status: 202})}; }, {error() {}});
  assert.deepEqual([done, acked.sort()], [{ok: 1, failed: 1}, ['held', 'normal']]);
  const worker = readFileSync(new URL('../../../../workers/ready-runner/worker.js', import.meta.url), 'utf8');
  assert.match(worker, /const record = await recordOf\(async \(\) => heldOf\(env, night\)\.report\(\)\);/, 'the runner asks through it');
  assert.match(worker, /if \(path === 'close' && url\.searchParams\.get\('hold'\)\) return heldOf\(env, night\)\.fetch\(call\);[^\n]*\n\s*const record = /, 'the close of a held run asks its own server, before any look');
  assert.match(worker, /if \(record && !record\.ended\) return heldOf/, 'a run filled again after its hold is reached in its new server');
});

test('the config: a policy whose deploys leave running servers alone, on staging too, and a day\'s price that covers the time', () => {
  const config = readConfig(readFileSync(new URL('../../../../workers/ready-runner/wrangler.jsonc', import.meta.url), 'utf8')), held = one => one.containers.find(each => each.class_name === 'Held');
  for (const one of [config, stagingConfig(config, 'apply')]) assert.deepEqual(Object.keys(held(one)).sort(), ['class_name', 'images', 'scheduling_policy'], 'this policy refuses every other setting');
  assert.equal(held(config).scheduling_policy, 'durable_object');
  assert.ok(config.migrations.some(step => step.new_sqlite_classes.includes('Held')) && config.durable_objects.bindings.some(each => each.name === 'HELD' && each.class_name === 'Held'));
  assert.equal(HOLD_MICRO, HOLD_MS / 1000 * MICRO_PER_SECOND);
  assert.equal(INSTANCE.memoryMib, 4096);
  assert.equal(INSTANCE.vcpu, config.containers.find(each => each.class_name === 'Browser').instance_type.vcpu, 'a held form is filled in its own server: as fast as a night\'s');
});
