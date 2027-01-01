// The address a person gives Jobadabra (onboarding, Settings → Notifications) and the mail the app or a run sends to it. The install proves itself with its AI key
// (x-api-key: JPF1.<install>.<token>); POST /api/notify/email also takes the trial key an Always-on repo holds (JPT1.<handle>.<mac>, no install id: shared/trial-key.js). PUT/GET /api/account/email makes or reads the trial account; POST /api/notify/email mails a Telegram-style message to it;
// POST /api/account/email/resend sends the confirm link again; /confirm confirms the address. An address another account already holds is refused here (joining it takes a code sent to that address: POST /api/account/email/join, api/pro-signin.js). Guard: test/unit/api/account-email.test.js.
import {remember} from '../shared/address-history.js';
import {authorize, digestOf, equal, tokenFor} from '../shared/guard.js';
import {installOfTrialKey} from '../shared/trial-key.js';
import {NOTIFICATION_LANGUAGES} from '../shared/notification-language.js';
import {cacheNotificationLanguage} from '../shared/notification-preference.js';
import {addrOf, confirmLink, heldRefusal, send, validAddress, clean} from '../shared/mail.js';
import {APP_ROWS} from '../shared/mail-registry.js';
import {newsAnswer, newsFacts, recordNews} from '../shared/mail-lists.js';
import {fromTelegram} from './mail-html.js';
import {joinsDaily} from '../shared/daily-mail.js';
import {CADENCES, deliver, hold, testAlert} from './mail-held.js';
import {withPresses} from './mail-press.js';
import {page, switchOff} from './mail-unsub.js';
import {accountOf, newAccount, link, readAccount} from '../shared/pro.js';
import {escTags} from '../shared/html.js';
import {cleanPart} from '../shared/daily-mail.js';
import {alertOwner} from '../shared/notify-send.js';
import {keepNames} from '../shared/install-names.js';
import {emailCard} from '../shared/owner-cards.js';

const parseKey = key => { const [tag, install, token] = String(key || '').split('.'); return tag === 'JPF1' && install && token ? {install, token} : null; };
const json = (status, body) => Response.json(body, {status});

async function who(request, env) {
  const given = parseKey(request.headers.get('x-api-key'));
  const access = given && await authorize(env, given.install, given.token, 'ai');
  return access?.ok ? given.install : null;
}

// Why (3 Nov 2026, owner: "Send me a telegram message everytime a new user puts his email, adds his email in the application"): the owner's Brain chat hears of each address an install gives, first time ("New user e-mail")
// or changed ("User e-mail changed"); a re-save of the same address is not fresh, so it never pings. It runs after the account is written and never throws, so Telegram can never fail the save
// (a bad answer or no BRAIN_* secrets = one log line without the token, or nothing). The address goes to the owner's own chat, as api/feedback.js does with a reporter's optional e-mail; no other personal data.
async function tellOwner(env, fetcher, {email, install, changed}) {
  try {
    const total = (await env.STATS.prepare("SELECT COUNT(*) AS n FROM pro_accounts WHERE email IS NOT NULL AND email != ''").first().catch(() => null))?.n;
    // Why (5 Nov 2026, owner: an alert never carries a name or e-mail address): the address is on /admin/growth/email; the ping says that one came and links there.
    const text = emailCard({changed, install, total}).text;   // Why (10 Nov 2026, owner: every message reads like the Central scout one): one card (shared/owner-cards.js)
    const legacy = env.BRAIN_BOT_TOKEN && env.BRAIN_CHAT_ID ? {token: env.BRAIN_BOT_TOKEN, chat: env.BRAIN_CHAT_ID} : null;
    const sent = await alertOwner(env, 'email-added', {text, html: true, legacy, fetcher});
    if (!sent.sent && sent.via !== 'switchboard') console.log('account e-mail ping failed', String(sent.why).slice(0, 200));
  } catch (error) {
    console.log('account e-mail ping failed', String(error.message).split(env.BRAIN_BOT_TOKEN || '\u0000').join('<token>'));
  }
}

