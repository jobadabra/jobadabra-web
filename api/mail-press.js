// Done and Dismiss in an e-mail (owner, 13 Dec 2026: "let's make sure we have these actions buttons in the email notifications as well"). The person's data is on their computer or in their Notion,
// so nothing here can write it: the press is kept until the app collects it (GET /api/mail/presses) and says it has written it (POST /api/mail/presses/applied {ids}).
// GET /act/<token>/<button> only asks (a mail scanner that opens every link changes nothing); its one button POSTs. One link per item, used once, 14 days.
// Guard: test/unit/api/mail-press.test.js.
import {cardPage} from '../shared/card-page.js';
import {parseKey} from '../shared/free-ai.js';
import {authorize} from '../shared/guard.js';
import {mailText} from '../shared/mail-copy.js';
import {LIGHT as C} from '../shared/mail-palette.js';
import {SITE, esc} from '../shared/mail-frame.js';

const KEEP_DAYS = 14;   // a weekly digest may be read a week late
const MAX_ITEMS = 12;
// The button pairs src/focus_cards.py PRESSES writes (public repo); anything else in a mail is dropped.
const PAIRS = ['done,drop', 'done,ask', 'req,skip', 'rev'];
const LABEL = {done: 'pressDone', req: 'pressDone', rev: 'pressDone', drop: 'pressDismiss', ask: 'pressDismiss', skip: 'pressDismiss'};
const MARK = /\[\[press:(\d{1,2})\]\]/g;
const json = (status, body) => Response.json(body, {status, headers: {'Cache-Control': 'no-store'}});
const later = now => new Date(now.getTime() + KEEP_DAYS * 86400000).toISOString();

