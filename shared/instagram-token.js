// The daily check that Instagram still accepts the token the stories are posted with (Worker secret INSTAGRAM_TOKEN). Meta's system-user token never expires, so it is never renewed; it dies only when somebody revokes it,
// and the owner should hear that before the next release, not from a failed post. Guard: test/unit/shared/instagram.test.js.
import {account} from './instagram.js';
import {alertOwner} from './notify-send.js';
import {instagramTokenCard} from './owner-cards.js';

/** -> {off} | {works} | {unknown: why} (Instagram did not answer: asked again tomorrow) | {refused: why}, told to the owner */
export async function checkInstagram(env, now = new Date(), fetcher = fetch) {
  if (!env.INSTAGRAM_TOKEN) return {off: true};
  const who = await account(fetcher, env.INSTAGRAM_TOKEN);
  if (who.ok) return {works: true};
  if (/^(no answer|429|5\d\d) /.test(who.why)) return {unknown: who.why};
  const told = await alertOwner(env, 'instagram-token', {text: instagramTokenCard({why: who.why}).text, html: true, now, fetcher});
  if (!told.sent && told.via !== 'switchboard') console.error(`instagram token: owner not told (${told.why})`);
  return {refused: who.why};
}
