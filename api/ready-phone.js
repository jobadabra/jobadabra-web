// The person's phone and a form our servers hold open for them: the e-mail that says it waits, its link, and the calls of the phone's page (website/public/ready-form.html).
// Owner, 23 Dec 2026: "Yes, with the 3 changes" (the screens), "it should be instant, as the form can expire" (one mail per form, beside the daily one), 24 hours. READY_PHONE = the switch, off by default.
// Design: the link carries a secret after "#", so no server log, referrer or mail scanner's plain read ever holds it. It lasts as long as the form and works on the FIRST phone that presses "Open the form"; that phone then
//   holds a cookie for this one form. The one exception: with their yes to Telegram the whole link passes through Telegram, which then has it. A new link ends the old one and its phone. Only hashes are stored. The form itself is the live view the app uses (api/ready-morning.js), the Send the same one attempt (api/ready-held-press.js).
// Invariants: every call asks again that the form is still held for its person (heldFor: the switch, the day, the yes, the money limit); a link goes only to the account's own CONFIRMED address and, after it, to the person's own private Telegram chat when they said yes to that (shared/phone-telegram.js); nothing here presses or reserves;
//   no secret, address or answer in a log. Guard: test/unit/api/ready/ready-phone.test.js.
import {addrOf} from '../shared/mail.js';
import {mailText} from '../shared/mail-copy.js';
import {SITE, esc} from '../shared/mail-frame.js';
import {recipientNotificationLanguage} from '../shared/notification-preference.js';
import {tellChat, telegramOn} from '../shared/phone-telegram.js';
import {accountOf} from '../shared/pro.js';
import {holds} from '../shared/ready-test.js';
import {deliver} from './mail-held.js';
import {heldFor} from './ready-held-press.js';
import {formOf} from './ready-held-state.js';
import {heldUntil} from './ready-hold.js';
import {morning} from './ready-morning.js';

export const PHONE_ROW = 'app-needs-you', MAX_LINKS = 3, LINK_GAP_MS = 2 * 60_000, COOKIE = 'jp_form';
const PATH = '/api/ready/phone', SECRET = /^[A-Za-z0-9_-]{43}$/;
export const phoneOn = env => env.READY_PHONE === 'on', appOn = env => phoneOn(env) && env.READY_PHONE_NET === 'on';   // appOn: the iPhone app (jobadabra-phone) may carry that form over the phone's mobile data
/** What the app says beside this mail's switch (api/mail-choices.js): `phone`: a form kept open on our server is mailed to this person at once; `confirm`: only once their address is confirmed; `telegram`: they may ask for the link in Telegram too. Nothing where the phone is off. */
export const phoneFor = (env, install, account) => (phoneOn(env) && holds(env, {task: 'fill', run: 'any', install}) ? {phone: true, ...(account?.email && !account.email_confirmed_at ? {confirm: true} : {}), ...(telegramOn(env) ? {telegram: true} : {})} : {});

const json = (data, status = 200, headers = {}) => Response.json(data, {status, headers: {'cache-control': 'no-store', ...headers}});
const secret = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hash = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(byte => byte.toString(16).padStart(2, '0')).join('');
const gone = () => json({ok: false, error: 'link'}, 410);   // one answer for a wrong, old, used or ended link: it tells nobody which
const batchRow = (env, id) => env.STATS.prepare('SELECT * FROM ready_batches WHERE id = ?').bind(id).first();
/** Is this very run still held for its person? */
const stillHeld = async (env, row, now) => !!row && (await heldFor(env, row.install, row.job, now))?.id === row.batch;

/** Did the held page last show a check that the person is human? Said in the message: such a check can run out (owner, 24 Dec 2026). */
const checkWaits = async (env, {install, job, batch}) => !!(await env.STATS.prepare('SELECT check_seen FROM ready_held_press WHERE install = ? AND job = ? AND batch = ?').bind(install, job, batch).first())?.check_seen;

