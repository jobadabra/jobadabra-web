// The one daily message (api/daily.js, shared/daily-mail.js): one e-mail a day at 10:00 the person's time with everything that waits, nothing when nothing waits and nothing changed, less often when they stay away. Fake sender only.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {address, notify} from '../../../api/account-email.js';
import {list, tick} from '../../../api/daily.js';
import {choices} from '../../../api/mail-choices.js';
import {sendDigests} from '../../../api/mail-held.js';
import {mailNight} from '../../../api/ready-mail.js';
import {cleanPart, cleanParts, drawParts, dueNow, gapDays, joinMatches, localOf, oneLine} from '../../../shared/daily-mail.js';
import {tokenFor} from '../../../shared/guard.js';
import {digest} from '../../../shared/hosted-notify.js';
import {dropInstall} from '../../../shared/install-names.js';
import {mailText} from '../../../shared/mail-copy.js';
import {resetRuleCache} from '../../../shared/mail-registry.js';
import {NOTIFICATION_LANGUAGES} from '../../../shared/notification-language.js';

const sql = file => readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8');
const FILES = ['0015_ai_calls.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_mail.sql', '0085_mail_held.sql', '0135_mail_on.sql', '0138_mail_rule.sql', '0139_mail_held_row.sql', '0141_notification_language.sql', '0172_mail_presses.sql', '0173_install_names.sql'];
function d1(files) {
  resetRuleCache();
  const db = new DatabaseSync(':memory:');
  for (const file of files) db.exec(sql(file));
  db.exec('CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who))');
  db.exec('CREATE TABLE revoked (who TEXT PRIMARY KEY, reason TEXT, created_at TEXT)');
  db.exec('CREATE TABLE hosted_schedules (account TEXT, install TEXT, email_channel INTEGER)');
  db.exec('CREATE TABLE ready_batches (id TEXT, install TEXT, mailed_at TEXT)');
  db.exec('CREATE TABLE ready_jobs (batch TEXT, state TEXT, cleared_at TEXT)');
  const statement = (text, args = []) => ({bind: (...values) => statement(text, values), run: async () => db.prepare(text).run(...args),
    all: async () => ({results: db.prepare(text).all(...args)}), first: async () => db.prepare(text).get(...args) ?? null});
  return {db, prepare: text => statement(text), batch: async all => { for (const one of all) await one.run(); }};
}
const at = text => new Date(text);
const MON = '2026-12-14', ten = day => at(`${day}T09:00:00Z`);   // 10:00 in Zurich (winter)
const PARTS = [
  {id: 'forms', row: 'app-ready', n: 3, short: '3 forms to send', title: 'Forms filled, ready to send', lines: ['Dialysis Nurse · Demo Klinik'], button: {text: 'Review the 3 forms', url: 'https://www.jobadabra.top/open?view=sessions'}, keys: ['f1', 'f2', 'f3']},
  {id: 'reply', n: 1, short: '1 reply', title: 'Person waits for your answer', lines: [{text: 'Anna Example, Demo Pflege', press: {page: 'a'.repeat(32), who: 'Demo Pflege', kinds: ['done', 'drop']}}], keys: ['r1']},
  {id: 'sent', row: 'app-applied', title: 'Done for you: 2 applications sent.', keys: ['s1', 's2'], quiet: true, once: true},
];
async function person({files = [...FILES, '0174_daily_message.sql'], installs = ['install-aaaa']} = {}) {
  const sent = [], store = new Map();
  const e = {MAIL: 'on', STATS: d1(files), STATS_SALT: 'salt', UNSUB_SECRET: 'u', WAITLIST: {get: async k => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }},
    EMAIL: {send: async mail => { if (e.broken) throw new Error('down'); sent.push(mail); return {messageId: `m${sent.length}`}; }}};
  const call = async (fn, method, body, {install = installs[0], now = at(`${MON}T07:00:00Z`)} = {}) =>
    (await fn(new Request('https://x/api', {method, headers: {'x-api-key': `JPF1.${install}.${await tokenFor(install, {STATS_SALT: 'salt'}, 'ai')}`}, ...(body && {body: JSON.stringify(body)})}), e, now)).json();
  await call(address, 'PUT', {email: 'me@example.com'});
  e.STATS.db.prepare("UPDATE pro_accounts SET email_confirmed_at = 'x'").run();
  const account = e.STATS.db.prepare('SELECT id FROM pro_accounts').get().id;
  for (const install of installs.slice(1)) e.STATS.db.prepare("INSERT INTO pro_devices (account, install, added_at, last_seen) VALUES (?, ?, 'x', 'x')").run(account, install);
  sent.length = 0;
  const give = (parts = PARTS, when = `${MON}T07:00:00Z`, {install, cameAt = when, tz = 'Europe/Zurich'} = {}) => call(list, 'PUT', {tz, cameAt, parts}, {install, now: at(when)});
  return {e, sent, call, give, account, held: () => e.STATS.db.prepare('SELECT COUNT(*) AS n FROM mail_held').get().n};
}

