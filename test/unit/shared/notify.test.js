// The notification switchboard (shared/notify.js, notify-registry.js, notify-vault.js, notify-telegram.js): the registry, the sealed token, the owner's settings, every rule that decides
// whether an alert goes out (off, when, rate, channel), Change bot against a fake Telegram, and that no token or e-mail address leaks.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {ALERTS, CHANNELS, GROUPS, MODES, alertOf, alertsForJob, effective} from '../../../shared/notify-registry.js';
import {open, seal} from '../../../shared/notify-vault.js';
import {botOf, channelStatus, connect, notify, readSettings, recent, saveSetting, sendTest, stats, words} from '../../../shared/notify.js';
import {sourceZeroCard} from '../../../shared/owner-cards.js';
import {searchCard, sendOptions} from '../../../desktop/e2e/search-alert.mjs';

function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL('../../../db/migrations/', import.meta.url)).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => db.prepare(sql).run(...args), all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args)});
  return {db, prepare: sql => statement(sql)};
}
const TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw', NOW = new Date('2026-11-05T10:00:00Z');
const env = extra => ({STATS: d1(), NOTIFY_SECRET: 'vault-secret', ...extra});
// A fake Telegram: records every call; `chats` = the chats a bot can see; `down` makes sendMessage fail.
function telegram({down = false, updates = [{message: {chat: {id: 777}}}], webhook = false} = {}) {
  const calls = [];
  const fetcher = async (url, init) => {
    const [, token, method] = /bot([^/]+)\/(\w+)$/.exec(url), body = JSON.parse(init.body || '{}');
    calls.push({token, method, body});
    const reply = (ok, result, description) => new Response(JSON.stringify({ok, result, description}), {status: ok ? 200 : 400});
    if (method === 'getMe') return token === TOKEN || token.startsWith('9') ? reply(true, {username: 'jobadabra_ci_bot'}) : reply(false, null, 'Unauthorized');
    if (method === 'getChat') return reply(true, {title: 'Jobadabra CI', id: body.chat_id});
    if (method === 'getUpdates') return webhook ? new Response(JSON.stringify({ok: false, description: 'Conflict: can\'t use getUpdates while webhook is active'}), {status: 409}) : reply(true, updates);
    if (method === 'sendMessage') return down ? reply(false, null, `Bad Request: chat not found (${token})`) : reply(true, {message_id: 1});
    return reply(false, null, 'unknown');
  };
  return {calls, fetcher};
}
const withBot = async (e, channel = 'engineering') => { const tg = telegram(); assert.equal((await connect(e, channel, TOKEN, '', tg.fetcher, NOW)).ok, true); return tg; };

test('the registry: unique ids, a default mode its alert allows, a known group and channel, a workflow file only where it is a .yml', () => {
  assert.equal(new Set(ALERTS.map(alert => alert.id)).size, ALERTS.length);
  const groups = new Set(GROUPS.map(([id]) => id)), channels = new Set(CHANNELS.map(channel => channel.id));
  for (const alert of ALERTS) {
    assert.ok(alert.modes.includes(alert.mode) && alert.modes.every(mode => MODES[mode]), alert.id);
    assert.ok(groups.has(alert.group) && channels.has(alert.channel), alert.id);
    assert.ok(alert.jobs.every(file => /^(jobadabra-web\/)?[\w-]+\.yml$/.test(file)), alert.id);
    assert.ok(!/@/.test(alert.label), 'no address in a label');
  }
  assert.deepEqual(ALERTS.filter(alert => !alert.on).map(alert => alert.id).sort(), ['record-sites'], 'the owner\'s defaults: only the record-sites/watch list is off, the rest on (the build digest is on, once a day: owner, 12 Nov 2026, "Keep it, once a day")');
  assert.deepEqual(alertsForJob('e2e.yml').map(alert => alert.id), ['main-red', 'nightly-skipped']);
  assert.deepEqual(alertsForJob('schedules-snapshot.yml'), [], 'a job that sends nothing has no alert');
});

test('effective: the saved row over the defaults; a value the registry no longer allows falls back', () => {
  const alert = alertOf('main-red');
  assert.deepEqual([effective(alert).on, effective(alert).mode, effective(alert).channel], [true, 'changes', 'engineering']);
  assert.equal(effective(alert, {enabled: 0, mode: null, channel: null}).on, false);
  assert.equal(effective(alert, {enabled: null, mode: 'every', channel: 'marketing'}).mode, 'every');
  assert.equal(effective(alert, {mode: 'daily', channel: 'gone'}).mode, 'changes', 'daily is not a mode of main-red');
  assert.equal(effective(alert, {channel: 'gone'}).channel, 'engineering');
});

test('the vault: a sealed token opens only under its own secret, and never contains the token', async () => {
  const sealed = await seal({NOTIFY_SECRET: 'a'}, TOKEN);
  assert.ok(sealed.startsWith('v1.') && !sealed.includes(TOKEN) && !sealed.includes('AAHdq'));
  assert.equal(await open({NOTIFY_SECRET: 'a'}, sealed), TOKEN);
  assert.equal(await open({NOTIFY_SECRET: 'b'}, sealed), null);
  assert.equal(await open({}, sealed), null);
  assert.equal(await open({NOTIFY_SECRET: 'a'}, 'v1.x.y'), null);
  await assert.rejects(seal({}, TOKEN), /no-secret/);
});