// The e-mail, then the same link in Telegram. Only the e-mail's answer counts: Telegram is an extra that may fail quietly.
async function sendLink(env, account, {batch, job}, link, now) {
  const locale = await recipientNotificationLanguage(env, await addrOf(account.email));
  // The time in words a mail can keep: the site does not know the person's time zone, so it says how long, never a clock that may be wrong.
  const hours = Math.max(1, Math.floor((heldUntil(env, batch) - now.getTime()) / 3600_000));
  const check = await checkWaits(env, {install: batch.install, job, batch: batch.id}), subject = mailText(locale, check ? 'phoneCheckSubject' : 'phoneSubject'), first = check ? [mailText(locale, 'phoneCheck')] : [];
  const note = mailText(locale, 'phoneNote'), lines = [...first, mailText(locale, 'phoneIntro', {count: hours}), note];
  const url = `${SITE}/ready-form#${link}`, button = {text: mailText(locale, 'phoneButton'), url};
  const sent = await deliver(env, account, {subject, html: lines.map(line => `<p>${esc(line)}</p>`).join(''), text: lines.join('\n\n'),
    buttons: [button]}, now, {row: PHONE_ROW, install: batch.install, locale});
  if (sent.ok) await tellChat(env, account.id, {text: [subject, ...first, mailText(locale, 'phoneChat', {count: hours}), note].join('\n\n'), button});
  return sent;
}

/**
 * A run has ended with filled forms held open: one mail for each, at once. The row is the claim, so a run reported twice mails once; it is taken back when the mail did not go, so the usual morning mail (api/ready-mail.js) says it instead.
 * Never throws. -> true when every held form was told, so nothing else is mailed for this run.
 */
export async function tellPhone(env, row, now = new Date()) {
  try {
    const batch = phoneOn(env) ? await batchRow(env, row.id) : null;
    if (batch?.held !== 1) return false;
    const account = await accountOf(env, batch.install);
    if (!account?.email || !account.email_confirmed_at) return false;   // an address nobody confirmed may be a stranger's: it never gets the way into a filled form
    const {results} = await env.STATS.prepare("SELECT job FROM ready_jobs WHERE batch = ? AND cleared_at IS NULL AND state IN ('prepared', 'partial')").bind(batch.id).all();
    let told = 0;
    for (const {job} of results) {
      if (!await stillHeld(env, {install: batch.install, job, batch: batch.id}, now)) continue;
      const link = secret();
      const claim = await env.STATS.prepare('INSERT INTO ready_phone (batch, job, install, link, sent_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING').bind(batch.id, job, batch.install, await hash(link), now.toISOString()).run();
      if (!claim.meta?.changes) { told++; continue; }
      const sent = await sendLink(env, account, {batch, job}, link, now).catch(error => ({ok: false, reason: error.message}));
      if (sent.ok) { told++; continue; }
      console.error(`waiting form not mailed: ${String(sent.reason).slice(0, 60)}`);
      await env.STATS.prepare('DELETE FROM ready_phone WHERE batch = ? AND job = ? AND opened_at IS NULL').bind(batch.id, job).run();
    }
    return told > 0 && told === results.length;
  } catch (error) { console.error(`waiting form not told: ${error.message}`); return false; }
}

const cookieOf = request => { const found = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(request.headers.get('cookie') || '')?.[1] || ''; return SECRET.test(found) ? found : ''; };
const byPhone = async (env, request) => { const mine = cookieOf(request); return mine ? env.STATS.prepare('SELECT * FROM ready_phone WHERE phone = ?').bind(await hash(mine)).first() : null; };
const byLink = async (env, link) => (typeof link === 'string' && SECRET.test(link) ? env.STATS.prepare('SELECT * FROM ready_phone WHERE link = ?').bind(await hash(link)).first() : null);

/** What the page shows of this form now. `titleOf(row)` -> {title, company} from the sealed batch (api/ready.js), {} once it is gone. */
async function shown(env, row, now, titleOf) {
  const {form, press} = await formOf(env, row.install, row.job, now), {title = '', company = ''} = await titleOf(row).catch(() => ({}));
  return {ok: true, title: String(title).slice(0, 160), company: String(company).slice(0, 120), form: {held: form.held, until: form.until, ended: form.ended, check: form.check, ...(form.taken && {taken: true})}, press, said: row.said || ''};
}

// POST open {link}: the first phone that asks gets the form; the same phone asking again finds its own.
async function open(request, env, given, now, titleOf) {
  const row = await byLink(env, given?.link);
  if (!row || !await stillHeld(env, row, now)) return gone();
  const has = await byPhone(env, request);
  if (has && has.batch === row.batch && has.job === row.job) return json(await shown(env, row, now, titleOf));
  const phone = secret();
  const first = await env.STATS.prepare('UPDATE ready_phone SET phone = ?, opened_at = ? WHERE batch = ? AND job = ? AND link = ? AND phone IS NULL').bind(await hash(phone), now.toISOString(), row.batch, row.job, row.link).run();
  if (!first.meta?.changes) return gone();
  const seconds = Math.max(60, Math.floor((heldUntil(env, await batchRow(env, row.batch)) - now.getTime()) / 1000) + 3600);   // an hour more: what became of the Send can still be read
  return json(await shown(env, row, now, titleOf), 200, {'set-cookie': `${COOKIE}=${phone}; Path=${PATH}; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Strict`});
}

