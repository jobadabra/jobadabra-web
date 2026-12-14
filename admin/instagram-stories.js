// /admin/growth/instagram-stories: what goes on Instagram next and what already went (owner, 15 Dec 2026: "where can we have this saved/stored? I want to see a history/preview of what's going to happen").
// Coming up = the episodes of shared/story-episodes.js never posted, on the day each is offered when every one before it is posted on its day. History = every day's offer (story_series) and every release's story (release_story).
// Reads only; posting stays in Telegram. The two switches are the ones of Operations → Notifications. Guard: test/unit/admin/instagram-stories.test.js.
import {viewer, remember} from '../shared/auth.js';
import {esc} from '../shared/html.js';
import {alertOf, effective} from '../shared/notify-registry.js';
import {readSettings} from '../shared/notify.js';
import {PATH as RELEASE_PICTURES} from '../shared/release-story.js';
import {headline, mediaPath, posterPath, SERIES} from '../shared/story-episodes.js';
import {comingUp, episodeOf, history, HOUR} from '../shared/story-series.js';
import {dayPlus, zurichDay} from '../shared/zurich.js';
import {NOTIFY_PATH, NOTIFY_STYLE, toggle} from './notify-cells.js';

export const PAGE = '/admin/growth/instagram-stories';
const SWITCHES = ['story-of-the-day', 'release-story'];
const CSS = `.is-sw{display:flex;flex-wrap:wrap;gap:10px 28px;align-items:center}.is-sw span{display:flex;gap:10px;align-items:center}.is-week{font-size:13px;color:#8d949c;font-weight:700;margin:18px 0 10px}
.is-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:18px 16px}.is-item{min-width:0}.is-item .is-pic{width:100%;aspect-ratio:9/16;border-radius:12px;background:#0b0d10;display:block;object-fit:cover}
.is-day{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;margin:10px 0 4px;font-size:13px;color:#8d949c}.is-day b{color:#f4efe3}.is-item h3{font-size:15px;line-height:1.3;margin:0 0 4px}.is-item p{margin:0;font-size:13px;color:#8d949c}
.is-row{display:grid;grid-template-columns:72px minmax(0,1fr) auto;gap:4px 14px;align-items:center;border-top:1px solid #262c33;padding:12px 0}.is-row:first-of-type{border-top:0}.is-row .is-pic{width:72px;aspect-ratio:9/16;border-radius:8px;background:#0b0d10;object-fit:cover;display:block}
.is-row .is-none{display:grid;place-items:center;font-size:11px;color:#8d949c;text-align:center;padding:4px;box-sizing:border-box}.is-row h3{font-size:15px;margin:0 0 2px}.is-row p{margin:0;font-size:13px;color:#8d949c;overflow-wrap:anywhere}
.is-chip{display:inline-block;padding:2px 10px;border-radius:999px;font-size:12px;font-weight:700;white-space:nowrap;background:#1b2027;color:#b4bac1}.is-chip.ok{background:#12301f;color:#5fd08f}.is-chip.warn{background:#33270f;color:#f0b45a}.is-chip.bad{background:#3a1717;color:#f07a7a}
@media (max-width:700px){.is-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.is-row{grid-template-columns:56px minmax(0,1fr)}.is-row .is-pic{width:56px}.is-row>:first-child{grid-row:1/3}.is-row .is-end{grid-column:2}}`;