test('settings: a change is kept, a value the alert does not allow is refused, an unknown alert too', async () => {
  const e = env();
  assert.equal(await saveSetting(e, 'beta-published', {enabled: false}, NOW), true);
  assert.equal(await saveSetting(e, 'beta-published', {channel: 'marketing'}, NOW), true);
  assert.deepEqual({...(await readSettings(e)).get('beta-published')}, {event: 'beta-published', enabled: 0, mode: null, channel: 'marketing'}, 'the second change kept the first');
  assert.equal(await saveSetting(e, 'beta-published', {mode: 'daily'}, NOW), false, 'beta-published has one mode');
  assert.equal(await saveSetting(e, 'beta-published', {channel: 'nope'}, NOW), false);
  assert.equal(await saveSetting(e, 'not-an-alert', {enabled: true}, NOW), false);
});

test('an event that is not in the registry cannot send; the sender gets a 400', async () => {
  const e = env(), tg = await withBot(e);
  const out = await notify(e, {event: 'made-up', text: 'x'}, {fetcher: tg.fetcher, now: NOW});
  assert.deepEqual([out.status, out.body.why], [400, 'unknown-event']);
  assert.equal(tg.calls.filter(call => call.method === 'sendMessage').length, 0);
});

test('an alert goes to its channel\'s bot with its link; off holds it back; a switched-back-on one sends again', async () => {
  const e = env(), tg = await withBot(e);
  const sent = await notify(e, {event: 'beta-published', text: 'Beta 0.9.1 is out', link: 'https://www.jobadabra.top/admin/agents/build-log'}, {fetcher: tg.fetcher, now: NOW});
  assert.deepEqual([sent.status, sent.body.ok, sent.body.sent, typeof sent.body.id], [200, true, true, 'number']);   // id = Telegram's message id (a sender replies to it)
  const call = tg.calls.find(item => item.method === 'sendMessage');
  assert.deepEqual([call.token, call.body.chat_id, call.body.text], [TOKEN, '777', 'Beta 0.9.1 is out\nhttps://www.jobadabra.top/admin/agents/build-log']);
  await saveSetting(e, 'beta-published', {enabled: false}, NOW);
  assert.deepEqual((await notify(e, {event: 'beta-published', text: 'again'}, {fetcher: tg.fetcher, now: NOW})).body, {ok: true, sent: false, why: 'off'});
  assert.equal(tg.calls.filter(item => item.method === 'sendMessage').length, 1);
  await saveSetting(e, 'beta-published', {enabled: true}, NOW);
  assert.equal((await notify(e, {event: 'beta-published', text: 'back'}, {fetcher: tg.fetcher, now: NOW})).body.sent, true);
});

test('when: "changes only" skips the same state, "only problems" skips an all-clear, "once a day" sends one a day, a rate ceiling holds the rest', async () => {
  const e = env(), tg = await withBot(e), sends = () => tg.calls.filter(item => item.method === 'sendMessage').length;
  const ask = (event, extra, at = NOW) => notify(e, {event, text: 't', ...extra}, {fetcher: tg.fetcher, now: at}).then(out => out.body.why || 'sent');
  assert.deepEqual([await ask('main-red', {state: 'red'}), await ask('main-red', {state: 'red'}), await ask('main-red', {state: 'green'}), await ask('main-red', {state: 'green'})], ['sent', 'same-state', 'sent', 'same-state']);
  await saveSetting(e, 'main-red', {mode: 'every'}, NOW);
  assert.deepEqual([await ask('main-red', {state: 'green'}), await ask('main-red', {state: 'green'})], ['sent', 'sent'], 'every time ignores the state');
  assert.deepEqual([await ask('chrome-store-failed', {level: 'ok'}), await ask('chrome-store-failed', {level: 'problem'}), await ask('chrome-store-failed', {})], ['not-a-problem', 'sent', 'sent']);
  const later = new Date(NOW.getTime() + 86400000);
  assert.deepEqual([await ask('ai-credit', {}), await ask('ai-credit', {}), await ask('ai-credit', {}, later)], ['sent', 'already-today', 'sent']);
  const before = sends();
  const results = []; for (let i = 0; i < 32; i++) results.push(await ask('sentry-issue', {}));
  assert.deepEqual([results.filter(item => item === 'sent').length, results.filter(item => item === 'rate').length, sends() - before], [30, 2, 30], 'Sentry: a ceiling of 30 an hour (the sender keeps its own 20 + one summary)');
});

