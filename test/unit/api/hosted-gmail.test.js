// Gmail on Always on (api/hosted-gmail.js): the Truto connection is kept sealed only while the switch is on, a DELETE or "Delete everything" removes it at once, the cloud run
// reads only through the app's relay with its run token, and neither the tenant nor any mail is kept, logged or answered back.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {tokenFor} from '../../../shared/guard.js';
import {schedule, startRun} from '../../../shared/hosted.js';
import {own} from '../../../api/hosted-state.js';
import {cloudRead, connection, decisions, forRun, sweepDecisions} from '../../../api/hosted-gmail.js';

const sql = file => readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8');
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0015_ai_calls.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_hosted.sql', '0130_hosted_test_checks.sql']) db.exec(sql(file));
  db.exec('CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who))');
  db.exec('CREATE TABLE IF NOT EXISTS revoked (who TEXT PRIMARY KEY, reason TEXT, at TEXT)');
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => { const r = db.prepare(text).run(...args); return {meta: {changes: Number(r.changes)}}; },
    all: async () => ({results: db.prepare(text).all(...args).map(r => ({...r}))}), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  return {db, prepare: text => statement(text)};
}
const r2 = () => { const m = new Map(); return {m, put: async (k, v) => { m.set(k, new Uint8Array(v)); }, get: async k => (m.has(k) ? {arrayBuffer: async () => m.get(k).buffer.slice(m.get(k).byteOffset, m.get(k).byteOffset + m.get(k).byteLength)} : null),
  head: async k => (m.has(k) ? {} : null), delete: async k => { m.delete(k); },
  list: async ({prefix = ''} = {}) => ({objects: [...m.keys()].filter(k => k.startsWith(prefix)).sort().map(key => ({key})), truncated: false})}; };   // R2's list, one page
const env = () => ({STATS: d1(), HOSTED_STATE: r2(), STATS_SALT: 'salt', HOSTED_KEK: 'kek-for-tests', HOSTED_ALWAYS_ON: 'on'});
const keyOf = async install => `JPF1.${install}.${await tokenFor(install, {STATS_SALT: 'salt'}, 'ai')}`;
const now = new Date('2026-10-16T10:00:00Z');
const req = (method, body, headers) => new Request('https://x/api/hosted/x', {method, headers, body});
async function setup() {
  const e = env();
  await schedule(new Request('https://x/s', {method: 'PUT', headers: {'x-api-key': await keyOf('install-aaaa1')}, body: JSON.stringify({on: true, email: 'a@example.com'})}), e, now);
  const run = await startRun(e, e.STATS.db.prepare('SELECT * FROM hosted_schedules').get(), now);
  return {e, run, headers: {authorization: `Bearer ${run.token}`}, app: {'x-api-key': await keyOf('install-aaaa1')}};
}


const TENANT = 'T'.repeat(40) + '-tenant-secret', ACCOUNT_ID = 'acct-1234-abcd';
const truto = calls => async (url, init) => {
  calls.push({url: String(url), method: init?.method || 'GET'});
  if (String(url).includes('/integrated-account/')) return Response.json({tenant_id: TENANT, context: {email: 'a@example.com'}});
  return Response.json({messages: [{id: '18c0ffee0000abcd'}], next_cursor: null});
};
const read = (headers, payload) => new Request('https://x/api/hosted/gmail/read', {method: 'POST', headers, body: JSON.stringify(payload)});

