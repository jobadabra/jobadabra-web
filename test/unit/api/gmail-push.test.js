// Guard: safety, privacy, money — without it an unsigned call could mark mailboxes changed, an address could reach our database, someone else's mailbox could be watched, or a loop could run up Truto calls (api/gmail-push.js).
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {view} from '../../../admin/gmail-push.js';
import * as push from '../../../api/gmail-push.js';
import {tokenFor} from '../../../shared/guard.js';

const ME = '11111111-2222-4333-8444-555555555555', OTHER = '99999999-2222-4333-8444-555555555555', SITE = 'https://www.jobadabra.top';
const TENANT = 't'.repeat(43), SECRET = 'webhook-secret', MIN = 60000;
const T0 = new Date('2026-12-24T08:00:00Z'), after = ms => new Date(T0.getTime() + ms);
let made = 0;
const newAccount = () => `acc-${String(++made).padStart(8, '0')}`;   // the Worker remembers an account's checked tenant for 15 minutes

function site(extra = {}) {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0188_gmail_push.sql', '0195_gmail_push_proof.sql']) db.exec(readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8'));
  db.exec('CREATE TABLE revoked (who TEXT PRIMARY KEY, reason TEXT, at TEXT); CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who))');
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => ({meta: {changes: Number(db.prepare(text).run(...args).changes)}}),
    all: async () => ({results: db.prepare(text).all(...args).map(row => ({...row}))}), first: async () => { const row = db.prepare(text).get(...args); return row ? {...row} : null; }});
  const env = {STATS: {prepare: text => statement(text)}, STATS_SALT: 'salt', TRUTO_API_TOKEN: 'truto-key', NOTIFY_SECRET: 'notify', READY_OWNER: ME, GMAIL_PUSH: 'owner', STATS_KEY: 'k3y', ...extra};
  const calls = [], answers = {}, told = [];
  const fetcher = async (url, init = {}) => {
    const path = url.replace('https://api.truto.one', '').split('?')[0], key = `${init.method} ${path}`;
    calls.push({key, url, body: init.body && JSON.parse(init.body)});
    const answer = answers[key] ?? (path === '/webhook' ? {id: 'wh-1', secret: SECRET} : path === '/proxy/watch' ? {historyId: '1000', expiration: '1'} : path === '/proxy/history' ? {historyId: '1000'} : path.startsWith('/integrated-account/acc') ? {tenant_id: TENANT} : {id: 'x'});
    return typeof answer === 'number' ? new Response('{}', {status: answer}) : new Response(JSON.stringify(answer));
  };
  const count = key => calls.filter(call => call.key === key).length;
  const tick = now => push.tick(env, {fetcher, now, tell: async (_, event, given) => { told.push(given); return {sent: true, via: 'switchboard'}; }});
  const app = async (method, body, {install = ME, now = T0, route = push.app} = {}) => {
    const response = await route(new Request(`${SITE}/api/gmail/push`, {method, headers: {'x-api-key': `JPF1.${install}.${await tokenFor(install, env, 'ai')}`}, body: body && JSON.stringify(body)}), env, fetcher, now);
    return {status: response.status, ...(await response.json())};
  };
  const event = async (payload, now, {secret = SECRET, name = 'record:updated', header} = {}) => {
    const body = JSON.stringify({id: 'e', event: name, payload}), mac = createHmac('sha256', secret).update(body).digest('base64url');
    return (await push.event(new Request(`${SITE}${push.EVENTS}`, {method: 'POST', body, headers: header === null ? {} : {'X-Truto-Signature': header || `format=sha256,v=${mac}`}}), env, now)).status;
  };
  const row = account => ({...db.prepare('SELECT * FROM gmail_push WHERE account = ?').get(account)});
  return {env, db, calls, answers, told, count, tick, app, event, row, fetcher};
}
const said = (account, history) => ({integrated_account_id: account, resource: 'emails/emails', records: [{email_address: 'alex@example.com', history_id: history}]});
/** Set up, the owner's mailbox registered and watched at T0 + 13 min. */
async function watched() {
  const w = site(), account = newAccount();
  assert.deepEqual(await push.setUp(w.env, w.fetcher, T0), {ok: true});
  assert.equal((await w.app('POST', {tenant: TENANT, account})).ok, true);
  await w.tick(after(5 * MIN)); await w.tick(after(10 * MIN)); await w.tick(after(15 * MIN));
  assert.ok(w.row(account).watched_at);
  return Object.assign(w, {account, start: Date.parse(w.row(account).watched_at) - T0.getTime()});
}

