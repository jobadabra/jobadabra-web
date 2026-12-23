// Guard: privacy, safety — without it a person's Telegram bot key could be taken without their yes, stay on our server after they turned it off, be readable in a database, log or answer,
// or the link to their filled form could reach a group (shared/phone-telegram.js). Telegram is a stand-in here: every request to any host is caught.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {after, before, test} from 'node:test';
import {address} from '../../../../api/account-email.js';
import {own} from '../../../../api/hosted-state.js';
import {phoneFor} from '../../../../api/ready-phone.js';
import {ready} from '../../../../api/ready.js';
import {tick} from '../../../../api/ready-tick.js';
import {schedule} from '../../../../shared/hosted.js';
import {resetRuleCache} from '../../../../shared/mail-registry.js';
import {connection} from '../../../../shared/phone-telegram.js';
import {ME, SITE, call, fill, keyOf, later, now, trial} from './held-trial.js';

const sql = file => readFileSync(new URL(`../../../../db/migrations/${file}`, import.meta.url), 'utf8');
const TOKEN = '123456789:AAstand-in_key_of_nobody_0123456789', CHAT = '4242424242';
const real = {fetch: globalThis.fetch, log: console.log, error: console.error}, said = [], asked = [];
let answer = () => Response.json({ok: true, result: {message_id: 1}});
before(() => {
  globalThis.fetch = async (url, init) => { asked.push({url: String(url), body: JSON.parse(init?.body || 'null')}); return answer(); };
  for (const name of ['log', 'error']) console[name] = (...line) => said.push(line.join(' '));
});
after(() => { globalThis.fetch = real.fetch; Object.assign(console, {log: real.log, error: real.error}); });

/** A person with a confirmed address and Always on, whose form will be held open; nothing is kept for Telegram yet. */
async function person(extra = {}) {
  resetRuleCache(); asked.length = said.length = 0; answer = () => Response.json({ok: true, result: {message_id: 1}});
  const mails = [], w = trial(ME, {MAIL: 'on', READY_PHONE: 'on', READY_PHONE_TELEGRAM: 'on', HOSTED_KEK: 'kek-for-tests', EMAIL: {send: async mail => { if (w.mailFails) throw new Error('down'); mails.push(mail); return {messageId: 'm'}; }}, ...extra}), db = w.e.STATS.db;
  w.e.HOSTED_STATE.head = async name => (w.e.HOSTED_STATE.m.has(name) ? {} : null);
  for (const file of ['0083_mail.sql', '0085_mail_held.sql', '0135_mail_on.sql', '0138_mail_rule.sql', '0139_mail_held_row.sql', '0187_ready_phone.sql']) db.exec(sql(file));
  const key = await keyOf(ME), ask = (handler, method, body) => handler(new Request('https://x/api', {method, headers: key, body: body && JSON.stringify(body)}), w.e, now);
  await ask(address, 'PUT', {email: 'alex@example.com'});
  db.exec("UPDATE pro_accounts SET email_confirmed_at = '2026-12-01T00:00:00Z'");
  assert.equal((await ask(schedule, 'PUT', {on: true})).status, 200);
  mails.length = 0;
  const files = () => [...w.e.HOSTED_STATE.m.keys()].filter(name => name.includes('telegram'));
  const keep = async (given = {}) => (await ask(connection, 'PUT', {token: TOKEN, chat: CHAT, agreed: 1, ...given})).status;
  const held = async () => { w.batch = (await call(w.e, 'POST', 'batch', fill())).batch; await tick(w.e, now); await w.finish(w.batch); };
  const link = () => /ready-form#([\w-]{43})/.exec(mails.at(-1)?.text || '')?.[1];
  return Object.assign(w, {mails, db, ask, files, keep, held, link});
}
const toTelegram = () => asked.filter(each => each.url.startsWith('https://api.telegram.org/'));

test('after the e-mail the same link goes once to the person\'s own chat, in the approved words, with no name of the job', async () => {
  const w = await person();
  assert.equal(await w.keep(), 200);
  await w.held();
  assert.deepEqual([w.mails.length, toTelegram().length], [1, 1]);
  const {url, body} = toTelegram()[0];
  assert.equal(url, `https://api.telegram.org/bot${TOKEN}/sendMessage`);
  assert.equal(String(body.chat_id), CHAT);
  assert.equal(body.text, 'An application waits for you\n\nIt is filled in and stays open on our servers for about 24 hours after this message. Check it on your phone and press Send.\n\nThe button works on the first phone that opens it. Nothing is sent until you press Send.');
  assert.deepEqual(body.reply_markup, {inline_keyboard: [[{text: 'Open the form', url: `${SITE}/ready-form#${w.link()}`}]]});
  assert.doesNotMatch(JSON.stringify(body), /Practice Co|Office Assistant/);
});

