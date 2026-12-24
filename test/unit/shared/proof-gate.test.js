// Guard: safety, privacy — the one gate that asks for a computer's own secret (shared/proof-gate.js): without it a key alone opens what is personal, or an older app loses what it may keep.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {ROWS} from '../../../admin/api-list/index.js';
import {tokenFor} from '../../../shared/guard.js';
import {SECRET_HEADER, register} from '../../../shared/install-proof.js';
import {gate, kindOf} from '../../../shared/proof-gate.js';

const ROOT = new URL('../../../', import.meta.url), ID = '11111111-2222-4333-8444-555555555555', MINE = 'a1'.repeat(32), OTHER = 'b2'.repeat(32);
function env(mode) {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL('db/migrations/', ROOT)).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(`db/migrations/${file}`, ROOT), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => db.prepare(sql).run(...args), first: async () => db.prepare(sql).get(...args) ?? null});
  return {STATS: {prepare: sql => statement(sql)}, STATS_SALT: 'salt', PROOF_GATE: mode};
}
const ask = async (e, method, path, {secret, body, key} = {}) => new Request(`https://x${path}`, {method, body: body && JSON.stringify(body),
  headers: {...(key === '' ? {authorization: 'Bearer RR1.x.y'} : {'x-api-key': key ?? `JPF1.${ID}.${await tokenFor(ID, e, 'ai')}`}), ...(secret ? {[SECRET_HEADER]: secret} : {})}});
const said = async (e, ...args) => { const lines = [], no = await gate(await ask(e, ...args), e, line => lines.push(JSON.parse(line))); return {lines, code: no ? (await no.json()).code : 'on', status: no?.status}; };
const joined = async mode => { const e = env(mode); assert.equal((await register(await ask(e, 'POST', '/api/install-proof', {secret: MINE}), e)).status, 200); return e; };

test('a computer that never registered: our form servers refuse it, everything else goes on as before', async () => {
  const e = env('on');
  for (const path of ['/api/ready/batch', '/api/ready/state', '/api/ready/live', '/api/ready/video']) assert.deepEqual([(await said(e, 'GET', path)).status, (await said(e, 'GET', path)).code], [403, 'register'], path);
  for (const path of ['/api/ready/lock', '/api/ready/takeback', '/api/account/email', '/api/pro/status', '/api/hosted/schedule', '/api/feedback/replies']) assert.equal((await said(e, 'GET', path)).code, 'on', path);
});

test('a registered computer: the key alone, or another secret, opens nothing personal; its own secret opens all', async () => {
  const e = await joined('on');
  for (const [method, path] of [['PUT', '/api/account/email'], ['POST', '/api/account/email/join'], ['GET', '/api/pro/status'], ['GET', '/api/hosted/config'], ['DELETE', '/api/hosted/data'], ['POST', '/api/ready/lock'], ['GET', '/api/ready/state'], ['GET', '/api/feedback/replies'], ['GET', '/api/mail/presses']]) {
    assert.equal((await said(e, method, path)).code, 'register', path);
    assert.equal((await said(e, method, path, {secret: OTHER})).code, 'other-computer', path);
    assert.equal((await said(e, method, path, {secret: MINE})).code, 'on', path);
  }
});

test('turning off is never refused, and nothing else can come along with it', async () => {
  const e = await joined('on');
  for (const [method, path, body] of [['DELETE', '/api/ready/consent'], ['POST', '/api/ready/stop'], ['DELETE', '/api/hosted/gmail'], ['DELETE', '/api/hosted/phone-telegram'], ['DELETE', '/api/gmail/push'], ['PUT', '/api/hosted/schedule', {on: false}], ['PUT', '/api/ready/consent', {copy: 'no'}]])
    assert.equal((await said(e, method, path, {body})).code, 'on', path);
  for (const [path, body] of [['/api/hosted/schedule', {on: false, email: 'x@example.com'}], ['/api/hosted/schedule', {on: true}], ['/api/ready/consent', {copy: 'no', version: 1}], ['/api/ready/consent', {version: 1}]])
    assert.equal((await said(e, 'PUT', path, {body})).code, 'register', JSON.stringify(body));
  const request = await ask(e, 'PUT', '/api/hosted/schedule', {body: {on: false}});
  await gate(request, e, () => {});
  assert.deepEqual(await request.json(), {on: false}, 'the route still reads the body');
});

test('requests with a check of their own go on: a run\'s token, no key, a wrong key, an address that is not personal', async () => {
  const e = await joined('on');
  assert.equal((await said(e, 'POST', '/api/ready/result', {key: ''})).code, 'on');
  assert.equal((await said(e, 'POST', '/api/ready/batch', {key: `JPF1.${ID}.0000`})).code, 'on', 'its route answers 401');
  for (const path of ['/api/notify/email', '/api/trial/status', '/api/ai/v1/messages', '/api/install-proof', '/api/readyx', '/pricing']) assert.equal((await said(e, 'GET', path)).code, 'on', path);
});

test('"count" refuses nobody and writes one line without a key, a secret or an installation; "off" asks nothing; a store that fails never opens "on"', async () => {
  const e = await joined('count'), one = await said(e, 'GET', '/api/ready/form/secret-address', {secret: OTHER});
  assert.deepEqual([one.code, one.lines], ['on', [{kind: 'proof', method: 'GET', route: '/api/ready/form', group: 'servers', state: 'wrong', refused: false}]]);
  for (const mode of ['off', undefined, 'ON']) assert.deepEqual(await said({...e, PROOF_GATE: mode}, 'GET', '/api/ready/state'), {lines: [], code: 'on', status: undefined});
  const broken = mode => ({...e, PROOF_GATE: mode, STATS: {prepare: sql => { if (/install_proof/.test(sql)) throw new Error('down'); return e.STATS.prepare(sql); }}});
  assert.deepEqual([(await said(broken('on'), 'GET', '/api/ready/state')).status, (await said(broken('count'), 'GET', '/api/ready/state')).code], [503, 'on']);
});

test('the class: every address of the app that is about one person is in the gate, or is named here with its reason', () => {
  const open = {'/api/notify/email': 'the engine sends it too, without a secret', '/api/trial/status': 'the engine asks it too'};
  const personal = ROWS.filter(row => row.cls === 'app' && /^\/api\/(ready|hosted|account|pro|mail|notify|trial|feedback\/replies|gmail\/push)/.test(row.path)).map(row => row.path.replace(/\{.*$/, 'x'));
  assert.ok(personal.length > 25);
  assert.deepEqual([...new Set(personal)].filter(path => !kindOf(path) && !(path in open)), []);
});

test('the Worker asks the gate before its routes: "on" refuses there, "count" lets the route answer', async () => {
  const {default: worker} = await import('../../../workers/www/index.js'), ctx = {waitUntil: () => {}, passThroughOnException: () => {}};
  const status = async mode => { const e = await joined(mode); return (await worker.fetch(new Request('https://www.jobadabra.top/api/ready/state', {headers: (await ask(e, 'GET', '/api/ready/state')).headers}), e, ctx)).status; };
  assert.deepEqual([await status('on'), await status('count')], [403, 404], '404: Ready to send is off in this made-up site');
});