test('nothing is called at Truto before the owner pressed Set up, or while push is off', async () => {
  const w = site(), account = newAccount();
  await w.app('POST', {tenant: TENANT, account});
  w.calls.length = 0;
  assert.deepEqual(await w.tick(after(MIN)), {waiting: 'set up'});
  const off = site({GMAIL_PUSH: 'off'});
  assert.deepEqual(await off.tick(T0), {off: true});
  assert.deepEqual(await off.app('GET'), {status: 200, ok: true, on: false});
  assert.equal(w.calls.length + off.calls.length, 0);
});

test('Set up, then by itself: one webhook, the connection prepared, one watch on the inbox, again a day later', async () => {
  const w = await watched();
  assert.equal(w.count('POST /environment-unified-model'), 1);
  assert.deepEqual(w.calls.find(call => call.key === 'POST /webhook').body, {target_url: `${SITE}/api/gmail/push/event`, is_active: true, event_types: ['record:updated']});
  assert.ok(!JSON.stringify(w.db.prepare('SELECT * FROM gmail_push_setup').all()).includes(SECRET), 'the signing secret is kept encrypted');
  const watch = w.calls.find(call => call.key === 'POST /proxy/watch');
  assert.ok(watch.url.endsWith(`?integrated_account_id=${w.account}`) && watch.body.labelIds.join() === 'INBOX');
  await w.event(said(w.account, '1000'), after(w.start + 1000));
  for (let at = w.start + 5 * MIN; at < w.start + 22 * 60 * MIN; at += 30 * MIN) await w.tick(after(at));
  assert.deepEqual([w.count('POST /webhook'), w.count('POST /integrated-account/run-post-install-actions'), w.count('POST /proxy/watch')], [1, 1, 1]);
  await w.tick(after(w.start + 24 * 60 * MIN));
  assert.equal(w.count('POST /proxy/watch'), 2);
});

test('an event counts only with Truto\'s signature; a newer number is a change, a repeated or older one is not; no address is kept', async () => {
  const w = await watched(), at = w.start + MIN;
  for (const wrong of [{secret: 'other'}, {header: null}, {header: 'format=sha256,v='}, {header: 'format=sha256,v=%%%'}]) assert.equal(await w.event(said(w.account, '1005'), after(at), wrong), 401);
  assert.equal(w.row(w.account).history, '1000');
  assert.equal(await w.event(said(w.account, '1005'), after(at)), 200);
  assert.deepEqual([w.row(w.account).history, w.row(w.account).changed_at], ['1005', after(at).toISOString()]);
  await w.event(said(w.account, '1005'), after(at + MIN)); await w.event(said(w.account, '999'), after(at + 2 * MIN));
  assert.deepEqual([w.row(w.account).history, w.row(w.account).changed_at], ['1005', after(at).toISOString()], '999 is older than 1005, though it sorts after it as text');
  await w.event(said(w.account, 10001), after(at + 3 * MIN));
  assert.equal(w.row(w.account).history, '10001');
  assert.ok(!JSON.stringify(w.db.prepare('SELECT * FROM gmail_push').all()).includes('example.com'));
  assert.equal(await w.event(said('acc-unknown-1', '5'), after(at)), 200, 'an unknown mailbox is answered like a known one');
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM gmail_push').get().n, 1);
});