test('the switch on keeps the connection sealed; the cloud run reads its own Gmail through the relay; the tenant is never stored or answered in the clear', async () => {
  const {e, headers, app} = await setup();
  const logged = [], keep = console.log, keepError = console.error;
  console.log = (...line) => logged.push(line.join(' ')); console.error = (...line) => logged.push(line.join(' '));
  try {
    assert.equal((await connection(req('PUT', JSON.stringify({tenant: TENANT, account: ACCOUNT_ID}), app), e)).status, 200);
    const stored = new TextDecoder().decode([...e.HOSTED_STATE.m.entries()].find(([k]) => k.endsWith('/gmail.json'))[1]);
    assert.ok(!stored.includes(TENANT) && !stored.includes(ACCOUNT_ID), 'sealed at rest');
    const calls = [];
    const answer = await cloudRead(read(headers, {path: 'messages', params: {q: 'newer_than:2d from:greenhouse.io'}}), {...e, TRUTO_API_TOKEN: 'truto-key'}, truto(calls), now);
    assert.equal(answer.status, 200);
    const text = await answer.text();
    assert.match(text, /18c0ffee0000abcd/);
    assert.ok(!text.includes(TENANT));
    assert.ok(calls.some(c => c.url.includes(`/proxy/messages?integrated_account_id=${ACCOUNT_ID}`)));
    assert.ok(!logged.join('\n').includes(TENANT), 'no log carries the tenant');
  } finally { console.log = keep; console.error = keepError; }
});

test('only reads the relay allows (never a write), only with an open run token, and the install key cannot read', async () => {
  const {e, headers, app} = await setup();
  await connection(req('PUT', JSON.stringify({tenant: TENANT, account: ACCOUNT_ID}), app), e);
  const env2 = {...e, TRUTO_API_TOKEN: 'truto-key'}, calls = [];
  assert.equal((await cloudRead(read(headers, {path: 'messages/abc/modify', params: {}}), env2, truto(calls), now)).status, 400);
  assert.equal((await cloudRead(read(headers, {path: 'messages', params: {q: 'x', labelIds: 'INBOX'}}), env2, truto(calls), now)).status, 400);
  assert.equal((await cloudRead(read(app, {path: 'messages', params: {}}), env2, truto(calls), now)).status, 401);
  assert.equal(calls.length, 0, 'nothing reached Truto');
});

test('switch off (DELETE) or "Delete everything": the connection is gone at once and the cloud run reads nothing', async () => {
  const {e, headers, app} = await setup();
  const env2 = {...e, TRUTO_API_TOKEN: 'truto-key'}, calls = [];
  await connection(req('PUT', JSON.stringify({tenant: TENANT, account: ACCOUNT_ID}), app), e);
  assert.equal((await connection(req('DELETE', undefined, app), e)).status, 200);
  const off = await cloudRead(read(headers, {path: 'messages', params: {}}), env2, truto(calls), now);
  assert.equal(off.status, 404);
  assert.equal((await off.json()).off, true);
  await connection(req('PUT', JSON.stringify({tenant: TENANT, account: ACCOUNT_ID}), app), e);
  await own(req('DELETE', undefined, app), e);
  assert.ok(![...e.HOSTED_STATE.m.keys()].some(k => k.endsWith('/gmail.json')));
  assert.equal(calls.length, 0);
});

test('a connection that is not one is refused; a stranger\'s key is refused', async () => {
  const {e, app} = await setup();
  assert.equal((await connection(req('PUT', JSON.stringify({tenant: 'short', account: ACCOUNT_ID}), app), e)).status, 400);
  assert.equal((await connection(req('PUT', JSON.stringify({tenant: TENANT, account: 'x'}), app), e)).status, 400);
  assert.equal((await connection(req('PUT', JSON.stringify({tenant: TENANT, account: ACCOUNT_ID}), {'x-api-key': 'JPF1.nobody1.bad'}), e)).status, 401);
});

