// Pro accounts and the AI credit ledger (spec docs/superpowers/specs/2026-10-16-pro-plan.md §1, §3): who is Pro, how much credit is left,
// the devices (3 per account), GET /api/pro/status for the app. Money is micro-USD; the app only ever sees a percent and a warning step, never dollars.
// Guards: test/unit/shared/pro/pro-credit.test.js. Payments (Stripe) are the next PR: they call addCredit/refund/link here. Switch: env.PRO_PLAN = off | test | live.
import {OFFERS, packageOf, rawToCredit} from './pro-packages.js';
import {authorize, digestOf, flag} from './guard.js';
import {promoActive} from './promo.js';
import {installCredit} from './install-credit.js';

// The key ai_calls.who has for an install (aicost.js digests the install's digest again, keeps 8 characters): join pro_devices.install to ai_calls through it.
export const aiCallsKey = async install => (await digestOf(await digestOf(install))).slice(0, 8);

export const DEVICES_PER_ACCOUNT = 3;
export const OVERDRAFT_MICRO = rawToCredit(250_000);   // $0.25 of our cost, in credit units: an application in progress finishes when the credit runs out (the app starts no new work at 0)
export const planOn = env => ['test', 'live'].includes(env.PRO_PLAN);
// "promo" (owner, 25 Oct 2026: Pro for the founder and friends while paying is off): a promo code can be redeemed and its Pro shows in /api/pro/status; checkout, sign-in, credit and prices stay off.
export const promoOn = env => planOn(env) || env.PRO_PLAN === 'promo';
const stamp = date => date.toISOString();
const parseKey = key => { const [tag, install, token] = String(key || '').split('.'); return tag === 'JPF1' && install && token ? {install, token} : null; };   // as free-ai.js (not imported: it imports this lane)

// The account a (raw) install id belongs to, or null; throws if it cannot be read. For a caller that must tell "no account" from "not read" (api/mail-choices.js).
export async function readAccount(env, install) {
  if (!env.STATS || !install) return null;
  return (await env.STATS.prepare('SELECT a.* FROM pro_devices d JOIN pro_accounts a ON a.id = d.account WHERE d.install = ?').bind(install).first()) || null;
}

// The same, with a failed read as null.
export const accountOf = (env, install) => readAccount(env, install).catch(() => null);

// An account's id for good: random, so it says nothing about the e-mail, stays when the address changes, and a new account never gets the id (and with it the rows and stored files) of an older one. The e-mail is found by email_hash.
const accountId = () => `acc_${crypto.randomUUID().replaceAll('-', '')}`;

