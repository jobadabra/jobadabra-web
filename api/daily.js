// The one daily message (owner, 13 Dec 2026: "One a day, joined"): the app hands over the newest list of what waits for the person, and at 10:00 their time they get ONE e-mail with it, app open or closed.
// PUT /api/notify/daily {tz, cameAt, parts} replaces the install's list, DELETE takes it back (e-mail turned off). Parts: shared/daily-mail.js cleanPart. Key: the app's own (JPF1), never the one an Always on repo holds.
// What joins: the app's list, what our servers found or filled while it was closed, and the mail held for the digest (api/mail-held.js). An account with no list (an older app) keeps the 05:30 UTC digest and its own mails.
// Invariants: at most one a day, and none when nothing waits and nothing changed since the last; less often when the person stays away (gapDays); a part whose row the person turned off is left out; said is only what really went;
// something our servers held before the app's newest list is the app's to say, or it would be counted twice. Guard: test/unit/api/daily.test.js.
import {addrOf} from '../shared/mail.js';
import {mailText} from '../shared/mail-copy.js';
import {choiceRefusal} from '../shared/mail-choices.js';
import {changed, cleanPart, cleanParts, drawParts, dueNow, fresh, joinMatches, localOf, mergeParts, subjectLine, subjectOf, waits, zoneOf} from '../shared/daily-mail.js';
import {sourceLine} from '../shared/install-names.js';
import {recipientNotificationLanguage} from '../shared/notification-preference.js';
import {readAccount} from '../shared/pro.js';
import {movedWrite} from '../shared/store/only-copy.js';
import {installOfTrialKey} from '../shared/trial-key.js';
import {deliver, digestOf, dropRefused, muteLine, REFUSED} from './mail-held.js';

const KEEP_DAYS = 30, RETRY_MS = 30 * 60 * 1000, MAX_BYTES = 32 * 1024;
const SHORT = {ready: 'readyShort', matches: 'digestTitle'}, WEEK = 'week';   // our own parts' words in the subject, counted after several runs are added up
const json = (status, body) => Response.json(body, {status, headers: {'Cache-Control': 'no-store'}});

/** PUT and DELETE /api/notify/daily. -> {ok, sentAt} (`sentAt`: the last daily mail, '' = none) or {ok: false, reason}. */
export async function list(request, env, now = new Date()) {
  const key = request.headers.get('x-api-key') || '', install = (await installOfTrialKey(key, env))?.install;
  if (!install || !env.STATS) return json(401, {ok: false, reason: 'unauthorized'});
  if (!key.startsWith('JPF1.')) return json(403, {ok: false, reason: 'app_only'});
  if (!['PUT', 'DELETE'].includes(request.method)) return json(405, {ok: false});
  let account;
  try { account = await readAccount(env, install); } catch { return json(503, {ok: false, reason: 'not_read'}); }
  // A moved account's daily e-mail is not to be replaced, or emptied, by an old copy's list (shared/store/only-copy.js).
  const moved = account && await movedWrite(request, env, account.id, now);
  if (moved) return moved;
  if (request.method === 'DELETE') { await env.STATS.prepare('DELETE FROM daily_lists WHERE install = ?').bind(install).run(); return json(200, {ok: true}); }
  if (!account?.email) return json(200, {ok: false, reason: 'no_address'});
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return json(413, {ok: false, reason: 'too_large'});
  let body;
  try { body = JSON.parse(raw); } catch { return json(400, {ok: false, reason: 'bad_request'}); }
  if (!Array.isArray(body?.parts)) return json(400, {ok: false, reason: 'bad_request'});
  const came = Date.parse(body.cameAt), cameAt = new Date(Number.isFinite(came) ? Math.min(came, now.getTime()) : now.getTime()).toISOString();
  await env.STATS.prepare('INSERT INTO daily_lists (install, at, tz, came_at, parts) VALUES (?, ?, ?, ?, ?) ON CONFLICT (install) DO UPDATE SET at = excluded.at, tz = excluded.tz, came_at = excluded.came_at, parts = excluded.parts')
    .bind(install, now.toISOString(), zoneOf(body.tz), cameAt, JSON.stringify(cleanParts(body.parts))).run();
  const last = await env.STATS.prepare('SELECT sent_at FROM daily_mail WHERE account = ?').bind(account.id).first();
  return json(200, {ok: true, sentAt: last?.sent_at || ''});
}

