// The page-shot seed "app-usage": invented PostHog answers for /admin/growth/app-usage, as kept in KV, so a picture never asks PostHog and never shows real numbers.
const DAY = 86400_000;

/** Fills the kept answer with a small invented app: 14 weeks, a path that loses half at setup, and a few returning people. */
export async function appUsage({env}) {
  const now = new Date(), sunday = now.getTime() - now.getUTCDay() * DAY, week = back => new Date(sunday - back * 7 * DAY).toISOString().slice(0, 10);
  const rows = {
    weeks: [4, 6, 9, 8, 12, 11, 15, 13, 18, 22, 19, 25].map((n, i) => [week(11 - i), n]), path: [[80, 46, 41, 27, 18]],
    features: [['Open jobs', 52, 93, 31], ['Find jobs (also automatic)', 47, 84, 40], ['Open settings', 39, 70, 12], ['Application kit', 24, 43, 11], ['Marked applied', 18, 32, 9], ['Open calendar', 7, 13, 1]],
    screens: [['jobs', 52, 640, 210], ['settings', 39, 180, 22], ['strategy', 21, 75, 9], ['focus', 14, 60, 96], ['calendar', 7, 8, 1]],
    buttons: [['find-card', 'jobs', 44, 160], ['ext-setup', 'settings', 23, 41], ['google-connect', 'settings', 19, 26], ['filter-status', 'jobs', 12, 37]],
    hints: [['tailor', 9, 3, 4], ['batch', 6, 4, 1], ['prep', 2, 0, 1]],
    steps: [['record', 14, 4, 1, 1], ['prep', 14, 1, 4, 1], ['tailor', 3, 2, 6, 9], ['batch', 3, 11, 4, 2], ['telegram', 0, 3, 12, 5], ['apply', 2, 1, 3, 14], ['review', 19, 1, 0, 0]],
    stuck: [['kit-go', 'job-panel', 'jobs', 9, 14, 6, 11], ['link', 'google-connect', 'settings', 5, 7, 4, 7], ['filter-more', 'jobs-toolbar', 'jobs', 3, 4, 5, 0]], missed: [[6, 17]],
    once: [['Application kit', 18, 11], ['Open calendar', 7, 5], ['Open strategy', 15, 4], ['Apply (one job)', 16, 3]],
    last: [['jobs', 14], ['settings', 9], ['focus', 3]],
    back: [5, 4, 3, 2, 1, 0].flatMap(back => Array.from({length: back + 1}, (_, later) => [week(back), later, Math.max(1, Math.round((10 - back) * (later ? 0.55 - later * 0.07 : 1)))])),
  };
  await env.WAITLIST.put('app-usage', JSON.stringify({rows, at: now.toISOString()}));
}
