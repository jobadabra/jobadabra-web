// What installs have switched on, read from PostHog's settings_snapshot, setting_changed and action events (the app's desktop/lib/settings-snapshot.js and action-events.js), for /admin/growth/feature-adoption.
// Why (15 Dec 2026, owner: "do we have in admin/posthog a dashboard/section where it shows feature adoption… how many users/installations have the Always on enabled… I want to have as many
// analytics as possible"): App usage counts presses; nothing showed what is on. Counts only: no install id leaves PostHog. Asked through shared/app-usage.js answers() (one cache, an hour).
// FIELDS mirrors the app's FIELDS by name: a field the app sends and this list lacks is not shown (add it here); one this list has and an older app does not send is "no answer" for that install.
// Guard: test/unit/admin/feature-adoption.test.js.
import {answers} from './app-usage.js';
import {released} from './not-users.js';

export const ADOPTION_KEPT = 'feature-adoption';
/** The page's groups, in order. */
export const AREAS = {search: '🔎 Search', apply: '📨 Applying', inbox: '🔔 Inbox & notifications', ai: '🤖 AI', always: '☁️ Always on', app: '🖥 The app'};
// kind: flag (true/false) · word (a fixed word; `on` = the words that count as switched on, `names` = how they read) · count (a whole number; on = more than 0)
export const FIELDS = {
  always_on: {area: 'always', label: 'Always on', kind: 'word', on: ['servers', 'github'], names: {servers: 'on our servers', github: 'on their own GitHub', off: 'off'}},
  always_on_gmail: {area: 'always', label: 'Gmail check in Always on', kind: 'flag'},
  cloud_consent: {area: 'always', label: 'Said yes to sending applications from our servers', kind: 'flag'},
  search_every_h: {area: 'search', label: 'Scheduled searches', kind: 'count', unit: 'h between searches'},
  auto_search: {area: 'search', label: 'Automatic search on', kind: 'flag'},
  scout: {area: 'search', label: 'Own employer scout', kind: 'word', on: ['daily', 'weekly']},
  linkedin_jobs: {area: 'search', label: 'LinkedIn jobs', kind: 'flag'},
  linkedin_signed_in: {area: 'search', label: 'Signed in to LinkedIn', kind: 'flag'},
  own_boards: {area: 'search', label: 'Own job boards added', kind: 'count', unit: 'boards'},
  share_employers: {area: 'search', label: 'Shares employers found', kind: 'flag'},
  min_fit: {area: 'search', label: 'Own minimum fit set', kind: 'count', unit: 'minimum fit'},
  daily_target: {area: 'search', label: 'Daily target set', kind: 'count', unit: 'a day'},
  apply_mode: {area: 'apply', label: 'Apply mode', kind: 'word', on: ['full'], names: {standard: 'Standard', background: 'Background', full: 'Full automation'}},
  apply_chosen: {area: 'apply', label: 'Chose how to apply', kind: 'flag'},
  full_auto_confirmed: {area: 'apply', label: 'Full automation confirmed', kind: 'flag'},
  answers: {area: 'apply', label: 'Answers: AI may write', kind: 'word', on: ['ai'], names: {facts: 'facts only', ai: 'AI may write'}},
  allow_ineligible: {area: 'apply', label: 'Apply to jobs marked not eligible', kind: 'flag'},
  easy_apply: {area: 'apply', label: 'LinkedIn Easy Apply', kind: 'flag'},
  ready_per_day: {area: 'apply', label: 'Ready to send', kind: 'count', unit: 'times a day'},
  apply_for_me_per_day: {area: 'apply', label: 'Apply for me', kind: 'count', unit: 'times a day'},
  check_eligibility: {area: 'apply', label: 'Eligibility check', kind: 'flag'},
  click_dropdowns: {area: 'apply', label: 'Opens drop-downs to fill', kind: 'flag'},
  account_automation: {area: 'apply', label: 'Site accounts', kind: 'word', on: ['assist', 'full'], names: {default: 'default', assist: 'assist', full: 'full'}},
  sessions_in_app: {area: 'apply', label: 'Sessions inside the app', kind: 'flag'},
  claude_takeover: {area: 'apply', label: "Claude's takeover", kind: 'flag'},
  site_accounts: {area: 'apply', label: 'Has job-site accounts', kind: 'count', unit: 'accounts'},
  eligibility_lines_off: {area: 'apply', label: 'Turned eligibility lines off', kind: 'count', unit: 'lines'},
  accept_consents: {area: 'apply', label: 'Ticks consent boxes', kind: 'flag'},
  forms_filled: {area: 'apply', label: 'Filled a form', kind: 'count', unit: 'forms'},
  pool_share: {area: 'apply', label: 'Shares form learning', kind: 'flag'},
  auto_prep: {area: 'apply', label: 'Interview prep built ahead', kind: 'flag'},
  notify_email: {area: 'inbox', label: 'E-mail notifications', kind: 'flag'},
  notify_app: {area: 'inbox', label: 'App notifications', kind: 'flag'},
  notify_telegram: {area: 'inbox', label: 'Telegram notifications', kind: 'flag'},
  notify_cadence: {area: 'inbox', label: 'Notification pace', kind: 'word', on: []},
  telegram: {area: 'inbox', label: 'Telegram connected', kind: 'flag'},
  telegram_cloud: {area: 'inbox', label: 'Telegram buttons (cloud)', kind: 'flag'},
  gmail: {area: 'inbox', label: 'Gmail connected', kind: 'flag'},
  gmail_checks_per_day: {area: 'inbox', label: 'Gmail checks', kind: 'count', unit: 'a day'},
  calendar: {area: 'inbox', label: 'Calendar connected', kind: 'flag'},
  linkedin_messages: {area: 'inbox', label: 'LinkedIn messages read', kind: 'flag'},
  interview_reminders: {area: 'inbox', label: 'Interview reminders', kind: 'flag'},
  focus_reminders: {area: 'inbox', label: 'Focus reminders', kind: 'flag'},
  insights: {area: 'inbox', label: 'Morning insight', kind: 'flag'},
  mail_rows_on: {area: 'inbox', label: 'E-mails switched on by hand', kind: 'count', unit: 'e-mails'},
  email_consent: {area: 'inbox', label: 'Agreed to be e-mailed', kind: 'flag'},
  ai: {area: 'ai', label: 'AI', kind: 'word', on: ['built-in'], names: {'built-in': 'Built-in AI', api: 'Anthropic key', cli: 'Claude Code', openai: 'OpenAI key', codex: 'Codex', gemini: 'Gemini key', antigravity: 'Antigravity', openrouter: 'OpenRouter', none: 'none', other: 'other'}},
  ai_fallback: {area: 'ai', label: 'A second AI as fallback', kind: 'flag'},
  openrouter_model: {area: 'ai', label: 'Own OpenRouter model', kind: 'flag'},
  ai_paused: {area: 'ai', label: 'AI paused right now', kind: 'flag'},
  desktop_ai: {area: 'ai', label: 'Claude Desktop connected', kind: 'flag'},
  store: {area: 'app', label: 'Data kept in', kind: 'word', on: ['notion'], names: {notion: 'Notion', sqlite: 'this computer'}},
  language: {area: 'app', label: 'Language', kind: 'word', on: []},
  theme: {area: 'app', label: 'Theme', kind: 'word', on: ['light'], names: {dark: 'dark', light: 'light', system: 'system'}},
  beta: {area: 'app', label: 'Beta channel', kind: 'flag'},
  tester_logs: {area: 'app', label: 'Sends tester logs', kind: 'flag'},
  pro: {area: 'app', label: 'Pro', kind: 'flag'},
  pro_waitlist: {area: 'app', label: 'On the Pro waitlist', kind: 'flag'},
  open_at_login: {area: 'app', label: 'Opens at login', kind: 'flag'},
  text_size: {area: 'app', label: 'Text size changed', kind: 'count', unit: '%'},
  linkedin_identity: {area: 'app', label: 'LinkedIn identity linked', kind: 'flag'},
  setup_done: {area: 'app', label: 'Finished setup', kind: 'flag'},
  days_installed: {area: 'app', label: 'Days since install', kind: 'count', unit: 'days'},
};
const NAME = /^[a-z][a-z0-9_]{0,29}$/;

