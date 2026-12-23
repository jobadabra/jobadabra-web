// The page-shot seed "applications": invented PostHog answers for the Applications card on /admin/growth/app, as kept in KV, so a picture never asks PostHog and never shows real numbers.
import {flowHealth} from './page-shot-seed-flow-health.mjs';

/** Flow health's demo reports, and 60 invented applications in the four modes. */
export async function applications(context) {
  await flowHealth(context);
  const rows = [   // mode, ended, reason, site, filled, ready, how many
    ['standard', 'sent', '', 'greenhouse', 1, 1, 9], ['standard', 'handed', 'ready-to-send', 'workday', 1, 1, 3], ['standard', 'failed', 'no-form', 'other', 0, 0, 2], ['standard', 'started', '', 'other', 0, 0, 1],
    ['background', 'sent', '', 'greenhouse', 1, 1, 6], ['background', 'handed', 'required-question', 'workday', 1, 0, 7], ['background', 'handed', 'ready-to-send', 'lever', 1, 1, 4], ['background', 'handed', 'captcha-runtime', 'other', 1, 0, 3], ['background', 'handed', 'file', 'other', 1, 0, 2],
    ['full-automation', 'sent', '', 'ashby', 1, 1, 11], ['full-automation', 'handed', 'consent', 'greenhouse', 1, 0, 3], ['full-automation', 'handed', 'sign-in-required', 'workday', 0, 0, 3], ['full-automation', 'stopped', '', 'other', 1, 0, 1],
    ['apply-for-me', 'sent', '', 'greenhouse', 1, 1, 4], ['apply-for-me', 'handed', 'required-question', 'other', 1, 0, 1],
  ];
  const weeks = [['2026-12-07', '0.9.64', 'standard', 'sent', '', 5], ['2026-12-07', '0.9.64', 'background', 'failed', 'no-form', 2], ['2026-12-14', '0.9.80', 'background', 'handed', 'ready-to-send', 14], ['2026-12-14', '0.9.80', 'standard', 'handed', 'consent', 4],
    ['2026-12-14', '0.9.80', 'standard', 'failed', 'browser-session-unavailable', 2], ['2026-12-14', '0.9.80', 'background', 'stopped', '', 3], ['2026-12-21', '0.9.100', 'full-automation', 'sent', '', 22], ['2026-12-21', '0.9.100', 'standard', 'handed', 'sign-in-required', 7], ['2026-12-21', '0.9.100', 'background', 'handed', 'captcha-runtime', 3], ['2026-12-21', '0.9.100', 'background', 'failed', 'no-form', 4]];
  const at = new Date().toISOString();
  await context.env.WAITLIST.put('reliability', JSON.stringify({rows: {rows: weeks, installs: [[6]]}, at, out: []}));
  await context.env.WAITLIST.put('reliability-releases', JSON.stringify({at, list: [['2026-12-08', '0.9.64'], ['2026-12-18', '0.9.80'], ['2026-12-22', '0.9.100']]}));
  // Invented fill records for the "Fields filled" line: [day, forms, required per form, filled per form]. Fixed ids: the admin walks run every seed on one database.
  for (const [day, forms, required, filled] of [['2026-10-06', 14, 6, 4], ['2026-10-14', 11, 6, 4], ['2026-10-21', 2, 5, 4], ['2026-11-18', 8, 6, 4], ['2026-12-09', 10, 7, 6], ['2026-12-16', 24, 6, 5], ['2026-12-22', 30, 7, 6]])
    for (let i = 0; i < forms; i++) await context.env.STATS.prepare("INSERT OR IGNORE INTO fill_cards (id, day, board, required, filled, source) VALUES (?, ?, 'greenhouse', ?, ?, 'user')").bind(`demo-app-${day}-${i}`, day, required, filled).run();
  await context.env.WAITLIST.put('application-funnel', JSON.stringify({rows: {rows}, at: new Date().toISOString()}));
}
