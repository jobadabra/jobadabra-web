// The four Telegram Bot API calls the switchboard makes, for any bot token (shared/telegram.js is the Brain bot's alone). Every answer is {ok, why, ...}: `why` never carries the token.
// `fetcher` is injectable for tests. A call gives up after `ms` (the Notifications page asks three channels at once).
async function call(fetcher, token, method, body, ms = 4000) {
  try {
    const response = await fetcher(`https://api.telegram.org/bot${token}/${method}`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(ms)});
    const answer = await response.json().catch(() => ({}));
    if (response.ok && answer.ok !== false) return {ok: true, result: answer.result};
    return {ok: false, why: `${response.status} ${String(answer.description || '').split(token).join('<token>')}`.trim()};
  } catch (error) {
    return {ok: false, unknown: method === 'sendMessage' && ['TimeoutError', 'AbortError'].includes(error.name), why: `network ${String(error.message).split(token).join('<token>')}`};
  }
}
/** `extra` = more Bot API fields, e.g. {parse_mode: 'HTML'}. -> {ok, result: {message_id}} or {ok: false, why, unknown}; a send timeout may have delivered. */
export const sendMessage = (fetcher, token, chat, text, extra = {}) => call(fetcher, token, 'sendMessage', {chat_id: chat, text, disable_web_page_preview: true, ...extra});
/** A photo (FormData: chat_id, photo, caption, reply_to_message_id) with the same answers; its call is longer: an upload. */
export const sendPhoto = (fetcher, token, form) => upload(fetcher, token, 'sendPhoto', form, 15000);
/** The same for an MP4 (videoForm). */
export const sendVideo = (fetcher, token, form) => upload(fetcher, token, 'sendVideo', form, 30000);
async function upload(fetcher, token, method, form, ms) {
  try {
    const response = await fetcher(`https://api.telegram.org/bot${token}/${method}`, {method: 'POST', body: form, signal: AbortSignal.timeout(ms)});
    const answer = await response.json().catch(() => ({}));
    return response.ok && answer.ok !== false ? {ok: true, result: answer.result} : {ok: false, why: `${response.status} ${String(answer.description || '').split(token).join('<token>')}`.trim()};
  } catch (error) { return {ok: false, why: `network ${String(error.message).split(token).join('<token>')}`}; }
}
/** The form of a JPEG with an HTML caption and buttons, for sendPhoto. */
export function photoForm(chat, bytes, caption, buttons) {
  const form = captioned(chat, caption, buttons);
  form.set('photo', new Blob([bytes], {type: 'image/jpeg'}), 'story.jpg');
  return form;
}
/** The same for an MP4; the size lets Telegram draw it upright before it is loaded. */
export function videoForm(chat, {bytes, width, height}, caption, buttons) {
  const form = captioned(chat, caption, buttons);
  form.set('video', new Blob([bytes], {type: 'video/mp4'}), 'story.mp4'); form.set('width', String(width)); form.set('height', String(height)); form.set('supports_streaming', 'true');
  return form;
}
function captioned(chat, caption, buttons) {
  const form = new FormData();
  form.set('chat_id', String(chat)); form.set('caption', caption); form.set('parse_mode', 'HTML');
  if (buttons) form.set('reply_markup', JSON.stringify({inline_keyboard: buttons}));
  return form;
}
/** Rewrites a photo's or a video's caption and buttons (none = the buttons go). */
export const editCaption = (fetcher, token, chat, id, caption, buttons = []) => call(fetcher, token, 'editMessageCaption', {chat_id: chat, message_id: id, caption, parse_mode: 'HTML', reply_markup: {inline_keyboard: buttons}});
/** The short note Telegram shows on a pressed button. */
export const answerTap = (fetcher, token, id, text) => call(fetcher, token, 'answerCallbackQuery', {callback_query_id: id, text});
/** The bot's @name, or why not. */
export async function botName(fetcher, token) {
  const answer = await call(fetcher, token, 'getMe');
  return answer.ok ? {ok: true, name: answer.result?.username ? `@${answer.result.username}` : String(answer.result?.first_name || 'bot')} : answer;
}
/** The chat's title (a person's name for a private chat), or why not. */
export async function chatTitle(fetcher, token, chat) {
  const answer = await call(fetcher, token, 'getChat', {chat_id: chat});
  const r = answer.result || {};
  return answer.ok ? {ok: true, title: String(r.title || [r.first_name, r.last_name].filter(Boolean).join(' ') || r.username || chat)} : answer;
}
/** The chat the bot last heard from (the owner sent it any message), or why not. A bot with a webhook cannot be asked: the owner types the chat id instead. */
export async function lastChat(fetcher, token) {
  const answer = await call(fetcher, token, 'getUpdates', {limit: 20, timeout: 0});
  if (!answer.ok) return /409/.test(answer.why) ? {ok: false, why: 'This bot has a webhook, so Telegram will not list its messages: type the chat id.'} : answer;
  const last = [...(answer.result || [])].reverse().map(update => (update.message || update.channel_post)?.chat).find(Boolean);
  return last ? {ok: true, chat: String(last.id)} : {ok: false, why: 'The bot has no message yet: send it any message in Telegram, then press Connect again.'};
}
