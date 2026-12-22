// The "What's new" mail at a stable release (spec docs/superpowers/specs/2026-10-28-release-mail-design.md). The stable promotion calls POST /release-mail/draft {version}
// (Bearer SELFHEAL_PUBLISH_KEY): the site builds a draft from changelog entries since the previous stable through that version and keeps it in release_mail, once per version, and sends it at once when MARKETING_MAIL is on (owner, 8 Dec 2026: no review step), except a long release, which waits for its approved summary (heldFor). A draft left unsent (MARKETING_MAIL off, the rule stopped) can still be sent by hand
// (POST /admin/mail/release?version=X, Bearer: counts and shows the draft; &headline=... edits it; &send=1 sends it). It goes to every address with a yes (a tick or the waitlist: shared/mail.js saidYes) that has not turned product news off
// (shared/mail.js mailAllowed does the check per address), and a version is claimed for sending once, so a second click or a second promotion mails nobody twice. Guard: test/unit/admin/release-mail.test.js.
import {equal} from '../shared/guard.js';
import {isOwner} from '../shared/auth.js';
import {addrOf, send} from '../shared/mail.js';
import {ruleRefusal} from '../shared/mail-registry.js';
import {alertOwner} from '../shared/notify-send.js';
import {releaseMailCard, releaseMailSentCard} from '../shared/owner-cards.js';
import {SITE} from '../shared/mail-frame.js';
import {newestFirst} from './changelog.js';
import {audienceRows} from './email-audience.js';

const VERSION = /^\d+\.\d+\.\d+$/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// Why (5 Nov 2026, owner): release emails mirror the changelog, including fixes.
const KINDS = ['features', 'improvements', 'fixes'];
const monthOf = date => { const [year, month] = String(date || '').split('-').map(Number); return `${MONTHS[(month || 1) - 1]} ${year}`; };
const json = (body, status = 200) => Response.json(body, {status, headers: {'Cache-Control': 'no-store'}});
const notFound = () => new Response('Not found', {status: 404});

/** Builds the complete release email from changelog groups, preserving each change's kind. */
export function dataFrom({version, date, groups = []}) {
  const items = KINDS.flatMap(kind => groups.filter(group => group.kind === kind).flatMap(group => (group.items || []).map(item => ({...item, kind, version: group.version}))));
  if (!items.length) return null;
  // emoji and version feed the mail's top changes (shared/mail-release.js highlightsOf).
  const sections = items.map(item => ({kind: item.kind, title: item.lead, text: item.text, ...(item.emoji && {emoji: item.emoji}), ...(item.version && {version: item.version})}));
  return {version, month: monthOf(date), headline: items[0].text.replace(/\.$/, ''), sections, updateUrl: `${SITE}/download`};
}

// A stable that gathers more than this many changes is told by topic (owner, 22 Dec 2026, "Yes, build it (Recommended)"; 0.9.97 went out with 182 single lines).
export const LONG_RELEASE = 12;
/** Why this mail must wait, or null: a long release goes out only with its approved summary, never with the old top three. */
export const heldFor = data => (data.sections.length > LONG_RELEASE && !data.summary?.approved ? 'no approved summary yet for this long release' : null);

/** Selects the latest published stable changelog version using numeric version order. */
export async function latestStableVersion(env) {
  const {results = []} = await env.STATS.prepare("SELECT version FROM changelog_entries WHERE channel = 'stable'").all();
  return newestFirst(results.filter(row => VERSION.test(row.version)))[0]?.version || null;
}

/** Builds a stable-to-stable window; hidden stable releases still bound the interval. */
async function stableWindow(env, version) {
  const {results = []} = await env.STATS.prepare('SELECT version, date, channel, hidden, body FROM changelog_entries').all();
  return windowOf(results, version);
}

