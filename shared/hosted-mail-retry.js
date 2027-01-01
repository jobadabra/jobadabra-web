// The jobs whose digest e-mail the mail service did not take, kept so the next search mails them: one sealed object per account, gone with "Delete everything".
// Invariants: only the last RETRY_DAYS are mailed (an older job is old news); an unclear answer counts as not sent, so a mail can arrive twice and is never lost
// (the mail binding takes no idempotency key). Losing the object only loses the retry. Guard: test/unit/shared/hosted/hosted-notify.test.js.
import {drop, read, write} from './hosted-storage.js';
import {wasDeleted} from './hosted-owner.js';

export const RETRY_NAME = 'mail-retry.json', RETRY_DAYS = 3, RETRY_MAX = 50;

/** -> the waiting jobs still young enough, each with `at` (when its mail first failed); [] when none, null when they cannot be read (then nothing is written over them). */
export async function waiting(env, account, now) {
  if (!env.HOSTED_STATE) return [];
  try {
    const bytes = await read(env, account, RETRY_NAME);
    const held = bytes ? JSON.parse(new TextDecoder().decode(bytes)) : [];
    return held.filter(m => now.getTime() - Date.parse(m.at) < RETRY_DAYS * 86400000);
  } catch (error) {
    console.error(`hosted digest: the waiting jobs were not read: ${error.message}`);
    return null;
  }
}

/** Keeps `jobs` (the newest RETRY_MAX) for the next digest; [] removes the object. Never throws. */
export async function keep(env, account, jobs, now) {
  if (!env.HOSTED_STATE) return;
  try {
    if (!jobs.length) await drop(env, account, RETRY_NAME);
    else await write(env, account, RETRY_NAME, new TextEncoder().encode(JSON.stringify(jobs.slice(-RETRY_MAX).map(({job, title, company, fit, url, at}) => ({job, title, company, fit, url, at: at || now.toISOString()})))));
    // "Delete everything" may have run while the mail was being sent: its marker is put before it removes anything, so it is seen here and this write goes too.
    if (jobs.length && await wasDeleted(env, account)) await drop(env, account, RETRY_NAME);
  } catch (error) {
    console.error(`hosted digest: the waiting jobs were not kept: ${error.message}`);
  }
}
