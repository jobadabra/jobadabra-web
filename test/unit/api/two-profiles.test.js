// Two Jobadabra profiles on one address: the choice asked after the code, and whose mail each mail is (shared/install-names.js, api/pro-signin.js joinVerify, api/mail-held.js). Fake sender only.
// Why (13 Dec 2026, owner): "Look, we detected one more profile with this address. Choose: Unsubscribe from the first, use both" · "unsubscribing from the previous email should be secure. The user should prove that he has access to that previous email."
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {address, language, notify} from '../../../api/account-email.js';
import {joinStart, joinVerify} from '../../../api/pro-signin.js';
import {sendDigests} from '../../../api/mail-held.js';
import {tokenFor} from '../../../shared/guard.js';
import {createAccount, link} from '../../../shared/pro.js';

const sql = file => readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8');
const FILES = ['0002_telemetry.sql', '0015_ai_calls.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_mail.sql', '0084_pro_codes.sql', '0085_mail_held.sql', '0170_join_asks.sql', '0135_mail_on.sql', '0139_mail_held_row.sql', '0141_notification_language.sql'];
const NAMES = '0172_install_names.sql';
function d1(files) {
  const db = new DatabaseSync(':memory:');
  for (const file of files) db.exec(sql(file));
  db.exec('CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who))');
  db.exec('CREATE TABLE revoked (who TEXT PRIMARY KEY, reason TEXT, created_at TEXT)');
  const statement = (text, args = []) => ({bind: (...values) => statement(text, values), run: async () => { const done = db.prepare(text).run(...args); return {...done, meta: {changes: Number(done.changes)}}; },
    all: async () => ({results: db.prepare(text).all(...args)}), first: async () => db.prepare(text).get(...args) ?? null});
  return {db, prepare: text => statement(text)};
}
const now = new Date('2026-12-13T10:00:00Z'), ME = 'me@example.com';
const OLD = {profile: 'Alex Example · SRE · Geneva', computer: 'Alex\'s MacBook'}, NEW = {profile: 'Alex Example · Cloud Engineer · Bern', computer: 'OFFICE-PC'};
const setup = (files = [...FILES, NAMES]) => { const sent = []; return {sent, e: {MAIL: 'on', PRO_PLAN: 'promo', STATS: d1(files), STATS_SALT: 'salt', EMAIL: {send: async m => { sent.push(m); return {messageId: `m${sent.length}`}; }}}}; };
const keyOf = async install => `JPF1.${install}.${await tokenFor(install, {STATS_SALT: 'salt'}, 'ai')}`;
const ask = async (fn, e, install, body, method = 'POST') => { const r = await fn(new Request('https://x/api', {method, headers: {'x-api-key': await keyOf(install)}, body: JSON.stringify(body)}), e, now); return {status: r.status, ...await r.json()}; };
const codeIn = sent => /\b(\d{6})\b/.exec(sent.at(-1).text)[1];
const devices = (e, account) => e.STATS.db.prepare('SELECT install FROM pro_devices WHERE account = ? ORDER BY install').all(account).map(row => row.install);
async function held(e, installs = ['install-old1']) {
  const id = await createAccount(e, ME, now, {plan: 'trial'});
  e.STATS.db.prepare('UPDATE pro_accounts SET email_confirmed_at = ? WHERE id = ?').run(now.toISOString(), id);
  for (const [i, install] of installs.entries()) await link(e, id, install, new Date(now.getTime() - (10 - i) * 86400000));
  return id;
}
async function asked(e, sent, install = 'install-new1') { await ask(joinStart, e, install, {email: ME}); return {email: ME, code: codeIn(sent), ask: true, ...NEW}; }

test('the right code names the other profile and asks; nothing changes until the person chooses', async () => {
  const {e, sent} = setup(), id = await held(e);
  await ask(language, e, 'install-old1', {language: 'en', ...OLD}, 'PUT');
  const body = await asked(e, sent);
  const answer = await ask(joinVerify, e, 'install-new1', body);
  assert.deepEqual([answer.ok, answer.error, answer.full], [false, 'choose', false]);
  assert.deepEqual(answer.installs.map(({profile, computer}) => ({profile, computer})), [OLD]);
  assert.ok(!JSON.stringify(answer).includes('install-old1'), 'never the raw install id');
  assert.deepEqual(devices(e, id), ['install-old1']);
  assert.equal((await ask(joinVerify, e, 'install-new1', {...body, stop: []})).ok, true, 'use both, with the same code');
  assert.deepEqual(devices(e, id), ['install-new1', 'install-old1']);
});