/** The items of a mail that can be pressed, as the engine sent them: [{page, who, kinds}], null in the place of one that is not valid (its mark then draws nothing). */
export const pressItems = given => (Array.isArray(given) ? given : []).slice(0, MAX_ITEMS).map(item => {
  const kinds = Array.isArray(item?.kinds) ? item.kinds.join(',') : '', who = String(item?.who || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return /^[0-9a-f]{32}$/.test(item?.page || '') && PAIRS.includes(kinds) && who ? {page: item.page, who, kinds} : null;
});

// The link of one item. Why the same one until it is pressed: the digest prints a reminder held three times a day once, by comparing its words (api/mail-held.js digestOf); a new link each time would print it three times.
async function tokenOf(env, install, {page, who, kinds}, locale, now) {
  const open = await env.STATS.prepare('SELECT id, token FROM mail_presses WHERE install = ? AND page = ? AND kinds = ? AND pressed_at IS NULL AND expires_at > ?').bind(install, page, kinds, now.toISOString()).first();
  if (open) {
    await env.STATS.prepare('UPDATE mail_presses SET expires_at = ?, who = ?, locale = ? WHERE id = ?').bind(later(now), who, locale, open.id).run();
    return open.token;
  }
  const token = [...crypto.getRandomValues(new Uint8Array(20))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  await env.STATS.prepare('INSERT INTO mail_presses (token, install, page, kinds, who, locale, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(token, install, page, kinds, who, locale, later(now)).run();
  return token;
}

// jp-press: the frame's dark colours for it (shared/mail-frame.js); the card's own hairline is too faint around a button.
const chip = (url, label) => `<a href="${esc(url)}" class="jp-press" style="display:inline-block;margin:8px 8px 0 0;padding:6px 14px;border:1px solid ${C.line};border-radius:8px;color:${C.ink};font-size:13px;font-weight:600;text-decoration:none">${esc(label)}</a>`;

/** The mail with its buttons: each `[[press:n]]` becomes the links of item n; a mark without a valid item disappears. A failed write costs the buttons, never the mail. */
export async function withPresses(env, install, {html, text}, given, locale, now = new Date()) {
  const items = pressItems(given), drawn = [];
  if (items.some(Boolean)) await env.STATS.prepare('DELETE FROM mail_presses WHERE expires_at < ?').bind(now.toISOString()).run().catch(() => {});
  for (const item of items) {
    const token = item && await tokenOf(env, install, item, locale, now).catch(error => { console.error(`mail press: ${error.message}`); return null; });
    drawn.push(token ? item.kinds.split(',').map(kind => ({url: `${SITE}/act/${token}/${kind}`, label: mailText(locale, LABEL[kind])})) : []);
  }
  const put = (body, draw) => body.replace(MARK, (_, n) => draw(drawn[Number(n)] || []));
  return {html: put(html, links => links.map(link => chip(link.url, link.label)).join('')),
    text: put(text, links => links.map(link => `${link.label}: ${link.url}`).join('\n'))};
}

/** /act/<token>/<button>: the page behind a mail's button. */
export async function act(request, env, now = new Date()) {
  const [, token, what] = new URL(request.url).pathname.match(/^\/act\/([0-9a-f]{40})\/([a-z]{3,4})$/) || [];
  const row = token && env.STATS ? await env.STATS.prepare('SELECT * FROM mail_presses WHERE token = ?').bind(token).first() : null;
  const lang = row?.locale || 'en', say = (key, values) => mailText(lang, key, values);
  const card = (title, body, {tone = '', status = 200, button = ''} = {}) => cardPage({title, tone, status, lang, body: `<p>${esc(body)}</p>${button && `<form method="post"><button>${esc(button)}</button></form>`}`});
  if (!['GET', 'HEAD', 'POST'].includes(request.method)) return new Response(null, {status: 405});
  if (!row || !row.kinds.split(',').includes(what) || (!row.pressed_at && row.expires_at <= now.toISOString())) return card(say('pressOldTitle'), say('pressOldBody'), {tone: 'bad', status: 410});
  if (row.pressed_at) return card(say('pressUsedTitle'), say('pressUsedBody'));
  if (request.method === 'POST') {
    // `pressed_at IS NULL` is the one-use rule: of two presses at once, one saves. It then waits 14 days for the app.
    const saved = await env.STATS.prepare('UPDATE mail_presses SET what = ?, pressed_at = ?, expires_at = ? WHERE id = ? AND pressed_at IS NULL').bind(what === 'ask' ? 'drop' : what, now.toISOString(), later(now), row.id).run();
    const changes = saved?.meta?.changes ?? saved?.changes;
    return changes ? card(say('pressSavedTitle'), say('pressSavedBody'), {tone: 'ok'}) : card(say('pressUsedTitle'), say('pressUsedBody'));
  }
  const dismiss = LABEL[what] === 'pressDismiss', title = {ask: 'pressOfferTitle'}[what] || (dismiss ? 'pressDismissTitle' : 'pressDoneTitle');
  return card(say(title, {who: row.who}), say(`press_${what}`), {button: say(what === 'ask' ? 'pressOfferButton' : LABEL[what])});
}

/** The app's side: the presses it has not written yet, and "these are written" (only its own install's). */
export async function presses(request, env, now = new Date()) {
  if (!env.STATS) return json(503, {ok: false, error: 'not configured'});
  const applied = new URL(request.url).pathname.endsWith('/applied');
  if (request.method !== (applied ? 'POST' : 'GET')) return new Response(null, {status: 405});
  const given = parseKey(request.headers.get('x-api-key')), access = given && await authorize(env, given.install, given.token, 'ai');
  if (!access?.ok) return json(401, {ok: false, error: 'unauthorized'});
  if (!applied) {
    const rows = (await env.STATS.prepare('SELECT id, what, page, pressed_at FROM mail_presses WHERE install = ? AND pressed_at IS NOT NULL AND applied_at IS NULL ORDER BY id LIMIT 50').bind(given.install).all()).results || [];
    return json(200, {ok: true, presses: rows.map(row => ({id: row.id, what: row.what, page: row.page, at: row.pressed_at}))});
  }
  const body = await request.json().catch(() => ({})), ids = (Array.isArray(body.ids) ? body.ids : []).filter(Number.isInteger).slice(0, 50);
  for (const id of ids) await env.STATS.prepare("UPDATE mail_presses SET applied_at = ?, page = '', who = '' WHERE id = ? AND install = ? AND pressed_at IS NOT NULL").bind(now.toISOString(), id, given.install).run();
  return json(200, {ok: true});
}