test('fail-open: a channel without a bot, or Telegram refusing, answers 503 so the sender posts with its old bot; the sender\'s report is only counted', async () => {
  const e = env(), tg = telegram({down: true});
  const none = await notify(e, {event: 'signup-new', text: 'x'}, {fetcher: tg.fetcher, now: NOW});
  assert.deepEqual([none.status, none.body.why], [503, 'channel-not-connected'], 'Marketing has no bot yet');
  await connect(e, 'engineering', TOKEN, '777', telegram().fetcher, NOW);
  const refused = await notify(e, {event: 'beta-published', text: 'x'}, {fetcher: tg.fetcher, now: NOW});
  assert.equal(refused.status, 503);
  assert.ok(refused.body.why.startsWith('telegram:') && !JSON.stringify(refused.body).includes(TOKEN), 'the reason never carries the token');
  const told = await notify(e, {event: 'main-red', text: 'x', fallback: true}, {fetcher: tg.fetcher, now: NOW});
  assert.deepEqual([told.status, told.body.logged], [200, true]);
  const numbers = await stats(e, NOW);
  assert.equal(numbers.get('main-red').fallback, 1);
  assert.equal(numbers.get('beta-published'), undefined, 'a failed send is not a "last sent"');
});

test('Users keeps working on the Brain bot\'s own secrets until the owner changes it; Change bot then takes over', async () => {
  const e = env({BRAIN_BOT_TOKEN: '555555:BRAINBRAINBRAINBRAINBRAIN', BRAIN_CHAT_ID: '42'}), tg = telegram();
  assert.deepEqual([(await botOf(e, 'users')).source, await botOf(e, 'engineering')], ['secret', null]);
  assert.equal((await notify(e, {event: 'feedback-received', text: 'New feedback'}, {fetcher: tg.fetcher, now: NOW})).body.sent, true);
  assert.equal(tg.calls.at(-1).token, '555555:BRAINBRAINBRAINBRAINBRAIN');
  assert.equal((await connect(e, 'users', TOKEN, '', tg.fetcher, NOW)).ok, true);
  assert.equal((await botOf(e, 'users')).source, 'admin');
  await notify(e, {event: 'form-reported', text: 'x'}, {fetcher: tg.fetcher, now: NOW});
  assert.equal(tg.calls.at(-1).token, TOKEN);
});

test('Change bot: checks the token with Telegram, finds the chat, keeps the token sealed and shows the bot and chat read live', async () => {
  const e = env(), tg = telegram();
  assert.match((await connect(e, 'engineering', 'nope', '', tg.fetcher, NOW)).why, /not a bot token/);
  assert.match((await connect({...e, NOTIFY_SECRET: ''}, 'engineering', TOKEN, '', tg.fetcher, NOW)).why, /NOTIFY_SECRET/);
  assert.match((await connect(e, 'engineering', '8888888:ZZZZZZZZZZZZZZZZZZZZZZZZZ', '', tg.fetcher, NOW)).why, /did not accept/);
  assert.match((await connect(e, 'engineering', TOKEN, '', telegram({updates: []}).fetcher, NOW)).why, /send it any message/);
  assert.match((await connect(e, 'engineering', TOKEN, '', telegram({webhook: true}).fetcher, NOW)).why, /webhook.*chat id/);
  assert.deepEqual(await connect(e, 'engineering', TOKEN, '', tg.fetcher, NOW), {ok: true, name: '@jobadabra_ci_bot', title: 'Jobadabra CI'});
  const row = e.STATS.db.prepare('SELECT * FROM notify_channels').get();
  assert.ok(!JSON.stringify(row).includes('AAHdq') && row.chat_id === '777');
  assert.deepEqual({...await channelStatus(e, 'engineering', tg.fetcher)}, {connected: true, source: 'admin', live: true, name: '@jobadabra_ci_bot', title: 'Jobadabra CI', why: ''});
  const down = await channelStatus(e, 'engineering', async () => { throw new Error(`network down ${TOKEN}`); });
  assert.deepEqual([down.connected, down.live, down.name], [true, false, '@jobadabra_ci_bot'], 'Telegram not answering falls back to what was kept');
  assert.ok(!down.why.includes(TOKEN));
  assert.deepEqual(await channelStatus(e, 'marketing', tg.fetcher), {connected: false});
});

test('Send test reaches the chat and is not an alert\'s last sent', async () => {
  const e = env(), tg = await withBot(e);
  assert.equal((await sendTest(e, 'engineering', tg.fetcher, NOW)).ok, true);
  assert.match(tg.calls.at(-1).body.text, /Test from Admin/);
  assert.equal((await sendTest(e, 'marketing', tg.fetcher, NOW)).ok, false);
  assert.equal([...(await stats(e, NOW)).keys()].filter(key => alertOf(key)).length, 0);
});

test('the text never carries an e-mail address, is cut to Telegram\'s size, and a link must be https', () => {
  assert.equal(words('Feedback from ada@example.com about login', ''), 'Feedback from [e-mail] about login');
  assert.equal(words('x'.repeat(5000), '').length, 3500);
  assert.equal(words('hi', 'https://www.jobadabra.top/admin/x'), 'hi\nhttps://www.jobadabra.top/admin/x');
  assert.equal(words('hi', 'javascript:alert(1)'), 'hi');
});