test('stopping the other one takes the code from the inbox: without it, or with a wrong one, nothing stops and nobody is named', async () => {
  const {e, sent} = setup(), id = await held(e);
  const body = await asked(e, sent), {installs} = await ask(joinVerify, e, 'install-new1', body), stop = [installs[0].id];
  const wrong = body.code === '000000' ? '111111' : '000000';
  for (const [install, code, error] of [['install-new1', '', 'wrong'], ['install-new1', wrong, 'wrong'], ['install-thief', body.code, 'expired']]) {
    const refused = await ask(joinVerify, e, install, {...body, code, stop});
    assert.equal(refused.error, error); assert.equal(refused.installs, undefined);
  }
  assert.deepEqual(devices(e, id), ['install-old1']);
  assert.equal((await ask(joinVerify, e, 'install-new1', {...body, stop})).ok, true);
  assert.deepEqual(devices(e, id), ['install-new1']);
  assert.equal((await ask(notify, e, 'install-old1', {subject: 'Hi', html: '<b>Hi</b>'})).reason, 'no_address', 'the other one mails nothing any more');
  assert.equal((await ask(joinVerify, e, 'install-new1', {...body, stop})).error, 'expired', 'a used code is gone');
});

test('a stopped profile\'s waiting mails and names go with it; a stranger\'s id stops nothing', async () => {
  const {e, sent} = setup(); await held(e);
  await ask(language, e, 'install-old1', {language: 'en', ...OLD}, 'PUT');
  await ask(notify, e, 'install-old1', {subject: 'Old news', html: 'Old news', kind: 'activity'});
  const body = await asked(e, sent), {installs} = await ask(joinVerify, e, 'install-new1', body);
  assert.equal((await ask(joinVerify, e, 'install-new1', {...body, stop: ['0000000000000000']})).error, 'choose');
  await ask(joinVerify, e, 'install-new1', {...body, stop: [installs[0].id]});
  assert.equal(e.STATS.db.prepare('SELECT COUNT(*) AS n FROM mail_held').get().n, 0);
  assert.deepEqual(e.STATS.db.prepare('SELECT install FROM install_names').all().map(row => row.install), ['install-new1']);
});

test('a full address asks which one to stop, never drops one by itself; an older app keeps the old way', async () => {
  const {e, sent} = setup(), id = await held(e, ['install-old1', 'install-old2', 'install-old3']);
  const body = await asked(e, sent), first = await ask(joinVerify, e, 'install-new1', body);
  assert.deepEqual([first.error, first.full, first.installs.length], ['choose', true, 3]);
  assert.equal((await ask(joinVerify, e, 'install-new1', {...body, stop: []})).error, 'choose', 'use both is no choice when there is no room');
  assert.equal(devices(e, id).length, 3);
  assert.equal((await ask(joinVerify, e, 'install-new1', {...body, stop: [first.installs[1].id]})).ok, true);
  assert.deepEqual(devices(e, id), ['install-new1', 'install-old1', 'install-old3']);
  const older = setup(), account = await held(older.e, ['install-old1', 'install-old2', 'install-old3']), {ask: _, ...plain} = await asked(older.e, older.sent);
  assert.equal((await ask(joinVerify, older.e, 'install-new1', plain)).ok, true, 'an app that does not ask');
  assert.equal(devices(older.e, account).length, 3);
});