export async function address(request, env, now = new Date(), fetcher = fetch, ctx = null) {
  const install = await who(request, env);
  if (!install || !env.STATS) return json(401, {ok: false, error: 'unauthorized'});
  // Why (1 Jan 2027): the app reads "no address" as a computer with no account, so a database that did not answer says "later" instead.
  let account;
  try { account = await readAccount(env, install); } catch { return json(503, {ok: false, code: 'later'}); }
  if (request.method === 'GET') {
    // Why (5 Nov 2026, the owner's box showed ticked with no tick stored): each box shows what the site holds (shared/mail-lists.js), never "no stop on file". `marketing` is for apps already out there.
    const facts = account?.email_hash ? await newsFacts(env, account.email_hash, account.email) : null;
    const answer = list => !!facts && newsAnswer(list, facts);
    return json(200, {ok: true, email: account?.email || null, confirmed: !!account?.email_confirmed_at, releases: answer('releases'), tips: answer('tips'), jobdigest: answer('jobdigest'), newsAnswered: !!facts?.answered, marketing: answer('tips'), serviceOff: !!account?.service_mail_off_at, cadence: account?.digest_cadence || 'daily', plan: account?.plan || null,
      sending: env.MAIL === 'on' && !!env.EMAIL,
      unconfirmedStopped: !!(account?.email_hash && await env.STATS.prepare("SELECT 1 AS y FROM mail_off WHERE addr = ? AND list = 'service' AND reason = 'unconfirmed'").bind(account.email_hash).first())});   // 14 days unconfirmed (api/mail-held.js)   // the kill switch (shared/mail.js): the app says so instead of promising a mail
  }
  if (request.method !== 'PUT') return json(405, {ok: false});
  const body = await request.json().catch(() => ({})), email = clean(body.email);
  if (body.language !== undefined && !NOTIFICATION_LANGUAGES.includes(body.language)) return json(400, {ok: false, error: 'unsupported_language'});
  if (!validAddress(email)) return json(400, {ok: false, error: 'Enter an email address like you@example.com.'});
  const hash = await digestOf(email);
  if (account && account.plan === 'pro' && account.email_hash !== hash) return json(409, {ok: false, error: 'pro'});   // a Pro account's address changes only through its own sign-in
  const holder = await env.STATS.prepare('SELECT id FROM pro_accounts WHERE email_hash = ?').bind(hash).first();
  let fresh = false, changed = false;   // a new or changed address: welcomed with the confirm button and told to the owner
  if (account && account.email_hash !== hash) {
    if (holder) return json(409, {ok: false, error: 'taken'});
    await remember(env, account.id, now);
    // a changed address is a new, unconfirmed one: same account, so its devices, trial start and Always on data stay with it
    await env.STATS.prepare('UPDATE pro_accounts SET email_hash = ?, email = ?, email_confirmed_at = NULL, service_mail_off_at = NULL WHERE id = ?').bind(hash, email, account.id).run();
    changed = !!account.email_hash;
    fresh = true;
  } else if (!account) {
    const id = holder ? null : await newAccount(env, email, now);
    if (!id) return json(409, {ok: false, error: 'taken'});
    const linked = await link(env, id, install, now);
    if (!linked.ok) return json(409, {ok: false, error: linked.error});
    account = {id};
    fresh = true;
  }
  // Why (7 Nov 2026, review of #482): a missing additive cache migration must not interrupt the already-saved address, consent choices or first welcome.
  if (body.language !== undefined) await cacheNotificationLanguage(env, account.id, body.language).catch(() => console.warn('notification language cache not refreshed'));
  if (fresh) {
    const ping = tellOwner(env, fetcher, {email, install, changed});   // the Worker passes ctx: the answer does not wait for Telegram; tests wait
    if (ctx?.waitUntil) ctx.waitUntil(ping); else await ping;
    await welcome(env, email, now, body.language);
  }
  await keepNames(env, install, body, now);
  await recordNews(env, account.id, body, now);
  if (CADENCES.includes(body.cadence)) await env.STATS.prepare('UPDATE pro_accounts SET digest_cadence = ? WHERE id = ?').bind(body.cadence, account.id).run();   // how often the digest comes: daily or weekly
  return json(200, {ok: true});
}

