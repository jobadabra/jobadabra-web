// Feature adoption on Telegram (owner, 15 Dec 2026: "send me telegram notification about this signals. About feature adoptions. If it's progressing, if it's going bad"): the Monday digest of the
// key switches, week against week, from the page's own numbers (shared/feature-adoption.js), and an alert when one goes bad, at most once a day. Ticks every 5 minutes with the other owner messages.
// Invariants: numbers only (shares, counts, setting names), never an install id; below WATCH.minInstalls a week is "too few installs to judge", never a trend; one digest per Monday, and PostHog
// down until 12:00 is told in one line; one alert a day at most, and the same drop is not told again for WATCH.quietDays. Guard: test/unit/shared/adoption-watch.test.js.
import {askPosthog} from './app-usage.js';
import {zurich} from './app-usage-weekly.js';
import {FIELDS, OFF, ROWS_MAX, adoption, adoptionAnswers, isOn} from './feature-adoption.js';
import {notUsers, released, without} from './not-users.js';
import {alertOwner} from './notify-send.js';
import {adoptionDropCard, adoptionUnreadCard, adoptionWeekCard} from './owner-cards.js';

/** Everything the owner may want to change later, in one place: the key switches (field -> short name), and when a week is judged, a rise is news, a drop or a wave of switch-offs is an alert. */
export const WATCH = {
  keys: {always_on: 'Always on', apply_mode: 'Full automation', easy_apply: 'Easy Apply', linkedin_messages: 'LinkedIn messages', gmail: 'Gmail', notify_telegram: 'Telegram', search_every_h: 'Scheduled searches'},
  minInstalls: 10,   // installs that reported in each of the two weeks; fewer and no trend is drawn
  risePoints: 10,    // a key switch up this many points: the digest's top line (no ping of its own)
  dropPoints: 10,    // a key switch down this many points, last 7 days against the 7 before: an alert
  offTimes: 2,       // installs switching one setting off, against the 7 days before: an alert at this multiple ...
  offMin: 3,         // ... and at least this many installs (so 0 -> 1 is not "doubled")
  quietDays: 7,      // the same drop is not told again for this many days
};
const DAY = 86_400_000, STATE = {weekly: 'adoption:weekly', watch: 'adoption:watch'}, FROM = 9, UNTIL = 12;
const pct = box => box.all ? 100 * box.on / box.all : 0;
const NAMES = Object.keys(FIELDS).filter(name => /^[a-z][a-z0-9_]{0,29}$/.test(name));

/** The digest's numbers: the last two finished weeks of the page's 12-week trend. -> {installs, before, judged, rows: [{name, label, share, points|null}], best, worst, rises}. Pure. */
export function weekOf(data, now = new Date()) {
  const rows = Object.entries(WATCH.keys).map(([name, label]) => {
    const done = (data.fields[name]?.trend || []).filter(point => Date.parse(point.week) + 7 * DAY <= now.getTime()).slice(-2);
    const [before, last] = done.length === 2 && Date.parse(done[1].week) - Date.parse(done[0].week) === 7 * DAY ? done : [null, done.at(-1) || null];
    return {name, label, last, before};
  });
  const installs = Math.max(0, ...rows.map(row => row.last?.all || 0)), before = Math.max(0, ...rows.map(row => row.before?.all || 0));
  const judged = installs >= WATCH.minInstalls && before >= WATCH.minInstalls;
  const out = rows.map(({name, label, last, before: was}) => ({name, label, share: Math.round(pct(last || {all: 0})), points: judged && was ? Math.round(pct(last) - pct(was)) : null}));
  const moved = out.filter(row => row.points !== null).sort((a, b) => b.points - a.points);
  return {installs, before, judged, rows: out, best: moved[0]?.points > 0 ? moved[0] : null, worst: moved.at(-1)?.points < 0 ? moved.at(-1) : null, rises: moved.filter(row => row.points >= WATCH.risePoints)};
}

/** Each install's last snapshot of the last 7 days and of the 7 before, for the key switches: [field, value, recent, n]. */
export const SHARE_QUERY = released(`SELECT f.1 AS field, f.2 AS value, recent, count() AS n FROM (SELECT distinct_id, timestamp > now() - INTERVAL 7 DAY AS recent, ${Object.keys(WATCH.keys).map(name => `argMax(toString(properties.${name}), timestamp) AS ${name}`).join(', ')} FROM events WHERE event = 'settings_snapshot' AND timestamp > now() - INTERVAL 14 DAY GROUP BY distinct_id, recent) ARRAY JOIN [${Object.keys(WATCH.keys).map(name => `('${name}', ${name})`).join(', ')}] AS f GROUP BY field, value, recent LIMIT ${ROWS_MAX}`);
/** Installs that switched a setting off (from on to off), in the last 7 days and the 7 before: [setting, recent, before]. */
export const OFF_QUERY = released(`SELECT toString(properties.setting) AS setting, uniqIf(distinct_id, timestamp > now() - INTERVAL 7 DAY) AS recent, uniqIf(distinct_id, timestamp <= now() - INTERVAL 7 DAY) AS before FROM events WHERE event = 'setting_changed' AND timestamp > now() - INTERVAL 14 DAY AND toString(properties.to) IN ${OFF} AND toString(properties.from) NOT IN ${OFF} GROUP BY setting LIMIT ${ROWS_MAX}`);