test('one mail at 10:00 the person\'s time joins everything, one button a part and none an item', async () => {
  const {e, sent, give, call, held} = await person();
  assert.deepEqual(await give(), {ok: true, sentAt: ''});
  await call(notify, 'POST', {subject: 'Weekly', html: '<b>Weekly report</b>', kind: 'activity', mail: 'app-weekly'});
  await call(notify, 'POST', {subject: '5 new matches', html: '<b>5 new matches</b>', mail: 'app-matches'});
  assert.equal(sent.length, 0, 'new matches join, they do not go by themselves');
  await sendDigests(e, at(`${MON}T05:30:00Z`));
  await tick(e, at(`${MON}T08:55:00Z`));
  assert.equal(sent.length, 0, 'nothing before 10:00, not even the old digest');
  assert.equal((await tick(e, ten(MON))).sent, 1);
  const [mail] = sent;
  assert.equal(mail.subject, 'Jobadabra · 3 forms to send, 1 reply');
  for (const words of ['Forms filled, ready to send', 'Dialysis Nurse · Demo Klinik', 'Anna Example', 'Weekly report', '5 new matches', '2 applications sent']) assert.ok(mail.html.includes(words) && mail.text.includes(words), words);
  assert.equal(mail.html.split('Review the 3 forms').length - 1, 1);
  assert.ok(!/\/act\//.test(mail.html + mail.text), 'no Done or Dismiss of an item in the mail (owner, 16 Dec 2026): the app or its page does that');
  assert.ok(!/\[\[press/.test(mail.html + mail.text));
  assert.ok(mail.html.includes('Stop these emails') && mail.text.includes('Stop these emails'), 'the footer keeps its stop link (a "yours" mail has no Email settings link: shared/mail-footer.js)');
  assert.match(mail.headers?.['List-Unsubscribe'] || '', /^<https:\/\//, 'and the one-press unsubscribe header');
  assert.equal(held(), 0);
  await tick(e, at(`${MON}T09:05:00Z`));
  assert.equal(sent.length, 1, 'one a day');
});

test('what still waits is said again once a day, new or not; what was done once is not said twice, and alone it sends nothing', async () => {
  const {e, sent, give, call} = await person();
  await give();
  await tick(e, ten(MON));
  await give(PARTS, '2026-12-15T07:00:00Z');
  // Why (owner, 22 Dec 2026: "This information should reach the user at least once per day"): before, the same list was silent the next day.
  await tick(e, ten('2026-12-15'));
  assert.equal(sent.length, 2);
  assert.ok(sent[1].html.includes('Forms filled') && !sent[1].html.includes('applications sent'));
  await tick(e, at('2026-12-15T10:30:00Z'));
  assert.equal(sent.length, 2, 'once a day');
  await give([{...PARTS[0], n: 4, short: '4 forms to send', keys: ['f1', 'f2', 'f3', 'f4']}, PARTS[2]], '2026-12-16T07:00:00Z');
  await tick(e, ten('2026-12-16'));
  assert.equal(sent.length, 3);
  assert.equal(sent[2].subject, 'Jobadabra · 4 forms to send');
  assert.ok(!sent[2].html.includes('applications sent'));
  await give([{...PARTS[0], n: 5, keys: ['f1', 'f5']}, PARTS[2]], '2026-12-17T07:00:00Z');
  await tick(e, ten('2026-12-17'));
  assert.equal(sent.length, 4);
  assert.ok(!sent[3].html.includes('applications sent'), 'still listed by the app, still not said again');
  await give([PARTS[2]], '2026-12-18T07:00:00Z');
  assert.equal((await tick(e, ten('2026-12-18'))).nothing, 1, 'nothing waits and nothing is new');
  assert.equal(sent.length, 4);
  // What our servers add (the week, the insight) is told once: never a mail a day.
  await call(notify, 'POST', {subject: 'x', html: 'x', kind: 'activity', mail: 'app-weekly', part: {...WEEK, once: false}}, {now: at('2026-12-19T07:00:00Z')});
  await tick(e, ten('2026-12-19'));
  assert.equal(sent.length, 5);
  assert.equal((await tick(e, ten('2026-12-20'))).nothing, 1, 'the same week is not sent again the next day');
  // What the app only tells carries `once` in its own list (jobadabra desktop/lib/daily-parts.js: matches, few, sent, tailored, unread, updates): said one day, silent the next.
  const news = {id: 'matches', title: '2 new strong matches', lines: ['Data Engineer'], keys: ['m1'], once: true};
  await give([news], '2026-12-21T07:00:00Z');
  await tick(e, ten('2026-12-21'));
  const told = sent.length;
  await give([news], '2026-12-22T07:00:00Z');
  assert.equal((await tick(e, ten('2026-12-22'))).nothing, 1, 'the same news in the app list is not sent again');
  assert.equal(sent.length, told);
  await give([{...news, once: undefined}], '2026-12-23T07:00:00Z');
  await tick(e, ten('2026-12-23'));
  assert.equal(sent.length, told + 1, 'only the mark decides: without `once` it waits, so it is said again');
});

test('a switch turned off for one mail and on again: what was told is not told again, what was never told is', async () => {
  const days = async later => {
    const {e, sent, give, call} = await person(), form = n => ({...PARTS[0], n, keys: [`new${n}`]});
    await give(); await tick(e, ten(MON));
    await call(choices, 'POST', {mail: 'app-applied', on: false});
    await give([form(4), later], '2026-12-15T07:00:00Z'); await tick(e, ten('2026-12-15'));
    await call(choices, 'POST', {mail: 'app-applied', on: true});
    await give([form(5), later], '2026-12-16T07:00:00Z'); await tick(e, ten('2026-12-16'));
    assert.equal(sent.length, 3);
    assert.ok(!sent[1].html.includes('applications sent'), 'off: left out');
    return sent[2].html.includes('applications sent');
  };
  assert.equal(await days(PARTS[2]), false, 'both were told on Monday');
  assert.equal(await days({...PARTS[2], keys: ['s1', 's2', 's3']}), true, 's3 was sent while the switch was off');
});

test('it goes less often the longer the person stays away, and daily again when they are back', () => {
  const now = at('2026-12-20T09:00:00Z'), ago = days => new Date(now - days * 86400000).toISOString();
  assert.deepEqual([0, 2.9, 3, 6.9, 7, 40].map(days => gapDays(ago(days), now)), [1, 1, 2, 2, 7, 7]);
  const due = (away, last, cadence) => dueNow({now, tz: 'Europe/Zurich', cameAt: ago(away), sentAt: ago(last), cadence});
  assert.deepEqual([due(0, 1), due(4, 1), due(4, 2), due(10, 6), due(10, 7), due(0, 1, 'weekly')], [true, false, true, false, true, false]);
});

test('a press on Done in a mail counts as coming back', async () => {
  const {e, sent, give} = await person();
  await give(PARTS, `${MON}T07:00:00Z`, {cameAt: '2026-12-01T07:00:00Z'});
  await tick(e, ten(MON));
  await give([{...PARTS[0], keys: ['new']}], '2026-12-15T07:00:00Z', {cameAt: '2026-12-01T07:00:00Z'});
  await tick(e, ten('2026-12-15'));
  assert.equal(sent.length, 1, 'away for two weeks: once a week');
  e.STATS.db.prepare("INSERT INTO mail_presses (token, install, page, kinds, who, locale, expires_at, pressed_at) VALUES ('t', 'install-aaaa', 'p', 'done', 'x', 'en', '2027-01-01', '2026-12-14T12:00:00Z')").run();   // a press in an older mail
  await tick(e, at('2026-12-15T09:05:00Z'));
  assert.equal(sent.length, 2);
});

test('each person\'s switch leaves its own part out; all off sends nothing', async () => {
  const {e, sent, give, call} = await person();
  await give([PARTS[0], PARTS[2]]);
  await call(choices, 'POST', {mail: 'app-ready', on: false});
  await tick(e, ten(MON));
  assert.ok(sent[0].html.includes('2 applications sent') && !sent[0].html.includes('Forms filled'));
  await call(choices, 'POST', {mail: 'app-applied', on: false});
  await give([{...PARTS[0], keys: ['x']}, {...PARTS[2], keys: ['y']}], '2026-12-15T07:00:00Z');
  assert.equal((await tick(e, ten('2026-12-15'))).nothing, 1);
  assert.equal(sent.length, 1);
});

test('a choice that cannot be read holds the mail, and a failed send is tried again half an hour later', async () => {
  const {e, sent, give} = await person();
  await give();
  e.broken = true;
  assert.equal((await tick(e, ten(MON))).kept, 1);
  e.broken = false;
  assert.equal((await tick(e, at(`${MON}T09:05:00Z`))).sent, 0);
  assert.equal((await tick(e, at(`${MON}T09:35:00Z`))).sent, 1);
  assert.equal(sent.length, 1);
  await give([{...PARTS[0], keys: ['x']}], '2026-12-15T07:00:00Z');
  const prepare = e.STATS.prepare;
  e.STATS.prepare = text => { if (/FROM mail_off WHERE addr = \? AND list IN/.test(text)) throw new Error('D1 down'); return prepare(text); };
  assert.equal((await tick(e, ten('2026-12-15'))).kept, 1);
  assert.equal(sent.length, 1);
});

test('what our servers did while the app was closed joins as lines; what the app has seen since is the app\'s to say', async () => {
  const {e, sent, give, account} = await person();
  await give([PARTS[1]], '2026-12-13T18:00:00Z');
  e.STATS.db.prepare('INSERT INTO hosted_schedules VALUES (?, ?, 1)').run(account, 'install-aaaa');
  const match = (job, fit) => ({job, title: `Nurse ${job}`, company: 'Demo Spital', fit, url: 'https://example.com/1'});
  assert.equal((await digest(e, account, [match('a', 91), match('b', 70)], at(`${MON}T02:00:00Z`))).why, 'daily');
  await digest(e, account, [match('c', 80)], at(`${MON}T06:00:00Z`));
  e.STATS.db.exec("INSERT INTO ready_batches VALUES ('night', 'install-aaaa', NULL); INSERT INTO ready_jobs VALUES ('night', 'prepared', NULL)");
  assert.equal((await mailNight(e, {id: 'night', install: 'install-aaaa'}, at(`${MON}T05:00:00Z`))).skipped, 'daily');
  assert.equal(sent.length, 0);
  await tick(e, ten(MON));
  assert.equal(sent[0].subject, 'Jobadabra · 1 form to check, 1 reply, 3 new matches');
  assert.ok(sent[0].text.includes('3 · New matches') && sent[0].text.includes('Nurse a · Demo Spital (91)'));
  await digest(e, account, [match('d', 80)], at('2026-12-15T02:00:00Z'));
  await give([{...PARTS[0], keys: ['x']}], '2026-12-15T07:00:00Z');
  await tick(e, ten('2026-12-15'));
  assert.ok(!sent[1].text.includes('Nurse d'));
});

test('two installs on one address: one mail with both, and no press of an item in it', async () => {
  const {e, sent, give} = await person({installs: ['install-aaaa', 'install-bbbb']});
  await give();
  await give([{...PARTS[1], lines: [{...PARTS[1].lines[0], text: 'Ben Example', press: {...PARTS[1].lines[0].press, page: 'b'.repeat(32)}}], keys: ['r2']}], `${MON}T07:30:00Z`, {install: 'install-bbbb'});
  await tick(e, ten(MON));
  assert.equal(sent.length, 1);
  assert.ok(sent[0].html.includes('Anna Example') && sent[0].html.includes('Ben Example'));
  assert.equal(e.STATS.db.prepare('SELECT COUNT(*) AS n FROM mail_presses').get().n, 0);
  await dropInstall(e, e.STATS.db.prepare('SELECT id FROM pro_accounts').get().id, 'install-bbbb');
  assert.equal(e.STATS.db.prepare('SELECT COUNT(*) AS n FROM daily_lists').get().n, 1);
});

test('only the app\'s own key hands over a list; turning e-mail off takes it back; old lists are deleted', async () => {
  const {e, give, call} = await person();
  assert.equal((await list(new Request('https://x/api', {method: 'PUT', body: '{}'}), e)).status, 401);
  assert.equal((await call(list, 'PUT', {parts: 'x'})).reason, 'bad_request');
  assert.equal((await call(list, 'PUT', {parts: [], more: 'x'.repeat(40000)})).reason, 'too_large');
  await give();
  assert.equal((await call(list, 'DELETE')).ok, true);
  const lists = () => e.STATS.db.prepare('SELECT COUNT(*) AS n FROM daily_lists').get().n;
  assert.equal(lists(), 0);
  await give();
  await tick(e, at('2027-01-20T00:00:00Z'));
  assert.equal(lists(), 0);
});

test('a part is plain text with a link to our own site only', async () => {
  const part = cleanPart({id: 'forms', title: ' A [[press:0]] b ', n: -4, button: {text: 'Go', url: 'https://evil.example/'}, lines: ['x'], keys: [1]});
  assert.deepEqual([part.title, part.n, part.button, part.keys], ['A b', 0, null, ['1']]);
  assert.equal(cleanPart({id: 'forms'}), null);
  const {e, sent, give} = await person();
  await give([{...PARTS[0], title: '<img src=x>'}]);
  await tick(e, ten(MON));
  assert.ok(sent[0].html.includes('&lt;img src=x&gt;') && !sent[0].html.includes('<img src=x>'));
  assert.deepEqual(localOf(at('2026-12-14T23:30:00Z'), 'Asia/Tokyo'), {day: '2026-12-15', hour: 8, monday: false});
});

test('an older app, or a site without the new tables, keeps today\'s mails', async () => {
  for (const files of [[...FILES, '0174_daily_message.sql'], FILES]) {
    const {e, sent, call, held} = await person({files});
    await call(notify, 'POST', {subject: 'New', html: '<b>New matches</b>', mail: 'app-matches'});
    assert.equal(sent.length, 1);
    await call(notify, 'POST', {subject: 'Done', html: '<b>Done</b>', kind: 'activity'});
    await sendDigests(e, at('2026-12-15T05:30:00Z'));
    assert.deepEqual([sent.length, held()], [2, 0]);
  }
});

test('the lines our servers write exist in every language', () => {
  for (const locale of NOTIFICATION_LANGUAGES) for (const key of ['matchesPart', 'readyPart', 'readyShort']) for (const count of [1, 3, 5, 21]) {
    const words = mailText(locale, key, {count});
    assert.ok(words && !/[{}]/.test(words), `${locale} ${key}`);
    if (key !== 'readyShort' && locale !== 'en') assert.notEqual(words, mailText('en', key, {count}));
  }
});

// Owner, 14 Dec 2026: "the mail now is very disorganized" · "Beside Done and Dismiss there should be 'See it'" · "New matches should list a few matches".
const OPEN = 'https://www.jobadabra.top/open?view=jobs', ID = 'c'.repeat(32);
const ITEMS = [
  {id: 'mail', n: 1, short: '1 question', title: 'Which job is this for?', lines: [{text: 'Studio Partner', chip: 'Tue 15 Dec 15:00', sub: 'Calendar invitation: audit', see: {text: 'Answer', url: `${OPEN}&item=${ID}`}, press: {page: ID, who: 'Studio Partner', kinds: ['not', 'hide']}}], keys: ['w1']},
  {id: 'matches', row: 'app-matches', n: 141, short: '141 new matches', title: 'New matches', lines: [{text: 'Platform Engineer', sub: 'Birch Bank', fit: 77, url: `${OPEN}&item=${'d'.repeat(16)}`}], more: {text: 'See all 141', url: OPEN}, keys: ['m1']},
];
test('an item is one line, its status and a link to itself, never the AI\'s reason or buttons of its own; a match its fit and link, then one button', async () => {
  const {e, sent, give} = await person();
  await give(ITEMS);
  await tick(e, ten(MON));
  const [{html, text}] = sent;
  for (const words of ['Studio Partner', 'Tue 15 Dec 15:00', 'Birch Bank', 'See all 141']) assert.ok(html.includes(words) && text.includes(words), words);
  for (const words of ['Calendar invitation: audit', '>Answer<', 'Not a job', 'Dismiss']) assert.ok(!html.includes(words) && !text.includes(words), words);
  assert.ok(html.includes(`<a href="${OPEN.replace(/&/g, '&amp;')}&amp;item=${ID}"`), 'the name opens the item');
  assert.match(html, /<a href="[^"]*item=d{16}"[^>]*>Platform Engineer<\/a>[\s\S]*>77</);
});

test('a link of an item goes to our own /open page only, and a fit is a number from 0 to 100', () => {
  const line = given => cleanPart({id: 'matches', title: 'x', lines: [{text: 'a', ...given}]}).lines[0];
  for (const url of ['https://evil.example/open?view=jobs', 'javascript:alert(1)', 'https://www.jobadabra.top/act/x/done', 'https://www.jobadabra.top.evil.example/open']) assert.deepEqual(line({url, see: {text: 'See it', url}}), {text: 'a'}, url);
  assert.deepEqual(line({fit: 200}), {text: 'a'});
  assert.deepEqual(line({fit: '77'}), {text: 'a'});
  assert.equal(line({fit: 0}).fit, 0);
});

test('a line given as words is only its words (not "function sub()", read off a string)', () => {
  assert.deepEqual(cleanPart({id: 'forms', title: 'x', lines: ['Dialysis Nurse · Demo Klinik']}).lines, [{text: 'Dialysis Nurse · Demo Klinik'}]);
});

// Owner, 15 Dec 2026: "change the email title to be more suggestive to have a prefix" · "Right now it's too much text. It's like a novel." (picture approved the same day).
const WEEK = {id: 'week', title: 'Your week', keys: ['week:1'], once: true, listTitle: 'What to change',
  figures: [{n: '1', label: 'sent'}, {n: '36', label: 'good fits waiting'}, {n: '876', label: 'new jobs'}, {n: '8%', label: 'replied (usual 25%)', low: true}],
  lines: ['Send the prepared applications', 'Apply within 3 days of posting'], more: {text: 'Full report', url: 'https://www.jobadabra.top/open?view=insights'}};
test('the week comes as a few figures and short bullets, never the long report; the subject starts with our name, the title does not', async () => {
  const {e, sent, give, call} = await person();
  await give([PARTS[1]]);
  const report = {subject: 'Search analysis', html: '<b>Search analysis</b>\nQuiet week with 1 application sent, while 38 prepared applications wait.', kind: 'activity', mail: 'app-weekly'};
  await call(notify, 'POST', {...report, part: {...WEEK, figures: [{n: '0', label: 'sent'}], keys: ['week:0']}}, {now: at(`${MON}T06:00:00Z`)});
  await call(notify, 'POST', {...report, part: WEEK}, {now: at(`${MON}T06:30:00Z`)});
  await tick(e, ten(MON));
  const [mail] = sent;
  assert.equal(mail.subject, 'Jobadabra · 1 reply');
  assert.match(mail.html, /<h1[^>]*>1 reply<\/h1>/);
  for (const words of ['To do today', 'Your week', '876', 'good fits waiting', 'What to change', 'Apply within 3 days of posting', '/open?view=insights']) { assert.ok(mail.html.includes(words), `html: ${words}`); assert.ok(mail.text.includes(words), `text: ${words}`); }
  assert.ok(!mail.html.includes('Quiet week') && !mail.text.includes('Quiet week'), 'the long report stays behind Full report');
  assert.ok(!mail.html.includes('>0</span>'), 'only the newest week');
  assert.ok(mail.html.indexOf('Anna Example') < mail.html.indexOf('Your week'), 'what to do comes first');
  assert.ok(!mail.html.includes('background:#ffb224;color:#14110c;text-decoration:none;font-weight:600;border-radius:8px;padding:11px 18px'), 'no main button: each row has its own');
});

// Owner, 16 Dec 2026, of the daily mail: "these parts are too wordy. They just don't look [good] in the email. They're not readable."
// 21 Dec 2026: the plain text said "+1 more" after it had named both forms; it counted the one line that holds the names.
test('a part of names only says no "+N more", in the plain text as in the HTML: both forms are named', () => {
  const {html, text} = drawParts(cleanParts([{id: 'forms', n: 2, short: '2 ready to send', title: 'Forms filled, ready to send', lines: ['Product Designer · Maple Health, UX Researcher · Birch Bank'], button: {text: 'Review the 2 forms', url: OPEN}, keys: ['s:1', 's:2']}]));
  for (const drawn of [html, text]) { for (const name of ['Maple Health', 'Birch Bank', 'Review the 2 forms']) assert.ok(drawn.includes(name), name); assert.doesNotMatch(drawn, /\+\d+ more/); }
});

test('a part shows 3 items, one line each, then "+N more" and its one button', () => {
  const item = n => ({text: `Studio ${n}`, chip: 'Interview scheduled', sub: 'The AI says why', see: {text: 'Answer', url: `${OPEN}&item=${String(n).repeat(32)}`}});
  const {html, text} = drawParts(cleanParts([{id: 'which', n: 8, short: '8 questions', title: 'Which job is this for?', lines: [1, 2, 3, 4].map(item), button: {text: 'Answer the 8 questions', url: OPEN}, keys: ['w']}]));
  assert.ok(html.includes('Studio 3') && !html.includes('Studio 4') && !html.includes('The AI says why'), html);
  assert.equal(html.split('Answer the 8 questions').length - 1, 1); assert.ok(html.includes('+5 more') && text.includes('+5 more'));
  assert.ok(!/\[\[press/.test(html + text));
});

test('a part with items and a plain line shows the plain line as an item too, never drops it', () => {
  const {html, text} = drawParts(cleanParts([{id: 'reply', n: 2, short: '2 replies', title: 'Person waits', lines: [{text: 'Lumen Studio', chip: 'Reply received'}, 'Kestrel Health'], keys: ['r']}]));
  assert.ok(html.includes('Lumen Studio') && html.includes('Kestrel Health') && text.includes('Kestrel Health'), html);
});

test('the app\'s matches and our servers\' are one section: the counts added, the 3 best by score, one button with the added count', () => {
  const app = {id: 'matches', n: 104, short: '104 new matches', title: 'New matches', lines: [{text: 'A', fit: 88}, {text: 'B', fit: 70}], button: {text: 'See the 104 new matches', url: OPEN}, more: {text: 'See all 104', url: OPEN}, keys: ['m:1']};
  const ours = {id: 'matches', n: 20, title: '20 new matches', lines: [{text: 'C', sub: 'Quarry', fit: 82}, 'D · Old · fit 75'], button: {text: 'Open in the app', url: OPEN}, keys: ['m:9']};
  const [one, ...rest] = joinMatches(cleanParts([app, {id: 'forms', title: 'Forms', keys: []}, ours]));
  assert.deepEqual([one.n, one.lines.map(line => line.text), one.button.text, one.keys, rest.map(part => part.id)], [124, ['A', 'C', 'B', 'D · Old · fit 75'], 'See the 124 new matches', ['m:1', 'm:9'], ['forms']]);
  const {html} = drawParts([one]);
  assert.ok(html.includes('Quarry') && !html.includes('D · Old'), 'the 3 best: A, C, B'); assert.ok(!html.includes('See all') && html.includes('See the 124 new matches'));
});

test('the day\'s insight is two lines: the finding, then the next step', () => {
  const {html, text} = drawParts(cleanParts([{id: 'insight', row: 'app-insights', title: '💡 Insight', lines: ['Recruiters got you all 8 interviews.', 'Next step: answer them the same day.'], keys: ['i:1']}]));
  assert.ok(html.includes('Recruiters got you all 8 interviews.') && html.includes('Next step: answer them the same day.'));
  assert.equal(text, '💡 Insight\nRecruiters got you all 8 interviews.\nNext step: answer them the same day.');
});

// Owner, 19 Dec 2026, of the daily mail with 8 questions, 5 form questions and 1 reply waiting: "Too many yellow buttons. Or too big. So basically the user can get a bit too overwhelmed."
test('every action in the mail is the same text link with an arrow, the first to-do too: no filled button (owner, 19 Dec 2026)', () => {
  const part = (id, n, label, more = {}) => ({id, n, title: `${label} title`, lines: [{text: `${label} item`, chip: 'Reply received'}], button: {text: `Do ${label}`, url: OPEN}, keys: [id], ...more});
  const {html, text} = drawParts(cleanParts([part('reply', 1, 'reply'), part('which', 8, 'which'), {id: 'forms', n: 5, short: '5 form questions', title: 'Form questions', lines: ['Data consent', 'Notice period'], button: {text: 'Do forms', url: OPEN}, keys: ['f']},
    part('matches', 12, 'matches', {lines: [{text: 'Platform Engineer', fit: 80}]})]));
  const filled = html.match(/<a [^>]*background:[^>]*>[^<]*<\/a>/g) || [];
  assert.deepEqual(filled, [], 'no filled button');
  for (const label of ['Do reply →', 'Do which →', 'Do forms →', 'Do matches →']) assert.ok(html.includes(label), label);
  for (const label of ['Do reply', 'Do which', 'Do forms', 'Do matches']) assert.ok(text.includes(label), `text: ${label}`);
  assert.ok(html.includes('Data consent · Notice period') && !html.includes('Form questions ·'), 'the names, not the title the short line already says');
});

test('a long insight is one line in the mail, cut at a clause; a short one stays whole', () => {
  const long = 'Go is missing from your profile but appears in 37% of eligible jobs (42 of 113), and 6 good-fit matches name it as a gap, which suggests a real gap.';
  assert.equal(oneLine(long), 'Go is missing from your profile but appears in 37% of eligible jobs (42 of 113)…');
  assert.equal(oneLine('Recruiters got you all 8 interviews.'), 'Recruiters got you all 8 interviews.');
  const {text} = drawParts(cleanParts([{id: 'insight', title: 'Insight', lines: [long, 'Add Go to your profile.'], keys: ['i']}]));
  assert.equal(text, 'Insight\nGo is missing from your profile but appears in 37% of eligible jobs (42 of 113)…\nAdd Go to your profile.');
});