// POST again {link}: a link that was used elsewhere asks for a new one. It goes to the person's own address only, whoever asked, and the answer never says whether one went.
async function again(env, given, now) {
  const row = await byLink(env, given?.link), account = row && row.links < MAX_LINKS && now.getTime() - Date.parse(row.sent_at) >= LINK_GAP_MS && await stillHeld(env, row, now) ? await accountOf(env, row.install) : null;
  if (account?.email && account.email_confirmed_at) {
    const link = secret(), at = now.toISOString();
    const mine = await env.STATS.prepare('UPDATE ready_phone SET link = ?, links = links + 1, sent_at = ?, phone = NULL, opened_at = NULL WHERE batch = ? AND job = ? AND link = ?').bind(await hash(link), at, row.batch, row.job, row.link).run();
    if (mine.meta?.changes) {
      const sent = await sendLink(env, account, {batch: await batchRow(env, row.batch), job: row.job}, link, now).catch(error => ({ok: false, reason: error.message}));
      if (!sent.ok) {   // the link they hold may ask again, and the phone that has the form keeps it
        console.error(`new form link not mailed: ${String(sent.reason).slice(0, 60)}`);
        await env.STATS.prepare('UPDATE ready_phone SET link = ?, links = ?, sent_at = ?, phone = ?, opened_at = ? WHERE batch = ? AND job = ? AND link = ?').bind(row.link, row.links, row.sent_at, row.phone, row.opened_at, row.batch, row.job, await hash(link)).run();
      }
    }
  }
  return json({ok: true});
}

// POST said {sent}: the person's own answer to "Not confirmed yet". It is only written down: nothing is sent again from here.
async function said(env, row, given, now) {
  if (typeof given?.sent !== 'boolean') return json({ok: false, error: 'bad answer'}, 400);
  const {press} = await formOf(env, row.install, row.job, now);
  if (press.state !== 'sent' || press.confirmed) return json({ok: false, error: 'not asked'}, 409);
  await env.STATS.prepare('UPDATE ready_phone SET said = ?, said_at = ? WHERE batch = ? AND job = ?').bind(given.sent ? 'sent' : 'not_sent', now.toISOString(), row.batch, row.job).run();
  if (given.sent) await env.STATS.prepare('UPDATE ready_jobs SET submitted_at = COALESCE(submitted_at, ?) WHERE batch = ? AND job = ?').bind(now.toISOString(), row.batch, row.job).run();
  return json({ok: true});
}

/** /api/ready/phone/<open|again|form|said|live|net|app>, for whoever holds the link or is the phone that opened it. net: the iPhone app brings the phone's mobile data to its own form; app: may the page offer that app. */
export async function phone(request, env, sub, now, titleOf) {
  if (!phoneOn(env)) return json({ok: false, error: 'not found'}, 404);
  const url = new URL(request.url), origin = request.headers.get('origin'), reading = ['form', 'live', 'net', 'app'].includes(sub);
  if (!['open', 'again', 'form', 'said', 'live', 'net', 'app'].includes(sub) || (['net', 'app'].includes(sub) && !appOn(env))) return json({ok: false, error: 'not found'}, 404);
  if (request.method !== (reading ? 'GET' : 'POST')) return json({ok: false, error: `Use ${reading ? 'GET' : 'POST'}`}, 405);
  if (sub === 'app') return json({ok: true});
  if (sub !== 'form' && origin !== url.origin) return json({ok: false, error: 'origin'}, 403);   // our own page only: another site's page must not drive a form through the person's cookie
  const given = reading ? null : await request.json().catch(() => null);
  if (sub === 'open') return open(request, env, given, now, titleOf);
  if (sub === 'again') return again(env, given, now);
  const row = await byPhone(env, request);
  if (!row) return gone();
  if (sub === 'form') return json(await shown(env, row, now, titleOf));
  if (sub === 'said') return said(env, row, given, now);
  if (!await stillHeld(env, row, now)) return gone();
  const live = new URL(`/api/ready/${sub}`, url.origin); live.searchParams.set('job', row.job);   // the job is the cookie's own, never the address's
  return morning(new Request(live, request), env, row.install, sub, {id: row.batch});
}
