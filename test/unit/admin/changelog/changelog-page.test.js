// One page per version (owner, 14 Dec 2026): /changelog/<version> shows what the What's new mail says, an unknown version is a 404 page, and the list gives each version its top three and full counts.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {releaseData} from '../../../../admin/release-mail.js';
import {releaseHtml, releaseText} from '../../../../shared/mail-release.js';
import worker from '../../../../workers/www/index.js';
import {d1} from '../release-mail-fixture.js';

const shell = readFileSync(new URL('../../../../web/public/changelog.html', import.meta.url), 'utf8');
const item = (n, kind) => ({emoji: '🔎', lead: `${kind} ${n}`, text: `What ${kind} ${n} does.`});
const groups = (features, improvements, fixes) => [['features', features], ['improvements', improvements], ['fixes', fixes]].filter(([, list]) => list.length).map(([kind, list]) => ({kind, items: list.map(n => item(n, kind))}));

// The shape of 0.9.55: the stable itself has 2 notes, the betas before it hold the rest.
function env() {
  const e = {STATS: d1(), STATS_SALT: 's', ASSETS: {fetch: async () => new Response(shell, {headers: {'Content-Type': 'text/html'}})}};
  const add = (version, channel, body, hidden = 0) => e.STATS.db.prepare('INSERT INTO changelog_entries (version, date, channel, hidden, body, at) VALUES (?, ?, ?, ?, ?, ?)').run(version, '2026-12-14', channel, hidden, JSON.stringify(body), 'x');
  add('0.9.52', 'stable', groups(['old'], [], []));
  add('0.9.53', 'beta', groups([], ['a', 'b', 'c'], []));
  add('0.9.54', 'beta', groups(['d', 'e', 'f'], ['g'], ['h', 'i']));
  add('0.9.55', 'stable', groups([], ['j', 'k'], []));
  add('0.9.56', 'beta', [], 1);
  return e;
}
const get = (e, path, init) => worker.fetch(new Request(`https://www.jobadabra.top${path}`, init), e, {});

test('a version page holds everything its mail holds, in the mail\'s order: greeting, top three, button, New, Also improved, Fixed, thanks', async () => {
  const e = env(), answer = await get(e, '/changelog/0.9.55'), html = await answer.text();
  assert.equal(answer.status, 200);
  const data = await releaseData(e, {version: '0.9.55'}), mail = releaseHtml({...data, highlights: []});
  assert.equal(data.sections.length, 11);
  const order = source => [...data.sections].map(section => section.text).sort((a, b) => source.indexOf(a) - source.indexOf(b));
  for (const section of data.sections) assert.ok(html.includes(section.text) && mail.includes(section.text), section.title);
  assert.deepEqual(order(html), order(mail));
  const at = ['Hi there', 'since version 0.9.52', 'class="rel-top"', 'href="/open?view=jobs"', '<strong>Update</strong>', '>New</h2>', '>Also improved</h2>', '>Fixed</h2>', 'Thank you for using Jobadabra'].map(part => html.indexOf(part));
  assert.ok(at.every((place, i) => place > (at[i - 1] ?? -1)), at.join(' '));
  assert.equal(html.match(/class="rel-tile"/g).length, 3);
  assert.doesNotMatch(html, /features old/, 'the stable before it is not told again');
});