test('only an alert marked for it may name an address, in the message only: the stored copy keeps it replaced', async () => {
  const e = env(), tg = await withBot(e, 'users');
  for (const event of ['feedback-received', 'email-added']) await notify(e, {event, text: 'install abc · ada@example.com · eve@example.org', address: 'ada@example.com'}, {fetcher: tg.fetcher, now: NOW});
  const said = tg.calls.map(call => call.body?.text).filter(text => /^install abc/.test(text || ''));
  assert.deepEqual(said, ['install abc · ada@example.com · [e-mail]', 'install abc · [e-mail] · [e-mail]']);
  assert.ok(e.STATS.db.prepare('SELECT text FROM notify_log').all().every(row => !/ada@|eve@/.test(row.text || '')));
});

test('last sent and the 7-day count come from the same log; older rows fall out of the week', async () => {
  const e = env(), tg = await withBot(e), day = 86400000;
  await notify(e, {event: 'beta-published', text: 'a'}, {fetcher: tg.fetcher, now: new Date(NOW.getTime() - 9 * day)});
  await notify(e, {event: 'beta-published', text: 'b'}, {fetcher: tg.fetcher, now: new Date(NOW.getTime() - 2 * day)});
  await notify(e, {event: 'beta-published', text: 'c'}, {fetcher: tg.fetcher, now: NOW});
  const row = (await stats(e, NOW)).get('beta-published');
  assert.deepEqual([row.week, row.last], [2, NOW.toISOString()]);
});

test('a delivered alert answers 200 even when its log row cannot be written (else the sender would post it a second time)', async () => {
  const e = env(), tg = await withBot(e);
  e.STATS.db.exec('DROP TABLE notify_log');
  const out = await notify(e, {event: 'beta-published', text: 'x'}, {fetcher: tg.fetcher, now: NOW});
  assert.deepEqual([out.status, out.body.sent], [200, true]);
});

test('a setting change touches only its own column, whatever the order or overlap of changes', async () => {
  const e = env();
  await Promise.all([saveSetting(e, 'main-red', {enabled: false}, NOW), saveSetting(e, 'main-red', {mode: 'every'}, NOW), saveSetting(e, 'main-red', {channel: 'users'}, NOW)]);
  assert.deepEqual({...(await readSettings(e)).get('main-red')}, {event: 'main-red', enabled: 0, mode: 'every', channel: 'users'});
});

test('a link carries no e-mail address either, and a job\'s switch belongs to its own repo', () => {
  assert.equal(words('x', 'https://www.jobadabra.top/admin/x?email=ada@example.com'), 'x\nhttps://www.jobadabra.top/admin/x');
  assert.deepEqual(alertsForJob('e2e.yml', 'jobadabra').map(alert => alert.id), ['main-red', 'nightly-skipped']);
  assert.deepEqual(alertsForJob('e2e.yml', 'jobadabra-web'), [], 'the same file name in another repo is another job');
  assert.deepEqual(alertsForJob('daily-digest.yml', 'jobadabra-web').map(alert => alert.id), ['daily-build-digest']);
});

test('release-failed: changes only on Engineering; legacy senders without a state still tell each failure from the desktop and promote workflows (owner, 5 Nov 2026: "I didn\'t get any notification. I should have")', async () => {
  const alert = alertOf('release-failed');
  assert.deepEqual([alert.on, alert.mode, alert.channel, alert.group], [true, 'changes', 'engineering', 'releases']);
  assert.ok(alertsForJob('desktop.yml').some(item => item.id === 'release-failed') && alertsForJob('canary-promote.yml').some(item => item.id === 'release-failed'));
  const e = env(), tg = await withBot(e);
  const sent = await notify(e, {event: 'release-failed', text: '🔴 Beta 0.9.12 did not ship', html: true}, {fetcher: tg.fetcher, now: NOW});
  assert.deepEqual([sent.status, sent.body.sent], [200, true]);
  assert.equal((await notify(e, {event: 'release-failed', text: 'again', html: true}, {fetcher: tg.fetcher, now: NOW})).body.sent, true, 'legacy senders without a release identity still tell every failure');
});

test('search-night: the Find jobs night check tells Engineering on a change only, from search-personas.yml (owner, 10 Nov 2026: "We should have alerts · on the Engineering channel")', async () => {
  const alert = alertOf('search-night');
  assert.deepEqual([alert.on, alert.mode, alert.channel, alert.group, alert.wired], [true, 'changes', 'engineering', 'main', true]);
  assert.ok(alertsForJob('search-personas.yml').some(item => item.id === 'search-night'));
  const e = env(), tg = await withBot(e);
  const lost = {event: 'search-night', text: 'Find jobs · employer sites lost', level: 'problem', state: 'red:abc:2026-11-10'};
  assert.equal((await notify(e, lost, {fetcher: tg.fetcher, now: NOW})).body.sent, true);
  assert.equal((await notify(e, lost, {fetcher: tg.fetcher, now: NOW})).body.sent, false, 'the same lost source the same day is told once');
});

const zeroSource = (label = 'Employer sites') => ({label, readers: 18, total: 18, run: 1});
const goneSource = (what = 'employer_sites') => ({kind: 'gone', what, red: true, detail: '0 right now, 238 / 215 / 234 on the last 3 runs'});
const sourcePayload = (lines = [zeroSource()], now = NOW) => ({event: 'search-source-zero', ...sourceZeroCard(lines), html: true, level: 'problem', state: `${now.toISOString().slice(0, 10)} employer_sites:1`});
const nightPayload = (tell = [goneSource()], back = [], now = NOW) => {
  const lost = {tell, back, causes: tell, merges: []};
  return {...searchCard(lost, 'https://github.com/jobadabra/jobadabra/actions/runs/123'), ...sendOptions(lost, now), html: true};
};
const messages = tg => tg.calls.filter(call => call.method === 'sendMessage').map(call => call.body.text);

