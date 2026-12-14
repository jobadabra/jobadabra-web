// The Instagram story of the day (owner, 15 Dec 2026: "let's start presenting the app, story by story, day by day"; "I should receive a telegram notification for review/approval and just post it clicking a telegram button"):
// from 10:00 in Zurich the 5-minute tick sends the next story of shared/story-episodes.js to the owner in Telegram with [Post to Instagram] [Skip]; the press (api/brain.js) publishes it. Nothing happens until the Worker secret INSTAGRAM_TOKEN is set.
// "Next" = the first episode never posted, so a skipped or unpressed one is offered again the next day and the order holds. When all are posted the owner is told once.
// Invariants: only the owner's press on a day's Post starts a publish; one offer a day (the day is the row's key) and no offer on a day a story already went out; an episode that is posted, or being posted, is never claimed again, from any day's message;
// Instagram's container id is stored before publishing (shared/story-post.js), so a cut-off or repeated step can never post a second story. Guard: test/unit/shared/story-series.test.js.
import {account, prepareStory} from './instagram.js';
import {SITE} from './mail-frame.js';
import {alertOf, effective} from './notify-registry.js';
import {notify, readSettings, tapBot} from './notify.js';
import {answerTap, editCaption} from './notify-telegram.js';
import {seriesCard, storiesRunOutCard} from './owner-cards.js';
import {headline, mediaPath, SERIES} from './story-episodes.js';
import {postStory} from './story-post.js';
import {dayPlus, zurichDay, zurichHour} from './zurich.js';

export const HOUR = 10;   // the hour of the daily offer, in Zurich
const LEASE = 4 * 60000, TRIES = 3, EVENT = 'story-of-the-day';
const buttons = (day, again = false) => [[{text: again ? '🔁 Try again' : '📸 Post to Instagram', callback_data: `ss:p:${day}`}, {text: '⏭ Skip', callback_data: `ss:s:${day}`}]];
const before = (now, ms) => new Date(now.getTime() - ms).toISOString();
const changed = async statement => Boolean((await statement.run()).meta?.changes);
const fileOf = episode => ({[episode.video ? 'video' : 'image']: `${SITE}${mediaPath(episode)}`});   // what Instagram fetches
const rowOf = (env, day) => env.STATS.prepare('SELECT * FROM story_series WHERE day = ?').bind(day).first();
export const episodeOf = (slug, series = SERIES) => series.find(episode => episode.slug === slug);
/** Every day's offer, oldest first. */
export const history = async env => (await env.STATS.prepare('SELECT * FROM story_series ORDER BY day').all()).results || [];

const postedOn = (rows, day) => rows.some(row => row.status === 'posted' && zurichDay(new Date(row.at)) === day);
/** The episodes still to go out, each with the day it is offered if every one before it is posted the day it comes: [{episode, day}]. */
export function comingUp(rows, now = new Date(), series = SERIES) {
  const today = zurichDay(now), done = new Set(rows.filter(row => row.status === 'posted').map(row => row.slug));
  const first = postedOn(rows, today) || rows.some(row => row.day === today && row.status === 'skipped') ? 1 : 0;
  return series.filter(episode => !done.has(episode.slug)).map((episode, at) => ({episode, day: dayPlus(today, first + at)}));
}

const cardOf = (row, series, facts) => {
  const episode = episodeOf(row.slug, series) || {slug: row.slug, tag: row.slug, head: '', number: 0, of: 0};
  return seriesCard({tag: episode.tag, words: headline(episode), number: episode.number, of: episode.of, ...facts});
};
// The owner's message shows where the story stands; a failed edit never changes what happened on Instagram.
async function show(env, row, series, fetcher, facts, keys = []) {
  const bot = tapBot(env);
  if (!bot || !row.message) return;
  const edited = await editCaption(fetcher, bot.token, bot.chat, row.message, cardOf(row, series, facts).text, keys);
  if (!edited.ok) console.error(`story of ${row.day}: the message was not updated (${edited.why})`);
}