test('with two profiles each mail says whose it is; with one, nothing is added', async () => {
  const {e, sent} = setup(); await held(e);
  await ask(language, e, 'install-old1', {language: 'en', ...OLD}, 'PUT');
  await ask(notify, e, 'install-old1', {subject: 'Alone', html: 'Alone'});
  assert.ok(!sent.at(-1).text.includes(OLD.computer) && !sent.at(-1).html.includes('MacBook'));
  const body = await asked(e, sent); await ask(joinVerify, e, 'install-new1', {...body, stop: []});
  await ask(notify, e, 'install-new1', {subject: 'Two', html: 'Two'});
  assert.match(sent.at(-1).text, /From Alex Example · Cloud Engineer · Bern on OFFICE-PC/);
  assert.match(sent.at(-1).html, /From Alex Example · Cloud Engineer · Bern on OFFICE-PC/);
  await ask(notify, e, 'install-old1', {subject: 'Zwei', html: 'Zwei', language: 'de'});
  assert.match(sent.at(-1).text, /Von Alex Example · SRE · Geneva auf Alex's MacBook/);
});

test('one digest for both profiles: each item says whose it is, also when both wrote the same words', async () => {
  const {e, sent} = setup(); await held(e);
  await ask(language, e, 'install-old1', {language: 'en', ...OLD}, 'PUT');
  const body = await asked(e, sent); await ask(joinVerify, e, 'install-new1', {...body, stop: []});
  for (const install of ['install-old1', 'install-new1', 'install-new1']) await ask(notify, e, install, {subject: 'Reminder', html: 'Reply to 2 recruiters', kind: 'activity'});
  const mails = sent.length;
  assert.equal((await sendDigests(e, now)).sent, 1);
  assert.equal(sent.length, mails + 1);
  const {text, html} = sent.at(-1);
  for (const words of [text, html]) assert.deepEqual(words.match(/From [^<\n]+? on [^<\n]+/g), [`From ${OLD.profile} on ${words === html ? OLD.computer : OLD.computer}`, `From ${NEW.profile} on ${NEW.computer}`]);
  assert.equal(text.match(/Reply to 2 recruiters/g).length, 2, 'one for each profile; the same words twice from one profile print once');
});

test('names are cleaned: one line, no markup, no link, a length limit; an app that sends none is named as unknown', async () => {
  const {e} = setup(); await held(e);
  await ask(language, e, 'install-old1', {language: 'en', profile: `<b>Alex</b>\n https://evil.example ${'x'.repeat(300)}`, computer: 7}, 'PUT');
  const row = {...e.STATS.db.prepare('SELECT profile, computer FROM install_names').get()};
  assert.ok(!/[<>\n]|:\/\//.test(row.profile) && row.profile.length <= 120, row.profile);
  assert.equal(row.computer, '');
  const none = setup(); await held(none.e);
  assert.deepEqual((await ask(joinVerify, none.e, 'install-new1', await asked(none.e, none.sent))).installs.map(({profile, computer}) => [profile, computer]), [['', '']]);
  await ask(address, none.e, 'install-old1', {email: ME, ...OLD}, 'PUT');
  assert.equal(none.e.STATS.db.prepare('SELECT COUNT(*) AS n FROM install_names').get().n, 1, 'saving the address brings the names too');
});

test('a deploy whose migration did not apply still joins and mails, only without names', async () => {
  const {e, sent} = setup(FILES); await held(e);
  const body = await asked(e, sent);
  assert.equal((await ask(joinVerify, e, 'install-new1', body)).error, 'choose');
  assert.equal((await ask(joinVerify, e, 'install-new1', {...body, stop: []})).ok, true);
  assert.equal((await ask(notify, e, 'install-new1', {subject: 'Hi', html: 'Hi'})).ok, true);
  assert.equal((await ask(notify, e, 'install-new1', {subject: 'Later', html: 'Later', kind: 'activity'})).held, true);
  assert.equal((await sendDigests(e, now)).sent, 1);
});

// Why (Gitar on #721): the other profile was stopped first, and the join then refused because this computer is on another Pro account: one profile lost its mail for nothing.
test('a join that is refused stops nobody', async () => {
  const {e, sent} = setup(), id = await held(e);
  const pro = await createAccount(e, 'pro@example.com', now); await link(e, pro, 'install-new1', now);
  await ask(language, e, 'install-old1', {language: 'en', ...OLD}, 'PUT');
  await ask(notify, e, 'install-old1', {subject: 'Waiting', html: 'Waiting', kind: 'activity'});
  const body = await asked(e, sent);
  const {digestOf} = await import('../../../shared/guard.js');
  assert.equal((await ask(joinVerify, e, 'install-new1', {...body, stop: [await digestOf('install-old1')]})).error, 'other');
  assert.deepEqual([devices(e, id), devices(e, pro)], [['install-old1'], ['install-new1']]);
  assert.deepEqual(['mail_held', 'install_names'].map(table => e.STATS.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n), [1, 1]);
});

// Why (Gitar on #721): "stop" deletes waiting mails because the person chose it; the install an older app's join pushes out was chosen by nobody.
test('an install pushed out by an older app keeps its waiting mails, and its names are deleted', async () => {
  const {e, sent} = setup(), id = await held(e);
  for (const install of ['install-old2', 'install-old3']) await link(e, id, install, new Date(now.getTime() + 60_000));
  await ask(language, e, 'install-old1', {language: 'en', ...OLD}, 'PUT');
  await ask(notify, e, 'install-old1', {subject: 'Waiting', html: 'Waiting', kind: 'activity'});
  const {ask: _asks, ...older} = await asked(e, sent);
  assert.equal((await ask(joinVerify, e, 'install-new1', older)).ok, true);
  assert.equal(devices(e, id).length, 3);
  assert.equal(devices(e, id).includes('install-old1'), false, 'the one unseen for longest gave way');
  assert.equal(e.STATS.db.prepare('SELECT COUNT(*) AS n FROM mail_held').get().n, 1);
  assert.deepEqual(e.STATS.db.prepare('SELECT install FROM install_names').all().map(row => row.install), ['install-new1']);
});