for (const order of ['source-first', 'night-first']) test(`one source cause reaches Telegram once with both real senders (${order}); either sender alone still tells it`, async () => {
  for (const both of [true, false]) {
    const e = env(), tg = await withBot(e);
    const pair = order === 'source-first' ? [sourcePayload(), nightPayload()] : [nightPayload(), sourcePayload()];
    for (const payload of both ? pair : pair.slice(0, 1)) {
      const out = await notify(e, payload, {fetcher: tg.fetcher, now: NOW});
      assert.equal(out.status, 200);
    }
    assert.equal(messages(tg).length, 1, 'the owner gets the cause in one message');
    assert.match(messages(tg)[0], /Employer sites/);
  }
});

test('a mixed Find jobs card keeps floors and recovery, but removes the already-told source and corrects its headline', async () => {
  const e = env(), tg = await withBot(e);
  await notify(e, sourcePayload(), {fetcher: tg.fetcher, now: NOW});
  const tell = [goneSource(), {kind: 'unread', what: 'employer_sites', red: true, detail: 'no job from it for any of the 18 measured persons'},
    {kind: 'floor', what: 'p14 first_s', red: true, people: [14], detail: '67 under its floor 32 two nights in a row'}];
  await notify(e, nightPayload(tell, ['floor:p18 first_s']), {fetcher: tg.fetcher, now: NOW});
  assert.equal(messages(tg).length, 2);
  assert.doesNotMatch(messages(tg)[1], /Employer sites|3 causes red/);
  assert.match(messages(tg)[1], /Find jobs · 1 cause red/);
  assert.match(messages(tg)[1], /p18 first_s: back/);
  assert.equal((await recent(e, NOW))[0].text, messages(tg)[1], 'the log keeps the filtered text actually delivered');
});

test('a mixed source card still tells the source that Find jobs has not named', async () => {
  const e = env(), tg = await withBot(e);
  await notify(e, nightPayload(), {fetcher: tg.fetcher, now: NOW});
  await notify(e, sourcePayload([zeroSource(), zeroSource('Job boards')]), {fetcher: tg.fetcher, now: NOW});
  assert.equal(messages(tg).length, 2);
  assert.match(messages(tg)[1], /Night search: Job boards brought no right job/);
  assert.doesNotMatch(messages(tg)[1], /Employer sites|2 sources/);
});

test('an unfamiliar source row is preserved and counted after a known duplicate is removed', async () => {
  const e = env(), tg = await withBot(e);
  await notify(e, nightPayload(), {fetcher: tg.fetcher, now: NOW});
  const payload = sourcePayload([zeroSource(), zeroSource('Job boards')]);
  payload.text = payload.text.replace('Job boards: 0 right jobs', 'Job boards: no right jobs');
  await notify(e, payload, {fetcher: tg.fetcher, now: NOW});
  assert.match(messages(tg)[1], /Night search: 1 source brought no right job/);
  assert.match(messages(tg)[1], /Job boards: no right jobs/);
  assert.doesNotMatch(messages(tg)[1], /Employer sites|0 sources|1 sources/);
});

test('yesterday, a failed delivery and a switched-off sender do not silence tonight; a fallback with source text does', async () => {
  for (const earlier of ['yesterday', 'failed', 'off', 'fallback']) {
    const e = env(), tg = await withBot(e);
    const before = earlier === 'yesterday' ? new Date(NOW.getTime() - 86400000) : NOW;
    if (earlier === 'off') await saveSetting(e, 'search-source-zero', {enabled: false}, NOW);
    await notify(e, {...sourcePayload(undefined, before), fallback: earlier === 'fallback'}, {fetcher: earlier === 'failed' ? telegram({down: true}).fetcher : tg.fetcher, now: before});
    const out = await notify(e, nightPayload(), {fetcher: tg.fetcher, now: NOW});
    assert.equal(out.body.sent, earlier !== 'fallback', earlier);
  }
});

test('truncated cards preserve hidden causes and their counts when a visible duplicate is removed', async () => {
  const e = env(), tg = await withBot(e);
  await notify(e, sourcePayload(), {fetcher: tg.fetcher, now: NOW});
  const tell = [goneSource(), ...Array.from({length: 5}, (_, i) => ({kind: 'floor', what: `p${i + 1} first_s`, red: true, detail: 'under its floor two nights in a row'}))];
  await notify(e, nightPayload(tell), {fetcher: tg.fetcher, now: NOW});
  assert.match(messages(tg)[1], /Find jobs · 5 causes red/);
  assert.match(messages(tg)[1], /… \+3 more/);
  assert.doesNotMatch(messages(tg)[1], /Employer sites/);
});

