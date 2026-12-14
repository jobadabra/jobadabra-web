// Guard: data — the Done / Dismiss links in an e-mail (api/mail-press.js): opening one changes nothing, a press saves once, only the same install's app reads it.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {notify} from '../../../api/account-email.js';
import {sendDigests} from '../../../api/mail-held.js';
import {act, presses, withPresses} from '../../../api/mail-press.js';
import {tokenFor} from '../../../shared/guard.js';
import {catalogs} from '../../../shared/mail-copy.js';
import {createAccount, link} from '../../../shared/pro.js';

const sql = file => readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8');
function setup() {
  const db = new DatabaseSync(':memory:'), sent = [];
  for (const file of ['0015_ai_calls.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_mail.sql', '0085_mail_held.sql', '0135_mail_on.sql', '0141_notification_language.sql', '0172_mail_presses.sql']) db.exec(sql(file));
  db.exec('CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who)); CREATE TABLE revoked (who TEXT PRIMARY KEY, reason TEXT, created_at TEXT)');
  const statement = (text, args = []) => ({bind: (...values) => statement(text, values), run: async () => { const r = db.prepare(text).run(...args); return {meta: {changes: Number(r.changes)}}; },
    all: async () => ({results: db.prepare(text).all(...args)}), first: async () => db.prepare(text).get(...args) ?? null});
  return {db, sent, env: {MAIL: 'on', STATS_SALT: 'salt', STATS: {db, prepare: text => statement(text)}, EMAIL: {send: async m => { sent.push(m); return {messageId: `m${sent.length}`}; }}}};
}
const NOW = new Date('2026-12-13T10:00:00Z'), days = n => new Date(NOW.getTime() + n * 86400000);
const PAGE = 'a'.repeat(32), OTHER = 'b'.repeat(32);
const ITEMS = [{page: PAGE, who: 'Birch Bank', kinds: ['done', 'drop']}, {page: OTHER, who: 'Maple & Co', kinds: ['done', 'ask']}, {page: OTHER, who: 'Maple & Co', kinds: ['req', 'skip']}, {page: PAGE, who: 'Birch Bank', kinds: ['rev']}, {page: PAGE, who: 'Birch Bank', kinds: ['not', 'hide']}, {page: OTHER, who: 'Maple & Co', kinds: ['done', 'not', 'ask']}];
const BODY = {html: 'x[[press:0]]y[[press:1]][[press:2]][[press:3]][[press:4]][[press:5]]', text: 'x\n[[press:0]]\n[[press:1]]\n[[press:2]]\n[[press:3]]\n[[press:4]]\n[[press:5]]'};
const linksOf = text => text.match(/https:\/\/\S+\/act\/\S+/g) || [];
const open = (env, url, method = 'GET', now = NOW) => act(new Request(url, {method}), env, now);
const api = async (env, install, path = '', body) => presses(new Request(`https://x/api/mail/presses${path}`, {method: body ? 'POST' : 'GET', headers: {'x-api-key': `JPF1.${install}.${await tokenFor(install, env, 'ai')}`}, ...(body && {body: JSON.stringify(body)})}), env, NOW);

test('opening a link changes nothing; its button saves once; the app collects it and the name is gone', async () => {
  const {env, db} = setup(), {text} = await withPresses(env, 'install-one', BODY, ITEMS, 'en', NOW);
  const [done, drop] = linksOf(text);
  for (const method of ['GET', 'HEAD', 'GET']) assert.equal((await open(env, drop, method)).status, 200);
  assert.deepEqual((await (await api(env, 'install-one')).json()).presses, [], 'a scanner that opens every link presses nothing');
  const asked = await (await open(env, drop)).text();
  assert.match(asked, /Dismiss Birch Bank\?[\s\S]*<form method="post"><button>Dismiss<\/button>/);
  assert.match(await (await open(env, drop, 'POST')).text(), /Saved[\s\S]*the next time it is open/);
  assert.match(await (await open(env, drop, 'POST')).text(), /Already saved/);
  assert.match(await (await open(env, done, 'POST')).text(), /Already saved/, 'Done after Dismiss on the same person: one answer, as in Telegram');
  assert.deepEqual((await (await api(env, 'install-two')).json()).presses, [], 'another install reads nothing');
  const {presses: waiting} = await (await api(env, 'install-one')).json();
  assert.deepEqual(waiting.map(({what, page}) => ({what, page})), [{what: 'drop', page: PAGE}]);
  await api(env, 'install-two', '/applied', {ids: [waiting[0].id]});
  assert.equal((await (await api(env, 'install-one')).json()).presses.length, 1, 'and cannot clear it');
  await api(env, 'install-one', '/applied', {ids: [waiting[0].id]});
  assert.deepEqual((await (await api(env, 'install-one')).json()).presses, []);
  assert.deepEqual({...db.prepare('SELECT page, who FROM mail_presses WHERE id = ?').get(waiting[0].id)}, {page: '', who: ''});
  assert.match(await (await open(env, drop)).text(), /Already saved/);
  assert.equal((await presses(new Request('https://x/api/mail/presses'), env, NOW)).status, 401);
});