test('the page wears the site\'s frame: its own title and address, styles that load one folder down, no list script', async () => {
  const html = await (await get(env(), '/changelog/0.9.55')).text();
  assert.match(html, /<base href="\/">/);
  assert.match(html, /<title>What(&#39;|')s new in version 0\.9\.55<\/title>/);
  assert.match(html, /rel="canonical" href="https:\/\/www\.jobadabra\.top\/changelog\/0\.9\.55"/);
  assert.match(html, /class="topnav/); assert.match(html, /class="site-foot"/);
  assert.doesNotMatch(html, /changelog\.js|id="release-list"/);
});

test('the owner\'s picks and introduction, saved with the mail, lead the page and the list too', async () => {
  const e = env();
  e.STATS.db.prepare("INSERT INTO release_mail (version, data, status, created_at) VALUES ('0.9.55', ?, 'sent', 'x')").run(JSON.stringify({version: '0.9.55', highlights: ['fixes|fixes h'], intro: 'A word from us.'}));
  const html = await (await get(e, '/changelog/0.9.55')).text();
  assert.match(html, /A word from us\./);
  assert.match(html, /<ul class="rel-top"><li><span[^>]*>🔎<\/span><div><h2>fixes h<\/h2>/);
  const list = await (await get(e, '/changelog.json')).json();
  assert.deepEqual(list.find(entry => entry.version === '0.9.55').top.map(change => change.lead), ['fixes h']);
});

test('a beta shows its own changes; text is escaped', async () => {
  const e = env();
  e.STATS.db.prepare("UPDATE changelog_entries SET body = ? WHERE version = '0.9.53'").run(JSON.stringify([{kind: 'features', items: [{lead: '<img src=x>', text: 'A *bold* <b>word</b>.'}]}]));
  const html = await (await get(e, '/changelog/0.9.53')).text();
  assert.match(html, /&lt;img src=x&gt;/); assert.match(html, /A <strong>bold<\/strong> &lt;b&gt;word/);
  assert.doesNotMatch(html, /improvements j/);
});

test('an unknown version, and a hidden beta, get a 404 page that leads back to the list', async () => {
  for (const version of ['9.9.9', '0.9.56']) {
    const answer = await get(env(), `/changelog/${version}`), html = await answer.text();
    assert.equal(answer.status, 404);
    assert.match(html, new RegExp(`No page for version ${version}`)); assert.match(html, /href="\/changelog">← All versions/); assert.match(html, /name="robots" content="noindex"/);
  }
});

test('the list gives a stable its mail\'s top three and full counts, not its own 2 notes (0.9.55, 14 Dec 2026)', async () => {
  const e = env(), list = await (await get(e, '/changelog.json')).json(), entry = list.find(one => one.version === '0.9.55');
  assert.deepEqual(entry.counts, {features: 3, improvements: 6, fixes: 2});
  assert.equal(entry.top.length, 3);
  assert.deepEqual(list.map(one => one.version), ['0.9.55', '0.9.54', '0.9.53', '0.9.52']);
  for (const one of list) assert.equal((await get(e, `/changelog/${one.version}`)).status, 200, one.version);
});

test('a stable hidden for having no notes of its own still has its page and place in the list: its mail goes out with the betas\' changes and links there', async () => {
  const e = env();
  e.STATS.db.prepare("UPDATE changelog_entries SET hidden = 1, body = '[]' WHERE version = '0.9.55'").run();
  assert.equal((await get(e, '/changelog/0.9.55')).status, 200);
  assert.deepEqual((await (await get(e, '/changelog.json')).json()).find(one => one.version === '0.9.55').counts, {features: 3, improvements: 4, fixes: 2});
});

test('one row that cannot be read never takes the others with it', async () => {
  const e = env();
  e.STATS.db.prepare("UPDATE changelog_entries SET body = '{broken' WHERE version = '0.9.53'").run();
  e.STATS.db.prepare("INSERT INTO release_mail (version, data, status, created_at) VALUES ('0.9.55', '{broken', 'sent', 'x')").run();
  const list = await (await get(e, '/changelog.json')).json();
  assert.deepEqual(list.map(one => one.version), ['0.9.55', '0.9.54', '0.9.52']);
  assert.equal((await get(e, '/changelog/0.9.55')).status, 200);
});

test('the mail links to its version\'s page, in HTML and in plain text', async () => {
  const data = await releaseData(env(), {version: '0.9.55'});
  assert.match(releaseHtml(data), /href="https:\/\/www\.jobadabra\.top\/changelog\/0\.9\.55"[^>]*>See this release on the website</);
  assert.match(releaseText(data), /See this release on the website: https:\/\/www\.jobadabra\.top\/changelog\/0\.9\.55/);
  assert.match(releaseHtml({...data, locale: 'fr'}), /Voir cette version sur le site/);
});

test('an old host sends a version page to its one address', async () => {
  const answer = await get(env(), '/changelog/0.9.55').then(() => worker.fetch(new Request('https://www.jobpilotto.top/changelog/0.9.55'), env(), {}));
  assert.equal(answer.status, 301); assert.equal(answer.headers.get('location'), 'https://www.jobadabra.top/changelog/0.9.55');
});