const dayWords = day => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', {timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short'});
const mondayOf = day => dayPlus(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
const STATE = {posted: ['ok', 'Posted'], skipped: ['', 'Skipped'], missed: ['', 'Not pressed'], failed: ['bad', 'Failed'], offered: ['warn', 'Waiting for your press'], posting: ['warn', 'Being posted'], waiting: ['bad', 'Not sent to you']};

/** Everything the page draws: {rows: the series' days, releases, settings}. */
export async function load(env) {
  const [rows, releases, settings] = await Promise.all([history(env), env.STATS.prepare("SELECT version, status, image, picture IS NOT NULL AS kept, link, reason, at FROM release_story WHERE at <> '' ORDER BY at DESC LIMIT 100").all(), readSettings(env)]);
  return {rows, releases: releases.results || [], settings};
}

const media = episode => (episode.video ? `<video class="is-pic" src="${esc(mediaPath(episode))}" poster="${esc(posterPath(episode))}" controls loop playsinline preload="none" aria-label="${esc(headline(episode))}"></video>`
  : `<img class="is-pic" src="${esc(mediaPath(episode))}" alt="${esc(headline(episode))}" loading="lazy">`);

function upcoming(data, now, on, series) {
  const list = comingUp(data.rows, now, series), today = zurichDay(now), week = mondayOf(today), current = data.rows.find(row => row.day === today);
  if (!list.length) return '<p class="muted">No stories left. The next weekly batch fills this again.</p>';
  const name = monday => (monday === week ? 'This week' : monday === dayPlus(week, 7) ? 'Next week' : `Week of ${dayWords(monday)}`);
  return [...new Set(list.map(item => mondayOf(item.day)))].map(monday => `<h3 class="is-week">${esc(name(monday))}</h3><div class="is-grid">${list.filter(item => mondayOf(item.day) === monday).map(({episode, day}) => {
    const state = day === today && current?.slug === episode.slug ? STATE[current.status] : null;
    return `<article class="is-item">${media(episode)}<div class="is-day"><b>${esc(day === today ? 'Today' : day === dayPlus(today, 1) ? 'Tomorrow' : dayWords(day))}</b><span>${on ? `${episode.number} of ${episode.of}` : 'switched off'}</span>${state ? `<span class="is-chip ${state[0]}">${esc(state[1])}</span>` : ''}</div>
<h3>${esc(headline(episode))}</h3><p>${esc(episode.sub)}</p></article>`; }).join('')}</div>`).join('');
}

const shot = (href, src) => `<a href="${esc(href)}" target="_blank" rel="noopener"><img class="is-pic" src="${esc(src)}" alt="Open the story" loading="lazy"></a>`;
function past(data, series) {
  const days = data.rows.map(row => {
    const episode = episodeOf(row.slug, series), never = ['missed', 'waiting'].includes(row.status) && !row.message;   // it never reached the owner, so "not pressed" would be wrong
    return {day: row.status === 'posted' ? zurichDay(new Date(row.at)) : row.day, sort: row.at || row.day, title: episode ? `${episode.tag}: ${headline(episode)}` : row.slug, kind: 'Story of the day', status: never ? 'waiting' : row.status, reason: row.reason, link: row.link,
      pic: episode ? shot(mediaPath(episode), posterPath(episode)) : ''};
  });
  const releases = data.releases.map(row => ({day: zurichDay(new Date(row.at)), sort: row.at, title: `What's new in ${row.version}`, kind: 'Release story', status: row.status, reason: row.reason, link: row.link,
    pic: row.kept && row.image ? shot(RELEASE_PICTURES + row.image, RELEASE_PICTURES + row.image) : ''}));
  const all = [...days, ...releases].sort((a, b) => (a.sort < b.sort ? 1 : -1));
  if (!all.length) return '<p class="muted">Nothing offered yet.</p>';
  return all.map(row => {
    const [tone, word] = STATE[row.status] || ['', row.status];
    return `<div class="is-row">${row.pic || '<div class="is-pic is-none">picture not kept</div>'}<div><h3>${esc(row.title)}</h3><p>${esc(dayWords(row.day))} · ${row.kind}${row.reason && row.status !== 'posted' ? ` · ${esc(row.reason)}` : ''}</p></div>
<div class="is-end"><span class="is-chip ${tone}">${esc(word)}</span>${row.link ? ` <a href="${esc(row.link)}" target="_blank" rel="noopener">See the post ↗</a>` : ''}</div></div>`;
  }).join('');
}

/** The page. `canEdit` = the super admin, who gets the switches. */
export function page(data, {canEdit = false, now = new Date(), series = SERIES} = {}) {
  const alerts = SWITCHES.map(id => { const alert = alertOf(id); return {alert, mine: effective(alert, data.settings.get(id))}; });
  const label = alert => alert.label.replace(/^\S+\s/, '').replace(/, with Post and Skip$/, '');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Instagram stories · Admin</title><link rel="icon" href="/favicon-32.png"><style>${NOTIFY_STYLE}${CSS}</style></head>
<body><main><header><h1>📸 Instagram stories</h1><span class="muted">offered in Telegram from ${HOUR}:00 · only your press posts one</span></header>
<section class="card is-sw">${alerts.map(({alert, mine}) => `<span>${toggle(alert, mine, PAGE, canEdit)}${esc(label(alert))}</span>`).join('')}<a href="${NOTIFY_PATH}">All notifications</a></section>
<section class="card" id="coming-up"><h2>Coming up</h2>${upcoming(data, now, alerts[0].mine.on, series)}<p class="muted" style="font-size:12.5px;margin:16px 0 0">A date holds when every story before it is posted on its day. A skipped story moves all of them by one day.</p></section>
<section class="card" id="history"><h2>History</h2>${past(data, series)}<p class="muted" style="font-size:12.5px;margin:10px 0 0">Instagram shows a story for 24 hours, so an older link may open nothing.</p></section></main></body></html>`;
}

/** Growth → Overview's tile: how far the series is. */
export async function storyTiles(env, now) {
  if (!env.STATS) return [{label: 'Stories posted', value: '–', sub: 'no database', status: 'none'}];
  const left = comingUp(await history(env), now).length;
  return [{label: 'Stories posted', value: String(SERIES.length - left), sub: left ? `${left} still to come` : 'none left: run the weekly batch', status: left ? 'none' : 'warn'}];
}

/** GET the page (any admin). */
export async function view(request, env, {now = new Date()} = {}) {
  const who = await viewer(request, env);
  if (!who) return new Response('Not found', {status: 404});
  const url = new URL(request.url);
  if (url.searchParams.has('key')) return remember(url, env, request);
  if (!env.STATS) return new Response('No database', {status: 503});
  return new Response(page(await load(env), {canEdit: who.role === 'superadmin', now}), {headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex'}});
}
