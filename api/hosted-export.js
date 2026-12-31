// "Download my data" for Always on: what our servers keep for the account, as one JSON file.
// Design: POST /api/hosted/export/start mails a 6-digit code, POST /api/hosted/export {code} hands the file over. Both need the install key and the computer's own secret, whatever PROOF_GATE says.
// The code goes to a confirmed address only, and not to one a recent change brought (shared/address-history.js). HOSTED_EXPORT = "off", "on", or one account's id (the owner opens it for that account).
// Invariants: EXPORTS_PER_DAY files a day; a proof or a count that cannot be read lets nothing out; nothing of the file is logged; keys and connections are never in it. Guard: test/unit/api/hosted-export.test.js.
import {waiting as gmailWaiting} from './hosted-gmail.js';
import {issue, redeem, CODE_MINUTES} from '../shared/address-codes.js';
import {provenAddress} from '../shared/address-history.js';
import {hostedOn, installOf} from '../shared/hosted.js';
import {read} from '../shared/hosted-storage.js';
import {proofOf} from '../shared/install-proof.js';
import {computerOf} from '../shared/install-names.js';
import {readAccount} from '../shared/pro.js';

export const EXPORTS_PER_DAY = 5;
export const EXPORT_PAUSED = 'This download is paused for now. Write to us with Send feedback and we will e-mail you your data.';
const WRITE_TO_US = 'Write to us with Send feedback.';
export const WORDS = {
  update: [403, 'update', `Update Jobadabra, then try the download again. If it still fails, write to us with Send feedback.`],
  register: [403, 'register', `Update Jobadabra, then try the download again. If it still fails, write to us with Send feedback.`],
  other: [403, 'other-computer', `We cannot confirm that this computer is yours. ${WRITE_TO_US}`],
  paused: [503, 'paused', EXPORT_PAUSED],
  later: [503, 'later', 'That did not work just now. Try again in a minute.'],
  address: [409, 'no-address', `Your account has no confirmed e-mail address to send a code to. ${WRITE_TO_US}`],
  unsure: [409, 'no-address', `We cannot send a code to your e-mail address yet. ${WRITE_TO_US}`],
  wait: [429, 'wait', 'We sent you several codes today. Try again tomorrow.'],
  locked: [429, 'locked', 'Too many wrong codes. Try again tomorrow.'],
  wrong: [400, 'wrong-code', 'That code is not right.'],
  expired: [400, 'expired-code', 'That code no longer works. Ask for a new one.'],
  day: [429, 'day-limit', 'You downloaded your data several times today. Try again tomorrow.']};
const json = (status, body) => Response.json(body, {status, headers: {'cache-control': 'no-store'}});
const refuse = name => { const [status, code, error] = WORDS[name]; return json(status, {ok: false, code, error}); };
const openFor = (env, account) => env.HOSTED_EXPORT === 'on' || env.HOSTED_EXPORT === account;

/** What an app without the code step gets (GET /api/hosted/export): a sentence it shows as it is. */
export const oldDownload = (env, account) => (openFor(env, account.id) ? refuse('update') : refuse('paused'));

/** -> {install, account, body} or {answer}: the switch, the account and the computer's proof, the same for both steps. */
async function asking(request, env) {
  if (!hostedOn(env)) return {answer: new Response('Not found', {status: 404})};
  if (request.method !== 'POST') return {answer: json(405, {ok: false})};
  const install = await installOf(request, env);
  let account;
  try { account = install && await readAccount(env, install); } catch { return {answer: refuse('later')}; }
  if (!account) return {answer: json(401, {ok: false, error: 'unauthorized'})};
  if (!openFor(env, account.id)) return {answer: refuse('paused')};
  const {state} = await proofOf(request, env);
  if (state !== 'proven') return {answer: refuse({unregistered: 'register', missing: 'register', wrong: 'other'}[state] || 'later')};
  return {install, account, body: await request.json().catch(() => ({})) || {}};
}

/** Where the code goes: -> {addr, email} or {none}. An account the owner opened by name was checked by the owner, so its confirmed address is taken as it is. */
async function addressOf(env, account, now) {
  if (env.HOSTED_EXPORT === account.id) return account.email && account.email_confirmed_at ? {addr: account.email_hash, email: account.email} : {none: 'no-address'};
  try { return await provenAddress(env, account, now); } catch (error) { console.error(`export address not read: ${error.message}`); return {none: 'later'}; }
}
const NO_ADDRESS = {'no-address': 'address', unknown: 'unsure', later: 'later'};

const dayKey = (account, now) => `hosted-export:${account}:${now.toISOString().slice(0, 10)}`;
const usedToday = async (env, account, now) => (env.WAITLIST ? Number(await env.WAITLIST.get(dayKey(account, now))) || 0 : null);