/** Whether one install's value counts as switched on. Values come back from PostHog as text ('true', '6', 'full'); '' = the install did not send the field. */
export function isOn(name, value) {
  const field = FIELDS[name], text = String(value ?? '');
  if (!field || text === '') return null;
  if (field.kind === 'flag') return text === 'true';
  if (field.kind === 'count') return Number(text) > 0;
  return field.on.includes(text);
}

const latest = (days, extra = '') => `SELECT distinct_id, max(timestamp) AS seen, argMax(toString(properties.app_version), timestamp) AS version, argMax(toString(properties.platform), timestamp) AS os${extra}, `
  + `${Object.keys(FIELDS).filter(name => NAME.test(name)).map(name => `argMax(toString(properties.${name}), timestamp) AS ${name}`).join(', ')} FROM events WHERE event = 'settings_snapshot' AND timestamp > now() - INTERVAL ${days} DAY`;
const fieldsJoin = `ARRAY JOIN [${Object.keys(FIELDS).filter(name => NAME.test(name)).map(name => `('${name}', ${name})`).join(', ')}] AS f`;
/** The values that mean off, as a HogQL list (the flips here, and the switch-offs of shared/adoption-watch.js). */
export const OFF = "('false', 'off', '0', 'standard', 'none', 'default', '')";
/** The most rows a question may return: PostHog adds a cap of about 100 to a question without LIMIT and cuts the answer silently; 50000 is its largest. An answer that reaches it is told as cut (adoption().cut). */
export const ROWS_MAX = 50000;