test('Truto\'s own example of a signature is accepted', async () => {
  const w = site(), body = '{"id":"3a0da6ba-b2d1-473f-957c-51f6825e3623","event":"integrated_account:created","payload":{"id":"79a39d69-e27e-49cb-b9a9-79f5eea7aa26"},"environment_id":"ac15abdc-b38e-47d0-97a2-69194017c177","created_at":"2023-06-16T09:21:22.369Z","webhook_id":"077ec306-5756-43fa-9a06-0cc0da4eabe0"}';
  const {seal} = await import('../../../shared/notify-vault.js');
  w.db.prepare("INSERT INTO gmail_push_setup (name, secret, at) VALUES ('webhook', ?, 'x')").run(await seal(w.env, '6e17561c-a20c-44ce-b8b5-caff0bf786fe'));
  const ask = v => push.event(new Request(`${SITE}${push.EVENTS}`, {method: 'POST', body, headers: {'X-Truto-Signature': `format=sha256,v=${v}`}}), w.env, T0);
  assert.equal((await ask('8dOQt0Y4aRvpRxnMh8qeHHNl_fPp1q-SnbKKXTWaWyk')).status, 200);
  assert.equal((await ask('9dOQt0Y4aRvpRxnMh8qeHHNl_fPp1q-SnbKKXTWaWyk')).status, 401);
});

test('only the owner\'s installation while push is "owner", and only with the mailbox\'s own tenant', async () => {
  const w = site(), account = newAccount();
  assert.deepEqual(await w.app('POST', {tenant: TENANT, account}, {install: OTHER}), {status: 200, ok: true, on: false});
  assert.equal(w.calls.length, 0, 'the other mailbox is not even asked about');
  assert.equal((await w.app('POST', {tenant: 'x'.repeat(43), account})).status, 404);
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM gmail_push').get().n, 0);
  w.db.prepare('INSERT INTO gmail_push (account, install, seen_at) VALUES (?, ?, ?)').run('acc-of-other', OTHER, T0.toISOString());
  await push.setUp(w.env, w.fetcher, T0);
  for (let i = 1; i < 6; i++) await w.tick(after(i * 5 * MIN));
  assert.ok(!w.calls.some(call => JSON.stringify(call).includes('acc-of-other')), 'a row of another installation is never touched');
  assert.equal((await push.app(new Request(`${SITE}/api/gmail/push`), w.env, w.fetcher, T0)).status, 401);
});

test('the app asks for what is new, at most 60 reads a day', async () => {
  const w = await watched(), now = after(w.start + MIN);
  w.answers['GET /proxy/history'] = {history: [{messagesAdded: [{message: {id: 'm1', labelIds: ['INBOX', 'CATEGORY_PROMOTIONS']}}]}], historyId: '1005'};
  const read = (body = {}, at = now) => w.app('POST', {tenant: TENANT, account: w.account, start: '1000', ...body}, {now: at, route: push.changes});
  assert.equal((await read()).history[0].messagesAdded[0].message.id, 'm1');
  assert.match(w.calls.at(-1).url, /startHistoryId=1000&historyTypes=messageAdded&labelId=INBOX$/);
  assert.equal((await read({start: '1&x=2'})).status, 400);
  for (let i = 1; i < push.READS_A_DAY; i++) assert.equal((await read()).status, 200);
  const before = w.count('GET /proxy/history');
  assert.deepEqual([(await read()).status, w.count('GET /proxy/history')], [429, before]);
  assert.equal((await read({}, after(w.start + 24 * 60 * MIN))).status, 200, 'the next day starts again');
  assert.equal((await w.app('POST', {tenant: TENANT, account: w.account, start: '1'}, {install: OTHER, route: push.changes})).status, 404);
});

const NEW_MAIL = {history: [{messagesAdded: [{message: {id: 'm9', labelIds: ['INBOX']}}]}], historyId: '1009'};
/** Ticks every 5 minutes from `from` to `to`, in minutes after the first watch. */
const run = async (w, from, to) => { for (let at = from; at <= to; at += 5) await w.tick(after(w.start + at * MIN)); };