/** What went bad: [{key, kind: 'drop'|'off', label, ...numbers}], key switches first. Nothing below WATCH.minInstalls in either week. Pure. */
export function problemsOf(shares = [], offs = []) {
  const boxes = {}, recentOf = value => value === true || value === 1 || String(value) === 'true' || String(value) === '1';
  for (const [field, value, recent, n] of shares) {
    const on = isOn(field, value);
    if (!(field in WATCH.keys) || on === null) continue;
    const box = (boxes[field] ||= {now: {on: 0, all: 0}, before: {on: 0, all: 0}})[recentOf(recent) ? 'now' : 'before'];
    box.all += Number(n); if (on) box.on += Number(n);
  }
  const installs = Math.max(0, ...Object.values(boxes).map(box => box.now.all)), before = Math.max(0, ...Object.values(boxes).map(box => box.before.all));
  if (installs < WATCH.minInstalls || before < WATCH.minInstalls) return [];
  const drops = Object.entries(boxes).map(([name, box]) => ({key: `drop:${name}`, kind: 'drop', label: WATCH.keys[name], was: Math.round(pct(box.before)), now: Math.round(pct(box.now)), points: Math.round(pct(box.now) - pct(box.before)), installs: box.now.all}))
    .filter(row => row.points <= -WATCH.dropPoints).sort((a, b) => a.points - b.points);
  const waves = offs.map(([setting, recent, was]) => ({key: `off:${setting}`, kind: 'off', label: WATCH.keys[setting] || FIELDS[setting]?.label, recent: Number(recent), was: Number(was)}))
    .filter(row => row.label && NAMES.includes(row.key.slice(4)) && row.recent >= WATCH.offMin && row.recent >= WATCH.offTimes * row.was).sort((a, b) => b.recent - a.recent);
  return [...drops, ...waves];
}

async function send(env, event, card, state, fetcher, now) {
  const sent = await alertOwner(env, event, {text: card.text, html: true, level: event === 'adoption-weekly' ? 'ok' : 'problem', state, fetcher, now}).catch(() => null);
  return Boolean(sent && (sent.sent || sent.via === 'switchboard'));   // held by the owner's switch counts as done too
}

/** The Monday digest, from 9:00 in Zurich. -> 'sent' | 'unread' | 'retry' | ''. */
export async function digest(env, now = new Date(), fetcher = fetch) {
  const {weekday, hour} = zurich(now), at = Number(hour), day = now.toISOString().slice(0, 10);
  if (weekday !== 'Mon' || at < FROM || at > UNTIL || await env.WAITLIST.get(STATE.weekly) === day) return '';
  const done = async (card, state) => await send(env, 'adoption-weekly', card, state, fetcher, now) && (await env.WAITLIST.put(STATE.weekly, day), true);
  if (at === UNTIL) return await done(adoptionUnreadCard(), `${day} unread`) ? 'unread' : 'retry';
  const {rows, problem} = await adoptionAnswers(env, now, fetcher).catch(() => ({rows: null}));
  if (!rows || problem) return 'retry';   // answers() keeps its last rows when PostHog fails: old numbers are never sent as this week's
  return await done(adoptionWeekCard(weekOf(adoption(rows), now), WATCH), day) ? 'sent' : 'retry';
}

/** The daily check, from 9:00 in Zurich: one PostHog read a day, one alert a day at most. -> 'sent' | 'quiet' | 'retry' | ''. */
export async function watch(env, now = new Date(), fetcher = fetch) {
  const {hour} = zurich(now), at = Number(hour), day = now.toISOString().slice(0, 10);
  if (at < FROM) return '';
  const state = JSON.parse(await env.WAITLIST.get(STATE.watch) || '{}');
  if (state.day === day) return '';
  const told = Object.fromEntries(Object.entries(state.told || {}).filter(([, when]) => Date.parse(day) - Date.parse(when) < WATCH.quietDays * DAY));   // older than quietDays: may be told again
  const keep = async (extra = {}) => env.WAITLIST.put(STATE.watch, JSON.stringify({day, told: {...told, ...extra}}));
  let shares, offs;
  try {
    const out = await notUsers(env);
    [shares, offs] = await Promise.all([askPosthog(env, without(SHARE_QUERY, out), fetcher), askPosthog(env, without(OFF_QUERY, out), fetcher)]);
  } catch { if (at < UNTIL) return 'retry'; await keep(); return 'quiet'; }   // the alert is not the digest: a day PostHog never answered passes in silence
  const fresh = problemsOf(shares, offs).filter(problem => !told[problem.key]);
  if (!fresh.length) { await keep(); return 'quiet'; }
  if (!await send(env, 'adoption-drop', adoptionDropCard(fresh, WATCH), day, fetcher, now)) return at < UNTIL ? 'retry' : (await keep(), 'quiet');
  await keep(Object.fromEntries(fresh.map(problem => [problem.key, day])));
  return 'sent';
}

/** The five-minute tick: the Monday digest and the daily check. Never throws. */
export async function tick(env, now = new Date(), fetcher = fetch) {
  if (!env.POSTHOG_READ_KEY || !env.WAITLIST) return {};
  return {digest: await digest(env, now, fetcher).catch(() => 'retry'), watch: await watch(env, now, fetcher).catch(() => 'retry')};
}
