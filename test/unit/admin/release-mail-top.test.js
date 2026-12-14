// The release mail's top changes (shared/mail-release.js highlightsOf) and one change per title across a stable window (admin/release-mail.js stableWindow):
// owner, 12 Nov 2026, on the 0.9.23 mail ("hard to read", "not welcoming", "Faster job searches" twice). Fake D1/KV and sender; no real address.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {releaseData, releaseRoute, resendHeld, draft} from '../../../admin/release-mail.js';
import {releaseView} from '../../../admin/release-mail-page.js';
import {addrOf, compose} from '../../../shared/mail.js';
import {highlightsOf} from '../../../shared/mail-release.js';
import {now, setup, WEB} from './release-mail-fixture.js';

test('a change a beta and the stable both name shows once, with the newest text (owner, 12 Nov 2026: "Faster job searches" twice in the 0.9.23 mail)', async () => {
  const {e} = setup();
  e.STATS.db.exec('DELETE FROM changelog_entries');
  const add = (version, channel, items) => e.STATS.db.prepare('INSERT INTO changelog_entries (version,date,channel,hidden,body,at) VALUES (?,?,?,0,?,?)')
    .run(version, '2026-11-12', channel, JSON.stringify([{kind: 'improvements', items}]), 'x');
  add('0.9.21', 'stable', [{emoji: '🔎', lead: 'Find nearby jobs first', text: 'Older stable.'}]);
  add('0.9.22', 'beta', [{emoji: '⚡', lead: 'Faster job searches', text: 'Find jobs gets known-location results sooner.'}, {emoji: '📍', lead: 'More precise locations', text: 'Keeps your town.'}]);
  add('0.9.23', 'stable', [{emoji: '🔎', lead: 'faster job searches.', text: 'Find jobs starts checking job boards right away.'}]);
  const data = await releaseData(e, {version: '0.9.23'});
  assert.deepEqual(data.sections.map(section => [section.version, section.title, section.emoji]), [['0.9.22', 'More precise locations', '📍'], ['0.9.23', 'faster job searches.', '🔎']]);
  assert.equal(data.sections[1].text, 'Find jobs starts checking job boards right away.', 'the newest version\'s text is the one kept');
  const {html, text} = compose('release', data);
  assert.equal(html.match(/aster job searches/g).length, 1);
  assert.equal(text.match(/aster job searches/g).length, 1);
});

test('the top changes lead with the newest version, also when an older one had no new feature (14 Dec 2026: the 0.9.55 preview began with 0.9.53)', async () => {
  const {e} = setup();
  e.STATS.db.exec('DELETE FROM changelog_entries');
  const add = (version, channel, body) => e.STATS.db.prepare('INSERT INTO changelog_entries (version,date,channel,hidden,body,at) VALUES (?,?,?,0,?,?)').run(version, '2026-12-14', channel, JSON.stringify(body), 'x');
  const group = (kind, ...leads) => ({kind, items: leads.map(lead => ({emoji: '✨', lead, text: `${lead}.`}))});
  add('0.9.8', 'stable', [group('features', 'Older stable')]);
  add('0.9.9', 'beta', [group('improvements', 'Applying overview', 'Extension updates')]);
  add('0.9.10', 'stable', [group('features', 'More AI choices', 'Apply on a schedule'), group('improvements', 'Faster searches')]);
  const {sections} = await releaseData(e, {version: '0.9.10'});
  assert.deepEqual(highlightsOf(sections).map(section => section.title), ['More AI choices', 'Applying overview', 'Apply on a schedule']);
  const {text} = compose('release', {version: '0.9.10', sections});
  assert.ok(text.indexOf('Faster searches') < text.indexOf('Extension updates'), 'the rest too: newest version first');
});