/** name -> HogQL; each read of events has `FROM events WHERE ` (shared/not-users.js puts our own builds and marked computers out there). */
export const ADOPTION_QUERIES = Object.fromEntries(Object.entries({
  // Each install's last snapshot of 30 days: per field and value, how many installs, in 7 days and in 30, by version and system.
  now: `SELECT f.1 AS field, f.2 AS value, version, os, countIf(seen > now() - INTERVAL 7 DAY) AS week, count() AS month FROM (${latest(30)} GROUP BY distinct_id) ${fieldsJoin} GROUP BY field, value, version, os LIMIT ${ROWS_MAX}`,
  // Each install's last snapshot of each week, 12 weeks.
  weeks: `SELECT toString(week) AS week, f.1 AS field, f.2 AS value, count() AS n FROM (SELECT distinct_id, toStartOfWeek(timestamp) AS week, ${Object.keys(FIELDS).filter(name => NAME.test(name)).map(name => `argMax(toString(properties.${name}), timestamp) AS ${name}`).join(', ')} FROM events WHERE event = 'settings_snapshot' AND timestamp > now() - INTERVAL 84 DAY GROUP BY distinct_id, week) ${fieldsJoin} GROUP BY week, field, value ORDER BY week LIMIT ${ROWS_MAX}`,
  // Turned on, and of those turned off again later, 90 days.
  flips: `SELECT setting, countIf(on_at > toDateTime(0)) AS turned_on, countIf(on_at > toDateTime(0) AND off_at > on_at) AS then_off, countIf(off_at > toDateTime(0)) AS turned_off FROM (SELECT distinct_id, toString(properties.setting) AS setting, minIf(timestamp, toString(properties.from) IN ${OFF} AND toString(properties.to) NOT IN ${OFF}) AS on_at, maxIf(timestamp, toString(properties.to) IN ${OFF} AND toString(properties.from) NOT IN ${OFF}) AS off_at FROM events WHERE event = 'setting_changed' AND timestamp > now() - INTERVAL 90 DAY GROUP BY distinct_id, setting) GROUP BY setting LIMIT ${ROWS_MAX}`,
  // The main presses, 30 days.
  actions: "SELECT toString(properties.action) AS action, uniq(distinct_id) AS people, count() AS presses, countIf(toString(properties.ok) = 'false') AS failed FROM events WHERE event = 'action' AND timestamp > now() - INTERVAL 30 DAY GROUP BY action ORDER BY people DESC, presses DESC LIMIT 40",
}).map(([name, query]) => [name, released(query)]));