const all = async (env, text, ...values) => (await env.STATS.prepare(text).bind(...values).all()).results || [];

/** The five-minute tick: every account whose 10:00 has come. -> {sent, kept, nothing}. One account's failure never stops the others. */
export async function tick(env, now = new Date()) {
  const done = {sent: 0, kept: 0, nothing: 0};
  if (!env.STATS || env.MAIL !== 'on') return done;
  if (now.getUTCHours() === 0 && now.getUTCMinutes() < 5) await env.STATS.prepare('DELETE FROM daily_lists WHERE at < ?').bind(new Date(now.getTime() - KEEP_DAYS * 86400000).toISOString()).run();
  const rows = await all(env, `SELECT d.account, l.install, l.at, l.tz, l.came_at, l.parts, (SELECT MAX(p.pressed_at) FROM mail_presses p WHERE p.install = l.install) AS pressed_at
    FROM daily_lists l JOIN pro_devices d ON d.install = l.install ORDER BY d.account, l.at DESC`);
  const accounts = new Map();
  for (const row of rows) accounts.set(row.account, [...(accounts.get(row.account) || []), row]);
  for (const [account, lists] of accounts) {
    try { const how = await one(env, account, lists, now); if (how) done[how]++; } catch (error) { console.error(`daily message: ${error.message}`); done.kept++; }
  }
  return done;
}

// One account. `lists`: its installs' lists, the newest first (its time zone is the person's). -> 'sent' | 'kept' | 'nothing' | '' (not due).
async function one(env, id, lists, now) {
  const {tz} = lists[0], today = localOf(now, tz).day;
  const state = await env.STATS.prepare('SELECT * FROM daily_mail WHERE account = ?').bind(id).first() || {day: '', tried_at: '', sent_at: '', keys: '[]'};
  if (state.day === today) return '';
  const account = await env.STATS.prepare('SELECT id, email, email_confirmed_at, digest_cadence FROM pro_accounts WHERE id = ?').bind(id).first();
  const cameAt = lists.flatMap(each => [each.came_at, each.pressed_at || '']).sort().at(-1);   // a press on Done in a mail is coming back too
  if (!account?.email || !dueNow({now, tz, cameAt, sentAt: state.sent_at, cadence: account.digest_cadence})) return '';
  // One statement claims the try, so two ticks at once send one mail; a mail the sender refused for now is tried again half an hour later.
  await env.STATS.prepare('INSERT OR IGNORE INTO daily_mail (account) VALUES (?)').bind(id).run();
  const claim = await env.STATS.prepare('UPDATE daily_mail SET tried_at = ? WHERE account = ? AND day != ? AND tried_at < ?').bind(now.toISOString(), id, today, new Date(now.getTime() - RETRY_MS).toISOString()).run();
  if (!(claim.meta?.changes ?? claim.changes)) return '';
  const close = (patch = {}) => env.STATS.prepare('UPDATE daily_mail SET day = ?, sent_at = ?, keys = ? WHERE account = ?').bind(today, patch.sentAt || state.sent_at, patch.keys || state.keys, id).run();

  const made = await gather(env, account, lists, JSON.parse(state.keys), now);
  if (!made) return 'kept';   // the person's choices could not be read: a failed read never sends more than they chose
  if (!made.news) { await close(); return 'nothing'; }
  const result = await deliver(env, account, made.mail, now, {install: lists.length === 1 ? lists[0].install : '', locale: made.locale});
  if (!result.ok && !REFUSED.includes(result.reason)) { if (result.reason === 'unconfirmed') await close(); return 'kept'; }
  await close(result.ok ? {sentAt: now.toISOString(), keys: JSON.stringify(made.keys)} : {});
  for (const row of made.held) await env.STATS.prepare('DELETE FROM mail_held WHERE id = ?').bind(row.id).run();
  return result.ok ? 'sent' : 'kept';
}

