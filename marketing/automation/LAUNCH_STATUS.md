# Fasti automatic posting launch — September 22, 2026

## Completed

- Confirmed the existing `com.fasti.growth-studio` macOS login service is running.
- All 26 publishing tests passed.
- Backed up the local publishing database to `data/launch-2026-09-22/before-launch.sqlite`.
- Held 24 old assets from automatic reuse because the historical library includes already-published footage. Their files remain intact. Cancelled queue records retain the hold reason; they are not claims that every asset was published.
- Rendered six new hook edits and combined them with the unused September 17 assignment edit: seven videos, 14 planned destination posts, one daily per platform in America/Toronto.
- Validated the video library without media errors and visually reviewed the launch frames.
- Kept replies within the existing FAQ-only safety bounds; no new comment behavior was added.
- Submitted the Fasti growth brief in Muse. Its UI confirmed creation of `Fasti daily research review`. Muse is researching; it is not the publisher.

## Current connection state

- Upload-Post sign-in is complete.
- The `getfasti` provider profile has been created.
- Instagram is connected and verified through the official Instagram Graph API for `@getfasti`.
- Upload-Post explicitly blocks TikTok connections on the current Free plan. Its pricing page shows Basic at $16/month or Professional at $33/month, both with TikTok, Instagram, scheduling, analytics, and unlimited uploads. No plan has been purchased.
- Added a free first-party adapter using the official TikTok Content Posting API and Instagram Graph API. It is dormant until local developer-app tokens are configured.
- Created the TikTok developer app `Fasti Growth Studio` (App ID `7688324793464064018`), verified the `https://getfasti.com/` URL prefix, added Login Kit and Content Posting API with Direct Post and `video.publish`, uploaded the 1024px icon and review demo, and submitted the app for review. TikTok rejected the production submission on 2026-09-25 because the described use case was personal/internal company use.
- The OAuth callback page is live at `https://getfasti.com/oauth/tiktok/callback`; the public creator connection page is live at `https://getfasti.com/tiktok-connect`. The API handles TikTok Login Kit state, encrypted creator sessions, cache-safe credentialed CORS, Content Posting API draft upload, and publish-status checks. An external-creator sandbox test connected `@getfasti` and returned a TikTok draft publish ID. Production credentials are restored; public direct posting remains held until TikTok approves the revised app.
- Stripe's RevenueCat app is connected; Stripe currently shows **Account connected** for RevenueCat.
- Created the Meta enterprise app `Fasti Social Publishing` (App ID `1748860946227158`) and added the Instagram product. The remaining Meta step is authorizing the public professional `@getfasti` account in Instagram so Meta can issue the test access token.

## Remaining work before both platforms can publish

1. Record the completed external-creator sandbox flow and submit the saved Draft app for review. TikTok's approval is required before public direct posting; unaudited clients remain visibility-limited.
2. D2L DocuSign is complete; the signed copy was received by all parties.
3. Keep the worker on the official direct adapters; do not introduce a second publisher or expose the local dashboard to the internet.

## Local outputs

- Dashboard: http://127.0.0.1:4318
- Current prepared queue: `data/launch-2026-09-22/posting-plan.json`
- Visual review: `data/launch-2026-09-22/review/launch-contact-sheet.jpg`
- Generated clips: `data/generated/launch-*-reel.mp4`
- Muse operating brief: `MUSE_BRIEF.md`

The worker needs this Mac awake, logged in, and online. It skips expired slots after sleep rather than publishing a backlog. All runtime data and credentials stay outside Git.

## Current live state — 2026-09-28

- Instagram `@getfasti` is verified through the official Instagram Graph API (Instagram Login mode).
- The returned Instagram account ID is stored locally with the restricted direct credentials file.
- Public media mirrors for all 31 available videos are deployed under `https://getfasti.com/social-media/<asset-id>.mp4`, so Instagram can fetch queued reels without a paid provider.
- Autopilot is **live for verified platforms**. Instagram is verified; TikTok is held automatically because no access token is configured.
- TikTok app `Fasti Growth Studio` is **In review as of 2026-10-05** after the production revision was submitted. The reviewer said TikTok does not support personal or internal-company use, including displaying accounts managed by the owner or team. The submitted revision describes the public external-creator flow, explicitly excludes owner-managed publishing, and documents Login Kit plus Content Posting API. Production credentials are in Cloud Run Secret Manager. Until approval, the OAuth client may remain unauthorized and the worker keeps TikTok held; Instagram continues independently.
- The planner now stops creating new TikTok queue entries when the persisted account check marks TikTok unverified. Existing unsubmitted TikTok entries were held with a local cancellation reason so they cannot appear ready to publish.
- As of this check, the local database has seven planned Instagram posts, three confirmed Instagram publishes, and two Instagram items in review. Historical worker events include interrupted direct requests; the worker is currently live with no active worker error.