test('the cloud run reads the handled ids (never the tenant), posts decisions only (no mail text kept), and the Mac takes them; the switch off drops them', async () => {
  const {e, headers, app} = await setup();
  await connection(req('PUT', JSON.stringify({tenant: TENANT, account: ACCOUNT_ID, seen: ['18c0ffee0000abcd', 'not-an-id', 'aaaabbbbccccdddd']}), app), e);
  const got = await (await forRun(req('GET', undefined, headers), e, now)).json();
  assert.deepEqual(got, {ok: true, on: true, seen: ['18c0ffee0000abcd', 'aaaabbbbccccdddd']});
  const posted = {decisions: [{id: '1111222233334444', kind: 'Recruiter outreach', company: 'Zeta', summary: 'x'.repeat(500), body: 'MAIL-TEXT-SECRET', text: 'MAIL-TEXT-SECRET',
    lead: {title: 'Platform Engineer', is_opportunity: true, message: 'MAIL-TEXT-SECRET'}}, {id: 'nope'}]};
  assert.equal((await forRun(req('POST', JSON.stringify(posted), headers), e, now)).status, 200);
  const stored = new TextDecoder().decode([...e.HOSTED_STATE.m.entries()].find(([k]) => k.includes('/gmail-decisions/'))[1]);
  assert.ok(!stored.includes('Zeta'), 'sealed at rest');
  const taken = (await (await decisions(req('GET', undefined, app), e, now)).json()).decisions;
  assert.equal(taken.length, 1);
  assert.equal(taken[0].summary.length, 120);
  assert.ok(!JSON.stringify(taken).includes('MAIL-TEXT-SECRET'), 'no mail text is kept');
  assert.equal((await forRun(req('GET', undefined, app), e, now)).status, 401, 'the install key is not a run token');
  assert.equal((await decisions(req('GET', undefined, headers), e, now)).status, 401, 'a run token cannot take the decisions');
  await decisions(req('DELETE', JSON.stringify({ids: ['1111222233334444']}), app), e);
  assert.deepEqual((await (await decisions(req('GET', undefined, app), e, now)).json()).decisions, []);
  await forRun(req('POST', JSON.stringify(posted), headers), e, now);
  await connection(req('DELETE', undefined, app), e);
  assert.ok(![...e.HOSTED_STATE.m.keys()].some(k => k.includes('gmail')), 'the switch off drops the connection and every decision');
  assert.equal((await forRun(req('GET', undefined, headers), e, now)).status, 404);
});

test('a damaged or old-format connection gives a clear "reconnect Gmail" answer and is deleted, never a 500', async () => {
  const {e, headers, app} = await setup();
  const {write} = await import('../../../shared/hosted-storage.js');
  let key;
  for (const bad of ['not json', JSON.stringify({old: 'format'})]) {
    await connection(req('PUT', JSON.stringify({tenant: TENANT, account: ACCOUNT_ID}), app), e);
    [key] = [...e.HOSTED_STATE.m.keys()].filter(k => k.endsWith('/gmail.json'));
    await write(e, key.split('/')[1], 'gmail.json', new TextEncoder().encode(bad));
    const answer = await cloudRead(read(headers, {path: 'messages', params: {}}), {...e, TRUTO_API_TOKEN: 'k'}, truto([]), now);
    assert.equal(answer.status, 409);
    const said = await answer.json();
    assert.equal(said.reconnect, true);
    assert.match(said.error, /Read your Gmail/);
    assert.ok(!e.HOSTED_STATE.m.has(key), 'the bad value is gone');
  }
  e.HOSTED_STATE.m.set(key, new Uint8Array(40));   // cannot even be opened (wrong key or bytes)
  assert.equal((await forRun(req('GET', undefined, headers), e, now)).status, 409);
});

test('two cloud runs writing at once and the Mac taking decisions meanwhile lose none: one object per decision', async () => {
  const {e, headers, app} = await setup();
  await connection(req('PUT', JSON.stringify({tenant: TENANT, account: ACCOUNT_ID}), app), e);
  const post = ids => forRun(req('POST', JSON.stringify({decisions: ids.map(id => ({id, kind: 'Reply received', summary: 's'}))}), headers), e, now);
  await post(['1111111111111111']);
  // Run A and run B post together while the Mac DELETEs the one it applied.
  await Promise.all([post(['2222222222222222', '3333333333333333']), post(['4444444444444444']), decisions(req('DELETE', JSON.stringify({ids: ['1111111111111111']}), app), e)]);
  const left = (await (await decisions(req('GET', undefined, app), e, now)).json()).decisions.map(d => d.id).sort();
  assert.deepEqual(left, ['2222222222222222', '3333333333333333', '4444444444444444']);
  await own(req('DELETE', undefined, app), e);
  assert.ok(![...e.HOSTED_STATE.m.keys()].some(k => k.includes('gmail')), '"Delete everything" takes the decisions too');
});

