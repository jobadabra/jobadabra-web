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
  await context.env.WAITLIST.put('application-funnel', JSON.stringify({rows: {rows}, at: new Date().toISOString()}));
}
