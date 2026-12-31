// What an install calls itself (profile name, computer name), and the one line "From <profile> on <computer>" a mail carries when its address has two or more installs.
// Why (13 Dec 2026, owner): "It could be a combination of Profile name … on Igor's MacBook … But this should be shown only in case of 2 [installs on one] email address".
// Every read and write survives a missing table (a failed migration only warns in site.yml): the mail then goes without a name, never not at all. Guard: test/unit/api/two-profiles.test.js.
import {digestOf} from './guard.js';
import {mailText} from './mail-copy.js';

const MAX = 120;
// One plain line: a name is the person's own text, but it is printed in a mail, so no markup, no line break and no link.
const plain = value => (typeof value === 'string' ? value.replace(/<[^>]*>/g, '').replace(/[a-z]+:\/\/\S*/gi, '').replace(/[<>\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX).trim() : '');

/** Keeps the names an app sent with its address, language or code; a body without names changes nothing. Never throws. */
export async function keepNames(env, install, body, now = new Date()) {
  const profile = plain(body?.profile), computer = plain(body?.computer);
  if (!profile && !computer) return;
  await env.STATS.prepare('INSERT INTO install_names (install, profile, computer, at) VALUES (?, ?, ?, ?) ON CONFLICT (install) DO UPDATE SET profile = excluded.profile, computer = excluded.computer, at = excluded.at')
    .bind(install, profile, computer, now.toISOString()).run().catch(error => console.error(`install names: ${error.message}`));
}

const namesOf = async (env, install) => await env.STATS.prepare('SELECT profile, computer FROM install_names WHERE install = ?').bind(install).first().catch(() => null) || {profile: '', computer: ''};

/** What `install` calls its computer, '' when it never said. Never throws. */
export const computerOf = async (env, install) => (await namesOf(env, install)).computer || '';

/** The line for a mail of `install`: '' when its address has no other install, or when it never said its names. Never throws. */
export async function sourceLine(env, install, locale) {
  if (!install) return '';
  const row = await env.STATS.prepare('SELECT COUNT(*) AS n FROM pro_devices WHERE account = (SELECT account FROM pro_devices WHERE install = ?)').bind(install).first().catch(() => null);
  if (!(row?.n > 1)) return '';
  const {profile, computer} = await namesOf(env, install);
  if (profile && computer) return mailText(locale, 'mailFrom', {profile, computer});
  return profile || computer ? mailText(locale, 'mailFromOne', {name: profile || computer}) : '';
}

/** The installs on `account` but `own`, as a window may show them, oldest first: {id, profile, computer, lastSeen, install}. `id` is a digest; a caller never answers `install`. */
export async function otherInstalls(env, account, own) {
  const rows = (await env.STATS.prepare(`SELECT d.install AS install, COALESCE(MAX(t.at), d.last_seen) AS seen FROM pro_devices d LEFT JOIN telemetry t ON t.install = d.install AND t.kind = 'health'
    WHERE d.account = ? AND d.install != ? GROUP BY d.install ORDER BY d.added_at`).bind(account, own).all()).results || [];
  return Promise.all(rows.map(async row => ({id: await digestOf(row.install), ...await namesOf(env, row.install), lastSeen: row.seen, install: row.install})));
}

/** Deletes what `install` is called: an install that is off its address has no mail to name. Never throws. */
export const forgetNames = (env, install) => env.STATS.prepare('DELETE FROM install_names WHERE install = ?').bind(install).run().catch(() => {});

/** Remembers that `install` was taken off `account` (api/hosted-state.js: its "delete" is not told that nothing is held). */
export const markRemoved = (env, account, install, now = new Date()) => env.STATS.prepare('INSERT INTO removed_installs (install, account, at) VALUES (?, ?, ?) ON CONFLICT (install) DO UPDATE SET account = excluded.account, at = excluded.at')
  .bind(install, account, now.toISOString()).run().catch(error => console.error(`removal not noted: ${error.message}`));   // a migration not applied yet never stops a removal

/** Whether `install` was ever taken off an account that still holds its data. A missing table is no; any other failure throws. */
export const wasRemoved = async (env, install) => !!(await env.STATS.prepare('SELECT account FROM removed_installs WHERE install = ?').bind(install).first()
  .catch(error => { if (/no such table/i.test(error.message)) return null; throw error; }));

/** Takes `install` off `account`: it gets and sends no more mail of that address; its waiting mails and its names go too. */
export async function dropInstall(env, account, install) {
  await env.STATS.prepare('DELETE FROM pro_devices WHERE account = ? AND install = ?').bind(account, install).run();
  await env.STATS.prepare('DELETE FROM mail_held WHERE account = ? AND install = ?').bind(account, install).run().catch(() => {});   // no column yet: those mails go out with the digest, as before
  await env.STATS.prepare('DELETE FROM daily_lists WHERE install = ?').bind(install).run().catch(() => {});
  await forgetNames(env, install);
  await markRemoved(env, account, install);
}
