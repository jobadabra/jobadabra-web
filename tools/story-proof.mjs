#!/usr/bin/env node
// Proves that Instagram accepts a story's file, without publishing it: hands it the public address, waits until it says FINISHED, and stops. Nothing is visible on the account; the unused container expires by itself within a day.
// Usage: INSTAGRAM_TOKEN="$(security find-generic-password -a jobadabra -s jobadabra.instagram.token -w)" node tools/story-proof.mjs https://www-staging.jobpilotto.workers.dev <slug>
// Invariant: this file never imports publishStory (shared/instagram.js), the only call that posts. The token is read from the environment and never printed. Costs nothing. Guard: test/unit/shared/instagram.test.js.
import {account, prepareStory, storyStatus} from '../shared/instagram.js';
import {mediaPath, SERIES} from '../shared/story-episodes.js';

const [site, slug] = process.argv.slice(2), token = (process.env.INSTAGRAM_TOKEN || '').trim(), episode = SERIES.find(one => one.slug === slug);
if (!/^https:\/\//.test(site || '') || !episode || !token) { console.error(`usage: INSTAGRAM_TOKEN=… node tools/story-proof.mjs <https site> <${SERIES.map(one => one.slug).join('|')}>`); process.exit(2); }
const stop = why => { console.error(`story proof: ${why}`); process.exit(1); };

const who = await account(fetch, token);
if (!who.ok) stop(who.why);
const url = `${site.replace(/\/$/, '')}${mediaPath(episode)}`, begun = Date.now(), seconds = () => Math.round((Date.now() - begun) / 1000);
console.log(`story proof: @${who.name}, ${url}`);
const made = await prepareStory(fetch, token, who.id, episode.video ? {video: url} : {image: url});
if (!made.ok) stop(made.why);
for (let last = ''; seconds() < 300;) {
  const seen = await storyStatus(fetch, token, made.container), now = seen.ok ? `${seen.status}${seen.detail ? ` (${seen.detail})` : ''}` : seen.why;
  if (now !== last) console.log(`${String(seconds()).padStart(4)} s  ${now}`);
  last = now;
  if (seen.status === 'FINISHED') { console.log('story proof: Instagram has it ready. Not published.'); process.exit(0); }
  if (['ERROR', 'EXPIRED', 'PUBLISHED'].includes(seen.status)) stop(`ended as ${seen.status}`);
  await new Promise(resolve => { setTimeout(resolve, 3000); });
}
stop('not ready after 5 minutes');
