// The Instagram story of a stable release (owner, 14 Dec 2026: "One press to post"): the 5-minute tick draws the release's picture from the "What's new" mail's own data and sends it to the owner in Telegram with
// [Post to Instagram] [Skip]; the press (api/brain.js) publishes it. Nothing happens until the Worker secret INSTAGRAM_TOKEN is set. Spec docs/superpowers/specs/2026-12-14-instagram-story-design.md.
// Invariants: only the owner's press on this version's Post starts a publish; a version is claimed for posting by one step at a time (a crash right after sending can show the owner the same offer twice; only one press counts); Instagram's container id is stored before publishing and a container
// is published at most once by Instagram, and Try again goes on with the same container, so a cut-off or repeated step can never post a second story. Guard: test/unit/shared/release-story.test.js.
import {account} from './instagram.js';
import {SITE} from './mail-frame.js';
import {notify, tapBot} from './notify.js';
import {answerTap, editCaption} from './notify-telegram.js';
import {storyCard} from './owner-cards.js';
import {HEIGHT, storyHtml, WIDTH} from './story-image.js';
import {postStory} from './story-post.js';
import {dayPlus, zurichDay, zurichHour} from './zurich.js';

export const PATH = '/release-story/';
const FRESH = 34 * 3600000, MORNING = 9, LEASE = 4 * 60000, TRIES = 3, MAX_BYTES = 8 * 1024 * 1024;   // FRESH: a story is news for a day, so turning this on never offers an old release; 34 h, so a release kept for the next MORNING is still found then; 8 MB is Instagram's limit
const buttons = (version, again = false) => [[{text: again ? '🔁 Try again' : '📸 Post to Instagram', callback_data: `rs:p:${version}`}, {text: '⏭ Skip', callback_data: `rs:s:${version}`}]];
const before = (now, ms) => new Date(now.getTime() - ms).toISOString();
const rowOf = (env, version) => env.STATS.prepare('SELECT version, status, image, container, message, at FROM release_story WHERE version = ?').bind(version).first();
const changed = async statement => Boolean((await statement.run()).meta?.changes);

