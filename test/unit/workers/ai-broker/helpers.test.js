// Claude-only helper containers: the broker's horizontal scale-up (lib/helpers.mjs, ClaudeHelper in worker.js; owner, 12 Dec 2026: "Horizontal for Claude (Recommended)").
// Fakes only: the main container and the helpers are promises the test releases; ctx.container is a recording stand-in for Cloudflare's runtime. No provider is called.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {day, body, success, harness, ClaudeHelper, PARALLEL} from './harness.mjs';
import {helperPool, HELPERS, HELPER_PARALLEL} from '../../../../workers/ai-broker/lib/helpers.mjs';
import {INSTANCE, SLEEP_MS} from '../../../../workers/ai-broker/lib/do-container.mjs';

const config = JSON.parse(readFileSync(new URL('../../../../workers/ai-broker/wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
const claudeOk = where => new Response(JSON.stringify({reply: `claude ok in ${where}`, tokens: {input: 5, output: 3}, ms: 7}));
const until = async condition => { for (let i = 0; i < 4000 && !condition(); i++) await new Promise(resolve => setImmediate(resolve)); assert.ok(condition(), 'the state the test waits for never came'); };
const claudeCall = broker => broker.call('pr', {...body, search: true, engine: 'claude', only: true});   // pinned to Claude
const codexCall = broker => broker.call('pr', {...body});

// A broker with helpers: every container call (main or helper) is held until the test lets them all go; `seen` records where each went.
async function setup(t, {helpers = true} = {}) {
  t.mock.method(Date, 'now', () => day);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ok: true}));
  const held = [], seen = {main: [], helpers: []};
  const hold = () => new Promise(resolve => held.push(resolve));
  const CLAUDE_HELPERS = {getByName: name => ({fetch: async (url, init) => { seen.helpers.push([name, new URL(url).pathname, JSON.parse(init.body).prompt]); await hold(); return claudeOk(name); }})};
  const env = {...config.vars, ENGINE: 'codex', CLAUDE_CODE_OAUTH_TOKEN: 'fixture-not-a-token', ...(helpers ? {CLAUDE_HELPERS} : {})};
  const made = harness(undefined, env);
  made.broker.containerFetch = async url => { const path = new URL(url).pathname; seen.main.push(path); await hold(); return path === '/claude' ? claudeOk('main') : success(); };
  await made.storage.put('limits', {usedPercent: 10, resetsAt: day / 1000 + 3600});
  const letGo = async () => { for (let i = 0; i < 400; i++) { while (held.length) held.shift()(); await new Promise(resolve => setImmediate(resolve)); } };
  return {...made, seen, held, letGo};
}

test('the pool sends a call to the lowest helper with room, so a burst wakes as few helpers as it needs; past every slot a call waits in line', async () => {
  const pool = helperPool(3, 2), got = [];
  for (let i = 0; i < 6; i++) got.push(await pool.acquire('scheduled'));
  assert.deepEqual(got.map(g => g.helper), [0, 0, 1, 1, 2, 2]);
  const late = pool.acquire('scheduled');
  assert.deepEqual(pool.stats().waiting, {pr: 0, scheduled: 1}, 'the seventh waits');
  got[2].release(); got[2].release();   // twice: freed once
  assert.equal((await late).helper, 1, 'it takes the freed slot of helper 1');
  assert.deepEqual(pool.stats().each, [2, 2, 2]);
  assert.deepEqual([HELPERS, HELPER_PARALLEL], [3, 12], 'up to 3 helpers of 12 calls: 12 + 36 = 48 calls, 16 GiB in all at most');
});

