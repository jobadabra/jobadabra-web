// Guard: safety — the page of the one stop switch: only the owner, from this page, can press it, and a stop that did not reach every run says so.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {view} from '../../../admin/form-servers.js';

const URL_ = 'https://www.jobadabra.top/admin/operations/form-servers', OWNER = {Cookie: 'jp_stats=k3y'};
function world({failed = 0, breaks = false} = {}) {
  const w = {pressed: [], stopped: null};
  const servers = {stopAll: async () => { w.pressed.push('stop'); if (breaks) throw new Error('D1 is away'); w.stopped = {at: '2026-12-24T08:00:00Z', runs: 2, pressed: 1}; return {failed}; },
    startAgain: async () => { w.pressed.push('start'); w.stopped = null; return {}; }, stateOfAll: async () => ({stopped: w.stopped, now: {running: 1, waiting: 2, held: 3}, last: '2026-12-24T07:55:00Z'})};
  w.ask = async (method = 'GET', headers = OWNER, what = '') => {
    const reply = await view(servers)(new Request(URL_, {method, headers, body: method === 'POST' ? new URLSearchParams({do: what}) : undefined}), {STATS: {}, STATS_KEY: 'k3y'});
    return {status: reply.status, text: await reply.text()};
  };
  w.press = (what, origin = 'https://www.jobadabra.top') => w.ask('POST', {...OWNER, Origin: origin}, what);
  return w;
}

test('nobody but the owner sees it, and no other site can press it', async () => {
  const w = world();
  assert.equal((await w.ask('GET', {})).status, 404);
  assert.equal((await w.press('stop', 'https://evil.example')).status, 404);
  assert.equal((await w.press('')).status, 400);
  assert.deepEqual(w.pressed, []);
});

test('one press stops, one starts again; the page says which it is', async () => {
  const w = world();
  assert.match((await w.ask()).text, /Working[\s\S]*Stop everything now/);
  assert.equal((await w.press('stop')).status, 303);
  const after = (await w.ask()).text;
  assert.match(after, /Stopped for everyone since 2026-12-24 08:00 UTC\. 2 runs were ended[\s\S]*1 application<\/b> may already have been sent/);
  assert.doesNotMatch(after, /Stop everything now/);
  assert.equal((await w.press('start')).status, 303);
  assert.match((await w.ask()).text, /Working/);
  assert.deepEqual(w.pressed, ['stop', 'start']);
});

test('a stop that did not reach every run, or failed, is said and never looks done', async () => {
  const some = await world({failed: 1}).press('stop'), none = await world({breaks: true}).press('stop');
  assert.deepEqual([some.status, none.status], [502, 502]);
  assert.match(some.text, /1 run could not be ended yet/);
  assert.match(none.text, /Not everything was stopped\. Press again\./);
});