// An account for an e-mail (the same e-mail is the same account) -> its id. `plan: 'trial'` makes a trial account (onboarding, no payment: no Pro lane, no credit);
// a payment makes or finds the account and flips it to Pro (makePro). An existing account is never downgraded or restarted by asking again.
export async function createAccount(env, email, now = new Date(), {plan = 'pro'} = {}) {
  const clean = String(email).trim().toLowerCase(), hash = await digestOf(clean), trial = plan === 'trial';
  await env.STATS.prepare('INSERT OR IGNORE INTO pro_accounts (id, email_hash, email, created_at, plan, trial_started_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(accountId(), hash, clean, stamp(now), trial ? 'trial' : 'pro', trial ? stamp(now) : null).run();
  return (await env.STATS.prepare('SELECT id FROM pro_accounts WHERE email_hash = ?').bind(hash).first()).id;
}

// A new trial account for an e-mail nobody uses here yet -> its id, or null when the address has an account already. One statement decides, so two installs asking at once cannot both get it.
// Why (30 Dec 2026): a typed address proves nothing about whose it is; joining an account that exists goes through the code mailed to it (api/pro-signin.js joinVerify, restoreVerify, verify).
export async function newAccount(env, email, now = new Date()) {
  const clean = String(email).trim().toLowerCase(), hash = await digestOf(clean);
  const made = await env.STATS.prepare('INSERT OR IGNORE INTO pro_accounts (id, email_hash, email, created_at, plan, trial_started_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id').bind(accountId(), hash, clean, stamp(now), 'trial', stamp(now)).first();
  return made?.id || null;
}

// A purchase of Pro (or a top-up) on a trial account makes it a Pro account, same e-mail, same devices.
export async function makePro(env, account) {
  await env.STATS.prepare("UPDATE pro_accounts SET plan = 'pro' WHERE id = ? AND plan = 'trial'").bind(account).run();
}

// Adds an install to an account: max 3 devices, and an install belongs to one account only (a 4th device or a second account is refused and flagged).
export async function link(env, account, install, now = new Date()) {
  const mine = await env.STATS.prepare('SELECT account FROM pro_devices WHERE install = ?').bind(install).first();
  if (mine) {
    if (mine.account !== account) { await flag(env, 'pro-install-two-accounts', await digestOf(install), '', now); return {ok: false, error: 'This device belongs to another account.'}; }
    await env.STATS.prepare('UPDATE pro_devices SET last_seen = ? WHERE install = ?').bind(stamp(now), install).run();
    return {ok: true};
  }
  const {n} = await env.STATS.prepare('SELECT COUNT(*) AS n FROM pro_devices WHERE account = ?').bind(account).first();
  if (n >= DEVICES_PER_ACCOUNT) { await flag(env, 'pro-device-limit', await digestOf(install), account, now); return {ok: false, error: `This account already has ${DEVICES_PER_ACCOUNT} devices. Remove one first.`}; }
  await env.STATS.prepare('INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, ?, ?, ?)').bind(install, account, stamp(now), stamp(now)).run();
  return {ok: true};
}

// A purchase or an adjustment adds credit (+) and counts as "ever added"; a refund takes it back from both (balance floored at 0).
export async function addCredit(env, account, micro, reason, ref, now = new Date()) {
  if (!['purchase', 'adjust', 'refund'].includes(reason)) throw new Error(`bad reason ${reason}`);
  await env.STATS.prepare('UPDATE pro_accounts SET credit_micro = MAX(0, credit_micro + ?), credit_added_micro = MAX(0, credit_added_micro + ?) WHERE id = ?').bind(micro, micro, account).run();
  await env.STATS.prepare('INSERT INTO pro_credit (account, delta_micro, reason, ref, at) VALUES (?, ?, ?, ?, ?)').bind(account, micro, reason, ref || null, stamp(now)).run();
}

// One AI call's raw cost (the micro-USD ai_calls records) at our price list: raw cost in euros × CREDIT_PER_COST credit units. May dip below 0 within the overdraft.
export async function spend(env, account, rawMicro, ref, now = new Date()) {
  const micro = rawToCredit(rawMicro);
  if (!(micro > 0)) return;
  await env.STATS.prepare('UPDATE pro_accounts SET credit_micro = credit_micro - ? WHERE id = ?').bind(micro, account).run();
  await env.STATS.prepare('INSERT INTO pro_credit (account, delta_micro, reason, ref, at) VALUES (?, ?, ?, ?, ?)').bind(account, -micro, 'ai_call', ref || null, stamp(now)).run();
}

// "AI credit: N% left", rounded down to 5%: the credit left over the credit ever added. Pure arithmetic, no estimate.
export const percentOf = account => (account?.credit_added_micro > 0 ? Math.floor(Math.max(0, account.credit_micro) / account.credit_added_micro * 20) * 5 : 0);
// The warning step the app shows once each: 30 (30% or less), 10 (10% or less), 0 (used up); null above 30%.
export const warnOf = percent => (percent <= 0 ? 0 : percent <= 10 ? 10 : percent <= 30 ? 30 : null);

// GET /api/pro/status with the install's own AI key (x-api-key: JPF1.<install>.<token>, the one Free AI already uses).
export async function status(request, env) {
  if (!promoOn(env)) return new Response('Not found', {status: 404});
  const given = parseKey(request.headers.get('x-api-key'));
  const access = given && await authorize(env, given.install, given.token, 'ai');
  if (!access?.ok) return Response.json({ok: false, error: 'unauthorized'}, {status: 401});
  const account = planOn(env) ? await accountOf(env, given.install) : null;   // promo mode: no paid accounts, no offers
  // The offers to show (ids, euro prices, the list price), so the app never hard-codes a number. A trial account is Free until it pays.
  if (!account || account.status !== 'active' || account.plan !== 'pro') {
    // Credit from credit codes (shared/promo-credit.js): the install's own, whatever the plan; "N% left" as an account's.
    const held = await installCredit(env, given.install), had = held?.credit_added_micro > 0, left = had ? percentOf(held) : 0;
    // Pro by a promo code (shared/promo.js): no credit of its own, until the code's end date or its revoke; a credit code adds the install's.
    if (await promoActive(env, given.install)) return Response.json({ok: true, plan: 'pro', package: 'pro', mode: env.PRO_PLAN, hasCredit: had, creditPercent: left, warn: had ? warnOf(left) : null, devices: DEVICES_PER_ACCOUNT, offers: planOn(env) ? OFFERS : [], source: 'promo'});
    return Response.json({ok: true, plan: 'free', mode: env.PRO_PLAN, offers: planOn(env) ? OFFERS : [], ...(had ? {credit: {percent: left, warn: warnOf(left)}} : {})});
  }
  // A Pro account that never had credit (the €9 package) has no bar and no "used up" warning.
  const hasCredit = account.credit_added_micro > 0, percent = percentOf(account);
  return Response.json({ok: true, plan: 'pro', package: await packageOf(env, account), mode: env.PRO_PLAN, hasCredit, creditPercent: percent, warn: hasCredit ? warnOf(percent) : null, devices: DEVICES_PER_ACCOUNT, offers: OFFERS});
}
