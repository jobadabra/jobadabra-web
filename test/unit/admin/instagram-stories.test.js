// Guard: safety — /admin/growth/instagram-stories: what comes next with its date, what happened to every story offered, for admins only; a reason or a word from the database never becomes markup.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {load, page, storyTiles, view} from '../../../admin/instagram-stories.js';
import {SERIES} from '../../../shared/story-episodes.js';
import {d1, sql} from './release-mail-fixture.js';

const NOW = new Date('2026-12-18T11:00:00Z');   // a Friday
function setup() {
  const STATS = d1();
  for (const file of ['0133_notify.sql', '0162_notify_text.sql', '0175_release_story.sql', '0179_story_series.sql']) STATS.db.exec(sql(file));
  const put = STATS.db.prepare('INSERT INTO story_series (day, slug, status, link, message, at, reason) VALUES (?, ?, ?, ?, ?, ?, ?)');
  put.run('2026-12-15', SERIES[0].slug, 'posted', 'https://www.instagram.com/stories/example.account/1/', 1, '2026-12-15T09:05:00.000Z', '');
  put.run('2026-12-16', SERIES[1].slug, 'skipped', '', 2, '2026-12-16T09:05:00.000Z', '');
  put.run('2026-12-17', SERIES[1].slug, 'failed', '', 3, '2026-12-17T09:05:00.000Z', '400 <img src=x> too long');
  put.run('2026-12-18', SERIES[1].slug, 'offered', '', 4, '2026-12-18T09:05:00.000Z', '');
  STATS.db.prepare("INSERT INTO release_story (version, status, image, picture, link, at) VALUES ('0.9.60', 'posted', '0.9.60-0000000000000000.jpg', ?, 'https://www.instagram.com/stories/example.account/2/', '2026-12-15T12:00:00.000Z')").run(new Uint8Array([1]));
  STATS.db.prepare("INSERT INTO release_story (version, status, at) VALUES ('0.9.59', 'skipped', '2026-12-14T12:00:00.000Z')").run();
  return {STATS, STATS_API_KEY: 'key', STATS_KEY: 'browser'};
}
const part = (html, id) => html.split(`id="${id}"`)[1].split('</section>')[0];

test('Coming up: the stories never posted, this week first, each with its date, playable file and words', async () => {
  const soon = part(page(await load(setup()), {now: NOW}), 'coming-up');
  assert.ok(soon.indexOf('This week') > 0 && soon.indexOf('This week') < soon.indexOf('Next week'));
  assert.equal((soon.match(/<article/g) || []).length, SERIES.length - 1);
  assert.ok(!soon.includes(SERIES[0].file), 'a posted story is not coming');
  assert.match(soon, new RegExp(`${SERIES[1].file}\\.mp4"[\\s\\S]*?Today[\\s\\S]*?Waiting for your press`));
  assert.match(soon, new RegExp(`${SERIES[2].file}\\.mp4"[\\s\\S]*?Tomorrow`));
  assert.match(soon, /Mon,? 21 Dec/);
});

test('History: every offer, newest first, with its outcome, link or reason, releases too', async () => {
  const past = part(page(await load(setup()), {now: NOW}), 'history');
  assert.equal((past.match(/class="is-row"/g) || []).length, 6);
  assert.deepEqual([...past.matchAll(/is-chip \w*">([^<]+)</g)].map(match => match[1]), ['Waiting for your press', 'Failed', 'Skipped', 'Posted', 'Posted', 'Skipped']);
  assert.ok(past.includes('href="https://www.instagram.com/stories/example.account/1/"') && past.includes('/release-story/0.9.60-0000000000000000.jpg') && past.includes('picture not kept'));
  assert.ok(past.includes('400 &lt;img src=x&gt; too long') && !past.includes('<img src=x>'));
});

test('an empty list says so; the overview tile turns amber then', async () => {
  const env = setup(), data = await load(env);
  assert.match(page(data, {now: NOW, series: SERIES.slice(0, 1)}), /No stories left/);
  assert.deepEqual((await storyTiles(env, NOW))[0], {label: 'Stories posted', value: '1', sub: `${SERIES.length - 1} still to come`, status: 'none'});
  const put = env.STATS.db.prepare("INSERT INTO story_series (day, slug, status, at) VALUES (?, ?, 'posted', '2026-12-17T09:00:00.000Z')");
  SERIES.slice(1).forEach((episode, at) => put.run(`day ${at}`, episode.slug));
  assert.equal((await storyTiles(env, NOW))[0].status, 'warn');
});

test('the switches are the owner\'s; a stranger gets 404', async () => {
  const env = setup(), url = 'https://www.jobadabra.top/admin/growth/instagram-stories';
  assert.equal((await view(new Request(url), env, {now: NOW})).status, 404);
  const shown = await (await view(new Request(url, {headers: {Authorization: 'Bearer key'}}), env, {now: NOW})).text();
  assert.equal((shown.match(/name="back" value="\/admin\/growth\/instagram-stories"/g) || []).length, 2);
  assert.ok(!page(await load(env), {now: NOW}).includes('<form'), 'an invited admin reads the state, changes nothing');
});
