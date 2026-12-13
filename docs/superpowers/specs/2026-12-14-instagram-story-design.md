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
4. `shared/instagram-token.js` (daily cron): asks Instagram whether the token still works. It never expires, so it is never renewed; when Instagram refuses it (somebody revoked it), the owner is told once a day.

Cost: one browser call of some seconds per release, inside the 10 browser hours a month of the Workers Paid plan.

## Connecting Instagram (once)
Meta's dashboard says "API setup with Instagram login is not available for newer apps" (seen 14 Dec 2026, though its docs still describe it), so this uses **Unified login**: host `graph.facebook.com`, owner's choice the same day ("Use the newer login (Recommended)").
1. developers.facebook.com/apps → Create App → use case "Manage messaging & content on Instagram". Connect a business portfolio (no verification while only the app's own people use it).
2. Use cases → Customize → "Permissions and features": add only `instagram_basic` and `instagram_content_publish`.
3. Facebook Login for Business → Configurations → Create: system-user access token, expiration Never, asset "Instagram accounts" (required), those two permissions. Not the page's own "Create new configuration": it also asks for ads, messages and comments.
4. App roles → Add People → Instagram Tester → the account; accept on Instagram under Settings → Apps and websites → Tester Invites.
5. "API setup with Unified login" → Generate access tokens → "Generate token" → copy it (shown once), then `security add-generic-password -U -a jobadabra -s jobadabra.instagram.token -w "$(pbpaste)" && pbcopy </dev/null`. Without a value `-w` asks for it and cuts a long token.
6. From the Keychain to the Worker: `security find-generic-password -a jobadabra -s jobadabra.instagram.token -w | tr -d '\n' | npx wrangler@4 secret put INSTAGRAM_TOKEN --name www`

## Known limits
- The story has no tappable link: the API does not support stickers.
- Instagram's answers are tested against fakes; the first real proof is the owner's first press on a real release.
