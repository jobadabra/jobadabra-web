// The first real test of scheduled runs (plan jobadabra docs/superpowers/plans/2026-12-13-scheduled-apply.md): a few made-up installs, named in the Worker secret READY_TEST_INSTALLS, get what READY_CLOUD and READY_AUTO
// give everyone, while both stay off. Owner, 13 Dec 2026 (relayed by the coordinator): "Test copy, then one install", and at most $4 for these runs.
// Invariants: an empty, unreadable or malformed list names nobody; a named install is ALWAYS a test install: its jobs may only be our own catching form (api/ready-form.js), whatever else is on, and it stops at its money limit.
// Guard: test/unit/api/ready/ready-test-installs.test.js.
import {holdsReal} from './ready-hold-real.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;   // the app's install id (desktop/lib/pool-share.js installId)
export const MAX_LISTED = 3, MAX_USD = 4;
export const FORM_PATH = '/api/ready/form/';
/** The address of the made-up person: shared/mail.js never mails it. */
export const TEST_MAIL = 'made-up-person@ready-test.invalid';
const SITE = 'https://www.jobadabra.top';

/** Pure: the named installs of a comma-separated list. One bad entry closes the whole list: a typing mistake must never open more than was meant. */
export function testInstalls(value) {
  if (typeof value !== 'string' || !value.trim()) return [];
  const names = value.trim().split(',').map(name => name.trim());
  return names.length <= MAX_LISTED && names.every(name => UUID.test(name)) ? names : [];
}

/** Is this install named in the list? Never throws: unknown is no. */
export const listed = (env, install) => typeof install === 'string' && testInstalls(env.READY_TEST_INSTALLS).includes(install);

/** Is `url` a page of our own catching form, on this very site? No other address of ours or anyone's passes. */
export function isCatchingForm(env, url) {
  try {
    const at = new URL(String(url));
    return at.origin === new URL(env.READY_SITE || SITE).origin && !at.username && !at.password && !at.search && !at.hash && at.pathname.startsWith(FORM_PATH) && /^[\w-]{1,64}$/.test(at.pathname.slice(FORM_PATH.length));
  } catch { return false; }
}

/** The end of every form address of one install. Only the test's own app and this site know the install id, so a stranger cannot make up an address that answers. The app makes the same one (jobadabra desktop/lib/cloud-test.js formTag). */
export async function formTag(install) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`ready-test-form:${install}`));
  return [...new Uint8Array(hash)].slice(0, 16).map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Does this form page belong to a named install (`installs`: the ones asked about)? */
export async function ownsForm(env, job, installs = testInstalls(env.READY_TEST_INSTALLS)) {
  if (!/^[\w-]{1,64}$/.test(job)) return false;
  for (const install of installs) if (job.endsWith(`-${await formTag(install)}`)) return true;
  return false;
}

/**
 * Does this run's filled form stay open on our servers for up to 24 hours (workers/ready-runner/held.mjs)? Only while READY_HOLD is on, and only a scheduled fill of a named test install, or of the owner's own install for real employers (shared/ready-hold-real.js).
 * Owner, 21 Dec 2026: the trial costs at most $5, in production: "let's skip staging. Let's go directly in production and test this in production".
 */
export const holds = (env, row) => env.READY_HOLD === 'on' && row?.task === 'fill' && !!row.run && (listed(env, row.install) || holdsReal(env, row.install));
/** Have the test runs reached their money limit? Only a named test install's holds end by it: a real form's limit is its number a day (ready-hold-real.js). */
export const testSpent = async (env, install) => listed(env, install) && (await testCost(env)).micro >= maxMicro(env);
/** What a form held its whole 24 hours costs, at the nights' price of a container second (api/ready-read-access.js MICRO_PER_SECOND): counted in full from the start, since an idle container reports nothing. */
export const HOLD_MICRO = 24 * 3600 * 12;

const usdOf = (value, fallback) => (Number(value) > 0 ? Number(value) : fallback);
const nightMicro = env => Math.round(usdOf(env.READY_NIGHT_MAX_USD, 1) * 1e6);
/** The money limit of all test runs together; READY_TEST_MAX_USD may only lower it. */
export const maxMicro = env => Math.round(Math.min(usdOf(env.READY_TEST_MAX_USD, MAX_USD), MAX_USD) * 1e6);

/** What the named installs' runs cost so far, and what those still open may yet cost (each up to the night's cap). -> {micro, openMicro} */
export async function testCost(env) {
  const names = testInstalls(env.READY_TEST_INSTALLS);
  if (!names.length) return {micro: 0, openMicro: 0};
  const row = await env.STATS.prepare(`SELECT COALESCE(SUM(cost_micro), 0) AS micro, COALESCE(SUM(CASE WHEN state IN ('queued', 'running', 'capped') THEN MAX(0, ? - cost_micro) ELSE 0 END), 0) AS open,
    COALESCE(SUM(held > 0), 0) AS holds, COALESCE(SUM(state = 'queued' AND task = 'fill' AND run != ''), 0) AS coming
    FROM ready_batches WHERE install IN (${names.map(() => '?').join(',')})`).bind(nightMicro(env), ...names).first();
  return {micro: row.micro + row.holds * HOLD_MICRO, openMicro: row.open + (env.READY_HOLD === 'on' ? row.coming * HOLD_MICRO : 0)};   // Codex on jobadabra-web #783: a run taken back, or filled before the switch, held nothing and costs no day
}

/** What a named install may not send: any job that is not our catching form, or a run that could pass the money limit. Asked of every kind of batch. -> null (also for everyone not named), or {status, code, error}. */
export async function testRefusal(env, install, jobs, {task, run}) {
  if (!listed(env, install)) return null;
  for (const job of jobs) {
    if (!isCatchingForm(env, job.url) || !await ownsForm(env, new URL(job.url).pathname.slice(FORM_PATH.length), [install])) return {status: 403, code: 'test-form', error: 'A test install may only use our own test form.'};
  }
  const {micro, openMicro} = await testCost(env);
  const held = holds(env, {install, task, run}) ? HOLD_MICRO : 0;   // only a run whose form may be held reserves its day (Codex on jobadabra-web #783)
  if (micro + openMicro + nightMicro(env) + held > maxMicro(env)) return {status: 402, code: 'test-money', error: 'The test runs reached their money limit.'};
  return null;
}