// Today's story to the owner, once; a failed try is repeated by the next ticks, TRIES in all.
async function offer(env, now, {fetcher, series}) {
  if (!effective(alertOf(EVENT), (await readSettings(env)).get(EVENT)).on) return {};   // switched off in Admin: no day is used up, so switching it on goes on where it stopped
  const rows = await history(env), today = zurichDay(now);
  const next = comingUp(rows, now, series)[0]?.episode;
  if (!next) {
    const told = await notify(env, {event: 'stories-run-out', state: `after-${series.at(-1).slug}`, text: storiesRunOutCard({posted: series.length}).text, html: true}, {now, fetcher});   // same state = told once (and again after 30 days, when the log forgets)
    return told.body.sent ? {ranOut: true} : {};
  }
  if (zurichHour(now) < HOUR || postedOn(rows, today) || rows.some(row => row.status === 'posting')) return {};
  await env.STATS.prepare('INSERT INTO story_series (day, slug) VALUES (?, ?) ON CONFLICT(day) DO NOTHING').bind(today, next.slug).run();
  if (!await changed(env.STATS.prepare("UPDATE story_series SET tries = tries + 1, at = ? WHERE day = ? AND status = 'waiting' AND tries < ? AND at < ?").bind(now.toISOString(), today, TRIES, before(now, LEASE)))) return {};
  const row = await rowOf(env, today), episode = episodeOf(row.slug, series);
  try {
    const file = await env.ASSETS.fetch(new Request(`${SITE}${mediaPath(episode)}`));
    if (!file.ok) throw new Error(`${mediaPath(episode)} is not on the site (${file.status})`);
    const bytes = new Uint8Array(await file.arrayBuffer()), who = await account(fetcher, env.INSTAGRAM_TOKEN);
    // Why (15 Dec 2026, measured through the API): Instagram needs about 30 s to prepare a video, longer than a press may wait. Handed over now, it is ready when the owner presses; nobody sees it before that, and a refusal here is simply tried again at the press.
    if (who.ok && !row.container) {
      const made = await prepareStory(fetcher, env.INSTAGRAM_TOKEN, who.id, fileOf(episode));
      if (made.ok) await env.STATS.prepare('UPDATE story_series SET container = ? WHERE day = ?').bind(made.container, today).run();
    }
    const facts = who.ok ? {account: who.name} : {state: 'failed', why: who.why};
    const {status, body} = await notify(env, {event: EVENT, text: cardOf(row, series, facts).text, html: true, ...(episode.video ? {video: {bytes, width: 1080, height: 1920}} : {photo: {bytes}}), buttons: buttons(today, !who.ok)}, {now, fetcher});
    if (status !== 200) throw new Error(`Telegram did not take it (${body.why})`);
    if (!body.sent) { await env.STATS.prepare("DELETE FROM story_series WHERE day = ? AND status = 'waiting'").bind(today).run(); return {}; }   // switched off this very moment
    await env.STATS.prepare("UPDATE story_series SET status = 'offered', message = ?, reason = '' WHERE day = ? AND status = 'waiting'").bind(body.id ?? null, today).run();
    await retire(env, rows, today, {fetcher, series});   // only once today's message is with the owner
    return {day: today, offered: row.slug};
  } catch (error) {
    const why = String(error.message).slice(0, 200);
    await env.STATS.prepare('UPDATE story_series SET reason = ? WHERE day = ?').bind(why, today).run();
    return {day: today, failed: why};
  }
}
// The earlier messages that still have buttons lose them: the newest message is the one to press.
async function retire(env, rows, today, {fetcher, series}) {
  for (const row of rows.filter(old => old.day < today && ['waiting', 'offered', 'failed'].includes(old.status) && old.day >= dayPlus(today, -7))) {
    const missed = await changed(env.STATS.prepare("UPDATE story_series SET status = 'missed' WHERE day = ? AND status IN ('waiting', 'offered')").bind(row.day));
    if (missed || row.status === 'failed') await show(env, row, series, fetcher, {state: 'missed'});
  }
}