/** The same window from rows already read: the website's version pages share it (admin/changelog-page.js). Null for a version that is not a stored stable. */
export function windowOf(results, version) {
  const ordered = newestFirst(results.filter(row => VERSION.test(row.version) && ['stable', 'beta'].includes(row.channel)));
  const at = ordered.findIndex(row => row.version === version);
  if (at < 0 || ordered[at].channel !== 'stable') return null;
  const previous = ordered.findIndex((row, index) => index > at && row.channel === 'stable');
  const between = ordered.slice(at, previous < 0 ? undefined : previous).filter(row => !row.hidden);
  // One change per kind and title, the newest version's text: betas often rework one area, each with the same title ("Faster job searches" in 0.9.22 and 0.9.23).
  // Why (owner, 12 Nov 2026, on the 0.9.23 mail showing that title twice): the mail tells what changed since the last stable, once per change, as it is now.
  const seen = new Set(), groups = [];
  for (const row of between) {   // newest first, so the newest text is the one kept; the groups end up oldest version first, as before
    const mine = JSON.parse(row.body).map(group => ({...group, version: row.version, items: (group.items || []).filter(item => {
      const key = JSON.stringify([group.kind, String(item.lead || '').trim().replace(/[.!?]$/, '').toLowerCase()]);
      if (seen.has(key)) return false;
      seen.add(key); return true;
    })})).filter(group => group.items.length);
    groups.unshift(...mine);
  }
  return {...ordered[at], groups, previousStable: previous < 0 ? null : ordered[previous].version};
}

/** Uses the same stable window for preview, test and broadcast, including existing drafts. */
export async function releaseData(env, data, {status = 'draft'} = {}) {
  const window = await stableWindow(env, data.version);
  if (!window) return null;
  if (status === 'sending' || status === 'sent') return data;
  return mailData(window, data);
}

/** What the mail says for a window: its changes as they are stored now, with what the saved mail added (picks, introduction, pictures). */
export function mailData(window, data) {
  const fresh = dataFrom(window);
  return {...data, ...fresh, version: window.version, month: fresh?.month || monthOf(window.date), previousStable: window.previousStable,
    sections: (fresh?.sections || []).map(section => ({...data.sections?.find(saved => saved.title === section.title && saved.text === section.text), ...section}))};
}

// Everyone What's new reaches (shared/mail-lists.js), once each. send() judges each address again at sending.
export const audience = async env => (await audienceRows(env)).filter(row => row.releases).map(row => row.email);

// Called by the promotion (a long release waits, see heldFor): only a stable version may draft its complete stable-to-stable window once. -> {drafted} | {exists} | {empty: nothing a user would notice}
export async function draft(env, version, now = new Date(), {fetch: doFetch, send: auto = true} = {}) {
  if (!VERSION.test(version || '')) return {error: 'bad version'};
  const data = await releaseData(env, {version});
  if (!data) return {refused: 'not stable'};
  if (await env.STATS.prepare('SELECT 1 AS x FROM release_mail WHERE version = ?').bind(version).first()) return {exists: true};
  if (!data.sections.length) return {empty: true};
  const made = await env.STATS.prepare('INSERT INTO release_mail (version, data, created_at) VALUES (?, ?, ?) ON CONFLICT(version) DO NOTHING').bind(version, JSON.stringify(data), now.toISOString()).run();
  // Why (28 Oct 2026, owner: "I should get a telegram notification when a new release whats new email draft is prepared. With a link for me to open and check the email content and then ship it"): once, when the row is new.
  // Why (28 Oct 2026, mac-27; 5 Nov 2026, nt 2/4): the switchboard sends it (Marketing & Sales channel); until that bot is connected, or if it cannot deliver, the owner-only Brain bot the Worker already has (api/brain.js) as before.
  const token = env.BUILDLOG_TELEGRAM_TOKEN || env.BRAIN_BOT_TOKEN, chat = env.BUILDLOG_TELEGRAM_CHAT || env.BRAIN_CHAT_ID;
  // Why (8 Dec 2026, owner: "Make the What's new email to be sent automatically, without approval/review manual action"): a new draft is sent at once to everyone
  // it reaches, through sendAll's own checks (stable, has changes, the Admin → E-mail → Mails rule on, claimed once). MARKETING_MAIL off keeps it a draft for a hand send.
  const sending = made.meta?.changes && auto && env.MARKETING_MAIL === 'on';
  // A throw (D1, the provider) still tells the owner, with the reason (Gitar on web #683); a half-sent row stays 'sending' and the tick finishes it.
  const result = sending ? await sendAll(env, version, {now}).catch(error => ({refused: `sending failed: ${error.message}`})) : null;
  if (made.meta?.changes) {
    const message = result ? releaseMailSentCard({version, headline: data.headline, ...result}) : releaseMailCard({version, headline: data.headline});
    const told = await alertOwner(env, 'release-mail-draft', {text: message.text, html: true,
      legacy: token && chat ? {token, chat} : null, ...(doFetch && {fetcher: doFetch})}).catch(error => ({sent: false, why: error.message}));
    if (!told.sent && told.via !== 'switchboard') console.error(`release mail ${version}: owner not told (${told.why})`);
  }
  return result ? {drafted: true, ...result} : {drafted: true};
}

