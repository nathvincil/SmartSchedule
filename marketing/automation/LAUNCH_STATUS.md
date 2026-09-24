# Fasti automatic posting launch — September 22, 2026

## Completed

- Confirmed the existing `com.fasti.growth-studio` macOS login service is running.
- All 24 publishing tests passed.
- Backed up the local publishing database to `data/launch-2026-09-22/before-launch.sqlite`.
- Held 24 old assets from automatic reuse because the historical library includes already-published footage. Their files remain intact. Cancelled queue records retain the hold reason; they are not claims that every asset was published.
- Rendered six new hook edits and combined them with the unused September 17 assignment edit: seven videos, 14 planned destination posts, one daily per platform in America/Toronto.
- Validated the video library without media errors and visually reviewed the launch frames.
- Kept replies within the existing FAQ-only safety bounds; no new comment behavior was added.
- Submitted the Fasti growth brief in Muse. Its UI confirmed creation of `Fasti daily research review`. Muse is researching; it is not the publisher.

## Current connection state

- Upload-Post sign-in is complete.
- The `getfasti` provider profile has been created.
- Instagram OAuth is open and waiting for direct sign-in/authorization in the browser.
- Upload-Post explicitly blocks TikTok connections on the current Free plan. Its pricing page shows Basic at $16/month or Professional at $33/month, both with TikTok, Instagram, scheduling, analytics, and unlimited uploads. No plan has been purchased.
- Added a free first-party adapter using the official TikTok Content Posting API and Instagram Graph API. It is dormant until local developer-app tokens are configured.
- Created the TikTok developer app `Fasti Growth Studio` (App ID `7688324793464064018`), verified the `https://getfasti.com/` URL prefix, added Login Kit and Content Posting API with Direct Post and `video.publish`, uploaded the 1024px icon and review demo, and submitted the app for review. The app is currently marked In review.
- The OAuth callback page is live at `https://getfasti.com/oauth/tiktok/callback`; `tiktok-oauth.mjs` is ready to generate the authorization URL and exchange the code after review approval.
- Created the Meta enterprise app `Fasti Social Publishing` (App ID `1748860946227158`) and added the Instagram product. The remaining Meta step is authorizing the public professional `@getfasti` account in Instagram so Meta can issue the test access token.

## Still required before live publishing

Instagram and TikTok are not yet connected to the provider. Growth Studio remains in preview mode, with zero submitted or confirmed posts.

1. Create and approve the TikTok developer app, authorize `@getfasti`, and configure the local direct API variables described in `FREE_DIRECT_SETUP.md`.
2. Configure Instagram API credentials; the adapter uploads local MP4s through Meta's resumable upload endpoint.
3. Restart the worker, verify both handles, start autopilot, and verify a completed post with a platform post ID and visible post on each account. An upload request alone is not proof of publication.
4. Confirm Muse's research/analytics connector access separately. Do not introduce a second publisher or expose the local dashboard to the internet.

## Local outputs

- Dashboard: http://127.0.0.1:4318
- Current prepared queue: `data/launch-2026-09-22/posting-plan.json`
- Visual review: `data/launch-2026-09-22/review/launch-contact-sheet.jpg`
- Generated clips: `data/generated/launch-*-reel.mp4`
- Muse operating brief: `MUSE_BRIEF.md`

The worker needs this Mac awake, logged in, and online. It skips expired slots after sleep rather than publishing a backlog. All runtime data and credentials stay outside Git.

## Current live state — 2026-09-22

- Instagram `@getfasti` is verified through the official Instagram Graph API (Instagram Login mode).
- The returned Instagram account ID is stored locally with the restricted direct credentials file.
- Public media mirrors for all 31 available videos are deployed under `https://getfasti.com/social-media/<asset-id>.mp4`, so Instagram can fetch queued reels without a paid provider.
- Autopilot is **live for verified platforms**. Instagram is active; TikTok remains paused automatically until TikTok approves the Content Posting API app and a TikTok access token is issued.
- TikTok app `Fasti Growth Studio` remains **In review**. Once approved, run `npm run marketing:tiktok-auth url`, authorize `@getfasti`, and paste the resulting authorization code into `npm run marketing:tiktok-auth <code>` on this computer. The worker will then pick up TikTok without changing the Instagram connection.