/** One publishing step of a day claimed as 'posting' (shared/story-post.js). Leaves it 'posting' when Instagram is still busy or silent: the next tick goes on from the stored container. */
async function publish(env, day, {fetcher, pause, now, series}) {
  const row = await rowOf(env, day), episode = episodeOf(row.slug, series);
  const out = await postStory({fetcher, token: env.INSTAGRAM_TOKEN, file: fileOf(episode), container: row.container, pause,
    keep: container => env.STATS.prepare('UPDATE story_series SET container = ? WHERE day = ?').bind(container, day).run()});
  if (out.waiting) {   // a video can take Instagram minutes: the lease is given back, so the very next tick looks again
    await env.STATS.prepare("UPDATE story_series SET at = '', reason = ? WHERE day = ? AND status = 'posting'").bind(out.waiting, day).run();
    return {day, waiting: out.waiting};
  }
  const {status, name, why = '', media = '', link = '', container} = out;
  await env.STATS.prepare('UPDATE story_series SET status = ?, reason = ?, media = ?, link = ?, container = ?, at = ? WHERE day = ?').bind(status, why, media, link, container, now.toISOString(), day).run();
  await show(env, row, series, fetcher, {state: status, account: name, why, url: link}, status === 'failed' ? buttons(day, true) : []);
  return {day, [status]: why || row.slug};
}

const SETTLED = {posted: 'Already posted.', posting: 'It is being posted now.', skipped: 'Skipped for that day. It is offered again the next day.', missed: 'A newer message has this story: press that one.', offered: 'This story is already posted, or a newer message has it.'};
/** A press on the message's button, already proven to be the owner's by api/brain.js. A second press, one on a settled day, or one on a story another day posted, posts nothing. */
export async function tap(env, {post, day, query, message}, {fetcher = fetch, ctx = null, now = new Date(), pause, series = SERIES} = {}) {
  const bot = tapBot(env);
  const claimed = await changed(env.STATS.prepare(`UPDATE story_series SET status = ?, message = ?, at = ?, reason = '' WHERE day = ? AND status IN ('waiting', 'offered', 'failed')
    AND NOT EXISTS (SELECT 1 FROM story_series AS o WHERE (o.day > story_series.day AND o.status <> 'waiting') OR (o.day <> story_series.day AND o.slug = story_series.slug AND o.status IN ('posting', 'posted')))`)
    .bind(post ? 'posting' : 'skipped', message, now.toISOString(), day));
  const row = await rowOf(env, day);
  if (!claimed) { await answerTap(fetcher, bot.token, query, SETTLED[row?.status] || (row ? SETTLED.missed : 'This story is gone.')); return null; }
  await answerTap(fetcher, bot.token, query, post ? 'Posting it…' : 'Skipped. It is offered again tomorrow.');
  await show(env, row, series, fetcher, {state: post ? 'posting' : 'skipped'});
  if (!post) return {day, skipped: row.slug};
  const work = publish(env, day, {fetcher, now, pause, series}).catch(error => { console.error(`story of ${day}: ${error.message}`); return {day, waiting: error.message}; });   // the tick goes on from the stored state
  if (ctx) { ctx.waitUntil(work); return null; }
  return work;
}

/** The 5-minute tick: first a post that was cut off, then today's offer. -> {day, offered | posted | failed | waiting}, {ranOut} or {} */
export async function tick(env, now = new Date(), {fetcher = fetch, pause, series = SERIES} = {}) {
  if (!env.STATS || !env.INSTAGRAM_TOKEN || !env.ASSETS) return {};
  const stuck = await env.STATS.prepare("SELECT day FROM story_series WHERE status = 'posting' AND at < ? ORDER BY day LIMIT 1").bind(before(now, LEASE)).first();
  if (stuck && await changed(env.STATS.prepare("UPDATE story_series SET at = ? WHERE day = ? AND status = 'posting' AND at < ?").bind(now.toISOString(), stuck.day, before(now, LEASE)))) return publish(env, stuck.day, {fetcher, now, pause, series});
  return offer(env, now, {fetcher, series});
}
