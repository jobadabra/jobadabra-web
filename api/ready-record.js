// What the lock and our server's own Send share about the one Send record (shared/store/send-record.js): whether it is on for an account, how a job is named there, and the Sends made before the switch. Used by api/ready-lock.js and api/ready-server-claim.js.
import {PRESS_MS, WORDS, answerPress, pressEnded, pressedAnyway, pressesOf} from '../shared/store/send-record.js';

// The one Send record (shared/store/send-record.js), asked by account and job beside the lock above. Why (1 Jan 2027, the move's rehearsal): the lock is one per install, so two computers of one account with
// their own install numbers could both send a job. SEND_RECORD: "off", "owner" (STORE_OWNER_ACCOUNT) or "on". Apps as old as 0.9.112 send only a job code; newer ones also the link key, a second name.
// Known: one job under two unrelated addresses, with no link key in common, is two jobs. Guard: test/unit/api/ready/ready-lock-record.test.js.
export const recordOn = (env, account) => !!account && (env.SEND_RECORD === 'on' || (env.SEND_RECORD === 'owner' && account === env.STORE_OWNER_ACCOUNT));
const hexOf = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(byte => byte.toString(16).padStart(2, '0')).join('');
export const namesOf = async (job, urlKey) => [`code:${job}`, ...(urlKey ? [`link:${await hexOf(String(urlKey))}`] : [])];
export const chromePress = job => `chrome-${job}`.replace(/[^\w:-]/g, '_').padEnd(8, '_').slice(0, 80);
export const REFUSED = {sent: {state: 'submitted', ended: ''}, open: {state: 'unknown', ended: ''}, not_sent: {state: 'not_submitted', ended: 'person_not_sent'}};   // in the words apps already read

export const deviceOfInstall = async install => `computer:app:${(await hexOf(install)).slice(0, 32)}`;
/**
 * What the lock knows of this job on the account's OTHER computers and the record does not yet (a Send made before the switch), written into the record before anything is asked or answered: confirmed = sent,
 * their "No" = only their own press, anything not proven = open. Said again it adds nothing. Why (1 Jan 2027, the Coordinator on #946): on the day of the switch the record is empty.
 */
export async function carryOver(env, account, install, job, names, now, own = null) {   // own: our server's attempt about to ask, noted by the lock already
  const {results} = await env.STATS.prepare('SELECT a.install, a.attempt, a.state, a.ended, a.at, (SELECT until FROM ready_locks l WHERE l.install = a.install AND l.job = a.job) AS held FROM ready_attempts a JOIN pro_devices d ON d.install = a.install WHERE d.account = ? AND a.job = ? AND a.install != ?').bind(account, job, install).all();
  if (!results.length) return;
  const known = new Set((await pressesOf(env, account, names)).map(row => row.press));
  for (const row of results) {
    const press = String(row.attempt).replace(/[^\w:-]/g, '_').padEnd(8, '_').slice(0, 80);
    if (known.has(press) || press === own || row.ended === 'not_taken') continue;
    const said = {press, names, device: await deviceOfInstall(row.install)};
    if (row.state === 'submitted') { await pressEnded(env, account, {...said, how: 'sent'}, now); continue; }
    // Why (#946 review): a Send with no word yet may be going out this minute. It keeps its time, so a "No" from another computer is refused until it can no longer be on its way.
    const live = !row.state && !row.ended ? [new Date((Date.parse(row.at) || now.getTime()) + PRESS_MS).toISOString(), row.held || ''].sort().at(-1) : '';
    await pressedAnyway(env, account, {...said, until: live}, now);
    if (live > now.toISOString()) continue;
    await pressEnded(env, account, {...said, how: WORDS.includes(row.ended) ? row.ended : 'no_word'}, now);
    if (row.state === 'not_submitted') await answerPress(env, account, {press, sent: false}, now);
  }
}