/** POST /api/hosted/export/start {language?} -> {ok, minutes, to}: a code is on its way to `to` (shortened). */
export async function start(request, env, now = new Date()) {
  const {answer, install, account, body} = await asking(request, env);
  if (answer) return answer;
  const used = await usedToday(env, account.id, now);
  if (used === null) return refuse('later');
  if (used >= EXPORTS_PER_DAY) return refuse('day');
  const to = await addressOf(env, account, now);
  if (to.none) return refuse(NO_ADDRESS[to.none]);
  const sent = await issue(env, {...to, purpose: 'export', install, bound: account.id, template: 'export-code', locale: body.language}, now);
  if (!sent.ok) return refuse({rate: 'wait', locked: 'locked'}[sent.reason] || 'later');
  return json(200, {ok: true, minutes: CODE_MINUTES, to: to.email.replace(/^(.)[^@]*/, '$1***')});
}

/** POST /api/hosted/export {code} -> {ok, ...the data, notIncluded}, as a file. */
export async function take(request, env, now = new Date()) {
  const {answer, install, account, body} = await asking(request, env);
  if (answer) return answer;
  const used = await usedToday(env, account.id, now);
  if (used === null) return refuse('later');
  if (used >= EXPORTS_PER_DAY) return refuse('day');
  const to = await addressOf(env, account, now);
  if (to.none) return refuse(NO_ADDRESS[to.none]);
  const said = await redeem(env, {addr: to.addr, purpose: 'export', install, bound: account.id, code: body.code}, now);
  if (said !== 'ok') return refuse(said);
  await env.WAITLIST.put(dayKey(account.id, now), String(used + 1), {expirationTtl: 2 * 86400});
  return new Response(JSON.stringify({ok: true, ...await held(env, account, now), notIncluded: NOT_INCLUDED}, null, 1),
    {headers: {'content-type': 'application/json', 'cache-control': 'no-store', 'content-disposition': 'attachment; filename="jobadabra-hosted-data.json"'}});
}

export const NOT_INCLUDED = [
  {what: 'Your Telegram bot key and your Gmail connection', why: 'They are keys that open your other accounts. They are never sent back.'},
  {what: 'The copy of your lists for your iPhone', why: 'It is locked with a key only your computer and phone have. We cannot open it.'},
  {what: 'Payments, the record of e-mails we sent, technical reports and the daily list', why: 'They are not part of Always on. Ask us and we send them.'},
  {what: 'A copy of your account on our servers, if you agreed to one', why: 'It is kept apart from Always on. Ask us and we send it.'},
];

/** Everything Always on keeps for the account: the search's files, what it found, when it runs, restores, waiting mail and the facts from job e-mails not yet collected. */
async function held(env, account, now) {
  const rows = async sql => (await env.STATS.prepare(sql).bind(account.id).all().catch(error => { if (/no such table/i.test(error.message)) return {results: []}; throw error; })).results || [];
  const bytes = env.HOSTED_STATE ? await read(env, account.id, 'state.tgz') : null;
  const config = env.HOSTED_STATE ? await read(env, account.id, 'config.json') : null;
  let state = '';
  for (let at = 0; bytes && at < bytes.length; at += 0x8000) state += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  const computers = await rows('SELECT install, added_at, last_seen FROM pro_devices WHERE account = ? ORDER BY added_at');
  return {
    email: account.email,
    computers: await Promise.all(computers.map(async row => ({name: await computerOf(env, row.install), added_at: row.added_at, last_seen: row.last_seen}))),
    inbox: (await rows('SELECT job, payload, at FROM hosted_inbox WHERE account = ? ORDER BY id')).map(row => ({job: row.job, at: row.at, ...JSON.parse(row.payload)})),
    config: config ? JSON.parse(new TextDecoder().decode(config)) : null,
    stateTgzBase64: bytes ? btoa(state) : null,
    mailsNotSentYet: await rows('SELECT at, subject, text FROM mail_held WHERE account = ? ORDER BY id'),
    schedule: (await rows('SELECT state, pause_reason, freq_hours, next_run_at, last_seen_at, created_at FROM hosted_schedules WHERE account = ?'))[0] || null,
    runs: await rows('SELECT slot, started_at, finished_at FROM hosted_runs WHERE account = ? ORDER BY started_at'),
    restores: await rows('SELECT at, taken_at FROM hosted_restores WHERE account = ? ORDER BY at'),
    emails: env.HOSTED_STATE ? await gmailWaiting(env, account.id, now) || [] : [],
  };
}