/** The story as a JPEG of 1080x1920, drawn by Cloudflare's browser. Throws with the reason when it is not a picture Instagram takes. */
export async function draw(env, data) {
  const html = storyHtml(data);
  if (!html) throw new Error('the release has no change to show');
  const response = await env.BROWSER.quickAction('screenshot', {html, viewport: {width: WIDTH, height: HEIGHT}, screenshotOptions: {type: 'jpeg', quality: 92}, gotoOptions: {waitUntil: 'networkidle0', timeout: 30000}});
  if (!response.ok) throw new Error(`the picture could not be drawn (${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.length > MAX_BYTES) throw new Error('the picture is not a JPEG under 8 MB');
  return bytes;
}

/** GET /release-story/<version>-<random>.jpg: the picture, public because Instagram fetches it. */
export async function picture(request, env, pathname) {
  const name = pathname.slice(PATH.length), missing = () => new Response('Not found', {status: 404, headers: {'Cache-Control': 'no-store'}});
  if (!['GET', 'HEAD'].includes(request.method) || !/^\d+\.\d+\.\d+-[0-9a-f]{16}\.jpg$/.test(name)) return missing();
  const row = await env.STATS.prepare('SELECT picture FROM release_story WHERE image = ?').bind(name).first();
  if (!row?.picture) return missing();
  return new Response(request.method === 'HEAD' ? null : new Uint8Array(row.picture), {headers: {'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex'}});
}

// Draws the newest release's story and sends it with its buttons, once; a failed try is repeated by the next ticks, TRIES in all.
async function offer(env, now, fetcher) {
  const mail = await env.STATS.prepare('SELECT version, data FROM release_mail WHERE created_at >= ? ORDER BY created_at DESC LIMIT 1').bind(before(now, FRESH)).first();
  if (!mail) return {};
  const {version} = mail;
  // Why (owner, 15 Dec 2026: at most one release story a day beside the story of the day): two releases' stories landed within 9 hours. A second one waits for the next morning; by then a newer release may have taken its place.
  const out = await env.STATS.prepare("SELECT MAX(at) AS at FROM release_story WHERE status IN ('posting', 'posted') AND version <> ?").bind(version).first();
  const today = zurichDay(now), posted = out?.at ? zurichDay(new Date(out.at)) : '';
  if (posted && (posted === today || (posted === dayPlus(today, -1) && zurichHour(now) < MORNING))) return {};
  await env.STATS.prepare('INSERT INTO release_story (version) VALUES (?) ON CONFLICT(version) DO NOTHING').bind(version).run();
  if (!await changed(env.STATS.prepare("UPDATE release_story SET tries = tries + 1, at = ? WHERE version = ? AND status = 'waiting' AND tries < ? AND at < ?").bind(now.toISOString(), version, TRIES, before(now, LEASE)))) return {};
  try {
    const bytes = await draw(env, JSON.parse(mail.data));
    const image = `${version}-${[...crypto.getRandomValues(new Uint8Array(8))].map(byte => byte.toString(16).padStart(2, '0')).join('')}.jpg`;
    await env.STATS.prepare('UPDATE release_story SET image = ?, picture = ? WHERE version = ?').bind(image, bytes, version).run();
    const who = await account(fetcher, env.INSTAGRAM_TOKEN);
    const card = who.ok ? storyCard({version, account: who.name}) : storyCard({version, state: 'failed', why: who.why});
    const {status, body} = await notify(env, {event: 'release-story', text: card.text, html: true, photo: {bytes}, buttons: buttons(version, !who.ok)}, {now, fetcher});
    if (status !== 200) throw new Error(`Telegram did not take it (${body.why})`);
    // Switched off in Admin: the version is settled, nobody is asked later.
    await env.STATS.prepare("UPDATE release_story SET status = ?, message = ?, reason = '' WHERE version = ? AND status = 'waiting'").bind(body.sent ? 'offered' : 'skipped', body.id ?? null, version).run();
    if (body.sent) await env.STATS.prepare("UPDATE release_story SET status = 'skipped' WHERE version <> ? AND status NOT IN ('posting', 'posted')").bind(version).run();   // an older story nobody pressed is replaced, but only once this one is with the owner (Gitar on web #730). Its picture stays (about 200 KB): Admin → Instagram stories shows it
    return {version, offered: body.sent};
  } catch (error) {
    await env.STATS.prepare('UPDATE release_story SET reason = ? WHERE version = ?').bind(String(error.message).slice(0, 200), version).run();
    return {version, failed: String(error.message).slice(0, 200)};
  }
}

// The owner's message shows where the story stands; a failed edit never changes what happened on Instagram.
async function show(env, row, state, fetcher, {account: name, why} = {}) {
  const bot = tapBot(env);
  if (!bot || !row.message) return;
  const edited = await editCaption(fetcher, bot.token, bot.chat, row.message, storyCard({version: row.version, account: name, state, why}).text, state === 'failed' ? buttons(row.version, true) : []);
  if (!edited.ok) console.error(`release story ${row.version}: the message was not updated (${edited.why})`);
}

/** One publishing step of a version claimed as 'posting' (shared/story-post.js). Leaves it 'posting' when Instagram is still busy or silent: the next tick goes on from the stored container. */
async function publish(env, version, {fetcher, pause, now}) {
  const row = await rowOf(env, version);
  const out = await postStory({fetcher, token: env.INSTAGRAM_TOKEN, file: {image: `${SITE}${PATH}${row.image}`}, container: row.container, pause,
    keep: container => env.STATS.prepare('UPDATE release_story SET container = ? WHERE version = ?').bind(container, version).run()});
  if (out.waiting) return {version, ...out};
  const {status, name, why = '', media = '', link = '', container} = out;
  await env.STATS.prepare('UPDATE release_story SET status = ?, reason = ?, media = ?, link = ?, container = ?, at = ? WHERE version = ?').bind(status, why, media, link, container, now.toISOString(), version).run();
  await show(env, row, status, fetcher, {account: name, why});
  return {version, [status]: why || true};
}

/** A press on the message's button, already proven to be the owner's by api/brain.js. A second press, or one on a settled version, posts nothing. */
export async function tap(env, {post, version, query, message}, {fetcher = fetch, ctx = null, now = new Date(), pause} = {}) {
  const bot = tapBot(env), at = now.toISOString();
  const claimed = await changed(env.STATS.prepare("UPDATE release_story SET status = ?, message = ?, at = ?, reason = '' WHERE version = ? AND status IN ('waiting', 'offered', 'failed')").bind(post ? 'posting' : 'skipped', message, at, version));
  const row = await rowOf(env, version);
  if (!claimed) { await answerTap(fetcher, bot.token, query, {posted: 'Already posted.', posting: 'It is being posted now.', skipped: 'It was skipped, or a newer release has its own story.'}[row?.status] || 'This story is gone.'); return null; }
  await answerTap(fetcher, bot.token, query, post ? 'Posting it…' : 'Skipped. Nothing was posted.');
  await show(env, row, post ? 'posting' : 'skipped', fetcher);
  if (!post) return {version, skipped: true};
  const work = publish(env, version, {fetcher, now, pause}).catch(error => { console.error(`release story ${version}: ${error.message}`); return {version, waiting: error.message}; });   // the tick goes on from the stored state
  if (ctx) { ctx.waitUntil(work); return null; }
  return work;
}

/** The 5-minute tick: first a post that was cut off, then a new release to offer. -> {version, offered | posted | failed | waiting} or {} */
export async function tick(env, now = new Date(), {fetcher = fetch, pause} = {}) {
  if (!env.STATS || !env.INSTAGRAM_TOKEN || !env.BROWSER) return {};
  const stuck = await env.STATS.prepare("SELECT version FROM release_story WHERE status = 'posting' AND at < ? LIMIT 1").bind(before(now, LEASE)).first();
  if (stuck && await changed(env.STATS.prepare("UPDATE release_story SET at = ? WHERE version = ? AND status = 'posting' AND at < ?").bind(now.toISOString(), stuck.version, before(now, LEASE)))) return publish(env, stuck.version, {fetcher, now, pause});
  return offer(env, now, fetcher);
}
