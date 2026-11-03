# Verified status — November 3, 2026

The live developer portal still reports **Production: Not approved**. Its latest rejection is October 22: the full website URL was not visible in the demo and the recording was pixelated or otherwise insufficient for review. No newer approval was present. The deployed production API has no `FASTI_TIKTOK_CLIENT_AUDITED=true` setting; do not set it until TikTok actually approves the client. The live worker still has no dedicated TikTok access token or open ID.

The October 29 sandbox draft was already used once (`v_inbox_url~v2.7702185387024680966`); do not repeat it. The separately authorized private sandbox Direct Post remains unused. TikTok previously prevented switching @getfasti to private while its Business Center sharing permission exists. Removing that permission requires the owner's specific approval; no such change has been made. TikTok's Music Usage Confirmation also requires separate action-time confirmation. The sandbox token must stay isolated from the live worker.

The review needs a legible recording of the real sandbox flow with the complete website URL visible, followed by an accurate submission and TikTok's decision. Neither the local DNS repair nor a successful anonymous connection endpoint can supply platform approval. The dated repair notes below are historical and may describe states superseded by this section.

# TikTok Content Posting API review draft

> **Current status (verified October 29, 2026): Production Not approved; latest rejection October 22 at 7:31 AM as displayed in the portal.** Reviewers say the complete website URL is not visible and the video is pixelated or has insufficient visual quality. Production publishing remains blocked. A local owner token cannot substitute for app approval.

## App description

Fasti helps students plan classes, work shifts, deadlines, study time, and money. A creator can connect their own TikTok account at https://getfasti.com/tiktok-connect, choose an approved Fasti video, edit its caption, and publish it through TikTok's official Content Posting API.

## Usage description

Fasti provides a public creator connection page rather than assuming an owner-managed account. Each creator signs in with TikTok, sees their TikTok nickname, previews a selected Fasti video, and edits its caption. Draft mode uses `video.upload` and sends the video to the creator's TikTok inbox for editing. Direct Post uses `video.publish`, requests the latest creator settings, requires the creator to choose visibility and interaction settings, discloses commercial content when applicable, and requires explicit consent before posting. Both modes pull the selected video from Fasti's verified `getfasti.com` media domain. Direct Post checks video duration and polls TikTok for the result. Until TikTok audits the client, Direct Post is limited to private creator accounts and `Only me` visibility. OAuth state is one-time; access and refresh tokens are encrypted and kept off the browser. The website shown in the demo is https://getfasti.com/.

## Demo recording checklist

The existing `marketing/automation/data/tiktok-review-demo.mp4` is obsolete: it shows the local owner dashboard, not the public creator integration. Do not resubmit it or label that footage as https://getfasti.com/.

Record one continuous real sandbox flow with the full browser address bar visible at a readable size throughout. Capture the actual browser window at native resolution, preferably 1920×1080 or higher, with an expanded address bar showing the full URL. Check the exported video at 100% scale before uploading: URL, creator settings, consent text, and API result must all remain readable. Keep the complete recording below the portal's 50 MB limit without reducing resolution until the text becomes blurred. Do not replace a real capture with a screenshot slideshow, simulated success, or an overlaid URL.

1. Open https://getfasti.com/ and navigate to https://getfasti.com/tiktok-connect.
2. Show the creator connection page and start TikTok Login Kit using an explicitly configured sandbox environment; keep production credentials separate.
3. Show the creator's consent and return to the real public creator page, with the connected creator identity visible and tokens hidden.
4. Select the actual video, preview it, and review its editable caption. Show the Direct Post settings and consent controls; while the client is unaudited, explain the private-account and `Only me` restriction.
5. With the creator's explicit permission, send one sandbox draft and show TikTok's returned status. This demonstrates `video.upload`; it does not demonstrate a successful Direct Post API submission for `video.publish`. Do not claim otherwise. A successful local test, overlaid URL, or simulated connected state is not evidence of the live flow.
6. Since the review selects `video.publish`, separately demonstrate an actual authorized sandbox Direct Post, including current creator settings, manual privacy/interaction choices, consent, and TikTok's returned status. A draft upload cannot stand in for this result. Obtain explicit authorization before any new sandbox upload or post.
7. Review the recording against both rejection comments, then submit only when submission is authorized. Production use remains blocked until approval. After approval, connect the intended owner account through the authorized OAuth flow; do not fabricate or reuse an unrelated token.