test('a mailbox with no new mail is never an alarm, whatever its renewals get back; it is looked at now and then', async () => {
  const w = await watched();
  w.answers['GET /proxy/history'] = {historyId: '1002'};
  await run(w, 5, 3 * 24 * 60);
  assert.deepEqual(w.told, []);
  assert.ok(w.count('POST /proxy/watch') >= 3, 'renewed daily all along');
  const looks = w.calls.filter(call => call.key === 'GET /proxy/history');
  assert.ok(looks.length > 3 && looks.length <= 3 * 12 + 3, `at most one look in 2 hours, ${looks.length}`);
  assert.match(looks[0].url, /startHistoryId=1000&historyTypes=messageAdded&labelId=INBOX$/);
  assert.match(looks[1].url, /startHistoryId=1002&/, 'the next look starts where the last one ended');
  assert.equal(w.row(w.account).history, '1000', 'what the app compares is left alone');
  assert.equal((await w.app('GET', null, {now: after(w.start + 3 * 24 * 60 * MIN)})).working, false, 'the app is still not told that pushes arrive');
});

test('new mail that no push announced: the owner is told once, a renewal does not clear it, and only a push does', async () => {
  const w = await watched();
  w.answers['GET /proxy/history'] = NEW_MAIL;
  await run(w, 15, 15);
  assert.deepEqual(w.told, [], "its push may be on the way");
  await run(w, 20, 30);
  assert.deepEqual(w.told.map(each => each.state), ['broken']);
  assert.match(w.told[0].text, /1 with new mail that no push announced/);
  assert.ok(!w.told[0].text.includes(w.account) && !w.told[0].text.includes('m9'));
  assert.ok(!JSON.stringify(w.db.prepare('SELECT * FROM gmail_push').all()).includes('m9'), 'nothing of the mail is kept');
  await run(w, 35, 2 * 24 * 60);
  assert.deepEqual([w.told.length, w.count('GET /proxy/history')], [1, 1], 'no "works again" at a renewal, and no more reads once it is known');
  assert.equal((await w.app('GET', null, {now: after(w.start + 2 * 24 * 60 * MIN)})).working, false);
  await w.event(said(w.account, '1012'), after(w.start + 2 * 24 * 60 * MIN + MIN)); await run(w, 2 * 24 * 60 + 5, 2 * 24 * 60 + 5);
  assert.deepEqual(w.told.map(each => each.state), ['broken', 'ok']);
  assert.equal((await w.app('GET', null, {now: after(w.start + (2 * 24 * 60 + 5) * MIN)})).working, true);
});

test('a push that arrives shortly after the look found its mail raises nothing', async () => {
  const w = await watched();
  w.answers['GET /proxy/history'] = NEW_MAIL;
  await run(w, 15, 15);
  await w.event(said(w.account, '1009'), after(w.start + 17 * MIN));
  await run(w, 20, 60);
  assert.deepEqual(w.told, []);
});

test('a list that cannot be read, or has a shape we do not know, is told after 6 hours and not before', async () => {
  for (const answer of [500, 404, {id: 'x'}, {result: [{something: 'else'}]}]) {
    const w = await watched();
    w.answers['GET /proxy/history'] = answer;
    await run(w, 15, 15 + 5 * 60);
    assert.deepEqual(w.told, [], JSON.stringify(answer));
    assert.ok(w.count('GET /proxy/history') <= 6, 'tried again hourly, not every 5 minutes');
    await run(w, 15 + 5 * 60 + 5, 15 + 7 * 60);
    assert.deepEqual(w.told.map(each => each.state), ['broken']);
    assert.match(w.told[0].text, /1 that could not be checked/);
    w.answers['GET /proxy/history'] = {historyId: '1003'};
    await run(w, 15 + 7 * 60 + 5, 15 + 9 * 60);
    assert.deepEqual(w.told.map(each => each.state), ['broken', 'ok']);
  }
});