test('a new link asked for on the page goes to both as well', async () => {
  const w = await person();
  await w.keep(); await w.held();
  await ready(new Request(`${SITE}/api/ready/phone/again`, {method: 'POST', headers: {origin: SITE}, body: JSON.stringify({link: w.link()})}), w.e, later(5));
  assert.deepEqual([w.mails.length, toTelegram().length], [2, 2]);
  assert.ok(toTelegram()[1].body.reply_markup.inline_keyboard[0][0].url.endsWith(w.link()));
});

test('nothing is taken without the yes, for a group, with Always on off or while the switch is off', async () => {
  const w = await person();
  for (const [given, status] of [[{agreed: undefined}, 403], [{agreed: true}, 403], [{agreed: 2}, 403], [{chat: '-1001234567890'}, 400], [{chat: '@channel'}, 400], [{chat: ''}, 400], [{token: 'x'}, 400]]) assert.equal(await w.keep(given), status, JSON.stringify(given));
  w.db.exec("UPDATE hosted_schedules SET state = 'off'");
  assert.equal(await w.keep(), 409);
  assert.deepEqual(w.files(), []);
  for (const off of [{READY_PHONE_TELEGRAM: 'off'}, {READY_PHONE_TELEGRAM: undefined}, {READY_PHONE: 'off'}]) {
    const no = await person(off);
    assert.equal(await no.keep(), 404);
    assert.deepEqual([no.files(), phoneFor(no.e, ME, null).telegram], [[], undefined]);
  }
  assert.equal(phoneFor(w.e, ME, null).telegram, true);
  const stranger = await connection(new Request('https://x', {method: 'PUT', headers: {'x-api-key': `JPF1.${ME}.wrong`}, body: '{}'}), w.e, now);
  assert.equal(stranger.status, 401);
});

test('each way out the consent words name deletes the key at once, and no message goes after it', async () => {
  const ways = {
    'turned off, or Telegram disconnected (the app\'s DELETE)': w => w.ask(connection, 'DELETE'),
    'turned off while the switch is off': w => { w.e.READY_PHONE_TELEGRAM = 'off'; return w.ask(connection, 'DELETE'); },
    'Always on off': w => w.ask(schedule, 'PUT', {on: false}),
    'Always on off and its data deleted': w => w.ask(own, 'DELETE'),
    'Delete everything': async w => ({status: (await call(w.e, 'DELETE', 'data')).status}),
  };
  for (const [name, leave] of Object.entries(ways)) {
    const w = await person();
    await w.keep();
    assert.equal(w.files().length, 1, name);
    assert.equal((await leave(w)).status, 200, name);
    assert.deepEqual(w.files(), [], name);
    w.e.READY_PHONE_TELEGRAM = 'on';
    await w.held();
    assert.equal(toTelegram().length, 0, name);
  }
});

test('a store that does not delete is never told as deleted', async () => {
  for (const leave of [w => w.ask(connection, 'DELETE'), w => w.ask(schedule, 'PUT', {on: false}), w => w.ask(own, 'DELETE')]) {
    const w = await person();
    await w.keep();
    w.e.HOSTED_STATE.delete = async () => { throw new Error('down'); };
    await assert.rejects(leave(w));
    assert.equal(w.files().length, 1);
  }
});

test('the key and the chat are nowhere readable: not in the store, the database, an answer or a log, also when Telegram refuses', async () => {
  const w = await person();
  const kept = await w.ask(connection, 'PUT', {token: TOKEN, chat: CHAT, agreed: 1});
  answer = () => Response.json({ok: false, description: `Forbidden: bot ${TOKEN} was blocked by the user ${CHAT}`}, {status: 403});
  await w.held();
  assert.deepEqual([w.mails.length, toTelegram().length, w.files().length], [1, 1, 1], 'the e-mail counts; a refusal is not tried again');
  const tables = w.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(({name}) => JSON.stringify(w.db.prepare(`SELECT * FROM "${name}"`).all()));
  const stored = [...w.e.HOSTED_STATE.m.values()].map(bytes => Buffer.from(bytes).toString('latin1'));
  for (const text of [await kept.text(), ...said, ...tables, ...stored]) assert.ok(!text.includes(TOKEN) && !text.includes(CHAT) && !text.includes('AAstand-in'), text.slice(0, 200));
  assert.ok(said.some(line => /not told in Telegram: 403/.test(line)), 'the refusal is noticed');
});

test('no e-mail, no Telegram; and a bot key its person ended at Telegram is deleted here too', async () => {
  const w = await person();
  await w.keep(); w.mailFails = true; await w.held();
  assert.equal(toTelegram().length, 0);
  const ended = await person();
  await ended.keep(); answer = () => Response.json({ok: false, description: 'Unauthorized'}, {status: 401});
  await ended.held();
  assert.deepEqual([ended.mails.length, ended.files()], [1, []]);
});
