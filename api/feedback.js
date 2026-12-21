// POST /api/feedback: feedback from the Jobadabra app ("Send feedback…"), kept in D1 (migrations 0003 + 0124) and sent at once to the owner's Telegram (the Brain bot).
// It may carry the app window's screenshot (≤ 2 MB) and the redacted logs (≤ 200 KB): both go to the private R2 bucket FEEDBACK_FILES for 90 days and are read only on /admin.
// At most 10 a day per install. The owner's list is admin/feedback.js; shared/feedback.js reads what is kept. Guarded by test/unit/shared/feedback/feedback.test.js and feedback-files.test.js.
// Why (2 Nov 2026, owner: "I should get a telegram message when a new feedback is received"): the send's answer is READ and written on the row (`notified`): before, only a network error
// was caught, so a refusal by Telegram (bad chat id, 4xx) vanished and nobody could tell whether the owner had been told.
import {escTags} from '../shared/html.js';
import {TEXT_FILES} from '../shared/feedback.js';
import {cleanAbout, pickedWords} from '../shared/feedback-about.js';
import {suggestImpact} from '../shared/feedback-impact.js';
import {alertOwner} from '../shared/notify-send.js';
import {feedbackCard, fitWords, shortAddress} from '../shared/owner-cards.js';
import {sendPhoto} from '../shared/notify-telegram.js';
import {accountOf} from '../shared/pro.js';
import {installHit} from '../shared/install-caps.js';

const PER_INSTALL_PER_DAY = 10;
// Why (2 Nov 2026, owner: "the app version, the OS platform, the installation id"): the platform field carries the OS version and architecture too ("win32 10.0.19045 x64"), so 40 characters, not 20.
// Why (2 Nov 2026, Gitar on #334): the endpoint is open and the install id is the client's own, so a caller changing it per request could fill R2 and the owner's chat with photos.
// The words are always kept; files (and so the photo) stop for the day past this many feedbacks that carried one.
export const FILES_PER_DAY = 100;
// Why (4 Nov 2026, a tester: "The feedback box silently cuts text at about 2,000 characters… My last report lost its ending"): a report is kept up to MAX_TEXT characters
// (the app says so with a counter); Telegram takes 4096 per message, so the owner's message carries the first TELEGRAM_TEXT and a link to the whole text on /admin.
// Why (10 Nov 2026, code review of web#509): TELEGRAM_TEXT counts ESCAPED characters and equals the card renderer's own row limit (1500, desktop/e2e/lib/telegram-html.mjs), so what the card shows and what "Full text" says is cut are one measure.
export const MAX_TEXT = 8000, TELEGRAM_TEXT = 1500;
export const MAX_SHOT_BYTES = 2 * 1024 * 1024, MAX_LOGS_BYTES = TEXT_FILES.logs.max;
const SHOT = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/;
const clip = (value, max) => String(value ?? '').replace(/\s+$/g, '').slice(0, max);
const hex = () => [...crypto.getRandomValues(new Uint8Array(8))].map(byte => byte.toString(16).padStart(2, '0')).join('');

// The screenshot as bytes, or null when it is not a PNG/JPEG data URL or is over the cap (checked on the base64 length first, so a huge body is never decoded).
export function decodeShot(value) {
  const match = SHOT.exec(String(value ?? ''));
  if (!match || match[2].length * 3 / 4 > MAX_SHOT_BYTES + 3) return null;
  const bytes = Uint8Array.from(atob(match[2]), char => char.charCodeAt(0));
  return bytes.length <= MAX_SHOT_BYTES ? {bytes, type: match[1] === 'jpeg' ? 'jpg' : 'png'} : null;
}

// Messages to the owner: the words first (with the logs link), then the screenshot as a photo under it. -> 'sent' | 'off' | 'failed: <why>'
async function tell(env, fetcher, row, shot, mailTold) {
  const legacy = env.BRAIN_BOT_TOKEN && env.BRAIN_CHAT_ID ? {token: env.BRAIN_BOT_TOKEN, chat: env.BRAIN_CHAT_ID} : null;
  // Why (10 Nov 2026, owner: every message reads like the Central scout one): one card (shared/owner-cards.js feedbackCard): headline with version and platform, the person's words as a folded quote,
  // the screen and attachments as facts, one link. Why (14 Dec 2026, owner: "if the email is known, let's add the email next the installation id"; replaces his 5 Nov rule for this card only): the address they left,
  // else the install's own, but only from an app whose dialog said we see it (mailTold): an older one promised "Clear it to stay anonymous".
  const {text: shown, cut} = fitWords(row.text, TELEGRAM_TEXT);   // TELEGRAM_TEXT counts escaped characters: what Telegram counts
  const attachments = [cut && 'Full text', row.shot && 'Screenshot', row.logs && 'Logs', row.page && 'Screen data', row.profile && 'Profile', row.contact && 'Reply address'].filter(Boolean);
  const address = shortAddress(row.contact) || (mailTold && !row.contact ? shortAddress((await accountOf(env, row.install))?.email) : '');
  const message = feedbackCard({version: row.version, platform: row.platform, screen: row.screen, install: row.install, address, ref: row.ref, attachments, text: shown}).text;
  // The switchboard (the owner's switch, channel) first; the Brain bot as before when it cannot deliver (shared/notify-send.js).
  const first = await alertOwner(env, 'feedback-received', {text: message, html: true, address, legacy, fetcher});
  if (first.via === 'none' && !first.sent) return first.why === 'no-bot' || first.why === 'channel-not-connected' ? 'off' : `failed: ${first.why}`.slice(0, 200);
  if (!first.sent) return first.via === 'switchboard' ? 'held' : `failed: ${first.why}`.slice(0, 200);
  if (!shot || !first.bot) return 'sent';
  const form = new FormData();
  form.set('chat_id', String(first.bot.chat));
  form.set('photo', new Blob([shot.bytes], {type: shot.type === 'jpg' ? 'image/jpeg' : 'image/png'}), `screen.${shot.type}`);
  form.set('caption', `📸 ${row.screen || 'the app window'}`);
  if (first.id) form.set('reply_to_message_id', String(first.id));
  const photo = await sendPhoto(fetcher, first.bot.token, form);
  return photo.ok ? 'sent' : `failed: photo ${photo.why}`.slice(0, 200);
}