export async function ingest(request, env) {
  const key = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (request.method !== 'POST' || !env.SELFHEAL_PUBLISH_KEY || !equal(key, env.SELFHEAL_PUBLISH_KEY)) return notFound();
  const body = await request.json().catch(() => ({}));
  return json(await draft(env, String(body.version || '')));
}

// Why (8 Dec 2026, Gitar on web #683): a stable release now sends on its own inside the promotion's request, so one call mails at most BATCH addresses and
// leaves the row 'sending'; the Worker's 5-minute tick (resumeSending) mails the next BATCH until everyone is reached. An address already in mail_log for
// 'release' since the draft was made is never mailed again, so a resumed or repeated run reaches each person once.
export const BATCH = 40;
// Sends only a stable release to the audience, less the stopped. Eligibility and content are checked before the one-time claim (draft -> sending), so no second run can start.
/** Mails the next BATCH of a release: claims a draft first, or resumes a 'sending' one. -> {sent, skipped[, more]} | {refused}. */
export async function sendAll(env, version, {now = new Date(), batch = BATCH} = {}) {
  const row = await env.STATS.prepare('SELECT data, status, created_at FROM release_mail WHERE version = ?').bind(version).first();
  if (!row || !['draft', 'sending'].includes(row.status)) return {refused: 'not a draft'};
  let data = JSON.parse(row.data);
  // Why (review of hr-29; Gitar on web #683): checked before every batch, the claim and each resume, so a stopped (or unreadable) rule pauses the send with the row as it is
  // ('draft' or 'sending'), and it goes on once turned back on; the refusals send() would log never mark the rest as done.
  const ruled = await ruleRefusal(env, 'release');
  if (ruled) return {refused: ruled === 'rule_off' ? 'stopped in Admin → E-mail → Mails' : 'the mail rules could not be read; try again'};
  if (row.status === 'draft') {
    data = await releaseData(env, {...data, version});
    if (!data) return {refused: 'not stable'};
    if (!data.sections.length) return {refused: 'no changes'};
    if (heldFor(data)) return {refused: heldFor(data), held: true};
    const claim = await env.STATS.prepare("UPDATE release_mail SET status = 'sending', data = ? WHERE version = ? AND status = 'draft'").bind(JSON.stringify(data), version).run();
    if (!claim.meta?.changes) return {refused: 'not a draft'};
  }
  const done = new Set((await env.STATS.prepare("SELECT DISTINCT addr FROM mail_log WHERE template = 'release' AND at >= ?").bind(row.created_at).all()).results.map(r => r.addr));
  let sent = 0, skipped = 0, more = false;
  for (const email of await audience(env)) {
    if (done.has(await addrOf(email))) continue;
    if (sent + skipped >= batch) { more = true; break; }
    const result = await send(env, 'release', email, {...data, name: ''}, {now});
    if (result.ok) sent++; else skipped++;
  }
  if (more) return {sent, skipped, more};
  const total = await env.STATS.prepare("SELECT COUNT(DISTINCT addr) AS n FROM mail_log WHERE template = 'release' AND status = 'sent' AND at >= ?").bind(row.created_at).first();
  await env.STATS.prepare("UPDATE release_mail SET status = 'sent', sent_at = ?, sent_count = ? WHERE version = ?").bind(now.toISOString(), total?.n ?? sent, version).run();
  return {sent, skipped};
}

/** The 5-minute tick: the next BATCH of every release still 'sending'. Never throws. -> [{version, sent, skipped, more?}]. */
export async function resumeSending(env, now = new Date()) {
  const rows = (await env.STATS.prepare("SELECT version FROM release_mail WHERE status = 'sending'").all().catch(() => ({results: []}))).results || [];
  const out = [];
  for (const {version} of rows) out.push({version, ...(await sendAll(env, version, {now}).catch(error => ({refused: error.message})))});
  return out;
}

