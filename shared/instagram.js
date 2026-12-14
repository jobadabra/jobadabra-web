// The five Instagram API calls a story needs (Instagram API with Unified login: no Facebook Page; since 2026 Meta gives new apps no Instagram login), for any token. Docs: developers.facebook.com/documentation/instagram-platform/content-publishing.
// Every answer is {ok: true, ...} or {ok: false, why}; `why` is Instagram's own reason and never carries the token. `fetcher` is injectable: no test reaches Instagram. Guard: test/unit/shared/instagram.test.js.
const API = 'https://graph.facebook.com/v27.0';

async function call(fetcher, token, url, {method = 'GET', body} = {}) {
  const clean = text => String(text || '').split(token).join('<token>').split(encodeURIComponent(token)).join('<token>').slice(0, 200);
  try {
    const response = await fetcher(url, {method, headers: {Authorization: `Bearer ${token}`, ...(body && {'Content-Type': 'application/json'})}, ...(body && {body: JSON.stringify(body)}), signal: AbortSignal.timeout(15000)});
    const answer = await response.json().catch(() => ({}));
    if (response.ok && !answer.error) return {ok: true, answer};
    const reason = answer.error?.error_user_msg || answer.error?.message || answer.error_message || 'no reason given';
    return {ok: false, why: clean(`${response.status} ${reason}`)};
  } catch (error) { return {ok: false, why: clean(`no answer from Instagram (${error.message})`)}; }
}

/** The one Instagram account the token was given. -> {ok, id, name} */
export async function account(fetcher, token) {
  const asked = await call(fetcher, token, `${API}/me/assigned_instagram_accounts?fields=id,username`);
  if (!asked.ok) return asked;
  const all = asked.answer.data || [];
  // Two accounts: guessing could post on the wrong one.
  if (all.length !== 1 || !all[0].id) return {ok: false, why: all.length > 1 ? 'the access covers more than one Instagram account' : 'the access covers no Instagram account'};
  return {ok: true, id: String(all[0].id), name: String(all[0].username || '')};
}
/** Hands Instagram a story's public address, {image} or {video} (an MP4); nothing is visible yet. -> {ok, container} */
export async function prepareStory(fetcher, token, id, {image, video}) {
  const asked = await call(fetcher, token, `${API}/${id}/media`, {method: 'POST', body: {media_type: 'STORIES', ...(video ? {video_url: video} : {image_url: image})}});
  if (!asked.ok) return asked;
  return asked.answer.id ? {ok: true, container: String(asked.answer.id)} : {ok: false, why: 'Instagram gave no container id'};
}
/** Where a prepared story stands. -> {ok, status, detail}: IN_PROGRESS | FINISHED (ready to publish) | PUBLISHED | ERROR (`detail` = Instagram's words) | EXPIRED */
export async function storyStatus(fetcher, token, container) {
  const asked = await call(fetcher, token, `${API}/${container}?fields=status_code,status`);
  return asked.ok ? {ok: true, status: String(asked.answer.status_code || ''), detail: String(asked.answer.status || '').slice(0, 120)} : asked;
}
/** Publishes a prepared story: from here people see it. -> {ok, media} */
export async function publishStory(fetcher, token, id, container) {
  const asked = await call(fetcher, token, `${API}/${id}/media_publish`, {method: 'POST', body: {creation_id: container}});
  if (!asked.ok) return asked;
  return asked.answer.id ? {ok: true, media: String(asked.answer.id)} : {ok: false, why: 'Instagram gave no story id'};
}
/** Where people see a published story: its own address, or the account's stories when Instagram names none. */
export async function storyLink(fetcher, token, media, name) {
  const asked = media ? await call(fetcher, token, `${API}/${media}?fields=permalink`) : {ok: false};
  return asked.ok && /^https:\/\/www\.instagram\.com\/[\w./?=&%-]{1,200}$/.test(asked.answer.permalink || '') ? asked.answer.permalink : `https://www.instagram.com/stories/${encodeURIComponent(name)}/`;
}