/** Refresh the authenticated install account's derived notification language, and the names its mails carry (shared/install-names.js), without changing address, consent or sending mail. */
export async function language(request, env) {
  const install = await who(request, env);
  if (!install || !env.STATS) return json(401, {ok: false, error: 'unauthorized'});
  if (request.method !== 'PUT') return json(405, {ok: false});
  const body = await request.json().catch(() => ({}));
  if (!NOTIFICATION_LANGUAGES.includes(body.language)) return json(400, {ok: false, error: 'unsupported_language'});
  const account = await accountOf(env, install);
  if (!account) return json(409, {ok: false, error: 'no_account'});
  await keepNames(env, install, body);
  try { await cacheNotificationLanguage(env, account.id, body.language); }
  catch { return json(503, {ok: false, error: 'language_not_saved'}); }
  return json(200, {ok: true, language: body.language});
}

// The welcome mail with the confirm button, once per address ever (an address switched back and forth is not mailed again). It never fails the save: send() refuses
// quietly (mail off, the daily limit) and the confirm link still rides on the first real mail (api/mail-held.js deliver).
async function welcome(env, email, now, locale) {
  if (!env.STATS) return;
  const before = await env.STATS.prepare("SELECT 1 AS y FROM mail_log WHERE addr = ? AND template = 'welcome' AND status = 'sent'").bind(await addrOf(email)).first();
  if (!before) await send(env, 'welcome', email, {confirmUrl: await confirmLink(env, email)}, {now, locale});
}

// POST /api/account/email/resend: the confirm link again, to the address this account holds and has not confirmed (the welcome mail goes once per address ever, so a lost mail had no way back).
// At most 1 an hour and 3 a day per address -> {ok:false, error:'wait'}; 'confirmed' / 'stopped' (the person stopped our mail) / 'no_address' / 'off' (mail switched off) / 'not_sent' say why nothing went. Guard: test/unit/api/account-email.test.js.
export const RESEND_PER_HOUR = 1, RESEND_PER_DAY = 3;
export async function resend(request, env, now = new Date()) {
  const install = await who(request, env);
  if (!install || !env.STATS) return json(401, {ok: false, error: 'unauthorized'});
  if (request.method !== 'POST') return json(405, {ok: false});
  const body = await request.json().catch(() => ({}));
  // Why (7 Nov 2026, approved notification-language contract): resend can use the current desktop choice without waiting for or writing the derived account cache.
  if (body.language !== undefined && !NOTIFICATION_LANGUAGES.includes(body.language)) return json(400, {ok: false, error: 'unsupported_language'});
  const account = await accountOf(env, install);
  if (!account?.email) return json(200, {ok: false, error: 'no_address'});
  if (account.email_confirmed_at) return json(200, {ok: false, error: 'confirmed'});
  const addr = await addrOf(account.email);
  // Why (#333, Gitar, 2 Nov 2026): a Resend lifts only the 14-day "unconfirmed" stop. An address that said stop itself (the unsubscribe link or Email settings: service_mail_off_at, or a service row
  // with another reason) must never get a "confirm" mail again: anyone can type someone else's address, and an essential mail carries no stop link.
  const stopped = await env.STATS.prepare("SELECT 1 AS y FROM mail_off WHERE addr = ? AND list = 'service' AND reason != 'unconfirmed'").bind(addr).first();
  if (account.service_mail_off_at || stopped) return json(200, {ok: false, error: 'stopped'});
  const since = ms => new Date(now.getTime() - ms).toISOString();
  const made = async ms => (await env.STATS.prepare("SELECT COUNT(*) AS n FROM mail_log WHERE addr = ? AND template = 'confirm-resend' AND status = 'sent' AND at >= ?").bind(addr, since(ms)).first()).n;
  if (await made(3600 * 1000) >= RESEND_PER_HOUR || await made(24 * 3600 * 1000) >= RESEND_PER_DAY) return json(200, {ok: false, error: 'wait'});
  const sent = await send(env, 'confirm-resend', account.email, {confirmUrl: await confirmLink(env, account.email)}, {now, locale: body.language});
  if (sent.ok) return json(200, {ok: true});
  return json(200, {ok: false, error: sent.reason === 'off' ? 'off' : sent.reason === 'rate' ? 'wait' : 'not_sent'});
}

