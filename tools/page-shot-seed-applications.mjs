// The page-shot seed "applications": invented PostHog answers for the Applications card on /admin/growth/app, as kept in KV, so a picture never asks PostHog and never shows real numbers.
import {flowHealth} from './page-shot-seed-flow-health.mjs';

/** Flow health's demo reports, and 60 invented applications in the four modes. */
export async function applications(context) {
  await flowHealth(context);
  const rows = [   // mode, ended, reason, site, filled, ready, how many, people, seconds
    ['standard', 'sent', '', 'greenhouse', 1, 1, 9, 4, 320], ['standard', 'handed', 'ready-to-send', 'workday', 1, 1, 3, 2, 400], ['standard', 'failed', 'no-form', 'other', 0, 0, 2, 2, 60], ['standard', 'started', '', 'other', 0, 0, 1, 1, 0],
    ['background', 'sent', '', 'greenhouse', 1, 1, 6, 3, 210], ['background', 'handed', 'required-question', 'workday', 1, 0, 7, 4, 180], ['background', 'handed', 'ready-to-send', 'lever', 1, 1, 4, 3, 150], ['background', 'handed', 'captcha-runtime', 'other', 1, 0, 3, 2, 95], ['background', 'handed', 'file', 'other', 1, 0, 2, 1, 120],
    ['full-automation', 'sent', '', 'ashby', 1, 1, 11, 3, 140], ['full-automation', 'handed', 'consent', 'greenhouse', 1, 0, 3, 2, 130], ['full-automation', 'handed', 'sign-in-required', 'workday', 0, 0, 3, 2, 40], ['full-automation', 'stopped', '', 'other', 1, 0, 1, 1, 70],
    ['apply-for-me', 'sent', '', 'greenhouse', 1, 1, 4, 2, 160], ['apply-for-me', 'handed', 'required-question', 'other', 1, 0, 1, 1, 170],
  ];
  await context.env.WAITLIST.put('application-funnel', JSON.stringify({rows: {rows}, at: new Date().toISOString()}));
}