test('the stored decisions never grow past the cap (the oldest go), and the first version\'s one-list object is removed by the switch off and "Delete everything"', async () => {
  const {e, headers, app} = await setup();
  await connection(req('PUT', JSON.stringify({tenant: TENANT, account: ACCOUNT_ID}), app), e);
  const {DECISIONS_MAX} = await import('../../../api/hosted-gmail.js');
  const id = n => n.toString(16).padStart(16, '0');
  for (const [later, from, count] of [[0, 1, DECISIONS_MAX], [60000, DECISIONS_MAX + 1, 3]]) {
    const body = JSON.stringify({decisions: Array.from({length: count}, (_, k) => ({id: id(from + k), kind: 'Other', summary: 's'}))});
    assert.equal((await forRun(req('POST', body, headers), e, new Date(now.getTime() + later))).status, 200);
  }
  const kept = [...e.HOSTED_STATE.m.keys()].filter(k => k.includes('/gmail-decisions/'));
  assert.equal(kept.length, DECISIONS_MAX);
  assert.ok(!kept.some(k => k.endsWith(`-${id(1)}`)), 'the oldest went');
  assert.ok(kept.some(k => k.endsWith(`-${id(DECISIONS_MAX + 3)}`)), 'the newest stayed');
  const {write} = await import('../../../shared/hosted-storage.js');
  const account = kept[0].split('/')[1];
  for (const wipeIt of [() => connection(req('DELETE', undefined, app), e), () => own(req('DELETE', undefined, app), e)]) {
    await write(e, account, 'gmail-decisions.json', new TextEncoder().encode('[{"id":"1111222233334444","company":"Zeta"}]'));
    await wipeIt();
    assert.ok(![...e.HOSTED_STATE.m.keys()].some(k => k.includes('gmail')), 'nothing of Gmail is left, the old one-list object included');
  }
});

test('a decision no Mac collects is removed within 30 days: by the daily sweep and by a read, for every account', async () => {
  const {e, headers, app} = await setup();
  await connection(req('PUT', JSON.stringify({tenant: TENANT, account: ACCOUNT_ID}), app), e);
  const day = 86400000, at = days => new Date(now.getTime() + days * day);
  const post = (id, when) => forRun(req('POST', JSON.stringify({decisions: [{id, kind: 'Reply received', summary: 's'}]}), headers), e, when);
  const kept = () => [...e.HOSTED_STATE.m.keys()].filter(k => k.includes('/gmail-decisions/')).map(k => k.slice(-16)).sort();
  await post('1111111111111111', now);
  await post('2222222222222222', new Date(now.getTime() + 60000));
  const account = [...e.HOSTED_STATE.m.keys()].find(k => k.endsWith('/gmail.json')).split('/')[1];
  e.HOSTED_STATE.m.set('hosted/another-account/gmail-decisions/20261001000000000-3333333333333333', new Uint8Array(40));
  e.HOSTED_STATE.m.set(`hosted/${account}/gmail-decisions.json`, new Uint8Array(40));
  assert.equal(await sweepDecisions(e, at(28)), 2, 'only the other account\'s old one and the first version\'s list, which carries no date');
  assert.deepEqual(kept(), ['1111111111111111', '2222222222222222']);
  const read30 = await (await decisions(req('GET', undefined, app), e, new Date(at(29).getTime() + 30000))).json();
  assert.deepEqual(read30.decisions.map(d => d.id), ['2222222222222222'], 'one past its age is never handed over');
  assert.deepEqual(kept(), ['2222222222222222']);
  assert.equal(await sweepDecisions(e, at(30)), 1);
  assert.deepEqual(kept(), []);
  assert.ok(e.HOSTED_STATE.m.has(`hosted/${account}/gmail.json`), 'the connection stays');
  assert.match(readFileSync(new URL('../../../workers/www/index.js', import.meta.url), 'utf8'), /hostedGmail\.sweepDecisions\(env\)/, 'the daily run calls the sweep');
});