// The people a sent release never reached because of the weekly limit that ended on 14 Dec 2026: refused as 'week_cap', no mail of this release sent or on its way since (a failed try leaves them held), and What's new still on.
async function heldBack(env, row) {
  const logged = (await env.STATS.prepare("SELECT addr, MAX(status = 'week_cap') AND NOT MAX(status IN ('sent', 'claimed', 'week_cap_resent')) AS held FROM mail_log WHERE template = 'release' AND at >= ? GROUP BY addr").bind(row.created_at).all()).results;
  const held = new Set(logged.filter(one => one.held).map(one => one.addr)), out = [];
  for (const email of await audience(env)) if (held.has(await addrOf(email))) out.push(email);
  return out;
}

/**
 * Mails a sent release to the people the old weekly limit held back, once each, with the snapshot that was sent. -> {sent, skipped} | {refused}.
 * Why (owner, 14 Dec 2026: "remove the weekly limit and let's resend the email to all those people"): 0.9.55 reached 0 of 4. Each person is claimed by changing their refusal's status, so two presses at once mail nobody twice; a try that did not go out gives the claim back, so the next press tries again.
 */
export async function resendHeld(env, version, {now = new Date()} = {}) {
  const row = await env.STATS.prepare('SELECT data, status, created_at FROM release_mail WHERE version = ?').bind(version).first();
  if (row?.status !== 'sent') return {refused: 'not sent yet'};
  if (await ruleRefusal(env, 'release')) return {refused: 'stopped in Admin → E-mail → Mails, or the rules could not be read'};
  let sent = 0, skipped = 0;
  for (const email of await heldBack(env, row)) {
    const addr = await addrOf(email);
    const turn = (from, to) => env.STATS.prepare("UPDATE mail_log SET status = ? WHERE template = 'release' AND status = ? AND addr = ? AND at >= ?").bind(to, from, addr, row.created_at).run();
    if (!(await turn('week_cap', 'week_cap_resent')).meta?.changes) continue;
    const result = await send(env, 'release', email, {...JSON.parse(row.data), name: ''}, {now});
    if (result.ok) { sent++; continue; }
    skipped++;
    await turn('week_cap_resent', 'week_cap');   // send() answers ok whenever the mail left, so this person has none
  }
  if (sent) await env.STATS.prepare('UPDATE release_mail SET sent_count = sent_count + ? WHERE version = ?').bind(sent, version).run();
  return {sent, skipped};
}

// POST /admin/mail/release?version=X[&headline=...][&send=1 | &resend=1] (Bearer, owner). Needs MARKETING_MAIL = "on" to send; without them it shows the draft, the audience size and how many the old weekly limit held back.
export async function releaseRoute(request, env) {
  if (request.method !== 'POST' || !(await isOwner(request, env)) || !(request.headers.get('Authorization') || '').startsWith('Bearer ')) return notFound();
  const url = new URL(request.url), version = url.searchParams.get('version') || '';
  const row = await env.STATS.prepare('SELECT status, data, sent_count, created_at FROM release_mail WHERE version = ?').bind(version).first();
  if (!row) return json({error: 'no draft for this version'}, 404);
  const data = await releaseData(env, {...JSON.parse(row.data), version}, {status: row.status}), headline = url.searchParams.get('headline');
  if (!data) return json({refused: 'not stable'}, 409);
  if (headline && row.status === 'draft') {
    data.intro = headline.slice(0, 120); data.headline = data.intro;
    await env.STATS.prepare('UPDATE release_mail SET data = ? WHERE version = ?').bind(JSON.stringify(data), version).run();
  }
  if (url.searchParams.get('send') === '1') return env.MARKETING_MAIL === 'on' ? json(await sendAll(env, version)) : json({off: true}, 409);
  if (url.searchParams.get('resend') === '1') return env.MARKETING_MAIL === 'on' ? json(await resendHeld(env, version)) : json({off: true}, 409);
  return json({status: row.status, sent: row.sent_count, held: (await heldBack(env, row)).length, headline: data.headline, sections: data.sections.map(section => section.title), audience: (await audience(env)).length});
}
