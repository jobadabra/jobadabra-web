// The page-shot seed "feature-adoption": invented PostHog answers for /admin/growth/feature-adoption, as kept in KV, so a picture never asks PostHog and never shows real numbers.
import {FIELDS} from '../shared/feature-adoption.js';
const DAY = 86400_000;

// A made-up app of 48 installs on 3 versions and 2 systems; `share` is each setting's invented share switched on.
const SHARE = {always_on: 0.18, cloud_consent: 0.1, auto_search: 0.9, linkedin_jobs: 0.42, linkedin_signed_in: 0.4, own_boards: 0.15, share_employers: 0.85, apply_mode: 0.12, apply_chosen: 0.7,
  full_auto_confirmed: 0.11, easy_apply: 0.09, apply_for_me_per_day: 0.06, ready_per_day: 0.55, notify_email: 0.38, notify_app: 0.92, notify_telegram: 0.14, telegram: 0.16, gmail: 0.33, calendar: 0.21,
  linkedin_messages: 0.31, ai: 0.64, search_every_h: 0.8, setup_done: 0.83, pro: 0.05, beta: 0.12, days_installed: 1};
const WORDS = {always_on: ['servers', 'github', 'off'], apply_mode: ['full', 'background', 'standard'], ai: ['built-in', 'cli', 'api'], answers: ['ai', 'facts'], store: ['sqlite', 'notion'],
  scout: ['daily', 'off', 'off'], account_automation: ['assist', 'default', 'default'], theme: ['light', 'dark', 'dark'], language: ['en', 'de', 'fr'], notify_cadence: ['daily', 'daily', 'weekly']};
const COUNT = {search_every_h: 4, own_boards: 2, ready_per_day: 2, apply_for_me_per_day: 1, gmail_checks_per_day: 2, forms_filled: 7, days_installed: 21};

function value(name, i, share) {
  const on = (i * 37 % 100) / 100 < share, kind = FIELDS[name].kind;
  if (kind === 'flag') return String(on);
  if (kind === 'count') return on ? String(COUNT[name] || 3) : '0';
  const words = WORDS[name] || ['other'];
  return on ? words[0] : words[1 + i % (words.length - 1 || 1)] || words[0];
}

export async function featureAdoption({env}) {
  const now = Date.now(), installs = Array.from({length: 48}, (_, i) => ({version: ['0.9.60', '0.9.59', '0.9.57'][i % 3], os: i % 4 === 0 ? 'win32' : 'darwin', week: i % 5 !== 0}));
  const counts = new Map(), add = (key, week) => { const kept = counts.get(key) || [0, 0]; kept[0] += week ? 1 : 0; kept[1] += 1; counts.set(key, kept); };
  installs.forEach((one, i) => { for (const name of Object.keys(FIELDS)) add(JSON.stringify([name, value(name, i, SHARE[name] ?? 0.5), one.version, one.os]), one.week); });
  const weeks = [];
  for (let back = 11; back >= 0; back--) {
    const week = new Date(now - back * 7 * DAY).toISOString().slice(0, 10), grow = 1 - back * 0.05;
    for (const name of Object.keys(FIELDS)) for (const [i] of installs.slice(0, 20 + (11 - back) * 2).entries()) weeks.push([week, name, value(name, i, (SHARE[name] ?? 0.5) * grow), 1]);
  }
  const rows = {
    now: [...counts].map(([key, [week, month]]) => [...JSON.parse(key), week, month]),
    weeks,
    flips: [['linkedin_jobs', 14, 3, 4], ['easy_apply', 6, 2, 2], ['always_on', 9, 1, 2], ['notify_telegram', 5, 1, 1], ['apply_mode', 7, 2, 3], ['gmail', 11, 2, 2]],
    actions: [['outcome_marked', 21, 64, 0], ['stage_set', 19, 48, 1], ['job_deleted', 15, 40, 0], ['tailor_top', 11, 18, 2], ['board_added', 7, 9, 3], ['interview_recording', 4, 6, 0], ['jobs_exported', 3, 3, 0], ['always_on_on', 3, 4, 1]],
  };
  await env.WAITLIST.put('feature-adoption', JSON.stringify({rows, at: new Date(now).toISOString(), out: []}));
}