test('a source named only in the Find jobs headline still counts as told when its row is truncated', async () => {
  const tell = [...Array.from({length: 4}, (_, i) => ({kind: 'not-run', what: `p${i + 1}`, red: false, people: [i + 1], detail: 'AI did not answer'})), goneSource()];
  for (const sourceFirst of [true, false]) {
    const e = env(), tg = await withBot(e);
    const pair = sourceFirst ? [sourcePayload(), nightPayload(tell)] : [nightPayload(tell), sourcePayload()];
    for (const payload of pair) await notify(e, payload, {fetcher: tg.fetcher, now: NOW});
    assert.equal(messages(tg).filter(text => text.includes('Employer sites')).length, 1);
    assert.ok(messages(tg).some(text => text.includes('AI did not answer')), 'the other news is preserved');
  }
});

test('cause history is channel-specific, ignores stale-night rows, and has no recent-200 cutoff', async () => {
  for (const earlier of ['other-channel', 'stale-night', 'older-than-200']) {
    const e = env(), tg = await withBot(e);
    await notify(e, sourcePayload(), {fetcher: tg.fetcher, now: NOW});
    if (earlier === 'other-channel') e.STATS.db.exec("UPDATE notify_log SET channel = 'users'");
    if (earlier === 'stale-night') e.STATS.db.exec("UPDATE notify_log SET state = '2026-11-04 employer_sites:1'");
    if (earlier === 'older-than-200') {
      const insert = e.STATS.db.prepare("INSERT INTO notify_log(event, at, channel, sent, state) VALUES ('beta-published', ?, 'engineering', 1, '')");
      for (let i = 0; i < 201; i++) insert.run(NOW.toISOString());
    }
    assert.equal((await notify(e, nightPayload(), {fetcher: tg.fetcher, now: NOW})).body.sent, earlier !== 'older-than-200', earlier);
  }
});

test('an unreadable cause history returns a named failure for the sender to fail open', async () => {
  const e = env(), tg = await withBot(e);
  await saveSetting(e, 'search-source-zero', {mode: 'every'}, NOW);
  e.STATS.db.exec('DROP TABLE notify_log');
  const out = await notify(e, sourcePayload(), {fetcher: tg.fetcher, now: NOW});
  assert.equal(out.status, 503);
  assert.match(out.body.why, /night-search history/);
  assert.equal(messages(tg).length, 0);
});

test('search-profiles: a by-hand run of the 30 Trello profiles tells Engineering every time it ends, from search-profiles.yml (13 Nov 2026, owner via sa)', async () => {
  const alert = alertOf('search-profiles');
  assert.deepEqual([alert.on, alert.mode, alert.channel, alert.group, alert.wired], [true, 'every', 'engineering', 'main', true]);
  assert.ok(alertsForJob('search-profiles.yml').some(item => item.id === 'search-profiles'));
  const e = env(), tg = await withBot(e), run = {event: 'search-profiles', text: '🧪 30 profiles · 4 of 30 got 0 right jobs · 11 meet target (N ≥ X)'};
  assert.equal((await notify(e, run, {fetcher: tg.fetcher, now: NOW})).body.sent, true);
  assert.equal((await notify(e, run, {fetcher: tg.fetcher, now: NOW})).body.sent, true, 'every run is told, not once a day');
});

test('every alert that is not parked has its sender on the switchboard (12 Nov 2026, owner: "Still getting on old telegram bots": Admin must read "every sender uses the switchboard"); an alert whose sender is not built is parked, with its reason', () => {
  assert.deepEqual(ALERTS.filter(alert => !alert.parked && !alert.wired).map(alert => alert.id), []);
  for (const alert of ALERTS.filter(alert => alert.parked)) assert.ok(String(alert.parked).length > 20, `${alert.id}: a parked alert says why`);
});

test('the log keeps each alert\'s text exactly as Telegram got it: an e-mail address scrubbed, the link last (owner, 8 Dec 2026: "store all the messages … sent to Telegram")', async () => {
  const e = env(), tg = await withBot(e, 'users');
  await notify(e, {event: 'feedback-received', text: 'Feedback from demo.person@example.com: the button is grey', link: 'https://www.jobadabra.top/admin/x?from=demo.person@example.com'}, {fetcher: tg.fetcher, now: NOW});
  const sentText = tg.calls.find(call => call.method === 'sendMessage').body.text;
  const row = e.STATS.db.prepare('SELECT text FROM notify_log WHERE event = ?').get('feedback-received');
  assert.equal(row.text, sentText);
  assert.equal(row.text, 'Feedback from [e-mail]: the button is grey\nhttps://www.jobadabra.top/admin/x');
  assert.ok(!JSON.stringify(e.STATS.db.prepare('SELECT * FROM notify_log').all()).includes('@example.com'), 'no address anywhere in the log');
  const [one] = await recent(e, NOW);
  assert.deepEqual([one.event, one.channel, one.sent, one.text], ['feedback-received', 'users', 1, sentText]);
});