export async function feedback(request, env, fetcher = fetch, now = new Date(), ctx = null) {
  if (request.method !== 'POST') return new Response(null, {status: 405});
  if (!env.STATS) return Response.json({ok: false, error: 'not configured'}, {status: 503});
  const body = await request.json().catch(() => ({}));
  // Why (21 Dec 2026, owner: "very easy ways (buttons, popups)"): a reason picked at a place is enough; without both, words stay required.
  const place = cleanAbout(body), text = clip(body.text, MAX_TEXT).trim() || pickedWords(place);
  const install = clip(body.install, 64);
  if (!text || !/^[\w-]{8,64}$/.test(install)) return Response.json({ok: false, error: 'give a message'}, {status: 400});
  // Why (owner, 3 Nov 2026: "this should be mandatory for every feedback sent"): every row says which build and which system it came from, so a bug can be reproduced and an answer can be matched
  // to the build that fixes it. Text only (a number or an object is not a version); the e-mail stays optional. Every app build sends both, so this refuses only a caller that is not the app.
  const version = typeof body.version === 'string' ? clip(body.version, 30).trim() : '', platform = typeof body.platform === 'string' ? clip(body.platform, 40).trim() : '';
  if (!version || !platform) return Response.json({ok: false, error: 'give the app version and platform: update the app and try again'}, {status: 400});
  const day = now.toISOString().slice(0, 10);
  const {n} = await env.STATS.prepare('SELECT COUNT(*) AS n FROM feedback WHERE day = ? AND install = ?').bind(day, install).first() || {n: 0};
  const full = n >= PER_INSTALL_PER_DAY;
  await installHit(env, 'feedback-day', install, n + 1, PER_INSTALL_PER_DAY, {now, reached: full});   // 🟠 at 80%, 🔴 when refused: the hourly card (shared/install-caps.js; owner 13 Nov 2026, "Grouped hourly (Recommended)")
  if (full) return Response.json({ok: false, error: 'limit reached for today'}, {status: 429});
  const ref = hex(), skipped = [], kept = {};   // kept: text kind -> the text to store
  let shot = null;
  const carried = [...(body.screenshot ? ['screenshot'] : []), ...Object.keys(TEXT_FILES).filter(kind => body[kind])];
  const withFiles = carried.length ? (await env.STATS.prepare("SELECT COUNT(*) AS n FROM feedback WHERE day = ? AND (shot != '' OR logs = 1 OR page = 1 OR profile = 1)").bind(day).first())?.n || 0 : 0;
  if (withFiles >= FILES_PER_DAY || (carried.length && !env.FEEDBACK_FILES)) { skipped.push(...carried); carried.length = 0; }
  if (carried.includes('screenshot')) { shot = decodeShot(body.screenshot); if (!shot) skipped.push('screenshot'); }
  for (const kind of carried) {
    if (kind === 'screenshot') continue;
    if (typeof body[kind] === 'string' && new TextEncoder().encode(body[kind]).length <= TEXT_FILES[kind].max) kept[kind] = body[kind]; else skipped.push(kind);
  }
  try {
    if (shot) await env.FEEDBACK_FILES.put(`feedback/${ref}/screen.${shot.type}`, shot.bytes, {httpMetadata: {contentType: shot.type === 'jpg' ? 'image/jpeg' : 'image/png'}});
    for (const [kind, text] of Object.entries(kept)) await env.FEEDBACK_FILES.put(`feedback/${ref}/${TEXT_FILES[kind].name}`, text, {httpMetadata: {contentType: TEXT_FILES[kind].type}});
  } catch (error) {
    console.log('feedback files not kept', error.message);
    skipped.push(...(shot ? ['screenshot'] : []), ...Object.keys(kept));
    shot = null; for (const kind of Object.keys(kept)) delete kept[kind];
  }
  const row = {at: now.toISOString(), day, install, version, platform,
    text, contact: clip(body.contact, 200).trim(), ref, screen: clip(body.screen, 60).trim(), shot: shot?.type || '', logs: kept.logs ? 1 : 0, page: kept.page ? 1 : 0, profile: kept.profile ? 1 : 0, ...place};
  await env.STATS.prepare('INSERT INTO feedback (at, day, install, version, platform, text, contact, ref, screen, shot, logs, page, profile, about, attempt, chips) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(row.at, row.day, row.install, row.version, row.platform, row.text, row.contact, row.ref, row.screen, row.shot, row.logs, row.page, row.profile, row.about, row.attempt, row.chips).run();
  const notified = await tell(env, fetcher, row, shot, body.mailTold === true);
  await env.STATS.prepare('UPDATE feedback SET notified = ? WHERE ref = ?').bind(notified, ref).run().catch(error => console.log('feedback notified not saved', error.message));
  if (notified.startsWith('failed')) console.log('feedback notify failed', notified);
  // The AI's suggested impact (shared/feedback-impact.js) runs after the answer is ready when a context is given (the Worker), else before it returns (tests); it never fails the request.
  const suggest = suggestImpact(env, ref, now);
  if (ctx?.waitUntil) ctx.waitUntil(suggest); else await suggest;
  return Response.json({ok: true, ...(skipped.length ? {skipped: [...new Set(skipped)]} : {})});
}
