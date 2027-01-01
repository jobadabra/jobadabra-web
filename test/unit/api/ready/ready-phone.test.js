// Guard: safety, privacy — without it a stranger, a second phone, another site's page or an old link could open a person's filled form, or a waiting form could be mailed to an address nobody confirmed (api/ready-phone.js).
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {ready} from '../../../../api/ready.js';
import {erase} from '../../../../api/ready-erase.js';
import {tellPhone} from '../../../../api/ready-phone.js';
import {resetRuleCache} from '../../../../shared/mail-registry.js';
import {ME, SITE, call, fill, later, now, trial} from './held-trial.js';
import {tick} from '../../../../api/ready-tick.js';

const sql = file => readFileSync(new URL(`../../../../db/migrations/${file}`, import.meta.url), 'utf8');
/** A held form whose person has an address; `ended`: the run reported its form. */
async function waiting({confirmed = true, on = true, ended = true} = {}) {
  resetRuleCache();
  const sent = [], w = trial(ME, {MAIL: 'on', READY_PHONE: on ? 'on' : 'off', EMAIL: {send: async mail => { if (w.mailFails) throw new Error('down'); sent.push(mail); return {messageId: `m${sent.length}`}; }}}), db = w.e.STATS.db;
  for (const file of ['0083_mail.sql', '0085_mail_held.sql', '0135_mail_on.sql', '0138_mail_rule.sql', '0139_mail_held_row.sql', '0187_ready_phone.sql']) db.exec(sql(file));
  const account = db.prepare('SELECT name FROM pragma_table_info(?)').all('pro_accounts').map(each => each.name);
  assert.ok(account.includes('email_confirmed_at'));
  Object.assign(w, {sent, db, link: (n = -1) => /ready-form#([\w-]{43})/.exec(sent.at(n)?.text || sent.at(n)?.html || '')?.[1]});
  const {address} = await import('../../../../api/account-email.js'), {keyOf} = await import('./held-trial.js');
  assert.equal((await (await address(new Request('https://x/api', {method: 'PUT', headers: await keyOf(ME), body: JSON.stringify({email: 'alex@example.com'})}), w.e, now)).json()).ok, true);
  if (confirmed) db.exec("UPDATE pro_accounts SET email_confirmed_at = '2026-12-01T00:00:00Z'");
  sent.length = 0;
  w.batch = (await call(w.e, 'POST', 'batch', fill())).batch;
  await tick(w.e, now);
  if (ended) await w.finish(w.batch);
  return w;
}
const ask = async (w, method, sub, body, {cookie = '', origin = SITE, at = now, headers = {}} = {}) => {
  const response = await ready(new Request(`${SITE}/api/ready/phone/${sub}`, {method, headers: {...(origin ? {origin} : {}), ...(cookie ? {cookie} : {}), ...headers}, body: body === undefined ? undefined : JSON.stringify(body)}), w.e, at);
  return {status: response.status, cookie: (response.headers.get('set-cookie') || '').split(';')[0], set: response.headers.get('set-cookie') || '', ...(await response.json().catch(() => ({})))};
};
const row = w => w.db.prepare('SELECT * FROM ready_phone').get();

test('a held form is mailed at once, once, to the confirmed address, in the approved words, and names no employer', async () => {
  const w = await waiting();
  assert.equal(w.sent.length, 1);
  assert.deepEqual([w.sent[0].to, w.sent[0].subject], ['alex@example.com', 'An application waits for you']);
  assert.match(w.sent[0].text, /It is filled in and stays open on our servers for about 24 hours after this e-mail\. Check it on your phone and press Send\./);
  assert.match(w.sent[0].text, /The button works on the first phone that opens it\. Nothing is sent until you press Send\./);
  assert.doesNotMatch(w.sent[0].text + w.sent[0].html, /Practice Co|Office Assistant/);
  assert.equal(await tellPhone(w.e, {id: w.batch}, now), true);
  assert.equal(w.sent.length, 1, 'a run reported twice mails once');
  assert.ok(!JSON.stringify(row(w)).includes(w.link()), 'the link itself is not stored');
});

test('a form that waits for a robot check says so first, because such a check can run out (owner, 24 Dec 2026)', async () => {
  const w = await waiting({ended: false}), job = w.db.prepare('SELECT job FROM ready_jobs WHERE batch = ?').get(w.batch).job;
  w.db.prepare("INSERT INTO ready_held_press (install, job, batch, state, reason, confirmed, check_seen, at) VALUES (?, ?, ?, 'idle', '', 0, 1, 'x')").run(ME, job, w.batch);
  await w.finish(w.batch);
  assert.equal(w.sent[0].subject, 'A robot check waits for you');
  assert.match(w.sent[0].text, /The employer's site asks you to show that you are human\. Such a check can run out, so open the form soon\.[\s\S]*It is filled in/);
  assert.match(w.link(), /^[\w-]{43}$/);
});

test('no link leaves for an address nobody confirmed, with the switch off, or for a run that is not held; the morning mail is as before', async () => {
  for (const [why, options, change] of [['unconfirmed', {confirmed: false}], ['off', {on: false}], ['not held', {ended: false}, "UPDATE ready_batches SET held = 0"], ['no yes', {ended: false}, "UPDATE ready_consents SET withdrawn_at = 'x'"]]) {
    const w = await waiting(options);
    if (change) { w.db.exec(change); await w.finish(w.batch); }
    assert.equal(w.sent.filter(mail => /ready-form#/.test(mail.text + mail.html)).length, 0, why);
    assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM ready_phone').get().n, 0, why);
  }
});

test('a mail that did not go leaves no claim', async () => {
  const w = await waiting({ended: false});
  w.mailFails = true;
  await w.finish(w.batch);
  assert.equal(row(w), undefined);
});

test('the first phone gets the form and keeps it; a second phone, a wrong link and an ended form all get the same answer', async () => {
  const w = await waiting(), link = w.link();
  const first = await ask(w, 'POST', 'open', {link});
  assert.deepEqual([first.status, first.title, first.company, first.form.held, first.press.state], [200, 'Office Assistant', 'Practice Co', true, 'idle']);
  for (const part of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/api/ready/phone']) assert.ok(first.set.includes(part), part);
  assert.ok(!JSON.stringify(row(w)).includes(first.cookie.split('=')[1]), 'the phone\'s secret is not stored');
  assert.equal((await ask(w, 'POST', 'open', {link}, {cookie: first.cookie})).status, 200, 'the same phone again');
  assert.equal((await ask(w, 'GET', 'form', undefined, {cookie: first.cookie})).title, 'Office Assistant');
  const no = [await ask(w, 'POST', 'open', {link}), await ask(w, 'POST', 'open', {link: 'x'.repeat(43)}), await ask(w, 'POST', 'open', {}), await ask(w, 'GET', 'form'), await ask(w, 'GET', 'form', undefined, {cookie: `jp_form=${'y'.repeat(43)}`})];
  for (const reply of no) assert.deepEqual([reply.status, reply.error, reply.cookie], [410, 'link', '']);
  const late = await waiting();
  assert.equal((await ask(late, 'POST', 'open', {link: late.link()}, {at: later(24 * 60 + 11)})).status, 410);
});

test('the live view opens only for that phone, from our own page, for its own form, and as the person\'s', async () => {
  const w = await waiting(), {cookie} = await ask(w, 'POST', 'open', {link: w.link()});
  w.calls.length = 0;
  assert.equal((await ask(w, 'GET', 'live')).status, 410);
  assert.equal((await ask(w, 'GET', 'live', undefined, {cookie, origin: 'https://evil.example'})).status, 403);
  assert.equal((await ask(w, 'GET', 'live', undefined, {cookie, origin: ''})).status, 403);
  assert.equal(w.calls.length, 0);
  assert.equal((await ask(w, 'GET', 'live?job=j2', undefined, {cookie})).status, 200);
  assert.deepEqual([w.calls[0].pathname, w.calls[0].searchParams.get('job'), w.calls[0].searchParams.get('by')], ['/live', 'j1', 'person']);
  w.db.exec("UPDATE ready_consents SET withdrawn_at = 'x'");
  assert.equal((await ask(w, 'GET', 'live', undefined, {cookie})).status, 410, 'the yes was taken back');
});

test('the iPhone app brings its mobile data only with its switch on, only for the form its phone opened, and only as the person\'s', async () => {
  const w = await waiting(), {cookie} = await ask(w, 'POST', 'open', {link: w.link()});
  w.calls.length = 0;
  assert.deepEqual([(await ask(w, 'GET', 'net', undefined, {cookie})).status, (await ask(w, 'GET', 'app')).status], [404, 404], 'switched off');
  w.e.READY_PHONE_NET = 'on';
  assert.equal((await ask(w, 'GET', 'app')).status, 200);
  assert.equal((await ask(w, 'GET', 'net')).status, 410, 'nobody');
  assert.equal((await ask(w, 'GET', 'net', undefined, {cookie, origin: 'https://evil.example'})).status, 403);
  assert.equal(w.calls.length, 0);
  assert.equal((await ask(w, 'GET', 'net?job=j2', undefined, {cookie})).status, 200);
  assert.deepEqual([w.calls[0].pathname, w.calls[0].searchParams.get('job'), w.calls[0].searchParams.get('by')], ['/net', 'j1', 'person']);
  w.db.exec("UPDATE ready_consents SET withdrawn_at = 'x'");
  assert.equal((await ask(w, 'GET', 'net', undefined, {cookie})).status, 410, 'the yes was taken back');
  w.e.READY_PHONE = 'off';
  assert.equal((await ask(w, 'GET', 'app')).status, 404, 'no app without the phone page');
});

test('a new link goes to the person\'s own address, ends the old link and its phone, and is limited; the answer never says whether one went', async () => {
  const w = await waiting(), old = w.link(), {cookie} = await ask(w, 'POST', 'open', {link: old});
  assert.deepEqual([(await ask(w, 'POST', 'again', {link: old})).ok, w.sent.length], [true, 1], 'too soon');
  assert.deepEqual([(await ask(w, 'POST', 'again', {link: 'z'.repeat(43)}, {at: later(5)})).ok, w.sent.length], [true, 1], 'a made-up link');
  assert.deepEqual([(await ask(w, 'POST', 'again', {link: old}, {at: later(5)})).ok, w.sent.length, w.sent[1].to], [true, 2, 'alex@example.com']);
  assert.notEqual(w.link(), old);
  assert.equal((await ask(w, 'GET', 'form', undefined, {cookie, at: later(5)})).status, 410);
  assert.equal((await ask(w, 'POST', 'open', {link: old}, {at: later(5)})).status, 410);
  assert.equal((await ask(w, 'POST', 'open', {link: w.link()}, {at: later(5)})).status, 200);
  await ask(w, 'POST', 'again', {link: w.link()}, {at: later(10)});
  await ask(w, 'POST', 'again', {link: w.link()}, {at: later(15)});
  assert.equal(w.sent.length, 3, 'at most three links for a form');
});

test('a new link that could not be mailed leaves the phone and the link as they were', async () => {
  const w = await waiting(), link = w.link(), {cookie} = await ask(w, 'POST', 'open', {link});
  w.mailFails = true;
  await ask(w, 'POST', 'again', {link}, {at: later(5)});
  assert.equal((await ask(w, 'GET', 'form', undefined, {cookie, at: later(5)})).status, 200);
});

test('"was it sent?" is only written down, and only after a send nobody confirmed; it reserves nothing', async () => {
  const w = await waiting(), {cookie} = await ask(w, 'POST', 'open', {link: w.link()});
  assert.equal((await ask(w, 'POST', 'said', {sent: true}, {cookie})).status, 409);
  w.db.prepare("INSERT INTO ready_held_press (install, job, batch, state, reason, at) VALUES (?, 'j1', ?, 'sent', 'moved_on', 'x')").run(ME, w.batch);
  assert.equal((await ask(w, 'POST', 'said', {sent: 'yes'}, {cookie})).status, 400);
  assert.equal((await ask(w, 'POST', 'said', {sent: false}, {cookie})).status, 200);
  assert.deepEqual([row(w).said, w.db.prepare('SELECT submitted_at FROM ready_jobs').get().submitted_at, w.db.prepare('SELECT COUNT(*) AS n FROM ready_attempts').get().n], ['not_sent', null, 0]);
  assert.equal((await ask(w, 'GET', 'form', undefined, {cookie})).said, 'not_sent');
});

test('the phone\'s way in goes with the person\'s data and with the switch', async () => {
  const w = await waiting(), {cookie} = await ask(w, 'POST', 'open', {link: w.link()});
  w.e.READY_PHONE = 'off';
  assert.equal((await ask(w, 'GET', 'form', undefined, {cookie})).status, 404);
  w.e.READY_PHONE = 'on';
  await erase(w.e, ME, now);
  assert.equal(row(w), undefined);
  assert.equal((await ask(w, 'GET', 'form', undefined, {cookie})).status, 410);
});

test('the phone that has the form is told when the computer took the job, by the answer its page really asks for', async () => {
  const w = await waiting(), opened = await ask(w, 'POST', 'open', {link: w.link()});
  assert.equal((await ask(w, 'GET', 'form', undefined, {cookie: opened.cookie})).form.taken, undefined);
  assert.equal((await call(w.e, 'POST', 'lock', {job: 'j1', do: 'take'})).status, 200);
  const got = await ask(w, 'GET', 'form', undefined, {cookie: opened.cookie});
  assert.deepEqual([got.status, got.form.held, got.form.taken], [200, false, true]);
});