test('a refused send and a sender\'s own fail-open post keep their text too; a held one sends nothing and logs nothing', async () => {
  const e = env();
  await connect(e, 'engineering', TOKEN, '777', telegram().fetcher, NOW);
  await notify(e, {event: 'beta-published', text: 'Beta for demo@example.com'}, {fetcher: telegram({down: true}).fetcher, now: NOW});
  await notify(e, {event: 'main-red', text: 'Main is red, by demo@example.com', fallback: true}, {now: NOW});
  await saveSetting(e, 'stable-promoted', {enabled: false}, NOW);
  await notify(e, {event: 'stable-promoted', text: 'held'}, {fetcher: telegram().fetcher, now: NOW});
  assert.deepEqual(e.STATS.db.prepare('SELECT event, sent, via, text FROM notify_log ORDER BY id').all().map(row => ({...row})), [
    {event: 'beta-published', sent: 0, via: 'switchboard', text: 'Beta for [e-mail]'},
    {event: 'main-red', sent: 1, via: 'fallback', text: 'Main is red, by [e-mail]'},
  ]);
});

test('a row older than 30 days is deleted with its text; a row of 29 days stays', async () => {
  const e = env(), tg = await withBot(e), day = 86400000;
  await notify(e, {event: 'beta-published', text: 'old one'}, {fetcher: tg.fetcher, now: new Date(NOW.getTime() - 31 * day)});
  await notify(e, {event: 'stable-promoted', text: 'kept one'}, {fetcher: tg.fetcher, now: new Date(NOW.getTime() - 29 * day)});
  await notify(e, {event: 'beta-published', text: 'today'}, {fetcher: tg.fetcher, now: NOW});
  assert.deepEqual(e.STATS.db.prepare('SELECT text FROM notify_log WHERE event != ? ORDER BY id').all('_test').map(row => row.text), ['kept one', 'today']);
  assert.deepEqual((await recent(e, NOW)).map(row => row.text), ['today', 'kept one'], 'newest first');
});

test('the 30-day delete runs on every log write, not only after a send through a bot (Gitar on web#675): a not-connected channel or Send test clears old texts too', async () => {
  const e = env(), tg = await withBot(e), day = 86400000;
  await notify(e, {event: 'beta-published', text: 'old one'}, {fetcher: tg.fetcher, now: new Date(NOW.getTime() - 40 * day)});
  await notify(e, {event: 'signup-new', text: 'x'}, {fetcher: tg.fetcher, now: NOW});   // Marketing has no bot: logged, not sent
  assert.equal(e.STATS.db.prepare("SELECT COUNT(*) AS n FROM notify_log WHERE text = 'old one'").get().n, 0);
  await notify(e, {event: 'beta-published', text: 'old two'}, {fetcher: tg.fetcher, now: new Date(NOW.getTime() - 40 * day)});
  await sendTest(e, 'engineering', tg.fetcher, NOW);
  assert.equal(e.STATS.db.prepare("SELECT COUNT(*) AS n FROM notify_log WHERE text = 'old two'").get().n, 0);
});


test('concurrent search-night posts with the same state send exactly one Telegram card', async () => {
  const e = env(), tg = await withBot(e);
  const payload = {event: 'search-night', state: 'red:p13-first_s:2026-12-04', text: '🔴 Find jobs · p13 first_s under its floor'};
  const other = {...e, STATS: {prepare: e.STATS.prepare}}; // a separate Worker request sharing only D1
  const results = await Promise.all([e, other].map(store => notify(store, payload, {fetcher: tg.fetcher, now: NOW})));
  assert.equal(tg.calls.filter(call => call.method === 'sendMessage').length, 1);
  assert.deepEqual(results.map(result => result.status), [200, 200]);
  assert.equal(results.filter(result => result.body.why === 'same-state').length, 1);
  assert.equal((await recent(e, NOW)).filter(row => row.sent === 1).length, 1);
});

test('concurrent daily alerts claim one UTC day before sending', async () => {
  const e = env(), tg = await withBot(e);
  const payload = {event: 'ai-credit', text: '🟠 AI credit unavailable'};
  const results = await Promise.all([notify(e, payload, {fetcher: tg.fetcher, now: NOW}), notify(e, payload, {fetcher: tg.fetcher, now: NOW})]);
  assert.equal(tg.calls.filter(call => call.method === 'sendMessage').length, 1);
  assert.equal(results.filter(result => result.body.why === 'already-today').length, 1);
});

test('broker engine notes default to daily per engine; every remains an explicit choice', async () => {
  const e = env(), tg = await withBot(e);
  const ask = (state, now = NOW) => notify(e, {event: 'ai-broker-engine', state, text: `🟠 AI broker: ${state} is failing`}, {fetcher: tg.fetcher, now});
  assert.equal((await ask('codex')).body.sent, true);
  assert.equal((await ask('codex')).body.why, 'already-today');
  assert.equal((await ask('claude')).body.sent, true, 'one engine must not hide the other');
  assert.equal((await ask('codex')).body.why, 'already-today', 'the latest row belongs to another engine');
  assert.equal((await ask('codex', new Date('2026-11-06T00:00:00Z'))).body.sent, true);
  assert.equal(await saveSetting(e, 'ai-broker-engine', {mode: 'every'}, NOW), true);
  assert.equal((await ask('codex')).body.sent, true);
});

