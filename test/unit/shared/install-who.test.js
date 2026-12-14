// Guard: privacy — who an owner alert is about (shared/install-who.js, whoLine in shared/owner-cards.js): an address beside a technical report only when that app told the person, never in the stored copy.
// Without it an app whose words say "anonymous" would have its reports tied to an address. Real migrations, fake Telegram only.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import worker from '../../../workers/www/index.js';
import {tick as alwaysOnTick} from '../../../shared/always-on-alert.js';
import {tick as flowTick} from '../../../shared/flow-alert.js';
import {connect} from '../../../shared/notify.js';

const BOT = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw', NOW = new Date(), ago = minutes => new Date(NOW.getTime() - minutes * 60_000).toISOString();

async function world(t) {
  const db = new DatabaseSync(':memory:'), dir = new URL('../../../db/migrations/', import.meta.url), kept = new Map(), sends = [];
  t.after(() => db.close());
  for (const file of readdirSync(dir).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => ({meta: {changes: Number(db.prepare(sql).run(...args).changes)}}),
    all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args) ?? null});
  const fetcher = async (url, init) => {
    const method = /\/(\w+)$/.exec(url)?.[1], body = JSON.parse(init?.body || '{}');
    if (method === 'sendMessage') sends.push(body.text);
    return Response.json({ok: true, result: {sendMessage: {message_id: 1}, getMe: {username: 'a_bot'}, getChat: {title: 'x', id: body.chat_id}, getUpdates: [{message: {chat: {id: 777}}}]}[method] || {}});
  };
  const env = {STATS: {prepare: sql => statement(sql), batch: async list => Promise.all(list.map(item => item.run()))}, STATS_SALT: 'salt', STATS_KEY: 'k3y', NOTIFY_SECRET: 'vault', ASSETS: {fetch: () => new Response('asset')},
    WAITLIST: {get: async key => kept.get(key) ?? null, put: async (key, value) => { kept.set(key, value); }, delete: async key => { kept.delete(key); }}};
  await connect(env, 'engineering', BOT, '', fetcher, NOW);
  sends.length = 0;
  const account = (id, email, install) => {
    db.prepare('INSERT INTO pro_accounts (id, email_hash, email, created_at) VALUES (?, ?, ?, ?)').run(id, `hash-${id}`, email, ago(999));
    db.prepare('INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, ?, ?, ?)').run(install, id, ago(999), ago(9));
  };
  let n = 0;
  /** A Tailor CV of `install` that failed, through the real route; `more` is what its app adds to the report. */
  const failed = async (install, minutes, more = {}) => {
    const base = {kind: 'flow', install, version: '0.9.55', platform: 'win32', os: '10.0.26100', flow: 'tailor', attempt: String(++n).padStart(8, 'a'), at: ago(minutes), ...more};
    const response = await worker.fetch(new Request('https://www.jobadabra.top/report/telemetry', {method: 'POST', body: JSON.stringify({events: [{...base, act: 'start'}, {...base, act: 'end', outcome: 'failed', step: 'write', reason: 'failed', seconds: 9}]})}), env, {});
    assert.equal(response.status, 200);
  };
  const stored = () => db.prepare('SELECT text FROM notify_log').all().map(row => row.text || '').join('\n');
  return {db, env, sends, account, failed, stored, flow: () => flowTick(env, NOW, fetcher), search: () => alwaysOnTick(env, NOW, fetcher)};
}

test('Tailor CV is broken: the card names install, version and system; no address from an app that calls its reports anonymous', async t => {
  const w = await world(t);
  w.account('acc-ana', 'ana@example.com', '3f9a21bc-install');
  await w.failed('3f9a21bc-install', 5);
  await w.failed('3f9a21bc-install', 4, {mailTold: 'yes'});
  await w.flow();
  assert.equal(w.sends.length, 1);
  assert.match(w.sends[0], /👤 install 3f9a21bc · v0\.9\.55 · Windows 10\.0\.26100$/m);
  assert.doesNotMatch(w.sends[0], /@|e-mail/);
});

test('an app whose words told the person: the address is in the message, never in the stored copy or the alert state', async t => {
  const w = await world(t);
  w.account('acc-ana', 'ana@example.com', '3f9a21bc-install');
  w.account('acc-bo', 'bo@example.org', 'ab12cd34-install');
  await w.failed('3f9a21bc-install', 5, {mailTold: true});
  await w.failed('ab12cd34-install', 4, {mailTold: true, platform: 'darwin', os: '26.3', version: '0.9.55'});
  await w.failed('99999999-install', 6, {mailTold: true});
  await w.flow();
  assert.match(w.sends[0], /👤 install ab12cd34 · v0\.9\.55 · macOS 26\.3 · bo@example\.org\n👤 install 3f9a21bc · v0\.9\.55 · Windows 10\.0\.26100 · ana@example\.com · \+1 more/);
  assert.doesNotMatch(w.stored(), /@example/);
  assert.doesNotMatch(await w.env.WAITLIST.get('flow:alerts'), /@example/);
});

test('the two installs shown are those that failed last, also when one of them failed first too', async t => {
  const w = await world(t);
  for (const [install, minutes] of [['aaaa1111-install', 9], ['bbbb2222-install', 8], ['cccc3333-install', 7], ['aaaa1111-install', 6]]) await w.failed(install, minutes);
  await w.flow();
  assert.deepEqual([...w.sends[0].matchAll(/👤 install (\w+)/g)].map(found => found[1]), ['aaaa1111', 'cccc3333']);
});

test('a system or version that is not a plain word is left out: anybody can post a report', async t => {
  const w = await world(t);
  await w.failed('3f9a21bc-install', 5, {platform: 'constructor', os: '<b>x</b> y'});
  await w.flow();
  assert.match(w.sends[0], /👤 install 3f9a21bc · v0\.9\.55$/m);
});

test('a failed Always on search names its person: address, install, newest version and system; the stored copy has no address', async t => {
  const w = await world(t);
  w.account('acc-ana', 'ana@example.com', '3f9a21bc-install');
  w.db.prepare('INSERT INTO hosted_schedules (account, install, next_run_at, last_seen_at, created_at) VALUES (?, ?, ?, ?, ?)').run('acc-ana', '3f9a21bc-install', ago(0), ago(9), ago(999));
  await w.failed('3f9a21bc-install', 9, {version: '0.9.56'});
  await w.failed('3f9a21bc-install', 90);
  const run = (id, account) => w.db.prepare("INSERT INTO hosted_runs (id, account, slot, started_at, expires_at, finished_at, status) VALUES (?, ?, ?, ?, ?, ?, 'failed')").run(id, account, `slot-${id}`, ago(9), ago(1), ago(5));
  run('run_1', 'acc-ana'); run('run_2', 'acc-gone');
  await w.search();
  const [one, gone] = ['run_1', 'run_2'].map(id => w.sends.find(text => text.includes(id)));
  assert.match(one, /👤 install 3f9a21bc · v0\.9\.56 · Windows 10\.0\.26100 · ana@example\.com$/m);
  assert.doesNotMatch(gone, /👤|undefined/, 'an account that is gone still brings the alert');
  assert.doesNotMatch(w.stored(), /@example/);
});