// Everything that waits for `account` as one mail: {news, mail, keys, held, locale}; null when a choice could not be read. `news`: it says something the last one did not.
async function gather(env, account, lists, said, now) {
  const addr = await addrOf(account.email), locale = await recipientNotificationLanguage(env, addr), refused = new Map();
  const wanted = async row => { if (row && !refused.has(row)) refused.set(row, await choiceRefusal(env, addr, row)); return refused.get(row) || ''; };
  const rows = await dropRefused(env, account, await all(env, 'SELECT * FROM mail_held WHERE account = ? ORDER BY id LIMIT 30', account.id), now);
  if (!rows) return null;
  const known = row => lists.some(each => row.at < each.at && (!row.install || each.install === row.install));
  // The week (WEEK) is the engine's alone, never in an app's list, so it is not the app's to say even when the list is newer.
  const ours = mergeParts(rows.filter(row => row.part).map(row => [row, cleanPart(JSON.parse(row.part))]).filter(([row, part]) => part && (part.id === WEEK || !known(row))).map(([, part]) => part)).map(part => (SHORT[part.id] ? {...part, short: mailText(locale, SHORT[part.id], {count: part.n})} : part)), waiting = rows.filter(row => !row.part);
  // Why (Gitar on #729): every key the lists hold is kept as said, also of a part this mail leaves out, or an application sent once would be told again two mails later. Of a part the person switched off only the keys already told are kept: what came meanwhile was never said.
  const blocks = [], listed = [];
  for (const each of lists) {
    const parts = [];
    for (const part of JSON.parse(each.parts)) { const no = await wanted(part.row); if (no === 'choice_held') return null; listed.push(...(no ? part.keys.filter(key => said.includes(key)) : part.keys)); if (!no) parts.push(part); }
    const left = fresh(parts, said);
    if (left.length) blocks.push({install: each.install, parts: left});
  }
  const still = blocks.some(block => waits(block.parts));   // read before our own parts join: the insight and the week are told once
  // Our own part joins the first list's (or stands alone): the forms first, the matches after what waits, "Done for you" last.
  const first = blocks[0] || {install: lists[0].install, parts: []};
  if (ours.length && !blocks.length) blocks.push(first);
  first.parts = joinMatches([...ours.filter(part => part.id === 'ready'), ...first.parts.filter(part => !part.quiet), ...ours.filter(part => part.id !== 'ready'), ...first.parts.filter(part => part.quiet)], locale);   // the app's matches and our servers' as one section
  const parts = blocks.flatMap(block => block.parts), html = [], text = [];
  for (const block of blocks) {
    const body = drawParts(block.parts, locale), whose = blocks.length > 1 ? await sourceLine(env, block.install, locale) : '';
    html.push(`${muteLine(whose)}${body.html}`);
    text.push([whose, body.text].filter(Boolean).join('\n'));
  }
  const digest = waiting.length ? digestOf(waiting, locale) : null;
  if (digest) { html.push(digest.html); text.push(digest.text); }
  // Why (owner, 16 Dec 2026, "these parts are too wordy"): each part has its one button and no item a button of its own, so the mail adds no main button; a held mail keeps its own.
  const what = subjectOf(parts) || digest?.subject || parts[0]?.title || '';
  return {news: !!waiting.length || still || changed(parts, said), keys: [...new Set([...listed, ...ours.flatMap(part => part.keys)])], held: rows, locale,
    mail: {subject: subjectLine(what, locale), title: what, html: html.join(digest && parts.length ? '<hr>' : ''), text: text.join('\n\n---\n\n'), buttons: (digest?.buttons || []).slice(0, 6)}};
}