test('the owner ticks up to three top changes on the review page; the mail and its test show them first; none ticked is the automatic pick', async () => {
  const {e, sent} = setup({STATS_API_KEY: 'owner-key', STATS_KEY: 'stats-key'});
  await draft(e, '0.8.42', now, {send: false});
  const headers = {Authorization: 'Bearer owner-key', Origin: 'https://www.jobadabra.top'};
  const page = async () => (await releaseView(new Request('https://www.jobadabra.top/admin/growth/email?release=0.8.42', {headers}), e)).text();
  const ticked = html => [...html.matchAll(/name="top" value="([^"]+)" checked/g)].map(found => found[1]);
  assert.deepEqual(ticked(await page()), ['features|Faster jobs', 'features|Calendar'], 'the automatic pick is ticked; a fix is not');
  const post = top => releaseView(new Request('https://www.jobadabra.top/admin/growth/email?release=0.8.42', {method: 'POST', headers, body: new URLSearchParams([['action', 'highlights'], ...top.map(title => ['top', title])])}), e);
  const saved = await post(['fixes|A fix', 'features|Calendar', 'features|Faster jobs', 'features|Extra']);
  assert.match(decodeURIComponent(saved.headers.get('Location')), /Top changes saved: A fix, Calendar, Faster jobs\./, 'at most three are kept');
  assert.deepEqual(ticked(await page()), ['features|Faster jobs', 'features|Calendar', 'fixes|A fix']);
  await releaseView(new Request('https://www.jobadabra.top/admin/growth/email?release=0.8.42', {method: 'POST', headers, body: new URLSearchParams({action: 'test', to: 'reviewer@example.com'})}), e);
  assert.ok(sent[0].html.indexOf('A fix') < sent[0].html.indexOf('Open Jobadabra App'), 'the test mail shows the ticked fix first');
  await post([]);
  assert.deepEqual(ticked(await page()), ['features|Faster jobs', 'features|Calendar'], 'none ticked: back to the automatic pick');
  const stranger = await releaseView(new Request('https://www.jobadabra.top/admin/growth/email?release=0.8.42', {method: 'POST', headers: {Origin: 'https://www.jobadabra.top'}, body: new URLSearchParams({action: 'highlights', top: 'A fix'})}), e);
  assert.equal(stranger.status, 404);
  assert.equal(JSON.parse(e.STATS.db.prepare("SELECT data FROM release_mail WHERE version='0.8.42'").get().data).highlights.length, 0);
});

test('people the old weekly limit held back can get the sent release once: never a person who has it, who stopped it, or who joined later (owner, 14 Dec 2026: "resend the email to all those people")', async () => {
  const {e, sent} = setup({STATS_API_KEY: 'owner-key', STATS_KEY: 'stats-key'});
  await draft(e, '0.8.42', now, {send: false});
  e.STATS.db.exec("UPDATE release_mail SET status = 'sent', sent_count = 1");
  const log = async (email, status) => e.STATS.db.prepare("INSERT INTO mail_log (at, addr, list, template, status) VALUES (?, ?, 'releases', 'release', ?)").run(now.toISOString(), await addrOf(email), status);
  for (const name of ['has', 'held', 'stopped', 'later']) await e.WAITLIST.put(`signup:${name}@example.com`, WEB);
  await log('has@example.com', 'sent'); await log('held@example.com', 'week_cap'); await log('stopped@example.com', 'week_cap');
  e.STATS.db.prepare("INSERT INTO mail_off (addr, list, reason, at) VALUES (?, 'releases', 'unsubscribe', 'x')").run(await addrOf('stopped@example.com'));
  const call = async query => (await releaseRoute(new Request(`https://www.jobadabra.top/admin/mail/release?version=0.8.42${query}`, {method: 'POST', headers: {Authorization: 'Bearer owner-key'}}), e)).json();
  assert.equal((await call('')).held, 1, 'the count to check first');
  assert.equal(sent.length, 0, 'and looking sends nothing');
  assert.deepEqual(await Promise.all([call('&resend=1'), call('&resend=1')]).then(all => all.reduce((n, one) => n + one.sent, 0)), 1, 'two presses at once: one mail');
  assert.deepEqual(sent.map(mail => mail.to), ['held@example.com']);
  assert.equal((await call('&resend=1')).sent, 0);
  assert.equal((await call('')).sent, 2, 'the release now counts both people');
  e.MARKETING_MAIL = 'off';
  assert.deepEqual(await call('&resend=1'), {off: true});
});

test('a resend the provider fails keeps the person held, and the next one delivers once (Claude review on #742)', async () => {
  const {e, sent} = setup(), deliver = e.EMAIL.send;
  await draft(e, '0.8.42', now, {send: false});
  e.STATS.db.exec("UPDATE release_mail SET status = 'sent'");
  await e.WAITLIST.put('signup:held@example.com', WEB);
  e.STATS.db.prepare("INSERT INTO mail_log (at, addr, list, template, status) VALUES (?, ?, 'releases', 'release', 'week_cap')").run(now.toISOString(), await addrOf('held@example.com'));
  e.EMAIL.send = async () => { throw new Error('provider down'); };
  assert.deepEqual(await resendHeld(e, '0.8.42', {now}), {sent: 0, skipped: 1});
  e.EMAIL.send = deliver;
  assert.deepEqual(await resendHeld(e, '0.8.42', {now}), {sent: 1, skipped: 0});
  assert.deepEqual(await resendHeld(e, '0.8.42', {now}), {sent: 0, skipped: 0}, 'and never again');
  assert.equal(sent.length, 1);
});
