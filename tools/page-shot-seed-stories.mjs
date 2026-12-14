// Demo data for /admin/growth/instagram-stories (15 Dec 2026). The episodes are the real ones (shared/story-episodes.js); what happened to them is made up. RELEASE_PICTURE=<a JPEG> stands for a release's drawn story.
//   instagram-stories: before the first daily story, two releases' stories posted · instagram-stories-week: a week in, one day of every outcome
import {readFileSync} from 'node:fs';
import {SERIES} from '../shared/story-episodes.js';
import {dayPlus, zurichDay} from '../shared/zurich.js';

const LINK = 'https://www.instagram.com/stories/example.account/';
async function releases(env, rows) {
  const picture = process.env.RELEASE_PICTURE ? new Uint8Array(readFileSync(process.env.RELEASE_PICTURE)) : null;
  for (const [version, status, at] of rows) await env.STATS.prepare('INSERT INTO release_story (version, status, image, picture, link, message, at) VALUES (?, ?, ?, ?, ?, 1, ?) ON CONFLICT(version) DO NOTHING')
    .bind(version, status, `${version}-00000000000000${version.replace(/\D/g, '').slice(-2)}.jpg`, picture, status === 'posted' ? LINK : '', at).run();
}
export const storySeeds = {
  'instagram-stories': async ({env}) => releases(env, [['0.9.55', 'posted', '2026-12-14T18:00:00.000Z'], ['0.9.57', 'posted', '2026-12-15T02:30:00.000Z']]),
  'instagram-stories-week': async ({env}) => {
    const today = zurichDay(new Date()), day = back => dayPlus(today, -back);
    await releases(env, [['0.9.55', 'posted', `${day(6)}T07:30:00.000Z`], ['0.9.57', 'skipped', `${day(2)}T09:30:00.000Z`]]);
    for (const [back, at, status, reason] of [[5, 0, 'posted', ''], [4, 1, 'skipped', ''], [3, 1, 'missed', ''], [2, 1, 'posted', ''], [1, 2, 'failed', '400 The video could not be fetched'], [0, 2, 'offered', '']])
      await env.STATS.prepare('INSERT INTO story_series (day, slug, status, link, message, at, reason) VALUES (?, ?, ?, ?, 1, ?, ?) ON CONFLICT(day) DO NOTHING').bind(day(back), SERIES[at].slug, status, status === 'posted' ? LINK : '', `${day(back)}T09:05:00.000Z`, reason).run();
  },
};