/** Set up and watched, by a watch that gave no change number. */
async function unnumbered(answers = {}) {
  const w = site(), account = newAccount();
  Object.assign(w.answers, {'POST /proxy/watch': {expiration: '1'}}, answers);
  await push.setUp(w.env, w.fetcher, T0);
  await w.app('POST', {tenant: TENANT, account});
  for (let at = 5; at <= 15; at += 5) await w.tick(after(at * MIN));
  return Object.assign(w, {account, start: Date.parse(w.row(account).watched_at) - T0.getTime()});
}
const newest = arrived => ({'GET /proxy/messages': {result: [{id: 'm1'}]}, 'GET /proxy/messages/m1': {id: 'm1', historyId: '2000', internalDate: String(arrived)}});

test('a watch that gave no change number: a quiet mailbox takes it from its newest mail, raises nothing, and is looked at from there', async () => {
  const w = await unnumbered(newest(T0.getTime() - 60 * MIN));
  w.answers['GET /proxy/history'] = {historyId: '2001'};
  await run(w, 5, 3 * 24 * 60);
  assert.deepEqual(w.told, []);
  assert.match(w.calls.find(call => call.key === 'GET /proxy/messages').url, /q=in%3Ainbox&limit=1$/);
  assert.match(w.calls.find(call => call.key === 'GET /proxy/messages/m1').url, /format=minimal$/);
  assert.match(w.calls.find(call => call.key === 'GET /proxy/history').url, /startHistoryId=2000&/);
  assert.equal(w.count('GET /proxy/messages'), 1, 'asked once: the number is kept');
  assert.ok(!JSON.stringify(w.db.prepare('SELECT * FROM gmail_push').all()).includes('m1'), 'nothing of the mail is kept');
  w.answers['GET /proxy/history'] = NEW_MAIL;
  await run(w, 3 * 24 * 60 + 5, 3 * 24 * 60 + 3 * 60);
  assert.deepEqual(w.told.map(each => each.state), ['broken'], 'mail that arrives later with no push is told');
});

test('a watch that gave no change number, and mail arrived after it with no push: told', async () => {
  const w = await unnumbered(newest(T0.getTime() + 20 * MIN));
  await run(w, 5, 30);
  assert.deepEqual(w.told.map(each => each.state), ['broken']);
  assert.match(w.told[0].text, /1 with new mail that no push announced/);
  await w.event(said(w.account, '2005'), after(w.start + 35 * MIN)); await run(w, 40, 40);
  assert.deepEqual(w.told.map(each => each.state), ['broken', 'ok']);
});

test('no change number can be had for a day: told once, in those words; a later number or push clears it', async () => {
  for (const clear of ['number', 'push']) {
    const w = await unnumbered({'GET /proxy/messages': {result: []}});
    await run(w, 5, 23 * 60);
    assert.deepEqual(w.told, [], 'not before a day');
    assert.ok(w.count('GET /proxy/messages') <= 13, 'asked every 2 hours at most');
    await run(w, 23 * 60 + 5, 3 * 24 * 60);
    assert.deepEqual(w.told.map(each => each.state), ['broken']);
    assert.match(w.told[0].text, /1 with no change number from Gmail to check from/);
    assert.equal(w.count('GET /proxy/history'), 0);
    if (clear === 'number') { delete w.answers['POST /proxy/watch']; await run(w, 3 * 24 * 60 + 5, 5 * 24 * 60); }
    else { await w.event(said(w.account, '3000'), after(w.start + 3 * 24 * 60 * MIN + MIN)); await run(w, 3 * 24 * 60 + 5, 3 * 24 * 60 + 10); }
    assert.deepEqual(w.told.map(each => each.state), ['broken', 'ok'], clear);
  }
});

test('a number that arrives just before the wait is over ends it without an alarm', async () => {
  const w = await unnumbered({'GET /proxy/messages': 500});
  await run(w, 5, 12 * 60);
  delete w.answers['POST /proxy/watch'];
  await run(w, 12 * 60 + 5, 3 * 24 * 60);
  assert.deepEqual(w.told, []);
});

