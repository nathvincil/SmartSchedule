# Free direct publishing setup

Growth Studio now has an optional first-party mode that does not use Upload-Post. It is selected with `FASTI_DIRECT_SOCIAL=1` in `marketing/automation/.env`.

Before publishing, the worker embeds an original locally generated instrumental
into each MP4, so direct TikTok and Instagram posts carry music. The platform APIs
do not let this worker choose a copyrighted catalogue song by title; use the native
TikTok/Instagram editor for catalogue audio, or replace the local beds with tracks
you have commercial rights to.

## TikTok

Create a TikTok for Developers app, add **Content Posting API**, request the `video.publish` scope, and complete the OAuth flow for `@getfasti`. Store the resulting access token locally as `FASTI_TIKTOK_ACCESS_TOKEN`. Set `FASTI_TIKTOK_OPEN_ID` when the OAuth response provides it. The worker uploads the local MP4 directly to TikTok, so it does not need a paid media service.

The app's redirect page is `https://getfasti.com/oauth/tiktok/callback`. After review approval, put the app's client key and secret in the local `.env`, run `npm run marketing:tiktok-auth url`, authorize `@getfasti`, then exchange the returned code with `npm run marketing:tiktok-auth <code>`. The exchange writes the TikTok token to the restricted local direct-credentials file without printing the token.

TikTok restricts unaudited clients to private visibility. Public automated posting requires TikTok to approve and audit the client.

External creators can use the public [TikTok creator connection page](https://getfasti.com/tiktok-connect). It sends the creator through TikTok Login Kit, stores the returned access and refresh tokens encrypted on the API service, and lets that creator submit an approved Fasti video from the verified `getfasti.com` media domain. Configure `FASTI_TIKTOK_CLIENT_KEY`, `FASTI_TIKTOK_CLIENT_SECRET`, and a high-entropy `FASTI_TIKTOK_TOKEN_ENCRYPTION_KEY` on the API service before enabling this flow.

## Instagram

Use a Meta app with Instagram API access and a professional `@getfasti` account. For local video uploads, use **Facebook Login for Business** and store the Page access token and professional account ID as `FASTI_INSTAGRAM_ACCESS_TOKEN` and `FASTI_INSTAGRAM_USER_ID`. Instagram Login can also be used, but it requires a public HTTPS media URL in `FASTI_PUBLIC_MEDIA_BASE_URL`.

With Facebook Login for Business, Instagram uses Meta's resumable upload endpoint to send the local MP4 directly, then creates and publishes a Reel container. No paid media host is required.

## Local operation

1. Copy `.env.example` to `.env` and fill only the local variables above.
2. Set `FASTI_DIRECT_SOCIAL=1`.
3. Restart the launch agent with `npm run marketing:install`.
4. Open Connections, verify both handles, and start autopilot.

Tokens stay in the local environment and are never written to the queue, logged, or returned to the browser.
