# Instagram story of each stable release

> **Verdict:** at a stable release the owner gets the story's picture in Telegram with [Post to Instagram] and [Skip]; his press publishes it. Off until the Worker secret `INSTAGRAM_TOKEN` is set.

## Decisions (owner, 14 Dec 2026)
| Question | Answer |
|---|---|
| What | "Can we automate the instagram story posting everytime we release a new version? Basically transforming the what's new email into a automatic instagram story" |
| How much by itself | "One press to post": never posted without the press |
| Account | jobadabra.top, a Business account since 14 Dec 2026 |
| Picture and words | "Yes, ship it (Recommended)" on the 0.9.52 picture |

## How it works
1. `shared/release-story.js` tick (every 5 minutes): the newest `release_mail` row of the last 24 hours without a story is drawn (`shared/story-image.js`, the mail's own top three) by Cloudflare's browser (binding `BROWSER`) as a 1080x1920 JPEG, kept in its `release_story` row and served at `/release-story/<version>-<random>.jpg`.
2. The Brain bot sends it (its taps are the only ones that reach this site, `api/brain.js`). Switch: Admin → Notifications → "Instagram story of a release".
3. Post claims the version, asks Instagram for a container (`media_type=STORIES`), waits for it and publishes it. Instagram publishes a container once, and Try again uses the same one, so a version cannot go out twice. A post cut off half-way is finished by a later tick.
4. `shared/instagram-token.js` (daily cron): the 60-day token is renewed the day after it is set, then weekly, and kept sealed in D1 (a Worker cannot change its own secrets). A failed renewal tells the owner once a day with the days left.

Cost: one browser call of some seconds per release, inside the 10 browser hours a month of the Workers Paid plan.

## Connecting Instagram (the owner, once)
1. developers.facebook.com/apps → Create App → use case "Other" → type "Business" → a name and a contact e-mail.
2. In the app: product "Instagram" → Set up → "API setup with Instagram login". Permissions: `instagram_business_basic`, `instagram_business_content_publish`.
3. "Add account" → sign in as jobadabra.top → "Generate token" beside it → copy it. This token lives 60 days; from then on it renews itself.
4. Put it in the Keychain without showing it (the command asks for it): `security add-generic-password -U -a jobadabra -s jobadabra.instagram.token -w`
5. From the Keychain to the Worker: `security find-generic-password -a jobadabra -s jobadabra.instagram.token -w | tr -d '\n' | npx wrangler@4 secret put INSTAGRAM_TOKEN --name www`

No Facebook Page and no App Review: Meta's Standard Access covers an account the app's owner manages. Not verified in Meta's docs: whether the app must be switched to Live for this. If it must, the first Post says so in Telegram with Instagram's own reason.

## Known limits
- The story has no tappable link: the API does not support stickers.
- Instagram's answers are tested against fakes; the first real proof is the owner's first press on a real release.