test('every button the engine can write has its link, its question in seven languages, and reaches the app', async () => {
  for (const [locale, words] of Object.entries(catalogs)) {
    const {env} = setup(), {text} = await withPresses(env, 'install-one', BODY, ITEMS, locale, NOW);
    const seen = [];
    for (const url of linksOf(text)) {
      const page = await (await open(env, url)).text(), kind = url.split('/').at(-1);
      assert.ok(page.includes(`<html lang="${locale}">`) && page.includes(words[`press_${kind}`]), `${locale} ${kind}`);
      assert.doesNotMatch(page, /\{who\}|Maple & Co/);
      seen.push(kind);
    }
    assert.deepEqual(seen, ['done', 'drop', 'done', 'ask', 'req', 'skip', 'rev', 'not', 'hide', 'done', 'not', 'ask']);
  }
  const {env} = setup(), all = linksOf((await withPresses(env, 'install-one', BODY, ITEMS, 'en', NOW)).text);
  for (const n of [0, 3, 5, 6]) await open(env, all[n], 'POST');
  assert.deepEqual((await (await api(env, 'install-one')).json()).presses.map(press => press.what), ['done', 'drop', 'skip', 'rev'], 'the page is the second tap an offer asks for');
});

test('a link ends after 14 days; a wrong one, or a button its item does not have, does not work', async () => {
  const {env} = setup(), [done] = linksOf((await withPresses(env, 'install-one', BODY, ITEMS, 'en', NOW)).text);
  assert.equal((await open(env, done, 'GET', days(13))).status, 200);
  for (const [url, now] of [[done, days(14)], [done.replace(/done$/, 'rev'), NOW], [done.replace(/act\/./, 'act/g'), NOW], ['https://x/act/', NOW]]) assert.equal((await open(env, url, 'POST', now)).status, 410, url);
  assert.deepEqual((await (await api(env, 'install-one')).json()).presses, []);
  await open(env, done, 'POST', days(13));
  await withPresses(env, 'install-two', BODY, ITEMS, 'en', days(20));   // the clean-up of old rows runs here
  assert.equal((await (await api(env, 'install-one')).json()).presses.length, 1, 'a press on the last day waits 14 days more for the app');
});

test('an item that is not valid draws nothing, and a failed write never costs the mail', async () => {
  const {env} = setup();
  for (const bad of [{...ITEMS[0], page: 'x'}, {...ITEMS[0], kinds: ['drop', 'rm']}, {...ITEMS[0], who: ''}, null]) assert.equal((await withPresses(env, 'i', {html: 'a[[press:0]]', text: 'a[[press:0]]'}, [bad], 'en', NOW)).html, 'a');
  const broken = {STATS: {prepare: () => ({bind: () => ({run: async () => { throw new Error('down'); }, first: async () => { throw new Error('down'); }})})}};
  assert.equal((await withPresses(broken, 'i', {html: 'a[[press:0]]', text: 'a[[press:0]]'}, [ITEMS[0]], 'en', NOW)).text, 'a');
});

test('the same reminder held three times in a day is still printed once, with working links', async () => {
  const {env, sent} = setup(), account = await createAccount(env, 'ana@example.com', NOW, {plan: 'trial'});
  await link(env, account, 'install-one', NOW);
  env.STATS.db.exec("UPDATE pro_accounts SET email_confirmed_at = '2026-12-01T00:00:00Z'");
  const key = `JPF1.install-one.${await tokenFor('install-one', env, 'ai')}`;
  for (const hour of [1, 5, 9]) {
    const body = {subject: 'Your focus', kind: 'activity', html: '<b>Your focus</b>\n\n<b>Birch Bank</b>\nWaiting 3 days.\n[[press:0]]', presses: [ITEMS[0]]};
    const answer = await notify(new Request('https://x', {method: 'POST', headers: {'x-api-key': key}, body: JSON.stringify(body)}), env, new Date(NOW.getTime() + hour * 3600000));
    assert.equal((await answer.json()).ok, true);
  }
  await sendDigests(env, days(1));
  assert.equal(sent.length, 1);
  assert.equal(linksOf(sent[0].text).length, 2, 'one reminder, its two links');
  assert.match(sent[0].html, /class="jp-press"[^>]*>Dismiss<\/a>/);
  assert.match(sent[0].html.split('</head>')[0], /\.jp-press/, 'its dark colours are in the head: a mail app may drop a style in the body');
  assert.doesNotMatch(sent[0].html + sent[0].text, /\[\[press/);
});