The public UI implements both draft upload and Direct Post. The demo must show the Direct Post creator settings and controls, and a draft-only result must not be presented as exercising the Direct Post API.

Do not include passwords, access tokens, client secrets, private comments, or unrelated account data.

## October 16, 2026 follow-up

The reviewer comment is confirmed in the signed-in portal: “The full Website URL is not shown in the demo video, please ensure that the complete Website URL is clearly visible in the video.” The production app is still Not approved. A 30-second screenshot-based preview now exists at `marketing/automation/data/repair-2026-10-16/tiktok-demo/fasti-tiktok-sandbox-review-2026-10-16.mp4`; it displays both `https://getfasti.com/` and the creator route. It is a visual preview only and does not satisfy the continuous browser-address-bar recording checklist above, so do not upload it as review evidence.

One sandbox draft was authorized and submitted for @getfasti; TikTok accepted it with publish ID `v_inbox_file~v2.7697297727793596424`. No second sandbox upload or public post was authorized by that run. That draft-only evidence does not demonstrate Direct Post / `video.publish`. The public creator page now implements both modes; a fresh continuous recording must exercise the selected scopes. Production remains blocked pending compliant evidence and approval.

## October 29, 2026 repair

The signed-in developer portal was read again and both rejection reasons were confirmed. Login Kit, Content Posting API, Direct Post, `user.info.basic`, `video.publish`, and `video.upload` remain selected. The production API has configured client-key, client-secret, and token-encryption settings; its anonymous connection endpoint responds successfully but does not establish whether a signed-in creator is connected. The local owner worker has no TikTok token or open ID.

The owner subsequently authorized exactly one sandbox draft and one private `Only me` sandbox Direct Post for recording the corrected demo. That authorization remains unused; do not ask for it again. It does not authorize public posting or review submission.

The live creator page was checked with its existing browser session: TikTok rejects the saved access token, and the deployed UI hides the reconnect link. A reconnect recovery patch is prepared with regression coverage, but has not been deployed. The public OAuth start endpoint was checked against the local sandbox client key and does **not** use that sandbox key. The portal confirms the existing Fasti External Creator Sandbox already has `@getfasti` as a target user and all three scopes selected. Do not temporarily replace production OAuth credentials to work around this mismatch. Configure an isolated sandbox OAuth flow with a matching callback before spending either authorized demo request.

Browser tabs work through the extension, but native Chrome window access repeatedly timed out, so no legible continuous recording was made. No review file was uploaded or submitted during this repair, no sandbox draft/post was created, and no approval is claimed. The original prohibition on deploying and submitting still applies to the public-site patch and review submission; the sandbox-demo authorization did not lift it.

### Continued repair

The owner then instructed Codex to continue until complete or only waiting remained. The continued repair prepares the website fix and an isolated sandbox service for deployment from a clean release commit. Production API traffic and production TikTok credentials remain separate. Sandbox OAuth uses `sb_` one-time state, dedicated Firestore collections, its own Secret Manager entries, and the existing verified public callback URL. The public callback forwards only to fixed API hosts. The review service rejects all non-TikTok application routes, permits only `@getfasti`, and durably limits this run to one draft and one private Direct Post. The website selects it only with `environment=sandbox`. No new public TikTok post is authorized.

Native Safari window access works and is being prepared for the real recording; the previous Chrome capture limitation is not a permanent blocker. Deployment, recording, returned API IDs/statuses, and eventual review submission must each be verified separately before marking them complete.

Sandbox requests use the same-origin `https://getfasti.com/api/tiktok-sandbox/` Hosting proxy, with a path-scoped `__session` cookie, to avoid requiring Safari to allow third-party Cloud Run cookies. The proxy goes only to the dedicated sandbox service; production routing is preserved. Firebase Hosting strips other cookie names on backend rewrites, so the sandbox cookie name is deliberate.