test('Claude takes at most the main slots Codex cannot use (12 - 8 = 4); the next Claude calls run at once in a helper, not in line', async t => {
  const {broker, seen, letGo} = await setup(t);
  const main = Array.from({length: PARALLEL - 8}, () => claudeCall(broker));
  await until(() => seen.main.length === PARALLEL - 8);
  const extra = Array.from({length: HELPER_PARALLEL + 1}, () => claudeCall(broker));
  await until(() => seen.helpers.length === HELPER_PARALLEL + 1);
  assert.deepEqual(broker.gate.stats(), {slots: PARALLEL, active: PARALLEL - 8, waiting: {pr: 0, scheduled: 0}}, 'nobody waits on the main gate, and 8 slots stay for Codex');
  assert.deepEqual(broker.helpers.stats().each, [HELPER_PARALLEL, 1, 0], 'helper 0 fills first, then helper 1');
  assert.deepEqual([...new Set(seen.helpers.map(([name, path]) => `${name} ${path}`))], ['claude-0 /claude', 'claude-1 /claude']);
  assert.deepEqual((await (await broker.health()).json()).helpers.each, [HELPER_PARALLEL, 1, 0], '/health shows each helper');
  await letGo();
  const replies = await Promise.all([...main, ...extra]);
  assert.deepEqual([...new Set(replies.map(r => r.status))], [200]);
  assert.match((await replies.at(-1).json()).reply, /claude ok in claude-1/);
  assert.deepEqual([broker.gate.stats().active, broker.helpers.stats().active], [0, 0], 'every slot is given back');
});

test('Codex never leaves the main container (its login), and Claude calls in helpers leave it room: 8 Codex calls after 20 Claude ones all start at once', async t => {
  const {broker, seen, held, letGo} = await setup(t);
  const claude = Array.from({length: 20}, () => claudeCall(broker));
  await until(() => held.length === 20);
  const codex = Array.from({length: 8}, () => codexCall(broker));
  await until(() => held.length === 28);
  assert.equal(seen.main.filter(path => path === '/call').length, 8, 'every Codex call runs in the main container at once');
  assert.ok(!seen.helpers.some(([, path]) => path !== '/claude'), 'a helper gets Claude calls only');
  assert.equal(broker.gate.stats().waiting.pr, 0);
  await letGo();
  assert.deepEqual([...new Set((await Promise.all([...claude, ...codex])).map(r => r.status))], [200]);
});

test('without the CLAUDE_HELPERS binding a Claude call waits on the main gate as before', async t => {
  const {broker, seen, letGo} = await setup(t, {helpers: false});
  const main = Array.from({length: PARALLEL + 1}, () => claudeCall(broker));   // all 12 slots: without helpers Claude may take them all
  await until(() => broker.gate.stats().waiting.pr === 1);
  assert.equal(seen.helpers.length, 0);
  await letGo();
  await Promise.all(main);
});

test('burst: 40 Claude calls and 8 Codex calls at once are all answered; no container ever runs more than its 12, Codex only in the main one', async t => {
  const {broker, seen, held, letGo} = await setup(t);
  const peak = {main: 0, helpers: [0, 0, 0]};
  const watch = () => { peak.main = Math.max(peak.main, broker.gate.stats().active); broker.helpers.stats().each.forEach((n, i) => { peak.helpers[i] = Math.max(peak.helpers[i], n); }); };
  const calls = [...Array.from({length: 8}, () => codexCall(broker)), ...Array.from({length: 40}, () => claudeCall(broker))];
  await until(() => held.length === 48 || (watch(), false));
  watch();
  await letGo();
  const replies = await Promise.all(calls);
  assert.deepEqual([...new Set(replies.map(r => r.status))], [200], 'every call answered');
  assert.ok(peak.main <= PARALLEL && peak.helpers.every(n => n <= HELPER_PARALLEL), `peaks ${JSON.stringify(peak)}`);
  assert.equal(seen.main.filter(path => path === '/call').length, 8, 'the 8 Codex calls ran in the main container');
  assert.equal(seen.helpers.length + seen.main.filter(path => path === '/claude').length, 40);
  assert.deepEqual(peak.helpers, [12, 12, 12], '40 Claude calls past 8 Codex: 4 in the main container, 36 in three helpers');
});