test('the list in each shape Truto may hand it on', () => {
  const added = [{messagesAdded: [{message: {id: 'a'}}]}];
  for (const data of [{history: added, historyId: '7'}, {result: added}, {data: {history: added}}]) assert.equal(push.arrivedIn(data).mail, true);
  assert.deepEqual(push.arrivedIn({result: [], historyId: '7'}), {mail: false, history: '7'});
  assert.equal(push.arrivedIn({history: [], historyId: '7', next_cursor: 'p2'}).history, '', 'more pages: the number is not moved on');
  assert.equal(push.arrivedIn({ok: true}), null);
});

test('a renewal that fails is tried again an hour later, not every 5 minutes; a connection Truto no longer has is forgotten', async () => {
  const w = await watched();
  await w.event(said(w.account, '1001'), after(w.start + MIN));
  w.answers['POST /proxy/watch'] = 500;
  for (let i = 0; i < 12; i++) await w.tick(after(w.start + 24 * 60 * MIN + i * 5 * MIN));
  assert.equal(w.count('POST /proxy/watch'), 2);
  assert.deepEqual(w.told.map(each => each.state), ['broken']);
  w.answers['POST /proxy/watch'] = 404;
  await w.tick(after(w.start + 25 * 60 * MIN + 5 * MIN));
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM gmail_push').get().n, 0);
});

test('Gmail disconnected: the watch is stopped and the mailbox forgotten, also with push off or Truto down; so is a mailbox whose app is gone for two weeks', async () => {
  const w = await watched();
  w.env.GMAIL_PUSH = 'off'; w.answers['POST /proxy/watch/stop'] = 500;
  assert.equal((await w.app('DELETE')).removed, 1);
  assert.equal(w.count('POST /proxy/watch/stop'), 1);
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM gmail_push').get().n, 0);
  const gone = await watched();
  await gone.tick(after(15 * 24 * 60 * MIN));
  assert.deepEqual([gone.count('POST /proxy/watch/stop'), gone.db.prepare('SELECT COUNT(*) AS n FROM gmail_push').get().n], [1, 0]);
  const again = await watched(), second = newAccount();
  await again.app('POST', {tenant: TENANT, account: second});
  assert.deepEqual(again.db.prepare('SELECT account FROM gmail_push').all().map(row => row.account), [second], 'connected again: the connection before goes');
});

test('a webhook whose secret cannot be kept is deleted again', async () => {
  const w = site();
  await push.setUp(w.env, w.fetcher, T0);
  delete w.env.NOTIFY_SECRET;
  await assert.rejects(w.tick(after(6 * MIN)), /no-secret/);
  assert.equal(w.count('DELETE /webhook/wh-1'), 1);
  assert.equal((await push.setUp(w.env, w.fetcher, T0)).ok, false);
});

test('the page: the owner only, from the page itself; a refusal changes nothing', async () => {
  const w = site(), ask = (method, headers) => view(push)(new Request(`${SITE}/admin/operations/gmail-push`, {method, headers}), w.env, T0, w.fetcher), owner = {Cookie: 'jp_stats=k3y'};
  assert.equal((await ask('GET', {})).status, 404);
  assert.equal((await ask('POST', {Origin: SITE})).status, 404);
  assert.equal((await ask('POST', {...owner, Origin: 'https://evil.test'})).status, 404);
  assert.equal(w.calls.length, 0);
  assert.match(await (await ask('GET', owner)).text(), /Set up<\/button>/);
  w.answers['POST /environment-unified-model'] = 402;
  const refused = await ask('POST', {...owner, Origin: SITE});
  assert.equal(refused.status, 502);
  assert.match(await refused.text(), /Truto answered 402/);
  delete w.answers['POST /environment-unified-model'];
  assert.equal((await ask('POST', {...owner, Origin: SITE})).status, 303);
  assert.ok(!(await (await ask('GET', owner)).text()).includes('<button'));
});
