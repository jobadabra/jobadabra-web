// The iPhone's Apply on a moved account, through the routes: one computer takes it, Undo until then, why not (shared/store/phone-apply.js).
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {phoneStore} from '../../../api/store-phone.js';
import {jobCode} from '../../../shared/store/phone-lists.js';
import {move} from '../../../api/store-move.js';
import {sync} from '../../../api/store-sync.js';
import {secretHash} from '../../../shared/device-token.js';
import {COUNTED} from '../../../shared/store/move.js';
import {yes, PHONE, phoneWorld, read, job, words, KEY} from './phone-world.js';

// A moved account with an allowed phone and two signed-in computers.
async function movedWorld() {
  const {env} = await phoneWorld();
  env.DEVICE_SIGNIN = 'owner';
  const token = n => `DT1.dev_${String(n).repeat(32)}.${String(n).repeat(64)}`, MAC = token(1), OTHER = token(4);
  for (const n of [1, 4]) env.STATS.db.prepare("INSERT INTO devices VALUES (?, 'acc_a', ?, 'mac', 'Demo Mac', 'x', 'x')").run(`dev_${String(n).repeat(32)}`, await secretHash(String(n).repeat(64)));
  await yes(env);
  const signed = async (route, who, method, path, body, ...more) => {
    const answer = await route(new Request(`https://x${path}`, {method, headers: {authorization: `Bearer ${who}`}, ...(body && {body: JSON.stringify(body)})}), env, ...more);
    return {status: answer.status, ...await answer.json()};
  };
  const moving = (what, extra = {}) => signed(move, MAC, 'POST', '/api/store/move', {do: what, moveId: 'move-aaaa', ...extra}, words);
  await moving('begin');
  await signed(sync, MAC, 'POST', '/api/store/sync', {ops: [...job(1), ...job(2, 'Kit ready')], move: 'move-aaaa'}, words);
  await moving('commit', {counts: {...Object.fromEntries(COUNTED.map(table => [table, 0])), matches: 2, applications: 1}});
  await signed(phoneStore, MAC, 'PUT', '/api/app/phone/store', {id: PHONE, allow: true}, new Date(), words);   // clock: relative, stamps by the real clock
  const code = await jobCode('https://jobs.example/1');
  const press = async (what, opId, of, job_ = code) => {
    const answer = await phoneStore(new Request('https://x/api/phone/act', {method: 'POST', headers: {authorization: `Bearer JPH1.${PHONE}.${KEY}`}, body: JSON.stringify({opId, job: job_, what, ...(of && {of})})}), env, new Date(), words);   // clock: relative, the routes stamp by the real clock
    return {status: answer.status, ...await answer.json()};
  };
  const mac = (body, who = MAC) => signed(phoneStore, who, body ? 'POST' : 'GET', '/api/app/phone/apply', body, new Date(), words);   // clock: relative, the routes stamp by the real clock
  const shown = async () => { const got = await read(env); return {canAsk: got.canAsk, ask: got.items.find(one => one.list === 'jobs' && one.id === code)?.ask}; };
  return {env, press, mac, shown, code, OTHER};
}

test('Apply on the iPhone waits in the account until one computer takes it, and a repeat changes nothing', async () => {
  const {press, mac, shown, code, OTHER} = await movedWorld();
  assert.equal((await shown()).canAsk, undefined, 'no computer has said it can: no button');
  assert.equal((await mac({ready: true})).status, 200);
  assert.deepEqual(await shown(), {canAsk: 1, ask: undefined});
  assert.equal((await press('apply', 'press-0001')).status, 200);
  assert.equal((await press('apply', 'press-0001')).status, 200);
  assert.equal((await press('apply', 'press-0002')).status, 200);
  const {asks} = await mac();
  assert.deepEqual([asks.length, asks[0].job, (await shown()).ask.state], [1, code, 'waiting']);
  const at = asks[0].at;
  assert.equal((await mac({claim: code, at})).mine, true);
  assert.equal((await mac({claim: code, at}, OTHER)).mine, false, 'the second computer does not start');
  assert.deepEqual((await mac(null, OTHER)).asks, []);
  assert.equal((await mac({claim: code, at})).mine, true, 'the same computer after a crash');
  assert.equal((await shown()).ask.state, 'taken');
  await mac({answer: code, at, result: 'done'}, OTHER);
  assert.equal((await shown()).ask.state, 'taken', 'only its computer answers');
  await mac({answer: code, at, result: 'done'});
  assert.equal((await shown()).ask, undefined);
});

test('Undo works until a computer takes the press, never after', async () => {
  const {press, mac, shown, code} = await movedWorld();
  await mac({ready: true});
  await press('apply', 'press-0001');
  assert.equal((await press('apply_undo', 'press-undo1', 'press-0001')).status, 200);
  assert.deepEqual([(await shown()).ask, (await mac()).asks], [undefined, []]);
  await press('apply', 'press-0001');
  assert.equal((await shown()).ask, undefined, 'a press sent again after its Undo asks nothing');
  await press('apply', 'press-0003');
  const [{at}] = (await mac()).asks;
  await mac({claim: code, at});
  const late = await press('apply_undo', 'press-undo2', 'press-0003');
  assert.deepEqual([late.status, late.error, (await shown()).ask.state], [409, 'sent', 'taken']);
});

test('a refused start says why and can be asked again; "later" puts it back', async () => {
  const {press, mac, shown, code} = await movedWorld();
  await mac({ready: true});
  await press('apply', 'press-0001');
  let [{at}] = (await mac()).asks;
  await mac({claim: code, at});
  await mac({answer: code, at, result: 'later'});
  assert.equal((await shown()).ask.state, 'waiting');
  await mac({answer: code, at, result: 'setup'});
  assert.deepEqual([(await shown()).ask.state, (await shown()).ask.why, (await mac()).asks], ['no', 'setup', []]);
  await press('apply', 'press-0004');
  assert.equal((await shown()).ask.state, 'waiting');
  assert.equal((await mac({answer: code, at: 'x', result: 'nonsense'})).status, 400);
  assert.equal((await press('apply', 'press-0005', undefined, 'ffffffff')).error, 'gone');
});