// Cloudflare's ctx.container for a helper, as in do-container.test.js.
function box() {
  const log = [];
  const fake = {
    running: false, images: {base: 'registry/ai-broker@sha256:new'}, log,
    start(options) { fake.running = true; log.push(['start', options]); },
    async interceptOutboundHttps(host) { log.push(['allow', host]); },
    async setInactivityTimeout(ms) { log.push(['sleep', ms]); },
    signal(n) { log.push(['signal', n]); },
    async destroy() { fake.running = false; log.push(['destroy']); },
    getTcpPort: () => ({fetch: async (url, init = {}) => { const path = new URL(url).pathname; log.push([path, init.body ?? null]); return path === '/health' ? Response.json({hasLogin: false}) : claudeOk('helper'); }}),
  };
  return fake;
}

test('a helper starts its own container on its first call: the broker\'s size, the Claude token only (no paid key, no Codex login ever sent), api.anthropic.com its only host, asleep 3 min after', async () => {
  const container = box(), values = new Map();
  const storage = {get: async key => values.get(key), put: async (key, value) => { values.set(key, value); }};
  const ctx = {storage, container, exports: {AllowHosts: 'entrypoint'}, blockConcurrencyWhile: fn => fn()};
  const helper = new ClaudeHelper(ctx, {CLAUDE_CODE_OAUTH_TOKEN: 'fixture-not-a-token', CLAUDE_API_KEY: 'fixture-paid-key'});
  const reply = await helper.fetch(new Request('http://helper/claude', {method: 'POST', body: '{"prompt":"x"}'}));
  assert.match((await reply.json()).reply, /claude ok in helper/);
  const [, options] = container.log.find(([what]) => what === 'start');
  assert.deepEqual(options, {image: 'registry/ai-broker@sha256:new', instance: INSTANCE, enableInternet: false, env: {CLAUDE_CODE_OAUTH_TOKEN: 'fixture-not-a-token'}});
  assert.deepEqual(container.log.filter(([what]) => what === 'allow').map(([, host]) => host), ['api.anthropic.com']);
  assert.ok(!container.log.some(([what]) => what === '/auth' || what === '/call'), 'no login and no Codex call ever reach a helper');
  assert.deepEqual(container.log.filter(([what]) => what === '/claude').map(([, sent]) => sent), ['{"prompt":"x"}']);
  assert.ok(container.log.some(([what, ms]) => what === 'sleep' && ms === SLEEP_MS));
  assert.equal((await helper.fetch(new Request('http://helper/call', {method: 'POST', body: '{}'}))).status, 404, 'a helper answers /claude only');
});

test('a helper\'s Claude plan runs out mid-call: the helper slot is given back and the paid key answers in the main container (it alone holds the key)', async t => {
  const {broker, seen, held, letGo} = await setup(t);
  broker.brokerEnv = {...broker.brokerEnv, CLAUDE_API_KEY: 'sk-ant-api03-FIXTURExNOTxAxKEYxAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'};
  broker.brokerEnv.CLAUDE_HELPERS = {getByName: name => ({fetch: async () => { seen.helpers.push([name]); return new Response(JSON.stringify({error: 'claude-limit', kind: 'out-of-quota'}), {status: 429}); }})};
  const main = Array.from({length: PARALLEL - 8}, () => claudeCall(broker));
  await until(() => held.length === PARALLEL - 8);
  const paid = claudeCall(broker);
  await until(() => seen.helpers.length === 1 && broker.helpers.stats().active === 0);
  assert.equal(broker.helpers.stats().active, 0, 'the helper slot went back before the paid call');
  await letGo();
  const reply = await paid;
  assert.equal(reply.status, 200);
  assert.equal(seen.main.filter(path => path === '/claude').length, PARALLEL - 8 + 1, 'the paid call ran in the main container');
  await Promise.all(main);
});
