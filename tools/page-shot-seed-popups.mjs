// The page-shot seed "popups": invented PostHog answers for /admin/growth/pop-ups, as kept in KV, so a picture never asks PostHog and never shows real numbers.
const DAY = 86400_000;

/** A small invented app: a dozen pop-ups over two weeks, and two versions of the discovery settings. */
export async function popups({env}) {
  const now = new Date(), day = back => new Date(now.getTime() - back * DAY).toISOString().slice(0, 10);
  const shown = [['linkedin-consent', 64, 31, 22, 9], ['update', 41, 37, 2, 4], ['discover-gmail', 28, 11, 13, 6], ['board-dialog', 19, 12, 6, 21], ['notify-moment', 17, 7, 8, 5], ['confirm-delete', 6, 6, 0, 2]];
  const rows = {
    popups: shown,
    buttons: [['linkedin-consent', 'turn-on', 19], ['linkedin-consent', 'not-now', 12], ['update', 'restart', 30], ['update', 'later', 7], ['discover-gmail', 'connect', 8], ['discover-gmail', 'not-now', 3],
      ['board-dialog', 'check', 12], ['notify-moment', 'turn-on', 4], ['notify-moment', 'not-now', 3], ['confirm-delete', 'delete', 4], ['confirm-delete', 'cancel', 2]],
    days: Array.from({length: 14}, (_, back) => shown.slice(0, 4).map(([popup, n], i) => [day(back), popup, Math.max(0, Math.round(n / 14 + ((back * 7 + i * 3) % 5) - 2))])).flat(),
    discovery: [['linkedin', 1, 18, 5, 9], ['linkedin', 2, 22, 9, 8], ['gmail', 1, 14, 3, 7], ['gmail', 2, 12, 5, 4], ['notifications', 2, 9, 4, 3], ['always_on', 2, 7, 1, 4], ['job_boards', 2, 3, 1, 1]],
  };
  await env.WAITLIST.put('popups-usage', JSON.stringify({rows, at: now.toISOString(), out: []}));
  await env.WAITLIST.put('discovery-config', JSON.stringify({version: 2, order: ['linkedin', 'gmail', 'notifications', 'always_on', 'job_boards', 'built_in_ai'], off: ['built_in_ai'], dailyCap: 1, useMinutes: 60, againDays: 14, maxAsks: 2}));
}