/** The numbers, at most an hour old (the same cache and answer shape as App usage). Never throws. */
export const adoptionAnswers = (env, now = new Date(), fetcher = fetch) => answers(env, {queries: ADOPTION_QUERIES, key: ADOPTION_KEPT}, now, fetcher);

/**
 * The page's numbers from the rows. -> {installs: {week, month}, fields: {name: {week: {on, all}, month: {on, all}, values: {value: month n}, versions: {v: {on, all}}, systems: {os: {on, all}},
 * trend: [{week, on, all}], flips: {turned_on, then_off, turned_off}}}, versions: [newest first], actions: [{action, people, presses, failed}], cut: [names of answers that reached ROWS_MAX]}. Pure.
 */
export function adoption(rows) {
  const fields = Object.fromEntries(Object.keys(FIELDS).map(name => [name, {week: {on: 0, all: 0}, month: {on: 0, all: 0}, values: {}, versions: {}, systems: {}, trend: [], flips: {turned_on: 0, then_off: 0, turned_off: 0}}]));
  const installs = {week: 0, month: 0}, versionCount = {}, add = (box, key, on, n) => { box[key] ||= {on: 0, all: 0}; box[key].all += n; if (on) box[key].on += n; };
  const first = Object.keys(FIELDS)[0];
  for (const [field, value, version, os, week, month] of rows.now || []) {
    const mine = fields[field], on = isOn(field, value);
    if (field === first) { installs.week += Number(week); installs.month += Number(month); versionCount[version] = (versionCount[version] || 0) + Number(month); }
    if (!mine || on === null) continue;
    mine.week.all += Number(week); mine.month.all += Number(month);
    if (on) { mine.week.on += Number(week); mine.month.on += Number(month); }
    mine.values[value] = (mine.values[value] || 0) + Number(month);
    add(mine.versions, version || '?', on, Number(month)); add(mine.systems, os || '?', on, Number(month));
  }
  const weeks = {};
  for (const [week, field, value, n] of rows.weeks || []) {
    const on = isOn(field, value);
    if (!fields[field] || on === null) continue;
    const key = `${field}|${week}`;
    weeks[key] ||= {week: String(week).slice(0, 10), on: 0, all: 0};
    weeks[key].all += Number(n); if (on) weeks[key].on += Number(n);
  }
  for (const [key, point] of Object.entries(weeks)) fields[key.split('|')[0]].trend.push(point);
  for (const field of Object.values(fields)) field.trend.sort((a, b) => a.week.localeCompare(b.week));
  for (const [setting, turnedOn, thenOff, turnedOff] of rows.flips || []) if (fields[setting]) fields[setting].flips = {turned_on: Number(turnedOn), then_off: Number(thenOff), turned_off: Number(turnedOff)};
  const order = version => String(version).split(/[.-]/).map(part => String(Number(part) || 0).padStart(6, '0')).join('.');
  const versions = Object.keys(versionCount).sort((a, b) => order(b).localeCompare(order(a)));
  const actions = (rows.actions || []).map(([action, people, presses, failed]) => ({action, people: Number(people), presses: Number(presses), failed: Number(failed)}));
  const cut = ['now', 'weeks', 'flips'].filter(name => (rows[name] || []).length >= ROWS_MAX);
  return {installs, fields, versions, actions, cut};
}
