// The person's own Telegram bot (its key and their chat number), kept so our server can send the link to a form kept open there right after the e-mail, with their computer off (api/ready-phone.js).
// Owner, 24 Dec 2026 (relayed by coordinator 27): "Yes, use this text" to the question the app asks first. READY_PHONE_TELEGRAM is the switch, off by default.
// Invariants: kept only after that person's yes (the app sends nothing before it; a request that names no yes is refused), only while Always on is on, sealed with the account's own key made from the Worker secret HOSTED_KEK
//   (shared/hosted-storage.js), beside their hosted data; never in the database, a log, an error, an answer or an admin page; a private chat only, never a group; gone at once when it is turned off, when Always on goes off, when
//   Telegram is disconnected and on "Delete everything". Guard: test/unit/api/ready/phone-telegram.test.js.
import {hostedOn, installOf} from './hosted.js';
import {PHONE_TELEGRAM, drop, read, write} from './hosted-storage.js';
import {sendMessage} from './notify-telegram.js';
import {accountOf} from './pro.js';
import {movedWrite} from './store/only-copy.js';

export const WORDS_VERSION = 1;   // the version of the question the person said yes to (the app keeps the same number)
const TOKEN = /^\d{5,20}:[\w-]{30,100}$/, PRIVATE_CHAT = /^[1-9]\d{0,19}$/;   // a group's or a channel's number is negative: others there would get the link
export const telegramOn = env => env.READY_PHONE === 'on' && env.READY_PHONE_TELEGRAM === 'on';
const json = (data, status = 200) => Response.json(data, {status, headers: {'cache-control': 'no-store'}});

/** Always on is on for this account (paused counts: the person did not turn it off). */
const alwaysOn = async (env, account) => ['on', 'paused'].includes((await env.STATS.prepare('SELECT state FROM hosted_schedules WHERE account = ?').bind(account).first())?.state);

/** PUT /api/hosted/phone-telegram {token, chat, agreed} (install key): keep it. DELETE: forget it, also while the switch is off. -> {ok}; never answers with what is kept. */
export async function connection(request, env, now = new Date()) {
  if (!hostedOn(env) || !env.HOSTED_STATE) return json({ok: false, error: 'not found'}, 404);
  const install = await installOf(request, env), account = install && await accountOf(env, install);
  if (!account) return json({ok: false, error: 'unauthorized'}, 401);
  const moved = ['PUT', 'DELETE'].includes(request.method) && await movedWrite(request, env, account.id, now);
  if (moved) return moved;
  if (request.method === 'DELETE') { await drop(env, account.id, PHONE_TELEGRAM); return json({ok: true}); }
  if (request.method !== 'PUT') return json({ok: false, error: 'Use PUT or DELETE'}, 405);
  if (!telegramOn(env)) return json({ok: false, error: 'not found'}, 404);
  const given = await request.json().catch(() => null);
  if (given?.agreed !== WORDS_VERSION) return json({ok: false, error: 'consent'}, 403);
  if (!TOKEN.test(String(given.token || '')) || !PRIVATE_CHAT.test(String(given.chat || ''))) return json({ok: false, error: 'Not a private Telegram chat.'}, 400);
  if (!await alwaysOn(env, account.id)) return json({ok: false, error: 'always_on_off'}, 409);
  await write(env, account.id, PHONE_TELEGRAM, new TextEncoder().encode(JSON.stringify({token: String(given.token), chat: String(given.chat), agreed: WORDS_VERSION, at: now.toISOString()})));
  return json({ok: true});
}

/** One message to the person's own chat, with one button. Never throws and is never tried again: the e-mail has gone already. -> true when Telegram took it. */
export async function tellChat(env, account, {text, button}, fetcher = fetch) {
  try {
    if (!telegramOn(env) || !env.HOSTED_STATE || !await alwaysOn(env, account)) return false;
    const bytes = await read(env, account, PHONE_TELEGRAM);
    if (!bytes) return false;
    const {token, chat, agreed} = JSON.parse(new TextDecoder().decode(bytes));
    if (agreed !== WORDS_VERSION) return false;
    const sent = await sendMessage(fetcher, token, chat, text, {reply_markup: {inline_keyboard: [[button]]}});
    if (!sent.ok) console.error(`waiting form not told in Telegram: ${/^\d{3}\b/.exec(sent.why)?.[0] || 'network'}`);   // the number alone: Telegram's words could name the chat
    if (/^401\b/.test(sent.why || '')) await drop(env, account, PHONE_TELEGRAM);   // the person ended this bot's key: it opens nothing any more
    return sent.ok;
  } catch (error) { console.error(`waiting form not told in Telegram: ${error.name}`); return false; }
}
