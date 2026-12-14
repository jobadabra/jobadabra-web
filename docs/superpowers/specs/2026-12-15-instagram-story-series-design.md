# Instagram story of the day

> **Verdict:** from 10:00 in Zurich the owner gets the next story in Telegram with [Post to Instagram] and [Skip]; his press publishes it. The first 7 present the app to somebody who has never heard of it.

## Decisions (owner, 15 Dec 2026)
| Question | Answer |
|---|---|
| What | "let's start presenting the app, story by story, day by day to the followers. Making them easily understand what we do, how to use the app and so on" |
| How much by itself | "I should receive a telegram notification for review/approval and just post it clicking a telegram button" |
| The first 7 | "Yes, build it", as rendered |
| A skipped story | offered again the next day |
| The release story | stays as it is ("Let's stay with the before"), at most one a day |
| Switch | Admin → Notifications → "Instagram story of the day", on |

## How it works
1. `shared/story-episodes.js` is the list, in order; a weekly batch is added at the end. The files people see are in `website/public/stories/`, made by `tools/stories.mjs` (Chrome draws the words, ffmpeg lays a cut of the site's own real-app clips into the window) and committed as approved.
2. `shared/story-series.js` tick (every 5 minutes): from 10:00, the first episode never posted goes to the owner. One offer a day: the day is the key of `story_series`. Skipped or unpressed = the same episode again the next day. Nothing is offered on a day a story already went out.
3. With the offer, Instagram is handed the file's public address (`video_url` or `image_url`) so it is ready in time: a video took 31 s on 15 Dec 2026 (`tools/story-proof.mjs`, from staging, not published). Nobody sees it until Post claims the day and publishes (`shared/story-post.js`, shared with the release story). The container's id is stored first and Instagram publishes a container once, so no story goes out twice. A video Instagram is still preparing is finished by the next tick.
4. The message then says "Posted ✓" with the link, or Instagram's own reason with Try again.
5. When every episode is posted the owner is told once: "No stories left for tomorrow".
6. A second release on one day waits for 9:00 the next morning (`shared/release-story.js`).

Cost: nothing new (no AI, no browser call; 9 MB of static files).

## Known limits
- No tappable link in a story: the API does not support stickers.
- Episode 5 is drawn, not the real app: no clip shows a tailored CV being written.
- Only made-up people are shown (the nurse of `ops/media/personas`).