// POST /api/notify/email {subject, html, presses?: [{page, who, kinds}] (api/mail-press.js), buttons?: [{text, url}], kind?: 'activity' | 'test', mail?: 'app-matches' | ... (shared/mail-registry.js APP_ROWS)}: `mail` says which of the app's
// own mails this is, so the owner's stop on it and the person's choice for it are obeyed (spec #447 PR 3); an older app names none, or one this site does not know, and keeps today's path. 'activity' is held for the digest; 'test' (the GitHub way's Test) sends the
// alert test mail instead of the body, once a day, outside the per-address cap (api/mail-held.js testAlert: a stolen repo key gets one mail a day); anything else goes at once; `html` is the Telegram HTML the engine built (tgcard.py); only a safe subset reaches the mail (mail-html.js).
export async function notify(request, env, now = new Date()) {
  const install = (await installOfTrialKey(request.headers.get('x-api-key'), env))?.install;   // also the JPT1 key an Always-on repo holds: it reaches only this route and the trial status
  if (!install || !env.STATS) return json(401, {ok: false, error: 'unauthorized'});
  if (request.method !== 'POST') return json(405, {ok: false});
  const account = await accountOf(env, install);
  if (!account?.email) return json(200, {ok: false, reason: 'no_address'});
  const body = await request.json().catch(() => ({}));
  const locale = NOTIFICATION_LANGUAGES.includes(body.language) ? body.language : undefined;
  if (body.kind === 'test') { const sent = await testAlert(env, account, now, {install, locale}); return json(200, sent.ok ? {ok: true, earlier: !!sent.earlier} : {ok: false, reason: sent.reason}); }
  const read = fromTelegram(body.html);
  if (!read.text) return json(400, {ok: false, reason: 'empty'});
  const {html, text} = await withPresses(env, install, read, body.presses, locale || 'en', now);   // the Done / Dismiss links where the engine marked them (api/mail-press.js)
  const buttons = (Array.isArray(body.buttons) ? body.buttons : []).slice(0, 6).filter(b => b && /^https:\/\//.test(b.url) && b.text).map(b => ({text: String(b.text).slice(0, 80), url: String(b.url).slice(0, 500)}));
  const item = {subject: String(body.subject || '').slice(0, 150), html, text, buttons};
  const row = APP_ROWS.includes(body.mail) ? body.mail : '';
  // The weekly report may come with its short form, a `week` part of the daily message (owner, 15 Dec 2026): drawn as figures and bullets there; the long html stays for the old digest.
  const week = body.kind === 'activity' && body.part?.id === 'week' ? cleanPart(body.part) : null;
  const toHold = async () => { const refused = await heldRefusal(env, account.email, row, now); return refused ? {ok: false, reason: refused} : hold(env, account, {...item, row, install, ...(week && {part: week})}, now); };
  if (body.kind === 'activity') return json(200, await toHold());   // not new matches, not urgent: waits for the daily or weekly digest (api/mail-held.js)
  // Why (owner, 14 Dec 2026, "Yes, new matches join"): a search's matches are a line of the one daily message; the engine on a person's own GitHub still asks to send them at once.
  if (row === 'app-matches' && await joinsDaily(env, account.id)) return json(200, await toHold());
  const result = await deliver(env, account, item, now, {row, install, locale});
  if (result.reason === 'unconfirmed') return json(200, await toHold());   // today's one mail to an unconfirmed address went: this one waits for the digest, never dropped
  return json(200, result.ok ? {ok: true} : {ok: false, reason: result.reason});
}

// GET /confirm?a&t asks (a mail scanner opening the link confirms nothing); POST confirms.
export async function confirm(request, env, now = new Date()) {
  const url = new URL(request.url), addr = url.searchParams.get('a') || '', token = url.searchParams.get('t') || '';
  if (!/^[0-9a-f]{16}$/.test(addr) || !equal(token, await tokenFor(addr, env, 'confirm'))) return page('This link does not work', '<p>It may be cut off. Open the link from the mail again.</p>', 400);
  if (request.method === 'POST') {
    await env.STATS.prepare('UPDATE pro_accounts SET email_confirmed_at = ? WHERE email_hash = ? AND email_confirmed_at IS NULL').bind(now.toISOString(), addr).run();
    await env.STATS.prepare("DELETE FROM mail_off WHERE addr = ? AND list = 'service' AND reason = 'unconfirmed'").bind(addr).run();   // the 14-day stop ends
    return page('Email confirmed ✓', '<p>Thank you. Your Jobadabra mails will reach you. You can close this tab.</p>');
  }
  if (request.method !== 'GET') return page('Not allowed', '', 405);
  return page('Confirm your email?', '<p>One press, and your Jobadabra mails reach you.</p><form method="post"><button>Yes, this is my email</button></form>');
}
