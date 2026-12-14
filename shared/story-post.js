// Puts one prepared file on Instagram as a story: the steps both senders share (shared/release-story.js, shared/story-series.js). Each keeps its own row; this one only talks to Instagram.
// Invariant: the container's id is handed to `keep` before anything is published, and Instagram publishes a container at most once, so a step that is cut off or repeated can never post a second story. Guards: test/unit/shared/{release-story,story-series}.test.js.
import {account, prepareStory, publishStory, storyLink, storyStatus} from './instagram.js';

const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });
const passing = why => /^(no answer|429|5\d\d)\b/.test(why);   // Instagram is down or busy: asked again by the next tick, not a refusal

/**
 * `file` = {image} or {video}: its public address. `container` = the one an earlier try stored, or ''. `keep(container)` stores a new one.
 * -> {status: 'posted', name, media, link, container} | {status: 'failed', name, why, container} | {waiting: why} (Instagram is still busy or silent: call again with the stored container)
 */
export async function postStory({fetcher, token, file, container = '', keep, pause = wait, again = false}) {
  const failed = (why, name) => ({status: 'failed', name, why, container});
  if (!token) return failed('Instagram is not connected');
  const who = await account(fetcher, token);
  if (!who.ok) return failed(who.why);
  const {name} = who;
  const posted = async media => ({status: 'posted', name, media, link: await storyLink(fetcher, token, media, name), container});
  if (!container) {
    const made = await prepareStory(fetcher, token, who.id, file);
    if (!made.ok) return failed(made.why, name);
    container = made.container;
    await keep(container);
  }
  for (let look = 0; look < 6; look++) {
    const seen = await storyStatus(fetcher, token, container);
    if (!seen.ok && !passing(seen.why)) return failed(seen.why, name);
    if (seen.status === 'PUBLISHED') return posted('');
    if (seen.status === 'EXPIRED' && !again) return postStory({fetcher, token, file, keep, pause, again: true});   // Instagram drops an unpublished container after a day: nothing went out, so a fresh one is safe
    if (seen.status === 'ERROR' || seen.status === 'EXPIRED') {
      container = '';
      return failed(seen.status === 'ERROR' ? `Instagram could not use the ${file.video ? 'video' : 'picture'}${seen.detail ? ` (${seen.detail})` : ''}` : 'Instagram dropped the story before it was published', name);
    }
    if (seen.status === 'FINISHED') {
      const out = await publishStory(fetcher, token, who.id, container);
      if (out.ok) return posted(out.media);
      // Refused or no answer: Instagram itself says whether it went out. With no answer at all the next tick asks again.
      const after = await storyStatus(fetcher, token, container);
      if (after.status === 'PUBLISHED') return posted('');
      return after.status === 'FINISHED' && !/^no answer/.test(out.why) ? failed(out.why, name) : {waiting: out.why};
    }
    if (look < 5) await pause(2000);
  }
  return {waiting: 'Instagram is still preparing it'};
}