test('a failed claimed send answers 503 and leaves the state available to retry', async () => {
  const e = env(), tg = await withBot(e);
  const payload = {event: 'search-night', state: 'red:floor', text: '🔴 Find jobs floor broken'};
  assert.equal((await notify(e, payload, {fetcher: telegram({down: true}).fetcher, now: NOW})).status, 503);
  assert.equal((await notify(e, payload, {fetcher: tg.fetcher, now: NOW})).body.sent, true);
  assert.deepEqual((await recent(e, NOW)).map(row => row.sent), [1, 0]);
});

test('a delivered claimed alert answers 200 if settling its log fails', async () => {
  const e = env(), tg = await withBot(e);
  const fetcher = async (...args) => {
    const reply = await tg.fetcher(...args);
    e.STATS.db.exec('DROP TABLE notify_log');
    return reply;
  };
  const out = await notify(e, {event: 'search-night', state: 'red:floor', text: '🔴 Find jobs floor broken'}, {fetcher, now: NOW});
  assert.deepEqual([out.status, out.body.sent], [200, true]);
});

test('an unreadable claim fails before sending so the caller can use its fallback', async () => {
  const e = env(), tg = await withBot(e);
  e.STATS.db.exec('DROP TABLE notify_log');
  const out = await notify(e, {event: 'ai-credit', text: '🟠 AI credit unavailable'}, {fetcher: tg.fetcher, now: NOW});
  assert.equal(out.status, 503);
  assert.equal(tg.calls.filter(call => call.method === 'sendMessage').length, 0);
});


test('Telegram accepting a post then timing out does not trigger a fallback or a repeated state', async () => {
  for (const name of ['TimeoutError', 'AbortError']) {
    const e = env(); await withBot(e);
    const accepted = [];
    const fetcher = async (_url, init) => {
      accepted.push(JSON.parse(init.body).text);
      throw new DOMException('The operation was aborted due to timeout', name);
    };
    const payload = {event: 'search-night', state: 'red:1o9iupr:2026-12-04', text: '🔴 Find jobs · p13 first_s under its floor'};
    const out = await notify(e, payload, {fetcher, now: NOW});
    assert.deepEqual([out.status, out.body.sent, out.body.outcome], [200, true, 'unknown']);
    assert.equal((await notify(e, payload, {fetcher, now: NOW})).body.why, 'same-state');
    assert.equal(accepted.length, 1);
    const [row] = await recent(e, NOW);
    assert.equal(row.sent, 1);
    assert.match(row.reason, /unknown/);
  }
});

test('a pending send holds duplicates, but a dead Worker does not hold an alert forever', async () => {
  const e = env(), tg = await withBot(e);
  let started, finish;
  const begun = new Promise(resolve => { started = resolve; });
  const blocked = new Promise(resolve => { finish = resolve; });
  const payload = {event: 'search-night', state: 'red:floor', text: '🔴 Find jobs floor broken'};
  const sending = notify(e, payload, {now: NOW, fetcher: async (...args) => { started(); await blocked; return tg.fetcher(...args); }});
  await begun;
  try {
    assert.equal((await notify(e, payload, {now: NOW, fetcher: tg.fetcher})).body.why, 'same-state');
    assert.equal((await notify(e, payload, {now: new Date(NOW.getTime() + 61000), fetcher: tg.fetcher})).body.sent, true);
  } finally { finish(); await sending; }
});

test('broker daily claims also serialize concurrent posts for each engine', async () => {
  const e = env(), tg = await withBot(e);
  const results = await Promise.all(['codex', 'claude', 'codex', 'claude'].map(state => notify(e, {event: 'ai-broker-engine', state, text: '🟠 AI broker engine failing'}, {now: NOW, fetcher: tg.fetcher})));
  assert.equal(results.filter(out => out.body.sent === true).length, 2);
  assert.equal(tg.calls.filter(call => call.method === 'sendMessage').length, 2);
});

test('Telegram 4xx/5xx refusals and a connection failure still answer 503', async () => {
  const e = env(); await withBot(e);
  const payload = {event: 'search-night', state: 'red:floor', text: '🔴 Find jobs floor broken'};
  for (const status of [400, 503]) {
    const out = await notify(e, payload, {now: NOW, fetcher: async () => Response.json({ok: false, description: 'Not accepted'}, {status})});
    assert.equal(out.status, 503);
    assert.equal(out.body.sent, undefined);
  }
  const out = await notify(e, payload, {now: NOW, fetcher: async () => { throw new TypeError('fetch failed'); }});
  assert.equal(out.status, 503);
});

test('release identities hold repeated posts while beta, stable and new versions remain distinct', async () => {
  const e = env(), tg = await withBot(e);
  const ask = state => notify(e, {event: 'release-failed', state, text: '🔴 Release did not ship'}, {now: NOW, fetcher: tg.fetcher});
  assert.equal((await ask('beta:0.9.46')).body.sent, true);
  assert.equal((await ask('beta:0.9.46')).body.why, 'same-state');
  assert.equal((await ask('stable:0.9.46')).body.sent, true);
  assert.equal((await ask('beta:0.9.47')).body.sent, true);
  assert.equal(tg.calls.filter(call => call.method === 'sendMessage').length, 3);
});
